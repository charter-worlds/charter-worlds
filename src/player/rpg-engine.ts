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
  type RoomMoveResult,
} from '../shared/rpg-session.js';
import type { ActiveDialogueView } from '../shared/rpg-types.js';
import type { RoomInteractable, WalkWorldProject } from '../shared/schema.js';
import type {
  CharterRpgSnapshotPose,
  ParsedRpgSnapshotResult,
  ValidateRpgSnapshotOptions,
} from '../shared/snapshot-codec.js';
import { DialogueDrawerController } from './dialogue-drawer.js';

export interface LazyPlayerRpgHostCallbacks {
  onStateChanged(narration?: string): void;
  onPlayChime(): void;
}

export interface LazyPlayerRpgController {
  readonly session: CharterRpgSession;
  readonly savePersistence: 'ephemeral' | 'opt-in-browser';
  isDialogueOpen(): boolean;
  getActiveFlags(): Set<string>;
  getPropStates(): Record<string, string>;
  getStateHash(): string;
  openOccupantDialogue(roomId: string, occupantId: string): boolean;
  openDialogueById(dialogueId: string, speakerId?: string): boolean;
  inspectHotspot(roomId: string, ia: RoomInteractable): HotspotInspectResult;
  moveToRoom(targetRoomId: string): RoomMoveResult;
  handleKeyDown(ev: KeyboardEvent): boolean;
  resetWorld(): void;
  exportSnapshotJson(pose: CharterRpgSnapshotPose, inspectedHotspots?: readonly string[]): string;
  importSnapshotJson(
    rawJson: string,
    options?: Omit<ValidateRpgSnapshotOptions, 'expectedWorldId' | 'expectedContentPackHash' | 'validRoomIds'>,
  ): ParsedRpgSnapshotResult;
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

export async function createLazyPlayerRpgController(params: {
  project: WalkWorldProject;
  startRoomId?: string;
  compiledPack?: CompiledCharterRpgPack;
  mountParent: HTMLElement;
  fallbackFocusEl?: HTMLElement | null;
  callbacks: LazyPlayerRpgHostCallbacks;
}): Promise<LazyPlayerRpgController | null> {
  const initialSession = CharterRpgSession.create(params.project, {
    startRoomId: params.startRoomId,
    compiledPack: params.compiledPack,
  });
  if (!initialSession) return null;

  let session = initialSession;

  const syncAfterDialogue = (view: ActiveDialogueView | null, narration?: string): void => {
    drawer.render(view);
    params.callbacks.onStateChanged(narration);
  };

  const drawer = new DialogueDrawerController(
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
        session.closeDialogue();
        drawer.close();
        params.callbacks.onStateChanged();
      },
    },
    params.fallbackFocusEl,
  );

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
    isDialogueOpen: () => drawer.isOpen(),
    getActiveFlags: () => session.getActiveFlags(),
    getPropStates: () => session.getPropStates(),
    getStateHash: () => session.getStateHash(),
    openOccupantDialogue: (roomId, occupantId) => {
      const view = session.startDialogueForOccupant(occupantId, roomId);
      if (!view) return false;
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
      params.callbacks.onPlayChime();
      syncAfterDialogue(
        view,
        view.lines[0] ? `${view.speakerName}: ${view.lines[0]}` : `${view.speakerName}`,
      );
      return true;
    },
    inspectHotspot: (roomId, ia) => {
      const res = session.inspectHotspot(roomId, ia);
      if (res.openDialogueId) {
        const view = session.startDialogueById(res.openDialogueId);
        if (view) {
          drawer.render(view);
        }
      }
      return res;
    },
    moveToRoom: (targetRoomId) => {
      if (drawer.isOpen()) {
        session.closeDialogue();
        drawer.close();
      }
      return session.moveToRoom(targetRoomId);
    },
    handleKeyDown: (ev) => drawer.handleKeyDown(ev),
    resetWorld: () => {
      drawer.close();
      session.dispose();
      const fresh = CharterRpgSession.create(params.project, {
        compiledPack: session.compiled,
      });
      if (fresh) session = fresh;
      params.callbacks.onStateChanged();
    },
    exportSnapshotJson: (pose, inspectedHotspots) =>
      session.exportSnapshot(pose, inspectedHotspots).json,
    importSnapshotJson: (rawJson, options) => {
      const parsed = session.importSnapshotJson(rawJson, options);
      drawer.close();
      params.callbacks.onStateChanged();
      return parsed;
    },
    exportClipboardCode: (pose, inspectedHotspots) =>
      session.exportClipboardCode(pose, inspectedHotspots),
    importClipboardCode: async (rawCode, options) => {
      const parsed = await session.importClipboardCode(rawCode, options);
      drawer.close();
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
        const parsed = session.importSnapshotJson(raw, options);
        drawer.close();
        params.callbacks.onStateChanged();
        return parsed;
      } catch {
        return null;
      }
    },
    dispose: () => {
      drawer.dispose();
      session.dispose();
    },
  };

  return controller;
}

export { CharterRpgSession, DialogueDrawerController };
