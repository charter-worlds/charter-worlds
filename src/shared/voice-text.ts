// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/voice-text.ts
// Pure browser+Node voice caption sanitization & deterministic content-key hashing.

import { sha256Utf8 } from './sha256.js';

export const VOICE_STEM_MAX_BYTES = 524_288; // 512 KiB per voice stem
export const VOICE_TARGET_LUFS = -18.0;
export const VOICE_TRUE_PEAK_DBFS = -1.0;

const KNOWN_BRACKET_CUES = new Set([
  'neutral',
  'serious',
  'friendly',
  'professional',
  'calm',
  'joy',
  'urgent',
  'whisper',
  'deadpan',
  'sarcastic',
  'manic',
  'smug',
  'exasperated',
  'ding',
  'pop',
  'tada',
  'chime',
  'bell',
  'sigh',
  'gasp',
  'laugh',
  'chuckle',
  'cough',
  'snort',
  'pause',
  'beat',
  'whoosh',
  'click',
  'thud',
  'applause',
  'rimshot',
  'buzz',
  'error',
  'success',
  'hmm',
  'ugh',
]);

/**
 * Strips `{emotion}...{/emotion}` tags, known `[sfx]` / `[emotion]` bracket stage cues,
 * and SSML-lite markup (`<speak>`, `<break/>`, `<prosody>`, `<emphasis>`, `<sub>`, `<say-as>`)
 * so Dialogue Drawers and WCAG Captions present clean spoken prose.
 */
export function stripVoiceMarkupForCaption(rawText: string): string {
  if (!rawText) return '';
  let text = rawText;

  // 1. Replace <sub alias="...">...</sub> with its spoken alias before stripping remaining SSML tags
  text = text.replace(
    /<sub\b[^>]*\balias\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>[\s\S]*?<\/sub>/gi,
    (_m, dq: string | undefined, sq: string | undefined) => ` ${dq ?? sq ?? ''} `,
  );

  // 2. Replace <break .../> with a single space and strip allowed SSML-lite open/close tags
  text = text.replace(/<break\b[^>]*\/?>/gi, ' ');
  text = text.replace(
    /<\/?(?:speak|prosody|emphasis|say-as|sub|phoneme|audio|p|s)\b[^>]*>/gi,
    '',
  );

  // 3. Strip voice-soundboard {emotion} / {/emotion} span markers
  text = text.replace(/\{\/?[a-z][a-z0-9_-]{0,31}\}/gi, ' ');

  // 4. Strip known [emotion] / [sfx] cue brackets without stripping arbitrary RPG text like [2d6]
  text = text.replace(/\[(\/?[a-z][a-z0-9_-]{0,31})\]/gi, (full, inner: string) => {
    const clean = inner.replace(/^\//, '').toLowerCase();
    return KNOWN_BRACKET_CUES.has(clean) ? ' ' : full;
  });

  // 5. Collapse excess whitespace and remove stray spaces before punctuation
  text = text.replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
  return text;
}

export interface VoiceStemContentKeyInput {
  readonly v?: 1;
  readonly rawText: string;
  readonly voiceId: string;
  readonly speed: number;
  readonly lufs?: number;
  readonly ext: 'mp3' | 'wav';
}

/**
 * Computes a deterministic 64-char SHA-256 content key for incremental voice baking cache hits.
 * Keyed strictly over `{ v: 1, rawText, voiceId, speed, lufs: -18, ext }`.
 */
export function computeVoiceStemContentKey(input: VoiceStemContentKeyInput): string {
  const canonical = JSON.stringify({
    v: input.v ?? 1,
    rawText: input.rawText,
    voiceId: input.voiceId,
    speed: Math.round(input.speed * 1000) / 1000,
    lufs: input.lufs ?? VOICE_TARGET_LUFS,
    ext: input.ext,
  });
  return sha256Utf8(canonical);
}
