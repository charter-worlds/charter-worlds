"""Zero-compile PyTorch SDPA FlashAttention-2 shim for SM80/SM120 GPUs when flash_attn wheel is absent.

Used only as a PYTHONPATH fallback if `import flash_attn` is unavailable on the VM,
preventing 20-30 min nvcc source builds while still executing PyTorch's native
bundled FlashAttention-2 CUDA kernel via `torch.nn.functional.scaled_dot_product_attention`.
"""

from __future__ import annotations

import torch
import torch.nn.functional as F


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
        qb = q[qs:qe].transpose(0, 1).unsqueeze(0)  # [1, H, Lq, D]
        kb = k[ks:ke].transpose(0, 1).unsqueeze(0)  # [1, Hk, Lk, D]
        vb = v[ks:ke].transpose(0, 1).unsqueeze(0)
        if kb.shape[1] != qb.shape[1]:
            rep = qb.shape[1] // kb.shape[1]
            kb = kb.repeat_interleave(rep, dim=1)
            vb = vb.repeat_interleave(rep, dim=1)
        ab = F.scaled_dot_product_attention(
            qb,
            kb,
            vb,
            dropout_p=dropout_p,
            is_causal=causal,
            scale=softmax_scale,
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
        qb, kb, vb, dropout_p=dropout_p, is_causal=causal, scale=softmax_scale
    )
    return ab.transpose(1, 2)
