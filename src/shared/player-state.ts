// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/player-state.ts
// Pure zero-React, zero-Node, zero-Zod helpers for standalone Web Player quality budgets,
// allowlisted #room=<id> deep-link parsing, and per-room acoustic profile inference.

import type { RoomNode } from './schema.js';

export type SplatQualityPresetId = 'low' | 'standard' | 'high';

export interface SplatQualityPreset {
  readonly id: SplatQualityPresetId;
  readonly maxSplats: number;
  readonly label: string;
}

export const SPLAT_QUALITY_PRESETS: Readonly<Record<SplatQualityPresetId, SplatQualityPreset>> =
  Object.freeze({
    low: { id: 'low', maxSplats: 64_000, label: 'Low (64k)' },
    standard: { id: 'standard', maxSplats: 262_144, label: 'Standard (262k)' },
    high: { id: 'high', maxSplats: 524_288, label: 'High (524k)' },
  });

export function resolveQualityPreset(raw: string | undefined): SplatQualityPreset {
  if (raw === 'low' || raw === 'standard' || raw === 'high') {
    return SPLAT_QUALITY_PRESETS[raw];
  }
  return SPLAT_QUALITY_PRESETS.standard;
}

/**
 * Parses a URL hash for `#room=<id>` and strictly allowlists it against `validRoomIds`.
 * Never reflects untrusted hash text; returns `null` on missing, malformed, or unknown IDs.
 */
export function parseSafeRoomHash(rawHash: string, validRoomIds: readonly string[]): string | null {
  if (typeof rawHash !== 'string' || !rawHash) return null;
  const trimmed = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  const parts = trimmed.split('&');
  for (const part of parts) {
    if (!part.startsWith('room=')) continue;
    const rawVal = part.slice('room='.length);
    if (!rawVal) return null;
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawVal).trim();
    } catch {
      return null;
    }
    if (validRoomIds.includes(decoded)) {
      return decoded;
    }
    return null;
  }
  return null;
}

export type RoomAcousticProfile = 'stone-hall' | 'open-air' | 'hearth' | 'crypt' | 'silent';

export interface AcousticFilterSpec {
  readonly freqHz: number;
  readonly q: number;
  readonly gain: number; // Hard-capped <= 0.14
}

export const ACOUSTIC_PROFILE_SPECS: Readonly<Record<RoomAcousticProfile, AcousticFilterSpec>> =
  Object.freeze({
    'stone-hall': { freqHz: 340, q: 1.1, gain: 0.11 },
    'open-air': { freqHz: 620, q: 0.7, gain: 0.12 },
    hearth: { freqHz: 240, q: 1.8, gain: 0.13 },
    crypt: { freqHz: 155, q: 2.2, gain: 0.1 },
    silent: { freqHz: 220, q: 0.7, gain: 0 },
  });

/** Deterministically infers a subtle room acoustic profile from scaleKind, room name, and Foley cues. */
export function inferRoomAcousticProfile(
  room: Pick<RoomNode, 'scaleKind' | 'name' | 'ambient'>,
): RoomAcousticProfile {
  const cuesText = `${room.name} ${(room.ambient?.foleyAudioCues ?? []).join(' ')}`.toLowerCase();
  if (/\b(crypt|vault|tomb|catacomb|cellar|sewer|cavern|drip)\b/.test(cuesText)) {
    return 'crypt';
  }
  if (/\b(hearth|fireplace|crackle|tavern|inn|forge|embers)\b/.test(cuesText)) {
    return 'hearth';
  }
  if (
    room.scaleKind === 'courtyard' ||
    room.scaleKind === 'street' ||
    room.scaleKind === 'clearing' ||
    /\b(harbor|sea|rain|gust|breeze|outdoor|courtyard)\b/.test(cuesText)
  ) {
    return 'open-air';
  }
  return 'stone-hall';
}
