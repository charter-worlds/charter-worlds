// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/portal-overlay.ts
// Shared zero-React 3D doorway plaque + 3D hotspot pin DOM overlay, PortalTriggerGuard,
// reticle target selection, and smooth transition controller.
// Mounted identically inside WalkableStage.tsx (Studio) and src/player/main.ts (Standalone Player).
// Uses CSSOM property updates exclusively (zero inline HTML style="..." attributes) for strict style-src 'self' CSP.

import {
  DEFAULT_RETICLE_CONE_NDC,
  pickReticleTarget,
  type ReticleCandidate,
} from '../shared/player-state.js';
import type { HotspotIconKind } from '../shared/schema.js';
import {
  DEFAULT_SPLAT_FOV_Y_DEG,
  PortalTriggerGuard,
  computePinZIndex,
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
  locked?: boolean;
  lockedMessage?: string;
}

export interface HotspotOverlayItem {
  interactableId: string;
  label: string;
  iconKind?: HotspotIconKind;
  position: [number, number, number];
  inspected?: boolean;
  locked?: boolean;
}

export interface PortalFrameSnapshot {
  viewMatrix: Float32Array;
  cameraPos: readonly [number, number, number];
  aspect: number;
  fovYDeg?: number;
  /** CSS pixel dimensions of the overlay host (keeps Retina dpr=2 and portrait mobile pins pixel-locked). */
  viewportCss?: { readonly width: number; readonly height: number };
}

export type ActiveReticleTarget =
  | { kind: 'hotspot'; item: HotspotOverlayItem }
  | { kind: 'portal'; item: PortalOverlayItem };

export interface PortalOverlayCallbacks {
  onActivatePortal(portal: PortalOverlayItem): void;
  onLockedPortalAttempt?(portal: PortalOverlayItem): void;
  onActivateHotspot?(hotspot: HotspotOverlayItem): void;
  onSetFovYDeg?(fovYDeg: number): void;
  onThresholdStep?(): void;
}

interface PooledPortalRecord {
  portal: PortalOverlayItem;
  button: HTMLButtonElement;
  titleSpan: HTMLSpanElement;
  glyphSpan: HTMLSpanElement;
  distSpan: HTMLSpanElement;
  lastDistText: string;
}

interface PooledHotspotRecord {
  hotspot: HotspotOverlayItem;
  button: HTMLButtonElement;
  iconSpan: HTMLSpanElement;
  titleSpan: HTMLSpanElement;
  distSpan: HTMLSpanElement;
  lastDistText: string;
}

const HOTSPOT_ICON_GLYPHS: Record<HotspotIconKind, string> = {
  inspect: '◎',
  clue: '✦',
  key: '⚷',
  lore: '❖',
};

const FADE_OUT_MS = 140;
const FADE_IN_MS = 180;
const TRANSITION_FOV_TARGET_DEG = 58;

export class PortalOverlayController {
  private readonly host: HTMLElement;
  private readonly layerEl: HTMLDivElement;
  private readonly curtainEl: HTMLDivElement;
  private readonly callbacks: PortalOverlayCallbacks;
  private readonly guard = new PortalTriggerGuard();
  private readonly portalPool = new Map<string, PooledPortalRecord>();
  private readonly hotspotPool = new Map<string, PooledHotspotRecord>();

  private portals: PortalOverlayItem[] = [];
  private hotspots: HotspotOverlayItem[] = [];
  private lastReticleCandidates: ReticleCandidate[] = [];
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
    this.layerEl.setAttribute('aria-label', 'In-world 3D doorways and interactive hotspots');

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

    for (const [exitId, rec] of this.portalPool.entries()) {
      if (!activeIds.has(exitId)) {
        rec.button.remove();
        this.portalPool.delete(exitId);
      }
    }

    for (const portal of this.portals) {
      let rec = this.portalPool.get(portal.exitId);
      if (!rec) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'portal-plaque';
        button.hidden = true;
        button.dataset.exitId = portal.exitId;

        const titleSpan = document.createElement('span');
        titleSpan.className = 'portal-plaque-title';
        const glyphSpan = document.createElement('span');
        glyphSpan.setAttribute('aria-hidden', 'true');
        glyphSpan.textContent = '→';
        const distSpan = document.createElement('span');
        distSpan.className = 'portal-plaque-dist';
        distSpan.setAttribute('aria-hidden', 'true');
        button.appendChild(titleSpan);
        button.appendChild(glyphSpan);
        button.appendChild(distSpan);

        const exitIdCaptured = portal.exitId;
        button.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const current = this.portalPool.get(exitIdCaptured)?.portal;
          if (!current) return;
          if (current.locked) {
            this.callbacks.onLockedPortalAttempt?.(current);
          } else {
            this.triggerTransition(current);
          }
        });

        this.layerEl.appendChild(button);
        rec = { portal, button, titleSpan, glyphSpan, distSpan, lastDistText: '' };
        this.portalPool.set(portal.exitId, rec);
      }

      rec.portal = portal;
      const displayLabel = portal.label.trim() || portal.targetName;
      rec.titleSpan.textContent = portal.locked ? `${displayLabel} (Locked)` : displayLabel;
      rec.glyphSpan.textContent = portal.locked ? '🔒' : '→';
      rec.button.classList.toggle('locked', Boolean(portal.locked));
      rec.button.title = portal.locked
        ? portal.lockedMessage?.trim() || `${displayLabel} is locked`
        : portal.walkThroughEnabled
          ? `${displayLabel} → ${portal.targetName} (click or walk through within ${portal.triggerRadiusMeters.toFixed(2)} m)`
          : `${displayLabel} → ${portal.targetName} (click to enter)`;
    }
  }

  setHotspots(hotspots: readonly HotspotOverlayItem[]): void {
    this.hotspots = hotspots.map((h) => ({
      ...h,
      position: [h.position[0], h.position[1], h.position[2]],
    }));

    const activeIds = new Set(this.hotspots.map((h) => h.interactableId));

    for (const [id, rec] of this.hotspotPool.entries()) {
      if (!activeIds.has(id)) {
        rec.button.remove();
        this.hotspotPool.delete(id);
      }
    }

    for (const hotspot of this.hotspots) {
      let rec = this.hotspotPool.get(hotspot.interactableId);
      if (!rec) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'hotspot-pin';
        button.hidden = true;
        button.dataset.hotspotId = hotspot.interactableId;

        const iconSpan = document.createElement('span');
        iconSpan.className = 'hotspot-pin-icon';
        iconSpan.setAttribute('aria-hidden', 'true');
        const titleSpan = document.createElement('span');
        titleSpan.className = 'hotspot-pin-title';
        const distSpan = document.createElement('span');
        distSpan.className = 'hotspot-pin-dist';
        distSpan.setAttribute('aria-hidden', 'true');
        button.appendChild(iconSpan);
        button.appendChild(titleSpan);
        button.appendChild(distSpan);

        const idCaptured = hotspot.interactableId;
        button.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const current = this.hotspotPool.get(idCaptured)?.hotspot;
          if (current) {
            this.callbacks.onActivateHotspot?.(current);
          }
        });

        this.layerEl.appendChild(button);
        rec = { hotspot, button, iconSpan, titleSpan, distSpan, lastDistText: '' };
        this.hotspotPool.set(hotspot.interactableId, rec);
      }

      rec.hotspot = hotspot;
      const glyph = hotspot.locked
        ? '🔒'
        : hotspot.inspected
          ? '✓'
          : HOTSPOT_ICON_GLYPHS[hotspot.iconKind ?? 'inspect'];
      rec.iconSpan.textContent = glyph;
      rec.titleSpan.textContent = hotspot.locked ? `${hotspot.label} (Locked)` : hotspot.label;
      rec.button.classList.toggle('inspected', Boolean(hotspot.inspected));
      rec.button.classList.toggle('locked', Boolean(hotspot.locked));
      rec.button.title = hotspot.locked
        ? `${hotspot.label} (requires discovery)`
        : hotspot.inspected
          ? `${hotspot.label} (inspected — click to view again)`
          : `Inspect ${hotspot.label}`;
    }
  }

  /** Resets spatial + movement latch hysteresis upon arriving in a room (prevents doorway ping-pong loops). */
  resetOnRoomEntry(
    arrivalPos: readonly [number, number, number],
    portals?: readonly PortalOverlayItem[],
    hotspots?: readonly HotspotOverlayItem[],
  ): void {
    if (portals) {
      this.setPortals(portals);
    }
    if (hotspots) {
      this.setHotspots(hotspots);
    }
    this.prevCamPos = [arrivalPos[0], arrivalPos[1], arrivalPos[2]];
    const candidates: PortalTriggerCandidate[] = this.portals.map((p) => ({
      exitId: p.exitId,
      position: p.position,
      triggerRadiusMeters: p.triggerRadiusMeters,
      walkThroughEnabled: p.walkThroughEnabled,
      locked: p.locked,
    }));
    this.guard.resetOnEntry(arrivalPos, candidates);
  }

  /** Frame-locked 60 FPS projection + focus-safe numeric zIndex + walk-through/locked-bump guard (zero React re-renders). */
  updateFrame(frame: PortalFrameSnapshot): void {
    if (this.disposed) return;
    const fov = frame.fovYDeg ?? DEFAULT_SPLAT_FOV_Y_DEG;
    const cssBox =
      frame.viewportCss && frame.viewportCss.width >= 2 && frame.viewportCss.height >= 2
        ? frame.viewportCss
        : null;
    const aspect = cssBox ? cssBox.width / cssBox.height : frame.aspect;
    const reticleList: ReticleCandidate[] = [];

    for (const portal of this.portals) {
      const rec = this.portalPool.get(portal.exitId);
      if (!rec) continue;

      const proj = projectWorldToScreen(portal.position, frame.viewMatrix, aspect, fov);
      reticleList.push({
        kind: 'portal',
        id: portal.exitId,
        ndcX: proj.ndcX,
        ndcY: proj.ndcY,
        distanceMeters: proj.distanceMeters,
        visible: proj.visible,
        locked: portal.locked,
      });

      if (!proj.visible) {
        if (!rec.button.hidden) {
          rec.button.hidden = true;
        }
        continue;
      }

      if (rec.button.hidden) {
        rec.button.hidden = false;
      }
      rec.button.style.left = cssBox
        ? `${((proj.uPct / 100) * cssBox.width).toFixed(2)}px`
        : `${proj.uPct}%`;
      rec.button.style.top = cssBox
        ? `${((proj.vPct / 100) * cssBox.height).toFixed(2)}px`
        : `${proj.vPct}%`;
      rec.button.style.transform = `translate(-50%, -50%) scale(${proj.scale})`;
      rec.button.style.zIndex = String(computePinZIndex(proj.distanceMeters));
      rec.button.style.setProperty('--portal-opacity', String(proj.opacity));

      const distText = `${proj.distanceMeters.toFixed(1)}m`;
      if (distText !== rec.lastDistText) {
        rec.lastDistText = distText;
        rec.distSpan.textContent = distText;
      }
    }

    for (const hotspot of this.hotspots) {
      const rec = this.hotspotPool.get(hotspot.interactableId);
      if (!rec) continue;

      const proj = projectWorldToScreen(hotspot.position, frame.viewMatrix, aspect, fov);
      reticleList.push({
        kind: 'hotspot',
        id: hotspot.interactableId,
        ndcX: proj.ndcX,
        ndcY: proj.ndcY,
        distanceMeters: proj.distanceMeters,
        visible: proj.visible,
        locked: hotspot.locked,
        inspected: hotspot.inspected,
      });

      if (!proj.visible) {
        if (!rec.button.hidden) {
          rec.button.hidden = true;
        }
        continue;
      }

      if (rec.button.hidden) {
        rec.button.hidden = false;
      }
      rec.button.style.left = cssBox
        ? `${((proj.uPct / 100) * cssBox.width).toFixed(2)}px`
        : `${proj.uPct}%`;
      rec.button.style.top = cssBox
        ? `${((proj.vPct / 100) * cssBox.height).toFixed(2)}px`
        : `${proj.vPct}%`;
      rec.button.style.transform = `translate(-50%, -50%) scale(${proj.scale})`;
      rec.button.style.zIndex = String(computePinZIndex(proj.distanceMeters));
      rec.button.style.setProperty('--portal-opacity', String(proj.opacity));

      const distText = `${proj.distanceMeters.toFixed(1)}m`;
      if (distText !== rec.lastDistText) {
        rec.lastDistText = distText;
        rec.distSpan.textContent = distText;
      }
    }

    this.lastReticleCandidates = reticleList;

    if (!this.transitioning && this.portals.length > 0) {
      const prev = this.prevCamPos ?? frame.cameraPos;
      const step = this.guard.evaluateStepWithEvents(prev, frame.cameraPos, this.portals);
      if (step.triggeredExitId) {
        const hit = this.portals.find((p) => p.exitId === step.triggeredExitId);
        if (hit && !hit.locked) {
          this.triggerTransition(hit);
        }
      } else if (step.lockedBumpExitId) {
        const hit = this.portals.find((p) => p.exitId === step.lockedBumpExitId);
        if (hit) {
          this.callbacks.onLockedPortalAttempt?.(hit);
        }
      }
    }

    this.prevCamPos = [frame.cameraPos[0], frame.cameraPos[1], frame.cameraPos[2]];
  }

  /** Returns the best interactive pin inside the screen-center reticle cone (for opt-in pointer-lock [E]). */
  getReticleTarget(maxNdcRadius: number = DEFAULT_RETICLE_CONE_NDC): ActiveReticleTarget | null {
    const picked = pickReticleTarget(this.lastReticleCandidates, maxNdcRadius);
    if (!picked) return null;
    if (picked.kind === 'hotspot') {
      const item = this.hotspotPool.get(picked.id)?.hotspot;
      return item ? { kind: 'hotspot', item } : null;
    }
    const item = this.portalPool.get(picked.id)?.portal;
    return item ? { kind: 'portal', item } : null;
  }

  /** Activates whichever hotspot or doorway sits inside the screen-center reticle cone. */
  activateReticleTarget(maxNdcRadius: number = DEFAULT_RETICLE_CONE_NDC): boolean {
    const target = this.getReticleTarget(maxNdcRadius);
    if (!target) return false;
    if (target.kind === 'hotspot') {
      this.callbacks.onActivateHotspot?.(target.item);
      return true;
    }
    if (target.item.locked) {
      this.callbacks.onLockedPortalAttempt?.(target.item);
    } else {
      this.triggerTransition(target.item);
    }
    return true;
  }

  /** Smooth 140 ms fade-out + 62°->58° FOV step-in -> room swap -> 180 ms fade-in (respects prefers-reduced-motion). */
  triggerTransition(portal: PortalOverlayItem): void {
    if (this.disposed || this.transitioning) return;
    if (portal.locked) {
      this.callbacks.onLockedPortalAttempt?.(portal);
      return;
    }
    this.transitioning = true;
    this.guard.markTransitionStarted();
    this.callbacks.onThresholdStep?.();

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (
      prefersReducedMotion ||
      typeof window === 'undefined' ||
      typeof window.requestAnimationFrame !== 'function'
    ) {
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
      const fov =
        DEFAULT_SPLAT_FOV_Y_DEG + (TRANSITION_FOV_TARGET_DEG - DEFAULT_SPLAT_FOV_Y_DEG) * eased;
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
    for (const rec of this.portalPool.values()) {
      rec.button.remove();
    }
    this.portalPool.clear();
    for (const rec of this.hotspotPool.values()) {
      rec.button.remove();
    }
    this.hotspotPool.clear();
    this.lastReticleCandidates = [];
    this.layerEl.remove();
    this.curtainEl.remove();
  }
}
