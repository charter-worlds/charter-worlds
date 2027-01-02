// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/studio-server.ts
// Strict loopback (127.0.0.1) Phase 1A $0 Offline Room & Town Studio HTTP Server.
// Zero raw API keys in browser; per-boot CSRF + loopback Origin enforcement on all mutations.

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StubWorldModelAdapter } from '../adapters/stub-adapter.js';
import type { TerminationReason } from '../adapters/world-model-adapter.js';
import {
  compileRoomSeed,
  lintWorldSeed,
  measureWorldSetupWireBytes,
} from '../shared/prompt-compiler.js';
import {
  ANCHOR_MAX_BYTES,
  WEBRTC_SCTP_MAX_BYTES,
  type SpdxAssetLicense,
  type StrictSidecarSubmitActionParams,
  type WalkWorldProject,
} from '../shared/schema.js';
import {
  WfImportError,
  type WfImportErrorCode,
} from '../shared/wf-importer.js';
import {
  SPRITE_UPLOAD_MAX_BYTES,
  SpriteCodecError,
  stitchTurnaroundFramesToPng,
  type StandeeSpriteKind,
} from './sprite-codec.js';
import { VoiceAudioError } from './voice-audio.js';
import { VOICE_STEM_MAX_BYTES } from '../shared/voice-text.js';
import { SPLAT_MAX_BYTES, type SplatFormat } from '../shared/splat-codec.js';
import type { SplatTransform } from '../shared/splat-math.js';
import {
  ColmapParseError,
  POSE_IMPORT_MAX_BYTES,
  deriveCaptureEnvelopeFromPoses,
  parsePosePayload,
  type ColmapParseErrorCode,
} from './colmap-parser.js';
import {
  DEFAULT_STREAM_TIMEOUT_MS,
  RAW_PLY_INGEST_MAX_BYTES,
  SplatIngestError,
  createSplatIngestMutex,
  ingestSplatStream,
  parseCompactMode,
  type SplatIngestReport,
} from './splat-stream-ingest.js';
import {
  PathContainmentError,
  SECURITY_HEADERS,
  buildAllowedHostSet,
  isAllowedHostHeader,
  logServerEvent,
  resolveContainedPath,
  verifyCsrfToken,
  type LogLevel,
} from './path-guard.js';
import { exportEnginePackAsync, isEngineExportTarget } from './engine-exporter.js';
import { InProcessRpgManager } from './in-process-rpg.js';
import { buildSignedPhase2Bundle } from './phase2-manifest.js';
import { exportStaticPlayerAsync } from './player-exporter.js';
import { ProjectStore, type AnchorSlot } from './project-store.js';
import {
  SidecarManager,
  SidecarNotFoundError,
  resolveAiRpgEngineCliPath,
} from './sidecar-bridge.js';
import { SpendGuard, getPacificDateKey } from './spend-guard.js';
import {
  attachStageRelay,
  isGenie4SdkInstalled,
  type Genie4ClientFactory,
  type Genie4SdkLoader,
} from './stage-relay.js';
import {
  BUNDLE_MAX_COMPRESSED_BYTES,
  TarBundleError,
  exportProjectBundleAsync,
  importProjectBundleAsync,
  type TarBundleErrorCode,
} from './tar-bundle.js';

const TAR_BUNDLE_PUBLIC_MESSAGES: Record<TarBundleErrorCode, string> = {
  PROJECT_NOT_FOUND: 'Requested project was not found.',
  NON_COMMERCIAL_ASSET:
    'Refusing commercial-only export because non-commercial assets are present. Retry with stripNc=1 to omit them.',
  MISSING_ASSET:
    'Refusing export because one or more referenced asset files are missing on disk. Restore or re-bake the missing assets before exporting.',
  UNSOLVABLE_WORLD:
    'Refusing export because reachability auditing reported an unsolvable world. Fix the audit findings or retry with allowUnsolvable=1.',
  PAYLOAD_TOO_LARGE: 'Compressed bundle exceeds maximum allowed upload size.',
  INVALID_GZIP: 'Bundle payload is not a valid gzip archive.',
  GZIP_BOMB: 'Decompressed bundle exceeds maximum safety size ceiling.',
  INVALID_TAR_HEADER: 'Archive contains a malformed or truncated POSIX ustar header.',
  FORBIDDEN_TAR_TYPEFLAG: 'Archive contains a disallowed non-regular tar entry.',
  FORBIDDEN_TAR_PATH: 'Archive contains an unsafe or disallowed entry path.',
  DUPLICATE_TAR_ENTRY: 'Archive contains a duplicate entry path.',
  TOO_MANY_ENTRIES: 'Archive exceeds the maximum allowed entry count.',
  MISSING_MANIFEST: 'Bundle is missing required bundle-manifest.json.',
  MANIFEST_MISMATCH: 'Bundle contents do not match bundle-manifest.json.',
  SHA256_MISMATCH: 'Bundle asset failed SHA-256 integrity verification.',
  INVALID_PROJECT: 'Bundle project.charter.json failed schema validation.',
  PROJECT_ALREADY_EXISTS: 'Target project ID already exists.',
};

const COLMAP_PARSE_PUBLIC_MESSAGES: Record<ColmapParseErrorCode, string> = {
  INVALID_COLMAP_BINARY: 'Invalid or truncated COLMAP binary pose file.',
  INVALID_COLMAP_TEXT: 'Invalid or malformed COLMAP text pose file.',
  INVALID_CAPTURE_JSON: 'Invalid capture.json pose schema.',
  EMPTY_POSE_SET: 'Pose upload contained zero registered camera poses.',
  PAYLOAD_TOO_LARGE: 'Pose upload exceeds the 16 MiB size limit.',
};

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const STUDIO_PACKAGE_ROOT = resolve(THIS_DIR, '../..');

function readStudioPackageVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(resolve(STUDIO_PACKAGE_ROOT, 'package.json'), 'utf8')) as {
      version?: string;
    };
    return typeof pkg.version === 'string' && pkg.version ? pkg.version : '0.1.0';
  } catch {
    return '0.1.0';
  }
}

const ALLOWED_CANCEL_REASONS = new Set<TerminationReason>([
  'user_freeze',
  'room_exit',
  'budget_cap',
  'watchdog_cancel',
  'provider_eof',
  'error',
]);

const MAX_JSON_BODY_BYTES = 14 * 1024 * 1024; // Supports up to ~10 MB image uploads before sharp <=44 KB compression

const STATIC_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

export type { AnchorSlot, ProjectStore, ProjectSummary } from './project-store.js';
export type {
  Genie4ClientFactory,
  Genie4SdkLoader,
  GenieInteractionsClientLike,
} from './stage-relay.js';

export interface StudioServerOptions {
  host?: string;
  port?: number;
  allowNonLoopback?: boolean;
  allowedHosts?: readonly string[];
  worldsDir: string;
  ledgerPath: string;
  activeRescuePath?: string;
  defaultOpenSourceWorkerUrl?: string;
  maxCumulativeSpendUsd?: number;
  dailyRpdLimit?: number;
  /** @internal Seed fixture path override for local development/tests. */
  chapelFixturePath?: string;
  /** @internal Seed anchor path override for local development/tests. */
  chapelPhase0AnchorPath?: string;
  staticClientDir?: string;
  staticPlayerDir?: string;
  splatMaxBytes?: number;
  splatStreamIngestMaxBytes?: number;
  splatIngestTimeoutMs?: number;
  poseImportMaxBytes?: number;
  bundleMaxBytes?: number;
  logLevel?: LogLevel;
  version?: string;
  /** @internal Injectable Genie 4 client factory for tests. */
  genie4ClientFactory?: Genie4ClientFactory;
  /** @internal Injectable Genie 4 SDK loader for tests. */
  genie4SdkLoader?: Genie4SdkLoader;
  /** @internal Test timing override for Genie 4 impulse bursts. */
  genie4ImpulseIntervalMs?: number;
  /** @internal Test timing override for Genie 4 completion wait. */
  genie4CompleteWaitMs?: number;
  /** @internal Test cutoff override for Genie 4 frames. */
  genie4MaxCutoffFrames?: number;
}

export interface StudioServerInstance {
  server: Server;
  store: ProjectStore;
  csrfToken: string;
  url: string;
  port: number;
  close(): Promise<void>;
}

function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // Same-origin non-CORS or CLI curl on loopback
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      isLoopbackHost(parsed.hostname)
    );
  } catch {
    return false;
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

async function readRawBody(
  req: IncomingMessage,
  maxBytes: number,
  inactivityTimeoutMs: number = 30_000,
): Promise<Buffer> {
  const declaredLen = Number(req.headers['content-length']);
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    req.resume();
    throw new Error('PAYLOAD_TOO_LARGE');
  }
  return new Promise<Buffer>((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
      req.off('aborted', onAborted);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectBody(err);
    };

    const armTimer = () => {
      if (timer) clearTimeout(timer);
      if (inactivityTimeoutMs > 0) {
        timer = setTimeout(() => {
          req.destroy();
          fail(new Error('REQUEST_TIMEOUT'));
        }, inactivityTimeoutMs);
        timer.unref?.();
      }
    };

    const onData = (chunk: Buffer | string) => {
      armTimer();
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      total += buf.byteLength;
      if (total > maxBytes) {
        req.resume();
        fail(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(buf);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolveBody(Buffer.concat(chunks));
    };

    const onError = (err: Error) => fail(err);
    const onAborted = () => fail(new Error('REQUEST_ABORTED'));

    armTimer();
    req.on('data', onData);
    req.once('end', onEnd);
    req.once('error', onError);
    req.once('aborted', onAborted);
  });
}

async function readJsonBody(
  req: IncomingMessage,
  maxBytes: number = MAX_JSON_BODY_BYTES,
  inactivityTimeoutMs: number = 30_000,
): Promise<unknown> {
  const raw = await readRawBody(req, maxBytes, inactivityTimeoutMs);
  const text = raw.toString('utf8').trim();
  if (!text) return {};
  return JSON.parse(text);
}

function compileProjectDiagnostics(project: WalkWorldProject, store: ProjectStore) {
  const rooms: Record<
    string,
    {
      seed: ReturnType<typeof compileRoomSeed>;
      architecturalSeed: ReturnType<typeof compileRoomSeed>;
      lint: ReturnType<typeof lintWorldSeed>;
      wireBytes: number;
      wireBytesWithAnchor: number;
    }
  > = {};

  for (const room of project.rooms) {
    let seedImagePayload:
      | {
          mimeType: 'image/jpeg';
          base64Data: string;
          byteLength: number;
          width: 1280;
          height: 720;
        }
      | undefined;

    if (room.neural.canonicalAnchor) {
      const filename = room.neural.canonicalAnchor.relativePath.replace(/^anchors\//, '');
      const buf = store.readAnchorBuffer(project.id, filename);
      if (buf) {
        seedImagePayload = {
          mimeType: 'image/jpeg',
          base64Data: buf.toString('base64'),
          byteLength: buf.byteLength,
          width: 1280,
          height: 720,
        };
      }
    }

    const seedWithoutImage = compileRoomSeed(project, room.id);
    const seedWithImage = seedImagePayload
      ? { ...seedWithoutImage, seedImage: seedImagePayload }
      : seedWithoutImage;
    const architecturalSeed = compileRoomSeed(project, room.id, { architecturalOnly: true });
    const lint = lintWorldSeed(seedWithImage);

    rooms[room.id] = {
      seed: seedWithoutImage,
      architecturalSeed,
      lint,
      wireBytes: measureWorldSetupWireBytes(seedWithoutImage),
      wireBytesWithAnchor: measureWorldSetupWireBytes(seedWithImage),
    };
  }

  return rooms;
}

export async function createStudioServer(
  options: StudioServerOptions,
): Promise<StudioServerInstance> {
  const host = options.host ?? '127.0.0.1';
  if (!isLoopbackHost(host) && !options.allowNonLoopback) {
    throw new Error(
      `Refusing non-loopback bind host "${host}". Charter Worlds studio binds strictly to 127.0.0.1 unless allowNonLoopback is explicitly enabled.`,
    );
  }
  const urlHost = host.includes(':') ? `[${host}]` : host;
  const allowedHosts = buildAllowedHostSet({
    bindHost: host,
    allowNonLoopback: options.allowNonLoopback,
    allowedHosts: options.allowedHosts,
  });

  const csrfToken = randomBytes(32).toString('hex');
  const stubAdapter = new StubWorldModelAdapter();
  const store = new ProjectStore({
    worldsDir: options.worldsDir,
    chapelFixturePath: options.chapelFixturePath,
    chapelPhase0AnchorPath: options.chapelPhase0AnchorPath,
  });
  const sidecarManager = new SidecarManager(resolve(options.worldsDir, '../.sidecar-sessions'));
  const inProcessRpgManager = new InProcessRpgManager();
  let relayRef: ReturnType<typeof attachStageRelay> | null = null;
  await store.ensureSeededWorlds();

  const maxCumulativeSpendUsd = options.maxCumulativeSpendUsd ?? 18.0;
  const dailyRpdLimit = options.dailyRpdLimit ?? 50;
  const splatMaxBytes = Math.min(SPLAT_MAX_BYTES, Math.max(1024, options.splatMaxBytes ?? SPLAT_MAX_BYTES));
  const plyStreamMaxBytes =
    options.splatStreamIngestMaxBytes !== undefined
      ? Math.min(RAW_PLY_INGEST_MAX_BYTES, Math.max(1024, options.splatStreamIngestMaxBytes))
      : options.splatMaxBytes !== undefined
        ? splatMaxBytes
        : RAW_PLY_INGEST_MAX_BYTES;
  const splatIngestTimeoutMs = options.splatIngestTimeoutMs ?? DEFAULT_STREAM_TIMEOUT_MS;
  const poseImportMaxBytes = Math.min(
    POSE_IMPORT_MAX_BYTES,
    Math.max(1024, options.poseImportMaxBytes ?? POSE_IMPORT_MAX_BYTES),
  );
  const splatIngestMutex = createSplatIngestMutex();
  const bundleMaxBytes = Math.min(
    BUNDLE_MAX_COMPRESSED_BYTES,
    Math.max(1024, options.bundleMaxBytes ?? BUNDLE_MAX_COMPRESSED_BYTES),
  );

  const readSpendSummary = () => {
    const guard = new SpendGuard({
      ledgerPath: options.ledgerPath,
      maxCumulativeSpendUsd,
      maxSessionCostUsd: 3.5,
      maxBurstSeconds: 30,
      dailyRpdLimit,
    });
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

  const staticDir = options.staticClientDir ? resolve(options.staticClientDir) : undefined;
  const startedAtMs = Date.now();
  const serviceVersion = options.version ?? readStudioPackageVersion();

  const server = createServer(async (req, res) => {
    try {
      if (!isAllowedHostHeader(req.headers.host, allowedHosts)) {
        logServerEvent(options.logLevel, 'verbose', 'studio-server', 'forbidden_host', {
          host: Array.isArray(req.headers.host) ? req.headers.host.join(', ') : (req.headers.host ?? null),
        });
        sendJson(res, 403, { error: 'FORBIDDEN_HOST', message: 'Host header rejected' });
        return;
      }

      const method = req.method ?? 'GET';
      const rawReqUrl = req.url ?? '/';
      const rawPathPart = rawReqUrl.split('?')[0] ?? '/';
      let decodedRawPath: string;
      try {
        decodedRawPath = decodeURIComponent(rawPathPart);
      } catch {
        sendJson(res, 400, { error: 'MALFORMED_URI', message: 'Malformed percent-encoding in URL path' });
        return;
      }
      if (
        rawPathPart.includes('\0') ||
        decodedRawPath.includes('\0') ||
        rawPathPart.includes('\\') ||
        decodedRawPath.includes('\\') ||
        /(^|[/\\])\.\.([/\\]|$)/.test(rawPathPart) ||
        /(^|[/\\])\.\.([/\\]|$)/.test(decodedRawPath)
      ) {
        sendJson(res, 403, { error: 'FORBIDDEN_PATH', message: 'Path traversal rejected' });
        return;
      }

      const urlObj = new URL(rawReqUrl, `http://${urlHost}`);
      const pathname = decodeURIComponent(urlObj.pathname);

      // Origin guard on every /api/* request
      if (pathname.startsWith('/api/')) {
        if (!isAllowedOrigin(req.headers.origin)) {
          sendJson(res, 403, { error: 'FORBIDDEN_ORIGIN', message: 'Non-loopback Origin rejected' });
          return;
        }
        // CSRF token mandatory on all mutating /api/* routes (constant-time comparison).
        // Exception: POST /api/stage/cancel also accepts a verified CSRF token inside its JSON body
        // so browser `pagehide`/`sendBeacon` keepalive requests can cancel paid sessions cleanly.
        if (method !== 'GET' && method !== 'HEAD') {
          const headerToken = req.headers['x-charter-token'];
          const isStageCancel = method === 'POST' && pathname === '/api/stage/cancel';
          if (!verifyCsrfToken(headerToken, csrfToken) && !isStageCancel) {
            sendJson(res, 403, {
              error: 'INVALID_CSRF_TOKEN',
              message: 'Missing or invalid X-Charter-Token header',
            });
            return;
          }
        }
      }

      // 0. Token-free, zero-side-effect readiness endpoint: GET/HEAD /api/health
      if ((method === 'GET' || method === 'HEAD') && pathname === '/api/health') {
        const stageSnap = relayRef?.getHealthSnapshot() ?? {
          active: false,
          backendId: null,
          sessionId: null,
          orphanedRescuePending: false,
          lastCancelLatencyMs: null,
          startupRescuedCount: 0,
        };
        const payload = JSON.stringify({
          ok: true,
          service: 'charter-worlds-studio',
          version: serviceVersion,
          uptimeSec: Math.floor((Date.now() - startedAtMs) / 1000),
          genie4Configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
          stage: {
            active: stageSnap.active,
            backendId: stageSnap.backendId,
            orphanedRescuePending: stageSnap.orphanedRescuePending,
            lastCancelLatencyMs: stageSnap.lastCancelLatencyMs,
            startupRescuedCount: stageSnap.startupRescuedCount,
          },
        });
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(payload, 'utf8'),
          'Cache-Control': 'no-store',
        });
        if (method === 'HEAD') {
          res.end();
          return;
        }
        res.end(payload);
        return;
      }

      // 0b. Pagehide / keepalive-safe rapid stage cancel endpoint: POST /api/stage/cancel
      if (method === 'POST' && pathname === '/api/stage/cancel') {
        const headerToken = req.headers['x-charter-token'];
        const body = (await readJsonBody(req, 8 * 1024)) as {
          token?: string;
          reason?: string;
        };
        const tokenValid =
          verifyCsrfToken(headerToken, csrfToken) || verifyCsrfToken(body.token, csrfToken);
        if (!tokenValid) {
          sendJson(res, 403, {
            error: 'INVALID_CSRF_TOKEN',
            message: 'Missing or invalid CSRF token for stage cancel.',
          });
          return;
        }
        if (!relayRef) {
          sendJson(res, 503, { error: 'RELAY_NOT_READY', message: 'Stage relay not attached' });
          return;
        }
        const requestedReason =
          typeof body.reason === 'string' && ALLOWED_CANCEL_REASONS.has(body.reason as TerminationReason)
            ? (body.reason as TerminationReason)
            : 'watchdog_cancel';
        const cancelResult = await relayRef.cancelActiveSession(requestedReason);
        sendJson(res, 200, {
          ok: true,
          ...cancelResult,
          spendSummary: readSpendSummary(),
        });
        return;
      }

      // 1. Bootstrap & health
      if (method === 'GET' && pathname === '/api/bootstrap') {
        if (
          (Boolean(options.allowNonLoopback) || !isLoopbackHost(host)) &&
          !verifyCsrfToken(req.headers['x-charter-token'], csrfToken)
        ) {
          sendJson(res, 401, {
            error: 'AUTH_REQUIRED',
            message:
              'Non-loopback bootstrap requires a valid X-Charter-Token header (printed on Studio startup).',
          });
          return;
        }
        sendJson(res, 200, {
          appName: 'Charter Worlds',
          phase: 'Track A — Unified Binary Stage (Open-Source First + Premium Cloud)',
          csrfToken,
          stageWsPath: '/api/stage',
          defaultOpenSourceWorkerUrl:
            options.defaultOpenSourceWorkerUrl ??
            process.env.CHARTER_OS_WORKER_URL ??
            'ws://127.0.0.1:8090',
          genie4Configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
          genie4SdkInstalled: isGenie4SdkInstalled(),
          limits: {
            anchorMaxBytes: ANCHOR_MAX_BYTES,
            webrtcSctpMaxBytes: WEBRTC_SCTP_MAX_BYTES,
            splatMaxBytes,
          },
          backend: {
            ...stubAdapter.capabilities,
            liveEnabled: Boolean(process.env.GEMINI_API_KEY?.trim()),
          },
          spendSummary: readSpendSummary(),
        });
        return;
      }

      // 2. Projects collection
      if (method === 'GET' && pathname === '/api/projects') {
        sendJson(res, 200, { projects: store.listProjects() });
        return;
      }

      if (method === 'POST' && pathname === '/api/projects') {
        const body = (await readJsonBody(req)) as {
          kind?: 'room' | 'town';
          name?: string;
          genre?: string;
        };
        const kind = body.kind === 'room' ? 'room' : 'town';
        const name = (body.name ?? (kind === 'room' ? 'Untitled Room' : 'New Town')).trim();
        const project = store.createProject({ kind, name, genre: body.genre });
        sendJson(res, 201, {
          project,
          compiledRooms: compileProjectDiagnostics(project, store),
        });
        return;
      }

      // 3. One-way / 3-way provenance-aware world-forge importer
      if (method === 'POST' && pathname === '/api/projects/import-wf') {
        const body = (await readJsonBody(req)) as {
          wfJson?: unknown;
          targetProjectId?: string;
          allowSourceMismatch?: boolean;
          confirmDropRemovedRooms?: boolean;
        };
        if (!body.wfJson || typeof body.wfJson !== 'object' || Array.isArray(body.wfJson)) {
          sendJson(res, 400, { error: 'INVALID_PAYLOAD', message: 'Missing wfJson object' });
          return;
        }
        const imported = store.importWorldForge({
          wfJson: body.wfJson,
          targetProjectId: body.targetProjectId,
          allowSourceMismatch: Boolean(body.allowSourceMismatch),
          confirmDropRemovedRooms: Boolean(body.confirmDropRemovedRooms),
        });
        sendJson(res, 200, {
          ...imported,
          compiledRooms: compileProjectDiagnostics(imported.project, store),
        });
        return;
      }

      // 3b. Portable .cwbundle.tgz import: POST /api/projects/import-bundle
      if (method === 'POST' && pathname === '/api/projects/import-bundle') {
        const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
        let bundleBuf: Buffer;
        let requestedProjectId = urlObj.searchParams.get('projectId') ?? undefined;
        let overwrite = urlObj.searchParams.get('overwrite') === '1';

        if (contentType.includes('application/json')) {
          const body = (await readJsonBody(req, Math.ceil(bundleMaxBytes * 1.38))) as {
            base64Data?: string;
            projectId?: string;
            overwrite?: boolean;
          };
          if (!body.base64Data || typeof body.base64Data !== 'string') {
            sendJson(res, 400, {
              error: 'INVALID_BUNDLE',
              message: 'base64Data is required for JSON bundle import',
            });
            return;
          }
          bundleBuf = Buffer.from(body.base64Data, 'base64');
          if (body.projectId !== undefined) requestedProjectId = body.projectId;
          if (body.overwrite !== undefined) overwrite = Boolean(body.overwrite);
        } else {
          bundleBuf = await readRawBody(req, bundleMaxBytes);
        }

        const imported = await importProjectBundleAsync(store, bundleBuf, {
          projectId: requestedProjectId,
          overwrite,
          maxCompressedBytes: bundleMaxBytes,
        });
        sendJson(res, 201, {
          project: imported.project,
          manifest: imported.manifest,
          omittedAssets: imported.omittedAssets,
          compiledRooms: compileProjectDiagnostics(imported.project, store),
        });
        return;
      }

      // 3c. Portable .cwbundle.tgz export: GET /api/projects/:id/bundle
      const bundleGetMatch = pathname.match(/^\/api\/projects\/([^/]+)\/bundle$/);
      if (method === 'GET' && bundleGetMatch) {
        const projectId = bundleGetMatch[1]!;
        const commercialOnly =
          urlObj.searchParams.get('commercialOnly') === '1' ||
          urlObj.searchParams.get('commercialOnly') === 'true';
        const stripNc =
          urlObj.searchParams.get('stripNc') === '1' ||
          urlObj.searchParams.get('stripNc') === 'true';
        const allowUnsolvable =
          urlObj.searchParams.get('allowUnsolvable') === '1' ||
          urlObj.searchParams.get('allowUnsolvable') === 'true';
        const exported = await exportProjectBundleAsync(store, projectId, {
          commercialOnly,
          stripNc,
          allowUnsolvable,
        });
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': 'application/gzip',
          'Content-Length': exported.tgzBuffer.byteLength,
          'Content-Disposition': `attachment; filename="${projectId}.cwbundle.tgz"`,
          'Cache-Control': 'no-store',
          'X-Bundle-Sha256': exported.sha256,
          'X-Bundle-Omitted-Count': String(exported.manifest.omittedAssets.length),
        });
        res.end(exported.tgzBuffer);
        return;
      }

      // 4. Single project CRUD: /api/projects/:id
      const projectMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
      if (projectMatch) {
        const projectId = projectMatch[1]!;
        if (method === 'GET') {
          const project = store.getProject(projectId);
          if (!project) {
            sendJson(res, 404, { error: 'NOT_FOUND', message: `Project "${projectId}" not found` });
            return;
          }
          sendJson(res, 200, {
            project,
            compiledRooms: compileProjectDiagnostics(project, store),
          });
          return;
        }
        if (method === 'PUT') {
          const body = (await readJsonBody(req)) as Record<string, unknown>;
          const payload = { ...body, id: projectId };
          const saved = store.saveProject(payload);
          sendJson(res, 200, {
            project: saved,
            compiledRooms: compileProjectDiagnostics(saved, store),
          });
          return;
        }
        if (method === 'DELETE') {
          const deleted = store.deleteProject(projectId);
          if (!deleted) {
            sendJson(res, 404, { error: 'NOT_FOUND', message: `Project "${projectId}" not found` });
            return;
          }
          sendJson(res, 200, { deleted: true, id: projectId });
          return;
        }
      }

      // 5. Phase 2 Signed Two-File Export: GET /api/projects/:id/export/split
      const exportMatch = pathname.match(/^\/api\/projects\/([^/]+)\/export\/split$/);
      if (method === 'GET' && exportMatch) {
        const project = store.getProject(exportMatch[1]!);
        if (!project) {
          sendJson(res, 404, { error: 'NOT_FOUND', message: 'Project not found' });
          return;
        }
        sendJson(res, 200, buildSignedPhase2Bundle(project));
        return;
      }

      // 5a. Standalone Static Web Player ZIP Export (itch.io ready): GET /api/projects/:id/export/player.zip
      const playerZipMatch = pathname.match(/^\/api\/projects\/([^/]+)\/export\/player\.zip$/);
      if (method === 'GET' && playerZipMatch) {
        const projectId = playerZipMatch[1]!;
        const commercialOnly =
          urlObj.searchParams.get('commercialOnly') === '1' ||
          urlObj.searchParams.get('commercialOnly') === 'true';
        const stripNc =
          urlObj.searchParams.get('stripNc') === '1' ||
          urlObj.searchParams.get('stripNc') === 'true';
        const allowUnsolvable =
          urlObj.searchParams.get('allowUnsolvable') === '1' ||
          urlObj.searchParams.get('allowUnsolvable') === 'true';
        const exported = await exportStaticPlayerAsync(store, projectId, {
          returnZipBuffer: true,
          commercialOnly,
          stripNc,
          allowUnsolvable,
          playerDistDir: options.staticPlayerDir,
        });
        const zipBuf = exported.zipBuffer!;
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': 'application/zip',
          'Content-Length': zipBuf.byteLength,
          'Content-Disposition': `attachment; filename="${projectId}-player.zip"`,
          'Cache-Control': 'no-store',
          'X-Player-Sha256': exported.zipSha256!,
          'X-Player-Files': String(exported.fileCount),
          'X-Bundle-Omitted-Count': String(exported.omittedAssets.length),
        });
        res.end(zipBuf);
        return;
      }

      // 5b. Multi-Engine Pack ZIP Export (read-only RAM stream): GET /api/projects/:id/export/engine.zip?target=...
      const engineZipMatch = pathname.match(/^\/api\/projects\/([^/]+)\/export\/engine\.zip$/);
      if (method === 'GET' && engineZipMatch) {
        const projectId = engineZipMatch[1]!;
        const rawTarget = (urlObj.searchParams.get('target') ?? '').trim().toLowerCase();
        if (!isEngineExportTarget(rawTarget)) {
          sendJson(res, 400, {
            error: 'INVALID_ENGINE_TARGET',
            message: 'Invalid engine target. Expected one of: godot, unity, ue5, gltf.',
          });
          return;
        }
        const commercialOnly =
          urlObj.searchParams.get('commercialOnly') === '1' ||
          urlObj.searchParams.get('commercialOnly') === 'true';
        const stripNc =
          urlObj.searchParams.get('stripNc') === '1' ||
          urlObj.searchParams.get('stripNc') === 'true';
        const allowUnsolvable =
          urlObj.searchParams.get('allowUnsolvable') === '1' ||
          urlObj.searchParams.get('allowUnsolvable') === 'true';
        const exported = await exportEnginePackAsync(store, projectId, {
          target: rawTarget,
          returnZipBuffer: true,
          commercialOnly,
          stripNc,
          allowUnsolvable,
        });
        const zipBuf = exported.zipBuffer!;
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': 'application/zip',
          'Content-Length': zipBuf.byteLength,
          'Content-Disposition': `attachment; filename="${exported.projectId}-${exported.target}.zip"`,
          'Cache-Control': 'no-store',
          'X-Engine-Target': exported.target,
          'X-Engine-Sha256': exported.zipSha256!,
          'X-Engine-Files': String(exported.fileCount),
          'X-Bundle-Omitted-Count': String(exported.omittedAssets.length),
        });
        res.end(zipBuf);
        return;
      }

      // 5b. Non-disruptive Local Open-Source Worker Probe: GET /api/worker/probe
      if (method === 'GET' && pathname === '/api/worker/probe') {
        const customUrl = urlObj.searchParams.get('workerUrl') ?? undefined;
        if (customUrl !== undefined && !verifyCsrfToken(req.headers['x-charter-token'], csrfToken)) {
          sendJson(res, 403, {
            error: 'INVALID_CSRF_TOKEN',
            message: 'Custom workerUrl probe requires a valid X-Charter-Token header.',
          });
          return;
        }
        if (!relayRef) {
          sendJson(res, 503, { error: 'RELAY_NOT_READY', message: 'Stage relay not attached' });
          return;
        }
        const probe = await relayRef.probeOpenSourceWorker(customUrl);
        sendJson(res, 200, probe);
        return;
      }

      // 5c. Phase 2 / PR 10C Live @ai-rpg-engine Play Mode Endpoints (In-Process + optional external sidecar)
      const rpgStartMatch = pathname.match(/^\/api\/projects\/([^/]+)\/rpg\/start$/);
      if (method === 'POST' && rpgStartMatch) {
        const project = store.getProject(rpgStartMatch[1]!);
        if (!project) {
          sendJson(res, 404, { error: 'NOT_FOUND', message: 'Project not found' });
          return;
        }
        const body = (await readJsonBody(req)) as {
          hostPackId?: string;
          seed?: number;
          startRoomId?: string;
          mode?: 'in-process' | 'sidecar' | 'auto';
        };
        const explicitCliEnv = Boolean(process.env.AI_RPG_ENGINE_CLI_PATH?.trim());
        const useInProcess =
          body.mode === 'in-process' ||
          (body.mode !== 'sidecar' &&
            !explicitCliEnv &&
            !existsSync(resolveAiRpgEngineCliPath()));

        if (useInProcess) {
          await sidecarManager.stop();
          const state = inProcessRpgManager.start({
            project,
            seed: body.seed,
            startRoomId: body.startRoomId,
          });
          sendJson(res, 200, state);
          return;
        }

        try {
          inProcessRpgManager.stop();
          const state = await sidecarManager.start({
            project,
            hostPackId: body.hostPackId,
            seed: body.seed,
            startRoomId: body.startRoomId,
          });
          sendJson(res, 200, { ...state, runtimeMode: 'sidecar' });
        } catch (err) {
          if (err instanceof SidecarNotFoundError) {
            sendJson(res, 503, {
              error: 'SIDECAR_NOT_FOUND',
              expectedPath: err.expectedPath,
              message:
                'Sidecar CLI binary not found. Build @ai-rpg-engine/cli or set AI_RPG_ENGINE_CLI_PATH.',
            });
            return;
          }
          throw err;
        }
        return;
      }

      const rpgStateMatch = pathname.match(/^\/api\/projects\/([^/]+)\/rpg\/state$/);
      if (method === 'GET' && rpgStateMatch) {
        const targetId = rpgStateMatch[1]!;
        const inProc = inProcessRpgManager.getActive();
        if (inProc && inProc.projectId === targetId) {
          sendJson(res, 200, inProc.getState());
          return;
        }
        sendJson(res, 200, sidecarManager.getStateForProject(targetId));
        return;
      }

      const rpgActionMatch = pathname.match(/^\/api\/projects\/([^/]+)\/rpg\/action$/);
      if (method === 'POST' && rpgActionMatch) {
        const targetId = rpgActionMatch[1]!;
        const inProc = inProcessRpgManager.getActive();
        const activeSidecar = sidecarManager.getActive();
        if (inProc && inProc.projectId === targetId) {
          const latestProject = store.getProject(targetId);
          if (latestProject) inProc.updateProjectSnapshot(latestProject);
          const body = (await readJsonBody(req)) as StrictSidecarSubmitActionParams & {
            nativeAudioOutput?: boolean;
          };
          const { nativeAudioOutput, ...actionParams } = body;
          const result = inProc.submitAction(actionParams, Boolean(nativeAudioOutput));
          sendJson(res, 200, result);
          return;
        }
        if (!activeSidecar || activeSidecar.projectId !== targetId) {
          sendJson(res, 409, {
            error: 'RPG_SESSION_NOT_ACTIVE',
            message: 'No active RPG session for this project. Call /rpg/start first.',
          });
          return;
        }
        const latestProject = store.getProject(targetId);
        if (latestProject) activeSidecar.updateProjectSnapshot(latestProject);
        const body = (await readJsonBody(req)) as StrictSidecarSubmitActionParams & {
          nativeAudioOutput?: boolean;
        };
        const { nativeAudioOutput, ...actionParams } = body;
        const result = await activeSidecar.submitAction(actionParams, Boolean(nativeAudioOutput));
        sendJson(res, 200, result);
        return;
      }

      const rpgAdvanceMatch = pathname.match(/^\/api\/projects\/([^/]+)\/rpg\/advance$/);
      if (method === 'POST' && rpgAdvanceMatch) {
        const targetId = rpgAdvanceMatch[1]!;
        const inProc = inProcessRpgManager.getActive();
        const activeSidecar = sidecarManager.getActive();
        if (inProc && inProc.projectId === targetId) {
          const latestProject = store.getProject(targetId);
          if (latestProject) inProc.updateProjectSnapshot(latestProject);
          const body = (await readJsonBody(req)) as { rounds?: number; nativeAudioOutput?: boolean };
          const result = inProc.advance(body.rounds ?? 1, Boolean(body.nativeAudioOutput));
          sendJson(res, 200, result);
          return;
        }
        if (!activeSidecar || activeSidecar.projectId !== targetId) {
          sendJson(res, 409, {
            error: 'RPG_SESSION_NOT_ACTIVE',
            message: 'No active RPG session for this project.',
          });
          return;
        }
        const latestProject = store.getProject(targetId);
        if (latestProject) activeSidecar.updateProjectSnapshot(latestProject);
        const body = (await readJsonBody(req)) as { rounds?: number; nativeAudioOutput?: boolean };
        const result = await activeSidecar.advance(body.rounds ?? 1, Boolean(body.nativeAudioOutput));
        sendJson(res, 200, result);
        return;
      }

      const rpgSaveMatch = pathname.match(/^\/api\/projects\/([^/]+)\/rpg\/save$/);
      if (method === 'POST' && rpgSaveMatch) {
        const targetId = rpgSaveMatch[1]!;
        const inProc = inProcessRpgManager.getActive();
        const activeSidecar = sidecarManager.getActive();
        if (inProc && inProc.projectId === targetId) {
          sendJson(res, 200, await inProc.save());
          return;
        }
        if (!activeSidecar || activeSidecar.projectId !== targetId) {
          sendJson(res, 409, {
            error: 'RPG_SESSION_NOT_ACTIVE',
            message: 'No active RPG session for this project.',
          });
          return;
        }
        const checkpoint = await activeSidecar.save();
        sendJson(res, 200, checkpoint);
        return;
      }

      const rpgLoadMatch = pathname.match(/^\/api\/projects\/([^/]+)\/rpg\/load$/);
      if (method === 'POST' && rpgLoadMatch) {
        const targetId = rpgLoadMatch[1]!;
        const inProc = inProcessRpgManager.getActive();
        if (!inProc || inProc.projectId !== targetId) {
          sendJson(res, 409, {
            error: 'RPG_SESSION_NOT_ACTIVE',
            message: 'No active in-process RPG session for this project.',
          });
          return;
        }
        const latestProject = store.getProject(targetId);
        if (latestProject) inProc.updateProjectSnapshot(latestProject);
        const body = (await readJsonBody(req)) as {
          rawJson?: string;
          clipboardCode?: string;
          migrate?: boolean;
        };
        const result = await inProc.load(body);
        if (!result.ok) {
          sendJson(res, result.status, {
            error: result.code,
            message: result.message,
            ...(result.backupJson ? { backupJson: result.backupJson } : {}),
            ...(result.savedPackHash ? { savedPackHash: result.savedPackHash } : {}),
          });
          return;
        }
        sendJson(res, 200, {
          state: result.state,
          visualBeat: result.visualBeat,
          ...(result.migrated ? { migrated: result.migrated } : {}),
        });
        return;
      }

      const rpgStopMatch = pathname.match(/^\/api\/projects\/([^/]+)\/rpg\/stop$/);
      if (method === 'POST' && rpgStopMatch) {
        const targetId = rpgStopMatch[1]!;
        let stopped = false;
        if (inProcessRpgManager.getActive()?.projectId === targetId) {
          inProcessRpgManager.stop();
          stopped = true;
        }
        if (sidecarManager.getActive()?.projectId === targetId) {
          await sidecarManager.stop();
          stopped = true;
        }
        sendJson(res, 200, { stopped });
        return;
      }

      // 6. Anchor Upload / Pin: POST /api/projects/:id/rooms/:roomId/anchor
      const anchorPostMatch = pathname.match(/^\/api\/projects\/([^/]+)\/rooms\/([^/]+)\/anchor$/);
      if (method === 'POST' && anchorPostMatch) {
        const [, projectId, roomId] = anchorPostMatch;
        const body = (await readJsonBody(req)) as {
          base64Data?: string;
          slot?: AnchorSlot;
          architecturalOnly?: boolean;
          provenanceKind?: 'manual-upload' | 'still-pregen' | 'pinned-walk-frame';
          providerId?: string;
        };
        if (!body.base64Data || typeof body.base64Data !== 'string') {
          sendJson(res, 400, { error: 'INVALID_IMAGE', message: 'base64Data is required' });
          return;
        }
        const stripped = body.base64Data.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
        const imageBuffer = Buffer.from(stripped, 'base64');
        if (imageBuffer.byteLength < 64) {
          sendJson(res, 400, { error: 'INVALID_IMAGE', message: 'Image buffer too small' });
          return;
        }
        const slot: AnchorSlot =
          body.slot === 'architectural' ||
          body.slot?.startsWith('entry:') ||
          body.slot?.startsWith('variant:')
            ? body.slot
            : 'canonical';
        const result = await store.saveRoomAnchor({
          projectId: projectId!,
          roomId: roomId!,
          slot,
          imageBuffer,
          architecturalOnly: body.architecturalOnly,
          provenanceKind: body.provenanceKind ?? 'manual-upload',
          providerId: body.providerId,
        });
        sendJson(res, 200, {
          ...result,
          compiledRooms: compileProjectDiagnostics(result.project, store),
        });
        return;
      }

      // 7. Anchor Delete: DELETE /api/projects/:id/rooms/:roomId/anchor/:slot
      const anchorDelMatch = pathname.match(
        /^\/api\/projects\/([^/]+)\/rooms\/([^/]+)\/anchor\/(.+)$/,
      );
      if (method === 'DELETE' && anchorDelMatch) {
        const [, projectId, roomId, slotRaw] = anchorDelMatch;
        const decodedSlot = decodeURIComponent(slotRaw!);
        const slot: AnchorSlot =
          decodedSlot === 'architectural' ||
          decodedSlot.startsWith('entry:') ||
          decodedSlot.startsWith('variant:')
            ? (decodedSlot as AnchorSlot)
            : 'canonical';
        const project = store.deleteRoomAnchor({
          projectId: projectId!,
          roomId: roomId!,
          slot,
        });
        sendJson(res, 200, {
          project,
          compiledRooms: compileProjectDiagnostics(project, store),
        });
        return;
      }

      // 8. Anchor JPEG serve: GET /api/projects/:id/anchors/:filename
      const anchorGetMatch = pathname.match(/^\/api\/projects\/([^/]+)\/anchors\/([^/]+)$/);
      if (method === 'GET' && anchorGetMatch) {
        const [, projectId, filename] = anchorGetMatch;
        const buf = store.readAnchorBuffer(projectId!, filename!);
        if (!buf) {
          res.writeHead(404, {
            ...SECURITY_HEADERS,
            'Content-Type': 'text/plain; charset=utf-8',
          });
          res.end('Anchor not found');
          return;
        }
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': 'image/jpeg',
          'Content-Length': buf.byteLength,
          'Cache-Control': 'no-cache',
        });
        res.end(buf);
        return;
      }

      // 8a. Standee Sprite Upload & Declared-Path Serve:
      //     POST /api/projects/:id/rooms/:roomId/occupants/:occupantId/sprite
      //     GET  /api/projects/:id/sprites/:filename
      const spriteUploadMatch = pathname.match(
        /^\/api\/projects\/([^/]+)\/rooms\/([^/]+)\/occupants\/([^/]+)\/sprite$/,
      );
      if (method === 'POST' && spriteUploadMatch) {
        const [, projectId, roomId, occupantId] = spriteUploadMatch;
        const existingProject = store.getProject(projectId!);
        if (!existingProject) {
          sendJson(res, 404, { error: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
          return;
        }
        const targetRoom = existingProject.rooms.find((r) => r.id === roomId);
        if (!targetRoom) {
          sendJson(res, 404, { error: 'ROOM_NOT_FOUND', message: 'Room not found.' });
          return;
        }
        if (!targetRoom.occupants.some((o) => o.id === occupantId)) {
          sendJson(res, 404, { error: 'OCCUPANT_NOT_FOUND', message: 'Occupant not found.' });
          return;
        }
        if (!targetRoom.neural.bakedSplat) {
          sendJson(res, 409, {
            error: 'SPLAT_REQUIRED',
            message: 'Upload a baked 3DGS splat for this room before attaching a standee sprite.',
          });
          return;
        }

        const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
        let rawBuf: Buffer;
        let kind: StandeeSpriteKind | undefined;
        let license: SpdxAssetLicense | undefined;
        let commercialUseAllowed: boolean | undefined;
        let attribution: string | undefined;
        let worldHeightMeters: number | undefined;
        let worldWidthMeters: number | undefined;

        if (contentType.includes('application/json')) {
          const body = (await readJsonBody(req, Math.ceil(SPRITE_UPLOAD_MAX_BYTES * 2.5))) as {
            base64Data?: string;
            frameBase64List?: string[];
            kind?: StandeeSpriteKind;
            license?: SpdxAssetLicense;
            commercialUseAllowed?: boolean;
            attribution?: string;
            worldHeightMeters?: number;
            worldWidthMeters?: number;
          };
          if (Array.isArray(body.frameBase64List) && body.frameBase64List.length > 0) {
            const frameBufs = body.frameBase64List.map((item) => {
              const stripped = String(item).replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
              return Buffer.from(stripped, 'base64');
            });
            try {
              const stitched = await stitchTurnaroundFramesToPng(frameBufs, { kind: body.kind });
              rawBuf = stitched.pngBuffer;
              kind = stitched.kind;
            } catch (err) {
              if (err instanceof SpriteCodecError) {
                const status = err.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
                sendJson(res, status, { error: err.code, message: err.message });
                return;
              }
              throw err;
            }
          } else if (body.base64Data && typeof body.base64Data === 'string') {
            const stripped = body.base64Data.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
            rawBuf = Buffer.from(stripped, 'base64');
            kind = body.kind;
          } else {
            sendJson(res, 400, {
              error: 'INVALID_SPRITE',
              message: 'base64Data or frameBase64List is required for JSON sprite upload.',
            });
            return;
          }
          license = body.license;
          commercialUseAllowed = body.commercialUseAllowed;
          attribution = body.attribution;
          worldHeightMeters = body.worldHeightMeters;
          worldWidthMeters = body.worldWidthMeters;
        } else {
          rawBuf = await readRawBody(req, SPRITE_UPLOAD_MAX_BYTES);
          const qKind = urlObj.searchParams.get('kind');
          if (qKind === 'cutout-1dir' || qKind === 'turnaround-4dir' || qKind === 'turnaround-8dir') {
            kind = qKind;
          }
          const qLic = urlObj.searchParams.get('license');
          if (qLic) license = qLic as SpdxAssetLicense;
          const qH = urlObj.searchParams.get('worldHeightMeters');
          const qW = urlObj.searchParams.get('worldWidthMeters');
          if (qH !== null && Number.isFinite(Number(qH))) worldHeightMeters = Number(qH);
          if (qW !== null && Number.isFinite(Number(qW))) worldWidthMeters = Number(qW);
        }

        try {
          const saved = await store.saveOccupantSprite({
            projectId: projectId!,
            roomId: roomId!,
            occupantId: occupantId!,
            buffer: rawBuf,
            kind,
            license,
            commercialUseAllowed,
            attribution,
            worldHeightMeters,
            worldWidthMeters,
          });
          sendJson(res, 200, {
            ...saved,
            compiledRooms: compileProjectDiagnostics(saved.project, store),
          });
        } catch (err) {
          if (err instanceof SpriteCodecError) {
            const status = err.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
            sendJson(res, status, { error: err.code, message: err.message });
            return;
          }
          throw err;
        }
        return;
      }

      // 8a-0. Hotspot Prop-Strip Sprite Upload:
      //       POST /api/projects/:id/rooms/:roomId/hotspots/:interactableId/sprite
      const hotspotSpriteUploadMatch = pathname.match(
        /^\/api\/projects\/([^/]+)\/rooms\/([^/]+)\/hotspots\/([^/]+)\/sprite$/,
      );
      if (method === 'POST' && hotspotSpriteUploadMatch) {
        const [, projectId, roomId, rawInteractableId] = hotspotSpriteUploadMatch;
        const interactableId = decodeURIComponent(rawInteractableId!);
        const existingProject = store.getProject(projectId!);
        if (!existingProject) {
          sendJson(res, 404, { error: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
          return;
        }
        const targetRoom = existingProject.rooms.find((r) => r.id === roomId);
        if (!targetRoom) {
          sendJson(res, 404, { error: 'ROOM_NOT_FOUND', message: 'Room not found.' });
          return;
        }
        if (!targetRoom.interactables.some((ia) => ia.id === interactableId)) {
          sendJson(res, 404, { error: 'HOTSPOT_NOT_FOUND', message: 'Interactable hotspot not found.' });
          return;
        }
        if (!targetRoom.neural.bakedSplat) {
          sendJson(res, 409, {
            error: 'SPLAT_REQUIRED',
            message: 'Upload a baked 3DGS splat for this room before attaching a prop standee sprite.',
          });
          return;
        }

        const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
        let rawBuf: Buffer;
        let kind: StandeeSpriteKind | undefined;
        let frameCount: number | undefined;
        let stateId: string | undefined;
        let license: SpdxAssetLicense | undefined;
        let commercialUseAllowed: boolean | undefined;
        let attribution: string | undefined;
        let worldHeightMeters: number | undefined;
        let worldWidthMeters: number | undefined;

        if (contentType.includes('application/json')) {
          const body = (await readJsonBody(req, Math.ceil(SPRITE_UPLOAD_MAX_BYTES * 2.5))) as {
            base64Data?: string;
            frameBase64List?: string[];
            kind?: StandeeSpriteKind;
            frameCount?: number;
            stateId?: string;
            license?: SpdxAssetLicense;
            commercialUseAllowed?: boolean;
            attribution?: string;
            worldHeightMeters?: number;
            worldWidthMeters?: number;
          };
          if (typeof body.frameCount === 'number' && Number.isFinite(body.frameCount)) {
            frameCount = Math.round(body.frameCount);
          }
          if (Array.isArray(body.frameBase64List) && body.frameBase64List.length > 0) {
            const frameBufs = body.frameBase64List.map((item) => {
              const stripped = String(item).replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
              return Buffer.from(stripped, 'base64');
            });
            try {
              const stitched = await stitchTurnaroundFramesToPng(frameBufs, {
                kind: body.kind ?? 'prop-strip',
                frameCount: frameCount ?? frameBufs.length,
              });
              rawBuf = stitched.pngBuffer;
              kind = stitched.kind;
              frameCount = stitched.frameCount;
            } catch (err) {
              if (err instanceof SpriteCodecError) {
                const status = err.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
                sendJson(res, status, { error: err.code, message: err.message });
                return;
              }
              throw err;
            }
          } else if (body.base64Data && typeof body.base64Data === 'string') {
            const stripped = body.base64Data.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
            rawBuf = Buffer.from(stripped, 'base64');
            kind = body.kind;
          } else {
            sendJson(res, 400, {
              error: 'INVALID_SPRITE',
              message: 'base64Data or frameBase64List is required for JSON prop sprite upload.',
            });
            return;
          }
          stateId = typeof body.stateId === 'string' ? body.stateId : undefined;
          license = body.license;
          commercialUseAllowed = body.commercialUseAllowed;
          attribution = body.attribution;
          worldHeightMeters = body.worldHeightMeters;
          worldWidthMeters = body.worldWidthMeters;
        } else {
          rawBuf = await readRawBody(req, SPRITE_UPLOAD_MAX_BYTES);
          const qKind = urlObj.searchParams.get('kind');
          if (
            qKind === 'prop-strip' ||
            qKind === 'cutout-1dir' ||
            qKind === 'turnaround-4dir' ||
            qKind === 'turnaround-8dir'
          ) {
            kind = qKind;
          }
          const qFrames = urlObj.searchParams.get('frameCount');
          if (qFrames !== null && Number.isFinite(Number(qFrames))) {
            frameCount = Math.round(Number(qFrames));
          }
          stateId = urlObj.searchParams.get('stateId') ?? undefined;
          const qLic = urlObj.searchParams.get('license');
          if (qLic) license = qLic as SpdxAssetLicense;
          const qH = urlObj.searchParams.get('worldHeightMeters');
          const qW = urlObj.searchParams.get('worldWidthMeters');
          if (qH !== null && Number.isFinite(Number(qH))) worldHeightMeters = Number(qH);
          if (qW !== null && Number.isFinite(Number(qW))) worldWidthMeters = Number(qW);
        }

        try {
          const saved = await store.saveHotspotSprite({
            projectId: projectId!,
            roomId: roomId!,
            interactableId,
            stateId,
            buffer: rawBuf,
            kind: kind ?? 'prop-strip',
            frameCount,
            license,
            commercialUseAllowed,
            attribution,
            worldHeightMeters,
            worldWidthMeters,
          });
          sendJson(res, 200, {
            ...saved,
            compiledRooms: compileProjectDiagnostics(saved.project, store),
          });
        } catch (err) {
          if (err instanceof SpriteCodecError) {
            const status = err.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
            sendJson(res, status, { error: err.code, message: err.message });
            return;
          }
          throw err;
        }
        return;
      }

      const spriteGetMatch = pathname.match(/^\/api\/projects\/([^/]+)\/sprites\/([^/]+)$/);
      if (method === 'GET' && spriteGetMatch) {
        const [, projectId, filename] = spriteGetMatch;
        const proj = store.getProject(projectId!);
        const expectedRel = `sprites/${filename!}`;
        const isDeclared = Boolean(
          proj?.rooms.some((r) => {
            const sp = r.neural.bakedSplat;
            if (!sp) return false;
            for (const a of Object.values(sp.occupantAnchors ?? {})) {
              if (a.standeeVisual?.relativePath === expectedRel) return true;
            }
            for (const p of Object.values(sp.hotspotAnchors ?? {})) {
              if (p.standeeVisual?.relativePath === expectedRel) return true;
              for (const st of p.propMachine?.states ?? []) {
                if (st.standeeVisual?.relativePath === expectedRel) return true;
              }
            }
            return false;
          }),
        );
        const buf = isDeclared ? store.readSpriteBuffer(projectId!, filename!) : null;
        if (!buf) {
          res.writeHead(404, {
            ...SECURITY_HEADERS,
            'Content-Type': 'text/plain; charset=utf-8',
          });
          res.end('Sprite not found');
          return;
        }
        const mime = STATIC_MIME_TYPES[extname(filename!).toLowerCase()] ?? 'application/octet-stream';
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': mime,
          'Content-Length': buf.byteLength,
          'Cache-Control': 'no-cache',
        });
        res.end(buf);
        return;
      }

      // 8a-ii. Pre-Baked Voice Stem Upload & Declared-Path Serve (ZERO CLI baker import):
      //        POST /api/projects/:id/voices
      //        POST /api/projects/:id/dialogues/:dialogueId/nodes/:nodeId/voice
      //        GET  /api/projects/:id/voices/:filename
      const voiceUploadNodeMatch = pathname.match(
        /^\/api\/projects\/([^/]+)\/dialogues\/([^/]+)\/nodes\/([^/]+)\/voice$/,
      );
      const voiceUploadDirectMatch = pathname.match(/^\/api\/projects\/([^/]+)\/voices$/);
      if (method === 'POST' && (voiceUploadNodeMatch || voiceUploadDirectMatch)) {
        const projectId = (voiceUploadNodeMatch?.[1] ?? voiceUploadDirectMatch?.[1])!;
        const existingProject = store.getProject(projectId);
        if (!existingProject) {
          sendJson(res, 404, { error: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
          return;
        }

        const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
        const maxUploadBytes = 2 * 1024 * 1024; // Allow <= 2 MiB WAV pre-normalization (downsampled & capped <= 512 KiB)
        let rawBuf: Buffer;
        let stemId: string | undefined;
        let voiceId: string | undefined;
        let speed: number | undefined;
        let captionText: string | undefined;
        let dialogueId = voiceUploadNodeMatch ? decodeURIComponent(voiceUploadNodeMatch[2]!) : undefined;
        let nodeId = voiceUploadNodeMatch ? decodeURIComponent(voiceUploadNodeMatch[3]!) : undefined;
        let license: SpdxAssetLicense | undefined;
        let commercialUseAllowed: boolean | undefined;
        let attribution: string | undefined;

        if (contentType.includes('application/json')) {
          const body = (await readJsonBody(req, Math.ceil(maxUploadBytes * 1.4))) as {
            base64Data?: string;
            stemId?: string;
            voiceId?: string;
            speed?: number;
            captionText?: string;
            dialogueId?: string;
            nodeId?: string;
            license?: SpdxAssetLicense;
            commercialUseAllowed?: boolean;
            attribution?: string;
          };
          if (!body.base64Data || typeof body.base64Data !== 'string') {
            sendJson(res, 400, {
              error: 'INVALID_VOICE_AUDIO',
              message: 'base64Data is required for JSON voice upload.',
            });
            return;
          }
          const stripped = body.base64Data.replace(/^data:audio\/[a-z0-9.+-]+;base64,/i, '');
          rawBuf = Buffer.from(stripped, 'base64');
          stemId = body.stemId;
          voiceId = body.voiceId;
          speed = body.speed;
          captionText = body.captionText;
          dialogueId = dialogueId ?? body.dialogueId;
          nodeId = nodeId ?? body.nodeId;
          license = body.license;
          commercialUseAllowed = body.commercialUseAllowed;
          attribution = body.attribution;
        } else {
          rawBuf = await readRawBody(req, maxUploadBytes);
          stemId = urlObj.searchParams.get('stemId') ?? undefined;
          voiceId = urlObj.searchParams.get('voiceId') ?? undefined;
          const qSpeed = urlObj.searchParams.get('speed');
          if (qSpeed !== null && Number.isFinite(Number(qSpeed))) speed = Number(qSpeed);
          captionText = urlObj.searchParams.get('captionText') ?? undefined;
          dialogueId = dialogueId ?? (urlObj.searchParams.get('dialogueId') ?? undefined);
          nodeId = nodeId ?? (urlObj.searchParams.get('nodeId') ?? undefined);
          const qLic = urlObj.searchParams.get('license');
          if (qLic) license = qLic as SpdxAssetLicense;
        }

        if (rawBuf.byteLength > VOICE_STEM_MAX_BYTES && !contentType.includes('wav')) {
          // Non-WAV raw uploads (e.g. MP3) cannot be downsampled — reject immediately over 512 KiB
          const isRiff =
            rawBuf.byteLength >= 12 &&
            rawBuf.toString('ascii', 0, 4) === 'RIFF' &&
            rawBuf.toString('ascii', 8, 12) === 'WAVE';
          if (!isRiff) {
            sendJson(res, 413, {
              error: 'VOICE_STEM_TOO_LARGE',
              message: `Voice stem exceeds ${VOICE_STEM_MAX_BYTES}-byte (512 KiB) limit.`,
            });
            return;
          }
        }

        const resolvedStemId =
          stemId?.trim() ||
          (dialogueId && nodeId ? `${dialogueId}-${nodeId}` : `voice-${Date.now().toString(36)}`);

        try {
          const saved = store.saveVoiceStem({
            projectId,
            stemId: resolvedStemId,
            buffer: rawBuf,
            voiceId,
            speed,
            captionText,
            dialogueId,
            nodeId,
            normalizeWav: true,
            license,
            commercialUseAllowed,
            attribution,
            generatorId: 'studio-upload',
          });
          sendJson(res, 200, {
            ...saved,
            compiledRooms: compileProjectDiagnostics(saved.project, store),
          });
        } catch (err) {
          if (err instanceof VoiceAudioError) {
            const status =
              err.code === 'DIALOGUE_NODE_NOT_FOUND'
                ? 404
                : err.code === 'VOICE_STEM_TOO_LARGE' || err.code === 'PAYLOAD_TOO_LARGE'
                  ? 413
                  : 400;
            sendJson(res, status, { error: err.code, message: err.message });
            return;
          }
          throw err;
        }
        return;
      }

      const voiceGetMatch = pathname.match(/^\/api\/projects\/([^/]+)\/voices\/([^/]+)$/);
      if (method === 'GET' && voiceGetMatch) {
        const [, projectId, filename] = voiceGetMatch;
        const proj = store.getProject(projectId!);
        const expectedRel = `voices/${filename!}`;
        const isDeclared = Boolean(
          proj?.rpg?.voiceStems?.some((s) => s.relativePath === expectedRel),
        );
        const buf = isDeclared ? store.readVoiceBuffer(projectId!, filename!) : null;
        if (!buf) {
          res.writeHead(404, {
            ...SECURITY_HEADERS,
            'Content-Type': 'text/plain; charset=utf-8',
          });
          res.end('Voice stem not found');
          return;
        }
        const mime = STATIC_MIME_TYPES[extname(filename!).toLowerCase()] ?? 'application/octet-stream';
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': mime,
          'Content-Length': buf.byteLength,
          'Cache-Control': 'no-cache',
        });
        res.end(buf);
        return;
      }

      // 8b. Baked 3DGS Splat CRUD: POST / GET / DELETE /api/projects/:id/rooms/:roomId/splat
      const splatRouteMatch = pathname.match(/^\/api\/projects\/([^/]+)\/rooms\/([^/]+)\/splat$/);
      if (splatRouteMatch) {
        const [, projectId, roomId] = splatRouteMatch;
        if (method === 'GET') {
          const found = store.readRoomSplatBuffer(projectId!, roomId!);
          if (!found) {
            sendJson(res, 404, {
              error: 'SPLAT_NOT_FOUND',
              message: `No baked 3DGS splat found for room "${roomId}"`,
            });
            return;
          }
          res.writeHead(200, {
            ...SECURITY_HEADERS,
            'Content-Type': 'application/octet-stream',
            'Content-Length': found.buffer.byteLength,
            'Cache-Control': 'no-cache',
            'ETag': `"${found.sha256}"`,
            'X-Splat-Format': found.format,
          });
          res.end(found.buffer);
          return;
        }

        if (method === 'DELETE') {
          const project = store.deleteRoomSplat({ projectId: projectId!, roomId: roomId! });
          sendJson(res, 200, {
            project,
            compiledRooms: compileProjectDiagnostics(project, store),
          });
          return;
        }

        if (method === 'POST') {
          const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
          const isJsonSplatUpload = contentType.includes('application/json');
          let jsonMutexAcquired = false;

          try {
            let splatBuffer: Buffer;
            let formatHint: SplatFormat | undefined;
            let generatorId: string | undefined;
            let sourceAnchorSha256: string | undefined;
            let recommendedTransform: SplatTransform | undefined;
            let ingestReport: SplatIngestReport | undefined;
            let spawnPose:
              | { position: [number, number, number]; yawDeg: number; moveRadiusMeters: number }
              | undefined;

            if (isJsonSplatUpload) {
              // Read and decode the JSON body BEFORE acquiring splatIngestMutex so slow HTTP
              // clients cannot starve concurrent splat uploads.
              const body = (await readJsonBody(
                req,
                Math.ceil(splatMaxBytes * 1.38),
                splatIngestTimeoutMs,
              )) as {
                base64Data?: string;
                format?: SplatFormat;
                generatorId?: string;
                sourceAnchorSha256?: string;
                spawnPose?: {
                  position: [number, number, number];
                  yawDeg: number;
                  moveRadiusMeters: number;
                };
              };
              if (!body.base64Data || typeof body.base64Data !== 'string') {
                sendJson(res, 400, {
                  error: 'INVALID_SPLAT',
                  message: 'base64Data is required for JSON splat upload',
                });
                return;
              }
              splatBuffer = Buffer.from(body.base64Data, 'base64');
              if (splatBuffer.byteLength > splatMaxBytes) {
                throw new Error('PAYLOAD_TOO_LARGE');
              }
              formatHint = body.format === 'spz' || body.format === 'ply' ? body.format : undefined;
              generatorId = body.generatorId;
              sourceAnchorSha256 = body.sourceAnchorSha256;
              spawnPose = body.spawnPose;
              if (!splatIngestMutex.tryAcquire()) {
                res.setHeader('Connection', 'close');
                sendJson(res, 429, {
                  error: 'INGEST_BUSY',
                  message: 'Another splat ingest is currently in progress; wait a moment and retry.',
                });
                return;
              }
              jsonMutexAcquired = true;
            } else {
              const compactMode = parseCompactMode(urlObj.searchParams.get('compact'));
              const qFmt = urlObj.searchParams.get('format');
              formatHint = qFmt === 'spz' || qFmt === 'ply' ? qFmt : undefined;
              generatorId = urlObj.searchParams.get('generatorId') ?? undefined;
              const qAnchor = urlObj.searchParams.get('sourceAnchorSha256');
              if (qAnchor !== null) sourceAnchorSha256 = qAnchor;
              const qRadius = urlObj.searchParams.get('moveRadiusMeters');
              const qYaw = urlObj.searchParams.get('yawDeg');
              const qX = urlObj.searchParams.get('spawnX');
              const qY = urlObj.searchParams.get('spawnY');
              const qZ = urlObj.searchParams.get('spawnZ');
              if (qRadius !== null || qYaw !== null || qX !== null || qY !== null || qZ !== null) {
                const rad = Number(qRadius ?? 3.5);
                const yaw = Number(qYaw ?? 0);
                const sx = Number(qX ?? 0);
                const sy = Number(qY ?? 1.65);
                const sz = Number(qZ ?? 3.2);
                if ([rad, yaw, sx, sy, sz].every(Number.isFinite) && rad > 0) {
                  spawnPose = { position: [sx, sy, sz], yawDeg: yaw, moveRadiusMeters: rad };
                }
              }

              const rawCl = req.headers['content-length'];
              const declaredContentLength =
                typeof rawCl === 'string' && rawCl.trim() !== '' ? Number(rawCl) : undefined;

              try {
                const ingested = await ingestSplatStream(req, {
                  compactMode,
                  declaredContentLength,
                  splatMaxBytes,
                  plyStreamMaxBytes,
                  timeoutMs: splatIngestTimeoutMs,
                  mutex: splatIngestMutex,
                });
                splatBuffer = ingested.buffer;
                formatHint = ingested.format;
                recommendedTransform = ingested.recommendedTransform;
                ingestReport = ingested.ingestReport;
              } catch (err) {
                if (err instanceof SplatIngestError) {
                  res.setHeader('Connection', 'close');
                  sendJson(res, err.statusCode, {
                    error: err.code,
                    message:
                      err.code === 'PAYLOAD_TOO_LARGE'
                        ? 'Splat upload exceeds maximum allowed ingest size limit.'
                        : err.code === 'INVALID_PLY_VARIABLE_STRIDE'
                          ? 'Variable-stride list properties are not supported inside PLY vertex elements.'
                          : err.code === 'INGEST_BUSY'
                            ? 'Another splat ingest is currently in progress; wait a moment and retry.'
                            : err.code === 'INGEST_TIMEOUT'
                              ? 'Splat upload stream timed out before completion.'
                              : 'Invalid 3D Gaussian Splat upload (expected valid .ply or .spz payload).',
                  });
                  return;
                }
                throw err;
              }
            }

            if (splatBuffer.byteLength < 16) {
              sendJson(res, 400, {
                error: 'INVALID_SPLAT',
                message: 'Splat binary payload too small',
              });
              return;
            }

            try {
              const saved = await store.saveRoomSplat({
                projectId: projectId!,
                roomId: roomId!,
                buffer: splatBuffer,
                formatHint,
                generatorId,
                sourceAnchorSha256,
                spawnPose,
                transform: recommendedTransform,
              });
              const finalReport: SplatIngestReport = ingestReport ?? {
                originalFormat: saved.splatRef.format,
                originalBytes: saved.splatRef.byteLength,
                storedFormat: saved.splatRef.format,
                storedBytes: saved.splatRef.byteLength,
                shDegreeIn: 0,
                shDegreeOut: 0,
                compressionRatio: 1,
                compacted: false,
                axisNormalized: 'unchanged',
              };
              sendJson(res, 200, {
                ...saved,
                ingestReport: finalReport,
                compiledRooms: compileProjectDiagnostics(saved.project, store),
              });
            } catch (err) {
              if (err instanceof PathContainmentError) {
                throw err;
              }
              if (err instanceof WfImportError) {
        const wfMessages: Record<WfImportErrorCode, string> = {
          WF_INVALID_JSON: 'Expected a valid World Forge JSON object.',
          WF_KIT_NOT_PROJECT:
            'Starter kit bundles (.wfkit.json) cannot be imported directly as world projects; export a .wfproject.json bundle from World Forge first.',
          WF_INVALID_BUNDLE:
            'Invalid World Forge ProjectBundle envelope (missing bundleVersion, name, or nested project).',
          WF_UNSUPPORTED_BUNDLE_VERSION:
            'Unsupported World Forge ProjectBundle version (expected bundleVersion 1).',
          WF_EMPTY_ZONES: 'Cannot import a World Forge project with zero zones.',
          WF_SOURCE_MISMATCH:
            'Incoming World Forge project ID does not match the target project provenance; import as a new project or confirm source override.',
          WF_REIMPORT_DELETION_CONFIRM_REQUIRED:
            'Re-import removes upstream zones that hold Studio anchors, splats, or edited occupants; explicit deletion confirmation is required.',
        };
        sendJson(res, err.statusCode, {
          error: err.code,
          message: wfMessages[err.code] ?? 'World Forge import failed.',
          ...(err.droppedRoomsWithAssets
            ? { droppedRoomsWithAssets: err.droppedRoomsWithAssets }
            : {}),
        });
        return;
      }
      if (err instanceof ColmapParseError) {
                const status = err.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
                if (status === 413) {
                  res.setHeader('Connection', 'close');
                }
                sendJson(res, status, {
                  error: err.code,
                  message: COLMAP_PARSE_PUBLIC_MESSAGES[err.code] ?? 'Invalid camera pose payload.',
                });
                return;
              }
              if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
                throw err;
              }
              sendJson(res, 400, {
                error: 'INVALID_SPLAT',
                message: 'Invalid 3D Gaussian Splat upload (expected valid .ply or .spz payload).',
              });
            }
            return;
          } finally {
            if (jsonMutexAcquired) {
              splatIngestMutex.release();
            }
          }
        }
      }

      // 8c. Camera Pose Import (COLMAP images.bin / images.txt / capture.json):
      //     POST /api/projects/:id/rooms/:roomId/import-poses
      const importPosesMatch = pathname.match(
        /^\/api\/projects\/([^/]+)\/rooms\/([^/]+)\/import-poses$/,
      );
      if (method === 'POST' && importPosesMatch) {
        const [, projectId, roomId] = importPosesMatch;
        const existingProject = store.getProject(projectId!);
        if (!existingProject) {
          sendJson(res, 404, {
            error: 'PROJECT_NOT_FOUND',
            message: 'Requested project was not found.',
          });
          return;
        }
        const targetRoom = existingProject.rooms.find((r) => r.id === roomId);
        if (!targetRoom) {
          sendJson(res, 404, {
            error: 'ROOM_NOT_FOUND',
            message: 'Requested room was not found.',
          });
          return;
        }
        const existingSplat = targetRoom.neural.bakedSplat;
        if (!existingSplat) {
          sendJson(res, 409, {
            error: 'SPLAT_REQUIRED',
            message: 'Upload a baked 3DGS splat for this room before importing camera poses.',
          });
          return;
        }

        const rawBuf = await readRawBody(req, poseImportMaxBytes);
        const contentType = String(req.headers['content-type'] ?? '');
        const filename = urlObj.searchParams.get('filename') ?? undefined;
        const applyCamera0Spawn = urlObj.searchParams.get('applyCamera0Spawn') !== '0';

        const parsed = parsePosePayload(rawBuf, { contentType, filename });
        const derived = deriveCaptureEnvelopeFromPoses(parsed.poses, {
          storedFormat: existingSplat.format,
          transform: existingSplat.transform,
          modeOverride: parsed.modeOverride,
          maxYawDeviationDegOverride: parsed.maxYawDeviationDegOverride,
        });

        const updatedProject: WalkWorldProject = {
          ...existingProject,
          rooms: existingProject.rooms.map((r) =>
            r.id === roomId
              ? {
                  ...r,
                  neural: {
                    ...r.neural,
                    bakedSplat: {
                      ...existingSplat,
                      captureEnvelope: derived.captureEnvelope,
                      ...(applyCamera0Spawn ? { spawnPose: derived.captureEnvelope.camera0Pose } : {}),
                    },
                  },
                }
              : r,
          ),
        };
        const savedProject = store.saveProject(updatedProject);
        sendJson(res, 200, {
          project: savedProject,
          captureEnvelope: derived.captureEnvelope,
          importedCameraCount: derived.importedCameraCount,
          camera0Name: derived.camera0Name,
          format: parsed.format,
          yawSpanDeg: derived.yawSpanDeg,
          compiledRooms: compileProjectDiagnostics(savedProject, store),
        });
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'UNKNOWN_ROUTE', message: `No route for ${method} ${pathname}` });
        return;
      }

      // 9. Static Vite production client serving (dist/client)
      if (staticDir && existsSync(staticDir)) {
        const staticDirReal = realpathSync(staticDir);
        const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        let targetFile: string | null;
        try {
          targetFile = resolveContainedPath(staticDirReal, relPath, { mustExist: true });
        } catch (err) {
          if (err instanceof PathContainmentError) {
            res.writeHead(403, {
              ...SECURITY_HEADERS,
              'Content-Type': 'text/plain; charset=utf-8',
            });
            res.end('Forbidden');
            return;
          }
          throw err;
        }
        if (!targetFile || statSync(targetFile).isDirectory()) {
          try {
            targetFile = resolveContainedPath(staticDirReal, 'index.html', { mustExist: true });
          } catch (err) {
            if (err instanceof PathContainmentError) {
              res.writeHead(403, {
                ...SECURITY_HEADERS,
                'Content-Type': 'text/plain; charset=utf-8',
              });
              res.end('Forbidden');
              return;
            }
            throw err;
          }
        }
        if (targetFile && existsSync(targetFile)) {
          const content = readFileSync(targetFile);
          const mime = STATIC_MIME_TYPES[extname(targetFile).toLowerCase()] ?? 'application/octet-stream';
          res.writeHead(200, {
            ...SECURITY_HEADERS,
            'Content-Type': mime,
            'Content-Length': content.byteLength,
          });
          res.end(content);
          return;
        }
      }

      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
      });
      res.end('Charter Worlds API server running. Run `npm run dev` or `npm run build` for the Studio UI.');
    } catch (err) {
      if (err instanceof PathContainmentError) {
        sendJson(res, 403, {
          error: 'PATH_CONTAINMENT_VIOLATION',
          message: 'Path escapes allowed workspace directory.',
        });
        return;
      }
      if (err instanceof TarBundleError) {
        const status =
          err.code === 'PROJECT_NOT_FOUND'
            ? 404
            : err.code === 'PAYLOAD_TOO_LARGE' || err.code === 'GZIP_BOMB'
              ? 413
              : err.code === 'NON_COMMERCIAL_ASSET' || err.code === 'PROJECT_ALREADY_EXISTS'
                ? 409
                : err.code === 'MISSING_ASSET' || err.code === 'UNSOLVABLE_WORLD'
                  ? 422
                  : 400;
        sendJson(res, status, {
          error: err.code,
          message: TAR_BUNDLE_PUBLIC_MESSAGES[err.code] ?? 'Bundle operation failed.',
          ...(err.offendingAssets ? { offendingAssets: err.offendingAssets } : {}),
          ...(err.auditFindings ? { auditFindings: err.auditFindings } : {}),
        });
        return;
      }
      if (err instanceof WfImportError) {
        const wfMessages: Record<WfImportErrorCode, string> = {
          WF_INVALID_JSON: 'Expected a valid World Forge JSON object.',
          WF_KIT_NOT_PROJECT:
            'Starter kit bundles (.wfkit.json) cannot be imported directly as world projects; export a .wfproject.json bundle from World Forge first.',
          WF_INVALID_BUNDLE:
            'Invalid World Forge ProjectBundle envelope (missing bundleVersion, name, or nested project).',
          WF_UNSUPPORTED_BUNDLE_VERSION:
            'Unsupported World Forge ProjectBundle version (expected bundleVersion 1).',
          WF_EMPTY_ZONES: 'Cannot import a World Forge project with zero zones.',
          WF_SOURCE_MISMATCH:
            'Incoming World Forge project ID does not match the target project provenance; import as a new project or confirm source override.',
          WF_REIMPORT_DELETION_CONFIRM_REQUIRED:
            'Re-import removes upstream zones that hold Studio anchors, splats, or edited occupants; explicit deletion confirmation is required.',
        };
        sendJson(res, err.statusCode, {
          error: err.code,
          message: wfMessages[err.code] ?? 'World Forge import failed.',
          ...(err.droppedRoomsWithAssets
            ? { droppedRoomsWithAssets: err.droppedRoomsWithAssets }
            : {}),
        });
        return;
      }
      if (err instanceof ColmapParseError) {
        const status = err.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
        if (status === 413) {
          res.setHeader('Connection', 'close');
        }
        sendJson(res, status, {
          error: err.code,
          message: COLMAP_PARSE_PUBLIC_MESSAGES[err.code] ?? 'Invalid camera pose payload.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, {
          error: 'PAYLOAD_TOO_LARGE',
          message: 'Request body exceeds upload size limit',
        });
        return;
      }
      if (err instanceof Error && err.message === 'REQUEST_TIMEOUT') {
        sendJson(res, 408, {
          error: 'REQUEST_TIMEOUT',
          message: 'Request body timed out due to inactivity.',
        });
        return;
      }
      if (
        err instanceof SyntaxError ||
        (err instanceof Error && err.name === 'ZodError')
      ) {
        sendJson(res, 400, {
          error: 'REQUEST_ERROR',
          message: 'Invalid request payload or parameters.',
        });
        return;
      }
      logServerEvent(options.logLevel, 'normal', 'studio-server', 'unhandled_request_error', {
        method: req.method ?? 'UNKNOWN',
        path: (req.url ?? '/').split('?', 1)[0] ?? '/',
        error: err instanceof Error ? err.message : String(err),
      });
      sendJson(res, 500, {
        error: 'INTERNAL_ERROR',
        message: 'Unexpected internal server error.',
      });
    }
  });

  const relay = attachStageRelay({
    server,
    store,
    csrfToken,
    allowedHosts,
    ledgerPath: options.ledgerPath,
    activeRescuePath:
      options.activeRescuePath ?? resolve(options.worldsDir, '../active-genie4-session.json'),
    defaultOpenSourceWorkerUrl: options.defaultOpenSourceWorkerUrl,
    maxCumulativeSpendUsd,
    dailyRpdLimit,
    logLevel: options.logLevel,
    genie4ClientFactory: options.genie4ClientFactory,
    genie4SdkLoader: options.genie4SdkLoader,
    genie4ImpulseIntervalMs: options.genie4ImpulseIntervalMs,
    genie4CompleteWaitMs: options.genie4CompleteWaitMs,
    genie4MaxCutoffFrames: options.genie4MaxCutoffFrames,
  });
  relayRef = relay;

  // Crash-recovery sweep on startup: cleanly completes any orphaned Genie 4 session on disk ($0 when none)
  const rescuedCount = await relay.rescueOrphanedGenie4Sessions().catch(() => 0);
  if (rescuedCount > 0) {
    logServerEvent(options.logLevel, 'normal', 'studio-server', 'startup_rescue_summary', {
      rescuedCount,
    });
  }

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(options.port ?? 4310, host, () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : options.port ?? 4310;

  return {
    server,
    store,
    csrfToken,
    port: actualPort,
    url: `http://${urlHost}:${actualPort}`,
    close: async () => {
      inProcessRpgManager.stop();
      await sidecarManager.close();
      await relay.close();
      await new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => (err ? rejectClose(err) : resolveClose()));
      });
    },
  };
}
