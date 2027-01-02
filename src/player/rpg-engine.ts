// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/player/rpg-engine.ts
// Lazy-loaded standalone Web Player RPG runtime chunk (`dist/player/assets/rpg-engine-*.js`).
// Dynamically imported ONLY when `project.rpg && project.rpg.enabled !== false`.
// Pure walkthrough exports (`compileContentPack(project) === null`) omit this chunk completely.

import { validatePlayerContentPack, type CompiledCharterRpgPack } from '../shared/rpg-compile.js';
import {
  CharterRpgSession,
  type HotspotInspectResult,
  type MigratedRpgSnapshotResult,
  type RoomMoveResult,
} from '../shared/rpg-session.js';
import type {
  ActiveDialogueView,
  EncounterActionVerb,
  EncounterStateView,
  EquipActionResult,
  SkillCheckOutcome,
} from '../shared/rpg-types.js';
import type { RoomInteractable, WalkWorldProject } from '../shared/schema.js';
import {
  SnapshotValidationError,
  decodeClipboardSaveCode,
  parseAndValidateRpgSnapshot,
  type CharterRpgSnapshotPose,
  type CharterRpgSnapshotV1,
  type ParsedRpgSnapshotResult,
  type ValidateRpgSnapshotOptions,
} from '../shared/snapshot-codec.js';
import { hasWalkGridLineOfSight, type DecodedWalkGrid } from '../shared/walk-grid-runtime.js';
import { DialogueDrawerController, type DialogueDrawerMeta } from './dialogue-drawer.js';
import { EncounterHudController } from './encounter-hud.js';
import { RpgAudioController, type DuckableAudioBusHost } from './rpg-audio.js';
import {
  InventoryDrawerController,
  PropChoiceDrawerController,
  QuestJournalDrawerController,
  SavesDrawerController,
  type PendingExternalMismatch,
} from './rpg-drawers.js';
import {
  SaveSlotManager,
  type SaveSlotId,
  type SaveSlotStorageEnv,
} from './save-slot-manager.js';
import {
  matchesCharShortcut,
  toRelativeAssetUrl,
  type SingleKeyShortcutMode,
} from '../shared/player-state.js';
import {
  VoiceStemPlayer,
  type VoiceAudioBusHost,
} from './voice-stem-player.js';

export interface SnapshotHydrationRequest {
  roomId: string;
  overridePose: CharterRpgSnapshotPose;
  inspectedHotspots?: string[];
  skipRpgEnterZone: true;
  skipAutosave: true;
  narration?: string;
}

export interface LazyPlayerRpgHostCallbacks {
  onStateChanged(narration?: string): void;
  onPlayChime(): void;
  onLockedNotice?(label: string, reason?: string): void;
  onShowLore?(title: string, body: string, note?: string): void;
  onCloseOverlays?(): void;
  onModalChange?(open: boolean): void;
  onUnlockPointer?(): void;
  onFrameYawToward?(targetPos: readonly [number, number, number]): void;
  onSnapToPose?(pose: CharterRpgSnapshotPose): void;
  onNavigateRoom?(roomId: string, narration?: string): Promise<void> | void;
  getCurrentPose?(): CharterRpgSnapshotPose;
  getInspectedHotspots?(): string[];
  onApplySnapshot?(req: SnapshotHydrationRequest): Promise<void> | void;
}

export interface RoomEnteredSpatialContext {
  fromRoomId?: string;
  entryPose: CharterRpgSnapshotPose;
  skipEngageOnEntry?: boolean;
}

export interface LazyPlayerRpgController {
  readonly session: CharterRpgSession;
  readonly savePersistence: 'ephemeral' | 'opt-in-browser';
  readonly saveManager: SaveSlotManager;
  readonly voicePlayer: VoiceStemPlayer;
  readonly audioController: RpgAudioController;
  isDialogueOpen(): boolean;
  isEncounterOpen(): boolean;
  isAnyDrawerOpen(): boolean;
  closeAllDrawers(restoreFocus?: boolean): void;
  setAudioMutedState?(muted: boolean): void;
  playVoiceStem(stemId: string): Promise<boolean>;
  stopVoice(): void;
  getActiveFlags(): Set<string>;
  getPropStates(): Record<string, string>;
  getStateHash(): string;
  handleOccupantInteract(roomId: string, occupantId: string): boolean;
  openOccupantDialogue(roomId: string, occupantId: string): boolean;
  openDialogueById(dialogueId: string, speakerId?: string): boolean;
  startEncounter(options?: { roomId?: string; primaryTargetId?: string }): EncounterStateView | null;
  equipItem(itemId: string): EquipActionResult;
  unequipItem(slotOrItemId: string): EquipActionResult;
  onRoomEntered(roomId: string, ctx: RoomEnteredSpatialContext): void;
  tickSpatialFrame(
    nowMs: number,
    cameraPos: readonly [number, number, number],
    walkGrid: DecodedWalkGrid | null,
  ): void;
  openInventoryDrawer(statusMessage?: string): void;
  openQuestsDrawer(): void;
  openSavesDrawer(feedbackMessage?: string, feedbackTone?: 'info' | 'warn' | 'error'): Promise<void>;
  handleHotspotInteract(roomId: string, ia: RoomInteractable): boolean;
  inspectHotspot(roomId: string, ia: RoomInteractable): HotspotInspectResult;
  moveToRoom(targetRoomId: string, skipAutosave?: boolean): RoomMoveResult;
  handleKeyDown(ev: KeyboardEvent): boolean;
  resetWorld(): void;
  exportSnapshotJson(pose: CharterRpgSnapshotPose, inspectedHotspots?: readonly string[]): string;
  importSnapshotJson(
    rawJson: string,
    options?: Omit<ValidateRpgSnapshotOptions, 'expectedWorldId' | 'expectedContentPackHash' | 'validRoomIds'>,
  ): ParsedRpgSnapshotResult;
  migrateSnapshotJson(
    rawJson: string,
    options?: Omit<ValidateRpgSnapshotOptions, 'expectedWorldId' | 'expectedContentPackHash' | 'validRoomIds'>,
  ): MigratedRpgSnapshotResult;
  exportClipboardCode(
    pose: CharterRpgSnapshotPose,
    inspectedHotspots?: readonly string[],
  ): Promise<string>;
  importClipboardCode(
    rawCode: string,
    options?: Omit<ValidateRpgSnapshotOptions, 'expectedWorldId' | 'expectedContentPackHash' | 'validRoomIds'>,
  ): Promise<ParsedRpgSnapshotResult>;
  saveToOptInBrowserSlot(
    slot: string,
    pose: CharterRpgSnapshotPose,
    inspectedHotspots?: readonly string[],
  ): boolean;
  loadFromOptInBrowserSlot(
    slot: string,
    options?: Omit<ValidateRpgSnapshotOptions, 'expectedWorldId' | 'expectedContentPackHash' | 'validRoomIds'>,
  ): ParsedRpgSnapshotResult | null;
  dispose(): void;
}

const DEFAULT_POSE: CharterRpgSnapshotPose = {
  position: [0, 1.65, 0],
  yawDeg: 0,
  pitchDeg: 0,
};

function triggerJsonDownload(rawJson: string, filename: string): void {
  try {
    const blob = new Blob([rawJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    // ignore in headless/non-download environments
  }
}

function formatHotspotNote(res: HotspotInspectResult, session: CharterRpgSession): string | undefined {
  const parts: string[] = [];
  if (res.checkOutcome) parts.push(res.checkOutcome.summary);
  if (res.flagsChanged.length > 0) {
    parts.push(`Discovery recorded (${res.flagsChanged.join(', ')}) — check doorways for newly unlocked paths.`);
  }
  if (res.itemsGranted.length > 0) {
    const labels = res.itemsGranted.map((id) => session.compiled.itemCatalog[id]?.name ?? id);
    parts.push(`Received: ${labels.join(', ')}.`);
  }
  if (res.itemsConsumed.length > 0) {
    const labels = res.itemsConsumed.map((id) => session.compiled.itemCatalog[id]?.name ?? id);
    parts.push(`Used: ${labels.join(', ')}.`);
  }
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

export async function createLazyPlayerRpgController(params: {
  project: WalkWorldProject;
  startRoomId?: string;
  compiledPack?: CompiledCharterRpgPack;
  contentPackUrl?: string;
  mountParent: HTMLElement;
  topbarEl?: HTMLElement | null;
  fallbackFocusEl?: HTMLElement | null;
  audioBus?: DuckableAudioBusHost | null;
  storageEnv?: SaveSlotStorageEnv;
  probeTimeoutMs?: number;
  autosaveDebounceMs?: number;
  getShortcutMode?: () => SingleKeyShortcutMode;
  callbacks: LazyPlayerRpgHostCallbacks;
}): Promise<LazyPlayerRpgController | null> {
  let compiledPack = params.compiledPack;
  if (!compiledPack && params.contentPackUrl && typeof fetch === 'function') {
    try {
      const packRes = await fetch(params.contentPackUrl);
      if (packRes.ok) {
        const candidate = validatePlayerContentPack(await packRes.json(), params.project.id);
        const rpgCfg = params.project.rpg;
        const matchesProject =
          candidate.startingRoomId === params.project.startingRoomId &&
          (!rpgCfg ||
            ((rpgCfg.savePersistence === undefined || candidate.savePersistence === rpgCfg.savePersistence) &&
              (rpgCfg.seed === undefined || candidate.seed === rpgCfg.seed) &&
              (rpgCfg.rulesetId === undefined || candidate.rulesetId === rpgCfg.rulesetId) &&
              (rpgCfg.playerName === undefined || candidate.playerName === rpgCfg.playerName)));
        if (matchesProject) {
          compiledPack = candidate;
        }
      }
    } catch {
      // Gracefully fall back to in-browser compileContentPack(project) inside CharterRpgSession.create
      compiledPack = undefined;
    }
  }

  const initialSession = CharterRpgSession.create(params.project, {
    startRoomId: params.startRoomId,
    compiledPack,
  });
  if (!initialSession) return null;

  let session = initialSession;
  let lastQuestSignature = '';
  let pendingExternalMismatch: PendingExternalMismatch | null = null;
  let lastClipboardCode: string | undefined;
  let hasSavedSlotsFlag = false;
  let lastEntryPose: CharterRpgSnapshotPose | null = null;
  let previousRoomId: string | null = null;
  let suppressedEngageOnEntryRoomId: string | null = null;
  let lastAggroTickMs = -Infinity;
  let yawFrameRafId = 0;
  const trucedHostileIds = new Set<string>();

  const cancelYawFraming = (): void => {
    if (yawFrameRafId !== 0 && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(yawFrameRafId);
      yawFrameRafId = 0;
    }
  };

  const runYawFrameToward = (targetPos: readonly [number, number, number]): void => {
    if (params.callbacks.onFrameYawToward) {
      params.callbacks.onFrameYawToward(targetPos);
      return;
    }
    if (!params.callbacks.onSnapToPose || !params.callbacks.getCurrentPose) return;
    cancelYawFraming();
    const pose = params.callbacks.getCurrentPose();
    const dx = targetPos[0] - pose.position[0];
    const dz = targetPos[2] - pose.position[2];
    if (Math.hypot(dx, dz) < 0.05) return;
    const targetYawDeg = (Math.atan2(-dx, -dz) * 180) / Math.PI;
    const deltaYawDeg = (((targetYawDeg - pose.yawDeg) % 360) + 540) % 360 - 180;
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      params.callbacks.onSnapToPose({
        position: [...pose.position],
        yawDeg: pose.yawDeg + deltaYawDeg,
        pitchDeg: pose.pitchDeg,
      });
      return;
    }
    const startMs = performance.now();
    const step = (ts: number) => {
      const t = Math.min(1, Math.max(0, (ts - startMs) / 220));
      const smooth = t * t * (3 - 2 * t);
      params.callbacks.onSnapToPose?.({
        position: [...pose.position],
        yawDeg: pose.yawDeg + deltaYawDeg * smooth,
        pitchDeg: pose.pitchDeg,
      });
      if (t < 1) {
        yawFrameRafId = window.requestAnimationFrame(step);
      } else {
        yawFrameRafId = 0;
      }
    };
    yawFrameRafId = window.requestAnimationFrame(step);
  };

  const audioController = new RpgAudioController({
    audioBus: params.audioBus ?? null,
  });

  const roomNamesById = new Map<string, string>(
    params.project.rooms.map((r) => [r.id, r.name]),
  );

  const computeQuestSignature = (): string =>
    session
      .getQuestJournalView()
      .map((q) => `${q.questId}:${q.status}:${q.currentStageId}`)
      .join('|');
  lastQuestSignature = computeQuestSignature();

  const getPose = (): CharterRpgSnapshotPose =>
    params.callbacks.getCurrentPose?.() ?? { ...DEFAULT_POSE };
  const getHotspots = (): string[] | undefined => params.callbacks.getInspectedHotspots?.();
  const getPlayerTags = (): string[] => {
    const p = session.getEngine().store.state.entities[session.playerId];
    return Array.isArray(p?.tags) ? [...p.tags] : [];
  };

  const isEntityActiveHostile = (entityId: string): boolean => {
    const meta = session.compiled.occupantCombatMeta[entityId];
    if (!meta || meta.role !== 'hostile') return false;
    if (session.hasFlag(`defeated:${entityId}`) || session.hasFlag(`pacified:${entityId}`)) {
      return false;
    }
    const ent = session.getEngine().store.state.entities[entityId];
    if (!ent) return false;
    if ((ent.resources.hp ?? 0) <= 0) return false;
    return !ent.tags.includes('pacified');
  };

  const findHostileAnchorPos = (
    roomId: string,
    entityId?: string,
  ): readonly [number, number, number] | null => {
    const room = params.project.rooms.find((r) => r.id === roomId);
    const anchors = room?.neural.bakedSplat?.occupantAnchors;
    if (!room || !anchors) return null;
    const occ = entityId
      ? room.occupants.find((o) => o.engineEntityId === entityId || o.id === entityId)
      : room.occupants.find((o) => isEntityActiveHostile(o.engineEntityId ?? o.id));
    if (!occ) return null;
    const anchor = anchors[occ.id];
    return anchor ? anchor.position : null;
  };

  const buildDialogueMeta = (view: ActiveDialogueView | null): DialogueDrawerMeta | undefined => {
    if (!view?.speakerId) return undefined;
    const ent = session.getEngine().store.state.entities[view.speakerId];
    if (!ent || view.speakerId === session.playerId) return undefined;
    return {
      attitude: session.getNpcAttitude(view.speakerId),
      canConfrontHostile: isEntityActiveHostile(view.speakerId),
    };
  };

  const saveManager = new SaveSlotManager({
    worldId: session.compiled.worldId,
    contentPackHash: session.compiled.contentPackHash,
    runtimeContractHash: session.compiled.runtimeContractHash,
    savePersistence: session.compiled.savePersistence,
    env: params.storageEnv,
    probeTimeoutMs: params.probeTimeoutMs,
    autosaveDebounceMs: params.autosaveDebounceMs,
    onTierChanged: () => {
      void saveManager.listSlots(roomNamesById).then((slots) => {
        hasSavedSlotsFlag = slots.some((s) => !s.empty);
      });
      if (savesDrawer?.isOpen()) {
        void renderSavesDrawer(false);
      }
    },
  });

  const scheduleAutosaveNow = (): void => {
    if (session.hasActiveEncounter()) return;
    saveManager.scheduleAutosave(() => {
      if (session.hasActiveEncounter()) return null;
      try {
        return session.exportSnapshot(getPose(), getHotspots()).json;
      } catch {
        return null;
      }
    });
  };

  const flushPreEncounterAutosave = (preSerializedJson?: string): void => {
    saveManager.cancelPendingAutosave();
    if (session.compiled.savePersistence !== 'opt-in-browser') return;
    try {
      const json = preSerializedJson ?? session.exportSnapshot(getPose(), getHotspots()).json;
      void saveManager.writeSlotRaw('autosave', json).then((res) => {
        if (res.ok) hasSavedSlotsFlag = true;
      });
    } catch {
      // ignore if snapshot export fails
    }
  };

  const checkQuestProgressChanged = (): boolean => {
    const nextSig = computeQuestSignature();
    if (nextSig !== lastQuestSignature) {
      lastQuestSignature = nextSig;
      audioController.playCue('quest.advanced');
      return true;
    }
    return false;
  };

  // Dynamic RPG topbar buttons (mounted ONLY in RPG-enabled worlds; 0 B on pure walkthroughs)
  let bagBtn: HTMLButtonElement | null = null;
  let questsBtn: HTMLButtonElement | null = null;
  let savesBtn: HTMLButtonElement | null = null;

  const isAnyDrawerOpen = (): boolean =>
    encounterHud.isOpen() ||
    session.hasActiveEncounter() ||
    dialogueDrawer.isOpen() ||
    bagDrawer.isOpen() ||
    questsDrawer.isOpen() ||
    propDrawer.isOpen() ||
    savesDrawer.isOpen();

  const updateTopbarBadges = (): void => {
    const invCount = session.getInventory().length;
    const activeQuests = session.getQuestJournalView().filter((q) => q.status === 'active').length;
    const encounterLocked = session.hasActiveEncounter() || encounterHud.isOpen();
    if (bagBtn) {
      bagBtn.textContent = invCount > 0 ? `Bag (I) · ${invCount}` : 'Bag (I)';
      bagBtn.setAttribute('aria-expanded', String(bagDrawer.isOpen()));
      bagBtn.disabled = encounterLocked;
    }
    if (questsBtn) {
      questsBtn.textContent = activeQuests > 0 ? `Quests (J) · ${activeQuests}` : 'Quests (J)';
      questsBtn.setAttribute('aria-expanded', String(questsDrawer.isOpen()));
      questsBtn.disabled = encounterLocked;
    }
    if (savesBtn) {
      savesBtn.setAttribute('aria-expanded', String(savesDrawer.isOpen()));
      savesBtn.disabled = session.hasActiveEncounter();
    }
    params.callbacks.onModalChange?.(isAnyDrawerOpen());
  };

  const finishClose = (closeFn: () => void): void => {
    params.callbacks.onModalChange?.(false);
    closeFn();
    updateTopbarBadges();
  };

  const closeAllDrawers = (restoreFocus = true): void => {
    if (restoreFocus && !encounterHud.isOpen() && !session.hasActiveEncounter()) {
      params.callbacks.onModalChange?.(false);
    }
    if (dialogueDrawer.isOpen()) {
      session.closeDialogue();
      dialogueDrawer.close();
    }
    voicePlayer.stop();
    bagDrawer.close(restoreFocus);
    questsDrawer.close(restoreFocus);
    propDrawer.close(restoreFocus);
    savesDrawer.close(restoreFocus);
    updateTopbarBadges();
  };

  const prepareOpenDrawer = (): void => {
    closeAllDrawers(false);
    params.callbacks.onCloseOverlays?.();
  };

  const getUsableEncounterConsumables = () =>
    session.getInventoryView().filter((item) => Boolean(item.usable?.canUseHere));

  const applyRetreatOrWoundedExit = (roomId: string, narration: string): void => {
    const roomHostiles = Object.values(session.compiled.occupantCombatMeta).filter(
      (m) => m.roomId === roomId && isEntityActiveHostile(m.entityId),
    );
    for (const m of roomHostiles) {
      trucedHostileIds.add(m.entityId);
    }
    const hadEngageOnEntry = roomHostiles.some((m) => m.engageOnEntry);
    if (
      hadEngageOnEntry &&
      previousRoomId &&
      previousRoomId !== roomId &&
      params.callbacks.onNavigateRoom
    ) {
      void params.callbacks.onNavigateRoom(previousRoomId, narration);
      return;
    }
    if (hadEngageOnEntry) {
      suppressedEngageOnEntryRoomId = roomId;
    }
    if (lastEntryPose) {
      cancelYawFraming();
      params.callbacks.onSnapToPose?.(lastEntryPose);
    }
    params.callbacks.onStateChanged(narration);
  };

  const openActiveEncounterHud = (options?: {
    roomId?: string;
    primaryTargetId?: string;
    summaryText?: string;
  }): EncounterStateView | null => {
    const enc = session.getEncounterState();
    if (!enc) return null;
    closeAllDrawers(false);
    params.callbacks.onCloseOverlays?.();
    params.callbacks.onUnlockPointer?.();

    const targetPos = findHostileAnchorPos(enc.roomId, options?.primaryTargetId);
    if (targetPos) {
      runYawFrameToward(targetPos);
    }

    const summaryText =
      options?.summaryText ||
      enc.recentLog[enc.recentLog.length - 1] ||
      'Encounter started — choose your action.';

    encounterHud.render({
      encounter: enc,
      loadout: session.getEquipmentLoadout(),
      consumables: getUsableEncounterConsumables(),
      summaryText,
      hasSavedSlots: hasSavedSlotsFlag,
    });
    updateTopbarBadges();
    params.callbacks.onStateChanged(summaryText);
    return enc;
  };

  const beginEncounter = (options: {
    roomId?: string;
    primaryTargetId?: string;
  } = {}): EncounterStateView | null => {
    const roomId = options.roomId ?? session.locationId;
    if (session.hasActiveEncounter()) {
      return openActiveEncounterHud({ roomId, primaryTargetId: options.primaryTargetId });
    }
    flushPreEncounterAutosave();
    const started = session.startEncounter({
      roomId,
      primaryTargetId: options.primaryTargetId,
    });
    if (!started) return null;
    return openActiveEncounterHud({ roomId, primaryTargetId: options.primaryTargetId });
  };

  const handleEncounterAction = (
    verb: EncounterActionVerb,
    opts?: { targetId?: string; itemId?: string },
  ): void => {
    const prevHp = session.getPlayerVitals().hp ?? 0;
    const res = session.submitEncounterAction(verb, opts);
    if (!res.ok) {
      const enc = session.getEncounterState();
      if (enc) {
        encounterHud.render({
          encounter: enc,
          loadout: session.getEquipmentLoadout(),
          consumables: getUsableEncounterConsumables(),
          summaryText: res.reason ?? 'Action could not be performed.',
          hasSavedSlots: hasSavedSlotsFlag,
        });
      }
      return;
    }

    const roundLine =
      res.events.map((e) => e.summary).filter(Boolean).join(' ') ||
      res.encounter.recentLog[res.encounter.recentLog.length - 1] ||
      'Round resolved.';

    const presented = audioController.presentEncounterRound({
      sceneText: roundLine,
      events: res.events,
      soundCues: res.soundCues,
      stingCue: res.stingCue,
      outcome: res.outcome,
      playerId: session.playerId,
    });

    const summaryText = presented.plan.sceneText || roundLine;
    const tookDamage = res.encounter.player.hp < prevHp;

    if (res.outcome === 'retreat') {
      finishClose(() => encounterHud.close(true));
      applyRetreatOrWoundedExit(res.encounter.roomId, summaryText);
      scheduleAutosaveNow();
      return;
    }

    if (res.outcome === 'victory' || res.outcome === 'pacified') {
      checkQuestProgressChanged();
      encounterHud.render({
        encounter: res.encounter,
        loadout: session.getEquipmentLoadout(),
        consumables: getUsableEncounterConsumables(),
        summaryText,
        hasSavedSlots: hasSavedSlotsFlag,
        damageFlash: tookDamage,
        lootGranted: res.lootGranted.map((id) => session.compiled.itemCatalog[id]?.name ?? id),
        flagsChanged: res.flagsChanged,
      });
      updateTopbarBadges();
      params.callbacks.onStateChanged(summaryText);
      scheduleAutosaveNow();
      return;
    }

    if (res.outcome === 'defeat') {
      encounterHud.render({
        encounter: res.encounter,
        loadout: session.getEquipmentLoadout(),
        consumables: getUsableEncounterConsumables(),
        summaryText,
        hasSavedSlots: hasSavedSlotsFlag,
        damageFlash: tookDamage,
      });
      updateTopbarBadges();
      params.callbacks.onStateChanged(summaryText);
      return;
    }

    encounterHud.render({
      encounter: res.encounter,
      loadout: session.getEquipmentLoadout(),
      consumables: getUsableEncounterConsumables(),
      summaryText,
      hasSavedSlots: hasSavedSlotsFlag,
      damageFlash: tookDamage,
    });
    updateTopbarBadges();
    params.callbacks.onStateChanged(summaryText);
  };

  const isHostAudioMuted = () => params.audioBus?.isMuted() ?? true;
  const syncModalAudioMuteState = (muted: boolean): void => {
    encounterHud.setAudioMuted(muted);
    dialogueDrawer.setAudioMuted(muted);
  };
  const onToggleModalAudioMute = params.audioBus?.setMuted
    ? () => {
        const nextMuted = !params.audioBus!.isMuted();
        params.audioBus!.setMuted!(nextMuted);
        syncModalAudioMuteState(params.audioBus!.isMuted());
      }
    : undefined;

  const encounterHud = new EncounterHudController(
    params.mountParent,
    {
      onAction: (verb, opts) => handleEncounterAction(verb, opts),
      onRewind: () => {
        const roomId = session.locationId;
        const res = session.rewindBeforeEncounter();
        if (!res.ok) {
          const reason = res.reason ?? 'Could not rewind.';
          const enc = session.getEncounterState();
          if (enc) {
            encounterHud.render({
              encounter: enc,
              loadout: session.getEquipmentLoadout(),
              consumables: getUsableEncounterConsumables(),
              summaryText: reason,
              hasSavedSlots: hasSavedSlotsFlag,
            });
          }
          params.callbacks.onStateChanged(reason);
          return;
        }
        audioController.reset();
        lastQuestSignature = computeQuestSignature();
        finishClose(() => encounterHud.close(true));
        applyRetreatOrWoundedExit(
          roomId,
          'Rewound to moments before the encounter with your supplies intact.',
        );
      },
      onPressOnWounded: () => {
        const roomId = session.locationId;
        const res = session.pressOnWounded();
        finishClose(() => encounterHud.close(true));
        applyRetreatOrWoundedExit(
          roomId,
          `Pressed on wounded (${res.hp}/${res.maxHp} HP).`,
        );
        scheduleAutosaveNow();
      },
      onOpenLoadSave: () => {
        if (session.hasActiveEncounter()) {
          const msg = 'Finish or disengage from the encounter to save.';
          const enc = session.getEncounterState();
          if (enc) {
            encounterHud.render({
              encounter: enc,
              loadout: session.getEquipmentLoadout(),
              consumables: getUsableEncounterConsumables(),
              summaryText: msg,
              hasSavedSlots: hasSavedSlotsFlag,
            });
          }
          params.callbacks.onStateChanged(msg);
          return;
        }
        encounterHud.close(false);
        updateTopbarBadges();
        void controller.openSavesDrawer('Choose a save slot to restore.', 'info');
      },
      onContinueAfterVictory: () => {
        finishClose(() => encounterHud.close(true));
        params.callbacks.onStateChanged();
      },
      onToggleAudioMute: onToggleModalAudioMute,
      isAudioMuted: isHostAudioMuted,
    },
    params.fallbackFocusEl,
  );

  const syncAfterDialogue = (view: ActiveDialogueView | null, narration?: string): void => {
    const questChanged = checkQuestProgressChanged();
    if (!view) params.callbacks.onModalChange?.(false);
    dialogueDrawer.render(view, buildDialogueMeta(view));
    if (view?.voiceCueId && voicePlayer.hasStem(view.voiceCueId)) {
      voicePlayer.hideCaptionPill();
      dialogueDrawer.setVoiceState({ hasVoice: true, speaking: true });
      void voicePlayer.playStem(view.voiceCueId);
    } else {
      voicePlayer.stop();
      dialogueDrawer.setVoiceState({ hasVoice: false, speaking: false });
    }
    updateTopbarBadges();
    params.callbacks.onStateChanged(narration);
    if (questChanged || view === null) {
      scheduleAutosaveNow();
    }
  };

  const dialogueDrawer = new DialogueDrawerController(
    params.mountParent,
    {
      onChoose: (choiceId) => {
        let preChoiceJson: string | undefined;
        if (session.compiled.savePersistence === 'opt-in-browser') {
          try {
            preChoiceJson = session.exportSnapshot(getPose(), getHotspots()).json;
          } catch {
            // ignore
          }
        }
        const res = session.chooseDialogueOption(choiceId);
        params.callbacks.onPlayChime();
        const parts: string[] = [];
        if (res.checkOutcome) parts.push(res.checkOutcome.summary);
        if (res.dialogue?.lines[0]) {
          parts.push(`${res.dialogue.speakerName}: ${res.dialogue.lines[0]}`);
        }
        if (res.startEncounterTriggered) {
          checkQuestProgressChanged();
          flushPreEncounterAutosave(preChoiceJson);
          voicePlayer.stop();
          session.closeDialogue();
          dialogueDrawer.close();
          openActiveEncounterHud({
            roomId: res.startEncounterTriggered.roomId,
            primaryTargetId: res.startEncounterTriggered.targetId,
          });
          return;
        }
        syncAfterDialogue(res.dialogue, parts.join(' — ') || undefined);
      },
      onContinue: () => {
        const res = session.continueDialogue();
        params.callbacks.onPlayChime();
        syncAfterDialogue(
          res.dialogue,
          res.dialogue?.lines[0]
            ? `${res.dialogue.speakerName}: ${res.dialogue.lines[0]}`
            : undefined,
        );
      },
      onConfrontHostile: () => {
        const activeDlg = session.getActiveDialogue();
        const speakerId = activeDlg?.speakerId;
        voicePlayer.stop();
        session.closeDialogue();
        dialogueDrawer.close();
        beginEncounter({ roomId: session.locationId, primaryTargetId: speakerId });
      },
      onClose: () => {
        voicePlayer.stop();
        session.closeDialogue();
        finishClose(() => dialogueDrawer.close());
        checkQuestProgressChanged();
        params.callbacks.onStateChanged();
        scheduleAutosaveNow();
      },
      onReplayVoice: () => {
        void voicePlayer.replayCurrent();
      },
      onToggleAudioMute: onToggleModalAudioMute,
      isAudioMuted: isHostAudioMuted,
    },
    params.fallbackFocusEl,
  );

  const voicePlayer = new VoiceStemPlayer({
    stems: params.project.rpg?.voiceStems ?? [],
    resolveAssetUrl: toRelativeAssetUrl,
    audioBus: audioController.ducks.createVoiceHostAdapter() ?? params.audioBus ?? null,
    mountParent: params.mountParent,
    isDialogueDrawerOpen: () => dialogueDrawer.isOpen(),
    onStateChange: (st) => {
      if (dialogueDrawer.isOpen()) {
        const currentCue = session.getActiveDialogue()?.voiceCueId;
        dialogueDrawer.setVoiceState({
          hasVoice: Boolean(currentCue && voicePlayer.hasStem(currentCue)),
          speaking: st.speaking,
        });
      }
    },
  });

  const bagDrawer = new InventoryDrawerController(
    params.mountParent,
    {
      onUseItem: (itemId) => {
        const res = session.useInventoryItem(itemId);
        params.callbacks.onPlayChime();
        checkQuestProgressChanged();
        bagDrawer.render(
          session.getInventoryView(),
          res.message,
          session.getEquipmentLoadout(),
          getPlayerTags(),
        );
        updateTopbarBadges();
        params.callbacks.onStateChanged(res.message);
        if (res.ok) scheduleAutosaveNow();
      },
      onEquipItem: (itemId) => {
        const res = controller.equipItem(itemId);
        bagDrawer.render(
          session.getInventoryView(),
          res.message,
          res.loadout,
          getPlayerTags(),
        );
      },
      onUnequipSlot: (slotOrItemId) => {
        const res = controller.unequipItem(slotOrItemId);
        bagDrawer.render(
          session.getInventoryView(),
          res.message,
          res.loadout,
          getPlayerTags(),
        );
      },
      onClose: () => {
        finishClose(() => bagDrawer.close());
      },
    },
    params.fallbackFocusEl,
  );

  const questsDrawer = new QuestJournalDrawerController(
    params.mountParent,
    {
      onClose: () => {
        finishClose(() => questsDrawer.close());
      },
    },
    params.fallbackFocusEl,
  );

  const propDrawer = new PropChoiceDrawerController(
    params.mountParent,
    {
      resolveItemName: (itemId) => session.compiled.itemCatalog[itemId]?.name ?? itemId,
      onSelectTransition: (roomId, interactableId, transitionId) => {
        const room = params.project.rooms.find((r) => r.id === roomId);
        const ia = room?.interactables.find((i) => i.id === interactableId);
        if (!room || !ia) {
          finishClose(() => propDrawer.close());
          return;
        }
        const res = session.executeHotspotTransition(roomId, ia, transitionId);
        params.callbacks.onPlayChime();
        checkQuestProgressChanged();

        if (res.blocked) {
          const refreshed = session.getHotspotActionView(roomId, ia);
          propDrawer.render(refreshed, res.checkOutcome);
          updateTopbarBadges();
          params.callbacks.onStateChanged(res.blockedReason);
          return;
        }

        const failedInPlace = Boolean(res.checkOutcome && !res.checkOutcome.passed && !res.propStateChanged);
        if (failedInPlace) {
          const refreshed = session.getHotspotActionView(roomId, ia);
          propDrawer.render(refreshed, res.checkOutcome);
          updateTopbarBadges();
          params.callbacks.onStateChanged(`${res.title}: ${res.body}`);
          scheduleAutosaveNow();
          return;
        }

        finishClose(() => propDrawer.close());
        const note = formatHotspotNote(res, session);
        if (params.callbacks.onShowLore) {
          params.callbacks.onShowLore(res.title, res.body, note);
        } else {
          params.callbacks.onStateChanged(`${res.title}: ${res.body}`);
        }
        const barkStemId = [
          `${roomId}-${interactableId}`,
          `${roomId}:${interactableId}`,
          `prop-${interactableId}`,
          interactableId,
        ].find((cid) => voicePlayer.hasStem(cid));
        if (barkStemId) {
          void voicePlayer.playStem(barkStemId);
        }
        scheduleAutosaveNow();
      },
      onClose: () => {
        finishClose(() => propDrawer.close());
      },
    },
    params.fallbackFocusEl,
  );

  const applyHydratedSnapshot = async (
    snapshot: CharterRpgSnapshotV1,
    narration: string,
  ): Promise<void> => {
    saveManager.cancelPendingAutosave();
    audioController.reset();
    encounterHud.close(false);
    trucedHostileIds.clear();
    suppressedEngageOnEntryRoomId = null;
    lastQuestSignature = computeQuestSignature();
    pendingExternalMismatch = null;
    closeAllDrawers(true);
    updateTopbarBadges();
    if (params.callbacks.onApplySnapshot) {
      await params.callbacks.onApplySnapshot({
        roomId: snapshot.roomId,
        overridePose: snapshot.pose,
        inspectedHotspots: snapshot.inspectedHotspots ? [...snapshot.inspectedHotspots] : [],
        skipRpgEnterZone: true,
        skipAutosave: true,
        narration,
      });
    } else {
      params.callbacks.onStateChanged(narration);
    }
  };

  const renderSavesDrawer = async (
    focusDrawer = true,
    feedbackMessage?: string,
    feedbackTone: 'info' | 'warn' | 'error' = 'info',
  ): Promise<void> => {
    const slots = await saveManager.listSlots(roomNamesById);
    hasSavedSlotsFlag = slots.some((s) => !s.empty);
    savesDrawer.render(
      {
        tier: saveManager.getTier(),
        statusLabel: saveManager.getStatusLabel(),
        slots,
        feedbackMessage,
        feedbackTone,
        clipboardCode: lastClipboardCode,
        externalMismatch: pendingExternalMismatch,
      },
      focusDrawer,
    );
    updateTopbarBadges();
  };

  const resetAfterStateHydration = (): void => {
    saveManager.cancelPendingAutosave();
    audioController.reset();
    encounterHud.close(false);
    trucedHostileIds.clear();
    suppressedEngageOnEntryRoomId = null;
    lastQuestSignature = computeQuestSignature();
    closeAllDrawers(false);
    updateTopbarBadges();
    params.callbacks.onStateChanged();
  };

  const handleMismatchOrError = async (
    err: unknown,
    sourceLabel: string,
    getMismatch: () => Promise<{ rawJson: string; savedPackHash: string }>,
  ): Promise<void> => {
    if (err instanceof SnapshotValidationError && err.code === 'SNAPSHOT_PACK_MISMATCH') {
      try {
        const m = await getMismatch();
        pendingExternalMismatch = { sourceLabel, rawJson: m.rawJson, savedPackHash: m.savedPackHash };
        await renderSavesDrawer(
          false,
          'Updated World Version detected — choose Migrate Progress & Load or Download Backup.',
          'warn',
        );
        return;
      } catch (innerErr) {
        await renderSavesDrawer(
          false,
          innerErr instanceof Error ? innerErr.message : String(innerErr),
          'error',
        );
        return;
      }
    }
    await renderSavesDrawer(false, err instanceof Error ? err.message : String(err), 'error');
  };

  const handleLoadRawJson = async (rawJson: string, sourceLabel: string): Promise<void> => {
    try {
      const parsed = session.importSnapshotJson(rawJson);
      const roomName = roomNamesById.get(parsed.snapshot.roomId) ?? parsed.snapshot.roomId;
      const snapNote = parsed.poseSnapped ? ' (pose safe-snapped)' : '';
      await applyHydratedSnapshot(
        parsed.snapshot,
        `Loaded ${sourceLabel} in ${roomName}${snapNote}.`,
      );
    } catch (err) {
      await handleMismatchOrError(err, sourceLabel, async () => {
        const peek = parseAndValidateRpgSnapshot(rawJson, {
          expectedWorldId: session.compiled.worldId,
          verifyStateHash: true,
        });
        return { rawJson, savedPackHash: peek.snapshot.contentPackHash };
      });
    }
  };

  const savesDrawer = new SavesDrawerController(
    params.mountParent,
    {
      onSaveSlot: (slotId: SaveSlotId) => {
        void (async () => {
          const { json } = session.exportSnapshot(getPose(), getHotspots());
          const res = await saveManager.writeSlotRaw(slotId, json);
          await renderSavesDrawer(
            false,
            res.ok ? `Saved to ${slotId} (${res.tier}).` : (res.error ?? 'Save failed.'),
            res.ok ? 'info' : 'error',
          );
        })();
      },
      onLoadSlot: (slotId: SaveSlotId) => {
        void (async () => {
          const raw = await saveManager.readSlotRaw(slotId);
          if (!raw) {
            await renderSavesDrawer(false, `Slot "${slotId}" is empty.`, 'warn');
            return;
          }
          await handleLoadRawJson(raw, slotId);
        })();
      },
      onDeleteSlot: (slotId: SaveSlotId) => {
        void (async () => {
          await saveManager.deleteSlot(slotId);
          await renderSavesDrawer(false, `Deleted ${slotId}.`, 'info');
        })();
      },
      onMigrateRaw: (rawJson: string, sourceLabel: string) => {
        void (async () => {
          try {
            const migrated = session.migrateSnapshotJson(rawJson);
            const roomName =
              roomNamesById.get(migrated.snapshot.roomId) ?? migrated.snapshot.roomId;
            const summary = `Migrated ${sourceLabel} -> ${roomName} (${migrated.migrated.flagsKept.length} flags, ${migrated.migrated.itemsKept.length} items, ${migrated.migrated.propsKept.length} props kept).`;
            await applyHydratedSnapshot(migrated.snapshot, summary);
          } catch (err) {
            await renderSavesDrawer(
              false,
              `Migration failed: ${err instanceof Error ? err.message : String(err)}`,
              'error',
            );
          }
        })();
      },
      onDownloadBackup: (rawJson: string, hint: string) => {
        triggerJsonDownload(rawJson, `${session.compiled.worldId}-${hint}.cwsave.json`);
        void renderSavesDrawer(false, `Downloaded ${session.compiled.worldId}-${hint}.cwsave.json backup.`, 'info');
      },
      onDownloadCurrent: () => {
        const { json } = session.exportSnapshot(getPose(), getHotspots());
        triggerJsonDownload(json, `${session.compiled.worldId}-tick${session.tick}.cwsave.json`);
        void renderSavesDrawer(false, 'Downloaded .cwsave.json save file.', 'info');
      },
      onImportFile: (rawJson: string, filename: string) => {
        void handleLoadRawJson(rawJson, filename);
      },
      onImportFileError: (message: string) => {
        void renderSavesDrawer(false, message, 'error');
      },
      onCopyClipboardCode: () => {
        void (async () => {
          try {
            const code = await session.exportClipboardCode(getPose(), getHotspots());
            lastClipboardCode = code;
            let copied = false;
            try {
              // Opaque sandboxed iframes (window.origin === 'null', e.g. itch.io embeds) always block
              // navigator.clipboard.writeText via Permissions-Policy; skip to avoid console violation noise.
              if (
                window.origin !== 'null' &&
                navigator.clipboard &&
                typeof navigator.clipboard.writeText === 'function'
              ) {
                await navigator.clipboard.writeText(code);
                copied = true;
              }
            } catch {
              copied = false;
            }
            await renderSavesDrawer(
              false,
              copied
                ? 'Copied CW1. save code to clipboard.'
                : 'Generated CW1. save code below — copy it manually.',
              'info',
            );
          } catch (err) {
            await renderSavesDrawer(
              false,
              `Could not create save code: ${err instanceof Error ? err.message : String(err)}`,
              'error',
            );
          }
        })();
      },
      onLoadClipboardCode: (rawCode: string) => {
        void (async () => {
          try {
            const parsed = await session.importClipboardCode(rawCode);
            const roomName = roomNamesById.get(parsed.snapshot.roomId) ?? parsed.snapshot.roomId;
            await applyHydratedSnapshot(
              parsed.snapshot,
              `Loaded CW1. save code in ${roomName}.`,
            );
          } catch (err) {
            await handleMismatchOrError(err, 'CW1. Save Code', async () => {
              const peek = await decodeClipboardSaveCode(rawCode, {
                expectedWorldId: session.compiled.worldId,
                verifyStateHash: true,
              });
              return {
                rawJson: JSON.stringify(peek.snapshot),
                savedPackHash: peek.snapshot.contentPackHash,
              };
            });
          }
        })();
      },
      onDismissMismatch: () => {
        pendingExternalMismatch = null;
        void renderSavesDrawer(false);
      },
      onClose: () => {
        finishClose(() => savesDrawer.close());
      },
    },
    params.fallbackFocusEl,
  );

  // Start background 1,200 ms IDB probe off the critical path AFTER savesDrawer is initialized (no-op on ephemeral)
  if (session.compiled.savePersistence === 'opt-in-browser') {
    void saveManager.startBackgroundProbe().then(async () => {
      const slots = await saveManager.listSlots(roomNamesById);
      hasSavedSlotsFlag = slots.some((s) => !s.empty);
    });
  }

  // Dynamically mount RPG topbar buttons strictly inside lazy rpg-engine.ts
  if (params.topbarEl) {
    bagBtn = document.createElement('button');
    bagBtn.id = 'rpg-bag-btn';
    bagBtn.type = 'button';
    bagBtn.className = 'player-btn';
    bagBtn.setAttribute('aria-expanded', 'false');
    bagBtn.title = 'Open Inventory (hotkey: I)';
    bagBtn.addEventListener('click', () => {
      if (bagDrawer.isOpen()) {
        finishClose(() => bagDrawer.close());
      } else {
        controller.openInventoryDrawer();
      }
    });

    questsBtn = document.createElement('button');
    questsBtn.id = 'rpg-quests-btn';
    questsBtn.type = 'button';
    questsBtn.className = 'player-btn';
    questsBtn.setAttribute('aria-expanded', 'false');
    questsBtn.title = 'Open Quest Journal (hotkey: J)';
    questsBtn.addEventListener('click', () => {
      if (questsDrawer.isOpen()) {
        finishClose(() => questsDrawer.close());
      } else {
        controller.openQuestsDrawer();
      }
    });

    savesBtn = document.createElement('button');
    savesBtn.id = 'rpg-saves-btn';
    savesBtn.type = 'button';
    savesBtn.className = 'player-btn';
    savesBtn.textContent = 'Saves';
    savesBtn.setAttribute('aria-expanded', 'false');
    savesBtn.title = 'Open Saves & Checkpoints';
    savesBtn.addEventListener('click', () => {
      if (savesDrawer.isOpen()) {
        finishClose(() => savesDrawer.close());
      } else {
        void controller.openSavesDrawer();
      }
    });

    const anchorRef = params.topbarEl.querySelector('#map-toggle-btn') ?? params.topbarEl.firstChild;
    params.topbarEl.insertBefore(bagBtn, anchorRef);
    params.topbarEl.insertBefore(questsBtn, anchorRef);
    params.topbarEl.insertBefore(savesBtn, anchorRef);
    updateTopbarBadges();
  }

  const storageKey = (slot: string): string => {
    const cleanSlot = slot.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'slot1';
    return `cw:save:${session.compiled.worldId}:${session.compiled.packHash8}:${cleanSlot}`;
  };

  const controller: LazyPlayerRpgController = {
    get session() {
      return session;
    },
    get savePersistence() {
      return session.compiled.savePersistence;
    },
    get saveManager() {
      return saveManager;
    },
    get voicePlayer() {
      return voicePlayer;
    },
    get audioController() {
      return audioController;
    },
    isDialogueOpen: () => dialogueDrawer.isOpen(),
    isEncounterOpen: () => encounterHud.isOpen() || session.hasActiveEncounter(),
    isAnyDrawerOpen,
    closeAllDrawers,
    playVoiceStem: (stemId) => voicePlayer.playStem(stemId),
    stopVoice: () => voicePlayer.stop(),
    getActiveFlags: () => session.getActiveFlags(),
    getPropStates: () => session.getPropStates(),
    getStateHash: () => session.getStateHash(),
    handleOccupantInteract: (roomId, occupantId) => {
      if (session.hasActiveEncounter() || encounterHud.isOpen()) return true;
      const room = params.project.rooms.find((r) => r.id === roomId);
      const occ = room?.occupants.find((o) => o.id === occupantId || o.engineEntityId === occupantId);
      const entityId = occ?.engineEntityId ?? occ?.id ?? occupantId;
      const { dialogueId } = session.resolveOccupantDialogueId(roomId, occupantId);
      if (dialogueId) {
        return controller.openOccupantDialogue(roomId, occupantId);
      }
      if (isEntityActiveHostile(entityId)) {
        return Boolean(beginEncounter({ roomId, primaryTargetId: entityId }));
      }
      return false;
    },
    openOccupantDialogue: (roomId, occupantId) => {
      if (session.hasActiveEncounter() || encounterHud.isOpen()) return false;
      const view = session.startDialogueForOccupant(occupantId, roomId);
      if (!view) return false;
      prepareOpenDrawer();
      params.callbacks.onPlayChime();
      syncAfterDialogue(
        view,
        view.lines[0] ? `${view.speakerName}: ${view.lines[0]}` : `${view.speakerName}`,
      );
      return true;
    },
    openDialogueById: (dialogueId, speakerId) => {
      if (session.hasActiveEncounter() || encounterHud.isOpen()) return false;
      const view = session.startDialogueById(dialogueId, speakerId);
      if (!view) return false;
      prepareOpenDrawer();
      params.callbacks.onPlayChime();
      syncAfterDialogue(
        view,
        view.lines[0] ? `${view.speakerName}: ${view.lines[0]}` : `${view.speakerName}`,
      );
      return true;
    },
    startEncounter: (options) => beginEncounter(options),
    equipItem: (itemId) => {
      const res = session.equipItem(itemId);
      if (res.ok) {
        audioController.playCue('item.equipped');
        checkQuestProgressChanged();
        scheduleAutosaveNow();
      }
      updateTopbarBadges();
      params.callbacks.onStateChanged(res.message);
      return res;
    },
    unequipItem: (slotOrItemId) => {
      const res = session.unequipItem(slotOrItemId);
      if (res.ok) {
        audioController.playCue('item.equipped');
        checkQuestProgressChanged();
        scheduleAutosaveNow();
      }
      updateTopbarBadges();
      params.callbacks.onStateChanged(res.message);
      return res;
    },
    onRoomEntered: (roomId, ctx) => {
      lastEntryPose = {
        position: [ctx.entryPose.position[0], ctx.entryPose.position[1], ctx.entryPose.position[2]],
        yawDeg: ctx.entryPose.yawDeg,
        pitchDeg: ctx.entryPose.pitchDeg,
      };
      if (ctx.fromRoomId && ctx.fromRoomId !== roomId) {
        previousRoomId = ctx.fromRoomId;
        if (suppressedEngageOnEntryRoomId && suppressedEngageOnEntryRoomId !== roomId) {
          suppressedEngageOnEntryRoomId = null;
        }
      }
      trucedHostileIds.clear();
      lastAggroTickMs = -Infinity;

      if (ctx.skipEngageOnEntry || suppressedEngageOnEntryRoomId === roomId) {
        return;
      }

      const engageHostile = Object.values(session.compiled.occupantCombatMeta)
        .filter((m) => m.roomId === roomId && m.engageOnEntry && isEntityActiveHostile(m.entityId))
        .sort((a, b) => (a.entityId < b.entityId ? -1 : a.entityId > b.entityId ? 1 : 0))[0];
      if (engageHostile) {
        beginEncounter({ roomId, primaryTargetId: engageHostile.entityId });
      }
    },
    tickSpatialFrame: (nowMs, cameraPos, walkGrid) => {
      if (nowMs - lastAggroTickMs < 100) return;
      lastAggroTickMs = nowMs;
      if (controller.isAnyDrawerOpen()) return;

      const roomId = session.locationId;
      const room = params.project.rooms.find((r) => r.id === roomId);
      const anchors = room?.neural.bakedSplat?.occupantAnchors;
      if (!room || !anchors) return;

      for (const occ of room.occupants) {
        const entityId = occ.engineEntityId ?? occ.id;
        const meta = session.compiled.occupantCombatMeta[entityId];
        if (!meta?.aggroRadiusMeters || meta.aggroRadiusMeters <= 0) continue;
        if (!isEntityActiveHostile(entityId)) {
          trucedHostileIds.delete(entityId);
          continue;
        }
        const anchor = anchors[occ.id];
        if (!anchor) continue;

        const dist2D = Math.hypot(
          cameraPos[0] - anchor.position[0],
          cameraPos[2] - anchor.position[2],
        );

        if (trucedHostileIds.has(entityId)) {
          if (dist2D > meta.aggroRadiusMeters + 1.5) {
            trucedHostileIds.delete(entityId);
          }
          continue;
        }

        if (dist2D <= meta.aggroRadiusMeters) {
          const losClear =
            !walkGrid ||
            hasWalkGridLineOfSight(
              walkGrid,
              cameraPos[0],
              cameraPos[2],
              anchor.position[0],
              anchor.position[2],
            );
          if (losClear) {
            beginEncounter({ roomId, primaryTargetId: entityId });
            return;
          }
        }
      }
    },
    openInventoryDrawer: (statusMessage) => {
      if (session.hasActiveEncounter() || encounterHud.isOpen()) return;
      prepareOpenDrawer();
      bagDrawer.render(
        session.getInventoryView(),
        statusMessage,
        session.getEquipmentLoadout(),
        getPlayerTags(),
      );
      updateTopbarBadges();
    },
    openQuestsDrawer: () => {
      if (session.hasActiveEncounter() || encounterHud.isOpen()) return;
      prepareOpenDrawer();
      questsDrawer.render(session.getQuestJournalView());
      updateTopbarBadges();
    },
    openSavesDrawer: async (feedbackMessage, feedbackTone) => {
      if (session.hasActiveEncounter()) {
        params.callbacks.onStateChanged('Finish or disengage from the encounter to save.');
        return;
      }
      prepareOpenDrawer();
      await renderSavesDrawer(true, feedbackMessage, feedbackTone);
    },
    handleHotspotInteract: (roomId, ia) => {
      const actionView = session.getHotspotActionView(roomId, ia);
      const binding = session.compiled.interactableBindings[`${roomId}:${ia.id}`];

      // Check top-level interactable flag gate before opening any drawer
      const reqFlag = (binding?.requiresFlag ?? ia.requiresFlag)?.trim();
      if (reqFlag && !session.hasFlag(reqFlag)) {
        params.callbacks.onLockedNotice?.(ia.name, `Requires discovery (${reqFlag}).`);
        return false;
      }

      // Multi-transition, locked-transition, skill-checked, or item-consuming prop -> Prop Choice Drawer
      if (actionView.requiresChoiceModal) {
        prepareOpenDrawer();
        params.callbacks.onPlayChime();
        propDrawer.render(actionView, null);
        updateTopbarBadges();
        return true;
      }

      // 0 transitions OR 1 deterministic costless auto-transition -> immediate execute
      const res = session.inspectHotspot(roomId, ia);
      if (res.blocked) {
        params.callbacks.onLockedNotice?.(ia.name, res.blockedReason);
        return false;
      }
      const questChanged = checkQuestProgressChanged();
      updateTopbarBadges();

      if (res.openDialogueId) {
        const view = session.startDialogueById(res.openDialogueId);
        if (view) {
          prepareOpenDrawer();
          params.callbacks.onPlayChime();
          syncAfterDialogue(
            view,
            view.lines[0] ? `${view.speakerName}: ${view.lines[0]}` : `${view.speakerName}`,
          );
          return true;
        }
      }

      const note = formatHotspotNote(res, session);
      if (params.callbacks.onShowLore) {
        params.callbacks.onShowLore(res.title, res.body, note);
      } else {
        params.callbacks.onPlayChime();
        params.callbacks.onStateChanged(`${res.title}: ${res.body}`);
      }
      const barkStemId = [
        `${roomId}-${ia.id}`,
        `${roomId}:${ia.id}`,
        `prop-${ia.id}`,
        ia.id,
      ].find((cid) => voicePlayer.hasStem(cid));
      if (barkStemId) {
        void voicePlayer.playStem(barkStemId);
      }
      if (
        res.propStateChanged ||
        res.flagsChanged.length > 0 ||
        res.itemsGranted.length > 0 ||
        res.itemsConsumed.length > 0 ||
        questChanged
      ) {
        scheduleAutosaveNow();
      }
      return true;
    },
    inspectHotspot: (roomId, ia) => {
      const res = session.inspectHotspot(roomId, ia);
      checkQuestProgressChanged();
      if (res.openDialogueId) {
        const view = session.startDialogueById(res.openDialogueId);
        if (view) {
          prepareOpenDrawer();
          dialogueDrawer.render(view);
        }
      }
      updateTopbarBadges();
      return res;
    },
    moveToRoom: (targetRoomId, skipAutosave = false) => {
      closeAllDrawers(false);
      const res = session.moveToRoom(targetRoomId);
      checkQuestProgressChanged();
      updateTopbarBadges();
      if (res.allowed && !skipAutosave) {
        scheduleAutosaveNow();
      }
      return res;
    },
    handleKeyDown: (ev) => {
      const scMode: SingleKeyShortcutMode = params.getShortcutMode?.() ?? 'single';
      if (ev.ctrlKey || ev.metaKey) return false;
      if (encounterHud.isOpen()) return encounterHud.handleKeyDown(ev, scMode);
      if (dialogueDrawer.isOpen()) return dialogueDrawer.handleKeyDown(ev, scMode);
      if (propDrawer.isOpen()) return propDrawer.handleKeyDown(ev, scMode);
      if (bagDrawer.isOpen()) return bagDrawer.handleKeyDown(ev, scMode);
      if (questsDrawer.isOpen()) return questsDrawer.handleKeyDown(ev, scMode);
      if (savesDrawer.isOpen()) return savesDrawer.handleKeyDown(ev);

      const target = ev.target instanceof Element ? ev.target : null;
      if (target?.closest('input, textarea, select')) return false;
      if (!matchesCharShortcut(ev, scMode)) return false;

      if (ev.code === 'KeyI' && !ev.repeat) {
        ev.preventDefault();
        controller.openInventoryDrawer();
        return true;
      }
      if (ev.code === 'KeyJ' && !ev.repeat) {
        ev.preventDefault();
        controller.openQuestsDrawer();
        return true;
      }
      return false;
    },
    resetWorld: () => {
      previousRoomId = null;
      pendingExternalMismatch = null;
      session.dispose();
      const fresh = CharterRpgSession.create(params.project, {
        compiledPack: session.compiled,
      });
      if (fresh) session = fresh;
      resetAfterStateHydration();
    },
    exportSnapshotJson: (pose, inspectedHotspots) =>
      session.exportSnapshot(pose, inspectedHotspots).json,
    importSnapshotJson: (rawJson, options) => {
      const parsed = session.importSnapshotJson(rawJson, options);
      resetAfterStateHydration();
      return parsed;
    },
    migrateSnapshotJson: (rawJson, options) => {
      const migrated = session.migrateSnapshotJson(rawJson, options);
      resetAfterStateHydration();
      return migrated;
    },
    exportClipboardCode: (pose, inspectedHotspots) =>
      session.exportClipboardCode(pose, inspectedHotspots),
    importClipboardCode: async (rawCode, options) => {
      const parsed = await session.importClipboardCode(rawCode, options);
      resetAfterStateHydration();
      return parsed;
    },
    saveToOptInBrowserSlot: (slot, pose, inspectedHotspots) => {
      if (session.compiled.savePersistence !== 'opt-in-browser') return false;
      try {
        const storage = globalThis.localStorage;
        if (!storage) return false;
        const { json } = session.exportSnapshot(pose, inspectedHotspots);
        storage.setItem(storageKey(slot), json);
        return true;
      } catch {
        return false;
      }
    },
    loadFromOptInBrowserSlot: (slot, options) => {
      if (session.compiled.savePersistence !== 'opt-in-browser') return null;
      try {
        const storage = globalThis.localStorage;
        if (!storage) return null;
        const raw = storage.getItem(storageKey(slot));
        if (!raw) return null;
        const parsed = session.importSnapshotJson(raw, options);
        resetAfterStateHydration();
        return parsed;
      } catch {
        return null;
      }
    },
    setAudioMutedState: (muted: boolean) => {
      syncModalAudioMuteState(muted);
    },
    dispose: () => {
      cancelYawFraming();
      audioController.dispose();
      voicePlayer.dispose();
      saveManager.dispose();
      encounterHud.dispose();
      dialogueDrawer.dispose();
      bagDrawer.dispose();
      questsDrawer.dispose();
      propDrawer.dispose();
      savesDrawer.dispose();
      bagBtn?.remove();
      questsBtn?.remove();
      savesBtn?.remove();
      params.callbacks.onModalChange?.(false);
      session.dispose();
    },
  };

  return controller;
}

export type { DuckableAudioBusHost, SkillCheckOutcome, VoiceAudioBusHost };
