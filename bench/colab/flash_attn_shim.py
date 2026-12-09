"""Zero-compile PyTorch SDPA / SageAttention shim for SM80/SM120 GPUs when flash_attn wheel is absent.

Used as a PYTHONPATH fallback if `import flash_attn` is unavailable, preventing 20-30 min
nvcc source builds while dispatching zero-sync batch==1 paths via `sageattn` (when installed
and Lk >= 256) or PyTorch's bundled FlashAttention-2 CUDA kernel (`scaled_dot_product_attention`).
"""

from __future__ import annotations

import torch
import torch.nn.functional as F

try:
    from sageattention import sageattn as _sageattn  # type: ignore
except Exception:
    _sageattn = None


def _dispatch_sdpa_or_sage(
    qb: torch.Tensor,
    kb: torch.Tensor,
    vb: torch.Tensor,
    *,
    dropout_p: float = 0.0,
    softmax_scale: float | None = None,
    causal: bool = False,
    deterministic: bool = False,
) -> torch.Tensor:
    # qb, kb, vb: [1, H, L, D]
    if (
        _sageattn is not None
        and not deterministic
        and dropout_p == 0.0
        and qb.is_cuda
        and qb.shape[1] == kb.shape[1]
        and kb.shape[2] >= 256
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
    # Fast zero-sync path for batch == 1 (zero .item() GPU->CPU syncs, zero empty_like alloc)
    if cu_seqlens_q.shape[0] == 2:
        qb = q.transpose(0, 1).unsqueeze(0)  # [1, H, Lq, D]
        kb = k.transpose(0, 1).unsqueeze(0)  # [1, Hk, Lk, D]
        vb = v.transpose(0, 1).unsqueeze(0)
        ab = _dispatch_sdpa_or_sage(
            qb,
            kb,
            vb,
            dropout_p=dropout_p,
            softmax_scale=softmax_scale,
            causal=causal,
            deterministic=deterministic,
        )
        return ab.squeeze(0).transpose(0, 1)

    # Shapes: q [total_q, nheads, headdim], k/v [total_k, nheads_k, headdim]
    batch = int(cu_seqlens_q.numel()) - 1
    out = torch.empty_like(q)
    for b in range(batch):
        qs = int(cu_seqlens_q[b].item())
        qe = int(cu_seqlens_q[b + 1].item())
        ks = int(cu_seqlens_k[b].item())
        ke = int(cu_seqlens_k[b + 1].item())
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
    **_kwargs,
) -> torch.Tensor:
    # Shapes: [B, L, H, D]
    qb = q.transpose(1, 2)
    kb = k.transpose(1, 2)
    vb = v.transpose(1, 2)
    ab = F.scaled_dot_product_attention(
        qb,
        kb,
        vb,
        dropout_p=dropout_p,
        is_causal=causal,
        scale=softmax_scale,
        enable_gqa=(kb.shape[1] != qb.shape[1]),
    )
    return ab.transpose(1, 2)
