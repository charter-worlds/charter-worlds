---
title: Security & Trust Matrix
description: Permissive 13-dep runtime, offline 45-component CycloneDX SBOM, THIRD_PARTY_NOTICES, OSPS Baseline L1/L2 100%, SHA-pinned dependency-review, CLI-only bake-runner & voice-baker isolation, 3-browser WebGL2 CI, 0 open CodeQL alerts, and attestation verification in Charter Worlds v0.12.0.
sidebar:
  order: 7
---

## Trust Boundaries & Local-First Scope

Charter Worlds runs as a **single-user local authoring studio, CLI-only local room baker, and static web player / game-engine exporter**.

- **Data touched:** User-authored world JSON, JPEG anchors, `.spz`/`.ply` room splats, COLMAP pose files (`<= 16 MiB`), `.cwbundle.tgz` archives, explicit static Player and engine-pack exports (`--out` / `--zip`), and local spend/session ledgers strictly inside `--data-dir` / export targets.
- **Optional outbound network:** Disabled by default (`Offline Stub`, `play`, `inspect colmap`, `export player`, `export engine`, and loopback `ws://127.0.0.1:8090` workers perform zero external calls). Outbound egress activates **only** when a user explicitly configures `GEMINI_API_KEY` (with the optional `@google/genai` peer installed) and triggers a `genie-4` cloud burst, or when first downloading `facebook/map-anything-apache` weights via Hugging Face in local CLI `bake`.
- **Zero telemetry:** No analytics, usage metrics, or crash reports are ever collected or transmitted.

## Permissive Runtime & Supply-Chain Controls (`v0.12.0`)

1. **Strictly Permissive Runtime Dependencies (13 MIT/Apache-2.0 packages):** `@ai-rpg-engine/{core,content-schema,modules,character-profile,equipment,campaign-memory,audio-director,presentation}@4.1.0`, `@mcptoolshop/roll@2.1.7`, `@mcptoolshop/colab-compute@0.2.0`, `sharp`, `ws`, and `zod`. `react` and `react-dom` are build-only `devDependencies` (pre-compiled into `dist/client`), and both `@google/genai` (Apache-2.0) and `@mcptoolshop/voice-soundboard-core` (MIT) are optional `peerDependencies` loaded dynamically with zero `.d.ts` or SBOM leak. Pure non-RPG Web Player exports omit the lazy `rpg-engine` chunk and `voices/` completely.
2. **Offline Lockfile-Pinned 45-Component CycloneDX SBOM & `THIRD_PARTY_NOTICES.md`:** `scripts/generate-prod-sbom.mjs` generates a complete production CycloneDX SBOM (`45` components, preserving exact committed SHA-512 integrity hashes across shared prod+dev packages) with zero network calls. Full third-party license disclosures (including `sharp`/`libvips` `LGPL-3.0-or-later` server prebuilds) live in `THIRD_PARTY_NOTICES.md`.
3. **Credential Hygiene (`OSPS-BR-07.02`), SCA Governance (`OSPS-VM-05`) & `dependency-review.yml`:** Zero long-lived `NPM_TOKEN` secrets (Node 24 OIDC Trusted Publishing), explicit key rotation targets and CVSS remediation SLAs in `SECURITY.md`, root + `site/` `npm audit --audit-level=high`, and SHA-pinned `.github/workflows/dependency-review.yml` blocking new high/critical advisories and strong-copyleft `GPL-*`/`AGPL-*` dependencies on every PR.
4. **Fail-Closed Immutable Pages Demo Overlay:** `.github/workflows/pages.yml` keeps top-level `permissions: {}` and 100% SHA-pinned actions (`actions/cache@v6.1.0`), running `scripts/overlay-pages-demo.mjs` (pure Node 22 `fetch()`, zero `curl`, zero `child_process`) pinned to immutable 40-char Hugging Face commit SHA `f2b1fdbc1e20c139fda9cffbcafbc240dba92f5e` with fail-closed SHA-256 verification before touching cache or workspace, and asserts `Content-Security-Policy` + `connect-src 'self'` on the exported Pages bundle.
5. **Loopback Default & CLI-Only `bake-runner.ts` / `voice-baker.ts` Isolation:** Both Studio (`4310`) and `charter-worlds play` (`4315`) bind strictly to `127.0.0.1` unless `--allow-non-loopback` is passed (`PERM_NON_LOOPBACK_HOST`, exit `1`). Both `src/server/bake-runner.ts` and `src/server/voice-baker.ts` are imported exclusively by `src/server/cli.ts` (enforced by a recursive module-import graph walk from `studio-server.ts`), run with `shell: false`, reject leading `-` inputs and symlinks, enforce `realpathSync` + executable basename allowlists, restrict `--backend http` strictly to loopback URLs (`redirect: 'error'`), set `PYTHONNOUSERSITE=1`, and strip all ambient tokens from child environments.
6. **Progressive-Slab `.ply` Caps, Realpath Containment & Strict CSP:** `splat-stream-ingest.ts` streams binary-LE `.ply` up to `256 MiB` (`32 MiB` ASCII, `16 KiB` header bound, single-flight `429`, `30 s` `408`). Studio enforces `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), enum-allowlisted RAM-streamed `/export/engine.zip`, timing-safe SHA-256 `X-Charter-Token` CSRF, allowlisted sidecar env + `__proto__` blocking + LSP frame caps, bounded `.cwbundle.tgz` parsing, write-only PKZIP, linear `O(n)` `slugifyId()`, sanitized error responses, and strict CSP (`0` violations across Chromium, Firefox, and WebKit).

## Honest Trust & Verification Matrix (`v0.12.0`)

| Control / Gate | Live Status | How It Is Verified |
|---|---|---|
| **OpenSSF Best Practices `#17933`** | **`Passing 100%` · `Silver 98%`** | Verified live on `bestpractices.dev/projects/17933` (remaining Gold items are multi-org bus-factor/governance milestones documented in `GOVERNANCE.md`) |
| **OSPS Baseline** | **L1 `100%` · L2 `100%`** | `OSPS-BR-07.02` credential policy, `OSPS-VM-05` SCA/SLA governance, `THIRD_PARTY_NOTICES.md`, offline CycloneDX SBOM, and SHA-pinned `dependency-review.yml` |
| **OpenSSF Scorecard & Releases** | **Consecutive Immutable Releases** | Atomic draft-publish GitHub Immutable Releases (`isImmutable: true`), `Pinned-Dependencies`, `Fuzzing`, `SAST`, `Vulnerabilities`, `CI-Tests`, `Packaging`, `Token-Permissions` |
| **Static analysis (CodeQL)** | **`0` open alerts** | `0` open alerts across `actions`, `javascript-typescript`, and `python` workflows |
| **Unified zero-`jsdom` test & V8 coverage gate** | **`355/355` Pass (`58` suites) · `92.03%` / `80.79%`** | Hard `90% / 80%` CI thresholds covering `src/{shared,server,adapters}/**/*.ts` PLUS browser/player runtime state machines (`town-map`, `splat-worker-cache`, `foley-synth`, `stage-client`) |
| **Property-based fuzzing** | **`12` Suites Pass** | Direct `fast-check` suites (`test/fuzz/*.fuzz.test.ts`, `250` runs/PR + `5,000` weekly in `fuzz.yml`) |
| **3-browser WebGL2 & WCAG 2.1 AA CI** | **`0` violations (`50` audits)** | Playwright WebGL2 + `@axe-core/playwright` across **Chromium & Firefox (`ubuntu-24.04`) and WebKit (`macos-15`)** incl. two-route Living Showcase & opaque sandboxed iframe `CW1.` reload (`26.68 KiB` core Player gz9 `<= 27.5 KiB`) |
| **Permissive runtime & offline SBOM** | **13 permissive deps · 45 SBOM components** | Pure MIT/Apache-2.0 runtime (`0` React, `0` `@google/genai`, `0` `@mcptoolshop/voice-soundboard-core`); `scripts/generate-prod-sbom.mjs` locked to `package-lock.json` |
| **Reproducible build & attestations** | **`REPRODUCIBLE_BUILD_OK`** | Cross-platform `scripts/verify-reproducible-build.mjs` across `dist/` and `npm pack`; Node 24 OIDC `npm publish --provenance`, `SHA256SUMS`, and Sigstore provenance |
| **Multi-org Gold governance** | **Open milestone** | Single maintainer organization (bus factor `1`); multi-maintainer path documented openly in `GOVERNANCE.md` |

## Verify a Release Yourself

```bash
npm audit signatures
gh attestation verify charter-worlds-0.12.0.tgz --repo charter-worlds/charter-worlds
gh attestation verify charter-worlds-0.12.0.sbom.cdx.json --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
node scripts/verify-reproducible-build.mjs
```

## Reporting Security Issues

Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/charter-worlds/charter-worlds/security/advisories/new) or email **64996768+mcp-tool-shop@users.noreply.github.com**. See [SECURITY.md](SECURITY.md) for response targets.
