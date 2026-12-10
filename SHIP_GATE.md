# Ship Gate

> No repo is "done" until every applicable line is checked.
> Checked for **charter-worlds v0.2.0**.

**Tags:** `[all]` every repo · `[npm]` published artifact · `[cli]` CLI tools

---

## A. Security Baseline

- [x] `[all]` SECURITY.md exists (report email, supported versions, response timeline) — executed by `shipcheck security-docs` (2026-12-09)
- [x] `[all]` README includes threat model paragraph (data touched, data NOT touched, permissions required) — executed by `shipcheck security-docs` (2026-12-09)
- [x] `[all]` No secrets, tokens, or credentials in source or diagnostics output — executed by `shipcheck secrets` & `identity-scan.py` (2026-12-09)
- [x] `[all]` No telemetry by default — explicitly stated in `README.md` and `SECURITY.md` (2026-12-09)

### Default safety posture

- [x] `[cli|mcp|desktop]` Non-loopback host binding (`--host` != `127.0.0.1`/`localhost`/`::1`) refused without explicit `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, exit `1`) (2026-12-09)
- [x] `[cli|mcp|desktop]` File operations constrained to `--data-dir` / configured workspace directories and strict CSRF + Origin validation (2026-12-09)
- [ ] `[mcp]` SKIP: charter-worlds is a local HTTP/WebSocket studio and CLI, not an MCP server
- [ ] `[mcp]` SKIP: not an MCP server (CLI emits structured JSON errors without raw stacks unless `--debug`)

## B. Error Handling

- [x] `[all]` Errors follow the Structured Error Shape: `code`, `message`, `hint`, retryable (`src/server/cli.ts`) (2026-12-09)
- [x] `[cli]` Exit codes: 0 ok · 1 user/permission error · 2 runtime error (2026-12-09)
- [x] `[cli]` No raw stack traces without `--debug` (verified by `test/cli.test.ts`) (2026-12-09)
- [ ] `[mcp]` SKIP: not an MCP server
- [ ] `[mcp]` SKIP: not an MCP server
- [ ] `[desktop]` SKIP: browser studio UI served over loopback HTTP, not a native desktop binary
- [ ] `[vscode]` SKIP: not a VS Code extension

## C. Operator Docs

- [x] `[all]` README is current: what it does, install, usage, supported platforms + runtime versions (2026-12-09)
- [x] `[all]` CHANGELOG.md (Keep a Changelog format, aligned to `0.2.0`) (2026-12-09)
- [x] `[all]` LICENSE file present (MIT) and support status documented in `SECURITY.md` (2026-12-09)
- [x] `[cli]` `--help` output accurate for all commands, options, and environment variables (2026-12-09)
- [x] `[cli|mcp|desktop]` Logging levels defined: `silent` / `normal` / `verbose` / `debug` — secrets redacted via `redactSecrets()` (2026-12-09)
- [ ] `[mcp]` SKIP: not an MCP server
- [ ] `[complex]` SKIP: no background service daemon required (`docs` provided in Starlight handbook `site/src/content/docs/handbook/`)

## D. Shipping Hygiene

- [x] `[all]` `verify` script exists (`npm run verify`: typecheck + client/server build + Vitest + CLI `--help` smoke) (2026-12-09)
- [x] `[all]` Version in manifest (`0.2.0`) matches release target `v0.2.0` — executed by `shipcheck manifest` (2026-12-09)
- [x] `[all]` Dependency scanning runs in CI (`npm audit --audit-level=high` + CodeQL + OpenSSF Scorecard + Dependabot) — executed by `shipcheck ci` (2026-12-09)
- [x] `[all]` No known high/critical vulnerabilities in root or `site/` dependency trees, and Dependabot alerts enabled — executed by `shipcheck deps` (2026-12-09)
- [x] `[all]` Automated dependency update mechanism exists (`.github/dependabot.yml`) (2026-12-09)
- [x] `[npm]` Published via OIDC trusted publishing with `--provenance` (`.github/workflows/release.yml`) — executed by `shipcheck ci` (2026-12-09)
- [x] `[npm]` Publishable package passes `shipcheck pack` (`dist/`, `README.md`, `CHANGELOG.md`, `SECURITY.md`, `LICENSE`) (2026-12-09)
- [x] `[npm]` `engines.node >= 22.0.0` set — executed by `shipcheck manifest` (2026-12-09)
- [x] `[npm]` Lockfile committed (`package-lock.json` and `site/package-lock.json`) — executed by `shipcheck manifest` (2026-12-09)
- [ ] `[vsix]` SKIP: not a VS Code extension
- [ ] `[desktop]` SKIP: not a desktop binary installer

## E. Identity (soft gate — does not block ship)

- [x] `[all]` Logo in README header (`mcp-tool-shop-org/brand/logos/charter-worlds/readme.png`) (2026-12-09)
- [x] `[all]` Translations (`polyglot-mcp`, 8 languages: en + ja/zh/es/fr/hi/it/pt-BR) (2026-12-09)
- [x] `[org]` Landing page + Starlight handbook (`@mcptoolshop/site-theme`, amber accent) (2026-12-09)
- [x] `[all]` GitHub repo metadata: description, homepage (`https://charter-worlds.github.io/charter-worlds/`), topics (2026-12-09)
