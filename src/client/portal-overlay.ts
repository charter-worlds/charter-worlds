// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/portal-overlay.ts
// Shared zero-React 3D doorway plaque DOM overlay + PortalTriggerGuard + smooth transition controller.
// Mounted identically inside WalkableStage.tsx (Studio) and src/player/main.ts (Standalone Player).
// Uses CSSOM property updates exclusively (zero inline HTML style="..." attributes) for strict style-src 'self' CSP.

import {
  DEFAULT_SPLAT_FOV_Y_DEG,
  PortalTriggerGuard,
  projectWorldToScreen,
  type PortalTriggerCandidate,
} from '../shared/splat-math.js';

export interface PortalOverlayItem {
  exitId: string;
  targetRoomId: string;
  label: string;
  targetName: string;
  position: [number, number, number];
  triggerRadiusMeters: number;
  walkThroughEnabled: boolean;
  transitionNarration?: string;
}

export interface PortalFrameSnapshot {
  viewMatrix: Float32Array;
  cameraPos: readonly [number, number, number];
  aspect: number;
  fovYDeg?: number;
}

export interface PortalOverlayCallbacks {
  onActivatePortal(portal: PortalOverlayItem): void;
  onSetFovYDeg?(fovYDeg: number): void;
  onThresholdStep?(): void;
}

interface PooledButtonRecord {
  portal: PortalOverlayItem;
  button: HTMLButtonElement;
  titleSpan: HTMLSpanElement;
  distSpan: HTMLSpanElement;
  lastDistText: string;
}

const FADE_OUT_MS = 140;
const FADE_IN_MS = 180;
const TRANSITION_FOV_TARGET_DEG = 58;

export class PortalOverlayController {
  private readonly host: HTMLElement;
  private readonly layerEl: HTMLDivElement;
  private readonly curtainEl: HTMLDivElement;
  private readonly callbacks: PortalOverlayCallbacks;
  private readonly guard = new PortalTriggerGuard();
  private readonly pool = new Map<string, PooledButtonRecord>();

  private portals: PortalOverlayItem[] = [];
  private prevCamPos: [number, number, number] | null = null;
  private transitionRafId = 0;
  private transitioning = false;
  private disposed = false;

  constructor(host: HTMLElement, callbacks: PortalOverlayCallbacks) {
    this.host = host;
    this.callbacks = callbacks;

    this.layerEl = document.createElement('div');
    this.layerEl.className = 'portal-overlay-layer';
    this.layerEl.setAttribute('role', 'group');
    this.layerEl.setAttribute('aria-label', 'In-world 3D doorway plaques');

    this.curtainEl = document.createElement('div');
    this.curtainEl.className = 'portal-fade-curtain';
    this.curtainEl.setAttribute('aria-hidden', 'true');

    this.host.appendChild(this.layerEl);
    this.host.appendChild(this.curtainEl);
  }

  setPortals(portals: readonly PortalOverlayItem[]): void {
    this.portals = portals.map((p) => ({
      ...p,
      position: [p.position[0], p.position[1], p.position[2]],
    }));

    const activeIds = new Set(this.portals.map((p) => p.exitId));

    for (const [exitId, rec] of this.pool.entries()) {
      if (!activeIds.has(exitId)) {
        rec.button.remove();
        this.pool.delete(exitId);
      }
    }

    for (const portal of this.portals) {
      let rec = this.pool.get(portal.exitId);
      if (!rec) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'portal-plaque';
        button.hidden = true;
        button.dataset.exitId = portal.exitId;

        const titleSpan = document.createElement('span');
        titleSpan.className = 'portal-plaque-title';
        const arrowSpan = document.createElement('span');
        arrowSpan.setAttribute('aria-hidden', 'true');
        arrowSpan.textContent = '→';
        const distSpan = document.createElement('span');
        distSpan.className = 'portal-plaque-dist';
        distSpan.setAttribute('aria-hidden', 'true');
        button.appendChild(titleSpan);
        button.appendChild(arrowSpan);
        button.appendChild(distSpan);

        const exitIdCaptured = portal.exitId;
        button.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const current = this.pool.get(exitIdCaptured)?.portal;
          if (current) {
            this.triggerTransition(current);
          }
        });

        this.layerEl.appendChild(button);
        rec = { portal, button, titleSpan, distSpan, lastDistText: '' };
        this.pool.set(portal.exitId, rec);
      }

      rec.portal = portal;
      const displayLabel = portal.label.trim() || portal.targetName;
      rec.titleSpan.textContent = displayLabel;
      rec.button.title = portal.walkThroughEnabled
        ? `${displayLabel} → ${portal.targetName} (click or walk through within ${portal.triggerRadiusMeters.toFixed(2)} m)`
        : `${displayLabel} → ${portal.targetName} (click to enter)`;
    }
  }

  /** Resets spatial + movement latch hysteresis upon arriving in a room (prevents doorway ping-pong loops). */
  resetOnRoomEntry(
    arrivalPos: readonly [number, number, number],
    portals?: readonly PortalOverlayItem[],
  ): void {
    if (portals) {
      this.setPortals(portals);
    }
    this.prevCamPos = [arrivalPos[0], arrivalPos[1], arrivalPos[2]];
    const candidates: PortalTriggerCandidate[] = this.portals.map((p) => ({
      exitId: p.exitId,
      position: p.position,
      triggerRadiusMeters: p.triggerRadiusMeters,
      walkThroughEnabled: p.walkThroughEnabled,
    }));
    this.guard.resetOnEntry(arrivalPos, candidates);
  }

  /** Frame-locked 60 FPS projection + walk-through guard evaluation (zero React re-renders). */
  updateFrame(frame: PortalFrameSnapshot): void {
    if (this.disposed) return;
    const fov = frame.fovYDeg ?? DEFAULT_SPLAT_FOV_Y_DEG;

    for (const portal of this.portals) {
      const rec = this.pool.get(portal.exitId);
      if (!rec) continue;

      const proj = projectWorldToScreen(
        portal.position,
        frame.viewMatrix,
        frame.aspect,
        fov,
      );

      if (!proj.visible) {
        if (!rec.button.hidden) {
          rec.button.hidden = true;
        }
        continue;
      }

      if (rec.button.hidden) {
        rec.button.hidden = false;
      }
      rec.button.style.left = `${proj.uPct}%`;
      rec.button.style.top = `${proj.vPct}%`;
      rec.button.style.transform = `translate(-50%, -50%) scale(${proj.scale})`;
      rec.button.style.setProperty('--portal-opacity', String(proj.opacity));

      const distText = `${proj.distanceMeters.toFixed(1)}m`;
      if (distText !== rec.lastDistText) {
        rec.lastDistText = distText;
        rec.distSpan.textContent = distText;
      }
    }

    if (!this.transitioning && this.portals.length > 0) {
      const prev = this.prevCamPos ?? frame.cameraPos;
      const triggeredExitId = this.guard.evaluateStep(prev, frame.cameraPos, this.portals);
      if (triggeredExitId) {
        const hit = this.portals.find((p) => p.exitId === triggeredExitId);
        if (hit) {
          this.triggerTransition(hit);
        }
      }
    }

    this.prevCamPos = [frame.cameraPos[0], frame.cameraPos[1], frame.cameraPos[2]];
  }

  /** Smooth 140 ms fade-out + 62°->58° FOV step-in -> room swap -> 180 ms fade-in (respects prefers-reduced-motion). */
  triggerTransition(portal: PortalOverlayItem): void {
    if (this.disposed || this.transitioning) return;
    this.transitioning = true;
    this.guard.markTransitionStarted();
    this.callbacks.onThresholdStep?.();

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      this.callbacks.onSetFovYDeg?.(DEFAULT_SPLAT_FOV_Y_DEG);
      this.curtainEl.style.opacity = '0';
      this.transitioning = false;
      this.guard.clearTransition();
      this.callbacks.onActivatePortal(portal);
      return;
    }

    this.cancelTransitionAnimation();
    const outStart = performance.now();

    const stepOut = (now: number) => {
      if (this.disposed) return;
      const t = Math.min(1, (now - outStart) / FADE_OUT_MS);
      const eased = t * t;
      this.curtainEl.style.opacity = String(eased);
      const fov = DEFAULT_SPLAT_FOV_Y_DEG + (TRANSITION_FOV_TARGET_DEG - DEFAULT_SPLAT_FOV_Y_DEG) * eased;
      this.callbacks.onSetFovYDeg?.(fov);

      if (t < 1) {
        this.transitionRafId = window.requestAnimationFrame(stepOut);
        return;
      }

      // Peak dark: swap room via LRU cache and restore resting FOV
      this.callbacks.onSetFovYDeg?.(DEFAULT_SPLAT_FOV_Y_DEG);
      this.callbacks.onActivatePortal(portal);

      const inStart = performance.now();
      const stepIn = (tInNow: number) => {
        if (this.disposed) return;
        const p = Math.min(1, (tInNow - inStart) / FADE_IN_MS);
        this.curtainEl.style.opacity = String(Math.max(0, 1 - p));
        if (p < 1) {
          this.transitionRafId = window.requestAnimationFrame(stepIn);
          return;
        }
        this.curtainEl.style.opacity = '0';
        this.transitionRafId = 0;
        this.transitioning = false;
        this.guard.clearTransition();
      };

      this.transitionRafId = window.requestAnimationFrame(stepIn);
    };

    this.transitionRafId = window.requestAnimationFrame(stepOut);
  }

  private cancelTransitionAnimation(): void {
    if (this.transitionRafId !== 0 && typeof window !== 'undefined') {
      window.cancelAnimationFrame(this.transitionRafId);
      this.transitionRafId = 0;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.cancelTransitionAnimation();
    this.callbacks.onSetFovYDeg?.(DEFAULT_SPLAT_FOV_Y_DEG);
    for (const rec of this.pool.values()) {
      rec.button.remove();
    }
    this.pool.clear();
    this.layerEl.remove();
    this.curtainEl.remove();
  }
}
