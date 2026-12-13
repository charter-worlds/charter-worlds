// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/voice-text.ts
// Pure browser+Node voice caption sanitization & deterministic content-key hashing.

import { sha256Utf8 } from './sha256.js';

export const VOICE_STEM_MAX_BYTES = 524_288; // 512 KiB per voice stem
export const VOICE_TARGET_LUFS = -18.0;
export const VOICE_TRUE_PEAK_DBFS = -1.0;

const SSML_LITE_TAG_NAMES = new Set([
  'speak',
  'break',
  'prosody',
  'emphasis',
  'say-as',
  'sub',
  'phoneme',
  'audio',
  'p',
  's',
]);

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

function extractSubAliasAttr(attrPart: string): string | null {
  const lower = attrPart.toLowerCase();
  const aliasIdx = lower.indexOf('alias');
  if (aliasIdx < 0) return null;
  let pos = aliasIdx + 5;
  while (pos < attrPart.length && (attrPart[pos] === ' ' || attrPart[pos] === '\t')) pos++;
  if (attrPart[pos] !== '=') return null;
  pos++;
  while (pos < attrPart.length && (attrPart[pos] === ' ' || attrPart[pos] === '\t')) pos++;
  const quote = attrPart[pos];
  if (quote !== '"' && quote !== "'") return null;
  const endQuote = attrPart.indexOf(quote, pos + 1);
  if (endQuote < 0) return null;
  return attrPart.slice(pos + 1, endQuote);
}

/**
 * Linear-time SSML-lite tag scanner (zero HTML-stripping regex backtracking).
 * Strips ONLY the known SSML-lite allowlist (`<speak>`, `<break/>`, `<prosody>`, `<emphasis>`,
 * `<say-as>`, `<sub alias="...">...</sub>`, `<phoneme>`, `<audio>`, `<p>`, `<s>`), leaving
 * arbitrary text (including untrusted angle brackets rendered strictly via `textContent`) untouched.
 */
function stripSsmlLiteTagsOnce(input: string): string {
  const parts: string[] = [];
  let cursor = 0;

  while (cursor < input.length) {
    const lt = input.indexOf('<', cursor);
    if (lt < 0) {
      parts.push(input.slice(cursor));
      break;
    }
    const gt = input.indexOf('>', lt + 1);
    if (gt < 0) {
      parts.push(input.slice(cursor));
      break;
    }

    const inner = input.slice(lt + 1, gt).trim();
    const isClosing = inner.startsWith('/');
    const nameStart = isClosing ? 1 : 0;
    let nameEnd = nameStart;
    while (nameEnd < inner.length) {
      const ch = inner[nameEnd]!;
      if (
        (ch >= 'a' && ch <= 'z') ||
        (ch >= 'A' && ch <= 'Z') ||
        ch === '-'
      ) {
        nameEnd++;
      } else {
        break;
      }
    }
    const tagName = inner.slice(nameStart, nameEnd).toLowerCase();
    const nextChar = inner[nameEnd];
    const validBoundary =
      nameEnd > nameStart &&
      (nextChar === undefined || nextChar === ' ' || nextChar === '\t' || nextChar === '/');

    if (validBoundary && SSML_LITE_TAG_NAMES.has(tagName)) {
      parts.push(input.slice(cursor, lt));
      if (!isClosing && tagName === 'sub') {
        const alias = extractSubAliasAttr(inner.slice(nameEnd));
        const lowerRest = input.slice(gt + 1).toLowerCase();
        const closeIdx = lowerRest.indexOf('</sub>');
        if (alias !== null && closeIdx >= 0) {
          parts.push(` ${alias} `);
          cursor = gt + 1 + closeIdx + 6;
          continue;
        }
      }
      if (tagName === 'break') {
        parts.push(' ');
      }
      cursor = gt + 1;
      continue;
    }

    // Not an allowed SSML-lite tag: keep `<` literal and advance past it
    parts.push(input.slice(cursor, lt + 1));
    cursor = lt + 1;
  }

  return parts.join('');
}

/**
 * Strips `{emotion}...{/emotion}` tags, known `[sfx]` / `[emotion]` bracket stage cues,
 * and SSML-lite markup (`<speak>`, `<break/>`, `<prosody>`, `<emphasis>`, `<sub>`, `<say-as>`)
 * so Dialogue Drawers and WCAG Captions present clean spoken prose.
 */
export function stripVoiceMarkupForCaption(rawText: string): string {
  if (!rawText) return '';
  let text = rawText;

  // 1. Bounded fixpoint linear scan for SSML-lite markup (zero regex HTML sanitization)
  for (let pass = 0; pass < 4; pass++) {
    const next = stripSsmlLiteTagsOnce(text);
    if (next === text) break;
    text = next;
  }

  // 2. Strip voice-soundboard {emotion} / {/emotion} span markers
  text = text.replace(/\{\/?[a-z][a-z0-9_-]{0,31}\}/gi, ' ');

  // 3. Strip known [emotion] / [sfx] cue brackets without stripping arbitrary RPG text like [2d6]
  text = text.replace(/\[(\/?[a-z][a-z0-9_-]{0,31})\]/gi, (full, inner: string) => {
    const clean = inner.replace(/^\//, '').toLowerCase();
    return KNOWN_BRACKET_CUES.has(clean) ? ' ' : full;
  });

  // 4. Collapse excess whitespace and remove stray spaces before punctuation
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
