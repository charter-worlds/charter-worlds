// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/player/rpg-engine.ts
// Lazy-loaded standalone Web Player RPG runtime chunk (`dist/player/assets/rpg-engine-*.js`).
// Dynamically imported ONLY when `project.rpg && project.rpg.enabled !== false`.
// Pure walkthrough exports (`compileContentPack(project) === null`) omit this chunk completely.

import type { CompiledCharterRpgPack } from '../shared/rpg-compile.js';
import {
  CharterRpgSession,
  type HotspotInspectResult,
  type MigratedRpgSnapshotResult,
  type RoomMoveResult,
} from '../shared/rpg-session.js';
import type { ActiveDialogueView, SkillCheckOutcome } from '../shared/rpg-types.js';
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
import { DialogueDrawerController } from './dialogue-drawer.js';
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
import { toRelativeAssetUrl } from '../shared/player-state.js';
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
  getCurrentPose?(): CharterRpgSnapshotPose;
  getInspectedHotspots?(): string[];
  onApplySnapshot?(req: SnapshotHydrationRequest): Promise<void> | void;
}

export interface LazyPlayerRpgController {
  readonly session: CharterRpgSession;
  readonly savePersistence: 'ephemeral' | 'opt-in-browser';
  readonly saveManager: SaveSlotManager;
  readonly voicePlayer: VoiceStemPlayer;
  isDialogueOpen(): boolean;
  isAnyDrawerOpen(): boolean;
  closeAllDrawers(restoreFocus?: boolean): void;
  playVoiceStem(stemId: string): Promise<boolean>;
  stopVoice(): void;
  getActiveFlags(): Set<string>;
  getPropStates(): Record<string, string>;
  getStateHash(): string;
  openOccupantDialogue(roomId: string, occupantId: string): boolean;
  openDialogueById(dialogueId: string, speakerId?: string): boolean;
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
  mountParent: HTMLElement;
  topbarEl?: HTMLElement | null;
  fallbackFocusEl?: HTMLElement | null;
  audioBus?: VoiceAudioBusHost | null;
  storageEnv?: SaveSlotStorageEnv;
  probeTimeoutMs?: number;
  autosaveDebounceMs?: number;
  callbacks: LazyPlayerRpgHostCallbacks;
}): Promise<LazyPlayerRpgController | null> {
  const initialSession = CharterRpgSession.create(params.project, {
    startRoomId: params.startRoomId,
    compiledPack: params.compiledPack,
  });
  if (!initialSession) return null;

  let session = initialSession;
  let lastQuestSignature = '';
  let pendingExternalMismatch: PendingExternalMismatch | null = null;
  let lastClipboardCode: string | undefined;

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

  const saveManager = new SaveSlotManager({
    worldId: session.compiled.worldId,
    contentPackHash: session.compiled.contentPackHash,
    savePersistence: session.compiled.savePersistence,
    env: params.storageEnv,
    probeTimeoutMs: params.probeTimeoutMs,
    autosaveDebounceMs: params.autosaveDebounceMs,
    onTierChanged: () => {
      if (savesDrawer.isOpen()) {
        void renderSavesDrawer(false);
      }
    },
  });

  // Start background 1,200 ms IDB probe off the critical path (0 ms added to 3DGS boot; no-op on ephemeral)
  if (session.compiled.savePersistence === 'opt-in-browser') {
    void saveManager.startBackgroundProbe();
  }

  const scheduleAutosaveNow = (): void => {
    saveManager.scheduleAutosave(() => {
      try {
        return session.exportSnapshot(getPose(), getHotspots()).json;
      } catch {
        return null;
      }
    });
  };

  const checkQuestProgressChanged = (): boolean => {
    const nextSig = computeQuestSignature();
    if (nextSig !== lastQuestSignature) {
      lastQuestSignature = nextSig;
      return true;
    }
    return false;
  };

  // Dynamic RPG topbar buttons (mounted ONLY in RPG-enabled worlds; 0 B on pure walkthroughs)
  let bagBtn: HTMLButtonElement | null = null;
  let questsBtn: HTMLButtonElement | null = null;
  let savesBtn: HTMLButtonElement | null = null;

  const updateTopbarBadges = (): void => {
    const invCount = session.getInventory().length;
    const activeQuests = session.getQuestJournalView().filter((q) => q.status === 'active').length;
    if (bagBtn) {
      bagBtn.textContent = invCount > 0 ? `Bag (I) · ${invCount}` : 'Bag (I)';
      bagBtn.setAttribute('aria-expanded', String(bagDrawer.isOpen()));
    }
    if (questsBtn) {
      questsBtn.textContent = activeQuests > 0 ? `Quests (J) · ${activeQuests}` : 'Quests (J)';
      questsBtn.setAttribute('aria-expanded', String(questsDrawer.isOpen()));
    }
    if (savesBtn) {
      savesBtn.setAttribute('aria-expanded', String(savesDrawer.isOpen()));
    }
  };

  const closeAllDrawers = (restoreFocus = true): void => {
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

  const syncAfterDialogue = (view: ActiveDialogueView | null, narration?: string): void => {
    const questChanged = checkQuestProgressChanged();
    dialogueDrawer.render(view);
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
        const res = session.chooseDialogueOption(choiceId);
        params.callbacks.onPlayChime();
        const parts: string[] = [];
        if (res.checkOutcome) parts.push(res.checkOutcome.summary);
        if (res.dialogue?.lines[0]) {
          parts.push(`${res.dialogue.speakerName}: ${res.dialogue.lines[0]}`);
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
      onClose: () => {
        voicePlayer.stop();
        session.closeDialogue();
        dialogueDrawer.close();
        checkQuestProgressChanged();
        updateTopbarBadges();
        params.callbacks.onStateChanged();
        scheduleAutosaveNow();
      },
      onReplayVoice: () => {
        void voicePlayer.replayCurrent();
      },
    },
    params.fallbackFocusEl,
  );

  const voicePlayer = new VoiceStemPlayer({
    stems: params.project.rpg?.voiceStems ?? [],
    resolveAssetUrl: toRelativeAssetUrl,
    audioBus: params.audioBus ?? null,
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
        bagDrawer.render(session.getInventoryView(), res.message);
        updateTopbarBadges();
        params.callbacks.onStateChanged(res.message);
        if (res.ok) scheduleAutosaveNow();
      },
      onClose: () => {
        bagDrawer.close();
        updateTopbarBadges();
      },
    },
    params.fallbackFocusEl,
  );

  const questsDrawer = new QuestJournalDrawerController(
    params.mountParent,
    {
      onClose: () => {
        questsDrawer.close();
        updateTopbarBadges();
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
          propDrawer.close();
          return;
        }
        const res = session.executeHotspotTransition(roomId, ia, transitionId);
        params.callbacks.onPlayChime();
        checkQuestProgressChanged();

        if (res.blocked) {
          const refreshed = session.getHotspotActionView(roomId, ia);
          propDrawer.render(refreshed, res.checkOutcome);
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

        propDrawer.close();
        updateTopbarBadges();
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
        propDrawer.close();
        updateTopbarBadges();
      },
    },
    params.fallbackFocusEl,
  );

  const applyHydratedSnapshot = async (
    snapshot: CharterRpgSnapshotV1,
    narration: string,
  ): Promise<void> => {
    saveManager.cancelPendingAutosave();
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
      if (err instanceof SnapshotValidationError && err.code === 'SNAPSHOT_PACK_MISMATCH') {
        try {
          const peek = parseAndValidateRpgSnapshot(rawJson, {
            expectedWorldId: session.compiled.worldId,
            verifyStateHash: true,
          });
          pendingExternalMismatch = {
            sourceLabel,
            rawJson,
            savedPackHash: peek.snapshot.contentPackHash,
          };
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
      await renderSavesDrawer(
        false,
        err instanceof Error ? err.message : String(err),
        'error',
      );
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
      onCopyClipboardCode: () => {
        void (async () => {
          try {
            const code = await session.exportClipboardCode(getPose(), getHotspots());
            lastClipboardCode = code;
            let copied = false;
            try {
              if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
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
            if (err instanceof SnapshotValidationError && err.code === 'SNAPSHOT_PACK_MISMATCH') {
              try {
                const peek = await decodeClipboardSaveCode(rawCode, {
                  expectedWorldId: session.compiled.worldId,
                  verifyStateHash: true,
                });
                pendingExternalMismatch = {
                  sourceLabel: 'CW1. Save Code',
                  rawJson: JSON.stringify(peek.snapshot),
                  savedPackHash: peek.snapshot.contentPackHash,
                };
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
            await renderSavesDrawer(
              false,
              err instanceof Error ? err.message : String(err),
              'error',
            );
          }
        })();
      },
      onDismissMismatch: () => {
        pendingExternalMismatch = null;
        void renderSavesDrawer(false);
      },
      onClose: () => {
        savesDrawer.close();
        updateTopbarBadges();
      },
    },
    params.fallbackFocusEl,
  );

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
        bagDrawer.close();
        updateTopbarBadges();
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
        questsDrawer.close();
        updateTopbarBadges();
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
        savesDrawer.close();
        updateTopbarBadges();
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
    isDialogueOpen: () => dialogueDrawer.isOpen(),
    isAnyDrawerOpen: () =>
      dialogueDrawer.isOpen() ||
      bagDrawer.isOpen() ||
      questsDrawer.isOpen() ||
      propDrawer.isOpen() ||
      savesDrawer.isOpen(),
    closeAllDrawers,
    playVoiceStem: (stemId) => voicePlayer.playStem(stemId),
    stopVoice: () => voicePlayer.stop(),
    getActiveFlags: () => session.getActiveFlags(),
    getPropStates: () => session.getPropStates(),
    getStateHash: () => session.getStateHash(),
    openOccupantDialogue: (roomId, occupantId) => {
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
    openInventoryDrawer: (statusMessage) => {
      prepareOpenDrawer();
      bagDrawer.render(session.getInventoryView(), statusMessage);
      updateTopbarBadges();
    },
    openQuestsDrawer: () => {
      prepareOpenDrawer();
      questsDrawer.render(session.getQuestJournalView());
      updateTopbarBadges();
    },
    openSavesDrawer: async (feedbackMessage, feedbackTone) => {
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
      if (dialogueDrawer.isOpen()) return dialogueDrawer.handleKeyDown(ev);
      if (propDrawer.isOpen()) return propDrawer.handleKeyDown(ev);
      if (bagDrawer.isOpen()) return bagDrawer.handleKeyDown(ev);
      if (questsDrawer.isOpen()) return questsDrawer.handleKeyDown(ev);
      if (savesDrawer.isOpen()) return savesDrawer.handleKeyDown(ev);

      const target = ev.target instanceof Element ? ev.target : null;
      if (target?.closest('input, textarea, select')) return false;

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
      saveManager.cancelPendingAutosave();
      pendingExternalMismatch = null;
      closeAllDrawers(false);
      session.dispose();
      const fresh = CharterRpgSession.create(params.project, {
        compiledPack: session.compiled,
      });
      if (fresh) session = fresh;
      lastQuestSignature = computeQuestSignature();
      updateTopbarBadges();
      params.callbacks.onStateChanged();
    },
    exportSnapshotJson: (pose, inspectedHotspots) =>
      session.exportSnapshot(pose, inspectedHotspots).json,
    importSnapshotJson: (rawJson, options) => {
      saveManager.cancelPendingAutosave();
      const parsed = session.importSnapshotJson(rawJson, options);
      lastQuestSignature = computeQuestSignature();
      closeAllDrawers(false);
      params.callbacks.onStateChanged();
      return parsed;
    },
    migrateSnapshotJson: (rawJson, options) => {
      saveManager.cancelPendingAutosave();
      const migrated = session.migrateSnapshotJson(rawJson, options);
      lastQuestSignature = computeQuestSignature();
      closeAllDrawers(false);
      params.callbacks.onStateChanged();
      return migrated;
    },
    exportClipboardCode: (pose, inspectedHotspots) =>
      session.exportClipboardCode(pose, inspectedHotspots),
    importClipboardCode: async (rawCode, options) => {
      saveManager.cancelPendingAutosave();
      const parsed = await session.importClipboardCode(rawCode, options);
      lastQuestSignature = computeQuestSignature();
      closeAllDrawers(false);
      params.callbacks.onStateChanged();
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
        saveManager.cancelPendingAutosave();
        const parsed = session.importSnapshotJson(raw, options);
        lastQuestSignature = computeQuestSignature();
        closeAllDrawers(false);
        params.callbacks.onStateChanged();
        return parsed;
      } catch {
        return null;
      }
    },
    dispose: () => {
      voicePlayer.dispose();
      saveManager.dispose();
      dialogueDrawer.dispose();
      bagDrawer.dispose();
      questsDrawer.dispose();
      propDrawer.dispose();
      savesDrawer.dispose();
      bagBtn?.remove();
      questsBtn?.remove();
      savesBtn?.remove();
      session.dispose();
    },
  };

  return controller;
}

export {
  CharterRpgSession,
  DialogueDrawerController,
  InventoryDrawerController,
  PropChoiceDrawerController,
  QuestJournalDrawerController,
  SaveSlotManager,
  SavesDrawerController,
  VoiceStemPlayer,
};
export type { SkillCheckOutcome, VoiceAudioBusHost };
