# Contributing to Charter Worlds

Thank you for helping improve **Charter Worlds**!

---

## Prerequisites

- **Node.js:** `>= 22.0.0` (tested on Node 22 Maintenance LTS and Node 24 Active LTS)
- **Python (optional):** `>= 3.11` for offline `bench/colab` CPU dry-runs (`run_eval.py --mode local-cpu`)

---

## Local Setup & Full Verification

Run the same checks that GitHub Actions enforces on every pull request:

```bash
npm ci
npm audit --audit-level=high
npm run verify
npm run test:coverage
node scripts/verify-reproducible-build.mjs
```

To run the real headless browser WebGL2 + `@axe-core/playwright` WCAG 2.1 AA E2E smoke locally (PR CI runs all three engines — Chromium, Firefox & WebKit — on `ubuntu-24.04`, with native `macos-15` Metal WebKit in weekly/manual soak):

```bash
./node_modules/.bin/playwright install chromium firefox webkit
npm run test:e2e
npx playwright test --project=firefox
npx playwright test --project=webkit
```

To verify the optional Python Track B harness offline (`$0.00` CPU-only):

```bash
python3 -m py_compile bench/colab/*.py
python3 bench/colab/run_eval.py --mode local-cpu --max-cells 4 --work-root /tmp/cw-eval
```

---

## Development Boundaries

1. **Client/server isolation:** Never import `src/server/**`, Node built-ins (`node:fs`, `node:zlib`, `node:child_process`), or API environment variables into `src/client/**` or `src/shared/**`. `tsconfig.client.json` enforces `"types": []` and CI scans `dist/client`.
2. **Preserve runtime-sandbox controls:** Keep default server binding on `127.0.0.1`, route file paths through `resolveContainedPath()` (`src/server/path-guard.ts`), preserve timing-safe `X-Charter-Token` CSRF and loopback `Origin` checks, keep `buildSafeSubprocessEnv()` allowlisted, and keep `z.config({ jitless: true })` so strict CSP stays at `0` violations.
3. **Coverage, fuzzing & SPDX headers:** Maintain tiered zero-`jsdom` V8 coverage gates in `vitest.config.ts`: `>= 90%` statements/lines/functions and `>= 80%` branches on core (`src/{shared,server,adapters}/**/*.ts`), plus `>= 71%` statements, `>= 73%` lines, `>= 65%` functions, and `>= 59%` branches on the included pure browser/player runtime `.ts` modules (`src/{player,client}/**/*.ts`). **Client/player onboarding rule:** whenever you add unit tests for any remaining pure `.ts` module in `src/player/` or `src/client/`, add that file to `coverage.include` in `vitest.config.ts` in the same PR (keep React `.tsx` view components and WebGL browser entrypoints covered by the Playwright E2E smoke suite rather than introducing `jsdom`). Add `fast-check` fuzz properties for new parsers/importers, and include these two header lines at the top of every `.ts`, `.tsx`, and `.mjs` file:
   ```ts
   // SPDX-License-Identifier: MIT
   // Copyright (c) 2026 MCP Tool Shop
   ```
4. **No secrets, personal paths, or non-commercial model weights:** Never commit `.env` files, tokens, local home paths, or `CC-BY-NC-SA-4.0` weights / `.spz` binaries.

---

## Developer Certificate of Origin (DCO) & Licensing

Charter Worlds is licensed under the [MIT License](LICENSE) (inbound = outbound). Please sign off commits with `git commit -s` to affirm the [Developer Certificate of Origin](https://developercertificate.org/):

```text
Signed-off-by: Your Name <you@example.com>
```

---

## Good First Issue Starter Specs

Looking for a well-scoped first contribution? These three self-contained specs are ready to pick up:

1. **`.cwbundle.tgz` CLI inspection command (`charter-worlds bundle inspect <file>`):** Read `bundle-manifest.json` using `decodeSafeUstar()` in `src/server/tar-bundle.ts` without extracting to disk, and print a structured JSON or table summary of rooms, byte lengths, SHA-256 digests, and asset licenses (`Commercial OK` vs `CC-BY-NC-SA-4.0`). Add unit tests in `test/tar-bundle.test.ts`.
2. **Keyboard shortcut help sheet in Studio (`?` toggle):** Add an accessible `role="dialog"` cheat sheet in `src/client/App.tsx` documenting `WASD`, mouse look, `KeyR` spawn reset, `Escape` modal dismissal, and graph node `Enter`/`Space` navigation, verified with `@axe-core/playwright` in `test/e2e/studio-authoring.spec.ts`.
3. **SPZ v1/v2 fixture round-trip fuzz generator (`test/fuzz/splat-codec.fuzz.test.ts`):** Extend the existing `fast-check` suite with structured valid SPZ v2 binary headers (varied `fractionalBits` and SH degrees) asserting deterministic `inspectSplatBytes()` + `decodeSplatBytes()` invariants across decimation budgets.

---

## Community & Governance

- Participation follows [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- Project governance and co-maintainer onboarding are documented in [GOVERNANCE.md](GOVERNANCE.md).
