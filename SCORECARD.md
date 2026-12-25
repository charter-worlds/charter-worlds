# Scorecard

**Repo:** `charter-worlds/charter-worlds`
**Date:** `2026-12-25`
**Version:** `1.0.0-rc.2` (`@next` pre-release; `@latest` `0.12.0`)
**Type tags:** `[all]` `[npm]` `[cli]`

## Pre-Remediation Assessment (v0.1.0 Baseline)

| Category | Score | Notes |
|----------|-------|-------|
| A. Security | 7/10 | Loopback CSRF + bundle boundary existed; missing `SECURITY.md`, Threat Model, and non-loopback `--allow-*` gate; `npm audit` had 5 advisories |
| B. Error Handling | 5/10 | `src/server/cli.ts` had no flag parser, structured error shape, `--debug` gate, or secret redaction |
| C. Operator Docs | 5/10 | Basic `README.md` present; missing `CHANGELOG.md`, CLI `--help`, log-level docs, and Starlight handbook |
| D. Shipping Hygiene | 4/10 | `package.json` marked `private: true` at `0.2.0` with no compiled `dist/server/cli.js`, no `verify` script, and no CI/CodeQL/Scorecard/release workflows |
| E. Identity (soft) | 2/10 | Basic GitHub description; no brand logo, no translations, and no landing page/handbook |
| **Overall** | **23/50** | Strong core engine/tests (`34/34`), unhardened packaging & OpenSSF posture |

## Key Milestones & `v1.0.0-rc.2` Dogfood Swarm Closeout

1. **Zero Advisories & Verifiable Supply Chain:** `0` vulnerabilities across root and `site/`, `13` strictly permissive runtime dependencies (`0` React, optional `@google/genai` & `@mcptoolshop/voice-soundboard-core` peers), offline `45`-component CycloneDX SBOM, `THIRD_PARTY_NOTICES.md`, `OSPS-BR-07.02` / `OSPS-VM-05` policies, and pre-release-safe Node 24 OIDC Immutable Releases (`--tag next` for `-rc.*`).
2. **12-Wave Dogfood Swarm (`swarm-1798222617-1f6d`, `210` Items Resolved, `0` CRIT / `0` HIGH Open):** Completed Health Pass Stages A–D (`160` security, humanization, WCAG 2.1 AA contrast/motion/focus-trap, and code-splitting fixes) plus the 28-feature `1.x`-compatible Feature Pass (`init --genre --town`, headless `audit`, `import-sprite` turnaround/prop-strip stitcher, local sequential `bake --batch`, `GET /api/health`, Studio `Ctrl+K` quick-jump + `25`-step undo/redo + live `StandeeTurntablePreview`, Web Player lazy `?` Help + Town Map Fast-Travel + Standard Gamepad + Combat Log, and `38` SPDX commercial/NC generator checks).
3. **Measured Verification Gates (`100%` `shipcheck audit` & `shipcheck pack`):** `429/429` Vitest tests across `65` suites (`13` `fast-check` fuzz suites) + `26/26` Python CPU bench tests, `91.41%` statement / `80.82%` branch V8 coverage, `26.39 KiB` (`27,026 B` gz9) core Web Player, `14`-page Starlight handbook (`VERIFY_SITE_DOCS_OK`), `@dogfood-lab/atlas@1.29.0` 13-part boundary enforcement (`unassigned: 0`), `SOAK_CHECKS_OK`, `REPRODUCIBLE_BUILD_OK`, and 8-language README translations.

## Post-Remediation (`shipcheck audit`: 27 Checked / 0 Unchecked / 10 Skipped — 100%)

| Category | Before | After |
|----------|--------|-------|
| A. Security | 7/10 | 10/10 |
| B. Error Handling | 5/10 | 10/10 |
| C. Operator Docs | 5/10 | 10/10 |
| D. Shipping Hygiene | 4/10 | 10/10 |
| E. Identity (soft) | 2/10 | 10/10 |
| **Overall** | **23/50** | **50/50** |
