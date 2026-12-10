// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/stage-protocol.ts
// Unified binary + JSON wire contract for ws://127.0.0.1:4310/api/stage AND upstream
// open-source Python workers (ws://127.0.0.1:8090 via Colab SSH tunnel or WSL2 RTX 5090).

import type {
  LocomotionControl,
  SessionUsageReceipt,
  TerminationReason,
  WorldModelCapabilities,
} from '../adapters/world-model-adapter.js';
import type { AnchorImageRef, WalkWorldProject } from './schema.js';

/** Binary WebSocket frame type byte prefixes (Byte 0 of binary frames). */
export const STAGE_BIN_JPEG = 0x01; // [0x01, ...raw JPEG bytes] -> createImageBitmap
export const STAGE_BIN_PCM16 = 0x02; // [0x02, ...raw 48kHz Int16 stereo PCM bytes] -> AudioWorklet

export type StageBackendId = 'stub' | 'open-source-ws' | 'baked-splat-3d' | 'genie-4-cloud';

export interface BackendDescriptor {
  id: StageBackendId;
  label: string;
  tier: 'offline-stub' | 'open-source' | 'baked-3dgs' | 'premium-cloud';
  available: boolean;
  reasonUnavailable?: string;
  estimatedCostPerSecUsd: number;
  defaultBurstSec: number;
  notes: string;
}

export interface WorkerHelloMessage {
  type: 'worker.hello';
  modelId: string; // e.g. 'zing-0.5' | 'abot-world-0.5-iris-5b'
  nativeWidth: number; // e.g. 832 or 1280
  nativeHeight: number; // e.g. 480 or 704
  targetFps: number; // e.g. 24 or 18
  gpuName: string;
  capabilities: Partial<WorldModelCapabilities>;
}

/** Browser -> Local Node Relay JSON Control Messages */
export type ClientStageMessage =
  | {
      type: 'stage.start';
      projectId: string;
      roomId: string;
      backendId: StageBackendId;
      burstDurationSec: number;
      freshEntry: boolean;
      useAnchor: boolean;
      ttffMode?: 'dev' | 'rehearsal';
      narration?: string;
      workerUrl?: string; // optional override e.g. ws://127.0.0.1:8090
      confirmPaidSpend?: boolean; // explicit opt-in required for genie-4-cloud
      fromRoomId?: string; // directional entry anchor lookup
      roomVisualKey?: string; // local visible state signature for variantAnchors
      presentEntityIds?: string[]; // enables $0 zero-ghost architectural fallback when empty
    }
  | {
      type: 'stage.control';
      control: LocomotionControl;
      state: 'down' | 'up';
    }
  | {
      type: 'stage.impulse';
      kind: 'environment' | 'interaction' | 'npc_speech';
      text: string;
      speaker?: string;
    }
  | {
      type: 'stage.freeze';
      reason: TerminationReason;
    }
  | {
      type: 'stage.pin_frame';
      slot: 'canonical' | 'architectural' | `entry:${string}` | `variant:${string}`;
    };

/** Local Node Relay -> Browser JSON Events */
export type ServerStageMessage =
  | {
      type: 'stage.hello';
      availableBackends: BackendDescriptor[];
      defaultWorkerUrl: string;
      genie4Configured: boolean;
      spendSummary: {
        cumulativeActualUsd: number;
        maxCumulativeSpendUsd: number;
        rpdToday: number;
        dailyRpdLimit: number;
        sessionCount: number;
      };
    }
  | {
      type: 'stage.warming_up';
      sessionId: string;
      roomId: string;
      backendId: StageBackendId;
      modelId: string;
      estimatedTtffMs: number;
      narration: string;
    }
  | {
      type: 'stage.live';
      sessionId: string;
      roomId: string;
      backendId: StageBackendId;
      modelId: string;
      nativeWidth: number;
      nativeHeight: number;
      targetFps: number;
      gpuName?: string;
      capabilities: WorldModelCapabilities;
      maxBurstSec: number;
      estimatedCostPerSecUsd: number;
    }
  | {
      type: 'stage.impulse_ack';
      accepted: boolean;
      kind: 'environment' | 'interaction' | 'npc_speech';
      text: string;
      speaker?: string;
      burstTotal: number;
      reason?: string;
    }
  | {
      type: 'stage.stats';
      framesEmitted: number;
      droppedBackpressureFrames: number;
      elapsedMs: number;
    }
  | {
      type: 'stage.frozen';
      sessionId: string;
      receipt: SessionUsageReceipt;
      spendSummary: {
        cumulativeActualUsd: number;
        maxCumulativeSpendUsd: number;
        rpdToday: number;
        dailyRpdLimit: number;
        sessionCount: number;
      };
    }
  | {
      type: 'stage.pinned';
      roomId: string;
      slot: 'canonical' | 'architectural' | `entry:${string}` | `variant:${string}`;
      anchorRef: AnchorImageRef;
      qualityUsed: number;
      project: WalkWorldProject;
    }
  | {
      type: 'stage.error';
      code: string;
      message: string;
    };
