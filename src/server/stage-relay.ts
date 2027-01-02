// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/stage-relay.ts
// Unified binary WebSocket stage relay attached to 127.0.0.1 HTTP server at /api/stage.
// Serves ONE wire contract (0x01 JPEG + 0x02 PCM + JSON controls) across:
//   1) Stub ($0.00/s default offline)
//   2) Open-Source WS Worker (ws://127.0.0.1:8090 via Colab SSH tunnel or local WSL2 RTX 5090, $0.00/s)
//   3) Genie 4 Premium Cloud (~$0.10/s opt-in, SpendGuard + maxBurstFrames-8 cutoff + WS Rescue-Attach)

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, Server } from 'node:http';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  LocomotionControl,
  SeedImagePayload,
  SessionUsageReceipt,
  TerminationReason,
  WorldModelCapabilities,
} from '../adapters/world-model-adapter.js';
import { extractUsageFromTerminalEvent, sanitizeWsEvent, type SanitizedWsEvent } from './ws-audit.js';
import { encodeAnchorJpeg, generateSyntheticRoomImage } from './anchor-codec.js';
import { resolveRoomAnchor } from '../shared/anchor-resolver.js';
import {
  compileRoomSeed,
  formatGenie4InputEvent,
  formatGenie4WorldSetupPayload,
} from '../shared/prompt-compiler.js';
import type { WorkerProbeResult } from '../shared/rpg-types.js';
import { ANCHOR_MAX_BYTES } from '../shared/schema.js';
import {
  STAGE_BIN_JPEG,
  STAGE_BIN_PCM16,
  type BackendDescriptor,
  type ClientStageMessage,
  type ServerStageMessage,
  type StageBackendId,
  type WorkerHelloMessage,
} from '../shared/stage-protocol.js';
import {
  LOOPBACK_HOSTS,
  isAllowedHostHeader,
  logServerEvent,
  verifyCsrfToken,
  type LogLevel,
} from './path-guard.js';
import type { ProjectStore } from './project-store.js';
import {
  GENIE4_ESTIMATED_USD_PER_SEC,
  GENIE4_FLUSH_TAIL_FRAMES,
  GENIE4_FPS,
  GENIE4_TOKENS_PER_FRAME,
  SpendGuard,
  computeActualGenie4CostUsd,
  getPacificDateKey,
} from './spend-guard.js';

const BACKPRESSURE_DROP_BYTES = 512_000;
const MAX_PACER_QUEUE = 8;
export const STAGE_WS_MAX_PAYLOAD_BYTES = 256 * 1024; // 256 KiB cap on inbound client control frames

export type PinSlot = 'canonical' | 'architectural' | `entry:${string}` | `variant:${string}`;

export function isValidPinSlot(slot: unknown): slot is PinSlot {
  if (typeof slot !== 'string') return false;
  if (slot === 'canonical' || slot === 'architectural') return true;
  if (slot.startsWith('entry:')) return slot.length > 'entry:'.length && slot.length <= 128;
  if (slot.startsWith('variant:')) return slot.length > 'variant:'.length && slot.length <= 128;
  return false;
}

export type StageFrameErrorCode =
  | 'PAYLOAD_TOO_LARGE'
  | 'BAD_JSON'
  | 'INVALID_MESSAGE'
  | 'INVALID_CONTROL'
  | 'INVALID_SLOT'
  | 'INVALID_IMPULSE'
  | 'INVALID_START'
  | 'UNKNOWN_MESSAGE_TYPE'
  | 'TRUNCATED_BINARY_FRAME'
  | 'UNKNOWN_BINARY_PREFIX'
  | 'INVALID_WORKER_JSON'
  | 'UNKNOWN_WORKER_MESSAGE';

export class StageFrameParseError extends Error {
  readonly code: StageFrameErrorCode;

  constructor(code: StageFrameErrorCode, message: string) {
    super(message);
    this.name = 'StageFrameParseError';
    this.code = code;
  }
}

export type StageRawFrameInput = string | Buffer | ArrayBuffer | Uint8Array | readonly Buffer[];

export type ParsedClientStageControlResult =
  | { readonly ok: true; readonly message: ClientStageMessage & { projectId?: string; roomId?: string } }
  | { readonly ok: false; readonly code: StageFrameErrorCode; readonly message: string };

export type ParsedWorkerFrameResult =
  | { readonly kind: 'jpeg'; readonly payload: Buffer }
  | { readonly kind: 'pcm16'; readonly payload: Buffer }
  | { readonly kind: 'hello'; readonly message: WorkerHelloMessage }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'ignore'; readonly reason: StageFrameErrorCode; readonly message: string };

const ALLOWED_IMPULSE_KINDS = new Set<string>(['environment', 'interaction', 'npc_speech']);
const ALLOWED_BACKEND_IDS = new Set<string>(['stub', 'open-source-ws', 'baked-splat-3d', 'genie-4-cloud']);

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function rawInputToBuffer(raw: unknown): Buffer | null {
  if (typeof raw === 'string') return Buffer.from(raw, 'utf8');
  if (Buffer.isBuffer(raw)) return raw;
  if (Array.isArray(raw) && raw.every((chunk) => Buffer.isBuffer(chunk))) {
    return Buffer.concat(raw as Buffer[]);
  }
  if (raw instanceof Uint8Array) return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  if (raw instanceof ArrayBuffer) return Buffer.from(raw);
  return null;
}

/**
 * Pure, prototype-pollution-safe parser and validator for inbound browser -> relay JSON frames.
 * Enforces `STAGE_WS_MAX_PAYLOAD_BYTES` (256 KiB) and validates `stage.control`, `stage.pin_frame`,
 * `stage.impulse`, `stage.freeze`, and `stage.start` without throwing unhandled exceptions.
 */
export function parseClientStageControlFrame(
  raw: StageRawFrameInput,
  options?: { maxPayloadBytes?: number },
): ParsedClientStageControlResult {
  const maxBytes = options?.maxPayloadBytes ?? STAGE_WS_MAX_PAYLOAD_BYTES;
  const buf = rawInputToBuffer(raw);
  if (!buf) {
    return {
      ok: false,
      code: 'INVALID_MESSAGE',
      message: 'Unsupported raw stage control frame type.',
    };
  }
  if (buf.byteLength > maxBytes) {
    return {
      ok: false,
      code: 'PAYLOAD_TOO_LARGE',
      message: `Inbound stage control frame (${buf.byteLength} bytes) exceeds ${maxBytes}-byte limit.`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(buf.toString('utf8'));
  } catch {
    return { ok: false, code: 'BAD_JSON', message: 'Invalid JSON message' };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      code: 'INVALID_MESSAGE',
      message: 'Stage control message must be a JSON object.',
    };
  }

  const record = parsed as Record<string, unknown>;
  if (!hasOwn(record, 'type') || typeof record.type !== 'string') {
    return {
      ok: false,
      code: 'INVALID_MESSAGE',
      message: 'Stage control message missing own string "type" field.',
    };
  }

  const msgType = record.type;

  if (msgType === 'stage.control') {
    const control = hasOwn(record, 'control') ? record.control : undefined;
    const state = hasOwn(record, 'state') ? record.state : undefined;
    if (
      typeof control !== 'string' ||
      !Object.prototype.hasOwnProperty.call(CONTROL_TO_GENIE_KEY, control) ||
      (state !== 'down' && state !== 'up')
    ) {
      return {
        ok: false,
        code: 'INVALID_CONTROL',
        message:
          'Invalid stage.control payload: expected an allowed locomotion control and state ("down" or "up").',
      };
    }
    return {
      ok: true,
      message: {
        type: 'stage.control',
        control: control as LocomotionControl,
        state,
      },
    };
  }

  if (msgType === 'stage.pin_frame') {
    const slot = hasOwn(record, 'slot') ? record.slot : undefined;
    if (!isValidPinSlot(slot)) {
      return {
        ok: false,
        code: 'INVALID_SLOT',
        message:
          'Invalid stage.pin_frame slot: expected "canonical", "architectural", "entry:<id>", or "variant:<key>".',
      };
    }
    const projectId = hasOwn(record, 'projectId') && typeof record.projectId === 'string' ? record.projectId : undefined;
    const roomId = hasOwn(record, 'roomId') && typeof record.roomId === 'string' ? record.roomId : undefined;
    return {
      ok: true,
      message: {
        type: 'stage.pin_frame',
        slot,
        ...(projectId !== undefined ? { projectId } : {}),
        ...(roomId !== undefined ? { roomId } : {}),
      },
    };
  }

  if (msgType === 'stage.impulse') {
    const kind = hasOwn(record, 'kind') ? record.kind : undefined;
    const text = hasOwn(record, 'text') ? record.text : undefined;
    const speaker = hasOwn(record, 'speaker') ? record.speaker : undefined;
    if (
      typeof kind !== 'string' ||
      !ALLOWED_IMPULSE_KINDS.has(kind) ||
      typeof text !== 'string' ||
      (speaker !== undefined && typeof speaker !== 'string')
    ) {
      return {
        ok: false,
        code: 'INVALID_IMPULSE',
        message: 'Invalid stage.impulse payload: expected valid kind and string text.',
      };
    }
    return {
      ok: true,
      message: {
        type: 'stage.impulse',
        kind: kind as 'environment' | 'interaction' | 'npc_speech',
        text,
        ...(speaker !== undefined ? { speaker } : {}),
      },
    };
  }

  if (msgType === 'stage.freeze') {
    const reason = hasOwn(record, 'reason') && typeof record.reason === 'string' ? record.reason : 'user_freeze';
    return {
      ok: true,
      message: {
        type: 'stage.freeze',
        reason: reason as TerminationReason,
      },
    };
  }

  if (msgType === 'stage.start') {
    const projectId = hasOwn(record, 'projectId') ? record.projectId : undefined;
    const roomId = hasOwn(record, 'roomId') ? record.roomId : undefined;
    const backendId = hasOwn(record, 'backendId') ? record.backendId : undefined;
    const rawBurst = hasOwn(record, 'burstDurationSec') ? record.burstDurationSec : undefined;
    const burstDurationSec = rawBurst === undefined ? 30 : rawBurst;
    if (
      typeof projectId !== 'string' ||
      projectId.length === 0 ||
      typeof roomId !== 'string' ||
      roomId.length === 0 ||
      typeof backendId !== 'string' ||
      !ALLOWED_BACKEND_IDS.has(backendId) ||
      typeof burstDurationSec !== 'number' ||
      !Number.isFinite(burstDurationSec)
    ) {
      return {
        ok: false,
        code: 'INVALID_START',
        message: 'Invalid stage.start payload: expected projectId, roomId, backendId, and finite burstDurationSec.',
      };
    }
    return {
      ok: true,
      message: {
        type: 'stage.start',
        projectId,
        roomId,
        backendId: backendId as StageBackendId,
        burstDurationSec,
        freshEntry: Boolean(hasOwn(record, 'freshEntry') ? record.freshEntry : false),
        useAnchor: Boolean(hasOwn(record, 'useAnchor') ? record.useAnchor : false),
        ...(hasOwn(record, 'ttffMode') && (record.ttffMode === 'dev' || record.ttffMode === 'rehearsal')
          ? { ttffMode: record.ttffMode }
          : {}),
        ...(hasOwn(record, 'narration') && typeof record.narration === 'string'
          ? { narration: record.narration }
          : {}),
        ...(hasOwn(record, 'workerUrl') && typeof record.workerUrl === 'string'
          ? { workerUrl: record.workerUrl }
          : {}),
        ...(hasOwn(record, 'confirmPaidSpend') && typeof record.confirmPaidSpend === 'boolean'
          ? { confirmPaidSpend: record.confirmPaidSpend }
          : {}),
        ...(hasOwn(record, 'fromRoomId') && typeof record.fromRoomId === 'string'
          ? { fromRoomId: record.fromRoomId }
          : {}),
        ...(hasOwn(record, 'roomVisualKey') && typeof record.roomVisualKey === 'string'
          ? { roomVisualKey: record.roomVisualKey }
          : {}),
        ...(hasOwn(record, 'presentEntityIds') &&
        Array.isArray(record.presentEntityIds) &&
        record.presentEntityIds.every((id) => typeof id === 'string')
          ? { presentEntityIds: record.presentEntityIds as string[] }
          : {}),
      },
    };
  }

  return {
    ok: false,
    code: 'UNKNOWN_MESSAGE_TYPE',
    message: `Unsupported stage message type "${msgType.slice(0, 64)}".`,
  };
}

/**
 * Pure parser and router for inbound upstream worker WebSocket frames (binary 0x01 JPEG / 0x02 PCM16
 * and text `worker.hello` / `worker.error` control messages). Never throws on malformed input.
 */
export function parseWorkerFrame(
  data: StageRawFrameInput | unknown,
  isBinary: boolean,
  options?: { maxPayloadBytes?: number },
): ParsedWorkerFrameResult {
  const buf = rawInputToBuffer(data);
  if (!buf) {
    return {
      kind: 'ignore',
      reason: isBinary ? 'TRUNCATED_BINARY_FRAME' : 'INVALID_WORKER_JSON',
      message: 'Unsupported raw worker frame type.',
    };
  }

  if (isBinary) {
    if (buf.byteLength < 2) {
      return {
        kind: 'ignore',
        reason: 'TRUNCATED_BINARY_FRAME',
        message: 'Binary worker frame shorter than 2 bytes.',
      };
    }
    const prefix = buf[0];
    const payload = buf.subarray(1);
    if (prefix === STAGE_BIN_JPEG) {
      return { kind: 'jpeg', payload };
    }
    if (prefix === STAGE_BIN_PCM16) {
      return { kind: 'pcm16', payload };
    }
    return {
      kind: 'ignore',
      reason: 'UNKNOWN_BINARY_PREFIX',
      message: `Unknown binary worker frame prefix 0x${(prefix ?? 0).toString(16).padStart(2, '0')}.`,
    };
  }

  const maxBytes = options?.maxPayloadBytes ?? STAGE_WS_MAX_PAYLOAD_BYTES;
  if (buf.byteLength > maxBytes) {
    return {
      kind: 'ignore',
      reason: 'PAYLOAD_TOO_LARGE',
      message: `Worker text frame (${buf.byteLength} bytes) exceeds ${maxBytes}-byte limit.`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(buf.toString('utf8'));
  } catch {
    return {
      kind: 'ignore',
      reason: 'INVALID_WORKER_JSON',
      message: 'Malformed JSON from upstream worker.',
    };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {
      kind: 'ignore',
      reason: 'INVALID_WORKER_JSON',
      message: 'Worker text frame must be a JSON object.',
    };
  }

  const record = parsed as Record<string, unknown>;
  if (!hasOwn(record, 'type') || typeof record.type !== 'string') {
    return {
      kind: 'ignore',
      reason: 'UNKNOWN_WORKER_MESSAGE',
      message: 'Worker text frame missing own string "type" field.',
    };
  }

  if (record.type === 'worker.hello') {
    return { kind: 'hello', message: parsed as WorkerHelloMessage };
  }
  if (record.type === 'worker.error') {
    const errMsg =
      hasOwn(record, 'message') && typeof record.message === 'string'
        ? record.message
        : 'Open-source worker error';
    return { kind: 'error', message: errMsg };
  }

  return {
    kind: 'ignore',
    reason: 'UNKNOWN_WORKER_MESSAGE',
    message: `Unsupported worker message type "${record.type.slice(0, 64)}".`,
  };
}

const CONTROL_TO_GENIE_KEY: Record<LocomotionControl, string> = {
  move_forward: 'key_w',
  move_backward: 'key_s',
  strafe_left: 'key_a',
  strafe_right: 'key_d',
  look_up: 'arrow_up',
  look_down: 'arrow_down',
  look_left: 'arrow_left',
  look_right: 'arrow_right',
};

export interface GenieInteractionsClientLike {
  create(params: { model: string; api_version?: string }): Promise<{ id?: string }>;
  connect(
    interactionId: string,
    params: { transport: 'websocket'; api_version: 'v1beta' },
  ): Promise<unknown>;
}

export interface GenieClientLike {
  readonly interactions: GenieInteractionsClientLike;
}

export interface GenieSdkLike {
  readonly GoogleGenAI: new (options: {
    apiKey: string;
    httpOptions?: { apiVersion?: string };
  }) => GenieClientLike;
}

export type Genie4SdkLoader = () => Promise<GenieSdkLike>;

export const GENIE_SDK_INSTALL_MESSAGE: string =
  'Install @google/genai (npm i @google/genai, or npx -p charter-worlds -p @google/genai charter-worlds studio)';

export class Genie4SdkNotInstalledError extends Error {
  readonly code = 'GENIE_SDK_NOT_INSTALLED' as const;

  constructor(message: string = GENIE_SDK_INSTALL_MESSAGE) {
    super(message);
    this.name = 'Genie4SdkNotInstalledError';
  }
}

const GENIE_SDK_PACKAGE = '@google/genai';
const moduleRequire = createRequire(import.meta.url);

/** Checks via module-anchored resolution (never process.cwd()) whether the optional Genie SDK peer is installed. */
export function isGenie4SdkInstalled(): boolean {
  try {
    moduleRequire.resolve(GENIE_SDK_PACKAGE);
    return true;
  } catch {
    return false;
  }
}

/** Indirect dynamic import keeping the optional Genie SDK absent from dist/*.d.ts. */
export async function loadGenie4Sdk(): Promise<GenieSdkLike> {
  try {
    const pkg = GENIE_SDK_PACKAGE;
    const mod = (await import(pkg)) as Partial<GenieSdkLike>;
    if (typeof mod.GoogleGenAI !== 'function') {
      throw new Genie4SdkNotInstalledError();
    }
    return { GoogleGenAI: mod.GoogleGenAI };
  } catch (err) {
    if (err instanceof Genie4SdkNotInstalledError) throw err;
    const code = (err as { code?: string } | null)?.code;
    if (code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND') {
      throw new Genie4SdkNotInstalledError();
    }
    throw err;
  }
}

export interface Genie4UpstreamSession {
  send(payload: Record<string, unknown>): Promise<void>;
  complete(): Promise<void>;
  detach(): void;
  receive(): AsyncIterable<Record<string, unknown>>;
}

export interface Genie4ClientFactory {
  createInteraction(apiKey: string): Promise<{ id: string }>;
  connectInteraction(apiKey: string, interactionId: string): Promise<Genie4UpstreamSession>;
}

function createDefaultGenie4ClientFactory(sdkLoader: Genie4SdkLoader): Genie4ClientFactory {
  return {
    async createInteraction(apiKey: string): Promise<{ id: string }> {
      const { GoogleGenAI } = await sdkLoader();
      const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } });
      const interaction = await ai.interactions.create({
        model: 'genie-4',
        api_version: 'v1beta',
      });
      if (!interaction.id) {
        throw new Error('Genie 4 interactions.create returned no interaction id.');
      }
      return { id: interaction.id };
    },
    async connectInteraction(apiKey: string, interactionId: string): Promise<Genie4UpstreamSession> {
      const { GoogleGenAI } = await sdkLoader();
      const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } });
      const ws = await ai.interactions.connect(interactionId, {
        transport: 'websocket',
        api_version: 'v1beta',
      });
      return ws as unknown as Genie4UpstreamSession;
    },
  };
}

export interface StageRelayOptions {
  server: Server;
  store: ProjectStore;
  csrfToken: string;
  allowedHosts?: ReadonlySet<string>;
  ledgerPath: string;
  activeRescuePath: string;
  defaultOpenSourceWorkerUrl?: string;
  openSourceWorkerToken?: string;
  maxCumulativeSpendUsd?: number;
  dailyRpdLimit?: number;
  maxBurstSeconds?: number;
  maxSessionCostUsd?: number;
  logLevel?: LogLevel;
  /** Optional injectable Genie 4 client factory (e.g., real 127.0.0.1 loopback WS test harness). */
  genie4ClientFactory?: Genie4ClientFactory;
  /** Optional injectable Genie 4 SDK dynamic loader (for missing-SDK error testing). */
  genie4SdkLoader?: Genie4SdkLoader;
  /** Optional override for Genie 4 impulse repeat delay ms (default 150 ms). */
  genie4ImpulseIntervalMs?: number;
  /** Optional override for Genie 4 shutdown wait ms (default 700 ms). */
  genie4CompleteWaitMs?: number;
  /** Optional override for Genie 4 early-cutoff frame count (default burstSec*24 - 8). */
  genie4MaxCutoffFrames?: number;
}

interface FinishedStageFrame {
  sessionId: string;
  projectId: string;
  roomId: string;
  backendId: StageBackendId;
  modelId: string;
  jpeg: Buffer;
  synthIdWatermarked: boolean;
}

interface ActiveStageSession {
  sessionId: string;
  projectId: string;
  roomId: string;
  backendId: StageBackendId;
  modelId: string;
  startedAtMs: number;
  framesEmitted: number;
  droppedBackpressureFrames: number;
  lastImpulseAtMs: number;
  latestJpegBuffer: Buffer | null;
  sendControl(control: LocomotionControl, state: 'down' | 'up'): Promise<void>;
  sendImpulse(kind: 'environment' | 'interaction' | 'npc_speech', text: string): Promise<{ accepted: boolean; burstTotal: number; reason?: string }>;
  terminate(reason: TerminationReason): Promise<SessionUsageReceipt>;
}

function isLoopbackUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === 'ws:' || parsed.protocol === 'wss:') &&
      (parsed.hostname === '127.0.0.1' ||
        parsed.hostname === 'localhost' ||
        parsed.hostname === '::1' ||
        parsed.hostname === '[::1]')
    );
  } catch {
    return false;
  }
}

function isLoopbackOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return (
      u.hostname === '127.0.0.1' ||
      u.hostname === 'localhost' ||
      u.hostname === '::1' ||
      u.hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

function makeBinaryFrame(prefixByte: number, payload: Buffer): Buffer {
  const out = Buffer.allocUnsafe(1 + payload.byteLength);
  out[0] = prefixByte;
  payload.copy(out, 1);
  return out;
}

/** Paces 4-frame VAE chunk bursts smoothly (~42-50 ms) and drops stale display frames under tunnel backpressure. */
class FramePacer {
  private readonly queue: Buffer[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly intervalMs: number,
    private readonly onEmit: (jpeg: Buffer) => void,
    private readonly onDrop: () => void,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      const next = this.queue.shift();
      if (next) this.onEmit(next);
    }, Math.max(20, this.intervalMs));
  }

  push(jpeg: Buffer): void {
    while (this.queue.length >= MAX_PACER_QUEUE) {
      this.queue.shift();
      this.onDrop();
    }
    this.queue.push(jpeg);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.queue.length = 0;
  }
}

export interface StageHealthSnapshot {
  readonly active: boolean;
  readonly backendId: StageBackendId | null;
  readonly sessionId: string | null;
  readonly orphanedRescuePending: boolean;
  readonly lastCancelLatencyMs: number | null;
  readonly startupRescuedCount: number;
}

export interface StageCancelResult {
  readonly cancelled: boolean;
  readonly sessionId: string | null;
  readonly backendId: StageBackendId | null;
  readonly cancelLatencyMs: number;
  readonly receipt?: SessionUsageReceipt;
}

export interface StageRelayHandle {
  close(): Promise<void>;
  rescueOrphanedGenie4Sessions(): Promise<number>;
  probeOpenSourceWorker(customUrl?: string): Promise<WorkerProbeResult>;
  cancelActiveSession(reason?: TerminationReason): Promise<StageCancelResult>;
  getHealthSnapshot(): StageHealthSnapshot;
}

export function attachStageRelay(options: StageRelayOptions): StageRelayHandle {
  const wss = new WebSocketServer({ noServer: true, maxPayload: STAGE_WS_MAX_PAYLOAD_BYTES });
  const genie4SdkLoader = options.genie4SdkLoader ?? loadGenie4Sdk;
  const usesCustomGenieFactory = Boolean(options.genie4ClientFactory);
  const genie4Client =
    options.genie4ClientFactory ?? createDefaultGenie4ClientFactory(genie4SdkLoader);
  const genie4ImpulseIntervalMs = options.genie4ImpulseIntervalMs ?? 150;
  const genie4CompleteWaitMs = options.genie4CompleteWaitMs ?? 700;
  const defaultWorkerUrl =
    options.defaultOpenSourceWorkerUrl ??
    process.env.CHARTER_OS_WORKER_URL ??
    'ws://127.0.0.1:8090';
  const isSameWorkerTarget = (candidateUrl: string): boolean => {
    try {
      const a = new URL(candidateUrl);
      const b = new URL(defaultWorkerUrl);
      const normHost = (h: string) =>
        h === 'localhost' || h === '::1' || h === '[::1]' ? '127.0.0.1' : h;
      return (
        a.protocol === b.protocol &&
        normHost(a.hostname) === normHost(b.hostname) &&
        (a.port || (a.protocol === 'wss:' ? '443' : '80')) ===
          (b.port || (b.protocol === 'wss:' ? '443' : '80')) &&
        a.pathname === b.pathname
      );
    } catch {
      return false;
    }
  };
  const getWorkerWsOptions = (targetUrl: string): { headers: Record<string, string> } | undefined => {
    if (!isSameWorkerTarget(targetUrl)) return undefined;
    const token = (options.openSourceWorkerToken ?? process.env.CHARTER_OS_WORKER_TOKEN)?.trim();
    return token ? { headers: { Authorization: `Bearer ${token}` } } : undefined;
  };
  const maxCumulativeSpendUsd = options.maxCumulativeSpendUsd ?? 18.0;
  const dailyRpdLimit = options.dailyRpdLimit ?? 50;
  const maxBurstSeconds = options.maxBurstSeconds ?? 30;
  const maxSessionCostUsd = options.maxSessionCostUsd ?? 3.5;

  const getSpendGuard = () =>
    new SpendGuard({
      ledgerPath: options.ledgerPath,
      maxCumulativeSpendUsd,
      maxSessionCostUsd,
      maxBurstSeconds,
      dailyRpdLimit,
    });

  const readSpendSummary = () => {
    const guard = getSpendGuard();
    const snap = guard.getSnapshot();
    const todayKey = getPacificDateKey();
    return {
      cumulativeActualUsd: snap.cumulativeActualUsd,
      maxCumulativeSpendUsd,
      rpdToday: snap.dailyRequestsByPacificDate[todayKey] ?? 0,
      dailyRpdLimit,
      sessionCount: snap.sessions.length,
    };
  };

  const persistActiveInteraction = (record: { sessionId: string; interactionId: string } | null) => {
    mkdirSync(dirname(options.activeRescuePath), { recursive: true });
    if (!record) {
      if (existsSync(options.activeRescuePath)) {
        rmSync(options.activeRescuePath, { force: true });
      }
      return;
    }
    const tmpPath = `${options.activeRescuePath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      writeFileSync(tmpPath, JSON.stringify(record, null, 2) + '\n', 'utf8');
      renameSync(tmpPath, options.activeRescuePath);
    } catch (err) {
      rmSync(tmpPath, { force: true });
      throw err;
    }
  };

  let lastCancelLatencyMs: number | null = null;
  let startupRescuedCount = 0;

  /** Proven Phase 0 526 ms WS Rescue-Attach: cleanly completes any orphaned Genie 4 interaction left on disk. */
  const rescueOrphanedGenie4Sessions = async (): Promise<number> => {
    if (!existsSync(options.activeRescuePath)) {
      logServerEvent(options.logLevel, 'debug', 'stage-relay', 'startup_rescue_clean', { rescued: 0 });
      return 0;
    }
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      logServerEvent(options.logLevel, 'normal', 'stage-relay', 'startup_rescue_pending_no_api_key', {
        orphanedRescuePending: true,
      });
      return 0;
    }
    const t0 = Date.now();
    try {
      const rec = JSON.parse(readFileSync(options.activeRescuePath, 'utf8')) as {
        sessionId?: string;
        interactionId?: string;
      };
      if (!rec.interactionId) {
        persistActiveInteraction(null);
        return 0;
      }
      const ws = await genie4Client.connectInteraction(apiKey, rec.interactionId);
      await ws.complete().catch(() => {});
      const events: SanitizedWsEvent[] = [];
      const stopTimer = setTimeout(() => {
        try {
          ws.detach();
        } catch {
          // ignore
        }
      }, 3000);
      try {
        for await (const raw of ws.receive()) {
          const ev = raw as { event_type?: string };
          events.push(sanitizeWsEvent(ev, 0));
          if (ev.event_type === 'interaction.completed') break;
        }
      } finally {
        clearTimeout(stopTimer);
      }
      const usage = extractUsageFromTerminalEvent(events);
      if (rec.sessionId) {
        const guard = getSpendGuard();
        try {
          guard.settleSession({
            sessionId: rec.sessionId,
            interactionId: rec.interactionId,
            framesEmitted: Math.round((usage.outputTokens ?? 0) / GENIE4_TOKENS_PER_FRAME),
            totalOutputTokens: usage.outputTokens ?? undefined,
            totalInputTokens: usage.inputTokens ?? undefined,
            terminationReason: 'watchdog_cancel',
            status: 'completed',
          });
        } catch {
          // Session may already be settled
        }
      }
      persistActiveInteraction(null);
      startupRescuedCount += 1;
      const rescueLatencyMs = Date.now() - t0;
      logServerEvent(options.logLevel, 'normal', 'stage-relay', 'startup_rescue_completed', {
        sessionId: rec.sessionId ?? null,
        interactionId: rec.interactionId,
        rescueLatencyMs,
        outputTokens: usage.outputTokens ?? null,
      });
      return 1;
    } catch (err) {
      logServerEvent(options.logLevel, 'normal', 'stage-relay', 'startup_rescue_failed', {
        error: err instanceof Error ? err.message : String(err),
        elapsedMs: Date.now() - t0,
      });
      return 0;
    }
  };

  let globalActiveSession: ActiveStageSession | null = null;
  let globalActiveTeardown: ((reason: TerminationReason) => Promise<SessionUsageReceipt | undefined>) | null = null;
  let startingSessionLock: string | null = null;
  let cachedWorkerHello: WorkerHelloMessage | null = null;

  const launchCommand =
    'python bench/colab/ws_worker.py --backend zing-0.5 --precision auto --host 127.0.0.1 --port 8090';

  const probeOpenSourceWorker = async (workerUrlOverride?: string): Promise<WorkerProbeResult> => {
    const targetUrl = workerUrlOverride?.trim() || defaultWorkerUrl;
    if (!isLoopbackUrl(targetUrl)) {
      return {
        online: false,
        busy: false,
        workerUrl: targetUrl,
        launchCommand,
        error: 'Worker URL must be loopback (ws://127.0.0.1 or ws://localhost)',
      };
    }

    // Catch #5: If an active open-source worker stream already owns :8090, return cached status from RAM
    if (globalActiveSession && globalActiveSession.backendId === 'open-source-ws') {
      return {
        online: true,
        busy: true,
        workerUrl: targetUrl,
        worker: cachedWorkerHello ?? undefined,
        launchCommand,
      };
    }

    return new Promise<WorkerProbeResult>((resolveProbe) => {
      let settled = false;
      // Never forward the configured worker bearer token to an arbitrary overridden loopback port/endpoint.
      const wsOpts = getWorkerWsOptions(targetUrl);
      const ws = wsOpts ? new WebSocket(targetUrl, wsOpts) : new WebSocket(targetUrl);
      const finish = (result: WorkerProbeResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
            ws.close();
          }
        } catch {
          // ignore
        }
        resolveProbe(result);
      };

      const timer = setTimeout(() => {
        finish({
          online: false,
          busy: false,
          workerUrl: targetUrl,
          launchCommand,
          error: 'Timed out waiting for worker.hello (350ms)',
        });
      }, 350);

      ws.on('message', (data, isBinary) => {
        if (isBinary) return;
        try {
          const parsed = JSON.parse(data.toString('utf8')) as WorkerHelloMessage;
          if (parsed.type === 'worker.hello') {
            cachedWorkerHello = parsed;
            finish({
              online: true,
              busy: false,
              workerUrl: targetUrl,
              worker: parsed,
              launchCommand,
            });
          }
        } catch {
          // ignore non-JSON
        }
      });

      ws.once('error', (err) => {
        finish({
          online: false,
          busy: false,
          workerUrl: targetUrl,
          launchCommand,
          error: err.message,
        });
      });

      ws.once('close', () => {
        finish({
          online: false,
          busy: false,
          workerUrl: targetUrl,
          launchCommand,
          error: 'Worker closed before emitting worker.hello',
        });
      });
    });
  };

  const getAvailableBackends = (): BackendDescriptor[] => {
    const genieConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
    return [
      {
        id: 'stub',
        label: 'Offline Stub (Built-In)',
        tier: 'offline-stub',
        available: true,
        estimatedCostPerSecUsd: 0,
        defaultBurstSec: 30,
        notes: '$0.00/s built-in 24 fps binary WS stream exercising the exact stage pipe.',
      },
      {
        id: 'open-source-ws',
        label: 'Zing-0.5 Open-Source Worker (Recommended · $0/s)',
        tier: 'open-source',
        available: true,
        estimatedCostPerSecUsd: 0,
        defaultBurstSec: 60,
        notes: `Promoted Apache-2.0 Zing-0.5 causal streaming backend (832x480, live WASD + mid-stream text steering) over ${defaultWorkerUrl} (native Windows SM120 / WSL2 RTX 5090 or Colab SSH tunnel; Iris-5B low-RAM supported).`,
      },
      {
        id: 'baked-splat-3d',
        label: 'Baked 3DGS Splat (WebGL2 · 60–120 FPS · $0/s)',
        tier: 'baked-3dgs',
        available: true,
        estimatedCostPerSecUsd: 0,
        defaultBurstSec: 300,
        notes: 'Browser-local WebGL2 3D Gaussian Splat renderer (.spz / .ply) with 360° permanence, spawnPose clamp, and $0/s streaming.',
      },
      {
        id: 'genie-4-cloud',
        label: 'Genie 4 (Premium Cloud)',
        tier: 'premium-cloud',
        available: genieConfigured,
        reasonUnavailable: genieConfigured
          ? undefined
          : 'Set GEMINI_API_KEY in local .env to unlock optional Premium Cloud bursts.',
        estimatedCostPerSecUsd: GENIE4_ESTIMATED_USD_PER_SEC,
        defaultBurstSec: 20,
        notes: '1280×720 @ 24 fps + 48 kHz Foley/voice (~$0.10/s, SpendGuard + WS Rescue-Attach).',
      },
    ];
  };

  const sendJson = (ws: WebSocket, msg: ServerStageMessage) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  };

  const sendBinaryJpeg = (
    ws: WebSocket,
    session: ActiveStageSession,
    jpeg: Buffer,
    onFrameStored?: (frame: FinishedStageFrame) => void,
  ) => {
    session.latestJpegBuffer = jpeg;
    onFrameStored?.({
      sessionId: session.sessionId,
      projectId: session.projectId,
      roomId: session.roomId,
      backendId: session.backendId,
      modelId: session.modelId,
      jpeg,
      synthIdWatermarked: session.backendId === 'genie-4-cloud',
    });
    session.framesEmitted += 1;

    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > BACKPRESSURE_DROP_BYTES) {
      session.droppedBackpressureFrames += 1;
      return;
    }
    ws.send(makeBinaryFrame(STAGE_BIN_JPEG, jpeg));
  };

  const sendBinaryPcm = (ws: WebSocket, pcm: Buffer) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > BACKPRESSURE_DROP_BYTES * 2) return;
    ws.send(makeBinaryFrame(STAGE_BIN_PCM16, pcm));
  };

  // HTTP upgrade gate for /api/stage
  const allowedHosts = options.allowedHosts ?? LOOPBACK_HOSTS;
  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    let urlObj: URL;
    try {
      urlObj = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (urlObj.pathname !== '/api/stage') return;

    const token = urlObj.searchParams.get('token');
    if (
      !isAllowedHostHeader(req.headers.host, allowedHosts) ||
      !isLoopbackOrigin(req.headers.origin) ||
      !verifyCsrfToken(token, options.csrfToken)
    ) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  };
  options.server.on('upgrade', onUpgrade);

  wss.on('connection', (clientWs) => {
    let ownedSession: ActiveStageSession | null = null;
    let lastFinishedFrame: FinishedStageFrame | null = null;
    let activeScope: { projectId: string; roomId: string } | null = null;

    const recordFinishedFrame = (frame: FinishedStageFrame) => {
      lastFinishedFrame = frame;
    };

    const emitHello = () => {
      sendJson(clientWs, {
        type: 'stage.hello',
        availableBackends: getAvailableBackends(),
        defaultWorkerUrl,
        genie4Configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
        spendSummary: readSpendSummary(),
      });
    };
    emitHello();

    const teardownOwned = async (reason: TerminationReason): Promise<SessionUsageReceipt | undefined> => {
      const s = ownedSession;
      if (!s) return undefined;
      ownedSession = null;
      if (globalActiveSession?.sessionId === s.sessionId) {
        globalActiveSession = null;
        globalActiveTeardown = null;
      }
      const t0 = Date.now();
      try {
        const receipt = await s.terminate(reason);
        const cancelLatencyMs = Date.now() - t0;
        lastCancelLatencyMs = cancelLatencyMs;
        logServerEvent(options.logLevel, 'verbose', 'stage-relay', 'session_settled', {
          sessionId: s.sessionId,
          backendId: s.backendId,
          reason,
          framesEmitted: receipt.framesEmitted,
          estimatedCostUsd: receipt.estimatedCostUsd,
          cancelLatencyMs,
        });
        sendJson(clientWs, {
          type: 'stage.frozen',
          sessionId: s.sessionId,
          receipt,
          spendSummary: readSpendSummary(),
        });
        return receipt;
      } catch (err) {
        logServerEvent(options.logLevel, 'normal', 'stage-relay', 'session_teardown_error', {
          sessionId: s.sessionId,
          backendId: s.backendId,
          reason,
          error: err instanceof Error ? err.message : String(err),
        });
        sendJson(clientWs, {
          type: 'stage.error',
          code: 'TEARDOWN_ERROR',
          message: err instanceof Error ? err.message : String(err),
        });
        return undefined;
      }
    };

    clientWs.on('close', () => {
      void teardownOwned('watchdog_cancel');
    });

    clientWs.on('message', async (raw, isBinary) => {
      if (isBinary) return;
      const parsedFrame = parseClientStageControlFrame(raw);
      if (!parsedFrame.ok) {
        sendJson(clientWs, {
          type: 'stage.error',
          code: parsedFrame.code,
          message: parsedFrame.message,
        });
        return;
      }
      const msg = parsedFrame.message;

      try {
        if (msg.type === 'stage.control') {
          if (ownedSession) {
            await ownedSession.sendControl(msg.control, msg.state);
          }
          return;
        }

        if (msg.type === 'stage.impulse') {
          if (!ownedSession) {
            // Frozen stage: echo deterministic ack for HUD subtitle card ($0)
            sendJson(clientWs, {
              type: 'stage.impulse_ack',
              accepted: true,
              kind: msg.kind,
              text: msg.text,
              speaker: msg.speaker,
              burstTotal: 1,
            });
            return;
          }
          const ack = await ownedSession.sendImpulse(msg.kind, msg.text);
          sendJson(clientWs, {
            type: 'stage.impulse_ack',
            accepted: ack.accepted,
            kind: msg.kind,
            text: msg.text,
            speaker: msg.speaker,
            burstTotal: ack.burstTotal,
            reason: ack.reason,
          });
          return;
        }

        if (msg.type === 'stage.freeze') {
          await teardownOwned(msg.reason ?? 'user_freeze');
          return;
        }

        if (msg.type === 'stage.pin_frame') {
          const validatedSlot = msg.slot;
          const activeFrame: FinishedStageFrame | null =
            ownedSession && ownedSession.latestJpegBuffer
              ? {
                  sessionId: ownedSession.sessionId,
                  projectId: ownedSession.projectId,
                  roomId: ownedSession.roomId,
                  backendId: ownedSession.backendId,
                  modelId: ownedSession.modelId,
                  jpeg: ownedSession.latestJpegBuffer,
                  synthIdWatermarked: ownedSession.backendId === 'genie-4-cloud',
                }
              : lastFinishedFrame;

          const expectedProjectId =
            msg.projectId ?? ownedSession?.projectId ?? activeScope?.projectId;
          const expectedRoomId =
            msg.roomId ?? ownedSession?.roomId ?? activeScope?.roomId;

          if (
            !activeFrame ||
            !expectedProjectId ||
            !expectedRoomId ||
            activeFrame.projectId !== expectedProjectId ||
            activeFrame.roomId !== expectedRoomId
          ) {
            sendJson(clientWs, {
              type: 'stage.error',
              code: 'NO_FRAME_AVAILABLE',
              message: 'No streamed frame in server RAM matches the current project and room to pin.',
            });
            return;
          }

          const targetProject = options.store.getProject(activeFrame.projectId);
          const targetRoom = targetProject?.rooms.find((r) => r.id === activeFrame.roomId);
          if (!targetProject || !targetRoom) {
            if (lastFinishedFrame?.projectId === activeFrame.projectId) {
              lastFinishedFrame = null;
            }
            sendJson(clientWs, {
              type: 'stage.error',
              code: 'NO_FRAME_AVAILABLE',
              message: 'Target project or room no longer exists for the cached frame.',
            });
            return;
          }

          const saved = await options.store.saveRoomAnchor({
            projectId: activeFrame.projectId,
            roomId: activeFrame.roomId,
            slot: validatedSlot,
            imageBuffer: activeFrame.jpeg,
            architecturalOnly: validatedSlot === 'architectural',
            provenanceKind: 'pinned-walk-frame',
            providerId: activeFrame.backendId,
            synthIdWatermarked: activeFrame.synthIdWatermarked,
          });
          sendJson(clientWs, {
            type: 'stage.pinned',
            roomId: activeFrame.roomId,
            slot: validatedSlot,
            anchorRef: saved.anchorRef,
            qualityUsed: saved.qualityUsed,
            project: saved.project,
          });
          return;
        }

        if (msg.type === 'stage.start') {
          // Synchronous in-flight reservation BEFORE any await prevents concurrent stage.start races
          if (
            startingSessionLock ||
            (globalActiveSession && globalActiveSession !== ownedSession)
          ) {
            sendJson(clientWs, {
              type: 'stage.error',
              code: 'SESSION_BUSY',
              message: `Another stage session (${globalActiveSession?.sessionId ?? startingSessionLock}) is already active.`,
            });
            return;
          }

          const sessionId = `${msg.backendId}-${randomUUID().slice(0, 8)}`;
          startingSessionLock = sessionId;
          try {
            if (ownedSession) {
              await teardownOwned('room_exit');
            }
            if (clientWs.readyState !== WebSocket.OPEN) {
              return;
            }
            if (globalActiveSession) {
              sendJson(clientWs, {
                type: 'stage.error',
                code: 'SESSION_BUSY',
                message: `Another stage session (${globalActiveSession.sessionId}) is already active.`,
              });
              return;
            }

            const project = options.store.getProject(msg.projectId);
            if (!project) {
              sendJson(clientWs, { type: 'stage.error', code: 'PROJECT_NOT_FOUND', message: 'Project not found' });
              return;
            }
            const room = project.rooms.find((r) => r.id === msg.roomId);
            if (!room) {
              sendJson(clientWs, { type: 'stage.error', code: 'ROOM_NOT_FOUND', message: 'Room not found' });
              return;
            }

            activeScope = { projectId: project.id, roomId: room.id };
            if (
              lastFinishedFrame &&
              (lastFinishedFrame.projectId !== project.id || lastFinishedFrame.roomId !== room.id)
            ) {
              lastFinishedFrame = null;
            }

            // Resolve anchor via 4-tier Hybrid Anchor Precedence Ladder
            let seedImage: SeedImagePayload | undefined;
            let rawAnchorBuf: Buffer | null = null;
            if (msg.useAnchor) {
              const resolved = resolveRoomAnchor(room, {
                fromRoomId: msg.fromRoomId,
                roomVisualKey: msg.roomVisualKey,
                presentEntityIds: msg.presentEntityIds,
              });
              if (resolved.anchor) {
                const filename = resolved.anchor.relativePath.replace(/^anchors\//, '');
                const buf = options.store.readAnchorBuffer(project.id, filename);
                if (buf && buf.byteLength <= ANCHOR_MAX_BYTES) {
                  rawAnchorBuf = buf;
                  seedImage = {
                    mimeType: 'image/jpeg',
                    base64Data: buf.toString('base64'),
                    byteLength: buf.byteLength,
                    width: 1280,
                    height: 720,
                  };
                }
              }
            }

            const compiledSeed = compileRoomSeed(project, room.id, { seedImage });
            const narration =
              msg.narration || `Stepping into ${room.name}. ${room.ambient.lightingPrompt}.`;

            // ── BACKEND 1: OFFLINE STUB ($0.00/s) ───────────────────────────────
            if (msg.backendId === 'stub') {
              const ttffMs = msg.ttffMode === 'rehearsal' ? 5500 : 220;
              sendJson(clientWs, {
                type: 'stage.warming_up',
                sessionId,
                roomId: room.id,
                backendId: 'stub',
                modelId: 'stub-canvas-24fps',
                estimatedTtffMs: ttffMs,
                narration,
              });

              const roomHash = Array.from(room.id).reduce((acc, ch) => acc + ch.charCodeAt(0), 1);
              const frameJpeg =
                rawAnchorBuf ?? (await encodeAnchorJpeg(await generateSyntheticRoomImage(roomHash), ANCHOR_MAX_BYTES)).buffer;
              if (clientWs.readyState !== WebSocket.OPEN) {
                return;
              }

              let timer: ReturnType<typeof setInterval> | null = null;
              let ended = false;
              const startedAtMs = Date.now();

              const session: ActiveStageSession = {
                sessionId,
                projectId: project.id,
                roomId: room.id,
                backendId: 'stub',
                modelId: 'stub-canvas-24fps',
                startedAtMs,
                framesEmitted: 0,
                droppedBackpressureFrames: 0,
                lastImpulseAtMs: -Infinity,
                latestJpegBuffer: frameJpeg,
                async sendControl() {
                  // Client renders immediate local WASD parallax on Stub frames
                },
                async sendImpulse(_kind, _text) {
                  const now = Date.now();
                  if (now - session.lastImpulseAtMs < 2000) {
                    return { accepted: false, burstTotal: 0, reason: 'cooldown_active' };
                  }
                  session.lastImpulseAtMs = now;
                  return { accepted: true, burstTotal: 10 };
                },
                async terminate(reason) {
                  if (ended) {
                    return {
                      sessionId,
                      durationMs: Date.now() - startedAtMs,
                      framesEmitted: session.framesEmitted,
                      estimatedCostUsd: 0,
                      terminationReason: reason,
                    };
                  }
                  ended = true;
                  if (timer) {
                    clearInterval(timer);
                    timer = null;
                  }
                  return {
                    sessionId,
                    durationMs: Math.max(42, Date.now() - startedAtMs),
                    framesEmitted: session.framesEmitted,
                    totalOutputTokens: 0,
                    estimatedCostUsd: 0,
                    terminationReason: reason,
                  };
                },
              };

              ownedSession = session;
              globalActiveSession = session;
              globalActiveTeardown = teardownOwned;
              if (startingSessionLock === sessionId) {
                startingSessionLock = null;
              }

              await new Promise((r) => setTimeout(r, ttffMs));
              if (ended || clientWs.readyState !== WebSocket.OPEN) {
                if (!ended) await teardownOwned('watchdog_cancel');
                return;
              }

              const stubCaps: WorldModelCapabilities = {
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

              sendJson(clientWs, {
                type: 'stage.live',
                sessionId,
                roomId: room.id,
                backendId: 'stub',
                modelId: 'stub-canvas-24fps',
                nativeWidth: 1280,
                nativeHeight: 720,
                targetFps: 24,
                gpuName: 'Local CPU Stub',
                capabilities: stubCaps,
                maxBurstSec: msg.burstDurationSec,
                estimatedCostPerSecUsd: 0,
              });

              // Stream initial JPEG frame immediately, then heartbeat frame ticks at 24 fps
              sendBinaryJpeg(clientWs, session, frameJpeg, recordFinishedFrame);
              timer = setInterval(() => {
                if (ended || clientWs.readyState !== WebSocket.OPEN) return;
                sendBinaryJpeg(clientWs, session, frameJpeg, recordFinishedFrame);
              }, 42);
              return;
            }

            // ── BACKEND 2: OPEN-SOURCE WS WORKER (Colab SSH Tunnel / WSL2 5090, $0.00/s) ──
            if (msg.backendId === 'open-source-ws') {
              const targetUrl = msg.workerUrl?.trim() || defaultWorkerUrl;
              if (!isLoopbackUrl(targetUrl)) {
                sendJson(clientWs, {
                  type: 'stage.error',
                  code: 'NON_LOOPBACK_WORKER',
                  message: `Refusing non-loopback worker URL "${targetUrl}". Tunnel remote Colab GPUs to ws://127.0.0.1:8090.`,
                });
                return;
              }

              sendJson(clientWs, {
                type: 'stage.warming_up',
                sessionId,
                roomId: room.id,
                backendId: 'open-source-ws',
                modelId: 'connecting-worker',
                estimatedTtffMs: 1500,
                narration,
              });

              let workerWs: WebSocket;
              const earlyWorkerMessages: Array<{ data: unknown; isBin: boolean }> = [];
              let workerMsgHandler: ((data: unknown, isBin: boolean) => void) | null = null;
              let workerErrorHandler: ((err: unknown) => void) | null = null;
              let earlyWorkerError: unknown = null;
              let hasEarlyWorkerError = false;
              let connectSettled = false;
              try {
                workerWs = await new Promise<WebSocket>((resolveWs, rejectWs) => {
                  const wsOpts = getWorkerWsOptions(targetUrl);
                  const ws = wsOpts ? new WebSocket(targetUrl, wsOpts) : new WebSocket(targetUrl);
                  // Buffer messages arriving immediately upon connect (e.g., worker.hello) BEFORE open resolves!
                  ws.on('message', (data, isBin) => {
                    if (workerMsgHandler) {
                      workerMsgHandler(data, isBin);
                    } else {
                      earlyWorkerMessages.push({ data, isBin });
                    }
                  });
                  const connectTimer = setTimeout(() => {
                    if (connectSettled) return;
                    connectSettled = true;
                    ws.terminate();
                    rejectWs(new Error(`Timed out connecting to open-source worker at ${targetUrl}`));
                  }, 4000);
                  ws.once('open', () => {
                    if (connectSettled) return;
                    connectSettled = true;
                    clearTimeout(connectTimer);
                    resolveWs(ws);
                  });
                  // Keep a persistent 'error' listener for the entire socket lifetime so post-open
                  // errors never throw an uncaught EventEmitter 'error' and crash Node.js.
                  ws.on('error', (err) => {
                    if (!connectSettled) {
                      connectSettled = true;
                      clearTimeout(connectTimer);
                      rejectWs(err);
                      return;
                    }
                    if (workerErrorHandler) {
                      workerErrorHandler(err);
                    } else if (!hasEarlyWorkerError) {
                      hasEarlyWorkerError = true;
                      earlyWorkerError = err;
                    }
                  });
                });
              } catch (err) {
                sendJson(clientWs, {
                  type: 'stage.error',
                  code: 'WORKER_UNREACHABLE',
                  message: `Cannot reach open-source GPU worker at ${targetUrl}. Start a Colab SSH tunnel or WSL2 Zing-0.5 / Iris-5B worker first (${err instanceof Error ? err.message : String(err)}).`,
                });
                return;
              }

              if (clientWs.readyState !== WebSocket.OPEN) {
                try {
                  workerWs.close();
                } catch {
                  // ignore
                }
                return;
              }

              let ended = false;
              let liveEmitted = false;
              let hello: WorkerHelloMessage = {
                type: 'worker.hello',
                modelId: 'open-source-world-model',
                nativeWidth: 832,
                nativeHeight: 480,
                targetFps: 24,
                gpuName: 'Remote GPU Worker',
                capabilities: {},
              };
              const startedAtMs = Date.now();
              let pacer: FramePacer | null = null;

              const session: ActiveStageSession = {
                sessionId,
                projectId: project.id,
                roomId: room.id,
                backendId: 'open-source-ws',
                modelId: hello.modelId,
                startedAtMs,
                framesEmitted: 0,
                droppedBackpressureFrames: 0,
                lastImpulseAtMs: -Infinity,
                latestJpegBuffer: rawAnchorBuf,
                async sendControl(control, state) {
                  if (workerWs.readyState === WebSocket.OPEN) {
                    workerWs.send(
                      JSON.stringify({
                        event_type: 'user_action',
                        action: state === 'down' ? 'key_down' : 'key_up',
                        input: CONTROL_TO_GENIE_KEY[control],
                      }),
                    );
                  }
                },
                async sendImpulse(kind, text) {
                  if (hello.capabilities.supportsMidSessionTextSteering === false) {
                    return { accepted: false, burstTotal: 0, reason: 'model_no_mid_session_text' };
                  }
                  const now = Date.now();
                  if (now - session.lastImpulseAtMs < 2000) {
                    return { accepted: false, burstTotal: 0, reason: 'cooldown_active' };
                  }
                  session.lastImpulseAtMs = now;
                  if (workerWs.readyState === WebSocket.OPEN) {
                    workerWs.send(JSON.stringify(formatGenie4InputEvent({ kind, text })));
                  }
                  return { accepted: true, burstTotal: 1 };
                },
                async terminate(reason) {
                  if (ended) {
                    return {
                      sessionId,
                      durationMs: Date.now() - startedAtMs,
                      framesEmitted: session.framesEmitted,
                      estimatedCostUsd: 0,
                      terminationReason: reason,
                    };
                  }
                  ended = true;
                  pacer?.stop();
                  try {
                    if (workerWs.readyState === WebSocket.OPEN) {
                      workerWs.send(JSON.stringify({ type: 'worker.stop', reason }));
                    }
                    workerWs.close();
                  } catch {
                    // ignore
                  }
                  return {
                    sessionId,
                    durationMs: Math.max(42, Date.now() - startedAtMs),
                    framesEmitted: session.framesEmitted,
                    estimatedCostUsd: 0,
                    terminationReason: reason,
                  };
                },
              };

              ownedSession = session;
              globalActiveSession = session;
              globalActiveTeardown = teardownOwned;

              const emitLiveOnce = () => {
                if (liveEmitted || ended) return;
                liveEmitted = true;
                cachedWorkerHello = hello;
                session.modelId = hello.modelId;
                const intervalMs = Math.max(25, Math.round(1000 / Math.max(1, hello.targetFps)));
                pacer = new FramePacer(
                  intervalMs,
                  (jpeg) => sendBinaryJpeg(clientWs, session, jpeg, recordFinishedFrame),
                  () => {
                    session.droppedBackpressureFrames += 1;
                  },
                );
                pacer.start();

                const caps: WorldModelCapabilities = {
                  providerId: hello.modelId,
                  paradigm: 'pixel-stream',
                  renderSurfaceKind: 'canvas-frames',
                  requiresSeedImage: hello.capabilities.requiresSeedImage ?? false,
                  maxSeedImageBytes: ANCHOR_MAX_BYTES,
                  supportsMidSessionTextSteering:
                    hello.capabilities.supportsMidSessionTextSteering ?? true,
                  supportsCausalPromptRules: hello.capabilities.supportsCausalPromptRules ?? false,
                  supportsContinuousMouseYawPitch:
                    hello.capabilities.supportsContinuousMouseYawPitch ?? false,
                  nativeAudioOutput: hello.capabilities.nativeAudioOutput ?? false,
                  supportsNativePause: true,
                  maxSessionDurationSec: null,
                  recommendedBurstSec: 60,
                  estimatedCostPerSecUsd: 0,
                };

                sendJson(clientWs, {
                  type: 'stage.live',
                  sessionId,
                  roomId: room.id,
                  backendId: 'open-source-ws',
                  modelId: hello.modelId,
                  nativeWidth: hello.nativeWidth,
                  nativeHeight: hello.nativeHeight,
                  targetFps: hello.targetFps,
                  gpuName: hello.gpuName,
                  capabilities: caps,
                  maxBurstSec: msg.burstDurationSec,
                  estimatedCostPerSecUsd: 0,
                });
              };

              workerMsgHandler = (data, isBin) => {
                if (ended) return;
                const frame = parseWorkerFrame(data, isBin);
                if (frame.kind === 'jpeg') {
                  emitLiveOnce();
                  pacer?.push(frame.payload);
                } else if (frame.kind === 'pcm16') {
                  sendBinaryPcm(clientWs, frame.payload);
                } else if (frame.kind === 'hello') {
                  hello = frame.message;
                  emitLiveOnce();
                } else if (frame.kind === 'error') {
                  sendJson(clientWs, {
                    type: 'stage.error',
                    code: 'WORKER_ERROR',
                    message: frame.message,
                  });
                }
              };

              workerWs.on('close', () => {
                if (!ended) {
                  void teardownOwned('provider_eof');
                }
              });

              let workerErrorHandled = false;
              workerErrorHandler = (err) => {
                if (ended || workerErrorHandled) return;
                workerErrorHandled = true;
                const detail = err instanceof Error ? err.message : String(err);
                const sanitized = Array.from(detail, (ch) =>
                  ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch,
                )
                  .join('')
                  .replace(/\s+/g, ' ')
                  .trim()
                  .slice(0, 240);
                sendJson(clientWs, {
                  type: 'stage.error',
                  code: 'WORKER_ERROR',
                  message: `Open-source worker socket error: ${sanitized || 'connection failed'}`,
                });
                void teardownOwned('error');
              };

              if (hasEarlyWorkerError) {
                workerErrorHandler(earlyWorkerError);
                return;
              }

              // Replay any messages (such as worker.hello) that arrived right as the socket opened
              while (earlyWorkerMessages.length > 0) {
                const item = earlyWorkerMessages.shift()!;
                workerMsgHandler(item.data, item.isBin);
              }

              // Send world_setup seed immediately to worker
              try {
                workerWs.send(JSON.stringify(formatGenie4WorldSetupPayload(compiledSeed)));
              } catch (sendErr) {
                await teardownOwned('error');
                throw sendErr;
              }
              return;
            }

            // ── BACKEND 3: GENIE 4 PREMIUM CLOUD (~$0.10/s, strict opt-in + SpendGuard) ──
            if (msg.backendId === 'genie-4-cloud') {
              const apiKey = process.env.GEMINI_API_KEY?.trim();
              if (!apiKey) {
                sendJson(clientWs, {
                  type: 'stage.error',
                  code: 'GENIE4_NO_KEY',
                  message: 'GEMINI_API_KEY is not configured in server environment.',
                });
                return;
              }
              if (!msg.confirmPaidSpend) {
                sendJson(clientWs, {
                  type: 'stage.error',
                  code: 'PAID_SPEND_UNCONFIRMED',
                  message: 'Explicit confirmPaidSpend opt-in is required before launching Genie 4 Premium Cloud (~$0.10/s).',
                });
                return;
              }

              // Verify optional @google/genai peer BEFORE guard.reserveSession() so missing SDK never leaks a reservation
              if (!usesCustomGenieFactory) {
                try {
                  await genie4SdkLoader();
                } catch (err) {
                  if (err instanceof Genie4SdkNotInstalledError) {
                    sendJson(clientWs, {
                      type: 'stage.error',
                      code: err.code,
                      message: err.message,
                    });
                    return;
                  }
                  throw err;
                }
              }

              if (clientWs.readyState !== WebSocket.OPEN) {
                return;
              }

              const guard = getSpendGuard();
              const burstSec = Math.min(maxBurstSeconds, Math.max(5, msg.burstDurationSec));
              // Reserve budget INCLUDING empirical +8 frame ($0.0336) flush tail before calling interactions.create
              guard.reserveSession({
                sessionId,
                providerId: 'genie-4',
                roomId: room.id,
                plannedBurstSec: burstSec,
                costPerSecUsd: GENIE4_ESTIMATED_USD_PER_SEC,
              });

              let interactionId: string | null = null;
              let upstream: Genie4UpstreamSession | null = null;
              let sessionAssigned = false;

              const cleanupFailedSetup = async (
                reason: TerminationReason,
                status: 'failed' | 'cancelled',
                attemptRescueConnect: boolean,
              ) => {
                if (sessionAssigned) {
                  await teardownOwned(reason);
                  return;
                }
                if (upstream) {
                  try {
                    await upstream.complete();
                  } catch {
                    // ignore
                  }
                  try {
                    upstream.detach();
                  } catch {
                    // ignore
                  }
                  upstream = null;
                } else if (attemptRescueConnect && interactionId) {
                  try {
                    const rescueWs = await genie4Client.connectInteraction(apiKey, interactionId);
                    await rescueWs.complete().catch(() => {});
                    try {
                      rescueWs.detach();
                    } catch {
                      // ignore
                    }
                  } catch {
                    // ignore
                  }
                }
                persistActiveInteraction(null);
                try {
                  getSpendGuard().settleSession({
                    sessionId,
                    ...(interactionId ? { interactionId } : {}),
                    framesEmitted: 0,
                    totalOutputTokens: 0,
                    totalInputTokens: 0,
                    actualCostUsd: 0,
                    terminationReason: reason,
                    status,
                  });
                } catch {
                  // Session may already be settled
                }
              };

              try {
                sendJson(clientWs, {
                  type: 'stage.warming_up',
                  sessionId,
                  roomId: room.id,
                  backendId: 'genie-4-cloud',
                  modelId: 'genie-4',
                  estimatedTtffMs: 4500,
                  narration,
                });

                const interaction = await genie4Client.createInteraction(apiKey);
                interactionId = interaction.id;
                guard.attachInteractionId(sessionId, interactionId);
                persistActiveInteraction({ sessionId, interactionId });

                if (clientWs.readyState !== WebSocket.OPEN) {
                  await cleanupFailedSetup('watchdog_cancel', 'cancelled', true);
                  return;
                }

                upstream = await genie4Client.connectInteraction(apiKey, interactionId);

                if (clientWs.readyState !== WebSocket.OPEN) {
                  await cleanupFailedSetup('watchdog_cancel', 'cancelled', false);
                  return;
                }

                const boundInteractionId = interactionId;
                const boundUpstream = upstream;
                let ended = false;
                let completeSent = false;
                let cutoffTriggered = false;
                let liveEmitted = false;
                const startedAtMs = Date.now();
                const wsEvents: SanitizedWsEvent[] = [];
                // Empirical Phase 0 compensation: send complete() 8 frames early to absorb 2-step flush tail
                const maxCutoffFrames =
                  options.genie4MaxCutoffFrames ??
                  Math.max(24, burstSec * GENIE4_FPS - GENIE4_FLUSH_TAIL_FRAMES);

                const triggerComplete = async () => {
                  if (completeSent) return;
                  completeSent = true;
                  try {
                    await boundUpstream.complete();
                  } catch {
                    // fallback to WS Rescue-Attach handled by rescue routine
                  }
                };

                const session: ActiveStageSession = {
                  sessionId,
                  projectId: project.id,
                  roomId: room.id,
                  backendId: 'genie-4-cloud',
                  modelId: 'genie-4',
                  startedAtMs,
                  framesEmitted: 0,
                  droppedBackpressureFrames: 0,
                  lastImpulseAtMs: -Infinity,
                  latestJpegBuffer: rawAnchorBuf,
                  async sendControl(control, state) {
                    if (ended || completeSent) return;
                    await boundUpstream.send({
                      event_type: 'user_action',
                      action: state === 'down' ? 'key_down' : 'key_up',
                      input: CONTROL_TO_GENIE_KEY[control],
                    } as { event_type: string });
                  },
                  async sendImpulse(kind, text) {
                    if (ended || completeSent) {
                      return { accepted: false, burstTotal: 0, reason: 'session_ended' };
                    }
                    const now = Date.now();
                    if (now - session.lastImpulseAtMs < 2000) {
                      return { accepted: false, burstTotal: 0, reason: 'cooldown_active' };
                    }
                    session.lastImpulseAtMs = now;
                    // Empirically proven Phase 0 10x @ 150ms burst (+$0.00047, 2.0s onset, zero camera cut)
                    const wireEvt = formatGenie4InputEvent({ kind, text });
                    void (async () => {
                      for (let i = 0; i < 10; i++) {
                        if (ended || completeSent) break;
                        await boundUpstream.send(wireEvt as { event_type: string }).catch(() => {});
                        if (i < 9) await new Promise((r) => setTimeout(r, genie4ImpulseIntervalMs));
                      }
                    })();
                    return { accepted: true, burstTotal: 10 };
                  },
                  async terminate(reason) {
                    if (ended) {
                      return {
                        sessionId,
                        providerInteractionId: boundInteractionId,
                        durationMs: Date.now() - startedAtMs,
                        framesEmitted: session.framesEmitted,
                        estimatedCostUsd: 0,
                        terminationReason: reason,
                      };
                    }
                    ended = true;
                    await triggerComplete();
                    // Wait briefly for interaction.completed usage ledger
                    await new Promise((r) => setTimeout(r, genie4CompleteWaitMs));
                    try {
                      boundUpstream.detach();
                    } catch {
                      // ignore
                    }
                    const extracted = extractUsageFromTerminalEvent(wsEvents);
                    const outputTokens =
                      extracted.outputTokens ?? session.framesEmitted * GENIE4_TOKENS_PER_FRAME;
                    const inputTokens = extracted.inputTokens ?? 0;
                    const actualUsd = computeActualGenie4CostUsd(outputTokens, inputTokens);
                    getSpendGuard().settleSession({
                      sessionId,
                      interactionId: boundInteractionId,
                      framesEmitted: session.framesEmitted,
                      totalOutputTokens: outputTokens,
                      totalInputTokens: inputTokens,
                      actualCostUsd: actualUsd,
                      terminationReason: reason,
                      status: reason === 'error' ? 'failed' : 'completed',
                    });
                    persistActiveInteraction(null);
                    return {
                      sessionId,
                      providerInteractionId: boundInteractionId,
                      durationMs: Math.max(42, Date.now() - startedAtMs),
                      framesEmitted: session.framesEmitted,
                      totalInputTokens: inputTokens,
                      totalOutputTokens: outputTokens,
                      estimatedCostUsd: actualUsd,
                      terminationReason: reason,
                    };
                  },
                };

                ownedSession = session;
                globalActiveSession = session;
                globalActiveTeardown = teardownOwned;
                sessionAssigned = true;

                // Pump upstream Genie 4 WebSocket -> binary 0x01 JPEG + 0x02 PCM down to browser
                await boundUpstream.send(formatGenie4WorldSetupPayload(compiledSeed));

                if (clientWs.readyState !== WebSocket.OPEN) {
                  await teardownOwned('watchdog_cancel');
                  return;
                }

                void (async () => {
                  try {
                    for await (const rawEv of boundUpstream.receive()) {
                      const ev = rawEv as {
                        event_type?: string;
                        delta?: { type?: string; data?: string };
                        error?: { message?: string };
                        message?: string;
                      };
                      if (ev.event_type !== 'step.delta') {
                        wsEvents.push(sanitizeWsEvent(ev, Date.now() - startedAtMs));
                      }
                      if (ev.event_type === 'error' || ev.event_type === 'interaction.error') {
                        sendJson(clientWs, {
                          type: 'stage.error',
                          code: 'GENIE4_ERROR',
                          message: ev.error?.message ?? ev.message ?? 'Genie 4 stream error',
                        });
                        await teardownOwned('error');
                        break;
                      }
                      if (ev.event_type === 'step.delta' && ev.delta?.type === 'video' && ev.delta.data) {
                        if (!liveEmitted) {
                          liveEmitted = true;
                          sendJson(clientWs, {
                            type: 'stage.live',
                            sessionId,
                            roomId: room.id,
                            backendId: 'genie-4-cloud',
                            modelId: 'genie-4',
                            nativeWidth: 1280,
                            nativeHeight: 720,
                            targetFps: 24,
                            gpuName: 'Google Cloud Genie 4',
                            capabilities: {
                              providerId: 'genie-4',
                              paradigm: 'pixel-stream',
                              renderSurfaceKind: 'canvas-frames',
                              requiresSeedImage: false,
                              maxSeedImageBytes: ANCHOR_MAX_BYTES,
                              supportsMidSessionTextSteering: true,
                              supportsCausalPromptRules: true,
                              supportsContinuousMouseYawPitch: false,
                              nativeAudioOutput: true,
                              supportsNativePause: false,
                              maxSessionDurationSec: 120,
                              recommendedBurstSec: burstSec,
                              estimatedCostPerSecUsd: GENIE4_ESTIMATED_USD_PER_SEC,
                            },
                            maxBurstSec: burstSec,
                            estimatedCostPerSecUsd: GENIE4_ESTIMATED_USD_PER_SEC,
                          });
                        }
                        const jpeg = Buffer.from(ev.delta.data, 'base64');
                        sendBinaryJpeg(clientWs, session, jpeg, recordFinishedFrame);
                        if (!completeSent && session.framesEmitted >= maxCutoffFrames) {
                          cutoffTriggered = true;
                          await triggerComplete();
                        }
                      } else if (
                        ev.event_type === 'step.delta' &&
                        ev.delta?.type === 'audio' &&
                        ev.delta.data
                      ) {
                        sendBinaryPcm(clientWs, Buffer.from(ev.delta.data, 'base64'));
                      } else if (ev.event_type === 'interaction.completed') {
                        if (!ended) {
                          await teardownOwned(cutoffTriggered ? 'budget_cap' : 'provider_eof');
                        }
                        break;
                      }
                    }
                  } catch (err) {
                    if (!ended) {
                      sendJson(clientWs, {
                        type: 'stage.error',
                        code: 'GENIE4_STREAM_CLOSED',
                        message: err instanceof Error ? err.message : String(err),
                      });
                      await teardownOwned('error');
                    }
                  }
                })();
              } catch (setupErr) {
                await cleanupFailedSetup('error', 'failed', false);
                throw setupErr;
              }
            }
          } finally {
            if (startingSessionLock === sessionId) {
              startingSessionLock = null;
            }
          }
        }
      } catch (err) {
        sendJson(clientWs, {
          type: 'stage.error',
          code: 'STAGE_ERROR',
          message: err instanceof Error ? err.message : String(err),
        });
      }
    });
  });

  const cancelActiveSession = async (
    reason: TerminationReason = 'watchdog_cancel',
  ): Promise<StageCancelResult> => {
    const active = globalActiveSession;
    if (!active) {
      return {
        cancelled: false,
        sessionId: null,
        backendId: null,
        cancelLatencyMs: 0,
      };
    }
    const t0 = Date.now();
    const { sessionId, backendId } = active;
    const teardown = globalActiveTeardown;
    let receipt: SessionUsageReceipt | undefined;
    if (teardown) {
      receipt = await teardown(reason);
    } else {
      globalActiveSession = null;
      globalActiveTeardown = null;
      receipt = await active.terminate(reason);
    }
    const cancelLatencyMs = Date.now() - t0;
    lastCancelLatencyMs = cancelLatencyMs;
    logServerEvent(options.logLevel, 'normal', 'stage-relay', 'rapid_cancel_settled', {
      sessionId,
      backendId,
      reason,
      cancelLatencyMs,
      estimatedCostUsd: receipt?.estimatedCostUsd ?? 0,
    });
    return {
      cancelled: true,
      sessionId,
      backendId,
      cancelLatencyMs,
      ...(receipt ? { receipt } : {}),
    };
  };

  const getHealthSnapshot = (): StageHealthSnapshot => ({
    active: globalActiveSession !== null,
    backendId: globalActiveSession?.backendId ?? null,
    sessionId: globalActiveSession?.sessionId ?? null,
    orphanedRescuePending:
      globalActiveSession?.backendId !== 'genie-4-cloud' && existsSync(options.activeRescuePath),
    lastCancelLatencyMs,
    startupRescuedCount,
  });

  return {
    rescueOrphanedGenie4Sessions,
    probeOpenSourceWorker,
    cancelActiveSession,
    getHealthSnapshot,
    async close() {
      options.server.off('upgrade', onUpgrade);
      startingSessionLock = null;
      if (globalActiveSession) {
        await globalActiveSession.terminate('watchdog_cancel').catch(() => {});
        globalActiveSession = null;
        globalActiveTeardown = null;
      }
      for (const client of wss.clients) {
        try {
          client.terminate();
        } catch {
          // ignore
        }
      }
      await new Promise<void>((resolveClose) => {
        wss.close(() => resolveClose());
      });
    },
  };
}
