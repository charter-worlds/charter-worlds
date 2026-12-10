<p align="center">
  <a href="README.md">English</a> | <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural room &amp; town authoring studio — open-source world models first, 60–120 FPS WebGL2 baked 3DGS (<code>.spz</code> / <code>.ply</code>) rooms, a swappable cloud option, and an <code>@ai-rpg-engine/sidecar</code> Play Mode bridge.</strong>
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

Design connected rooms, streets, districts, cast members, and causal rules in a `$0.00` local-first studio (`127.0.0.1:4310`), pin `<= 44 KB` 16:9 JPEG visual anchors for revisit permanence, walk baked `.spz`/`.ply` 3D Gaussian Splat rooms locally at `60–120 FPS` or stream live world models over a unified binary WebSocket stage, and export canonical `sha256:` content packs for `@ai-rpg-engine/sidecar`.

---

## Key Capabilities

- **Baked 3DGS Room Viewer (`.spz` / `.ply`, `60–120 FPS` WebGL2, `$0/s`):** Zero-dependency browser and Node codec (`charter-worlds/splat-codec`) decoding standard 3DGS `.ply` (`binary_little_endian` / `ascii`) and gzip-compressed Niantic/Scaniverse `NGSP` `.spz` (`v1`/`v2`/`v3`, including v3 smallest-three quaternion unpacking). Uses `O(N)` `256`-bin opacity histogram decimation to load `4.05M`-Gaussian FlashWorld `.spz` clouds (`63–64 MiB`) into `262,144` sorted splats in `~1.3 s` for `#version 300 es` instanced EWA walkthroughs (`WASD`, pointer-lock/drag look, `KeyR` spawn reset, editable `moveRadiusMeters` clamp, `1`-click synthetic gothic chapel `.ply` fixture, WebGL2 `Pin Frame (<= 44 KB)`, `sourceAnchorSha256` staleness detection, and `/api/projects/:id/rooms/:roomId/splat` `GET`/`POST`/`DELETE`).
- **Open-Source World Models First (`$0/s`):** Stream Apache-2.0 open-weight models (`seedleap/zing-0.5` at `832×480` with mid-stream text steering, or `acvlab/ABot-World-0-5-5B-Iris` at `1280×704`) over loopback WebSocket (`ws://127.0.0.1:8090`), or rehearse offline with the built-in **Offline Stub** (`$0.00/s`).
- **4-Tier Hybrid Visual Anchors (`<= 44 KB`):** Resolve room entry images deterministically (`variant-directional` > `variant-state` > `entry-directional` > `$0` zero-ghost `architectural` > `canonical`) using server-side `sharp` compression beneath the `44,000`-byte envelope.
- **Unified Binary WS Stage (`/api/stage`):** One wire protocol (`0x01` JPEG frames, `0x02` optional 48 kHz Int16 PCM audio, JSON control plane) shared across **Offline Stub**, **Open-Source Worker**, and **Genie 4 Cloud** (`opt-in`, `SpendGuard` protected).
- **Phase 2 `@ai-rpg-engine/sidecar` Live Play Mode:** Exports `@ai-rpg-engine/content-schema` `4.5.0` packs with canonical `sha256:` manifests, runs byte-exact LSP `Content-Length` stdio JSON-RPC (`submitAction` strict 5-key schema), filters internal `*-tick` verbs, and translates RPG turns into cooldown-gated (`2.0 s`) stage impulses alongside baked 3DGS or live stream stages.
- **Track B RTX 5090 / Colab Evaluation (`bench/colab/`):** 5-Gate CV evaluator (`metrics_cv.py`), SM120 FP8 FFN quantization + tiled/chunked `Wan2.2` VAE decode (`zing_optim.py`, peak VRAM `21.2–23.3 GiB`), low-RAM `Iris-5B` staged loader, local FlashWorld 24-view 3DGS `.spz` baking (`gpu_flashworld.py`, `21.6–29.4 s` per room on RTX 5090 at `25.6 GiB` peak VRAM), and a 2-second `vitals_monitor.py` soft-abort guard.
- **Non-Destructive `world-forge` Import:** Idempotent `.wfproject.json` import preserving pinned anchors and custom room prompts via `sourceHash` + `lockOverride`.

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

Open **`http://127.0.0.1:4310`** to author `Chapel Threshold` (`chiaroscuro-oil-impasto`) and `Harbor Crossing` (`storybook-gouache`), inspect rooms, and enter Play Mode.

### CLI Options

```text
charter-worlds [options]

  --port <n>               TCP port to listen on (default: 4310 or $CHARTER_STUDIO_PORT)
  --host <addr>            Bind address (default: 127.0.0.1 or $CHARTER_STUDIO_HOST)
  --allow-non-loopback     Explicitly permit binding outside 127.0.0.1/localhost/::1
  --data-dir <dir>         Directory for worlds and spend ledger (default: ./data or $CHARTER_DATA_DIR)
  --log-level <level>      Log verbosity: silent|normal|verbose|debug (default: normal)
  --debug                  Include redacted stack traces on fatal errors
  -V, --version            Show version and exit
  -h, --help               Show this help message and exit
```

### Build & Verify from Source

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm start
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

## Security & Threat Model

- **Data touched vs. not touched:** Stores user-authored world JSON, JPEG anchors, uploaded `.spz`/`.ply` room splats (`96 MiB` / `10M` Gaussian cap with magic-header validation and `3x` gzip decompression bound), and local spend/session ledgers strictly inside `--data-dir` (`./data` by default). Does not collect analytics, usage metrics, or telemetry (`zero telemetry`).
- **Loopback isolation by default:** The server binds to `127.0.0.1:4310` and refuses non-loopback `--host` values unless `--allow-non-loopback` is explicitly supplied (`PERM_NON_LOOPBACK_HOST`, exit `1`).
- **CSRF, Origin, and bundle isolation:** All state-changing HTTP routes require the per-boot CSPRNG `X-Charter-Token` header; `/api/stage` WebSocket upgrades check both token and loopback `Origin`. `tsconfig.client.json` enforces build-time separation (`types: []`, `src/server/**` excluded), verified in CI against `dist/client`.
- **Network egress & spend caps:** Outbound network calls are off by default (`Stub` and loopback `:8090` workers). Opt-in `genie-4` cloud bursts activate only when `GEMINI_API_KEY` is configured and are constrained by persistent `SpendGuard` caps (`src/server/spend-guard.ts`).
- **Private vulnerability reporting:** Report issues via [GitHub Security Advisories](https://github.com/charter-worlds/charter-worlds/security/advisories/new) or see [SECURITY.md](SECURITY.md).

---

## Documentation

- **[Landing Page](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight Handbook](https://charter-worlds.github.io/charter-worlds/handbook/)** — Getting Started, Studio & Play Mode, CLI/Protocol Reference, Architecture, and Security
- **[Contributing Guide](CONTRIBUTING.md)** · **[Changelog](CHANGELOG.md)**

---

## License

MIT — see [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
