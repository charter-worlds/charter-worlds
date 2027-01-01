# Ship Gate

> No repo is "done" until every applicable line is checked.
> Checked for **charter-worlds v1.2.1**.

**Tags:** `[all]` every repo · `[npm]` published artifact · `[cli]` CLI tools

---

## A. Security Baseline

- [x] `[all]` SECURITY.md exists (GitHub Private Vulnerability Reporting, supported versions `1.0.x` & `0.12.x`, response timeline, `OSPS-BR-07.02` & `OSPS-VM-05` policies, attestation verification commands) — executed by `shipcheck security-docs` (2027-01-01)
- [x] `[all]` README includes threat model paragraph and Trust & Verification Matrix (data touched, data NOT touched, permissions required) — executed by `shipcheck security-docs` (2027-01-01)
- [x] `[all]` No secrets, tokens, or credentials in source or diagnostics output — executed by `shipcheck secrets`, `identity-scan.py`, & `homepath-check.py` (2027-01-01)
- [x] `[all]` No telemetry by default — explicitly stated in `README.md` and `SECURITY.md` (2026-12-25)

### Default safety posture

- [x] `[cli|mcp|desktop]` Non-loopback host binding (`--host` != `127.0.0.1`/`localhost`/`::1`) refused without explicit `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, exit `1`) across Studio and `play` servers (2026-12-25)
- [x] `[cli|mcp|desktop]` File operations constrained via `resolveContainedPath()` (`realpathSync`), CLI-only `init`, `import-sprite`, `bake-voices`, `colab-bake`, and `bake-runner.ts` (hard module isolation verified via graph walk from `studio-server.ts`, stripped child env with `PYTHONNOUSERSITE=1`, `shell: false`, symlink/dash-prefix/executable allowlists), progressive-slab streaming `.ply` DoS caps (`256 MiB` binary-LE / `32 MiB` ASCII / `16 KiB` header / single-flight `429` / `30 s` `408`), bounded `16 MiB` COLMAP parser, enum-allowlisted RAM-streamed `/export/engine.zip`, startup-preloaded Player asset allowlist, Zod-bounded `WalkGrid` RLE + binary glTF 2.0 bounds, linear `O(n)` `slugifyId` & sanitized Studio error responses (`0` open CodeQL alerts on `main`), secret-free `GET /api/health` diagnostics, allowlisted sidecar env, timing-safe SHA-256 CSRF + loopback Origin + strict CSP (`0` violations), bounded `.cwbundle.tgz`/3DGS/save parsers, and write-only PKZIP (2026-12-25)
- [ ] `[mcp]` SKIP: charter-worlds is a local HTTP/WebSocket studio, CLI baker, static exporter, and CLI, not an MCP server
- [ ] `[mcp]` SKIP: not an MCP server (CLI emits structured JSON errors without raw stacks unless `--debug`)

## B. Error Handling

- [x] `[all]` Errors follow the Structured Error Shape: `code`, `message`, `hint`, retryable (`src/server/cli.ts`) (2026-12-25)
- [x] `[cli]` Exit codes: 0 ok · 1 user/permission/collapse/audit error · 2 runtime/subprocess error (2026-12-25)
- [x] `[cli]` No raw stack traces without `--debug` (verified by `test/cli.test.ts`, `test/bake-runner.test.ts`, & `test/wave11-features.test.ts`) (2026-12-25)
- [ ] `[mcp]` SKIP: not an MCP server
- [ ] `[mcp]` SKIP: not an MCP server
- [ ] `[desktop]` SKIP: browser studio and static player served over HTTP, not a native desktop binary
- [ ] `[vscode]` SKIP: not a VS Code extension

## C. Operator Docs

- [x] `[all]` README is current: `v1.2.1` (release candidate) live dual-360° baked *The Chapel Threshold* Living Showcase (`huggingface.co/datasets/charter-worlds/demo-showcase` @ `f2b1fdbc`), `13` permissive runtime deps (`0` React, optional `@google/genai` & `@mcptoolshop/voice-soundboard-core` peers), offline `48`-component CycloneDX SBOM, HiDPI `ResizeObserver` `26.39 KiB` (`27,026 B` gz9) standalone Web Player, multi-genre `init --genre --town`, headless `audit`, `import-sprite`, `bridge-starter-pack`, `canon import|inspect`, `bake --batch`, `bake-voices`, `87` suites / `592` Vitest tests + `30` Python bench tests (`89.63%` stmts / `80.78%` branches), 3-browser 4-runtime WebGL2 CI (`Chromium`, `Firefox`, `WebKit`), native Blender 5.3.0 import, `#17933` `Passing 100%` / `Silver 98%`, OSPS Baseline L1/L2 `100%`, `0` CodeQL alerts (2026-12-25)
- [x] `[all]` CHANGELOG.md (Keep a Changelog format, aligned to `1.2.1`) (2026-12-25)
- [x] `[all]` LICENSE (MIT), GOVERNANCE.md, CODE_OF_CONDUCT.md, ROADMAP.md, CONTRIBUTING.md (DCO + starter specs), THIRD_PARTY_NOTICES.md, and SECURITY.md present (2026-12-25)
- [x] `[cli]` `--help` output accurate across all `16` CLI subcommands and `62` flags (`init`, `audit`, `import-sprite`, `bridge-starter-pack`, `play`, `inspect colmap`, `doctor --bake`, `bake`, `bake-voices`, `export player`, `export engine`, `bundle export|import|inspect`, and `canon import|inspect`, incl. `--allow-unsolvable`) — enforced automatically by `npm run verify:docs` (2026-12-25)
- [x] `[cli|mcp|desktop]` Logging levels defined: `silent` / `normal` / `verbose` / `debug` — secrets redacted via `redactSecrets()` (2026-12-25)
- [ ] `[mcp]` SKIP: not an MCP server
- [ ] `[complex]` SKIP: no background service daemon required (`14`-page Starlight handbook provided in `site/src/content/docs/handbook/`)

## D. Shipping Hygiene

- [x] `[all]` `verify` script exists (`npm run verify`: ESLint + server/client/player typecheck + Vite client/player + tsc build + Vitest `592/592` across `87` suites incl. `18` `fast-check` fuzz suites + `verify:notices` + CLI `--help`), plus `test:coverage` (`90/80` tiered gate: `89.63%` stmts / `80.78%` branches / `88.56%` funcs / `90.90%` lines), `verify:docs` (`15` HTML pages, `14` handbook chapters, `32/32` audit codes, live GLB/manifest parity), `@dogfood-lab/atlas@1.30.0 check`, 3-browser WebGL2 Playwright E2E (`Chromium`, `Firefox` & `WebKit` on `ubuntu-24.04` + `macos-15` Metal soak, `87` dual-theme WCAG 2.1 AA axe audits), offline `scripts/generate-prod-sbom.mjs` (`48` prod components), `run-soak-checks.mjs`, and `verify-reproducible-build.mjs` (2027-01-01)
- [x] `[all]` Version in manifest (`1.2.1`) matches release target `v1.2.1` — executed by `shipcheck manifest` (2027-01-01)
- [x] `[all]` Dependency scanning runs in CI (`npm audit --audit-level=high` + SHA-pinned `dependency-review.yml` + CodeQL + OpenSSF Scorecard + Dependabot) — executed by `shipcheck ci` (2027-01-01)
- [x] `[all]` No known high/critical vulnerabilities in root or `site/` dependency trees (`0` total local audit findings) — executed by `shipcheck deps` (2027-01-01)
- [x] `[all]` Automated dependency update mechanism exists (`.github/dependabot.yml`) (2026-12-25)
- [x] `[npm]` Manual workflow configured for Node 24 via OIDC trusted publishing with `--provenance` (`--tag next` for SemVer pre-releases, preserving `@latest`), CycloneDX SBOM, `SHA256SUMS`, SHA-pinned `actions/attest-build-provenance`, and atomic draft-publish Immutable Releases (`.github/workflows/release.yml`) — executed by `shipcheck ci` (2027-01-01)
- [x] `[npm]` Publishable package passes `shipcheck pack` (`dist/client`, `dist/player`, `dist/server`, `fixtures/*`, `README*.md`, `CHANGELOG.md`, `SECURITY.md`, `THIRD_PARTY_NOTICES.md`, `LICENSE`) with `0` test/e2e files packed (2027-01-01)
- [x] `[npm]` `engines.node >= 22.0.0` set — executed by `shipcheck manifest` (2027-01-01)
- [x] `[npm]` Lockfile committed (`package-lock.json` and `site/package-lock.json`) — executed by `shipcheck manifest` (2027-01-01)
- [ ] `[vsix]` SKIP: not a VS Code extension
- [ ] `[desktop]` SKIP: not a desktop binary installer

## E. Identity (soft gate — does not block ship)

- [x] `[all]` Logo in README header (`mcp-tool-shop-org/brand/logos/charter-worlds/readme.png`) (2026-12-25)
- [x] `[all]` Translations (`polyglot-mcp`, 8 languages: en + ja/zh/es/fr/hi/it/pt-BR — updated locally via TranslateGemma on RTX 5090 before merge) (2027-01-01)
- [x] `[org]` Landing page + 14-page Starlight handbook (`@mcptoolshop/site-theme`, amber accent, zero-drift `verify:docs` gate) (2026-12-25)
- [x] `[all]` GitHub repo metadata: description, homepage (`https://charter-worlds.github.io/charter-worlds/`), topics (2026-12-25)
