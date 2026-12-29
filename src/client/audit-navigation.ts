// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/audit-navigation.ts
// Pure resolver mapping any TownAuditFinding (including Phase 12 encounter, equipment,
// and attitude diagnostics) to a deterministic Studio room + inspector tab + DOM target.

import type { WalkWorldProject } from '../shared/schema.js';
import type { TownAuditFinding, TownAuditFindingCode } from '../shared/town-audit.js';

export type InspectorTabKey = 'space' | 'cast' | 'anchors' | 'prompt' | 'world';

export interface StudioAuditFocusTarget {
  readonly nonce: number;
  readonly tab: InspectorTabKey;
  readonly roomId?: string;
  readonly occupantId?: string;
  readonly dialogueId?: string;
  readonly nodeId?: string;
  readonly itemId?: string;
  readonly questId?: string;
  readonly interactableId?: string;
  readonly exitId?: string;
  readonly code?: TownAuditFindingCode;
  readonly buttonLabel: string;
}

const SPATIAL_OCCUPANT_CODES = new Set<TownAuditFindingCode>([
  'UNRESOLVABLE_HOSTILE_CHOKEPOINT',
  'OCCUPANT_BLOCKS_WALKGRID_PATH',
  'ORPHAN_OCCUPANT_ANCHOR',
]);

const WALKGRID_LAYOUT_CODES = new Set<TownAuditFindingCode>([
  'WALKGRID_UNWALKABLE_POSE',
  'WALKGRID_PATH_UNREACHABLE',
]);

const COMBAT_OCCUPANT_CODES = new Set<TownAuditFindingCode>([
  'MATHEMATICALLY_IMPOSSIBLE_ENCOUNTER',
  'OVERTUNED_MANDATORY_ENCOUNTER',
]);

const EQUIPMENT_ITEM_CODES = new Set<TownAuditFindingCode>([
  'UNREACHABLE_EQUIPMENT_REQUIREMENT',
  'EQUIPPED_ITEM_CONSUMPTION_HAZARD',
  'MISSING_ITEM_PRODUCER',
  'INSUFFICIENT_ITEM_SUPPLY',
  'SHARED_CONSUMABLE_CONTENTION',
]);

const DIALOGUE_CODES = new Set<TownAuditFindingCode>([
  'UNREACHABLE_ATTITUDE_GATE',
  'DEAD_DIALOGUE_NODE',
  'MISSING_DIALOGUE_REF',
  'CONJUNCTIVE_MUTEX_SOFTLOCK',
  'DEAD_END_CHOICE_BRANCH',
]);

const QUEST_CODES = new Set<TownAuditFindingCode>([
  'QUEST_INVALID_REF',
  'QUEST_UNOFFERABLE',
  'QUEST_UNCOMPLETABLE',
  'UNREACHABLE_QUEST_STAGE',
]);

const PROP_ANCHOR_CODES = new Set<TownAuditFindingCode>([
  'ORPHAN_HOTSPOT_ANCHOR',
  'PROP_INVALID_REF',
  'PROP_STATE_UNREACHABLE',
  'PROP_IRREVERSIBLE_CRITICAL_SINK',
  'IRREVERSIBLE_PROP_SINK_WARNING',
]);

function findRoomIdForOccupant(project: WalkWorldProject, occupantOrEntityId: string): string | undefined {
  for (const room of project.rooms) {
    if (
      room.occupants.some(
        (occ) => occ.id === occupantOrEntityId || occ.engineEntityId === occupantOrEntityId,
      )
    ) {
      return room.id;
    }
  }
  return undefined;
}

function findRoomIdForDialogue(project: WalkWorldProject, dialogueId: string): string | undefined {
  for (const room of project.rooms) {
    if (
      room.occupants.some((occ) => occ.dialogueId === dialogueId) ||
      Object.values(room.neural.bakedSplat?.occupantAnchors ?? {}).some(
        (anchor) => anchor.dialogueId === dialogueId,
      ) ||
      Object.values(room.neural.bakedSplat?.hotspotAnchors ?? {}).some(
        (anchor) => anchor.rpgTrigger?.dialogueId === dialogueId,
      )
    ) {
      return room.id;
    }
  }
  return undefined;
}

function resolveOccupantIdInRoom(
  project: WalkWorldProject,
  roomId: string | undefined,
  occupantOrEntityId: string | undefined,
): string | undefined {
  if (!occupantOrEntityId) return undefined;
  const room = roomId ? project.rooms.find((r) => r.id === roomId) : undefined;
  const matched = room?.occupants.find(
    (occ) => occ.id === occupantOrEntityId || occ.engineEntityId === occupantOrEntityId,
  );
  return matched?.id ?? occupantOrEntityId;
}

/**
 * Resolves a `TownAuditFinding` into a concrete Studio click-to-focus target, or `null` for
 * non-navigable info notes (e.g. standalone `DISCOVERY_FLAG` without a room/entity/item reference).
 */
export function resolveAuditFindingFocusTarget(
  project: WalkWorldProject,
  finding: TownAuditFinding,
  nonce: number,
): StudioAuditFocusTarget | null {
  const hasKnownItem = Boolean(
    finding.itemId && (project.rpg?.items ?? []).some((it) => it.id === finding.itemId),
  );
  const hasKnownDialogue = Boolean(
    finding.dialogueId && (project.rpg?.dialogues ?? []).some((d) => d.id === finding.dialogueId),
  );
  const hasKnownQuest = Boolean(
    finding.questId && (project.rpg?.quests ?? []).some((q) => q.id === finding.questId),
  );

  // 1. Spatial hostile/occupant WalkGrid diagnostics -> Anchors tab if splat exists, else Cast & Rules
  if (SPATIAL_OCCUPANT_CODES.has(finding.code)) {
    const roomId =
      finding.roomId ??
      (finding.occupantId ? findRoomIdForOccupant(project, finding.occupantId) : undefined);
    const room = roomId ? project.rooms.find((r) => r.id === roomId) : undefined;
    const occupantId = resolveOccupantIdInRoom(project, roomId, finding.occupantId);
    const tab: InspectorTabKey = room?.neural.bakedSplat ? 'anchors' : 'cast';
    return {
      nonce,
      tab,
      ...(roomId ? { roomId } : {}),
      ...(occupantId ? { occupantId } : {}),
      code: finding.code,
      buttonLabel: room ? `Focus ${occupantId ?? room.name}` : 'Focus Character',
    };
  }

  // 1b. Raw WalkGrid pose/path diagnostics -> Anchors tab on target room
  if (WALKGRID_LAYOUT_CODES.has(finding.code) && finding.roomId) {
    const room = project.rooms.find((r) => r.id === finding.roomId);
    const tab: InspectorTabKey = room?.neural.bakedSplat ? 'anchors' : 'space';
    return {
      nonce,
      tab,
      roomId: finding.roomId,
      ...(finding.exitId ? { exitId: finding.exitId } : {}),
      ...(finding.interactableId ? { interactableId: finding.interactableId } : {}),
      code: finding.code,
      buttonLabel: `Focus ${finding.interactableId ?? finding.exitId ?? room?.name ?? finding.roomId}`,
    };
  }

  // 2. Encounter balance / impossible encounter diagnostics -> Cast & Rules character combat card
  if (COMBAT_OCCUPANT_CODES.has(finding.code)) {
    const roomId =
      finding.roomId ??
      (finding.occupantId ? findRoomIdForOccupant(project, finding.occupantId) : undefined);
    const occupantId = resolveOccupantIdInRoom(project, roomId, finding.occupantId);
    return {
      nonce,
      tab: 'cast',
      ...(roomId ? { roomId } : {}),
      ...(occupantId ? { occupantId } : {}),
      code: finding.code,
      buttonLabel: occupantId ? `Focus ${occupantId}` : 'Focus Encounter',
    };
  }

  // 3. Equipment & item diagnostics -> Cast & Rules ItemsAndQuestsPanel item card (or dialogue if missing item)
  if (EQUIPMENT_ITEM_CODES.has(finding.code)) {
    if (hasKnownItem && finding.itemId) {
      return {
        nonce,
        tab: 'cast',
        ...(finding.roomId ? { roomId: finding.roomId } : {}),
        itemId: finding.itemId,
        code: finding.code,
        buttonLabel: `Focus Item ${finding.itemId}`,
      };
    }
    if (hasKnownDialogue && finding.dialogueId) {
      const roomId = finding.roomId ?? findRoomIdForDialogue(project, finding.dialogueId);
      return {
        nonce,
        tab: 'cast',
        ...(roomId ? { roomId } : {}),
        dialogueId: finding.dialogueId,
        ...(finding.nodeId ? { nodeId: finding.nodeId } : {}),
        code: finding.code,
        buttonLabel: `Focus Dialogue ${finding.dialogueId}`,
      };
    }
    if (hasKnownQuest && finding.questId) {
      return {
        nonce,
        tab: 'cast',
        questId: finding.questId,
        code: finding.code,
        buttonLabel: `Focus Quest ${finding.questId}`,
      };
    }
    return {
      nonce,
      tab: 'cast',
      ...(finding.roomId ? { roomId: finding.roomId } : {}),
      ...(finding.itemId ? { itemId: finding.itemId } : {}),
      code: finding.code,
      buttonLabel: 'Focus Items',
    };
  }

  // 4. Attitude gates & dialogue diagnostics -> Cast & Rules DialogueAuthoringPanel
  if (DIALOGUE_CODES.has(finding.code)) {
    const roomId =
      finding.roomId ??
      (finding.dialogueId ? findRoomIdForDialogue(project, finding.dialogueId) : undefined) ??
      (finding.occupantId ? findRoomIdForOccupant(project, finding.occupantId) : undefined);
    if (hasKnownDialogue && finding.dialogueId) {
      return {
        nonce,
        tab: 'cast',
        ...(roomId ? { roomId } : {}),
        dialogueId: finding.dialogueId,
        ...(finding.nodeId ? { nodeId: finding.nodeId } : {}),
        code: finding.code,
        buttonLabel: finding.nodeId
          ? `Focus ${finding.dialogueId}:${finding.nodeId}`
          : `Focus Dialogue ${finding.dialogueId}`,
      };
    }
    const occupantId = resolveOccupantIdInRoom(project, roomId, finding.occupantId);
    return {
      nonce,
      tab: 'cast',
      ...(roomId ? { roomId } : {}),
      ...(occupantId ? { occupantId } : {}),
      code: finding.code,
      buttonLabel: occupantId ? `Focus ${occupantId}` : 'Focus Dialogues',
    };
  }

  // 5. Quest diagnostics -> Cast & Rules ItemsAndQuestsPanel quest selector
  if (QUEST_CODES.has(finding.code)) {
    return {
      nonce,
      tab: 'cast',
      ...(finding.questId ? { questId: finding.questId } : {}),
      code: finding.code,
      buttonLabel: finding.questId ? `Focus Quest ${finding.questId}` : 'Focus Quests',
    };
  }

  // 6. Prop / hotspot anchor diagnostics -> Anchors tab on target room
  if (PROP_ANCHOR_CODES.has(finding.code) && finding.roomId) {
    return {
      nonce,
      tab: 'anchors',
      roomId: finding.roomId,
      ...(finding.interactableId ? { interactableId: finding.interactableId } : {}),
      code: finding.code,
      buttonLabel: `Focus ${finding.interactableId ?? finding.roomId}`,
    };
  }

  // 7. Generic room/exit/interactable/item/dialogue fallback
  if (finding.exitId) {
    const matchedExit = project.exits.find((e) => e.id === finding.exitId);
    const roomId = finding.roomId ?? matchedExit?.fromRoomId;
    const room = roomId ? project.rooms.find((r) => r.id === roomId) : undefined;
    const tab: InspectorTabKey = room?.neural.bakedSplat ? 'anchors' : 'cast';
    return {
      nonce,
      tab,
      ...(roomId ? { roomId } : {}),
      exitId: finding.exitId,
      code: finding.code,
      buttonLabel: `Focus Portal ${matchedExit?.transitionLabel ?? finding.exitId}`,
    };
  }

  if (finding.roomId) {
    const room = project.rooms.find((r) => r.id === finding.roomId);
    if (finding.interactableId) {
      return {
        nonce,
        tab: 'anchors',
        roomId: finding.roomId,
        interactableId: finding.interactableId,
        code: finding.code,
        buttonLabel: `Focus ${finding.interactableId}`,
      };
    }
    return {
      nonce,
      tab: 'space',
      roomId: finding.roomId,
      code: finding.code,
      buttonLabel: `Focus ${room?.name ?? finding.roomId}`,
    };
  }

  if (hasKnownDialogue && finding.dialogueId) {
    return {
      nonce,
      tab: 'cast',
      dialogueId: finding.dialogueId,
      ...(finding.nodeId ? { nodeId: finding.nodeId } : {}),
      code: finding.code,
      buttonLabel: `Focus ${finding.dialogueId}`,
    };
  }

  if (hasKnownItem && finding.itemId) {
    return {
      nonce,
      tab: 'cast',
      itemId: finding.itemId,
      code: finding.code,
      buttonLabel: `Focus ${finding.itemId}`,
    };
  }

  if (hasKnownQuest && finding.questId) {
    return {
      nonce,
      tab: 'cast',
      questId: finding.questId,
      code: finding.code,
      buttonLabel: `Focus ${finding.questId}`,
    };
  }

  return null;
}
