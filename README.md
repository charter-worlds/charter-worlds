<p align="center">
  <a href="README.md">English</a> | <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable 3DGS &amp; Living Worlds studio — bake commercial-safe Apache-2.0 rooms locally or on Colab, populate scenes with floor-snapped 3D standees, multi-state props, tactical combat, peaceful parley, 5-slot equipment, NPC memory, quests, 4-tier sandboxed saves &amp; <code>-18 LUFS</code> offline-baked voices, publish a HiDPI <code>26.39 KiB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Play The Chapel Threshold Living Demo →</a>), and export frozen <code>cw_schema_version: "1.0"</code> packs for Godot 4, Unity 6, Unreal Engine 5, and glTF / Blender 5.3.</strong>
</p>

<p align="center">
  <a href="https://charter-worlds.github.io/charter-worlds/demo/"><img src="https://img.shields.io/badge/demo-Try%20Live%203DGS%20Demo-f59e0b.svg" alt="Try Live Demo"></a>
  <a href="https://github.com/charter-worlds/charter-worlds/actions/workflows/ci.yml"><img src="https://github.com/charter-worlds/charter-worlds/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/charter-worlds/charter-worlds/actions/workflows/codeql.yml"><img src="https://github.com/charter-worlds/charter-worlds/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
  <a href="https://api.scorecard.dev/projects/github.com/charter-worlds/charter-worlds"><img src="https://api.scorecard.dev/projects/github.com/charter-worlds/charter-worlds/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://www.bestpractices.dev/projects/17933"><img src="https://www.bestpractices.dev/projects/17933/badge" alt="OpenSSF Best Practices"></a>
  <a href="https://www.npmjs.com/package/charter-worlds"><img src="https://img.shields.io/npm/v/charter-worlds" alt="npm version"></a>
  <a href="https://charter-worlds.github.io/charter-worlds/handbook/"><img src="https://img.shields.io/badge/docs-handbook-amber.svg" alt="Handbook"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
</p>

Bake commercial-safe Apache-2.0 3D Gaussian Splatting rooms locally from handheld video or photos (`facebook/map-anything-apache` + optional BSD-3 `pycolmap` global bundle adjustment + `Brush v0.3.0`, single-room or `--batch`) or on Google Colab (`bake --colab`), or import any real-world `.spz` / `.ply` scan up to `256 MiB` with automatic `14x` SH0 `.spz` v3 streaming compaction. Level and grade rooms at 60 FPS in a `$0.00` local-first WCAG 2.1 AA studio (`127.0.0.1:4310` with `Ctrl+K` quick-jump, `25`-step undo/redo, and live 8-dir turntable previews), author or CLI-import (`import-sprite`) floor-snapped 3D character standees and multi-state `prop-strip` props (`<= 128 KiB` straight-RGBA border-dilated WebP), turn-based encounters, peaceful parley, 5-slot equipment loadouts, NPC disposition/memory, items, merchant bartering, multi-stage quests, and `-18 LUFS` offline-baked Kokoro voice stems (`bake-voices`) with 5-pass reachability auditing (`charter-worlds audit`), publish a lean zero-React HiDPI `26.39 KiB` standalone Web Player (with 4-tier sandboxed saves, visited-room Town Map Fast-Travel, Standard Gamepad controls, `?` Help overlay, WebAudio ambient ducking & RPG stingers, WCAG 2.1 AA captions, and strictly lazy `5.49 KiB` standee + `123.20 KiB` browser-pure RPG chunks), or export additive frozen `cw_schema_version: "1.0"` trigger-wired packs for **Godot 4, Unity 6, Unreal Engine 5, and glTF 2.0 (`KHR_gaussian_splatting`, verified in native Blender 5.3.0)**.

| [Cloister Courtyard — 113k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/) | [Chapel Nave — 128k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |
|---|---|
| [![Cloister Courtyard live 360° 3DGS WebGL2 showcase](https://raw.githubusercontent.com/charter-worlds/charter-worlds/main/site/public/showcase/cloister-courtyard.webp)](https://charter-worlds.github.io/charter-worlds/demo/) | [![Chapel Nave live 360° 3DGS WebGL2 showcase](https://raw.githubusercontent.com/charter-worlds/charter-worlds/main/site/public/showcase/chapel-nave.webp)](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |

*Play the live dual-360° Apache-2.0/MIT **[The Chapel Threshold Living Showcase](https://charter-worlds.github.io/charter-worlds/demo/)** in WebGL2 (`huggingface.co/datasets/charter-worlds/demo-showcase` @ immutable SHA `f2b1fdbc`), scaffold the offline Living RPG Showcase with `npx charter-worlds init ./my-world --demo --living`, scaffold a curated multi-genre starter town with `npx charter-worlds init ./my-town --genre <gothic|frontier|scifi|noir> --town`, or scaffold a pure zero-RPG walkthrough with `npx charter-worlds init ./my-world --demo`.*

> **Release Channels:** Stable `@latest` on npm is `0.12.0` (`npx charter-worlds`). The **`v1.0.0-rc.2`** release candidate (undergoing automated stabilization soak ahead of `v1.0.0` GA) is available via **`npx charter-worlds@next`**.

---

## Key Capabilities

- **Living Worlds (`v1.0.0-rc.2` / `v0.12.0`) — Encounters, Turn-Based Combat, NPC Cognition, 5-Slot Equipment & *The Chapel Threshold* Showcase:** Author turn-based combat encounters, `pacify-hostile` peaceful parley, faction-safe NPC cognition & bounded witness memory (`attitudeDelta`, `minAttitude`), 5-slot equipment loadouts (`effectiveStat()` skill-check bonuses), defeat-rewind recovery, consumables, merchant `barter-swap`, multi-stage quests, 1/4/8-direction turnaround standees & 1–8 frame `prop-strip` 3D props (`import-sprite`), and `-18 LUFS` offline-baked Kokoro voices (`bake-voices` via optional peer `@mcptoolshop/voice-soundboard-core`). Browser-pure `CharterRpgSession` (`@ai-rpg-engine/*@4.1.0` + `@mcptoolshop/roll@2.1.7`) loads lazily (`123.20 KiB` gz9, `0 B` on pure walkthroughs) with WCAG 2.1 AA Encounter HUD + Combat Log, `Bag (I)` loadout, `Quests (J)`, `Prop Choice`, `Dialogue`, `Saves`, Disposition Pill, WebAudio stingers/ducking, and 4-tier sandboxed saves (`IndexedDB` -> `localStorage` -> `.cwsave.json` -> `CW1.` codes, zero storage touches on walkthrough/`ephemeral` worlds).
- **Local & Colab Apache-2.0 Room & Town Baking (`--max-splats`, `pycolmap` BA, `--batch` & `--colab`):** Run CLI-only `charter-worlds doctor --bake [--colab]`, `charter-worlds inspect colmap <dir>`, and `charter-worlds bake` (single-room or `--batch <room=dir>`) locally or via `@mcptoolshop/colab-compute` (`T4` / `2x T4` sharding) with `facebook/map-anything-apache`, optional BSD-3 `pycolmap` global bundle adjustment (`1.74–2.56 cm` 360° ATE), `OPPOSITE_VIEW_COLLAPSE` gating, and 3-step splat capping (`Brush v0.3.0`).
- **256 MiB Streaming `.ply` Compaction & Capture-Aware `WalkGrid`:** Progressive-slab streaming ingest strips `f_rest_*` on the fly into canonical RUB `.spz` v3 (`~14x` smaller). Import COLMAP `images.{bin,txt}` or `capture.json` poses to derive `captureEnvelope` bounds, oriented front-hemisphere frustum-fan `WalkGrid` collision with a `0.55 m` spawn clearance disc, Studio soft yaw cone lock, and frozen `cw_schema_version: "1.0"` binary glTF 2.0 `room.collision.glb` (`CW_Floor_Nav`, `CW_Wall_Collider`, `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, `CW_Hotspot_*`, `CW_Occupant_*`).
- **HiDPI `26.39 KiB` Standalone Web Player & Live Dual-360° Living Showcase:** `ResizeObserver`-driven HiDPI WebGL2 Player (`27,026 B` gz9 `<= 27.5 KiB` core; lazy `foley-synth`, `town-map`, `player-help`, `gamepad-input`, `standee-pass`, and `rpg-engine` chunks; `preserveDrawingBuffer: false`) exports to GitHub Pages or an itch.io `.zip` (write-only PKZIP) with `WalkGrid` wall + solid-NPC/prop containment, opaque sandboxed iframe compatibility, mobile `44x44` px touch pad, Standard Gamepad support, `?` Controls Help overlay, room depth fog, XSS-safe Lore & RPG Drawers, `Clues X/Y` counter, fog-of-war SVG Town Map (`M`) with visited-room Fast-Travel, opt-in FPS Pointer-Lock (`L`), quality presets, allowlisted `#room=<id>` deep-links, acoustic room Foley with WebAudio voice ducking & RPG stingers, zero web storage on walkthrough/`ephemeral` worlds, and 2D anchor fallback.
- **Frozen `cw_schema_version: "1.0"` Multi-Engine Packs (`Web · Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3`):** Run `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` to emit SH0-honest normalized splats (`.spz` v3, COLMAP `.ply`, or ratified `KHR_gaussian_splatting` `.splat.glb` verified natively in **Blender 5.3.0**), co-registered `room.collision.glb` (`CW_Occupant_*` with additive combat/faction extras, multi-state `CW_Hotspot_*` `propMachine` & `prop-strip`, `cw_schema_version: "1.0"`), `world.cw.json` (additive `propStates[]`, `questsSummary[]`, `equipmentSummary`, `voiceStems[]`), declared `sprites/*` & `voices/*`, optional `rpg/content-pack.json`, and zero-plugin-dependency runtime triggers (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs`, and UE5 `import_charter_world.py`).
- **5-Pass Polynomial Town Audit (`charter-worlds audit`), SPDX Gates & Verifiable Supply Chain:** Statically verify room/flag/item-lattice/quest/Tarjan-SCC-prop/RNG/combat/WalkGrid-NPC reachability in Studio, `charter-worlds audit`, and `bundle inspect`, enforce `--commercial-only` / `--strip-nc` SPDX license gates across bundles, Web Players, sprites, voices, and engine packs, backed by `13` strictly permissive runtime deps (`0` React, optional `@google/genai` and `@mcptoolshop/voice-soundboard-core` peers), an offline lockfile-pinned `45`-component CycloneDX SBOM (`scripts/generate-prod-sbom.mjs`), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), `@dogfood-lab/atlas@1.29.0` boundary checks, and SHA-pinned `dependency-review.yml`.

---

## Quick Start (`$0.00` Local Studio, Baking, Player & Engine Export)

Requires **Node.js `>= 22.0.0`** (tested on Linux, macOS, and Windows).

```bash
# Scaffold The Chapel Threshold Living RPG Showcase ($0, 7 MIT WebP standees & 2-frame props, combat + parley)
npx charter-worlds@next init ./my-world --demo --living

# Or scaffold a curated multi-genre 3-room starter town (gothic | frontier | scifi | noir)
npx charter-worlds@next init ./frontier-town --genre frontier --town --name "Redrock Crossing" --pretty

# Audit reachability, quests, combat & commercial-safe SPDX provenance headlessly
npx charter-worlds@next audit ./my-world --commercial-only

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds@next play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds@next --data-dir ./my-world

# Optional: import 1/4/8-direction turnaround standees or prop-strip sheets from CLI
charter-worlds import-sprite ./my-world --room chapel-nave --occupant oathbound-sentinel --frames-dir ./sentinel-8dir --license MIT

# Optional: check local Apache-2.0 baking toolchain (or Google Colab T4 / 2x T4 sharded baking)
charter-worlds doctor --bake
charter-worlds doctor --bake --colab --json
charter-worlds inspect colmap ./my-scan/sparse/0 --json
charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset balanced-10k --max-splats 150000
charter-worlds bake --batch cloister-courtyard=./courtyard-frames --batch chapel-nave=./nave-frames --data-dir ./my-world --colab --colab-gpu T4 --colab-cap 5.0 --dry-run

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only

# Export playable co-registered game engine packs (Godot 4, Unity 6, UE5, or glTF / Blender 5.3)
charter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only
charter-worlds export engine ./my-world --target unity --zip ./unity-pack.zip --commercial-only
charter-worlds export engine ./my-world --target ue5 --out ./ue5-pack --commercial-only
charter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only
```

### Full CLI Surface

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--living] [--town] [--genre <gothic|frontier|scifi|noir>] [--name <title>] [--force] [--pretty] [--json]
  charter-worlds audit <project-id | init-dir> [--data-dir <dir>] [--commercial-only] [--strict] [--json]
  charter-worlds import-sprite <project-id | init-dir> [--data-dir <dir>] (--room <id> (--occupant <id> | --hotspot <id> [--state <id>]) (--sheet <file> | --frames-dir <dir>) | --manifest <batch.json>) [--kind <kind>] [--frame-count <1..8>] [--license <SPDX>] [--attribution <text>] [--generator <id>] [--dry-run] [--json]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>] [--log-level <level>] [--debug]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--colab] [--colab-gpu <T4|auto|L4,T4>] [--colab-shape <standard|high-mem>] [--json]
  charter-worlds bake <framesDir|video> --room <id> [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--max-splats <n>] [--colab] [--colab-gpu <chain>] [--colab-cap <cu>] [--colab-workers <n>] [--dry-run] [--force-collapse] [--json]
  charter-worlds bake --batch <room=dir> [--batch <room=dir>...] [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--max-splats <n>] [--colab] [--colab-gpu <chain>] [--colab-cap <cu>] [--colab-workers <n>] [--dry-run] [--force-collapse] [--json]
  charter-worlds bake-voices <project-id | init-dir> [--data-dir <dir>] [--backend python|http|synthetic] [--url <http://127.0.0.1:...>] [--voice <id>] [--speed <0.5..2.0>] [--voice-license <SPDX>] [--format auto|mp3|wav] [--force] [--dry-run] [--json]
  charter-worlds export player <project-id | init-dir> [--out <dir>] [--zip <itch.zip>] [--commercial-only] [--strip-nc]
  charter-worlds export engine <project-id | init-dir> --target <godot|unity|ue5|gltf> [--out <dir>] [--zip <pack.zip>] [--commercial-only] [--strip-nc]
  charter-worlds bundle export <project-id> --out <file.cwbundle.tgz> [--commercial-only] [--strip-nc]
  charter-worlds bundle import <file.cwbundle.tgz> [--project-id <id>] [--overwrite]
  charter-worlds bundle inspect <file.cwbundle.tgz> [--json]

Options:
  --port <n>               TCP port (default: 4310 Studio / 4315 play, or $CHARTER_STUDIO_PORT)
  --host <addr>            Bind address (default: 127.0.0.1 or $CHARTER_STUDIO_HOST)
  --allow-non-loopback     Explicitly permit binding outside 127.0.0.1/localhost/::1
  --data-dir <dir>         Directory for worlds and spend ledger (default: ./data or $CHARTER_DATA_DIR)
  --log-level <level>      Log verbosity: silent|normal|verbose|debug (default: normal)
  --debug                  Include redacted stack traces on fatal errors
  --json                   Emit machine-readable JSON output
  -V, --version            Show version and exit
  -h, --help               Show this help message and exit
```

### Build, Verify & Audit from Source

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/generate-prod-sbom.mjs > /dev/null
node scripts/verify-reproducible-build.mjs
```

---

## Optional Open-Source GPU Worker (`ws://127.0.0.1:8090`)

For local RTX 5090 / CUDA GPUs or Colab SSH tunnels (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Use the topbar **Worker Probe** (`GET /api/worker/probe`) inside Studio to inspect `worker.hello` capabilities without disturbing active GPU state.

---

## Security, Threat Model & Trust Matrix

- **Data touched vs. not touched:** Stores user-authored world JSON, JPEG anchors, uploaded `.spz` (`96 MiB` cap) and streamed `.ply` room splats (`256 MiB` progressive-slab binary-LE cap, `32 MiB` ASCII cap, `16 KiB` header scan bound, single-flight mutex, `30 s` stream timeout), COLMAP pose files (`16 MiB` cap), `.cwbundle.tgz` archives (`256 MiB` gzip-bomb cap, regular-file-only tar guard, SHA-256 verification), static Web Player and multi-engine exports (write-only PKZIP, zero ZIP parser surface), and local spend/session ledgers strictly inside `--data-dir` or explicit export paths. Collects **zero telemetry**.
- **Runtime-sandbox containment & CLI-only baker isolation:** Binds strictly to `127.0.0.1` unless `--allow-non-loopback` is supplied (`PERM_NON_LOOPBACK_HOST`, exit `1`). `bake-runner.ts`, `colab-bake.ts`, `sprite-importer.ts`, and `voice-baker.ts` are imported exclusively by `src/server/cli.ts` (zero transitive import from `studio-server.ts`), reject leading `-` flags and symlinks, enforce `realpathSync` + executable basename allowlists, run with `shell: false`, set `PYTHONNOUSERSITE=1`, and strip all ambient tokens from child environments. Studio enforces `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), enum-allowlisted read-only RAM streaming on `/export/engine.zip`, secret-free `GET /api/health`, allowlisted sidecar env + `__proto__` blocking + LSP frame caps, timing-safe SHA-256 CSRF + strict CSP (`z.config({ jitless: true })`), and Zod-bounded `WalkGrid` RLE payloads. The `play` server serves `dist/player/` from a startup-preloaded allowlist and declared project anchors only (`0` CodeQL alerts, `405` on mutations).
- **Network egress, supply-chain hygiene & spend caps:** Outbound calls are disabled by default; opt-in `genie-4` cloud bursts require `GEMINI_API_KEY`, the optional `@google/genai` peer, and persistent `SpendGuard` limits. Credential rotation (`OSPS-BR-07.02`) and SCA/license governance (`OSPS-VM-05`) are documented in [SECURITY.md](SECURITY.md) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

| Trust & Verification Control | v1.0.0-rc.2 Status | Verification |
|---|---|---|
| OpenSSF Best Practices & OSPS Baseline | #17933: Passing 100% · Silver 98% | OSPS Baseline L1 100% & L2 100%; Scorecard pinned-deps, fuzzing, vulnerabilities, SAST, CI-tests, packaging, and consecutive Immutable Releases |
| Static analysis & boundary map | 0 CodeQL alerts · 13 Atlas parts | Zero open CodeQL alerts across server, client, player, codecs, RPG runtime, bakers, and exporters; @dogfood-lab/atlas 1.29.0 check (0 unassigned) |
| Automated unit, math & runtime tests | Passing (429/429 + 26 py) | 65 Vitest suites (zero jsdom) + 26 Python CPU bench tests covering Living Showcase routes, combat/cognition/equipment/memory, v0.9.0–v0.12.0 compat fixtures, audit/import-sprite CLI, frozen schema 1.0 exports, and sandbox controls |
| Property-based fuzzing & soak | Passing (13 suites + 7d soak) | Direct fast-check suites + daily soak.yml (1,000-payload adversarial parser DoS & 500-session memory-leak soak < 32 MiB) across Living Worlds, codecs, WalkGrid RLE, reachability, tar, zip, paths, and sidecar RPC |
| Unified V8 code coverage gate | >= 90% / 80% | Hard CI gate (91.41% statements, 80.82% branches, 92.96% functions, 92.68% lines) across shared, server, adapters, and browser/player runtime modules |
| 3-browser WebGL2 & WCAG 2.1 AA CI | 0 violations (80 audits) | Playwright WebGL2 + axe-core across Chromium & Firefox (ubuntu-24.04) and WebKit (macos-15); 4-runtime stateHash + opaque sandboxed iframe CW1. reload; 26.39 KiB core player gz9; native Blender 5.3.0 import verified |
| Permissive runtime & offline CycloneDX SBOM | 13 permissive deps · 45 SBOM nodes | Pure MIT/Apache-2.0 runtime (0 React, 0 @google/genai, 0 voice-soundboard-core); lockfile-pinned scripts/generate-prod-sbom.mjs, THIRD_PARTY_NOTICES.md, SHA-pinned dependency-review.yml |
| Reproducible build & Attestations | REPRODUCIBLE_BUILD_OK | Cross-platform build parity across client, player, server, and npm pack; Node 24 OIDC, Sigstore provenance, SHA256SUMS, and GitHub Immutable Releases |
| Multi-org OpenSSF Gold items | Open milestone | Single maintainer organization (bus factor 1); multi-maintainer path documented in GOVERNANCE.md |

Verify any release independently:

```bash
npm audit signatures
gh attestation verify charter-worlds-1.0.0-rc.2.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/charter-worlds/charter-worlds/security/advisories/new) or see [SECURITY.md](SECURITY.md).

---

## Documentation

- **[Live Dual-360° 3DGS Demo](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Landing Page](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight Handbook](https://charter-worlds.github.io/charter-worlds/handbook/)** — Getting Started, Studio & Play Mode, Local Apache-2.0 Room Baking, Multi-Engine Export Guide (Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3), CLI/Protocol Reference, Architecture, and Security & Trust Matrix
- **[Governance](GOVERNANCE.md)** · **[Roadmap](ROADMAP.md)** · **[Third-Party Notices](THIRD_PARTY_NOTICES.md)** · **[Contributing Guide](CONTRIBUTING.md)** · **[Code of Conduct](CODE_OF_CONDUCT.md)** · **[Changelog](CHANGELOG.md)**

---

## License

MIT — see [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
