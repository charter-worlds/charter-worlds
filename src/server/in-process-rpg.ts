// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/in-process-rpg.ts
// In-process `@ai-rpg-engine` Studio Play Mode session manager (`$0.00`, zero external
// `../../ai-rpg-engine` git clone required). Uses the exact same browser-pure
// `CharterRpgSession` runtime as the lazy Web Player chunk.

import { randomUUID } from 'node:crypto';
import { computeRoomVisualKey, resolveRoomAnchor } from '../shared/anchor-resolver.js';
import { getConnectedExits } from '../shared/player-state.js';
import { CharterRpgSession } from '../shared/rpg-session.js';
import type {
  RpgAvailableActionChip,
  RpgNarrationEntry,
  RpgSessionState,
  RpgVisualBeat,
} from '../shared/rpg-types.js';
import {
  StrictSidecarSubmitActionParamsSchema,
  type StrictSidecarSubmitActionParams,
  type WalkWorldProject,
} from '../shared/schema.js';
import { isExitLocked, isInteractableLocked } from '../shared/town-audit.js';

function ensurePlayableRpgProject(project: WalkWorldProject, seed?: number): WalkWorldProject {
  if (project.rpg && project.rpg.enabled !== false) {
    return project;
  }
  return {
    ...project,
    rpg: {
      enabled: true,
      seed: Number.isInteger(seed) ? (seed as number) : 42,
      rulesetId: 'standard-v1',
      playerName: 'Traveler',
      savePersistence: 'ephemeral',
      dialogues: [],
      items: [],
      quests: [],
    },
  };
}

class ActiveInProcessRpgSession {
  readonly sessionId: string;
  readonly projectId: string;
  private project: WalkWorldProject;
  private readonly runtime: CharterRpgSession;
  private narrationLog: RpgNarrationEntry[] = [];
  private entrySeq = 0;

  constructor(params: {
    sessionId: string;
    project: WalkWorldProject;
    runtime: CharterRpgSession;
  }) {
    this.sessionId = params.sessionId;
    this.projectId = params.project.id;
    this.project = params.project;
    this.runtime = params.runtime;
    const room = this.getCurrentRoom();
    this.appendNarration('system', `In-process RPG Play Mode started in ${room?.name ?? this.runtime.locationId}.`);
  }

  updateProjectSnapshot(project: WalkWorldProject): void {
    this.project = project;
  }

  private getCurrentRoom() {
    return this.project.rooms.find((r) => r.id === this.runtime.locationId);
  }

  private appendNarration(
    kind: RpgNarrationEntry['kind'],
    text: string,
    speaker?: string,
  ): RpgNarrationEntry {
    const entry: RpgNarrationEntry = {
      id: `ip-${this.runtime.tick}-${++this.entrySeq}`,
      tick: this.runtime.tick,
      kind,
      ...(speaker ? { speaker } : {}),
      text,
    };
    this.narrationLog.push(entry);
    if (this.narrationLog.length > 100) {
      this.narrationLog = this.narrationLog.slice(-80);
    }
    return entry;
  }

  private buildAvailableActions(): RpgAvailableActionChip[] {
    const chips: RpgAvailableActionChip[] = [];
    const roomId = this.runtime.locationId;
    const room = this.getCurrentRoom();
    const flags = this.runtime.getActiveFlags();

    for (const { exit, targetId, targetName } of getConnectedExits(this.project, roomId)) {
      const locked = isExitLocked(exit, flags);
      chips.push({
        verb: 'move',
        label: locked ? `${targetName} (Locked)` : targetName,
        group: 'move',
        targetIds: [targetId],
        available: !locked,
        ...(locked
          ? {
              reason:
                exit.lockedMessage?.trim() ||
                `Locked — requires flag "${exit.requiresFlag ?? ''}"`,
            }
          : {}),
      });
    }

    if (room) {
      for (const occ of room.occupants) {
        chips.push({
          verb: 'speak',
          label: `Speak: ${occ.name}`,
          group: 'interact',
          targetIds: [occ.id],
          available: true,
        });
      }
      for (const ia of room.interactables) {
        const locked = isInteractableLocked(ia, flags);
        if (locked) continue;
        chips.push({
          verb: 'inspect',
          label: `Inspect: ${ia.actionLabel?.trim() || ia.name}`,
          group: 'interact',
          targetIds: [ia.id],
          available: true,
        });
      }
    }

    return chips;
  }

  getState(): RpgSessionState {
    const locationId = this.runtime.locationId;
    const presentEntities = this.runtime.getPresentEntities(locationId);
    const presentEntityIds = presentEntities.map((e) => e.id);
    const room = this.getCurrentRoom();
    const roomVisualKey = computeRoomVisualKey(
      presentEntityIds,
      room?.ambient.timeOfDay ?? 'default',
    );

    return {
      active: true,
      runtimeMode: 'in-process',
      sessionId: this.sessionId,
      projectId: this.projectId,
      hostPackId: 'in-process',
      engineVersion: '4.1.0',
      seed: this.runtime.seed,
      tick: this.runtime.tick,
      stateHash: this.runtime.getStateHash(),
      playerId: this.runtime.playerId,
      locationId,
      roomVisualKey,
      presentEntityIds,
      presentEntities,
      playerVitals: this.runtime.getPlayerVitals(),
      availableActions: this.buildAvailableActions(),
      narrationLog: this.narrationLog.slice(-40),
      packIntake: { dropped: [], advisories: [] },
      globals: this.runtime.getGlobals(),
      inventory: this.runtime.getInventory(),
      activeDialogue: this.runtime.getActiveDialogue(),
      lastSkillCheck: this.runtime.getLastSkillCheck(),
      propStates: this.runtime.getPropStates(),
    };
  }

  private buildBeat(params: {
    fromRoomId: string;
    narrationEntries: RpgNarrationEntry[];
    impulseText?: string | null;
    impulseKind?: 'environment' | 'interaction' | 'npc_speech';
    subtitle?: { speaker: string; text: string } | null;
  }): RpgVisualBeat {
    const toRoomId = this.runtime.locationId;
    const locationChanged = toRoomId !== params.fromRoomId;
    const presentEntityIds = this.runtime.getPresentEntities(toRoomId).map((e) => e.id);
    const roomNode = this.project.rooms.find((r) => r.id === toRoomId);
    const roomVisualKey = computeRoomVisualKey(
      presentEntityIds,
      roomNode?.ambient.timeOfDay ?? 'default',
    );
    const resolvedAnchor = roomNode
      ? resolveRoomAnchor(roomNode, {
          fromRoomId: locationChanged ? params.fromRoomId : undefined,
          roomVisualKey,
          presentEntityIds,
        })
      : { anchor: null, tier: 'none' as const, slotKey: 'none' };

    return {
      tick: this.runtime.tick,
      locationChanged,
      fromRoomId: locationChanged ? params.fromRoomId : undefined,
      toRoomId,
      roomVisualKey,
      resolvedAnchor,
      impulseText: params.impulseText ?? null,
      impulseKind: params.impulseKind ?? 'interaction',
      subtitle: params.subtitle ?? null,
      narrationEntries: params.narrationEntries,
    };
  }

  submitAction(
    rawParams: StrictSidecarSubmitActionParams,
    nativeAudioOutput = false,
  ): { state: RpgSessionState; visualBeat: RpgVisualBeat } {
    const strict = StrictSidecarSubmitActionParamsSchema.parse(rawParams);
    const verb = strict.verb.trim().toLowerCase();
    const fromRoomId = this.runtime.locationId;
    const entries: RpgNarrationEntry[] = [];
    let subtitle: { speaker: string; text: string } | null = null;
    let impulseText: string | null = null;
    let impulseKind: 'environment' | 'interaction' | 'npc_speech' = 'interaction';

    if (verb === 'move' || verb === 'travel' || verb === 'go') {
      const targetId = strict.targetIds?.[0];
      if (!targetId) {
        entries.push(this.appendNarration('system', 'No destination specified.'));
      } else {
        const res = this.runtime.moveToRoom(targetId);
        if (res.allowed) {
          const dest = this.project.rooms.find((r) => r.id === targetId);
          entries.push(
            this.appendNarration('narrative', `Entered ${dest?.name ?? targetId}.`),
          );
        } else {
          entries.push(
            this.appendNarration('system', res.reason ?? `Cannot move to ${targetId}.`),
          );
        }
      }
    } else if (verb === 'speak' || verb === 'talk') {
      const targetId = strict.targetIds?.[0];
      const explicitDialogueId =
        typeof strict.parameters?.dialogueId === 'string'
          ? strict.parameters.dialogueId
          : undefined;
      const view = explicitDialogueId
        ? this.runtime.startDialogueById(explicitDialogueId, targetId)
        : targetId
          ? this.runtime.startDialogueForOccupant(targetId, fromRoomId)
          : null;
      if (view) {
        const line = view.lines.join(' ') || '…';
        entries.push(this.appendNarration('dialogue', line, view.speakerName));
        subtitle = { speaker: view.speakerName, text: line };
        impulseKind = 'npc_speech';
        impulseText = nativeAudioOutput
          ? `"${line}"`
          : `${view.speakerName} gestures warmly while speaking.`;
      } else {
        const room = this.getCurrentRoom();
        const occ = room?.occupants.find((o) => o.id === targetId || o.engineEntityId === targetId);
        const fallback = occ?.greetingDialogue?.trim() || `${occ?.name ?? targetId ?? 'They'} remain silent.`;
        entries.push(this.appendNarration('dialogue', fallback, occ?.name));
        if (occ) subtitle = { speaker: occ.name, text: fallback };
      }
    } else if (verb === 'choose') {
      const choiceId =
        typeof strict.parameters?.choiceId === 'string' ? strict.parameters.choiceId : undefined;
      const choiceIndex =
        typeof strict.parameters?.choiceIndex === 'number'
          ? strict.parameters.choiceIndex
          : undefined;
      const step = this.runtime.chooseDialogueOption(choiceId ?? choiceIndex ?? 0);
      if (step.checkOutcome) {
        entries.push(this.appendNarration('system', step.checkOutcome.summary));
      }
      if (step.flagsChanged.length > 0) {
        entries.push(
          this.appendNarration('system', `Recorded flag(s): ${step.flagsChanged.join(', ')}.`),
        );
      }
      if (step.dialogue) {
        const line = step.dialogue.lines.join(' ') || '…';
        entries.push(this.appendNarration('dialogue', line, step.dialogue.speakerName));
        subtitle = { speaker: step.dialogue.speakerName, text: line };
        impulseKind = 'npc_speech';
        impulseText = nativeAudioOutput
          ? `"${line}"`
          : `${step.dialogue.speakerName} responds calmly.`;
      } else if (step.rejectedReason) {
        entries.push(this.appendNarration('system', step.rejectedReason));
      }
    } else if (verb === 'continue') {
      const step = this.runtime.continueDialogue();
      if (step.dialogue) {
        const line = step.dialogue.lines.join(' ') || '…';
        entries.push(this.appendNarration('dialogue', line, step.dialogue.speakerName));
        subtitle = { speaker: step.dialogue.speakerName, text: line };
      }
    } else if (verb === 'close-dialogue') {
      this.runtime.closeDialogue();
    } else if (verb === 'inspect' || verb === 'look' || verb === 'use' || verb === 'interact') {
      const room = this.getCurrentRoom();
      const targetId = strict.targetIds?.[0];
      const ia = targetId
        ? room?.interactables.find((i) => i.id === targetId)
        : room?.interactables[0];
      if (room && ia) {
        const res = this.runtime.inspectHotspot(room.id, ia);
        if (res.blocked) {
          entries.push(this.appendNarration('system', res.blockedReason ?? res.body));
        } else {
          if (res.checkOutcome) {
            entries.push(this.appendNarration('system', res.checkOutcome.summary));
          }
          entries.push(this.appendNarration('narrative', `${res.title}: ${res.body}`));
          if (res.flagsChanged.length > 0) {
            entries.push(
              this.appendNarration('system', `Recorded flag(s): ${res.flagsChanged.join(', ')}.`),
            );
          }
          if (res.openDialogueId) {
            const dlgView = this.runtime.startDialogueById(res.openDialogueId);
            if (dlgView) {
              const line = dlgView.lines.join(' ') || '…';
              entries.push(this.appendNarration('dialogue', line, dlgView.speakerName));
              subtitle = { speaker: dlgView.speakerName, text: line };
            }
          }
          impulseText = ia.impulsePrompt ?? `You examine ${ia.name}.`;
        }
      } else {
        this.runtime.advanceTurn(1);
        entries.push(
          this.appendNarration(
            'narrative',
            room?.povOpeningClause || 'You take in your surroundings.',
          ),
        );
      }
    } else {
      this.runtime.advanceTurn(1);
      entries.push(this.appendNarration('system', `Executed "${strict.verb}".`));
    }

    return {
      state: this.getState(),
      visualBeat: this.buildBeat({
        fromRoomId,
        narrationEntries: entries,
        impulseText,
        impulseKind,
        subtitle,
      }),
    };
  }

  advance(
    rounds = 1,
    _nativeAudioOutput = false,
  ): { state: RpgSessionState; visualBeat: RpgVisualBeat } {
    const fromRoomId = this.runtime.locationId;
    this.runtime.advanceTurn(rounds);
    const entry = this.appendNarration('system', `Advanced simulation to tick #${this.runtime.tick}.`);
    return {
      state: this.getState(),
      visualBeat: this.buildBeat({ fromRoomId, narrationEntries: [entry] }),
    };
  }

  save(): { serialized: string; tick: number } {
    const { json } = this.runtime.exportSnapshot({
      position: [0, 1.65, 0],
      yawDeg: 0,
      pitchDeg: 0,
    });
    return { serialized: json, tick: this.runtime.tick };
  }
}

export class InProcessRpgManager {
  private active: ActiveInProcessRpgSession | null = null;

  getActive(): ActiveInProcessRpgSession | null {
    return this.active;
  }

  start(params: {
    project: WalkWorldProject;
    seed?: number;
    startRoomId?: string;
  }): RpgSessionState {
    const playableProject = ensurePlayableRpgProject(params.project, params.seed);
    const runtime = CharterRpgSession.create(playableProject, {
      seed: params.seed,
      startRoomId: params.startRoomId,
    });
    if (!runtime) {
      throw new Error('Failed to boot in-process RPG runtime.');
    }
    const session = new ActiveInProcessRpgSession({
      sessionId: `ip-${randomUUID().slice(0, 8)}`,
      project: playableProject,
      runtime,
    });
    this.active = session;
    return session.getState();
  }

  stop(): void {
    this.active = null;
  }
}
