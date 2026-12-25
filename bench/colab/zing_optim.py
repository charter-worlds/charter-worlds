"""Zing-0.5 inference optimizations for RTX 5090 (SM120):
1) Tiled + sliced + temporally chunked Wan2.2 VAE decoding (caps card VRAM <= 24 GiB)
2) Incremental causal block decode (`decode_streaming_block`) for live WS streaming (<1 GiB VAE)
3) Zero-`.item()`-sync batch==1 attention dispatch (`patch_zing_zero_sync_attention`)
4) Dynamic SM120 FP8 Linear quantization via `torch._scaled_mm` (`apply_sm120_fp8_linear`)
"""

from __future__ import annotations

import types
from typing import Any

import torch
import torch.nn as nn
import torch.nn.functional as F

try:
    from sageattention import sageattn as _sageattn  # type: ignore
except Exception:
    _sageattn = None

SUPPORTED_SAGE_HEAD_DIMS: tuple[int, ...] = (64, 96, 128)


def _can_use_sageattn(
    sage_fn: Any,
    qb: torch.Tensor,
    kb: torch.Tensor,
    vb: torch.Tensor,
    *,
    deterministic: bool = False,
) -> bool:
    """Return True only when tensors satisfy SageAttention CUDA/dtype/head_dim constraints."""
    if (
        sage_fn is None
        or deterministic
        or not qb.is_cuda
        or not kb.is_cuda
        or not vb.is_cuda
    ):
        return False
    supported_dtypes = (torch.float16, torch.bfloat16)
    if qb.dtype not in supported_dtypes or kb.dtype != qb.dtype or vb.dtype != qb.dtype:
        return False
    if qb.shape[1] != kb.shape[1] or kb.shape[1] != vb.shape[1]:
        return False
    if kb.shape[2] < 256:
        return False
    head_dim = int(qb.shape[-1])
    if (
        head_dim not in SUPPORTED_SAGE_HEAD_DIMS
        or int(kb.shape[-1]) != head_dim
        or int(vb.shape[-1]) != head_dim
    ):
        return False
    return True


def _fixed_tiled_decode(self_vae: Any, z: torch.Tensor, return_dict: bool = True) -> Any:
    """Fix diffusers 0.35.0 AutoencoderKLWan.tiled_decode for patch_size=2 (Wan2.2):
    passes first_chunk=(k==0), unpatchifies spatial tiles, scales by eff_scale=16, and clamps [-1, 1].
    """
    from diffusers.models.autoencoders.autoencoder_kl_wan import DecoderOutput, unpatchify

    _, _, num_frames, height, width = z.shape
    patch_size = getattr(self_vae.config, "patch_size", None) or 1
    eff_scale = self_vae.spatial_compression_ratio * patch_size
    sample_height = height * eff_scale
    sample_width = width * eff_scale

    tile_latent_min_height = self_vae.tile_sample_min_height // eff_scale
    tile_latent_min_width = self_vae.tile_sample_min_width // eff_scale
    tile_latent_stride_height = self_vae.tile_sample_stride_height // eff_scale
    tile_latent_stride_width = self_vae.tile_sample_stride_width // eff_scale

    blend_height = self_vae.tile_sample_min_height - self_vae.tile_sample_stride_height
    blend_width = self_vae.tile_sample_min_width - self_vae.tile_sample_stride_width

    rows = []
    for i in range(0, height, tile_latent_stride_height):
        row = []
        for j in range(0, width, tile_latent_stride_width):
            self_vae.clear_cache()
            time_chunks = []
            for k in range(num_frames):
                self_vae._conv_idx = [0]
                tile = z[:, :, k : k + 1, i : i + tile_latent_min_height, j : j + tile_latent_min_width]
                tile = self_vae.post_quant_conv(tile)
                decoded = self_vae.decoder(
                    tile,
                    feat_cache=self_vae._feat_map,
                    feat_idx=self_vae._conv_idx,
                    first_chunk=(k == 0),
                )
                time_chunks.append(decoded)
            full_tile = torch.cat(time_chunks, dim=2)
            if patch_size > 1:
                full_tile = unpatchify(full_tile, patch_size=patch_size)
            row.append(full_tile)
        rows.append(row)
    self_vae.clear_cache()

    result_rows = []
    for i, row in enumerate(rows):
        result_row = []
        for j, tile in enumerate(row):
            if i > 0:
                tile = self_vae.blend_v(rows[i - 1][j], tile, blend_height)
            if j > 0:
                tile = self_vae.blend_h(row[j - 1], tile, blend_width)
            result_row.append(
                tile[:, :, :, : self_vae.tile_sample_stride_height, : self_vae.tile_sample_stride_width]
            )
        result_rows.append(torch.cat(result_row, dim=-1))

    dec = torch.cat(result_rows, dim=3)[:, :, :, :sample_height, :sample_width].clamp(-1.0, 1.0)
    if not return_dict:
        return (dec,)
    return DecoderOutput(sample=dec)


def enable_tiled_vae(vae: Any) -> None:
    """Enable spatial tiling and slicing on diffusers AutoencoderKLWan to shrink peak decode VRAM."""
    inner = getattr(vae, "model", vae)
    if hasattr(inner, "enable_tiling"):
        # Use 512x512 tiles (2x1 on 832x480) to minimize tile overhead while keeping VRAM low
        inner.enable_tiling(
            tile_sample_min_height=480,
            tile_sample_min_width=512,
            tile_sample_stride_height=480,
            tile_sample_stride_width=448,
        )
        if not getattr(inner, "_zing_tiled_decode_patched", False):
            inner.tiled_decode = types.MethodType(_fixed_tiled_decode, inner)
            # diffusers 0.35.0 tiled_encode lacks Wan2.2 patchify(patch_size=2); keep 1-frame encode untiled
            orig_encode = inner._encode

            def _untiled_encode(self_vae: Any, x: torch.Tensor) -> torch.Tensor:
                prev_tiling = self_vae.use_tiling
                self_vae.use_tiling = False
                try:
                    return orig_encode(x)
                finally:
                    self_vae.use_tiling = prev_tiling

            inner._encode = types.MethodType(_untiled_encode, inner)
            inner._zing_tiled_decode_patched = True
    if hasattr(inner, "enable_slicing"):
        inner.enable_slicing()


def _decode_vae_raw(vae: Any, latents: torch.Tensor) -> torch.Tensor:
    """Call underlying WanVAE.decode (or AutoencoderKLWan.decode) and return [B, T_rgb, C, H, W] in [-1, 1]."""
    orig_fn = getattr(vae, "_zing_orig_decode", None)
    if orig_fn is not None:
        return orig_fn(latents)
    return vae.decode(latents)


@torch.no_grad()
def decode_latents_chunked(
    vae: Any,
    latents: torch.Tensor,
    chunk_latents: int = 16,
    overlap_latents: int = 2,
    temporal_scale: int = 4,
) -> torch.Tensor:
    """Decode [B, T_lat, C_lat, H_lat, W_lat] sequentially in temporal chunks with causal overlap.

    Returns CPU float32 tensor [B, 1 + temporal_scale * (T_lat - 1), C, H, W] in [-1, 1].
    """
    enable_tiled_vae(vae)
    total_t = int(latents.shape[1])
    if total_t <= chunk_latents:
        return _decode_vae_raw(vae, latents).cpu()

    chunks: list[torch.Tensor] = []
    start = 0
    while start < total_t:
        end = min(total_t, start + chunk_latents)
        ctx_start = max(0, start - overlap_latents) if start > 0 else 0
        sub = latents[:, ctx_start:end]
        decoded = _decode_vae_raw(vae, sub)
        if start == 0:
            keep = decoded
        else:
            new_rgb = temporal_scale * (end - start)
            keep = decoded[:, -new_rgb:]
        chunks.append(keep.cpu())
        del decoded, keep
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
        start = end
    return torch.cat(chunks, dim=1)


@torch.no_grad()
def decode_streaming_block(
    vae: Any,
    prev_latents: torch.Tensor | None,
    block_latents: torch.Tensor,
    temporal_scale: int = 4,
    tiled: bool = True,
) -> torch.Tensor:
    """Decode one newly generated causal latent block using <=2 trailing context latents.

    When `prev_latents` is None/empty, returns 1 + 4*(T_b - 1) frames in [-1, 1].
    Otherwise prepends `prev_latents[:, -2:]` and returns the trailing 4*T_b frames in [-1, 1].
    """
    inner = getattr(vae, "model", vae)
    if tiled:
        enable_tiled_vae(vae)
    elif hasattr(inner, "use_tiling"):
        inner.use_tiling = False
        if hasattr(inner, "enable_slicing"):
            inner.enable_slicing()
    if prev_latents is None or prev_latents.shape[1] == 0:
        return _decode_vae_raw(vae, block_latents)
    ctx = prev_latents[:, -2:]
    combined = torch.cat((ctx, block_latents), dim=1)
    decoded = _decode_vae_raw(vae, combined)
    new_frames = temporal_scale * int(block_latents.shape[1])
    return decoded[:, -new_frames:]


def decoded_to_uint8_frames(decoded: torch.Tensor) -> torch.Tensor:
    """Convert [-1, 1] [B, T, C, H, W] decoded RGB tensor to uint8 [B, T, H, W, C] on CPU."""
    return (
        decoded.mul(0.5)
        .add(0.5)
        .clamp(0.0, 1.0)
        .permute(0, 1, 3, 4, 2)
        .mul(255.0)
        .to(torch.uint8)
        .cpu()
    )


def install_chunked_vae_decode(pipeline: Any, chunk_latents: int = 16, overlap_latents: int = 2) -> None:
    """Enable tiled+slicing and replace `pipeline.vae.decode` with `decode_latents_chunked`."""
    vae = pipeline.vae
    enable_tiled_vae(vae)
    if not hasattr(vae, "_zing_orig_decode"):
        vae._zing_orig_decode = vae.decode

    def _chunked_decode(self_vae: Any, latents: torch.Tensor) -> torch.Tensor:
        return decode_latents_chunked(
            self_vae,
            latents,
            chunk_latents=chunk_latents,
            overlap_latents=overlap_latents,
        )

    vae.decode = types.MethodType(_chunked_decode, vae)


def verify_chunked_vae_parity(vae: Any, *, device: str = "cuda:0") -> dict[str, Any]:
    """Quick shape & boundary continuity sanity check for chunked VAE decode."""
    enable_tiled_vae(vae)
    vae.to(device)
    with torch.no_grad():
        latents = torch.randn(1, 21, 48, 30, 52, device=device, dtype=torch.bfloat16) * 0.25
        full = _decode_vae_raw(vae, latents).cpu()
        chunked = decode_latents_chunked(vae, latents, chunk_latents=10, overlap_latents=2).cpu()
    max_abs = float((full - chunked).abs().max())
    mean_abs = float((full - chunked).abs().mean())
    return {
        "full_shape": list(full.shape),
        "chunked_shape": list(chunked.shape),
        "shape_match": full.shape == chunked.shape,
        "max_abs_diff": round(max_abs, 5),
        "mean_abs_diff": round(mean_abs, 5),
    }


def _build_zero_sync_attention_varlen(
    *,
    sage_fn: Any,
    assume_unpadded: bool = False,
) -> Any:
    """Build batch==1 varlen attention dispatch with active-length slicing and SageAttention guards."""

    def zero_sync_flash_attention_varlen(
        query: torch.Tensor,
        key: torch.Tensor,
        value: torch.Tensor,
        query_lengths: torch.Tensor,
        key_lengths: torch.Tensor,
        deterministic: bool,
    ) -> torch.Tensor:
        if query_lengths.numel() == 1:
            if key_lengths.numel() != 1:
                raise ValueError(
                    f"query_lengths and key_lengths must both have length 1 on fast path, "
                    f"got {query_lengths.numel()} and {key_lengths.numel()}"
                )
            if assume_unpadded:
                q_active, k_active, v_active = query, key, value
                q_len = int(query.shape[0])
                total_q = q_len
            else:
                total_q = int(query.shape[0])
                total_k = int(key.shape[0])
                total_v = int(value.shape[0])
                q_len = int(query_lengths[0].item())
                k_len = int(key_lengths[0].item())
                if q_len < 0 or q_len > total_q:
                    raise ValueError(f"Invalid query_lengths[0]={q_len} for total_q={total_q}")
                if k_len < 0 or k_len > total_k or k_len > total_v:
                    raise ValueError(
                        f"Invalid key_lengths[0]={k_len} for total_k={total_k}, total_v={total_v}"
                    )
                if q_len == 0 or k_len == 0:
                    return torch.zeros_like(query)
                q_active = query[:q_len]
                k_active = key[:k_len]
                v_active = value[:k_len]

            qb = q_active.transpose(0, 1).unsqueeze(0)  # [1, H, Lq, D]
            kb = k_active.transpose(0, 1).unsqueeze(0)  # [1, Hk, Lk, D]
            vb = v_active.transpose(0, 1).unsqueeze(0)
            if _can_use_sageattn(
                sage_fn,
                qb,
                kb,
                vb,
                deterministic=deterministic,
            ):
                ab = sage_fn(qb, kb, vb, tensor_layout="HND", is_causal=False)
            else:
                ab = F.scaled_dot_product_attention(
                    qb,
                    kb,
                    vb,
                    dropout_p=0.0,
                    is_causal=False,
                    enable_gqa=(kb.shape[1] != qb.shape[1]),
                )
            active_out = ab.squeeze(0).transpose(0, 1)
            if q_len == total_q:
                return active_out
            out = torch.zeros_like(query)
            out[:q_len] = active_out
            return out

        from flash_attn import flash_attn_varlen_func

        cumulative_query = F.pad(query_lengths.to(torch.int32).cumsum(0), (1, 0)).to(torch.int32)
        cumulative_key = F.pad(key_lengths.to(torch.int32).cumsum(0), (1, 0)).to(torch.int32)
        return flash_attn_varlen_func(
            query,
            key,
            value,
            cumulative_query,
            cumulative_key,
            int(query_lengths.max().item()),
            int(key_lengths.max().item()),
            dropout_p=0.0,
            softmax_scale=None,
            causal=False,
            deterministic=deterministic,
        )

    return zero_sync_flash_attention_varlen


def patch_zing_zero_sync_attention(
    use_sage: bool = True,
    *,
    assume_unpadded: bool = False,
) -> dict[str, Any]:
    """Patch `zing_v0_5.model.attention.flash_attention_varlen` for batch==1 SDPA/SageAttention dispatch.

    By default (`assume_unpadded=False`), slices q/k/v to active `query_lengths`/`key_lengths`
    so padded batch-size-1 inputs cannot attend over padding tokens. Pass `assume_unpadded=True`
    only when callers guarantee packed unpadded inputs and require zero `.item()` GPU->CPU syncs.
    """
    import zing_v0_5.model.attention as attn_mod  # type: ignore

    sage_fn = _sageattn if use_sage else None
    attn_mod.flash_attention_varlen = _build_zero_sync_attention_varlen(
        sage_fn=sage_fn,
        assume_unpadded=assume_unpadded,
    )
    return {
        "patched": True,
        "sageattn_enabled": bool(sage_fn is not None),
        "assume_unpadded": bool(assume_unpadded),
    }


MIN_FP8_COMPUTE_CAPABILITY: tuple[int, int] = (8, 9)


def _require_fp8_scaled_mm_capability(
    min_capability: tuple[int, int] = MIN_FP8_COMPUTE_CAPABILITY,
) -> tuple[int, int]:
    """Fail fast unless the active CUDA device supports FP8 `torch._scaled_mm`."""
    if not torch.cuda.is_available():
        raise RuntimeError(
            "apply_sm120_fp8_linear requires CUDA with FP8 _scaled_mm support "
            f"(compute capability >= {min_capability[0]}.{min_capability[1]}), but CUDA is unavailable."
        )
    cc = tuple(int(v) for v in torch.cuda.get_device_capability(0))
    if cc < min_capability:
        raise RuntimeError(
            f"apply_sm120_fp8_linear requires CUDA compute capability >= "
            f"{min_capability[0]}.{min_capability[1]} for FP8 _scaled_mm, but found SM{cc[0]}{cc[1]} ({cc})."
        )
    return (cc[0], cc[1])


class SM120FP8Linear(nn.Module):
    """Dynamic per-tensor float8_e4m3fn Linear wrapper via SM120 `torch._scaled_mm`."""

    def __init__(self, linear: nn.Linear):
        super().__init__()
        self.in_features = int(linear.in_features)
        self.out_features = int(linear.out_features)
        w = linear.weight.detach()
        w_amax = w.abs().amax().clamp(min=1e-12)
        w_scale = (w_amax / 448.0).to(torch.float32)
        w_fp8 = (w / w_scale).clamp(-448.0, 448.0).to(torch.float8_e4m3fn)
        self.register_buffer("weight_fp8", w_fp8.contiguous())
        self.register_buffer("weight_scale", w_scale)
        if linear.bias is not None:
            self.register_buffer("bias", linear.bias.detach().to(torch.bfloat16))
        else:
            self.bias = None

    def _fallback_linear(self, x: torch.Tensor) -> torch.Tensor:
        target_dtype = x.dtype
        w = (self.weight_fp8.to(torch.float32) * self.weight_scale.to(torch.float32)).to(target_dtype)
        bias = self.bias.to(target_dtype) if self.bias is not None else None
        return F.linear(x, w, bias)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        orig_shape = x.shape
        x2d = x.reshape(-1, self.in_features)
        m = int(x2d.shape[0])
        if (
            not x2d.is_cuda
            or m == 0
            or (m % 16 != 0)
            or (self.in_features % 16 != 0)
            or (self.out_features % 16 != 0)
            or x.dtype not in (torch.bfloat16, torch.float16)
        ):
            return self._fallback_linear(x)

        x_amax = x2d.abs().amax().clamp(min=1e-12)
        x_scale = (x_amax / 448.0).to(torch.float32)
        x_fp8 = (x2d / x_scale).clamp(-448.0, 448.0).to(torch.float8_e4m3fn).contiguous()
        if x_fp8.data_ptr() % 16 != 0 or self.weight_fp8.data_ptr() % 16 != 0:
            return self._fallback_linear(x)

        out_dtype = x.dtype
        bias = (
            self.bias.to(out_dtype)
            if (self.bias is not None and self.bias.dtype != out_dtype)
            else self.bias
        )
        out = torch._scaled_mm(
            x_fp8,
            self.weight_fp8.t(),
            scale_a=x_scale,
            scale_b=self.weight_scale,
            bias=bias,
            out_dtype=out_dtype,
            use_fast_accum=True,
        )
        return out.reshape(*orig_shape[:-1], self.out_features)


def apply_sm120_fp8_linear(
    generator: nn.Module,
    *,
    ffn_only: bool = False,
    min_capability: tuple[int, int] = MIN_FP8_COMPUTE_CAPABILITY,
) -> dict[str, int]:
    """Quantize WanAttentionBlock nn.Linear layers (in/out % 16 == 0) to FP8 `_scaled_mm`.

    Fails fast on GPUs lacking FP8 `_scaled_mm` support (e.g. SM80 A100 or CPU-only hosts).
    Keeps norms, modulation, embeddings, action adapter, and output head in bfloat16.
    """
    _require_fp8_scaled_mm_capability(min_capability)
    converted = 0
    skipped = 0
    blocks = getattr(generator, "blocks", None)
    if blocks is None:
        return {"converted": 0, "skipped": 0}

    def _replace_linear_children(parent: nn.Module, prefix: str) -> None:
        nonlocal converted, skipped
        for name, child in list(parent.named_children()):
            full_name = f"{prefix}.{name}" if prefix else name
            if isinstance(child, nn.Linear):
                if ffn_only and ".ffn." not in full_name:
                    skipped += 1
                    continue
                if child.in_features % 16 == 0 and child.out_features % 16 == 0:
                    setattr(parent, name, SM120FP8Linear(child))
                    converted += 1
                else:
                    skipped += 1
            else:
                _replace_linear_children(child, full_name)

    for idx, block in enumerate(blocks):
        _replace_linear_children(block, f"blocks.{idx}")
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
    return {"converted": converted, "skipped": skipped}
