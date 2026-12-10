# Security Policy

## Supported Versions

| Version | Supported |
|---------|-----------|
| `0.7.x` | Yes       |
| `< 0.7` | No        |

---

## Reporting a Vulnerability

Please report security vulnerabilities **privately** rather than opening a public issue:

- **GitHub Private Vulnerability Reporting:** [Submit a security advisory](https://github.com/charter-worlds/charter-worlds/security/advisories/new)
- **Email:** **64996768+mcp-tool-shop@users.noreply.github.com**

Include in your report:
- Description of the vulnerability and affected component
- Reproduction steps or proof of concept
- Affected version or commit SHA
- Potential security impact

### Response Timeline

| Action | Target |
|--------|--------|
| Acknowledge report | 48 hours |
| Assess severity & triage | 7 days |
| Release fix / advisory | 30 days |

---

## Security Architecture & Runtime-Sandbox Controls

Charter Worlds operates **local-first** on developer workstations and enforces defense-in-depth at every trust boundary:

- **Loopback-only default & explicit opt-in:** `src/server/cli.ts` binds Studio (`4310`) and Read-Only Player (`4315`) strictly to `127.0.0.1` and refuses non-loopback `--host` values unless `--allow-non-loopback` is explicitly supplied (`PERM_NON_LOOPBACK_HOST`, exit `1`).
- **Path containment, CLI-only init, enum-allowlisted engine export & startup allowlist serving:** Studio disk access and CLI-only `charter-worlds init` (`src/server/project-init.ts`, never exposed over HTTP) route strictly through `resolveContainedPath()` (`src/server/path-guard.ts`, `path.relative` + `fs.realpathSync`). Studio's read-only `GET /api/projects/:id/export/engine.zip?target=...` validates `target` against a strict enum allowlist (`ALLOWED_ENGINE_TARGETS = {'godot','unity','ue5','gltf'}`, returning `400` on invalid values) and streams deterministic ZIP archives strictly from RAM (`0` filesystem path sinks). The read-only `charter-worlds play` server (`src/server/player-exporter.ts`) preloads `dist/player/` into an in-memory startup `Map`, serves `.cwbundle.tgz` strictly from verified RAM buffers, and serves local anchors only by exact declared-path lookup (`405` on mutations).
- **CLI-only local baker isolation & stripped child env:** `src/server/bake-runner.ts` (`charter-worlds bake` / `doctor --bake`) is imported exclusively by `src/server/cli.ts` and never by `src/server/studio-server.ts` (enforced by a recursive module-graph walk test). Subprocesses run with `shell: false`, reject leading `-` inputs and `lstatSync` symlinks, validate executable `realpathSync` + `isFile()` against a strict tool basename allowlist (rejecting `node`/`node.exe`/shells), set `PYTHONNOUSERSITE=1`, and strip `HF_TOKEN`, `HUGGING_FACE_HUB_TOKEN`, `GEMINI_API_KEY`, and all other ambient tokens.
- **Progressive-slab streaming `.ply` DoS caps & bounded COLMAP parsing:** `src/server/splat-stream-ingest.ts` streams binary-LE `.ply` uploads up to `256 MiB` without full-file buffering, caps ASCII `.ply` at `32 MiB`, bounds PLY header scans to `16 KiB`, rejects variable-stride list properties, enforces a single-flight mutex (`429 INGEST_BUSY`) and `30 s` stream timeout (`408 INGEST_TIMEOUT`), and strips `f_rest_*` on the fly. `src/server/colmap-parser.ts` enforces a `16 MiB` upload cap plus hard camera, image, and point count ceilings.
- **Zero open CodeQL alerts & sanitized errors:** `src/shared/schema.ts:slugifyId()` uses a strictly linear `O(n)` char-code loop (`js/polynomial-redos` remediated), `src/server/studio-server.ts` returns static public messages on all error catch blocks (`js/stack-trace-exposure` remediated), `WalkGridDataSchema` / `decodeWalkGrid()` enforce strict `<= 256×256` dimensions, `<= 64 KiB` RLE caps, and exact run-length overflow bounds (`test/fuzz/walk-grid.fuzz.test.ts`), and the standalone Web Player uses strict `textContent`-only DOM rendering, allowlisted `#room=<id>` parsing (`fast-check` fuzzed), and zero `localStorage`/`sessionStorage` access (`0` open CodeQL alerts on `main`, `195` tests, OpenSSF Scorecard `8.2 / 10`, Best Practices `#17933` `191%`).
- **Timing-safe CSRF, Origin & strict CSP:** Studio HTTP mutations and `/api/stage` WebSocket upgrades verify per-boot CSPRNG `X-Charter-Token` via equal-length SHA-256 digests + `crypto.timingSafeEqual` alongside loopback `Origin` checks. Studio and Player ship strict `Content-Security-Policy` (`default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; object-src 'none'`, zero `'unsafe-inline'`, with `z.config({ jitless: true })` and zero runtime Zod in `dist/player`), verified at **`0` CSP violations** in headless Chromium.
- **Isolated sidecar subprocess boundary:** `buildSafeSubprocessEnv()` (`src/server/sidecar-bridge.ts`) passes a minimal OS allowlist to `@ai-rpg-engine/sidecar` (never leaking `GEMINI_API_KEY` / `GOOGLE_API_KEY`), `applyStatePatches()` blocks `__proto__`/`constructor`/`prototype`, and `LspFrameReader` caps headers at `8 KiB` and frames at `16 MiB`.
- **Bounded parsers & write-only PKZIP:** Splat uploads enforce `96 MiB` / `10M` Gaussians / `3x` gzip caps with unified `O(N)` decimation. `.cwbundle.tgz` imports (`src/server/tar-bundle.ts`) enforce `128 MiB` compressed / `256 MiB` decompressed gzip-bomb caps, regular-file-only tar typeflags (rejecting symlinks, hardlinks, FIFOs, devices, and traversal), per-file SHA-256 verification, and atomic commits. Static player `.zip` exports (`src/server/zip-writer.ts`) are strictly **write-only** (zero untrusted ZIP parser surface).
- **Client/server isolation & spend caps:** `tsconfig.client.json` enforces `"types": []` and excludes `src/server/**` across both `src/client/**` and `src/player/**` (scanned in CI against `dist/client` and `dist/player`). Outbound `genie-4` cloud bursts are disabled by default and guarded by persistent `SpendGuard` caps.
- **Zero telemetry:** No analytics, usage metrics, or crash reports are collected or transmitted.

---

## Verifying Releases & Build Integrity

Every `v0.4.0+` release is published from GitHub Actions on Node 24 via OIDC Trusted Publishing with atomic draft-publish Immutable Releases, Sigstore attestations, a CycloneDX SBOM, and deterministic build verification:

```bash
# 1. Verify npm registry signatures & provenance
npm audit signatures

# 2. Verify GitHub Release Sigstore build provenance (SLSA)
gh attestation verify charter-worlds-0.7.0.tgz --repo charter-worlds/charter-worlds
gh attestation verify charter-worlds-0.7.0.sbom.cdx.json --repo charter-worlds/charter-worlds

# 3. Verify release checksums
sha256sum -c SHA256SUMS

# 4. Reproduce the build locally from git HEAD (two isolated temp dirs)
node scripts/verify-reproducible-build.mjs
```
