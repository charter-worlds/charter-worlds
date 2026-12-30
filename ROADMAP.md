# Roadmap

This document tracks what **Charter Worlds** has shipped, what is currently in progress, and what is intentionally deferred.

---

## In development

- [Engine integrations](docs/engine-integration.md) covers export-only room plans, native checks, sidecar compatibility and when a plugin warrants its own repository. See the [CLI recipe](site/src/content/docs/handbook/engine-exports.md#try-a-room-before-baking).

## Shipped Milestones

### `v0.1.0` — Local-First Authoring, Hybrid Anchors & Sidecar Play Mode
- Local-first `$0.00` room/town graph studio (`127.0.0.1:4310`), `<= 44 KB` 16:9 JPEG anchors, and 4-tier hybrid anchor precedence (`variant-directional` > `variant-state` > `entry-directional` > `architectural` > `canonical`).
- Unified binary WebSocket stage (`/api/stage`) supporting Offline Stub, local Open-Source GPU workers (`ws://127.0.0.1:8090`, live `Zing-0.5` + offline `mock` worker; `Iris-5B` & `FlashWorld` via Colab eval harness), and opt-in `SpendGuard`-capped `genie-4`.
- Phase 2 `@ai-rpg-engine/sidecar` Play Mode with canonical `sha256:` split packs and strict 5-key `submitAction` validation.

### `v0.2.0` — Zero-Dependency Baked 3DGS Room Viewer (`.spz` / `.ply`)
- Pure Web API `.ply` and Niantic/Scaniverse `NGSP` `.spz` (`v1`/`v2`/`v3`) codec (`charter-worlds/splat-codec`) with `O(N)` `256`-bin opacity decimation (`4.05M` Gaussians → `262,144` splats).
- `#version 300 es` WebGL2 instanced EWA renderer (`60–120 FPS`, `$0/s`), spawn-radius clamping, `Pin Frame (<= 44 KB)`, and room splat CRUD endpoints.

### `v0.3.0` — Multi-Room 3DGS Continuity, `.cwbundle.tgz` & Trust-to-Gold Hardening
- Runtime-sandbox hardening (`realpathSync` path containment, allowlisted sidecar subprocess env, `__proto__` patch blocking, LSP frame caps, timing-safe SHA-256 CSRF, strict CSP with `z.config({ jitless: true })`, `.ply` decimation parity).
- OpenSSF Gold engineering bar (`fast-check` fuzzing + weekly `fuzz.yml`, `90/80` V8 coverage gate, ESLint + SPDX headers, cross-platform reproducible build gate, Node 24 OIDC + CycloneDX SBOM + Sigstore provenance).
- Module Web Worker decoding, 3-room / `<= 36 MiB` CPU LRU cache, 1-neighbor prefetch, directional `entryPoses`, SPDX asset license provenance, deterministic `.cwbundle.tgz` bundles, and WCAG 2.1 AA Chromium E2E CI.

### `v0.4.0` — Spatial Worlds & Zero-React Standalone Web Player
- **Universal 3DGS Scan Normalization (`SplatTransform` + `FLAG_ANTIALIASED`):** Non-destructive `opengl-y-up` / `opencv-y-down` / `z-up` presets, separated `uModelScale` + `SO(3)` rotation shader math, Niantic SPZ Mip-Splatting antialiasing, rigid `ΔM` co-transform locking placed doorways to geometry, and floater-resistant `[Auto-Center & Floor]`.
- **In-World 3D Doorway Portals:** Per-room `portalAnchors[exitId]` projected via shared zero-React `PortalOverlayController` with `PortalTriggerGuard` spatial hysteresis, smooth `140 ms / 180 ms` threshold transitions, and `[Place Portal Ahead]` Studio authoring.
- **Zero-React Standalone Web Player & itch.io Export:** Standalone player (`dist/player/`, `base: './'`, itch.io iframe boot plaque, 2D anchor fallback), `charter-worlds play`, `charter-worlds export player --out --zip` (write-only zero-dep PKZIP), `charter-worlds bundle inspect`, Studio **Town Audit**, and atomic draft-publish Immutable Releases.

### `v0.5.0` — Playable Interactive Worlds & Instant Live Demo
- **3D Interactive Hotspots, Flags & Fixpoint Town Audit:** Per-room `hotspotAnchors[interactableId]`, `setsFlag`/`requiresFlag`/`lockedMessage` gating, joint monotone fixpoint soft-lock auditing (`src/shared/town-audit.ts`), and modular `RoomInspector` panels.
- **Immersive Standalone Web Player:** XSS-safe Lore Cards, `Clues X/Y` counter, fog-of-war SVG Town Map (`M`), opt-in `[FPS Look (L)]` pointer-lock + center reticle `[E]`, `64k`/`262k`/`524k` Quality presets, allowlisted `#room=<id>` deep-links, room acoustic Foley profiles, and zero-storage `[Reset]`.
- **`charter-worlds init --demo` & Live GitHub Pages `/demo/`:** Isolated MIT procedural **Cloister Courtyard** 3DGS + pure raw-RGB **Crypt Threshold** anchor, CLI-only `charter-worlds init <dir> [--demo] [--force]`, live 3-room playable demo at `https://charter-worlds.github.io/charter-worlds/demo/`, and `0` open CodeQL alerts.

### `v0.6.0` — Walkable Geometry & Multi-Engine Export (`Web · Godot 4 · Unity 6 · UE5 · glTF`)
- **10 cm 2.5D `WalkGrid` & Binary glTF 2.0 `room.collision.glb`:** Ceiling-immune `[+0.30, +1.75 m]` anisotropic surfel extraction, Studio 2D top-down `WalkGridPanel` with blocker/bridge overrides, smooth sliding-capsule wall containment and step climbing in the `26.0 kB` Web Player, and deterministic binary glTF 2.0 `room.collision.glb` (`CW_Floor_Nav`, inward `CW_Wall_Collider`, embedded `CW_Spawn` / `CW_Entry_*` / `CW_Portal_*` / `CW_Hotspot_*` nodes).
- **Shader Depth Fog, Grading & World-Space AABB Crop:** Premultiplied-alpha-safe exposure, RGB tint, exponential depth fog, and AABB floater crop box controls in Studio, WebGL2, and Canvas2D fallback, plus pre-computed `WalkGrid` and subtle room moods in `charter-worlds init --demo`.
- **Destructive SH0-Honest Normalization Baker & 1-Click Multi-Engine Export Packs:** Canonical `.spz` v3 (`RUB` m), Inria/COLMAP `.ply` (`RDF` m via `C = diag(1, -1, -1)`), and ratified Khronos `KHR_gaussian_splatting` `.splat.glb` (`extensionsUsed` only, `(x, y, z, w)` `ROTATION`, `COLOR_0` fallback) via `charter-worlds export engine --target <godot|unity|ue5|gltf>` and Studio's read-only RAM-streamed `/export/engine.zip` endpoint, complete with compile-safe engine glue scripts (zero third-party plugin imports) and dedicated Starlight Handbook docs.

### `v0.7.0` — Local Apache-2.0 Room Baking, Streaming `.ply` Compaction, Capture-Aware `WalkGrid` & Playable Engine Glue
- **Streaming SH0-Compacting `.ply` Ingest (`PR 8A`, `#26`):** Progressive-slab streaming binary-LE `.ply` ingest up to `256 MiB` (`src/server/splat-stream-ingest.ts`) stripping `f_rest_*` on the fly, normalizing `RDF -> RUB`, and auto-compacting into `.spz` v3 (`~14x` smaller) with single-flight mutex and stream-timeout DoS caps.
- **Capture-Aware Navigation & Mobile Touch (`PR 8B`, `#27`):** `captureEnvelope` schema & rigid co-transforms, COLMAP binary/text & `capture.json` pose import (`/import-poses`), oriented front-hemisphere frustum-fan + `0.55 m` clearance disc in `WalkGrid`, soft yaw cone lock, `Spawn at Camera 0` / `Room Centroid` controls, and `44x44` px mobile touch play.
- **COLMAP Pose-Health Gate & CLI-Only Apache-2.0 Room Baker (`PR 8C`, `#28`):** Pure-TS `charter-worlds inspect colmap` (`OPPOSITE_VIEW_COLLAPSE`, parallax baseline, focal sanity), `charter-worlds doctor --bake`, and CLI-only `charter-worlds bake` (`facebook/map-anything-apache` + `Brush v0.3.0 --sh-degree 0`, strictly isolated from `studio-server.ts`, stripped child env, sub-60 s on RTX 5090).
- **Playable Engine Runtime Trigger Glue & Local Baking Handbook (`PR 8D`):** Zero-plugin-dependency runtime triggers for Godot 4 (`CharterRoomController.gd`), Unity 6 (`Scripts/CharterRoomTriggers.cs`), and UE5 (`import_charter_world.py` spawning `PlayerStart` + `cw:portal:*` / `cw:hotspot:*` `TriggerBox` actors + 3-step `IMPORT.md` Blueprint overlap wiring), plus `/handbook/local-baking/`.

### `v0.8.0` — Live Dual-360° Showcase, Lean 3-Dep Runtime, HiDPI WebGL2 Player & 3-Browser CI
- **Lean Runtime, Pure `src/shared/` & OSPS Baseline L1/L2 `100%` (`PR 9A`, `#30`):** Moved React to `devDependencies`, made `@google/genai` an optional lazy peer (`GENIE_SDK_NOT_INSTALLED`), moved Node-only codecs out of `src/shared/`, added offline lockfile-pinned CycloneDX SBOM (`scripts/generate-prod-sbom.mjs`), `THIRD_PARTY_NOTICES.md`, `OSPS-BR-07.02`/`OSPS-VM-05`, and SHA-pinned `dependency-review.yml`.
- **Modular Decomposition & 3-Browser WebGL2 CI (`PR 9B/9C`, `#31`–`#32`):** Split `engine-templates/`, `RoomInspector`, and `WalkableStage`, expanded unified zero-`jsdom` V8 coverage (`39` suites / `221` tests / `92.9%` stmts / `82.6%` branches), added Chromium + Firefox (`ubuntu-24.04`) + WebKit (`macos-15`) Playwright WebGL2 CI, and verified native **Blender 5.3.0** `.splat.glb` / `.collision.glb` import.
- **HiDPI `ResizeObserver` Web Player, `bake --max-splats` & Dual-360° Pages Showcase (`#34`–`#36`):** Scaled HiDPI EWA clamping + CSS-px Retina pin alignment (`preserveDrawingBuffer: false` in `26.85 KiB` gz Player), `20.4k–21.8k` thin-surfel offline `init --demo`, 3-step `bake --max-splats <N>` + optional BSD-3 `pycolmap` global BA (`1.74–2.56 cm` ATE), and fail-closed SHA-256 build-time HF overlay (`scripts/overlay-pages-demo.mjs` @ `f2b1fdbc`, `0 B` git/npm bloat).

### `v0.9.0` — Google Colab Compute Units Room & Town Baking
- **CLI-Only Colab Baking (`charter-worlds bake --colab`, `#37`–`#38`):** Powered by `@mcptoolshop/colab-compute` (`0 B` in `dist/player/`, never imported by `studio-server.ts`) with T4 `fp16` auto-detection, non-billing `doctor --bake --colab`, `--colab-cap <cu>` spend ceilings, `2× T4` horizontal multi-room town sharding (`--batch <room=dir>`), `HTTP 412`/`503` auto-degrade, and guaranteed VM teardown in `finally`.

### `v0.10.0` — Living Worlds: 3D Standees, Branching Dialogue & Embedded Browser `@ai-rpg-engine`
- Additive `schemaVersion: '1.0.0'` `occupantAnchors`, `propMachine`, and `project.rpg` AST, 5-pass polynomial `town-audit.ts`, hardened zero-Zod deterministic snapshot serializer, bucket-interleaved `TEXTURE_2D_ARRAY` 1/4/8-direction WebGL2/Canvas2D standees, lazy `dist/player/assets/rpg-engine-*.js` runtime (`0 B` on pure non-RPG walkthrough exports), Studio in-process Play Mode, and frozen `cw_schema_version: "1.0"` `CW_Occupant_*` / `CW_Hotspot_*` multi-engine markers.

### `v0.11.0` — Inventory, Quests, Multi-State Props, 4-Tier Save Slots & Baked Kokoro Voices
- `inventory-core` (declarative consumables, `unique`, atomic `give`) + `quest-core` (pack-scoped `gameId`, bounded `charter.quest.reconcile` out-of-order catch-up) + transactional dialogue `barter-swap` (`minCount`, `maxPurchases`) + multi-state 3D `prop-strip` props (`1..8` frames, dynamic per-state collision, ghost-chip suppression).
- Strictly lazy WCAG 2.1 AA `Bag (I)`, `Quests (J)`, `Prop Choice`, and `Saves` drawers paired with 4-tier sandboxed `SaveSlotManager` (`IndexedDB` -> `localStorage` -> `.cwsave.json` -> `CW1.` codes, zero storage touches on walkthrough/`ephemeral` worlds) while holding core Web Player at `26.21 KiB` gz9.
- CLI-only `charter-worlds bake-voices` via optional peer `@mcptoolshop/voice-soundboard-core` (ITU-R BS.1770-4 `-18 LUFS` normalization, mono `.mp3`/`.wav` `<= 512 KiB`, SPDX gating), WebAudio ambient ducking + global Mute compliance, single-announce WCAG captions, Studio `ItemsAndQuestsPanel` / `PropMachineAuthoringPanel` / voice upload & preview UI, and additive `cw_schema_version: "1.0"` multi-engine export parity.

### `v0.12.0` — Encounters, Turn-Based Combat, NPC Cognition, 5-Slot Equipment & *The Chapel Threshold* Living Showcase
- **Turn-Based Combat, Cognition, 5-Slot Equipment & Campaign Memory (`#47`–`#49`):** Wired `@ai-rpg-engine/{equipment,campaign-memory,audio-director,presentation}@4.1.0` + `combat-core` + `cognition-core` into browser-pure `CharterRpgSession` (`effectiveStat()` skill checks, `preEncounterSnapshot` defeat rewind, `pacify-hostile` peaceful parley, bounded witness memory/disposition), strictly lazy WCAG 2.1 AA Encounter HUD + 5-Slot Loadout + Disposition Pill + WebAudio stingers (`26.68 KiB` core Player gz9 / `122.03 KiB` lazy `rpg-engine`), Studio authoring + 3-way `world-forge` re-import merge, and additive frozen `cw_schema_version: "1.0"` 5-target export parity.
- ***The Chapel Threshold* Living Showcase (`PR 12D`):** Preserved pure walkthrough `init --demo` while adding `init --demo --living` (7 synthesized MIT straight-RGBA WebP standees & 2-frame `prop-strip`s, `0 B` git/npm binary bloat, dual combat/parley epilogues, `bake-voices` per-character tags), upgraded the live dual-360° `/demo/` GitHub Pages showcase via fail-closed SHA-256 HF overlay (`f2b1fdbc`, `connect-src 'self'`), and verified both routes across 3 browsers (`50` WCAG 2.1 AA axe audits, including opaque sandboxed iframe `CW1.` reload).

---

## Shipped `v1.0.0` GA Milestone

- **Phase 13 (`v1.0.0-rc.1` → `v1.0.0`) — Completed Stabilization Soak, 12-Wave Dogfood Swarm & `v1.0.0` GA Release:**
  - `PR 13A` ([#51](https://github.com/charter-worlds/charter-worlds/pull/51)) froze all 5 `1.x` contracts, locked `v0.9.0`–`v0.12.0` golden compatibility fixtures & 4-runtime `stateHash` / `CW1.` parity, and added Phase 12 metamorphic & soundness fuzzing.
  - `PR 13B` ([#52](https://github.com/charter-worlds/charter-worlds/pull/52)) shipped the 14-page Starlight Handbook, automated `verify:docs` zero-drift CI gate, `80` dual-theme `dark`+`light` WCAG 2.1 AA audits, and floor-grounded `/demo/` 3D props.
  - `PR 13C` (`v1.0.0-rc.1` → `v1.0.0-rc.2` → `v1.0.0` GA) completed the automated stabilization soak (`.github/workflows/soak.yml`: `CHARTER_FUZZ_RUNS=600`, `1,000`-payload adversarial parser DoS soak, `500`-session `--expose-gc` memory-leak & determinism soak `< 32 MiB`), 12-wave dogfood swarm (`210` items resolved + `28` `1.x` features), and World Forge `5.3.0` `ProjectBundle` v1 re-import hardening, graduating `charter-worlds@1.0.0` to `@latest`.

---

## Intentionally Deferred (`v1.x+`)

- **Higher-Order SH1–3 Rotation & Baking:** Ships honest SH0 baking (`shDegreeIn`, `shDegreeOut: 0`, `higherOrderShStripped`) to match WebGL2 WYSIWYG parity and `14x` `.spz` v3 compaction; Wigner-D rotation of SH bands `1..3` remains deferred.
- **SPZ v4 (Zstandard) Inline Decoding:** Deferred until browser `DecompressionStream("zstd")` and Node native Zstandard APIs stabilize across LTS runtimes; emits an explicit actionable hint to re-export as SPZ v3 or `.ply`.
- **Optional MCP Server (`charter-worlds mcp`):** Deferred until an external agent consumer requires direct MCP control over Charter Worlds projects, keeping the CLI dependency tree minimal.
- **Multi-Maintainer OpenSSF Gold Governance:** Welcoming external co-maintainers to reach `bus factor >= 2` and two-person PR review (see [GOVERNANCE.md](GOVERNANCE.md)).
