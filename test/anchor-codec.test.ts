// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  buildWavFromPcm16,
  computeImageCosineSimilarity,
  encodeAnchorJpeg,
  generateSyntheticRoomImage,
} from '../src/shared/anchor-codec.js';
import { formatGenie4WorldSetupPayload } from '../src/shared/prompt-compiler.js';
import { ANCHOR_HEIGHT, ANCHOR_MAX_BYTES, ANCHOR_WIDTH } from '../src/shared/schema.js';

describe('anchor-codec (<= 46 KB 1280x720 JPEG SCTP guarantee)', () => {
  it('encodes standard non-16:9 images into 1280x720 <= 46,000 byte JPEGs fitting 64 KB WebRTC SCTP', async () => {
    // 1024x1024 square synthetic image -> must center-crop to 1280x720
    const squareInput = await generateSyntheticRoomImage(7, 1024, 1024);
    const encoded = await encodeAnchorJpeg(squareInput, ANCHOR_MAX_BYTES);

    expect(encoded.payload.mimeType).toBe('image/jpeg');
    expect(encoded.payload.width).toBe(ANCHOR_WIDTH);
    expect(encoded.payload.height).toBe(ANCHOR_HEIGHT);
    expect(encoded.payload.byteLength).toBeLessThanOrEqual(ANCHOR_MAX_BYTES);
    expect(encoded.sha256).toMatch(/^[a-f0-9]{64}$/);

    const meta = await sharp(encoded.buffer).metadata();
    expect(meta.width).toBe(1280);
    expect(meta.height).toBe(720);
    expect(meta.format).toBe('jpeg');

    // Full JSON world_setup payload with prompt + base64 image must stay < 65,536 bytes (WebRTC SCTP limit)
    const wireJson = JSON.stringify(
      formatGenie4WorldSetupPayload({
        roomId: 'chapel-nave',
        compiledPrompt: 'First-person POV inside a stone chapel nave. '.repeat(25),
        seedImage: encoded.payload,
      }),
    );
    expect(Buffer.byteLength(wireJson, 'utf8')).toBeLessThan(65_536);
  });

  it('compresses extreme high-entropy random noise strictly under 46,000 bytes', async () => {
    const noisyRaw = Buffer.alloc(1280 * 720 * 3);
    // Deterministic PRNG high-entropy texture
    let x = 123456789;
    for (let i = 0; i < noisyRaw.length; i++) {
      x = (x * 1664525 + 1013904223) >>> 0;
      noisyRaw[i] = x & 0xff;
    }
    const noisyPng = await sharp(noisyRaw, {
      raw: { width: 1280, height: 720, channels: 3 },
    })
      .png()
      .toBuffer();

    const encoded = await encodeAnchorJpeg(noisyPng, ANCHOR_MAX_BYTES);
    expect(encoded.payload.byteLength).toBeLessThanOrEqual(ANCHOR_MAX_BYTES);
    const meta = await sharp(encoded.buffer).metadata();
    expect(meta.width).toBe(1280);
    expect(meta.height).toBe(720);
  });

  it('computes high cosine similarity for identical scenes and lower for distinct scenes', async () => {
    const imgA = await generateSyntheticRoomImage(11);
    const imgB = await generateSyntheticRoomImage(87);
    const sameSim = await computeImageCosineSimilarity(imgA, imgA);
    const diffSim = await computeImageCosineSimilarity(imgA, imgB);
    expect(sameSim).toBeGreaterThan(0.999);
    expect(diffSim).toBeLessThan(sameSim);
  });

  it('builds a valid 48 kHz stereo PCM16 RIFF WAV header', () => {
    const pcm = Buffer.alloc(48_000 * 2 * 2); // 1 second of silence
    const wav = buildWavFromPcm16([pcm], 48_000, 2);
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(wav.readUInt32LE(24)).toBe(48_000);
    expect(wav.readUInt16LE(22)).toBe(2);
    expect(wav.byteLength).toBe(44 + pcm.byteLength);
  });
});
