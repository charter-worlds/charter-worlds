---
title: Architecture
description: Internal design of the unified binary WebSocket relay, multi-room Web Worker + LRU 3DGS renderer, .cwbundle.tgz archive format, Track B SM120 FP8 optimizations, and Sidecar Play Mode bridge.
sidebar:
  order: 4
---

## Repository Layout

| Directory | Responsibility |
|---|---|
| `src/shared/` | Pure browser+Node schema (`z.config({ jitless: true })`), anchor codec (`44,000` B), 4-tier resolver, `splat-codec` (`.ply`/`.spz`), `splat-math`, `splat-lru-cache`, prompt compiler, visual beat translator (`tsconfig.client.json` safe) |
| `src/client/` | React + Vite WCAG 2.1 AA studio workspace (`TownGraphPane`, `RoomInspector`, `WalkableStage`, `splat-decode.worker.ts` module Web Worker, `splat-renderer.ts` WebGL2 EWA viewer, WebAudio physical Foley synth) |
| `src/server/` | `127.0.0.1` HTTP/WS server, `path-guard.ts` (`realpathSync` containment), `tar-bundle.ts` (`.cwbundle.tgz`), `ProjectStore`, `SpendGuard`, `phase2-manifest`, and allowlisted `SidecarBridge` |
| `src/adapters/` | World-model adapter interfaces + `$0` Offline Stub backend |
| `bench/colab/` | Track B 5-Gate evaluation harness, SM120 FP8 + tiled Wan2.2 VAE optimizations, `gpu_flashworld.py`, `ws_worker.py`, `vitals_monitor.py` |
| `test/` | Vitest unit & integration tests (`90/80` V8 coverage gate), `test/fuzz/*.fuzz.test.ts` (`fast-check`), `test/security-and-leaks.test.ts`, and `test/e2e/studio-smoke.pw.ts` (Chromium + `@axe-core/playwright`) |

## Multi-Room Baked 3DGS Pipeline (`v0.3.0`)

- **Unified Zero-Dependency Codec (`src/shared/splat-codec.ts`):** Pure Web APIs (`DecompressionStream('gzip')`, `DataView`, `TextDecoder`) across browser and Node `>= 22`. Decodes `.ply` (`binary_little_endian` / `ascii`) and Niantic/Scaniverse `NGSP` `.spz` (`v1`/`v2`/`v3`, including v3 smallest-three quaternion bit unpacking and `1e-5` scale floor). Both `.ply` and `.spz` share `O(N)` `256`-bin opacity histogram decimation (`4.05M` Gaussians → `262,144` splats).
- **Module Web Worker & Bounded CPU LRU Cache:** `src/client/splat-decode.worker.ts` decodes room splats off the main thread and transfers tightly sliced `ArrayBuffer`s (`positions`, `scales`, `rotations`, `colors`) into `SplatLruCache` (`<= 3` rooms, `<= 36 MiB`). An idle 1-neighbor prefetch (`requestIdleCallback` with `setTimeout` fallback) warms adjacent connected rooms while `SplatRenderer` keeps strictly 1 active room on GPU (`disposeGpuResources()` on transition + `webglcontextlost`/`webglcontextrestored` recovery).
- **Deterministic `.cwbundle.tgz` (`src/server/tar-bundle.ts`):** Server-only POSIX `ustar` + `node:zlib` archive writer/reader (sorted paths, `mtime=0`, `uid=0`, `gid=0`, `mode=0644`) producing standard `tar -tzf`-inspectable bundles. Imports enforce `128 MiB` compressed / `256 MiB` decompressed gzip bomb caps, regular-file-only tar typeflags, SHA-256 + `byteLength` manifest matching, and atomic staging.

## Track B World-Model Benchmarks (RTX 5090 SM120)

Measured locally on RTX 5090 (SM120) inside bounded `$0.00` evaluation windows:

- **`Zing-0.5` (`fp8-ffn-optim`, `832x480`, `Apache-2.0`):** Quantizing `60` FFN linear layers to SM120 FP8 while keeping attention in BF16 (`sageattention`) and tiled/chunked `AutoencoderKLWan` decoding cut peak VRAM from `30,930 MiB` to `21,224–23,308 MiB` (`5.96–7.36 fps` offline / `4.20 fps` live streaming, `140 ms` anchor TTFF, `4/4` action fidelity).
- **`ABot-World-0-5-5B-Iris` (`1280x704`, `Apache-2.0`):** `load_streaming_model_low_ram` cut peak host RAM from `90.73%` to `50.76%` (`10/12` 5-Gate passes at `3.56 fps` mean).
- **FlashWorld 24-View 3DGS (`704x480`, `CC-BY-NC-SA-4.0`):** `21.61–29.40 s` per room (`4,055,040` Gaussians, `63.13–64.02 MiB` `.spz`, `25,562 MiB` peak VRAM). Non-commercial weights and outputs remain strictly local-only and are never shipped inside Charter Worlds.

## SpendGuard & WS Rescue-Attach

Opt-in `genie-4` cloud bursts are guarded by persistent `SpendGuard` RPD, reserve (`+8` flush-tail frames), and cumulative dollar ceilings in `spend-ledger.json`, with `active-genie4-session.json` tracking clean rescue-attach on unexpected socket drops.
