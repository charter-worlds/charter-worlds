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
- Runtime-sandbox hardening (`realpathSync` path containment, allowlisted sidecar subprocess env, `__proto__` patch blocking, LSP frame caps, timing-safe SHA-256 CSRF, strict CSP with `z.config({ jitless: true })`, `.ply` decimation parity).
- OpenSSF Gold engineering bar (`fast-check` fuzzing + weekly `fuzz.yml`, `90/80` V8 coverage gate, ESLint + SPDX headers, cross-platform reproducible build gate, Node 24 OIDC + CycloneDX SBOM + Sigstore provenance — OpenSSF Scorecard `8.1 / 10` Grade B, OpenSSF Best Practices `#17933` at `189%`).
- Module Web Worker decoding, 3-room / `<= 36 MiB` CPU LRU cache, 1-neighbor prefetch, directional `entryPoses`, SPDX asset license provenance, deterministic `.cwbundle.tgz` bundles, and WCAG 2.1 AA Chromium E2E CI.

### `v0.4.0` — Spatial Worlds & Zero-React Standalone Web Player
- **Universal 3DGS Scan Normalization (`SplatTransform` + `FLAG_ANTIALIASED`):** Non-destructive `opengl-y-up` / `opencv-y-down` / `z-up` presets, separated `uModelScale` + `SO(3)` rotation shader math, Niantic SPZ Mip-Splatting antialiasing, rigid `ΔM` co-transform locking placed doorways to geometry, and floater-resistant `[Auto-Center & Floor]`.
- **In-World 3D Doorway Portals:** Per-room `portalAnchors[exitId]` projected via shared zero-React `PortalOverlayController` with `PortalTriggerGuard` spatial hysteresis, smooth `140 ms / 180 ms` threshold transitions, and `[Place Portal Ahead]` Studio authoring.
- **Zero-React Standalone Web Player & itch.io Export:** `19.10 kB` gz standalone player (`dist/player/`, `base: './'`, itch.io iframe boot plaque, 2D anchor fallback), `charter-worlds play <bundle|project>`, `charter-worlds export player --out <dir> --zip <itch.zip>` (write-only zero-dep PKZIP), `charter-worlds bundle inspect`, Studio **Town Audit**, non-root subpath Chromium E2E (`14` WCAG 2.1 AA audits), and atomic draft-publish Immutable Releases.

### `v0.5.0` — Playable Interactive Worlds & Instant Live Demo
- **3D Interactive Hotspots, Flags & Fixpoint Town Audit:** Per-room `hotspotAnchors[interactableId]`, `setsFlag`/`requiresFlag`/`lockedMessage` gating, joint monotone fixpoint soft-lock auditing (`src/shared/town-audit.ts`, Studio **Town Audit**, and `bundle inspect`), and modular `RoomInspector` panels.
- **Immersive `23.8 kB` Standalone Web Player:** XSS-safe Lore Cards, `Clues X/Y` counter, fog-of-war SVG Town Map (`M`), opt-in `[FPS Look (L)]` pointer-lock + center reticle `[E]`, `64k`/`262k`/`524k` Quality presets, allowlisted `#room=<id>` deep-links, room acoustic Foley profiles, and zero-storage `[Reset]`.
- **`charter-worlds init --demo` & Live GitHub Pages `/demo/`:** Isolated MIT procedural **Cloister Courtyard** 3DGS + pure raw-RGB **Crypt Threshold** anchor (`0` bytes in `dist/player/`), CLI-only `charter-worlds init <dir> [--demo] [--force]`, live 3-room playable demo at `https://charter-worlds.github.io/charter-worlds/demo/`, `0` open CodeQL alerts (`js/polynomial-redos` + `js/stack-trace-exposure` closed), OpenSSF Scorecard `8.2 / 10` (`Signed-Releases: 9`), Best Practices `#17933` `191%` (`91%` Silver), and `18`-audit Chromium WCAG 2.1 AA E2E.

---

## Upcoming & Intentionally Deferred

### Future — Optional Tooling & Commercial 3DGS Bake Lanes
- **Optional MCP Server (`charter-worlds mcp`):** Deferred until an external agent consumer requires direct MCP control over Charter Worlds projects, keeping the `npx charter-worlds` dependency tree minimal in the meantime.
- **Commercial-licensed single-image 3DGS bake workers:** Fast single-image 3DGS models such as FlashWorld currently carry non-commercial (`CC-BY-NC-SA-4.0`) weight terms. Charter Worlds remains format-agnostic on `.spz`/`.ply` import (now normalized across Polycam, Scaniverse, PostShot, Brush, Nerfstudio, and Blender via `SplatTransform`) and tracks Apache-2.0 / MIT 3DGS generators as they mature.
- **Multi-maintainer OpenSSF Gold governance:** Welcoming external co-maintainers to reach `bus factor >= 2` and two-person PR review (see [GOVERNANCE.md](GOVERNANCE.md)).
