// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/stage/StudioDialogueDrawer.tsx
// XSS-safe WCAG 2.1 AA keyboard-accessible Dialogue Drawer for Studio In-Process Play Mode.

import React, { useEffect, useRef } from 'react';
import { matchesCharShortcut, type SingleKeyShortcutMode } from '../../../shared/player-state.js';
import type { ActiveDialogueView, NpcAttitudeView } from '../../../shared/rpg-types.js';
import { resolveDispositionPillLabel } from '../../../player/dialogue-drawer.js';
import { captureStudioModalOpener } from '../../modal-focus.js';

export interface StudioDialogueDrawerProps {
  dialogue: ActiveDialogueView | null;
  attitude?: NpcAttitudeView | null;
  canConfrontHostile?: boolean;
  busy: boolean;
  shortcutMode?: SingleKeyShortcutMode;
  hasVoice?: boolean;
  voiceSpeaking?: boolean;
  onReplayVoice?: () => void;
  onConfrontHostile?: () => void;
  onChoose(choiceId: string): void;
  onContinue(): void;
  onClose(): void;
}

export const StudioDialogueDrawer: React.FC<StudioDialogueDrawerProps> = ({
  dialogue,
  attitude,
  canConfrontHostile = false,
  busy,
  shortcutMode = 'single',
  hasVoice = false,
  voiceSpeaking = false,
  onReplayVoice,
  onConfrontHostile,
  onChoose,
  onContinue,
  onClose,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (dialogue && !wasOpenRef.current) {
      wasOpenRef.current = true;
      returnFocusRef.current = captureStudioModalOpener(cardRef.current);
      if (document.pointerLockElement) {
        try {
          document.exitPointerLock?.();
        } catch {
          // ignore
        }
      }
    } else if (!dialogue && wasOpenRef.current) {
      wasOpenRef.current = false;
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      if (target && target.isConnected) {
        try {
          target.focus();
        } catch {
          // ignore
        }
      }
    }

    if (dialogue && cardRef.current) {
      const firstAction = cardRef.current.querySelector<HTMLButtonElement>(
        '.cw-dialogue-choices button:not(:disabled)',
      );
      const closeBtn = cardRef.current.querySelector<HTMLButtonElement>('.cw-dialogue-close');
      (firstAction ?? closeBtn)?.focus();
    }
  }, [dialogue]);

  useEffect(() => {
    if (!dialogue) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onClose();
        return;
      }

      const buttons = cardRef.current
        ? Array.from(cardRef.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
        : [];

      if (ev.key === 'Tab' && buttons.length > 0) {
        const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const nextIdx = ev.shiftKey
          ? idx <= 0
            ? buttons.length - 1
            : idx - 1
          : idx < 0 || idx >= buttons.length - 1
            ? 0
            : idx + 1;
        ev.preventDefault();
        buttons[nextIdx]!.focus();
        return;
      }

      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        if (buttons.length > 0) {
          const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
          const delta = ev.key === 'ArrowDown' ? 1 : -1;
          const nextIdx = idx < 0 ? 0 : (idx + delta + buttons.length) % buttons.length;
          ev.preventDefault();
          buttons[nextIdx]!.focus();
        }
        return;
      }

      if (!busy && matchesCharShortcut(ev, shortcutMode)) {
        let digitIdx = -1;
        if (ev.code.startsWith('Digit') && ev.code.length === 6) {
          digitIdx = Number(ev.code.charAt(5)) - 1;
        } else if (ev.key >= '1' && ev.key <= '9') {
          digitIdx = Number(ev.key) - 1;
        }
        if (digitIdx >= 0 && digitIdx < 9 && dialogue.choices.length > 0) {
          const ch = dialogue.choices[digitIdx];
          if (
            ch &&
            !ch.soldOut &&
            !ch.blockedEquippedOnly &&
            !(ch.skillCheck?.alreadyFailed && !ch.skillCheck.retryable)
          ) {
            ev.preventDefault();
            onChoose(ch.id);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, dialogue, onChoose, onClose, shortcutMode]);

  if (!dialogue) return null;

  const notices: string[] = [];
  if (dialogue.flagsChanged.length > 0) {
    notices.push(`Recorded: ${dialogue.flagsChanged.join(', ')}`);
  }
  if (dialogue.itemsGranted.length > 0) {
    notices.push(`Received: ${dialogue.itemsGranted.join(', ')}`);
  }

  return (
    <div
      id="studio-dialogue-drawer"
      className="cw-dialogue-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="studio-dialogue-speaker"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
    >
      <div className="cw-dialogue-card" ref={cardRef}>
        <div className="cw-dialogue-header">
          <div className="cw-dialogue-speaker-wrap">
            <h2 id="studio-dialogue-speaker" className="cw-dialogue-speaker">
              {dialogue.speakerName}
            </h2>
            {attitude && (() => {
              const disp = resolveDispositionPillLabel(attitude);
              return (
                <span className={`cw-disposition-pill ${disp.tone}`}>
                  Disposition: {disp.label}
                </span>
              );
            })()}
          </div>
          <div className="cw-dialogue-header-actions">
            {canConfrontHostile && onConfrontHostile && (
              <button
                type="button"
                className="sm cw-dialogue-confront"
                disabled={busy}
                aria-label={`Confront ${dialogue.speakerName}`}
                onClick={onConfrontHostile}
              >
                Confront
              </button>
            )}
            <button
              type="button"
              className="sm cw-dialogue-close"
              disabled={busy}
              onClick={onClose}
            >
              Close (Esc)
            </button>
          </div>
        </div>

        {hasVoice && (
          <div className="cw-dialogue-voice-bar">
            {voiceSpeaking && (
              <span className="cw-dialogue-speaking" aria-hidden="true">
                Speaking…
              </span>
            )}
            <button
              type="button"
              className="sm cw-dialogue-replay"
              aria-label="Replay voice line"
              aria-pressed={voiceSpeaking}
              onClick={() => onReplayVoice?.()}
            >
              Replay Voice
            </button>
          </div>
        )}

        <div className="cw-dialogue-lines" aria-live="polite" aria-atomic="true">
          {(dialogue.lines.length > 0 ? dialogue.lines : ['…']).map((line, i) => (
            <p key={i} className="cw-dialogue-line">
              {line}
            </p>
          ))}
        </div>

        {dialogue.lastCheck && (
          <div
            className={`cw-dialogue-check ${dialogue.lastCheck.passed ? 'pass' : 'fail'}`}
            role="status"
            aria-live="polite"
          >
            {dialogue.lastCheck.summary}
          </div>
        )}

        {notices.length > 0 && (
          <div className="cw-dialogue-notice" role="status">
            {notices.join(' · ')}
          </div>
        )}

        <div className="cw-dialogue-choices" role="group" aria-label="Dialogue choices">
          {dialogue.choices.length > 0 ? (
            dialogue.choices.map((ch) => {
              const spent = Boolean(ch.skillCheck?.alreadyFailed && !ch.skillCheck.retryable);
              const disabled = Boolean(busy || spent || ch.soldOut || ch.blockedEquippedOnly);
              return (
                <button
                  key={ch.id}
                  type="button"
                  className="cw-dialogue-choice"
                  disabled={disabled}
                  onClick={() => onChoose(ch.id)}
                >
                  <span className="cw-dialogue-kbd">{ch.index + 1}</span>
                  <span className="cw-dialogue-choice-label">{ch.text}</span>
                  {ch.blockedEquippedOnly ? (
                    <span className="cw-dialogue-skill spent">
                      {ch.blockedReason || '(Equipped — unequip in Bag [I] first)'}
                    </span>
                  ) : ch.soldOut ? (
                    <span className="cw-dialogue-skill spent">[Sold out]</span>
                  ) : ch.remainingStock !== undefined ? (
                    <span className="cw-dialogue-skill">[{ch.remainingStock} left]</span>
                  ) : null}
                  {ch.skillCheck && (
                    <span className={`cw-dialogue-skill ${spent ? 'spent' : ''}`}>
                      {spent
                        ? `[${ch.skillCheck.expression} DC ${ch.skillCheck.dc} · Failed]`
                        : `[${ch.skillCheck.expression} vs DC ${ch.skillCheck.dc}]`}
                    </span>
                  )}
                </button>
              );
            })
          ) : dialogue.canContinue ? (
            <button
              type="button"
              className="cw-dialogue-choice cw-dialogue-continue"
              disabled={busy}
              onClick={onContinue}
            >
              Continue (Enter)
            </button>
          ) : (
            <button
              type="button"
              className="cw-dialogue-choice cw-dialogue-done"
              disabled={busy}
              onClick={onClose}
            >
              End Conversation (Esc)
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
