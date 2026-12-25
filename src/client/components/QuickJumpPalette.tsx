// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/QuickJumpPalette.tsx
// WCAG 2.1 AA keyboard-accessible Quick-Jump Command Palette (Ctrl+K / Cmd+K and /)
// for rooms, inspector tabs, characters, dialogues, items, quests, and Studio commands.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { captureStudioModalOpener } from '../modal-focus.js';
import type { WalkWorldProject } from '../../shared/schema.js';
import type { InspectorTabKey, StudioAuditFocusTarget } from '../audit-navigation.js';

export type QuickJumpCommandId = 'save' | 'audit' | 'export' | 'new-room' | 'new-town';

interface QuickJumpEntry {
  readonly id: string;
  readonly category: 'Room' | 'Tab' | 'Character' | 'Dialogue' | 'Item' | 'Quest' | 'Command';
  readonly label: string;
  readonly subtitle: string;
  readonly searchText: string;
  readonly onActivate: () => void;
}

export interface QuickJumpPaletteProps {
  open: boolean;
  project: WalkWorldProject;
  selectedRoomId: string;
  dirty: boolean;
  onClose(restoreFocus: boolean): void;
  onSelectRoom(roomId: string): void;
  onFocusTarget(target: Omit<StudioAuditFocusTarget, 'nonce'>): void;
  onRunCommand(cmd: QuickJumpCommandId): void;
}

const INSPECTOR_TABS: readonly { key: InspectorTabKey; label: string; subtitle: string }[] = [
  { key: 'space', label: 'Space Tab', subtitle: 'Room POV, architecture, ambient lighting & audio' },
  { key: 'cast', label: 'Cast & Rules Tab', subtitle: 'Occupants, dialogues, items, quests & exits' },
  { key: 'anchors', label: 'Anchors Tab', subtitle: '3DGS splat, portals, standees, WalkGrid & hotspots' },
  { key: 'prompt', label: 'Prompt Tab', subtitle: 'Compiled world_setup prompt & live linter' },
  { key: 'world', label: 'World Tab', subtitle: 'Art presets, global style, districts & buildings' },
];

/** Scores a fuzzy match (exact prefix > substring > ordered subsequence). Returns null on mismatch. */
function scoreFuzzyMatch(rawQuery: string, haystack: string): number | null {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 1;
  const target = haystack.toLowerCase();
  if (target === q) return 200;
  if (target.startsWith(q)) return 150;
  const subIdx = target.indexOf(q);
  if (subIdx !== -1) {
    return 100 - Math.min(subIdx, 50);
  }
  let qi = 0;
  let gapPenalty = 0;
  let lastMatch = -1;
  for (let ti = 0; ti < target.length && qi < q.length; ti++) {
    if (target[ti] === q[qi]) {
      if (lastMatch !== -1) {
        gapPenalty += ti - lastMatch - 1;
      }
      lastMatch = ti;
      qi += 1;
    }
  }
  if (qi < q.length) return null;
  return Math.max(1, 50 - Math.min(gapPenalty, 49));
}

function getDialogFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector =
    'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';
  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => !el.hidden && !el.closest('[hidden]'),
  );
}

export const QuickJumpPalette: React.FC<QuickJumpPaletteProps> = ({
  open,
  project,
  selectedRoomId,
  dirty,
  onClose,
  onSelectRoom,
  onFocusTarget,
  onRunCommand,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const shouldRestoreFocusRef = useRef<boolean>(true);
  const wasOpenRef = useRef<boolean>(false);

  const dismiss = (restoreFocus: boolean) => {
    shouldRestoreFocusRef.current = restoreFocus;
    onClose(restoreFocus);
  };

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      shouldRestoreFocusRef.current = true;
      returnFocusRef.current = captureStudioModalOpener(dialogRef.current);
      setQuery('');
      setActiveIndex(0);
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    } else if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      if (shouldRestoreFocusRef.current && target && target.isConnected) {
        try {
          target.focus();
        } catch {
          // ignore focus error
        }
      }
    }
  }, [open]);

  const allEntries = useMemo<QuickJumpEntry[]>(() => {
    const entries: QuickJumpEntry[] = [];

    for (const room of project.rooms) {
      const readiness = room.neural.bakedSplat
        ? `Baked .${room.neural.bakedSplat.format}`
        : room.neural.canonicalAnchor
          ? '2D Anchor'
          : 'Text Only';
      entries.push({
        id: `room:${room.id}`,
        category: 'Room',
        label: room.name,
        subtitle: `${room.id} · ${room.scaleKind} · ${readiness}`,
        searchText: `${room.name} ${room.id} ${room.scaleKind} ${readiness} room`,
        onActivate: () => {
          onSelectRoom(room.id);
          onFocusTarget({
            tab: 'space',
            roomId: room.id,
            buttonLabel: `Focus ${room.name}`,
          });
        },
      });
    }

    for (const t of INSPECTOR_TABS) {
      entries.push({
        id: `tab:${t.key}`,
        category: 'Tab',
        label: t.label,
        subtitle: t.subtitle,
        searchText: `${t.label} ${t.key} ${t.subtitle} inspector tab`,
        onActivate: () => {
          onFocusTarget({
            tab: t.key,
            roomId: selectedRoomId,
            buttonLabel: t.label,
          });
        },
      });
    }

    for (const room of project.rooms) {
      for (const occ of room.occupants) {
        entries.push({
          id: `occ:${room.id}:${occ.id}`,
          category: 'Character',
          label: occ.name,
          subtitle: `${occ.role} in ${room.name} (${occ.id})`,
          searchText: `${occ.name} ${occ.id} ${occ.role} ${room.name} character occupant npc`,
          onActivate: () => {
            onSelectRoom(room.id);
            onFocusTarget({
              tab: room.neural.bakedSplat ? 'anchors' : 'cast',
              roomId: room.id,
              occupantId: occ.id,
              buttonLabel: `Focus ${occ.name}`,
            });
          },
        });
      }
    }

    for (const dlg of project.rpg?.dialogues ?? []) {
      const boundRoom = project.rooms.find(
        (r) =>
          r.occupants.some((o) => o.dialogueId === dlg.id) ||
          Object.values(r.neural.bakedSplat?.occupantAnchors ?? {}).some(
            (a) => a.dialogueId === dlg.id,
          ),
      );
      entries.push({
        id: `dlg:${dlg.id}`,
        category: 'Dialogue',
        label: dlg.id,
        subtitle: `${Object.keys(dlg.nodes).length} node(s)${boundRoom ? ` · ${boundRoom.name}` : ''}`,
        searchText: `${dlg.id} ${boundRoom?.name ?? ''} dialogue conversation`,
        onActivate: () => {
          if (boundRoom) onSelectRoom(boundRoom.id);
          onFocusTarget({
            tab: 'cast',
            ...(boundRoom ? { roomId: boundRoom.id } : {}),
            dialogueId: dlg.id,
            buttonLabel: `Focus Dialogue ${dlg.id}`,
          });
        },
      });
    }

    for (const item of project.rpg?.items ?? []) {
      entries.push({
        id: `item:${item.id}`,
        category: 'Item',
        label: item.name,
        subtitle: `${item.id}${item.equipment ? ` · ${item.equipment.slot}` : ''}`,
        searchText: `${item.name} ${item.id} item equipment`,
        onActivate: () => {
          onFocusTarget({
            tab: 'cast',
            itemId: item.id,
            buttonLabel: `Focus Item ${item.id}`,
          });
        },
      });
    }

    for (const quest of project.rpg?.quests ?? []) {
      entries.push({
        id: `quest:${quest.id}`,
        category: 'Quest',
        label: quest.name,
        subtitle: `${quest.id} · ${quest.stages.length} stage(s)`,
        searchText: `${quest.name} ${quest.id} quest`,
        onActivate: () => {
          onFocusTarget({
            tab: 'cast',
            questId: quest.id,
            buttonLabel: `Focus Quest ${quest.id}`,
          });
        },
      });
    }

    entries.push(
      {
        id: 'cmd:save',
        category: 'Command',
        label: 'Save Project',
        subtitle: dirty ? 'Persist unsaved changes (Ctrl+S)' : 'All changes saved (Ctrl+S)',
        searchText: 'save project changes ctrl+s command',
        onActivate: () => onRunCommand('save'),
      },
      {
        id: 'cmd:audit',
        category: 'Command',
        label: 'Town Audit',
        subtitle: 'Open 3DGS readiness, reachability & license audit',
        searchText: 'town audit readiness reachability license command',
        onActivate: () => onRunCommand('audit'),
      },
      {
        id: 'cmd:export',
        category: 'Command',
        label: 'Export Bundle',
        subtitle: 'Export .cwbundle.tgz, Web Player .zip, or Engine Pack',
        searchText: 'export bundle cwbundle player zip engine command',
        onActivate: () => onRunCommand('export'),
      },
      {
        id: 'cmd:new-room',
        category: 'Command',
        label: 'New Room',
        subtitle: 'Create a new standalone walkable room ($0 offline)',
        searchText: 'new room create world command',
        onActivate: () => onRunCommand('new-room'),
      },
      {
        id: 'cmd:new-town',
        category: 'Command',
        label: 'New Town',
        subtitle: 'Create a new multi-room town project ($0 offline)',
        searchText: 'new town create world command',
        onActivate: () => onRunCommand('new-town'),
      },
    );

    return entries;
  }, [dirty, onFocusTarget, onRunCommand, onSelectRoom, project, selectedRoomId]);

  const filteredEntries = useMemo(() => {
    const q = query.trim();
    if (!q) return allEntries;
    const scored: { entry: QuickJumpEntry; score: number }[] = [];
    for (const entry of allEntries) {
      const labelScore = scoreFuzzyMatch(q, entry.label);
      const textScore = scoreFuzzyMatch(q, entry.searchText);
      const best =
        labelScore !== null && textScore !== null
          ? Math.max(labelScore + 25, textScore)
          : labelScore !== null
            ? labelScore + 25
            : textScore;
      if (best !== null) {
        scored.push({ entry, score: best });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.map((s) => s.entry);
  }, [allEntries, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const activeEl = document.getElementById(`quick-jump-item-${activeIndex}`);
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, open]);

  if (!open) return null;

  const activateEntry = (entry: QuickJumpEntry | undefined) => {
    if (!entry) return;
    dismiss(false);
    entry.onActivate();
  };

  const handleDialogKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      dismiss(true);
      return;
    }

    if (e.key === 'Tab' && dialogRef.current) {
      const focusables = getDialogFocusableElements(dialogRef.current);
      if (focusables.length > 0) {
        const currentIdx = focusables.indexOf(document.activeElement as HTMLElement);
        const nextIdx = e.shiftKey
          ? currentIdx <= 0
            ? focusables.length - 1
            : currentIdx - 1
          : currentIdx < 0 || currentIdx >= focusables.length - 1
            ? 0
            : currentIdx + 1;
        e.preventDefault();
        focusables[nextIdx]!.focus();
      }
      return;
    }

    if (e.key === 'ArrowDown' && filteredEntries.length > 0) {
      e.preventDefault();
      setActiveIndex((cur) => (cur + 1) % filteredEntries.length);
      return;
    }

    if (e.key === 'ArrowUp' && filteredEntries.length > 0) {
      e.preventDefault();
      setActiveIndex((cur) => (cur - 1 + filteredEntries.length) % filteredEntries.length);
      return;
    }

    if (e.key === 'Enter' && document.activeElement === inputRef.current) {
      if (filteredEntries.length > 0) {
        e.preventDefault();
        activateEntry(filteredEntries[activeIndex] ?? filteredEntries[0]);
      }
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => dismiss(true)}>
      <div
        ref={dialogRef}
        className="modal-card quick-jump-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-jump-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleDialogKeyDown}
      >
        <div className="quick-jump-header">
          <h2 id="quick-jump-title" className="modal-title" style={{ margin: 0 }}>
            Quick Jump
          </h2>
          <button
            type="button"
            className="sm"
            aria-label="Close Quick Jump palette (Esc)"
            onClick={() => dismiss(true)}
          >
            Esc
          </button>
        </div>

        <div className="quick-jump-input-wrap">
          <label htmlFor="quick-jump-search" className="sr-only">
            Jump to room, inspector tab, character, dialogue, item, quest, or command
          </label>
          <input
            ref={inputRef}
            id="quick-jump-search"
            type="text"
            className="quick-jump-input"
            placeholder="Jump to room, tab, character, dialogue, item, quest, or command…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
          />
        </div>

        <div className="quick-jump-results" role="region" aria-label="Quick jump matches">
          {filteredEntries.length === 0 ? (
            <div className="quick-jump-empty">
              No rooms, entities, tabs, or commands match “{query.trim()}”.
            </div>
          ) : (
            filteredEntries.map((entry, idx) => {
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={entry.id}
                  id={`quick-jump-item-${idx}`}
                  type="button"
                  className={`quick-jump-item${isSelected ? ' active' : ''}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => activateEntry(entry)}
                >
                  <div className="quick-jump-item-main">
                    <span className="quick-jump-item-label">{entry.label}</span>
                    <span className="quick-jump-item-sub">{entry.subtitle}</span>
                  </div>
                  <span className="quick-jump-badge">{entry.category}</span>
                </button>
              );
            })
          )}
        </div>

        <div className="quick-jump-footer">
          <span>
            <kbd className="kbd">↑</kbd>
            <kbd className="kbd">↓</kbd> navigate · <kbd className="kbd">Enter</kbd> jump ·{' '}
            <kbd className="kbd">Esc</kbd> close
          </span>
          <span>{filteredEntries.length} match{filteredEntries.length === 1 ? '' : 'es'}</span>
        </div>
      </div>
    </div>
  );
};
