// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/splat-transform.fuzz.test.ts
// Direct fast-check property-based fuzzing for PR 5A SplatTransform SO(3) invariants,
// exact analytic inverse, rigid ΔM co-transform round-trips, and floater-resistant Auto-Center & Floor.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SplatSpawnPoseSchema, SplatTransformSchema } from '../../src/shared/schema.js';
import {
  coTransformPoint,
  coTransformPose,
  composeSplatModelMatrix,
  composeSplatRotationMatrix3,
  computeAutoCenterAndFloor,
  determinantMat3,
  invertSplatModelMatrix,
  mulMat3,
  mulMat4,
  transformPointMat4,
  type SplatBasisPreset,
  type SplatTransform,
} from '../../src/shared/splat-math.js';

const FUZZ_RUNS = Number.parseInt(process.env.FUZZ_RUNS ?? '250', 10);

const presetArb: fc.Arbitrary<SplatBasisPreset> = fc.constantFrom(
  'opengl-y-up',
  'opencv-y-down',
  'z-up',
);

const angleDegArb = fc.double({ min: -180, max: 180, noNaN: true, noDefaultInfinity: true });

const transformArb: fc.Arbitrary<SplatTransform> = fc.record({
  preset: presetArb,
  rotationDeg: fc.tuple(angleDegArb, angleDegArb, angleDegArb),
  scale: fc.double({ min: 0.01, max: 100, noNaN: true, noDefaultInfinity: true }),
  offset: fc.tuple(
    fc.double({ min: -50, max: 50, noNaN: true, noDefaultInfinity: true }),
    fc.double({ min: -50, max: 50, noNaN: true, noDefaultInfinity: true }),
    fc.double({ min: -50, max: 50, noNaN: true, noDefaultInfinity: true }),
  ),
});

describe('SplatTransform Property-Based Fuzzing (fast-check)', () => {
  it('guarantees det(R_model) === +1 and R^T * R === I_3 across all presets and Euler angles', () => {
    fc.assert(
      fc.property(presetArb, angleDegArb, angleDegArb, angleDegArb, (preset, rx, ry, rz) => {
        const r = composeSplatRotationMatrix3({ preset, rotationDeg: [rx, ry, rz] });
        expect(Math.abs(determinantMat3(r) - 1)).toBeLessThan(1e-4);

        const rt = new Float32Array([r[0]!, r[3]!, r[6]!, r[1]!, r[4]!, r[7]!, r[2]!, r[5]!, r[8]!]);
        const prod = mulMat3(rt, r);
        for (let i = 0; i < 9; i++) {
          expect(Math.abs(prod[i]! - (i % 4 === 0 ? 1 : 0))).toBeLessThan(1e-4);
        }
      }),
      { numRuns: FUZZ_RUNS },
    );
  });

  it('satisfies M * M^-1 === I_4 and exact point round-trip for arbitrary transforms', () => {
    const coordArb = fc.double({ min: -25, max: 25, noNaN: true, noDefaultInfinity: true });
    fc.assert(
      fc.property(transformArb, fc.tuple(coordArb, coordArb, coordArb), (t, p) => {
        const m = composeSplatModelMatrix(t);
        const inv = invertSplatModelMatrix(t);
        const id = mulMat4(m, inv);
        for (let col = 0; col < 4; col++) {
          for (let row = 0; row < 4; row++) {
            expect(Math.abs(id[col * 4 + row]! - (col === row ? 1 : 0))).toBeLessThan(1e-3);
          }
        }

        const world = transformPointMat4(m, p);
        const back = transformPointMat4(inv, world);
        const tol = Math.max(0.05, Math.hypot(p[0], p[1], p[2]) * 1e-3);
        expect(Math.abs(back[0] - p[0])).toBeLessThan(tol);
        expect(Math.abs(back[1] - p[1])).toBeLessThan(tol);
        expect(Math.abs(back[2] - p[2])).toBeLessThan(tol);
      }),
      { numRuns: FUZZ_RUNS },
    );
  });

  it('round-trips rigid ΔM co-transform (oldT -> newT -> oldT) cleanly without NaN/Infinity', () => {
    const boundedTransformArb: fc.Arbitrary<SplatTransform> = fc.record({
      preset: presetArb,
      // Keep pitch inside [-45, 45] so horizontal forward vector stays well-conditioned for yaw round-trip
      rotationDeg: fc.tuple(
        fc.double({ min: -45, max: 45, noNaN: true, noDefaultInfinity: true }),
        angleDegArb,
        fc.double({ min: -45, max: 45, noNaN: true, noDefaultInfinity: true }),
      ),
      scale: fc.double({ min: 0.5, max: 2.0, noNaN: true, noDefaultInfinity: true }),
      offset: fc.tuple(
        fc.double({ min: -10, max: 10, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -10, max: 10, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -10, max: 10, noNaN: true, noDefaultInfinity: true }),
      ),
    });

    const poseArb = fc.record({
      position: fc.tuple(
        fc.double({ min: -5, max: 5, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -5, max: 5, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -5, max: 5, noNaN: true, noDefaultInfinity: true }),
      ),
      yawDeg: angleDegArb,
      moveRadiusMeters: fc.double({ min: 2.0, max: 4.0, noNaN: true, noDefaultInfinity: true }),
    });

    fc.assert(
      fc.property(boundedTransformArb, boundedTransformArb, poseArb, (oldT, newT, pose) => {
        const moved = coTransformPose(pose, oldT, newT);
        expect(Number.isFinite(moved.yawDeg)).toBe(true);
        expect(Number.isFinite(moved.moveRadiusMeters)).toBe(true);
        expect(SplatSpawnPoseSchema.safeParse(moved).success).toBe(true);

        const back = coTransformPose(moved, newT, oldT);
        expect(Math.abs(back.position[0] - pose.position[0])).toBeLessThan(0.02);
        expect(Math.abs(back.position[1] - pose.position[1])).toBeLessThan(0.02);
        expect(Math.abs(back.position[2] - pose.position[2])).toBeLessThan(0.02);

        const ptMoved = coTransformPoint(pose.position, oldT, newT);
        const ptBack = coTransformPoint(ptMoved, newT, oldT);
        expect(Math.abs(ptBack[0] - pose.position[0])).toBeLessThan(0.02);
        expect(Math.abs(ptBack[1] - pose.position[1])).toBeLessThan(0.02);
        expect(Math.abs(ptBack[2] - pose.position[2])).toBeLessThan(0.02);
      }),
      { numRuns: FUZZ_RUNS },
    );
  });

  it('produces schema-valid finite transforms from computeAutoCenterAndFloor on arbitrary noisy clouds', () => {
    fc.assert(
      fc.property(
        presetArb,
        fc.double({ min: 0.01, max: 50, noNaN: true, noDefaultInfinity: true }),
        fc.array(
          fc.tuple(
            fc.oneof(
              fc.double({ min: -100, max: 100, noNaN: true, noDefaultInfinity: true }),
              fc.constant(Number.NaN),
            ),
            fc.double({ min: -100, max: 100, noNaN: true, noDefaultInfinity: true }),
            fc.double({ min: -100, max: 100, noNaN: true, noDefaultInfinity: true }),
            fc.integer({ min: 0, max: 255 }),
          ),
          { minLength: 0, maxLength: 120 },
        ),
        (preset, scale, pts) => {
          const pos = new Float32Array(pts.length * 3);
          const col = new Uint8Array(pts.length * 4);
          for (let i = 0; i < pts.length; i++) {
            const [x, y, z, a] = pts[i]!;
            pos[i * 3] = x;
            pos[i * 3 + 1] = y;
            pos[i * 3 + 2] = z;
            col[i * 4 + 3] = a;
          }

          const res = computeAutoCenterAndFloor(pos, col, preset, scale);
          expect(SplatTransformSchema.safeParse(res.transform).success).toBe(true);
          expect(SplatSpawnPoseSchema.safeParse(res.spawnPose).success).toBe(true);
          expect(Number.isFinite(res.floorY)).toBe(true);
          expect(Number.isFinite(res.horizHalfExtent)).toBe(true);
        },
      ),
      { numRuns: FUZZ_RUNS },
    );
  });
});
