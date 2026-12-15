// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/api.ts
// Browser-only loopback API client for Charter Worlds (Stub / Open-Source WS / Phase 2 Sidecar).
// Never accesses GEMINI_API_KEY; attaches per-boot X-Charter-Token CSRF header on mutations.

import type { WorldModelCapabilities, WorldSeedPayload } from '../adapters/world-model-adapter.js';
import type { RpgVoiceStem } from '../shared/living-schema.js';
import type { PromptLintResult } from '../shared/prompt-compiler.js';
import type {
  RpgSessionState,
  RpgVisualBeat,
  WorkerProbeResult,
} from '../shared/rpg-types.js';
import type {
  AnchorImageRef,
  BakedSplatRef,
  BundleManifest,
  BundleOmittedAsset,
  CaptureEnvelope,
  SpdxAssetLicense,
  StandeeVisual,
  WalkWorldProject,
} from '../shared/schema.js';
import type { SplatFormat } from '../shared/splat-codec.js';
import type { FidelityReport } from '../shared/wf-importer.js';

export type ClientAnchorSlot =
  | 'canonical'
  | 'architectural'
  | `entry:${string}`
  | `variant:${string}`;

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly expectedPath?: string;

  constructor(message: string, status: number, code?: string, expectedPath?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.expectedPath = expectedPath;
  }
}

export interface BootstrapResponse {
  appName: string;
  phase: string;
  csrfToken: string;
  stageWsPath?: string;
  defaultOpenSourceWorkerUrl?: string;
  genie4Configured?: boolean;
  genie4SdkInstalled?: boolean;
  limits: {
    anchorMaxBytes: number;
    webrtcSctpMaxBytes: number;
    splatMaxBytes?: number;
  };
  backend: WorldModelCapabilities & { liveEnabled: boolean };
  spendSummary: {
    cumulativeActualUsd: number;
    maxCumulativeSpendUsd: number;
    rpdToday: number;
    dailyRpdLimit: number;
    sessionCount: number;
  };
}

export interface ProjectSummary {
  id: string;
  name: string;
  genre: string;
  roomCount: number;
  anchoredRoomCount: number;
  exitCount: number;
  buildingCount: number;
  updatedAt: string;
  importedFromWorldForge: boolean;
}

export interface RoomCompiledDiagnostic {
  seed: WorldSeedPayload;
  architecturalSeed: WorldSeedPayload;
  lint: PromptLintResult;
  wireBytes: number;
  wireBytesWithAnchor: number;
}

export interface ProjectBundleResponse {
  project: WalkWorldProject;
  compiledRooms: Record<string, RoomCompiledDiagnostic>;
}

export interface Phase2SplitExportResponse {
  hostPackId: string;
  startingZoneId: string;
  contentPack: Record<string, unknown>;
  manifest: Record<string, unknown>;
  stageManifest: Record<string, unknown>;
}

let cachedCsrfToken = '';

export const DEFAULT_JSON_TIMEOUT_MS = 30_000;
export const DEFAULT_BINARY_TIMEOUT_MS = 120_000;

export interface RequestJsonOptions extends RequestInit {
  timeoutMs?: number;
}

export interface BinaryTransferOptions {
  timeoutMs?: number;
  signal?: AbortSignal | null;
}

function createAbortDomException(): Error {
  if (typeof DOMException === 'function') {
    return new DOMException('The operation was aborted.', 'AbortError');
  }
  const fallback = new Error('The operation was aborted.');
  fallback.name = 'AbortError';
  return fallback;
}

function composeAbortSignal(
  callerSignal: AbortSignal | null | undefined,
  timeoutSignal: AbortSignal,
): AbortSignal {
  if (!callerSignal) return timeoutSignal;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([callerSignal, timeoutSignal]);
  }
  const fallback = new AbortController();
  if (callerSignal.aborted) {
    fallback.abort(callerSignal.reason);
  } else if (timeoutSignal.aborted) {
    fallback.abort(timeoutSignal.reason);
  } else {
    callerSignal.addEventListener('abort', () => fallback.abort(callerSignal.reason), {
      once: true,
    });
    timeoutSignal.addEventListener('abort', () => fallback.abort(timeoutSignal.reason), {
      once: true,
    });
  }
  return fallback.signal;
}

async function runWithFetchTimeout<T>(
  label: string,
  defaultTimeoutMs: number,
  opts: BinaryTransferOptions | undefined,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const callerSignal = opts?.signal ?? undefined;
  if (callerSignal?.aborted) {
    throw callerSignal.reason ?? createAbortDomException();
  }
  const rawTimeout = opts?.timeoutMs ?? defaultTimeoutMs;
  const effectiveTimeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : defaultTimeoutMs;

  const timeoutController = new AbortController();
  const timeoutError = new ApiError(
    `Request timed out after ${effectiveTimeoutMs}ms (${label})`,
    408,
    'REQUEST_TIMEOUT',
  );
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let onCallerAbort: (() => void) | null = null;

  const composedSignal = composeAbortSignal(callerSignal, timeoutController.signal);

  const abortPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      timeoutController.abort(timeoutError);
      reject(timeoutError);
    }, effectiveTimeoutMs);

    if (callerSignal) {
      onCallerAbort = () => {
        if (!timedOut) {
          reject(callerSignal.reason ?? createAbortDomException());
        }
      };
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  });

  try {
    return await Promise.race([work(composedSignal), abortPromise]);
  } catch (err) {
    if (timedOut && !callerSignal?.aborted) {
      throw timeoutError;
    }
    throw err;
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
    if (callerSignal && onCallerAbort) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }
}

export async function requestJson<T>(url: string, init?: RequestJsonOptions): Promise<T> {
  const { timeoutMs, signal: callerSignal, ...fetchInit } = init ?? {};
  const headers = new Headers(fetchInit.headers ?? {});
  const method = (fetchInit.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    headers.set('Content-Type', 'application/json');
    if (cachedCsrfToken) {
      headers.set('X-Charter-Token', cachedCsrfToken);
    }
  }
  return runWithFetchTimeout(
    `${method} ${url}`,
    DEFAULT_JSON_TIMEOUT_MS,
    { timeoutMs, signal: callerSignal },
    async (signal) => {
      const resp = await fetch(url, { ...fetchInit, headers, signal });
      const data = (await resp.json()) as T & {
        error?: string;
        message?: string;
        expectedPath?: string;
      };
      if (!resp.ok) {
        throw new ApiError(
          data.message ?? data.error ?? `HTTP ${resp.status}`,
          resp.status,
          data.error,
          data.expectedPath,
        );
      }
      return data;
    },
  );
}

export async function fetchBootstrap(): Promise<BootstrapResponse> {
  const res = await requestJson<BootstrapResponse>('/api/bootstrap');
  cachedCsrfToken = res.csrfToken;
  return res;
}

export async function probeLocalWorker(workerUrl?: string): Promise<WorkerProbeResult> {
  const query = workerUrl ? `?workerUrl=${encodeURIComponent(workerUrl)}` : '';
  return requestJson<WorkerProbeResult>(`/api/worker/probe${query}`);
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const res = await requestJson<{ projects: ProjectSummary[] }>('/api/projects');
  return res.projects;
}

export async function loadProject(id: string): Promise<ProjectBundleResponse> {
  return requestJson<ProjectBundleResponse>(`/api/projects/${encodeURIComponent(id)}`);
}

export async function createProject(params: {
  kind: 'room' | 'town';
  name: string;
  genre: string;
}): Promise<ProjectBundleResponse> {
  return requestJson<ProjectBundleResponse>('/api/projects', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function saveProject(project: WalkWorldProject): Promise<ProjectBundleResponse> {
  return requestJson<ProjectBundleResponse>(`/api/projects/${encodeURIComponent(project.id)}`, {
    method: 'PUT',
    body: JSON.stringify(project),
  });
}

export async function deleteProject(id: string): Promise<void> {
  await requestJson(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function importWorldForgeProject(params: {
  wfJson: unknown;
  targetProjectId?: string;
}): Promise<
  ProjectBundleResponse & {
    report: FidelityReport;
    preservedAnchors: number;
    preservedOverrides: number;
  }
> {
  return requestJson('/api/projects/import-wf', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function uploadRoomAnchor(params: {
  projectId: string;
  roomId: string;
  slot: ClientAnchorSlot;
  base64Data: string;
  architecturalOnly?: boolean;
  provenanceKind?: 'manual-upload' | 'still-pregen' | 'pinned-walk-frame';
  providerId?: string;
}): Promise<
  ProjectBundleResponse & {
    anchorRef: AnchorImageRef;
    qualityUsed: number;
  }
> {
  return requestJson(
    `/api/projects/${encodeURIComponent(params.projectId)}/rooms/${encodeURIComponent(params.roomId)}/anchor`,
    {
      method: 'POST',
      body: JSON.stringify({
        slot: params.slot,
        base64Data: params.base64Data,
        architecturalOnly: params.architecturalOnly,
        provenanceKind: params.provenanceKind,
        providerId: params.providerId,
      }),
    },
  );
}

export async function deleteRoomAnchor(params: {
  projectId: string;
  roomId: string;
  slot: ClientAnchorSlot;
}): Promise<ProjectBundleResponse> {
  return requestJson(
    `/api/projects/${encodeURIComponent(params.projectId)}/rooms/${encodeURIComponent(params.roomId)}/anchor/${encodeURIComponent(params.slot)}`,
    { method: 'DELETE' },
  );
}

export async function fetchPhase2SplitExport(id: string): Promise<Phase2SplitExportResponse> {
  return requestJson<Phase2SplitExportResponse>(
    `/api/projects/${encodeURIComponent(id)}/export/split`,
  );
}

// Phase 2 Live @ai-rpg-engine/sidecar Play Mode API

export async function startRpgSession(
  projectId: string,
  opts?: {
    hostPackId?: string;
    seed?: number;
    startRoomId?: string;
    mode?: 'in-process' | 'sidecar' | 'auto';
  },
): Promise<RpgSessionState> {
  return requestJson<RpgSessionState>(`/api/projects/${encodeURIComponent(projectId)}/rpg/start`, {
    method: 'POST',
    body: JSON.stringify(opts ?? {}),
  });
}

export async function fetchRpgState(projectId: string): Promise<RpgSessionState> {
  return requestJson<RpgSessionState>(`/api/projects/${encodeURIComponent(projectId)}/rpg/state`);
}

export async function submitRpgAction(
  projectId: string,
  body: {
    verb: string;
    targetIds?: string[];
    toolId?: string;
    parameters?: Record<string, string | number | boolean>;
    actorId?: string;
    nativeAudioOutput?: boolean;
  },
): Promise<{ state: RpgSessionState; visualBeat: RpgVisualBeat }> {
  return requestJson<{ state: RpgSessionState; visualBeat: RpgVisualBeat }>(
    `/api/projects/${encodeURIComponent(projectId)}/rpg/action`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
  );
}

export async function advanceRpgTurn(
  projectId: string,
  body?: { rounds?: number; nativeAudioOutput?: boolean },
): Promise<{ state: RpgSessionState; visualBeat: RpgVisualBeat }> {
  return requestJson<{ state: RpgSessionState; visualBeat: RpgVisualBeat }>(
    `/api/projects/${encodeURIComponent(projectId)}/rpg/advance`,
    {
      method: 'POST',
      body: JSON.stringify(body ?? { rounds: 1 }),
    },
  );
}

export async function saveRpgCheckpoint(
  projectId: string,
): Promise<{ serialized: string; clipboardCode?: string; tick: number }> {
  return requestJson<{ serialized: string; clipboardCode?: string; tick: number }>(
    `/api/projects/${encodeURIComponent(projectId)}/rpg/save`,
    { method: 'POST', body: '{}' },
  );
}

export interface StudioRpgLoadResult {
  ok: true;
  state: RpgSessionState;
  visualBeat: RpgVisualBeat;
  migrated?: {
    flagsKept: string[];
    flagsDropped: string[];
    itemsKept: string[];
    itemsDropped: string[];
    propsKept: string[];
    propsDropped: string[];
  };
}

export interface StudioRpgLoadMismatch {
  ok: false;
  code: 'SNAPSHOT_PACK_MISMATCH';
  message: string;
  backupJson?: string;
  savedPackHash?: string;
}

export async function loadRpgCheckpoint(
  projectId: string,
  body: { rawJson?: string; clipboardCode?: string; migrate?: boolean },
  opts?: BinaryTransferOptions,
): Promise<StudioRpgLoadResult | StudioRpgLoadMismatch> {
  const url = `/api/projects/${encodeURIComponent(projectId)}/rpg/load`;
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (cachedCsrfToken) {
    headers.set('X-Charter-Token', cachedCsrfToken);
  }
  return runWithFetchTimeout(`POST ${url}`, DEFAULT_JSON_TIMEOUT_MS, opts, async (signal) => {
    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
    const data = (await resp.json()) as {
      state?: RpgSessionState;
      visualBeat?: RpgVisualBeat;
      migrated?: StudioRpgLoadResult['migrated'];
      error?: string;
      message?: string;
      backupJson?: string;
      savedPackHash?: string;
    };
    if (resp.status === 409 && data.error === 'SNAPSHOT_PACK_MISMATCH') {
      return {
        ok: false,
        code: 'SNAPSHOT_PACK_MISMATCH',
        message: data.message ?? 'Updated World Version',
        backupJson: data.backupJson,
        savedPackHash: data.savedPackHash,
      };
    }
    if (!resp.ok || !data.state || !data.visualBeat) {
      throw new ApiError(
        data.message ?? data.error ?? `HTTP ${resp.status}`,
        resp.status,
        data.error,
      );
    }
    return {
      ok: true,
      state: data.state,
      visualBeat: data.visualBeat,
      migrated: data.migrated,
    };
  });
}

export async function stopRpgSession(projectId: string): Promise<{ stopped: boolean }> {
  return requestJson<{ stopped: boolean }>(
    `/api/projects/${encodeURIComponent(projectId)}/rpg/stop`,
    { method: 'POST', body: '{}' },
  );
}

export function anchorImageUrl(projectId: string, ref?: AnchorImageRef | null): string | null {
  if (!ref) return null;
  const filename = ref.relativePath.replace(/^anchors\//, '');
  return `/api/projects/${encodeURIComponent(projectId)}/anchors/${encodeURIComponent(filename)}?h=${ref.sha256.slice(0, 8)}`;
}

export function spriteAssetUrl(
  projectId: string,
  relativePath?: string | null,
  sha256?: string,
): string | null {
  if (!relativePath) return null;
  const filename = relativePath.replace(/^sprites\//, '');
  if (!filename || filename.includes('/')) return null;
  const suffix = sha256 ? `?h=${sha256.slice(0, 8)}` : '';
  return `/api/projects/${encodeURIComponent(projectId)}/sprites/${encodeURIComponent(filename)}${suffix}`;
}

export async function uploadOccupantSprite(
  params: {
    projectId: string;
    roomId: string;
    occupantId: string;
    bytes: Uint8Array | Blob;
    kind?: 'cutout-1dir' | 'turnaround-4dir' | 'turnaround-8dir';
    license?: SpdxAssetLicense;
    worldHeightMeters?: number;
    worldWidthMeters?: number;
  } & BinaryTransferOptions,
): Promise<ProjectBundleResponse & { standeeVisual: StandeeVisual; qualityUsed: number }> {
  const qs = new URLSearchParams();
  if (params.kind) qs.set('kind', params.kind);
  if (params.license) qs.set('license', params.license);
  if (params.worldHeightMeters !== undefined) {
    qs.set('worldHeightMeters', String(params.worldHeightMeters));
  }
  if (params.worldWidthMeters !== undefined) {
    qs.set('worldWidthMeters', String(params.worldWidthMeters));
  }
  const query = qs.toString() ? `?${qs.toString()}` : '';
  const headers = new Headers({ 'Content-Type': 'application/octet-stream' });
  if (cachedCsrfToken) {
    headers.set('X-Charter-Token', cachedCsrfToken);
  }
  let body: BodyInit;
  if (params.bytes instanceof Blob) {
    body = params.bytes;
  } else if (
    params.bytes.byteOffset === 0 &&
    params.bytes.byteLength === params.bytes.buffer.byteLength &&
    params.bytes.buffer instanceof ArrayBuffer
  ) {
    body = params.bytes.buffer;
  } else {
    body = params.bytes.slice();
  }
  const url = `/api/projects/${encodeURIComponent(params.projectId)}/rooms/${encodeURIComponent(params.roomId)}/occupants/${encodeURIComponent(params.occupantId)}/sprite${query}`;
  return runWithFetchTimeout(`POST ${url}`, DEFAULT_BINARY_TIMEOUT_MS, params, async (signal) => {
    const resp = await fetch(url, { method: 'POST', headers, body, signal });
    const data = (await resp.json()) as (ProjectBundleResponse & {
      standeeVisual: StandeeVisual;
      qualityUsed: number;
    }) & {
      error?: string;
      message?: string;
    };
    if (!resp.ok) {
      throw new ApiError(
        data.message ?? data.error ?? `HTTP ${resp.status}`,
        resp.status,
        data.error,
      );
    }
    return data;
  });
}

export async function uploadHotspotSprite(
  params: {
    projectId: string;
    roomId: string;
    interactableId: string;
    bytes: Uint8Array | Blob;
    kind?: 'prop-strip' | 'cutout-1dir';
    frameCount?: number;
    stateId?: string;
    license?: SpdxAssetLicense;
    worldHeightMeters?: number;
    worldWidthMeters?: number;
  } & BinaryTransferOptions,
): Promise<ProjectBundleResponse & { standeeVisual: StandeeVisual; qualityUsed: number }> {
  const qs = new URLSearchParams();
  if (params.kind) qs.set('kind', params.kind);
  if (params.frameCount !== undefined) qs.set('frameCount', String(params.frameCount));
  if (params.stateId) qs.set('stateId', params.stateId);
  if (params.license) qs.set('license', params.license);
  if (params.worldHeightMeters !== undefined) {
    qs.set('worldHeightMeters', String(params.worldHeightMeters));
  }
  if (params.worldWidthMeters !== undefined) {
    qs.set('worldWidthMeters', String(params.worldWidthMeters));
  }
  const query = qs.toString() ? `?${qs.toString()}` : '';
  const headers = new Headers({ 'Content-Type': 'application/octet-stream' });
  if (cachedCsrfToken) {
    headers.set('X-Charter-Token', cachedCsrfToken);
  }
  let body: BodyInit;
  if (params.bytes instanceof Blob) {
    body = params.bytes;
  } else if (
    params.bytes.byteOffset === 0 &&
    params.bytes.byteLength === params.bytes.buffer.byteLength &&
    params.bytes.buffer instanceof ArrayBuffer
  ) {
    body = params.bytes.buffer;
  } else {
    body = params.bytes.slice();
  }
  const url = `/api/projects/${encodeURIComponent(params.projectId)}/rooms/${encodeURIComponent(params.roomId)}/hotspots/${encodeURIComponent(params.interactableId)}/sprite${query}`;
  return runWithFetchTimeout(`POST ${url}`, DEFAULT_BINARY_TIMEOUT_MS, params, async (signal) => {
    const resp = await fetch(url, { method: 'POST', headers, body, signal });
    const data = (await resp.json()) as (ProjectBundleResponse & {
      standeeVisual: StandeeVisual;
      qualityUsed: number;
    }) & {
      error?: string;
      message?: string;
    };
    if (!resp.ok) {
      throw new ApiError(
        data.message ?? data.error ?? `HTTP ${resp.status}`,
        resp.status,
        data.error,
      );
    }
    return data;
  });
}

export function voiceAssetUrl(
  projectId: string,
  relativePath?: string | null,
  sha256?: string,
): string | null {
  if (!relativePath) return null;
  const filename = relativePath.replace(/^voices\//, '');
  if (!filename || filename.includes('/')) return null;
  const suffix = sha256 ? `?h=${sha256.slice(0, 8)}` : '';
  return `/api/projects/${encodeURIComponent(projectId)}/voices/${encodeURIComponent(filename)}${suffix}`;
}

export async function uploadDialogueNodeVoice(
  params: {
    projectId: string;
    dialogueId: string;
    nodeId: string;
    bytes: Uint8Array | Blob;
    voiceId?: string;
    speed?: number;
    captionText?: string;
    license?: SpdxAssetLicense;
  } & BinaryTransferOptions,
): Promise<ProjectBundleResponse & { voiceStem: RpgVoiceStem }> {
  const qs = new URLSearchParams();
  if (params.voiceId) qs.set('voiceId', params.voiceId);
  if (params.speed !== undefined) qs.set('speed', String(params.speed));
  if (params.captionText) qs.set('captionText', params.captionText);
  if (params.license) qs.set('license', params.license);
  const query = qs.toString() ? `?${qs.toString()}` : '';
  const contentType =
    params.bytes instanceof Blob && params.bytes.type ? params.bytes.type : 'application/octet-stream';
  const headers = new Headers({ 'Content-Type': contentType });
  if (cachedCsrfToken) {
    headers.set('X-Charter-Token', cachedCsrfToken);
  }
  let body: BodyInit;
  if (params.bytes instanceof Blob) {
    body = params.bytes;
  } else if (
    params.bytes.byteOffset === 0 &&
    params.bytes.byteLength === params.bytes.buffer.byteLength &&
    params.bytes.buffer instanceof ArrayBuffer
  ) {
    body = params.bytes.buffer;
  } else {
    body = params.bytes.slice();
  }
  const url = `/api/projects/${encodeURIComponent(params.projectId)}/dialogues/${encodeURIComponent(params.dialogueId)}/nodes/${encodeURIComponent(params.nodeId)}/voice${query}`;
  return runWithFetchTimeout(`POST ${url}`, DEFAULT_BINARY_TIMEOUT_MS, params, async (signal) => {
    const resp = await fetch(url, { method: 'POST', headers, body, signal });
    const data = (await resp.json()) as (ProjectBundleResponse & {
      voiceStem: RpgVoiceStem;
    }) & {
      error?: string;
      message?: string;
    };
    if (!resp.ok) {
      throw new ApiError(
        data.message ?? data.error ?? `HTTP ${resp.status}`,
        resp.status,
        data.error,
      );
    }
    return data;
  });
}

export function roomSplatUrl(projectId: string, roomId: string, ref?: BakedSplatRef | null): string | null {
  if (!ref) return null;
  return `/api/projects/${encodeURIComponent(projectId)}/rooms/${encodeURIComponent(roomId)}/splat?h=${ref.sha256.slice(0, 8)}`;
}

export interface ClientSplatIngestReport {
  originalFormat: SplatFormat;
  originalBytes: number;
  storedFormat: SplatFormat;
  storedBytes: number;
  shDegreeIn: number;
  shDegreeOut: number;
  compressionRatio: number;
  compacted: boolean;
  axisNormalized: 'rdf-to-rub' | 'unchanged';
}

export async function uploadRoomSplat(
  params: {
    projectId: string;
    roomId: string;
    bytes: Uint8Array | Blob;
    format?: SplatFormat;
    compact?: 'auto' | 'spz' | 'keep-ply';
    generatorId?: string;
    moveRadiusMeters?: number;
    sourceAnchorSha256?: string;
  } & BinaryTransferOptions,
): Promise<ProjectBundleResponse & { splatRef: BakedSplatRef; ingestReport?: ClientSplatIngestReport }> {
  const qs = new URLSearchParams();
  if (params.format) qs.set('format', params.format);
  if (params.compact) qs.set('compact', params.compact);
  if (params.generatorId) qs.set('generatorId', params.generatorId);
  if (params.moveRadiusMeters !== undefined) qs.set('moveRadiusMeters', String(params.moveRadiusMeters));
  if (params.sourceAnchorSha256 !== undefined) qs.set('sourceAnchorSha256', params.sourceAnchorSha256);

  const headers = new Headers({ 'Content-Type': 'application/octet-stream' });
  if (cachedCsrfToken) {
    headers.set('X-Charter-Token', cachedCsrfToken);
  }
  const query = qs.toString() ? `?${qs.toString()}` : '';
  let body: BodyInit;
  if (params.bytes instanceof Blob) {
    // Stream File/Blob directly without reading or cloning into a second browser heap buffer
    body = params.bytes;
  } else if (
    params.bytes.byteOffset === 0 &&
    params.bytes.byteLength === params.bytes.buffer.byteLength &&
    params.bytes.buffer instanceof ArrayBuffer
  ) {
    body = params.bytes.buffer;
  } else {
    body = params.bytes.slice();
  }
  const url = `/api/projects/${encodeURIComponent(params.projectId)}/rooms/${encodeURIComponent(params.roomId)}/splat${query}`;
  return runWithFetchTimeout(`POST ${url}`, DEFAULT_BINARY_TIMEOUT_MS, params, async (signal) => {
    const resp = await fetch(url, { method: 'POST', headers, body, signal });
    const data = (await resp.json()) as (ProjectBundleResponse & {
      splatRef: BakedSplatRef;
      ingestReport?: ClientSplatIngestReport;
    }) & {
      error?: string;
      message?: string;
    };
    if (!resp.ok) {
      throw new ApiError(
        data.message ?? data.error ?? `HTTP ${resp.status}`,
        resp.status,
        data.error,
      );
    }
    return data;
  });
}

export async function deleteRoomSplat(params: {
  projectId: string;
  roomId: string;
}): Promise<ProjectBundleResponse> {
  return requestJson<ProjectBundleResponse>(
    `/api/projects/${encodeURIComponent(params.projectId)}/rooms/${encodeURIComponent(params.roomId)}/splat`,
    { method: 'DELETE' },
  );
}

export async function importRoomPoses(
  params: {
    projectId: string;
    roomId: string;
    bytes: Uint8Array;
    filename?: string;
    contentType?: string;
    applyCamera0Spawn?: boolean;
  } & BinaryTransferOptions,
): Promise<
  ProjectBundleResponse & {
    captureEnvelope: CaptureEnvelope;
    importedCameraCount: number;
    camera0Name: string;
    format: 'colmap-images-bin' | 'colmap-images-txt' | 'capture-json';
    yawSpanDeg: number;
  }
> {
  const qs = new URLSearchParams();
  if (params.filename) qs.set('filename', params.filename);
  if (params.applyCamera0Spawn === false) qs.set('applyCamera0Spawn', '0');
  const query = qs.toString() ? `?${qs.toString()}` : '';
  const headers = new Headers({
    'Content-Type':
      params.contentType ??
      (params.filename?.toLowerCase().endsWith('.json')
        ? 'application/json'
        : params.filename?.toLowerCase().endsWith('.txt')
          ? 'text/plain'
          : 'application/octet-stream'),
  });
  if (cachedCsrfToken) {
    headers.set('X-Charter-Token', cachedCsrfToken);
  }
  const body = new Uint8Array(params.bytes.byteLength);
  body.set(params.bytes);
  const url = `/api/projects/${encodeURIComponent(params.projectId)}/rooms/${encodeURIComponent(params.roomId)}/import-poses${query}`;
  return runWithFetchTimeout(`POST ${url}`, DEFAULT_BINARY_TIMEOUT_MS, params, async (signal) => {
    const resp = await fetch(url, { method: 'POST', headers, body, signal });
    const data = (await resp.json()) as (ProjectBundleResponse & {
      captureEnvelope: CaptureEnvelope;
      importedCameraCount: number;
      camera0Name: string;
      format: 'colmap-images-bin' | 'colmap-images-txt' | 'capture-json';
      yawSpanDeg: number;
    }) & {
      error?: string;
      message?: string;
    };
    if (!resp.ok) {
      throw new ApiError(
        data.message ?? data.error ?? `HTTP ${resp.status}`,
        resp.status,
        data.error,
      );
    }
    return data;
  });
}

export async function fetchRoomSplatBytes(
  projectId: string,
  roomId: string,
  ref: BakedSplatRef,
  opts?: BinaryTransferOptions,
): Promise<Uint8Array> {
  const url = roomSplatUrl(projectId, roomId, ref);
  if (!url) throw new Error('Missing baked splat reference');
  return runWithFetchTimeout(`GET ${url}`, DEFAULT_BINARY_TIMEOUT_MS, opts, async (signal) => {
    const resp = await fetch(url, { signal });
    if (!resp.ok) {
      throw new ApiError(`Failed to load splat (HTTP ${resp.status})`, resp.status);
    }
    return new Uint8Array(await resp.arrayBuffer());
  });
}

export async function downloadProjectBundle(
  projectId: string,
  opts?: { commercialOnly?: boolean; stripNc?: boolean } & BinaryTransferOptions,
): Promise<{ blob: Blob; sha256: string; omittedCount: number }> {
  const qs = new URLSearchParams();
  if (opts?.commercialOnly) qs.set('commercialOnly', '1');
  if (opts?.stripNc) qs.set('stripNc', '1');
  const query = qs.toString() ? `?${qs.toString()}` : '';
  const url = `/api/projects/${encodeURIComponent(projectId)}/bundle${query}`;
  return runWithFetchTimeout(`GET ${url}`, DEFAULT_BINARY_TIMEOUT_MS, opts, async (signal) => {
    const resp = await fetch(url, { signal });
    if (!resp.ok) {
      const errBody = (await resp.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      throw new ApiError(
        errBody.message ?? errBody.error ?? `Bundle export failed (HTTP ${resp.status})`,
        resp.status,
        errBody.error,
      );
    }
    const blob = await resp.blob();
    const sha256 = resp.headers.get('x-bundle-sha256') ?? '';
    const omittedCount = Number(resp.headers.get('x-bundle-omitted-count') ?? '0');
    return { blob, sha256, omittedCount };
  });
}

export async function downloadPlayerZip(
  projectId: string,
  opts?: { commercialOnly?: boolean; stripNc?: boolean } & BinaryTransferOptions,
): Promise<{ blob: Blob; sha256: string; fileCount: number; omittedCount: number }> {
  const qs = new URLSearchParams();
  if (opts?.commercialOnly) qs.set('commercialOnly', '1');
  if (opts?.stripNc) qs.set('stripNc', '1');
  const query = qs.toString() ? `?${qs.toString()}` : '';
  const url = `/api/projects/${encodeURIComponent(projectId)}/export/player.zip${query}`;
  return runWithFetchTimeout(`GET ${url}`, DEFAULT_BINARY_TIMEOUT_MS, opts, async (signal) => {
    const resp = await fetch(url, { signal });
    if (!resp.ok) {
      const errBody = (await resp.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      throw new ApiError(
        errBody.message ?? errBody.error ?? `Web Player export failed (HTTP ${resp.status})`,
        resp.status,
        errBody.error,
      );
    }
    const blob = await resp.blob();
    const sha256 = resp.headers.get('x-player-sha256') ?? '';
    const fileCount = Number(resp.headers.get('x-player-files') ?? '0');
    const omittedCount = Number(resp.headers.get('x-bundle-omitted-count') ?? '0');
    return { blob, sha256, fileCount, omittedCount };
  });
}

export type ClientEngineExportTarget = 'godot' | 'unity' | 'ue5' | 'gltf';

export async function downloadEngineZip(
  projectId: string,
  target: ClientEngineExportTarget,
  opts?: { commercialOnly?: boolean; stripNc?: boolean } & BinaryTransferOptions,
): Promise<{ blob: Blob; sha256: string; fileCount: number; omittedCount: number }> {
  const qs = new URLSearchParams({ target });
  if (opts?.commercialOnly) qs.set('commercialOnly', '1');
  if (opts?.stripNc) qs.set('stripNc', '1');
  const url = `/api/projects/${encodeURIComponent(projectId)}/export/engine.zip?${qs.toString()}`;
  return runWithFetchTimeout(`GET ${url}`, DEFAULT_BINARY_TIMEOUT_MS, opts, async (signal) => {
    const resp = await fetch(url, { signal });
    if (!resp.ok) {
      const errBody = (await resp.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      throw new ApiError(
        errBody.message ?? errBody.error ?? `Engine pack export failed (HTTP ${resp.status})`,
        resp.status,
        errBody.error,
      );
    }
    const blob = await resp.blob();
    const sha256 = resp.headers.get('x-engine-sha256') ?? '';
    const fileCount = Number(resp.headers.get('x-engine-files') ?? '0');
    const omittedCount = Number(resp.headers.get('x-bundle-omitted-count') ?? '0');
    return { blob, sha256, fileCount, omittedCount };
  });
}

export async function importProjectBundleBytes(
  bytes: Uint8Array,
  opts?: { projectId?: string } & BinaryTransferOptions,
): Promise<
  ProjectBundleResponse & {
    manifest: BundleManifest;
    omittedAssets: BundleOmittedAsset[];
  }
> {
  const qs = new URLSearchParams();
  if (opts?.projectId) qs.set('projectId', opts.projectId);
  const query = qs.toString() ? `?${qs.toString()}` : '';
  const headers = new Headers({ 'Content-Type': 'application/gzip' });
  if (cachedCsrfToken) {
    headers.set('X-Charter-Token', cachedCsrfToken);
  }
  const body = new Uint8Array(bytes.byteLength);
  body.set(bytes);
  const url = `/api/projects/import-bundle${query}`;
  return runWithFetchTimeout(`POST ${url}`, DEFAULT_BINARY_TIMEOUT_MS, opts, async (signal) => {
    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body,
      signal,
    });
    const data = (await resp.json()) as (ProjectBundleResponse & {
      manifest: BundleManifest;
      omittedAssets: BundleOmittedAsset[];
    }) & {
      error?: string;
      message?: string;
    };
    if (!resp.ok) {
      throw new ApiError(
        data.message ?? data.error ?? `HTTP ${resp.status}`,
        resp.status,
        data.error,
      );
    }
    return data;
  });
}
