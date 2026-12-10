---
title: Security & Trust Matrix
description: Runtime-sandbox controls, CLI-only bake-runner.ts isolation, progressive-slab streaming .ply DoS caps, stripped child env, 0 open CodeQL alerts, OpenSSF Scorecard 8.2 / Best Practices 191% matrix, and attestation verification in Charter Worlds v0.7.0.
sidebar:
  order: 7
---

## Trust Boundaries & Local-First Scope

Charter Worlds runs as a **single-user local authoring studio, CLI-only local room baker, and static web player / game-engine exporter**.

- **Data touched:** User-authored world JSON, JPEG anchors, `.spz`/`.ply` room splats, COLMAP pose files (`<= 16 MiB`), `.cwbundle.tgz` archives, explicit static Player and engine-pack exports (`--out` / `--zip`), and local spend/session ledgers strictly inside `--data-dir` / export targets.
- **Optional outbound network:** Disabled by default (`Offline Stub`, `play`, `inspect colmap`, `export player`, `export engine`, and loopback `ws://127.0.0.1:8090` workers perform zero external calls). Outbound egress activates **only** when a user explicitly configures `GEMINI_API_KEY` and triggers a `genie-4` cloud burst, or when first downloading `facebook/map-anything-apache` weights via Hugging Face in local CLI `bake`.
- **Zero telemetry:** No analytics, usage metrics, or crash reports are ever collected or transmitted.

## Runtime-Sandbox & Supply-Chain Controls

1. **Loopback Default & Explicit Opt-In (`--allow-non-loopback`):** Both Studio (`4310`) and `charter-worlds play` (`4315`) bind strictly to `127.0.0.1` unless `--allow-non-loopback` is passed (`PERM_NON_LOOPBACK_HOST`, exit `1`).
2. **CLI-Only `bake-runner.ts` Module Isolation & Stripped Child Env:** `src/server/bake-runner.ts` is imported **exclusively** by `src/server/cli.ts` — never directly or transitively by `src/server/studio-server.ts` (enforced in CI by a recursive module-import graph walk in `test/bake-runner.test.ts`), eliminating any HTTP-triggered GPU subprocess surface. Every subprocess (`python`, `brush`, optional `ffmpeg`) executes with `shell: false`, rejects leading `-` inputs and `lstatSync` symlinks, validates resolved executable `realpathSync` + `isFile()` against a strict tool basename allowlist (rejecting `node`/`node.exe`/shells), sets `PYTHONNOUSERSITE=1`, and constructs child environments strictly from an explicit OS/GPU/cache allowlist that strips `HF_TOKEN`, `HUGGING_FACE_HUB_TOKEN`, `GEMINI_API_KEY`, `GITHUB_TOKEN`, and all other ambient secrets.
3. **Progressive-Slab Streaming `.ply` DoS Caps & Bounded COLMAP Parsing:** `src/server/splat-stream-ingest.ts` streams binary-LE `.ply` uploads up to `256 MiB` without buffering the whole file in RAM, caps ASCII `.ply` at `32 MiB`, bounds PLY header scans to `16 KiB`, rejects variable-stride list properties, enforces a single-flight ingest mutex (`429 INGEST_BUSY`) and a `30 s` stream timeout (`408 INGEST_TIMEOUT`), and strips `f_rest_*` on the fly. `src/server/colmap-parser.ts` enforces a `16 MiB` upload cap plus hard count ceilings on cameras, images, 2D observations, and 3D points.
4. **Realpath Containment, CLI-Only `init`, Enum-Allowlisted Engine Export & Startup Allowlist Serving:** Studio and CLI-only `charter-worlds init` (`src/server/project-init.ts`, never exposed over HTTP) route filesystem access through `resolveContainedPath()` (`src/server/path-guard.ts`, `path.relative` + `fs.realpathSync`). Studio's read-only `GET /api/projects/:id/export/engine.zip?target=...` validates `target` against `ALLOWED_ENGINE_TARGETS` (`godot`/`unity`/`ue5`/`gltf`, returning `400` otherwise) and streams deterministic ZIPs strictly from RAM (`0` filesystem path sinks). `startPlayerServer()` (`src/server/player-exporter.ts`) preloads `dist/player/` into a startup `Map`, serves `.cwbundle.tgz` strictly from verified RAM buffers, and resolves local anchors exclusively against declared `project.charter.json` paths (`405` on mutations).
5. **Zero Open CodeQL Alerts, Bounded WalkGrid RLE & Sanitized Errors:** `src/shared/schema.ts:slugifyId()` uses a strictly linear `O(n)` char-code loop, `src/server/studio-server.ts` maps error catch paths to static public messages, `WalkGridDataSchema` / `decodeWalkGrid()` enforce `<= 256×256` dimensions and `<= 64 KiB` RLE overflow bounds (`test/fuzz/walk-grid.fuzz.test.ts`), and `dist/player/` uses strict `textContent`-only DOM writes, allowlisted `#room=<id>` parsing (`fast-check` fuzzed), and zero `localStorage`/`sessionStorage` writes (`0` open CodeQL alerts on `main`).
6. **Timing-Safe CSRF, Loopback Origin & Strict CSP:** Equal-length SHA-256 digest + `crypto.timingSafeEqual` on `X-Charter-Token`, strict `Content-Security-Policy` (`default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; object-src 'none'`, zero `'unsafe-inline'`, `z.config({ jitless: true })` in Studio and zero runtime Zod in `dist/player`), verified at **`0` CSP violations** across Studio, subpath Player, and the 3-room `/demo/` walkthrough in headless Chromium.
7. **Isolated Sidecar Boundary & Write-Only PKZIP:** `buildSafeSubprocessEnv()` passes an explicit minimal OS allowlist to `@ai-rpg-engine/sidecar`, `applyStatePatches()` blocks `__proto__`/`constructor`/`prototype`, and `LspFrameReader` caps headers at `8 KiB` and frames at `16 MiB`. `.cwbundle.tgz` imports enforce `128 MiB` compressed / `256 MiB` decompressed bomb ceilings, regular-file-only tar typeflags, SHA-256 verification, and atomic commits. Static Player and Engine `.zip` exports (`src/server/zip-writer.ts`) are strictly write-only (zero untrusted ZIP extraction code).

## Honest Trust & Verification Matrix (`v0.7.0`)

| Control / Gate | Live Status | How It Is Verified |
|---|---|---|
| **OpenSSF Scorecard** | **`8.2 / 10` (Grade B)** | `Signed-Releases: 9`, `Fuzzing`, `Pinned-Deps`, `Vulnerabilities`, `SAST`, `CI-Tests`, `Packaging`, `Token-Permissions`, `License`, `Security-Policy`, `Binary-Artifacts`, `Dangerous-Workflow`, `Dependency-Update-Tool`: `10/10` |
| **OpenSSF Best Practices `#17933`** | **`191%`** | `100%` Passing · **`91%` Silver** · **`74%` Gold** |
| **Static analysis (CodeQL)** | **`0` open alerts** | `0` open alerts across server, client, player, streaming ingestor, COLMAP gate, CLI baker, and engine exporters |
| **Unit, math & sandbox tests** | `195/195` Pass | `37` Vitest suites covering streaming `.ply` ingest, `captureEnvelope`, COLMAP health, CLI-only baker isolation, `WalkGrid`, `glb-writer`, covariance invariance, 4 engine targets + runtime glue, and sandbox controls |
| **Property-based fuzzing** | `9` Suites Pass | Direct `fast-check` suites (`test/fuzz/*.fuzz.test.ts` incl. `walk-grid.fuzz.test.ts`, `250` runs/PR + `5,000` weekly in `fuzz.yml`) |
| **V8 code coverage** | `>= 90% / 80%` | Hard CI thresholds (`92.6%` stmts / `81.5%` branches) over `src/{shared,server,adapters}/**/*.ts` |
| **Real browser CSP & WCAG 2.1 AA** | `0` violations (`23` audits) | Headless Chromium (`SwiftShader` WebGL2) + `@axe-core/playwright` across Studio, COLMAP Pose Import, `WalkGrid`, Atmosphere/Crop, Engine Export modal, subpath Player, AND full 3-room `/charter-worlds/demo/` walkthrough |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | Cross-platform `scripts/verify-reproducible-build.mjs` across `dist/client`, `dist/player`, `dist/server`, and `npm pack` |
| **Attested releases & SBOM** | Active (`v0.3.0+`) | Node 24 OIDC `npm publish --provenance`, CycloneDX SBOM, `SHA256SUMS`, SHA-pinned `actions/attest-build-provenance`, and GitHub Immutable Releases (`isImmutable: true`) |
| **Multi-org Gold governance** | Open milestone | Bus factor is currently `1` (single maintainer org); `bus factor >= 2`, `2+` unassociated contributors, and independent audit are tracked openly in `GOVERNANCE.md` |

## Verify a Release Yourself

```bash
npm audit signatures
gh attestation verify charter-worlds-0.7.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
node scripts/verify-reproducible-build.mjs
```

## Reporting Security Issues

Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/charter-worlds/charter-worlds/security/advisories/new) or email **64996768+mcp-tool-shop@users.noreply.github.com**. See [SECURITY.md](SECURITY.md) for response targets.
