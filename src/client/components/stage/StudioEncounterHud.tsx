// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/stage/StudioEncounterHud.tsx
// WCAG 2.1 AA keyboard-first Studio Play Mode Encounter HUD with full standalone Web Player parity.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { matchesCharShortcut, type SingleKeyShortcutMode } from '../../../shared/player-state.js';
import type {
  EncounterActionVerb,
  EncounterStateView,
  EquipmentLoadoutView,
  InventoryItemView,
} from '../../../shared/rpg-types.js';
import { humanizeCombatStatus } from '../../../player/encounter-hud.js';
import { useStudioModalFocus } from '../../modal-focus.js';

export interface StudioEncounterHudProps {
  encounter: EncounterStateView | null;
  loadout?: EquipmentLoadoutView | null;
  consumables: readonly InventoryItemView[];
  busy: boolean;
  shortcutMode?: SingleKeyShortcutMode;
  onAction(verb: EncounterActionVerb, opts?: { targetId?: string; itemId?: string }): void;
  onRewind(): void;
  onPressOnWounded(): void;
  onOpenLoadSave(): void;
  onDismiss(): void;
}

export const StudioEncounterHud: React.FC<StudioEncounterHudProps> = ({
  encounter,
  loadout,
  consumables,
  busy,
  shortcutMode = 'single',
  onAction,
  onRewind,
  onPressOnWounded,
  onOpenLoadSave,
  onDismiss,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [selectedTargetId, setSelectedTargetId] = useState<string | null>(null);
  const [itemPickerOpen, setItemPickerOpen] = useState(false);
  const [localHint, setLocalHint] = useState<string | null>(null);

  useStudioModalFocus({
    open: Boolean(encounter),
    containerRef: cardRef,
    autoFocus: false,
    trapTab: false,
    exitPointerLock: true,
    restoreFocus: true,
  });

  const livingHostiles = useMemo(
    () => (encounter ? encounter.hostiles.filter((h) => !h.defeated && h.hp > 0) : []),
    [encounter],
  );

  const effectiveTargetId = useMemo(() => {
    if (!encounter) return null;
    if (selectedTargetId && livingHostiles.some((h) => h.entityId === selectedTargetId)) {
      return selectedTargetId;
    }
    return livingHostiles[0]?.entityId ?? encounter.hostiles[0]?.entityId ?? null;
  }, [encounter, livingHostiles, selectedTargetId]);

  useEffect(() => {
    setLocalHint(null);
    if (!encounter || encounter.outcome !== 'ongoing') {
      setItemPickerOpen(false);
    }
  }, [encounter?.round, encounter?.outcome, encounter]);

  // 0-stamina focus preservation & initial focus inside modal
  useEffect(() => {
    if (!encounter || !cardRef.current) return;
    const outOfStamina = encounter.outcome === 'ongoing' && encounter.player.stamina < 1;
    const activeEl = document.activeElement;
    const activeVerb = activeEl instanceof HTMLElement ? activeEl.dataset.encVerb : undefined;

    if (outOfStamina && (activeVerb === 'attack' || !cardRef.current.contains(activeEl))) {
      cardRef.current.querySelector<HTMLButtonElement>('[data-enc-verb="guard"]')?.focus();
      return;
    }
    if (!cardRef.current.contains(activeEl) || encounter.outcome !== 'ongoing') {
      const firstAction = cardRef.current.querySelector<HTMLButtonElement>(
        '.cw-enc-actions button:not(:disabled)',
      );
      firstAction?.focus();
    }
  }, [encounter]);

  useEffect(() => {
    if (!encounter) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      const card = cardRef.current;
      if (!card) return;
      const activeEl = document.activeElement;
      const inTargets = Boolean(
        activeEl instanceof HTMLElement && activeEl.closest('[role="radiogroup"]'),
      );

      if (
        inTargets &&
        (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight' || ev.key === 'ArrowUp' || ev.key === 'ArrowDown')
      ) {
        if (livingHostiles.length > 0) {
          ev.preventDefault();
          const curIdx = livingHostiles.findIndex((h) => h.entityId === effectiveTargetId);
          const delta = ev.key === 'ArrowRight' || ev.key === 'ArrowDown' ? 1 : -1;
          const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + livingHostiles.length) % livingHostiles.length;
          const nextId = livingHostiles[nextIdx]!.entityId;
          setSelectedTargetId(nextId);
          card.querySelector<HTMLButtonElement>(`[data-target-id="${nextId}"]`)?.focus();
        }
        return;
      }

      if (ev.key === 'Tab') {
        const focusables = Array.from(
          card.querySelectorAll<HTMLElement>(
            'button:not(:disabled):not([tabindex="-1"])',
          ),
        );
        if (focusables.length > 0) {
          const idx = focusables.indexOf(activeEl as HTMLElement);
          const nextIdx = ev.shiftKey
            ? idx <= 0
              ? focusables.length - 1
              : idx - 1
            : idx < 0 || idx >= focusables.length - 1
              ? 0
              : idx + 1;
          ev.preventDefault();
          focusables[nextIdx]!.focus();
        }
        return;
      }

      if (busy) return;

      if (encounter.outcome === 'victory' || encounter.outcome === 'pacified') {
        if (ev.key === 'Enter' || ev.key === 'Escape' || ev.key === ' ') {
          ev.preventDefault();
          onDismiss();
        }
        return;
      }

      if (encounter.outcome === 'defeat') {
        if (matchesCharShortcut(ev, shortcutMode)) {
          if ((ev.key === '1' || ev.code === 'Digit1') && encounter.canRewind) {
            ev.preventDefault();
            onRewind();
          } else if (ev.key === '2' || ev.code === 'Digit2') {
            ev.preventDefault();
            onPressOnWounded();
          } else if (ev.key === '3' || ev.code === 'Digit3') {
            ev.preventDefault();
            onOpenLoadSave();
          }
        }
        return;
      }

      if (ev.key === 'Escape' && itemPickerOpen) {
        ev.preventDefault();
        setItemPickerOpen(false);
        card.querySelector<HTMLButtonElement>('[data-enc-verb="use"]')?.focus();
        return;
      }

      if (ev.repeat || !matchesCharShortcut(ev, shortcutMode)) return;

      if (ev.key === '1' || ev.code === 'Digit1') {
        ev.preventDefault();
        card.querySelector<HTMLButtonElement>('[data-enc-verb="attack"]')?.click();
      } else if (ev.key === '2' || ev.code === 'Digit2') {
        ev.preventDefault();
        onAction('guard');
      } else if (ev.key === '3' || ev.code === 'Digit3') {
        ev.preventDefault();
        onAction('reposition', { targetId: effectiveTargetId ?? undefined });
      } else if (ev.code === 'KeyB') {
        ev.preventDefault();
        onAction('brace');
      } else if (ev.key === '4' || ev.code === 'Digit4') {
        ev.preventDefault();
        card.querySelector<HTMLButtonElement>('[data-enc-verb="use"]')?.click();
      } else if (ev.key === '5' || ev.code === 'Digit5') {
        ev.preventDefault();
        onAction('disengage');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    busy,
    effectiveTargetId,
    encounter,
    itemPickerOpen,
    livingHostiles,
    onAction,
    onDismiss,
    onOpenLoadSave,
    onPressOnWounded,
    onRewind,
    shortcutMode,
  ]);

  if (!encounter) return null;

  const outOfStamina = encounter.player.stamina < 1;
  const summaryText =
    localHint ??
    encounter.recentLog[encounter.recentLog.length - 1] ??
    'Choose your next action.';
  const equippedSlots = loadout?.slots.filter((s) => s.itemId !== null) ?? [];

  return (
    <section
      id="studio-encounter-hud"
      className="cw-encounter-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="studio-enc-title"
    >
      <div className="cw-encounter-card" ref={cardRef}>
        <div className="cw-enc-header">
          <h2 id="studio-enc-title" className="cw-enc-title">
            {encounter.outcome === 'victory'
              ? 'Encounter Cleared — Victory'
              : encounter.outcome === 'pacified'
                ? 'Truce Reached'
                : encounter.outcome === 'defeat'
                  ? 'You Have Fallen'
                  : `Encounter · Round ${encounter.round}`}
          </h2>
          <span
            className={`cw-drawer-pill ${
              encounter.outcome === 'victory' || encounter.outcome === 'pacified'
                ? 'emerald'
                : encounter.outcome === 'defeat'
                  ? 'danger'
                  : 'accent'
            }`}
          >
            {encounter.outcome === 'ongoing'
              ? 'Your Turn'
              : `Round ${encounter.round} · ${encounter.outcome}`}
          </span>
        </div>

        <div className="cw-enc-party">
          <div className="cw-enc-combatant-row player">
            <strong className="cw-enc-combatant-name">{encounter.player.name}</strong>
            <span className={`cw-drawer-pill ${encounter.player.hp <= 0 ? 'danger' : 'emerald'}`}>
              {encounter.player.hp} / {encounter.player.maxHp} HP
            </span>
            <span className={`cw-drawer-pill ${outOfStamina ? 'warn' : 'sky'}`}>
              {encounter.player.stamina} / {encounter.player.maxStamina} Stamina
            </span>
            {encounter.player.statuses.map((st) => (
              <span key={st} className="cw-drawer-pill accent">
                {humanizeCombatStatus(st)}
              </span>
            ))}
          </div>
          {equippedSlots.length > 0 && (
            <div className="cw-enc-gear-row">
              {equippedSlots.map((sl) => (
                <span key={sl.slot} className="cw-drawer-pill">
                  {sl.slot.charAt(0).toUpperCase() + sl.slot.slice(1)}: {sl.itemName ?? sl.itemId}
                </span>
              ))}
            </div>
          )}
          {encounter.allies.map((ally) => (
            <div key={ally.entityId} className="cw-enc-combatant-row ally">
              <span className="cw-enc-combatant-name">Ally · {ally.name}</span>
              <span className={`cw-drawer-pill ${ally.defeated ? 'danger' : 'emerald'}`}>
                {ally.defeated ? `0 / ${ally.maxHp} HP · Fallen` : `${ally.hp} / ${ally.maxHp} HP`}
              </span>
            </div>
          ))}
        </div>

        <div className="cw-enc-targets" role="radiogroup" aria-label="Select target">
          {encounter.hostiles.map((h) => {
            const sel = h.entityId === effectiveTargetId;
            return (
              <button
                key={h.entityId}
                type="button"
                role="radio"
                aria-checked={sel}
                aria-disabled={h.defeated ? 'true' : undefined}
                tabIndex={sel ? 0 : -1}
                data-target-id={h.entityId}
                className={
                  h.defeated
                    ? 'cw-enc-target defeated'
                    : sel
                      ? 'cw-enc-target selected'
                      : 'cw-enc-target'
                }
                onClick={() => {
                  if (!h.defeated) setSelectedTargetId(h.entityId);
                }}
              >
                <span className="cw-enc-target-name">{h.name}</span>
                <span className={`cw-drawer-pill ${h.defeated ? 'danger' : 'accent'}`}>
                  {h.defeated ? `0 / ${h.maxHp} HP · Defeated` : `${h.hp} / ${h.maxHp} HP`}
                </span>
                {h.statuses.length > 0 && (
                  <span className="cw-enc-target-badges">
                    {h.statuses.map((st) => (
                      <span key={st} className="cw-drawer-pill sky">
                        {humanizeCombatStatus(st)}
                      </span>
                    ))}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <p id="studio-enc-summary" className="cw-enc-summary" aria-live="polite" aria-atomic="true">
          {summaryText}
        </p>

        {itemPickerOpen && encounter.outcome === 'ongoing' && (
          <div className="cw-enc-item-picker" role="group" aria-label="Consumable items">
            <span className="cw-enc-picker-label">Use Consumable:</span>
            {consumables.length === 0 ? (
              <span className="cw-drawer-pill warn">No usable items available</span>
            ) : (
              consumables.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="sm cw-enc-item-btn"
                  disabled={busy}
                  onClick={() => {
                    setItemPickerOpen(false);
                    onAction('use', { itemId: item.id });
                  }}
                >
                  {item.count > 1 ? `${item.name} ×${item.count}` : item.name}
                </button>
              ))
            )}
            <button
              type="button"
              className="sm"
              onClick={() => {
                setItemPickerOpen(false);
                cardRef.current?.querySelector<HTMLButtonElement>('[data-enc-verb="use"]')?.focus();
              }}
            >
              Cancel
            </button>
          </div>
        )}

        <div className="cw-enc-actions" role="group" aria-label="Encounter actions">
          {encounter.outcome === 'victory' || encounter.outcome === 'pacified' ? (
            <button
              type="button"
              className="cw-enc-action-btn primary"
              data-enc-verb="continue"
              onClick={onDismiss}
            >
              Continue Exploring (Enter)
            </button>
          ) : encounter.outcome === 'defeat' ? (
            <>
              {encounter.canRewind && (
                <button
                  type="button"
                  className="cw-enc-action-btn primary"
                  data-enc-verb="rewind"
                  disabled={busy}
                  onClick={onRewind}
                >
                  [1] Rewind Before Encounter
                </button>
              )}
              <button
                type="button"
                className="cw-enc-action-btn"
                data-enc-verb="press-on"
                disabled={busy}
                onClick={onPressOnWounded}
              >
                [2] Press On Wounded (50% HP)
              </button>
              <button
                type="button"
                className="cw-enc-action-btn"
                data-enc-verb="load-save"
                disabled={busy}
                onClick={onOpenLoadSave}
              >
                [3] Load Save Slot
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={`cw-enc-action-btn ${outOfStamina ? 'aria-disabled' : 'primary'}`}
                data-enc-verb="attack"
                aria-disabled={outOfStamina ? 'true' : undefined}
                disabled={busy}
                onClick={() => {
                  if (outOfStamina) {
                    setLocalHint('0 Stamina — Guard [2] to recover stamina.');
                    cardRef.current
                      ?.querySelector<HTMLButtonElement>('[data-enc-verb="guard"]')
                      ?.focus();
                    return;
                  }
                  onAction('attack', { targetId: effectiveTargetId ?? undefined });
                }}
              >
                {outOfStamina ? '[1] Strike (0 Stamina — Guard to recover)' : '[1] Strike'}
              </button>
              <button
                type="button"
                className="cw-enc-action-btn"
                data-enc-verb="guard"
                disabled={busy}
                onClick={() => onAction('guard')}
              >
                [2] Guard
              </button>
              <button
                type="button"
                className="cw-enc-action-btn"
                data-enc-verb="reposition"
                disabled={busy}
                onClick={() => onAction('reposition', { targetId: effectiveTargetId ?? undefined })}
              >
                [3] Reposition
              </button>
              <button
                type="button"
                className="cw-enc-action-btn"
                data-enc-verb="brace"
                disabled={busy}
                onClick={() => onAction('brace')}
              >
                [B] Brace
              </button>
              <button
                type="button"
                className={`cw-enc-action-btn ${consumables.length === 0 ? 'aria-disabled' : ''}`}
                data-enc-verb="use"
                aria-expanded={itemPickerOpen}
                aria-disabled={consumables.length === 0 ? 'true' : undefined}
                disabled={busy}
                onClick={() => {
                  if (consumables.length === 0) {
                    setLocalHint('No usable consumables carried in Bag.');
                    return;
                  }
                  setItemPickerOpen((v) => !v);
                }}
              >
                {consumables.length > 0
                  ? `[4] Use Item (${consumables.length})`
                  : '[4] Use Item (None)'}
              </button>
              <button
                type="button"
                className="cw-enc-action-btn"
                data-enc-verb="disengage"
                disabled={busy}
                onClick={() => onAction('disengage')}
              >
                [5] Disengage
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
};
