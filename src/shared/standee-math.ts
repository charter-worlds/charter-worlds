// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/standee-math.ts
// Pure zero-DOM, zero-Node, zero-Zod math for bucket-interleaved WebGL2 standee billboards:
// - O(1) prefix-sum splat slicing across K <= 32 active standees sorted back-to-front by view depth
// - Steep-stair pitch bias (d_split = d_foot - 0.15 - max(0, -H * sin(pitch)))
// - ±3° angular sector hysteresis on 4/8-direction turnarounds
// - Cylindrical yaw freeze (< 0.45 m) & smoothstep proximity fade ([0.30 m, 0.55 m])
// - Premultiplied contact-shadow fog algebra & JS premultiply + fringe edge-dilation

export const MAX_ACTIVE_STANDEES = 32;
export const MAX_PROP_QUAD_WIDTH_METERS = 0.8;
export const MAX_CONTACT_SHADOW_RADIUS_METERS = 0.28;
export const DEFAULT_STANDEE_SPLIT_PULL_FORWARD_METERS = 0.15;
export const DEFAULT_STANDEE_SPLIT_NEAR_FLOOR_METERS = 0.05;
export const STANDEE_HYSTERESIS_DEG = 3.0;
export const STANDEE_YAW_FREEZE_DIST_METERS = 0.45;
export const STANDEE_FADE_NEAR_METERS = 0.3;
export const STANDEE_FADE_FAR_METERS = 0.55;

export interface StandeeSplitDepthOptions {
  readonly splitPullForwardMeters?: number;
  readonly nearFloorMeters?: number;
}

export interface StandeeDirectionCalibrationOptions {
  readonly directionOrder?: 'cw' | 'ccw';
  readonly azimuthOffsetDeg?: number;
  readonly hysteresisDeg?: number;
}

/** Clamps single-quad prop width to <= 0.80 m so wide props never cut deeply across floor/wall splats. */
export function clampStandeeWidthMeters(kind: 'occupant' | 'prop', widthMeters: number): number {
  const safe = Number.isFinite(widthMeters) ? Math.max(0.15, widthMeters) : 0.72;
  return kind === 'prop' ? Math.min(MAX_PROP_QUAD_WIDTH_METERS, safe) : Math.min(1.6, safe);
}

/**
 * Computes standee split depth in view-space `-cam.z` with steep-stair downward pitch bias:
 * `d_split = d_foot - pull - max(0, -H * sin(pitch))`
 * When pitching downward (`cameraPitchRad < 0`), background stair/wall splats behind the head
 * are shifted behind the standee split plane so they never clip the character's head.
 */
export function computeStandeeSplitDepth(
  viewFootDepth: number,
  worldHeightMeters: number,
  cameraPitchRad: number,
  options?: StandeeSplitDepthOptions,
): number {
  const pullRaw = options?.splitPullForwardMeters;
  const pull =
    typeof pullRaw === 'number' && Number.isFinite(pullRaw)
      ? Math.max(0, Math.min(0.5, pullRaw))
      : DEFAULT_STANDEE_SPLIT_PULL_FORWARD_METERS;
  const nearRaw = options?.nearFloorMeters;
  const nearFloor =
    typeof nearRaw === 'number' && Number.isFinite(nearRaw)
      ? Math.max(0.01, nearRaw)
      : DEFAULT_STANDEE_SPLIT_NEAR_FLOOR_METERS;
  const safeFoot = Number.isFinite(viewFootDepth) ? viewFootDepth : nearFloor;
  const safeHeight = Number.isFinite(worldHeightMeters) ? Math.max(0, worldHeightMeters) : 0;
  const safePitch = Number.isFinite(cameraPitchRad) ? cameraPitchRad : 0;
  const pitchBias = Math.max(0, -safeHeight * Math.sin(safePitch));
  return Math.max(nearFloor, safeFoot - pull - pitchBias);
}

export interface StandeeSliceItem {
  readonly index: number;
  readonly splitDepth: number;
}

export type InterleavedDrawOp =
  | { readonly kind: 'splats'; readonly start: number; readonly count: number }
  | { readonly kind: 'standee'; readonly index: number; readonly splitDepth: number };

/**
 * Splits `visibleCount` back-to-front sorted splat indices in `O(K log K)` using the existing
 * `SORT_BUCKETS` prefix-sum ends array (`bucketEnds[b]` = exclusive end index in `sortedIndices`
 * of all splats in buckets `0..b`, where bucket `0` is farthest `maxD` and bucket `B-1` is nearest `minD`).
 *
 * Guarantees:
 * - Conservation: `sum(splatOp.count) === visibleCount`
 * - Zero empty slices: every emitted `splats` op has `count > 0`
 * - Strict back-to-front interleaving of all `K <= MAX_ACTIVE_STANDEES` standees.
 */
export function computeInterleavedSplatSlices(
  visibleCount: number,
  minD: number,
  maxD: number,
  bucketEnds: Uint32Array,
  standees: readonly StandeeSliceItem[],
): InterleavedDrawOp[] {
  const ops: InterleavedDrawOp[] = [];
  const numBuckets = bucketEnds.length;
  if (standees.length === 0) {
    if (visibleCount > 0) {
      ops.push({ kind: 'splats', start: 0, count: visibleCount });
    }
    return ops;
  }

  // Sort standees strictly back-to-front (largest splitDepth first)
  const ordered = standees
    .slice(0, MAX_ACTIVE_STANDEES)
    .sort((a, b) => b.splitDepth - a.splitDepth || a.index - b.index);

  const invRange = maxD > minD && numBuckets > 1 ? (numBuckets - 1) / (maxD - minD) : 0;
  let cursor = 0;

  for (let i = 0; i < ordered.length; i++) {
    const st = ordered[i]!;
    let splitEnd: number;
    if (visibleCount === 0) {
      splitEnd = 0;
    } else if (st.splitDepth >= maxD) {
      splitEnd = 0;
    } else if (st.splitDepth <= minD) {
      splitEnd = visibleCount;
    } else {
      const b =
        numBuckets -
        1 -
        Math.min(numBuckets - 1, Math.max(0, ((st.splitDepth - minD) * invRange) | 0));
      splitEnd = bucketEnds[b] ?? visibleCount;
    }

    const clampedEnd = Math.max(cursor, Math.min(visibleCount, splitEnd));
    const sliceCount = clampedEnd - cursor;
    if (sliceCount > 0) {
      ops.push({ kind: 'splats', start: cursor, count: sliceCount });
      cursor = clampedEnd;
    }
    ops.push({ kind: 'standee', index: st.index, splitDepth: st.splitDepth });
  }

  const tailCount = visibleCount - cursor;
  if (tailCount > 0) {
    ops.push({ kind: 'splats', start: cursor, count: tailCount });
  }

  return ops;
}

function normalizeSignedDeg(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d === 180) d = -180;
  return d;
}

/**
 * Selects the turnaround sprite layer index (`0..frameCount-1`) from relative camera azimuth
 * with `±3°` hysteresis around sector boundaries to prevent rapid flickering when strafing.
 * Accepts optional turnaround calibration (`directionOrder`, `azimuthOffsetDeg`, `hysteresisDeg`).
 */
export function selectStandeeDirectionLayer(
  frameCount: number,
  standeeX: number,
  standeeZ: number,
  facingYawDeg: number,
  cameraX: number,
  cameraZ: number,
  prevLayer: number,
  calibration?: StandeeDirectionCalibrationOptions,
): number {
  if (!Number.isFinite(frameCount) || frameCount <= 1) return 0;
  const safePrev =
    Number.isInteger(prevLayer) && prevLayer >= 0 && prevLayer < frameCount ? prevLayer : -1;
  if (
    !Number.isFinite(standeeX) ||
    !Number.isFinite(standeeZ) ||
    !Number.isFinite(cameraX) ||
    !Number.isFinite(cameraZ)
  ) {
    return safePrev >= 0 ? safePrev : 0;
  }
  const dx = cameraX - standeeX;
  const dz = cameraZ - standeeZ;
  if (dx * dx + dz * dz < 1e-8) {
    return safePrev >= 0 ? safePrev : 0;
  }

  const safeFacing = Number.isFinite(facingYawDeg) ? facingYawDeg : 0;
  const offsetRaw = calibration?.azimuthOffsetDeg;
  const offsetDeg = typeof offsetRaw === 'number' && Number.isFinite(offsetRaw) ? offsetRaw : 0;
  const hystRaw = calibration?.hysteresisDeg;
  const hystDeg =
    typeof hystRaw === 'number' && Number.isFinite(hystRaw)
      ? Math.max(0, Math.min(15, hystRaw))
      : STANDEE_HYSTERESIS_DEG;
  const sign = calibration?.directionOrder === 'ccw' ? -1 : 1;

  // Matches Charter OpenGL -Z forward convention: yaw=0 faces -Z; vector toward camera has yaw = atan2(-dx, -dz)
  const toCamDeg = (Math.atan2(-dx, -dz) * 180) / Math.PI;
  const relDeg = normalizeSignedDeg(sign * (toCamDeg - safeFacing - offsetDeg));
  const step = 360 / frameCount;

  if (safePrev >= 0) {
    const prevCenter = normalizeSignedDeg(safePrev * step);
    const delta = Math.abs(normalizeSignedDeg(relDeg - prevCenter));
    if (delta <= step * 0.5 + hystDeg) {
      return safePrev;
    }
  }

  const rawSector = Math.round(relDeg / step);
  return ((rawSector % frameCount) + frameCount) % frameCount;
}

export interface StandeeProximityState {
  readonly distXZ: number;
  readonly billboardYawRad: number;
  readonly yawFrozen: boolean;
  readonly fadeAlpha: number;
}

/**
 * Computes cylindrical billboard yaw (frozen below `0.45 m` to prevent 180° walk-past snaps)
 * and smoothstep proximity fade over `[0.30 m, 0.55 m]`.
 */
export function computeStandeeProximityState(
  standeeX: number,
  standeeZ: number,
  cameraX: number,
  cameraZ: number,
  lastBillboardYawRad: number,
): StandeeProximityState {
  const dx = cameraX - standeeX;
  const dz = cameraZ - standeeZ;
  const distXZ = Math.hypot(dx, dz);
  const yawFrozen = distXZ < STANDEE_YAW_FREEZE_DIST_METERS;
  const billboardYawRad = yawFrozen ? lastBillboardYawRad : Math.atan2(dx, dz);

  const t = Math.max(
    0,
    Math.min(1, (distXZ - STANDEE_FADE_NEAR_METERS) / (STANDEE_FADE_FAR_METERS - STANDEE_FADE_NEAR_METERS)),
  );
  const fadeAlpha = t * t * (3 - 2 * t);
  return { distXZ, billboardYawRad, yawFrozen, fadeAlpha };
}

/**
 * Reference CPU formula matching the WebGL2 premultiplied contact-shadow fog fragment shader:
 * `fragColor = vec4(uFogColor * ((1.0 - fogFactor) * shadowAlpha), shadowAlpha)`
 * Under `gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)`:
 * - At `fogDensity == 0` (`fogFactor == 1`), RGB = `(0, 0, 0)`, darkening the floor cleanly.
 * - At deep distance (`fogFactor -> 0`), RGB = `uFogColor * shadowAlpha`, vanishing into distance fog.
 */
export function computeContactShadowFogRgba(
  fogColor: readonly [number, number, number],
  fogDensity: number,
  viewDepth: number,
  shadowAlpha: number,
): [number, number, number, number] {
  const fogFactor = Math.exp(-Math.max(0, viewDepth) * Math.max(0, fogDensity));
  const a = Math.max(0, Math.min(1, shadowAlpha));
  const fogWeight = (1 - fogFactor) * a;
  return [fogColor[0] * fogWeight, fogColor[1] * fogWeight, fogColor[2] * fogWeight, a];
}

const FRINGE_DILATION_ALPHA_THRESHOLD = 128;
const FRINGE_NEIGHBORS_8: readonly (readonly [number, number, number])[] = [
  [-1, 0, 1.0],
  [1, 0, 1.0],
  [0, -1, 1.0],
  [0, 1, 1.0],
  [-1, -1, 0.7071],
  [1, -1, 0.7071],
  [-1, 1, 0.7071],
  [1, 1, 0.7071],
];

/**
 * Cleans low-alpha matte fringes via 1px 8-connected opaque-neighbor RGB dilation and premultiplies RGBA
 * strictly in JS before `gl.texSubImage3D` (avoiding WebKit/Safari `UNPACK_PREMULTIPLY_ALPHA_WEBGL`
 * quirks on 3D/2D-array uploads). Preserves exact premultiplied invariant `r,g,b <= a` and `(0,0,0,0)` where `a === 0`.
 */
export function premultiplyAndDilateRgba(
  src: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 0 ||
    height < 0
  ) {
    throw new RangeError(
      `Invalid standee RGBA dimensions: width=${width}, height=${height} (expected non-negative safe integers)`,
    );
  }
  const requiredLength = width * height * 4;
  if (!Number.isSafeInteger(requiredLength) || src.length < requiredLength) {
    throw new RangeError(
      `Standee RGBA buffer too short: got ${src.length} bytes, need at least ${requiredLength} for ${width}x${height}`,
    );
  }
  const out = new Uint8Array(requiredLength);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const a = src[idx + 3]!;
      if (a === 0) {
        out[idx] = 0;
        out[idx + 1] = 0;
        out[idx + 2] = 0;
        out[idx + 3] = 0;
        continue;
      }

      let r = src[idx]!;
      let g = src[idx + 1]!;
      let b = src[idx + 2]!;

      // Clean semi-transparent anti-aliased fringe pixels (< 128 alpha) from 8-connected opaque neighbors before premultiplying
      if (a < FRINGE_DILATION_ALPHA_THRESHOLD) {
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let weightSum = 0;
        for (let k = 0; k < FRINGE_NEIGHBORS_8.length; k++) {
          const [dx, dy, distWeight] = FRINGE_NEIGHBORS_8[k]!;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const nIdx = (ny * width + nx) * 4;
          const na = src[nIdx + 3]!;
          if (na >= FRINGE_DILATION_ALPHA_THRESHOLD) {
            const w = na * distWeight;
            sr += src[nIdx]! * w;
            sg += src[nIdx + 1]! * w;
            sb += src[nIdx + 2]! * w;
            weightSum += w;
          }
        }
        if (weightSum > 0) {
          r = Math.round(sr / weightSum);
          g = Math.round(sg / weightSum);
          b = Math.round(sb / weightSum);
        }
      }

      const af = a / 255;
      out[idx] = Math.min(a, Math.round(r * af));
      out[idx + 1] = Math.min(a, Math.round(g * af));
      out[idx + 2] = Math.min(a, Math.round(b * af));
      out[idx + 3] = a;
    }
  }
  return out;
}
