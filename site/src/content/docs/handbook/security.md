---
title: Security & Trust Matrix
description: Runtime-sandbox controls, Trust & Verification Matrix, OpenSSF Silver/Gold maturity disclosure, and release attestation verification in Charter Worlds v0.3.0.
sidebar:
  order: 5
---

## Trust Boundaries & Local-First Scope

Charter Worlds runs as a **single-user local authoring server** on the developer's workstation.

- **Data touched:** User-authored world JSON files, compressed JPEG anchors, uploaded `.spz`/`.ply` room splats, `.cwbundle.tgz` archives, and local spend/session ledgers strictly inside `--data-dir` (default `./data`).
- **Optional outbound network:** Disabled by default (`Offline Stub` and loopback `ws://127.0.0.1:8090` workers perform zero external calls). Outbound egress occurs **only** when a user explicitly configures `GEMINI_API_KEY` / `GOOGLE_API_KEY` and triggers a `genie-4` cloud burst.
- **Zero telemetry:** No analytics, usage metrics, or crash reports are ever collected or transmitted.

## Runtime-Sandbox & Supply-Chain Controls

1. **Loopback Default & Explicit Opt-In (`--allow-non-loopback`):** Refuses non-loopback `--host` binding unless explicitly passed (`PERM_NON_LOOPBACK_HOST`, exit `1`).
2. **Realpath Containment (`src/server/path-guard.ts`):** `resolveContainedPath()` uses `path.relative` + `fs.realpathSync` across static files and `--data-dir`, preventing sibling-prefix `startsWith` bypasses and symlink/junction escapes.
3. **Timing-Safe CSRF, Loopback Origin & Strict CSP:** Equal-length SHA-256 digest + `crypto.timingSafeEqual` on `X-Charter-Token`, strict `Content-Security-Policy` (`default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; object-src 'none'; frame-ancestors 'none'`), and `z.config({ jitless: true })` verified at **`0` CSP violations** in headless Chromium.
4. **Isolated Sidecar Boundary (`src/server/sidecar-bridge.ts`):** `buildSafeSubprocessEnv()` passes an explicit minimal OS allowlist (never leaking `GEMINI_API_KEY` or arbitrary tokens to `@ai-rpg-engine/sidecar`), `applyStatePatches()` blocks `__proto__`/`constructor`/`prototype`, and `LspFrameReader` caps headers at `8 KiB` and frames at `16 MiB`.
5. **Bounded Parsers (`.spz`/`.ply` & `.cwbundle.tgz`):** Splat uploads enforce `96 MiB` / `10M` Gaussians / `3x` gzip caps with unified `O(N)` decimation. `.cwbundle.tgz` imports enforce `128 MiB` compressed / `256 MiB` decompressed bomb ceilings, regular-file-only tar typeflags (rejecting symlinks/hardlinks/traversal), per-file SHA-256 verification, and atomic temp-stage commits.

## Honest Trust & Verification Matrix (`v0.3.0`)

| Control / Gate | Live Status | How It Is Verified |
|---|---|---|
| **Runtime-sandbox exploit suite** | Pass | `test/security-and-leaks.test.ts` + `test/tar-bundle.test.ts` (env isolation, `realpathSync`, `__proto__`, LSP caps, timing-safe CSRF, gzip bombs, symlinks) |
| **Property-based fuzzing** | Pass | Direct `fast-check` suites (`test/fuzz/*.fuzz.test.ts`, `250` runs/PR + `5,000` runs weekly in `fuzz.yml`) |
| **V8 code coverage** | `>= 90% / 80%` | Hard CI thresholds (`90%` stmts/lines/funcs, `80%` branches) over `src/{shared,server,adapters}/**/*.ts` |
| **Real browser CSP & WCAG 2.1 AA** | `0` violations | Headless Chromium (`SwiftShader` WebGL2) + `@axe-core/playwright` (`test/e2e/studio-smoke.pw.ts`) in `ci.yml` |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | Cross-platform `scripts/verify-reproducible-build.mjs` (2 temp dirs from `git archive HEAD`) in `ci.yml` + `release.yml` |
| **Dependency & SAST hygiene** | `0` CVEs | `npm audit --audit-level=high` (root + `site/`), ESLint + SPDX headers, CodeQL (`actions`/`js-ts`/`python`), SHA-pinned workflows |
| **Attested releases & SBOM** | Active (`v0.3.0+`) | Node 24 OIDC `npm publish --provenance`, CycloneDX SBOM, `SHA256SUMS`, and SHA-pinned `actions/attest-build-provenance` (`*.sigstore.json`) |
| **Multi-org Gold governance** | Open milestone | Bus factor is currently `1` (single maintainer org); `bus factor >= 2`, `2+` unassociated contributors, and independent audit are tracked openly in `GOVERNANCE.md` |

## Verify a Release Yourself

```bash
npm audit signatures
gh attestation verify charter-worlds-0.3.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
node scripts/verify-reproducible-build.mjs
```

## Reporting Security Issues

Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/charter-worlds/charter-worlds/security/advisories/new) or email **64996768+mcp-tool-shop@users.noreply.github.com**. See [SECURITY.md](https://github.com/charter-worlds/charter-worlds/blob/main/SECURITY.md) for response targets.
