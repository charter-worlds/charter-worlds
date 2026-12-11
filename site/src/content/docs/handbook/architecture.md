---
title: Architecture
description: Internal design of progressive-slab streaming .ply ingest, COLMAP pose health & captureEnvelope, CLI-only Apache-2.0 baking, separated uModelScale + SO(3) EWA math, 10 cm frustum-fan WalkGrid, playable multi-engine packs, and Track B benchmarks in Charter Worlds v0.7.0.
sidebar:
  order: 6
---

## Repository Layout

| Directory | Responsibility |
|---|---|
| `src/shared/` | Pure 100% browser+Node isomorphic schema (`z.config({ jitless: true })`, linear `O(n)` `slugifyId`, `CaptureEnvelopeSchema`), `splat-codec`, `splat-math` (co-transformed `captureEnvelope` + `SplatTransform`), `walk-grid-runtime` (ultra-lean RLE decoder + 2D sliding-capsule solver), `walk-grid` (10 cm 2.5D frustum-fan extractor, never in `dist/player/`), `glb-writer` (binary glTF 2.0 collision + spatial markers, never in `dist/player/`), `town-audit`, `player-state`, `splat-lru-cache`, and `anchor-resolver` |
| `src/client/` | React + Vite WCAG 2.1 AA Studio (`TownGraphPane`, `RoomInspector` + `SplatTransformPanel` / `PortalAuthoringPanel` / `HotspotAuthoringPanel` / `WalkGridPanel`, `WalkableStage`) + zero-React spatial runtime modules (`splat-renderer.ts` with soft capture-cone yaw lock, `portal-overlay.ts`, `splat-decode.worker.ts`, `splat-worker-cache.ts`, `foley-synth.ts`) |
| `src/player/` | Zero-React, zero-runtime-Zod (`import type` only) standalone Web Player (`main.ts` with mobile `#touch-pad` + `87`-LOC `town-map.ts`) built into `dist/player/` (`26.98 kB` gz, `< 28.0 KiB` hard cap) via `vite.player.config.ts` (`base: './'`, `sourcemap: false`) |
| `src/server/` | `127.0.0.1` Studio server (sanitized static errors, streaming `.ply` ingest, `/import-poses`, enum-allowlisted `/export/engine.zip`), `anchor-codec.ts`, `demo-splats.ts`, `splat-stream-ingest.ts`, `colmap-parser.ts`, `colmap-health.ts`, CLI-only `bake-runner.ts` (strictly isolated from `studio-server.ts`), `path-guard.ts` (`realpathSync`), CLI-only `project-init.ts`, `splat-baker.ts`, `engine-exporter.ts` (with playable Godot/Unity/UE5 runtime glue), `tar-bundle.ts`, `zip-writer.ts`, `player-exporter.ts`, `SpendGuard`, `SidecarBridge` |
| `bench/colab/` | Track B 5-Gate evaluation harness, SM120 FP8 + tiled Wan2.2 VAE optimizations, `gpu_flashworld.py`, `ws_worker.py`, `vitals_monitor.py` |
| `test/` | Vitest unit & integration suite (`37` files / `195` tests, `90/80` V8 gate), `9` `fast-check` fuzz suites, `test/security-and-leaks.test.ts`, and `test/e2e/studio-smoke.pw.ts` (`23` Chromium + `@axe-core/playwright` audits incl. COLMAP Pose Import, WalkGrid, Atmosphere/Crop, Engine Export, and 3-room `/charter-worlds/demo/` walkthrough) |

## Separated `uModelScale` + `SO(3)` EWA Math (`v0.4.0`)

- **Float32 Precision & Canvas2D Parity (`src/client/splat-renderer.ts`):** Instead of stuffing scale into `W = mat3(uModelView)` (which risks float32 underflow in `det(cov2d)` on `0.001x` scans and breaks Canvas2D radii), the vertex shader multiplies `worldScale = max(vec3(1e-5), rawScale * uModelScale)` before covariance construction and keeps `uModelRotView = mat3(uView) * R_model` purely orthonormal (`det = +1`). CPU depth sorting computes `cam.z` via a 3-multiply dot product with Row 2 of `uModelView`.
- **SPZ `FLAG_ANTIALIASED` & Eigenvalue Clamp:** When `DecodedSplatCloud.antialiased` is true (SPZ header byte 14 bit 0), 4 lines of GLSL apply Mip-Splatting alpha scaling `sqrt(clamp(detRaw / detFilt, 0.0, 1.0))` before the `0.30 px²` low-pass filter, paired with `rad = sqrt(max(0.0, mid*mid - det))` and `λ₁, λ₂ >= 0.1`.
- **Shared Zero-React Spatial Runtime (`PortalOverlayController`):** Built once in `src/client/portal-overlay.ts` (zero React imports, CSSOM-only property writes), mounted inside `WalkableStage.tsx` via a thin `useEffect` and directly inside `src/player/main.ts` so Studio preview and published standalone worlds execute identical projection, hysteresis, and fade math.

## Standalone Web Player, Fixpoint Audit & Isolated Demo Pipeline (`v0.5.0`)

- **`dist/player/` (`vite.player.config.ts`):** Ships pre-built inside the npm package (`26.98 kB` gz JS + `12.33 kB` module Web Worker, `base: './'`, `sourcemap: false`, zero React/Zod/storage/`innerHTML`, `0 B` from `walk-grid.ts`, `glb-writer.ts`, `splat-baker.ts`, `engine-exporter.ts`, `splat-stream-ingest.ts`, `colmap-parser.ts`, `colmap-health.ts`, `bake-runner.ts`, or `demo-splats.ts`). `charter-worlds export player` copies the template in `< 50 ms` with zero runtime Vite dependency and rewrites asset links cleanly to relative `./anchors/` and `./splats/`.

## Walkable Geometry, Premultiplied-Alpha Shaders & Multi-Engine Baker (`v0.6.0–v0.7.0`)

- **Ceiling-Immune 10 cm `WalkGrid` & Binary `room.collision.glb`:** `src/shared/walk-grid.ts` filters surfels using an anisotropic pancake-safe check (`minS <= 0.25 && maxS <= 1.25`), marks obstacles strictly within player headroom (`[+0.30, +1.75 m]`) so ceilings never block rooms, guarantees `0.90 m` walkable portal pads, intersects `front-hemisphere` rooms with their oriented `captureEnvelope` frustum fan + `0.55 m` spawn clearance disc, and encodes dense `Uint16` heightfields via inline RLE. `src/shared/walk-grid-runtime.ts` decodes payloads in `< 1 kB` gz for sub-stepped 3-iteration 2D circle-vs-AABB sliding + clearance-gradient escape in the Web Player, while `src/shared/glb-writer.ts` emits deterministic binary glTF 2.0 `CW_Floor_Nav` + inward CCW `CW_Wall_Collider` + spatial marker nodes.
- **Premultiplied-Alpha Shader Order (`src/client/splat-renderer.ts`):** Exposure/tint grading and exponential depth fog (`exp(-max(0.0, vDepth) * uFogColorDensity.w)`) execute strictly **before** premultiplying by `alpha` (`fragColor = vec4(fogged * alpha, alpha)`) so transparent Gaussian fringes never bleed dark halos into fog, alongside world-space AABB crop culling (`uModel`, `uCropEnabled`, `uCropMin`, `uCropMax`) mirrored in Canvas2D fallback and soft relative yaw cone locking.
- **SH0-Honest Baker (`src/server/splat-baker.ts`) & Playable Multi-Engine Exporter (`src/server/engine-exporter.ts`):** Preserves covariance invariance `M * Σ * Mᵀ === R' * diag(s'²) * R'ᵀ` (`<= 1e-4`) across all three basis presets via Shepperd's quaternion conversion, encodes `.spz` v3 (`RUB` m), COLMAP `.ply` (`RDF` m), and ratified `KHR_gaussian_splatting` `.splat.glb`, and bundles zero-plugin-dependency runtime trigger glue (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs`, and UE5 `import_charter_world.py` spawning `PlayerStart` + tagged `TriggerBox` actors).

## Streaming `.ply` Ingest, COLMAP Pose Health & CLI-Only Apache-2.0 Baking (`v0.7.0`)

- **Progressive-Slab Streaming `.ply` Ingest (`src/server/splat-stream-ingest.ts`):** Streams binary-LE `.ply` inputs up to `256 MiB` without buffering the whole file in RAM, handles arbitrary property layouts (including trailing `x/y/z` after `f_rest_0..44`), drops higher-order SH bands on the fly, normalizes `RDF -> RUB` (`C = diag(1, -1, -1)`), and compacts into `.spz` v3 (`13.73x` / `~14x` smaller). Protected by a `16 KiB` header scan bound, single-flight mutex (`429 INGEST_BUSY`), and `30 s` stream timeout (`408 INGEST_TIMEOUT`).
- **COLMAP Pose Parser & Health Gate (`src/server/colmap-parser.ts`, `src/server/colmap-health.ts`):** Parses COLMAP binary/text `cameras`, `images`, and `points3D` plus `capture.json` (`<= 16 MiB`), computes robust `20th–80th` percentile `points3D` core bounds, detects parallax collapse (`camSpan / coreExtent < 0.03`) and Euclidean inward-ray `OPPOSITE_VIEW_COLLAPSE` (`< 0.55` for opposing inward pairs, zero false positives on outward tripod pans or outdoor sky outliers), checks focal sanity, and derives `captureEnvelope`.
- **CLI-Only Apache-2.0 Room Baker (`src/server/bake-runner.ts`):** Strictly isolated to `src/server/cli.ts` (module-graph test verifies zero transitive import from `studio-server.ts`). Orchestrates optional `ffmpeg` (`32` frames), `facebook/map-anything-apache` (`--apache`, `memory_efficient_inference=True`), `inspectColmapDir()`, `ArthurBrussee/brush` (`--sh-degree 0 --with-viewer false`), and `ingestSplatStream()` -> `.spz` v3 + `captureEnvelope` + `WalkGrid`, with `mkdtempSync` cleanup in `finally`.

## Track B World-Model & Local Baking Benchmarks (RTX 5090 SM120)

- **`MapAnything-Apache` + `Brush v0.3.0` (`Apache-2.0`, 32 frames):** `MapAnything-Apache` `12.6 GiB` VRAM / `6.4 s` + `Brush` `--sh-degree 0` `~43 s` @ `fast-5k` (`28.32 dB` PSNR) or `~90 s` @ `balanced-10k` (`28.49 dB` PSNR) -> `2.87 MiB` `.spz` v3 (`13.73x` compression from `~39.4 MiB` `.ply`, `100%` commercial-safe).
- **`Zing-0.5` (`fp8-ffn-optim`, `832x480`, `Apache-2.0`):** `21,224–23,308 MiB` peak VRAM (`5.96–7.36 fps` offline / `4.20 fps` live streaming, `140 ms` anchor TTFF, `4/4` action fidelity).
- **`ABot-World-0-5-5B-Iris` (`1280x704`, `Apache-2.0`):** `load_streaming_model_low_ram` cut peak host RAM from `90.73%` to `50.76%` (`10/12` 5-Gate passes at `3.56 fps` mean).
- **FlashWorld 24-View 3DGS (`704x480`, `CC-BY-NC-SA-4.0`):** `21.61–29.40 s` per room (`4,055,040` Gaussians, `63–64 MiB` `.spz`, `25,562 MiB` peak VRAM; non-commercial weights/outputs remain strictly local-only).
