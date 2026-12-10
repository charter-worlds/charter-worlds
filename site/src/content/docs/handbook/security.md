---
title: Security & Trust Matrix
description: Runtime-sandbox controls, startup-preloaded Player allowlist, OpenSSF Scorecard 8.1 / Best Practices 189% matrix, and attestation verification in Charter Worlds v0.4.0.
sidebar:
  order: 5
---

## Trust Boundaries & Local-First Scope

Charter Worlds runs as a **single-user local authoring studio and static web player exporter**.

- **Data touched:** User-authored world JSON, JPEG anchors, `.spz`/`.ply` room splats, `.cwbundle.tgz` archives, explicit static Player exports (`--out` / `--zip`), and local spend/session ledgers strictly inside `--data-dir` / export targets.
- **Optional outbound network:** Disabled by default (`Offline Stub`, `play`, `export player`, and loopback `ws://127.0.0.1:8090` workers perform zero external calls). Outbound egress activates **only** when a user explicitly configures `GEMINI_API_KEY` and triggers a `genie-4` cloud burst.
- **Zero telemetry:** No analytics, usage metrics, or crash reports are ever collected or transmitted.

## Runtime-Sandbox & Supply-Chain Controls

1. **Loopback Default & Explicit Opt-In (`--allow-non-loopback`):** Both Studio (`4310`) and `charter-worlds play` (`4315`) bind strictly to `127.0.0.1` unless `--allow-non-loopback` is passed (`PERM_NON_LOOPBACK_HOST`, exit `1`).
2. **Realpath Containment & Startup Allowlist Serving:** Studio routes filesystem access through `resolveContainedPath()` (`src/server/path-guard.ts`, `path.relative` + `fs.realpathSync`). `startPlayerServer()` (`src/server/player-exporter.ts`) preloads `dist/player/` into a startup `Map`, serves `.cwbundle.tgz` strictly from verified RAM buffers, and resolves local anchors exclusively against declared `project.charter.json` paths (zero request-time `fs` path sinks, `405` on mutations, `0` CodeQL alerts).
3. **Timing-Safe CSRF, Loopback Origin & Strict CSP:** Equal-length SHA-256 digest + `crypto.timingSafeEqual` on `X-Charter-Token`, strict `Content-Security-Policy` (`default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; object-src 'none'`, zero `'unsafe-inline'`, `z.config({ jitless: true })` in Studio and zero runtime Zod in `dist/player`), verified at **`0` CSP violations** across Studio AND non-root subpath static Player in headless Chromium.
4. **Isolated Sidecar Boundary:** `buildSafeSubprocessEnv()` passes an explicit minimal OS allowlist to `@ai-rpg-engine/sidecar`, `applyStatePatches()` blocks `__proto__`/`constructor`/`prototype`, and `LspFrameReader` caps headers at `8 KiB` and frames at `16 MiB`.
5. **Bounded Parsers & Write-Only PKZIP:** Splat uploads enforce `96 MiB` / `10M` Gaussians / `3x` gzip caps. `.cwbundle.tgz` imports enforce `128 MiB` compressed / `256 MiB` decompressed bomb ceilings, regular-file-only tar typeflags, SHA-256 verification, and atomic commits. Static Player `.zip` export (`src/server/zip-writer.ts`) is strictly write-only (zero untrusted ZIP extraction code).

## Honest Trust & Verification Matrix (`v0.4.0`)

| Control / Gate | Live Status | How It Is Verified |
|---|---|---|
| **OpenSSF Scorecard** | **`8.1 / 10` (Grade B)** | `Fuzzing`, `Pinned-Deps`, `Vulnerabilities`, `SAST`, `CI-Tests`, `Packaging`, `Token-Permissions`, `License`, `Security-Policy`, `Binary-Artifacts`, `Dangerous-Workflow`, `Dependency-Update-Tool`: all `10/10`; `Signed-Releases: 8 → 9 → 10` via atomic draft-publish Immutable Releases |
| **OpenSSF Best Practices `#17933`** | **`189%`** | `100%` Passing · **`89%` Silver** (`49/55`) · **`74%` Gold** (`17/23`) |
| **Runtime-sandbox & archive tests** | `118/118` Pass | `test/security-and-leaks.test.ts`, `test/tar-bundle.test.ts`, `test/player-export-and-zip.test.ts` (real `tar` + Python `zipfile`) |
| **Property-based fuzzing** | `6` Suites Pass | Direct `fast-check` suites (`test/fuzz/*.fuzz.test.ts`, `250` runs/PR + `5,000` weekly in `fuzz.yml`) |
| **V8 code coverage** | `>= 90% / 80%` | Hard CI thresholds (`93.5%` stmts / `82.3%` branches) over `src/{shared,server,adapters}/**/*.ts` |
| **Real browser CSP & WCAG 2.1 AA** | `0` violations (`14` audits) | Headless Chromium (`SwiftShader` WebGL2) + `@axe-core/playwright` across Studio, `SplatTransform`, 3D portals, AND non-root subpath `/demo-town/index.html` static Player |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | Cross-platform `scripts/verify-reproducible-build.mjs` across `dist/client`, `dist/player`, `dist/server`, and `npm pack` |
| **Attested releases & SBOM** | Active (`v0.3.0+`) | Node 24 OIDC `npm publish --provenance`, CycloneDX SBOM, `SHA256SUMS`, SHA-pinned `actions/attest-build-provenance`, and atomic draft-publish Immutable Releases |
| **Multi-org Gold governance** | Open milestone | Bus factor is currently `1` (single maintainer org); `bus factor >= 2`, `2+` unassociated contributors, and independent audit are tracked openly in `GOVERNANCE.md` |

## Verify a Release Yourself

```bash
npm audit signatures
gh attestation verify charter-worlds-0.4.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
node scripts/verify-reproducible-build.mjs
```

## Reporting Security Issues

Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/charter-worlds/charter-worlds/security/advisories/new) or email **64996768+mcp-tool-shop@users.noreply.github.com**. See [SECURITY.md](SECURITY.md) for response targets.
