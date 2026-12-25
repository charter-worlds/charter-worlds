// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/splat-math.ts
// Pure camera pose, spawn-radius clamping, non-destructive SplatTransform SO(3) matrices,
// rigid delta co-transform, and floater-resistant auto-center/floor math shared by WebGL2 and Node tests.

export type SplatBasisPreset = 'opengl-y-up' | 'opencv-y-down' | 'z-up';

export interface SplatTransform {
  preset: SplatBasisPreset;
  /** Intrinsic Euler leveling angles in degrees: [pitch (X), yaw (Y), roll (Z)], each clamped to [-180, 180]. */
  rotationDeg: [number, number, number];
  /** Uniform positive world scale factor clamped to [0.001, 1000]. */
  scale: number;
  /** World-space translation offset [x, y, z] in meters applied after basis/Euler rotation and scale. */
  offset: [number, number, number];
}

export const SPLAT_TRANSFORM_MIN_SCALE = 0.001;
export const SPLAT_TRANSFORM_MAX_SCALE = 1000;
export const DEFAULT_SPLAT_FOV_Y_DEG = 62;
export const DEFAULT_FRONT_HEMISPHERE_YAW_DEG = 55;
export const DEFAULT_PORTAL_TRIGGER_RADIUS = 0.75;
export const PORTAL_REARM_DEADBAND = 0.45;
export const PORTAL_MIN_REARM_RADIUS = 1.2;
export const PORTAL_ENTRY_MOVE_THRESHOLD = 0.15;

export const DEFAULT_SPLAT_TRANSFORM: Readonly<SplatTransform> = Object.freeze({
  preset: 'opengl-y-up',
  rotationDeg: [0, 0, 0] as [number, number, number],
  scale: 1,
  offset: [0, 0, 0] as [number, number, number],
});

export interface SplatCropBox {
  min: [number, number, number];
  max: [number, number, number];
}

export interface CaptureArcBounds {
  min: [number, number, number];
  max: [number, number, number];
}

export interface CaptureEnvelope {
  mode: '360-room' | 'front-hemisphere';
  camera0Pose: SplatSpawnPose;
  arcBoundsRub?: CaptureArcBounds;
  maxYawDeviationDeg?: number;
  lockYawToEnvelope?: boolean;
}

export interface SplatAtmosphere {
  /** Linear color exposure multiplier clamped to [0.25, 4.0] (default 1.0). */
  exposure: number;
  /** Linear RGB color tint multiplier, each channel clamped to [0, 2.0] (default [1, 1, 1]). */
  tint: [number, number, number];
  /** Exponential depth fog RGB color, each channel clamped to [0, 1.0] (default [0.06, 0.08, 0.12]). */
  fogColor: [number, number, number];
  /** Exponential depth fog density coefficient (1/meters) clamped to [0, 0.5] (default 0). */
  fogDensity: number;
}

export const DEFAULT_SPLAT_ATMOSPHERE: Readonly<SplatAtmosphere> = Object.freeze({
  exposure: 1.0,
  tint: [1, 1, 1] as [number, number, number],
  fogColor: [0.06, 0.08, 0.12] as [number, number, number],
  fogDensity: 0,
});

export interface SplatSpawnPose {
  position: [number, number, number];
  yawDeg: number;
  moveRadiusMeters: number;
}

import {
  DEFAULT_RETICLE_CONE_NDC,
  computeOverlayPinOpacity,
  pickReticleTarget,
  type ReticleCandidate,
} from './player-state.js';

export {
  DEFAULT_RETICLE_CONE_NDC,
  computeOverlayPinOpacity,
  pickReticleTarget,
  type ReticleCandidate,
};

export interface SplatCameraState {
  x: number;
  y: number;
  z: number;
  yawRad: number;
  pitchRad: number;
}

export interface SplatClampResult {
  x: number;
  y: number;
  z: number;
  distanceFromSpawn: number;
  clamped: boolean;
}

/** Pure spawn-radius clamp enforcing BakedSplatRef.spawnPose.moveRadiusMeters. */
export function clampPositionToSpawnRadius(
  spawn: SplatSpawnPose,
  x: number,
  y: number,
  z: number,
): SplatClampResult {
  const [sx, sy, sz] = spawn.position;
  const maxR = Math.max(0.25, spawn.moveRadiusMeters);
  const dx = x - sx;
  const dz = z - sz;
  const dist = Math.hypot(dx, dz);
  const clampedY = Math.max(sy - 0.6, Math.min(sy + 0.8, y));
  if (dist > maxR && dist > 1e-6) {
    const scale = maxR / dist;
    return {
      x: sx + dx * scale,
      y: clampedY,
      z: sz + dz * scale,
      distanceFromSpawn: maxR,
      clamped: true,
    };
  }
  return {
    x,
    y: clampedY,
    z,
    distanceFromSpawn: dist,
    clamped: false,
  };
}

export const DEFAULT_SPLAT_SPAWN_POSE: Readonly<SplatSpawnPose> = Object.freeze({
  position: [0, 1.65, 3.2] as [number, number, number],
  yawDeg: 0,
  moveRadiusMeters: 3.5,
});

export interface ResolvedSplatPose {
  pose: SplatSpawnPose;
  source: 'entryPose' | 'spawnPose' | 'default';
  fromRoomId?: string;
}

/** Resolves directional arrival pose (`entryPoses[fromRoomId]`) with fallback to `spawnPose` then default. */
export function resolveDirectionalSplatPose(
  splat: {
    spawnPose?: SplatSpawnPose;
    entryPoses?: Record<string, SplatSpawnPose>;
    captureEnvelope?: CaptureEnvelope;
  } | null | undefined,
  fromRoomId?: string,
): ResolvedSplatPose {
  if (fromRoomId && splat?.entryPoses && Object.hasOwn(splat.entryPoses, fromRoomId)) {
    const ep = splat.entryPoses[fromRoomId];
    if (ep) {
      return {
        pose: {
          position: [ep.position[0], ep.position[1], ep.position[2]],
          yawDeg: ep.yawDeg,
          moveRadiusMeters: ep.moveRadiusMeters,
        },
        source: 'entryPose',
        fromRoomId,
      };
    }
  }
  const sp = splat?.spawnPose ?? splat?.captureEnvelope?.camera0Pose;
  if (sp) {
    return {
      pose: {
        position: [sp.position[0], sp.position[1], sp.position[2]],
        yawDeg: sp.yawDeg,
        moveRadiusMeters: sp.moveRadiusMeters,
      },
      source: 'spawnPose',
    };
  }
  return {
    pose: {
      position: [
        DEFAULT_SPLAT_SPAWN_POSE.position[0],
        DEFAULT_SPLAT_SPAWN_POSE.position[1],
        DEFAULT_SPLAT_SPAWN_POSE.position[2],
      ],
      yawDeg: DEFAULT_SPLAT_SPAWN_POSE.yawDeg,
      moveRadiusMeters: DEFAULT_SPLAT_SPAWN_POSE.moveRadiusMeters,
    },
    source: 'default',
  };
}

/** Builds column-major OpenGL view matrix for right-handed Y-up camera (yaw=0 faces -Z). */
export function computeViewMatrix(cam: SplatCameraState, out: Float32Array): Float32Array {
  const cosY = Math.cos(cam.yawRad);
  const sinY = Math.sin(cam.yawRad);
  const cosP = Math.cos(cam.pitchRad);
  const sinP = Math.sin(cam.pitchRad);

  // Forward F (unit), Right R (unit), Up U = R x F
  const fx = -sinY * cosP;
  const fy = sinP;
  const fz = -cosY * cosP;

  const rx = cosY;
  const ry = 0;
  const rz = -sinY;

  const ux = -sinP * -sinY;
  const uy = cosP;
  const uz = -sinP * -cosY;

  // Back Z = -F
  const bx = -fx;
  const by = -fy;
  const bz = -fz;

  // Column-major 4x4: [R; U; B] * (p - camPos)
  out[0] = rx;
  out[1] = ux;
  out[2] = bx;
  out[3] = 0;

  out[4] = ry;
  out[5] = uy;
  out[6] = by;
  out[7] = 0;

  out[8] = rz;
  out[9] = uz;
  out[10] = bz;
  out[11] = 0;

  out[12] = -(rx * cam.x + ry * cam.y + rz * cam.z);
  out[13] = -(ux * cam.x + uy * cam.y + uz * cam.z);
  out[14] = -(bx * cam.x + by * cam.y + bz * cam.z);
  out[15] = 1;

  return out;
}

function clampFinite(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function normalizeAngleDeg(deg: number): number {
  const wrapped = ((deg % 360) + 540) % 360 - 180;
  return Object.is(wrapped, -0) ? 0 : wrapped;
}

/** Normalizes any optional/partial SplatTransform into a validated, finite transform (defaults to identity opengl-y-up). */
export function normalizeSplatTransform(
  input?: Partial<SplatTransform> | null,
): SplatTransform {
  const preset: SplatBasisPreset =
    input?.preset === 'opencv-y-down' || input?.preset === 'z-up'
      ? input.preset
      : 'opengl-y-up';
  const r = input?.rotationDeg;
  const o = input?.offset;
  return {
    preset,
    rotationDeg: [
      clampFinite(r?.[0] ?? 0, -180, 180, 0),
      clampFinite(r?.[1] ?? 0, -180, 180, 0),
      clampFinite(r?.[2] ?? 0, -180, 180, 0),
    ],
    scale: clampFinite(input?.scale ?? 1, SPLAT_TRANSFORM_MIN_SCALE, SPLAT_TRANSFORM_MAX_SCALE, 1),
    offset: [
      finiteOr(o?.[0] ?? 0, 0),
      finiteOr(o?.[1] ?? 0, 0),
      finiteOr(o?.[2] ?? 0, 0),
    ],
  };
}

/** Normalizes any optional/partial SplatAtmosphere into clamped finite shader parameters. */
export function normalizeSplatAtmosphere(
  input?: Partial<SplatAtmosphere> | null,
): SplatAtmosphere {
  const t = input?.tint;
  const f = input?.fogColor;
  return {
    exposure: clampFinite(input?.exposure ?? 1.0, 0.25, 4.0, 1.0),
    tint: [
      clampFinite(t?.[0] ?? 1, 0, 2, 1),
      clampFinite(t?.[1] ?? 1, 0, 2, 1),
      clampFinite(t?.[2] ?? 1, 0, 2, 1),
    ],
    fogColor: [
      clampFinite(f?.[0] ?? 0.06, 0, 1, 0.06),
      clampFinite(f?.[1] ?? 0.08, 0, 1, 0.08),
      clampFinite(f?.[2] ?? 0.12, 0, 1, 0.12),
    ],
    fogDensity: clampFinite(input?.fogDensity ?? 0, 0, 0.5, 0),
  };
}

/** Validates and normalizes an optional world-space AABB crop box (returns null if invalid or absent). */
export function normalizeSplatCropBox(
  input?: {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
  } | null,
): SplatCropBox | null {
  if (!input) return null;
  const minX = input.min[0];
  const minY = input.min[1];
  const minZ = input.min[2];
  const maxX = input.max[0];
  const maxY = input.max[1];
  const maxZ = input.max[2];
  if (
    !Number.isFinite(minX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(minZ) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(maxY) ||
    !Number.isFinite(maxZ) ||
    maxX <= minX ||
    maxY <= minY ||
    maxZ <= minZ
  ) {
    return null;
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
  };
}

/** Column-major 3x3 matrix multiplication: out = a * b. */
export function mulMat3(
  a: Float32Array,
  b: Float32Array,
  out: Float32Array = new Float32Array(9),
): Float32Array {
  const a00 = a[0]!, a10 = a[1]!, a20 = a[2]!;
  const a01 = a[3]!, a11 = a[4]!, a21 = a[5]!;
  const a02 = a[6]!, a12 = a[7]!, a22 = a[8]!;

  const b00 = b[0]!, b10 = b[1]!, b20 = b[2]!;
  const b01 = b[3]!, b11 = b[4]!, b21 = b[5]!;
  const b02 = b[6]!, b12 = b[7]!, b22 = b[8]!;

  out[0] = a00 * b00 + a01 * b10 + a02 * b20;
  out[1] = a10 * b00 + a11 * b10 + a12 * b20;
  out[2] = a20 * b00 + a21 * b10 + a22 * b20;

  out[3] = a00 * b01 + a01 * b11 + a02 * b21;
  out[4] = a10 * b01 + a11 * b11 + a12 * b21;
  out[5] = a20 * b01 + a21 * b11 + a22 * b21;

  out[6] = a00 * b02 + a01 * b12 + a02 * b22;
  out[7] = a10 * b02 + a11 * b12 + a12 * b22;
  out[8] = a20 * b02 + a21 * b12 + a22 * b22;
  return out;
}

/** Column-major 4x4 matrix multiplication: out = a * b. */
export function mulMat4(
  a: Float32Array,
  b: Float32Array,
  out: Float32Array = new Float32Array(16),
): Float32Array {
  const res = out === a || out === b ? new Float32Array(16) : out;
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4]!;
    const b1 = b[col * 4 + 1]!;
    const b2 = b[col * 4 + 2]!;
    const b3 = b[col * 4 + 3]!;
    res[col * 4] = a[0]! * b0 + a[4]! * b1 + a[8]! * b2 + a[12]! * b3;
    res[col * 4 + 1] = a[1]! * b0 + a[5]! * b1 + a[9]! * b2 + a[13]! * b3;
    res[col * 4 + 2] = a[2]! * b0 + a[6]! * b1 + a[10]! * b2 + a[14]! * b3;
    res[col * 4 + 3] = a[3]! * b0 + a[7]! * b1 + a[11]! * b2 + a[15]! * b3;
  }
  if (res !== out) {
    out.set(res);
  }
  return out;
}

/** Extracts the upper-left column-major 3x3 submatrix from a column-major 4x4 matrix. */
export function extractMat3FromMat4(
  m4: Float32Array,
  out: Float32Array = new Float32Array(9),
): Float32Array {
  out[0] = m4[0]!;
  out[1] = m4[1]!;
  out[2] = m4[2]!;
  out[3] = m4[4]!;
  out[4] = m4[5]!;
  out[5] = m4[6]!;
  out[6] = m4[8]!;
  out[7] = m4[9]!;
  out[8] = m4[10]!;
  return out;
}

/** Computes determinant of a column-major 3x3 matrix. */
export function determinantMat3(m: Float32Array): number {
  const a = m[0]!, d = m[1]!, g = m[2]!;
  const b = m[3]!, e = m[4]!, h = m[5]!;
  const c = m[6]!, f = m[7]!, i = m[8]!;
  return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
}

/**
 * Returns the column-major SO(3) basis rotation matrix (det === +1, zero reflection)
 * mapping raw scan coordinates into Charter Worlds OpenGL right-handed Y-up space:
 * - 'opengl-y-up': Identity I_3 (SPZ / Scaniverse / World Labs / Three.js)
 * - 'opencv-y-down': R_x(180°) = diag(1, -1, -1) (COLMAP / PostShot / Brush / Polycam PLY)
 * - 'z-up': R_x(-90°): (x, y, z) -> (x, z, -y) (Blender / Nerfstudio / CloudCompare)
 */
export function getBasisRotationMatrix3(
  preset: SplatBasisPreset,
  out: Float32Array = new Float32Array(9),
): Float32Array {
  out.fill(0);
  if (preset === 'opencv-y-down') {
    out[0] = 1;
    out[4] = -1;
    out[8] = -1;
  } else if (preset === 'z-up') {
    out[0] = 1;
    out[5] = -1;
    out[7] = 1;
  } else {
    out[0] = 1;
    out[4] = 1;
    out[8] = 1;
  }
  return out;
}

/**
 * Composes the orthonormal SO(3) model rotation matrix R_model = R_y(yaw) * R_x(pitch) * R_z(roll) * R_basis.
 * Guaranteed det(R_model) === +1 across all presets and arbitrary Euler angles.
 */
export function composeSplatRotationMatrix3(
  transform?: Partial<SplatTransform> | null,
  out: Float32Array = new Float32Array(9),
): Float32Array {
  const t = normalizeSplatTransform(transform);
  const basis = getBasisRotationMatrix3(t.preset);

  const rx = (t.rotationDeg[0] * Math.PI) / 180;
  const ry = (t.rotationDeg[1] * Math.PI) / 180;
  const rz = (t.rotationDeg[2] * Math.PI) / 180;

  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  // Column-major elementary rotations
  const mRx = new Float32Array([1, 0, 0, 0, cx, sx, 0, -sx, cx]);
  const mRy = new Float32Array([cy, 0, -sy, 0, 1, 0, sy, 0, cy]);
  const mRz = new Float32Array([cz, sz, 0, -sz, cz, 0, 0, 0, 1]);

  const mRxRz = mulMat3(mRx, mRz);
  const mEuler = mulMat3(mRy, mRxRz);
  return mulMat3(mEuler, basis, out);
}

/**
 * Composes column-major 4x4 similarity model matrix M_model = T(offset) * R_model * S(scale)
 * mapping raw splat coordinates p -> s * (R_model * p) + offset.
 */
export function composeSplatModelMatrix(
  transform?: Partial<SplatTransform> | null,
  out: Float32Array = new Float32Array(16),
): Float32Array {
  const t = normalizeSplatTransform(transform);
  const r = composeSplatRotationMatrix3(t);
  const s = t.scale;

  out[0] = r[0]! * s;
  out[1] = r[1]! * s;
  out[2] = r[2]! * s;
  out[3] = 0;

  out[4] = r[3]! * s;
  out[5] = r[4]! * s;
  out[6] = r[5]! * s;
  out[7] = 0;

  out[8] = r[6]! * s;
  out[9] = r[7]! * s;
  out[10] = r[8]! * s;
  out[11] = 0;

  out[12] = t.offset[0];
  out[13] = t.offset[1];
  out[14] = t.offset[2];
  out[15] = 1;
  return out;
}

/**
 * Exact analytic inverse of M_model = T(offset) * R_model * S(scale):
 * M_model^-1 = S(1/scale) * R_model^T * T(-offset).
 */
export function invertSplatModelMatrix(
  transform?: Partial<SplatTransform> | null,
  out: Float32Array = new Float32Array(16),
): Float32Array {
  const t = normalizeSplatTransform(transform);
  const r = composeSplatRotationMatrix3(t);
  const invS = 1 / t.scale;
  const ox = t.offset[0];
  const oy = t.offset[1];
  const oz = t.offset[2];

  // (1/s) * R^T in column-major
  out[0] = r[0]! * invS;
  out[1] = r[3]! * invS;
  out[2] = r[6]! * invS;
  out[3] = 0;

  out[4] = r[1]! * invS;
  out[5] = r[4]! * invS;
  out[6] = r[7]! * invS;
  out[7] = 0;

  out[8] = r[2]! * invS;
  out[9] = r[5]! * invS;
  out[10] = r[8]! * invS;
  out[11] = 0;

  // -((1/s) * R^T * offset)
  out[12] = -(r[0]! * ox + r[1]! * oy + r[2]! * oz) * invS;
  out[13] = -(r[3]! * ox + r[4]! * oy + r[5]! * oz) * invS;
  out[14] = -(r[6]! * ox + r[7]! * oy + r[8]! * oz) * invS;
  out[15] = 1;
  return out;
}

/** Transforms a 3D point by a column-major 4x4 affine matrix. */
export function transformPointMat4(
  m: Float32Array,
  p: readonly [number, number, number],
): [number, number, number] {
  const x = p[0], y = p[1], z = p[2];
  return [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
  ];
}

function transformVec3Mat3(
  m: Float32Array,
  v: readonly [number, number, number],
): [number, number, number] {
  const x = v[0], y = v[1], z = v[2];
  return [
    m[0]! * x + m[3]! * y + m[6]! * z,
    m[1]! * x + m[4]! * y + m[7]! * z,
    m[2]! * x + m[5]! * y + m[8]! * z,
  ];
}

function transposeMat3(m: Float32Array): Float32Array {
  return new Float32Array([
    m[0]!, m[3]!, m[6]!,
    m[1]!, m[4]!, m[7]!,
    m[2]!, m[5]!, m[8]!,
  ]);
}

function roundTo(val: number, decimals: number): number {
  const f = Math.pow(10, decimals);
  const rounded = Math.round(val * f) / f;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Applies rigid similarity delta ΔM = M_new * M_old^-1 to a 3D world-space point. */
export function coTransformPoint(
  point: readonly [number, number, number],
  oldTransform?: Partial<SplatTransform> | null,
  newTransform?: Partial<SplatTransform> | null,
): [number, number, number] {
  const deltaM = mulMat4(
    composeSplatModelMatrix(newTransform),
    invertSplatModelMatrix(oldTransform),
  );
  const [nx, ny, nz] = transformPointMat4(deltaM, point);
  return [roundTo(nx, 4), roundTo(ny, 4), roundTo(nz, 4)];
}

/**
 * Applies rigid similarity delta ΔM = M_new * M_old^-1 to a SplatSpawnPose.
 * Extracts updated yawDeg by transforming the horizontal forward vector (-sin(yaw), 0, -cos(yaw))
 * through ΔR = R_new * R_old^T and taking atan2(-f'.x, -f'.z), preserving exact facing even across
 * 180° X-flips (opengl-y-up <-> opencv-y-down), and rescales moveRadiusMeters cleanly inside [0.5, 15].
 */
export function coTransformPose(
  pose: SplatSpawnPose,
  oldTransform?: Partial<SplatTransform> | null,
  newTransform?: Partial<SplatTransform> | null,
): SplatSpawnPose {
  const oldT = normalizeSplatTransform(oldTransform);
  const newT = normalizeSplatTransform(newTransform);
  const deltaM = mulMat4(composeSplatModelMatrix(newT), invertSplatModelMatrix(oldT));
  const deltaR = mulMat3(
    composeSplatRotationMatrix3(newT),
    transposeMat3(composeSplatRotationMatrix3(oldT)),
  );

  const [nx, ny, nz] = transformPointMat4(deltaM, pose.position);

  const yawRad = (pose.yawDeg * Math.PI) / 180;
  const fwd: [number, number, number] = [-Math.sin(yawRad), 0, -Math.cos(yawRad)];
  const rotatedFwd = transformVec3Mat3(deltaR, fwd);
  let nextYawRad: number;
  if (Math.hypot(rotatedFwd[0], rotatedFwd[2]) >= 1e-5) {
    nextYawRad = Math.atan2(-rotatedFwd[0], -rotatedFwd[2]);
  } else {
    // Degenerate 90° pitch tilted forward straight onto +/-Y: recover yaw from rotated horizontal right vector
    const right: [number, number, number] = [Math.cos(yawRad), 0, -Math.sin(yawRad)];
    const rotatedRight = transformVec3Mat3(deltaR, right);
    nextYawRad = Math.atan2(-rotatedRight[2], rotatedRight[0]);
  }

  const scaleRatio = newT.scale / oldT.scale;
  const nextRadius = clampFinite(pose.moveRadiusMeters * scaleRatio, 0.5, 15, pose.moveRadiusMeters);

  return {
    position: [roundTo(nx, 3), roundTo(ny, 3), roundTo(nz, 3)],
    yawDeg: roundTo(normalizeAngleDeg((nextYawRad * 180) / Math.PI), 1),
    moveRadiusMeters: roundTo(nextRadius, 2),
  };
}

export interface PortalLikeAnchor {
  position: [number, number, number];
  triggerRadiusMeters?: number;
}

export interface HotspotLikeAnchor {
  position: [number, number, number];
}

export interface OccupantLikeAnchor {
  position: [number, number, number];
  facingYawDeg?: number;
  collisionRadiusMeters?: number;
  interactRadiusMeters?: number;
}

/**
 * Converts a Charter Worlds RUB unit forward direction vector (where yaw=0 faces -Z, +yaw turns left toward -X)
 * into `{ yawDeg, pitchDeg }`. Exact inverse of `forwardFromYawPitch`.
 */
export function yawPitchFromForward(
  fwd: readonly [number, number, number],
): { yawDeg: number; pitchDeg: number } {
  const len = Math.hypot(fwd[0], fwd[1], fwd[2]);
  if (!Number.isFinite(len) || len < 1e-8) {
    return { yawDeg: 0, pitchDeg: 0 };
  }
  const fx = fwd[0] / len;
  const fy = Math.max(-1, Math.min(1, fwd[1] / len));
  const fz = fwd[2] / len;
  const pitchRad = Math.asin(fy);
  const horiz = Math.hypot(fx, fz);
  const yawRad = horiz >= 1e-6 ? Math.atan2(-fx, -fz) : 0;
  return {
    yawDeg: roundTo(normalizeAngleDeg((yawRad * 180) / Math.PI), 2),
    pitchDeg: roundTo((pitchRad * 180) / Math.PI, 2),
  };
}

/**
 * Converts `{ yawDeg, pitchDeg }` back into a unit RUB forward direction vector.
 * Exact round-trip with `yawPitchFromForward`.
 */
export function forwardFromYawPitch(yawDeg: number, pitchDeg = 0): [number, number, number] {
  const yawRad = (yawDeg * Math.PI) / 180;
  const pitchRad = (pitchDeg * Math.PI) / 180;
  const cosP = Math.cos(pitchRad);
  return [-Math.sin(yawRad) * cosP, Math.sin(pitchRad), -Math.cos(yawRad) * cosP];
}

/** Derives natural camera-0 walk radius from capture arc bounds half-extent, clamped strictly to [1.2, 6.0] m. */
export function deriveMoveRadiusFromArcBounds(
  arcBounds?: CaptureArcBounds | null,
  fallback = 2.0,
): number {
  if (!arcBounds) {
    return roundTo(clampFinite(fallback, 1.2, 6.0, 2.0), 2);
  }
  const halfX = 0.5 * Math.abs(arcBounds.max[0] - arcBounds.min[0]);
  const halfZ = 0.5 * Math.abs(arcBounds.max[2] - arcBounds.min[2]);
  const half = Math.max(halfX, halfZ);
  return roundTo(clampFinite(half, 1.2, 6.0, fallback), 2);
}

/** Soft-clamps `yawRad` within `±maxDevRad` around `centerYawRad` on the shortest circular arc. */
export function clampRelativeYawRad(
  yawRad: number,
  centerYawRad: number,
  maxDevRad: number,
): number {
  const limit = Math.max(0.05, Math.min(Math.PI, maxDevRad));
  let diff = yawRad - centerYawRad;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  if (diff > limit) return centerYawRad + limit;
  if (diff < -limit) return centerYawRad - limit;
  return yawRad;
}

/** Applies rigid similarity delta ΔM = M_new * M_old^-1 to all 8 AABB corners and returns the enclosing AABB. */
export function coTransformBoundsAabb(
  bounds: CaptureArcBounds,
  oldTransform?: Partial<SplatTransform> | null,
  newTransform?: Partial<SplatTransform> | null,
): CaptureArcBounds {
  const deltaM = mulMat4(
    composeSplatModelMatrix(newTransform),
    invertSplatModelMatrix(oldTransform),
  );
  const xs = [bounds.min[0], bounds.max[0]];
  const ys = [bounds.min[1], bounds.max[1]];
  const zs = [bounds.min[2], bounds.max[2]];
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const x of xs) {
    for (const y of ys) {
      for (const z of zs) {
        const [nx, ny, nz] = transformPointMat4(deltaM, [x, y, z]);
        if (nx < minX) minX = nx;
        if (ny < minY) minY = ny;
        if (nz < minZ) minZ = nz;
        if (nx > maxX) maxX = nx;
        if (ny > maxY) maxY = ny;
        if (nz > maxZ) maxZ = nz;
      }
    }
  }
  return {
    min: [roundTo(minX, 4), roundTo(minY, 4), roundTo(minZ, 4)],
    max: [roundTo(maxX, 4), roundTo(maxY, 4), roundTo(maxZ, 4)],
  };
}

/**
 * Co-transforms optional spawnPose, entryPoses, 3D portalAnchors, 3D hotspotAnchors,
 * 3D occupantAnchors (position + facingYawDeg), and captureEnvelope together by
 * ΔM = M_new * M_old^-1 so re-leveling or rescaling a room keeps authored doorways,
 * hotspots, characters, capture camera-0, and arrival poses rigidly locked to geometry.
 */
export function coTransformPoseAndPortals<
  TPortal extends PortalLikeAnchor,
  THotspot extends HotspotLikeAnchor = HotspotLikeAnchor,
  TOccupant extends OccupantLikeAnchor = OccupantLikeAnchor,
>(
  input: {
    spawnPose?: SplatSpawnPose;
    entryPoses?: Record<string, SplatSpawnPose>;
    portalAnchors?: Record<string, TPortal>;
    hotspotAnchors?: Record<string, THotspot>;
    occupantAnchors?: Record<string, TOccupant>;
    captureEnvelope?: CaptureEnvelope;
  },
  oldTransform?: Partial<SplatTransform> | null,
  newTransform?: Partial<SplatTransform> | null,
): {
  spawnPose?: SplatSpawnPose;
  entryPoses?: Record<string, SplatSpawnPose>;
  portalAnchors?: Record<string, TPortal>;
  hotspotAnchors?: Record<string, THotspot>;
  occupantAnchors?: Record<string, TOccupant>;
  captureEnvelope?: CaptureEnvelope;
} {
  const oldT = normalizeSplatTransform(oldTransform);
  const newT = normalizeSplatTransform(newTransform);
  const scaleRatio = newT.scale / oldT.scale;
  const deltaR = mulMat3(
    composeSplatRotationMatrix3(newT),
    transposeMat3(composeSplatRotationMatrix3(oldT)),
  );

  const spawnPose = input.spawnPose
    ? coTransformPose(input.spawnPose, oldT, newT)
    : undefined;

  let entryPoses: Record<string, SplatSpawnPose> | undefined;
  if (input.entryPoses) {
    entryPoses = {};
    for (const [k, v] of Object.entries(input.entryPoses)) {
      entryPoses[k] = coTransformPose(v, oldT, newT);
    }
  }

  let portalAnchors: Record<string, TPortal> | undefined;
  if (input.portalAnchors) {
    portalAnchors = {};
    for (const [k, v] of Object.entries(input.portalAnchors)) {
      const nextPos = coTransformPoint(v.position, oldT, newT);
      const nextTrig =
        v.triggerRadiusMeters !== undefined
          ? roundTo(clampFinite(v.triggerRadiusMeters * scaleRatio, 0.25, 3.0, v.triggerRadiusMeters), 2)
          : undefined;
      portalAnchors[k] = {
        ...v,
        position: nextPos,
        ...(nextTrig !== undefined ? { triggerRadiusMeters: nextTrig } : {}),
      };
    }
  }

  let hotspotAnchors: Record<string, THotspot> | undefined;
  if (input.hotspotAnchors) {
    hotspotAnchors = {};
    for (const [k, v] of Object.entries(input.hotspotAnchors)) {
      hotspotAnchors[k] = {
        ...v,
        position: coTransformPoint(v.position, oldT, newT),
      };
    }
  }

  let occupantAnchors: Record<string, TOccupant> | undefined;
  if (input.occupantAnchors) {
    occupantAnchors = {};
    for (const [k, v] of Object.entries(input.occupantAnchors)) {
      const nextPos = coTransformPoint(v.position, oldT, newT);
      const oldYawDeg = v.facingYawDeg ?? 0;
      const yawRad = (oldYawDeg * Math.PI) / 180;
      const fwd: [number, number, number] = [-Math.sin(yawRad), 0, -Math.cos(yawRad)];
      const rotatedFwd = transformVec3Mat3(deltaR, fwd);
      let nextYawRad: number;
      if (Math.hypot(rotatedFwd[0], rotatedFwd[2]) >= 1e-5) {
        nextYawRad = Math.atan2(-rotatedFwd[0], -rotatedFwd[2]);
      } else {
        const right: [number, number, number] = [Math.cos(yawRad), 0, -Math.sin(yawRad)];
        const rotatedRight = transformVec3Mat3(deltaR, right);
        nextYawRad = Math.atan2(-rotatedRight[2], rotatedRight[0]);
      }
      const nextYawDeg = roundTo(normalizeAngleDeg((nextYawRad * 180) / Math.PI), 1);
      const nextInteract =
        v.interactRadiusMeters !== undefined
          ? roundTo(clampFinite(v.interactRadiusMeters * scaleRatio, 0.4, 5.0, v.interactRadiusMeters), 2)
          : undefined;
      // Preserve physical collisionRadiusMeters in meters (do not amplify by 1000x mm->m scan scale jumps)
      occupantAnchors[k] = {
        ...v,
        position: nextPos,
        ...(v.facingYawDeg !== undefined ? { facingYawDeg: nextYawDeg } : {}),
        ...(nextInteract !== undefined ? { interactRadiusMeters: nextInteract } : {}),
      };
    }
  }

  let captureEnvelope: CaptureEnvelope | undefined;
  if (input.captureEnvelope) {
    const nextArc = input.captureEnvelope.arcBoundsRub
      ? coTransformBoundsAabb(input.captureEnvelope.arcBoundsRub, oldT, newT)
      : undefined;
    const nextCam0 = coTransformPose(input.captureEnvelope.camera0Pose, oldT, newT);
    const derivedRad = nextArc
      ? deriveMoveRadiusFromArcBounds(nextArc, nextCam0.moveRadiusMeters)
      : clampFinite(nextCam0.moveRadiusMeters, 1.2, 6.0, nextCam0.moveRadiusMeters);
    captureEnvelope = {
      ...input.captureEnvelope,
      camera0Pose: {
        ...nextCam0,
        moveRadiusMeters: derivedRad,
      },
      ...(nextArc ? { arcBoundsRub: nextArc } : {}),
    };
  }

  return { spawnPose, entryPoses, portalAnchors, hotspotAnchors, occupantAnchors, captureEnvelope };
}

function percentileSorted(sorted: Float32Array, p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p)));
  return sorted[idx]!;
}

export interface AutoCenterFloorResult {
  transform: SplatTransform;
  spawnPose: SplatSpawnPose;
  usedSplatCount: number;
  totalSplatCount: number;
  floorY: number;
  horizHalfExtent: number;
}

/**
 * Floater-resistant Auto-Center & Floor alignment:
 * 1. Filters splats to alpha >= 0.20 (byte >= 51), falling back to all splats if < 64 survive.
 * 2. Rotates positions into `preset` basis (and optional uniform `scale`).
 * 3. Centers X/Z on the 10th-90th percentile span, and estimates floor Y as the 5th percentile
 *    strictly inside the central 60% X/Z core (20th-80th percentile), preventing sky/stairwell
 *    floaters from sinking the room below y = 0.
 * 4. Sets eye-level spawnPose at [0, 1.65, 0] and suggests moveRadiusMeters = clamp(0.40 * horizHalfExtent, 0.75, 15.0).
 */
export function computeAutoCenterAndFloor(
  positions: Float32Array,
  colors: Uint8Array,
  preset: SplatBasisPreset = 'opengl-y-up',
  scale = 1,
): AutoCenterFloorResult {
  const totalCount = Math.floor(positions.length / 3);
  const safeScale = clampFinite(scale, SPLAT_TRANSFORM_MIN_SCALE, SPLAT_TRANSFORM_MAX_SCALE, 1);
  if (totalCount === 0) {
    return {
      transform: { preset, rotationDeg: [0, 0, 0], scale: safeScale, offset: [0, 0, 0] },
      spawnPose: {
        position: [...DEFAULT_SPLAT_SPAWN_POSE.position] as [number, number, number],
        yawDeg: DEFAULT_SPLAT_SPAWN_POSE.yawDeg,
        moveRadiusMeters: DEFAULT_SPLAT_SPAWN_POSE.moveRadiusMeters,
      },
      usedSplatCount: 0,
      totalSplatCount: 0,
      floorY: 0,
      horizHalfExtent: 0,
    };
  }

  const basis = getBasisRotationMatrix3(preset);
  const b0 = basis[0]!, b1 = basis[1]!, b2 = basis[2]!;
  const b3 = basis[3]!, b4 = basis[4]!, b5 = basis[5]!;
  const b6 = basis[6]!, b7 = basis[7]!, b8 = basis[8]!;

  const hasColors = colors.length >= totalCount * 4;
  const alphaThresholdByte = 51; // ceil(0.20 * 255)

  let alphaPassing = 0;
  if (hasColors) {
    for (let i = 0; i < totalCount; i++) {
      const px = positions[i * 3]!;
      const py = positions[i * 3 + 1]!;
      const pz = positions[i * 3 + 2]!;
      if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) continue;
      if (colors[i * 4 + 3]! >= alphaThresholdByte) alphaPassing++;
    }
  }
  const useAlphaFilter = hasColors && alphaPassing >= 64;

  const xsTmp = new Float32Array(useAlphaFilter ? alphaPassing : totalCount);
  const ysTmp = new Float32Array(useAlphaFilter ? alphaPassing : totalCount);
  const zsTmp = new Float32Array(useAlphaFilter ? alphaPassing : totalCount);
  let used = 0;

  for (let i = 0; i < totalCount; i++) {
    const px = positions[i * 3]!;
    const py = positions[i * 3 + 1]!;
    const pz = positions[i * 3 + 2]!;
    if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) continue;
    if (useAlphaFilter && colors[i * 4 + 3]! < alphaThresholdByte) continue;

    xsTmp[used] = (b0 * px + b3 * py + b6 * pz) * safeScale;
    ysTmp[used] = (b1 * px + b4 * py + b7 * pz) * safeScale;
    zsTmp[used] = (b2 * px + b5 * py + b8 * pz) * safeScale;
    used++;
  }

  if (used === 0) {
    return {
      transform: { preset, rotationDeg: [0, 0, 0], scale: safeScale, offset: [0, 0, 0] },
      spawnPose: {
        position: [...DEFAULT_SPLAT_SPAWN_POSE.position] as [number, number, number],
        yawDeg: DEFAULT_SPLAT_SPAWN_POSE.yawDeg,
        moveRadiusMeters: DEFAULT_SPLAT_SPAWN_POSE.moveRadiusMeters,
      },
      usedSplatCount: 0,
      totalSplatCount: totalCount,
      floorY: 0,
      horizHalfExtent: 0,
    };
  }

  const xs = xsTmp.subarray(0, used);
  const ys = ysTmp.subarray(0, used);
  const zs = zsTmp.subarray(0, used);

  const sortedX = new Float32Array(xs);
  const sortedZ = new Float32Array(zs);
  sortedX.sort();
  sortedZ.sort();

  const p10X = percentileSorted(sortedX, 0.1);
  const p90X = percentileSorted(sortedX, 0.9);
  const p10Z = percentileSorted(sortedZ, 0.1);
  const p90Z = percentileSorted(sortedZ, 0.9);

  const p20X = percentileSorted(sortedX, 0.2);
  const p80X = percentileSorted(sortedX, 0.8);
  const p20Z = percentileSorted(sortedZ, 0.2);
  const p80Z = percentileSorted(sortedZ, 0.8);

  const centerX = 0.5 * (p10X + p90X);
  const centerZ = 0.5 * (p10Z + p90Z);
  const horizHalfExtent = Math.max(0.5 * (p90X - p10X), 0.5 * (p90Z - p10Z));

  // Measure floor Y strictly inside central 60% X/Z core (20th..80th percentile)
  const coreYsTmp = new Float32Array(used);
  let coreCount = 0;
  for (let i = 0; i < used; i++) {
    const x = xs[i]!;
    const z = zs[i]!;
    if (x >= p20X && x <= p80X && z >= p20Z && z <= p80Z) {
      coreYsTmp[coreCount++] = ys[i]!;
    }
  }

  const floorSample = coreCount >= 16 ? coreYsTmp.subarray(0, coreCount) : new Float32Array(ys);
  floorSample.sort();
  const floorY = percentileSorted(floorSample, 0.05);

  const moveRadiusMeters = roundTo(clampFinite(0.4 * horizHalfExtent, 0.75, 15.0, 3.5), 2);
  const offset: [number, number, number] = [
    roundTo(-centerX, 3),
    roundTo(-floorY, 3),
    roundTo(-centerZ, 3),
  ];

  return {
    transform: {
      preset,
      rotationDeg: [0, 0, 0],
      scale: safeScale,
      offset,
    },
    spawnPose: {
      position: [0, 1.65, 0],
      yawDeg: 0,
      moveRadiusMeters,
    },
    usedSplatCount: used,
    totalSplatCount: totalCount,
    floorY: roundTo(floorY, 3),
    horizHalfExtent: roundTo(horizHalfExtent, 3),
  };
}

export interface ProjectWorldToScreenOptions {
  nearClipMeters?: number;
  maxDistMeters?: number;
  fadeStartMeters?: number;
  ndcMargin?: number;
}

export interface ProjectedScreenPoint {
  visible: boolean;
  uPct: number;
  vPct: number;
  ndcX: number;
  ndcY: number;
  distanceMeters: number;
  scale: number;
  opacity: number;
}

/**
 * Projects a 3D world-space doorway anchor into normalized viewport percentage coordinates (0..100%)
 * matching `BakedSplatRenderer`'s exact OpenGL perspective math (`focalX === focalY`, `-Z` view forward).
 * Enforces strict frustum hide (`cam.z >= -0.25`, `distance > 12 m`, `|ndc| > 1.08`) plus distance x gaze opacity fade.
 */
export function projectWorldToScreen(
  worldPos: readonly [number, number, number],
  viewMatrix: Float32Array,
  aspect: number,
  fovYDeg: number = DEFAULT_SPLAT_FOV_Y_DEG,
  opts?: ProjectWorldToScreenOptions,
): ProjectedScreenPoint {
  const nearClip = opts?.nearClipMeters ?? 0.25;
  const maxDist = opts?.maxDistMeters ?? 12.0;
  const fadeStart = Math.min(maxDist, opts?.fadeStartMeters ?? 6.0);
  const ndcMargin = opts?.ndcMargin ?? 1.08;

  const safeAspect = Number.isFinite(aspect) && aspect > 0.05 ? aspect : 16 / 9;
  const safeFovDeg = clampFinite(fovYDeg, 20, 140, DEFAULT_SPLAT_FOV_Y_DEG);
  const tanHalfY = Math.tan(((safeFovDeg * Math.PI) / 180) * 0.5);

  const [camX, camY, camZ] = transformPointMat4(viewMatrix, worldPos);
  const distanceMeters = Math.hypot(camX, camY, camZ);

  if (!Number.isFinite(camZ) || camZ >= -nearClip || distanceMeters > maxDist) {
    return {
      visible: false,
      uPct: -100,
      vPct: -100,
      ndcX: 0,
      ndcY: 0,
      distanceMeters: Number.isFinite(distanceMeters) ? roundTo(distanceMeters, 3) : maxDist + 1,
      scale: 0.72,
      opacity: 0,
    };
  }

  const depth = -camZ;
  const ndcX = camX / (depth * tanHalfY * safeAspect);
  const ndcY = camY / (depth * tanHalfY);

  if (
    !Number.isFinite(ndcX) ||
    !Number.isFinite(ndcY) ||
    Math.abs(ndcX) > ndcMargin ||
    Math.abs(ndcY) > ndcMargin
  ) {
    return {
      visible: false,
      uPct: (ndcX * 0.5 + 0.5) * 100,
      vPct: (0.5 - ndcY * 0.5) * 100,
      ndcX,
      ndcY,
      distanceMeters: roundTo(distanceMeters, 3),
      scale: 0.72,
      opacity: 0,
    };
  }

  const uPct = (ndcX * 0.5 + 0.5) * 100;
  const vPct = (0.5 - ndcY * 0.5) * 100;
  const scale = roundTo(clampFinite(2.8 / Math.max(1.2, distanceMeters), 0.72, 1.15, 1), 3);
  const opacity = computeOverlayPinOpacity(distanceMeters, ndcX, ndcY, fadeStart, maxDist);

  return {
    visible: true,
    uPct: roundTo(uPct, 3),
    vPct: roundTo(vPct, 3),
    ndcX: roundTo(ndcX, 4),
    ndcY: roundTo(ndcY, 4),
    distanceMeters: roundTo(distanceMeters, 3),
    scale,
    opacity,
  };
}

/**
 * Computes a clean doorway placement point ahead of the current camera pose at eye-line height (`cam.y - 0.15`),
 * clamped within `[0.8, max(0.8, moveRadiusMeters)]` along horizontal XZ forward so no 3D gizmo is needed.
 */
export function computePortalAheadPosition(
  pose: Pick<SplatSpawnPose, 'position' | 'yawDeg'> & { moveRadiusMeters?: number },
  distanceMeters = 2.0,
  moveRadiusMeters?: number,
): [number, number, number] {
  const maxReach = Math.max(0.8, moveRadiusMeters ?? pose.moveRadiusMeters ?? 3.5);
  const d = clampFinite(distanceMeters, 0.8, maxReach, Math.min(2.0, maxReach));
  const yawRad = (pose.yawDeg * Math.PI) / 180;
  const fx = -Math.sin(yawRad);
  const fz = -Math.cos(yawRad);
  return [
    roundTo(pose.position[0] + fx * d, 3),
    roundTo(pose.position[1] - 0.15, 3),
    roundTo(pose.position[2] + fz * d, 3),
  ];
}

export interface PortalTriggerCandidate {
  exitId: string;
  position: readonly [number, number, number];
  triggerRadiusMeters?: number;
  walkThroughEnabled?: boolean;
  locked?: boolean;
}

export interface PortalStepResult {
  triggeredExitId: string | null;
  lockedBumpExitId: string | null;
}

/** Computes a stable focus-safe CSS z-index in [1, 1000] from distance (closer pins stack above distant pins without DOM reordering). */
export function computePinZIndex(distanceMeters: number): number {
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) return 1000;
  return 1000 - Math.min(999, Math.round(distanceMeters * 40));
}

/** Computes the spatial re-arm radius (`max(1.20 m, triggerRadius + 0.45 m)`) preventing doorway ping-pong loops. */
export function computePortalRearmRadius(triggerRadiusMeters = DEFAULT_PORTAL_TRIGGER_RADIUS): number {
  const safeTrig = clampFinite(triggerRadiusMeters, 0.25, 3.0, DEFAULT_PORTAL_TRIGGER_RADIUS);
  return roundTo(Math.max(PORTAL_MIN_REARM_RADIUS, safeTrig + PORTAL_REARM_DEADBAND), 3);
}

/**
 * Deterministic spatial + movement latch hysteresis state machine for walk-through 3D portals.
 * Prevents room-to-room teleport ping-pong on arrival by requiring:
 * 1. Player has moved >= 0.15 m horizontally from arrival pose (`movedSinceEntry`).
 * 2. Portal is armed (if spawned inside `rearmRadius`, player must first step outside `rearmRadius`).
 * 3. Player steps TOWARD the portal (`dot(moveStepXZ, portalXZ - prevXZ) > 0`), within horizontal `triggerRadius`
 *    and vertical tolerance (`|dy| <= 1.6 m`), while `walkThroughEnabled` is true.
 */
export class PortalTriggerGuard {
  private arrivalPos: [number, number, number] = [0, 1.65, 0];
  private movedSinceEntry = false;
  private inTransition = false;
  private readonly armedByExitId = new Map<string, boolean>();

  resetOnEntry(
    arrivalPos: readonly [number, number, number],
    portals: readonly PortalTriggerCandidate[],
  ): void {
    this.arrivalPos = [arrivalPos[0], arrivalPos[1], arrivalPos[2]];
    this.movedSinceEntry = false;
    this.inTransition = false;
    this.armedByExitId.clear();

    for (const portal of portals) {
      const rearmR = computePortalRearmRadius(portal.triggerRadiusMeters);
      const dist3d = Math.hypot(
        portal.position[0] - arrivalPos[0],
        portal.position[1] - arrivalPos[1],
        portal.position[2] - arrivalPos[2],
      );
      this.armedByExitId.set(portal.exitId, dist3d >= rearmR);
    }
  }

  hasMovedSinceEntry(): boolean {
    return this.movedSinceEntry;
  }

  isPortalArmed(exitId: string): boolean {
    return this.armedByExitId.get(exitId) ?? true;
  }

  markTransitionStarted(): void {
    this.inTransition = true;
  }

  clearTransition(): void {
    this.inTransition = false;
  }

  /**
   * Evaluates one movement step, returning either an unlocked `triggeredExitId` (setting `inTransition = true`)
   * or a latched `lockedBumpExitId` using the identical >=1.20 m rearm deadband so holding W fires locked feedback once.
   */
  evaluateStepWithEvents(
    prevPos: readonly [number, number, number],
    nextPos: readonly [number, number, number],
    portals: readonly PortalTriggerCandidate[],
  ): PortalStepResult {
    if (this.inTransition) return { triggeredExitId: null, lockedBumpExitId: null };

    if (!this.movedSinceEntry) {
      const travelFromArrival = Math.hypot(
        nextPos[0] - this.arrivalPos[0],
        nextPos[2] - this.arrivalPos[2],
      );
      if (travelFromArrival >= PORTAL_ENTRY_MOVE_THRESHOLD) {
        this.movedSinceEntry = true;
      }
    }

    const stepX = nextPos[0] - prevPos[0];
    const stepZ = nextPos[2] - prevPos[2];
    const stepped = Math.hypot(stepX, stepZ) > 1e-6;

    let bestExitId: string | null = null;
    let bestHorizDist = Infinity;
    let bestLockedBumpId: string | null = null;
    let bestLockedDist = Infinity;

    for (const portal of portals) {
      const trigR = clampFinite(
        portal.triggerRadiusMeters ?? DEFAULT_PORTAL_TRIGGER_RADIUS,
        0.25,
        3.0,
        DEFAULT_PORTAL_TRIGGER_RADIUS,
      );
      const rearmR = computePortalRearmRadius(trigR);

      const dx = portal.position[0] - nextPos[0];
      const dy = portal.position[1] - nextPos[1];
      const dz = portal.position[2] - nextPos[2];
      const dist3d = Math.hypot(dx, dy, dz);
      const horizDist = Math.hypot(dx, dz);

      let armed = this.armedByExitId.get(portal.exitId);
      if (armed === undefined) {
        const arrivalDist = Math.hypot(
          portal.position[0] - this.arrivalPos[0],
          portal.position[1] - this.arrivalPos[1],
          portal.position[2] - this.arrivalPos[2],
        );
        armed = arrivalDist >= rearmR;
        this.armedByExitId.set(portal.exitId, armed);
      }

      if (!armed && dist3d >= rearmR) {
        armed = true;
        this.armedByExitId.set(portal.exitId, true);
      }

      if (
        !this.movedSinceEntry ||
        !armed ||
        portal.walkThroughEnabled === false ||
        !stepped ||
        horizDist > trigR ||
        Math.abs(dy) > 1.6
      ) {
        continue;
      }

      // Require forward intent toward the doorway (measured from prevPos so fast steps across center still trigger)
      const toPortalPrevX = portal.position[0] - prevPos[0];
      const toPortalPrevZ = portal.position[2] - prevPos[2];
      const dot = stepX * toPortalPrevX + stepZ * toPortalPrevZ;
      if (dot <= 1e-6) {
        continue;
      }

      if (portal.locked) {
        if (horizDist < bestLockedDist) {
          bestLockedDist = horizDist;
          bestLockedBumpId = portal.exitId;
        }
      } else if (horizDist < bestHorizDist) {
        bestHorizDist = horizDist;
        bestExitId = portal.exitId;
      }
    }

    if (bestExitId !== null) {
      this.inTransition = true;
      this.armedByExitId.set(bestExitId, false);
      return { triggeredExitId: bestExitId, lockedBumpExitId: null };
    }

    if (bestLockedBumpId !== null) {
      // Disarm until player backs outside rearmRadius (>=1.20 m) — prevents 60 FPS latch/aria-live spam
      this.armedByExitId.set(bestLockedBumpId, false);
      return { triggeredExitId: null, lockedBumpExitId: bestLockedBumpId };
    }

    return { triggeredExitId: null, lockedBumpExitId: null };
  }

  evaluateStep(
    prevPos: readonly [number, number, number],
    nextPos: readonly [number, number, number],
    portals: readonly PortalTriggerCandidate[],
  ): string | null {
    return this.evaluateStepWithEvents(prevPos, nextPos, portals).triggeredExitId;
  }
}
