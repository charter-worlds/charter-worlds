// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/glb-writer.test.ts
// PR 7A tests: binary glTF 2.0 header/chunks, exact POSITION min/max, +Y CCW floor normals,
// step-riser continuity, inward-facing CCW greedy-merged wall normals, and spatial marker extras.

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  GLB_CHUNK_BIN,
  GLB_CHUNK_JSON,
  GLB_MAGIC,
  GLB_VERSION,
  buildRoomCollisionGlb,
} from '../src/shared/glb-writer.js';
import { createStarterTownProject } from '../src/shared/schema.js';
import { encodeWalkGridRle } from '../src/shared/walk-grid.js';
import {
  WALK_CELL_BLOCKED,
  decodeWalkGrid,
  sampleWalkGridFloorY,
} from '../src/shared/walk-grid-runtime.js';

interface ParsedGlb {
  doc: {
    asset: { version: string; generator: string };
    nodes: Array<{
      name: string;
      mesh?: number;
      children?: number[];
      translation?: [number, number, number];
      rotation?: [number, number, number, number];
      extras?: Record<string, unknown>;
    }>;
    meshes?: Array<{
      name: string;
      primitives: Array<{
        attributes: { POSITION: number; NORMAL: number };
        indices: number;
        mode: number;
      }>;
    }>;
    accessors?: Array<{
      bufferView: number;
      componentType: number;
      count: number;
      type: string;
      min?: [number, number, number];
      max?: [number, number, number];
    }>;
    bufferViews?: Array<{
      buffer: number;
      byteOffset: number;
      byteLength: number;
      target?: number;
    }>;
  };
  bin: Uint8Array;
}

function parseGlb(bytes: Uint8Array): ParsedGlb {
  expect(bytes.byteLength % 4).toBe(0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(view.getUint32(0, true)).toBe(GLB_MAGIC);
  expect(view.getUint32(4, true)).toBe(GLB_VERSION);
  expect(view.getUint32(8, true)).toBe(bytes.byteLength);

  const jsonLen = view.getUint32(12, true);
  expect(view.getUint32(16, true)).toBe(GLB_CHUNK_JSON);
  expect(jsonLen % 4).toBe(0);
  const jsonText = new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen));
  const doc = JSON.parse(jsonText) as ParsedGlb['doc'];

  let bin: Uint8Array = new Uint8Array(0);
  const binOff = 20 + jsonLen;
  if (binOff < bytes.byteLength) {
    const binLen = view.getUint32(binOff, true);
    expect(view.getUint32(binOff + 4, true)).toBe(GLB_CHUNK_BIN);
    expect(binLen % 4).toBe(0);
    bin = bytes.subarray(binOff + 8, binOff + 8 + binLen);
    expect(binOff + 8 + binLen).toBe(bytes.byteLength);
  }

  return { doc, bin };
}

function readMeshTriangles(parsed: ParsedGlb, meshName: string) {
  const mesh = parsed.doc.meshes?.find((m) => m.name === meshName);
  expect(mesh).toBeDefined();
  const prim = mesh!.primitives[0]!;
  expect(prim.mode).toBe(4);
  const posAcc = parsed.doc.accessors![prim.attributes.POSITION]!;
  const normAcc = parsed.doc.accessors![prim.attributes.NORMAL]!;
  const idxAcc = parsed.doc.accessors![prim.indices]!;
  expect(posAcc.min).toHaveLength(3);
  expect(posAcc.max).toHaveLength(3);

  const posView = parsed.doc.bufferViews![posAcc.bufferView]!;
  const normView = parsed.doc.bufferViews![normAcc.bufferView]!;
  const idxView = parsed.doc.bufferViews![idxAcc.bufferView]!;

  const pos = new Float32Array(
    parsed.bin.buffer,
    parsed.bin.byteOffset + posView.byteOffset,
    posAcc.count * 3,
  );
  const norm = new Float32Array(
    parsed.bin.buffer,
    parsed.bin.byteOffset + normView.byteOffset,
    normAcc.count * 3,
  );
  const idx = new Uint32Array(
    parsed.bin.buffer,
    parsed.bin.byteOffset + idxView.byteOffset,
    idxAcc.count,
  );

  // Verify mandatory POSITION min/max match actual vertices exactly
  for (let c = 0; c < 3; c++) {
    let minV = Infinity;
    let maxV = -Infinity;
    for (let i = 0; i < posAcc.count; i++) {
      const v = pos[i * 3 + c]!;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    expect(posAcc.min![c]).toBeCloseTo(minV, 5);
    expect(posAcc.max![c]).toBeCloseTo(maxV, 5);
  }

  return { pos, norm, idx };
}

describe('PR 7A Binary glTF 2.0 room.collision.glb Writer', () => {
  it('emits valid deterministic GLB with +Y CCW floor, step risers, inward CCW greedy walls, and spatial marker extras', () => {
    const project = createStarterTownProject('Test Chapel', 'dark gothic');
    const room = project.rooms[0]!;
    const exit0 = project.exits[0]!;
    exit0.requiresFlag = 'nave_key';
    exit0.lockedMessage = 'Bolted iron door.';

    room.interactables = [
      {
        id: 'lantern-key',
        name: 'Lantern Key',
        visualPrompt: 'brass key',
        distanceHint: 'midground',
        inspectText: 'Opens the chapel arch.',
        setsFlag: 'nave_key',
        iconKind: 'key',
      },
    ];

    // 12x10 grid with a 10x8 walkable rectangle: left half at y=0.0m, right half at y=0.20m (gentle step riser!)
    const w = 12;
    const h = 10;
    const cells = new Uint16Array(w * h);
    cells.fill(WALK_CELL_BLOCKED);
    for (let gz = 1; gz < 9; gz++) {
      for (let gx = 1; gx < 11; gx++) {
        cells[gz * w + gx] = gx >= 6 ? 100 : 0; // 100 * 0.002 = 0.20 m
      }
    }

    const walkGrid = {
      version: 1 as const,
      cellSizeMeters: 0.1,
      width: w,
      height: h,
      originX: -0.6,
      originY: 0,
      originZ: -0.5,
      heightStepMeters: 0.002,
      rleBase64: encodeWalkGridRle(cells),
      sourceTransformHash: 'abcd1234ef567890',
      reachableCellCount: 80,
    };

    room.neural.bakedSplat = {
      relativePath: 'splats/test.ply',
      format: 'ply',
      byteLength: 1024,
      sha256: 'a'.repeat(64),
      spawnPose: { position: [-0.2, 1.65, 0.1], yawDeg: 90, moveRadiusMeters: 3.5 },
      entryPoses: {
        'anchor-inn': { position: [0.3, 1.85, -0.2], yawDeg: -90, moveRadiusMeters: 3.5 },
      },
      portalAnchors: {
        [exit0.id]: {
          position: [0.0, 1.5, -0.4],
          label: 'Chapel Archway',
          triggerRadiusMeters: 0.9,
          walkThroughEnabled: true,
        },
      },
      hotspotAnchors: {
        'lantern-key': { position: [0.2, 1.3, 0.0] },
      },
      walkGrid,
      provenance: {
        generatorId: 'synthetic-test',
        bakedAt: '2026-12-10T00:00:00.000Z',
        license: 'MIT',
        commercialUseAllowed: true,
      },
    };

    const glbA = buildRoomCollisionGlb(room, walkGrid, undefined, { roomExits: project.exits });
    const glbB = buildRoomCollisionGlb(room, walkGrid, undefined, { roomExits: project.exits });
    expect(createHash('sha256').update(glbA).digest('hex')).toBe(
      createHash('sha256').update(glbB).digest('hex'),
    );

    const parsed = parseGlb(glbA);
    expect(parsed.doc.asset.version).toBe('2.0');

    // 1. Verify CW_Floor_Nav: 2 merged flat floor quads (4 tris) + 8 step riser quads (16 tris) = 20 tris total!
    const floor = readMeshTriangles(parsed, 'CW_Floor_Nav');
    expect(floor.idx.length / 3).toBe(20);
    let horizontalTris = 0;
    let riserTris = 0;
    for (let t = 0; t < floor.idx.length; t += 3) {
      const i0 = floor.idx[t]!, i1 = floor.idx[t + 1]!, i2 = floor.idx[t + 2]!;
      const ax = floor.pos[i1 * 3]! - floor.pos[i0 * 3]!;
      const ay = floor.pos[i1 * 3 + 1]! - floor.pos[i0 * 3 + 1]!;
      const az = floor.pos[i1 * 3 + 2]! - floor.pos[i0 * 3 + 2]!;
      const bx = floor.pos[i2 * 3]! - floor.pos[i0 * 3]!;
      const by = floor.pos[i2 * 3 + 1]! - floor.pos[i0 * 3 + 1]!;
      const bz = floor.pos[i2 * 3 + 2]! - floor.pos[i0 * 3 + 2]!;
      const nx = ay * bz - az * by;
      const ny = az * bx - ax * bz;
      const nz = ax * by - ay * bx;
      if (Math.abs(ny) > 1e-6) {
        expect(ny).toBeGreaterThan(0); // +Y CCW!
        horizontalTris++;
      } else {
        // Step riser faces -X (from higher right x>=6 toward lower left x<6)
        expect(nx).toBeLessThan(0);
        expect(Math.abs(nz)).toBeLessThan(1e-6);
        riserTris++;
      }
    }
    expect(horizontalTris).toBe(4);
    expect(riserTris).toBe(16);

    // 2. Verify CW_Wall_Collider: 1D greedy merging yields only 6 wall quads (12 tris) & EVERY normal points INWARD!
    const walls = readMeshTriangles(parsed, 'CW_Wall_Collider');
    expect(walls.idx.length / 3).toBe(12);
    const decoded = decodeWalkGrid(walkGrid);
    for (let t = 0; t < walls.idx.length; t += 3) {
      const i0 = walls.idx[t]!, i1 = walls.idx[t + 1]!, i2 = walls.idx[t + 2]!;
      const x0 = walls.pos[i0 * 3]!, y0 = walls.pos[i0 * 3 + 1]!, z0 = walls.pos[i0 * 3 + 2]!;
      const x1 = walls.pos[i1 * 3]!, y1 = walls.pos[i1 * 3 + 1]!, z1 = walls.pos[i1 * 3 + 2]!;
      const x2 = walls.pos[i2 * 3]!, y2 = walls.pos[i2 * 3 + 1]!, z2 = walls.pos[i2 * 3 + 2]!;
      const ax = x1 - x0, ay = y1 - y0, az = z1 - z0;
      const bx = x2 - x0, by = y2 - y0, bz = z2 - z0;
      const nx = ay * bz - az * by;
      const ny = az * bx - ax * bz;
      const nz = ax * by - ay * bx;
      const len = Math.hypot(nx, ny, nz);
      expect(len).toBeGreaterThan(1e-5);
      // Sample 5 cm inward along triangle's geometric normal -> MUST land inside a walkable cell!
      const cx = (x0 + x1 + x2) / 3 + (nx / len) * 0.05;
      const cz = (z0 + z1 + z2) / 3 + (nz / len) * 0.05;
      expect(sampleWalkGridFloorY(decoded, cx, cz)).not.toBeNull();
    }

    // 3. Verify embedded spatial marker nodes & extras
    const spawnNode = parsed.doc.nodes.find((n) => n.name === 'CW_Spawn');
    const entryNode = parsed.doc.nodes.find((n) => n.name === 'CW_Entry_anchor-inn');
    const portalNode = parsed.doc.nodes.find((n) => n.name === `CW_Portal_${exit0.id}`);
    const hotspotNode = parsed.doc.nodes.find((n) => n.name === 'CW_Hotspot_lantern-key');

    expect(spawnNode?.translation).toEqual([-0.2, 1.65, 0.1]);
    expect(spawnNode?.rotation?.[1]).toBeCloseTo(Math.SQRT1_2, 5);
    expect(spawnNode?.rotation?.[3]).toBeCloseTo(Math.SQRT1_2, 5);
    expect(entryNode?.extras?.fromRoomId).toBe('anchor-inn');
    expect(portalNode?.extras).toMatchObject({
      cwKind: 'portal',
      exitId: exit0.id,
      requiresFlag: 'nave_key',
      lockedMessage: 'Bolted iron door.',
    });
    expect(hotspotNode?.extras).toMatchObject({
      cwKind: 'hotspot',
      interactableId: 'lantern-key',
      setsFlag: 'nave_key',
      iconKind: 'key',
    });
  });

  it('handles degenerate empty WalkGrid cleanly without BIN chunk corruption', () => {
    const project = createStarterTownProject('Empty', 'dark gothic');
    const room = project.rooms[0]!;
    const emptyCells = new Uint16Array(4);
    emptyCells.fill(WALK_CELL_BLOCKED);
    const glb = buildRoomCollisionGlb(room, {
      version: 1,
      cellSizeMeters: 0.1,
      width: 2,
      height: 2,
      originX: 0,
      originY: 0,
      originZ: 0,
      heightStepMeters: 0.002,
      rleBase64: encodeWalkGridRle(emptyCells),
      sourceTransformHash: 'empty',
      reachableCellCount: 0,
    });
    const parsed = parseGlb(glb);
    expect(parsed.doc.meshes).toBeUndefined();
    expect(parsed.doc.nodes.some((n) => n.name === 'CW_Spawn')).toBe(true);
  });
});
