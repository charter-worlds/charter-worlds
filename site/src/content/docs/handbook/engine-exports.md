---
title: Multi-Engine Export Guide (Godot 4 · Unity 6 · UE5 · glTF)
description: 1-click co-registered 3DGS + frozen cw_schema_version 1.0 binary glTF 2.0 collision (CW_Occupant_* combat/faction extras, multi-state CW_Hotspot_* propMachine & prop-strip, sprites/*, voices/*, equipmentSummary, questsSummary, rpg/content-pack.json) + playable runtime trigger glue for Godot 4, Unity 6, Unreal Engine 5, and glTF 2.0 / Blender 5.3 in Charter Worlds v0.12.0.
sidebar:
  order: 4
---

Charter Worlds `v0.12.0` turns any aligned `.spz`/`.ply` room or multi-room Living World into a **playable, co-registered game-engine asset pack** combining a destructively normalized SH0-honest splat file, a deterministic binary glTF 2.0 `room.collision.glb` mesh (with frozen **`cw_schema_version: "1.0"`** spatial markers including `CW_Occupant_*` combat/faction metadata and multi-state `CW_Hotspot_*` `propMachine` / `prop-strip`), `world.cw.json` (with additive `propStates[]`, `equipmentSummary`, `questsSummary[]`, and `voiceStems[]`), declared straight-RGBA WebP `sprites/*`, offline-baked `-18 LUFS` `voices/*`, optional compiled `rpg/content-pack.json`, compile-safe editor + runtime trigger glue scripts with **zero third-party plugin dependencies**, and a concise `IMPORT.md` guide.

> **Engine Renderer Boundary:** Exported `room.collision.glb` collision meshes and runtime trigger glue (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs`, `import_charter_world.py`) depend strictly on built-in engine APIs with zero third-party plugin imports. Rendering the companion 3DGS splat file inside Godot 4, Unity 6, or Unreal Engine 5 uses your chosen engine-side Gaussian Splat renderer plugin (or export with `--target gltf` for standard ratified `KHR_gaussian_splatting` `.splat.glb` viewers such as Blender 5.3+ and PlayCanvas).

## 1-Click CLI & Studio Export

Export directly from the CLI (supporting both `--out <dir>` and deterministic `--zip <pack.zip>`, with identical `--commercial-only` / `--strip-nc` SPDX license enforcement):

```bash
# Godot 4 (.ply RDF meters + .collision.glb + EditorScenePostImport)
charter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only

# Unity 6 (.spz v3 RUB meters + .collision.glb + #if UNITY_EDITOR setup)
charter-worlds export engine ./my-world --target unity --zip ./unity-pack.zip --commercial-only

# Unreal Engine 5 (.ply COLMAP RDF meters + alpha<0.02 TSR prune + Python importer)
charter-worlds export engine ./my-world --target ue5 --out ./ue5-pack --commercial-only

# glTF 2.0 KHR_gaussian_splatting (.splat.glb + .collision.glb, zero-offset Identity)
charter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only
```

Inside Studio (`127.0.0.1:4310`), open **Export .cwbundle** → **Game Engine Pack**, select your target engine, and click **Export Engine Pack (.zip)** (powered by the read-only RAM-streamed `GET /api/projects/:id/export/engine.zip?target=<godot|unity|ue5|gltf>` endpoint).

If a room has a baked 3DGS splat but no pre-computed `WalkGrid` yet (or its `SplatTransform`/`cropBox` changed), Charter Worlds automatically extracts a fresh 10 cm `WalkGrid` on the fly so **every baked room ships a co-registered `room.collision.glb`**.

---

## Co-Registered `room.collision.glb` (`cw_schema_version: "1.0"`) & `world.cw.json`

Every target ships binary glTF 2.0 `room.collision.glb` files authored in standard right-handed `+Y`-up meters, with every marker node stamped `cw_schema_version: "1.0"` inside glTF `extras`:

| Node Name | Geometry / Kind | Purpose |
|---|---|---|
| `CW_Floor_Nav` | 2D coplanar-merged `+Y` CCW quads + step risers | Walkable floor mesh and NavMesh bake source |
| `CW_Wall_Collider` | 1D greedy-merged inward-facing CCW quads (`2.4 m`) | Invisible room-boundary & obstacle collision walls |
| `CW_Spawn` | Empty node (`translation` + `rotation` + `extras`) | Default room spawn position and facing yaw |
| `CW_Entry_<fromRoomId>` | Empty node (`translation` + `rotation` + `extras`) | Directional arrival poses when entering from neighbor rooms |
| `CW_Portal_<exitId>` | Empty node (`translation` + `extras`) | 3D doorway trigger sphere (`triggerRadiusMeters`, `targetRoomId`, `requiresFlag`) |
| `CW_Hotspot_<id>` | Empty node (`translation` + `extras`) | Inspectable 3D clue/key/prop marker (`inspectText`, `setsFlag`, `iconKind`, `propInitialState`, `propStates`, additive `propMachine`, `rpgTrigger`, `standeeSpritePath`, `standeeKind`, `frameCount`) |
| `CW_Occupant_<id>` | Empty node (`translation` + `rotation` + `extras`) | Placed 3D character marker (`entityId`, `role`, `facingYawDeg`, `collisionRadiusMeters`, `interactRadiusMeters`, `solid`, `dialogueId`, `standeeSpritePath`, `frameCount`, `worldWidthMeters`, `worldHeightMeters`, plus additive `factionId`, `combatBehavior`, `combatStats`) |

`world.cw.json` (`formatVersion: 1`, `cwSchemaVersion: "1.0"`) accompanies every pack with per-room `splatFile`, `collisionGlbFile`, exact `bakedCentroidRub`, SH0 provenance (`shDegreeIn`, `shDegreeOut: 0`, `higherOrderShStripped`), `atmosphere`, inferred `acoustics`, `spawns`, `portals`, `hotspots` (including additive `propStates[]`, `propMachine`, `standeeKind`, `frameCount`), `occupants`, `exits`, `spriteFiles`, optional `voiceFiles` & `voiceStems[]` (`voices/*`), optional `equipmentSummary` & `questsSummary[]`, optional `rpgPackFile` (`rpg/content-pack.json`), and `auditSummary`.

---

## Target-by-Target Drop-In Workflows

### Godot 4 (`--target godot`)

- **Files:** `rooms/<id>.ply` (canonical COLMAP `RDF` meters via `C = diag(1, -1, -1)`), `rooms/<id>.collision.glb`, `world.cw.json`, `charter_collision_post_import.gd`, `CharterRoomController.gd`, `IMPORT.md`.
- **Collision setup:** Copy the pack into `res://worlds/<id>/`, select each `rooms/<id>.collision.glb` in the FileSystem dock → **Import** → set **Import Script** to `charter_collision_post_import.gd` → click **Reimport**. The built-in `EditorScenePostImport` script creates static trimesh colliders on `CW_Floor_Nav` and `CW_Wall_Collider`, hides their render meshes, attaches `Area3D` trigger spheres to `CW_Portal_*`, `CW_Hotspot_*`, and `CW_Occupant_*`, and attaches solid `StaticBody3D` + `CylinderShape3D` colliders to solid `CW_Occupant_*` markers.
- **Playable runtime trigger glue (`CharterRoomController.gd`):** Attach `CharterRoomController.gd` (`class_name CharterRoomController`, `extends Node3D`, zero third-party plugin imports) to your room's parent `Node3D` and point `world_manifest_path` to `world.cw.json`. It wires every `CW_Portal_*` `Area3D` overlap with `portal_cooldown_sec` hysteresis (`1.25 s` default), every `CW_Occupant_*` `[E]` interaction (`occupant_interacted(occupant_id, occupant_name, dialogue_id)`), and every `CW_Hotspot_*` `[E]` inspect trigger (`hotspot_inspected`).
- **`GDGS v3.3.0` (`godot-gaussian-splatting`) alignment:**
  1. Remove `.glb` from GDGS's enabled import extensions in Project Settings so Godot's native glTF importer handles `.collision.glb`.
  2. GDGS v3.3.0 auto-centers imported `.ply` clouds around their geometric centroid; set each GDGS splat node's `position` to the exact `bakedCentroidRub` `[x, y, z]` vector from `world.cw.json` so visual splats register 1:1 with `rooms/<id>.collision.glb` at `(0, 0, 0)`.
- **`shiena/godot-gsplat` alternative:** Export with `--target gltf` to import `rooms/<id>.splat.glb` + `rooms/<id>.collision.glb` with zero centroid offset.

### Unity 6 (`--target unity`)

- **Files:** `StreamingAssets/CharterWorlds/<id>.spz` (Niantic SPZ v3 in `RUB` meters, deterministic gzip), `Collisions/<id>.collision.glb`, `world.cw.json`, `Editor/CharterWorldSetup.cs`, `Scripts/CharterRoomTriggers.cs`, `IMPORT.md`.
- **Collision setup:** Copy into `Assets/`, import `Collisions/<id>.collision.glb` with Unity **glTFast** (`com.unity.cloud.gltfast`), drag it into your scene at `(0, 0, 0)`, select it, and run **Tools → Charter Worlds → Configure Selected Room Collision**. Because `CharterWorldSetup.cs` uses strictly `UnityEngine` + `UnityEditor` inside `#if UNITY_EDITOR`, it compiles cleanly regardless of which splat package you install.
- **Playable runtime trigger glue (`Scripts/CharterRoomTriggers.cs`):** Attach `CharterRoomTriggers` (pure `UnityEngine` + `UnityEngine.Events` `MonoBehaviour`, zero third-party splat package `using` directives, zero `UnityEditor` references) to the imported room root GameObject. It deserializes `world.cw.json` via built-in `JsonUtility`, wires `OnTriggerEnter` portal transitions with cooldown hysteresis (`onPortalEntered`), and triggers `[E]` (or `InteractActiveOccupant()` / `InspectActiveHotspot()` from Unity Input System) occupant and hotspot `UnityEvent`s (`onOccupantInteracted`, `onHotspotInspected`). `CharterWorldSetup.cs` also attaches solid `CapsuleCollider` + trigger `SphereCollider` components on `CW_Occupant_*` markers.
- **Splat plugin alignment:**
  - **`arloopa/UnitySplats` + `glTFast`:** Both load right-handed `+Y`-up glTF/SPZ; if your `glTFast` import rotates the root by `180°` around `+Y`, apply a matching `180°` Y-yaw offset to the splat container.
  - **`aras-p/UnityGaussianSplatting`:** Expects COLMAP Y-down orientation; set the splat object rotation to `Euler(0, 0, 180)` (or export canonical COLMAP `.ply` via `--target godot`).

### Unreal Engine 5 (`--target ue5`)

- **Files:** `rooms/<id>.ply` (canonical COLMAP `RDF` **meters** with `alpha < 0.02` pruned to suppress UE5 TSR ghosting), `rooms/<id>.collision.glb`, `world.cw.json`, `import_charter_world.py`, `IMPORT.md`.
- **Why meters (never pre-scaled ×100 or `+Z`-up):** UE5 3DGS plugins (**OpenSplat4D**, **NanoGS**, **StarLightGS**, XVERSE, Luma) convert COLMAP meters → centimeters (`×100`) and `Y → Z` natively on import. Shipping canonical COLMAP `RDF` meters guarantees exact 1:1 registration without double-scaling.
- **Collision & tagged trigger setup:** Enable UE5's built-in **Python Editor Script Plugin** and **glTF Importer**, then run `import_charter_world.py` in the Output Log (Python mode). Using only built-in `unreal`, `json`, and `os`, it imports `rooms/<id>.collision.glb` into `/Game/CharterWorlds/`, spawns a `PlayerStart` at `CW_Spawn`, and spawns tagged `TriggerBox` actors (`cw:portal:<to>`, `cw:hotspot:<id>`, `cw:occupant:<id>`, `cw:dialogue:<id>`) at every `CW_*` marker in the active level. Wire overlaps in your Player Character Blueprint using the 3-step `IMPORT.md` `OnActorBeginOverlap` tag snippet (portable across UE 5.4–5.7 without brittle Python Blueprint graph synthesis), and set **Collision Complexity → Use Complex Collision As Simple** on `CW_Floor_Nav` and `CW_Wall_Collider`.

### glTF 2.0 & Blender 5.3 (`--target gltf`)

- **Files:** `rooms/<id>.splat.glb` (ratified Khronos `KHR_gaussian_splatting`), `rooms/<id>.collision.glb`, `world.cw.json`, `IMPORT.md`.
- **Zero-offset `Identity` registration (verified natively in Blender 5.3.0):** Both `.splat.glb` and `.collision.glb` share the exact same glTF 2.0 RH `+Y`-up meter coordinate space. Import both into **Blender 5.3.0+**, **PlayCanvas**, **`shiena/godot-gsplat`**, or **`arloopa/UnitySplats`** at `(0, 0, 0)` with zero rotation, scale, or centroid offsets.
- **Standard compliance:** Declares `"extensionsUsed": ["KHR_gaussian_splatting"]` (never `extensionsRequired`, so `COLOR_0` fallback renders cleanly in standard viewers), `mode: 0` (`POINTS`), exact `POSITION` `min`/`max`, `(x, y, z, w)` `KHR_gaussian_splatting:ROTATION`, linear `SCALE`, post-sigmoid `[0, 1]` `OPACITY`, and `SH_DEGREE_0_COEF_0`.

---

## SH0-Honest Baking & SPZ v4 Note

- **SH0-honest parity:** `bakeNormalizedSplat()` bakes `SplatTransform` (`M * Σ * Mᵀ === R' * diag(s'²) * R'ᵀ`), `cropBox`, `pruneAlphaBelow`, and `atmosphere` (`exposure` + RGB `tint`) at SH degree `0` so exported rooms match the Studio WebGL2 viewport WYSIWYG. If the source scan contained higher-order spherical harmonics (`f_rest_*` or SPZ `shDegree > 0`), `world.cw.json` explicitly flags `shDegreeIn`, `shDegreeOut: 0`, and `higherOrderShStripped: true`.
- **SPZ v4 (Zstandard):** Charter Worlds `v0.12.0` decodes SPZ v1/v2/v3 (gzip) and `.ply` natively. If an SPZ v4 Zstandard file is supplied, Charter Worlds returns a clear actionable prompt to re-export as SPZ v3 or `.ply`.
