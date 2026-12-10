// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/colmap-health.ts
// Server/CLI-only pure-TS COLMAP pose-health gate (`charter-worlds inspect colmap <dir>`).
// Reuses src/server/colmap-parser.ts directly; 0 bytes in client/player bundles.

import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { SplatFormat } from '../shared/splat-codec.js';
import type { CaptureEnvelope, SplatTransform } from '../shared/splat-math.js';
import {
  deriveCaptureEnvelopeFromPoses,
  parseColmapCamerasBin,
  parseColmapCamerasTxt,
  parseColmapImagesBin,
  parseColmapImagesTxt,
  parseColmapPoints3DBin,
  parseColmapPoints3DTxt,
  type ColmapCamera,
  type ColmapImagePose,
  type ColmapPoint3D,
} from './colmap-parser.js';

export const PARALLAX_MIN_RATIO = 0.03;
export const INWARD_RAY_COS_THRESHOLD = 0.35;
export const OPPOSING_RAY_DOT_THRESHOLD = -0.5;
export const COLLAPSE_RATIO_THRESHOLD = 0.55;
export const FOCAL_IQR_MAX_RATIO = 0.15;
export const FOCAL_MIN_HFOV_DEG = 20;
export const FOCAL_MAX_HFOV_DEG = 125;

export type ColmapHealthFindingCode =
  | 'LOW_PARALLAX_BASELINE'
  | 'OPPOSITE_VIEW_COLLAPSE'
  | 'FOCAL_IQR_UNSTABLE'
  | 'FOCAL_FOV_OUT_OF_RANGE'
  | 'MISSING_POINTS3D'
  | 'FEW_CAMERAS';

export interface ColmapHealthFinding {
  code: ColmapHealthFindingCode;
  severity: 'error' | 'warn';
  message: string;
  hint: string;
}

export interface ColmapHealthReport {
  status: 'ok' | 'warn' | 'fail';
  blocking: boolean;
  sparseDir?: string;
  cameraCount: number;
  imageCount: number;
  point3DCount: number;
  mode: '360-room' | 'front-hemisphere';
  camera0Name: string;
  yawSpanDeg: number;
  captureEnvelope: CaptureEnvelope;
  metrics: {
    camSpan: number;
    coreExtent: number | null;
    parallaxRatio: number | null;
    coreCenterRdf: [number, number, number] | null;
    opposingInwardPairCount: number;
    collapseRatio: number | null;
    medianFocalPx: number | null;
    focalIqrRatio: number | null;
    minHfovDeg: number | null;
    maxHfovDeg: number | null;
  };
  findings: ColmapHealthFinding[];
}

export type ColmapHealthErrorCode =
  | 'COLMAP_DIR_NOT_FOUND'
  | 'COLMAP_SYMLINK_REJECTED'
  | 'COLMAP_MISSING_IMAGES'
  | 'COLMAP_EMPTY_IMAGES';

export class ColmapHealthError extends Error {
  readonly code: ColmapHealthErrorCode;

  constructor(code: ColmapHealthErrorCode, message: string) {
    super(message);
    this.name = 'ColmapHealthError';
    this.code = code;
  }
}

function roundTo(val: number, decimals: number): number {
  const f = Math.pow(10, decimals);
  const rounded = Math.round(val * f) / f;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function quantileSorted(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const pos = Math.max(0, Math.min(sorted.length - 1, q * (sorted.length - 1)));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const t = pos - lo;
  return sorted[lo]! * (1 - t) + sorted[hi]! * t;
}

function computeCameraSpan(images: readonly ColmapImagePose[]): number {
  const n = images.length;
  if (n < 2) return 0;

  if (n <= 1024) {
    let maxDistSq = 0;
    for (let i = 0; i < n; i++) {
      const a = images[i]!.positionRdf;
      for (let j = i + 1; j < n; j++) {
        const b = images[j]!.positionRdf;
        const dx = a[0] - b[0];
        const dy = a[1] - b[1];
        const dz = a[2] - b[2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > maxDistSq) maxDistSq = d2;
      }
    }
    return Math.sqrt(maxDistSq);
  }

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const im of images) {
    const [x, y, z] = im.positionRdf;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
}

/**
 * Pure deterministic COLMAP pose-health analysis calibrated against Scene A (collapsed 360 ring)
 * and Scene B (healthy front-hemisphere chapel arc), with zero false positives on outward nodal
 * tripod pans or outdoor courtyards with sky/tree outliers.
 */
export function analyzeColmapPoseHealth(
  input: {
    cameras: readonly ColmapCamera[];
    images: readonly ColmapImagePose[];
    points3D: readonly ColmapPoint3D[];
    sparseDir?: string;
  },
  opts?: {
    storedFormat?: SplatFormat;
    transform?: Partial<SplatTransform> | null;
  },
): ColmapHealthReport {
  const { cameras, images, points3D } = input;
  if (images.length === 0) {
    throw new ColmapHealthError('COLMAP_EMPTY_IMAGES', 'COLMAP model contains zero registered images.');
  }

  const findings: ColmapHealthFinding[] = [];
  if (images.length < 3) {
    findings.push({
      code: 'FEW_CAMERAS',
      severity: 'warn',
      message: `Only ${images.length} registered camera(s) found; 3DGS reconstruction typically needs 16-32 views.`,
      hint: 'Capture at least 16-32 sharp frames with overlap before running 3DGS optimization.',
    });
  }

  // 1. Robust 20th-80th percentile IQR core of points3D (immune to sky/tree outliers & MapAnything num_points2D=0)
  let coreCenterRdf: [number, number, number] | null = null;
  let coreExtent: number | null = null;

  if (points3D.length >= 4) {
    const xs = points3D.map((p) => p.positionRdf[0]).sort((a, b) => a - b);
    const ys = points3D.map((p) => p.positionRdf[1]).sort((a, b) => a - b);
    const zs = points3D.map((p) => p.positionRdf[2]).sort((a, b) => a - b);

    const x20 = quantileSorted(xs, 0.2);
    const x80 = quantileSorted(xs, 0.8);
    const y20 = quantileSorted(ys, 0.2);
    const y80 = quantileSorted(ys, 0.8);
    const z20 = quantileSorted(zs, 0.2);
    const z80 = quantileSorted(zs, 0.8);

    coreCenterRdf = [
      roundTo(quantileSorted(xs, 0.5), 4),
      roundTo(quantileSorted(ys, 0.5), 4),
      roundTo(quantileSorted(zs, 0.5), 4),
    ];
    coreExtent = Math.hypot(x80 - x20, y80 - y20, z80 - z20);
  } else {
    findings.push({
      code: 'MISSING_POINTS3D',
      severity: 'warn',
      message: `Sparse points3D has ${points3D.length} point(s); parallax and inward-ray collapse checks are skipped.`,
      hint: 'Ensure MapAnything or COLMAP exported sparse points3D.bin / points3D.txt.',
    });
  }

  // Check 1: Parallax baseline (flags pure-rotation tripod pans: camSpan / coreExtent < 0.03)
  const camSpan = computeCameraSpan(images);
  const parallaxRatio =
    coreExtent !== null && coreExtent > 1e-6 ? camSpan / coreExtent : null;
  if (parallaxRatio !== null && images.length >= 2 && parallaxRatio < PARALLAX_MIN_RATIO) {
    findings.push({
      code: 'LOW_PARALLAX_BASELINE',
      severity: 'warn',
      message: `Low camera parallax baseline (camSpan/coreExtent = ${parallaxRatio.toFixed(4)} < ${PARALLAX_MIN_RATIO}). Likely a pure-rotation tripod pan.`,
      hint: 'Translate the camera along an arc or walk path (at least 0.5-1.5 m) for stronger 3D depth.',
    });
  }

  // Check 2: Euclidean Inward-Ray Collapse Detector (zero false positives on outward nodal pans or outdoor courtyards)
  let opposingInwardPairCount = 0;
  let collapseRatio: number | null = null;

  if (coreCenterRdf !== null && images.length >= 2) {
    // Subsample evenly if huge (> 512 images) to stay strictly O(1) ms
    const step = images.length > 512 ? Math.ceil(images.length / 512) : 1;
    const sampled: Array<{
      pos: [number, number, number];
      fwd: [number, number, number];
      distToCore: number;
      looksInward: boolean;
    }> = [];

    for (let i = 0; i < images.length; i += step) {
      const im = images[i]!;
      const vx = coreCenterRdf[0] - im.positionRdf[0];
      const vy = coreCenterRdf[1] - im.positionRdf[1];
      const vz = coreCenterRdf[2] - im.positionRdf[2];
      const distToCore = Math.hypot(vx, vy, vz);
      const inwardCos =
        distToCore > 1e-4
          ? (im.forwardRdf[0] * vx + im.forwardRdf[1] * vy + im.forwardRdf[2] * vz) / distToCore
          : 0;
      sampled.push({
        pos: im.positionRdf,
        fwd: im.forwardRdf,
        distToCore,
        looksInward: inwardCos > INWARD_RAY_COS_THRESHOLD,
      });
    }

    let maxPairDist = -1;
    let maxPairSumD = 0;
    for (let i = 0; i < sampled.length; i++) {
      const a = sampled[i]!;
      if (!a.looksInward) continue;
      for (let j = i + 1; j < sampled.length; j++) {
        const b = sampled[j]!;
        if (!b.looksInward) continue;
        const rayDot =
          a.fwd[0] * b.fwd[0] + a.fwd[1] * b.fwd[1] + a.fwd[2] * b.fwd[2];
        if (rayDot >= OPPOSING_RAY_DOT_THRESHOLD) continue;

        opposingInwardPairCount++;
        const pairDist = Math.hypot(
          a.pos[0] - b.pos[0],
          a.pos[1] - b.pos[1],
          a.pos[2] - b.pos[2],
        );
        if (pairDist > maxPairDist) {
          maxPairDist = pairDist;
          maxPairSumD = a.distToCore + b.distToCore;
        }
      }
    }

    if (opposingInwardPairCount > 0 && maxPairSumD > 1e-6) {
      collapseRatio = maxPairDist / maxPairSumD;
      if (collapseRatio < COLLAPSE_RATIO_THRESHOLD) {
        findings.push({
          code: 'OPPOSITE_VIEW_COLLAPSE',
          severity: 'error',
          message: `Opposing inward-facing cameras collapsed together (maxPairDist/(d_i+d_j) = ${collapseRatio.toFixed(3)} < ${COLLAPSE_RATIO_THRESHOLD} across ${opposingInwardPairCount} opposing pair(s)).`,
          hint: 'Opposing 360° views likely folded onto one side during SfM/pose estimation. Re-capture with denser overlap, crop to a front-hemisphere arc, or pass --force-collapse to override.',
        });
      }
    }
  }

  // Check 3: Focal sanity (IQR/median > 15% or horizontal FOV outside [20°, 125°])
  let medianFocalPx: number | null = null;
  let focalIqrRatio: number | null = null;
  let minHfovDeg: number | null = null;
  let maxHfovDeg: number | null = null;

  if (cameras.length > 0) {
    const camById = new Map<number, ColmapCamera>(cameras.map((c) => [c.cameraId, c]));
    const focalSamples: number[] = [];
    const hfovSamples: number[] = [];

    for (const im of images) {
      const cam = camById.get(im.cameraId);
      if (!cam) continue;
      const f = (cam.fx + cam.fy) * 0.5;
      if (f > 0 && Number.isFinite(f)) {
        focalSamples.push(f);
        const hfov = (2 * Math.atan(cam.width / (2 * cam.fx)) * 180) / Math.PI;
        if (Number.isFinite(hfov)) hfovSamples.push(hfov);
      }
    }
    // Fallback if cameraIds didn't match images
    if (focalSamples.length === 0) {
      for (const cam of cameras) {
        const f = (cam.fx + cam.fy) * 0.5;
        if (f > 0 && Number.isFinite(f)) {
          focalSamples.push(f);
          const hfov = (2 * Math.atan(cam.width / (2 * cam.fx)) * 180) / Math.PI;
          if (Number.isFinite(hfov)) hfovSamples.push(hfov);
        }
      }
    }

    if (focalSamples.length > 0) {
      focalSamples.sort((a, b) => a - b);
      medianFocalPx = quantileSorted(focalSamples, 0.5);
      if (focalSamples.length >= 2 && medianFocalPx > 1e-6) {
        const q25 = quantileSorted(focalSamples, 0.25);
        const q75 = quantileSorted(focalSamples, 0.75);
        focalIqrRatio = (q75 - q25) / medianFocalPx;
        if (focalIqrRatio > FOCAL_IQR_MAX_RATIO) {
          findings.push({
            code: 'FOCAL_IQR_UNSTABLE',
            severity: 'warn',
            message: `Unstable focal length distribution across views (IQR/median = ${(focalIqrRatio * 100).toFixed(1)}% > ${FOCAL_IQR_MAX_RATIO * 100}%).`,
            hint: 'Use a single fixed-lens camera or disable variable zoom across capture frames.',
          });
        }
      }
    }

    if (hfovSamples.length > 0) {
      minHfovDeg = Math.min(...hfovSamples);
      maxHfovDeg = Math.max(...hfovSamples);
      if (minHfovDeg < FOCAL_MIN_HFOV_DEG || maxHfovDeg > FOCAL_MAX_HFOV_DEG) {
        findings.push({
          code: 'FOCAL_FOV_OUT_OF_RANGE',
          severity: 'warn',
          message: `Estimated horizontal FOV [${minHfovDeg.toFixed(1)}°, ${maxHfovDeg.toFixed(1)}°] lies outside expected [${FOCAL_MIN_HFOV_DEG}°, ${FOCAL_MAX_HFOV_DEG}°].`,
          hint: 'Verify camera intrinsics or avoid extreme telephoto/fisheye distortion.',
        });
      }
    }
  }

  // Check 4: Auto-classify 360-room vs front-hemisphere and derive captureEnvelope + camera0Pose
  const derived = deriveCaptureEnvelopeFromPoses(
    images.map((im) => ({
      name: im.name,
      position: im.positionRdf,
      forward: im.forwardRdf,
      coordSystem: 'rdf' as const,
    })),
    {
      storedFormat: opts?.storedFormat ?? 'spz',
      transform: opts?.transform,
    },
  );

  const hasError = findings.some((f) => f.severity === 'error');
  const hasWarn = findings.some((f) => f.severity === 'warn');
  const status: 'ok' | 'warn' | 'fail' = hasError ? 'fail' : hasWarn ? 'warn' : 'ok';

  return {
    status,
    blocking: hasError,
    ...(input.sparseDir ? { sparseDir: input.sparseDir } : {}),
    cameraCount: cameras.length,
    imageCount: images.length,
    point3DCount: points3D.length,
    mode: derived.captureEnvelope.mode,
    camera0Name: derived.camera0Name,
    yawSpanDeg: derived.yawSpanDeg,
    captureEnvelope: derived.captureEnvelope,
    metrics: {
      camSpan: roundTo(camSpan, 4),
      coreExtent: coreExtent !== null ? roundTo(coreExtent, 4) : null,
      parallaxRatio: parallaxRatio !== null ? roundTo(parallaxRatio, 4) : null,
      coreCenterRdf,
      opposingInwardPairCount,
      collapseRatio: collapseRatio !== null ? roundTo(collapseRatio, 4) : null,
      medianFocalPx: medianFocalPx !== null ? roundTo(medianFocalPx, 2) : null,
      focalIqrRatio: focalIqrRatio !== null ? roundTo(focalIqrRatio, 4) : null,
      minHfovDeg: minHfovDeg !== null ? roundTo(minHfovDeg, 2) : null,
      maxHfovDeg: maxHfovDeg !== null ? roundTo(maxHfovDeg, 2) : null,
    },
    findings,
  };
}

function assertRegularFileNotSymlink(filePath: string): void {
  const st = lstatSync(filePath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new ColmapHealthError(
      'COLMAP_SYMLINK_REJECTED',
      `Refusing non-regular or symlink COLMAP file: ${filePath}`,
    );
  }
}

function resolveColmapSparseDir(inputDir: string): string {
  const abs = resolve(inputDir);
  if (!existsSync(abs)) {
    throw new ColmapHealthError('COLMAP_DIR_NOT_FOUND', `COLMAP directory not found: ${abs}`);
  }
  const rootStat = lstatSync(abs);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new ColmapHealthError(
      'COLMAP_SYMLINK_REJECTED',
      `COLMAP path must be a real directory (not a symlink): ${abs}`,
    );
  }

  const candidates = [abs, join(abs, 'sparse', '0'), join(abs, 'sparse')];
  for (const cand of candidates) {
    if (!existsSync(cand)) continue;
    const st = lstatSync(cand);
    if (st.isSymbolicLink() || !st.isDirectory()) continue;
    if (existsSync(join(cand, 'images.bin')) || existsSync(join(cand, 'images.txt'))) {
      return cand;
    }
  }

  throw new ColmapHealthError(
    'COLMAP_MISSING_IMAGES',
    `Could not find images.bin or images.txt inside ${abs} (or sparse/0).`,
  );
}

/**
 * Loads a COLMAP sparse reconstruction directory (`cameras`, `images`, optional `points3D`, bin or txt)
 * and runs the 4 calibrated pose-health checks + captureEnvelope derivation.
 */
export function inspectColmapDir(
  dirPath: string,
  opts?: {
    storedFormat?: SplatFormat;
    transform?: Partial<SplatTransform> | null;
  },
): ColmapHealthReport {
  const sparseDir = resolveColmapSparseDir(dirPath);

  const imagesBinPath = join(sparseDir, 'images.bin');
  const imagesTxtPath = join(sparseDir, 'images.txt');
  let images: ColmapImagePose[];
  if (existsSync(imagesBinPath)) {
    assertRegularFileNotSymlink(imagesBinPath);
    images = parseColmapImagesBin(readFileSync(imagesBinPath));
  } else if (existsSync(imagesTxtPath)) {
    assertRegularFileNotSymlink(imagesTxtPath);
    images = parseColmapImagesTxt(readFileSync(imagesTxtPath, 'utf8'));
  } else {
    throw new ColmapHealthError('COLMAP_MISSING_IMAGES', `Missing images.bin or images.txt in ${sparseDir}.`);
  }

  const camerasBinPath = join(sparseDir, 'cameras.bin');
  const camerasTxtPath = join(sparseDir, 'cameras.txt');
  let cameras: ColmapCamera[] = [];
  if (existsSync(camerasBinPath)) {
    assertRegularFileNotSymlink(camerasBinPath);
    cameras = parseColmapCamerasBin(readFileSync(camerasBinPath));
  } else if (existsSync(camerasTxtPath)) {
    assertRegularFileNotSymlink(camerasTxtPath);
    cameras = parseColmapCamerasTxt(readFileSync(camerasTxtPath, 'utf8'));
  }

  const pointsBinPath = join(sparseDir, 'points3D.bin');
  const pointsTxtPath = join(sparseDir, 'points3D.txt');
  let points3D: ColmapPoint3D[] = [];
  if (existsSync(pointsBinPath)) {
    assertRegularFileNotSymlink(pointsBinPath);
    points3D = parseColmapPoints3DBin(readFileSync(pointsBinPath));
  } else if (existsSync(pointsTxtPath)) {
    assertRegularFileNotSymlink(pointsTxtPath);
    points3D = parseColmapPoints3DTxt(readFileSync(pointsTxtPath, 'utf8'));
  }

  return analyzeColmapPoseHealth({ cameras, images, points3D, sparseDir }, opts);
}
