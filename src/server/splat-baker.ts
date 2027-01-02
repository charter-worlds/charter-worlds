// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/splat-baker.ts
// Strictly server/CLI-only destructive SH0-honest 3DGS normalization baker (0 bytes in dist/player/).
// Applies SplatTransform, optional AABB cropBox, optional alpha pruning, and SH0 exposure/tint grading,
// emitting standards-compliant .spz v3 (RUB m), .ply (Inria/COLMAP RDF m via C=diag(1,-1,-1)),
// or ratified Khronos KHR_gaussian_splatting .splat.glb (RH +Y-up m, (x,y,z,w) ROTATION).

import { promisify } from 'node:util';
import { gunzip, gunzipSync, gzip, gzipSync } from 'node:zlib';

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);
import {
  GLB_CHUNK_BIN,
  GLB_CHUNK_JSON,
  GLB_MAGIC,
  GLB_VERSION,
} from '../shared/glb-writer.js';
import {
  SH_C0,
  SPZ_MAGIC,
  decodePlySplat,
  decodeSpzUncompressed,
  encodeSpzV3Uncompressed,
  isGzipBytes,
  isPlyBytes,
  isRawSpzBytes,
  isZstdBytes,
  parsePlyHeader,
  type DecodedSplatCloud,
  type SplatFormat,
} from '../shared/splat-codec.js';
import {
  composeSplatModelMatrix,
  composeSplatRotationMatrix3,
  normalizeSplatAtmosphere,
  normalizeSplatCropBox,
  normalizeSplatTransform,
  type SplatAtmosphere,
  type SplatCropBox,
  type SplatTransform,
} from '../shared/splat-math.js';

export interface BakeNormalizedSplatOptions {
  readonly transform?: Partial<SplatTransform> | null;
  readonly cropBox?: SplatCropBox | null;
  readonly atmosphere?: Partial<SplatAtmosphere> | null;
  /** Drops splats with alpha < pruneAlphaBelow (default 0; UE5 uses 0.02 to prevent TSR ghosting). */
  readonly pruneAlphaBelow?: number;
  /** Optional known input SH degree (0..3) detected from source .ply / .spz header. */
  readonly shDegreeIn?: number;
}

export interface BakedSplatResult {
  readonly cloud: DecodedSplatCloud;
  /** Arithmetic centroid of surviving splats in normalized RUB (+X right, +Y up, -Z forward) meters. */
  readonly bakedCentroidRub: [number, number, number];
  readonly shDegreeIn: number;
  readonly shDegreeOut: 0;
  readonly higherOrderShStripped: boolean;
  readonly inputCount: number;
  readonly outputCount: number;
  readonly prunedCount: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function normalizeGzipHeader(gz: Buffer): Buffer {
  // Zero gzip MTIME (bytes 4..7) and set OS byte 9 = 0xff (unknown) for bit-for-bit determinism across OSes
  gz[4] = 0;
  gz[5] = 0;
  gz[6] = 0;
  gz[7] = 0;
  gz[9] = 0xff;
  return gz;
}

function gzipDeterministic(buf: Uint8Array): Buffer {
  return normalizeGzipHeader(gzipSync(buf, { level: 6 }));
}

async function gzipDeterministicAsync(buf: Uint8Array): Promise<Buffer> {
  return normalizeGzipHeader(await gzipAsync(buf, { level: 6 }));
}

/**
 * Converts a column-major orthonormal SO(3) 3x3 rotation matrix (`det === +1`) into a unit
 * quaternion `[w, x, y, z]` via Shepperd's method (numerically stable across 180° basis presets).
 */
export function mat3ToQuaternionWxyz(m: Float32Array): [number, number, number, number] {
  // Column-major layout: col0 = (m0,m1,m2), col1 = (m3,m4,m5), col2 = (m6,m7,m8)
  const r00 = m[0]!;
  const r10 = m[1]!;
  const r20 = m[2]!;
  const r01 = m[3]!;
  const r11 = m[4]!;
  const r21 = m[5]!;
  const r02 = m[6]!;
  const r12 = m[7]!;
  const r22 = m[8]!;

  const trace = r00 + r11 + r22;
  let w: number;
  let x: number;
  let y: number;
  let z: number;

  if (trace > 0) {
    const s = 2 * Math.sqrt(trace + 1);
    w = 0.25 * s;
    x = (r21 - r12) / s;
    y = (r02 - r20) / s;
    z = (r10 - r01) / s;
  } else if (r00 > r11 && r00 > r22) {
    const s = 2 * Math.sqrt(Math.max(1e-12, 1 + r00 - r11 - r22));
    w = (r21 - r12) / s;
    x = 0.25 * s;
    y = (r01 + r10) / s;
    z = (r02 + r20) / s;
  } else if (r11 > r22) {
    const s = 2 * Math.sqrt(Math.max(1e-12, 1 + r11 - r00 - r22));
    w = (r02 - r20) / s;
    x = (r01 + r10) / s;
    y = 0.25 * s;
    z = (r12 + r21) / s;
  } else {
    const s = 2 * Math.sqrt(Math.max(1e-12, 1 + r22 - r00 - r11));
    w = (r10 - r01) / s;
    x = (r02 + r20) / s;
    y = (r12 + r21) / s;
    z = 0.25 * s;
  }

  const len = Math.hypot(w, x, y, z) || 1;
  return [w / len, x / len, y / len, z / len];
}

/** Synchronously detects source SH degree (0..3) and decodes raw `.ply` or `.spz` bytes for server baking. */
export function decodeSplatSyncForBake(
  rawBytes: Uint8Array,
  formatHint?: SplatFormat,
): { cloud: DecodedSplatCloud; shDegreeIn: number } {
  if (isZstdBytes(rawBytes)) {
    throw new Error(
      'SPZ v4 uses Zstandard compression, which Charter Worlds v0.6.0 does not decode inline; re-export as SPZ v3 or .ply.',
    );
  }

  if (isPlyBytes(rawBytes)) {
    const hdr = parsePlyHeader(rawBytes);
    let restCount = 0;
    for (const prop of hdr.properties) {
      if (prop.name.startsWith('f_rest_')) {
        restCount++;
      }
    }
    const shDegreeIn =
      restCount >= 45 ? 3 : restCount >= 24 ? 2 : restCount > 0 ? 1 : 0;
    return {
      cloud: decodePlySplat(rawBytes),
      shDegreeIn,
    };
  }

  let uncompressed: Uint8Array;
  if (isGzipBytes(rawBytes)) {
    uncompressed = gunzipSync(rawBytes);
  } else if (isRawSpzBytes(rawBytes)) {
    uncompressed = rawBytes;
  } else {
    throw new Error(
      `Cannot decode splat${formatHint ? ` (.${formatHint})` : ''}: expected standard 3DGS .ply or .spz`,
    );
  }

  const cloud = decodeSpzUncompressed(uncompressed);
  const view = new DataView(
    uncompressed.buffer,
    uncompressed.byteOffset,
    uncompressed.byteLength,
  );
  const shDegreeIn =
    uncompressed.byteLength >= 16 && view.getUint32(0, true) === SPZ_MAGIC
      ? view.getUint8(12)
      : 0;
  return { cloud, shDegreeIn };
}

/** Non-blocking async variant of `decodeSplatSyncForBake` offloading `.spz` gunzip to libuv threads. */
export async function decodeSplatAsyncForBake(
  rawBytes: Uint8Array,
  formatHint?: SplatFormat,
): Promise<{ cloud: DecodedSplatCloud; shDegreeIn: number }> {
  if (isZstdBytes(rawBytes) || isPlyBytes(rawBytes) || isRawSpzBytes(rawBytes) || !isGzipBytes(rawBytes)) {
    return decodeSplatSyncForBake(rawBytes, formatHint);
  }
  const uncompressed = await gunzipAsync(rawBytes);
  const cloud = decodeSpzUncompressed(uncompressed);
  const view = new DataView(
    uncompressed.buffer,
    uncompressed.byteOffset,
    uncompressed.byteLength,
  );
  const shDegreeIn =
    uncompressed.byteLength >= 16 && view.getUint32(0, true) === SPZ_MAGIC
      ? view.getUint8(12)
      : 0;
  return { cloud, shDegreeIn };
}

/**
 * Destructively bakes `SplatTransform`, optional world-space `cropBox`, optional `pruneAlphaBelow`,
 * and SH0-honest `atmosphere` (`exposure` + RGB `tint`) into a normalized RUB (`+X` R, `+Y` U, `-Z` F) cloud.
 */
export function bakeNormalizedSplat(
  cloud: DecodedSplatCloud,
  opts?: BakeNormalizedSplatOptions,
): BakedSplatResult {
  const normTransform = normalizeSplatTransform(opts?.transform);
  const normCrop = normalizeSplatCropBox(opts?.cropBox ?? null);
  const normAtm = normalizeSplatAtmosphere(opts?.atmosphere);
  const pruneAlpha = Math.max(0, Math.min(1, opts?.pruneAlphaBelow ?? 0));
  const shDegreeIn = Math.max(0, Math.min(3, Math.floor(opts?.shDegreeIn ?? 0)));

  const modelMat = composeSplatModelMatrix(normTransform);
  const modelRot = composeSplatRotationMatrix3(normTransform);
  const [mw, mx, my, mz] = mat3ToQuaternionWxyz(modelRot);
  const scaleFactor = normTransform.scale;

  const m0 = modelMat[0]!;
  const m1 = modelMat[1]!;
  const m2 = modelMat[2]!;
  const m4 = modelMat[4]!;
  const m5 = modelMat[5]!;
  const m6 = modelMat[6]!;
  const m8 = modelMat[8]!;
  const m9 = modelMat[9]!;
  const m10 = modelMat[10]!;
  const m12 = modelMat[12]!;
  const m13 = modelMat[13]!;
  const m14 = modelMat[14]!;

  const tintR = normAtm.tint[0] * normAtm.exposure;
  const tintG = normAtm.tint[1] * normAtm.exposure;
  const tintB = normAtm.tint[2] * normAtm.exposure;

  const n = cloud.count;
  const outPos = new Float32Array(n * 3);
  const outScales = new Float32Array(n * 3);
  const outRots = new Float32Array(n * 4);
  const outColors = new Uint8Array(n * 4);

  let outIdx = 0;
  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < n; i++) {
    const alphaByte = cloud.colors[i * 4 + 3]!;
    const alpha = alphaByte / 255;
    if (alpha < pruneAlpha) continue;

    const px = cloud.positions[i * 3]!;
    const py = cloud.positions[i * 3 + 1]!;
    const pz = cloud.positions[i * 3 + 2]!;
    const wx = m0 * px + m4 * py + m8 * pz + m12;
    const wy = m1 * px + m5 * py + m9 * pz + m13;
    const wz = m2 * px + m6 * py + m10 * pz + m14;

    if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) continue;
    if (
      normCrop &&
      (wx < normCrop.min[0] ||
        wx > normCrop.max[0] ||
        wy < normCrop.min[1] ||
        wy > normCrop.max[1] ||
        wz < normCrop.min[2] ||
        wz > normCrop.max[2])
    ) {
      continue;
    }

    outPos[outIdx * 3] = wx;
    outPos[outIdx * 3 + 1] = wy;
    outPos[outIdx * 3 + 2] = wz;
    sumX += wx;
    sumY += wy;
    sumZ += wz;
    if (wx < minX) minX = wx;
    if (wy < minY) minY = wy;
    if (wz < minZ) minZ = wz;
    if (wx > maxX) maxX = wx;
    if (wy > maxY) maxY = wy;
    if (wz > maxZ) maxZ = wz;

    outScales[outIdx * 3] = Math.max(1e-5, cloud.scales[i * 3]! * scaleFactor);
    outScales[outIdx * 3 + 1] = Math.max(1e-5, cloud.scales[i * 3 + 1]! * scaleFactor);
    outScales[outIdx * 3 + 2] = Math.max(1e-5, cloud.scales[i * 3 + 2]! * scaleFactor);

    // Hamilton product q' = normalize(q_model * q) preserving M * Sigma * M^T = R(q') * diag(s'^2) * R(q')^T
    const qw = cloud.rotations[i * 4]!;
    const qx = cloud.rotations[i * 4 + 1]!;
    const qy = cloud.rotations[i * 4 + 2]!;
    const qz = cloud.rotations[i * 4 + 3]!;
    const nw = mw * qw - mx * qx - my * qy - mz * qz;
    const nx = mw * qx + mx * qw + my * qz - mz * qy;
    const ny = mw * qy - mx * qz + my * qw + mz * qx;
    const nz = mw * qz + mx * qy - my * qx + mz * qw;
    const qLen = Math.hypot(nw, nx, ny, nz) || 1;
    outRots[outIdx * 4] = nw / qLen;
    outRots[outIdx * 4 + 1] = nx / qLen;
    outRots[outIdx * 4 + 2] = ny / qLen;
    outRots[outIdx * 4 + 3] = nz / qLen;

    outColors[outIdx * 4] = Math.round(clamp01((cloud.colors[i * 4]! / 255) * tintR) * 255);
    outColors[outIdx * 4 + 1] = Math.round(clamp01((cloud.colors[i * 4 + 1]! / 255) * tintG) * 255);
    outColors[outIdx * 4 + 2] = Math.round(clamp01((cloud.colors[i * 4 + 2]! / 255) * tintB) * 255);
    outColors[outIdx * 4 + 3] = alphaByte;
    outIdx++;
  }

  const bakedCentroidRub: [number, number, number] =
    outIdx > 0
      ? [
          Number((sumX / outIdx).toFixed(6)),
          Number((sumY / outIdx).toFixed(6)),
          Number((sumZ / outIdx).toFixed(6)),
        ]
      : [0, 0, 0];

  const bakedCloud: DecodedSplatCloud = {
    format: cloud.format,
    count: outIdx,
    originalCount: outIdx,
    antialiased: cloud.antialiased,
    positions: outIdx === n ? outPos : outPos.subarray(0, outIdx * 3),
    scales: outIdx === n ? outScales : outScales.subarray(0, outIdx * 3),
    rotations: outIdx === n ? outRots : outRots.subarray(0, outIdx * 4),
    colors: outIdx === n ? outColors : outColors.subarray(0, outIdx * 4),
    boundsMin: [
      Number.isFinite(minX) ? minX : 0,
      Number.isFinite(minY) ? minY : 0,
      Number.isFinite(minZ) ? minZ : 0,
    ],
    boundsMax: [
      Number.isFinite(maxX) ? maxX : 0,
      Number.isFinite(maxY) ? maxY : 0,
      Number.isFinite(maxZ) ? maxZ : 0,
    ],
  };

  return {
    cloud: bakedCloud,
    bakedCentroidRub,
    shDegreeIn,
    shDegreeOut: 0,
    higherOrderShStripped: shDegreeIn > 0,
    inputCount: n,
    outputCount: outIdx,
    prunedCount: n - outIdx,
  };
}

/**
 * 1. Canonical `.spz` v3 encoder (RUB `+X` R, `+Y` U, `-Z` F, meters) with deterministic gzip header.
 */
export function encodeBakedSpzV3(bakedCloud: DecodedSplatCloud, fractionalBits = 12): Buffer {
  const uncompressed = encodeSpzV3Uncompressed(bakedCloud, fractionalBits);
  return gzipDeterministic(uncompressed);
}

/** Non-blocking async `.spz` v3 encoder offloading gzip compression to libuv worker threads. */
export async function encodeBakedSpzV3Async(
  bakedCloud: DecodedSplatCloud,
  fractionalBits = 12,
): Promise<Buffer> {
  const uncompressed = encodeSpzV3Uncompressed(bakedCloud, fractionalBits);
  return gzipDeterministicAsync(uncompressed);
}

/**
 * 2. Canonical Inria/COLMAP `.ply` encoder (`RDF` `+X` R, `+Y` D, `+Z` F, meters).
 * Applies proper SO(3) rotation `C = diag(1, -1, -1)` (`det = +1`):
 *   `(x, y, z)_rub -> (x, -y, -z)_rdf`
 *   `q_wxyz -> (w, x, -y, -z)` (conjugation `q_C * q * q_C^-1` preserves `C * Sigma_rub * C^T` identically)
 * Never pre-scales x100 or pre-rotates to +Z-up so Godot/UE5/COLMAP importers consume native standards.
 */
export function encodeBakedPlyRdf(bakedCloud: DecodedSplatCloud): Buffer {
  const count = bakedCloud.count;
  const headerText = [
    'ply',
    'format binary_little_endian 1.0',
    'comment Generated by Charter Worlds SH0-honest baker (canonical COLMAP RDF meters)',
    `element vertex ${count}`,
    'property float x',
    'property float y',
    'property float z',
    'property float f_dc_0',
    'property float f_dc_1',
    'property float f_dc_2',
    'property float opacity',
    'property float scale_0',
    'property float scale_1',
    'property float scale_2',
    'property float rot_0',
    'property float rot_1',
    'property float rot_2',
    'property float rot_3',
    'end_header\n',
  ].join('\n');

  const headerBytes = Buffer.from(headerText, 'ascii');
  const stride = 14 * 4; // 56 bytes per Gaussian vertex
  const out = Buffer.allocUnsafe(headerBytes.byteLength + count * stride);
  headerBytes.copy(out, 0);

  const view = new DataView(out.buffer, out.byteOffset + headerBytes.byteLength, count * stride);
  const invC0 = 1 / SH_C0;

  for (let i = 0; i < count; i++) {
    const off = i * stride;
    // RUB -> RDF via C = diag(1, -1, -1)
    view.setFloat32(off, bakedCloud.positions[i * 3]!, true);
    view.setFloat32(off + 4, -bakedCloud.positions[i * 3 + 1]!, true);
    view.setFloat32(off + 8, -bakedCloud.positions[i * 3 + 2]!, true);

    // SH0 DC color coefficients
    view.setFloat32(off + 12, (bakedCloud.colors[i * 4]! / 255 - 0.5) * invC0, true);
    view.setFloat32(off + 16, (bakedCloud.colors[i * 4 + 1]! / 255 - 0.5) * invC0, true);
    view.setFloat32(off + 20, (bakedCloud.colors[i * 4 + 2]! / 255 - 0.5) * invC0, true);

    // Logit opacity (clamped to avoid +/-Infinity)
    const a = Math.max(1 / 256, Math.min(255 / 256, bakedCloud.colors[i * 4 + 3]! / 255));
    view.setFloat32(off + 24, Math.log(a / (1 - a)), true);

    // Log-space Gaussian scales
    view.setFloat32(off + 28, Math.log(Math.max(1e-5, bakedCloud.scales[i * 3]!)), true);
    view.setFloat32(off + 32, Math.log(Math.max(1e-5, bakedCloud.scales[i * 3 + 1]!)), true);
    view.setFloat32(off + 36, Math.log(Math.max(1e-5, bakedCloud.scales[i * 3 + 2]!)), true);

    // Normalized quaternion (w, x, -y, -z) in Inria PLY rot_0..3 = (w, x, y, z) convention
    const qw = bakedCloud.rotations[i * 4]!;
    const qx = bakedCloud.rotations[i * 4 + 1]!;
    const qy = -bakedCloud.rotations[i * 4 + 2]!;
    const qz = -bakedCloud.rotations[i * 4 + 3]!;
    const len = Math.hypot(qw, qx, qy, qz) || 1;
    view.setFloat32(off + 40, qw / len, true);
    view.setFloat32(off + 44, qx / len, true);
    view.setFloat32(off + 48, qy / len, true);
    view.setFloat32(off + 52, qz / len, true);
  }

  return out;
}

/**
 * 3. Canonical ratified Khronos `KHR_gaussian_splatting` `.splat.glb` binary glTF 2.0 encoder
 * (RH `+Y`-up meters, 100% co-registered with `room.collision.glb`).
 * - Declares `extensionsUsed: ["KHR_gaussian_splatting"]` (NOT `extensionsRequired` so `COLOR_0` fallback works).
 * - Stores `KHR_gaussian_splatting:ROTATION` strictly in glTF `(x, y, z, w)` order.
 * - Stores `KHR_gaussian_splatting:SCALE` linear meters, `OPACITY` post-sigmoid `[0, 1]`, and `SH_DEGREE_0_COEF_0` VEC3.
 */
export function encodeBakedSplatGlb(
  bakedCloud: DecodedSplatCloud,
  roomId = 'room',
): Uint8Array {
  const count = bakedCloud.count;
  const posArr = new Float32Array(count * 3);
  const colArr = new Uint8Array(count * 4);
  const rotArr = new Float32Array(count * 4);
  const scaleArr = new Float32Array(count * 3);
  const opacityArr = new Float32Array(count);
  const sh0Arr = new Float32Array(count * 3);

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  const invC0 = 1 / SH_C0;

  for (let i = 0; i < count; i++) {
    const px = bakedCloud.positions[i * 3]!;
    const py = bakedCloud.positions[i * 3 + 1]!;
    const pz = bakedCloud.positions[i * 3 + 2]!;
    posArr[i * 3] = px;
    posArr[i * 3 + 1] = py;
    posArr[i * 3 + 2] = pz;
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (pz < minZ) minZ = pz;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
    if (pz > maxZ) maxZ = pz;

    const rByte = bakedCloud.colors[i * 4]!;
    const gByte = bakedCloud.colors[i * 4 + 1]!;
    const bByte = bakedCloud.colors[i * 4 + 2]!;
    const aByte = bakedCloud.colors[i * 4 + 3]!;
    colArr[i * 4] = rByte;
    colArr[i * 4 + 1] = gByte;
    colArr[i * 4 + 2] = bByte;
    colArr[i * 4 + 3] = aByte;

    // glTF KHR_gaussian_splatting:ROTATION is strictly (x, y, z, w)
    const qw = bakedCloud.rotations[i * 4]!;
    const qx = bakedCloud.rotations[i * 4 + 1]!;
    const qy = bakedCloud.rotations[i * 4 + 2]!;
    const qz = bakedCloud.rotations[i * 4 + 3]!;
    const len = Math.hypot(qw, qx, qy, qz) || 1;
    rotArr[i * 4] = qx / len;
    rotArr[i * 4 + 1] = qy / len;
    rotArr[i * 4 + 2] = qz / len;
    rotArr[i * 4 + 3] = qw / len;

    scaleArr[i * 3] = bakedCloud.scales[i * 3]!;
    scaleArr[i * 3 + 1] = bakedCloud.scales[i * 3 + 1]!;
    scaleArr[i * 3 + 2] = bakedCloud.scales[i * 3 + 2]!;

    opacityArr[i] = aByte / 255;

    sh0Arr[i * 3] = (rByte / 255 - 0.5) * invC0;
    sh0Arr[i * 3 + 1] = (gByte / 255 - 0.5) * invC0;
    sh0Arr[i * 3 + 2] = (bByte / 255 - 0.5) * invC0;
  }

  const posMin: [number, number, number] =
    count > 0 ? [minX, minY, minZ] : [0, 0, 0];
  const posMax: [number, number, number] =
    count > 0 ? [maxX, maxY, maxZ] : [0, 0, 0];

  const binChunks: Uint8Array[] = [];
  const bufferViews: Array<Record<string, unknown>> = [];
  let binOffset = 0;

  const appendView = (rawBytes: Uint8Array, target = 34962): number => {
    const idx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: binOffset,
      byteLength: rawBytes.byteLength,
      target,
    });
    binChunks.push(rawBytes);
    binOffset += rawBytes.byteLength;
    const pad = (4 - (binOffset & 3)) & 3;
    if (pad > 0) {
      binChunks.push(new Uint8Array(pad));
      binOffset += pad;
    }
    return idx;
  };

  const toBytes = (arr: ArrayBufferView): Uint8Array =>
    new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);

  const bvPos = appendView(toBytes(posArr));
  const bvCol = appendView(colArr);
  const bvRot = appendView(toBytes(rotArr));
  const bvScale = appendView(toBytes(scaleArr));
  const bvOp = appendView(toBytes(opacityArr));
  const bvSh0 = appendView(toBytes(sh0Arr));

  const accessors: Array<Record<string, unknown>> = [
    {
      bufferView: bvPos,
      componentType: 5126, // FLOAT
      count,
      type: 'VEC3',
      min: posMin,
      max: posMax,
    },
    {
      bufferView: bvCol,
      componentType: 5121, // UNSIGNED_BYTE
      normalized: true,
      count,
      type: 'VEC4',
    },
    {
      bufferView: bvRot,
      componentType: 5126, // FLOAT
      count,
      type: 'VEC4',
    },
    {
      bufferView: bvScale,
      componentType: 5126, // FLOAT
      count,
      type: 'VEC3',
    },
    {
      bufferView: bvOp,
      componentType: 5126, // FLOAT
      count,
      type: 'SCALAR',
    },
    {
      bufferView: bvSh0,
      componentType: 5126, // FLOAT
      count,
      type: 'VEC3',
    },
  ];

  const gltfDoc: Record<string, unknown> = {
    asset: {
      version: '2.0',
      generator: 'Charter Worlds splat-baker (KHR_gaussian_splatting)',
    },
    extensionsUsed: ['KHR_gaussian_splatting'],
    scene: 0,
    scenes: [{ name: `CW_SplatScene_${roomId}`, nodes: [0] }],
    nodes: [{ name: `CW_Splat_${roomId}`, mesh: 0 }],
    meshes: [
      {
        name: `CW_SplatMesh_${roomId}`,
        primitives: [
          {
            mode: 0, // POINTS
            attributes: {
              POSITION: 0,
              COLOR_0: 1,
              'KHR_gaussian_splatting:ROTATION': 2,
              'KHR_gaussian_splatting:SCALE': 3,
              'KHR_gaussian_splatting:OPACITY': 4,
              'KHR_gaussian_splatting:SH_DEGREE_0_COEF_0': 5,
            },
            extensions: {
              KHR_gaussian_splatting: {},
            },
          },
        ],
      },
    ],
    accessors,
    bufferViews,
    buffers: [{ byteLength: binOffset }],
  };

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
  for (let i = 0; i < jsonPad; i++) out[cursor++] = 0x20;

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
