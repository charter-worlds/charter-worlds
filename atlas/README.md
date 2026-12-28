# charter-worlds: how it works

Mapped at 2026-12-28 from commit b65e125 by Atlas 1.29.0.

## What this is

Local-first 3DGS & Living Worlds authoring studio, CLI baker, standalone WebGL2 player, and multi-engine exporter (written by a person)

14 parts, mostly TypeScript (185 files), Python (10), JavaScript (7), CSS (4), Astro (2) and HTML (2). Work enters through 10 doors; the busiest is CI, which reaches 10 parts. It publishes a package to npm, chosen by the tag. It deploys a site to GitHub Pages. People run charter-worlds.

## What changed since 2026-12-26 (63bd5e6)

- CI now also runs test/canon-contract.test.ts.
- Release now also runs test/canon-contract.test.ts.
- charter-worlds now also runs schemas/canon-contract.v1.schema.json and src/shared/canon-contract.ts.
- schemas is a new part, drawn from `schemas/**`.
- 5 files added, 1 removed and 23 changed content, across 8 parts.

## What comes in

1. **CI.** On a pull request; on a push to main; or by hand. Runs bench/colab/run_eval.py, scripts/verify-reproducible-build.mjs, scripts/verify-site-docs.mjs and 185 more; checks eslint.config.mjs, scripts/, test/ and 1 more.
2. **Release.** When a tag matching `v*` is pushed; or by hand. Runs scripts/generate-prod-sbom.mjs, scripts/verify-reproducible-build.mjs, scripts/verify-site-docs.mjs and 183 more; checks eslint.config.mjs, scripts/, test/ and 1 more.
3. **Stabilization Soak.** On a schedule (`17 7 * * *`); or by hand. Runs scripts/run-soak-checks.mjs, scripts/verify-reproducible-build.mjs, scripts/verify-site-docs.mjs and 130 more.
4. **Deploy site to GitHub Pages.** On a push to main touching 19 paths; or by hand. Runs scripts/overlay-pages-demo.mjs, scripts/verify-site-docs.mjs, src/server/cli.ts and 116 more.
5. **Fuzz.** On a schedule (`17 5 * * 0`), Sunday at 05:17 UTC; or by hand. Runs test/fuzz/importers-and-paths.fuzz.test.ts, test/fuzz/living-worlds.fuzz.test.ts, test/fuzz/portal-guard.fuzz.test.ts and 10 more.
6. **CodeQL.** On a pull request to main; on a push to main; on a schedule (`37 6 * * 1`), Monday at 06:37 UTC; or by hand. Runs no file this map can see.
7. **Dependency Review.** On a pull request. Runs no file this map can see.
8. **OpenSSF Scorecard.** On a `branch_protection_rule` event; on a schedule (`29 17 * * 5`), Friday at 17:29 UTC; or by hand. Runs no file this map can see.
9. **charter-worlds** (the package's entry, not published from here, from package.json). Loads src/shared/schema.ts, src/server/studio-server.ts, src/shared/canon-contract.ts and 2 more.
10. **charter-worlds** (a command people run, from package.json). Runs src/server/cli.ts.

## What happens through CI

1. The workflow runs bench/colab/run_eval.py and bench/colab/test_bench_cpu.py in bench, scripts/verify-reproducible-build.mjs and scripts/verify-site-docs.mjs in scripts, src/server/cli.ts in server, 67 files in test, vite.config.ts and vite.player.config.ts in the repository root, and 114 files in 2 more places; it checks eslint.config.mjs and vitest.config.ts in the repository root, scripts/ in scripts, and test/ in test.
   1. Inside src/server/cli.ts, `runCli` does, in order:
      1. `auditProjectWorkspace`
      2. `includes` (shared)
      3. `inspectColmapDir`
      4. `bakeProjectVoices`
      5. `isBakePreset`
      6. `normalizeColabBakeConfig`
      7. `bakeRoomLocal`
      8. `project-init.ts` (3 steps)
   2. Or, when `!(SPDX_ASSET_LICENSES as readonly string[]).includes(trimme…`, `runCli` does `join` (shared) instead.
   3. Or, when `importSpriteCmd`, `runCli` does `getProject` (ProjectStore), `sortDirectionalFramePaths`, `stitchTurnaroundFramesToPng`, `saveOccupantSprite` (ProjectStore) and `saveHotspotSprite` (ProjectStore) instead.
   4. Or, when `doctorCmd.colab`, `runCli` does `normalizeColabBakeConfig` and `runColabBakeDoctor` instead.
   5. `runCli` returns early 4 more ways.
   6. **`bakeTownColab`** runs, in order: `validateBakeInput`, `inspectColmapDir`, `ingestSplatStream`, `decodeSplatBytes` (shared) and `extractWalkGrid`.
   7. **`bakeRoomColab`** runs, in order: `validateBakeInput`, `validateBakeInput`, `inspectColmapDir`, `ingestSplatStream`, `decodeSplatBytes` (shared) and `extractWalkGrid`.
   8. **`bakeTownLocal`** runs, in order: `inspectColmapDir`, `ingestSplatStream`, `decodeSplatBytes` (shared) and `extractWalkGrid`.
   9. **`bakeRoomLocal`** runs, in order: `inspectColmapDir`, `ingestSplatStream`, `decodeSplatBytes` (shared) and `extractWalkGrid`.
   10. Inside test/e2e/studio-smoke.pw.ts, `run` does, in order:
      1. `synthesizeDeterministicSpeechWav` (server)
      2. `decodeSafeUstar`
      3. `synthesizeDeterministicSpeechWav`
      4. `saveVoiceStem` (ProjectStore)
      5. `decodeClipboardSaveCode` (shared)
      6. `create`
      7. `decodeClipboardSaveCode`
      8. `create`
   11. **`decodeClipboardSaveCode`** (shared) runs, in order: `computeCanonicalStateHash` and `sampleWalkGridFloorY`.
   12. **`decodeClipboardSaveCode`** (shared) runs, in order: `computeCanonicalStateHash` and `sampleWalkGridFloorY`.
2. It runs git.

## Who reads the results

CI writes nothing this map can see.

## The other doors

**Release** runs scripts/generate-prod-sbom.mjs, scripts/verify-reproducible-build.mjs, scripts/verify-site-docs.mjs and 183 more, checks eslint.config.mjs, scripts/, test/ and 1 more, runs git, publishes a package to npm, chosen by the tag, creates a GitHub release, and uploads files to the release.

**Stabilization Soak** runs scripts/run-soak-checks.mjs, scripts/verify-reproducible-build.mjs, scripts/verify-site-docs.mjs and 130 more, and runs git.

**Deploy site to GitHub Pages** runs scripts/overlay-pages-demo.mjs, scripts/verify-site-docs.mjs, src/server/cli.ts and 116 more, and deploys the site on main.

**Fuzz** runs test/fuzz/importers-and-paths.fuzz.test.ts, test/fuzz/living-worlds.fuzz.test.ts, test/fuzz/portal-guard.fuzz.test.ts and 10 more, and reaches adapters, server and shared.

**CodeQL** runs no file this map can see and scans code with CodeQL.

**Dependency Review** runs no file this map can see and reviews dependency changes.

**OpenSSF Scorecard** runs no file this map can see and uploads a SARIF report to code scanning.

**charter-worlds** (the package's entry, not published from here, from package.json) loads src/shared/schema.ts, src/server/studio-server.ts, src/shared/canon-contract.ts and 2 more, and reaches adapters.

**charter-worlds** (a command people run, from package.json) runs src/server/cli.ts and reaches adapters and shared.

## What breaks what

- **shared** is imported by 6 parts (adapters, bench, client, player, scripts, server), and by 1 more only from tests, is run as a child process by 1 part (scripts), and sits on the path of 7 doors.
- **adapters** is imported by 3 parts (client, server, shared), and by 1 more only from tests, is run as a child process by 1 part (scripts), and sits on the path of 7 doors.
- **server** is imported by 1 part (adapters), and by 1 more only from tests, is run as a child process by 1 part (scripts), and sits on the path of 7 doors.
- **client** is imported by 1 part (player), and by 1 more only from tests, is run as a child process by 1 part (scripts), and sits on the path of 4 doors.
- **player** is imported by 1 part (client), and by 1 more only from tests, is run as a child process by 1 part (scripts), and sits on the path of 4 doors.
- **the repository root** is run as a child process by 1 part (scripts) and sits on the path of 4 doors.
- **scripts** is imported only from tests, by 1 part (test), and sits on the path of 4 doors.
- **bench/colab/eval-matrix.json** is written by bench and read by .github and bench, and by 1 test; a hand edit reaches every reader.

## What tends to change together

- **src/client/components/stage/StudioDialogueDrawer.tsx** and **src/player/dialogue-drawer.ts** changed together in 5 of 6 commits, and the client part and the player part import each other.
- **bench/colab/gpu_iris.py** and **bench/colab/gpu_zing.py** changed together in 5 of 7 commits, inside the bench part.
- **src/client/components/inspector/AnchorsTab.tsx** and **src/client/components/inspector/CastRulesTab.tsx** changed together in 6 of 9 commits, inside the client part.
- **src/shared/standee-math.ts** and **src/shared/walk-grid-runtime.ts** changed together in 4 of 6 commits, inside the shared part.
- **src/client/api.ts** and **src/server/studio-server.ts** changed together in 14 of 23 commits, though neither part imports the other.

Confidence is low: fewer than 25 source files reach 10 revisions in the window.

Window: 180 days; a pair counts from 3 shared commits, since 16 source files reach 10 revisions; the floor rises to 10 when 25 do.

## What no test touches

Every code part is imported by at least one test.

## Written but never read

Every written place has a reader.

## Helpers that look duplicated

No two parts export a helper that looks alike.

## Generated, never hand-edited

- **bench/colab/eval-matrix.json** is written by bench/colab/export-matrix.ts.
- **schemas/** is written by google-labs-stitch[bot], which added every file in it.

## Hand-authored

People write .github/, docs/, fixtures/, the repository root and site/; 21 writes with paths built at run time may land here.

## Where to start

.github/workflows/ci.yml → src/server/cli.ts → src/shared/schema.ts → src/shared/art-presets.ts

Read those in order to follow one pull request end to end.

## What this map cannot see

- 10 imports could not be resolved: `bench/colab/test_bench_cpu.py` imports a path built at run time; `scripts/run-soak-checks.mjs` imports a path built at run time; `scripts/verify-site-docs.mjs` imports a path built at run time, twice; and 6 more.
- 21 writes and 43 reads use paths built at run time and are not named here.
- 75 writes and 115 reads go to a path their caller passes, not to this repository.
- 10 writes and 24 reads go to a temporary directory, not to this repository.
- 15 writes go to the directory the command is run in (artifacts/, bundle_out/, eval_summary.json and 4 more places) or a path their caller passes, not to this repository.
- 5 reads go to the directory the command is run in, not to this repository.
- 57 commands are built at run time and not followed, 45 of them in tests.
- Statistics confidence is low: fewer than 25 source files reach 10 revisions in the window.

Regenerate with `npx --yes @dogfood-lab/atlas map`.
