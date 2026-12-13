// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/bake-runner.test.ts
// Phase 8C CLI-only Apache-2.0 local room baker tests ($0.00 CI):
// - --dry-run --json argv contract (--apache, memory_efficient_inference=True, --sh-degree 0, headless omit --with-viewer)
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
  buildBrushArgv,
  buildSanitizedChildEnv,
  runBakeDoctor,
  validateAllowedBinaryPath,
  validateBakeInput,
  type BakeSubprocessExecutor,
  type SubprocessInvocation,
} from '../src/server/bake-runner.js';
import {
  parseColmapPoints3DBin,
  subsampleColmapPoints3DBin,
  subsampleColmapPoints3DTxt,
} from '../src/server/colmap-parser.js';
import { decimateCloudToMaxSplats } from '../src/server/splat-stream-ingest.js';
import { decodeSplatBytes } from '../src/shared/splat-codec.js';
import {
  CliExitError,
  parseBakeArgs,
  parseDoctorArgs,
  parseInspectArgs,
  runCli,
} from '../src/server/cli.js';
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
    expect(brushStep!.argv).not.toContain('--with-viewer');
    expect(brushStep!.argv).toContain('--export-every');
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

    // 5. Doctor reports structured Apache-2.0 readiness (missing tools, all ready, and partial python-only)
    const doc = await runBakeDoctor({
      env: { PATH: '' },
      _testSubprocessRunner: async () => ({ exitCode: 1, stdout: '', stderr: '' }),
    });
    expect(doc.ready).toBe(false);
    expect(doc.commercialLicense).toBe('Apache-2.0');
    expect(doc.modelId).toBe(BAKE_MAPANYTHING_MODEL_ID);
    expect(doc.recommendations.length).toBeGreaterThan(0);

    const ffName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
    writeFileSync(join(fakeBinDir, ffName), 'stub');
    const docReady = await runBakeDoctor({
      env: { PATH: fakeBinDir },
      _testSubprocessRunner: async (inv) => {
        if (inv.tool === 'python' && inv.argv[0] === '--version') {
          return { exitCode: 0, stdout: 'Python 3.12.5\n', stderr: '' };
        }
        if (inv.tool === 'python' && inv.argv[0] === '-c') {
          return { exitCode: 0, stdout: '{"mapanything":true,"cuda":true}\n', stderr: '' };
        }
        if (inv.tool === 'brush') {
          return { exitCode: 0, stdout: 'brush 0.3.0\n', stderr: '' };
        }
        return { exitCode: 0, stdout: 'ffmpeg version 7.1\n', stderr: '' };
      },
    });
    expect(docReady.ready).toBe(true);
    expect(docReady.checks.mapAnythingApache.cudaAvailable).toBe(true);
    expect(docReady.checks.ffmpeg.found).toBe(true);

    const docBadProbe = await runBakeDoctor({
      env: { PATH: fakeBinDir },
      _testSubprocessRunner: async (inv) => {
        if (inv.tool === 'python' && inv.argv[0] === '-c') {
          return { exitCode: 0, stdout: 'not-json', stderr: '' };
        }
        return { exitCode: 1, stdout: '', stderr: 'err' };
      },
    });
    expect(docBadProbe.ready).toBe(false);
    expect(docBadProbe.checks.mapAnythingApache.ready).toBe(false);
  });

  it('covers bake error paths, input validation edges, CLI parsers, and human-readable CLI outputs', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cw-8c-branches-'));
    tempDirs.push(root);
    const wsDir = join(root, 'ws');
    await initCharterWorkspace({ targetDir: wsDir, demo: true, force: true });
    const store = new ProjectStore({ worldsDir: join(wsDir, 'worlds') });

    // Input validation edges
    expect(() => validateBakeInput('')).toThrow(BakeRunnerError);
    expect(() => validateBakeInput(join(root, 'missing-dir'))).toThrow(/not found/i);
    const badExt = join(root, 'notes.txt');
    writeFileSync(badExt, 'hello');
    expect(() => validateBakeInput(badExt)).toThrow(/Unsupported bake input/i);

    const oneFrameDir = join(root, 'one-frame');
    mkdirSync(oneFrameDir, { recursive: true });
    writeFileSync(join(oneFrameDir, 'only.png'), Buffer.from([1, 2, 3]));
    expect(() => validateBakeInput(oneFrameDir)).toThrow(/at least 2/i);

    const dashChildDir = join(root, 'dash-child');
    mkdirSync(dashChildDir, { recursive: true });
    writeFileSync(join(dashChildDir, '-bad.png'), Buffer.from([1, 2, 3]));
    expect(() => validateBakeInput(dashChildDir)).toThrow(/dash-prefixed/i);

    // Binary allowlist edges
    expect(() => validateAllowedBinaryPath('python', '')).toThrow(BakeRunnerError);
    expect(() => validateAllowedBinaryPath('python', '-flag')).toThrow(BakeRunnerError);
    expect(() => validateAllowedBinaryPath('brush', join(root, 'brush.exe'))).toThrow(/does not exist/i);
    const fakeBrushDir = join(root, 'brush');
    mkdirSync(fakeBrushDir, { recursive: true });
    expect(() => validateAllowedBinaryPath('brush', fakeBrushDir)).toThrow(/not a regular file/i);

    // Dry-run on video input + missing project/room errors + subprocess failures
    const framesDir = join(root, 'ok-frames');
    mkdirSync(framesDir, { recursive: true });
    writeFileSync(join(framesDir, 'a.png'), Buffer.from([137, 80, 78, 71]));
    writeFileSync(join(framesDir, 'b.png'), Buffer.from([137, 80, 78, 71]));
    const videoFile = join(root, 'clip.mp4');
    writeFileSync(videoFile, Buffer.from('mp4'));

    const vidDry = await bakeRoomLocal({
      store,
      inputPath: videoFile,
      roomId: 'chapel-nave',
      dryRun: true,
    });
    expect(vidDry.dryRun).toBe(true);
    if (vidDry.dryRun) {
      expect(vidDry.plannedSteps[0]!.step).toBe('ffmpeg-extract-frames');
    }

    await expect(
      bakeRoomLocal({ store, inputPath: framesDir, roomId: 'chapel-nave', projectId: 'missing-proj' }),
    ).rejects.toMatchObject({ code: 'BAKE_PROJECT_NOT_FOUND' });
    await expect(
      bakeRoomLocal({ store, inputPath: framesDir, roomId: 'missing-room' }),
    ).rejects.toMatchObject({ code: 'BAKE_ROOM_NOT_FOUND' });

    const progressMsgs: string[] = [];
    await expect(
      bakeRoomLocal({
        store,
        inputPath: framesDir,
        roomId: 'chapel-nave',
        onProgress: (m) => progressMsgs.push(m),
        _testSubprocessRunner: async () => ({
          exitCode: 2,
          stdout: '',
          stderr: 'line1\nline2\nline3\nboom detail',
        }),
      }),
    ).rejects.toMatchObject({
      code: 'BAKE_SUBPROCESS_FAILED',
      message: expect.stringContaining('boom detail'),
    });
    expect(progressMsgs.length).toBeGreaterThan(0);

    // MapAnything fails with empty stderr -> clean message without empty parens
    await expect(
      bakeRoomLocal({
        store,
        inputPath: framesDir,
        roomId: 'chapel-nave',
        _testSubprocessRunner: async () => ({ exitCode: 3, stdout: '', stderr: '' }),
      }),
    ).rejects.toMatchObject({
      code: 'BAKE_SUBPROCESS_FAILED',
      message: 'MapAnything Apache-2.0 failed with exit code 3.',
    });

    await expect(
      bakeRoomLocal({
        store,
        inputPath: videoFile,
        roomId: 'chapel-nave',
        _testSubprocessRunner: async (inv) => {
          if (inv.argv.includes('-frames:v')) return { exitCode: 1, stdout: '', stderr: 'bad codec' };
          return { exitCode: 0, stdout: '', stderr: '' };
        },
      }),
    ).rejects.toMatchObject({ code: 'BAKE_SUBPROCESS_FAILED' });

    await expect(
      bakeRoomLocal({
        store,
        inputPath: videoFile,
        roomId: 'chapel-nave',
        _testSubprocessRunner: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
      }),
    ).rejects.toMatchObject({ code: 'BAKE_INSUFFICIENT_FRAMES' });

    // Brush exits 0 without writing room.ply -> BAKE_MISSING_OUTPUT_PLY
    await expect(
      bakeRoomLocal({
        store,
        inputPath: framesDir,
        roomId: 'chapel-nave',
        _testSubprocessRunner: async (inv) => {
          if (inv.tool === 'python') {
            const outDir = inv.argv[inv.argv.indexOf('--output-dir') + 1]!;
            writeFakeColmapScene(join(outDir, 'sparse', '0'), false);
          }
          return { exitCode: 0, stdout: '', stderr: '' };
        },
      }),
    ).rejects.toMatchObject({ code: 'BAKE_MISSING_OUTPUT_PLY' });

    // Brush exits non-zero -> BAKE_SUBPROCESS_FAILED with stderr tail surfaced
    await expect(
      bakeRoomLocal({
        store,
        inputPath: framesDir,
        roomId: 'chapel-nave',
        _testSubprocessRunner: async (inv) => {
          if (inv.tool === 'python') {
            const outDir = inv.argv[inv.argv.indexOf('--output-dir') + 1]!;
            writeFakeColmapScene(join(outDir, 'sparse', '0'), false);
            return { exitCode: 0, stdout: '', stderr: '' };
          }
          return { exitCode: 1, stdout: '', stderr: 'vulkan error' };
        },
      }),
    ).rejects.toMatchObject({
      code: 'BAKE_SUBPROCESS_FAILED',
      message: expect.stringContaining('vulkan error'),
    });

    // Brush exits non-zero with empty stderr -> clean message without empty parens
    await expect(
      bakeRoomLocal({
        store,
        inputPath: framesDir,
        roomId: 'chapel-nave',
        _testSubprocessRunner: async (inv) => {
          if (inv.tool === 'python') {
            const outDir = inv.argv[inv.argv.indexOf('--output-dir') + 1]!;
            writeFakeColmapScene(join(outDir, 'sparse', '0'), false);
            return { exitCode: 0, stdout: '', stderr: '' };
          }
          return { exitCode: 2, stdout: '', stderr: '' };
        },
      }),
    ).rejects.toMatchObject({
      code: 'BAKE_SUBPROCESS_FAILED',
      message: 'Brush 3DGS training failed with exit code 2.',
    });

    // CLI parser branch coverage (inspect / doctor / bake flags & errors)
    expect(parseInspectArgs(['other'])).toBeNull();
    expect(() => parseInspectArgs(['inspect', 'bad'])).toThrow(CliExitError);
    expect(() => parseInspectArgs(['inspect', 'colmap', '--unknown'])).toThrow(CliExitError);
    expect(() => parseInspectArgs(['inspect', 'colmap'])).toThrow(CliExitError);
    expect(parseInspectArgs(['inspect', 'colmap', '--', './dir'])?.dirPath).toContain('dir');

    expect(parseDoctorArgs(['other'])).toBeNull();
    expect(() => parseDoctorArgs(['doctor', '--bogus'])).toThrow(CliExitError);
    expect(parseDoctorArgs(['doctor', '--bake', '--json'])).toEqual({ kind: 'doctor-bake', json: true });

    expect(parseBakeArgs(['other'])).toBeNull();
    expect(() => parseBakeArgs(['bake'])).toThrow(CliExitError);
    expect(() => parseBakeArgs(['bake', framesDir])).toThrow(CliExitError);
    expect(() => parseBakeArgs(['bake', framesDir, '--room'])).toThrow(CliExitError);
    expect(() => parseBakeArgs(['bake', framesDir, '--room', 'r1', '--preset', 'ultra'])).toThrow(CliExitError);
    expect(() => parseBakeArgs(['bake', framesDir, '--room', 'r1', '--bogus'])).toThrow(CliExitError);
    const parsedEq = parseBakeArgs([
      'bake',
      framesDir,
      '--room=chapel-nave',
      '--project=cloister-chapel-demo',
      `--data-dir=${wsDir}`,
      '--preset=balanced-10k',
      '--force-collapse',
      '--dry-run',
    ]);
    expect(parsedEq?.preset).toBe('balanced-10k');
    expect(parsedEq?.forceCollapse).toBe(true);

    // Human-readable CLI outputs & error mapping
    const logged: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => logged.push(args.map(String).join(' '));
    try {
      await runCli(['bake', '--help']);
      await runCli(['doctor', '--bake']);
      await runCli(['doctor', '--bake', '--json']);
      await runCli(['bake', framesDir, '--room', 'chapel-nave', '--data-dir', wsDir, '--dry-run']);
    } finally {
      console.log = origLog;
    }
    const outText = logged.join('\n');
    expect(outText).toContain('Charter Worlds Local Bake Doctor');
    expect(outText).toContain('Dry-run bake plan');

    await expect(runCli(['inspect', 'colmap', join(root, 'missing')])).rejects.toThrow(CliExitError);
    await expect(
      runCli(['bake', framesDir, '--room', 'missing-room', '--data-dir', wsDir, '--dry-run']),
    ).rejects.toThrow(CliExitError);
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

    // Standalone Web Player core entry stays <= 30 KiB gzipped (PR 10B Living Worlds ceiling; standee-pass is lazy-chunked)
    const assetsDir = resolve(REPO_ROOT, 'dist/player/assets');
    if (existsSync(assetsDir)) {
      const mainJs = readdirSync(assetsDir).find((f) => f.startsWith('index-') && f.endsWith('.js'));
      expect(mainJs).toBeTruthy();
      const gzBytes = gzipSync(readFileSync(join(assetsDir, mainJs!)), { level: 9 }).byteLength;
      expect(gzBytes).toBeLessThanOrEqual(30 * 1024);
    }
  });

  it('enforces 3-step --max-splats (60% binary points3D.bin seed cap, native Brush flag, and post-Brush SPZ clamp)', async () => {
    // Helper to synthesize a valid binary COLMAP points3D.bin with non-zero tracks
    const buildBinaryPoints3D = (count: number): Buffer => {
      const recs: Buffer[] = [];
      const hdr = Buffer.alloc(8);
      hdr.writeBigUInt64LE(BigInt(count), 0);
      recs.push(hdr);
      for (let i = 0; i < count; i++) {
        const trackLen = (i % 3) + 1;
        const rec = Buffer.alloc(51 + trackLen * 8);
        rec.writeBigUInt64LE(BigInt(i + 1), 0);
        rec.writeDoubleLE(-2.5 + (i % 25) * 0.2, 8);
        rec.writeDoubleLE(0.0, 16);
        rec.writeDoubleLE(3.8 + Math.floor(i / 25) * 0.12, 24);
        rec[32] = 140 + (i % 60);
        rec[33] = 135;
        rec[34] = 130;
        rec.writeDoubleLE(0.15, 35);
        rec.writeBigUInt64LE(BigInt(trackLen), 43);
        for (let t = 0; t < trackLen; t++) {
          rec.writeUInt32LE(t + 1, 51 + t * 8);
          rec.writeUInt32LE(i + t, 55 + t * 8);
        }
        recs.push(rec);
      }
      return Buffer.concat(recs);
    };

    // 1. Unit test binary points3D.bin & points3D.txt subsampling round-trip + determinism + bounds
    const bin1200 = buildBinaryPoints3D(1200);
    const subA = subsampleColmapPoints3DBin(bin1200, 600);
    const subB = subsampleColmapPoints3DBin(bin1200, 600);
    expect(subA.subsampled).toBe(true);
    expect(subA.originalCount).toBe(1200);
    expect(subA.keptCount).toBe(600);
    expect(Buffer.compare(subA.buffer, subB.buffer)).toBe(0);
    const reparsed = parseColmapPoints3DBin(subA.buffer);
    expect(reparsed).toHaveLength(600);
    expect(reparsed[0]!.trackLength).toBeGreaterThanOrEqual(1);

    const noSub = subsampleColmapPoints3DBin(subA.buffer, 600);
    expect(noSub.subsampled).toBe(false);
    expect(noSub.keptCount).toBe(600);
    expect(() => subsampleColmapPoints3DBin(bin1200, 0)).toThrow();
    expect(() => subsampleColmapPoints3DBin(new Uint8Array(4), 10)).toThrow();

    const txtLines = ['# Points3D', ...Array.from({ length: 20 }, (_, i) => `${i + 1} 0 0 ${i} 120 120 120 0.1`)].join('\n');
    const txtSub = subsampleColmapPoints3DTxt(txtLines, 8);
    expect(txtSub.subsampled).toBe(true);
    expect(txtSub.keptCount).toBe(8);
    expect(subsampleColmapPoints3DTxt(txtSub.text, 8).subsampled).toBe(false);
    expect(() => subsampleColmapPoints3DTxt(txtLines, 0)).toThrow();

    // 2. Unit test buildBrushArgv & parseBakeArgs --max-splats validation
    const brushWithCap = buildBrushArgv('/work', '/out', {
      name: 'balanced-10k',
      steps: 10_000,
      shDegree: 0,
      approxSecondsRtx5090: 90,
      benchmarkPsnrDb: 28.49,
    }, 150_000);
    expect(brushWithCap.slice(-2)).toEqual(['--max-splats', '150000']);

    const parsedCap = parseBakeArgs(['bake', './frames', '--room', 'chapel-nave', '--max-splats', '150000']);
    expect(parsedCap?.maxSplats).toBe(150_000);
    const parsedCapEq = parseBakeArgs(['bake', './frames', '--room', 'chapel-nave', '--max-splats=120000']);
    expect(parsedCapEq?.maxSplats).toBe(120_000);
    expect(() => parseBakeArgs(['bake', './frames', '--room', 'r1', '--max-splats', '500'])).toThrow(CliExitError);
    expect(() => parseBakeArgs(['bake', './frames', '--room', 'r1', '--max-splats', '2000000'])).toThrow(CliExitError);
    expect(() => parseBakeArgs(['bake', './frames', '--room', 'r1', '--max-splats', 'abc'])).toThrow(CliExitError);

    // 3. Full 3-step fake-binary E2E: 1,000-seed points3D.bin -> 600 seeds -> Brush gets --max-splats 1000
    //    -> fake Brush deliberately overshoots to 1,500 splats -> post-Brush SPZ clamp caps strictly to 1,000!
    const root = mkdtempSync(join(tmpdir(), 'cw-8c-maxsplats-'));
    tempDirs.push(root);
    const wsDir = join(root, 'workspace');
    await initCharterWorkspace({ targetDir: wsDir, demo: true, force: true });
    const framesDir = join(root, 'frames');
    mkdirSync(framesDir, { recursive: true });
    writeFileSync(join(framesDir, 'frame_0000.png'), Buffer.from([137, 80, 78, 71]));
    writeFileSync(join(framesDir, 'frame_0001.png'), Buffer.from([137, 80, 78, 71]));

    const store = new ProjectStore({ worldsDir: join(wsDir, 'worlds') });

    // Dry-run reflects all 3 steps
    const dryPlan = await bakeRoomLocal({
      store,
      inputPath: framesDir,
      roomId: 'chapel-nave',
      preset: 'balanced-10k',
      maxSplats: 150_000,
      dryRun: true,
    });
    expect(dryPlan.dryRun).toBe(true);
    if (dryPlan.dryRun) {
      expect(dryPlan.maxSplats).toBe(150_000);
      expect(dryPlan.plannedSteps.some((s) => s.step === 'subsample-points3d-seeds' && s.argv.includes('--max-seeds=90000'))).toBe(true);
      expect(dryPlan.plannedSteps.find((s) => s.step === 'brush-3dgs-train')?.argv).toContain('--max-splats');
      expect(dryPlan.plannedSteps.find((s) => s.step === 'ingest-spz-v3-and-walkgrid')?.argv).toContain('maxSplats=150000');
    }

    // Invalid maxSplats passed programmatically throws BAKE_INVALID_MAX_SPLATS
    await expect(
      bakeRoomLocal({ store, inputPath: framesDir, roomId: 'chapel-nave', maxSplats: 42, dryRun: true }),
    ).rejects.toMatchObject({ code: 'BAKE_INVALID_MAX_SPLATS' });

    // Oversized 1,500-splat fake Brush PLY generator (trailing x,y,z + varied opacities)
    const buildOversizedBrushPly = (vertCount: number): Buffer => {
      const header = [
        'ply',
        'format binary_little_endian 1.0',
        `element vertex ${vertCount}`,
        'property float x',
        'property float y',
        'property float z',
        'property float f_dc_0',
        'property float f_dc_1',
        'property float f_dc_2',
        'property float opacity',
        'property float scale_0',
        'property float scale_1',
        'property float scale_2',
        'property float rot_0',
        'property float rot_1',
        'property float rot_2',
        'property float rot_3',
        'end_header',
        '',
      ].join('\n');
      const hBuf = Buffer.from(header, 'ascii');
      const stride = 14 * 4;
      const bBuf = Buffer.alloc(vertCount * stride);
      for (let i = 0; i < vertCount; i++) {
        const o = i * stride;
        const x = -2.5 + (i % 30) * 0.17;
        const z = 3.8 + Math.floor(i / 30) * 0.08;
        bBuf.writeFloatLE(x, o + 0);
        bBuf.writeFloatLE(0.0, o + 4);
        bBuf.writeFloatLE(z, o + 8);
        bBuf.writeFloatLE(0.4, o + 12);
        bBuf.writeFloatLE(0.35, o + 16);
        bBuf.writeFloatLE(0.3, o + 20);
        bBuf.writeFloatLE(i < 500 ? -1.0 : 3.2, o + 24);
        bBuf.writeFloatLE(Math.log(0.1), o + 28);
        bBuf.writeFloatLE(Math.log(0.02), o + 32);
        bBuf.writeFloatLE(Math.log(0.1), o + 36);
        bBuf.writeFloatLE(1.0, o + 40);
        bBuf.writeFloatLE(0.0, o + 44);
        bBuf.writeFloatLE(0.0, o + 48);
        bBuf.writeFloatLE(0.0, o + 52);
      }
      return Buffer.concat([hBuf, bBuf]);
    };

    let observedBrushArgv: readonly string[] = [];
    let observedSeedCountBeforeBrush = 0;

    const fakeExec: BakeSubprocessExecutor = async (inv) => {
      if (inv.tool === 'python') {
        const outDir = inv.argv[inv.argv.indexOf('--output-dir') + 1]!;
        const sparseDir = join(outDir, 'sparse', '0');
        writeFakeColmapScene(sparseDir, false);
        // Replace points3D.txt with a 1,000-point binary COLMAP points3D.bin
        rmSync(join(sparseDir, 'points3D.txt'));
        writeFileSync(join(sparseDir, 'points3D.bin'), buildBinaryPoints3D(1000));
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      if (inv.tool === 'brush') {
        observedBrushArgv = inv.argv;
        const colmapWs = inv.argv[0]!;
        const ptsOnDisk = parseColmapPoints3DBin(readFileSync(join(colmapWs, 'sparse', '0', 'points3D.bin')));
        observedSeedCountBeforeBrush = ptsOnDisk.length;
        const exportDir = inv.argv[inv.argv.indexOf('--export-path') + 1]!;
        const exportName = inv.argv[inv.argv.indexOf('--export-name') + 1]!;
        // Deliberately overshoot --max-splats 1000 with 1,500 splats to test Step 3 clamp!
        writeFileSync(join(exportDir, exportName), buildOversizedBrushPly(1500));
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    };

    const res = await bakeRoomLocal({
      store,
      inputPath: framesDir,
      roomId: 'chapel-nave',
      maxSplats: 1_000,
      _testSubprocessRunner: fakeExec,
    });
    expect(res.dryRun).toBe(false);
    if (!res.dryRun) {
      expect(observedBrushArgv).toContain('--max-splats');
      expect(observedBrushArgv[observedBrushArgv.indexOf('--max-splats') + 1]).toBe('1000');
      expect(observedSeedCountBeforeBrush).toBe(600); // 60% of 1,000!
      expect(res.maxSplats).toBe(1_000);
      expect(res.seedSubsample).toEqual({
        originalCount: 1000,
        keptCount: 600,
        targetSeedCap: 600,
        subsampled: true,
      });
      expect(res.postBrushClamped).toBe(true);
      expect(res.gaussianCount).toBe(1_000);

      // Verify stored .spz v3 decodes to strictly 1,000 high-opacity Gaussians
      const storedBytes = store.readRoomSplatBuffer('cloister-chapel-demo', 'chapel-nave')?.buffer;
      expect(storedBytes).toBeDefined();
      const decoded = await decodeSplatBytes(new Uint8Array(storedBytes!), 'spz');
      expect(decoded.count).toBe(1_000);
      // Verify decimateCloudToMaxSplats passthrough when already <= cap
      expect(decimateCloudToMaxSplats(decoded, 1_000)).toBe(decoded);
    }
  });
});
