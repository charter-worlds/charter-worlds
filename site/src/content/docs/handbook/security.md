---
title: Security, Supply Chain & Trust Matrix
description: Local-first trust boundaries, 13 permissive runtime dependencies, offline 45-component CycloneDX SBOM, OSPS Baseline L1/L2 100%, OpenSSF Best Practices #17933 Silver 98%, 4-runtime CI verification, release attestation commands, and GitHub Private Vulnerability Reporting.
---

Charter Worlds is designed as a **single-user, local-first authoring studio, CLI-only baker, and static web / game-engine exporter** with defense-in-depth across every disk, subprocess, network, and browser boundary.

---

## Trust Boundaries & Local-First Scope

- **Data Touched:** User-authored world JSON, JPEG anchors, `.spz`/`.ply` room splats, WebP standees, `.wav`/`.mp3` voice stems, COLMAP pose files (`<= 16 MiB`), `.cwbundle.tgz` archives, explicit static Player / engine-pack exports (`--out` / `--zip`), and local spend ledgers strictly inside `--data-dir` or chosen export paths.
- **Zero Default Network Egress:** Offline Stub mode, `play`, `inspect colmap`, `export player`, `export engine`, `bundle`, and loopback `ws://127.0.0.1:8090` workers make **zero** external network calls. Outbound calls activate only when you explicitly run `bake --colab`, first download `facebook/map-anything-apache` weights in local CLI `bake`, or supply `GEMINI_API_KEY` (with optional peer `@google/genai`) and explicitly start a `genie-4` cloud burst guarded by `SpendGuard`.
- **Zero Telemetry:** No analytics, usage metrics, or crash reports are ever collected or transmitted.

---

## Supply Chain & Runtime Isolation Controls

1. **13 Strictly Permissive Runtime Dependencies (MIT / Apache-2.0):** `@ai-rpg-engine/{core,content-schema,modules,character-profile,equipment,campaign-memory,audio-director,presentation}@4.1.0`, `@mcptoolshop/roll@2.1.7`, `@mcptoolshop/colab-compute@0.2.0`, `sharp`, `ws`, and `zod`. `react` and `react-dom` are build-only `devDependencies` (pre-compiled into `dist/client`), while `@google/genai` (Apache-2.0) and `@mcptoolshop/voice-soundboard-core` (MIT) are optional `peerDependencies` loaded dynamically with zero `.d.ts` or SBOM leak.
2. **Offline Lockfile-Pinned 45-Component CycloneDX SBOM & `THIRD_PARTY_NOTICES.md`:** `scripts/generate-prod-sbom.mjs` builds a deterministic production CycloneDX SBOM (`45` components with committed SHA-512 integrity hashes) completely offline. Full third-party disclosures (including `sharp`/`libvips` `LGPL-3.0-or-later` server prebuilds) live in [`THIRD_PARTY_NOTICES.md`](https://github.com/charter-worlds/charter-worlds/blob/main/THIRD_PARTY_NOTICES.md).
3. **Credential Hygiene (`OSPS-BR-07.02`) & Automated SCA (`OSPS-VM-05`):** Zero stored `NPM_TOKEN` secrets (Node 24 GitHub Actions OIDC Trusted Publishing), explicit key-rotation & CVSS remediation SLAs in [`SECURITY.md`](https://github.com/charter-worlds/charter-worlds/blob/main/SECURITY.md), root + `site/` `npm audit --audit-level=high`, and SHA-pinned `.github/workflows/dependency-review.yml` blocking new high/critical advisories and strong-copyleft `GPL-*`/`AGPL-*` dependencies on every PR.
4. **Loopback Default & CLI-Only Baker Isolation:** Studio (`4310`) and `charter-worlds play` (`4315`) bind strictly to `127.0.0.1` unless `--allow-non-loopback` is explicitly passed (`PERM_NON_LOOPBACK_HOST`, exit `1`). `bake-runner.ts`, `colab-bake.ts`, `voice-baker.ts`, `demo-living.ts`, and `project-init.ts` are imported exclusively by `cli.ts`, spawn subprocesses with `shell: false`, reject leading `-` flags and symlinks, validate executable basenames via `realpathSync`, set `PYTHONNOUSERSITE=1`, strip all ambient tokens, and restrict `bake-voices --backend http` strictly to loopback hosts (`redirect: 'error'`).
5. **Path Containment, Prototype-Pollution Defense & Strict CSP:** Disk I/O routes through `resolveContainedPath()` (`path.relative` + `fs.realpathSync`). Authored `1.x` `.passthrough()` records and closed `.cwsave.json` / `CW1.` / HTTP / sidecar inputs reject `__proto__`, `constructor`, and `prototype` at all depths. Studio mutations and `/api/stage` WS upgrades verify per-boot CSPRNG `X-Charter-Token` via SHA-256 + `crypto.timingSafeEqual` plus loopback `Origin` checks. Both Studio and Player enforce strict CSP (`default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'`, `0` violations across Chromium, Firefox, and WebKit).
6. **Bounded Parsers & Write-Only PKZIP:** `.spz` (`<= 96 MiB`), streaming binary-LE `.ply` (`<= 256 MiB`, `429` single-flight mutex, `30 s` `408` timeout), COLMAP poses (`<= 16 MiB`), `.cwbundle.tgz` (`128 MiB` compressed / `256 MiB` decompressed gzip-bomb caps, regular files only, SHA-256 verified), `.cwsave.json` (`<= 512 KiB`), `CW1.` (`<= 64 KiB` compressed), and strictly **write-only** PKZIP export (`src/server/zip-writer.ts`).

---

## Honest Trust & Verification Matrix

| Control / Gate | Verified Status | How It Is Checked |
| :--- | :--- | :--- |
| **OpenSSF Best Practices `#17933`** | **`Passing 100%` · `Silver 98%`** | Verified live on `bestpractices.dev/projects/17933` (remaining Gold items are multi-org bus-factor milestones documented in `GOVERNANCE.md`) |
| **OSPS Baseline** | **L1 `100%` · L2 `100%`** | `OSPS-BR-07.02` credential policy, `OSPS-VM-05` SCA/SLA governance, `THIRD_PARTY_NOTICES.md`, offline CycloneDX SBOM, SHA-pinned `dependency-review.yml` |
| **Immutable Releases & Scorecard** | **Consecutive Immutable Releases** | Atomic draft-publish GitHub Immutable Releases (`isImmutable: true`), `Pinned-Dependencies`, `Fuzzing`, `SAST`, `Vulnerabilities`, `CI-Tests`, `Packaging`, `Token-Permissions` |
| **Static Analysis (CodeQL)** | **`0` open alerts** | `0` open alerts across `actions`, `javascript-typescript`, and `python` workflows |
| **Unit, Contract & Coverage Gate** | **`429` Vitest (`65` suites) + `26` py · `91.41%` / `80.82%` V8** | Hard `90% / 80%` CI thresholds plus `@dogfood-lab/atlas@1.29.0` 13-part boundary enforcement, clean-room `skipLibCheck: false` `.d.ts` compilation (Browser + NodeNext), and `localeCompare` source-guard ban |
| **Property-Based Fuzzing & Daily Soak** | **`13` `fast-check` Suites + 7-Day `soak.yml`** | Direct suites under `test/fuzz/*.fuzz.test.ts` (`250` runs/PR, `600` daily UTC soak with `CW_FUZZ_SEED`, `5,000` weekly), `1,000`-payload adversarial parser DoS soak (`scripts/run-soak-checks.mjs`), and `500`-session `--expose-gc` memory-leak & determinism soak (`< 32 MiB`) |
| **4-Runtime Parity & WCAG 2.1 AA CI** | **`80` dual-theme audits · `0` violations across Chromium · Firefox · WebKit · Node** | Byte-exact `stateHash` + bidirectional `CW1.` parity across Node, Chromium V8, Firefox SpiderMonkey, and macOS WebKit JSC + `80` (`50` Studio/Player + `30` `dark`/`light` Handbook/Landing) `axe-core` audits |
| **Reproducible Build & Attestations** | **`REPRODUCIBLE_BUILD_OK`** | Cross-platform `scripts/verify-reproducible-build.mjs` across `dist/` and `npm pack`; Node 24 OIDC `npm publish --provenance`, `SHA256SUMS`, and Sigstore attestations |
| **Multi-Org Gold Governance** | **Open milestone** | Single maintainer organization (bus factor `1`); multi-maintainer governance path documented openly in `GOVERNANCE.md` |

---

## Verify a Release Yourself

```bash
# 1. Verify npm registry signatures & OIDC provenance
npm audit signatures

# 2. Verify GitHub Release Sigstore SLSA build provenance (replace version for @latest 0.12.0 or @next 1.0.0-rc.2)
gh attestation verify charter-worlds-1.0.0-rc.2.tgz --repo charter-worlds/charter-worlds
gh attestation verify charter-worlds-1.0.0-rc.2.sbom.cdx.json --repo charter-worlds/charter-worlds

# 3. Verify SHA-256 release checksums
sha256sum -c SHA256SUMS

# 4. Reproduce the build locally from git HEAD across two isolated temp directories
node scripts/verify-reproducible-build.mjs
```

---

## Reporting a Vulnerability

Please report security vulnerabilities privately via **[GitHub Private Vulnerability Reporting](https://github.com/charter-worlds/charter-worlds/security/advisories/new)** rather than opening a public issue. Private Vulnerability Reporting notifies maintainers directly with confidential CVE coordination and follows the response timelines documented in [`SECURITY.md`](https://github.com/charter-worlds/charter-worlds/blob/main/SECURITY.md) (`48 h` acknowledgment, `7 d` triage, `30 d` fix target).
