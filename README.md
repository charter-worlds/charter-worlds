<p align="center">
  <a href="README.md">English</a> | <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural &amp; 3DGS room studio — import any <code>.spz</code>/<code>.ply</code> scan, align and connect rooms with walkable 3D doorway portals, publish a <code>19 KB</code> standalone Web Player for GitHub Pages or itch.io, and run open-source world models or <code>@ai-rpg-engine/sidecar</code> Play Mode.</strong>
</p>

<p align="center">
  <a href="https://github.com/charter-worlds/charter-worlds/actions/workflows/ci.yml"><img src="https://github.com/charter-worlds/charter-worlds/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/charter-worlds/charter-worlds/actions/workflows/codeql.yml"><img src="https://github.com/charter-worlds/charter-worlds/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
  <a href="https://api.scorecard.dev/projects/github.com/charter-worlds/charter-worlds"><img src="https://api.scorecard.dev/projects/github.com/charter-worlds/charter-worlds/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://www.bestpractices.dev/projects/17933"><img src="https://www.bestpractices.dev/projects/17933/badge" alt="OpenSSF Best Practices"></a>
  <a href="https://www.npmjs.com/package/charter-worlds"><img src="https://img.shields.io/npm/v/charter-worlds" alt="npm version"></a>
  <a href="https://charter-worlds.github.io/charter-worlds/handbook/"><img src="https://img.shields.io/badge/docs-handbook-amber.svg" alt="Handbook"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
</p>

Import any real-world 3D Gaussian Splatting scan (`.spz` / `.ply`), level and scale it non-destructively at 60 FPS in a `$0.00` local-first WCAG 2.1 AA studio (`127.0.0.1:4310`), place walkable 3D doorway portals between rooms, publish a zero-React `19 KB` standalone Web Player (locally via `charter-worlds play`, static GitHub Pages subpaths, or a 1-click itch.io `.zip`), package SHA-256 verified `.cwbundle.tgz` town archives, or drive live open-weight world models and `@ai-rpg-engine/sidecar` Play Mode.

---

## Key Capabilities

- **Universal 3DGS Scan Normalization (`SplatTransform` + `FLAG_ANTIALIASED`):** Non-destructive `opengl-y-up` (`.SPZ` / Scaniverse / World Labs), `opencv-y-down` (`.PLY` / COLMAP / PostShot / Brush / Polycam), and `z-up` (Blender / Nerfstudio) coordinate presets with live 60 FPS pitch/yaw/roll/scale/offset sliders, Niantic SPZ `FLAG_ANTIALIASED` Mip-Splatting alpha compensation, rigid `ΔM` co-transform keeping placed doorways locked to geometry, and floater-resistant `[Auto-Center & Floor]`.
- **In-World 3D Doorway Portals & Multi-Room 60–120 FPS WebGL2:** Off-main-thread module Web Worker (`splat-decode.worker.ts`) with unified `O(N)` `256`-bin opacity decimation (`4.05M` Gaussians → `262,144` splats), 3-room / `<= 36 MiB` CPU LRU cache, 1-neighbor prefetch, directional `entryPoses[fromRoomId]`, and per-room `portalAnchors[exitId]` projected via zero-React `PortalOverlayController` with `PortalTriggerGuard` spatial hysteresis and smooth threshold transitions.
- **Zero-React Standalone Web Player (`play`, `export player`, itch.io `.zip`):** Export any town into a `19 KB` gzipped static web folder (`base: './'`) or root-`index.html` itch.io `.zip` (write-only zero-dependency PKZIP) with an iframe-focusing `[ Enter ]` boot plaque, touch drag-look/walk, WebAudio Foley, and a 2D Anchor Vignette fallback for unbaked rooms — or play any `.cwbundle.tgz` / local town immediately via `charter-worlds play`.
- **Portable `.cwbundle.tgz` Town Bundles & SPDX License Provenance:** Deterministic POSIX `ustar` archives inspectable with `tar -tzf` or `charter-worlds bundle inspect`, per-file SHA-256 verification, Studio **Town Audit** drawer, honest `NC — Non-Commercial` / `Commercial OK` badges, and `--commercial-only` / `--strip-nc` enforcement across both bundles and Web Player exports.
- **Open-Source World Models, 4-Tier Hybrid Anchors & `@ai-rpg-engine/sidecar` Play Mode:** Stream Apache-2.0 `Zing-0.5` or `Iris-5B` over loopback `ws://127.0.0.1:8090` (or rehearse with `$0/s` Offline Stub and opt-in `SpendGuard`-capped `genie-4`), pin `<= 44 KB` 16:9 JPEG anchors, import `.wfproject.json` non-destructively, and play deterministic `@ai-rpg-engine/sidecar` RPG sessions with canonical `sha256:` content packs.

---

## Quick Start (`$0.00` Local Studio & Player)

Requires **Node.js `>= 22.0.0`** (tested on Linux, macOS, and Windows).

```bash
# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-worlds

# Play a town or .cwbundle.tgz in zero-chrome read-only Player Mode
charter-worlds play chapel-threshold --data-dir ./my-worlds
charter-worlds play ./chapel-threshold.cwbundle.tgz

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player chapel-threshold --out ./dist-player --zip ./chapel-itch.zip --commercial-only --strip-nc

# Inspect a .cwbundle.tgz manifest, SHA-256 digests, and asset licenses
charter-worlds bundle inspect ./chapel-threshold.cwbundle.tgz
```

### Full CLI Surface

```text
Usage:
  charter-worlds [options]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds export player <project-id> [--out <dir>] [--zip <itch.zip>] [--commercial-only] [--strip-nc]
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

| Trust & Verification Control | `v0.4.0` Status | Verification |
|---|---|---|
| **OpenSSF Scorecard & Best Practices** | **`8.1 / 10`** · **`189%`** | Grade B Scorecard (`Fuzzing`/`Pinned-Deps`/`Vulns`/`SAST`/`CI-Tests`/`Packaging`: `10/10`); `#17933` `100%` Passing / `89%` Silver / `74%` Gold |
| **Runtime-sandbox & leak tests** | Passing (`118/118`) | `test/security-and-leaks.test.ts`, `test/tar-bundle.test.ts`, `test/player-export-and-zip.test.ts` (real `tar` + Python `zipfile`) |
| **Property-based fuzzing** | Passing (`6` suites) | Direct `fast-check` suites (`test/fuzz/*.fuzz.test.ts` + weekly `fuzz.yml`) |
| **V8 code coverage gate** | `>= 90% / 80%` | Hard CI gate (`93.5%` stmts / `82.3%` branches) over `src/{shared,server,adapters}/**/*.ts` |
| **Real browser CSP & WCAG 2.1 AA** | `0` violations (`14` audits) | Headless Chromium + `@axe-core/playwright` across Studio, 3D portals, AND non-root subpath `/demo-town/index.html` static Player |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` across `dist/client`, `dist/player`, `dist/server`, and `npm pack` |
| **Dependencies, SAST & Attestations** | `0` CVEs + Sigstore | `npm audit` (root + `site/`), ESLint + SPDX, CodeQL, Node 24 OIDC + CycloneDX SBOM + `actions/attest-build-provenance` + atomic Immutable Release flow |
| **Multi-org OpenSSF Gold items** | Open milestone | Single maintainer org (`bus factor = 1`); multi-maintainer path disclosed openly in [GOVERNANCE.md](GOVERNANCE.md) |

Verify any release independently:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.4.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/charter-worlds/charter-worlds/security/advisories/new) or see [SECURITY.md](SECURITY.md).

---

## Documentation

- **[Landing Page](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight Handbook](https://charter-worlds.github.io/charter-worlds/handbook/)** — Getting Started, Studio & Play Mode, CLI/Protocol Reference, Architecture, and Security & Trust Matrix
- **[Governance](GOVERNANCE.md)** · **[Roadmap](ROADMAP.md)** · **[Contributing Guide](CONTRIBUTING.md)** · **[Code of Conduct](CODE_OF_CONDUCT.md)** · **[Changelog](CHANGELOG.md)**

---

## License

MIT — see [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
