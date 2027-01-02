// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/modal-focus-and-a11y.test.ts
// Regression tests for WCAG 2.2 SC 2.4.3 (Focus Order), SC 2.4.7 (Focus Visible),
// and SC 1.4.2 (Audio Control) across Studio and the standalone Web Player.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  captureStudioModalOpener,
  getStudioFocusableElements,
  restoreStudioModalFocus,
} from '../src/client/modal-focus.js';
import { DialogueDrawerController } from '../src/player/dialogue-drawer.js';
import { EncounterHudController } from '../src/player/encounter-hud.js';
import { createPlayerHelpController, type PlayerComfortState } from '../src/player/player-help.js';
import { SavesDrawerController } from '../src/player/rpg-drawers.js';
import { createLazyPlayerRpgController } from '../src/player/rpg-engine.js';
import {
  getFallbackRoomOccupants,
  matchesCharShortcut,
  shouldDismissLoreCardOnKey,
  type SingleKeyShortcutMode,
} from '../src/shared/player-state.js';
import type { ActiveDialogueView, EncounterStateView } from '../src/shared/rpg-types.js';
import { createStarterTownProject, WalkWorldProjectSchema } from '../src/shared/schema.js';

// ---------------------------------------------------------------------------
// Minimal strict zero-innerHTML / zero-inline-style Fake DOM
// ---------------------------------------------------------------------------

class FakeClassList {
  private readonly set = new Set<string>();
  constructor(private readonly owner: FakeElement) {}
  syncFrom(className: string): void {
    this.set.clear();
    for (const part of className.split(/\s+/)) {
      if (part) this.set.add(part);
    }
  }
  private flush(): void {
    this.owner._syncClass(Array.from(this.set).join(' '));
  }
  add(...tokens: string[]): void {
    for (const t of tokens) if (t) this.set.add(t);
    this.flush();
  }
  remove(...tokens: string[]): void {
    for (const t of tokens) this.set.delete(t);
    this.flush();
  }
  contains(token: string): boolean {
    return this.set.has(token);
  }
  toggle(token: string, force?: boolean): boolean {
    const next = force === undefined ? !this.set.has(token) : Boolean(force);
    if (next) this.set.add(token);
    else this.set.delete(token);
    this.flush();
    return next;
  }
}

class FakeElement {
  readonly tagName: string;
  id = '';
  private _className = '';
  readonly classList: FakeClassList;
  hidden = false;
  disabled = false;
  inert = false;
  type = '';
  accept = '';
  value = '';
  placeholder = '';
  rows = 0;
  htmlFor = '';
  tabIndex = 0;
  offsetWidth = 100;
  files: File[] | null = null;
  dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  private _text = '';
  private readonly listeners = new Map<string, Array<(ev: Record<string, unknown>) => void>>();
  clickCount = 0;

  constructor(
    tagName: string,
    private readonly doc: FakeDocument,
  ) {
    this.tagName = tagName.toUpperCase();
    this.classList = new FakeClassList(this);
  }

  get className(): string {
    return this._className;
  }
  set className(v: string) {
    this._className = String(v ?? '');
    this.classList.syncFrom(this._className);
  }
  _syncClass(v: string): void {
    this._className = v;
  }

  get isConnected(): boolean {
    if (this === this.doc.body) return true;
    let cur: FakeElement | null = this.parentElement;
    while (cur) {
      if (cur === this.doc.body) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  get textContent(): string {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    this._text = String(v ?? '');
    this.children.length = 0;
  }

  get innerHTML(): string {
    throw new Error('innerHTML getter forbidden by CSP');
  }
  set innerHTML(_v: string) {
    throw new Error('innerHTML setter forbidden by CSP');
  }

  setAttribute(name: string, val: string): void {
    if (name.toLowerCase() === 'style') {
      throw new Error('Inline style attribute forbidden by strict style-src CSP');
    }
    this.attributes.set(name, String(val));
    if (name === 'id') this.id = String(val);
    if (name === 'tabindex') this.tabIndex = Number(val);
  }

  getAttribute(name: string): string | null {
    if (name === 'tabindex') {
      return this.attributes.get('tabindex') ?? (this.tabIndex === -1 ? '-1' : null);
    }
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    if (name === 'hidden') return this.hidden;
    if (name === 'inert') return this.inert;
    return this.attributes.has(name);
  }

  getAttributeNames(): string[] {
    return Array.from(this.attributes.keys());
  }

  appendChild(child: FakeElement): FakeElement {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) this.appendChild(node);
  }

  remove(): void {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) this.parentElement.children.splice(idx, 1);
    this.parentElement = null;
  }

  addEventListener(type: string, fn: (ev: Record<string, unknown>) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  dispatch(type: string, ev: Record<string, unknown> = {}): void {
    const list = this.listeners.get(type) ?? [];
    for (const fn of list) fn({ target: this, stopPropagation() {}, ...ev });
  }

  onclick: ((ev: Record<string, unknown>) => void) | null = null;

  click(): void {
    if (this.disabled) return;
    this.clickCount += 1;
    const ev = { target: this, stopPropagation() {} };
    if (typeof this.onclick === 'function') this.onclick(ev);
    this.dispatch('click', ev);
  }

  focus(): void {
    this.doc.activeElement = this;
  }

  contains(other: unknown): boolean {
    if (other === this) return true;
    return this.children.some((c) => c.contains(other));
  }

  closest(selector: string): FakeElement | null {
    const parts = selector.split(',').map((s) => s.trim());
    const matchesSelf = (node: FakeElement): boolean =>
      parts.some((p) => node.matchesPart(p));
    if (matchesSelf(this)) return this;
    let cur: FakeElement | null = this.parentElement;
    while (cur) {
      if (matchesSelf(cur)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  private matchesPart(p: string): boolean {
    if (p === '[hidden]') return this.hidden;
    if (p === '[inert]') return this.inert;
    if (p.startsWith('#')) return this.id === p.slice(1);
    if (p.startsWith('.')) return this.classList.contains(p.slice(1));
    if (p.includes(':not([hidden])') && this.hidden) return false;
    if (p.includes(':not([tabindex="-1"])') && (this.tabIndex === -1 || this.getAttribute('tabindex') === '-1')) {
      return false;
    }
    const base = p
      .replace(/:not\(\[hidden\]\)/g, '')
      .replace(/:not\(\[tabindex="-1"\]\)/g, '')
      .trim();
    const attrEq = /^\[([a-zA-Z0-9_-]+)="([^"]*)"\]$/.exec(base);
    if (attrEq) return this.getAttribute(attrEq[1]!) === attrEq[2]!;
    if (base === 'button:not(:disabled)') return this.tagName === 'BUTTON' && !this.disabled;
    if (base === 'input:not(:disabled)') return this.tagName === 'INPUT' && !this.disabled;
    if (base === 'textarea:not(:disabled)') return this.tagName === 'TEXTAREA' && !this.disabled;
    if (base === 'select:not(:disabled)') return this.tagName === 'SELECT' && !this.disabled;
    if (base === 'a[href]') return this.tagName === 'A' && this.attributes.has('href');
    if (base === '[href]') return this.attributes.has('href');
    if (base === '[contenteditable]') return this.attributes.has('contenteditable');
    if (base === '[tabindex="0"]') return this.getAttribute('tabindex') === '0';
    if (base === '[tabindex]') return this.attributes.has('tabindex');
    if (base === 'summary') return this.tagName === 'SUMMARY';
    if (base === 'button') return this.tagName === 'BUTTON';
    if (base === 'input') return this.tagName === 'INPUT';
    if (base === 'textarea') return this.tagName === 'TEXTAREA';
    if (base === 'select') return this.tagName === 'SELECT';
    return false;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const parts = selector.split(',').map((s) => s.trim());
    const out: FakeElement[] = [];
    const walk = (node: FakeElement) => {
      for (const ch of node.children) {
        if (parts.some((p) => ch.matchesPart(p))) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

class FakeDocument {
  readonly body: FakeElement;
  readonly documentElement: FakeElement;
  activeElement: FakeElement | null = null;
  pointerLockElement: FakeElement | null = null;

  constructor() {
    this.documentElement = new FakeElement('html', this);
    this.body = new FakeElement('body', this);
    this.documentElement.appendChild(this.body);
  }

  createElement(tag: string): FakeElement {
    return new FakeElement(tag, this);
  }

  addEventListener(): void {
    // no-op for unit tests
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.body.querySelectorAll(selector);
  }

  getElementById(id: string): FakeElement | null {
    return this.body.querySelector(`#${id}`);
  }

  exitPointerLock(): void {
    this.pointerLockElement = null;
  }
}

function installFakeDom(): { doc: FakeDocument; restore: () => void } {
  const prevDoc = globalThis.document;
  const prevEl = globalThis.Element;
  const prevHtmlEl = globalThis.HTMLElement;
  const prevBtn = globalThis.HTMLButtonElement;
  const doc = new FakeDocument();
  (globalThis as unknown as { document: FakeDocument }).document = doc;
  (globalThis as unknown as { Element: typeof FakeElement }).Element = FakeElement;
  (globalThis as unknown as { HTMLElement: typeof FakeElement }).HTMLElement = FakeElement;
  (globalThis as unknown as { HTMLButtonElement: typeof FakeElement }).HTMLButtonElement = FakeElement;
  return {
    doc,
    restore: () => {
      (globalThis as unknown as { document: typeof prevDoc }).document = prevDoc;
      (globalThis as unknown as { Element: typeof prevEl }).Element = prevEl;
      (globalThis as unknown as { HTMLElement: typeof prevHtmlEl }).HTMLElement = prevHtmlEl;
      (globalThis as unknown as { HTMLButtonElement: typeof prevBtn }).HTMLButtonElement = prevBtn;
    },
  };
}

function makeKeyEvent(
  key: string,
  extra: Partial<{
    shiftKey: boolean;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    code: string;
    repeat: boolean;
  }> = {},
): KeyboardEvent & { prevented: boolean } {
  const ev = {
    key,
    code: extra.code ?? (key === ' ' ? 'Space' : key),
    shiftKey: extra.shiftKey ?? false,
    ctrlKey: extra.ctrlKey ?? false,
    metaKey: extra.metaKey ?? false,
    altKey: extra.altKey ?? false,
    repeat: extra.repeat ?? false,
    prevented: false,
    preventDefault() {
      this.prevented = true;
    },
  };
  return ev as unknown as KeyboardEvent & { prevented: boolean };
}

function makeEncounter(outcome: EncounterStateView['outcome'] = 'ongoing'): EncounterStateView {
  return {
    active: outcome === 'ongoing',
    roomId: 'courtyard',
    round: 1,
    outcome,
    canRewind: true,
    player: {
      entityId: 'player',
      name: 'Traveler',
      side: 'player',
      hp: 12,
      maxHp: 14,
      stamina: 3,
      maxStamina: 4,
      defeated: false,
      statuses: [],
    },
    allies: [],
    hostiles: [
      {
        entityId: 'warden',
        name: 'Iron Warden',
        side: 'hostile',
        hp: outcome === 'victory' ? 0 : 10,
        maxHp: 10,
        stamina: 2,
        maxStamina: 2,
        defeated: outcome === 'victory',
        statuses: [],
      },
    ],
    recentLog: ['The Iron Warden blocks the nave.'],
  };
}

describe('Modal focus helpers, hidden file inputs, inert regions, and in-modal audio mute', () => {
  it('getStudioFocusableElements skips tabindex=-1, hidden, disabled, and inert elements', () => {
    const { doc, restore } = installFakeDom();
    try {
      const card = doc.createElement('div');
      doc.body.appendChild(card);

      const visibleBtn = doc.createElement('button');
      visibleBtn.textContent = 'Import .cwsave.json';
      const hiddenFileInput = doc.createElement('input');
      hiddenFileInput.type = 'file';
      hiddenFileInput.setAttribute('tabindex', '-1');
      hiddenFileInput.setAttribute('aria-hidden', 'true');
      const disabledBtn = doc.createElement('button');
      disabledBtn.disabled = true;
      const inertWrap = doc.createElement('div');
      inertWrap.inert = true;
      const inertBtn = doc.createElement('button');
      inertWrap.appendChild(inertBtn);
      const textarea = doc.createElement('textarea');

      card.appendChild(visibleBtn);
      card.appendChild(hiddenFileInput);
      card.appendChild(disabledBtn);
      card.appendChild(inertWrap);
      card.appendChild(textarea);

      const focusables = getStudioFocusableElements(card as unknown as HTMLElement);
      expect(focusables).toEqual([visibleBtn, textarea]);
    } finally {
      restore();
    }
  });

  it('restoreStudioModalFocus restores opener or falls back to a visible non-dialog control', () => {
    const { doc, restore } = installFakeDom();
    try {
      const opener = doc.createElement('button');
      opener.id = 'opener-btn';
      const fallback = doc.createElement('button');
      fallback.id = 'fallback-btn';
      doc.body.appendChild(opener);
      doc.body.appendChild(fallback);

      restoreStudioModalFocus(opener as unknown as HTMLElement, fallback as unknown as HTMLElement);
      expect(doc.activeElement).toBe(opener);

      // When opener is removed, restores to fallback
      opener.remove();
      doc.activeElement = doc.body;
      restoreStudioModalFocus(opener as unknown as HTMLElement, fallback as unknown as HTMLElement);
      expect(doc.activeElement).toBe(fallback);

      // When both opener and explicit fallback are gone, falls back to visible non-dialog button
      const pageBtn = doc.createElement('button');
      pageBtn.id = 'page-btn';
      doc.body.appendChild(pageBtn);
      fallback.remove();
      doc.activeElement = doc.body;
      restoreStudioModalFocus(opener as unknown as HTMLElement, fallback as unknown as HTMLElement);
      expect(doc.activeElement).toBe(pageBtn);
    } finally {
      restore();
    }
  });

  it('Web Player SavesDrawerController skips hidden file input in Tab order while Import button still clicks it', () => {
    const { doc, restore } = installFakeDom();
    try {
      const drawer = new SavesDrawerController(
        doc.body as unknown as HTMLElement,
        {
          onClose: () => {},
          onSaveSlot: () => {},
          onLoadSlot: () => {},
          onDeleteSlot: () => {},
          onMigrateRaw: () => {},
          onDownloadBackup: () => {},
          onDownloadCurrent: () => {},
          onImportFile: () => {},
          onCopyClipboardCode: () => {},
          onLoadClipboardCode: () => {},
          onDismissMismatch: () => {},
        },
      );

      drawer.render({
        tier: 'portable-only',
        statusLabel: 'Ephemeral session',
        slots: [],
        clipboardCode: '',
      });

      const rootEl = drawer.getElement() as unknown as FakeElement;
      const fileInput = rootEl.querySelector('input');
      expect(fileInput).not.toBeNull();
      expect(fileInput!.getAttribute('tabindex')).toBe('-1');
      expect(fileInput!.getAttribute('aria-hidden')).toBe('true');

      const importBtn = rootEl
        .querySelectorAll('button')
        .find((el) => el.textContent === 'Import .cwsave.json');
      const textarea = rootEl.querySelector('textarea');
      expect(importBtn).toBeDefined();
      expect(textarea).not.toBeNull();

      // Clicking Import button still activates the hidden file input
      importBtn!.click();
      expect(fileInput!.clickCount).toBe(1);

      // Tabbing from Import moves straight to the clipboard textarea (skipping the hidden file input)
      importBtn!.focus();
      const tabEv = makeKeyEvent('Tab');
      expect(drawer.handleKeyDown(tabEv)).toBe(true);
      expect(doc.activeElement).toBe(textarea);
    } finally {
      restore();
    }
  });

  it('DialogueDrawerController renders a synchronized keyboard-reachable audio toggle and restores fallback focus', () => {
    const { doc, restore } = installFakeDom();
    try {
      const canvas = doc.createElement('canvas');
      canvas.id = 'splat-canvas';
      canvas.setAttribute('tabindex', '-1');
      doc.body.appendChild(canvas);

      let muted = false;
      const drawer = new DialogueDrawerController(
        doc.body as unknown as HTMLElement,
        {
          onChoose: () => {},
          onContinue: () => {},
          onClose: () => drawer.close(),
          isAudioMuted: () => muted,
          onToggleAudioMute: () => {
            muted = !muted;
            drawer.setAudioMuted(muted);
          },
        },
        canvas as unknown as HTMLElement,
      );

      const view: ActiveDialogueView = {
        dialogueId: 'dlg-1',
        nodeId: 'n1',
        speakerId: 'warden',
        speakerName: 'Iron Warden',
        lines: ['State your business.'],
        choices: [{ id: 'c1', index: 0, text: 'Ask about the bell' }],
        canContinue: false,
        isLeaf: false,
        flagsChanged: [],
        itemsGranted: [],
        lastCheck: null,
      };

      // Open with no prior meaningful opener (activeElement is document.body)
      doc.activeElement = doc.body;
      drawer.render(view);

      const audioBtn = drawer.getElement().querySelector('.cw-modal-audio-btn') as unknown as FakeElement;
      expect(audioBtn).not.toBeNull();
      expect(audioBtn.hidden).toBe(false);
      expect(audioBtn.getAttribute('aria-pressed')).toBe('true');
      expect(audioBtn.textContent).toBe('Audio: On');

      // Toggle mute via button click
      audioBtn.click();
      expect(muted).toBe(true);
      expect(audioBtn.getAttribute('aria-pressed')).toBe('false');
      expect(audioBtn.textContent).toBe('Audio: Off');

      // Closing with no prior opener focuses #splat-canvas instead of document.body
      drawer.close();
      expect(doc.activeElement).toBe(canvas);
    } finally {
      restore();
    }
  });

  it('EncounterHudController renders a synchronized audio toggle, guards victory Enter/Space, and falls back to #splat-canvas', () => {
    const { doc, restore } = installFakeDom();
    try {
      const canvas = doc.createElement('canvas');
      canvas.id = 'splat-canvas';
      canvas.setAttribute('tabindex', '-1');
      doc.body.appendChild(canvas);

      let muted = false;
      const onContinueAfterVictory = vi.fn();
      const hud = new EncounterHudController(
        doc.body as unknown as HTMLElement,
        {
          onAction: () => {},
          onRewind: () => {},
          onPressOnWounded: () => {},
          onOpenLoadSave: () => {},
          onContinueAfterVictory,
          isAudioMuted: () => muted,
          onToggleAudioMute: () => {
            muted = !muted;
            hud.setAudioMuted(muted);
          },
        },
        canvas as unknown as HTMLElement,
      );

      // Open when activeElement is document.body (e.g. proximity aggro while walking)
      doc.activeElement = doc.body;
      hud.render({
        encounter: makeEncounter('victory'),
        consumables: [],
        summaryText: 'Victory!',
        hasSavedSlots: false,
      });

      const audioBtn = hud.getElement().querySelector('.cw-modal-audio-btn') as unknown as FakeElement;
      expect(audioBtn).not.toBeNull();
      expect(audioBtn.hidden).toBe(false);
      expect(audioBtn.getAttribute('aria-pressed')).toBe('true');
      expect(audioBtn.textContent).toBe('Audio: On');

      // Focusing audioBtn and pressing Enter/Space during victory does NOT dismiss encounter
      audioBtn.focus();
      const enterEv = makeKeyEvent('Enter');
      hud.handleKeyDown(enterEv);
      expect(onContinueAfterVictory).not.toHaveBeenCalled();

      audioBtn.click();
      expect(muted).toBe(true);
      expect(audioBtn.getAttribute('aria-pressed')).toBe('false');
      expect(audioBtn.textContent).toBe('Audio: Off');

      // Closing falls back to #splat-canvas instead of document.body
      hud.close(true);
      expect(doc.activeElement).toBe(canvas);
    } finally {
      restore();
    }
  });

  it('createLazyPlayerRpgController synchronizes audio mute state across Dialogue and Encounter modals', async () => {
    const { doc, restore } = installFakeDom();
    try {
      const project = WalkWorldProjectSchema.parse({
        ...createStarterTownProject('Test Chapel'),
        rpg: { enabled: true },
      });
      let muted = false;
      const setMutedSpy = vi.fn((next: boolean) => {
        muted = next;
      });

      const ctrl = await createLazyPlayerRpgController({
        project,
        mountParent: doc.body as unknown as HTMLElement,
        audioBus: {
          getAudioBus: () => null,
          setAmbientDuck: () => {},
          isMuted: () => muted,
          setMuted: setMutedSpy,
        },
        callbacks: {
          onStateChanged: () => {},
          onPlayChime: () => {},
        },
      });
      expect(ctrl).not.toBeNull();

      const audioButtons = doc.body.querySelectorAll('.cw-modal-audio-btn');
      expect(audioButtons.length).toBe(2);
      for (const btn of audioButtons) {
        expect(btn.hidden).toBe(false);
        expect(btn.getAttribute('aria-label')).toBeNull();
        expect(btn.getAttribute('aria-pressed')).toBe('true');
        expect(btn.textContent).toBe('Audio: On');
      }

      // Clicking one modal mute button invokes audioBus.setMuted and syncs both modals
      audioButtons[0]!.click();
      expect(setMutedSpy).toHaveBeenCalledWith(true);
      for (const btn of audioButtons) {
        expect(btn.getAttribute('aria-pressed')).toBe('false');
        expect(btn.textContent).toBe('Audio: Off');
      }

      // External toggle (e.g. #audio-toggle-btn) calling setAudioMutedState syncs both modals
      ctrl!.setAudioMutedState?.(false);
      for (const btn of audioButtons) {
        expect(btn.getAttribute('aria-pressed')).toBe('true');
        expect(btn.textContent).toBe('Audio: On');
      }

      ctrl!.dispose();
    } finally {
      restore();
    }
  });

  it('player/index.html configures tabindex=-1 on #splat-canvas and inert on background overlays', () => {
    const html = readFileSync(resolve(process.cwd(), 'src/player/index.html'), 'utf8');
    expect(html).toMatch(/id="splat-canvas"[\s\S]*?tabindex="-1"/);
    expect(html).toMatch(/<header class="player-topbar" inert>/);
    expect(html).toMatch(/<footer class="player-footer" inert>/);
    expect(html).toMatch(/id="portal-host"[^>]*inert/);
    expect(html).toMatch(/id="lore-card"[\s\S]*?inert/);
    expect(html).toMatch(/id="touch-pad"[^>]*inert/);
  });

  it('StudioRpgDrawers.tsx marks the hidden file input with tabIndex={-1} and aria-hidden="true"', () => {
    const tsx = readFileSync(
      resolve(process.cwd(), 'src/client/components/stage/StudioRpgDrawers.tsx'),
      'utf8',
    );
    expect(tsx).toMatch(/ref=\{fileInputRef\}[\s\S]*?tabIndex=\{-1\}[\s\S]*?aria-hidden="true"/);
  });

  it('[07a73129] shouldDismissLoreCardOnKey never hijacks Enter/Space on focused interactive controls', () => {
    const { doc, restore } = installFakeDom();
    try {
      const btn = doc.createElement('button');
      const div = doc.createElement('div');
      const input = doc.createElement('input');
      doc.body.appendChild(btn);
      doc.body.appendChild(div);
      doc.body.appendChild(input);

      // Focused button: Enter and Space MUST NOT dismiss the non-modal lore card
      expect(
        shouldDismissLoreCardOnKey({ code: 'Enter', key: 'Enter' }, btn as unknown as Element, 'single'),
      ).toBe(false);
      expect(
        shouldDismissLoreCardOnKey({ code: 'Space', key: ' ' }, btn as unknown as Element, 'single'),
      ).toBe(false);

      // Non-interactive background target: Enter/Space dismiss cleanly
      expect(
        shouldDismissLoreCardOnKey({ code: 'Enter', key: 'Enter' }, div as unknown as Element, 'single'),
      ).toBe(true);
      expect(
        shouldDismissLoreCardOnKey({ code: 'Space', key: ' ' }, div as unknown as Element, 'single'),
      ).toBe(true);

      // KeyE respects shortcutMode and typing guards
      expect(
        shouldDismissLoreCardOnKey({ code: 'KeyE', key: 'e' }, input as unknown as Element, 'single'),
      ).toBe(false);
      expect(
        shouldDismissLoreCardOnKey({ code: 'KeyE', key: 'e' }, div as unknown as Element, 'single'),
      ).toBe(true);
      expect(
        shouldDismissLoreCardOnKey({ code: 'KeyE', key: 'e' }, div as unknown as Element, 'off'),
      ).toBe(false);
      expect(
        shouldDismissLoreCardOnKey({ code: 'KeyE', key: 'e', altKey: false }, div as unknown as Element, 'alt'),
      ).toBe(false);
      expect(
        shouldDismissLoreCardOnKey({ code: 'KeyE', key: 'e', altKey: true }, div as unknown as Element, 'alt'),
      ).toBe(true);
    } finally {
      restore();
    }
  });

  it('[b10919e3] Session Comfort exposes Single / Alt+Key / Off shortcut controls and RPG controllers obey them', async () => {
    expect(matchesCharShortcut({ ctrlKey: false, metaKey: false, altKey: false }, 'single')).toBe(true);
    expect(matchesCharShortcut({ ctrlKey: false, metaKey: false, altKey: true }, 'single')).toBe(false);
    expect(matchesCharShortcut({ ctrlKey: false, metaKey: false, altKey: false }, 'alt')).toBe(false);
    expect(matchesCharShortcut({ ctrlKey: false, metaKey: false, altKey: true }, 'alt')).toBe(true);
    expect(matchesCharShortcut({ ctrlKey: false, metaKey: false, altKey: false }, 'off')).toBe(false);
    expect(matchesCharShortcut({ ctrlKey: false, metaKey: false, altKey: true }, 'off')).toBe(false);

    const { doc, restore } = installFakeDom();
    try {
      const trigger = doc.createElement('button');
      doc.body.appendChild(trigger);
      const comfort: PlayerComfortState = {
        lookSensitivity: 1,
        invertY: false,
        shortcutMode: 'single',
      };
      const help = createPlayerHelpController(
        doc.body as unknown as HTMLElement,
        trigger as unknown as HTMLButtonElement,
        comfort,
        () => ({ hasRpg: true, hasExits: true }),
        () => {},
      );
      help.open();

      const offBtn = doc.body.querySelector('[data-shortcut-mode="off"]');
      const altBtn = doc.body.querySelector('[data-shortcut-mode="alt"]');
      expect(offBtn).not.toBeNull();
      expect(altBtn).not.toBeNull();
      offBtn!.click();
      expect(comfort.shortcutMode).toBe('off');
      altBtn!.click();
      expect(comfort.shortcutMode).toBe('alt');
      help.close(false);
      help.dispose();

      // Verify lazy RPG controller gates KeyI / KeyJ via getShortcutMode
      let mode: SingleKeyShortcutMode = 'off';
      const project = WalkWorldProjectSchema.parse({
        ...createStarterTownProject('Shortcut Gate Town'),
        rpg: { enabled: true },
      });
      const rpgCtrl = await createLazyPlayerRpgController({
        project,
        mountParent: doc.body as unknown as HTMLElement,
        getShortcutMode: () => mode,
        callbacks: { onStateChanged: () => {}, onPlayChime: () => {} },
      });
      expect(rpgCtrl).not.toBeNull();

      // Mode 'off': unmodified 'i' does NOT open inventory drawer
      expect(rpgCtrl!.handleKeyDown(makeKeyEvent('i', { code: 'KeyI' }))).toBe(false);
      expect(rpgCtrl!.isAnyDrawerOpen()).toBe(false);

      // Mode 'alt': unmodified 'i' ignored, Alt+I opens inventory drawer
      mode = 'alt';
      expect(rpgCtrl!.handleKeyDown(makeKeyEvent('i', { code: 'KeyI' }))).toBe(false);
      expect(rpgCtrl!.isAnyDrawerOpen()).toBe(false);
      expect(rpgCtrl!.handleKeyDown(makeKeyEvent('i', { code: 'KeyI', altKey: true }))).toBe(true);
      expect(rpgCtrl!.isAnyDrawerOpen()).toBe(true);

      // Escape still closes regardless of shortcutMode
      expect(rpgCtrl!.handleKeyDown(makeKeyEvent('Escape'))).toBe(true);
      expect(rpgCtrl!.isAnyDrawerOpen()).toBe(false);

      rpgCtrl!.dispose();
    } finally {
      restore();
    }
  });

  it('[d60babbe] Web Player exposes #look-pad controls and Studio exposes keyboard/numeric room positioning', () => {
    const html = readFileSync(resolve(process.cwd(), 'src/player/index.html'), 'utf8');
    expect(html).toMatch(/id="look-pad"[^>]*role="group"[^>]*inert/);
    expect(html).toContain('data-look="left"');
    expect(html).toContain('data-look="right"');
    expect(html).toContain('data-look="up"');
    expect(html).toContain('data-look="down"');

    const townGraph = readFileSync(
      resolve(process.cwd(), 'src/client/components/TownGraphPane.tsx'),
      'utf8',
    );
    expect(townGraph).toContain("ev.key === 'ArrowLeft'");
    expect(townGraph).toContain('aria-label="Move selected room left"');

    const spaceTab = readFileSync(
      resolve(process.cwd(), 'src/client/components/inspector/SpaceTab.tsx'),
      'utf8',
    );
    expect(spaceTab).toContain('id="room-grid-x-input"');
    expect(spaceTab).toContain('id="room-grid-y-input"');
  });

  it('[7d53660e] getFallbackRoomOccupants surfaces 2D and unpinned 3D NPCs with talk vs confront verbs', () => {
    const town = createStarterTownProject('Fallback Cast Town');
    const room = {
      ...town.rooms[0]!,
      occupants: [
        {
          id: 'merchant-mira',
          name: 'Mira',
          role: 'merchant' as const,
          appearancePrompt: 'a lantern merchant',
          waitForTrigger: true,
          dialogueId: 'dlg-mira',
        },
        {
          id: 'bandit-voss',
          name: 'Voss',
          role: 'hostile' as const,
          appearancePrompt: 'an armed raider',
          waitForTrigger: true,
        },
        {
          id: 'pinned-guard',
          name: 'Warden',
          role: 'npc' as const,
          appearancePrompt: 'a gate warden',
          waitForTrigger: true,
        },
      ],
      neural: {
        ...town.rooms[0]!.neural,
        bakedSplat: {
          relativePath: 'splats/test.spz',
          format: 'spz' as const,
          sha256: 'a'.repeat(64),
          byteLength: 1024,
          provenance: {
            generatorId: 'local-upload',
            bakedAt: '2026-01-01T00:00:00Z',
            license: 'CC0-1.0' as const,
            commercialUseAllowed: true,
          },
          occupantAnchors: {
            'pinned-guard': {
              position: [0, 0, -2] as [number, number, number],
              facingYawDeg: 0,
              collisionRadiusMeters: 0.3,
              interactRadiusMeters: 2,
              solid: true,
            },
          },
        },
      },
    };

    // In 2D fallback mode: all 3 living occupants are surfaced
    const in2D = getFallbackRoomOccupants(room, new Set(), false);
    expect(in2D.map((x) => [x.occupant.id, x.actionVerb])).toEqual([
      ['merchant-mira', 'talk'],
      ['bandit-voss', 'confront'],
      ['pinned-guard', 'talk'],
    ]);

    // In 3D mode: pinned-guard has a 3D pin, while unpinned merchant-mira & bandit-voss stay reachable in fallback bar
    const in3D = getFallbackRoomOccupants(room, new Set(), true);
    expect(in3D.map((x) => [x.occupant.id, x.actionVerb])).toEqual([
      ['merchant-mira', 'talk'],
      ['bandit-voss', 'confront'],
    ]);

    // Defeated hostile disappears; pacified hostile stays talkable
    const afterDefeat = getFallbackRoomOccupants(room, new Set(['defeated:bandit-voss']), false);
    expect(afterDefeat.some((x) => x.occupant.id === 'bandit-voss')).toBe(false);
    const afterPacify = getFallbackRoomOccupants(
      room,
      new Set(['defeated:bandit-voss', 'pacified:bandit-voss']),
      false,
    );
    expect(afterPacify.find((x) => x.occupant.id === 'bandit-voss')?.actionVerb).toBe('talk');
  });

  it('[9a0d4cb5] Studio modals mark background regions inert and captureStudioModalOpener preserves opener across inert commit', () => {
    const appTsx = readFileSync(resolve(process.cwd(), 'src/client/App.tsx'), 'utf8');
    expect(appTsx).toContain('const anyAppOrPaletteModalOpen = anyAppModalOpen || quickJumpOpen;');
    expect(appTsx).toContain('const anyStudioModalOpen = anyAppOrPaletteModalOpen || stageModalOpen;');
    expect(appTsx).toContain('<header className="topbar" inert={anyStudioModalOpen}>');
    expect(appTsx).toContain('<div className="workspace-grid" inert={anyAppOrPaletteModalOpen}>');
    expect(appTsx).toContain('<div className="empty-studio-card" inert={newModalKind !== null}>');
    expect(appTsx).toContain('onModalOpenChange={setStageModalOpen}');

    const stageTsx = readFileSync(
      resolve(process.cwd(), 'src/client/components/WalkableStage.tsx'),
      'utf8',
    );
    expect(stageTsx).toContain('<div className="stage-center" inert={paidSpendModalOpen}>');
    expect(stageTsx).toContain('<div className="stage-hud-top" inert={anyStageModalOpen}>');
    expect(stageTsx).toContain('<div className="controls-strip" inert={anyStageModalOpen}>');

    const { doc, restore } = installFakeDom();
    try {
      const header = doc.createElement('header');
      const opener = doc.createElement('button');
      header.appendChild(opener);
      doc.body.appendChild(header);
      opener.focus();
      // Simulate React committing inert={true} on <header> before modal effect captures opener
      header.inert = true;
      expect(captureStudioModalOpener()).toBe(opener);
      // Restoration still refuses to focus while inert, then succeeds once inert clears
      const focusSpy = vi.spyOn(opener, 'focus');
      restoreStudioModalFocus(opener as unknown as HTMLElement);
      expect(focusSpy).not.toHaveBeenCalled();
      header.inert = false;
      restoreStudioModalFocus(opener as unknown as HTMLElement);
      expect(focusSpy).toHaveBeenCalledTimes(1);
    } finally {
      restore();
    }
  });

  it('[0cd7ffcf] Studio Town Graph and Town Audit filter counts and empty states expose polite status live regions', () => {
    const townGraph = readFileSync(
      resolve(process.cwd(), 'src/client/components/TownGraphPane.tsx'),
      'utf8',
    );
    expect(townGraph).toMatch(
      /<span role="status" aria-live="polite" aria-atomic="true">\s*Rooms \(/,
    );
    expect(townGraph).toContain(
      '<div role="status" aria-live="polite">No rooms match the current filter.</div>',
    );

    const appTsx = readFileSync(resolve(process.cwd(), 'src/client/App.tsx'), 'utf8');
    expect(appTsx).toMatch(
      /role="status"\s+aria-live="polite"\s+aria-atomic="true"[\s\S]*?Reachability, Encounter &amp; Equipment Audit/,
    );
    expect(appTsx).toContain(
      '<div className="lint-item info" role="status" aria-live="polite">',
    );
  });

  it('[d44e2590] Studio and Web Player provide skip navigation links targeting focusable <main> landmarks', () => {
    const appTsx = readFileSync(resolve(process.cwd(), 'src/client/App.tsx'), 'utf8');
    expect(appTsx).toContain(
      '<a className="skip-link" href="#studio-main-stage" inert={anyStudioModalOpen}>',
    );
    const stageTsx = readFileSync(
      resolve(process.cwd(), 'src/client/components/WalkableStage.tsx'),
      'utf8',
    );
    expect(stageTsx).toContain(
      '<main id="studio-main-stage" tabIndex={-1} className="stage-pane" aria-label="Walkable Stage">',
    );
    const studioCss = readFileSync(resolve(process.cwd(), 'src/client/styles.css'), 'utf8');
    expect(studioCss).toContain('.skip-link');
    expect(studioCss).toContain('.skip-link:focus');

    const playerHtml = readFileSync(resolve(process.cwd(), 'src/player/index.html'), 'utf8');
    expect(playerHtml).toContain(
      '<a id="skip-to-stage" class="skip-link" href="#player-main-stage" inert>',
    );
    expect(playerHtml).toContain(
      '<main id="player-main-stage" tabindex="-1" class="player-main" aria-label="Walkable 3D World Stage">',
    );
    const playerMain = readFileSync(resolve(process.cwd(), 'src/player/main.ts'), 'utf8');
    expect(playerMain).toContain("const skipLinkEl = document.getElementById('skip-to-stage');");
    expect(playerMain).toContain('[skipLinkEl, headerEl, footerEl,');
    const playerCss = readFileSync(resolve(process.cwd(), 'src/player/player.css'), 'utf8');
    expect(playerCss).toContain('.skip-link');
    expect(playerCss).toContain('.skip-link:focus');
  });
});
