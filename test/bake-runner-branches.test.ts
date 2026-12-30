// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop

import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { delimiter, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BakeRunnerError,
  bakeRoomLocal,
  bakeTownLocal,
  resolveAllowedBinary,
  runBakeDoctor,
  validateAllowedBinaryPath,
  validateBakeInput,
  type BakeSubprocessExecutor,
} from '../src/server/bake-runner.js';
import { initCharterWorkspace } from '../src/server/project-init.js';
import { ProjectStore } from '../src/server/project-store.js';

type ProcessFixture = 'python-probe' | 'ffmpeg-probe' | 'brush-probe' | 'map' | 'brush' | 'slow';

function makeExecutableScript(dir: string, name: string, body: string, mode?: ProcessFixture): string {
  if (process.platform === 'win32' && mode) {
    // execFile/spawn cannot execute a shebang on Windows. Keep real pipes, exit codes and killing.
    const fixture = join(dir, 'bake-fixture.exe');
    if (!existsSync(fixture)) {
      const compiler = join(process.env.SystemRoot!, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe');
      execFileSync(compiler, ['/nologo', '/out:' + fixture, resolve('test/bake-fixture.cs')]);
    }
    const exe = join(dir, (name === 'python3' ? 'python' : name) + '.exe');
    copyFileSync(fixture, exe);
    writeFileSync(exe + '.mode', mode);
    return exe;
  }
  const full = join(dir, name);
  writeFileSync(full, `#!/bin/sh\n${body}\n`, 'utf8');
  chmodSync(full, 0o755);
  return full;
}

function buildMinimalValidPly(): Buffer {
  const verts: Array<[number, number, number]> = [];
  for (let z = 3.8; z <= 6.8; z += 0.5) {
    for (let x = -2.0; x <= 2.0; x += 0.5) {
      verts.push([x, 0.0, z]);
    }
  }
  const header = [
    'ply',
    'format binary_little_endian 1.0',
    `element vertex ${verts.length}`,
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
  const headerBuf = Buffer.from(header, 'ascii');
  const stride = 14 * 4;
  const body = Buffer.alloc(verts.length * stride);
  for (let i = 0; i < verts.length; i++) {
    const [x, y, z] = verts[i]!;
    let off = i * stride;
    body.writeFloatLE(x, off); off += 4;
    body.writeFloatLE(y, off); off += 4;
    body.writeFloatLE(z, off); off += 4;
    body.writeFloatLE(0.4, off); off += 4;
    body.writeFloatLE(0.4, off); off += 4;
    body.writeFloatLE(0.4, off); off += 4;
    body.writeFloatLE(3.5, off); off += 4;
    body.writeFloatLE(Math.log(0.14), off); off += 4;
    body.writeFloatLE(Math.log(0.03), off); off += 4;
    body.writeFloatLE(Math.log(0.14), off); off += 4;
    body.writeFloatLE(1.0, off); off += 4;
    body.writeFloatLE(0.0, off); off += 4;
    body.writeFloatLE(0.0, off); off += 4;
    body.writeFloatLE(0.0, off);
  }
  return Buffer.concat([headerBuf, body]);
}

function writeHealthyColmapTxt(sparseDir: string, pointCount = 40): void {
  mkdirSync(sparseDir, { recursive: true });
  writeFileSync(
    join(sparseDir, 'cameras.txt'),
    '# Camera list\n1 PINHOLE 1280 720 920 920 640 360\n',
    'utf8',
  );
  writeFileSync(
    join(sparseDir, 'images.txt'),
    [
      '# Image list',
      '1 1 0 0 0 0.0 1.65 0.0 1 frame_0000.png',
      '',
      '2 1 0 0 0 0.15 1.65 -0.8 1 frame_0001.png',
      '',
      '3 1 0 0 0 -0.2 1.65 -1.6 1 frame_0002.png',
      '',
    ].join('\n'),
    'utf8',
  );
  const pts: string[] = ['# Points3D'];
  for (let i = 0; i < pointCount; i++) {
    const x = -2.0 + (i % 8) * 0.5;
    const z = 3.8 + Math.floor(i / 8) * 0.6;
    pts.push(`${i + 1} ${x} 0.0 ${z} 150 145 140 0.2`);
  }
  writeFileSync(join(sparseDir, 'points3D.txt'), pts.join('\n') + '\n', 'utf8');
}

describe('bake-runner.ts — lifecycle, timeout, binary resolution & batch branch coverage', () => {
  const tempDirs: string[] = [];

  const mkTmp = (prefix: string): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const d of tempDirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('covers binary allowlist realpath rejection, PATH scanning fallback, and input validation edges', () => {
    const dir = mkTmp('cw-bake-bin-');

    // Symlink named "python" whose realpath basename is disallowed
    const badTarget = makeExecutableScript(dir, 'evil-tool.sh', 'echo hi');
    const badLink = join(dir, 'python');
    symlinkSync(badTarget, badLink);
    expect(() => validateAllowedBinaryPath('python', badLink)).toThrow(/failed strict allowlist check/);

    // PATH scan skips invalid directory entry named "python" and finds valid one in second dir
    const dirA = join(dir, 'pathA');
    const dirB = join(dir, 'pathB');
    mkdirSync(join(dirA, 'python'), { recursive: true }); // directory -> validateAllowedBinaryPath throws, scanner continues
    mkdirSync(dirB, { recursive: true });
    const goodPy = makeExecutableScript(dirB, 'python3', 'echo Python 3.12.0');
    const goodBrush = makeExecutableScript(dirB, 'brush', 'echo brush 0.3.0');
    const goodFfmpeg = makeExecutableScript(dirB, 'ffmpeg', 'echo ffmpeg 7.0');

    expect(resolveAllowedBinary('python', { env: { PATH: [dirA, dirB].join(delimiter) } })).toBe(goodPy);
    expect(resolveAllowedBinary('brush', { env: { CHARTER_BAKE_BRUSH: goodBrush } })).toBe(goodBrush);
    expect(resolveAllowedBinary('ffmpeg', { env: { Path: dirB } })).toBe(goodFfmpeg);
    expect(resolveAllowedBinary('ffmpeg', { env: {} })).toBeNull();

    // validateBakeInput: subdirectory inside framesDir is ignored; file with no extension throws
    const framesDir = join(dir, 'frames');
    mkdirSync(join(framesDir, 'nested-subdir'), { recursive: true });
    writeFileSync(join(framesDir, 'a.png'), Buffer.from([1, 2, 3]));
    writeFileSync(join(framesDir, 'b.jpg'), Buffer.from([4, 5, 6]));
    const validated = validateBakeInput(framesDir);
    expect(validated.kind).toBe('frames-dir');
    expect(validated.frameFiles).toHaveLength(2);

    const noExt = join(dir, 'README');
    writeFileSync(noExt, 'hello', 'utf8');
    expect(() => validateBakeInput(noExt)).toThrow(/\(none\)/);
  });

  it('covers runBakeDoctor probe variants, invalid overrides, and defaultSubprocessExecutor paths', async () => {
    const dir = mkTmp('cw-bake-doc-');
    const fakePy = makeExecutableScript(
      dir,
      'python3',
      'if [ "$1" = "--version" ]; then echo "Python 3.12.1" >&2; exit 0; fi; echo "not-json"; exit 0',
      'python-probe',
    );
    const fakeBrush = makeExecutableScript(dir, 'brush', 'exit 1', 'brush-probe');
    const fakeFfmpeg = makeExecutableScript(dir, 'ffmpeg', 'echo "ffmpeg version 7.1"', 'ffmpeg-probe');

    // Exercises real defaultSubprocessExecutor (execFileAsync) for both exit 0 and exit 1
    const report1 = await runBakeDoctor({
      pythonPath: fakePy,
      brushPath: fakeBrush,
      ffmpegPath: fakeFfmpeg,
      env: { PATH: dir },
    });
    expect(report1.ready).toBe(false);
    expect(report1.checks.python.version).toBe('Python 3.12.1');
    expect(report1.checks.mapAnythingApache.note).toContain('Could not parse');
    expect(report1.checks.brush.version).toBe('detected');
    expect(report1.checks.ffmpeg.version).toContain('ffmpeg');

    // Probe returns valid JSON with mapanything=true, cuda=false and mapanything=false
    const report2 = await runBakeDoctor({
      pythonPath: fakePy,
      brushPath: fakeBrush,
      ffmpegPath: fakeFfmpeg,
      _testSubprocessRunner: async (inv) => {
        if (inv.tool === 'python' && inv.argv[0] === '--version') {
          return { exitCode: 0, stdout: 'Python 3.12.0\n', stderr: '' };
        }
        if (inv.tool === 'python' && inv.argv[0] === '-c') {
          return { exitCode: 0, stdout: '{"mapanything":true,"cuda":false}\n', stderr: '' };
        }
        if (inv.tool === 'brush') {
          return { exitCode: 0, stdout: '', stderr: 'brush 0.3.2\n' };
        }
        return { exitCode: 1, stdout: '', stderr: 'fail' };
      },
    });
    expect(report2.ready).toBe(true);
    expect(report2.checks.mapAnythingApache.cudaAvailable).toBe(false);
    expect(report2.checks.mapAnythingApache.note).toContain('CUDA: no');
    expect(report2.checks.brush.version).toBe('brush 0.3.2');
    expect(report2.checks.ffmpeg.version).toBeNull();

    // Probe returns non-zero + invalid binary overrides (safeResolve catch path)
    const report3 = await runBakeDoctor({
      pythonPath: fakePy,
      brushPath: join(dir, 'nonexistent-brush'),
      env: { PATH: '' },
      _testSubprocessRunner: async (inv) => {
        if (inv.tool === 'python' && inv.argv[0] === '--version') {
          return { exitCode: 1, stdout: '', stderr: '' };
        }
        return { exitCode: 1, stdout: '', stderr: 'ModuleNotFoundError' };
      },
    });
    expect(report3.ready).toBe(false);
    expect(report3.checks.mapAnythingApache.note).toContain('Could not import mapanything');
    expect(report3.checks.brush.note).toBeDefined();
  });

  it('covers bakeRoomLocal timeouts, missing binaries, symlink rejections, points3D.txt subsampling, and project inference', async () => {
    const dir = mkTmp('cw-bake-edge-');
    const dataDir = join(dir, 'data');
    const init = await initCharterWorkspace({ targetDir: dataDir, demo: true, force: true });
    const store = new ProjectStore({ worldsDir: join(dataDir, 'worlds') });
    // Add a 'chapel-threshold' project with room 'chapel-nave' so listProjects().length > 1
    // and resolveTargetProject falls back to 'chapel-threshold' when projectId is omitted
    const demoProj = store.getProject(init.projectId)!;
    store.saveProject({ ...demoProj, id: 'chapel-threshold' });

    const framesDir = join(dir, 'frames');
    mkdirSync(framesDir, { recursive: true });
    writeFileSync(join(framesDir, 'f0.png'), Buffer.from([1, 2]));
    writeFileSync(join(framesDir, 'f1.png'), Buffer.from([3, 4]));

    const videoPath = join(dir, 'walk.mp4');
    writeFileSync(videoPath, Buffer.from([0, 0, 0, 24]));

    // Invalid timeoutMs
    await expect(
      bakeRoomLocal({ store, roomId: 'chapel-nave', inputPath: framesDir, timeoutMs: 500 }),
    ).rejects.toMatchObject({ code: 'BAKE_INVALID_TIMEOUT' });
    await expect(
      bakeRoomLocal({ store, roomId: 'chapel-nave', inputPath: framesDir, timeoutMs: 90_000_000 }),
    ).rejects.toMatchObject({ code: 'BAKE_INVALID_TIMEOUT' });

    // Missing python / brush / ffmpeg on PATH without _testSubprocessRunner
    const binDir = join(dir, 'bins');
    mkdirSync(binDir, { recursive: true });
    const stubPy = makeExecutableScript(binDir, 'python3', 'exit 0');
    const stubBrush = makeExecutableScript(binDir, 'brush', 'exit 0');
    const stubFfmpeg = makeExecutableScript(binDir, 'ffmpeg', 'exit 0');

    await expect(
      bakeRoomLocal({ store, roomId: 'chapel-nave', inputPath: framesDir, env: { PATH: '' } }),
    ).rejects.toMatchObject({ code: 'BAKE_MISSING_PYTHON' });
    await expect(
      bakeRoomLocal({ store, roomId: 'chapel-nave', inputPath: framesDir, pythonPath: stubPy, env: { PATH: '' } }),
    ).rejects.toMatchObject({ code: 'BAKE_MISSING_BRUSH' });
    await expect(
      bakeRoomLocal({
        store,
        roomId: 'chapel-nave',
        inputPath: videoPath,
        pythonPath: stubPy,
        brushPath: stubBrush,
        env: { PATH: '' },
      }),
    ).rejects.toMatchObject({ code: 'BAKE_MISSING_FFMPEG' });

    // Video ffmpeg probe timeout
    await expect(
      bakeRoomLocal({
        store,
        roomId: 'chapel-nave',
        inputPath: videoPath,
        timeoutMs: 2000,
        pythonPath: stubPy,
        brushPath: stubBrush,
        ffmpegPath: stubFfmpeg,
        _testSubprocessRunner: async () => ({ exitCode: 124, stdout: '', stderr: '', timedOut: true }),
      }),
    ).rejects.toMatchObject({ code: 'BAKE_SUBPROCESS_TIMEOUT' });

    // Video ffmpeg extract timeout (with Duration: 00:00:00 hitting fallback fps=2)
    await expect(
      bakeRoomLocal({
        store,
        roomId: 'chapel-nave',
        inputPath: videoPath,
        _testSubprocessRunner: async (inv) => {
          if (!inv.argv.includes('-vf')) {
            return { exitCode: 0, stdout: '', stderr: 'Duration: 00:00:00.00' };
          }
          return { exitCode: 124, stdout: '', stderr: '', timedOut: true };
        },
      }),
    ).rejects.toMatchObject({ code: 'BAKE_SUBPROCESS_TIMEOUT' });

    // MapAnything timeout
    await expect(
      bakeRoomLocal({
        store,
        roomId: 'chapel-nave',
        inputPath: framesDir,
        timeoutMs: 2000,
        _testSubprocessRunner: async () => ({ exitCode: 124, stdout: '', stderr: '', timedOut: true }),
      }),
    ).rejects.toMatchObject({ code: 'BAKE_SUBPROCESS_TIMEOUT' });

    // Brush timeout
    await expect(
      bakeRoomLocal({
        store,
        roomId: 'chapel-nave',
        inputPath: framesDir,
        timeoutMs: 2000,
        _testSubprocessRunner: async (inv) => {
          if (inv.tool === 'python') {
            writeHealthyColmapTxt(join(inv.cwd, 'sparse', '0'));
            return { exitCode: 0, stdout: 'ok', stderr: '' };
          }
          return { exitCode: 124, stdout: '', stderr: '', timedOut: true };
        },
      }),
    ).rejects.toMatchObject({ code: 'BAKE_SUBPROCESS_TIMEOUT' });

    // Symlink points3D.bin rejected by COLMAP health / symlink guard
    await expect(
      bakeRoomLocal({
        store,
        roomId: 'chapel-nave',
        inputPath: framesDir,
        maxSplats: 1000,
        _testSubprocessRunner: async (inv) => {
          const sparseDir = join(inv.cwd, 'sparse', '0');
          writeHealthyColmapTxt(sparseDir, 50);
          const realFile = join(inv.cwd, 'real.bin');
          writeFileSync(realFile, Buffer.alloc(8));
          symlinkSync(realFile, join(sparseDir, 'points3D.bin'));
          return { exitCode: 0, stdout: 'ok', stderr: '' };
        },
      }),
    ).rejects.toMatchObject({ code: 'COLMAP_SYMLINK_REJECTED' });

    // Symlink points3D.txt rejected by COLMAP health / symlink guard
    await expect(
      bakeRoomLocal({
        store,
        roomId: 'chapel-nave',
        inputPath: framesDir,
        maxSplats: 1000,
        _testSubprocessRunner: async (inv) => {
          const sparseDir = join(inv.cwd, 'sparse', '0');
          writeHealthyColmapTxt(sparseDir, 50);
          const targetTxt = join(inv.cwd, 'real_pts.txt');
          writeFileSync(targetTxt, '# Points3D\n', 'utf8');
          rmSync(join(sparseDir, 'points3D.txt'));
          symlinkSync(targetTxt, join(sparseDir, 'points3D.txt'));
          return { exitCode: 0, stdout: 'ok', stderr: '' };
        },
      }),
    ).rejects.toMatchObject({ code: 'COLMAP_SYMLINK_REJECTED' });

    // Symlink room.ply output rejected
    await expect(
      bakeRoomLocal({
        store,
        roomId: 'chapel-nave',
        inputPath: framesDir,
        _testSubprocessRunner: async (inv) => {
          if (inv.tool === 'python') {
            writeHealthyColmapTxt(join(inv.cwd, 'sparse', '0'));
            return { exitCode: 0, stdout: 'ok', stderr: '' };
          }
          const realPly = join(inv.cwd, 'real.ply');
          writeFileSync(realPly, buildMinimalValidPly());
          symlinkSync(realPly, inv.watchOutputPath!);
          return { exitCode: 0, stdout: 'ok', stderr: '' };
        },
      }),
    ).rejects.toMatchObject({ code: 'BAKE_SYMLINK_REJECTED' });

    // points3D.txt subsampling path (no points3D.bin, 2000 points > 600 seed cap)
    const progressMsgs: string[] = [];
    const subRes = await bakeRoomLocal({
      store,
      roomId: 'chapel-nave',
      inputPath: framesDir,
      maxSplats: 1000,
      onProgress: (m) => progressMsgs.push(m),
      _testSubprocessRunner: async (inv) => {
        if (inv.tool === 'python') {
          writeHealthyColmapTxt(join(inv.cwd, 'sparse', '0'), 800);
          return { exitCode: 0, stdout: 'ok', stderr: '' };
        }
        writeFileSync(inv.watchOutputPath!, buildMinimalValidPly());
        return { exitCode: 0, stdout: 'ok', stderr: '' };
      },
    });
    expect(subRes.dryRun).toBe(false);
    if (!subRes.dryRun) {
      expect(subRes.seedSubsample?.subsampled).toBe(true);
      expect(subRes.seedSubsample?.keptCount).toBe(600);
    }
    expect(progressMsgs.some((m) => m.includes('Subsampled COLMAP points3D seeds'))).toBe(true);
  });

  it('exercises real defaultSubprocessExecutor spawn + watchOutputPath polling and timeout termination', async () => {
    const dir = mkTmp('cw-bake-spawn-');
    const dataDir = join(dir, 'data');
    const init = await initCharterWorkspace({ targetDir: dataDir, demo: true, force: true });
    const store = new ProjectStore({ worldsDir: join(dataDir, 'worlds') });

    const framesDir = join(dir, 'frames');
    mkdirSync(framesDir, { recursive: true });
    writeFileSync(join(framesDir, 'f0.png'), Buffer.from([1, 2]));
    writeFileSync(join(framesDir, 'f1.png'), Buffer.from([3, 4]));

    const fixtureDir = join(dir, 'fixtures');
    writeHealthyColmapTxt(fixtureDir, 30);
    const samplePlyPath = join(dir, 'sample.ply');
    writeFileSync(samplePlyPath, buildMinimalValidPly());

    const binDir = join(dir, 'bins');
    mkdirSync(binDir, { recursive: true });

    // Real process for fake python that copies COLMAP txt files into $cwd/sparse/0
    const fakePy = makeExecutableScript(
      binDir,
      'python3',
      `mkdir -p sparse/0 && cp "${fixtureDir}/"* sparse/0/ && echo "mapanything ok"`,
      'map',
    );

    // Real process for fake brush that writes room.ply and waits 650ms so pollTimer fires
    const fakeBrush = makeExecutableScript(
      binDir,
      'brush',
      `cp "${samplePlyPath}" brush-out/room.ply && echo "brush stdout" && echo "brush stderr" >&2 && sleep 0.65`,
      'brush',
    );

    const progress: string[] = [];
    const liveRes = await bakeRoomLocal({
      store,
      projectId: init.projectId,
      roomId: 'chapel-nave',
      inputPath: framesDir,
      pythonPath: fakePy,
      brushPath: fakeBrush,
      onProgress: (m) => progress.push(m),
    });
    expect(liveRes.dryRun).toBe(false);
    expect(progress.some((m) => m.includes('Brush output growing'))).toBe(true);

    // Real timeout test on spawn (watchOutputPath) with timeoutMs: 1000
    const slowBrush = makeExecutableScript(binDir, 'brush_app', 'sleep 10', 'slow');
    await expect(
      bakeRoomLocal({
        store,
        projectId: init.projectId,
        roomId: 'chapel-nave',
        inputPath: framesDir,
        pythonPath: fakePy,
        brushPath: slowBrush,
        timeoutMs: 1000,
      }),
    ).rejects.toMatchObject({ code: 'BAKE_SUBPROCESS_TIMEOUT' });

    // Real timeout test on execFileAsync (python) with timeoutMs: 1000
    const slowPy = makeExecutableScript(binDir, 'python', 'sleep 10', 'slow');
    await expect(
      bakeRoomLocal({
        store,
        projectId: init.projectId,
        roomId: 'chapel-nave',
        inputPath: framesDir,
        pythonPath: slowPy,
        brushPath: fakeBrush,
        timeoutMs: 1000,
      }),
    ).rejects.toMatchObject({ code: 'BAKE_SUBPROCESS_TIMEOUT' });
  });

  it('covers bakeTownLocal dry-run, live batch success, and mixed error-code failure handling', async () => {
    const dir = mkTmp('cw-bake-town-');
    const dataDir = join(dir, 'data');
    const init = await initCharterWorkspace({ targetDir: dataDir, demo: true, force: true });
    const store = new ProjectStore({ worldsDir: join(dataDir, 'worlds') });

    const framesDir = join(dir, 'frames');
    mkdirSync(framesDir, { recursive: true });
    writeFileSync(join(framesDir, 'f0.png'), Buffer.from([1, 2]));
    writeFileSync(join(framesDir, 'f1.png'), Buffer.from([3, 4]));

    // Empty batch rejected
    await expect(
      bakeTownLocal({ store, projectId: init.projectId, rooms: [] }),
    ).rejects.toMatchObject({ code: 'BAKE_INVALID_INPUT_NAME' });

    // Dry-run batch with progress, maxSplats, timeoutMs
    const dryLogs: string[] = [];
    const drySummary = await bakeTownLocal({
      store,
      projectId: init.projectId,
      rooms: [{ roomId: 'chapel-nave', inputPath: framesDir }],
      dryRun: true,
      maxSplats: 20_000,
      timeoutMs: 60_000,
      onProgress: (m) => dryLogs.push(m),
    });
    expect(drySummary.dryRun).toBe(true);
    expect(drySummary.succeeded).toBe(1);
    expect(drySummary.failed).toBe(0);
    expect(drySummary.rooms[0]?.plannedSteps?.length).toBeGreaterThan(0);
    expect(dryLogs.some((m) => m.includes('dry-run'))).toBe(true);

    // Live batch: 1 succeeds, 1 throws BakeRunnerError (missing room), 1 throws plain Error, 1 throws object with code
    let callNum = 0;
    const exec: BakeSubprocessExecutor = async (inv) => {
      if (inv.tool === 'python') {
        callNum++;
        if (callNum === 2) {
          const coded = Object.assign(new Error('disk full'), { code: 'ENOSPC' });
          throw coded;
        }
        if (callNum === 3) {
          throw new Error('plain failure');
        }
        writeHealthyColmapTxt(join(inv.cwd, 'sparse', '0'), 20);
        return { exitCode: 0, stdout: 'ok', stderr: '' };
      }
      writeFileSync(inv.watchOutputPath!, buildMinimalValidPly());
      return { exitCode: 0, stdout: 'ok', stderr: '' };
    };

    const liveLogs: string[] = [];
    const liveSummary = await bakeTownLocal({
      store,
      projectId: init.projectId,
      rooms: [
        { roomId: 'chapel-nave', inputPath: framesDir },
        { roomId: 'nonexistent-room', inputPath: framesDir },
        { roomId: 'chapel-nave', inputPath: framesDir },
        { roomId: 'chapel-nave', inputPath: framesDir },
      ],
      onProgress: (m) => liveLogs.push(m),
      _testSubprocessRunner: exec,
    });
    expect(liveSummary.succeeded).toBe(1);
    expect(liveSummary.failed).toBe(3);
    expect(liveSummary.rooms[0]).toMatchObject({ ok: true, roomId: 'chapel-nave' });
    expect(liveSummary.rooms[1]).toMatchObject({ ok: false, errorCode: 'BAKE_ROOM_NOT_FOUND' });
    expect(liveSummary.rooms[2]).toMatchObject({ ok: false, errorCode: 'ENOSPC' });
    expect(liveSummary.rooms[3]).toMatchObject({ ok: false, errorCode: 'BAKE_ROOM_FAILED' });
    expect(liveLogs.some((m) => m.includes('[chapel-nave]'))).toBe(true);

    // Ensure BakeRunnerError instanceof check works cleanly
    expect(new BakeRunnerError('BAKE_ROOM_NOT_FOUND', 'msg', 'hint').code).toBe('BAKE_ROOM_NOT_FOUND');
  });
});
