// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/town-audit.ts
// Pure zero-React, zero-Node, zero-Zod 5-pass polynomial Living Worlds & discovery-flag auditor.
// Shared identically by Studio Town Audit, `charter-worlds bundle inspect`, and runtime portal/hotspot guards.
// Side-effect-free at module scope so standalone `dist/player/` tree-shakes `auditTownReachability` completely.

import type {
  EquipmentSlotKey,
  PropStateMachine,
  RpgConditionSpec,
  RpgDialogueDefinition,
  RpgEffectDefinition,
  RpgItemDefinition,
  RpgQuestDefinition,
} from './living-schema.js';
import { EQUIPMENT_SLOT_ORDER } from './rpg-types.js';
import type { ExitEdge, RoomInteractable, RoomNode, RoomOccupant, WalkWorldProject } from './schema.js';
import {
  WALK_CELL_BLOCKED,
  decodeWalkGrid,
  type DecodedWalkGrid,
} from './walk-grid-runtime.js';

function cmpUtf16(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export type TownAuditFindingCode =
  | 'DISCONNECTED_ROOM'
  | 'MISSING_FLAG_PRODUCER'
  | 'CIRCULAR_FLAG_SOFTLOCK'
  | 'DISCOVERY_FLAG'
  | 'ORPHAN_HOTSPOT_ANCHOR'
  | 'ORPHAN_OCCUPANT_ANCHOR'
  | 'MISSING_DIALOGUE_REF'
  | 'DEAD_DIALOGUE_NODE'
  | 'MISSING_ITEM_PRODUCER'
  | 'INSUFFICIENT_ITEM_SUPPLY'
  | 'SHARED_CONSUMABLE_CONTENTION'
  | 'UNREACHABLE_QUEST_STAGE'
  | 'QUEST_INVALID_REF'
  | 'QUEST_UNOFFERABLE'
  | 'QUEST_UNCOMPLETABLE'
  | 'PROP_INVALID_REF'
  | 'PROP_STATE_UNREACHABLE'
  | 'PROP_IRREVERSIBLE_CRITICAL_SINK'
  | 'HARD_RNG_GATED_PROGRESSION'
  | 'CONJUNCTIVE_MUTEX_SOFTLOCK'
  | 'DEAD_END_CHOICE_BRANCH'
  | 'IRREVERSIBLE_PROP_SINK_WARNING'
  | 'OCCUPANT_BLOCKS_WALKGRID_PATH'
  | 'WALKGRID_UNWALKABLE_POSE'
  | 'WALKGRID_PATH_UNREACHABLE'
  | 'UNRESOLVABLE_HOSTILE_CHOKEPOINT'
  | 'MATHEMATICALLY_IMPOSSIBLE_ENCOUNTER'
  | 'OVERTUNED_MANDATORY_ENCOUNTER'
  | 'UNREACHABLE_EQUIPMENT_REQUIREMENT'
  | 'EQUIPPED_ITEM_CONSUMPTION_HAZARD'
  | 'UNREACHABLE_ATTITUDE_GATE'
  | 'SCHEMA_NEWER_MINOR_VERSION';

export type TownAuditSeverity = 'error' | 'warning' | 'info';

export interface TownAuditFindingMeta {
  readonly title: string;
  readonly remediation: string;
}

export const TOWN_AUDIT_FINDING_META: Readonly<Record<TownAuditFindingCode, TownAuditFindingMeta>> =
  /*#__PURE__*/ Object.freeze({
    DISCONNECTED_ROOM: {
      title: 'Unreachable Room',
      remediation:
        'Add an unlocked or unlockable exit connecting this room to the reachable room graph from the starting room.',
    },
    MISSING_FLAG_PRODUCER: {
      title: 'Missing Flag Producer',
      remediation:
        'Add an interactable, dialogue effect, prop transition, or quest reward that sets this required flag, or remove the flag requirement.',
    },
    CIRCULAR_FLAG_SOFTLOCK: {
      title: 'Circular Flag Softlock',
      remediation:
        'Break the dependency cycle by placing at least one flag producer in an already-reachable room or unlocking one of the gating exits/interactables.',
    },
    DISCOVERY_FLAG: {
      title: 'Discovery Lore Flag',
      remediation:
        'Informational only: this flag tracks player discovery/lore without gating progression. No action required unless you intended it to unlock a gate.',
    },
    ORPHAN_HOTSPOT_ANCHOR: {
      title: 'Orphan Hotspot Anchor',
      remediation:
        'Remove the stale 3D hotspot anchor from the baked splat or recreate the matching room interactable.',
    },
    ORPHAN_OCCUPANT_ANCHOR: {
      title: 'Orphan Occupant Anchor',
      remediation:
        'Remove the stale 3D occupant anchor from the baked splat or restore the matching room occupant.',
    },
    MISSING_DIALOGUE_REF: {
      title: 'Missing Dialogue Reference',
      remediation:
        'Create the referenced dialogue definition in project.rpg.dialogues or update the occupant/interactable/anchor dialogueId.',
    },
    DEAD_DIALOGUE_NODE: {
      title: 'Unreachable Dialogue Node',
      remediation:
        'Link this dialogue node from a reachable choice, nextNodeId, or skillCheck failNextNodeId, or delete the unused node.',
    },
    MISSING_ITEM_PRODUCER: {
      title: 'Missing Item Producer',
      remediation:
        'Grant this item via startingInventory, a reachable interactable, dialogue effect, barter swap, prop transition, or quest reward.',
    },
    INSUFFICIENT_ITEM_SUPPLY: {
      title: 'Insufficient Item Supply',
      remediation:
        'Increase the obtainable item count or add a repeatable/infinite source so all consuming progression gates can be satisfied.',
    },
    SHARED_CONSUMABLE_CONTENTION: {
      title: 'Shared Consumable Contention',
      remediation:
        'Supply enough copies of this consumable for every mandatory gate that consumes it, or make non-critical consumers non-consuming.',
    },
    UNREACHABLE_QUEST_STAGE: {
      title: 'Unreachable Quest Stage',
      remediation:
        'Ensure the flags, items, or triggers required to advance into this quest stage are obtainable along reachable paths.',
    },
    QUEST_INVALID_REF: {
      title: 'Invalid Quest Reference',
      remediation:
        'Fix the quest stage, item, flag, or room ID referenced by this quest so it points to an existing project entity.',
    },
    QUEST_UNOFFERABLE: {
      title: 'Unofferable Quest',
      remediation:
        'Mark the quest activeFromStart or attach an offer trigger to a reachable dialogue or interactable.',
    },
    QUEST_UNCOMPLETABLE: {
      title: 'Uncompletable Quest',
      remediation:
        'Verify every quest objective and completion trigger can be satisfied using reachable rooms, flags, items, and dialogue nodes.',
    },
    PROP_INVALID_REF: {
      title: 'Invalid Prop State Reference',
      remediation:
        'Ensure initialState and all transition from/to state IDs exist in the prop state machine definition.',
    },
    PROP_STATE_UNREACHABLE: {
      title: 'Unreachable Prop State',
      remediation:
        'Add a reachable transition leading into this prop state (with satisfiable flag/item requirements) or remove the unused state.',
    },
    PROP_IRREVERSIBLE_CRITICAL_SINK: {
      title: 'Irreversible Prop Sink Softlock',
      remediation:
        'Add a reversible transition out of the sink state or provide an alternate path to obtain the blocked progression reward.',
    },
    HARD_RNG_GATED_PROGRESSION: {
      title: 'Hard RNG-Gated Progression',
      remediation:
        'Make the skill check retryable, add a deterministic bypass path/item/dialogue option, or ensure failure still permits progression.',
    },
    CONJUNCTIVE_MUTEX_SOFTLOCK: {
      title: 'Mutually Exclusive Choice Softlock',
      remediation:
        'Avoid gating mandatory progression behind two mutually exclusive dialogue branches, or grant both required rewards on a shared path.',
    },
    DEAD_END_CHOICE_BRANCH: {
      title: 'Dead-End Choice Branch',
      remediation:
        'Provide a follow-up path or alternate reward source if a player picks this branch so they cannot permanently lock out progression.',
    },
    IRREVERSIBLE_PROP_SINK_WARNING: {
      title: 'Irreversible Prop Sink Warning',
      remediation:
        'Review whether players should be able to reset or bypass this one-way prop state after triggering it.',
    },
    OCCUPANT_BLOCKS_WALKGRID_PATH: {
      title: 'Occupant Blocks WalkGrid Path',
      remediation:
        'Reposition the occupant anchor, reduce collisionRadiusMeters, or widen the walkable corridor so players can pass cleanly.',
    },
    WALKGRID_UNWALKABLE_POSE: {
      title: 'Unwalkable WalkGrid Pose',
      remediation:
        'Move the room spawnPose or entryPose onto a walkable WalkGrid cell, or widen the WalkGrid so a walkable cell lies within 1.5 m of the pose.',
    },
    WALKGRID_PATH_UNREACHABLE: {
      title: 'Unreachable WalkGrid Anchor',
      remediation:
        'Connect the WalkGrid floor between the room spawnPose/entryPose and this portal, hotspot, or entryPose, or reposition the anchor onto the connected walkable region.',
    },
    UNRESOLVABLE_HOSTILE_CHOKEPOINT: {
      title: 'Unresolvable Hostile Chokepoint',
      remediation:
        'Add a peaceful parley/pacify bypass, widen the corridor around the hostile, or ensure the hostile encounter is winnable.',
    },
    MATHEMATICALLY_IMPOSSIBLE_ENCOUNTER: {
      title: 'Impossible Combat Encounter',
      remediation:
        'Lower hostile HP/armor/mitigation or increase reachable party combat stats/equipment so the player can deal positive damage.',
    },
    OVERTUNED_MANDATORY_ENCOUNTER: {
      title: 'Overtuned Mandatory Encounter',
      remediation:
        'Reduce enemy damage/HP, add reachable healing/equipment/companions, or provide a peaceful bypass for this mandatory fight.',
    },
    UNREACHABLE_EQUIPMENT_REQUIREMENT: {
      title: 'Unreachable Equipment Requirement',
      remediation:
        'Grant the required player tags or adjust the equipment item requiredTags so players can equip it.',
    },
    EQUIPPED_ITEM_CONSUMPTION_HAZARD: {
      title: 'Equipped Item Consumption Hazard',
      remediation:
        'Provide a second copy of this unique equippable item or remind players to unequip it in Bag [I] before turning it in.',
    },
    UNREACHABLE_ATTITUDE_GATE: {
      title: 'Unreachable Attitude Gate',
      remediation:
        'Add reachable adjust-attitude effects targeting this NPC or relax the min/max attitude threshold on the dialogue condition.',
    },
    SCHEMA_NEWER_MINOR_VERSION: {
      title: 'Newer Minor Schema Version',
      remediation:
        'Upgrade Charter Worlds to match the project minor schema version if you need newer features; unknown extension fields are preserved on save.',
    },
  });

export function getTownAuditFindingMeta(code: TownAuditFindingCode): TownAuditFindingMeta {
  return TOWN_AUDIT_FINDING_META[code];
}

export interface TownAuditFinding {
  code: TownAuditFindingCode;
  severity: TownAuditSeverity;
  message: string;
  readonly title?: string;
  readonly remediation?: string;
  roomId?: string;
  exitId?: string;
  interactableId?: string;
  flag?: string;
  occupantId?: string;
  dialogueId?: string;
  nodeId?: string;
  itemId?: string;
  questId?: string;
  stageId?: string;
  stateId?: string;
}

export interface TownReachabilityAudit {
  solvable: boolean;
  reachableRoomIds: string[];
  obtainableFlags: string[];
  discoverableCount: number;
  findings: TownAuditFinding[];
  obtainableItems: Record<string, number | 'inf'>;
  reachablePropStates: Record<string, string[]>;
  reachableDialogueNodes: Record<string, string[]>;
  completableQuests: string[];
}

export type AuditTownProjectInput = Pick<WalkWorldProject, 'startingRoomId' | 'rooms' | 'exits'> &
  Partial<Pick<WalkWorldProject, 'rpg' | 'schemaVersion'>>;

/** Single source of truth for whether an ExitEdge is currently locked given collected discovery flags. */
export function isExitLocked(
  exit: Pick<ExitEdge, 'requiresFlag'>,
  flags: ReadonlySet<string>,
): boolean {
  const req = exit.requiresFlag?.trim();
  return Boolean(req && !flags.has(req));
}

/** Single source of truth for whether a RoomInteractable is currently locked given collected discovery flags. */
export function isInteractableLocked(
  interactable: Pick<RoomInteractable, 'requiresFlag'>,
  flags: ReadonlySet<string>,
): boolean {
  const req = interactable.requiresFlag?.trim();
  return Boolean(req && !flags.has(req));
}

/** Whether an interactable contributes to the standalone Player discovery counter (has lore text or sets a flag). */
export function isDiscoverableInteractable(
  interactable: Pick<RoomInteractable, 'inspectText' | 'setsFlag'>,
): boolean {
  return Boolean(interactable.inspectText?.trim() || interactable.setsFlag?.trim());
}

/** Counts total discoverable interactables across the project (independent of flag count). */
export function countDiscoverableInteractables(
  project: Pick<WalkWorldProject, 'rooms'>,
): number {
  let count = 0;
  for (const room of project.rooms) {
    for (const ia of room.interactables) {
      if (isDiscoverableInteractable(ia)) {
        count++;
      }
    }
  }
  return count;
}

// --- Internal helpers for the 5-Pass Polynomial Auditor ---

type ItemSupplyValue = number | 'inf';

const PLAYER_CAPSULE_RADIUS_METERS = 0.22;
const MAX_XOR_ABLATION_BRANCHES = 128;

function addSupplyValue(current: ItemSupplyValue | undefined, delta: ItemSupplyValue): ItemSupplyValue {
  if (current === 'inf' || delta === 'inf') return 'inf';
  return (current ?? 0) + delta;
}

function hasSufficientSupply(
  supply: ReadonlyMap<string, ItemSupplyValue>,
  itemId: string,
  needed: number,
): boolean {
  if (needed <= 0) return true;
  const have = supply.get(itemId);
  if (have === 'inf') return true;
  return (have ?? 0) >= needed;
}

function countItemList(items: readonly string[] | undefined): Map<string, number> {
  const counts = new Map<string, number>();
  if (!items) return counts;
  for (const raw of items) {
    const id = raw.trim();
    if (!id) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

function extractStringParam(
  params: Record<string, string | number | boolean> | undefined,
  keys: readonly string[],
): string | undefined {
  if (!params) return undefined;
  for (const k of keys) {
    const v = params[k];
    if (typeof v === 'string' && v.trim().length > 0) return v.trim();
  }
  return undefined;
}

function extractPositiveCount(
  params: Record<string, string | number | boolean> | undefined,
): number {
  const raw = params?.minCount ?? params?.count ?? params?.amount ?? params?.quantity;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.max(1, Math.floor(raw));
  }
  return 1;
}

type AttitudeAxisKey = 'trust' | 'fear' | 'admiration' | 'familiarity';

interface ExtractedAttitudeGate {
  axis: AttitudeAxisKey;
  op: 'min' | 'max';
  threshold: number;
  entityId?: string;
}

interface ExtractedConditionReq {
  flags: string[];
  negatedFlags: string[];
  items: Map<string, number>;
  attitudeGates: ExtractedAttitudeGate[];
}

const ATTITUDE_TOLERANCE = 1e-4;
const VALID_AUDIT_EQUIP_SLOTS = new Set<string>(EQUIPMENT_SLOT_ORDER);

function isEquippableItemDef(item: RpgItemDefinition): boolean {
  if (item.equipment) return true;
  return Boolean(item.slot && VALID_AUDIT_EQUIP_SLOTS.has(item.slot.trim().toLowerCase()));
}

function getItemEquipSpec(item: RpgItemDefinition): {
  slot: EquipmentSlotKey;
  statModifiers: Partial<Record<'might' | 'agility' | 'will', number>>;
  resourceModifiers: Partial<Record<'maxHp' | 'maxStamina', number>>;
  requiredTags: string[];
} | null {
  if (item.equipment) {
    return {
      slot: item.equipment.slot,
      statModifiers: item.equipment.statModifiers ?? {},
      resourceModifiers: item.equipment.resourceModifiers ?? {},
      requiredTags: item.equipment.requiredTags ?? [],
    };
  }
  if (item.slot && VALID_AUDIT_EQUIP_SLOTS.has(item.slot.trim().toLowerCase())) {
    const statModifiers: Partial<Record<'might' | 'agility' | 'will', number>> = {};
    if (item.statModifiers) {
      if (typeof item.statModifiers.might === 'number') statModifiers.might = item.statModifiers.might;
      else if (typeof item.statModifiers.vigor === 'number') statModifiers.might = item.statModifiers.vigor;
      if (typeof item.statModifiers.agility === 'number') statModifiers.agility = item.statModifiers.agility;
      else if (typeof item.statModifiers.instinct === 'number') statModifiers.agility = item.statModifiers.instinct;
      if (typeof item.statModifiers.will === 'number') statModifiers.will = item.statModifiers.will;
    }
    const resourceModifiers: Partial<Record<'maxHp' | 'maxStamina', number>> = {};
    if (item.resourceModifiers) {
      if (typeof item.resourceModifiers.maxHp === 'number') resourceModifiers.maxHp = item.resourceModifiers.maxHp;
      if (typeof item.resourceModifiers.maxStamina === 'number') {
        resourceModifiers.maxStamina = item.resourceModifiers.maxStamina;
      }
    }
    return {
      slot: item.slot.trim().toLowerCase() as EquipmentSlotKey,
      statModifiers,
      resourceModifiers,
      requiredTags: item.requiredTags ?? [],
    };
  }
  return null;
}

function clampAttitudeAxis(axis: AttitudeAxisKey, val: number): number {
  const min = axis === 'fear' || axis === 'familiarity' ? 0 : -1;
  return Math.max(min, Math.min(1, val));
}

function extractConditionRequirements(
  condition: RpgConditionSpec | undefined,
  defaultEntityId?: string,
): ExtractedConditionReq {
  const flags: string[] = [];
  const negatedFlags: string[] = [];
  const items = new Map<string, number>();
  const attitudeGates: ExtractedAttitudeGate[] = [];
  if (!condition) return { flags, negatedFlags, items, attitudeGates };

  const t = condition.type.trim().toLowerCase();
  const p = condition.params;
  if (
    t === 'has-flag' ||
    t === 'flag-set' ||
    t === 'has-global' ||
    t === 'global-equals' ||
    t === 'zone-flag' ||
    t === 'zone-state'
  ) {
    const flag = extractStringParam(p, ['id', 'flag', 'key', 'flagId']);
    if (flag) {
      if (p?.value === false) {
        negatedFlags.push(flag);
      } else {
        flags.push(flag);
      }
    }
  } else if (t === 'not-flag' || t === 'missing-flag') {
    const flag = extractStringParam(p, ['id', 'flag', 'key', 'flagId']);
    if (flag) negatedFlags.push(flag);
  } else if (t === 'entity-defeated' || t === 'hostile-defeated') {
    const entityId = extractStringParam(p, ['entityId', 'id', 'targetId']);
    if (entityId) flags.push(`defeated:${entityId}`);
  } else if (t === 'has-item' || t === 'inventory-has' || t === 'requires-item') {
    const itemId = extractStringParam(p, ['itemId', 'item', 'id']);
    if (itemId) {
      const count = extractPositiveCount(p);
      items.set(itemId, Math.max(items.get(itemId) ?? 0, count));
    }
  } else if (
    t === 'min-trust' ||
    t === 'max-trust' ||
    t === 'min-fear' ||
    t === 'max-fear' ||
    t === 'min-admiration' ||
    t === 'max-admiration' ||
    t === 'min-familiarity' ||
    t === 'max-familiarity'
  ) {
    const rawVal = p?.value ?? p?.threshold ?? p?.min ?? p?.max;
    const threshold = typeof rawVal === 'number' && Number.isFinite(rawVal) ? rawVal : 0;
    const entityId =
      extractStringParam(p, ['entityId', 'npcId', 'speakerId', 'targetId']) ?? defaultEntityId;
    attitudeGates.push({
      axis: t.slice(4) as AttitudeAxisKey,
      op: t.startsWith('min-') ? 'min' : 'max',
      threshold,
      entityId,
    });
  }
  return { flags, negatedFlags, items, attitudeGates };
}

interface ExtractedAttitudeDelta {
  entityId?: string;
  deltas: Partial<Record<AttitudeAxisKey, number>>;
}

interface ExtractedBarterSwap {
  takeItemId: string;
  takeCount: number;
  giveItemId: string;
  giveCount: number;
}

interface ExtractedEffectDelta {
  setsFlags: string[];
  clearsFlags: string[];
  grantsItems: Array<{ itemId: string; amount: ItemSupplyValue }>;
  consumesItems: Map<string, number>;
  barterSwaps: ExtractedBarterSwap[];
  attitudeDeltas: ExtractedAttitudeDelta[];
  pacifiesHostiles: string[];
}

function extractEffectsDelta(
  effects: readonly RpgEffectDefinition[] | undefined,
  defaultEntityId?: string,
): ExtractedEffectDelta {
  const setsFlags: string[] = [];
  const clearsFlags: string[] = [];
  const grantsItems: Array<{ itemId: string; amount: ItemSupplyValue }> = [];
  const consumesItems = new Map<string, number>();
  const barterSwaps: ExtractedBarterSwap[] = [];
  const attitudeDeltas: ExtractedAttitudeDelta[] = [];
  const pacifiesHostiles: string[] = [];
  if (!effects) {
    return {
      setsFlags,
      clearsFlags,
      grantsItems,
      consumesItems,
      barterSwaps,
      attitudeDeltas,
      pacifiesHostiles,
    };
  }

  for (const ef of effects) {
    const t = ef.type.trim().toLowerCase();
    const p = ef.params;
    if (
      t === 'set-flag' ||
      t === 'set-global' ||
      t === 'zone-flag' ||
      t === 'set-zone-state' ||
      t === 'grant-flag'
    ) {
      const flag = extractStringParam(p, ['key', 'flag', 'flagId', 'id']);
      if (flag) {
        if (p?.value === false) {
          clearsFlags.push(flag);
        } else {
          setsFlags.push(flag);
        }
      }
    } else if (t === 'clear-flag' || t === 'unset-flag' || t === 'remove-flag') {
      const flag = extractStringParam(p, ['key', 'flag', 'flagId', 'id']);
      if (flag) clearsFlags.push(flag);
    } else if (t === 'barter-swap') {
      const takeItemId = extractStringParam(p, ['takeItemId', 'costItemId', 'fromItemId', 'take']);
      const giveItemId = extractStringParam(p, ['giveItemId', 'rewardItemId', 'toItemId', 'give']);
      const rawTake = p?.takeCount ?? p?.costCount ?? p?.costQty ?? p?.count;
      const takeCount =
        typeof rawTake === 'number' && Number.isFinite(rawTake) && rawTake > 0
          ? Math.max(1, Math.floor(rawTake))
          : 1;
      const rawGive = p?.giveCount ?? p?.rewardCount ?? p?.giveQty;
      const giveCount =
        typeof rawGive === 'number' && Number.isFinite(rawGive) && rawGive > 0
          ? Math.max(1, Math.floor(rawGive))
          : 1;
      if (takeItemId) {
        consumesItems.set(takeItemId, (consumesItems.get(takeItemId) ?? 0) + takeCount);
      }
      if (takeItemId && giveItemId) {
        barterSwaps.push({ takeItemId, takeCount, giveItemId, giveCount });
      }
    } else if (t === 'give-item' || t === 'grant-item' || t === 'add-item' || t === 'item') {
      const itemId = extractStringParam(p, ['itemId', 'item', 'id']);
      if (itemId) {
        const amount: ItemSupplyValue = p?.infinite === true ? 'inf' : extractPositiveCount(p);
        grantsItems.push({ itemId, amount });
      }
    } else if (t === 'remove-item' || t === 'consume-item' || t === 'take-item') {
      const itemId = extractStringParam(p, ['itemId', 'item', 'id']);
      if (itemId) {
        const count = extractPositiveCount(p);
        consumesItems.set(itemId, (consumesItems.get(itemId) ?? 0) + count);
      }
    } else if (t === 'adjust-attitude') {
      const entityId =
        extractStringParam(p, ['entityId', 'npcId', 'speakerId', 'targetId']) ?? defaultEntityId;
      const deltas: Partial<Record<AttitudeAxisKey, number>> = {};
      for (const axis of ['trust', 'fear', 'admiration', 'familiarity'] as const) {
        const v = p?.[axis];
        if (typeof v === 'number' && Number.isFinite(v) && v !== 0) {
          deltas[axis] = v;
        }
      }
      if (Object.keys(deltas).length > 0) {
        attitudeDeltas.push({ entityId, deltas });
      }
    } else if (t === 'pacify-hostile') {
      const targetId =
        extractStringParam(p, ['entityId', 'npcId', 'targetId']) ?? defaultEntityId;
      if (targetId) {
        pacifiesHostiles.push(targetId);
        setsFlags.push(`defeated:${targetId}`);
        setsFlags.push(`pacified:${targetId}`);
      }
    }
  }
  return {
    setsFlags,
    clearsFlags,
    grantsItems,
    consumesItems,
    barterSwaps,
    attitudeDeltas,
    pacifiesHostiles,
  };
}

interface AttitudeReachBounds {
  max: Record<AttitudeAxisKey, number>;
  min: Record<AttitudeAxisKey, number>;
}

interface FixpointOptions {
  pessimisticSkillChecks: boolean;
  disabledChoiceKeys?: ReadonlySet<string>;
  combatWinsDisabled?: boolean;
  impossibleHostileIds?: ReadonlySet<string>;
  /** Extra Horn flag clauses (CNF: every clause satisfied when any flag in the clause is obtainable) injected by conditional hostile / dynamic prop WalkGrid chokepoints. */
  exitExtraRequiredFlagClauses?: ReadonlyMap<string, readonly (readonly string[])[]>;
  hotspotExtraRequiredFlagClauses?: ReadonlyMap<string, readonly (readonly string[])[]>;
  occupantExtraRequiredFlagClauses?: ReadonlyMap<string, readonly (readonly string[])[]>;
  /** Optional disabled consumption site keys for mandatory-gate ablation. */
  disabledConsumptionSites?: ReadonlySet<string>;
  /** Optional disabled non-dialogue flag producer keys for Pass 3 ablation. */
  disabledNonDialogueProducers?: ReadonlySet<string>;
  /** Optional hostile entity IDs treated as already slain (cannot initiate dialogue unless pacified). */
  slainHostileIds?: ReadonlySet<string>;
  /** Optional room IDs excluded from entering `reachableRooms` (used for one-way return-trip ablation). */
  blockedRoomIds?: ReadonlySet<string>;
  /** Optional flags assumed cleared/unavailable during flag-clearing soft-lock ablation. */
  blockedFlags?: ReadonlySet<string>;
  /** Optional flags assumed already set during Pass 3 flag-mediated mutex ablation (disables `not-flag` gates). */
  forbiddenNegatedFlags?: ReadonlySet<string>;
  /** Choice key (`dialogueId:nodeId:choiceId`) exempt from `forbiddenNegatedFlags` so self-guarding one-time choices still execute. */
  exemptNegatedChoiceKey?: string;
}

function areFlagClausesSatisfied(
  clauses: readonly (readonly string[])[] | undefined,
  obtainableFlags: ReadonlySet<string>,
  internalFlags?: ReadonlySet<string>,
): boolean {
  if (!clauses || clauses.length === 0) return true;
  for (const clause of clauses) {
    if (clause.length === 0) return false;
    if (!clause.some((fl) => obtainableFlags.has(fl) || Boolean(internalFlags?.has(fl)))) return false;
  }
  return true;
}

interface FixpointState {
  reachableRooms: Set<string>;
  obtainableFlags: Set<string>;
  clearedFlags: Set<string>;
  internalPropClearFlags: Set<string>;
  itemSupply: Map<string, ItemSupplyValue>;
  reachablePropStates: Map<string, Set<string>>;
  reachableDialogueNodes: Map<string, Set<string>>;
  reachableQuestStages: Map<string, Set<string>>;
  completableQuests: Set<string>;
  reachableConsumptionSites: Map<string, Map<string, number>>; // itemId -> Map<siteKey, count>
  reachableRequirementSites: Map<string, Map<string, number>>; // itemId -> Map<siteKey, count>
  attitudeBounds: Map<string, AttitudeReachBounds>; // npcEntityId -> min/max reachable per axis
}

function runReachabilityFixpoint(
  project: AuditTownProjectInput,
  roomById: ReadonlyMap<string, RoomNode>,
  dialogueById: ReadonlyMap<string, RpgDialogueDefinition>,
  options: FixpointOptions,
): FixpointState {
  const reachableRooms = new Set<string>();
  const obtainableFlags = new Set<string>();
  const clearedFlags = new Set<string>();
  const internalPropClearFlags = new Set<string>();
  const baseItemSupply = new Map<string, ItemSupplyValue>();
  const itemSupply = new Map<string, ItemSupplyValue>();
  const firedItemSources = new Map<string, ItemSupplyValue>();
  const startingUniqueItems = new Set<string>();
  let pendingUniqueConsumerPass = false;
  interface ActiveBarterOffer {
    key: string;
    takeItemId: string;
    takeCount: number;
    giveItemId: string;
    giveCount: number;
    maxStock: number;
  }
  const activeBarters = new Map<string, ActiveBarterOffer>();
  const reachablePropStates = new Map<string, Set<string>>();
  const reachableDialogueNodes = new Map<string, Set<string>>();
  const reachableQuestStages = new Map<string, Set<string>>();
  const completableQuests = new Set<string>();
  const reachableConsumptionSites = new Map<string, Map<string, number>>();
  const reachableRequirementSites = new Map<string, Map<string, number>>();
  const attitudeBounds = new Map<string, AttitudeReachBounds>();
  const firedAttitudeSources = new Set<string>();

  const itemDefById = new Map<string, RpgItemDefinition>(
    (project.rpg?.items ?? []).map((it) => [it.id, it]),
  );
  const startingFlagSet = new Set<string>();
  for (const fl of project.rpg?.startingFlags ?? []) {
    const trimmed = fl.trim();
    if (trimmed) startingFlagSet.add(trimmed);
  }

  // Track dialogues exclusively owned by hostile occupant(s) so slain hostiles cannot converse
  const dialogueHostileOwners = new Map<string, Set<string>>();
  const dialogueHasNonHostileOwner = new Set<string>();
  for (const room of project.rooms) {
    const occAnchors = room.neural.bakedSplat?.occupantAnchors;
    for (const occ of room.occupants) {
      const dId = occ.dialogueId?.trim() || occAnchors?.[occ.id]?.dialogueId?.trim();
      if (!dId) continue;
      if (occ.role === 'hostile') {
        let set = dialogueHostileOwners.get(dId);
        if (!set) {
          set = new Set<string>();
          dialogueHostileOwners.set(dId, set);
        }
        set.add(occ.engineEntityId ?? occ.id);
        set.add(occ.id);
      } else {
        dialogueHasNonHostileOwner.add(dId);
      }
    }
    const hsAnchors = room.neural.bakedSplat?.hotspotAnchors;
    for (const ia of room.interactables) {
      const dId = hsAnchors?.[ia.id]?.rpgTrigger?.dialogueId?.trim();
      if (dId) dialogueHasNonHostileOwner.add(dId);
    }
  }

  const addFlag = (fl: string): boolean => {
    const clean = fl.trim();
    if (!clean || options.blockedFlags?.has(clean) || obtainableFlags.has(clean)) return false;
    obtainableFlags.add(clean);
    return true;
  };

  const markFlagCleared = (fl: string): boolean => {
    const clean = fl.trim();
    if (!clean || clearedFlags.has(clean)) return false;
    clearedFlags.add(clean);
    return true;
  };

  const getAttitudeBounds = (npcId: string): AttitudeReachBounds => {
    let b = attitudeBounds.get(npcId);
    if (!b) {
      b = {
        max: { trust: 0, fear: 0, admiration: 0, familiarity: 0 },
        min: { trust: 0, fear: 0, admiration: 0, familiarity: 0 },
      };
      attitudeBounds.set(npcId, b);
    }
    return b;
  };

  const applyAttitudeDeltaOnce = (
    sourceKey: string,
    npcId: string,
    deltas: Partial<Record<AttitudeAxisKey, number>>,
  ): boolean => {
    const cleanNpc = npcId.trim();
    if (!cleanNpc) return false;
    const key = `${sourceKey}::${cleanNpc}`;
    if (firedAttitudeSources.has(key)) return false;
    firedAttitudeSources.add(key);
    const b = getAttitudeBounds(cleanNpc);
    let moved = false;
    for (const axis of ['trust', 'fear', 'admiration', 'familiarity'] as const) {
      const d = deltas[axis];
      if (typeof d !== 'number' || !Number.isFinite(d) || d === 0) continue;
      if (d > 0) {
        const nextMax = clampAttitudeAxis(axis, b.max[axis] + d);
        if (nextMax > b.max[axis] + 1e-9) {
          b.max[axis] = nextMax;
          moved = true;
        }
      } else {
        const nextMin = clampAttitudeAxis(axis, b.min[axis] + d);
        if (nextMin < b.min[axis] - 1e-9) {
          b.min[axis] = nextMin;
          moved = true;
        }
      }
    }
    return moved;
  };

  const occupantByEntityId = new Map<string, { roomId: string; occ: RoomOccupant }>();
  const followerEntityIds: string[] = [];
  for (const room of project.rooms) {
    for (const occ of room.occupants) {
      const eid = occ.engineEntityId ?? occ.id;
      occupantByEntityId.set(eid, { roomId: room.id, occ });
      const aiProfile = occ.aiProfile ?? (occ.role === 'companion' ? 'follower' : occ.role === 'hostile' ? 'territorial' : 'passive');
      if (aiProfile === 'follower') {
        followerEntityIds.push(eid);
      }
    }
  }

  const collectWitnessIds = (roomId: string, excludeIds: ReadonlySet<string>): string[] => {
    const out = new Set<string>();
    const room = roomById.get(roomId);
    if (room) {
      for (const occ of room.occupants) {
        const eid = occ.engineEntityId ?? occ.id;
        if (!excludeIds.has(eid)) out.add(eid);
      }
    }
    for (const fid of followerEntityIds) {
      if (!excludeIds.has(fid)) out.add(fid);
    }
    return [...out].sort();
  };

  const recomputeItemSupply = (): boolean => {
    const next = new Map<string, ItemSupplyValue>(baseItemSupply);
    if (activeBarters.size > 0) {
      const offers = [...activeBarters.values()].sort((a, b) => cmpUtf16(a.key, b.key));

      // Phase A: Detect reachable strictly-profitable cycles of repeatable (maxStock = Infinity)
      // barter offers via Bellman-Ford on -ln(giveCount / takeCount) so arbitrage terminates in O(1)
      // while reversible / lossy cycles (product <= 1) never inflate supply or hang.
      const infOffers = offers.filter((o) => o.maxStock === Number.POSITIVE_INFINITY);
      if (infOffers.length > 0) {
        const infByTake = new Map<string, ActiveBarterOffer[]>();
        const allItems = new Set<string>(baseItemSupply.keys());
        for (const o of infOffers) {
          allItems.add(o.takeItemId);
          allItems.add(o.giveItemId);
          let list = infByTake.get(o.takeItemId);
          if (!list) {
            list = [];
            infByTake.set(o.takeItemId, list);
          }
          list.push(o);
        }
        const reachableSeed = new Map<string, ItemSupplyValue>(baseItemSupply);
        const seedQueue = [...allItems].sort(cmpUtf16);
        const seedVisits = new Map<string, number>();
        while (seedQueue.length > 0) {
          const u = seedQueue.shift()!;
          const supU = reachableSeed.get(u);
          if (!supU || (typeof supU === 'number' && supU <= 0)) continue;
          const visits = (seedVisits.get(u) ?? 0) + 1;
          if (visits > allItems.size) continue;
          seedVisits.set(u, visits);
          for (const o of infByTake.get(u) ?? []) {
            if (supU !== 'inf' && supU < o.takeCount) continue;
            const isGiveUnique = itemDefById.get(o.giveItemId)?.unique === true;
            const produced: ItemSupplyValue = isGiveUnique
              ? 1
              : supU === 'inf'
                ? 'inf'
                : Math.floor(supU / o.takeCount) * o.giveCount;
            const curV = reachableSeed.get(o.giveItemId);
            if (
              curV === undefined ||
              (produced === 'inf' && curV !== 'inf') ||
              (typeof produced === 'number' && typeof curV === 'number' && produced > curV)
            ) {
              reachableSeed.set(o.giveItemId, produced);
              seedQueue.push(o.giveItemId);
            }
          }
        }
        const nodes = [...allItems].sort(cmpUtf16);
        const activeInf = infOffers.filter((o) => {
          const s = reachableSeed.get(o.takeItemId);
          return s === 'inf' || (typeof s === 'number' && s >= o.takeCount);
        });
        if (activeInf.length > 0) {
          const dist = new Map<string, number>();
          for (const n of nodes) dist.set(n, 0);
          for (let i = 0; i < nodes.length - 1; i++) {
            let relaxed = false;
            for (const o of activeInf) {
              const w = -Math.log(o.giveCount / o.takeCount);
              const du = dist.get(o.takeItemId)!;
              const dv = dist.get(o.giveItemId)!;
              if (du + w < dv - 1e-9) {
                dist.set(o.giveItemId, du + w);
                relaxed = true;
              }
            }
            if (!relaxed) break;
          }
          const arbNodes = new Set<string>();
          for (const o of activeInf) {
            const w = -Math.log(o.giveCount / o.takeCount);
            if (dist.get(o.takeItemId)! + w < dist.get(o.giveItemId)! - 1e-9) {
              arbNodes.add(o.takeItemId);
              arbNodes.add(o.giveItemId);
            }
          }
          const arbQueue = [...arbNodes].sort(cmpUtf16);
          while (arbQueue.length > 0) {
            const u = arbQueue.shift()!;
            if (itemDefById.get(u)?.unique !== true) {
              next.set(u, 'inf');
            }
            for (const o of infByTake.get(u) ?? []) {
              if (!arbNodes.has(o.giveItemId) && itemDefById.get(o.giveItemId)?.unique !== true) {
                arbNodes.add(o.giveItemId);
                arbQueue.push(o.giveItemId);
              }
            }
          }
        }
      }

      // Phase B: Cycle-free bounded simple-path supply derivation so finite/lossy/reversible swaps
      // never feed an item's own output back into its input supply.
      const offersByGive = new Map<string, ActiveBarterOffer[]>();
      const allGiveItems = new Set<string>();
      for (const o of offers) {
        allGiveItems.add(o.giveItemId);
        let list = offersByGive.get(o.giveItemId);
        if (!list) {
          list = [];
          offersByGive.set(o.giveItemId, list);
        }
        list.push(o);
      }

      let dfsBudget = 512;
      const computeMaxItemSupply = (target: string, onPath: Set<string>): ItemSupplyValue => {
        if (itemDefById.get(target)?.unique === true) {
          if (baseItemSupply.has(target) || next.get(target) === 1) return 1;
          if (dfsBudget <= 0) return 0;
          dfsBudget -= 1;
          const incoming = offersByGive.get(target);
          if (!incoming || incoming.length === 0) return 0;
          onPath.add(target);
          try {
            for (const o of incoming) {
              if (onPath.has(o.takeItemId)) continue;
              const takeSup = computeMaxItemSupply(o.takeItemId, onPath);
              if (takeSup === 'inf' || takeSup >= o.takeCount) return 1;
            }
          } finally {
            onPath.delete(target);
          }
          return 0;
        }
        if (next.get(target) === 'inf') return 'inf';
        if (dfsBudget <= 0) return baseItemSupply.get(target) ?? 0;
        dfsBudget -= 1;

        const base = baseItemSupply.get(target) ?? 0;
        if (base === 'inf') return 'inf';
        let total = base;
        const incoming = offersByGive.get(target);
        if (!incoming || incoming.length === 0) return total;

        onPath.add(target);
        try {
          for (const o of incoming) {
            if (onPath.has(o.takeItemId)) continue;
            const takeSup = computeMaxItemSupply(o.takeItemId, onPath);
            if (takeSup === 'inf') {
              if (o.maxStock === Number.POSITIVE_INFINITY) {
                return 'inf';
              }
              total += o.maxStock * o.giveCount;
            } else if (takeSup >= o.takeCount) {
              const trades = Math.min(o.maxStock, Math.floor(takeSup / o.takeCount));
              total += trades * o.giveCount;
            }
          }
        } finally {
          onPath.delete(target);
        }
        return total;
      };

      for (const giveId of [...allGiveItems].sort(cmpUtf16)) {
        if (next.get(giveId) === 'inf') continue;
        dfsBudget = 512;
        const derived = computeMaxItemSupply(giveId, new Set());
        if (derived === 'inf' || derived > 0) {
          next.set(giveId, derived);
        }
      }
    }

    let updated = false;
    for (const [k, v] of next) {
      const prev = itemSupply.get(k);
      if (prev === v || prev === 'inf') continue;
      if (v === 'inf' || prev === undefined || v > prev) {
        itemSupply.set(k, v);
        updated = true;
      }
    }
    return updated;
  };

  const grantItemOnce = (sourceKey: string, itemId: string, amount: ItemSupplyValue): boolean => {
    const k = `${sourceKey}::${itemId}`;
    const isUnique = itemDefById.get(itemId)?.unique === true;
    const effectiveAmount: ItemSupplyValue = isUnique ? 1 : amount;
    const prevGranted = firedItemSources.get(k);
    if (prevGranted !== undefined) {
      if (prevGranted === 'inf') return false;
      if (effectiveAmount !== 'inf' && effectiveAmount <= prevGranted) return false;
    }
    firedItemSources.set(k, effectiveAmount);
    const prevTotal = baseItemSupply.get(itemId);
    let nextTotal: ItemSupplyValue;
    if (isUnique) {
      nextTotal = 1;
    } else if (effectiveAmount === 'inf' || prevTotal === 'inf') {
      nextTotal = 'inf';
    } else {
      const prevSrc = typeof prevGranted === 'number' ? prevGranted : 0;
      nextTotal = (prevTotal ?? 0) + (effectiveAmount - prevSrc);
    }
    if (nextTotal === prevTotal) return false;
    baseItemSupply.set(itemId, nextTotal);
    recomputeItemSupply();
    return true;
  };

  const recordConsumptionSite = (siteKey: string, itemId: string, count: number): void => {
    if (count <= 0) return;
    let sites = reachableConsumptionSites.get(itemId);
    if (!sites) {
      sites = new Map<string, number>();
      reachableConsumptionSites.set(itemId, sites);
    }
    const prev = sites.get(siteKey);
    sites.set(siteKey, Math.max(prev ?? 0, count));
    if (prev === undefined && startingUniqueItems.has(itemId)) {
      pendingUniqueConsumerPass = true;
    }
  };

  const recordRequirementSite = (siteKey: string, itemId: string, count: number): void => {
    if (count <= 0) return;
    let sites = reachableRequirementSites.get(itemId);
    if (!sites) {
      sites = new Map<string, number>();
      reachableRequirementSites.set(itemId, sites);
    }
    sites.set(siteKey, Math.max(sites.get(siteKey) ?? 0, count));
  };

  const addPropState = (propKey: string, stateId: string): boolean => {
    let set = reachablePropStates.get(propKey);
    if (!set) {
      set = new Set<string>();
      reachablePropStates.set(propKey, set);
    }
    if (set.has(stateId)) return false;
    set.add(stateId);
    return true;
  };

  const activateDialogueNode = (dialogueId: string, nodeId: string): boolean => {
    const dlg = dialogueById.get(dialogueId);
    if (!dlg || !dlg.nodes[nodeId]) return false;
    let set = reachableDialogueNodes.get(dialogueId);
    if (!set) {
      set = new Set<string>();
      reachableDialogueNodes.set(dialogueId, set);
    }
    if (set.has(nodeId)) return false;
    set.add(nodeId);
    return true;
  };

  const addQuestStage = (questId: string, stageId: string): boolean => {
    let set = reachableQuestStages.get(questId);
    if (!set) {
      set = new Set<string>();
      reachableQuestStages.set(questId, set);
    }
    if (set.has(stageId)) return false;
    set.add(stageId);
    return true;
  };

  // Seed starting room, starting flags, starting inventory, and explicit item initialSupply
  if (roomById.has(project.startingRoomId) && !options.blockedRoomIds?.has(project.startingRoomId)) {
    reachableRooms.add(project.startingRoomId);
  }
  for (const fl of startingFlagSet) {
    addFlag(fl);
  }
  const startingInv = project.rpg?.startingInventory ?? [];
  for (let i = 0; i < startingInv.length; i++) {
    const id = startingInv[i]!.trim();
    if (id) {
      if (itemDefById.get(id)?.unique === true) startingUniqueItems.add(id);
      grantItemOnce(`starting-inv:${i}`, id, 1);
    }
  }
  for (const itemDef of project.rpg?.items ?? []) {
    if (itemDef.initialSupply !== undefined && (itemDef.initialSupply === 'inf' || itemDef.initialSupply > 0)) {
      grantItemOnce(`item-def:${itemDef.id}`, itemDef.id, itemDef.initialSupply);
    }
  }

  const quests: readonly RpgQuestDefinition[] = project.rpg?.quests ?? [];

  const checkConditionSatisfied = (
    cond: RpgConditionSpec | undefined,
    defaultEntityId?: string,
    choiceKey?: string,
    exclusiveHostileOwners?: ReadonlySet<string>,
  ): boolean => {
    const req = extractConditionRequirements(cond, defaultEntityId);
    for (const fl of req.flags) {
      if (!obtainableFlags.has(fl)) return false;
      // A hostile's own dialogue cannot require that hostile to already be slain (unless pacified)
      if (exclusiveHostileOwners && exclusiveHostileOwners.size > 0) {
        if (fl.startsWith('slain:')) {
          const id = fl.slice('slain:'.length);
          if (exclusiveHostileOwners.has(id) && !obtainableFlags.has(`pacified:${id}`)) {
            return false;
          }
        } else if (fl.startsWith('defeated:')) {
          const id = fl.slice('defeated:'.length);
          if (exclusiveHostileOwners.has(id) && !obtainableFlags.has(`pacified:${id}`)) {
            return false;
          }
        }
      }
    }
    for (const nfl of req.negatedFlags) {
      // Starting flags are immediately true at runtime and block `not-flag` until cleared
      if (startingFlagSet.has(nfl) && !clearedFlags.has(nfl)) {
        return false;
      }
      if (
        options.forbiddenNegatedFlags &&
        options.forbiddenNegatedFlags.size > 0 &&
        choiceKey !== options.exemptNegatedChoiceKey &&
        options.forbiddenNegatedFlags.has(nfl) &&
        !clearedFlags.has(nfl)
      ) {
        return false;
      }
    }
    for (const [itemId, count] of req.items) {
      if (itemDefById.get(itemId)?.unique === true && count > 1) return false;
      if (!hasSufficientSupply(itemSupply, itemId, count)) return false;
    }
    for (const gate of req.attitudeGates) {
      if (!gate.entityId) return false;
      const b = getAttitudeBounds(gate.entityId);
      if (gate.op === 'min') {
        if (b.max[gate.axis] + ATTITUDE_TOLERANCE < gate.threshold) return false;
      } else {
        if (b.min[gate.axis] - ATTITUDE_TOLERANCE > gate.threshold) return false;
      }
    }
    return true;
  };

  const checkItemMapSatisfied = (req: ReadonlyMap<string, number>): boolean => {
    for (const [itemId, count] of req) {
      if (itemDefById.get(itemId)?.unique === true && count > 1) return false;
      if (!hasSufficientSupply(itemSupply, itemId, count)) return false;
    }
    return true;
  };

  const combineItemReqs = (
    a: ReadonlyMap<string, number>,
    b: ReadonlyMap<string, number>,
  ): Map<string, number> => {
    const out = new Map<string, number>(a);
    for (const [itemId, count] of b) {
      out.set(itemId, Math.max(out.get(itemId) ?? 0, count));
    }
    return out;
  };

  let changed = true;
  while (changed) {
    changed = false;

    // A. Reachable rooms: occupants' dialogues, interactables, rpgTriggers, and prop state machines
    for (const roomId of reachableRooms) {
      const room = roomById.get(roomId);
      if (!room) continue;

      const occupantAnchors = room.neural.bakedSplat?.occupantAnchors;
      for (const occ of room.occupants) {
        const entityId = occ.engineEntityId ?? occ.id;
        const occClauses = options.occupantExtraRequiredFlagClauses?.get(`${room.id}:${occ.id}`);
        if (!areFlagClausesSatisfied(occClauses, obtainableFlags, internalPropClearFlags)) {
          continue;
        }
        const dlgId = occ.dialogueId?.trim() || occupantAnchors?.[occ.id]?.dialogueId?.trim();
        const hostileSlainAndNotPacified =
          occ.role === 'hostile' &&
          Boolean(options.slainHostileIds?.has(entityId) || options.slainHostileIds?.has(occ.id)) &&
          !obtainableFlags.has(`pacified:${entityId}`) &&
          !obtainableFlags.has(`pacified:${occ.id}`);
        if (dlgId && !hostileSlainAndNotPacified) {
          const dlg = dialogueById.get(dlgId);
          if (dlg && activateDialogueNode(dlgId, dlg.entryNodeId)) {
            changed = true;
          }
        }
        // Reachable hostile combat win (disabled during combatWinsDisabled ablation or if mathematically impossible)
        if (
          occ.role === 'hostile' &&
          !options.combatWinsDisabled &&
          !options.disabledNonDialogueProducers?.has(`hostile:${room.id}:${entityId}`) &&
          !options.impossibleHostileIds?.has(entityId)
        ) {
          if (addFlag(`defeated:${entityId}`)) changed = true;
          if (addFlag(`slain:${entityId}`)) changed = true;
          if (occ.id !== entityId) {
            if (addFlag(`defeated:${occ.id}`)) changed = true;
            if (addFlag(`slain:${occ.id}`)) changed = true;
          }
          if (occ.defeatSetsFlag?.trim() && addFlag(occ.defeatSetsFlag.trim())) {
            changed = true;
          }
          for (let li = 0; li < (occ.lootItemIds?.length ?? 0); li++) {
            const lootId = occ.lootItemIds![li]!.trim();
            if (lootId && grantItemOnce(`loot:${room.id}:${entityId}:${li}`, lootId, 1)) {
              changed = true;
            }
          }
          // Witness-aware campaign-memory kill/death/combat fallout on co-located witnesses & followers
          const witnesses = collectWitnessIds(room.id, new Set([entityId]));
          for (const wId of witnesses) {
            if (
              applyAttitudeDeltaOnce(`combat-kill:${room.id}:${entityId}`, wId, {
                trust: -0.2,
                fear: 0.5,
                admiration: -0.05,
              })
            ) {
              changed = true;
            }
          }
        }
      }

      const hotspotAnchors = room.neural.bakedSplat?.hotspotAnchors;
      for (const ia of room.interactables) {
        const anchor = hotspotAnchors?.[ia.id];
        const propMachine = anchor?.propMachine;
        const propKey = `${room.id}:${ia.id}`;
        if (propMachine && addPropState(propKey, propMachine.initialState)) {
          changed = true;
        }
        if (propMachine) {
          const reached = reachablePropStates.get(propKey);
          const clearFlag = `__cw_prop_clear:${propKey}`;
          if (reached && !internalPropClearFlags.has(clearFlag)) {
            const anyNonBlocking = propMachine.states.some(
              (st) =>
                reached.has(st.id) &&
                (st.visible === false || !(st.collisionRadiusMeters && st.collisionRadiusMeters > 0)),
            );
            if (anyNonBlocking) {
              internalPropClearFlags.add(clearFlag);
              changed = true;
            }
          }
        }

        const extraHotspotClauses = options.hotspotExtraRequiredFlagClauses?.get(propKey);
        if (!areFlagClausesSatisfied(extraHotspotClauses, obtainableFlags, internalPropClearFlags)) {
          continue;
        }

        if (isInteractableLocked(ia, obtainableFlags)) continue;

        const trigger = anchor?.rpgTrigger;
        const triggerSiteKey = `trigger:${room.id}:${ia.id}`;
        const triggerDisabled =
          (options.disabledConsumptionSites?.has(triggerSiteKey) ?? false) ||
          (options.disabledNonDialogueProducers?.has(`interactable:${propKey}`) ?? false);
        const reqItems = countItemList(trigger?.requiresItems);
        const consItems = countItemList(trigger?.consumesItems);
        const combinedItems = combineItemReqs(reqItems, consItems);
        const triggerItemsOk = !triggerDisabled && checkItemMapSatisfied(combinedItems);

        if (triggerItemsOk) {
          for (const [itemId, count] of consItems) {
            recordConsumptionSite(triggerSiteKey, itemId, count);
          }
          for (const [itemId, count] of reqItems) {
            recordRequirementSite(triggerSiteKey, itemId, count);
          }
          const setFlag = ia.setsFlag?.trim();
          if (setFlag && addFlag(setFlag)) {
            changed = true;
          }
          if (trigger?.grantsItems) {
            for (let gi = 0; gi < trigger.grantsItems.length; gi++) {
              const gItem = trigger.grantsItems[gi]!.trim();
              if (gItem && grantItemOnce(`trigger:${room.id}:${ia.id}:${gi}`, gItem, 1)) {
                changed = true;
              }
            }
          }
          if (trigger?.dialogueId?.trim()) {
            const dlg = dialogueById.get(trigger.dialogueId.trim());
            if (dlg && activateDialogueNode(dlg.id, dlg.entryNodeId)) {
              changed = true;
            }
          }
        }

        // Prop state machine transitions
        if (propMachine) {
          const statesSet = reachablePropStates.get(propKey)!;
          for (const tr of propMachine.transitions) {
            if (!statesSet.has(tr.fromState)) continue;
            const flagsOk = (tr.requiresFlags ?? []).every((f) => obtainableFlags.has(f.trim()));
            if (!flagsOk) continue;
            const propSiteKey = `prop:${room.id}:${ia.id}:${tr.id}`;
            if (
              options.disabledConsumptionSites?.has(propSiteKey) ||
              options.disabledNonDialogueProducers?.has(propSiteKey)
            ) {
              continue;
            }
            const trReq = countItemList(tr.requiresItems);
            const trCons = countItemList(tr.consumesItems);
            const trCombined = combineItemReqs(trReq, trCons);
            if (!checkItemMapSatisfied(trCombined)) continue;

            for (const [itemId, count] of trCons) {
              recordConsumptionSite(propSiteKey, itemId, count);
            }
            for (const [itemId, count] of trReq) {
              recordRequirementSite(propSiteKey, itemId, count);
            }

            const failsInPessimistic =
              options.pessimisticSkillChecks && Boolean(tr.skillCheck && !tr.skillCheck.retryable);
            if (!failsInPessimistic) {
              if (addPropState(propKey, tr.toState)) changed = true;
              for (const fl of tr.setsFlags ?? []) {
                if (addFlag(fl)) changed = true;
              }
              for (let gi = 0; gi < (tr.grantsItems?.length ?? 0); gi++) {
                const gItem = tr.grantsItems![gi]!.trim();
                if (gItem && grantItemOnce(`prop:${room.id}:${ia.id}:${tr.id}:${gi}`, gItem, 1)) {
                  changed = true;
                }
              }
            } else if (tr.skillCheck) {
              const failTarget = tr.toStateOnFail ?? tr.skillCheck.toStateOnFail ?? tr.skillCheck.failState;
              if (failTarget && addPropState(propKey, failTarget)) {
                changed = true;
              }
              for (const fl of tr.skillCheck.failSetsFlags ?? []) {
                if (addFlag(fl)) changed = true;
              }
            }
          }
        }
      }
    }

    // A2. Usable items: obtainable items with usable.setsFlag / usable.addGlobal produce flags at runtime
    for (const itemDef of project.rpg?.items ?? []) {
      const usable = itemDef.usable;
      if (!usable) continue;
      const useSiteKey = `use-item:${itemDef.id}`;
      if (
        options.disabledConsumptionSites?.has(useSiteKey) ||
        options.disabledNonDialogueProducers?.has(useSiteKey)
      ) {
        continue;
      }
      if (!hasSufficientSupply(itemSupply, itemDef.id, 1)) continue;
      const producesAnyFlag = Boolean(usable.setsFlag?.trim() || usable.addGlobal?.key?.trim());
      if (!producesAnyFlag) continue;
      if (usable.consumeOnUse !== false) {
        recordConsumptionSite(useSiteKey, itemDef.id, 1);
      } else {
        recordRequirementSite(useSiteKey, itemDef.id, 1);
      }
      if (usable.setsFlag?.trim() && addFlag(usable.setsFlag.trim())) {
        changed = true;
      }
      if (usable.addGlobal?.key?.trim()) {
        if (usable.addGlobal.delta < 0) {
          if (markFlagCleared(usable.addGlobal.key.trim())) changed = true;
        } else if (usable.addGlobal.delta > 0 && addFlag(usable.addGlobal.key.trim())) {
          changed = true;
        }
      }
    }

    // B. Dialogues
    for (const [dialogueId, reachedNodes] of reachableDialogueNodes) {
      const dlg = dialogueById.get(dialogueId);
      if (!dlg) continue;
      const defaultSpeaker = dlg.speakers[0]?.trim() || undefined;
      const exclusiveHostileOwners = !dialogueHasNonHostileOwner.has(dialogueId)
        ? dialogueHostileOwners.get(dialogueId)
        : undefined;
      for (const nodeId of [...reachedNodes]) {
        const node = dlg.nodes[nodeId];
        if (!node) continue;

        const nodeSiteKey = `dlg-node:${dialogueId}:${nodeId}`;
        const nodeDelta = extractEffectsDelta(node.effects, defaultSpeaker);
        if (
          !options.disabledConsumptionSites?.has(nodeSiteKey) &&
          checkItemMapSatisfied(nodeDelta.consumesItems)
        ) {
          for (const [itemId, count] of nodeDelta.consumesItems) {
            recordConsumptionSite(nodeSiteKey, itemId, count);
          }
          for (const fl of nodeDelta.setsFlags) {
            if (addFlag(fl)) changed = true;
          }
          for (const fl of nodeDelta.clearsFlags) {
            if (markFlagCleared(fl)) changed = true;
          }
          for (let gi = 0; gi < nodeDelta.grantsItems.length; gi++) {
            const g = nodeDelta.grantsItems[gi]!;
            if (grantItemOnce(`${nodeSiteKey}:${gi}`, g.itemId, g.amount)) {
              changed = true;
            }
          }
          for (let ai = 0; ai < nodeDelta.attitudeDeltas.length; ai++) {
            const ad = nodeDelta.attitudeDeltas[ai]!;
            if (ad.entityId && applyAttitudeDeltaOnce(`${nodeSiteKey}:att:${ai}`, ad.entityId, ad.deltas)) {
              changed = true;
            }
          }
          for (const pacId of nodeDelta.pacifiesHostiles) {
            const occInfo = occupantByEntityId.get(pacId);
            const pacFlags = [`defeated:${pacId}`, `pacified:${pacId}`];
            if (occInfo && occInfo.occ.id !== pacId) {
              pacFlags.push(`defeated:${occInfo.occ.id}`, `pacified:${occInfo.occ.id}`);
            }
            if (occInfo?.occ.defeatSetsFlag?.trim()) {
              pacFlags.push(occInfo.occ.defeatSetsFlag.trim());
            }
            for (const fl of pacFlags) {
              if (addFlag(fl)) changed = true;
            }
            if (occInfo) {
              for (const wId of collectWitnessIds(occInfo.roomId, new Set([pacId]))) {
                if (
                  applyAttitudeDeltaOnce(`${nodeSiteKey}:pac:${pacId}`, wId, {
                    trust: 0.15,
                    familiarity: 0.1,
                  })
                ) {
                  changed = true;
                }
              }
            }
          }
        }

        if (node.nextNodeId && activateDialogueNode(dialogueId, node.nextNodeId)) {
          changed = true;
        }

        for (const choice of node.choices ?? []) {
          const choiceKey = `${dialogueId}:${nodeId}:${choice.id}`;
          const choiceSiteKey = `dlg-choice:${choiceKey}`;
          if (options.disabledChoiceKeys?.has(choiceKey)) continue;
          if (options.disabledConsumptionSites?.has(choiceSiteKey)) continue;
          if (!checkConditionSatisfied(choice.condition, defaultSpeaker, choiceKey, exclusiveHostileOwners)) {
            continue;
          }

          const choiceCondReq = extractConditionRequirements(choice.condition, defaultSpeaker);
          const choiceDelta = extractEffectsDelta(choice.effects, defaultSpeaker);
          if (!checkItemMapSatisfied(choiceDelta.consumesItems)) continue;
          const blockedAlreadyOwnedUnique = choiceDelta.barterSwaps.some((swap) => {
            if (itemDefById.get(swap.giveItemId)?.unique !== true) return false;
            if (!startingUniqueItems.has(swap.giveItemId)) return false;
            const sites = reachableConsumptionSites.get(swap.giveItemId);
            if (!sites) return true;
            for (const site of sites.keys()) {
              if (site !== choiceSiteKey) return false;
            }
            return true;
          });
          if (blockedAlreadyOwnedUnique) continue;

          for (const [itemId, count] of choiceDelta.consumesItems) {
            recordConsumptionSite(choiceSiteKey, itemId, count);
          }
          for (const [itemId, count] of choiceCondReq.items) {
            recordRequirementSite(choiceSiteKey, itemId, count);
          }

          const failsInPessimistic =
            options.pessimisticSkillChecks && Boolean(choice.skillCheck && !choice.skillCheck.retryable);
          if (!failsInPessimistic) {
            for (const fl of choiceDelta.setsFlags) {
              if (addFlag(fl)) changed = true;
            }
            for (const fl of choiceDelta.clearsFlags) {
              if (markFlagCleared(fl)) changed = true;
            }
            const isSelfGuarded = choiceCondReq.negatedFlags.some((fl) =>
              choiceDelta.setsFlags.includes(fl),
            );
            for (let gi = 0; gi < choiceDelta.grantsItems.length; gi++) {
              const g = choiceDelta.grantsItems[gi]!;
              if (grantItemOnce(`${choiceSiteKey}:${gi}`, g.itemId, g.amount)) {
                changed = true;
              }
            }
            // Cycle-safe barter stock alignment with CharterRpgSession (`maxPurchases`, unique cap, and non-inflationary supply)
            let barterAdded = false;
            for (let bi = 0; bi < choiceDelta.barterSwaps.length; bi++) {
              const swap = choiceDelta.barterSwaps[bi]!;
              const barterKey = `${choiceSiteKey}:barter:${bi}`;
              if (activeBarters.has(barterKey)) continue;
              const giveDef = itemDefById.get(swap.giveItemId);
              const maxStock = giveDef?.unique
                ? 1
                : choice.maxPurchases ?? (isSelfGuarded ? 1 : Number.POSITIVE_INFINITY);
              activeBarters.set(barterKey, {
                key: barterKey,
                takeItemId: swap.takeItemId,
                takeCount: swap.takeCount,
                giveItemId: swap.giveItemId,
                giveCount: swap.giveCount,
                maxStock,
              });
              barterAdded = true;
            }
            if (barterAdded && recomputeItemSupply()) {
              changed = true;
            }
            for (let ai = 0; ai < choiceDelta.attitudeDeltas.length; ai++) {
              const ad = choiceDelta.attitudeDeltas[ai]!;
              if (ad.entityId && applyAttitudeDeltaOnce(`${choiceSiteKey}:att:${ai}`, ad.entityId, ad.deltas)) {
                changed = true;
              }
            }
            for (const pacId of choiceDelta.pacifiesHostiles) {
              const occInfo = occupantByEntityId.get(pacId);
              const pacFlags = [`defeated:${pacId}`, `pacified:${pacId}`];
              if (occInfo && occInfo.occ.id !== pacId) {
                pacFlags.push(`defeated:${occInfo.occ.id}`, `pacified:${occInfo.occ.id}`);
              }
              if (occInfo?.occ.defeatSetsFlag?.trim()) {
                pacFlags.push(occInfo.occ.defeatSetsFlag.trim());
              }
              for (const fl of pacFlags) {
                if (addFlag(fl)) changed = true;
              }
              if (occInfo) {
                for (const wId of collectWitnessIds(occInfo.roomId, new Set([pacId]))) {
                  if (
                    applyAttitudeDeltaOnce(`${choiceSiteKey}:pac:${pacId}`, wId, {
                      trust: 0.15,
                      familiarity: 0.1,
                    })
                  ) {
                    changed = true;
                  }
                }
              }
            }
            // Witness-aware gift effect if a choice executes explicit campaign.gift / item.gifted / social.gift
            for (let ei = 0; ei < (choice.effects?.length ?? 0); ei++) {
              const ef = choice.effects![ei]!;
              const et = ef.type.trim().toLowerCase();
              if (et === 'campaign.gift' || et === 'item.gifted' || et === 'social.gift' || et === 'gift-item') {
                const targetNpc =
                  extractStringParam(ef.params, ['entityId', 'npcId', 'targetId']) ?? defaultSpeaker;
                if (targetNpc) {
                  if (
                    applyAttitudeDeltaOnce(`${choiceSiteKey}:gift-t:${ei}`, targetNpc, {
                      trust: 0.2,
                      admiration: 0.1,
                      familiarity: 0.1,
                    })
                  ) {
                    changed = true;
                  }
                  const occInfo = occupantByEntityId.get(targetNpc);
                  if (occInfo) {
                    for (const wId of collectWitnessIds(occInfo.roomId, new Set([targetNpc]))) {
                      if (
                        applyAttitudeDeltaOnce(`${choiceSiteKey}:gift-w:${ei}`, wId, {
                          trust: 0.1,
                          admiration: 0.05,
                          familiarity: 0.05,
                        })
                      ) {
                        changed = true;
                      }
                    }
                  }
                }
              }
            }
            if (activateDialogueNode(dialogueId, choice.nextNodeId)) {
              changed = true;
            }
          }
          // Explore skill-check failure branches in Pass 1 union AND in pessimistic mode
          // (including retryable checks whose failure outcome can still fire at runtime).
          if (choice.skillCheck && (!options.pessimisticSkillChecks || failsInPessimistic || choice.skillCheck.retryable)) {
            for (const fl of choice.skillCheck.failSetsFlags ?? []) {
              if (addFlag(fl)) changed = true;
            }
            if (choice.skillCheck.failNextNodeId && activateDialogueNode(dialogueId, choice.skillCheck.failNextNodeId)) {
              changed = true;
            }
          }
        }
      }
    }

    // C. Exits (respecting legacy requiresFlag + conditional hostile/prop WalkGrid Horn preconditions)
    for (const ex of project.exits) {
      if (isExitLocked(ex, obtainableFlags)) continue;
      const forwardClauses = options.exitExtraRequiredFlagClauses?.get(`${ex.fromRoomId}:${ex.id}`);
      const forwardOk = areFlagClausesSatisfied(forwardClauses, obtainableFlags, internalPropClearFlags);
      if (
        forwardOk &&
        reachableRooms.has(ex.fromRoomId) &&
        roomById.has(ex.toRoomId) &&
        !options.blockedRoomIds?.has(ex.toRoomId) &&
        !reachableRooms.has(ex.toRoomId)
      ) {
        reachableRooms.add(ex.toRoomId);
        changed = true;
      }
      const reverseClauses = options.exitExtraRequiredFlagClauses?.get(`${ex.toRoomId}:${ex.id}`);
      const reverseOk = areFlagClausesSatisfied(reverseClauses, obtainableFlags, internalPropClearFlags);
      if (
        ex.bidirectional &&
        reverseOk &&
        reachableRooms.has(ex.toRoomId) &&
        roomById.has(ex.fromRoomId) &&
        !options.blockedRoomIds?.has(ex.fromRoomId) &&
        !reachableRooms.has(ex.fromRoomId)
      ) {
        reachableRooms.add(ex.fromRoomId);
        changed = true;
      }
    }

    // D. Quests (supports activeFromStart, canonical triggers & flag-set/item-acquired/zone-entered/prop-state-changed)
    const isQuestTriggerSatisfied = (
      tr: NonNullable<RpgQuestDefinition['triggers']>[number],
    ): boolean => {
      if (!checkConditionSatisfied(tr.condition)) return false;
      const ev = tr.event.trim().toLowerCase();
      const p = tr.params;
      if (ev === 'flag-set' || ev === 'charter.flag.set') {
        const fl = extractStringParam(p, ['flag', 'key', 'id']);
        if (fl && !obtainableFlags.has(fl)) return false;
      } else if (ev === 'item-acquired' || ev === 'item.acquired') {
        const itemId = extractStringParam(p, ['itemId', 'id', 'item']);
        const reqCount =
          tr.effect?.type.trim().toLowerCase() === 'progress'
            ? extractPositiveCount(tr.effect.params)
            : 1;
        if (itemId && !hasSufficientSupply(itemSupply, itemId, reqCount)) return false;
      } else if (ev === 'zone-entered' || ev === 'charter.zone.entered' || ev === 'world.zone.entered') {
        const roomId = extractStringParam(p, ['roomId', 'zoneId', 'id']);
        if (roomId && !reachableRooms.has(roomId)) return false;
      } else if (ev === 'prop-state-changed' || ev === 'charter.prop.changed') {
        const explicitKey = extractStringParam(p, ['propKey']);
        const rId = extractStringParam(p, ['roomId']);
        const hId = extractStringParam(p, ['hotspotId', 'interactableId', 'propId']);
        const propKey = explicitKey ?? (rId && hId ? `${rId}:${hId}` : undefined);
        const stId = extractStringParam(p, ['stateId', 'toState', 'state', 'value']);
        if (propKey && stId && !reachablePropStates.get(propKey)?.has(stId)) return false;
      } else if (ev === 'entity-defeated' || ev === 'hostile-defeated' || ev === 'combat.entity.defeated') {
        const entityId = extractStringParam(p, ['entityId', 'id', 'targetId']);
        if (entityId && !obtainableFlags.has(`defeated:${entityId}`)) return false;
      }
      if (tr.effect) {
        const d = extractEffectsDelta([tr.effect]);
        if (!checkItemMapSatisfied(d.consumesItems)) return false;
      }
      return true;
    };

    for (const quest of quests) {
      if (quest.stages.length === 0) continue;
      const stageById = new Map(quest.stages.map((s) => [s.id, s]));
      const firstStage = quest.stages[0]!;

      const questStartOpen =
        quest.activeFromStart === true ||
        (Boolean(quest.triggers && quest.triggers.length > 0) &&
          quest.triggers!.some((t) => isQuestTriggerSatisfied(t)));
      if (questStartOpen) {
        if (addQuestStage(quest.id, firstStage.id)) changed = true;
        for (let ti = 0; ti < (quest.triggers?.length ?? 0); ti++) {
          const tr = quest.triggers![ti]!;
          if (!isQuestTriggerSatisfied(tr)) continue;
          const d = extractEffectsDelta([tr.effect]);
          for (const [itemId, count] of d.consumesItems) {
            recordConsumptionSite(`quest-tr:${quest.id}:${ti}`, itemId, count);
          }
          const trCondReq = extractConditionRequirements(tr.condition);
          for (const [itemId, count] of trCondReq.items) {
            recordRequirementSite(`quest-tr:${quest.id}:${ti}`, itemId, count);
          }
          for (const fl of d.setsFlags) {
            if (addFlag(fl)) changed = true;
          }
          for (const fl of d.clearsFlags) {
            if (markFlagCleared(fl)) changed = true;
          }
          for (let gi = 0; gi < d.grantsItems.length; gi++) {
            const g = d.grantsItems[gi]!;
            if (grantItemOnce(`quest-tr:${quest.id}:${ti}:${gi}`, g.itemId, g.amount)) {
              changed = true;
            }
          }
        }
      }

      const reachedStages = reachableQuestStages.get(quest.id);
      if (!reachedStages) continue;

      for (const stageId of [...reachedStages]) {
        const stage = stageById.get(stageId);
        if (!stage) continue;
        let stageSatisfied = !stage.triggers || stage.triggers.length === 0;
        for (let ti = 0; ti < (stage.triggers?.length ?? 0); ti++) {
          const tr = stage.triggers![ti]!;
          if (!isQuestTriggerSatisfied(tr)) continue;
          const effType = tr.effect?.type?.trim().toLowerCase() ?? 'advance';
          if (effType === 'fail') {
            if (stage.failStage && stageById.has(stage.failStage)) {
              if (addQuestStage(quest.id, stage.failStage)) changed = true;
            }
            continue;
          }
          stageSatisfied = true;
          const d = extractEffectsDelta([tr.effect]);
          for (const [itemId, count] of d.consumesItems) {
            recordConsumptionSite(`quest-stage:${quest.id}:${stageId}:${ti}`, itemId, count);
          }
          const trCondReq = extractConditionRequirements(tr.condition);
          for (const [itemId, count] of trCondReq.items) {
            recordRequirementSite(`quest-stage:${quest.id}:${stageId}:${ti}`, itemId, count);
          }
          for (const fl of d.setsFlags) {
            if (addFlag(fl)) changed = true;
          }
          for (const fl of d.clearsFlags) {
            if (markFlagCleared(fl)) changed = true;
          }
          for (let gi = 0; gi < d.grantsItems.length; gi++) {
            const g = d.grantsItems[gi]!;
            if (grantItemOnce(`quest-stage:${quest.id}:${stageId}:${ti}:${gi}`, g.itemId, g.amount)) {
              changed = true;
            }
          }
        }

        if (stageSatisfied) {
          if (stage.nextStage && stageById.has(stage.nextStage)) {
            if (addQuestStage(quest.id, stage.nextStage)) changed = true;
          } else if (!stage.nextStage && !completableQuests.has(quest.id)) {
            completableQuests.add(quest.id);
            changed = true;
            for (let ri = 0; ri < (quest.rewards?.length ?? 0); ri++) {
              const rw = quest.rewards![ri]!;
              const d = extractEffectsDelta([{ type: rw.type, params: rw.params }]);
              for (const fl of d.setsFlags) {
                if (!obtainableFlags.has(fl)) {
                  obtainableFlags.add(fl);
                  changed = true;
                }
              }
              for (let gi = 0; gi < d.grantsItems.length; gi++) {
                const g = d.grantsItems[gi]!;
                if (grantItemOnce(`quest-rw:${quest.id}:${ri}:${gi}`, g.itemId, g.amount)) {
                  changed = true;
                }
              }
            }
          }
        }
      }
    }
    if (pendingUniqueConsumerPass) {
      pendingUniqueConsumerPass = false;
      changed = true;
    }
  }

  return {
    reachableRooms,
    obtainableFlags,
    clearedFlags,
    internalPropClearFlags,
    itemSupply,
    reachablePropStates,
    reachableDialogueNodes,
    reachableQuestStages,
    completableQuests,
    reachableConsumptionSites,
    reachableRequirementSites,
    attitudeBounds,
  };
}

/** Checks if `targetNodeId` is reachable from `startNodeId` within a dialogue graph (used to distinguish hub loops from one-way forks). */
function canDialogueReachNode(
  dlg: RpgDialogueDefinition,
  startNodeId: string,
  targetNodeId: string,
): boolean {
  if (!dlg.nodes[startNodeId]) return false;
  const visited = new Set<string>([startNodeId]);
  const queue: string[] = [startNodeId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === targetNodeId) return true;
    const node = dlg.nodes[cur];
    if (!node) continue;
    const nextIds: string[] = [];
    if (node.nextNodeId) nextIds.push(node.nextNodeId);
    for (const c of node.choices ?? []) nextIds.push(c.nextNodeId);
    for (const nxt of nextIds) {
      if (dlg.nodes[nxt] && !visited.has(nxt)) {
        visited.add(nxt);
        queue.push(nxt);
      }
    }
  }
  return false;
}

/** Pass 4: Tarjan Strongly Connected Components on a PropStateMachine to flag irreversible dead-end sinks. */
function auditPropMachineTarjanSccs(
  room: RoomNode,
  ia: RoomInteractable,
  machine: PropStateMachine,
  criticalFlags: ReadonlySet<string>,
  criticalItems: ReadonlySet<string>,
  pass1: FixpointState,
  findings: TownAuditFinding[],
): void {
  if (machine.states.length < 2 || machine.transitions.length === 0) return;

  const isTransitionSatisfiable = (tr: PropStateMachine['transitions'][number]): boolean => {
    const flagsOk = (tr.requiresFlags ?? []).every((f) => {
      const clean = f.trim();
      return !clean || pass1.obtainableFlags.has(clean);
    });
    if (!flagsOk) return false;
    const trReq = countItemList(tr.requiresItems);
    const trCons = countItemList(tr.consumesItems);
    for (const [itemId, count] of trReq) {
      if (!hasSufficientSupply(pass1.itemSupply, itemId, count)) return false;
    }
    for (const [itemId, count] of trCons) {
      if (!hasSufficientSupply(pass1.itemSupply, itemId, count)) return false;
    }
    return true;
  };

  const satisfiableTransitions = machine.transitions.filter(isTransitionSatisfiable);
  if (satisfiableTransitions.length === 0) return;

  const getFailTarget = (tr: PropStateMachine['transitions'][number]): string | undefined => {
    if (tr.skillCheck?.retryable) return undefined;
    return tr.toStateOnFail ?? tr.skillCheck?.toStateOnFail ?? tr.skillCheck?.failState;
  };

  const stateIds = machine.states.map((s) => s.id);
  const stateSet = new Set(stateIds);
  const adj = new Map<string, string[]>();
  for (const s of stateIds) adj.set(s, []);
  for (const tr of satisfiableTransitions) {
    if (!stateSet.has(tr.fromState)) continue;
    if (stateSet.has(tr.toState)) {
      adj.get(tr.fromState)!.push(tr.toState);
    }
    const failTarget = getFailTarget(tr);
    if (failTarget && stateSet.has(failTarget)) {
      adj.get(tr.fromState)!.push(failTarget);
    }
  }

  // Compute states reachable from initialState
  const reachable = new Set<string>();
  if (stateSet.has(machine.initialState)) {
    const q = [machine.initialState];
    reachable.add(machine.initialState);
    while (q.length > 0) {
      const cur = q.shift()!;
      for (const nxt of adj.get(cur) ?? []) {
        if (!reachable.has(nxt)) {
          reachable.add(nxt);
          q.push(nxt);
        }
      }
    }
  }
  if (reachable.size < 2) return;

  // Iterative-safe Tarjan SCC over reachable states
  let indexCounter = 0;
  const indexMap = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];

  const strongConnect = (v: string): void => {
    indexMap.set(v, indexCounter);
    lowlink.set(v, indexCounter);
    indexCounter += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) ?? []) {
      if (!reachable.has(w)) continue;
      if (!indexMap.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indexMap.get(w)!));
      }
    }

    if (lowlink.get(v) === indexMap.get(v)) {
      const comp: string[] = [];
      while (true) {
        const w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
        if (w === v) break;
      }
      sccs.push(comp);
    }
  };

  for (const s of [...reachable].sort()) {
    if (!indexMap.has(s)) strongConnect(s);
  }

  const sccIdByState = new Map<string, number>();
  sccs.forEach((comp, idx) => {
    for (const s of comp) sccIdByState.set(s, idx);
  });

  // Out-degree per SCC in condensation DAG (over satisfiable transitions including failure edges)
  const sccOutDegree = new Int32Array(sccs.length);
  for (const tr of satisfiableTransitions) {
    const a = sccIdByState.get(tr.fromState);
    if (a === undefined) continue;
    const b = sccIdByState.get(tr.toState);
    if (b !== undefined && a !== b) {
      sccOutDegree[a] = sccOutDegree[a]! + 1;
    }
    const failTarget = getFailTarget(tr);
    if (failTarget) {
      const fb = sccIdByState.get(failTarget);
      if (fb !== undefined && a !== fb) {
        sccOutDegree[a] = sccOutDegree[a]! + 1;
      }
    }
  }

  // Flag terminal sink SCCs where entering the sink forfeits an alternative progression-producing transition
  for (let idx = 0; idx < sccs.length; idx++) {
    if (sccOutDegree[idx] !== 0) continue;
    const comp = sccs[idx]!;
    if (comp.length === reachable.size) continue;
    const compSet = new Set(comp);

    // Rewards produced inside or when entering this sink SCC
    const sinkRewards = new Set<string>();
    for (const tr of satisfiableTransitions) {
      if (compSet.has(tr.toState)) {
        for (const f of tr.setsFlags ?? []) sinkRewards.add(`flag:${f.trim()}`);
        for (const it of tr.grantsItems ?? []) sinkRewards.add(`item:${it.trim()}`);
      }
      const failTarget = getFailTarget(tr);
      if (failTarget && compSet.has(failTarget)) {
        for (const f of tr.skillCheck?.failSetsFlags ?? []) sinkRewards.add(`flag:${f.trim()}`);
      }
    }

    // Check if there exists a reachable alternative transition NOT entering this sink that produces
    // a distinct flag/item — AND verify the player can actually reach this sink from initialState
    // without first passing through a transition that grants that reward (avoiding false positives
    // on linear A -> B (reward) -> C progression chains).
    const canReachSinkAvoidingReward = (rewardKey: string): boolean => {
      if (!stateSet.has(machine.initialState)) return false;
      if (compSet.has(machine.initialState)) return true;
      const visited = new Set<string>([machine.initialState]);
      const queue = [machine.initialState];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const tr of satisfiableTransitions) {
          if (tr.fromState !== cur) continue;
          const producesOnSuccess =
            (tr.setsFlags ?? []).some((f) => `flag:${f.trim()}` === rewardKey) ||
            (tr.grantsItems ?? []).some((it) => `item:${it.trim()}` === rewardKey);
          if (!producesOnSuccess && stateSet.has(tr.toState) && !visited.has(tr.toState)) {
            if (compSet.has(tr.toState)) return true;
            visited.add(tr.toState);
            queue.push(tr.toState);
          }
          const failTarget = getFailTarget(tr);
          const producesOnFail = (tr.skillCheck?.failSetsFlags ?? []).some(
            (f) => `flag:${f.trim()}` === rewardKey,
          );
          if (failTarget && !producesOnFail && stateSet.has(failTarget) && !visited.has(failTarget)) {
            if (compSet.has(failTarget)) return true;
            visited.add(failTarget);
            queue.push(failTarget);
          }
        }
      }
      return false;
    };

    const checkedRewards = new Map<string, boolean>();
    const isBypassable = (rewardKey: string): boolean => {
      let cached = checkedRewards.get(rewardKey);
      if (cached === undefined) {
        cached = canReachSinkAvoidingReward(rewardKey);
        checkedRewards.set(rewardKey, cached);
      }
      return cached;
    };

    let forfeitsAlternativeReward = false;
    let forfeitsCriticalReward = false;
    for (const tr of satisfiableTransitions) {
      if (!reachable.has(tr.fromState) || compSet.has(tr.toState)) continue;
      for (const f of tr.setsFlags ?? []) {
        const clean = f.trim();
        const key = `flag:${clean}`;
        if (clean && !sinkRewards.has(key) && isBypassable(key)) {
          forfeitsAlternativeReward = true;
          if (criticalFlags.has(clean)) forfeitsCriticalReward = true;
        }
      }
      for (const it of tr.grantsItems ?? []) {
        const clean = it.trim();
        const key = `item:${clean}`;
        if (clean && !sinkRewards.has(key) && isBypassable(key)) {
          forfeitsAlternativeReward = true;
          if (criticalItems.has(clean)) forfeitsCriticalReward = true;
        }
      }
    }

    let sinkAlwaysSolid = comp.length > 0;
    let minSinkRadius = Infinity;
    for (const sid of comp) {
      const st = machine.states.find((s) => s.id === sid);
      const r = st && st.visible !== false ? (st.collisionRadiusMeters ?? 0) : 0;
      if (!(r > 0)) {
        sinkAlwaysSolid = false;
        break;
      }
      if (r < minSinkRadius) minSinkRadius = r;
    }

    const sealedTargets =
      sinkAlwaysSolid && Number.isFinite(minSinkRadius) && minSinkRadius > 0
        ? findWalkGridTargetsSealedByPropSink(room, ia.id, minSinkRadius, pass1.reachablePropStates)
        : [];

    if (forfeitsCriticalReward) {
      const repState = [...comp].sort()[0]!;
      findings.push({
        code: 'PROP_IRREVERSIBLE_CRITICAL_SINK',
        severity: 'error',
        roomId: room.id,
        interactableId: ia.id,
        stateId: repState,
        message: `Prop "${ia.name}" in "${room.name}" has irreversible terminal sink state "${repState}" that permanently locks out a progression-critical flag or item.`,
      });
    } else if (sealedTargets.length > 0) {
      const repState = [...comp].sort()[0]!;
      const sealedSummary =
        sealedTargets.length === 1
          ? sealedTargets[0]!
          : `${sealedTargets[0]!} (+${sealedTargets.length - 1} more)`;
      findings.push({
        code: 'PROP_IRREVERSIBLE_CRITICAL_SINK',
        severity: 'error',
        roomId: room.id,
        interactableId: ia.id,
        stateId: repState,
        message: `Prop "${ia.name}" in "${room.name}" has irreversible terminal sink state "${repState}" whose solid collision barrier (${minSinkRadius.toFixed(2)} m) permanently seals WalkGrid access to ${sealedSummary}.`,
      });
    } else if (forfeitsAlternativeReward) {
      const repState = [...comp].sort()[0]!;
      findings.push({
        code: 'IRREVERSIBLE_PROP_SINK_WARNING',
        severity: 'warning',
        roomId: room.id,
        interactableId: ia.id,
        stateId: repState,
        message: `Prop "${ia.name}" in "${room.name}" has irreversible terminal sink state "${repState}" that permanently locks out alternative reward-bearing transitions.`,
      });
    }
  }
}

function findWalkGridTargetsSealedByPropSink(
  room: RoomNode,
  iaId: string,
  minSinkRadius: number,
  reachablePropStates: ReadonlyMap<string, ReadonlySet<string>>,
): string[] {
  const splat = room.neural.bakedSplat;
  const anchor = splat?.hotspotAnchors?.[iaId];
  if (!splat?.walkGrid || !anchor || !(minSinkRadius > 0)) return [];

  let decoded: DecodedWalkGrid;
  try {
    decoded = decodeWalkGrid(splat.walkGrid);
  } catch {
    return [];
  }

  const occById = new Map(room.occupants.map((o) => [o.id, o]));
  const permDiscs: WalkGridDisc[] = [];
  for (const [id, occAnchor] of Object.entries(splat.occupantAnchors ?? {}).sort(([a], [b]) =>
    cmpUtf16(a, b),
  )) {
    if (occById.get(id)?.role === 'hostile') continue;
    if (occAnchor.solid !== false && (occAnchor.collisionRadiusMeters ?? 0.3) > 0) {
      permDiscs.push({
        id,
        kind: 'occupant',
        x: occAnchor.position[0],
        z: occAnchor.position[2],
        radiusMeters: occAnchor.collisionRadiusMeters ?? 0.3,
      });
    }
  }
  permDiscs.push(...collectAlwaysSolidPropDiscs(room, reachablePropStates));

  const permCells =
    permDiscs.length > 0 ? stampWalkGridDiscs(decoded, decoded.cells, permDiscs) : decoded.cells;
  const sinkDisc: WalkGridDisc = {
    id: iaId,
    kind: 'prop',
    x: anchor.position[0],
    z: anchor.position[2],
    radiusMeters: minSinkRadius,
  };
  const sealedCells = stampWalkGridDiscs(decoded, permCells, [sinkDisc]);

  const startPoses = collectRoomWalkGridStartPoses(splat, decoded);
  const sortedPortals = Object.entries(splat.portalAnchors ?? {}).sort(([a], [b]) => cmpUtf16(a, b));
  const sortedEntries = Object.entries(splat.entryPoses ?? {}).sort(([a], [b]) => cmpUtf16(a, b));
  const sortedHotspots = Object.entries(splat.hotspotAnchors ?? {}).sort(([a], [b]) => cmpUtf16(a, b));
  const sortedOccupants = Object.entries(splat.occupantAnchors ?? {}).sort(([a], [b]) => cmpUtf16(a, b));

  const sealedTargets: string[] = [];
  const seen = new Set<string>();
  const addTarget = (label: string): void => {
    if (!seen.has(label)) {
      seen.add(label);
      sealedTargets.push(label);
    }
  };

  for (const sp of startPoses) {
    const baseStart = findNearestUnblockedCell(decoded, decoded.cells, sp.x, sp.z, 1.5);
    if (!baseStart) continue;
    const startIdx = baseStart[1] * decoded.width + baseStart[0];
    if (permCells[startIdx] === WALK_CELL_BLOCKED) continue;

    if (doesDiscBlockCell(decoded, sinkDisc, baseStart[0], baseStart[1])) {
      addTarget(sp.kind === 'spawn' ? 'spawnPose' : sp.label);
      continue;
    }

    const permVisited = runWalkGridBfsFromCell(decoded, permCells, baseStart[0], baseStart[1]);
    const sealedVisited = runWalkGridBfsFromCell(decoded, sealedCells, baseStart[0], baseStart[1]);

    for (const [exitId, portal] of sortedPortals) {
      const reachR = Math.max(0.45, portal.triggerRadiusMeters ?? 0.75);
      if (
        hasReachableCellNear(decoded, permVisited, portal.position[0], portal.position[2], reachR) &&
        !hasReachableCellNear(decoded, sealedVisited, portal.position[0], portal.position[2], reachR)
      ) {
        addTarget(`portal "${exitId}"`);
      }
    }

    if (sp.kind === 'spawn') {
      for (const [fromId, pose] of sortedEntries) {
        if (
          hasReachableCellNear(decoded, permVisited, pose.position[0], pose.position[2], 0.45) &&
          !hasReachableCellNear(decoded, sealedVisited, pose.position[0], pose.position[2], 0.45)
        ) {
          addTarget(`entryPose "${fromId}"`);
        }
      }
    }

    for (const [otherIaId, hotspot] of sortedHotspots) {
      if (otherIaId === iaId) continue;
      if (
        hasReachableCellNear(decoded, permVisited, hotspot.position[0], hotspot.position[2], 1.25) &&
        !hasReachableCellNear(decoded, sealedVisited, hotspot.position[0], hotspot.position[2], 1.25)
      ) {
        addTarget(`hotspot "${otherIaId}"`);
      }
    }

    for (const [occId, occAnchor] of sortedOccupants) {
      const reachR = Math.max(0.6, occAnchor.interactRadiusMeters ?? 1.8);
      if (
        hasReachableCellNear(decoded, permVisited, occAnchor.position[0], occAnchor.position[2], reachR) &&
        !hasReachableCellNear(decoded, sealedVisited, occAnchor.position[0], occAnchor.position[2], reachR)
      ) {
        addTarget(`occupant "${occId}"`);
      }
    }
  }

  return sealedTargets;
}

/** Pass 5: Scratch 10 cm WalkGrid 4-neighbor BFS with solid occupant collision discs. */
function runWalkGridBfsFromCell(
  grid: DecodedWalkGrid,
  cells: Uint16Array,
  startGx: number,
  startGz: number,
  maxStepMeters = 0.3,
): Uint8Array {
  const visited = new Uint8Array(grid.width * grid.height);
  const startIdx = startGz * grid.width + startGx;
  if (
    startGx < 0 ||
    startGz < 0 ||
    startGx >= grid.width ||
    startGz >= grid.height ||
    cells[startIdx] === WALK_CELL_BLOCKED
  ) {
    return visited;
  }

  const queue = new Int32Array(grid.width * grid.height);
  let head = 0;
  let tail = 0;
  visited[startIdx] = 1;
  queue[tail++] = startIdx;

  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const;

  while (head < tail) {
    const idx = queue[head++]!;
    const gx = idx % grid.width;
    const gz = (idx - gx) / grid.width;
    const curY = grid.originY + cells[idx]! * grid.heightStepMeters;

    for (const [dx, dz] of dirs) {
      const nx = gx + dx;
      const nz = gz + dz;
      if (nx < 0 || nz < 0 || nx >= grid.width || nz >= grid.height) continue;
      const nIdx = nz * grid.width + nx;
      if (visited[nIdx] === 1) continue;
      const nv = cells[nIdx]!;
      if (nv === WALK_CELL_BLOCKED) continue;
      const nextY = grid.originY + nv * grid.heightStepMeters;
      if (Math.abs(nextY - curY) > maxStepMeters) continue;
      visited[nIdx] = 1;
      queue[tail++] = nIdx;
    }
  }

  return visited;
}

function findNearestUnblockedCell(
  grid: DecodedWalkGrid,
  cells: Uint16Array,
  x: number,
  z: number,
  maxRadiusMeters: number,
): [number, number] | null {
  const cs = grid.cellSizeMeters;
  const gx0 = Math.max(0, Math.floor((x - maxRadiusMeters - grid.originX) / cs));
  const gx1 = Math.min(grid.width - 1, Math.floor((x + maxRadiusMeters - grid.originX) / cs));
  const gz0 = Math.max(0, Math.floor((z - maxRadiusMeters - grid.originZ) / cs));
  const gz1 = Math.min(grid.height - 1, Math.floor((z + maxRadiusMeters - grid.originZ) / cs));

  let bestD2 = maxRadiusMeters * maxRadiusMeters;
  let best: [number, number] | null = null;
  for (let gz = gz0; gz <= gz1; gz++) {
    const cz = grid.originZ + (gz + 0.5) * cs;
    const dz = cz - z;
    const row = gz * grid.width;
    for (let gx = gx0; gx <= gx1; gx++) {
      if (cells[row + gx] === WALK_CELL_BLOCKED) continue;
      const cx = grid.originX + (gx + 0.5) * cs;
      const dx = cx - x;
      const d2 = dx * dx + dz * dz;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = [gx, gz];
      }
    }
  }
  return best;
}

function hasReachableCellNear(
  grid: DecodedWalkGrid,
  visited: Uint8Array,
  x: number,
  z: number,
  radiusMeters: number,
): boolean {
  const cs = grid.cellSizeMeters;
  const gx0 = Math.max(0, Math.floor((x - radiusMeters - grid.originX) / cs));
  const gx1 = Math.min(grid.width - 1, Math.floor((x + radiusMeters - grid.originX) / cs));
  const gz0 = Math.max(0, Math.floor((z - radiusMeters - grid.originZ) / cs));
  const gz1 = Math.min(grid.height - 1, Math.floor((z + radiusMeters - grid.originZ) / cs));
  const r2 = radiusMeters * radiusMeters;

  for (let gz = gz0; gz <= gz1; gz++) {
    const cz = grid.originZ + (gz + 0.5) * cs;
    const dz = cz - z;
    const row = gz * grid.width;
    for (let gx = gx0; gx <= gx1; gx++) {
      if (visited[row + gx] !== 1) continue;
      const cx = grid.originX + (gx + 0.5) * cs;
      const dx = cx - x;
      if (dx * dx + dz * dz <= r2) return true;
    }
  }
  return false;
}

interface WalkGridDisc {
  id: string;
  entityId?: string;
  kind: 'occupant' | 'prop';
  x: number;
  z: number;
  radiusMeters: number;
}

function stampWalkGridDiscs(
  decoded: DecodedWalkGrid,
  baseCells: Uint16Array,
  discs: readonly WalkGridDisc[],
): Uint16Array {
  const scratchCells = new Uint16Array(baseCells);
  const cs = decoded.cellSizeMeters;
  for (const disc of discs) {
    const ox = disc.x;
    const oz = disc.z;
    const blockRadius = disc.radiusMeters + PLAYER_CAPSULE_RADIUS_METERS;
    const r2 = blockRadius * blockRadius;
    const gx0 = Math.max(0, Math.floor((ox - blockRadius - decoded.originX) / cs));
    const gx1 = Math.min(decoded.width - 1, Math.floor((ox + blockRadius - decoded.originX) / cs));
    const gz0 = Math.max(0, Math.floor((oz - blockRadius - decoded.originZ) / cs));
    const gz1 = Math.min(decoded.height - 1, Math.floor((oz + blockRadius - decoded.originZ) / cs));

    for (let gz = gz0; gz <= gz1; gz++) {
      const cz = decoded.originZ + (gz + 0.5) * cs;
      const dz = cz - oz;
      const row = gz * decoded.width;
      for (let gx = gx0; gx <= gx1; gx++) {
        const cx = decoded.originX + (gx + 0.5) * cs;
        const dx = cx - ox;
        if (dx * dx + dz * dz <= r2) {
          scratchCells[row + gx] = WALK_CELL_BLOCKED;
        }
      }
    }
  }
  return scratchCells;
}

function doesDiscBlockCell(
  decoded: DecodedWalkGrid,
  disc: WalkGridDisc,
  gx: number,
  gz: number,
): boolean {
  const cs = decoded.cellSizeMeters;
  const cx = decoded.originX + (gx + 0.5) * cs;
  const cz = decoded.originZ + (gz + 0.5) * cs;
  const blockRadius = disc.radiusMeters + PLAYER_CAPSULE_RADIUS_METERS;
  const dx = cx - disc.x;
  const dz = cz - disc.z;
  return dx * dx + dz * dz <= blockRadius * blockRadius;
}

function collectAlwaysSolidPropDiscs(
  room: RoomNode,
  reachablePropStates?: ReadonlyMap<string, ReadonlySet<string>>,
): WalkGridDisc[] {
  const splat = room.neural.bakedSplat;
  if (!splat?.hotspotAnchors) return [];
  const discs: WalkGridDisc[] = [];

  // Only stamp a dynamic prop obstacle in chokepoint BFS when EVERY reachable state of that prop blocks!
  for (const [iaId, anchor] of Object.entries(splat.hotspotAnchors).sort(([a], [b]) => cmpUtf16(a, b))) {
    const pm = anchor.propMachine;
    if (!pm || pm.states.length === 0) continue;

    let candidateStateIds: ReadonlySet<string>;
    if (reachablePropStates) {
      candidateStateIds = reachablePropStates.get(`${room.id}:${iaId}`) ?? new Set<string>([pm.initialState]);
    } else {
      const visited = new Set<string>([pm.initialState]);
      const queue: string[] = [pm.initialState];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const tr of pm.transitions ?? []) {
          if (tr.fromState === cur && !visited.has(tr.toState)) {
            visited.add(tr.toState);
            queue.push(tr.toState);
          }
        }
      }
      candidateStateIds = visited;
    }

    if (candidateStateIds.size === 0) continue;
    let allBlocking = true;
    let minRadius = Infinity;
    for (const sid of candidateStateIds) {
      const st = pm.states.find((s) => s.id === sid);
      const r = st && st.visible !== false ? (st.collisionRadiusMeters ?? 0) : 0;
      if (!(r > 0)) {
        allBlocking = false;
        break;
      }
      if (r < minRadius) minRadius = r;
    }
    if (allBlocking && Number.isFinite(minRadius) && minRadius > 0) {
      discs.push({
        id: iaId,
        kind: 'prop',
        x: anchor.position[0],
        z: anchor.position[2],
        radiusMeters: minRadius,
      });
    }
  }
  return discs;
}

interface WalkGridStartPoseSpec {
  kind: 'spawn' | 'entry';
  key: string;
  label: string;
  entryFromId?: string;
  x: number;
  z: number;
}

function collectRoomWalkGridStartPoses(
  splat: NonNullable<RoomNode['neural']['bakedSplat']>,
  decoded: DecodedWalkGrid,
): WalkGridStartPoseSpec[] {
  const spawnX = splat.spawnPose?.position[0] ?? decoded.originX + decoded.width * decoded.cellSizeMeters * 0.5;
  const spawnZ = splat.spawnPose?.position[2] ?? decoded.originZ + decoded.height * decoded.cellSizeMeters * 0.5;
  const starts: WalkGridStartPoseSpec[] = [
    {
      kind: 'spawn',
      key: 'spawn',
      label: 'spawnPose',
      x: spawnX,
      z: spawnZ,
    },
  ];
  for (const [fromId, pose] of Object.entries(splat.entryPoses ?? {}).sort(([a], [b]) => cmpUtf16(a, b))) {
    starts.push({
      kind: 'entry',
      key: `entry:${fromId}`,
      label: `entryPose "${fromId}"`,
      entryFromId: fromId,
      x: pose.position[0],
      z: pose.position[2],
    });
  }
  return starts;
}

function mergeFlagClauses(target: Map<string, string[][]>, key: string, incoming: string[][]): void {
  const existing = target.get(key);
  if (!existing) {
    target.set(key, incoming.map((c) => [...c]));
    return;
  }
  const seen = new Set(existing.map((c) => c.join('|')));
  for (const clause of incoming) {
    const sig = clause.join('|');
    if (!seen.has(sig)) {
      seen.add(sig);
      existing.push([...clause]);
    }
  }
}

interface HostileWalkGridChokepoint {
  roomId: string;
  roomName: string;
  targetKind: 'portal' | 'hotspot' | 'entryPose' | 'occupant';
  targetId: string;
  primaryBlockerOccupantId: string;
  blockerKind?: 'hostile' | 'prop';
  clauses: string[][];
}

interface HostileWalkGridPreAnalysis {
  exitClauses: Map<string, string[][]>;
  hotspotClauses: Map<string, string[][]>;
  occupantClauses: Map<string, string[][]>;
  chokepoints: HostileWalkGridChokepoint[];
  spawnOverlapFindings: TownAuditFinding[];
}

function analyzeHostileWalkGridChokepoints(
  project: AuditTownProjectInput,
): HostileWalkGridPreAnalysis {
  const exitClauses = new Map<string, string[][]>();
  const hotspotClauses = new Map<string, string[][]>();
  const occupantClauses = new Map<string, string[][]>();
  const chokepoints: HostileWalkGridChokepoint[] = [];
  const spawnOverlapFindings: TownAuditFinding[] = [];

  for (const room of project.rooms) {
    const splat = room.neural.bakedSplat;
    if (!splat?.walkGrid) continue;

    const occById = new Map(room.occupants.map((o) => [o.id, o]));
    const permanentDiscs: WalkGridDisc[] = [];
    const hostileDiscs: WalkGridDisc[] = [];
    const dynamicPropDiscs: WalkGridDisc[] = [];

    for (const [id, anchor] of Object.entries(splat.occupantAnchors ?? {}).sort(([a], [b]) => cmpUtf16(a, b))) {
      if (anchor.solid === false) continue;
      const radiusMeters = anchor.collisionRadiusMeters ?? 0.3;
      if (!(radiusMeters > 0)) continue;
      const occ = occById.get(id);
      const disc: WalkGridDisc = {
        id,
        entityId: occ?.engineEntityId ?? id,
        kind: 'occupant',
        x: anchor.position[0],
        z: anchor.position[2],
        radiusMeters,
      };
      if (occ?.role === 'hostile') {
        hostileDiscs.push(disc);
      } else {
        permanentDiscs.push(disc);
      }
    }

    // Collect always-solid prop discs AND dynamic propMachine barriers whose initialState blocks
    // (while having at least one non-blocking state reachable via transitions).
    const alwaysSolidProps = collectAlwaysSolidPropDiscs(room);
    const alwaysSolidPropIds = new Set(alwaysSolidProps.map((d) => d.id));
    permanentDiscs.push(...alwaysSolidProps);

    for (const [iaId, anchor] of Object.entries(splat.hotspotAnchors ?? {}).sort(([a], [b]) => cmpUtf16(a, b))) {
      if (alwaysSolidPropIds.has(iaId)) continue;
      const pm = anchor.propMachine;
      if (!pm || pm.states.length === 0) continue;
      const initSt = pm.states.find((s) => s.id === pm.initialState);
      const initR = initSt && initSt.visible !== false ? (initSt.collisionRadiusMeters ?? 0) : 0;
      if (!(initR > 0)) continue;
      dynamicPropDiscs.push({
        id: iaId,
        kind: 'prop',
        x: anchor.position[0],
        z: anchor.position[2],
        radiusMeters: initR,
      });
    }

    const conditionalDiscs = [...hostileDiscs, ...dynamicPropDiscs];
    if (conditionalDiscs.length === 0) continue;

    let decoded: DecodedWalkGrid;
    try {
      decoded = decodeWalkGrid(splat.walkGrid);
    } catch {
      continue;
    }

    const permCells = stampWalkGridDiscs(decoded, decoded.cells, permanentDiscs);
    const allConditionalCells = stampWalkGridDiscs(decoded, permCells, conditionalDiscs);
    const startPoses = collectRoomWalkGridStartPoses(splat, decoded);
    const seenChokepointKeys = new Set<string>();

    const discClearFlag = (d: WalkGridDisc): string =>
      d.kind === 'prop' ? `__cw_prop_clear:${room.id}:${d.id}` : `defeated:${d.entityId ?? d.id}`;

    for (const sp of startPoses) {
      const baseStart = findNearestUnblockedCell(decoded, decoded.cells, sp.x, sp.z, 1.5);
      // Unwalkable spawnPose / entryPose is reported by Pass 5 (WALKGRID_UNWALKABLE_POSE) for every room with a WalkGrid
      if (!baseStart) continue;

      const startIdx = baseStart[1] * decoded.width + baseStart[0];
      if (permCells[startIdx] === WALK_CELL_BLOCKED) continue; // Permanent non-hostile overlap reported in Pass 5

      // Check if any hostile or initial dynamic prop barrier directly overlaps this start pose
      let anySpawnOverlap = false;
      for (const cd of conditionalDiscs) {
        if (doesDiscBlockCell(decoded, cd, baseStart[0], baseStart[1])) {
          anySpawnOverlap = true;
          if (cd.kind === 'occupant') {
            spawnOverlapFindings.push({
              code: 'UNRESOLVABLE_HOSTILE_CHOKEPOINT',
              severity: 'error',
              roomId: room.id,
              occupantId: cd.id,
              message: `Solid hostile "${cd.id}" in "${room.name}" overlaps ${sp.kind === 'spawn' ? 'the room spawnPose' : sp.label} on the WalkGrid, trapping the player on entry.`,
            });
          } else {
            spawnOverlapFindings.push({
              code: 'OCCUPANT_BLOCKS_WALKGRID_PATH',
              severity: 'error',
              roomId: room.id,
              interactableId: cd.id,
              message: `Dynamic prop barrier "${cd.id}" in "${room.name}" overlaps ${sp.kind === 'spawn' ? 'the room spawnPose' : sp.label} on the WalkGrid in its initial state, trapping the player on entry.`,
            });
          }
        }
      }
      if (anySpawnOverlap) continue;

      const permVisited = runWalkGridBfsFromCell(decoded, permCells, baseStart[0], baseStart[1]);
      const allConditionalVisited = runWalkGridBfsFromCell(
        decoded,
        allConditionalCells,
        baseStart[0],
        baseStart[1],
      );

      // Precompute single-disc BFS maps lazily when any portal/hotspot/occupant/entryPose is conditionally blocked
      let perDiscVisited: Map<string, Uint8Array> | null = null;
      const getPerDiscVisited = (): Map<string, Uint8Array> => {
        if (perDiscVisited) return perDiscVisited;
        perDiscVisited = new Map();
        for (const cd of conditionalDiscs) {
          const c = stampWalkGridDiscs(decoded, permCells, [cd]);
          perDiscVisited.set(`${cd.kind}:${cd.id}`, runWalkGridBfsFromCell(decoded, c, baseStart[0], baseStart[1]));
        }
        return perDiscVisited;
      };

      const resolveBlockingClauses = (
        x: number,
        z: number,
        reachR: number,
        excludeSelfKey?: string,
      ): { clauses: string[][]; primaryId: string; blockerKind: 'hostile' | 'prop' } => {
        const clauses: string[][] = [];
        let primaryId = conditionalDiscs[0]!.id;
        let blockerKind: 'hostile' | 'prop' = conditionalDiscs[0]!.kind === 'prop' ? 'prop' : 'hostile';
        const singleMap = getPerDiscVisited();
        const eligible = conditionalDiscs.filter((cd) => `${cd.kind}:${cd.id}` !== excludeSelfKey);
        for (const cd of eligible) {
          const vis = singleMap.get(`${cd.kind}:${cd.id}`)!;
          if (!hasReachableCellNear(decoded, vis, x, z, reachR)) {
            if (clauses.length === 0) {
              primaryId = cd.id;
              blockerKind = cd.kind === 'prop' ? 'prop' : 'hostile';
            }
            clauses.push([discClearFlag(cd)]);
          }
        }
        if (clauses.length === 0 && eligible.length > 0) {
          // Parallel wall of 2+ conditional blockers side-by-side: clearing ANY member of the wall opens a gap
          primaryId = eligible[0]!.id;
          blockerKind = eligible[0]!.kind === 'prop' ? 'prop' : 'hostile';
          clauses.push(eligible.map((cd) => discClearFlag(cd)));
        }
        return { clauses, primaryId, blockerKind };
      };

      const recordChokepoint = (
        targetKind: 'portal' | 'hotspot' | 'entryPose' | 'occupant',
        targetId: string,
        primaryBlockerOccupantId: string,
        blockerKind: 'hostile' | 'prop',
        clauses: string[][],
      ): void => {
        if (clauses.length === 0) return;
        const clausesSig = clauses.map((c) => c.join('|')).join('&&');
        const dedupeKey = `${room.id}:${targetKind}:${targetId}:${clausesSig}`;
        if (seenChokepointKeys.has(dedupeKey)) return;
        seenChokepointKeys.add(dedupeKey);
        chokepoints.push({
          roomId: room.id,
          roomName: room.name,
          targetKind,
          targetId,
          primaryBlockerOccupantId,
          blockerKind,
          clauses,
        });
      };

      for (const [exitId, portal] of Object.entries(splat.portalAnchors ?? {}).sort(([a], [b]) => cmpUtf16(a, b))) {
        const reachR = Math.max(0.45, portal.triggerRadiusMeters ?? 0.75);
        if (
          hasReachableCellNear(decoded, permVisited, portal.position[0], portal.position[2], reachR) &&
          !hasReachableCellNear(decoded, allConditionalVisited, portal.position[0], portal.position[2], reachR)
        ) {
          const { clauses, primaryId, blockerKind } = resolveBlockingClauses(portal.position[0], portal.position[2], reachR);
          mergeFlagClauses(exitClauses, `${room.id}:${exitId}`, clauses);
          recordChokepoint('portal', exitId, primaryId, blockerKind, clauses);
        }
      }

      for (const [iaId, hotspot] of Object.entries(splat.hotspotAnchors ?? {}).sort(([a], [b]) => cmpUtf16(a, b))) {
        const reachR = 1.25;
        const selfKey = `prop:${iaId}`;
        const otherCondDiscs = conditionalDiscs.filter((cd) => `${cd.kind}:${cd.id}` !== selfKey);
        if (otherCondDiscs.length === 0) continue;
        const checkVisited =
          otherCondDiscs.length === conditionalDiscs.length
            ? allConditionalVisited
            : runWalkGridBfsFromCell(
                decoded,
                stampWalkGridDiscs(decoded, permCells, otherCondDiscs),
                baseStart[0],
                baseStart[1],
              );
        if (
          hasReachableCellNear(decoded, permVisited, hotspot.position[0], hotspot.position[2], reachR) &&
          !hasReachableCellNear(decoded, checkVisited, hotspot.position[0], hotspot.position[2], reachR)
        ) {
          const { clauses, primaryId, blockerKind } = resolveBlockingClauses(
            hotspot.position[0],
            hotspot.position[2],
            reachR,
            selfKey,
          );
          mergeFlagClauses(hotspotClauses, `${room.id}:${iaId}`, clauses);
          recordChokepoint('hotspot', iaId, primaryId, blockerKind, clauses);
        }
      }

      for (const [occId, occAnchor] of Object.entries(splat.occupantAnchors ?? {}).sort(([a], [b]) => cmpUtf16(a, b))) {
        const reachR = Math.max(0.6, occAnchor.interactRadiusMeters ?? 1.8);
        const selfKey = `occupant:${occId}`;
        const otherCondDiscs = conditionalDiscs.filter((cd) => `${cd.kind}:${cd.id}` !== selfKey);
        if (otherCondDiscs.length === 0) continue;
        const checkVisited =
          otherCondDiscs.length === conditionalDiscs.length
            ? allConditionalVisited
            : runWalkGridBfsFromCell(
                decoded,
                stampWalkGridDiscs(decoded, permCells, otherCondDiscs),
                baseStart[0],
                baseStart[1],
              );
        if (
          hasReachableCellNear(decoded, permVisited, occAnchor.position[0], occAnchor.position[2], reachR) &&
          !hasReachableCellNear(decoded, checkVisited, occAnchor.position[0], occAnchor.position[2], reachR)
        ) {
          const { clauses, primaryId, blockerKind } = resolveBlockingClauses(
            occAnchor.position[0],
            occAnchor.position[2],
            reachR,
            selfKey,
          );
          mergeFlagClauses(occupantClauses, `${room.id}:${occId}`, clauses);
          recordChokepoint('occupant', occId, primaryId, blockerKind, clauses);
        }
      }

      if (sp.kind === 'spawn') {
        for (const [fromId, pose] of Object.entries(splat.entryPoses ?? {}).sort(([a], [b]) => cmpUtf16(a, b))) {
          if (
            hasReachableCellNear(decoded, permVisited, pose.position[0], pose.position[2], 0.45) &&
            !hasReachableCellNear(decoded, allConditionalVisited, pose.position[0], pose.position[2], 0.45)
          ) {
            const { clauses, primaryId, blockerKind } = resolveBlockingClauses(pose.position[0], pose.position[2], 0.45);
            recordChokepoint('entryPose', fromId, primaryId, blockerKind, clauses);
          }
        }
      }
    }
  }

  return { exitClauses, hotspotClauses, occupantClauses, chokepoints, spawnOverlapFindings };
}

function auditRoomWalkGridOccupants(
  room: RoomNode,
  reachablePropStates: ReadonlyMap<string, ReadonlySet<string>>,
  findings: TownAuditFinding[],
): void {
  const splat = room.neural.bakedSplat;
  if (!splat?.walkGrid) return;

  const occById = new Map(room.occupants.map((o) => [o.id, o]));
  const solidDiscs: WalkGridDisc[] = [];

  if (splat.occupantAnchors) {
    for (const [id, anchor] of Object.entries(splat.occupantAnchors).sort(([a], [b]) => cmpUtf16(a, b))) {
      // Hostiles are conditional obstacles checked via Horn preconditions + UNRESOLVABLE_HOSTILE_CHOKEPOINT
      if (occById.get(id)?.role === 'hostile') continue;
      if (anchor.solid !== false && (anchor.collisionRadiusMeters ?? 0.3) > 0) {
        solidDiscs.push({
          id,
          kind: 'occupant',
          x: anchor.position[0],
          z: anchor.position[2],
          radiusMeters: anchor.collisionRadiusMeters ?? 0.3,
        });
      }
    }
  }

  solidDiscs.push(...collectAlwaysSolidPropDiscs(room, reachablePropStates));

  let decoded: DecodedWalkGrid;
  try {
    decoded = decodeWalkGrid(splat.walkGrid);
  } catch {
    return;
  }

  // Stamp blocked discs (obstacle collisionRadiusMeters + player 0.22 m capsule) on a scratch copy when present
  const scratchCells =
    solidDiscs.length > 0 ? stampWalkGridDiscs(decoded, decoded.cells, solidDiscs) : decoded.cells;

  const startPoses = collectRoomWalkGridStartPoses(splat, decoded);
  const startCells = new Map<string, [number, number] | null>();
  const unwalkableEntryIds = new Set<string>();

  for (const sp of startPoses) {
    const cell = findNearestUnblockedCell(decoded, decoded.cells, sp.x, sp.z, 1.5);
    startCells.set(sp.key, cell);
    if (!cell) {
      if (sp.entryFromId) unwalkableEntryIds.add(sp.entryFromId);
      findings.push({
        code: 'WALKGRID_UNWALKABLE_POSE',
        severity: 'error',
        roomId: room.id,
        message:
          sp.kind === 'spawn'
            ? `Room "${room.name}" spawnPose has no walkable WalkGrid cell within 1.5 m, trapping the player on spawn.`
            : `Room "${room.name}" ${sp.label} has no walkable WalkGrid cell within 1.5 m, trapping the player on entry.`,
      });
    }
  }

  const sortedPortals = Object.entries(splat.portalAnchors ?? {}).sort(([a], [b]) => cmpUtf16(a, b));
  const sortedEntries = Object.entries(splat.entryPoses ?? {}).sort(([a], [b]) => cmpUtf16(a, b));
  const sortedHotspots = Object.entries(splat.hotspotAnchors ?? {}).sort(([a], [b]) => cmpUtf16(a, b));
  const sortedOccupants = Object.entries(splat.occupantAnchors ?? {}).sort(([a], [b]) => cmpUtf16(a, b));

  for (const sp of startPoses) {
    const baseStart = startCells.get(sp.key);
    if (!baseStart) continue;

    // Baseline reachability BEFORE stamping solid occupants/props
    const baselineVisited = runWalkGridBfsFromCell(decoded, decoded.cells, baseStart[0], baseStart[1]);

    // If the start pose itself was buried inside a solid obstacle's collision footprint, attribute to the exact overlapping disc(s)
    const startIdx = baseStart[1] * decoded.width + baseStart[0];
    let startBuried = false;
    if (solidDiscs.length > 0 && scratchCells[startIdx] === WALK_CELL_BLOCKED) {
      startBuried = true;
      const overlappingDiscs = solidDiscs.filter((disc) =>
        doesDiscBlockCell(decoded, disc, baseStart[0], baseStart[1]),
      );
      const attributed = overlappingDiscs.length > 0 ? overlappingDiscs : [solidDiscs[0]!];
      for (const disc of attributed) {
        findings.push({
          code: 'OCCUPANT_BLOCKS_WALKGRID_PATH',
          severity: 'error',
          roomId: room.id,
          ...(disc.kind === 'occupant' ? { occupantId: disc.id } : { interactableId: disc.id }),
          message: `Solid ${disc.kind} "${disc.id}" in "${room.name}" overlaps ${sp.kind === 'spawn' ? 'the room spawnPose' : sp.label} on the WalkGrid, trapping the player on entry.`,
        });
      }
    }

    const stampedVisited =
      startBuried
        ? null
        : solidDiscs.length > 0
          ? runWalkGridBfsFromCell(decoded, scratchCells, baseStart[0], baseStart[1])
          : baselineVisited;

    // Check every portalAnchor
    for (const [exitId, portal] of sortedPortals) {
      const reachR = Math.max(0.45, portal.triggerRadiusMeters ?? 0.75);
      const rawReachable = hasReachableCellNear(decoded, baselineVisited, portal.position[0], portal.position[2], reachR);
      if (!rawReachable) {
        findings.push({
          code: 'WALKGRID_PATH_UNREACHABLE',
          severity: 'error',
          roomId: room.id,
          exitId,
          message: `WalkGrid in "${room.name}" has no walkable path from ${sp.label} to portal "${exitId}".`,
        });
      } else if (
        stampedVisited &&
        solidDiscs.length > 0 &&
        !hasReachableCellNear(decoded, stampedVisited, portal.position[0], portal.position[2], reachR)
      ) {
        findings.push({
          code: 'OCCUPANT_BLOCKS_WALKGRID_PATH',
          severity: 'error',
          roomId: room.id,
          exitId,
          message: `Solid occupant(s) in "${room.name}" block WalkGrid pathing from ${sp.label} to portal "${exitId}".`,
        });
      }
    }

    // Check every entryPose from spawnPose (skip entryPoses already flagged as WALKGRID_UNWALKABLE_POSE)
    if (sp.kind === 'spawn') {
      for (const [fromId, pose] of sortedEntries) {
        if (unwalkableEntryIds.has(fromId)) continue;
        const rawReachable = hasReachableCellNear(decoded, baselineVisited, pose.position[0], pose.position[2], 0.45);
        if (!rawReachable) {
          findings.push({
            code: 'WALKGRID_PATH_UNREACHABLE',
            severity: 'error',
            roomId: room.id,
            message: `WalkGrid in "${room.name}" has no walkable path between spawnPose and entryPose "${fromId}".`,
          });
        } else if (
          stampedVisited &&
          solidDiscs.length > 0 &&
          !hasReachableCellNear(decoded, stampedVisited, pose.position[0], pose.position[2], 0.45)
        ) {
          findings.push({
            code: 'OCCUPANT_BLOCKS_WALKGRID_PATH',
            severity: 'error',
            roomId: room.id,
            message: `Solid occupant(s) in "${room.name}" block WalkGrid pathing between spawnPose and entryPose "${fromId}".`,
          });
        }
      }
    }

    // Check every hotspotAnchor
    for (const [iaId, hotspot] of sortedHotspots) {
      const reachR = 1.25;
      const rawReachable = hasReachableCellNear(decoded, baselineVisited, hotspot.position[0], hotspot.position[2], reachR);
      if (!rawReachable) {
        findings.push({
          code: 'WALKGRID_PATH_UNREACHABLE',
          severity: 'error',
          roomId: room.id,
          interactableId: iaId,
          message: `WalkGrid in "${room.name}" has no walkable path from ${sp.label} to hotspot "${iaId}".`,
        });
      } else if (
        stampedVisited &&
        solidDiscs.length > 0 &&
        !hasReachableCellNear(decoded, stampedVisited, hotspot.position[0], hotspot.position[2], reachR)
      ) {
        findings.push({
          code: 'OCCUPANT_BLOCKS_WALKGRID_PATH',
          severity: 'error',
          roomId: room.id,
          interactableId: iaId,
          message: `Solid occupant(s) in "${room.name}" block WalkGrid pathing from ${sp.label} to hotspot "${iaId}".`,
        });
      }
    }

    // Check every occupantAnchor (2b47ad7d: ensure NPCs are reachable on the WalkGrid within interactRadiusMeters)
    for (const [occId, occAnchor] of sortedOccupants) {
      const reachR = Math.max(0.6, occAnchor.interactRadiusMeters ?? 1.8);
      const rawReachable = hasReachableCellNear(
        decoded,
        baselineVisited,
        occAnchor.position[0],
        occAnchor.position[2],
        reachR,
      );
      if (!rawReachable) {
        findings.push({
          code: 'WALKGRID_PATH_UNREACHABLE',
          severity: 'error',
          roomId: room.id,
          occupantId: occId,
          message: `WalkGrid in "${room.name}" has no walkable path from ${sp.label} to occupant "${occId}".`,
        });
      } else if (!startBuried && solidDiscs.length > 0) {
        const otherDiscs = solidDiscs.filter((d) => !(d.kind === 'occupant' && d.id === occId));
        if (otherDiscs.length > 0) {
          const checkVisited =
            otherDiscs.length === solidDiscs.length && stampedVisited
              ? stampedVisited
              : runWalkGridBfsFromCell(
                  decoded,
                  stampWalkGridDiscs(decoded, decoded.cells, otherDiscs),
                  baseStart[0],
                  baseStart[1],
                );
          if (!hasReachableCellNear(decoded, checkVisited, occAnchor.position[0], occAnchor.position[2], reachR)) {
            findings.push({
              code: 'OCCUPANT_BLOCKS_WALKGRID_PATH',
              severity: 'error',
              roomId: room.id,
              occupantId: occId,
              message: `Solid occupant(s) or prop(s) in "${room.name}" block WalkGrid pathing from ${sp.label} to occupant "${occId}".`,
            });
          }
        }
      }
    }
  }
}

/**
 * Runs the 5-pass polynomial Living Worlds & discovery-flag reachability auditor starting from
 * `project.startingRoomId`:
 * 1. Optimistic monotone fixpoint over rooms, flags, bounded item supplies, prop machines, dialogues, & quests.
 * 2. Pessimistic-RNG ("Murphy's Law") fixpoint flagging non-retryable skill checks gating progression.
 * 3. Per-choice XOR ablation over one-way branching dialogues catching conjunctive mutex soft-locks & dead-ends.
 * 4. Tarjan SCC analysis on prop state machines catching irreversible dead-end sinks.
 * 5. Scratch 10 cm `WalkGrid` flood-fill with `0.30 m` occupant collision discs (+ `0.22 m` player capsule).
 */
export function auditTownReachability(project: AuditTownProjectInput): TownReachabilityAudit {
  const roomById = new Map(project.rooms.map((r) => [r.id, r]));
  const dialogueById = new Map((project.rpg?.dialogues ?? []).map((d) => [d.id, d]));
  const findings: TownAuditFinding[] = [];

  // 0. Plain graph BFS ignoring all flag locks (distinguishes DISCONNECTED_ROOM vs CIRCULAR_FLAG_SOFTLOCK)
  const graphReachable = new Set<string>();
  if (roomById.has(project.startingRoomId)) {
    const queue: string[] = [project.startingRoomId];
    graphReachable.add(project.startingRoomId);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const ex of project.exits) {
        if (ex.fromRoomId === cur && roomById.has(ex.toRoomId) && !graphReachable.has(ex.toRoomId)) {
          graphReachable.add(ex.toRoomId);
          queue.push(ex.toRoomId);
        } else if (
          ex.bidirectional &&
          ex.toRoomId === cur &&
          roomById.has(ex.fromRoomId) &&
          !graphReachable.has(ex.fromRoomId)
        ) {
          graphReachable.add(ex.fromRoomId);
          queue.push(ex.fromRoomId);
        }
      }
    }
  }

  // 1. Global producer/consumer indices + structural anchor/dialogue reference checks
  const allProducedFlags = new Set<string>();
  const implicitCombatFlags = new Set<string>();
  const allConsumedFlags = new Set<string>();
  const allConsumedItems = new Set<string>();
  const globalItemSupply = new Map<string, ItemSupplyValue>();
  let hasNonRetryableSkillCheck = false;

  for (const fl of project.rpg?.startingFlags ?? []) {
    const f = fl.trim();
    if (f) allProducedFlags.add(f);
  }
  const auditItemDefById = new Map<string, RpgItemDefinition>(
    (project.rpg?.items ?? []).map((it) => [it.id, it]),
  );
  const addGlobalSupply = (itemId: string, amount: ItemSupplyValue): void => {
    const isUnique = auditItemDefById.get(itemId)?.unique === true;
    globalItemSupply.set(itemId, isUnique ? 1 : addSupplyValue(globalItemSupply.get(itemId), amount));
  };
  for (const item of project.rpg?.startingInventory ?? []) {
    const id = item.trim();
    if (id) addGlobalSupply(id, 1);
  }
  for (const itemDef of project.rpg?.items ?? []) {
    if (itemDef.initialSupply !== undefined && (itemDef.initialSupply === 'inf' || itemDef.initialSupply > 0)) {
      addGlobalSupply(itemDef.id, itemDef.initialSupply);
    }
    const usableFlag = itemDef.usable?.setsFlag?.trim();
    if (usableFlag) allProducedFlags.add(usableFlag);
    const usableGlobal = itemDef.usable?.addGlobal?.key?.trim();
    if (usableGlobal && (itemDef.usable?.addGlobal?.delta ?? 0) > 0) {
      allProducedFlags.add(usableGlobal);
    }
  }

  for (const room of project.rooms) {
    const iaIds = new Set(room.interactables.map((i) => i.id));
    const occIds = new Set(room.occupants.map((o) => o.id));
    const hotspotAnchors = room.neural.bakedSplat?.hotspotAnchors;
    const occupantAnchors = room.neural.bakedSplat?.occupantAnchors;

    for (const occ of room.occupants) {
      const entityId = occ.engineEntityId ?? occ.id;
      if (occ.role === 'hostile') {
        allProducedFlags.add(`defeated:${entityId}`);
        allProducedFlags.add(`pacified:${entityId}`);
        allProducedFlags.add(`slain:${entityId}`);
        implicitCombatFlags.add(`defeated:${entityId}`);
        implicitCombatFlags.add(`pacified:${entityId}`);
        implicitCombatFlags.add(`slain:${entityId}`);
        if (occ.id !== entityId) {
          allProducedFlags.add(`defeated:${occ.id}`);
          allProducedFlags.add(`pacified:${occ.id}`);
          allProducedFlags.add(`slain:${occ.id}`);
          implicitCombatFlags.add(`defeated:${occ.id}`);
          implicitCombatFlags.add(`pacified:${occ.id}`);
          implicitCombatFlags.add(`slain:${occ.id}`);
        }
        const defFlag = occ.defeatSetsFlag?.trim();
        if (defFlag) allProducedFlags.add(defFlag);
        for (const loot of occ.lootItemIds ?? []) {
          const cleanLoot = loot.trim();
          if (cleanLoot) globalItemSupply.set(cleanLoot, addSupplyValue(globalItemSupply.get(cleanLoot), 1));
        }
      }
      const dlgId = occ.dialogueId?.trim();
      if (dlgId && !dialogueById.has(dlgId)) {
        findings.push({
          code: 'MISSING_DIALOGUE_REF',
          severity: 'error',
          roomId: room.id,
          occupantId: occ.id,
          dialogueId: dlgId,
          message: `Occupant "${occ.name}" in "${room.name}" references missing dialogue "${dlgId}".`,
        });
      }
    }

    if (occupantAnchors) {
      for (const anchorKey of Object.keys(occupantAnchors).sort()) {
        const anchor = occupantAnchors[anchorKey]!;
        if (!occIds.has(anchorKey)) {
          findings.push({
            code: 'ORPHAN_OCCUPANT_ANCHOR',
            severity: 'warning',
            roomId: room.id,
            occupantId: anchorKey,
            message: `Room "${room.name}" has a 3D occupant anchor for missing occupant "${anchorKey}".`,
          });
        }
        const anchorDlgId = anchor.dialogueId?.trim();
        if (anchorDlgId && !dialogueById.has(anchorDlgId)) {
          findings.push({
            code: 'MISSING_DIALOGUE_REF',
            severity: 'error',
            roomId: room.id,
            occupantId: anchorKey,
            dialogueId: anchorDlgId,
            message: `3D occupant anchor "${anchorKey}" in "${room.name}" references missing dialogue "${anchorDlgId}".`,
          });
        }
      }
    }

    for (const ia of room.interactables) {
      const setFlag = ia.setsFlag?.trim();
      const reqFlag = ia.requiresFlag?.trim();
      if (setFlag) allProducedFlags.add(setFlag);
      if (reqFlag) allConsumedFlags.add(reqFlag);

      const anchor = hotspotAnchors?.[ia.id];
      const trig = anchor?.rpgTrigger;
      if (trig) {
        if (trig.dialogueId?.trim() && !dialogueById.has(trig.dialogueId.trim())) {
          findings.push({
            code: 'MISSING_DIALOGUE_REF',
            severity: 'error',
            roomId: room.id,
            interactableId: ia.id,
            dialogueId: trig.dialogueId.trim(),
            message: `Hotspot "${ia.name}" in "${room.name}" references missing dialogue "${trig.dialogueId.trim()}".`,
          });
        }
        for (const gItem of trig.grantsItems ?? []) {
          const id = gItem.trim();
          if (id) globalItemSupply.set(id, addSupplyValue(globalItemSupply.get(id), 1));
        }
        for (const rItem of [...(trig.requiresItems ?? []), ...(trig.consumesItems ?? [])]) {
          const id = rItem.trim();
          if (id) allConsumedItems.add(id);
        }
      }

      // PROP_INVALID_REF: spriteLayerIndex >= frameCount, non-divisible strip width, broken state refs
      if (anchor?.standeeVisual && anchor.standeeVisual.widthPx % anchor.standeeVisual.frameCount !== 0) {
        findings.push({
          code: 'PROP_INVALID_REF',
          severity: 'error',
          roomId: room.id,
          interactableId: ia.id,
          message: `Hotspot "${ia.name}" in "${room.name}" has standeeVisual widthPx (${anchor.standeeVisual.widthPx}) not divisible by frameCount (${anchor.standeeVisual.frameCount}).`,
        });
      }

      const pm = anchor?.propMachine;
      if (pm) {
        const pmStateIds = new Set(pm.states.map((s) => s.id));
        if (!pmStateIds.has(pm.initialState)) {
          findings.push({
            code: 'PROP_INVALID_REF',
            severity: 'error',
            roomId: room.id,
            interactableId: ia.id,
            stateId: pm.initialState,
            message: `Prop "${ia.name}" in "${room.name}" references missing initialState "${pm.initialState}".`,
          });
        }
        for (const st of pm.states) {
          const effVis = st.standeeVisual ?? anchor?.standeeVisual;
          if (st.standeeVisual && st.standeeVisual.widthPx % st.standeeVisual.frameCount !== 0) {
            findings.push({
              code: 'PROP_INVALID_REF',
              severity: 'error',
              roomId: room.id,
              interactableId: ia.id,
              stateId: st.id,
              message: `Prop "${ia.name}" state "${st.id}" has standeeVisual widthPx (${st.standeeVisual.widthPx}) not divisible by frameCount (${st.standeeVisual.frameCount}).`,
            });
          }
          if (st.spriteLayerIndex !== undefined) {
            if (!effVis) {
              findings.push({
                code: 'PROP_INVALID_REF',
                severity: 'error',
                roomId: room.id,
                interactableId: ia.id,
                stateId: st.id,
                message: `Prop "${ia.name}" state "${st.id}" specifies spriteLayerIndex ${st.spriteLayerIndex} without any standeeVisual.`,
              });
            } else if (st.spriteLayerIndex >= effVis.frameCount) {
              findings.push({
                code: 'PROP_INVALID_REF',
                severity: 'error',
                roomId: room.id,
                interactableId: ia.id,
                stateId: st.id,
                message: `Prop "${ia.name}" state "${st.id}" specifies spriteLayerIndex ${st.spriteLayerIndex} >= frameCount (${effVis.frameCount}).`,
              });
            }
          }
        }
        for (const tr of pm.transitions) {
          if (!pmStateIds.has(tr.fromState)) {
            findings.push({
              code: 'PROP_INVALID_REF',
              severity: 'error',
              roomId: room.id,
              interactableId: ia.id,
              stateId: tr.fromState,
              message: `Prop "${ia.name}" transition "${tr.id}" references missing fromState "${tr.fromState}".`,
            });
          }
          if (!pmStateIds.has(tr.toState)) {
            findings.push({
              code: 'PROP_INVALID_REF',
              severity: 'error',
              roomId: room.id,
              interactableId: ia.id,
              stateId: tr.toState,
              message: `Prop "${ia.name}" transition "${tr.id}" references missing toState "${tr.toState}".`,
            });
          }
          const failTarget = tr.toStateOnFail ?? tr.skillCheck?.toStateOnFail ?? tr.skillCheck?.failState;
          if (failTarget && !pmStateIds.has(failTarget)) {
            findings.push({
              code: 'PROP_INVALID_REF',
              severity: 'error',
              roomId: room.id,
              interactableId: ia.id,
              stateId: failTarget,
              message: `Prop "${ia.name}" transition "${tr.id}" references missing fail state "${failTarget}".`,
            });
          }
          for (const f of tr.requiresFlags ?? []) {
            if (f.trim()) allConsumedFlags.add(f.trim());
          }
          for (const f of tr.setsFlags ?? []) {
            if (f.trim()) allProducedFlags.add(f.trim());
          }
          for (const f of tr.skillCheck?.failSetsFlags ?? []) {
            if (f.trim()) allProducedFlags.add(f.trim());
          }
          for (const gItem of tr.grantsItems ?? []) {
            const id = gItem.trim();
            if (id) globalItemSupply.set(id, addSupplyValue(globalItemSupply.get(id), 1));
          }
          for (const rItem of [...(tr.requiresItems ?? []), ...(tr.consumesItems ?? [])]) {
            const id = rItem.trim();
            if (id) allConsumedItems.add(id);
          }
          if (tr.skillCheck && !tr.skillCheck.retryable) {
            hasNonRetryableSkillCheck = true;
          }
        }
      }
    }

    if (hotspotAnchors) {
      for (const anchorKey of Object.keys(hotspotAnchors).sort()) {
        if (!iaIds.has(anchorKey)) {
          findings.push({
            code: 'ORPHAN_HOTSPOT_ANCHOR',
            severity: 'warning',
            roomId: room.id,
            interactableId: anchorKey,
            message: `Room "${room.name}" has a 3D hotspot anchor for missing interactable "${anchorKey}".`,
          });
        }
      }
    }
  }

  for (const ex of project.exits) {
    const reqFlag = ex.requiresFlag?.trim();
    if (reqFlag) allConsumedFlags.add(reqFlag);
  }

  for (const dlg of project.rpg?.dialogues ?? []) {
    for (const node of Object.values(dlg.nodes)) {
      if (Array.isArray(node.text)) {
        for (const block of node.text) {
          const tr = extractConditionRequirements(block.condition);
          for (const f of tr.flags) allConsumedFlags.add(f);
          for (const itemId of tr.items.keys()) allConsumedItems.add(itemId);
        }
      }
      const nd = extractEffectsDelta(node.effects);
      for (const f of nd.setsFlags) allProducedFlags.add(f);
      for (const g of nd.grantsItems) {
        globalItemSupply.set(g.itemId, addSupplyValue(globalItemSupply.get(g.itemId), g.amount));
      }
      for (const choice of node.choices ?? []) {
        const cr = extractConditionRequirements(choice.condition);
        for (const f of cr.flags) allConsumedFlags.add(f);
        for (const itemId of cr.items.keys()) allConsumedItems.add(itemId);
        const cd = extractEffectsDelta(choice.effects);
        for (const f of cd.setsFlags) allProducedFlags.add(f);
        for (const itemId of cd.consumesItems.keys()) allConsumedItems.add(itemId);
        for (const g of cd.grantsItems) {
          addGlobalSupply(g.itemId, g.amount);
        }
        for (const swap of cd.barterSwaps) {
          const isSelfGuarded = cr.negatedFlags.some((fl) => cd.setsFlags.includes(fl));
          const maxStock = auditItemDefById.get(swap.giveItemId)?.unique
            ? 1
            : choice.maxPurchases ?? (isSelfGuarded ? 1 : Number.POSITIVE_INFINITY);
          if (maxStock === Number.POSITIVE_INFINITY) {
            addGlobalSupply(swap.giveItemId, 'inf');
          } else {
            addGlobalSupply(swap.giveItemId, maxStock * swap.giveCount);
          }
        }
        for (const f of choice.skillCheck?.failSetsFlags ?? []) {
          if (f.trim()) allProducedFlags.add(f.trim());
        }
        if (choice.skillCheck && !choice.skillCheck.retryable) {
          hasNonRetryableSkillCheck = true;
        }
      }
    }
  }

  const KNOWN_QUEST_COND_TYPES = new Set([
    'has-flag',
    'flag-set',
    'not-flag',
    'missing-flag',
    'has-global',
    'zone-flag',
    'zone-state',
    'global-equals',
    'global-set',
    'has-item',
    'inventory-has',
    'requires-item',
    'item-acquired',
    'zone-entered',
    'in-zone',
    'visited-room',
    'prop-state',
    'prop-state-equals',
    'prop-state-changed',
    'entity-defeated',
    'hostile-defeated',
    'payload-equals',
    'payload-entity-has-tag',
  ]);

  const validateQuestTriggerRefs = (
    questId: string,
    stageId: string | undefined,
    tr: NonNullable<RpgQuestDefinition['triggers']>[number],
    hasFailStage: boolean,
  ): void => {
    const cr = extractConditionRequirements(tr.condition);
    for (const f of cr.flags) allConsumedFlags.add(f);
    for (const itemId of cr.items.keys()) allConsumedItems.add(itemId);
    const ed = extractEffectsDelta([tr.effect]);
    for (const f of ed.setsFlags) allProducedFlags.add(f);
    for (const itemId of ed.consumesItems.keys()) allConsumedItems.add(itemId);
    for (const g of ed.grantsItems) {
      globalItemSupply.set(g.itemId, addSupplyValue(globalItemSupply.get(g.itemId), g.amount));
    }

    if (tr.condition && !KNOWN_QUEST_COND_TYPES.has(tr.condition.type.trim().toLowerCase())) {
      findings.push({
        code: 'QUEST_INVALID_REF',
        severity: 'error',
        questId,
        ...(stageId ? { stageId } : {}),
        message: `Quest "${questId}" trigger on "${tr.event}" uses unsupported condition type "${tr.condition.type}".`,
      });
    }
    const ev = tr.event.trim().toLowerCase();
    const p = tr.params;
    if (ev === 'flag-set' || ev === 'charter.flag.set') {
      const fl = extractStringParam(p, ['flag', 'key', 'id']);
      if (fl) allConsumedFlags.add(fl);
    } else if (ev === 'item-acquired' || ev === 'item.acquired') {
      const itemId = extractStringParam(p, ['itemId', 'id', 'item']);
      if (itemId) allConsumedItems.add(itemId);
    } else if (ev === 'zone-entered' || ev === 'charter.zone.entered' || ev === 'world.zone.entered') {
      const rId = extractStringParam(p, ['roomId', 'zoneId', 'id']);
      if (rId && !roomById.has(rId)) {
        findings.push({
          code: 'QUEST_INVALID_REF',
          severity: 'error',
          questId,
          ...(stageId ? { stageId } : {}),
          roomId: rId,
          message: `Quest "${questId}" references missing room "${rId}" in "${tr.event}" trigger.`,
        });
      }
    } else if (ev === 'prop-state-changed' || ev === 'charter.prop.changed') {
      const explicitKey = extractStringParam(p, ['propKey']);
      let rId = extractStringParam(p, ['roomId']);
      let hId = extractStringParam(p, ['hotspotId', 'interactableId', 'propId']);
      if (explicitKey && (!rId || !hId)) {
        const colon = explicitKey.indexOf(':');
        if (colon > 0) {
          rId = rId ?? explicitKey.slice(0, colon);
          hId = hId ?? explicitKey.slice(colon + 1);
        }
      }
      const stId = extractStringParam(p, ['stateId', 'toState', 'state', 'value']);
      const roomObj = rId ? roomById.get(rId) : undefined;
      const pm = hId ? roomObj?.neural.bakedSplat?.hotspotAnchors?.[hId]?.propMachine : undefined;
      if ((rId && !roomObj) || (hId && !pm) || (stId && pm && !pm.states.some((s) => s.id === stId))) {
        findings.push({
          code: 'QUEST_INVALID_REF',
          severity: 'error',
          questId,
          ...(stageId ? { stageId } : {}),
          ...(rId ? { roomId: rId } : {}),
          ...(hId ? { interactableId: hId } : {}),
          ...(stId ? { stateId: stId } : {}),
          message: `Quest "${questId}" references missing prop/state "${rId ?? '?'}:${hId ?? '?'}=${stId ?? '?'}" in "${tr.event}" trigger.`,
        });
      }
    }

    if (stageId) {
      const effType = tr.effect?.type?.trim().toLowerCase() ?? 'advance';
      if (effType === 'fail' && !hasFailStage) {
        findings.push({
          code: 'QUEST_INVALID_REF',
          severity: 'error',
          questId,
          stageId,
          message: `Quest "${questId}" stage "${stageId}" has a "fail" trigger but no failStage defined.`,
        });
      }
      if (effType === 'progress') {
        const rawCount = tr.effect?.params?.count;
        if (typeof rawCount !== 'number' || !Number.isInteger(rawCount) || rawCount < 1) {
          findings.push({
            code: 'QUEST_INVALID_REF',
            severity: 'error',
            questId,
            stageId,
            message: `Quest "${questId}" stage "${stageId}" progress trigger requires integer params.count >= 1.`,
          });
        }
      }
    }
  };

  for (const quest of project.rpg?.quests ?? []) {
    const stageIds = new Set<string>();
    for (const st of quest.stages) {
      if (stageIds.has(st.id)) {
        findings.push({
          code: 'QUEST_INVALID_REF',
          severity: 'error',
          questId: quest.id,
          stageId: st.id,
          message: `Quest "${quest.name}" (${quest.id}) has duplicate stage ID "${st.id}".`,
        });
      }
      stageIds.add(st.id);
    }
    if (!quest.activeFromStart && (!quest.triggers || quest.triggers.length === 0)) {
      findings.push({
        code: 'QUEST_UNOFFERABLE',
        severity: 'error',
        questId: quest.id,
        message: `Quest "${quest.name}" (${quest.id}) has no offer trigger and activeFromStart is not true — it can never start.`,
      });
    }
    for (const tr of quest.triggers ?? []) {
      validateQuestTriggerRefs(quest.id, undefined, tr, false);
    }
    for (const st of quest.stages) {
      if (st.nextStage && !stageIds.has(st.nextStage)) {
        findings.push({
          code: 'QUEST_INVALID_REF',
          severity: 'error',
          questId: quest.id,
          stageId: st.id,
          message: `Quest "${quest.name}" (${quest.id}) stage "${st.id}" references missing nextStage "${st.nextStage}".`,
        });
      }
      if (st.failStage && !stageIds.has(st.failStage)) {
        findings.push({
          code: 'QUEST_INVALID_REF',
          severity: 'error',
          questId: quest.id,
          stageId: st.id,
          message: `Quest "${quest.name}" (${quest.id}) stage "${st.id}" references missing failStage "${st.failStage}".`,
        });
      }
      for (const tr of st.triggers ?? []) {
        validateQuestTriggerRefs(quest.id, st.id, tr, Boolean(st.failStage && stageIds.has(st.failStage)));
      }
    }
    for (const rw of quest.rewards ?? []) {
      const ed = extractEffectsDelta([{ type: rw.type, params: rw.params }]);
      for (const f of ed.setsFlags) allProducedFlags.add(f);
      for (const g of ed.grantsItems) {
        globalItemSupply.set(g.itemId, addSupplyValue(globalItemSupply.get(g.itemId), g.amount));
      }
    }
    for (const fc of quest.failConditions ?? []) {
      const fcr = extractConditionRequirements(fc);
      for (const f of fcr.flags) allConsumedFlags.add(f);
      for (const itemId of fcr.items.keys()) allConsumedItems.add(itemId);
      if (!KNOWN_QUEST_COND_TYPES.has(fc.type.trim().toLowerCase())) {
        findings.push({
          code: 'QUEST_INVALID_REF',
          severity: 'error',
          questId: quest.id,
          message: `Quest "${quest.name}" (${quest.id}) failCondition uses unsupported condition type "${fc.type}".`,
        });
      }
    }
  }

  // Phase 12 Check 3: Equipment requiredTags reachability against player tag pool
  const playerReachableTags = new Set<string>(['player']);
  for (const tag of project.rpg?.playerTags ?? []) {
    const clean = tag.trim();
    if (clean) playerReachableTags.add(clean);
  }
  for (const itemDef of project.rpg?.items ?? []) {
    const eq = getItemEquipSpec(itemDef);
    if (!eq || eq.requiredTags.length === 0) continue;
    const missingTags = eq.requiredTags.map((t) => t.trim()).filter((t) => t.length > 0 && !playerReachableTags.has(t));
    if (missingTags.length > 0) {
      findings.push({
        code: 'UNREACHABLE_EQUIPMENT_REQUIREMENT',
        severity: 'error',
        itemId: itemDef.id,
        message: `Equippable item "${itemDef.name}" (${itemDef.id}) requires player tag(s) [${missingTags.join(', ')}] that the player can never possess.`,
      });
    }
  }

  // Phase 12 Pre-Pass (Check 1): Conditional Hostile WalkGrid Chokepoints -> Horn clauses
  const hostileChokepoints = analyzeHostileWalkGridChokepoints(project);
  findings.push(...hostileChokepoints.spawnOverlapFindings);

  // Phase 12 Check 2a: Optimistic party capability helper
  const computeOptimisticPartyStats = (state: FixpointState): {
    maxHp: number;
    maxStamina: number;
    might: number;
    agility: number;
    will: number;
    healPool: number;
    companionEhp: number;
    companions: Array<{ might: number; agility: number }>;
    companionMaxSingleHit: number;
  } => {
    const base = project.rpg?.playerCombatStats;
    const baseMaxHp = base?.maxHp ?? 20;
    const baseMaxStamina = base?.maxStamina ?? 8;
    const baseMight = base?.might ?? 4;
    const baseAgility = base?.agility ?? 4;
    const baseWill = base?.will ?? 4;

    const bestSlotStat: Record<EquipmentSlotKey, { might: number; agility: number; will: number; maxHp: number; maxStamina: number }> = {
      weapon: { might: 0, agility: 0, will: 0, maxHp: 0, maxStamina: 0 },
      armor: { might: 0, agility: 0, will: 0, maxHp: 0, maxStamina: 0 },
      accessory: { might: 0, agility: 0, will: 0, maxHp: 0, maxStamina: 0 },
      tool: { might: 0, agility: 0, will: 0, maxHp: 0, maxStamina: 0 },
      trinket: { might: 0, agility: 0, will: 0, maxHp: 0, maxStamina: 0 },
    };

    let healPool = 0;
    for (const itemDef of project.rpg?.items ?? []) {
      if (!hasSufficientSupply(state.itemSupply, itemDef.id, 1)) continue;
      const eq = getItemEquipSpec(itemDef);
      if (eq) {
        const canEquip = eq.requiredTags.every((t) => !t.trim() || playerReachableTags.has(t.trim()));
        if (canEquip) {
          const slotBest = bestSlotStat[eq.slot];
          slotBest.might = Math.max(slotBest.might, eq.statModifiers.might ?? 0);
          slotBest.agility = Math.max(slotBest.agility, eq.statModifiers.agility ?? 0);
          slotBest.will = Math.max(slotBest.will, eq.statModifiers.will ?? 0);
          slotBest.maxHp = Math.max(slotBest.maxHp, eq.resourceModifiers.maxHp ?? 0);
          slotBest.maxStamina = Math.max(slotBest.maxStamina, eq.resourceModifiers.maxStamina ?? 0);
        }
      }
      const hpDelta = itemDef.usable?.resourceDeltas?.hp;
      if (typeof hpDelta === 'number' && hpDelta > 0) {
        const sup = state.itemSupply.get(itemDef.id);
        const count = sup === 'inf' ? 4 : typeof sup === 'number' ? Math.min(sup, 8) : 0;
        healPool += hpDelta * count;
      }
    }

    let addMight = 0;
    let addAgility = 0;
    let addWill = 0;
    let addMaxHp = 0;
    let addMaxStamina = 0;
    for (const slot of EQUIPMENT_SLOT_ORDER) {
      addMight += bestSlotStat[slot].might;
      addAgility += bestSlotStat[slot].agility;
      addWill += bestSlotStat[slot].will;
      addMaxHp += bestSlotStat[slot].maxHp;
      addMaxStamina += bestSlotStat[slot].maxStamina;
    }

    const optMaxHp = baseMaxHp + addMaxHp;
    const optMaxStamina = baseMaxStamina + addMaxStamina;
    const optMight = baseMight + addMight;
    const optAgility = baseAgility + addAgility;
    const optWill = baseWill + addWill;

    let companionEhp = 0;
    const companions: Array<{ might: number; agility: number }> = [];
    let companionMaxSingleHit = 0;
    for (const rId of state.reachableRooms) {
      const r = roomById.get(rId);
      if (!r) continue;
      for (const occ of r.occupants) {
        const ai = occ.aiProfile ?? (occ.role === 'companion' ? 'follower' : 'passive');
        if (occ.role === 'companion' || ai === 'follower') {
          const cHp = occ.combatStats?.maxHp ?? 14;
          const cMight = occ.combatStats?.might ?? 3;
          const cAgil = occ.combatStats?.agility ?? 3;
          companionEhp += Math.max(0, cHp);
          companionMaxSingleHit += Math.max(0, cMight);
          companions.push({ might: Math.max(0, cMight), agility: cAgil });
        }
      }
    }

    return {
      maxHp: optMaxHp,
      maxStamina: optMaxStamina,
      might: optMight,
      agility: optAgility,
      will: optWill,
      healPool: Math.min(healPool, Math.max(0, optMaxHp) * 2),
      companionEhp,
      companions,
      companionMaxSingleHit,
    };
  };

  // Pass 1: Staged optimistic monotone fixpoint gating hostile defeats by pre-encounter party stats
  // so gear and companions locked behind a hostile cannot unlock that hostile (bounded <= H + 1 rounds).
  const getImpossibleEncounterReasons = (
    occ: RoomOccupant,
    party: ReturnType<typeof computeOptimisticPartyStats>,
  ): string[] => {
    const hMaxHp = occ.combatStats?.maxHp ?? 18;
    const peakPartyHit = party.might + party.companionMaxSingleHit;
    const reasons: string[] = [];
    if (!Number.isFinite(hMaxHp) || hMaxHp <= 0) {
      reasons.push(`hostile maxHp is ${hMaxHp} (<= 0)`);
    }
    if (!Number.isFinite(party.maxHp) || party.maxHp <= 0) {
      reasons.push(`optimistic player maxHp is ${party.maxHp} (<= 0)`);
    }
    if (!Number.isFinite(party.maxStamina) || party.maxStamina <= 0) {
      reasons.push(`optimistic player maxStamina is ${party.maxStamina} (<= 0)`);
    }
    if (!Number.isFinite(peakPartyHit) || peakPartyHit <= 0) {
      reasons.push(`optimistic peak single-hit party damage is ${peakPartyHit} (<= 0)`);
    }
    return reasons;
  };

  const unbeatenHostileIds = new Set<string>();
  let totalHostileCount = 0;
  for (const room of project.rooms) {
    for (const occ of room.occupants) {
      if (occ.role === 'hostile') {
        totalHostileCount += 1;
        unbeatenHostileIds.add(occ.engineEntityId ?? occ.id);
        unbeatenHostileIds.add(occ.id);
      }
    }
  }

  let pass1: FixpointState;
  let finalStageParty: ReturnType<typeof computeOptimisticPartyStats>;
  let stageRound = 0;
  const maxStageRounds = totalHostileCount + 1;
  while (true) {
    pass1 = runReachabilityFixpoint(project, roomById, dialogueById, {
      pessimisticSkillChecks: false,
      impossibleHostileIds: unbeatenHostileIds.size > 0 ? unbeatenHostileIds : undefined,
      exitExtraRequiredFlagClauses: hostileChokepoints.exitClauses,
      hotspotExtraRequiredFlagClauses: hostileChokepoints.hotspotClauses,
      occupantExtraRequiredFlagClauses: hostileChokepoints.occupantClauses,
    });
    finalStageParty = computeOptimisticPartyStats(pass1);
    stageRound += 1;
    if (unbeatenHostileIds.size === 0 || stageRound >= maxStageRounds) break;

    let unlockedAny = false;
    for (const room of project.rooms) {
      if (!pass1.reachableRooms.has(room.id)) continue;
      for (const occ of room.occupants) {
        if (occ.role !== 'hostile') continue;
        const entityId = occ.engineEntityId ?? occ.id;
        if (!unbeatenHostileIds.has(entityId) && !unbeatenHostileIds.has(occ.id)) continue;
        if (getImpossibleEncounterReasons(occ, finalStageParty).length === 0) {
          unbeatenHostileIds.delete(entityId);
          unbeatenHostileIds.delete(occ.id);
          unlockedAny = true;
        }
      }
    }
    if (!unlockedAny) break;
  }

  const impossibleHostileIds = new Set<string>();
  for (const room of project.rooms) {
    if (!pass1.reachableRooms.has(room.id)) continue;
    for (const occ of room.occupants) {
      if (occ.role !== 'hostile') continue;
      const entityId = occ.engineEntityId ?? occ.id;
      if (!unbeatenHostileIds.has(entityId) && !unbeatenHostileIds.has(occ.id)) continue;
      const reasons = getImpossibleEncounterReasons(occ, finalStageParty);
      if (reasons.length > 0) {
        impossibleHostileIds.add(entityId);
        impossibleHostileIds.add(occ.id);
        findings.push({
          code: 'MATHEMATICALLY_IMPOSSIBLE_ENCOUNTER',
          severity: 'error',
          roomId: room.id,
          occupantId: occ.id,
          message: `Encounter with "${occ.name}" in "${room.name}" is mathematically impossible: ${reasons.join('; ')}.`,
        });
      }
    }
  }

  // Phase 12 Check 1 validation: Flag any conditional hostile or dynamic prop WalkGrid chokepoint whose clauses are NOT obtainable
  const chokepointBlockedRoomIds = new Set<string>();
  for (const cp of hostileChokepoints.chokepoints) {
    if (!pass1.reachableRooms.has(cp.roomId)) continue;
    if (!areFlagClausesSatisfied(cp.clauses, pass1.obtainableFlags, pass1.internalPropClearFlags)) {
      if (cp.blockerKind === 'prop') {
        findings.push({
          code: 'WALKGRID_PATH_UNREACHABLE',
          severity: 'error',
          roomId: cp.roomId,
          ...(cp.targetKind === 'portal' ? { exitId: cp.targetId } : {}),
          ...(cp.targetKind === 'hotspot' ? { interactableId: cp.targetId } : {}),
          ...(cp.targetKind === 'occupant' ? { occupantId: cp.targetId } : {}),
          message: `Dynamic prop barrier "${cp.primaryBlockerOccupantId}" in "${cp.roomName}" blocks WalkGrid pathing to ${cp.targetKind} "${cp.targetId}" and cannot be opened via reachable transitions.`,
        });
      } else {
        findings.push({
          code: 'UNRESOLVABLE_HOSTILE_CHOKEPOINT',
          severity: 'error',
          roomId: cp.roomId,
          occupantId: cp.primaryBlockerOccupantId,
          ...(cp.targetKind === 'portal' ? { exitId: cp.targetId } : {}),
          ...(cp.targetKind === 'hotspot' ? { interactableId: cp.targetId } : {}),
          message: `Solid hostile "${cp.primaryBlockerOccupantId}" in "${cp.roomName}" blocks WalkGrid pathing to ${cp.targetKind} "${cp.targetId}" and cannot be defeated or pacified.`,
        });
      }
      if (cp.targetKind === 'portal') {
        const ex = project.exits.find((e) => e.id === cp.targetId);
        if (ex) {
          if (ex.fromRoomId === cp.roomId) chokepointBlockedRoomIds.add(ex.toRoomId);
          else if (ex.bidirectional && ex.toRoomId === cp.roomId) chokepointBlockedRoomIds.add(ex.fromRoomId);
        }
      }
    }
  }

  // Classify flag lock errors (exits & interactables — identical to v0.9.0 behavior)
  for (const ex of project.exits) {
    const reqFlag = ex.requiresFlag?.trim();
    if (!reqFlag) continue;
    if (!allProducedFlags.has(reqFlag)) {
      findings.push({
        code: 'MISSING_FLAG_PRODUCER',
        severity: 'error',
        exitId: ex.id,
        roomId: ex.fromRoomId,
        flag: reqFlag,
        message: `Exit "${ex.transitionLabel}" requires flag "${reqFlag}", but no interactable or RPG effect produces it.`,
      });
    } else if (!pass1.obtainableFlags.has(reqFlag)) {
      findings.push({
        code: 'CIRCULAR_FLAG_SOFTLOCK',
        severity: 'error',
        exitId: ex.id,
        roomId: ex.fromRoomId,
        flag: reqFlag,
        message: `Exit "${ex.transitionLabel}" requires flag "${reqFlag}", which cannot be obtained before unlocking this path.`,
      });
    }
  }

  for (const room of project.rooms) {
    const hotspotAnchors = room.neural.bakedSplat?.hotspotAnchors;
    for (const ia of room.interactables) {
      const reqFlag = ia.requiresFlag?.trim();
      if (reqFlag) {
        if (!allProducedFlags.has(reqFlag)) {
          findings.push({
            code: 'MISSING_FLAG_PRODUCER',
            severity: 'error',
            roomId: room.id,
            interactableId: ia.id,
            flag: reqFlag,
            message: `Interactable "${ia.name}" in "${room.name}" requires flag "${reqFlag}", but no interactable or RPG effect produces it.`,
          });
        } else if (!pass1.obtainableFlags.has(reqFlag)) {
          findings.push({
            code: 'CIRCULAR_FLAG_SOFTLOCK',
            severity: 'error',
            roomId: room.id,
            interactableId: ia.id,
            flag: reqFlag,
            message: `Interactable "${ia.name}" in "${room.name}" requires flag "${reqFlag}", which is locked behind a circular or unreachable dependency.`,
          });
        }
      }

      // Check item requirements on hotspot triggers & prop transitions
      const anchor = hotspotAnchors?.[ia.id];
      const checkItemReqs = (
        reqMap: ReadonlyMap<string, number>,
        contextLabel: string,
      ): void => {
        for (const [itemId, needed] of reqMap) {
          const maxGlobal = globalItemSupply.get(itemId);
          if (maxGlobal === undefined || (maxGlobal !== 'inf' && maxGlobal <= 0)) {
            findings.push({
              code: 'MISSING_ITEM_PRODUCER',
              severity: 'error',
              roomId: room.id,
              interactableId: ia.id,
              itemId,
              message: `${contextLabel} requires item "${itemId}", but nothing in the world produces it.`,
            });
          } else if (
            (auditItemDefById.get(itemId)?.unique === true && needed > 1) ||
            !hasSufficientSupply(pass1.itemSupply, itemId, needed)
          ) {
            const avail = pass1.itemSupply.get(itemId) ?? 0;
            findings.push({
              code: 'INSUFFICIENT_ITEM_SUPPLY',
              severity: 'error',
              roomId: room.id,
              interactableId: ia.id,
              itemId,
              message: `${contextLabel} requires ${needed}x "${itemId}", but only ${avail} can be obtained${auditItemDefById.get(itemId)?.unique === true ? ' (unique item limit is 1)' : ''}.`,
            });
          }
        }
      };

      if (anchor?.rpgTrigger) {
        const combined = countItemList([
          ...(anchor.rpgTrigger.requiresItems ?? []),
          ...(anchor.rpgTrigger.consumesItems ?? []),
        ]);
        // Note: if an item is listed in both requiresItems and consumesItems, take max rather than sum
        const reqC = countItemList(anchor.rpgTrigger.requiresItems);
        const consC = countItemList(anchor.rpgTrigger.consumesItems);
        const merged = new Map<string, number>(reqC);
        for (const [k, v] of consC) merged.set(k, Math.max(merged.get(k) ?? 0, v));
        if (combined.size > 0) {
          checkItemReqs(merged, `Hotspot "${ia.name}" in "${room.name}"`);
        }
      }

      if (anchor?.propMachine) {
        for (const tr of anchor.propMachine.transitions) {
          const reqC = countItemList(tr.requiresItems);
          const consC = countItemList(tr.consumesItems);
          const merged = new Map<string, number>(reqC);
          for (const [k, v] of consC) merged.set(k, Math.max(merged.get(k) ?? 0, v));
          if (merged.size > 0) {
            checkItemReqs(merged, `Prop transition "${tr.id}" on "${ia.name}" in "${room.name}"`);
          }
        }
      }
    }
  }

  // Check item requirements in dialogues & bounded consumable contention across distinct sites
  for (const dlg of project.rpg?.dialogues ?? []) {
    for (const [nodeId, node] of Object.entries(dlg.nodes)) {
      for (const choice of node.choices ?? []) {
        const cr = extractConditionRequirements(choice.condition);
        const cd = extractEffectsDelta(choice.effects);
        const merged = new Map<string, number>(cr.items);
        for (const [k, v] of cd.consumesItems) merged.set(k, Math.max(merged.get(k) ?? 0, v));
        for (const [itemId, needed] of merged) {
          const maxGlobal = globalItemSupply.get(itemId);
          if (maxGlobal === undefined || (maxGlobal !== 'inf' && maxGlobal <= 0)) {
            findings.push({
              code: 'MISSING_ITEM_PRODUCER',
              severity: 'error',
              dialogueId: dlg.id,
              nodeId,
              itemId,
              message: `Dialogue "${dlg.id}" choice "${choice.id}" requires item "${itemId}", but nothing produces it.`,
            });
          } else if (
            (auditItemDefById.get(itemId)?.unique === true && needed > 1) ||
            !hasSufficientSupply(pass1.itemSupply, itemId, needed)
          ) {
            const avail = pass1.itemSupply.get(itemId) ?? 0;
            findings.push({
              code: 'INSUFFICIENT_ITEM_SUPPLY',
              severity: 'error',
              dialogueId: dlg.id,
              nodeId,
              itemId,
              message: `Dialogue "${dlg.id}" choice "${choice.id}" requires ${needed}x "${itemId}", but only ${avail} can be obtained${auditItemDefById.get(itemId)?.unique === true ? ' (unique item limit is 1)' : ''}.`,
            });
          }
        }
      }
    }
  }

  // Shared consumable contention check (multiple consumers OR consumer vs distinct non-consuming gate).
  // Mandatory shortages where required progression gates collectively exceed finite supply are blocking errors (94ae3c37).
  const isSiteMandatoryForProgression = (siteKey: string): boolean => {
    const ablated = runReachabilityFixpoint(project, roomById, dialogueById, {
      pessimisticSkillChecks: false,
      impossibleHostileIds,
      exitExtraRequiredFlagClauses: hostileChokepoints.exitClauses,
      hotspotExtraRequiredFlagClauses: hostileChokepoints.hotspotClauses,
      occupantExtraRequiredFlagClauses: hostileChokepoints.occupantClauses,
      disabledConsumptionSites: new Set([siteKey]),
    });
    return (
      [...pass1.reachableRooms].some((rId) => !ablated.reachableRooms.has(rId)) ||
      [...pass1.completableQuests].some((qId) => !ablated.completableQuests.has(qId))
    );
  };

  for (const [itemId, sites] of [...pass1.reachableConsumptionSites.entries()].sort(([a], [b]) =>
    cmpUtf16(a, b),
  )) {
    const supply = pass1.itemSupply.get(itemId);
    if (supply === 'inf') continue;
    const avail = supply ?? 0;
    let totalDemanded = 0;
    for (const c of sites.values()) totalDemanded += c;
    if (sites.size >= 2 && totalDemanded > avail) {
      let mandatoryDemanded = 0;
      for (const [siteKey, count] of sites) {
        if (isSiteMandatoryForProgression(siteKey)) mandatoryDemanded += count;
      }
      const isMandatoryShortage = mandatoryDemanded > avail;
      findings.push({
        code: 'SHARED_CONSUMABLE_CONTENTION',
        severity: isMandatoryShortage ? 'error' : 'warning',
        itemId,
        message: isMandatoryShortage
          ? `Consumable item "${itemId}" has total finite supply ${avail}, but mandatory progression consumers require ${mandatoryDemanded} total (${totalDemanded} across ${sites.size} sites).`
          : `Consumable item "${itemId}" has total finite supply ${avail}, but ${sites.size} distinct reachable consumers demand ${totalDemanded} total.`,
      });
      continue;
    }
    const reqSites = pass1.reachableRequirementSites.get(itemId);
    if (!reqSites || reqSites.size === 0) continue;
    let maxDistinctReq = 0;
    let maxDistinctMandatoryReq = 0;
    for (const [reqSiteKey, reqCount] of reqSites) {
      if (sites.has(reqSiteKey)) continue;
      if (reqCount > maxDistinctReq) maxDistinctReq = reqCount;
      if (reqCount > maxDistinctMandatoryReq && isSiteMandatoryForProgression(reqSiteKey)) {
        maxDistinctMandatoryReq = reqCount;
      }
    }
    if (maxDistinctReq > 0 && avail - totalDemanded < maxDistinctReq) {
      let mandatoryConsumed = 0;
      for (const [siteKey, count] of sites) {
        if (isSiteMandatoryForProgression(siteKey)) mandatoryConsumed += count;
      }
      const isMandatoryShortage =
        mandatoryConsumed > 0 &&
        maxDistinctMandatoryReq > 0 &&
        avail - mandatoryConsumed < maxDistinctMandatoryReq;
      findings.push({
        code: 'SHARED_CONSUMABLE_CONTENTION',
        severity: isMandatoryShortage ? 'error' : 'warning',
        itemId,
        message: `Consumable item "${itemId}" has total finite supply ${avail}, and ${sites.size} reachable consumer(s) spend ${totalDemanded}, leaving ${Math.max(0, avail - totalDemanded)} which is fewer than the ${maxDistinctReq} required by a distinct non-consuming gate.`,
      });
    }
  }

  // Dead dialogue nodes & unreachable quest stages (Pass 1)
  for (const dlg of project.rpg?.dialogues ?? []) {
    const reached = pass1.reachableDialogueNodes.get(dlg.id) ?? new Set<string>();
    for (const nodeKey of Object.keys(dlg.nodes).sort()) {
      if (!reached.has(nodeKey)) {
        findings.push({
          code: 'DEAD_DIALOGUE_NODE',
          severity: 'warning',
          dialogueId: dlg.id,
          nodeId: nodeKey,
          message: `Dialogue "${dlg.id}" node "${nodeKey}" is unreachable from any reachable speaker or trigger.`,
        });
      }
    }
  }

  // Check quest trigger item consumption / item-acquired requirements against supply
  for (const quest of project.rpg?.quests ?? []) {
    const checkQuestTriggerItems = (
      tr: NonNullable<RpgQuestDefinition['triggers']>[number],
      stageId?: string,
    ): void => {
      const cr = extractConditionRequirements(tr.condition);
      const ed = extractEffectsDelta([tr.effect]);
      const merged = new Map<string, number>(cr.items);
      for (const [k, v] of ed.consumesItems) merged.set(k, Math.max(merged.get(k) ?? 0, v));
      const ev = tr.event.trim().toLowerCase();
      if (ev === 'item-acquired' || ev === 'item.acquired') {
        const itemId = extractStringParam(tr.params, ['itemId', 'id', 'item']);
        const needed =
          tr.effect?.type?.trim().toLowerCase() === 'progress'
            ? extractPositiveCount(tr.effect.params)
            : 1;
        if (itemId) merged.set(itemId, Math.max(merged.get(itemId) ?? 0, needed));
      }
      for (const [itemId, needed] of merged) {
        const maxGlobal = globalItemSupply.get(itemId);
        if (maxGlobal === undefined || (maxGlobal !== 'inf' && maxGlobal <= 0)) {
          findings.push({
            code: 'MISSING_ITEM_PRODUCER',
            severity: 'error',
            questId: quest.id,
            ...(stageId ? { stageId } : {}),
            itemId,
            message: `Quest "${quest.name}" (${quest.id}) requires item "${itemId}", but nothing produces it.`,
          });
        } else if (!hasSufficientSupply(pass1.itemSupply, itemId, needed)) {
          const avail = pass1.itemSupply.get(itemId) ?? 0;
          findings.push({
            code: 'INSUFFICIENT_ITEM_SUPPLY',
            severity: 'error',
            questId: quest.id,
            ...(stageId ? { stageId } : {}),
            itemId,
            message: `Quest "${quest.name}" (${quest.id}) requires ${needed}x "${itemId}", but only ${avail} can be obtained.`,
          });
        }
      }
    };
    for (const tr of quest.triggers ?? []) checkQuestTriggerItems(tr);
    for (const st of quest.stages) {
      for (const tr of st.triggers ?? []) checkQuestTriggerItems(tr, st.id);
    }
  }

  for (const quest of project.rpg?.quests ?? []) {
    const reached = pass1.reachableQuestStages.get(quest.id) ?? new Set<string>();
    const failOnlyStageIds = new Set<string>();
    const normalStageIds = new Set<string>();
    if (quest.stages[0]) normalStageIds.add(quest.stages[0].id);
    for (const st of quest.stages) {
      if (st.nextStage) normalStageIds.add(st.nextStage);
      if (st.failStage) failOnlyStageIds.add(st.failStage);
    }
    for (const stage of quest.stages) {
      const isPureFailBranch = failOnlyStageIds.has(stage.id) && !normalStageIds.has(stage.id);
      if (isPureFailBranch) continue; // Never false-positive on unreachable optional 'fail' stages!
      if (!reached.has(stage.id)) {
        findings.push({
          code: 'UNREACHABLE_QUEST_STAGE',
          severity: 'error',
          questId: quest.id,
          stageId: stage.id,
          message: `Quest "${quest.name}" (${quest.id}) stage "${stage.id}" cannot be reached.`,
        });
      }
    }
    const isOfferable =
      quest.activeFromStart === true || Boolean(quest.triggers && quest.triggers.length > 0);
    if (isOfferable && !pass1.completableQuests.has(quest.id)) {
      findings.push({
        code: 'QUEST_UNCOMPLETABLE',
        severity: 'error',
        questId: quest.id,
        message: `Quest "${quest.name}" (${quest.id}) cannot be completed along any reachable path.`,
      });
    }
  }

  // Unreachable prop states (in reachable rooms, ignoring fail-target states reachable via failed checks)
  for (const room of project.rooms) {
    if (!pass1.reachableRooms.has(room.id)) continue;
    const hotspotAnchors = room.neural.bakedSplat?.hotspotAnchors;
    if (!hotspotAnchors) continue;
    for (const ia of room.interactables) {
      const pm = hotspotAnchors[ia.id]?.propMachine;
      if (!pm) continue;
      const reached = pass1.reachablePropStates.get(`${room.id}:${ia.id}`) ?? new Set<string>();
      const reachableFailStates = new Set<string>();
      for (const tr of pm.transitions) {
        if (!reached.has(tr.fromState)) continue;
        const failTarget = tr.toStateOnFail ?? tr.skillCheck?.toStateOnFail ?? tr.skillCheck?.failState;
        if (failTarget) reachableFailStates.add(failTarget);
      }
      for (const st of pm.states) {
        if (!reached.has(st.id) && !reachableFailStates.has(st.id)) {
          findings.push({
            code: 'PROP_STATE_UNREACHABLE',
            severity: 'warning',
            roomId: room.id,
            interactableId: ia.id,
            stateId: st.id,
            message: `Prop "${ia.name}" in "${room.name}" has unreachable state "${st.id}".`,
          });
        }
      }
    }
  }

  // Per-room reachability when missing-producer flag locks are relaxed: prevents an unrelated
  // MISSING_FLAG_PRODUCER from suppressing a genuine CIRCULAR_FLAG_SOFTLOCK on another room, and
  // prevents an unrelated circular lock from misclassifying a room blocked solely by a missing flag.
  const reachableRelaxingMissingFlags = new Set<string>(pass1.reachableRooms);
  {
    const queue: string[] = [...pass1.reachableRooms];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const ex of project.exits) {
        const reqFlag = ex.requiresFlag?.trim();
        const flagOk =
          !reqFlag || pass1.obtainableFlags.has(reqFlag) || !allProducedFlags.has(reqFlag);
        if (!flagOk) continue;
        if (
          ex.fromRoomId === cur &&
          roomById.has(ex.toRoomId) &&
          !reachableRelaxingMissingFlags.has(ex.toRoomId)
        ) {
          const forwardClauses = hostileChokepoints.exitClauses.get(`${ex.fromRoomId}:${ex.id}`);
          if (areFlagClausesSatisfied(forwardClauses, pass1.obtainableFlags)) {
            reachableRelaxingMissingFlags.add(ex.toRoomId);
            queue.push(ex.toRoomId);
          }
        } else if (
          ex.bidirectional &&
          ex.toRoomId === cur &&
          roomById.has(ex.fromRoomId) &&
          !reachableRelaxingMissingFlags.has(ex.fromRoomId)
        ) {
          const reverseClauses = hostileChokepoints.exitClauses.get(`${ex.toRoomId}:${ex.id}`);
          if (areFlagClausesSatisfied(reverseClauses, pass1.obtainableFlags)) {
            reachableRelaxingMissingFlags.add(ex.fromRoomId);
            queue.push(ex.fromRoomId);
          }
        }
      }
    }
  }

  // Classify unreachable rooms (disconnected vs. soft-locked behind a circular lock)
  for (const room of project.rooms) {
    if (pass1.reachableRooms.has(room.id)) continue;
    if (!graphReachable.has(room.id)) {
      findings.push({
        code: 'DISCONNECTED_ROOM',
        severity: 'error',
        roomId: room.id,
        message: `Room "${room.name}" (${room.id}) is not reachable by any exit from starting room "${project.startingRoomId}".`,
      });
    } else {
      const blockedByMissingOnly = reachableRelaxingMissingFlags.has(room.id);
      if (!blockedByMissingOnly && !chokepointBlockedRoomIds.has(room.id)) {
        findings.push({
          code: 'CIRCULAR_FLAG_SOFTLOCK',
          severity: 'error',
          roomId: room.id,
          message: `Room "${room.name}" (${room.id}) is connected by exits but soft-locked behind an unobtainable flag.`,
        });
      }
    }
  }

  // Check one-way exit return-trip traps (2b47ad7d): entering a one-way sink room with no directed
  // return path cannot legitimately export flags/items back to rooms outside that sink.
  {
    const directedAdj = new Map<string, string[]>();
    for (const rId of pass1.reachableRooms) directedAdj.set(rId, []);
    for (const ex of project.exits) {
      if (isExitLocked(ex, pass1.obtainableFlags)) continue;
      const forwardClauses = hostileChokepoints.exitClauses.get(`${ex.fromRoomId}:${ex.id}`);
      if (
        pass1.reachableRooms.has(ex.fromRoomId) &&
        pass1.reachableRooms.has(ex.toRoomId) &&
        areFlagClausesSatisfied(forwardClauses, pass1.obtainableFlags, pass1.internalPropClearFlags)
      ) {
        directedAdj.get(ex.fromRoomId)!.push(ex.toRoomId);
      }
      const reverseClauses = hostileChokepoints.exitClauses.get(`${ex.toRoomId}:${ex.id}`);
      if (
        ex.bidirectional &&
        pass1.reachableRooms.has(ex.toRoomId) &&
        pass1.reachableRooms.has(ex.fromRoomId) &&
        areFlagClausesSatisfied(reverseClauses, pass1.obtainableFlags, pass1.internalPropClearFlags)
      ) {
        directedAdj.get(ex.toRoomId)!.push(ex.fromRoomId);
      }
    }
    const reportedTrapKeys = new Set<string>();
    for (const ex of project.exits) {
      if (ex.bidirectional) continue;
      if (ex.fromRoomId === ex.toRoomId) continue;
      if (!pass1.reachableRooms.has(ex.fromRoomId) || !pass1.reachableRooms.has(ex.toRoomId)) continue;
      if (isExitLocked(ex, pass1.obtainableFlags)) continue;

      // Directed BFS from ex.toRoomId
      const forwardFromDest = new Set<string>([ex.toRoomId]);
      const q: string[] = [ex.toRoomId];
      while (q.length > 0) {
        const cur = q.shift()!;
        for (const nxt of directedAdj.get(cur) ?? []) {
          if (!forwardFromDest.has(nxt)) {
            forwardFromDest.add(nxt);
            q.push(nxt);
          }
        }
      }
      if (forwardFromDest.has(ex.fromRoomId)) continue; // Return path exists

      // Ablate rooms inside the one-way sink so flags/items produced inside cannot flow back out
      const withoutSink = runReachabilityFixpoint(project, roomById, dialogueById, {
        pessimisticSkillChecks: false,
        impossibleHostileIds,
        exitExtraRequiredFlagClauses: hostileChokepoints.exitClauses,
        hotspotExtraRequiredFlagClauses: hostileChokepoints.hotspotClauses,
        occupantExtraRequiredFlagClauses: hostileChokepoints.occupantClauses,
        blockedRoomIds: forwardFromDest,
      });
      const blockedOutsideRoom = [...pass1.reachableRooms]
        .sort(cmpUtf16)
        .find((rId) => !forwardFromDest.has(rId) && !withoutSink.reachableRooms.has(rId));
      const blockedOutsideQuest = [...pass1.completableQuests]
        .sort(cmpUtf16)
        .find((qId) => {
          if (withoutSink.completableQuests.has(qId)) return false;
          // Check whether this quest requires visiting/triggering a room outside the sink
          const quest = project.rpg?.quests?.find((qq) => qq.id === qId);
          if (!quest) return false;
          return quest.stages.some((st) =>
            (st.triggers ?? []).some((tr) => {
              const rId = extractStringParam(tr.params, ['roomId', 'zoneId', 'id']);
              return Boolean(rId && roomById.has(rId) && !forwardFromDest.has(rId));
            }),
          );
        });
      if (blockedOutsideRoom || blockedOutsideQuest) {
        const trapKey = `${ex.id}:${blockedOutsideRoom ?? blockedOutsideQuest}`;
        if (!reportedTrapKeys.has(trapKey)) {
          reportedTrapKeys.add(trapKey);
          findings.push({
            code: 'CIRCULAR_FLAG_SOFTLOCK',
            severity: 'error',
            exitId: ex.id,
            roomId: blockedOutsideRoom ?? ex.toRoomId,
            ...(blockedOutsideQuest ? { questId: blockedOutsideQuest } : {}),
            message: `One-way exit "${ex.transitionLabel}" into "${roomById.get(ex.toRoomId)?.name ?? ex.toRoomId}" creates a return-trip soft-lock: progression required for ${blockedOutsideRoom ? `room "${blockedOutsideRoom}"` : `quest "${blockedOutsideQuest}"`} lies inside the sink with no return path.`,
          });
        }
      }
    }
  }

  // Pass 2: Pessimistic-RNG ("Murphy's Law") Pass — zero false positives on retryable/flavor checks
  if (hasNonRetryableSkillCheck) {
    const pass2 = runReachabilityFixpoint(project, roomById, dialogueById, {
      pessimisticSkillChecks: true,
      impossibleHostileIds,
      exitExtraRequiredFlagClauses: hostileChokepoints.exitClauses,
      hotspotExtraRequiredFlagClauses: hostileChokepoints.hotspotClauses,
      occupantExtraRequiredFlagClauses: hostileChokepoints.occupantClauses,
    });
    const rngFlagged = new Set<string>();

    for (const roomId of [...pass1.reachableRooms].sort()) {
      if (!pass2.reachableRooms.has(roomId)) {
        rngFlagged.add(`room:${roomId}`);
        const r = roomById.get(roomId);
        findings.push({
          code: 'HARD_RNG_GATED_PROGRESSION',
          severity: 'error',
          roomId,
          message: `Room "${r?.name ?? roomId}" becomes unreachable if a non-retryable skill check fails.`,
        });
      }
    }
    for (const questId of [...pass1.completableQuests].sort()) {
      if (!pass2.completableQuests.has(questId)) {
        rngFlagged.add(`quest:${questId}`);
        findings.push({
          code: 'HARD_RNG_GATED_PROGRESSION',
          severity: 'error',
          questId,
          message: `Quest "${questId}" becomes uncompletable if a non-retryable skill check fails.`,
        });
      }
    }
    if (rngFlagged.size === 0) {
      for (const flag of [...allConsumedFlags].sort()) {
        if (pass1.obtainableFlags.has(flag) && !pass2.obtainableFlags.has(flag)) {
          findings.push({
            code: 'HARD_RNG_GATED_PROGRESSION',
            severity: 'error',
            flag,
            message: `Progression-gating flag "${flag}" cannot be obtained if a non-retryable skill check fails.`,
          });
        }
      }
    }
  }

  // Pass 3: Per-Choice XOR & Flag-Mediated Mutex Ablation (strictly polynomial <= B runs)
  const negatedFlagUsers = new Map<string, Set<string>>();
  const recordNegatedFlagUser = (flag: string, siteKey: string): void => {
    let set = negatedFlagUsers.get(flag);
    if (!set) {
      set = new Set<string>();
      negatedFlagUsers.set(flag, set);
    }
    set.add(siteKey);
  };
  for (const dlg of project.rpg?.dialogues ?? []) {
    const reachedNodes = pass1.reachableDialogueNodes.get(dlg.id);
    if (!reachedNodes) continue;
    for (const nodeId of reachedNodes) {
      const node = dlg.nodes[nodeId];
      for (const c of node?.choices ?? []) {
        const cr = extractConditionRequirements(c.condition);
        const siteKey = `dlg-choice:${dlg.id}:${nodeId}:${c.id}`;
        for (const nfl of cr.negatedFlags) recordNegatedFlagUser(nfl, siteKey);
      }
    }
  }
  for (const quest of project.rpg?.quests ?? []) {
    for (let ti = 0; ti < (quest.triggers?.length ?? 0); ti++) {
      const cr = extractConditionRequirements(quest.triggers![ti]!.condition);
      for (const nfl of cr.negatedFlags) recordNegatedFlagUser(nfl, `quest-tr:${quest.id}:${ti}`);
    }
    for (const st of quest.stages) {
      for (let ti = 0; ti < (st.triggers?.length ?? 0); ti++) {
        const cr = extractConditionRequirements(st.triggers![ti]!.condition);
        for (const nfl of cr.negatedFlags) {
          recordNegatedFlagUser(nfl, `quest-stage:${quest.id}:${st.id}:${ti}`);
        }
      }
    }
  }

  const getChoiceSetFlags = (
    dlg: RpgDialogueDefinition,
    nodeId: string,
    choice: NonNullable<RpgDialogueDefinition['nodes'][string]['choices']>[number],
    defaultSpeaker?: string,
  ): Set<string> => {
    const out = new Set<string>();
    for (const fl of extractEffectsDelta(choice.effects, defaultSpeaker).setsFlags) {
      out.add(fl);
    }
    if (choice.nextNodeId && choice.nextNodeId !== nodeId) {
      const targetNode = dlg.nodes[choice.nextNodeId];
      if (targetNode?.effects) {
        for (const fl of extractEffectsDelta(targetNode.effects, defaultSpeaker).setsFlags) {
          out.add(fl);
        }
      }
    }
    return out;
  };

  let xorRuns = 0;
  for (const dlg of [...(project.rpg?.dialogues ?? [])].sort((a, b) => cmpUtf16(a.id, b.id))) {
    const reachedNodes = pass1.reachableDialogueNodes.get(dlg.id);
    if (!reachedNodes) continue;
    const defaultSpeaker = dlg.speakers[0]?.trim() || undefined;
    for (const nodeId of [...reachedNodes].sort(cmpUtf16)) {
      const node = dlg.nodes[nodeId];
      if (!node?.choices || node.choices.length === 0) continue;
      if (xorRuns >= MAX_XOR_ABLATION_BRANCHES) break;

      // Filter to one-way choices (do NOT loop back to `nodeId` in the dialogue graph)
      const oneWayChoices = node.choices.filter(
        (c) => !canDialogueReachNode(dlg, c.nextNodeId, nodeId),
      );
      const oneWayIds = new Set(oneWayChoices.map((c) => c.id));

      // Identify choices participating in flag-mediated mutual exclusion (including choices looping back to `nodeId`)
      const choiceSetFlagsById = new Map<string, Set<string>>();
      const siblingDisablingFlags = new Set<string>();
      const flagMutexIds = new Set<string>();
      for (const c of node.choices) {
        const setFlags = getChoiceSetFlags(dlg, nodeId, c, defaultSpeaker);
        choiceSetFlagsById.set(c.id, setFlags);
        const siteKey = `dlg-choice:${dlg.id}:${nodeId}:${c.id}`;
        for (const fl of setFlags) {
          const users = negatedFlagUsers.get(fl);
          if (users && [...users].some((u) => u !== siteKey)) {
            flagMutexIds.add(c.id);
            siblingDisablingFlags.add(fl);
          }
        }
      }
      if (siblingDisablingFlags.size > 0) {
        for (const c of node.choices) {
          const cr = extractConditionRequirements(c.condition, defaultSpeaker);
          if (cr.negatedFlags.some((nfl) => siblingDisablingFlags.has(nfl))) {
            flagMutexIds.add(c.id);
          }
        }
      }

      const candidateChoices =
        oneWayChoices.length >= 2
          ? node.choices.filter((c) => oneWayIds.has(c.id) || flagMutexIds.has(c.id))
          : flagMutexIds.size >= 2
            ? node.choices.filter((c) => flagMutexIds.has(c.id))
            : [];

      if (candidateChoices.length >= 2) {
        const branchOutcomes: Array<{ choiceId: string; result: FixpointState }> = [];
        for (const chosen of candidateChoices) {
          if (xorRuns >= MAX_XOR_ABLATION_BRANCHES) break;
          xorRuns += 1;
          const chosenKey = `${dlg.id}:${nodeId}:${chosen.id}`;
          const disabled = new Set<string>();
          if (oneWayIds.has(chosen.id)) {
            for (const sibling of oneWayChoices) {
              if (sibling.id !== chosen.id) {
                disabled.add(`${dlg.id}:${nodeId}:${sibling.id}`);
              }
            }
          }
          const chosenSets = choiceSetFlagsById.get(chosen.id);
          const forbiddenFlags =
            chosenSets && chosenSets.size > 0
              ? new Set([...chosenSets].filter((fl) => negatedFlagUsers.has(fl)))
              : undefined;
          const res = runReachabilityFixpoint(project, roomById, dialogueById, {
            pessimisticSkillChecks: false,
            disabledChoiceKeys: disabled.size > 0 ? disabled : undefined,
            forbiddenNegatedFlags: forbiddenFlags && forbiddenFlags.size > 0 ? forbiddenFlags : undefined,
            exemptNegatedChoiceKey: forbiddenFlags && forbiddenFlags.size > 0 ? chosenKey : undefined,
            impossibleHostileIds,
            exitExtraRequiredFlagClauses: hostileChokepoints.exitClauses,
            hotspotExtraRequiredFlagClauses: hostileChokepoints.hotspotClauses,
            occupantExtraRequiredFlagClauses: hostileChokepoints.occupantClauses,
          });
          branchOutcomes.push({ choiceId: chosen.id, result: res });
        }
        if (branchOutcomes.length < 2) continue;

        // Check 3a: Conjunctive mutex soft-lock (reachable in Pass 1 union, unreachable in EVERY single branch)
        const mutexBlockedRooms = new Set<string>();
        for (const roomId of [...pass1.reachableRooms].sort(cmpUtf16)) {
          if (branchOutcomes.every((b) => !b.result.reachableRooms.has(roomId))) {
            mutexBlockedRooms.add(roomId);
            findings.push({
              code: 'CONJUNCTIVE_MUTEX_SOFTLOCK',
              severity: 'error',
              dialogueId: dlg.id,
              nodeId,
              roomId,
              message: `Room "${roomById.get(roomId)?.name ?? roomId}" conjunctively requires outcomes from multiple mutually exclusive choices at "${dlg.id}:${nodeId}".`,
            });
          }
        }
        const mutexBlockedQuests = new Set<string>();
        for (const questId of [...pass1.completableQuests].sort(cmpUtf16)) {
          if (branchOutcomes.every((b) => !b.result.completableQuests.has(questId))) {
            mutexBlockedQuests.add(questId);
            findings.push({
              code: 'CONJUNCTIVE_MUTEX_SOFTLOCK',
              severity: 'error',
              dialogueId: dlg.id,
              nodeId,
              questId,
              message: `Quest "${questId}" conjunctively requires outcomes from multiple mutually exclusive choices at "${dlg.id}:${nodeId}".`,
            });
          }
        }

        // Check 3b: Dead-end choice branch (some sibling reaches a room/quest that this choice cuts off)
        for (const branch of branchOutcomes) {
          const missedRoom = [...pass1.reachableRooms]
            .sort(cmpUtf16)
            .find((rId) => !mutexBlockedRooms.has(rId) && !branch.result.reachableRooms.has(rId));
          const missedQuest = [...pass1.completableQuests]
            .sort(cmpUtf16)
            .find((qId) => !mutexBlockedQuests.has(qId) && !branch.result.completableQuests.has(qId));
          if (missedRoom || missedQuest) {
            findings.push({
              code: 'DEAD_END_CHOICE_BRANCH',
              severity: 'warning',
              dialogueId: dlg.id,
              nodeId,
              ...(missedRoom ? { roomId: missedRoom } : {}),
              ...(missedQuest ? { questId: missedQuest } : {}),
              message: `Choosing "${branch.choiceId}" at dialogue "${dlg.id}:${nodeId}" permanently cuts off ${missedRoom ? `room "${missedRoom}"` : `quest "${missedQuest}"`} without an alternate path.`,
            });
          }
        }
      } else if (flagMutexIds.size === 1) {
        // Cross-node / cross-dialogue flag-mediated conflict: single choice at this node disables a `not-flag` branch elsewhere
        const chosenId = [...flagMutexIds][0]!;
        const chosenSets = choiceSetFlagsById.get(chosenId);
        const forbiddenFlags =
          chosenSets && chosenSets.size > 0
            ? new Set([...chosenSets].filter((fl) => negatedFlagUsers.has(fl)))
            : undefined;
        if (!forbiddenFlags || forbiddenFlags.size === 0) continue;
        if (xorRuns >= MAX_XOR_ABLATION_BRANCHES) break;
        xorRuns += 1;
        const chosenKey = `${dlg.id}:${nodeId}:${chosenId}`;
        const withChosen = runReachabilityFixpoint(project, roomById, dialogueById, {
          pessimisticSkillChecks: false,
          forbiddenNegatedFlags: forbiddenFlags,
          exemptNegatedChoiceKey: chosenKey,
          impossibleHostileIds,
          exitExtraRequiredFlagClauses: hostileChokepoints.exitClauses,
          hotspotExtraRequiredFlagClauses: hostileChokepoints.hotspotClauses,
          occupantExtraRequiredFlagClauses: hostileChokepoints.occupantClauses,
        });
        const lostRooms = [...pass1.reachableRooms]
          .sort(cmpUtf16)
          .filter((rId) => !withChosen.reachableRooms.has(rId));
        const lostQuests = [...pass1.completableQuests]
          .sort(cmpUtf16)
          .filter((qId) => !withChosen.completableQuests.has(qId));
        if (lostRooms.length > 0 || lostQuests.length > 0) {
          let withoutChosen: FixpointState | undefined;
          if (xorRuns < MAX_XOR_ABLATION_BRANCHES) {
            xorRuns += 1;
            withoutChosen = runReachabilityFixpoint(project, roomById, dialogueById, {
              pessimisticSkillChecks: false,
              disabledChoiceKeys: new Set([chosenKey]),
              impossibleHostileIds,
              exitExtraRequiredFlagClauses: hostileChokepoints.exitClauses,
              hotspotExtraRequiredFlagClauses: hostileChokepoints.hotspotClauses,
              occupantExtraRequiredFlagClauses: hostileChokepoints.occupantClauses,
            });
          }
          const mutexRooms = new Set<string>();
          for (const roomId of lostRooms) {
            if (withoutChosen && !withoutChosen.reachableRooms.has(roomId)) {
              mutexRooms.add(roomId);
              findings.push({
                code: 'CONJUNCTIVE_MUTEX_SOFTLOCK',
                severity: 'error',
                dialogueId: dlg.id,
                nodeId,
                roomId,
                message: `Room "${roomById.get(roomId)?.name ?? roomId}" conjunctively requires outcomes from "${dlg.id}:${nodeId}:${chosenId}" and a negated-flag branch it disables.`,
              });
            }
          }
          const mutexQuests = new Set<string>();
          for (const questId of lostQuests) {
            if (withoutChosen && !withoutChosen.completableQuests.has(questId)) {
              mutexQuests.add(questId);
              findings.push({
                code: 'CONJUNCTIVE_MUTEX_SOFTLOCK',
                severity: 'error',
                dialogueId: dlg.id,
                nodeId,
                questId,
                message: `Quest "${questId}" conjunctively requires outcomes from "${dlg.id}:${nodeId}:${chosenId}" and a negated-flag branch it disables.`,
              });
            }
          }
          const missedRoom = lostRooms.find((rId) => !mutexRooms.has(rId));
          const missedQuest = lostQuests.find((qId) => !mutexQuests.has(qId));
          if (missedRoom || missedQuest) {
            findings.push({
              code: 'DEAD_END_CHOICE_BRANCH',
              severity: 'warning',
              dialogueId: dlg.id,
              nodeId,
              ...(missedRoom ? { roomId: missedRoom } : {}),
              ...(missedQuest ? { questId: missedQuest } : {}),
              message: `Choosing "${chosenId}" at dialogue "${dlg.id}:${nodeId}" permanently cuts off ${missedRoom ? `room "${missedRoom}"` : `quest "${missedQuest}"`} without an alternate path.`,
            });
          }
        }
      }
    }
  }

  // Pass 3b (a417f5cf): Non-dialogue flag conflicts (interactables, props, hostile defeats, usable items vs `not-flag`),
  // destructive flag-clearing soft-locks, and slain-hostile post-death dialogue traps.
  if (negatedFlagUsers.size > 0) {
    const nonDialogueProducers: Array<{ key: string; label: string; roomId?: string; interactableId?: string; flags: string[] }> = [];
    for (const room of project.rooms) {
      if (!pass1.reachableRooms.has(room.id)) continue;
      for (const ia of room.interactables) {
        const fl = ia.setsFlag?.trim();
        if (fl && negatedFlagUsers.has(fl) && !pass1.clearedFlags.has(fl)) {
          nonDialogueProducers.push({
            key: `interactable:${room.id}:${ia.id}`,
            label: `interactable "${ia.name}" in "${room.name}"`,
            roomId: room.id,
            interactableId: ia.id,
            flags: [fl],
          });
        }
        const pm = room.neural.bakedSplat?.hotspotAnchors?.[ia.id]?.propMachine;
        if (pm) {
          for (const tr of pm.transitions) {
            const conflictFlags = (tr.setsFlags ?? [])
              .map((f) => f.trim())
              .filter((f) => f && negatedFlagUsers.has(f) && !pass1.clearedFlags.has(f));
            if (conflictFlags.length > 0) {
              nonDialogueProducers.push({
                key: `prop:${room.id}:${ia.id}:${tr.id}`,
                label: `prop transition "${tr.id}" on "${ia.name}" in "${room.name}"`,
                roomId: room.id,
                interactableId: ia.id,
                flags: conflictFlags,
              });
            }
          }
        }
      }
      for (const occ of room.occupants) {
        if (occ.role !== 'hostile') continue;
        const eid = occ.engineEntityId ?? occ.id;
        const defFlags = [
          `defeated:${eid}`,
          `slain:${eid}`,
          ...(occ.defeatSetsFlag?.trim() ? [occ.defeatSetsFlag.trim()] : []),
        ].filter((f) => negatedFlagUsers.has(f) && !pass1.clearedFlags.has(f));
        if (defFlags.length > 0) {
          nonDialogueProducers.push({
            key: `hostile:${room.id}:${eid}`,
            label: `defeating hostile "${occ.name}" in "${room.name}"`,
            roomId: room.id,
            flags: defFlags,
          });
        }
      }
    }
    for (const itemDef of project.rpg?.items ?? []) {
      const uFlag = itemDef.usable?.setsFlag?.trim();
      if (uFlag && negatedFlagUsers.has(uFlag) && !pass1.clearedFlags.has(uFlag)) {
        nonDialogueProducers.push({
          key: `use-item:${itemDef.id}`,
          label: `using item "${itemDef.name}"`,
          flags: [uFlag],
        });
      }
    }

    nonDialogueProducers.sort((a, b) => cmpUtf16(a.key, b.key));
    for (const prod of nonDialogueProducers) {
      if (xorRuns >= MAX_XOR_ABLATION_BRANCHES) break;
      xorRuns += 1;
      const withSet = runReachabilityFixpoint(project, roomById, dialogueById, {
        pessimisticSkillChecks: false,
        forbiddenNegatedFlags: new Set(prod.flags),
        impossibleHostileIds,
        exitExtraRequiredFlagClauses: hostileChokepoints.exitClauses,
        hotspotExtraRequiredFlagClauses: hostileChokepoints.hotspotClauses,
        occupantExtraRequiredFlagClauses: hostileChokepoints.occupantClauses,
      });
      const lostRooms = [...pass1.reachableRooms]
        .sort(cmpUtf16)
        .filter((rId) => !withSet.reachableRooms.has(rId));
      const lostQuests = [...pass1.completableQuests]
        .sort(cmpUtf16)
        .filter((qId) => !withSet.completableQuests.has(qId));
      if (lostRooms.length === 0 && lostQuests.length === 0) continue;

      xorRuns += 1;
      const withoutProd = runReachabilityFixpoint(project, roomById, dialogueById, {
        pessimisticSkillChecks: false,
        disabledNonDialogueProducers: new Set([prod.key]),
        impossibleHostileIds,
        exitExtraRequiredFlagClauses: hostileChokepoints.exitClauses,
        hotspotExtraRequiredFlagClauses: hostileChokepoints.hotspotClauses,
        occupantExtraRequiredFlagClauses: hostileChokepoints.occupantClauses,
      });
      for (const roomId of lostRooms) {
        if (!withoutProd.reachableRooms.has(roomId)) {
          findings.push({
            code: 'CONJUNCTIVE_MUTEX_SOFTLOCK',
            severity: 'error',
            roomId,
            ...(prod.interactableId ? { interactableId: prod.interactableId } : {}),
            flag: prod.flags[0],
            message: `Room "${roomById.get(roomId)?.name ?? roomId}" conjunctively requires ${prod.label} (setting "${prod.flags[0]}") and a negated-flag gate it permanently disables.`,
          });
        }
      }
      for (const questId of lostQuests) {
        if (!withoutProd.completableQuests.has(questId)) {
          findings.push({
            code: 'CONJUNCTIVE_MUTEX_SOFTLOCK',
            severity: 'error',
            questId,
            ...(prod.roomId ? { roomId: prod.roomId } : {}),
            ...(prod.interactableId ? { interactableId: prod.interactableId } : {}),
            flag: prod.flags[0],
            message: `Quest "${questId}" conjunctively requires ${prod.label} (setting "${prod.flags[0]}") and a negated-flag gate it permanently disables.`,
          });
        }
      }
    }
  }

  // Destructive flag-clearing soft-lock check (a417f5cf): if a reachable mandatory node/choice clears
  // a flag required by another mandatory gate (and the clearing path itself is mandatory), flag a soft-lock.
  if (pass1.clearedFlags.size > 0) {
    for (const dlg of [...(project.rpg?.dialogues ?? [])].sort((a, b) => cmpUtf16(a.id, b.id))) {
      const reachedNodes = pass1.reachableDialogueNodes.get(dlg.id);
      if (!reachedNodes) continue;
      for (const nodeId of [...reachedNodes].sort(cmpUtf16)) {
        const node = dlg.nodes[nodeId];
        if (!node) continue;
        const nodeClears = extractEffectsDelta(node.effects).clearsFlags.filter((f) => allConsumedFlags.has(f));
        for (const cf of nodeClears) {
          if (xorRuns >= MAX_XOR_ABLATION_BRANCHES) break;
          xorRuns += 1;
          const withoutCleared = runReachabilityFixpoint(project, roomById, dialogueById, {
            pessimisticSkillChecks: false,
            blockedFlags: new Set([cf]),
            impossibleHostileIds,
            exitExtraRequiredFlagClauses: hostileChokepoints.exitClauses,
            hotspotExtraRequiredFlagClauses: hostileChokepoints.hotspotClauses,
            occupantExtraRequiredFlagClauses: hostileChokepoints.occupantClauses,
          });
          const lostRoom = [...pass1.reachableRooms]
            .sort(cmpUtf16)
            .find((rId) => !withoutCleared.reachableRooms.has(rId));
          const lostQuest = [...pass1.completableQuests]
            .sort(cmpUtf16)
            .find((qId) => !withoutCleared.completableQuests.has(qId));
          if (lostRoom || lostQuest) {
            findings.push({
              code: 'CIRCULAR_FLAG_SOFTLOCK',
              severity: 'error',
              dialogueId: dlg.id,
              nodeId,
              flag: cf,
              ...(lostRoom ? { roomId: lostRoom } : {}),
              ...(lostQuest ? { questId: lostQuest } : {}),
              message: `Dialogue "${dlg.id}" node "${nodeId}" clears required flag "${cf}", blocking ${lostRoom ? `room "${lostRoom}"` : `quest "${lostQuest}"`}.`,
            });
          }
        }
        for (const choice of node.choices ?? []) {
          const choiceClears = extractEffectsDelta(choice.effects).clearsFlags.filter((f) =>
            allConsumedFlags.has(f),
          );
          if (choiceClears.length === 0) continue;
          const choiceKey = `${dlg.id}:${nodeId}:${choice.id}`;
          if (xorRuns >= MAX_XOR_ABLATION_BRANCHES) break;
          xorRuns += 1;
          const withoutChoice = runReachabilityFixpoint(project, roomById, dialogueById, {
            pessimisticSkillChecks: false,
            disabledChoiceKeys: new Set([choiceKey]),
            impossibleHostileIds,
            exitExtraRequiredFlagClauses: hostileChokepoints.exitClauses,
            hotspotExtraRequiredFlagClauses: hostileChokepoints.hotspotClauses,
            occupantExtraRequiredFlagClauses: hostileChokepoints.occupantClauses,
          });
          const choiceIsMandatory =
            [...pass1.reachableRooms].some((rId) => !withoutChoice.reachableRooms.has(rId)) ||
            [...pass1.completableQuests].some((qId) => !withoutChoice.completableQuests.has(qId));
          if (!choiceIsMandatory) continue;
          for (const cf of choiceClears) {
            if (xorRuns >= MAX_XOR_ABLATION_BRANCHES) break;
            xorRuns += 1;
            const withoutFlag = runReachabilityFixpoint(project, roomById, dialogueById, {
              pessimisticSkillChecks: false,
              blockedFlags: new Set([cf]),
              impossibleHostileIds,
              exitExtraRequiredFlagClauses: hostileChokepoints.exitClauses,
              hotspotExtraRequiredFlagClauses: hostileChokepoints.hotspotClauses,
              occupantExtraRequiredFlagClauses: hostileChokepoints.occupantClauses,
            });
            const lostRoom = [...pass1.reachableRooms]
              .sort(cmpUtf16)
              .find((rId) => !withoutFlag.reachableRooms.has(rId));
            const lostQuest = [...pass1.completableQuests]
              .sort(cmpUtf16)
              .find((qId) => !withoutFlag.completableQuests.has(qId));
            if (lostRoom || lostQuest) {
              findings.push({
                code: 'CONJUNCTIVE_MUTEX_SOFTLOCK',
                severity: 'error',
                dialogueId: dlg.id,
                nodeId,
                flag: cf,
                ...(lostRoom ? { roomId: lostRoom } : {}),
                ...(lostQuest ? { questId: lostQuest } : {}),
                message: `Mandatory choice "${choice.id}" at "${dlg.id}:${nodeId}" clears required flag "${cf}", blocking ${lostRoom ? `room "${lostRoom}"` : `quest "${lostQuest}"`}.`,
              });
            }
          }
        }
      }
    }
  }

  // Slain hostile dialogue ablation (a417f5cf): if a hostile has a dialogue and cannot be pacified,
  // progression cannot require BOTH slaying that hostile AND subsequently speaking with them.
  for (const room of [...project.rooms].sort((a, b) => cmpUtf16(a.id, b.id))) {
    if (!pass1.reachableRooms.has(room.id)) continue;
    for (const occ of [...room.occupants].sort((a, b) => cmpUtf16(a.id, b.id))) {
      if (occ.role !== 'hostile') continue;
      const eid = occ.engineEntityId ?? occ.id;
      const dlgId = occ.dialogueId?.trim() || room.neural.bakedSplat?.occupantAnchors?.[occ.id]?.dialogueId?.trim();
      if (!dlgId || !dialogueById.has(dlgId)) continue;
      if (pass1.obtainableFlags.has(`pacified:${eid}`) || pass1.obtainableFlags.has(`pacified:${occ.id}`)) {
        continue;
      }
      if (xorRuns >= MAX_XOR_ABLATION_BRANCHES) break;
      xorRuns += 1;
      const beforeSlain = runReachabilityFixpoint(project, roomById, dialogueById, {
        pessimisticSkillChecks: false,
        disabledNonDialogueProducers: new Set([`hostile:${room.id}:${eid}`]),
        impossibleHostileIds,
        exitExtraRequiredFlagClauses: hostileChokepoints.exitClauses,
        hotspotExtraRequiredFlagClauses: hostileChokepoints.hotspotClauses,
        occupantExtraRequiredFlagClauses: hostileChokepoints.occupantClauses,
      });
      xorRuns += 1;
      const afterSlain = runReachabilityFixpoint(project, roomById, dialogueById, {
        pessimisticSkillChecks: false,
        slainHostileIds: new Set([eid, occ.id]),
        impossibleHostileIds,
        exitExtraRequiredFlagClauses: hostileChokepoints.exitClauses,
        hotspotExtraRequiredFlagClauses: hostileChokepoints.hotspotClauses,
        occupantExtraRequiredFlagClauses: hostileChokepoints.occupantClauses,
      });
      for (const roomId of [...pass1.reachableRooms].sort(cmpUtf16)) {
        if (!beforeSlain.reachableRooms.has(roomId) && !afterSlain.reachableRooms.has(roomId)) {
          findings.push({
            code: 'CONJUNCTIVE_MUTEX_SOFTLOCK',
            severity: 'error',
            roomId,
            occupantId: occ.id,
            dialogueId: dlgId,
            message: `Room "${roomById.get(roomId)?.name ?? roomId}" requires dialogue "${dlgId}" from hostile "${occ.name}" after slaying them with no pacify path.`,
          });
        }
      }
      for (const questId of [...pass1.completableQuests].sort(cmpUtf16)) {
        if (!beforeSlain.completableQuests.has(questId) && !afterSlain.completableQuests.has(questId)) {
          findings.push({
            code: 'CONJUNCTIVE_MUTEX_SOFTLOCK',
            severity: 'error',
            questId,
            roomId: room.id,
            occupantId: occ.id,
            dialogueId: dlgId,
            message: `Quest "${questId}" requires dialogue "${dlgId}" from hostile "${occ.name}" after slaying them with no pacify path.`,
          });
        }
      }
    }
  }

  // Pass 4: Tarjan SCC analysis on every PropStateMachine (distinguishing critical vs flavor sinks)
  for (const room of project.rooms) {
    const hotspotAnchors = room.neural.bakedSplat?.hotspotAnchors;
    if (!hotspotAnchors) continue;
    for (const ia of room.interactables) {
      const pm = hotspotAnchors[ia.id]?.propMachine;
      if (pm) {
        auditPropMachineTarjanSccs(room, ia, pm, allConsumedFlags, allConsumedItems, pass1, findings);
      }
    }
  }

  // Pass 5: Scratch 10 cm WalkGrid flood-fill with permanent non-hostile solid occupant + always-solid prop discs
  for (const room of project.rooms) {
    auditRoomWalkGridOccupants(room, pass1.reachablePropStates, findings);
  }

  // Phase 12 Check 2b: OVERTUNED_MANDATORY_ENCOUNTER (Warning via combatWinsDisabled Horn ablation)
  const roomsWithValidHostiles = [...project.rooms]
    .sort((a, b) => cmpUtf16(a.id, b.id))
    .filter(
      (r) =>
        pass1.reachableRooms.has(r.id) &&
        r.occupants.some((o) => o.role === 'hostile' && !impossibleHostileIds.has(o.engineEntityId ?? o.id)),
    );
  if (roomsWithValidHostiles.length > 0) {
    const noCombatPass = runReachabilityFixpoint(project, roomById, dialogueById, {
      pessimisticSkillChecks: false,
      combatWinsDisabled: true,
      impossibleHostileIds,
      exitExtraRequiredFlagClauses: hostileChokepoints.exitClauses,
      hotspotExtraRequiredFlagClauses: hostileChokepoints.hotspotClauses,
      occupantExtraRequiredFlagClauses: hostileChokepoints.occupantClauses,
    });
    const anyCombatMandatory =
      [...pass1.reachableRooms].some((rId) => !noCombatPass.reachableRooms.has(rId)) ||
      [...pass1.completableQuests].some((qId) => !noCombatPass.completableQuests.has(qId));

    if (anyCombatMandatory) {
      for (const room of roomsWithValidHostiles) {
        const roomHostiles = room.occupants.filter(
          (o) => o.role === 'hostile' && !impossibleHostileIds.has(o.engineEntityId ?? o.id),
        );
        if (roomHostiles.length === 0) continue;

        const roomBlockedIds = new Set<string>(impossibleHostileIds);
        for (const h of roomHostiles) {
          roomBlockedIds.add(h.engineEntityId ?? h.id);
          roomBlockedIds.add(h.id);
        }
        const ablated = runReachabilityFixpoint(project, roomById, dialogueById, {
          pessimisticSkillChecks: false,
          impossibleHostileIds: roomBlockedIds,
          exitExtraRequiredFlagClauses: hostileChokepoints.exitClauses,
          hotspotExtraRequiredFlagClauses: hostileChokepoints.hotspotClauses,
          occupantExtraRequiredFlagClauses: hostileChokepoints.occupantClauses,
        });
        const isRoomMandatory =
          [...pass1.reachableRooms].some((rId) => !ablated.reachableRooms.has(rId)) ||
          [...pass1.completableQuests].some((qId) => !ablated.completableQuests.has(qId));
        if (!isRoomMandatory) continue;

        const optParty = computeOptimisticPartyStats(ablated);
        const optimisticPartyEhp = Math.max(1, optParty.maxHp + optParty.companionEhp + optParty.healPool);

        // Sequential optimal focus-fire expected damage calculation
        const enemyModels = roomHostiles
          .map((h) => {
            const hHp = h.combatStats?.maxHp ?? 18;
            const hMight = h.combatStats?.might ?? 4;
            const hAgil = h.combatStats?.agility ?? 3;
            const playerHitPct = Math.min(95, Math.max(5, 50 + optParty.agility * 5 - hAgil * 3)) / 100;
            let companionDpr = 0;
            for (const comp of optParty.companions) {
              const compHitPct = Math.min(95, Math.max(5, 50 + comp.agility * 5 - hAgil * 3)) / 100;
              companionDpr += compHitPct * comp.might;
            }
            const partyDpr = Math.max(0.1, playerHitPct * Math.max(1, optParty.might) + companionDpr);
            const enemyHitPct = Math.min(95, Math.max(5, 50 + hAgil * 5 - optParty.agility * 3)) / 100;
            const enemyDpr = enemyHitPct * Math.max(1, hMight);
            const roundsToKill = Math.max(1, Math.ceil(hHp / partyDpr));
            return { id: h.id, name: h.name, hHp, enemyDpr, roundsToKill };
          })
          .sort((a, b) => b.enemyDpr / Math.max(1, b.hHp) - a.enemyDpr / Math.max(1, a.hHp));

        let expectedDamageTaken = 0;
        for (let i = 0; i < enemyModels.length; i++) {
          const target = enemyModels[i]!;
          // Player acts first each round: target gets (roundsToKill - 1) retaliations; surviving peers get roundsToKill
          expectedDamageTaken += Math.max(0, target.roundsToKill - 1) * target.enemyDpr;
          for (let j = i + 1; j < enemyModels.length; j++) {
            expectedDamageTaken += target.roundsToKill * enemyModels[j]!.enemyDpr;
          }
        }

        if (expectedDamageTaken > optimisticPartyEhp * 2) {
          const isUnwinnableBoss = expectedDamageTaken > optimisticPartyEhp * 4;
          findings.push({
            code: 'OVERTUNED_MANDATORY_ENCOUNTER',
            severity: isUnwinnableBoss ? 'error' : 'warning',
            roomId: room.id,
            occupantId: roomHostiles[0]!.id,
            message: isUnwinnableBoss
              ? `Unwinnable mandatory encounter in "${room.name}" deals ~${expectedDamageTaken.toFixed(1)} expected damage vs optimistic party EHP ${optimisticPartyEhp.toFixed(1)} (> 4x EHP deficit) with no peaceful bypass.`
              : `Mandatory encounter in "${room.name}" deals ~${expectedDamageTaken.toFixed(1)} expected damage vs optimistic party EHP ${optimisticPartyEhp.toFixed(1)} (> 2x EHP deficit) with no peaceful bypass.`,
          });
        }
      }
    }
  }

  // Phase 12 Check 4: EQUIPPED_ITEM_CONSUMPTION_HAZARD (Warning: supply === 1 equippable item consumed by mandatory gate)
  for (const itemDef of project.rpg?.items ?? []) {
    if (!isEquippableItemDef(itemDef)) continue;
    if (pass1.itemSupply.get(itemDef.id) !== 1) continue;
    const sites = pass1.reachableConsumptionSites.get(itemDef.id);
    if (!sites || sites.size === 0) continue;

    const ablated = runReachabilityFixpoint(project, roomById, dialogueById, {
      pessimisticSkillChecks: false,
      impossibleHostileIds,
      exitExtraRequiredFlagClauses: hostileChokepoints.exitClauses,
      hotspotExtraRequiredFlagClauses: hostileChokepoints.hotspotClauses,
      occupantExtraRequiredFlagClauses: hostileChokepoints.occupantClauses,
      disabledConsumptionSites: new Set(sites.keys()),
    });
    const isMandatoryConsumer =
      [...pass1.reachableRooms].some((rId) => !ablated.reachableRooms.has(rId)) ||
      [...pass1.completableQuests].some((qId) => !ablated.completableQuests.has(qId));
    if (isMandatoryConsumer) {
      findings.push({
        code: 'EQUIPPED_ITEM_CONSUMPTION_HAZARD',
        severity: 'warning',
        itemId: itemDef.id,
        message: `Unique equippable item "${itemDef.name}" (${itemDef.id}, supply = 1) is consumed by a mandatory progression gate; players who equip it must unequip in Bag [I] before spending it.`,
      });
    }
  }

  // Phase 12 Check 5: Witness-aware UNREACHABLE_ATTITUDE_GATE (Error with 1e-4 float64 quantization tolerance)
  for (const dlg of [...(project.rpg?.dialogues ?? [])].sort((a, b) => cmpUtf16(a.id, b.id))) {
    const reachedNodes = pass1.reachableDialogueNodes.get(dlg.id);
    if (!reachedNodes || reachedNodes.size === 0) continue;
    const defaultSpeaker = dlg.speakers[0]?.trim() || undefined;

    const checkAttitudeGatesOnCondition = (
      cond: RpgConditionSpec | undefined,
      nodeId: string,
      label: string,
    ): void => {
      if (!cond) return;
      const req = extractConditionRequirements(cond, defaultSpeaker);
      for (const gate of req.attitudeGates) {
        if (!gate.entityId) {
          findings.push({
            code: 'UNREACHABLE_ATTITUDE_GATE',
            severity: 'error',
            dialogueId: dlg.id,
            nodeId,
            message: `${label} checks ${gate.axis} attitude without specifying a target NPC or dialogue speaker.`,
          });
          continue;
        }
        const bounds = pass1.attitudeBounds.get(gate.entityId) ?? {
          min: { trust: 0, fear: 0, admiration: 0, familiarity: 0 },
          max: { trust: 0, fear: 0, admiration: 0, familiarity: 0 },
        };
        if (gate.op === 'min' && bounds.max[gate.axis] + ATTITUDE_TOLERANCE < gate.threshold) {
          findings.push({
            code: 'UNREACHABLE_ATTITUDE_GATE',
            severity: 'error',
            dialogueId: dlg.id,
            nodeId,
            occupantId: gate.entityId,
            message: `${label} requires "${gate.entityId}" ${gate.axis} >= ${gate.threshold.toFixed(2)}, but maximum reachable ${gate.axis} is ${bounds.max[gate.axis].toFixed(2)}.`,
          });
        } else if (gate.op === 'max' && bounds.min[gate.axis] - ATTITUDE_TOLERANCE > gate.threshold) {
          findings.push({
            code: 'UNREACHABLE_ATTITUDE_GATE',
            severity: 'error',
            dialogueId: dlg.id,
            nodeId,
            occupantId: gate.entityId,
            message: `${label} requires "${gate.entityId}" ${gate.axis} <= ${gate.threshold.toFixed(2)}, but minimum reachable ${gate.axis} is ${bounds.min[gate.axis].toFixed(2)}.`,
          });
        }
      }
    };

    for (const nodeId of [...reachedNodes].sort()) {
      const node = dlg.nodes[nodeId];
      if (!node) continue;
      if (Array.isArray(node.text)) {
        for (let bi = 0; bi < node.text.length; bi++) {
          checkAttitudeGatesOnCondition(
            node.text[bi]?.condition,
            nodeId,
            `Dialogue "${dlg.id}" node "${nodeId}" text block #${bi + 1}`,
          );
        }
      }
      for (const choice of node.choices ?? []) {
        checkAttitudeGatesOnCondition(
          choice.condition,
          nodeId,
          `Dialogue "${dlg.id}" choice "${choice.id}"`,
        );
      }
    }
  }

  // 6. Non-blocking advisory when a newer 1.x minor schemaVersion is opened in 1.0.x
  if (typeof project.schemaVersion === 'string') {
    const m = /^1\.(\d+)\.(\d+)$/.exec(project.schemaVersion.trim());
    if (m && Number(m[1]) > 0) {
      findings.push({
        code: 'SCHEMA_NEWER_MINOR_VERSION',
        severity: 'warning',
        message: `Project declares newer 1.x schemaVersion "${project.schemaVersion}" (this release writes 1.0.0); unknown extension fields are preserved losslessly on save.`,
      });
    }
  }

  // 7. Non-blocking info note for pure discovery/lore flags (produced, never gating anything)
  for (const flag of [...allProducedFlags].sort()) {
    if (!allConsumedFlags.has(flag) && !implicitCombatFlags.has(flag)) {
      findings.push({
        code: 'DISCOVERY_FLAG',
        severity: 'info',
        flag,
        message: `Flag "${flag}" is recorded as a discovery/lore flag (not gating any exit or interactable).`,
      });
    }
  }

  const enrichedFindings: TownAuditFinding[] = findings
    .map((f) => {
      const meta = getTownAuditFindingMeta(f.code);
      return {
        ...f,
        title: f.title ?? meta.title,
        remediation: f.remediation ?? meta.remediation,
      };
    })
    .sort((a, b) =>
      cmpUtf16(a.code, b.code) ||
      cmpUtf16(a.severity, b.severity) ||
      cmpUtf16(a.roomId ?? '', b.roomId ?? '') ||
      cmpUtf16(a.interactableId ?? '', b.interactableId ?? '') ||
      cmpUtf16(a.occupantId ?? '', b.occupantId ?? '') ||
      cmpUtf16(a.dialogueId ?? '', b.dialogueId ?? '') ||
      cmpUtf16(a.nodeId ?? '', b.nodeId ?? '') ||
      cmpUtf16(a.stateId ?? '', b.stateId ?? '') ||
      cmpUtf16(a.flag ?? '', b.flag ?? '') ||
      cmpUtf16(a.itemId ?? '', b.itemId ?? '') ||
      cmpUtf16(a.questId ?? '', b.questId ?? '') ||
      cmpUtf16(a.exitId ?? '', b.exitId ?? '') ||
      cmpUtf16(a.message, b.message),
    );

  const solvable = !enrichedFindings.some((f) => f.severity === 'error');

  const obtainableItems: Record<string, number | 'inf'> = {};
  for (const k of [...pass1.itemSupply.keys()].sort()) {
    obtainableItems[k] = pass1.itemSupply.get(k)!;
  }

  const reachablePropStatesOut: Record<string, string[]> = {};
  for (const k of [...pass1.reachablePropStates.keys()].sort()) {
    reachablePropStatesOut[k] = [...pass1.reachablePropStates.get(k)!].sort();
  }

  const reachableDialogueNodesOut: Record<string, string[]> = {};
  for (const k of [...pass1.reachableDialogueNodes.keys()].sort()) {
    reachableDialogueNodesOut[k] = [...pass1.reachableDialogueNodes.get(k)!].sort();
  }

  return {
    solvable,
    reachableRoomIds: [...pass1.reachableRooms].sort(),
    obtainableFlags: [...pass1.obtainableFlags].sort(),
    discoverableCount: countDiscoverableInteractables(project),
    findings: enrichedFindings,
    obtainableItems,
    reachablePropStates: reachablePropStatesOut,
    reachableDialogueNodes: reachableDialogueNodesOut,
    completableQuests: [...pass1.completableQuests].sort(),
  };
}
