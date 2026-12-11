<p align="center">
  <a href="README.md">English</a> | <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable 3DGS &amp; neural room studio — bake Apache-2.0 rooms locally in under 60 s, stream-compact <code>.ply</code> scans up to 256 MiB (14x smaller <code>.spz</code> v3), extract capture-aware 10 cm collision, publish a <code>27 kB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Try Live Demo →</a>), and export playable packs for Godot 4, Unity 6, Unreal Engine 5, and glTF.</strong>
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

Bake commercial-safe Apache-2.0 3D Gaussian Splatting rooms locally from handheld video or photos (`facebook/map-anything-apache` + `Brush v0.3.0`), or import any real-world `.spz` / `.ply` scan up to `256 MiB` with automatic `14x` SH0 `.spz` v3 streaming compaction. Level and grade rooms at 60 FPS in a `$0.00` local-first WCAG 2.1 AA studio (`127.0.0.1:4310`), import COLMAP poses for capture-aware 10 cm walkable collision (`WalkGrid` + binary glTF 2.0 `room.collision.glb`), connect rooms with 3D doorway portals and inspectable hotspots checked by a fixpoint **Town Audit**, publish a zero-React `27.0 kB` standalone Web Player with mobile touch, or export playable trigger-wired packs for **Godot 4, Unity 6, Unreal Engine 5, and glTF 2.0 (`KHR_gaussian_splatting`)**. Try the **[Live 3-Room Interactive Demo](https://charter-worlds.github.io/charter-worlds/demo/)** straight in your browser.

---

## Key Capabilities

- **Local Apache-2.0 Room Baking & COLMAP Pose-Health Gate:** Run CLI-only `charter-worlds doctor --bake`, `charter-worlds inspect colmap <dir>`, and `charter-worlds bake <framesDir|clip.mp4> --room <id>` to reconstruct commercial-safe SH0 rooms in under 60 seconds with `facebook/map-anything-apache` + `Brush v0.3.0`, automatic `OPPOSITE_VIEW_COLLAPSE` gating, and zero Studio HTTP subprocess surface.
- **256 MiB Streaming `.ply` Compaction & Capture-Aware `WalkGrid`:** Progressive-slab streaming ingest strips `f_rest_*` on the fly into canonical RUB `.spz` v3 (`~14x` smaller). Import COLMAP `images.{bin,txt}` or `capture.json` poses to derive `captureEnvelope` bounds, oriented front-hemisphere frustum-fan `WalkGrid` collision with a `0.55 m` spawn clearance disc, Studio soft yaw cone lock, and deterministic binary glTF 2.0 `room.collision.glb` (`CW_Floor_Nav`, `CW_Wall_Collider`, `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, `CW_Hotspot_*`).
- **Playable Multi-Engine Runtime Glue (`Web · Godot 4 · Unity 6 · UE5 · glTF`):** Run `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` (or export straight from Studio) to emit SH0-honest normalized splats (`.spz` v3, COLMAP `.ply`, or ratified `KHR_gaussian_splatting` `.splat.glb`), co-registered `room.collision.glb`, `world.cw.json`, and compile-safe runtime trigger glue with zero third-party plugin imports (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs`, and UE5 `import_charter_world.py` spawning `PlayerStart` + tagged `TriggerBox` actors). Collision meshes and runtime trigger glue require zero third-party engine plugins; rendering exported 3DGS splats inside Godot, Unity, or UE5 uses your chosen engine-side Gaussian Splat renderer plugin (or `--target gltf` for standard `KHR_gaussian_splatting` `.splat.glb` viewers).
- **Shader Depth Fog, Grading, AABB Crop & Scan Normalization:** Non-destructive `opengl-y-up`, `opencv-y-down`, and `z-up` coordinate presets, Niantic SPZ `FLAG_ANTIALIASED` Mip-Splatting alpha compensation, premultiplied-alpha-safe exposure, RGB tint, exponential depth fog, world-space AABB floater crop boxes, rigid portal/hotspot/`captureEnvelope` co-transforms, and `[Auto-Center & Floor]`.
- **Immersive `27.0 kB` Zero-React Standalone Web Player (`init --demo`, `play`, `export player`):** Export any town to GitHub Pages or an itch.io `.zip` (write-only PKZIP) with `WalkGrid` wall containment, mobile `44x44` px touch pad, room depth fog, XSS-safe Lore Cards, `Clues X/Y` counter, fog-of-war SVG Town Map (`M`), opt-in FPS Pointer-Lock (`L`) + reticle `[E]`, `64k`/`262k`/`524k` quality presets, allowlisted `#room=<id>` deep-links, acoustic room Foley, zero web storage, and 2D anchor fallback.
- **3D Doorways, Hotspots, Fixpoint Town Audit & Portable Bundles:** Wire discovery flags (`setsFlag` / `requiresFlag` / `lockedMessage`), statically catch unreachable rooms or soft-locks via **Town Audit** and `bundle inspect`, enforce `--commercial-only` / `--strip-nc` SPDX license gates across bundles, Web Players, and engine packs, or stream open-source world models (`Zing-0.5` / `Iris-5B`) and `@ai-rpg-engine/sidecar` Play Mode.

---

## Quick Start (`$0.00` Local Studio, Baking, Player & Engine Export)

Requires **Node.js `>= 22.0.0`** (tested on Linux, macOS, and Windows).

```bash
# Scaffold the 3-room MIT interactive demo locally ($0, with WalkGrid & room fog)
npx charter-worlds init ./my-world --demo

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Optional: check local Apache-2.0 baking toolchain and bake a room from video or photos
charter-worlds doctor --bake
charter-worlds inspect colmap ./my-scan/sparse/0 --json
charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset fast-5k

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only

# Export playable co-registered game engine packs (Godot 4, Unity 6, UE5, or glTF)
charter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only
charter-worlds export engine ./my-world --target unity --zip ./unity-pack.zip --commercial-only
charter-worlds export engine ./my-world --target ue5 --out ./ue5-pack --commercial-only
charter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only
```

### Full CLI Surface

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--force]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--json]
  charter-worlds bake <framesDir|video> --room <id> [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--dry-run] [--force-collapse] [--json]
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
- **Runtime-sandbox containment & CLI-only baker isolation:** Binds strictly to `127.0.0.1` unless `--allow-non-loopback` is supplied (`PERM_NON_LOOPBACK_HOST`, exit `1`). `src/server/bake-runner.ts` is imported exclusively by `src/server/cli.ts` (zero transitive import from `studio-server.ts`), rejects leading `-` flags and symlinks, enforces `realpathSync` + executable basename allowlists, runs with `shell: false`, sets `PYTHONNOUSERSITE=1`, and strips all ambient tokens from child environments. Studio enforces `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), enum-allowlisted read-only RAM streaming on `/export/engine.zip`, allowlisted sidecar env + `__proto__` blocking + LSP frame caps, timing-safe SHA-256 CSRF + strict CSP (`z.config({ jitless: true })`), and Zod-bounded `WalkGrid` RLE payloads. The `play` server serves `dist/player/` from a startup-preloaded allowlist and declared project anchors only (`0` CodeQL alerts, `405` on mutations).
- **Network egress & spend caps:** Outbound calls are disabled by default; opt-in `genie-4` cloud bursts require `GEMINI_API_KEY` and persistent `SpendGuard` limits.

| Trust & Verification Control | v0.7.0 Status | Verification |
|---|---|---|
| OpenSSF Scorecard & Best Practices | 8.2 / 10 · 191% | Grade B Scorecard (Signed-Releases 9, Fuzzing, Pinned-Deps, Vulnerabilities, SAST, CI-Tests, Packaging 10/10); Best Practices #17933 at 100% Passing and 91% Silver |
| Static analysis (CodeQL) | 0 open alerts | Zero open alerts across server, client, player, streaming ingestor, COLMAP gate, CLI baker, and engine exporters |
| Automated unit, math & integration tests | Passing (195/195) | 37 Vitest suites covering streaming .ply ingest, captureEnvelope, COLMAP health, CLI baker isolation, WalkGrid, glTF 2.0 writers, 4 engine targets + runtime glue, and sandbox controls |
| Property-based fuzzing | Passing (9 suites) | Direct fast-check suites covering WalkGrid RLE, codecs, transforms, reachability, tar, zip, paths, and sidecar RPC |
| V8 code coverage gate | >= 90% / 80% | Hard CI gate (92.6% statements, 81.5% branches) over shared, server, and adapter code |
| Real browser CSP & WCAG 2.1 AA | 0 violations (23 audits) | Headless Chromium and axe-core across Studio, COLMAP Pose Import, WalkGrid, Atmosphere, Engine Export modal, subpath Player, and live 3-room demo |
| Reproducible build parity | REPRODUCIBLE_BUILD_OK | Cross-platform build verification across client, player, server, and npm pack outputs |
| Dependencies, SAST & Attestations | 0 CVEs + Immutable | Root and site npm audit clean, ESLint + SPDX headers, Node 24 OIDC, CycloneDX SBOM, Sigstore, and GitHub Immutable Releases |
| Multi-org OpenSSF Gold items | Open milestone | Single maintainer organization (bus factor 1); multi-maintainer path documented in GOVERNANCE.md |

Verify any release independently:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.7.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/charter-worlds/charter-worlds/security/advisories/new) or see [SECURITY.md](SECURITY.md).

---

## Documentation

- **[Live Interactive 3DGS Demo](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Landing Page](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight Handbook](https://charter-worlds.github.io/charter-worlds/handbook/)** — Getting Started, Studio & Play Mode, Local Apache-2.0 Room Baking, Multi-Engine Export Guide (Godot 4 · Unity 6 · UE5 · glTF), CLI/Protocol Reference, Architecture, and Security & Trust Matrix
- **[Governance](GOVERNANCE.md)** · **[Roadmap](ROADMAP.md)** · **[Contributing Guide](CONTRIBUTING.md)** · **[Code of Conduct](CODE_OF_CONDUCT.md)** · **[Changelog](CHANGELOG.md)**

---

## License

MIT — see [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
