// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/rpg-compile.ts
// Pure browser+Node compiler from `WalkWorldProject` -> canonical `@ai-rpg-engine/content-schema`
// ContentPack + unified flag/prop/skill-check bindings.
// Returns `null` for pure non-RPG walkthroughs so `dist/player/` never loads the lazy RPG chunk.

import type { ContentPack } from '@ai-rpg-engine/content-schema';
import type {
  ItemDefinition as EquipmentItemDefinition,
  ItemRarity as EquipmentPackageRarity,
} from '@ai-rpg-engine/equipment';
import type {
  EquipmentRarityKey,
  EquipmentSlotKey,
  EquipmentSpec,
  HotspotRpgTrigger,
  OccupantAiProfile,
  PropStateMachine,
  RpgConditionSpec,
  RpgEffectDefinition,
  RpgItemUsableSpec,
  RpgQuestDefinition,
  RpgScalarValue,
  RpgTriggerDefinition,
  SkillCheckSpec,
} from './living-schema.js';
import { EQUIPMENT_SLOT_ORDER } from './rpg-types.js';
import type { AmbientSpec, RoomNode, RoomOccupant, WalkWorldProject } from './schema.js';
import {
  SIDECAR_SIM_AFFECTING_KEYS,
  canonicalizeSimValue,
  sha256Utf8,
} from './sha256.js';

export interface CompiledConditionSpec {
  type: string;
  params: Record<string, RpgScalarValue>;
}

export interface CompiledEffectDefinition {
  type: string;
  target?: 'actor' | 'target' | 'zone';
  params: Record<string, RpgScalarValue>;
}

export interface CompiledEntryGate {
  conditions: CompiledConditionSpec[];
  mode: 'hard' | 'soft';
  reason?: string;
}

export interface CompiledZoneDefinition {
  id: string;
  name: string;
  tags: string[];
  neighbors: string[];
  light: number;
  noise: number;
  interactables: string[];
  entryGate?: CompiledEntryGate;
  scene: {
    timeOfDay: AmbientSpec['timeOfDay'];
    dressingDensity: 'normal';
  };
}

export interface CompiledEntityBlueprint {
  id: string;
  type: string;
  name: string;
  tags: string[];
  faction?: string;
  aiProfile?: OccupantAiProfile;
  baseStats: Record<string, number>;
  baseResources: Record<string, number>;
  inventory?: string[];
}

export interface CompiledDialogueChoice {
  id: string;
  text: string;
  nextNodeId: string;
  condition?: CompiledConditionSpec;
  effects?: CompiledEffectDefinition[];
}

export interface CompiledDialogueNode {
  id: string;
  speaker: string;
  text: string | Array<{ text: string; condition?: CompiledConditionSpec }>;
  choices?: CompiledDialogueChoice[];
  effects?: CompiledEffectDefinition[];
  nextNodeId?: string;
}

export interface CompiledDialogueDefinition {
  id: string;
  speakers: string[];
  entryNodeId: string;
  nodes: Record<string, CompiledDialogueNode>;
}

export interface CompiledItemDefinition {
  id: string;
  name?: string;
  description?: string;
  slot?: string;
  rarity?: string;
  statModifiers?: Record<string, number>;
  resourceModifiers?: Record<string, number>;
  grantedTags?: string[];
  grantedVerbs?: string[];
  requiredTags?: string[];
}

export interface CompiledQuestDefinition {
  id: string;
  name: string;
  stages: Array<{
    id: string;
    name: string;
    description?: string;
    objectives?: string[];
    triggers?: Array<{
      event: string;
      condition?: CompiledConditionSpec;
      effect: CompiledEffectDefinition;
    }>;
    nextStage?: string;
    failStage?: string;
  }>;
  triggers?: Array<{
    event: string;
    condition?: CompiledConditionSpec;
    effect: CompiledEffectDefinition;
  }>;
  rewards?: Array<{
    type: string;
    params: Record<string, RpgScalarValue>;
  }>;
  failConditions?: CompiledConditionSpec[];
}

export interface CompiledContentPack extends ContentPack {
  schemaVersion: '4.5.0';
  zones: CompiledZoneDefinition[];
  entities: CompiledEntityBlueprint[];
  placements: Array<{ entityId: string; zoneId: string }>;
  entityAi?: Record<
    string,
    {
      profileId: string;
      goals?: string[];
      fears?: string[];
      alertLevel?: number;
      knowledge?: Record<string, RpgScalarValue>;
    }
  >;
  dialogues?: CompiledDialogueDefinition[];
  items?: CompiledItemDefinition[];
  quests?: CompiledQuestDefinition[];
  districts?: Array<{
    id: string;
    name: string;
    zoneIds: string[];
    tags: string[];
    controllingFaction?: string;
    baseMetrics: Record<string, number>;
  }>;
  factions?: Record<
    string,
    { id: string; name: string; reputation: number; disposition: 'neutral' | 'hostile' }
  >;
}

export interface CompiledExitLockBinding {
  exitId: string;
  fromRoomId: string;
  toRoomId: string;
  requiresFlag: string;
  lockedMessage?: string;
}

export interface CompiledInteractableBinding {
  roomId: string;
  interactableId: string;
  name: string;
  inspectText?: string;
  requiresFlag?: string;
  setsFlag?: string;
  rpgTrigger?: HotspotRpgTrigger;
  propMachine?: PropStateMachine;
}

export interface CompiledCharterItemMeta {
  id: string;
  name: string;
  description?: string;
  slot?: string;
  rarity?: string;
  stackable?: boolean;
  unique?: boolean;
  usable?: RpgItemUsableSpec;
  equipment?: EquipmentSpec;
  statModifiers?: Record<string, number>;
  resourceModifiers?: Record<string, number>;
}

export interface CompiledOccupantCombatMeta {
  entityId: string;
  occupantId: string;
  roomId: string;
  name: string;
  role: RoomOccupant['role'];
  aiProfile: OccupantAiProfile;
  faction: string;
  engageOnEntry: boolean;
  aggroRadiusMeters?: number;
  defeatSetsFlag?: string;
  lootItemIds: string[];
  maxHp: number;
  maxStamina: number;
}

export interface CompiledCharterQuestMeta {
  id: string;
  name: string;
  description?: string;
  activeFromStart: boolean;
  completionFlags: string[];
}

export interface CompiledCharterRpgPack {
  worldId: string;
  /** Deterministic pack-scoped `world.meta.gameId` (`${worldId}:${contentPackHash.slice(0, 12)}`) isolating `quest-core`'s registry. */
  gameId: string;
  startingRoomId: string;
  seed: number;
  rulesetId: string;
  playerId: 'player';
  playerName: string;
  savePersistence: 'ephemeral' | 'opt-in-browser';
  /** Full 64-char SHA-256 hex digest over canonical sim-affecting pack fields. */
  contentPackHash: string;
  /** Additive 64-char SHA-256 hex digest over contentPackHash plus all Charter side-tables. */
  runtimeContractHash: string;
  /** Short 8-char prefix used to scope IndexedDB/localStorage keys (`${worldId}:${packHash8}:${slot}`). */
  packHash8: string;
  /** Canonical `@ai-rpg-engine/content-schema` 4.5.0 ContentPack ready for `applyContentPack()`. */
  contentPack: CompiledContentPack;
  /** Initial `world.globals` flag map (single flag store for both legacy v0.9.0 flags & RPG rules). */
  startingGlobals: Record<string, boolean>;
  /** Full starting inventory list preserving stack duplicates (while ContentPack EntityBlueprint.inventory stays deduplicated for `validateGameContent`). */
  startingInventory: string[];
  /** Directed exit lock bindings keyed by `${fromRoomId}-->${toRoomId}` reading `world.globals[requiresFlag]`. */
  exitLocks: Record<string, CompiledExitLockBinding>;
  /** Interactable bindings keyed by `${roomId}:${interactableId}` reading/writing `world.globals`. */
  interactableBindings: Record<string, CompiledInteractableBinding>;
  /** Charter-specific dialogue node extensions (voice cues, skill checks, barter stock caps) kept off ContentPack wire nodes. */
  dialogueNodeVoiceCues: Record<string, string>;
  dialogueChoiceSkillChecks: Record<string, SkillCheckSpec>;
  dialogueChoiceMaxPurchases: Record<string, number>;
  /** Charter item catalog preserving `unique`, `usable`, and enforced 5-slot `equipment` specs. */
  itemCatalog: Record<string, CompiledCharterItemMeta>;
  /** Enforced `@ai-rpg-engine/equipment@4.1.0` catalog (strictly live stat/resource/requiredTags fields). */
  equipmentCatalog: EquipmentItemDefinition[];
  /** Compiled combat/cognition metadata per room occupant keyed by `entityId`. */
  occupantCombatMeta: Record<string, CompiledOccupantCombatMeta>;
  /** Charter quest metadata preserving descriptions, `activeFromStart`, and optional completion flags. */
  questCatalog: Record<string, CompiledCharterQuestMeta>;
}

function lightForTimeOfDay(tod: AmbientSpec['timeOfDay']): number {
  switch (tod) {
    case 'day':
      return 9;
    case 'dawn':
      return 6;
    case 'dusk':
      return 5;
    case 'night':
      return 3;
    case 'underground':
      return 2;
  }
}

function noiseForScaleKind(scaleKind: RoomNode['scaleKind']): number {
  switch (scaleKind) {
    case 'street':
      return 6;
    case 'courtyard':
      return 5;
    case 'clearing':
      return 4;
    case 'interior-room':
      return 3;
    case 'corridor':
      return 2;
  }
}

/**
 * Normalizes Charter authoring condition shorthands into `@ai-rpg-engine/modules` `condition-eval.ts`
 * exact canonical operand shapes (`has-flag` -> `params.id`, `has-item` -> `params.id`).
 */
export function normalizeConditionForEngine(cond: RpgConditionSpec): CompiledConditionSpec {
  const t = cond.type.trim().toLowerCase();
  const p = { ...cond.params };

  if (t === 'has-flag' || t === 'flag-set' || t === 'has-global' || t === 'zone-flag' || t === 'zone-state') {
    const id = String(p.id ?? p.flag ?? p.key ?? p.flagId ?? '').trim();
    return { type: 'has-flag', params: { id } };
  }
  if (t === 'has-item' || t === 'inventory-has' || t === 'requires-item') {
    const id = String(p.id ?? p.itemId ?? p.item ?? '').trim();
    const rawMin = p.minCount ?? p.count ?? p.quantity;
    const minCount =
      typeof rawMin === 'number' && Number.isFinite(rawMin) && rawMin > 1
        ? Math.floor(rawMin)
        : undefined;
    return {
      type: 'has-item',
      params: minCount !== undefined ? { id, minCount } : { id },
    };
  }
  return { type: cond.type.trim(), params: p };
}

const QUEST_CORE_COND_SET = new Set([
  'global-equals',
  'global-set',
  'payload-equals',
  'payload-entity-has-tag',
]);

/**
 * Normalizes a Charter condition into `@ai-rpg-engine/modules` `quest-core.ts`'s strict closed
 * vocabulary (`global-equals | global-set | payload-equals | payload-entity-has-tag` with `params.key`).
 * Never emits `has-flag` (`params.id`) which causes `createQuestCore()` to throw at boot.
 */
export function normalizeQuestConditionForEngine(cond: RpgConditionSpec): CompiledConditionSpec {
  const t = cond.type.trim().toLowerCase();
  const p = { ...cond.params };

  if (
    t === 'has-flag' ||
    t === 'flag-set' ||
    t === 'has-global' ||
    t === 'zone-flag' ||
    t === 'zone-state' ||
    t === 'global-equals'
  ) {
    const key = String(p.key ?? p.id ?? p.flag ?? p.flagId ?? '').trim();
    const value = p.value !== undefined ? p.value : true;
    return { type: 'global-equals', params: { key, value } };
  }

  if (t === 'global-set') {
    const key = String(p.key ?? p.id ?? p.flag ?? p.flagId ?? '').trim();
    return { type: 'global-set', params: { key } };
  }

  if (t === 'has-item' || t === 'inventory-has' || t === 'requires-item' || t === 'item-acquired') {
    const itemId = String(p.itemId ?? p.id ?? p.item ?? '').trim();
    return { type: 'global-equals', params: { key: `has_item:${itemId}`, value: true } };
  }

  if (t === 'zone-entered' || t === 'in-zone' || t === 'visited-room') {
    const roomId = String(p.roomId ?? p.zoneId ?? p.id ?? '').trim();
    return { type: 'global-equals', params: { key: `visited:${roomId}`, value: true } };
  }

  if (t === 'prop-state' || t === 'prop-state-equals' || t === 'prop-state-changed') {
    const explicitKey = String(p.propKey ?? '').trim();
    const roomId = String(p.roomId ?? '').trim();
    const hotspotId = String(p.hotspotId ?? p.interactableId ?? p.propId ?? '').trim();
    const propKey = explicitKey || (roomId && hotspotId ? `${roomId}:${hotspotId}` : '');
    const stateId = String(p.stateId ?? p.toState ?? p.state ?? p.value ?? '').trim();
    return { type: 'global-equals', params: { key: `prop:${propKey}`, value: stateId } };
  }

  if (t === 'entity-defeated' || t === 'hostile-defeated') {
    const entityId = String(p.entityId ?? p.id ?? p.targetId ?? '').trim();
    return { type: 'global-equals', params: { key: `defeated:${entityId}`, value: true } };
  }

  if (t === 'payload-equals') {
    const key = String(p.key ?? '').trim();
    const value = p.value !== undefined ? p.value : '';
    return { type: 'payload-equals', params: { key, value } };
  }

  if (t === 'payload-entity-has-tag') {
    const key = String(p.key ?? 'entityId').trim() || 'entityId';
    const tag = String(p.tag ?? '').trim();
    return { type: 'payload-entity-has-tag', params: { key, tag } };
  }

  // Fail closed inside quest-core's closed vocabulary so half-edited drafts never throw at boot
  // while `town-audit.ts` flags `QUEST_INVALID_REF`.
  if (!QUEST_CORE_COND_SET.has(t)) {
    return { type: 'global-equals', params: { key: `__unsupported_cond:${t}`, value: true } };
  }
  return { type: t, params: p };
}

type CompiledQuestTrigger = {
  event: string;
  condition?: CompiledConditionSpec;
  effect: CompiledEffectDefinition;
};

function compileQuestTrigger(
  tr: RpgTriggerDefinition,
  role: 'offer' | 'stage',
  hasFailStage: boolean,
): CompiledQuestTrigger[] {
  const rawEvent = tr.event.trim();
  const lowerEvent = rawEvent.toLowerCase();
  const shParams = tr.params ?? {};
  const rawEffType = (tr.effect?.type ?? (role === 'offer' ? 'offer' : 'advance')).trim().toLowerCase();
  const rawEffParams = { ...(tr.effect?.params ?? {}) };

  let effect: CompiledEffectDefinition;
  if (role === 'offer') {
    effect = { type: 'offer', params: {} };
  } else if (rawEffType === 'progress') {
    const rawCount = Number(rawEffParams.count ?? shParams.count ?? 1);
    const count = Number.isFinite(rawCount) && rawCount >= 1 ? Math.floor(rawCount) : 1;
    effect = { type: 'progress', params: { count } };
  } else if (rawEffType === 'fail' && hasFailStage) {
    effect = { type: 'fail', params: {} };
  } else {
    // Normalize 'advance' and any legacy Charter authoring effects (e.g. 'set-flag') into quest-core 'advance'
    effect = { type: 'advance', params: {} };
  }

  const normalizedCond = tr.condition ? normalizeQuestConditionForEngine(tr.condition) : undefined;
  const out: CompiledQuestTrigger[] = [];

  if (lowerEvent === 'flag-set' || lowerEvent === 'charter.flag.set') {
    const flag = String(
      shParams.flag ??
        shParams.key ??
        shParams.id ??
        (normalizedCond?.type === 'global-equals' || normalizedCond?.type === 'global-set'
          ? normalizedCond.params.key
          : ''),
    ).trim();
    const rawVal =
      shParams.value !== undefined
        ? shParams.value
        : normalizedCond?.type === 'global-equals'
          ? normalizedCond.params.value
          : undefined;
    const value = rawVal !== undefined ? rawVal : true;
    const cond: CompiledConditionSpec | undefined = flag
      ? { type: 'global-equals', params: { key: flag, value } }
      : normalizedCond;
    out.push({ event: 'charter.flag.set', ...(cond ? { condition: cond } : {}), effect });
    if (role === 'stage' && effect.type === 'advance' && cond && cond.type === 'global-equals') {
      out.push({ event: 'charter.quest.reconcile', condition: cond, effect });
    }
    return out;
  }

  if (lowerEvent === 'item-acquired' || lowerEvent === 'item.acquired') {
    const itemId = String(
      shParams.itemId ??
        shParams.id ??
        shParams.item ??
        (tr.condition?.params?.itemId ?? tr.condition?.params?.id ?? tr.condition?.params?.value ?? ''),
    ).trim();
    const liveCond: CompiledConditionSpec | undefined = itemId
      ? { type: 'payload-equals', params: { key: 'itemId', value: itemId } }
      : normalizedCond;
    out.push({ event: 'item.acquired', ...(liveCond ? { condition: liveCond } : {}), effect });
    // State-invariant catch-up for single-item 'advance' stages (NEVER for counted 'progress' stages!)
    if (role === 'stage' && effect.type === 'advance' && itemId) {
      out.push({
        event: 'charter.quest.reconcile',
        condition: { type: 'global-equals', params: { key: `has_item:${itemId}`, value: true } },
        effect,
      });
    }
    return out;
  }

  if (
    lowerEvent === 'zone-entered' ||
    lowerEvent === 'charter.zone.entered' ||
    lowerEvent === 'world.zone.entered'
  ) {
    const roomId = String(
      shParams.roomId ??
        shParams.zoneId ??
        shParams.id ??
        (tr.condition?.params?.roomId ?? tr.condition?.params?.zoneId ?? tr.condition?.params?.value ?? ''),
    ).trim();
    const liveCond: CompiledConditionSpec | undefined = roomId
      ? { type: 'payload-equals', params: { key: 'zoneId', value: roomId } }
      : normalizedCond;
    out.push({ event: 'charter.zone.entered', ...(liveCond ? { condition: liveCond } : {}), effect });
    if (role === 'stage' && effect.type === 'advance' && roomId) {
      out.push({
        event: 'charter.quest.reconcile',
        condition: { type: 'global-equals', params: { key: `visited:${roomId}`, value: true } },
        effect,
      });
    }
    return out;
  }

  if (lowerEvent === 'prop-state-changed' || lowerEvent === 'charter.prop.changed') {
    const explicitKey = String(shParams.propKey ?? tr.condition?.params?.propKey ?? '').trim();
    const roomId = String(shParams.roomId ?? tr.condition?.params?.roomId ?? '').trim();
    const hotspotId = String(
      shParams.hotspotId ??
        shParams.interactableId ??
        shParams.propId ??
        tr.condition?.params?.hotspotId ??
        tr.condition?.params?.interactableId ??
        '',
    ).trim();
    const propKey = explicitKey || (roomId && hotspotId ? `${roomId}:${hotspotId}` : '');
    const stateId = String(
      shParams.stateId ??
        shParams.toState ??
        shParams.state ??
        shParams.value ??
        tr.condition?.params?.stateId ??
        tr.condition?.params?.toState ??
        tr.condition?.params?.value ??
        '',
    ).trim();
    const cond: CompiledConditionSpec | undefined =
      propKey && stateId
        ? { type: 'global-equals', params: { key: `prop:${propKey}`, value: stateId } }
        : normalizedCond;
    out.push({ event: 'charter.prop.changed', ...(cond ? { condition: cond } : {}), effect });
    if (role === 'stage' && effect.type === 'advance' && cond && cond.type === 'global-equals') {
      out.push({ event: 'charter.quest.reconcile', condition: cond, effect });
    }
    return out;
  }

  if (lowerEvent === 'entity-defeated' || lowerEvent === 'hostile-defeated' || lowerEvent === 'combat.entity.defeated') {
    const entityId = String(
      shParams.entityId ??
        shParams.id ??
        shParams.targetId ??
        (tr.condition?.params?.entityId ?? tr.condition?.params?.id ?? ''),
    ).trim();
    const cond: CompiledConditionSpec | undefined = entityId
      ? { type: 'global-equals', params: { key: `defeated:${entityId}`, value: true } }
      : normalizedCond;
    out.push({ event: 'charter.flag.set', ...(cond ? { condition: cond } : {}), effect });
    if (role === 'stage' && effect.type === 'advance' && cond && cond.type === 'global-equals') {
      out.push({ event: 'charter.quest.reconcile', condition: cond, effect });
    }
    return out;
  }

  out.push({
    event: rawEvent,
    ...(normalizedCond ? { condition: normalizedCond } : {}),
    effect,
  });
  // Also emit state-invariant catch-up for any canonical 'advance' stage gated on global-equals
  if (
    role === 'stage' &&
    effect.type === 'advance' &&
    rawEvent !== 'charter.quest.reconcile' &&
    normalizedCond?.type === 'global-equals'
  ) {
    out.push({
      event: 'charter.quest.reconcile',
      condition: normalizedCond,
      effect,
    });
  }
  return out;
}

function dedupeQuestTriggers(triggers: CompiledQuestTrigger[]): CompiledQuestTrigger[] {
  const seen = new Set<string>();
  const out: CompiledQuestTrigger[] = [];
  for (const tr of triggers) {
    const sig = JSON.stringify(tr);
    if (!seen.has(sig)) {
      seen.add(sig);
      out.push(tr);
    }
  }
  return out;
}

/**
 * Compiles a Charter `RpgQuestDefinition` into `@ai-rpg-engine/modules` `quest-core.ts`'s strict
 * closed runtime vocabulary so `createQuestCore()` validates cleanly without throwing.
 */
export function normalizeQuestForEngine(q: RpgQuestDefinition): {
  compiled: CompiledQuestDefinition;
  meta: CompiledCharterQuestMeta;
} {
  const stageIds = new Set(q.stages.map((s) => s.id));
  const rawOfferTriggers: CompiledQuestTrigger[] = [];

  if (q.activeFromStart === true) {
    rawOfferTriggers.push({
      event: 'charter.session.boot',
      effect: { type: 'offer', params: {} },
    });
  }
  for (const tr of q.triggers ?? []) {
    rawOfferTriggers.push(...compileQuestTrigger(tr, 'offer', false));
  }
  if (rawOfferTriggers.length === 0) {
    // Sentinel never-firing trigger keeps unfinished drafts bootable while town-audit flags QUEST_UNOFFERABLE.
    rawOfferTriggers.push({
      event: 'charter.quest.unofferable',
      effect: { type: 'offer', params: {} },
    });
  }

  const stages = q.stages.map((st) => {
    const validNext = st.nextStage && stageIds.has(st.nextStage) ? st.nextStage : undefined;
    const validFail = st.failStage && stageIds.has(st.failStage) ? st.failStage : undefined;
    const stageTriggers = dedupeQuestTriggers(
      (st.triggers ?? []).flatMap((tr) => compileQuestTrigger(tr, 'stage', Boolean(validFail))),
    );
    return {
      id: st.id,
      name: st.name,
      ...(st.description ? { description: st.description } : {}),
      ...(st.objectives ? { objectives: [...st.objectives] } : {}),
      ...(stageTriggers.length > 0 ? { triggers: stageTriggers } : {}),
      ...(validNext ? { nextStage: validNext } : {}),
      ...(validFail ? { failStage: validFail } : {}),
    };
  });

  const compiledRewards: Array<{ type: string; params: Record<string, RpgScalarValue> }> = [];
  const completionFlags: string[] = [];
  for (const rw of q.rewards ?? []) {
    const t = rw.type.trim().toLowerCase();
    const p = { ...rw.params };
    if (t === 'xp') {
      const amount = Number(p.amount ?? 0);
      if (Number.isFinite(amount) && amount > 0) {
        compiledRewards.push({ type: 'xp', params: { amount } });
      }
    } else if (t === 'currency') {
      const amount = Number(p.amount ?? 0);
      const currencyId = String(p.currencyId ?? p.id ?? 'coin').trim();
      if (Number.isFinite(amount) && amount > 0 && currencyId) {
        compiledRewards.push({ type: 'currency', params: { currencyId, amount } });
      }
    } else if (t === 'item' || t === 'give-item' || t === 'grant-item') {
      const itemId = String(p.itemId ?? p.id ?? p.item ?? '').trim();
      if (itemId) {
        compiledRewards.push({ type: 'item', params: { itemId } });
      }
    } else if (t === 'set-flag' || t === 'set-global' || t === 'grant-flag') {
      const flag = String(p.flag ?? p.key ?? p.id ?? '').trim();
      if (flag && !completionFlags.includes(flag)) {
        completionFlags.push(flag);
      }
    }
  }

  const compiled: CompiledQuestDefinition = {
    id: q.id,
    name: q.name,
    stages,
    triggers: dedupeQuestTriggers(rawOfferTriggers),
    ...(compiledRewards.length > 0 ? { rewards: compiledRewards } : {}),
    ...(q.failConditions && q.failConditions.length > 0
      ? { failConditions: q.failConditions.map(normalizeQuestConditionForEngine) }
      : {}),
  };

  return {
    compiled,
    meta: {
      id: q.id,
      name: q.name,
      ...(q.description ? { description: q.description } : {}),
      activeFromStart: Boolean(q.activeFromStart),
      completionFlags,
    },
  };
}

/**
 * Normalizes Charter authoring effects into `@ai-rpg-engine/modules` `dialogue-core.ts`
 * exact canonical effect shapes (`set-flag` -> `set-global` `{ key, value: true }`).
 */
export function normalizeEffectForEngine(ef: RpgEffectDefinition): CompiledEffectDefinition {
  const t = ef.type.trim().toLowerCase();
  const p = { ...ef.params };
  const fk = () => String(p.key ?? p.flag ?? p.flagId ?? p.id ?? '').trim();
  let type = ef.type.trim();
  let params: Record<string, RpgScalarValue> = p;
  if (t === 'set-flag' || t === 'set-global' || t === 'zone-flag' || t === 'set-zone-state' || t === 'grant-flag') {
    type = 'set-global';
    params = { key: fk(), value: p.value ?? true };
  } else if (t === 'clear-flag' || t === 'unset-flag' || t === 'remove-flag') {
    type = 'clear-flag';
    p.key = fk();
  } else if (t === 'remove-item' || t === 'consume-item' || t === 'take-item') {
    type = 'remove-item';
    p.itemId = String(p.itemId ?? p.id ?? p.item ?? '').trim();
  }
  return ef.target ? { type, target: ef.target, params } : { type, params };
}

/**
 * Computes the deterministic 64-char SHA-256 hex digest over sim-affecting keys of a ContentPack.
 * Matches `@ai-rpg-engine/content-schema` `gate.ts` `computeContentHash()` canonical key subset.
 */
export function computeBrowserContentPackHash(pack: CompiledContentPack): string {
  const cleanPack = JSON.parse(JSON.stringify(pack)) as Record<string, unknown>;
  const subset: Record<string, unknown> = {};
  for (const key of SIDECAR_SIM_AFFECTING_KEYS) {
    if (cleanPack[key] !== undefined) {
      subset[key] = cleanPack[key];
    }
  }
  return sha256Utf8(canonicalizeSimValue(subset));
}

/**
 * Compiles a `WalkWorldProject` into a canonical `@ai-rpg-engine/content-schema` `ContentPack`
 * plus unified `world.globals` flag/prop bindings.
 *
 * Returns `null` when `project.rpg` is absent or disabled — preserving `0 B` RPG runtime load
 * on pure walkthrough exports.
 */
export function compileContentPack(project: WalkWorldProject): CompiledCharterRpgPack | null {
  const rpg = project.rpg;
  if (!rpg || rpg.enabled === false) {
    return null;
  }

  const roomIds = new Set(project.rooms.map((r) => r.id));
  const exitLocks: Record<string, CompiledExitLockBinding> = {};
  const incomingExitsByRoom = new Map<
    string,
    Array<{ fromRoomId: string; exitId: string; requiresFlag?: string; lockedMessage?: string }>
  >();

  for (const r of project.rooms) {
    incomingExitsByRoom.set(r.id, []);
  }

  for (const ex of project.exits) {
    if (!roomIds.has(ex.fromRoomId) || !roomIds.has(ex.toRoomId) || ex.fromRoomId === ex.toRoomId) {
      continue;
    }
    const reqFlag = ex.requiresFlag?.trim() || undefined;
    incomingExitsByRoom.get(ex.toRoomId)!.push({
      fromRoomId: ex.fromRoomId,
      exitId: ex.id,
      requiresFlag: reqFlag,
      lockedMessage: ex.lockedMessage,
    });
    if (reqFlag) {
      exitLocks[`${ex.fromRoomId}-->${ex.toRoomId}`] = {
        exitId: ex.id,
        fromRoomId: ex.fromRoomId,
        toRoomId: ex.toRoomId,
        requiresFlag: reqFlag,
        ...(ex.lockedMessage ? { lockedMessage: ex.lockedMessage } : {}),
      };
    }

    if (ex.bidirectional) {
      incomingExitsByRoom.get(ex.fromRoomId)!.push({
        fromRoomId: ex.toRoomId,
        exitId: ex.id,
        requiresFlag: reqFlag,
        lockedMessage: ex.lockedMessage,
      });
      if (reqFlag) {
        exitLocks[`${ex.toRoomId}-->${ex.fromRoomId}`] = {
          exitId: ex.id,
          fromRoomId: ex.toRoomId,
          toRoomId: ex.fromRoomId,
          requiresFlag: reqFlag,
          ...(ex.lockedMessage ? { lockedMessage: ex.lockedMessage } : {}),
        };
      }
    }
  }

  // Zones (lifting uniform incoming exit requiresFlag into native traversal-core entryGate!)
  const interactableBindings: Record<string, CompiledInteractableBinding> = {};
  const zones: CompiledZoneDefinition[] = project.rooms.map((room) => {
    const neighbors = Array.from(
      new Set(
        project.exits
          .filter((e) => e.fromRoomId === room.id || (e.bidirectional && e.toRoomId === room.id))
          .map((e) => (e.fromRoomId === room.id ? e.toRoomId : e.fromRoomId))
          .filter((id) => roomIds.has(id) && id !== room.id),
      ),
    );
    const isOutdoor =
      room.scaleKind === 'street' || room.scaleKind === 'courtyard' || room.scaleKind === 'clearing';
    const tags = [isOutdoor ? 'outdoor' : 'indoor', room.scaleKind];

    // Lift uniform incoming requiresFlag into ZoneDefinition.entryGate (never gate startingRoomId)
    let entryGate: CompiledEntryGate | undefined;
    if (room.id !== project.startingRoomId) {
      const incoming = incomingExitsByRoom.get(room.id) ?? [];
      if (incoming.length > 0 && incoming.every((inc) => Boolean(inc.requiresFlag))) {
        const distinctFlags = new Set(incoming.map((inc) => inc.requiresFlag!));
        if (distinctFlags.size === 1) {
          const sharedFlag = incoming[0]!.requiresFlag!;
          entryGate = {
            mode: 'hard',
            conditions: [{ type: 'has-flag', params: { id: sharedFlag } }],
            ...(incoming[0]!.lockedMessage ? { reason: incoming[0]!.lockedMessage } : {}),
          };
        }
      }
    }

    const hotspotAnchors = room.neural.bakedSplat?.hotspotAnchors;
    for (const ia of room.interactables) {
      const anchor =
        hotspotAnchors && Object.hasOwn(hotspotAnchors, ia.id) ? hotspotAnchors[ia.id] : undefined;
      if (ia.requiresFlag || ia.setsFlag || ia.inspectText || anchor?.rpgTrigger || anchor?.propMachine) {
        interactableBindings[`${room.id}:${ia.id}`] = {
          roomId: room.id,
          interactableId: ia.id,
          name: ia.name,
          ...(ia.inspectText ? { inspectText: ia.inspectText } : {}),
          ...(ia.requiresFlag ? { requiresFlag: ia.requiresFlag } : {}),
          ...(ia.setsFlag ? { setsFlag: ia.setsFlag } : {}),
          ...(anchor?.rpgTrigger ? { rpgTrigger: anchor.rpgTrigger } : {}),
          ...(anchor?.propMachine ? { propMachine: anchor.propMachine } : {}),
        };
      }
    }

    return {
      id: room.id,
      name: room.name,
      tags,
      neighbors,
      light: lightForTimeOfDay(room.ambient.timeOfDay),
      noise: noiseForScaleKind(room.scaleKind),
      interactables: room.interactables.map((ia) => ia.id),
      ...(entryGate ? { entryGate } : {}),
      scene: {
        timeOfDay: room.ambient.timeOfDay,
        dressingDensity: 'normal',
      },
    };
  });

  // Entities & Placements (player + all room occupants)
  const startingInventory = (rpg.startingInventory ?? []).map((id) => id.trim()).filter(Boolean);
  const uniqueStartingInventory = Array.from(new Set(startingInventory));
  const rawPlayerStats = rpg.playerStats ?? {};
  const playerBaseStats: Record<string, number> = {
    ...rawPlayerStats,
    might:
      rpg.playerCombatStats?.might ??
      rawPlayerStats.might ??
      rawPlayerStats.vigor ??
      3,
    agility:
      rpg.playerCombatStats?.agility ??
      rawPlayerStats.agility ??
      rawPlayerStats.instinct ??
      3,
    will: rpg.playerCombatStats?.will ?? rawPlayerStats.will ?? 3,
  };
  const playerMaxHp = rpg.playerCombatStats?.maxHp ?? 12;
  const playerMaxStamina = rpg.playerCombatStats?.maxStamina ?? 6;
  const playerTags = Array.from(
    new Set(['player', ...(rpg.playerTags ?? []).map((t) => t.trim()).filter(Boolean)]),
  );

  const entities: CompiledEntityBlueprint[] = [
    {
      id: 'player',
      type: 'player',
      name: rpg.playerName,
      tags: playerTags,
      faction: 'player-party',
      baseStats: playerBaseStats,
      baseResources: {
        hp: playerMaxHp,
        maxHp: playerMaxHp,
        stamina: playerMaxStamina,
        maxStamina: playerMaxStamina,
      },
      ...(uniqueStartingInventory.length > 0 ? { inventory: uniqueStartingInventory } : {}),
    },
  ];
  const placements: Array<{ entityId: string; zoneId: string }> = [
    { entityId: 'player', zoneId: project.startingRoomId },
  ];
  const entityAi: NonNullable<CompiledContentPack['entityAi']> = {};
  const occupantCombatMeta: Record<string, CompiledOccupantCombatMeta> = {};
  const seenEntities = new Set<string>(['player']);

  const VALID_EQUIP_SLOTS = new Set<string>(EQUIPMENT_SLOT_ORDER);
  const toEquipmentPackageRarity = (rarity?: EquipmentRarityKey | string): EquipmentPackageRarity => {
    if (rarity === 'uncommon' || rarity === 'rare') return rarity;
    if (rarity === 'relic' || rarity === 'legendary') return 'legendary';
    return 'common';
  };
  const toCharterRarity = (rarity?: string): EquipmentRarityKey => {
    if (rarity === 'uncommon' || rarity === 'rare' || rarity === 'relic') return rarity;
    if (rarity === 'legendary') return 'relic';
    return 'common';
  };

  // Build Charter item catalog & enforced 5-slot equipment catalog first so dialogue barter stock caps can inspect `item.unique`.
  const itemCatalog: Record<string, CompiledCharterItemMeta> = {};
  const equipmentCatalog: EquipmentItemDefinition[] = [];
  const items: CompiledItemDefinition[] = rpg.items.map((it) => {
    let resolvedEquipment: EquipmentSpec | undefined;
    if (it.equipment) {
      resolvedEquipment = {
        slot: it.equipment.slot,
        rarity: it.equipment.rarity ?? 'common',
        ...(it.equipment.statModifiers ? { statModifiers: { ...it.equipment.statModifiers } } : {}),
        ...(it.equipment.resourceModifiers
          ? { resourceModifiers: { ...it.equipment.resourceModifiers } }
          : {}),
        ...(it.equipment.requiredTags && it.equipment.requiredTags.length > 0
          ? { requiredTags: [...it.equipment.requiredTags] }
          : {}),
      };
    } else if (it.slot && VALID_EQUIP_SLOTS.has(it.slot.trim().toLowerCase())) {
      const slot = it.slot.trim().toLowerCase() as EquipmentSlotKey;
      const statMods: Partial<Record<'might' | 'agility' | 'will', number>> = {};
      if (it.statModifiers) {
        if (typeof it.statModifiers.might === 'number') statMods.might = it.statModifiers.might;
        else if (typeof it.statModifiers.vigor === 'number') statMods.might = it.statModifiers.vigor;
        if (typeof it.statModifiers.agility === 'number') statMods.agility = it.statModifiers.agility;
        else if (typeof it.statModifiers.instinct === 'number') statMods.agility = it.statModifiers.instinct;
        if (typeof it.statModifiers.will === 'number') statMods.will = it.statModifiers.will;
      }
      const resMods: Partial<Record<'maxHp' | 'maxStamina', number>> = {};
      if (it.resourceModifiers) {
        if (typeof it.resourceModifiers.maxHp === 'number') resMods.maxHp = it.resourceModifiers.maxHp;
        if (typeof it.resourceModifiers.maxStamina === 'number') {
          resMods.maxStamina = it.resourceModifiers.maxStamina;
        }
      }
      resolvedEquipment = {
        slot,
        rarity: toCharterRarity(it.rarity),
        ...(Object.keys(statMods).length > 0 ? { statModifiers: statMods } : {}),
        ...(Object.keys(resMods).length > 0 ? { resourceModifiers: resMods } : {}),
        ...(it.requiredTags && it.requiredTags.length > 0 ? { requiredTags: [...it.requiredTags] } : {}),
      };
    }

    if (resolvedEquipment) {
      const pkgStatMods: Record<string, number> = {};
      if (resolvedEquipment.statModifiers) {
        for (const [k, v] of Object.entries(resolvedEquipment.statModifiers)) {
          if (typeof v === 'number' && Number.isFinite(v)) pkgStatMods[k] = v;
        }
      }
      const pkgResMods: Record<string, number> = {};
      if (resolvedEquipment.resourceModifiers) {
        for (const [k, v] of Object.entries(resolvedEquipment.resourceModifiers)) {
          if (typeof v === 'number' && Number.isFinite(v)) pkgResMods[k] = v;
        }
      }
      equipmentCatalog.push({
        id: it.id,
        name: it.name,
        description: it.description ?? it.name,
        slot: resolvedEquipment.slot,
        rarity: toEquipmentPackageRarity(resolvedEquipment.rarity),
        ...(Object.keys(pkgStatMods).length > 0 ? { statModifiers: pkgStatMods } : {}),
        ...(Object.keys(pkgResMods).length > 0 ? { resourceModifiers: pkgResMods } : {}),
        ...(resolvedEquipment.requiredTags && resolvedEquipment.requiredTags.length > 0
          ? { requiredTags: [...resolvedEquipment.requiredTags] }
          : {}),
      });
    }

    const effectiveSlot = resolvedEquipment?.slot ?? it.slot;
    const effectiveRarity = resolvedEquipment?.rarity ?? it.rarity;
    const effectiveStatMods = resolvedEquipment?.statModifiers ?? it.statModifiers;
    const effectiveResMods = resolvedEquipment?.resourceModifiers ?? it.resourceModifiers;
    const effectiveReqTags = resolvedEquipment?.requiredTags ?? it.requiredTags;

    itemCatalog[it.id] = {
      id: it.id,
      name: it.name,
      ...(it.description ? { description: it.description } : {}),
      ...(effectiveSlot ? { slot: effectiveSlot } : {}),
      ...(effectiveRarity ? { rarity: effectiveRarity } : {}),
      ...(it.stackable !== undefined ? { stackable: it.stackable } : {}),
      ...(it.unique !== undefined ? { unique: it.unique } : {}),
      ...(it.usable ? { usable: { ...it.usable } } : {}),
      ...(resolvedEquipment ? { equipment: resolvedEquipment } : {}),
      ...(effectiveStatMods ? { statModifiers: { ...effectiveStatMods } } : {}),
      ...(effectiveResMods ? { resourceModifiers: { ...effectiveResMods } } : {}),
    };
    return {
      id: it.id,
      name: it.name,
      ...(it.description ? { description: it.description } : {}),
      ...(effectiveSlot ? { slot: effectiveSlot } : {}),
      ...(effectiveRarity ? { rarity: effectiveRarity } : {}),
      ...(effectiveStatMods ? { statModifiers: { ...effectiveStatMods } } : {}),
      ...(effectiveResMods ? { resourceModifiers: { ...effectiveResMods } } : {}),
      ...(effectiveReqTags ? { requiredTags: [...effectiveReqTags] } : {}),
    };
  });

  // Track dialogues authored in project.rpg.dialogues + fallback greeting dialogues
  const dialogueNodeVoiceCues: Record<string, string> = {};
  const dialogueChoiceSkillChecks: Record<string, SkillCheckSpec> = {};
  const dialogueChoiceMaxPurchases: Record<string, number> = {};
  const dialogues: CompiledDialogueDefinition[] = [];
  const seenDialogueIds = new Set<string>();

  for (const dlg of rpg.dialogues) {
    if (seenDialogueIds.has(dlg.id)) continue;
    seenDialogueIds.add(dlg.id);
    const defaultSpeaker = dlg.speakers[0] ?? 'Narrator';
    const compiledNodes: Record<string, CompiledDialogueNode> = {};

    for (const [nodeKey, rawNode] of Object.entries(dlg.nodes)) {
      if (rawNode.voiceCueId) {
        dialogueNodeVoiceCues[`${dlg.id}:${nodeKey}`] = rawNode.voiceCueId;
      }
      const text: CompiledDialogueNode['text'] = Array.isArray(rawNode.text)
        ? rawNode.text.map((block) => ({
            text: block.text,
            ...(block.condition ? { condition: normalizeConditionForEngine(block.condition) } : {}),
          }))
        : rawNode.text;

      const choices: CompiledDialogueChoice[] | undefined = rawNode.choices?.map((ch) => {
        const choiceKey = `${dlg.id}:${nodeKey}:${ch.id}`;
        if (ch.skillCheck) {
          dialogueChoiceSkillChecks[choiceKey] = ch.skillCheck;
        }
        if (ch.maxPurchases !== undefined) {
          dialogueChoiceMaxPurchases[choiceKey] = ch.maxPurchases;
        } else if (ch.effects && ch.effects.length > 0) {
          // Default `maxPurchases = 1` whenever a barter/grant choice awards a `unique: true` item
          const grantsUnique = ch.effects.some((ef) => {
            const et = ef.type.trim().toLowerCase();
            if (et === 'barter-swap') {
              const gid = String(
                ef.params.giveItemId ?? ef.params.rewardItemId ?? ef.params.toItemId ?? ef.params.give ?? '',
              ).trim();
              return Boolean(gid && itemCatalog[gid]?.unique);
            }
            if (et === 'give-item' || et === 'grant-item' || et === 'add-item') {
              const gid = String(ef.params.itemId ?? ef.params.id ?? ef.params.item ?? '').trim();
              return Boolean(gid && itemCatalog[gid]?.unique);
            }
            return false;
          });
          if (grantsUnique) {
            dialogueChoiceMaxPurchases[choiceKey] = 1;
          }
        }
        return {
          id: ch.id,
          text: ch.text,
          nextNodeId: ch.nextNodeId,
          ...(ch.condition ? { condition: normalizeConditionForEngine(ch.condition) } : {}),
          ...(ch.effects ? { effects: ch.effects.map(normalizeEffectForEngine) } : {}),
        };
      });

      compiledNodes[nodeKey] = {
        id: rawNode.id,
        speaker: rawNode.speaker?.trim() || defaultSpeaker,
        text,
        ...(choices && choices.length > 0 ? { choices } : {}),
        ...(rawNode.effects ? { effects: rawNode.effects.map(normalizeEffectForEngine) } : {}),
        ...(rawNode.nextNodeId ? { nextNodeId: rawNode.nextNodeId } : {}),
      };
    }

    dialogues.push({
      id: dlg.id,
      speakers: [...dlg.speakers],
      entryNodeId: dlg.entryNodeId,
      nodes: compiledNodes,
    });
  }

  for (const room of project.rooms) {
    for (const occ of room.occupants) {
      const entityId = occ.engineEntityId ?? occ.id;
      placements.push({ entityId, zoneId: room.id });
      if (!seenEntities.has(entityId)) {
        seenEntities.add(entityId);
        const isHostile = occ.role === 'hostile';
        const isCompanion = occ.role === 'companion';
        const aiProfile: OccupantAiProfile =
          occ.aiProfile ?? (isHostile ? 'territorial' : isCompanion ? 'follower' : 'passive');
        const loreFaction =
          occ.faction?.trim() || (isCompanion ? 'player-party' : isHostile ? 'hostile' : 'neutral');
        // `@ai-rpg-engine/modules` `affiliationOf` / `engagement-core` treats any two differing
        // non-null entity factions as enemies. Keep peaceful non-hostile NPCs on `'player-party'`
        // at engine level (preserving authored lore faction in `occupantCombatMeta`) so peaceful
        // town NPCs never trigger ENGAGED status or block `combat.encounter.cleared`.
        const engineFaction = isHostile
          ? loreFaction === 'player-party'
            ? 'hostile'
            : loreFaction
          : 'player-party';
        const maxHp = occ.combatStats?.maxHp ?? (isHostile ? 18 : 12);
        const maxStamina = occ.combatStats?.maxStamina ?? 6;
        const baseStats: Record<string, number> = occ.combatStats
          ? {
              might: occ.combatStats.might,
              agility: occ.combatStats.agility,
              will: occ.combatStats.will,
            }
          : isHostile
            ? { might: 4, agility: 3, will: 3 }
            : { might: 2, agility: 3, will: 4 };

        entities.push({
          id: entityId,
          type: isHostile ? 'enemy' : 'npc',
          name: occ.name,
          tags: isHostile ? ['hostile', 'enemy'] : isCompanion ? ['named', 'companion'] : ['named', occ.role],
          faction: engineFaction,
          aiProfile,
          baseStats,
          baseResources: {
            hp: maxHp,
            maxHp,
            stamina: maxStamina,
            maxStamina,
          },
        });
        entityAi[entityId] = {
          profileId: aiProfile,
          goals: [],
          fears: [],
          alertLevel: 0,
          knowledge: {},
        };
        occupantCombatMeta[entityId] = {
          entityId,
          occupantId: occ.id,
          roomId: room.id,
          name: occ.name,
          role: occ.role,
          aiProfile,
          faction: loreFaction,
          engageOnEntry: Boolean(occ.engageOnEntry),
          ...(occ.aggroRadiusMeters !== undefined ? { aggroRadiusMeters: occ.aggroRadiusMeters } : {}),
          ...(occ.defeatSetsFlag ? { defeatSetsFlag: occ.defeatSetsFlag } : {}),
          lootItemIds: (occ.lootItemIds ?? []).map((id) => id.trim()).filter(Boolean),
          maxHp,
          maxStamina,
        };
      }

      // Synthesize a 1-node greeting dialogue only if occupant has greetingDialogue and no dialogueId
      if (!occ.dialogueId && occ.greetingDialogue?.trim()) {
        const synthId = `dlg-${entityId}`;
        if (!seenDialogueIds.has(synthId)) {
          seenDialogueIds.add(synthId);
          dialogues.push({
            id: synthId,
            speakers: [entityId],
            entryNodeId: 'greet',
            nodes: {
              greet: {
                id: 'greet',
                speaker: occ.name,
                text: occ.greetingDialogue.trim(),
              },
            },
          });
        }
      }
    }
  }

  // Quests (strictly normalized to `@ai-rpg-engine/modules` `quest-core.ts` closed vocabulary)
  const questCatalog: Record<string, CompiledCharterQuestMeta> = {};
  const quests: CompiledQuestDefinition[] = [];
  for (const q of rpg.quests) {
    if (Object.hasOwn(questCatalog, q.id)) continue;
    const { compiled, meta } = normalizeQuestForEngine(q);
    questCatalog[q.id] = meta;
    quests.push(compiled);
  }

  // Districts & Factions
  const factions: NonNullable<CompiledContentPack['factions']> = {};
  const districts: NonNullable<CompiledContentPack['districts']> = [];
  for (const d of project.districts) {
    const zoneIds = project.rooms.filter((r) => r.districtId === d.id).map((r) => r.id);
    if (zoneIds.length === 0) continue;
    const controllingFaction = d.controllingFaction?.trim() || undefined;
    if (controllingFaction && !Object.hasOwn(factions, controllingFaction)) {
      const label = controllingFaction
        .split(/[-_]+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
      factions[controllingFaction] = {
        id: controllingFaction,
        name: label || controllingFaction,
        reputation: 0,
        disposition: d.safety === 'hostile' ? 'hostile' : 'neutral',
      };
    }
    districts.push({
      id: d.id,
      name: d.name,
      zoneIds,
      tags: [...d.tags],
      ...(controllingFaction ? { controllingFaction } : {}),
      baseMetrics: {
        commerce: 50,
        morale: d.safety === 'safe' ? 65 : d.safety === 'tense' ? 40 : 25,
        stability: d.safety === 'safe' ? 75 : d.safety === 'tense' ? 45 : 20,
        surveillance: 40,
      },
    });
  }

  const contentPack: CompiledContentPack = {
    schemaVersion: '4.5.0',
    zones,
    entities,
    placements,
    ...(Object.keys(entityAi).length > 0 ? { entityAi } : {}),
    ...(dialogues.length > 0 ? { dialogues } : {}),
    ...(items.length > 0 ? { items } : {}),
    ...(quests.length > 0 ? { quests } : {}),
    ...(districts.length > 0 ? { districts } : {}),
    ...(Object.keys(factions).length > 0 ? { factions } : {}),
  };

  const startingGlobals: Record<string, boolean> = {};
  for (const fl of rpg.startingFlags ?? []) {
    const trimmed = fl.trim();
    if (trimmed) startingGlobals[trimmed] = true;
  }

  const basePackHash = computeBrowserContentPackHash(contentPack);
  const hasPhase12Rules = equipmentCatalog.length > 0 || Object.keys(entityAi).length > 0;
  const contentPackHash = hasPhase12Rules
    ? sha256Utf8(`${basePackHash}:${canonicalizeSimValue({ equipmentCatalog, entityAi })}`)
    : basePackHash;
  const runtimeContractHash = sha256Utf8(
    `${contentPackHash}:${canonicalizeSimValue({
      startingGlobals,
      startingInventory,
      exitLocks,
      interactableBindings,
      dialogueNodeVoiceCues,
      dialogueChoiceSkillChecks,
      dialogueChoiceMaxPurchases,
      itemCatalog,
      occupantCombatMeta,
      questCatalog,
    })}`,
  );
  const gameId = `${project.id}:${contentPackHash.slice(0, 12)}`;
  return {
    worldId: project.id,
    gameId,
    startingRoomId: project.startingRoomId,
    seed: rpg.seed,
    rulesetId: rpg.rulesetId,
    playerId: 'player',
    playerName: rpg.playerName,
    savePersistence: rpg.savePersistence,
    contentPackHash,
    runtimeContractHash,
    packHash8: contentPackHash.slice(0, 8),
    contentPack,
    startingGlobals,
    startingInventory,
    exitLocks,
    interactableBindings,
    dialogueNodeVoiceCues,
    dialogueChoiceSkillChecks,
    dialogueChoiceMaxPurchases,
    itemCatalog,
    equipmentCatalog,
    occupantCombatMeta,
    questCatalog,
  };
}

const PACK_HEX64_RE = /^[a-f0-9]{64}$/;
const PACK_HEX8_RE = /^[a-f0-9]{8}$/;

function isPlainPackRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function failContentPack(msg: string): never {
  throw new Error(`Invalid rpg/content-pack.json: ${msg}`);
}

function assertNoForbiddenPackKeys(root: unknown): void {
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
        failContentPack('forbidden prototype key');
      }
      stack.push(rec[key]);
    }
  }
}

/**
 * Lightweight zero-Zod runtime validator for standalone Web Player `./rpg/content-pack.json` payloads.
 * Lives alongside `CompiledCharterRpgPack` in the lazy RPG chunk so pure walkthrough exports pay 0 B.
 */
export function validatePlayerContentPack(
  raw: unknown,
  expectedWorldId?: string,
): CompiledCharterRpgPack {
  if (!isPlainPackRecord(raw)) failContentPack('expected JSON object');
  assertNoForbiddenPackKeys(raw);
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
    !isPlainPackRecord(cp) ||
    cp.schemaVersion !== '4.5.0' ||
    !Array.isArray(cp.zones) ||
    cp.zones.length === 0 ||
    !Array.isArray(cp.entities) ||
    !Array.isArray(cp.placements)
  ) {
    failContentPack('contentPack must be a valid 4.5.0 ContentPack object');
  }
  if (
    !isPlainPackRecord(raw.startingGlobals) ||
    !Array.isArray(raw.startingInventory) ||
    !isPlainPackRecord(raw.exitLocks) ||
    !isPlainPackRecord(raw.interactableBindings) ||
    !isPlainPackRecord(raw.dialogueNodeVoiceCues) ||
    !isPlainPackRecord(raw.dialogueChoiceSkillChecks) ||
    !isPlainPackRecord(raw.dialogueChoiceMaxPurchases) ||
    !isPlainPackRecord(raw.itemCatalog) ||
    !Array.isArray(raw.equipmentCatalog) ||
    !isPlainPackRecord(raw.occupantCombatMeta) ||
    !isPlainPackRecord(raw.questCatalog)
  ) {
    failContentPack('missing or malformed Charter RPG side-table');
  }
  return raw as unknown as CompiledCharterRpgPack;
}
