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

export interface RpgSessionState {
  active: boolean;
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
