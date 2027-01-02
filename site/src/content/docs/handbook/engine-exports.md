---
title: Multi-Engine Export Guide (Godot 4 · Unity 6 · UE5 · glTF)
description: Export co-registered SH0 3DGS splats, frozen cw_schema_version 1.0 room.collision.glb with exact CW_* snake_case extras, camelCase world.cw.json manifests, sprites, -18 LUFS voices, and zero-plugin trigger scripts for Godot 4, Unity 6, Unreal Engine 5, and glTF 2.0 / Blender 5.3.
---

Charter Worlds turns any aligned `.spz`/`.ply` room or multi-room Living World into a **playable, co-registered game-engine asset pack** containing:

1. Destructively normalized **SH0-honest splats** (`.spz` v3, COLMAP `.ply`, or Khronos `KHR_gaussian_splatting` `.splat.glb`),
2. Deterministic binary glTF 2.0 **`room.collision.glb`** meshes stamped **`cw_schema_version: "1.0"`** with co-registered `CW_*` markers,
3. **`world.cw.json`** (`formatVersion: 1`, `cwSchemaVersion: "1.0"`) carrying full spatial, RPG, equipment, quest, and voice manifests,
4. Declared straight-RGBA WebP **`sprites/*`**, offline-baked `-18 LUFS` **`voices/*`**, and optional **`rpg/content-pack.json`**,
5. Zero-third-party-plugin editor + runtime trigger scripts and an inline **`IMPORT.md`**.

> **Zero-Plugin Trigger Boundary:** Every exported collision mesh and runtime trigger script (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs`, `import_charter_world.py`) uses strictly built-in engine APIs with zero third-party plugin imports. Rendering the companion 3DGS splat uses your chosen engine-side Gaussian Splat renderer plugin — or use `--target gltf` for ratified `KHR_gaussian_splatting` `.splat.glb` viewers such as **Blender 5.3+**.

---

## One-Click CLI & Studio Export

```bash
# Godot 4 (.ply RDF meters + .collision.glb + EditorScenePostImport + CharterRoomController.gd)
charter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only

# Unity 6 (.spz v3 RUB meters + .collision.glb + CharterWorldSetup.cs + CharterRoomTriggers.cs)
charter-worlds export engine ./my-world --target unity --zip ./unity-pack.zip --commercial-only

# Unreal Engine 5 (.ply COLMAP RDF meters + alpha<0.02 TSR prune + import_charter_world.py)
charter-worlds export engine ./my-world --target ue5 --out ./ue5-pack --commercial-only

# glTF 2.0 KHR_gaussian_splatting (.splat.glb + .collision.glb, zero-offset Identity)
charter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only
```

Inside Studio (`127.0.0.1:4310`), open **Export .cwbundle → Game Engine Pack** (`GET /api/projects/:id/export/engine.zip?target=<godot|unity|ue5|gltf>&commercialOnly=1`) to stream the deterministic ZIP directly from RAM. Any baked room lacking a fresh `WalkGrid` automatically computes one on the fly so every baked room ships a co-registered `room.collision.glb`.

---

## Try a room before baking

Supply a flat floor plan to the CLI when you have room connections and want to test collision or placement. The project keeps its existing graph and saved assets. The same optional input works for all four targets.

```bash
charter-worlds export engine ./deck --target godot --blockout ./plan.json --out ./godot-pack
```

For a project named `drydock` with one exit from `lock` to `bench`, use the actual project, room and exit IDs from your project file. This example assumes a one-way exit with ID `curtain` and an existing inspection point named `stripe`.

```json
{
  "version": 1,
  "projectId": "drydock",
  "rooms": [
    {
      "roomId": "lock",
      "cellSizeMeters": 0.5,
      "rows": [".....", ".###.", "....."],
      "spawn": [0, 1],
      "yawDeg": 0,
      "portals": [{ "exitId": "curtain", "targetRoomId": "bench", "cell": [4, 1] }],
      "hotspots": [{ "interactableId": "stripe", "cell": [2, 0] }]
    }
  ]
}
```

- Each grid uses zero-based `[column, row]` cells. Columns advance along +X and rows along +Z, with the origin at the grid center. A dot marks floor and a hash blocks it. Markers sit 1 m above the floor at cell centers. Walls are 2.4 m high. The example places the stripe at `[0, 1, -0.5]` in metres.
- Each planned room needs one portal per outgoing exit, including the reverse of a two-way exit. Destinations must match. A portal marks a transfer between scenes. The walls remain closed. The host checks locks and destination readiness before switching scenes.
- All floor cells must connect to spawn by edge steps. Portal centers must clear one another and spawn by more than 0.70 m on at least one horizontal axis. That spacing covers the 0.35 m trigger boxes. Check actual body width, turning space and clearance separately.
- `hotspots` and `yawDeg` are optional. The CLI accepts up to 2 MiB, 128 rooms, 96 × 96 cells per grid, 0.25–1 m per cell, 128 portals and 128 hotspots per room. Invalid plans fail before pack output. A plan cannot replace a baked room.
- Read `room-sources.json` for baked, blockout and graph-only rooms. For unbaked rooms this also lists unplaced interactions and occupants. The example leaves `bench` graph-only. A blockout supplies collision geometry without a splat and does not increase the baked count. Omit `--blockout` to keep the original export behavior.

In Godot, enable `require_player_group` on the room controller and add the controlled body to the `player` group to exclude other characters from portal signals. The default accepts character bodies for existing projects.

## Exact `room.collision.glb` Node & `extras` Reference (`src/shared/glb-writer.ts`)

Every `room.collision.glb` uses standard glTF 2.0 right-handed `+Y`-up meters and stamps `cw_schema_version: "1.0"` on every `CW_*` spatial marker node:

| Node Name | Geometry / Kind | Exact glTF `extras` Keys (`glb-writer.ts`) |
| :--- | :--- | :--- |
| `CW_Floor_Nav` | 2D coplanar-merged `+Y` CCW floor quads + step risers | `cw_schema_version`, `cwKind: "floor"` |
| `CW_Wall_Collider` | 1D greedy-merged inward-facing CCW collision quads (`2.4 m`) | `cw_schema_version`, `cwKind: "wall"` |
| `CW_Spawn` | Empty node (`translation` + `rotation`) | `cw_schema_version`, `cwKind: "spawn"`, `roomId`, `yawDeg` |
| `CW_Entry_<fromRoomId>` | Empty node (`translation` + `rotation`) | `cw_schema_version`, `cwKind: "entry"`, `roomId`, `fromRoomId`, `yawDeg` |
| `CW_Portal_<exitId>` | Empty node (`translation`) | `cw_schema_version`, `cwKind: "portal"`, `roomId`, `exitId`, `targetRoomId`, `label`, `triggerRadiusMeters`, `walkThroughEnabled`, optional `requiresFlag`, `lockedMessage`, `transitionNarration` |
| `CW_Hotspot_<id>` | Empty node (`translation`) | `cw_schema_version`, `cwKind: "hotspot"`, `roomId`, `interactableId`, `name`, `iconKind`, optional `inspectText`, `setsFlag`, `requiresFlag`, `propInitialState`, `propStates`, `propMachine` (`initialState`, `states[]`, `standeeKind`, `frameCount`), `rpgTrigger`, `standeeSpritePath`, `standeeKind`, `frameCount`, `worldWidthMeters`, `worldHeightMeters` |
| `CW_Occupant_<id>` | Empty node (`translation` + `rotation`) | `cw_schema_version`, `cwKind: "occupant"`, `roomId`, `occupantId`, `entityId`, `name`, `role`, `facingYawDeg`, `collisionRadiusMeters`, `interactRadiusMeters`, `solid`, optional `dialogueId`, `standeeSpritePath`, `frameCount`, `worldWidthMeters`, `worldHeightMeters`, plus **snake_case combat/AI extras**: `faction`, `ai_profile`, `combat_stats` (`maxHp`, `maxStamina`, `might`, `agility`, `will`), `engage_on_entry`, `aggro_radius_m`, `defeat_sets_flag`, `loot_item_ids` |

> **Important Case Convention:** Inside glTF `CW_Occupant_*` `extras`, combat and AI metadata uses **snake_case** (`faction`, `ai_profile`, `combat_stats`, `engage_on_entry`, `aggro_radius_m`, `defeat_sets_flag`, `loot_item_ids`), whereas `world.cw.json` uses **camelCase** (`faction`, `aiProfile`, `combatStats`, `engageOnEntry`, `aggroRadiusMeters`, `defeatSetsFlag`, `lootItemIds`). Both formats are frozen under `cw_schema_version: "1.0"`.

---

## Exact `world.cw.json` Manifest Reference (`src/server/engine-exporter.ts`)

### Top-Level Manifest Keys (`EngineWorldManifest`)

| Key | Type / Notes |
| :--- | :--- |
| `formatVersion` / `cwSchemaVersion` | `1` and `"1.0"` |
| `target` | `'godot' \| 'unity' \| 'ue5' \| 'gltf'` |
| `projectId`, `name`, `genre`, `startingRoomId`, `exportedAt` | Core project identity & export timestamp |
| `commercialOnly`, `omittedAssets` | SPDX commercial audit status & stripped NC assets list |
| `rpgPackFile` | Optional `"rpg/content-pack.json"` when RPG runtime is enabled |
| `spriteFiles`, `voiceFiles` | Declared relative asset paths (`sprites/*`, `voices/*`) |
| `voiceStems` | Optional array of `{ id, relativePath, voiceId, speed, mimeType, captionText }` |
| `questsSummary` | Optional array of `{ id, name, activeFromStart, stageCount }` |
| `equipmentSummary` | Optional array of `{ id, name, slot, rarity, statModifiers?, resourceModifiers?, requiredTags? }` |
| `rooms` | Per-room manifest records (below) |
| `auditSummary` | `{ solvable, roomCount, bakedRoomCount, reachableRoomCount, discoverableCount, errorCount, warningCount }` |

### Per-Room Manifest Keys (`EngineWorldRoomManifest`)

| Key | Type / Notes |
| :--- | :--- |
| `splatFile`, `collisionGlbFile`, `bakedCentroidRub` | Co-registered splat & collision paths plus exact RUB centroid `[x, y, z]` |
| `shDegreeIn`, `shDegreeOut`, `higherOrderShStripped`, `gaussianCount`, `prunedCount` | SH0-honest baking provenance (`shDegreeOut: 0`) |
| `atmosphere`, `acoustics`, `spawns`, `exits` | Grading/fog, room Foley profile, default + directional entry poses, exit graph |
| `portals[]` | `{ exitId, targetRoomId?, label, position, triggerRadiusMeters, walkThroughEnabled, requiresFlag?, lockedMessage? }` |
| `hotspots[]` | `{ interactableId, name, iconKind, position, inspectText?, setsFlag?, requiresFlag?, propInitialState?, propStates?, propMachine? ({ initialState, states[], transitions[], standeeKind?, frameCount? }), spriteFile?, standeeKind?, frameCount?, footBaselineRatio?, directionOrder?, azimuthOffsetDeg? }` |
| `occupants[]` | `{ occupantId, entityId, name, role, position, facingYawDeg, collisionRadiusMeters, interactRadiusMeters, solid, dialogueId?, spriteFile?, standeeKind?, frameCount, footBaselineRatio?, directionOrder?, azimuthOffsetDeg?, worldWidthMeters, worldHeightMeters, faction?, aiProfile?, combatStats?, engageOnEntry?, aggroRadiusMeters?, defeatSetsFlag?, lootItemIds? }` |

---

## Target-by-Target Drop-In Workflows

### Godot 4 (`--target godot`)

- **Pack Contents:** `rooms/<id>.ply` (COLMAP `RDF` meters via `C = diag(1, -1, -1)`), `rooms/<id>.collision.glb`, `world.cw.json`, `charter_collision_post_import.gd`, `CharterRoomController.gd`, `IMPORT.md`.
- **Collision Setup:** Copy into `res://worlds/<id>/`, select each `rooms/<id>.collision.glb` → **Import** → set **Import Script** to `charter_collision_post_import.gd` → click **Reimport**. The `EditorScenePostImport` script builds trimesh colliders on `CW_Floor_Nav` & `CW_Wall_Collider`, hides their render meshes, attaches `Area3D` trigger spheres on `CW_Portal_*`, `CW_Hotspot_*`, and `CW_Occupant_*`, and attaches `StaticBody3D` + `CylinderShape3D` colliders on solid occupants.
- **Runtime Trigger Signals (`CharterRoomController.gd`):** Attach `CharterRoomController` to your room root and point `world_manifest_path` to `world.cw.json`. Connect four built-in typed signals:
  - `portal_entered(exit_id, target_room_id, label, requires_flag)` (with `1.25 s` cooldown hysteresis)
  - `hotspot_inspected(interactable_id, hotspot_name, inspect_text, sets_flag)`
  - `occupant_interacted(occupant_id, occupant_name, dialogue_id)`
  - `encounter_triggered(occupant_id, entity_id, faction, ai_profile)`
- **Splat Plugin Alignment (`GDGS v3.3.0`):** Remove `.glb` from GDGS's enabled import extensions so Godot's native glTF importer handles `.collision.glb`. Because GDGS auto-centers `.ply` clouds around their geometric centroid, set each splat node's `position` to `bakedCentroidRub` from `world.cw.json` for exact 1:1 alignment. (For `shiena/godot-gsplat`, export `--target gltf` instead for zero centroid offset.)

### Unity 6 (`--target unity`)

- **Pack Contents:** `StreamingAssets/CharterWorlds/<id>.spz` (SPZ v3 `RUB` meters), `Collisions/<id>.collision.glb`, `world.cw.json`, `Editor/CharterWorldSetup.cs`, `Scripts/CharterRoomTriggers.cs`, `IMPORT.md`.
- **Collision Setup:** Import `Collisions/<id>.collision.glb` via **glTFast** (`com.unity.cloud.gltfast`), place at `(0, 0, 0)`, select it, and run **Tools → Charter Worlds → Configure Selected Room Collision** (`#if UNITY_EDITOR`, compiles cleanly with zero splat package imports). Attaches mesh colliders plus solid `CapsuleCollider` and trigger `SphereCollider` components on `CW_Occupant_*`.
- **Runtime Trigger Events (`Scripts/CharterRoomTriggers.cs`):** Attach `CharterRoomTriggers` (pure `UnityEngine` + `UnityEngine.Events` `MonoBehaviour`, reads `world.cw.json` via `JsonUtility`) and wire its four `UnityEvent` callbacks:
  - `onPortalEntered`
  - `onHotspotInspected`
  - `onOccupantInteracted`
  - `onEncounterTriggered`
- **Splat Plugin Alignment:**
  - `arloopa/UnitySplats` + `glTFast`: both use RH `+Y`-up; if `glTFast` rotates root `180°` around `+Y`, match the same `180°` Y-yaw on the splat container.
  - `aras-p/UnityGaussianSplatting`: expects COLMAP Y-down; rotate splat `Euler(0, 0, 180)` or export COLMAP `.ply` via `--target godot`.

### Unreal Engine 5 (`--target ue5`)

- **Pack Contents:** `rooms/<id>.ply` (COLMAP `RDF` **meters**, `alpha < 0.02` pruned to suppress TSR ghosting), `rooms/<id>.collision.glb`, `world.cw.json`, `import_charter_world.py`, `IMPORT.md`.
- **Why Meters (Never Pre-Scaled `×100`):** UE5 3DGS plugins (**OpenSplat4D**, **NanoGS**, **StarLightGS**, XVERSE, Luma) convert COLMAP meters → centimeters (`×100`) and `Y → Z` natively on import. Shipping canonical meters prevents double-scaling.
- **Automated Level Setup (`import_charter_world.py`):** Enable UE5's built-in **Python Editor Script Plugin** and **glTF Importer**, then run `import_charter_world.py` in the Output Log (Python mode). It imports `rooms/<id>.collision.glb` into `/Game/CharterWorlds/`, spawns a `PlayerStart` (`cw:room:<id>`, `cw:spawn`), and spawns tagged `TriggerBox` actors for every marker using deterministic `unreal.Name` tags:
  - **Portals:** `cw:room:<id>`, `cw:portal:<to>`, `cw:exit:<exitId>`, optional `cw:requires:<flag>`
  - **Hotspots:** `cw:room:<id>`, `cw:hotspot:<id>`, optional `cw:sets:<flag>`, `cw:prop_initial:<state>`, `cw:standee_kind:<kind>`
  - **Occupants & Combat:** `cw:room:<id>`, `cw:occupant:<id>`, `cw:entity:<entityId>`, `cw:role:<role>`, optional `cw:dialogue:<id>`, `cw:faction:<faction>`, `cw:ai:<aiProfile>`, `cw:aggro_m:<radius>`, `cw:defeat_flag:<flag>`
- Set **Collision Complexity → Use Complex Collision As Simple** on `CW_Floor_Nav` and `CW_Wall_Collider`, then branch on `cw:` tag prefixes in your Character Blueprint's `OnActorBeginOverlap`.

### glTF 2.0 & Blender 5.3 (`--target gltf`)

- **Pack Contents:** `rooms/<id>.splat.glb` (ratified Khronos `KHR_gaussian_splatting`), `rooms/<id>.collision.glb`, `world.cw.json`, `IMPORT.md`.
- **Zero-Offset `Identity` Registration (Verified Natively in Blender 5.3.0):** Both `.splat.glb` and `.collision.glb` live in identical glTF 2.0 RH `+Y`-up meters — import both at `(0, 0, 0)` with zero rotation, scale, or centroid adjustments.
- **Khronos Extension Compliance:** Declares `"extensionsUsed": ["KHR_gaussian_splatting"]` (never `extensionsRequired`, preserving `COLOR_0` fallback in standard viewers), `mode: 0` (`POINTS`), exact `POSITION` `min`/`max`, `(x, y, z, w)` `KHR_gaussian_splatting:ROTATION`, linear `SCALE`, post-sigmoid `[0, 1]` `OPACITY`, and `SH_DEGREE_0_COEF_0`.

---

## SH0-Honest Covariance Baking Math

`bakeNormalizedSplat()` (`src/server/splat-baker.ts`) destructively applies `SplatTransform`, `cropBox`, `pruneAlphaBelow`, and `atmosphere` (`exposure` + RGB `tint`) at SH degree `0` so exported rooms match the Studio WebGL2 viewport WYSIWYG:

- **Covariance Invariance (`<= 1e-4`):** Every Gaussian's 3D covariance transforms rigorously via `M * Σ * Mᵀ === R' * diag(s'²) * R'ᵀ` across all three basis presets using Shepperd's quaternion extraction, ensuring zero anisotropic stretching or rotation skew across `opengl-y-up`, `opencv-y-down`, and `z-up`.
- **Honest SH Provenance:** If the source scan contained higher-order spherical harmonics (`f_rest_*` or SPZ `shDegree > 0`), `world.cw.json` explicitly records `shDegreeIn`, `shDegreeOut: 0`, and `higherOrderShStripped: true`.
