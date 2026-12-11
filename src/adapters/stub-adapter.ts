// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/adapters/stub-adapter.ts
// $0.00 deterministic offline WorldModelAdapter for dev, Vitest, and dry-run spikes.

import { randomUUID } from 'node:crypto';
import {
  encodeAnchorJpeg,
  generateSyntheticRoomImage,
} from '../server/anchor-codec.js';
import { ANCHOR_MAX_BYTES } from '../shared/schema.js';
import type {
  LocomotionControl,
  SeedImagePayload,
  SessionUsageReceipt,
  TerminationReason,
  WorldEventImpulse,
  WorldModelAdapter,
  WorldModelCapabilities,
  WorldSeedPayload,
  WorldSessionHandle,
} from './world-model-adapter.js';

export interface StubAdapterOptions {
  /** Simulated time-to-first-frame delay in ms (default 10 ms for fast tests). */
  ttffMs?: number;
  /** Cooldown between mid-session impulses in ms (default 2000 ms matching Genie 4). */
  impulseCooldownMs?: number;
  /** Simulated frames per second (default 24). */
  fps?: number;
}

export interface StubSessionTrace {
  sessionId: string;
  roomId: string;
  seed: WorldSeedPayload;
  controls: Array<{ control: LocomotionControl; state: 'down' | 'up'; atMs: number }>;
  impulses: Array<{ impulse: WorldEventImpulse; accepted: boolean; atMs: number }>;
  terminated: boolean;
  terminationReason?: TerminationReason;
}

export class StubWorldModelAdapter implements WorldModelAdapter {
  readonly capabilities: WorldModelCapabilities = {
    providerId: 'stub',
    paradigm: 'stub',
    renderSurfaceKind: 'canvas-frames',
    requiresSeedImage: false,
    maxSeedImageBytes: ANCHOR_MAX_BYTES,
    supportsMidSessionTextSteering: true,
    supportsCausalPromptRules: true,
    supportsContinuousMouseYawPitch: true,
    nativeAudioOutput: false,
    supportsNativePause: true,
    maxSessionDurationSec: null,
    recommendedBurstSec: null,
    estimatedCostPerSecUsd: 0,
  };

  private readonly ttffMs: number;
  private readonly impulseCooldownMs: number;
  private readonly fps: number;
  private readonly activeSessions = new Set<string>();
  readonly traces: StubSessionTrace[] = [];

  constructor(options: StubAdapterOptions = {}) {
    this.ttffMs = options.ttffMs ?? 10;
    this.impulseCooldownMs = options.impulseCooldownMs ?? 2000;
    this.fps = options.fps ?? 24;
  }

  getActiveSessionCount(): number {
    return this.activeSessions.size;
  }

  assertNoLeakedSessions(): void {
    if (this.activeSessions.size > 0) {
      throw new Error(
        `Leaked StubWorldModelAdapter sessions detected: ${Array.from(this.activeSessions).join(', ')}`,
      );
    }
  }

  async startSession(seed: WorldSeedPayload, signal?: AbortSignal): Promise<WorldSessionHandle> {
    if (signal?.aborted) {
      throw new Error('Session start aborted before connect');
    }
    if (seed.seedImage && seed.seedImage.byteLength > ANCHOR_MAX_BYTES) {
      throw new Error(
        `seedImage exceeds ${ANCHOR_MAX_BYTES} byte limit (${seed.seedImage.byteLength} bytes)`,
      );
    }

    if (this.ttffMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, this.ttffMs);
        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new Error('Session aborted during TTFF warmup'));
          },
          { once: true },
        );
      });
    }

    const sessionId = `stub-${randomUUID().slice(0, 8)}`;
    const providerInteractionId = `stub-interaction-${sessionId}`;
    const startedAtMs = Date.now();
    let lastImpulseAtMs = -Infinity;
    let terminated = false;

    const trace: StubSessionTrace = {
      sessionId,
      roomId: seed.roomId,
      seed,
      controls: [],
      impulses: [],
      terminated: false,
    };
    this.traces.push(trace);
    this.activeSessions.add(sessionId);

    const impulseCooldownMs = this.impulseCooldownMs;
    const activeSessions = this.activeSessions;
    const fps = this.fps;

    return {
      sessionId,
      providerInteractionId,
      async sendControl(control, state) {
        if (terminated) throw new Error(`Session ${sessionId} is already terminated`);
        trace.controls.push({ control, state, atMs: Date.now() - startedAtMs });
      },
      async steerWorld(impulse) {
        if (terminated) return { accepted: false, reason: 'session_terminated' };
        const now = Date.now();
        if (now - lastImpulseAtMs < impulseCooldownMs) {
          trace.impulses.push({ impulse, accepted: false, atMs: now - startedAtMs });
          return { accepted: false, reason: 'cooldown_active' };
        }
        lastImpulseAtMs = now;
        trace.impulses.push({ impulse, accepted: true, atMs: now - startedAtMs });
        return { accepted: true };
      },
      async captureFrameJpeg(maxBytes = ANCHOR_MAX_BYTES): Promise<SeedImagePayload> {
        if (seed.seedImage && seed.seedImage.byteLength <= maxBytes) {
          return seed.seedImage;
        }
        const roomHash = Array.from(seed.roomId).reduce((acc, ch) => acc + ch.charCodeAt(0), 1);
        const rawJpeg = await generateSyntheticRoomImage(roomHash);
        const encoded = await encodeAnchorJpeg(rawJpeg, maxBytes);
        return encoded.payload;
      },
      async terminate(reason: TerminationReason): Promise<SessionUsageReceipt> {
        if (terminated) {
          throw new Error(`Session ${sessionId} terminated more than once`);
        }
        terminated = true;
        trace.terminated = true;
        trace.terminationReason = reason;
        activeSessions.delete(sessionId);

        const durationMs = Math.max(42, Date.now() - startedAtMs);
        const framesEmitted = Math.max(1, Math.round((durationMs / 1000) * fps));
        return {
          sessionId,
          providerInteractionId,
          durationMs,
          framesEmitted,
          totalInputTokens: Math.ceil(seed.compiledPrompt.length / 4),
          totalOutputTokens: 0,
          estimatedCostUsd: 0,
          terminationReason: reason,
        };
      },
    };
  }
}
