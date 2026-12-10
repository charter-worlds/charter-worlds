// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/adapters/world-model-adapter.ts

export interface WorldModelCapabilities {
  providerId: 'stub' | 'genie-4' | (string & {});
  paradigm: 'pixel-stream' | 'greybox-neural-stream' | 'static-splat-3d' | 'stub';
  renderSurfaceKind: 'video-stream' | 'canvas-frames';
  requiresSeedImage: boolean; // false for genie-4; true for many future local models
  maxSeedImageBytes?: number; // 44_000 budget (<48 KB WebRTC SCTP limit w/ 6.8 KB prompt headroom)
  supportsMidSessionTextSteering: boolean; // true for genie-4
  supportsCausalPromptRules: boolean; // true for genie-4 ('Rule:' syntax)
  supportsContinuousMouseYawPitch: boolean; // false for genie-4; true for local 3D/Matrix-Game models
  nativeAudioOutput: boolean; // true for genie-4; false triggers local WebAudio Foley
  supportsNativePause: boolean; // false for genie-4 (uses Burst + Freeze-Frame cutover)
  maxSessionDurationSec: number | null; // 120 for genie-4; null for stub
  recommendedBurstSec: number | null; // 30 for genie-4; null for stub
  estimatedCostPerSecUsd: number; // 0.1008 for genie-4; 0 for stub
}

export interface SeedImagePayload {
  mimeType: 'image/jpeg';
  base64Data: string;
  byteLength: number; // Validated <= maxSeedImageBytes before connect
  width: 1280;
  height: 720;
}

export interface WorldSeedPayload {
  roomId: string;
  compiledPrompt: string; // POV + architecture + lighting + landmarks + occupants
  foleyAudioPrompt?: string; // Broadband physical Foley only (no music keywords)
  causalRules?: string[]; // Concrete-subject 'Rule: ...' clauses
  seedImage?: SeedImagePayload; // Sibling reference_image on genie-4 world_setup
}

export type LocomotionControl =
  | 'move_forward'
  | 'move_backward'
  | 'strafe_left'
  | 'strafe_right'
  | 'look_up'
  | 'look_down'
  | 'look_left'
  | 'look_right';

export interface WorldEventImpulse {
  kind: 'environment' | 'interaction' | 'npc_speech';
  text: string; // Genie4Adapter handles quote-wrap + 10x@150ms + 2s cooldown
}

export type TerminationReason =
  | 'user_freeze'
  | 'room_exit'
  | 'idle_timeout'
  | 'budget_cap'
  | 'watchdog_cancel'
  | 'provider_eof'
  | 'error';

export interface SessionUsageReceipt {
  sessionId: string;
  providerInteractionId?: string;
  durationMs: number;
  framesEmitted: number;
  totalInputTokens?: number;
  totalOutputTokens?: number;
  estimatedCostUsd: number;
  terminationReason: TerminationReason;
}

export interface WorldSessionHandle {
  readonly sessionId: string;
  readonly providerInteractionId?: string;
  attachSurface?(target: HTMLVideoElement | HTMLCanvasElement): void;
  sendControl(control: LocomotionControl, state: 'down' | 'up'): Promise<void>;
  steerWorld(impulse: WorldEventImpulse): Promise<{ accepted: boolean; reason?: string }>;
  captureFrameJpeg(maxBytes?: number): Promise<SeedImagePayload>;
  terminate(reason: TerminationReason): Promise<SessionUsageReceipt>;
}

export interface WorldModelAdapter {
  readonly capabilities: WorldModelCapabilities;
  startSession(seed: WorldSeedPayload, signal?: AbortSignal): Promise<WorldSessionHandle>;
}
