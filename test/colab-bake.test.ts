// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop

import type { ColabExecResult, ColabExecutor } from '@mcptoolshop/colab-compute';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MAPANYTHING_APACHE_DRIVER_PY } from '../src/server/bake-runner.js';
import {
  ColabBakeError,
  bakeRoomColab,
  bakeTownColab,
  normalizeColabBakeConfig,
  runColabBakeDoctor,
} from '../src/server/colab-bake.js';
import { parseBakeArgs, parseDoctorArgs } from '../src/server/cli.js';
import { initCharterWorkspace } from '../src/server/project-init.js';
import { ProjectStore } from '../src/server/project-store.js';

const SAMPLE_PLY_PATH = resolve(process.cwd(), 'fixtures/chapel-nave-sample.ply');

const tempDirs: string[] = [];
function createTempDir(prefix = 'cw-colab-test-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createFakeFramesDir(parent: string, name = 'frames', count = 4): string {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  // Minimal valid 1x1 PNG header bytes so validateBakeInput accepts image files
  const pngBytes = Buffer.from(
    '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de',
    'hex',
  );
  for (let i = 0; i < count; i++) {
    writeFileSync(join(dir, `frame_${String(i).padStart(4, '0')}.png`), pngBytes);
  }
  return dir;
}

function writeHealthySparseTxt(dir: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'cameras.txt'),
    '# Camera list\n1 SIMPLE_PINHOLE 640 480 500 320 240\n',
    'utf8',
  );
  // 4 distinct well-separated camera views looking forward along +Z (non-collapsed)
  writeFileSync(
    join(dir, 'images.txt'),
    [
      '# Image list',
      '1 1 0 0 0 0.0 0.0 0.0 1 frame_0000.png',
      '',
      '2 0.996 0 0.087 0 -0.6 0.0 0.2 1 frame_0001.png',
      '',
      '3 0.996 0 -0.087 0 0.6 0.0 0.2 1 frame_0002.png',
      '',
      '4 1 0 0 0 0.0 0.1 1.2 1 frame_0003.png',
      '',
    ].join('\n'),
    'utf8',
  );
  writeFileSync(
    join(dir, 'points3D.txt'),
    '# 3D points\n1 0 0 4 128 128 128 0.5 1 0 2 0\n2 1 0 4 128 128 128 0.5 1 0 3 0\n',
    'utf8',
  );
}

function extractSentinelAndRespond(stdin: string | undefined, responseObj: unknown): string {
  const startMatch = stdin?.match(/__CC_START_[0-9a-f]+__/);
  const endMatch = stdin?.match(/__CC_END_[0-9a-f]+__/);
  if (!startMatch || !endMatch) {
    throw new Error('Expected sentinel markers in Colab exec stdin');
  }
  return `${startMatch[0]}${JSON.stringify(responseObj)}${endMatch[0]}\n`;
}

function makeFakeColabExecutor(opts: {
  balanceCu?: number;
  failCards?: string[];
  failSecondWorkerWith412?: boolean;
  failUsageWith?: string;
} = {}) {
  const calls: string[][] = [];
  const activeSessions = new Map<string, string>();
  const execSessions: string[] = [];
  let provisionedCount = 0;

  const executor: ColabExecutor = async (args, execOpts): Promise<ColabExecResult> => {
    calls.push([...args]);
    if (args[0] === 'sessions') {
      const table = [...activeSessions.entries()]
        .map(([name, card]) => `${name}  ${card}  Standard  IDLE`)
        .join('\n');
      return { code: 0, stdout: table ? `${table}\n` : '', stderr: '' };
    }
    if (args[0] === 'usage') {
      if (opts.failUsageWith) {
        return { code: 1, stdout: '', stderr: opts.failUsageWith };
      }
      const bal = opts.balanceCu ?? 200.0;
      return {
        code: 0,
        stdout: `Current balance: ${bal.toFixed(2)} compute units\nUsage rate: 0.00/hr\nActive assignments: ${activeSessions.size}\n`,
        stderr: '',
      };
    }
    if (args[0] === 'new') {
      const sIdx = args.indexOf('-s');
      const name = sIdx >= 0 ? args[sIdx + 1]! : 'cw-bake';
      const gIdx = args.indexOf('--gpu');
      const card = gIdx >= 0 ? args[gIdx + 1]! : 'T4';
      if (opts.failCards?.includes(card)) {
        return { code: 1, stdout: '', stderr: `HTTP 503 Service Unavailable: ${card} out of capacity` };
      }
      if (opts.failSecondWorkerWith412 && provisionedCount >= 1) {
        return { code: 1, stdout: '', stderr: 'HTTP 412 Precondition Failed: too many assignments' };
      }
      provisionedCount += 1;
      activeSessions.set(name, card);
      return { code: 0, stdout: `Allocated ${card}`, stderr: '' };
    }
    if (args[0] === 'stop') {
      const sIdx = args.indexOf('-s');
      const target = sIdx >= 0 ? args[sIdx + 1]! : args[1]!;
      activeSessions.delete(target);
      return { code: 0, stdout: `Stopped ${target}`, stderr: '' };
    }
    if (args[0] === 'upload') {
      return { code: 0, stdout: 'uploaded', stderr: '' };
    }
    if (args[0] === 'exec') {
      const sIdx = args.indexOf('-s');
      const session = sIdx >= 0 ? args[sIdx + 1]! : 'unknown';
      execSessions.push(session);
      return {
        code: 0,
        stdout: extractSentinelAndRespond(execOpts?.stdin, {
          ok: true,
          remoteOutTar: '/tmp/out.tar',
          plyBytes: 1024,
        }),
        stderr: '',
      };
    }
    if (args[0] === 'download') {
      // colab download -s <session> <remote> <local>
      const remotePath = args[args.length - 2]!;
      const localPath = args[args.length - 1]!;
      if (remotePath.endsWith('room.ply')) {
        copyFileSync(SAMPLE_PLY_PATH, localPath);
        return { code: 0, stdout: 'downloaded room.ply', stderr: '' };
      }
      if (remotePath.endsWith('cameras.txt')) {
        const dir = join(localPath, '..');
        writeHealthySparseTxt(dir);
        return { code: 0, stdout: 'downloaded sparse', stderr: '' };
      }
      if (existsSync(localPath)) {
        return { code: 0, stdout: 'ok', stderr: '' };
      }
      return { code: 0, stdout: 'ok', stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  };

  return { executor, calls, activeSessions, execSessions };
}

describe('Charter Worlds Google Colab Compute Bake (T4 fp16 + 2x T4 sharding)', () => {
  it('auto-selects fp16 on sm_75 T4 in MAPANYTHING_APACHE_DRIVER_PY and keeps studio-server isolated', () => {
    expect(MAPANYTHING_APACHE_DRIVER_PY).toContain('torch.cuda.is_bf16_supported()');
    expect(MAPANYTHING_APACHE_DRIVER_PY).toContain('"fp16"');

    // HARD ISOLATION invariant: studio-server.ts and src/player/ MUST NEVER import colab-bake.ts
    const studioSrc = readFileSync(resolve(process.cwd(), 'src/server/studio-server.ts'), 'utf8');
    expect(studioSrc).not.toContain('colab-bake');
    expect(studioSrc).not.toContain('@mcptoolshop/colab-compute');
  });

  it('normalizes Colab bake configs, clamps worker pool ceilings, and rejects invalid inputs', () => {
    const def = normalizeColabBakeConfig();
    expect(def.cardChain).toEqual(['T4']);
    expect(def.shape).toBe('standard');
    expect(def.workers).toBe(1);
    expect(def.capCu).toBe(5.0);

    const auto2 = normalizeColabBakeConfig({
      gpu: 'auto',
      shape: 'high-mem',
      workers: 5, // clamped to T4 poolCeiling (2)
      capCu: 8.5,
      maxRateCuPerHr: 2.0,
      wallMs: 1_800_000,
    });
    expect(auto2.cardChain).toEqual(['T4', 'L4']);
    expect(auto2.workers).toBe(2);
    expect(auto2.maxRateCuPerHr).toBe(2.0);

    expect(() => normalizeColabBakeConfig({ gpu: 'RTX9999' })).toThrow(ColabBakeError);
    expect(() => normalizeColabBakeConfig({ shape: 'mega' })).toThrow(ColabBakeError);
    expect(() => normalizeColabBakeConfig({ session: '-bad' })).toThrow(ColabBakeError);
    expect(() => normalizeColabBakeConfig({ workers: 0 })).toThrow(ColabBakeError);
    expect(() => normalizeColabBakeConfig({ capCu: 0 })).toThrow(ColabBakeError);
    expect(() => normalizeColabBakeConfig({ maxRateCuPerHr: -1 })).toThrow(ColabBakeError);
    expect(() => normalizeColabBakeConfig({ wallMs: 500 })).toThrow(ColabBakeError);
    expect(() => normalizeColabBakeConfig({ minBalanceCu: -1 })).toThrow(ColabBakeError);
  });

  it('parses CLI doctor --bake --colab and bake --colab / --batch flags cleanly', () => {
    const doc = parseDoctorArgs(['doctor', '--bake', '--colab', '--colab-gpu=L4,T4', '--json']);
    expect(doc).toEqual({
      kind: 'doctor-bake',
      colab: true,
      colabGpu: 'L4,T4',
      json: true,
    });

    const single = parseBakeArgs([
      'bake',
      './frames',
      '--room',
      'courtyard',
      '--colab',
      '--colab-gpu',
      'auto',
      '--colab-cap',
      '6.0',
      '--colab-max-rate',
      '2.0',
      '--colab-wall-s',
      '1800',
      '--dry-run',
      '--json',
    ]);
    expect(single?.colab).toBe(true);
    expect(single?.colabConfig?.cardChain).toEqual(['T4', 'L4']);
    expect(single?.colabConfig?.capCu).toBe(6.0);
    expect(single?.colabConfig?.maxRateCuPerHr).toBe(2.0);
    expect(single?.colabConfig?.wallMs).toBe(1_800_000);

    const batch = parseBakeArgs([
      'bake',
      '--colab',
      '--batch',
      'courtyard=./f1',
      '--batch=nave=./f2',
      '--dry-run',
    ]);
    expect(batch?.batchRooms).toEqual([
      { roomId: 'courtyard', inputPath: './f1' },
      { roomId: 'nave', inputPath: './f2' },
    ]);
    expect(batch?.colabConfig?.workers).toBe(2);
  });

  it('runColabBakeDoctor() performs non-billing preflight without provisioning any VM', async () => {
    const fake = makeFakeColabExecutor({ balanceCu: 145.5 });
    const report = await runColabBakeDoctor({
      colab: normalizeColabBakeConfig({ gpu: 'T4' }),
      _testExecutor: fake.executor,
    });
    expect(report.ok).toBe(true);
    expect(report.primaryCard).toBe('T4');
    expect(report.recommendedDtype).toBe('fp16');
    expect(report.balanceCu).toBe(145.5);
    expect(fake.calls.some((c) => c[0] === 'new')).toBe(false);

    const low = makeFakeColabExecutor({ balanceCu: 0.25 });
    const lowRep = await runColabBakeDoctor({
      colab: normalizeColabBakeConfig({ minBalanceCu: 2.0 }),
      _testExecutor: low.executor,
    });
    expect(lowRep.ok).toBe(false);
    expect(lowRep.errorCode).toBe('INSUFFICIENT_BALANCE');

    const fail = makeFakeColabExecutor({
      failUsageWith: '401 colab-runtime-proxy-token=eyJhbGciOiJIUzI1NiJ9.payload.sig',
    });
    const failRep = await runColabBakeDoctor({ _testExecutor: fail.executor });
    expect(failRep.ok).toBe(false);
    expect(failRep.errorMessage).not.toContain('eyJhbGciOiJIUzI1NiJ9');
  });

  it('bakeRoomColab() --dry-run plans T4 fp16 pipeline with zero Colab CLI calls', async () => {
    const root = createTempDir();
    const init = await initCharterWorkspace({ targetDir: root, demo: true });
    const framesDir = createFakeFramesDir(root);
    const store = new ProjectStore({ worldsDir: join(root, 'worlds') });
    const proj = store.getProject(init.projectId)!;

    const res = await bakeRoomColab({
      store,
      inputPath: framesDir,
      roomId: proj.rooms[0]!.id,
      projectId: proj.id,
      preset: 'fast-5k',
      maxSplats: 120_000,
      dryRun: true,
      colab: normalizeColabBakeConfig({ gpu: 'T4', capCu: 4.0 }),
    });

    expect(res.dryRun).toBe(true);
    if (res.dryRun) {
      expect(res.colab.primaryCard).toBe('T4');
      expect(res.colab.recommendedDtype).toBe('fp16');
      expect(res.colab.capCu).toBe(4.0);
      expect(res.plannedSteps.length).toBe(6);
      expect(res.plannedSteps.some((s) => s.detail.includes('amp_dtype=fp16'))).toBe(true);
    }
  });

  it('bakeRoomColab() falls back L4 -> T4 on 503, ingests .spz v3 + WalkGrid, and stops owned VM', async () => {
    const root = createTempDir();
    const init = await initCharterWorkspace({ targetDir: root, demo: true });
    const framesDir = createFakeFramesDir(root);
    const store = new ProjectStore({ worldsDir: join(root, 'worlds') });
    const proj = store.getProject(init.projectId)!;
    const fake = makeFakeColabExecutor({ failCards: ['L4'] });

    const res = await bakeRoomColab({
      store,
      inputPath: framesDir,
      roomId: proj.rooms[0]!.id,
      projectId: proj.id,
      preset: 'fast-5k',
      colab: normalizeColabBakeConfig({ gpu: 'L4,T4', session: 'cw-room1' }),
      _testExecutor: fake.executor,
    });

    expect(res.dryRun).toBe(false);
    if (!res.dryRun) {
      expect(res.colab.card).toBe('T4');
      expect(res.colab.recommendedDtype).toBe('fp16');
      expect(res.colab.sessionStopped).toBe(true);
      expect(res.splatRelativePath).toMatch(/\.spz$/);
      expect(res.gaussianCount).toBeGreaterThan(0);
      expect(res.walkGrid.width).toBeGreaterThan(0);
    }
    expect(fake.activeSessions.size).toBe(0);
  });

  it('bakeTownColab() shards 2 rooms across 2x T4 workers and auto-degrades cleanly on HTTP 412', async () => {
    const root = createTempDir();
    const init = await initCharterWorkspace({ targetDir: root, demo: true });
    const f1 = createFakeFramesDir(root, 'frames1');
    const f2 = createFakeFramesDir(root, 'frames2');
    const store = new ProjectStore({ worldsDir: join(root, 'worlds') });
    const proj = store.getProject(init.projectId)!;

    const rooms = [
      { roomId: proj.rooms[0]!.id, inputPath: f1 },
      { roomId: proj.rooms[1]!.id, inputPath: f2 },
    ];

    // 1. Dry run
    const dry = await bakeTownColab({
      store,
      projectId: proj.id,
      rooms,
      dryRun: true,
      colab: normalizeColabBakeConfig({ gpu: 'T4', workers: 2, session: 'cw-town' }),
    });
    expect(dry.dryRun).toBe(true);
    expect(dry.requestedWorkers).toBe(2);
    expect(dry.allSessionsStopped).toBe(true);

    // 2. Full 2x T4 sharded bake
    const fake2 = makeFakeColabExecutor();
    const res2 = await bakeTownColab({
      store,
      projectId: proj.id,
      rooms,
      colab: normalizeColabBakeConfig({ gpu: 'T4', workers: 2, session: 'cw-town' }),
      _testExecutor: fake2.executor,
    });
    expect(res2.succeeded).toBe(2);
    expect(res2.failed).toBe(0);
    expect(res2.provisionedWorkers).toBe(2);
    expect(res2.allSessionsStopped).toBe(true);
    expect(fake2.activeSessions.size).toBe(0);

    // 3. HTTP 412 auto-degrade to 1x T4
    const fake412 = makeFakeColabExecutor({ failSecondWorkerWith412: true });
    const res412 = await bakeTownColab({
      store,
      projectId: proj.id,
      rooms,
      colab: normalizeColabBakeConfig({ gpu: 'T4', workers: 2, session: 'cw-town-412' }),
      _testExecutor: fake412.executor,
    });
    expect(res412.succeeded).toBe(2);
    expect(res412.failed).toBe(0);
    expect(res412.provisionedWorkers).toBe(1);
    expect(res412.allSessionsStopped).toBe(true);
    expect(fake412.activeSessions.size).toBe(0);
  });
});
