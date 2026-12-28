// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/player-state.ts
// Pure zero-React, zero-Node, zero-Zod helpers for standalone Web Player quality budgets,
// allowlisted #room=<id> deep-link parsing, asset URLs, project validation, exit graph lookup,
// per-room acoustic profile inference, and reticle cone / distance×gaze opacity math.

import type { CompiledCharterRpgPack } from './rpg-compile.js';
import type { ExitEdge, RoomNode, WalkWorldProject } from './schema.js';

export type SplatQualityPresetId = 'low' | 'standard' | 'high';

export interface SplatQualityPreset {
  readonly id: SplatQualityPresetId;
  readonly maxSplats: number;
  readonly label: string;
  readonly description?: string;
  readonly deviceGuidance?: string;
  readonly recommendedMaxCanvasPixels?: number;
}

export const MAX_CANVAS_DPR = 2;
export const DESKTOP_MAX_CANVAS_PIXELS = 3_686_400; // 2560 x 1440 HiDPI framebuffer ceiling
export const MOBILE_MAX_CANVAS_PIXELS = 1_500_000; // iOS Safari Jetsam-safe mobile ceiling

export const SPLAT_QUALITY_PRESETS: Readonly<Record<SplatQualityPresetId, SplatQualityPreset>> =
  /*#__PURE__*/ Object.freeze({
    low: { id: 'low', maxSplats: 64_000, label: 'Low (64k)' },
    standard: { id: 'standard', maxSplats: 262_144, label: 'Standard (262k)' },
    high: { id: 'high', maxSplats: 524_288, label: 'High (524k)' },
  });

export interface SplatQualityGuidance {
  readonly description: string;
  readonly deviceGuidance: string;
  readonly recommendedMaxCanvasPixels: number;
}

export const SPLAT_QUALITY_PRESET_GUIDANCE: Readonly<
  Record<SplatQualityPresetId, SplatQualityGuidance>
> = /*#__PURE__*/ Object.freeze({
  low: {
    description: 'Fast load and reduced VRAM footprint',
    deviceGuidance: 'Mobile phones, tablets, and integrated GPUs',
    recommendedMaxCanvasPixels: MOBILE_MAX_CANVAS_PIXELS,
  },
  standard: {
    description: 'Balanced 60 FPS sharpness and memory use',
    deviceGuidance: 'Laptops and standard desktop browsers',
    recommendedMaxCanvasPixels: DESKTOP_MAX_CANVAS_PIXELS,
  },
  high: {
    description: 'Maximum Gaussian density for dense baked rooms',
    deviceGuidance: 'Discrete desktop GPUs with strong fill rate',
    recommendedMaxCanvasPixels: DESKTOP_MAX_CANVAS_PIXELS,
  },
});

export function getSplatQualityGuidance(id: SplatQualityPresetId): SplatQualityGuidance {
  return SPLAT_QUALITY_PRESET_GUIDANCE[id] ?? SPLAT_QUALITY_PRESET_GUIDANCE.standard;
}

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
  const safeDpr = clampUnit(dpr, 1, MAX_CANVAS_DPR, 1);
  const cap = Number.isFinite(maxPixels) && maxPixels >= 4 ? maxPixels : DESKTOP_MAX_CANVAS_PIXELS;

  let width = Math.max(2, Math.round(cssW * safeDpr));
  let height = Math.max(2, Math.round(cssH * safeDpr));
  const area = width * height;
  if (area > cap) {
    const scale = Math.sqrt(cap / area);
    width = Math.max(2, Math.floor(width * scale));
    height = Math.max(2, Math.floor(height * scale));
  }

  return { width, height, cssWidth: cssW, cssHeight: cssH, effectiveDpr: width / cssW };
}

export function resolveQualityPreset(raw: string | undefined): SplatQualityPreset {
  return raw === 'low' || raw === 'standard' || raw === 'high'
    ? SPLAT_QUALITY_PRESETS[raw]
    : SPLAT_QUALITY_PRESETS.standard;
}

/**
 * Parses a URL hash for `#room=<id>` and strictly allowlists it against `validRoomIds`.
 * Never reflects untrusted hash text; returns `null` on missing, malformed, or unknown IDs.
 */
export function parseSafeRoomHash(rawHash: string, validRoomIds: readonly string[]): string | null {
  if (typeof rawHash !== 'string' || !rawHash) return null;
  for (const part of (rawHash.startsWith('#') ? rawHash.slice(1) : rawHash).split('&')) {
    if (!part.startsWith('room=')) continue;
    const rawVal = part.slice(5);
    if (!rawVal) return null;
    try {
      const decoded = decodeURIComponent(rawVal).trim();
      return validRoomIds.includes(decoded) ? decoded : null;
    } catch {
      return null;
    }
  }
  return null;
}

function failProject(msg: string): never {
  throw new Error(`Invalid project.charter.json: ${msg}`);
}

function assertNoForbiddenProjectKeys(root: unknown): void {
  const visited = new WeakSet<object>();
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
    visited.add(cur);
    if (Array.isArray(cur)) {
      for (let i = 0; i < cur.length; i++) stack.push(cur[i]);
      continue;
    }
    const rec = cur as Record<string, unknown>;
    for (const key of Object.getOwnPropertyNames(rec)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        failProject('forbidden prototype key');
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
  const bad = (): never => {
    throw new Error('Invalid relative asset path');
  };
  if (typeof relPath !== 'string' || !relPath || relPath.length > 512) bad();
  for (let i = 0; i < relPath.length; i++) {
    const code = relPath.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) bad();
  }
  const trimmed = relPath.trim();
  if (!trimmed || trimmed.includes('\\') || /^\/\/[^/]/.test(trimmed) || trimmed.includes(':')) {
    bad();
  }
  const clean = trimmed.replace(/^\/+/, '').replace(/^\.\//, '');
  if (!clean) bad();
  for (const seg of clean.split('/')) {
    if (!seg || seg === '.' || seg === '..') bad();
  }
  return `./${clean}`;
}

const isPlainRecord = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** Lightweight zero-Zod runtime validator for standalone Player `project.charter.json` payloads. */
export function validatePlayerProject(raw: unknown): WalkWorldProject {
  if (!isPlainRecord(raw)) failProject('expected JSON object');
  assertNoForbiddenProjectKeys(raw);
  if (typeof raw.id !== 'string' || typeof raw.name !== 'string') failProject('missing id or name');
  if (!Array.isArray(raw.rooms) || !raw.rooms.length) failProject('expected at least one room');
  if (!Array.isArray(raw.exits)) failProject('missing exits array');
  const roomIds = new Set<string>();
  for (let i = 0; i < raw.rooms.length; i++) {
    const r = raw.rooms[i];
    if (!isPlainRecord(r)) failProject(`rooms[${i}] must be an object`);
    if (typeof r.id !== 'string' || !r.id.trim() || typeof r.name !== 'string') {
      failProject(`rooms[${i}] missing valid id or name`);
    }
    roomIds.add(r.id);
  }
  if (typeof raw.startingRoomId !== 'string' || !roomIds.has(raw.startingRoomId)) {
    failProject('startingRoomId must reference an existing room in rooms');
  }
  return raw as unknown as WalkWorldProject;
}

const PACK_HEX64_RE = /^[a-f0-9]{64}$/;
const PACK_HEX8_RE = /^[a-f0-9]{8}$/;

function failContentPack(msg: string): never {
  throw new Error(`Invalid rpg/content-pack.json: ${msg}`);
}

/**
 * Lightweight zero-Zod runtime validator for standalone Web Player `./rpg/content-pack.json` payloads.
 * Preserves the zero-Zod browser chunk boundary while ensuring shape integrity and prototype-pollution safety.
 */
export function validatePlayerContentPack(
  raw: unknown,
  expectedWorldId?: string,
): CompiledCharterRpgPack {
  if (!isPlainRecord(raw)) failContentPack('expected JSON object');
  assertNoForbiddenProjectKeys(raw);
  if (raw.cwSchemaVersion !== undefined && raw.cwSchemaVersion !== '1.0') {
    failContentPack(`unsupported cwSchemaVersion "${String(raw.cwSchemaVersion)}"`);
  }
  if (typeof raw.worldId !== 'string' || !raw.worldId.trim()) {
    failContentPack('missing worldId');
  }
  if (expectedWorldId !== undefined && raw.worldId !== expectedWorldId) {
    failContentPack(`worldId "${raw.worldId}" does not match project "${expectedWorldId}"`);
  }
  if (
    typeof raw.gameId !== 'string' ||
    !raw.gameId.trim() ||
    typeof raw.startingRoomId !== 'string' ||
    !raw.startingRoomId.trim() ||
    typeof raw.rulesetId !== 'string' ||
    !raw.rulesetId.trim() ||
    typeof raw.playerName !== 'string' ||
    !raw.playerName.trim()
  ) {
    failContentPack('missing required string metadata');
  }
  if (typeof raw.seed !== 'number' || !Number.isInteger(raw.seed)) {
    failContentPack('seed must be an integer');
  }
  if (raw.playerId !== 'player') {
    failContentPack('playerId must be "player"');
  }
  if (raw.savePersistence !== 'ephemeral' && raw.savePersistence !== 'opt-in-browser') {
    failContentPack('invalid savePersistence');
  }
  if (typeof raw.contentPackHash !== 'string' || !PACK_HEX64_RE.test(raw.contentPackHash)) {
    failContentPack('contentPackHash must be a 64-char lowercase hex SHA-256 digest');
  }
  if (typeof raw.runtimeContractHash !== 'string' || !PACK_HEX64_RE.test(raw.runtimeContractHash)) {
    failContentPack('runtimeContractHash must be a 64-char lowercase hex SHA-256 digest');
  }
  if (
    typeof raw.packHash8 !== 'string' ||
    !PACK_HEX8_RE.test(raw.packHash8) ||
    raw.packHash8 !== raw.contentPackHash.slice(0, 8)
  ) {
    failContentPack('packHash8 must match contentPackHash prefix');
  }
  const cp = raw.contentPack;
  if (
    !isPlainRecord(cp) ||
    cp.schemaVersion !== '4.5.0' ||
    !Array.isArray(cp.zones) ||
    cp.zones.length === 0 ||
    !Array.isArray(cp.entities) ||
    !Array.isArray(cp.placements)
  ) {
    failContentPack('contentPack must be a valid 4.5.0 ContentPack object');
  }
  if (
    !isPlainRecord(raw.startingGlobals) ||
    !Array.isArray(raw.startingInventory) ||
    !isPlainRecord(raw.exitLocks) ||
    !isPlainRecord(raw.interactableBindings) ||
    !isPlainRecord(raw.dialogueNodeVoiceCues) ||
    !isPlainRecord(raw.dialogueChoiceSkillChecks) ||
    !isPlainRecord(raw.dialogueChoiceMaxPurchases) ||
    !isPlainRecord(raw.itemCatalog) ||
    !Array.isArray(raw.equipmentCatalog) ||
    !isPlainRecord(raw.occupantCombatMeta) ||
    !isPlainRecord(raw.questCatalog)
  ) {
    failContentPack('missing or malformed Charter RPG side-table');
  }
  return raw as unknown as CompiledCharterRpgPack;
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
      return {
        exit: e,
        targetId,
        targetName: project.rooms.find((r) => r.id === targetId)?.name ?? targetId,
      };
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

export interface OverlayPinOpacityOptions {
  readonly peripheralFloor?: number;
  readonly reducedTransparency?: boolean;
  readonly highContrast?: boolean;
}

/** Computes smooth distance×gaze opacity for projected 3D doorway/hotspot pins (rounded to 3 decimals). */
export function computeOverlayPinOpacity(
  distanceMeters: number,
  ndcX: number,
  ndcY: number,
  fadeStart = 6.0,
  maxDist = 12.0,
  options?: OverlayPinOpacityOptions,
): number {
  const distFade =
    distanceMeters <= fadeStart
      ? 1.0
      : clampUnit((maxDist - distanceMeters) / Math.max(0.01, maxDist - fadeStart), 0, 1, 0);
  if (distFade <= 0) return 0;
  if (options?.highContrast) return 1;
  const floor = clampUnit(options?.peripheralFloor ?? 0.42, 0.1, 1.0, 0.42);
  const opacity = options?.reducedTransparency
    ? Math.max(0.85, distFade)
    : distFade * clampUnit(1.15 - 0.55 * Math.hypot(ndcX, ndcY), floor, 1.0, floor);
  return Math.round(opacity * 1000) / 1000;
}

/** Priority tier for screen-center reticle targeting: uninspected hotspot / occupant < open doorway < inspected/locked hotspot < locked doorway. */
export function scoreReticlePriorityTier(
  c: Pick<ReticleCandidate, 'kind' | 'inspected' | 'locked'>,
): number {
  if (!c.locked && (c.kind === 'occupant' || (c.kind === 'hotspot' && !c.inspected))) return 0;
  return c.kind === 'hotspot' ? 2 : c.kind === 'portal' && !c.locked ? 1 : 3;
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

    const better =
      tier !== bestTier
        ? tier < bestTier
        : Math.abs(ang - bestAng) > 1e-6
          ? ang < bestAng
          : Math.abs(dist - bestDist) > 1e-6
            ? dist < bestDist
            : best !== null && c.id < best.id;
    if (better) {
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
  const cues = room.ambient?.foleyAudioCues ?? [];
  const cuesText = `${room.name} ${cues.join(' ')}`.toLowerCase();
  if (/\b(silent|silence|vacuum|airlock|void)\b/.test(cuesText)) {
    return 'silent';
  }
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
  return cues.length ? 'stone-hall' : 'silent';
}
