// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/walk-grid.ts
// Pure-TS 10 cm 2.5D WalkGrid extractor & RLE encoder for Studio & CLI authoring.
// NEVER imported by `src/player/` (standalone Web Player imports only `walk-grid-runtime.ts`).

import type {
  PortalAnchor3D,
  WalkGridData,
  WalkGridOverride,
} from './schema.js';
import type { DecodedSplatCloud } from './splat-codec.js';
import {
  DEFAULT_FRONT_HEMISPHERE_YAW_DEG,
  DEFAULT_SPLAT_SPAWN_POSE,
  composeSplatModelMatrix,
  composeSplatRotationMatrix3,
  normalizeSplatTransform,
  type CaptureEnvelope,
  type SplatSpawnPose,
  type SplatTransform,
} from './splat-math.js';
import {
  WALK_CELL_BLOCKED,
  decodeWalkGrid,
  type DecodedWalkGrid,
} from './walk-grid-runtime.js';

export interface WalkGridCropBox {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

export interface ExtractWalkGridOptions {
  readonly transform?: Partial<SplatTransform> | null;
  readonly cropBox?: WalkGridCropBox;
  readonly spawnPose?: SplatSpawnPose;
  readonly entryPoses?: Readonly<Record<string, SplatSpawnPose>>;
  readonly portalAnchors?: Readonly<Record<string, PortalAnchor3D>>;
  readonly walkOverrides?: readonly WalkGridOverride[];
  readonly captureEnvelope?: CaptureEnvelope | null;
  readonly cellSizeMeters?: number;
  readonly heightStepMeters?: number;
  readonly floorBandMinY?: number;
  readonly floorBandMaxY?: number;
  readonly headroomMinOffset?: number;
  readonly headroomMaxOffset?: number;
  readonly maxStepMeters?: number;
  readonly portalPadRadiusMeters?: number;
}

export interface ExtractWalkGridResult {
  readonly walkGrid: WalkGridData;
  readonly decoded: DecodedWalkGrid;
  readonly survivingSplatCount: number;
  readonly snappedSpawnPos?: [number, number, number];
}

const DEFAULT_CELL_SIZE = 0.1;
const DEFAULT_HEIGHT_STEP = 0.002;
const VERTICAL_BIN_SIZE = 0.05;
const MAX_FLOOR_BINS = 1024;
const MAX_FLOOR_BIN_ELEMENTS = 16_777_216;
const MAX_GRID_DIM = 256;
const MIN_OPACITY = 0.22;
const MAX_MIN_AXIS_SCALE = 0.25;
const MAX_MAX_AXIS_SCALE = 1.25;
const MAX_PANCAKE_FOOTPRINT = 0.45;
const MAX_OBSTACLE_FOOTPRINT = 0.28;
const MIN_COMPONENT_CELLS = 12;
const SPAWN_SPIRAL_MAX_METERS = 1.5;
const CAMERA0_CLEARANCE_RADIUS_METERS = 0.55;
const FRONT_FAN_BACK_MARGIN_METERS = 0.35;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function encodeBytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x4000;
  for (let i = 0; i < bytes.byteLength; i += chunk) {
    const slice = bytes.subarray(i, Math.min(bytes.byteLength, i + chunk));
    bin += String.fromCharCode(...slice);
  }
  return btoa(bin);
}

/** Encodes a dense `Uint16Array` heightmap into `[valLE (u16), runLenLE (u16)]` RLE base64. */
export function encodeWalkGridRle(cells: Uint16Array): string {
  if (cells.length === 0) {
    throw new Error('Cannot RLE-encode empty WalkGrid');
  }
  const pairs: number[] = [];
  let i = 0;
  while (i < cells.length) {
    const val = cells[i]!;
    let run = 1;
    while (i + run < cells.length && cells[i + run] === val && run < 0xffff) {
      run++;
    }
    pairs.push(val, run);
    i += run;
  }
  const out = new Uint8Array(pairs.length * 2);
  const view = new DataView(out.buffer);
  for (let p = 0; p < pairs.length; p += 2) {
    view.setUint16(p * 2, pairs[p]!, true);
    view.setUint16(p * 2 + 2, pairs[p + 1]!, true);
  }
  return encodeBytesToBase64(out);
}

/** Deterministic zero-Node 64-bit FNV-1a hash of SplatTransform (+ optional cropBox & captureEnvelope) for stale detection. */
export function computeWalkGridTransformHash(
  transform?: Partial<SplatTransform> | null,
  cropBox?: WalkGridCropBox,
  captureEnvelope?: CaptureEnvelope | null,
): string {
  const norm = normalizeSplatTransform(transform);
  const basePayload: Record<string, unknown> = {
    p: norm.preset,
    r: norm.rotationDeg.map((n) => Math.round(n * 1000) / 1000),
    s: Math.round(norm.scale * 10000) / 10000,
    o: norm.offset.map((n) => Math.round(n * 1000) / 1000),
    c: cropBox
      ? {
          min: cropBox.min.map((n) => Math.round(n * 1000) / 1000),
          max: cropBox.max.map((n) => Math.round(n * 1000) / 1000),
        }
      : null,
  };
  if (captureEnvelope) {
    const envPayload: Record<string, unknown> = {
      m: captureEnvelope.mode,
      p: captureEnvelope.camera0Pose.position.map((n) => Math.round(n * 1000) / 1000),
      y: Math.round(captureEnvelope.camera0Pose.yawDeg * 10) / 10,
      d: captureEnvelope.maxYawDeviationDeg ?? DEFAULT_FRONT_HEMISPHERE_YAW_DEG,
    };
    if (captureEnvelope.arcBoundsRub !== undefined) {
      envPayload.a = {
        min: captureEnvelope.arcBoundsRub.min.map((n) => Math.round(n * 1000) / 1000),
        max: captureEnvelope.arcBoundsRub.max.map((n) => Math.round(n * 1000) / 1000),
      };
    }
    if (captureEnvelope.lockYawToEnvelope !== undefined) {
      envPayload.l = captureEnvelope.lockYawToEnvelope;
    }
    basePayload.e = envPayload;
  }
  const payload = JSON.stringify(basePayload);

  let h1 = 0x811c9dc5 >>> 0;
  let h2 = 0x01000193 >>> 0;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function medianOf(arr: number[]): number {
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) * 0.5;
}

function percentileSorted(sorted: Float32Array, p: number): number {
  if (sorted.length === 0) return 0;
  const idx = clamp(Math.floor(p * (sorted.length - 1)), 0, sorted.length - 1);
  return sorted[idx]!;
}

/**
 * Extracts a deterministic 10 cm 2.5D WalkGrid directly from a decoded 3DGS cloud:
 * 1. Transforms splats into normalized world meters (`SplatTransform` + optional `cropBox`).
 * 2. Applies anisotropic pancake-safe filtering (`alpha >= 0.22`, `minS <= 0.25 m`, `maxS <= 1.25 m`)
 *    with exact rotated ellipsoid half-extents `(rx, ry, rz)` and surfel compactness weighting.
 * 3. Builds a 10 cm floor heightfield (5 cm vertical bins + 2 passes of 3x3 5-of-8 pinhole closing).
 * 4. Accumulates ceiling-immune headroom obstacle mass strictly in `[floorY + 0.30 m, floorY + 1.75 m]`.
 * 5. Stamps 0.90 m portal threshold pads + applies Studio blocker/bridge overrides.
 * 6. Runs trapped-spawn spiral recovery (up to 1.5 m) + `<= 0.30 m` 4-connected step-BFS.
 */
export function extractWalkGrid(
  cloud: DecodedSplatCloud,
  opts: ExtractWalkGridOptions = {},
): ExtractWalkGridResult {
  const normTransform = normalizeSplatTransform(opts.transform);
  const modelMat = composeSplatModelMatrix(normTransform);
  const modelRot = composeSplatRotationMatrix3(normTransform);
  const scaleFactor = normTransform.scale;
  const heightStep = clamp(opts.heightStepMeters ?? DEFAULT_HEIGHT_STEP, 0.001, 0.05);
  const rawFloorBandMinY = Number.isFinite(opts.floorBandMinY) ? opts.floorBandMinY! : -0.6;
  const rawFloorBandMaxY = Number.isFinite(opts.floorBandMaxY) ? opts.floorBandMaxY! : 1.6;
  const floorBandMinY = Math.min(rawFloorBandMinY, rawFloorBandMaxY);
  const floorBandMaxY = Math.max(
    floorBandMinY + VERTICAL_BIN_SIZE,
    Math.max(rawFloorBandMinY, rawFloorBandMaxY),
  );
  const headroomMin = opts.headroomMinOffset ?? 0.3;
  const headroomMax = opts.headroomMaxOffset ?? 1.75;
  const maxStep = opts.maxStepMeters ?? 0.3;
  const portalPadRadius = opts.portalPadRadiusMeters ?? 0.9;
  const spawnPose = opts.spawnPose ?? DEFAULT_SPLAT_SPAWN_POSE;
  const warnings: string[] = [];

  const n = cloud.count;
  const survX = new Float32Array(n);
  const survY = new Float32Array(n);
  const survZ = new Float32Array(n);
  const survRx = new Float32Array(n);
  const survRy = new Float32Array(n);
  const survRz = new Float32Array(n);
  const survW = new Float32Array(n);
  let survCount = 0;

  const m0 = modelMat[0]!, m1 = modelMat[1]!, m2 = modelMat[2]!;
  const m4 = modelMat[4]!, m5 = modelMat[5]!, m6 = modelMat[6]!;
  const m8 = modelMat[8]!, m9 = modelMat[9]!, m10 = modelMat[10]!;
  const m12 = modelMat[12]!, m13 = modelMat[13]!, m14 = modelMat[14]!;

  const mr0 = modelRot[0]!, mr1 = modelRot[1]!, mr2 = modelRot[2]!;
  const mr3 = modelRot[3]!, mr4 = modelRot[4]!, mr5 = modelRot[5]!;
  const mr6 = modelRot[6]!, mr7 = modelRot[7]!, mr8 = modelRot[8]!;

  const crop = opts.cropBox;

  for (let i = 0; i < n; i++) {
    const alpha = cloud.colors[i * 4 + 3]! / 255;
    if (alpha < MIN_OPACITY) continue;

    const sx = cloud.scales[i * 3]! * scaleFactor;
    const sy = cloud.scales[i * 3 + 1]! * scaleFactor;
    const sz = cloud.scales[i * 3 + 2]! * scaleFactor;
    const minS = Math.min(sx, sy, sz);
    const maxS = Math.max(sx, sy, sz);
    if (!Number.isFinite(minS) || !Number.isFinite(maxS)) continue;
    if (minS > MAX_MIN_AXIS_SCALE || maxS > MAX_MAX_AXIS_SCALE) continue;

    const px = cloud.positions[i * 3]!;
    const py = cloud.positions[i * 3 + 1]!;
    const pz = cloud.positions[i * 3 + 2]!;
    const wx = m0 * px + m4 * py + m8 * pz + m12;
    const wy = m1 * px + m5 * py + m9 * pz + m13;
    const wz = m2 * px + m6 * py + m10 * pz + m14;
    if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) continue;
    if (
      crop &&
      (wx < crop.min[0] ||
        wx > crop.max[0] ||
        wy < crop.min[1] ||
        wy > crop.max[1] ||
        wz < crop.min[2] ||
        wz > crop.max[2])
    ) {
      continue;
    }

    // Exact rotated world-space ellipsoid AABB half-extents (rx, ry, rz)
    const qw = cloud.rotations[i * 4]!;
    const qx = cloud.rotations[i * 4 + 1]!;
    const qy = cloud.rotations[i * 4 + 2]!;
    const qz = cloud.rotations[i * 4 + 3]!;
    const xx = qx * qx, yy = qy * qy, zz = qz * qz;
    const xy = qx * qy, xz = qx * qz, yz = qy * qz;
    const wxq = qw * qx, wyq = qw * qy, wzq = qw * qz;

    // Local rotation matrix columns (column-major)
    const r00 = 1 - 2 * (yy + zz), r10 = 2 * (xy + wzq), r20 = 2 * (xz - wyq);
    const r01 = 2 * (xy - wzq), r11 = 1 - 2 * (xx + zz), r21 = 2 * (yz + wxq);
    const r02 = 2 * (xz + wyq), r12 = 2 * (yz - wxq), r22 = 1 - 2 * (xx + yy);

    // Combined rotation R = modelRot * R_local
    const c00 = mr0 * r00 + mr3 * r10 + mr6 * r20;
    const c10 = mr1 * r00 + mr4 * r10 + mr7 * r20;
    const c20 = mr2 * r00 + mr5 * r10 + mr8 * r20;

    const c01 = mr0 * r01 + mr3 * r11 + mr6 * r21;
    const c11 = mr1 * r01 + mr4 * r11 + mr7 * r21;
    const c21 = mr2 * r01 + mr5 * r11 + mr8 * r21;

    const c02 = mr0 * r02 + mr3 * r12 + mr6 * r22;
    const c12 = mr1 * r02 + mr4 * r12 + mr7 * r22;
    const c22 = mr2 * r02 + mr5 * r12 + mr8 * r22;

    const rx = Math.hypot(c00 * sx, c01 * sy, c02 * sz);
    const ry = Math.hypot(c10 * sx, c11 * sy, c12 * sz);
    const rz = Math.hypot(c20 * sx, c21 * sy, c22 * sz);
    const compactness = clamp(0.05 / (minS + 0.01), 0.2, 3.0);

    survX[survCount] = wx;
    survY[survCount] = wy;
    survZ[survCount] = wz;
    survRx[survCount] = rx;
    survRy[survCount] = ry;
    survRz[survCount] = rz;
    survW[survCount] = alpha * compactness;
    survCount++;
  }

  // Step 2: p1..p99 XZ bounds clipping + enclosing spawn, portals, entries, overrides
  let minX: number;
  let maxX: number;
  let minZ: number;
  let maxZ: number;

  if (survCount > 0) {
    const sortedX = new Float32Array(survX.subarray(0, survCount)).sort();
    const sortedZ = new Float32Array(survZ.subarray(0, survCount)).sort();
    minX = percentileSorted(sortedX, 0.01) - 0.3;
    maxX = percentileSorted(sortedX, 0.99) + 0.3;
    minZ = percentileSorted(sortedZ, 0.01) - 0.3;
    maxZ = percentileSorted(sortedZ, 0.99) + 0.3;
  } else {
    minX = spawnPose.position[0] - 2.0;
    maxX = spawnPose.position[0] + 2.0;
    minZ = spawnPose.position[2] - 2.0;
    maxZ = spawnPose.position[2] + 2.0;
    warnings.push('No splats survived compactness filtering; generated minimal fallback WalkGrid around spawn.');
  }

  const expandXZ = (x: number, z: number, pad: number) => {
    if (x - pad < minX) minX = x - pad;
    if (x + pad > maxX) maxX = x + pad;
    if (z - pad < minZ) minZ = z - pad;
    if (z + pad > maxZ) maxZ = z + pad;
  };

  expandXZ(spawnPose.position[0], spawnPose.position[2], 0.6);
  const captureEnv = opts.captureEnvelope ?? null;
  if (captureEnv) {
    expandXZ(captureEnv.camera0Pose.position[0], captureEnv.camera0Pose.position[2], 0.85);
    if (captureEnv.arcBoundsRub) {
      expandXZ(captureEnv.arcBoundsRub.min[0], captureEnv.arcBoundsRub.min[2], 0.65);
      expandXZ(captureEnv.arcBoundsRub.max[0], captureEnv.arcBoundsRub.max[2], 0.65);
    }
  }
  for (const ep of Object.values(opts.entryPoses ?? {})) {
    expandXZ(ep.position[0], ep.position[2], 0.5);
  }
  for (const portal of Object.values(opts.portalAnchors ?? {})) {
    expandXZ(portal.position[0], portal.position[2], portalPadRadius + 0.2);
  }
  for (const ov of opts.walkOverrides ?? []) {
    expandXZ(ov.minX, ov.minZ, 0.2);
    expandXZ(ov.maxX, ov.maxZ, 0.2);
  }

  let cellSize = clamp(opts.cellSizeMeters ?? DEFAULT_CELL_SIZE, 0.05, 1.0);
  const spanX = Math.max(cellSize, maxX - minX);
  const spanZ = Math.max(cellSize, maxZ - minZ);
  if (Math.ceil(spanX / cellSize) > MAX_GRID_DIM || Math.ceil(spanZ / cellSize) > MAX_GRID_DIM) {
    const adapted = Math.min(1.0, Math.ceil((Math.max(spanX, spanZ) / (MAX_GRID_DIM - 2)) * 100) / 100);
    if (adapted > cellSize) {
      cellSize = adapted;
      warnings.push(
        `Room footprint exceeded 25.6 m; adapted WalkGrid cell size to ${cellSize.toFixed(2)} m to stay within 256×256 cells.`,
      );
    }
  }

  const width = clamp(Math.ceil(spanX / cellSize), 1, MAX_GRID_DIM);
  const height = clamp(Math.ceil(spanZ / cellSize), 1, MAX_GRID_DIM);
  const originX = minX;
  const originZ = minZ;
  const totalCells = width * height;

  // Density-adaptive thresholds: scales cleanly from 2.5k demo rooms to 1M real-world scans
  const floorMinSupport = clamp(survCount / 40_000, 0.45, 2.5);
  const obstacleThreshold = clamp(survCount / 25_000, 0.75, 8.0);

  // Step 3: 5 cm vertical bin floor heightfield with horizontal pancake footprint rasterization
  const floorBandSpan = floorBandMaxY - floorBandMinY;
  const maxBinsForMemory = Math.max(
    1,
    Math.min(MAX_FLOOR_BINS, Math.floor(MAX_FLOOR_BIN_ELEMENTS / Math.max(1, totalCells))),
  );
  const rawNumBins = Math.max(1, Math.ceil(floorBandSpan / VERTICAL_BIN_SIZE));
  const numBins = Math.min(rawNumBins, maxBinsForMemory);
  const binSizeY = rawNumBins > numBins ? floorBandSpan / numBins : VERTICAL_BIN_SIZE;
  if (rawNumBins > numBins) {
    warnings.push(
      `Floor band vertical span (${floorBandSpan.toFixed(2)} m) exceeded bin cap; adapted vertical bin size to ${binSizeY.toFixed(3)} m (${numBins} bins).`,
    );
  }
  const floorBins = new Float32Array(totalCells * numBins);

  for (let i = 0; i < survCount; i++) {
    const wy = survY[i]!;
    if (wy < floorBandMinY || wy >= floorBandMaxY) continue;
    const ry = survRy[i]!;
    // Reject tall vertical wall slabs from polluting the floor heightfield
    if (ry > 0.24) continue;

    const bin = clamp(Math.floor((wy - floorBandMinY) / binSizeY), 0, numBins - 1);
    const wx = survX[i]!;
    const wz = survZ[i]!;
    const radX = clamp(survRx[i]!, cellSize * 0.5, MAX_PANCAKE_FOOTPRINT);
    const radZ = clamp(survRz[i]!, cellSize * 0.5, MAX_PANCAKE_FOOTPRINT);
    const gx0 = Math.max(0, Math.floor((wx - radX - originX) / cellSize));
    const gx1 = Math.min(width - 1, Math.floor((wx + radX - originX) / cellSize));
    const gz0 = Math.max(0, Math.floor((wz - radZ - originZ) / cellSize));
    const gz1 = Math.min(height - 1, Math.floor((wz + radZ - originZ) / cellSize));
    const w = survW[i]!;

    for (let gz = gz0; gz <= gz1; gz++) {
      const cz = originZ + (gz + 0.5) * cellSize;
      const nz = (cz - wz) / Math.max(radZ, 1e-4);
      const rowOff = gz * width;
      for (let gx = gx0; gx <= gx1; gx++) {
        const cx = originX + (gx + 0.5) * cellSize;
        const nx = (cx - wx) / Math.max(radX, 1e-4);
        const r2 = nx * nx + nz * nz;
        if (r2 > 1.25) continue;
        const kernel = r2 <= 0.25 ? 1.0 : Math.max(0.35, 1.0 - r2 * 0.52);
        floorBins[(rowOff + gx) * numBins + bin]! += w * kernel;
      }
    }
  }

  const floorY = new Float32Array(totalCells);
  floorY.fill(Number.NaN);
  const hasFloor = new Uint8Array(totalCells);

  for (let c = 0; c < totalCells; c++) {
    const base = c * numBins;
    for (let b = 0; b < numBins; b++) {
      // Combine adjacent 5 cm bin pair so floors sitting on a bin boundary don't halve support
      const pairSum =
        floorBins[base + b]! + (b + 1 < numBins ? floorBins[base + b + 1]! * 0.65 : 0);
      if (pairSum >= floorMinSupport) {
        const w0 = floorBins[base + b]!;
        const w1 = b + 1 < numBins ? floorBins[base + b + 1]! : 0;
        const weightedBin = w0 + w1 > 0 ? (b * w0 + (b + 1) * w1) / (w0 + w1) : b;
        floorY[c] = floorBandMinY + (weightedBin + 0.5) * binSizeY;
        hasFloor[c] = 1;
        break;
      }
    }
  }

  // 2 passes of 3x3 5-of-8 neighbor median pinhole closing
  for (let pass = 0; pass < 2; pass++) {
    const nextFloor = new Float32Array(floorY);
    const nextHas = new Uint8Array(hasFloor);
    const neigh: number[] = [];
    for (let gz = 1; gz < height - 1; gz++) {
      for (let gx = 1; gx < width - 1; gx++) {
        const idx = gz * width + gx;
        if (hasFloor[idx]) continue;
        neigh.length = 0;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dz === 0) continue;
            const ni = (gz + dz) * width + (gx + dx);
            if (hasFloor[ni]) neigh.push(floorY[ni]!);
          }
        }
        if (neigh.length >= 5) {
          nextHas[idx] = 1;
          nextFloor[idx] = medianOf(neigh);
        }
      }
    }
    floorY.set(nextFloor);
    hasFloor.set(nextHas);
  }

  // Step 3B: Front-hemisphere oriented frustum-fan floor bridge (bridges uncaptured camera-0 gap BEFORE obstacle voxelization)
  const isFrontHemisphere = captureEnv?.mode === 'front-hemisphere';
  let fanCamX = 0;
  let fanCamZ = 0;
  let fanFwdX = 0;
  let fanFwdZ = -1;
  let fanRightX = 1;
  let fanRightZ = 0;
  let fanTanHalf = Math.tan((DEFAULT_FRONT_HEMISPHERE_YAW_DEG * Math.PI) / 180);
  let fanPadFloorY = 0;

  if (isFrontHemisphere && captureEnv) {
    const cam0 = captureEnv.camera0Pose;
    fanCamX = cam0.position[0];
    const fanCamY = cam0.position[1];
    fanCamZ = cam0.position[2];
    const yawRad = (cam0.yawDeg * Math.PI) / 180;
    fanFwdX = -Math.sin(yawRad);
    fanFwdZ = -Math.cos(yawRad);
    fanRightX = Math.cos(yawRad);
    fanRightZ = -Math.sin(yawRad);
    const halfDeg = clamp(
      captureEnv.maxYawDeviationDeg ?? DEFAULT_FRONT_HEMISPHERE_YAW_DEG,
      10,
      85,
    );
    fanTanHalf = Math.tan((halfDeg * Math.PI) / 180);

    // 15th-percentile floorY inside forward cone [1.0 m, 6.5 m], clamped to [cam0Y - 2.3, cam0Y - 1.1]
    const coneFloorSamples: number[] = [];
    let firstDetectedFloorFwd = Infinity;
    let maxDetectedFloorFwd = 0;

    for (let gz = 0; gz < height; gz++) {
      const cz = originZ + (gz + 0.5) * cellSize;
      const dz = cz - fanCamZ;
      const rowOff = gz * width;
      for (let gx = 0; gx < width; gx++) {
        const idx = rowOff + gx;
        if (!hasFloor[idx] || !Number.isFinite(floorY[idx])) continue;
        const cx = originX + (gx + 0.5) * cellSize;
        const dx = cx - fanCamX;
        const fwd = dx * fanFwdX + dz * fanFwdZ;
        const lat = dx * fanRightX + dz * fanRightZ;
        const latLimit = Math.max(0.6, Math.max(0, fwd) * fanTanHalf);
        if (fwd >= 0.55 && Math.abs(lat) <= latLimit) {
          if (fwd < firstDetectedFloorFwd) firstDetectedFloorFwd = fwd;
          if (fwd > maxDetectedFloorFwd) maxDetectedFloorFwd = fwd;
        }
        if (fwd >= 1.0 && fwd <= 6.5 && Math.abs(lat) <= latLimit) {
          coneFloorSamples.push(floorY[idx]!);
        }
      }
    }

    let rawPadY = fanCamY - 1.65;
    if (coneFloorSamples.length > 0) {
      coneFloorSamples.sort((a, b) => a - b);
      const p15Idx = Math.min(
        coneFloorSamples.length - 1,
        Math.max(0, Math.floor(0.15 * (coneFloorSamples.length - 1))),
      );
      rawPadY = coneFloorSamples[p15Idx]!;
    }
    fanPadFloorY = clamp(rawPadY, fanCamY - 2.3, fanCamY - 1.1);

    let arcMaxFwd = 0;
    if (captureEnv.arcBoundsRub) {
      const arc = captureEnv.arcBoundsRub;
      for (const ax of [arc.min[0], arc.max[0]]) {
        for (const az of [arc.min[2], arc.max[2]]) {
          const f = (ax - fanCamX) * fanFwdX + (az - fanCamZ) * fanFwdZ;
          if (f > arcMaxFwd) arcMaxFwd = f;
        }
      }
    }

    const bridgeMaxFwd = Number.isFinite(firstDetectedFloorFwd)
      ? Math.min(
          Math.max(maxDetectedFloorFwd, firstDetectedFloorFwd + 0.5),
          Math.max(firstDetectedFloorFwd + 0.45, Math.min(8.0, arcMaxFwd + 0.5), 1.5),
        )
      : Math.max(2.5, Math.min(6.0, Math.max(cam0.moveRadiusMeters, arcMaxFwd + 0.5)));

    for (let gz = 0; gz < height; gz++) {
      const cz = originZ + (gz + 0.5) * cellSize;
      const dz = cz - fanCamZ;
      const rowOff = gz * width;
      for (let gx = 0; gx < width; gx++) {
        const cx = originX + (gx + 0.5) * cellSize;
        const dx = cx - fanCamX;
        const idx = rowOff + gx;
        const dist = Math.hypot(dx, dz);
        if (dist <= CAMERA0_CLEARANCE_RADIUS_METERS) {
          hasFloor[idx] = 1;
          floorY[idx] = fanPadFloorY;
          continue;
        }
        const fwd = dx * fanFwdX + dz * fanFwdZ;
        const lat = dx * fanRightX + dz * fanRightZ;
        const latLimit = CAMERA0_CLEARANCE_RADIUS_METERS + Math.max(0, fwd) * fanTanHalf;
        if (
          !hasFloor[idx] &&
          fwd >= -FRONT_FAN_BACK_MARGIN_METERS &&
          fwd <= bridgeMaxFwd &&
          Math.abs(lat) <= latLimit
        ) {
          hasFloor[idx] = 1;
          floorY[idx] = fanPadFloorY;
        }
      }
    }
  }

  // Step 4: Ceiling-immune headroom obstacle mass strictly in [floorY + 0.30, floorY + 1.75]
  const obstacleMass = new Float32Array(totalCells);
  for (let i = 0; i < survCount; i++) {
    const wx = survX[i]!;
    const wy = survY[i]!;
    const wz = survZ[i]!;
    const radX = clamp(survRx[i]!, cellSize * 0.45, MAX_OBSTACLE_FOOTPRINT);
    const radZ = clamp(survRz[i]!, cellSize * 0.45, MAX_OBSTACLE_FOOTPRINT);
    const gx0 = Math.max(0, Math.floor((wx - radX - originX) / cellSize));
    const gx1 = Math.min(width - 1, Math.floor((wx + radX - originX) / cellSize));
    const gz0 = Math.max(0, Math.floor((wz - radZ - originZ) / cellSize));
    const gz1 = Math.min(height - 1, Math.floor((wz + radZ - originZ) / cellSize));
    const w = survW[i]!;

    for (let gz = gz0; gz <= gz1; gz++) {
      const rowOff = gz * width;
      for (let gx = gx0; gx <= gx1; gx++) {
        const idx = rowOff + gx;
        if (!hasFloor[idx]) continue;
        const fy = floorY[idx]!;
        if (wy >= fy + headroomMin && wy <= fy + headroomMax) {
          obstacleMass[idx]! += w;
        }
      }
    }
  }

  const walkable = new Uint8Array(totalCells);
  for (let c = 0; c < totalCells; c++) {
    if (hasFloor[c] && obstacleMass[c]! < obstacleThreshold) {
      walkable[c] = 1;
    }
  }

  // Step 4B: Front-hemisphere 0.55 m lens-floater clearance disc & oriented frustum-fan containment mask
  if (isFrontHemisphere) {
    for (let gz = 0; gz < height; gz++) {
      const cz = originZ + (gz + 0.5) * cellSize;
      const dz = cz - fanCamZ;
      const rowOff = gz * width;
      for (let gx = 0; gx < width; gx++) {
        const cx = originX + (gx + 0.5) * cellSize;
        const dx = cx - fanCamX;
        const idx = rowOff + gx;
        if (Math.hypot(dx, dz) <= CAMERA0_CLEARANCE_RADIUS_METERS) {
          // Clear near-lens floaters right at camera-0 while keeping detected obstacles outside 0.55 m blocked
          walkable[idx] = 1;
          hasFloor[idx] = 1;
          floorY[idx] = fanPadFloorY;
          continue;
        }
        const fwd = dx * fanFwdX + dz * fanFwdZ;
        const lat = dx * fanRightX + dz * fanRightZ;
        const latLimit = CAMERA0_CLEARANCE_RADIUS_METERS + Math.max(0, fwd) * fanTanHalf;
        if (fwd < -FRONT_FAN_BACK_MARGIN_METERS || Math.abs(lat) > latLimit) {
          walkable[idx] = 0;
        }
      }
    }
  }

  const nearbyMedianFloorY = (wx: number, wz: number, radiusMeters: number, fallback: number): number => {
    const rCells = Math.ceil(radiusMeters / cellSize);
    const cgx = Math.floor((wx - originX) / cellSize);
    const cgz = Math.floor((wz - originZ) / cellSize);
    const samples: number[] = [];
    for (let dz = -rCells; dz <= rCells; dz++) {
      const gz = cgz + dz;
      if (gz < 0 || gz >= height) continue;
      for (let dx = -rCells; dx <= rCells; dx++) {
        const gx = cgx + dx;
        if (gx < 0 || gx >= width) continue;
        const idx = gz * width + gx;
        if (walkable[idx] && Number.isFinite(floorY[idx])) {
          samples.push(floorY[idx]!);
        }
      }
    }
    return samples.length > 0 ? medianOf(samples) : fallback;
  };

  // Step 5A: Automatic 0.90 m portal threshold pads beneath authored 3D doorway portals
  for (const portal of Object.values(opts.portalAnchors ?? {})) {
    const px = portal.position[0];
    const py = portal.position[1];
    const pz = portal.position[2];
    const padFloorY = nearbyMedianFloorY(px, pz, 1.5, py - 1.65);
    const rCells = Math.ceil(portalPadRadius / cellSize);
    const cgx = Math.floor((px - originX) / cellSize);
    const cgz = Math.floor((pz - originZ) / cellSize);
    for (let dz = -rCells; dz <= rCells; dz++) {
      const gz = cgz + dz;
      if (gz < 0 || gz >= height) continue;
      const cz = originZ + (gz + 0.5) * cellSize;
      for (let dx = -rCells; dx <= rCells; dx++) {
        const gx = cgx + dx;
        if (gx < 0 || gx >= width) continue;
        const cx = originX + (gx + 0.5) * cellSize;
        if (Math.hypot(cx - px, cz - pz) <= portalPadRadius) {
          const idx = gz * width + gx;
          walkable[idx] = 1;
          hasFloor[idx] = 1;
          floorY[idx] = padFloorY;
        }
      }
    }
  }

  // Step 5B: Studio 2D Blocker Box / Walk Bridge overrides
  for (const ov of opts.walkOverrides ?? []) {
    const gx0 = Math.max(0, Math.floor((ov.minX - originX) / cellSize));
    const gx1 = Math.min(width - 1, Math.floor((ov.maxX - originX) / cellSize));
    const gz0 = Math.max(0, Math.floor((ov.minZ - originZ) / cellSize));
    const gz1 = Math.min(height - 1, Math.floor((ov.maxZ - originZ) / cellSize));
    const bridgeY =
      ov.kind === 'bridge'
        ? (ov.floorY ??
          nearbyMedianFloorY((ov.minX + ov.maxX) * 0.5, (ov.minZ + ov.maxZ) * 0.5, 1.5, 0))
        : 0;
    for (let gz = gz0; gz <= gz1; gz++) {
      const row = gz * width;
      for (let gx = gx0; gx <= gx1; gx++) {
        const idx = row + gx;
        if (ov.kind === 'blocker') {
          walkable[idx] = 0;
        } else {
          walkable[idx] = 1;
          hasFloor[idx] = 1;
          floorY[idx] = bridgeY;
        }
      }
    }
  }

  // Step 6: Trapped-spawn spiral recovery (up to 1.5 m) + <= 0.30 m 4-connected step-BFS
  const runStepBfs = (startGx: number, startGz: number): Uint8Array => {
    const visited = new Uint8Array(totalCells);
    if (startGx < 0 || startGz < 0 || startGx >= width || startGz >= height) return visited;
    const startIdx = startGz * width + startGx;
    if (!walkable[startIdx]) return visited;
    const queue = new Int32Array(totalCells);
    let head = 0;
    let tail = 0;
    visited[startIdx] = 1;
    queue[tail++] = startIdx;

    while (head < tail) {
      const cur = queue[head++]!;
      const cx = cur % width;
      const cz = (cur - cx) / width;
      const cy = floorY[cur]!;

      const tryNeighbor = (nx: number, nz: number) => {
        if (nx < 0 || nz < 0 || nx >= width || nz >= height) return;
        const ni = nz * width + nx;
        if (visited[ni] || !walkable[ni]) return;
        if (Math.abs(floorY[ni]! - cy) > maxStep) return;
        visited[ni] = 1;
        queue[tail++] = ni;
      };

      tryNeighbor(cx + 1, cz);
      tryNeighbor(cx - 1, cz);
      tryNeighbor(cx, cz + 1);
      tryNeighbor(cx, cz - 1);
    }
    return visited;
  };

  const countBits = (arr: Uint8Array): number => {
    let c = 0;
    for (let i = 0; i < arr.length; i++) c += arr[i]!;
    return c;
  };

  const spawnGx = clamp(Math.floor((spawnPose.position[0] - originX) / cellSize), 0, width - 1);
  const spawnGz = clamp(Math.floor((spawnPose.position[2] - originZ) / cellSize), 0, height - 1);
  let reachable = runStepBfs(spawnGx, spawnGz);
  let reachableCount = countBits(reachable);
  let spawnSnappedFrom: [number, number, number] | undefined;
  let snappedSpawnPos: [number, number, number] | undefined;

  if (reachableCount < MIN_COMPONENT_CELLS) {
    const maxRing = Math.ceil(SPAWN_SPIRAL_MAX_METERS / cellSize);
    let bestSeed: { gx: number; gz: number; dist: number; mask: Uint8Array; count: number } | null =
      null;
    const seenCandidates = new Uint8Array(totalCells);

    for (let ring = 1; ring <= maxRing; ring++) {
      for (let dz = -ring; dz <= ring; dz++) {
        for (let dx = -ring; dx <= ring; dx++) {
          if (Math.abs(dx) !== ring && Math.abs(dz) !== ring) continue;
          const distMeters = Math.hypot(dx, dz) * cellSize;
          if (distMeters > SPAWN_SPIRAL_MAX_METERS) continue;
          const gx = spawnGx + dx;
          const gz = spawnGz + dz;
          if (gx < 0 || gz < 0 || gx >= width || gz >= height) continue;
          const idx = gz * width + gx;
          if (!walkable[idx] || seenCandidates[idx]) continue;

          const candMask = runStepBfs(gx, gz);
          const candCount = countBits(candMask);
          for (let k = 0; k < totalCells; k++) {
            if (candMask[k]) seenCandidates[k] = 1;
          }
          if (
            candCount > (bestSeed?.count ?? reachableCount) ||
            (bestSeed && candCount >= MIN_COMPONENT_CELLS && distMeters < bestSeed.dist)
          ) {
            bestSeed = { gx, gz, dist: distMeters, mask: candMask, count: candCount };
          }
          if (candCount >= MIN_COMPONENT_CELLS) break;
        }
        if (bestSeed && bestSeed.count >= MIN_COMPONENT_CELLS) break;
      }
      if (bestSeed && bestSeed.count >= MIN_COMPONENT_CELLS) break;
    }

    if (bestSeed && bestSeed.count > reachableCount) {
      reachable = bestSeed.mask;
      reachableCount = bestSeed.count;
      const snapX = Number((originX + (bestSeed.gx + 0.5) * cellSize).toFixed(3));
      const snapZ = Number((originZ + (bestSeed.gz + 0.5) * cellSize).toFixed(3));
      const snapFloorY = floorY[bestSeed.gz * width + bestSeed.gx]!;
      const snapY = Number((snapFloorY + 1.65).toFixed(3));
      spawnSnappedFrom = [
        spawnPose.position[0],
        spawnPose.position[1],
        spawnPose.position[2],
      ];
      snappedSpawnPos = [snapX, snapY, snapZ];
      warnings.push(
        `Spawn pose landed on blocked/isolated geometry; snapped WalkGrid seed ${bestSeed.dist.toFixed(2)} m to clear floor (${snapX.toFixed(2)}, ${snapFloorY.toFixed(2)}, ${snapZ.toFixed(2)}). Click "Snap Spawn to Clear Floor" to update spawnPose.`,
      );
    } else if (reachableCount === 0) {
      warnings.push(
        'No walkable floor cells detected near spawn; check SplatTransform leveling or add a Walk Bridge override.',
      );
    }
  }

  // Quantize reachable heights to Uint16 offsets above originY (0xFFFF = blocked)
  let minFloorY = Infinity;
  for (let c = 0; c < totalCells; c++) {
    if (reachable[c] && floorY[c]! < minFloorY) {
      minFloorY = floorY[c]!;
    }
  }
  const originY = Number.isFinite(minFloorY) ? Math.floor(minFloorY * 100) / 100 : 0;

  const cells = new Uint16Array(totalCells);
  cells.fill(WALK_CELL_BLOCKED);
  for (let c = 0; c < totalCells; c++) {
    if (!reachable[c]) continue;
    const q = Math.round((floorY[c]! - originY) / heightStep);
    cells[c] = clamp(q, 0, WALK_CELL_BLOCKED - 1);
  }

  const rleBase64 = encodeWalkGridRle(cells);
  const walkGrid: WalkGridData = {
    version: 1,
    cellSizeMeters: cellSize,
    width,
    height,
    originX: Number(originX.toFixed(4)),
    originY: Number(originY.toFixed(4)),
    originZ: Number(originZ.toFixed(4)),
    heightStepMeters: heightStep,
    rleBase64,
    sourceTransformHash: computeWalkGridTransformHash(normTransform, opts.cropBox, captureEnv),
    reachableCellCount: reachableCount,
    ...(spawnSnappedFrom ? { spawnSnappedFrom } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };

  return {
    walkGrid,
    decoded: decodeWalkGrid(walkGrid),
    survivingSplatCount: survCount,
    snappedSpawnPos,
  };
}
