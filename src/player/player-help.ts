// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/player/player-help.ts
// Lazy Controls, Session Comfort & Accessibility Help Sheet (? / H). Zero innerHTML, zero inline styles, zero storage.

import { matchesCharShortcut, type SingleKeyShortcutMode } from '../shared/player-state.js';

export type LookSensitivity = 0.5 | 1 | 1.5;

export interface PlayerComfortState {
  lookSensitivity: LookSensitivity;
  invertY: boolean;
  shortcutMode?: SingleKeyShortcutMode;
}

export interface PlayerHelpCapabilities {
  hasRpg: boolean;
  hasExits: boolean;
  gamepadConnected?: boolean;
  audioMuted?: boolean;
  pointerLockSupported?: boolean;
  isCoarseOrTouch?: boolean;
}

export interface PlayerHelpController {
  isOpen(): boolean;
  open(): void;
  close(restoreFocus?: boolean): void;
  handleKeyDown(ev: KeyboardEvent): boolean;
  dispose(): void;
}

const byId = (id: string) => document.getElementById(id);
const mk = <K extends keyof HTMLElementTagNameMap>(t: K, c?: string, x?: string) => {
  const n = document.createElement(t);
  if (c) n.className = c;
  if (x !== undefined) n.textContent = x;
  return n;
};
const set = (n: Element, k: string, v: string) => n.setAttribute(k, v);

const addSec = (p: HTMLElement, h: string, rows: ReadonlyArray<[string, string]>) => {
  const dl = mk('dl', 'cw-help-list');
  for (const [k, d] of rows) {
    const r = mk('div', 'cw-help-row');
    r.append(mk('dt', 'cw-help-key', k), mk('dd', 'cw-help-desc', d));
    dl.appendChild(r);
  }
  const s = mk('section', 'cw-help-sec');
  s.append(mk('h3', 'cw-help-h', h), dl);
  p.appendChild(s);
};

export function createPlayerHelpController(
  mount: HTMLElement,
  trigger: HTMLButtonElement,
  comfort: PlayerComfortState,
  getCaps: () => PlayerHelpCapabilities,
  onToggle: () => void,
): PlayerHelpController {
  const bd = mk('div', 'player-map-overlay');
  bd.id = 'player-help-dialog';
  set(bd, 'role', 'dialog');
  set(bd, 'aria-modal', 'true');
  set(bd, 'aria-labelledby', 'cw-help-title');
  bd.hidden = true;

  const card = mk('div', 'player-map-card cw-help-card');
  const head = mk('div', 'player-map-header');
  const title = mk('h2', 'player-map-title', 'Controls & Comfort');
  title.id = 'cw-help-title';
  const closeBtn = mk('button', 'player-btn sm', 'Close (Esc)');
  closeBtn.type = 'button';
  const body = mk('div', 'cw-help-body');
  head.append(title, closeBtn);
  card.append(head, body);
  bd.appendChild(card);
  mount.appendChild(bd);

  let isOpen = false;
  let prev: HTMLElement | null = null;

  const close = (restore = true): void => {
    if (!isOpen) return;
    isOpen = false;
    bd.hidden = true;
    set(trigger, 'aria-expanded', 'false');
    onToggle();
    const t =
      prev &&
      prev !== document.body &&
      prev !== document.documentElement &&
      prev.isConnected &&
      !prev.hidden &&
      !prev.closest('[hidden]')
        ? prev
        : trigger;
    prev = null;
    if (restore) {
      try {
        t.focus();
      } catch {
        // ignore
      }
    }
  };

  closeBtn.onclick = () => close();
  bd.onclick = (e) => {
    if (e.target === bd) close();
  };

  const render = () => {
    const c = getCaps();
    const ptr = c.pointerLockSupported ?? !byId('fps-look-btn')?.hidden;
    const touch = c.isCoarseOrTouch ?? !byId('touch-pad')?.hidden;
    const muted = c.audioMuted ?? byId('audio-toggle-btn')?.getAttribute('aria-pressed') !== 'true';
    let gp = c.gamepadConnected ?? false;
    if (c.gamepadConnected === undefined) {
      try {
        for (const p of navigator.getGamepads?.() ?? []) if (p?.connected) gp = true;
      } catch {
        gp = false;
      }
    }
    const rm = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    body.textContent = '';

    const grid = mk('div', 'cw-help-grid');
    const m: Array<[string, string]> = [['WASD', 'Walk / strafe'], ['Drag / Arrows', 'Look'], ['R', 'Reset pose']];
    if (ptr) m.push(['L', 'FPS look']);
    if (touch) m.push(['Touch Pad', 'Walk']);
    if (gp) m.push(['Gamepad', 'Sticks · A/B/Start/R3']);
    addSec(grid, 'Move', m);

    const u: Array<[string, string]> = [['E', 'Interact / lore'], ['M', 'Map / fast-travel'], ['? / H', 'Help']];
    if (c.hasExits) u.splice(1, 0, ['1–9', 'Exits']);
    if (c.hasRpg) u.push(['I / J', 'Bag / Quests'], ['1–5, B, ←/→', 'Combat']);
    addSec(grid, 'Explore', u);

    const cs = mk('section', 'cw-help-sec');
    const row = mk('div', 'cw-help-ctrl');
    const sw = mk('div', 'cw-help-sens');
    const sl = mk('span', 'cw-help-lbl', 'Sensitivity');
    sl.id = 'cw-help-sl';
    const sg = mk('div', 'cw-help-sens');
    set(sg, 'role', 'group');
    set(sg, 'aria-labelledby', 'cw-help-sl');
    const btns: HTMLButtonElement[] = [];
    for (const v of [0.5, 1, 1.5] as const) {
      const on = comfort.lookSensitivity === v;
      const b = mk('button', `player-btn sm cw-help-sb${on ? ' active' : ''}`, `${v}×`);
      b.type = 'button';
      set(b, 'aria-pressed', String(on));
      b.onclick = () => {
        comfort.lookSensitivity = v;
        for (const x of btns) {
          set(x, 'aria-pressed', String(x === b));
          x.classList.toggle('active', x === b);
        }
      };
      btns.push(b);
      sg.appendChild(b);
    }
    sw.append(sl, sg);

    const scw = mk('div', 'cw-help-sens');
    const scl = mk('span', 'cw-help-lbl', 'Shortcuts');
    scl.id = 'cw-help-sc';
    const scg = mk('div', 'cw-help-sens');
    set(scg, 'role', 'group');
    set(scg, 'aria-labelledby', 'cw-help-sc');
    const scBtns: HTMLButtonElement[] = [];
    const curSc: SingleKeyShortcutMode = comfort.shortcutMode ?? 'single';
    for (const [val, lbl] of [
      ['single', 'Single'],
      ['alt', 'Alt+Key'],
      ['off', 'Off'],
    ] as const) {
      const on = curSc === val;
      const b = mk('button', `player-btn sm cw-help-sb${on ? ' active' : ''}`, lbl);
      b.type = 'button';
      set(b, 'data-shortcut-mode', val);
      set(b, 'aria-pressed', String(on));
      b.onclick = () => {
        comfort.shortcutMode = val;
        for (const x of scBtns) {
          set(x, 'aria-pressed', String(x === b));
          x.classList.toggle('active', x === b);
        }
      };
      scBtns.push(b);
      scg.appendChild(b);
    }
    scw.append(scl, scg);

    const il = mk('label', 'cw-help-chk');
    const inv = mk('input');
    inv.type = 'checkbox';
    inv.id = 'cw-help-invert-y';
    inv.checked = comfort.invertY;
    inv.onchange = () => {
      comfort.invertY = inv.checked;
    };
    il.append(inv, mk('span', '', 'Invert Y'));
    row.append(sw, scw, il);
    cs.append(mk('h3', 'cw-help-h', 'Session Comfort'), row);

    const bar = mk('div', 'cw-help-bar');
    for (const t of [`Motion: ${rm ? 'Reduced' : 'Normal'}`, `Audio: ${muted ? 'Off' : 'On'}`, `Gamepad: ${gp ? 'On' : 'None'}`, 'Session only']) {
      bar.appendChild(mk('span', 'player-pill', t));
    }
    body.append(grid, cs, bar);
  };

  return {
    isOpen: () => isOpen,
    open: () => {
      if (!isOpen) prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      isOpen = true;
      render();
      bd.hidden = false;
      set(trigger, 'aria-expanded', 'true');
      onToggle();
      closeBtn.focus();
    },
    close,
    handleKeyDown: (ev) => {
      if (!isOpen || ev.ctrlKey || ev.metaKey) return false;
      if (ev.key === 'Escape' && !ev.altKey) {
        ev.preventDefault();
        close();
      } else if (ev.key === 'Tab' && !ev.altKey) {
        const f = Array.from(card.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),[tabindex="0"]')).filter((n) => !n.hidden && !n.closest('[hidden]'));
        if (f.length) {
          const i = f.indexOf(document.activeElement as HTMLElement);
          ev.preventDefault();
          f[ev.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : i < 0 || i >= f.length - 1 ? 0 : i + 1]!.focus();
        }
      } else if (
        !(ev.target instanceof Element && ev.target.closest('input,textarea,select')) &&
        !ev.repeat &&
        matchesCharShortcut(ev, comfort.shortcutMode ?? 'single') &&
        (ev.key === '?' || ev.code === 'KeyH')
      ) {
        ev.preventDefault();
        close();
      }
      return true;
    },
    dispose: () => {
      isOpen = false;
      bd.remove();
    },
  };
}
export { createPlayerHelpController as default };
