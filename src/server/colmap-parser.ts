// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/colmap-parser.ts
// Server-only COLMAP binary/text model parser (cameras, images, points3D) and capture.json pose importer.
// Zero client/player bundle footprint; directly reusable by local 3DGS bake pipelines (PR 8C).

import { z } from 'zod';
import {
  DEFAULT_FRONT_HEMISPHERE_YAW_DEG,
  composeSplatModelMatrix,
  composeSplatRotationMatrix3,
  deriveMoveRadiusFromArcBounds,
  forwardFromYawPitch,
  transformPointMat4,
  yawPitchFromForward,
  type CaptureArcBounds,
  type CaptureEnvelope,
  type SplatTransform,
} from '../shared/splat-math.js';
import type { SplatFormat } from '../shared/splat-codec.js';

export const POSE_IMPORT_MAX_BYTES = 16 * 1024 * 1024; // 16 MiB strict server cap

const MAX_COLMAP_CAMERAS = 1_000_000n;
const MAX_COLMAP_IMAGES = 500_000n;
const MAX_COLMAP_POINTS2D_PER_IMAGE = 50_000_000n;
const MAX_COLMAP_POINTS3D = 5_000_000n;
const MAX_COLMAP_TRACK_LEN = 1_000_000n;
const MAX_IMAGE_NAME_BYTES = 4096;

export type ColmapParseErrorCode =
  | 'INVALID_COLMAP_BINARY'
  | 'INVALID_COLMAP_TEXT'
  | 'INVALID_CAPTURE_JSON'
  | 'EMPTY_POSE_SET'
  | 'PAYLOAD_TOO_LARGE';

export class ColmapParseError extends Error {
  readonly code: ColmapParseErrorCode;

  constructor(code: ColmapParseErrorCode, message: string) {
    super(message);
    this.name = 'ColmapParseError';
    this.code = code;
  }
}

interface ColmapCameraModelSpec {
  readonly id: number;
  readonly name: string;
  readonly numParams: number;
  readonly focalMode: 'single' | 'dual';
}

const COLMAP_CAMERA_MODELS: readonly ColmapCameraModelSpec[] = [
  { id: 0, name: 'SIMPLE_PINHOLE', numParams: 3, focalMode: 'single' },
  { id: 1, name: 'PINHOLE', numParams: 4, focalMode: 'dual' },
  { id: 2, name: 'SIMPLE_RADIAL', numParams: 4, focalMode: 'single' },
  { id: 3, name: 'RADIAL', numParams: 5, focalMode: 'single' },
  { id: 4, name: 'OPENCV', numParams: 8, focalMode: 'dual' },
  { id: 5, name: 'OPENCV_FISHEYE', numParams: 8, focalMode: 'dual' },
  { id: 6, name: 'FULL_OPENCV', numParams: 12, focalMode: 'dual' },
  { id: 7, name: 'FOV', numParams: 5, focalMode: 'dual' },
  { id: 8, name: 'SIMPLE_RADIAL_FISHEYE', numParams: 4, focalMode: 'single' },
  { id: 9, name: 'RADIAL_FISHEYE', numParams: 5, focalMode: 'single' },
  { id: 10, name: 'THIN_PRISM_FISHEYE', numParams: 12, focalMode: 'dual' },
];

const MODEL_BY_ID = new Map<number, ColmapCameraModelSpec>(
  COLMAP_CAMERA_MODELS.map((m) => [m.id, m]),
);
const MODEL_BY_NAME = new Map<string, ColmapCameraModelSpec>(
  COLMAP_CAMERA_MODELS.map((m) => [m.name, m]),
);

export interface ColmapCamera {
  cameraId: number;
  modelId: number;
  modelName: string;
  width: number;
  height: number;
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  params: number[];
}

export interface ColmapImagePose {
  imageId: number;
  name: string;
  cameraId: number;
  /** World-to-camera unit quaternion [qw, qx, qy, qz]. */
  qvec: [number, number, number, number];
  /** World-to-camera translation [tx, ty, tz]. */
  tvec: [number, number, number];
  /** Camera optical center in COLMAP world (RDF) coordinates: c = -R_w2c^T * t_w2c. */
  positionRdf: [number, number, number];
  /** Unit camera forward optical axis (+Z_cam) in COLMAP world (RDF): +Row_2(R_w2c). */
  forwardRdf: [number, number, number];
}

export interface ColmapPoint3D {
  point3DId: number;
  positionRdf: [number, number, number];
  rgb: [number, number, number];
  error: number;
  trackLength: number;
}

export interface ParsedPoseEntry {
  name: string;
  position: [number, number, number];
  forward: [number, number, number];
  coordSystem: 'rdf' | 'rub';
  alreadyWorldSpace?: boolean;
}

export interface ParsedPoseSet {
  format: 'colmap-images-bin' | 'colmap-images-txt' | 'capture-json';
  poses: ParsedPoseEntry[];
  modeOverride?: '360-room' | 'front-hemisphere';
  maxYawDeviationDegOverride?: number;
}

function roundTo(val: number, decimals: number): number {
  const f = Math.pow(10, decimals);
  const rounded = Math.round(val * f) / f;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function normalizeAngleDeg(deg: number): number {
  const wrapped = ((deg % 360) + 540) % 360 - 180;
  return Object.is(wrapped, -0) ? 0 : wrapped;
}

function makeCameraRecord(
  cameraId: number,
  spec: ColmapCameraModelSpec,
  width: number,
  height: number,
  params: number[],
): ColmapCamera {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new ColmapParseError('INVALID_COLMAP_BINARY', `Invalid camera dimensions for camera ${cameraId}.`);
  }
  const fx = params[0]!;
  const fy = spec.focalMode === 'dual' ? params[1]! : params[0]!;
  const cx = spec.focalMode === 'dual' ? params[2]! : params[1]!;
  const cy = spec.focalMode === 'dual' ? params[3]! : params[2]!;
  return {
    cameraId,
    modelId: spec.id,
    modelName: spec.name,
    width,
    height,
    fx,
    fy,
    cx,
    cy,
    params,
  };
}

/**
 * Converts COLMAP world-to-camera (qvec, tvec) into camera optical center (-R^T t)
 * and forward optical axis (+Row_2(R)) in COLMAP RDF world coordinates.
 */
export function colmapW2cToRdfPose(
  qvec: readonly [number, number, number, number],
  tvec: readonly [number, number, number],
): {
  qvecNorm: [number, number, number, number];
  positionRdf: [number, number, number];
  forwardRdf: [number, number, number];
} {
  const norm = Math.hypot(qvec[0], qvec[1], qvec[2], qvec[3]);
  if (!Number.isFinite(norm) || norm < 1e-8) {
    throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Degenerate zero-norm COLMAP quaternion.');
  }
  const qw = qvec[0] / norm;
  const qx = qvec[1] / norm;
  const qy = qvec[2] / norm;
  const qz = qvec[3] / norm;

  // Row-major R_w2c matching COLMAP qvec2rotmat
  const r00 = 1 - 2 * (qy * qy + qz * qz);
  const r01 = 2 * (qx * qy - qw * qz);
  const r02 = 2 * (qx * qz + qw * qy);

  const r10 = 2 * (qx * qy + qw * qz);
  const r11 = 1 - 2 * (qx * qx + qz * qz);
  const r12 = 2 * (qy * qz - qw * qx);

  const r20 = 2 * (qx * qz - qw * qy);
  const r21 = 2 * (qy * qz + qw * qx);
  const r22 = 1 - 2 * (qx * qx + qy * qy);

  const [tx, ty, tz] = tvec;
  if (!Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(tz)) {
    throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Non-finite COLMAP translation vector.');
  }

  // Camera center c = -R_w2c^T * t_w2c
  const cleanZero = (v: number): number => (Object.is(v, -0) ? 0 : v);
  const cx = cleanZero(-(r00 * tx + r10 * ty + r20 * tz));
  const cy = cleanZero(-(r01 * tx + r11 * ty + r21 * tz));
  const cz = cleanZero(-(r02 * tx + r12 * ty + r22 * tz));

  // Forward optical ray (+Z_cam in world RDF) = R_w2c^T * (0, 0, 1)^T = Row_2(R_w2c)
  const fLen = Math.hypot(r20, r21, r22) || 1;
  return {
    qvecNorm: [qw, qx, qy, qz],
    positionRdf: [cx, cy, cz],
    forwardRdf: [cleanZero(r20 / fLen), cleanZero(r21 / fLen), cleanZero(r22 / fLen)],
  };
}

function compareImageNames(a: { name: string; imageId?: number }, b: { name: string; imageId?: number }): number {
  if (a.name < b.name) return -1;
  if (a.name > b.name) return 1;
  return (a.imageId ?? 0) - (b.imageId ?? 0);
}

/** Parses COLMAP binary `cameras.bin` (supports all standard models 0..10). */
export function parseColmapCamerasBin(buf: Uint8Array): ColmapCamera[] {
  if (buf.byteLength < 8) {
    throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Truncated cameras.bin header.');
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const numCamerasBig = view.getBigUint64(0, true);
  if (numCamerasBig > MAX_COLMAP_CAMERAS) {
    throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Unreasonable camera count in cameras.bin.');
  }
  const numCameras = Number(numCamerasBig);
  const cameras: ColmapCamera[] = [];
  let offset = 8;

  for (let i = 0; i < numCameras; i++) {
    if (offset + 24 > buf.byteLength) {
      throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Truncated camera record in cameras.bin.');
    }
    const cameraId = view.getUint32(offset, true);
    offset += 4;
    const modelId = view.getInt32(offset, true);
    offset += 4;
    const widthBig = view.getBigUint64(offset, true);
    offset += 8;
    const heightBig = view.getBigUint64(offset, true);
    offset += 8;

    const spec = MODEL_BY_ID.get(modelId);
    if (!spec) {
      throw new ColmapParseError('INVALID_COLMAP_BINARY', `Unsupported COLMAP camera model id ${modelId}.`);
    }
    if (offset + spec.numParams * 8 > buf.byteLength) {
      throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Truncated camera parameters in cameras.bin.');
    }
    const params: number[] = [];
    for (let p = 0; p < spec.numParams; p++) {
      const val = view.getFloat64(offset, true);
      offset += 8;
      if (!Number.isFinite(val)) {
        throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Non-finite camera parameter in cameras.bin.');
      }
      params.push(val);
    }
    cameras.push(makeCameraRecord(cameraId, spec, Number(widthBig), Number(heightBig), params));
  }

  return cameras;
}

/** Parses COLMAP text `cameras.txt` (supports all standard models 0..10). */
export function parseColmapCamerasTxt(text: string): ColmapCamera[] {
  const cameras: ColmapCamera[] = [];
  const lines = text.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 5) {
      throw new ColmapParseError('INVALID_COLMAP_TEXT', 'Malformed camera line in cameras.txt.');
    }
    const cameraId = Number(parts[0]);
    const spec = MODEL_BY_NAME.get(parts[1]!.toUpperCase());
    const width = Number(parts[2]);
    const height = Number(parts[3]);
    if (!Number.isInteger(cameraId) || cameraId < 0 || !spec) {
      throw new ColmapParseError('INVALID_COLMAP_TEXT', `Unsupported or malformed camera line in cameras.txt.`);
    }
    const rawParams = parts.slice(4).map(Number);
    if (rawParams.length < spec.numParams || rawParams.slice(0, spec.numParams).some((v) => !Number.isFinite(v))) {
      throw new ColmapParseError('INVALID_COLMAP_TEXT', `Invalid parameter count for ${spec.name} in cameras.txt.`);
    }
    cameras.push(makeCameraRecord(cameraId, spec, width, height, rawParams.slice(0, spec.numParams)));
  }

  return cameras;
}

/**
 * Parses COLMAP binary `images.bin`, safely skipping `num_points2D * 24` bytes per image,
 * and sorts output lexicographically by `name` (neutralizing COLMAP C++ unordered_map order).
 */
export function parseColmapImagesBin(buf: Uint8Array): ColmapImagePose[] {
  if (buf.byteLength < 8) {
    throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Truncated images.bin header.');
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const numImagesBig = view.getBigUint64(0, true);
  if (numImagesBig > MAX_COLMAP_IMAGES) {
    throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Unreasonable image count in images.bin.');
  }
  const numImages = Number(numImagesBig);
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const poses: ColmapImagePose[] = [];
  let offset = 8;

  for (let i = 0; i < numImages; i++) {
    // 4 (image_id) + 32 (qvec) + 24 (tvec) + 4 (camera_id) = 64 bytes fixed prefix
    if (offset + 64 > buf.byteLength) {
      throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Truncated image record header in images.bin.');
    }
    const imageId = view.getUint32(offset, true);
    offset += 4;
    const qw = view.getFloat64(offset, true);
    const qx = view.getFloat64(offset + 8, true);
    const qy = view.getFloat64(offset + 16, true);
    const qz = view.getFloat64(offset + 24, true);
    offset += 32;
    const tx = view.getFloat64(offset, true);
    const ty = view.getFloat64(offset + 8, true);
    const tz = view.getFloat64(offset + 16, true);
    offset += 24;
    const cameraId = view.getUint32(offset, true);
    offset += 4;

    // Read null-terminated UTF-8 image name with strict length bound
    const nameStart = offset;
    let nulIndex = -1;
    const maxNameEnd = Math.min(buf.byteLength, nameStart + MAX_IMAGE_NAME_BYTES);
    for (let j = nameStart; j < maxNameEnd; j++) {
      if (buf[j] === 0) {
        nulIndex = j;
        break;
      }
    }
    if (nulIndex < 0) {
      throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Unterminated image name in images.bin.');
    }
    const name = decoder.decode(buf.subarray(nameStart, nulIndex));
    offset = nulIndex + 1;

    // Skip num_points2D * 24 bytes (x: f64, y: f64, point3D_id: i64)
    if (offset + 8 > buf.byteLength) {
      throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Truncated num_points2D in images.bin.');
    }
    const numPoints2DBig = view.getBigUint64(offset, true);
    offset += 8;
    if (numPoints2DBig > MAX_COLMAP_POINTS2D_PER_IMAGE) {
      throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Unreasonable num_points2D in images.bin.');
    }
    const skipBytes = Number(numPoints2DBig) * 24;
    if (offset + skipBytes > buf.byteLength) {
      throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Truncated points2D array in images.bin.');
    }
    offset += skipBytes;

    const { qvecNorm, positionRdf, forwardRdf } = colmapW2cToRdfPose([qw, qx, qy, qz], [tx, ty, tz]);
    poses.push({
      imageId,
      name,
      cameraId,
      qvec: qvecNorm,
      tvec: [tx, ty, tz],
      positionRdf,
      forwardRdf,
    });
  }

  poses.sort(compareImageNames);
  return poses;
}

/**
 * Parses COLMAP text `images.txt` (preserving 2-line image/points2D pairing even when points2D lines are blank)
 * and sorts output lexicographically by `name`.
 */
export function parseColmapImagesTxt(text: string): ColmapImagePose[] {
  const rawLines = text.split(/\r?\n/);
  const dataLines: string[] = [];
  for (const line of rawLines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('#')) continue;
    dataLines.push(trimmed);
  }

  const poses: ColmapImagePose[] = [];
  let i = 0;
  // Skip leading blank lines before first image entry
  while (i < dataLines.length && dataLines[i] === '') i++;

  while (i < dataLines.length) {
    const metaLine = dataLines[i]!;
    if (metaLine === '') {
      i++;
      continue;
    }
    const parts = metaLine.split(/\s+/);
    if (parts.length < 10) {
      throw new ColmapParseError('INVALID_COLMAP_TEXT', 'Malformed image metadata line in images.txt.');
    }
    const imageId = Number(parts[0]);
    const qw = Number(parts[1]);
    const qx = Number(parts[2]);
    const qy = Number(parts[3]);
    const qz = Number(parts[4]);
    const tx = Number(parts[5]);
    const ty = Number(parts[6]);
    const tz = Number(parts[7]);
    const cameraId = Number(parts[8]);
    const name = parts.slice(9).join(' ');

    if (
      !Number.isInteger(imageId) ||
      !Number.isInteger(cameraId) ||
      !name ||
      [qw, qx, qy, qz, tx, ty, tz].some((v) => !Number.isFinite(v))
    ) {
      throw new ColmapParseError('INVALID_COLMAP_TEXT', 'Invalid numeric field in images.txt.');
    }

    const { qvecNorm, positionRdf, forwardRdf } = colmapW2cToRdfPose([qw, qx, qy, qz], [tx, ty, tz]);
    poses.push({
      imageId,
      name,
      cameraId,
      qvec: qvecNorm,
      tvec: [tx, ty, tz],
      positionRdf,
      forwardRdf,
    });

    // Advance past metadata line AND its paired POINTS2D line (which may be empty)
    i += 2;
  }

  poses.sort(compareImageNames);
  return poses;
}

/** Parses COLMAP binary `points3D.bin`, safely skipping `track_length * 8` bytes per point. */
export function parseColmapPoints3DBin(buf: Uint8Array): ColmapPoint3D[] {
  if (buf.byteLength < 8) {
    throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Truncated points3D.bin header.');
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const numPointsBig = view.getBigUint64(0, true);
  if (numPointsBig > MAX_COLMAP_POINTS3D) {
    throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Unreasonable point count in points3D.bin.');
  }
  const numPoints = Number(numPointsBig);
  const points: ColmapPoint3D[] = [];
  let offset = 8;

  for (let i = 0; i < numPoints; i++) {
    // 8 (id) + 24 (xyz) + 3 (rgb) + 8 (error) + 8 (track_length) = 51 bytes fixed
    if (offset + 51 > buf.byteLength) {
      throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Truncated point record in points3D.bin.');
    }
    const point3DId = Number(view.getBigUint64(offset, true));
    offset += 8;
    const x = view.getFloat64(offset, true);
    const y = view.getFloat64(offset + 8, true);
    const z = view.getFloat64(offset + 16, true);
    offset += 24;
    const r = buf[offset]!;
    const g = buf[offset + 1]!;
    const b = buf[offset + 2]!;
    offset += 3;
    const error = view.getFloat64(offset, true);
    offset += 8;
    const trackLenBig = view.getBigUint64(offset, true);
    offset += 8;

    if (trackLenBig > MAX_COLMAP_TRACK_LEN) {
      throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Unreasonable track_length in points3D.bin.');
    }
    const trackLength = Number(trackLenBig);
    const skipBytes = trackLength * 8;
    if (offset + skipBytes > buf.byteLength) {
      throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Truncated track array in points3D.bin.');
    }
    offset += skipBytes;

    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(error)) {
      throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Non-finite point coordinate in points3D.bin.');
    }
    points.push({
      point3DId,
      positionRdf: [x, y, z],
      rgb: [r, g, b],
      error,
      trackLength,
    });
  }

  return points;
}

export interface SubsampleColmapPointsResult {
  readonly buffer: Buffer;
  readonly originalCount: number;
  readonly keptCount: number;
  readonly subsampled: boolean;
}

/**
 * Deterministically subsamples a binary COLMAP `points3D.bin` payload to `<= maxPoints`
 * using uniform Bresenham striding while copying each kept point record verbatim (preserving
 * point3D_id, xyz, rgb, error, and full track arrays).
 */
export function subsampleColmapPoints3DBin(
  buf: Uint8Array,
  maxPoints: number,
): SubsampleColmapPointsResult {
  if (!Number.isInteger(maxPoints) || maxPoints < 1) {
    throw new ColmapParseError('INVALID_COLMAP_BINARY', 'maxPoints must be a positive integer.');
  }
  if (buf.byteLength < 8) {
    throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Truncated points3D.bin header.');
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const numPointsBig = view.getBigUint64(0, true);
  if (numPointsBig > MAX_COLMAP_POINTS3D) {
    throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Unreasonable point count in points3D.bin.');
  }
  const numPoints = Number(numPointsBig);

  // Validate full binary layout and record byte spans
  const starts = new Uint32Array(numPoints);
  const ends = new Uint32Array(numPoints);
  let offset = 8;
  for (let i = 0; i < numPoints; i++) {
    const recStart = offset;
    if (offset + 51 > buf.byteLength) {
      throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Truncated point record in points3D.bin.');
    }
    const x = view.getFloat64(offset + 8, true);
    const y = view.getFloat64(offset + 16, true);
    const z = view.getFloat64(offset + 24, true);
    const error = view.getFloat64(offset + 35, true);
    const trackLenBig = view.getBigUint64(offset + 43, true);
    offset += 51;
    if (trackLenBig > MAX_COLMAP_TRACK_LEN) {
      throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Unreasonable track_length in points3D.bin.');
    }
    const skipBytes = Number(trackLenBig) * 8;
    if (offset + skipBytes > buf.byteLength) {
      throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Truncated track array in points3D.bin.');
    }
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(error)) {
      throw new ColmapParseError('INVALID_COLMAP_BINARY', 'Non-finite point coordinate in points3D.bin.');
    }
    offset += skipBytes;
    starts[i] = recStart;
    ends[i] = offset;
  }

  if (numPoints <= maxPoints) {
    return {
      buffer: Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength),
      originalCount: numPoints,
      keptCount: numPoints,
      subsampled: false,
    };
  }

  // Deterministic Bresenham uniform striding selects exactly `maxPoints` records across the cloud
  const keptIndices = new Uint32Array(maxPoints);
  let acc = 0;
  let kept = 0;
  let totalOutBytes = 8;
  for (let i = 0; i < numPoints && kept < maxPoints; i++) {
    acc += maxPoints;
    if (acc >= numPoints) {
      acc -= numPoints;
      keptIndices[kept++] = i;
      totalOutBytes += ends[i]! - starts[i]!;
    }
  }

  const out = Buffer.allocUnsafe(totalOutBytes);
  const outView = new DataView(out.buffer, out.byteOffset, out.byteLength);
  outView.setBigUint64(0, BigInt(kept), true);
  let cursor = 8;
  for (let k = 0; k < kept; k++) {
    const idx = keptIndices[k]!;
    const slice = buf.subarray(starts[idx]!, ends[idx]!);
    out.set(slice, cursor);
    cursor += slice.byteLength;
  }

  return {
    buffer: out,
    originalCount: numPoints,
    keptCount: kept,
    subsampled: true,
  };
}

/** Deterministically subsamples a COLMAP text `points3D.txt` payload to `<= maxPoints` data lines. */
export function subsampleColmapPoints3DTxt(
  text: string,
  maxPoints: number,
): { readonly text: string; readonly originalCount: number; readonly keptCount: number; readonly subsampled: boolean } {
  if (!Number.isInteger(maxPoints) || maxPoints < 1) {
    throw new ColmapParseError('INVALID_COLMAP_TEXT', 'maxPoints must be a positive integer.');
  }
  const lines = text.split(/\r?\n/);
  const headers: string[] = [];
  const dataLines: string[] = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#')) headers.push(raw);
    else dataLines.push(raw);
  }
  const numPoints = dataLines.length;
  if (numPoints <= maxPoints) {
    return { text, originalCount: numPoints, keptCount: numPoints, subsampled: false };
  }

  const keptLines: string[] = [];
  let acc = 0;
  for (let i = 0; i < numPoints && keptLines.length < maxPoints; i++) {
    acc += maxPoints;
    if (acc >= numPoints) {
      acc -= numPoints;
      keptLines.push(dataLines[i]!);
    }
  }

  return {
    text: [...headers, ...keptLines].join('\n') + '\n',
    originalCount: numPoints,
    keptCount: keptLines.length,
    subsampled: true,
  };
}

/** Parses COLMAP text `points3D.txt`. */
export function parseColmapPoints3DTxt(text: string): ColmapPoint3D[] {
  const points: ColmapPoint3D[] = [];
  const lines = text.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 8) {
      throw new ColmapParseError('INVALID_COLMAP_TEXT', 'Malformed point line in points3D.txt.');
    }
    const point3DId = Number(parts[0]);
    const x = Number(parts[1]);
    const y = Number(parts[2]);
    const z = Number(parts[3]);
    const r = Number(parts[4]);
    const g = Number(parts[5]);
    const b = Number(parts[6]);
    const error = Number(parts[7]);
    if ([point3DId, x, y, z, r, g, b, error].some((v) => !Number.isFinite(v))) {
      throw new ColmapParseError('INVALID_COLMAP_TEXT', 'Non-finite field in points3D.txt.');
    }
    const trackTokens = parts.length - 8;
    points.push({
      point3DId,
      positionRdf: [x, y, z],
      rgb: [
        Math.max(0, Math.min(255, Math.round(r))),
        Math.max(0, Math.min(255, Math.round(g))),
        Math.max(0, Math.min(255, Math.round(b))),
      ],
      error,
      trackLength: Math.floor(trackTokens / 2),
    });
  }

  return points;
}

const Vec3Schema = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
const Vec4Schema = z.tuple([
  z.number().finite(),
  z.number().finite(),
  z.number().finite(),
  z.number().finite(),
]);

const CapturePoseItemSchema = z.object({
  name: z.string().min(1).max(256).optional(),
  frame: z.union([z.string().min(1).max(256), z.number().int().nonnegative()]).optional(),
  qvec: Vec4Schema.optional(),
  tvec: Vec3Schema.optional(),
  position: Vec3Schema.optional(),
  forward: Vec3Schema.optional(),
  yawDeg: z.number().finite().min(-360).max(360).optional(),
  pitchDeg: z.number().finite().min(-89).max(89).optional(),
  c2w: z
    .union([
      z.array(z.number().finite()).length(16),
      z.array(z.array(z.number().finite()).length(4)).length(4),
    ])
    .optional(),
});

const CaptureJsonSchema = z.object({
  coordSystem: z.enum(['rdf', 'rub']).optional(),
  alreadyWorldSpace: z.boolean().optional(),
  mode: z.enum(['360-room', 'front-hemisphere']).optional(),
  maxYawDeviationDeg: z.number().finite().min(10).max(175).optional(),
  poses: z.array(CapturePoseItemSchema).min(1).max(50_000).optional(),
  cameras: z.array(CapturePoseItemSchema).min(1).max(50_000).optional(),
  frames: z.array(CapturePoseItemSchema).min(1).max(50_000).optional(),
});

/** Parses strict `capture.json` pose sets (supporting qvec/tvec, position/forward, or 4x4 c2w matrices). */
export function parseCaptureJsonPoses(input: unknown): ParsedPoseSet {
  const parsed = CaptureJsonSchema.safeParse(input);
  if (!parsed.success) {
    throw new ColmapParseError('INVALID_CAPTURE_JSON', 'Invalid capture.json pose schema.');
  }
  const data = parsed.data;
  const rawItems = data.poses ?? data.cameras ?? data.frames;
  if (!rawItems || rawItems.length === 0) {
    throw new ColmapParseError('EMPTY_POSE_SET', 'capture.json must contain a non-empty poses, cameras, or frames array.');
  }

  const defaultCoord: 'rdf' | 'rub' = data.coordSystem ?? 'rdf';
  const poses: ParsedPoseEntry[] = [];

  for (let idx = 0; idx < rawItems.length; idx++) {
    const item = rawItems[idx]!;
    const name =
      item.name ??
      (typeof item.frame === 'string'
        ? item.frame
        : typeof item.frame === 'number'
          ? `frame_${String(item.frame).padStart(5, '0')}`
          : `frame_${String(idx).padStart(5, '0')}`);

    if (item.qvec && item.tvec) {
      const { positionRdf, forwardRdf } = colmapW2cToRdfPose(item.qvec, item.tvec);
      poses.push({
        name,
        position: positionRdf,
        forward: forwardRdf,
        coordSystem: 'rdf',
        alreadyWorldSpace: false,
      });
      continue;
    }

    if (item.c2w) {
      const m: number[] = Array.isArray(item.c2w[0])
        ? (item.c2w as number[][]).flat()
        : (item.c2w as number[]);
      // Row-major 4x4 camera-to-world matrix: translation in column 3 (m[3], m[7], m[11])
      // Camera forward axis is +Z_cam (column 2: m[2], m[6], m[10]) in RDF, or -Z_cam in RUB
      const px = m[3]!;
      const py = m[7]!;
      const pz = m[11]!;
      const zSign = defaultCoord === 'rub' ? -1 : 1;
      const fx = zSign * m[2]!;
      const fy = zSign * m[6]!;
      const fz = zSign * m[10]!;
      const fLen = Math.hypot(fx, fy, fz);
      if (fLen < 1e-8) {
        throw new ColmapParseError('INVALID_CAPTURE_JSON', `Degenerate c2w forward axis at pose index ${idx}.`);
      }
      poses.push({
        name,
        position: [px, py, pz],
        forward: [fx / fLen, fy / fLen, fz / fLen],
        coordSystem: defaultCoord,
        alreadyWorldSpace: Boolean(data.alreadyWorldSpace),
      });
      continue;
    }

    if (item.position) {
      let forward: [number, number, number];
      if (item.forward) {
        const fLen = Math.hypot(item.forward[0], item.forward[1], item.forward[2]);
        if (fLen < 1e-8) {
          throw new ColmapParseError('INVALID_CAPTURE_JSON', `Degenerate forward vector at pose index ${idx}.`);
        }
        forward = [item.forward[0] / fLen, item.forward[1] / fLen, item.forward[2] / fLen];
      } else if (item.yawDeg !== undefined) {
        const fwdRub = forwardFromYawPitch(item.yawDeg, item.pitchDeg ?? 0);
        forward = defaultCoord === 'rdf' ? [fwdRub[0], -fwdRub[1], -fwdRub[2]] : fwdRub;
      } else {
        forward = defaultCoord === 'rdf' ? [0, 0, 1] : [0, 0, -1];
      }
      poses.push({
        name,
        position: [item.position[0], item.position[1], item.position[2]],
        forward,
        coordSystem: defaultCoord,
        alreadyWorldSpace: Boolean(data.alreadyWorldSpace),
      });
      continue;
    }

    throw new ColmapParseError(
      'INVALID_CAPTURE_JSON',
      `Pose entry ${idx} must provide (qvec + tvec), c2w, or position.`,
    );
  }

  // Sort deterministically when entries carry explicit names
  if (rawItems.every((it) => typeof it.name === 'string' && it.name.length > 0)) {
    poses.sort(compareImageNames);
  }

  return {
    format: 'capture-json',
    poses,
    modeOverride: data.mode,
    maxYawDeviationDegOverride: data.maxYawDeviationDeg,
  };
}

/**
 * Auto-detects and parses raw pose bytes (`images.bin`, `images.txt`, or `capture.json`).
 */
export function parsePosePayload(
  buf: Uint8Array,
  opts?: { contentType?: string; filename?: string },
): ParsedPoseSet {
  if (buf.byteLength === 0) {
    throw new ColmapParseError('EMPTY_POSE_SET', 'Empty pose payload.');
  }
  if (buf.byteLength > POSE_IMPORT_MAX_BYTES) {
    throw new ColmapParseError('PAYLOAD_TOO_LARGE', 'Pose payload exceeds 16 MiB limit.');
  }

  const ct = (opts?.contentType ?? '').toLowerCase();
  const fname = (opts?.filename ?? '').toLowerCase();

  const looksLikeJson = (): boolean => {
    if (ct.includes('application/json') || fname.endsWith('.json')) return true;
    for (let i = 0; i < Math.min(buf.byteLength, 64); i++) {
      const b = buf[i]!;
      if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) continue;
      return b === 0x7b; // '{'
    }
    return false;
  };

  if (looksLikeJson()) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(new TextDecoder('utf-8').decode(buf));
    } catch {
      throw new ColmapParseError('INVALID_CAPTURE_JSON', 'Malformed JSON in capture pose upload.');
    }
    return parseCaptureJsonPoses(parsedJson);
  }

  const isExplicitBin = fname.endsWith('.bin');
  const isExplicitTxt = fname.endsWith('.txt') || ct.includes('text/plain');

  if (isExplicitTxt && !isExplicitBin) {
    const text = new TextDecoder('utf-8').decode(buf);
    const images = parseColmapImagesTxt(text);
    if (images.length === 0) {
      throw new ColmapParseError('EMPTY_POSE_SET', 'images.txt contained zero registered camera poses.');
    }
    return {
      format: 'colmap-images-txt',
      poses: images.map((im) => ({
        name: im.name,
        position: im.positionRdf,
        forward: im.forwardRdf,
        coordSystem: 'rdf',
      })),
    };
  }

  // Binary vs text heuristic when filename/MIME is generic application/octet-stream
  if (!isExplicitBin) {
    // Check if the first 256 bytes are printable ASCII / whitespace / '#' without NUL bytes
    const sampleLen = Math.min(buf.byteLength, 256);
    let hasNul = false;
    let printableCount = 0;
    for (let i = 0; i < sampleLen; i++) {
      const b = buf[i]!;
      if (b === 0) {
        hasNul = true;
        break;
      }
      if (b === 9 || b === 10 || b === 13 || (b >= 32 && b <= 126)) {
        printableCount++;
      }
    }
    if (!hasNul && printableCount === sampleLen) {
      const text = new TextDecoder('utf-8').decode(buf);
      const images = parseColmapImagesTxt(text);
      if (images.length > 0) {
        return {
          format: 'colmap-images-txt',
          poses: images.map((im) => ({
            name: im.name,
            position: im.positionRdf,
            forward: im.forwardRdf,
            coordSystem: 'rdf',
          })),
        };
      }
    }
  }

  const images = parseColmapImagesBin(buf);
  if (images.length === 0) {
    throw new ColmapParseError('EMPTY_POSE_SET', 'images.bin contained zero registered camera poses.');
  }
  return {
    format: 'colmap-images-bin',
    poses: images.map((im) => ({
      name: im.name,
      position: im.positionRdf,
      forward: im.forwardRdf,
      coordSystem: 'rdf',
    })),
  };
}

function mulVec3Mat3(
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

export interface DeriveCaptureEnvelopeOptions {
  /** Stored format of the room's baked splat ('spz' already baked C=diag(1,-1,-1); 'ply' stays raw RDF). */
  storedFormat: SplatFormat;
  /** Current room BakedSplatRef.transform (if any). */
  transform?: Partial<SplatTransform> | null;
  /** Optional explicit mode override (e.g. from capture.json). */
  modeOverride?: '360-room' | 'front-hemisphere';
  /** Optional explicit maxYawDeviationDeg override. */
  maxYawDeviationDegOverride?: number;
}

export interface DeriveCaptureEnvelopeResult {
  captureEnvelope: CaptureEnvelope;
  importedCameraCount: number;
  camera0Name: string;
  yawSpanDeg: number;
}

/**
 * Projects parsed COLMAP / capture.json camera poses into Charter Worlds world space (RUB),
 * applying `C = diag(1, -1, -1)` for RDF->SPZ (identity for RDF->PLY) followed by
 * `composeSplatModelMatrix(transform)` and `composeSplatRotationMatrix3(transform)`,
 * derives `camera0Pose` + `arcBoundsRub`, and classifies `front-hemisphere` vs `360-room`.
 */
export function deriveCaptureEnvelopeFromPoses(
  poses: readonly ParsedPoseEntry[],
  opts: DeriveCaptureEnvelopeOptions,
): DeriveCaptureEnvelopeResult {
  if (poses.length === 0) {
    throw new ColmapParseError('EMPTY_POSE_SET', 'Cannot derive capture envelope from zero camera poses.');
  }

  const mModel = composeSplatModelMatrix(opts.transform);
  const rModel = composeSplatRotationMatrix3(opts.transform);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  const worldPoses: Array<{
    name: string;
    position: [number, number, number];
    yawDeg: number;
  }> = [];

  for (const pose of poses) {
    let worldPos: [number, number, number];
    let worldFwd: [number, number, number];

    if (pose.alreadyWorldSpace) {
      worldPos = [pose.position[0], pose.position[1], pose.position[2]];
      worldFwd = [pose.forward[0], pose.forward[1], pose.forward[2]];
    } else {
      // Apply C = diag(1, -1, -1) ONLY when transforming RDF poses into a stored SPZ (RUB) asset.
      // When storedFormat === 'ply', raw vertices remain RDF and `transform.preset` handles basis rotation.
      const applyRdfToRub = pose.coordSystem === 'rdf' && opts.storedFormat === 'spz';
      const assetPos: [number, number, number] = applyRdfToRub
        ? [pose.position[0], -pose.position[1], -pose.position[2]]
        : [pose.position[0], pose.position[1], pose.position[2]];
      const assetFwd: [number, number, number] = applyRdfToRub
        ? [pose.forward[0], -pose.forward[1], -pose.forward[2]]
        : [pose.forward[0], pose.forward[1], pose.forward[2]];

      worldPos = transformPointMat4(mModel, assetPos);
      worldFwd = mulVec3Mat3(rModel, assetFwd);
    }

    const [wx, wy, wz] = worldPos;
    if (wx < minX) minX = wx;
    if (wy < minY) minY = wy;
    if (wz < minZ) minZ = wz;
    if (wx > maxX) maxX = wx;
    if (wy > maxY) maxY = wy;
    if (wz > maxZ) maxZ = wz;

    const { yawDeg } = yawPitchFromForward(worldFwd);
    worldPoses.push({
      name: pose.name,
      position: worldPos,
      yawDeg,
    });
  }

  const arcBoundsRub: CaptureArcBounds = {
    min: [roundTo(minX, 4), roundTo(minY, 4), roundTo(minZ, 4)],
    max: [roundTo(maxX, 4), roundTo(maxY, 4), roundTo(maxZ, 4)],
  };

  const cam0 = worldPoses[0]!;
  let minDelta = 0;
  let maxDelta = 0;
  let maxAbsDelta = 0;
  for (const wp of worldPoses) {
    const d = normalizeAngleDeg(wp.yawDeg - cam0.yawDeg);
    if (d < minDelta) minDelta = d;
    if (d > maxDelta) maxDelta = d;
    if (Math.abs(d) > maxAbsDelta) maxAbsDelta = Math.abs(d);
  }
  const yawSpanDeg = roundTo(maxDelta - minDelta, 1);

  const mode: '360-room' | 'front-hemisphere' =
    opts.modeOverride ?? (yawSpanDeg <= 135 ? 'front-hemisphere' : '360-room');

  const moveRadiusMeters = deriveMoveRadiusFromArcBounds(arcBoundsRub);
  const camera0Pose = {
    position: [
      roundTo(cam0.position[0], 3),
      roundTo(cam0.position[1], 3),
      roundTo(cam0.position[2], 3),
    ] as [number, number, number],
    yawDeg: roundTo(cam0.yawDeg, 1),
    moveRadiusMeters,
  };

  const captureEnvelope: CaptureEnvelope =
    mode === 'front-hemisphere'
      ? {
          mode: 'front-hemisphere',
          camera0Pose,
          arcBoundsRub,
          maxYawDeviationDeg:
            opts.maxYawDeviationDegOverride !== undefined
              ? Math.max(10, Math.min(175, Math.round(opts.maxYawDeviationDegOverride)))
              : Math.min(90, Math.max(DEFAULT_FRONT_HEMISPHERE_YAW_DEG, Math.ceil(maxAbsDelta + 15))),
          lockYawToEnvelope: true,
        }
      : {
          mode: '360-room',
          camera0Pose,
          arcBoundsRub,
          lockYawToEnvelope: false,
        };

  return {
    captureEnvelope,
    importedCameraCount: worldPoses.length,
    camera0Name: cam0.name,
    yawSpanDeg,
  };
}
