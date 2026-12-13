// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/rpg-session.ts
// Zero-Node, zero-DOM, zero-Zod, zero-React browser+Node deterministic `@ai-rpg-engine` runtime.
// Encapsulates `Engine`, `applyContentPack`, `traversalCore`, `createDialogueCore`,
// `createEnvironmentCore`, `createDistrictCore`, `engine.store.rng`-bound `@mcptoolshop/roll`
// skill checks, unified `world.globals` flag/prop state, and hardened snapshot save/load.

import { applyContentPack } from '@ai-rpg-engine/content-schema';
import { Engine, stateHash, type EngineModule } from '@ai-rpg-engine/core';
import {
  KNOWN_CONDITION_TYPES,
  createDialogueCore,
  createDistrictCore,
  createEnvironmentCore,
  evaluateCondition as evaluateModuleCondition,
  traversalCore,
} from '@ai-rpg-engine/modules';
import { roll } from '@mcptoolshop/roll';
import {
  compileContentPack,
  normalizeConditionForEngine,
  normalizeEffectForEngine,
  type CompiledCharterRpgPack,
  type CompiledConditionSpec,
  type CompiledDialogueDefinition,
  type CompiledDialogueNode,
  type CompiledEffectDefinition,
} from './rpg-compile.js';
import type {
  ActiveDialogueView,
  DialogueChoiceView,
  RpgEntitySummary,
  SkillCheckOutcome,
} from './rpg-types.js';
import type { RoomInteractable, WalkWorldProject } from './schema.js';
import {
  decodeClipboardSaveCode,
  encodeClipboardSaveCode,
  parseAndValidateRpgSnapshot,
  serializeRpgSnapshot,
  type CharterRpgSnapshotPose,
  type CharterRpgSnapshotV1,
  type ParsedRpgSnapshotResult,
  type ValidateRpgSnapshotOptions,
} from './snapshot-codec.js';

const KNOWN_CONDITION_TYPE_SET = new Set<string>(KNOWN_CONDITION_TYPES);
const CHARTER_MOD_NS = 'charter-runtime';

interface CharterRuntimeModuleState {
  spentChecks: string[];
  propStates: Record<string, string>;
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
  ended: boolean;
  rejectedReason?: string;
}

export interface HotspotInspectResult {
  blocked: boolean;
  blockedReason?: string;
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

  private constructor(
    project: WalkWorldProject,
    compiled: CompiledCharterRpgPack,
    options: CharterRpgSessionOptions,
  ) {
    this.project = project;
    this.compiled = compiled;
    const seed = Number.isInteger(options.seed) ? (options.seed as number) : compiled.seed;
    const startRoomId =
      options.startRoomId && project.rooms.some((r) => r.id === options.startRoomId)
        ? options.startRoomId
        : compiled.startingRoomId;

    this.engine = new Engine({
      manifest: {
        id: compiled.worldId,
        title: project.name,
        version: '1.0.0',
        engineVersion: '4.1.0',
        ruleset: compiled.rulesetId,
        modules: ['traversal-core', 'dialogue-core', 'environment-core', 'district-core'],
        contentPacks: [compiled.worldId],
      },
      seed,
      modules: this.buildModules(),
    });

    const intake = applyContentPack(this.engine, compiled.contentPack);
    if (!intake.ok && intake.errors.length > 0) {
      throw new Error(`RPG ContentPack intake failed: ${intake.errors.join('; ')}`);
    }

    this.engine.store.state.playerId = compiled.playerId;
    this.engine.store.state.locationId = startRoomId;
    Object.assign(this.engine.store.state.globals, compiled.startingGlobals);

    const ns = getRuntimeNs(this.engine);
    for (const [key, binding] of Object.entries(compiled.interactableBindings)) {
      if (binding.propMachine) {
        ns.propStates[key] = binding.propMachine.initialState;
      }
    }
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

  private buildModules(): EngineModule[] {
    return [
      traversalCore,
      createDialogueCore(this.compiled.contentPack.dialogues ?? []),
      createEnvironmentCore(),
      createDistrictCore({ districts: [] }),
    ];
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
    const prev = this.engine.store.state.globals[key];
    this.engine.store.state.globals[key] = value;
    return prev !== value;
  }

  getActiveFlags(): Set<string> {
    const out = new Set<string>();
    for (const [key, val] of Object.entries(this.engine.store.state.globals)) {
      if (val) out.add(key);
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

  hasItem(itemId: string): boolean {
    return this.getInventory().includes(itemId);
  }

  grantItem(itemId: string): boolean {
    const clean = itemId.trim();
    if (!clean) return false;
    const player = this.engine.store.state.entities[this.playerId];
    if (!player) return false;
    if (!Array.isArray(player.inventory)) {
      player.inventory = [];
    }
    player.inventory.push(clean);
    return true;
  }

  consumeItem(itemId: string): boolean {
    const clean = itemId.trim();
    if (!clean) return false;
    const player = this.engine.store.state.entities[this.playerId];
    if (!player || !Array.isArray(player.inventory)) return false;
    const idx = player.inventory.indexOf(clean);
    if (idx < 0) return false;
    player.inventory.splice(idx, 1);
    return true;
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

  private applyExtraEffects(
    effects: readonly CompiledEffectDefinition[] | undefined,
    skipCoreHandled: boolean,
  ): { flagsChanged: string[]; itemsGranted: string[] } {
    const flagsChanged: string[] = [];
    const itemsGranted: string[] = [];
    if (!effects || effects.length === 0) return { flagsChanged, itemsGranted };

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
      if (t === 'give-item' || t === 'grant-item' || t === 'add-item') {
        const itemId = String(ef.params.itemId ?? ef.params.id ?? ef.params.item ?? '').trim();
        if (itemId && this.grantItem(itemId)) {
          itemsGranted.push(itemId);
        }
        continue;
      }
      if (t === 'remove-item' || t === 'consume-item') {
        const itemId = String(ef.params.itemId ?? ef.params.id ?? ef.params.item ?? '').trim();
        if (itemId) this.consumeItem(itemId);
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

    return { flagsChanged, itemsGranted };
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
      return node.text.trim() ? [node.text] : [];
    }
    const visible: string[] = [];
    for (const block of node.text) {
      if (!block.condition || this.evaluateCondition(block.condition)) {
        if (block.text.trim()) visible.push(block.text);
      }
    }
    return visible;
  }

  private resolveVisibleChoices(
    dialogueId: string,
    node: CompiledDialogueNode,
  ): DialogueChoiceView[] {
    if (!node.choices || node.choices.length === 0) return [];
    const spent = new Set(getRuntimeNs(this.engine).spentChecks);
    const visible: DialogueChoiceView[] = [];
    for (const ch of node.choices) {
      if (ch.condition && !this.evaluateCondition(ch.condition)) continue;
      const checkKey = `${dialogueId}:${node.id}:${ch.id}`;
      const spec = this.compiled.dialogueChoiceSkillChecks[checkKey];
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
    let checkOutcome: SkillCheckOutcome | null = null;
    const ns = getRuntimeNs(this.engine);

    if (skillSpec) {
      if (!skillSpec.retryable && ns.spentChecks.includes(checkKey)) {
        return {
          dialogue: this.getActiveDialogue(),
          checkOutcome: this.lastSkillCheck,
          flagsChanged: [],
          itemsGranted: [],
          ended: false,
          rejectedReason: 'This one-shot check has already been attempted.',
        };
      }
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
          // Keep dialogue-core synced with fail branch if choices exist there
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
        ended: true,
      };
    }

    const nodeExtra = this.applyExtraEffects(nextNode.effects, usedCore);
    const flagsChanged = Array.from(
      new Set([...choiceExtra.flagsChanged, ...nodeExtra.flagsChanged]),
    );
    const itemsGranted = [...choiceExtra.itemsGranted, ...nodeExtra.itemsGranted];

    this.activeNodeId = nextNode.id;
    this.lastFlagsChanged = flagsChanged;
    this.lastItemsGranted = itemsGranted;

    return {
      dialogue: this.getActiveDialogue(),
      checkOutcome,
      flagsChanged,
      itemsGranted,
      ended: false,
    };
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

    const nextNode = dlg.nodes[currentNode.nextNodeId]!;
    this.engine.store.advanceTick();
    const extra = this.applyExtraEffects(nextNode.effects, false);
    this.activeNodeId = nextNode.id;
    this.lastSkillCheck = null;
    this.lastFlagsChanged = extra.flagsChanged;
    this.lastItemsGranted = extra.itemsGranted;

    // Sync dialogue-core namespace so subsequent choices on nextNode submit cleanly via choose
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

  // --- Hotspot Inspection, `rpgTrigger` & `propMachine` ---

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
    if (trigger?.requiresItems) {
      const missing = trigger.requiresItems.find((item) => !this.hasItem(item));
      if (missing) {
        return {
          blocked: true,
          blockedReason: `Requires item: ${missing}.`,
          title: ia.name,
          body: `${ia.name} requires ${missing}.`,
          flagsChanged: [],
          itemsGranted: [],
          itemsConsumed: [],
          checkOutcome: null,
        };
      }
    }

    const flagsChanged: string[] = [];
    const itemsGranted: string[] = [];
    const itemsConsumed: string[] = [];
    let checkOutcome: SkillCheckOutcome | null = null;
    let propStateChanged: { from: string; to: string } | undefined;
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

      const eligible = machine.transitions.find((tr) => {
        if (tr.fromState !== curStateId) return false;
        if (tr.requiresFlags?.some((fl) => !this.hasFlag(fl))) return false;
        if (tr.requiresItems?.some((it) => !this.hasItem(it))) return false;
        if (tr.skillCheck && !tr.skillCheck.retryable) {
          const propCheckKey = `prop:${key}:${tr.id}`;
          if (ns.spentChecks.includes(propCheckKey)) return false;
        }
        return true;
      });

      if (eligible) {
        let passed = true;
        if (eligible.skillCheck) {
          checkOutcome = this.performSkillCheck(
            eligible.skillCheck.expression,
            eligible.skillCheck.dc,
          );
          passed = checkOutcome.passed;
          if (!passed) {
            if (!eligible.skillCheck.retryable) {
              const propCheckKey = `prop:${key}:${eligible.id}`;
              if (!ns.spentChecks.includes(propCheckKey)) ns.spentChecks.push(propCheckKey);
            }
            for (const fl of eligible.skillCheck.failSetsFlags ?? []) {
              if (this.setFlag(fl, true)) flagsChanged.push(fl);
            }
            if (eligible.skillCheck.failState) {
              ns.propStates[key] = eligible.skillCheck.failState;
              propStateChanged = { from: curStateId, to: eligible.skillCheck.failState };
            }
            body = `${checkOutcome.summary}. ${body}`;
          }
        }

        if (passed) {
          for (const it of eligible.consumesItems ?? []) {
            if (this.consumeItem(it)) itemsConsumed.push(it);
          }
          for (const it of eligible.grantsItems ?? []) {
            if (this.grantItem(it)) itemsGranted.push(it);
          }
          for (const fl of eligible.setsFlags ?? []) {
            if (this.setFlag(fl, true)) flagsChanged.push(fl);
          }
          ns.propStates[key] = eligible.toState;
          propStateChanged = { from: curStateId, to: eligible.toState };
          const nextStateDef = machine.states.find((s) => s.id === eligible.toState);
          body = eligible.narration?.trim() || nextStateDef?.inspectText?.trim() || body;
        }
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
      ...(propStateChanged ? { propStateChanged } : {}),
      checkOutcome,
      ...(trigger?.dialogueId ? { openDialogueId: trigger.dialogueId } : {}),
    };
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
        return { allowed: true, fromRoomId, toRoomId: targetRoomId };
      }
    }

    // Non-adjacent jump (e.g. deep-link #room= or Studio graph click)
    if (this.engine.store.state.zones[targetRoomId]) {
      this.engine.store.state.locationId = targetRoomId;
      const player = this.engine.store.state.entities[this.playerId];
      if (player) player.zoneId = targetRoomId;
      this.engine.store.advanceTick();
      return { allowed: true, fromRoomId, toRoomId: targetRoomId };
    }

    return {
      allowed: false,
      fromRoomId,
      toRoomId: targetRoomId,
      reason: `Unknown room "${targetRoomId}".`,
    };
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

  importSnapshotJson(
    rawJson: string,
    options: Omit<ValidateRpgSnapshotOptions, 'expectedWorldId' | 'expectedContentPackHash' | 'validRoomIds'> = {},
  ): ParsedRpgSnapshotResult {
    const validRoomIds = new Set(this.project.rooms.map((r) => r.id));
    const parsed = parseAndValidateRpgSnapshot(rawJson, {
      ...options,
      expectedWorldId: this.compiled.worldId,
      expectedContentPackHash: this.compiled.contentPackHash,
      validRoomIds,
    });
    this.restoreValidatedSnapshot(parsed.snapshot);
    return parsed;
  }

  async importClipboardCode(
    rawCode: string,
    options: Omit<ValidateRpgSnapshotOptions, 'expectedWorldId' | 'expectedContentPackHash' | 'validRoomIds'> = {},
  ): Promise<ParsedRpgSnapshotResult> {
    const validRoomIds = new Set(this.project.rooms.map((r) => r.id));
    const parsed = await decodeClipboardSaveCode(rawCode, {
      ...options,
      expectedWorldId: this.compiled.worldId,
      expectedContentPackHash: this.compiled.contentPackHash,
      validRoomIds,
    });
    this.restoreValidatedSnapshot(parsed.snapshot);
    return parsed;
  }

  private restoreValidatedSnapshot(snapshot: CharterRpgSnapshotV1): void {
    const restored = Engine.deserialize(JSON.stringify(snapshot.engineState), {
      modules: this.buildModules(),
    });
    this.engine = restored;
    if (snapshot.propStates) {
      const ns = getRuntimeNs(this.engine);
      ns.propStates = { ...snapshot.propStates };
    }
    this.closeDialogue();
    this.lastSkillCheck = null;
  }
}
