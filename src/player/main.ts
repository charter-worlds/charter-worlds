// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/player/main.ts
// Zero-React, zero-runtime-Zod standalone walkable Web Player for Charter Worlds.
// Serves static exports (GitHub Pages subpaths, itch.io .zip) and `charter-worlds play`.

import type { RoomInteractable, RoomNode, WalkWorldProject } from '../shared/schema.js';
import { resolveRoomAnchor } from '../shared/anchor-resolver.js';
import {
  DESKTOP_MAX_CANVAS_PIXELS,
  MOBILE_MAX_CANVAS_PIXELS,
  SPLAT_QUALITY_PRESETS,
  computeSplatCanvasBackingSize,
  getConnectedExits,
  inferRoomAcousticProfile,
  parseSafeRoomHash,
  resolveQualityPreset,
  toRelativeAssetUrl,
  validatePlayerProject,
} from '../shared/player-state.js';
import {
  DEFAULT_FRONT_HEMISPHERE_YAW_DEG,
  resolveDirectionalSplatPose,
} from '../shared/splat-math.js';
import { decodeWalkGrid, type DecodedWalkGrid } from '../shared/walk-grid-runtime.js';
import {
  countDiscoverableInteractables,
  isDiscoverableInteractable,
  isExitLocked,
  isInteractableLocked,
} from '../shared/town-audit.js';
import { LocalFoleySynth } from '../client/foley-synth.js';
import {
  PortalOverlayController,
  type HotspotOverlayItem,
  type OccupantOverlayItem,
  type PortalOverlayItem,
} from '../client/portal-overlay.js';
import {
  SplatLruCache,
  decodeSplatOffThread,
  scheduleNeighborPrefetch,
} from '../client/splat-worker-cache.js';
import { BakedSplatRenderer, buildRoomStandeeEntries } from '../client/splat-renderer.js';
import type { LazyPlayerRpgController } from './rpg-engine.js';
import { buildTownMapModel, renderTownMapSvg } from './town-map.js';

async function fetchRelativeBytes(relPath: string): Promise<Uint8Array> {
  // Ignore Content-Type header (itch.io & GitHub Pages often serve .spz/.ply as application/octet-stream)
  const res = await fetch(toRelativeAssetUrl(relPath));
  if (!res.ok) {
    throw new Error(`Failed to fetch ${relPath} (HTTP ${res.status})`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

function syncRoomHashSafe(roomId: string | null): void {
  try {
    const nextUrl = roomId
      ? `#room=${encodeURIComponent(roomId)}`
      : `${window.location.pathname}${window.location.search}`;
    window.history.replaceState(null, '', nextUrl);
  } catch {
    // Sandboxed iframes (e.g., about:srcdoc) may disallow replaceState; degrade silently
  }
}

async function bootPlayer(): Promise<void> {
  const titleEl = document.getElementById('world-title') as HTMLElement;
  const roomBadgeEl = document.getElementById('room-badge') as HTMLElement;
  const clueBadgeEl = document.getElementById('clue-badge') as HTMLElement;
  const statusEl = document.getElementById('stage-status') as HTMLElement;
  const canvasEl = document.getElementById('splat-canvas') as HTMLCanvasElement;
  const anchorFallbackEl = document.getElementById('anchor-fallback') as HTMLElement;
  const anchorImgEl = document.getElementById('anchor-img') as HTMLImageElement;
  const anchorRoomNameEl = document.getElementById('anchor-room-name') as HTMLElement;
  const anchorRoomDescEl = document.getElementById('anchor-room-desc') as HTMLElement;
  const portalHostEl = document.getElementById('portal-host') as HTMLElement;
  const reticleEl = document.getElementById('reticle') as HTMLElement;
  const reticleHintEl = document.getElementById('reticle-hint') as HTMLElement;
  const loreCardEl = document.getElementById('lore-card') as HTMLElement;
  const loreTitleEl = document.getElementById('lore-title') as HTMLElement;
  const loreBodyEl = document.getElementById('lore-body') as HTMLElement;
  const loreFlagNoteEl = document.getElementById('lore-flag-note') as HTMLElement;
  const loreCloseBtn = document.getElementById('lore-close-btn') as HTMLButtonElement;
  const mapDrawerEl = document.getElementById('map-drawer') as HTMLElement;
  const mapSvgHostEl = document.getElementById('map-svg-host') as HTMLElement;
  const mapToggleBtn = document.getElementById('map-toggle-btn') as HTMLButtonElement;
  const mapCloseBtn = document.getElementById('map-close-btn') as HTMLButtonElement;
  const bootOverlayEl = document.getElementById('boot-overlay') as HTMLElement;
  const bootTitleEl = document.getElementById('boot-title') as HTMLElement;
  const bootSubtitleEl = document.getElementById('boot-subtitle') as HTMLElement;
  const bootEnterBtn = document.getElementById('boot-enter-btn') as HTMLButtonElement;
  const inspectBarEl = document.getElementById('inspect-bar') as HTMLElement;
  const exitBarEl = document.getElementById('exit-bar') as HTMLElement;
  const narrationBarEl = document.getElementById('narration-bar') as HTMLElement;
  const qualitySelectEl = document.getElementById('quality-select') as HTMLSelectElement;
  const fpsLookBtn = document.getElementById('fps-look-btn') as HTMLButtonElement;
  const audioToggleBtn = document.getElementById('audio-toggle-btn') as HTMLButtonElement;
  const resetPoseBtn = document.getElementById('reset-pose-btn') as HTMLButtonElement;
  const resetWorldBtn = document.getElementById('reset-world-btn') as HTMLButtonElement;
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

  // Reveal touch walk pad on coarse-pointer or touch-capable mobile/tablet devices
  const isCoarseOrTouch =
    (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) ||
    navigator.maxTouchPoints > 0 ||
    'ontouchstart' in window;
  if (isCoarseOrTouch) {
    touchPadEl.hidden = false;
  }

  // HiDPI WebGL2 canvas backing store synced to #viewport-frame contentRect (CSS px kept separate for pin projection)
  const maxCanvasPixels = isCoarseOrTouch ? MOBILE_MAX_CANVAS_PIXELS : DESKTOP_MAX_CANVAS_PIXELS;
  let viewportCss = { width: 1280, height: 720 };
  const syncCanvasBackingSize = (cssW?: number, cssH?: number): void => {
    const w = cssW ?? viewportFrameEl.clientWidth;
    const h = cssH ?? viewportFrameEl.clientHeight;
    const sized = computeSplatCanvasBackingSize(w, h, window.devicePixelRatio || 1, maxCanvasPixels);
    if (!sized) return;
    viewportCss = { width: sized.cssWidth, height: sized.cssHeight };
    if (canvasEl.width !== sized.width || canvasEl.height !== sized.height) {
      canvasEl.width = sized.width;
      canvasEl.height = sized.height;
    }
  };
  syncCanvasBackingSize();
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) syncCanvasBackingSize(rect.width, rect.height);
    });
    ro.observe(viewportFrameEl);
  }
  window.addEventListener('resize', () => syncCanvasBackingSize());

  // Opt-in Pointer-Lock FPS look (hidden gracefully if unsupported)
  const pointerLockSupported = typeof canvasEl.requestPointerLock === 'function';
  let isPointerLocked = false;
  if (pointerLockSupported) {
    fpsLookBtn.hidden = false;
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

  // Strictly in-memory exploration state (zero localStorage/sessionStorage for sandboxed itch.io safety)
  // When project.rpg is enabled, unified flag state delegates directly to engine.store.state.globals via lazy rpg-engine.js.
  const localFlags = new Set<string>();
  const inspectedInteractableIds = new Set<string>();
  const visitedRoomIds = new Set<string>();
  const totalDiscoverables = countDiscoverableInteractables(project);

  const cache = new SplatLruCache();
  let activeMaxSplats = SPLAT_QUALITY_PRESETS.standard.maxSplats;
  let renderer: BakedSplatRenderer | null = null;
  let rafId = 0;
  let cancelPrefetch: (() => void) | null = null;
  let loadSeq = 0;
  const validRoomIds = project.rooms.map((r) => r.id);
  const deepLinkedRoom = parseSafeRoomHash(window.location.hash, validRoomIds);
  let currentRoomId = deepLinkedRoom ?? project.startingRoomId;
  let activeConnectedExits = getConnectedExits(project, currentRoomId);
  let activeRoomObj: RoomNode =
    project.rooms.find((r) => r.id === currentRoomId) ?? project.rooms[0]!;
  let activeRoomIs3D = false;

  let rpg: LazyPlayerRpgController | null = null;
  const getActiveFlags = (): ReadonlySet<string> => (rpg ? rpg.getActiveFlags() : localFlags);

  if (project.rpg && project.rpg.enabled !== false) {
    try {
      const rpgMod = await import('./rpg-engine.js');
      rpg = await rpgMod.createLazyPlayerRpgController({
        project,
        startRoomId: currentRoomId,
        mountParent: viewportFrameEl,
        fallbackFocusEl: canvasEl,
        callbacks: {
          onStateChanged: (narration) => {
            if (narration) narrationBarEl.textContent = narration;
            refreshInteractiveState();
          },
          onPlayChime: () => foley.playInspectChime(),
        },
      });
    } catch {
      rpg = null;
    }
  }

  const keysHeld = new Set<string>();
  const touchHeld = { forward: false, backward: false, left: false, right: false };
  const dragState = { active: false, pointerId: -1, lastX: 0, lastY: 0 };
  const pendingLook = { yaw: 0, pitch: 0 };

  function updateClueBadge(): void {
    if (totalDiscoverables <= 0) {
      clueBadgeEl.hidden = true;
      return;
    }
    clueBadgeEl.hidden = false;
    clueBadgeEl.textContent = `Clues ${inspectedInteractableIds.size}/${totalDiscoverables}`;
  }

  function closeLoreCard(): void {
    loreCardEl.hidden = true;
  }

  function openMapDrawer(): void {
    renderTownMapSvg(
      mapSvgHostEl,
      buildTownMapModel(project, visitedRoomIds, currentRoomId, getActiveFlags()),
    );
    mapDrawerEl.hidden = false;
    mapToggleBtn.setAttribute('aria-expanded', 'true');
    mapCloseBtn.focus();
  }

  function closeMapDrawer(): void {
    if (mapDrawerEl.hidden) return;
    mapDrawerEl.hidden = true;
    mapToggleBtn.setAttribute('aria-expanded', 'false');
    mapToggleBtn.focus();
  }

  function togglePointerLock(): void {
    if (!pointerLockSupported || !activeRoomIs3D || !bootOverlayEl.hidden) return;
    if (document.pointerLockElement === canvasEl) {
      try {
        document.exitPointerLock?.();
      } catch {
        // ignore
      }
      return;
    }
    try {
      const maybePromise = canvasEl.requestPointerLock() as unknown;
      if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === 'function') {
        void (maybePromise as Promise<unknown>).catch(() => {
          narrationBarEl.textContent =
            'Pointer lock is unavailable in this iframe — use drag-to-look.';
        });
      }
    } catch {
      narrationBarEl.textContent = 'Pointer lock is unavailable in this iframe — use drag-to-look.';
    }
  }

  document.addEventListener('pointerlockchange', () => {
    isPointerLocked = document.pointerLockElement === canvasEl;
    fpsLookBtn.setAttribute('aria-pressed', String(isPointerLocked));
    fpsLookBtn.textContent = isPointerLocked ? 'FPS Look: On (L)' : 'FPS Look (L)';
    reticleEl.hidden = !isPointerLocked;
    if (!isPointerLocked) {
      reticleEl.classList.remove('aimed');
      reticleHintEl.hidden = true;
    }
  });

  fpsLookBtn.addEventListener('click', togglePointerLock);
  mapToggleBtn.addEventListener('click', () => {
    if (mapDrawerEl.hidden) openMapDrawer();
    else closeMapDrawer();
  });
  mapCloseBtn.addEventListener('click', closeMapDrawer);
  mapDrawerEl.addEventListener('click', (ev) => {
    if (ev.target === mapDrawerEl) closeMapDrawer();
  });
  loreCloseBtn.addEventListener('click', closeLoreCard);

  function buildPortalItems(room: RoomNode): PortalOverlayItem[] {
    const splat = room.neural.bakedSplat;
    if (!splat?.portalAnchors) return [];
    const items: PortalOverlayItem[] = [];
    for (const { exit, targetId, targetName } of activeConnectedExits) {
      const anchor = splat.portalAnchors[exit.id];
      if (!anchor) continue;
      items.push({
        exitId: exit.id,
        targetRoomId: targetId,
        label: anchor.label?.trim() || exit.transitionLabel,
        targetName,
        position: [anchor.position[0], anchor.position[1], anchor.position[2]],
        triggerRadiusMeters: anchor.triggerRadiusMeters,
        walkThroughEnabled: anchor.walkThroughEnabled,
        transitionNarration: exit.transitionNarration,
        locked: isExitLocked(exit, getActiveFlags()),
        lockedMessage: exit.lockedMessage,
      });
    }
    return items;
  }

  function buildHotspotItems(room: RoomNode): HotspotOverlayItem[] {
    const splat = room.neural.bakedSplat;
    if (!splat?.hotspotAnchors) return [];
    const items: HotspotOverlayItem[] = [];
    for (const ia of room.interactables) {
      // Never leak future gated clues before their required flag is obtained
      if (isInteractableLocked(ia, getActiveFlags())) continue;
      const pin = splat.hotspotAnchors[ia.id];
      if (!pin) continue;
      items.push({
        interactableId: ia.id,
        label: ia.actionLabel?.trim() || ia.name,
        iconKind: ia.iconKind,
        position: [pin.position[0], pin.position[1], pin.position[2]],
        inspected: inspectedInteractableIds.has(`${room.id}:${ia.id}`),
      });
    }
    return items;
  }

  function buildOccupantItems(room: RoomNode): OccupantOverlayItem[] {
    const splat = room.neural.bakedSplat;
    if (!splat?.occupantAnchors) return [];
    const items: OccupantOverlayItem[] = [];
    for (const occ of room.occupants) {
      const anchor = splat.occupantAnchors[occ.id];
      if (!anchor) continue;
      const headHeight = (anchor.standeeVisual?.worldHeightMeters ?? 1.72) + 0.14;
      items.push({
        occupantId: occ.id,
        label: anchor.label?.trim() || occ.name,
        role: occ.role,
        position: [anchor.position[0], anchor.position[1] + headHeight, anchor.position[2]],
        interactRadiusMeters: anchor.interactRadiusMeters ?? 1.8,
        dialogueId: anchor.dialogueId ?? occ.dialogueId,
      });
    }
    return items;
  }

  function talkToOccupant(room: RoomNode, occupantId: string): void {
    const occ = room.occupants.find((o) => o.id === occupantId);
    if (!occ) return;
    if (rpg && rpg.openOccupantDialogue(room.id, occupantId)) {
      keysHeld.clear();
      closeLoreCard();
      return;
    }
    loreTitleEl.textContent = occ.name;
    loreBodyEl.textContent =
      occ.greetingDialogue?.trim() || `${occ.name} watches you quietly from nearby.`;
    loreFlagNoteEl.textContent = '';
    loreFlagNoteEl.hidden = true;
    loreCardEl.hidden = false;
    foley.playInspectChime();
    narrationBarEl.textContent = `${occ.name}: ${loreBodyEl.textContent}`;
  }

  function announceLockedDoor(label: string, lockedMessage?: string): void {
    foley.playLockedLatch();
    narrationBarEl.textContent = lockedMessage?.trim() || `${label} is locked.`;
  }

  function inspectInteractable(room: RoomNode, ia: RoomInteractable): void {
    const flags = getActiveFlags();
    if (isInteractableLocked(ia, flags)) return;
    const key = `${room.id}:${ia.id}`;

    let bodyText = ia.inspectText?.trim() || ia.visualPrompt;
    let flagUnlockedMsg = '';

    if (rpg) {
      const res = rpg.inspectHotspot(room.id, ia);
      if (res.blocked) {
        announceLockedDoor(ia.name, res.blockedReason);
        return;
      }
      if (isDiscoverableInteractable(ia)) inspectedInteractableIds.add(key);
      if (res.openDialogueId) {
        keysHeld.clear();
        closeLoreCard();
        foley.playInspectChime();
        refreshInteractiveState();
        return;
      }
      bodyText = res.body;
      if (res.flagsChanged.length > 0) {
        flagUnlockedMsg = `Discovery recorded (${res.flagsChanged.join(', ')}) — check doorways for newly unlocked paths.`;
      } else if (res.itemsGranted.length > 0) {
        flagUnlockedMsg = `Received: ${res.itemsGranted.join(', ')}.`;
      }
    } else {
      if (isDiscoverableInteractable(ia)) {
        inspectedInteractableIds.add(key);
      }
      const setFlag = ia.setsFlag?.trim();
      if (setFlag && !localFlags.has(setFlag)) {
        localFlags.add(setFlag);
        flagUnlockedMsg = `Discovery recorded (${setFlag}) — check doorways for newly unlocked paths.`;
      } else if (setFlag) {
        flagUnlockedMsg = `Discovery already recorded (${setFlag}).`;
      }
    }

    // Strict textContent-only XSS-safe Lore Card (never calls exitPointerLock!)
    loreTitleEl.textContent = ia.name;
    loreBodyEl.textContent = bodyText;
    if (flagUnlockedMsg) {
      loreFlagNoteEl.textContent = flagUnlockedMsg;
      loreFlagNoteEl.hidden = false;
    } else {
      loreFlagNoteEl.textContent = '';
      loreFlagNoteEl.hidden = true;
    }
    loreCardEl.hidden = false;

    foley.playInspectChime();
    narrationBarEl.textContent = `${ia.name}: ${bodyText}`;
    refreshInteractiveState();
  }

  function renderInspectBar(room: RoomNode): void {
    inspectBarEl.textContent = '';
    const flags = getActiveFlags();
    const pinnedIds = new Set(Object.keys(room.neural.bakedSplat?.hotspotAnchors ?? {}));
    const chipItems = room.interactables.filter((ia) => {
      if (isInteractableLocked(ia, flags)) return false;
      if (!isDiscoverableInteractable(ia)) return false;
      // In 2D rooms show every discoverable clue; in 3D rooms show unpinned discoverable clues
      return !activeRoomIs3D || !pinnedIds.has(ia.id);
    });

    if (chipItems.length === 0) {
      inspectBarEl.hidden = true;
      return;
    }
    inspectBarEl.hidden = false;
    for (const ia of chipItems) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const done = inspectedInteractableIds.has(`${room.id}:${ia.id}`);
      btn.className = done ? 'player-btn sm inspected' : 'player-btn sm';
      btn.textContent = `${done ? '✓ ' : ''}Inspect ${ia.actionLabel?.trim() || ia.name}`;
      btn.addEventListener('click', () => inspectInteractable(room, ia));
      inspectBarEl.appendChild(btn);
    }
  }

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
      const locked = isExitLocked(exit, getActiveFlags());
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = locked ? 'player-btn locked' : 'player-btn';
      const kbd = document.createElement('span');
      kbd.className = 'player-exit-kbd';
      kbd.textContent = String(idx + 1);
      btn.appendChild(kbd);
      const suffix = locked ? ' (Locked)' : ` → ${targetName}`;
      btn.appendChild(document.createTextNode(`${exit.transitionLabel}${suffix}`));
      btn.addEventListener('click', () => {
        if (isExitLocked(exit, getActiveFlags())) {
          announceLockedDoor(exit.transitionLabel, exit.lockedMessage);
          return;
        }
        foley.playThresholdLatch();
        void enterRoom(targetId, room.id, exit.transitionNarration);
      });
      exitBarEl.appendChild(btn);
    });
  }

  function refreshInteractiveState(): void {
    updateClueBadge();
    renderExitBar(activeRoomObj);
    renderInspectBar(activeRoomObj);
    if (activeRoomIs3D) {
      portalController.setPortals(buildPortalItems(activeRoomObj));
      portalController.setHotspots(buildHotspotItems(activeRoomObj));
      portalController.setOccupants(buildOccupantItems(activeRoomObj));
    }
    if (!mapDrawerEl.hidden) {
      renderTownMapSvg(
        mapSvgHostEl,
        buildTownMapModel(project, visitedRoomIds, currentRoomId, getActiveFlags()),
      );
    }
  }

  const portalController = new PortalOverlayController(portalHostEl, {
    onActivatePortal: (portal) => {
      void enterRoom(portal.targetRoomId, currentRoomId, portal.transitionNarration);
    },
    onLockedPortalAttempt: (portal) => {
      announceLockedDoor(portal.label, portal.lockedMessage);
    },
    onActivateHotspot: (hotspot) => {
      const ia = activeRoomObj.interactables.find((i) => i.id === hotspot.interactableId);
      if (ia) inspectInteractable(activeRoomObj, ia);
    },
    onActivateOccupant: (occupant) => {
      talkToOccupant(activeRoomObj, occupant.occupantId);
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

  resetWorldBtn.addEventListener('click', () => {
    localFlags.clear();
    inspectedInteractableIds.clear();
    visitedRoomIds.clear();
    rpg?.resetWorld();
    closeLoreCard();
    closeMapDrawer();
    syncRoomHashSafe(null);
    foley.playThresholdLatch();
    void enterRoom(project.startingRoomId, undefined, `Returned to ${project.name} start.`);
  });

  qualitySelectEl.addEventListener('change', () => {
    const preset = resolveQualityPreset(qualitySelectEl.value);
    activeMaxSplats = preset.maxSplats;
    cache.clear();
    narrationBarEl.textContent = `Switched 3D splat quality to ${preset.label}.`;
    void enterRoom(currentRoomId);
  });

  // Unified PointerEvent drag-to-look (mouse + touch) + Pointer-Lock mousemove delta
  canvasEl.addEventListener('pointerdown', (ev) => {
    if (!bootOverlayEl.hidden || isPointerLocked) return;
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
    if (isPointerLocked) {
      if (Math.abs(ev.movementX) < 300 && Math.abs(ev.movementY) < 300) {
        pendingLook.yaw -= ev.movementX * 0.0028;
        pendingLook.pitch -= ev.movementY * 0.0024;
      }
      return;
    }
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
      try {
        btn.setPointerCapture(ev.pointerId);
      } catch {
        // ignore if pointer capture is unavailable
      }
    });
    const release = () => {
      touchHeld[dir] = false;
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);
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

    if (rpg && rpg.handleKeyDown(ev)) {
      keysHeld.clear();
      return;
    }

    const target = ev.target instanceof Element ? ev.target : null;
    const typing = Boolean(target?.closest('input, textarea, select'));

    if (ev.key === 'Escape') {
      // When pointer-locked, let the browser release pointer lock natively without colliding
      if (!isPointerLocked) {
        if (!mapDrawerEl.hidden) {
          ev.preventDefault();
          closeMapDrawer();
        } else if (!loreCardEl.hidden) {
          ev.preventDefault();
          closeLoreCard();
        }
      }
      return;
    }

    // Non-blocking Lore Card dismissal via E / Space / Enter with repeat guard (Chromium Esc cooldown lock)
    if (!loreCardEl.hidden && (ev.code === 'KeyE' || ev.code === 'Space' || ev.code === 'Enter')) {
      if (ev.repeat) return;
      ev.preventDefault();
      closeLoreCard();
      return;
    }

    if (typing) return;

    if (ev.code === 'KeyM') {
      if (ev.repeat) return;
      ev.preventDefault();
      if (mapDrawerEl.hidden) openMapDrawer();
      else closeMapDrawer();
      return;
    }

    if (!mapDrawerEl.hidden) return;

    if (ev.code === 'KeyL' && pointerLockSupported) {
      if (ev.repeat) return;
      ev.preventDefault();
      togglePointerLock();
      return;
    }

    if (ev.code === 'KeyE') {
      if (ev.repeat) return;
      ev.preventDefault();
      if (!portalController.activateReticleTarget()) {
        // Fallback: inspect first unlocked discoverable interactable if none aimed in cone
        const firstCue = activeRoomObj.interactables.find(
          (ia) => !isInteractableLocked(ia, getActiveFlags()) && isDiscoverableInteractable(ia),
        );
        if (firstCue) inspectInteractable(activeRoomObj, firstCue);
      }
      return;
    }

    if (ev.code === 'KeyR') {
      ev.preventDefault();
      renderer?.resetCameraToSpawn();
      return;
    }

    if (ev.key >= '1' && ev.key <= '9') {
      const idx = Number(ev.key) - 1;
      const hit = activeConnectedExits[idx];
      if (hit) {
        ev.preventDefault();
        if (isExitLocked(hit.exit, getActiveFlags())) {
          announceLockedDoor(hit.exit.transitionLabel, hit.exit.lockedMessage);
          return;
        }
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

  function showAnchorFallback(room: RoomNode, fromRoomId?: string): void {
    activeRoomIs3D = false;
    canvasEl.hidden = true;
    anchorFallbackEl.hidden = false;
    portalController.setPortals([]);
    portalController.setHotspots([]);
    portalController.setOccupants([]);
    if (document.pointerLockElement === canvasEl) {
      try {
        document.exitPointerLock?.();
      } catch {
        // ignore
      }
    }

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
    renderInspectBar(room);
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
    const decodeMaxSplats = activeMaxSplats;
    const room = project.rooms.find((r) => r.id === roomId) ?? project.rooms[0]!;
    if (rpg && fromRoomId !== undefined) {
      const moveRes = rpg.moveToRoom(room.id);
      if (!moveRes.allowed) {
        announceLockedDoor(room.name, moveRes.reason);
        return;
      }
    }
    currentRoomId = room.id;
    activeRoomObj = room;
    visitedRoomIds.add(room.id);
    closeLoreCard();

    roomBadgeEl.textContent = `${room.name} (${room.scaleKind})`;
    narrationBarEl.textContent = narration?.trim() || room.povOpeningClause;
    foley.setAcousticProfile(inferRoomAcousticProfile(room));
    syncRoomHashSafe(room.id);
    updateClueBadge();
    renderExitBar(room);
    teardownRenderer();

    const splat = room.neural.bakedSplat;
    if (!splat) {
      showAnchorFallback(room, fromRoomId);
      return;
    }

    activeRoomIs3D = true;
    renderInspectBar(room);
    canvasEl.hidden = false;
    anchorFallbackEl.hidden = true;
    syncCanvasBackingSize();
    canvasEl.setAttribute('aria-label', `Interactive 3D Gaussian Splat view of ${room.name}`);
    statusEl.textContent = `Loading ${room.name}…`;

    const cacheKey = `${project.id}:${room.id}:${splat.sha256}:${decodeMaxSplats}`;
    try {
      let cloud = cache.get(cacheKey);
      if (!cloud) {
        const bytes = await fetchRelativeBytes(splat.relativePath);
        if (mySeq !== loadSeq || decodeMaxSplats !== activeMaxSplats) return;
        cloud = await decodeSplatOffThread(bytes, splat.format, {
          maxSplats: decodeMaxSplats,
          minAlpha: 10,
        });
        if (mySeq !== loadSeq || decodeMaxSplats !== activeMaxSplats) return;
        cache.set(cacheKey, cloud);
      }

      const activeRenderer = new BakedSplatRenderer(canvasEl, { preserveDrawingBuffer: false });
      renderer = activeRenderer;

      const resolvedPose = resolveDirectionalSplatPose(splat, fromRoomId);
      let decodedWalkGrid: DecodedWalkGrid | null = null;
      if (splat.walkGrid) {
        try {
          decodedWalkGrid = decodeWalkGrid(splat.walkGrid);
        } catch {
          decodedWalkGrid = null;
        }
      }
      const env = splat.captureEnvelope;
      const yawLock =
        env?.mode === 'front-hemisphere' && env.lockYawToEnvelope !== false
          ? {
              centerYawDeg: env.camera0Pose.yawDeg,
              maxDeviationDeg: env.maxYawDeviationDeg ?? DEFAULT_FRONT_HEMISPHERE_YAW_DEG,
            }
          : null;
      activeRenderer.setCloud(cloud, resolvedPose.pose, splat.transform, {
        walkGrid: decodedWalkGrid,
        atmosphere: splat.atmosphere,
        cropBox: splat.cropBox,
        yawLock,
      });
      activeRenderer.setStandees(buildRoomStandeeEntries(room, toRelativeAssetUrl));

      portalController.resetOnRoomEntry(
        resolvedPose.pose.position,
        buildPortalItems(room),
        buildHotspotItems(room),
        buildOccupantItems(room),
      );
      activeRenderer.setOnAfterRender(() => {
        portalController.updateFrame({
          viewMatrix: activeRenderer.getViewMatrix(),
          cameraPos: activeRenderer.getCameraPosition(),
          aspect: activeRenderer.getAspect(),
          fovYDeg: activeRenderer.getFovYDeg(),
          viewportCss,
          walkGrid: decodedWalkGrid,
        });
        if (isPointerLocked) {
          const aim = portalController.getReticleTarget();
          reticleEl.classList.toggle('aimed', Boolean(aim));
          if (aim) {
            reticleHintEl.textContent =
              aim.kind === 'occupant'
                ? `[E] Talk to ${aim.item.label}`
                : aim.kind === 'hotspot'
                  ? `[E] Inspect ${aim.item.label}`
                  : aim.item.locked
                    ? `[E] ${aim.item.label} (Locked)`
                    : `[E] ${aim.item.label}`;
            reticleHintEl.hidden = false;
          } else {
            reticleHintEl.hidden = true;
          }
        }
      });

      // Background 1-neighbor prefetch on idle (strictly CPU cache, 1-active-room GPU, quality-guarded)
      const neighbor = activeConnectedExits
        .filter((c) => !isExitLocked(c.exit, getActiveFlags()))
        .map((c) => project.rooms.find((r) => r.id === c.targetId))
        .find(
          (nr) =>
            nr?.neural.bakedSplat &&
            !cache.has(`${project.id}:${nr.id}:${nr.neural.bakedSplat.sha256}:${decodeMaxSplats}`),
        );
      if (neighbor?.neural.bakedSplat) {
        const nSplat = neighbor.neural.bakedSplat;
        const nKey = `${project.id}:${neighbor.id}:${nSplat.sha256}:${decodeMaxSplats}`;
        cancelPrefetch = scheduleNeighborPrefetch(() => {
          if (mySeq !== loadSeq || decodeMaxSplats !== activeMaxSplats || cache.has(nKey)) return;
          void fetchRelativeBytes(nSplat.relativePath)
            .then((raw) =>
              decodeSplatOffThread(raw, nSplat.format, {
                maxSplats: decodeMaxSplats,
                minAlpha: 10,
              }),
            )
            .then((decoded) => {
              if (mySeq === loadSeq && decodeMaxSplats === activeMaxSplats) {
                cache.set(nKey, decoded);
              }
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

  await enterRoom(currentRoomId);
}

void bootPlayer();
