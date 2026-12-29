// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/modal-focus-and-a11y.test.ts
// Regression tests for WCAG 2.2 SC 2.4.3 (Focus Order), SC 2.4.7 (Focus Visible),
// and SC 1.4.2 (Audio Control) across Studio and the standalone Web Player.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  getStudioFocusableElements,
  restoreStudioModalFocus,
} from '../src/client/modal-focus.js';
import { DialogueDrawerController } from '../src/player/dialogue-drawer.js';
import { EncounterHudController } from '../src/player/encounter-hud.js';
import { SavesDrawerController } from '../src/player/rpg-drawers.js';
import { createLazyPlayerRpgController } from '../src/player/rpg-engine.js';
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

  click(): void {
    if (this.disabled) return;
    this.clickCount += 1;
    this.dispatch('click');
  }

  focus(): void {
    this.doc.activeElement = this;
  }

  contains(other: unknown): boolean {
    if (other === this) return true;
    return this.children.some((c) => c.contains(other));
  }

  closest(selector: string): FakeElement | null {
    const matchesSelf = (node: FakeElement): boolean => {
      if (selector === '[hidden]') return node.hidden;
      if (selector === '[inert]') return node.inert;
      if (selector === '[role="dialog"]') return node.getAttribute('role') === 'dialog';
      return false;
    };
    if (matchesSelf(this)) return this;
    let cur: FakeElement | null = this.parentElement;
    while (cur) {
      if (matchesSelf(cur)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  private matchesPart(p: string): boolean {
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
    if (base === 'button:not(:disabled)') return this.tagName === 'BUTTON' && !this.disabled;
    if (base === 'input:not(:disabled)') return this.tagName === 'INPUT' && !this.disabled;
    if (base === 'textarea:not(:disabled)') return this.tagName === 'TEXTAREA' && !this.disabled;
    if (base === 'select:not(:disabled)') return this.tagName === 'SELECT' && !this.disabled;
    if (base === '[href]') return this.attributes.has('href');
    if (base === '[tabindex="0"]') return this.getAttribute('tabindex') === '0';
    if (base === '[tabindex]') return this.attributes.has('tabindex');
    if (base === 'summary') return this.tagName === 'SUMMARY';
    if (base === 'button') return this.tagName === 'BUTTON';
    if (base === 'input') return this.tagName === 'INPUT';
    if (base === 'textarea') return this.tagName === 'TEXTAREA';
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
  extra: Partial<{ shiftKey: boolean; code: string; repeat: boolean }> = {},
): KeyboardEvent & { prevented: boolean } {
  const ev = {
    key,
    code: extra.code ?? (key === ' ' ? 'Space' : key),
    shiftKey: extra.shiftKey ?? false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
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
});
