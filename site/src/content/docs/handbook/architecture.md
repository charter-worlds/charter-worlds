---
title: Architecture
description: Internal design of separated uModelScale + SO(3) EWA math, joint monotone fixpoint Town Audit, isolated procedural demo generators, zero-React dist/player, and Track B benchmarks in Charter Worlds v0.5.0.
sidebar:
  order: 4
---

## Repository Layout

| Directory | Responsibility |
|---|---|
| `src/shared/` | Pure browser+Node schema (`z.config({ jitless: true })`, linear `O(n)` `slugifyId`), `splat-codec`, `splat-math`, `town-audit` (monotone fixpoint reachability), `player-state` (quality budgets, `#room=` allowlist, acoustic profiles), `splat-lru-cache`, `anchor-codec`, `anchor-resolver`, and server-only `demo-splats` (`0` bytes in `dist/player/`) |
| `src/client/` | React + Vite WCAG 2.1 AA Studio (`TownGraphPane`, `RoomInspector` + modular `SplatTransformPanel`/`PortalAuthoringPanel`/`HotspotAuthoringPanel`, `WalkableStage`) + zero-React spatial runtime modules (`splat-renderer.ts`, `portal-overlay.ts`, `splat-decode.worker.ts`, `splat-lru-cache.ts`, `foley-synth.ts`) |
| `src/player/` | Zero-React, zero-runtime-Zod (`import type` only) standalone Web Player (`main.ts` + `87`-LOC `town-map.ts`) built into `dist/player/` (`23.80 kB` gz, `<= 26.0 kB` hard cap) via `vite.player.config.ts` (`base: './'`, `sourcemap: false`) |
| `src/server/` | `127.0.0.1` Studio server (sanitized static error responses), `path-guard.ts` (`realpathSync`), CLI-only `project-init.ts` (`init --demo`), `tar-bundle.ts` (`.cwbundle.tgz` + `inspectProjectBundle`), `zip-writer.ts` (write-only PKZIP), `player-exporter.ts` (static export + startup-allowlisted read-only `play` server), `SpendGuard`, `SidecarBridge` |
| `bench/colab/` | Track B 5-Gate evaluation harness, SM120 FP8 + tiled Wan2.2 VAE optimizations, `gpu_flashworld.py`, `ws_worker.py`, `vitals_monitor.py` |
| `test/` | Vitest unit & integration suite (`27` files / `143` tests, `90/80` V8 gate), `7` `fast-check` fuzz suites, `test/security-and-leaks.test.ts`, and `test/e2e/studio-smoke.pw.ts` (`18` Chromium + `@axe-core/playwright` audits incl. full 3-room `/charter-worlds/demo/` subpath walkthrough) |

## Separated `uModelScale` + `SO(3)` EWA Math (`v0.4.0`)

- **Float32 Precision & Canvas2D Parity (`src/client/splat-renderer.ts`):** Instead of stuffing scale into `W = mat3(uModelView)` (which risks float32 underflow in `det(cov2d)` on `0.001x` scans and breaks Canvas2D radii), the vertex shader multiplies `worldScale = max(vec3(1e-5), rawScale * uModelScale)` before covariance construction and keeps `uModelRotView = mat3(uView) * R_model` purely orthonormal (`det = +1`). CPU depth sorting computes `cam.z` via a 3-multiply dot product with Row 2 of `uModelView`.
- **SPZ `FLAG_ANTIALIASED` & Eigenvalue Clamp:** When `DecodedSplatCloud.antialiased` is true (SPZ header byte 14 bit 0), 4 lines of GLSL apply Mip-Splatting alpha scaling `sqrt(clamp(detRaw / detFilt, 0.0, 1.0))` before the `0.30 px²` low-pass filter, paired with `rad = sqrt(max(0.0, mid*mid - det))` and `λ₁, λ₂ >= 0.1`.
- **Shared Zero-React Spatial Runtime (`PortalOverlayController`):** Built once in `src/client/portal-overlay.ts` (zero React imports, CSSOM-only property writes), mounted inside `WalkableStage.tsx` via a thin `useEffect` and directly inside `src/player/main.ts` so Studio preview and published standalone worlds execute identical projection, hysteresis, and fade math.

## Standalone Web Player, Fixpoint Audit & Isolated Demo Pipeline (`v0.5.0`)

- **`dist/player/` (`vite.player.config.ts`):** Ships pre-built inside the npm package (`23.80 kB` gz JS + `12.06 kB` module Web Worker, `base: './'`, `sourcemap: false`, zero React/Zod/storage/`innerHTML`). `charter-worlds export player` copies the template in `< 50 ms` with zero runtime Vite dependency and rewrites asset links cleanly to relative `./anchors/` and `./splats/`.
- **Isolated Procedural Demo (`src/shared/demo-splats.ts`):** Strictly excluded from `src/player/`, `src/client/`, and `tsconfig.client.json` (`0` bytes in `dist/player/`), generating deterministic MIT **Cloister Courtyard** 3DGS (`~2.5k` Gaussians) and pure raw-RGB **Crypt Threshold** JPEG (`19,971 B`, zero SVG/librsvg) for `charter-worlds init --demo` and the live GitHub Pages `/demo/`.
- **Joint Monotone Fixpoint Reachability (`src/shared/town-audit.ts`):** Iteratively expands `(reachableRooms, obtainableFlags)` until convergence (`O((R + E) * F)`) so Studio **Town Audit** and `charter-worlds bundle inspect` deterministically report `DISCONNECTED_ROOM`, `MISSING_FLAG_PRODUCER`, `CIRCULAR_FLAG_SOFTLOCK`, and `ORPHAN_HOTSPOT_ANCHOR` without executing arbitrary world code.
- **Write-Only PKZIP (`src/server/zip-writer.ts`):** Uses Node 22+ built-in `zlib.crc32` + `deflateRawSync` (`STORE` for already-compressed `.spz`/`.jpg`/`.png`, `DEFLATE` for HTML/JS/CSS/JSON/PLY, deterministic `1980-01-01` timestamps, UTF-8 bit `0x0800`, strict traversal/duplicate/32-bit bounds) to emit root-`index.html` itch.io `.zip` archives with zero untrusted ZIP extraction code.

## Track B World-Model Benchmarks (RTX 5090 SM120)

- **`Zing-0.5` (`fp8-ffn-optim`, `832x480`, `Apache-2.0`):** `21,224–23,308 MiB` peak VRAM (`5.96–7.36 fps` offline / `4.20 fps` live streaming, `140 ms` anchor TTFF, `4/4` action fidelity).
- **`ABot-World-0-5-5B-Iris` (`1280x704`, `Apache-2.0`):** `load_streaming_model_low_ram` cut peak host RAM from `90.73%` to `50.76%` (`10/12` 5-Gate passes at `3.56 fps` mean).
- **FlashWorld 24-View 3DGS (`704x480`, `CC-BY-NC-SA-4.0`):** `21.61–29.40 s` per room (`4,055,040` Gaussians, `63–64 MiB` `.spz`, `25,562 MiB` peak VRAM; non-commercial weights/outputs remain strictly local-only).
