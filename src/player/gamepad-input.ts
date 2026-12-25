// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/player/gamepad-input.ts
// Zero-idle-cost lazy W3C Standard Gamepad input module loaded strictly on controller connect.
// Zero localStorage/IndexedDB usage; safe no-op when Permissions-Policy blocks navigator.getGamepads().

export interface GamepadMoveLookSample {
  forward: number;
  strafe: number;
  yawDeltaRad: number;
  pitchDeltaRad: number;
}

export interface GamepadInputController {
  isConnected(): boolean;
  sampleMoveLook(dtSec: number): GamepadMoveLookSample;
  onConnectEvent(): void;
  dispose(): void;
}

const DEADZONE = 0.18;
const YAW_SPEED_RAD_S = 2.1;
const PITCH_SPEED_RAD_S = 1.55;
const ZERO_SAMPLE: GamepadMoveLookSample = { forward: 0, strafe: 0, yawDeltaRad: 0, pitchDeltaRad: 0 };

/** Applies radial deadzone (0.18) and smooth response curve to a 2D stick pair. */
export function shapeStickAxes(rawX: number, rawY: number): { x: number; y: number } {
  const x = Number.isFinite(rawX) ? Math.max(-1, Math.min(1, rawX)) : 0;
  const y = Number.isFinite(rawY) ? Math.max(-1, Math.min(1, rawY)) : 0;
  const mag = Math.hypot(x, y);
  if (mag <= DEADZONE) return { x: 0, y: 0 };
  const norm = Math.min(1, (mag - DEADZONE) / (1 - DEADZONE));
  const scale = (norm * (0.35 + 0.65 * norm)) / mag;
  return { x: x * scale, y: y * scale };
}

function safeReadActiveGamepad(): Gamepad | null {
  try {
    const pads = navigator.getGamepads?.();
    if (!pads) return null;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (p && p.connected) return p;
    }
    return null;
  } catch {
    return null;
  }
}

function dispatchKey(key: string, code: string): void {
  if (typeof window === 'undefined' || typeof KeyboardEvent === 'undefined') return;
  window.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true }));
}

export function createGamepadInputController(
  isModalOpen: () => boolean,
  onDispatchKey: (key: string, code: string) => void = dispatchKey,
): GamepadInputController {
  let activePadIndex: number | null = null;
  let prevButtons: boolean[] = [];
  let connected = false;
  let rafId = 0;
  let disposed = false;

  const stopLoop = (): void => {
    if (rafId !== 0 && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  const resetState = (): void => {
    activePadIndex = null;
    prevButtons = [];
  };

  const pollButtons = (pad: Gamepad): void => {
    if (activePadIndex !== pad.index) {
      activePadIndex = pad.index;
      prevButtons = pad.buttons.map((b) => Boolean(b?.pressed));
      return;
    }
    const rising = (idx: number): boolean => Boolean(pad.buttons[idx]?.pressed) && !(prevButtons[idx] ?? false);
    const a = rising(0);
    const b = rising(1);
    const map = rising(9) || rising(3);
    const r3 = rising(11);
    prevButtons = pad.buttons.map((btn) => Boolean(btn?.pressed));

    if (a) {
      const bootOpen = typeof document !== 'undefined' && !document.getElementById('boot-overlay')?.hidden;
      if (bootOpen) onDispatchKey('Enter', 'Enter');
      else onDispatchKey('e', 'KeyE');
    } else if (b) {
      onDispatchKey('Escape', 'Escape');
    } else if (map) {
      onDispatchKey('m', 'KeyM');
    } else if (r3 && !isModalOpen()) {
      onDispatchKey('r', 'KeyR');
    }
  };

  const tick = (): void => {
    if (disposed) return;
    const pad = safeReadActiveGamepad();
    if (!pad) {
      connected = false;
      resetState();
      rafId = 0;
      return;
    }
    connected = true;
    pollButtons(pad);
    rafId = window.requestAnimationFrame(tick);
  };

  const ensureLoop = (): void => {
    if (disposed) return;
    const pad = safeReadActiveGamepad();
    if (!pad) {
      connected = false;
      resetState();
      stopLoop();
      return;
    }
    connected = true;
    if (rafId === 0 && typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      rafId = window.requestAnimationFrame(tick);
    }
  };

  const onDisconnect = (): void => {
    const remaining = safeReadActiveGamepad();
    if (!remaining) {
      connected = false;
      resetState();
      stopLoop();
    } else if (remaining.index !== activePadIndex) {
      activePadIndex = remaining.index;
      prevButtons = remaining.buttons.map((b) => Boolean(b?.pressed));
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('gamepadconnected', ensureLoop);
    window.addEventListener('gamepaddisconnected', onDisconnect);
  }
  ensureLoop();

  return {
    isConnected: () => connected,
    onConnectEvent: ensureLoop,
    sampleMoveLook: (dtSec: number): GamepadMoveLookSample => {
      if (disposed || !connected || isModalOpen()) return ZERO_SAMPLE;
      const pad = safeReadActiveGamepad();
      if (!pad) return ZERO_SAMPLE;
      const left = shapeStickAxes(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
      const right = shapeStickAxes(pad.axes[2] ?? 0, pad.axes[3] ?? 0);
      return {
        forward: -left.y,
        strafe: left.x,
        yawDeltaRad: -right.x * YAW_SPEED_RAD_S * dtSec,
        pitchDeltaRad: -right.y * PITCH_SPEED_RAD_S * dtSec,
      };
    },
    dispose: () => {
      disposed = true;
      connected = false;
      resetState();
      stopLoop();
      if (typeof window !== 'undefined') {
        window.removeEventListener('gamepadconnected', ensureLoop);
        window.removeEventListener('gamepaddisconnected', onDisconnect);
      }
    },
  };
}
export { createGamepadInputController as default };
