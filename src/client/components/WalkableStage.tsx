// src/client/components/WalkableStage.tsx
// Center Pane: 16:9 First-Person Walkable Stage implementing Live Burst + Still-Frame Freeze ($0/s),
// Always-Active HUD Exit Plaque (Exp 2A), Dual-Track Subtitles + 10x Impulse Ticker (Exp 4),
// Continue Gaze vs Fresh Entry hop tracking, and server-side sharp <= 44 KB Frame Pinning.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ExitEdge, RoomNode, WalkWorldProject } from '../../shared/schema.js';
import { anchorImageUrl } from '../api.js';
import { LocalFoleySynth } from '../foley-synth.js';

type StageMode = 'STILL_FREEZE' | 'WARMING_UP' | 'LIVE_BURST';

interface ActiveSubtitle {
  speaker: string;
  text: string;
  burstProgress: number; // 0..10 simulated 10x @ 150ms impulse packets
  expiresAt: number;
}

interface WalkableStageProps {
  project: WalkWorldProject;
  room: RoomNode;
  onNavigateRoom(targetRoomId: string, viaExit?: ExitEdge): void;
  onPinCanvasFrame(base64DataUrl: string, slot: 'canonical' | 'architectural'): Promise<void>;
}

const KEY_TO_MOVE: Record<string, 'w' | 'a' | 's' | 'd' | 'up' | 'down' | 'left' | 'right'> = {
  KeyW: 'w',
  KeyA: 'a',
  KeyS: 's',
  KeyD: 'd',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

export const WalkableStage: React.FC<WalkableStageProps> = ({
  project,
  room,
  onNavigateRoom,
  onPinCanvasFrame,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const foleyRef = useRef<LocalFoleySynth | null>(null);
  const anchorImgRef = useRef<HTMLImageElement | null>(null);
  const keysHeldRef = useRef<Set<string>>(new Set());

  // Camera state for 24fps stub simulation
  const camRef = useRef({ x: 0, z: 0, yaw: 0, pitch: 0, phase: 0, stepAccum: 0 });
  const lastActivityRef = useRef<number>(Date.now());

  const [mode, setMode] = useState<StageMode>('STILL_FREEZE');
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
  const [impulseCooldownUntil, setImpulseCooldownUntil] = useState<number>(0);
  const [impulseBurstActive, setImpulseBurstActive] = useState<string | null>(null);
  const [activeVisualEffect, setActiveVisualEffect] = useState<string | null>(null);
  const [anchorLoadedTick, setAnchorLoadedTick] = useState<number>(0);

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

  // Initialize local $0 WebAudio Foley synthesizer
  useEffect(() => {
    foleyRef.current = new LocalFoleySynth();
    return () => {
      foleyRef.current?.dispose();
    };
  }, []);

  // Load room canonical anchor JPEG whenever room or anchor sha changes
  const anchorSrc = anchorImageUrl(project.id, room.neural.canonicalAnchor);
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

  // Reset stage cleanly on room switch
  useEffect(() => {
    camRef.current = { x: 0, z: 0, yaw: 0, pitch: 0, phase: 0, stepAccum: 0 };
    keysHeldRef.current.clear();
    setResumeHops(0);
    setActiveVisualEffect(null);
    setSubtitle(null);
    setIdleCountdownSec(null);
  }, [room.id]);

  const freezeStage = useCallback(() => {
    keysHeldRef.current.clear();
    setMode('STILL_FREEZE');
    setIdleCountdownSec(null);
  }, []);

  const startLiveBurst = useCallback(
    (freshEntry: boolean, narrationOverride?: string) => {
      if (freshEntry) {
        camRef.current = { x: 0, z: 0, yaw: 0, pitch: 0, phase: 0, stepAccum: 0 };
        setResumeHops(0);
      } else {
        setResumeHops((h) => h + 1);
      }

      const ttffMs = ttffMode === 'dev' ? 380 : 5500;
      setTransitionNarration(
        narrationOverride ||
          `Stepping into ${room.name}. ${room.ambient.lightingPrompt}.`,
      );
      setWarmupProgress(0);
      setMode('WARMING_UP');
      foleyRef.current?.playThresholdLatch();

      const startedAt = performance.now();
      const interval = window.setInterval(() => {
        const pct = Math.min(100, ((performance.now() - startedAt) / ttffMs) * 100);
        setWarmupProgress(pct);
        if (pct >= 100) {
          window.clearInterval(interval);
          lastActivityRef.current = Date.now();
          setBurstRemainingSec(burstDurationSec);
          setMode('LIVE_BURST');
        }
      }, 40);
    },
    [burstDurationSec, room.ambient.lightingPrompt, room.name, ttffMode],
  );

  const handleExitClick = useCallback(
    (targetId: string, exit: ExitEdge) => {
      const wasLive = mode === 'LIVE_BURST';
      freezeStage();
      foleyRef.current?.playThresholdLatch();
      onNavigateRoom(targetId, exit);
      if (wasLive) {
        // Trigger clean Threshold Crossing Beat into destination room
        window.setTimeout(() => {
          startLiveBurst(true, exit.transitionNarration);
        }, 40);
      }
    },
    [freezeStage, mode, onNavigateRoom, startLiveBurst],
  );

  // Fire simulated 10x @ 150ms impulse burst + 2.0s cooldown + Dual-Track Subtitle Card (Exp 4)
  const triggerImpulse = useCallback(
    (speaker: string, text: string, kind: 'npc_speech' | 'interaction') => {
      const now = Date.now();
      if (now < impulseCooldownUntil) return;
      lastActivityRef.current = now;
      setImpulseCooldownUntil(now + 2000);
      setImpulseBurstActive(kind === 'npc_speech' ? '10× @ 150ms Speech Burst' : '10× @ 150ms Action Burst');
      if (kind === 'interaction') {
        setActiveVisualEffect(text);
      }

      setSubtitle({
        speaker,
        text,
        burstProgress: 1,
        expiresAt: now + 5200,
      });

      let step = 1;
      const burstTimer = window.setInterval(() => {
        step += 1;
        setSubtitle((prev) => (prev ? { ...prev, burstProgress: Math.min(10, step) } : null));
        if (step >= 10) {
          window.clearInterval(burstTimer);
          setImpulseBurstActive(null);
        }
      }, 150);
    },
    [impulseCooldownUntil],
  );

  // Burst countdown + optional 15s idle auto-freeze while LIVE_BURST
  useEffect(() => {
    if (mode !== 'LIVE_BURST') return;
    const tick = window.setInterval(() => {
      setBurstRemainingSec((prev) => {
        if (prev <= 1) {
          freezeStage();
          return 0;
        }
        return prev - 1;
      });

      if (autoFreezeEnabled) {
        const idleMs = Date.now() - lastActivityRef.current;
        if (idleMs >= 15_000) {
          freezeStage();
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
  }, [autoFreezeEnabled, freezeStage, mode]);

  // Clear expired subtitle card
  useEffect(() => {
    if (!subtitle) return;
    const remain = Math.max(200, subtitle.expiresAt - Date.now());
    const t = window.setTimeout(() => setSubtitle(null), remain);
    return () => window.clearTimeout(t);
  }, [subtitle]);

  // Keyboard bindings (ignored while typing inside form inputs!)
  useEffect(() => {
    const isTyping = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;

      // Space toggles Freeze cleanly
      if (e.code === 'Space') {
        e.preventDefault();
        if (mode === 'LIVE_BURST') freezeStage();
        else if (mode === 'STILL_FREEZE') startLiveBurst(false);
        return;
      }

      // Numeric hotkeys 1-9 for Always-Active Exit Plaque
      if (e.key >= '1' && e.key <= '9') {
        const idx = Number(e.key) - 1;
        const choice = connectedExits[idx];
        if (choice) {
          e.preventDefault();
          handleExitClick(choice.targetId, choice.exit);
          return;
        }
      }

      // Action hotkeys E / Q / R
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

      // Movement / camera look
      const mapped = KEY_TO_MOVE[e.code];
      if (mapped && mode === 'LIVE_BURST') {
        e.preventDefault();
        keysHeldRef.current.add(mapped);
        lastActivityRef.current = Date.now();
        setIdleCountdownSec(null);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const mapped = KEY_TO_MOVE[e.code];
      if (mapped) {
        keysHeldRef.current.delete(mapped);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [connectedExits, freezeStage, handleExitClick, mode, room.interactables, startLiveBurst, triggerImpulse]);

  // 1280x720 24 fps Canvas Renderer (draws pinned 16:9 JPEG anchor OR procedural architectural vista)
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
      if (mode === 'LIVE_BURST') {
        const held = keysHeldRef.current;
        let moving = false;
        if (held.has('w')) {
          cam.z = Math.min(2.6, cam.z + dt * 0.9);
          moving = true;
        }
        if (held.has('s')) {
          cam.z = Math.max(-1.0, cam.z - dt * 0.9);
          moving = true;
        }
        if (held.has('a')) {
          cam.x = Math.max(-2.2, cam.x - dt * 0.9);
          moving = true;
        }
        if (held.has('d')) {
          cam.x = Math.min(2.2, cam.x + dt * 0.9);
          moving = true;
        }
        if (held.has('left')) cam.yaw = Math.max(-1.0, cam.yaw - dt * 1.1);
        if (held.has('right')) cam.yaw = Math.min(1.0, cam.yaw + dt * 1.1);
        if (held.has('up')) cam.pitch = Math.max(-0.5, cam.pitch - dt * 0.8);
        if (held.has('down')) cam.pitch = Math.min(0.5, cam.pitch + dt * 0.8);

        if (moving) {
          cam.phase += dt * 7;
          cam.stepAccum += dt;
          if (cam.stepAccum > 0.45) {
            cam.stepAccum = 0;
            foleyRef.current?.playFootstep();
          }
        }
      } else {
        // Gentle still-frame breathing
        cam.phase += dt * 0.7;
      }

      const W = 1280;
      const H = 720;
      ctx.clearRect(0, 0, W, H);

      const bobY = mode === 'LIVE_BURST' ? Math.sin(cam.phase) * 4 : Math.sin(cam.phase) * 1.2;
      const img = anchorImgRef.current;

      if (img && img.complete && img.naturalWidth > 0) {
        // Draw pinned 1280x720 canonical anchor with subtle live walk zoom + yaw/pitch parallax
        const zoom = 1.0 + Math.max(0, cam.z) * 0.14 + (mode === 'STILL_FREEZE' ? 0.015 : 0.04);
        const drawW = W * zoom;
        const drawH = H * zoom;
        const offsetX = (W - drawW) / 2 - (cam.x * 38 + cam.yaw * 110);
        const offsetY = (H - drawH) / 2 - cam.pitch * 90 + bobY;
        ctx.drawImage(img, offsetX, offsetY, drawW, drawH);

        // Subtle flare glow when an in-room visual impulse is active
        if (activeVisualEffect) {
          const glow = ctx.createRadialGradient(W * 0.5, H * 0.44, 40, W * 0.5, H * 0.44, 520);
          glow.addColorStop(0, 'rgba(244, 189, 98, 0.24)');
          glow.addColorStop(1, 'rgba(244, 189, 98, 0)');
          ctx.fillStyle = glow;
          ctx.fillRect(0, 0, W, H);
        }
      } else {
        // Procedural atmospheric architectural room preview (clean $0 unanchored canvas)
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

        // Vanishing point perspective architecture grid
        const vpX = W / 2 - cam.yaw * 220 - cam.x * 55;
        const vpY = H * 0.45 - cam.pitch * 150 + bobY;
        const depthScale = 1 + cam.z * 0.25;

        ctx.strokeStyle = 'rgba(224, 160, 69, 0.22)';
        ctx.lineWidth = 1.5;

        // Perspective ceiling & floor rails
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

        // Depth arches
        for (let d = 1; d <= 5; d++) {
          const factor = (d / 5) * depthScale;
          const rw = 200 * factor * 2.4;
          const rh = 120 * factor * 2.4;
          ctx.strokeStyle = `rgba(170, 195, 232, ${0.08 + d * 0.04})`;
          ctx.strokeRect(vpX - rw / 2, vpY - rh / 2, rw, rh);
        }

        // Focal doorway / landmark silhouette at vanishing point
        const archW = 140 * depthScale;
        const archH = 210 * depthScale;
        ctx.fillStyle = activeVisualEffect ? 'rgba(244, 189, 98, 0.22)' : 'rgba(224, 160, 69, 0.1)';
        ctx.strokeStyle = 'rgba(224, 160, 69, 0.65)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.roundRect(vpX - archW / 2, vpY - archH * 0.45, archW, archH, [archW / 2, archW / 2, 4, 4]);
        ctx.fill();
        ctx.stroke();

        // Subtle room typography baked cleanly onto the unanchored stub stage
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

      // Vignette
      const vig = ctx.createRadialGradient(W / 2, H / 2, W * 0.3, W / 2, H / 2, W * 0.65);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, 'rgba(0,0,0,0.45)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, W, H);

      // Subtle crosshair + camera telemetry when LIVE_BURST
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
  }, [activeVisualEffect, anchorLoadedTick, mode, room]);

  const handlePinFrame = async (slot: 'canonical' | 'architectural') => {
    const canvas = canvasRef.current;
    if (!canvas || pinning) return;
    setPinning(true);
    try {
      const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      await onPinCanvasFrame(dataUrl, slot);
    } finally {
      setPinning(false);
    }
  };

  const toggleFoley = () => {
    const next = !foleyMuted;
    setFoleyMuted(next);
    foleyRef.current?.setMuted(next);
  };

  return (
    <section className="stage-pane">
      {/* Stage Controls Toolbar */}
      <div className="stage-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 14 }}>{room.name}</strong>
          <span className="pill">{room.scaleKind}</span>
          {district && <span className="pill sky">{district.name}</span>}
          {room.neural.canonicalAnchor ? (
            <span className="pill emerald">
              Anchor {(room.neural.canonicalAnchor.byteLength / 1024).toFixed(1)} / 44 KB
            </span>
          ) : (
            <span className="pill warn">Unanchored (Procedural Stub)</span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <select
            style={{ width: 92 }}
            value={burstDurationSec}
            onChange={(e) => setBurstDurationSec(Number(e.target.value))}
            title="Live Burst duration ceiling"
          >
            <option value={15}>15s burst</option>
            <option value={30}>30s burst</option>
            <option value={60}>60s burst</option>
          </select>

          <select
            style={{ width: 126 }}
            value={ttffMode}
            onChange={(e) => setTtffMode(e.target.value as 'dev' | 'rehearsal')}
            title="Stub warmup delay: fast dev vs realistic 5.5s Genie 4 TTFF rehearsal"
          >
            <option value="dev">0.38s Dev TTFF</option>
            <option value="rehearsal">5.5s Genie TTFF</option>
          </select>

          <button
            className="sm"
            onClick={toggleFoley}
            title="Toggle $0 procedural local WebAudio physical Foley"
          >
            {foleyMuted ? '🔇 Foley Off' : '🔊 Foley On'}
          </button>

          <button
            className="sm"
            onClick={() => setAutoFreezeEnabled((v) => !v)}
            title="Toggle 15s idle auto-freeze safety rehearsal"
          >
            {autoFreezeEnabled ? '⏱ Auto-Freeze 15s' : '∞ Idle Hold'}
          </button>
        </div>
      </div>

      {/* Center 16:9 Viewport + HUD Plaques */}
      <div className="stage-center">
        <div className="viewport-frame">
          <canvas ref={canvasRef} width={1280} height={720} className="viewport-canvas" />

          {/* Top Viewport HUD */}
          <div className="stage-hud-top">
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {mode === 'STILL_FREEZE' && (
                <span className="hud-badge-dark" style={{ color: '#3ec28d' }}>
                  <span className="dot" /> FROZEN STAGE · $0.00/s
                </span>
              )}
              {mode === 'WARMING_UP' && (
                <span className="hud-badge-dark" style={{ color: '#e0a045' }}>
                  <span className="dot" /> WARMING UP THRESHOLD…
                </span>
              )}
              {mode === 'LIVE_BURST' && (
                <span className="hud-badge-dark" style={{ color: '#f4bd62' }}>
                  <span className="dot" /> LIVE WALK (STUB 24 FPS · $0.00/s) · {burstRemainingSec}s
                </span>
              )}
              {resumeHops > 0 && (
                <span
                  className="hud-badge-dark"
                  style={{ color: resumeHops > 2 ? '#ff8e96' : '#9aa7bd' }}
                >
                  Continue Gaze Hop #{resumeHops}
                  {resumeHops > 2 ? ' (Reset to Anchor advised)' : ''}
                </span>
              )}
              {idleCountdownSec !== null && (
                <span className="hud-badge-dark" style={{ color: '#f3cc73' }}>
                  Auto-freezing in {idleCountdownSec}s (Hold W to stay live)
                </span>
              )}
              {impulseBurstActive && (
                <span className="hud-badge-dark" style={{ color: '#58a6ff' }}>
                  ⚡ {impulseBurstActive}
                </span>
              )}
            </div>

            <div style={{ display: 'flex', gap: 6 }}>
              {mode === 'LIVE_BURST' ? (
                <button className="emerald sm" onClick={freezeStage}>
                  <span className="kbd">Space</span> Freeze ($0/s)
                </button>
              ) : (
                <>
                  <button
                    className="primary sm"
                    onClick={() => startLiveBurst(true)}
                    disabled={mode === 'WARMING_UP'}
                  >
                    ▶ Walk Room ({burstDurationSec}s · $0 Stub)
                  </button>
                  {resumeHops > 0 && (
                    <button
                      className="sm"
                      onClick={() => startLiveBurst(false)}
                      disabled={mode === 'WARMING_UP'}
                    >
                      Continue Gaze
                    </button>
                  )}
                </>
              )}
              <button
                className="sm"
                onClick={() => void handlePinFrame('canonical')}
                disabled={pinning || mode === 'WARMING_UP'}
                title="Capture current 1280x720 frame and compress via sharp to <= 44,000 B canonical anchor JPEG"
              >
                {pinning ? 'Pinning…' : '📌 Pin Frame (≤44 KB)'}
              </button>
            </div>
          </div>

          {/* Threshold Crossing Beat Overlay during TTFF Warmup */}
          {mode === 'WARMING_UP' && (
            <div className="transition-overlay">
              <div className="transition-title">{room.name}</div>
              <div className="transition-narration">“{transitionNarration}”</div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${warmupProgress}%` }} />
              </div>
              <div style={{ fontSize: 11, color: '#9aa7bd' }}>
                Seeding 1280×720 stage ({room.neural.canonicalAnchor ? 'Canonical Anchor' : 'Text Prompt'})…
              </div>
            </div>
          )}

          {/* Dual-Track RPG Subtitle Card (Exp 4 exact authored caption alongside diegetic voice) */}
          {subtitle && (
            <div className="subtitle-card">
              <div className="subtitle-speaker">{subtitle.speaker}</div>
              <div className="subtitle-text">“{subtitle.text}”</div>
              <div className="subtitle-meta">
                Exact HUD Caption · Impulse {subtitle.burstProgress}/10 @ 150ms · 2.0s cooldown
              </div>
            </div>
          )}
        </div>

        {/* Always-Active HUD Plaques (Work in BOTH $0/s Frozen Stage AND Live Burst!) */}
        <div className="controls-strip">
          {/* Always-Active Exit Plaque (Exp 2A rule: never gate transitions on physics door collision) */}
          <div className="plaque-row">
            <div className="plaque-group">
              <span className="plaque-label">Exits (Active Frozen or Live)</span>
              {connectedExits.length === 0 ? (
                <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                  No exits linked yet — use “+ Exit” on the left graph.
                </span>
              ) : (
                connectedExits.map(({ exit, targetId, targetName }, idx) => (
                  <button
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
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              <span className="kbd">WASD</span> Move · <span className="kbd">Arrows</span> Look ·{' '}
              <span className="kbd">Space</span> Walk/Freeze
            </div>
          </div>

          {/* Interactables & Occupants Impulse Bar */}
          <div className="plaque-row">
            <div className="plaque-group">
              <span className="plaque-label">Room Actions &amp; Cast</span>
              {room.interactables.map((ia) => (
                <button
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
                  Add interactables or cast members in the right inspector to test 10× impulses.
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
