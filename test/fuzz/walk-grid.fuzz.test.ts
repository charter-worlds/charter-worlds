// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/walk-grid.fuzz.test.ts
// Property-based fast-check fuzzing for RLE WalkGrid codec, 2D sliding capsule, and binary GLB invariants.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { GLB_MAGIC, GLB_VERSION, buildRoomCollisionGlb } from '../../src/shared/glb-writer.js';
import { createStarterTownProject } from '../../src/shared/schema.js';
import { encodeWalkGridRle } from '../../src/shared/walk-grid.js';
import {
  WALK_CELL_BLOCKED,
  decodeWalkGrid,
  resolveWalkGridSlide,
  sampleWalkGridFloorY,
} from '../../src/shared/walk-grid-runtime.js';
import { fuzzAssertOptions } from './fuzz-config.js';

describe('Fuzz: WalkGrid RLE Codec, Sliding Capsule & GLB Collision Invariants', () => {
  it('round-trips arbitrary Uint16 grids through encodeWalkGridRle / decodeWalkGrid', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 24 }),
        fc.integer({ min: 1, max: 24 }),
        fc.array(fc.oneof(fc.constant(WALK_CELL_BLOCKED), fc.integer({ min: 0, max: 500 })), {
          minLength: 1,
          maxLength: 576,
        }),
        (w, h, rawVals) => {
          const total = w * h;
          const cells = new Uint16Array(total);
          for (let i = 0; i < total; i++) {
            cells[i] = rawVals[i % rawVals.length]!;
          }
          const rle = encodeWalkGridRle(cells);
          const decoded = decodeWalkGrid({
            version: 1,
            cellSizeMeters: 0.1,
            width: w,
            height: h,
            originX: -1,
            originY: 0,
            originZ: -1,
            heightStepMeters: 0.002,
            rleBase64: rle,
            sourceTransformHash: 'fuzz',
            reachableCellCount: total,
          });
          expect(decoded.cells.length).toBe(total);
          for (let i = 0; i < total; i++) {
            expect(decoded.cells[i]).toBe(cells[i]);
          }
        },
      ),
      fuzzAssertOptions(250),
    );
  });

  it('guarantees resolveWalkGridSlide never emits NaN/Infinity or teleports into blocked cells', () => {
    const w = 16;
    const h = 16;
    const cells = new Uint16Array(w * h);
    cells.fill(WALK_CELL_BLOCKED);
    for (let gz = 2; gz < 14; gz++) {
      for (let gx = 2; gx < 14; gx++) {
        if (gx >= 7 && gx <= 8 && gz >= 7 && gz <= 8) continue; // central pillar
        cells[gz * w + gx] = 10;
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
      sourceTransformHash: 'fuzz',
      reachableCellCount: 140,
    });

    fc.assert(
      fc.property(
        fc.double({ min: -0.5, max: 2.1, noNaN: true }),
        fc.double({ min: -0.5, max: 2.1, noNaN: true }),
        fc.double({ min: -0.5, max: 2.1, noNaN: true }),
        fc.double({ min: -0.5, max: 2.1, noNaN: true }),
        (fx, fz, tx, tz) => {
          const fromWalkable = sampleWalkGridFloorY(grid, fx, fz) !== null;
          const res = resolveWalkGridSlide(grid, [fx, 1.65, fz], [tx, 1.65, tz], 0.2);
          expect(Number.isFinite(res.x)).toBe(true);
          expect(Number.isFinite(res.y)).toBe(true);
          expect(Number.isFinite(res.z)).toBe(true);
          if (fromWalkable) {
            expect(sampleWalkGridFloorY(grid, res.x, res.z)).not.toBeNull();
          }
        },
      ),
      fuzzAssertOptions(250),
    );
  });

  it('always emits 4-byte-aligned valid GLB binary for arbitrary small WalkGrids', () => {
    const project = createStarterTownProject('Fuzz Room', 'dark gothic');
    const room = project.rooms[0]!;
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 10 }),
        fc.integer({ min: 2, max: 10 }),
        fc.array(fc.oneof(fc.constant(WALK_CELL_BLOCKED), fc.constant(0), fc.constant(80)), {
          minLength: 4,
          maxLength: 100,
        }),
        (w, h, rawVals) => {
          const cells = new Uint16Array(w * h);
          let reach = 0;
          for (let i = 0; i < cells.length; i++) {
            const v = rawVals[i % rawVals.length]!;
            cells[i] = v;
            if (v !== WALK_CELL_BLOCKED) reach++;
          }
          const wg = {
            version: 1 as const,
            cellSizeMeters: 0.1,
            width: w,
            height: h,
            originX: 0,
            originY: 0,
            originZ: 0,
            heightStepMeters: 0.002,
            rleBase64: encodeWalkGridRle(cells),
            sourceTransformHash: 'fuzz',
            reachableCellCount: reach,
          };
          const glb = buildRoomCollisionGlb(room, wg);
          expect(glb.byteLength % 4).toBe(0);
          const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
          expect(dv.getUint32(0, true)).toBe(GLB_MAGIC);
          expect(dv.getUint32(4, true)).toBe(GLB_VERSION);
          expect(dv.getUint32(8, true)).toBe(glb.byteLength);
        },
      ),
      fuzzAssertOptions(100),
    );
  });
});
