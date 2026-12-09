// src/client/api.ts
// Browser-only loopback API client for Charter Worlds ($0 offline Phase 1A).
// Never accesses GEMINI_API_KEY; attaches per-boot X-Charter-Token CSRF header on mutations.

import type { WorldModelCapabilities, WorldSeedPayload } from '../adapters/world-model-adapter.js';
import type { PromptLintResult } from '../shared/prompt-compiler.js';
import type { AnchorImageRef, WalkWorldProject } from '../shared/schema.js';
import type { FidelityReport } from '../shared/wf-importer.js';

export interface BootstrapResponse {
  appName: string;
  phase: string;
  csrfToken: string;
  stageWsPath?: string;
  defaultOpenSourceWorkerUrl?: string;
  genie4Configured?: boolean;
  limits: {
    anchorMaxBytes: number;
    webrtcSctpMaxBytes: number;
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

let cachedCsrfToken = '';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers ?? {});
  const method = (init?.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    headers.set('Content-Type', 'application/json');
    if (cachedCsrfToken) {
      headers.set('X-Charter-Token', cachedCsrfToken);
    }
  }
  const resp = await fetch(url, { ...init, headers });
  const data = (await resp.json()) as T & { error?: string; message?: string };
  if (!resp.ok) {
    throw new Error(data.message ?? data.error ?? `HTTP ${resp.status}`);
  }
  return data;
}

export async function fetchBootstrap(): Promise<BootstrapResponse> {
  const res = await requestJson<BootstrapResponse>('/api/bootstrap');
  cachedCsrfToken = res.csrfToken;
  return res;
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
  slot: 'canonical' | 'architectural' | `entry:${string}`;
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
  slot: 'canonical' | 'architectural' | `entry:${string}`;
}): Promise<ProjectBundleResponse> {
  return requestJson(
    `/api/projects/${encodeURIComponent(params.projectId)}/rooms/${encodeURIComponent(params.roomId)}/anchor/${encodeURIComponent(params.slot)}`,
    { method: 'DELETE' },
  );
}

export async function fetchPhase2SplitExport(id: string): Promise<{
  contentPack: Record<string, unknown>;
  stageManifest: Record<string, unknown>;
}> {
  return requestJson(`/api/projects/${encodeURIComponent(id)}/export/split`);
}

export function anchorImageUrl(projectId: string, ref?: AnchorImageRef): string | null {
  if (!ref) return null;
  const filename = ref.relativePath.replace(/^anchors\//, '');
  return `/api/projects/${encodeURIComponent(projectId)}/anchors/${encodeURIComponent(filename)}?h=${ref.sha256.slice(0, 8)}`;
}
