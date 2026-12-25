"""Zero-compile PyTorch SDPA / SageAttention shim for SM80/SM120 GPUs when flash_attn wheel is absent.

Used as a PYTHONPATH fallback if `import flash_attn` is unavailable, preventing 20-30 min
nvcc source builds while dispatching zero-sync batch==1 paths via `sageattn` (when installed
and Lk >= 256) or PyTorch's bundled FlashAttention-2 CUDA kernel (`scaled_dot_product_attention`).
"""

from __future__ import annotations

from typing import Any

try:
    import torch  # type: ignore
    import torch.nn.functional as F  # type: ignore
except ModuleNotFoundError:
    torch = None  # type: ignore[assignment]
    F = None  # type: ignore[assignment]

try:
    from sageattention import sageattn as _sageattn  # type: ignore
except Exception:
    _sageattn = None

SUPPORTED_SAGE_HEAD_DIMS: tuple[int, ...] = (64, 96, 128)


def _require_torch() -> None:
    if torch is None or F is None:
        raise RuntimeError(
            "PyTorch is not installed; flash_attn_shim requires torch for attention execution."
        )


def _can_use_sageattn(
    qb: Any,
    kb: Any,
    vb: Any,
    *,
    dropout_p: float = 0.0,
    deterministic: bool = False,
) -> bool:
    """Return True only when tensors satisfy installed SageAttention CUDA/dtype/head_dim constraints."""
    if (
        torch is None
        or _sageattn is None
        or deterministic
        or dropout_p != 0.0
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


def _build_window_mask(
    seqlen_q: int,
    seqlen_k: int,
    *,
    causal: bool,
    window_size: tuple[int, int],
    device: torch.device,
) -> torch.Tensor | None:
    """Build FlashAttention-2 right-aligned sliding-window boolean mask (True = attend)."""
    left, right = int(window_size[0]), int(window_size[1])
    if left < 0 and right < 0:
        return None
    q_idx = torch.arange(seqlen_q, device=device).unsqueeze(1)
    k_idx = torch.arange(seqlen_k, device=device).unsqueeze(0)
    center = q_idx + (seqlen_k - seqlen_q)
    mask = torch.ones((seqlen_q, seqlen_k), dtype=torch.bool, device=device)
    if causal:
        mask = mask & (k_idx <= center)
    if left >= 0:
        mask = mask & (k_idx >= (center - left))
    if right >= 0:
        mask = mask & (k_idx <= (center + right))
    return mask


def _dispatch_sdpa_or_sage(
    qb: torch.Tensor,
    kb: torch.Tensor,
    vb: torch.Tensor,
    *,
    dropout_p: float = 0.0,
    softmax_scale: float | None = None,
    causal: bool = False,
    window_size: tuple[int, int] = (-1, -1),
    deterministic: bool = False,
) -> torch.Tensor:
    _require_torch()
    # qb, kb, vb: [B, H, L, D]
    mask = _build_window_mask(
        int(qb.shape[2]),
        int(kb.shape[2]),
        causal=causal,
        window_size=window_size,
        device=qb.device,
    )
    if mask is not None:
        has_valid = mask.any(dim=-1)
        if not bool(has_valid.all()):
            safe_mask = mask.clone()
            safe_mask[~has_valid, 0] = True
            ab = F.scaled_dot_product_attention(
                qb,
                kb,
                vb,
                attn_mask=safe_mask,
                dropout_p=dropout_p,
                is_causal=False,
                scale=softmax_scale,
                enable_gqa=(kb.shape[1] != qb.shape[1]),
            )
            return ab * has_valid.view(1, 1, -1, 1).to(ab.dtype)
        return F.scaled_dot_product_attention(
            qb,
            kb,
            vb,
            attn_mask=mask,
            dropout_p=dropout_p,
            is_causal=False,
            scale=softmax_scale,
            enable_gqa=(kb.shape[1] != qb.shape[1]),
        )

    if _can_use_sageattn(
        qb,
        kb,
        vb,
        dropout_p=dropout_p,
        deterministic=deterministic,
    ):
        return _sageattn(
            qb,
            kb,
            vb,
            tensor_layout="HND",
            is_causal=causal,
            sm_scale=softmax_scale,
        )
    return F.scaled_dot_product_attention(
        qb,
        kb,
        vb,
        dropout_p=dropout_p,
        is_causal=causal,
        scale=softmax_scale,
        enable_gqa=(kb.shape[1] != qb.shape[1]),
    )


def flash_attn_varlen_func(
    q: torch.Tensor,
    k: torch.Tensor,
    v: torch.Tensor,
    cu_seqlens_q: torch.Tensor,
    cu_seqlens_k: torch.Tensor,
    max_seqlen_q: int,
    max_seqlen_k: int,
    dropout_p: float = 0.0,
    softmax_scale: float | None = None,
    causal: bool = False,
    window_size: tuple[int, int] = (-1, -1),
    deterministic: bool = False,
    **_kwargs,
) -> torch.Tensor:
    _require_torch()
    # Shapes: q [total_q, nheads, headdim], k/v [total_k, nheads_k, headdim]
    batch_q = int(cu_seqlens_q.numel()) - 1
    batch_k = int(cu_seqlens_k.numel()) - 1
    if batch_q < 0 or batch_q != batch_k:
        raise ValueError(
            f"cu_seqlens_q and cu_seqlens_k must have matching length >= 1, got {cu_seqlens_q.numel()} and {cu_seqlens_k.numel()}"
        )

    out = torch.zeros_like(q)
    total_q = int(q.shape[0])
    total_k = int(k.shape[0])
    total_v = int(v.shape[0])
    for b in range(batch_q):
        qs = int(cu_seqlens_q[b].item())
        qe = int(cu_seqlens_q[b + 1].item())
        ks = int(cu_seqlens_k[b].item())
        ke = int(cu_seqlens_k[b + 1].item())
        if qs < 0 or qe < qs or qe > total_q:
            raise ValueError(f"Invalid cu_seqlens_q bounds [{qs}:{qe}] for total_q={total_q}")
        if ks < 0 or ke < ks or ke > total_k or ke > total_v:
            raise ValueError(f"Invalid cu_seqlens_k bounds [{ks}:{ke}] for total_k={total_k}, total_v={total_v}")
        if qe <= qs or ke <= ks:
            continue
        qb = q[qs:qe].transpose(0, 1).unsqueeze(0)
        kb = k[ks:ke].transpose(0, 1).unsqueeze(0)
        vb = v[ks:ke].transpose(0, 1).unsqueeze(0)
        ab = _dispatch_sdpa_or_sage(
            qb,
            kb,
            vb,
            dropout_p=dropout_p,
            softmax_scale=softmax_scale,
            causal=causal,
            window_size=window_size,
            deterministic=deterministic,
        )
        out[qs:qe] = ab.squeeze(0).transpose(0, 1)
    return out


def flash_attn_func(
    q: torch.Tensor,
    k: torch.Tensor,
    v: torch.Tensor,
    dropout_p: float = 0.0,
    softmax_scale: float | None = None,
    causal: bool = False,
    window_size: tuple[int, int] = (-1, -1),
    deterministic: bool = False,
    **_kwargs,
) -> torch.Tensor:
    _require_torch()
    # Shapes: [B, L, H, D]
    qb = q.transpose(1, 2)
    kb = k.transpose(1, 2)
    vb = v.transpose(1, 2)
    ab = _dispatch_sdpa_or_sage(
        qb,
        kb,
        vb,
        dropout_p=dropout_p,
        softmax_scale=softmax_scale,
        causal=causal,
        window_size=window_size,
        deterministic=deterministic,
    )
    return ab.transpose(1, 2)
