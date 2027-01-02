// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/demo-init.test.ts
// PR 6C tests: isolated procedural MIT courtyard 3DGS + pure raw-RGB crypt anchor,
// CLI-only `charter-worlds init <dir> [--demo] [--force]`, and static player export.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { parseInitArgs, runCli } from '../src/server/cli.js';
import {
  DEMO_PROJECT_ID,
  ProjectInitError,
  STARTER_PROJECT_ID,
  buildInteractiveDemoAssets,
  initCharterWorkspace,
} from '../src/server/project-init.js';
import {
  generateDemoCourtyardSpz,
  generateDemoCryptSpz,
  generateDemoNaveSpz,
  generateSyntheticCourtyardSplatPly,
  generateSyntheticCryptAnchorJpeg,
  generateSyntheticCryptAnchorRgb,
} from '../src/server/demo-splats.js';
import { exportEnginePack } from '../src/server/engine-exporter.js';
import { ProjectStore } from '../src/server/project-store.js';
import { inferRoomAcousticProfile } from '../src/shared/player-state.js';
import { WalkWorldProjectSchema } from '../src/shared/schema.js';
import {
  decodePlySplat,
  decodeSplatBytes,
  generateSyntheticChapelSplatPly,
} from '../src/shared/splat-codec.js';
import { auditTownReachability } from '../src/shared/town-audit.js';
import { WALK_CELL_BLOCKED, decodeWalkGrid } from '../src/shared/walk-grid-runtime.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sha256(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('PR 6C Isolated Procedural MIT Demo Generators', () => {
  it('generates deterministic ~20k-25k thin-surfel courtyard & nave .spz v3 rooms distinct from sample .ply', async () => {
    const cyA = generateDemoCourtyardSpz(2026);
    const cyB = generateDemoCourtyardSpz(2026);
    expect(sha256(cyA.spz)).toBe(sha256(cyB.spz));
    expect(cyA.spz.byteLength).toBeLessThan(260_000);

    const decodedCy = await decodeSplatBytes(cyA.spz, 'spz');
    expect(decodedCy.format).toBe('spz');
    expect(decodedCy.originalCount).toBeGreaterThanOrEqual(20_000);
    expect(decodedCy.originalCount).toBeLessThanOrEqual(25_000);
    expect(decodedCy.count).toBe(decodedCy.originalCount);
    expect(decodedCy.boundsMax[0]).toBeGreaterThan(decodedCy.boundsMin[0]);
    expect(decodedCy.boundsMax[1]).toBeGreaterThan(decodedCy.boundsMin[1]);
    expect(decodedCy.boundsMax[2]).toBeGreaterThan(decodedCy.boundsMin[2]);

    const nvA = generateDemoNaveSpz(42);
    const nvB = generateDemoNaveSpz(42);
    expect(sha256(nvA.spz)).toBe(sha256(nvB.spz));
    expect(nvA.spz.byteLength).toBeLessThan(260_000);
    const decodedNv = await decodeSplatBytes(nvA.spz, 'spz');
    expect(decodedNv.format).toBe('spz');
    expect(decodedNv.originalCount).toBeGreaterThanOrEqual(20_000);
    expect(decodedNv.originalCount).toBeLessThanOrEqual(25_000);
    expect(sha256(cyA.spz)).not.toBe(sha256(nvA.spz));

    const crA = generateDemoCryptSpz(77);
    const crB = generateDemoCryptSpz(77);
    expect(sha256(crA.spz)).toBe(sha256(crB.spz));
    expect(crA.spz.byteLength).toBeLessThan(260_000);
    const decodedCr = await decodeSplatBytes(crA.spz, 'spz');
    expect(decodedCr.format).toBe('spz');
    expect(decodedCr.originalCount).toBeGreaterThanOrEqual(15_000);
    expect(decodedCr.originalCount).toBeLessThanOrEqual(25_000);
    expect(sha256(crA.spz)).not.toBe(sha256(nvA.spz));
    expect(sha256(crA.spz)).not.toBe(sha256(cyA.spz));

    // Legacy PLY wrapper stays deterministic and distinct from the small codec fixture
    const plyA = generateSyntheticCourtyardSplatPly(2026);
    const plyDecoded = decodePlySplat(plyA);
    expect(plyDecoded.originalCount).toBe(decodedCy.originalCount);
    const chapelFixturePly = generateSyntheticChapelSplatPly(42);
    expect(sha256(plyA)).not.toBe(sha256(chapelFixturePly));
  });

  it('generates deterministic pure raw-RGB Crypt Threshold JPEG <= 20 KB without SVG', async () => {
    const rgbA = generateSyntheticCryptAnchorRgb(1280, 720);
    const rgbB = generateSyntheticCryptAnchorRgb(1280, 720);
    expect(rgbA.byteLength).toBe(1280 * 720 * 3);
    expect(sha256(rgbA)).toBe(sha256(rgbB));

    const jpgA = await generateSyntheticCryptAnchorJpeg(20_000);
    const jpgB = await generateSyntheticCryptAnchorJpeg(20_000);
    expect(jpgA.sha256).toBe(jpgB.sha256);
    expect(jpgA.buffer.byteLength).toBeGreaterThan(1000);
    expect(jpgA.buffer.byteLength).toBeLessThanOrEqual(20_000);
    expect(jpgA.payload.width).toBe(1280);
    expect(jpgA.payload.height).toBe(720);
    expect(jpgA.payload.mimeType).toBe('image/jpeg');
  });

  it('keeps demo-splats.ts strictly excluded from dist/player/ and project-init strictly CLI-only', () => {
    const playerMainSrc = readFileSync(resolve(process.cwd(), 'src/player/main.ts'), 'utf8');
    const studioServerSrc = readFileSync(resolve(process.cwd(), 'src/server/studio-server.ts'), 'utf8');
    expect(playerMainSrc).not.toContain('demo-splats');
    expect(studioServerSrc).not.toContain('project-init');
    expect(studioServerSrc).not.toContain('initCharterWorkspace');

    const assetsDir = resolve(process.cwd(), 'dist/player/assets');
    const mainJs = readdirSync(assetsDir).find((f) => f.startsWith('index-') && f.endsWith('.js'));
    expect(mainJs).toBeDefined();
    const rawBuf = readFileSync(join(assetsDir, mainJs!));
    const builtText = rawBuf.toString('utf8');
    expect(builtText).not.toContain('generateSyntheticCourtyardSplatPly');
    expect(builtText).not.toContain('Cloister Courtyard');
    const gzBytes = gzipSync(rawBuf, { level: 9 }).byteLength;
    expect(gzBytes).toBeLessThanOrEqual(30 * 1024);
  });
});

describe('PR 6C CLI-Only initCharterWorkspace & 3-Room MIT Demo Reachability', () => {
  it('builds a solvable 3-room MIT demo with open-air, stone-hall, and crypt acoustics', async () => {
    const { project } = await buildInteractiveDemoAssets();
    expect(project.id).toBe(DEMO_PROJECT_ID);
    expect(project.rooms).toHaveLength(3);
    expect(project.startingRoomId).toBe('cloister-courtyard');

    const courtyard = project.rooms.find((r) => r.id === 'cloister-courtyard')!;
    const nave = project.rooms.find((r) => r.id === 'chapel-nave')!;
    const crypt = project.rooms.find((r) => r.id === 'crypt-threshold')!;

    expect(inferRoomAcousticProfile(courtyard)).toBe('open-air');
    expect(inferRoomAcousticProfile(nave)).toBe('stone-hall');
    expect(inferRoomAcousticProfile(crypt)).toBe('crypt');

    expect(courtyard.neural.bakedSplat?.format).toBe('spz');
    expect(nave.neural.bakedSplat?.format).toBe('spz');
    expect(crypt.neural.bakedSplat?.format).toBe('spz');
    expect(courtyard.neural.bakedSplat?.provenance.license).toBe('MIT');
    expect(nave.neural.bakedSplat?.provenance.license).toBe('MIT');
    expect(crypt.neural.bakedSplat?.provenance.license).toBe('MIT');
    expect(crypt.neural.bakedSplat?.relativePath).toBe('splats/crypt-threshold.spz');
    expect(crypt.neural.bakedSplat?.walkGrid?.reachableCellCount).toBeGreaterThan(0);
    expect(crypt.neural.bakedSplat?.portalAnchors?.['nave--crypt']).toBeDefined();
    expect(crypt.neural.bakedSplat?.hotspotAnchors?.['sealed-reliquary']).toBeDefined();
    expect(crypt.neural.canonicalAnchor?.provenance.license).toBe('MIT');
    expect(crypt.neural.canonicalAnchor?.byteLength).toBeLessThanOrEqual(20_000);

    const audit = auditTownReachability(project);
    expect(audit.solvable).toBe(true);
    expect(audit.discoverableCount).toBe(3);
    expect(audit.reachableRoomIds).toEqual(['chapel-nave', 'cloister-courtyard', 'crypt-threshold']);
    expect(audit.findings.filter((f) => f.severity === 'error')).toHaveLength(0);
    expect(audit.findings.filter((f) => f.severity === 'warning')).toHaveLength(0);
    expect(audit.findings.filter((f) => f.code === 'ORPHAN_HOTSPOT_ANCHOR')).toHaveLength(0);
  });

  it('refuses to overwrite existing project JSON or .walkworld.json unless --force is passed', async () => {
    const dir = makeTempDir('cw-init-unit-');
    const first = await initCharterWorkspace({ targetDir: dir, demo: true });
    expect(first.mode).toBe('demo');
    expect(first.projectId).toBe(DEMO_PROJECT_ID);
    expect(first.solvable).toBe(true);
    expect(first.splatCount).toBe(3);
    expect(first.filesWritten).toHaveLength(5);

    const engineOutDir = makeTempDir('cw-init-engine-');
    const store = new ProjectStore({ worldsDir: join(dir, 'worlds') });
    const exported = await exportEnginePack(store, DEMO_PROJECT_ID, {
      target: 'gltf',
      outDir: engineOutDir,
      commercialOnly: true,
    });
    expect(exported.bakedRoomCount).toBe(3);
    const exportedCrypt = exported.manifest.rooms.find((r) => r.id === 'crypt-threshold');
    expect(exportedCrypt?.hotspots.some((h) => h.interactableId === 'sealed-reliquary')).toBe(true);
    expect(exportedCrypt?.portals.some((p) => p.exitId === 'nave--crypt')).toBe(true);

    await expect(initCharterWorkspace({ targetDir: dir, demo: true })).rejects.toThrow(
      ProjectInitError,
    );

    const overwritten = await initCharterWorkspace({ targetDir: dir, demo: true, force: true });
    expect(overwritten.projectId).toBe(DEMO_PROJECT_ID);

    // Also guard against overwriting an existing loose .walkworld.json
    const walkworldDir = makeTempDir('cw-init-ww-');
    writeFileSync(join(walkworldDir, 'custom.walkworld.json'), '{"id":"legacy"}\n', 'utf8');
    await expect(initCharterWorkspace({ targetDir: walkworldDir, demo: false })).rejects.toThrow(
      /Refusing to overwrite/,
    );
    const starter = await initCharterWorkspace({
      targetDir: walkworldDir,
      demo: false,
      force: true,
    });
    expect(starter.mode).toBe('starter');
    expect(starter.projectId).toBe(STARTER_PROJECT_ID);
    expect(starter.roomCount).toBe(1);
    expect(starter.solvable).toBe(true);
  });
});

describe('PR 6C CLI Parser, In-Process runCli, and Real dist/server/cli.js Boundary', () => {
  it('validates parseInitArgs errors and runs in-process init + export player cleanly', async () => {
    expect(parseInitArgs(['play', 'foo'])).toBeNull();
    expect(() => parseInitArgs(['init'])).toThrow(/requires a target <dir>/);
    expect(() => parseInitArgs(['init', './foo', '--bogus'])).toThrow(/Unknown init flag/);

    const parsed = parseInitArgs(['init', './my-demo', '--demo', '--force', '--debug']);
    expect(parsed?.demo).toBe(true);
    expect(parsed?.force).toBe(true);

    const dir = makeTempDir('cw-init-inproc-');
    const outDir = makeTempDir('cw-init-export-inproc-');
    await runCli(['init', '--help']);
    await runCli(['init', dir, '--demo']);
    await expect(runCli(['init', dir, '--demo'])).rejects.toThrow(/Refusing to overwrite/);
    await runCli(['init', dir, '--demo', '--force']);
    // Ergonomic export passing initialized directory directly (no internal ID required)
    await runCli(['export', 'player', dir, '--out', outDir, '--commercial-only']);
    expect(existsSync(join(outDir, 'index.html'))).toBe(true);
    expect(existsSync(join(outDir, 'project.charter.json'))).toBe(true);
    expect(existsSync(join(outDir, 'splats/cloister-courtyard.spz'))).toBe(true);
    expect(existsSync(join(outDir, 'splats/chapel-nave.spz'))).toBe(true);
    expect(existsSync(join(outDir, 'splats/crypt-threshold.spz'))).toBe(true);
    expect(existsSync(join(outDir, 'anchors/crypt-threshold.jpg'))).toBe(true);
  });

  it('executes built dist/server/cli.js init --demo, enforces overwrite guard, and exports commercial-only static demo', () => {
    const cliPath = resolve(process.cwd(), 'dist/server/cli.js');
    const demoDir = makeTempDir('cw-init-cli-');
    const outDir = makeTempDir('cw-export-cli-');

    const initStdout = execFileSync(
      process.execPath,
      [cliPath, 'init', demoDir, '--demo', '--json'],
      {
        encoding: 'utf8',
      },
    );
    const initJson = JSON.parse(initStdout.trim()) as {
      action: string;
      projectId: string;
      roomCount: number;
      solvable: boolean;
      nextCommands: { play: string; exportPlayer: string };
    };
    expect(initJson.action).toBe('init');
    expect(initJson.projectId).toBe(DEMO_PROJECT_ID);
    expect(initJson.roomCount).toBe(3);
    expect(initJson.solvable).toBe(true);
    expect(initJson.nextCommands.exportPlayer).toContain(DEMO_PROJECT_ID);

    // Refuses overwrite without --force (exit 1)
    let exitCode = 0;
    let errText = '';
    try {
      execFileSync(process.execPath, [cliPath, 'init', demoDir, '--demo'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      const e = err as { status?: number; stderr?: string };
      exitCode = e.status ?? 0;
      errText = String(e.stderr ?? '');
    }
    expect(exitCode).toBe(1);
    expect(errText).toContain('INIT_TARGET_EXISTS');

    // Succeeds with --force
    execFileSync(process.execPath, [cliPath, 'init', demoDir, '--demo', '--force'], {
      encoding: 'utf8',
    });

    // Exact GitHub Pages workflow export command
    const exportStdout = execFileSync(
      process.execPath,
      [
        cliPath,
        'export',
        'player',
        DEMO_PROJECT_ID,
        '--data-dir',
        demoDir,
        '--out',
        outDir,
        '--commercial-only',
      ],
      { encoding: 'utf8' },
    );
    const exportJson = JSON.parse(exportStdout.trim()) as {
      action: string;
      projectId: string;
      commercialOnly: boolean;
      omittedAssets: unknown[];
    };
    expect(exportJson.action).toBe('export-player');
    expect(exportJson.projectId).toBe(DEMO_PROJECT_ID);
    expect(exportJson.commercialOnly).toBe(true);
    expect(exportJson.omittedAssets).toEqual([]);

    const html = readFileSync(join(outDir, 'index.html'), 'utf8');
    expect(html).toContain('Content-Security-Policy');
    expect(existsSync(join(outDir, 'project.charter.json'))).toBe(true);
    expect(existsSync(join(outDir, 'splats/cloister-courtyard.spz'))).toBe(true);
    expect(existsSync(join(outDir, 'splats/chapel-nave.spz'))).toBe(true);
    expect(existsSync(join(outDir, 'splats/crypt-threshold.spz'))).toBe(true);
    expect(existsSync(join(outDir, 'anchors/crypt-threshold.jpg'))).toBe(true);
  });

  it('scaffolds solvable multi-genre starter workspaces and --town layout via real dist/server/cli.js', async () => {
    const cliPath = resolve(process.cwd(), 'dist/server/cli.js');
    const genres = ['gothic', 'frontier', 'scifi', 'noir'] as const;

    for (const genre of genres) {
      const dir = makeTempDir(`cw-init-genre-${genre}-`);
      const stdout = execFileSync(
        process.execPath,
        [cliPath, 'init', dir, '--genre', genre, '--json'],
        { encoding: 'utf8' },
      );
      const result = JSON.parse(stdout.trim()) as {
        action: string;
        projectJsonPath: string;
        roomCount: number;
        solvable: boolean;
      };
      expect(result.action).toBe('init');
      expect(result.solvable).toBe(true);
      expect(result.roomCount).toBeGreaterThanOrEqual(1);

      const raw = JSON.parse(readFileSync(result.projectJsonPath, 'utf8'));
      const parsed = WalkWorldProjectSchema.safeParse(raw);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        const audit = auditTownReachability(parsed.data);
        expect(audit.solvable).toBe(true);
        expect(audit.findings.filter((f) => f.severity === 'error')).toHaveLength(0);
      }
    }

    const expectedTownRoomsByGenre: Record<(typeof genres)[number], readonly string[]> = {
      gothic: ['cloister-square', 'belfry-chapel', 'ossuary-scriptorium'],
      frontier: ['market-square', 'anchor-inn', 'clockmaker-workshop'],
      scifi: ['docking-concourse', 'hydroponics-bay', 'comms-relay'],
      noir: ['rainline-alley', 'precinct-office', 'late-night-diner'],
    };

    for (const genre of genres) {
      const townDir = makeTempDir(`cw-init-genre-${genre}-town-`);
      const townStdout = execFileSync(
        process.execPath,
        [cliPath, 'init', townDir, '--genre', genre, '--town', '--json'],
        { encoding: 'utf8' },
      );
      const townResult = JSON.parse(townStdout.trim()) as {
        action: string;
        projectId: string;
        projectJsonPath: string;
        roomCount: number;
        splatCount: number;
        discoverableCount: number;
        solvable: boolean;
      };
      expect(townResult.action).toBe('init');
      expect(townResult.solvable).toBe(true);
      expect(townResult.roomCount).toBe(3);
      expect(townResult.splatCount).toBe(3);
      expect(townResult.discoverableCount).toBe(3);

      const townRaw = JSON.parse(readFileSync(townResult.projectJsonPath, 'utf8'));
      const townParsed = WalkWorldProjectSchema.safeParse(townRaw);
      expect(townParsed.success).toBe(true);
      if (townParsed.success) {
        const project = townParsed.data;
        expect(project.rooms.map((r) => r.id)).toEqual(expectedTownRoomsByGenre[genre]);
        expect(project.startingRoomId).toBe(expectedTownRoomsByGenre[genre][0]);

        for (const room of project.rooms) {
          const splat = room.neural.bakedSplat;
          expect(splat).toBeDefined();
          expect(splat?.format).toBe('spz');
          expect(splat?.relativePath).toBe(`splats/${room.id}.spz`);
          expect(splat?.provenance.license).toBe('MIT');
          expect(splat?.provenance.commercialUseAllowed).toBe(true);
          expect(splat?.walkGrid).toBeDefined();

          // [9c02457b] Every authored NPC has a 3D occupantAnchor & every interactable has inspectText + setsFlag
          for (const occ of room.occupants) {
            expect(splat?.occupantAnchors?.[occ.id]).toBeDefined();
          }
          for (const ia of room.interactables) {
            expect(ia.inspectText?.trim().length).toBeGreaterThan(0);
            expect(ia.setsFlag?.trim().length).toBeGreaterThan(0);
          }

          const splatPath = join(townDir, 'worlds', project.id, splat!.relativePath);
          expect(existsSync(splatPath)).toBe(true);
          const splatBytes = readFileSync(splatPath);
          expect(splatBytes.byteLength).toBe(splat!.byteLength);
          expect(sha256(splatBytes)).toBe(splat!.sha256);

          const decoded = await decodeSplatBytes(splatBytes, 'spz');
          expect(decoded.format).toBe('spz');
          expect(decoded.originalCount).toBe(splat!.gaussianCount);

          const grid = decodeWalkGrid(splat!.walkGrid!);
          let walkableCells = 0;
          for (let i = 0; i < grid.cells.length; i++) {
            if (grid.cells[i] !== WALK_CELL_BLOCKED) walkableCells++;
          }
          expect(walkableCells).toBeGreaterThan(100);
        }

        const townAudit = auditTownReachability(project);
        expect(townAudit.solvable).toBe(true);
        expect(townAudit.reachableRoomIds).toHaveLength(3);
        expect(townAudit.discoverableCount).toBe(3);
        expect(townAudit.findings.filter((f) => f.severity === 'error')).toHaveLength(0);
        expect(townAudit.findings.filter((f) => f.code === 'ORPHAN_HOTSPOT_ANCHOR')).toHaveLength(0);
        expect(townAudit.findings.filter((f) => f.code === 'ORPHAN_OCCUPANT_ANCHOR')).toHaveLength(0);
        expect(townAudit.findings.filter((f) => f.code === 'OCCUPANT_BLOCKS_WALKGRID_PATH')).toHaveLength(0);

        // [9c02457b] Verify engine export preserves all anchored NPCs from starter town
        const engineOut = makeTempDir(`cw-init-genre-${genre}-gltf-`);
        const townStore = new ProjectStore({ worldsDir: join(townDir, 'worlds') });
        const exported = await exportEnginePack(townStore, project.id, {
          target: 'gltf',
          outDir: engineOut,
          commercialOnly: true,
        });
        const totalAuthoredOccupants = project.rooms.reduce((sum, r) => sum + r.occupants.length, 0);
        const totalExportedOccupants = exported.manifest.rooms.reduce(
          (sum, r) => sum + r.occupants.length,
          0,
        );
        expect(totalAuthoredOccupants).toBeGreaterThanOrEqual(2);
        expect(totalExportedOccupants).toBe(totalAuthoredOccupants);
      }
    }
  });
});
