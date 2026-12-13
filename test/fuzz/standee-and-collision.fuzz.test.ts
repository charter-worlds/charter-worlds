// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/standee-and-collision.fuzz.test.ts
// Property-based fast-check fuzzing for PR 10B:
// 1. O(1) prefix-sum splat slicing conservation, zero empty slices, and back-to-front order
// 2. Dynamic 0.30 m NPC circle slide standoff & NaN-freedom
// 3. Defense-in-depth relativePath schema validator rejecting traversal/schemes/control chars

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isSafeRelativeAssetPath } from '../../src/shared/living-schema.js';
import {
  MAX_ACTIVE_STANDEES,
  computeInterleavedSplatSlices,
  premultiplyAndDilateRgba,
  selectStandeeDirectionLayer,
} from '../../src/shared/standee-math.js';
import {
  resolveDynamicCircleSlide,
  resolveWalkGridSlide,
  type DecodedWalkGrid,
} from '../../src/shared/walk-grid-runtime.js';

const NUM_RUNS = Math.max(10, Number(process.env.CHARTER_FUZZ_RUNS ?? 200));

describe('Fuzz: PR 10B Standee Slicing, Dynamic NPC Slide & relativePath Hardening', () => {
  it('strictly conserves visibleCount with zero empty slices across arbitrary bucket distributions and standee sets', () => {
    const bucketArb = fc.array(fc.integer({ min: 0, max: 30 }), { minLength: 8, maxLength: 64 });
    const standeeArb = fc.array(
      fc.double({ min: 0.05, max: 20, noNaN: true }),
      { minLength: 0, maxLength: 40 },
    );

    fc.assert(
      fc.property(bucketArb, standeeArb, (counts, splitDepths) => {
        const bucketEnds = new Uint32Array(counts.length);
        let acc = 0;
        for (let i = 0; i < counts.length; i++) {
          acc += counts[i]!;
          bucketEnds[i] = acc;
        }
        const visibleCount = acc;
        const standees = splitDepths.map((splitDepth, index) => ({ index, splitDepth }));
        const ops = computeInterleavedSplatSlices(visibleCount, 1.0, 15.0, bucketEnds, standees);

        let sumCount = 0;
        let lastEnd = 0;
        let prevStandeeDepth = Infinity;
        let standeeSeen = 0;
        for (const op of ops) {
          if (op.kind === 'splats') {
            expect(op.count).toBeGreaterThan(0);
            expect(op.start).toBe(lastEnd);
            sumCount += op.count;
            lastEnd = op.start + op.count;
          } else {
            expect(op.splitDepth).toBeLessThanOrEqual(prevStandeeDepth);
            prevStandeeDepth = op.splitDepth;
            standeeSeen++;
          }
        }
        expect(sumCount).toBe(visibleCount);
        expect(standeeSeen).toBe(Math.min(MAX_ACTIVE_STANDEES, standees.length));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('maintains >= 0.52 m center standoff and finite coordinates for dynamic 0.30 m NPC circle slide', () => {
    const grid: DecodedWalkGrid = {
      cellSizeMeters: 0.1,
      width: 60,
      height: 60,
      originX: -3,
      originY: 0,
      originZ: -3,
      heightStepMeters: 0.002,
      cells: new Uint16Array(60 * 60),
    };
    const obs = [{ x: 0, z: 0, radiusMeters: 0.3 }];

    fc.assert(
      fc.property(
        fc.double({ min: -2.0, max: 2.0, noNaN: true }),
        fc.double({ min: -2.0, max: 2.0, noNaN: true }),
        (tx, tz) => {
          const direct = resolveDynamicCircleSlide(tx, tz, obs, 0.22);
          expect(Number.isFinite(direct.x)).toBe(true);
          expect(Number.isFinite(direct.z)).toBe(true);
          expect(Math.hypot(direct.x, direct.z)).toBeGreaterThanOrEqual(0.519);

          const slid = resolveWalkGridSlide(grid, [0, 1.65, -1.5], [tx, 1.65, tz], 0.22, 0.3, obs);
          expect(Number.isFinite(slid.x)).toBe(true);
          expect(Number.isFinite(slid.y)).toBe(true);
          expect(Number.isFinite(slid.z)).toBe(true);
          expect(Math.hypot(slid.x, slid.z)).toBeGreaterThanOrEqual(0.515);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('enforces premultiplied invariants on arbitrary RGBA buffers, valid direction indices, and safe relativePaths', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 16, maxLength: 16 }),
        (bytes) => {
          const out = premultiplyAndDilateRgba(bytes, 2, 2);
          for (let i = 0; i < out.length; i += 4) {
            const a = out[i + 3]!;
            expect(out[i]!).toBeLessThanOrEqual(a);
            expect(out[i + 1]!).toBeLessThanOrEqual(a);
            expect(out[i + 2]!).toBeLessThanOrEqual(a);
            if (a === 0) {
              expect(out[i]! + out[i + 1]! + out[i + 2]!).toBe(0);
            }
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );

    fc.assert(
      fc.property(
        fc.constantFrom<1 | 4 | 8>(1, 4, 8),
        fc.double({ min: -180, max: 180, noNaN: true }),
        fc.double({ min: -10, max: 10, noNaN: true }),
        fc.double({ min: -10, max: 10, noNaN: true }),
        fc.integer({ min: 0, max: 7 }),
        (frames, facing, cx, cz, prev) => {
          const layer = selectStandeeDirectionLayer(frames, 0, 0, facing, cx, cz, prev % frames);
          expect(layer).toBeGreaterThanOrEqual(0);
          expect(layer).toBeLessThan(frames);
        },
      ),
      { numRuns: NUM_RUNS },
    );

    fc.assert(
      fc.property(fc.string({ maxLength: 120 }), (raw) => {
        if (isSafeRelativeAssetPath(raw)) {
          expect(raw.includes('\\')).toBe(false);
          expect(raw.startsWith('/')).toBe(false);
          expect(raw.split('/')).not.toContain('..');
          expect(raw.split('/')).not.toContain('.');
          expect(/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)).toBe(false);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
