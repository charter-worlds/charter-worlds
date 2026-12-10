<p align="center">
  <a href="README.md">English</a> | <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural &amp; 3DGS room studio — import any <code>.spz</code>/<code>.ply</code> scan, place walkable 3D doorways &amp; inspectable hotspots with soft-lock auditing, publish a <code>23.8 kB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Try Live Demo →</a>), and run open-source world models or <code>@ai-rpg-engine/sidecar</code> Play Mode.</strong>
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

Import any real-world 3D Gaussian Splatting scan (`.spz` / `.ply`), level and scale it non-destructively at 60 FPS in a `$0.00` local-first WCAG 2.1 AA studio (`127.0.0.1:4310`), connect rooms with walkable 3D doorway portals and inspectable 3D hotspots/flags checked by a monotone fixpoint **Town Audit**, publish a zero-React `23.8 kB` gzipped standalone Web Player (with SVG Town Map, opt-in FPS Pointer-Lock, quality presets, `#room=` deep-links, and acoustic room Foley), or try the **[Live 3-Room Interactive Demo](https://charter-worlds.github.io/charter-worlds/demo/)** straight in your browser.

---

## Key Capabilities

- **Universal 3DGS Scan Normalization (`SplatTransform` + `FLAG_ANTIALIASED`):** Non-destructive `opengl-y-up` (`.SPZ` / Scaniverse / World Labs), `opencv-y-down` (`.PLY` / COLMAP / PostShot / Brush / Polycam), and `z-up` (Blender / Nerfstudio) coordinate presets with live 60 FPS pitch/yaw/roll/scale/offset sliders, Niantic SPZ `FLAG_ANTIALIASED` Mip-Splatting alpha compensation, rigid `ΔM` co-transform keeping placed doorways locked to geometry, and floater-resistant `[Auto-Center & Floor]`.
- **3D Doorway Portals, Interactive Hotspots & Fixpoint Town Audit:** Place per-room `portalAnchors[exitId]` and `hotspotAnchors[interactableId]` over 60–120 FPS WebGL2 splats (`PortalOverlayController` + `PortalTriggerGuard` hysteresis with locked-door `1.20 m` deadband and reticle tie-breaking), wire lightweight boolean discovery flags (`setsFlag` / `requiresFlag` / `lockedMessage`), and catch unreachable rooms, missing flag producers, or circular soft-locks statically via joint monotone fixpoint auditing (`src/shared/town-audit.ts`, Studio **Town Audit**, and `bundle inspect`).
- **Immersive `23.8 kB` Zero-React Standalone Web Player (`init --demo`, `play`, `export player`):** Export any town into a `23.8 kB` gzipped static folder (`base: './'`) or root-`index.html` itch.io `.zip` (write-only PKZIP) with XSS-safe `textContent`-only Lore Cards, `Clues X/Y` discovery counter, fog-of-war SVG Town Map (`M`), opt-in `[FPS Look (L)]` pointer-lock + center reticle `[E]`, `64k`/`262k`/`524k` Quality presets, allowlisted `#room=<id>` deep-links, room acoustic Foley profiles, in-memory `[Reset]` (zero web storage), and 2D anchor fallback — or scaffold the 3-room MIT demo immediately with `charter-worlds init ./my-world --demo`.
- **Portable `.cwbundle.tgz` Town Bundles & SPDX License Provenance:** Deterministic POSIX `ustar` archives inspectable with `tar -tzf` or `charter-worlds bundle inspect`, per-file SHA-256 verification, Studio **Town Audit** drawer, honest `NC — Non-Commercial` / `Commercial OK` badges, and `--commercial-only` / `--strip-nc` enforcement across both bundles and Web Player exports.
- **Open-Source World Models, 4-Tier Hybrid Anchors & `@ai-rpg-engine/sidecar` Play Mode:** Stream Apache-2.0 `Zing-0.5` or `Iris-5B` over loopback `ws://127.0.0.1:8090` (or rehearse with `$0/s` Offline Stub and opt-in `SpendGuard`-capped `genie-4`), pin `<= 44 KB` 16:9 JPEG anchors, import `.wfproject.json` non-destructively, and play deterministic `@ai-rpg-engine/sidecar` RPG sessions with canonical `sha256:` content packs.

---

## Quick Start (`$0.00` Local Studio & Player)

Requires **Node.js `>= 22.0.0`** (tested on Linux, macOS, and Windows).

```bash
# Scaffold the 3-room MIT interactive demo locally ($0, zero external downloads)
npx charter-worlds init ./my-world --demo

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only --strip-nc

# Inspect a .cwbundle.tgz manifest, reachability audit, and asset licenses
charter-worlds bundle inspect ./chapel-threshold.cwbundle.tgz
```

### Full CLI Surface

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--force]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds export player <project-id | init-dir> [--out <dir>] [--zip <itch.zip>] [--commercial-only] [--strip-nc]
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

- **Data touched vs. not touched:** Stores user-authored world JSON, JPEG anchors, uploaded `.spz`/`.ply` room splats (`96 MiB` / `10M` Gaussian cap), `.cwbundle.tgz` archives (`256 MiB` gzip-bomb cap, regular-file-only tar guard, SHA-256 verification), static Web Player exports (write-only PKZIP, zero ZIP parser surface), and local spend/session ledgers strictly inside `--data-dir` / explicit export targets. Collects **zero telemetry**.
- **Runtime-sandbox containment:** Binds strictly to `127.0.0.1` unless `--allow-non-loopback` is supplied (`PERM_NON_LOOPBACK_HOST`, exit `1`). Studio uses `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), allowlisted `buildSafeSubprocessEnv()` + `__proto__` blocking + `8 KiB`/`16 MiB` LSP caps, and timing-safe SHA-256 CSRF + strict CSP (`z.config({ jitless: true })`). The `play` server serves `dist/player/` from a startup-preloaded allowlist `Map` and declared project anchors only (`0` CodeQL alerts, `405` on mutations).
- **Network egress & spend caps:** Outbound calls are disabled by default; opt-in `genie-4` cloud bursts require `GEMINI_API_KEY` and persistent `SpendGuard` limits.

| Trust & Verification Control | `v0.5.0` Status | Verification |
|---|---|---|
| **OpenSSF Scorecard & Best Practices** | **`8.2 / 10`** · **`191%`** | Grade B Scorecard (`Signed-Releases: 9`, `Fuzzing`/`Pinned-Deps`/`Vulns`/`SAST`/`CI-Tests`/`Packaging`: `10/10`); `#17933` `100%` Passing / **`91%` Silver** |
| **Static analysis (CodeQL)** | **`0` open alerts** | `js/polynomial-redos` (`slugifyId`) & `js/stack-trace-exposure` (`studio-server.ts`) remediated; `init` strictly CLI-only |
| **Runtime-sandbox & reachability tests** | Passing (`143/143`) | `test/security-and-leaks.test.ts`, `test/town-audit.test.ts`, `test/player-immersion.test.ts`, `test/demo-init.test.ts` |
| **Property-based fuzzing** | Passing (`7` suites) | Direct `fast-check` suites (`test/fuzz/*.fuzz.test.ts`, `parseSafeRoomHash` fuzzing + weekly `fuzz.yml`) |
| **V8 code coverage gate** | `>= 90% / 80%` | Hard CI gate (`94.3%` stmts / `83.7%` branches) over `src/{shared,server,adapters}/**/*.ts` |
| **Real browser CSP & WCAG 2.1 AA** | `0` violations (`18` audits) | Headless Chromium + `@axe-core/playwright` across Studio, 3D portals, subpath Player, AND full 3-room `/charter-worlds/demo/` walkthrough |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` across `dist/client`, `dist/player`, `dist/server`, and `npm pack` |
| **Dependencies, SAST & Attestations** | `0` CVEs + Immutable | `npm audit` (root + `site/`), ESLint + SPDX, Node 24 OIDC + CycloneDX SBOM + Sigstore + GitHub Immutable Releases |
| **Multi-org OpenSSF Gold items** | Open milestone | Single maintainer org (`bus factor = 1`); multi-maintainer path disclosed openly in [GOVERNANCE.md](GOVERNANCE.md) |

Verify any release independently:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.5.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/charter-worlds/charter-worlds/security/advisories/new) or see [SECURITY.md](SECURITY.md).

---

## Documentation

- **[Live Interactive 3DGS Demo](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Landing Page](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight Handbook](https://charter-worlds.github.io/charter-worlds/handbook/)** — Getting Started, Studio & Play Mode, CLI/Protocol Reference, Architecture, and Security & Trust Matrix
- **[Governance](GOVERNANCE.md)** · **[Roadmap](ROADMAP.md)** · **[Contributing Guide](CONTRIBUTING.md)** · **[Code of Conduct](CODE_OF_CONDUCT.md)** · **[Changelog](CHANGELOG.md)**

---

## License

MIT — see [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
