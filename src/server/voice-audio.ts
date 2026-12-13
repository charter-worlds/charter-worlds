// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/voice-audio.ts
// Pure Node server-side WAV/MP3 magic-byte validation, mono PCM resampling (24 kHz -> 16 kHz),
// chunk concatenation, pure-TS ITU-R BS.1770-4 -18 LUFS normalization, and deterministic synthetic PCM.
// Safe for ProjectStore / Studio Server (ZERO subprocess spawning, ZERO voice-soundboard-core imports).

import { createHash } from 'node:crypto';
import {
  VOICE_STEM_MAX_BYTES,
  VOICE_TARGET_LUFS,
  VOICE_TRUE_PEAK_DBFS,
  stripVoiceMarkupForCaption,
} from '../shared/voice-text.js';

export type VoiceAudioErrorCode =
  | 'INVALID_VOICE_AUDIO'
  | 'VOICE_STEM_TOO_LARGE'
  | 'PAYLOAD_TOO_LARGE'
  | 'DIALOGUE_NODE_NOT_FOUND';

export class VoiceAudioError extends Error {
  readonly code: VoiceAudioErrorCode;
  constructor(code: VoiceAudioErrorCode, message: string) {
    super(message);
    this.name = 'VoiceAudioError';
    this.code = code;
  }
}

export interface ParsedPcmWav {
  readonly sampleRate: number;
  readonly channels: number;
  readonly bitsPerSample: number;
  readonly audioFormat: number;
  readonly frameCount: number;
  readonly channelData: Float64Array[];
}

export interface InspectedVoiceAudio {
  readonly mimeType: 'audio/wav' | 'audio/mpeg';
  readonly ext: 'wav' | 'mp3';
  readonly byteLength: number;
  readonly sampleRate?: number;
  readonly channels?: number;
  readonly durationMs?: number;
}

export interface WavLoudnessReport {
  readonly integratedLufs: number;
  readonly peakDbfs: number;
  readonly sampleRate: number;
  readonly channels: number;
  readonly sampleCount: number;
}

/** Parses 16-bit/32-bit integer or 32-bit float PCM RIFF/WAVE buffers cleanly. */
export function parsePcmWav(wav: Buffer): ParsedPcmWav | null {
  if (wav.byteLength < 44) return null;
  if (wav.toString('ascii', 0, 4) !== 'RIFF') return null;
  if (wav.toString('ascii', 8, 12) !== 'WAVE') return null;

  let foundFmt = false;
  let audioFormat = 1;
  let channels = 1;
  let sampleRate = 24_000;
  let bitsPerSample = 16;
  let dataSlice: Buffer | null = null;

  let offset = 12;
  while (offset <= wav.byteLength - 8) {
    const chunkId = wav.toString('ascii', offset, offset + 4);
    const chunkSize = wav.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    if (chunkId === 'fmt ' && chunkSize >= 16 && bodyStart + 16 <= wav.byteLength) {
      foundFmt = true;
      audioFormat = wav.readUInt16LE(bodyStart);
      channels = wav.readUInt16LE(bodyStart + 2);
      sampleRate = wav.readUInt32LE(bodyStart + 4);
      bitsPerSample = wav.readUInt16LE(bodyStart + 14);
    } else if (chunkId === 'data') {
      const bodyEnd = Math.min(bodyStart + chunkSize, wav.byteLength);
      dataSlice = wav.subarray(bodyStart, bodyEnd);
      break;
    }
    const nextOffset = bodyStart + chunkSize + (chunkSize % 2);
    if (nextOffset <= offset) break;
    offset = nextOffset;
  }

  if (!foundFmt || !dataSlice) return null;
  if (channels < 1 || channels > 8) return null;
  if (sampleRate < 8_000 || sampleRate > 192_000) return null;
  if (audioFormat !== 1 && audioFormat !== 3) return null;
  if (bitsPerSample !== 16 && bitsPerSample !== 32) return null;
  if (audioFormat === 3 && bitsPerSample !== 32) return null;

  const bytesPerSample = bitsPerSample / 8;
  const frameSize = bytesPerSample * channels;
  const frameCount = Math.floor(dataSlice.byteLength / frameSize);
  const channelData = Array.from({ length: channels }, () => new Float64Array(frameCount));

  for (let f = 0; f < frameCount; f++) {
    for (let ch = 0; ch < channels; ch++) {
      const bytePos = f * frameSize + ch * bytesPerSample;
      let val: number;
      if (audioFormat === 1 && bitsPerSample === 16) {
        val = dataSlice.readInt16LE(bytePos) / 32768.0;
      } else if (audioFormat === 1 && bitsPerSample === 32) {
        val = dataSlice.readInt32LE(bytePos) / 2147483648.0;
      } else {
        val = dataSlice.readFloatLE(bytePos);
      }
      channelData[ch]![f] = val;
    }
  }

  return {
    sampleRate,
    channels,
    bitsPerSample,
    audioFormat,
    frameCount,
    channelData,
  };
}

/** Encodes 16-bit signed LE mono PCM samples into a canonical 44-byte RIFF/WAVE buffer. */
export function buildPcm16MonoWav(
  samples: Float64Array | Float32Array | Int16Array,
  sampleRate: number,
): Buffer {
  const rate = Math.max(8_000, Math.round(sampleRate));
  const dataBytes = samples.length * 2;
  const out = Buffer.alloc(44 + dataBytes);
  out.write('RIFF', 0, 4, 'ascii');
  out.writeUInt32LE(36 + dataBytes, 4);
  out.write('WAVE', 8, 4, 'ascii');
  out.write('fmt ', 12, 4, 'ascii');
  out.writeUInt32LE(16, 16); // PCM fmt chunk size
  out.writeUInt16LE(1, 20); // PCM format
  out.writeUInt16LE(1, 22); // Mono
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28); // Byte rate
  out.writeUInt16LE(2, 32); // Block align
  out.writeUInt16LE(16, 34); // Bits per sample
  out.write('data', 36, 4, 'ascii');
  out.writeUInt32LE(dataBytes, 40);

  if (samples instanceof Int16Array) {
    for (let i = 0; i < samples.length; i++) {
      out.writeInt16LE(samples[i]!, 44 + i * 2);
    }
  } else {
    for (let i = 0; i < samples.length; i++) {
      const clamped = Math.max(-1.0, Math.min(1.0, samples[i]!));
      const intVal = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
      out.writeInt16LE(Math.max(-32768, Math.min(32767, intVal)), 44 + i * 2);
    }
  }
  return out;
}

/** Generates a silent 16-bit mono PCM WAV buffer of `durationMs` at `sampleRate`. */
export function buildSilencePcm16MonoWav(durationMs: number, sampleRate = 24_000): Buffer {
  const count = Math.max(0, Math.round((Math.max(0, durationMs) / 1000) * sampleRate));
  return buildPcm16MonoWav(new Int16Array(count), sampleRate);
}

/** Converts parsed multi-channel WAV data to a single mono Float64Array. */
function toMonoFloat64(parsed: ParsedPcmWav): Float64Array {
  const { frameCount, channels, channelData } = parsed;
  if (channels === 1) return channelData[0]!;
  const mono = new Float64Array(frameCount);
  const inv = 1 / channels;
  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) sum += channelData[ch]![i]!;
    mono[i] = sum * inv;
  }
  return mono;
}

/**
 * Resamples a PCM WAV buffer to mono 16-bit PCM at `targetSampleRate` (e.g., 24 kHz -> 16 kHz)
 * with a lightweight 3-tap anti-aliasing pre-filter when downsampling.
 */
export function resampleMonoWav(wav: Buffer, targetSampleRate: number): Buffer {
  const parsed = parsePcmWav(wav);
  if (!parsed) {
    throw new VoiceAudioError('INVALID_VOICE_AUDIO', 'Input buffer is not a valid PCM WAV file.');
  }
  const rateOut = Math.max(8_000, Math.round(targetSampleRate));
  const monoIn = toMonoFloat64(parsed);
  if (parsed.sampleRate === rateOut && parsed.channels === 1 && parsed.bitsPerSample === 16) {
    return buildPcm16MonoWav(monoIn, rateOut);
  }

  let filtered = monoIn;
  if (rateOut < parsed.sampleRate && monoIn.length >= 3) {
    const lp = new Float64Array(monoIn.length);
    lp[0] = monoIn[0]!;
    for (let i = 1; i < monoIn.length - 1; i++) {
      lp[i] = 0.25 * monoIn[i - 1]! + 0.5 * monoIn[i]! + 0.25 * monoIn[i + 1]!;
    }
    lp[monoIn.length - 1] = monoIn[monoIn.length - 1]!;
    filtered = lp;
  }

  const outLen = Math.max(1, Math.round((filtered.length * rateOut) / parsed.sampleRate));
  const out = new Float64Array(outLen);
  const ratio = parsed.sampleRate / rateOut;
  for (let i = 0; i < outLen; i++) {
    const srcPos = i * ratio;
    const idx0 = Math.floor(srcPos);
    const idx1 = Math.min(filtered.length - 1, idx0 + 1);
    const frac = srcPos - idx0;
    out[i] = filtered[idx0]! * (1 - frac) + filtered[idx1]! * frac;
  }
  return buildPcm16MonoWav(out, rateOut);
}

/**
 * Stitches one or more PCM WAV buffers into a single mono 16-bit WAV with `silenceGapMs`
 * silence between chunks at a common sample rate (run BEFORE -18 LUFS normalization).
 */
export function concatMonoWavBuffers(
  wavs: readonly Buffer[],
  silenceGapMs = 150,
  targetSampleRate?: number,
): Buffer {
  if (wavs.length === 0) {
    return buildSilencePcm16MonoWav(0, targetSampleRate ?? 24_000);
  }
  const firstParsed = parsePcmWav(wavs[0]!);
  if (!firstParsed) {
    throw new VoiceAudioError('INVALID_VOICE_AUDIO', 'First WAV chunk is not valid PCM WAV.');
  }
  const sampleRate = targetSampleRate ?? firstParsed.sampleRate;
  const gapSamples = Math.max(0, Math.round((Math.max(0, silenceGapMs) / 1000) * sampleRate));

  const chunksMono: Float64Array[] = [];
  let totalSamples = 0;
  for (let i = 0; i < wavs.length; i++) {
    const normalizedChunk = resampleMonoWav(wavs[i]!, sampleRate);
    const parsed = parsePcmWav(normalizedChunk);
    if (!parsed) {
      throw new VoiceAudioError('INVALID_VOICE_AUDIO', `WAV chunk ${i} failed PCM validation.`);
    }
    const mono = toMonoFloat64(parsed);
    chunksMono.push(mono);
    totalSamples += mono.length;
    if (i < wavs.length - 1) totalSamples += gapSamples;
  }

  const combined = new Float64Array(totalSamples);
  let cursor = 0;
  for (let i = 0; i < chunksMono.length; i++) {
    const chunk = chunksMono[i]!;
    combined.set(chunk, cursor);
    cursor += chunk.length;
    if (i < chunksMono.length - 1) cursor += gapSamples;
  }
  return buildPcm16MonoWav(combined, sampleRate);
}

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function computeKWeightingFilters(sampleRate: number): [BiquadCoeffs, BiquadCoeffs] {
  const f0Shelf = 1681.974450955533;
  const gDb = 3.999843853973347;
  const qShelf = 0.7071752369554196;
  const k1 = Math.tan((Math.PI * f0Shelf) / sampleRate);
  const vh = Math.pow(10, gDb / 20);
  const vb = Math.pow(vh, 0.4996667741545416);
  const a0_1 = 1 + k1 / qShelf + k1 * k1;
  const stage1: BiquadCoeffs = {
    b0: (vh + (vb * k1) / qShelf + k1 * k1) / a0_1,
    b1: (2 * (k1 * k1 - vh)) / a0_1,
    b2: (vh - (vb * k1) / qShelf + k1 * k1) / a0_1,
    a1: (2 * (k1 * k1 - 1)) / a0_1,
    a2: (1 - k1 / qShelf + k1 * k1) / a0_1,
  };

  const f0Hp = 38.13547087602444;
  const qHp = 0.5003270373238773;
  const k2 = Math.tan((Math.PI * f0Hp) / sampleRate);
  const a0_2 = 1 + k2 / qHp + k2 * k2;
  const stage2: BiquadCoeffs = {
    b0: 1 / a0_2,
    b1: -2 / a0_2,
    b2: 1 / a0_2,
    a1: (2 * (k2 * k2 - 1)) / a0_2,
    a2: (1 - k2 / qHp + k2 * k2) / a0_2,
  };
  return [stage1, stage2];
}

function applyBiquad(input: Float64Array, c: BiquadCoeffs): Float64Array {
  const out = new Float64Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i]!;
    const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

/** Pure-TS ITU-R BS.1770-4 integrated LUFS and sample-peak dBFS meter (matches voice-soundboard-core). */
export function measureWavLoudnessFallback(wav: Buffer): WavLoudnessReport | null {
  const parsed = parsePcmWav(wav);
  if (!parsed) return null;
  const { sampleRate, channels, channelData, frameCount } = parsed;
  if (frameCount === 0) {
    return { integratedLufs: -70.0, peakDbfs: -70.0, sampleRate, channels, sampleCount: 0 };
  }

  let peak = 0;
  for (let ch = 0; ch < channels; ch++) {
    const arr = channelData[ch]!;
    for (let i = 0; i < frameCount; i++) {
      const a = Math.abs(arr[i]!);
      if (a > peak) peak = a;
    }
  }
  if (peak < 1e-7) {
    return { integratedLufs: -70.0, peakDbfs: -70.0, sampleRate, channels, sampleCount: frameCount };
  }

  const peakDbfs = 20 * Math.log10(peak);
  const [stage1, stage2] = computeKWeightingFilters(sampleRate);
  const weighted = channelData.map((ch) => applyBiquad(applyBiquad(ch, stage1), stage2));

  const blockFrames = Math.max(1, Math.round(sampleRate * 0.4));
  const hopFrames = Math.max(1, Math.round(sampleRate * 0.1));
  const blockEnergies: number[] = [];

  if (frameCount < blockFrames) {
    let energySum = 0;
    for (let ch = 0; ch < channels; ch++) {
      const w = weighted[ch]!;
      let sq = 0;
      for (let i = 0; i < frameCount; i++) sq += w[i]! * w[i]!;
      energySum += sq / frameCount;
    }
    if (energySum > 0) blockEnergies.push(energySum);
  } else {
    for (let start = 0; start + blockFrames <= frameCount; start += hopFrames) {
      let energySum = 0;
      for (let ch = 0; ch < channels; ch++) {
        const w = weighted[ch]!;
        let sq = 0;
        for (let i = start; i < start + blockFrames; i++) sq += w[i]! * w[i]!;
        energySum += sq / blockFrames;
      }
      blockEnergies.push(energySum);
    }
  }

  const absThreshold = Math.pow(10, (-70.0 + 0.691) / 10);
  const aboveAbs = blockEnergies.filter((e) => e > absThreshold);
  if (aboveAbs.length === 0) {
    return { integratedLufs: -70.0, peakDbfs, sampleRate, channels, sampleCount: frameCount };
  }

  const meanAbs = aboveAbs.reduce((a, b) => a + b, 0) / aboveAbs.length;
  const relLufs = -0.691 + 10 * Math.log10(meanAbs) - 10.0;
  const relThreshold = Math.pow(10, (relLufs + 0.691) / 10);
  const gated = aboveAbs.filter((e) => e > relThreshold);
  const finalBlocks = gated.length > 0 ? gated : aboveAbs;
  const meanGated = finalBlocks.reduce((a, b) => a + b, 0) / finalBlocks.length;
  const integratedLufs = -0.691 + 10 * Math.log10(meanGated);

  return {
    integratedLufs: Math.round(integratedLufs * 100) / 100,
    peakDbfs: Math.round(peakDbfs * 100) / 100,
    sampleRate,
    channels,
    sampleCount: frameCount,
  };
}

/**
 * Pure-TS ITU-R BS.1770-4 `-18.0 LUFS` stem normalizer with `-1.0 dBTP` (`0.891`) hard peak ceiling
 * (especially safe for short `< 400 ms` barks), returning a 16-bit mono PCM WAV buffer.
 */
export function normalizeWavToLufsFallback(
  wav: Buffer,
  options?: { targetLufs?: number; maxPeakDbfs?: number; maxBoostDb?: number },
): Buffer {
  const parsed = parsePcmWav(wav);
  if (!parsed) return wav;
  const stats = measureWavLoudnessFallback(wav);
  if (!stats || stats.integratedLufs <= -65.0 || stats.sampleCount === 0) {
    return wav;
  }

  const targetLufs = options?.targetLufs ?? VOICE_TARGET_LUFS;
  const maxPeakDbfs = options?.maxPeakDbfs ?? VOICE_TRUE_PEAK_DBFS;
  const maxBoostDb = options?.maxBoostDb ?? 24.0;
  const desiredGainDb = Math.min(maxBoostDb, targetLufs - stats.integratedLufs);
  const gainLinear = Math.pow(10, desiredGainDb / 20);

  const monoIn = toMonoFloat64(parsed);
  const mono = new Float64Array(monoIn.length);
  let peakAfterGain = 0;
  for (let i = 0; i < monoIn.length; i++) {
    const val = monoIn[i]! * gainLinear;
    mono[i] = val;
    const abs = Math.abs(val);
    if (abs > peakAfterGain) peakAfterGain = abs;
  }

  const peakLimitLinear = Math.pow(10, maxPeakDbfs / 20); // ~0.89125 at -1.0 dBTP
  if (peakAfterGain > peakLimitLinear && peakAfterGain > 0) {
    const scale = peakLimitLinear / peakAfterGain;
    for (let i = 0; i < mono.length; i++) {
      mono[i] = mono[i]! * scale;
    }
  }

  return buildPcm16MonoWav(mono, parsed.sampleRate);
}

/** Validates MPEG audio sync word (0xFFE0 mask, valid version != 01 and layer != 00), skipping optional ID3v2 header. */
export function isValidMp3Bytes(buf: Buffer): boolean {
  if (buf.byteLength < 16) return false;
  let offset = 0;
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
    // ID3v2 header: 10 bytes + synchsafe tag size
    if (buf.byteLength < 14) return false;
    const tagSize =
      ((buf[6]! & 0x7f) << 21) |
      ((buf[7]! & 0x7f) << 14) |
      ((buf[8]! & 0x7f) << 7) |
      (buf[9]! & 0x7f);
    offset = 10 + tagSize;
    if (offset + 4 > buf.byteLength) {
      // Allow minimal valid ID3v2 container if non-trivial payload follows header
      return buf.byteLength >= 32 && tagSize < buf.byteLength;
    }
  }
  // Scan up to 64 bytes past ID3 padding for MPEG frame sync
  const limit = Math.min(buf.byteLength - 4, offset + 64);
  for (let i = offset; i <= limit; i++) {
    const b0 = buf[i]!;
    const b1 = buf[i + 1]!;
    const b2 = buf[i + 2]!;
    if (b0 === 0xff && (b1 & 0xe0) === 0xe0) {
      const versionBits = (b1 >> 3) & 0x03;
      const layerBits = (b1 >> 1) & 0x03;
      const bitrateIdx = (b2 >> 4) & 0x0f;
      const sampleRateIdx = (b2 >> 2) & 0x03;
      if (versionBits !== 0x01 && layerBits !== 0x00 && bitrateIdx !== 0x0f && sampleRateIdx !== 0x03) {
        return true;
      }
    }
  }
  return false;
}

/** Strictly inspects voice audio bytes by magic header & enforces the 512 KiB stem size cap. */
export function inspectVoiceAudioBytes(
  buf: Buffer,
  options?: { maxBytes?: number },
): InspectedVoiceAudio {
  const maxBytes = options?.maxBytes ?? VOICE_STEM_MAX_BYTES;
  if (!Buffer.isBuffer(buf) || buf.byteLength < 16) {
    throw new VoiceAudioError(
      'INVALID_VOICE_AUDIO',
      'Voice audio payload is empty or too small to be valid WAV or MP3.',
    );
  }
  if (buf.byteLength > maxBytes) {
    throw new VoiceAudioError(
      'VOICE_STEM_TOO_LARGE',
      `Voice stem (${buf.byteLength} bytes) exceeds the ${maxBytes}-byte (512 KiB) limit.`,
    );
  }

  const parsedWav = parsePcmWav(buf);
  if (parsedWav) {
    if (parsedWav.frameCount <= 0) {
      throw new VoiceAudioError('INVALID_VOICE_AUDIO', 'WAV voice stem contains zero audio frames.');
    }
    return {
      mimeType: 'audio/wav',
      ext: 'wav',
      byteLength: buf.byteLength,
      sampleRate: parsedWav.sampleRate,
      channels: parsedWav.channels,
      durationMs: Math.round((parsedWav.frameCount / parsedWav.sampleRate) * 1000),
    };
  }

  if (isValidMp3Bytes(buf)) {
    return {
      mimeType: 'audio/mpeg',
      ext: 'mp3',
      byteLength: buf.byteLength,
    };
  }

  throw new VoiceAudioError(
    'INVALID_VOICE_AUDIO',
    'Unrecognized voice audio format: expected 16/32-bit PCM RIFF/WAVE (.wav) or MPEG audio (.mp3).',
  );
}

/**
 * Generates a deterministic $0 harmonic speech-envelope 16-bit mono PCM WAV buffer for CI /
 * offline synthetic voice baking and 3-browser WebAudio `decodeAudioData` verification.
 */
export function synthesizeDeterministicSpeechWav(
  text: string,
  voiceId: string,
  speed = 1.0,
  sampleRate = 24_000,
): Buffer {
  const clean = stripVoiceMarkupForCaption(text) || 'hmm';
  const digest = createHash('sha256').update(`${voiceId}|${clean}`).digest();
  const baseF0 = 115 + (digest[0]! % 135); // 115..249 Hz distinct per voice/text
  const words = clean.split(/\s+/).filter(Boolean);
  const clampedSpeed = Math.max(0.5, Math.min(2.0, speed));
  const rawDurationSec = (0.35 + words.length * 0.14) / clampedSpeed;
  const durationSec = Math.max(0.32, Math.min(10.0, rawDurationSec));
  const totalSamples = Math.max(1, Math.round(durationSec * sampleRate));

  const samples = new Float64Array(totalSamples);
  const syllableHz = 4.2 * clampedSpeed;
  const fadeSamples = Math.min(Math.round(sampleRate * 0.02), Math.floor(totalSamples / 4));

  let phase = 0;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const pitchMod = 1 + 0.07 * Math.sin(2 * Math.PI * 1.6 * t + (digest[1]! / 255) * Math.PI);
    const freq = baseF0 * pitchMod;
    phase += (2 * Math.PI * freq) / sampleRate;

    // Formant-like rich harmonic vocal sum + syllable cadence envelope
    const syllEnv = 0.35 + 0.65 * Math.max(0, Math.sin(Math.PI * syllableHz * t));
    const wave =
      0.55 * Math.sin(phase) +
      0.28 * Math.sin(2 * phase + 0.3) +
      0.14 * Math.sin(3 * phase + 0.8) +
      0.06 * Math.sin(5 * phase);

    let edgeEnv = 1.0;
    if (fadeSamples > 0) {
      if (i < fadeSamples) edgeEnv = i / fadeSamples;
      else if (i > totalSamples - fadeSamples) edgeEnv = (totalSamples - i) / fadeSamples;
    }

    // Intentionally modest raw amplitude (~-24 LUFS) so -18 LUFS normalization visibly boosts it
    samples[i] = wave * syllEnv * edgeEnv * 0.16;
  }

  return buildPcm16MonoWav(samples, sampleRate);
}
