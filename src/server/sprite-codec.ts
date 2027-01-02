// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/sprite-codec.ts
// Straight-RGBA border-dilated <= 128 KiB WebP standee sprite encoder via `sharp`.
// IMPORTANT: Stores STRAIGHT RGBA on disk (`premultipliedAlpha: false`) so `standee-pass.ts`
// premultiplies RGBA exactly once before `texSubImage3D` — avoiding RGB * alpha^2 dark halos!

import { createHash } from 'node:crypto';
import { basename, extname } from 'node:path';
import sharp, { type Metadata, type OverlayOptions } from 'sharp';

export const SPRITE_UPLOAD_MAX_BYTES = 4 * 1024 * 1024; // 4 MiB raw upload cap
export const SPRITE_OUTPUT_MAX_BYTES = 131_072; // 128 KiB compressed WebP ceiling
export const SPRITE_MAX_DIM_PX = 4096;

export type StandeeSpriteKind =
  | 'cutout-1dir'
  | 'turnaround-4dir'
  | 'turnaround-8dir'
  | 'prop-strip';

export interface EncodeStandeeSpriteOptions {
  readonly kind?: StandeeSpriteKind;
  /** Required (1..8) when `kind === 'prop-strip'`; ignored for fixed character kinds. */
  readonly frameCount?: number;
  readonly maxBytes?: number;
}

export interface EncodedStandeeSprite {
  readonly buffer: Buffer;
  readonly sha256: string;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly byteLength: number;
  readonly qualityUsed: number;
  readonly kind: StandeeSpriteKind;
  readonly frameCount: number;
  readonly premultipliedAlpha: false;
}

export class SpriteCodecError extends Error {
  readonly code: 'PAYLOAD_TOO_LARGE' | 'INVALID_SPRITE' | 'DIMENSIONS_EXCEEDED';

  constructor(
    code: 'PAYLOAD_TOO_LARGE' | 'INVALID_SPRITE' | 'DIMENSIONS_EXCEEDED',
    message: string,
  ) {
    super(message);
    this.name = 'SpriteCodecError';
    this.code = code;
  }
}

export function frameCountForStandeeKind(kind: StandeeSpriteKind, requestedFrameCount?: number): number {
  if (kind === 'turnaround-8dir') return 8;
  if (kind === 'turnaround-4dir') return 4;
  if (kind === 'prop-strip') {
    const fc = requestedFrameCount ?? 1;
    if (!Number.isInteger(fc) || fc < 1 || fc > 8) {
      throw new SpriteCodecError(
        'INVALID_SPRITE',
        `prop-strip frameCount must be an integer between 1 and 8 (got ${String(requestedFrameCount)}).`,
      );
    }
    return fc;
  }
  return 1;
}

/**
 * Dilates 1–2 px of opaque-neighbor RGB outward into low-alpha / transparent border pixels
 * on **straight RGBA** without darkening or premultiplying RGB by alpha.
 * Keeps `alpha` strictly unchanged so WebP stores clean straight RGBA for single-pass
 * premultiplication in `standee-pass.ts` (`premultiplyAndDilateRgba`).
 */
export function dilateStraightRgbaBorder(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  passes: number = 2,
): Uint8Array {
  const pixelCount = width * height;
  const out = new Uint8Array(rgba);
  // Track which pixels hold valid (non-fringe) RGB color to bleed outward
  let known = new Uint8Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    if (out[i * 4 + 3]! >= 32) {
      known[i] = 1;
    }
  }

  for (let pass = 0; pass < passes; pass++) {
    const nextRgb = new Uint8Array(out);
    const nextKnown = new Uint8Array(known);
    let changed = false;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (known[idx]) continue;

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let count = 0;

        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            const nIdx = ny * width + nx;
            if (!known[nIdx]) continue;
            const nOff = nIdx * 4;
            rSum += out[nOff]!;
            gSum += out[nOff + 1]!;
            bSum += out[nOff + 2]!;
            count++;
          }
        }

        if (count > 0) {
          const off = idx * 4;
          nextRgb[off] = Math.round(rSum / count);
          nextRgb[off + 1] = Math.round(gSum / count);
          nextRgb[off + 2] = Math.round(bSum / count);
          // Alpha stays untouched! Straight RGBA preserved on disk.
          nextKnown[idx] = 1;
          changed = true;
        }
      }
    }

    out.set(nextRgb);
    known = nextKnown;
    if (!changed) break;
  }

  return out;
}

/**
 * Aligns a sprite strip's horizontal pixel width to an exact multiple of `frameCount` (`1..8`),
 * clamped within `[frameCount * 8, floor(SPRITE_MAX_DIM_PX / frameCount) * frameCount]`.
 * Guarantees `widthPx % frameCount === 0` so non-power-of-two `prop-strip` sheets (`3, 5, 6, 7` frames)
 * never suffer 1px drift or row-stride shear in `texSubImage3D`.
 */
export function alignWidthToFrames(rawWidth: number, frameCount: number): number {
  const fc = Math.max(1, Math.min(8, Math.floor(frameCount)));
  const minW = Math.max(fc * 8, Math.round(rawWidth));
  const maxAligned = Math.floor(SPRITE_MAX_DIM_PX / fc) * fc;
  const aligned = Math.max(fc * 8, Math.floor(minW / fc) * fc);
  return Math.min(maxAligned, aligned);
}

/**
 * Validates, straight-RGBA border-dilates, and adaptively encodes an uploaded character/prop
 * cutout or horizontal turnaround/prop-strip into a `<= 128 KiB` `.webp` asset.
 */
export async function encodeStandeeSpriteWebp(
  inputBuffer: Buffer,
  options: EncodeStandeeSpriteOptions = {},
): Promise<EncodedStandeeSprite> {
  if (!Buffer.isBuffer(inputBuffer) || inputBuffer.byteLength < 12) {
    throw new SpriteCodecError('INVALID_SPRITE', 'Sprite image buffer is empty or malformed.');
  }
  if (inputBuffer.byteLength > SPRITE_UPLOAD_MAX_BYTES) {
    throw new SpriteCodecError(
      'PAYLOAD_TOO_LARGE',
      `Sprite upload (${inputBuffer.byteLength} bytes) exceeds 4 MiB ceiling.`,
    );
  }

  const kind: StandeeSpriteKind =
    options.kind === 'turnaround-4dir' ||
    options.kind === 'turnaround-8dir' ||
    options.kind === 'prop-strip'
      ? options.kind
      : 'cutout-1dir';
  const frameCount = frameCountForStandeeKind(kind, options.frameCount);
  const maxBytes = Math.min(
    SPRITE_OUTPUT_MAX_BYTES,
    Math.max(2048, options.maxBytes ?? SPRITE_OUTPUT_MAX_BYTES),
  );

  let meta: Metadata;
  try {
    meta = await sharp(inputBuffer, { limitInputPixels: SPRITE_MAX_DIM_PX * SPRITE_MAX_DIM_PX })
      .metadata();
  } catch {
    throw new SpriteCodecError(
      'INVALID_SPRITE',
      'Unable to decode uploaded sprite image (expected valid PNG, WebP, or JPEG).',
    );
  }

  const srcW = meta.width ?? 0;
  const srcH = meta.height ?? 0;
  if (srcW < 1 || srcH < 1) {
    throw new SpriteCodecError('INVALID_SPRITE', 'Sprite image has invalid dimensions.');
  }
  if (srcW > SPRITE_MAX_DIM_PX || srcH > SPRITE_MAX_DIM_PX) {
    throw new SpriteCodecError(
      'DIMENSIONS_EXCEEDED',
      `Sprite dimensions (${srcW}x${srcH}) exceed ${SPRITE_MAX_DIM_PX}x${SPRITE_MAX_DIM_PX} limit.`,
    );
  }

  const maxTargetH = 768;
  const maxTargetW =
    frameCount >= 7 ? 2048 : frameCount >= 4 ? 1536 : frameCount >= 2 ? 1024 : 768;
  const initialScale = Math.min(1, maxTargetW / srcW, maxTargetH / srcH);
  const baseW = alignWidthToFrames(Math.max(frameCount * 8, Math.round(srcW * initialScale)), frameCount);
  const baseH = Math.max(16, Math.round(srcH * initialScale));

  const tryAtScale = async (scale: number): Promise<EncodedStandeeSprite | null> => {
    const targetW = alignWidthToFrames(Math.max(frameCount * 8, Math.round(baseW * scale)), frameCount);
    const targetH = Math.max(16, Math.round(baseH * scale));

    const { data, info } = await sharp(inputBuffer, {
      limitInputPixels: SPRITE_MAX_DIM_PX * SPRITE_MAX_DIM_PX,
    })
      .resize(targetW, targetH, { fit: 'fill' })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const dilated = dilateStraightRgbaBorder(data, info.width, info.height, 2);

    const encodeAtQ = (quality: number) =>
      sharp(dilated, {
        raw: { width: info.width, height: info.height, channels: 4 },
      })
        .webp({ quality, alphaQuality: Math.max(70, Math.min(95, quality + 10)), effort: 4 })
        .toBuffer();

    let lo = 25;
    let hi = 90;
    let bestBuf: Buffer | null = null;
    let bestQ = 25;

    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const cand = await encodeAtQ(mid);
      if (cand.byteLength <= maxBytes) {
        bestBuf = cand;
        bestQ = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    if (!bestBuf) return null;
    return {
      buffer: bestBuf,
      sha256: createHash('sha256').update(bestBuf).digest('hex'),
      widthPx: info.width,
      heightPx: info.height,
      byteLength: bestBuf.byteLength,
      qualityUsed: bestQ,
      kind,
      frameCount,
      premultipliedAlpha: false,
    };
  };

  for (const scale of [1.0, 0.75, 0.55, 0.4, 0.28, 0.2]) {
    const encoded = await tryAtScale(scale);
    if (encoded && encoded.byteLength <= maxBytes) {
      return encoded;
    }
  }

  throw new SpriteCodecError(
    'INVALID_SPRITE',
    `Unable to encode WebP standee sprite under ${maxBytes} bytes.`,
  );
}

const DIRECTION_TOKEN_ORDER: Readonly<Record<string, number>> = Object.freeze({
  n: 0,
  north: 0,
  front: 0,
  ne: 1,
  northeast: 1,
  north_east: 1,
  fl: 1,
  frontleft: 1,
  front_left: 1,
  e: 2,
  east: 2,
  left: 2,
  se: 3,
  southeast: 3,
  south_east: 3,
  bl: 3,
  backleft: 3,
  back_left: 3,
  s: 4,
  south: 4,
  back: 4,
  sw: 5,
  southwest: 5,
  south_west: 5,
  br: 5,
  backright: 5,
  back_right: 5,
  w: 6,
  west: 6,
  right: 6,
  nw: 7,
  northwest: 7,
  north_west: 7,
  fr: 7,
  frontright: 7,
  front_right: 7,
});

function extractDirectionRank(filePath: string): number | null {
  const stem = basename(filePath, extname(filePath)).toLowerCase();
  const tokens = stem.split(/[^a-z0-9]+/).filter(Boolean);
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (i > 0) {
      const compound = `${tokens[i - 1]!}_${tokens[i]!}`;
      if (Object.prototype.hasOwnProperty.call(DIRECTION_TOKEN_ORDER, compound)) {
        return DIRECTION_TOKEN_ORDER[compound]!;
      }
    }
    const tok = tokens[i]!;
    if (Object.prototype.hasOwnProperty.call(DIRECTION_TOKEN_ORDER, tok)) {
      return DIRECTION_TOKEN_ORDER[tok]!;
    }
  }
  return null;
}

/**
 * Deterministically orders directional turnaround frame file paths in clockwise order
 * (`N, NE, E, SE, S, SW, W, NW`) when all filenames carry distinct recognized compass tokens;
 * otherwise falls back to deterministic lexicographical filename sorting.
 */
export function sortDirectionalFramePaths(filePaths: readonly string[]): string[] {
  const ranked = filePaths.map((p) => ({ path: p, base: basename(p), rank: extractDirectionRank(p) }));
  const allRecognized = ranked.length > 0 && ranked.every((r) => r.rank !== null);
  if (allRecognized) {
    const uniqueRanks = new Set(ranked.map((r) => r.rank));
    if (uniqueRanks.size === ranked.length) {
      return ranked
        .sort((a, b) => a.rank! - b.rank!)
        .map((r) => r.path);
    }
  }
  return [...filePaths].sort((a, b) => {
    const ba = basename(a);
    const bb = basename(b);
    return ba < bb ? -1 : ba > bb ? 1 : a < b ? -1 : a > b ? 1 : 0;
  });
}

export interface StitchTurnaroundFramesOptions {
  readonly kind?: StandeeSpriteKind;
  readonly frameCount?: number;
  readonly maxBytes?: number;
}

export interface StitchedStripPng {
  readonly pngBuffer: Buffer;
  readonly kind: StandeeSpriteKind;
  readonly frameCount: number;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly cellWidthPx: number;
  readonly cellHeightPx: number;
}

/**
 * Normalizes 1..8 separate directional or prop-state RGBA frame buffers to uniform cell bounds
 * with bottom-center foot alignment and composites them left-to-right into a lossless horizontal
 * RGBA PNG strip ready for single-pass `encodeStandeeSpriteWebp` encoding.
 */
export async function stitchTurnaroundFramesToPng(
  frameBuffers: readonly Buffer[],
  options: StitchTurnaroundFramesOptions = {},
): Promise<StitchedStripPng> {
  if (!Array.isArray(frameBuffers) || frameBuffers.length < 1 || frameBuffers.length > 8) {
    throw new SpriteCodecError(
      'INVALID_SPRITE',
      `Expected between 1 and 8 frame buffers to stitch (got ${Array.isArray(frameBuffers) ? frameBuffers.length : 0}).`,
    );
  }

  const inferredKind: StandeeSpriteKind =
    options.kind ??
    (frameBuffers.length === 8
      ? 'turnaround-8dir'
      : frameBuffers.length === 4
        ? 'turnaround-4dir'
        : frameBuffers.length === 1
          ? 'cutout-1dir'
          : 'prop-strip');

  const expectedFrameCount = frameCountForStandeeKind(
    inferredKind,
    options.frameCount ?? frameBuffers.length,
  );
  if (frameBuffers.length !== expectedFrameCount) {
    throw new SpriteCodecError(
      'INVALID_SPRITE',
      `Sprite kind "${inferredKind}" requires ${expectedFrameCount} frame(s), received ${frameBuffers.length}.`,
    );
  }

  const metas: Array<{ width: number; height: number }> = [];
  for (let i = 0; i < frameBuffers.length; i++) {
    const buf = frameBuffers[i];
    if (!Buffer.isBuffer(buf) || buf.byteLength < 12) {
      throw new SpriteCodecError(
        'INVALID_SPRITE',
        `Frame #${i + 1} buffer is empty or malformed.`,
      );
    }
    if (buf.byteLength > SPRITE_UPLOAD_MAX_BYTES) {
      throw new SpriteCodecError(
        'PAYLOAD_TOO_LARGE',
        `Frame #${i + 1} (${buf.byteLength} bytes) exceeds 4 MiB upload cap.`,
      );
    }
    let meta: Metadata;
    try {
      meta = await sharp(buf, { limitInputPixels: SPRITE_MAX_DIM_PX * SPRITE_MAX_DIM_PX }).metadata();
    } catch {
      throw new SpriteCodecError(
        'INVALID_SPRITE',
        `Unable to decode frame #${i + 1} (expected valid PNG, WebP, or JPEG).`,
      );
    }
    const w = meta.width ?? 0;
    const h = meta.height ?? 0;
    if (w < 1 || h < 1) {
      throw new SpriteCodecError('INVALID_SPRITE', `Frame #${i + 1} has invalid dimensions.`);
    }
    if (w > SPRITE_MAX_DIM_PX || h > SPRITE_MAX_DIM_PX) {
      throw new SpriteCodecError(
        'DIMENSIONS_EXCEEDED',
        `Frame #${i + 1} dimensions (${w}x${h}) exceed ${SPRITE_MAX_DIM_PX}x${SPRITE_MAX_DIM_PX} limit.`,
      );
    }
    metas.push({ width: w, height: h });
  }

  const rawMaxW = Math.max(...metas.map((m) => m.width));
  const rawMaxH = Math.max(...metas.map((m) => m.height));
  const maxStripW =
    expectedFrameCount >= 7
      ? 2048
      : expectedFrameCount >= 4
        ? 1536
        : expectedFrameCount >= 2
          ? 1024
          : 768;
  const maxCellW = Math.min(Math.floor(SPRITE_MAX_DIM_PX / expectedFrameCount), Math.floor(maxStripW / expectedFrameCount));
  const maxCellH = Math.min(SPRITE_MAX_DIM_PX, 768);
  const fitScale = Math.min(1, maxCellW / rawMaxW, maxCellH / rawMaxH);

  const cellW = Math.max(8, Math.min(maxCellW, Math.round(rawMaxW * fitScale)));
  const cellH = Math.max(16, Math.min(maxCellH, Math.round(rawMaxH * fitScale)));
  const stripW = cellW * expectedFrameCount;

  const composites: OverlayOptions[] = [];
  for (let i = 0; i < frameBuffers.length; i++) {
    const rendered = await sharp(frameBuffers[i]!, {
      limitInputPixels: SPRITE_MAX_DIM_PX * SPRITE_MAX_DIM_PX,
    })
      .resize(cellW, cellH, { fit: 'inside', withoutEnlargement: false })
      .ensureAlpha()
      .png()
      .toBuffer({ resolveWithObject: true });

    const rw = rendered.info.width;
    const rh = rendered.info.height;
    const left = i * cellW + Math.floor((cellW - rw) / 2);
    const top = Math.max(0, cellH - rh); // bottom-center foot alignment
    composites.push({ input: rendered.data, left, top });
  }

  const pngBuffer = await sharp({
    create: {
      width: stripW,
      height: cellH,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite(composites)
    .png({ compressionLevel: 6 })
    .toBuffer();

  return {
    pngBuffer,
    kind: inferredKind,
    frameCount: expectedFrameCount,
    widthPx: stripW,
    heightPx: cellH,
    cellWidthPx: cellW,
    cellHeightPx: cellH,
  };
}

/**
 * Stitches 1..8 separate directional or prop-state RGBA frame buffers with bottom-center foot
 * alignment into a horizontal strip and encodes it through `encodeStandeeSpriteWebp`
 * (straight-RGBA border dilation, `widthPx % frameCount === 0`, adaptive `<= 128 KiB` WebP).
 */
export async function stitchTurnaroundFramesToStrip(
  frameBuffers: readonly Buffer[],
  options: StitchTurnaroundFramesOptions = {},
): Promise<EncodedStandeeSprite> {
  const stitched = await stitchTurnaroundFramesToPng(frameBuffers, options);
  return encodeStandeeSpriteWebp(stitched.pngBuffer, {
    kind: stitched.kind,
    frameCount: stitched.frameCount,
    maxBytes: options.maxBytes,
  });
}
