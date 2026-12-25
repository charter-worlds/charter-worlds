// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/player-state.ts
// Pure zero-React, zero-Node, zero-Zod helpers for standalone Web Player quality budgets,
// allowlisted #room=<id> deep-link parsing, asset URLs, project validation, exit graph lookup,
// per-room acoustic profile inference, and reticle cone / distance×gaze opacity math.

import type { ExitEdge, RoomNode, WalkWorldProject } from './schema.js';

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

export const MAX_CANVAS_DPR = 2;
export const DESKTOP_MAX_CANVAS_PIXELS = 3_686_400; // 2560 x 1440 HiDPI framebuffer ceiling
export const MOBILE_MAX_CANVAS_PIXELS = 1_500_000; // iOS Safari Jetsam-safe mobile ceiling

export interface SplatCanvasBackingSize {
  readonly width: number;
  readonly height: number;
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly effectiveDpr: number;
}

/**
 * Computes aspect-preserving physical WebGL2 framebuffer dimensions from a CSS box (`entry.contentRect`).
 * Clamps DPR to `[1, 2]` and uniformly scales down when `rawW * rawH > maxPixels` so 3D pin alignment stays exact.
 * Returns `null` when the container is hidden or collapsed (`cssW < 2 || cssH < 2`).
 */
export function computeSplatCanvasBackingSize(
  cssW: number,
  cssH: number,
  dpr: number = 1,
  maxPixels: number = DESKTOP_MAX_CANVAS_PIXELS,
): SplatCanvasBackingSize | null {
  if (!Number.isFinite(cssW) || !Number.isFinite(cssH) || cssW < 2 || cssH < 2) {
    return null;
  }
  const safeDpr = Number.isFinite(dpr) ? Math.min(MAX_CANVAS_DPR, Math.max(1, dpr)) : 1;
  const cap = Number.isFinite(maxPixels) && maxPixels >= 4 ? maxPixels : DESKTOP_MAX_CANVAS_PIXELS;

  let width = Math.max(2, Math.round(cssW * safeDpr));
  let height = Math.max(2, Math.round(cssH * safeDpr));
  const area = width * height;
  if (area > cap) {
    const scale = Math.sqrt(cap / area);
    width = Math.max(2, Math.floor(width * scale));
    height = Math.max(2, Math.floor(height * scale));
  }

  return {
    width,
    height,
    cssWidth: cssW,
    cssHeight: cssH,
    effectiveDpr: width / cssW,
  };
}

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

const UNSAFE_URI_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

function isForbiddenProjectKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

function assertNoForbiddenProjectKeys(root: unknown): void {
  const visited = new WeakSet<object>();
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur || typeof cur !== 'object') continue;
    if (visited.has(cur)) continue;
    visited.add(cur);
    if (Array.isArray(cur)) {
      for (let i = 0; i < cur.length; i++) stack.push(cur[i]);
      continue;
    }
    const rec = cur as Record<string, unknown>;
    if (
      Object.hasOwn(rec, '__proto__') ||
      Object.hasOwn(rec, 'constructor') ||
      Object.hasOwn(rec, 'prototype')
    ) {
      throw new Error('Invalid project.charter.json: forbidden prototype key');
    }
    for (const key of Object.keys(rec)) {
      if (isForbiddenProjectKey(key)) {
        throw new Error(`Invalid project.charter.json: forbidden key "${key}"`);
      }
      stack.push(rec[key]);
    }
  }
}

/**
 * Normalizes a project-relative asset path into a subpath-safe `./...` URL (GitHub Pages / itch.io).
 * Rejects `..` traversal, backslashes, ASCII control chars, protocol-relative (`//host`) URLs,
 * and URI schemes (`javascript:`, `data:`, `http:`, `https:`, `file:`, drive letters).
 */
export function toRelativeAssetUrl(relPath: string): string {
  if (typeof relPath !== 'string' || relPath.length === 0 || relPath.length > 512) {
    throw new Error('Invalid relative asset path');
  }
  for (let i = 0; i < relPath.length; i++) {
    const code = relPath.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      throw new Error('Invalid relative asset path');
    }
  }
  const trimmed = relPath.trim();
  if (
    trimmed.length === 0 ||
    trimmed.includes('\\') ||
    /^\/\/[^/]/.test(trimmed) ||
    trimmed.includes(':') ||
    UNSAFE_URI_SCHEME_RE.test(trimmed)
  ) {
    throw new Error('Invalid relative asset path');
  }
  const clean = trimmed.replace(/^\/+/, '').replace(/^\.\//, '');
  if (clean.length === 0) {
    throw new Error('Invalid relative asset path');
  }
  const segments = clean.split('/');
  for (const seg of segments) {
    if (seg.length === 0 || seg === '.' || seg === '..') {
      throw new Error('Invalid relative asset path');
    }
  }
  return `./${clean}`;
}

/** Lightweight zero-Zod runtime validator for standalone Player `project.charter.json` payloads. */
export function validatePlayerProject(raw: unknown): WalkWorldProject {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid project.charter.json: expected JSON object');
  }
  assertNoForbiddenProjectKeys(raw);
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || typeof obj.name !== 'string') {
    throw new Error('Invalid project.charter.json: missing id or name');
  }
  if (!Array.isArray(obj.rooms) || obj.rooms.length === 0) {
    throw new Error('Invalid project.charter.json: expected at least one room');
  }
  if (!Array.isArray(obj.exits)) {
    throw new Error('Invalid project.charter.json: missing exits array');
  }
  const roomIds = new Set<string>();
  for (let i = 0; i < obj.rooms.length; i++) {
    const room = obj.rooms[i];
    if (!room || typeof room !== 'object' || Array.isArray(room)) {
      throw new Error(`Invalid project.charter.json: rooms[${i}] must be an object`);
    }
    const r = room as Record<string, unknown>;
    if (typeof r.id !== 'string' || r.id.trim().length === 0 || typeof r.name !== 'string') {
      throw new Error(`Invalid project.charter.json: rooms[${i}] missing valid id or name`);
    }
    roomIds.add(r.id);
  }
  if (typeof obj.startingRoomId !== 'string' || !roomIds.has(obj.startingRoomId)) {
    throw new Error(
      'Invalid project.charter.json: startingRoomId must reference an existing room in rooms',
    );
  }
  return obj as unknown as WalkWorldProject;
}

export interface ConnectedRoomExit {
  readonly exit: ExitEdge;
  readonly targetId: string;
  readonly targetName: string;
}

/** Resolves all exits reachable from `roomId` (outgoing + bidirectional incoming) with target room labels. */
export function getConnectedExits(
  project: Pick<WalkWorldProject, 'rooms' | 'exits'>,
  roomId: string,
): ConnectedRoomExit[] {
  return project.exits
    .filter((e) => e.fromRoomId === roomId || (e.bidirectional && e.toRoomId === roomId))
    .map((e) => {
      const targetId = e.fromRoomId === roomId ? e.toRoomId : e.fromRoomId;
      const targetRoom = project.rooms.find((r) => r.id === targetId);
      return { exit: e, targetId, targetName: targetRoom?.name ?? targetId };
    });
}

export interface ReticleCandidate {
  kind: 'hotspot' | 'portal' | 'occupant';
  id: string;
  ndcX: number;
  ndcY: number;
  distanceMeters: number;
  visible: boolean;
  locked?: boolean;
  inspected?: boolean;
}

export const DEFAULT_RETICLE_CONE_NDC = 0.18;

function clampUnit(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

/** Computes smooth distance×gaze opacity for projected 3D doorway/hotspot pins (rounded to 3 decimals). */
export function computeOverlayPinOpacity(
  distanceMeters: number,
  ndcX: number,
  ndcY: number,
  fadeStart = 6.0,
  maxDist = 12.0,
): number {
  const distFade =
    distanceMeters <= fadeStart
      ? 1.0
      : clampUnit((maxDist - distanceMeters) / Math.max(0.01, maxDist - fadeStart), 0, 1, 0);
  const gazeFade = clampUnit(1.15 - 0.55 * Math.hypot(ndcX, ndcY), 0.42, 1.0, 0.42);
  return Math.round(distFade * gazeFade * 1000) / 1000;
}

/** Priority tier for screen-center reticle targeting: uninspected hotspot / occupant < open doorway < inspected/locked hotspot < locked doorway. */
export function scoreReticlePriorityTier(
  c: Pick<ReticleCandidate, 'kind' | 'inspected' | 'locked'>,
): number {
  if (c.kind === 'occupant' && !c.locked) return 0;
  if (c.kind === 'hotspot' && !c.inspected && !c.locked) return 0;
  if (c.kind === 'portal' && !c.locked) return 1;
  if (c.kind === 'hotspot') return 2;
  return 3;
}

/**
 * Selects the best interactive pin inside the center reticle cone (`hypot(ndcX, ndcY) <= maxNdcRadius`),
 * preferring uninspected hotspots over adjacent locked portals, then closest angular offset to screen center.
 */
export function pickReticleTarget<T extends ReticleCandidate>(
  candidates: readonly T[],
  maxNdcRadius: number = DEFAULT_RETICLE_CONE_NDC,
): T | null {
  const limit = clampUnit(maxNdcRadius, 0.02, 1.0, DEFAULT_RETICLE_CONE_NDC);
  let best: T | null = null;
  let bestTier = Infinity;
  let bestAng = Infinity;
  let bestDist = Infinity;

  for (const c of candidates) {
    if (!c.visible || !Number.isFinite(c.ndcX) || !Number.isFinite(c.ndcY)) continue;
    const ang = Math.hypot(c.ndcX, c.ndcY);
    if (ang > limit) continue;

    const tier = scoreReticlePriorityTier(c);
    const dist = Number.isFinite(c.distanceMeters) ? c.distanceMeters : Infinity;

    if (
      tier < bestTier ||
      (tier === bestTier &&
        (ang < bestAng - 1e-6 ||
          (Math.abs(ang - bestAng) <= 1e-6 &&
            (dist < bestDist - 1e-6 || (Math.abs(dist - bestDist) <= 1e-6 && best !== null && c.id < best.id)))))
    ) {
      best = c;
      bestTier = tier;
      bestAng = ang;
      bestDist = dist;
    }
  }

  return best;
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
