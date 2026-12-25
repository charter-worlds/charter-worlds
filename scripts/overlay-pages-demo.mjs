// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// scripts/overlay-pages-demo.mjs
// Fetches immutable Showcase PR 2 baked .spz v3 rooms from Hugging Face
// (charter-worlds/demo-showcase pinned to a 40-char commit SHA), verifies
// hardcoded SHA-256 digests fail-closed before touching disk, and overlays
// the calibrated rooms + freshly extracted WalkGrids onto a freshly initialized
// `cloister-chapel-demo` workspace for GitHub Pages export.

import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DEMO_PROJECT_ID = 'cloister-chapel-demo';
export const DEMO_SHOWCASE_HF_REPO = 'charter-worlds/demo-showcase';
export const DEMO_SHOWCASE_HF_COMMIT_SHA = 'f2b1fdbc1e20c139fda9cffbcafbc240dba92f5e';
export const DEMO_SHOWCASE_HF_BASE_URL = `https://huggingface.co/datasets/${DEMO_SHOWCASE_HF_REPO}/resolve/${DEMO_SHOWCASE_HF_COMMIT_SHA}`;
export const DEMO_SHOWCASE_CACHE_KEY_PREFIX = 'demo-showcase-b1978e50-9a87b686';

const COMMON_PROVENANCE_ATTRIBUTION =
  'Original MIT/CC0 Blender 5.3.0 geometry baked with facebook/map-anything-apache (Apache-2.0), pycolmap (BSD-3-Clause), and Brush v0.3.0 (Apache-2.0)';

export const DEMO_SHOWCASE_ROOMS = Object.freeze([
  Object.freeze({
    roomId: 'cloister-courtyard',
    fileName: 'cloister-courtyard.spz',
    relativePath: 'splats/cloister-courtyard.spz',
    url: `${DEMO_SHOWCASE_HF_BASE_URL}/cloister-courtyard.spz`,
    byteLength: 2328705,
    sha256: 'b1978e500fe0a4c77d44580b8afee08f6341d6c7cd88879bf58c5d8bdfbd9779',
    gaussianCount: 140564,
    transform: {
      preset: 'opengl-y-up',
      rotationDeg: [-1.335, -35, -0.043],
      scale: 2.0804,
      offset: [0.0058, 1.649, 2.5399],
    },
    cropBox: {
      min: [-7.5, -0.8, -7.5],
      max: [7.5, 9, 7.5],
    },
    spawnPose: {
      position: [0, 1.65, 2.55],
      yawDeg: 0,
      moveRadiusMeters: 4.6,
    },
    entryPoses: {
      'chapel-nave': {
        position: [0, 1.65, -2.65],
        yawDeg: 180,
        moveRadiusMeters: 4.6,
      },
    },
    portalAnchors: {
      'courtyard--nave': {
        position: [0, 1.75, -4.95],
        label: 'Chapel Archway',
        triggerRadiusMeters: 1.05,
        walkThroughEnabled: true,
      },
    },
    hotspotAnchors: {
      'lantern-pedestal': {
        position: [3.25, 1.58, -1.6],
      },
    },
    livingHotspotPositions: {
      'lantern-pedestal': [1.45, 0, -2.1],
      'courtyard-brazier': [-1.35, 0, -1.55],
    },
    livingOccupantAnchors: {
      'sister-mara': {
        position: [-1.4, 0, 0.95],
        facingYawDeg: 35,
      },
      'brother-anselm': {
        position: [1.65, 0, 1.1],
        facingYawDeg: -35,
      },
    },
    atmosphere: {
      exposure: 1.08,
      tint: [1, 1, 1.02],
      fogColor: [0.03, 0.05, 0.11],
      fogDensity: 0.012,
    },
    captureEnvelope: {
      mode: '360-room',
      camera0Pose: {
        position: [0, -0.001, -0.003],
        yawDeg: 0,
        moveRadiusMeters: 1.2,
      },
      arcBoundsRub: {
        min: [-1.8868, -0.1741, -2.1931],
        max: [0.4816, 0.2838, 0.1981],
      },
      lockYawToEnvelope: false,
    },
    walkOverrides: [
      {
        id: 'courtyard-open-floor',
        kind: 'bridge',
        minX: -4.45,
        maxX: 4.45,
        minZ: -4.55,
        maxZ: 4.45,
        floorY: 0,
        label: 'Flagstone Courtyard Floor',
      },
      {
        id: 'blocker-well',
        kind: 'blocker',
        minX: -4.7,
        maxX: -2.85,
        minZ: -0.6,
        maxZ: 1.3,
        label: 'Mossy Stone Well',
      },
      {
        id: 'blocker-lantern',
        kind: 'blocker',
        minX: 2.68,
        maxX: 3.82,
        minZ: -2.18,
        maxZ: -1.02,
        label: 'Lantern Pedestal',
      },
      {
        id: 'blocker-fountain',
        kind: 'blocker',
        minX: 4.15,
        maxX: 5.1,
        minZ: -1.05,
        maxZ: 1.05,
        label: 'East Wall Fountain',
      },
      {
        id: 'blocker-bench',
        kind: 'blocker',
        minX: -1.35,
        maxX: 1.35,
        minZ: 3.72,
        maxZ: 4.75,
        label: 'Cloister Bench',
      },
      {
        id: 'blocker-urn-sw',
        kind: 'blocker',
        minX: -3.5,
        maxX: -2.4,
        minZ: 3.7,
        maxZ: 4.8,
        label: 'SW Terracotta Urn',
      },
      {
        id: 'blocker-urn-se',
        kind: 'blocker',
        minX: 2.4,
        maxX: 3.5,
        minZ: 3.7,
        maxZ: 4.8,
        label: 'SE Terracotta Urn',
      },
    ],
    provenance: {
      generatorId: 'map-anything-apache+brush-v0.3',
      bakedAt: '2026-12-11T10:43:20.297Z',
      license: 'Apache-2.0',
      commercialUseAllowed: true,
      attribution: COMMON_PROVENANCE_ATTRIBUTION,
    },
  }),
  Object.freeze({
    roomId: 'chapel-nave',
    fileName: 'chapel-nave.spz',
    relativePath: 'splats/chapel-nave.spz',
    url: `${DEMO_SHOWCASE_HF_BASE_URL}/chapel-nave.spz`,
    byteLength: 2514757,
    sha256: '9a87b686a46a9ab6792d3dd1361d067ffb006797f9506c48178f5033da762899',
    gaussianCount: 149996,
    transform: {
      preset: 'opengl-y-up',
      rotationDeg: [-1.348, -35, -0.04],
      scale: 1.5401,
      offset: [-0.009, 1.6488, 2.6492],
    },
    cropBox: {
      min: [-7.5, -1.2, -7],
      max: [6, 7.2, 7],
    },
    spawnPose: {
      position: [0, 1.65, 2.85],
      yawDeg: 0,
      moveRadiusMeters: 4.4,
    },
    entryPoses: {
      'crypt-threshold': {
        position: [-2.15, 1.65, -2.85],
        yawDeg: -135,
        moveRadiusMeters: 4.4,
      },
    },
    portalAnchors: {
      'courtyard--nave': {
        position: [0, 1.65, 5.15],
        label: 'Return to Cloister Courtyard',
        triggerRadiusMeters: 1.05,
        walkThroughEnabled: true,
      },
      'nave--crypt': {
        position: [-4.25, 1.55, -3.2],
        label: 'Descend to Crypt Threshold',
        triggerRadiusMeters: 1.15,
        walkThroughEnabled: true,
      },
    },
    hotspotAnchors: {
      'altar-ledger': {
        position: [0, 1.38, -3.72],
      },
    },
    livingHotspotPositions: {
      'altar-ledger': [0.95, 0, -1.95],
    },
    livingOccupantAnchors: {
      'hollow-acolyte': {
        position: [-1.55, 0, -1.1],
        facingYawDeg: 35,
      },
      'oathbound-sentinel': {
        position: [-3.1, 0, -2.9],
        facingYawDeg: 55,
      },
    },
    atmosphere: {
      exposure: 1.12,
      tint: [1.02, 1, 0.98],
      fogColor: [0.04, 0.03, 0.05],
      fogDensity: 0.01,
    },
    captureEnvelope: {
      mode: '360-room',
      camera0Pose: {
        position: [0, 0, -0.002],
        yawDeg: 0,
        moveRadiusMeters: 1.6,
      },
      arcBoundsRub: {
        min: [-2.4491, -0.2272, -3.0157],
        max: [0.4854, 0.2898, 0.1916],
      },
      lockYawToEnvelope: false,
    },
    walkOverrides: [
      {
        id: 'nave-open-floor',
        kind: 'bridge',
        minX: -4.05,
        maxX: 4.05,
        minZ: -3.35,
        maxZ: 4.75,
        floorY: 0,
        label: 'Chapel Nave Flagstones',
      },
      {
        id: 'nave-dais-step',
        kind: 'bridge',
        minX: -2.55,
        maxX: 2.55,
        minZ: -3.85,
        maxZ: -3.25,
        floorY: 0.14,
        label: 'Sanctuary Dais Step',
      },
      {
        id: 'nave-crypt-pad',
        kind: 'bridge',
        minX: -4.35,
        maxX: -3.55,
        minZ: -3.95,
        maxZ: -2.45,
        floorY: 0,
        label: 'Crypt Portal Threshold',
      },
      {
        id: 'blocker-altar',
        kind: 'blocker',
        minX: -2.2,
        maxX: 2.2,
        minZ: -5.3,
        maxZ: -3.6,
        label: 'Sanctuary Altar & Lectern',
      },
      {
        id: 'blocker-east-pews',
        kind: 'blocker',
        minX: 2.68,
        maxX: 4.45,
        minZ: -1.85,
        maxZ: 3.25,
        label: 'East Oak Pews',
      },
      {
        id: 'blocker-west-pews',
        kind: 'blocker',
        minX: -4.45,
        maxX: -2.68,
        minZ: -0.45,
        maxZ: 3.25,
        label: 'West Oak Pews',
      },
      {
        id: 'blocker-stoup-sw',
        kind: 'blocker',
        minX: -2.25,
        maxX: -1.45,
        minZ: 4.5,
        maxZ: 5.25,
        label: 'SW Holy-Water Stoup',
      },
      {
        id: 'blocker-stoup-se',
        kind: 'blocker',
        minX: 1.45,
        maxX: 2.25,
        minZ: 4.5,
        maxZ: 5.25,
        label: 'SE Holy-Water Stoup',
      },
    ],
    provenance: {
      generatorId: 'map-anything-apache+brush-v0.3',
      bakedAt: '2026-12-11T10:48:59.606Z',
      license: 'Apache-2.0',
      commercialUseAllowed: true,
      attribution: COMMON_PROVENANCE_ATTRIBUTION,
    },
  }),
]);

export function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function defaultSleep(ms) {
  return new Promise((resolveTimer) => {
    setTimeout(resolveTimer, ms);
  });
}

function writeFileAtomic(targetPath, data) {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`;
  try {
    writeFileSync(tmpPath, data);
    renameSync(tmpPath, targetPath);
  } catch (err) {
    rmSync(tmpPath, { force: true });
    throw err;
  }
}

const DEFAULT_MAX_FETCH_BYTES = 64 * 1024 * 1024;
const CLI_USAGE =
  'Usage: node scripts/overlay-pages-demo.mjs --workspace <dir> [--cache-dir <dir>]';

class NonRetryableFetchError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NonRetryableFetchError';
  }
}

function isRetryableHttpStatus(status) {
  return status === 408 || status === 429 || (status >= 500 && status < 600);
}

function validateFlagValue(flagName, value) {
  if (value === undefined || value.length === 0 || value.startsWith('--')) {
    throw new Error(
      `Invalid or missing value for ${flagName}: expected a non-empty path that does not start with "--". ${CLI_USAGE}`,
    );
  }
  return value;
}

export async function fetchBytesWithRetry(
  url,
  {
    fetchImpl = fetch,
    sleepImpl = defaultSleep,
    maxRetries = 3,
    baseDelayMs = 1000,
    timeoutMs = 60_000,
    maxBytes = DEFAULT_MAX_FETCH_BYTES,
  } = {},
) {
  let lastError = null;
  const totalAttempts = maxRetries + 1;

  for (let attempt = 1; attempt <= totalAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'user-agent': 'charter-worlds-pages-demo-overlay/1.0',
        },
      });
      if (!response.ok) {
        const statusMsg = `HTTP ${response.status} ${response.statusText || ''}`.trim();
        if (!isRetryableHttpStatus(response.status)) {
          await response.body?.cancel?.().catch(() => undefined);
          throw new NonRetryableFetchError(`non-retryable ${statusMsg}`);
        }
        throw new Error(statusMsg);
      }
      if (response.url) {
        let finalUrl;
        try {
          finalUrl = new URL(response.url);
        } catch {
          await response.body?.cancel?.().catch(() => undefined);
          throw new NonRetryableFetchError(`invalid final redirect URL "${response.url}"`);
        }
        if (finalUrl.protocol !== 'https:') {
          await response.body?.cancel?.().catch(() => undefined);
          throw new NonRetryableFetchError(
            `refusing non-HTTPS final URL "${response.url}" (expected https:)`,
          );
        }
      }

      const contentLengthRaw =
        response.headers && typeof response.headers.get === 'function'
          ? response.headers.get('content-length')
          : null;
      if (contentLengthRaw !== null && contentLengthRaw !== '') {
        const declaredBytes = Number(contentLengthRaw);
        if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
          await response.body?.cancel?.().catch(() => undefined);
          throw new NonRetryableFetchError(
            `response Content-Length ${declaredBytes} exceeds limit ${maxBytes} bytes`,
          );
        }
      }

      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const chunks = [];
        let totalBytes = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value || value.byteLength === 0) continue;
            totalBytes += value.byteLength;
            if (totalBytes > maxBytes) {
              await reader.cancel().catch(() => undefined);
              throw new NonRetryableFetchError(`response body exceeds limit ${maxBytes} bytes`);
            }
            chunks.push(Buffer.from(value));
          }
        } finally {
          reader.releaseLock?.();
        }
        return Buffer.concat(chunks, totalBytes);
      }

      const arr = await response.arrayBuffer();
      if (arr.byteLength > maxBytes) {
        throw new NonRetryableFetchError(
          `response body length ${arr.byteLength} exceeds limit ${maxBytes} bytes`,
        );
      }
      return Buffer.from(arr);
    } catch (err) {
      if (err instanceof NonRetryableFetchError) {
        throw new Error(`Failed to fetch ${url}: ${err.message}`, { cause: err });
      }
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < totalAttempts) {
        const delayMs = baseDelayMs * 2 ** (attempt - 1);
        await sleepImpl(delayMs);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(
    `Failed to fetch ${url} after ${totalAttempts} attempt(s): ${lastError?.message ?? 'unknown error'}`,
  );
}

export function parseOverlayArgs(argv) {
  let workspaceDir = '';
  let cacheDir = '';
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--workspace') {
      workspaceDir = validateFlagValue('--workspace', argv[++i]);
    } else if (arg.startsWith('--workspace=')) {
      workspaceDir = validateFlagValue('--workspace', arg.slice('--workspace='.length));
    } else if (arg === '--cache-dir') {
      cacheDir = validateFlagValue('--cache-dir', argv[++i]);
    } else if (arg.startsWith('--cache-dir=')) {
      cacheDir = validateFlagValue('--cache-dir', arg.slice('--cache-dir='.length));
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (help) {
    return { help: true, workspaceDir: '', cacheDir: '' };
  }
  if (!workspaceDir) {
    throw new Error(`Missing required --workspace <dir> argument. ${CLI_USAGE}`);
  }
  return {
    help: false,
    workspaceDir: resolve(workspaceDir),
    cacheDir: cacheDir ? resolve(cacheDir) : '',
  };
}

async function loadSharedModules() {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const distSharedDir = resolve(scriptDir, '../dist/shared');
  const splatCodecPath = join(distSharedDir, 'splat-codec.js');
  const walkGridPath = join(distSharedDir, 'walk-grid.js');
  const schemaPath = join(distSharedDir, 'schema.js');
  const townAuditPath = join(distSharedDir, 'town-audit.js');

  if (
    !existsSync(splatCodecPath) ||
    !existsSync(walkGridPath) ||
    !existsSync(schemaPath) ||
    !existsSync(townAuditPath)
  ) {
    throw new Error(
      `Compiled dist/shared modules not found at "${distSharedDir}". Run "npm run build" first.`,
    );
  }

  const [splatCodec, walkGrid, schema, townAudit] = await Promise.all([
    import(pathToFileURL(splatCodecPath).href),
    import(pathToFileURL(walkGridPath).href),
    import(pathToFileURL(schemaPath).href),
    import(pathToFileURL(townAuditPath).href),
  ]);

  return {
    decodeSplatBytes: splatCodec.decodeSplatBytes,
    extractWalkGrid: walkGrid.extractWalkGrid,
    WalkWorldProjectSchema: schema.WalkWorldProjectSchema,
    auditTownReachability: townAudit.auditTownReachability,
  };
}

function mergeLivingHotspotAnchors(existingHotspots, spec) {
  if (!existingHotspots || Object.keys(existingHotspots).length === 0) {
    return spec.hotspotAnchors;
  }
  const merged = {};
  const calibrated = spec.livingHotspotPositions ?? {};
  for (const [iaId, anchor] of Object.entries(existingHotspots)) {
    const pos = calibrated[iaId] ?? spec.hotspotAnchors?.[iaId]?.position ?? anchor.position;
    merged[iaId] = {
      ...anchor,
      position: [...pos],
    };
  }
  return merged;
}

function mergeLivingOccupantAnchors(existingOccupants, spec) {
  if (!existingOccupants || Object.keys(existingOccupants).length === 0) {
    return undefined;
  }
  const merged = {};
  const calibrated = spec.livingOccupantAnchors ?? {};
  for (const [occId, anchor] of Object.entries(existingOccupants)) {
    const patch = calibrated[occId];
    merged[occId] = patch
      ? {
          ...anchor,
          position: [...patch.position],
          ...(patch.facingYawDeg !== undefined ? { facingYawDeg: patch.facingYawDeg } : {}),
        }
      : { ...anchor };
  }
  return merged;
}

function readVerifiedCacheFile(cacheFilePath, expectedSha256, expectedByteLength) {
  if (!existsSync(cacheFilePath)) {
    return null;
  }
  const st = lstatSync(cacheFilePath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`Cache entry "${cacheFilePath}" must be a regular file (not a symlink).`);
  }
  if (expectedByteLength !== undefined && st.size !== expectedByteLength) {
    return null;
  }
  const bytes = readFileSync(cacheFilePath);
  if (expectedByteLength !== undefined && bytes.byteLength !== expectedByteLength) {
    return null;
  }
  const actualSha = sha256Hex(bytes);
  if (actualSha !== expectedSha256) {
    return null;
  }
  return bytes;
}

export async function overlayPagesDemo({
  workspaceDir,
  cacheDir = '',
  projectId = DEMO_PROJECT_ID,
  roomSpecs = DEMO_SHOWCASE_ROOMS,
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  maxRetries = 3,
  baseDelayMs = 1000,
  timeoutMs = 60_000,
  deps = null,
} = {}) {
  if (!workspaceDir) {
    throw new Error('workspaceDir is required.');
  }
  const resolvedWorkspace = resolve(workspaceDir);
  const projectDir = join(resolvedWorkspace, 'worlds', projectId);
  const projectJsonPath = join(projectDir, 'project.charter.json');
  if (!existsSync(projectJsonPath)) {
    throw new Error(
      `Demo workspace project not found at "${projectJsonPath}". Run "charter-worlds init <dir> --demo --force" first.`,
    );
  }

  const shared = deps ?? (await loadSharedModules());
  const { decodeSplatBytes, extractWalkGrid, WalkWorldProjectSchema } = shared;
  const auditTownReachability = shared.auditTownReachability ?? null;

  const existingRaw = JSON.parse(readFileSync(projectJsonPath, 'utf8'));
  const existingProject = WalkWorldProjectSchema.parse(existingRaw);
  const isLivingRpg = Boolean(existingProject.rpg && existingProject.rpg.enabled !== false);

  const resolvedCacheDir = cacheDir ? resolve(cacheDir) : '';
  if (resolvedCacheDir) {
    mkdirSync(resolvedCacheDir, { recursive: true });
  }

  // Phase 1: Fetch/load, fail-closed SHA-256 verify, decode, and build WalkGrids in memory BEFORE touching workspace
  const preparedByRoomId = new Map();
  const roomSummaries = [];

  for (const spec of roomSpecs) {
    const cacheFilePath = resolvedCacheDir ? join(resolvedCacheDir, spec.fileName) : '';
    let bytes = null;
    let cacheHit = false;

    if (cacheFilePath) {
      bytes = readVerifiedCacheFile(cacheFilePath, spec.sha256, spec.byteLength);
      if (bytes) {
        cacheHit = true;
      } else if (existsSync(cacheFilePath)) {
        console.error(
          `[overlay-pages-demo] Cache SHA-256 mismatch for ${spec.fileName}; re-fetching from Hugging Face.`,
        );
      }
    }

    if (!bytes) {
      const fetched = await fetchBytesWithRetry(spec.url, {
        fetchImpl,
        sleepImpl,
        maxRetries,
        baseDelayMs,
        timeoutMs,
        ...(spec.byteLength !== undefined ? { maxBytes: spec.byteLength } : {}),
      });
      const actualSha = sha256Hex(fetched);
      if (actualSha !== spec.sha256) {
        throw new Error(
          `SHA-256 mismatch for ${spec.fileName}: expected ${spec.sha256}, got ${actualSha}`,
        );
      }
      if (spec.byteLength !== undefined && fetched.byteLength !== spec.byteLength) {
        throw new Error(
          `Byte length mismatch for ${spec.fileName}: expected ${spec.byteLength}, got ${fetched.byteLength}`,
        );
      }
      bytes = fetched;
      if (cacheFilePath) {
        writeFileAtomic(cacheFilePath, bytes);
      }
    }

    const decoded = await decodeSplatBytes(new Uint8Array(bytes), 'spz');
    if (decoded.count <= 0) {
      throw new Error(`Decoded 0 Gaussians from ${spec.fileName}`);
    }

    const extracted = extractWalkGrid(decoded, {
      transform: spec.transform,
      cropBox: spec.cropBox,
      spawnPose: spec.spawnPose,
      entryPoses: spec.entryPoses,
      portalAnchors: spec.portalAnchors,
      walkOverrides: spec.walkOverrides,
      captureEnvelope: spec.captureEnvelope,
    });
    if (extracted.walkGrid.reachableCellCount <= 0) {
      throw new Error(`Extracted empty WalkGrid for ${spec.roomId}`);
    }

    preparedByRoomId.set(spec.roomId, {
      spec,
      bytes,
      gaussianCount: decoded.count,
      walkGrid: extracted.walkGrid,
      cacheHit,
    });
    roomSummaries.push({
      roomId: spec.roomId,
      fileName: spec.fileName,
      byteLength: bytes.byteLength,
      sha256: spec.sha256,
      gaussianCount: decoded.count,
      reachableCellCount: extracted.walkGrid.reachableCellCount,
      cacheHit,
    });
  }

  // Phase 2: Construct and schema-validate updated project before mutating workspace files
  const updatedRooms = existingProject.rooms.map((room) => {
    const prepared = preparedByRoomId.get(room.id);
    if (!prepared) {
      return room;
    }
    const { spec, bytes, gaussianCount, walkGrid } = prepared;
    const prevSplat = room.neural.bakedSplat;
    const mergedHotspots = isLivingRpg
      ? mergeLivingHotspotAnchors(prevSplat?.hotspotAnchors, spec)
      : spec.hotspotAnchors;
    const mergedOccupants = isLivingRpg
      ? mergeLivingOccupantAnchors(prevSplat?.occupantAnchors, spec)
      : undefined;
    return {
      ...room,
      neural: {
        ...room.neural,
        bakedSplat: {
          relativePath: spec.relativePath,
          format: 'spz',
          byteLength: bytes.byteLength,
          sha256: spec.sha256,
          gaussianCount,
          spawnPose: spec.spawnPose,
          entryPoses: spec.entryPoses,
          transform: spec.transform,
          portalAnchors: spec.portalAnchors,
          ...(mergedOccupants ? { occupantAnchors: mergedOccupants } : {}),
          hotspotAnchors: mergedHotspots,
          walkGrid,
          cropBox: spec.cropBox,
          atmosphere: spec.atmosphere,
          captureEnvelope: spec.captureEnvelope,
          walkOverrides: spec.walkOverrides,
          provenance: spec.provenance,
        },
      },
    };
  });

  for (const spec of roomSpecs) {
    if (!updatedRooms.some((r) => r.id === spec.roomId)) {
      throw new Error(`Expected room "${spec.roomId}" not found in "${projectJsonPath}".`);
    }
  }

  const validatedProject = WalkWorldProjectSchema.parse({
    ...existingProject,
    rooms: updatedRooms,
  });

  const effectiveAuditor =
    auditTownReachability ??
    (!deps && isLivingRpg ? (await loadSharedModules()).auditTownReachability : null);
  let auditSummary = null;
  if (effectiveAuditor) {
    const audit = effectiveAuditor(validatedProject);
    const errors = audit.findings.filter((f) => f.severity === 'error');
    if (!audit.solvable || errors.length > 0) {
      throw new Error(
        `Overlaid project failed town reachability audit (${errors.map((e) => `${e.code}: ${e.message}`).join('; ')})`,
      );
    }
    auditSummary = {
      solvable: audit.solvable,
      errorCount: errors.length,
      warningCount: audit.findings.filter((f) => f.severity === 'warning').length,
      completableQuests: audit.completableQuests,
    };
  }

  // Phase 3: Commit verified .spz files and validated project.charter.json atomically
  for (const prepared of preparedByRoomId.values()) {
    const targetSpzPath = join(projectDir, prepared.spec.relativePath);
    if (existsSync(targetSpzPath) && lstatSync(targetSpzPath).isSymbolicLink()) {
      throw new Error(`Target splat path "${targetSpzPath}" must not be a symlink.`);
    }
    writeFileAtomic(targetSpzPath, prepared.bytes);
  }
  writeFileAtomic(projectJsonPath, `${JSON.stringify(validatedProject, null, 2)}\n`);

  return {
    action: 'overlay-pages-demo',
    hfRepo: DEMO_SHOWCASE_HF_REPO,
    hfCommitSha: DEMO_SHOWCASE_HF_COMMIT_SHA,
    workspaceDir: resolvedWorkspace,
    cacheDir: resolvedCacheDir || null,
    projectId: validatedProject.id,
    living: isLivingRpg,
    ...(auditSummary ? { audit: auditSummary } : {}),
    rooms: roomSummaries,
  };
}

function isDirectCliRun() {
  if (!process.argv[1]) return false;
  return resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);
}

if (isDirectCliRun()) {
  try {
    const parsed = parseOverlayArgs(process.argv.slice(2));
    if (parsed.help) {
      console.log(
        [
          CLI_USAGE,
          '',
          `Overlays pinned Showcase PR 2 baked rooms from huggingface.co/datasets/${DEMO_SHOWCASE_HF_REPO}`,
          `at commit ${DEMO_SHOWCASE_HF_COMMIT_SHA} onto a demo workspace with fail-closed SHA-256 verification.`,
        ].join('\n'),
      );
      process.exit(0);
    }
    const result = await overlayPagesDemo({
      workspaceDir: parsed.workspaceDir,
      cacheDir: parsed.cacheDir,
    });
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    console.error(`[overlay-pages-demo] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
