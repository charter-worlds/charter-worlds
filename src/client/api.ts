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
import type { TownAuditFinding } from '../shared/town-audit.js';
import type { DroppedRoomAssetCaveat, FidelityReport } from '../shared/wf-importer.js';

export type ClientAnchorSlot =
  | 'canonical'
  | 'architectural'
  | `entry:${string}`
  | `variant:${string}`;

/** Some sidecar adapters report only the error code. Only show an actual reported path. */
export function missingSidecarMessage(expectedPath?: string): string {
  const path = expectedPath?.trim();
  return `CLI binary not found${path ? ` at ${path}` : ''}. Build @ai-rpg-engine/cli or set AI_RPG_ENGINE_CLI_PATH.`;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly expectedPath?: string;
  readonly droppedRoomsWithAssets?: DroppedRoomAssetCaveat[];
  readonly auditFindings?: TownAuditFinding[];

  constructor(
    message: string,
    status: number,
    code?: string,
    expectedPath?: string,
    droppedRoomsWithAssets?: DroppedRoomAssetCaveat[],
    auditFindings?: TownAuditFinding[],
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.expectedPath = expectedPath;
    this.droppedRoomsWithAssets = droppedRoomsWithAssets;
    this.auditFindings = auditFindings;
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

export interface ApiRequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

const DEFAULT_JSON_TIMEOUT_MS = 30_000;
const DEFAULT_BINARY_TIMEOUT_MS = 120_000;

interface ApiErrorBody {
  error?: string;
  message?: string;
  expectedPath?: string;
  droppedRoomsWithAssets?: DroppedRoomAssetCaveat[];
  auditFindings?: TownAuditFinding[];
}

let cachedCsrfToken = '';

async function withRequestTimeout<T>(
  defaultTimeoutMs: number,
  callerSignal: AbortSignal | null | undefined,
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMsOverride?: number,
): Promise<T> {
  const timeoutMs = timeoutMsOverride ?? defaultTimeoutMs;
  const controller = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => {
    controller.abort(callerSignal?.reason);
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    return await run(controller.signal);
  } catch (err) {
    if (timedOut) {
      const secs = Math.max(1, Math.round(timeoutMs / 1000));
      throw new ApiError(
        `Request timed out after ${secs}s — check that the local Charter Worlds server is responsive and try again.`,
        408,
        'REQUEST_TIMEOUT',
      );
    }
    throw err;
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
    if (callerSignal) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }
}

async function parseJsonResponse<T>(resp: Response, fallbackContext?: string): Promise<T> {
  if (!resp.ok) {
    const errBody = (await resp.json().catch(() => ({}))) as ApiErrorBody;
    throw new ApiError(
      errBody.message ??
        errBody.error ??
        (fallbackContext ? `${fallbackContext} (HTTP ${resp.status})` : `HTTP ${resp.status}`),
      resp.status,
      errBody.error,
      errBody.expectedPath,
      errBody.droppedRoomsWithAssets,
      errBody.auditFindings,
    );
  }
  try {
    return (await resp.json()) as T;
  } catch {
    throw new ApiError(
      `Server returned invalid JSON response (HTTP ${resp.status}).`,
      resp.status,
      'INVALID_JSON_RESPONSE',
    );
  }
}

async function requestJson<T>(
  url: string,
  init?: RequestInit,
  opts?: ApiRequestOptions,
): Promise<T> {
  const headers = new Headers(init?.headers ?? {});
  const method = (init?.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    headers.set('Content-Type', 'application/json');
    if (cachedCsrfToken) {
      headers.set('X-Charter-Token', cachedCsrfToken);
    }
  }
  const callerSignal = opts?.signal ?? init?.signal;
  return withRequestTimeout(
    DEFAULT_JSON_TIMEOUT_MS,
    callerSignal,
    async (signal) => {
      const resp = await fetch(url, { ...init, headers, signal });
      return parseJsonResponse<T>(resp);
    },
    opts?.timeoutMs,
  );
}

export async function fetchBootstrap(opts?: ApiRequestOptions): Promise<BootstrapResponse> {
  const res = await requestJson<BootstrapResponse>('/api/bootstrap', undefined, opts);
  cachedCsrfToken = res.csrfToken;
  return res;
}

export async function probeLocalWorker(
  workerUrl?: string,
  opts?: ApiRequestOptions,
): Promise<WorkerProbeResult> {
  const query = workerUrl ? `?workerUrl=${encodeURIComponent(workerUrl)}` : '';
  const init: RequestInit | undefined = cachedCsrfToken
    ? { headers: { 'X-Charter-Token': cachedCsrfToken } }
    : undefined;
  return requestJson<WorkerProbeResult>(`/api/worker/probe${query}`, init, opts);
}

export async function listProjects(opts?: ApiRequestOptions): Promise<ProjectSummary[]> {
  const res = await requestJson<{ projects: ProjectSummary[] }>('/api/projects', undefined, opts);
  return res.projects;
}

export async function loadProject(
  id: string,
  opts?: ApiRequestOptions,
): Promise<ProjectBundleResponse> {
  return requestJson<ProjectBundleResponse>(
    `/api/projects/${encodeURIComponent(id)}`,
    undefined,
    opts,
  );
}

export async function createProject(
  params: {
    kind: 'room' | 'town';
    name: string;
    genre: string;
  },
  opts?: ApiRequestOptions,
): Promise<ProjectBundleResponse> {
  return requestJson<ProjectBundleResponse>(
    '/api/projects',
    {
      method: 'POST',
      body: JSON.stringify(params),
    },
    opts,
  );
}

export async function saveProject(
  project: WalkWorldProject,
  opts?: ApiRequestOptions,
): Promise<ProjectBundleResponse> {
  return requestJson<ProjectBundleResponse>(
    `/api/projects/${encodeURIComponent(project.id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(project),
    },
    opts,
  );
}

export async function deleteProject(id: string, opts?: ApiRequestOptions): Promise<void> {
  await requestJson(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }, opts);
}

export async function importWorldForgeProject(
  params: {
    wfJson: unknown;
    targetProjectId?: string;
    allowSourceMismatch?: boolean;
    confirmDropRemovedRooms?: boolean;
  },
  opts?: ApiRequestOptions,
): Promise<
  ProjectBundleResponse & {
    report: FidelityReport;
    preservedAnchors: number;
    preservedOverrides: number;
    preservedStudioRooms?: number;
    droppedRoomsWithAssets?: DroppedRoomAssetCaveat[];
  }
> {
  return requestJson(
    '/api/projects/import-wf',
    {
      method: 'POST',
      body: JSON.stringify(params),
    },
    opts,
  );
}

export async function uploadRoomAnchor(
  params: {
    projectId: string;
    roomId: string;
    slot: ClientAnchorSlot;
    base64Data: string;
    architecturalOnly?: boolean;
    provenanceKind?: 'manual-upload' | 'still-pregen' | 'pinned-walk-frame';
    providerId?: string;
  },
  opts?: ApiRequestOptions,
): Promise<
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
    { ...opts, timeoutMs: opts?.timeoutMs ?? DEFAULT_BINARY_TIMEOUT_MS },
  );
}

export async function deleteRoomAnchor(
  params: {
    projectId: string;
    roomId: string;
    slot: ClientAnchorSlot;
  },
  opts?: ApiRequestOptions,
): Promise<ProjectBundleResponse> {
  return requestJson(
    `/api/projects/${encodeURIComponent(params.projectId)}/rooms/${encodeURIComponent(params.roomId)}/anchor/${encodeURIComponent(params.slot)}`,
    { method: 'DELETE' },
    opts,
  );
}

export async function fetchPhase2SplitExport(
  id: string,
  opts?: ApiRequestOptions,
): Promise<Phase2SplitExportResponse> {
  return requestJson<Phase2SplitExportResponse>(
    `/api/projects/${encodeURIComponent(id)}/export/split`,
    undefined,
    opts,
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
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<RpgSessionState> {
  const { signal, timeoutMs, ...bodyOpts } = opts ?? {};
  return requestJson<RpgSessionState>(
    `/api/projects/${encodeURIComponent(projectId)}/rpg/start`,
    {
      method: 'POST',
      body: JSON.stringify(bodyOpts),
    },
    { signal, timeoutMs },
  );
}

export async function fetchRpgState(
  projectId: string,
  opts?: ApiRequestOptions,
): Promise<RpgSessionState> {
  return requestJson<RpgSessionState>(
    `/api/projects/${encodeURIComponent(projectId)}/rpg/state`,
    undefined,
    opts,
  );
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
  opts?: ApiRequestOptions,
): Promise<{ state: RpgSessionState; visualBeat: RpgVisualBeat }> {
  return requestJson<{ state: RpgSessionState; visualBeat: RpgVisualBeat }>(
    `/api/projects/${encodeURIComponent(projectId)}/rpg/action`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
    opts,
  );
}

export async function advanceRpgTurn(
  projectId: string,
  body?: { rounds?: number; nativeAudioOutput?: boolean },
  opts?: ApiRequestOptions,
): Promise<{ state: RpgSessionState; visualBeat: RpgVisualBeat }> {
  return requestJson<{ state: RpgSessionState; visualBeat: RpgVisualBeat }>(
    `/api/projects/${encodeURIComponent(projectId)}/rpg/advance`,
    {
      method: 'POST',
      body: JSON.stringify(body ?? { rounds: 1 }),
    },
    opts,
  );
}

export async function saveRpgCheckpoint(
  projectId: string,
  opts?: ApiRequestOptions,
): Promise<{ serialized: string; clipboardCode?: string; tick: number }> {
  return requestJson<{ serialized: string; clipboardCode?: string; tick: number }>(
    `/api/projects/${encodeURIComponent(projectId)}/rpg/save`,
    { method: 'POST', body: '{}' },
    opts,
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
  opts?: ApiRequestOptions,
): Promise<StudioRpgLoadResult | StudioRpgLoadMismatch> {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (cachedCsrfToken) {
    headers.set('X-Charter-Token', cachedCsrfToken);
  }
  return withRequestTimeout(
    DEFAULT_JSON_TIMEOUT_MS,
    opts?.signal,
    async (signal) => {
      const resp = await fetch(`/api/projects/${encodeURIComponent(projectId)}/rpg/load`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
      });
      const data = (await resp.json().catch(() => ({}))) as {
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
    },
    opts?.timeoutMs,
  );
}

export async function stopRpgSession(
  projectId: string,
  opts?: ApiRequestOptions,
): Promise<{ stopped: boolean }> {
  return requestJson<{ stopped: boolean }>(
    `/api/projects/${encodeURIComponent(projectId)}/rpg/stop`,
    { method: 'POST', body: '{}' },
    opts,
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
    signal?: AbortSignal;
    timeoutMs?: number;
  },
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
  return withRequestTimeout(
    DEFAULT_BINARY_TIMEOUT_MS,
    params.signal,
    async (signal) => {
      const resp = await fetch(
        `/api/projects/${encodeURIComponent(params.projectId)}/rooms/${encodeURIComponent(params.roomId)}/occupants/${encodeURIComponent(params.occupantId)}/sprite${query}`,
        { method: 'POST', headers, body, signal },
      );
      return parseJsonResponse<
        ProjectBundleResponse & { standeeVisual: StandeeVisual; qualityUsed: number }
      >(resp, 'Sprite upload failed');
    },
    params.timeoutMs,
  );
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
    signal?: AbortSignal;
    timeoutMs?: number;
  },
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
  return withRequestTimeout(
    DEFAULT_BINARY_TIMEOUT_MS,
    params.signal,
    async (signal) => {
      const resp = await fetch(
        `/api/projects/${encodeURIComponent(params.projectId)}/rooms/${encodeURIComponent(params.roomId)}/hotspots/${encodeURIComponent(params.interactableId)}/sprite${query}`,
        { method: 'POST', headers, body, signal },
      );
      return parseJsonResponse<
        ProjectBundleResponse & { standeeVisual: StandeeVisual; qualityUsed: number }
      >(resp, 'Prop sprite upload failed');
    },
    params.timeoutMs,
  );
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
    signal?: AbortSignal;
    timeoutMs?: number;
  },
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
  return withRequestTimeout(
    DEFAULT_BINARY_TIMEOUT_MS,
    params.signal,
    async (signal) => {
      const resp = await fetch(
        `/api/projects/${encodeURIComponent(params.projectId)}/dialogues/${encodeURIComponent(params.dialogueId)}/nodes/${encodeURIComponent(params.nodeId)}/voice${query}`,
        { method: 'POST', headers, body, signal },
      );
      return parseJsonResponse<ProjectBundleResponse & { voiceStem: RpgVoiceStem }>(
        resp,
        'Voice upload failed',
      );
    },
    params.timeoutMs,
  );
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
    signal?: AbortSignal;
    timeoutMs?: number;
  },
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
  return withRequestTimeout(
    DEFAULT_BINARY_TIMEOUT_MS,
    params.signal,
    async (signal) => {
      const resp = await fetch(
        `/api/projects/${encodeURIComponent(params.projectId)}/rooms/${encodeURIComponent(params.roomId)}/splat${query}`,
        { method: 'POST', headers, body, signal },
      );
      return parseJsonResponse<
        ProjectBundleResponse & { splatRef: BakedSplatRef; ingestReport?: ClientSplatIngestReport }
      >(resp, 'Splat upload failed');
    },
    params.timeoutMs,
  );
}

export async function deleteRoomSplat(
  params: {
    projectId: string;
    roomId: string;
  },
  opts?: ApiRequestOptions,
): Promise<ProjectBundleResponse> {
  return requestJson<ProjectBundleResponse>(
    `/api/projects/${encodeURIComponent(params.projectId)}/rooms/${encodeURIComponent(params.roomId)}/splat`,
    { method: 'DELETE' },
    opts,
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
    signal?: AbortSignal;
    timeoutMs?: number;
  },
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
  return withRequestTimeout(
    DEFAULT_BINARY_TIMEOUT_MS,
    params.signal,
    async (signal) => {
      const resp = await fetch(
        `/api/projects/${encodeURIComponent(params.projectId)}/rooms/${encodeURIComponent(params.roomId)}/import-poses${query}`,
        { method: 'POST', headers, body, signal },
      );
      return parseJsonResponse<
        ProjectBundleResponse & {
          captureEnvelope: CaptureEnvelope;
          importedCameraCount: number;
          camera0Name: string;
          format: 'colmap-images-bin' | 'colmap-images-txt' | 'capture-json';
          yawSpanDeg: number;
        }
      >(resp, 'Pose import failed');
    },
    params.timeoutMs,
  );
}

export async function fetchRoomSplatBytes(
  projectId: string,
  roomId: string,
  ref: BakedSplatRef,
  opts?: ApiRequestOptions,
): Promise<Uint8Array> {
  const url = roomSplatUrl(projectId, roomId, ref);
  if (!url) throw new Error('Missing baked splat reference');
  return withRequestTimeout(
    DEFAULT_BINARY_TIMEOUT_MS,
    opts?.signal,
    async (signal) => {
      const resp = await fetch(url, { signal });
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as ApiErrorBody;
        throw new ApiError(
          errBody.message ?? errBody.error ?? `Failed to load splat (HTTP ${resp.status})`,
          resp.status,
          errBody.error,
        );
      }
      return new Uint8Array(await resp.arrayBuffer());
    },
    opts?.timeoutMs,
  );
}

export async function downloadProjectBundle(
  projectId: string,
  opts?: {
    commercialOnly?: boolean;
    stripNc?: boolean;
    allowUnsolvable?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<{ blob: Blob; sha256: string; omittedCount: number }> {
  const qs = new URLSearchParams();
  if (opts?.commercialOnly) qs.set('commercialOnly', '1');
  if (opts?.stripNc) qs.set('stripNc', '1');
  if (opts?.allowUnsolvable) qs.set('allowUnsolvable', '1');
  const query = qs.toString() ? `?${qs.toString()}` : '';
  return withRequestTimeout(
    DEFAULT_BINARY_TIMEOUT_MS,
    opts?.signal,
    async (signal) => {
      const resp = await fetch(`/api/projects/${encodeURIComponent(projectId)}/bundle${query}`, {
        signal,
      });
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as ApiErrorBody;
        throw new ApiError(
          errBody.message ?? errBody.error ?? `Bundle export failed (HTTP ${resp.status})`,
          resp.status,
          errBody.error,
          errBody.expectedPath,
          errBody.droppedRoomsWithAssets,
          errBody.auditFindings,
        );
      }
      const blob = await resp.blob();
      const sha256 = resp.headers.get('x-bundle-sha256') ?? '';
      const omittedCount = Number(resp.headers.get('x-bundle-omitted-count') ?? '0');
      return { blob, sha256, omittedCount };
    },
    opts?.timeoutMs,
  );
}

export async function downloadPlayerZip(
  projectId: string,
  opts?: {
    commercialOnly?: boolean;
    stripNc?: boolean;
    allowUnsolvable?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<{ blob: Blob; sha256: string; fileCount: number; omittedCount: number }> {
  const qs = new URLSearchParams();
  if (opts?.commercialOnly) qs.set('commercialOnly', '1');
  if (opts?.stripNc) qs.set('stripNc', '1');
  if (opts?.allowUnsolvable) qs.set('allowUnsolvable', '1');
  const query = qs.toString() ? `?${qs.toString()}` : '';
  return withRequestTimeout(
    DEFAULT_BINARY_TIMEOUT_MS,
    opts?.signal,
    async (signal) => {
      const resp = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/export/player.zip${query}`,
        { signal },
      );
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as ApiErrorBody;
        throw new ApiError(
          errBody.message ?? errBody.error ?? `Web Player export failed (HTTP ${resp.status})`,
          resp.status,
          errBody.error,
          errBody.expectedPath,
          errBody.droppedRoomsWithAssets,
          errBody.auditFindings,
        );
      }
      const blob = await resp.blob();
      const sha256 = resp.headers.get('x-player-sha256') ?? '';
      const fileCount = Number(resp.headers.get('x-player-files') ?? '0');
      const omittedCount = Number(resp.headers.get('x-bundle-omitted-count') ?? '0');
      return { blob, sha256, fileCount, omittedCount };
    },
    opts?.timeoutMs,
  );
}

export type ClientEngineExportTarget = 'godot' | 'unity' | 'ue5' | 'gltf';

export async function downloadEngineZip(
  projectId: string,
  target: ClientEngineExportTarget,
  opts?: {
    commercialOnly?: boolean;
    stripNc?: boolean;
    allowUnsolvable?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<{ blob: Blob; sha256: string; fileCount: number; omittedCount: number }> {
  const qs = new URLSearchParams({ target });
  if (opts?.commercialOnly) qs.set('commercialOnly', '1');
  if (opts?.stripNc) qs.set('stripNc', '1');
  if (opts?.allowUnsolvable) qs.set('allowUnsolvable', '1');
  return withRequestTimeout(
    DEFAULT_BINARY_TIMEOUT_MS,
    opts?.signal,
    async (signal) => {
      const resp = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/export/engine.zip?${qs.toString()}`,
        { signal },
      );
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as ApiErrorBody;
        throw new ApiError(
          errBody.message ?? errBody.error ?? `Engine pack export failed (HTTP ${resp.status})`,
          resp.status,
          errBody.error,
          errBody.expectedPath,
          errBody.droppedRoomsWithAssets,
          errBody.auditFindings,
        );
      }
      const blob = await resp.blob();
      const sha256 = resp.headers.get('x-engine-sha256') ?? '';
      const fileCount = Number(resp.headers.get('x-engine-files') ?? '0');
      const omittedCount = Number(resp.headers.get('x-bundle-omitted-count') ?? '0');
      return { blob, sha256, fileCount, omittedCount };
    },
    opts?.timeoutMs,
  );
}

export async function importProjectBundleBytes(
  bytes: Uint8Array,
  opts?: { projectId?: string; signal?: AbortSignal; timeoutMs?: number },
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
  return withRequestTimeout(
    DEFAULT_BINARY_TIMEOUT_MS,
    opts?.signal,
    async (signal) => {
      const resp = await fetch(`/api/projects/import-bundle${query}`, {
        method: 'POST',
        headers,
        body,
        signal,
      });
      return parseJsonResponse<
        ProjectBundleResponse & {
          manifest: BundleManifest;
          omittedAssets: BundleOmittedAsset[];
        }
      >(resp, 'Bundle import failed');
    },
    opts?.timeoutMs,
  );
}
