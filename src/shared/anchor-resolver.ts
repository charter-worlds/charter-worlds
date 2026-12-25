// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/anchor-resolver.ts
// Deterministic room visual key + 4-tier Hybrid Anchor Precedence Ladder.
// Keys variantAnchors by local visible room state (NEVER global engine stateHash).

import type { AnchorImageRef, RoomNode } from './schema.js';

export type AnchorResolutionTier =
  | 'variant-directional'
  | 'variant-state'
  | 'entry-directional'
  | 'architectural-zero-ghost'
  | 'canonical-base'
  | 'architectural-fallback'
  | 'none';

export interface ResolveRoomAnchorContext {
  fromRoomId?: string;
  roomVisualKey?: string;
  presentEntityIds?: readonly string[];
}

export interface ResolvedRoomAnchor {
  anchor: AnchorImageRef | null;
  tier: AnchorResolutionTier;
  slotKey: string;
}

/**
 * Computes a stable, human-readable visual signature from ONLY visible room state
 * (present entity IDs + time of day), ignoring global tick, RNG, HP, or other rooms.
 * Example: "occ:brother-aldric|tod:dusk" or "occ:none|tod:night".
 */
export function computeRoomVisualKey(
  presentEntityIds: readonly string[],
  timeOfDay?: string,
): string {
  const sorted = Array.from(
    new Set(presentEntityIds.map((id) => id.trim()).filter((id) => id.length > 0)),
  ).sort();
  const occPart = sorted.length > 0 ? sorted.join(',') : 'none';
  const todPart = (timeOfDay && timeOfDay.trim().length > 0 ? timeOfDay.trim().toLowerCase() : 'default');
  return `occ:${occPart}|tod:${todPart}`;
}

export function getAuthoredDefaultVisualKey(room: RoomNode): string {
  const authoredIds = room.occupants.map((o) => o.engineEntityId ?? o.id);
  return computeRoomVisualKey(authoredIds, room.ambient.timeOfDay);
}

/**
 * 4-Tier Hybrid Anchor Precedence Ladder:
 *   1. variantAnchors[`${fromRoomId}@${roomVisualKey}`] (directional + current room state)
 *   2. variantAnchors[roomVisualKey] (current room occupancy/lighting variant)
 *   3. entryAnchors[fromRoomId] (only when current occupancy matches authored default, or no state context)
 *   4. Smart base fallback:
 *      - If room is now empty (presentEntityIds.length === 0) and architecturalAnchor exists
 *        while canonicalAnchor has baked-in occupants (architecturalOnly === false),
 *        prefer architecturalAnchor ($0 zero-ghost fallback).
 *      - Otherwise canonicalAnchor ?? architecturalAnchor.
 */
export function resolveRoomAnchor(
  room: RoomNode,
  ctx: ResolveRoomAnchorContext = {},
): ResolvedRoomAnchor {
  const variants = room.neural.variantAnchors ?? {};
  const entries = room.neural.entryAnchors ?? {};
  const fromRoomId = ctx.fromRoomId?.trim() || undefined;
  const roomVisualKey = ctx.roomVisualKey?.trim() || undefined;

  // Tier 1: Directional + state variant
  if (fromRoomId && roomVisualKey) {
    const directionalVariantKey = `${fromRoomId}@${roomVisualKey}`;
    const hit = Object.hasOwn(variants, directionalVariantKey)
      ? variants[directionalVariantKey]
      : undefined;
    if (hit) {
      return { anchor: hit, tier: 'variant-directional', slotKey: directionalVariantKey };
    }
  }

  // Tier 2: Local room state variant
  if (roomVisualKey) {
    const hit = Object.hasOwn(variants, roomVisualKey) ? variants[roomVisualKey] : undefined;
    if (hit) {
      return { anchor: hit, tier: 'variant-state', slotKey: roomVisualKey };
    }
  }

  // Tier 3: Directional entry anchor (only if occupancy still matches authored default, or no live state)
  const entryHit = fromRoomId && Object.hasOwn(entries, fromRoomId) ? entries[fromRoomId] : undefined;
  if (fromRoomId && entryHit) {
    const defaultKey = getAuthoredDefaultVisualKey(room);
    const occupancyMatchesDefault = !roomVisualKey || roomVisualKey === defaultKey;
    if (occupancyMatchesDefault) {
      return { anchor: entryHit, tier: 'entry-directional', slotKey: fromRoomId };
    }
  }

  // Tier 4: Smart base fallback ($0 zero-ghost architectural fallback when occupants cleared)
  const canonical = room.neural.canonicalAnchor;
  const architectural = room.neural.architecturalAnchor;
  const isNowEmpty = ctx.presentEntityIds !== undefined && ctx.presentEntityIds.length === 0;

  if (isNowEmpty && architectural && (!canonical || canonical.architecturalOnly === false)) {
    return { anchor: architectural, tier: 'architectural-zero-ghost', slotKey: 'architectural' };
  }
  if (canonical) {
    return { anchor: canonical, tier: 'canonical-base', slotKey: 'canonical' };
  }
  if (architectural) {
    return { anchor: architectural, tier: 'architectural-fallback', slotKey: 'architectural' };
  }
  return { anchor: null, tier: 'none', slotKey: 'none' };
}
