// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/splat-codec.ts
// Zero-dependency browser+Node 3D Gaussian Splatting codec for standard .ply (binary LE / ASCII)
// and Niantic/Scaniverse .spz (gzip-compressed NGSP v1/v2/v3), plus deterministic synthetic .ply generator.
// Pure Web-standard APIs only (DataView, TextDecoder, CompressionStream/DecompressionStream) — zero node:* imports.

export type SplatFormat = 'ply' | 'spz';

export const SPLAT_MAX_BYTES = 96 * 1024 * 1024; // 96 MiB binary upload limit (fits raw 4M-splat FlashWorld .spz)
export const SPLAT_MAX_GAUSSIANS = 10_000_000; // Covers 24-view 704x480x2 FlashWorld clouds (4,055,040+)
export const SPZ_MAGIC = 0x5053474e; // 'NGSP' little-endian
export const SPZ_FLAG_ANTIALIASED = 0x01; // Niantic SPZ header bit 0: trained with Mip-Splatting 2D low-pass filter
export const SH_C0 = 0.28209479177387814;

export interface DecodeSplatOptions {
  /** Optional cap on decoded splat count for real-time WebGL2 rendering (selects highest-opacity splats evenly across views). */
  maxSplats?: number;
  /** Optional minimum alpha byte (0..255) to keep during decoding (skips near-invisible dust). */
  minAlpha?: number;
}

export interface SplatHeaderInfo {
  format: SplatFormat;
  gaussianCount: number;
  version?: number;
  shDegree?: number;
  antialiased?: boolean;
}

export interface DecodedSplatCloud {
  format: SplatFormat;
  count: number;
  /** Total Gaussians in source file prior to optional maxSplats/minAlpha decimation. */
  originalCount?: number;
  /** True when SPZ header FLAG_ANTIALIASED (0x01) is set (enables Mip-Splatting alpha compensation). */
  antialiased?: boolean;
  /** XYZ positions in meters, length = count * 3 (right-handed Y-up). */
  positions: Float32Array;
  /** Positive linear Gaussian radii (sx, sy, sz) in meters, length = count * 3. */
  scales: Float32Array;
  /** Unit quaternions (w, x, y, z), length = count * 4. */
  rotations: Float32Array;
  /** Premultiplied-ready sRGB + alpha (0..255), length = count * 4. */
  colors: Uint8Array;
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
}

export interface PlyPropertySpec {
  name: string;
  type: string;
  offset: number;
  size: number;
}

export interface ParsedPlyHeader {
  gaussianCount: number;
  headerEndOffset: number;
  isAscii: boolean;
  vertexStride: number;
  properties: PlyPropertySpec[];
}

const PLY_TYPE_SIZES: Record<string, number> = {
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
};

function clamp01(v: number): number {
  return v >= 0 ? (v > 1 ? 1 : v) : 0;
}

function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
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

export function isGzipBytes(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export function isZstdBytes(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x28 &&
    bytes[1] === 0xb5 &&
    bytes[2] === 0x2f &&
    bytes[3] === 0xfd
  );
}

const SPZ_V4_ZSTD_ERROR =
  'SPZ v4 uses Zstandard compression, which Charter Worlds v0.6.0 does not decode inline; re-export as SPZ v3 or .ply.';

export function isPlyBytes(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x70 && // 'p'
    bytes[1] === 0x6c && // 'l'
    bytes[2] === 0x79 && // 'y'
    (bytes[3] === 0x0a || bytes[3] === 0x0d)
  );
}

export function isRawSpzBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 16) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(0, true) === SPZ_MAGIC;
}

/** Decompress gzip bytes using Web-standard DecompressionStream (works in Node 22+ and all modern browsers). */
export async function decompressGzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream is unavailable in this runtime');
  }
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  // Attach rejection handler immediately so corrupt gzip payloads never emit unhandled rejections when reader throws first
  const writeDone = writer
    .write(copy)
    .then(() => writer.close())
    .catch((err: unknown) => err);
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
        if (total > SPLAT_MAX_BYTES * 3) {
          await reader.cancel().catch(() => {});
          throw new Error('Decompressed SPZ payload exceeds maximum safety bound');
        }
      }
    }
  } finally {
    await writeDone;
  }
  const writeErr = await writeDone;
  if (writeErr instanceof Error) {
    throw writeErr;
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

/** Compress bytes to gzip using Web-standard CompressionStream (works in Node 22+ and browsers). */
export async function compressGzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') {
    throw new Error('CompressionStream is unavailable in this runtime');
  }
  const cs = new CompressionStream('gzip');
  const writer = cs.writable.getWriter();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const writeDone = writer
    .write(copy)
    .then(() => writer.close())
    .catch((err: unknown) => err);
  const reader = cs.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
  } finally {
    await writeDone;
  }
  const writeErr = await writeDone;
  if (writeErr instanceof Error) {
    throw writeErr;
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

export function parsePlyHeader(bytes: Uint8Array): ParsedPlyHeader {
  if (!isPlyBytes(bytes)) {
    throw new Error('Invalid PLY file: missing "ply" magic header');
  }
  const scanLimit = Math.min(bytes.byteLength, 64 * 1024);
  const headerSlice = bytes.subarray(0, scanLimit);
  const text = new TextDecoder('ascii').decode(headerSlice);
  const endMarkerRe = /end_header\r?\n/;
  const match = endMarkerRe.exec(text);
  if (!match) {
    throw new Error('Invalid PLY file: missing end_header marker');
  }

  const headerEndOffset = match.index + match[0].length;
  const lines = text.slice(0, match.index).split(/\r?\n/);

  let isAscii = false;
  let formatSeen = false;
  let inVertexElement = false;
  let gaussianCount = 0;
  let offset = 0;
  const properties: PlyPropertySpec[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line === 'ply' || line.startsWith('comment')) continue;
    const tokens = line.split(/\s+/);
    const kw = tokens[0];

    if (kw === 'format') {
      formatSeen = true;
      if (tokens[1] === 'ascii') {
        isAscii = true;
      } else if (tokens[1] === 'binary_little_endian') {
        isAscii = false;
      } else {
        throw new Error(`Unsupported PLY format "${tokens[1] ?? 'unknown'}" (expected binary_little_endian or ascii)`);
      }
    } else if (kw === 'element') {
      if (tokens[1] === 'vertex') {
        inVertexElement = true;
        gaussianCount = Number.parseInt(tokens[2] ?? '0', 10);
      } else {
        inVertexElement = false;
      }
    } else if (kw === 'property' && inVertexElement) {
      if (tokens[1] === 'list') {
        throw new Error('Unsupported list property inside PLY vertex element');
      }
      const pType = tokens[1] ?? '';
      const pName = tokens[2] ?? '';
      const size = PLY_TYPE_SIZES[pType];
      if (!size || !pName) {
        throw new Error(`Unsupported PLY vertex property "${line}"`);
      }
      properties.push({ name: pName, type: pType, offset, size });
      offset += size;
    }
  }

  if (!formatSeen) {
    throw new Error('Invalid PLY file: missing format declaration');
  }
  if (!Number.isInteger(gaussianCount) || gaussianCount <= 0) {
    throw new Error('Invalid PLY file: vertex count must be a positive integer');
  }
  if (gaussianCount > SPLAT_MAX_GAUSSIANS) {
    throw new Error(`PLY vertex count ${gaussianCount} exceeds ${SPLAT_MAX_GAUSSIANS.toLocaleString()} safety limit`);
  }

  const propNames = new Set(properties.map((p) => p.name));
  if (!propNames.has('x') || !propNames.has('y') || !propNames.has('z')) {
    throw new Error('Invalid PLY file: vertex element must declare x, y, z coordinates');
  }

  if (!isAscii) {
    const requiredBytes = headerEndOffset + gaussianCount * offset;
    if (bytes.byteLength < requiredBytes) {
      throw new Error(
        `Truncated binary PLY payload: expected at least ${requiredBytes} bytes, got ${bytes.byteLength}`,
      );
    }
  }

  return {
    gaussianCount,
    headerEndOffset,
    isAscii,
    vertexStride: offset,
    properties,
  };
}

export interface OpacityDecimationPlan {
  cutoffAlpha: number;
  cutoffTotal: number;
  cutoffKeep: number;
  outCount: number;
}

export function buildOpacityDecimationPlan(
  count: number,
  options: DecodeSplatOptions | undefined,
  readAlphaByte: (index: number) => number,
): OpacityDecimationPlan {
  const minAlpha = Math.max(0, Math.min(255, Math.round(options?.minAlpha ?? 0)));
  const maxSplats =
    options?.maxSplats && options.maxSplats > 0 ? Math.floor(options.maxSplats) : count;

  if (minAlpha === 0 && maxSplats >= count) {
    return { cutoffAlpha: 0, cutoffTotal: 0, cutoffKeep: 0, outCount: count };
  }

  const hist = new Uint32Array(256);
  let passing = 0;
  for (let i = 0; i < count; i++) {
    const a = readAlphaByte(i);
    if (a >= minAlpha) {
      hist[a] = (hist[a] ?? 0) + 1;
      passing++;
    }
  }
  if (passing <= maxSplats) {
    return { cutoffAlpha: minAlpha, cutoffTotal: 0, cutoffKeep: 0, outCount: passing };
  }

  let acc = 0;
  let cutoffAlpha = 255;
  let cutoffTotal = 0;
  let cutoffKeep = 0;
  for (let b = 255; b >= minAlpha; b--) {
    const c = hist[b]!;
    if (acc + c >= maxSplats) {
      cutoffAlpha = b;
      cutoffTotal = c;
      cutoffKeep = maxSplats - acc;
      break;
    }
    acc += c;
  }
  return { cutoffAlpha, cutoffTotal, cutoffKeep, outCount: maxSplats };
}

export function decodePlySplat(
  bytes: Uint8Array,
  options?: DecodeSplatOptions,
): DecodedSplatCloud {
  const header = parsePlyHeader(bytes);
  const count = header.gaussianCount;

  const propByName = new Map<string, { spec: PlyPropertySpec; index: number }>();
  header.properties.forEach((spec, index) => propByName.set(spec.name, { spec, index }));

  const px = propByName.get('x')!;
  const py = propByName.get('y')!;
  const pz = propByName.get('z')!;
  const ps0 = propByName.get('scale_0');
  const ps1 = propByName.get('scale_1');
  const ps2 = propByName.get('scale_2');
  const pr0 = propByName.get('rot_0');
  const pr1 = propByName.get('rot_1');
  const pr2 = propByName.get('rot_2');
  const pr3 = propByName.get('rot_3');
  const pOp = propByName.get('opacity');
  const pDc0 = propByName.get('f_dc_0');
  const pDc1 = propByName.get('f_dc_1');
  const pDc2 = propByName.get('f_dc_2');
  const pRed = propByName.get('red');
  const pGreen = propByName.get('green');
  const pBlue = propByName.get('blue');
  const pAlpha = propByName.get('alpha');

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  let positions: Float32Array;
  let scales: Float32Array;
  let rotations: Float32Array;
  let colors: Uint8Array;
  let outIdx = 0;
  let allocatedCount: number;

  if (header.isAscii) {
    const body = new TextDecoder('ascii').decode(bytes.subarray(header.headerEndOffset));
    const rawLines = body.split(/\r?\n/);
    const vertexRows: number[][] = [];
    for (let li = 0; li < rawLines.length && vertexRows.length < count; li++) {
      const line = rawLines[li]?.trim();
      if (!line) continue;
      vertexRows.push(line.split(/\s+/).map(Number));
    }

    const alphaDiv =
      pAlpha && (pAlpha.spec.type === 'uchar' || pAlpha.spec.type === 'uint8') ? 255 : 1;
    const readAsciiAlphaByte = (i: number): number => {
      const vals = vertexRows[i]!;
      const a = pOp
        ? clamp01(sigmoid(vals[pOp.index] ?? 1))
        : pAlpha
          ? clamp01((vals[pAlpha.index] ?? 255) / alphaDiv)
          : 0.9;
      return Math.round(a * 255);
    };

    const plan = buildOpacityDecimationPlan(vertexRows.length, options, readAsciiAlphaByte);
    allocatedCount = plan.outCount;
    positions = new Float32Array(allocatedCount * 3);
    scales = new Float32Array(allocatedCount * 3);
    rotations = new Float32Array(allocatedCount * 4);
    colors = new Uint8Array(allocatedCount * 4);

    let bresenhamAcc = 0;
    let cutoffTaken = 0;

    for (let i = 0; i < vertexRows.length && outIdx < allocatedCount; i++) {
      const alphaByte = readAsciiAlphaByte(i);
      if (alphaByte < plan.cutoffAlpha) continue;
      if (plan.cutoffTotal > 0 && alphaByte === plan.cutoffAlpha) {
        if (cutoffTaken >= plan.cutoffKeep) continue;
        bresenhamAcc += plan.cutoffKeep;
        if (bresenhamAcc < plan.cutoffTotal) continue;
        bresenhamAcc -= plan.cutoffTotal;
        cutoffTaken++;
      }

      const vals = vertexRows[i]!;
      const x = vals[px.index] ?? 0;
      const y = vals[py.index] ?? 0;
      const z = vals[pz.index] ?? 0;
      positions[outIdx * 3] = x;
      positions[outIdx * 3 + 1] = y;
      positions[outIdx * 3 + 2] = z;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;

      scales[outIdx * 3] = ps0 ? Math.min(25.0, Math.max(1e-5, Math.exp(vals[ps0.index] ?? -3))) : 0.05;
      scales[outIdx * 3 + 1] = ps1 ? Math.min(25.0, Math.max(1e-5, Math.exp(vals[ps1.index] ?? -3))) : 0.05;
      scales[outIdx * 3 + 2] = ps2 ? Math.min(25.0, Math.max(1e-5, Math.exp(vals[ps2.index] ?? -3))) : 0.05;

      const rw = pr0 ? (vals[pr0.index] ?? 1) : 1;
      const rx = pr1 ? (vals[pr1.index] ?? 0) : 0;
      const ry = pr2 ? (vals[pr2.index] ?? 0) : 0;
      const rz = pr3 ? (vals[pr3.index] ?? 0) : 0;
      const len = Math.hypot(rw, rx, ry, rz) || 1;
      rotations[outIdx * 4] = rw / len;
      rotations[outIdx * 4 + 1] = rx / len;
      rotations[outIdx * 4 + 2] = ry / len;
      rotations[outIdx * 4 + 3] = rz / len;

      let r = 0.7;
      let g = 0.7;
      let b = 0.7;
      if (pDc0 && pDc1 && pDc2) {
        r = clamp01(0.5 + SH_C0 * (vals[pDc0.index] ?? 0));
        g = clamp01(0.5 + SH_C0 * (vals[pDc1.index] ?? 0));
        b = clamp01(0.5 + SH_C0 * (vals[pDc2.index] ?? 0));
      } else if (pRed && pGreen && pBlue) {
        const div = pRed.spec.type === 'uchar' || pRed.spec.type === 'uint8' ? 255 : 1;
        r = clamp01((vals[pRed.index] ?? 180) / div);
        g = clamp01((vals[pGreen.index] ?? 180) / div);
        b = clamp01((vals[pBlue.index] ?? 180) / div);
      }

      colors[outIdx * 4] = Math.round(r * 255);
      colors[outIdx * 4 + 1] = Math.round(g * 255);
      colors[outIdx * 4 + 2] = Math.round(b * 255);
      colors[outIdx * 4 + 3] = alphaByte;
      outIdx++;
    }
  } else {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const stride = header.vertexStride;
    const alphaDiv =
      pAlpha && (pAlpha.spec.type === 'uchar' || pAlpha.spec.type === 'uint8') ? 255 : 1;
    const readBinaryAlphaByte = (i: number): number => {
      const base = header.headerEndOffset + i * stride;
      const a = pOp
        ? clamp01(sigmoid(readPlyScalar(view, base + pOp.spec.offset, pOp.spec.type)))
        : pAlpha
          ? clamp01(readPlyScalar(view, base + pAlpha.spec.offset, pAlpha.spec.type) / alphaDiv)
          : 0.9;
      return Math.round(a * 255);
    };

    const plan = buildOpacityDecimationPlan(count, options, readBinaryAlphaByte);
    allocatedCount = plan.outCount;
    positions = new Float32Array(allocatedCount * 3);
    scales = new Float32Array(allocatedCount * 3);
    rotations = new Float32Array(allocatedCount * 4);
    colors = new Uint8Array(allocatedCount * 4);

    let bresenhamAcc = 0;
    let cutoffTaken = 0;

    for (let i = 0; i < count && outIdx < allocatedCount; i++) {
      const alphaByte = readBinaryAlphaByte(i);
      if (alphaByte < plan.cutoffAlpha) continue;
      if (plan.cutoffTotal > 0 && alphaByte === plan.cutoffAlpha) {
        if (cutoffTaken >= plan.cutoffKeep) continue;
        bresenhamAcc += plan.cutoffKeep;
        if (bresenhamAcc < plan.cutoffTotal) continue;
        bresenhamAcc -= plan.cutoffTotal;
        cutoffTaken++;
      }

      const base = header.headerEndOffset + i * stride;
      const x = readPlyScalar(view, base + px.spec.offset, px.spec.type);
      const y = readPlyScalar(view, base + py.spec.offset, py.spec.type);
      const z = readPlyScalar(view, base + pz.spec.offset, pz.spec.type);
      positions[outIdx * 3] = x;
      positions[outIdx * 3 + 1] = y;
      positions[outIdx * 3 + 2] = z;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;

      scales[outIdx * 3] = ps0
        ? Math.min(25.0, Math.max(1e-5, Math.exp(readPlyScalar(view, base + ps0.spec.offset, ps0.spec.type))))
        : 0.05;
      scales[outIdx * 3 + 1] = ps1
        ? Math.min(25.0, Math.max(1e-5, Math.exp(readPlyScalar(view, base + ps1.spec.offset, ps1.spec.type))))
        : 0.05;
      scales[outIdx * 3 + 2] = ps2
        ? Math.min(25.0, Math.max(1e-5, Math.exp(readPlyScalar(view, base + ps2.spec.offset, ps2.spec.type))))
        : 0.05;

      const rw = pr0 ? readPlyScalar(view, base + pr0.spec.offset, pr0.spec.type) : 1;
      const rx = pr1 ? readPlyScalar(view, base + pr1.spec.offset, pr1.spec.type) : 0;
      const ry = pr2 ? readPlyScalar(view, base + pr2.spec.offset, pr2.spec.type) : 0;
      const rz = pr3 ? readPlyScalar(view, base + pr3.spec.offset, pr3.spec.type) : 0;
      const len = Math.hypot(rw, rx, ry, rz) || 1;
      rotations[outIdx * 4] = rw / len;
      rotations[outIdx * 4 + 1] = rx / len;
      rotations[outIdx * 4 + 2] = ry / len;
      rotations[outIdx * 4 + 3] = rz / len;

      let r = 0.7;
      let g = 0.7;
      let b = 0.7;
      if (pDc0 && pDc1 && pDc2) {
        r = clamp01(0.5 + SH_C0 * readPlyScalar(view, base + pDc0.spec.offset, pDc0.spec.type));
        g = clamp01(0.5 + SH_C0 * readPlyScalar(view, base + pDc1.spec.offset, pDc1.spec.type));
        b = clamp01(0.5 + SH_C0 * readPlyScalar(view, base + pDc2.spec.offset, pDc2.spec.type));
      } else if (pRed && pGreen && pBlue) {
        const div = pRed.spec.type === 'uchar' || pRed.spec.type === 'uint8' ? 255 : 1;
        r = clamp01(readPlyScalar(view, base + pRed.spec.offset, pRed.spec.type) / div);
        g = clamp01(readPlyScalar(view, base + pGreen.spec.offset, pGreen.spec.type) / div);
        b = clamp01(readPlyScalar(view, base + pBlue.spec.offset, pBlue.spec.type) / div);
      }

      colors[outIdx * 4] = Math.round(r * 255);
      colors[outIdx * 4 + 1] = Math.round(g * 255);
      colors[outIdx * 4 + 2] = Math.round(b * 255);
      colors[outIdx * 4 + 3] = alphaByte;
      outIdx++;
    }
  }

  return {
    format: 'ply',
    count: outIdx,
    originalCount: count,
    positions: outIdx === allocatedCount ? positions : positions.subarray(0, outIdx * 3),
    scales: outIdx === allocatedCount ? scales : scales.subarray(0, outIdx * 3),
    rotations: outIdx === allocatedCount ? rotations : rotations.subarray(0, outIdx * 4),
    colors: outIdx === allocatedCount ? colors : colors.subarray(0, outIdx * 4),
    boundsMin: [Number.isFinite(minX) ? minX : 0, Number.isFinite(minY) ? minY : 0, Number.isFinite(minZ) ? minZ : 0],
    boundsMax: [Number.isFinite(maxX) ? maxX : 0, Number.isFinite(maxY) ? maxY : 0, Number.isFinite(maxZ) ? maxZ : 0],
  };
}

function decodeFloat16(h: number): number {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;
  if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
  if (e === 31) return f ? Number.NaN : (s ? -Infinity : Infinity);
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}

export function parseSpzHeaderFromUncompressed(bytes: Uint8Array): SplatHeaderInfo & {
  fractionalBits: number;
  flags: number;
} {
  if (bytes.byteLength < 16) {
    throw new Error('Invalid SPZ file: header shorter than 16 bytes');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== SPZ_MAGIC) {
    throw new Error(`Invalid SPZ magic 0x${magic.toString(16)} (expected NGSP 0x5053474e)`);
  }
  const version = view.getUint32(4, true);
  if (version === 4) {
    throw new Error(SPZ_V4_ZSTD_ERROR);
  }
  if (version < 1 || version > 3) {
    throw new Error(`Unsupported SPZ version ${version} (expected 1..3)`);
  }
  const numPoints = view.getUint32(8, true);
  if (numPoints === 0 || numPoints > SPLAT_MAX_GAUSSIANS) {
    throw new Error(`Invalid SPZ gaussian count ${numPoints}`);
  }
  const shDegree = view.getUint8(12);
  const fractionalBits = view.getUint8(13);
  if (fractionalBits < 0 || fractionalBits > 24) {
    throw new Error(`Invalid SPZ fractionalBits ${fractionalBits} (expected 0..24)`);
  }
  const flags = view.getUint8(14);

  return {
    format: 'spz',
    gaussianCount: numPoints,
    version,
    shDegree,
    fractionalBits,
    flags,
    antialiased: (flags & SPZ_FLAG_ANTIALIASED) !== 0,
  };
}

/** Decodes uncompressed Niantic/Scaniverse SPZ v1/v2/v3 bytes into standard DecodedSplatCloud arrays. */
export function decodeSpzUncompressed(
  bytes: Uint8Array,
  options?: DecodeSplatOptions,
): DecodedSplatCloud {
  const hdr = parseSpzHeaderFromUncompressed(bytes);
  const count = hdr.gaussianCount;
  const version = hdr.version ?? 2;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const posStride = version === 1 ? 6 : 9;
  const posOffset = 16;
  const posBytes = count * posStride;
  const alphaOffset = posOffset + posBytes;
  const alphaBytes = count;
  const colorOffset = alphaOffset + alphaBytes;
  const colorBytes = count * 3;
  const scaleOffset = colorOffset + colorBytes;
  const scaleBytes = count * 3;
  const rotOffset = scaleOffset + scaleBytes;
  const rotBytes = version === 3 ? count * 4 : count * 3;
  const required = rotOffset + rotBytes;
  if (bytes.byteLength < required) {
    throw new Error(`Truncated SPZ v${version} body: expected >= ${required} bytes, got ${bytes.byteLength}`);
  }

  // Fast O(N) opacity histogram decimation when a browser WebGL2 splat budget is supplied
  const { cutoffAlpha, cutoffTotal, cutoffKeep, outCount } = buildOpacityDecimationPlan(
    count,
    options,
    (i) => bytes[alphaOffset + i]!,
  );

  const positions = new Float32Array(outCount * 3);
  const scales = new Float32Array(outCount * 3);
  const rotations = new Float32Array(outCount * 4);
  const colors = new Uint8Array(outCount * 4);

  const posScale = version === 1 ? 1 : 1.0 / (1 << hdr.fractionalBits);
  const invSqrt2 = Math.SQRT1_2;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  let outIdx = 0;
  let bresenhamAcc = 0;
  let cutoffTaken = 0;

  for (let i = 0; i < count && outIdx < outCount; i++) {
    const alphaByte = bytes[alphaOffset + i]!;
    if (alphaByte < cutoffAlpha) continue;
    if (cutoffTotal > 0 && alphaByte === cutoffAlpha) {
      if (cutoffTaken >= cutoffKeep) continue;
      bresenhamAcc += cutoffKeep;
      if (bresenhamAcc < cutoffTotal) continue;
      bresenhamAcc -= cutoffTotal;
      cutoffTaken++;
    }

    // 1. Position
    let x: number;
    let y: number;
    let z: number;
    if (version === 1) {
      const po = posOffset + i * 6;
      x = decodeFloat16(view.getUint16(po, true));
      y = decodeFloat16(view.getUint16(po + 2, true));
      z = decodeFloat16(view.getUint16(po + 4, true));
    } else {
      const po = posOffset + i * 9;
      let fx = bytes[po]! | (bytes[po + 1]! << 8) | (bytes[po + 2]! << 16);
      if (fx & 0x800000) fx |= ~0xffffff;
      let fy = bytes[po + 3]! | (bytes[po + 4]! << 8) | (bytes[po + 5]! << 16);
      if (fy & 0x800000) fy |= ~0xffffff;
      let fz = bytes[po + 6]! | (bytes[po + 7]! << 8) | (bytes[po + 8]! << 16);
      if (fz & 0x800000) fz |= ~0xffffff;
      x = fx * posScale;
      y = fy * posScale;
      z = fz * posScale;
    }
    positions[outIdx * 3] = x;
    positions[outIdx * 3 + 1] = y;
    positions[outIdx * 3 + 2] = z;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;

    // 2. Color + Alpha (SPZ stores SH DC normalized with colorScale=0.15)
    const co = colorOffset + i * 3;
    for (let c = 0; c < 3; c++) {
      const raw = bytes[co + c]! / 255;
      const shDc = (raw - 0.5) / 0.15;
      colors[outIdx * 4 + c] = Math.round(clamp01(0.5 + SH_C0 * shDc) * 255);
    }
    colors[outIdx * 4 + 3] = alphaByte;

    // 3. Scale (log-encoded uint8: logScale = byte / 16 - 10; preserve fine 1e-5 FlashWorld scales)
    const so = scaleOffset + i * 3;
    for (let c = 0; c < 3; c++) {
      const logS = bytes[so + c]! / 16 - 10;
      scales[outIdx * 3 + c] = Math.min(25.0, Math.max(1e-5, Math.exp(logS)));
    }

    // 4. Rotation
    if (version === 3) {
      // SPZ v3 smallest-three 32-bit packed quaternion (matches nianticlabs/spz load-spz.cc unpack order: c = 3 -> 0)
      let comp = view.getUint32(rotOffset + i * 4, true);
      const largestIdx = comp >>> 30;
      const comps = [0, 0, 0, 0];
      let sumSq = 0;
      for (let c = 3; c >= 0; c--) {
        if (c === largestIdx) continue;
        const mag = (comp & 0x1ff) / 511.0;
        const neg = ((comp >>> 9) & 1) !== 0;
        comp >>>= 10;
        const val = (neg ? -1 : 1) * mag * invSqrt2;
        comps[c] = val;
        sumSq += val * val;
      }
      comps[largestIdx] = Math.sqrt(Math.max(0, 1 - sumSq));
      // SPZ component order is (x, y, z, w) -> store (w, x, y, z)
      rotations[outIdx * 4] = comps[3]!;
      rotations[outIdx * 4 + 1] = comps[0]!;
      rotations[outIdx * 4 + 2] = comps[1]!;
      rotations[outIdx * 4 + 3] = comps[2]!;
    } else {
      // SPZ v1/v2 store (x, y, z) quantized to uint8 in [-1, 1]; reconstruct w >= 0
      const ro = rotOffset + i * 3;
      const qx = bytes[ro]! / 127.5 - 1.0;
      const qy = bytes[ro + 1]! / 127.5 - 1.0;
      const qz = bytes[ro + 2]! / 127.5 - 1.0;
      const qw = Math.sqrt(Math.max(0, 1 - (qx * qx + qy * qy + qz * qz)));
      const len = Math.hypot(qw, qx, qy, qz) || 1;
      rotations[outIdx * 4] = qw / len;
      rotations[outIdx * 4 + 1] = qx / len;
      rotations[outIdx * 4 + 2] = qy / len;
      rotations[outIdx * 4 + 3] = qz / len;
    }

    outIdx++;
  }

  return {
    format: 'spz',
    count: outIdx,
    originalCount: count,
    antialiased: (hdr.flags & SPZ_FLAG_ANTIALIASED) !== 0,
    positions: outIdx === outCount ? positions : positions.subarray(0, outIdx * 3),
    scales: outIdx === outCount ? scales : scales.subarray(0, outIdx * 3),
    rotations: outIdx === outCount ? rotations : rotations.subarray(0, outIdx * 4),
    colors: outIdx === outCount ? colors : colors.subarray(0, outIdx * 4),
    boundsMin: [Number.isFinite(minX) ? minX : 0, Number.isFinite(minY) ? minY : 0, Number.isFinite(minZ) ? minZ : 0],
    boundsMax: [Number.isFinite(maxX) ? maxX : 0, Number.isFinite(maxY) ? maxY : 0, Number.isFinite(maxZ) ? maxZ : 0],
  };
}

/** Encodes a DecodedSplatCloud into Niantic SPZ v3 uncompressed bytes (smallest-three 32-bit quaternions). */
export function encodeSpzV3Uncompressed(cloud: DecodedSplatCloud, fractionalBits = 12): Uint8Array {
  const count = cloud.count;
  const totalBytes = 16 + count * 9 + count + count * 3 + count * 3 + count * 4;
  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer);
  view.setUint32(0, SPZ_MAGIC, true);
  view.setUint32(4, 3, true); // version 3
  view.setUint32(8, count, true);
  view.setUint8(12, 0); // shDegree = 0
  view.setUint8(13, fractionalBits);
  view.setUint8(14, cloud.antialiased ? SPZ_FLAG_ANTIALIASED : 0);
  view.setUint8(15, 0);

  let cursor = 16;
  const posScale = 1 << fractionalBits;
  for (let i = 0; i < count * 3; i++) {
    const fixed = Math.max(-8388608, Math.min(8388607, Math.round(cloud.positions[i]! * posScale)));
    out[cursor] = fixed & 0xff;
    out[cursor + 1] = (fixed >> 8) & 0xff;
    out[cursor + 2] = (fixed >> 16) & 0xff;
    cursor += 3;
  }
  for (let i = 0; i < count; i++) {
    out[cursor++] = cloud.colors[i * 4 + 3]!;
  }
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < 3; c++) {
      const srgb = cloud.colors[i * 4 + c]! / 255;
      const shDc = (srgb - 0.5) / SH_C0;
      const enc = clamp01(shDc * 0.15 + 0.5);
      out[cursor++] = Math.round(enc * 255);
    }
  }
  for (let i = 0; i < count * 3; i++) {
    const logS = Math.log(Math.max(1e-5, cloud.scales[i]!));
    out[cursor++] = Math.max(0, Math.min(255, Math.round((logS + 10) * 16)));
  }
  const invSqrt2 = Math.SQRT1_2;
  for (let i = 0; i < count; i++) {
    // Convert (w, x, y, z) -> SPZ (x, y, z, w)
    const q = [
      cloud.rotations[i * 4 + 1]!,
      cloud.rotations[i * 4 + 2]!,
      cloud.rotations[i * 4 + 3]!,
      cloud.rotations[i * 4]!,
    ];
    const len = Math.hypot(q[0]!, q[1]!, q[2]!, q[3]!) || 1;
    q[0] = q[0]! / len;
    q[1] = q[1]! / len;
    q[2] = q[2]! / len;
    q[3] = q[3]! / len;

    let iLargest = 0;
    for (let c = 1; c < 4; c++) {
      if (Math.abs(q[c]!) > Math.abs(q[iLargest]!)) iLargest = c;
    }
    const negate = q[iLargest]! < 0;
    let comp = iLargest >>> 0;
    for (let c = 0; c < 4; c++) {
      if (c === iLargest) continue;
      const negbit = (q[c]! < 0) !== negate ? 1 : 0;
      const mag = Math.min(511, Math.round((511 * Math.abs(q[c]!)) / invSqrt2));
      comp = (((comp << 10) | (negbit << 9) | mag) >>> 0);
    }
    view.setUint32(cursor, comp, true);
    cursor += 4;
  }
  return out;
}

/** Encodes a DecodedSplatCloud into standard SPZ v2 uncompressed bytes (gzip via compressGzipBytes for .spz file). */
export function encodeSpzUncompressed(cloud: DecodedSplatCloud, fractionalBits = 12): Uint8Array {
  const count = cloud.count;
  const totalBytes = 16 + count * 9 + count + count * 3 + count * 3 + count * 3;
  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer);
  view.setUint32(0, SPZ_MAGIC, true);
  view.setUint32(4, 2, true); // version 2
  view.setUint32(8, count, true);
  view.setUint8(12, 0); // shDegree = 0
  view.setUint8(13, fractionalBits);
  view.setUint8(14, 0); // flags
  view.setUint8(15, 0);

  let cursor = 16;
  const posScale = 1 << fractionalBits;
  for (let i = 0; i < count * 3; i++) {
    const fixed = Math.max(-8388608, Math.min(8388607, Math.round(cloud.positions[i]! * posScale)));
    out[cursor] = fixed & 0xff;
    out[cursor + 1] = (fixed >> 8) & 0xff;
    out[cursor + 2] = (fixed >> 16) & 0xff;
    cursor += 3;
  }

  for (let i = 0; i < count; i++) {
    out[cursor++] = cloud.colors[i * 4 + 3]!;
  }

  for (let i = 0; i < count; i++) {
    for (let c = 0; c < 3; c++) {
      const srgb = cloud.colors[i * 4 + c]! / 255;
      const shDc = (srgb - 0.5) / SH_C0;
      const enc = clamp01(shDc * 0.15 + 0.5);
      out[cursor++] = Math.round(enc * 255);
    }
  }

  for (let i = 0; i < count * 3; i++) {
    const logS = Math.log(Math.max(1e-4, cloud.scales[i]!));
    out[cursor++] = Math.max(0, Math.min(255, Math.round((logS + 10) * 16)));
  }

  for (let i = 0; i < count; i++) {
    const qw = cloud.rotations[i * 4]!;
    let qx = cloud.rotations[i * 4 + 1]!;
    let qy = cloud.rotations[i * 4 + 2]!;
    let qz = cloud.rotations[i * 4 + 3]!;
    if (qw < 0) {
      qx = -qx;
      qy = -qy;
      qz = -qz;
    }
    out[cursor++] = Math.max(0, Math.min(255, Math.round((qx + 1) * 127.5)));
    out[cursor++] = Math.max(0, Math.min(255, Math.round((qy + 1) * 127.5)));
    out[cursor++] = Math.max(0, Math.min(255, Math.round((qz + 1) * 127.5)));
  }

  return out;
}

/** Validates .ply or .spz binary bytes and extracts format + gaussian count cleanly (server & browser safe). */
export async function inspectSplatBytes(
  bytes: Uint8Array,
  formatHint?: SplatFormat,
): Promise<SplatHeaderInfo> {
  if (bytes.byteLength < 16) {
    throw new Error('Splat file is too small to be a valid .ply or .spz asset');
  }
  if (bytes.byteLength > SPLAT_MAX_BYTES) {
    throw new Error(`Splat file exceeds ${Math.round(SPLAT_MAX_BYTES / (1024 * 1024))} MB safety limit`);
  }

  if (isPlyBytes(bytes)) {
    const hdr = parsePlyHeader(bytes);
    return { format: 'ply', gaussianCount: hdr.gaussianCount };
  }

  if (isGzipBytes(bytes)) {
    const uncompressed = await decompressGzipBytes(bytes);
    const hdr = parseSpzHeaderFromUncompressed(uncompressed);
    return {
      format: 'spz',
      gaussianCount: hdr.gaussianCount,
      version: hdr.version,
      shDegree: hdr.shDegree,
    };
  }

  if (isZstdBytes(bytes)) {
    throw new Error(SPZ_V4_ZSTD_ERROR);
  }

  if (isRawSpzBytes(bytes)) {
    const hdr = parseSpzHeaderFromUncompressed(bytes);
    return {
      format: 'spz',
      gaussianCount: hdr.gaussianCount,
      version: hdr.version,
      shDegree: hdr.shDegree,
    };
  }

  throw new Error(
    `Unrecognized splat binary${formatHint ? ` (declared .${formatHint})` : ''}: expected standard 3DGS .ply or gzip .spz (NGSP)`,
  );
}

/** Full browser+Node decoder for .ply and .spz Gaussian Splat clouds. */
export async function decodeSplatBytes(
  bytes: Uint8Array,
  formatHint?: SplatFormat,
  options?: DecodeSplatOptions,
): Promise<DecodedSplatCloud> {
  if (bytes.byteLength < 16) {
    throw new Error('Splat file is too small to be a valid .ply or .spz asset');
  }
  if (bytes.byteLength > SPLAT_MAX_BYTES) {
    throw new Error(`Splat file exceeds ${Math.round(SPLAT_MAX_BYTES / (1024 * 1024))} MB safety limit`);
  }
  if (isPlyBytes(bytes)) {
    return decodePlySplat(bytes, options);
  }
  if (isGzipBytes(bytes)) {
    const uncompressed = await decompressGzipBytes(bytes);
    return decodeSpzUncompressed(uncompressed, options);
  }
  if (isZstdBytes(bytes)) {
    throw new Error(SPZ_V4_ZSTD_ERROR);
  }
  if (isRawSpzBytes(bytes)) {
    return decodeSpzUncompressed(bytes, options);
  }
  throw new Error(
    `Cannot decode splat${formatHint ? ` (.${formatHint})` : ''}: invalid .ply or .spz signature`,
  );
}

/**
 * Deterministic binary_little_endian 3DGS .ply generator producing a walkable gothic stone
 * chapel nave (~4,800 Gaussians: flagstones, arches, pews, lancet moonlight windows, altar, candles).
 * Ideal for $0 offline 60-120 FPS WebGL2 verification before Phase 3B GPU baking.
 */
export function generateSyntheticChapelSplatPly(seed = 42): Uint8Array {
  let rng = seed >>> 0 || 1;
  const rand = (): number => {
    rng ^= rng << 13;
    rng ^= rng >>> 17;
    rng ^= rng << 5;
    return (rng >>> 0) / 4294967296;
  };

  interface SplatSample {
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    r: number;
    g: number;
    b: number;
    a: number;
  }

  const splats: SplatSample[] = [];
  const push = (
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    r: number,
    g: number,
    b: number,
    a = 0.92,
  ) => {
    const jitter = (rand() - 0.5) * 0.05;
    splats.push({
      x,
      y,
      z,
      sx,
      sy,
      sz,
      r: clamp01(r + jitter),
      g: clamp01(g + jitter * 0.9),
      b: clamp01(b + jitter * 0.8),
      a: clamp01(a),
    });
  };

  // 1. Damp flagstone nave floor (x in [-4.2, 4.2], z in [-5.5, 4.5], y = 0)
  for (let gx = -14; gx <= 14; gx++) {
    for (let gz = -18; gz <= 15; gz++) {
      const x = gx * 0.3 + (rand() - 0.5) * 0.04;
      const z = gz * 0.3 + (rand() - 0.5) * 0.04;
      const isAisle = Math.abs(x) < 1.1;
      const base = isAisle ? 0.24 : 0.17;
      const warmGlow = Math.max(0, 1 - Math.hypot(x, z + 4.4) / 3.2) * 0.18;
      push(x, 0.0, z, 0.19, 0.035, 0.19, base + warmGlow * 1.1, base + warmGlow * 0.75, base * 1.08 + warmGlow * 0.2, 0.95);
    }
  }

  // 2. Left & right carved limestone walls with tall moonlight lancet windows
  for (const side of [-1, 1]) {
    const wx = side * 4.25;
    for (let iz = -16; iz <= 14; iz++) {
      const z = iz * 0.32;
      for (let iy = 0; iy <= 12; iy++) {
        const y = iy * 0.36 + 0.18;
        const inWindowZ = Math.abs(((z + 6.0) % 2.6) - 1.3) < 0.42;
        const inWindowY = y > 1.5 && y < 4.1;
        if (inWindowZ && inWindowY) {
          // Cool silver-blue moonlight lancet glass
          push(wx, y, z, 0.08, 0.22, 0.2, 0.45, 0.62, 0.85, 0.9);
        } else {
          const shade = 0.21 + (y / 5.0) * 0.07;
          push(wx, y, z, 0.09, 0.24, 0.22, shade * 0.98, shade * 0.96, shade * 1.06, 0.94);
        }
      }
    }
  }

  // 3. Back apse stone wall behind altar (z = -5.6) + pointed rose window
  for (let ix = -13; ix <= 13; ix++) {
    const x = ix * 0.32;
    for (let iy = 0; iy <= 14; iy++) {
      const y = iy * 0.36 + 0.18;
      const distRose = Math.hypot(x, y - 3.6);
      if (distRose < 0.95) {
        const ring = distRose < 0.45 ? [0.85, 0.52, 0.28] : [0.38, 0.56, 0.86];
        push(x, y, -5.55, 0.2, 0.2, 0.08, ring[0]!, ring[1]!, ring[2]!, 0.92);
      } else {
        const warm = Math.max(0, 1 - Math.hypot(x, y - 1.3) / 2.6) * 0.22;
        push(x, y, -5.6, 0.23, 0.23, 0.09, 0.2 + warm * 1.2, 0.19 + warm * 0.78, 0.22 + warm * 0.25, 0.95);
      }
    }
  }

  // 4. Five gothic vaulted ceiling rib arches
  for (const az of [-4.6, -2.3, 0.0, 2.3, 4.4]) {
    for (let s = 0; s <= 26; s++) {
      const t = s / 26;
      const angle = t * Math.PI;
      const x = Math.cos(angle) * 4.15;
      const peakBoost = Math.pow(Math.sin(angle), 1.4) * 0.9;
      const y = 3.9 + Math.sin(angle) * 1.65 + peakBoost;
      push(x, y, az, 0.22, 0.22, 0.24, 0.27, 0.26, 0.29, 0.94);
    }
  }

  // 5. Two rows of weathered dark-oak pews flanking the center aisle
  for (const side of [-1, 1]) {
    for (const pz of [-2.4, -1.2, 0.0, 1.2, 2.4]) {
      for (let ix = 0; ix < 10; ix++) {
        const x = side * (1.35 + ix * 0.24);
        // Bench seat
        push(x, 0.52, pz, 0.16, 0.07, 0.16, 0.31, 0.2, 0.12, 0.96);
        // Backrest
        push(x, 0.95, pz + 0.16, 0.16, 0.22, 0.06, 0.26, 0.17, 0.1, 0.96);
      }
    }
  }

  // 6. Stone altar + crimson altar cloth + twin golden candle braziers (z = -4.5)
  for (let ix = -6; ix <= 6; ix++) {
    const x = ix * 0.22;
    push(x, 0.55, -4.5, 0.18, 0.42, 0.34, 0.34, 0.32, 0.33, 0.98);
    if (Math.abs(ix) <= 3) {
      push(x, 0.98, -4.45, 0.17, 0.12, 0.36, 0.62, 0.15, 0.18, 0.97);
    }
  }
  for (const cx of [-1.45, -0.95, 0.95, 1.45]) {
    // Brass candelabra stem
    for (let iy = 0; iy < 4; iy++) {
      push(cx, 0.45 + iy * 0.25, -4.4, 0.05, 0.14, 0.05, 0.72, 0.55, 0.24, 0.96);
    }
    // Warm golden candle flame + soft amber halo
    push(cx, 1.52, -4.4, 0.08, 0.14, 0.08, 1.0, 0.88, 0.45, 0.98);
    push(cx, 1.56, -4.4, 0.32, 0.32, 0.32, 0.96, 0.62, 0.2, 0.28);
  }

  // 7. Subtle moonlit dust motes floating across nave shafts
  for (let m = 0; m < 120; m++) {
    const x = (rand() - 0.5) * 6.8;
    const y = 0.7 + rand() * 3.6;
    const z = -4.5 + rand() * 8.0;
    push(x, y, z, 0.05, 0.05, 0.05, 0.78, 0.82, 0.92, 0.24);
  }

  // Serialize to standard binary_little_endian 3DGS .ply
  // Properties per vertex: 14 float32 = 56 bytes (x,y,z, f_dc_0..2, opacity, scale_0..2, rot_0..3)
  const headerStr = [
    'ply',
    'format binary_little_endian 1.0',
    'comment Generated by Charter Worlds Phase 3A synthetic 3DGS chapel fixture',
    `element vertex ${splats.length}`,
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
    'end_header',
    '',
  ].join('\n');

  const headerBytes = new TextEncoder().encode(headerStr);
  const stride = 14 * 4;
  const out = new Uint8Array(headerBytes.byteLength + splats.length * stride);
  out.set(headerBytes, 0);
  const view = new DataView(out.buffer);

  for (let i = 0; i < splats.length; i++) {
    const s = splats[i]!;
    const o = headerBytes.byteLength + i * stride;
    view.setFloat32(o + 0, s.x, true);
    view.setFloat32(o + 4, s.y, true);
    view.setFloat32(o + 8, s.z, true);
    view.setFloat32(o + 12, (s.r - 0.5) / SH_C0, true);
    view.setFloat32(o + 16, (s.g - 0.5) / SH_C0, true);
    view.setFloat32(o + 20, (s.b - 0.5) / SH_C0, true);
    const clampedA = Math.max(0.01, Math.min(0.995, s.a));
    view.setFloat32(o + 24, Math.log(clampedA / (1 - clampedA)), true);
    view.setFloat32(o + 28, Math.log(Math.max(0.002, s.sx)), true);
    view.setFloat32(o + 32, Math.log(Math.max(0.002, s.sy)), true);
    view.setFloat32(o + 36, Math.log(Math.max(0.002, s.sz)), true);
    view.setFloat32(o + 40, 1.0, true); // rot_0 = w
    view.setFloat32(o + 44, 0.0, true);
    view.setFloat32(o + 48, 0.0, true);
    view.setFloat32(o + 52, 0.0, true);
  }

  return out;
}
