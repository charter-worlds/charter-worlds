// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/modal-focus.ts
// Cross-browser modal/drawer opener focus tracker & shared React modal focus hook
// (handles React autoFocus commit ordering, WebKit pointer clicks, Tab trapping, Escape, and focus restoration).

import { useEffect, useRef, type RefObject } from 'react';

const INTERACTIVE_SELECTOR =
  'button:not(:disabled):not([tabindex="-1"]), [href]:not([tabindex="-1"]), input:not(:disabled):not([tabindex="-1"]), select:not(:disabled):not([tabindex="-1"]), textarea:not(:disabled):not([tabindex="-1"]), [tabindex="0"]';

export const STUDIO_FOCUSABLE_SELECTOR =
  'button:not(:disabled):not([tabindex="-1"]), [href]:not([tabindex="-1"]), input:not(:disabled):not([tabindex="-1"]), select:not(:disabled):not([tabindex="-1"]), textarea:not(:disabled):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])';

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
  document.addEventListener('focusin', record, true);
}

export function isMeaningfulFocusTarget(
  el: unknown,
  excludeContainer?: HTMLElement | null,
  allowInert = false,
): el is HTMLElement {
  if (typeof HTMLElement === 'undefined' || !(el instanceof HTMLElement)) return false;
  if (typeof document !== 'undefined' && (el === document.body || el === document.documentElement)) {
    return false;
  }
  if (el.isConnected === false || el.hidden) return false;
  if ((el as HTMLButtonElement).disabled) return false;
  if (typeof el.closest === 'function') {
    if (el.closest('[hidden]') || (!allowInert && el.closest('[inert]')) || el.closest('[role="dialog"]')) {
      return false;
    }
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
  if (isMeaningfulFocusTarget(document.activeElement, excludeContainer, true)) {
    return document.activeElement;
  }
  if (isMeaningfulFocusTarget(lastStudioTriggerEl, excludeContainer, true)) {
    return lastStudioTriggerEl;
  }
  return null;
}

export function getStudioFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(STUDIO_FOCUSABLE_SELECTOR)).filter(
    (el) =>
      !el.hidden &&
      !(el as HTMLButtonElement).disabled &&
      (typeof el.closest !== 'function' || (!el.closest('[hidden]') && !el.closest('[inert]'))),
  );
}

export function restoreStudioModalFocus(
  target: HTMLElement | null,
  fallback?: HTMLElement | null,
): void {
  const candidate = isMeaningfulFocusTarget(target)
    ? target
    : isMeaningfulFocusTarget(fallback)
      ? fallback
      : typeof document !== 'undefined' && document
        ? Array.from(document.querySelectorAll<HTMLElement>(INTERACTIVE_SELECTOR)).find((el) =>
            isMeaningfulFocusTarget(el),
          ) ?? null
        : null;
  if (!candidate) return;
  try {
    candidate.focus();
  } catch {
    // ignore focus error
  }
}

export interface UseStudioModalFocusOptions {
  open: boolean;
  containerRef: RefObject<HTMLElement | null>;
  initialFocusRef?: RefObject<HTMLElement | null>;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  onEscape?: () => void;
  trapTab?: boolean;
  autoFocus?: boolean;
  restoreFocus?: boolean;
  exitPointerLock?: boolean;
}

export function useStudioModalFocus({
  open,
  containerRef,
  initialFocusRef,
  fallbackFocusRef,
  onEscape,
  trapTab = true,
  autoFocus = true,
  restoreFocus = true,
  exitPointerLock = false,
}: UseStudioModalFocusOptions): void {
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  useEffect(() => {
    installStudioFocusTracker();
  }, []);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      returnFocusRef.current = captureStudioModalOpener(containerRef.current);
      if (exitPointerLock && typeof document !== 'undefined' && document.pointerLockElement) {
        try {
          document.exitPointerLock?.();
        } catch {
          // ignore
        }
      }
      if (autoFocus) {
        const initialTarget =
          initialFocusRef?.current ?? getStudioFocusableElements(containerRef.current)[0] ?? null;
        if (initialTarget) {
          try {
            initialTarget.focus();
          } catch {
            // ignore
          }
        }
      }
    } else if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      if (restoreFocus) {
        restoreStudioModalFocus(target, fallbackFocusRef?.current ?? null);
      }
    }
  }, [autoFocus, containerRef, exitPointerLock, fallbackFocusRef, initialFocusRef, open, restoreFocus]);

  useEffect(() => {
    return () => {
      if (!wasOpenRef.current) return;
      wasOpenRef.current = false;
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      if (restoreFocus) {
        restoreStudioModalFocus(target, fallbackFocusRef?.current ?? null);
      }
    };
  }, [fallbackFocusRef, restoreFocus]);

  useEffect(() => {
    if (!open || (!trapTab && !onEscapeRef.current)) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ev.key === 'Escape' && onEscapeRef.current) {
        ev.preventDefault();
        onEscapeRef.current();
        return;
      }
      if (trapTab && ev.key === 'Tab') {
        const focusables = getStudioFocusableElements(containerRef.current);
        if (focusables.length === 0) return;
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
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [containerRef, open, trapTab]);
}
