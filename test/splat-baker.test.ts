// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/splat-baker.test.ts
// PR 7C mathematical invariance and codec tests for src/server/splat-baker.ts and SPZ v4 errors.

import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  bakeNormalizedSplat,
  decodeSplatSyncForBake,
  encodeBakedPlyRdf,
  encodeBakedSplatGlb,
  encodeBakedSpzV3,
  mat3ToQuaternionWxyz,
} from '../src/server/splat-baker.js';
import { GLB_CHUNK_BIN, GLB_CHUNK_JSON, GLB_MAGIC, GLB_VERSION } from '../src/shared/glb-writer.js';
import {
  SH_C0,
  SPZ_MAGIC,
  decodePlySplat,
  decodeSplatBytes,
  decodeSpzUncompressed,
  encodeSpzV3Uncompressed,
  inspectSplatBytes,
  type DecodedSplatCloud,
} from '../src/shared/splat-codec.js';
import {
  composeSplatModelMatrix,
  composeSplatRotationMatrix3,
  normalizeSplatTransform,
  type SplatBasisPreset,
} from '../src/shared/splat-math.js';

function quatWxyzToMat3(w: number, x: number, y: number, z: number): number[] {
  // Column-major 3x3 matching splat-renderer.ts quatToMat3
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;
  return [
    1 - 2 * (yy + zz), 2 * (xy + wz), 2 * (xz - wy),
    2 * (xy - wz), 1 - 2 * (xx + zz), 2 * (yz + wx),
    2 * (xz + wy), 2 * (yz - wx), 1 - 2 * (xx + yy),
  ];
}

function mul3(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(9).fill(0);
  for (let col = 0; col < 3; col++) {
    for (let row = 0; row < 3; row++) {
      out[col * 3 + row] =
        a[0 * 3 + row]! * b[col * 3 + 0]! +
        a[1 * 3 + row]! * b[col * 3 + 1]! +
        a[2 * 3 + row]! * b[col * 3 + 2]!;
    }
  }
  return out;
}

function transpose3(m: readonly number[]): number[] {
  return [m[0]!, m[3]!, m[6]!, m[1]!, m[4]!, m[7]!, m[2]!, m[5]!, m[8]!];
}

function cov3FromQuatScale(
  qWxyz: readonly [number, number, number, number],
  s: readonly [number, number, number],
): number[] {
  const R = quatWxyzToMat3(qWxyz[0], qWxyz[1], qWxyz[2], qWxyz[3]);
  const D = [s[0] * s[0], 0, 0, 0, s[1] * s[1], 0, 0, 0, s[2] * s[2]];
  return mul3(mul3(R, D), transpose3(R));
}

function maxAbsDiff(a: readonly number[], b: readonly number[]): number {
  let worst = 0;
  for (let i = 0; i < a.length; i++) {
    worst = Math.max(worst, Math.abs(a[i]! - b[i]!));
  }
  return worst;
}

/** Builds an asymmetric L-shaped room splat cloud with distinct non-isotropic scales & tilted orientations. */
function buildAsymmetricLRoomCloud(): DecodedSplatCloud {
  const specs = [
    { p: [0.0, 0.2, 0.0], s: [0.42, 0.11, 0.27], q: [0.7, 0.3, -0.5, 0.4], c: [210, 140, 90, 230] },
    { p: [1.8, 0.5, -0.6], s: [0.19, 0.36, 0.08], q: [0.2, -0.8, 0.4, -0.35], c: [95, 175, 220, 200] },
    { p: [2.4, 1.3, -2.2], s: [0.31, 0.15, 0.48], q: [0.5, 0.5, 0.5, -0.5], c: [165, 215, 110, 245] },
    { p: [-1.1, 0.8, -3.0], s: [0.14, 0.29, 0.22], q: [0.92, -0.18, 0.24, 0.25], c: [240, 80, 130, 180] },
    { p: [-1.7, 2.1, -1.4], s: [0.26, 0.09, 0.33], q: [0.1, 0.7, -0.6, 0.35], c: [130, 125, 235, 250] },
  ];
  const n = specs.length;
  const positions = new Float32Array(n * 3);
  const scales = new Float32Array(n * 3);
  const rotations = new Float32Array(n * 4);
  const colors = new Uint8Array(n * 4);

  for (let i = 0; i < n; i++) {
    const sp = specs[i]!;
    positions[i * 3] = sp.p[0]!;
    positions[i * 3 + 1] = sp.p[1]!;
    positions[i * 3 + 2] = sp.p[2]!;
    scales[i * 3] = sp.s[0]!;
    scales[i * 3 + 1] = sp.s[1]!;
    scales[i * 3 + 2] = sp.s[2]!;
    const len = Math.hypot(sp.q[0]!, sp.q[1]!, sp.q[2]!, sp.q[3]!);
    rotations[i * 4] = sp.q[0]! / len;
    rotations[i * 4 + 1] = sp.q[1]! / len;
    rotations[i * 4 + 2] = sp.q[2]! / len;
    rotations[i * 4 + 3] = sp.q[3]! / len;
    colors[i * 4] = sp.c[0]!;
    colors[i * 4 + 1] = sp.c[1]!;
    colors[i * 4 + 2] = sp.c[2]!;
    colors[i * 4 + 3] = sp.c[3]!;
  }

  return {
    format: 'ply',
    count: n,
    originalCount: n,
    antialiased: true,
    positions,
    scales,
    rotations,
    colors,
    boundsMin: [-1.7, 0.2, -3.0],
    boundsMax: [2.4, 2.1, 0.0],
  };
}

function parseGlb(bytes: Uint8Array): { json: Record<string, unknown>; bin: Uint8Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(view.getUint32(0, true)).toBe(GLB_MAGIC);
  expect(view.getUint32(4, true)).toBe(GLB_VERSION);
  expect(view.getUint32(8, true)).toBe(bytes.byteLength);
  const jsonLen = view.getUint32(12, true);
  expect(view.getUint32(16, true)).toBe(GLB_CHUNK_JSON);
  const jsonText = new TextDecoder('utf8').decode(bytes.subarray(20, 20 + jsonLen)).trim();
  const binOff = 20 + jsonLen;
  const binLen = view.getUint32(binOff, true);
  expect(view.getUint32(binOff + 4, true)).toBe(GLB_CHUNK_BIN);
  return {
    json: JSON.parse(jsonText) as Record<string, unknown>,
    bin: bytes.subarray(binOff + 8, binOff + 8 + binLen),
  };
}

describe('PR 7C Actionable SPZ v4 Zstandard Error Messages', () => {
  it('emits actionable SPZ v4 Zstandard error for both raw v4 header and Zstd-compressed bytes', async () => {
    const rawV4 = new Uint8Array(32);
    const view = new DataView(rawV4.buffer);
    view.setUint32(0, SPZ_MAGIC, true);
    view.setUint32(4, 4, true); // version 4
    view.setUint32(8, 1, true);

    const zstdBytes = new Uint8Array(32);
    zstdBytes.set([0x28, 0xb5, 0x2f, 0xfd, 0x24, 0x00, 0x00, 0x00]);

    const expectedMsg =
      /SPZ v4 uses Zstandard compression, which Charter Worlds v0\.6\.0 does not decode inline; re-export as SPZ v3 or \.ply\./;

    expect(() => decodeSpzUncompressed(rawV4)).toThrow(expectedMsg);
    await expect(inspectSplatBytes(rawV4, 'spz')).rejects.toThrow(expectedMsg);
    await expect(decodeSplatBytes(rawV4, 'spz')).rejects.toThrow(expectedMsg);
    expect(() => decodeSplatSyncForBake(rawV4, 'spz')).toThrow(expectedMsg);

    await expect(inspectSplatBytes(zstdBytes, 'spz')).rejects.toThrow(expectedMsg);
    await expect(decodeSplatBytes(zstdBytes, 'spz')).rejects.toThrow(expectedMsg);
    expect(() => decodeSplatSyncForBake(zstdBytes, 'spz')).toThrow(expectedMsg);
  });
});

describe('PR 7C Asymmetric L-Room Covariance Invariance & 3-Format Encoder Parity', () => {
  it('preserves M * Sigma * M^T === R\' * diag(s\'^2) * R\'^T (<= 1e-4) across all basis presets and encodes canonical SPZ v3, RDF PLY, and KHR_gaussian_splatting GLB', () => {
    const source = buildAsymmetricLRoomCloud();
    const presets: SplatBasisPreset[] = ['opengl-y-up', 'opencv-y-down', 'z-up'];

    for (const preset of presets) {
      const transform = normalizeSplatTransform({
        preset,
        rotationDeg: [13, -37, 22],
        scale: 1.75,
        offset: [2.5, -1.2, 4.1],
      });
      const M = composeSplatModelMatrix(transform);
      const Rmodel = Array.from(composeSplatRotationMatrix3(transform));
      const L = Rmodel.map((v) => v * transform.scale);

      // Also verify mat3ToQuaternionWxyz reproduces Rmodel directly
      const qModel = mat3ToQuaternionWxyz(composeSplatRotationMatrix3(transform));
      expect(maxAbsDiff(quatWxyzToMat3(qModel[0], qModel[1], qModel[2], qModel[3]), Rmodel)).toBeLessThan(1e-5);

      const baked = bakeNormalizedSplat(source, { transform });
      expect(baked.outputCount).toBe(source.count);
      expect(baked.prunedCount).toBe(0);
      expect(baked.shDegreeOut).toBe(0);

      // 1. Verify exact RUB world positions & covariance invariance <= 1e-4
      const expectedCovs: number[][] = [];
      for (let i = 0; i < source.count; i++) {
        const px = source.positions[i * 3]!;
        const py = source.positions[i * 3 + 1]!;
        const pz = source.positions[i * 3 + 2]!;
        const ex = M[0]! * px + M[4]! * py + M[8]! * pz + M[12]!;
        const ey = M[1]! * px + M[5]! * py + M[9]! * pz + M[13]!;
        const ez = M[2]! * px + M[6]! * py + M[10]! * pz + M[14]!;

        expect(baked.cloud.positions[i * 3]).toBeCloseTo(ex, 5);
        expect(baked.cloud.positions[i * 3 + 1]).toBeCloseTo(ey, 5);
        expect(baked.cloud.positions[i * 3 + 2]).toBeCloseTo(ez, 5);

        const covIn = cov3FromQuatScale(
          [source.rotations[i * 4]!, source.rotations[i * 4 + 1]!, source.rotations[i * 4 + 2]!, source.rotations[i * 4 + 3]!],
          [source.scales[i * 3]!, source.scales[i * 3 + 1]!, source.scales[i * 3 + 2]!],
        );
        const covExpected = mul3(mul3(L, covIn), transpose3(L));
        expectedCovs.push(covExpected);

        const covBaked = cov3FromQuatScale(
          [baked.cloud.rotations[i * 4]!, baked.cloud.rotations[i * 4 + 1]!, baked.cloud.rotations[i * 4 + 2]!, baked.cloud.rotations[i * 4 + 3]!],
          [baked.cloud.scales[i * 3]!, baked.cloud.scales[i * 3 + 1]!, baked.cloud.scales[i * 3 + 2]!],
        );
        expect(maxAbsDiff(covExpected, covBaked)).toBeLessThanOrEqual(1e-4);
      }

      // 2. Canonical .ply (Inria/COLMAP RDF meters via C = diag(1, -1, -1), det = +1; NEVER x100 or Z-up)
      const plyBuf = encodeBakedPlyRdf(baked.cloud);
      const plyDecoded = decodePlySplat(plyBuf);
      expect(plyDecoded.count).toBe(baked.cloud.count);
      const C = [1, 0, 0, 0, -1, 0, 0, 0, -1];
      for (let i = 0; i < baked.cloud.count; i++) {
        expect(plyDecoded.positions[i * 3]).toBeCloseTo(baked.cloud.positions[i * 3]!, 5);
        expect(plyDecoded.positions[i * 3 + 1]).toBeCloseTo(-baked.cloud.positions[i * 3 + 1]!, 5);
        expect(plyDecoded.positions[i * 3 + 2]).toBeCloseTo(-baked.cloud.positions[i * 3 + 2]!, 5);

        const covRdfExpected = mul3(mul3(C, expectedCovs[i]!), transpose3(C));
        const covRdfActual = cov3FromQuatScale(
          [plyDecoded.rotations[i * 4]!, plyDecoded.rotations[i * 4 + 1]!, plyDecoded.rotations[i * 4 + 2]!, plyDecoded.rotations[i * 4 + 3]!],
          [plyDecoded.scales[i * 3]!, plyDecoded.scales[i * 3 + 1]!, plyDecoded.scales[i * 3 + 2]!],
        );
        expect(maxAbsDiff(covRdfExpected, covRdfActual)).toBeLessThanOrEqual(1e-4);

        // Color & alpha parity
        for (let ch = 0; ch < 4; ch++) {
          expect(Math.abs(plyDecoded.colors[i * 4 + ch]! - baked.cloud.colors[i * 4 + ch]!)).toBeLessThanOrEqual(1);
        }
      }

      // Re-baking the RDF PLY with opencv-y-down restores exact RUB positions & covariances!
      const roundTripped = bakeNormalizedSplat(plyDecoded, {
        transform: { preset: 'opencv-y-down' },
      });
      for (let i = 0; i < baked.cloud.count; i++) {
        expect(roundTripped.cloud.positions[i * 3]).toBeCloseTo(baked.cloud.positions[i * 3]!, 5);
        expect(roundTripped.cloud.positions[i * 3 + 1]).toBeCloseTo(baked.cloud.positions[i * 3 + 1]!, 5);
        expect(roundTripped.cloud.positions[i * 3 + 2]).toBeCloseTo(baked.cloud.positions[i * 3 + 2]!, 5);
        const covRt = cov3FromQuatScale(
          [roundTripped.cloud.rotations[i * 4]!, roundTripped.cloud.rotations[i * 4 + 1]!, roundTripped.cloud.rotations[i * 4 + 2]!, roundTripped.cloud.rotations[i * 4 + 3]!],
          [roundTripped.cloud.scales[i * 3]!, roundTripped.cloud.scales[i * 3 + 1]!, roundTripped.cloud.scales[i * 3 + 2]!],
        );
        expect(maxAbsDiff(expectedCovs[i]!, covRt)).toBeLessThanOrEqual(1e-4);
      }

      // 3. Canonical .spz v3 (RUB meters, deterministic gzip header)
      const spzA = encodeBakedSpzV3(baked.cloud);
      const spzB = encodeBakedSpzV3(baked.cloud);
      expect(createHash('sha256').update(spzA).digest('hex')).toBe(
        createHash('sha256').update(spzB).digest('hex'),
      );
      expect(spzA[4]).toBe(0);
      expect(spzA[9]).toBe(0xff);
      const spzDecoded = decodeSpzUncompressed(gunzipSync(spzA));
      expect(spzDecoded.count).toBe(baked.cloud.count);
      expect(spzDecoded.antialiased).toBe(true);
      for (let i = 0; i < baked.cloud.count; i++) {
        expect(Math.abs(spzDecoded.positions[i * 3]! - baked.cloud.positions[i * 3]!)).toBeLessThan(1e-3);
        expect(Math.abs(spzDecoded.positions[i * 3 + 1]! - baked.cloud.positions[i * 3 + 1]!)).toBeLessThan(1e-3);
        expect(Math.abs(spzDecoded.positions[i * 3 + 2]! - baked.cloud.positions[i * 3 + 2]!)).toBeLessThan(1e-3);
        expect(spzDecoded.colors[i * 4 + 3]).toBe(baked.cloud.colors[i * 4 + 3]);
      }

      // 4. Canonical ratified KHR_gaussian_splatting .splat.glb (RH +Y-up meters, (x,y,z,w) ROTATION)
      const glbBytes = encodeBakedSplatGlb(baked.cloud, 'l-room');
      const { json, bin } = parseGlb(glbBytes);
      expect(json.extensionsUsed).toEqual(['KHR_gaussian_splatting']);
      expect(json.extensionsRequired).toBeUndefined();

      const meshes = json.meshes as Array<{
        primitives: Array<{ mode: number; attributes: Record<string, number> }>;
      }>;
      const prim = meshes[0]!.primitives[0]!;
      expect(prim.mode).toBe(0); // POINTS
      const accessors = json.accessors as Array<{
        bufferView: number;
        componentType: number;
        normalized?: boolean;
        count: number;
        type: string;
        min?: number[];
        max?: number[];
      }>;
      const bufferViews = json.bufferViews as Array<{ byteOffset: number; byteLength: number }>;

      const posAcc = accessors[prim.attributes.POSITION!]!;
      expect(posAcc.min).toHaveLength(3);
      expect(posAcc.max).toHaveLength(3);
      expect(posAcc.min![0]).toBeCloseTo(baked.cloud.boundsMin[0], 5);
      expect(posAcc.max![2]).toBeCloseTo(baked.cloud.boundsMax[2], 5);

      const colAcc = accessors[prim.attributes.COLOR_0!]!;
      expect(colAcc.componentType).toBe(5121); // UNSIGNED_BYTE
      expect(colAcc.normalized).toBe(true);
      expect(colAcc.type).toBe('VEC4');

      const readFloats = (attrName: string): Float32Array => {
        const acc = accessors[prim.attributes[attrName]!]!;
        const bv = bufferViews[acc.bufferView]!;
        return new Float32Array(
          bin.buffer.slice(bin.byteOffset + bv.byteOffset, bin.byteOffset + bv.byteOffset + bv.byteLength),
        );
      };

      const glbPos = readFloats('POSITION');
      const glbRotXyzw = readFloats('KHR_gaussian_splatting:ROTATION');
      const glbScale = readFloats('KHR_gaussian_splatting:SCALE');
      const glbOpacity = readFloats('KHR_gaussian_splatting:OPACITY');
      const glbSh0 = readFloats('KHR_gaussian_splatting:SH_DEGREE_0_COEF_0');

      for (let i = 0; i < baked.cloud.count; i++) {
        expect(glbPos[i * 3]).toBeCloseTo(baked.cloud.positions[i * 3]!, 5);
        expect(glbPos[i * 3 + 1]).toBeCloseTo(baked.cloud.positions[i * 3 + 1]!, 5);
        expect(glbPos[i * 3 + 2]).toBeCloseTo(baked.cloud.positions[i * 3 + 2]!, 5);

        // Verify glTF (x, y, z, w) rotation order matches exact baked covariance!
        const qx = glbRotXyzw[i * 4]!;
        const qy = glbRotXyzw[i * 4 + 1]!;
        const qz = glbRotXyzw[i * 4 + 2]!;
        const qw = glbRotXyzw[i * 4 + 3]!;
        const covGlb = cov3FromQuatScale(
          [qw, qx, qy, qz],
          [glbScale[i * 3]!, glbScale[i * 3 + 1]!, glbScale[i * 3 + 2]!],
        );
        expect(maxAbsDiff(expectedCovs[i]!, covGlb)).toBeLessThanOrEqual(1e-4);

        // Post-sigmoid opacity [0, 1] and SH0 DC color parity
        expect(glbOpacity[i]).toBeCloseTo(baked.cloud.colors[i * 4 + 3]! / 255, 4);
        expect(0.5 + SH_C0 * glbSh0[i * 3]!).toBeCloseTo(baked.cloud.colors[i * 4]! / 255, 4);
        expect(0.5 + SH_C0 * glbSh0[i * 3 + 1]!).toBeCloseTo(baked.cloud.colors[i * 4 + 1]! / 255, 4);
        expect(0.5 + SH_C0 * glbSh0[i * 3 + 2]!).toBeCloseTo(baked.cloud.colors[i * 4 + 2]! / 255, 4);
      }
    }
  });
});

describe('PR 7C CropBox, Alpha Pruning, SH0 Atmosphere Grading, Centroid & SH Degree Detection', () => {
  it('culls cropBox, prunes alpha < 0.02, bakes exposure/tint, computes exact centroid, and flags stripped higher-order SH', () => {
    const cloud = buildAsymmetricLRoomCloud();
    // Make splat 0 near-invisible (alpha = 2/255 < 0.02) and splat 4 outside cropBox
    cloud.colors[3] = 2;

    const baked = bakeNormalizedSplat(cloud, {
      cropBox: { min: [-1.5, 0, -3.5], max: [3.0, 2.0, 1.0] },
      pruneAlphaBelow: 0.02,
      atmosphere: { exposure: 1.5, tint: [1.0, 0.5, 0.8], fogColor: [0, 0, 0], fogDensity: 0.05 },
      shDegreeIn: 3,
    });

    // Splat 0 pruned by alpha, splat 4 pruned by cropBox (x=-1.7 < -1.5, y=2.1 > 2.0) -> 3 survivors (1, 2, 3)
    expect(baked.inputCount).toBe(5);
    expect(baked.outputCount).toBe(3);
    expect(baked.prunedCount).toBe(2);
    expect(baked.shDegreeIn).toBe(3);
    expect(baked.shDegreeOut).toBe(0);
    expect(baked.higherOrderShStripped).toBe(true);

    // Exact arithmetic centroid of surviving splats 1, 2, 3
    expect(baked.bakedCentroidRub[0]).toBeCloseTo((1.8 + 2.4 - 1.1) / 3, 5);
    expect(baked.bakedCentroidRub[1]).toBeCloseTo((0.5 + 1.3 + 0.8) / 3, 5);
    expect(baked.bakedCentroidRub[2]).toBeCloseTo((-0.6 - 2.2 - 3.0) / 3, 5);

    // Exposure/tint SH0 baking on survivor 0 (source splat 1: [95, 175, 220])
    expect(baked.cloud.colors[0]).toBe(Math.round(Math.min(1, (95 / 255) * 1.5) * 255));
    expect(baked.cloud.colors[1]).toBe(Math.round(Math.min(1, (175 / 255) * 0.5 * 1.5) * 255));
    expect(baked.cloud.colors[2]).toBe(Math.round(Math.min(1, (220 / 255) * 0.8 * 1.5) * 255));
  });

  it('detects shDegreeIn from .ply f_rest_* properties and .spz header byte 12', () => {
    const restProps = Array.from({ length: 45 }, (_, i) => `property float f_rest_${i}`).join('\n');
    const restVals = Array.from({ length: 45 }, () => '0').join(' ');
    const asciiPly = Buffer.from(
      [
        'ply',
        'format ascii 1.0',
        'element vertex 1',
        'property float x',
        'property float y',
        'property float z',
        'property float f_dc_0',
        'property float f_dc_1',
        'property float f_dc_2',
        restProps,
        'property float opacity',
        'property float scale_0',
        'property float scale_1',
        'property float scale_2',
        'property float rot_0',
        'property float rot_1',
        'property float rot_2',
        'property float rot_3',
        'end_header',
        `0 0 0 0 0 0 ${restVals} 2 -2 -2 -2 1 0 0 0`,
        '',
      ].join('\n'),
      'ascii',
    );
    const decPly = decodeSplatSyncForBake(asciiPly, 'ply');
    expect(decPly.shDegreeIn).toBe(3);
    expect(decPly.cloud.count).toBe(1);

    // SPZ header with shDegree = 2
    const rawSpz = encodeSpzV3Uncompressed(buildAsymmetricLRoomCloud());
    rawSpz[12] = 2;
    const decSpz = decodeSplatSyncForBake(rawSpz, 'spz');
    expect(decSpz.shDegreeIn).toBe(2);
  });
});
