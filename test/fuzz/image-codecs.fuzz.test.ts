// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/image-codecs.fuzz.test.ts
// Property-based & adversarial fuzzing for sharp-backed sprite-codec.ts and anchor-codec.ts encoders.

import fc from 'fast-check';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { encodeAnchorJpeg } from '../../src/server/anchor-codec.js';
import {
  SPRITE_MAX_DIM_PX,
  SPRITE_OUTPUT_MAX_BYTES,
  SPRITE_UPLOAD_MAX_BYTES,
  SpriteCodecError,
  encodeStandeeSpriteWebp,
  type StandeeSpriteKind,
} from '../../src/server/sprite-codec.js';
import { ANCHOR_HEIGHT, ANCHOR_MAX_BYTES, ANCHOR_WIDTH } from '../../src/shared/schema.js';
import { fuzzAssertOptions } from './fuzz-config.js';

// Bounded default runs & interruptAfterTimeLimit so sharp-backed tests stay fast in PR CI and 600-run soak.
const MALFORMED_IMAGE_OPTIONS = fuzzAssertOptions(50, { minRuns: 10, interruptAfterTimeLimit: 6_000 });
const VALID_IMAGE_OPTIONS = fuzzAssertOptions(6, { minRuns: 3, interruptAfterTimeLimit: 4_000 });

function buildCraftedPngIhdr(width: number, height: number): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrLen = Buffer.alloc(4);
  ihdrLen.writeUInt32BE(13, 0);
  const ihdrType = Buffer.from('IHDR', 'ascii');
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width >>> 0, 0);
  ihdrData.writeUInt32BE(height >>> 0, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // RGBA
  const crc = Buffer.alloc(4, 0);
  return Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, crc]);
}

describe('Fuzz: Image Codecs (sprite-codec.ts & anchor-codec.ts)', () => {
  it('enforces SPRITE_UPLOAD_MAX_BYTES (4 MiB) cap with SpriteCodecError', async () => {
    const oversized = Buffer.alloc(SPRITE_UPLOAD_MAX_BYTES + 1, 0x89);
    try {
      await encodeStandeeSpriteWebp(oversized, { kind: 'cutout-1dir' });
      expect.unreachable('Expected PAYLOAD_TOO_LARGE');
    } catch (err) {
      expect(err).toBeInstanceOf(SpriteCodecError);
      expect((err as SpriteCodecError).code).toBe('PAYLOAD_TOO_LARGE');
    }
  });

  it('rejects malformed byte buffers and spoofed PNG/JPEG/WebP headers in encodeStandeeSpriteWebp with SpriteCodecError', async () => {
    const magicPrefixArb = fc.constantFrom(
      Buffer.alloc(0),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.from('RIFF\x20\x00\x00\x00WEBPVP8 ', 'ascii'),
    );

    await fc.assert(
      fc.asyncProperty(
        magicPrefixArb,
        fc.uint8Array({ minLength: 0, maxLength: 192 }),
        fc.constantFrom<StandeeSpriteKind>('cutout-1dir', 'turnaround-4dir', 'turnaround-8dir', 'prop-strip'),
        async (prefix, tail, kind) => {
          const buf = Buffer.concat([prefix, Buffer.from(tail)]);
          try {
            await encodeStandeeSpriteWebp(buf, { kind, frameCount: kind === 'prop-strip' ? 3 : undefined });
            expect.unreachable('Expected SpriteCodecError on malformed bytes');
          } catch (err) {
            expect(err).toBeInstanceOf(SpriteCodecError);
            expect(['INVALID_SPRITE', 'DIMENSIONS_EXCEEDED', 'PAYLOAD_TOO_LARGE']).toContain(
              (err as SpriteCodecError).code,
            );
          }
        },
      ),
      MALFORMED_IMAGE_OPTIONS,
    );
  });

  it('rejects extreme PNG IHDR dimensions cleanly in both encodeStandeeSpriteWebp and encodeAnchorJpeg', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: SPRITE_MAX_DIM_PX + 1, max: 100_000 }),
        fc.integer({ min: SPRITE_MAX_DIM_PX + 1, max: 100_000 }),
        async (w, h) => {
          const png = buildCraftedPngIhdr(w, h);
          try {
            await encodeStandeeSpriteWebp(png, { kind: 'cutout-1dir' });
            expect.unreachable('Expected SpriteCodecError on extreme PNG dimensions');
          } catch (err) {
            expect(err).toBeInstanceOf(SpriteCodecError);
          }
          try {
            await encodeAnchorJpeg(png);
            expect.unreachable('Expected Error on extreme PNG dimensions');
          } catch (err) {
            expect(err).toBeInstanceOf(Error);
          }
        },
      ),
      MALFORMED_IMAGE_OPTIONS,
    );
  });

  it('rejects malformed byte buffers and invalid maxBytes in encodeAnchorJpeg with typed Error', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ minLength: 0, maxLength: 256 }),
        fc.oneof(
          fc.constant(ANCHOR_MAX_BYTES),
          fc.integer({ min: -1024, max: 0 }),
          fc.integer({ min: ANCHOR_MAX_BYTES + 1, max: ANCHOR_MAX_BYTES + 100_000 }),
        ),
        async (raw, maxBytes) => {
          try {
            await encodeAnchorJpeg(Buffer.from(raw), maxBytes);
            expect.unreachable('Expected encodeAnchorJpeg to reject malformed input');
          } catch (err) {
            expect(err).toBeInstanceOf(Error);
          }
        },
      ),
      MALFORMED_IMAGE_OPTIONS,
    );
  });

  it('enforces output byte, alignment, and straight-alpha invariants on valid generated PNGs', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 8, max: 96 }),
        fc.integer({ min: 8, max: 96 }),
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 0, max: 255 }),
        async (w, h, frameCount, r) => {
          const rawRgba = Buffer.alloc(w * h * 4);
          for (let i = 0; i < w * h; i++) {
            rawRgba[i * 4] = r;
            rawRgba[i * 4 + 1] = (r + 73) & 0xff;
            rawRgba[i * 4 + 2] = (r + 149) & 0xff;
            rawRgba[i * 4 + 3] = i % 3 === 0 ? 0 : 255;
          }
          const png = await sharp(rawRgba, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();

          const sprite = await encodeStandeeSpriteWebp(png, {
            kind: 'prop-strip',
            frameCount,
          });
          expect(sprite.byteLength).toBeLessThanOrEqual(SPRITE_OUTPUT_MAX_BYTES);
          expect(sprite.widthPx % frameCount).toBe(0);
          expect(sprite.premultipliedAlpha).toBe(false);

          const anchor = await encodeAnchorJpeg(png, ANCHOR_MAX_BYTES);
          expect(anchor.buffer.byteLength).toBeLessThanOrEqual(ANCHOR_MAX_BYTES);
          expect(anchor.payload.width).toBe(ANCHOR_WIDTH);
          expect(anchor.payload.height).toBe(ANCHOR_HEIGHT);
          expect(anchor.buffer[0]).toBe(0xff);
          expect(anchor.buffer[1]).toBe(0xd8);
        },
      ),
      VALID_IMAGE_OPTIONS,
    );
  });
});
