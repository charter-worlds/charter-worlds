// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/WalkableStage.tsx
// Center Pane: 16:9 First-Person Walkable Stage connected to Unified Binary WS Stage Relay
// (ws://127.0.0.1:4310/api/stage) across Stub ($0), Open-Source WS Worker (Zing-0.5 / Iris-5B
// via Colab SSH tunnel or WSL2 5090, $0), and optional Genie 4 Premium Cloud (~$0.10/s).

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LocomotionControl, WorldModelCapabilities } from '../../adapters/world-model-adapter.js';
import {
  getAuthoredDefaultVisualKey,
  resolveRoomAnchor,
} from '../../shared/anchor-resolver.js';
import { getArtStylePreset, type GrainOverlayKind } from '../../shared/art-presets.js';
import type {
  RpgAvailableActionChip,
  RpgSessionState,
  RpgVisualBeat,
} from '../../shared/rpg-types.js';
import {
  ImpulseCooldownGate,
  reconcileImpulseAckSubtitle,
  type StageSubtitleState,
} from '../../shared/rpg-visual-translator.js';
import type { AnchorImageRef, ExitEdge, RoomNode, SpdxAssetLicense, WalkWorldProject } from '../../shared/schema.js';
import { resolveDirectionalSplatPose, type SplatSpawnPose } from '../../shared/splat-math.js';
import { decodeWalkGrid, type DecodedWalkGrid } from '../../shared/walk-grid-runtime.js';
import type {
  BackendDescriptor,
  ServerStageMessage,
  StageBackendId,
} from '../../shared/stage-protocol.js';
import { anchorImageUrl, fetchRoomSplatBytes, type ClientAnchorSlot } from '../api.js';
import { LocalFoleySynth } from '../foley-synth.js';
import {
  PortalOverlayController,
  type HotspotOverlayItem,
  type PortalOverlayItem,
} from '../portal-overlay.js';
import {
  sharedSplatLruCache,
  decodeSplatOffThread,
  scheduleNeighborPrefetch,
} from '../splat-worker-cache.js';
import {
  BakedSplatRenderer,
  type SplatTelemetry,
} from '../splat-renderer.js';
import { StageClient } from '../stage-client.js';

function formatLicenseBadge(prov: {
  license: SpdxAssetLicense;
  commercialUseAllowed: boolean;
}): { label: string; color: string; title: string } {
  if (!prov.commercialUseAllowed || prov.license === 'CC-BY-NC-SA-4.0') {
    return {
      label: `NC — Non-Commercial (${prov.license})`,
      color: '#f4c663',
      title: 'Non-commercial license: excluded or rejected under --commercial-only bundle export',
    };
  }
  if (prov.license === 'UNSPECIFIED') {
    return {
      label: 'Unspecified',
      color: '#b4c1d6',
      title: 'License not explicitly specified',
    };
  }
  if (prov.license === 'PROPRIETARY') {
    return {
      label: 'Proprietary (Paid Terms)',
      color: '#73b8ff',
      title: 'Proprietary hosted provider terms',
    };
  }
  return {
    label: `Commercial OK (${prov.license})`,
    color: '#4fd9a2',
    title: `Permissive license (${prov.license}) cleared for commercial bundle export`,
  };
}

type StageMode = 'STILL_FREEZE' | 'WARMING_UP' | 'LIVE_BURST';

type ActiveSubtitle = StageSubtitleState;

interface LiveStreamInfo {
  sessionId: string;
  backendId: StageBackendId;
  modelId: string;
  nativeWidth: number;
  nativeHeight: number;
  targetFps: number;
  gpuName?: string;
  capabilities: WorldModelCapabilities;
  estimatedCostPerSecUsd: number;
}

interface WalkableStageProps {
  project: WalkWorldProject;
  room: RoomNode;
  fromRoomId?: string;
  csrfToken: string;
  defaultWorkerUrl: string;
  genie4Configured: boolean;
  rpgState: RpgSessionState | null;
  rpgBusy: boolean;
  rpgError: string | null;
  onStartRpg(): Promise<void>;
  onStopRpg(): Promise<void>;
  onSubmitRpgAction(
    chip: RpgAvailableActionChip,
    nativeAudioOutput: boolean,
  ): Promise<RpgVisualBeat | null>;
  onAdvanceRpg(nativeAudioOutput: boolean): Promise<RpgVisualBeat | null>;
  onSaveRpg(): Promise<void>;
  onNavigateRoom(targetRoomId: string, viaExit?: ExitEdge): void;
  onCaptureEntryPose(roomId: string, fromRoomId: string, pose: SplatSpawnPose): Promise<void>;
  onRegisterSplatPoseReader?(reader: (() => SplatSpawnPose | null) | null): void;
  onPinCanvasFrame(base64DataUrl: string, slot: ClientAnchorSlot): Promise<void>;
  onProjectFromServer(project: WalkWorldProject, toastMsg: string): void;
  onSpendSummaryUpdate(summary: {
    cumulativeActualUsd: number;
    maxCumulativeSpendUsd: number;
    rpdToday: number;
    dailyRpdLimit: number;
    sessionCount: number;
  }): void;
  onToast(msg: string): void;
}

const KEY_TO_CONTROL: Record<string, LocomotionControl> = {
  KeyW: 'move_forward',
  KeyS: 'move_backward',
  KeyA: 'strafe_left',
  KeyD: 'strafe_right',
  ArrowUp: 'look_up',
  ArrowDown: 'look_down',
  ArrowLeft: 'look_left',
  ArrowRight: 'look_right',
};

/** 16:9 center-cover blit supporting 1280x720 (Genie 4), 1280x704 (Iris-5B), and 832x480 (Zing-0.5) cleanly. */
function drawCenterCover(
  ctx: CanvasRenderingContext2D,
  source: ImageBitmap | HTMLImageElement,
  canvasW: number,
  canvasH: number,
  zoom: number = 1,
  offsetX: number = 0,
  offsetY: number = 0,
): void {
  const srcW = source instanceof ImageBitmap ? source.width : source.naturalWidth;
  const srcH = source instanceof ImageBitmap ? source.height : source.naturalHeight;
  if (!srcW || !srcH) return;

  const scale = Math.max(canvasW / srcW, canvasH / srcH) * zoom;
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const x = (canvasW - drawW) / 2 + offsetX;
  const y = (canvasH - drawH) / 2 + offsetY;
  ctx.drawImage(source, x, y, drawW, drawH);
}

export const WalkableStage: React.FC<WalkableStageProps> = ({
  project,
  room,
  fromRoomId,
  csrfToken,
  defaultWorkerUrl,
  genie4Configured,
  rpgState,
  rpgBusy,
  rpgError,
  onStartRpg,
  onStopRpg,
  onSubmitRpgAction,
  onAdvanceRpg,
  onSaveRpg,
  onNavigateRoom,
  onCaptureEntryPose,
  onRegisterSplatPoseReader,
  onPinCanvasFrame,
  onProjectFromServer,
  onSpendSummaryUpdate,
  onToast,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const splatCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const portalHostRef = useRef<HTMLDivElement | null>(null);
  const portalOverlayRef = useRef<PortalOverlayController | null>(null);
  const splatRendererRef = useRef<BakedSplatRenderer | null>(null);
  const splatCacheRef = useRef(sharedSplatLruCache);
  const splatDragRef = useRef<{ dragging: boolean; lastX: number; lastY: number }>({
    dragging: false,
    lastX: 0,
    lastY: 0,
  });
  const pendingMouseLookRef = useRef<{ yaw: number; pitch: number }>({ yaw: 0, pitch: 0 });
  const foleyRef = useRef<LocalFoleySynth | null>(null);
  const stageClientRef = useRef<StageClient | null>(null);
  const anchorImgRef = useRef<HTMLImageElement | null>(null);
  const liveBitmapRef = useRef<ImageBitmap | null>(null);
  const keysHeldRef = useRef<Set<LocomotionControl>>(new Set());
  const impulseGateRef = useRef<ImpulseCooldownGate | null>(null);

  // Camera state for Stub parallax when backendId === 'stub'
  const camRef = useRef({ x: 0, z: 0, yaw: 0, pitch: 0, phase: 0, stepAccum: 0 });
  const lastActivityRef = useRef<number>(Date.now());

  const [wsConnected, setWsConnected] = useState(false);
  const [backends, setBackends] = useState<BackendDescriptor[]>([]);
  const [selectedBackend, setSelectedBackend] = useState<StageBackendId>('stub');
  const [workerUrl, setWorkerUrl] = useState<string>(defaultWorkerUrl);
  const [confirmGenieModal, setConfirmGenieModal] = useState<{
    freshEntry: boolean;
    narration?: string;
  } | null>(null);

  const [mode, setMode] = useState<StageMode>('STILL_FREEZE');
  const [liveInfo, setLiveInfo] = useState<LiveStreamInfo | null>(null);
  const [burstDurationSec, setBurstDurationSec] = useState<number>(30);
  const [burstRemainingSec, setBurstRemainingSec] = useState<number>(30);
  const [ttffMode, setTtffMode] = useState<'dev' | 'rehearsal'>('dev');
  const [warmupProgress, setWarmupProgress] = useState<number>(0);
  const [transitionNarration, setTransitionNarration] = useState<string>('');
  const [foleyMuted, setFoleyMuted] = useState<boolean>(true);
  const [autoFreezeEnabled, setAutoFreezeEnabled] = useState<boolean>(true);
  const [idleCountdownSec, setIdleCountdownSec] = useState<number | null>(null);
  const [resumeHops, setResumeHops] = useState<number>(0);
  const [pinning, setPinning] = useState<boolean>(false);
  const [subtitle, setSubtitle] = useState<ActiveSubtitle | null>(null);
  const [impulseBurstActive, setImpulseBurstActive] = useState<string | null>(null);
  const [activeVisualEffect, setActiveVisualEffect] = useState<string | null>(null);
  const [anchorLoadedTick, setAnchorLoadedTick] = useState<number>(0);
  const [hasServerFrame, setHasServerFrame] = useState<boolean>(false);
  const [showMoreVerbs, setShowMoreVerbs] = useState<boolean>(false);
  const [splatLoading, setSplatLoading] = useState<boolean>(false);
  const [splatError, setSplatError] = useState<string | null>(null);
  const [splatTelemetry, setSplatTelemetry] = useState<SplatTelemetry | null>(null);

  const isBakedSplatMode = selectedBackend === 'baked-splat-3d';
  const isBakedSplatActive = isBakedSplatMode && Boolean(room.neural.bakedSplat);

  const presetGrain = getArtStylePreset(project.artPresetId)?.recommendedGrain ?? 'none';
  const [grainMode, setGrainMode] = useState<GrainOverlayKind>(presetGrain);
  useEffect(() => {
    setGrainMode(presetGrain);
  }, [presetGrain]);

  const district = useMemo(
    () => project.districts.find((d) => d.id === room.districtId),
    [project.districts, room.districtId],
  );

  const connectedExits = useMemo(() => {
    return project.exits
      .filter((e) => e.fromRoomId === room.id || (e.bidirectional && e.toRoomId === room.id))
      .map((e) => {
        const targetId = e.fromRoomId === room.id ? e.toRoomId : e.fromRoomId;
        const targetRoom = project.rooms.find((r) => r.id === targetId);
        return { exit: e, targetId, targetName: targetRoom?.name ?? targetId };
      });
  }, [project.exits, project.rooms, room.id]);

  // Procedural $0 local WebAudio Foley synth
  useEffect(() => {
    foleyRef.current = new LocalFoleySynth();
    return () => foleyRef.current?.dispose();
  }, []);

  // Connect Unified Binary WS Stage Client once per csrfToken
  const warmupIntervalRef = useRef<number | null>(null);
  const clearWarmupTimer = () => {
    if (warmupIntervalRef.current !== null) {
      window.clearInterval(warmupIntervalRef.current);
      warmupIntervalRef.current = null;
    }
  };

  useEffect(() => {
    if (!csrfToken) return;
    const client = new StageClient(csrfToken, {
      onConnectionChange(connected) {
        setWsConnected(connected);
        if (!connected) {
          clearWarmupTimer();
          setMode('STILL_FREEZE');
          setLiveInfo(null);
        }
      },
      onVideoBitmap(bmp) {
        liveBitmapRef.current?.close();
        liveBitmapRef.current = bmp;
        setHasServerFrame(true);
      },
      onServerMessage(msg: ServerStageMessage) {
        if (msg.type === 'stage.hello') {
          setBackends(msg.availableBackends);
          setWorkerUrl(msg.defaultWorkerUrl);
          onSpendSummaryUpdate(msg.spendSummary);
        } else if (msg.type === 'stage.warming_up') {
          setTransitionNarration(msg.narration);
          setWarmupProgress(6);
          setMode('WARMING_UP');
          clearWarmupTimer();
          const startTs = performance.now();
          const est = Math.max(200, msg.estimatedTtffMs);
          warmupIntervalRef.current = window.setInterval(() => {
            const pct = Math.min(95, ((performance.now() - startTs) / est) * 100);
            setWarmupProgress(pct);
          }, 40);
        } else if (msg.type === 'stage.live') {
          clearWarmupTimer();
          setWarmupProgress(100);
          setLiveInfo({
            sessionId: msg.sessionId,
            backendId: msg.backendId,
            modelId: msg.modelId,
            nativeWidth: msg.nativeWidth,
            nativeHeight: msg.nativeHeight,
            targetFps: msg.targetFps,
            gpuName: msg.gpuName,
            capabilities: msg.capabilities,
            estimatedCostPerSecUsd: msg.estimatedCostPerSecUsd,
          });
          setBurstRemainingSec(msg.maxBurstSec);
          lastActivityRef.current = Date.now();
          setMode('LIVE_BURST');
          // Mute local Foley synth automatically if stream delivers native 48 kHz audio (Genie 4)
          if (msg.capabilities.nativeAudioOutput) {
            foleyRef.current?.setMuted(true);
          }
        } else if (msg.type === 'stage.impulse_ack') {
          if (!msg.accepted) {
            onToast(`Impulse skipped (${msg.reason ?? 'cooldown'})`);
            return;
          }
          if (msg.kind === 'interaction') {
            setActiveVisualEffect(msg.text);
          }
          setImpulseBurstActive(
            msg.burstTotal > 1
              ? `${msg.burstTotal}× @ 150ms ${msg.kind === 'npc_speech' ? 'Speech' : 'Action'} Burst`
              : `1× ${msg.kind === 'npc_speech' ? 'Speech' : 'Action'} Impulse`,
          );
          setSubtitle((prev) => reconcileImpulseAckSubtitle(prev, msg));
          window.setTimeout(() => setImpulseBurstActive(null), 1600);
        } else if (msg.type === 'stage.frozen') {
          clearWarmupTimer();
          keysHeldRef.current.clear();
          setMode('STILL_FREEZE');
          setIdleCountdownSec(null);
          onSpendSummaryUpdate(msg.spendSummary);
          if (msg.receipt.estimatedCostUsd > 0) {
            onToast(
              `Frozen ($0/s). Settled ${msg.receipt.framesEmitted} frames ($${msg.receipt.estimatedCostUsd.toFixed(4)}).`,
            );
          }
        } else if (msg.type === 'stage.pinned') {
          setPinning(false);
          const ref: AnchorImageRef = msg.anchorRef;
          onProjectFromServer(
            msg.project,
            `Pinned lossless ${msg.slot} anchor (${ref.byteLength.toLocaleString()} B · Q${msg.qualityUsed} · 1280×720 JPEG).`,
          );
        } else if (msg.type === 'stage.error') {
          clearWarmupTimer();
          setPinning(false);
          setMode('STILL_FREEZE');
          onToast(`Stage error [${msg.code}]: ${msg.message}`);
        }
      },
    });

    stageClientRef.current = client;
    client.connect();

    return () => {
      clearWarmupTimer();
      client.dispose();
      stageClientRef.current = null;
      liveBitmapRef.current?.close();
      liveBitmapRef.current = null;
    };
  }, [csrfToken, onProjectFromServer, onSpendSummaryUpdate, onToast]);

  const rpgActive = Boolean(rpgState?.active);
  const rpgMatchesRoom = Boolean(rpgActive && rpgState?.locationId === room.id);
  const effectiveVisualKey =
    rpgMatchesRoom && rpgState?.roomVisualKey
      ? rpgState.roomVisualKey
      : getAuthoredDefaultVisualKey(room);
  const effectivePresentIds = rpgMatchesRoom ? rpgState?.presentEntityIds : undefined;

  const resolvedAnchor = useMemo(
    () =>
      resolveRoomAnchor(room, {
        fromRoomId,
        roomVisualKey: effectiveVisualKey,
        presentEntityIds: effectivePresentIds,
      }),
    [effectivePresentIds, effectiveVisualKey, fromRoomId, room],
  );

  // Single-slot 2.0s trailing cooldown gate for Play Mode visual impulses
  useEffect(() => {
    const gate = new ImpulseCooldownGate(2000, (kind, text) => {
      stageClientRef.current?.send({
        type: 'stage.impulse',
        kind,
        text,
        speaker: 'RPG Engine',
      });
    });
    impulseGateRef.current = gate;
    return () => {
      gate.clear();
      impulseGateRef.current = null;
    };
  }, []);

  // Load room's resolved 4-tier hybrid anchor JPEG whenever resolution changes
  const anchorSrc = anchorImageUrl(project.id, resolvedAnchor.anchor);
  useEffect(() => {
    anchorImgRef.current = null;
    if (!anchorSrc) {
      setAnchorLoadedTick((t) => t + 1);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!cancelled) {
        anchorImgRef.current = img;
        setAnchorLoadedTick((t) => t + 1);
      }
    };
    img.onerror = () => {
      if (!cancelled) {
        anchorImgRef.current = null;
        setAnchorLoadedTick((t) => t + 1);
      }
    };
    img.src = anchorSrc;
    return () => {
      cancelled = true;
    };
  }, [anchorSrc]);

  // Reset camera & live bitmap on room switch
  useEffect(() => {
    camRef.current = { x: 0, z: 0, yaw: 0, pitch: 0, phase: 0, stepAccum: 0 };
    keysHeldRef.current.clear();
    liveBitmapRef.current?.close();
    liveBitmapRef.current = null;
    setHasServerFrame(false);
    setResumeHops(0);
    setActiveVisualEffect(null);
    setSubtitle(null);
    setIdleCountdownSec(null);
  }, [room.id]);

  const freezeStage = useCallback((reason: 'user_freeze' | 'room_exit' | 'idle_timeout' = 'user_freeze') => {
    keysHeldRef.current.clear();
    stageClientRef.current?.send({ type: 'stage.freeze', reason });
    setMode('STILL_FREEZE');
    setIdleCountdownSec(null);
  }, []);

  const launchBurstNow = useCallback(
    (
      freshEntry: boolean,
      narrationOverride?: string,
      confirmPaidSpend?: boolean,
      roomOverride?: {
        roomId: string;
        fromRoomId?: string;
        roomVisualKey?: string;
        presentEntityIds?: string[];
        hasAnchor?: boolean;
      },
    ) => {
      if (!wsConnected) {
        onToast('Stage WebSocket is still connecting to 127.0.0.1…');
        return;
      }
      if (freshEntry) {
        camRef.current = { x: 0, z: 0, yaw: 0, pitch: 0, phase: 0, stepAccum: 0 };
        setResumeHops(0);
      } else {
        setResumeHops((h) => h + 1);
      }
      foleyRef.current?.playThresholdLatch();
      const targetRoomId = roomOverride?.roomId ?? room.id;
      const targetFromRoomId = roomOverride ? roomOverride.fromRoomId : fromRoomId;
      const targetVisualKey = roomOverride?.roomVisualKey ?? effectiveVisualKey;
      const targetPresentIds = roomOverride ? roomOverride.presentEntityIds : effectivePresentIds;
      const targetHasAnchor =
        roomOverride?.hasAnchor !== undefined
          ? roomOverride.hasAnchor
          : Boolean(resolvedAnchor.anchor);
      stageClientRef.current?.send({
        type: 'stage.start',
        projectId: project.id,
        roomId: targetRoomId,
        backendId: selectedBackend,
        burstDurationSec,
        freshEntry,
        useAnchor: targetHasAnchor,
        ttffMode,
        narration: narrationOverride,
        workerUrl: selectedBackend === 'open-source-ws' ? workerUrl : undefined,
        confirmPaidSpend,
        fromRoomId: targetFromRoomId,
        roomVisualKey: targetVisualKey,
        presentEntityIds: targetPresentIds,
      });
    },
    [
      burstDurationSec,
      effectivePresentIds,
      effectiveVisualKey,
      fromRoomId,
      onToast,
      project.id,
      resolvedAnchor.anchor,
      room.id,
      selectedBackend,
      ttffMode,
      workerUrl,
      wsConnected,
    ],
  );

  const requestStartLiveBurst = useCallback(
    (freshEntry: boolean, narrationOverride?: string) => {
      if (selectedBackend === 'genie-4-cloud') {
        setConfirmGenieModal({ freshEntry, narration: narrationOverride });
        return;
      }
      launchBurstNow(freshEntry, narrationOverride, false);
    },
    [launchBurstNow, selectedBackend],
  );

  const handleVisualBeat = useCallback(
    (beat: RpgVisualBeat | null) => {
      if (!beat) return;
      if (beat.subtitle) {
        setSubtitle({
          speaker: beat.subtitle.speaker,
          text: beat.subtitle.text,
          burstProgress: 1,
          burstTotal: 1,
          expiresAt: Date.now() + 5500,
          source: 'rpg_speech',
        });
      }
      if (beat.locationChanged) {
        foleyRef.current?.playThresholdLatch();
        impulseGateRef.current?.clear();
        const wasLive = mode === 'LIVE_BURST';
        if (wasLive) freezeStage('room_exit');
        if (wasLive && selectedBackend !== 'genie-4-cloud') {
          window.setTimeout(() => {
            launchBurstNow(true, undefined, false, {
              roomId: beat.toRoomId,
              fromRoomId: beat.fromRoomId,
              roomVisualKey: beat.roomVisualKey,
              hasAnchor: Boolean(beat.resolvedAnchor.anchor),
            });
          }, 80);
        }
        return;
      }
      if (beat.impulseText && mode === 'LIVE_BURST') {
        lastActivityRef.current = Date.now();
        impulseGateRef.current?.enqueue(beat.impulseKind, beat.impulseText);
      }
    },
    [freezeStage, launchBurstNow, mode, selectedBackend],
  );

  const handleRpgChipClick = useCallback(
    async (chip: RpgAvailableActionChip) => {
      const nativeAudio = Boolean(liveInfo?.capabilities.nativeAudioOutput && mode === 'LIVE_BURST');
      const beat = await onSubmitRpgAction(chip, nativeAudio);
      handleVisualBeat(beat);
    },
    [handleVisualBeat, liveInfo?.capabilities.nativeAudioOutput, mode, onSubmitRpgAction],
  );

  const handleRpgAdvanceClick = useCallback(async () => {
    const nativeAudio = Boolean(liveInfo?.capabilities.nativeAudioOutput && mode === 'LIVE_BURST');
    const beat = await onAdvanceRpg(nativeAudio);
    handleVisualBeat(beat);
  }, [handleVisualBeat, liveInfo?.capabilities.nativeAudioOutput, mode, onAdvanceRpg]);

  const handleExitClick = useCallback(
    (targetId: string, exit: ExitEdge) => {
      const wasLive = mode === 'LIVE_BURST';
      if (wasLive) freezeStage('room_exit');
      foleyRef.current?.playThresholdLatch();
      onNavigateRoom(targetId, exit);
      if (wasLive && selectedBackend !== 'genie-4-cloud') {
        window.setTimeout(() => {
          launchBurstNow(true, exit.transitionNarration, false, {
            roomId: targetId,
            fromRoomId: room.id,
          });
        }, 60);
      }
    },
    [freezeStage, launchBurstNow, mode, onNavigateRoom, room.id, selectedBackend],
  );

  const triggerImpulse = useCallback(
    (speaker: string, text: string, kind: 'npc_speech' | 'interaction') => {
      lastActivityRef.current = Date.now();
      const sent = stageClientRef.current?.send({
        type: 'stage.impulse',
        kind,
        text,
        speaker,
      });
      if (!sent) {
        setSubtitle({
          speaker,
          text,
          burstProgress: 1,
          burstTotal: 1,
          expiresAt: Date.now() + 5000,
        });
      }
    },
    [],
  );

  // Load & run WebGL2 3DGS Baked Splat Renderer at 60-120 FPS with off-thread Worker decode,
  // bounded CPU LRU cache (<= 3 rooms, <= 36 MiB), directional entryPoses, and 1-neighbor idle prefetch.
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
        locked: Boolean(exit.requiresFlag),
        lockedMessage: exit.lockedMessage,
      });
    }
    return items;
  }, [bakedSplat?.portalAnchors, connectedExits, isBakedSplatActive]);

  const hotspotOverlayItems = useMemo<HotspotOverlayItem[]>(() => {
    if (!isBakedSplatActive || !bakedSplat?.hotspotAnchors) return [];
    const items: HotspotOverlayItem[] = [];
    for (const ia of room.interactables) {
      const pin = bakedSplat.hotspotAnchors[ia.id];
      if (!pin) continue;
      items.push({
        interactableId: ia.id,
        label: ia.actionLabel?.trim() || ia.name,
        iconKind: ia.iconKind,
        position: [pin.position[0], pin.position[1], pin.position[2]],
        locked: Boolean(ia.requiresFlag),
      });
    }
    return items;
  }, [bakedSplat?.hotspotAnchors, isBakedSplatActive, room.interactables]);

  const portalItemsRef = useRef(portalOverlayItems);
  portalItemsRef.current = portalOverlayItems;
  const hotspotItemsRef = useRef(hotspotOverlayItems);
  hotspotItemsRef.current = hotspotOverlayItems;
  const roomInteractablesRef = useRef(room.interactables);
  roomInteractablesRef.current = room.interactables;
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const handleExitClickRef = useRef(handleExitClick);
  handleExitClickRef.current = handleExitClick;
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
        if (match) {
          handleExitClickRef.current(match.targetId, match.exit);
        } else {
          onNavigateRoom(portal.targetRoomId);
        }
      },
      onLockedPortalAttempt: (portal) => {
        foleyRef.current?.playThresholdLatch();
        onToastRef.current?.(
          portal.lockedMessage?.trim() ||
            `Doorway "${portal.label}" requires a discovery flag in standalone Player mode.`,
        );
      },
      onActivateHotspot: (hotspot) => {
        const ia = roomInteractablesRef.current.find((i) => i.id === hotspot.interactableId);
        const body = ia?.inspectText?.trim() || ia?.visualPrompt || hotspot.label;
        const flagNote = ia?.setsFlag ? ` [sets flag: ${ia.setsFlag}]` : '';
        onToastRef.current?.(`${hotspot.label}: ${body}${flagNote}`);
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
    return () => {
      ctrl.dispose();
      if (portalOverlayRef.current === ctrl) {
        portalOverlayRef.current = null;
      }
    };
  }, [onNavigateRoom]);

  // Keep pooled doorway & hotspot buttons synced with placed anchors
  useEffect(() => {
    portalOverlayRef.current?.setPortals(portalOverlayItems);
  }, [portalOverlayItems]);

  useEffect(() => {
    portalOverlayRef.current?.setHotspots(hotspotOverlayItems);
  }, [hotspotOverlayItems]);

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

    let cancelled = false;
    let cancelPrefetch: (() => void) | null = null;
    let rafId = 0;
    const renderer = new BakedSplatRenderer(canvas);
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
        portalOverlayRef.current?.resetOnRoomEntry(
          resolvedPoseRef.current.position,
          portalItemsRef.current,
          hotspotItemsRef.current,
        );
        renderer.setOnAfterRender(() => {
          portalOverlayRef.current?.updateFrame({
            viewMatrix: renderer.getViewMatrix(),
            cameraPos: renderer.getCameraPosition(),
            aspect: renderer.getAspect(),
            fovYDeg: renderer.getFovYDeg(),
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
    fromRoomId,
    isBakedSplatActive,
    project.id,
    room.id,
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

  // Burst countdown + idle auto-freeze while LIVE_BURST
  useEffect(() => {
    if (mode !== 'LIVE_BURST') return;
    const tick = window.setInterval(() => {
      setBurstRemainingSec((prev) => {
        if (prev <= 1) {
          freezeStage('idle_timeout');
          return 0;
        }
        return prev - 1;
      });

      if (autoFreezeEnabled || selectedBackend === 'genie-4-cloud') {
        const idleMs = Date.now() - lastActivityRef.current;
        if (idleMs >= 15_000) {
          freezeStage('idle_timeout');
        } else if (idleMs >= 12_000) {
          setIdleCountdownSec(Math.ceil((15_000 - idleMs) / 1000));
        } else {
          setIdleCountdownSec(null);
        }
      } else {
        setIdleCountdownSec(null);
      }
    }, 1000);
    return () => window.clearInterval(tick);
  }, [autoFreezeEnabled, freezeStage, mode, selectedBackend]);

  // Clear expired subtitle card
  useEffect(() => {
    if (!subtitle) return;
    const remain = Math.max(200, subtitle.expiresAt - Date.now());
    const t = window.setTimeout(() => setSubtitle(null), remain);
    return () => window.clearTimeout(t);
  }, [subtitle]);

  // Keyboard bindings
  useEffect(() => {
    const isTyping = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    const isInteractiveElement = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return false;
      const tag = target.tagName.toUpperCase();
      if (tag === 'BUTTON' || tag === 'A') return true;
      return Boolean(target.closest('[role="button"], [role="tab"], [role="dialog"]'));
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && confirmGenieModal) {
        e.preventDefault();
        setConfirmGenieModal(null);
        return;
      }

      if (confirmGenieModal || document.querySelector('[role="dialog"]')) return;
      if (isTyping(e.target)) return;

      if (e.code === 'Space') {
        if (isBakedSplatActive || isInteractiveElement(e.target)) return;
        e.preventDefault();
        if (mode === 'LIVE_BURST') freezeStage('user_freeze');
        else if (mode === 'STILL_FREEZE') requestStartLiveBurst(false);
        return;
      }

      if (e.code === 'KeyR' && isBakedSplatActive && !e.shiftKey) {
        e.preventDefault();
        splatRendererRef.current?.resetCameraToSpawn();
        return;
      }

      if (e.key >= '1' && e.key <= '9') {
        const choice = connectedExits[Number(e.key) - 1];
        if (choice) {
          e.preventDefault();
          handleExitClick(choice.targetId, choice.exit);
          return;
        }
      }

      if (e.code === 'KeyE' || e.code === 'KeyQ' || e.code === 'KeyR') {
        const ia = room.interactables.find((i) => i.actionKey === e.code) ?? room.interactables[0];
        if (ia) {
          e.preventDefault();
          triggerImpulse(
            ia.name,
            ia.impulsePrompt ?? `You ${ia.actionLabel ?? 'interact with'} the ${ia.name}.`,
            'interaction',
          );
          return;
        }
      }

      const control = KEY_TO_CONTROL[e.code];
      if (control && (mode === 'LIVE_BURST' || isBakedSplatActive)) {
        e.preventDefault();
        if (!keysHeldRef.current.has(control)) {
          keysHeldRef.current.add(control);
          if (mode === 'LIVE_BURST') {
            stageClientRef.current?.send({ type: 'stage.control', control, state: 'down' });
          }
        }
        lastActivityRef.current = Date.now();
        setIdleCountdownSec(null);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const control = KEY_TO_CONTROL[e.code];
      if (control && keysHeldRef.current.has(control)) {
        keysHeldRef.current.delete(control);
        if (mode === 'LIVE_BURST') {
          stageClientRef.current?.send({ type: 'stage.control', control, state: 'up' });
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    confirmGenieModal,
    connectedExits,
    freezeStage,
    handleExitClick,
    isBakedSplatActive,
    mode,
    requestStartLiveBurst,
    room.interactables,
    triggerImpulse,
  ]);

  // 1280x720 24 fps Canvas Renderer with 16:9 center-cover blit + optional canvas/paper grain overlay
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastDrawMs = 0;

    const renderFrame = (ts: number) => {
      rafId = window.requestAnimationFrame(renderFrame);
      const minInterval = mode === 'LIVE_BURST' ? 1000 / 24 : 1000 / 8;
      if (ts - lastDrawMs < minInterval) return;
      const dt = Math.min(0.1, (ts - lastDrawMs) / 1000 || 0.042);
      lastDrawMs = ts;

      const cam = camRef.current;
      const isStubParallax =
        mode === 'LIVE_BURST' && (!liveInfo || liveInfo.backendId === 'stub');
      if (isStubParallax) {
        const held = keysHeldRef.current;
        let moving = false;
        if (held.has('move_forward')) {
          cam.z = Math.min(2.6, cam.z + dt * 0.9);
          moving = true;
        }
        if (held.has('move_backward')) {
          cam.z = Math.max(-1.0, cam.z - dt * 0.9);
          moving = true;
        }
        if (held.has('strafe_left')) {
          cam.x = Math.max(-2.2, cam.x - dt * 0.9);
          moving = true;
        }
        if (held.has('strafe_right')) {
          cam.x = Math.min(2.2, cam.x + dt * 0.9);
          moving = true;
        }
        if (held.has('look_left')) cam.yaw = Math.max(-1.0, cam.yaw - dt * 1.1);
        if (held.has('look_right')) cam.yaw = Math.min(1.0, cam.yaw + dt * 1.1);
        if (held.has('look_up')) cam.pitch = Math.max(-0.5, cam.pitch - dt * 0.8);
        if (held.has('look_down')) cam.pitch = Math.min(0.5, cam.pitch + dt * 0.8);

        if (moving) {
          cam.phase += dt * 7;
          cam.stepAccum += dt;
          if (cam.stepAccum > 0.45) {
            cam.stepAccum = 0;
            foleyRef.current?.playFootstep();
          }
        }
      } else {
        cam.phase += dt * 0.7;
      }

      const W = 1280;
      const H = 720;
      ctx.clearRect(0, 0, W, H);

      const bobY = isStubParallax ? Math.sin(cam.phase) * 4 : Math.sin(cam.phase) * 1.2;
      const liveBmp = liveBitmapRef.current;
      const anchorImg = anchorImgRef.current;

      // Priority 1: Live binary JPEG stream from Open-Source WS Worker or Genie 4 (verbatim center-cover!)
      if (liveBmp && liveInfo && liveInfo.backendId !== 'stub') {
        drawCenterCover(ctx, liveBmp, W, H, 1.0, 0, 0);
      } else if (anchorImg && anchorImg.complete && anchorImg.naturalWidth > 0) {
        // Priority 2: Room's pinned canonical anchor (with subtle Stub WASD parallax when walking)
        const zoom = 1.0 + Math.max(0, cam.z) * 0.14 + (mode === 'STILL_FREEZE' ? 0.015 : 0.04);
        drawCenterCover(
          ctx,
          anchorImg,
          W,
          H,
          zoom,
          -(cam.x * 38 + cam.yaw * 110),
          -cam.pitch * 90 + bobY,
        );
        if (activeVisualEffect) {
          const glow = ctx.createRadialGradient(W * 0.5, H * 0.44, 40, W * 0.5, H * 0.44, 520);
          glow.addColorStop(0, 'rgba(244, 189, 98, 0.24)');
          glow.addColorStop(1, 'rgba(244, 189, 98, 0)');
          ctx.fillStyle = glow;
          ctx.fillRect(0, 0, W, H);
        }
      } else {
        // Priority 3: Procedural atmospheric room preview (unanchored $0 stage)
        const palette =
          room.ambient.timeOfDay === 'day' || room.ambient.timeOfDay === 'dawn'
            ? ['#1d2a3d', '#344760', '#161b24']
            : room.ambient.timeOfDay === 'underground'
              ? ['#0e1520', '#1a2738', '#090d14']
              : ['#141824', '#2b2434', '#0d1018'];

        const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
        skyGrad.addColorStop(0, palette[0]!);
        skyGrad.addColorStop(0.55, palette[1]!);
        skyGrad.addColorStop(1, palette[2]!);
        ctx.fillStyle = skyGrad;
        ctx.fillRect(0, 0, W, H);

        const vpX = W / 2 - cam.yaw * 220 - cam.x * 55;
        const vpY = H * 0.45 - cam.pitch * 150 + bobY;
        const depthScale = 1 + cam.z * 0.25;

        ctx.strokeStyle = 'rgba(224, 160, 69, 0.22)';
        ctx.lineWidth = 1.5;
        for (let i = -5; i <= 5; i++) {
          ctx.beginPath();
          ctx.moveTo(vpX, vpY);
          ctx.lineTo(vpX + i * 240 * depthScale, H);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(vpX, vpY);
          ctx.lineTo(vpX + i * 240 * depthScale, 0);
          ctx.stroke();
        }
        for (let d = 1; d <= 5; d++) {
          const factor = (d / 5) * depthScale;
          const rw = 200 * factor * 2.4;
          const rh = 120 * factor * 2.4;
          ctx.strokeStyle = `rgba(170, 195, 232, ${0.08 + d * 0.04})`;
          ctx.strokeRect(vpX - rw / 2, vpY - rh / 2, rw, rh);
        }

        const archW = 140 * depthScale;
        const archH = 210 * depthScale;
        ctx.fillStyle = activeVisualEffect ? 'rgba(244, 189, 98, 0.22)' : 'rgba(224, 160, 69, 0.1)';
        ctx.strokeStyle = 'rgba(224, 160, 69, 0.65)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.roundRect(vpX - archW / 2, vpY - archH * 0.45, archW, archH, [archW / 2, archW / 2, 4, 4]);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = 'rgba(232, 237, 245, 0.9)';
        ctx.font = '700 30px "Segoe UI", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(room.name, W / 2, H * 0.78);
        ctx.fillStyle = 'rgba(154, 167, 189, 0.85)';
        ctx.font = '500 16px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(
          `${room.scaleKind.toUpperCase()} · ${room.ambient.timeOfDay.toUpperCase()} · ${room.landmarks.length} LANDMARKS · ${room.occupants.length} CAST`,
          W / 2,
          H * 0.83,
        );
      }

      // Optional subtle canvas/paper texture overlay (turns 480p softness into intentional brushwork charm!)
      if (grainMode !== 'none') {
        ctx.save();
        ctx.strokeStyle =
          grainMode === 'canvas' ? 'rgba(255, 240, 215, 0.035)' : 'rgba(230, 222, 200, 0.045)';
        ctx.lineWidth = 1;
        const step = grainMode === 'canvas' ? 8 : 12;
        for (let y = 0; y < H; y += step) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(W, y);
          ctx.stroke();
        }
        if (grainMode === 'canvas') {
          for (let x = 0; x < W; x += step) {
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, H);
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // Vignette
      const vig = ctx.createRadialGradient(W / 2, H / 2, W * 0.3, W / 2, H / 2, W * 0.65);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, 'rgba(0,0,0,0.45)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, W, H);

      if (mode === 'LIVE_BURST') {
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(W / 2 - 8, H / 2);
        ctx.lineTo(W / 2 + 8, H / 2);
        ctx.moveTo(W / 2, H / 2 - 8);
        ctx.lineTo(W / 2, H / 2 + 8);
        ctx.stroke();
      }
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, [activeVisualEffect, anchorLoadedTick, grainMode, liveInfo, mode, room]);

  const handlePinFrame = async (slot: ClientAnchorSlot) => {
    if (pinning) return;
    setPinning(true);
    try {
      // Lossless server-side RAM pin when a streamed backend frame exists; fallback to <canvas> capture
      if (hasServerFrame && liveInfo && liveInfo.backendId !== 'stub') {
        const sent = stageClientRef.current?.send({ type: 'stage.pin_frame', slot });
        if (sent) return;
      }
      const canvas = isBakedSplatActive ? splatCanvasRef.current : canvasRef.current;
      if (!canvas) {
        setPinning(false);
        return;
      }
      const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      await onPinCanvasFrame(dataUrl, slot);
      setPinning(false);
    } catch {
      setPinning(false);
    }
  };

  const toggleFoley = () => {
    const next = !foleyMuted;
    setFoleyMuted(next);
    foleyRef.current?.setMuted(next);
    stageClientRef.current?.setNativeAudioMuted(next);
  };

  const estGenieBurstCost = (burstDurationSec * 0.1008 + 0.0336).toFixed(2);
  const genieBackendMeta = backends.find((b) => b.id === 'genie-4-cloud');
  const genieReady = genieBackendMeta ? genieBackendMeta.available : genie4Configured;

  const groupedRpgActions = useMemo(() => {
    const actions = rpgState?.availableActions ?? [];
    return {
      move: actions.filter((a) => a.group === 'move'),
      interact: actions.filter((a) => a.group === 'interact'),
      combat: actions.filter((a) => a.group === 'combat'),
      other: actions.filter((a) => a.group === 'other'),
    };
  }, [rpgState?.availableActions]);

  return (
    <main className="stage-pane" aria-label="Walkable Stage">
      {/* Stage Controls Toolbar */}
      <div className="stage-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h2 className="stage-room-title">{room.name}</h2>
          <span className="pill">{room.scaleKind}</span>
          {district && <span className="pill sky">{district.name}</span>}
          {resolvedAnchor.anchor ? (
            <span
              className="pill emerald"
              title={`Active 4-tier hybrid anchor: ${resolvedAnchor.tier} (${resolvedAnchor.slotKey})`}
            >
              {resolvedAnchor.tier} · {(resolvedAnchor.anchor.byteLength / 1024).toFixed(1)} KB
            </span>
          ) : (
            <span className="pill warn">Unanchored</span>
          )}
          {room.neural.bakedSplat && (
            <button
              type="button"
              className={`pill ${isBakedSplatMode ? 'emerald' : 'sky'}`}
              style={{ cursor: 'pointer' }}
              disabled={mode !== 'STILL_FREEZE'}
              onClick={() => setSelectedBackend('baked-splat-3d')}
              title="Switch stage to 60–120 FPS WebGL2 3DGS Splat viewer ($0/s)"
            >
              🧊 3DGS .{room.neural.bakedSplat.format}{' '}
              {isBakedSplatMode ? '(Active)' : '(Walk 60–120 FPS)'}
            </button>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {rpgActive ? (
            <button
              type="button"
              className="danger sm"
              disabled={rpgBusy}
              onClick={() => void onStopRpg()}
              title="Stop live @ai-rpg-engine/sidecar session and return to Author Mode"
            >
              ⏹ Stop RPG
            </button>
          ) : (
            <button
              type="button"
              className="emerald sm"
              disabled={rpgBusy}
              onClick={() => void onStartRpg()}
              title="Boot real @ai-rpg-engine/sidecar over stdio JSON-RPC to play this world deterministically"
            >
              {rpgBusy ? 'Booting Sidecar…' : '⚔ Play RPG (Sidecar)'}
            </button>
          )}

          <select
            style={{ width: 224 }}
            value={selectedBackend}
            disabled={mode !== 'STILL_FREEZE'}
            onChange={(e) => setSelectedBackend(e.target.value as StageBackendId)}
            aria-label="World Model Backend"
            title="Choose Stub ($0), Open-Source WS Worker ($0), Baked 3DGS Splat ($0 · 60-120 FPS), or Genie 4 Cloud"
          >
            <option value="stub">Stub (Offline · $0/s)</option>
            <option value="open-source-ws">Open-Source Worker ($0 · Zing/Iris)</option>
            <option value="baked-splat-3d">
              Baked 3DGS Splat ($0 · 60–120 FPS){room.neural.bakedSplat ? '' : ' [No Splat]'}
            </option>
            <option value="genie-4-cloud" disabled={!genieReady}>
              Genie 4 Cloud (~$0.10/s){genieReady ? '' : ' [No Key]'}
            </option>
          </select>

          {selectedBackend === 'open-source-ws' && (
            <input
              type="text"
              style={{ width: 170 }}
              value={workerUrl}
              disabled={mode !== 'STILL_FREEZE'}
              onChange={(e) => setWorkerUrl(e.target.value)}
              placeholder="ws://127.0.0.1:8090"
              aria-label="Open-source worker WebSocket URL"
              title="Loopback WebSocket URL for Colab SSH tunnel or local WSL2 GPU worker"
            />
          )}

          <select
            style={{ width: 84 }}
            value={burstDurationSec}
            onChange={(e) => setBurstDurationSec(Number(e.target.value))}
            aria-label="Live burst duration ceiling"
            title="Live Burst duration ceiling"
          >
            <option value={15}>15s</option>
            <option value={30}>30s</option>
            <option value={60} disabled={selectedBackend === 'genie-4-cloud'}>
              60s
            </option>
          </select>

          {selectedBackend === 'stub' && (
            <select
              style={{ width: 112 }}
              value={ttffMode}
              onChange={(e) => setTtffMode(e.target.value as 'dev' | 'rehearsal')}
              aria-label="Stub warmup latency mode"
              title="Stub warmup delay: fast dev vs realistic 5.5s TTFF rehearsal"
            >
              <option value="dev">0.22s Dev</option>
              <option value="rehearsal">5.5s TTFF</option>
            </select>
          )}

          <select
            style={{ width: 92 }}
            value={grainMode}
            onChange={(e) => setGrainMode(e.target.value as GrainOverlayKind)}
            aria-label="Canvas grain overlay mode"
            title="Subtle canvas/paper texture overlay that turns 480p softness into brushwork charm"
          >
            <option value="none">Grain: Off</option>
            <option value="canvas">Canvas</option>
            <option value="paper">Paper</option>
          </select>

          <button
            type="button"
            className="sm"
            aria-pressed={!foleyMuted}
            onClick={toggleFoley}
            title="Toggle audio (Local WebAudio Foley or Native PCM)"
          >
            {foleyMuted ? '🔇 Audio Off' : '🔊 Audio On'}
          </button>

          <button
            type="button"
            className="sm"
            aria-pressed={autoFreezeEnabled}
            onClick={() => setAutoFreezeEnabled((v) => !v)}
            title="Toggle 15s idle auto-freeze safety"
          >
            {autoFreezeEnabled ? '⏱ 15s Idle' : '∞ Hold'}
          </button>
        </div>
      </div>

      {/* RPG Sidecar Error Banner (e.g., SIDECAR_NOT_FOUND 503) */}
      {rpgError && (
        <div className="rpg-banner-error" role="alert">
          <strong>RPG Sidecar Unavailable:</strong> {rpgError}
        </div>
      )}

      {/* Phase 2 Determinism HUD Strip when Sidecar Play Mode is Active */}
      {rpgActive && rpgState && (
        <div className="rpg-hud-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span className="pill emerald">
              <span className="dot" /> PLAY MODE · SIDECAR
            </span>
            <span className="pill">Tick #{rpgState.tick}</span>
            <span className="pill" style={{ fontFamily: 'var(--font-mono)' }} title={rpgState.stateHash}>
              Hash {rpgState.stateHash.slice(0, 8)}
            </span>
            {rpgState.hostPackId && <span className="pill sky">Host: {rpgState.hostPackId}</span>}
            {rpgState.playerVitals.hp !== undefined && (
              <span className="pill accent">
                HP {rpgState.playerVitals.hp}
                {rpgState.playerVitals.maxHp !== undefined ? `/${rpgState.playerVitals.maxHp}` : ''}
              </span>
            )}
            {rpgState.playerVitals.stamina !== undefined && (
              <span className="pill">
                STA {rpgState.playerVitals.stamina}
                {rpgState.playerVitals.maxStamina !== undefined
                  ? `/${rpgState.playerVitals.maxStamina}`
                  : ''}
              </span>
            )}
            <span
              className={`pill ${rpgState.packIntake.dropped.length === 0 ? 'emerald' : 'warn'}`}
              title={
                rpgState.packIntake.dropped.length === 0
                  ? 'Zero dropped content-pack keys during sidecar intake'
                  : rpgState.packIntake.dropped.map((d) => `${d.path}: ${d.detail}`).join('\n')
              }
            >
              Intake: {rpgState.packIntake.dropped.length} dropped
            </span>
            <span
              className="pill"
              style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}
              title="Local visible room visual state key for variantAnchors"
            >
              {effectiveVisualKey}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              className="sm"
              disabled={rpgBusy}
              onClick={() => void onSaveRpg()}
              title="Save deterministic engine checkpoint JSON"
            >
              💾 Save JSON
            </button>
          </div>
        </div>
      )}

      {/* Center 16:9 Viewport + HUD Plaques */}
      <div className="stage-center">
        <div className="viewport-frame">
          <canvas
            ref={canvasRef}
            width={1280}
            height={720}
            className="viewport-canvas"
            role="img"
            aria-label={`First-person stage viewport for ${room.name}`}
            style={{ display: isBakedSplatActive ? 'none' : 'block' }}
          />
          {isBakedSplatActive && (
            <canvas
              ref={splatCanvasRef}
              width={1280}
              height={720}
              className="viewport-canvas splat-canvas"
              role="img"
              aria-label={`Interactive WebGL2 3D Gaussian Splat viewport for ${room.name}`}
              onMouseDown={(e) => {
                splatDragRef.current = { dragging: true, lastX: e.clientX, lastY: e.clientY };
              }}
              onMouseMove={(e) => {
                if (!splatDragRef.current.dragging) return;
                const dx = e.clientX - splatDragRef.current.lastX;
                const dy = e.clientY - splatDragRef.current.lastY;
                splatDragRef.current.lastX = e.clientX;
                splatDragRef.current.lastY = e.clientY;
                pendingMouseLookRef.current.yaw -= dx * 0.0045;
                pendingMouseLookRef.current.pitch -= dy * 0.0035;
              }}
              onMouseUp={() => {
                splatDragRef.current.dragging = false;
              }}
              onMouseLeave={() => {
                splatDragRef.current.dragging = false;
              }}
            />
          )}

          {/* Shared Zero-React In-World 3D Doorway Portal Overlay & Transition Curtain */}
          <div ref={portalHostRef} className="portal-overlay-host" />

          {/* Top Viewport HUD */}
          <div className="stage-hud-top">
            <div
              role="status"
              aria-live="polite"
              aria-atomic="false"
              style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}
            >
              {isBakedSplatActive ? (
                <>
                  <span className="hud-badge-dark" style={{ color: '#73b8ff' }}>
                    <span className="dot" aria-hidden="true" />{' '}
                    {splatLoading
                      ? 'LOADING 3DGS SPLAT…'
                      : splatError
                        ? `3DGS ERROR: ${splatError}`
                        : `LIVE 3DGS · ${splatTelemetry?.rendererKind === 'webgl2' ? 'WebGL2' : '2D'} · ${splatTelemetry?.fps ?? 60} FPS · ${((splatTelemetry?.gaussianCount ?? room.neural.bakedSplat?.gaussianCount ?? 0) / 1000).toFixed(1)}k splats · $0.00/s`}
                  </span>
                  {splatTelemetry && (
                    <span
                      className="hud-badge-dark"
                      style={{ color: splatTelemetry.atClampBoundary ? '#f4c663' : '#b4c1d6' }}
                      title="Horizontal distance from spawnPose vs moveRadiusMeters boundary"
                    >
                      Clamp {splatTelemetry.distanceFromSpawn.toFixed(1)}/
                      {splatTelemetry.moveRadiusMeters.toFixed(1)}m
                      {splatTelemetry.atClampBoundary ? ' (Boundary)' : ''}
                    </span>
                  )}
                  {bakedSplat && (() => {
                    const badge = formatLicenseBadge(bakedSplat.provenance);
                    return (
                      <span
                        className="hud-badge-dark"
                        style={{ color: badge.color }}
                        title={badge.title}
                      >
                        {badge.label}
                      </span>
                    );
                  })()}
                  {resolvedSplatPose.source === 'entryPose' && resolvedSplatPose.fromRoomId && (
                    <span
                      className="hud-badge-dark"
                      style={{ color: '#4fd9a2' }}
                      title="Camera initialized from directional entryPoses[fromRoomId]"
                    >
                      Entry Pose ← {resolvedSplatPose.fromRoomId}
                    </span>
                  )}
                </>
              ) : isBakedSplatMode && !room.neural.bakedSplat ? (
                <span className="hud-badge-dark" style={{ color: '#f4c663' }}>
                  <span className="dot" aria-hidden="true" /> NO BAKED SPLAT IN ROOM · FALLBACK STILL ($0.00/s)
                </span>
              ) : (
                <>
                  {mode === 'STILL_FREEZE' && (
                    <span className="hud-badge-dark" style={{ color: '#4fd9a2' }}>
                      <span className="dot" aria-hidden="true" /> FROZEN STAGE · $0.00/s · {wsConnected ? 'WS Ready' : 'Connecting…'}
                    </span>
                  )}
                  {mode === 'WARMING_UP' && (
                    <span className="hud-badge-dark" style={{ color: '#eab054' }}>
                      <span className="dot" aria-hidden="true" /> WARMING UP THRESHOLD…
                    </span>
                  )}
                  {mode === 'LIVE_BURST' && liveInfo && (
                    <span className="hud-badge-dark" style={{ color: '#f4c663' }}>
                      <span className="dot" aria-hidden="true" /> LIVE · {liveInfo.modelId} ({liveInfo.nativeWidth}×
                      {liveInfo.nativeHeight} @ {liveInfo.targetFps}fps ·{' '}
                      {liveInfo.estimatedCostPerSecUsd > 0
                        ? `~$${liveInfo.estimatedCostPerSecUsd.toFixed(2)}/s`
                        : '$0.00/s'}
                      ) · {burstRemainingSec}s
                    </span>
                  )}
                </>
              )}
              {!isBakedSplatMode && resumeHops > 0 && (
                <span
                  className="hud-badge-dark"
                  style={{ color: resumeHops > 2 ? '#ff949c' : '#b4c1d6' }}
                >
                  Continue Gaze Hop #{resumeHops}
                  {resumeHops > 2 ? ' (Reset to Anchor advised)' : ''}
                </span>
              )}
              {!isBakedSplatMode && idleCountdownSec !== null && (
                <span className="hud-badge-dark" style={{ color: '#f4c663' }}>
                  Auto-freezing in {idleCountdownSec}s (Hold W to stay live)
                </span>
              )}
              {impulseBurstActive && (
                <span className="hud-badge-dark" style={{ color: '#73b8ff' }}>
                  ⚡ {impulseBurstActive}
                </span>
              )}
            </div>

            <div style={{ display: 'flex', gap: 6 }}>
              {isBakedSplatActive ? (
                <>
                  {(fromRoomId || connectedExits[0]) && (
                    <button
                      type="button"
                      className="emerald sm"
                      onClick={() => {
                        const renderer = splatRendererRef.current;
                        const srcRoom = fromRoomId ?? connectedExits[0]?.targetId;
                        if (!renderer || !srcRoom) return;
                        void onCaptureEntryPose(room.id, srcRoom, renderer.getCurrentPose());
                      }}
                      title={`Save current 3DGS camera pose as arrival pose when entering from ${fromRoomId ?? connectedExits[0]?.targetId ?? 'neighbor'}`}
                    >
                      📍 Capture Entry Pose ({fromRoomId ?? connectedExits[0]?.targetId})
                    </button>
                  )}
                  <button
                    type="button"
                    className="sm"
                    onClick={() => splatRendererRef.current?.resetCameraToSpawn()}
                    title="Reset 3DGS camera back to spawnPose (hotkey: R)"
                  >
                    <span className="kbd">R</span> Reset Pose
                  </button>
                </>
              ) : isBakedSplatMode ? null : mode === 'LIVE_BURST' ? (
                <button type="button" className="emerald sm" onClick={() => freezeStage('user_freeze')}>
                  <span className="kbd">Space</span> Freeze ($0/s)
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="primary sm"
                    onClick={() => requestStartLiveBurst(true)}
                    disabled={mode === 'WARMING_UP' || !wsConnected}
                  >
                    ▶ Walk Room (
                    {selectedBackend === 'genie-4-cloud'
                      ? `${burstDurationSec}s · ~$${estGenieBurstCost}`
                      : selectedBackend === 'open-source-ws'
                        ? `${burstDurationSec}s · Open-Source`
                        : `${burstDurationSec}s · $0 Stub`}
                    )
                  </button>
                  {resumeHops > 0 && (
                    <button
                      type="button"
                      className="sm"
                      onClick={() => requestStartLiveBurst(false)}
                      disabled={mode === 'WARMING_UP' || !wsConnected}
                    >
                      Continue Gaze
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                className="sm"
                onClick={() => void handlePinFrame('canonical')}
                disabled={pinning || mode === 'WARMING_UP'}
                title="Capture current frame and compress via sharp to <= 44,000 B 1280x720 canonical anchor JPEG"
              >
                {pinning ? 'Pinning…' : '📌 Pin Frame (≤44 KB)'}
              </button>
              {rpgActive && (
                <button
                  type="button"
                  className="sm"
                  onClick={() => void handlePinFrame(`variant:${effectiveVisualKey}`)}
                  disabled={pinning || mode === 'WARMING_UP'}
                  title={`Pin current frame as state variant anchor for ${effectiveVisualKey}`}
                >
                  🏷 Pin State
                </button>
              )}
            </div>
          </div>

          {/* Threshold Crossing Beat Overlay during TTFF Warmup */}
          {mode === 'WARMING_UP' && (
            <div className="transition-overlay" role="status" aria-live="polite">
              <div className="transition-title">{room.name}</div>
              <div className="transition-narration">“{transitionNarration}”</div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${warmupProgress}%` }} />
              </div>
              <div style={{ fontSize: 11, color: '#b4c1d6' }}>
                Seeding via {selectedBackend} ({resolvedAnchor.anchor ? `Anchor: ${resolvedAnchor.tier}` : 'Text Prompt'})…
              </div>
            </div>
          )}

          {/* Dual-Track RPG Subtitle Card */}
          {subtitle && (
            <div className="subtitle-card" role="status" aria-live="polite">
              <div className="subtitle-speaker">{subtitle.speaker}</div>
              <div className="subtitle-text">“{subtitle.text}”</div>
              <div className="subtitle-meta">
                Exact HUD Caption · Impulse {subtitle.burstProgress}/{subtitle.burstTotal} · 2.0s cooldown
              </div>
            </div>
          )}
        </div>

        {/* Always-Active HUD Plaques (Play Mode Sidecar Actions OR Author Mode Plaques) */}
        {rpgActive && rpgState ? (
          <div className="controls-strip">
            <div className="plaque-row">
              <div className="plaque-group">
                <span className="plaque-label">Move</span>
                {groupedRpgActions.move.length === 0 ? (
                  <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>No exits available</span>
                ) : (
                  groupedRpgActions.move.map((chip, idx) => (
                    <button
                      key={`move-${idx}-${chip.label}`}
                      className="sm"
                      disabled={rpgBusy || !chip.available}
                      title={chip.reason ?? `Submit deterministic move (${chip.targetIds?.join(', ') ?? ''})`}
                      onClick={() => void handleRpgChipClick(chip)}
                    >
                      → {chip.label}
                    </button>
                  ))
                )}
              </div>
              <div className="plaque-group">
                <button
                  className="sm"
                  disabled={rpgBusy}
                  onClick={() => void handleRpgAdvanceClick()}
                  title="Advance deterministic simulation by 1 round"
                >
                  ⏭ Advance Tick
                </button>
              </div>
            </div>

            <div className="plaque-row">
              <div className="plaque-group">
                <span className="plaque-label">Interact &amp; Speak</span>
                {groupedRpgActions.interact.map((chip, idx) => (
                  <button
                    key={`int-${idx}-${chip.label}`}
                    className="sm"
                    disabled={rpgBusy || !chip.available}
                    title={chip.reason}
                    onClick={() => void handleRpgChipClick(chip)}
                  >
                    {chip.label}
                  </button>
                ))}
                {groupedRpgActions.combat.map((chip, idx) => (
                  <button
                    key={`cmb-${idx}-${chip.label}`}
                    className="danger sm"
                    disabled={rpgBusy || !chip.available}
                    title={chip.reason}
                    onClick={() => void handleRpgChipClick(chip)}
                  >
                    ⚔ {chip.label}
                  </button>
                ))}
                {groupedRpgActions.other.length > 0 && (
                  <button
                    className="ghost sm"
                    onClick={() => setShowMoreVerbs((v) => !v)}
                    title="Show or hide secondary RPG module verbs"
                  >
                    {showMoreVerbs
                      ? 'Hide Extra Verbs'
                      : `+ ${groupedRpgActions.other.length} More Verbs`}
                  </button>
                )}
                {rpgState.presentEntities.length > 0 && (
                  <span style={{ fontSize: 11, color: 'var(--text-secondary)', marginLeft: 4 }}>
                    Present:{' '}
                    {rpgState.presentEntities
                      .map((e) => (e.hp !== undefined ? `${e.name} (${e.hp} HP)` : e.name))
                      .join(', ')}
                  </span>
                )}
              </div>
              {showMoreVerbs && groupedRpgActions.other.length > 0 && (
                <div className="plaque-group" style={{ width: '100%', paddingTop: 4 }}>
                  <span className="plaque-label">Module Verbs</span>
                  {groupedRpgActions.other.map((chip, idx) => (
                    <button
                      key={`oth-${idx}-${chip.label}`}
                      className="sm"
                      disabled={rpgBusy || !chip.available}
                      title={chip.reason}
                      onClick={() => void handleRpgChipClick(chip)}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="narration-drawer">
              <div className="narration-header">
                <span>Deterministic Narration Log ({rpgState.narrationLog.length})</span>
                <span style={{ color: 'var(--text-muted)' }}>
                  Room cutovers freeze/swap at $0.00 · Live impulses gated at 2.0s
                </span>
              </div>
              <div
                className="narration-entries"
                tabIndex={0}
                role="log"
                aria-live="polite"
                aria-label="Deterministic RPG Narration Log"
              >
                {rpgState.narrationLog.length === 0 ? (
                  <div className="narration-entry system">
                    Session booted in {room.name}. Choose a Move or Interact chip above.
                  </div>
                ) : (
                  [...rpgState.narrationLog].reverse().map((entry) => (
                    <div key={entry.id} className={`narration-entry ${entry.kind}`}>
                      <span className="narration-tick">[T{entry.tick}]</span>
                      {entry.speaker && <strong>{entry.speaker}: </strong>}
                      <span>{entry.text}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="controls-strip">
            <div className="plaque-row">
              <nav className="plaque-group" aria-label="Room Exits">
                <span className="plaque-label">Exits (Active Frozen or Live)</span>
                {connectedExits.length === 0 ? (
                  <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                    No exits linked yet — use “+ Exit” on the left graph.
                  </span>
                ) : (
                  connectedExits.map(({ exit, targetId, targetName }, idx) => (
                    <button
                      type="button"
                      key={exit.id}
                      className="sm"
                      onClick={() => handleExitClick(targetId, exit)}
                      title={`${exit.kind}: ${exit.visualPortalPrompt}`}
                    >
                      <span className="kbd">{idx + 1}</span>
                      {exit.transitionLabel} → {targetName}
                    </button>
                  ))
                )}
              </nav>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                <span className="kbd">WASD</span> Move · <span className="kbd">Arrows</span> Look ·{' '}
                <span className="kbd">Space</span> Walk/Freeze
              </div>
            </div>

            <div className="plaque-row">
              <div className="plaque-group">
                <span className="plaque-label">Room Actions &amp; Cast</span>
                {room.interactables.map((ia) => (
                  <button
                    type="button"
                    key={ia.id}
                    className="sm"
                    onClick={() =>
                      triggerImpulse(
                        ia.name,
                        ia.impulsePrompt ?? `You ${ia.actionLabel ?? 'interact with'} the ${ia.name}.`,
                        'interaction',
                      )
                    }
                  >
                    {ia.actionKey && <span className="kbd">{ia.actionKey.replace('Key', '')}</span>}
                    {ia.actionLabel ?? ia.name}
                  </button>
                ))}
                {room.occupants.map((occ) => (
                  <button
                    type="button"
                    key={occ.id}
                    className="sm"
                    onClick={() =>
                      triggerImpulse(
                        occ.name,
                        occ.greetingDialogue ?? `${occ.name} watches silently from the shadows.`,
                        'npc_speech',
                      )
                    }
                  >
                    💬 {occ.name}
                  </button>
                ))}
                {room.interactables.length === 0 && room.occupants.length === 0 && (
                  <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                    Add interactables or cast members in the right inspector to test impulses.
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Explicit Paid-Spend Confirmation Gate for Genie 4 Premium Cloud */}
      {confirmGenieModal && (
        <div className="modal-backdrop" onClick={() => setConfirmGenieModal(null)}>
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="genie-confirm-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="genie-confirm-modal-title" className="modal-title">
              Confirm Premium Cloud Burst (Genie 4)
            </h2>
            <p style={{ color: 'var(--text-secondary)', marginTop: 0 }}>
              Genie 4 bills at <strong>~$0.1008/sec</strong> on your Google AI Studio credits. This{' '}
              <strong>{burstDurationSec}s</strong> burst reserves up to{' '}
              <strong>~${estGenieBurstCost}</strong> (including the +8 frame flush tail) and cuts
              off automatically via Node WS Relay + SpendGuard.
            </p>
            <div className="modal-actions">
              <button type="button" autoFocus onClick={() => setConfirmGenieModal(null)}>
                Cancel ($0)
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  const cfg = confirmGenieModal;
                  setConfirmGenieModal(null);
                  launchBurstNow(cfg.freshEntry, cfg.narration, true);
                }}
              >
                Start Paid Genie 4 Burst (~${estGenieBurstCost})
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};
