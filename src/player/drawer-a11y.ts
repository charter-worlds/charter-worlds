// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/player/drawer-a11y.ts
// Shared zero-innerHTML, zero-inline-style WCAG 2.1 AA modal drawer shell & DOM helpers for lazy RPG player drawers.

export function mkEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function mkBtn(
  className: string,
  text: string,
  onClick?: () => void,
): HTMLButtonElement {
  const b = mkEl('button', className, text);
  b.type = 'button';
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

export function mkPill(parent: HTMLElement, text: string, extraClass = ''): HTMLSpanElement {
  const s = mkEl('span', extraClass ? `cw-drawer-pill ${extraClass}` : 'cw-drawer-pill', text);
  parent.appendChild(s);
  return s;
}

export interface ModalDrawerShellOptions {
  id: string;
  titleId: string;
  title: string;
  closeLabel?: string;
  mountParent: HTMLElement;
  fallbackFocusEl?: HTMLElement | null;
  onClose(): void;
}

const FOCUSABLE_SELECTOR =
  'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex="0"]';

export class ModalDrawerShell {
  readonly backdropEl: HTMLDivElement;
  readonly cardEl: HTMLDivElement;
  readonly titleEl: HTMLHeadingElement;
  readonly closeBtn: HTMLButtonElement;
  readonly bodyEl: HTMLDivElement;

  private readonly onCloseCb: () => void;
  private readonly fallbackFocusEl: HTMLElement | null;
  private open = false;
  private returnFocusEl: HTMLElement | null = null;

  constructor(options: ModalDrawerShellOptions) {
    this.onCloseCb = options.onClose;
    this.fallbackFocusEl = options.fallbackFocusEl ?? null;

    this.backdropEl = document.createElement('div');
    this.backdropEl.id = options.id;
    this.backdropEl.className = 'cw-dialogue-backdrop cw-drawer-backdrop';
    this.backdropEl.setAttribute('role', 'dialog');
    this.backdropEl.setAttribute('aria-modal', 'true');
    this.backdropEl.setAttribute('aria-labelledby', options.titleId);
    this.backdropEl.hidden = true;

    this.cardEl = document.createElement('div');
    this.cardEl.className = 'cw-dialogue-card cw-drawer-card';

    const headerEl = document.createElement('div');
    headerEl.className = 'cw-dialogue-header';

    this.titleEl = document.createElement('h2');
    this.titleEl.id = options.titleId;
    this.titleEl.className = 'cw-dialogue-speaker';
    this.titleEl.textContent = options.title;

    this.closeBtn = document.createElement('button');
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'player-btn sm cw-dialogue-close';
    this.closeBtn.textContent = options.closeLabel ?? 'Close (Esc)';
    this.closeBtn.addEventListener('click', () => this.onCloseCb());

    headerEl.appendChild(this.titleEl);
    headerEl.appendChild(this.closeBtn);

    this.bodyEl = document.createElement('div');
    this.bodyEl.className = 'cw-drawer-body';

    this.cardEl.appendChild(headerEl);
    this.cardEl.appendChild(this.bodyEl);
    this.backdropEl.appendChild(this.cardEl);

    this.backdropEl.addEventListener('click', (ev) => {
      if (ev.target === this.backdropEl) this.onCloseCb();
    });

    options.mountParent.appendChild(this.backdropEl);
  }

  isOpen(): boolean {
    return this.open;
  }

  show(initialFocusEl?: HTMLElement | null): void {
    if (!this.open) {
      const active = document.activeElement;
      this.returnFocusEl = active instanceof HTMLElement ? active : null;
      if (document.pointerLockElement) {
        try {
          document.exitPointerLock?.();
        } catch {
          // ignore
        }
      }
    }
    this.open = true;
    this.backdropEl.hidden = false;
    const target = initialFocusEl ?? this.getFocusables()[0] ?? this.closeBtn;
    try {
      target.focus();
    } catch {
      // ignore
    }
  }

  hide(restoreFocus = true): void {
    if (!this.open) return;
    this.open = false;
    this.backdropEl.hidden = true;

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

  getFocusables(): HTMLElement[] {
    return Array.from(this.cardEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
      (el) => !el.hidden && !el.closest('[hidden]'),
    );
  }

  handleKeyDown(ev: KeyboardEvent, opts?: { onDigit?: (idx: number) => boolean }): boolean {
    if (!this.open) return false;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return false;

    if (ev.key === 'Escape') {
      ev.preventDefault();
      this.onCloseCb();
      return true;
    }

    const focusables = this.getFocusables();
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
      return true;
    }

    const active = document.activeElement;
    const activeTag = active instanceof Element ? active.tagName.toUpperCase() : '';
    const inputType = activeTag === 'INPUT' ? ((active as HTMLInputElement).type || '').toLowerCase() : '';
    const isTextInput =
      activeTag === 'TEXTAREA' ||
      (activeTag === 'INPUT' && inputType !== 'button' && inputType !== 'file');

    if (!isTextInput && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
      const buttons = focusables.filter((el) => el.tagName === 'BUTTON');
      if (buttons.length > 0) {
        const idx = buttons.indexOf(active as HTMLElement);
        const delta = ev.key === 'ArrowDown' ? 1 : -1;
        const nextIdx = idx < 0 ? 0 : (idx + delta + buttons.length) % buttons.length;
        ev.preventDefault();
        buttons[nextIdx]!.focus();
      }
      return true;
    }

    if (!isTextInput && opts?.onDigit) {
      let digitIdx = -1;
      if (ev.code.startsWith('Digit') && ev.code.length === 6) {
        digitIdx = Number(ev.code.charAt(5)) - 1;
      } else if (ev.key >= '1' && ev.key <= '9') {
        digitIdx = Number(ev.key) - 1;
      }
      if (digitIdx >= 0 && digitIdx < 9 && opts.onDigit(digitIdx)) {
        ev.preventDefault();
        return true;
      }
    }

    // While modal is open, swallow game hotkeys (WASD / E / 1-9 / M) unless typing in an input
    return !isTextInput;
  }

  dispose(): void {
    this.hide(false);
    this.backdropEl.remove();
  }
}
