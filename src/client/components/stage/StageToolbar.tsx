// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/stage/StageToolbar.tsx
// Top control strip of WalkableStage: room badges, Play Mode toggle, backend selector,
// worker URL, burst duration, TTFF mode, grain overlay, audio & idle auto-freeze toggles.

import React from 'react';
import type { resolveRoomAnchor } from '../../../shared/anchor-resolver.js';
import type { GrainOverlayKind } from '../../../shared/art-presets.js';
import type { DistrictSpec, RoomNode } from '../../../shared/schema.js';
import type { StageBackendId } from '../../../shared/stage-protocol.js';
import type { StageMode } from '../../hooks/useStageWsSession.js';

export interface StageToolbarProps {
  room: RoomNode;
  district?: DistrictSpec;
  resolvedAnchor: ReturnType<typeof resolveRoomAnchor>;
  isBakedSplatMode: boolean;
  mode: StageMode;
  rpgActive: boolean;
  rpgBusy: boolean;
  selectedBackend: StageBackendId;
  genieReady: boolean;
  workerUrl: string;
  burstDurationSec: number;
  ttffMode: 'dev' | 'rehearsal';
  grainMode: GrainOverlayKind;
  foleyMuted: boolean;
  autoFreezeEnabled: boolean;
  inert?: boolean;
  onStartRpg(): Promise<void>;
  onStopRpg(): Promise<void>;
  onSelectBackend(backend: StageBackendId): void;
  onChangeWorkerUrl(url: string): void;
  onChangeBurstDuration(sec: number): void;
  onChangeTtffMode(mode: 'dev' | 'rehearsal'): void;
  onChangeGrainMode(grain: GrainOverlayKind): void;
  onToggleFoley(): void;
  onToggleAutoFreeze(): void;
}

export const StageToolbar: React.FC<StageToolbarProps> = ({
  room,
  district,
  resolvedAnchor,
  isBakedSplatMode,
  mode,
  rpgActive,
  rpgBusy,
  selectedBackend,
  genieReady,
  workerUrl,
  burstDurationSec,
  ttffMode,
  grainMode,
  foleyMuted,
  autoFreezeEnabled,
  inert,
  onStartRpg,
  onStopRpg,
  onSelectBackend,
  onChangeWorkerUrl,
  onChangeBurstDuration,
  onChangeTtffMode,
  onChangeGrainMode,
  onToggleFoley,
  onToggleAutoFreeze,
}) => (
  <div className="stage-toolbar" inert={inert}>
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
          onClick={() => onSelectBackend('baked-splat-3d')}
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
          title="Stop active @ai-rpg-engine Play Mode session and return to Author Mode"
        >
          ⏹ Stop RPG
        </button>
      ) : (
        <button
          type="button"
          className="emerald sm"
          disabled={rpgBusy}
          onClick={() => void onStartRpg()}
          title="Start live in-process @ai-rpg-engine Play Mode (zero external clone required)"
        >
          {rpgBusy ? 'Booting RPG…' : '⚔ Play RPG'}
        </button>
      )}

      <select
        style={{ width: 224 }}
        value={selectedBackend}
        disabled={mode !== 'STILL_FREEZE'}
        onChange={(e) => onSelectBackend(e.target.value as StageBackendId)}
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
          onChange={(e) => onChangeWorkerUrl(e.target.value)}
          placeholder="ws://127.0.0.1:8090"
          aria-label="Open-source worker WebSocket URL"
          title="Loopback WebSocket URL for Colab SSH tunnel or local WSL2 GPU worker"
        />
      )}

      <select
        style={{ width: 84 }}
        value={burstDurationSec}
        onChange={(e) => onChangeBurstDuration(Number(e.target.value))}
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
          onChange={(e) => onChangeTtffMode(e.target.value as 'dev' | 'rehearsal')}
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
        onChange={(e) => onChangeGrainMode(e.target.value as GrainOverlayKind)}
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
        onClick={onToggleFoley}
        title="Toggle audio (Local WebAudio Foley or Native PCM)"
      >
        {foleyMuted ? '🔇 Audio Off' : '🔊 Audio On'}
      </button>

      <button
        type="button"
        className="sm"
        aria-pressed={autoFreezeEnabled}
        onClick={onToggleAutoFreeze}
        title="Toggle 15s idle auto-freeze safety"
      >
        {autoFreezeEnabled ? '⏱ 15s Idle' : '∞ Hold'}
      </button>
    </div>
  </div>
);
