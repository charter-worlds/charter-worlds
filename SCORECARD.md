# Scorecard

**Repo:** `charter-worlds/charter-worlds`
**Date:** `2026-12-09`
**Type tags:** `[all]` `[npm]` `[cli]`

## Pre-Remediation Assessment

| Category | Score | Notes |
|----------|-------|-------|
| A. Security | 7/10 | Loopback CSRF + bundle boundary existed; missing `SECURITY.md`, Threat Model, and non-loopback `--allow-*` gate; `npm audit` had 5 advisories |
| B. Error Handling | 5/10 | `src/server/cli.ts` had no flag parser, structured error shape, `--debug` gate, or secret redaction |
| C. Operator Docs | 5/10 | Basic `README.md` present; missing `CHANGELOG.md`, CLI `--help`, log-level docs, and Starlight handbook |
| D. Shipping Hygiene | 4/10 | `package.json` marked `private: true` at `0.2.0` with no compiled `dist/server/cli.js`, no `verify` script, and no CI/CodeQL/Scorecard/release workflows |
| E. Identity (soft) | 2/10 | Basic GitHub description; no brand logo, no translations, and no landing page/handbook |
| **Overall** | **23/50** | Strong core engine/tests (`34/34`), unhardened packaging & OpenSSF posture |

## Key Gaps Addressed

1. Upgraded `sharp`, `zod`, and `vitest` (+ `@vitest/coverage-v8`) to clear all 5 npm advisories (`0` vulnerabilities in root and `site/`).
2. Built compiled `dist/server/cli.js` (`charter-worlds@0.1.0` `bin`/`exports`/`files`), added `--allow-non-loopback`, structured error codes, secret redaction, `--help`/`--version`, and 4 subprocess CLI regression tests (`38/38` Vitest passing).
3. Added `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, issue/PR templates, `dependabot.yml`, SHA-pinned `ci.yml`/`codeql.yml`/`scorecard.yml`/`pages.yml`/`release.yml`, brand logo (`mcp-tool-shop-org/brand`), 8-language README translations, landing page, and 6-page Starlight handbook.

## Post-Remediation

| Category | Before | After |
|----------|--------|-------|
| A. Security | 7/10 | 10/10 |
| B. Error Handling | 5/10 | 10/10 |
| C. Operator Docs | 5/10 | 10/10 |
| D. Shipping Hygiene | 4/10 | 10/10 |
| E. Identity (soft) | 2/10 | 10/10 |
| **Overall** | **23/50** | **50/50** |
