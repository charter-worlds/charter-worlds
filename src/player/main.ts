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
import type { LocalFoleySynth } from '../client/foley-synth.js';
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
import {
  BakedSplatRenderer,
  buildRoomStandeeEntries,
  isTerminalHiddenProp,
} from '../client/splat-renderer.js';
import type { CharterRpgSnapshotPose } from '../shared/snapshot-codec.js';
import type { LazyPlayerRpgController } from './rpg-engine.js';
type TownMapModule = typeof import('./town-map.js');

interface EnterRoomOptions {
  overridePose?: CharterRpgSnapshotPose;
  inspectedHotspots?: readonly string[];
  skipRpgEnterZone?: boolean;
  skipAutosave?: boolean;
  keepSession?: boolean;
}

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
  const byId = <T extends HTMLElement = HTMLElement>(id: string): T =>
    document.getElementById(id) as T;
  const titleEl = byId('world-title');
  const roomBadgeEl = byId('room-badge');
  const clueBadgeEl = byId('clue-badge');
  const statusEl = byId('stage-status');
  const canvasEl = byId<HTMLCanvasElement>('splat-canvas');
  const anchorFallbackEl = byId('anchor-fallback');
  const anchorImgEl = byId<HTMLImageElement>('anchor-img');
  const anchorRoomNameEl = byId('anchor-room-name');
  const anchorRoomDescEl = byId('anchor-room-desc');
  const portalHostEl = byId('portal-host');
  const reticleEl = byId('reticle');
  const reticleHintEl = byId('reticle-hint');
  const loreCardEl = byId('lore-card');
  const loreTitleEl = byId('lore-title');
  const loreBodyEl = byId('lore-body');
  const loreFlagNoteEl = byId('lore-flag-note');
  const loreCloseBtn = byId<HTMLButtonElement>('lore-close-btn');
  const mapDrawerEl = byId('map-drawer');
  const mapSvgHostEl = byId('map-svg-host');
  const mapToggleBtn = byId<HTMLButtonElement>('map-toggle-btn');
  const mapCloseBtn = byId<HTMLButtonElement>('map-close-btn');
  const bootOverlayEl = byId('boot-overlay');
  const bootTitleEl = byId('boot-title');
  const bootSubtitleEl = byId('boot-subtitle');
  const bootEnterBtn = byId<HTMLButtonElement>('boot-enter-btn');
  const inspectBarEl = byId('inspect-bar');
  const exitBarEl = byId('exit-bar');
  const narrationBarEl = byId('narration-bar');
  const qualitySelectEl = byId<HTMLSelectElement>('quality-select');
  const fpsLookBtn = byId<HTMLButtonElement>('fps-look-btn');
  const audioToggleBtn = byId<HTMLButtonElement>('audio-toggle-btn');
  const resetPoseBtn = byId<HTMLButtonElement>('reset-pose-btn');
  const resetWorldBtn = byId<HTMLButtonElement>('reset-world-btn');
  const fullscreenBtn = byId<HTMLButtonElement>('fullscreen-btn');
  const touchPadEl = byId('touch-pad');
  const viewportFrameEl = byId('viewport-frame');
  const headerEl = titleEl.closest('header');
  const footerEl = exitBarEl.parentElement;

  const setStatus = (text: string, state = ''): void => {
    statusEl.textContent = text;
    statusEl.dataset.state = state;
  };

  let project: WalkWorldProject;
  try {
    const res = await fetch('./project.charter.json');
    if (!res.ok) {
      throw new Error(`Could not load ./project.charter.json (HTTP ${res.status})`);
    }
    project = validatePlayerProject(await res.json());
  } catch (err) {
    setStatus(`Load error: ${err instanceof Error ? err.message : String(err)}`, 'error');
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
  bootEnterBtn.focus();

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

  let foley: LocalFoleySynth | null = null;
  let foleyLoad: Promise<LocalFoleySynth | null> | null = null;
  let audioMuted = true;
  let pendingDuck: boolean | number = false;
  let pendingRoom: RoomNode | null = null;
  const ensureFoley = (): Promise<LocalFoleySynth | null> => {
    foleyLoad ??= import('../client/foley-synth.js')
      .then(({ LocalFoleySynth: Synth }) => {
        const inst = new Synth();
        if (pendingRoom) inst.setRoom(pendingRoom);
        inst.setAmbientDuck(pendingDuck);
        inst.setMuted(audioMuted);
        foley = inst;
        return inst;
      })
      .catch(() => null);
    return foleyLoad;
  };
  void ensureFoley();
  const audioBusHost = {
    getAudioBus: () => foley?.getAudioBus() ?? null,
    setAmbientDuck: (d: boolean | number) => {
      pendingDuck = d;
      foley?.setAmbientDuck(d);
    },
    isMuted: () => audioMuted,
  };
  const setAudioMuted = (muted: boolean) => {
    audioMuted = muted;
    audioToggleBtn.setAttribute('aria-pressed', String(!muted));
    audioToggleBtn.textContent = muted ? 'Audio: Off' : 'Audio: On';
    if (foley) foley.setMuted(muted);
    else if (!muted) void ensureFoley();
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
  let townMapMod: TownMapModule | null = null;
  let mapOpenSeq = 0;
  let pendingBootEntry: {
    roomId: string;
    fromRoomId?: string;
    entryPose: CharterRpgSnapshotPose;
  } | null = null;
  const getActiveFlags = (): ReadonlySet<string> => (rpg ? rpg.getActiveFlags() : localFlags);

  const keysHeld = new Set<string>();
  const touchHeld = { forward: false, backward: false, left: false, right: false };
  const dragState = { active: false, pointerId: -1, lastX: 0, lastY: 0 };
  const pendingLook = { yaw: 0, pitch: 0 };

  const isModalOpen = (rpgOpen?: boolean): boolean =>
    !bootOverlayEl.hidden || !mapDrawerEl.hidden || (rpgOpen ?? Boolean(rpg?.isAnyDrawerOpen()));

  const syncModalInert = (rpgOpen?: boolean): void => {
    const locked = isModalOpen(rpgOpen);
    if (headerEl) headerEl.inert = locked;
    if (footerEl) footerEl.inert = locked;
  };

  const clearHeldInput = (): void => {
    keysHeld.clear();
    touchHeld.forward = touchHeld.backward = touchHeld.left = touchHeld.right = false;
    dragState.active = false;
    dragState.pointerId = -1;
    pendingLook.yaw = pendingLook.pitch = 0;
  };

  const notifyRoomEntered = (
    roomId: string,
    fromRoomId: string | undefined,
    entryPose: CharterRpgSnapshotPose,
    skip?: boolean,
  ): void => {
    const bootOpen = !bootOverlayEl.hidden;
    pendingBootEntry = bootOpen && !skip ? { roomId, fromRoomId, entryPose } : null;
    rpg?.onRoomEntered(roomId, {
      fromRoomId,
      entryPose,
      skipEngageOnEntry: Boolean(skip || bootOpen),
    });
  };

  const unlockPointer = (): void => {
    if (document.pointerLockElement === canvasEl) {
      try {
        document.exitPointerLock?.();
      } catch {
        // ignore
      }
    }
  };

  const showLoreCard = (title: string, body: string, note?: string): void => {
    loreTitleEl.textContent = title;
    loreBodyEl.textContent = body;
    loreFlagNoteEl.textContent = note ?? '';
    loreFlagNoteEl.hidden = !note;
    loreCardEl.hidden = false;
    foley?.playInspectChime();
    narrationBarEl.textContent = `${title}: ${body}`;
    refreshInteractiveState();
  };

  const captureCurrentPose = (): CharterRpgSnapshotPose | undefined => {
    const p = renderer?.getCurrentPose();
    return p
      ? { position: p.position, yawDeg: p.yawDeg, pitchDeg: renderer?.getPitchDeg() ?? 0 }
      : undefined;
  };

  let rpgLoadWarn = '';
  if (project.rpg && project.rpg.enabled !== false) {
    try {
      const rpgMod = await import('./rpg-engine.js');
      rpg = await rpgMod.createLazyPlayerRpgController({
        project,
        startRoomId: currentRoomId,
        mountParent: viewportFrameEl,
        topbarEl: mapToggleBtn.parentElement,
        fallbackFocusEl: canvasEl,
        audioBus: audioBusHost,
        callbacks: {
          onStateChanged: (narration) => {
            if (narration) narrationBarEl.textContent = narration;
            refreshInteractiveState();
          },
          onPlayChime: () => foley?.playInspectChime(),
          onLockedNotice: announceLockedDoor,
          onShowLore: showLoreCard,
          onModalChange: syncModalInert,
          onCloseOverlays: () => {
            clearHeldInput();
            closeLoreCard();
            closeMapDrawer(false);
          },
          onUnlockPointer: unlockPointer,
          onSnapToPose: (pose) => {
            renderer?.setCameraPose(pose.position, pose.yawDeg, pose.pitchDeg);
          },
          onNavigateRoom: (roomId, narration) => enterRoom(roomId, currentRoomId, narration),
          getCurrentPose: () =>
            captureCurrentPose() ?? { position: [0, 1.65, 0], yawDeg: 0, pitchDeg: 0 },
          getInspectedHotspots: () => Array.from(inspectedInteractableIds),
          onApplySnapshot: (req) => enterRoom(req.roomId, undefined, req.narration, req),
        },
      });
    } catch (err) {
      rpg = null;
      console.error('Failed to load RPG engine:', err);
      rpgLoadWarn = 'RPG features unavailable — running in walkthrough mode.';
    }
  }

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

  function syncTownMap(): void {
    if (!townMapMod) return;
    townMapMod.renderTownMapSvg(
      mapSvgHostEl,
      townMapMod.buildTownMapModel(project, visitedRoomIds, currentRoomId, getActiveFlags()),
    );
  }

  async function openMapDrawer(): Promise<void> {
    if (!bootOverlayEl.hidden || rpg?.isEncounterOpen()) return;
    const seq = ++mapOpenSeq;
    try {
      townMapMod ??= await import('./town-map.js');
    } catch {
      return;
    }
    if (seq !== mapOpenSeq || !bootOverlayEl.hidden || rpg?.isEncounterOpen()) return;
    rpg?.closeAllDrawers(false);
    clearHeldInput();
    unlockPointer();
    syncTownMap();
    mapDrawerEl.hidden = false;
    mapToggleBtn.setAttribute('aria-expanded', 'true');
    syncModalInert();
    mapCloseBtn.focus();
  }

  function closeMapDrawer(restoreFocus = true): void {
    mapOpenSeq++;
    if (mapDrawerEl.hidden) return;
    mapDrawerEl.hidden = true;
    mapToggleBtn.setAttribute('aria-expanded', 'false');
    syncModalInert();
    if (restoreFocus) mapToggleBtn.focus();
  }

  function togglePointerLock(): void {
    if (!pointerLockSupported || !activeRoomIs3D || isModalOpen()) return;
    if (document.pointerLockElement === canvasEl) {
      unlockPointer();
      return;
    }
    const failMsg = 'Pointer lock is unavailable in this iframe — use drag-to-look.';
    try {
      const p = canvasEl.requestPointerLock() as unknown as Promise<unknown> | undefined;
      p?.catch?.(() => {
        narrationBarEl.textContent = failMsg;
      });
    } catch {
      narrationBarEl.textContent = failMsg;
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
    if (mapDrawerEl.hidden) void openMapDrawer();
    else closeMapDrawer();
  });
  mapCloseBtn.addEventListener('click', () => closeMapDrawer());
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
    const propStates = rpg?.getPropStates();
    const items: HotspotOverlayItem[] = [];
    for (const ia of room.interactables) {
      // Never leak future gated clues before their required flag is obtained
      if (isInteractableLocked(ia, getActiveFlags())) continue;
      const pin = splat.hotspotAnchors[ia.id];
      if (!pin) continue;
      const propStateId = propStates?.[`${room.id}:${ia.id}`];
      if (isTerminalHiddenProp(pin, propStateId)) continue;
      const activeState = pin.propMachine?.states.find(
        (s) => s.id === (propStateId ?? pin.propMachine?.initialState),
      );
      const stateLabel = activeState?.label?.trim();
      const activeVis = activeState?.standeeVisual ?? pin.standeeVisual;
      const chipOffsetY = activeVis ? activeVis.worldHeightMeters + 0.12 : 0;
      items.push({
        interactableId: ia.id,
        label: stateLabel || ia.actionLabel?.trim() || ia.name,
        iconKind: ia.iconKind,
        position: [pin.position[0], pin.position[1] + chipOffsetY, pin.position[2]],
        inspected: inspectedInteractableIds.has(`${room.id}:${ia.id}`),
      });
    }
    return items;
  }

  function buildOccupantItems(room: RoomNode): OccupantOverlayItem[] {
    const splat = room.neural.bakedSplat;
    if (!splat?.occupantAnchors) return [];
    const activeFlags = getActiveFlags();
    const items: OccupantOverlayItem[] = [];
    for (const occ of room.occupants) {
      const anchor = splat.occupantAnchors[occ.id];
      if (!anchor) continue;
      const entityId = occ.engineEntityId ?? occ.id;
      const isDefeated =
        activeFlags.has(`defeated:${entityId}`) || activeFlags.has(`defeated:${occ.id}`);
      const isPacified =
        activeFlags.has(`pacified:${entityId}`) || activeFlags.has(`pacified:${occ.id}`);
      if (isDefeated && !isPacified) continue;
      const headHeight = (anchor.standeeVisual?.worldHeightMeters ?? 1.72) + 0.14;
      const dialogueId = anchor.dialogueId ?? occ.dialogueId;
      const directConfront = occ.role === 'hostile' && !isDefeated && !isPacified && !dialogueId;
      items.push({
        occupantId: occ.id,
        label: anchor.label?.trim() || occ.name,
        role: occ.role,
        position: [anchor.position[0], anchor.position[1] + headHeight, anchor.position[2]],
        interactRadiusMeters: anchor.interactRadiusMeters ?? 1.8,
        dialogueId,
        actionVerb: directConfront ? 'confront' : 'talk',
      });
    }
    return items;
  }

  function talkToOccupant(room: RoomNode, occupantId: string): void {
    if (isModalOpen()) return;
    const occ = room.occupants.find((o) => o.id === occupantId);
    if (!occ || rpg?.handleOccupantInteract(room.id, occupantId)) return;
    showLoreCard(
      occ.name,
      occ.greetingDialogue?.trim() || `${occ.name} watches you quietly from nearby.`,
    );
  }

  function announceLockedDoor(label: string, lockedMessage?: string): void {
    foley?.playLockedLatch();
    narrationBarEl.textContent = lockedMessage?.trim() || `${label} is locked.`;
  }

  function inspectInteractable(room: RoomNode, ia: RoomInteractable): void {
    if (isModalOpen() || isInteractableLocked(ia, getActiveFlags())) return;
    const key = `${room.id}:${ia.id}`;
    if (rpg) {
      if (rpg.handleHotspotInteract(room.id, ia) && isDiscoverableInteractable(ia)) {
        inspectedInteractableIds.add(key);
        refreshInteractiveState();
      }
      return;
    }
    if (isDiscoverableInteractable(ia)) inspectedInteractableIds.add(key);
    const setFlag = ia.setsFlag?.trim();
    let note: string | undefined;
    if (setFlag && !localFlags.has(setFlag)) {
      localFlags.add(setFlag);
      note = `Discovery recorded (${setFlag}) — check doorways for newly unlocked paths.`;
    } else if (setFlag) {
      note = `Discovery already recorded (${setFlag}).`;
    }
    showLoreCard(ia.name, ia.inspectText?.trim() || ia.visualPrompt, note);
  }

  function activateExit(
    targetId: string,
    exit: (typeof activeConnectedExits)[number]['exit'],
  ): void {
    if (isExitLocked(exit, getActiveFlags())) {
      announceLockedDoor(exit.transitionLabel, exit.lockedMessage);
      return;
    }
    foley?.playThresholdLatch();
    void enterRoom(targetId, currentRoomId, exit.transitionNarration);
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
        if (!isModalOpen()) activateExit(targetId, exit);
      });
      exitBarEl.appendChild(btn);
    });
  }

  function refreshInteractiveState(): void {
    updateClueBadge();
    renderExitBar(activeRoomObj);
    renderInspectBar(activeRoomObj);
    if (activeRoomIs3D) {
      renderer?.setStandees(
        buildRoomStandeeEntries(activeRoomObj, toRelativeAssetUrl, rpg?.getPropStates(), getActiveFlags()),
      );
      portalController.setPortals(buildPortalItems(activeRoomObj));
      portalController.setHotspots(buildHotspotItems(activeRoomObj));
      portalController.setOccupants(buildOccupantItems(activeRoomObj));
    }
    if (!mapDrawerEl.hidden) syncTownMap();
  }

  const portalController = new PortalOverlayController(portalHostEl, {
    onActivatePortal: (portal) => {
      if (isModalOpen()) return;
      void enterRoom(portal.targetRoomId, currentRoomId, portal.transitionNarration);
    },
    onLockedPortalAttempt: (portal) => {
      if (isModalOpen()) return;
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
      foley?.playThresholdLatch();
    },
  });

  // Boot plaque focuses cross-origin itch.io iframe for WASD and unlocks WebAudio cleanly
  bootEnterBtn.addEventListener('click', () => {
    bootOverlayEl.hidden = true;
    syncModalInert();
    setAudioMuted(false);
    if (foley) foley.playThresholdLatch();
    else void ensureFoley().then((f) => f?.playThresholdLatch());
    window.focus();
    const deferred = pendingBootEntry;
    pendingBootEntry = null;
    if (deferred && deferred.roomId === currentRoomId) {
      rpg?.onRoomEntered(deferred.roomId, {
        fromRoomId: deferred.fromRoomId,
        entryPose: deferred.entryPose,
      });
    }
  });

  resetPoseBtn.addEventListener('click', () => {
    if (isModalOpen()) return;
    renderer?.resetCameraToSpawn();
  });

  resetWorldBtn.addEventListener('click', () => {
    if (isModalOpen()) return;
    localFlags.clear();
    inspectedInteractableIds.clear();
    visitedRoomIds.clear();
    rpg?.resetWorld();
    closeLoreCard();
    closeMapDrawer();
    syncRoomHashSafe(null);
    foley?.playThresholdLatch();
    void enterRoom(project.startingRoomId, undefined, `Returned to ${project.name} start.`);
  });

  qualitySelectEl.addEventListener('change', () => {
    if (isModalOpen() || rpg?.isEncounterOpen()) return;
    const preset = resolveQualityPreset(qualitySelectEl.value);
    activeMaxSplats = preset.maxSplats;
    cache.clear();
    void enterRoom(currentRoomId, undefined, `Switched 3D splat quality to ${preset.label}.`, {
      overridePose: captureCurrentPose(),
      skipRpgEnterZone: true,
      skipAutosave: true,
      keepSession: true,
    });
  });

  // Unified PointerEvent drag-to-look (mouse + touch) + Pointer-Lock mousemove delta
  canvasEl.addEventListener('pointerdown', (ev) => {
    if (isModalOpen() || isPointerLocked) return;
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
  canvasEl.addEventListener('lostpointercapture', endDrag);
  canvasEl.addEventListener('webglcontextlost', (ev) => {
    ev.preventDefault();
    teardownRenderer();
    showAnchorFallback(activeRoomObj);
    setStatus(`${activeRoomObj.name} · WebGL lost (2D fallback)`, 'error');
    narrationBarEl.textContent = 'WebGL context lost — switched to 2D room view.';
  });
  canvasEl.addEventListener('webglcontextrestored', () => {
    if (activeRoomObj.neural.bakedSplat) {
      void enterRoom(currentRoomId, undefined, 'WebGL context restored.', {
        skipRpgEnterZone: true,
        skipAutosave: true,
        keepSession: true,
      });
    }
  });

  window.addEventListener('blur', clearHeldInput);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearHeldInput();
  });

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
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (!bootOverlayEl.hidden) {
      if (ev.key === 'Tab') {
        ev.preventDefault();
        if (!bootEnterBtn.hidden) bootEnterBtn.focus();
      } else if (ev.key === 'Enter' && !bootEnterBtn.hidden) {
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

    if (!mapDrawerEl.hidden) {
      if (ev.key === 'Tab') {
        townMapMod?.trapMapTab(mapDrawerEl, ev);
      } else if (!typing && ev.code === 'KeyM' && !ev.repeat) {
        ev.preventDefault();
        closeMapDrawer();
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
      void openMapDrawer();
      return;
    }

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
      const hit = activeConnectedExits[Number(ev.key) - 1];
      if (hit) {
        ev.preventDefault();
        activateExit(hit.targetId, hit.exit);
        return;
      }
    }

    if (/^(Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(ev.code)) {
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
    unlockPointer();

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
    setStatus(`${room.name} · 2D Room Still`);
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
    opts?: EnterRoomOptions,
  ): Promise<void> {
    const mySeq = ++loadSeq;
    const decodeMaxSplats = activeMaxSplats;
    const room = project.rooms.find((r) => r.id === roomId) ?? project.rooms[0]!;
    if (rpg && fromRoomId !== undefined && !opts?.skipRpgEnterZone) {
      const moveRes = rpg.moveToRoom(room.id, opts?.skipAutosave);
      if (!moveRes.allowed) {
        announceLockedDoor(room.name, moveRes.reason);
        return;
      }
    }
    if (opts?.inspectedHotspots) {
      inspectedInteractableIds.clear();
      for (const h of opts.inspectedHotspots) inspectedInteractableIds.add(h);
    }
    currentRoomId = room.id;
    activeRoomObj = room;
    visitedRoomIds.add(room.id);
    if (!opts?.keepSession) {
      closeLoreCard();
      rpg?.stopVoice();
    }

    roomBadgeEl.textContent = `${room.name} (${room.scaleKind})`;
    narrationBarEl.textContent = narration?.trim() || room.povOpeningClause;
    pendingRoom = room;
    foley?.setRoom(room);
    syncRoomHashSafe(room.id);
    updateClueBadge();
    renderExitBar(room);
    teardownRenderer();

    const fallback2D = (): void => {
      teardownRenderer();
      showAnchorFallback(room, fromRoomId);
      if (!opts?.keepSession) {
        notifyRoomEntered(
          room.id,
          fromRoomId,
          opts?.overridePose ?? { position: [0, 1.65, 0], yawDeg: 0, pitchDeg: 0 },
          opts?.skipRpgEnterZone,
        );
      }
    };

    const splat = room.neural.bakedSplat;
    if (!splat) {
      fallback2D();
      return;
    }

    activeRoomIs3D = true;
    renderInspectBar(room);
    canvasEl.hidden = false;
    anchorFallbackEl.hidden = true;
    syncCanvasBackingSize();
    canvasEl.setAttribute('aria-label', `Interactive 3D Gaussian Splat view of ${room.name}`);
    setStatus(`Loading ${room.name}…`, 'loading');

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
      if (opts?.overridePose) {
        activeRenderer.setCameraPose(
          opts.overridePose.position,
          opts.overridePose.yawDeg,
          opts.overridePose.pitchDeg,
        );
      }
      activeRenderer.setStandees(
        buildRoomStandeeEntries(room, toRelativeAssetUrl, rpg?.getPropStates(), getActiveFlags()),
      );

      const entryPose: CharterRpgSnapshotPose = opts?.overridePose
        ? {
            position: [...opts.overridePose.position],
            yawDeg: opts.overridePose.yawDeg,
            pitchDeg: opts.overridePose.pitchDeg,
          }
        : {
            position: [...resolvedPose.pose.position],
            yawDeg: resolvedPose.pose.yawDeg,
            pitchDeg: 0,
          };

      portalController.resetOnRoomEntry(
        entryPose.position,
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
                ? aim.item.actionVerb === 'confront'
                  ? `[E] Confront ${aim.item.label}`
                  : `[E] Talk to ${aim.item.label}`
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

      const fmtStatus = (fps: number) => {
        const t = activeRenderer.getTelemetry(fps);
        return `LIVE 3DGS · ${t.rendererKind === 'webgl2' ? 'WebGL2' : '2D'} · ${t.fps} FPS · ${(t.gaussianCount / 1000).toFixed(1)}k splats`;
      };

      const loop = (ts: number) => {
        if (mySeq !== loadSeq || renderer !== activeRenderer) return;
        rafId = window.requestAnimationFrame(loop);
        const dt = Math.min(0.08, Math.max(0.001, (ts - lastTs) / 1000));
        lastTs = ts;

        const frozen = isModalOpen();
        const forward = frozen
          ? 0
          : (keysHeld.has('KeyW') || touchHeld.forward ? 1 : 0) -
            (keysHeld.has('KeyS') || touchHeld.backward ? 1 : 0);
        const strafe = frozen
          ? 0
          : (keysHeld.has('KeyD') || touchHeld.right ? 1 : 0) -
            (keysHeld.has('KeyA') || touchHeld.left ? 1 : 0);
        const keyYaw = frozen
          ? 0
          : ((keysHeld.has('ArrowLeft') ? 1 : 0) - (keysHeld.has('ArrowRight') ? 1 : 0)) * 1.8 * dt;
        const keyPitch = frozen
          ? 0
          : ((keysHeld.has('ArrowUp') ? 1 : 0) - (keysHeld.has('ArrowDown') ? 1 : 0)) * 1.4 * dt;

        const mYaw = frozen ? 0 : pendingLook.yaw;
        const mPitch = frozen ? 0 : pendingLook.pitch;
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
            foley?.playFootstep();
          }
        }

        if (!frozen) {
          rpg?.tickSpatialFrame(ts, activeRenderer.getCameraPosition(), decodedWalkGrid);
        }

        activeRenderer.render();
        fpsFrames++;
        if (ts - fpsStart >= 500) {
          const fps = Math.round((fpsFrames * 1000) / (ts - fpsStart));
          fpsFrames = 0;
          fpsStart = ts;
          setStatus(fmtStatus(fps));
        }
      };

      activeRenderer.render();
      setStatus(fmtStatus(60));
      if (!opts?.keepSession) {
        notifyRoomEntered(room.id, fromRoomId, entryPose, opts?.skipRpgEnterZone);
      }
      rafId = window.requestAnimationFrame(loop);
    } catch {
      if (mySeq !== loadSeq) return;
      fallback2D();
    }
  }

  syncModalInert();
  await enterRoom(currentRoomId, undefined, rpgLoadWarn || undefined);
}

void bootPlayer();
