// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/rpg-combat.ts
// Pure zero-Node, zero-DOM, zero-Zod combat formulas, faction-safe cognition profiles,
// 1e-4 quantized attitude predicates, and bounded campaign-memory trimmers.

import type { EntityState, ResolvedEvent, WorldState } from '@ai-rpg-engine/core';
import {
  CAMPAIGN_MEMORY_STATE_KEY,
  type CampaignMemoryModuleState,
  type MemoryFragment,
  type RelationshipAxes,
} from '@ai-rpg-engine/campaign-memory';
import {
  COMBAT_STATES,
  ENGAGEMENT_STATES,
  affiliationOf,
  believes,
  calculatingProfile,
  cautiousProfile,
  effectiveStat,
  followerProfile,
  hasStatus,
  passiveProfile,
  removeStatus,
  territorialProfile,
  withEngagement,
  type CombatFormulas,
  type CombatStatMapping,
  type IntentOption,
  type IntentProfile,
} from '@ai-rpg-engine/modules';
import type { NpcDispositionLabel } from './rpg-types.js';

export const CHARTER_STAT_MAPPING: CombatStatMapping = {
  attack: 'might',
  precision: 'agility',
  resolve: 'will',
};

export const ATTITUDE_QUANT_SCALE = 10_000;
export const MAX_CAMPAIGN_JOURNAL_RECORDS = 250;
export const MAX_NPC_MEMORY_BANK_ENTRIES = 128;

export const TRANSIENT_COMBAT_STATUS_IDS = [
  COMBAT_STATES.GUARDED,
  COMBAT_STATES.OFF_BALANCE,
  COMBAT_STATES.EXPOSED,
  COMBAT_STATES.FLEEING,
  ENGAGEMENT_STATES.ENGAGED,
  ENGAGEMENT_STATES.PROTECTED,
  ENGAGEMENT_STATES.BACKLINE,
  ENGAGEMENT_STATES.ISOLATED,
] as const;

function compareUtf16(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Reads an entity's effective combat stat (`might`, `agility`, or `will`), preserving legacy
 * `vigor`/`instinct` base stats while summing active `equipped-*` status modifiers via `effectiveStat`.
 */
export function resolveEntityCombatStat(
  entity: EntityState,
  stat: 'might' | 'agility' | 'will',
  world: WorldState,
  fallback = 3,
): number {
  const legacyBase =
    stat === 'might'
      ? (entity.stats.might ?? entity.stats.vigor ?? fallback)
      : stat === 'agility'
        ? (entity.stats.agility ?? entity.stats.instinct ?? fallback)
        : (entity.stats.will ?? fallback);
  return effectiveStat(entity, stat, world, legacyBase);
}

/**
 * Builds deterministic Charter Worlds combat formulas wrapped with `withEngagement()`,
 * reading `effectiveStat()` for `might` / `agility` / `will` so equipped items flow directly
 * into hit chance, damage, guard reduction, and disengage odds.
 */
export function createCharterCombatFormulas(): CombatFormulas {
  return withEngagement({
    statMapping: CHARTER_STAT_MAPPING,
    hitChance: (attacker, target, world) => {
      const atkAgil = resolveEntityCombatStat(attacker, 'agility', world, 3);
      const tgtAgil = resolveEntityCombatStat(target, 'agility', world, 3);
      return Math.min(95, Math.max(5, 50 + atkAgil * 5 - tgtAgil * 3));
    },
    damage: (attacker, _target, world) => {
      const atkMight = resolveEntityCombatStat(attacker, 'might', world, 3);
      return Math.max(1, atkMight);
    },
    guardReduction: (defender, world) => {
      const resolve = resolveEntityCombatStat(defender, 'will', world, 3);
      const bonus = Math.max(0, (resolve - 3) * 0.03);
      return Math.min(0.75, 0.5 + bonus);
    },
    disengageChance: (actor, world) => {
      const agil = resolveEntityCombatStat(actor, 'agility', world, 3);
      const will = resolveEntityCombatStat(actor, 'will', world, 3);
      return Math.min(90, Math.max(15, 40 + agil * 5 + will * 2));
    },
    isAlly: (entityId, world) => {
      const player = world.entities[world.playerId];
      const candidate = world.entities[entityId];
      if (!player || !candidate || candidate.id === player.id) return false;
      if (candidate.tags.includes('companion')) return true;
      return affiliationOf(player, candidate) === 'ally';
    },
  });
}

/**
 * Combatant-aware hostile predicate:
 * - Same-faction entities (`affiliationOf === 'ally'`) NEVER friendly-fire.
 * - Peaceful town NPCs (`role !== 'hostile' && role !== 'companion'`) and `'pacified'` NPCs are
 *   non-combatants and are NEVER treated as hostile in either direction.
 * - Hostiles (`tags` includes `'hostile'`/`'enemy'`) only target player/companions and never each other.
 */
export function isCombatHostileTo(actor: EntityState, target: EntityState): boolean {
  if (actor.id === target.id) return false;
  if (actor.tags.includes('pacified') || target.tags.includes('pacified')) return false;
  if (affiliationOf(actor, target) === 'ally') return false;
  const isPartySide = (e: EntityState): boolean =>
    e.type === 'player' || e.tags.includes('player') || e.tags.includes('companion');
  const isHostileSide = (e: EntityState): boolean =>
    (e.tags.includes('hostile') || e.tags.includes('enemy')) && !e.tags.includes('pacified');
  return (isPartySide(actor) && isHostileSide(target)) || (isHostileSide(actor) && isPartySide(target));
}

/**
 * Faction-safe override for upstream `aggressiveProfile`: replaces the upstream
 * `target.tags.includes('enemy')` check (which causes 2+ hostile actors tagged `'enemy'` to
 * attack each other) with `isCombatHostileTo(entity, target)` so same-faction hostiles NEVER
 * friendly-fire each other and peaceful town NPCs are never attacked.
 */
export const factionSafeAggressiveProfile: IntentProfile = {
  id: 'aggressive',
  evaluate(entity, cognition, world) {
    const options: IntentOption[] = [];
    const zone = entity.zoneId;

    if (hasStatus(entity, COMBAT_STATES.FLEEING)) {
      const zoneState = world.zones[zone ?? ''];
      if (zoneState?.neighbors.length) {
        options.push({
          verb: 'disengage',
          priority: 100,
          reason: 'disengage: fleeing',
        });
      }
      return options;
    }

    const will = resolveEntityCombatStat(entity, 'will', world, 3);
    const willShift = Math.min(10, Math.max(0, (will - 3) * 3));

    const nearby = Object.values(world.entities)
      .filter((e) => e.id !== entity.id && e.zoneId === zone && (e.resources.hp ?? 0) > 0)
      .sort((a, b) => compareUtf16(a.id, b.id));

    for (const target of nearby) {
      if (affiliationOf(entity, target) === 'ally') continue;
      const isHostile =
        isCombatHostileTo(entity, target) ||
        (believes(cognition, target.id, 'hostile', true) && !target.tags.includes('pacified'));
      if (!isHostile) continue;

      if (cognition.morale <= 30 - willShift) {
        const zoneState = world.zones[zone ?? ''];
        const disengagePriority = hasStatus(entity, COMBAT_STATES.EXPOSED) ? 95 : 85;
        if (zoneState?.neighbors.length) {
          options.push({
            verb: 'disengage',
            priority: disengagePriority,
            reason: 'disengage: low morale',
          });
        } else {
          options.push({
            verb: 'guard',
            priority: 75,
            reason: 'guard: cornered at low morale',
          });
        }
      } else if (
        cognition.morale <= 50 - willShift &&
        (entity.resources.hp ?? 0) < (entity.resources.maxHp ?? 20) * 0.4
      ) {
        options.push({
          verb: 'guard',
          priority: 70,
          reason: 'guard: wounded',
        });
      } else {
        let attackPriority = 80 + cognition.suspicion * 0.2;
        if (hasStatus(target, COMBAT_STATES.GUARDED)) attackPriority -= 5;
        options.push({
          verb: 'attack',
          targetIds: [target.id],
          priority: attackPriority,
          reason: `attack enemy: ${target.name}`,
        });
      }
    }

    if (options.length === 0) {
      options.push({
        verb: 'inspect',
        priority: 10,
        reason: 'idle: no valid enemies',
      });
    }

    return options;
  },
};

/**
 * Cowardly profile: disengages from threats whenever an exit exists, guards when cornered,
 * and idles peacefully when alone. Never initiates hostile strikes.
 */
export const cowardlyProfile: IntentProfile = {
  id: 'cowardly',
  evaluate(entity, cognition, world) {
    const options: IntentOption[] = [];
    const zone = entity.zoneId;
    const zoneState = world.zones[zone ?? ''];

    const nearbyThreats = Object.values(world.entities).filter(
      (e) =>
        e.id !== entity.id &&
        e.zoneId === zone &&
        (e.resources.hp ?? 0) > 0 &&
        (isCombatHostileTo(entity, e) ||
          (believes(cognition, e.id, 'hostile', true) &&
            affiliationOf(entity, e) !== 'ally' &&
            !e.tags.includes('pacified'))),
    );

    if (hasStatus(entity, COMBAT_STATES.FLEEING) || nearbyThreats.length > 0) {
      if (zoneState?.neighbors.length) {
        options.push({
          verb: 'disengage',
          priority: 95,
          reason: 'disengage: cowardly retreat',
        });
      } else {
        options.push({
          verb: 'guard',
          priority: 80,
          reason: 'guard: cowardly defense (cornered)',
        });
      }
      return options;
    }

    options.push({
      verb: 'inspect',
      priority: 10,
      reason: 'idle: keeping watch',
    });
    return options;
  },
};

/** Complete deterministic Charter Worlds intent profile roster (replaces buggy upstream aggressive). */
export const CHARTER_INTENT_PROFILES: readonly IntentProfile[] = [
  factionSafeAggressiveProfile,
  cautiousProfile,
  territorialProfile,
  calculatingProfile,
  passiveProfile,
  followerProfile,
  cowardlyProfile,
];

/** Quantizes a float64 attitude value to `1e-4` integer ticks so `0.7 - 0.4` never fails `>= 0.3`. */
export function quantizeAttitude(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * ATTITUDE_QUANT_SCALE);
}

/** Deterministic `1e-4` quantized `actual >= required` attitude threshold check. */
export function compareAttitudeMin(actual: number, required: number): boolean {
  return quantizeAttitude(actual) >= quantizeAttitude(required);
}

/** Deterministic `1e-4` quantized `actual <= required` attitude threshold check. */
export function compareAttitudeMax(actual: number, required: number): boolean {
  return quantizeAttitude(actual) <= quantizeAttitude(required);
}

/** Derives a compact player-facing disposition badge from 4-axis campaign-memory relationships. */
export function deriveNpcDisposition(axes: RelationshipAxes): NpcDispositionLabel {
  if (quantizeAttitude(axes.fear) >= 5_000) return 'Feared';
  if (quantizeAttitude(axes.trust) >= 2_500) return 'Friendly';
  if (quantizeAttitude(axes.trust) <= -1_500) return 'Wary';
  return 'Neutral';
}

function parseJournalRecordNum(id: string): number {
  const m = /^cr_(\d+)$/.exec(id);
  return m ? Number.parseInt(m[1]!, 10) : 0;
}

/**
 * Dual-bounds `world.modules['campaign-memory']` in place:
 * 1. Trims `journal.records` to the newest `maxJournal` entries (`<= 250`), preserving the highest
 *    `cr_<N>` record ID at the tail so `CampaignJournal.deserialize()` always advances `nextRecordId`
 *    monotonically with zero ID collisions.
 * 2. Trims every NPC bank's total `MemoryFragment` entries across all subjects to `<= maxBankMemories`
 *    (`<= 128`) while preserving cumulative 4-axis `relationship` (`trust`, `fear`, `admiration`,
 *    `familiarity`), `lastInteractionTick`, and `interactionCount` verbatim.
 */
export function trimCampaignMemoryBounds(
  world: WorldState,
  maxJournal: number = MAX_CAMPAIGN_JOURNAL_RECORDS,
  maxBankMemories: number = MAX_NPC_MEMORY_BANK_ENTRIES,
): void {
  const raw = world.modules[CAMPAIGN_MEMORY_STATE_KEY] as CampaignMemoryModuleState | undefined;
  if (!raw || typeof raw !== 'object') return;

  // 1. Trim journal records keeping newest entries + highest cr_N ID
  if (raw.journal && Array.isArray(raw.journal.records) && raw.journal.records.length > maxJournal) {
    const sorted = [...raw.journal.records].sort(
      (a, b) => a.tick - b.tick || parseJournalRecordNum(a.id) - parseJournalRecordNum(b.id),
    );
    raw.journal.records = sorted.slice(sorted.length - maxJournal);
  }

  // 2. Trim each NpcMemoryBank's total memory fragments across all subjects without touching relationships
  if (raw.banks && typeof raw.banks === 'object') {
    for (const entityId of Object.keys(raw.banks).sort(compareUtf16)) {
      const bank = raw.banks[entityId];
      if (!bank?.subjects || typeof bank.subjects !== 'object') continue;
      const subjectKeys = Object.keys(bank.subjects).sort(compareUtf16);
      let total = 0;
      for (const sKey of subjectKeys) {
        const entry = bank.subjects[sKey];
        if (entry && Array.isArray(entry.memories)) {
          total += entry.memories.length;
        }
      }
      if (total <= maxBankMemories) continue;

      const flat: Array<{ subjectId: string; frag: MemoryFragment; seq: number }> = [];
      let seq = 0;
      for (const sKey of subjectKeys) {
        const entry = bank.subjects[sKey];
        if (!entry || !Array.isArray(entry.memories)) continue;
        for (const frag of entry.memories) {
          flat.push({ subjectId: sKey, frag, seq: seq++ });
        }
      }
      // Keep newest ticks first, breaking ties by highest salience, then highest cr_N ID
      flat.sort(
        (a, b) =>
          b.frag.tick - a.frag.tick ||
          b.frag.salience - a.frag.salience ||
          parseJournalRecordNum(b.frag.recordId) - parseJournalRecordNum(a.frag.recordId) ||
          b.seq - a.seq,
      );
      const kept = flat.slice(0, maxBankMemories);
      const bySubject = new Map<string, MemoryFragment[]>();
      for (const sKey of subjectKeys) bySubject.set(sKey, []);
      for (const item of kept) {
        bySubject.get(item.subjectId)!.push(item.frag);
      }
      for (const sKey of subjectKeys) {
        const entry = bank.subjects[sKey];
        if (entry) {
          entry.memories = bySubject.get(sKey) ?? [];
        }
      }
    }
  }
}

/** Removes all transient combat/engagement statuses from `entity` while preserving `equipped-*` & wound statuses. */
export function clearTransientCombatStatuses(entity: EntityState, tick: number): void {
  for (const statusId of TRANSIENT_COMBAT_STATUS_IDS) {
    if (hasStatus(entity, statusId)) {
      removeStatus(entity, statusId, tick);
    }
  }
}

/** Formats a deterministic human-readable summary line for a resolved combat/encounter event. */
export function formatEncounterEventSummary(event: ResolvedEvent, world: WorldState): string | null {
  const p = (event.payload ?? {}) as Record<string, unknown>;
  const nameOf = (id: unknown): string => {
    if (typeof id !== 'string' || !id) return 'Someone';
    return world.entities[id]?.name ?? id;
  };

  switch (event.type) {
    case 'combat.damage.applied':
      return `${nameOf(p.attackerId)} hits ${nameOf(p.targetId)} for ${String(p.damage ?? 0)} damage (${String(p.currentHp ?? 0)} HP left).`;
    case 'combat.contact.miss':
      return `${nameOf(p.attackerId)} misses ${nameOf(p.targetId)}.`;
    case 'combat.guard.start':
      return `${String(p.entityName ?? nameOf(p.entityId))} raises their guard.`;
    case 'combat.guard.absorbed':
      return `${String(p.entityName ?? nameOf(p.entityId))} absorbs part of the blow (${String(p.reducedDamage ?? 0)} damage taken).`;
    case 'combat.brace.start':
      return `${String(p.entityName ?? nameOf(p.entityId))} braces for impact.`;
    case 'combat.reposition.success':
      return `${String(p.entityName ?? nameOf(p.entityId))} repositions for advantage.`;
    case 'combat.reposition.outflank':
      return `${String(p.entityName ?? nameOf(p.entityId))} outflanks ${String(p.targetName ?? nameOf(p.targetId))}, leaving them Exposed!`;
    case 'combat.reposition.fail':
      return String(p.description ?? `${String(p.entityName ?? nameOf(p.entityId))} stumbles while repositioning.`);
    case 'combat.entity.defeated':
      return `${String(p.entityName ?? nameOf(p.entityId))} is defeated!`;
    case 'combat.encounter.cleared':
      return p.outcome === 'retreat'
        ? 'Disengaged from the encounter.'
        : 'Encounter cleared — victory!';
    case 'combat.disengage.success':
      return `${String(p.entityName ?? nameOf(p.entityId))} disengages cleanly.`;
    case 'combat.disengage.fail':
      return `${String(p.entityName ?? nameOf(p.entityId))} fails to break free and is left Exposed!`;
    case 'charter.hostile.pacified':
      return `${String(p.entityName ?? nameOf(p.entityId))} stands down peacefully.`;
    case 'charter.player.revived':
      return `You recover your footing at ${String(p.hp ?? 1)}/${String(p.maxHp ?? 1)} HP and press on.`;
    default:
      return null;
  }
}
