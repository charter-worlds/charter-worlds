// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/player/encounter-hud.ts
// Lazy-only XSS-safe (`textContent`-only, zero `innerHTML`, zero inline `style="..."`)
// diegetic keyboard-first WCAG 2.1 AA Encounter HUD for `dist/player/assets/rpg-engine-*.js`.

import { matchesCharShortcut, type SingleKeyShortcutMode } from '../shared/player-state.js';
import type {
  EncounterActionVerb,
  EncounterCombatantView,
  EncounterStateView,
  EquipmentLoadoutView,
  InventoryItemView,
} from '../shared/rpg-types.js';
import {
  capturePlayerDrawerOpener,
  installPlayerFocusTracker,
  mkBtn,
  mkEl,
  mkPill,
} from './drawer-a11y.js';

export interface EncounterHudCallbacks {
  onAction(verb: EncounterActionVerb, opts?: { targetId?: string; itemId?: string }): void;
  onRewind(): void;
  onPressOnWounded(): void;
  onOpenLoadSave(): void;
  onContinueAfterVictory(): void;
  onToggleAudioMute?(): void;
  isAudioMuted?(): boolean;
}

export interface EncounterHudRenderInput {
  encounter: EncounterStateView;
  loadout?: EquipmentLoadoutView;
  consumables: readonly InventoryItemView[];
  summaryText: string;
  hasSavedSlots: boolean;
  damageFlash?: boolean;
  lootGranted?: readonly string[];
  flagsChanged?: readonly string[];
}

const STATUS_LABELS: Readonly<Record<string, string>> = {
  guarded: 'Guarded',
  exposed: 'Exposed',
  off_balance: 'Off-Balance',
  'off-balance': 'Off-Balance',
  fleeing: 'Fleeing',
  engaged: 'Engaged',
  protected: 'Protected',
  backline: 'Backline',
  isolated: 'Isolated',
  wounded: 'Wounded',
};

const ACTION_HOTKEYS: Readonly<Record<string, string>> = {
  '1': 'attack',
  Digit1: 'attack',
  '2': 'guard',
  Digit2: 'guard',
  '3': 'reposition',
  Digit3: 'reposition',
  KeyB: 'brace',
  '4': 'use',
  Digit4: 'use',
  '5': 'disengage',
  Digit5: 'disengage',
};

export function humanizeCombatStatus(statusId: string): string {
  const clean = statusId.trim().toLowerCase();
  return (
    STATUS_LABELS[clean] ??
    clean.replace(/[_-]+/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())
  );
}

/**
 * Diegetic keyboard-first WCAG 2.1 AA Encounter HUD (`role="dialog" aria-modal="true"`):
 * - Separates `Tab` focus traversal from roving-tabindex `role="radiogroup"` target selection (`ArrowLeft`/`ArrowRight`).
 * - Explicit numeric `"8 / 14 HP"` & text status badges (never color-only or icon-only — WCAG 1.4.1).
 * - 0-stamina focus preservation: uses `aria-disabled="true"` on `[1] Strike` + auto-advances focus
 *   to `[2] Guard` when stamina drops to 0 so `document.activeElement` never drops to `document.body`.
 * - Single consolidated `<p aria-live="polite" aria-atomic="true">` round summary with `\u200B` dedup toggle.
 * - WCAG 2.3.1 flash-safe damage vignette (`<= 0.22` opacity, disabled under `prefers-reduced-motion: reduce`).
 * - Non-bricking Defeat Recovery bar (`[1] Rewind`, `[2] Press On Wounded`, `[3] Load Save Slot`).
 */
export class EncounterHudController {
  private readonly sectionEl: HTMLElement;
  private readonly vignetteEl: HTMLDivElement;
  private readonly cardEl: HTMLDivElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly statePillEl: HTMLSpanElement;
  private readonly audioMuteBtn: HTMLButtonElement;
  private readonly partyEl: HTMLDivElement;
  private readonly targetsEl: HTMLDivElement;
  private readonly summaryEl: HTMLParagraphElement;
  private readonly logDetailsEl: HTMLDetailsElement;
  private readonly logSummaryEl: HTMLElement;
  private readonly logListEl: HTMLOListElement;
  private readonly rewardEl: HTMLDivElement;
  private readonly itemPickerEl: HTMLDivElement;
  private readonly actionsEl: HTMLDivElement;

  private readonly callbacks: EncounterHudCallbacks;
  private readonly fallbackFocusEl: HTMLElement | null;

  private open = false;
  private currentInput: EncounterHudRenderInput | null = null;
  private selectedTargetId: string | null = null;
  private itemPickerOpen = false;
  private returnFocusEl: HTMLElement | null = null;
  private lastAnnouncedRaw = '';
  private announceToggle = false;
  private roundHistory: Array<{ round: number; text: string }> = [];
  private lastLoggedKey = '';
  private vignetteTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    mountParent: HTMLElement,
    callbacks: EncounterHudCallbacks,
    fallbackFocusEl?: HTMLElement | null,
  ) {
    this.callbacks = callbacks;
    this.fallbackFocusEl = fallbackFocusEl ?? null;
    installPlayerFocusTracker();

    this.sectionEl = mkEl('section', 'cw-encounter-backdrop');
    this.sectionEl.id = 'rpg-encounter-hud';
    this.sectionEl.setAttribute('role', 'dialog');
    this.sectionEl.setAttribute('aria-modal', 'true');
    this.sectionEl.setAttribute('aria-labelledby', 'cw-enc-title');
    this.sectionEl.hidden = true;

    this.vignetteEl = mkEl('div', 'cw-enc-vignette');
    this.vignetteEl.setAttribute('aria-hidden', 'true');

    this.cardEl = mkEl('div', 'cw-encounter-card');
    const headerEl = mkEl('div', 'cw-enc-header');

    this.titleEl = mkEl('h2', 'cw-enc-title', 'Encounter');
    this.titleEl.id = 'cw-enc-title';
    const headerActions = mkEl('div', 'cw-enc-header-actions');
    this.statePillEl = mkEl('span', 'cw-drawer-pill accent', 'Round 1');
    this.audioMuteBtn = mkBtn('player-btn sm cw-modal-audio-btn', 'Audio: Off', () =>
      this.callbacks.onToggleAudioMute?.(),
    );
    this.audioMuteBtn.title = 'Toggle audio';
    this.audioMuteBtn.hidden = !this.callbacks.onToggleAudioMute;
    this.setAudioMuted(this.callbacks.isAudioMuted?.() ?? true);
    headerActions.appendChild(this.statePillEl);
    headerActions.appendChild(this.audioMuteBtn);
    headerEl.appendChild(this.titleEl);
    headerEl.appendChild(headerActions);

    this.partyEl = mkEl('div', 'cw-enc-party');

    this.targetsEl = mkEl('div', 'cw-enc-targets');
    this.targetsEl.setAttribute('role', 'radiogroup');
    this.targetsEl.setAttribute('aria-label', 'Select target');

    this.summaryEl = mkEl('p', 'cw-enc-summary');
    this.summaryEl.id = 'cw-enc-summary';
    this.summaryEl.setAttribute('aria-live', 'polite');
    this.summaryEl.setAttribute('aria-atomic', 'true');

    this.logDetailsEl = mkEl('details', 'cw-enc-log');
    this.logDetailsEl.hidden = true;
    this.logSummaryEl = mkEl('summary', 'cw-enc-log-toggle', 'Combat Log (0)');
    this.logListEl = mkEl('ol', 'cw-enc-log-list');
    this.logDetailsEl.appendChild(this.logSummaryEl);
    this.logDetailsEl.appendChild(this.logListEl);

    this.rewardEl = mkEl('div', 'cw-dialogue-notice');
    this.rewardEl.hidden = true;

    this.itemPickerEl = mkEl('div', 'cw-enc-item-picker');
    this.itemPickerEl.setAttribute('role', 'group');
    this.itemPickerEl.setAttribute('aria-label', 'Consumable items');
    this.itemPickerEl.hidden = true;

    this.actionsEl = mkEl('div', 'cw-enc-actions');
    this.actionsEl.setAttribute('role', 'group');
    this.actionsEl.setAttribute('aria-label', 'Encounter actions');

    this.cardEl.appendChild(headerEl);
    this.cardEl.appendChild(this.partyEl);
    this.cardEl.appendChild(this.targetsEl);
    this.cardEl.appendChild(this.summaryEl);
    this.cardEl.appendChild(this.logDetailsEl);
    this.cardEl.appendChild(this.rewardEl);
    this.cardEl.appendChild(this.itemPickerEl);
    this.cardEl.appendChild(this.actionsEl);
    this.sectionEl.appendChild(this.vignetteEl);
    this.sectionEl.appendChild(this.cardEl);
    mountParent.appendChild(this.sectionEl);
  }

  isOpen(): boolean {
    return this.open;
  }

  /** Synchronizes the in-modal audio toggle button with `#audio-toggle-btn`. */
  setAudioMuted(muted: boolean): void {
    this.audioMuteBtn.setAttribute('aria-pressed', String(!muted));
    this.audioMuteBtn.textContent = muted ? 'Audio: Off' : 'Audio: On';
  }

  getElement(): HTMLElement {
    return this.sectionEl;
  }

  getSelectedTargetId(): string | null {
    return this.selectedTargetId;
  }

  getRoundHistory(): readonly { round: number; text: string }[] {
    return this.roundHistory;
  }

  private clearCombatLog(): void {
    this.roundHistory = [];
    this.lastLoggedKey = '';
    this.logDetailsEl.open = false;
    this.logDetailsEl.hidden = true;
    this.logSummaryEl.textContent = 'Combat Log (0)';
    this.logListEl.textContent = '';
  }

  private recordCombatLog(enc: EncounterStateView, rawText: string): void {
    const clean = rawText.trim();
    if (clean) {
      const key = `${enc.round}|${enc.outcome}|${clean}`;
      if (key !== this.lastLoggedKey) {
        this.lastLoggedKey = key;
        this.roundHistory.push({ round: enc.round, text: clean });
        if (this.roundHistory.length > 12) {
          this.roundHistory.splice(0, this.roundHistory.length - 12);
        }
      }
    }
    const count = this.roundHistory.length;
    this.logDetailsEl.hidden = count === 0;
    this.logSummaryEl.textContent = `Combat Log (${count})`;
    this.logListEl.textContent = '';
    for (const entry of this.roundHistory) {
      this.logListEl.appendChild(mkEl('li', 'cw-enc-log-entry', `Round ${entry.round}: ${entry.text}`));
    }
  }

  private announceSummary(rawText: string): void {
    const clean = rawText.trim() || 'Choose your next action.';
    if (clean === this.lastAnnouncedRaw) {
      this.announceToggle = !this.announceToggle;
    } else {
      this.lastAnnouncedRaw = clean;
      this.announceToggle = false;
    }
    this.summaryEl.textContent = this.announceToggle ? `${clean}\u200B` : clean;
  }

  private triggerDamageVignette(): void {
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    if (this.vignetteTimer !== null) clearTimeout(this.vignetteTimer);
    this.vignetteEl.classList.remove('active');
    void this.vignetteEl.offsetWidth;
    this.vignetteEl.classList.add('active');
    this.vignetteTimer = setTimeout(() => {
      this.vignetteTimer = null;
      this.vignetteEl.classList.remove('active');
    }, 320);
  }

  private resolveLivingHostiles(enc: EncounterStateView): EncounterCombatantView[] {
    return enc.hostiles.filter((h) => !h.defeated && h.hp > 0);
  }

  private ensureValidTargetSelection(enc: EncounterStateView): void {
    const living = this.resolveLivingHostiles(enc);
    if (living.length === 0) {
      this.selectedTargetId = enc.hostiles[0]?.entityId ?? null;
    } else if (!this.selectedTargetId || !living.some((h) => h.entityId === this.selectedTargetId)) {
      this.selectedTargetId = living[0]!.entityId;
    }
  }

  private cycleTarget(enc: EncounterStateView, delta: number, focusRadio: boolean): boolean {
    const living = this.resolveLivingHostiles(enc);
    if (living.length === 0) return false;
    const curIdx = living.findIndex((h) => h.entityId === this.selectedTargetId);
    const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + living.length) % living.length;
    this.selectTarget(living[nextIdx]!.entityId, focusRadio);
    return true;
  }

  render(input: EncounterHudRenderInput): void {
    const enc = input.encounter;
    const wasClosed = !this.open;
    const prevFocusAction =
      document.activeElement instanceof HTMLElement
        ? (document.activeElement.dataset.encVerb ?? null)
        : null;

    if (wasClosed) {
      this.returnFocusEl = capturePlayerDrawerOpener(this.sectionEl);
      this.itemPickerOpen = false;
      this.clearCombatLog();
      if (document.pointerLockElement) {
        try {
          document.exitPointerLock?.();
        } catch {
          // ignore
        }
      }
    }
    if (enc.outcome !== 'ongoing') this.itemPickerOpen = false;

    this.open = true;
    this.currentInput = input;
    this.sectionEl.hidden = false;
    if (this.callbacks.isAudioMuted) {
      this.setAudioMuted(this.callbacks.isAudioMuted());
    }
    this.ensureValidTargetSelection(enc);

    const headerMap: Record<EncounterStateView['outcome'], [string, string, string]> = {
      victory: ['Encounter Cleared — Victory', 'emerald', `Round ${enc.round} · Victory`],
      pacified: ['Truce Reached', 'emerald', 'Pacified'],
      defeat: ['You Have Fallen', 'danger', `Round ${enc.round} · Defeated`],
      retreat: ['Disengaged', 'sky', 'Retreat'],
      ongoing: [`Encounter · Round ${enc.round}`, 'accent', 'Your Turn'],
    };
    const [hTitle, hTone, hPill] = headerMap[enc.outcome];
    this.titleEl.textContent = hTitle;
    this.statePillEl.className = `cw-drawer-pill ${hTone}`;
    this.statePillEl.textContent = hPill;

    this.renderPartyStrip(enc, input.loadout);
    this.renderTargetRadiogroup(enc);
    this.announceSummary(input.summaryText);
    this.recordCombatLog(enc, input.summaryText);

    const rewardParts: string[] = [];
    if (input.lootGranted?.length) rewardParts.push(`Loot: ${input.lootGranted.join(', ')}`);
    if (input.flagsChanged?.length) rewardParts.push(`Recorded: ${input.flagsChanged.join(', ')}`);
    this.rewardEl.hidden = rewardParts.length === 0;
    this.rewardEl.textContent = rewardParts.join(' · ');

    this.renderItemPicker(input.consumables);
    const preferredFocus = this.renderActions(input, prevFocusAction);

    if (input.damageFlash) this.triggerDamageVignette();

    const activeInside = this.cardEl.contains(document.activeElement);
    if (wasClosed || !activeInside || enc.outcome !== 'ongoing' || preferredFocus) {
      (preferredFocus ?? this.getFocusableControls()[0])?.focus();
    }
  }

  private renderPartyStrip(enc: EncounterStateView, loadout?: EquipmentLoadoutView): void {
    this.partyEl.textContent = '';

    const pRow = mkEl('div', 'cw-enc-combatant-row player');
    pRow.appendChild(mkEl('strong', 'cw-enc-combatant-name', enc.player.name));
    mkPill(pRow, `${enc.player.hp} / ${enc.player.maxHp} HP`, enc.player.hp <= 0 ? 'danger' : 'emerald');
    mkPill(
      pRow,
      `${enc.player.stamina} / ${enc.player.maxStamina} Stamina`,
      enc.player.stamina < 1 ? 'warn' : 'sky',
    );
    for (const st of enc.player.statuses) mkPill(pRow, humanizeCombatStatus(st), 'accent');
    this.partyEl.appendChild(pRow);

    const equipped = loadout?.slots.filter((sl) => sl.itemId !== null) ?? [];
    if (equipped.length > 0) {
      const gearRow = mkEl('div', 'cw-enc-gear-row');
      for (const sl of equipped) {
        const slotLbl = sl.slot.charAt(0).toUpperCase() + sl.slot.slice(1);
        mkPill(gearRow, `${slotLbl}: ${sl.itemName ?? sl.itemId}`);
      }
      this.partyEl.appendChild(gearRow);
    }

    for (const ally of enc.allies) {
      const aRow = mkEl('div', 'cw-enc-combatant-row ally');
      aRow.appendChild(mkEl('span', 'cw-enc-combatant-name', `Ally · ${ally.name}`));
      mkPill(
        aRow,
        ally.defeated ? `0 / ${ally.maxHp} HP · Fallen` : `${ally.hp} / ${ally.maxHp} HP`,
        ally.defeated ? 'danger' : 'emerald',
      );
      for (const st of ally.statuses) mkPill(aRow, humanizeCombatStatus(st));
      this.partyEl.appendChild(aRow);
    }
  }

  private renderTargetRadiogroup(enc: EncounterStateView): void {
    this.targetsEl.textContent = '';
    for (const h of enc.hostiles) {
      const sel = h.entityId === this.selectedTargetId;
      const cls = h.defeated ? 'cw-enc-target defeated' : sel ? 'cw-enc-target selected' : 'cw-enc-target';
      const btn = mkBtn(cls, '', () => {
        if (!h.defeated) this.selectTarget(h.entityId, true);
      });
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', String(sel));
      btn.tabIndex = sel ? 0 : -1;
      btn.dataset.targetId = h.entityId;
      if (h.defeated) btn.setAttribute('aria-disabled', 'true');

      btn.appendChild(mkEl('span', 'cw-enc-target-name', h.name));
      mkPill(
        btn,
        h.defeated ? `0 / ${h.maxHp} HP · Defeated` : `${h.hp} / ${h.maxHp} HP`,
        h.defeated ? 'danger' : 'accent',
      );
      if (h.statuses.length > 0) {
        const badges = mkEl('span', 'cw-enc-target-badges');
        for (const st of h.statuses) mkPill(badges, humanizeCombatStatus(st), 'sky');
        btn.appendChild(badges);
      }
      this.targetsEl.appendChild(btn);
    }
  }

  private selectTarget(entityId: string, focusRadio: boolean): void {
    this.selectedTargetId = entityId;
    for (const r of Array.from(this.targetsEl.querySelectorAll<HTMLButtonElement>('[role="radio"]'))) {
      const match = r.dataset.targetId === entityId;
      r.setAttribute('aria-checked', String(match));
      r.tabIndex = match ? 0 : -1;
      r.classList.toggle('selected', match);
      if (match && focusRadio) r.focus();
    }
  }

  private closeItemPicker(consumables: readonly InventoryItemView[]): void {
    this.itemPickerOpen = false;
    this.renderItemPicker(consumables);
    const useBtn = this.actionsEl.querySelector<HTMLButtonElement>('[data-enc-verb="use"]');
    useBtn?.setAttribute('aria-expanded', 'false');
    useBtn?.focus();
  }

  private renderItemPicker(consumables: readonly InventoryItemView[]): void {
    this.itemPickerEl.textContent = '';
    this.itemPickerEl.hidden = !this.itemPickerOpen;
    if (!this.itemPickerOpen) return;

    this.itemPickerEl.appendChild(mkEl('span', 'cw-enc-picker-label', 'Use Consumable:'));
    if (consumables.length === 0) {
      mkPill(this.itemPickerEl, 'No usable items available', 'warn');
    } else {
      for (const item of consumables) {
        const b = mkBtn(
          'player-btn sm cw-enc-item-btn',
          item.count > 1 ? `${item.name} ×${item.count}` : item.name,
          () => {
            this.itemPickerOpen = false;
            this.callbacks.onAction('use', { itemId: item.id });
          },
        );
        b.dataset.itemId = item.id;
        this.itemPickerEl.appendChild(b);
      }
    }
    this.itemPickerEl.appendChild(
      mkBtn('player-btn sm', 'Cancel', () => this.closeItemPicker(consumables)),
    );
  }

  private addActionBtn(
    verb: string,
    label: string,
    onClick: () => void,
    extraClass = '',
  ): HTMLButtonElement {
    const b = mkBtn(
      extraClass ? `player-btn cw-enc-action-btn ${extraClass}` : 'player-btn cw-enc-action-btn',
      label,
      onClick,
    );
    b.dataset.encVerb = verb;
    this.actionsEl.appendChild(b);
    return b;
  }

  private renderActions(
    input: EncounterHudRenderInput,
    prevFocusAction: string | null,
  ): HTMLElement | null {
    const enc = input.encounter;
    this.actionsEl.textContent = '';

    if (enc.outcome === 'victory' || enc.outcome === 'pacified') {
      return this.addActionBtn(
        'continue',
        'Continue Exploring (Enter)',
        () => this.callbacks.onContinueAfterVictory(),
        'primary',
      );
    }

    if (enc.outcome === 'defeat') {
      let firstBtn: HTMLButtonElement | null = null;
      if (enc.canRewind) {
        firstBtn = this.addActionBtn(
          'rewind',
          '[1] Rewind Before Encounter',
          () => this.callbacks.onRewind(),
          'primary',
        );
      }
      const wounded = this.addActionBtn(
        'press-on',
        '[2] Press On Wounded (50% HP)',
        () => this.callbacks.onPressOnWounded(),
      );
      if (input.hasSavedSlots) {
        this.addActionBtn('load-save', '[3] Load Save Slot', () => this.callbacks.onOpenLoadSave());
      }
      return firstBtn ?? wounded;
    }

    const outOfStamina = enc.player.stamina < 1;
    const strikeBtn = this.addActionBtn(
      'attack',
      outOfStamina ? '[1] Strike (0 Stamina — Guard to recover)' : '[1] Strike',
      () => {
        if (outOfStamina) {
          this.announceSummary('0 Stamina — Guard [2] to recover stamina.');
          guardBtn.focus();
          return;
        }
        this.callbacks.onAction('attack', { targetId: this.selectedTargetId ?? undefined });
      },
      outOfStamina ? 'aria-disabled' : 'primary',
    );
    if (outOfStamina) strikeBtn.setAttribute('aria-disabled', 'true');

    const guardBtn = this.addActionBtn('guard', '[2] Guard', () => this.callbacks.onAction('guard'));
    this.addActionBtn('reposition', '[3] Reposition', () =>
      this.callbacks.onAction('reposition', { targetId: this.selectedTargetId ?? undefined }),
    );
    this.addActionBtn('brace', '[B] Brace', () => this.callbacks.onAction('brace'));

    const hasConsumables = input.consumables.length > 0;
    const useBtn = this.addActionBtn(
      'use',
      hasConsumables ? `[4] Use Item (${input.consumables.length})` : '[4] Use Item (None)',
      () => {
        if (!hasConsumables) {
          this.announceSummary('No usable consumables carried in Bag.');
          return;
        }
        this.itemPickerOpen = !this.itemPickerOpen;
        useBtn.setAttribute('aria-expanded', String(this.itemPickerOpen));
        this.renderItemPicker(input.consumables);
        if (this.itemPickerOpen) {
          this.itemPickerEl.querySelector<HTMLButtonElement>('button')?.focus();
        } else {
          useBtn.focus();
        }
      },
      hasConsumables ? '' : 'aria-disabled',
    );
    useBtn.setAttribute('aria-expanded', String(this.itemPickerOpen));
    if (!hasConsumables) useBtn.setAttribute('aria-disabled', 'true');

    this.addActionBtn('disengage', '[5] Disengage', () => this.callbacks.onAction('disengage'));

    if (outOfStamina && (prevFocusAction === 'attack' || prevFocusAction === null)) {
      return guardBtn;
    }
    if (prevFocusAction) {
      const sameBtn = Array.from(this.actionsEl.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.dataset.encVerb === prevFocusAction,
      );
      if (sameBtn) return sameBtn;
    }
    return outOfStamina ? guardBtn : strikeBtn;
  }

  private getFocusableControls(): HTMLElement[] {
    return Array.from(
      this.cardEl.querySelectorAll<HTMLElement>(
        'button:not(:disabled):not([hidden]):not([tabindex="-1"]), summary:not([hidden]):not([tabindex="-1"])',
      ),
    ).filter((el) => !el.hidden && (!el.closest || !el.closest('[hidden]')));
  }

  handleKeyDown(ev: KeyboardEvent, shortcutMode: SingleKeyShortcutMode = 'single'): boolean {
    if (!this.open || !this.currentInput) return false;
    if (ev.ctrlKey || ev.metaKey) return false;
    const enc = this.currentInput.encounter;
    const activeEl = document.activeElement;

    if (
      !ev.altKey &&
      activeEl instanceof HTMLElement &&
      this.targetsEl.contains(activeEl) &&
      (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight' || ev.key === 'ArrowUp' || ev.key === 'ArrowDown')
    ) {
      const delta = ev.key === 'ArrowRight' || ev.key === 'ArrowDown' ? 1 : -1;
      if (this.cycleTarget(enc, delta, true)) ev.preventDefault();
      return true;
    }

    if (ev.key === 'Tab' && !ev.altKey) {
      const focusables = this.getFocusableControls();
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
      return true;
    }

    if (enc.outcome === 'victory' || enc.outcome === 'pacified') {
      if (
        !ev.altKey &&
        (ev.key === 'Escape' ||
          ((ev.key === 'Enter' || ev.key === ' ') &&
            activeEl !== this.logSummaryEl &&
            activeEl !== this.audioMuteBtn))
      ) {
        ev.preventDefault();
        this.callbacks.onContinueAfterVictory();
      }
      return true;
    }

    if (enc.outcome === 'defeat') {
      if (matchesCharShortcut(ev, shortcutMode)) {
        if ((ev.key === '1' || ev.code === 'Digit1') && enc.canRewind) {
          ev.preventDefault();
          this.callbacks.onRewind();
        } else if (ev.key === '2' || ev.code === 'Digit2') {
          ev.preventDefault();
          this.callbacks.onPressOnWounded();
        } else if ((ev.key === '3' || ev.code === 'Digit3') && this.currentInput.hasSavedSlots) {
          ev.preventDefault();
          this.callbacks.onOpenLoadSave();
        }
      }
      return true;
    }

    if (ev.key === 'Escape' && !ev.altKey) {
      ev.preventDefault();
      if (this.itemPickerOpen) this.closeItemPicker(this.currentInput.consumables);
      return true;
    }
    if (ev.repeat) return true;

    if (!ev.altKey && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
      if (this.resolveLivingHostiles(enc).length > 1) {
        ev.preventDefault();
        this.cycleTarget(enc, ev.key === 'ArrowRight' ? 1 : -1, false);
        return true;
      }
    }

    if (matchesCharShortcut(ev, shortcutMode)) {
      const mappedVerb = ACTION_HOTKEYS[ev.code] ?? ACTION_HOTKEYS[ev.key];
      if (mappedVerb) {
        ev.preventDefault();
        this.actionsEl.querySelector<HTMLButtonElement>(`[data-enc-verb="${mappedVerb}"]`)?.click();
      }
    }
    return true;
  }

  close(restoreFocus = true): void {
    if (!this.open) return;
    this.open = false;
    this.currentInput = null;
    this.itemPickerOpen = false;
    this.clearCombatLog();
    this.sectionEl.hidden = true;
    this.vignetteEl.classList.remove('active');
    if (this.vignetteTimer !== null) {
      clearTimeout(this.vignetteTimer);
      this.vignetteTimer = null;
    }
    const target =
      this.returnFocusEl && this.returnFocusEl.isConnected && !this.returnFocusEl.hasAttribute('hidden')
        ? this.returnFocusEl
        : this.fallbackFocusEl;
    this.returnFocusEl = null;
    if (restoreFocus && target) {
      try {
        target.focus();
      } catch {
        // ignore
      }
    }
  }

  dispose(): void {
    this.close(false);
    this.sectionEl.remove();
  }
}
