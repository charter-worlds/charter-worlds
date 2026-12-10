---
title: Studio & Play Mode Guide
description: Authoring rooms, managing 4-tier hybrid anchors, probing local GPU workers, and running @ai-rpg-engine/sidecar Play Mode.
sidebar:
  order: 2
---

## Authoring Towns, Rooms, and Exits

The left **Town & Room Graph** pane lets you create towns, rooms, buildings, and directed room exits (`fromRoomId -> toRoomId` with compass labels and entry narration). Selecting a room opens the right **Inspector** (`Space`, `Cast & Rules`, `Anchors`, `Prompt`, `World`).

### Constraint-Charm Stylized Art Presets

Instead of brittle photorealism, Charter Worlds defaults to painterly Constraint-Charm presets tuned to stay visually coherent under world-model rollouts:

| Preset ID | Surface Feel | Default Assignment |
|---|---|---|
| `chiaroscuro-oil-impasto` | Heavy chiaroscuro palette & canvas grain | Dark fantasy / gothic / `Chapel Threshold` |
| `storybook-gouache` | Warm gouache brushwork & paper grain | Frontier towns & streets / `Harbor Crossing` |
| `tinted-ink-woodcut` | Carved ink linework & woodblock shading | Optional manual selection |
| `weathered-fresco` | Plaster mineral washes | Optional manual selection |
| `noir-charcoal-rain` | Rain-slick ink & cold highlights | Optional manual selection |

## 4-Tier Hybrid Anchors

In **RoomInspector -> Anchors**, every room supports layered `1280x720` `<= 44 KB` JPEG anchors checked in strict precedence by `resolveRoomAnchor()`:

1. **`variant-directional`** — `variantAnchors["from:<exit>@occ:<entities>|tod:<timeOfDay>"]`
2. **`variant-state`** — `variantAnchors["occ:<entities>|tod:<timeOfDay>"]`
3. **`entry-directional`** — `entryAnchors["from:<exit>"]`
4. **`architectural`** — Empty-room unpopulated fallback (`architecturalOnly: true`) activated automatically when `presentEntityIds.length === 0` so dead or departed NPCs never reappear as phantom ghosts.
5. **`canonical`** — Room default anchor (`canonicalAnchor`).

During `LIVE_BURST` walking, click **`[Pin Frame (<= 44 KB)]`** in the stage HUD to capture the current live frame through lossless server-side `sharp` compression directly into a canonical or variant slot.

## Connecting the Open-Source Worker (`ws://127.0.0.1:8090`)

Click the topbar **`Worker Probe`** badge (`GET /api/worker/probe`) to check if an open-weight worker is listening on `ws://127.0.0.1:8090`. When a worker is running:

- **Idle probe:** Connects cleanly, reads `worker.hello` without allocating CUDA tensors, and displays model ID, resolution, target FPS, and GPU name.
- **Concurrent stream probe:** While `/api/stage` owns `:8090`, probes return cached status (`busy: true`) from RAM so active video generation is never interrupted.

## Play Mode (`@ai-rpg-engine/sidecar`)

Click **`Play RPG`** in the stage toolbar to start a live deterministic sidecar session:

- Exports the current town through `buildSignedPhase2Bundle()` and verifies `packIntake.dropped === []`.
- Surfaces curated move, interact, speak, and combat chips while suppressing internal `*-tick` engine verbs.
- Translates RPG outcomes via `translateRpgEventsToVisualBeat()` into `2.0 s` cooldown-gated `stage.impulse` cues (`ImpulseCooldownGate`), keeping `inspect`/`action.rejected` in the HUD Narration Log and preserving active spoken NPC subtitles across `stage.impulse_ack`.
- Room cutovers freeze any active burst (`$0/s`) and swap instantly to the destination room's resolved anchor.
