---
title: System Architecture
description: Isomorphic zero-Node src/shared/ runtime, HiDPI ResizeObserver WebGL2 EWA and standee math, progressive-slab 256 MiB .ply streaming ingest, CLI-only isolated room and voice bakers, fail-closed Hugging Face Pages demo overlay, and Track B GPU benchmarks.
---

Charter Worlds is structured around strict runtime boundaries: **100% pure browser+Node shared logic** in `src/shared/`, a **zero-React / zero-Zod standalone Web Player** in `src/player/`, a **loopback-only Studio server** in `src/server/`, and **CLI-only isolated bakers** that can never be invoked from browser HTTP traffic.

---

## Repository Module Map

| Directory | Runtime Scope | Key Modules & Responsibilities |
| :--- | :--- | :--- |
| `src/shared/` | **Pure Browser + Node** (zero `node:*` imports) | `schema`, `living-schema` (forward-tolerant `1.x` `.passthrough()` + prototype guards), `canon-contract`, `snapshot-codec`, `sha256`, `rpg-compile`, `rpg-combat`, `rpg-session` (`@ai-rpg-engine/*@4.1.0` + `@mcptoolshop/roll@2.1.7`), `voice-text`, `standee-math`, `splat-codec`, `splat-math`, `walk-grid`, `walk-grid-runtime`, `glb-writer` (`cw_schema_version: "1.0"`), `town-audit` (5-pass polynomial auditor, 32 codes), `player-state`, `splat-lru-cache`, `anchor-resolver`, `wf-importer` (3-way provenance merge) |
| `src/client/` | **Browser Studio UI + Shared Spatial Engine** | React + Vite WCAG 2.1 AA Studio (`TownGraphPane`, `RoomInspector` tabs, `WalkableStage`, `audit-navigation.ts`) + zero-React spatial runtime (`splat-renderer.ts`, lazy `standee-pass.ts` `TEXTURE_2D_ARRAY`, `portal-overlay.ts`, `splat-decode.worker.ts`, `splat-worker-cache.ts`, `foley-synth.ts`, `stage-client.ts`) |
| `src/player/` | **Standalone Web Player** (`dist/player/`) | Zero-React, zero-runtime-Zod (`import type` only) HiDPI Player: `main.ts`, `town-map.ts`, and lazy `rpg-engine.ts` + `rpg-audio.ts` + `save-slot-manager.ts` + `voice-stem-player.ts` (`26.71 KiB` core gz9 `<= 27.5 KiB`, `5.20 KiB` `standee-pass`, `122.05 KiB` `rpg-engine` omitted completely on walkthroughs) |
| `src/server/` | **Node 22/24 Loopback Server & CLI** | `cli.ts`, `studio-server.ts`, `project-store.ts`, `path-guard.ts`, `anchor-codec.ts`, `sprite-codec.ts`, `voice-audio.ts`, `in-process-rpg.ts`, `splat-stream-ingest.ts`, `colmap-parser.ts`, `colmap-health.ts`, `splat-baker.ts`, `engine-exporter.ts` + `engine-templates/{godot,unity,ue5,guides}.ts`, `tar-bundle.ts`, `canon-bundle.ts`, `zip-writer.ts`, `player-exporter.ts`, `spend-guard.ts`, `sidecar-bridge.ts`; **CLI-only isolated:** `bake-runner.ts`, `colab-bake.ts`, `voice-baker.ts`, `starter-pack-bridge.ts`, `demo-living.ts`, `project-init.ts` |
| `scripts/` | **Build, SBOM & Verification Tooling** | `generate-prod-sbom.mjs` (offline 48-component CycloneDX SBOM), `verify-notices.mjs`, `verify-reproducible-build.mjs`, `verify-site-docs.mjs` (Handbook anti-drift CI gate), and `overlay-pages-demo.mjs` (fail-closed SHA-256 Pages demo overlay, excluded from npm tarball) |
| `bench/colab/` | **Track B GPU Research & Workers** | 5-Gate evaluation harness, SM120 FP8 + tiled Wan2.2 VAE optimizations, `gpu_flashworld.py`, `ws_worker.py`, `vitals_monitor.py` |
| `test/` | **Vitest + Fuzz + 3-Browser Playwright E2E** | Unified zero-`jsdom` Vitest suite (**87 suites / 592 tests**, `89.63%` stmts / `80.78%` branches), **18** `fast-check` fuzz suites, clean-room `skipLibCheck: false` `.d.ts` gate, golden `v0.9`–`v0.12` compatibility fixtures, and 3-browser WebGL2 + dual-theme Handbook Playwright E2E |

---

## HiDPI `ResizeObserver` WebGL2 Renderer & `SO(3)` EWA Math

- **Physical Pixel Crispness (`src/client/splat-renderer.ts`):** `BakedSplatRenderer` observes its container via `ResizeObserver`, clamps DPR to `[1, 2]` under `3.69M` desktop / `1.5M` mobile Jetsam-safe pixel ceilings (`computeSplatCanvasBackingSize`), scales the EWA low-pass eigenvalue filter (`0.30 * dpr²`) proportionally so Retina displays stay razor-sharp, sets `preserveDrawingBuffer: false` in the Player (`true` only in Studio for `Pin Frame`), and projects 3D pins strictly in CSS pixels.
- **Separated `uModelScale` & Orthonormal `SO(3)` Rotation:** Rather than packing scale into `mat3(uModelView)` (which risks float32 underflow in `det(cov2d)` on `0.001×` scans), the vertex shader applies `worldScale = max(vec3(1e-5), rawScale * uModelScale)` before constructing 3D covariance while keeping `uModelRotView = mat3(uView) * R_model` purely orthonormal (`det = +1`).
- **Premultiplied-Alpha Shader Pipeline:** Exposure/tint grading and exponential depth fog (`exp(-max(0.0, vDepth) * uFogColorDensity.w)`) execute strictly **before** alpha premultiplication (`fragColor = vec4(fogged * alpha, alpha)`), paired with world-space AABB crop culling and SPZ `FLAG_ANTIALIASED` Mip-Splatting compensation (`sqrt(clamp(detRaw / detFilt, 0.0, 1.0))`).
- **Shared Spatial Overlay (`src/client/portal-overlay.ts`):** Mounted identically in Studio (`WalkableStage.tsx`) and the standalone Web Player (`src/player/main.ts`) with CSSOM-only writes so preview and published navigation match pixel-for-pixel.

---

## Progressive-Slab Streaming `.ply` Ingest & Isolated Bakers

- **Progressive-Slab `.ply` Streaming (`src/server/splat-stream-ingest.ts`):** Streams binary-LE `.ply` uploads up to `256 MiB` (`32 MiB` ASCII, `16 KiB` header cap) without buffering whole files in RAM, strips unused `f_rest_*` bands on the fly, transforms `RDF → RUB`, enforces single-flight mutex (`429`) and `30 s` timeout (`408`), and compacts `~14×` into canonical `.spz` v3.
- **CLI-Only Baker Isolation:** `bake-runner.ts`, `colab-bake.ts`, `voice-baker.ts`, `demo-living.ts`, and `project-init.ts` are strictly unreachable from `studio-server.ts` and `dist/player/` (enforced continuously by a recursive module-graph walk test in `test/security-and-leaks.test.ts`).
- **Fail-Closed Immutable GitHub Pages Showcase Overlay:** Offline `npx @charter-worlds/charter-worlds init --demo --living` synthesizes crisp procedural `.spz` rooms and 7 MIT WebP sprites (`0 B` binary bloat in git/npm). On GitHub Pages, `.github/workflows/pages.yml` runs `scripts/overlay-pages-demo.mjs` (pure Node `fetch()`, zero `curl`, zero `child_process`) pinned to immutable 40-char Hugging Face commit SHA `f2b1fdbc1e20c139fda9cffbcafbc240dba92f5e` with fail-closed SHA-256 verification and `auditTownReachability()` before exporting `site/dist/demo/`.

---

## Track B World-Model & Baking Benchmarks (RTX 5090 SM120)

| Pipeline / Model | License | Measured Performance & Footprint |
| :--- | :---: | :--- |
| **`MapAnything-Apache` + `pycolmap 4.2.1` Global BA + `Brush v0.3.0`** *(36-view 360° rooms, `--max-splats 150000`)* | `Apache-2.0` / `BSD-3` | `1.74–2.56 cm` 360° ATE (`0.128°–0.185°` rot err); `2.33–2.51 MiB` `.spz` v3 (`140.6k–150.0k` splats, `113k–128k` cropped @ `60 FPS` HiDPI WebGL2); `100%` commercial-safe |
| **`Zing-0.5`** *(`fp8-ffn-optim`, `832×480`)* | `Apache-2.0` | `21.2–23.3 GiB` peak VRAM; `5.96–7.36 fps` offline / `4.20 fps` live streaming; `140 ms` anchor TTFF; `4/4` action fidelity |
| **`ABot-World-0-5-5B-Iris`** *(`1280×704`)* | `Apache-2.0` | `load_streaming_model_low_ram` cut peak host RAM from `90.73%` → `50.76%`; `10/12` 5-Gate passes at `3.56 fps` mean |
| **FlashWorld 24-View 3DGS** *(`704×480`, local R&D only)* | `CC-BY-NC-SA-4.0` | `21.6–29.4 s` per room (`4.05M` Gaussians, `63–64 MiB` `.spz`, `25.6 GiB` peak VRAM; non-commercial weights/outputs blocked by `--commercial-only`) |
