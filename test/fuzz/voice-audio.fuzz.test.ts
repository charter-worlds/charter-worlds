// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/voice-audio.fuzz.test.ts
// Property-based & adversarial fuzzing for RIFF/WAVE PCM parsing, MP3 magic sniffing, resampling, and LUFS normalization.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  VoiceAudioError,
  buildPcm16MonoWav,
  inspectVoiceAudioBytes,
  isValidMp3Bytes,
  measureWavLoudnessFallback,
  normalizeWavToLufsFallback,
  parsePcmWav,
  resampleMonoWav,
} from '../../src/server/voice-audio.js';
import { VOICE_STEM_MAX_BYTES } from '../../src/shared/voice-text.js';
import { fuzzAssertOptions } from './fuzz-config.js';

const FUZZ_OPTIONS = fuzzAssertOptions(150);

function buildFuzzedRiffWav(params: {
  chunkId1: string;
  chunkSize1: number;
  audioFormat: number;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  dataChunkSize: number;
  dataBody: Uint8Array;
}): Buffer {
  const header = Buffer.alloc(44 + params.dataBody.byteLength, 0);
  header.write('RIFF', 0, 4, 'ascii');
  header.writeUInt32LE((36 + params.dataBody.byteLength) >>> 0, 4);
  header.write('WAVE', 8, 4, 'ascii');
  header.write(params.chunkId1.slice(0, 4).padEnd(4, ' '), 12, 4, 'ascii');
  header.writeUInt32LE(params.chunkSize1 >>> 0, 16);
  header.writeUInt16LE(params.audioFormat & 0xffff, 20);
  header.writeUInt16LE(params.channels & 0xffff, 22);
  header.writeUInt32LE(params.sampleRate >>> 0, 24);
  header.writeUInt16LE(params.bitsPerSample & 0xffff, 34);
  header.write('data', 36, 4, 'ascii');
  header.writeUInt32LE(params.dataChunkSize >>> 0, 40);
  Buffer.from(params.dataBody).copy(header, 44);
  return header;
}

describe('Fuzz: Voice Audio (RIFF/WAVE, MP3, Resampling & LUFS Normalization)', () => {
  it('enforces VOICE_STEM_MAX_BYTES (512 KiB) cap with VoiceAudioError', () => {
    const oversized = Buffer.alloc(VOICE_STEM_MAX_BYTES + 1, 0);
    oversized.write('RIFF', 0, 4, 'ascii');
    try {
      inspectVoiceAudioBytes(oversized);
      expect.unreachable('Expected VOICE_STEM_TOO_LARGE');
    } catch (err) {
      expect(err).toBeInstanceOf(VoiceAudioError);
      expect((err as VoiceAudioError).code).toBe('VOICE_STEM_TOO_LARGE');
    }
  });

  it('never crashes on arbitrary random byte buffers across parsePcmWav, isValidMp3Bytes, and inspectVoiceAudioBytes', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 512 }), (raw) => {
        const buf = Buffer.from(raw);
        const wav = parsePcmWav(buf);
        if (wav !== null) {
          expect(wav.channels).toBeGreaterThanOrEqual(1);
          expect(wav.channels).toBeLessThanOrEqual(8);
          expect(wav.sampleRate).toBeGreaterThanOrEqual(8_000);
          expect(wav.sampleRate).toBeLessThanOrEqual(192_000);
          expect(wav.channelData.length).toBe(wav.channels);
        }

        const mp3 = isValidMp3Bytes(buf);
        expect(typeof mp3).toBe('boolean');

        try {
          const info = inspectVoiceAudioBytes(buf);
          expect(['audio/wav', 'audio/mpeg']).toContain(info.mimeType);
          expect(info.byteLength).toBe(buf.byteLength);
        } catch (err) {
          expect(err).toBeInstanceOf(VoiceAudioError);
          expect(typeof (err as VoiceAudioError).code).toBe('string');
        }
      }),
      FUZZ_OPTIONS,
    );
  });

  it('safely handles fuzzed RIFF/WAVE chunk sizes, offsets, formats, and channel counts', () => {
    fc.assert(
      fc.property(
        fc.record({
          chunkId1: fc.constantFrom('fmt ', 'JUNK', 'LIST', 'fact', 'data'),
          chunkSize1: fc.oneof(
            fc.constant(16),
            fc.constant(0),
            fc.constant(15),
            fc.constant(0xffffffff),
            fc.integer({ min: 0, max: 1024 }),
          ),
          audioFormat: fc.oneof(fc.constant(1), fc.constant(3), fc.integer({ min: 0, max: 16 })),
          channels: fc.integer({ min: 0, max: 16 }),
          sampleRate: fc.oneof(
            fc.constantFrom(0, 7999, 8000, 16000, 24000, 48000, 192000, 192001),
            fc.integer({ min: 0, max: 250_000 }),
          ),
          bitsPerSample: fc.constantFrom(0, 8, 16, 24, 32, 64),
          dataChunkSize: fc.oneof(fc.constant(0), fc.constant(0xffffffff), fc.integer({ min: 0, max: 512 })),
          dataBody: fc.uint8Array({ minLength: 0, maxLength: 256 }),
        }),
        (params) => {
          const buf = buildFuzzedRiffWav(params);
          const parsed = parsePcmWav(buf);
          if (parsed !== null) {
            expect(parsed.channelData.length).toBe(parsed.channels);
            for (const ch of parsed.channelData) {
              expect(ch.length).toBe(parsed.frameCount);
            }
          }
          try {
            resampleMonoWav(buf, 16_000);
          } catch (err) {
            expect(err).toBeInstanceOf(VoiceAudioError);
          }
          const normalized = normalizeWavToLufsFallback(buf);
          expect(Buffer.isBuffer(normalized)).toBe(true);
        },
      ),
      FUZZ_OPTIONS,
    );
  });

  it('handles crafted ID3v2 headers and MPEG sync patterns in isValidMp3Bytes without throwing', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 0x0fffffff }),
        fc.uint8Array({ minLength: 0, maxLength: 128 }),
        (tagSize, tail) => {
          const hdr = Buffer.alloc(10 + tail.byteLength);
          hdr[0] = 0x49; // 'I'
          hdr[1] = 0x44; // 'D'
          hdr[2] = 0x33; // '3'
          hdr[3] = 3;
          hdr[4] = 0;
          hdr[5] = 0;
          hdr[6] = (tagSize >> 21) & 0x7f;
          hdr[7] = (tagSize >> 14) & 0x7f;
          hdr[8] = (tagSize >> 7) & 0x7f;
          hdr[9] = tagSize & 0x7f;
          Buffer.from(tail).copy(hdr, 10);
          const ok = isValidMp3Bytes(hdr);
          expect(typeof ok).toBe('boolean');
        },
      ),
      FUZZ_OPTIONS,
    );
  });

  it('preserves valid PCM WAV invariants across resampleMonoWav, measureWavLoudnessFallback, and normalizeWavToLufsFallback', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(8_000, 16_000, 24_000, 44_100, 48_000),
        fc.constantFrom(8_000, 16_000, 24_000, 48_000),
        fc.integer({ min: 16, max: 400 }),
        fc.double({ min: 0.0, max: 0.9, noNaN: true, noDefaultInfinity: true }),
        (srcRate, dstRate, numSamples, amp) => {
          const samples = new Float64Array(numSamples);
          for (let i = 0; i < numSamples; i++) {
            samples[i] = Math.sin((2 * Math.PI * 440 * i) / srcRate) * amp;
          }
          const wav = buildPcm16MonoWav(samples, srcRate);
          const inspected = inspectVoiceAudioBytes(wav);
          expect(inspected.mimeType).toBe('audio/wav');
          expect(inspected.sampleRate).toBe(srcRate);

          const resampled = resampleMonoWav(wav, dstRate);
          const parsedResampled = parsePcmWav(resampled);
          expect(parsedResampled).not.toBeNull();
          expect(parsedResampled!.sampleRate).toBe(dstRate);
          expect(parsedResampled!.channels).toBe(1);
          expect(parsedResampled!.bitsPerSample).toBe(16);

          const loudness = measureWavLoudnessFallback(wav);
          expect(loudness).not.toBeNull();
          expect(Number.isFinite(loudness!.integratedLufs)).toBe(true);
          expect(Number.isFinite(loudness!.peakDbfs)).toBe(true);

          const norm = normalizeWavToLufsFallback(wav);
          const parsedNorm = parsePcmWav(norm);
          expect(parsedNorm).not.toBeNull();
          expect(parsedNorm!.sampleRate).toBe(srcRate);
          expect(parsedNorm!.channels).toBe(1);
        },
      ),
      FUZZ_OPTIONS,
    );
  });
});
