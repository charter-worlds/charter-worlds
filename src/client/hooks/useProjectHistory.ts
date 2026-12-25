// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/hooks/useProjectHistory.ts
// Bounded in-memory Undo/Redo snapshot history for Studio authoring edits
// with ~400 ms edit coalescing for continuous typing and SVG node dragging.

import { useCallback, useRef, useState } from 'react';
import type { WalkWorldProject } from '../../shared/schema.js';

export const DEFAULT_HISTORY_MAX_ENTRIES = 50;
export const DEFAULT_HISTORY_COALESCE_MS = 400;

interface HistoryState {
  past: WalkWorldProject[];
  present: WalkWorldProject | null;
  future: WalkWorldProject[];
  savedSnapshot: WalkWorldProject | null;
}

const EMPTY_HISTORY: HistoryState = {
  past: [],
  present: null,
  future: [],
  savedSnapshot: null,
};

function isStructuralProjectChange(prev: WalkWorldProject, next: WalkWorldProject): boolean {
  if (prev.id !== next.id) return true;
  if (prev.rooms.length !== next.rooms.length) return true;
  if (prev.exits.length !== next.exits.length) return true;
  if (prev.buildings.length !== next.buildings.length) return true;
  if (prev.districts.length !== next.districts.length) return true;
  if (prev.artPresetId !== next.artPresetId) return true;
  if ((prev.rpg?.dialogues?.length ?? 0) !== (next.rpg?.dialogues?.length ?? 0)) return true;
  if ((prev.rpg?.items?.length ?? 0) !== (next.rpg?.items?.length ?? 0)) return true;
  if ((prev.rpg?.quests?.length ?? 0) !== (next.rpg?.quests?.length ?? 0)) return true;

  for (let i = 0; i < prev.rooms.length; i++) {
    const a = prev.rooms[i];
    const b = next.rooms[i];
    if (!a || !b || a.id !== b.id) return true;
    if (a.occupants.length !== b.occupants.length) return true;
    if (a.interactables.length !== b.interactables.length) return true;
    if (a.landmarks.length !== b.landmarks.length) return true;
    if (a.neural.causalRules.length !== b.neural.causalRules.length) return true;
  }

  return false;
}

export interface ProjectHistoryControls {
  project: WalkWorldProject | null;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  reset(nextProject: WalkWorldProject | null): void;
  pushChange(next: WalkWorldProject | ((prev: WalkWorldProject) => WalkWorldProject)): void;
  markSaved(savedProject: WalkWorldProject): void;
  replacePresent(
    updater: WalkWorldProject | ((prev: WalkWorldProject | null) => WalkWorldProject | null),
    options?: { markSaved?: boolean },
  ): void;
  undo(): WalkWorldProject | null;
  redo(): WalkWorldProject | null;
}

export function useProjectHistory(options?: {
  maxEntries?: number;
  coalesceMs?: number;
}): ProjectHistoryControls {
  const maxEntries = options?.maxEntries ?? DEFAULT_HISTORY_MAX_ENTRIES;
  const coalesceMs = options?.coalesceMs ?? DEFAULT_HISTORY_COALESCE_MS;

  const [state, setState] = useState<HistoryState>(EMPTY_HISTORY);
  const stateRef = useRef<HistoryState>(EMPTY_HISTORY);
  const lastPushAtRef = useRef<number>(0);

  const commitState = useCallback((next: HistoryState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const reset = useCallback(
    (nextProject: WalkWorldProject | null) => {
      lastPushAtRef.current = 0;
      commitState({
        past: [],
        present: nextProject,
        future: [],
        savedSnapshot: nextProject,
      });
    },
    [commitState],
  );

  const pushChange = useCallback(
    (nextOrUpdater: WalkWorldProject | ((prev: WalkWorldProject) => WalkWorldProject)) => {
      const cur = stateRef.current;
      if (!cur.present) return;
      const prev = cur.present;
      const next =
        typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
      if (!next || next === prev) return;

      const now = Date.now();
      const canCoalesce =
        cur.past.length > 0 &&
        prev !== cur.savedSnapshot &&
        now - lastPushAtRef.current <= coalesceMs &&
        !isStructuralProjectChange(prev, next);

      lastPushAtRef.current = now;

      if (canCoalesce) {
        commitState({
          past: cur.past,
          present: next,
          future: [],
          savedSnapshot: cur.savedSnapshot,
        });
        return;
      }

      const nextPast =
        cur.past.length >= maxEntries
          ? [...cur.past.slice(cur.past.length - maxEntries + 1), prev]
          : [...cur.past, prev];

      commitState({
        past: nextPast,
        present: next,
        future: [],
        savedSnapshot: cur.savedSnapshot,
      });
    },
    [coalesceMs, commitState, maxEntries],
  );

  const markSaved = useCallback(
    (savedProject: WalkWorldProject) => {
      const cur = stateRef.current;
      lastPushAtRef.current = 0;
      commitState({
        past: cur.past,
        present: savedProject,
        future: cur.future,
        savedSnapshot: savedProject,
      });
    },
    [commitState],
  );

  const replacePresent = useCallback(
    (
      updater: WalkWorldProject | ((prev: WalkWorldProject | null) => WalkWorldProject | null),
      replaceOptions?: { markSaved?: boolean },
    ) => {
      const cur = stateRef.current;
      const nextPresent =
        typeof updater === 'function' ? updater(cur.present) : updater;
      if (nextPresent === cur.present && !replaceOptions?.markSaved) return;
      commitState({
        past: cur.past,
        present: nextPresent,
        future: cur.future,
        savedSnapshot: replaceOptions?.markSaved ? nextPresent : cur.savedSnapshot,
      });
    },
    [commitState],
  );

  const undo = useCallback((): WalkWorldProject | null => {
    const cur = stateRef.current;
    if (cur.past.length === 0 || !cur.present) return null;
    const previous = cur.past[cur.past.length - 1]!;
    const nextPast = cur.past.slice(0, -1);
    const nextFuture = [cur.present, ...cur.future].slice(0, maxEntries);
    lastPushAtRef.current = 0;
    commitState({
      past: nextPast,
      present: previous,
      future: nextFuture,
      savedSnapshot: cur.savedSnapshot,
    });
    return previous;
  }, [commitState, maxEntries]);

  const redo = useCallback((): WalkWorldProject | null => {
    const cur = stateRef.current;
    if (cur.future.length === 0 || !cur.present) return null;
    const next = cur.future[0]!;
    const nextFuture = cur.future.slice(1);
    const nextPast =
      cur.past.length >= maxEntries
        ? [...cur.past.slice(cur.past.length - maxEntries + 1), cur.present]
        : [...cur.past, cur.present];
    lastPushAtRef.current = 0;
    commitState({
      past: nextPast,
      present: next,
      future: nextFuture,
      savedSnapshot: cur.savedSnapshot,
    });
    return next;
  }, [commitState, maxEntries]);

  const dirty = Boolean(state.present && state.present !== state.savedSnapshot);

  return {
    project: state.present,
    dirty,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    undoCount: state.past.length,
    redoCount: state.future.length,
    reset,
    pushChange,
    markSaved,
    replacePresent,
    undo,
    redo,
  };
}
