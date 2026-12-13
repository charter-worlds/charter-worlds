// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/town-audit.ts
// Pure zero-React, zero-Node, zero-Zod 5-pass polynomial Living Worlds & discovery-flag auditor.
// Shared identically by Studio Town Audit, `charter-worlds bundle inspect`, and runtime portal/hotspot guards.
// Side-effect-free at module scope so standalone `dist/player/` tree-shakes `auditTownReachability` completely.

import type {
  PropStateMachine,
  RpgConditionSpec,
  RpgDialogueDefinition,
  RpgEffectDefinition,
  RpgQuestDefinition,
} from './living-schema.js';
import type { ExitEdge, RoomInteractable, RoomNode, WalkWorldProject } from './schema.js';
import {
  WALK_CELL_BLOCKED,
  decodeWalkGrid,
  type DecodedWalkGrid,
} from './walk-grid-runtime.js';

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
  | 'OCCUPANT_BLOCKS_WALKGRID_PATH';

export type TownAuditSeverity = 'error' | 'warning' | 'info';

export interface TownAuditFinding {
  code: TownAuditFindingCode;
  severity: TownAuditSeverity;
  message: string;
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
  Partial<Pick<WalkWorldProject, 'rpg'>>;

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

interface ExtractedConditionReq {
  flags: string[];
  items: Map<string, number>;
}

function extractConditionRequirements(condition: RpgConditionSpec | undefined): ExtractedConditionReq {
  const flags: string[] = [];
  const items = new Map<string, number>();
  if (!condition) return { flags, items };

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
    if (p?.value !== false) {
      const flag = extractStringParam(p, ['id', 'flag', 'key', 'flagId']);
      if (flag) flags.push(flag);
    }
  } else if (t === 'has-item' || t === 'inventory-has' || t === 'requires-item') {
    const itemId = extractStringParam(p, ['itemId', 'item', 'id']);
    if (itemId) {
      const count = extractPositiveCount(p);
      items.set(itemId, Math.max(items.get(itemId) ?? 0, count));
    }
  }
  return { flags, items };
}

interface ExtractedEffectDelta {
  setsFlags: string[];
  grantsItems: Array<{ itemId: string; amount: ItemSupplyValue }>;
  consumesItems: Map<string, number>;
}

function extractEffectsDelta(effects: readonly RpgEffectDefinition[] | undefined): ExtractedEffectDelta {
  const setsFlags: string[] = [];
  const grantsItems: Array<{ itemId: string; amount: ItemSupplyValue }> = [];
  const consumesItems = new Map<string, number>();
  if (!effects) return { setsFlags, grantsItems, consumesItems };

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
      if (p?.value !== false) {
        const flag = extractStringParam(p, ['key', 'flag', 'flagId', 'id']);
        if (flag) setsFlags.push(flag);
      }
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
      if (giveItemId) {
        grantsItems.push({ itemId: giveItemId, amount: giveCount });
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
    }
  }
  return { setsFlags, grantsItems, consumesItems };
}

interface FixpointOptions {
  pessimisticSkillChecks: boolean;
  disabledChoiceKeys?: ReadonlySet<string>;
}

interface FixpointState {
  reachableRooms: Set<string>;
  obtainableFlags: Set<string>;
  itemSupply: Map<string, ItemSupplyValue>;
  reachablePropStates: Map<string, Set<string>>;
  reachableDialogueNodes: Map<string, Set<string>>;
  reachableQuestStages: Map<string, Set<string>>;
  completableQuests: Set<string>;
  reachableConsumptionSites: Map<string, Map<string, number>>; // itemId -> Map<siteKey, count>
}

function runReachabilityFixpoint(
  project: AuditTownProjectInput,
  roomById: ReadonlyMap<string, RoomNode>,
  dialogueById: ReadonlyMap<string, RpgDialogueDefinition>,
  options: FixpointOptions,
): FixpointState {
  const reachableRooms = new Set<string>();
  const obtainableFlags = new Set<string>();
  const itemSupply = new Map<string, ItemSupplyValue>();
  const firedItemSources = new Set<string>();
  const reachablePropStates = new Map<string, Set<string>>();
  const reachableDialogueNodes = new Map<string, Set<string>>();
  const reachableQuestStages = new Map<string, Set<string>>();
  const completableQuests = new Set<string>();
  const reachableConsumptionSites = new Map<string, Map<string, number>>();

  const grantItemOnce = (sourceKey: string, itemId: string, amount: ItemSupplyValue): boolean => {
    const k = `${sourceKey}::${itemId}`;
    if (firedItemSources.has(k)) return false;
    firedItemSources.add(k);
    const prev = itemSupply.get(itemId);
    const next = addSupplyValue(prev, amount);
    if (next === prev) return false;
    itemSupply.set(itemId, next);
    return true;
  };

  const recordConsumptionSite = (siteKey: string, itemId: string, count: number): void => {
    if (count <= 0) return;
    let sites = reachableConsumptionSites.get(itemId);
    if (!sites) {
      sites = new Map<string, number>();
      reachableConsumptionSites.set(itemId, sites);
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
  if (roomById.has(project.startingRoomId)) {
    reachableRooms.add(project.startingRoomId);
  }
  for (const fl of project.rpg?.startingFlags ?? []) {
    const trimmed = fl.trim();
    if (trimmed) obtainableFlags.add(trimmed);
  }
  const startingInv = project.rpg?.startingInventory ?? [];
  for (let i = 0; i < startingInv.length; i++) {
    const id = startingInv[i]!.trim();
    if (id) grantItemOnce(`starting-inv:${i}`, id, 1);
  }
  for (const itemDef of project.rpg?.items ?? []) {
    if (itemDef.initialSupply !== undefined && (itemDef.initialSupply === 'inf' || itemDef.initialSupply > 0)) {
      grantItemOnce(`item-def:${itemDef.id}`, itemDef.id, itemDef.initialSupply);
    }
  }

  const quests: readonly RpgQuestDefinition[] = project.rpg?.quests ?? [];

  const checkConditionSatisfied = (cond: RpgConditionSpec | undefined): boolean => {
    const req = extractConditionRequirements(cond);
    for (const fl of req.flags) {
      if (!obtainableFlags.has(fl)) return false;
    }
    for (const [itemId, count] of req.items) {
      if (!hasSufficientSupply(itemSupply, itemId, count)) return false;
    }
    return true;
  };

  const checkItemMapSatisfied = (req: ReadonlyMap<string, number>): boolean => {
    for (const [itemId, count] of req) {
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
        const dlgId = occ.dialogueId?.trim() || occupantAnchors?.[occ.id]?.dialogueId?.trim();
        if (dlgId) {
          const dlg = dialogueById.get(dlgId);
          if (dlg && activateDialogueNode(dlgId, dlg.entryNodeId)) {
            changed = true;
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

        if (isInteractableLocked(ia, obtainableFlags)) continue;

        const trigger = anchor?.rpgTrigger;
        const reqItems = countItemList(trigger?.requiresItems);
        const consItems = countItemList(trigger?.consumesItems);
        const combinedItems = combineItemReqs(reqItems, consItems);
        const triggerItemsOk = checkItemMapSatisfied(combinedItems);

        if (triggerItemsOk) {
          for (const [itemId, count] of consItems) {
            recordConsumptionSite(`trigger:${room.id}:${ia.id}`, itemId, count);
          }
          const setFlag = ia.setsFlag?.trim();
          if (setFlag && !obtainableFlags.has(setFlag)) {
            obtainableFlags.add(setFlag);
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
            const trReq = countItemList(tr.requiresItems);
            const trCons = countItemList(tr.consumesItems);
            const trCombined = combineItemReqs(trReq, trCons);
            if (!checkItemMapSatisfied(trCombined)) continue;

            for (const [itemId, count] of trCons) {
              recordConsumptionSite(`prop:${room.id}:${ia.id}:${tr.id}`, itemId, count);
            }

            const failsInPessimistic =
              options.pessimisticSkillChecks && Boolean(tr.skillCheck && !tr.skillCheck.retryable);
            if (!failsInPessimistic) {
              if (addPropState(propKey, tr.toState)) changed = true;
              for (const fl of tr.setsFlags ?? []) {
                const f = fl.trim();
                if (f && !obtainableFlags.has(f)) {
                  obtainableFlags.add(f);
                  changed = true;
                }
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
                const f = fl.trim();
                if (f && !obtainableFlags.has(f)) {
                  obtainableFlags.add(f);
                  changed = true;
                }
              }
            }
          }
        }
      }
    }

    // B. Dialogues
    for (const [dialogueId, reachedNodes] of reachableDialogueNodes) {
      const dlg = dialogueById.get(dialogueId);
      if (!dlg) continue;
      for (const nodeId of [...reachedNodes]) {
        const node = dlg.nodes[nodeId];
        if (!node) continue;

        const nodeDelta = extractEffectsDelta(node.effects);
        if (checkItemMapSatisfied(nodeDelta.consumesItems)) {
          for (const [itemId, count] of nodeDelta.consumesItems) {
            recordConsumptionSite(`dlg-node:${dialogueId}:${nodeId}`, itemId, count);
          }
          for (const fl of nodeDelta.setsFlags) {
            if (!obtainableFlags.has(fl)) {
              obtainableFlags.add(fl);
              changed = true;
            }
          }
          for (let gi = 0; gi < nodeDelta.grantsItems.length; gi++) {
            const g = nodeDelta.grantsItems[gi]!;
            if (grantItemOnce(`dlg-node:${dialogueId}:${nodeId}:${gi}`, g.itemId, g.amount)) {
              changed = true;
            }
          }
        }

        if (node.nextNodeId && activateDialogueNode(dialogueId, node.nextNodeId)) {
          changed = true;
        }

        for (const choice of node.choices ?? []) {
          const choiceKey = `${dialogueId}:${nodeId}:${choice.id}`;
          if (options.disabledChoiceKeys?.has(choiceKey)) continue;
          if (!checkConditionSatisfied(choice.condition)) continue;

          const choiceDelta = extractEffectsDelta(choice.effects);
          if (!checkItemMapSatisfied(choiceDelta.consumesItems)) continue;

          for (const [itemId, count] of choiceDelta.consumesItems) {
            recordConsumptionSite(`dlg-choice:${choiceKey}`, itemId, count);
          }

          const failsInPessimistic =
            options.pessimisticSkillChecks && Boolean(choice.skillCheck && !choice.skillCheck.retryable);
          if (!failsInPessimistic) {
            for (const fl of choiceDelta.setsFlags) {
              if (!obtainableFlags.has(fl)) {
                obtainableFlags.add(fl);
                changed = true;
              }
            }
            for (let gi = 0; gi < choiceDelta.grantsItems.length; gi++) {
              const g = choiceDelta.grantsItems[gi]!;
              if (grantItemOnce(`dlg-choice:${choiceKey}:${gi}`, g.itemId, g.amount)) {
                changed = true;
              }
            }
            if (activateDialogueNode(dialogueId, choice.nextNodeId)) {
              changed = true;
            }
          } else if (choice.skillCheck) {
            for (const fl of choice.skillCheck.failSetsFlags ?? []) {
              const f = fl.trim();
              if (f && !obtainableFlags.has(f)) {
                obtainableFlags.add(f);
                changed = true;
              }
            }
            if (choice.skillCheck.failNextNodeId && activateDialogueNode(dialogueId, choice.skillCheck.failNextNodeId)) {
              changed = true;
            }
          }
        }
      }
    }

    // C. Exits
    for (const ex of project.exits) {
      if (isExitLocked(ex, obtainableFlags)) continue;
      if (reachableRooms.has(ex.fromRoomId) && roomById.has(ex.toRoomId) && !reachableRooms.has(ex.toRoomId)) {
        reachableRooms.add(ex.toRoomId);
        changed = true;
      }
      if (
        ex.bidirectional &&
        reachableRooms.has(ex.toRoomId) &&
        roomById.has(ex.fromRoomId) &&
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
          for (const fl of d.setsFlags) {
            if (!obtainableFlags.has(fl)) {
              obtainableFlags.add(fl);
              changed = true;
            }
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
          for (const fl of d.setsFlags) {
            if (!obtainableFlags.has(fl)) {
              obtainableFlags.add(fl);
              changed = true;
            }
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
  }

  return {
    reachableRooms,
    obtainableFlags,
    itemSupply,
    reachablePropStates,
    reachableDialogueNodes,
    reachableQuestStages,
    completableQuests,
    reachableConsumptionSites,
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
  findings: TownAuditFinding[],
): void {
  if (machine.states.length < 2 || machine.transitions.length === 0) return;

  const stateIds = machine.states.map((s) => s.id);
  const stateSet = new Set(stateIds);
  const adj = new Map<string, string[]>();
  for (const s of stateIds) adj.set(s, []);
  for (const tr of machine.transitions) {
    if (stateSet.has(tr.fromState) && stateSet.has(tr.toState)) {
      adj.get(tr.fromState)!.push(tr.toState);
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

  // Out-degree per SCC in condensation DAG
  const sccOutDegree = new Int32Array(sccs.length);
  for (const tr of machine.transitions) {
    const a = sccIdByState.get(tr.fromState);
    const b = sccIdByState.get(tr.toState);
    if (a !== undefined && b !== undefined && a !== b) {
      sccOutDegree[a] = sccOutDegree[a]! + 1;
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
    for (const tr of machine.transitions) {
      if (compSet.has(tr.toState)) {
        for (const f of tr.setsFlags ?? []) sinkRewards.add(`flag:${f.trim()}`);
        for (const it of tr.grantsItems ?? []) sinkRewards.add(`item:${it.trim()}`);
      }
    }

    // Check if there exists a reachable alternative transition NOT entering this sink that produces
    // a distinct flag/item — and whether any forfeited reward is progression-critical.
    let forfeitsAlternativeReward = false;
    let forfeitsCriticalReward = false;
    for (const tr of machine.transitions) {
      if (!reachable.has(tr.fromState) || compSet.has(tr.toState)) continue;
      for (const f of tr.setsFlags ?? []) {
        const clean = f.trim();
        if (clean && !sinkRewards.has(`flag:${clean}`)) {
          forfeitsAlternativeReward = true;
          if (criticalFlags.has(clean)) forfeitsCriticalReward = true;
        }
      }
      for (const it of tr.grantsItems ?? []) {
        const clean = it.trim();
        if (clean && !sinkRewards.has(`item:${clean}`)) {
          forfeitsAlternativeReward = true;
          if (criticalItems.has(clean)) forfeitsCriticalReward = true;
        }
      }
    }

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

function auditRoomWalkGridOccupants(
  room: RoomNode,
  reachablePropStates: ReadonlyMap<string, ReadonlySet<string>>,
  findings: TownAuditFinding[],
): void {
  const splat = room.neural.bakedSplat;
  if (!splat?.walkGrid) return;

  const solidDiscs: Array<{ id: string; kind: 'occupant' | 'prop'; x: number; z: number; radiusMeters: number }> = [];

  if (splat.occupantAnchors) {
    for (const [id, anchor] of Object.entries(splat.occupantAnchors).sort(([a], [b]) => a.localeCompare(b))) {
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

  // Only stamp a dynamic prop obstacle in chokepoint BFS when EVERY reachable state of that prop blocks!
  if (splat.hotspotAnchors) {
    for (const [iaId, anchor] of Object.entries(splat.hotspotAnchors).sort(([a], [b]) => a.localeCompare(b))) {
      const pm = anchor.propMachine;
      if (!pm || pm.states.length === 0) continue;
      const reached = reachablePropStates.get(`${room.id}:${iaId}`) ?? new Set<string>([pm.initialState]);
      if (reached.size === 0) continue;
      let allBlocking = true;
      let minRadius = Infinity;
      for (const sid of reached) {
        const st = pm.states.find((s) => s.id === sid);
        const r = st && st.visible !== false ? (st.collisionRadiusMeters ?? 0) : 0;
        if (!(r > 0)) {
          allBlocking = false;
          break;
        }
        if (r < minRadius) minRadius = r;
      }
      if (allBlocking && Number.isFinite(minRadius) && minRadius > 0) {
        solidDiscs.push({
          id: iaId,
          kind: 'prop',
          x: anchor.position[0],
          z: anchor.position[2],
          radiusMeters: minRadius,
        });
      }
    }
  }

  if (solidDiscs.length === 0) return;

  let decoded: DecodedWalkGrid;
  try {
    decoded = decodeWalkGrid(splat.walkGrid);
  } catch {
    return;
  }

  const spawnX = splat.spawnPose?.position[0] ?? decoded.originX + (decoded.width * decoded.cellSizeMeters) * 0.5;
  const spawnZ = splat.spawnPose?.position[2] ?? decoded.originZ + (decoded.height * decoded.cellSizeMeters) * 0.5;
  const baseStart = findNearestUnblockedCell(decoded, decoded.cells, spawnX, spawnZ, 1.5);
  if (!baseStart) return;

  // Baseline reachability BEFORE stamping solid occupants/props
  const baselineVisited = runWalkGridBfsFromCell(decoded, decoded.cells, baseStart[0], baseStart[1]);

  // Stamp blocked discs (obstacle collisionRadiusMeters + player 0.22 m capsule) on a scratch copy
  const scratchCells = new Uint16Array(decoded.cells);
  const cs = decoded.cellSizeMeters;
  for (const disc of solidDiscs) {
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

  // If the spawn point itself was buried inside a solid obstacle's collision footprint, flag immediately
  const spawnStartIdx = baseStart[1] * decoded.width + baseStart[0];
  if (scratchCells[spawnStartIdx] === WALK_CELL_BLOCKED) {
    const first = solidDiscs[0]!;
    findings.push({
      code: 'OCCUPANT_BLOCKS_WALKGRID_PATH',
      severity: 'error',
      roomId: room.id,
      ...(first.kind === 'occupant' ? { occupantId: first.id } : { interactableId: first.id }),
      message: `Solid ${first.kind} in "${room.name}" overlaps the room spawnPose on the WalkGrid, trapping the player on entry.`,
    });
    return;
  }

  const stampedVisited = runWalkGridBfsFromCell(decoded, scratchCells, baseStart[0], baseStart[1]);

  // Check every portalAnchor reachable in baseline
  for (const [exitId, portal] of Object.entries(splat.portalAnchors ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    const reachR = Math.max(0.45, portal.triggerRadiusMeters ?? 0.75);
    if (
      hasReachableCellNear(decoded, baselineVisited, portal.position[0], portal.position[2], reachR) &&
      !hasReachableCellNear(decoded, stampedVisited, portal.position[0], portal.position[2], reachR)
    ) {
      findings.push({
        code: 'OCCUPANT_BLOCKS_WALKGRID_PATH',
        severity: 'error',
        roomId: room.id,
        exitId,
        message: `Solid occupant(s) in "${room.name}" block WalkGrid pathing from spawnPose to portal "${exitId}".`,
      });
    }
  }

  // Check every entryPose reachable in baseline
  for (const [fromId, pose] of Object.entries(splat.entryPoses ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    if (
      hasReachableCellNear(decoded, baselineVisited, pose.position[0], pose.position[2], 0.45) &&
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

  // Check every hotspotAnchor reachable in baseline
  for (const [iaId, hotspot] of Object.entries(splat.hotspotAnchors ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    const reachR = 1.25;
    if (
      hasReachableCellNear(decoded, baselineVisited, hotspot.position[0], hotspot.position[2], reachR) &&
      !hasReachableCellNear(decoded, stampedVisited, hotspot.position[0], hotspot.position[2], reachR)
    ) {
      findings.push({
        code: 'OCCUPANT_BLOCKS_WALKGRID_PATH',
        severity: 'error',
        roomId: room.id,
        interactableId: iaId,
        message: `Solid occupant(s) in "${room.name}" block WalkGrid pathing from spawnPose to hotspot "${iaId}".`,
      });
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
  const allConsumedFlags = new Set<string>();
  const allConsumedItems = new Set<string>();
  const globalItemSupply = new Map<string, ItemSupplyValue>();
  let hasNonRetryableSkillCheck = false;

  for (const fl of project.rpg?.startingFlags ?? []) {
    const f = fl.trim();
    if (f) allProducedFlags.add(f);
  }
  for (const item of project.rpg?.startingInventory ?? []) {
    const id = item.trim();
    if (id) globalItemSupply.set(id, addSupplyValue(globalItemSupply.get(id), 1));
  }
  for (const itemDef of project.rpg?.items ?? []) {
    if (itemDef.initialSupply !== undefined && (itemDef.initialSupply === 'inf' || itemDef.initialSupply > 0)) {
      globalItemSupply.set(itemDef.id, addSupplyValue(globalItemSupply.get(itemDef.id), itemDef.initialSupply));
    }
  }

  for (const room of project.rooms) {
    const iaIds = new Set(room.interactables.map((i) => i.id));
    const occIds = new Set(room.occupants.map((o) => o.id));
    const hotspotAnchors = room.neural.bakedSplat?.hotspotAnchors;
    const occupantAnchors = room.neural.bakedSplat?.occupantAnchors;

    for (const occ of room.occupants) {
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
          globalItemSupply.set(g.itemId, addSupplyValue(globalItemSupply.get(g.itemId), g.amount));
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
  }

  // Pass 1: Optimistic monotone fixpoint
  const pass1 = runReachabilityFixpoint(project, roomById, dialogueById, {
    pessimisticSkillChecks: false,
  });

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
          } else if (!hasSufficientSupply(pass1.itemSupply, itemId, needed)) {
            const avail = pass1.itemSupply.get(itemId) ?? 0;
            findings.push({
              code: 'INSUFFICIENT_ITEM_SUPPLY',
              severity: 'error',
              roomId: room.id,
              interactableId: ia.id,
              itemId,
              message: `${contextLabel} requires ${needed}x "${itemId}", but only ${avail} can be obtained.`,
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
          } else if (!hasSufficientSupply(pass1.itemSupply, itemId, needed)) {
            const avail = pass1.itemSupply.get(itemId) ?? 0;
            findings.push({
              code: 'INSUFFICIENT_ITEM_SUPPLY',
              severity: 'error',
              dialogueId: dlg.id,
              nodeId,
              itemId,
              message: `Dialogue "${dlg.id}" choice "${choice.id}" requires ${needed}x "${itemId}", but only ${avail} can be obtained.`,
            });
          }
        }
      }
    }
  }

  // Shared consumable contention check (multiple distinct reachable sinks sharing insufficient finite supply)
  for (const [itemId, sites] of [...pass1.reachableConsumptionSites.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (sites.size < 2) continue;
    const supply = pass1.itemSupply.get(itemId);
    if (supply === 'inf') continue;
    const avail = supply ?? 0;
    let totalDemanded = 0;
    for (const c of sites.values()) totalDemanded += c;
    if (totalDemanded > avail) {
      findings.push({
        code: 'SHARED_CONSUMABLE_CONTENTION',
        severity: 'warning',
        itemId,
        message: `Consumable item "${itemId}" has total finite supply ${avail}, but ${sites.size} distinct reachable consumers demand ${totalDemanded} total.`,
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
      const blockedByMissingOnly =
        findings.some((f) => f.code === 'MISSING_FLAG_PRODUCER') &&
        !findings.some((f) => f.code === 'CIRCULAR_FLAG_SOFTLOCK');
      if (!blockedByMissingOnly) {
        findings.push({
          code: 'CIRCULAR_FLAG_SOFTLOCK',
          severity: 'error',
          roomId: room.id,
          message: `Room "${room.name}" (${room.id}) is connected by exits but soft-locked behind an unobtainable flag.`,
        });
      }
    }
  }

  // Pass 2: Pessimistic-RNG ("Murphy's Law") Pass — zero false positives on retryable/flavor checks
  if (hasNonRetryableSkillCheck) {
    const pass2 = runReachabilityFixpoint(project, roomById, dialogueById, {
      pessimisticSkillChecks: true,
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

  // Pass 3: Per-Choice XOR Ablation on one-way branching dialogues (strictly polynomial <= B runs)
  let xorRuns = 0;
  for (const dlg of [...(project.rpg?.dialogues ?? [])].sort((a, b) => a.id.localeCompare(b.id))) {
    const reachedNodes = pass1.reachableDialogueNodes.get(dlg.id);
    if (!reachedNodes) continue;
    for (const nodeId of [...reachedNodes].sort()) {
      const node = dlg.nodes[nodeId];
      if (!node?.choices || node.choices.length < 2) continue;
      if (xorRuns >= MAX_XOR_ABLATION_BRANCHES) break;

      // Filter to one-way choices (do NOT loop back to `nodeId` in the dialogue graph)
      const oneWayChoices = node.choices.filter(
        (c) => !canDialogueReachNode(dlg, c.nextNodeId, nodeId),
      );
      if (oneWayChoices.length < 2) continue;

      const branchOutcomes: Array<{ choiceId: string; result: FixpointState }> = [];
      for (const chosen of oneWayChoices) {
        if (xorRuns >= MAX_XOR_ABLATION_BRANCHES) break;
        xorRuns += 1;
        const disabled = new Set<string>();
        for (const sibling of oneWayChoices) {
          if (sibling.id !== chosen.id) {
            disabled.add(`${dlg.id}:${nodeId}:${sibling.id}`);
          }
        }
        const res = runReachabilityFixpoint(project, roomById, dialogueById, {
          pessimisticSkillChecks: false,
          disabledChoiceKeys: disabled,
        });
        branchOutcomes.push({ choiceId: chosen.id, result: res });
      }
      if (branchOutcomes.length < 2) continue;

      // Check 3a: Conjunctive mutex soft-lock (reachable in Pass 1 union, unreachable in EVERY single branch)
      const mutexBlockedRooms = new Set<string>();
      for (const roomId of [...pass1.reachableRooms].sort()) {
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
      for (const questId of [...pass1.completableQuests].sort()) {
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
          .sort()
          .find((rId) => !mutexBlockedRooms.has(rId) && !branch.result.reachableRooms.has(rId));
        const missedQuest = [...pass1.completableQuests]
          .sort()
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
    }
  }

  // Pass 4: Tarjan SCC analysis on every PropStateMachine (distinguishing critical vs flavor sinks)
  for (const room of project.rooms) {
    const hotspotAnchors = room.neural.bakedSplat?.hotspotAnchors;
    if (!hotspotAnchors) continue;
    for (const ia of room.interactables) {
      const pm = hotspotAnchors[ia.id]?.propMachine;
      if (pm) {
        auditPropMachineTarjanSccs(room, ia, pm, allConsumedFlags, allConsumedItems, findings);
      }
    }
  }

  // Pass 5: Scratch 10 cm WalkGrid flood-fill with solid occupant + permanently solid prop collision discs
  for (const room of project.rooms) {
    auditRoomWalkGridOccupants(room, pass1.reachablePropStates, findings);
  }

  // 6. Non-blocking info note for pure discovery/lore flags (produced, never gating anything)
  for (const flag of [...allProducedFlags].sort()) {
    if (!allConsumedFlags.has(flag)) {
      findings.push({
        code: 'DISCOVERY_FLAG',
        severity: 'info',
        flag,
        message: `Flag "${flag}" is recorded as a discovery/lore flag (not gating any exit or interactable).`,
      });
    }
  }

  const solvable = !findings.some((f) => f.severity === 'error');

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
    findings,
    obtainableItems,
    reachablePropStates: reachablePropStatesOut,
    reachableDialogueNodes: reachableDialogueNodesOut,
    completableQuests: [...pass1.completableQuests].sort(),
  };
}
