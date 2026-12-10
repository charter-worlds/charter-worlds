---
title: Architecture
description: Internal design of separated uModelScale + SO(3) EWA math, premultiplied-alpha depth fog & crop shaders, 10 cm WalkGrid & binary glTF 2.0 writers, SH0-honest normalization baker, zero-React dist/player, and Track B benchmarks in Charter Worlds v0.6.0.
sidebar:
  order: 5
---

## Repository Layout

| Directory | Responsibility |
|---|---|
| `src/shared/` | Pure browser+Node schema (`z.config({ jitless: true })`, linear `O(n)` `slugifyId`), `splat-codec`, `splat-math`, `walk-grid-runtime` (ultra-lean RLE decoder + 2D sliding-capsule solver), `walk-grid` (10 cm 2.5D extractor, never in `dist/player/`), `glb-writer` (binary glTF 2.0 collision + spatial markers, never in `dist/player/`), `town-audit`, `player-state`, `splat-lru-cache`, `anchor-codec`, `anchor-resolver`, and server-only `demo-splats` |
| `src/client/` | React + Vite WCAG 2.1 AA Studio (`TownGraphPane`, `RoomInspector` + `SplatTransformPanel` / `PortalAuthoringPanel` / `HotspotAuthoringPanel` / `WalkGridPanel`, `WalkableStage`) + zero-React spatial runtime modules (`splat-renderer.ts`, `portal-overlay.ts`, `splat-decode.worker.ts`, `splat-lru-cache.ts`, `foley-synth.ts`) |
| `src/player/` | Zero-React, zero-runtime-Zod (`import type` only) standalone Web Player (`main.ts` + `87`-LOC `town-map.ts`) built into `dist/player/` (`25.99 kB` gz, `<= 27.5 kB` hard cap) via `vite.player.config.ts` (`base: './'`, `sourcemap: false`) |
| `src/server/` | `127.0.0.1` Studio server (sanitized static errors + enum-allowlisted `/export/engine.zip`), `path-guard.ts` (`realpathSync`), CLI-only `project-init.ts` (`init --demo`), `splat-baker.ts` (SH0-honest `.spz` v3 / `.ply` RDF / `KHR_gaussian_splatting` `.splat.glb`), `engine-exporter.ts` (`godot`/`unity`/`ue5`/`gltf`), `tar-bundle.ts`, `zip-writer.ts`, `player-exporter.ts`, `SpendGuard`, `SidecarBridge` |
| `bench/colab/` | Track B 5-Gate evaluation harness, SM120 FP8 + tiled Wan2.2 VAE optimizations, `gpu_flashworld.py`, `ws_worker.py`, `vitals_monitor.py` |
| `test/` | Vitest unit & integration suite (`33` files / `169` tests, `90/80` V8 gate), `8` `fast-check` fuzz suites, `test/security-and-leaks.test.ts`, and `test/e2e/studio-smoke.pw.ts` (`21` Chromium + `@axe-core/playwright` audits incl. WalkGrid, Atmosphere/Crop, Engine Export, and 3-room `/charter-worlds/demo/` walkthrough) |

## Separated `uModelScale` + `SO(3)` EWA Math (`v0.4.0`)

- **Float32 Precision & Canvas2D Parity (`src/client/splat-renderer.ts`):** Instead of stuffing scale into `W = mat3(uModelView)` (which risks float32 underflow in `det(cov2d)` on `0.001x` scans and breaks Canvas2D radii), the vertex shader multiplies `worldScale = max(vec3(1e-5), rawScale * uModelScale)` before covariance construction and keeps `uModelRotView = mat3(uView) * R_model` purely orthonormal (`det = +1`). CPU depth sorting computes `cam.z` via a 3-multiply dot product with Row 2 of `uModelView`.
- **SPZ `FLAG_ANTIALIASED` & Eigenvalue Clamp:** When `DecodedSplatCloud.antialiased` is true (SPZ header byte 14 bit 0), 4 lines of GLSL apply Mip-Splatting alpha scaling `sqrt(clamp(detRaw / detFilt, 0.0, 1.0))` before the `0.30 px²` low-pass filter, paired with `rad = sqrt(max(0.0, mid*mid - det))` and `λ₁, λ₂ >= 0.1`.
- **Shared Zero-React Spatial Runtime (`PortalOverlayController`):** Built once in `src/client/portal-overlay.ts` (zero React imports, CSSOM-only property writes), mounted inside `WalkableStage.tsx` via a thin `useEffect` and directly inside `src/player/main.ts` so Studio preview and published standalone worlds execute identical projection, hysteresis, and fade math.

## Standalone Web Player, Fixpoint Audit & Isolated Demo Pipeline (`v0.5.0`)

- **`dist/player/` (`vite.player.config.ts`):** Ships pre-built inside the npm package (`25.99 kB` gz JS + `12.33 kB` module Web Worker, `base: './'`, `sourcemap: false`, zero React/Zod/storage/`innerHTML`, `0 B` from `walk-grid.ts`, `glb-writer.ts`, `splat-baker.ts`, `engine-exporter.ts`, or `demo-splats.ts`). `charter-worlds export player` copies the template in `< 50 ms` with zero runtime Vite dependency and rewrites asset links cleanly to relative `./anchors/` and `./splats/`.

## Walkable Geometry, Premultiplied-Alpha Shaders & SH0-Honest Multi-Engine Baker (`v0.6.0`)

- **Ceiling-Immune 10 cm `WalkGrid` & Binary `room.collision.glb`:** `src/shared/walk-grid.ts` filters surfels using an anisotropic pancake-safe check (`minS <= 0.25 && maxS <= 1.25`), marks obstacles strictly within player headroom (`[+0.30, +1.75 m]`) so ceilings never block rooms, guarantees `0.90 m` walkable portal pads, and encodes dense `Uint16` heightfields via inline RLE. `src/shared/walk-grid-runtime.ts` decodes payloads in `< 1 kB` gz for sub-stepped 3-iteration 2D circle-vs-AABB sliding + clearance-gradient escape in the Web Player, while `src/shared/glb-writer.ts` emits deterministic binary glTF 2.0 `CW_Floor_Nav` + inward CCW `CW_Wall_Collider` + spatial marker nodes.
- **Premultiplied-Alpha Shader Order (`src/client/splat-renderer.ts`):** Exposure/tint grading and exponential depth fog (`exp(-max(0.0, vDepth) * uFogColorDensity.w)`) execute strictly **before** premultiplying by `alpha` (`fragColor = vec4(fogged * alpha, alpha)`) so transparent Gaussian fringes never bleed dark halos into fog, alongside world-space AABB crop culling (`uModel`, `uCropEnabled`, `uCropMin`, `uCropMax`) mirrored in Canvas2D fallback.
- **SH0-Honest Baker (`src/server/splat-baker.ts`) & Multi-Engine Exporter (`src/server/engine-exporter.ts`):** Preserves covariance invariance `M * Σ * Mᵀ === R' * diag(s'²) * R'ᵀ` (`<= 1e-4`) across all three basis presets via Shepperd's quaternion conversion and encodes standards-compliant `.spz` v3 (`RUB` m, deterministic gzip), Inria/COLMAP `.ply` (`RDF` m via `C = diag(1, -1, -1)`), and ratified Khronos `KHR_gaussian_splatting` `.splat.glb` (`(x, y, z, w)` `ROTATION`, linear `SCALE`, post-sigmoid `OPACITY`, `extensionsUsed` only).
- **Isolated Procedural Demo (`src/shared/demo-splats.ts`):** Strictly excluded from `src/player/`, `src/client/`, and `tsconfig.client.json` (`0` bytes in `dist/player/`), generating deterministic MIT **Cloister Courtyard** 3DGS (`~2.5k` Gaussians) and pure raw-RGB **Crypt Threshold** JPEG (`19,971 B`, zero SVG/librsvg) for `charter-worlds init --demo` and the live GitHub Pages `/demo/`.
- **Joint Monotone Fixpoint Reachability (`src/shared/town-audit.ts`):** Iteratively expands `(reachableRooms, obtainableFlags)` until convergence (`O((R + E) * F)`) so Studio **Town Audit** and `charter-worlds bundle inspect` deterministically report `DISCONNECTED_ROOM`, `MISSING_FLAG_PRODUCER`, `CIRCULAR_FLAG_SOFTLOCK`, and `ORPHAN_HOTSPOT_ANCHOR` without executing arbitrary world code.
- **Write-Only PKZIP (`src/server/zip-writer.ts`):** Uses Node 22+ built-in `zlib.crc32` + `deflateRawSync` (`STORE` for already-compressed `.spz`/`.jpg`/`.png`, `DEFLATE` for HTML/JS/CSS/JSON/PLY, deterministic `1980-01-01` timestamps, UTF-8 bit `0x0800`, strict traversal/duplicate/32-bit bounds) to emit root-`index.html` itch.io `.zip` archives with zero untrusted ZIP extraction code.

## Track B World-Model Benchmarks (RTX 5090 SM120)

- **`Zing-0.5` (`fp8-ffn-optim`, `832x480`, `Apache-2.0`):** `21,224–23,308 MiB` peak VRAM (`5.96–7.36 fps` offline / `4.20 fps` live streaming, `140 ms` anchor TTFF, `4/4` action fidelity).
- **`ABot-World-0-5-5B-Iris` (`1280x704`, `Apache-2.0`):** `load_streaming_model_low_ram` cut peak host RAM from `90.73%` to `50.76%` (`10/12` 5-Gate passes at `3.56 fps` mean).
- **FlashWorld 24-View 3DGS (`704x480`, `CC-BY-NC-SA-4.0`):** `21.61–29.40 s` per room (`4,055,040` Gaussians, `63–64 MiB` `.spz`, `25,562 MiB` peak VRAM; non-commercial weights/outputs remain strictly local-only).
