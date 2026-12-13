// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/rpg-session.ts
// Zero-Node, zero-DOM, zero-Zod, zero-React browser+Node deterministic `@ai-rpg-engine` runtime.
// Encapsulates `Engine`, `applyContentPack`, `traversalCore`, `createDialogueCore`,
// `createInventoryCore`, `createQuestCore`, `createEnvironmentCore`, `createDistrictCore`,
// `engine.store.rng`-bound `@mcptoolshop/roll` skill checks, single-chokepoint `runDeterministicStep`,
// bounded out-of-order `charter.quest.reconcile`, transactional `barter-swap`, and hardened snapshots.

import { applyContentPack } from '@ai-rpg-engine/content-schema';
import {
  Engine,
  stateHash,
  type EngineModule,
} from '@ai-rpg-engine/core';
import {
  KNOWN_CONDITION_TYPES,
  createDialogueCore,
  createDistrictCore,
  createEnvironmentCore,
  createInventoryCore,
  createQuestCore,
  evaluateCondition as evaluateModuleCondition,
  getQuestDefinitions,
  giveItem,
  makeEvent,
  questProgressCount,
  questProgressRequired,
  traversalCore,
  unregisterQuestContent,
  type ItemEffect,
} from '@ai-rpg-engine/modules';
import { roll } from '@mcptoolshop/roll';
import type { PropStateMachine, PropStateTransition } from './living-schema.js';
import {
  compileContentPack,
  normalizeConditionForEngine,
  normalizeEffectForEngine,
  type CompiledCharterRpgPack,
  type CompiledConditionSpec,
  type CompiledDialogueDefinition,
  type CompiledDialogueNode,
  type CompiledEffectDefinition,
  type CompiledQuestDefinition,
} from './rpg-compile.js';
import type {
  ActiveDialogueView,
  DialogueChoiceView,
  HotspotActionView,
  HotspotTransitionOptionView,
  InventoryItemView,
  ItemUseResult,
  QuestJournalEntryView,
  QuestJournalStageView,
  RpgEntitySummary,
  SkillCheckOutcome,
} from './rpg-types.js';
import type { RoomInteractable, WalkWorldProject } from './schema.js';
import {
  decodeClipboardSaveCode,
  encodeClipboardSaveCode,
  parseAndValidateRpgSnapshot,
  safeSnapPose,
  serializeRpgSnapshot,
  type CharterRpgSnapshotPose,
  type CharterRpgSnapshotV1,
  type ParsedRpgSnapshotResult,
  type SnapshotSolidOccupant,
  type ValidateRpgSnapshotOptions,
} from './snapshot-codec.js';
import { stripVoiceMarkupForCaption } from './voice-text.js';
import { resolveDirectionalSplatPose } from './splat-math.js';
import { decodeWalkGrid, type DecodedWalkGrid } from './walk-grid-runtime.js';

const KNOWN_CONDITION_TYPE_SET = new Set<string>(KNOWN_CONDITION_TYPES);
const CHARTER_MOD_NS = 'charter-runtime';
const MAX_QUEST_RECONCILE_CASCADE = 8;

const INTERNAL_GLOBAL_PREFIXES = ['has_item:', 'item_count:', 'prop:', 'visited:'] as const;

/** Ref-count of live sessions per `gameId` so `dispose()` calls `unregisterQuestContent` only when unused. */
const activeQuestGameIdRefs = new Map<string, number>();

function compareUtf16(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isInternalGlobalKey(key: string): boolean {
  for (const prefix of INTERNAL_GLOBAL_PREFIXES) {
    if (key.startsWith(prefix)) return true;
  }
  return false;
}

function positiveInt(raw: unknown, fallback = 1): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}

interface ParsedBarterSwap {
  takeItemId: string;
  takeCount: number;
  giveItemId: string;
  giveCount: number;
}

function parseBarterSwapParams(params: Record<string, unknown>): ParsedBarterSwap {
  return {
    takeItemId: String(
      params.takeItemId ?? params.costItemId ?? params.fromItemId ?? params.take ?? '',
    ).trim(),
    takeCount: positiveInt(params.takeCount ?? params.costCount ?? params.costQty ?? params.count, 1),
    giveItemId: String(
      params.giveItemId ?? params.rewardItemId ?? params.toItemId ?? params.give ?? '',
    ).trim(),
    giveCount: positiveInt(params.giveCount ?? params.rewardCount ?? params.giveQty, 1),
  };
}

interface CharterRuntimeModuleState {
  spentChecks: string[];
  propStates: Record<string, string>;
  barterPurchases?: Record<string, number>;
}

export interface CharterRpgSessionOptions {
  seed?: number;
  startRoomId?: string;
  compiledPack?: CompiledCharterRpgPack;
}

export interface DialogueStepResult {
  dialogue: ActiveDialogueView | null;
  checkOutcome: SkillCheckOutcome | null;
  flagsChanged: string[];
  itemsGranted: string[];
  itemsConsumed?: string[];
  ended: boolean;
  rejectedReason?: string;
}

export interface HotspotInspectResult {
  blocked: boolean;
  blockedReason?: string;
  lockedTransitionReason?: string;
  title: string;
  body: string;
  flagsChanged: string[];
  itemsGranted: string[];
  itemsConsumed: string[];
  propStateChanged?: { from: string; to: string };
  checkOutcome: SkillCheckOutcome | null;
  openDialogueId?: string;
}

export interface RoomMoveResult {
  allowed: boolean;
  fromRoomId: string;
  toRoomId: string;
  reason?: string;
}

export interface GiveItemResult {
  ok: boolean;
  itemId: string;
  recipientId: string;
  reason?: string;
}

export interface MigratedRpgSnapshotResult {
  snapshot: CharterRpgSnapshotV1;
  poseSnapped: boolean;
  roomFallback: boolean;
  previousPackHash: string;
  migrated: {
    flagsKept: string[];
    flagsDropped: string[];
    itemsKept: string[];
    itemsDropped: string[];
    propsKept: string[];
    propsDropped: string[];
  };
}

function collectConditionAndEffectFlags(
  target: Set<string>,
  specs: ReadonlyArray<{ type: string; params?: Record<string, unknown> }> | undefined,
): void {
  if (!specs) return;
  for (const sp of specs) {
    const p = sp.params ?? {};
    for (const k of ['flag', 'key', 'id']) {
      const val = p[k];
      if (typeof val === 'string' && val.trim() && !isInternalGlobalKey(val.trim())) {
        const t = sp.type.trim().toLowerCase();
        if (
          t === 'has-flag' ||
          t === 'not-flag' ||
          t === 'missing-flag' ||
          t === 'flag-set' ||
          t === 'set-flag' ||
          t === 'clear-flag' ||
          t === 'unset-flag' ||
          t === 'global-set' ||
          t === 'global-equals' ||
          t === 'set-global'
        ) {
          target.add(val.trim());
        }
      }
    }
    if (sp.type.trim().toLowerCase() === 'reputation-adjust' && typeof p.factionId === 'string' && p.factionId.trim()) {
      target.add(`reputation_${p.factionId.trim()}`);
    }
  }
}

function collectKnownUserFlagKeys(
  project: WalkWorldProject,
  compiled: CompiledCharterRpgPack,
): Set<string> {
  const keys = new Set<string>();
  const add = (raw: string | undefined) => {
    const clean = raw?.trim();
    if (clean && !isInternalGlobalKey(clean)) keys.add(clean);
  };

  for (const k of Object.keys(compiled.startingGlobals)) add(k);
  for (const fl of project.rpg?.startingFlags ?? []) add(fl);
  for (const ex of project.exits) add(ex.requiresFlag);
  for (const room of project.rooms) {
    for (const ia of room.interactables) {
      add(ia.requiresFlag);
      add(ia.setsFlag);
      const pm = room.neural.bakedSplat?.hotspotAnchors?.[ia.id]?.propMachine;
      if (pm) {
        for (const tr of pm.transitions) {
          for (const fl of tr.requiresFlags ?? []) add(fl);
          for (const fl of tr.setsFlags ?? []) add(fl);
          for (const fl of tr.skillCheck?.failSetsFlags ?? []) add(fl);
        }
      }
    }
  }
  for (const item of project.rpg?.items ?? []) {
    add(item.usable?.setsFlag);
    add(item.usable?.addGlobal?.key);
  }
  for (const dlg of project.rpg?.dialogues ?? []) {
    for (const node of Object.values(dlg.nodes)) {
      if (Array.isArray(node.text)) {
        for (const blk of node.text) {
          if (blk.condition) collectConditionAndEffectFlags(keys, [blk.condition]);
        }
      }
      for (const ch of node.choices ?? []) {
        if (ch.condition) collectConditionAndEffectFlags(keys, [ch.condition]);
        collectConditionAndEffectFlags(keys, ch.effects);
        for (const fl of ch.skillCheck?.failSetsFlags ?? []) add(fl);
      }
    }
  }
  for (const q of project.rpg?.quests ?? []) {
    for (const st of q.stages ?? []) {
      for (const tr of st.triggers ?? []) {
        if (tr.condition) collectConditionAndEffectFlags(keys, [tr.condition]);
        if (tr.params) {
          collectConditionAndEffectFlags(keys, [{ type: 'flag-set', params: tr.params }]);
        }
        if (tr.effect) {
          collectConditionAndEffectFlags(keys, [tr.effect]);
        }
      }
    }
    for (const rw of q.rewards ?? []) {
      collectConditionAndEffectFlags(keys, [rw]);
    }
  }
  for (const qMeta of Object.values(compiled.questCatalog)) {
    for (const fl of qMeta.completionFlags) add(fl);
  }
  return keys;
}

function resolveRoomSpatialContext(
  project: WalkWorldProject,
  roomId: string,
): {
  walkGrid: DecodedWalkGrid | null;
  roomSpawnPose: CharterRpgSnapshotPose;
  solidOccupants: SnapshotSolidOccupant[];
} {
  const room = project.rooms.find((r) => r.id === roomId) ?? project.rooms[0];
  const splat = room?.neural.bakedSplat;
  let walkGrid: DecodedWalkGrid | null = null;
  if (splat?.walkGrid) {
    try {
      walkGrid = decodeWalkGrid(splat.walkGrid);
    } catch {
      walkGrid = null;
    }
  }
  const resolved = resolveDirectionalSplatPose(splat);
  const roomSpawnPose: CharterRpgSnapshotPose = {
    position: [...resolved.pose.position] as [number, number, number],
    yawDeg: resolved.pose.yawDeg,
    pitchDeg: 0,
  };
  const solidOccupants: SnapshotSolidOccupant[] = [];
  if (splat?.occupantAnchors) {
    for (const anchor of Object.values(splat.occupantAnchors)) {
      if (anchor.solid !== false) {
        solidOccupants.push({
          position: [anchor.position[0], anchor.position[1], anchor.position[2]],
          collisionRadiusMeters: anchor.collisionRadiusMeters ?? 0.3,
        });
      }
    }
  }
  return { walkGrid, roomSpawnPose, solidOccupants };
}

function getRuntimeNs(engine: Engine): CharterRuntimeModuleState {
  const raw = engine.store.state.modules[CHARTER_MOD_NS] as
    | Partial<CharterRuntimeModuleState>
    | undefined;
  if (raw && Array.isArray(raw.spentChecks) && raw.propStates && typeof raw.propStates === 'object') {
    return raw as CharterRuntimeModuleState;
  }
  const init: CharterRuntimeModuleState = { spentChecks: [], propStates: {} };
  engine.store.state.modules[CHARTER_MOD_NS] = init;
  return init;
}

function countList(items: readonly string[] | undefined): Map<string, number> {
  const out = new Map<string, number>();
  if (!items) return out;
  for (const raw of items) {
    const id = raw.trim();
    if (!id) continue;
    out.set(id, (out.get(id) ?? 0) + 1);
  }
  return out;
}

export class CharterRpgSession {
  readonly project: WalkWorldProject;
  readonly compiled: CompiledCharterRpgPack;
  private engine: Engine;
  private activeDialogueId: string | null = null;
  private activeNodeId: string | null = null;
  private activeSpeakerId: string | null = null;
  private lastSkillCheck: SkillCheckOutcome | null = null;
  private lastFlagsChanged: string[] = [];
  private lastItemsGranted: string[] = [];
  private stepDepth = 0;
  private disposed = false;
  private readonly hasQuests: boolean;

  private constructor(
    project: WalkWorldProject,
    compiled: CompiledCharterRpgPack,
    options: CharterRpgSessionOptions,
  ) {
    this.project = project;
    this.compiled = compiled;
    this.hasQuests = (compiled.contentPack.quests?.length ?? 0) > 0;
    const seed = Number.isInteger(options.seed) ? (options.seed as number) : compiled.seed;
    const startRoomId =
      options.startRoomId && project.rooms.some((r) => r.id === options.startRoomId)
        ? options.startRoomId
        : compiled.startingRoomId;

    this.engine = this.bootFreshEngine(startRoomId, seed, true);

    // Seed canonical state invariants silently before initial boot event
    this.syncInvariantGlobals();

    // Emit fresh-boot event ONCE on new games (never on loadSnapshot) so `activeFromStart` quests activate
    if (this.hasQuests) {
      this.runDeterministicStep(() => {
        this.engine.store.recordEvent({
          id: '',
          tick: this.engine.tick,
          type: 'charter.session.boot',
          actorId: this.playerId,
          payload: { startRoomId },
        });
      });
    }
  }

  private bootFreshEngine(startRoomId: string, seed: number, incrementRefs: boolean): Engine {
    const compiled = this.compiled;
    const moduleIds = [
      'traversal-core',
      'dialogue-core',
      'inventory-core',
      'environment-core',
      'district-core',
      ...(this.hasQuests ? ['quest-core'] : []),
    ];

    const engine = new Engine({
      manifest: {
        id: compiled.gameId,
        title: this.project.name,
        version: '1.0.0',
        engineVersion: '4.1.0',
        ruleset: compiled.rulesetId,
        modules: moduleIds,
        contentPacks: [compiled.worldId],
      },
      seed,
      modules: this.buildModules(),
    });

    if (engine.store.state.meta.gameId !== compiled.gameId) {
      throw new Error(
        `Deterministic gameId mismatch on boot: expected "${compiled.gameId}", got "${engine.store.state.meta.gameId}"`,
      );
    }

    if (incrementRefs && this.hasQuests) {
      activeQuestGameIdRefs.set(
        compiled.gameId,
        (activeQuestGameIdRefs.get(compiled.gameId) ?? 0) + 1,
      );
    }

    const intake = applyContentPack(engine, compiled.contentPack);
    if (!intake.ok && intake.errors.length > 0) {
      if (incrementRefs) this.dispose();
      throw new Error(`RPG ContentPack intake failed: ${intake.errors.join('; ')}`);
    }

    engine.store.state.playerId = compiled.playerId;
    engine.store.state.locationId = startRoomId;
    Object.assign(engine.store.state.globals, compiled.startingGlobals);
    const playerEnt = engine.store.state.entities[compiled.playerId];
    if (playerEnt && compiled.startingInventory.length > 0) {
      playerEnt.inventory = [...compiled.startingInventory];
    }

    const ns = getRuntimeNs(engine);
    for (const key of Object.keys(compiled.interactableBindings).sort(compareUtf16)) {
      const binding = compiled.interactableBindings[key]!;
      if (binding.propMachine) {
        ns.propStates[key] = binding.propMachine.initialState;
      }
    }

    return engine;
  }

  /**
   * Compiles `project` and boots a deterministic in-memory `@ai-rpg-engine` runtime.
   * Returns `null` when `project.rpg` is absent or disabled (`compileContentPack === null`).
   */
  static create(
    project: WalkWorldProject,
    options: CharterRpgSessionOptions = {},
  ): CharterRpgSession | null {
    const compiled = options.compiledPack ?? compileContentPack(project);
    if (!compiled) return null;
    return new CharterRpgSession(project, compiled, options);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.closeDialogue();
    if (this.hasQuests) {
      const prev = activeQuestGameIdRefs.get(this.compiled.gameId) ?? 0;
      if (prev <= 1) {
        activeQuestGameIdRefs.delete(this.compiled.gameId);
        unregisterQuestContent(this.compiled.gameId);
      } else {
        activeQuestGameIdRefs.set(this.compiled.gameId, prev - 1);
      }
    }
  }

  private buildConsumableItemEffects(): ItemEffect[] {
    const effects: ItemEffect[] = [];
    for (const itemId of Object.keys(this.compiled.itemCatalog).sort(compareUtf16)) {
      const meta = this.compiled.itemCatalog[itemId]!;
      const usable = meta.usable;
      // Only register consumables (`consumeOnUse !== false`) on `inventory-core`'s destructive `use` verb.
      if (!usable || usable.consumeOnUse === false) continue;
      effects.push({
        itemId,
        use: (action, world) => {
          const actor = world.entities[action.actorId];
          if (!actor) return [];
          if (usable.setsFlag) {
            world.globals[usable.setsFlag] = true;
          }
          if (usable.addGlobal) {
            const cur = Number(world.globals[usable.addGlobal.key] ?? 0);
            const base = Number.isFinite(cur) ? cur : 0;
            const rawNext = base + usable.addGlobal.delta;
            world.globals[usable.addGlobal.key] =
              usable.addGlobal.max !== undefined ? Math.min(usable.addGlobal.max, rawNext) : rawNext;
          }
          if (usable.resourceDeltas) {
            for (const rk of Object.keys(usable.resourceDeltas).sort(compareUtf16)) {
              const delta = usable.resourceDeltas[rk]!;
              const cur = typeof actor.resources[rk] === 'number' ? actor.resources[rk]! : 0;
              const maxKey = `max${rk.charAt(0).toUpperCase()}${rk.slice(1)}`;
              const cap = typeof actor.resources[maxKey] === 'number' ? actor.resources[maxKey]! : undefined;
              actor.resources[rk] = Math.max(
                0,
                cap !== undefined ? Math.min(cap, cur + delta) : cur + delta,
              );
            }
          }
          return [
            makeEvent(action, 'charter.item.used', {
              itemId,
              consumed: true,
              useText: usable.useText,
            }),
          ];
        },
      });
    }
    return effects;
  }

  private buildModules(): EngineModule[] {
    const mods: EngineModule[] = [
      traversalCore,
      createDialogueCore(this.compiled.contentPack.dialogues ?? []),
      createInventoryCore(this.buildConsumableItemEffects()),
      createEnvironmentCore(),
      createDistrictCore({ districts: [] }),
    ];
    if (this.hasQuests) {
      mods.push(
        createQuestCore({
          gameId: this.compiled.gameId,
          quests: (this.compiled.contentPack.quests ?? []) as Parameters<
            typeof createQuestCore
          >[0]['quests'],
        }),
      );
    }
    return mods;
  }

  /**
   * Synchronizes canonical state invariants (`has_item:*`, `item_count:*`, `prop:*`, `visited:*`)
   * into `world.globals` in strictly sorted UTF-16 key order.
   */
  private syncInvariantGlobals(): void {
    const world = this.engine.store.state;
    const player = world.entities[this.playerId];
    const counts = countList(player?.inventory);

    const trackedItems = new Set<string>();
    for (const id of counts.keys()) trackedItems.add(id);
    for (const key of Object.keys(world.globals)) {
      if (key.startsWith('has_item:')) trackedItems.add(key.slice('has_item:'.length));
      else if (key.startsWith('item_count:')) trackedItems.add(key.slice('item_count:'.length));
    }
    for (const itemId of [...trackedItems].sort(compareUtf16)) {
      const c = counts.get(itemId) ?? 0;
      world.globals[`has_item:${itemId}`] = c > 0;
      world.globals[`item_count:${itemId}`] = c;
    }

    const ns = getRuntimeNs(this.engine);
    for (const propKey of Object.keys(ns.propStates).sort(compareUtf16)) {
      world.globals[`prop:${propKey}`] = ns.propStates[propKey]!;
    }

    if (world.locationId) {
      world.globals[`visited:${world.locationId}`] = true;
    }
  }

  private snapshotQuestProgress(): Map<string, string> {
    const out = new Map<string, string>();
    const quests = this.engine.store.state.quests;
    for (const qId of Object.keys(quests).sort(compareUtf16)) {
      const st = quests[qId]!;
      out.set(qId, `${st.status}:${st.currentStage}`);
    }
    return out;
  }

  /**
   * Single deterministic mutation chokepoint: runs `fn()`, mirrors sorted invariants into
   * `world.globals`, emits disjoint `charter.*` events in UTF-16 key order, applies quest
   * completion flags, and drives bounded `charter.quest.reconcile` (`MAX_CASCADE = 8`)
   * whenever a quest activates or advances stage.
   */
  private runDeterministicStep<T>(fn: () => T): T {
    if (this.stepDepth > 0) {
      return fn();
    }

    const world = this.engine.store.state;
    const prevGlobals: Record<string, string | number | boolean> = { ...world.globals };
    let prevQuestSnap = this.snapshotQuestProgress();
    const prevCompleted = new Set<string>();
    for (const [qId, inst] of Object.entries(world.quests)) {
      if (inst.status === 'completed') prevCompleted.add(qId);
    }

    this.stepDepth += 1;
    try {
      const result = fn();

      this.syncInvariantGlobals();

      // Emit disjoint `charter.*` transition events in strictly sorted UTF-16 key order
      const allKeys = Object.keys(world.globals).sort(compareUtf16);
      for (const key of allKeys) {
        const nextVal = world.globals[key];
        const prevVal = prevGlobals[key];
        if (nextVal === prevVal) continue;
        if (key.startsWith('has_item:') || key.startsWith('item_count:')) {
          // `inventory-core`'s `giveItem` already emits `item.acquired` once; never double-count.
          continue;
        }
        if (key.startsWith('visited:')) {
          // `moveToRoom` emits `charter.zone.entered` directly on real traversals (never on snapshot hydration).
          continue;
        }
        if (key.startsWith('prop:')) {
          const propKey = key.slice('prop:'.length);
          const colon = propKey.indexOf(':');
          const roomId = colon >= 0 ? propKey.slice(0, colon) : '';
          const hotspotId = colon >= 0 ? propKey.slice(colon + 1) : propKey;
          this.engine.store.recordEvent({
            id: '',
            tick: this.engine.tick,
            type: 'charter.prop.changed',
            actorId: this.playerId,
            payload: {
              propKey,
              roomId,
              hotspotId,
              fromState: prevVal !== undefined ? String(prevVal) : '',
              toState: String(nextVal),
            },
          });
          continue;
        }
        if (!key.startsWith('reputation_') && Boolean(nextVal)) {
          this.engine.store.recordEvent({
            id: '',
            tick: this.engine.tick,
            type: 'charter.flag.set',
            actorId: this.playerId,
            payload: { flag: key, key, value: nextVal },
          });
        }
      }

      // Bounded out-of-order quest catch-up & completion-flag application (`MAX_CASCADE = 8`)
      if (this.hasQuests) {
        for (let pass = 0; pass < MAX_QUEST_RECONCILE_CASCADE; pass++) {
          // Re-sync inventory mirrors in case a quest completion granted a reward item
          this.syncInvariantGlobals();

          // Apply any author-declared completion flags on newly completed quests
          let completionFlagAdded = false;
          for (const qId of Object.keys(world.quests).sort(compareUtf16)) {
            const inst = world.quests[qId]!;
            if (inst.status === 'completed' && !prevCompleted.has(qId)) {
              prevCompleted.add(qId);
              const flags = this.compiled.questCatalog[qId]?.completionFlags ?? [];
              for (const fl of flags) {
                if (world.globals[fl] !== true) {
                  world.globals[fl] = true;
                  completionFlagAdded = true;
                  this.engine.store.recordEvent({
                    id: '',
                    tick: this.engine.tick,
                    type: 'charter.flag.set',
                    actorId: this.playerId,
                    payload: { flag: fl, key: fl, value: true },
                  });
                }
              }
            }
          }

          const curQuestSnap = this.snapshotQuestProgress();
          let activeQuestChanged = completionFlagAdded;
          for (const [qId, sig] of curQuestSnap) {
            if (prevQuestSnap.get(qId) !== sig && sig.startsWith('active:')) {
              activeQuestChanged = true;
              break;
            }
          }
          if (!activeQuestChanged) break;

          prevQuestSnap = curQuestSnap;
          this.engine.store.recordEvent({
            id: '',
            tick: this.engine.tick,
            type: 'charter.quest.reconcile',
            actorId: this.playerId,
            payload: { pass },
          });
        }
        this.syncInvariantGlobals();
      }

      return result;
    } finally {
      this.stepDepth -= 1;
    }
  }

  getEngine(): Engine {
    return this.engine;
  }

  get tick(): number {
    return this.engine.tick;
  }

  get seed(): number {
    return this.engine.store.state.meta.seed;
  }

  get playerId(): string {
    return this.engine.store.state.playerId || this.compiled.playerId;
  }

  get locationId(): string {
    return this.engine.store.state.locationId || this.compiled.startingRoomId;
  }

  getStateHash(): string {
    return stateHash(this.engine.store.state);
  }

  getLastSkillCheck(): SkillCheckOutcome | null {
    return this.lastSkillCheck ? { ...this.lastSkillCheck } : null;
  }

  // --- Unified Single Flag Store (`engine.store.state.globals`) ---

  hasFlag(flagId: string): boolean {
    const key = flagId.trim();
    if (!key) return false;
    return Boolean(this.engine.store.state.globals[key]);
  }

  setFlag(flagId: string, value: string | number | boolean = true): boolean {
    const key = flagId.trim();
    if (!key) return false;
    return this.runDeterministicStep(() => {
      const prev = this.engine.store.state.globals[key];
      this.engine.store.state.globals[key] = value;
      return prev !== value;
    });
  }

  getActiveFlags(): Set<string> {
    const out = new Set<string>();
    for (const [key, val] of Object.entries(this.engine.store.state.globals)) {
      if (val && !isInternalGlobalKey(key)) out.add(key);
    }
    return out;
  }

  getGlobals(): Record<string, string | number | boolean> {
    return { ...this.engine.store.state.globals };
  }

  getInventory(): string[] {
    const player = this.engine.store.state.entities[this.playerId];
    return Array.isArray(player?.inventory) ? [...player.inventory] : [];
  }

  getItemCount(itemId: string): number {
    const clean = itemId.trim();
    if (!clean) return 0;
    const player = this.engine.store.state.entities[this.playerId];
    if (!Array.isArray(player?.inventory)) return 0;
    let c = 0;
    for (const id of player.inventory) {
      if (id === clean) c += 1;
    }
    return c;
  }

  hasItem(itemId: string, minCount = 1): boolean {
    return this.getItemCount(itemId) >= Math.max(1, Math.floor(minCount));
  }

  grantItem(itemId: string): boolean {
    const clean = itemId.trim();
    if (!clean) return false;
    const player = this.engine.store.state.entities[this.playerId];
    if (!player) return false;
    return this.runDeterministicStep(() => {
      const evt = giveItem(player, clean, this.engine.tick);
      this.engine.store.recordEvent(evt);
      return true;
    });
  }

  consumeItem(itemId: string): boolean {
    const clean = itemId.trim();
    if (!clean) return false;
    const player = this.engine.store.state.entities[this.playerId];
    const inv = player?.inventory;
    if (!player || !Array.isArray(inv)) return false;
    const idx = inv.indexOf(clean);
    if (idx < 0) return false;
    return this.runDeterministicStep(() => {
      inv.splice(idx, 1);
      this.engine.store.recordEvent({
        id: '',
        tick: this.engine.tick,
        type: 'item.lost',
        actorId: this.playerId,
        payload: { itemId: clean, entityId: this.playerId, reason: 'consumed' },
      });
      return true;
    });
  }

  /** Atomic `inventory-core` `give` transfer from player to a co-located occupant. */
  giveItemToOccupant(occupantId: string, itemId: string): GiveItemResult {
    const cleanItem = itemId.trim();
    const room = this.project.rooms.find((r) => r.id === this.locationId);
    const occ = room?.occupants.find((o) => o.id === occupantId || o.engineEntityId === occupantId);
    const recipientId = occ?.engineEntityId ?? occ?.id ?? occupantId.trim();
    if (!cleanItem || !recipientId) {
      return { ok: false, itemId: cleanItem, recipientId, reason: 'Missing item or recipient.' };
    }
    return this.runDeterministicStep(() => {
      const events = this.engine.submitAction('give', {
        targetIds: [recipientId],
        toolId: cleanItem,
      });
      const rejected = events.find((e) => e.type === 'action.rejected');
      if (rejected) {
        const p = rejected.payload as { reason?: string } | undefined;
        return {
          ok: false,
          itemId: cleanItem,
          recipientId,
          reason: p?.reason || 'Cannot give item.',
        };
      }
      return { ok: true, itemId: cleanItem, recipientId };
    });
  }

  /**
   * Uses an inventory item declaratively via `inventory-core` (for `consumeOnUse !== false`)
   * or reusable item execution (`consumeOnUse === false`), validating `requiresRoomId` first.
   */
  useInventoryItem(itemId: string): ItemUseResult {
    const clean = itemId.trim();
    const meta = this.compiled.itemCatalog[clean];
    const displayName = meta?.name ?? clean;
    if (!clean || !this.hasItem(clean)) {
      return {
        ok: false,
        itemId: clean,
        consumed: false,
        message: `You do not have ${displayName}.`,
        flagsChanged: [],
        reason: `You do not have ${displayName}.`,
      };
    }
    const usable = meta?.usable;
    if (!usable) {
      return {
        ok: false,
        itemId: clean,
        consumed: false,
        message: `${displayName} has no direct use.`,
        flagsChanged: [],
        reason: `${displayName} has no direct use.`,
      };
    }
    if (usable.requiresRoomId && this.locationId !== usable.requiresRoomId) {
      const targetRoom = this.project.rooms.find((r) => r.id === usable.requiresRoomId);
      const roomLabel = targetRoom?.name ?? usable.requiresRoomId;
      const reason = `Can only be used in ${roomLabel}.`;
      return {
        ok: false,
        itemId: clean,
        consumed: false,
        message: reason,
        flagsChanged: [],
        reason,
      };
    }

    return this.runDeterministicStep(() => {
      const flagsChanged: string[] = [];
      const hadFlagBefore = usable.setsFlag ? this.hasFlag(usable.setsFlag) : false;

      if (usable.consumeOnUse !== false) {
        const events = this.engine.submitAction('use', { toolId: clean });
        const rejected = events.find((e) => e.type === 'action.rejected');
        if (rejected) {
          const p = rejected.payload as { reason?: string } | undefined;
          const reason = p?.reason || `${displayName} could not be used.`;
          return {
            ok: false,
            itemId: clean,
            consumed: false,
            message: reason,
            flagsChanged: [],
            reason,
          };
        }
        if (usable.setsFlag && !hadFlagBefore && this.hasFlag(usable.setsFlag)) {
          flagsChanged.push(usable.setsFlag);
        }
        return {
          ok: true,
          itemId: clean,
          consumed: true,
          message: usable.useText,
          flagsChanged,
        };
      }

      // Reusable (`consumeOnUse: false`): apply declarative effects & emit non-consuming `item.used`
      const world = this.engine.store.state;
      const player = world.entities[this.playerId];
      if (usable.setsFlag) {
        world.globals[usable.setsFlag] = true;
        if (!hadFlagBefore) flagsChanged.push(usable.setsFlag);
      }
      if (usable.addGlobal) {
        const cur = Number(world.globals[usable.addGlobal.key] ?? 0);
        const base = Number.isFinite(cur) ? cur : 0;
        const rawNext = base + usable.addGlobal.delta;
        world.globals[usable.addGlobal.key] =
          usable.addGlobal.max !== undefined ? Math.min(usable.addGlobal.max, rawNext) : rawNext;
      }
      if (player && usable.resourceDeltas) {
        for (const rk of Object.keys(usable.resourceDeltas).sort(compareUtf16)) {
          const delta = usable.resourceDeltas[rk]!;
          const cur = typeof player.resources[rk] === 'number' ? player.resources[rk]! : 0;
          const maxKey = `max${rk.charAt(0).toUpperCase()}${rk.slice(1)}`;
          const cap = typeof player.resources[maxKey] === 'number' ? player.resources[maxKey]! : undefined;
          player.resources[rk] = Math.max(
            0,
            cap !== undefined ? Math.min(cap, cur + delta) : cur + delta,
          );
        }
      }
      this.engine.store.recordEvent({
        id: '',
        tick: this.engine.tick,
        type: 'item.used',
        actorId: this.playerId,
        payload: { entityId: this.playerId, itemId: clean, consumed: false },
      });
      this.engine.store.advanceTick();
      return {
        ok: true,
        itemId: clean,
        consumed: false,
        message: usable.useText,
        flagsChanged,
      };
    });
  }

  getInventoryView(): InventoryItemView[] {
    const raw = this.getInventory();
    const counts = new Map<string, number>();
    const order: string[] = [];
    for (const id of raw) {
      if (!counts.has(id)) order.push(id);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }

    return order.map((id) => {
      const meta = this.compiled.itemCatalog[id];
      const usable = meta?.usable;
      let usableView: InventoryItemView['usable'];
      if (usable) {
        const canUseHere = !usable.requiresRoomId || this.locationId === usable.requiresRoomId;
        const reqRoomName = usable.requiresRoomId
          ? this.project.rooms.find((r) => r.id === usable.requiresRoomId)?.name ??
            usable.requiresRoomId
          : undefined;
        usableView = {
          consumeOnUse: usable.consumeOnUse !== false,
          useText: usable.useText,
          ...(usable.requiresRoomId ? { requiresRoomId: usable.requiresRoomId } : {}),
          canUseHere,
          ...(!canUseHere && reqRoomName ? { blockedReason: `Use in ${reqRoomName}` } : {}),
        };
      }
      return {
        id,
        name: meta?.name ?? id,
        count: counts.get(id) ?? 1,
        ...(meta?.description ? { description: meta.description } : {}),
        ...(meta?.slot ? { slot: meta.slot } : {}),
        ...(meta?.rarity ? { rarity: meta.rarity } : {}),
        ...(meta?.unique ? { unique: true } : {}),
        ...(usableView ? { usable: usableView } : {}),
      };
    });
  }

  getQuestJournalView(): QuestJournalEntryView[] {
    const world = this.engine.store.state;
    const defs = getQuestDefinitions(world);
    const defById = new Map<string, CompiledQuestDefinition>();
    for (const d of defs) defById.set(d.id, d as unknown as CompiledQuestDefinition);
    for (const d of this.compiled.contentPack.quests ?? []) {
      if (!defById.has(d.id)) defById.set(d.id, d);
    }

    const orderedIds: string[] = [];
    for (const d of this.compiled.contentPack.quests ?? []) {
      if (world.quests[d.id]) orderedIds.push(d.id);
    }
    for (const qId of Object.keys(world.quests).sort(compareUtf16)) {
      if (!orderedIds.includes(qId)) orderedIds.push(qId);
    }

    const entries: QuestJournalEntryView[] = [];
    for (const qId of orderedIds) {
      const inst = world.quests[qId]!;
      const def = defById.get(qId);
      const meta = this.compiled.questCatalog[qId];
      const stages: QuestJournalStageView[] = (def?.stages ?? []).map((st) => {
        const req = questProgressRequired(st as unknown as Parameters<typeof questProgressRequired>[0]);
        const rawStatus = inst.stageStatuses?.[st.id];
        const status: QuestJournalStageView['status'] =
          rawStatus === 'active' ||
          rawStatus === 'completed' ||
          rawStatus === 'failed' ||
          rawStatus === 'locked'
            ? rawStatus
            : st.id === inst.currentStage
              ? 'active'
              : 'locked';
        return {
          id: st.id,
          name: st.name,
          ...(st.description ? { description: st.description } : {}),
          objectives: [...(st.objectives ?? [])],
          status,
          ...(req !== undefined
            ? { progressCount: questProgressCount(inst, st.id), progressRequired: req }
            : {}),
        };
      });
      const status: QuestJournalEntryView['status'] =
        inst.status === 'completed' || inst.status === 'failed' ? inst.status : 'active';
      entries.push({
        questId: qId,
        name: meta?.name ?? def?.name ?? qId,
        ...(meta?.description ? { description: meta.description } : {}),
        status,
        currentStageId: inst.currentStage,
        stages,
      });
    }
    return entries;
  }

  getPropStates(): Record<string, string> {
    return { ...getRuntimeNs(this.engine).propStates };
  }

  getPresentEntities(zoneId: string = this.locationId): RpgEntitySummary[] {
    const out: RpgEntitySummary[] = [];
    for (const [id, e] of Object.entries(this.engine.store.state.entities)) {
      if (id === this.playerId) continue;
      if (e.zoneId !== zoneId) continue;
      const hp = typeof e.resources?.hp === 'number' ? e.resources.hp : undefined;
      if (hp !== undefined && hp <= 0) continue;
      const maxHp = typeof e.resources?.maxHp === 'number' ? e.resources.maxHp : undefined;
      out.push({
        id,
        name: e.name || id,
        type: e.type || 'npc',
        zoneId,
        hp,
        maxHp,
        tags: Array.isArray(e.tags) ? [...e.tags] : [],
      });
    }
    return out.sort((a, b) => a.id.localeCompare(b.id));
  }

  getPlayerVitals(): { hp?: number; maxHp?: number; stamina?: number; maxStamina?: number } {
    const p = this.engine.store.state.entities[this.playerId];
    if (!p?.resources) return {};
    return {
      hp: typeof p.resources.hp === 'number' ? p.resources.hp : undefined,
      maxHp: typeof p.resources.maxHp === 'number' ? p.resources.maxHp : undefined,
      stamina: typeof p.resources.stamina === 'number' ? p.resources.stamina : undefined,
      maxStamina: typeof p.resources.maxStamina === 'number' ? p.resources.maxStamina : undefined,
    };
  }

  // --- Condition & Effect Evaluators ---

  evaluateCondition(raw: CompiledConditionSpec): boolean {
    const cond = normalizeConditionForEngine(raw);
    const world = this.engine.store.state;
    const t = cond.type.trim().toLowerCase();

    if (t === 'has-item') {
      const id = String(cond.params.id ?? cond.params.itemId ?? cond.params.item ?? '').trim();
      const minCount = positiveInt(cond.params.minCount ?? cond.params.count ?? cond.params.quantity, 1);
      return Boolean(id) && this.hasItem(id, minCount);
    }
    if (t === 'global-equals') {
      const key = String(cond.params.key ?? cond.params.id ?? '');
      return world.globals[key] === cond.params.value;
    }
    if (t === 'global-set') {
      const key = String(cond.params.key ?? cond.params.id ?? '');
      return Boolean(world.globals[key]);
    }
    if (t === 'not-flag' || t === 'missing-flag') {
      const key = String(cond.params.id ?? cond.params.key ?? cond.params.flag ?? '');
      return !world.globals[key];
    }
    if (KNOWN_CONDITION_TYPE_SET.has(cond.type)) {
      return evaluateModuleCondition(
        cond as unknown as Parameters<typeof evaluateModuleCondition>[0],
        world,
        this.playerId,
      ).ok;
    }
    return true;
  }

  private validateChoiceBarterAndStock(
    effects: readonly CompiledEffectDefinition[] | undefined,
    choiceKey: string,
  ): { ok: true; hasBarter: boolean; maxPurchases?: number } | { ok: false; reason: string } {
    const ns = getRuntimeNs(this.engine);
    const maxPurchases = this.compiled.dialogueChoiceMaxPurchases[choiceKey];
    const used = ns.barterPurchases?.[choiceKey] ?? 0;
    if (maxPurchases !== undefined && used >= maxPurchases) {
      return { ok: false, reason: 'Out of stock.' };
    }

    if (!effects || effects.length === 0) {
      return { ok: true, hasBarter: false, maxPurchases };
    }

    const totalRequired = new Map<string, number>();
    let hasBarter = false;

    for (const raw of effects) {
      const ef = normalizeEffectForEngine(raw);
      const t = ef.type.trim().toLowerCase();
      if (t === 'barter-swap') {
        hasBarter = true;
        const swap = parseBarterSwapParams(ef.params);
        if (!swap.takeItemId || !swap.giveItemId) {
          return { ok: false, reason: 'Invalid barter offer.' };
        }
        totalRequired.set(
          swap.takeItemId,
          (totalRequired.get(swap.takeItemId) ?? 0) + swap.takeCount,
        );
        if (this.compiled.itemCatalog[swap.giveItemId]?.unique && this.hasItem(swap.giveItemId)) {
          const itemLabel = this.compiled.itemCatalog[swap.giveItemId]?.name ?? swap.giveItemId;
          return { ok: false, reason: `You already carry unique item ${itemLabel}.` };
        }
      }
    }

    for (const [itemId, needed] of totalRequired) {
      const have = this.getItemCount(itemId);
      if (have < needed) {
        const label = this.compiled.itemCatalog[itemId]?.name ?? itemId;
        return {
          ok: false,
          reason: `Requires ${needed}x ${label} (have ${have}).`,
        };
      }
    }

    return { ok: true, hasBarter, maxPurchases };
  }

  private applyExtraEffects(
    effects: readonly CompiledEffectDefinition[] | undefined,
    skipCoreHandled: boolean,
  ): { flagsChanged: string[]; itemsGranted: string[]; itemsConsumed: string[] } {
    const flagsChanged: string[] = [];
    const itemsGranted: string[] = [];
    const itemsConsumed: string[] = [];
    if (!effects || effects.length === 0) return { flagsChanged, itemsGranted, itemsConsumed };

    for (const raw of effects) {
      const ef = normalizeEffectForEngine(raw);
      const t = ef.type.trim().toLowerCase();
      if (t === 'set-global') {
        const key = String(ef.params.key ?? '').trim();
        const val = ef.params.value !== undefined ? ef.params.value : true;
        if (key) {
          if (!skipCoreHandled) {
            this.engine.store.state.globals[key] = val;
          }
          if (Boolean(val) && !flagsChanged.includes(key)) {
            flagsChanged.push(key);
          }
        }
        continue;
      }
      if (t === 'clear-flag' || t === 'unset-flag') {
        const key = String(ef.params.key ?? ef.params.id ?? ef.params.flag ?? '').trim();
        if (key) {
          this.engine.store.state.globals[key] = false;
        }
        continue;
      }
      if (t === 'barter-swap') {
        const swap = parseBarterSwapParams(ef.params);
        for (let i = 0; i < swap.takeCount; i++) {
          if (this.consumeItem(swap.takeItemId)) itemsConsumed.push(swap.takeItemId);
        }
        for (let i = 0; i < swap.giveCount; i++) {
          if (this.grantItem(swap.giveItemId)) itemsGranted.push(swap.giveItemId);
        }
        continue;
      }
      if (t === 'give-item' || t === 'grant-item' || t === 'add-item') {
        const itemId = String(ef.params.itemId ?? ef.params.id ?? ef.params.item ?? '').trim();
        const count = positiveInt(ef.params.count ?? ef.params.quantity ?? ef.params.amount, 1);
        if (itemId) {
          for (let i = 0; i < count; i++) {
            if (this.grantItem(itemId)) itemsGranted.push(itemId);
          }
        }
        continue;
      }
      if (t === 'remove-item' || t === 'consume-item') {
        const itemId = String(ef.params.itemId ?? ef.params.id ?? ef.params.item ?? '').trim();
        const count = positiveInt(ef.params.count ?? ef.params.quantity ?? ef.params.amount, 1);
        if (itemId) {
          for (let i = 0; i < count; i++) {
            if (this.consumeItem(itemId)) itemsConsumed.push(itemId);
          }
        }
        continue;
      }
      if (t === 'reputation-adjust' && !skipCoreHandled) {
        const factionId = String(ef.params.factionId ?? '').trim();
        const delta = Number(ef.params.delta ?? 0);
        if (factionId && Number.isFinite(delta)) {
          const gKey = `reputation_${factionId}`;
          const prev = Number(this.engine.store.state.globals[gKey] ?? 0);
          this.engine.store.state.globals[gKey] = (Number.isFinite(prev) ? prev : 0) + delta;
        }
        continue;
      }
      if (t === 'resource-modify' || t === 'stat-modify') {
        const player = this.engine.store.state.entities[this.playerId];
        const key = String(ef.params.resource ?? ef.params.stat ?? ef.params.id ?? '').trim();
        const delta = Number(ef.params.delta ?? 0);
        if (player && key && Number.isFinite(delta)) {
          const map = t === 'resource-modify' ? player.resources : player.stats;
          const prev = typeof map[key] === 'number' ? map[key] : 0;
          map[key] = prev + delta;
        }
      }
    }

    return { flagsChanged, itemsGranted, itemsConsumed };
  }

  // --- Deterministic `@mcptoolshop/roll` Skill Checks Bound to `engine.store.rng` ---

  performSkillCheck(expression: string, dc: number): SkillCheckOutcome {
    const rolled = roll(expression, (min, max) => this.engine.store.rng.int(min, max));
    const passed = rolled.total >= dc;
    const outcome: SkillCheckOutcome = {
      expression,
      dc,
      total: rolled.total,
      passed,
      summary: `Check ${expression} vs DC ${dc} -> ${rolled.total} (${passed ? 'Pass' : 'Fail'})`,
    };
    this.lastSkillCheck = outcome;
    return outcome;
  }

  // --- Multi-Node Dialogue Engine ---

  private findDialogue(dialogueId: string): CompiledDialogueDefinition | null {
    return this.compiled.contentPack.dialogues?.find((d) => d.id === dialogueId) ?? null;
  }

  private resolveSpeakerDisplayName(speakerId: string, node: CompiledDialogueNode): string {
    const raw = node.speaker?.trim();
    if (raw) {
      const entityMatch = this.engine.store.state.entities[raw];
      if (entityMatch?.name) return entityMatch.name;
      return raw;
    }
    const entity = this.engine.store.state.entities[speakerId];
    return entity?.name || speakerId || 'Narrator';
  }

  private resolveNodeLines(node: CompiledDialogueNode): string[] {
    if (typeof node.text === 'string') {
      const cleaned = stripVoiceMarkupForCaption(node.text);
      return cleaned ? [cleaned] : [];
    }
    const visible: string[] = [];
    for (const block of node.text) {
      if (!block.condition || this.evaluateCondition(block.condition)) {
        const cleaned = stripVoiceMarkupForCaption(block.text);
        if (cleaned) visible.push(cleaned);
      }
    }
    return visible;
  }

  private resolveVisibleChoices(
    dialogueId: string,
    node: CompiledDialogueNode,
  ): DialogueChoiceView[] {
    if (!node.choices || node.choices.length === 0) return [];
    const ns = getRuntimeNs(this.engine);
    const spent = new Set(ns.spentChecks);
    const visible: DialogueChoiceView[] = [];
    for (const ch of node.choices) {
      if (ch.condition && !this.evaluateCondition(ch.condition)) continue;
      const checkKey = `${dialogueId}:${node.id}:${ch.id}`;
      const spec = this.compiled.dialogueChoiceSkillChecks[checkKey];
      const maxP = this.compiled.dialogueChoiceMaxPurchases[checkKey];
      const used = ns.barterPurchases?.[checkKey] ?? 0;
      const remainingStock = maxP !== undefined ? Math.max(0, maxP - used) : undefined;
      visible.push({
        id: ch.id,
        index: visible.length,
        text: ch.text,
        ...(spec
          ? {
              skillCheck: {
                expression: spec.expression,
                dc: spec.dc,
                retryable: spec.retryable,
                alreadyFailed: !spec.retryable && spent.has(checkKey),
              },
            }
          : {}),
        ...(remainingStock !== undefined
          ? { remainingStock, soldOut: remainingStock <= 0 }
          : {}),
      });
    }
    return visible;
  }

  getActiveDialogue(): ActiveDialogueView | null {
    if (!this.activeDialogueId || !this.activeNodeId) return null;
    const dlg = this.findDialogue(this.activeDialogueId);
    const node = dlg?.nodes[this.activeNodeId];
    if (!dlg || !node) return null;

    const lines = this.resolveNodeLines(node);
    const choices = this.resolveVisibleChoices(dlg.id, node);
    const hasValidNext = Boolean(node.nextNodeId && dlg.nodes[node.nextNodeId]);
    const canContinue = choices.length === 0 && hasValidNext;
    const isLeaf = choices.length === 0 && !hasValidNext;
    const voiceCueId = this.compiled.dialogueNodeVoiceCues[`${dlg.id}:${node.id}`];

    return {
      dialogueId: dlg.id,
      nodeId: node.id,
      speakerId: this.activeSpeakerId ?? dlg.speakers[0] ?? '',
      speakerName: this.resolveSpeakerDisplayName(this.activeSpeakerId ?? '', node),
      lines,
      choices,
      canContinue,
      isLeaf,
      ...(voiceCueId ? { voiceCueId } : {}),
      lastCheck: this.lastSkillCheck ? { ...this.lastSkillCheck } : null,
      flagsChanged: [...this.lastFlagsChanged],
      itemsGranted: [...this.lastItemsGranted],
    };
  }

  resolveOccupantDialogueId(roomId: string, occupantId: string): {
    dialogueId: string | null;
    entityId: string;
  } {
    const room = this.project.rooms.find((r) => r.id === roomId);
    const occ = room?.occupants.find((o) => o.id === occupantId || o.engineEntityId === occupantId);
    const entityId = occ?.engineEntityId ?? occ?.id ?? occupantId;
    const anchor = occ ? room?.neural.bakedSplat?.occupantAnchors?.[occ.id] : undefined;

    const preferredIds = [anchor?.dialogueId, occ?.dialogueId, `dlg-${entityId}`].filter(
      (v): v is string => Boolean(v && v.trim()),
    );
    for (const id of preferredIds) {
      if (this.findDialogue(id)) {
        return { dialogueId: id, entityId };
      }
    }
    const bySpeaker = this.compiled.contentPack.dialogues?.find((d) =>
      d.speakers.includes(entityId),
    );
    return { dialogueId: bySpeaker?.id ?? null, entityId };
  }

  startDialogueForOccupant(occupantId: string, roomId: string = this.locationId): ActiveDialogueView | null {
    const { dialogueId, entityId } = this.resolveOccupantDialogueId(roomId, occupantId);
    if (!dialogueId) return null;
    return this.startDialogueById(dialogueId, entityId);
  }

  startDialogueById(dialogueId: string, speakerEntityId?: string): ActiveDialogueView | null {
    const dlg = this.findDialogue(dialogueId);
    if (!dlg) return null;
    const entryNode = dlg.nodes[dlg.entryNodeId];
    if (!entryNode) return null;

    return this.runDeterministicStep(() => {
      const resolvedSpeaker = speakerEntityId ?? dlg.speakers[0] ?? '';
      this.lastSkillCheck = null;
      this.lastFlagsChanged = [];
      this.lastItemsGranted = [];

      let usedCore = false;
      if (resolvedSpeaker && this.engine.store.state.entities[resolvedSpeaker]) {
        const events = this.engine.submitAction('speak', {
          targetIds: [resolvedSpeaker],
          parameters: { dialogueId: dlg.id },
        });
        usedCore = events.some((e) => e.type === 'dialogue.started');
      } else {
        this.engine.store.advanceTick();
      }

      const extra = this.applyExtraEffects(entryNode.effects, usedCore);
      this.lastFlagsChanged = extra.flagsChanged;
      this.lastItemsGranted = extra.itemsGranted;

      this.activeDialogueId = dlg.id;
      this.activeNodeId = entryNode.id;
      this.activeSpeakerId = resolvedSpeaker;
      return this.getActiveDialogue();
    });
  }

  chooseDialogueOption(choiceIdOrIndex: string | number): DialogueStepResult {
    if (!this.activeDialogueId || !this.activeNodeId) {
      return {
        dialogue: null,
        checkOutcome: null,
        flagsChanged: [],
        itemsGranted: [],
        ended: true,
        rejectedReason: 'No active dialogue.',
      };
    }

    const dlg = this.findDialogue(this.activeDialogueId);
    const currentNode = dlg?.nodes[this.activeNodeId];
    if (!dlg || !currentNode) {
      this.closeDialogue();
      return {
        dialogue: null,
        checkOutcome: null,
        flagsChanged: [],
        itemsGranted: [],
        ended: true,
        rejectedReason: 'Active dialogue node no longer exists.',
      };
    }

    const visibleChoices = this.resolveVisibleChoices(dlg.id, currentNode);
    const selectedView =
      typeof choiceIdOrIndex === 'number'
        ? visibleChoices[choiceIdOrIndex]
        : visibleChoices.find((c) => c.id === choiceIdOrIndex);

    if (!selectedView) {
      return {
        dialogue: this.getActiveDialogue(),
        checkOutcome: null,
        flagsChanged: [],
        itemsGranted: [],
        ended: false,
        rejectedReason: 'Choice is unavailable.',
      };
    }

    const compiledChoice = currentNode.choices?.find((c) => c.id === selectedView.id);
    if (!compiledChoice) {
      return {
        dialogue: this.getActiveDialogue(),
        checkOutcome: null,
        flagsChanged: [],
        itemsGranted: [],
        ended: false,
        rejectedReason: 'Choice not found.',
      };
    }

    const checkKey = `${dlg.id}:${currentNode.id}:${compiledChoice.id}`;
    const skillSpec = this.compiled.dialogueChoiceSkillChecks[checkKey];
    const ns = getRuntimeNs(this.engine);

    // Pre-validate atomic barter costs, unique grants & merchant stock BEFORE mutating any state
    const barterCheck = this.validateChoiceBarterAndStock(compiledChoice.effects, checkKey);
    if (!barterCheck.ok) {
      return {
        dialogue: this.getActiveDialogue(),
        checkOutcome: null,
        flagsChanged: [],
        itemsGranted: [],
        ended: false,
        rejectedReason: barterCheck.reason,
      };
    }

    if (skillSpec && !skillSpec.retryable && ns.spentChecks.includes(checkKey)) {
      return {
        dialogue: this.getActiveDialogue(),
        checkOutcome: this.lastSkillCheck,
        flagsChanged: [],
        itemsGranted: [],
        ended: false,
        rejectedReason: 'This one-shot check has already been attempted.',
      };
    }

    return this.runDeterministicStep(() => {
      let checkOutcome: SkillCheckOutcome | null = null;

      if (skillSpec) {
        checkOutcome = this.performSkillCheck(skillSpec.expression, skillSpec.dc);
        if (!checkOutcome.passed) {
          if (!skillSpec.retryable && !ns.spentChecks.includes(checkKey)) {
            ns.spentChecks.push(checkKey);
          }
          const failFlags: string[] = [];
          for (const fl of skillSpec.failSetsFlags ?? []) {
            if (this.setFlag(fl, true)) {
              failFlags.push(fl);
            }
          }
          this.engine.store.advanceTick();

          let nextFlags = [...failFlags];
          let nextItems: string[] = [];
          if (skillSpec.failNextNodeId && dlg.nodes[skillSpec.failNextNodeId]) {
            this.activeNodeId = skillSpec.failNextNodeId;
            const failNode = dlg.nodes[skillSpec.failNextNodeId]!;
            const extra = this.applyExtraEffects(failNode.effects, false);
            nextFlags = [...nextFlags, ...extra.flagsChanged];
            nextItems = extra.itemsGranted;
            const dState = this.engine.store.state.modules['dialogue-core'] as
              | Record<string, unknown>
              | undefined;
            if (dState) {
              dState.activeDialogue = dlg.id;
              dState.activeNodeId = failNode.id;
              dState.speakerId = this.activeSpeakerId;
            }
          }
          this.lastFlagsChanged = nextFlags;
          this.lastItemsGranted = nextItems;
          return {
            dialogue: this.getActiveDialogue(),
            checkOutcome,
            flagsChanged: nextFlags,
            itemsGranted: nextItems,
            ended: false,
          };
        }
      }

      // Choice passed (or had no skillCheck): submit through dialogue-core when aligned
      const dState = this.engine.store.state.modules['dialogue-core'] as
        | { activeDialogue?: string | null; activeNodeId?: string | null }
        | undefined;
      let usedCore = false;
      if (dState?.activeDialogue === dlg.id && dState.activeNodeId === currentNode.id) {
        const events = this.engine.submitAction('choose', {
          parameters: { choiceId: compiledChoice.id },
        });
        usedCore = events.some((e) => e.type === 'dialogue.choice.selected');
      } else {
        this.engine.store.advanceTick();
      }

      if (barterCheck.maxPurchases !== undefined) {
        if (!ns.barterPurchases) ns.barterPurchases = {};
        ns.barterPurchases[checkKey] = (ns.barterPurchases[checkKey] ?? 0) + 1;
      }

      const choiceExtra = this.applyExtraEffects(compiledChoice.effects, usedCore);
      const nextNode = dlg.nodes[compiledChoice.nextNodeId];

      if (!nextNode) {
        this.activeDialogueId = null;
        this.activeNodeId = null;
        this.activeSpeakerId = null;
        this.lastFlagsChanged = choiceExtra.flagsChanged;
        this.lastItemsGranted = choiceExtra.itemsGranted;
        return {
          dialogue: null,
          checkOutcome,
          flagsChanged: choiceExtra.flagsChanged,
          itemsGranted: choiceExtra.itemsGranted,
          ...(choiceExtra.itemsConsumed.length > 0 ? { itemsConsumed: choiceExtra.itemsConsumed } : {}),
          ended: true,
        };
      }

      const nodeExtra = this.applyExtraEffects(nextNode.effects, usedCore);
      const flagsChanged = Array.from(
        new Set([...choiceExtra.flagsChanged, ...nodeExtra.flagsChanged]),
      );
      const itemsGranted = [...choiceExtra.itemsGranted, ...nodeExtra.itemsGranted];
      const itemsConsumed = [...choiceExtra.itemsConsumed, ...nodeExtra.itemsConsumed];

      this.activeNodeId = nextNode.id;
      this.lastFlagsChanged = flagsChanged;
      this.lastItemsGranted = itemsGranted;

      return {
        dialogue: this.getActiveDialogue(),
        checkOutcome,
        flagsChanged,
        itemsGranted,
        ...(itemsConsumed.length > 0 ? { itemsConsumed } : {}),
        ended: false,
      };
    });
  }

  continueDialogue(): DialogueStepResult {
    if (!this.activeDialogueId || !this.activeNodeId) {
      return {
        dialogue: null,
        checkOutcome: null,
        flagsChanged: [],
        itemsGranted: [],
        ended: true,
      };
    }
    const dlg = this.findDialogue(this.activeDialogueId);
    const currentNode = dlg?.nodes[this.activeNodeId];
    if (!dlg || !currentNode || !currentNode.nextNodeId || !dlg.nodes[currentNode.nextNodeId]) {
      this.closeDialogue();
      return {
        dialogue: null,
        checkOutcome: null,
        flagsChanged: [],
        itemsGranted: [],
        ended: true,
      };
    }

    return this.runDeterministicStep(() => {
      const nextNode = dlg.nodes[currentNode.nextNodeId!]!;
      this.engine.store.advanceTick();
      const extra = this.applyExtraEffects(nextNode.effects, false);
      this.activeNodeId = nextNode.id;
      this.lastSkillCheck = null;
      this.lastFlagsChanged = extra.flagsChanged;
      this.lastItemsGranted = extra.itemsGranted;

      const dState = this.engine.store.state.modules['dialogue-core'] as
        | Record<string, unknown>
        | undefined;
      if (dState) {
        dState.activeDialogue = dlg.id;
        dState.activeNodeId = nextNode.id;
        dState.speakerId = this.activeSpeakerId;
      }

      return {
        dialogue: this.getActiveDialogue(),
        checkOutcome: null,
        flagsChanged: extra.flagsChanged,
        itemsGranted: extra.itemsGranted,
        ended: false,
      };
    });
  }

  closeDialogue(): void {
    this.activeDialogueId = null;
    this.activeNodeId = null;
    this.activeSpeakerId = null;
    this.lastFlagsChanged = [];
    this.lastItemsGranted = [];
    const dState = this.engine.store.state.modules['dialogue-core'] as
      | Record<string, unknown>
      | undefined;
    if (dState) {
      dState.activeDialogue = null;
      dState.activeNodeId = null;
      dState.speakerId = null;
    }
  }

  // --- Hotspot Inspection, Multi-Transition `propMachine` & `rpgTrigger` ---

  private evaluatePropTransition(
    key: string,
    tr: PropStateTransition,
    ns: CharterRuntimeModuleState,
  ): HotspotTransitionOptionView {
    const missingReqs: string[] = [];
    for (const fl of tr.requiresFlags ?? []) {
      const clean = fl.trim();
      if (clean && !this.hasFlag(clean)) {
        missingReqs.push(clean);
      }
    }

    const reqMap = countList(tr.requiresItems);
    const consMap = countList(tr.consumesItems);
    const mergedItems = new Map<string, number>(reqMap);
    for (const [id, c] of consMap) {
      mergedItems.set(id, Math.max(mergedItems.get(id) ?? 0, c));
    }
    for (const [itemId, needed] of mergedItems) {
      if (!this.hasItem(itemId, needed)) {
        const label = this.compiled.itemCatalog[itemId]?.name ?? itemId;
        missingReqs.push(needed > 1 ? `${needed}x ${label}` : label);
      }
    }

    const propCheckKey = `prop:${key}:${tr.id}`;
    const alreadyFailed = Boolean(
      tr.skillCheck && !tr.skillCheck.retryable && ns.spentChecks.includes(propCheckKey),
    );

    let lockedReason: string | undefined;
    if (alreadyFailed) {
      lockedReason = 'Already attempted.';
    } else if (missingReqs.length > 0) {
      lockedReason = `Requires: ${missingReqs.join(', ')}`;
    }

    return {
      id: tr.id,
      label: tr.actionLabel?.trim() || tr.id,
      toState: tr.toState,
      available: !lockedReason,
      ...(lockedReason ? { lockedReason } : {}),
      requiresItems: [...(tr.requiresItems ?? [])],
      consumesItems: [...(tr.consumesItems ?? [])],
      requiresFlags: [...(tr.requiresFlags ?? [])],
      ...(tr.skillCheck
        ? {
            skillCheck: {
              expression: tr.skillCheck.expression,
              dc: tr.skillCheck.dc,
              retryable: tr.skillCheck.retryable,
              alreadyFailed,
            },
          }
        : {}),
    };
  }

  /**
   * Returns current prop state, visibility, ghost-chip suppression, and ALL outgoing transitions
   * (including locked transitions surfaced with `"Requires: ..."` instead of silent no-ops).
   */
  getHotspotActionView(roomId: string, ia: RoomInteractable): HotspotActionView {
    const key = `${roomId}:${ia.id}`;
    const binding = this.compiled.interactableBindings[key];
    const machine = binding?.propMachine;
    const ns = getRuntimeNs(this.engine);

    if (!machine) {
      return {
        roomId,
        interactableId: ia.id,
        title: ia.name,
        inspectText: ia.inspectText?.trim() || ia.visualPrompt,
        visible: true,
        suppressPin: false,
        transitions: [],
        requiresChoiceModal: false,
      };
    }

    const curStateId = ns.propStates[key] ?? machine.initialState;
    const curStateDef = machine.states.find((s) => s.id === curStateId);
    const visible = curStateDef ? curStateDef.visible !== false : true;
    const rawOutgoing = machine.transitions.filter((tr) => tr.fromState === curStateId);
    const transitions = rawOutgoing.map((tr) => this.evaluatePropTransition(key, tr, ns));
    const inspectText = curStateDef?.inspectText?.trim() || ia.inspectText?.trim() || ia.visualPrompt;
    const suppressPin = !visible && rawOutgoing.length === 0 && !curStateDef?.inspectText?.trim();

    let requiresChoiceModal = false;
    let autoTransitionId: string | undefined;

    if (rawOutgoing.length === 1) {
      const onlyRaw = rawOutgoing[0]!;
      const onlyView = transitions[0]!;
      if (
        onlyView.available &&
        !onlyRaw.skillCheck &&
        (onlyRaw.consumesItems?.length ?? 0) === 0
      ) {
        autoTransitionId = onlyRaw.id;
      } else {
        // Single locked transition OR costed/skill-checked transition opens modal so player sees why/odds
        requiresChoiceModal = true;
      }
    } else if (rawOutgoing.length >= 2) {
      requiresChoiceModal = true;
    }

    return {
      roomId,
      interactableId: ia.id,
      title: curStateDef?.label?.trim() || ia.name,
      currentStateId: curStateId,
      ...(curStateDef?.label ? { currentStateLabel: curStateDef.label } : {}),
      inspectText,
      visible,
      suppressPin,
      transitions,
      requiresChoiceModal,
      ...(autoTransitionId ? { autoTransitionId } : {}),
    };
  }

  private applyPropTransition(
    key: string,
    machine: PropStateMachine,
    tr: PropStateTransition,
    ns: CharterRuntimeModuleState,
    defaultBody: string,
    flagsChanged: string[],
    itemsGranted: string[],
    itemsConsumed: string[],
  ): {
    body: string;
    checkOutcome: SkillCheckOutcome | null;
    propStateChanged?: { from: string; to: string };
  } {
    const curStateId = ns.propStates[key] ?? machine.initialState;
    let body = defaultBody;
    let checkOutcome: SkillCheckOutcome | null = null;
    let propStateChanged: { from: string; to: string } | undefined;
    let passed = true;

    if (tr.skillCheck) {
      checkOutcome = this.performSkillCheck(tr.skillCheck.expression, tr.skillCheck.dc);
      passed = checkOutcome.passed;
      if (!passed) {
        if (!tr.skillCheck.retryable) {
          const propCheckKey = `prop:${key}:${tr.id}`;
          if (!ns.spentChecks.includes(propCheckKey)) ns.spentChecks.push(propCheckKey);
        }
        for (const fl of tr.skillCheck.failSetsFlags ?? []) {
          if (this.setFlag(fl, true) && !flagsChanged.includes(fl)) {
            flagsChanged.push(fl);
          }
        }
        const failTarget = tr.toStateOnFail ?? tr.skillCheck.toStateOnFail ?? tr.skillCheck.failState;
        if (failTarget && machine.states.some((s) => s.id === failTarget)) {
          ns.propStates[key] = failTarget;
          propStateChanged = { from: curStateId, to: failTarget };
          const failStateDef = machine.states.find((s) => s.id === failTarget);
          if (failStateDef?.inspectText?.trim()) body = failStateDef.inspectText.trim();
        }
        body = `${checkOutcome.summary}. ${body}`;
      }
    }

    if (passed) {
      for (const it of tr.consumesItems ?? []) {
        if (this.consumeItem(it)) itemsConsumed.push(it);
      }
      for (const it of tr.grantsItems ?? []) {
        if (this.grantItem(it)) itemsGranted.push(it);
      }
      for (const fl of tr.setsFlags ?? []) {
        if (this.setFlag(fl, true) && !flagsChanged.includes(fl)) {
          flagsChanged.push(fl);
        }
      }
      ns.propStates[key] = tr.toState;
      propStateChanged = { from: curStateId, to: tr.toState };
      const nextStateDef = machine.states.find((s) => s.id === tr.toState);
      body = tr.narration?.trim() || nextStateDef?.inspectText?.trim() || body;
    }

    return { body, checkOutcome, propStateChanged };
  }

  /** Explicitly executes a chosen `propMachine` transition by ID, honoring flags, item counts & spent checks. */
  executeHotspotTransition(
    roomId: string,
    ia: RoomInteractable,
    transitionId: string,
  ): HotspotInspectResult {
    const key = `${roomId}:${ia.id}`;
    const binding = this.compiled.interactableBindings[key];

    const reqFlag = (binding?.requiresFlag ?? ia.requiresFlag)?.trim();
    if (reqFlag && !this.hasFlag(reqFlag)) {
      return {
        blocked: true,
        blockedReason: `Requires discovery (${reqFlag}).`,
        title: ia.name,
        body: `You cannot interact with ${ia.name} yet.`,
        flagsChanged: [],
        itemsGranted: [],
        itemsConsumed: [],
        checkOutcome: null,
      };
    }

    const machine = binding?.propMachine;
    if (!machine) {
      return {
        blocked: true,
        blockedReason: `${ia.name} has no state transitions.`,
        title: ia.name,
        body: ia.inspectText?.trim() || ia.visualPrompt,
        flagsChanged: [],
        itemsGranted: [],
        itemsConsumed: [],
        checkOutcome: null,
      };
    }

    const ns = getRuntimeNs(this.engine);
    const curStateId = ns.propStates[key] ?? machine.initialState;
    const curStateDef = machine.states.find((s) => s.id === curStateId);
    const tr = machine.transitions.find(
      (candidate) => candidate.id === transitionId && candidate.fromState === curStateId,
    );
    if (!tr) {
      return {
        blocked: true,
        blockedReason: `Action "${transitionId}" is not available in state "${curStateId}".`,
        title: ia.name,
        body: curStateDef?.inspectText?.trim() || ia.inspectText?.trim() || ia.visualPrompt,
        flagsChanged: [],
        itemsGranted: [],
        itemsConsumed: [],
        checkOutcome: null,
      };
    }

    const evalView = this.evaluatePropTransition(key, tr, ns);
    if (!evalView.available) {
      return {
        blocked: true,
        blockedReason: evalView.lockedReason ?? 'Requirements not met.',
        lockedTransitionReason: evalView.lockedReason,
        title: ia.name,
        body: curStateDef?.inspectText?.trim() || ia.inspectText?.trim() || ia.visualPrompt,
        flagsChanged: [],
        itemsGranted: [],
        itemsConsumed: [],
        checkOutcome: null,
      };
    }

    return this.runDeterministicStep(() => {
      const flagsChanged: string[] = [];
      const itemsGranted: string[] = [];
      const itemsConsumed: string[] = [];
      const defaultBody = curStateDef?.inspectText?.trim() || ia.inspectText?.trim() || ia.visualPrompt;
      const applied = this.applyPropTransition(
        key,
        machine,
        tr,
        ns,
        defaultBody,
        flagsChanged,
        itemsGranted,
        itemsConsumed,
      );
      this.engine.store.advanceTick();
      return {
        blocked: false,
        title: ia.name,
        body: applied.body,
        flagsChanged,
        itemsGranted,
        itemsConsumed,
        ...(applied.propStateChanged ? { propStateChanged: applied.propStateChanged } : {}),
        checkOutcome: applied.checkOutcome,
      };
    });
  }

  inspectHotspot(roomId: string, ia: RoomInteractable): HotspotInspectResult {
    const key = `${roomId}:${ia.id}`;
    const binding = this.compiled.interactableBindings[key];

    const reqFlag = (binding?.requiresFlag ?? ia.requiresFlag)?.trim();
    if (reqFlag && !this.hasFlag(reqFlag)) {
      return {
        blocked: true,
        blockedReason: `Requires discovery (${reqFlag}).`,
        title: ia.name,
        body: `You cannot interact with ${ia.name} yet.`,
        flagsChanged: [],
        itemsGranted: [],
        itemsConsumed: [],
        checkOutcome: null,
      };
    }

    const trigger = binding?.rpgTrigger;
    if (trigger?.requiresItems || trigger?.consumesItems) {
      const reqMap = countList(trigger.requiresItems);
      const consMap = countList(trigger.consumesItems);
      for (const [id, c] of consMap) reqMap.set(id, Math.max(reqMap.get(id) ?? 0, c));
      for (const [itemId, needed] of reqMap) {
        if (!this.hasItem(itemId, needed)) {
          const label = this.compiled.itemCatalog[itemId]?.name ?? itemId;
          const desc = needed > 1 ? `${needed}x ${label}` : label;
          return {
            blocked: true,
            blockedReason: `Requires: ${desc}`,
            title: ia.name,
            body: `${ia.name} requires ${desc}.`,
            flagsChanged: [],
            itemsGranted: [],
            itemsConsumed: [],
            checkOutcome: null,
          };
        }
      }
    }

    return this.runDeterministicStep(() => {
      const flagsChanged: string[] = [];
      const itemsGranted: string[] = [];
      const itemsConsumed: string[] = [];
      let checkOutcome: SkillCheckOutcome | null = null;
      let propStateChanged: { from: string; to: string } | undefined;
      let lockedTransitionReason: string | undefined;
      let body = ia.inspectText?.trim() || ia.visualPrompt;

      const setsFlag = (binding?.setsFlag ?? ia.setsFlag)?.trim();
      if (setsFlag && this.setFlag(setsFlag, true)) {
        flagsChanged.push(setsFlag);
      }

      if (trigger) {
        for (const item of trigger.consumesItems ?? []) {
          if (this.consumeItem(item)) itemsConsumed.push(item);
        }
        for (const item of trigger.grantsItems ?? []) {
          if (this.grantItem(item)) itemsGranted.push(item);
        }
      }

      const machine = binding?.propMachine;
      if (machine) {
        const ns = getRuntimeNs(this.engine);
        const curStateId = ns.propStates[key] ?? machine.initialState;
        const curStateDef = machine.states.find((s) => s.id === curStateId);
        if (curStateDef?.inspectText) body = curStateDef.inspectText;

        const outgoing = machine.transitions.filter((tr) => tr.fromState === curStateId);
        let eligible: PropStateTransition | undefined;
        let firstLockedReason: string | undefined;
        for (const tr of outgoing) {
          const ev = this.evaluatePropTransition(key, tr, ns);
          if (ev.available) {
            eligible = tr;
            break;
          } else if (!firstLockedReason && ev.lockedReason) {
            firstLockedReason = ev.lockedReason;
          }
        }

        if (eligible) {
          const applied = this.applyPropTransition(
            key,
            machine,
            eligible,
            ns,
            body,
            flagsChanged,
            itemsGranted,
            itemsConsumed,
          );
          body = applied.body;
          checkOutcome = applied.checkOutcome;
          propStateChanged = applied.propStateChanged;
        } else if (firstLockedReason) {
          lockedTransitionReason = firstLockedReason;
          body = body ? `${body} (${firstLockedReason})` : firstLockedReason;
        }
      }

      this.engine.store.advanceTick();

      return {
        blocked: false,
        title: ia.name,
        body,
        flagsChanged,
        itemsGranted,
        itemsConsumed,
        ...(lockedTransitionReason ? { lockedTransitionReason } : {}),
        ...(propStateChanged ? { propStateChanged } : {}),
        checkOutcome,
        ...(trigger?.dialogueId ? { openDialogueId: trigger.dialogueId } : {}),
      };
    });
  }

  // --- Room Traversal Sync (`traversalCore` + Unified Exit Locks) ---

  moveToRoom(targetRoomId: string): RoomMoveResult {
    const fromRoomId = this.locationId;
    if (targetRoomId === fromRoomId) {
      return { allowed: true, fromRoomId, toRoomId: targetRoomId };
    }

    const directedLock = this.compiled.exitLocks[`${fromRoomId}-->${targetRoomId}`];
    if (directedLock && !this.hasFlag(directedLock.requiresFlag)) {
      return {
        allowed: false,
        fromRoomId,
        toRoomId: targetRoomId,
        reason: directedLock.lockedMessage || `Locked (requires ${directedLock.requiresFlag}).`,
      };
    }

    return this.runDeterministicStep(() => {
      this.closeDialogue();
      const curZone = this.engine.store.state.zones[fromRoomId];
      const isNeighbor = Boolean(curZone?.neighbors?.includes(targetRoomId));
      if (isNeighbor) {
        const events = this.engine.submitAction('move', { targetIds: [targetRoomId] });
        const refused = events.find((e) => e.type === 'world.zone.gate.refused');
        if (refused) {
          const payload = refused.payload as { reason?: string } | undefined;
          return {
            allowed: false,
            fromRoomId,
            toRoomId: targetRoomId,
            reason: payload?.reason || directedLock?.lockedMessage || 'The way is barred.',
          };
        }
        if (this.engine.store.state.locationId === targetRoomId) {
          this.engine.store.recordEvent({
            id: '',
            tick: this.engine.tick,
            type: 'charter.zone.entered',
            actorId: this.playerId,
            payload: { zoneId: targetRoomId },
          });
          return { allowed: true, fromRoomId, toRoomId: targetRoomId };
        }
      }

      // Non-adjacent jump (e.g. deep-link #room= or Studio graph click)
      if (this.engine.store.state.zones[targetRoomId]) {
        this.engine.store.state.locationId = targetRoomId;
        const player = this.engine.store.state.entities[this.playerId];
        if (player) player.zoneId = targetRoomId;
        this.engine.store.recordEvent({
          id: '',
          tick: this.engine.tick,
          type: 'charter.zone.entered',
          actorId: this.playerId,
          payload: { zoneId: targetRoomId },
        });
        this.engine.store.advanceTick();
        return { allowed: true, fromRoomId, toRoomId: targetRoomId };
      }

      return {
        allowed: false,
        fromRoomId,
        toRoomId: targetRoomId,
        reason: `Unknown room "${targetRoomId}".`,
      };
    });
  }

  advanceTurn(rounds = 1): void {
    const safeRounds = Math.max(1, Math.min(10, Math.floor(rounds)));
    for (let i = 0; i < safeRounds; i++) {
      this.engine.store.advanceTick();
    }
  }

  // --- Hardened Snapshot Serialization / Restoration (`snapshot-codec.ts`) ---

  exportSnapshot(
    pose: CharterRpgSnapshotPose,
    inspectedHotspots?: readonly string[],
    savedAt?: string,
  ): { snapshot: CharterRpgSnapshotV1; json: string; byteLength: number } {
    const engineState = JSON.parse(this.engine.serialize()) as Record<string, unknown>;
    return serializeRpgSnapshot({
      worldId: this.compiled.worldId,
      contentPackHash: this.compiled.contentPackHash,
      roomId: this.locationId,
      pose,
      engineState,
      savedAt,
      propStates: this.getPropStates(),
      inspectedHotspots,
    });
  }

  async exportClipboardCode(
    pose: CharterRpgSnapshotPose,
    inspectedHotspots?: readonly string[],
    savedAt?: string,
  ): Promise<string> {
    const { snapshot } = this.exportSnapshot(pose, inspectedHotspots, savedAt);
    return encodeClipboardSaveCode(snapshot);
  }

  private applyAutoSpatialSnap(
    parsed: ParsedRpgSnapshotResult,
    options: Omit<ValidateRpgSnapshotOptions, 'expectedWorldId' | 'expectedContentPackHash' | 'validRoomIds'>,
  ): ParsedRpgSnapshotResult {
    if (
      options.walkGrid !== undefined ||
      options.roomSpawnPose !== undefined ||
      options.solidOccupants !== undefined
    ) {
      return parsed;
    }
    const spatial = resolveRoomSpatialContext(this.project, parsed.snapshot.roomId);
    if (!spatial.walkGrid && spatial.solidOccupants.length === 0) return parsed;
    const snapped = safeSnapPose(
      parsed.snapshot.pose,
      spatial.walkGrid,
      spatial.roomSpawnPose,
      spatial.solidOccupants,
    );
    return {
      snapshot: { ...parsed.snapshot, pose: snapped.pose },
      poseSnapped: parsed.poseSnapped || snapped.snapped,
    };
  }

  importSnapshotJson(
    rawJson: string,
    options: Omit<ValidateRpgSnapshotOptions, 'expectedWorldId' | 'expectedContentPackHash' | 'validRoomIds'> = {},
  ): ParsedRpgSnapshotResult {
    const validRoomIds = new Set(this.project.rooms.map((r) => r.id));
    const parsed = this.applyAutoSpatialSnap(
      parseAndValidateRpgSnapshot(rawJson, {
        ...options,
        expectedWorldId: this.compiled.worldId,
        expectedContentPackHash: this.compiled.contentPackHash,
        validRoomIds,
      }),
      options,
    );
    this.restoreValidatedSnapshot(parsed.snapshot);
    return parsed;
  }

  async importClipboardCode(
    rawCode: string,
    options: Omit<ValidateRpgSnapshotOptions, 'expectedWorldId' | 'expectedContentPackHash' | 'validRoomIds'> = {},
  ): Promise<ParsedRpgSnapshotResult> {
    const validRoomIds = new Set(this.project.rooms.map((r) => r.id));
    const parsed = this.applyAutoSpatialSnap(
      await decodeClipboardSaveCode(rawCode, {
        ...options,
        expectedWorldId: this.compiled.worldId,
        expectedContentPackHash: this.compiled.contentPackHash,
        validRoomIds,
      }),
      options,
    );
    this.restoreValidatedSnapshot(parsed.snapshot);
    return parsed;
  }

  /**
   * Migrates a validated snapshot from an older `contentPackHash` build of the same `worldId`
   * onto a fresh `CharterRpgSession` for the current pack, preserving only whitelisted still-valid
   * user flags, still-existing inventory items/counts, still-valid `propStates`, and a safe-snapped
   * `roomId`/`pose` (or `startingRoomId` spawn fallback) with a cleanly recomputed `stateHash`.
   */
  migrateSnapshotJson(
    rawJson: string,
    options: Omit<ValidateRpgSnapshotOptions, 'expectedWorldId' | 'expectedContentPackHash' | 'validRoomIds'> = {},
  ): MigratedRpgSnapshotResult {
    const parsed = parseAndValidateRpgSnapshot(rawJson, {
      ...options,
      expectedWorldId: this.compiled.worldId,
      verifyStateHash: options.verifyStateHash ?? true,
    });
    return this.applyMigratedSnapshot(parsed.snapshot, options);
  }

  async migrateClipboardCode(
    rawCode: string,
    options: Omit<ValidateRpgSnapshotOptions, 'expectedWorldId' | 'expectedContentPackHash' | 'validRoomIds'> = {},
  ): Promise<MigratedRpgSnapshotResult> {
    const parsed = await decodeClipboardSaveCode(rawCode, {
      ...options,
      expectedWorldId: this.compiled.worldId,
      verifyStateHash: options.verifyStateHash ?? true,
    });
    return this.applyMigratedSnapshot(parsed.snapshot, options);
  }

  private applyMigratedSnapshot(
    oldSnapshot: CharterRpgSnapshotV1,
    options: Omit<ValidateRpgSnapshotOptions, 'expectedWorldId' | 'expectedContentPackHash' | 'validRoomIds'>,
  ): MigratedRpgSnapshotResult {
    const roomStillExists = this.project.rooms.some((r) => r.id === oldSnapshot.roomId);
    const targetRoomId = roomStillExists ? oldSnapshot.roomId : this.compiled.startingRoomId;
    const roomFallback = !roomStillExists;

    const spatial = resolveRoomSpatialContext(this.project, targetRoomId);
    const snapped = roomFallback
      ? { pose: spatial.roomSpawnPose, snapped: true }
      : safeSnapPose(
          oldSnapshot.pose,
          options.walkGrid !== undefined ? options.walkGrid : spatial.walkGrid,
          options.roomSpawnPose ?? spatial.roomSpawnPose,
          options.solidOccupants ?? spatial.solidOccupants,
        );

    const worldContainer = oldSnapshot.engineState.world as Record<string, unknown> | undefined;
    const rawWorld = (
      worldContainer && typeof worldContainer === 'object' && worldContainer.state && typeof worldContainer.state === 'object'
        ? worldContainer.state
        : oldSnapshot.engineState
    ) as Record<string, unknown>;
    const rawMeta = rawWorld.meta as Record<string, unknown> | undefined;
    const oldSeed =
      typeof rawMeta?.seed === 'number' && Number.isInteger(rawMeta.seed)
        ? rawMeta.seed
        : this.compiled.seed;

    const freshEngine = this.bootFreshEngine(targetRoomId, oldSeed, false);
    const newWorld = freshEngine.store.state;
    const newPlayer = newWorld.entities[this.compiled.playerId];
    if (newPlayer) newPlayer.zoneId = targetRoomId;

    // 1. Whitelisted still-valid user flags
    const knownFlags = collectKnownUserFlagKeys(this.project, this.compiled);
    const flagsKept: string[] = [];
    const flagsDropped: string[] = [];
    const oldGlobals = rawWorld.globals as Record<string, unknown> | undefined;
    if (oldGlobals && typeof oldGlobals === 'object') {
      for (const key of Object.keys(oldGlobals).sort(compareUtf16)) {
        if (isInternalGlobalKey(key)) continue;
        const val = oldGlobals[key];
        const isValidPrim =
          typeof val === 'boolean' ||
          (typeof val === 'number' && Number.isFinite(val)) ||
          typeof val === 'string';
        if (!isValidPrim) continue;
        if (knownFlags.has(key)) {
          newWorld.globals[key] = val;
          if (val) flagsKept.push(key);
        } else if (val) {
          flagsDropped.push(key);
        }
      }
    }

    // 2. Still-existing inventory items/counts
    const validItems = new Set<string>(Object.keys(this.compiled.itemCatalog));
    for (const it of this.compiled.contentPack.items ?? []) validItems.add(it.id);
    const itemsKept: string[] = [];
    const itemsDropped: string[] = [];
    const oldPlayerId = typeof rawWorld.playerId === 'string' ? rawWorld.playerId : this.compiled.playerId;
    const oldEntities = rawWorld.entities as Record<string, Record<string, unknown>> | undefined;
    const oldInv: unknown = oldEntities?.[oldPlayerId]?.inventory;
    if (newPlayer && Array.isArray(oldInv)) {
      const migratedInv: string[] = [];
      const seenCount = new Map<string, number>();
      const cap = Math.min(oldInv.length, 256);
      for (let i = 0; i < cap; i++) {
        const rawItem: unknown = oldInv[i];
        if (typeof rawItem !== 'string') continue;
        const itemId = rawItem.trim();
        if (!itemId) continue;
        if (validItems.has(itemId)) {
          const prev = seenCount.get(itemId) ?? 0;
          if (this.compiled.itemCatalog[itemId]?.unique && prev >= 1) continue;
          seenCount.set(itemId, prev + 1);
          migratedInv.push(itemId);
          itemsKept.push(itemId);
        } else {
          itemsDropped.push(itemId);
        }
      }
      newPlayer.inventory = migratedInv;
    }

    // 3. Still-valid propStates
    const propsKept: string[] = [];
    const propsDropped: string[] = [];
    const rawMods = rawWorld.modules as Record<string, Record<string, unknown>> | undefined;
    const oldRuntimeProps = rawMods?.[CHARTER_MOD_NS]?.propStates as Record<string, unknown> | undefined;
    const sourceProps = oldSnapshot.propStates ?? oldRuntimeProps;
    const newNs = getRuntimeNs(freshEngine);
    if (sourceProps && typeof sourceProps === 'object') {
      for (const propKey of Object.keys(sourceProps).sort(compareUtf16)) {
        const stVal = sourceProps[propKey];
        if (typeof stVal !== 'string' || !stVal.trim()) continue;
        const binding = this.compiled.interactableBindings[propKey];
        if (binding?.propMachine && binding.propMachine.states.some((s) => s.id === stVal)) {
          newNs.propStates[propKey] = stVal;
          propsKept.push(propKey);
        } else {
          propsDropped.push(propKey);
        }
      }
    }

    // 4. Filter inspectedHotspots to still-existing room:interactable pairs
    const filteredHotspots: string[] = [];
    for (const hs of oldSnapshot.inspectedHotspots ?? []) {
      const sep = hs.indexOf(':');
      if (sep <= 0) continue;
      const rId = hs.slice(0, sep);
      const iaId = hs.slice(sep + 1);
      const room = this.project.rooms.find((r) => r.id === rId);
      if (room?.interactables.some((ia) => ia.id === iaId)) {
        filteredHotspots.push(hs);
      }
    }

    this.engine = freshEngine;
    this.activeDialogueId = null;
    this.activeNodeId = null;
    this.activeSpeakerId = null;
    this.lastSkillCheck = null;
    this.lastFlagsChanged = [];
    this.lastItemsGranted = [];
    this.syncInvariantGlobals();

    if (this.hasQuests) {
      this.runDeterministicStep(() => {
        this.engine.store.recordEvent({
          id: '',
          tick: this.engine.tick,
          type: 'charter.session.boot',
          actorId: this.playerId,
          payload: { startRoomId: targetRoomId },
        });
        this.engine.store.recordEvent({
          id: '',
          tick: this.engine.tick,
          type: 'charter.quest.reconcile',
          actorId: this.playerId,
          payload: { pass: 0 },
        });
      });
    }

    const { snapshot } = this.exportSnapshot(snapped.pose, filteredHotspots);
    return {
      snapshot,
      poseSnapped: snapped.snapped,
      roomFallback,
      previousPackHash: oldSnapshot.contentPackHash,
      migrated: {
        flagsKept,
        flagsDropped,
        itemsKept,
        itemsDropped,
        propsKept,
        propsDropped,
      },
    };
  }

  private restoreValidatedSnapshot(snapshot: CharterRpgSnapshotV1): void {
    const restored = Engine.deserialize(JSON.stringify(snapshot.engineState), {
      modules: this.buildModules(),
    });
    // Upgrade legacy v0.10.0 snapshots whose meta.gameId was bare worldId, and assert exact match
    if (restored.store.state.meta.gameId === this.compiled.worldId) {
      restored.store.state.meta.gameId = this.compiled.gameId;
    }
    if (restored.store.state.meta.gameId !== this.compiled.gameId) {
      throw new Error(
        `Snapshot meta.gameId "${restored.store.state.meta.gameId}" does not match pack "${this.compiled.gameId}".`,
      );
    }
    this.engine = restored;
    if (snapshot.propStates) {
      const existingNs = this.engine.store.state.modules[CHARTER_MOD_NS] as
        | Partial<CharterRuntimeModuleState>
        | undefined;
      const existingProps = existingNs?.propStates;
      const needsSync =
        !existingProps ||
        Object.keys(snapshot.propStates).length !== Object.keys(existingProps).length ||
        Object.entries(snapshot.propStates).some(([k, v]) => existingProps[k] !== v);
      if (needsSync) {
        const ns = getRuntimeNs(this.engine);
        ns.propStates = { ...snapshot.propStates };
      }
    }
    // Reset local dialogue pointers without mutating serialized `dialogue-core` state when no dialogue was open
    this.activeDialogueId = null;
    this.activeNodeId = null;
    this.activeSpeakerId = null;
    this.lastFlagsChanged = [];
    this.lastItemsGranted = [];
    this.lastSkillCheck = null;
    const dState = this.engine.store.state.modules['dialogue-core'] as
      | Record<string, unknown>
      | undefined;
    if (dState && dState.activeDialogue !== null && dState.activeDialogue !== undefined) {
      dState.activeDialogue = null;
      dState.activeNodeId = null;
      dState.speakerId = null;
    }
  }
}
