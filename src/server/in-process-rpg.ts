// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/in-process-rpg.ts
// In-process `@ai-rpg-engine` Studio Play Mode session manager (`$0.00`, zero external
// `../../ai-rpg-engine` git clone required). Uses the exact same browser-pure
// `CharterRpgSession` runtime as the lazy Web Player chunk.

import { randomUUID } from 'node:crypto';
import { computeRoomVisualKey, resolveRoomAnchor } from '../shared/anchor-resolver.js';
import { getConnectedExits } from '../shared/player-state.js';
import { CharterRpgSession, type MigratedRpgSnapshotResult } from '../shared/rpg-session.js';
import type {
  EncounterActionVerb,
  HotspotActionView,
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
import {
  SnapshotValidationError,
  decodeClipboardSaveCode,
  parseAndValidateRpgSnapshot,
} from '../shared/snapshot-codec.js';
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
  private activeHotspotPrompt: HotspotActionView | null = null;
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
    const inEncounter = this.runtime.hasActiveEncounter();

    for (const { exit, targetId, targetName } of getConnectedExits(this.project, roomId)) {
      const locked = isExitLocked(exit, flags);
      chips.push({
        verb: 'move',
        label: locked ? `${targetName} (Locked)` : targetName,
        group: 'move',
        targetIds: [targetId],
        available: !locked && !inEncounter,
        ...(inEncounter
          ? { reason: 'Finish or disengage from the encounter first.' }
          : locked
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
        const entityId = occ.engineEntityId ?? occ.id;
        const isDefeated = flags.has(`defeated:${entityId}`) || flags.has(`defeated:${occ.id}`);
        const isPacified = flags.has(`pacified:${entityId}`) || flags.has(`pacified:${occ.id}`);
        if (isDefeated && !isPacified) continue;

        const isActiveHostile = occ.role === 'hostile' && !isDefeated && !isPacified;
        const { dialogueId } = this.runtime.resolveOccupantDialogueId(roomId, occ.id);
        if (!isActiveHostile || dialogueId) {
          chips.push({
            verb: 'speak',
            label: `Speak: ${occ.name}`,
            group: 'interact',
            targetIds: [occ.id],
            available: !inEncounter,
          });
        }
        if (isActiveHostile) {
          chips.push({
            verb: 'confront',
            label: `Confront: ${occ.name}`,
            group: 'combat',
            targetIds: [entityId],
            available: !inEncounter,
          });
        }
      }
      for (const ia of room.interactables) {
        const locked = isInteractableLocked(ia, flags);
        if (locked) continue;
        chips.push({
          verb: 'inspect',
          label: `Inspect: ${ia.actionLabel?.trim() || ia.name}`,
          group: 'interact',
          targetIds: [ia.id],
          available: !inEncounter,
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
      inventoryView: this.runtime.getInventoryView(),
      questJournal: this.runtime.getQuestJournalView(),
      activeDialogue: this.runtime.getActiveDialogue(),
      activeHotspotPrompt: this.activeHotspotPrompt,
      lastSkillCheck: this.runtime.getLastSkillCheck(),
      propStates: this.runtime.getPropStates(),
      equipmentLoadout: this.runtime.getEquipmentLoadout(),
      activeEncounter: this.runtime.getEncounterState(),
      npcAttitudes: this.runtime.getAllNpcAttitudes(),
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
      this.activeHotspotPrompt = null;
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
      this.activeHotspotPrompt = null;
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
        const entityId = occ?.engineEntityId ?? occ?.id ?? targetId;
        const flags = this.runtime.getActiveFlags();
        const isActiveHostile = Boolean(
          occ?.role === 'hostile' &&
            entityId &&
            !flags.has(`defeated:${entityId}`) &&
            !flags.has(`pacified:${entityId}`),
        );
        if (isActiveHostile && entityId) {
          const enc = this.runtime.startEncounter({ roomId: fromRoomId, primaryTargetId: entityId });
          if (enc) {
            entries.push(
              this.appendNarration('combat', `Encounter started with ${occ?.name ?? entityId}.`),
            );
          }
        } else {
          const fallback =
            occ?.greetingDialogue?.trim() || `${occ?.name ?? targetId ?? 'They'} remain silent.`;
          entries.push(this.appendNarration('dialogue', fallback, occ?.name));
          if (occ) subtitle = { speaker: occ.name, text: fallback };
        }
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
    } else if (verb === 'close-prop-prompt') {
      this.activeHotspotPrompt = null;
    } else if (verb === 'use-item') {
      const itemId = strict.toolId ?? strict.targetIds?.[0] ?? '';
      const useRes = this.runtime.useInventoryItem(itemId);
      entries.push(
        this.appendNarration(useRes.ok ? 'narrative' : 'system', useRes.message),
      );
      if (useRes.flagsChanged.length > 0) {
        entries.push(
          this.appendNarration('system', `Recorded flag(s): ${useRes.flagsChanged.join(', ')}.`),
        );
      }
    } else if (verb === 'equip') {
      const itemId = strict.toolId ?? strict.targetIds?.[0] ?? '';
      const eqRes = this.runtime.equipItem(itemId);
      entries.push(this.appendNarration(eqRes.ok ? 'narrative' : 'system', eqRes.message));
    } else if (verb === 'unequip') {
      const slotOrItem = strict.toolId ?? strict.targetIds?.[0] ?? '';
      const unRes = this.runtime.unequipItem(slotOrItem);
      entries.push(this.appendNarration(unRes.ok ? 'narrative' : 'system', unRes.message));
    } else if (verb === 'confront' || verb === 'start-encounter') {
      this.activeHotspotPrompt = null;
      const targetId = strict.targetIds?.[0];
      const enc = this.runtime.startEncounter({
        roomId: fromRoomId,
        ...(targetId ? { primaryTargetId: targetId } : {}),
      });
      if (enc) {
        const msg = enc.recentLog[enc.recentLog.length - 1] ?? 'Encounter started.';
        entries.push(this.appendNarration('combat', msg));
      } else {
        entries.push(this.appendNarration('system', 'No active hostiles to confront in this room.'));
      }
    } else if (
      verb === 'attack' ||
      verb === 'guard' ||
      verb === 'brace' ||
      verb === 'reposition' ||
      verb === 'disengage' ||
      verb === 'encounter-use'
    ) {
      const encVerb: EncounterActionVerb = verb === 'encounter-use' ? 'use' : verb;
      const res = this.runtime.submitEncounterAction(encVerb, {
        ...(strict.targetIds?.[0] ? { targetId: strict.targetIds[0] } : {}),
        ...(strict.toolId ? { itemId: strict.toolId } : {}),
      });
      if (!res.ok) {
        entries.push(this.appendNarration('system', res.reason ?? 'Encounter action rejected.'));
      } else {
        for (const ev of res.events) {
          entries.push(this.appendNarration('combat', ev.summary));
        }
        if (res.lootGranted.length > 0) {
          entries.push(this.appendNarration('system', `Loot: ${res.lootGranted.join(', ')}.`));
        }
        if (res.flagsChanged.length > 0) {
          entries.push(
            this.appendNarration('system', `Recorded flag(s): ${res.flagsChanged.join(', ')}.`),
          );
        }
      }
    } else if (verb === 'rewind-encounter') {
      const res = this.runtime.rewindBeforeEncounter();
      entries.push(
        this.appendNarration(
          res.ok ? 'system' : 'system',
          res.ok
            ? 'Rewound before the encounter with supplies restored.'
            : (res.reason ?? 'No pre-encounter snapshot available.'),
        ),
      );
    } else if (verb === 'press-on-wounded') {
      const res = this.runtime.pressOnWounded();
      entries.push(
        this.appendNarration('system', `Pressed on wounded (${res.hp}/${res.maxHp} HP).`),
      );
    } else if (verb === 'prop-transition') {
      const room = this.getCurrentRoom();
      const targetId = strict.targetIds?.[0];
      const transitionId =
        typeof strict.parameters?.transitionId === 'string' ? strict.parameters.transitionId : '';
      const ia = targetId ? room?.interactables.find((i) => i.id === targetId) : undefined;
      if (room && ia && transitionId) {
        const res = this.runtime.executeHotspotTransition(room.id, ia, transitionId);
        if (res.blocked) {
          entries.push(this.appendNarration('system', res.blockedReason ?? res.body));
          this.activeHotspotPrompt = this.runtime.getHotspotActionView(room.id, ia);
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
          if (res.itemsGranted.length > 0) {
            entries.push(
              this.appendNarration('system', `Received: ${res.itemsGranted.join(', ')}.`),
            );
          }
          const failedInPlace = Boolean(
            res.checkOutcome && !res.checkOutcome.passed && !res.propStateChanged,
          );
          this.activeHotspotPrompt = failedInPlace
            ? this.runtime.getHotspotActionView(room.id, ia)
            : null;
          impulseText = ia.impulsePrompt ?? `You interact with ${ia.name}.`;
        }
      } else {
        this.activeHotspotPrompt = null;
        entries.push(this.appendNarration('system', 'Prop transition target not found.'));
      }
    } else if (verb === 'inspect' || verb === 'look' || verb === 'use' || verb === 'interact') {
      const room = this.getCurrentRoom();
      const targetId = strict.targetIds?.[0];
      const ia = targetId
        ? room?.interactables.find((i) => i.id === targetId)
        : room?.interactables[0];
      if (room && ia) {
        const actionView = this.runtime.getHotspotActionView(room.id, ia);
        if (actionView.requiresChoiceModal) {
          this.activeHotspotPrompt = actionView;
          entries.push(this.appendNarration('narrative', `${actionView.title}: ${actionView.inspectText}`));
        } else {
          this.activeHotspotPrompt = null;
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

  async save(): Promise<{ serialized: string; clipboardCode: string; tick: number }> {
    const pose = {
      position: [0, 1.65, 0] as [number, number, number],
      yawDeg: 0,
      pitchDeg: 0,
    };
    const { json } = this.runtime.exportSnapshot(pose);
    const clipboardCode = await this.runtime.exportClipboardCode(pose);
    return { serialized: json, clipboardCode, tick: this.runtime.tick };
  }

  async load(params: {
    rawJson?: string;
    clipboardCode?: string;
    migrate?: boolean;
  }): Promise<
    | {
        ok: true;
        state: RpgSessionState;
        visualBeat: RpgVisualBeat;
        migrated?: MigratedRpgSnapshotResult['migrated'];
      }
    | {
        ok: false;
        status: number;
        code: string;
        message: string;
        backupJson?: string;
        savedPackHash?: string;
      }
  > {
    const fromRoomId = this.runtime.locationId;
    const rawJson = params.rawJson?.trim();
    const clipboardCode = params.clipboardCode?.trim();
    if (!rawJson && !clipboardCode) {
      return {
        ok: false,
        status: 400,
        code: 'SNAPSHOT_INVALID_JSON',
        message: 'Provide rawJson or clipboardCode to load a checkpoint.',
      };
    }

    try {
      if (params.migrate) {
        const res = clipboardCode
          ? await this.runtime.migrateClipboardCode(clipboardCode)
          : this.runtime.migrateSnapshotJson(rawJson!);
        this.activeHotspotPrompt = null;
        const entry = this.appendNarration(
          'system',
          `Migrated save from older world build (${res.migrated.flagsKept.length} flags, ${res.migrated.itemsKept.length} items, ${res.migrated.propsKept.length} props kept).`,
        );
        return {
          ok: true,
          state: this.getState(),
          visualBeat: this.buildBeat({ fromRoomId, narrationEntries: [entry] }),
          migrated: res.migrated,
        };
      }

      const res = clipboardCode
        ? await this.runtime.importClipboardCode(clipboardCode)
        : this.runtime.importSnapshotJson(rawJson!);
      this.activeHotspotPrompt = null;
      const roomName =
        this.project.rooms.find((r) => r.id === res.snapshot.roomId)?.name ?? res.snapshot.roomId;
      const entry = this.appendNarration(
        'system',
        `Loaded checkpoint in ${roomName} (hash ${res.snapshot.stateHash.slice(0, 8)}).`,
      );
      return {
        ok: true,
        state: this.getState(),
        visualBeat: this.buildBeat({ fromRoomId, narrationEntries: [entry] }),
      };
    } catch (err) {
      if (err instanceof SnapshotValidationError && err.code === 'SNAPSHOT_PACK_MISMATCH') {
        try {
          const peek = clipboardCode
            ? await decodeClipboardSaveCode(clipboardCode, {
                expectedWorldId: this.runtime.compiled.worldId,
                verifyStateHash: true,
              })
            : parseAndValidateRpgSnapshot(rawJson!, {
                expectedWorldId: this.runtime.compiled.worldId,
                verifyStateHash: true,
              });
          return {
            ok: false,
            status: 409,
            code: 'SNAPSHOT_PACK_MISMATCH',
            message: err.message,
            backupJson: rawJson ?? JSON.stringify(peek.snapshot),
            savedPackHash: peek.snapshot.contentPackHash,
          };
        } catch (peekErr) {
          return {
            ok: false,
            status: 400,
            code: peekErr instanceof SnapshotValidationError ? peekErr.code : 'SNAPSHOT_INVALID_JSON',
            message: peekErr instanceof Error ? peekErr.message : String(peekErr),
          };
        }
      }
      return {
        ok: false,
        status: 400,
        code: err instanceof SnapshotValidationError ? err.code : 'SNAPSHOT_INVALID_JSON',
        message: err instanceof Error ? err.message : String(err),
      };
    }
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
