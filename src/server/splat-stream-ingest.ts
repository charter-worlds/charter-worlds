// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/splat-stream-ingest.ts
// Strictly server/CLI-only streaming SH0-compacting .ply ingestor (0 bytes in dist/player/).
// Accepts raw binary-LE .ply uploads up to 256 MiB without full-file buffering, strips f_rest_*
// on the fly using progressive typed-array slabs, applies canonical RDF -> RUB (C = diag(1,-1,-1))
// axis normalization, and compacts to canonical Niantic .spz v3.

import type { Readable } from 'node:stream';
import {
  SH_C0,
  SPLAT_MAX_BYTES,
  SPLAT_MAX_GAUSSIANS,
  buildOpacityDecimationPlan,
  decodePlySplat,
  isGzipBytes,
  isPlyBytes,
  isRawSpzBytes,
  isZstdBytes,
  type DecodedSplatCloud,
  type SplatFormat,
} from '../shared/splat-codec.js';
import type { SplatTransform } from '../shared/splat-math.js';
import { encodeBakedSpzV3Async } from './splat-baker.js';

export const RAW_PLY_INGEST_MAX_BYTES = 256 * 1024 * 1024; // 256 MiB streaming binary-LE .ply ingest cap
export const ASCII_PLY_INGEST_MAX_BYTES = 32 * 1024 * 1024; // 32 MiB ASCII .ply fallback cap
export const PLY_HEADER_MAX_BYTES = 16 * 1024; // 16 KiB header scan bound
export const COMPACT_AUTO_PLY_THRESHOLD_BYTES = 32 * 1024 * 1024; // Auto-compact .ply > 32 MiB (or shDegree > 0)
export const INITIAL_SLAB_VERTICES = 262_144;
export const DEFAULT_STREAM_TIMEOUT_MS = 30_000;

export type SplatCompactMode = 'auto' | 'spz' | 'keep-ply';

export type SplatIngestErrorCode =
  | 'PAYLOAD_TOO_LARGE'
  | 'INVALID_PLY_VARIABLE_STRIDE'
  | 'INVALID_SPLAT'
  | 'INGEST_BUSY'
  | 'INGEST_TIMEOUT';

export class SplatIngestError extends Error {
  readonly code: SplatIngestErrorCode;
  readonly statusCode: number;

  constructor(code: SplatIngestErrorCode, message: string) {
    super(message);
    this.name = 'SplatIngestError';
    this.code = code;
    this.statusCode =
      code === 'PAYLOAD_TOO_LARGE'
        ? 413
        : code === 'INGEST_BUSY'
          ? 429
          : code === 'INGEST_TIMEOUT'
            ? 408
            : 400;
  }
}

export interface SplatIngestReport {
  readonly originalFormat: SplatFormat;
  readonly originalBytes: number;
  readonly storedFormat: SplatFormat;
  readonly storedBytes: number;
  readonly shDegreeIn: number;
  readonly shDegreeOut: number;
  readonly compressionRatio: number;
  readonly compacted: boolean;
  readonly axisNormalized: 'rdf-to-rub' | 'unchanged';
}

export interface StreamingPlyProperty {
  readonly name: string;
  readonly type: string;
  readonly offset: number;
  readonly size: number;
}

export interface StreamingPlyHeader {
  readonly vertexCount: number;
  readonly headerEndOffset: number;
  readonly isAscii: boolean;
  readonly vertexStride: number;
  readonly requiredVertexBytes: number;
  readonly shDegreeIn: number;
  readonly restPropertyCount: number;
  readonly properties: readonly StreamingPlyProperty[];
}

export interface SplatIngestMutex {
  tryAcquire(): boolean;
  release(): void;
  isBusy(): boolean;
}

export function createSplatIngestMutex(): SplatIngestMutex {
  let busy = false;
  return {
    tryAcquire(): boolean {
      if (busy) return false;
      busy = true;
      return true;
    },
    release(): void {
      busy = false;
    },
    isBusy(): boolean {
      return busy;
    },
  };
}

export function parseCompactMode(raw: string | null | undefined): SplatCompactMode {
  if (raw === 'spz' || raw === 'keep-ply' || raw === 'auto') {
    return raw;
  }
  return 'auto';
}

const PLY_TYPE_SIZES: Readonly<Record<string, number>> = Object.freeze({
  char: 1,
  int8: 1,
  uchar: 1,
  uint8: 1,
  short: 2,
  int16: 2,
  ushort: 2,
  uint16: 2,
  int: 4,
  int32: 4,
  uint: 4,
  uint32: 4,
  float: 4,
  float32: 4,
  double: 8,
  float64: 8,
});

const END_HEADER_LF = Buffer.from('end_header\n', 'ascii');
const END_HEADER_CRLF = Buffer.from('end_header\r\n', 'ascii');

function finiteOr(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function sigmoid(x: number): number {
  if (!Number.isFinite(x)) {
    return x === Infinity ? 1 : 0;
  }
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

function sanitizePlyScale(rawLogScale: number): number {
  if (!Number.isFinite(rawLogScale)) return 0.05;
  const linear = Math.exp(rawLogScale);
  if (!Number.isFinite(linear)) return rawLogScale > 0 ? 25.0 : 1e-5;
  return Math.min(25.0, Math.max(1e-5, linear));
}

function readPlyScalar(view: DataView, offset: number, type: string): number {
  switch (type) {
    case 'float':
    case 'float32':
      return view.getFloat32(offset, true);
    case 'double':
    case 'float64':
      return view.getFloat64(offset, true);
    case 'uchar':
    case 'uint8':
      return view.getUint8(offset);
    case 'char':
    case 'int8':
      return view.getInt8(offset);
    case 'ushort':
    case 'uint16':
      return view.getUint16(offset, true);
    case 'short':
    case 'int16':
      return view.getInt16(offset, true);
    case 'uint':
    case 'uint32':
      return view.getUint32(offset, true);
    case 'int':
    case 'int32':
      return view.getInt32(offset, true);
    default:
      return 0;
  }
}

/** Splits a single ASCII header line on spaces/tabs without using regular expressions. */
function splitAsciiTokens(rawLine: string): string[] {
  const tokens: string[] = [];
  let start = -1;
  for (let i = 0; i < rawLine.length; i++) {
    const c = rawLine.charCodeAt(i);
    const isWs = c === 0x20 || c === 0x09 || c === 0x0d;
    if (isWs) {
      if (start >= 0) {
        tokens.push(rawLine.slice(start, i));
        start = -1;
      }
    } else if (start < 0) {
      start = i;
    }
  }
  if (start >= 0) {
    tokens.push(rawLine.slice(start));
  }
  return tokens;
}

/** Zero-regex search for line-aligned `end_header\n` or `end_header\r\n` within first 16 KiB. */
function findEndHeaderMarker(buf: Buffer): { markerIndex: number; headerEndOffset: number } | null {
  const limit = Math.min(buf.byteLength, PLY_HEADER_MAX_BYTES);
  const window = limit === buf.byteLength ? buf : buf.subarray(0, limit);

  let searchFrom = 0;
  while (searchFrom < window.byteLength) {
    const lfIdx = window.indexOf(END_HEADER_LF, searchFrom);
    const crlfIdx = window.indexOf(END_HEADER_CRLF, searchFrom);

    let idx: number;
    let markerLen: number;
    if (lfIdx >= 0 && (crlfIdx < 0 || lfIdx < crlfIdx)) {
      idx = lfIdx;
      markerLen = END_HEADER_LF.byteLength;
    } else if (crlfIdx >= 0) {
      idx = crlfIdx;
      markerLen = END_HEADER_CRLF.byteLength;
    } else {
      return null;
    }

    // Require `end_header` to begin on a line boundary (not inside a comment)
    if (idx === 0 || window[idx - 1] === 0x0a) {
      return { markerIndex: idx, headerEndOffset: idx + markerLen };
    }
    searchFrom = idx + 1;
  }
  return null;
}

function parseStrictNonNegativeInt(token: string | undefined): number {
  if (!token || token.length === 0 || token.length > 12) return -1;
  let val = 0;
  for (let i = 0; i < token.length; i++) {
    const code = token.charCodeAt(i);
    if (code < 0x30 || code > 0x39) return -1;
    val = val * 10 + (code - 0x30);
  }
  return val;
}

export interface ParseStreamingPlyHeaderOptions {
  readonly declaredContentLength?: number;
  readonly maxPlyBytes?: number;
}

/**
 * Zero-regex streaming PLY header parser (strictly bounded to first 16 KiB).
 * Returns `null` when `end_header` has not arrived yet and buffer is under 16 KiB.
 * Rejects `property list` inside `element vertex`, missing x/y/z, and spoofed vertex counts
 * BEFORE any vertex slab allocation occurs.
 */
export function parseStreamingPlyHeader(
  bytes: Uint8Array,
  options: ParseStreamingPlyHeaderOptions = {},
): StreamingPlyHeader | null {
  const maxPlyBytes = options.maxPlyBytes ?? RAW_PLY_INGEST_MAX_BYTES;
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (buf.byteLength >= 4 && !isPlyBytes(buf)) {
    throw new SplatIngestError('INVALID_SPLAT', 'Invalid PLY file: missing "ply" magic header');
  }

  const marker = findEndHeaderMarker(buf);
  if (!marker) {
    if (buf.byteLength >= PLY_HEADER_MAX_BYTES) {
      throw new SplatIngestError(
        'INVALID_SPLAT',
        `Invalid PLY file: end_header marker not found within first ${PLY_HEADER_MAX_BYTES} bytes`,
      );
    }
    return null;
  }

  if (!isPlyBytes(buf)) {
    throw new SplatIngestError('INVALID_SPLAT', 'Invalid PLY file: missing "ply" magic header');
  }

  const headerText = buf.subarray(0, marker.markerIndex).toString('ascii');
  const rawLines = headerText.split('\n');

  let formatSeen = false;
  let isAscii = false;
  let inVertexElement = false;
  let vertexElementSeen = false;
  let vertexCount = 0;
  let offset = 0;
  let restPropertyCount = 0;
  const properties: StreamingPlyProperty[] = [];

  for (const rawLine of rawLines) {
    const tokens = splitAsciiTokens(rawLine);
    if (tokens.length === 0) continue;
    const kw = tokens[0]!;
    if (kw === 'ply' || kw === 'comment' || kw === 'obj_info') continue;

    if (kw === 'format') {
      formatSeen = true;
      if (tokens[1] === 'ascii') {
        isAscii = true;
      } else if (tokens[1] === 'binary_little_endian') {
        isAscii = false;
      } else {
        throw new SplatIngestError(
          'INVALID_SPLAT',
          `Unsupported PLY format "${tokens[1] ?? 'unknown'}" (expected binary_little_endian or ascii)`,
        );
      }
    } else if (kw === 'element') {
      if (tokens[1] === 'vertex') {
        if (vertexElementSeen) {
          throw new SplatIngestError('INVALID_SPLAT', 'Duplicate PLY vertex element declaration');
        }
        vertexElementSeen = true;
        inVertexElement = true;
        vertexCount = parseStrictNonNegativeInt(tokens[2]);
      } else {
        inVertexElement = false;
      }
    } else if (kw === 'property' && inVertexElement) {
      if (tokens[1] === 'list') {
        throw new SplatIngestError(
          'INVALID_PLY_VARIABLE_STRIDE',
          'Variable-stride list property is not supported inside PLY element vertex',
        );
      }
      const pType = tokens[1] ?? '';
      const pName = tokens[2] ?? '';
      const size = PLY_TYPE_SIZES[pType];
      if (!size || !pName) {
        throw new SplatIngestError('INVALID_SPLAT', `Unsupported PLY vertex property "${pType} ${pName}"`);
      }
      if (pName.startsWith('f_rest_')) {
        restPropertyCount++;
      }
      properties.push({ name: pName, type: pType, offset, size });
      offset += size;
    }
  }

  if (!formatSeen) {
    throw new SplatIngestError('INVALID_SPLAT', 'Invalid PLY file: missing format declaration');
  }
  if (!vertexElementSeen || vertexCount <= 0) {
    throw new SplatIngestError('INVALID_SPLAT', 'Invalid PLY file: vertex count must be a positive integer');
  }
  if (vertexCount > SPLAT_MAX_GAUSSIANS) {
    throw new SplatIngestError(
      'INVALID_SPLAT',
      `PLY vertex count ${vertexCount.toLocaleString()} exceeds ${SPLAT_MAX_GAUSSIANS.toLocaleString()} safety limit`,
    );
  }

  let hasX = false;
  let hasY = false;
  let hasZ = false;
  for (const p of properties) {
    if (p.name === 'x') hasX = true;
    else if (p.name === 'y') hasY = true;
    else if (p.name === 'z') hasZ = true;
  }
  if (!hasX || !hasY || !hasZ) {
    throw new SplatIngestError('INVALID_SPLAT', 'Invalid PLY file: vertex element must declare x, y, z');
  }

  const shDegreeIn =
    restPropertyCount >= 45 ? 3 : restPropertyCount >= 24 ? 2 : restPropertyCount > 0 ? 1 : 0;
  const requiredVertexBytes = isAscii ? marker.headerEndOffset : marker.headerEndOffset + vertexCount * offset;

  if (!isAscii) {
    if (!Number.isSafeInteger(requiredVertexBytes) || requiredVertexBytes > maxPlyBytes) {
      throw new SplatIngestError(
        'INVALID_SPLAT',
        `Declared PLY vertex payload (${requiredVertexBytes} bytes) exceeds ${Math.round(maxPlyBytes / (1024 * 1024))} MiB streaming limit`,
      );
    }
    const declared = options.declaredContentLength;
    if (
      declared !== undefined &&
      Number.isFinite(declared) &&
      declared >= 0 &&
      requiredVertexBytes > declared
    ) {
      throw new SplatIngestError(
        'INVALID_SPLAT',
        `Declared PLY vertex payload (${requiredVertexBytes} bytes) exceeds Content-Length (${declared} bytes)`,
      );
    }
  }

  return {
    vertexCount,
    headerEndOffset: marker.headerEndOffset,
    isAscii,
    vertexStride: offset,
    requiredVertexBytes,
    shDegreeIn,
    restPropertyCount,
    properties,
  };
}

/**
 * Applies canonical proper SO(3) involution `C = diag(1, -1, -1)` (`det = +1`) in place:
 *   `pos_rub = (x, -y, -z)`
 *   `quat_rub = (w, x, -y, -z)`
 * Maps Inria/COLMAP/Brush RDF (`+X R, +Y D, +Z F`) to canonical Charter Worlds / SPZ v3 RUB (`+X R, +Y U, -Z F`).
 */
export function applyRdfToRubInPlace(cloud: DecodedSplatCloud): DecodedSplatCloud {
  const n = cloud.count;
  const pos = cloud.positions;
  const rot = cloud.rotations;
  for (let i = 0; i < n; i++) {
    pos[i * 3 + 1] = -pos[i * 3 + 1]!;
    pos[i * 3 + 2] = -pos[i * 3 + 2]!;
    rot[i * 4 + 2] = -rot[i * 4 + 2]!;
    rot[i * 4 + 3] = -rot[i * 4 + 3]!;
  }
  const [minX, minY, minZ] = cloud.boundsMin;
  const [maxX, maxY, maxZ] = cloud.boundsMax;
  return {
    ...cloud,
    boundsMin: [minX, -maxY, -maxZ],
    boundsMax: [maxX, -minY, -minZ],
  };
}

/**
 * Deterministically clamps a decoded cloud to `<= maxSplats` using the shared O(N) opacity-histogram
 * + Bresenham boundary-striding decimation plan. Returns `cloud` unchanged when already within cap.
 */
export function decimateCloudToMaxSplats(
  cloud: DecodedSplatCloud,
  maxSplats: number,
): DecodedSplatCloud {
  if (!Number.isInteger(maxSplats) || maxSplats < 1 || cloud.count <= maxSplats) {
    return cloud;
  }
  const n = cloud.count;
  const plan = buildOpacityDecimationPlan(n, { maxSplats }, (i) => cloud.colors[i * 4 + 3]!);
  const outCount = plan.outCount;
  const positions = new Float32Array(outCount * 3);
  const scales = new Float32Array(outCount * 3);
  const rotations = new Float32Array(outCount * 4);
  const colors = new Uint8Array(outCount * 4);

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  let outIdx = 0;
  let bresenhamAcc = 0;
  let cutoffTaken = 0;
  for (let i = 0; i < n && outIdx < outCount; i++) {
    const alphaByte = cloud.colors[i * 4 + 3]!;
    if (alphaByte < plan.cutoffAlpha) continue;
    if (plan.cutoffTotal > 0 && alphaByte === plan.cutoffAlpha) {
      if (cutoffTaken >= plan.cutoffKeep) continue;
      bresenhamAcc += plan.cutoffKeep;
      if (bresenhamAcc < plan.cutoffTotal) continue;
      bresenhamAcc -= plan.cutoffTotal;
      cutoffTaken++;
    }

    const x = cloud.positions[i * 3]!;
    const y = cloud.positions[i * 3 + 1]!;
    const z = cloud.positions[i * 3 + 2]!;
    positions[outIdx * 3] = x;
    positions[outIdx * 3 + 1] = y;
    positions[outIdx * 3 + 2] = z;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;

    scales[outIdx * 3] = cloud.scales[i * 3]!;
    scales[outIdx * 3 + 1] = cloud.scales[i * 3 + 1]!;
    scales[outIdx * 3 + 2] = cloud.scales[i * 3 + 2]!;

    rotations[outIdx * 4] = cloud.rotations[i * 4]!;
    rotations[outIdx * 4 + 1] = cloud.rotations[i * 4 + 1]!;
    rotations[outIdx * 4 + 2] = cloud.rotations[i * 4 + 2]!;
    rotations[outIdx * 4 + 3] = cloud.rotations[i * 4 + 3]!;

    colors[outIdx * 4] = cloud.colors[i * 4]!;
    colors[outIdx * 4 + 1] = cloud.colors[i * 4 + 1]!;
    colors[outIdx * 4 + 2] = cloud.colors[i * 4 + 2]!;
    colors[outIdx * 4 + 3] = alphaByte;
    outIdx++;
  }

  return {
    ...cloud,
    count: outIdx,
    originalCount: cloud.originalCount ?? n,
    positions: outIdx === outCount ? positions : positions.subarray(0, outIdx * 3),
    scales: outIdx === outCount ? scales : scales.subarray(0, outIdx * 3),
    rotations: outIdx === outCount ? rotations : rotations.subarray(0, outIdx * 4),
    colors: outIdx === outCount ? colors : colors.subarray(0, outIdx * 4),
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
}

export interface PlyStreamIngestorOptions {
  readonly declaredContentLength?: number;
  readonly maxPlyBytes?: number;
  readonly initialSlabVertices?: number;
  readonly onHeader?: (header: StreamingPlyHeader) => void;
}

export interface PlyStreamIngestResult {
  readonly header: StreamingPlyHeader;
  readonly cloud: DecodedSplatCloud;
  readonly totalBytesRead: number;
  readonly peakSlabCapacity: number;
}

export interface PlyStreamIngestor {
  push(chunk: Uint8Array): void;
  finish(): PlyStreamIngestResult;
  getHeader(): StreamingPlyHeader | null;
  getVerticesParsed(): number;
  getPeakSlabCapacity(): number;
}

/**
 * Progressive-slab streaming binary-LE `.ply` SH0 decoder.
 * Discards `f_rest_*` on the fly, never buffers the raw file, and allocates typed arrays lazily
 * starting at `min(vertexCount, 262_144)` and doubling (`2x`) only as vertex bytes arrive.
 */
export function createPlyStreamIngestor(options: PlyStreamIngestorOptions = {}): PlyStreamIngestor {
  const maxPlyBytes = options.maxPlyBytes ?? RAW_PLY_INGEST_MAX_BYTES;
  const initialSlabMax = Math.max(1, options.initialSlabVertices ?? INITIAL_SLAB_VERTICES);

  let headerAcc: Buffer = Buffer.alloc(0);
  let header: StreamingPlyHeader | null = null;
  let totalBytesRead = 0;
  let verticesParsed = 0;
  let capacity = 0;
  let peakSlabCapacity = 0;

  // Property lookup bindings initialized once header is parsed
  let stride = 0;
  let px!: StreamingPlyProperty;
  let py!: StreamingPlyProperty;
  let pz!: StreamingPlyProperty;
  let ps0: StreamingPlyProperty | undefined;
  let ps1: StreamingPlyProperty | undefined;
  let ps2: StreamingPlyProperty | undefined;
  let pr0: StreamingPlyProperty | undefined;
  let pr1: StreamingPlyProperty | undefined;
  let pr2: StreamingPlyProperty | undefined;
  let pr3: StreamingPlyProperty | undefined;
  let pOp: StreamingPlyProperty | undefined;
  let pDc0: StreamingPlyProperty | undefined;
  let pDc1: StreamingPlyProperty | undefined;
  let pDc2: StreamingPlyProperty | undefined;
  let pRed: StreamingPlyProperty | undefined;
  let pGreen: StreamingPlyProperty | undefined;
  let pBlue: StreamingPlyProperty | undefined;
  let pAlpha: StreamingPlyProperty | undefined;
  let alphaDiv = 1;
  let rgbDiv = 1;

  // Progressive SH0 output slabs (lazily allocated when first complete vertex arrives)
  let positions: Float32Array | null = null;
  let scales: Float32Array | null = null;
  let rotations: Float32Array | null = null;
  let colors: Uint8Array | null = null;

  // Tiny scratch buffer (<= vertexStride bytes) for rows split across chunk boundaries
  let carryBuf: Buffer | null = null;
  let carryLen = 0;

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const ensureCapacity = (needed: number) => {
    if (!header) return;
    if (capacity >= needed) return;
    let nextCap = capacity === 0 ? Math.min(header.vertexCount, initialSlabMax) : capacity;
    while (nextCap < needed) {
      nextCap = Math.min(header.vertexCount, nextCap * 2);
    }

    const nextPos = new Float32Array(nextCap * 3);
    const nextScales = new Float32Array(nextCap * 3);
    const nextRots = new Float32Array(nextCap * 4);
    const nextColors = new Uint8Array(nextCap * 4);

    if (positions && scales && rotations && colors && verticesParsed > 0) {
      nextPos.set(positions.subarray(0, verticesParsed * 3));
      nextScales.set(scales.subarray(0, verticesParsed * 3));
      nextRots.set(rotations.subarray(0, verticesParsed * 4));
      nextColors.set(colors.subarray(0, verticesParsed * 4));
    }

    positions = nextPos;
    scales = nextScales;
    rotations = nextRots;
    colors = nextColors;
    capacity = nextCap;
    if (capacity > peakSlabCapacity) peakSlabCapacity = capacity;
  };

  const decodeSingleRow = (view: DataView, base: number) => {
    const outIdx = verticesParsed;
    ensureCapacity(outIdx + 1);

    const x = finiteOr(readPlyScalar(view, base + px.offset, px.type), 0);
    const y = finiteOr(readPlyScalar(view, base + py.offset, py.type), 0);
    const z = finiteOr(readPlyScalar(view, base + pz.offset, pz.type), 0);
    positions![outIdx * 3] = x;
    positions![outIdx * 3 + 1] = y;
    positions![outIdx * 3 + 2] = z;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;

    scales![outIdx * 3] = ps0
      ? sanitizePlyScale(readPlyScalar(view, base + ps0.offset, ps0.type))
      : 0.05;
    scales![outIdx * 3 + 1] = ps1
      ? sanitizePlyScale(readPlyScalar(view, base + ps1.offset, ps1.type))
      : 0.05;
    scales![outIdx * 3 + 2] = ps2
      ? sanitizePlyScale(readPlyScalar(view, base + ps2.offset, ps2.type))
      : 0.05;

    const rw = pr0 ? finiteOr(readPlyScalar(view, base + pr0.offset, pr0.type), 1) : 1;
    const rx = pr1 ? finiteOr(readPlyScalar(view, base + pr1.offset, pr1.type), 0) : 0;
    const ry = pr2 ? finiteOr(readPlyScalar(view, base + pr2.offset, pr2.type), 0) : 0;
    const rz = pr3 ? finiteOr(readPlyScalar(view, base + pr3.offset, pr3.type), 0) : 0;
    const len = Math.hypot(rw, rx, ry, rz);
    if (Number.isFinite(len) && len > 0) {
      rotations![outIdx * 4] = rw / len;
      rotations![outIdx * 4 + 1] = rx / len;
      rotations![outIdx * 4 + 2] = ry / len;
      rotations![outIdx * 4 + 3] = rz / len;
    } else {
      rotations![outIdx * 4] = 1;
      rotations![outIdx * 4 + 1] = 0;
      rotations![outIdx * 4 + 2] = 0;
      rotations![outIdx * 4 + 3] = 0;
    }

    let r = 0.7;
    let g = 0.7;
    let b = 0.7;
    if (pDc0 && pDc1 && pDc2) {
      r = clamp01(0.5 + SH_C0 * finiteOr(readPlyScalar(view, base + pDc0.offset, pDc0.type), 0));
      g = clamp01(0.5 + SH_C0 * finiteOr(readPlyScalar(view, base + pDc1.offset, pDc1.type), 0));
      b = clamp01(0.5 + SH_C0 * finiteOr(readPlyScalar(view, base + pDc2.offset, pDc2.type), 0));
    } else if (pRed && pGreen && pBlue) {
      r = clamp01(finiteOr(readPlyScalar(view, base + pRed.offset, pRed.type), 0) / rgbDiv);
      g = clamp01(finiteOr(readPlyScalar(view, base + pGreen.offset, pGreen.type), 0) / rgbDiv);
      b = clamp01(finiteOr(readPlyScalar(view, base + pBlue.offset, pBlue.type), 0) / rgbDiv);
    }

    const alpha = pOp
      ? clamp01(sigmoid(readPlyScalar(view, base + pOp.offset, pOp.type)))
      : pAlpha
        ? clamp01(finiteOr(readPlyScalar(view, base + pAlpha.offset, pAlpha.type), 0) / alphaDiv)
        : 0.9;

    colors![outIdx * 4] = Math.round(r * 255);
    colors![outIdx * 4 + 1] = Math.round(g * 255);
    colors![outIdx * 4 + 2] = Math.round(b * 255);
    colors![outIdx * 4 + 3] = Math.round(alpha * 255);

    verticesParsed++;
  };

  const feedVertexBytes = (slice: Uint8Array) => {
    if (!header || verticesParsed >= header.vertexCount || slice.byteLength === 0) {
      return;
    }

    let pos = 0;

    // 1. Finish any partial row left over from the previous chunk
    if (carryLen > 0) {
      const need = stride - carryLen;
      const take = Math.min(need, slice.byteLength);
      carryBuf!.set(slice.subarray(0, take), carryLen);
      carryLen += take;
      pos += take;
      if (carryLen === stride) {
        const carryView = new DataView(carryBuf!.buffer, carryBuf!.byteOffset, stride);
        decodeSingleRow(carryView, 0);
        carryLen = 0;
      }
      if (verticesParsed >= header.vertexCount || pos >= slice.byteLength) {
        return;
      }
    }

    // 2. Decode all complete vertex rows directly out of the incoming chunk
    const remainingVerts = header.vertexCount - verticesParsed;
    const availRows = Math.floor((slice.byteLength - pos) / stride);
    const rowsToDecode = Math.min(remainingVerts, availRows);
    if (rowsToDecode > 0) {
      ensureCapacity(verticesParsed + rowsToDecode);
      const chunkView = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
      for (let r = 0; r < rowsToDecode; r++) {
        decodeSingleRow(chunkView, pos + r * stride);
      }
      pos += rowsToDecode * stride;
    }

    // 3. Stash trailing partial row bytes (< stride) if more vertices are still expected
    if (verticesParsed < header.vertexCount && pos < slice.byteLength) {
      const rem = slice.byteLength - pos;
      carryBuf!.set(slice.subarray(pos), 0);
      carryLen = rem;
    }
  };

  const bindHeader = (parsed: StreamingPlyHeader) => {
    if (parsed.isAscii) {
      throw new SplatIngestError('INVALID_SPLAT', 'Streaming binary PLY ingestor does not accept ASCII PLY');
    }
    header = parsed;
    stride = parsed.vertexStride;
    carryBuf = Buffer.allocUnsafe(stride);
    carryLen = 0;

    const byName = new Map<string, StreamingPlyProperty>();
    for (const prop of parsed.properties) {
      byName.set(prop.name, prop);
    }
    px = byName.get('x')!;
    py = byName.get('y')!;
    pz = byName.get('z')!;
    ps0 = byName.get('scale_0');
    ps1 = byName.get('scale_1');
    ps2 = byName.get('scale_2');
    pr0 = byName.get('rot_0');
    pr1 = byName.get('rot_1');
    pr2 = byName.get('rot_2');
    pr3 = byName.get('rot_3');
    pOp = byName.get('opacity');
    pDc0 = byName.get('f_dc_0');
    pDc1 = byName.get('f_dc_1');
    pDc2 = byName.get('f_dc_2');
    pRed = byName.get('red');
    pGreen = byName.get('green');
    pBlue = byName.get('blue');
    pAlpha = byName.get('alpha');
    alphaDiv = pAlpha && (pAlpha.type === 'uchar' || pAlpha.type === 'uint8') ? 255 : 1;
    rgbDiv = pRed && (pRed.type === 'uchar' || pRed.type === 'uint8') ? 255 : 1;

    options.onHeader?.(parsed);
  };

  return {
    push(chunk: Uint8Array): void {
      if (chunk.byteLength === 0) return;
      totalBytesRead += chunk.byteLength;
      if (totalBytesRead > maxPlyBytes) {
        throw new SplatIngestError(
          'PAYLOAD_TOO_LARGE',
          `PLY stream exceeded ${Math.round(maxPlyBytes / (1024 * 1024))} MiB limit`,
        );
      }

      if (!header) {
        const chunkBuf = Buffer.isBuffer(chunk)
          ? chunk
          : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
        const combined = headerAcc.byteLength === 0 ? chunkBuf : Buffer.concat([headerAcc, chunkBuf]);
        const parsed = parseStreamingPlyHeader(combined, {
          declaredContentLength: options.declaredContentLength,
          maxPlyBytes,
        });
        if (!parsed) {
          headerAcc = combined;
          return;
        }
        bindHeader(parsed);
        const tail = combined.subarray(parsed.headerEndOffset);
        headerAcc = Buffer.alloc(0);
        if (tail.byteLength > 0) {
          feedVertexBytes(tail);
        }
        return;
      }

      // Already parsed all vertexCount rows: ignore trailing elements (face/camera) while still counting totalBytesRead
      if (verticesParsed < header.vertexCount) {
        feedVertexBytes(chunk);
      }
    },

    finish(): PlyStreamIngestResult {
      if (!header) {
        throw new SplatIngestError('INVALID_SPLAT', 'Truncated PLY stream: incomplete header');
      }
      if (verticesParsed < header.vertexCount) {
        throw new SplatIngestError(
          'INVALID_SPLAT',
          `Truncated binary PLY stream: expected ${header.vertexCount} vertices, received ${verticesParsed}`,
        );
      }

      const finalPos = positions ?? new Float32Array(0);
      const finalScales = scales ?? new Float32Array(0);
      const finalRots = rotations ?? new Float32Array(0);
      const finalColors = colors ?? new Uint8Array(0);
      const n = verticesParsed;

      const cloud: DecodedSplatCloud = {
        format: 'ply',
        count: n,
        originalCount: header.vertexCount,
        positions: capacity === n ? finalPos : finalPos.subarray(0, n * 3),
        scales: capacity === n ? finalScales : finalScales.subarray(0, n * 3),
        rotations: capacity === n ? finalRots : finalRots.subarray(0, n * 4),
        colors: capacity === n ? finalColors : finalColors.subarray(0, n * 4),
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
        header,
        cloud,
        totalBytesRead,
        peakSlabCapacity,
      };
    },

    getHeader(): StreamingPlyHeader | null {
      return header;
    },

    getVerticesParsed(): number {
      return verticesParsed;
    },

    getPeakSlabCapacity(): number {
      return peakSlabCapacity;
    },
  };
}

export interface IngestSplatStreamOptions {
  readonly compactMode?: SplatCompactMode;
  /**
   * Optional Gaussian cap applied when compacting `.ply` uploads to `.spz` v3.
   * In `auto` mode, `.ply` inputs exceeding `maxSplats` are compacted and decimated to `.spz` v3;
   * in `keep-ply` mode (or raw `.spz` pass-through), the original file is preserved verbatim.
   */
  readonly maxSplats?: number;
  readonly declaredContentLength?: number;
  readonly splatMaxBytes?: number;
  readonly plyStreamMaxBytes?: number;
  readonly asciiPlyMaxBytes?: number;
  readonly compactAutoThresholdBytes?: number;
  readonly timeoutMs?: number;
  readonly mutex?: SplatIngestMutex;
}

export interface IngestSplatStreamOutput {
  readonly buffer: Buffer;
  readonly format: SplatFormat;
  readonly recommendedTransform?: SplatTransform;
  readonly ingestReport: SplatIngestReport;
  readonly rawGaussianCount?: number;
  readonly finalGaussianCount?: number;
}

function makeReport(params: {
  originalFormat: SplatFormat;
  originalBytes: number;
  storedFormat: SplatFormat;
  storedBytes: number;
  shDegreeIn: number;
  shDegreeOut: number;
  compacted: boolean;
  axisNormalized: 'rdf-to-rub' | 'unchanged';
}): SplatIngestReport {
  const ratio =
    params.storedBytes > 0 ? Number((params.originalBytes / params.storedBytes).toFixed(2)) : 1;
  return {
    originalFormat: params.originalFormat,
    originalBytes: params.originalBytes,
    storedFormat: params.storedFormat,
    storedBytes: params.storedBytes,
    shDegreeIn: params.shDegreeIn,
    shDegreeOut: params.shDegreeOut,
    compressionRatio: ratio,
    compacted: params.compacted,
    axisNormalized: params.axisNormalized,
  };
}

const IDENTITY_RUB_TRANSFORM: SplatTransform = {
  preset: 'opengl-y-up',
  rotationDeg: [0, 0, 0],
  scale: 1,
  offset: [0, 0, 0],
};

const IDENTITY_RDF_TRANSFORM: SplatTransform = {
  preset: 'opencv-y-down',
  rotationDeg: [0, 0, 0],
  scale: 1,
  offset: [0, 0, 0],
};

/**
 * Streams a raw binary upload (`application/octet-stream` or Node Readable) directly into
 * a first-chunk magic sniffer and, for binary-LE `.ply`, straight into `createPlyStreamIngestor()`
 * with zero full-file `Buffer.concat`. Enforces 1-active-ingest mutex and stream timeout.
 */
export async function ingestSplatStream(
  stream: Readable,
  options: IngestSplatStreamOptions = {},
): Promise<IngestSplatStreamOutput> {
  const compactMode = options.compactMode ?? 'auto';
  const splatMaxBytes = Math.min(SPLAT_MAX_BYTES, Math.max(1024, options.splatMaxBytes ?? SPLAT_MAX_BYTES));
  const plyStreamMaxBytes = Math.min(
    RAW_PLY_INGEST_MAX_BYTES,
    Math.max(1024, options.plyStreamMaxBytes ?? RAW_PLY_INGEST_MAX_BYTES),
  );
  const asciiMaxBytes = Math.min(
    ASCII_PLY_INGEST_MAX_BYTES,
    splatMaxBytes,
    Math.max(1024, options.asciiPlyMaxBytes ?? ASCII_PLY_INGEST_MAX_BYTES),
  );
  const compactAutoThreshold = Math.max(
    1024,
    options.compactAutoThresholdBytes ?? COMPACT_AUTO_PLY_THRESHOLD_BYTES,
  );
  const timeoutMs = Math.max(25, options.timeoutMs ?? DEFAULT_STREAM_TIMEOUT_MS);
  const declaredLen =
    options.declaredContentLength !== undefined && Number.isFinite(options.declaredContentLength)
      ? options.declaredContentLength
      : undefined;

  const mutex = options.mutex;
  if (mutex && !mutex.tryAcquire()) {
    stream.resume();
    throw new SplatIngestError('INGEST_BUSY', 'Another splat ingest is currently in progress; retry shortly.');
  }

  const maxAllowedInitial =
    compactMode === 'keep-ply' ? splatMaxBytes : Math.max(splatMaxBytes, plyStreamMaxBytes);

  if (declaredLen !== undefined && declaredLen > maxAllowedInitial) {
    stream.resume();
    mutex?.release();
    throw new SplatIngestError('PAYLOAD_TOO_LARGE', 'Upload Content-Length exceeds maximum ingest limit');
  }

  let timer: ReturnType<typeof setTimeout> | null = null;

  type StreamKind = 'sniffing' | 'spz-pass' | 'ply-binary-stream' | 'ply-ascii-buffer';
  let kind: StreamKind = 'sniffing';
  let sniffBuf: Buffer = Buffer.alloc(0);
  let totalBytes = 0;

  let spzChunks: Buffer[] = [];
  let asciiChunks: Buffer[] = [];
  let asciiHeader: StreamingPlyHeader | null = null;

  let plyIngestor: PlyStreamIngestor | null = null;
  let plyStreamCompactToSpz = false;
  let plyKeepChunks: Buffer[] | null = null;
  let plyKeepBytes = 0;

  const startPlyBinary = (initialHeaderBuf: Buffer, parsed: StreamingPlyHeader) => {
    kind = 'ply-binary-stream';

    if (compactMode === 'keep-ply') {
      plyStreamCompactToSpz = false;
      if (parsed.requiredVertexBytes > splatMaxBytes) {
        throw new SplatIngestError(
          'PAYLOAD_TOO_LARGE',
          `Raw .ply (${parsed.requiredVertexBytes} bytes) exceeds ${Math.round(splatMaxBytes / (1024 * 1024))} MiB keep-ply limit; omit compact=keep-ply to compact to .spz v3`,
        );
      }
      if (declaredLen !== undefined && declaredLen > splatMaxBytes) {
        throw new SplatIngestError('PAYLOAD_TOO_LARGE', 'Raw keep-ply upload exceeds maximum stored splat limit');
      }
      plyKeepChunks = [];
    } else if (compactMode === 'spz') {
      plyStreamCompactToSpz = true;
      plyKeepChunks = null;
    } else {
      // compact=auto: compact whenever shDegreeIn > 0, exceeds maxSplats, or size > 32 MiB (or > splatMaxBytes)
      const autoLimit = Math.min(compactAutoThreshold, splatMaxBytes);
      const exceedsMaxSplats = Boolean(options.maxSplats && parsed.vertexCount > options.maxSplats);
      const shouldCompact =
        parsed.shDegreeIn > 0 ||
        exceedsMaxSplats ||
        parsed.requiredVertexBytes > autoLimit ||
        (declaredLen !== undefined && declaredLen > autoLimit);
      plyStreamCompactToSpz = shouldCompact;
      plyKeepChunks = shouldCompact ? null : [];
    }

    const effectiveLimit = compactMode === 'keep-ply' ? splatMaxBytes : plyStreamMaxBytes;
    plyIngestor = createPlyStreamIngestor({
      declaredContentLength: declaredLen,
      maxPlyBytes: effectiveLimit,
    });
    plyIngestor.push(initialHeaderBuf);

    if (plyKeepChunks) {
      plyKeepChunks.push(initialHeaderBuf);
      plyKeepBytes = initialHeaderBuf.byteLength;
    }
  };

  const processChunk = (chunk: Buffer) => {
    if (chunk.byteLength === 0) return;

    if (kind === 'sniffing') {
      totalBytes += chunk.byteLength;
      if (totalBytes > maxAllowedInitial) {
        throw new SplatIngestError('PAYLOAD_TOO_LARGE', 'Upload exceeds maximum ingest size limit');
      }
      sniffBuf = sniffBuf.byteLength === 0 ? chunk : Buffer.concat([sniffBuf, chunk]);

      if (sniffBuf.byteLength < 4) return;

      if (isZstdBytes(sniffBuf)) {
        throw new SplatIngestError(
          'INVALID_SPLAT',
          'SPZ v4 uses Zstandard compression, which Charter Worlds does not decode inline; re-export as SPZ v3 or .ply.',
        );
      }

      if (isGzipBytes(sniffBuf) || isRawSpzBytes(sniffBuf)) {
        if (
          (declaredLen !== undefined && declaredLen > splatMaxBytes) ||
          sniffBuf.byteLength > splatMaxBytes
        ) {
          throw new SplatIngestError('PAYLOAD_TOO_LARGE', 'SPZ upload exceeds maximum stored splat size limit');
        }
        kind = 'spz-pass';
        spzChunks.push(sniffBuf);
        sniffBuf = Buffer.alloc(0);
        return;
      }

      if (isPlyBytes(sniffBuf)) {
        const parsed = parseStreamingPlyHeader(sniffBuf, {
          declaredContentLength: declaredLen,
          maxPlyBytes: compactMode === 'keep-ply' ? splatMaxBytes : plyStreamMaxBytes,
        });
        if (!parsed) {
          return;
        }
        if (parsed.isAscii) {
          if (
            (declaredLen !== undefined && declaredLen > asciiMaxBytes) ||
            sniffBuf.byteLength > asciiMaxBytes
          ) {
            throw new SplatIngestError(
              'PAYLOAD_TOO_LARGE',
              `ASCII .ply upload exceeds ${Math.round(asciiMaxBytes / (1024 * 1024))} MiB fallback limit`,
            );
          }
          kind = 'ply-ascii-buffer';
          asciiHeader = parsed;
          asciiChunks.push(sniffBuf);
          sniffBuf = Buffer.alloc(0);
          return;
        }
        const initial = sniffBuf;
        sniffBuf = Buffer.alloc(0);
        startPlyBinary(initial, parsed);
        return;
      }

      // Wait until 16 bytes before failing non-PLY/non-SPZ payloads (keeps raw SPZ magic check valid)
      if (sniffBuf.byteLength >= 16) {
        throw new SplatIngestError(
          'INVALID_SPLAT',
          'Unrecognized splat binary payload (expected binary/ASCII .ply or .spz v1-v3)',
        );
      }
      return;
    }

    if (kind === 'spz-pass') {
      totalBytes += chunk.byteLength;
      if (totalBytes > splatMaxBytes) {
        throw new SplatIngestError('PAYLOAD_TOO_LARGE', 'SPZ upload exceeds maximum stored splat size limit');
      }
      spzChunks.push(chunk);
      return;
    }

    if (kind === 'ply-ascii-buffer') {
      totalBytes += chunk.byteLength;
      if (totalBytes > asciiMaxBytes) {
        throw new SplatIngestError(
          'PAYLOAD_TOO_LARGE',
          `ASCII .ply upload exceeds ${Math.round(asciiMaxBytes / (1024 * 1024))} MiB fallback limit`,
        );
      }
      asciiChunks.push(chunk);
      return;
    }

    // kind === 'ply-binary-stream'
    totalBytes += chunk.byteLength;
    if (plyKeepChunks) {
      const autoLimit = Math.min(compactAutoThreshold, splatMaxBytes);
      if (compactMode === 'auto' && plyKeepBytes + chunk.byteLength > autoLimit) {
        // Trailing blocks pushed an auto-mode small PLY over 32 MiB: discard raw chunks and compact!
        plyKeepChunks = null;
        plyKeepBytes = 0;
        plyStreamCompactToSpz = true;
      } else if (compactMode === 'keep-ply' && plyKeepBytes + chunk.byteLength > splatMaxBytes) {
        throw new SplatIngestError('PAYLOAD_TOO_LARGE', 'Raw keep-ply upload exceeds maximum stored splat limit');
      } else {
        plyKeepChunks.push(chunk);
        plyKeepBytes += chunk.byteLength;
      }
    }
    plyIngestor!.push(chunk);
  };

  try {
    // Event-driven stream pump so timeout/early rejection never calls req.destroy() before HTTP 408/413/400 is written
    await new Promise<void>((resolveStream, rejectStream) => {
      let settled = false;
      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        stream.off('data', onData);
        stream.off('end', onEnd);
        stream.off('error', onError);
        stream.off('aborted', onAborted);
      };
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        stream.pause();
        rejectStream(err);
      };
      const resetTimeout = () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          fail(new SplatIngestError('INGEST_TIMEOUT', `Splat upload stream timed out after ${timeoutMs} ms`));
        }, timeoutMs);
      };
      const onData = (rawChunk: Buffer | Uint8Array | string) => {
        if (settled) return;
        resetTimeout();
        try {
          const chunk = Buffer.isBuffer(rawChunk)
            ? rawChunk
            : typeof rawChunk === 'string'
              ? Buffer.from(rawChunk)
              : Buffer.from(rawChunk.buffer, rawChunk.byteOffset, rawChunk.byteLength);
          processChunk(chunk);
        } catch (err) {
          fail(err instanceof Error ? err : new Error(String(err)));
        }
      };
      const onEnd = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolveStream();
      };
      const onError = (err: Error) => {
        fail(err);
      };
      const onAborted = () => {
        fail(new SplatIngestError('INVALID_SPLAT', 'Splat upload stream aborted by client'));
      };

      resetTimeout();
      stream.on('data', onData);
      stream.on('end', onEnd);
      stream.on('error', onError);
      stream.on('aborted', onAborted);
    });

    if (totalBytes < 16) {
      throw new SplatIngestError('INVALID_SPLAT', 'Splat binary payload too small');
    }

    if (kind === 'sniffing') {
      throw new SplatIngestError('INVALID_SPLAT', 'Invalid or truncated 3D Gaussian Splat upload');
    }

    if (kind === 'spz-pass') {
      const buf = spzChunks.length === 1 ? spzChunks[0]! : Buffer.concat(spzChunks);
      spzChunks = [];
      return {
        buffer: buf,
        format: 'spz',
        ingestReport: makeReport({
          originalFormat: 'spz',
          originalBytes: totalBytes,
          storedFormat: 'spz',
          storedBytes: buf.byteLength,
          shDegreeIn: 0,
          shDegreeOut: 0,
          compacted: false,
          axisNormalized: 'unchanged',
        }),
      };
    }

    if (kind === 'ply-ascii-buffer') {
      const buf = asciiChunks.length === 1 ? asciiChunks[0]! : Buffer.concat(asciiChunks);
      asciiChunks = [];
      const hdr = asciiHeader!;
      const cloud = decodePlySplat(buf);
      const shouldCompact =
        compactMode === 'spz' ||
        (compactMode === 'auto' &&
          (hdr.shDegreeIn > 0 || Boolean(options.maxSplats && cloud.count > options.maxSplats)));
      if (shouldCompact) {
        const rawCount = cloud.count;
        const rubCloud = applyRdfToRubInPlace(cloud);
        const clampedCloud =
          options.maxSplats && rubCloud.count > options.maxSplats
            ? decimateCloudToMaxSplats(rubCloud, options.maxSplats)
            : rubCloud;
        const spzBuf = await encodeBakedSpzV3Async(clampedCloud);
        if (spzBuf.byteLength > splatMaxBytes) {
          throw new SplatIngestError('PAYLOAD_TOO_LARGE', 'Compacted .spz v3 exceeds stored splat size limit');
        }
        return {
          buffer: spzBuf,
          format: 'spz',
          recommendedTransform: IDENTITY_RUB_TRANSFORM,
          rawGaussianCount: rawCount,
          finalGaussianCount: clampedCloud.count,
          ingestReport: makeReport({
            originalFormat: 'ply',
            originalBytes: totalBytes,
            storedFormat: 'spz',
            storedBytes: spzBuf.byteLength,
            shDegreeIn: hdr.shDegreeIn,
            shDegreeOut: 0,
            compacted: true,
            axisNormalized: 'rdf-to-rub',
          }),
        };
      }
      return {
        buffer: buf,
        format: 'ply',
        ...(compactMode === 'keep-ply' ? { recommendedTransform: IDENTITY_RDF_TRANSFORM } : {}),
        ingestReport: makeReport({
          originalFormat: 'ply',
          originalBytes: totalBytes,
          storedFormat: 'ply',
          storedBytes: buf.byteLength,
          shDegreeIn: hdr.shDegreeIn,
          shDegreeOut: hdr.shDegreeIn,
          compacted: false,
          axisNormalized: 'unchanged',
        }),
      };
    }

    // kind === 'ply-binary-stream'
    const finished = plyIngestor!.finish();
    if (plyStreamCompactToSpz) {
      plyKeepChunks = null;
      const rawCount = finished.cloud.count;
      const rubCloud = applyRdfToRubInPlace(finished.cloud);
      const clampedCloud =
        options.maxSplats && rubCloud.count > options.maxSplats
          ? decimateCloudToMaxSplats(rubCloud, options.maxSplats)
          : rubCloud;
      const spzBuf = await encodeBakedSpzV3Async(clampedCloud);
      if (spzBuf.byteLength > splatMaxBytes) {
        throw new SplatIngestError('PAYLOAD_TOO_LARGE', 'Compacted .spz v3 exceeds stored splat size limit');
      }
      return {
        buffer: spzBuf,
        format: 'spz',
        recommendedTransform: IDENTITY_RUB_TRANSFORM,
        rawGaussianCount: rawCount,
        finalGaussianCount: clampedCloud.count,
        ingestReport: makeReport({
          originalFormat: 'ply',
          originalBytes: finished.totalBytesRead,
          storedFormat: 'spz',
          storedBytes: spzBuf.byteLength,
          shDegreeIn: finished.header.shDegreeIn,
          shDegreeOut: 0,
          compacted: true,
          axisNormalized: 'rdf-to-rub',
        }),
      };
    }

    const keptChunks = plyKeepChunks as Buffer[] | null;
    const rawBuf =
      keptChunks && keptChunks.length === 1
        ? keptChunks[0]!
        : Buffer.concat(keptChunks ?? []);
    plyKeepChunks = null;
    return {
      buffer: rawBuf,
      format: 'ply',
      ...(compactMode === 'keep-ply' ? { recommendedTransform: IDENTITY_RDF_TRANSFORM } : {}),
      ingestReport: makeReport({
        originalFormat: 'ply',
        originalBytes: finished.totalBytesRead,
        storedFormat: 'ply',
        storedBytes: rawBuf.byteLength,
        shDegreeIn: finished.header.shDegreeIn,
        shDegreeOut: finished.header.shDegreeIn,
        compacted: false,
        axisNormalized: 'unchanged',
      }),
    };
  } catch (err) {
    if (err instanceof SplatIngestError) {
      throw err;
    }
    throw new SplatIngestError(
      'INVALID_SPLAT',
      err instanceof Error ? err.message : 'Invalid 3D Gaussian Splat upload',
    );
  } finally {
    if (timer) clearTimeout(timer);
    mutex?.release();
  }
}
