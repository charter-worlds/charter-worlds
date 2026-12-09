# Charter Worlds

Walkable neural room & town authoring studio built around a backend-agnostic `WorldModelAdapter` (validated empirically against Google `genie-4` on Gemini Interactions API `v1beta`) with a strict Phase 2 seam for `@ai-rpg-engine/sidecar`.

## Current Status

- **Phase 0 (Complete — Unconditional GO):** 9 live `genie-4` validation sessions executed (`$13.95` / `$18.00` cap, `0` errors, `0` safety blocks). Full evidence & wire truths in [`spike/evidence/report.md`](spike/evidence/report.md).
- **Phase 1A (Complete — `$0.00` Offline Room & Town Studio):**
  - **Loopback Studio Server (`src/server/studio-server.ts`):** Strictly bound to `127.0.0.1:4310`, per-boot CSRF + Origin guard, zero raw API keys in browser, atomic `.charter.json` + `<= 44,000 B` `1280×720` JPEG anchor storage under `data/worlds/`.
  - **Offline React Studio UI (`src/client/`):**
    - Draggable 2D Town & Room Graph (`+ Room`, `+ Exit`, `+ Bldg` street ↔ interior binding).
    - 16:9 Walkable First-Person Stage (`StubWorldModelAdapter`, `24 fps`, `$0.00/s`) implementing `Live Burst + Still-Frame Freeze`, Threshold Crossing Beat warmup, Always-Active HUD Exit Plaque (`1`–`9`), `[E]/[Q]/[R]` & Cast `10× @ 150 ms` impulse ticker + Dual-Track Subtitle Card, optional procedural WebAudio Foley, and 1-click server-side `sharp` `[📌 Pin Frame (≤44 KB)]`.
    - Live Room Inspector with instant in-browser `compileRoomSeed()` + `lintWorldSeed()` + `world_setup` SCTP wire-byte meter, Hybrid (C) `canonicalAnchor` + `architecturalAnchor` slots, non-destructive `world-forge@5.2.0` re-import (preserving pinned anchors & `lockOverride`), and Phase 2 two-file export (`content-pack.json` + `stage.neural.json`).
  - **Build-Time Secret Isolation:** Separate `tsconfig.server.json` and `tsconfig.client.json` (`types: []`, `src/server/**` excluded) prevent client bundles from ever importing server credentials.
- **Phase 1B (Next):** Local Node-Owned WebSocket Relay (`Browser <--127.0.0.1 WS--> Node <--Google WS--> Genie 4`) + disk-persisted `activeInteractionId` crash rescue.
- **Phase 2 (Planned):** `@ai-rpg-engine/sidecar@3.12.0` deterministic host + Hybrid (C) dynamic room hydration.

## Quick Start (`$0.00` Offline Studio)

```bash
npm install
npm run typecheck
npm test
npm run build
npm start
# Open http://127.0.0.1:4310
```

For hot-reloading UI development alongside the local server:

```bash
# Terminal 1
npm run dev:server

# Terminal 2
npm run dev:client
# Open http://127.0.0.1:5173
```

## Phase 0 Offline Stub Spike

```bash
npm run spike:stub
```
