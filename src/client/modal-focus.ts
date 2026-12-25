// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/modal-focus.ts
// Cross-browser modal/drawer opener focus tracker (handles React autoFocus commit ordering and WebKit pointer clicks).

const INTERACTIVE_SELECTOR =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';

let lastStudioTriggerEl: HTMLElement | null = null;
const trackedStudioDocs = new WeakSet<object>();

export function installStudioFocusTracker(): void {
  if (typeof document === 'undefined' || !document || typeof document.addEventListener !== 'function') {
    return;
  }
  if (trackedStudioDocs.has(document)) return;
  trackedStudioDocs.add(document);
  const record = (ev: Event) => {
    const raw = ev.target;
    if (!raw || typeof (raw as Element).closest !== 'function') return;
    const hit = (raw as Element).closest<HTMLElement>(INTERACTIVE_SELECTOR);
    if (!hit || (typeof hit.closest === 'function' && hit.closest('[role="dialog"]'))) return;
    lastStudioTriggerEl = hit;
  };
  document.addEventListener('pointerdown', record, true);
  document.addEventListener('click', record, true);
}

export function isMeaningfulFocusTarget(
  el: unknown,
  excludeContainer?: HTMLElement | null,
): el is HTMLElement {
  if (typeof HTMLElement === 'undefined' || !(el instanceof HTMLElement)) return false;
  if (typeof document !== 'undefined' && (el === document.body || el === document.documentElement)) {
    return false;
  }
  if (el.isConnected === false || el.hidden) return false;
  if (typeof el.closest === 'function') {
    if (el.closest('[hidden]') || el.closest('[role="dialog"]')) return false;
  }
  if (excludeContainer && typeof excludeContainer.contains === 'function' && excludeContainer.contains(el)) {
    return false;
  }
  return true;
}

export function captureStudioModalOpener(
  excludeContainer?: HTMLElement | null,
): HTMLElement | null {
  installStudioFocusTracker();
  if (typeof document === 'undefined' || !document) return null;
  if (isMeaningfulFocusTarget(document.activeElement, excludeContainer)) {
    return document.activeElement;
  }
  if (isMeaningfulFocusTarget(lastStudioTriggerEl, excludeContainer)) {
    return lastStudioTriggerEl;
  }
  return null;
}
