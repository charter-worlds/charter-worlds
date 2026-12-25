// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/hooks/useStageWsSession.ts
// React hook owning the Unified Binary WS Stage Client lifecycle, warmup timer, burst/idle
// freeze timers, subtitle/impulse cooldown gate, and StrictMode-safe disposal.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { LocomotionControl, WorldModelCapabilities } from '../../adapters/world-model-adapter.js';
import {
  ImpulseCooldownGate,
  reconcileImpulseAckSubtitle,
  type StageSubtitleState,
} from '../../shared/rpg-visual-translator.js';
import type { AnchorImageRef, WalkWorldProject } from '../../shared/schema.js';
import type {
  BackendDescriptor,
  ServerStageMessage,
  StageBackendId,
} from '../../shared/stage-protocol.js';
import type { ClientAnchorSlot } from '../api.js';
import type { LocalFoleySynth } from '../foley-synth.js';
import { StageClient } from '../stage-client.js';

export type StageMode = 'STILL_FREEZE' | 'WARMING_UP' | 'LIVE_BURST';

export type ActiveSubtitle = StageSubtitleState;

export interface LiveStreamInfo {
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

export interface SpendSummary {
  cumulativeActualUsd: number;
  maxCumulativeSpendUsd: number;
  rpdToday: number;
  dailyRpdLimit: number;
  sessionCount: number;
}

export interface StageRoomOverride {
  roomId: string;
  fromRoomId?: string;
  roomVisualKey?: string;
  presentEntityIds?: string[];
  hasAnchor?: boolean;
}

export interface UseStageWsSessionOptions {
  csrfToken: string;
  defaultWorkerUrl: string;
  projectId: string;
  roomId: string;
  fromRoomId?: string;
  selectedBackend: StageBackendId;
  effectiveVisualKey: string;
  effectivePresentIds?: string[];
  hasResolvedAnchor: boolean;
  isBakedSplatActive: boolean;
  keysHeldRef: React.MutableRefObject<Set<LocomotionControl>>;
  camRef: React.MutableRefObject<{
    x: number;
    z: number;
    yaw: number;
    pitch: number;
    phase: number;
    stepAccum: number;
  }>;
  foleyRef: React.MutableRefObject<LocalFoleySynth | null>;
  canvasRef: React.MutableRefObject<HTMLCanvasElement | null>;
  splatCanvasRef: React.MutableRefObject<HTMLCanvasElement | null>;
  onPinCanvasFrame(base64DataUrl: string, slot: ClientAnchorSlot): Promise<void>;
  onProjectFromServer(project: WalkWorldProject, toastMsg: string): void;
  onSpendSummaryUpdate(summary: SpendSummary): void;
  onToast(msg: string): void;
}

export function useStageWsSession({
  csrfToken,
  defaultWorkerUrl,
  projectId,
  roomId,
  fromRoomId,
  selectedBackend,
  effectiveVisualKey,
  effectivePresentIds,
  hasResolvedAnchor,
  isBakedSplatActive,
  keysHeldRef,
  camRef,
  foleyRef,
  canvasRef,
  splatCanvasRef,
  onPinCanvasFrame,
  onProjectFromServer,
  onSpendSummaryUpdate,
  onToast,
}: UseStageWsSessionOptions) {
  const stageClientRef = useRef<StageClient | null>(null);
  const liveBitmapRef = useRef<ImageBitmap | null>(null);
  const impulseGateRef = useRef<ImpulseCooldownGate | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const warmupIntervalRef = useRef<number | null>(null);
  const activeViewTargetRef = useRef<{ projectId: string; roomId: string }>({ projectId, roomId });
  activeViewTargetRef.current = { projectId, roomId };
  const streamTargetRef = useRef<{ projectId: string; roomId: string; pending: boolean } | null>(
    null,
  );

  // Keep volatile parent callbacks in a ref so the WS session never churns on re-renders
  const latestCallbacksRef = useRef({
    onPinCanvasFrame,
    onProjectFromServer,
    onSpendSummaryUpdate,
    onToast,
  });
  latestCallbacksRef.current = {
    onPinCanvasFrame,
    onProjectFromServer,
    onSpendSummaryUpdate,
    onToast,
  };

  const [wsConnected, setWsConnected] = useState(false);
  const [backends, setBackends] = useState<BackendDescriptor[]>([]);
  const [workerUrl, setWorkerUrl] = useState<string>(defaultWorkerUrl);
  const [confirmGenieModal, setConfirmGenieModal] = useState<{
    freshEntry: boolean;
    narration?: string;
  } | null>(null);

  const [mode, setMode] = useState<StageMode>('STILL_FREEZE');
  const modeRef = useRef<StageMode>('STILL_FREEZE');
  const setStageMode = useCallback((next: StageMode) => {
    modeRef.current = next;
    setMode(next);
  }, []);
  const [liveInfo, setLiveInfo] = useState<LiveStreamInfo | null>(null);
  const [burstDurationSec, setBurstDurationSec] = useState<number>(30);
  const [burstRemainingSec, setBurstRemainingSec] = useState<number>(30);
  const [ttffMode, setTtffMode] = useState<'dev' | 'rehearsal'>('dev');
  const [warmupProgress, setWarmupProgress] = useState<number>(0);
  const [transitionNarration, setTransitionNarration] = useState<string>('');
  const [autoFreezeEnabled, setAutoFreezeEnabled] = useState<boolean>(true);
  const [idleCountdownSec, setIdleCountdownSec] = useState<number | null>(null);
  const [resumeHops, setResumeHops] = useState<number>(0);
  const [pinning, setPinning] = useState<boolean>(false);
  const [subtitle, setSubtitle] = useState<ActiveSubtitle | null>(null);
  const [impulseBurstActive, setImpulseBurstActive] = useState<string | null>(null);
  const [activeVisualEffect, setActiveVisualEffect] = useState<string | null>(null);
  const [hasServerFrame, setHasServerFrame] = useState<boolean>(false);

  const clearWarmupTimer = useCallback(() => {
    if (warmupIntervalRef.current !== null) {
      window.clearInterval(warmupIntervalRef.current);
      warmupIntervalRef.current = null;
    }
  }, []);

  // Connect Unified Binary WS Stage Client once per csrfToken with StrictMode disposed guard
  useEffect(() => {
    if (!csrfToken) return;
    let disposed = false;
    let impulseClearTimer: number | null = null;

    const client = new StageClient(csrfToken, {
      onConnectionChange(connected) {
        if (disposed) return;
        setWsConnected(connected);
        if (!connected) {
          streamTargetRef.current = null;
          clearWarmupTimer();
          setStageMode('STILL_FREEZE');
          setLiveInfo(null);
        }
      },
      onVideoBitmap(bmp) {
        if (disposed) {
          bmp.close();
          return;
        }
        const st = streamTargetRef.current;
        const cur = activeViewTargetRef.current;
        if (!st || st.projectId !== cur.projectId || st.roomId !== cur.roomId) {
          bmp.close();
          return;
        }
        liveBitmapRef.current?.close();
        liveBitmapRef.current = bmp;
        setHasServerFrame(true);
      },
      onServerMessage(msg: ServerStageMessage) {
        if (disposed) return;
        if (msg.type === 'stage.hello') {
          setBackends(msg.availableBackends);
          setWorkerUrl(msg.defaultWorkerUrl);
          latestCallbacksRef.current.onSpendSummaryUpdate(msg.spendSummary);
        } else if (msg.type === 'stage.warming_up') {
          const st = streamTargetRef.current;
          const cur = activeViewTargetRef.current;
          if (!st || st.projectId !== cur.projectId || st.roomId !== cur.roomId) {
            streamTargetRef.current = null;
            client.send({ type: 'stage.freeze', reason: 'room_exit' });
            return;
          }
          st.pending = false;
          setTransitionNarration(msg.narration);
          setWarmupProgress(6);
          setStageMode('WARMING_UP');
          clearWarmupTimer();
          const startTs = performance.now();
          const est = Math.max(200, msg.estimatedTtffMs);
          warmupIntervalRef.current = window.setInterval(() => {
            if (disposed) return;
            const pct = Math.min(95, ((performance.now() - startTs) / est) * 100);
            setWarmupProgress(pct);
          }, 40);
        } else if (msg.type === 'stage.live') {
          const st = streamTargetRef.current;
          const cur = activeViewTargetRef.current;
          if (!st || st.projectId !== cur.projectId || st.roomId !== cur.roomId) {
            streamTargetRef.current = null;
            client.resetNativeAudio();
            client.send({ type: 'stage.freeze', reason: 'room_exit' });
            return;
          }
          st.pending = false;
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
          setStageMode('LIVE_BURST');
          // Mute local Foley synth automatically if stream delivers native 48 kHz audio (Genie 4)
          if (msg.capabilities.nativeAudioOutput) {
            foleyRef.current?.setMuted(true);
          }
        } else if (msg.type === 'stage.impulse_ack') {
          if (!msg.accepted) {
            latestCallbacksRef.current.onToast(`Impulse skipped (${msg.reason ?? 'cooldown'})`);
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
          if (impulseClearTimer !== null) window.clearTimeout(impulseClearTimer);
          impulseClearTimer = window.setTimeout(() => {
            if (!disposed) setImpulseBurstActive(null);
          }, 1600);
        } else if (msg.type === 'stage.frozen') {
          streamTargetRef.current = null;
          clearWarmupTimer();
          keysHeldRef.current.clear();
          setStageMode('STILL_FREEZE');
          setIdleCountdownSec(null);
          latestCallbacksRef.current.onSpendSummaryUpdate(msg.spendSummary);
          if (msg.receipt.estimatedCostUsd > 0) {
            latestCallbacksRef.current.onToast(
              `Frozen ($0/s). Settled ${msg.receipt.framesEmitted} frames ($${msg.receipt.estimatedCostUsd.toFixed(4)}).`,
            );
          }
        } else if (msg.type === 'stage.pinned') {
          setPinning(false);
          const ref: AnchorImageRef = msg.anchorRef;
          latestCallbacksRef.current.onProjectFromServer(
            msg.project,
            `Pinned lossless ${msg.slot} anchor (${ref.byteLength.toLocaleString()} B · Q${msg.qualityUsed} · 1280×720 JPEG).`,
          );
        } else if (msg.type === 'stage.error') {
          streamTargetRef.current = null;
          clearWarmupTimer();
          setPinning(false);
          setStageMode('STILL_FREEZE');
          latestCallbacksRef.current.onToast(`Stage error [${msg.code}]: ${msg.message}`);
        }
      },
    });

    stageClientRef.current = client;
    client.connect();

    return () => {
      disposed = true;
      clearWarmupTimer();
      if (impulseClearTimer !== null) {
        window.clearTimeout(impulseClearTimer);
        impulseClearTimer = null;
      }
      client.dispose();
      if (stageClientRef.current === client) {
        stageClientRef.current = null;
      }
      liveBitmapRef.current?.close();
      liveBitmapRef.current = null;
    };
  }, [clearWarmupTimer, csrfToken, foleyRef, keysHeldRef, setStageMode]);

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

  const freezeStage = useCallback(
    (reason: 'user_freeze' | 'room_exit' | 'idle_timeout' = 'user_freeze') => {
      streamTargetRef.current = null;
      clearWarmupTimer();
      keysHeldRef.current.clear();
      impulseGateRef.current?.clear();
      stageClientRef.current?.resetNativeAudio();
      stageClientRef.current?.send({ type: 'stage.freeze', reason });
      setStageMode('STILL_FREEZE');
      setIdleCountdownSec(null);
    },
    [clearWarmupTimer, keysHeldRef, setStageMode],
  );

  // Stop any active/warming/pending stream and reset live bitmap & transient HUD state on room/project switch
  useEffect(() => {
    const st = streamTargetRef.current;
    const targetMismatch = st !== null && (st.projectId !== projectId || st.roomId !== roomId);
    if (targetMismatch || (modeRef.current !== 'STILL_FREEZE' && st === null)) {
      freezeStage('room_exit');
    } else if (st === null) {
      clearWarmupTimer();
      keysHeldRef.current.clear();
      impulseGateRef.current?.clear();
    }
    camRef.current = { x: 0, z: 0, yaw: 0, pitch: 0, phase: 0, stepAccum: 0 };
    liveBitmapRef.current?.close();
    liveBitmapRef.current = null;
    setLiveInfo(null);
    setHasServerFrame(false);
    setWarmupProgress(0);
    setTransitionNarration('');
    setConfirmGenieModal(null);
    setResumeHops(0);
    setActiveVisualEffect(null);
    setSubtitle(null);
    setIdleCountdownSec(null);
  }, [camRef, clearWarmupTimer, freezeStage, keysHeldRef, projectId, roomId]);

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

  const launchBurstNow = useCallback(
    (
      freshEntry: boolean,
      narrationOverride?: string,
      confirmPaidSpend?: boolean,
      roomOverride?: StageRoomOverride,
    ) => {
      if (!wsConnected) {
        latestCallbacksRef.current.onToast('Stage WebSocket is still connecting to 127.0.0.1…');
        return;
      }
      if (freshEntry) {
        camRef.current = { x: 0, z: 0, yaw: 0, pitch: 0, phase: 0, stepAccum: 0 };
        setResumeHops(0);
      } else {
        setResumeHops((h) => h + 1);
      }
      foleyRef.current?.playThresholdLatch();
      const targetRoomId = roomOverride?.roomId ?? roomId;
      const targetFromRoomId = roomOverride ? roomOverride.fromRoomId : fromRoomId;
      const targetVisualKey = roomOverride?.roomVisualKey ?? effectiveVisualKey;
      const targetPresentIds = roomOverride ? roomOverride.presentEntityIds : effectivePresentIds;
      const targetHasAnchor =
        roomOverride?.hasAnchor !== undefined ? roomOverride.hasAnchor : hasResolvedAnchor;
      streamTargetRef.current = {
        projectId,
        roomId: targetRoomId,
        pending: true,
      };
      stageClientRef.current?.send({
        type: 'stage.start',
        projectId,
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
      camRef,
      effectivePresentIds,
      effectiveVisualKey,
      foleyRef,
      fromRoomId,
      hasResolvedAnchor,
      projectId,
      roomId,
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

  const handlePinFrame = useCallback(
    async (slot: ClientAnchorSlot) => {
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
        await latestCallbacksRef.current.onPinCanvasFrame(dataUrl, slot);
        setPinning(false);
      } catch {
        setPinning(false);
      }
    },
    [canvasRef, hasServerFrame, isBakedSplatActive, liveInfo, pinning, splatCanvasRef],
  );

  const sendControl = useCallback((control: LocomotionControl, state: 'down' | 'up') => {
    stageClientRef.current?.send({ type: 'stage.control', control, state });
  }, []);

  const setNativeAudioMuted = useCallback((muted: boolean) => {
    stageClientRef.current?.setNativeAudioMuted(muted);
  }, []);

  return {
    wsConnected,
    backends,
    workerUrl,
    setWorkerUrl,
    confirmGenieModal,
    setConfirmGenieModal,
    mode,
    liveInfo,
    burstDurationSec,
    setBurstDurationSec,
    burstRemainingSec,
    ttffMode,
    setTtffMode,
    warmupProgress,
    transitionNarration,
    autoFreezeEnabled,
    setAutoFreezeEnabled,
    idleCountdownSec,
    setIdleCountdownSec,
    resumeHops,
    pinning,
    subtitle,
    setSubtitle,
    impulseBurstActive,
    activeVisualEffect,
    liveBitmapRef,
    impulseGateRef,
    lastActivityRef,
    freezeStage,
    launchBurstNow,
    requestStartLiveBurst,
    triggerImpulse,
    handlePinFrame,
    sendControl,
    setNativeAudioMuted,
  };
}
