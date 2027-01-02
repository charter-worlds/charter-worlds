// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/stage/StudioRpgDrawers.tsx
// WCAG 2.1 AA Studio Play Mode parity drawers: Inventory (`Bag`), Quest Journal (`Quests`),
// Prop Action Choice, and Portable `.cwsave.json` / `CW1.` Saves with `SNAPSHOT_PACK_MISMATCH` migration.

import React, { useEffect, useRef, useState } from 'react';
import { matchesCharShortcut, type SingleKeyShortcutMode } from '../../../shared/player-state.js';
import type {
  EquipmentLoadoutView,
  HotspotActionView,
  InventoryItemView,
  QuestJournalEntryView,
  SkillCheckOutcome,
} from '../../../shared/rpg-types.js';
import { SNAPSHOT_MAX_JSON_BYTES } from '../../../shared/snapshot-codec.js';
import type { StudioRpgLoadMismatch } from '../../api.js';
import {
  captureStudioModalOpener,
  getStudioFocusableElements,
  STUDIO_FOCUSABLE_SELECTOR,
} from '../../modal-focus.js';

export type StudioRpgDrawerKind = 'none' | 'bag' | 'quests' | 'saves';

export interface StudioRpgDrawersProps {
  projectId: string;
  activeDrawer: StudioRpgDrawerKind;
  busy: boolean;
  shortcutMode?: SingleKeyShortcutMode;
  inventory: readonly InventoryItemView[];
  loadout?: EquipmentLoadoutView | null;
  quests: readonly QuestJournalEntryView[];
  itemNamesById: Readonly<Record<string, string>>;
  activeHotspotPrompt: HotspotActionView | null;
  lastSkillCheck: SkillCheckOutcome | null;
  onCloseDrawer(): void;
  onUseItem(itemId: string): void;
  onEquipItem?(itemId: string): void;
  onUnequipSlot?(slot: string): void;
  onPropTransition(interactableId: string, transitionId: string): void;
  onClosePropPrompt(): void;
  onRequestSaveCheckpoint(): Promise<{ serialized: string; clipboardCode?: string; tick: number } | null>;
  onLoadCheckpoint(body: {
    rawJson?: string;
    clipboardCode?: string;
    migrate?: boolean;
  }): Promise<{ ok: boolean; mismatch?: StudioRpgLoadMismatch; message?: string }>;
}

const SLOT_LABELS: Readonly<Record<string, string>> = {
  weapon: 'Weapon',
  armor: 'Armor',
  accessory: 'Accessory',
  tool: 'Tool',
  trinket: 'Trinket',
};

function fmtEquipMods(
  statModifiers?: Partial<Record<'might' | 'agility' | 'will', number>>,
  resourceModifiers?: Partial<Record<'maxHp' | 'maxStamina', number>>,
): string {
  const parts: string[] = [];
  if (statModifiers?.might) parts.push(`${statModifiers.might > 0 ? '+' : ''}${statModifiers.might} Might`);
  if (statModifiers?.agility) parts.push(`${statModifiers.agility > 0 ? '+' : ''}${statModifiers.agility} Agility`);
  if (statModifiers?.will) parts.push(`${statModifiers.will > 0 ? '+' : ''}${statModifiers.will} Will`);
  if (resourceModifiers?.maxHp) parts.push(`${resourceModifiers.maxHp > 0 ? '+' : ''}${resourceModifiers.maxHp} Max HP`);
  if (resourceModifiers?.maxStamina) {
    parts.push(`${resourceModifiers.maxStamina > 0 ? '+' : ''}${resourceModifiers.maxStamina} Max Stamina`);
  }
  return parts.join(', ');
}

function downloadRawJson(rawJson: string, filename: string): void {
  const blob = new Blob([rawJson], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const StudioRpgDrawers: React.FC<StudioRpgDrawersProps> = ({
  projectId,
  activeDrawer,
  busy,
  shortcutMode = 'single',
  inventory,
  loadout,
  quests,
  itemNamesById,
  activeHotspotPrompt,
  lastSkillCheck,
  onCloseDrawer,
  onUseItem,
  onEquipItem,
  onUnequipSlot,
  onPropTransition,
  onClosePropPrompt,
  onRequestSaveCheckpoint,
  onLoadCheckpoint,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [saveCode, setSaveCode] = useState('');
  const [saveFeedback, setSaveFeedback] = useState<{ text: string; tone: 'info' | 'warn' | 'error' } | null>(
    null,
  );
  const [pendingMismatch, setPendingMismatch] = useState<{
    sourceLabel: string;
    rawJson?: string;
    clipboardCode?: string;
    backupJson?: string;
  } | null>(null);

  const visibleKind: StudioRpgDrawerKind | 'prop' = activeHotspotPrompt ? 'prop' : activeDrawer;
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const prevVisibleKindRef = useRef<StudioRpgDrawerKind | 'prop'>('none');

  useEffect(() => {
    const prev = prevVisibleKindRef.current;
    prevVisibleKindRef.current = visibleKind;
    if (visibleKind !== 'none' && prev === 'none') {
      returnFocusRef.current = captureStudioModalOpener(cardRef.current);
      if (cardRef.current) {
        const firstFocusable = cardRef.current.querySelector<HTMLElement>(STUDIO_FOCUSABLE_SELECTOR);
        firstFocusable?.focus();
      }
    } else if (visibleKind === 'none' && prev !== 'none') {
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      if (target && target.isConnected && !target.hidden && !target.closest('[hidden]')) {
        try {
          target.focus();
        } catch {
          // ignore
        }
      }
    }
  }, [visibleKind]);

  useEffect(() => {
    if (visibleKind === 'none') return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        if (visibleKind === 'prop') onClosePropPrompt();
        else onCloseDrawer();
        return;
      }

      const card = cardRef.current;
      if (!card) return;
      const focusables = getStudioFocusableElements(card);
      if (ev.key === 'Tab' && focusables.length > 0) {
        const idx = focusables.indexOf(document.activeElement as HTMLElement);
        const nextIdx = ev.shiftKey
          ? idx <= 0
            ? focusables.length - 1
            : idx - 1
          : idx < 0 || idx >= focusables.length - 1
            ? 0
            : idx + 1;
        ev.preventDefault();
        focusables[nextIdx]!.focus();
        return;
      }

      if (visibleKind === 'prop' && activeHotspotPrompt && !busy && matchesCharShortcut(ev, shortcutMode)) {
        let digitIdx = -1;
        if (ev.code.startsWith('Digit') && ev.code.length === 6) {
          digitIdx = Number(ev.code.charAt(5)) - 1;
        } else if (ev.key >= '1' && ev.key <= '9') {
          digitIdx = Number(ev.key) - 1;
        }
        if (digitIdx >= 0 && digitIdx < activeHotspotPrompt.transitions.length) {
          const tr = activeHotspotPrompt.transitions[digitIdx];
          if (tr?.available) {
            ev.preventDefault();
            onPropTransition(activeHotspotPrompt.interactableId, tr.id);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeHotspotPrompt, busy, onCloseDrawer, onClosePropPrompt, onPropTransition, shortcutMode, visibleKind]);

  if (visibleKind === 'none') return null;

  if (visibleKind === 'prop' && activeHotspotPrompt) {
    return (
      <div
        id="studio-prop-drawer"
        className="cw-dialogue-backdrop cw-drawer-backdrop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="studio-prop-title"
        onClick={(ev) => {
          if (ev.target === ev.currentTarget) onClosePropPrompt();
        }}
      >
        <div className="cw-dialogue-card cw-drawer-card" ref={cardRef}>
          <div className="cw-dialogue-header">
            <h2 id="studio-prop-title" className="cw-dialogue-speaker">
              {activeHotspotPrompt.title}
            </h2>
            <button
              type="button"
              className="sm cw-dialogue-close"
              disabled={busy}
              onClick={onClosePropPrompt}
            >
              Leave (Esc)
            </button>
          </div>
          <div className="cw-drawer-body">
            <p className="cw-dialogue-line cw-prop-inspect">{activeHotspotPrompt.inspectText}</p>
            {lastSkillCheck && (
              <div
                className={`cw-dialogue-check ${lastSkillCheck.passed ? 'pass' : 'fail'}`}
                role="status"
                aria-live="polite"
              >
                {lastSkillCheck.summary}
              </div>
            )}
            <div className="cw-dialogue-choices" role="group" aria-label="Prop actions">
              {activeHotspotPrompt.transitions.map((tr, idx) => (
                <button
                  key={tr.id}
                  type="button"
                  className="cw-dialogue-choice"
                  disabled={busy || !tr.available}
                  onClick={() => onPropTransition(activeHotspotPrompt.interactableId, tr.id)}
                >
                  <span className="cw-dialogue-kbd">{idx + 1}</span>
                  <span className="cw-dialogue-choice-label">
                    {!tr.available && tr.lockedReason
                      ? `${tr.label} (${tr.lockedReason})`
                      : tr.label}
                  </span>
                  {tr.blockedEquippedOnly ? (
                    <span className="cw-drawer-pill warn">
                      Equipped — unequip in Bag [I] first
                    </span>
                  ) : tr.consumesItems.length > 0 ? (
                    <span className="cw-drawer-pill warn">
                      Consumes:{' '}
                      {tr.consumesItems.map((id) => itemNamesById[id] ?? id).join(', ')}
                    </span>
                  ) : null}
                  {tr.skillCheck && (
                    <span
                      className={`cw-dialogue-skill ${
                        tr.skillCheck.alreadyFailed && !tr.skillCheck.retryable ? 'spent' : ''
                      }`}
                    >
                      {tr.skillCheck.alreadyFailed && !tr.skillCheck.retryable
                        ? `[${tr.skillCheck.expression} DC ${tr.skillCheck.dc} · Failed]`
                        : `[${tr.skillCheck.expression} vs DC ${tr.skillCheck.dc}]`}
                    </span>
                  )}
                </button>
              ))}
              <button
                type="button"
                className="cw-dialogue-choice cw-dialogue-done"
                disabled={busy}
                onClick={onClosePropPrompt}
              >
                Leave (Esc)
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (visibleKind === 'bag') {
    const equippedCount = loadout ? loadout.slots.filter((s) => s.itemId !== null).length : 0;
    const totalCount = inventory.reduce((sum, it) => sum + it.count, 0) + equippedCount;
    return (
      <div
        id="studio-bag-drawer"
        className="cw-dialogue-backdrop cw-drawer-backdrop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="studio-bag-title"
        onClick={(ev) => {
          if (ev.target === ev.currentTarget) onCloseDrawer();
        }}
      >
        <div className="cw-dialogue-card cw-drawer-card" ref={cardRef}>
          <div className="cw-dialogue-header">
            <h2 id="studio-bag-title" className="cw-dialogue-speaker">
              {totalCount > 0 ? `Inventory (${totalCount})` : 'Inventory'}
            </h2>
            <button type="button" className="sm cw-dialogue-close" onClick={onCloseDrawer}>
              Close (Esc)
            </button>
          </div>
          <div className="cw-drawer-body">
            {loadout && (
              <section className="cw-loadout-section" aria-label="Equipment Loadout">
                <div className="cw-loadout-head">
                  <h3 className="cw-drawer-section-title">Equipped Loadout (5 Slots)</h3>
                  <div className="cw-loadout-stats" aria-label="Effective combat stats">
                    <span className="cw-drawer-pill emerald">
                      {loadout.vitals.hp} / {loadout.vitals.maxHp} HP
                    </span>
                    <span className="cw-drawer-pill sky">
                      {loadout.vitals.stamina} / {loadout.vitals.maxStamina} Stamina
                    </span>
                    <span className="cw-drawer-pill accent">
                      Might {loadout.effectiveStats.might}
                    </span>
                    <span className="cw-drawer-pill">Agility {loadout.effectiveStats.agility}</span>
                    <span className="cw-drawer-pill">Will {loadout.effectiveStats.will}</span>
                  </div>
                </div>
                <div className="cw-loadout-grid">
                  {loadout.slots.map((slot) => {
                    const mods = fmtEquipMods(slot.statModifiers, slot.resourceModifiers);
                    return (
                      <div
                        key={slot.slot}
                        className={`cw-loadout-slot ${slot.itemId ? 'filled' : 'empty'}`}
                        data-slot={slot.slot}
                      >
                        <div className="cw-loadout-slot-info">
                          <span className="cw-loadout-slot-label">
                            {SLOT_LABELS[slot.slot] ?? slot.slot}
                          </span>
                          <span className="cw-loadout-slot-item">
                            {slot.itemId ? (slot.itemName ?? slot.itemId) : 'Empty'}
                          </span>
                          {mods && <span className="cw-drawer-pill sky">{mods}</span>}
                        </div>
                        {slot.itemId && onUnequipSlot && (
                          <button
                            type="button"
                            className="sm cw-loadout-btn"
                            disabled={busy}
                            aria-label={`Unequip ${slot.itemName ?? slot.itemId} from ${slot.slot}`}
                            onClick={() => onUnequipSlot(slot.slot)}
                          >
                            Unequip
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {inventory.length === 0 ? (
              <p className="cw-drawer-empty">
                {equippedCount > 0 ? 'No unequipped items carried in your bag.' : 'Your bag is empty.'}
              </p>
            ) : (
              <div className="cw-drawer-list">
                {inventory.map((item) => {
                  const mods = item.equipment
                    ? fmtEquipMods(item.equipment.statModifiers, item.equipment.resourceModifiers)
                    : '';
                  return (
                    <article key={item.id} className="cw-drawer-item">
                      <div className="cw-drawer-item-top">
                        <div className="cw-drawer-item-title-row">
                          <h3 className="cw-drawer-item-name">
                            {item.count > 1 ? `${item.name} ×${item.count}` : item.name}
                          </h3>
                          {item.unique && <span className="cw-drawer-pill accent">Unique</span>}
                          {item.usable && (
                            <span className="cw-drawer-pill sky">
                              {item.usable.consumeOnUse ? 'Consumable' : 'Reusable'}
                            </span>
                          )}
                          {(item.equipment?.slot ?? item.slot) && (
                            <span className="cw-drawer-pill">
                              {SLOT_LABELS[item.equipment?.slot ?? item.slot ?? ''] ??
                                item.equipment?.slot ??
                                item.slot}
                            </span>
                          )}
                          {(item.equipment?.rarity ?? item.rarity) && (
                            <span className="cw-drawer-pill">
                              {item.equipment?.rarity ?? item.rarity}
                            </span>
                          )}
                          {mods && <span className="cw-drawer-pill emerald">{mods}</span>}
                        </div>
                        {(item.usable || (item.equipment && onEquipItem)) && (
                          <div className="cw-drawer-item-actions">
                            {item.equipment && onEquipItem && (
                              <button
                                type="button"
                                className="sm cw-drawer-action-btn"
                                disabled={busy}
                                aria-label={`Equip ${item.name}`}
                                onClick={() => onEquipItem(item.id)}
                              >
                                Equip
                              </button>
                            )}
                            {item.usable && (
                              <>
                                <button
                                  type="button"
                                  className="sm cw-drawer-action-btn"
                                  disabled={busy || !item.usable.canUseHere}
                                  aria-label={`Use ${item.name}`}
                                  onClick={() => onUseItem(item.id)}
                                >
                                  Use
                                </button>
                                {!item.usable.canUseHere && item.usable.blockedReason && (
                                  <span className="cw-drawer-pill warn">
                                    {item.usable.blockedReason}
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                      {item.description && <p className="cw-drawer-item-desc">{item.description}</p>}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (visibleKind === 'quests') {
    const active = quests.filter((q) => q.status === 'active');
    const finished = quests.filter((q) => q.status !== 'active');
    const renderQuestSection = (heading: string, list: readonly QuestJournalEntryView[]) => (
      <section className="cw-quest-section" key={heading}>
        <h3 className="cw-drawer-section-title">{heading}</h3>
        {list.map((q) => (
          <article key={q.questId} className={`cw-drawer-item cw-quest-card ${q.status}`}>
            <div className="cw-drawer-item-title-row">
              <h4 className="cw-drawer-item-name">{q.name}</h4>
              <span
                className={`cw-drawer-pill ${
                  q.status === 'completed' ? 'emerald' : q.status === 'failed' ? 'danger' : 'accent'
                }`}
              >
                {q.status === 'completed' ? 'Completed' : q.status === 'failed' ? 'Failed' : 'Active'}
              </span>
            </div>
            {q.description && <p className="cw-drawer-item-desc">{q.description}</p>}
            <div className="cw-quest-stages">
              {q.stages
                .filter((st) => st.status !== 'locked')
                .map((st) => (
                  <div key={st.id} className={`cw-quest-stage ${st.status}`}>
                    <div className="cw-quest-stage-head">
                      <span className="cw-quest-stage-name">
                        {st.status === 'completed' ? '✓ ' : st.status === 'failed' ? '✗ ' : '● '}
                        {st.name}
                      </span>
                      {st.progressRequired !== undefined && (
                        <span className="cw-drawer-pill sky">
                          {st.progressCount ?? 0} / {st.progressRequired}
                        </span>
                      )}
                    </div>
                    {st.description && <p className="cw-quest-stage-desc">{st.description}</p>}
                    {st.objectives.length > 0 && (
                      <ul className="cw-quest-objectives">
                        {st.objectives.map((obj, i) => (
                          <li key={i}>{obj}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
            </div>
          </article>
        ))}
      </section>
    );

    return (
      <div
        id="studio-quests-drawer"
        className="cw-dialogue-backdrop cw-drawer-backdrop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="studio-quests-title"
        onClick={(ev) => {
          if (ev.target === ev.currentTarget) onCloseDrawer();
        }}
      >
        <div className="cw-dialogue-card cw-drawer-card" ref={cardRef}>
          <div className="cw-dialogue-header">
            <h2 id="studio-quests-title" className="cw-dialogue-speaker">
              {active.length > 0 ? `Quest Journal (${active.length} Active)` : 'Quest Journal'}
            </h2>
            <button type="button" className="sm cw-dialogue-close" onClick={onCloseDrawer}>
              Close (Esc)
            </button>
          </div>
          <div className="cw-drawer-body">
            {quests.length === 0 ? (
              <p className="cw-drawer-empty">No quests recorded yet.</p>
            ) : (
              <>
                {active.length > 0 && renderQuestSection('Active Quests', active)}
                {finished.length > 0 && renderQuestSection('Completed & Failed', finished)}
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Saves Modal (`.cwsave.json` + `CW1.` + pack-mismatch migrator)
  const handleDownloadSave = async () => {
    const snap = await onRequestSaveCheckpoint();
    if (!snap) return;
    downloadRawJson(snap.serialized, `${projectId}-tick${snap.tick}.cwsave.json`);
    if (snap.clipboardCode) setSaveCode(snap.clipboardCode);
    setSaveFeedback({ text: `Downloaded .cwsave.json at Tick #${snap.tick}.`, tone: 'info' });
  };

  const handleCopyCode = async () => {
    const snap = await onRequestSaveCheckpoint();
    if (!snap?.clipboardCode) {
      setSaveFeedback({ text: 'Clipboard save codes require in-process Play Mode.', tone: 'warn' });
      return;
    }
    setSaveCode(snap.clipboardCode);
    try {
      await navigator.clipboard?.writeText(snap.clipboardCode);
      setSaveFeedback({ text: 'Copied CW1. save code to clipboard.', tone: 'info' });
    } catch {
      setSaveFeedback({ text: 'Generated CW1. code below — copy it manually.', tone: 'info' });
    }
  };

  const runLoad = async (
    body: { rawJson?: string; clipboardCode?: string; migrate?: boolean },
    sourceLabel: string,
  ) => {
    const res = await onLoadCheckpoint(body);
    if (res.ok) {
      setPendingMismatch(null);
      setSaveFeedback({ text: res.message ?? `Loaded ${sourceLabel}.`, tone: 'info' });
      onCloseDrawer();
    } else if (res.mismatch) {
      setPendingMismatch({
        sourceLabel,
        rawJson: body.rawJson,
        clipboardCode: body.clipboardCode,
        backupJson: res.mismatch.backupJson ?? body.rawJson,
      });
      setSaveFeedback({
        text: 'Updated World Version detected — choose Migrate Progress & Load or Download Backup.',
        tone: 'warn',
      });
    } else {
      setSaveFeedback({ text: res.message ?? 'Load failed.', tone: 'error' });
    }
  };

  const handleImportSaveFile = async (file: File) => {
    if (file.size > SNAPSHOT_MAX_JSON_BYTES) {
      setSaveFeedback({
        text: `Save file "${file.name}" (${(file.size / 1024).toFixed(1)} KiB) exceeds the 512 KiB (${SNAPSHOT_MAX_JSON_BYTES.toLocaleString()} bytes) limit.`,
        tone: 'error',
      });
      return;
    }
    try {
      const rawJson = await file.text();
      await runLoad({ rawJson }, file.name);
    } catch (err) {
      setSaveFeedback({
        text: `Failed to read "${file.name}": ${err instanceof Error ? err.message : String(err)}`,
        tone: 'error',
      });
    }
  };

  return (
    <div
      id="studio-saves-drawer"
      className="cw-dialogue-backdrop cw-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="studio-saves-title"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onCloseDrawer();
      }}
    >
      <div className="cw-dialogue-card cw-drawer-card" ref={cardRef}>
        <div className="cw-dialogue-header">
          <h2 id="studio-saves-title" className="cw-dialogue-speaker">
            Saves &amp; Checkpoints
          </h2>
          <button type="button" className="sm cw-dialogue-close" onClick={onCloseDrawer}>
            Close (Esc)
          </button>
        </div>
        <div className="cw-drawer-body">
          {saveFeedback && (
            <div
              className={
                saveFeedback.tone === 'error'
                  ? 'cw-dialogue-check fail'
                  : saveFeedback.tone === 'warn'
                    ? 'cw-saves-warn'
                    : 'cw-dialogue-notice'
              }
              role="status"
              aria-live="polite"
            >
              {saveFeedback.text}
            </div>
          )}

          {pendingMismatch && (
            <div className="cw-saves-mismatch">
              <div className="cw-drawer-item-title-row">
                <span className="cw-drawer-pill warn">Updated World Version</span>
                <span className="cw-drawer-item-name">{pendingMismatch.sourceLabel}</span>
              </div>
              <p className="cw-drawer-item-desc">
                This checkpoint was saved on an older world build. Migrate still-valid flags,
                items, and prop states or download a backup first.
              </p>
              <div className="cw-saves-btn-row">
                <button
                  type="button"
                  className="sm cw-drawer-action-btn"
                  disabled={busy}
                  onClick={() =>
                    void runLoad(
                      {
                        rawJson: pendingMismatch.rawJson,
                        clipboardCode: pendingMismatch.clipboardCode,
                        migrate: true,
                      },
                      pendingMismatch.sourceLabel,
                    )
                  }
                >
                  Migrate Progress &amp; Load
                </button>
                {pendingMismatch.backupJson && (
                  <button
                    type="button"
                    className="sm"
                    onClick={() =>
                      downloadRawJson(pendingMismatch.backupJson!, `${projectId}-backup.cwsave.json`)
                    }
                  >
                    Download .cwsave.json Backup
                  </button>
                )}
              </div>
            </div>
          )}

          <section className="cw-saves-section">
            <h3 className="cw-drawer-section-title">Portable Save File (.cwsave.json)</h3>
            <div className="cw-saves-btn-row">
              <button
                type="button"
                className="sm"
                disabled={busy}
                onClick={() => void handleDownloadSave()}
              >
                Download .cwsave.json
              </button>
              <button
                type="button"
                className="sm"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
              >
                Import .cwsave.json
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.cwsave.json,application/json"
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                aria-label="Import .cwsave.json checkpoint file"
                onChange={(ev) => {
                  const file = ev.target.files?.[0];
                  ev.target.value = '';
                  if (!file) return;
                  void handleImportSaveFile(file);
                }}
              />
            </div>
          </section>

          <section className="cw-saves-section">
            <h3 className="cw-drawer-section-title">Clipboard Save Code (CW1.)</h3>
            <label htmlFor="studio-save-code-input" className="cw-saves-label">
              Copy or paste a CW1. save code compatible with the standalone Web Player:
            </label>
            <textarea
              id="studio-save-code-input"
              className="cw-saves-textarea"
              rows={3}
              value={saveCode}
              onChange={(ev) => setSaveCode(ev.target.value)}
              placeholder="CW1.H4sI…"
            />
            <div className="cw-saves-btn-row">
              <button
                type="button"
                className="sm"
                disabled={busy}
                onClick={() => void handleCopyCode()}
              >
                Copy CW1. Code
              </button>
              <button
                type="button"
                className="sm cw-drawer-action-btn"
                disabled={busy || !saveCode.trim()}
                onClick={() => void runLoad({ clipboardCode: saveCode.trim() }, 'CW1. Save Code')}
              >
                Load CW1. Code
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
