# Roadmap

This document tracks what **Charter Worlds** has shipped, what is currently in progress, and what is intentionally deferred.

---

## Shipped Milestones

### `v0.1.0` — Local-First Authoring, Hybrid Anchors & Sidecar Play Mode
- Local-first `$0.00` room/town graph studio (`127.0.0.1:4310`), `<= 44 KB` 16:9 JPEG anchors, and 4-tier hybrid anchor precedence (`variant-directional` > `variant-state` > `entry-directional` > `architectural` > `canonical`).
- Unified binary WebSocket stage (`/api/stage`) supporting Offline Stub, local Open-Source GPU workers (`ws://127.0.0.1:8090`, `Zing-0.5` / `Iris-5B`), and opt-in `SpendGuard`-capped `genie-4`.
- Phase 2 `@ai-rpg-engine/sidecar` Play Mode with canonical `sha256:` split packs and strict 5-key `submitAction` validation.

### `v0.2.0` — Zero-Dependency Baked 3DGS Room Viewer (`.spz` / `.ply`)
- Pure Web API `.ply` and Niantic/Scaniverse `NGSP` `.spz` (`v1`/`v2`/`v3`) codec (`charter-worlds/splat-codec`) with `O(N)` `256`-bin opacity decimation (`4.05M` Gaussians → `262,144` splats).
- `#version 300 es` WebGL2 instanced EWA renderer (`60–120 FPS`, `$0/s`), spawn-radius clamping, `Pin Frame (<= 44 KB)`, and room splat CRUD endpoints.

### `v0.3.0` — Multi-Room 3DGS Continuity, `.cwbundle.tgz` & Trust-to-Gold Hardening
- **Runtime-sandbox & supply-chain hardening:** `realpathSync` path containment (`src/server/path-guard.ts`), allowlisted sidecar subprocess env, `__proto__` patch blocking, LSP frame byte caps, timing-safe SHA-256 CSRF, strict CSP (`z.config({ jitless: true })` for `0` CSP violations), and `.ply` decimation parity.
- **OpenSSF Gold engineering bar:** Direct `fast-check` property-based fuzzing + weekly `fuzz.yml`, `90/80` V8 coverage gate, ESLint flat config + SPDX headers, cross-platform reproducible build gate (`verify-reproducible-build.mjs`), and Node 24 OIDC releases with CycloneDX SBOM, `SHA256SUMS`, and Sigstore build provenance (`actions/attest-build-provenance`).
- **Multi-room 3DGS & portable bundles:** Module Web Worker (`splat-decode.worker.ts`) with Transferable typed arrays, 3-room / `<= 36 MiB` CPU LRU cache, 1-neighbor idle prefetch, explicit WebGL2 disposal + context-loss recovery, directional `entryPoses` + `[Capture Entry Pose]`, SPDX asset license provenance (`CC-BY-NC-SA-4.0` vs. commercial), and zero-dependency `.cwbundle.tgz` export/import (`--commercial-only` / `--strip-nc`).
- **Accessibility & real browser CI:** WCAG 2.1 AA Studio UI polish verified in headless Chromium via `@axe-core/playwright` (`0` CSP violations, `0` console/page errors, `0` axe violations).

---

## Upcoming & Intentionally Deferred

### `v0.4.0` — In-World Doorway Anchors & Multi-Room Authoring Polish
- 2D-projected doorway plaques overlaid cleanly onto the WebGL2 3DGS stage with occlusion/distance scaling (building on `v0.3.0`'s directional `entryPoses` and Always-Active HUD Exit Bar).
- Multi-room thumbnail filmstrips and batch anchor/splat staleness review in the town graph.

### Phase 5 — Optional Tooling & Commercial 3DGS Bake Lanes
- **Optional MCP Server:** Deferred until an external agent consumer requires direct MCP tool control over Charter Worlds projects, keeping the `npx charter-worlds` dependency tree minimal in the meantime.
- **Commercial-licensed single-image 3DGS bake workers:** Today's fast single-image 3DGS models (such as FlashWorld) carry non-commercial (`CC-BY-NC-SA-4.0`) weight terms. Charter Worlds remains format-agnostic on `.spz`/`.ply` import and tracks Apache-2.0 / MIT 3DGS generators as they mature.
- **Multi-maintainer OpenSSF Gold governance:** Welcoming external co-maintainers to reach `bus factor >= 2` and two-person PR review (see [GOVERNANCE.md](GOVERNANCE.md)).
