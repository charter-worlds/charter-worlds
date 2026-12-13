// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/rpg-compile.ts
// Pure browser+Node compiler from `WalkWorldProject` -> canonical `@ai-rpg-engine/content-schema`
// ContentPack + unified flag/prop/skill-check bindings.
// Returns `null` for pure non-RPG walkthroughs so `dist/player/` never loads the lazy RPG chunk.

import type { ContentPack } from '@ai-rpg-engine/content-schema';
import type {
  HotspotRpgTrigger,
  PropStateMachine,
  RpgConditionSpec,
  RpgEffectDefinition,
  RpgScalarValue,
  SkillCheckSpec,
} from './living-schema.js';
import type { AmbientSpec, RoomNode, WalkWorldProject } from './schema.js';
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

export interface CompiledCharterRpgPack {
  worldId: string;
  startingRoomId: string;
  seed: number;
  rulesetId: string;
  playerId: 'player';
  playerName: string;
  savePersistence: 'ephemeral' | 'opt-in-browser';
  /** Full 64-char SHA-256 hex digest over canonical sim-affecting pack fields. */
  contentPackHash: string;
  /** Short 8-char prefix used to scope IndexedDB/localStorage keys (`${worldId}:${packHash8}:${slot}`). */
  packHash8: string;
  /** Canonical `@ai-rpg-engine/content-schema` 4.5.0 ContentPack ready for `applyContentPack()`. */
  contentPack: CompiledContentPack;
  /** Initial `world.globals` flag map (single flag store for both legacy v0.9.0 flags & RPG rules). */
  startingGlobals: Record<string, boolean>;
  /** Directed exit lock bindings keyed by `${fromRoomId}-->${toRoomId}` reading `world.globals[requiresFlag]`. */
  exitLocks: Record<string, CompiledExitLockBinding>;
  /** Interactable bindings keyed by `${roomId}:${interactableId}` reading/writing `world.globals`. */
  interactableBindings: Record<string, CompiledInteractableBinding>;
  /** Charter-specific dialogue node extensions (voice cues & skill checks) kept off ContentPack wire nodes. */
  dialogueNodeVoiceCues: Record<string, string>;
  dialogueChoiceSkillChecks: Record<string, SkillCheckSpec>;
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
    return { type: 'has-item', params: { id } };
  }
  return { type: cond.type.trim(), params: p };
}

/**
 * Normalizes Charter authoring effects into `@ai-rpg-engine/modules` `dialogue-core.ts`
 * exact canonical effect shapes (`set-flag` -> `set-global` `{ key, value: true }`).
 */
export function normalizeEffectForEngine(ef: RpgEffectDefinition): CompiledEffectDefinition {
  const t = ef.type.trim().toLowerCase();
  const p = { ...ef.params };

  if (t === 'set-flag' || t === 'set-global' || t === 'zone-flag' || t === 'set-zone-state' || t === 'grant-flag') {
    const key = String(p.key ?? p.flag ?? p.flagId ?? p.id ?? '').trim();
    const value = p.value !== undefined ? p.value : true;
    return {
      type: 'set-global',
      ...(ef.target ? { target: ef.target } : {}),
      params: { key, value },
    };
  }
  return {
    type: ef.type.trim(),
    ...(ef.target ? { target: ef.target } : {}),
    params: p,
  };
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
      const anchor = hotspotAnchors?.[ia.id];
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
  const entities: CompiledEntityBlueprint[] = [
    {
      id: 'player',
      type: 'player',
      name: rpg.playerName,
      tags: ['player'],
      baseStats: rpg.playerStats ? { ...rpg.playerStats } : { vigor: 3, instinct: 3, will: 3 },
      baseResources: { hp: 12, stamina: 6 },
      ...(rpg.startingInventory && rpg.startingInventory.length > 0
        ? { inventory: [...rpg.startingInventory] }
        : {}),
    },
  ];
  const placements: Array<{ entityId: string; zoneId: string }> = [
    { entityId: 'player', zoneId: project.startingRoomId },
  ];
  const seenEntities = new Set<string>(['player']);

  // Track dialogues authored in project.rpg.dialogues + fallback greeting dialogues
  const dialogueNodeVoiceCues: Record<string, string> = {};
  const dialogueChoiceSkillChecks: Record<string, SkillCheckSpec> = {};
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
        if (ch.skillCheck) {
          dialogueChoiceSkillChecks[`${dlg.id}:${nodeKey}:${ch.id}`] = ch.skillCheck;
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
        entities.push({
          id: entityId,
          type: isHostile ? 'enemy' : 'npc',
          name: occ.name,
          tags: isHostile ? ['hostile', 'enemy'] : ['named', occ.role],
          baseStats: isHostile
            ? { vigor: 4, instinct: 3, will: 3 }
            : { vigor: 2, instinct: 3, will: 4 },
          baseResources: { hp: isHostile ? 18 : 12, stamina: 6 },
        });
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

  // Items (strictly content-schema ItemDefinition fields)
  const items: CompiledItemDefinition[] = rpg.items.map((it) => ({
    id: it.id,
    name: it.name,
    ...(it.description ? { description: it.description } : {}),
    ...(it.slot ? { slot: it.slot } : {}),
    ...(it.rarity ? { rarity: it.rarity } : {}),
    ...(it.statModifiers ? { statModifiers: { ...it.statModifiers } } : {}),
    ...(it.resourceModifiers ? { resourceModifiers: { ...it.resourceModifiers } } : {}),
    ...(it.grantedTags ? { grantedTags: [...it.grantedTags] } : {}),
    ...(it.grantedVerbs ? { grantedVerbs: [...it.grantedVerbs] } : {}),
    ...(it.requiredTags ? { requiredTags: [...it.requiredTags] } : {}),
  }));

  // Quests (normalized conditions & effects)
  const quests: CompiledQuestDefinition[] = rpg.quests.map((q) => ({
    id: q.id,
    name: q.name,
    stages: q.stages.map((st) => ({
      id: st.id,
      name: st.name,
      ...(st.description ? { description: st.description } : {}),
      ...(st.objectives ? { objectives: [...st.objectives] } : {}),
      ...(st.triggers
        ? {
            triggers: st.triggers.map((tr) => ({
              event: tr.event,
              ...(tr.condition ? { condition: normalizeConditionForEngine(tr.condition) } : {}),
              effect: normalizeEffectForEngine(tr.effect),
            })),
          }
        : {}),
      ...(st.nextStage ? { nextStage: st.nextStage } : {}),
      ...(st.failStage ? { failStage: st.failStage } : {}),
    })),
    ...(q.triggers
      ? {
          triggers: q.triggers.map((tr) => ({
            event: tr.event,
            ...(tr.condition ? { condition: normalizeConditionForEngine(tr.condition) } : {}),
            effect: normalizeEffectForEngine(tr.effect),
          })),
        }
      : {}),
    ...(q.rewards ? { rewards: q.rewards.map((rw) => ({ type: rw.type, params: { ...rw.params } })) } : {}),
    ...(q.failConditions ? { failConditions: q.failConditions.map(normalizeConditionForEngine) } : {}),
  }));

  // Districts & Factions
  const factions: NonNullable<CompiledContentPack['factions']> = {};
  const districts: NonNullable<CompiledContentPack['districts']> = [];
  for (const d of project.districts) {
    const zoneIds = project.rooms.filter((r) => r.districtId === d.id).map((r) => r.id);
    if (zoneIds.length === 0) continue;
    const controllingFaction = d.controllingFaction?.trim() || undefined;
    if (controllingFaction && !factions[controllingFaction]) {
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

  const contentPackHash = computeBrowserContentPackHash(contentPack);
  return {
    worldId: project.id,
    startingRoomId: project.startingRoomId,
    seed: rpg.seed,
    rulesetId: rpg.rulesetId,
    playerId: 'player',
    playerName: rpg.playerName,
    savePersistence: rpg.savePersistence,
    contentPackHash,
    packHash8: contentPackHash.slice(0, 8),
    contentPack,
    startingGlobals,
    exitLocks,
    interactableBindings,
    dialogueNodeVoiceCues,
    dialogueChoiceSkillChecks,
  };
}
