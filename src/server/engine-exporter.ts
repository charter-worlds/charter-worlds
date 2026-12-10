// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/engine-exporter.ts
// Server/CLI-only 1-click multi-engine exporter (Godot 4, Unity 6, UE5, glTF KHR_gaussian_splatting).
// Emits SH0-honest normalized splats, co-registered room.collision.glb meshes, world.cw.json,
// compile-safe engine glue scripts (zero 3rd-party plugin imports), and concise IMPORT.md guides.
// Strictly excluded from dist/player/ (0 bytes in standalone Web Player).

import { createHash } from 'node:crypto';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildRoomCollisionGlb } from '../shared/glb-writer.js';
import { inferRoomAcousticProfile, type RoomAcousticProfile } from '../shared/player-state.js';
import type { BundleOmittedAsset, RoomNode, WalkWorldProject } from '../shared/schema.js';
import {
  DEFAULT_SPLAT_SPAWN_POSE,
  normalizeSplatAtmosphere,
  type SplatAtmosphere,
  type SplatSpawnPose,
} from '../shared/splat-math.js';
import { auditTownReachability } from '../shared/town-audit.js';
import { computeWalkGridTransformHash, extractWalkGrid } from '../shared/walk-grid.js';
import { decodeWalkGrid } from '../shared/walk-grid-runtime.js';
import { resolveContainedPath } from './path-guard.js';
import type { ProjectStore } from './project-store.js';
import {
  bakeNormalizedSplat,
  decodeSplatSyncForBake,
  encodeBakedPlyRdf,
  encodeBakedSplatGlb,
  encodeBakedSpzV3,
} from './splat-baker.js';
import { collectExportProjectAssets } from './tar-bundle.js';
import { encodeDeterministicZip, type ZipEntryInput } from './zip-writer.js';

export type EngineExportTarget = 'godot' | 'unity' | 'ue5' | 'gltf';

export const ALLOWED_ENGINE_TARGETS: ReadonlySet<EngineExportTarget> = new Set([
  'godot',
  'unity',
  'ue5',
  'gltf',
]);

export function isEngineExportTarget(value: string): value is EngineExportTarget {
  return ALLOWED_ENGINE_TARGETS.has(value as EngineExportTarget);
}

export interface ExportEnginePackOptions {
  readonly target: EngineExportTarget;
  readonly outDir?: string;
  readonly zipPath?: string;
  readonly returnZipBuffer?: boolean;
  readonly commercialOnly?: boolean;
  readonly stripNc?: boolean;
  readonly exportedAt?: string;
}

export interface EngineWorldRoomManifest {
  readonly id: string;
  readonly name: string;
  readonly scaleKind: RoomNode['scaleKind'];
  readonly splatFile?: string;
  readonly collisionGlbFile?: string;
  readonly splatFormat?: 'ply-rdf-meters' | 'spz-v3-rub' | 'khr-gaussian-splatting-glb';
  readonly bakedCentroidRub?: [number, number, number];
  readonly shDegreeIn?: number;
  readonly shDegreeOut?: 0;
  readonly higherOrderShStripped?: boolean;
  readonly gaussianCount?: number;
  readonly prunedCount?: number;
  readonly atmosphere?: SplatAtmosphere;
  readonly acoustics: RoomAcousticProfile;
  readonly spawns: {
    readonly default: SplatSpawnPose;
    readonly entries: Record<string, SplatSpawnPose>;
  };
  readonly portals: Array<{
    readonly exitId: string;
    readonly targetRoomId?: string;
    readonly label: string;
    readonly position: [number, number, number];
    readonly triggerRadiusMeters: number;
    readonly walkThroughEnabled: boolean;
    readonly requiresFlag?: string;
    readonly lockedMessage?: string;
  }>;
  readonly hotspots: Array<{
    readonly interactableId: string;
    readonly name: string;
    readonly iconKind: string;
    readonly position: [number, number, number];
    readonly inspectText?: string;
    readonly setsFlag?: string;
    readonly requiresFlag?: string;
  }>;
  readonly exits: Array<{
    readonly id: string;
    readonly targetRoomId: string;
    readonly kind: string;
    readonly label: string;
    readonly bidirectional: boolean;
    readonly requiresFlag?: string;
  }>;
}

export interface EngineWorldManifest {
  readonly formatVersion: 1;
  readonly target: EngineExportTarget;
  readonly projectId: string;
  readonly name: string;
  readonly genre: string;
  readonly startingRoomId: string;
  readonly exportedAt: string;
  readonly commercialOnly: boolean;
  readonly omittedAssets: BundleOmittedAsset[];
  readonly rooms: EngineWorldRoomManifest[];
  readonly auditSummary: {
    readonly solvable: boolean;
    readonly roomCount: number;
    readonly bakedRoomCount: number;
    readonly reachableRoomCount: number;
    readonly discoverableCount: number;
    readonly errorCount: number;
    readonly warningCount: number;
  };
}

export interface ExportEnginePackResult {
  readonly target: EngineExportTarget;
  readonly projectId: string;
  readonly projectName: string;
  readonly fileCount: number;
  readonly bakedRoomCount: number;
  readonly outDir?: string;
  readonly zipPath?: string;
  readonly zipBuffer?: Buffer;
  readonly zipSha256?: string;
  readonly zipBytes?: number;
  readonly manifest: EngineWorldManifest;
  readonly omittedAssets: BundleOmittedAsset[];
}

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function buildGodotPostImportScript(): string {
  return `# SPDX-License-Identifier: MIT
# Charter Worlds — Godot 4 EditorScenePostImport for room.collision.glb
# Uses ONLY built-in Godot 4 classes (zero 3rd-party plugin imports).
@tool
extends EditorScenePostImport

func _post_import(scene: Node) -> Object:
\t_walk_node(scene)
\treturn scene

func _walk_node(node: Node) -> void:
\tfor child in node.get_children():
\t\t_walk_node(child)
\tif node is MeshInstance3D and (node.name == "CW_Floor_Nav" or node.name == "CW_Wall_Collider"):
\t\tvar mi := node as MeshInstance3D
\t\tmi.create_trimesh_collision()
\t\tmi.visible = false
\telif node is Node3D and (node.name.begins_with("CW_Portal_") or node.name.begins_with("CW_Hotspot_")):
\t\tvar area := Area3D.new()
\t\tarea.name = node.name + "_Trigger"
\t\tvar shape_node := CollisionShape3D.new()
\t\tvar sphere := SphereShape3D.new()
\t\tvar extras: Variant = node.get_meta("extras", {})
\t\tsphere.radius = float(extras.get("triggerRadiusMeters", 0.75)) if extras is Dictionary else 0.75
\t\tshape_node.shape = sphere
\t\tarea.add_child(shape_node)
\t\tnode.add_child(area)
\t\tvar owner_root := node.owner if node.owner != null else node
\t\tarea.owner = owner_root
\t\tshape_node.owner = owner_root
`;
}

function buildUnitySetupScript(): string {
  return `// SPDX-License-Identifier: MIT
// Charter Worlds — Unity 6 Editor Collision & Marker Helper
// Uses ONLY UnityEngine + UnityEditor (zero 3rd-party Gaussian Splat assembly references).
#if UNITY_EDITOR
using UnityEditor;
using UnityEngine;

public static class CharterWorldSetup
{
    [MenuItem("Tools/Charter Worlds/Configure Selected Room Collision")]
    public static void ConfigureSelectedRoomCollision()
    {
        var root = Selection.activeGameObject;
        if (root == null)
        {
            Debug.LogWarning("[Charter Worlds] Select an imported *.collision.glb GameObject in the Hierarchy first.");
            return;
        }

        int collidersAdded = 0;
        int triggersConfigured = 0;
        foreach (var tr in root.GetComponentsInChildren<Transform>(true))
        {
            if (tr.name == "CW_Floor_Nav" || tr.name == "CW_Wall_Collider")
            {
                var mf = tr.GetComponent<MeshFilter>();
                if (mf != null && mf.sharedMesh != null)
                {
                    var mc = tr.GetComponent<MeshCollider>();
                    if (mc == null) mc = tr.gameObject.AddComponent<MeshCollider>();
                    mc.sharedMesh = mf.sharedMesh;
                    collidersAdded++;
                }
                var mr = tr.GetComponent<MeshRenderer>();
                if (mr != null) mr.enabled = false;
            }
            else if (tr.name.StartsWith("CW_Portal_") || tr.name.StartsWith("CW_Hotspot_"))
            {
                var sc = tr.GetComponent<SphereCollider>();
                if (sc == null) sc = tr.gameObject.AddComponent<SphereCollider>();
                sc.isTrigger = true;
                sc.radius = tr.name.StartsWith("CW_Portal_") ? 0.75f : 0.6f;
                triggersConfigured++;
            }
        }
        Debug.Log($"[Charter Worlds] Configured {collidersAdded} MeshCollider(s) and {triggersConfigured} trigger marker(s) on '{root.name}'.");
    }
}
#endif
`;
}

function buildUe5ImportScript(projectId: string): string {
  return `# SPDX-License-Identifier: MIT
# Charter Worlds — Unreal Engine 5 Editor Python Importer
# Uses ONLY standard 'unreal', 'json', and 'os' modules (zero 3rd-party plugin imports).
import json
import os
import unreal

PACK_DIR = os.path.dirname(os.path.abspath(__file__))
DEST_CONTENT = "/Game/CharterWorlds/${projectId.replace(/[^a-zA-Z0-9_]/g, '_')}"


def import_charter_world():
    manifest_path = os.path.join(PACK_DIR, "world.cw.json")
    with open(manifest_path, "r", encoding="utf-8") as fh:
        manifest = json.load(fh)

    asset_tools = unreal.AssetToolsHelpers.get_asset_tools()
    tasks = []
    for room in manifest.get("rooms", []):
        col_rel = room.get("collisionGlbFile")
        if not col_rel:
            continue
        col_abs = os.path.normpath(os.path.join(PACK_DIR, col_rel))
        if not os.path.exists(col_abs):
            continue
        task = unreal.AssetImportTask()
        task.filename = col_abs
        task.destination_path = DEST_CONTENT
        task.automated = True
        task.replace_existing = True
        task.save = True
        tasks.append(task)

    if tasks:
        asset_tools.import_asset_tasks(tasks)
        unreal.log(f"[Charter Worlds] Imported {len(tasks)} collision GLB room(s) into {DEST_CONTENT}.")
    else:
        unreal.log_warning("[Charter Worlds] No collision GLB files found in world.cw.json.")


if __name__ == "__main__":
    import_charter_world()
`;
}

function buildImportGuideMarkdown(
  target: EngineExportTarget,
  project: WalkWorldProject,
  rooms: readonly EngineWorldRoomManifest[],
): string {
  const bakedRooms = rooms.filter((r) => Boolean(r.splatFile));
  const roomList =
    bakedRooms.length > 0
      ? bakedRooms
          .map((r) => {
            const c = r.bakedCentroidRub
              ? `[${r.bakedCentroidRub[0].toFixed(3)}, ${r.bakedCentroidRub[1].toFixed(3)}, ${r.bakedCentroidRub[2].toFixed(3)}]`
              : '[0, 0, 0]';
            return `- **${r.name}** (\`${r.id}\`): \`${r.splatFile}\` + \`${r.collisionGlbFile}\` · \`bakedCentroidRub\`: \`${c}\` (${r.gaussianCount?.toLocaleString() ?? 0} splats, SH0)`;
          })
          .join('\n')
      : '- No rooms in this export contain baked 3DGS splats.';

  if (target === 'godot') {
    return `# Charter Worlds -> Godot 4 Import Guide (${project.name})

## Pack Contents
- \`world.cw.json\` — Room metadata, spawn/entry poses, portals, hotspots, acoustics, atmosphere, and exact \`bakedCentroidRub\` offsets.
- \`rooms/<id>.ply\` — Destructively normalized SH0-honest 3DGS splats in canonical COLMAP **RDF** (\`+X\` Right, \`+Y\` Down, \`+Z\` Forward, meters).
- \`rooms/<id>.collision.glb\` — Co-registered glTF 2.0 RH \`+Y\`-up collision (\`CW_Floor_Nav\`, \`CW_Wall_Collider\`) and spatial markers (\`CW_Spawn\`, \`CW_Entry_*\`, \`CW_Portal_*\`, \`CW_Hotspot_*\`).
- \`charter_collision_post_import.gd\` — Built-in Godot 4 \`EditorScenePostImport\` script (zero 3rd-party dependencies).

## Rooms Included
${roomList}

## Step-by-Step Setup
1. Copy \`rooms/\`, \`world.cw.json\`, and \`charter_collision_post_import.gd\` into your Godot 4 project (\`res://worlds/${project.id}/\`).
2. Select each \`rooms/<id>.collision.glb\` in the FileSystem dock -> **Import** tab -> assign **Import Script -> Path** to \`charter_collision_post_import.gd\` -> click **Reimport**.
3. **GDGS v3.3.0 (\`godot-gaussian-splatting\`) Alignment Notes:**
   - **Remove \`.glb\` from GDGS import extensions** in Project Settings so Godot's native glTF importer processes \`.collision.glb\` cleanly.
   - GDGS v3.3.0 auto-centers imported \`.ply\` clouds around their geometric centroid. Set each GDGS splat node's \`position\` to its exact \`bakedCentroidRub\` vector from \`world.cw.json\` so the visual splats register 1:1 with \`rooms/<id>.collision.glb\` at \`(0, 0, 0)\`.
4. Place both the splat node and \`rooms/<id>.collision.glb\` under the same room parent node; read \`atmosphere.fogColor\` / \`atmosphere.fogDensity\` from \`world.cw.json\` into a Godot \`WorldEnvironment\` Fog resource if desired.
`;
  }

  if (target === 'unity') {
    return `# Charter Worlds -> Unity 6 Import Guide (${project.name})

## Pack Contents
- \`world.cw.json\` — Room metadata, spawns, portals, hotspots, acoustics, atmosphere, and SH0 provenance.
- \`StreamingAssets/CharterWorlds/<id>.spz\` — Destructively normalized SH0-honest Niantic **SPZ v3** (\`RUB\` \`+X\` Right, \`+Y\` Up, \`-Z\` Forward, meters).
- \`Collisions/<id>.collision.glb\` — Co-registered glTF 2.0 RH \`+Y\`-up collision (\`CW_Floor_Nav\`, \`CW_Wall_Collider\`) and spatial marker nodes.
- \`Editor/CharterWorldSetup.cs\` — Compile-safe \`#if UNITY_EDITOR\` setup script using ONLY \`UnityEngine\` + \`UnityEditor\` (zero 3rd-party splat assembly references).

## Rooms Included
${roomList}

## Step-by-Step Setup
1. Copy \`StreamingAssets/\`, \`Collisions/\`, \`Editor/CharterWorldSetup.cs\`, and \`world.cw.json\` into your Unity \`Assets/\` folder.
2. Import \`Collisions/<id>.collision.glb\` via Unity **glTFast** (\`com.unity.cloud.gltfast\`), drag it into your scene at \`(0, 0, 0)\`, select it, and run **Tools -> Charter Worlds -> Configure Selected Room Collision**.
3. **Gaussian Splat Plugin Alignment Notes:**
   - **\`arloopa/UnitySplats\` + \`glTFast\`:** Both load standard right-handed \`+Y\`-up glTF/SPZ; if your \`glTFast\` import rotates the root by \`180°\` around \`+Y\`, apply a matching \`180°\` Y-yaw offset to the splat container so splats and \`Collisions/<id>.collision.glb\` align 1:1.
   - **\`aras-p/UnityGaussianSplatting\`:** Expects COLMAP Y-down orientation; set the splat object rotation to \`Euler(0, 0, 180)\` (or re-export via \`--target godot\` for canonical COLMAP \`.ply\`).
`;
  }

  if (target === 'ue5') {
    return `# Charter Worlds -> Unreal Engine 5 Import Guide (${project.name})

## Pack Contents
- \`world.cw.json\` — Room metadata, spawns, portals, hotspots, acoustics, atmosphere, and SH0 provenance.
- \`rooms/<id>.ply\` — Destructively normalized SH0-honest 3DGS splats in canonical COLMAP **RDF meters** (NEVER pre-scaled x100 or pre-rotated to \`+Z\`-up — UE5 3DGS plugins convert meters -> cm and \`Y -> Z\` natively on import), with \`alpha < 0.02\` pruned to prevent UE5 TSR ghosting.
- \`rooms/<id>.collision.glb\` — Co-registered glTF 2.0 collision (\`CW_Floor_Nav\`, \`CW_Wall_Collider\`) and spatial marker nodes.
- \`import_charter_world.py\` — Built-in UE5 Editor Python script (uses ONLY \`unreal\`, \`json\`, \`os\`).

## Rooms Included
${roomList}

## Step-by-Step Setup
1. Enable Unreal Engine's built-in **Python Editor Script Plugin** and **glTF Importer**.
2. In the UE5 Output Log (switched to **Python**), execute \`import_charter_world.py\` to import \`rooms/<id>.collision.glb\` into \`/Game/CharterWorlds/\`.
3. Import \`rooms/<id>.ply\` using your preferred UE5 3DGS plugin (e.g., XVERSE / Luma / Niagara 3DGS) at its default COLMAP meter import settings — do not disable automatic cm (\`x100\`) or \`+Z\`-up conversion.
4. Place the collision room and splat actor at the same world origin \`(0, 0, 0)\` and configure **Collision Complexity -> Use Complex Collision As Simple** on \`CW_Floor_Nav\` and \`CW_Wall_Collider\`.
`;
  }

  return `# Charter Worlds -> glTF 2.0 (KHR_gaussian_splatting) Import Guide (${project.name})

## Pack Contents
- \`world.cw.json\` — Room metadata, spawns, portals, hotspots, acoustics, atmosphere, and SH0 provenance.
- \`rooms/<id>.splat.glb\` — Ratified Khronos **\`KHR_gaussian_splatting\`** binary glTF 2.0 (\`RUB\` RH \`+Y\`-up meters, \`(x, y, z, w)\` \`ROTATION\`, linear \`SCALE\`, post-sigmoid \`OPACITY\`, \`SH_DEGREE_0_COEF_0\`, plus normalized \`COLOR_0\` fallback; declared in \`extensionsUsed\` only).
- \`rooms/<id>.collision.glb\` — Co-registered glTF 2.0 collision (\`CW_Floor_Nav\`, \`CW_Wall_Collider\`) and spatial marker nodes in the exact same vertex coordinate frame.

## Rooms Included
${roomList}

## Zero-Offset Identity Registration
Both \`rooms/<id>.splat.glb\` and \`rooms/<id>.collision.glb\` share an **exact \`Identity\` \`(0, 0, 0)\` RH \`+Y\`-up meter coordinate space**. Import both into **Blender 5.3+**, **PlayCanvas**, **\`shiena/godot-gsplat\`**, or **\`arloopa/UnitySplats\`** at transform \`(0, 0, 0)\` with zero rotation, scale, or centroid offsets required.
`;
}

/**
 * Exports a co-registered multi-engine asset pack (`godot`, `unity`, `ue5`, or `gltf`) to a folder
 * (`--out`) and/or deterministic PKZIP archive (`--zip` / in-memory buffer for Studio HTTP download).
 * Enforces identical `--commercial-only` / `--strip-nc` SPDX license gates as `.cwbundle.tgz`.
 */
export function exportEnginePack(
  store: ProjectStore,
  projectId: string,
  options: ExportEnginePackOptions,
): ExportEnginePackResult {
  const { target } = options;
  if (!isEngineExportTarget(target)) {
    throw new Error(
      `Unsupported engine export target "${String(target)}" (expected godot, unity, ue5, or gltf)`,
    );
  }

  const exportedAt = options.exportedAt ?? '2026-12-10T00:00:00.000Z';
  const collected = collectExportProjectAssets(store, projectId, {
    commercialOnly: options.commercialOnly,
    stripNc: options.stripNc,
    exportedAt,
  });

  const project = collected.project;
  const audit = auditTownReachability(project);
  const byPath = new Map<string, Buffer>();
  const roomManifests: EngineWorldRoomManifest[] = [];
  let bakedRoomCount = 0;

  for (const room of project.rooms) {
    const splat = room.neural.bakedSplat;
    const roomExits = project.exits.filter(
      (e) => e.fromRoomId === room.id || (e.bidirectional && e.toRoomId === room.id),
    );
    const exitById = new Map(roomExits.map((e) => [e.id, e]));
    const interactableById = new Map(room.interactables.map((ia) => [ia.id, ia]));

    let splatFile: string | undefined;
    let collisionGlbFile: string | undefined;
    let splatFormat: EngineWorldRoomManifest['splatFormat'];
    let bakedCentroidRub: [number, number, number] | undefined;
    let shDegreeIn: number | undefined;
    let shDegreeOut: 0 | undefined;
    let higherOrderShStripped: boolean | undefined;
    let gaussianCount: number | undefined;
    let prunedCount: number | undefined;

    if (splat) {
      const rawSplatAsset = collected.assetEntries.get(splat.relativePath);
      if (rawSplatAsset) {
        const decodedSource = decodeSplatSyncForBake(rawSplatAsset.data, splat.format);
        const baked = bakeNormalizedSplat(decodedSource.cloud, {
          transform: splat.transform,
          cropBox: splat.cropBox,
          atmosphere: splat.atmosphere,
          pruneAlphaBelow: target === 'ue5' ? 0.02 : 0,
          shDegreeIn: decodedSource.shDegreeIn,
        });

        let splatBuf: Buffer;
        if (target === 'godot') {
          splatFile = `rooms/${room.id}.ply`;
          collisionGlbFile = `rooms/${room.id}.collision.glb`;
          splatFormat = 'ply-rdf-meters';
          splatBuf = encodeBakedPlyRdf(baked.cloud);
        } else if (target === 'unity') {
          splatFile = `StreamingAssets/CharterWorlds/${room.id}.spz`;
          collisionGlbFile = `Collisions/${room.id}.collision.glb`;
          splatFormat = 'spz-v3-rub';
          splatBuf = encodeBakedSpzV3(baked.cloud);
        } else if (target === 'ue5') {
          splatFile = `rooms/${room.id}.ply`;
          collisionGlbFile = `rooms/${room.id}.collision.glb`;
          splatFormat = 'ply-rdf-meters';
          splatBuf = encodeBakedPlyRdf(baked.cloud);
        } else {
          splatFile = `rooms/${room.id}.splat.glb`;
          collisionGlbFile = `rooms/${room.id}.collision.glb`;
          splatFormat = 'khr-gaussian-splatting-glb';
          splatBuf = Buffer.from(encodeBakedSplatGlb(baked.cloud, room.id));
        }
        byPath.set(splatFile, splatBuf);

        // Reuse fresh WalkGrid or auto-extract on-the-fly so every 3DGS room always ships room.collision.glb
        const expectedHash = computeWalkGridTransformHash(
          splat.transform,
          splat.cropBox,
          splat.captureEnvelope,
        );
        const existingGrid = splat.walkGrid;
        let walkGridData = existingGrid;
        let decodedGrid =
          existingGrid && existingGrid.sourceTransformHash === expectedHash
            ? (() => {
                try {
                  return decodeWalkGrid(existingGrid);
                } catch {
                  return null;
                }
              })()
            : null;

        if (!walkGridData || !decodedGrid) {
          const extracted = extractWalkGrid(decodedSource.cloud, {
            transform: splat.transform,
            cropBox: splat.cropBox,
            spawnPose: splat.spawnPose,
            entryPoses: splat.entryPoses,
            portalAnchors: splat.portalAnchors,
            walkOverrides: splat.walkOverrides,
            captureEnvelope: splat.captureEnvelope,
          });
          walkGridData = extracted.walkGrid;
          decodedGrid = extracted.decoded;
        }

        const collisionBytes = buildRoomCollisionGlb(room, walkGridData, decodedGrid, {
          roomExits,
        });
        byPath.set(collisionGlbFile, Buffer.from(collisionBytes));

        bakedCentroidRub = baked.bakedCentroidRub;
        shDegreeIn = baked.shDegreeIn;
        shDegreeOut = 0;
        higherOrderShStripped = baked.higherOrderShStripped;
        gaussianCount = baked.outputCount;
        prunedCount = baked.prunedCount;
        bakedRoomCount++;
      }
    }

    const portals = Object.entries(splat?.portalAnchors ?? {})
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([exitId, anchor]) => {
        const exit = exitById.get(exitId);
        const targetRoomId = exit
          ? exit.fromRoomId === room.id
            ? exit.toRoomId
            : exit.fromRoomId
          : undefined;
        return {
          exitId,
          ...(targetRoomId ? { targetRoomId } : {}),
          label: anchor.label ?? exit?.transitionLabel ?? exitId,
          position: [anchor.position[0], anchor.position[1], anchor.position[2]] as [
            number,
            number,
            number,
          ],
          triggerRadiusMeters: anchor.triggerRadiusMeters,
          walkThroughEnabled: anchor.walkThroughEnabled,
          ...(exit?.requiresFlag ? { requiresFlag: exit.requiresFlag } : {}),
          ...(exit?.lockedMessage ? { lockedMessage: exit.lockedMessage } : {}),
        };
      });

    const hotspots = Object.entries(splat?.hotspotAnchors ?? {})
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([interactableId, pin]) => {
        const ia = interactableById.get(interactableId);
        return {
          interactableId,
          name: ia?.name ?? interactableId,
          iconKind: ia?.iconKind ?? 'inspect',
          position: [pin.position[0], pin.position[1], pin.position[2]] as [
            number,
            number,
            number,
          ],
          ...(ia?.inspectText ? { inspectText: ia.inspectText } : {}),
          ...(ia?.setsFlag ? { setsFlag: ia.setsFlag } : {}),
          ...(ia?.requiresFlag ? { requiresFlag: ia.requiresFlag } : {}),
        };
      });

    roomManifests.push({
      id: room.id,
      name: room.name,
      scaleKind: room.scaleKind,
      ...(splatFile ? { splatFile } : {}),
      ...(collisionGlbFile ? { collisionGlbFile } : {}),
      ...(splatFormat ? { splatFormat } : {}),
      ...(bakedCentroidRub ? { bakedCentroidRub } : {}),
      ...(shDegreeIn !== undefined ? { shDegreeIn } : {}),
      ...(shDegreeOut !== undefined ? { shDegreeOut } : {}),
      ...(higherOrderShStripped !== undefined ? { higherOrderShStripped } : {}),
      ...(gaussianCount !== undefined ? { gaussianCount } : {}),
      ...(prunedCount !== undefined ? { prunedCount } : {}),
      ...(splat ? { atmosphere: normalizeSplatAtmosphere(splat.atmosphere) } : {}),
      acoustics: inferRoomAcousticProfile(room),
      spawns: {
        default: splat?.spawnPose ?? {
          position: [...DEFAULT_SPLAT_SPAWN_POSE.position],
          yawDeg: DEFAULT_SPLAT_SPAWN_POSE.yawDeg,
          moveRadiusMeters: DEFAULT_SPLAT_SPAWN_POSE.moveRadiusMeters,
        },
        entries: splat?.entryPoses ?? {},
      },
      portals,
      hotspots,
      exits: roomExits.map((e) => ({
        id: e.id,
        targetRoomId: e.fromRoomId === room.id ? e.toRoomId : e.fromRoomId,
        kind: e.kind,
        label: e.transitionLabel,
        bidirectional: e.bidirectional,
        ...(e.requiresFlag ? { requiresFlag: e.requiresFlag } : {}),
      })),
    });
  }

  const manifest: EngineWorldManifest = {
    formatVersion: 1,
    target,
    projectId: project.id,
    name: project.name,
    genre: project.genre,
    startingRoomId: project.startingRoomId,
    exportedAt,
    commercialOnly: Boolean(options.commercialOnly),
    omittedAssets: collected.manifest.omittedAssets,
    rooms: roomManifests,
    auditSummary: {
      solvable: audit.solvable,
      roomCount: project.rooms.length,
      bakedRoomCount,
      reachableRoomCount: audit.reachableRoomIds.length,
      discoverableCount: audit.discoverableCount,
      errorCount: audit.findings.filter((f) => f.severity === 'error').length,
      warningCount: audit.findings.filter((f) => f.severity === 'warning').length,
    },
  };

  byPath.set('world.cw.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8'));
  byPath.set('IMPORT.md', Buffer.from(buildImportGuideMarkdown(target, project, roomManifests), 'utf8'));

  if (target === 'godot') {
    byPath.set('charter_collision_post_import.gd', Buffer.from(buildGodotPostImportScript(), 'utf8'));
  } else if (target === 'unity') {
    byPath.set('Editor/CharterWorldSetup.cs', Buffer.from(buildUnitySetupScript(), 'utf8'));
  } else if (target === 'ue5') {
    byPath.set('import_charter_world.py', Buffer.from(buildUe5ImportScript(project.id), 'utf8'));
  }

  const allEntries: ZipEntryInput[] = [...byPath.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, data]) => ({ path, data }));

  let resolvedOutDir: string | undefined;
  if (options.outDir) {
    const outTarget = resolve(options.outDir);
    mkdirSync(outTarget, { recursive: true });
    const outReal = realpathSync(outTarget);
    for (const entry of allEntries) {
      const dest = resolveContainedPath(outReal, entry.path);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, entry.data);
    }
    resolvedOutDir = outReal;
  }

  let zipBuffer: Buffer | undefined;
  let zipSha256: string | undefined;
  let zipBytes: number | undefined;
  let resolvedZipPath: string | undefined;

  if (options.zipPath || options.returnZipBuffer) {
    zipBuffer = encodeDeterministicZip(allEntries);
    zipSha256 = sha256Hex(zipBuffer);
    zipBytes = zipBuffer.byteLength;
    if (options.zipPath) {
      resolvedZipPath = resolve(options.zipPath);
      mkdirSync(dirname(resolvedZipPath), { recursive: true });
      writeFileSync(resolvedZipPath, zipBuffer);
    }
  }

  return {
    target,
    projectId: project.id,
    projectName: project.name,
    fileCount: allEntries.length,
    bakedRoomCount,
    outDir: resolvedOutDir,
    zipPath: resolvedZipPath,
    zipBuffer: options.returnZipBuffer ? zipBuffer : undefined,
    zipSha256,
    zipBytes,
    manifest,
    omittedAssets: collected.manifest.omittedAssets,
  };
}
