// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/hooks/useBakedSplatViewport.ts
// React hook owning the 60-120 FPS WebGL2 3DGS BakedSplatRenderer, shared CPU LRU cache,
// 1-neighbor idle prefetch, PortalOverlayController, and zero-reupload live uniform updates.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LocomotionControl } from '../../adapters/world-model-adapter.js';
import {
  DESKTOP_MAX_CANVAS_PIXELS,
  computeSplatCanvasBackingSize,
} from '../../shared/player-state.js';
import type { ExitEdge, RoomNode, WalkWorldProject } from '../../shared/schema.js';
import { resolveDirectionalSplatPose, type SplatSpawnPose } from '../../shared/splat-math.js';
import { decodeWalkGrid, type DecodedWalkGrid } from '../../shared/walk-grid-runtime.js';
import { fetchRoomSplatBytes, spriteAssetUrl } from '../api.js';
import type { LocalFoleySynth } from '../foley-synth.js';
import {
  PortalOverlayController,
  type HotspotOverlayItem,
  type OccupantOverlayItem,
  type PortalOverlayItem,
} from '../portal-overlay.js';
import {
  BakedSplatRenderer,
  buildRoomStandeeEntries,
  isTerminalHiddenProp,
  type SplatTelemetry,
} from '../splat-renderer.js';
import {
  decodeSplatOffThread,
  scheduleNeighborPrefetch,
  sharedSplatLruCache,
} from '../splat-worker-cache.js';

export interface ConnectedExitView {
  exit: ExitEdge;
  targetId: string;
  targetName: string;
}

export interface UseBakedSplatViewportOptions {
  project: WalkWorldProject;
  room: RoomNode;
  fromRoomId?: string;
  isBakedSplatActive: boolean;
  connectedExits: ConnectedExitView[];
  rpgActive?: boolean;
  rpgGlobals?: Record<string, string | number | boolean>;
  keysHeldRef: React.MutableRefObject<Set<LocomotionControl>>;
  foleyRef: React.MutableRefObject<LocalFoleySynth | null>;
  splatCanvasRef: React.MutableRefObject<HTMLCanvasElement | null>;
  onNavigateRoom(targetRoomId: string, viaExit?: ExitEdge): void;
  onHandleExitClick(targetId: string, exit: ExitEdge): void;
  onRpgPortalClick?(targetRoomId: string, exit?: ExitEdge): void;
  onRpgHotspotClick?(interactableId: string): void;
  onRpgOccupantClick?(occupantId: string): void;
  onRegisterSplatPoseReader?(reader: (() => SplatSpawnPose | null) | null): void;
  onToast(msg: string): void;
}

export function useBakedSplatViewport({
  project,
  room,
  fromRoomId,
  isBakedSplatActive,
  connectedExits,
  rpgActive,
  rpgGlobals,
  keysHeldRef,
  foleyRef,
  splatCanvasRef,
  onNavigateRoom,
  onHandleExitClick,
  onRpgPortalClick,
  onRpgHotspotClick,
  onRpgOccupantClick,
  onRegisterSplatPoseReader,
  onToast,
}: UseBakedSplatViewportOptions) {
  const portalHostRef = useRef<HTMLDivElement | null>(null);
  const portalOverlayRef = useRef<PortalOverlayController | null>(null);
  const splatRendererRef = useRef<BakedSplatRenderer | null>(null);
  const splatCacheRef = useRef(sharedSplatLruCache);
  const viewportCssRef = useRef<{ width: number; height: number }>({ width: 960, height: 540 });
  const splatDragRef = useRef<{ dragging: boolean; lastX: number; lastY: number }>({
    dragging: false,
    lastX: 0,
    lastY: 0,
  });
  const pendingMouseLookRef = useRef<{ yaw: number; pitch: number }>({ yaw: 0, pitch: 0 });

  const [splatLoading, setSplatLoading] = useState<boolean>(false);
  const [splatError, setSplatError] = useState<string | null>(null);
  const [splatTelemetry, setSplatTelemetry] = useState<SplatTelemetry | null>(null);

  const bakedSplat = room.neural.bakedSplat;

  const resolvedSplatPose = useMemo(
    () => resolveDirectionalSplatPose(bakedSplat, fromRoomId),
    [bakedSplat, fromRoomId],
  );

  const decodedWalkGrid = useMemo<DecodedWalkGrid | null>(() => {
    if (!bakedSplat?.walkGrid) return null;
    try {
      return decodeWalkGrid(bakedSplat.walkGrid);
    } catch {
      return null;
    }
  }, [bakedSplat?.walkGrid]);

  const portalOverlayItems = useMemo<PortalOverlayItem[]>(() => {
    if (!isBakedSplatActive || !bakedSplat?.portalAnchors) return [];
    const items: PortalOverlayItem[] = [];
    for (const { exit, targetId, targetName } of connectedExits) {
      const anchor = bakedSplat.portalAnchors[exit.id];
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
        locked: Boolean(exit.requiresFlag && !(rpgActive && rpgGlobals?.[exit.requiresFlag])),
        lockedMessage: exit.lockedMessage,
      });
    }
    return items;
  }, [bakedSplat?.portalAnchors, connectedExits, isBakedSplatActive, rpgActive, rpgGlobals]);

  const livePropStates = useMemo<Record<string, string> | undefined>(() => {
    if (!rpgActive || !rpgGlobals) return undefined;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(rpgGlobals)) {
      if (k.startsWith('prop:') && typeof v === 'string') {
        out[k.slice('prop:'.length)] = v;
      }
    }
    return out;
  }, [rpgActive, rpgGlobals]);

  const hotspotOverlayItems = useMemo<HotspotOverlayItem[]>(() => {
    if (!isBakedSplatActive || !bakedSplat?.hotspotAnchors) return [];
    const items: HotspotOverlayItem[] = [];
    for (const ia of room.interactables) {
      const pin = bakedSplat.hotspotAnchors[ia.id];
      if (!pin) continue;
      const stateId = livePropStates?.[`${room.id}:${ia.id}`];
      if (rpgActive && isTerminalHiddenProp(pin, stateId)) continue;
      const activeState = pin.propMachine?.states.find(
        (s) => s.id === (stateId ?? pin.propMachine?.initialState),
      );
      const activeVis = activeState?.standeeVisual ?? pin.standeeVisual;
      const chipOffsetY = activeVis ? activeVis.worldHeightMeters + 0.12 : 0;
      items.push({
        interactableId: ia.id,
        label: activeState?.label?.trim() || ia.actionLabel?.trim() || ia.name,
        iconKind: ia.iconKind,
        position: [pin.position[0], pin.position[1] + chipOffsetY, pin.position[2]],
        locked: Boolean(ia.requiresFlag && !(rpgActive && rpgGlobals?.[ia.requiresFlag])),
      });
    }
    return items;
  }, [bakedSplat?.hotspotAnchors, isBakedSplatActive, livePropStates, room.id, room.interactables, rpgActive, rpgGlobals]);

  const activeFlagSet = useMemo<ReadonlySet<string> | undefined>(() => {
    if (!rpgActive || !rpgGlobals) return undefined;
    const s = new Set<string>();
    for (const [k, v] of Object.entries(rpgGlobals)) {
      if (v) s.add(k);
    }
    return s;
  }, [rpgActive, rpgGlobals]);

  const occupantOverlayItems = useMemo<OccupantOverlayItem[]>(() => {
    if (!isBakedSplatActive || !bakedSplat?.occupantAnchors) return [];
    const items: OccupantOverlayItem[] = [];
    for (const occ of room.occupants) {
      const anchor = bakedSplat.occupantAnchors[occ.id];
      if (!anchor) continue;
      const entityId = occ.engineEntityId ?? occ.id;
      const isDefeated = Boolean(
        activeFlagSet && (activeFlagSet.has(`defeated:${entityId}`) || activeFlagSet.has(`defeated:${occ.id}`)),
      );
      const isPacified = Boolean(
        activeFlagSet && (activeFlagSet.has(`pacified:${entityId}`) || activeFlagSet.has(`pacified:${occ.id}`)),
      );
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
  }, [activeFlagSet, bakedSplat?.occupantAnchors, isBakedSplatActive, room.occupants]);

  const roomStandeeEntries = useMemo(() => {
    if (!isBakedSplatActive || !bakedSplat) return [];
    return buildRoomStandeeEntries(
      room,
      (relPath) => spriteAssetUrl(project.id, relPath) ?? relPath,
      livePropStates,
      activeFlagSet,
    );
  }, [
    activeFlagSet,
    bakedSplat,
    bakedSplat?.occupantAnchors,
    bakedSplat?.hotspotAnchors,
    isBakedSplatActive,
    livePropStates,
    project.id,
    room,
  ]);

  const yawLock = useMemo(() => {
    const env = bakedSplat?.captureEnvelope;
    if (env?.mode === 'front-hemisphere' && env.lockYawToEnvelope !== false) {
      return {
        centerYawDeg: env.camera0Pose.yawDeg,
        maxDeviationDeg: env.maxYawDeviationDeg ?? 55,
      };
    }
    return null;
  }, [
    bakedSplat?.captureEnvelope?.mode,
    bakedSplat?.captureEnvelope?.lockYawToEnvelope,
    bakedSplat?.captureEnvelope?.camera0Pose?.yawDeg,
    bakedSplat?.captureEnvelope?.maxYawDeviationDeg,
  ]);

  // Store volatile callbacks & mutable view state in refs so WebGL2 buffer upload never re-runs on slider or callback churn
  const latestCallbacksRef = useRef({
    onNavigateRoom,
    onHandleExitClick,
    onRpgPortalClick,
    onRpgHotspotClick,
    onRpgOccupantClick,
    onToast,
    rpgActive: Boolean(rpgActive),
  });
  latestCallbacksRef.current = {
    onNavigateRoom,
    onHandleExitClick,
    onRpgPortalClick,
    onRpgHotspotClick,
    onRpgOccupantClick,
    onToast,
    rpgActive: Boolean(rpgActive),
  };

  const portalItemsRef = useRef(portalOverlayItems);
  portalItemsRef.current = portalOverlayItems;
  const hotspotItemsRef = useRef(hotspotOverlayItems);
  hotspotItemsRef.current = hotspotOverlayItems;
  const occupantItemsRef = useRef(occupantOverlayItems);
  occupantItemsRef.current = occupantOverlayItems;
  const standeeEntriesRef = useRef(roomStandeeEntries);
  standeeEntriesRef.current = roomStandeeEntries;
  const roomOccupantsRef = useRef(room.occupants);
  roomOccupantsRef.current = room.occupants;
  const roomInteractablesRef = useRef(room.interactables);
  roomInteractablesRef.current = room.interactables;
  const resolvedPoseRef = useRef(resolvedSplatPose.pose);
  resolvedPoseRef.current = resolvedSplatPose.pose;
  const bakedTransformRef = useRef(bakedSplat?.transform);
  bakedTransformRef.current = bakedSplat?.transform;
  const bakedAtmosphereRef = useRef(bakedSplat?.atmosphere);
  bakedAtmosphereRef.current = bakedSplat?.atmosphere;
  const bakedCropBoxRef = useRef(bakedSplat?.cropBox);
  bakedCropBoxRef.current = bakedSplat?.cropBox;
  const decodedWalkGridRef = useRef(decodedWalkGrid);
  decodedWalkGridRef.current = decodedWalkGrid;
  const yawLockRef = useRef(yawLock);
  yawLockRef.current = yawLock;
  const projectRoomsRef = useRef(project.rooms);
  projectRoomsRef.current = project.rooms;
  const connectedExitsRef = useRef(connectedExits);
  connectedExitsRef.current = connectedExits;

  // Register live 3DGS camera pose reader for RoomInspector's [Place Portal Ahead]
  useEffect(() => {
    onRegisterSplatPoseReader?.(() => splatRendererRef.current?.getCurrentPose() ?? null);
    return () => onRegisterSplatPoseReader?.(null);
  }, [onRegisterSplatPoseReader]);

  // Mount shared zero-React PortalOverlayController once across room swaps so 140ms/180ms transitions run uninterrupted
  useEffect(() => {
    const host = portalHostRef.current;
    if (!host) return;
    const ctrl = new PortalOverlayController(host, {
      onActivatePortal: (portal) => {
        const match = connectedExitsRef.current.find((c) => c.exit.id === portal.exitId);
        if (latestCallbacksRef.current.rpgActive && latestCallbacksRef.current.onRpgPortalClick) {
          latestCallbacksRef.current.onRpgPortalClick(portal.targetRoomId, match?.exit);
          return;
        }
        if (match) {
          latestCallbacksRef.current.onHandleExitClick(match.targetId, match.exit);
        } else {
          latestCallbacksRef.current.onNavigateRoom(portal.targetRoomId);
        }
      },
      onLockedPortalAttempt: (portal) => {
        foleyRef.current?.playThresholdLatch();
        latestCallbacksRef.current.onToast(
          portal.lockedMessage?.trim() ||
            `Doorway "${portal.label}" requires a discovery flag.`,
        );
      },
      onActivateHotspot: (hotspot) => {
        if (latestCallbacksRef.current.rpgActive && latestCallbacksRef.current.onRpgHotspotClick) {
          latestCallbacksRef.current.onRpgHotspotClick(hotspot.interactableId);
          return;
        }
        const ia = roomInteractablesRef.current.find((i) => i.id === hotspot.interactableId);
        const body = ia?.inspectText?.trim() || ia?.visualPrompt || hotspot.label;
        const flagNote = ia?.setsFlag ? ` [sets flag: ${ia.setsFlag}]` : '';
        latestCallbacksRef.current.onToast(`${hotspot.label}: ${body}${flagNote}`);
      },
      onActivateOccupant: (occupant) => {
        if (latestCallbacksRef.current.rpgActive && latestCallbacksRef.current.onRpgOccupantClick) {
          latestCallbacksRef.current.onRpgOccupantClick(occupant.occupantId);
          return;
        }
        const occ = roomOccupantsRef.current.find((o) => o.id === occupant.occupantId);
        const line = occ?.greetingDialogue?.trim() || `${occupant.label} stands nearby.`;
        latestCallbacksRef.current.onToast(`${occupant.label}: ${line}`);
      },
      onSetFovYDeg: (fov) => {
        splatRendererRef.current?.setFovYDeg(fov);
      },
      onThresholdStep: () => {
        foleyRef.current?.playThresholdLatch();
      },
    });
    portalOverlayRef.current = ctrl;
    ctrl.setPortals(portalItemsRef.current);
    ctrl.setHotspots(hotspotItemsRef.current);
    ctrl.setOccupants(occupantItemsRef.current);
    return () => {
      ctrl.dispose();
      if (portalOverlayRef.current === ctrl) {
        portalOverlayRef.current = null;
      }
    };
  }, [foleyRef]);

  // Keep pooled doorway & hotspot buttons synced with placed anchors
  useEffect(() => {
    portalOverlayRef.current?.setPortals(portalOverlayItems);
  }, [portalOverlayItems]);

  useEffect(() => {
    portalOverlayRef.current?.setHotspots(hotspotOverlayItems);
  }, [hotspotOverlayItems]);

  useEffect(() => {
    portalOverlayRef.current?.setOccupants(occupantOverlayItems);
  }, [occupantOverlayItems]);

  useEffect(() => {
    if (isBakedSplatActive && splatRendererRef.current) {
      splatRendererRef.current.setStandees(roomStandeeEntries);
    }
  }, [isBakedSplatActive, roomStandeeEntries]);

  // Heavy WebGL2 load & buffer upload keyed strictly on room/splat identity (NEVER slider/callback deps).
  // StrictMode-safe: cancels rAF first and deletes GL handles via renderer.dispose() without WEBGL_lose_context.
  useEffect(() => {
    if (!isBakedSplatActive || !bakedSplat) {
      splatRendererRef.current?.dispose();
      splatRendererRef.current = null;
      setSplatTelemetry(null);
      setSplatLoading(false);
      setSplatError(null);
      return;
    }

    const canvas = splatCanvasRef.current;
    if (!canvas) return;

    const frameHost = canvas.parentElement ?? canvas;
    const syncStudioSplatCanvasSize = (cssW?: number, cssH?: number) => {
      const w = cssW ?? frameHost.clientWidth;
      const h = cssH ?? frameHost.clientHeight;
      const sized = computeSplatCanvasBackingSize(
        w,
        h,
        window.devicePixelRatio || 1,
        DESKTOP_MAX_CANVAS_PIXELS,
      );
      if (!sized) return;
      viewportCssRef.current = { width: sized.cssWidth, height: sized.cssHeight };
      if (canvas.width !== sized.width || canvas.height !== sized.height) {
        canvas.width = sized.width;
        canvas.height = sized.height;
      }
    };
    syncStudioSplatCanvasSize();
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (rect) syncStudioSplatCanvasSize(rect.width, rect.height);
      });
      resizeObserver.observe(frameHost);
    }
    const onWinResize = () => syncStudioSplatCanvasSize();
    window.addEventListener('resize', onWinResize);

    let cancelled = false;
    let cancelPrefetch: (() => void) | null = null;
    let rafId = 0;
    const renderer = new BakedSplatRenderer(canvas, { preserveDrawingBuffer: true });
    splatRendererRef.current = renderer;
    setSplatError(null);

    const cacheKey = `${project.id}:${room.id}:${bakedSplat.sha256}`;
    const cachedCloud = splatCacheRef.current.get(cacheKey);
    if (!cachedCloud) {
      setSplatLoading(true);
    }

    const loadCloudPromise = cachedCloud
      ? Promise.resolve(cachedCloud)
      : fetchRoomSplatBytes(project.id, room.id, bakedSplat)
          .then((bytes) =>
            decodeSplatOffThread(bytes, bakedSplat.format, {
              maxSplats: 262_144,
              minAlpha: 10,
            }),
          )
          .then((decoded) => {
            splatCacheRef.current.set(cacheKey, decoded);
            return decoded;
          });

    void loadCloudPromise
      .then((cloud) => {
        if (cancelled) return;
        renderer.setCloud(cloud, resolvedPoseRef.current, bakedTransformRef.current, {
          walkGrid: decodedWalkGridRef.current,
          atmosphere: bakedAtmosphereRef.current,
          cropBox: bakedCropBoxRef.current,
          yawLock: yawLockRef.current,
        });
        renderer.setStandees(standeeEntriesRef.current);
        portalOverlayRef.current?.resetOnRoomEntry(
          resolvedPoseRef.current.position,
          portalItemsRef.current,
          hotspotItemsRef.current,
          occupantItemsRef.current,
        );
        renderer.setOnAfterRender(() => {
          portalOverlayRef.current?.updateFrame({
            viewMatrix: renderer.getViewMatrix(),
            cameraPos: renderer.getCameraPosition(),
            aspect: renderer.getAspect(),
            fovYDeg: renderer.getFovYDeg(),
            viewportCss: viewportCssRef.current,
            walkGrid: decodedWalkGridRef.current,
          });
        });
        setSplatLoading(false);

        // Background 1-neighbor prefetch on idle (CPU decoded cache only; strictly 1-active-room GPU!)
        const currentRooms = projectRoomsRef.current;
        const nextBakedNeighbor = connectedExitsRef.current
          .map((ex) => currentRooms.find((r) => r.id === ex.targetId))
          .find(
            (nr) =>
              nr?.neural.bakedSplat &&
              !splatCacheRef.current.has(`${project.id}:${nr.id}:${nr.neural.bakedSplat.sha256}`),
          );
        if (nextBakedNeighbor?.neural.bakedSplat) {
          const neighborSplat = nextBakedNeighbor.neural.bakedSplat;
          const neighborKey = `${project.id}:${nextBakedNeighbor.id}:${neighborSplat.sha256}`;
          cancelPrefetch = scheduleNeighborPrefetch(() => {
            if (cancelled || splatCacheRef.current.has(neighborKey)) return;
            void fetchRoomSplatBytes(project.id, nextBakedNeighbor.id, neighborSplat)
              .then((bytes) =>
                decodeSplatOffThread(bytes, neighborSplat.format, {
                  maxSplats: 262_144,
                  minAlpha: 10,
                }),
              )
              .then((decoded) => {
                if (!cancelled) {
                  splatCacheRef.current.set(neighborKey, decoded);
                }
              })
              .catch(() => {
                // Non-fatal background prefetch failure
              });
          });
        }

        let lastTs = performance.now();
        let fpsFrames = 0;
        let fpsWindowStart = lastTs;
        let currentFps = 60;
        let stepAccum = 0;

        const loop = (ts: number) => {
          if (cancelled) return;
          rafId = window.requestAnimationFrame(loop);
          const dt = Math.min(0.08, Math.max(0.001, (ts - lastTs) / 1000));
          lastTs = ts;

          const held = keysHeldRef.current;
          const forward = (held.has('move_forward') ? 1 : 0) - (held.has('move_backward') ? 1 : 0);
          const strafe = (held.has('strafe_right') ? 1 : 0) - (held.has('strafe_left') ? 1 : 0);
          const keyYaw = ((held.has('look_left') ? 1 : 0) - (held.has('look_right') ? 1 : 0)) * 1.8 * dt;
          const keyPitch = ((held.has('look_up') ? 1 : 0) - (held.has('look_down') ? 1 : 0)) * 1.4 * dt;

          const mouseYaw = pendingMouseLookRef.current.yaw;
          const mousePitch = pendingMouseLookRef.current.pitch;
          pendingMouseLookRef.current.yaw = 0;
          pendingMouseLookRef.current.pitch = 0;

          renderer.stepCamera({
            forward,
            strafe,
            yawDeltaRad: keyYaw + mouseYaw,
            pitchDeltaRad: keyPitch + mousePitch,
            dtSec: dt,
          });

          if (forward !== 0 || strafe !== 0) {
            stepAccum += dt;
            if (stepAccum > 0.45) {
              stepAccum = 0;
              foleyRef.current?.playFootstep();
            }
          }

          renderer.render();

          fpsFrames++;
          const elapsed = ts - fpsWindowStart;
          if (elapsed >= 400) {
            currentFps = (fpsFrames * 1000) / elapsed;
            fpsFrames = 0;
            fpsWindowStart = ts;
            setSplatTelemetry(renderer.getTelemetry(currentFps));
          }
        };

        renderer.render();
        setSplatTelemetry(renderer.getTelemetry(60));
        rafId = window.requestAnimationFrame(loop);
      })
      .catch((err) => {
        if (!cancelled) {
          setSplatLoading(false);
          setSplatError(err instanceof Error ? err.message : String(err));
        }
      });

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      window.removeEventListener('resize', onWinResize);
      cancelPrefetch?.();
      window.cancelAnimationFrame(rafId);
      renderer.dispose();
      if (splatRendererRef.current === renderer) {
        splatRendererRef.current = null;
      }
    };
  }, [
    bakedSplat?.sha256,
    bakedSplat?.format,
    foleyRef,
    fromRoomId,
    isBakedSplatActive,
    keysHeldRef,
    project.id,
    room.id,
    splatCanvasRef,
  ]);

  // Live-update SplatTransform at 60 FPS with ZERO GPU texture re-upload!
  useEffect(() => {
    if (isBakedSplatActive && splatRendererRef.current) {
      splatRendererRef.current.setTransform(bakedSplat?.transform);
    }
  }, [
    bakedSplat?.transform?.preset,
    bakedSplat?.transform?.rotationDeg?.[0],
    bakedSplat?.transform?.rotationDeg?.[1],
    bakedSplat?.transform?.rotationDeg?.[2],
    bakedSplat?.transform?.scale,
    bakedSplat?.transform?.offset?.[0],
    bakedSplat?.transform?.offset?.[1],
    bakedSplat?.transform?.offset?.[2],
    isBakedSplatActive,
  ]);

  // Live-update front-hemisphere yaw cone lock at 60 FPS with zero GPU re-upload
  useEffect(() => {
    if (isBakedSplatActive && splatRendererRef.current) {
      splatRendererRef.current.setYawLock(yawLock);
    }
  }, [isBakedSplatActive, yawLock]);

  // Live-update clamp radius / spawnPose if edited in RoomInspector while walking a baked splat
  useEffect(() => {
    if (isBakedSplatActive && bakedSplat?.spawnPose && splatRendererRef.current) {
      splatRendererRef.current.updateSpawnPose(bakedSplat.spawnPose);
    }
  }, [
    bakedSplat?.spawnPose?.position?.[0],
    bakedSplat?.spawnPose?.position?.[1],
    bakedSplat?.spawnPose?.position?.[2],
    bakedSplat?.spawnPose?.moveRadiusMeters,
    bakedSplat?.spawnPose?.yawDeg,
    isBakedSplatActive,
  ]);

  // Live-update shader exposure/tint/fog at 60 FPS with zero GPU texture re-upload
  useEffect(() => {
    if (isBakedSplatActive && splatRendererRef.current) {
      splatRendererRef.current.setAtmosphere(bakedSplat?.atmosphere);
    }
  }, [
    bakedSplat?.atmosphere?.exposure,
    bakedSplat?.atmosphere?.fogDensity,
    bakedSplat?.atmosphere?.tint?.[0],
    bakedSplat?.atmosphere?.tint?.[1],
    bakedSplat?.atmosphere?.tint?.[2],
    bakedSplat?.atmosphere?.fogColor?.[0],
    bakedSplat?.atmosphere?.fogColor?.[1],
    bakedSplat?.atmosphere?.fogColor?.[2],
    isBakedSplatActive,
  ]);

  // Live-update world-space AABB crop box at 60 FPS with zero GPU texture re-upload
  useEffect(() => {
    if (isBakedSplatActive && splatRendererRef.current) {
      splatRendererRef.current.setCropBox(bakedSplat?.cropBox);
    }
  }, [
    bakedSplat?.cropBox?.min?.[0],
    bakedSplat?.cropBox?.min?.[1],
    bakedSplat?.cropBox?.min?.[2],
    bakedSplat?.cropBox?.max?.[0],
    bakedSplat?.cropBox?.max?.[1],
    bakedSplat?.cropBox?.max?.[2],
    isBakedSplatActive,
  ]);

  // Live-update decoded WalkGrid sliding-capsule containment whenever extracted/updated in Studio
  useEffect(() => {
    if (isBakedSplatActive && splatRendererRef.current) {
      splatRendererRef.current.setWalkGrid(decodedWalkGrid);
    }
  }, [decodedWalkGrid, isBakedSplatActive]);

  const resetCameraToSpawn = useCallback(() => {
    splatRendererRef.current?.resetCameraToSpawn();
  }, []);

  const getCurrentPose = useCallback((): SplatSpawnPose | null => {
    return splatRendererRef.current?.getCurrentPose() ?? null;
  }, []);

  const handleMouseDown = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    splatDragRef.current = { dragging: true, lastX: e.clientX, lastY: e.clientY };
  }, []);

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!splatDragRef.current.dragging) return;
    const dx = e.clientX - splatDragRef.current.lastX;
    const dy = e.clientY - splatDragRef.current.lastY;
    splatDragRef.current.lastX = e.clientX;
    splatDragRef.current.lastY = e.clientY;
    pendingMouseLookRef.current.yaw -= dx * 0.0045;
    pendingMouseLookRef.current.pitch -= dy * 0.0035;
  }, []);

  const handleMouseUpOrLeave = useCallback(() => {
    splatDragRef.current.dragging = false;
  }, []);

  return {
    portalHostRef,
    splatLoading,
    splatError,
    splatTelemetry,
    resolvedSplatPose,
    resetCameraToSpawn,
    getCurrentPose,
    handleMouseDown,
    handleMouseMove,
    handleMouseUpOrLeave,
  };
}
