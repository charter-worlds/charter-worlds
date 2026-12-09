# charter-worlds (Phase 0)

Walkable neural room & town authoring studio built around a backend-agnostic `WorldModelAdapter` (starting with Google `genie-4` on Gemini Interactions API `v1beta`) and an explicit Phase 2 seam for `@ai-rpg-engine/sidecar`.

## Phase 0 Scope

- **Shared Contracts (`src/shared/`):**
  - `schema.ts`: Minimal `WalkWorldProject` v1 schema (`room` / `town` scale) + strict-in `@ai-rpg-engine/sidecar@3.12.0` `submitAction` validator.
  - `wf-importer.ts`: Pure one-way importer from `world-forge@5.2.0` JSON (`gridX`/`gridY`/`gridWidth`/`gridHeight`, `playerTemplate.spawnPointId -> spawnPoints[].zoneId`, exit enrichment from `zone.exits[]`, honest fidelity report).
  - `prompt-compiler.ts`: Deterministic `RoomNode -> WorldSeedPayload` compiler + linter (POV opening, physical Foley only, zero camera cuts, spectral/cinder safety sanitizer, `far away from me` + `who waits until a rule is triggered` guards).
  - `anchor-codec.ts`: `sharp`-backed `1280x720` 16:9 JPEG binary-search encoder guaranteeing `<= 46,000` bytes (under WebRTC's 64 KB SCTP ceiling) + cosine similarity & 48 kHz WAV helpers.
- **Adapters (`src/adapters/`):**
  - `world-model-adapter.ts`: Swappable world-model interface.
  - `stub-adapter.ts`: `$0.00` offline deterministic adapter for dev & CI.
- **Spend Protection (`src/server/spend-guard.ts`):**
  - Persistent spend ledger, Tier 1 Pacific-time `50 RPD` tracker, hard per-burst / per-session / `$18.00` cumulative caps.
- **Phase 0 Empirical Spike (`spike/`):**
  - `fixtures/chapel-threshold.json`: Read-only Chapel Threshold fixture (5 zones).
  - `run-spike.ts` + `exp1b-worker.ts` + `assertions/exp1-assertions.ts`: Sequential Exp 1–4 harness with `SIGKILL` worker drop + out-of-band REST `/cancel` verification.

## Quick Start ($0 Offline)

```bash
npm install
npm run typecheck
npm test
npm run spike:stub
```

## Live Genie 4 Spike (Explicit Opt-In Only)

Live runs require a paid `GEMINI_API_KEY` in `.env` (gitignored) **and** `--confirm-spend`:

```bash
# Step 1: $2.05 Kill Gate FIRST (Exp 1A clean complete + Exp 1B SIGKILL & REST /cancel proof)
npm run spike -- --backend=genie-4 --only=exp1 --confirm-spend

# Step 2: ~$12.25 Remaining Spike (only after Exp 1B passes with zero token leak)
npm run spike -- --backend=genie-4 --only=exp2,exp3,exp4 --confirm-spend
```
