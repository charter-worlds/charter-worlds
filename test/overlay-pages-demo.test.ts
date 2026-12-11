// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/overlay-pages-demo.test.ts
// Unit tests for scripts/overlay-pages-demo.mjs (Showcase PR 2):
// - Pinned immutable 40-char HF commit SHA & hardcoded SHA-256 constants
// - Offline cache-hit fast path (zero network calls) + WalkGrid extraction + commercial-only export
// - Fail-closed SHA-256 mismatch (never mutates workspace or cache with tampered bytes)
// - Corrupted cache auto-heal on valid remote fetch + 3-retry exponential backoff + CLI arg validation

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { generateDemoCourtyardSpz, generateDemoNaveSpz } from '../src/server/demo-splats.js';
import { initCharterWorkspace } from '../src/server/project-init.js';
import { ProjectStore } from '../src/server/project-store.js';
import { collectExportProjectAssets } from '../src/server/tar-bundle.js';
import { WalkWorldProjectSchema } from '../src/shared/schema.js';
import { decodeSplatBytes } from '../src/shared/splat-codec.js';
import { extractWalkGrid } from '../src/shared/walk-grid.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const OVERLAY_SCRIPT_PATH = resolve(REPO_ROOT, 'scripts/overlay-pages-demo.mjs');

interface RoomSpec {
  readonly roomId: string;
  readonly fileName: string;
  readonly relativePath: string;
  readonly url: string;
  readonly byteLength: number;
  readonly sha256: string;
  readonly gaussianCount: number;
  readonly transform: Record<string, unknown>;
  readonly cropBox: Record<string, unknown>;
  readonly spawnPose: Record<string, unknown>;
  readonly entryPoses: Record<string, unknown>;
  readonly portalAnchors: Record<string, unknown>;
  readonly hotspotAnchors: Record<string, unknown>;
  readonly atmosphere: Record<string, unknown>;
  readonly captureEnvelope: Record<string, unknown>;
  readonly walkOverrides: readonly Record<string, unknown>[];
  readonly provenance: Record<string, unknown>;
}

interface OverlaySummary {
  readonly action: string;
  readonly hfRepo: string;
  readonly hfCommitSha: string;
  readonly workspaceDir: string;
  readonly cacheDir: string | null;
  readonly projectId: string;
  readonly rooms: ReadonlyArray<{
    readonly roomId: string;
    readonly fileName: string;
    readonly byteLength: number;
    readonly sha256: string;
    readonly gaussianCount: number;
    readonly reachableCellCount: number;
    readonly cacheHit: boolean;
  }>;
}

interface OverlayModule {
  readonly DEMO_PROJECT_ID: string;
  readonly DEMO_SHOWCASE_HF_REPO: string;
  readonly DEMO_SHOWCASE_HF_COMMIT_SHA: string;
  readonly DEMO_SHOWCASE_HF_BASE_URL: string;
  readonly DEMO_SHOWCASE_CACHE_KEY_PREFIX: string;
  readonly DEMO_SHOWCASE_ROOMS: readonly RoomSpec[];
  sha256Hex(bytes: Uint8Array): string;
  parseOverlayArgs(argv: string[]): { help: boolean; workspaceDir: string; cacheDir: string };
  fetchBytesWithRetry(
    url: string,
    opts?: {
      fetchImpl?: typeof fetch;
      sleepImpl?: (ms: number) => Promise<void>;
      maxRetries?: number;
      baseDelayMs?: number;
      timeoutMs?: number;
    },
  ): Promise<Buffer>;
  overlayPagesDemo(opts: {
    workspaceDir: string;
    cacheDir?: string;
    projectId?: string;
    roomSpecs?: readonly RoomSpec[];
    fetchImpl?: typeof fetch;
    sleepImpl?: (ms: number) => Promise<void>;
    maxRetries?: number;
    baseDelayMs?: number;
    deps?: {
      decodeSplatBytes: typeof decodeSplatBytes;
      extractWalkGrid: typeof extractWalkGrid;
      WalkWorldProjectSchema: typeof WalkWorldProjectSchema;
    };
  }): Promise<OverlaySummary>;
}

let cachedMod: OverlayModule | null = null;
async function loadOverlayModule(): Promise<OverlayModule> {
  if (!cachedMod) {
    cachedMod = (await import(pathToFileURL(OVERLAY_SCRIPT_PATH).href)) as OverlayModule;
  }
  return cachedMod;
}

function sha256(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}

function makeResponse(bytes: Uint8Array, status = 200, statusText = 'OK'): Response {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    arrayBuffer: async () => copy.buffer,
  } as unknown as Response;
}

describe('Showcase PR 2 — scripts/overlay-pages-demo.mjs', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const d of tempDirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('pins immutable 40-char HF commit SHA, exact SHA-256 digests, Apache-2.0 provenance, and zero curl', async () => {
    const mod = await loadOverlayModule();
    expect(mod.DEMO_SHOWCASE_HF_REPO).toBe('charter-worlds/demo-showcase');
    expect(mod.DEMO_SHOWCASE_HF_COMMIT_SHA).toMatch(/^[0-9a-f]{40}$/);
    expect(mod.DEMO_SHOWCASE_HF_COMMIT_SHA).toBe('f2b1fdbc1e20c139fda9cffbcafbc240dba92f5e');
    expect(mod.DEMO_SHOWCASE_ROOMS).toHaveLength(2);

    const courtyard = mod.DEMO_SHOWCASE_ROOMS.find((r) => r.roomId === 'cloister-courtyard');
    const nave = mod.DEMO_SHOWCASE_ROOMS.find((r) => r.roomId === 'chapel-nave');
    expect(courtyard).toBeDefined();
    expect(nave).toBeDefined();
    expect(courtyard!.byteLength).toBe(2_328_705);
    expect(courtyard!.sha256).toBe('b1978e500fe0a4c77d44580b8afee08f6341d6c7cd88879bf58c5d8bdfbd9779');
    expect(courtyard!.url).toBe(
      `https://huggingface.co/datasets/charter-worlds/demo-showcase/resolve/${mod.DEMO_SHOWCASE_HF_COMMIT_SHA}/cloister-courtyard.spz`,
    );
    expect(nave!.byteLength).toBe(2_514_757);
    expect(nave!.sha256).toBe('9a87b686a46a9ab6792d3dd1361d067ffb006797f9506c48178f5033da762899');
    expect(nave!.url).toBe(
      `https://huggingface.co/datasets/charter-worlds/demo-showcase/resolve/${mod.DEMO_SHOWCASE_HF_COMMIT_SHA}/chapel-nave.spz`,
    );

    const scriptSrc = readFileSync(OVERLAY_SCRIPT_PATH, 'utf8');
    expect(scriptSrc).toContain('SPDX-License-Identifier: MIT');
    expect(scriptSrc).toContain('Copyright (c) 2026 MCP Tool Shop');
    expect(scriptSrc).not.toContain('child_process');
    expect(scriptSrc).not.toMatch(/\bcurl\b/i);

    // Ensure pages.yml pins the exact same cache key prefix & script invocation
    const pagesYml = readFileSync(resolve(REPO_ROOT, '.github/workflows/pages.yml'), 'utf8');
    expect(pagesYml).toContain(mod.DEMO_SHOWCASE_CACHE_KEY_PREFIX);
    expect(pagesYml).toContain('scripts/overlay-pages-demo.mjs');
  });

  it('overlays cleanly offline from --cache-dir with zero network calls and passes commercial-only export', async () => {
    const mod = await loadOverlayModule();
    const root = mkdtempSync(join(tmpdir(), 'cw-overlay-offline-'));
    tempDirs.push(root);
    const wsDir = join(root, 'workspace');
    const cacheDir = join(root, 'cache');
    mkdirSync(cacheDir, { recursive: true });
    await initCharterWorkspace({ targetDir: wsDir, demo: true, force: true });

    // Generate deterministic valid SPZ v3 payloads with distinct seeds to prove real replacement
    const courtyardBytes = generateDemoCourtyardSpz(9001).spz;
    const naveBytes = generateDemoNaveSpz(9002).spz;
    writeFileSync(join(cacheDir, 'cloister-courtyard.spz'), courtyardBytes);
    writeFileSync(join(cacheDir, 'chapel-nave.spz'), naveBytes);

    const testSpecs: RoomSpec[] = mod.DEMO_SHOWCASE_ROOMS.map((spec) => {
      const buf = spec.roomId === 'cloister-courtyard' ? courtyardBytes : naveBytes;
      return {
        ...spec,
        byteLength: buf.byteLength,
        sha256: sha256(buf),
        transform: { preset: 'opengl-y-up', rotationDeg: [0, 0, 0], scale: 1, offset: [0, 0, 0] },
      };
    });

    let fetchCalls = 0;
    const offlineFetch = (async () => {
      fetchCalls++;
      throw new Error('Network fetch must not be invoked on valid cache hit');
    }) as unknown as typeof fetch;

    const result = await mod.overlayPagesDemo({
      workspaceDir: wsDir,
      cacheDir,
      roomSpecs: testSpecs,
      fetchImpl: offlineFetch,
      deps: { decodeSplatBytes, extractWalkGrid, WalkWorldProjectSchema },
    });

    expect(fetchCalls).toBe(0);
    expect(result.rooms).toHaveLength(2);
    expect(result.rooms.every((r) => r.cacheHit)).toBe(true);
    expect(result.rooms.every((r) => r.reachableCellCount > 0)).toBe(true);

    // Verify workspace splats & project.charter.json match exact overlaid SHA-256 & commercial provenance
    const store = new ProjectStore({ worldsDir: join(wsDir, 'worlds') });
    const proj = store.getProject('cloister-chapel-demo');
    expect(proj).not.toBeNull();
    const courtyard = proj!.rooms.find((r) => r.id === 'cloister-courtyard')!;
    const nave = proj!.rooms.find((r) => r.id === 'chapel-nave')!;
    const crypt = proj!.rooms.find((r) => r.id === 'crypt-threshold')!;

    expect(courtyard.neural.bakedSplat?.sha256).toBe(sha256(courtyardBytes));
    expect(courtyard.neural.bakedSplat?.provenance.license).toBe('Apache-2.0');
    expect(courtyard.neural.bakedSplat?.provenance.commercialUseAllowed).toBe(true);
    expect(courtyard.neural.bakedSplat?.walkOverrides?.length).toBe(7);
    expect(courtyard.neural.bakedSplat?.walkGrid?.reachableCellCount).toBeGreaterThan(0);

    expect(nave.neural.bakedSplat?.sha256).toBe(sha256(naveBytes));
    expect(nave.neural.bakedSplat?.provenance.license).toBe('Apache-2.0');
    expect(nave.neural.bakedSplat?.provenance.commercialUseAllowed).toBe(true);
    expect(nave.neural.bakedSplat?.walkOverrides?.length).toBe(8);
    expect(nave.neural.bakedSplat?.walkGrid?.reachableCellCount).toBeGreaterThan(0);

    // Untouched 3rd room remains intact
    expect(crypt.neural.canonicalAnchor?.relativePath).toBe('anchors/crypt-threshold.jpg');

    // Commercial-only export collection accepts all overlaid assets cleanly
    const collected = collectExportProjectAssets(store, 'cloister-chapel-demo', {
      commercialOnly: true,
    });
    expect(collected.manifest.omittedAssets).toHaveLength(0);
    expect(collected.entries.some((e) => e.path === 'splats/cloister-courtyard.spz')).toBe(true);
    expect(collected.entries.some((e) => e.path === 'splats/chapel-nave.spz')).toBe(true);
  });

  it('fails closed on SHA-256 mismatch without writing corrupted bytes to workspace or cache', async () => {
    const mod = await loadOverlayModule();
    const root = mkdtempSync(join(tmpdir(), 'cw-overlay-mismatch-'));
    tempDirs.push(root);
    const wsDir = join(root, 'workspace');
    const cacheDir = join(root, 'cache');
    await initCharterWorkspace({ targetDir: wsDir, demo: true, force: true });

    const projectJsonPath = join(wsDir, 'worlds/cloister-chapel-demo/project.charter.json');
    const courtyardPath = join(wsDir, 'worlds/cloister-chapel-demo/splats/cloister-courtyard.spz');
    const beforeProjectText = readFileSync(projectJsonPath, 'utf8');
    const beforeCourtyardSha = sha256(readFileSync(courtyardPath));

    const tamperedBytes = Buffer.from('corrupted-not-a-valid-spz-payload', 'utf8');
    const badFetch = (async () => makeResponse(tamperedBytes, 200)) as unknown as typeof fetch;

    await expect(
      mod.overlayPagesDemo({
        workspaceDir: wsDir,
        cacheDir,
        fetchImpl: badFetch,
        sleepImpl: async () => undefined,
        deps: { decodeSplatBytes, extractWalkGrid, WalkWorldProjectSchema },
      }),
    ).rejects.toThrow(/SHA-256 mismatch/i);

    // Workspace and cache must remain completely clean (fail-closed)
    expect(readFileSync(projectJsonPath, 'utf8')).toBe(beforeProjectText);
    expect(sha256(readFileSync(courtyardPath))).toBe(beforeCourtyardSha);
    expect(existsSync(join(cacheDir, 'cloister-courtyard.spz'))).toBe(false);
    expect(existsSync(join(cacheDir, 'chapel-nave.spz'))).toBe(false);
  });

  it('retries transient HTTP/network failures with exponential backoff and heals stale cache entries', async () => {
    const mod = await loadOverlayModule();
    const root = mkdtempSync(join(tmpdir(), 'cw-overlay-retry-'));
    tempDirs.push(root);
    const wsDir = join(root, 'workspace');
    const cacheDir = join(root, 'cache');
    mkdirSync(cacheDir, { recursive: true });
    await initCharterWorkspace({ targetDir: wsDir, demo: true, force: true });

    const courtyardBytes = generateDemoCourtyardSpz(777).spz;
    const naveBytes = generateDemoNaveSpz(778).spz;
    // Plant a tampered/stale cache entry for courtyard to verify auto-re-fetch + heal
    writeFileSync(join(cacheDir, 'cloister-courtyard.spz'), Buffer.from('stale-corrupt-cache'));
    writeFileSync(join(cacheDir, 'chapel-nave.spz'), naveBytes);

    const testSpecs: RoomSpec[] = mod.DEMO_SHOWCASE_ROOMS.map((spec) => {
      const buf = spec.roomId === 'cloister-courtyard' ? courtyardBytes : naveBytes;
      return {
        ...spec,
        byteLength: buf.byteLength,
        sha256: sha256(buf),
        transform: { preset: 'opengl-y-up', rotationDeg: [0, 0, 0], scale: 1, offset: [0, 0, 0] },
      };
    });

    const sleepDelays: number[] = [];
    let attempt = 0;
    const flakyFetch = (async () => {
      attempt++;
      if (attempt === 1) {
        return makeResponse(Buffer.alloc(0), 503, 'Service Unavailable');
      }
      if (attempt === 2) {
        throw new TypeError('transient socket reset');
      }
      return makeResponse(courtyardBytes, 200);
    }) as unknown as typeof fetch;

    const result = await mod.overlayPagesDemo({
      workspaceDir: wsDir,
      cacheDir,
      roomSpecs: testSpecs,
      fetchImpl: flakyFetch,
      sleepImpl: async (ms) => {
        sleepDelays.push(ms);
      },
      baseDelayMs: 500,
      deps: { decodeSplatBytes, extractWalkGrid, WalkWorldProjectSchema },
    });

    expect(attempt).toBe(3);
    expect(sleepDelays).toEqual([500, 1000]);
    expect(result.rooms[0]!.cacheHit).toBe(false);
    expect(result.rooms[1]!.cacheHit).toBe(true);
    // Cache entry was atomically healed with verified bytes
    expect(sha256(readFileSync(join(cacheDir, 'cloister-courtyard.spz')))).toBe(sha256(courtyardBytes));
  });

  it('validates CLI arguments cleanly and rejects unknown flags or missing --workspace', async () => {
    const mod = await loadOverlayModule();
    expect(mod.parseOverlayArgs(['--help']).help).toBe(true);
    expect(() => mod.parseOverlayArgs([])).toThrow(/--workspace/i);
    expect(() => mod.parseOverlayArgs(['--workspace', '/tmp/a', '--bogus'])).toThrow(/Unknown argument/i);
    const parsed = mod.parseOverlayArgs(['--workspace=/tmp/cw-demo', '--cache-dir=/tmp/cw-cache']);
    expect(parsed.help).toBe(false);
    expect(parsed.workspaceDir).toContain('cw-demo');
    expect(parsed.cacheDir).toContain('cw-cache');

    // Direct CLI `--help` exits 0
    const helpOut = execFileSync(process.execPath, [OVERLAY_SCRIPT_PATH, '--help'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(helpOut).toContain('charter-worlds/demo-showcase');
    expect(helpOut).toContain(mod.DEMO_SHOWCASE_HF_COMMIT_SHA);
  });
});
