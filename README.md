<p align="center">
  <a href="README.md">English</a> | <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural room &amp; town authoring studio — multi-room 60–120 FPS WebGL2 baked 3DGS (<code>.spz</code> / <code>.ply</code>), portable license-verified <code>.cwbundle.tgz</code> town bundles, open-source world models first, and an <code>@ai-rpg-engine/sidecar</code> Play Mode bridge.</strong>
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

Design connected rooms, streets, districts, cast members, and causal rules in a `$0.00` local-first WCAG 2.1 AA studio (`127.0.0.1:4310`), pin `<= 44 KB` 16:9 JPEG visual anchors for revisit permanence, walk multi-room baked `.spz`/`.ply` 3D Gaussian Splat spaces at `60–120 FPS` off-main-thread, package license-verified `.cwbundle.tgz` town archives, stream open-weight world models over a unified binary WebSocket stage, and export canonical `sha256:` content packs for `@ai-rpg-engine/sidecar`.

---

## Key Capabilities

- **Multi-Room Baked 3DGS Viewer (`.spz` / `.ply`, `60–120 FPS` WebGL2, `$0/s`):** Zero-dependency browser and Node codec (`charter-worlds/splat-codec`) decoding `.ply` (`binary_little_endian` / `ascii`) and Niantic/Scaniverse `NGSP` `.spz` (`v1`/`v2`/`v3`) with unified `O(N)` `256`-bin opacity histogram decimation (`4.05M` Gaussians → `262,144` splats). Runs decoding inside a module Web Worker (`splat-decode.worker.ts`) with Transferable typed arrays, a 3-room / `<= 36 MiB` CPU LRU cache, `requestIdleCallback` 1-neighbor prefetch, explicit WebGL2 `disposeGpuResources()` + context-loss recovery, and directional `entryPoses[fromRoomId]` + `[Capture Entry Pose]` doorway continuity.
- **Portable `.cwbundle.tgz` Town Bundles & SPDX License Provenance:** Deterministic POSIX `ustar` + `node:zlib` archives (`src/server/tar-bundle.ts`) inspectable with standard `tar -tzf`, carrying per-file SHA-256 digests and SPDX asset provenance (`CC-BY-NC-SA-4.0` vs. `Apache-2.0`/`MIT`) with honest UI badges (`NC — Non-Commercial` / `Commercial OK`) and `--commercial-only` / `--strip-nc` enforcement.
- **Open-Source World Models First (`$0/s`):** Stream Apache-2.0 open-weight models (`seedleap/zing-0.5` at `832×480` with mid-stream text steering, or `acvlab/ABot-World-0-5-5B-Iris` at `1280×704`) over loopback WebSocket (`ws://127.0.0.1:8090`), or rehearse offline with the built-in **Offline Stub** (`$0.00/s`).
- **4-Tier Hybrid Visual Anchors (`<= 44 KB`):** Resolve room entry images deterministically (`variant-directional` > `variant-state` > `entry-directional` > `$0` zero-ghost `architectural` > `canonical`) using server-side `sharp` compression beneath the `44,000`-byte envelope.
- **Unified Binary WS Stage (`/api/stage`) & `@ai-rpg-engine/sidecar` Play Mode:** One wire protocol (`0x01` JPEG frames, `0x02` optional 48 kHz Int16 PCM audio, JSON control plane) shared across **Offline Stub**, **Open-Source Worker**, and **Genie 4 Cloud** (`opt-in`, `SpendGuard` protected), paired with canonical `sha256:` `@ai-rpg-engine/content-schema` `4.5.0` packs and byte-exact LSP stdio JSON-RPC turns.
- **Track B RTX 5090 / Colab Evaluation (`bench/colab/`) & `world-forge` Import:** 5-Gate CV evaluator (`metrics_cv.py`), SM120 FP8 FFN quantization + tiled/chunked `Wan2.2` VAE decode (`zing_optim.py`), low-RAM `Iris-5B` staged loader, local FlashWorld `.spz` benchmarking (`gpu_flashworld.py`), 2-second `vitals_monitor.py` soft-abort guard, and non-destructive `.wfproject.json` import.

---

## Quick Start (`$0.00` Local Studio)

### Run via `npx` or Global CLI

Requires **Node.js `>= 22.0.0`** (tested on Linux, macOS, and Windows).

```bash
npx charter-worlds --data-dir ./my-worlds
```

Or install globally:

```bash
npm install -g charter-worlds
charter-worlds --port 4310 --data-dir ./my-worlds
```

Open **`http://127.0.0.1:4310`** to author `Chapel Threshold` (`chiaroscuro-oil-impasto`) and `Harbor Crossing` (`storybook-gouache`), walk multi-room baked 3DGS spaces, export `.cwbundle.tgz` archives, and enter Play Mode.

### CLI & Bundle Commands

```text
Usage:
  charter-worlds [options]
  charter-worlds bundle export <project-id> --out <file.cwbundle.tgz> [--commercial-only] [--strip-nc]
  charter-worlds bundle import <file.cwbundle.tgz> [--project-id <id>] [--overwrite]

Options:
  --port <n>               TCP port to listen on (default: 4310 or $CHARTER_STUDIO_PORT)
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

- **Data touched vs. not touched:** Stores user-authored world JSON, JPEG anchors, uploaded `.spz`/`.ply` room splats (`96 MiB` / `10M` Gaussian cap), `.cwbundle.tgz` bundles (`256 MiB` gzip-bomb cap, regular-file-only tar typeflag guard, SHA-256 verification), and local spend/session ledgers strictly inside `--data-dir`. Collects **zero telemetry**.
- **Runtime-sandbox containment:** Binds strictly to `127.0.0.1:4310` unless `--allow-non-loopback` is passed (`PERM_NON_LOOPBACK_HOST`, exit `1`), routes disk access through `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), isolates `@ai-rpg-engine/sidecar` via `buildSafeSubprocessEnv()` allowlist + `__proto__` patch blocking + `8 KiB`/`16 MiB` LSP caps, and enforces timing-safe SHA-256 `X-Charter-Token` CSRF, loopback `Origin`, and strict CSP (`z.config({ jitless: true })`, `0` Chromium CSP violations).
- **Network egress & spend caps:** Outbound calls are disabled by default; opt-in `genie-4` cloud bursts require `GEMINI_API_KEY` and persistent `SpendGuard` limits.

| Trust & Verification Control | `v0.3.0` Status | Verification |
|---|---|---|
| **Runtime-sandbox & leak tests** | Passing | `test/security-and-leaks.test.ts` + `test/tar-bundle.test.ts` |
| **Property-based fuzzing** | Passing | Direct `fast-check` suites (`test/fuzz/*.fuzz.test.ts` + weekly `fuzz.yml`) |
| **V8 code coverage gate** | `>= 90% / 80%` | `vitest.config.ts` hard gate on `src/{shared,server,adapters}/**/*.ts` |
| **Real browser CSP & WCAG 2.1 AA** | `0` violations | Headless Chromium + `@axe-core/playwright` (`e2e-browser-smoke` in `ci.yml`) |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` (2 temp dirs from `git archive HEAD`) |
| **Dependencies, SAST & SBOM** | `0` CVEs + Sigstore | `npm audit` (root + `site/`), ESLint + SPDX, CodeQL, Node 24 OIDC + CycloneDX SBOM + `actions/attest-build-provenance` |
| **Multi-org OpenSSF Gold items** | Open milestone | Single maintainer org (`bus factor = 1`); multi-maintainer path disclosed openly in [GOVERNANCE.md](GOVERNANCE.md) |

Verify any release independently:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.3.0.tgz --repo charter-worlds/charter-worlds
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
