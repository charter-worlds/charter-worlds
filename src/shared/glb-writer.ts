// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/glb-writer.ts
// Zero-dependency deterministic binary glTF 2.0 (.glb) collision & spatial marker exporter.
// Emits CW_Floor_Nav (2D coplanar-merged +Y CCW quads + step risers), CW_Wall_Collider
// (1D greedy-merged inward-facing CCW barrier quads), exact POSITION min/max, and empty glTF
// marker nodes (CW_Spawn, CW_Entry_*, CW_Portal_*, CW_Hotspot_*) with structured extras.
// NEVER imported by `src/player/`.

import type { BakedSplatRef, ExitEdge, RoomNode, WalkGridData } from './schema.js';
import { DEFAULT_SPLAT_SPAWN_POSE } from './splat-math.js';
import {
  WALK_CELL_BLOCKED,
  decodeWalkGrid,
  type DecodedWalkGrid,
} from './walk-grid-runtime.js';

export const GLB_MAGIC = 0x46546c67; // 'glTF'
export const GLB_VERSION = 2;
export const GLB_CHUNK_JSON = 0x4e4f534a; // 'JSON'
export const GLB_CHUNK_BIN = 0x004e4942; // 'BIN\0'
/** Frozen Charter Worlds spatial marker & glTF extras schema version (v0.10.0+). */
export const CW_SCHEMA_VERSION = '1.0' as const;

const WALL_HEIGHT_METERS = 2.4;
const DEFAULT_MAX_STEP_METERS = 0.3;

export interface BuildRoomCollisionGlbOptions {
  readonly roomExits?: readonly ExitEdge[];
  /** Author-supplied markers for collision-only room exports. */
  readonly markers?: Pick<BakedSplatRef, 'spawnPose' | 'portalAnchors' | 'entryPoses' | 'hotspotAnchors' | 'occupantAnchors'>;
  readonly maxStepMeters?: number;
  readonly wallHeightMeters?: number;
}

interface MeshGeometryBuilder {
  positions: number[];
  normals: number[];
  indices: number[];
}

function createGeomBuilder(): MeshGeometryBuilder {
  return { positions: [], normals: [], indices: [] };
}

function pushQuad(
  g: MeshGeometryBuilder,
  v0: readonly [number, number, number],
  v1: readonly [number, number, number],
  v2: readonly [number, number, number],
  v3: readonly [number, number, number],
  normal: readonly [number, number, number],
): void {
  const base = g.positions.length / 3;
  g.positions.push(
    v0[0], v0[1], v0[2],
    v1[0], v1[1], v1[2],
    v2[0], v2[1], v2[2],
    v3[0], v3[1], v3[2],
  );
  for (let i = 0; i < 4; i++) {
    g.normals.push(normal[0], normal[1], normal[2]);
  }
  g.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/** Emits a vertical quad along constant X (`x = xEdge`) with CCW normal `+X` or `-X`. */
function pushVerticalXQuad(
  g: MeshGeometryBuilder,
  xEdge: number,
  z0: number,
  z1: number,
  yLo: number,
  yHi: number,
  normalSignX: 1 | -1,
): void {
  if (normalSignX === 1) {
    // e1 = (0, +dy, 0), e2 = (0, +dy, +dz) -> e1 x e2 = (+dy*dz, 0, 0) = +X
    pushQuad(
      g,
      [xEdge, yLo, z0],
      [xEdge, yHi, z0],
      [xEdge, yHi, z1],
      [xEdge, yLo, z1],
      [1, 0, 0],
    );
  } else {
    // e1 = (0, 0, +dz), e2 = (0, +dy, +dz) -> e1 x e2 = (-dy*dz, 0, 0) = -X
    pushQuad(
      g,
      [xEdge, yLo, z0],
      [xEdge, yLo, z1],
      [xEdge, yHi, z1],
      [xEdge, yHi, z0],
      [-1, 0, 0],
    );
  }
}

/** Emits a vertical quad along constant Z (`z = zEdge`) with CCW normal `+Z` or `-Z`. */
function pushVerticalZQuad(
  g: MeshGeometryBuilder,
  zEdge: number,
  x0: number,
  x1: number,
  yLo: number,
  yHi: number,
  normalSignZ: 1 | -1,
): void {
  if (normalSignZ === 1) {
    // e1 = (+dx, 0, 0), e2 = (+dx, +dy, 0) -> e1 x e2 = (0, 0, +dx*dy) = +Z
    pushQuad(
      g,
      [x0, yLo, zEdge],
      [x1, yLo, zEdge],
      [x1, yHi, zEdge],
      [x0, yHi, zEdge],
      [0, 0, 1],
    );
  } else {
    // e1 = (0, +dy, 0), e2 = (+dx, +dy, 0) -> e1 x e2 = (0, 0, -dx*dy) = -Z
    pushQuad(
      g,
      [x0, yLo, zEdge],
      [x0, yHi, zEdge],
      [x1, yHi, zEdge],
      [x1, yLo, zEdge],
      [0, 0, -1],
    );
  }
}

function buildFloorNavGeometry(
  grid: DecodedWalkGrid,
  maxStepMeters: number,
): MeshGeometryBuilder {
  const g = createGeomBuilder();
  const { width, height, cellSizeMeters: cs, originX, originY, originZ, heightStepMeters, cells } =
    grid;
  const used = new Uint8Array(width * height);

  // 1. 2D coplanar greedy-merged +Y CCW walkable floor quads
  for (let gz = 0; gz < height; gz++) {
    for (let gx = 0; gx < width; gx++) {
      const idx = gz * width + gx;
      const v = cells[idx]!;
      if (v === WALK_CELL_BLOCKED || used[idx]) continue;

      let wRun = 1;
      while (
        gx + wRun < width &&
        !used[gz * width + gx + wRun] &&
        cells[gz * width + gx + wRun] === v
      ) {
        wRun++;
      }

      let hRun = 1;
      outer: while (gz + hRun < height) {
        const rowOff = (gz + hRun) * width;
        for (let dx = 0; dx < wRun; dx++) {
          if (used[rowOff + gx + dx] || cells[rowOff + gx + dx] !== v) {
            break outer;
          }
        }
        hRun++;
      }

      for (let dz = 0; dz < hRun; dz++) {
        const rowOff = (gz + dz) * width;
        for (let dx = 0; dx < wRun; dx++) {
          used[rowOff + gx + dx] = 1;
        }
      }

      const x0 = originX + gx * cs;
      const x1 = originX + (gx + wRun) * cs;
      const z0 = originZ + gz * cs;
      const z1 = originZ + (gz + hRun) * cs;
      const y = originY + v * heightStepMeters;

      // e1 = (0, 0, +dz), e2 = (+dx, 0, +dz) -> e1 x e2 = (0, +dx*dz, 0) = +Y CCW
      pushQuad(g, [x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0], [0, 1, 0]);
    }
  }

  // 2. Vertical step-riser quads connecting adjacent walkable cells with 0 < |Δy| <= maxStepMeters
  for (let gz = 0; gz < height; gz++) {
    for (let gx = 0; gx < width; gx++) {
      const vA = cells[gz * width + gx]!;
      if (vA === WALK_CELL_BLOCKED) continue;
      const yA = originY + vA * heightStepMeters;

      // +X neighbor
      if (gx + 1 < width) {
        const vB = cells[gz * width + gx + 1]!;
        if (vB !== WALK_CELL_BLOCKED && vB !== vA) {
          const yB = originY + vB * heightStepMeters;
          const dy = Math.abs(yB - yA);
          if (dy > 1e-4 && dy <= maxStepMeters + 1e-5) {
            const xEdge = originX + (gx + 1) * cs;
            const z0 = originZ + gz * cs;
            const z1 = z0 + cs;
            // Face the lower cell so climbing players/NavMesh see an outward riser face
            pushVerticalXQuad(g, xEdge, z0, z1, Math.min(yA, yB), Math.max(yA, yB), yB > yA ? -1 : 1);
          }
        }
      }

      // +Z neighbor
      if (gz + 1 < height) {
        const vB = cells[(gz + 1) * width + gx]!;
        if (vB !== WALK_CELL_BLOCKED && vB !== vA) {
          const yB = originY + vB * heightStepMeters;
          const dy = Math.abs(yB - yA);
          if (dy > 1e-4 && dy <= maxStepMeters + 1e-5) {
            const zEdge = originZ + (gz + 1) * cs;
            const x0 = originX + gx * cs;
            const x1 = x0 + cs;
            pushVerticalZQuad(g, zEdge, x0, x1, Math.min(yA, yB), Math.max(yA, yB), yB > yA ? -1 : 1);
          }
        }
      }
    }
  }

  return g;
}

function buildWallColliderGeometry(
  grid: DecodedWalkGrid,
  maxStepMeters: number,
  wallHeightMeters: number,
): MeshGeometryBuilder {
  const g = createGeomBuilder();
  const { width, height, cellSizeMeters: cs, originX, originY, originZ, heightStepMeters, cells } =
    grid;

  const isWallNeighbor = (gx: number, gz: number, ySelf: number): boolean => {
    if (gx < 0 || gz < 0 || gx >= width || gz >= height) return true;
    const v = cells[gz * width + gx]!;
    if (v === WALK_CELL_BLOCKED) return true;
    return Math.abs(originY + v * heightStepMeters - ySelf) > maxStepMeters + 1e-5;
  };

  // Horizontal wall edges (constant Z: North = +Z inward normal, South = -Z inward normal)
  for (const [dzNeighbor, edgeOffset, normalSignZ] of [
    [-1, 0, 1],
    [1, 1, -1],
  ] as const) {
    for (let gz = 0; gz < height; gz++) {
      const zEdge = originZ + (gz + edgeOffset) * cs;
      let gx = 0;
      while (gx < width) {
        const v = cells[gz * width + gx]!;
        if (v === WALK_CELL_BLOCKED) {
          gx++;
          continue;
        }
        const y0 = originY + v * heightStepMeters;
        if (!isWallNeighbor(gx, gz + dzNeighbor, y0)) {
          gx++;
          continue;
        }
        const startGx = gx;
        gx++;
        while (gx < width) {
          const vn = cells[gz * width + gx]!;
          if (vn !== v) break;
          if (!isWallNeighbor(gx, gz + dzNeighbor, y0)) break;
          gx++;
        }
        const x0 = originX + startGx * cs;
        const x1 = originX + gx * cs;
        pushVerticalZQuad(g, zEdge, x0, x1, y0, y0 + wallHeightMeters, normalSignZ);
      }
    }
  }

  // Vertical wall edges (constant X: West = +X inward normal, East = -X inward normal)
  for (const [dxNeighbor, edgeOffset, normalSignX] of [
    [-1, 0, 1],
    [1, 1, -1],
  ] as const) {
    for (let gx = 0; gx < width; gx++) {
      const xEdge = originX + (gx + edgeOffset) * cs;
      let gz = 0;
      while (gz < height) {
        const v = cells[gz * width + gx]!;
        if (v === WALK_CELL_BLOCKED) {
          gz++;
          continue;
        }
        const y0 = originY + v * heightStepMeters;
        if (!isWallNeighbor(gx + dxNeighbor, gz, y0)) {
          gz++;
          continue;
        }
        const startGz = gz;
        gz++;
        while (gz < height) {
          const vn = cells[gz * width + gx]!;
          if (vn !== v) break;
          if (!isWallNeighbor(gx + dxNeighbor, gz, y0)) break;
          gz++;
        }
        const z0 = originZ + startGz * cs;
        const z1 = originZ + gz * cs;
        pushVerticalXQuad(g, xEdge, z0, z1, y0, y0 + wallHeightMeters, normalSignX);
      }
    }
  }

  return g;
}

function yawDegToGltfQuat(yawDeg: number): [number, number, number, number] {
  const half = ((yawDeg * Math.PI) / 180) * 0.5;
  return [0, Math.sin(half), 0, Math.cos(half)];
}

function computePositionMinMax(positions: Float32Array): {
  min: [number, number, number];
  max: [number, number, number];
} {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!;
    const y = positions[i + 1]!;
    const z = positions[i + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
  };
}

/**
 * Builds a deterministic, standards-compliant binary glTF 2.0 `.glb` containing:
 * - `CW_Floor_Nav` (2D coplanar-merged +Y CCW floor quads + step risers)
 * - `CW_Wall_Collider` (1D greedy-merged 2.4 m inward-facing CCW barrier quads)
 * - Empty marker nodes (`CW_Spawn`, `CW_Entry_<from>`, `CW_Portal_<exitId>`, `CW_Hotspot_<id>`)
 *   carrying structured `extras` so Godot/Unity/UE5/Blender auto-convert every coordinate.
 */
export function buildRoomCollisionGlb(
  room: RoomNode,
  walkGrid: WalkGridData,
  decodedOverride?: DecodedWalkGrid,
  options: BuildRoomCollisionGlbOptions = {},
): Uint8Array {
  const decoded = decodedOverride ?? decodeWalkGrid(walkGrid);
  const maxStep = options.maxStepMeters ?? DEFAULT_MAX_STEP_METERS;
  const wallHeight = options.wallHeightMeters ?? WALL_HEIGHT_METERS;

  const floorGeom = buildFloorNavGeometry(decoded, maxStep);
  const wallGeom = buildWallColliderGeometry(decoded, maxStep, wallHeight);

  const binChunks: Uint8Array[] = [];
  let binOffset = 0;

  const bufferViews: Array<Record<string, unknown>> = [];
  const accessors: Array<Record<string, unknown>> = [];
  const meshes: Array<Record<string, unknown>> = [];
  const nodes: Array<Record<string, unknown>> = [];
  const rootChildren: number[] = [];

  const appendBin = (typed: Float32Array | Uint32Array, target: number): number => {
    const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
    const pad = (4 - (bytes.byteLength & 3)) & 3;
    const viewIndex = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: binOffset,
      byteLength: bytes.byteLength,
      target,
    });
    binChunks.push(bytes);
    if (pad > 0) binChunks.push(new Uint8Array(pad));
    binOffset += bytes.byteLength + pad;
    return viewIndex;
  };

  const addMeshNode = (name: string, geom: MeshGeometryBuilder, extras: Record<string, unknown>) => {
    if (geom.indices.length === 0 || geom.positions.length === 0) return;
    const posArr = new Float32Array(geom.positions);
    const normArr = new Float32Array(geom.normals);
    const idxArr = new Uint32Array(geom.indices);
    const { min, max } = computePositionMinMax(posArr);

    const posView = appendBin(posArr, 34962); // ARRAY_BUFFER
    const normView = appendBin(normArr, 34962);
    const idxView = appendBin(idxArr, 34963); // ELEMENT_ARRAY_BUFFER

    const posAcc = accessors.length;
    accessors.push({
      bufferView: posView,
      componentType: 5126, // FLOAT
      count: posArr.length / 3,
      type: 'VEC3',
      min,
      max,
    });
    const normAcc = accessors.length;
    accessors.push({
      bufferView: normView,
      componentType: 5126,
      count: normArr.length / 3,
      type: 'VEC3',
    });
    const idxAcc = accessors.length;
    accessors.push({
      bufferView: idxView,
      componentType: 5125, // UNSIGNED_INT
      count: idxArr.length,
      type: 'SCALAR',
    });

    const meshIndex = meshes.length;
    meshes.push({
      name,
      primitives: [
        {
          attributes: { POSITION: posAcc, NORMAL: normAcc },
          indices: idxAcc,
          mode: 4, // TRIANGLES
        },
      ],
    });

    const nodeIndex = nodes.length;
    nodes.push({ name, mesh: meshIndex, extras });
    rootChildren.push(nodeIndex);
  };

  // Reserve index 0 for root room node
  nodes.push({
    name: `CW_Room_${room.id}`,
    children: rootChildren,
    extras: {
      cw_schema_version: CW_SCHEMA_VERSION,
      cwKind: 'roomRoot',
      roomId: room.id,
      roomName: room.name,
      cellSizeMeters: decoded.cellSizeMeters,
      reachableCellCount: walkGrid.reachableCellCount,
      sourceTransformHash: walkGrid.sourceTransformHash,
    },
  });

  addMeshNode('CW_Floor_Nav', floorGeom, {
    cwKind: 'floorNav',
    roomId: room.id,
    triangleCount: floorGeom.indices.length / 3,
  });
  addMeshNode('CW_Wall_Collider', wallGeom, {
    cwKind: 'wallCollider',
    roomId: room.id,
    wallHeightMeters: wallHeight,
    triangleCount: wallGeom.indices.length / 3,
  });

  // Spatial marker nodes (auto-converted to native engine coordinates by glTF importers!)
  const splat = options.markers ?? room.neural.bakedSplat;
  const spawn = splat?.spawnPose ?? DEFAULT_SPLAT_SPAWN_POSE;
  rootChildren.push(nodes.length);
  nodes.push({
    name: 'CW_Spawn',
    translation: [spawn.position[0], spawn.position[1], spawn.position[2]],
    rotation: yawDegToGltfQuat(spawn.yawDeg),
    extras: {
      cw_schema_version: CW_SCHEMA_VERSION,
      cwKind: 'spawn',
      roomId: room.id,
      yawDeg: spawn.yawDeg,
      moveRadiusMeters: spawn.moveRadiusMeters,
    },
  });

  const entryEntries = Object.entries(splat?.entryPoses ?? {}).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  for (const [fromRoomId, pose] of entryEntries) {
    rootChildren.push(nodes.length);
    nodes.push({
      name: `CW_Entry_${fromRoomId}`,
      translation: [pose.position[0], pose.position[1], pose.position[2]],
      rotation: yawDegToGltfQuat(pose.yawDeg),
      extras: {
        cw_schema_version: CW_SCHEMA_VERSION,
        cwKind: 'entry',
        roomId: room.id,
        fromRoomId,
        yawDeg: pose.yawDeg,
        moveRadiusMeters: pose.moveRadiusMeters,
      },
    });
  }

  const exitById = new Map((options.roomExits ?? []).map((e) => [e.id, e]));
  const portalEntries = Object.entries(splat?.portalAnchors ?? {}).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  for (const [exitId, anchor] of portalEntries) {
    const exit = exitById.get(exitId);
    const targetRoomId = exit
      ? exit.fromRoomId === room.id
        ? exit.toRoomId
        : exit.fromRoomId
      : undefined;
    rootChildren.push(nodes.length);
    nodes.push({
      name: `CW_Portal_${exitId}`,
      translation: [anchor.position[0], anchor.position[1], anchor.position[2]],
      extras: {
        cw_schema_version: CW_SCHEMA_VERSION,
        cwKind: 'portal',
        roomId: room.id,
        exitId,
        ...(targetRoomId ? { targetRoomId } : {}),
        label: anchor.label ?? exit?.transitionLabel ?? exitId,
        triggerRadiusMeters: anchor.triggerRadiusMeters,
        walkThroughEnabled: anchor.walkThroughEnabled,
        ...(exit?.requiresFlag ? { requiresFlag: exit.requiresFlag } : {}),
        ...(exit?.lockedMessage ? { lockedMessage: exit.lockedMessage } : {}),
        ...(exit?.transitionNarration ? { transitionNarration: exit.transitionNarration } : {}),
      },
    });
  }

  const interactableById = new Map(room.interactables.map((ia) => [ia.id, ia]));
  const hotspotEntries = Object.entries(splat?.hotspotAnchors ?? {}).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  for (const [interactableId, pin] of hotspotEntries) {
    const ia = interactableById.get(interactableId);
    rootChildren.push(nodes.length);
    nodes.push({
      name: `CW_Hotspot_${interactableId}`,
      translation: [pin.position[0], pin.position[1], pin.position[2]],
      extras: {
        cw_schema_version: CW_SCHEMA_VERSION,
        cwKind: 'hotspot',
        roomId: room.id,
        interactableId,
        name: ia?.name ?? interactableId,
        iconKind: ia?.iconKind ?? 'inspect',
        ...(ia?.inspectText ? { inspectText: ia.inspectText } : {}),
        ...(ia?.setsFlag ? { setsFlag: ia.setsFlag } : {}),
        ...(ia?.requiresFlag ? { requiresFlag: ia.requiresFlag } : {}),
        ...(pin.propMachine
          ? {
              propInitialState: pin.propMachine.initialState,
              propStates: pin.propMachine.states.map((s) => s.id),
              propMachine: {
                initialState: pin.propMachine.initialState,
                states: pin.propMachine.states.map((s) => ({
                  id: s.id,
                  ...(s.label ? { label: s.label } : {}),
                  visible: s.visible !== false,
                  ...(s.spriteLayerIndex !== undefined
                    ? { spriteLayerIndex: s.spriteLayerIndex }
                    : {}),
                  ...(s.collisionRadiusMeters !== undefined
                    ? { collisionRadiusMeters: s.collisionRadiusMeters }
                    : {}),
                  ...(s.standeeVisual?.relativePath
                    ? {
                        standeeSpritePath: s.standeeVisual.relativePath,
                        standeeKind: s.standeeVisual.kind,
                        frameCount: s.standeeVisual.frameCount,
                      }
                    : {}),
                })),
                ...(pin.standeeVisual
                  ? {
                      standeeKind: pin.standeeVisual.kind,
                      frameCount: pin.standeeVisual.frameCount,
                    }
                  : {}),
              },
            }
          : {}),
        ...(pin.rpgTrigger
          ? {
              rpgTrigger: {
                verb: pin.rpgTrigger.verb,
                ...(pin.rpgTrigger.dialogueId ? { dialogueId: pin.rpgTrigger.dialogueId } : {}),
                ...(pin.rpgTrigger.questId ? { questId: pin.rpgTrigger.questId } : {}),
              },
            }
          : {}),
        ...(pin.standeeVisual?.relativePath
          ? {
              standeeSpritePath: pin.standeeVisual.relativePath,
              standeeKind: pin.standeeVisual.kind,
              frameCount: pin.standeeVisual.frameCount,
              worldWidthMeters: pin.standeeVisual.worldWidthMeters,
              worldHeightMeters: pin.standeeVisual.worldHeightMeters,
            }
          : {}),
      },
    });
  }

  const occupantById = new Map(room.occupants.map((occ) => [occ.id, occ]));
  const occupantEntries = Object.entries(splat?.occupantAnchors ?? {}).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  for (const [occupantId, anchor] of occupantEntries) {
    const occ = occupantById.get(occupantId);
    const dialogueId = anchor.dialogueId ?? occ?.dialogueId;
    const vis = anchor.standeeVisual;
    rootChildren.push(nodes.length);
    nodes.push({
      name: `CW_Occupant_${occupantId}`,
      translation: [anchor.position[0], anchor.position[1], anchor.position[2]],
      rotation: yawDegToGltfQuat(anchor.facingYawDeg),
      extras: {
        cw_schema_version: CW_SCHEMA_VERSION,
        cwKind: 'occupant',
        roomId: room.id,
        occupantId,
        entityId: occ?.engineEntityId ?? occupantId,
        name: anchor.label?.trim() || occ?.name || occupantId,
        role: occ?.role ?? 'npc',
        facingYawDeg: anchor.facingYawDeg,
        collisionRadiusMeters: anchor.collisionRadiusMeters,
        interactRadiusMeters: anchor.interactRadiusMeters,
        solid: anchor.solid !== false,
        ...(dialogueId ? { dialogueId } : {}),
        ...(vis?.relativePath ? { standeeSpritePath: vis.relativePath } : {}),
        frameCount: vis?.frameCount ?? 1,
        worldWidthMeters: vis?.worldWidthMeters ?? 0.72,
        worldHeightMeters: vis?.worldHeightMeters ?? 1.72,
        ...(occ?.faction ? { faction: occ.faction } : {}),
        ...(occ?.aiProfile ? { ai_profile: occ.aiProfile } : {}),
        ...(occ?.combatStats
          ? {
              combat_stats: {
                maxHp: occ.combatStats.maxHp,
                maxStamina: occ.combatStats.maxStamina,
                might: occ.combatStats.might,
                agility: occ.combatStats.agility,
                will: occ.combatStats.will,
              },
            }
          : {}),
        ...(occ?.engageOnEntry ? { engage_on_entry: true } : {}),
        ...(occ?.aggroRadiusMeters !== undefined ? { aggro_radius_m: occ.aggroRadiusMeters } : {}),
        ...(occ?.defeatSetsFlag ? { defeat_sets_flag: occ.defeatSetsFlag } : {}),
        ...(occ?.lootItemIds && occ.lootItemIds.length > 0
          ? { loot_item_ids: [...occ.lootItemIds] }
          : {}),
      },
    });
  }

  const gltfDoc: Record<string, unknown> = {
    asset: {
      version: '2.0',
      generator: 'Charter Worlds glb-writer',
    },
    scene: 0,
    scenes: [{ name: `CW_Scene_${room.id}`, nodes: [0] }],
    nodes,
  };
  if (meshes.length > 0) {
    gltfDoc.meshes = meshes;
    gltfDoc.accessors = accessors;
    gltfDoc.bufferViews = bufferViews;
    gltfDoc.buffers = [{ byteLength: binOffset }];
  }

  const jsonRaw = new TextEncoder().encode(JSON.stringify(gltfDoc));
  const jsonPad = (4 - (jsonRaw.byteLength & 3)) & 3;
  const jsonPaddedLen = jsonRaw.byteLength + jsonPad;
  const hasBin = binOffset > 0;
  const totalLen = 12 + 8 + jsonPaddedLen + (hasBin ? 8 + binOffset : 0);

  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, GLB_VERSION, true);
  view.setUint32(8, totalLen, true);

  let cursor = 12;
  view.setUint32(cursor, jsonPaddedLen, true);
  view.setUint32(cursor + 4, GLB_CHUNK_JSON, true);
  cursor += 8;
  out.set(jsonRaw, cursor);
  cursor += jsonRaw.byteLength;
  for (let i = 0; i < jsonPad; i++) out[cursor++] = 0x20; // JSON chunk space pad

  if (hasBin) {
    view.setUint32(cursor, binOffset, true);
    view.setUint32(cursor + 4, GLB_CHUNK_BIN, true);
    cursor += 8;
    for (const chunk of binChunks) {
      out.set(chunk, cursor);
      cursor += chunk.byteLength;
    }
  }

  return out;
}
