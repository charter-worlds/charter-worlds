# Security Policy

## Supported Versions

| Version | Supported |
|---------|-----------|
| `1.0.x (rc)` | Yes  |
| `0.12.x` | Yes      |
| `< 0.12` | No       |

---

## Reporting a Vulnerability

Please report security vulnerabilities **privately** rather than opening a public issue:

- **GitHub Private Vulnerability Reporting:** [Submit a security advisory](https://github.com/charter-worlds/charter-worlds/security/advisories/new)

Private Vulnerability Reporting routes directly to repository maintainers with full CVE coordination and keeps sensitive details confidential until a fix is released.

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

## Credential Hygiene & Rotation (`OSPS-BR-07.02`)

- **Zero long-lived release tokens:** npm publishing uses **GitHub Actions OIDC Trusted Publishing** (zero stored `NPM_TOKEN` secrets), and GitHub Releases / Sigstore attestations use short-lived job-scoped `GITHUB_TOKEN` with explicit least-privilege `permissions` blocks.
- **No committed credentials:** Secrets, API keys (`GEMINI_API_KEY`, `GOOGLE_API_KEY`), tokens, and local home paths are scanned on every PR via `test/security-and-leaks.test.ts` and GitHub secret scanning.
- **User & maintainer rotation policy:** If an optional local `GEMINI_API_KEY` or any collaborator credential is ever suspected of exposure, immediately revoke and replace the key in Google AI Studio / GitHub settings (target `< 24 hours` for active exposure; periodic rotation at least every `90 days` for any manually provisioned developer API key), audit recent usage in the provider console, and rotate any local `.env` copy outside version control.

---

## Dependency, Vulnerability & License Governance (`OSPS-VM-05`)

- **Automated SCA & PR gates (`OSPS-VM-05.01`, `05.02`):** Every pull request runs `npm audit --audit-level=high` (root and `site/`), CodeQL SAST (`actions`, `javascript-typescript`, `python`), and SHA-pinned `actions/dependency-review-action` (blocking new `high`/`critical` advisories and strong-copyleft `GPL-*`/`AGPL-*` dependencies while permitting `LGPL-3.0-or-later` for `sharp`/`libvips` server prebuilds; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
- **Remediation SLAs (`OSPS-VM-05.03`):**
  - **Critical (`CVSS >= 9.0`):** Patch or mitigate within **7 days** of disclosure / fix availability.
  - **High (`CVSS 7.0–8.9`):** Patch or mitigate within **14 days** of disclosure / fix availability.
  - **Moderate / Low:** Triaged and resolved in the next scheduled dependency wave (Dependabot weekly updates, `.github/dependabot.yml`) within **30–90 days**.
- **Risk acceptance & SBOM transparency (`OSPS-VM-05.04`):** Any temporary exception for an unpatched transitive dev-only advisory requires a documented rationale and expiration date in an issue/PR. Every release publishes a CycloneDX SBOM (`charter-worlds-<version>.sbom.cdx.json`, generated with `--omit=dev --omit=peer`) and Sigstore provenance bundle.

---

## Security Architecture & Runtime-Sandbox Controls

Charter Worlds operates **local-first** on developer workstations and enforces defense-in-depth at every trust boundary:

- **Loopback-only default & explicit opt-in:** `src/server/cli.ts` binds Studio (`4310`) and Read-Only Player (`4315`) strictly to `127.0.0.1` and refuses non-loopback `--host` values unless `--allow-non-loopback` is explicitly supplied (`PERM_NON_LOOPBACK_HOST`, exit `1`).
- **Path containment, CLI-only init, enum-allowlisted engine export & startup allowlist serving:** Studio disk access and CLI-only `charter-worlds init` (`src/server/project-init.ts`, never exposed over HTTP) route strictly through `resolveContainedPath()` (`src/server/path-guard.ts`, `path.relative` + `fs.realpathSync`). Studio's read-only `GET /api/projects/:id/export/engine.zip?target=...` validates `target` against a strict enum allowlist (`ALLOWED_ENGINE_TARGETS = {'godot','unity','ue5','gltf'}`, returning `400` on invalid values) and streams deterministic ZIP archives strictly from RAM (`0` filesystem path sinks). The read-only `charter-worlds play` server (`src/server/player-exporter.ts`) preloads `dist/player/` into an in-memory startup `Map`, serves `.cwbundle.tgz` strictly from verified RAM buffers, and serves local anchors only by exact declared-path lookup (`405` on mutations).
- **CLI-only local, sprite & voice baker isolation + stripped child env:** `src/server/bake-runner.ts` (`charter-worlds bake` / `doctor --bake`), `src/server/colab-bake.ts`, `src/server/sprite-importer.ts` (`charter-worlds import-sprite`), and `src/server/voice-baker.ts` (`charter-worlds bake-voices`) are imported exclusively by `src/server/cli.ts` and never by `src/server/studio-server.ts` or `dist/player/` (enforced by recursive module-graph walk tests and `@dogfood-lab/atlas@1.29.0`). Subprocesses run with `shell: false`, reject leading `-` inputs and `lstatSync` symlinks, validate executable `realpathSync` + `isFile()` against a strict tool basename allowlist, set `PYTHONNOUSERSITE=1`, strip all ambient tokens from child environments, and restrict `--backend http` strictly to loopback URLs (`127.0.0.1`, `[::1]`, `localhost`, `redirect: 'error'`). Studio voice uploads validate `.wav`/`.mp3` magic bytes, normalize `.wav` to `-18 LUFS` / `<= 512 KiB`, and serve strictly allowlisted declared paths (`GET /api/projects/:id/voices/:filename`), while `GET /api/health` exposes secret-free readiness diagnostics only.
- **Progressive-slab streaming `.ply` DoS caps & bounded COLMAP parsing:** `src/server/splat-stream-ingest.ts` streams binary-LE `.ply` uploads up to `256 MiB` without full-file buffering, caps ASCII `.ply` at `32 MiB`, bounds PLY header scans to `16 KiB`, rejects variable-stride list properties, enforces a single-flight mutex (`429 INGEST_BUSY`) and `30 s` stream timeout (`408 INGEST_TIMEOUT`), and strips `f_rest_*` on the fly. `src/server/colmap-parser.ts` enforces a `16 MiB` upload cap plus hard camera, image, and point count ceilings.
- **Zero open CodeQL alerts & sanitized errors:** `src/shared/schema.ts:slugifyId()` uses a strictly linear `O(n)` char-code loop (`js/polynomial-redos` remediated), `src/server/studio-server.ts` returns static public messages on all error catch blocks (`js/stack-trace-exposure` remediated), dynamic property lookups guard against `__proto__`/`constructor`/`prototype`, `WalkGridDataSchema` / `decodeWalkGrid()` enforce strict `<= 256×256` dimensions, `<= 64 KiB` RLE caps, and exact run-length overflow bounds (`test/fuzz/walk-grid.fuzz.test.ts`), and the standalone Web Player uses strict `textContent`-only DOM rendering, allowlisted `#room=<id>` parsing (`fast-check` fuzzed), and zero `localStorage`/`sessionStorage`/`indexedDB` access on walkthrough or `ephemeral` worlds (`0` open CodeQL alerts on `main`, `429` Vitest tests across `65` suites + `26` Python bench tests, `13` `fast-check` fuzz suites, `91.41%` statement / `80.82%` branch V8 coverage, daily 7-day `soak.yml` with `1,000`-payload adversarial parser DoS & `500`-session `--expose-gc` memory soak, 4-runtime `stateHash` parity, `80` dual-theme WCAG 2.1 AA audits, OpenSSF Best Practices `#17933` `Passing 100%` / `Silver 98%`, OSPS Baseline L1 `100%` & L2 `100%`).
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
gh attestation verify charter-worlds-1.0.0-rc.2.tgz --repo charter-worlds/charter-worlds
gh attestation verify charter-worlds-1.0.0-rc.2.sbom.cdx.json --repo charter-worlds/charter-worlds

# 3. Verify release checksums
sha256sum -c SHA256SUMS

# 4. Reproduce the build locally from git HEAD (two isolated temp dirs)
node scripts/verify-reproducible-build.mjs
```
