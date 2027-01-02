// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/WalkableStage.tsx
// Center Pane: 16:9 First-Person Walkable Stage connected to Unified Binary WS Stage Relay
// (ws://127.0.0.1:4310/api/stage) across Stub ($0), Open-Source WS Worker (Zing-0.5 / Iris-5B
// via Colab SSH tunnel or WSL2 5090, $0), Baked 3DGS Splat (60-120 FPS), and optional Genie 4 Cloud.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LocomotionControl } from '../../adapters/world-model-adapter.js';
import {
  getAuthoredDefaultVisualKey,
  resolveRoomAnchor,
} from '../../shared/anchor-resolver.js';
import { getArtStylePreset, type GrainOverlayKind } from '../../shared/art-presets.js';
import { matchesCharShortcut, type SingleKeyShortcutMode } from '../../shared/player-state.js';
import type {
  RpgAvailableActionChip,
  RpgSessionState,
  RpgVisualBeat,
} from '../../shared/rpg-types.js';
import {
  isNonCommercialAsset,
  type ExitEdge,
  type RoomNode,
  type SpdxAssetLicense,
  type WalkWorldProject,
} from '../../shared/schema.js';
import type { SplatSpawnPose } from '../../shared/splat-math.js';
import type { StageBackendId } from '../../shared/stage-protocol.js';
import { anchorImageUrl, type ClientAnchorSlot, type StudioRpgLoadMismatch } from '../api.js';
import { LocalFoleySynth } from '../foley-synth.js';
import { VoiceStemPlayer } from '../../player/voice-stem-player.js';
import { useBakedSplatViewport } from '../hooks/useBakedSplatViewport.js';
import { useStageWsSession, type SpendSummary } from '../hooks/useStageWsSession.js';
import { PaidSpendModal } from './stage/PaidSpendModal.js';
import {
  RpgControlsPanel,
  RpgErrorAndHudStrip,
  StageSubtitleCard,
} from './stage/RpgHudPanel.js';
import { StageToolbar } from './stage/StageToolbar.js';
import { StudioDialogueDrawer } from './stage/StudioDialogueDrawer.js';
import { StudioEncounterHud } from './stage/StudioEncounterHud.js';
import { StudioRpgDrawers, type StudioRpgDrawerKind } from './stage/StudioRpgDrawers.js';

function formatLicenseBadge(prov: {
  license: SpdxAssetLicense;
  commercialUseAllowed: boolean;
}): { label: string; color: string; title: string } {
  if (isNonCommercialAsset(prov)) {
    return {
      label: `NC (${prov.license})`,
      color: '#f4c663',
      title: `Non-commercial license (${prov.license}): excluded or rejected under --commercial-only bundle export`,
    };
  }
  if (prov.license === 'PROPRIETARY') {
    return {
      label: 'Proprietary',
      color: '#73b8ff',
      title: 'Proprietary hosted provider terms (paid terms)',
    };
  }
  return {
    label: `Commercial (${prov.license})`,
    color: '#4fd9a2',
    title: `Permissive license (${prov.license}) cleared for commercial bundle export`,
  };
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
  shortcutMode?: SingleKeyShortcutMode;
  onStartRpg(): Promise<void>;
  onStopRpg(): Promise<void>;
  onSubmitRpgAction(
    chip: RpgAvailableActionChip,
    nativeAudioOutput: boolean,
  ): Promise<RpgVisualBeat | null>;
  onAdvanceRpg(nativeAudioOutput: boolean): Promise<RpgVisualBeat | null>;
  onSaveRpg(): Promise<void>;
  onFetchRpgSave?(): Promise<{ serialized: string; clipboardCode?: string; tick: number } | null>;
  onLoadRpg?(body: {
    rawJson?: string;
    clipboardCode?: string;
    migrate?: boolean;
  }): Promise<{ ok: boolean; mismatch?: StudioRpgLoadMismatch; message?: string }>;
  onNavigateRoom(targetRoomId: string, viaExit?: ExitEdge): void;
  onCaptureEntryPose(roomId: string, fromRoomId: string, pose: SplatSpawnPose): Promise<void>;
  onRegisterSplatPoseReader?(reader: (() => SplatSpawnPose | null) | null): void;
  onPinCanvasFrame(base64DataUrl: string, slot: ClientAnchorSlot): Promise<void>;
  onProjectFromServer(project: WalkWorldProject, toastMsg: string): void;
  onSpendSummaryUpdate(summary: SpendSummary): void;
  onToast(msg: string): void;
  onModalOpenChange?(open: boolean): void;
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
  shortcutMode = 'single',
  onStartRpg,
  onStopRpg,
  onSubmitRpgAction,
  onAdvanceRpg,
  onSaveRpg,
  onFetchRpgSave,
  onLoadRpg,
  onNavigateRoom,
  onCaptureEntryPose,
  onRegisterSplatPoseReader,
  onPinCanvasFrame,
  onProjectFromServer,
  onSpendSummaryUpdate,
  onToast,
  onModalOpenChange,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const splatCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportFrameRef = useRef<HTMLDivElement | null>(null);
  const foleyRef = useRef<LocalFoleySynth | null>(null);
  const voicePlayerRef = useRef<VoiceStemPlayer | null>(null);
  const dialogueOpenRef = useRef<boolean>(false);
  const anchorImgRef = useRef<HTMLImageElement | null>(null);
  const keysHeldRef = useRef<Set<LocomotionControl>>(new Set());
  // Camera state for Stub parallax when backendId === 'stub'
  const camRef = useRef({ x: 0, z: 0, yaw: 0, pitch: 0, phase: 0, stepAccum: 0 });

  const [selectedBackend, setSelectedBackend] = useState<StageBackendId>('stub');
  const [foleyMuted, setFoleyMuted] = useState<boolean>(true);
  const [voiceSpeaking, setVoiceSpeaking] = useState<boolean>(false);
  const [anchorLoadedTick, setAnchorLoadedTick] = useState<number>(0);
  const [studioRpgDrawer, setStudioRpgDrawer] = useState<StudioRpgDrawerKind>('none');

  const itemNamesById = useMemo(() => {
    const out: Record<string, string> = {};
    for (const item of project.rpg?.items ?? []) {
      out[item.id] = item.name;
    }
    return out;
  }, [project.rpg?.items]);

  const isBakedSplatMode = selectedBackend === 'baked-splat-3d';
  const bakedSplat = room.neural.bakedSplat;
  const isBakedSplatActive = isBakedSplatMode && Boolean(bakedSplat);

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

  // Procedural $0 local WebAudio Foley synth + lazy VoiceStemPlayer sharing outputMuteGain & duckGain
  useEffect(() => {
    const foley = new LocalFoleySynth();
    foleyRef.current = foley;
    const vp = new VoiceStemPlayer({
      stems: project.rpg?.voiceStems ?? [],
      resolveAssetUrl: (relPath) =>
        `/api/projects/${encodeURIComponent(project.id)}/${relPath.replace(/^\.?\//, '')}`,
      audioBus: foley,
      mountParent: viewportFrameRef.current,
      isDialogueDrawerOpen: () => dialogueOpenRef.current,
      onStateChange: (st) => setVoiceSpeaking(st.speaking),
    });
    voicePlayerRef.current = vp;
    return () => {
      vp.dispose();
      voicePlayerRef.current = null;
      foley.dispose();
      foleyRef.current = null;
    };
    // Re-bind cleanly only when active project ID changes; stems refresh via updateStems below
  }, [project.id]);

  useEffect(() => {
    voicePlayerRef.current?.updateStems(project.rpg?.voiceStems ?? []);
  }, [project.rpg?.voiceStems]);

  const activeDialogueView = rpgState?.active ? (rpgState.activeDialogue ?? null) : null;
  dialogueOpenRef.current = Boolean(activeDialogueView);

  const [dismissedEncounterKey, setDismissedEncounterKey] = useState<string | null>(null);
  const rawEncounter = rpgState?.active ? (rpgState.activeEncounter ?? null) : null;
  const encounterKey = rawEncounter
    ? `${rawEncounter.roomId}:${rawEncounter.round}:${rawEncounter.outcome}:${rawEncounter.active ? '1' : '0'}`
    : null;
  const visibleEncounter =
    rawEncounter &&
    (rawEncounter.active ||
      rawEncounter.outcome === 'defeat' ||
      ((rawEncounter.outcome === 'victory' || rawEncounter.outcome === 'pacified') &&
        encounterKey !== dismissedEncounterKey))
      ? rawEncounter
      : null;

  const activeSpeakerAttitude =
    activeDialogueView?.speakerId && rpgState?.npcAttitudes
      ? (rpgState.npcAttitudes[activeDialogueView.speakerId] ?? null)
      : null;
  const canConfrontActiveSpeaker = Boolean(
    activeDialogueView?.speakerId &&
      rpgState?.presentEntities.some(
        (e) =>
          e.id === activeDialogueView.speakerId &&
          !e.defeated &&
          !e.pacified &&
          (e.tags.includes('hostile') || e.tags.includes('enemy')),
      ),
  );
  const studioEncounterConsumables = useMemo(
    () => (rpgState?.inventoryView ?? []).filter((item) => Boolean(item.usable?.canUseHere)),
    [rpgState?.inventoryView],
  );

  useEffect(() => {
    const vp = voicePlayerRef.current;
    if (!vp) return;
    if (activeDialogueView?.voiceCueId && vp.hasStem(activeDialogueView.voiceCueId)) {
      vp.hideCaptionPill();
      void vp.playStem(activeDialogueView.voiceCueId);
    } else {
      vp.stop();
    }
  }, [activeDialogueView?.dialogueId, activeDialogueView?.nodeId, activeDialogueView?.voiceCueId]);

  useEffect(() => {
    voicePlayerRef.current?.stop();
  }, [room.id]);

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

  const wsSession = useStageWsSession({
    csrfToken,
    defaultWorkerUrl,
    projectId: project.id,
    roomId: room.id,
    fromRoomId,
    selectedBackend,
    effectiveVisualKey,
    effectivePresentIds,
    hasResolvedAnchor: Boolean(resolvedAnchor.anchor),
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
  });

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

  const handleVisualBeat = useCallback(
    (beat: RpgVisualBeat | null) => {
      if (!beat) return;
      if (beat.subtitle) {
        wsSession.setSubtitle({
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
        wsSession.impulseGateRef.current?.clear();
        const wasLive = wsSession.mode === 'LIVE_BURST';
        if (wasLive) wsSession.freezeStage('room_exit');
        if (wasLive && selectedBackend !== 'genie-4-cloud') {
          window.setTimeout(() => {
            wsSession.launchBurstNow(true, undefined, false, {
              roomId: beat.toRoomId,
              fromRoomId: beat.fromRoomId,
              roomVisualKey: beat.roomVisualKey,
              hasAnchor: Boolean(beat.resolvedAnchor.anchor),
            });
          }, 80);
        }
        return;
      }
      if (beat.impulseText && wsSession.mode === 'LIVE_BURST') {
        wsSession.lastActivityRef.current = Date.now();
        wsSession.impulseGateRef.current?.enqueue(beat.impulseKind, beat.impulseText);
      }
    },
    [selectedBackend, wsSession],
  );

  const handleRpgChipClick = useCallback(
    async (chip: RpgAvailableActionChip) => {
      const nativeAudio = Boolean(
        wsSession.liveInfo?.capabilities.nativeAudioOutput && wsSession.mode === 'LIVE_BURST',
      );
      const beat = await onSubmitRpgAction(chip, nativeAudio);
      handleVisualBeat(beat);
    },
    [handleVisualBeat, onSubmitRpgAction, wsSession.liveInfo?.capabilities.nativeAudioOutput, wsSession.mode],
  );

  const handleRpgAdvanceClick = useCallback(async () => {
    const nativeAudio = Boolean(
      wsSession.liveInfo?.capabilities.nativeAudioOutput && wsSession.mode === 'LIVE_BURST',
    );
    const beat = await onAdvanceRpg(nativeAudio);
    handleVisualBeat(beat);
  }, [handleVisualBeat, onAdvanceRpg, wsSession.liveInfo?.capabilities.nativeAudioOutput, wsSession.mode]);

  const handleExitClick = useCallback(
    (targetId: string, exit: ExitEdge) => {
      const wasLive = wsSession.mode === 'LIVE_BURST';
      if (wasLive) wsSession.freezeStage('room_exit');
      foleyRef.current?.playThresholdLatch();
      onNavigateRoom(targetId, exit);
      if (wasLive && selectedBackend !== 'genie-4-cloud') {
        window.setTimeout(() => {
          wsSession.launchBurstNow(true, exit.transitionNarration, false, {
            roomId: targetId,
            fromRoomId: room.id,
          });
        }, 60);
      }
    },
    [onNavigateRoom, room.id, selectedBackend, wsSession],
  );

  const handleRpgPortalClick = useCallback(
    (targetRoomId: string) => {
      void handleRpgChipClick({
        verb: 'move',
        label: targetRoomId,
        group: 'move',
        targetIds: [targetRoomId],
        available: true,
      });
    },
    [handleRpgChipClick],
  );

  const handleRpgHotspotClick = useCallback(
    (interactableId: string) => {
      void handleRpgChipClick({
        verb: 'inspect',
        label: interactableId,
        group: 'interact',
        targetIds: [interactableId],
        available: true,
      });
    },
    [handleRpgChipClick],
  );

  const handleRpgOccupantClick = useCallback(
    (occupantId: string) => {
      void handleRpgChipClick({
        verb: 'speak',
        label: occupantId,
        group: 'interact',
        targetIds: [occupantId],
        available: true,
      });
    },
    [handleRpgChipClick],
  );

  const splatViewport = useBakedSplatViewport({
    project,
    room,
    fromRoomId,
    isBakedSplatActive,
    connectedExits,
    rpgActive,
    rpgGlobals: rpgState?.globals,
    keysHeldRef,
    foleyRef,
    splatCanvasRef,
    onNavigateRoom,
    onHandleExitClick: handleExitClick,
    onRpgPortalClick: handleRpgPortalClick,
    onRpgHotspotClick: handleRpgHotspotClick,
    onRpgOccupantClick: handleRpgOccupantClick,
    onRegisterSplatPoseReader,
    onToast,
  });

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
      if (e.key === 'Escape' && wsSession.confirmGenieModal) {
        e.preventDefault();
        wsSession.setConfirmGenieModal(null);
        return;
      }

      if (wsSession.confirmGenieModal || document.querySelector('[role="dialog"]')) return;
      if (isTyping(e.target)) return;
      if (e.ctrlKey || e.metaKey) return;

      if (e.code === 'Space' && !e.altKey) {
        if (isBakedSplatActive || isInteractiveElement(e.target)) return;
        e.preventDefault();
        if (wsSession.mode === 'LIVE_BURST') wsSession.freezeStage('user_freeze');
        else if (wsSession.mode === 'STILL_FREEZE') wsSession.requestStartLiveBurst(false);
        return;
      }

      if (!e.altKey && /^Arrow(Up|Down|Left|Right)$/.test(e.code)) {
        const control = KEY_TO_CONTROL[e.code];
        if (control && (wsSession.mode === 'LIVE_BURST' || isBakedSplatActive)) {
          e.preventDefault();
          if (!keysHeldRef.current.has(control)) {
            keysHeldRef.current.add(control);
            if (wsSession.mode === 'LIVE_BURST') {
              wsSession.sendControl(control, 'down');
            }
          }
          wsSession.lastActivityRef.current = Date.now();
          wsSession.setIdleCountdownSec(null);
        }
        return;
      }

      if (!matchesCharShortcut(e, shortcutMode)) return;

      if (e.code === 'KeyR' && isBakedSplatActive && !e.shiftKey) {
        e.preventDefault();
        splatViewport.resetCameraToSpawn();
        return;
      }

      if (!rpgActive && e.key >= '1' && e.key <= '9') {
        const choice = connectedExits[Number(e.key) - 1];
        if (choice) {
          e.preventDefault();
          handleExitClick(choice.targetId, choice.exit);
          return;
        }
      }

      if (!rpgActive && (e.code === 'KeyE' || e.code === 'KeyQ' || e.code === 'KeyR')) {
        const ia = room.interactables.find((i) => i.actionKey === e.code);
        if (ia) {
          e.preventDefault();
          wsSession.triggerImpulse(
            ia.name,
            ia.impulsePrompt ?? `You ${ia.actionLabel ?? 'interact with'} the ${ia.name}.`,
            'interaction',
          );
          return;
        }
      }

      const control = KEY_TO_CONTROL[e.code];
      if (control && (wsSession.mode === 'LIVE_BURST' || isBakedSplatActive)) {
        e.preventDefault();
        if (!keysHeldRef.current.has(control)) {
          keysHeldRef.current.add(control);
          if (wsSession.mode === 'LIVE_BURST') {
            wsSession.sendControl(control, 'down');
          }
        }
        wsSession.lastActivityRef.current = Date.now();
        wsSession.setIdleCountdownSec(null);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const control = KEY_TO_CONTROL[e.code];
      if (control && keysHeldRef.current.has(control)) {
        keysHeldRef.current.delete(control);
        if (wsSession.mode === 'LIVE_BURST') {
          wsSession.sendControl(control, 'up');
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
    connectedExits,
    handleExitClick,
    isBakedSplatActive,
    room.interactables,
    rpgActive,
    shortcutMode,
    splatViewport.resetCameraToSpawn,
    wsSession,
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
      const minInterval = wsSession.mode === 'LIVE_BURST' ? 1000 / 24 : 1000 / 8;
      if (ts - lastDrawMs < minInterval) return;
      const dt = Math.min(0.1, (ts - lastDrawMs) / 1000 || 0.042);
      lastDrawMs = ts;

      const cam = camRef.current;
      const isStubParallax =
        wsSession.mode === 'LIVE_BURST' &&
        (!wsSession.liveInfo || wsSession.liveInfo.backendId === 'stub');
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
      const liveBmp = wsSession.liveBitmapRef.current;
      const anchorImg = anchorImgRef.current;

      // Priority 1: Live binary JPEG stream from Open-Source WS Worker or Genie 4 (verbatim center-cover!)
      if (liveBmp && wsSession.liveInfo && wsSession.liveInfo.backendId !== 'stub') {
        drawCenterCover(ctx, liveBmp, W, H, 1.0, 0, 0);
      } else if (anchorImg && anchorImg.complete && anchorImg.naturalWidth > 0) {
        // Priority 2: Room's pinned canonical anchor (with subtle Stub WASD parallax when walking)
        const zoom =
          1.0 + Math.max(0, cam.z) * 0.14 + (wsSession.mode === 'STILL_FREEZE' ? 0.015 : 0.04);
        drawCenterCover(
          ctx,
          anchorImg,
          W,
          H,
          zoom,
          -(cam.x * 38 + cam.yaw * 110),
          -cam.pitch * 90 + bobY,
        );
        if (wsSession.activeVisualEffect) {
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
        ctx.fillStyle = wsSession.activeVisualEffect
          ? 'rgba(244, 189, 98, 0.22)'
          : 'rgba(224, 160, 69, 0.1)';
        ctx.strokeStyle = 'rgba(224, 160, 69, 0.65)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.roundRect(vpX - archW / 2, vpY - archH * 0.45, archW, archH, [
          archW / 2,
          archW / 2,
          4,
          4,
        ]);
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

      if (wsSession.mode === 'LIVE_BURST') {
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
  }, [
    anchorLoadedTick,
    grainMode,
    room,
    wsSession.activeVisualEffect,
    wsSession.liveBitmapRef,
    wsSession.liveInfo,
    wsSession.mode,
  ]);

  const toggleFoley = () => {
    const next = !foleyMuted;
    setFoleyMuted(next);
    foleyRef.current?.setMuted(next);
    wsSession.setNativeAudioMuted(next);
  };

  const estGenieBurstCost = (wsSession.burstDurationSec * 0.1008 + 0.0336).toFixed(2);
  const genieBackendMeta = wsSession.backends.find((b) => b.id === 'genie-4-cloud');
  const genieReady = genieBackendMeta ? genieBackendMeta.available : genie4Configured;
  const paidSpendModalOpen = Boolean(wsSession.confirmGenieModal);
  const anyStageViewportModalOpen = Boolean(
    (rpgActive && rpgState?.activeDialogue) ||
      visibleEncounter ||
      (rpgActive &&
        !rpgState?.activeDialogue &&
        !visibleEncounter &&
        (studioRpgDrawer !== 'none' || Boolean(rpgState?.activeHotspotPrompt))),
  );
  const anyStageModalOpen = anyStageViewportModalOpen || paidSpendModalOpen;

  useEffect(() => {
    onModalOpenChange?.(anyStageModalOpen);
  }, [anyStageModalOpen, onModalOpenChange]);

  useEffect(() => {
    return () => {
      onModalOpenChange?.(false);
    };
  }, [onModalOpenChange]);

  return (
    <main id="studio-main-stage" tabIndex={-1} className="stage-pane" aria-label="Walkable Stage">
      <StageToolbar
        room={room}
        district={district}
        resolvedAnchor={resolvedAnchor}
        isBakedSplatMode={isBakedSplatMode}
        mode={wsSession.mode}
        rpgActive={rpgActive}
        rpgBusy={rpgBusy}
        selectedBackend={selectedBackend}
        genieReady={genieReady}
        workerUrl={wsSession.workerUrl}
        burstDurationSec={wsSession.burstDurationSec}
        ttffMode={wsSession.ttffMode}
        grainMode={grainMode}
        foleyMuted={foleyMuted}
        autoFreezeEnabled={wsSession.autoFreezeEnabled}
        inert={anyStageModalOpen}
        onStartRpg={onStartRpg}
        onStopRpg={onStopRpg}
        onSelectBackend={setSelectedBackend}
        onChangeWorkerUrl={wsSession.setWorkerUrl}
        onChangeBurstDuration={wsSession.setBurstDurationSec}
        onChangeTtffMode={wsSession.setTtffMode}
        onChangeGrainMode={setGrainMode}
        onToggleFoley={toggleFoley}
        onToggleAutoFreeze={() => wsSession.setAutoFreezeEnabled((v) => !v)}
      />

      <RpgErrorAndHudStrip
        rpgError={rpgError}
        rpgActive={rpgActive}
        rpgState={rpgState}
        rpgBusy={rpgBusy}
        effectiveVisualKey={effectiveVisualKey}
        inert={anyStageModalOpen}
        onSaveRpg={onSaveRpg}
        onOpenBag={() => setStudioRpgDrawer((cur) => (cur === 'bag' ? 'none' : 'bag'))}
        onOpenQuests={() => setStudioRpgDrawer((cur) => (cur === 'quests' ? 'none' : 'quests'))}
        onOpenSaves={() => setStudioRpgDrawer((cur) => (cur === 'saves' ? 'none' : 'saves'))}
      />

      {/* Center 16:9 Viewport + HUD Plaques */}
      <div className="stage-center" inert={paidSpendModalOpen}>
        <div className="viewport-frame" ref={viewportFrameRef}>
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
              onMouseDown={splatViewport.handleMouseDown}
              onMouseMove={splatViewport.handleMouseMove}
              onMouseUp={splatViewport.handleMouseUpOrLeave}
              onMouseLeave={splatViewport.handleMouseUpOrLeave}
            />
          )}

          {/* Shared Zero-React In-World 3D Doorway Portal Overlay & Transition Curtain */}
          <div
            ref={splatViewport.portalHostRef}
            className="portal-overlay-host"
            inert={anyStageModalOpen}
          />

          {/* Top Viewport HUD */}
          <div className="stage-hud-top" inert={anyStageModalOpen}>
            <div
              className="stage-hud-status"
              role="status"
              aria-live="polite"
              aria-atomic="false"
            >
              {isBakedSplatActive ? (
                <>
                  <span className="hud-badge-dark" style={{ color: '#73b8ff' }}>
                    <span className="dot" aria-hidden="true" />{' '}
                    {splatViewport.splatLoading
                      ? 'LOADING 3DGS SPLAT…'
                      : splatViewport.splatError
                        ? `3DGS ERROR: ${splatViewport.splatError}`
                        : `LIVE 3DGS · ${splatViewport.splatTelemetry?.rendererKind === 'webgl2' ? 'WebGL2' : '2D'} · ${splatViewport.splatTelemetry?.fps ?? 60} FPS · ${((splatViewport.splatTelemetry?.gaussianCount ?? bakedSplat?.gaussianCount ?? 0) / 1000).toFixed(1)}k splats · $0.00/s`}
                  </span>
                  {splatViewport.splatTelemetry && (
                    <span
                      className="hud-badge-dark"
                      style={{
                        color: splatViewport.splatTelemetry.atClampBoundary ? '#f4c663' : '#b4c1d6',
                      }}
                      title="Horizontal distance from spawnPose vs moveRadiusMeters boundary"
                    >
                      Clamp {splatViewport.splatTelemetry.distanceFromSpawn.toFixed(1)}/
                      {splatViewport.splatTelemetry.moveRadiusMeters.toFixed(1)}m
                      {splatViewport.splatTelemetry.atClampBoundary ? ' (Boundary)' : ''}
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
                  {splatViewport.resolvedSplatPose.source === 'entryPose' &&
                    splatViewport.resolvedSplatPose.fromRoomId && (
                      <span
                        className="hud-badge-dark"
                        style={{ color: '#4fd9a2' }}
                        title="Camera initialized from directional entryPoses[fromRoomId]"
                      >
                        Entry Pose ← {splatViewport.resolvedSplatPose.fromRoomId}
                      </span>
                    )}
                </>
              ) : isBakedSplatMode && !bakedSplat ? (
                <span className="hud-badge-dark" style={{ color: '#f4c663' }}>
                  <span className="dot" aria-hidden="true" /> NO BAKED SPLAT IN ROOM · FALLBACK STILL ($0.00/s)
                </span>
              ) : (
                <>
                  {wsSession.mode === 'STILL_FREEZE' && (
                    <span className="hud-badge-dark" style={{ color: '#4fd9a2' }}>
                      <span className="dot" aria-hidden="true" /> FROZEN STAGE · $0.00/s ·{' '}
                      {wsSession.wsConnected ? 'WS Ready' : 'Connecting…'}
                    </span>
                  )}
                  {wsSession.mode === 'WARMING_UP' && (
                    <span className="hud-badge-dark" style={{ color: '#eab054' }}>
                      <span className="dot" aria-hidden="true" /> WARMING UP THRESHOLD…
                    </span>
                  )}
                  {wsSession.mode === 'LIVE_BURST' && wsSession.liveInfo && (
                    <span className="hud-badge-dark" style={{ color: '#f4c663' }}>
                      <span className="dot" aria-hidden="true" /> LIVE · {wsSession.liveInfo.modelId} (
                      {wsSession.liveInfo.nativeWidth}×{wsSession.liveInfo.nativeHeight} @{' '}
                      {wsSession.liveInfo.targetFps}fps ·{' '}
                      {wsSession.liveInfo.estimatedCostPerSecUsd > 0
                        ? `~$${wsSession.liveInfo.estimatedCostPerSecUsd.toFixed(2)}/s`
                        : '$0.00/s'}
                      ) · {wsSession.burstRemainingSec}s
                    </span>
                  )}
                </>
              )}
              {!isBakedSplatMode && wsSession.resumeHops > 0 && (
                <span
                  className="hud-badge-dark"
                  style={{ color: wsSession.resumeHops > 2 ? '#ff949c' : '#b4c1d6' }}
                >
                  Continue Gaze Hop #{wsSession.resumeHops}
                  {wsSession.resumeHops > 2 ? ' (Reset to Anchor advised)' : ''}
                </span>
              )}
              {!isBakedSplatMode && wsSession.idleCountdownSec !== null && (
                <span className="hud-badge-dark" style={{ color: '#f4c663' }}>
                  Auto-freezing in {wsSession.idleCountdownSec}s (Hold W to stay live)
                </span>
              )}
              {wsSession.impulseBurstActive && (
                <span className="hud-badge-dark" style={{ color: '#73b8ff' }}>
                  ⚡ {wsSession.impulseBurstActive}
                </span>
              )}
            </div>

            <div className="stage-hud-actions">
              {isBakedSplatActive ? (
                <>
                  {(fromRoomId || connectedExits[0]) && (
                    <button
                      type="button"
                      className="emerald sm"
                      onClick={() => {
                        const pose = splatViewport.getCurrentPose();
                        const srcRoom = fromRoomId ?? connectedExits[0]?.targetId;
                        if (!pose || !srcRoom) return;
                        void onCaptureEntryPose(room.id, srcRoom, pose);
                      }}
                      title={`Save current 3DGS camera pose as arrival pose when entering from ${fromRoomId ?? connectedExits[0]?.targetId ?? 'neighbor'}`}
                    >
                      📍 Capture Entry Pose ({fromRoomId ?? connectedExits[0]?.targetId})
                    </button>
                  )}
                  <button
                    type="button"
                    className="sm"
                    onClick={splatViewport.resetCameraToSpawn}
                    title="Reset 3DGS camera back to spawnPose (hotkey: R)"
                  >
                    <span className="kbd">R</span> Reset Pose
                  </button>
                </>
              ) : isBakedSplatMode ? null : wsSession.mode === 'LIVE_BURST' ? (
                <button
                  type="button"
                  className="emerald sm"
                  onClick={() => wsSession.freezeStage('user_freeze')}
                >
                  <span className="kbd">Space</span> Freeze ($0/s)
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="primary sm"
                    onClick={() => wsSession.requestStartLiveBurst(true)}
                    disabled={wsSession.mode === 'WARMING_UP' || !wsSession.wsConnected}
                  >
                    ▶ Walk Room (
                    {selectedBackend === 'genie-4-cloud'
                      ? `${wsSession.burstDurationSec}s · ~$${estGenieBurstCost}`
                      : selectedBackend === 'open-source-ws'
                        ? `${wsSession.burstDurationSec}s · Open-Source`
                        : `${wsSession.burstDurationSec}s · $0 Stub`}
                    )
                  </button>
                  {wsSession.resumeHops > 0 && (
                    <button
                      type="button"
                      className="sm"
                      onClick={() => wsSession.requestStartLiveBurst(false)}
                      disabled={wsSession.mode === 'WARMING_UP' || !wsSession.wsConnected}
                    >
                      Continue Gaze
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                className="sm"
                onClick={() => void wsSession.handlePinFrame('canonical')}
                disabled={wsSession.pinning || wsSession.mode === 'WARMING_UP'}
                title="Capture current frame and compress via sharp to <= 44,000 B 1280x720 canonical anchor JPEG"
              >
                {wsSession.pinning ? 'Pinning…' : '📌 Pin Frame (≤44 KB)'}
              </button>
              {rpgActive && (
                <button
                  type="button"
                  className="sm"
                  onClick={() => void wsSession.handlePinFrame(`variant:${effectiveVisualKey}`)}
                  disabled={wsSession.pinning || wsSession.mode === 'WARMING_UP'}
                  title={`Pin current frame as state variant anchor for ${effectiveVisualKey}`}
                >
                  🏷 Pin State
                </button>
              )}
            </div>
          </div>

          {/* Threshold Crossing Beat Overlay during TTFF Warmup */}
          {wsSession.mode === 'WARMING_UP' && (
            <div className="transition-overlay" role="status" aria-live="polite">
              <div className="transition-title">{room.name}</div>
              <div className="transition-narration">“{wsSession.transitionNarration}”</div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${wsSession.warmupProgress}%` }} />
              </div>
              <div style={{ fontSize: 11, color: '#b4c1d6' }}>
                Seeding via {selectedBackend} (
                {resolvedAnchor.anchor ? `Anchor: ${resolvedAnchor.tier}` : 'Text Prompt'})…
              </div>
            </div>
          )}

          <StageSubtitleCard subtitle={wsSession.subtitle} />

          <StudioDialogueDrawer
            dialogue={rpgActive ? (rpgState?.activeDialogue ?? null) : null}
            attitude={activeSpeakerAttitude}
            canConfrontHostile={canConfrontActiveSpeaker}
            busy={rpgBusy}
            hasVoice={Boolean(
              activeDialogueView?.voiceCueId &&
                project.rpg?.voiceStems?.some((s) => s.id === activeDialogueView.voiceCueId),
            )}
            voiceSpeaking={voiceSpeaking}
            shortcutMode={shortcutMode}
            onReplayVoice={() => void voicePlayerRef.current?.replayCurrent()}
            onConfrontHostile={() => {
              const speakerId = activeDialogueView?.speakerId;
              void handleRpgChipClick({
                verb: 'confront',
                label: 'Confront',
                group: 'combat',
                ...(speakerId ? { targetIds: [speakerId] } : {}),
                available: true,
              });
            }}
            onChoose={(choiceId) =>
              void handleRpgChipClick({
                verb: 'choose',
                label: choiceId,
                group: 'interact',
                parameters: { choiceId },
                available: true,
              })
            }
            onContinue={() =>
              void handleRpgChipClick({
                verb: 'continue',
                label: 'Continue',
                group: 'interact',
                available: true,
              })
            }
            onClose={() =>
              void handleRpgChipClick({
                verb: 'close-dialogue',
                label: 'Close',
                group: 'interact',
                available: true,
              })
            }
          />

          <StudioEncounterHud
            encounter={visibleEncounter}
            loadout={rpgState?.equipmentLoadout ?? null}
            consumables={studioEncounterConsumables}
            busy={rpgBusy}
            shortcutMode={shortcutMode}
            onAction={(verb, opts) =>
              void handleRpgChipClick({
                verb: verb === 'use' ? 'encounter-use' : verb,
                label: verb,
                group: 'combat',
                ...(opts?.targetId ? { targetIds: [opts.targetId] } : {}),
                ...(opts?.itemId ? { toolId: opts.itemId } : {}),
                available: true,
              })
            }
            onRewind={() =>
              void handleRpgChipClick({
                verb: 'rewind-encounter',
                label: 'Rewind Before Encounter',
                group: 'combat',
                available: true,
              })
            }
            onPressOnWounded={() =>
              void handleRpgChipClick({
                verb: 'press-on-wounded',
                label: 'Press On Wounded',
                group: 'combat',
                available: true,
              })
            }
            onOpenLoadSave={() => {
              if (encounterKey) setDismissedEncounterKey(encounterKey);
              setStudioRpgDrawer('saves');
            }}
            onDismiss={() => {
              if (encounterKey) setDismissedEncounterKey(encounterKey);
            }}
          />

          {rpgActive && !rpgState?.activeDialogue && !visibleEncounter && (
            <StudioRpgDrawers
              projectId={project.id}
              activeDrawer={studioRpgDrawer}
              busy={rpgBusy}
              shortcutMode={shortcutMode}
              inventory={rpgState?.inventoryView ?? []}
              loadout={rpgState?.equipmentLoadout ?? null}
              quests={rpgState?.questJournal ?? []}
              itemNamesById={itemNamesById}
              activeHotspotPrompt={rpgState?.activeHotspotPrompt ?? null}
              lastSkillCheck={rpgState?.lastSkillCheck ?? null}
              onCloseDrawer={() => setStudioRpgDrawer('none')}
              onUseItem={(itemId) =>
                void handleRpgChipClick({
                  verb: 'use-item',
                  label: itemId,
                  group: 'interact',
                  toolId: itemId,
                  available: true,
                })
              }
              onEquipItem={(itemId) =>
                void handleRpgChipClick({
                  verb: 'equip',
                  label: itemId,
                  group: 'interact',
                  toolId: itemId,
                  available: true,
                })
              }
              onUnequipSlot={(slot) =>
                void handleRpgChipClick({
                  verb: 'unequip',
                  label: slot,
                  group: 'interact',
                  toolId: slot,
                  available: true,
                })
              }
              onPropTransition={(interactableId, transitionId) =>
                void handleRpgChipClick({
                  verb: 'prop-transition',
                  label: transitionId,
                  group: 'interact',
                  targetIds: [interactableId],
                  parameters: { transitionId },
                  available: true,
                })
              }
              onClosePropPrompt={() =>
                void handleRpgChipClick({
                  verb: 'close-prop-prompt',
                  label: 'Leave',
                  group: 'interact',
                  available: true,
                })
              }
              onRequestSaveCheckpoint={async () => (onFetchRpgSave ? onFetchRpgSave() : null)}
              onLoadCheckpoint={async (body) =>
                onLoadRpg ? onLoadRpg(body) : { ok: false, message: 'Load handler unavailable.' }
              }
            />
          )}
        </div>

        {/* Always-Active HUD Plaques (Play Mode Sidecar Actions OR Author Mode Plaques) */}
        {rpgActive && rpgState ? (
          <RpgControlsPanel
            roomName={room.name}
            rpgState={rpgState}
            rpgBusy={rpgBusy}
            inert={anyStageModalOpen}
            onChipClick={handleRpgChipClick}
            onAdvanceClick={handleRpgAdvanceClick}
          />
        ) : (
          <div className="controls-strip" inert={anyStageModalOpen}>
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
                      wsSession.triggerImpulse(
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
                      wsSession.triggerImpulse(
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

      <PaidSpendModal
        open={Boolean(wsSession.confirmGenieModal)}
        burstDurationSec={wsSession.burstDurationSec}
        estGenieBurstCost={estGenieBurstCost}
        onCancel={() => wsSession.setConfirmGenieModal(null)}
        onConfirm={() => {
          const cfg = wsSession.confirmGenieModal;
          if (!cfg) return;
          wsSession.setConfirmGenieModal(null);
          wsSession.launchBurstNow(cfg.freshEntry, cfg.narration, true);
        }}
      />
    </main>
  );
};
