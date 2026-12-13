// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/rpg-types.ts
// Shared browser+server wire contracts for Phase 2 @ai-rpg-engine/sidecar Play Mode
// and non-disruptive Local Open-Source Worker probing.

import type { AnchorResolutionTier } from './anchor-resolver.js';
import type { AnchorImageRef } from './schema.js';
import type { WorkerHelloMessage } from './stage-protocol.js';

export interface RpgPackIntakeDrop {
  path: string;
  reason: string;
  detail: string;
}

export interface RpgPackIntakeNote {
  path: string;
  message: string;
}

export interface RpgPackIntakeSummary {
  dropped: RpgPackIntakeDrop[];
  advisories: RpgPackIntakeNote[];
}

export interface RpgAvailableActionChip {
  verb: string;
  label: string;
  group: 'move' | 'interact' | 'combat' | 'other';
  targetIds?: string[];
  toolId?: string;
  parameters?: Record<string, string | number | boolean>;
  available: boolean;
  reason?: string;
}

export interface RpgNarrationEntry {
  id: string;
  tick: number;
  kind: 'narrative' | 'dialogue' | 'combat' | 'system';
  speaker?: string;
  text: string;
}

export interface RpgEntitySummary {
  id: string;
  name: string;
  type: string;
  zoneId: string;
  hp?: number;
  maxHp?: number;
  tags: string[];
}

export interface RpgVisualBeat {
  tick: number;
  locationChanged: boolean;
  fromRoomId?: string;
  toRoomId: string;
  roomVisualKey: string;
  resolvedAnchor: {
    anchor: AnchorImageRef | null;
    tier: AnchorResolutionTier;
    slotKey: string;
  };
  impulseText: string | null;
  impulseKind: 'environment' | 'interaction' | 'npc_speech';
  subtitle: { speaker: string; text: string } | null;
  narrationEntries: RpgNarrationEntry[];
}

export interface DialogueChoiceSkillCheckHint {
  expression: string;
  dc: number;
  retryable: boolean;
  alreadyFailed: boolean;
}

export interface DialogueChoiceView {
  id: string;
  index: number;
  text: string;
  skillCheck?: DialogueChoiceSkillCheckHint;
  remainingStock?: number;
  soldOut?: boolean;
}

export interface InventoryItemView {
  id: string;
  name: string;
  count: number;
  description?: string;
  slot?: string;
  rarity?: string;
  unique?: boolean;
  usable?: {
    consumeOnUse: boolean;
    useText: string;
    requiresRoomId?: string;
    canUseHere: boolean;
    blockedReason?: string;
  };
}

export interface ItemUseResult {
  ok: boolean;
  itemId: string;
  consumed: boolean;
  message: string;
  flagsChanged: string[];
  reason?: string;
}

export interface QuestJournalStageView {
  id: string;
  name: string;
  description?: string;
  objectives: string[];
  status: 'locked' | 'active' | 'completed' | 'failed';
  progressCount?: number;
  progressRequired?: number;
}

export interface QuestJournalEntryView {
  questId: string;
  name: string;
  description?: string;
  status: 'active' | 'completed' | 'failed';
  currentStageId: string;
  stages: QuestJournalStageView[];
}

export interface HotspotTransitionOptionView {
  id: string;
  label: string;
  toState: string;
  available: boolean;
  lockedReason?: string;
  requiresItems: string[];
  consumesItems: string[];
  requiresFlags: string[];
  skillCheck?: DialogueChoiceSkillCheckHint;
}

export interface HotspotActionView {
  roomId: string;
  interactableId: string;
  title: string;
  currentStateId?: string;
  currentStateLabel?: string;
  inspectText: string;
  visible: boolean;
  suppressPin: boolean;
  transitions: HotspotTransitionOptionView[];
  requiresChoiceModal: boolean;
  autoTransitionId?: string;
}

export interface SkillCheckOutcome {
  expression: string;
  dc: number;
  total: number;
  passed: boolean;
  summary: string;
}

export interface ActiveDialogueView {
  dialogueId: string;
  nodeId: string;
  speakerId: string;
  speakerName: string;
  lines: string[];
  choices: DialogueChoiceView[];
  canContinue: boolean;
  isLeaf: boolean;
  voiceCueId?: string;
  lastCheck: SkillCheckOutcome | null;
  flagsChanged: string[];
  itemsGranted: string[];
}

export interface RpgSessionState {
  active: boolean;
  runtimeMode?: 'in-process' | 'sidecar';
  sessionId?: string;
  projectId?: string;
  hostPackId?: string;
  engineVersion?: string;
  seed?: number;
  tick: number;
  stateHash: string;
  playerId?: string;
  locationId?: string;
  roomVisualKey?: string;
  presentEntityIds: string[];
  presentEntities: RpgEntitySummary[];
  playerVitals: {
    hp?: number;
    maxHp?: number;
    stamina?: number;
    maxStamina?: number;
  };
  availableActions: RpgAvailableActionChip[];
  narrationLog: RpgNarrationEntry[];
  packIntake: RpgPackIntakeSummary;
  globals?: Record<string, string | number | boolean>;
  inventory?: string[];
  inventoryView?: InventoryItemView[];
  questJournal?: QuestJournalEntryView[];
  activeDialogue?: ActiveDialogueView | null;
  activeHotspotPrompt?: HotspotActionView | null;
  lastSkillCheck?: SkillCheckOutcome | null;
  propStates?: Record<string, string>;
  stderrTail?: string[];
}

export interface WorkerProbeResult {
  online: boolean;
  busy: boolean;
  workerUrl: string;
  worker?: WorkerHelloMessage;
  launchCommand: string;
  error?: string;
}
