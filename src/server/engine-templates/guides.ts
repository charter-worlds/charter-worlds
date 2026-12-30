// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/engine-templates/guides.ts
// Target-specific IMPORT.md guide builders for Godot 4, Unity 6, UE5, and glTF packs.

import type { WalkWorldProject } from '../../shared/schema.js';
import type {
  EngineExportTarget,
  EngineWorldManifest,
  EngineWorldRoomManifest,
} from '../engine-exporter.js';

export function buildImportGuideMarkdown(
  target: EngineExportTarget,
  project: WalkWorldProject,
  rooms: readonly EngineWorldRoomManifest[],
  manifest?: Pick<
    EngineWorldManifest,
    | 'cwSchemaVersion'
    | 'rpgPackFile'
    | 'spriteFiles'
    | 'voiceFiles'
    | 'voiceStems'
    | 'questsSummary'
    | 'equipmentSummary'
  >,
): string {
  const schemaVer = manifest?.cwSchemaVersion ?? '1.0';
  const propStripCount = rooms.reduce(
    (sum, r) =>
      sum + r.hotspots.filter((h) => h.standeeKind === 'prop-strip' || Boolean(h.propMachine)).length,
    0,
  );
  const combatOccupantCount = rooms.reduce(
    (sum, r) =>
      sum +
      r.occupants.filter((o) =>
        Boolean(o.combatStats || o.aiProfile || o.faction || o.aggroRadiusMeters !== undefined),
      ).length,
    0,
  );
  const extraLivingLines = [
    manifest?.rpgPackFile
      ? `- \`${manifest.rpgPackFile}\` — Compiled \`@ai-rpg-engine/content-schema\` 4.5.0 RPG ContentPack (zones, entities, dialogues, items, quests, plus additive \`equipmentCatalog\` and \`occupantCombatMeta\`).`
      : null,
    manifest?.questsSummary && manifest.questsSummary.length > 0
      ? `- \`world.cw.json\` \`questsSummary[]\` (${manifest.questsSummary.length} quest(s)) — Additive multi-stage quest metadata alongside \`rpg/content-pack.json\`.`
      : null,
    manifest?.equipmentSummary && manifest.equipmentSummary.length > 0
      ? `- \`world.cw.json\` \`equipmentSummary[]\` (${manifest.equipmentSummary.length} item(s)) — Additive enforced 5-slot equipment metadata (\`slot\`, \`rarity\`, \`statModifiers\`, \`resourceModifiers\`, \`requiredTags\`).`
      : null,
    combatOccupantCount > 0
      ? `- \`CW_Occupant_*\` additive combat/cognition extras (${combatOccupantCount} occupant(s)) — Optional \`faction\`, \`ai_profile\`, \`combat_stats\`, \`aggro_radius_m\`, and \`defeat_sets_flag\` stamped under frozen \`cw_schema_version: "${schemaVer}"\`.`
      : null,
    manifest?.spriteFiles && manifest.spriteFiles.length > 0
      ? `- \`sprites/*\` (${manifest.spriteFiles.length} file(s)) — Straight-RGBA border-dilated WebP standee sprites referenced by \`CW_Occupant_*\` and multi-state \`CW_Hotspot_*\` (\`prop-strip\` 1–8 frame sheets${propStripCount > 0 ? `, ${propStripCount} multi-state prop(s)` : ''}) in \`world.cw.json\`.`
      : null,
    manifest?.voiceFiles && manifest.voiceFiles.length > 0
      ? `- \`voices/*\` (${manifest.voiceFiles.length} file(s)) — Offline-baked \`-18 LUFS\` mono \`.mp3\`/\`.wav\` voice stems indexed with WCAG captions in \`world.cw.json\` \`voiceStems[]\`.`
      : null,
  ]
    .filter(Boolean)
    .join('\n');
  const livingBlock = extraLivingLines ? `\n${extraLivingLines}` : '';
  const collisionOnly = rooms.filter(r => r.collisionGlbFile && !r.splatFile);
  const guide = collisionOnly.length ? [
    '### Authored blockouts',
    'Load only the collision GLB for these rooms. Skip the splat import and centroid adjustment.',
    'These are separate local scenes in metres. Switch scenes on an approved portal transition.',
    'A portal is a trigger inside the room. The perimeter stays closed. Check the exit flag in the host.',
    'See room-sources.json for destinations that still have graph data only.',
    ...collisionOnly.map(r => `- **${r.name}** — ${r.collisionGlbFile} (${r.portals.length} portals)`),
    '',
  ].join('\n') : '';
  const bakedRooms = rooms.filter((r) => Boolean(r.splatFile));
  const roomList = guide + (
    bakedRooms.length > 0
      ? bakedRooms
          .map((r) => {
            const c = r.bakedCentroidRub
              ? `[${r.bakedCentroidRub[0].toFixed(3)}, ${r.bakedCentroidRub[1].toFixed(3)}, ${r.bakedCentroidRub[2].toFixed(3)}]`
              : '[0, 0, 0]';
            return `- **${r.name}** (\`${r.id}\`): \`${r.splatFile}\` + \`${r.collisionGlbFile}\` · \`bakedCentroidRub\`: \`${c}\` (${r.gaussianCount?.toLocaleString() ?? 0} splats, SH0)`;
          })
          .join('\n')
      : '- No rooms in this export contain baked 3DGS splats.');

  if (target === 'godot') {
    return `# Charter Worlds -> Godot 4 Import Guide (${project.name})

## Pack Contents (cw_schema_version: "${schemaVer}")
- \`world.cw.json\` — Room metadata, spawn/entry poses, portals, hotspots, occupants, acoustics, atmosphere, and exact \`bakedCentroidRub\` offsets.
- \`rooms/<id>.ply\` — Destructively normalized SH0-honest 3DGS splats in canonical COLMAP **RDF** (\`+X\` Right, \`+Y\` Down, \`+Z\` Forward, meters).
- \`rooms/<id>.collision.glb\` — Co-registered glTF 2.0 RH \`+Y\`-up collision (\`CW_Floor_Nav\`, \`CW_Wall_Collider\`) and spatial markers (\`CW_Spawn\`, \`CW_Entry_*\`, \`CW_Portal_*\`, \`CW_Hotspot_*\`, \`CW_Occupant_*\`, all stamped \`cw_schema_version: "${schemaVer}"\`).
- \`charter_collision_post_import.gd\` — Built-in Godot 4 \`EditorScenePostImport\` script (zero 3rd-party dependencies; attaches \`Area3D\` triggers and solid occupant \`StaticBody3D\` cylinders).
- \`CharterRoomController.gd\` — Ready-to-attach \`Node3D\` runtime trigger controller reading \`world.cw.json\` and emitting \`portal_entered\`, \`occupant_interacted\` (\`[E]\`), and \`hotspot_inspected\` (\`[E]\`) signals (zero 3rd-party dependencies).${livingBlock}

## Rooms Included
${roomList}

## Step-by-Step Setup
1. Copy \`rooms/\`, \`world.cw.json\`, \`charter_collision_post_import.gd\`, and \`CharterRoomController.gd\` into your Godot 4 project (\`res://worlds/${project.id}/\`).
2. Select each \`rooms/<id>.collision.glb\` in the FileSystem dock -> **Import** tab -> assign **Import Script -> Path** to \`charter_collision_post_import.gd\` -> click **Reimport**.
3. **GDGS v3.3.0 (\`godot-gaussian-splatting\`) Alignment Notes:**
   - **Remove \`.glb\` from GDGS import extensions** in Project Settings so Godot's native glTF importer processes \`.collision.glb\` cleanly.
   - GDGS v3.3.0 auto-centers imported \`.ply\` clouds around their geometric centroid. Set each GDGS splat node's \`position\` to its exact \`bakedCentroidRub\` vector from \`world.cw.json\` so the visual splats register 1:1 with \`rooms/<id>.collision.glb\` at \`(0, 0, 0)\`.
4. Place both the splat node and \`rooms/<id>.collision.glb\` under a parent \`Node3D\`, attach \`CharterRoomController.gd\` to that parent, point \`world_manifest_path\` to \`world.cw.json\`, and connect \`portal_entered\` and \`hotspot_inspected\` to your room-transition / UI script.
   - In rooms with NPCs, enable \`require_player_group\` and add the player body to the configured \`player_group\` (default \`player\`). Otherwise any \`CharacterBody3D\` can activate a trigger for compatibility with older scenes.
5. Read \`atmosphere.fogColor\` / \`atmosphere.fogDensity\` from \`world.cw.json\` into a Godot \`WorldEnvironment\` Fog resource if desired.
`.replace(/\r\n/g, '\n');
  }

  if (target === 'unity') {
    return `# Charter Worlds -> Unity 6 Import Guide (${project.name})

## Pack Contents (cw_schema_version: "${schemaVer}")
- \`world.cw.json\` — Room metadata, spawns, portals, hotspots, occupants, acoustics, atmosphere, and SH0 provenance.
- \`StreamingAssets/CharterWorlds/<id>.spz\` — Destructively normalized SH0-honest Niantic **SPZ v3** (\`RUB\` \`+X\` Right, \`+Y\` Up, \`-Z\` Forward, meters).
- \`Collisions/<id>.collision.glb\` — Co-registered glTF 2.0 RH \`+Y\`-up collision (\`CW_Floor_Nav\`, \`CW_Wall_Collider\`) and spatial marker nodes (\`CW_Spawn\`, \`CW_Portal_*\`, \`CW_Hotspot_*\`, \`CW_Occupant_*\`, \`cw_schema_version: "${schemaVer}"\`).
- \`Editor/CharterWorldSetup.cs\` — Compile-safe \`#if UNITY_EDITOR\` setup script using ONLY \`UnityEngine\` + \`UnityEditor\` (zero 3rd-party splat assembly references).
- \`Scripts/CharterRoomTriggers.cs\` — Pure \`UnityEngine\` runtime \`MonoBehaviour\` reading \`world.cw.json\` and wiring \`OnTriggerEnter\` portal transitions, \`[E]\` \`onOccupantInteracted\`, and \`onHotspotInspected\` \`UnityEvent\`s (zero 3rd-party splat package \`using\` directives).${livingBlock}

## Rooms Included
${roomList}

## Step-by-Step Setup
1. Copy \`StreamingAssets/\`, \`Collisions/\`, \`Editor/CharterWorldSetup.cs\`, \`Scripts/CharterRoomTriggers.cs\`, and \`world.cw.json\` into your Unity \`Assets/\` folder.
2. Import \`Collisions/<id>.collision.glb\` via Unity **glTFast** (\`com.unity.cloud.gltfast\`), drag it into your scene at \`(0, 0, 0)\`, select it, and run **Tools -> Charter Worlds -> Configure Selected Room Collision**.
3. Attach \`CharterRoomTriggers\` (\`Scripts/CharterRoomTriggers.cs\`) to the imported room root GameObject, point \`worldManifestPath\` to \`world.cw.json\`, and bind \`onPortalEntered\` and \`onHotspotInspected\` in the Inspector (tag your player \`"Player"\` or use a \`CharacterController\`).
4. **Gaussian Splat Plugin Alignment Notes:**
   - **\`arloopa/UnitySplats\` + \`glTFast\`:** Both load standard right-handed \`+Y\`-up glTF/SPZ; if your \`glTFast\` import rotates the root by \`180°\` around \`+Y\`, apply a matching \`180°\` Y-yaw offset to the splat container so splats and \`Collisions/<id>.collision.glb\` align 1:1.
   - **\`aras-p/UnityGaussianSplatting\`:** Expects COLMAP Y-down orientation; set the splat object rotation to \`Euler(0, 0, 180)\` (or re-export via \`--target godot\` for canonical COLMAP \`.ply\`).
`.replace(/\r\n/g, '\n');
  }

  if (target === 'ue5') {
    return `# Charter Worlds -> Unreal Engine 5 Import Guide (${project.name})

## Pack Contents (cw_schema_version: "${schemaVer}")
- \`world.cw.json\` — Room metadata, spawns, portals, hotspots, occupants, acoustics, atmosphere, and SH0 provenance.
- \`rooms/<id>.ply\` — Destructively normalized SH0-honest 3DGS splats in canonical COLMAP **RDF meters** (NEVER pre-scaled x100 or pre-rotated to \`+Z\`-up — UE5 3DGS plugins convert meters -> cm and \`Y -> Z\` natively on import), with \`alpha < 0.02\` pruned to prevent UE5 TSR ghosting.
- \`rooms/<id>.collision.glb\` — Co-registered glTF 2.0 collision (\`CW_Floor_Nav\`, \`CW_Wall_Collider\`) and spatial marker nodes (\`CW_Spawn\`, \`CW_Portal_*\`, \`CW_Hotspot_*\`, \`CW_Occupant_*\`, \`cw_schema_version: "${schemaVer}"\`).
- \`import_charter_world.py\` — Built-in UE5 Editor Python script (uses ONLY \`unreal\`, \`json\`, \`os\`). Imports collision GLBs and spawns a \`PlayerStart\` at \`CW_Spawn\` plus tagged \`TriggerBox\` actors (\`cw:portal:<to>\`, \`cw:hotspot:<id>\`, \`cw:occupant:<id>\`, \`cw:dialogue:<id>\`) at every \`CW_*\` marker.${livingBlock}

## Rooms Included
${roomList}

## Step-by-Step Setup
1. Enable Unreal Engine's built-in **Python Editor Script Plugin** and **glTF Importer**.
2. In the UE5 Output Log (switched to **Python**), execute \`import_charter_world.py\` to import \`rooms/<id>.collision.glb\` into \`/Game/CharterWorlds/\` and spawn \`PlayerStart\` (\`CW_Spawn\`) plus tagged \`TriggerBox\` actors (\`cw:portal:<to>\`, \`cw:hotspot:<id>\`) in your active level.
3. Import \`rooms/<id>.ply\` using your preferred UE5 3DGS plugin (e.g., XVERSE / Luma / Niagara 3DGS) at its default COLMAP meter import settings — do not disable automatic cm (\`x100\`) or \`+Z\`-up conversion.
4. Place the collision room and splat actor at the same world origin \`(0, 0, 0)\` and configure **Collision Complexity -> Use Complex Collision As Simple** on \`CW_Floor_Nav\` and \`CW_Wall_Collider\`.

## 3-Step Blueprint Overlap Wiring (UE 5.4–5.7)
1. In your **Player Character Blueprint**, add an **Event ActorBeginOverlap** node and loop over \`Other Actor -> Tags\` (\`For Each Loop\`).
2. Convert each \`Name\` tag to \`String\` and branch on **Starts With** \`"cw:portal:"\` -> use **Right Chop** (count \`10\`) to read the target \`<roomId>\`, then call **Open Level (by Name)** or teleport to that room's \`CW_Entry_*\` marker (guard with a \`1.25 s\` **Do Once + Delay** reset).
3. Branch on **Starts With** \`"cw:hotspot:"\` -> use **Right Chop** (count \`11\`) to store the active \`<interactableId>\` on overlap begin (clear on **Event ActorEndOverlap**), and bind your \`E\` **Enhanced Input Action** to display its \`inspectText\` from \`world.cw.json\`.
`.replace(/\r\n/g, '\n');
  }

  return `# Charter Worlds -> glTF 2.0 (KHR_gaussian_splatting) Import Guide (${project.name})

## Pack Contents (cw_schema_version: "${schemaVer}")
- \`world.cw.json\` — Room metadata, spawns, portals, hotspots, occupants, acoustics, atmosphere, and SH0 provenance.
- \`rooms/<id>.splat.glb\` — Ratified Khronos **\`KHR_gaussian_splatting\`** binary glTF 2.0 (\`RUB\` RH \`+Y\`-up meters, \`(x, y, z, w)\` \`ROTATION\`, linear \`SCALE\`, post-sigmoid \`OPACITY\`, \`SH_DEGREE_0_COEF_0\`, plus normalized \`COLOR_0\` fallback; declared in \`extensionsUsed\` only).
- \`rooms/<id>.collision.glb\` — Co-registered glTF 2.0 collision (\`CW_Floor_Nav\`, \`CW_Wall_Collider\`) and spatial marker nodes (\`CW_Spawn\`, \`CW_Portal_*\`, \`CW_Hotspot_*\`, \`CW_Occupant_*\`, \`cw_schema_version: "${schemaVer}"\`) in the exact same vertex coordinate frame.${livingBlock}

## Rooms Included
${roomList}

## Zero-Offset Identity Registration
Both \`rooms/<id>.splat.glb\` and \`rooms/<id>.collision.glb\` share an **exact \`Identity\` \`(0, 0, 0)\` RH \`+Y\`-up meter coordinate space**. Import both into **Blender 5.3+**, **PlayCanvas**, **\`shiena/godot-gsplat\`**, or **\`arloopa/UnitySplats\`** at transform \`(0, 0, 0)\` with zero rotation, scale, or centroid offsets required.
`.replace(/\r\n/g, '\n');
}
