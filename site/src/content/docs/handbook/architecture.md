---
title: Architecture
description: Internal design of the unified binary WebSocket relay, 5-Gate Track B worker optimizations, and Sidecar Play Mode bridge.
sidebar:
  order: 4
---

## Repository Layout

| Directory | Responsibility |
|---|---|
| `src/shared/` | Pure schema, anchor codec (`44,000` B target), 4-tier resolver, prompt compiler, visual beat translator (`tsconfig.client.json` safe) |
| `src/client/` | React + Vite studio workspace (`TownGraphPane`, `RoomInspector`, `WalkableStage`, WebAudio physical Foley synth) |
| `src/server/` | `127.0.0.1` HTTP/WS server, `ProjectStore`, `SpendGuard`, `phase2-manifest`, and `SidecarBridge` |
| `src/adapters/` | World-model adapter interfaces + `$0` Offline Stub backend |
| `bench/colab/` | Track B 5-Gate evaluation harness, SM120 FP8 + tiled Wan2.2 VAE optimizations, `ws_worker.py`, `vitals_monitor.py` |
| `spike/fixtures/` | Open-source seeded room & town world definitions (`chapel-threshold.json`) |

## Track B World-Model Worker (`bench/colab/ws_worker.py`)

Measured locally on RTX 5090 (SM120) against `seedleap/zing-0.5` and `acvlab/ABot-World-0-5-5B-Iris` inside bounded `$0.00` evaluation windows:

- **`Zing-0.5` (`fp8-ffn-optim`, `832x480`):** Quantizes `60` FFN linear layers to SM120 FP8 while keeping attention in BF16 with zero-`.item()` dispatch (`sageattention`) and tiled/chunked `AutoencoderKLWan` decoding — cutting peak VRAM from `30,930 MiB` down to `21,224–23,308 MiB` (`5.96–7.36 fps` offline / `4.20 fps` live streaming with `140 ms` anchor TTFF).
- **`ABot-World-0-5-5B-Iris` (`1280x704`):** `load_streaming_model_low_ram` stages diffusion weights to GPU and frees host buffers prior to loading the text encoder, reducing peak host RAM from `90.73%` to `50.76%` with `10/12` 5-Gate passes at `3.56 fps` mean.

## SpendGuard & WS Rescue-Attach

When a user explicitly opts into premium cloud bursts (`genie-4`), `SpendGuard` enforces per-request dollar reserves (`+8` flush-tail frame budget), daily request caps (`RPD`), and cumulative dollar ceilings persisted to `spend-ledger.json`. If a WebSocket stream disconnects unexpectedly, the server records the active interaction ID in `active-genie4-session.json` so recovery logic can reattach cleanly without duplicate spend.
