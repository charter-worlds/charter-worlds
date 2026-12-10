# Security Policy

## Supported Versions

| Version | Supported |
|---------|-----------|
| `0.3.x` | Yes       |
| `< 0.3` | No        |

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

- **Loopback-only default & explicit opt-in:** `src/server/cli.ts` binds strictly to `127.0.0.1:4310` and refuses non-loopback `--host` values unless `--allow-non-loopback` is explicitly supplied (`PERM_NON_LOOPBACK_HOST`, exit `1`).
- **Path & symlink containment:** `resolveContainedPath()` (`src/server/path-guard.ts`) validates every static asset and `--data-dir` path with `path.relative` + `fs.realpathSync`, preventing sibling-prefix `startsWith` bypasses and symlink/junction escapes.
- **Timing-safe CSRF, Origin & strict CSP:** HTTP mutations and `/api/stage` WebSocket upgrades verify per-boot CSPRNG `X-Charter-Token` using equal-length SHA-256 digests + `crypto.timingSafeEqual` alongside loopback `Origin` checks. Responses send strict `Content-Security-Policy` (`default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; object-src 'none'; frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Cross-Origin-Resource-Policy: same-origin` (with `z.config({ jitless: true })` so Zod never triggers `unsafe-eval` CSP violations).
- **Isolated sidecar subprocess boundary:** `buildSafeSubprocessEnv()` (`src/server/sidecar-bridge.ts`) passes a minimal OS allowlist to `@ai-rpg-engine/sidecar` (never forwarding `GEMINI_API_KEY` / `GOOGLE_API_KEY` or arbitrary parent env tokens). `applyStatePatches()` blocks `__proto__`, `constructor`, and `prototype` segments, and `LspFrameReader` caps headers at `8 KiB` and frames at `16 MiB`.
- **Bounded 3DGS splat & `.cwbundle.tgz` archive validation:** `/api/projects/:id/rooms/:roomId/splat` enforces `96 MiB` payload, `10M` Gaussian, and `3x` gzip decompression caps plus unified `O(N)` decimation across both `.ply` and `.spz`. `.cwbundle.tgz` imports (`src/server/tar-bundle.ts`) enforce `128 MiB` compressed / `256 MiB` decompressed gzip bomb ceilings, regular-file-only tar typeflags (blocking symlinks, hardlinks, FIFOs, devices, and traversal), strict per-file SHA-256 verification against `bundle-manifest.json`, and atomic temp-stage commits.
- **Client/server isolation & spend caps:** `tsconfig.client.json` enforces `"types": []` and excludes `src/server/**` (verified in CI against `dist/client`). Outbound cloud bursts (`genie-4`) are disabled by default and guarded by persistent `SpendGuard` caps (`src/server/spend-guard.ts`).
- **Zero telemetry:** No analytics, usage metrics, or crash reports are collected or transmitted.

---

## Verifying Releases & Build Integrity

Every `v0.3.0+` release is published from GitHub Actions on Node 24 via OIDC Trusted Publishing with Sigstore attestations, a CycloneDX SBOM, and deterministic build checks:

```bash
# 1. Verify npm registry signatures & provenance
npm audit signatures

# 2. Verify GitHub Release Sigstore build provenance (SLSA)
gh attestation verify charter-worlds-0.3.0.tgz --repo charter-worlds/charter-worlds
gh attestation verify charter-worlds-0.3.0.sbom.cdx.json --repo charter-worlds/charter-worlds

# 3. Verify release checksums
sha256sum -c SHA256SUMS

# 4. Reproduce the build locally from git HEAD (two isolated temp dirs)
node scripts/verify-reproducible-build.mjs
```
