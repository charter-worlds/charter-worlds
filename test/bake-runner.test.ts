// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/bake-runner.test.ts
// Phase 8C CLI-only Apache-2.0 local room baker tests ($0.00 CI):
// - --dry-run --json argv contract (--apache, memory_efficient_inference=True, --sh-degree 0, --with-viewer false)
// - Security guards (dash-prefix input, symlink rejection, node.exe allowlist rejection, stripped child env)
// - Full-chain fake-binary E2E (frames & .mp4 -> fake MapAnything -> inspectColmap -> fake Brush SH3 trailing-xyz .ply -> streaming .spz v3 -> captureEnvelope + WalkGrid)
// - Hard module isolation (studio-server.ts never imports bake-runner.ts) & < 28 KiB gz player guard.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BAKE_LICENSE,
  BAKE_MAPANYTHING_MODEL_ID,
  BakeRunnerError,
  bakeRoomLocal,
  buildSanitizedChildEnv,
  runBakeDoctor,
  validateAllowedBinaryPath,
  validateBakeInput,
  type BakeSubprocessExecutor,
  type SubprocessInvocation,
} from '../src/server/bake-runner.js';
import { parseBakeArgs, runCli } from '../src/server/cli.js';
import { initCharterWorkspace } from '../src/server/project-init.js';
import { ProjectStore } from '../src/server/project-store.js';
import { sampleWalkGridFloorY } from '../src/shared/walk-grid-runtime.js';
import { decodeWalkGrid } from '../src/shared/walk-grid-runtime.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');

/** Writes a binary-LE SH3 .ply with Brush-style trailing x,y,z property order (f_rest_0..44 present). */
function buildFakeBrushSh3TrailingXyzPly(): Buffer {
  // Floor at y_rdf = 0.0 (y_rub = 0.0) spanning z_rdf in [3.8, 8.0] (z_rub in [-8.0, -3.8])
  const vertices: Array<[number, number, number, number, number, number]> = [];
  for (let z = 3.8; z <= 8.0; z += 0.25) {
    for (let x = -3.0; x <= 3.0; x += 0.25) {
      vertices.push([x, 0.0, z, Math.log(0.14), Math.log(0.03), Math.log(0.14)]);
    }
  }
  const restNames = Array.from({ length: 45 }, (_, i) => `property float f_rest_${i}`);
  // Trailing x, y, z AFTER f_rest_* — proves PR 8A streaming parser handles arbitrary property layout!
  const headerLines = [
    'ply',
    'format binary_little_endian 1.0',
    `element vertex ${vertices.length}`,
    'property float f_dc_0',
    'property float f_dc_1',
    'property float f_dc_2',
    ...restNames,
    'property float opacity',
    'property float scale_0',
    'property float scale_1',
    'property float scale_2',
    'property float rot_0',
    'property float rot_1',
    'property float rot_2',
    'property float rot_3',
    'property float x',
    'property float y',
    'property float z',
    'end_header',
    '',
  ];
  const headerBuf = Buffer.from(headerLines.join('\n'), 'ascii');
  const floatsPerVert = 3 + 45 + 1 + 3 + 4 + 3; // 59 floats = 236 bytes/vert
  const stride = floatsPerVert * 4;
  const bodyBuf = Buffer.alloc(vertices.length * stride);

  for (let i = 0; i < vertices.length; i++) {
    const [x, y, z, s0, s1, s2] = vertices[i]!;
    let off = i * stride;
    bodyBuf.writeFloatLE(0.5, off); off += 4;
    bodyBuf.writeFloatLE(0.45, off); off += 4;
    bodyBuf.writeFloatLE(0.4, off); off += 4;
    // f_rest_0..44 (higher-order SH noise that must be stripped)
    for (let r = 0; r < 45; r++) {
      bodyBuf.writeFloatLE(0.01 * (r % 5), off);
      off += 4;
    }
    bodyBuf.writeFloatLE(3.5, off); off += 4; // sigmoid(3.5) ~ 0.97
    bodyBuf.writeFloatLE(s0, off); off += 4;
    bodyBuf.writeFloatLE(s1, off); off += 4;
    bodyBuf.writeFloatLE(s2, off); off += 4;
    bodyBuf.writeFloatLE(1.0, off); off += 4;
    bodyBuf.writeFloatLE(0.0, off); off += 4;
    bodyBuf.writeFloatLE(0.0, off); off += 4;
    bodyBuf.writeFloatLE(0.0, off); off += 4;
    bodyBuf.writeFloatLE(x, off); off += 4;
    bodyBuf.writeFloatLE(y, off); off += 4;
    bodyBuf.writeFloatLE(z, off);
  }
  return Buffer.concat([headerBuf, bodyBuf]);
}

function writeFakeColmapScene(sparseDir: string, collapsed: boolean): void {
  mkdirSync(sparseDir, { recursive: true });
  writeFileSync(
    join(sparseDir, 'cameras.txt'),
    '# Camera list\n1 PINHOLE 1280 720 920 920 640 360\n',
    'utf8',
  );

  if (collapsed) {
    // Collapsed opposing inward cameras (ratio ~0.23 < 0.55)
    const lines = [
      '# Image list',
      '1 0.961 0.049 0.270 0.014 0.530 1.65 0.950 1 frame_0000.png',
      '',
      '2 0.961 0.049 -0.270 -0.014 -0.530 1.65 0.950 1 frame_0001.png',
      '',
    ];
    // Use exact opposite rotations around Y_rdf (±60 deg) offset behind center
    const makePair = (id: number, name: string, cx: number, cz: number, yawDeg: number) => {
      const half = (yawDeg * Math.PI) / 360;
      const qw = Math.cos(half);
      const qy = Math.sin(half);
      // R_w2c for Ry(yaw): row0=[cos,0,sin], row1=[0,1,0], row2=[-sin,0,cos]
      const c = Math.cos((yawDeg * Math.PI) / 180);
      const s = Math.sin((yawDeg * Math.PI) / 180);
      const tx = -(c * cx + s * cz);
      const ty = 1.65;
      const tz = -(-s * cx + c * cz);
      return `${id} ${qw} 0 ${qy} 0 ${tx} ${ty} ${tz} 1 ${name}\n`;
    };
    writeFileSync(
      join(sparseDir, 'images.txt'),
      [
        '# Image list',
        makePair(1, 'frame_0000.png', -0.22, -1.1, -62),
        makePair(2, 'frame_0001.png', 0.22, -1.1, 62),
      ].join('\n'),
      'utf8',
    );
    void lines;
    const pts: string[] = ['# Points3D'];
    let pid = 1;
    for (let x = -2; x <= 2; x += 0.8) {
      for (let z = -2; z <= 2; z += 0.8) {
        pts.push(`${pid++} ${x} 0.0 ${z} 150 145 140 0.2`);
      }
    }
    writeFileSync(join(sparseDir, 'points3D.txt'), pts.join('\n') + '\n', 'utf8');
    return;
  }

  // Healthy Scene B front-hemisphere chapel arc (cam0 at (0, -1.65, 0) in RDF -> (0, 1.65, 0) in RUB facing -Z)
  const imgLines = [
    '# Image list',
    '3 1 0 0 0 -0.2 1.65 -1.6 1 frame_0002.png',
    '',
    '1 1 0 0 0 0.0 1.65 0.0 1 frame_0000.png',
    '',
    '2 1 0 0 0 0.15 1.65 -0.8 1 frame_0001.png',
    '',
  ];
  writeFileSync(join(sparseDir, 'images.txt'), imgLines.join('\n') + '\n', 'utf8');
  const pts: string[] = ['# Points3D'];
  let pid = 1;
  for (let z = 3.8; z <= 8.0; z += 0.6) {
    for (let x = -2.5; x <= 2.5; x += 0.8) {
      pts.push(`${pid++} ${x} 0.0 ${z} 150 145 140 0.2`);
    }
  }
  writeFileSync(join(sparseDir, 'points3D.txt'), pts.join('\n') + '\n', 'utf8');
}

describe('Phase 8C — CLI-Only Local Apache-2.0 Room Baker & Security Guards', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const d of tempDirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('prints Apache-2.0 argv contract on `bake --dry-run --json` without mutating disk', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cw-8c-dryrun-'));
    tempDirs.push(root);
    const wsDir = join(root, 'workspace');
    await initCharterWorkspace({ targetDir: wsDir, demo: true, force: true });

    const framesDir = join(root, 'chapel-frames');
    mkdirSync(framesDir, { recursive: true });
    writeFileSync(join(framesDir, 'frame_0000.png'), Buffer.from([137, 80, 78, 71]));
    writeFileSync(join(framesDir, 'frame_0001.png'), Buffer.from([137, 80, 78, 71]));

    const logged: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => logged.push(args.map(String).join(' '));
    try {
      await runCli([
        'bake',
        framesDir,
        '--room',
        'chapel-nave',
        '--data-dir',
        wsDir,
        '--preset',
        'balanced-10k',
        '--dry-run',
        '--json',
      ]);
    } finally {
      console.log = origLog;
    }

    const plan = JSON.parse(logged.join('\n')) as {
      action: string;
      dryRun: boolean;
      modelId: string;
      license: string;
      commercialUseAllowed: boolean;
      memoryEfficientInference: boolean;
      preset: { name: string; steps: number; shDegree: number };
      plannedSteps: Array<{ step: string; argv: string[] }>;
    };

    expect(plan.action).toBe('bake');
    expect(plan.dryRun).toBe(true);
    expect(plan.modelId).toBe(BAKE_MAPANYTHING_MODEL_ID);
    expect(plan.license).toBe(BAKE_LICENSE);
    expect(plan.commercialUseAllowed).toBe(true);
    expect(plan.memoryEfficientInference).toBe(true);
    expect(plan.preset.name).toBe('balanced-10k');
    expect(plan.preset.steps).toBe(10_000);

    const maStep = plan.plannedSteps.find((s) => s.step === 'map-anything-apache');
    expect(maStep).toBeDefined();
    expect(maStep!.argv).toContain('--apache');
    expect(maStep!.argv.join(' ')).toContain('memory_efficient_inference=True');
    expect(maStep!.argv.join(' ')).toContain('facebook/map-anything-apache');

    const brushStep = plan.plannedSteps.find((s) => s.step === 'brush-3dgs-train');
    expect(brushStep).toBeDefined();
    expect(brushStep!.argv).toContain('--sh-degree');
    expect(brushStep!.argv).toContain('0');
    expect(brushStep!.argv).toContain('--with-viewer');
    expect(brushStep!.argv).toContain('false');
    expect(brushStep!.argv).toContain('--total-steps');
    expect(brushStep!.argv).toContain('10000');
  });

  it('enforces security guards: dash-prefixed inputs, symlinks, strict binary allowlist (rejects node.exe), and stripped child env', () => {
    // 1. Dash-prefixed inputs rejected (argument injection guard)
    expect(() => validateBakeInput('-evil.mp4')).toThrow(BakeRunnerError);
    expect(() => validateBakeInput('/tmp/-evil-frames')).toThrow(BakeRunnerError);
    const parsedEndOfOpts = parseBakeArgs(['bake', '--room', 'chapel-nave', '--', '-evil.mp4']);
    expect(parsedEndOfOpts?.inputPath).toBe('-evil.mp4');
    expect(() => validateBakeInput(parsedEndOfOpts!.inputPath)).toThrow(/dash-prefixed/i);

    // 2. Symlink inside framesDir (or symlink framesDir) rejected
    const root = mkdtempSync(join(tmpdir(), 'cw-8c-symlink-'));
    tempDirs.push(root);
    const realTargetDir = join(root, 'real-target');
    const linkFramesDir = join(root, 'link-frames');
    mkdirSync(realTargetDir, { recursive: true });
    writeFileSync(join(realTargetDir, 'a.png'), Buffer.from([1, 2, 3, 4]));
    writeFileSync(join(realTargetDir, 'b.png'), Buffer.from([1, 2, 3, 4]));
    // Use 'junction' on Windows (unprivileged symlink directory), 'dir' on POSIX
    symlinkSync(realTargetDir, linkFramesDir, process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => validateBakeInput(linkFramesDir)).toThrow(/symlink/i);

    const hostFramesDir = join(root, 'host-frames');
    mkdirSync(hostFramesDir, { recursive: true });
    writeFileSync(join(hostFramesDir, 'a.png'), Buffer.from([1, 2, 3, 4]));
    writeFileSync(join(hostFramesDir, 'b.png'), Buffer.from([1, 2, 3, 4]));
    symlinkSync(
      realTargetDir,
      join(hostFramesDir, 'sneaky-link'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    expect(() => validateBakeInput(hostFramesDir)).toThrow(/symlink/i);

    // 3. Production binary allowlist strictly rejects node / node.exe
    expect(() => validateAllowedBinaryPath('python', process.execPath)).toThrow(BakeRunnerError);
    expect(() => validateAllowedBinaryPath('brush', process.execPath)).toThrow(BakeRunnerError);
    expect(() => validateAllowedBinaryPath('ffmpeg', process.execPath)).toThrow(BakeRunnerError);

    // 4. Child environment strips all secrets while preserving GPU/OS vars and PYTHONNOUSERSITE=1
    const cleanEnv = buildSanitizedChildEnv({
      PATH: '/usr/bin',
      CUDA_VISIBLE_DEVICES: '0',
      HF_HOME: '/cache/hf',
      HF_TOKEN: 'hf_secret_123',
      HUGGING_FACE_HUB_TOKEN: 'hf_secret_456',
      GEMINI_API_KEY: 'AIzaSySecretKey1234567890',
      GITHUB_TOKEN: 'ghp_secret_789',
      NPM_TOKEN: 'npm_secret_000',
      OPENAI_API_KEY: 'sk-secret',
    });
    expect(cleanEnv.PATH).toBe('/usr/bin');
    expect(cleanEnv.CUDA_VISIBLE_DEVICES).toBe('0');
    expect(cleanEnv.HF_HOME).toBe('/cache/hf');
    expect(cleanEnv.PYTHONNOUSERSITE).toBe('1');
    expect(cleanEnv.HF_TOKEN).toBeUndefined();
    expect(cleanEnv.HUGGING_FACE_HUB_TOKEN).toBeUndefined();
    expect(cleanEnv.GEMINI_API_KEY).toBeUndefined();
    expect(cleanEnv.GITHUB_TOKEN).toBeUndefined();
    expect(cleanEnv.NPM_TOKEN).toBeUndefined();
    expect(cleanEnv.OPENAI_API_KEY).toBeUndefined();
  });

  it('executes full-chain fake-binary E2E (frames & .mp4 -> MapAnything -> inspectColmap -> SH3 Brush .ply -> .spz v3 + captureEnvelope + WalkGrid) and blocks on Scene A collapse', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cw-8c-e2e-'));
    tempDirs.push(root);
    const wsDir = join(root, 'workspace');
    await initCharterWorkspace({ targetDir: wsDir, demo: true, force: true });
    const store = new ProjectStore({ worldsDir: join(wsDir, 'worlds') });

    const framesDir = join(root, 'frames');
    mkdirSync(framesDir, { recursive: true });
    for (let i = 0; i < 4; i++) {
      writeFileSync(join(framesDir, `shot_${i}.png`), Buffer.from([137, 80, 78, 71, i]));
    }

    const fakePly = buildFakeBrushSh3TrailingXyzPly();
    const recordedInvocations: SubprocessInvocation[] = [];
    let observedWorkDir = '';

    const makeFakeRunner = (collapsed: boolean): BakeSubprocessExecutor => async (inv) => {
      recordedInvocations.push(inv);
      // Verify stripped env on every subprocess call
      expect(inv.env.HF_TOKEN).toBeUndefined();
      expect(inv.env.GEMINI_API_KEY).toBeUndefined();
      expect(inv.env.PYTHONNOUSERSITE).toBe('1');

      if (inv.tool === 'ffmpeg') {
        if (inv.argv.includes('-frames:v')) {
          const outPattern = inv.argv[inv.argv.length - 1]!;
          const outDir = resolve(outPattern, '..');
          for (let i = 1; i <= 4; i++) {
            writeFileSync(join(outDir, `frame_000${i}.png`), Buffer.from([137, 80, 78, 71, i]));
          }
          return { exitCode: 0, stdout: '', stderr: '' };
        }
        return { exitCode: 0, stdout: '', stderr: 'Duration: 00:00:16.00, start: 0.000000' };
      }
      if (inv.tool === 'python') {
        const outIdx = inv.argv.indexOf('--output-dir');
        const outDir = inv.argv[outIdx + 1]!;
        observedWorkDir = outDir;
        writeFakeColmapScene(join(outDir, 'sparse', '0'), collapsed);
        return { exitCode: 0, stdout: 'mapanything ok', stderr: '' };
      }
      if (inv.tool === 'brush') {
        // Silent-stdout fake Brush writing trailing-xyz SH3 .ply to --export-path/--export-name
        const expIdx = inv.argv.indexOf('--export-path');
        const nameIdx = inv.argv.indexOf('--export-name');
        const exportDir = inv.argv[expIdx + 1]!;
        const exportName = inv.argv[nameIdx + 1]!;
        mkdirSync(exportDir, { recursive: true });
        writeFileSync(join(exportDir, exportName), fakePly);
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      return { exitCode: 1, stdout: '', stderr: 'unexpected tool' };
    };

    // 1. Healthy front-hemisphere frames bake
    const res = await bakeRoomLocal({
      store,
      inputPath: framesDir,
      roomId: 'chapel-nave',
      preset: 'fast-5k',
      env: { PATH: process.env.PATH, HF_TOKEN: 'hf_must_strip', GEMINI_API_KEY: 'AIza_must_strip' },
      _testSubprocessRunner: makeFakeRunner(false),
    });

    expect(res.dryRun).toBe(false);
    if (res.dryRun) throw new Error('expected live result');

    expect(res.license).toBe('Apache-2.0');
    expect(res.commercialUseAllowed).toBe(true);
    expect(res.frameCount).toBe(4);
    expect(res.colmapHealth.status).toBe('ok');
    expect(res.colmapHealth.mode).toBe('front-hemisphere');
    expect(res.ingestReport.originalFormat).toBe('ply');
    expect(res.ingestReport.storedFormat).toBe('spz');
    expect(res.ingestReport.shDegreeIn).toBe(3);
    expect(res.ingestReport.shDegreeOut).toBe(0);
    expect(res.ingestReport.compacted).toBe(true);
    expect(res.ingestReport.axisNormalized).toBe('rdf-to-rub');
    expect(res.walkGrid.reachableCellCount).toBeGreaterThan(20);

    // Camera-0 from front-hemisphere captureEnvelope is walkable across the 3.8 m gap!
    const decodedGrid = decodeWalkGrid(res.walkGrid);
    expect(
      sampleWalkGridFloorY(
        decodedGrid,
        res.captureEnvelope.camera0Pose.position[0],
        res.captureEnvelope.camera0Pose.position[2],
      ),
    ).not.toBeNull();

    // Saved room on disk has Apache-2.0 provenance, captureEnvelope, and WalkGrid
    const reloaded = store.getProject(res.projectId)!;
    const savedRoom = reloaded.rooms.find((r) => r.id === 'chapel-nave')!;
    expect(savedRoom.neural.bakedSplat?.format).toBe('spz');
    expect(savedRoom.neural.bakedSplat?.provenance.license).toBe('Apache-2.0');
    expect(savedRoom.neural.bakedSplat?.provenance.commercialUseAllowed).toBe(true);
    expect(savedRoom.neural.bakedSplat?.captureEnvelope?.mode).toBe('front-hemisphere');
    expect(savedRoom.neural.bakedSplat?.walkGrid?.reachableCellCount).toBeGreaterThan(20);

    // Temp cw-bake-* directory cleaned up in finally
    expect(observedWorkDir).toBeTruthy();
    expect(existsSync(observedWorkDir)).toBe(false);

    // 2. Scene A collapsed COLMAP aborts BEFORE Brush runs!
    recordedInvocations.length = 0;
    await expect(
      bakeRoomLocal({
        store,
        inputPath: framesDir,
        roomId: 'chapel-nave',
        _testSubprocessRunner: makeFakeRunner(true),
      }),
    ).rejects.toMatchObject({ code: 'BAKE_COLMAP_COLLAPSE' });
    expect(recordedInvocations.some((i) => i.tool === 'brush')).toBe(false);

    // 2b. Passing forceCollapse=true overrides the collapse gate and completes Brush + ingest
    recordedInvocations.length = 0;
    const forcedRes = await bakeRoomLocal({
      store,
      inputPath: framesDir,
      roomId: 'chapel-nave',
      forceCollapse: true,
      _testSubprocessRunner: makeFakeRunner(true),
    });
    expect(forcedRes.dryRun).toBe(false);
    expect(recordedInvocations.some((i) => i.tool === 'brush')).toBe(true);

    // 3. Optional .mp4 video input works with fake ffmpeg
    const fakeMp4 = join(root, 'walkthrough.mp4');
    writeFileSync(fakeMp4, Buffer.from('fake-mp4-bytes'));
    recordedInvocations.length = 0;
    const vidRes = await bakeRoomLocal({
      store,
      inputPath: fakeMp4,
      roomId: 'chapel-nave',
      _testSubprocessRunner: makeFakeRunner(false),
    });
    expect(vidRes.dryRun).toBe(false);
    if (!vidRes.dryRun) {
      expect(vidRes.inputKind).toBe('video');
      expect(vidRes.frameCount).toBe(4);
    }
    expect(recordedInvocations.some((i) => i.tool === 'ffmpeg')).toBe(true);

    // 4. Missing ffmpeg (when python & brush exist on PATH) degrades cleanly with BAKE_MISSING_FFMPEG
    const fakeBinDir = join(root, 'fake-bin');
    mkdirSync(fakeBinDir, { recursive: true });
    const pyName = process.platform === 'win32' ? 'python.exe' : 'python3';
    const brushName = process.platform === 'win32' ? 'brush.exe' : 'brush';
    writeFileSync(join(fakeBinDir, pyName), 'stub');
    writeFileSync(join(fakeBinDir, brushName), 'stub');
    await expect(
      bakeRoomLocal({
        store,
        inputPath: fakeMp4,
        roomId: 'chapel-nave',
        env: { PATH: fakeBinDir },
      }),
    ).rejects.toMatchObject({ code: 'BAKE_MISSING_FFMPEG' });

    // 5. Doctor reports structured Apache-2.0 readiness
    const doc = await runBakeDoctor({
      env: { PATH: '' },
      _testSubprocessRunner: async () => ({ exitCode: 1, stdout: '', stderr: '' }),
    });
    expect(doc.ready).toBe(false);
    expect(doc.commercialLicense).toBe('Apache-2.0');
    expect(doc.modelId).toBe(BAKE_MAPANYTHING_MODEL_ID);
    expect(doc.recommendations.length).toBeGreaterThan(0);
  });

  it('enforces hard module isolation (studio-server.ts never imports bake-runner.ts) and keeps dist/player < 28 KiB gz', () => {
    // Walk local imports starting from src/server/studio-server.ts
    const serverDir = resolve(REPO_ROOT, 'src/server');
    const visited = new Set<string>();
    const queue = [resolve(serverDir, 'studio-server.ts')];
    const importRe = /from\s+['"](\.[^'"]+)['"]/g;

    while (queue.length > 0) {
      const cur = queue.pop()!;
      if (visited.has(cur) || !existsSync(cur)) continue;
      visited.add(cur);
      const src = readFileSync(cur, 'utf8');
      for (const m of src.matchAll(importRe)) {
        const rel = m[1]!.replace(/\.js$/, '.ts');
        const next = resolve(cur, '..', rel);
        expect(next.endsWith('bake-runner.ts'), `${cur} must never import bake-runner.ts`).toBe(false);
        if (next.startsWith(serverDir) && existsSync(next)) {
          queue.push(next);
        }
      }
    }

    // Standalone Web Player bundle stays strictly under 28 KiB gzipped (0 B delta from PR 8C)
    const assetsDir = resolve(REPO_ROOT, 'dist/player/assets');
    if (existsSync(assetsDir)) {
      const mainJs = readdirSync(assetsDir).find((f) => f.startsWith('index-') && f.endsWith('.js'));
      expect(mainJs).toBeTruthy();
      const gzBytes = gzipSync(readFileSync(join(assetsDir, mainJs!)), { level: 9 }).byteLength;
      expect(gzBytes).toBeLessThan(28 * 1024);
    }
  });
});
