---
title: Spatial Studio, 3DGS Alignment & WalkGrid
description: Author towns and rooms in Studio, stream-compact 256 MiB .ply scans, normalize axes with SplatTransform and rigid geometry lock, import COLMAP poses, tune exposure/fog/crop, compute 10 cm WalkGrid collision, place 3D doorways, and 3-way re-import world-forge projects.
---

Charter Worlds Studio (`http://127.0.0.1:4310`) pairs a fast 2D **Town & Room Graph** with a live 60 FPS WebGL2 first-person viewport (`WalkableStage`) and a 5-tab **RoomInspector**. Every spatial transform, crop box, doorway, and collision override previews live in Studio and exports 1:1 to both the standalone Web Player and game engines.

---

## Town & Room Graph Authoring

The left **Town & Room Graph** pane manages multi-room connectivity:

- **Create Rooms & Exits:** Add rooms (`courtyard`, `interior-room`, `corridor`, `street`, `wilderness`), connect them with directed or bidirectional exits (`door`, `archway`, `stairs`, `street`, `gate`, `ladder`, `secret`), and designate the `startingRoomId`.
- **Keyboard & Screen-Reader Accessible:** Every SVG graph node supports `Tab`, `Enter`, and `Space`; all drawers and modals dismiss cleanly with `Escape`.
- **Live Reachability Badges:** Click **`Town Audit`** in the top bar anytime to validate reachability, locks, item supply, and licenses across the entire town (see [Town Auditor & 30-Code Catalog](../town-audit/)).

---

## Uploading & Compacting 3DGS Rooms (`.spz` & Streaming `.ply`)

Open **RoomInspector → Anchors** to attach a 3D Gaussian Splatting scan to any room (`POST /api/projects/:id/rooms/:roomId/splat`):

| Format | Max Upload Size | Handling Inside `splat-stream-ingest.ts` |
| :--- | :--- | :--- |
| **Niantic `.spz` (v1 / v2 / v3, gzip)** | `96 MiB` (`<= 10M` Gaussians, `3×` gzip cap) | Validated directly, preserves `FLAG_ANTIALIASED` Mip-Splatting flag, auto-decimates via `O(N)` opacity plan if over cap |
| **Binary-LE `.ply`** *(Brush, PostShot, Polycam, COLMAP)* | **`256 MiB`** | Streamed in progressive typed-array slabs without buffering the whole file in RAM, strips unused `f_rest_0..44` higher-order SH bands on the fly, normalizes `RDF → RUB` (`C = diag(1, -1, -1)`), and compacts into canonical `.spz` v3 (`~14×` smaller; `?compact=auto\|spz\|keep-ply`) |
| **ASCII `.ply`** | `32 MiB` | Header-bounded (`16 KiB`), converted identically to SH0 `.spz` v3 |

> **DoS & Concurrency Guards:** Streaming `.ply` ingest enforces a single-flight mutex (HTTP `429 INGEST_BUSY` if a second large upload races) and a `30 s` idle stream timeout (HTTP `408 INGEST_TIMEOUT`). SPZ v4 (Zstandard) inputs return an actionable prompt to re-export as SPZ v3 or `.ply`.

---

## Normalizing Scans (`SplatTransform` & Rigid `ΔM` Lock)

Scans from different tools disagree on up-axis, scale, and floor elevation. **RoomInspector → Anchors → Transform & Alignment** normalizes every room non-destructively at 60 FPS without rewriting your source splat bytes:

| Basis Preset | Typical Creator Tools | Proper Rotation (`det = +1`) |
| :--- | :--- | :--- |
| `opengl-y-up` | `.SPZ` / Scaniverse / World Labs / Three.js / glTF | Identity (`I_3`) |
| `opencv-y-down` | `.PLY` / COLMAP / PostShot / Brush / Polycam | `180°` around X (`diag(1, -1, -1)`) |
| `z-up` | Blender / Nerfstudio / CloudCompare | `-90°` around X (`(x, y, z) → (x, z, -y)`) |

### Key Alignment Controls

- **`[Auto-Center & Floor]`:** Filters low-alpha sky/stairwell floaters (`alpha >= 0.20`), centers X/Z on the 10th–90th percentile, snaps the central-60% 5th-percentile floor plane to `y = 0`, places `spawnPose` at `1.65 m` eye height, and computes an initial `moveRadiusMeters`.
- **Rigid `ΔM` Geometry Lock (`[x] Keep entry poses & portals locked to geometry`):** Whenever you refine `SplatTransform` after placing `entryPoses`, `portalAnchors`, `hotspotAnchors`, `occupantAnchors`, or `captureEnvelope`, Studio applies the exact rigid similarity transform `ΔM = M_new * M_old⁻¹` (updating facing `yawDeg` from the rotated horizontal forward vector). Doorways, standees, and props stay pinned to walls and floors even across `180°` basis flips.
- **SPZ `FLAG_ANTIALIASED`:** Niantic `.spz` clouds carrying header byte `14` bit `0` automatically enable Mip-Splatting 2D covariance alpha compensation in the WebGL2 vertex shader to remove distant halo blur.

---

## COLMAP Pose Import & `captureEnvelope`

Click **`[Import COLMAP Poses]`** (`POST /api/projects/:id/rooms/:roomId/import-poses`) with a COLMAP `images.bin`, `images.txt`, or `capture.json` file (`<= 16 MiB`) — or run `charter-worlds bake`, which populates `captureEnvelope` automatically:

- **Trajectory Classification:** Automatically classifies the room as `360-room` or `front-hemisphere` (recording tight `arcBoundsRub`, `maxYawDeviationDeg`, and exact `camera0Pose`).
- **One-Click Spawn Snapping:** Click **`[Spawn at Camera 0]`** to place visitors at the cleanest first-capture viewpoint, or **`[Spawn at Room Centroid]`** for centered 360° rooms.
- **Soft Capture-Cone Yaw Guard:** Toggle **`Lock yaw to capture cone`** on `front-hemisphere` scans so players cannot spin `180°` into uncaptured rear geometry.

---

## Live 60 FPS Atmosphere, Grading & AABB Crop Box

Inside **SplatTransformPanel**, refine visual cohesion and cull stray outdoor floaters in real time:

- **Exposure (`0.25–4.0×`) & RGB Tint:** Match lighting mood across separately captured rooms; baked WYSIWYG into SH0 colors on multi-engine export.
- **Exponential Depth Fog (`Fog Color` & `Fog Density` `0–0.5`):** Applied strictly **before** alpha premultiplication in `#version 300 es` WebGL2 (`fragColor = vec4(fogged * alpha, alpha)`) and mirrored in the Canvas2D fallback.
- **World-Space AABB Crop Box (`Min/Max X/Y/Z`):** Trims stray exterior splats and sky artifacts in both the WebGL2 viewport and `WalkGrid` extraction (and prunes cropped Gaussians destructively during multi-engine baking).

---

## 10 cm Ceiling-Immune `WalkGrid` & `.collision.glb`

Open **RoomInspector → Anchors → Walkable Bounds (10 cm 2.5D WalkGrid)** and click **`[Compute Walkable Bounds]`**:

1. **Ceiling-Immune Heightfield Extraction (`src/shared/walk-grid.ts`):** Filters surfels with an anisotropic pancake-safe check (`minS <= 0.25 && maxS <= 1.25`), detects walkable floor height per `10 cm` cell, and marks obstacles strictly inside human headroom (`[+0.30 m, +1.75 m]`) so vaulted ceilings and beams never block traversal.
2. **Frustum-Fan Carving (`front-hemisphere` rooms):** Automatically intersects walkable cells with the room's oriented `captureEnvelope` frustum fan and carves a `0.55 m` clearance disc around Camera 0.
3. **Guaranteed Portal Pads:** Reserves `0.90 m` clear walkable pads around placed doorway anchors so portals remain approachable.
4. **Blocker Boxes & Walk Bridges:** Paint **Blocker Box** overrides over glass partitions, mirrors, or sheer ledges, or add **Walk Bridge** overrides across sparse doorway thresholds.
5. **Stale Hash Protection (`sourceTransformHash`):** Editing `SplatTransform`, the AABB crop box, or `captureEnvelope` immediately marks the `WalkGrid` stale so collision never silently drifts out of sync.
6. **Direct Collision Export:** Click **`[Download .collision.glb]`** to export the co-registered binary glTF 2.0 `CW_Floor_Nav` + `CW_Wall_Collider` + `CW_*` marker mesh straight from Studio.

---

## 3D Doorway Portals & Progression Gating

Under **RoomInspector → Anchors → 3D Doorway Portals**:

- Walk to a physical doorframe in the viewport and click **`[Place Portal Ahead]`** (fine-tune `[X, Y, Z]`, `triggerRadiusMeters` from `0.25` to `3.0 m`, and toggle `Walk-through`).
- Set optional **`requiresFlag`** (e.g. `nave_key`) and **`lockedMessage`** to gate doors behind clues, dialogues, quests, or defeated/pacified guardians.
- At runtime, `PortalTriggerGuard` enforces a `0.75 m` walk-through trigger, `1.20 m` re-arm deadband, `>= 0.15 m` movement-since-entry guard, and forward dot-product check — preventing infinite bounce-loops on arrival. Stepping through triggers a `140 ms` fade + gentle `62° → 58°` step-in FOV nudge (automatically disabled under `prefers-reduced-motion`), swaps cached WebGL2 splats in `< 15 ms`, and fades back in (`180 ms`).

---

## 4-Tier Hybrid 2D Anchors (`<= 44 KB` JPEG)

Rooms without a baked 3DGS scan (or rooms using optional neural live streaming) resolve a deterministic 4-tier `1280×720` JPEG anchor (`src/shared/anchor-resolver.ts`), compressed server-side via `sharp` strictly beneath `44,000` bytes (safe inside WebRTC's `64 KiB` SCTP limit):

1. `variant-directional` — state-specific + entry-direction anchor (highest priority)
2. `variant-state` — state-specific anchor (e.g. lit vs unlit room)
3. `entry-directional` — vantage keyed by `fromRoomId`
4. `architectural` / `canonical` — zero-ghost base room still

Upload stills in **RoomInspector → Anchors**, or click **`Pin Frame`** in Studio to capture the live canvas straight into a room anchor slot.

---

## 3-Way Provenance-Aware `world-forge` Import & Re-Import

Charter Worlds imports real `.wfproject.json` `ProjectBundle` envelopes (`{ bundleVersion: 1, ..., project }`) and bare `WorldProject` JSON files from `world-forge` one-way without modifying your `world-forge` workspace (`POST /api/projects/import-wf`). Starter-kit `.wfkit.json` files are deliberately refused with HTTP `422` (`WF_KIT_NOT_PROJECT`) so reusable kit presets are never mistaken for authored worlds.

When your narrative or town layout evolves in `world-forge`, re-import into the **same Charter Worlds project** to perform a **3-way provenance-aware merge with deletion review**:

- **Source & Baseline Provenance (`sourceProjectId`, `sourceRoomIds`, `provenance.*.baseSha256`):** Re-importing rejects wrong-source files by default (`HTTP 409 WF_SOURCE_MISMATCH`), records honest `worldForgeVersion` (`project.schemaVersion` or `'unversioned'`), and tracks SHA-256 baselines across dialogues, items, quests, and occupants.
- **Studio-Room & Spatial Asset Preservation:** Re-importing preserves rooms authored directly inside Charter Worlds Studio (along with their Studio exits), `artPresetId` + `artDirectionPrompt`, and all surviving rooms' baked `.spz`/`.ply` splats, `SplatTransform` calibrations, `WalkGrid` data, `portalAnchors`, `hotspotAnchors`, `occupantAnchors`, 2D anchors, and locked prompt overrides.
- **Blocking Deletion Review (`HTTP 409 WF_REIMPORT_DELETION_CONFIRM_REQUIRED`):** If an upstream `world-forge` update deletes or renames a room that carries pinned anchors, a baked splat, a locked prompt override, or Studio-edited occupants, Charter Worlds halts and lists `droppedRoomsWithAssets` until `confirmDropRemovedRooms: true` is explicitly confirmed — accompanied by an itemized `FidelityReport` (`kept`, `simplified`, `dropped`).
