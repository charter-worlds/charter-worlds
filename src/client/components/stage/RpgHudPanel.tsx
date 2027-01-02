// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/stage/RpgHudPanel.tsx
// Play Mode sidecar determinism HUD strip, error banner, dual-track subtitle card,
// and action-chip / narration drawer controls strip.

import React, { useMemo, useState } from 'react';
import type { RpgAvailableActionChip, RpgSessionState } from '../../../shared/rpg-types.js';
import type { ActiveSubtitle } from '../../hooks/useStageWsSession.js';

export interface RpgErrorAndHudStripProps {
  rpgError: string | null;
  rpgActive: boolean;
  rpgState: RpgSessionState | null;
  rpgBusy: boolean;
  effectiveVisualKey: string;
  inert?: boolean;
  onSaveRpg(): Promise<void>;
  onOpenBag?(): void;
  onOpenQuests?(): void;
  onOpenSaves?(): void;
}

export const RpgErrorAndHudStrip: React.FC<RpgErrorAndHudStripProps> = ({
  rpgError,
  rpgActive,
  rpgState,
  rpgBusy,
  effectiveVisualKey,
  inert,
  onSaveRpg,
  onOpenBag,
  onOpenQuests,
  onOpenSaves,
}) => (
  <>
    {rpgError && (
      <div className="rpg-banner-error" role="alert">
        <strong>RPG Sidecar Unavailable:</strong> {rpgError}
      </div>
    )}

    {rpgActive && rpgState && (
      <div className="rpg-hud-bar" inert={inert}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span className="pill emerald">
            <span className="dot" />{' '}
            {rpgState.runtimeMode === 'in-process'
              ? 'PLAY MODE · IN-PROCESS'
              : 'PLAY MODE · SIDECAR'}
          </span>
          <span className="pill">Tick #{rpgState.tick}</span>
          <span className="pill" style={{ fontFamily: 'var(--font-mono)' }} title={rpgState.stateHash}>
            Hash {rpgState.stateHash.slice(0, 8)}
          </span>
          {rpgState.hostPackId && <span className="pill sky">Host: {rpgState.hostPackId}</span>}
          {(() => {
            if (!rpgState.globals) return null;
            const storyFlags = Object.entries(rpgState.globals).filter(
              ([k, v]) =>
                Boolean(v) &&
                !k.startsWith('has_item:') &&
                !k.startsWith('item_count:') &&
                !k.startsWith('prop:') &&
                !k.startsWith('visited:'),
            );
            if (storyFlags.length === 0) return null;
            return (
              <span
                className="pill emerald"
                title={storyFlags.map(([k, v]) => `${k}=${String(v)}`).join(', ')}
              >
                Flags: {storyFlags.length}
              </span>
            );
          })()}
          {rpgState.inventory && rpgState.inventory.length > 0 && (
            <span className="pill" title={rpgState.inventory.join(', ')}>
              Items: {rpgState.inventory.length}
            </span>
          )}
          {rpgState.playerVitals.hp !== undefined && (
            <span className="pill accent">
              HP {rpgState.playerVitals.hp}
              {rpgState.playerVitals.maxHp !== undefined ? `/${rpgState.playerVitals.maxHp}` : ''}
            </span>
          )}
          {rpgState.playerVitals.stamina !== undefined && (
            <span className="pill">
              STA {rpgState.playerVitals.stamina}
              {rpgState.playerVitals.maxStamina !== undefined
                ? `/${rpgState.playerVitals.maxStamina}`
                : ''}
            </span>
          )}
          <span
            className={`pill ${rpgState.packIntake.dropped.length === 0 ? 'emerald' : 'warn'}`}
            title={
              rpgState.packIntake.dropped.length === 0
                ? 'Zero dropped content-pack keys during sidecar intake'
                : rpgState.packIntake.dropped.map((d) => `${d.path}: ${d.detail}`).join('\n')
            }
          >
            Intake: {rpgState.packIntake.dropped.length} dropped
          </span>
          <span
            className="pill"
            style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}
            title="Local visible room visual state key for variantAnchors"
          >
            {effectiveVisualKey}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {onOpenBag && (
            <button
              type="button"
              className="sm"
              disabled={rpgBusy || Boolean(rpgState.activeEncounter?.active)}
              onClick={onOpenBag}
              title="Open Play Mode Inventory"
            >
              Bag ({rpgState.inventory?.length ?? 0})
            </button>
          )}
          {onOpenQuests && (
            <button
              type="button"
              className="sm"
              disabled={rpgBusy || Boolean(rpgState.activeEncounter?.active)}
              onClick={onOpenQuests}
              title="Open Play Mode Quest Journal"
            >
              Quests ({(rpgState.questJournal ?? []).filter((q) => q.status === 'active').length})
            </button>
          )}
          {onOpenSaves && (
            <button
              type="button"
              className="sm"
              disabled={rpgBusy || Boolean(rpgState.activeEncounter?.active)}
              onClick={onOpenSaves}
              title={
                rpgState.activeEncounter?.active
                  ? 'Finish or disengage from the encounter to save'
                  : 'Open .cwsave.json & CW1. Save/Load Drawer'
              }
            >
              Saves
            </button>
          )}
          <button
            type="button"
            className="sm"
            disabled={rpgBusy || Boolean(rpgState.activeEncounter?.active)}
            onClick={() => void onSaveRpg()}
            title="Save deterministic engine checkpoint JSON"
          >
            💾 Save JSON
          </button>
        </div>
      </div>
    )}
  </>
);

export const StageSubtitleCard: React.FC<{ subtitle: ActiveSubtitle | null }> = ({ subtitle }) => {
  if (!subtitle) return null;
  return (
    <div className="subtitle-card" role="status" aria-live="polite">
      <div className="subtitle-speaker">{subtitle.speaker}</div>
      <div className="subtitle-text">“{subtitle.text}”</div>
      <div className="subtitle-meta">
        Exact HUD Caption · Impulse {subtitle.burstProgress}/{subtitle.burstTotal} · 2.0s cooldown
      </div>
    </div>
  );
};

export interface RpgControlsPanelProps {
  roomName: string;
  rpgState: RpgSessionState;
  rpgBusy: boolean;
  inert?: boolean;
  onChipClick(chip: RpgAvailableActionChip): Promise<void>;
  onAdvanceClick(): Promise<void>;
}

export const RpgControlsPanel: React.FC<RpgControlsPanelProps> = ({
  roomName,
  rpgState,
  rpgBusy,
  inert,
  onChipClick,
  onAdvanceClick,
}) => {
  const [showMoreVerbs, setShowMoreVerbs] = useState(false);

  const groupedRpgActions = useMemo(() => {
    const actions = rpgState.availableActions ?? [];
    return {
      move: actions.filter((a) => a.group === 'move'),
      interact: actions.filter((a) => a.group === 'interact'),
      combat: actions.filter((a) => a.group === 'combat'),
      other: actions.filter((a) => a.group === 'other'),
    };
  }, [rpgState.availableActions]);

  return (
    <div className="controls-strip" inert={inert}>
      <div className="plaque-row">
        <div className="plaque-group">
          <span className="plaque-label">Move</span>
          {groupedRpgActions.move.length === 0 ? (
            <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>No exits available</span>
          ) : (
            groupedRpgActions.move.map((chip, idx) => (
              <button
                key={`move-${idx}-${chip.label}`}
                className="sm"
                disabled={rpgBusy || !chip.available}
                title={chip.reason ?? `Submit deterministic move (${chip.targetIds?.join(', ') ?? ''})`}
                onClick={() => void onChipClick(chip)}
              >
                → {chip.label}
              </button>
            ))
          )}
        </div>
        <div className="plaque-group">
          <button
            className="sm"
            disabled={rpgBusy}
            onClick={() => void onAdvanceClick()}
            title="Advance deterministic simulation by 1 round"
          >
            ⏭ Advance Tick
          </button>
        </div>
      </div>

      <div className="plaque-row">
        <div className="plaque-group">
          <span className="plaque-label">Interact &amp; Speak</span>
          {groupedRpgActions.interact.map((chip, idx) => (
            <button
              key={`int-${idx}-${chip.label}`}
              className="sm"
              disabled={rpgBusy || !chip.available}
              title={chip.reason}
              onClick={() => void onChipClick(chip)}
            >
              {chip.label}
            </button>
          ))}
          {groupedRpgActions.combat.map((chip, idx) => (
            <button
              key={`cmb-${idx}-${chip.label}`}
              className="danger sm"
              disabled={rpgBusy || !chip.available}
              title={chip.reason}
              onClick={() => void onChipClick(chip)}
            >
              ⚔ {chip.label}
            </button>
          ))}
          {groupedRpgActions.other.length > 0 && (
            <button
              className="ghost sm"
              onClick={() => setShowMoreVerbs((v) => !v)}
              title="Show or hide secondary RPG module verbs"
            >
              {showMoreVerbs
                ? 'Hide Extra Verbs'
                : `+ ${groupedRpgActions.other.length} More Verbs`}
            </button>
          )}
          {rpgState.presentEntities.length > 0 && (
            <span style={{ fontSize: 11, color: 'var(--text-secondary)', marginLeft: 4 }}>
              Present:{' '}
              {rpgState.presentEntities
                .map((e) => (e.hp !== undefined ? `${e.name} (${e.hp} HP)` : e.name))
                .join(', ')}
            </span>
          )}
        </div>
        {showMoreVerbs && groupedRpgActions.other.length > 0 && (
          <div className="plaque-group" style={{ width: '100%', paddingTop: 4 }}>
            <span className="plaque-label">Module Verbs</span>
            {groupedRpgActions.other.map((chip, idx) => (
              <button
                key={`oth-${idx}-${chip.label}`}
                className="sm"
                disabled={rpgBusy || !chip.available}
                title={chip.reason}
                onClick={() => void onChipClick(chip)}
              >
                {chip.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="narration-drawer">
        <div className="narration-header">
          <span>Deterministic Narration Log ({rpgState.narrationLog.length})</span>
          <span style={{ color: 'var(--text-muted)' }}>
            Room cutovers freeze/swap at $0.00 · Live impulses gated at 2.0s
          </span>
        </div>
        <div
          className="narration-entries"
          tabIndex={0}
          role="log"
          aria-live="polite"
          aria-label="Deterministic RPG Narration Log"
        >
          {rpgState.narrationLog.length === 0 ? (
            <div className="narration-entry system">
              Session booted in {roomName}. Choose a Move or Interact chip above.
            </div>
          ) : (
            [...rpgState.narrationLog].reverse().map((entry) => (
              <div key={entry.id} className={`narration-entry ${entry.kind}`}>
                <span className="narration-tick">[T{entry.tick}]</span>
                {entry.speaker && <strong>{entry.speaker}: </strong>}
                <span>{entry.text}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
