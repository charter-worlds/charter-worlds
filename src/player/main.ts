// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/player/main.ts
// Zero-React, zero-runtime-Zod standalone walkable Web Player for Charter Worlds.
// Serves static exports (GitHub Pages subpaths, itch.io .zip) and `charter-worlds play`.

import type { ExitEdge, RoomNode, WalkWorldProject } from '../shared/schema.js';
import { resolveRoomAnchor } from '../shared/anchor-resolver.js';
import { resolveDirectionalSplatPose } from '../shared/splat-math.js';
import { LocalFoleySynth } from '../client/foley-synth.js';
import { PortalOverlayController, type PortalOverlayItem } from '../client/portal-overlay.js';
import {
  SplatLruCache,
  decodeSplatOffThread,
  scheduleNeighborPrefetch,
} from '../client/splat-lru-cache.js';
import { BakedSplatRenderer } from '../client/splat-renderer.js';

function toRelativeAssetUrl(relPath: string): string {
  const clean = relPath.replace(/^\/+/, '').replace(/^\.\//, '');
  return `./${clean}`;
}

function validatePlayerProject(raw: unknown): WalkWorldProject {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid project.charter.json: expected JSON object');
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || typeof obj.name !== 'string') {
    throw new Error('Invalid project.charter.json: missing id or name');
  }
  if (!Array.isArray(obj.rooms) || obj.rooms.length === 0) {
    throw new Error('Invalid project.charter.json: expected at least one room');
  }
  if (!Array.isArray(obj.exits)) {
    throw new Error('Invalid project.charter.json: missing exits array');
  }
  return obj as unknown as WalkWorldProject;
}

function getConnectedExits(
  project: WalkWorldProject,
  roomId: string,
): Array<{ exit: ExitEdge; targetId: string; targetName: string }> {
  return project.exits
    .filter((e) => e.fromRoomId === roomId || (e.bidirectional && e.toRoomId === roomId))
    .map((e) => {
      const targetId = e.fromRoomId === roomId ? e.toRoomId : e.fromRoomId;
      const targetRoom = project.rooms.find((r) => r.id === targetId);
      return { exit: e, targetId, targetName: targetRoom?.name ?? targetId };
    });
}

async function fetchRelativeBytes(relPath: string): Promise<Uint8Array> {
  // Ignore Content-Type header (itch.io & GitHub Pages often serve .spz/.ply as application/octet-stream)
  const res = await fetch(toRelativeAssetUrl(relPath));
  if (!res.ok) {
    throw new Error(`Failed to fetch ${relPath} (HTTP ${res.status})`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

async function bootPlayer(): Promise<void> {
  const titleEl = document.getElementById('world-title') as HTMLElement;
  const roomBadgeEl = document.getElementById('room-badge') as HTMLElement;
  const statusEl = document.getElementById('stage-status') as HTMLElement;
  const canvasEl = document.getElementById('splat-canvas') as HTMLCanvasElement;
  const anchorFallbackEl = document.getElementById('anchor-fallback') as HTMLElement;
  const anchorImgEl = document.getElementById('anchor-img') as HTMLImageElement;
  const anchorRoomNameEl = document.getElementById('anchor-room-name') as HTMLElement;
  const anchorRoomDescEl = document.getElementById('anchor-room-desc') as HTMLElement;
  const portalHostEl = document.getElementById('portal-host') as HTMLElement;
  const bootOverlayEl = document.getElementById('boot-overlay') as HTMLElement;
  const bootTitleEl = document.getElementById('boot-title') as HTMLElement;
  const bootSubtitleEl = document.getElementById('boot-subtitle') as HTMLElement;
  const bootEnterBtn = document.getElementById('boot-enter-btn') as HTMLButtonElement;
  const exitBarEl = document.getElementById('exit-bar') as HTMLElement;
  const narrationBarEl = document.getElementById('narration-bar') as HTMLElement;
  const audioToggleBtn = document.getElementById('audio-toggle-btn') as HTMLButtonElement;
  const resetPoseBtn = document.getElementById('reset-pose-btn') as HTMLButtonElement;
  const fullscreenBtn = document.getElementById('fullscreen-btn') as HTMLButtonElement;
  const touchPadEl = document.getElementById('touch-pad') as HTMLElement;
  const viewportFrameEl = document.getElementById('viewport-frame') as HTMLElement;

  let project: WalkWorldProject;
  try {
    const res = await fetch('./project.charter.json');
    if (!res.ok) {
      throw new Error(`Could not load ./project.charter.json (HTTP ${res.status})`);
    }
    project = validatePlayerProject(await res.json());
  } catch (err) {
    statusEl.textContent = `Load error: ${err instanceof Error ? err.message : String(err)}`;
    bootTitleEl.textContent = 'Unable to Load World';
    bootSubtitleEl.textContent =
      'Serve this exported player folder over HTTP (e.g. GitHub Pages, itch.io, or charter-worlds play).';
    bootEnterBtn.hidden = true;
    return;
  }

  document.title = `${project.name} — Charter Worlds`;
  titleEl.textContent = project.name;
  bootTitleEl.textContent = project.name;
  bootEnterBtn.textContent = `Enter ${project.name}`;

  if (document.fullscreenEnabled) {
    fullscreenBtn.hidden = false;
    fullscreenBtn.addEventListener('click', () => {
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      } else {
        void viewportFrameEl.requestFullscreen().catch(() => {});
      }
    });
  }

  // Reveal touch walk pad on coarse-pointer (mobile/tablet) devices
  if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) {
    touchPadEl.hidden = false;
  }

  const foley = new LocalFoleySynth();
  let audioMuted = true;
  const setAudioMuted = (muted: boolean) => {
    audioMuted = muted;
    foley.setMuted(muted);
    audioToggleBtn.setAttribute('aria-pressed', String(!muted));
    audioToggleBtn.textContent = muted ? 'Audio: Off' : 'Audio: On';
  };
  audioToggleBtn.addEventListener('click', () => setAudioMuted(!audioMuted));

  const cache = new SplatLruCache();
  let renderer: BakedSplatRenderer | null = null;
  let rafId = 0;
  let cancelPrefetch: (() => void) | null = null;
  let loadSeq = 0;
  let currentRoomId = project.startingRoomId;
  let activeConnectedExits = getConnectedExits(project, currentRoomId);

  const keysHeld = new Set<string>();
  const touchHeld = { forward: false, backward: false, left: false, right: false };
  const dragState = { active: false, pointerId: -1, lastX: 0, lastY: 0 };
  const pendingLook = { yaw: 0, pitch: 0 };

  const portalController = new PortalOverlayController(portalHostEl, {
    onActivatePortal: (portal) => {
      void enterRoom(portal.targetRoomId, currentRoomId, portal.transitionNarration);
    },
    onSetFovYDeg: (fov) => {
      renderer?.setFovYDeg(fov);
    },
    onThresholdStep: () => {
      foley.playThresholdLatch();
    },
  });

  // Boot plaque focuses cross-origin itch.io iframe for WASD and unlocks WebAudio cleanly
  bootEnterBtn.addEventListener('click', () => {
    bootOverlayEl.hidden = true;
    setAudioMuted(false);
    foley.playThresholdLatch();
    window.focus();
  });

  resetPoseBtn.addEventListener('click', () => {
    renderer?.resetCameraToSpawn();
  });

  // Unified PointerEvent drag-to-look (mouse + touch)
  canvasEl.addEventListener('pointerdown', (ev) => {
    if (!bootOverlayEl.hidden) return;
    dragState.active = true;
    dragState.pointerId = ev.pointerId;
    dragState.lastX = ev.clientX;
    dragState.lastY = ev.clientY;
    try {
      canvasEl.setPointerCapture(ev.pointerId);
    } catch {
      // ignore if capture is unavailable
    }
  });

  canvasEl.addEventListener('pointermove', (ev) => {
    if (!dragState.active || ev.pointerId !== dragState.pointerId) return;
    const dx = ev.clientX - dragState.lastX;
    const dy = ev.clientY - dragState.lastY;
    dragState.lastX = ev.clientX;
    dragState.lastY = ev.clientY;
    pendingLook.yaw -= dx * 0.0045;
    pendingLook.pitch -= dy * 0.0035;
  });

  const endDrag = (ev: PointerEvent) => {
    if (dragState.pointerId === ev.pointerId) {
      dragState.active = false;
      dragState.pointerId = -1;
    }
  };
  canvasEl.addEventListener('pointerup', endDrag);
  canvasEl.addEventListener('pointercancel', endDrag);

  for (const btn of touchPadEl.querySelectorAll<HTMLButtonElement>('[data-move]')) {
    const dir = btn.dataset.move as keyof typeof touchHeld;
    btn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      touchHeld[dir] = true;
    });
    const release = () => {
      touchHeld[dir] = false;
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('pointerleave', release);
  }

  window.addEventListener('keydown', (ev) => {
    if (!bootOverlayEl.hidden) {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        bootEnterBtn.click();
      }
      return;
    }
    const target = ev.target instanceof Element ? ev.target : null;
    if (ev.code === 'KeyR') {
      ev.preventDefault();
      renderer?.resetCameraToSpawn();
      return;
    }
    if (ev.key >= '1' && ev.key <= '9' && !target?.closest('input, textarea, select')) {
      const idx = Number(ev.key) - 1;
      const hit = activeConnectedExits[idx];
      if (hit) {
        ev.preventDefault();
        foley.playThresholdLatch();
        void enterRoom(hit.targetId, currentRoomId, hit.exit.transitionNarration);
        return;
      }
    }
    if (
      ev.code === 'KeyW' ||
      ev.code === 'KeyA' ||
      ev.code === 'KeyS' ||
      ev.code === 'KeyD' ||
      ev.code === 'ArrowUp' ||
      ev.code === 'ArrowDown' ||
      ev.code === 'ArrowLeft' ||
      ev.code === 'ArrowRight'
    ) {
      ev.preventDefault();
      keysHeld.add(ev.code);
    }
  });

  window.addEventListener('keyup', (ev) => {
    keysHeld.delete(ev.code);
  });

  function renderExitBar(room: RoomNode): void {
    activeConnectedExits = getConnectedExits(project, room.id);
    exitBarEl.textContent = '';

    if (activeConnectedExits.length === 0) {
      const span = document.createElement('span');
      span.className = 'player-pill';
      span.textContent = 'Single-room world (no exits)';
      exitBarEl.appendChild(span);
      return;
    }

    activeConnectedExits.forEach(({ exit, targetId, targetName }, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'player-btn';
      const kbd = document.createElement('span');
      kbd.className = 'player-exit-kbd';
      kbd.textContent = String(idx + 1);
      btn.appendChild(kbd);
      btn.appendChild(document.createTextNode(`${exit.transitionLabel} → ${targetName}`));
      btn.addEventListener('click', () => {
        foley.playThresholdLatch();
        void enterRoom(targetId, room.id, exit.transitionNarration);
      });
      exitBarEl.appendChild(btn);
    });
  }

  function showAnchorFallback(room: RoomNode, fromRoomId?: string): void {
    canvasEl.hidden = true;
    anchorFallbackEl.hidden = false;
    portalController.setPortals([]);

    const resolved = resolveRoomAnchor(room, { fromRoomId });
    if (resolved.anchor) {
      anchorImgEl.src = toRelativeAssetUrl(resolved.anchor.relativePath);
      anchorImgEl.alt = `${room.name} room view`;
      anchorImgEl.hidden = false;
    } else {
      anchorImgEl.hidden = true;
      anchorImgEl.removeAttribute('src');
    }

    anchorRoomNameEl.textContent = room.name;
    anchorRoomDescEl.textContent = `${room.povOpeningClause}. ${room.architectureAndMaterials}`;
    statusEl.textContent = `${room.name} · 2D Room Still`;
  }

  function teardownRenderer(): void {
    cancelPrefetch?.();
    cancelPrefetch = null;
    if (rafId !== 0) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (renderer) {
      renderer.dispose();
      renderer = null;
    }
  }

  async function enterRoom(
    roomId: string,
    fromRoomId?: string,
    narration?: string,
  ): Promise<void> {
    const mySeq = ++loadSeq;
    const room = project.rooms.find((r) => r.id === roomId) ?? project.rooms[0]!;
    currentRoomId = room.id;
    roomBadgeEl.textContent = `${room.name} (${room.scaleKind})`;
    narrationBarEl.textContent = narration?.trim() || room.povOpeningClause;
    renderExitBar(room);
    teardownRenderer();

    const splat = room.neural.bakedSplat;
    if (!splat) {
      showAnchorFallback(room, fromRoomId);
      return;
    }

    canvasEl.hidden = false;
    anchorFallbackEl.hidden = true;
    canvasEl.setAttribute('aria-label', `Interactive 3D Gaussian Splat view of ${room.name}`);
    statusEl.textContent = `Loading ${room.name}…`;

    const cacheKey = `${project.id}:${room.id}:${splat.sha256}`;
    try {
      let cloud = cache.get(cacheKey);
      if (!cloud) {
        const bytes = await fetchRelativeBytes(splat.relativePath);
        if (mySeq !== loadSeq) return;
        cloud = await decodeSplatOffThread(bytes, splat.format, {
          maxSplats: 262_144,
          minAlpha: 10,
        });
        if (mySeq !== loadSeq) return;
        cache.set(cacheKey, cloud);
      }

      const activeRenderer = new BakedSplatRenderer(canvasEl);
      renderer = activeRenderer;

      const resolvedPose = resolveDirectionalSplatPose(splat, fromRoomId);
      activeRenderer.setCloud(cloud, resolvedPose.pose, splat.transform);

      const portalItems: PortalOverlayItem[] = [];
      if (splat.portalAnchors) {
        for (const { exit, targetId, targetName } of activeConnectedExits) {
          const anchor = splat.portalAnchors[exit.id];
          if (!anchor) continue;
          portalItems.push({
            exitId: exit.id,
            targetRoomId: targetId,
            label: anchor.label?.trim() || exit.transitionLabel,
            targetName,
            position: [anchor.position[0], anchor.position[1], anchor.position[2]],
            triggerRadiusMeters: anchor.triggerRadiusMeters,
            walkThroughEnabled: anchor.walkThroughEnabled,
            transitionNarration: exit.transitionNarration,
          });
        }
      }

      portalController.resetOnRoomEntry(resolvedPose.pose.position, portalItems);
      activeRenderer.setOnAfterRender(() => {
        portalController.updateFrame({
          viewMatrix: activeRenderer.getViewMatrix(),
          cameraPos: activeRenderer.getCameraPosition(),
          aspect: activeRenderer.getAspect(),
          fovYDeg: activeRenderer.getFovYDeg(),
        });
      });

      // Background 1-neighbor prefetch on idle (strictly CPU cache, 1-active-room GPU)
      const neighbor = activeConnectedExits
        .map((c) => project.rooms.find((r) => r.id === c.targetId))
        .find(
          (nr) =>
            nr?.neural.bakedSplat &&
            !cache.has(`${project.id}:${nr.id}:${nr.neural.bakedSplat.sha256}`),
        );
      if (neighbor?.neural.bakedSplat) {
        const nSplat = neighbor.neural.bakedSplat;
        const nKey = `${project.id}:${neighbor.id}:${nSplat.sha256}`;
        cancelPrefetch = scheduleNeighborPrefetch(() => {
          if (mySeq !== loadSeq || cache.has(nKey)) return;
          void fetchRelativeBytes(nSplat.relativePath)
            .then((raw) =>
              decodeSplatOffThread(raw, nSplat.format, { maxSplats: 262_144, minAlpha: 10 }),
            )
            .then((decoded) => {
              if (mySeq === loadSeq) cache.set(nKey, decoded);
            })
            .catch(() => {});
        });
      }

      let lastTs = performance.now();
      let fpsFrames = 0;
      let fpsStart = lastTs;
      let stepAccum = 0;

      const loop = (ts: number) => {
        if (mySeq !== loadSeq || renderer !== activeRenderer) return;
        rafId = window.requestAnimationFrame(loop);
        const dt = Math.min(0.08, Math.max(0.001, (ts - lastTs) / 1000));
        lastTs = ts;

        const forward =
          (keysHeld.has('KeyW') || touchHeld.forward ? 1 : 0) -
          (keysHeld.has('KeyS') || touchHeld.backward ? 1 : 0);
        const strafe =
          (keysHeld.has('KeyD') || touchHeld.right ? 1 : 0) -
          (keysHeld.has('KeyA') || touchHeld.left ? 1 : 0);
        const keyYaw =
          ((keysHeld.has('ArrowLeft') ? 1 : 0) - (keysHeld.has('ArrowRight') ? 1 : 0)) * 1.8 * dt;
        const keyPitch =
          ((keysHeld.has('ArrowUp') ? 1 : 0) - (keysHeld.has('ArrowDown') ? 1 : 0)) * 1.4 * dt;

        const mYaw = pendingLook.yaw;
        const mPitch = pendingLook.pitch;
        pendingLook.yaw = 0;
        pendingLook.pitch = 0;

        activeRenderer.stepCamera({
          forward,
          strafe,
          yawDeltaRad: keyYaw + mYaw,
          pitchDeltaRad: keyPitch + mPitch,
          dtSec: dt,
        });

        if (forward !== 0 || strafe !== 0) {
          stepAccum += dt;
          if (stepAccum > 0.45) {
            stepAccum = 0;
            foley.playFootstep();
          }
        }

        activeRenderer.render();
        fpsFrames++;
        if (ts - fpsStart >= 500) {
          const fps = Math.round((fpsFrames * 1000) / (ts - fpsStart));
          fpsFrames = 0;
          fpsStart = ts;
          const tel = activeRenderer.getTelemetry(fps);
          statusEl.textContent = `LIVE 3DGS · ${tel.rendererKind === 'webgl2' ? 'WebGL2' : '2D'} · ${tel.fps} FPS · ${(tel.gaussianCount / 1000).toFixed(1)}k splats`;
        }
      };

      activeRenderer.render();
      const initTel = activeRenderer.getTelemetry(60);
      statusEl.textContent = `LIVE 3DGS · ${initTel.rendererKind === 'webgl2' ? 'WebGL2' : '2D'} · ${initTel.fps} FPS · ${(initTel.gaussianCount / 1000).toFixed(1)}k splats`;
      rafId = window.requestAnimationFrame(loop);
    } catch {
      if (mySeq !== loadSeq) return;
      showAnchorFallback(room, fromRoomId);
    }
  }

  await enterRoom(project.startingRoomId);
}

void bootPlayer();
