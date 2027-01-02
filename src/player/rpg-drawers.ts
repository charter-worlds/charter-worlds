// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/player/rpg-drawers.ts
// Lazy-loaded XSS-safe (`textContent`-only, zero `innerHTML`, zero inline `style="..."`)
// WCAG 2.1 AA modal drawers for Inventory (`Bag`), Quest Journal (`Quests`), Prop Action Choice,
// and 4-Tier Sandboxed Saves (`IndexedDB` / `localStorage` / `.cwsave.json` / `CW1.`).

import { matchesCharShortcut, type SingleKeyShortcutMode } from '../shared/player-state.js';
import type {
  EquipmentLoadoutView,
  HotspotActionView,
  InventoryItemView,
  QuestJournalEntryView,
  SkillCheckOutcome,
} from '../shared/rpg-types.js';
import { SNAPSHOT_MAX_JSON_BYTES } from '../shared/snapshot-codec.js';
import { mkPill, ModalDrawerShell } from './drawer-a11y.js';
import type { SaveSlotId, SaveSlotSummary, StorageTierKind } from './save-slot-manager.js';

const appendPill = mkPill;

function formatIsoShort(iso?: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 19);
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso.slice(0, 19);
  }
}

const SLOT_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  weapon: 'Weapon',
  armor: 'Armor',
  accessory: 'Accessory',
  tool: 'Tool',
  trinket: 'Trinket',
};

function formatEquipmentModifiers(
  statModifiers?: Partial<Record<'might' | 'agility' | 'will', number>>,
  resourceModifiers?: Partial<Record<'maxHp' | 'maxStamina', number>>,
): string {
  const parts: string[] = [];
  if (statModifiers) {
    if (statModifiers.might) parts.push(`${statModifiers.might > 0 ? '+' : ''}${statModifiers.might} Might`);
    if (statModifiers.agility) parts.push(`${statModifiers.agility > 0 ? '+' : ''}${statModifiers.agility} Agility`);
    if (statModifiers.will) parts.push(`${statModifiers.will > 0 ? '+' : ''}${statModifiers.will} Will`);
  }
  if (resourceModifiers) {
    if (resourceModifiers.maxHp) parts.push(`${resourceModifiers.maxHp > 0 ? '+' : ''}${resourceModifiers.maxHp} Max HP`);
    if (resourceModifiers.maxStamina) {
      parts.push(`${resourceModifiers.maxStamina > 0 ? '+' : ''}${resourceModifiers.maxStamina} Max Stamina`);
    }
  }
  return parts.join(', ');
}

// ---------------------------------------------------------------------------
// 1. Inventory Drawer (`Bag`, hotkey `KeyI`)
// ---------------------------------------------------------------------------

export interface InventoryDrawerCallbacks {
  onUseItem(itemId: string): void;
  onEquipItem?(itemId: string): void;
  onUnequipSlot?(slotOrItemId: string): void;
  onClose(): void;
}

export class InventoryDrawerController {
  private readonly shell: ModalDrawerShell;
  private readonly statusEl: HTMLDivElement;
  private readonly loadoutEl: HTMLElement;
  private readonly listEl: HTMLDivElement;
  private readonly callbacks: InventoryDrawerCallbacks;

  constructor(
    mountParent: HTMLElement,
    callbacks: InventoryDrawerCallbacks,
    fallbackFocusEl?: HTMLElement | null,
  ) {
    this.callbacks = callbacks;
    this.shell = new ModalDrawerShell({
      id: 'rpg-bag-drawer',
      titleId: 'cw-bag-title',
      title: 'Inventory',
      closeLabel: 'Close (Esc)',
      mountParent,
      fallbackFocusEl,
      onClose: () => this.callbacks.onClose(),
    });

    this.statusEl = document.createElement('div');
    this.statusEl.className = 'cw-dialogue-notice';
    this.statusEl.setAttribute('role', 'status');
    this.statusEl.setAttribute('aria-live', 'polite');
    this.statusEl.hidden = true;

    this.loadoutEl = document.createElement('section');
    this.loadoutEl.className = 'cw-loadout-section';
    this.loadoutEl.setAttribute('aria-label', 'Equipment Loadout');
    this.loadoutEl.hidden = true;

    this.listEl = document.createElement('div');
    this.listEl.className = 'cw-drawer-list';

    this.shell.bodyEl.appendChild(this.statusEl);
    this.shell.bodyEl.appendChild(this.loadoutEl);
    this.shell.bodyEl.appendChild(this.listEl);
  }

  isOpen(): boolean {
    return this.shell.isOpen();
  }

  getElement(): HTMLElement {
    return this.shell.backdropEl;
  }

  render(
    items: readonly InventoryItemView[],
    statusMessage?: string,
    loadout?: EquipmentLoadoutView | null,
    playerTags?: readonly string[],
  ): void {
    const equippedCount = loadout ? loadout.slots.filter((s) => s.itemId !== null).length : 0;
    const totalCount = items.reduce((sum, it) => sum + it.count, 0) + equippedCount;
    this.shell.titleEl.textContent = totalCount > 0 ? `Inventory (${totalCount})` : 'Inventory';

    if (statusMessage) {
      this.statusEl.hidden = false;
      this.statusEl.textContent = statusMessage;
    } else {
      this.statusEl.hidden = true;
      this.statusEl.textContent = '';
    }

    let firstFocus: HTMLElement | null = null;

    // 5-Slot Equipment Loadout & Effective Stat Preview
    this.loadoutEl.textContent = '';
    if (loadout) {
      this.loadoutEl.hidden = false;
      const headRow = document.createElement('div');
      headRow.className = 'cw-loadout-head';

      const h3 = document.createElement('h3');
      h3.className = 'cw-drawer-section-title';
      h3.textContent = 'Equipped Loadout (5 Slots)';
      headRow.appendChild(h3);

      const statsBar = document.createElement('div');
      statsBar.className = 'cw-loadout-stats';
      statsBar.setAttribute('aria-label', 'Effective combat stats');
      const fmtStat = (label: string, eff: number, base: number) =>
        eff !== base ? `${label} ${eff} (${base}${eff > base ? `+${eff - base}` : eff - base})` : `${label} ${eff}`;
      appendPill(statsBar, `${loadout.vitals.hp} / ${loadout.vitals.maxHp} HP`, 'emerald');
      appendPill(statsBar, `${loadout.vitals.stamina} / ${loadout.vitals.maxStamina} Stamina`, 'sky');
      appendPill(statsBar, fmtStat('Might', loadout.effectiveStats.might, loadout.baseStats.might), 'accent');
      appendPill(statsBar, fmtStat('Agility', loadout.effectiveStats.agility, loadout.baseStats.agility));
      appendPill(statsBar, fmtStat('Will', loadout.effectiveStats.will, loadout.baseStats.will));
      headRow.appendChild(statsBar);
      this.loadoutEl.appendChild(headRow);

      const grid = document.createElement('div');
      grid.className = 'cw-loadout-grid';

      for (const slot of loadout.slots) {
        const slotCard = document.createElement('div');
        slotCard.className = slot.itemId ? 'cw-loadout-slot filled' : 'cw-loadout-slot empty';
        slotCard.dataset.slot = slot.slot;

        const info = document.createElement('div');
        info.className = 'cw-loadout-slot-info';

        const slotLbl = document.createElement('span');
        slotLbl.className = 'cw-loadout-slot-label';
        slotLbl.textContent = SLOT_DISPLAY_NAMES[slot.slot] ?? slot.slot;
        info.appendChild(slotLbl);

        const itemLbl = document.createElement('span');
        itemLbl.className = 'cw-loadout-slot-item';
        itemLbl.textContent = slot.itemId ? (slot.itemName ?? slot.itemId) : 'Empty';
        info.appendChild(itemLbl);

        const modText = formatEquipmentModifiers(slot.statModifiers, slot.resourceModifiers);
        if (modText) {
          appendPill(info, modText, 'sky');
        }
        slotCard.appendChild(info);

        if (slot.itemId && this.callbacks.onUnequipSlot) {
          const unBtn = document.createElement('button');
          unBtn.type = 'button';
          unBtn.className = 'player-btn sm cw-loadout-btn';
          unBtn.textContent = 'Unequip';
          unBtn.setAttribute('aria-label', `Unequip ${slot.itemName ?? slot.itemId} from ${slot.slot}`);
          unBtn.addEventListener('click', () => this.callbacks.onUnequipSlot?.(slot.slot));
          slotCard.appendChild(unBtn);
          if (!firstFocus) firstFocus = unBtn;
        }

        grid.appendChild(slotCard);
      }

      this.loadoutEl.appendChild(grid);
    } else {
      this.loadoutEl.hidden = true;
    }

    const tagSet = new Set(playerTags ?? []);
    this.listEl.textContent = '';

    if (items.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'cw-drawer-empty';
      empty.textContent =
        equippedCount > 0 ? 'No unequipped items carried in your bag.' : 'Your bag is empty.';
      this.listEl.appendChild(empty);
    } else {
      for (const item of items) {
        const card = document.createElement('article');
        card.className = 'cw-drawer-item';
        card.dataset.itemId = item.id;

        const top = document.createElement('div');
        top.className = 'cw-drawer-item-top';

        const nameRow = document.createElement('div');
        nameRow.className = 'cw-drawer-item-title-row';

        const heading = document.createElement('h3');
        heading.className = 'cw-drawer-item-name';
        heading.textContent = item.count > 1 ? `${item.name} ×${item.count}` : item.name;
        nameRow.appendChild(heading);

        if (item.unique) appendPill(nameRow, 'Unique', 'accent');
        if (item.usable) {
          appendPill(nameRow, item.usable.consumeOnUse ? 'Consumable' : 'Reusable', 'sky');
        }
        const slotTag = item.equipment?.slot ?? item.slot;
        if (slotTag) appendPill(nameRow, SLOT_DISPLAY_NAMES[slotTag] ?? slotTag);
        const rarityTag = item.equipment?.rarity ?? item.rarity;
        if (rarityTag) appendPill(nameRow, rarityTag);

        const modText = item.equipment
          ? formatEquipmentModifiers(item.equipment.statModifiers, item.equipment.resourceModifiers)
          : '';
        if (modText) appendPill(nameRow, modText, 'emerald');

        top.appendChild(nameRow);

        const actionWrap = document.createElement('div');
        actionWrap.className = 'cw-drawer-item-actions';

        if (item.equipment && this.callbacks.onEquipItem) {
          const reqTags = item.equipment.requiredTags ?? [];
          const missingTags =
            playerTags !== undefined ? reqTags.filter((t) => !tagSet.has(t)) : [];
          const eqBtn = document.createElement('button');
          eqBtn.type = 'button';
          eqBtn.className = 'player-btn sm cw-drawer-action-btn';
          eqBtn.textContent = 'Equip';
          eqBtn.setAttribute('aria-label', `Equip ${item.name}`);
          eqBtn.disabled = missingTags.length > 0;
          eqBtn.addEventListener('click', () => {
            if (!eqBtn.disabled) this.callbacks.onEquipItem?.(item.id);
          });
          actionWrap.appendChild(eqBtn);
          if (!firstFocus && !eqBtn.disabled) firstFocus = eqBtn;
          if (missingTags.length > 0) {
            appendPill(actionWrap, `Requires: ${missingTags.join(', ')}`, 'warn');
          }
        }

        if (item.usable) {
          const useBtn = document.createElement('button');
          useBtn.type = 'button';
          useBtn.className = 'player-btn sm cw-drawer-action-btn';
          useBtn.textContent = 'Use';
          useBtn.setAttribute('aria-label', `Use ${item.name}`);
          useBtn.disabled = !item.usable.canUseHere;
          useBtn.addEventListener('click', () => {
            if (!useBtn.disabled) this.callbacks.onUseItem(item.id);
          });
          actionWrap.appendChild(useBtn);
          if (!firstFocus && !useBtn.disabled) firstFocus = useBtn;

          if (!item.usable.canUseHere && item.usable.blockedReason) {
            appendPill(actionWrap, item.usable.blockedReason, 'warn');
          }
        }

        if (actionWrap.children.length > 0) {
          top.appendChild(actionWrap);
        }

        card.appendChild(top);

        if (item.description) {
          const desc = document.createElement('p');
          desc.className = 'cw-drawer-item-desc';
          desc.textContent = item.description;
          card.appendChild(desc);
        }

        this.listEl.appendChild(card);
      }
    }

    this.shell.show(firstFocus ?? this.shell.closeBtn);
  }

  close(restoreFocus = true): void {
    this.shell.hide(restoreFocus);
  }

  handleKeyDown(ev: KeyboardEvent, shortcutMode: SingleKeyShortcutMode = 'single'): boolean {
    if (!this.shell.isOpen()) return false;
    if (ev.ctrlKey || ev.metaKey) return false;
    if (ev.code === 'KeyI' && !ev.repeat && matchesCharShortcut(ev, shortcutMode)) {
      ev.preventDefault();
      this.callbacks.onClose();
      return true;
    }
    return this.shell.handleKeyDown(ev, { shortcutMode });
  }

  dispose(): void {
    this.shell.dispose();
  }
}

// ---------------------------------------------------------------------------
// 2. Quest Journal Drawer (`Quests`, hotkey `KeyJ`)
// ---------------------------------------------------------------------------

export interface QuestJournalDrawerCallbacks {
  onClose(): void;
}

export class QuestJournalDrawerController {
  private readonly shell: ModalDrawerShell;
  private readonly listEl: HTMLDivElement;
  private readonly callbacks: QuestJournalDrawerCallbacks;

  constructor(
    mountParent: HTMLElement,
    callbacks: QuestJournalDrawerCallbacks,
    fallbackFocusEl?: HTMLElement | null,
  ) {
    this.callbacks = callbacks;
    this.shell = new ModalDrawerShell({
      id: 'rpg-quests-drawer',
      titleId: 'cw-quests-title',
      title: 'Quest Journal',
      closeLabel: 'Close (Esc)',
      mountParent,
      fallbackFocusEl,
      onClose: () => this.callbacks.onClose(),
    });

    this.listEl = document.createElement('div');
    this.listEl.className = 'cw-drawer-list';
    this.shell.bodyEl.appendChild(this.listEl);
  }

  isOpen(): boolean {
    return this.shell.isOpen();
  }

  getElement(): HTMLElement {
    return this.shell.backdropEl;
  }

  render(quests: readonly QuestJournalEntryView[]): void {
    const active = quests.filter((q) => q.status === 'active');
    const finished = quests.filter((q) => q.status !== 'active');
    this.shell.titleEl.textContent =
      active.length > 0 ? `Quest Journal (${active.length} Active)` : 'Quest Journal';

    this.listEl.textContent = '';

    if (quests.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'cw-drawer-empty';
      empty.textContent = 'No quests recorded yet.';
      this.listEl.appendChild(empty);
    } else {
      if (active.length > 0) {
        this.appendSection('Active Quests', active);
      }
      if (finished.length > 0) {
        this.appendSection('Completed & Failed', finished);
      }
    }

    this.shell.show(this.shell.closeBtn);
  }

  private appendSection(headingText: string, entries: readonly QuestJournalEntryView[]): void {
    const sec = document.createElement('section');
    sec.className = 'cw-quest-section';

    const secHeading = document.createElement('h3');
    secHeading.className = 'cw-drawer-section-title';
    secHeading.textContent = headingText;
    sec.appendChild(secHeading);

    for (const q of entries) {
      const card = document.createElement('article');
      card.className = `cw-drawer-item cw-quest-card ${q.status}`;
      card.dataset.questId = q.questId;

      const top = document.createElement('div');
      top.className = 'cw-drawer-item-title-row';

      const nameEl = document.createElement('h4');
      nameEl.className = 'cw-drawer-item-name';
      nameEl.textContent = q.name;
      top.appendChild(nameEl);

      const badgeLabel =
        q.status === 'completed' ? 'Completed' : q.status === 'failed' ? 'Failed' : 'Active';
      const badgeTone =
        q.status === 'completed' ? 'emerald' : q.status === 'failed' ? 'danger' : 'accent';
      appendPill(top, badgeLabel, badgeTone);
      card.appendChild(top);

      if (q.description) {
        const qDesc = document.createElement('p');
        qDesc.className = 'cw-drawer-item-desc';
        qDesc.textContent = q.description;
        card.appendChild(qDesc);
      }

      const stagesWrap = document.createElement('div');
      stagesWrap.className = 'cw-quest-stages';

      for (const st of q.stages) {
        if (st.status === 'locked') continue;
        const stEl = document.createElement('div');
        stEl.className = `cw-quest-stage ${st.status}`;

        const stHead = document.createElement('div');
        stHead.className = 'cw-quest-stage-head';

        const prefix = st.status === 'completed' ? '✓ ' : st.status === 'failed' ? '✗ ' : '● ';
        const stTitle = document.createElement('span');
        stTitle.className = 'cw-quest-stage-name';
        stTitle.textContent = `${prefix}${st.name}`;
        stHead.appendChild(stTitle);

        if (st.progressRequired !== undefined) {
          const count = st.progressCount ?? 0;
          appendPill(stHead, `${count} / ${st.progressRequired}`, 'sky');
        }
        stEl.appendChild(stHead);

        if (st.description) {
          const stDesc = document.createElement('p');
          stDesc.className = 'cw-quest-stage-desc';
          stDesc.textContent = st.description;
          stEl.appendChild(stDesc);
        }

        if (st.objectives.length > 0) {
          const ul = document.createElement('ul');
          ul.className = 'cw-quest-objectives';
          for (const obj of st.objectives) {
            const li = document.createElement('li');
            li.textContent = obj;
            ul.appendChild(li);
          }
          stEl.appendChild(ul);
        }

        stagesWrap.appendChild(stEl);
      }

      card.appendChild(stagesWrap);
      sec.appendChild(card);
    }

    this.listEl.appendChild(sec);
  }

  close(restoreFocus = true): void {
    this.shell.hide(restoreFocus);
  }

  handleKeyDown(ev: KeyboardEvent, shortcutMode: SingleKeyShortcutMode = 'single'): boolean {
    if (!this.shell.isOpen()) return false;
    if (ev.ctrlKey || ev.metaKey) return false;
    if (ev.code === 'KeyJ' && !ev.repeat && matchesCharShortcut(ev, shortcutMode)) {
      ev.preventDefault();
      this.callbacks.onClose();
      return true;
    }
    return this.shell.handleKeyDown(ev, { shortcutMode });
  }

  dispose(): void {
    this.shell.dispose();
  }
}

// ---------------------------------------------------------------------------
// 3. Prop Action Choice Drawer
// ---------------------------------------------------------------------------

export interface PropChoiceDrawerCallbacks {
  onSelectTransition(roomId: string, interactableId: string, transitionId: string): void;
  onClose(): void;
  resolveItemName?(itemId: string): string;
}

export class PropChoiceDrawerController {
  private readonly shell: ModalDrawerShell;
  private readonly descEl: HTMLParagraphElement;
  private readonly checkEl: HTMLDivElement;
  private readonly choicesEl: HTMLDivElement;
  private readonly callbacks: PropChoiceDrawerCallbacks;
  private currentView: HotspotActionView | null = null;

  constructor(
    mountParent: HTMLElement,
    callbacks: PropChoiceDrawerCallbacks,
    fallbackFocusEl?: HTMLElement | null,
  ) {
    this.callbacks = callbacks;
    this.shell = new ModalDrawerShell({
      id: 'rpg-prop-drawer',
      titleId: 'cw-prop-title',
      title: 'Interact',
      closeLabel: 'Leave (Esc)',
      mountParent,
      fallbackFocusEl,
      onClose: () => this.callbacks.onClose(),
    });

    this.descEl = document.createElement('p');
    this.descEl.className = 'cw-dialogue-line cw-prop-inspect';

    this.checkEl = document.createElement('div');
    this.checkEl.className = 'cw-dialogue-check';
    this.checkEl.setAttribute('role', 'status');
    this.checkEl.setAttribute('aria-live', 'polite');
    this.checkEl.hidden = true;

    this.choicesEl = document.createElement('div');
    this.choicesEl.className = 'cw-dialogue-choices';
    this.choicesEl.setAttribute('role', 'group');
    this.choicesEl.setAttribute('aria-label', 'Prop actions');

    this.shell.bodyEl.appendChild(this.descEl);
    this.shell.bodyEl.appendChild(this.checkEl);
    this.shell.bodyEl.appendChild(this.choicesEl);
  }

  isOpen(): boolean {
    return this.shell.isOpen();
  }

  getElement(): HTMLElement {
    return this.shell.backdropEl;
  }

  render(view: HotspotActionView, lastCheck?: SkillCheckOutcome | null): void {
    this.currentView = view;
    this.shell.titleEl.textContent = view.title;
    this.descEl.textContent = view.inspectText;

    if (lastCheck) {
      this.checkEl.hidden = false;
      this.checkEl.className = lastCheck.passed
        ? 'cw-dialogue-check pass'
        : 'cw-dialogue-check fail';
      this.checkEl.textContent = lastCheck.summary;
    } else {
      this.checkEl.hidden = true;
      this.checkEl.textContent = '';
    }

    this.choicesEl.textContent = '';
    let firstFocusable: HTMLButtonElement | null = null;

    view.transitions.forEach((tr, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cw-dialogue-choice';
      btn.dataset.transitionId = tr.id;
      btn.disabled = !tr.available;

      const kbd = document.createElement('span');
      kbd.className = 'cw-dialogue-kbd';
      kbd.textContent = String(idx + 1);
      btn.appendChild(kbd);

      const label = document.createElement('span');
      label.className = 'cw-dialogue-choice-label';
      label.textContent =
        !tr.available && tr.lockedReason ? `${tr.label} (${tr.lockedReason})` : tr.label;
      btn.appendChild(label);

      if (tr.blockedEquippedOnly) {
        const eqPill = document.createElement('span');
        eqPill.className = 'cw-drawer-pill warn';
        eqPill.textContent = 'Equipped — unequip in Bag [I] first';
        btn.appendChild(eqPill);
      } else if (tr.consumesItems.length > 0) {
        const names = tr.consumesItems.map((id) => this.callbacks.resolveItemName?.(id) ?? id);
        const costPill = document.createElement('span');
        costPill.className = 'cw-drawer-pill warn';
        costPill.textContent = `Consumes: ${names.join(', ')}`;
        btn.appendChild(costPill);
      }

      if (tr.skillCheck) {
        const spent = Boolean(tr.skillCheck.alreadyFailed && !tr.skillCheck.retryable);
        const pill = document.createElement('span');
        pill.className = spent ? 'cw-dialogue-skill spent' : 'cw-dialogue-skill';
        pill.textContent = spent
          ? `[${tr.skillCheck.expression} DC ${tr.skillCheck.dc} · Failed]`
          : `[${tr.skillCheck.expression} vs DC ${tr.skillCheck.dc}]`;
        btn.appendChild(pill);
      }

      btn.addEventListener('click', () => {
        if (!btn.disabled) {
          this.callbacks.onSelectTransition(view.roomId, view.interactableId, tr.id);
        }
      });

      this.choicesEl.appendChild(btn);
      if (!firstFocusable && !btn.disabled) {
        firstFocusable = btn;
      }
    });

    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.className = 'cw-dialogue-choice cw-dialogue-done';
    leaveBtn.textContent = 'Leave (Esc)';
    leaveBtn.addEventListener('click', () => this.callbacks.onClose());
    this.choicesEl.appendChild(leaveBtn);

    this.shell.show(firstFocusable ?? leaveBtn);
  }

  close(restoreFocus = true): void {
    this.currentView = null;
    this.shell.hide(restoreFocus);
  }

  handleKeyDown(ev: KeyboardEvent, shortcutMode: SingleKeyShortcutMode = 'single'): boolean {
    if (!this.shell.isOpen() || !this.currentView) return false;
    const view = this.currentView;
    return this.shell.handleKeyDown(ev, {
      shortcutMode,
      onDigit: (idx) => {
        const tr = view.transitions[idx];
        if (!tr || !tr.available) return false;
        this.callbacks.onSelectTransition(view.roomId, view.interactableId, tr.id);
        return true;
      },
    });
  }

  dispose(): void {
    this.shell.dispose();
  }
}

// ---------------------------------------------------------------------------
// 4. Sandboxed 4-Tier Saves Drawer (`Saves`)
// ---------------------------------------------------------------------------

export interface PendingExternalMismatch {
  sourceLabel: string;
  rawJson: string;
  savedPackHash: string;
}

export interface SavesDrawerRenderState {
  tier: StorageTierKind;
  statusLabel: string;
  slots: readonly SaveSlotSummary[];
  feedbackMessage?: string;
  feedbackTone?: 'info' | 'warn' | 'error';
  clipboardCode?: string;
  externalMismatch?: PendingExternalMismatch | null;
}

export interface SavesDrawerCallbacks {
  onSaveSlot(slotId: SaveSlotId): void;
  onLoadSlot(slotId: SaveSlotId): void;
  onDeleteSlot(slotId: SaveSlotId): void;
  onMigrateRaw(rawJson: string, sourceLabel: string): void;
  onDownloadBackup(rawJson: string, filenameHint: string): void;
  onDownloadCurrent(): void;
  onImportFile(rawJson: string, filename: string): void;
  onImportFileError?(message: string): void;
  onCopyClipboardCode(): void;
  onLoadClipboardCode(rawCode: string): void;
  onDismissMismatch(): void;
  onClose(): void;
}

export class SavesDrawerController {
  private readonly shell: ModalDrawerShell;
  private readonly tierBannerEl: HTMLDivElement;
  private readonly feedbackEl: HTMLDivElement;
  private readonly mismatchHostEl: HTMLDivElement;
  private readonly slotsSectionEl: HTMLElement;
  private readonly slotsListEl: HTMLDivElement;
  private readonly codeTextareaEl: HTMLTextAreaElement;
  private readonly fileInputEl: HTMLInputElement;
  private readonly callbacks: SavesDrawerCallbacks;

  constructor(
    mountParent: HTMLElement,
    callbacks: SavesDrawerCallbacks,
    fallbackFocusEl?: HTMLElement | null,
  ) {
    this.callbacks = callbacks;
    this.shell = new ModalDrawerShell({
      id: 'rpg-saves-drawer',
      titleId: 'cw-saves-title',
      title: 'Saves & Checkpoints',
      closeLabel: 'Close (Esc)',
      mountParent,
      fallbackFocusEl,
      onClose: () => this.callbacks.onClose(),
    });

    this.tierBannerEl = document.createElement('div');
    this.tierBannerEl.className = 'cw-saves-tier';
    this.tierBannerEl.setAttribute('role', 'status');

    this.feedbackEl = document.createElement('div');
    this.feedbackEl.className = 'cw-dialogue-notice';
    this.feedbackEl.setAttribute('role', 'status');
    this.feedbackEl.setAttribute('aria-live', 'polite');
    this.feedbackEl.hidden = true;

    this.mismatchHostEl = document.createElement('div');
    this.mismatchHostEl.className = 'cw-saves-mismatch';
    this.mismatchHostEl.hidden = true;

    this.slotsSectionEl = document.createElement('section');
    this.slotsSectionEl.className = 'cw-saves-section';
    const slotsHeading = document.createElement('h3');
    slotsHeading.className = 'cw-drawer-section-title';
    slotsHeading.textContent = 'Browser Save Slots';
    this.slotsListEl = document.createElement('div');
    this.slotsListEl.className = 'cw-drawer-list';
    this.slotsSectionEl.appendChild(slotsHeading);
    this.slotsSectionEl.appendChild(this.slotsListEl);

    // Tier 3: Portable .cwsave.json file
    const fileSec = document.createElement('section');
    fileSec.className = 'cw-saves-section';
    const fileHeading = document.createElement('h3');
    fileHeading.className = 'cw-drawer-section-title';
    fileHeading.textContent = 'Portable Save File (.cwsave.json)';
    const fileRow = document.createElement('div');
    fileRow.className = 'cw-saves-btn-row';

    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.className = 'player-btn sm';
    dlBtn.textContent = 'Download .cwsave.json';
    dlBtn.addEventListener('click', () => this.callbacks.onDownloadCurrent());

    const importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.className = 'player-btn sm';
    importBtn.textContent = 'Import .cwsave.json';

    this.fileInputEl = document.createElement('input');
    this.fileInputEl.type = 'file';
    this.fileInputEl.accept = '.json,.cwsave.json,application/json';
    this.fileInputEl.className = 'cw-sr-only';
    this.fileInputEl.tabIndex = -1;
    this.fileInputEl.setAttribute('tabindex', '-1');
    this.fileInputEl.setAttribute('aria-hidden', 'true');
    this.fileInputEl.setAttribute('aria-label', 'Import .cwsave.json save file');
    this.fileInputEl.addEventListener('change', () => {
      const file = this.fileInputEl.files?.[0];
      this.fileInputEl.value = '';
      if (!file) return;
      if (typeof file.size === 'number' && file.size > SNAPSHOT_MAX_JSON_BYTES) {
        this.reportImportError(
          `Save file "${file.name}" exceeds the ${Math.round(SNAPSHOT_MAX_JSON_BYTES / 1024)} KiB limit (${Math.ceil(file.size / 1024)} KiB).`,
        );
        return;
      }
      Promise.resolve()
        .then(() => file.text())
        .then((text) => this.callbacks.onImportFile(text, file.name))
        .catch((err) => {
          this.reportImportError(
            `Could not read save file "${file.name}": ${err instanceof Error ? err.message : String(err)}`,
          );
        });
    });
    importBtn.addEventListener('click', () => this.fileInputEl.click());

    fileRow.appendChild(dlBtn);
    fileRow.appendChild(importBtn);
    fileRow.appendChild(this.fileInputEl);
    fileSec.appendChild(fileHeading);
    fileSec.appendChild(fileRow);

    // Tier 4: CW1. Clipboard Code
    const codeSec = document.createElement('section');
    codeSec.className = 'cw-saves-section';
    const codeHeading = document.createElement('h3');
    codeHeading.className = 'cw-drawer-section-title';
    codeHeading.textContent = 'Clipboard Save Code (CW1.)';

    const codeLabel = document.createElement('label');
    codeLabel.className = 'cw-saves-label';
    codeLabel.htmlFor = 'cw-save-code-input';
    codeLabel.textContent = 'Copy or paste a CW1. save code for sandboxed browsers or cross-device play:';

    this.codeTextareaEl = document.createElement('textarea');
    this.codeTextareaEl.id = 'cw-save-code-input';
    this.codeTextareaEl.className = 'cw-saves-textarea';
    this.codeTextareaEl.rows = 3;
    this.codeTextareaEl.placeholder = 'CW1.H4sI…';

    const codeRow = document.createElement('div');
    codeRow.className = 'cw-saves-btn-row';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'player-btn sm';
    copyBtn.textContent = 'Copy CW1. Code';
    copyBtn.addEventListener('click', () => this.callbacks.onCopyClipboardCode());

    const loadCodeBtn = document.createElement('button');
    loadCodeBtn.type = 'button';
    loadCodeBtn.className = 'player-btn sm';
    loadCodeBtn.textContent = 'Load CW1. Code';
    loadCodeBtn.addEventListener('click', () =>
      this.callbacks.onLoadClipboardCode(this.codeTextareaEl.value),
    );

    codeRow.appendChild(copyBtn);
    codeRow.appendChild(loadCodeBtn);
    codeSec.appendChild(codeHeading);
    codeSec.appendChild(codeLabel);
    codeSec.appendChild(this.codeTextareaEl);
    codeSec.appendChild(codeRow);

    this.shell.bodyEl.appendChild(this.tierBannerEl);
    this.shell.bodyEl.appendChild(this.feedbackEl);
    this.shell.bodyEl.appendChild(this.mismatchHostEl);
    this.shell.bodyEl.appendChild(this.slotsSectionEl);
    this.shell.bodyEl.appendChild(fileSec);
    this.shell.bodyEl.appendChild(codeSec);
  }

  isOpen(): boolean {
    return this.shell.isOpen();
  }

  getElement(): HTMLElement {
    return this.shell.backdropEl;
  }

  private showFeedback(message: string, tone: 'info' | 'warn' | 'error' = 'info'): void {
    this.feedbackEl.hidden = false;
    this.feedbackEl.className =
      tone === 'error'
        ? 'cw-dialogue-check fail'
        : tone === 'warn'
          ? 'cw-saves-warn'
          : 'cw-dialogue-notice';
    this.feedbackEl.textContent = message;
  }

  private reportImportError(message: string): void {
    this.showFeedback(message, 'error');
    this.callbacks.onImportFileError?.(message);
  }

  render(state: SavesDrawerRenderState, focusDrawer = true): void {
    this.tierBannerEl.textContent = state.statusLabel;
    this.tierBannerEl.className =
      state.tier === 'indexeddb' || state.tier === 'localstorage'
        ? 'cw-saves-tier active'
        : 'cw-saves-tier portable';

    if (state.feedbackMessage) {
      this.showFeedback(state.feedbackMessage, state.feedbackTone ?? 'info');
    } else {
      this.feedbackEl.hidden = true;
      this.feedbackEl.textContent = '';
    }

    if (state.clipboardCode !== undefined) {
      this.codeTextareaEl.value = state.clipboardCode;
    }

    // External pack-mismatch recovery panel
    this.mismatchHostEl.textContent = '';
    if (state.externalMismatch) {
      this.mismatchHostEl.hidden = false;
      const m = state.externalMismatch;
      const head = document.createElement('div');
      head.className = 'cw-drawer-item-title-row';
      appendPill(head, 'Updated World Version', 'warn');
      const title = document.createElement('span');
      title.className = 'cw-drawer-item-name';
      title.textContent = m.sourceLabel;
      head.appendChild(title);

      const note = document.createElement('p');
      note.className = 'cw-drawer-item-desc';
      note.textContent =
        'This save was created on an older build of this world. Silent load is disabled; you can safely migrate still-valid flags, items, and prop states or download a backup first.';

      const actions = document.createElement('div');
      actions.className = 'cw-saves-btn-row';

      const migBtn = document.createElement('button');
      migBtn.type = 'button';
      migBtn.className = 'player-btn sm cw-drawer-action-btn';
      migBtn.textContent = 'Migrate Progress & Load';
      migBtn.addEventListener('click', () => this.callbacks.onMigrateRaw(m.rawJson, m.sourceLabel));

      const bakBtn = document.createElement('button');
      bakBtn.type = 'button';
      bakBtn.className = 'player-btn sm';
      bakBtn.textContent = 'Download .cwsave.json Backup';
      bakBtn.addEventListener('click', () => this.callbacks.onDownloadBackup(m.rawJson, 'backup'));

      const disBtn = document.createElement('button');
      disBtn.type = 'button';
      disBtn.className = 'player-btn sm';
      disBtn.textContent = 'Dismiss';
      disBtn.addEventListener('click', () => this.callbacks.onDismissMismatch());

      actions.appendChild(migBtn);
      actions.appendChild(bakBtn);
      actions.appendChild(disBtn);

      this.mismatchHostEl.appendChild(head);
      this.mismatchHostEl.appendChild(note);
      this.mismatchHostEl.appendChild(actions);
    } else {
      this.mismatchHostEl.hidden = true;
    }

    // Browser slots section (visible whenever IndexedDB or localStorage is certified)
    const showBrowserSlots = state.tier === 'indexeddb' || state.tier === 'localstorage';
    this.slotsSectionEl.hidden = !showBrowserSlots;
    this.slotsListEl.textContent = '';

    if (showBrowserSlots) {
      for (const slot of state.slots) {
        const row = document.createElement('article');
        row.className = 'cw-drawer-item cw-save-slot-row';
        row.dataset.slotId = slot.slotId;

        const info = document.createElement('div');
        info.className = 'cw-save-slot-info';

        const titleRow = document.createElement('div');
        titleRow.className = 'cw-drawer-item-title-row';
        const nameEl = document.createElement('h4');
        nameEl.className = 'cw-drawer-item-name';
        nameEl.textContent = slot.label;
        titleRow.appendChild(nameEl);

        if (slot.packMismatch) {
          appendPill(titleRow, 'Updated World Version', 'warn');
        } else if (slot.corrupt) {
          appendPill(titleRow, 'Unreadable', 'danger');
        }
        info.appendChild(titleRow);

        const meta = document.createElement('p');
        meta.className = 'cw-drawer-item-desc';
        if (slot.empty) {
          meta.textContent = 'Empty slot';
        } else if (slot.corrupt) {
          meta.textContent = 'Corrupted or incompatible browser entry.';
        } else {
          const ts = formatIsoShort(slot.savedAt);
          const hashPart = slot.stateHash ? ` · #${slot.stateHash.slice(0, 8)}` : '';
          meta.textContent = `${slot.roomName ?? slot.roomId ?? 'Unknown Room'} · ${ts}${hashPart}`;
        }
        info.appendChild(meta);

        const actions = document.createElement('div');
        actions.className = 'cw-saves-btn-row';

        if (slot.slotId !== 'autosave') {
          const saveBtn = document.createElement('button');
          saveBtn.type = 'button';
          saveBtn.className = 'player-btn sm';
          saveBtn.textContent = slot.empty ? 'Save' : 'Overwrite';
          saveBtn.setAttribute('aria-label', `${slot.empty ? 'Save to' : 'Overwrite'} ${slot.label}`);
          saveBtn.addEventListener('click', () => this.callbacks.onSaveSlot(slot.slotId));
          actions.appendChild(saveBtn);
        }

        if (!slot.empty && !slot.corrupt && slot.packMismatch && slot.rawJson) {
          const migBtn = document.createElement('button');
          migBtn.type = 'button';
          migBtn.className = 'player-btn sm cw-drawer-action-btn';
          migBtn.textContent = 'Migrate Progress & Load';
          migBtn.addEventListener('click', () =>
            this.callbacks.onMigrateRaw(slot.rawJson!, slot.label),
          );

          const bakBtn = document.createElement('button');
          bakBtn.type = 'button';
          bakBtn.className = 'player-btn sm';
          bakBtn.textContent = 'Download .cwsave.json Backup';
          bakBtn.addEventListener('click', () =>
            this.callbacks.onDownloadBackup(slot.rawJson!, slot.slotId),
          );

          actions.appendChild(migBtn);
          actions.appendChild(bakBtn);
        } else if (!slot.empty && !slot.corrupt) {
          const loadBtn = document.createElement('button');
          loadBtn.type = 'button';
          loadBtn.className = 'player-btn sm cw-drawer-action-btn';
          loadBtn.textContent = 'Load';
          loadBtn.setAttribute('aria-label', `Load ${slot.label}`);
          loadBtn.addEventListener('click', () => this.callbacks.onLoadSlot(slot.slotId));
          actions.appendChild(loadBtn);
        }

        if (!slot.empty) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'player-btn sm';
          delBtn.textContent = 'Delete';
          delBtn.setAttribute('aria-label', `Delete ${slot.label}`);
          delBtn.addEventListener('click', () => this.callbacks.onDeleteSlot(slot.slotId));
          actions.appendChild(delBtn);
        }

        row.appendChild(info);
        row.appendChild(actions);
        this.slotsListEl.appendChild(row);
      }
    }

    if (focusDrawer) {
      this.shell.show(this.shell.closeBtn);
    }
  }

  close(restoreFocus = true): void {
    this.shell.hide(restoreFocus);
  }

  handleKeyDown(ev: KeyboardEvent): boolean {
    return this.shell.handleKeyDown(ev);
  }

  dispose(): void {
    this.shell.dispose();
  }
}
