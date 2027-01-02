// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/anchor-codec.ts
// 1280x720 16:9 JPEG anchor encoder enforcing <= 44,000 byte WebRTC SCTP budget + WAV/similarity utilities.

import { createHash } from 'node:crypto';
import sharp from 'sharp';
import type { SeedImagePayload } from '../adapters/world-model-adapter.js';
import { ANCHOR_HEIGHT, ANCHOR_MAX_BYTES, ANCHOR_WIDTH } from '../shared/schema.js';

/** Hard pixel-decompression ceiling (25 MP) preventing PNG/WebP/JPEG decompression bombs on anchor upload. */
export const ANCHOR_MAX_INPUT_PIXELS = 25_000_000;

export interface EncodedAnchorResult {
  payload: SeedImagePayload;
  buffer: Buffer;
  sha256: string;
  qualityUsed: number;
}

/**
 * Center-crop/resize any input image buffer to 1280x720 JPEG and binary-search quality
 * so raw byte length is strictly <= maxBytes (default 46_000 bytes, keeping base64 JSON
 * safely under WebRTC's 65,536-byte SCTP data channel limit).
 */
export async function encodeAnchorJpeg(
  inputBuffer: Buffer,
  maxBytes: number = ANCHOR_MAX_BYTES,
): Promise<EncodedAnchorResult> {
  if (maxBytes <= 0 || maxBytes > ANCHOR_MAX_BYTES) {
    throw new Error(`maxBytes must be in (0, ${ANCHOR_MAX_BYTES}], received ${maxBytes}`);
  }

  // Normalize to 1280x720 cover crop once with bounded pixel decompression
  const normalized = await sharp(inputBuffer, { limitInputPixels: ANCHOR_MAX_INPUT_PIXELS })
    .resize(ANCHOR_WIDTH, ANCHOR_HEIGHT, { fit: 'cover', position: 'centre' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const encodeAt = async (quality: number, chromaSubsampling: '4:2:0' | '4:4:4' = '4:2:0') =>
    sharp(normalized.data, {
      raw: {
        width: normalized.info.width,
        height: normalized.info.height,
        channels: normalized.info.channels,
      },
    })
      .jpeg({ quality, mozjpeg: true, chromaSubsampling })
      .toBuffer();

  // Binary search quality in [20, 85] for the highest visual quality under maxBytes
  let low = 20;
  let high = 85;
  let bestBuf: Buffer | null = null;
  let bestQuality = 20;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = await encodeAt(mid);
    if (candidate.byteLength <= maxBytes) {
      bestBuf = candidate;
      bestQuality = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  // Extreme high-frequency noise fallback: slight Gaussian pre-blur at low quality while preserving 1280x720
  if (!bestBuf) {
    for (const [sigma, q] of [
      [0.8, 18],
      [1.4, 15],
      [2.2, 12],
      [3.5, 10],
    ] as const) {
      const candidate = await sharp(normalized.data, {
        raw: {
          width: normalized.info.width,
          height: normalized.info.height,
          channels: normalized.info.channels,
        },
      })
        .blur(sigma)
        .jpeg({ quality: q, mozjpeg: true, chromaSubsampling: '4:2:0' })
        .toBuffer();
      if (candidate.byteLength <= maxBytes) {
        bestBuf = candidate;
        bestQuality = q;
        break;
      }
    }
  }

  if (!bestBuf || bestBuf.byteLength > maxBytes) {
    throw new Error(
      `Unable to encode 1280x720 JPEG under ${maxBytes} bytes (smallest=${bestBuf?.byteLength ?? 'none'})`,
    );
  }

  const sha256 = createHash('sha256').update(bestBuf).digest('hex');
  return {
    buffer: bestBuf,
    sha256,
    qualityUsed: bestQuality,
    payload: {
      mimeType: 'image/jpeg',
      base64Data: bestBuf.toString('base64'),
      byteLength: bestBuf.byteLength,
      width: ANCHOR_WIDTH,
      height: ANCHOR_HEIGHT,
    },
  };
}

/** Generate a deterministic 1280x720 painterly gradient test image buffer (offline $0 helper). */
export async function generateSyntheticRoomImage(
  seed: number = 1,
  width: number = ANCHOR_WIDTH,
  height: number = ANCHOR_HEIGHT,
): Promise<Buffer> {
  const rgb = Buffer.alloc(width * height * 3);
  const rBase = (seed * 53) % 120;
  const gBase = (seed * 97) % 110;
  const bBase = (seed * 131) % 140;

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    for (let x = 0; x < width; x++) {
      const nx = x / width;
      const idx = (y * width + x) * 3;
      // Subtle arch silhouette + warm center glow
      const dx = nx - 0.5;
      const dy = ny - 0.45;
      const glow = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) * 2.2);
      rgb[idx] = Math.min(255, Math.floor(rBase + glow * 115 + ny * 25));
      rgb[idx + 1] = Math.min(255, Math.floor(gBase + glow * 85 + nx * 20));
      rgb[idx + 2] = Math.min(255, Math.floor(bBase + glow * 45 + (1 - ny) * 35));
    }
  }

  return sharp(rgb, { raw: { width, height, channels: 3 } }).jpeg({ quality: 80 }).toBuffer();
}

/**
 * Compute structural RGB cosine similarity in [0, 1] between two images downscaled to 64x36.
 * Used in Exp 3 to quantify architectural permanence alongside visual inspection.
 */
export async function computeImageCosineSimilarity(bufA: Buffer, bufB: Buffer): Promise<number> {
  const [rawA, rawB] = await Promise.all([
    sharp(bufA, { limitInputPixels: ANCHOR_MAX_INPUT_PIXELS }).resize(64, 36, { fit: 'fill' }).removeAlpha().raw().toBuffer(),
    sharp(bufB, { limitInputPixels: ANCHOR_MAX_INPUT_PIXELS }).resize(64, 36, { fit: 'fill' }).removeAlpha().raw().toBuffer(),
  ]);

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < rawA.length; i++) {
    const a = rawA[i]!;
    const b = rawB[i]!;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/** Wrap raw signed 16-bit LE PCM chunks (48 kHz stereo by default) into a standard RIFF WAV buffer. */
export function buildWavFromPcm16(
  pcmChunks: Buffer[],
  sampleRate: number = 48_000,
  channels: number = 2,
): Buffer {
  const pcmData = Buffer.concat(pcmChunks);
  const bitsPerSample = 16;
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcmData.byteLength, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM subchunk size
  header.writeUInt16LE(1, 20); // PCM audio format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcmData.byteLength, 40);

  return Buffer.concat([header, pcmData]);
}
