---
title: Architecture
description: Internal design of the unified binary WebSocket relay, Phase 3 WebGL2 EWA 3DGS codec/renderer, 5-Gate Track B worker optimizations, and Sidecar Play Mode bridge.
sidebar:
  order: 4
---

## Repository Layout

| Directory | Responsibility |
|---|---|
| `src/shared/` | Pure schema, anchor codec (`44,000` B target), 4-tier resolver, `splat-codec` (`.ply`/`.spz`), prompt compiler, visual beat translator (`tsconfig.client.json` safe) |
| `src/client/` | React + Vite studio workspace (`TownGraphPane`, `RoomInspector`, `WalkableStage`, `splat-renderer` WebGL2 EWA viewer, WebAudio physical Foley synth) |
| `src/server/` | `127.0.0.1` HTTP/WS server, `ProjectStore`, `SpendGuard`, `phase2-manifest`, and `SidecarBridge` |
| `src/adapters/` | World-model adapter interfaces + `$0` Offline Stub backend |
| `bench/colab/` | Track B 5-Gate evaluation harness, SM120 FP8 + tiled Wan2.2 VAE optimizations, `gpu_flashworld.py`, `ws_worker.py`, `vitals_monitor.py` |
| `spike/fixtures/` | Open-source seeded room & town definitions (`chapel-threshold.json`, `chapel-nave-sample.ply`) |

## Phase 3 Baked 3DGS Codec, WebGL2 EWA Renderer & FlashWorld Bake

- **Zero-Dependency Codec (`src/shared/splat-codec.ts`):** Uses pure Web APIs (`DecompressionStream('gzip')`, `DataView`, `TextDecoder`) across both browser and Node `>= 22`. Decodes standard `.ply` (`binary_little_endian` & `ascii`) and Niantic/Scaniverse `NGSP` `.spz` (`v1`/`v2`/`v3`), including v3 smallest-three quaternion bit unpacking (`c = 3 -> 0`), a `1e-5` linear scale floor to eliminate pinhole artifacts, and Camera 0 `[0, 0, 0]` spawn alignment.
- **`O(N)` `262,144`-Splat WebGL2 Decimation:** A `256`-bin opacity histogram selects the highest-opacity Gaussians down to `maxSplats = 262,144` in `~1.3 s`, reducing `4,055,040`-Gaussian FlashWorld `.spz` clouds (`63–64 MiB`) cleanly into browser memory limits without `O(N log N)` full-array sorting stalls.
- **Instanced EWA Renderer (`src/client/splat-renderer.ts`):** `#version 300 es` WebGL2 shader pipeline packing splat attributes into `RGBA32F` data textures sampled with `texelFetch`, computing screen-space EWA elliptical covariance per instance and back-to-front ordering via a `4096`-bucket counting depth sort at `60–120 FPS`.
- **RTX 5090 FlashWorld Benchmark (`bench/colab/gpu_flashworld.py`):** Measured `24`-view `704x480` room bakes at `21.61–29.40 s` (`4,055,040` Gaussians, `63.13–64.02 MiB` `.spz`, `25,562 MiB` peak VRAM, cosine `0.8672–0.8760`). Because FlashWorld weights carry `CC-BY-NC-SA-4.0`, weights and generated `.spz` outputs remain strictly local-only (gitignored in `bench/colab/runs/`) and are never redistributed inside the MIT npm package or GitHub repo.

## Track B World-Model Worker (`bench/colab/ws_worker.py`)

Measured locally on RTX 5090 (SM120) against `seedleap/zing-0.5` and `acvlab/ABot-World-0-5-5B-Iris` inside bounded `$0.00` evaluation windows:

- **`Zing-0.5` (`fp8-ffn-optim`, `832x480`):** Quantizes `60` FFN linear layers to SM120 FP8 while keeping attention in BF16 with zero-`.item()` dispatch (`sageattention`) and tiled/chunked `AutoencoderKLWan` decoding — cutting peak VRAM from `30,930 MiB` down to `21,224–23,308 MiB` (`5.96–7.36 fps` offline / `4.20 fps` live streaming with `140 ms` anchor TTFF).
- **`ABot-World-0-5-5B-Iris` (`1280x704`):** `load_streaming_model_low_ram` stages diffusion weights to GPU and frees host buffers prior to loading the text encoder, reducing peak host RAM from `90.73%` to `50.76%` with `10/12` 5-Gate passes at `3.56 fps` mean.

## SpendGuard & WS Rescue-Attach

When a user explicitly opts into premium cloud bursts (`genie-4`), `SpendGuard` enforces per-request dollar reserves (`+8` flush-tail frame budget), daily request caps (`RPD`), and cumulative dollar ceilings persisted to `spend-ledger.json`. If a WebSocket stream disconnects unexpectedly, the server records the active interaction ID in `active-genie4-session.json` so recovery logic can reattach cleanly without duplicate spend.
