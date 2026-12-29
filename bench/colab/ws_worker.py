#!/usr/bin/env python3
"""Charter Worlds — Open-Source GPU WebSocket Worker (ws://127.0.0.1:8090).

Speaks the exact Track A binary+JSON contract consumed by `src/server/stage-relay.ts`:
  - On connect: emits `worker.hello` (`modelId`, `nativeWidth`, `nativeHeight`, `targetFps`, `gpuName`, `capabilities`)
  - Receives: `world_setup`, `user_action` (`key_down`/`key_up`), `input` (mid-stream text), `worker.stop`
  - Emits: Binary `[0x01, ...raw JPEG bytes]` frames streamed from causal 4-frame blocks

Works identically over:
  1) Native Windows RTX 5090 (SM120) or WSL2 loopback (`ws://127.0.0.1:8090`, `--backend zing-0.5`)
  2) Colab SSH port-forward (`ssh -L 8090:127.0.0.1:8090 ...`)
  3) `--backend mock` ($0 offline test worker)
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import binascii
import dataclasses
import gc
import hmac
import http
import io
import json
import os
import re
import signal
import sys
import threading
import time
from collections import deque
from pathlib import Path
from typing import Any

STAGE_BIN_JPEG = 0x01
SUPPORTED_BACKENDS: tuple[str, ...] = ("mock", "zing-0.5")
MAX_REF_IMAGE_BYTES = 8 * 1024 * 1024  # 8 MiB decoded reference image ceiling
MAX_WS_MESSAGE_BYTES = 12 * 1024 * 1024  # Accommodates base64 expansion of MAX_REF_IMAGE_BYTES + JSON overhead
MAX_REF_IMAGE_PIXELS = 16_777_216  # 16 MP decompression-bomb ceiling
_DATA_URI_IMAGE_RE = re.compile(r"^data:image/[a-zA-Z0-9.+-]+;base64,", re.IGNORECASE)
_WARNED_NO_PILLOW = False

# Minimal 3x5 bitmap glyphs for the pure-Python stdlib [MOCK] HUD fallback.
_BITMAP_3X5: dict[str, tuple[str, ...]] = {
    "M": ("#.#", "###", "###", "#.#", "#.#"),
    "O": ("###", "#.#", "#.#", "#.#", "###"),
    "C": ("###", "#..", "#..", "#..", "###"),
    "K": ("#.#", "#.#", "##.", "#.#", "#.#"),
    "W": ("#.#", "#.#", "###", "###", "#.#"),
    "A": (".#.", "#.#", "###", "#.#", "#.#"),
    "S": ("###", "#..", "###", "..#", "###"),
    "D": ("##.", "#.#", "#.#", "#.#", "##."),
    "I": ("###", ".#.", ".#.", ".#.", "###"),
    "J": ("..#", "..#", "..#", "#.#", "###"),
    "L": ("#..", "#..", "#..", "#..", "###"),
    "[": ("##.", "#..", "#..", "#..", "##."),
    "]": (".##", "..#", "..#", "..#", ".##"),
}

# ISO/IEC 10918-1 Annex K standard DC Huffman tables (luminance K.3, chrominance K.4).
_JPEG_DC_LUM_BITS = (0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0)
_JPEG_DC_CHR_BITS = (0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0)
_JPEG_DC_VALS = tuple(range(12))
# Minimal valid AC Huffman table containing only EOB (0x00) for DC-only baseline blocks.
_JPEG_AC_EOB_BITS = (1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
_JPEG_AC_EOB_VALS = (0x00,)

# Maps Genie/Stage-Relay wire keys (plus bare WASD/IJKL) -> Zing [w, a, s, d, i, j, k, l] bit index
KEY_TO_ZING_INDEX: dict[str, int] = {
    "key_w": 0,
    "w": 0,
    "key_a": 1,
    "a": 1,
    "key_s": 2,
    "s": 2,
    "key_d": 3,
    "d": 3,
    "arrow_up": 4,
    "i": 4,
    "arrow_left": 5,
    "j": 5,
    "arrow_down": 6,
    "k": 6,
    "arrow_right": 7,
    "l": 7,
}


def build_hello(backend: str, gpu_name: str, target_fps: int = 8) -> dict[str, Any]:
    if backend == "zing-0.5":
        return {
            "type": "worker.hello",
            "modelId": "zing-0.5",
            "executionMode": "generative",
            "nativeWidth": 832,
            "nativeHeight": 480,
            "targetFps": target_fps,
            "gpuName": gpu_name,
            "capabilities": {
                "requiresSeedImage": False,
                "supportsMidSessionTextSteering": True,
                "nativeAudioOutput": False,
            },
        }
    if backend == "mock":
        return {
            "type": "worker.hello",
            "modelId": "mock-open-source-worker",
            "executionMode": "mock",
            "nativeWidth": 832,
            "nativeHeight": 480,
            "targetFps": 24,
            "gpuName": gpu_name,
            "capabilities": {
                "requiresSeedImage": False,
                "supportsMidSessionTextSteering": True,
                "nativeAudioOutput": False,
            },
        }
    raise NotImplementedError(
        f"Backend {backend!r} is not implemented in ws_worker.py. "
        f"Supported backends: {', '.join(SUPPORTED_BACKENDS)}."
    )


def _parse_json_object(raw: str) -> dict[str, Any]:
    try:
        parsed = json.loads(raw)
    except (json.JSONDecodeError, TypeError, ValueError) as exc:
        raise ValueError(f"Malformed JSON message: {exc}") from exc
    if not isinstance(parsed, dict):
        raise ValueError("WebSocket message payload must be a JSON object")
    return parsed


def _decode_reference_image_bytes(raw_data: Any, *, max_bytes: int = MAX_REF_IMAGE_BYTES) -> bytes:
    if not isinstance(raw_data, str):
        raise ValueError("reference_image.data must be a base64 string")
    cleaned = raw_data.strip()
    if cleaned.lower().startswith("data:"):
        match = _DATA_URI_IMAGE_RE.match(cleaned)
        if not match:
            raise ValueError("reference_image.data must be raw base64 or a data:image/<type>;base64,... URI")
        cleaned = cleaned[match.end() :].strip()
    if not cleaned:
        raise ValueError("reference_image.data is empty")
    max_b64_len = ((max_bytes + 2) // 3) * 4
    if len(cleaned) > max_b64_len:
        raise ValueError(f"reference_image.data exceeds maximum allowed size ({max_bytes} bytes)")
    try:
        raw_bytes = base64.b64decode(cleaned, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError(f"Invalid base64 in reference_image.data: {exc}") from exc
    if not raw_bytes:
        raise ValueError("Decoded reference_image.data is empty")
    if len(raw_bytes) > max_bytes:
        raise ValueError(f"Decoded reference_image exceeds {max_bytes} byte ceiling ({len(raw_bytes)} bytes)")
    return raw_bytes


def _validate_image_bytes(raw_bytes: bytes, *, max_pixels: int = MAX_REF_IMAGE_PIXELS) -> None:
    try:
        from PIL import Image, UnidentifiedImageError  # type: ignore
    except ImportError:
        return
    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            width, height = img.size
            if width <= 0 or height <= 0 or (width * height) > max_pixels:
                raise ValueError(
                    f"Reference image dimensions {width}x{height} exceed {max_pixels} pixel limit"
                )
            img.verify()
    except ValueError:
        raise
    except (Image.DecompressionBombError, UnidentifiedImageError, OSError) as exc:
        raise ValueError(f"Invalid reference image: {exc}") from exc


def _extract_prompt(msg: dict[str, Any]) -> str:
    wp = msg.get("world_prompt")
    if isinstance(wp, dict) and wp.get("text"):
        return str(wp["text"]).strip()
    if msg.get("prompt"):
        return str(msg["prompt"]).strip()
    if msg.get("text"):
        return str(msg["text"]).strip()
    return "First-person POV inside a richly textured fantasy chamber with subtle ambient light."


def _extract_impulse_text(msg: dict[str, Any]) -> str:
    content = msg.get("content")
    if isinstance(content, list):
        parts = [str(item.get("text") or "").strip() for item in content if isinstance(item, dict)]
        joined = " ".join(p for p in parts if p)
        if joined:
            return joined
    if msg.get("text"):
        return str(msg["text"]).strip()
    return ""


def _jpeg_encode_rgb(rgb_u8: Any, quality: int = 85) -> bytes:
    import cv2

    bgr = cv2.cvtColor(rgb_u8, cv2.COLOR_RGB2BGR)
    ok, buf = cv2.imencode(".jpg", bgr, [int(cv2.IMWRITE_JPEG_QUALITY), int(quality)])
    if not ok:
        raise RuntimeError("cv2.imencode JPEG failed")
    return buf.tobytes()


def _build_huffman_table(bits: tuple[int, ...], vals: tuple[int, ...]) -> dict[int, tuple[int, int]]:
    table: dict[int, tuple[int, int]] = {}
    code = 0
    idx = 0
    for bit_len_idx, count in enumerate(bits):
        length = bit_len_idx + 1
        for _ in range(count):
            table[vals[idx]] = (code, length)
            code += 1
            idx += 1
        code <<= 1
    return table


_JPEG_DC_LUM_CODES = _build_huffman_table(_JPEG_DC_LUM_BITS, _JPEG_DC_VALS)
_JPEG_DC_CHR_CODES = _build_huffman_table(_JPEG_DC_CHR_BITS, _JPEG_DC_VALS)


class _JpegBitWriter:
    """Packs MSB-first Huffman bits with ISO 10918-1 0xFF->0xFF00 byte stuffing."""

    def __init__(self) -> None:
        self.buf = bytearray()
        self.acc = 0
        self.nbits = 0

    def write(self, code: int, length: int) -> None:
        self.acc = (self.acc << length) | code
        self.nbits += length
        while self.nbits >= 8:
            self.nbits -= 8
            byte = (self.acc >> self.nbits) & 0xFF
            self.buf.append(byte)
            if byte == 0xFF:
                self.buf.append(0x00)
        self.acc &= (1 << self.nbits) - 1

    def flush(self) -> bytes:
        if self.nbits > 0:
            pad = 8 - self.nbits
            self.write((1 << pad) - 1, pad)
        return bytes(self.buf)


def _encode_dc_diff(bw: _JpegBitWriter, diff: int, table: dict[int, tuple[int, int]]) -> None:
    if diff == 0:
        code, length = table[0]
        bw.write(code, length)
        return
    if diff > 0:
        size = diff.bit_length()
        amp = diff
    else:
        abs_d = -diff
        size = abs_d.bit_length()
        amp = diff + (1 << size) - 1
    code, length = table[size]
    bw.write(code, length)
    bw.write(amp, size)


def _encode_baseline_block_grid_jpeg(
    block_rgb: list[list[tuple[int, int, int]]],
    *,
    comment: str = "",
) -> bytes:
    """Pure-Python ISO/IEC 10918-1 baseline JFIF/JPEG (4:4:4 SOF0, DC-only 8x8 blocks)."""
    grid_h = len(block_rgb)
    grid_w = len(block_rgb[0])
    img_w = grid_w * 8
    img_h = grid_h * 8

    out = bytearray()
    # SOI + APP0 (JFIF 1.01)
    out.extend(b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00")
    if comment:
        cbytes = comment.encode("utf-8", errors="replace")[:512]
        clen = len(cbytes) + 2
        out.extend(b"\xff\xfe" + clen.to_bytes(2, "big") + cbytes)

    # DQT (table 0 = luminance, table 1 = chrominance; Q=8 so DC = round(8*(v-128)/8) = v-128)
    q_body = bytes([8] * 64)
    out.extend(b"\xff\xdb\x00\x43\x00" + q_body)
    out.extend(b"\xff\xdb\x00\x43\x01" + q_body)

    # SOF0: baseline DCT, 8-bit, 3 components (Y, Cb, Cr), 4:4:4 sampling
    sof_len = 8 + 3 * 3
    out.extend(
        b"\xff\xc0"
        + sof_len.to_bytes(2, "big")
        + bytes(
            [
                8,
                (img_h >> 8) & 0xFF,
                img_h & 0xFF,
                (img_w >> 8) & 0xFF,
                img_w & 0xFF,
                3,
                1,
                0x11,
                0,
                2,
                0x11,
                1,
                3,
                0x11,
                1,
            ]
        )
    )

    # DHT: DC lum (0x00), DC chr (0x01), AC lum (0x10), AC chr (0x11)
    for tc_th, bits, vals in (
        (0x00, _JPEG_DC_LUM_BITS, _JPEG_DC_VALS),
        (0x01, _JPEG_DC_CHR_BITS, _JPEG_DC_VALS),
        (0x10, _JPEG_AC_EOB_BITS, _JPEG_AC_EOB_VALS),
        (0x11, _JPEG_AC_EOB_BITS, _JPEG_AC_EOB_VALS),
    ):
        body = bytes([tc_th]) + bytes(bits) + bytes(vals)
        out.extend(b"\xff\xc4" + (len(body) + 2).to_bytes(2, "big") + body)

    # SOS header
    out.extend(b"\xff\xda\x00\x0c\x03\x01\x00\x02\x11\x03\x11\x00\x3f\x00")

    bw = _JpegBitWriter()
    prev_y = 0
    prev_cb = 0
    prev_cr = 0
    lum_tbl = _JPEG_DC_LUM_CODES
    chr_tbl = _JPEG_DC_CHR_CODES
    for row in block_rgb:
        for r, g, b in row:
            y = int(0.299 * r + 0.587 * g + 0.114 * b) - 128
            cb = int(-0.168736 * r - 0.331264 * g + 0.5 * b)
            cr = int(0.5 * r - 0.418688 * g - 0.081312 * b)
            if y < -128:
                y = -128
            elif y > 127:
                y = 127
            if cb < -128:
                cb = -128
            elif cb > 127:
                cb = 127
            if cr < -128:
                cr = -128
            elif cr > 127:
                cr = 127

            _encode_dc_diff(bw, y - prev_y, lum_tbl)
            bw.write(0, 1)  # AC EOB
            prev_y = y

            _encode_dc_diff(bw, cb - prev_cb, chr_tbl)
            bw.write(0, 1)  # AC EOB
            prev_cb = cb

            _encode_dc_diff(bw, cr - prev_cr, chr_tbl)
            bw.write(0, 1)  # AC EOB
            prev_cr = cr

    out.extend(bw.flush())
    out.extend(b"\xff\xd9")
    return bytes(out)


def _normalize_active_key_labels(held_keys: set[str] | frozenset[str]) -> list[str]:
    idx_to_label = ("W", "A", "S", "D", "I", "J", "K", "L")
    active = {idx_to_label[KEY_TO_ZING_INDEX[k.lower()]] for k in held_keys if k.lower() in KEY_TO_ZING_INDEX}
    return [lbl for lbl in idx_to_label if lbl in active]


def _text_checksum_color(text: str, base: tuple[int, int, int]) -> tuple[int, int, int]:
    acc = 2166136261
    for ch in text.encode("utf-8", errors="replace"):
        acc ^= ch
        acc = (acc * 16777619) & 0xFFFFFFFF
    return (
        max(0, min(255, base[0] + ((acc & 0x3F) - 32))),
        max(0, min(255, base[1] + (((acc >> 6) & 0x3F) - 32))),
        max(0, min(255, base[2] + (((acc >> 12) & 0x3F) - 32))),
    )


def _stamp_bitmap_text(
    grid: list[list[tuple[int, int, int]]],
    text: str,
    x0: int,
    y0: int,
    color: tuple[int, int, int],
) -> None:
    gh = len(grid)
    gw = len(grid[0])
    cursor = x0
    for ch in text.upper():
        glyph = _BITMAP_3X5.get(ch)
        if glyph is None:
            cursor += 2
            continue
        for dy, row_str in enumerate(glyph):
            gy = y0 + dy
            if not (0 <= gy < gh):
                continue
            for dx, px in enumerate(row_str):
                gx = cursor + dx
                if px == "#" and 0 <= gx < gw:
                    grid[gy][gx] = color
        cursor += 4


def _render_mock_hud_stdlib(
    *,
    frame_index: int,
    fps: float,
    target_fps: int,
    active_labels: list[str],
    prompt: str,
    latest_impulse: str,
    seed_image_bytes: bytes | None,
    width: int,
    height: int,
) -> bytes:
    """Pure-Python baseline JPEG fallback when Pillow is unavailable."""
    gw = max(32, width // 8)
    gh = max(24, height // 8)
    bg_dark = (22, 28, 40)
    grid_line = (38, 50, 68)
    horizon_color = (52, 68, 92)
    hud_bg = (14, 18, 28)
    badge_bg = (217, 138, 24)
    badge_fg = (18, 18, 22)
    key_off = (52, 60, 76)
    key_on = (56, 189, 128)
    text_fg = (232, 238, 248)

    dx = ((1 if "D" in active_labels else 0) - (1 if "A" in active_labels else 0)) * 2
    dx += ((1 if "L" in active_labels else 0) - (1 if "J" in active_labels else 0)) * 3
    dy = ((1 if "S" in active_labels else 0) - (1 if "W" in active_labels else 0)) * 1
    dy += ((1 if "K" in active_labels else 0) - (1 if "I" in active_labels else 0)) * 2
    shift_x = (frame_index // 2 + dx * 3) % 8
    horizon_y = max(10, min(gh - 12, gh // 2 + dy * 2))

    grid: list[list[tuple[int, int, int]]] = []
    for gy in range(gh):
        row: list[tuple[int, int, int]] = []
        for gx in range(gw):
            if gy == horizon_y:
                row.append(horizon_color)
            elif gy > horizon_y and ((gx + shift_x) % 8 == 0 or (gy - horizon_y) % 4 == 0):
                row.append(grid_line)
            else:
                row.append(bg_dark)
        grid.append(row)

    # Top HUD bar + [MOCK] badge
    for gy in range(min(9, gh)):
        for gx in range(gw):
            grid[gy][gx] = hud_bg
    for gy in range(1, min(8, gh)):
        for gx in range(1, min(27, gw)):
            grid[gy][gx] = badge_bg
    _stamp_bitmap_text(grid, "[MOCK]", 2, 2, badge_fg)

    # Frame progress indicator across the top bar
    bar_x0 = min(30, gw - 1)
    bar_w = max(1, gw - bar_x0 - 2)
    lit = frame_index % bar_w
    for gy in (2, 3):
        if gy < gh:
            for i in range(bar_w):
                grid[gy][bar_x0 + i] = (96, 165, 250) if i <= lit else (42, 52, 68)

    # Prompt / seed visual signature strip
    prompt_color = _text_checksum_color(prompt or "default", (84, 128, 176))
    seed_color = (
        _text_checksum_color(str(len(seed_image_bytes)), (120, 152, 112))
        if seed_image_bytes
        else (58, 68, 86)
    )
    for gx in range(bar_x0, min(bar_x0 + 18, gw - 2)):
        if 5 < gh:
            grid[5][gx] = prompt_color
        if 6 < gh:
            grid[6][gx] = seed_color

    # Bottom HUD bar with WASD/IJKL key pills and impulse caption strip
    bot_y = max(0, gh - 11)
    for gy in range(bot_y, gh):
        for gx in range(gw):
            grid[gy][gx] = hud_bg

    # Render W/A/S/D and I/J/K/L pills
    for idx, label in enumerate(("W", "A", "S", "D", "I", "J", "K", "L")):
        px0 = 2 + idx * 6 + (3 if idx >= 4 else 0)
        py0 = bot_y + 2
        if px0 + 4 >= gw or py0 + 6 >= gh:
            continue
        fill = key_on if label in active_labels else key_off
        for gy in range(py0, py0 + 7):
            for gx in range(px0, px0 + 5):
                grid[gy][gx] = fill
        _stamp_bitmap_text(grid, label, px0 + 1, py0 + 1, badge_fg if label in active_labels else text_fg)

    # Impulse status bar on bottom right
    imp_x0 = min(56, gw - 2)
    imp_color = _text_checksum_color(latest_impulse, (245, 158, 11)) if latest_impulse else (42, 52, 68)
    for gy in range(bot_y + 3, min(bot_y + 7, gh)):
        for gx in range(imp_x0, gw - 2):
            grid[gy][gx] = imp_color

    meta_prompt = " ".join((prompt or "").split())[:64]
    meta_imp = " ".join((latest_impulse or "").split())[:64]
    comment = (
        f"MOCK frame={frame_index} fps={fps:.1f}/{target_fps} "
        f"keys={','.join(active_labels) or 'none'} "
        f"seed={'yes' if seed_image_bytes else 'no'} "
        f"prompt={meta_prompt} impulse={meta_imp}"
    )
    return _encode_baseline_block_grid_jpeg(grid, comment=comment)


def render_mock_hud_jpeg(
    *,
    frame_index: int = 0,
    fps: float = 0.0,
    target_fps: int = 24,
    held_keys: set[str] | frozenset[str] = frozenset(),
    prompt: str = "",
    latest_impulse: str = "",
    seed_image_bytes: bytes | None = None,
    width: int = 832,
    height: int = 480,
    quality: int = 80,
) -> bytes:
    """Render an interactive [MOCK] HUD frame as a true JPEG (Pillow primary, pure-Python fallback)."""
    global _WARNED_NO_PILLOW
    active_labels = _normalize_active_key_labels(held_keys)
    clean_prompt = " ".join((prompt or "").split())
    prompt_snippet = (clean_prompt[:68] + "...") if len(clean_prompt) > 71 else clean_prompt
    clean_impulse = " ".join((latest_impulse or "").split())
    impulse_snippet = (clean_impulse[:68] + "...") if len(clean_impulse) > 71 else clean_impulse

    try:
        from PIL import Image, ImageDraw, ImageFont  # type: ignore
    except ImportError:
        if not _WARNED_NO_PILLOW:
            _WARNED_NO_PILLOW = True
            print(
                "[ws_worker:mock] WARNING: Pillow not installed; using pure-Python baseline JPEG [MOCK] HUD fallback.",
                file=sys.stderr,
                flush=True,
            )
        return _render_mock_hud_stdlib(
            frame_index=frame_index,
            fps=fps,
            target_fps=target_fps,
            active_labels=active_labels,
            prompt=clean_prompt,
            latest_impulse=clean_impulse,
            seed_image_bytes=seed_image_bytes,
            width=width,
            height=height,
        )

    if seed_image_bytes:
        try:
            with Image.open(io.BytesIO(seed_image_bytes)) as src:
                img = src.convert("RGB").resize((width, height), Image.Resampling.BICUBIC)
        except Exception as exc:
            raise ValueError(f"Failed to decode reference image for mock HUD: {exc}") from exc
    else:
        img = Image.new("RGB", (width, height), (22, 28, 40))
        bg_draw = ImageDraw.Draw(img)
        dx = ((1 if "D" in active_labels else 0) - (1 if "A" in active_labels else 0)) * 20
        dx += ((1 if "L" in active_labels else 0) - (1 if "J" in active_labels else 0)) * 28
        dy = ((1 if "S" in active_labels else 0) - (1 if "W" in active_labels else 0)) * 12
        dy += ((1 if "K" in active_labels else 0) - (1 if "I" in active_labels else 0)) * 18
        horizon_y = max(90, min(height - 110, height // 2 + dy))
        bg_draw.line([(0, horizon_y), (width, horizon_y)], fill=(70, 92, 124), width=2)
        grid_shift = (frame_index * 6 + dx) % 64
        for gx in range(-64, width + 64, 64):
            bg_draw.line([(gx + grid_shift, horizon_y), (gx + grid_shift * 2 - 64, height)], fill=(42, 56, 78), width=1)
        for gy in range(horizon_y + 24, height, 32):
            bg_draw.line([(0, gy), (width, gy)], fill=(38, 50, 70), width=1)

    draw = ImageDraw.Draw(img)
    font = ImageFont.load_default()

    # Top HUD bar
    draw.rectangle([0, 0, width, 54], fill=(14, 18, 28))
    draw.rectangle([12, 10, 88, 38], fill=(217, 138, 24))
    draw.text((22, 18), "[MOCK]", fill=(18, 18, 22), font=font)
    draw.text((104, 10), f"FRAME #{frame_index:04d}   FPS {fps:.1f}/{target_fps}", fill=(232, 238, 248), font=font)
    draw.text((104, 28), f"PROMPT: {prompt_snippet or '(none)'}", fill=(176, 192, 214), font=font)

    # Bottom HUD bar with WASD / IJKL indicators + impulse text
    draw.rectangle([0, height - 66, width, height], fill=(14, 18, 28))
    for idx, label in enumerate(("W", "A", "S", "D", "I", "J", "K", "L")):
        x0 = 14 + idx * 34 + (14 if idx >= 4 else 0)
        y0 = height - 48
        is_on = label in active_labels
        draw.rectangle([x0, y0, x0 + 28, y0 + 28], fill=(56, 189, 128) if is_on else (46, 54, 70))
        draw.text((x0 + 10, y0 + 8), label, fill=(14, 18, 24) if is_on else (216, 224, 238), font=font)

    imp_text = f"IMPULSE: {impulse_snippet}" if impulse_snippet else "IMPULSE: (none)"
    draw.text((310, height - 40), imp_text, fill=(248, 196, 84) if impulse_snippet else (142, 156, 178), font=font)

    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=int(quality))
    return buf.getvalue()


@dataclasses.dataclass
class MockSessionState:
    """Tracks interactive mock worker session state independently of WebSocket transport."""

    target_fps: int = 24
    prompt: str = ""
    latest_impulse: str = ""
    held_keys: set[str] = dataclasses.field(default_factory=set)
    seed_image_bytes: bytes | None = None
    frame_index: int = 0
    started_at: float | None = None

    def apply_event(self, msg: dict[str, Any]) -> str | None:
        """Apply a decoded client JSON message. Returns an error message on invalid input."""
        etype = msg.get("event_type") or msg.get("type")
        if etype == "world_setup":
            ref = msg.get("reference_image")
            new_seed = self.seed_image_bytes
            if ref is not None:
                if not isinstance(ref, dict):
                    return "reference_image must be a JSON object"
                if ref.get("data") is not None:
                    try:
                        decoded_seed = _decode_reference_image_bytes(ref["data"])
                        _validate_image_bytes(decoded_seed)
                    except ValueError as exc:
                        return str(exc)
                    new_seed = decoded_seed
            self.prompt = _extract_prompt(msg)
            self.seed_image_bytes = new_seed
            self.frame_index = 0
            self.started_at = time.monotonic()
            return None
        if etype == "user_action":
            key_name = str(msg.get("input") or "").lower()
            act = str(msg.get("action") or "")
            if act == "key_down" and key_name in KEY_TO_ZING_INDEX:
                self.held_keys.add(key_name)
            elif act == "key_up":
                self.held_keys.discard(key_name)
            return None
        if etype == "input":
            imp = _extract_impulse_text(msg)
            if imp:
                self.latest_impulse = imp
            return None
        return None

    def next_frame_jpeg(self) -> bytes:
        self.frame_index += 1
        elapsed = (time.monotonic() - self.started_at) if self.started_at is not None else 0.0
        measured_fps = (self.frame_index / elapsed) if elapsed > 0.01 else float(self.target_fps)
        return render_mock_hud_jpeg(
            frame_index=self.frame_index,
            fps=min(measured_fps, float(self.target_fps)),
            target_fps=self.target_fps,
            held_keys=self.held_keys,
            prompt=self.prompt,
            latest_impulse=self.latest_impulse,
            seed_image_bytes=self.seed_image_bytes,
        )


class ZingStreamingEngine:
    """Pre-loaded Zing-0.5 causal streaming engine with Stage B SM120 optimizations."""

    def __init__(
        self,
        *,
        zing_repo: Path,
        model_dir: str,
        precision: str,
        local_attn_size: int,
        sink_size: int,
        memory_fraction: float,
        frames_per_block: int,
    ) -> None:
        os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")
        sys.path.insert(0, str(zing_repo / "src"))
        sys.path.insert(0, str(Path(__file__).resolve().parent))

        # Guard diffusers==0.35.0 torchao/xformers clashes before importing torch/diffusers
        sys.modules["torchao"] = None  # type: ignore[assignment]
        sys.modules["xformers"] = None  # type: ignore[assignment]
        sys.modules["xformers.ops"] = None  # type: ignore[assignment]

        import torch
        from zing_v0_5.config import load_config, with_cache_window  # type: ignore
        from zing_v0_5.pipeline import InferencePipeline  # type: ignore
        from zing_optim import (  # type: ignore
            apply_sm120_fp8_linear,
            enable_tiled_vae,
            patch_zing_zero_sync_attention,
        )

        if not torch.cuda.is_available():
            raise RuntimeError("CUDA GPU is required for --backend zing-0.5")
        if 0.0 < memory_fraction < 1.0:
            torch.cuda.set_per_process_memory_fraction(memory_fraction, 0)

        torch.set_grad_enabled(False)
        self.torch = torch
        self.gpu_lock = threading.Lock()
        self.frames_per_block = max(1, int(frames_per_block))

        cfg_path = zing_repo / "config" / "zing.yaml"
        cfg = load_config(cfg_path)
        cfg = with_cache_window(cfg, local_attn_size, sink_size)
        cfg = dataclasses.replace(
            cfg,
            inference=dataclasses.replace(cfg.inference, frames_per_block=self.frames_per_block),
        )
        self.config = cfg

        if model_dir and (Path(model_dir) / "generator" / "model.pt").exists():
            model_root = Path(model_dir)
        else:
            from huggingface_hub import snapshot_download

            try:
                model_root = Path(snapshot_download(repo_id="seedleap/zing-0.5", local_files_only=True))
            except Exception:
                model_root = Path(snapshot_download(repo_id="seedleap/zing-0.5"))

        pretrained_dir = str(model_root / "pretrained")
        checkpoint = str(model_root / "generator" / "model.pt")
        t0 = time.perf_counter()
        self.pipeline = InferencePipeline(cfg, pretrained_dir, checkpoint)
        self.device = self.pipeline.device

        attn_info = patch_zing_zero_sync_attention(use_sage=True)
        enable_tiled_vae(self.pipeline.vae)

        cc = torch.cuda.get_device_capability(0)
        resolved_prec = precision
        if resolved_prec == "auto":
            resolved_prec = "fp8-ffn" if cc[0] >= 12 else "bf16"
        self.precision_mode = resolved_prec

        if resolved_prec == "fp8-ffn":
            fp8_info = apply_sm120_fp8_linear(self.pipeline.generator, ffn_only=True)
        elif resolved_prec == "fp8-sm120":
            fp8_info = apply_sm120_fp8_linear(self.pipeline.generator, ffn_only=False)
        else:
            fp8_info = {"converted": 0, "skipped": 0}

        self.gpu_name = torch.cuda.get_device_properties(0).name
        self._warmup()
        load_s = time.perf_counter() - t0
        print(
            f"[ws_worker:zing-0.5] Ready in {load_s:.1f}s on {self.gpu_name} "
            f"(precision={resolved_prec}, fp8={fp8_info}, attn={attn_info}, fpb={self.frames_per_block})",
            flush=True,
        )

    def _warmup(self) -> None:
        """Warm up generator + SageAttention + VAE kernels before opening WebSocket port."""
        torch = self.torch
        from zing_optim import decode_streaming_block  # type: ignore

        with torch.no_grad():
            cache = self.pipeline.generator.make_kv_cache()
            ctx = (
                torch.zeros((512, 4096), device=self.device, dtype=torch.bfloat16),
                torch.tensor([512], device=self.device, dtype=torch.int32),
            )
            self.pipeline.vae.to(self.device)
            prev = None
            for _ in range(2):
                cur = torch.randn((1, self.frames_per_block, 48, 30, 52), device=self.device, dtype=torch.bfloat16)
                act = torch.zeros((1, self.frames_per_block, 4, 8), device=self.device, dtype=torch.float32)
                t0 = torch.full((1, self.frames_per_block), 500.0, device=self.device, dtype=torch.float32)
                pred = self.pipeline._model_flow(cur, t0, ctx, cache, "active", act, False)
                tz = torch.zeros((1, self.frames_per_block), device=self.device, dtype=torch.float32)
                self.pipeline._model_flow(pred, tz, ctx, cache, "final", act, False)
                _ = decode_streaming_block(
                    self.pipeline.vae,
                    prev,
                    pred,
                    tiled=(self.frames_per_block > 2),
                )
                prev = pred if prev is None else torch.cat((prev, pred), dim=1)[:, -2:]
            self.pipeline.vae.to("cpu")
            del cache, ctx, prev
            gc.collect()
            torch.cuda.empty_cache()

    def encode_prompt(self, text: str, *, allow_gpu: bool) -> tuple[Any, Any]:
        torch = self.torch
        if allow_gpu:
            self.pipeline.text_encoder.to(self.device)
            try:
                emb, lens = self.pipeline.text_encoder.encode([text])
            finally:
                self.pipeline.text_encoder.to("cpu")
                torch.cuda.empty_cache()
        else:
            self.pipeline.text_encoder.to("cpu")
            emb, lens = self.pipeline.text_encoder.encode([text])
        return emb.to(device=self.device, dtype=torch.bfloat16), lens.to(device=self.device)

    def run_session(
        self,
        *,
        base_prompt: str,
        ref_b64: str | None,
        state_lock: threading.Lock,
        held_keys: set[str],
        pending_impulse: list[str | None],
        stop_event: threading.Event,
        emit_jpeg: Any,
    ) -> None:
        import numpy as np
        from PIL import Image
        from zing_v0_5.scheduler import DmdScheduler  # type: ignore
        from zing_optim import decode_streaming_block, decoded_to_uint8_frames  # type: ignore

        torch = self.torch
        with self.gpu_lock, torch.no_grad():
            torch.manual_seed(42)
            torch.cuda.manual_seed_all(42)
            cache = None
            ctx = None
            prev_latents = None
            try:
                # 1) Immediate anchor frame emission if reference_image provided
                ref_tensor = None
                if ref_b64:
                    raw_bytes = _decode_reference_image_bytes(ref_b64)
                    _validate_image_bytes(raw_bytes)
                    try:
                        with Image.open(io.BytesIO(raw_bytes)) as img:
                            width, height = img.size
                            if width <= 0 or height <= 0 or (width * height) > MAX_REF_IMAGE_PIXELS:
                                raise ValueError(
                                    f"Reference image dimensions {width}x{height} exceed {MAX_REF_IMAGE_PIXELS} pixel limit"
                                )
                            rgb = img.convert("RGB").resize((832, 480), Image.Resampling.BICUBIC)
                            pixels = np.asarray(rgb, dtype=np.uint8).copy()
                    except ValueError:
                        raise
                    except Exception as exc:
                        raise ValueError(f"Failed to decode reference image: {exc}") from exc
                    emit_jpeg(_jpeg_encode_rgb(pixels, quality=85))
                    ref_tensor = torch.from_numpy(pixels).permute(2, 0, 1).unsqueeze(0).unsqueeze(2)

                # 2) Encode initial prompt (before allocating KV cache)
                ctx = self.encode_prompt(base_prompt, allow_gpu=True)
                cache = self.pipeline.generator.make_kv_cache()

                if ref_tensor is not None:
                    ref_lat = self.pipeline.encode_reference(ref_tensor).to(
                        device=self.device, dtype=torch.bfloat16
                    )
                    self.pipeline.vae.to(self.device)
                    zero_t = torch.zeros((1, 1), device=self.device, dtype=torch.float32)
                    zero_act = torch.zeros((1, 1, 4, 8), device=self.device, dtype=torch.float32)
                    self.pipeline._model_flow(ref_lat, zero_t, ctx, cache, "final", zero_act, False)
                    prev_latents = ref_lat
                else:
                    self.pipeline.vae.to(self.device)
                    scheduler = DmdScheduler(self.config.inference).to(self.device)
                    cur = torch.randn((1, 1, 48, 30, 52), device=self.device, dtype=torch.bfloat16)
                    zero_act = torch.zeros((1, 1, 4, 8), device=self.device, dtype=torch.float32)
                    for ts in scheduler.timesteps:
                        st = ts * torch.ones((1, 1), device=self.device, dtype=torch.float32)
                        pred = self.pipeline._model_flow(cur, st, ctx, cache, "active", zero_act, False)
                        cur, _ = scheduler.step(pred, cur)
                    zero_t = torch.zeros((1, 1), device=self.device, dtype=torch.float32)
                    self.pipeline._model_flow(cur, zero_t, ctx, cache, "final", zero_act, False)
                    rgb_t = decode_streaming_block(self.pipeline.vae, None, cur, tiled=False)
                    frames_u8 = decoded_to_uint8_frames(rgb_t).numpy()[0]
                    for fr in frames_u8:
                        emit_jpeg(_jpeg_encode_rgb(fr, quality=85))
                    prev_latents = cur

                # 3) Continuous causal streaming loop (1 latent block = 4 RGB frames per step)
                fpb = self.frames_per_block
                use_tiled = fpb > 2
                while not stop_event.is_set():
                    with state_lock:
                        active_keys = set(held_keys)
                        impulse_txt = pending_impulse[0]
                        pending_impulse[0] = None

                    prompt_switch = False
                    if impulse_txt:
                        steered_prompt = f"{base_prompt} {impulse_txt}".strip()
                        ctx = self.encode_prompt(steered_prompt, allow_gpu=False)
                        prompt_switch = True

                    act_vec = [0.0] * 8
                    for k in active_keys:
                        idx = KEY_TO_ZING_INDEX.get(k)
                        if idx is not None:
                            act_vec[idx] = 1.0
                    action = (
                        torch.tensor(act_vec, device=self.device, dtype=torch.float32)
                        .view(1, 1, 1, 8)
                        .expand(1, fpb, 4, 8)
                        .contiguous()
                    )

                    scheduler = DmdScheduler(self.config.inference).to(self.device)
                    cur = torch.randn((1, fpb, 48, 30, 52), device=self.device, dtype=torch.bfloat16)
                    for step_idx, ts in enumerate(scheduler.timesteps):
                        if stop_event.is_set():
                            break
                        st = ts * torch.ones((1, fpb), device=self.device, dtype=torch.float32)
                        pred = self.pipeline._model_flow(
                            cur,
                            st,
                            ctx,
                            cache,
                            "active",
                            action,
                            prompt_switch and step_idx == 0,
                        )
                        cur, _ = scheduler.step(pred, cur)

                    if stop_event.is_set():
                        break

                    zero_t = torch.zeros((1, fpb), device=self.device, dtype=torch.float32)
                    self.pipeline._model_flow(cur, zero_t, ctx, cache, "final", action, False)
                    rgb_t = decode_streaming_block(
                        self.pipeline.vae,
                        prev_latents,
                        cur,
                        tiled=use_tiled,
                    )
                    prev_latents = (
                        cur if prev_latents is None else torch.cat((prev_latents, cur), dim=1)[:, -2:]
                    )
                    frames_u8 = decoded_to_uint8_frames(rgb_t).numpy()[0]
                    for fr in frames_u8:
                        if stop_event.is_set():
                            break
                        emit_jpeg(_jpeg_encode_rgb(fr, quality=85))
            finally:
                self.pipeline.vae.to("cpu")
                if hasattr(self.pipeline.vae, "model") and hasattr(self.pipeline.vae.model, "clear_cache"):
                    self.pipeline.vae.model.clear_cache()
                del cache, ctx, prev_latents
                gc.collect()
                torch.cuda.empty_cache()


def _resolve_default_zing_repo() -> Path:
    here = Path(__file__).resolve()
    candidates = [
        here.parents[2] / "_work" / "repos" / "zing-world-model",
        Path(r"E:\AI\_worktrees\cw-5090-eval\_work\repos\zing-world-model"),
    ]
    for c in candidates:
        if c.is_dir():
            return c
    return candidates[0]


def _get_header_values_ci(headers: Any, name: str) -> list[str]:
    """Case-insensitively extract all values for an HTTP header across websockets/stdlib/dict mappings."""
    if headers is None:
        return []
    if hasattr(headers, "get_all"):
        vals = headers.get_all(name)
        if vals:
            return [str(v) for v in vals]
        return []
    target = name.lower()
    if hasattr(headers, "raw_items"):
        return [str(v) for k, v in headers.raw_items() if str(k).lower() == target]
    if hasattr(headers, "items"):
        return [str(v) for k, v in headers.items() if str(k).lower() == target]
    if hasattr(headers, "get"):
        val = headers.get(name)
        return [str(val)] if val is not None else []
    return []


def _build_process_request(
    allowed_origins: frozenset[str],
    auth_token: str,
) -> Any:
    """Build a websockets `process_request` hook compatible with v13/v14+ and legacy <=v12 APIs."""
    expected_token_bytes = auth_token.encode("utf-8") if auth_token else b""

    def _reject(
        is_new_api: bool,
        conn_or_path: Any,
        status: http.HTTPStatus,
        body_text: str,
        extra_headers: list[tuple[str, str]] | None = None,
    ) -> Any:
        if is_new_api:
            resp = conn_or_path.respond(status, body_text)
            if extra_headers and hasattr(resp, "headers"):
                for k, v in extra_headers:
                    resp.headers[k] = v
            return resp
        resp_headers = [("Content-Type", "text/plain; charset=utf-8")]
        if extra_headers:
            resp_headers.extend(extra_headers)
        return (status, resp_headers, body_text.encode("utf-8"))

    async def process_request(arg1: Any, arg2: Any) -> Any:
        is_new_api = hasattr(arg1, "respond") and hasattr(arg2, "headers")
        headers = arg2.headers if is_new_api else arg2

        # 1) Reject browser Origin headers unless explicitly allowlisted via --allow-origin.
        origin_values = _get_header_values_ci(headers, "Origin")
        if len(origin_values) > 1:
            return _reject(is_new_api, arg1, http.HTTPStatus.FORBIDDEN, "Forbidden: duplicate Origin header\n")
        if len(origin_values) == 1:
            origin = origin_values[0].strip()
            if origin not in allowed_origins:
                return _reject(is_new_api, arg1, http.HTTPStatus.FORBIDDEN, "Forbidden: Origin not allowed\n")

        # 2) Enforce optional shared-secret Bearer authentication when configured.
        if expected_token_bytes:
            auth_values = _get_header_values_ci(headers, "Authorization")
            if len(auth_values) != 1:
                return _reject(
                    is_new_api,
                    arg1,
                    http.HTTPStatus.UNAUTHORIZED,
                    "Unauthorized: missing bearer token\n",
                    [("WWW-Authenticate", "Bearer")],
                )
            parts = auth_values[0].strip().split(None, 1)
            if len(parts) != 2 or parts[0].lower() != "bearer":
                return _reject(
                    is_new_api,
                    arg1,
                    http.HTTPStatus.UNAUTHORIZED,
                    "Unauthorized: invalid authorization scheme\n",
                    [("WWW-Authenticate", "Bearer")],
                )
            provided_bytes = parts[1].strip().encode("utf-8")
            if not hmac.compare_digest(provided_bytes, expected_token_bytes):
                return _reject(
                    is_new_api,
                    arg1,
                    http.HTTPStatus.UNAUTHORIZED,
                    "Unauthorized: invalid bearer token\n",
                    [("WWW-Authenticate", "Bearer")],
                )

        return None

    return process_request


async def run_server(args: argparse.Namespace) -> None:
    if args.backend not in SUPPORTED_BACKENDS:
        raise NotImplementedError(
            f"Backend {args.backend!r} is not implemented in ws_worker.py. "
            f"Supported backends: {', '.join(SUPPORTED_BACKENDS)}."
        )

    max_sessions = int(getattr(args, "max_sessions", 1))
    if max_sessions < 1:
        raise ValueError(f"--max-sessions must be >= 1, got {max_sessions}")

    raw_allow_origins = getattr(args, "allow_origin", None) or []
    allow_origins_list: list[str] = []
    for entry in raw_allow_origins:
        cleaned = str(entry).strip()
        if cleaned and cleaned not in allow_origins_list:
            allow_origins_list.append(cleaned)
    allowed_origins_set = frozenset(allow_origins_list)
    serve_origins: list[str | None] = [None, *allow_origins_list]

    auth_token = (getattr(args, "auth_token", "") or os.environ.get("CHARTER_OS_WORKER_TOKEN", "")).strip()
    process_request = _build_process_request(allowed_origins_set, auth_token)

    try:
        import websockets  # type: ignore
    except ImportError as exc:
        raise SystemExit("Missing `websockets` package. Install with `pip install websockets`.") from exc

    engine: ZingStreamingEngine | None = None
    gpu_name = "Local Mock CPU"
    target_fps = 24

    if args.backend == "zing-0.5":
        zing_repo = Path(args.zing_repo).resolve() if args.zing_repo else _resolve_default_zing_repo()
        engine = ZingStreamingEngine(
            zing_repo=zing_repo,
            model_dir=args.model_dir,
            precision=args.precision,
            local_attn_size=args.local_attn_size,
            sink_size=args.sink_size,
            memory_fraction=args.memory_fraction,
            frames_per_block=args.frames_per_block,
        )
        gpu_name = engine.gpu_name
        target_fps = 8

    hello_msg = build_hello(args.backend, gpu_name, target_fps=target_fps)
    shutdown_event = asyncio.Event()
    active_stop_events: set[threading.Event] = set()
    active_stop_lock = threading.Lock()
    session_semaphore = asyncio.Semaphore(max_sessions)

    async def handle(ws: Any) -> None:
        if session_semaphore.locked():
            await ws.close(code=1013, reason="Worker busy: max concurrent sessions reached")
            return
        await session_semaphore.acquire()
        try:
            await _handle_session(ws)
        finally:
            session_semaphore.release()

    async def _handle_session(ws: Any) -> None:
        await ws.send(json.dumps(hello_msg))
        loop = asyncio.get_running_loop()

        if args.backend == "zing-0.5":
            assert engine is not None
            out_queue: asyncio.Queue[bytes | str | None] = asyncio.Queue(maxsize=64)
            overflow_control: deque[str | None] = deque()
            dropped_frames = 0
            sent_frames = 0
            state_lock = threading.Lock()
            held_keys: set[str] = set()
            pending_impulse: list[str | None] = [None]
            stop_event = threading.Event()
            with active_stop_lock:
                active_stop_events.add(stop_event)
            worker_thread: threading.Thread | None = None

            def _record_dropped_frame() -> None:
                nonlocal dropped_frames
                dropped_frames += 1
                if dropped_frames == 1 or dropped_frames % 30 == 0:
                    print(
                        f"[ws_worker:zing-0.5] WARNING: client backpressure dropped {dropped_frames} video frame(s) "
                        f"(queue maxsize={out_queue.maxsize}; control/error messages preserved)",
                        flush=True,
                    )

            def _enqueue_on_loop(item: bytes | str | None) -> None:
                if overflow_control and not isinstance(item, bytes):
                    if item is None and None in overflow_control:
                        return
                    overflow_control.append(item)
                    return
                if not out_queue.full():
                    out_queue.put_nowait(item)
                    return
                # Under backpressure, evict only the oldest binary JPEG frame so str control/error
                # messages (e.g. worker.error) and None shutdown sentinels are never dropped.
                preserved: list[bytes | str | None] = []
                evicted_frame = False
                while True:
                    try:
                        existing = out_queue.get_nowait()
                    except asyncio.QueueEmpty:
                        break
                    if not evicted_frame and isinstance(existing, bytes):
                        evicted_frame = True
                        _record_dropped_frame()
                        continue
                    preserved.append(existing)
                for p in preserved:
                    out_queue.put_nowait(p)
                if evicted_frame:
                    out_queue.put_nowait(item)
                    return
                if isinstance(item, bytes):
                    _record_dropped_frame()
                    return
                if item is None and (None in preserved or None in overflow_control):
                    return
                overflow_control.append(item)

            def _schedule_enqueue(item: bytes | str | None) -> None:
                if loop.is_closed():
                    return
                try:
                    loop.call_soon_threadsafe(_enqueue_on_loop, item)
                except RuntimeError:
                    pass

            def emit_jpeg(jpeg_bytes: bytes) -> None:
                _schedule_enqueue(bytes([STAGE_BIN_JPEG]) + jpeg_bytes)

            async def drain_queue() -> None:
                nonlocal sent_frames
                while True:
                    if out_queue.empty() and overflow_control:
                        item = overflow_control.popleft()
                    else:
                        item = await out_queue.get()
                    if item is None:
                        break
                    try:
                        await ws.send(item)
                        if isinstance(item, bytes):
                            sent_frames += 1
                    except Exception:
                        break

            drain_task = asyncio.create_task(drain_queue())
            try:
                async for raw in ws:
                    if isinstance(raw, bytes):
                        continue
                    try:
                        msg = _parse_json_object(raw)
                    except ValueError as exc:
                        _enqueue_on_loop(json.dumps({"type": "worker.error", "message": str(exc)}))
                        continue
                    etype = msg.get("event_type") or msg.get("type")
                    if etype == "world_setup" and worker_thread is None:
                        prompt = _extract_prompt(msg)
                        ref = msg.get("reference_image")
                        ref_b64: str | None = None
                        if ref is not None:
                            if not isinstance(ref, dict):
                                _enqueue_on_loop(
                                    json.dumps(
                                        {"type": "worker.error", "message": "reference_image must be a JSON object"}
                                    )
                                )
                                continue
                            if ref.get("data") is not None:
                                try:
                                    decoded_ref = _decode_reference_image_bytes(ref["data"])
                                    _validate_image_bytes(decoded_ref)
                                except ValueError as exc:
                                    _enqueue_on_loop(json.dumps({"type": "worker.error", "message": str(exc)}))
                                    continue
                                ref_b64 = ref["data"]

                        def _run() -> None:
                            try:
                                engine.run_session(
                                    base_prompt=prompt,
                                    ref_b64=ref_b64,
                                    state_lock=state_lock,
                                    held_keys=held_keys,
                                    pending_impulse=pending_impulse,
                                    stop_event=stop_event,
                                    emit_jpeg=emit_jpeg,
                                )
                            except Exception as exc:
                                print(f"[ws_worker:zing-0.5] Session error: {exc}", flush=True)
                                err_msg = json.dumps({"type": "worker.error", "message": str(exc)})
                                _schedule_enqueue(err_msg)
                            finally:
                                _schedule_enqueue(None)

                        worker_thread = threading.Thread(target=_run, daemon=True)
                        worker_thread.start()
                    elif etype == "user_action":
                        key_name = str(msg.get("input") or "").lower()
                        act = str(msg.get("action") or "")
                        with state_lock:
                            if act == "key_down" and key_name in KEY_TO_ZING_INDEX:
                                held_keys.add(key_name)
                            elif act == "key_up":
                                held_keys.discard(key_name)
                    elif etype == "input":
                        imp = _extract_impulse_text(msg)
                        if imp:
                            with state_lock:
                                pending_impulse[0] = imp
                    elif etype == "worker.stats":
                        _enqueue_on_loop(
                            json.dumps(
                                {
                                    "type": "worker.stats",
                                    "backend": args.backend,
                                    "sentFrames": sent_frames,
                                    "droppedFrames": dropped_frames,
                                    "queueDepth": out_queue.qsize(),
                                    "queueMaxSize": out_queue.maxsize,
                                }
                            )
                        )
                    elif etype == "worker.stop":
                        stop_event.set()
                        break
            finally:
                stop_event.set()
                with active_stop_lock:
                    active_stop_events.discard(stop_event)
                if worker_thread is not None:
                    await asyncio.to_thread(worker_thread.join, 15.0)
                _enqueue_on_loop(None)
                try:
                    await asyncio.wait_for(drain_task, timeout=5.0)
                except (asyncio.TimeoutError, Exception):
                    drain_task.cancel()
                    try:
                        await drain_task
                    except (asyncio.CancelledError, Exception):
                        pass
            return

        if args.backend != "mock":
            raise NotImplementedError(
                f"Backend {args.backend!r} is not implemented in ws_worker.py. "
                f"Supported backends: {', '.join(SUPPORTED_BACKENDS)}."
            )

        # Explicit --backend mock ($0 offline mode)
        mock_state = MockSessionState(target_fps=int(hello_msg["targetFps"]))
        running = False
        mock_sent_frames = 0

        async def pump_frames() -> None:
            nonlocal mock_sent_frames
            interval = 1.0 / max(1, int(hello_msg["targetFps"]))
            while running and not shutdown_event.is_set():
                try:
                    frame_jpeg = mock_state.next_frame_jpeg()
                except ValueError as exc:
                    await ws.send(json.dumps({"type": "worker.error", "message": str(exc)}))
                    break
                await ws.send(bytes([STAGE_BIN_JPEG]) + frame_jpeg)
                mock_sent_frames += 1
                await asyncio.sleep(interval)

        pump_task: asyncio.Task[None] | None = None
        try:
            async for raw in ws:
                if isinstance(raw, bytes):
                    continue
                try:
                    msg = _parse_json_object(raw)
                except ValueError as exc:
                    await ws.send(json.dumps({"type": "worker.error", "message": str(exc)}))
                    continue
                etype = msg.get("event_type") or msg.get("type")
                if etype == "world_setup":
                    err = mock_state.apply_event(msg)
                    if err is not None:
                        await ws.send(json.dumps({"type": "worker.error", "message": err}))
                        continue
                    running = True
                    if pump_task is None:
                        pump_task = asyncio.create_task(pump_frames())
                elif etype in ("user_action", "input"):
                    mock_state.apply_event(msg)
                elif etype == "worker.stats":
                    await ws.send(
                        json.dumps(
                            {
                                "type": "worker.stats",
                                "backend": args.backend,
                                "sentFrames": mock_sent_frames,
                                "droppedFrames": 0,
                                "queueDepth": 0,
                                "queueMaxSize": 0,
                            }
                        )
                    )
                elif etype == "worker.stop":
                    running = False
                    break
        finally:
            running = False
            if pump_task:
                pump_task.cancel()
                try:
                    await pump_task
                except (asyncio.CancelledError, Exception):
                    pass

    loop = asyncio.get_running_loop()

    def _request_shutdown() -> None:
        if not shutdown_event.is_set():
            print("[ws_worker] Shutdown signal received; stopping active session(s).", flush=True)
        with active_stop_lock:
            for ev in active_stop_events:
                ev.set()
        shutdown_event.set()

    installed_loop_sigs: list[signal.Signals] = []
    prev_handlers: dict[signal.Signals, Any] = {}
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, _request_shutdown)
            installed_loop_sigs.append(sig)
        except (NotImplementedError, RuntimeError):
            try:
                prev_handlers[sig] = signal.getsignal(sig)
                signal.signal(sig, lambda _s, _f: loop.call_soon_threadsafe(_request_shutdown))
            except (OSError, ValueError):
                pass

    print(
        f"[ws_worker] Listening on ws://{args.host}:{args.port} "
        f"(backend={args.backend}, gpu={gpu_name}, max_size={MAX_WS_MESSAGE_BYTES}, "
        f"max_sessions={max_sessions}, auth={'enabled' if auth_token else 'disabled'})",
        flush=True,
    )
    try:
        async with websockets.serve(
            handle,
            args.host,
            args.port,
            max_size=MAX_WS_MESSAGE_BYTES,
            origins=serve_origins,
            process_request=process_request,
        ):
            await shutdown_event.wait()
    finally:
        for sig in installed_loop_sigs:
            try:
                loop.remove_signal_handler(sig)
            except (NotImplementedError, RuntimeError):
                pass
        for sig, prev in prev_handlers.items():
            try:
                signal.signal(sig, prev)
            except (OSError, ValueError):
                pass


def main() -> int:
    parser = argparse.ArgumentParser(description="Charter Worlds Open-Source WS Worker")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8090)
    parser.add_argument(
        "--backend",
        default="mock",
        help=f"Worker backend ({', '.join(SUPPORTED_BACKENDS)}). Unimplemented backends fail closed.",
    )
    parser.add_argument("--zing-repo", default="")
    parser.add_argument("--model-dir", default="")
    parser.add_argument("--precision", choices=["auto", "bf16", "fp8-sm120", "fp8-ffn"], default="auto")
    parser.add_argument("--local-attn-size", type=int, default=33)
    parser.add_argument("--sink-size", type=int, default=5)
    parser.add_argument("--memory-fraction", type=float, default=0.86)
    parser.add_argument("--frames-per-block", type=int, default=1)
    parser.add_argument(
        "--allow-origin",
        action="append",
        default=[],
        help="Explicitly allow a browser Origin header (repeatable). By default all browser origins are rejected.",
    )
    parser.add_argument(
        "--auth-token",
        default="",
        help="Optional shared-secret Bearer token (falls back to CHARTER_OS_WORKER_TOKEN env var).",
    )
    parser.add_argument(
        "--max-sessions",
        type=int,
        default=1,
        help="Maximum concurrent worker WebSocket sessions (default: 1; excess connections close with 1013).",
    )
    args = parser.parse_args()
    if args.max_sessions < 1:
        print(
            f"[ws_worker] ERROR: --max-sessions must be >= 1, got {args.max_sessions}.",
            file=sys.stderr,
            flush=True,
        )
        return 2
    if args.backend not in SUPPORTED_BACKENDS:
        print(
            f"[ws_worker] ERROR: Backend {args.backend!r} is not implemented. "
            f"Supported backends: {', '.join(SUPPORTED_BACKENDS)}.",
            file=sys.stderr,
            flush=True,
        )
        return 2
    asyncio.run(run_server(args))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
