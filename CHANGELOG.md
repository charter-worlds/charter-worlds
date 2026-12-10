# Changelog

All notable changes to **Charter Worlds** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0] - 2026-12-10

### Added
- **Multi-Room 3DGS Continuity & Off-Main-Thread Decoding:** Added module Web Worker (`src/client/splat-decode.worker.ts`) transferring `.spz`/`.ply` typed arrays off the main thread, bounded 3-room / `<= 36 MiB` CPU LRU cache (`src/shared/splat-lru-cache.ts`), `requestIdleCallback` 1-neighbor background prefetch, explicit WebGL2 `disposeGpuResources()` + `webglcontextlost`/`webglcontextrestored` recovery, and directional `entryPoses[fromRoomId]` with `[Capture Entry Pose]` in `WalkableStage` / `RoomInspector`.
- **SPDX Asset License Provenance & Portable `.cwbundle.tgz` Bundles:** Added backward-compatible `license`, `commercialUseAllowed`, and `attribution` provenance fields (`CC-BY-NC-SA-4.0` for FlashWorld/LingBot vs. `Apache-2.0` for Zing-0.5/Iris-5B) with honest UI badges (`NC — Non-Commercial` / `Commercial OK`), zero-dependency deterministic POSIX `ustar` + `node:zlib` `.cwbundle.tgz` exporter/importer (`src/server/tar-bundle.ts`), `--commercial-only` / `--strip-nc` enforcement, HTTP `GET /api/projects/:id/bundle` + `POST /api/projects/import-bundle`, and CLI `charter-worlds bundle export|import`.
- **Property-Based Fuzzing, 90/80 Coverage & Reproducible Build Gate:** Added direct `fast-check` fuzz suites (`test/fuzz/*.fuzz.test.ts` + weekly `.github/workflows/fuzz.yml`), hard V8 coverage thresholds (`90%` stmts/lines/funcs, `80%` branches) over `src/{shared,server,adapters}/**/*.ts`, ESLint flat config + enforced `SPDX-License-Identifier: MIT` headers, cross-platform `scripts/verify-reproducible-build.mjs`, and Node 24 OIDC releases generating CycloneDX SBOM (`*.sbom.cdx.json`), `SHA256SUMS`, and SHA-pinned Sigstore provenance (`actions/attest-build-provenance` → `*.sigstore.json`).
- **WCAG 2.1 AA Client Polish & Headless Chromium CI Smoke:** Added high-contrast `:focus-visible` outlines, semantic landmarks (`<header>`, `<nav>`, `<main>`, `<aside>`), `aria-live="polite"` HUD/narration regions, keyboard `Enter`/`Space` graph nodes and `Escape` modal dismissal, and real headless Chromium + `@axe-core/playwright` E2E verification (`test/e2e/studio-smoke.pw.ts`, `ci.yml` `e2e-browser-smoke` job).
- **Governance & Trust Documentation:** Added `GOVERNANCE.md`, `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1), `ROADMAP.md`, DCO + starter specs in `CONTRIBUTING.md`, end-user attestation verification commands in `SECURITY.md`, and an honest Trust & Verification Matrix across `README*.md` and the Starlight Handbook.

### Fixed
- **Runtime-Sandbox Hardening (6 live audit catches):** Replaced `startsWith` containment with `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), allowlisted `@ai-rpg-engine/sidecar` child env (`buildSafeSubprocessEnv()`), blocked `__proto__`/`constructor`/`prototype` state patches, enforced `8 KiB` header / `16 MiB` frame caps in `LspFrameReader`, upgraded `X-Charter-Token` validation to SHA-256 + `crypto.timingSafeEqual` with strict HTTP security headers/CSP, wired `O(N)` `256`-bin opacity decimation into `decodePlySplat()`, and cleared all `site/` transitive `css-what` advisories (`0` root + `0` site CVEs).
- **Fuzz & Real-Browser Catches:** Fixed unhandled gzip rejection in `src/shared/splat-codec.ts`, whitespace-only ID/title normalization in `src/shared/wf-importer.ts`, Zod v4 `new Function("")` JIT CSP violation via `z.config({ jitless: true })` (`0` CSP violations in Chromium), and keyboard scroll focusability on `.mono-box` / `.narration-entries`.

## [0.2.0] - 2026-12-09

### Added
- **Zero-Dependency Baked 3DGS Codec (`charter-worlds/splat-codec`):** Browser- and Node-compatible `.ply` (`binary_little_endian` / `ascii`) and gzip-compressed Niantic/Scaniverse `NGSP` `.spz` (`v1`/`v2`/`v3`) codec (`src/shared/splat-codec.ts`) using pure Web APIs (`DecompressionStream`, `DataView`), plus synthetic gothic chapel generator (`spike/fixtures/chapel-nave-sample.ply`).
- **60–120 FPS WebGL2 EWA 3DGS Room Viewer:** Instanced `#version 300 es` WebGL2 splat renderer (`src/client/splat-renderer.ts`) with `RGBA32F` `texelFetch`, `4096`-bucket counting sort, `baked-splat-3d` stage mode in `WalkableStage`, spawn-radius clamping (`moveRadiusMeters`), `KeyR` reset, WebGL2 `Pin Frame (<= 44 KB)`, and unbaked-room 2D still fallback compatible with `@ai-rpg-engine/sidecar` Play Mode.
- **Room Splat CRUD & Inspector Controls:** Added `/api/projects/:id/rooms/:roomId/splat` (`GET` with `ETag` and `X-Splat-Format`, `POST` binary or base64 JSON up to `96 MiB`, `DELETE`) plus upload, `1`-click sample `.ply`, editable `Spawn Clamp Radius`, and `sourceAnchorSha256` staleness banner in `RoomInspector`.
- **FlashWorld 24-View Bake Benchmark Support (`bench/colab/`):** Enhanced `gpu_flashworld.py` for local RTX 5090 3DGS `.spz` baking (`4,055,040` Gaussians, `21.6–29.4 s` per room at `25.6 GiB` peak VRAM).
- **Updated Landing Page, Starlight Handbook & 8-Language READMEs:** Added Phase 3 Baked 3DGS documentation across `README*.md`, `site/src/site-config.ts`, and `site/src/content/docs/handbook/`.

### Fixed
- **FlashWorld SPZ v3 Parity & Real-Time Budgets:** Fixed SPZ v3 smallest-three quaternion bit unpacking order (`c = 3 -> 0`), applied a `1e-5` linear scale floor to eliminate black pinhole artifacts, aligned Camera 0 `[0, 0, 0]` `.spz` spawn pose, raised upload limits to `96 MiB` / `10M` Gaussians, and added `O(N)` `256`-bin opacity histogram decimation to `262,144` splats (`~1.3 s` load time).
- **CLI & Packaging Polish:** Normalized `package.json` `bin` path (`dist/server/cli.js`), included `spike/fixtures/chapel-nave-sample.ply` in npm tarball files, and read CLI test version dynamically from `package.json`.

## [0.1.0] - 2026-12-09

### Added
- **Local-First Neural Room & Town Studio:** Visual room/town authoring graph (`TownGraphPane`, `RoomInspector`, `WalkableStage`), lossless `sharp` `<= 44 KB` 16:9 JPEG anchor compression (`src/shared/anchor-codec.ts`), and Constraint-Charm art presets (`chiaroscuro-oil-impasto`, `storybook-gouache`, `tinted-ink-woodcut`, `weathered-fresco`, `noir-charcoal-rain`).
- **Unified Binary WebSocket Stage (`/api/stage`):** Shared wire contract (`0x01` JPEG frames, `0x02` optional PCM audio, JSON control plane) across **Offline Stub (`$0/s`)**, **Open-Source Loopback Worker (`ws://127.0.0.1:8090`, `$0/s`)**, and opt-in `genie-4` Cloud Burst guarded by persistent `SpendGuard` RPD/dollar caps (`src/server/spend-guard.ts`).
- **Phase 2 `@ai-rpg-engine/sidecar` (`v3.12.0`) Live Play Mode:** Byte-exact LSP `Content-Length` stdio JSON-RPC bridge (`src/server/sidecar-bridge.ts`), canonical `sha256:` content-pack split exporter (`src/server/phase2-manifest.ts`), strict 5-key `submitAction` allowlist, curated action chips, system-only `action.rejected` handling, same-tick dialogue deduplication, and non-disruptive `GET /api/worker/probe`.
- **4-Tier Hybrid Anchors (`src/shared/anchor-resolver.ts`):** `variant-directional` > `variant-state` > `entry-directional` > `$0` zero-ghost `architectural` > `canonical` anchor precedence plus variant slot management.
- **Track B Open-Source World-Model Streaming & 5-Gate Benchmarks (`bench/colab/`):** Tiled/chunked `Wan2.2` VAE decode, SM120 FP8 FFN quantization, zero-sync attention/SageAttention2 hook (`zing_optim.py`), low-CPU-RAM `ABot-World-0-5-5B-Iris` loader (`gpu_iris.py`), live 4-frame `ws_worker.py --backend zing-0.5` streaming, and 2-second `vitals_monitor.py` safety guard.
- **Standalone `charter-worlds` CLI Binary:** Added `bin/charter-worlds` entrypoint (`--port`, `--host`, `--data-dir`, `--allow-non-loopback`, `--log-level`, `--debug`, `--help`, `--version`) with structured errors and loopback-only binding by default.
- **`world-forge` Non-Destructive Importer:** Idempotent `.wfproject.json` import preserving pinned anchors and custom room prompts via `sourceHash` + `lockOverride`.
