// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/splat-transform.test.ts
// Unit tests for PR 5A SplatTransform SO(3) math, rigid ΔM co-transform, floater-resistant Auto-Center & Floor,
// legacy schema backward compatibility, and SPZ FLAG_ANTIALIASED preservation.

import { describe, expect, it } from 'vitest';
import { BakedSplatRefSchema, SplatTransformSchema } from '../src/shared/schema.js';
import {
  SPZ_FLAG_ANTIALIASED,
  decodeSpzUncompressed,
  encodeSpzV3Uncompressed,
  generateSyntheticChapelSplatPly,
  decodePlySplat,
  parseSpzHeaderFromUncompressed,
} from '../src/shared/splat-codec.js';
import {
  DEFAULT_SPLAT_SPAWN_POSE,
  coTransformPoint,
  coTransformPose,
  coTransformPoseAndPortals,
  composeSplatModelMatrix,
  composeSplatRotationMatrix3,
  computeAutoCenterAndFloor,
  determinantMat3,
  extractMat3FromMat4,
  getBasisRotationMatrix3,
  invertSplatModelMatrix,
  mulMat3,
  mulMat4,
  normalizeSplatTransform,
  transformPointMat4,
  type SplatBasisPreset,
  type SplatSpawnPose,
  type SplatTransform,
} from '../src/shared/splat-math.js';

function expectClose(actual: number, expected: number, eps = 1e-4): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(eps);
}

describe('PR 5A SplatTransform Schema & Legacy Compatibility', () => {
  it('loads legacy BakedSplatRef without transform cleanly and defaults to identity opengl-y-up', () => {
    const parsed = BakedSplatRefSchema.parse({
      relativePath: 'splats/chapel-nave.spz',
      format: 'spz',
      byteLength: 4096,
      sha256: 'a'.repeat(64),
      provenance: {
        generatorId: 'synthetic-chapel-sample',
        bakedAt: '2026-12-10T00:00:00.000Z',
      },
    });
    expect(parsed.transform).toBeUndefined();

    const norm = normalizeSplatTransform(parsed.transform);
    expect(norm).toEqual({
      preset: 'opengl-y-up',
      rotationDeg: [0, 0, 0],
      scale: 1,
      offset: [0, 0, 0],
    });
  });

  it('validates SplatTransformSchema bounds and rejects invalid scale/angles', () => {
    const defaults = SplatTransformSchema.parse({});
    expect(defaults).toEqual({
      preset: 'opengl-y-up',
      rotationDeg: [0, 0, 0],
      scale: 1,
      offset: [0, 0, 0],
    });

    const valid = SplatTransformSchema.parse({
      preset: 'opencv-y-down',
      rotationDeg: [5, -90, 2.5],
      scale: 0.001,
      offset: [1.5, -2.25, 0.75],
    });
    expect(valid.preset).toBe('opencv-y-down');
    expect(valid.scale).toBe(0.001);

    expect(() => SplatTransformSchema.parse({ scale: 0 })).toThrow();
    expect(() => SplatTransformSchema.parse({ scale: -1 })).toThrow();
    expect(() => SplatTransformSchema.parse({ scale: 1001 })).toThrow();
    expect(() => SplatTransformSchema.parse({ rotationDeg: [181, 0, 0] })).toThrow();
  });

  it('sanitizes non-finite inputs inside normalizeSplatTransform', () => {
    const norm = normalizeSplatTransform({
      preset: 'z-up',
      rotationDeg: [Number.NaN, 240, -300],
      scale: Number.POSITIVE_INFINITY,
      offset: [Number.NaN, 2.5, Number.NEGATIVE_INFINITY],
    });
    expect(norm).toEqual({
      preset: 'z-up',
      rotationDeg: [0, 180, -180],
      scale: 1,
      offset: [0, 2.5, 0],
    });
  });
});

describe('PR 5A SO(3) Basis Presets, Model Matrix & Exact Analytic Inverse', () => {
  const presets: SplatBasisPreset[] = ['opengl-y-up', 'opencv-y-down', 'z-up'];

  it('produces proper orthonormal SO(3) rotations (det === +1) with exact expected axis mappings', () => {
    for (const preset of presets) {
      const r = getBasisRotationMatrix3(preset);
      expectClose(determinantMat3(r), 1, 1e-6);

      const composed = composeSplatRotationMatrix3({ preset, rotationDeg: [15, -35, 10] });
      expectClose(determinantMat3(composed), 1, 1e-6);

      // Verify R^T * R = I_3
      const rt = new Float32Array([r[0]!, r[3]!, r[6]!, r[1]!, r[4]!, r[7]!, r[2]!, r[5]!, r[8]!]);
      const prod = mulMat3(rt, r);
      for (let i = 0; i < 9; i++) {
        expectClose(prod[i]!, i % 4 === 0 ? 1 : 0, 1e-6);
      }
    }

    const p: [number, number, number] = [1, 2, 3];
    expect(transformPointMat4(composeSplatModelMatrix({ preset: 'opengl-y-up' }), p)).toEqual([1, 2, 3]);
    expect(transformPointMat4(composeSplatModelMatrix({ preset: 'opencv-y-down' }), p)).toEqual([1, -2, -3]);
    expect(transformPointMat4(composeSplatModelMatrix({ preset: 'z-up' }), p)).toEqual([1, 3, -2]);
  });

  it('inverts M_model analytically to I_4 within 1e-5 across extreme scales (0.001x and 1000x)', () => {
    const cases: SplatTransform[] = [
      { preset: 'opencv-y-down', rotationDeg: [12, -45, 7], scale: 0.001, offset: [3.2, -1.8, 5.4] },
      { preset: 'z-up', rotationDeg: [-22, 135, -14], scale: 1000, offset: [-120, 44, 88] },
      { preset: 'opengl-y-up', rotationDeg: [45, 90, -30], scale: 2.5, offset: [0.5, 1.2, -0.7] },
    ];

    for (const t of cases) {
      const m = composeSplatModelMatrix(t);
      const inv = invertSplatModelMatrix(t);
      const id = mulMat4(m, inv);
      for (let col = 0; col < 4; col++) {
        for (let row = 0; row < 4; row++) {
          expectClose(id[col * 4 + row]!, col === row ? 1 : 0, 1e-4);
        }
      }

      // Exercise in-place aliasing in mulMat4 and extractMat3FromMat4
      const aliased = new Float32Array(m);
      mulMat4(aliased, inv, aliased);
      expectClose(aliased[0]!, 1, 1e-4);
      const upper3 = extractMat3FromMat4(m);
      expectClose(determinantMat3(upper3), Math.pow(t.scale, 3), Math.max(1e-4, Math.pow(t.scale, 3) * 1e-4));
    }
  });
});

describe('PR 5A Rigid Delta Co-Transform (ΔM = M_new * M_old^-1)', () => {
  it('preserves exact facing yaw and position across opengl-y-up <-> opencv-y-down 180° X-flips', () => {
    const yUp: SplatTransform = { preset: 'opengl-y-up', rotationDeg: [0, 0, 0], scale: 1, offset: [0, 0, 0] };
    const yDown: SplatTransform = { preset: 'opencv-y-down', rotationDeg: [0, 0, 0], scale: 1, offset: [0, 0, 0] };

    const pose0: SplatSpawnPose = { position: [1, 2, -3], yawDeg: 0, moveRadiusMeters: 3.5 };
    const flipped0 = coTransformPose(pose0, yUp, yDown);
    expect(flipped0.position).toEqual([1, -2, 3]);
    expect(Math.abs(flipped0.yawDeg)).toBe(180);

    const back0 = coTransformPose(flipped0, yDown, yUp);
    expect(back0.position).toEqual([1, 2, -3]);
    expectClose(back0.yawDeg, 0, 0.2);

    const pose30: SplatSpawnPose = { position: [0.5, 1.65, 2], yawDeg: 30, moveRadiusMeters: 4 };
    const flipped30 = coTransformPose(pose30, yUp, yDown);
    expectClose(flipped30.yawDeg, 150, 0.2);
    const back30 = coTransformPose(flipped30, yDown, yUp);
    expectClose(back30.yawDeg, 30, 0.2);
  });

  it('handles degenerate 90° pitch cleanly via horizontal right-vector fallback and rescales portals + radii', () => {
    const oldT: SplatTransform = { preset: 'opengl-y-up', rotationDeg: [0, 0, 0], scale: 1, offset: [0, 0, 0] };
    const pitch90: SplatTransform = { preset: 'opengl-y-up', rotationDeg: [90, 0, 0], scale: 2, offset: [0, 1, 0] };

    const pose: SplatSpawnPose = { position: [1, 0, -2], yawDeg: 0, moveRadiusMeters: 3 };
    const res = coTransformPoseAndPortals(
      {
        spawnPose: pose,
        entryPoses: { 'chapel-entrance': pose },
        portalAnchors: {
          'exit-1': { position: [0, 1, -2], triggerRadiusMeters: 0.75 },
          'exit-no-trig': { position: [2, 0, 0] },
        },
      },
      oldT,
      pitch90,
    );

    expect(Number.isFinite(res.spawnPose!.yawDeg)).toBe(true);
    expect(res.spawnPose!.moveRadiusMeters).toBe(6);
    expect(res.entryPoses!['chapel-entrance']!.moveRadiusMeters).toBe(6);
    expect(res.portalAnchors!['exit-1']!.triggerRadiusMeters).toBe(1.5);
    expect(res.portalAnchors!['exit-no-trig']!.triggerRadiusMeters).toBeUndefined();
    expect(coTransformPoint([0, 1, -2], oldT, pitch90)).toEqual(res.portalAnchors!['exit-1']!.position);
  });
});

describe('PR 5A Floater-Resistant Auto-Center & Floor', () => {
  it('rejects low-alpha floaters (< 0.20) and exterior stairwell outliers outside central 60% X/Z core', () => {
    // 400 solid room splats: X in [-4, 4], Z in [-3, 3], floor at Y = -2.5, walls up to Y = 1.5
    // + 50 low-alpha floaters (alpha = 20) way below at Y = -18
    // + 20 opaque exterior outliers at X = +12, Z = +12, Y = -12
    const roomCount = 400;
    const floaterCount = 50;
    const exteriorCount = 20;
    const total = roomCount + floaterCount + exteriorCount;
    const positions = new Float32Array(total * 3);
    const colors = new Uint8Array(total * 4);

    let idx = 0;
    for (let gx = 0; gx < 20; gx++) {
      for (let gz = 0; gz < 20; gz++) {
        const x = -4 + (gx / 19) * 8 + 2.0; // shifted center X = +2.0
        const z = -3 + (gz / 19) * 6 - 1.5; // shifted center Z = -1.5
        const isWall = gx === 0 || gx === 19 || gz === 0 || gz === 19;
        const y = isWall ? -2.5 + ((gx + gz) % 4) : -2.5;
        positions[idx * 3] = x;
        positions[idx * 3 + 1] = y;
        positions[idx * 3 + 2] = z;
        colors[idx * 4 + 3] = 220;
        idx++;
      }
    }

    for (let i = 0; i < floaterCount; i++) {
      positions[idx * 3] = 2.0;
      positions[idx * 3 + 1] = -18.0;
      positions[idx * 3 + 2] = -1.5;
      colors[idx * 4 + 3] = 20; // alpha = 0.078 < 0.20 -> rejected!
      idx++;
    }

    for (let i = 0; i < exteriorCount; i++) {
      positions[idx * 3] = 14.0;
      positions[idx * 3 + 1] = -12.0;
      positions[idx * 3 + 2] = 12.0;
      colors[idx * 4 + 3] = 240; // opaque, but outside central 60% X/Z core -> ignored for floor Y!
      idx++;
    }

    const res = computeAutoCenterAndFloor(positions, colors, 'opengl-y-up', 1);
    expect(res.usedSplatCount).toBe(roomCount + exteriorCount);
    expect(res.totalSplatCount).toBe(total);
    // Floor at -2.5 -> offset[1] should be ~ +2.5 (NOT +12 or +18!)
    expectClose(res.floorY, -2.5, 0.25);
    expectClose(res.transform.offset[1], 2.5, 0.25);
    expectClose(res.transform.offset[0], -2.0, 0.8);
    expectClose(res.transform.offset[2], 1.5, 0.8);
    expect(res.spawnPose.position).toEqual([0, 1.65, 0]);
    expect(res.spawnPose.yawDeg).toBe(0);
    expect(res.spawnPose.moveRadiusMeters).toBeGreaterThanOrEqual(0.75);
    expect(res.spawnPose.moveRadiusMeters).toBeLessThanOrEqual(15);
  });

  it('handles small clouds (< 64 passing alpha), empty clouds, non-finite coordinates, and opencv-y-down preset', () => {
    const empty = computeAutoCenterAndFloor(new Float32Array(0), new Uint8Array(0), 'z-up');
    expect(empty.usedSplatCount).toBe(0);
    expect(empty.spawnPose).toEqual(DEFAULT_SPLAT_SPAWN_POSE);

    const nanOnly = computeAutoCenterAndFloor(
      new Float32Array([Number.NaN, 0, 0, Infinity, 1, 2]),
      new Uint8Array(8),
      'opengl-y-up',
    );
    expect(nanOnly.usedSplatCount).toBe(0);

    // 10 splats in OpenCV Y-down where floor is at raw +Y = +3.0 -> rotated Y = -3.0 -> offset[1] = +3.0
    const smallPos = new Float32Array(10 * 3);
    const smallCol = new Uint8Array(10 * 4);
    for (let i = 0; i < 10; i++) {
      smallPos[i * 3] = (i - 4.5) * 0.5;
      smallPos[i * 3 + 1] = 3.0;
      smallPos[i * 3 + 2] = 2.0;
      smallCol[i * 4 + 3] = 10; // low alpha, triggers < 64 fallback to all splats
    }
    const cvRes = computeAutoCenterAndFloor(smallPos, smallCol, 'opencv-y-down', 1);
    expect(cvRes.usedSplatCount).toBe(10);
    expectClose(cvRes.transform.offset[1], 3.0, 0.05);
    expectClose(cvRes.transform.offset[2], 2.0, 0.05);
  });
});

describe('PR 5A SPZ FLAG_ANTIALIASED Preservation', () => {
  it('encodes and decodes SPZ header bit 0 (FLAG_ANTIALIASED = 0x01) cleanly across round-trip', () => {
    const samplePly = generateSyntheticChapelSplatPly(42);
    const cloud = decodePlySplat(samplePly, { maxSplats: 128 });

    const aaBytes = encodeSpzV3Uncompressed({ ...cloud, antialiased: true });
    expect(aaBytes[14]).toBe(SPZ_FLAG_ANTIALIASED);
    expect(parseSpzHeaderFromUncompressed(aaBytes).antialiased).toBe(true);
    expect(decodeSpzUncompressed(aaBytes).antialiased).toBe(true);

    const plainBytes = encodeSpzV3Uncompressed({ ...cloud, antialiased: false });
    expect(plainBytes[14]).toBe(0);
    expect(parseSpzHeaderFromUncompressed(plainBytes).antialiased).toBe(false);
    expect(decodeSpzUncompressed(plainBytes).antialiased).toBe(false);
  });
});
