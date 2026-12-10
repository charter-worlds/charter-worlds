# Ship Gate

> No repo is "done" until every applicable line is checked.
> Checked for **charter-worlds v0.7.0**.

**Tags:** `[all]` every repo · `[npm]` published artifact · `[cli]` CLI tools

---

## A. Security Baseline

- [x] `[all]` SECURITY.md exists (report email, supported versions `0.7.x`, response timeline, attestation verification commands) — executed by `shipcheck security-docs` (2026-12-10)
- [x] `[all]` README includes threat model paragraph and Trust & Verification Matrix (data touched, data NOT touched, permissions required) — executed by `shipcheck security-docs` (2026-12-10)
- [x] `[all]` No secrets, tokens, or credentials in source or diagnostics output — executed by `shipcheck secrets` & `homepath-check.py` (2026-12-10)
- [x] `[all]` No telemetry by default — explicitly stated in `README.md` and `SECURITY.md` (2026-12-10)

### Default safety posture

- [x] `[cli|mcp|desktop]` Non-loopback host binding (`--host` != `127.0.0.1`/`localhost`/`::1`) refused without explicit `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, exit `1`) across Studio and `play` servers (2026-12-10)
- [x] `[cli|mcp|desktop]` File operations constrained via `resolveContainedPath()` (`realpathSync`), CLI-only `init` and CLI-only `bake-runner.ts` (hard module isolation verified via graph walk from `studio-server.ts`, stripped child env with `PYTHONNOUSERSITE=1`, `shell: false`, symlink/dash-prefix/executable allowlists), progressive-slab streaming `.ply` DoS caps (`256 MiB` binary-LE / `32 MiB` ASCII / `16 KiB` header / single-flight `429` / `30 s` `408`), bounded `16 MiB` COLMAP parser, enum-allowlisted RAM-streamed `/export/engine.zip`, startup-preloaded Player asset allowlist, Zod-bounded `WalkGrid` RLE + binary glTF 2.0 bounds, linear `O(n)` `slugifyId` & sanitized Studio error responses (`0` open CodeQL alerts on `main`), allowlisted sidecar env, timing-safe SHA-256 CSRF + loopback Origin + strict CSP (`0` Chromium violations), bounded `.cwbundle.tgz`/3DGS parsers, and write-only PKZIP (2026-12-10)
- [ ] `[mcp]` SKIP: charter-worlds is a local HTTP/WebSocket studio, CLI baker, static exporter, and CLI, not an MCP server
- [ ] `[mcp]` SKIP: not an MCP server (CLI emits structured JSON errors without raw stacks unless `--debug`)

## B. Error Handling

- [x] `[all]` Errors follow the Structured Error Shape: `code`, `message`, `hint`, retryable (`src/server/cli.ts`) (2026-12-10)
- [x] `[cli]` Exit codes: 0 ok · 1 user/permission/collapse error · 2 runtime/subprocess error (2026-12-10)
- [x] `[cli]` No raw stack traces without `--debug` (verified by `test/cli.test.ts` & `test/bake-runner.test.ts`) (2026-12-10)
- [ ] `[mcp]` SKIP: not an MCP server
- [ ] `[mcp]` SKIP: not an MCP server
- [ ] `[desktop]` SKIP: browser studio and static player served over HTTP, not a native desktop binary
- [ ] `[vscode]` SKIP: not a VS Code extension

## C. Operator Docs

- [x] `[all]` README is current: `v0.7.0` Local Apache-2.0 Room Baking (`doctor --bake`, `inspect colmap`, `bake`), `256 MiB` streaming `.ply` -> `.spz` v3 (`14x`), `captureEnvelope` + frustum-fan `WalkGrid`, playable Multi-Engine Runtime Glue (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs`, UE5 `PlayerStart` + tagged `TriggerBox`), `27.0 kB` Web Player + mobile touch, Scorecard `8.2` (`Signed-Releases: 9`), `#17933` `191%` (`91%` Silver), `0` CodeQL alerts, supported platforms + runtime versions (2026-12-10)
- [x] `[all]` CHANGELOG.md (Keep a Changelog format, aligned to `0.7.0`) (2026-12-10)
- [x] `[all]` LICENSE (MIT), GOVERNANCE.md, CODE_OF_CONDUCT.md, ROADMAP.md, CONTRIBUTING.md (DCO + starter specs), and SECURITY.md present (2026-12-10)
- [x] `[cli]` `--help` output accurate for Studio, `init`, `play`, `inspect colmap`, `doctor --bake`, `bake`, `export player`, `export engine`, and `bundle export|import|inspect` subcommands, options, and environment variables (2026-12-10)
- [x] `[cli|mcp|desktop]` Logging levels defined: `silent` / `normal` / `verbose` / `debug` — secrets redacted via `redactSecrets()` (2026-12-10)
- [ ] `[mcp]` SKIP: not an MCP server
- [ ] `[complex]` SKIP: no background service daemon required (`docs` provided in Starlight handbook `site/src/content/docs/handbook/` incl. `/handbook/local-baking/`)

## D. Shipping Hygiene

- [x] `[all]` `verify` script exists (`npm run verify`: ESLint + server/client/player typecheck + Vite client/player + tsc build + Vitest `195/195` + `9` `fast-check` fuzz suites + CLI `--help`), plus `test:coverage` (`90/80` gate: `92.6%` stmts / `81.5%` branches), `test:e2e` (`23` Chromium + `@axe-core/playwright` WCAG 2.1 AA audits incl. COLMAP Pose Import, WalkGrid, Atmosphere/Crop, playable Engine Packs across all 4 targets, and full 3-room `/charter-worlds/demo/` walkthrough), and `verify-reproducible-build.mjs` (2026-12-10)
- [x] `[all]` Version in manifest (`0.7.0`) matches release target `v0.7.0` — executed by `shipcheck manifest` (2026-12-10)
- [x] `[all]` Dependency scanning runs in CI (`npm audit --audit-level=high` + CodeQL + OpenSSF Scorecard + Dependabot) — executed by `shipcheck ci` (2026-12-10)
- [x] `[all]` No known high/critical vulnerabilities in root or `site/` dependency trees (`0` total audit alerts) — executed by `shipcheck deps` (2026-12-10)
- [x] `[all]` Automated dependency update mechanism exists (`.github/dependabot.yml`) (2026-12-10)
- [x] `[npm]` Published on Node 24 via OIDC trusted publishing with `--provenance`, CycloneDX SBOM, `SHA256SUMS`, SHA-pinned `actions/attest-build-provenance`, and atomic draft-publish Immutable Releases (`.github/workflows/release.yml`) — executed by `shipcheck ci` (2026-12-10)
- [x] `[npm]` Publishable package passes `shipcheck pack` (`dist/client`, `dist/player`, `dist/server`, `README*.md`, `CHANGELOG.md`, `SECURITY.md`, `LICENSE`) with `0` test/e2e files packed (2026-12-10)
- [x] `[npm]` `engines.node >= 22.0.0` set — executed by `shipcheck manifest` (2026-12-10)
- [x] `[npm]` Lockfile committed (`package-lock.json` and `site/package-lock.json`) — executed by `shipcheck manifest` (2026-12-10)
- [ ] `[vsix]` SKIP: not a VS Code extension
- [ ] `[desktop]` SKIP: not a desktop binary installer

## E. Identity (soft gate — does not block ship)

- [x] `[all]` Logo in README header (`mcp-tool-shop-org/brand/logos/charter-worlds/readme.png`) (2026-12-10)
- [x] `[all]` Translations (`polyglot-mcp`, 8 languages: en + ja/zh/es/fr/hi/it/pt-BR — updated locally via TranslateGemma 12B before merge) (2026-12-10)
- [x] `[org]` Landing page + Starlight handbook (`@mcptoolshop/site-theme`, amber accent, incl. `/handbook/local-baking/`) (2026-12-10)
- [x] `[all]` GitHub repo metadata: description, homepage (`https://charter-worlds.github.io/charter-worlds/`), topics (2026-12-10)
