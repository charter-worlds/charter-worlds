---
title: Studio & Play Mode Guide
description: Streaming 256 MiB .ply compaction, SplatTransform alignment, COLMAP pose import & captureEnvelope, shader depth fog & AABB crop, frustum-fan 10 cm WalkGrid bounds, 3D doorways & hotspots, mobile touch Web Player, and Sidecar Play Mode.
sidebar:
  order: 2
---

## Authoring Towns, Rooms & Exits

The left **Town & Room Graph** pane manages towns, rooms, and directed/bidirectional exits. All controls, tabs, SVG graph nodes (`Enter`/`Space`), and dialogs (`Escape` dismissal) meet **WCAG 2.1 AA** standards (`50` automated `@axe-core/playwright` checks in CI).

## Normalizing Real-World 3DGS Scans (`SplatTransform` & `FLAG_ANTIALIASED`)

Real `.spz` and `.ply` files from different capture tools disagree on up-axis, scale, and floor elevation. In **RoomInspector → Anchors → Transform & Alignment**, Charter Worlds normalizes any scan non-destructively at 60 FPS without modifying your `.spz`/`.ply` bytes:

| Basis Preset | Creator Tools | Proper Rotation (`det = +1`) |
|---|---|---|
| `opengl-y-up` | `.SPZ` / Scaniverse / World Labs / Three.js | Identity (`I_3`) |
| `opencv-y-down` | `.PLY` / COLMAP / PostShot / Brush / Polycam | `180°` around X (`diag(1, -1, -1)`) |
| `z-up` | Blender / Nerfstudio / CloudCompare | `-90°` around X (`(x,y,z) → (x,z,-y)`) |

- **`[Auto-Center & Floor]`:** Filters low-alpha sky/stairwell floaters (`alpha >= 0.20`), centers X/Z on the 10th–90th percentile, snaps the central-60% 5th-percentile floor to `y = 0`, places `spawnPose` at eye height (`1.65 m`), and sizes `moveRadiusMeters` automatically.
- **Geometry Lock (`[x] Keep entry poses & portals locked to geometry`):** Adjusting `SplatTransform` after placing `entryPoses` or `portalAnchors` applies the rigid similarity delta `ΔM = M_new * M_old⁻¹` (deriving updated `yawDeg` from the rotated horizontal forward vector) so doorways stay pinned to their frames even across `180°` axis flips.
- **SPZ `FLAG_ANTIALIASED`:** Niantic `.spz` files flagged antialiased automatically apply Mip-Splatting 2D covariance alpha compensation in the WebGL2 vertex shader to eliminate fuzzy distant halos.
- **Streaming 256 MiB `.ply` Auto-Compaction:** Uploading large binary-LE `.ply` captures (up to `256 MiB`, including SH3 Brush/PostShot exports with `f_rest_0..44`) streams through `src/server/splat-stream-ingest.ts` using progressive typed-array slabs without full-file buffering, strips unused higher-order SH bands on the fly, normalizes `RDF -> RUB` (`C = diag(1, -1, -1)`), and compacts into canonical `.spz` v3 (`~14x` smaller).
- **COLMAP Pose Import & `captureEnvelope`:** Click **`[Import COLMAP Poses]`** (`POST /api/projects/:id/rooms/:roomId/import-poses`) with a COLMAP `images.bin` / `images.txt` or `capture.json` file (`<= 16 MiB`) to derive the room's `captureEnvelope` (`360-room` or `front-hemisphere` arc bounds + `camera0Pose`), snap immediately via **`[Spawn at Camera 0]`** or **`[Spawn at Room Centroid]`**, and toggle Studio's soft **`Lock yaw to capture cone`** guard when authoring front-hemisphere scans. `captureEnvelope` stays rigidly co-transformed whenever `SplatTransform` is edited.
- **Atmosphere & Grading + World-Space AABB Crop Box:** Inside `SplatTransformPanel`, tune live 60 FPS `Exposure` (`0.25–4.0×`), RGB `Tint`, `Fog Color`, and exponential `Fog Density` (`0–0.5`, applied strictly before alpha premultiplication in `#version 300 es` WebGL2 and mirrored in Canvas2D fallback), or enable the world-space AABB Crop Box (`Min/Max X/Y/Z`) to cull distant floaters in both the viewport and `WalkGrid` extraction.

## Walkable Bounds (`WalkGridPanel`) & Binary `room.collision.glb`

Under **RoomInspector → Anchors → Walkable Bounds (10 cm 2.5D WalkGrid)**:

- Click **`[Compute Walkable Bounds]`** to extract a ceiling-immune (`[+0.30, +1.75 m]` headroom clearance) 10 cm 2.5D floor heightfield from the active 3DGS room (`src/shared/walk-grid.ts`), preview it in the 2D top-down canvas, and immediately activate sliding-capsule wall containment and smooth step climbing in both Studio and the standalone Web Player.
- For `front-hemisphere` rooms with an imported `captureEnvelope`, `WalkGrid` automatically intersects walkable cells with the oriented front-hemisphere frustum fan and carves a `0.55 m` clearance disc around Camera 0 so visitors never walk behind the uncaptured rear void.
- Add **Blocker Box** overrides (for mirrors or glass partitions) or **Walk Bridge** overrides (for sparse scan thresholds), snap trapped spawns to clear floor, and click **`[Download .collision.glb]`** to save the standalone binary glTF 2.0 collision + spatial marker mesh directly.
- Editing `SplatTransform`, the AABB Crop Box, or `captureEnvelope` automatically flags the `WalkGrid` stale via `sourceTransformHash` so collision never silently drifts out of alignment.

## In-World 3D Doorway Portals, 3D Characters & Interactive Hotspots

Under **RoomInspector → Anchors** (`SplatTransformPanel`, `PortalAuthoringPanel`, `CharacterAuthoringPanel`, `HotspotAuthoringPanel` + `PropMachineAuthoringPanel`) and **Cast & Rules** (`DialogueAuthoringPanel`, `ItemsAndQuestsPanel`):

- **3D Characters & Dilated WebP Standees (`CharacterAuthoringPanel`):** Click **`[Place Character Ahead]`** to place any room occupant `2.0 m` ahead of the camera with foot `Y` snapped automatically to `sampleWalkGridFloorY()`, facing the player, with configurable solid collision radius (`0.30 m` default) and talk radius (`1.8 m`). Upload PNG/WebP/JPEG standee art (`1-dir cutout`, `4-dir`, or `8-dir` turnaround strip) tagged with SPDX license provenance (`CC0-1.0`, `CC-BY-4.0`, `MIT`, `Apache-2.0`, `CC-BY-NC-SA-4.0`, etc.): `sprite-codec.ts` dilates opaque RGB into transparent borders on **straight RGBA** (`premultipliedAlpha: false`, preventing double-premultiply dark halos in WebGL2) and compresses strictly `<= 128 KiB`. Placed characters rigidly co-transform with `SplatTransform` updates and render live via bucket-interleaved WebGL2 `TEXTURE_2D_ARRAY`.
- **Multi-State 3D Props & `prop-strip` Sheets (`PropMachineAuthoringPanel`):** On any 3D pinned hotspot, enable a **Prop State Machine** (`states[]` with `visible`, `spriteLayerIndex`, dynamic `collisionRadiusMeters`, and `transitions[]` with item/flag requirements, consumption, rewards, and skill checks) and upload a `1–8` frame `prop-strip` WebP sheet (`<= 128 KiB`, `widthPx % frameCount === 0` aligned automatically) for live WebGL2 preview and interactive runtime state swaps.
- **Branching Dialogues, Bartering, Items, Quests & Voice Stems (`DialogueAuthoringPanel`, `ItemsAndQuestsPanel`):** Toggle **`Enable in-browser RPG runtime & dialogue drawers`**, author items (consumables, `unique`, supply, starting bag) and multi-stage quests (`activeFromStart`, `flag-set`/`item-acquired`/`zone-entered`/`prop-state-changed` triggers, counted progress, rewards), wire quantity-aware `has-item` (`minCount`), transactional merchant `barter-swap` (`maxPurchases`), and `@mcptoolshop/roll` dice checks on dialogue choices, upload pre-baked `.wav`/`.mp3` voice stems (`<= 512 KiB`, auto-normalized to `-18 LUFS` for `.wav`) with inline WebAudio preview, or copy ready-to-run `charter-worlds bake-voices` CLI commands. Studio Play Mode runs zero-external-clone in-process `@ai-rpg-engine/*@4.1.0` with parity `Bag`, `Quests`, `Prop Choice`, and `Saves` drawers.
- **3D Doorway Portals:** Click **`[Place Portal Ahead]`** to drop a doorway anchor in front of your camera (`[X, Y, Z]` fine-tune nudges, trigger radius `0.25–3.0 m`, `Walk-through` toggle, and optional `requiresFlag` / `lockedMessage` progression gating). Locked doorways enforce a `1.20 m` deadband and play a subtle latch sound + `aria-live="polite"` narration when approached.
- **3D Interactive Hotspots & Discovery Flags:** Pin any room interactable into 3D space (`hotspotAnchors[interactableId]`, rigidly co-transformed by `SplatTransform` `ΔM`), choose an `iconKind` (`inspect` / `clue` / `key` / `lore`), write plain-text `inspectText`, and optionally grant `setsFlag` or gate visibility with `requiresFlag`. Unpinned or 2D-room clues render cleanly as `[Inspect]` chips in the Player footer.
- Walking toward an armed unlocked portal (`PortalTriggerGuard`: `0.75 m` trigger, `1.20 m` re-arm deadband, `movedSinceEntry >= 0.15 m`, forward dot-product check) or clicking the projected `<button>` plaque triggers a smooth `140 ms` fade-out + `62°→58°` step-in FOV nudge (disabled under `prefers-reduced-motion`), swaps cached WebGL2 textures in `< 15 ms`, and fades back in (`180 ms`) with a soft `foley-synth` threshold step.

## 5-Pass Town Audit, `.cwbundle.tgz` & Standalone Web Player Immersion

- **5-Pass Polynomial Town Audit:** Click **`Town Audit`** in Studio (or run `charter-worlds bundle inspect <file>`) to statically verify reachability across rooms, discovery flags, item supply lattices, Tarjan SCC irreversible prop sinks, pessimistic non-retryable RNG gates, and WalkGrid solid-occupant clearances (`DISCONNECTED_ROOM`, `MISSING_FLAG_PRODUCER`, `CIRCULAR_FLAG_SOFTLOCK`, `ORPHAN_OCCUPANT_ANCHOR`, `DEAD_DIALOGUE_NODE`, `OCCUPANT_BLOCKS_WALKGRID_PATH`) alongside baked 3DGS coverage, 3D character counts, anchor staleness, and `NC — Non-Commercial` (`CC-BY-NC-SA-4.0`) vs. `Commercial OK` (`Apache-2.0`/`MIT`/`CC0-1.0`) asset licenses across anchors, splats, and standee sprites.
- **Immersive `26.68 KiB` Core Standalone Web Player (`dist/player/`):** Export via **`Export Web Player (.zip)`** or `charter-worlds export player <project-id | init-dir> --out ./dist-player --zip ./itch.zip` for a zero-React player (`<= 27.5 KiB` core gz9; lazy `5.20 KiB` standee pass; lazy `122.03 KiB` browser-pure RPG chunk omitted completely on pure non-RPG walkthroughs) featuring `WalkGrid` wall + solid-NPC/prop circle-slide containment, opaque sandboxed iframe support, 2D DDA LOS pin dimming, soft capture-cone yaw clamping, mobile `44x44` px touch pad (`touch-action: none`), shader depth fog/grading, AABB crop, WCAG 2.1 AA Encounter HUD + 5-slot equipment loadout + Disposition Pill, 4-tier sandboxed saves (`IndexedDB` -> `localStorage` -> `.cwsave.json` -> `CW1.` codes, zero storage touches on walkthrough/`ephemeral` worlds), WebAudio voice playback with ambient ducking, RPG stingers & single-announce WCAG captions, and:
  - **XSS-Safe Lore Cards & `Clues X/Y` Counter:** Non-blocking `textContent`-only inspection cards, in-memory discovery flags, and 1-click **`[Reset]`**.
  - **Fog-of-War SVG Town Map (`M`):** Lightweight pure SVG drawer (`<= 90` LOC) showing visited rooms, current-room ring, dashed `?` direct neighbors, and dashed locked doorways.
  - **Opt-In FPS Pointer-Lock (`L`) + Center Reticle (`E`):** Toggle mouse-look with graceful sandboxed-iframe fallback, aim at nearby 3D plaques/hotspots (reticle tie-breaking), and press `E` to interact or dismiss Lore Cards without triggering Chromium's `Esc` re-lock cooldown.
  - **Quality Presets, `#room=` Deep-Links & Acoustic Foley:** Switch `Low (64k)` / `Standard (262k)` / `High (524k)` live (`cache.clear()`), jump straight to allowlisted `#room=<id>` hashes, and hear smooth `0.35 s` `BiquadFilterNode` room transitions (`open-air`, `stone-hall`, `hearth`, `crypt`).
- **Commercial License Guard:** Both `.cwbundle.tgz` and static Web Player exports enforce identical `--commercial-only` (fail on NC assets / HTTP `409`) and `--strip-nc` (omit NC assets cleanly into `omittedAssets[]`) gates.

## 4-Tier Hybrid Anchors, Open-Source Workers & Play Mode

- **4-Tier Anchors:** `variant-directional` > `variant-state` > `entry-directional` > `$0` zero-ghost `architectural` > `canonical`, compressed beneath `44,000` bytes via server-side `sharp`.
- **Open-Source Worker (`ws://127.0.0.1:8090`):** Probe via topbar **`Worker Probe`** (`GET /api/worker/probe`) without disturbing active CUDA state.
- **Play Mode (`@ai-rpg-engine/sidecar`):** Exports canonical `sha256:` split packs and runs allowlisted LSP stdio JSON-RPC turns alongside baked 3DGS or live streaming stages.
