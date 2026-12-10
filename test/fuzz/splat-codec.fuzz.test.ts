// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/splat-codec.fuzz.test.ts
// Property-based & adversarial fuzzing for .ply / .spz Gaussian Splat codecs and pose math.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  decodePlySplat,
  decodeSplatBytes,
  decodeSpzUncompressed,
  encodeSpzUncompressed,
  encodeSpzV3Uncompressed,
  inspectSplatBytes,
  type DecodedSplatCloud,
} from '../../src/shared/splat-codec.js';
import { clampPositionToSpawnRadius } from '../../src/shared/splat-math.js';

const NUM_RUNS = Math.max(10, Number(process.env.CHARTER_FUZZ_RUNS ?? 250));

function makeValidCloudArb(): fc.Arbitrary<DecodedSplatCloud> {
  return fc
    .array(
      fc.record({
        x: fc.double({ min: -50, max: 50, noNaN: true, noDefaultInfinity: true }),
        y: fc.double({ min: -50, max: 50, noNaN: true, noDefaultInfinity: true }),
        z: fc.double({ min: -50, max: 50, noNaN: true, noDefaultInfinity: true }),
        sx: fc.double({ min: 0.001, max: 4.0, noNaN: true, noDefaultInfinity: true }),
        sy: fc.double({ min: 0.001, max: 4.0, noNaN: true, noDefaultInfinity: true }),
        sz: fc.double({ min: 0.001, max: 4.0, noNaN: true, noDefaultInfinity: true }),
        qw: fc.double({ min: -1, max: 1, noNaN: true, noDefaultInfinity: true }),
        qx: fc.double({ min: -1, max: 1, noNaN: true, noDefaultInfinity: true }),
        qy: fc.double({ min: -1, max: 1, noNaN: true, noDefaultInfinity: true }),
        qz: fc.double({ min: -1, max: 1, noNaN: true, noDefaultInfinity: true }),
        r: fc.integer({ min: 0, max: 255 }),
        g: fc.integer({ min: 0, max: 255 }),
        b: fc.integer({ min: 0, max: 255 }),
        a: fc.integer({ min: 0, max: 255 }),
      }),
      { minLength: 1, maxLength: 32 },
    )
    .map((pts) => {
      const count = pts.length;
      const positions = new Float32Array(count * 3);
      const scales = new Float32Array(count * 3);
      const rotations = new Float32Array(count * 4);
      const colors = new Uint8Array(count * 4);
      for (let i = 0; i < count; i++) {
        const p = pts[i]!;
        positions[i * 3] = p.x;
        positions[i * 3 + 1] = p.y;
        positions[i * 3 + 2] = p.z;
        scales[i * 3] = p.sx;
        scales[i * 3 + 1] = p.sy;
        scales[i * 3 + 2] = p.sz;
        const len = Math.hypot(p.qw, p.qx, p.qy, p.qz) || 1;
        rotations[i * 4] = len === 0 ? 1 : p.qw / len;
        rotations[i * 4 + 1] = len === 0 ? 0 : p.qx / len;
        rotations[i * 4 + 2] = len === 0 ? 0 : p.qy / len;
        rotations[i * 4 + 3] = len === 0 ? 0 : p.qz / len;
        colors[i * 4] = p.r;
        colors[i * 4 + 1] = p.g;
        colors[i * 4 + 2] = p.b;
        colors[i * 4 + 3] = p.a;
      }
      return {
        format: 'spz',
        count,
        originalCount: count,
        positions,
        scales,
        rotations,
        colors,
        boundsMin: [-50, -50, -50],
        boundsMax: [50, 50, 50],
      };
    });
}

function encodeAsciiPlyFromCloud(cloud: DecodedSplatCloud): Uint8Array {
  const lines = [
    'ply',
    'format ascii 1.0',
    `element vertex ${cloud.count}`,
    'property float x',
    'property float y',
    'property float z',
    'property uchar red',
    'property uchar green',
    'property uchar blue',
    'property uchar alpha',
    'property float scale_0',
    'property float scale_1',
    'property float scale_2',
    'property float rot_0',
    'property float rot_1',
    'property float rot_2',
    'property float rot_3',
    'end_header',
  ];
  for (let i = 0; i < cloud.count; i++) {
    lines.push(
      [
        cloud.positions[i * 3]!.toFixed(4),
        cloud.positions[i * 3 + 1]!.toFixed(4),
        cloud.positions[i * 3 + 2]!.toFixed(4),
        cloud.colors[i * 4]!,
        cloud.colors[i * 4 + 1]!,
        cloud.colors[i * 4 + 2]!,
        cloud.colors[i * 4 + 3]!,
        Math.log(cloud.scales[i * 3]!).toFixed(4),
        Math.log(cloud.scales[i * 3 + 1]!).toFixed(4),
        Math.log(cloud.scales[i * 3 + 2]!).toFixed(4),
        cloud.rotations[i * 4]!.toFixed(4),
        cloud.rotations[i * 4 + 1]!.toFixed(4),
        cloud.rotations[i * 4 + 2]!.toFixed(4),
        cloud.rotations[i * 4 + 3]!.toFixed(4),
      ].join(' '),
    );
  }
  lines.push('');
  return new TextEncoder().encode(lines.join('\n'));
}

describe('Fuzz: Splat Codec (.ply / .spz) & Pose Math Invariants', () => {
  it('never crashes unexpectedly on arbitrary untrusted binary payloads', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ minLength: 0, maxLength: 512 }), async (raw) => {
        try {
          const info = await inspectSplatBytes(raw);
          expect(['ply', 'spz']).toContain(info.format);
          expect(info.gaussianCount).toBeGreaterThan(0);
        } catch (err) {
          expect(err).toBeInstanceOf(Error);
        }
        try {
          const cloud = await decodeSplatBytes(raw, undefined, { maxSplats: 64, minAlpha: 1 });
          expect(cloud.count).toBeLessThanOrEqual(64);
        } catch (err) {
          expect(err).toBeInstanceOf(Error);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('preserves count, opacity cutoff, and unit-quaternion invariants across SPZ v2/v3 and PLY decimation', () => {
    fc.assert(
      fc.property(
        makeValidCloudArb(),
        fc.integer({ min: 1, max: 40 }),
        fc.integer({ min: 0, max: 255 }),
        (cloud, maxSplats, minAlpha) => {
          const spzV2 = encodeSpzUncompressed(cloud, 12);
          const decV2 = decodeSpzUncompressed(spzV2, { maxSplats, minAlpha });
          expect(decV2.originalCount).toBe(cloud.count);
          expect(decV2.count).toBeLessThanOrEqual(Math.min(cloud.count, maxSplats));
          for (let i = 0; i < decV2.count; i++) {
            expect(decV2.colors[i * 4 + 3]!).toBeGreaterThanOrEqual(minAlpha);
            const norm = Math.hypot(
              decV2.rotations[i * 4]!,
              decV2.rotations[i * 4 + 1]!,
              decV2.rotations[i * 4 + 2]!,
              decV2.rotations[i * 4 + 3]!,
            );
            expect(norm).toBeCloseTo(1, 2);
          }

          const spzV3 = encodeSpzV3Uncompressed(cloud, 12);
          const decV3 = decodeSpzUncompressed(spzV3, { maxSplats, minAlpha });
          expect(decV3.originalCount).toBe(cloud.count);
          expect(decV3.count).toBe(decV2.count);

          const asciiPly = encodeAsciiPlyFromCloud(cloud);
          const decPly = decodePlySplat(asciiPly, { maxSplats, minAlpha });
          expect(decPly.originalCount).toBe(cloud.count);
          expect(decPly.count).toBe(decV2.count);
          for (let i = 0; i < decPly.count; i++) {
            expect(decPly.colors[i * 4 + 3]!).toBeGreaterThanOrEqual(minAlpha);
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('guarantees clampPositionToSpawnRadius always enforces horizontal radius and vertical bounds', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -100, max: 100, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -100, max: 100, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -100, max: 100, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -5, max: 25, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -500, max: 500, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -500, max: 500, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -500, max: 500, noNaN: true, noDefaultInfinity: true }),
        (sx, sy, sz, rad, x, y, z) => {
          const res = clampPositionToSpawnRadius(
            { position: [sx, sy, sz], yawDeg: 0, moveRadiusMeters: rad },
            x,
            y,
            z,
          );
          const effectiveMax = Math.max(0.25, rad);
          expect(res.distanceFromSpawn).toBeLessThanOrEqual(effectiveMax + 1e-6);
          expect(Math.hypot(res.x - sx, res.z - sz)).toBeLessThanOrEqual(effectiveMax + 1e-6);
          expect(res.y).toBeGreaterThanOrEqual(sy - 0.6 - 1e-9);
          expect(res.y).toBeLessThanOrEqual(sy + 0.8 + 1e-9);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
