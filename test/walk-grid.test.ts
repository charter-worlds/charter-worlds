// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/walk-grid.test.ts
// PR 7A tests: 10 cm 2.5D WalkGrid extraction (Courtyard, Chapel, dense messy room w/ flat pancakes,
// missing ceiling, air floaters, ramp, trapped spawn, portal pads), overrides, sliding capsule, & player isolation.

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { generateSyntheticCourtyardSplatPly } from '../src/shared/demo-splats.js';
import {
  WalkGridDataSchema,
  WalkGridOverrideSchema,
  type WalkGridOverride,
} from '../src/shared/schema.js';
import {
  decodePlySplat,
  generateSyntheticChapelSplatPly,
  type DecodedSplatCloud,
} from '../src/shared/splat-codec.js';
import {
  computeWalkGridTransformHash,
  encodeWalkGridRle,
  extractWalkGrid,
} from '../src/shared/walk-grid.js';
import {
  WALK_CELL_BLOCKED,
  decodeWalkGrid,
  resolveWalkGridSlide,
  sampleWalkGridFloorY,
} from '../src/shared/walk-grid-runtime.js';

/** Builds a synthetic messy interior cloud testing flat floor pancakes, missing ceiling, floaters, ramp, central table, & portal gap. */
function buildMessyRoomCloud(): DecodedSplatCloud {
  const pos: number[] = [];
  const scl: number[] = [];
  const rot: number[] = [];
  const col: number[] = [];

  const push = (
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    alphaByte = 240,
  ) => {
    pos.push(x, y, z);
    scl.push(sx, sy, sz);
    rot.push(1, 0, 0, 0);
    col.push(160, 165, 175, alphaByte);
  };

  // 1. Flat anisotropic PostShot/Brush-style floor pancakes (0.70 x 0.015 x 0.55 m) across 8m x 7m room
  // Leave a 1.0m sparse floor gap right around north doorway (x in [-0.6, 0.6], z < -2.6) to test 0.90 m portal pad!
  for (let gx = -10; gx <= 10; gx++) {
    for (let gz = -9; gz <= 9; gz++) {
      const x = gx * 0.38;
      const z = gz * 0.36;
      if (Math.abs(x) < 0.7 && z < -2.55) continue; // sparse threshold gap
      // Sloped ramp on east side (x > 1.8): rises smoothly from y = 0 to y = 0.45 m
      const rampY = x > 1.8 ? ((x - 1.8) / 2.0) * 0.45 : 0.0;
      push(x, rampY, z, 0.7, 0.015, 0.55, 245);
    }
  }

  // 2. Perimeter solid stone walls (y = 0.4..2.0 m)
  for (let i = -20; i <= 20; i++) {
    const t = i * 0.2;
    for (const wy of [0.5, 0.9, 1.3, 1.65]) {
      push(-4.0, wy, t * 0.85, 0.12, 0.2, 0.18, 245);
      push(4.0, wy, t * 0.85, 0.12, 0.2, 0.18, 245);
      push(t, wy, 3.4, 0.18, 0.2, 0.12, 245);
      // Leave doorway opening in north wall at |x| < 0.85
      if (Math.abs(t) > 0.85) {
        push(t, wy, -3.4, 0.18, 0.2, 0.12, 245);
      }
    }
  }

  // 3. Central stone table directly covering spawn (0, 0) in [-0.45, 0.45] x [-0.45, 0.45] at y = 0.85 m
  for (let ix = -4; ix <= 4; ix++) {
    for (let iz = -4; iz <= 4; iz++) {
      push(ix * 0.1, 0.85, iz * 0.1, 0.09, 0.08, 0.09, 250);
      push(ix * 0.1, 0.55, iz * 0.1, 0.09, 0.12, 0.09, 250);
    }
  }

  // 4. Bloated 1.5m volumetric air floaters hovering in walkable aisle (MUST be rejected by anisotropic filter)
  for (let f = 0; f < 40; f++) {
    push(-1.8 + (f % 5) * 0.35, 1.0, 1.2 + Math.floor(f / 5) * 0.2, 1.5, 1.4, 1.5, 210);
  }

  // 5. Sparse/partial ceiling fragments at y = 2.7 m (MUST NOT leak or block floor)
  for (let c = 0; c < 30; c++) {
    push(-2.5 + (c % 6) * 1.0, 2.7, -2.0 + Math.floor(c / 6) * 1.0, 0.25, 0.04, 0.25, 220);
  }

  const count = pos.length / 3;
  return {
    format: 'ply',
    count,
    originalCount: count,
    positions: new Float32Array(pos),
    scales: new Float32Array(scl),
    rotations: new Float32Array(rot),
    colors: new Uint8Array(col),
    boundsMin: [-4, 0, -3.4],
    boundsMax: [4, 2.7, 3.4],
  };
}

describe('PR 7A 10 cm 2.5D WalkGrid Extraction (Demo Rooms & Messy Scans)', () => {
  it('extracts accurate walkable bounds on both live MIT /demo/ rooms (Cloister Courtyard & Chapel Nave)', () => {
    const courtyardCloud = decodePlySplat(generateSyntheticCourtyardSplatPly(2026));
    const courtyardRes = extractWalkGrid(courtyardCloud, {
      spawnPose: { position: [0, 1.6, 3.2], yawDeg: 0, moveRadiusMeters: 4.5 },
      portalAnchors: {
        'courtyard--nave': {
          position: [0, 1.55, -4.25],
          triggerRadiusMeters: 0.9,
          walkThroughEnabled: true,
        },
      },
    });

    expect(WalkGridDataSchema.parse(courtyardRes.walkGrid)).toBeDefined();
    const areaM2 =
      courtyardRes.walkGrid.reachableCellCount *
      courtyardRes.walkGrid.cellSizeMeters *
      courtyardRes.walkGrid.cellSizeMeters;
    expect(areaM2).toBeGreaterThan(25);
    expect(sampleWalkGridFloorY(courtyardRes.decoded, 0, 3.2)).not.toBeNull();
    // Portal threshold pad connects archway at (0, -4.25)
    expect(sampleWalkGridFloorY(courtyardRes.decoded, 0, -4.25)).not.toBeNull();
    // Exterior wall & cloister well should be blocked
    expect(sampleWalkGridFloorY(courtyardRes.decoded, 4.85, 0)).toBeNull();
    expect(sampleWalkGridFloorY(courtyardRes.decoded, -2.35, -0.65)).toBeNull();

    const chapelCloud = decodePlySplat(generateSyntheticChapelSplatPly(42));
    const chapelRes = extractWalkGrid(chapelCloud, {
      spawnPose: { position: [0, 1.6, 3.2], yawDeg: 0, moveRadiusMeters: 4.2 },
      portalAnchors: {
        'nave--crypt': {
          position: [-2.6, 1.35, -3.5],
          triggerRadiusMeters: 0.9,
          walkThroughEnabled: true,
        },
      },
    });
    expect(chapelRes.walkGrid.reachableCellCount).toBeGreaterThan(150);
    // Center aisle walkable; altar at (0, -4.5) blocked
    expect(sampleWalkGridFloorY(chapelRes.decoded, 0, 1.0)).not.toBeNull();
    expect(sampleWalkGridFloorY(chapelRes.decoded, 0, -4.5)).toBeNull();
  });

  it('handles flat floor pancakes, missing ceilings, 1.5m floaters, ramps, trapped spawn spiral, and 0.90m portal pads', () => {
    const messyCloud = buildMessyRoomCloud();
    const res = extractWalkGrid(messyCloud, {
      spawnPose: { position: [0, 1.65, 0], yawDeg: 0, moveRadiusMeters: 5.0 },
      portalAnchors: {
        'north-door': {
          position: [0, 1.65, -3.15],
          triggerRadiusMeters: 0.9,
          walkThroughEnabled: true,
        },
      },
    });

    // Spawn landed on central stone table -> spiral recovery snapped it to nearby clear floor!
    expect(res.walkGrid.spawnSnappedFrom).toEqual([0, 1.65, 0]);
    expect(res.snappedSpawnPos).toBeDefined();
    expect(res.walkGrid.warnings?.some((w) => w.includes('Snap Spawn'))).toBe(true);
    // Central table stays blocked
    expect(sampleWalkGridFloorY(res.decoded, 0, 0)).toBeNull();
    // Area under 1.5m air floaters (-1.5, 1.4) stays walkable (bloated floaters rejected!)
    expect(sampleWalkGridFloorY(res.decoded, -1.5, 1.4)).not.toBeNull();
    // Sloped ramp on east side is walkable and rises above flat floor
    const flatY = sampleWalkGridFloorY(res.decoded, 1.2, 0)!;
    const rampTopY = sampleWalkGridFloorY(res.decoded, 3.3, 0)!;
    expect(flatY).not.toBeNull();
    expect(rampTopY).not.toBeNull();
    expect(rampTopY).toBeGreaterThan(flatY + 0.2);
    // Sparse north doorway gap sealed by 0.90 m portal threshold pad & reachable from room!
    expect(sampleWalkGridFloorY(res.decoded, 0, -3.15)).not.toBeNull();
  });

  it('applies Blocker Box & Walk Bridge overrides, tracks transform hash, and adapts giant rooms <= 256x256', () => {
    const cloud = buildMessyRoomCloud();
    const overrides: WalkGridOverride[] = [
      {
        id: 'glass-wall',
        kind: 'blocker',
        minX: -2.2,
        maxX: -1.0,
        minZ: 0.8,
        maxZ: 1.8,
        label: 'Glass Display Case',
      },
      {
        id: 'table-bridge',
        kind: 'bridge',
        minX: -0.6,
        maxX: 0.6,
        minZ: -0.6,
        maxZ: 0.6,
        floorY: 0.05,
        label: 'Test Bridge',
      },
    ];
    for (const ov of overrides) {
      expect(WalkGridOverrideSchema.parse(ov)).toBeDefined();
    }
    expect(() =>
      WalkGridOverrideSchema.parse({
        id: 'bad',
        kind: 'blocker',
        minX: 2,
        maxX: 1,
        minZ: 0,
        maxZ: 1,
      }),
    ).toThrow();

    const res = extractWalkGrid(cloud, {
      spawnPose: { position: [0, 1.65, 0], yawDeg: 0, moveRadiusMeters: 5.0 },
      walkOverrides: overrides,
    });
    // Blocker box carved out (-1.5, 1.3); bridge made (0, 0) walkable so spawn didn't need snapping!
    expect(sampleWalkGridFloorY(res.decoded, -1.5, 1.3)).toBeNull();
    expect(sampleWalkGridFloorY(res.decoded, 0, 0)).toBeCloseTo(0.05, 1);
    expect(res.walkGrid.spawnSnappedFrom).toBeUndefined();

    // Transform hash changes on SplatTransform or cropBox mutation
    const h1 = computeWalkGridTransformHash({ preset: 'opengl-y-up', scale: 1 });
    const h2 = computeWalkGridTransformHash({ preset: 'opencv-y-down', scale: 1 });
    const h3 = computeWalkGridTransformHash(
      { preset: 'opengl-y-up', scale: 1 },
      { min: [-5, -1, -5], max: [5, 4, 5] },
    );
    expect(h1).not.toBe(h2);
    expect(h1).not.toBe(h3);

    // Giant exterior (>25.6 m) with normal-sized floor surfels adapts cell size cleanly <= 256x256
    const gPos: number[] = [];
    const gScl: number[] = [];
    const gRot: number[] = [];
    const gCol: number[] = [];
    for (let x = -16; x <= 16; x += 0.5) {
      for (let z = -16; z <= 16; z += 0.5) {
        gPos.push(x, 0, z);
        gScl.push(0.28, 0.03, 0.28);
        gRot.push(1, 0, 0, 0);
        gCol.push(150, 160, 170, 240);
      }
    }
    const giantCloud: DecodedSplatCloud = {
      format: 'ply',
      count: gPos.length / 3,
      originalCount: gPos.length / 3,
      positions: new Float32Array(gPos),
      scales: new Float32Array(gScl),
      rotations: new Float32Array(gRot),
      colors: new Uint8Array(gCol),
      boundsMin: [-16, 0, -16],
      boundsMax: [16, 0, 16],
    };
    const giantRes = extractWalkGrid(giantCloud, {
      spawnPose: { position: [0, 1.65, 0], yawDeg: 0, moveRadiusMeters: 15 },
    });
    expect(giantRes.walkGrid.width).toBeLessThanOrEqual(256);
    expect(giantRes.walkGrid.height).toBeLessThanOrEqual(256);
    expect(giantRes.walkGrid.cellSizeMeters).toBeGreaterThan(0.1);
    expect(giantRes.walkGrid.reachableCellCount).toBeGreaterThan(500);
  });
});

describe('PR 7A Runtime RLE Codec, 2D Sliding-Capsule Solver & Zero Player Leakage', () => {
  it('round-trips RLE Uint16 grids and rejects corrupt/overflow/truncated payloads', () => {
    const cells = new Uint16Array(20 * 15);
    cells.fill(WALK_CELL_BLOCKED);
    for (let z = 2; z < 13; z++) {
      for (let x = 2; x < 18; x++) {
        cells[z * 20 + x] = 50 + z;
      }
    }
    const rle = encodeWalkGridRle(cells);
    const decoded = decodeWalkGrid({
      version: 1,
      cellSizeMeters: 0.1,
      width: 20,
      height: 15,
      originX: -1,
      originY: 0,
      originZ: -0.75,
      heightStepMeters: 0.002,
      rleBase64: rle,
      sourceTransformHash: 'deadbeef00000001',
      reachableCellCount: 11 * 16,
    });
    expect(Array.from(decoded.cells)).toEqual(Array.from(cells));

    // Reject truncated RLE
    expect(() =>
      decodeWalkGrid({
        version: 1,
        cellSizeMeters: 0.1,
        width: 20,
        height: 15,
        originX: 0,
        originY: 0,
        originZ: 0,
        heightStepMeters: 0.002,
        rleBase64: Buffer.from([0, 0, 5, 0]).toString('base64'),
        sourceTransformHash: 'abc',
        reachableCellCount: 5,
      }),
    ).toThrow(/Truncated/);

    // Reject overflow RLE
    expect(() =>
      decodeWalkGrid({
        version: 1,
        cellSizeMeters: 0.1,
        width: 2,
        height: 2,
        originX: 0,
        originY: 0,
        originZ: 0,
        heightStepMeters: 0.002,
        rleBase64: Buffer.from([0, 0, 99, 0]).toString('base64'),
        sourceTransformHash: 'abc',
        reachableCellCount: 4,
      }),
    ).toThrow(/overflow/);
  });

  it('stops on direct walls, slides obliquely along walls, climbs gentle steps, and escapes trapped spawns', () => {
    // 20x20 grid (2m x 2m at 0.1m), center walkable except x >= 15 is solid wall, and z <= 4 is a 0.15m step
    const w = 20;
    const h = 20;
    const cells = new Uint16Array(w * h);
    cells.fill(WALK_CELL_BLOCKED);
    for (let gz = 2; gz < 18; gz++) {
      for (let gx = 2; gx < 15; gx++) {
        cells[gz * w + gx] = gz < 6 ? 75 : 0; // 75 * 0.002 = 0.15m gentle step
      }
    }
    const grid = decodeWalkGrid({
      version: 1,
      cellSizeMeters: 0.1,
      width: w,
      height: h,
      originX: 0,
      originY: 0,
      originZ: 0,
      heightStepMeters: 0.002,
      rleBase64: encodeWalkGridRle(cells),
      sourceTransformHash: '1234',
      reachableCellCount: 16 * 13,
    });

    // 1. Direct walk into east wall (x = 1.5) stops at 1.5 - radius (0.22) = 1.28
    const hit = resolveWalkGridSlide(grid, [1.2, 1.65, 1.0], [1.7, 1.65, 1.0], 0.22);
    expect(hit.collided).toBe(true);
    expect(hit.x).toBeLessThanOrEqual(1.285);
    expect(hit.x).toBeGreaterThan(1.2);

    // 2. Oblique 45-degree walk into east wall slides smoothly along +Z!
    const slide = resolveWalkGridSlide(grid, [1.25, 1.65, 1.0], [1.55, 1.65, 1.3], 0.22);
    expect(slide.collided).toBe(true);
    expect(slide.x).toBeLessThanOrEqual(1.285);
    expect(slide.z).toBeGreaterThan(1.22);

    // 3. Climbing 0.15 m gentle step raises eye height smoothly
    const climb = resolveWalkGridSlide(grid, [0.8, 1.65, 0.65], [0.8, 1.65, 0.45], 0.22);
    expect(climb.floorY).toBeCloseTo(0.15, 2);
    expect(climb.y).toBeCloseTo(1.8, 2);

    // 4. Trapped capsule inside solid east wall escapes cleanly toward walkable space (never freezes!)
    const escape = resolveWalkGridSlide(grid, [1.65, 1.65, 1.0], [1.9, 1.65, 1.0], 0.22);
    expect(escape.escapedBlocked).toBe(true);
    expect(escape.x).toBeLessThan(1.65);
  });

  it('keeps walk-grid.ts and glb-writer.ts strictly out of dist/player/ (<= 27.5 kB gz)', () => {
    const playerMain = readFileSync(resolve(process.cwd(), 'src/player/main.ts'), 'utf8');
    expect(playerMain).not.toContain('walk-grid.js');
    expect(playerMain).not.toContain('glb-writer');
    expect(playerMain).toContain('walk-grid-runtime.js');

    const assetsDir = resolve(process.cwd(), 'dist/player/assets');
    const mainJs = readdirSync(assetsDir).find((f) => f.startsWith('index-') && f.endsWith('.js'));
    expect(mainJs).toBeDefined();
    const rawBuf = readFileSync(join(assetsDir, mainJs!));
    const builtText = rawBuf.toString('utf8');
    expect(builtText).not.toContain('CW_Floor_Nav');
    expect(builtText).not.toContain('extractWalkGrid');
    expect(gzipSync(rawBuf, { level: 9 }).byteLength).toBeLessThanOrEqual(27.5 * 1024);
  });
});
