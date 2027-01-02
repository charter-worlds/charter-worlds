// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/player/dialogue-drawer.ts
// XSS-safe (`textContent`-only, zero `innerHTML`, zero inline `style="..."`) WCAG 2.1 AA
// keyboard-accessible Dialogue Drawer for the lazy `rpg-engine` Web Player chunk.

import { matchesCharShortcut, type SingleKeyShortcutMode } from '../shared/player-state.js';
import type { ActiveDialogueView, NpcAttitudeView } from '../shared/rpg-types.js';
import { capturePlayerDrawerOpener, installPlayerFocusTracker, mkBtn, mkEl } from './drawer-a11y.js';

export interface DialogueDrawerCallbacks {
  onChoose(choiceId: string): void;
  onContinue(): void;
  onClose(): void;
  onReplayVoice?(): void;
  onConfrontHostile?(): void;
  onToggleAudioMute?(): void;
  isAudioMuted?(): boolean;
}

export interface DialogueDrawerMeta {
  attitude?: NpcAttitudeView | null;
  canConfrontHostile?: boolean;
}

export function resolveDispositionPillLabel(attitude: NpcAttitudeView): {
  label: 'Trusted' | 'Friendly' | 'Neutral' | 'Wary' | 'Feared';
  tone: 'emerald' | 'sky' | 'neutral' | 'warn' | 'danger';
} {
  if (attitude.fear >= 0.5) return { label: 'Feared', tone: 'danger' };
  if (attitude.trust >= 0.5) return { label: 'Trusted', tone: 'emerald' };
  if (attitude.disposition === 'Friendly') return { label: 'Friendly', tone: 'sky' };
  if (attitude.disposition === 'Wary') return { label: 'Wary', tone: 'warn' };
  if (attitude.disposition === 'Feared') return { label: 'Feared', tone: 'danger' };
  return { label: 'Neutral', tone: 'neutral' };
}

/**
 * Renders and manages a modal WCAG 2.1 AA dialogue drawer inside the player viewport.
 * - Strict `textContent`-only DOM construction (inert against HTML/JS injection).
 * - Releases pointer lock on open, traps Tab focus inside modal, supports Digit1..Digit9
 *   numbered choice hotkeys, ArrowUp/ArrowDown focus navigation, Enter/Space activation,
 *   and Escape dismissal with clean focus restoration.
 */
export class DialogueDrawerController {
  private readonly backdropEl: HTMLDivElement;
  private readonly cardEl: HTMLDivElement;
  private readonly speakerEl: HTMLHeadingElement;
  private readonly dispositionEl: HTMLSpanElement;
  private readonly confrontBtn: HTMLButtonElement;
  private readonly audioMuteBtn: HTMLButtonElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly voiceBarEl: HTMLDivElement;
  private readonly speakingIndicatorEl: HTMLSpanElement;
  private readonly replayBtn: HTMLButtonElement;
  private readonly linesEl: HTMLDivElement;
  private readonly checkEl: HTMLDivElement;
  private readonly noticeEl: HTMLDivElement;
  private readonly choicesEl: HTMLDivElement;
  private readonly callbacks: DialogueDrawerCallbacks;
  private readonly fallbackFocusEl: HTMLElement | null;

  private open = false;
  private currentView: ActiveDialogueView | null = null;
  private returnFocusEl: HTMLElement | null = null;

  constructor(
    mountParent: HTMLElement,
    callbacks: DialogueDrawerCallbacks,
    fallbackFocusEl?: HTMLElement | null,
  ) {
    this.callbacks = callbacks;
    this.fallbackFocusEl = fallbackFocusEl ?? null;
    installPlayerFocusTracker();

    this.backdropEl = mkEl('div', 'cw-dialogue-backdrop');
    this.backdropEl.id = 'rpg-dialogue-drawer';
    this.backdropEl.setAttribute('role', 'dialog');
    this.backdropEl.setAttribute('aria-modal', 'true');
    this.backdropEl.setAttribute('aria-labelledby', 'cw-dialogue-speaker');
    this.backdropEl.hidden = true;

    this.cardEl = mkEl('div', 'cw-dialogue-card');
    const headerEl = mkEl('div', 'cw-dialogue-header');

    this.speakerEl = mkEl('h2', 'cw-dialogue-speaker');
    this.speakerEl.id = 'cw-dialogue-speaker';

    this.dispositionEl = mkEl('span', 'cw-disposition-pill neutral');
    this.dispositionEl.hidden = true;

    const headerActions = mkEl('div', 'cw-dialogue-header-actions');

    this.confrontBtn = mkBtn('player-btn sm cw-dialogue-confront', 'Confront', () =>
      this.callbacks.onConfrontHostile?.(),
    );
    this.confrontBtn.hidden = true;

    this.audioMuteBtn = mkBtn('player-btn sm cw-modal-audio-btn', 'Audio: Off', () =>
      this.callbacks.onToggleAudioMute?.(),
    );
    this.audioMuteBtn.title = 'Toggle audio';
    this.audioMuteBtn.hidden = !this.callbacks.onToggleAudioMute;
    this.setAudioMuted(this.callbacks.isAudioMuted?.() ?? true);

    this.closeBtn = mkBtn('player-btn sm cw-dialogue-close', 'Close (Esc)', () =>
      this.callbacks.onClose(),
    );

    headerActions.appendChild(this.confrontBtn);
    headerActions.appendChild(this.audioMuteBtn);
    headerActions.appendChild(this.closeBtn);

    headerEl.appendChild(this.speakerEl);
    headerEl.appendChild(this.dispositionEl);
    headerEl.appendChild(headerActions);

    this.voiceBarEl = mkEl('div', 'cw-dialogue-voice-bar');
    this.voiceBarEl.hidden = true;

    this.speakingIndicatorEl = mkEl('span', 'cw-dialogue-speaking', 'Speaking…');
    this.speakingIndicatorEl.setAttribute('aria-hidden', 'true');
    this.speakingIndicatorEl.hidden = true;

    this.replayBtn = mkBtn('player-btn sm cw-dialogue-replay', 'Replay Voice', () =>
      this.callbacks.onReplayVoice?.(),
    );
    this.replayBtn.setAttribute('aria-label', 'Replay voice line');

    this.voiceBarEl.appendChild(this.speakingIndicatorEl);
    this.voiceBarEl.appendChild(this.replayBtn);

    this.linesEl = mkEl('div', 'cw-dialogue-lines');
    this.linesEl.setAttribute('aria-live', 'polite');
    this.linesEl.setAttribute('aria-atomic', 'true');

    this.checkEl = mkEl('div', 'cw-dialogue-check');
    this.checkEl.setAttribute('role', 'status');
    this.checkEl.setAttribute('aria-live', 'polite');
    this.checkEl.hidden = true;

    this.noticeEl = mkEl('div', 'cw-dialogue-notice');
    this.noticeEl.setAttribute('role', 'status');
    this.noticeEl.hidden = true;

    this.choicesEl = mkEl('div', 'cw-dialogue-choices');
    this.choicesEl.setAttribute('role', 'group');
    this.choicesEl.setAttribute('aria-label', 'Dialogue choices');

    this.cardEl.appendChild(headerEl);
    this.cardEl.appendChild(this.linesEl);
    this.cardEl.appendChild(this.voiceBarEl);
    this.cardEl.appendChild(this.checkEl);
    this.cardEl.appendChild(this.noticeEl);
    this.cardEl.appendChild(this.choicesEl);
    this.backdropEl.appendChild(this.cardEl);

    this.backdropEl.addEventListener('click', (ev) => {
      if (ev.target === this.backdropEl) {
        this.callbacks.onClose();
      }
    });

    mountParent.appendChild(this.backdropEl);
  }

  isOpen(): boolean {
    return this.open;
  }

  getElement(): HTMLElement {
    return this.backdropEl;
  }

  /** Synchronizes the in-modal audio toggle button with `#audio-toggle-btn`. */
  setAudioMuted(muted: boolean): void {
    this.audioMuteBtn.setAttribute('aria-pressed', String(!muted));
    this.audioMuteBtn.textContent = muted ? 'Audio: Off' : 'Audio: On';
  }

  /** Updates inline speaking indicator (`aria-hidden="true"`) and accessible `[Replay Voice]` button. */
  setVoiceState(state: { hasVoice: boolean; speaking: boolean }): void {
    this.voiceBarEl.hidden = !state.hasVoice;
    this.speakingIndicatorEl.hidden = !state.speaking;
    this.replayBtn.setAttribute('aria-pressed', String(state.speaking));
  }

  render(view: ActiveDialogueView | null, meta?: DialogueDrawerMeta): void {
    if (!view) {
      this.close();
      return;
    }

    const wasClosed = !this.open;
    if (wasClosed) {
      this.returnFocusEl = capturePlayerDrawerOpener(this.backdropEl);
      if (document.pointerLockElement) {
        try {
          document.exitPointerLock?.();
        } catch {
          // ignore
        }
      }
    }

    this.open = true;
    this.currentView = view;
    this.backdropEl.hidden = false;
    if (this.callbacks.isAudioMuted) {
      this.setAudioMuted(this.callbacks.isAudioMuted());
    }
    this.speakerEl.textContent = view.speakerName;

    if (meta?.attitude) {
      const disp = resolveDispositionPillLabel(meta.attitude);
      this.dispositionEl.hidden = false;
      this.dispositionEl.className = `cw-disposition-pill ${disp.tone}`;
      this.dispositionEl.textContent = `Disposition: ${disp.label}`;
    } else {
      this.dispositionEl.hidden = true;
      this.dispositionEl.textContent = '';
    }

    const showConfront = Boolean(meta?.canConfrontHostile && this.callbacks.onConfrontHostile);
    this.confrontBtn.hidden = !showConfront;
    if (showConfront) {
      this.confrontBtn.setAttribute('aria-label', `Confront ${view.speakerName}`);
    }

    this.linesEl.textContent = '';
    const lines = view.lines.length > 0 ? view.lines : ['…'];
    for (const line of lines) {
      this.linesEl.appendChild(mkEl('p', 'cw-dialogue-line', line));
    }

    // Skill-check outcome badge
    if (view.lastCheck) {
      this.checkEl.hidden = false;
      this.checkEl.className = view.lastCheck.passed
        ? 'cw-dialogue-check pass'
        : 'cw-dialogue-check fail';
      this.checkEl.textContent = view.lastCheck.summary;
    } else {
      this.checkEl.hidden = true;
      this.checkEl.textContent = '';
    }

    // Flag / item notice
    const notes: string[] = [];
    if (view.flagsChanged.length > 0) {
      notes.push(`Recorded: ${view.flagsChanged.join(', ')}`);
    }
    if (view.itemsGranted.length > 0) {
      notes.push(`Received: ${view.itemsGranted.join(', ')}`);
    }
    if (notes.length > 0) {
      this.noticeEl.hidden = false;
      this.noticeEl.textContent = notes.join(' · ');
    } else {
      this.noticeEl.hidden = true;
      this.noticeEl.textContent = '';
    }

    // Choices or Continue / End Conversation button
    this.choicesEl.textContent = '';
    let firstFocusable: HTMLButtonElement | null = null;

    if (view.choices.length > 0) {
      for (const ch of view.choices) {
        const btn = mkBtn('cw-dialogue-choice', '', () => {
          if (!btn.disabled) this.callbacks.onChoose(ch.id);
        });
        btn.dataset.choiceId = ch.id;
        btn.dataset.choiceIndex = String(ch.index);
        const disabled = Boolean(
          ch.soldOut ||
            ch.blockedEquippedOnly ||
            (ch.skillCheck?.alreadyFailed && !ch.skillCheck.retryable),
        );
        btn.disabled = disabled;

        btn.appendChild(mkEl('span', 'cw-dialogue-kbd', String(ch.index + 1)));
        btn.appendChild(mkEl('span', 'cw-dialogue-choice-label', ch.text));

        if (ch.blockedEquippedOnly) {
          btn.appendChild(
            mkEl(
              'span',
              'cw-dialogue-skill spent',
              ch.blockedReason || '(Equipped — unequip in Bag [I] first)',
            ),
          );
        } else if (ch.soldOut) {
          btn.appendChild(mkEl('span', 'cw-dialogue-skill spent', '[Sold out]'));
        } else if (ch.remainingStock !== undefined) {
          btn.appendChild(mkEl('span', 'cw-dialogue-skill', `[${ch.remainingStock} left]`));
        }

        if (ch.skillCheck) {
          btn.appendChild(
            mkEl(
              'span',
              disabled ? 'cw-dialogue-skill spent' : 'cw-dialogue-skill',
              disabled
                ? `[${ch.skillCheck.expression} DC ${ch.skillCheck.dc} · Failed]`
                : `[${ch.skillCheck.expression} vs DC ${ch.skillCheck.dc}]`,
            ),
          );
        }

        this.choicesEl.appendChild(btn);
        if (!firstFocusable && !disabled) {
          firstFocusable = btn;
        }
      }
    } else if (view.canContinue) {
      const btn = mkBtn('cw-dialogue-choice cw-dialogue-continue', 'Continue (Enter)', () =>
        this.callbacks.onContinue(),
      );
      this.choicesEl.appendChild(btn);
      firstFocusable = btn;
    } else {
      const btn = mkBtn('cw-dialogue-choice cw-dialogue-done', 'End Conversation (Esc)', () =>
        this.callbacks.onClose(),
      );
      this.choicesEl.appendChild(btn);
      firstFocusable = btn;
    }

    (firstFocusable ?? this.closeBtn).focus();
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.currentView = null;
    this.backdropEl.hidden = true;
    this.voiceBarEl.hidden = true;
    this.speakingIndicatorEl.hidden = true;

    const target =
      this.returnFocusEl && this.returnFocusEl.isConnected && !this.returnFocusEl.hasAttribute('hidden')
        ? this.returnFocusEl
        : this.fallbackFocusEl;
    this.returnFocusEl = null;
    if (target) {
      try {
        target.focus();
      } catch {
        // ignore if element is not focusable
      }
    }
  }

  /**
   * Handles modal keyboard navigation while open. Returns `true` when the key was consumed
   * so underlying WASD / exit 1-9 / E shortcuts never fire behind the dialogue drawer.
   */
  handleKeyDown(ev: KeyboardEvent, shortcutMode: SingleKeyShortcutMode = 'single'): boolean {
    if (!this.open || !this.currentView) return false;
    if (ev.ctrlKey || ev.metaKey) return false;

    if (ev.key === 'Escape' && !ev.altKey) {
      ev.preventDefault();
      this.callbacks.onClose();
      return true;
    }

    const focusables = this.getFocusableButtons();

    if (ev.key === 'Tab' && !ev.altKey && focusables.length > 0) {
      const idx = focusables.indexOf(document.activeElement as HTMLButtonElement);
      const nextIdx = ev.shiftKey
        ? idx <= 0
          ? focusables.length - 1
          : idx - 1
        : idx < 0 || idx >= focusables.length - 1
          ? 0
          : idx + 1;
      ev.preventDefault();
      focusables[nextIdx]!.focus();
      return true;
    }

    if (!ev.altKey && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
      if (focusables.length > 0) {
        const idx = focusables.indexOf(document.activeElement as HTMLButtonElement);
        const delta = ev.key === 'ArrowDown' ? 1 : -1;
        const nextIdx =
          idx < 0 ? 0 : (idx + delta + focusables.length) % focusables.length;
        ev.preventDefault();
        focusables[nextIdx]!.focus();
      }
      return true;
    }

    // Numbered choice hotkeys Digit1..Digit9 (respects WCAG 2.1.4 shortcut mode)
    if (matchesCharShortcut(ev, shortcutMode)) {
      let digitIdx = -1;
      if (ev.code.startsWith('Digit') && ev.code.length === 6) {
        digitIdx = Number(ev.code.charAt(5)) - 1;
      } else if (ev.key >= '1' && ev.key <= '9') {
        digitIdx = Number(ev.key) - 1;
      }
      if (digitIdx >= 0 && digitIdx < 9 && this.currentView.choices.length > 0) {
        const choice = this.currentView.choices[digitIdx];
        if (
          choice &&
          !choice.soldOut &&
          !choice.blockedEquippedOnly &&
          !(choice.skillCheck?.alreadyFailed && !choice.skillCheck.retryable)
        ) {
          ev.preventDefault();
          this.callbacks.onChoose(choice.id);
        }
        return true;
      }
    }

    // Allow Enter/Space on focused button natively; otherwise trigger Continue / Close on non-choice nodes
    if (!ev.altKey && (ev.key === 'Enter' || ev.code === 'Space') && !ev.repeat) {
      const activeEl = document.activeElement;
      if (activeEl instanceof HTMLButtonElement && this.cardEl.contains(activeEl)) {
        return true; // Let native button click handle Enter/Space without firing player hotkeys
      }
      ev.preventDefault();
      if (this.currentView.canContinue) {
        this.callbacks.onContinue();
      } else if (this.currentView.isLeaf) {
        this.callbacks.onClose();
      }
      return true;
    }

    // Swallow movement & interaction hotkeys while modal dialogue is open
    return true;
  }

  private getFocusableButtons(): HTMLButtonElement[] {
    return Array.from(
      this.cardEl.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
    ).filter((btn) => !btn.hidden && (!btn.closest || !btn.closest('[hidden]')));
  }

  dispose(): void {
    this.close();
    this.backdropEl.remove();
  }
}
