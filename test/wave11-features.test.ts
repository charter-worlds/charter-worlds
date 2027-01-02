// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/wave11-features.test.ts
// Comprehensive real-boundary in-process suite exercising Wave 11 features across
// sprite-codec, tar-bundle, cli, studio-server, stage-relay, player-exporter, path-guard,
// bake-runner, project-init, prompt-compiler, schema, standee-math, player-state, and foley-synth.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { LocalFoleySynth } from '../src/client/foley-synth.js';
import {
  bakeRoomLocal,
  bakeTownLocal,
  type SubprocessInvocation,
} from '../src/server/bake-runner.js';
import {
  CliExitError,
  parseAuditArgs,
  parseBakeArgs,
  parseBakeVoicesArgs,
  parseBundleArgs,
  parseDoctorArgs,
  parseExportArgs,
  parseImportSpriteArgs,
  parseInitArgs,
  parseInspectArgs,
  parsePlayArgs,
  runCli,
} from '../src/server/cli.js';
import { logServerEvent, redactSecrets, shouldLogAtLevel } from '../src/server/path-guard.js';
import { startPlayerServer, type PlayerServerInstance } from '../src/server/player-exporter.js';
import {
  INIT_GENRES,
  ProjectInitError,
  initCharterWorkspace,
  isInitGenreKey,
} from '../src/server/project-init.js';
import { ProjectStore } from '../src/server/project-store.js';
import {
  SPRITE_UPLOAD_MAX_BYTES,
  SpriteCodecError,
  frameCountForStandeeKind,
  sortDirectionalFramePaths,
  stitchTurnaroundFramesToPng,
  stitchTurnaroundFramesToStrip,
} from '../src/server/sprite-codec.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import {
  TarBundleError,
  auditProjectWorkspace,
  enumerateDeclaredProjectAssets,
  isNonCommercialAsset,
} from '../src/server/tar-bundle.js';
import { bakeProjectVoices } from '../src/server/voice-baker.js';
import {
  ACOUSTIC_PROFILE_SPECS,
  DESKTOP_MAX_CANVAS_PIXELS,
  MOBILE_MAX_CANVAS_PIXELS,
  computeOverlayPinOpacity,
  getSplatQualityGuidance,
  inferRoomAcousticProfile,
} from '../src/shared/player-state.js';
import {
  clampMaxPortalClauses,
  compileRoomSeed,
  lintRoomSeed,
  prioritizeRoomExits,
} from '../src/shared/prompt-compiler.js';
import {
  STARTER_TOWN_TEMPLATES,
  createBlankRoomProject,
  createStarterTownProject,
  selectStarterTownTemplateForGenre,
  type WalkWorldProject,
} from '../src/shared/schema.js';
import {
  computeStandeeSplitDepth,
  selectStandeeDirectionLayer,
} from '../src/shared/standee-math.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'fixtures/chapel-threshold.json');

const tempDirs: string[] = [];
const runningStudios: StudioServerInstance[] = [];
const runningPlayers: PlayerServerInstance[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function makeRgbaPng(
  width: number,
  height: number,
  color: { r: number; g: number; b: number; alpha: number } = { r: 210, g: 120, b: 60, alpha: 1 },
): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: color,
    },
  })
    .png()
    .toBuffer();
}

async function captureConsole<T>(
  fn: () => Promise<T>,
): Promise<{ result: T; stdout: string[]; stderr: string[] }> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    stdout.push(args.map((a) => String(a)).join(' '));
  });
  const errSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    stderr.push(args.map((a) => String(a)).join(' '));
  });
  try {
    const result = await fn();
    return { result, stdout, stderr };
  } finally {
    logSpy.mockRestore();
    errSpy.mockRestore();
  }
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (runningStudios.length > 0) {
    await runningStudios.pop()!.close();
  }
  while (runningPlayers.length > 0) {
    await runningPlayers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Wave 11 — sprite-codec directional sorting & frame stitching', () => {
  it('sorts 8-direction and 4-direction compass tokens clockwise and falls back cleanly', () => {
    const eightScrambled = [
      '/frames/warden_sw.png',
      '/frames/warden_east.png',
      '/frames/warden_north.png',
      '/frames/warden_nw.png',
      '/frames/warden_south.png',
      '/frames/warden_ne.png',
      '/frames/warden_west.png',
      '/frames/warden_se.png',
    ];
    expect(sortDirectionalFramePaths(eightScrambled)).toEqual([
      '/frames/warden_north.png',
      '/frames/warden_ne.png',
      '/frames/warden_east.png',
      '/frames/warden_se.png',
      '/frames/warden_south.png',
      '/frames/warden_sw.png',
      '/frames/warden_west.png',
      '/frames/warden_nw.png',
    ]);

    const fourAliases = ['hero-left.png', 'hero-back.png', 'hero-front.png', 'hero-right.png'];
    expect(sortDirectionalFramePaths(fourAliases)).toEqual([
      'hero-front.png',
      'hero-right.png',
      'hero-back.png',
      'hero-left.png',
    ]);

    // Duplicate compass ranks fall back to deterministic basename/path sort
    const dupCompass = ['/b/guard_n.png', '/a/guard_n.png', '/c/guard_s.png'];
    expect(sortDirectionalFramePaths(dupCompass)).toEqual([
      '/a/guard_n.png',
      '/b/guard_n.png',
      '/c/guard_s.png',
    ]);

    // Unrecognized tokens fall back to lexicographical basename order
    expect(sortDirectionalFramePaths(['frame_03.png', 'frame_01.png', 'frame_02.png'])).toEqual([
      'frame_01.png',
      'frame_02.png',
      'frame_03.png',
    ]);
    expect(sortDirectionalFramePaths([])).toEqual([]);
  });

  it('stitches 1, 3, 4, and 8 real sharp RGBA PNG buffers into bottom-aligned strips and WebP', async () => {
    const f1 = await makeRgbaPng(40, 64, { r: 220, g: 80, b: 60, alpha: 1 });
    const f2 = await makeRgbaPng(48, 80, { r: 60, g: 190, b: 80, alpha: 1 });
    const f3 = await makeRgbaPng(36, 72, { r: 70, g: 110, b: 220, alpha: 1 });
    const f4 = await makeRgbaPng(44, 76, { r: 210, g: 190, b: 50, alpha: 1 });

    const single = await stitchTurnaroundFramesToPng([f1]);
    expect(single.kind).toBe('cutout-1dir');
    expect(single.frameCount).toBe(1);
    expect(single.widthPx).toBe(single.cellWidthPx);

    const prop3 = await stitchTurnaroundFramesToStrip([f1, f2, f3]);
    expect(prop3.kind).toBe('prop-strip');
    expect(prop3.frameCount).toBe(3);
    expect(prop3.widthPx % 3).toBe(0);
    expect(prop3.premultipliedAlpha).toBe(false);
    expect(prop3.byteLength).toBeLessThanOrEqual(131_072);

    const turn4 = await stitchTurnaroundFramesToStrip([f1, f2, f3, f4]);
    expect(turn4.kind).toBe('turnaround-4dir');
    expect(turn4.frameCount).toBe(4);
    expect(turn4.widthPx % 4).toBe(0);

    const turn8 = await stitchTurnaroundFramesToStrip([f1, f2, f3, f4, f1, f2, f3, f4]);
    expect(turn8.kind).toBe('turnaround-8dir');
    expect(turn8.frameCount).toBe(8);
    expect(turn8.widthPx % 8).toBe(0);
  });

  it('rejects invalid frame counts, malformed buffers, oversized uploads, and dimension overflows', async () => {
    const valid = await makeRgbaPng(32, 48);

    expect(() => frameCountForStandeeKind('prop-strip', 0)).toThrow(SpriteCodecError);
    expect(() => frameCountForStandeeKind('prop-strip', 9)).toThrow(SpriteCodecError);
    expect(() => frameCountForStandeeKind('prop-strip', 2.5)).toThrow(SpriteCodecError);

    await expect(stitchTurnaroundFramesToPng([])).rejects.toMatchObject({
      code: 'INVALID_SPRITE',
    });
    await expect(
      stitchTurnaroundFramesToPng(Array.from({ length: 9 }, () => valid)),
    ).rejects.toMatchObject({ code: 'INVALID_SPRITE' });
    await expect(
      stitchTurnaroundFramesToPng([valid, valid], { kind: 'turnaround-4dir' }),
    ).rejects.toMatchObject({ code: 'INVALID_SPRITE' });
    await expect(stitchTurnaroundFramesToPng([Buffer.alloc(4)])).rejects.toMatchObject({
      code: 'INVALID_SPRITE',
    });
    await expect(
      stitchTurnaroundFramesToPng([Buffer.alloc(SPRITE_UPLOAD_MAX_BYTES + 1)]),
    ).rejects.toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
    await expect(
      stitchTurnaroundFramesToPng([Buffer.from('not-a-valid-image-payload-12345')]),
    ).rejects.toMatchObject({ code: 'INVALID_SPRITE' });

    const tooWidePng = await makeRgbaPng(4100, 16);
    await expect(stitchTurnaroundFramesToPng([tooWidePng])).rejects.toMatchObject({
      code: 'DIMENSIONS_EXCEEDED',
    });
  });
});

describe('Wave 11 — tar-bundle workspace integrity & SPDX audit', () => {
  it('classifies non-commercial assets accurately', () => {
    expect(isNonCommercialAsset({ license: 'MIT', commercialUseAllowed: true })).toBe(false);
    expect(isNonCommercialAsset({ license: 'Apache-2.0', commercialUseAllowed: true })).toBe(false);
    expect(isNonCommercialAsset({ license: 'CC-BY-NC-SA-4.0', commercialUseAllowed: true })).toBe(
      true,
    );
    expect(isNonCommercialAsset({ license: 'NOASSERTION', commercialUseAllowed: true })).toBe(true);
    expect(isNonCommercialAsset({ license: 'MIT', commercialUseAllowed: false })).toBe(true);
  });

  it('audits clean, missing, corrupt, non-commercial, and --strict workspaces across all asset kinds', async () => {
    const dir = makeTempDir('cw-audit-ws-');
    const initRes = await initCharterWorkspace({ targetDir: dir, demo: true, living: true });
    const store = new ProjectStore({ worldsDir: join(dir, 'worlds') });

    // Bake synthetic voices so voices/* are also enumerated and audited
    await bakeProjectVoices(store, initRes.projectId, {
      backend: 'synthetic',
      format: 'wav',
      voiceLicense: 'MIT',
    });

    const project = store.getProject(initRes.projectId)!;
    const declared = enumerateDeclaredProjectAssets(project);
    const kinds = new Set(declared.map((a) => a.kind));
    expect(kinds.has('anchor')).toBe(true);
    expect(kinds.has('splat')).toBe(true);
    expect(kinds.has('sprite')).toBe(true);
    expect(kinds.has('voice')).toBe(true);

    // 1. Clean workspace passes standard + commercialOnly
    const cleanAudit = auditProjectWorkspace(store, initRes.projectId, { commercialOnly: true });
    expect(cleanAudit.ok).toBe(true);
    expect(cleanAudit.solvable).toBe(true);
    expect(cleanAudit.commercialReady).toBe(true);
    expect(cleanAudit.missingAssets).toHaveLength(0);
    expect(cleanAudit.corruptAssets).toHaveLength(0);
    expect(cleanAudit.declaredAssetCount).toBe(declared.length);

    // 2. Non-existent project throws PROJECT_NOT_FOUND
    expect(() => auditProjectWorkspace(store, 'does-not-exist')).toThrow(TarBundleError);

    // 3. Corrupt SHA-256 + byteLength mismatch on an anchor file
    const anchorAsset = declared.find((a) => a.kind === 'anchor')!;
    const anchorDiskPath = join(dir, 'worlds', initRes.projectId, anchorAsset.path);
    const originalAnchorBytes = readFileSync(anchorDiskPath);
    writeFileSync(anchorDiskPath, Buffer.concat([originalAnchorBytes, Buffer.from([0xaa, 0xbb])]));

    const corruptAudit = auditProjectWorkspace(store, initRes.projectId);
    expect(corruptAudit.ok).toBe(false);
    expect(corruptAudit.corruptAssets).toHaveLength(1);
    expect(corruptAudit.corruptAssets[0]?.reason).toContain('byteLength mismatch');
    expect(corruptAudit.corruptAssets[0]?.reason).toContain('sha256 mismatch');

    // Restore anchor & delete a sprite file to verify missingAssets detection
    writeFileSync(anchorDiskPath, originalAnchorBytes);
    const spriteAsset = declared.find((a) => a.kind === 'sprite')!;
    const spriteDiskPath = join(dir, 'worlds', initRes.projectId, spriteAsset.path);
    const originalSpriteBytes = readFileSync(spriteDiskPath);
    unlinkSync(spriteDiskPath);

    const missingAudit = auditProjectWorkspace(store, initRes.projectId);
    expect(missingAudit.ok).toBe(false);
    expect(missingAudit.missingAssets.some((m) => m.path === spriteAsset.path)).toBe(true);
    writeFileSync(spriteDiskPath, originalSpriteBytes);

    // 4. Mark an anchor as CC-BY-NC-SA-4.0 -> commercialOnly fails, non-commercialOnly passes
    const ncProj = structuredClone(store.getProject(initRes.projectId)!) as WalkWorldProject;
    const cryptRoom = ncProj.rooms.find((r) => r.neural.canonicalAnchor);
    expect(cryptRoom?.neural.canonicalAnchor).toBeDefined();
    cryptRoom!.neural.canonicalAnchor!.provenance.license = 'CC-BY-NC-SA-4.0';
    cryptRoom!.neural.canonicalAnchor!.provenance.commercialUseAllowed = false;
    store.saveProject(ncProj);

    const ncDefault = auditProjectWorkspace(store, initRes.projectId, { commercialOnly: false });
    expect(ncDefault.commercialReady).toBe(false);
    expect(ncDefault.nonCommercialAssets.length).toBeGreaterThan(0);
    expect(ncDefault.ok).toBe(true);

    const ncStrictCommercial = auditProjectWorkspace(store, initRes.projectId, {
      commercialOnly: true,
    });
    expect(ncStrictCommercial.ok).toBe(false);

    // 5. Strict warning check: add an unreferenced flag warning on an interactable or empty hub warning
    const warnProj = structuredClone(store.getProject(initRes.projectId)!) as WalkWorldProject;
    const warnCrypt = warnProj.rooms.find((r) => r.neural.canonicalAnchor);
    warnCrypt!.neural.canonicalAnchor!.provenance.license = 'MIT';
    warnCrypt!.neural.canonicalAnchor!.provenance.commercialUseAllowed = true;
    // Trigger a warning (hub room missing services / dead-end / or duplicate interactable label)
    warnProj.hubs.push({
      id: 'warn-empty-hub',
      name: 'Empty Hub',
      roomId: warnProj.startingRoomId,
      services: [],
    });
    // Also attach an unused flag setter so town-audit emits a warning if empty hub didn't
    warnProj.rooms[0]!.interactables.push({
      id: 'unused-clue-item',
      name: 'Stray Note',
      visualPrompt: 'a folded scrap of parchment resting on the mossy wall',
      distanceHint: 'midground',
      actionKey: 'KeyE',
      actionLabel: 'Read Note',
      inspectText: 'An unreferenced note.',
      setsFlag: 'never_checked_flag_xyz',
    });
    store.saveProject(warnProj);

    const nonStrict = auditProjectWorkspace(store, initRes.projectId, { strict: false });
    const withStrict = auditProjectWorkspace(store, initRes.projectId, { strict: true });
    if (nonStrict.warningCount > 0) {
      expect(nonStrict.ok).toBe(true);
      expect(withStrict.ok).toBe(false);
    } else {
      expect(withStrict.ok).toBe(true);
    }
  });
});

describe('Wave 11 — CLI argument parsers', () => {
  it('parses parseAuditArgs flags and rejects invalid inputs', () => {
    expect(parseAuditArgs(['init', './x'])).toBeNull();

    const parsed = parseAuditArgs([
      'audit',
      'my-proj',
      '--data-dir=/tmp/cw-data',
      '--commercial-only',
      '--strict',
      '--json',
      '--debug',
    ]);
    expect(parsed).toMatchObject({
      kind: 'audit',
      projectTarget: 'my-proj',
      commercialOnly: true,
      strict: true,
      json: true,
    });

    const parsedSpace = parseAuditArgs(['audit', '--data-dir', './custom-data', '--', '--weird-id']);
    expect(parsedSpace?.projectTarget).toBe('--weird-id');

    expect(() => parseAuditArgs(['audit'])).toThrow(CliExitError);
    expect(() => parseAuditArgs(['audit', 'p', '--data-dir'])).toThrow(CliExitError);
    expect(() => parseAuditArgs(['audit', 'p', '--bogus'])).toThrow(CliExitError);
  });

  it('parses parseImportSpriteArgs in sheet, frames-dir, and manifest modes with full validation', () => {
    expect(parseImportSpriteArgs(['audit', 'p'])).toBeNull();

    const sheetCmd = parseImportSpriteArgs([
      'import-sprite',
      './world',
      '--data-dir=./d',
      '--room=chapel-nave',
      '--occupant=warden',
      '--sheet=./warden.png',
      '--kind=turnaround-4dir',
      '--frame-count=4',
      '--license=MIT',
      '--attribution=Studio Artist',
      '--generator=facet-turnaround',
      '--world-height=1.75',
      '--world-width=0.72',
      '--dry-run',
      '--json',
      '--debug',
    ]);
    expect(sheetCmd).toMatchObject({
      kind: 'import-sprite',
      roomId: 'chapel-nave',
      occupantId: 'warden',
      spriteKind: 'turnaround-4dir',
      frameCount: 4,
      license: 'MIT',
      attribution: 'Studio Artist',
      generatorId: 'facet-turnaround',
      worldHeightMeters: 1.75,
      worldWidthMeters: 0.72,
      dryRun: true,
      json: true,
    });

    const spaceCmd = parseImportSpriteArgs([
      'import-sprite',
      '--data-dir',
      './d',
      '--room',
      'r1',
      '--hotspot',
      'h1',
      '--state',
      'lit',
      '--frames-dir',
      './frames',
      '--kind',
      'prop-strip',
      '--frame-count',
      '2',
      '--license',
      'CC0-1.0',
      '--attribution',
      'Public',
      '--generator',
      'custom',
      '--world-height',
      '1.2',
      '--world-width',
      '0.5',
      '--',
      'my-project',
    ]);
    expect(spaceCmd).toMatchObject({
      projectTarget: 'my-project',
      hotspotId: 'h1',
      stateId: 'lit',
      spriteKind: 'prop-strip',
      frameCount: 2,
      license: 'CC0-1.0',
    });

    const manifestCmd = parseImportSpriteArgs([
      'import-sprite',
      './world',
      '--manifest',
      './batch.json',
      '--manifest=./batch2.json',
    ]);
    expect(manifestCmd?.manifestPath).toContain('batch2.json');

    // Validation errors
    expect(() => parseImportSpriteArgs(['import-sprite'])).toThrow(CliExitError);
    expect(() => parseImportSpriteArgs(['import-sprite', 'p'])).toThrow(CliExitError);
    expect(() => parseImportSpriteArgs(['import-sprite', 'p', '--room', 'r'])).toThrow(CliExitError);
    expect(() =>
      parseImportSpriteArgs([
        'import-sprite',
        'p',
        '--room',
        'r',
        '--occupant',
        'o',
        '--hotspot',
        'h',
        '--sheet',
        './a.png',
      ]),
    ).toThrow(CliExitError);
    expect(() =>
      parseImportSpriteArgs([
        'import-sprite',
        'p',
        '--room',
        'r',
        '--occupant',
        'o',
        '--state',
        'lit',
        '--sheet',
        './a.png',
      ]),
    ).toThrow(CliExitError);
    expect(() =>
      parseImportSpriteArgs([
        'import-sprite',
        'p',
        '--room',
        'r',
        '--occupant',
        'o',
        '--sheet',
        './a.png',
        '--frames-dir',
        './d',
      ]),
    ).toThrow(CliExitError);
    expect(() =>
      parseImportSpriteArgs(['import-sprite', 'p', '--kind', 'bad-kind']),
    ).toThrow(CliExitError);
    expect(() =>
      parseImportSpriteArgs(['import-sprite', 'p', '--kind=bad-kind']),
    ).toThrow(CliExitError);
    expect(() =>
      parseImportSpriteArgs(['import-sprite', 'p', '--frame-count', '99']),
    ).toThrow(CliExitError);
    expect(() =>
      parseImportSpriteArgs(['import-sprite', 'p', '--frame-count=0']),
    ).toThrow(CliExitError);
    expect(() =>
      parseImportSpriteArgs(['import-sprite', 'p', '--license', 'GPL-9.0']),
    ).toThrow(CliExitError);
    expect(() =>
      parseImportSpriteArgs(['import-sprite', 'p', '--world-height', '9.9']),
    ).toThrow(CliExitError);
    expect(() =>
      parseImportSpriteArgs(['import-sprite', 'p', '--world-height=0.1']),
    ).toThrow(CliExitError);
    expect(() =>
      parseImportSpriteArgs(['import-sprite', 'p', '--world-width', '5.0']),
    ).toThrow(CliExitError);
    expect(() =>
      parseImportSpriteArgs(['import-sprite', 'p', '--world-width=0.05']),
    ).toThrow(CliExitError);
    expect(() =>
      parseImportSpriteArgs(['import-sprite', 'p', '--room']),
    ).toThrow(CliExitError);
    expect(() =>
      parseImportSpriteArgs(['import-sprite', 'p', '--unknown-flag']),
    ).toThrow(CliExitError);
  });

  it('parses parseInitArgs across --genre, --town, --name, --pretty/--human, and error combinations', () => {
    expect(parseInitArgs(['audit', 'x'])).toBeNull();

    const townCmd = parseInitArgs([
      'init',
      './frontier-world',
      '--genre',
      'frontier',
      '--town',
      '--name',
      'Redrock Crossing',
      '--pretty',
      '--force',
      '--debug',
    ]);
    expect(townCmd).toMatchObject({
      kind: 'init',
      town: true,
      genre: 'frontier',
      name: 'Redrock Crossing',
      pretty: true,
      force: true,
    });

    const humanEq = parseInitArgs([
      'init',
      './noir-world',
      '--genre=noir',
      '--name=Rainline',
      '--human',
    ]);
    expect(humanEq).toMatchObject({
      genre: 'noir',
      name: 'Rainline',
      pretty: true,
    });

    // --json suppresses pretty
    const jsonOverride = parseInitArgs(['init', './x', '--pretty', '--json']);
    expect(jsonOverride?.pretty).toBe(false);
    expect(jsonOverride?.json).toBe(true);

    expect(() => parseInitArgs(['init'])).toThrow(CliExitError);
    expect(() => parseInitArgs(['init', './x', '--genre', 'steampunk'])).toThrow(CliExitError);
    expect(() => parseInitArgs(['init', './x', '--genre=steampunk'])).toThrow(CliExitError);
    expect(() => parseInitArgs(['init', './x', '--name'])).toThrow(CliExitError);
    expect(() => parseInitArgs(['init', './x', '--living'])).toThrow(CliExitError);
    expect(() => parseInitArgs(['init', './x', '--town', '--demo'])).toThrow(CliExitError);
    expect(() => parseInitArgs(['init', './x', '--bad-flag'])).toThrow(CliExitError);
  });

  it('parses parseBakeArgs for local --batch, --timeout-s, and --colab options', () => {
    expect(parseBakeArgs(['init', './x'])).toBeNull();

    const localBatch = parseBakeArgs([
      'bake',
      '--batch',
      'courtyard=./frames/c',
      '--batch=nave=./frames/n',
      '--project-id=demo',
      '--data-dir=./data',
      '--preset=balanced-10k',
      '--max-splats=120000',
      '--timeout-s=900',
      '--dry-run',
      '--force-collapse',
      '--json',
      '--debug',
    ]);
    expect(localBatch).toMatchObject({
      kind: 'bake',
      projectId: 'demo',
      preset: 'balanced-10k',
      maxSplats: 120000,
      timeoutMs: 900_000,
      dryRun: true,
      forceCollapse: true,
      json: true,
    });
    expect(localBatch?.colab).toBeUndefined();
    expect(localBatch?.batchRooms).toHaveLength(2);

    const colabBatch = parseBakeArgs([
      'bake',
      '--batch',
      'r1=./f1',
      '--batch',
      'r2=./f2',
      '--colab',
      '--colab-gpu=T4',
      '--colab-shape=standard',
      '--colab-cap=4.0',
      '--colab-max-rate=2.5',
      '--colab-wall-s=1800',
      '--colab-workers=2',
      '--colab-session=cw-test',
      '--timeout-s',
      '600',
    ]);
    expect(colabBatch?.colab).toBe(true);
    expect(colabBatch?.colabConfig?.workers).toBe(2);
    expect(colabBatch?.timeoutMs).toBe(600_000);

    expect(() => parseBakeArgs(['bake'])).toThrow(CliExitError);
    expect(() => parseBakeArgs(['bake', './frames'])).toThrow(CliExitError);
    expect(() => parseBakeArgs(['bake', './frames', '--room', 'r', '--preset', 'ultra'])).toThrow(
      CliExitError,
    );
    expect(() =>
      parseBakeArgs(['bake', './frames', '--room', 'r', '--max-splats', 'notnum']),
    ).toThrow(CliExitError);
    expect(() => parseBakeArgs(['bake', './frames', '--room', 'r', '--max-splats', '50'])).toThrow(
      CliExitError,
    );
    expect(() => parseBakeArgs(['bake', './frames', '--room', 'r', '--timeout-s', '0'])).toThrow(
      CliExitError,
    );
    expect(() =>
      parseBakeArgs(['bake', './frames', '--room', 'r', '--timeout-s=999999']),
    ).toThrow(CliExitError);
    expect(() => parseBakeArgs(['bake', '--batch', 'malformed'])).toThrow(CliExitError);
    expect(() => parseBakeArgs(['bake', './frames', '--room', 'r', '--unknown'])).toThrow(
      CliExitError,
    );
    expect(() => parseBakeArgs(['bake', './frames', '--room'])).toThrow(CliExitError);
  });

  it('validates secondary CLI parsers (bake-voices, bundle, export, play, inspect, doctor)', () => {
    expect(parseBakeVoicesArgs(['init', './x'])).toBeNull();
    expect(
      parseBakeVoicesArgs([
        'bake-voices',
        './world',
        '--data-dir=./d',
        '--backend=synthetic',
        '--url=http://127.0.0.1:8880',
        '--voice=af_heart',
        '--speed=1.1',
        '--voice-license=MIT',
        '--format=wav',
        '--force',
        '--dry-run',
        '--json',
        '--debug',
      ]),
    ).toMatchObject({ backend: 'synthetic', speed: 1.1, format: 'wav', force: true, dryRun: true });
    expect(() => parseBakeVoicesArgs(['bake-voices'])).toThrow(CliExitError);
    expect(() => parseBakeVoicesArgs(['bake-voices', 'p', '--backend', 'bad'])).toThrow(
      CliExitError,
    );
    expect(() => parseBakeVoicesArgs(['bake-voices', 'p', '--format', 'ogg'])).toThrow(
      CliExitError,
    );
    expect(() => parseBakeVoicesArgs(['bake-voices', 'p', '--speed', '9'])).toThrow(CliExitError);
    expect(() => parseBakeVoicesArgs(['bake-voices', 'p', '--bogus'])).toThrow(CliExitError);

    expect(parseInspectArgs(['init', './x'])).toBeNull();
    expect(() => parseInspectArgs(['inspect', 'nope'])).toThrow(CliExitError);
    expect(() => parseInspectArgs(['inspect', 'colmap'])).toThrow(CliExitError);
    expect(() => parseInspectArgs(['inspect', 'colmap', './d', '--bad'])).toThrow(CliExitError);

    expect(parseDoctorArgs(['init', './x'])).toBeNull();
    expect(
      parseDoctorArgs(['doctor', '--bake', '--colab', '--colab-gpu=T4', '--colab-shape=standard', '--json']),
    ).toMatchObject({ kind: 'doctor-bake', colab: true, colabGpu: 'T4', json: true });
    expect(() => parseDoctorArgs(['doctor', '--bad'])).toThrow(CliExitError);

    expect(parseBundleArgs(['init', './x'])).toBeNull();
    expect(() => parseBundleArgs(['bundle', 'bad'])).toThrow(CliExitError);
    expect(() => parseBundleArgs(['bundle', 'export'])).toThrow(CliExitError);
    expect(() => parseBundleArgs(['bundle', 'export', 'p'])).toThrow(CliExitError);
    expect(() => parseBundleArgs(['bundle', 'inspect'])).toThrow(CliExitError);
    expect(() => parseBundleArgs(['bundle', 'import'])).toThrow(CliExitError);

    expect(parseExportArgs(['init', './x'])).toBeNull();
    expect(() => parseExportArgs(['export', 'bad'])).toThrow(CliExitError);
    expect(() => parseExportArgs(['export', 'player'])).toThrow(CliExitError);
    expect(() => parseExportArgs(['export', 'player', 'p'])).toThrow(CliExitError);
    expect(() => parseExportArgs(['export', 'engine', 'p', '--out', './o'])).toThrow(CliExitError);

    expect(parsePlayArgs(['init', './x'])).toBeNull();
    expect(() => parsePlayArgs(['play'])).toThrow(CliExitError);
    expect(() => parsePlayArgs(['play', 'p', '--port', '99999'])).toThrow(CliExitError);
    expect(() => parsePlayArgs(['play', 'p', '--host', '0.0.0.0'])).toThrow(CliExitError);
    expect(() => parsePlayArgs(['play', 'p', '--log-level', 'nope'])).toThrow(CliExitError);
  });
});

describe('Wave 11 — in-process runCli across audit, import-sprite, init, help, bake, bundle, export', () => {
  it('handles subcommand --help / -h before separator for every subcommand', async () => {
    const cases: string[][] = [
      ['audit', '--help'],
      ['import-sprite', '-h'],
      ['bake-voices', '--help'],
      ['export', 'player', '--help'],
      ['bundle', 'inspect', '--help'],
      ['inspect', 'colmap', '--help'],
      ['init', '--help'],
      ['bake', '--help'],
    ];
    for (const argv of cases) {
      const { stdout } = await captureConsole(() => runCli(argv));
      expect(stdout.join('\n')).toContain('charter-worlds v');
      expect(stdout.join('\n')).toContain('import-sprite');
    }
  });

  it('runs init --pretty, audit (JSON + human + failure), import-sprite (--sheet, --frames-dir, --manifest, --dry-run), bundle, export, and bake-voices in-process', async () => {
    const workRoot = makeTempDir('cw-cli-e2e-');
    const prettyTownDir = join(workRoot, 'frontier-town');
    const demoDir = join(workRoot, 'living-demo');

    // 1. init --genre frontier --town --name ... --pretty
    const initPretty = await captureConsole(() =>
      runCli([
        'init',
        prettyTownDir,
        '--genre',
        'frontier',
        '--town',
        '--name',
        'Redrock Crossing',
        '--pretty',
      ]),
    );
    expect(initPretty.stdout.join('\n')).toContain('Initialized Charter Worlds workspace: Redrock Crossing');
    expect(initPretty.stdout.join('\n')).toContain('Next commands:');

    // Re-running with the same --name without --force fails with INIT_TARGET_EXISTS
    await expect(
      captureConsole(() =>
        runCli([
          'init',
          prettyTownDir,
          '--genre',
          'frontier',
          '--town',
          '--name',
          'Redrock Crossing',
        ]),
      ),
    ).rejects.toMatchObject({ structured: { code: 'INIT_TARGET_EXISTS' } });

    // 2. init --demo --living --pretty
    const initDemo = await captureConsole(() =>
      runCli(['init', demoDir, '--demo', '--living', '--pretty']),
    );
    expect(initDemo.stdout.join('\n')).toContain('Voices:');

    // 3. audit --json and human output
    const auditJsonRun = await captureConsole(() =>
      runCli(['audit', demoDir, '--commercial-only', '--json']),
    );
    const auditParsed = JSON.parse(auditJsonRun.stdout.join('\n')) as {
      ok: boolean;
      commercialReady: boolean;
      declaredAssetCount: number;
    };
    expect(auditParsed.ok).toBe(true);
    expect(auditParsed.commercialReady).toBe(true);
    expect(auditParsed.declaredAssetCount).toBeGreaterThan(0);

    const auditHumanRun = await captureConsole(() => runCli(['audit', demoDir]));
    expect(auditHumanRun.stdout.join('\n')).toContain('PASS');

    // Non-existent project audit -> PROJECT_NOT_FOUND
    await expect(
      captureConsole(() => runCli(['audit', 'missing-proj-id', '--data-dir', demoDir])),
    ).rejects.toMatchObject({ structured: { code: 'PROJECT_NOT_FOUND' } });

    // 4. import-sprite: prepare real PNG sheet, 4-dir frames folder, and batch manifest
    const store = new ProjectStore({ worldsDir: join(demoDir, 'worlds') });
    const demoProj = store.getProject('cloister-chapel-demo')!;
    const roomWithOcc = demoProj.rooms.find(
      (r) => Boolean(r.neural.bakedSplat) && r.occupants.length > 0,
    )!;
    const targetOcc = roomWithOcc.occupants[0]!;
    const roomWithHotspot = demoProj.rooms.find(
      (r) => Boolean(r.neural.bakedSplat) && r.interactables.length > 0,
    )!;
    const targetHotspot = roomWithHotspot.interactables[0]!;
    const townStore = new ProjectStore({ worldsDir: join(prettyTownDir, 'worlds') });
    const townProj = townStore.getProject('redrock-crossing')!;
    const unbakedRoom = townProj.rooms.find((r) => r.interactables.length > 0)!;
    delete unbakedRoom.neural.bakedSplat;
    townStore.saveProject(townProj);

    const assetsDir = join(workRoot, 'sprite-inputs');
    const framesDir = join(assetsDir, 'warden-4dir');
    mkdirSync(framesDir, { recursive: true });
    const sheetPath = join(assetsDir, 'sheet.png');
    writeFileSync(sheetPath, await makeRgbaPng(64, 96, { r: 180, g: 120, b: 90, alpha: 1 }));
    writeFileSync(
      join(framesDir, 'char_s.png'),
      await makeRgbaPng(48, 80, { r: 100, g: 150, b: 210, alpha: 1 }),
    );
    writeFileSync(
      join(framesDir, 'char_n.png'),
      await makeRgbaPng(48, 80, { r: 210, g: 150, b: 100, alpha: 1 }),
    );
    writeFileSync(
      join(framesDir, 'char_w.png'),
      await makeRgbaPng(48, 80, { r: 150, g: 210, b: 100, alpha: 1 }),
    );
    writeFileSync(
      join(framesDir, 'char_e.png'),
      await makeRgbaPng(48, 80, { r: 180, g: 100, b: 210, alpha: 1 }),
    );

    // 4a. --frames-dir + --dry-run (JSON and human)
    const dryJson = await captureConsole(() =>
      runCli([
        'import-sprite',
        demoDir,
        '--room',
        roomWithOcc.id,
        '--occupant',
        targetOcc.id,
        '--frames-dir',
        framesDir,
        '--license',
        'MIT',
        '--dry-run',
        '--json',
      ]),
    );
    const dryPayload = JSON.parse(dryJson.stdout.join('\n')) as {
      action: string;
      dryRun: boolean;
      imported: Array<{ kind: string; frameCount: number; orderedFrames: string[] }>;
    };
    expect(dryPayload.action).toBe('import-sprite');
    expect(dryPayload.dryRun).toBe(true);
    expect(dryPayload.imported[0]?.kind).toBe('turnaround-4dir');
    expect(dryPayload.imported[0]?.frameCount).toBe(4);
    expect(dryPayload.imported[0]?.orderedFrames[0]).toMatch(/char_n\.png$/);

    const dryHuman = await captureConsole(() =>
      runCli([
        'import-sprite',
        demoDir,
        '--room',
        roomWithOcc.id,
        '--occupant',
        targetOcc.id,
        '--sheet',
        sheetPath,
        '--dry-run',
      ]),
    );
    expect(dryHuman.stdout.join('\n')).toContain('[DRY-RUN]');

    // 4b. Live --frames-dir import for occupant (--json)
    const liveOcc = await captureConsole(() =>
      runCli([
        'import-sprite',
        demoDir,
        '--room',
        roomWithOcc.id,
        '--occupant',
        targetOcc.id,
        '--frames-dir',
        framesDir,
        '--license',
        'MIT',
        '--attribution',
        'Wave 11 Test',
        '--json',
      ]),
    );
    const liveOccJson = JSON.parse(liveOcc.stdout.join('\n')) as {
      count: number;
      imported: Array<{ kind: string; frameCount: number; relativePath: string }>;
    };
    expect(liveOccJson.count).toBe(1);
    expect(liveOccJson.imported[0]?.kind).toBe('turnaround-4dir');
    expect(liveOccJson.imported[0]?.frameCount).toBe(4);

    // 4c. Live --manifest batch import (occupant + hotspot) with human output
    const manifestPath = join(assetsDir, 'batch-manifest.json');
    writeFileSync(
      manifestPath,
      JSON.stringify({
        sprites: [
          {
            room: roomWithOcc.id,
            occupant: targetOcc.id,
            sheet: './sheet.png',
            kind: 'cutout-1dir',
            license: 'CC0-1.0',
          },
          {
            room: roomWithHotspot.id,
            hotspot: targetHotspot.id,
            sheet: './sheet.png',
            kind: 'prop-strip',
            frameCount: 1,
            license: 'MIT',
          },
        ],
      }),
    );
    const batchRun = await captureConsole(() =>
      runCli(['import-sprite', demoDir, '--manifest', manifestPath]),
    );
    expect(batchRun.stdout.join('\n')).toContain('Imported 2 standee sprite(s)');

    // 4d. Error branches for import-sprite
    await expect(
      captureConsole(() =>
        runCli([
          'import-sprite',
          'no-such-project',
          '--data-dir',
          demoDir,
          '--room',
          roomWithOcc.id,
          '--occupant',
          targetOcc.id,
          '--sheet',
          sheetPath,
        ]),
      ),
    ).rejects.toMatchObject({ structured: { code: 'PROJECT_NOT_FOUND' } });

    await expect(
      captureConsole(() =>
        runCli([
          'import-sprite',
          demoDir,
          '--room',
          'missing-room',
          '--occupant',
          targetOcc.id,
          '--sheet',
          sheetPath,
        ]),
      ),
    ).rejects.toMatchObject({ structured: { code: 'ROOM_NOT_FOUND' } });

    await expect(
      captureConsole(() =>
        runCli([
          'import-sprite',
          prettyTownDir,
          '--room',
          unbakedRoom.id,
          '--hotspot',
          unbakedRoom.interactables[0]!.id,
          '--sheet',
          sheetPath,
        ]),
      ),
    ).rejects.toMatchObject({ structured: { code: 'SPLAT_REQUIRED' } });

    await expect(
      captureConsole(() =>
        runCli([
          'import-sprite',
          demoDir,
          '--room',
          roomWithOcc.id,
          '--occupant',
          'nobody',
          '--sheet',
          sheetPath,
        ]),
      ),
    ).rejects.toMatchObject({ structured: { code: 'OCCUPANT_NOT_FOUND' } });

    await expect(
      captureConsole(() =>
        runCli([
          'import-sprite',
          demoDir,
          '--room',
          roomWithHotspot.id,
          '--hotspot',
          'no-hotspot',
          '--sheet',
          sheetPath,
        ]),
      ),
    ).rejects.toMatchObject({ structured: { code: 'HOTSPOT_NOT_FOUND' } });

    const badManifest = join(assetsDir, 'bad.json');
    writeFileSync(badManifest, '{not-valid-json');
    await expect(
      captureConsole(() => runCli(['import-sprite', demoDir, '--manifest', badManifest])),
    ).rejects.toMatchObject({ structured: { code: 'INPUT_INVALID_MANIFEST' } });

    const emptyManifest = join(assetsDir, 'empty.json');
    writeFileSync(emptyManifest, '[]');
    await expect(
      captureConsole(() => runCli(['import-sprite', demoDir, '--manifest', emptyManifest])),
    ).rejects.toMatchObject({ structured: { code: 'INPUT_INVALID_MANIFEST' } });

    const emptyFrames = join(assetsDir, 'empty-frames');
    mkdirSync(emptyFrames, { recursive: true });
    await expect(
      captureConsole(() =>
        runCli([
          'import-sprite',
          demoDir,
          '--room',
          roomWithOcc.id,
          '--occupant',
          targetOcc.id,
          '--frames-dir',
          emptyFrames,
        ]),
      ),
    ).rejects.toMatchObject({ structured: { code: 'INPUT_INVALID_SOURCE' } });

    // 5. bake-voices dry-run & live synthetic (human + JSON)
    const vbDry = await captureConsole(() =>
      runCli(['bake-voices', demoDir, '--backend', 'synthetic', '--dry-run']),
    );
    expect(vbDry.stdout.join('\n')).toContain('Dry-run voice bake plan');

    const vbLive = await captureConsole(() =>
      runCli(['bake-voices', demoDir, '--backend', 'synthetic', '--format', 'wav', '--json']),
    );
    const vbJson = JSON.parse(vbLive.stdout.join('\n')) as { action: string; bakedCount: number };
    expect(vbJson.action).toBe('bake-voices');
    expect(vbJson.bakedCount).toBeGreaterThan(0);

    // 6. bundle export / inspect (human + JSON) / import
    const bundlePath = join(workRoot, 'demo.cwbundle.tgz');
    await captureConsole(() =>
      runCli([
        'bundle',
        'export',
        'cloister-chapel-demo',
        '--data-dir',
        demoDir,
        '--out',
        bundlePath,
        '--commercial-only',
        '--allow-unsolvable',
      ]),
    );
    expect(existsSync(bundlePath)).toBe(true);

    const inspectHuman = await captureConsole(() => runCli(['bundle', 'inspect', bundlePath]));
    expect(inspectHuman.stdout.join('\n')).toContain('Commercial-safe: yes');

    const inspectJson = await captureConsole(() =>
      runCli(['bundle', 'inspect', bundlePath, '--json']),
    );
    expect(JSON.parse(inspectJson.stdout.join('\n')).action).toBe('inspect');

    const importDir = join(workRoot, 'imported-data');
    await captureConsole(() =>
      runCli([
        'bundle',
        'import',
        bundlePath,
        '--data-dir',
        importDir,
        '--project-id',
        'reimported-demo',
      ]),
    );
    expect(existsSync(join(importDir, 'worlds', 'reimported-demo', 'project.charter.json'))).toBe(
      true,
    );

    // 7. export player & export engine
    const engineOut = join(workRoot, 'godot-out');
    const expEngine = await captureConsole(() =>
      runCli(['export', 'engine', demoDir, '--target', 'godot', '--out', engineOut, '--allow-unsolvable']),
    );
    expect(JSON.parse(expEngine.stdout.join('\n')).target).toBe('godot');

    // 8. bake --batch local dry-run (JSON + human) & partial failure
    const bakeFramesA = join(workRoot, 'bake-a');
    mkdirSync(bakeFramesA, { recursive: true });
    writeFileSync(join(bakeFramesA, 'f1.png'), await makeRgbaPng(32, 32));
    writeFileSync(join(bakeFramesA, 'f2.png'), await makeRgbaPng(32, 32));

    const bakeSingleDry = await captureConsole(() =>
      runCli([
        'bake',
        bakeFramesA,
        '--room',
        'cloister-courtyard',
        '--data-dir',
        demoDir,
        '--timeout-s',
        '120',
        '--dry-run',
      ]),
    );
    expect(bakeSingleDry.stdout.join('\n')).toContain('Dry-run bake plan');

    const bakeBatchDry = await captureConsole(() =>
      runCli([
        'bake',
        '--batch',
        `cloister-courtyard=${bakeFramesA}`,
        '--batch',
        `chapel-nave=${bakeFramesA}`,
        '--data-dir',
        demoDir,
        '--dry-run',
      ]),
    );
    expect(bakeBatchDry.stdout.join('\n')).toContain('Local sequential town bake (DRY-RUN');
    expect(bakeBatchDry.stdout.join('\n')).toContain('Succeeded: 2/2');

    // Local batch partial failure -> throws BAKE_BATCH_PARTIAL_FAILURE
    await expect(
      captureConsole(() =>
        runCli([
          'bake',
          '--batch',
          `cloister-courtyard=${bakeFramesA}`,
          '--batch',
          `no-such-room=${bakeFramesA}`,
          '--data-dir',
          demoDir,
          '--dry-run',
          '--json',
        ]),
      ),
    ).rejects.toMatchObject({ structured: { code: 'BAKE_BATCH_PARTIAL_FAILURE' } });

    // Colab single & batch dry-run via runCli
    const colabSingleDry = await captureConsole(() =>
      runCli([
        'bake',
        bakeFramesA,
        '--room',
        'cloister-courtyard',
        '--data-dir',
        demoDir,
        '--colab',
        '--dry-run',
      ]),
    );
    expect(colabSingleDry.stdout.join('\n')).toContain('Dry-run Colab bake plan');

    const colabBatchDry = await captureConsole(() =>
      runCli([
        'bake',
        '--batch',
        `cloister-courtyard=${bakeFramesA}`,
        '--batch',
        `chapel-nave=${bakeFramesA}`,
        '--data-dir',
        demoDir,
        '--colab',
        '--dry-run',
      ]),
    );
    expect(colabBatchDry.stdout.join('\n')).toContain('Colab sharded town bake (DRY-RUN');

    // 9. Corrupt an asset and verify human audit failure prints [CORRUPT] and throws AUDIT_FAILED
    const splatPath = join(demoDir, 'worlds', 'cloister-chapel-demo', 'splats', 'chapel-nave.spz');
    writeFileSync(splatPath, Buffer.from('corrupted-splat-bytes'));
    await expect(
      captureConsole(() => runCli(['audit', demoDir])),
    ).rejects.toMatchObject({ structured: { code: 'AUDIT_FAILED' } });
  });
});

describe('Wave 11 — studio-server, stage-relay, player-exporter & path-guard', () => {
  it('serves GET/HEAD /api/health, rapid /api/stage/cancel (header + keepalive body + 403), frameBase64List sprites, and scoped /rpg/stop', async () => {
    const dir = makeTempDir('cw-studio-w11-');
    await initCharterWorkspace({ targetDir: dir, demo: true, living: true });

    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(dir, 'worlds'),
      ledgerPath: join(dir, 'spend-ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
      logLevel: 'verbose',
    });
    runningStudios.push(srv);

    // 1. GET & HEAD /api/health (token-free)
    const healthGet = await fetch(`${srv.url}/api/health`);
    expect(healthGet.status).toBe(200);
    expect(healthGet.headers.get('cache-control')).toBe('no-store');
    const healthBody = (await healthGet.json()) as {
      ok: boolean;
      service: string;
      stage: { active: boolean; lastCancelLatencyMs: number | null };
    };
    expect(healthBody.ok).toBe(true);
    expect(healthBody.service).toBe('charter-worlds-studio');
    expect(healthBody.stage.active).toBe(false);

    const healthHead = await fetch(`${srv.url}/api/health`, { method: 'HEAD' });
    expect(healthHead.status).toBe(200);
    expect(Number(healthHead.headers.get('content-length'))).toBeGreaterThan(0);
    expect(await healthHead.text()).toBe('');

    // 2. POST /api/stage/cancel: invalid token -> 403
    const badCancel = await fetch(`${srv.url}/api/stage/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'wrong-token' }),
    });
    expect(badCancel.status).toBe(403);

    // Header CSRF token when idle -> cancelled: false
    const idleCancel = await fetch(`${srv.url}/api/stage/cancel`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Charter-Token': srv.csrfToken,
      },
      body: JSON.stringify({ reason: 'user_stop' }),
    });
    expect(idleCancel.status).toBe(200);
    expect((await idleCancel.json()) as { cancelled: boolean }).toMatchObject({
      ok: true,
      cancelled: false,
    });

    // 3. Start a real loopback WS stub session and cancel it via keepalive JSON body token (no X-Charter-Token header)
    const wsUrl = `${srv.url.replace(/^http/, 'ws')}/api/stage?token=${encodeURIComponent(srv.csrfToken)}`;
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolveOpen, rejectOpen) => {
      ws.once('open', () => resolveOpen());
      ws.once('error', rejectOpen);
    });

    const liveReady = new Promise<void>((resolveLive, rejectLive) => {
      const timer = setTimeout(() => rejectLive(new Error('Timed out waiting for stage.live')), 5000);
      ws.on('message', (data, isBinary) => {
        if (isBinary) return;
        const msg = JSON.parse(data.toString('utf8')) as { type?: string };
        if (msg.type === 'stage.live') {
          clearTimeout(timer);
          resolveLive();
        }
      });
    });

    ws.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'cloister-chapel-demo',
        roomId: 'cloister-courtyard',
        backendId: 'stub',
      }),
    );
    await liveReady;

    const duringHealth = (await (await fetch(`${srv.url}/api/health`)).json()) as {
      stage: { active: boolean; backendId: string | null };
    };
    expect(duringHealth.stage.active).toBe(true);
    expect(duringHealth.stage.backendId).toBe('stub');

    const keepaliveCancel = await fetch(`${srv.url}/api/stage/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: srv.csrfToken, reason: 'watchdog_cancel' }),
    });
    expect(keepaliveCancel.status).toBe(200);
    const cancelJson = (await keepaliveCancel.json()) as {
      ok: boolean;
      cancelled: boolean;
      backendId: string;
      cancelLatencyMs: number;
    };
    expect(cancelJson.ok).toBe(true);
    expect(cancelJson.cancelled).toBe(true);
    expect(cancelJson.backendId).toBe('stub');
    expect(cancelJson.cancelLatencyMs).toBeGreaterThanOrEqual(0);
    ws.close();

    const afterHealth = (await (await fetch(`${srv.url}/api/health`)).json()) as {
      stage: { active: boolean; lastCancelLatencyMs: number | null };
    };
    expect(afterHealth.stage.active).toBe(false);
    expect(afterHealth.stage.lastCancelLatencyMs).not.toBeNull();

    // 4. POST occupant & hotspot sprite with frameBase64List
    const projRes = (await (
      await fetch(`${srv.url}/api/projects/cloister-chapel-demo`)
    ).json()) as { project: WalkWorldProject };
    const occRoom = projRes.project.rooms.find(
      (r) => Boolean(r.neural.bakedSplat) && r.occupants.length > 0,
    )!;
    const occId = occRoom.occupants[0]!.id;
    const hsRoom = projRes.project.rooms.find(
      (r) => Boolean(r.neural.bakedSplat) && r.interactables.length > 0,
    )!;
    const hsId = hsRoom.interactables[0]!.id;

    const framePng = await makeRgbaPng(40, 64, { r: 200, g: 140, b: 80, alpha: 1 });
    const b64 = framePng.toString('base64');

    const occUpload = await fetch(
      `${srv.url}/api/projects/cloister-chapel-demo/rooms/${occRoom.id}/occupants/${occId}/sprite`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Charter-Token': srv.csrfToken,
        },
        body: JSON.stringify({
          frameBase64List: [`data:image/png;base64,${b64}`, b64, b64, b64],
          kind: 'turnaround-4dir',
          license: 'MIT',
          attribution: 'Loopback Test',
        }),
      },
    );
    expect(occUpload.status).toBe(200);
    const occSaved = (await occUpload.json()) as {
      standeeVisual: { kind: string; frameCount: number; relativePath: string };
    };
    expect(occSaved.standeeVisual.kind).toBe('turnaround-4dir');
    expect(occSaved.standeeVisual.frameCount).toBe(4);

    // Invalid frameBase64List -> 400
    const badFrameUpload = await fetch(
      `${srv.url}/api/projects/cloister-chapel-demo/rooms/${occRoom.id}/occupants/${occId}/sprite`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Charter-Token': srv.csrfToken,
        },
        body: JSON.stringify({
          frameBase64List: [Buffer.from('garbage-not-png').toString('base64')],
        }),
      },
    );
    expect(badFrameUpload.status).toBe(400);

    // Missing both base64Data and frameBase64List -> 400
    const emptyUpload = await fetch(
      `${srv.url}/api/projects/cloister-chapel-demo/rooms/${occRoom.id}/occupants/${occId}/sprite`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Charter-Token': srv.csrfToken,
        },
        body: JSON.stringify({}),
      },
    );
    expect(emptyUpload.status).toBe(400);

    // Hotspot frameBase64List (2-frame prop-strip)
    const hsUpload = await fetch(
      `${srv.url}/api/projects/cloister-chapel-demo/rooms/${hsRoom.id}/hotspots/${hsId}/sprite`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Charter-Token': srv.csrfToken,
        },
        body: JSON.stringify({
          frameBase64List: [b64, b64],
          kind: 'prop-strip',
          license: 'MIT',
        }),
      },
    );
    expect(hsUpload.status).toBe(200);
    const hsSaved = (await hsUpload.json()) as {
      standeeVisual: { kind: string; frameCount: number };
    };
    expect(hsSaved.standeeVisual.kind).toBe('prop-strip');
    expect(hsSaved.standeeVisual.frameCount).toBe(2);

    // 5. Scoped POST /api/projects/:id/rpg/stop: mismatch returns stopped: false, match stops session
    const rpgStart = await fetch(`${srv.url}/api/projects/cloister-chapel-demo/rpg/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Charter-Token': srv.csrfToken,
      },
      body: JSON.stringify({ runtimeMode: 'in-process' }),
    });
    expect(rpgStart.status).toBe(200);

    const stopMismatch = await fetch(`${srv.url}/api/projects/other-project-id/rpg/stop`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Charter-Token': srv.csrfToken,
      },
      body: JSON.stringify({}),
    });
    expect(stopMismatch.status).toBe(200);
    expect(await stopMismatch.json()).toEqual({ stopped: false });

    const stillActive = (await (
      await fetch(`${srv.url}/api/projects/cloister-chapel-demo/rpg/state`)
    ).json()) as { active: boolean };
    expect(stillActive.active).toBe(true);

    const stopMatch = await fetch(`${srv.url}/api/projects/cloister-chapel-demo/rpg/stop`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Charter-Token': srv.csrfToken,
      },
      body: JSON.stringify({}),
    });
    expect(stopMatch.status).toBe(200);
    expect(await stopMatch.json()).toEqual({ stopped: true });
  });

  it('serves GET & HEAD /health on startPlayerServer and exercises path-guard LogLevel redaction', async () => {
    const dir = makeTempDir('cw-player-health-');
    await initCharterWorkspace({ targetDir: dir, demo: true });

    const fakeDist = join(dir, 'fake-player-dist');
    mkdirSync(fakeDist, { recursive: true });
    writeFileSync(join(fakeDist, 'index.html'), '<!doctype html><html><body>ok</body></html>');

    const { stderr } = await captureConsole(async () => {
      const player = await startPlayerServer({
        target: 'cloister-chapel-demo',
        dataDir: dir,
        playerDistDir: fakeDist,
        host: '127.0.0.1',
        port: 0,
        logLevel: 'verbose',
        version: '1.0.0-test',
      });
      runningPlayers.push(player);

      const getHealth = await fetch(`${player.url}/health`);
      expect(getHealth.status).toBe(200);
      expect(getHealth.headers.get('cache-control')).toBe('no-store');
      const data = (await getHealth.json()) as {
        ok: boolean;
        service: string;
        version: string;
        projectId: string;
        sourceKind: string;
      };
      expect(data).toMatchObject({
        ok: true,
        service: 'charter-worlds-player',
        version: '1.0.0-test',
        projectId: 'cloister-chapel-demo',
        sourceKind: 'project',
      });

      const headHealth = await fetch(`${player.url}/health`, { method: 'HEAD' });
      expect(headHealth.status).toBe(200);
      expect(Number(headHealth.headers.get('content-length'))).toBeGreaterThan(0);
      expect(await headHealth.text()).toBe('');

      const badMethod = await fetch(`${player.url}/health`, { method: 'POST' });
      expect(badMethod.status).toBe(405);
      expect(badMethod.headers.get('allow')).toBe('GET, HEAD');

      const badPct = await fetch(`${player.url}/%ZZ`);
      expect(badPct.status).toBe(400);

      const traversalStatus = await new Promise<number>((resolveStatus, rejectStatus) => {
        const req = httpRequest(
          { host: '127.0.0.1', port: player.port, path: '/%2e%2e/secret.txt', method: 'GET' },
          (res) => {
            res.resume();
            resolveStatus(res.statusCode ?? 0);
          },
        );
        req.once('error', rejectStatus);
        req.end();
      });
      expect(traversalStatus).toBe(403);
    });
    expect(stderr.join('\n')).toContain('[charter-worlds:player] listening');
    expect(stderr.join('\n')).toContain('forbidden_path');

    // path-guard LogLevel + secret redaction helpers
    expect(shouldLogAtLevel('silent', 'normal')).toBe(false);
    expect(shouldLogAtLevel(undefined, 'normal')).toBe(true);
    expect(shouldLogAtLevel('normal', 'verbose')).toBe(false);
    expect(shouldLogAtLevel('verbose', 'verbose')).toBe(true);
    expect(shouldLogAtLevel('debug', 'debug')).toBe(true);

    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'super-secret-gemini-test-key-9999';
    try {
      expect(redactSecrets('key=AIzaSyA1234567890abcdefghijklmno')).toBe('key=[REDACTED]');
      expect(redactSecrets('token=super-secret-gemini-test-key-9999')).toBe('token=[REDACTED]');

      const logs = await captureConsole(async () => {
        logServerEvent('silent', 'normal', 'test', 'should_not_appear');
        logServerEvent('debug', 'verbose', 'test', 'AIzaSyA1234567890abcdefghijklmno', {
          secret: 'super-secret-gemini-test-key-9999',
        });
      });
      expect(logs.stderr).toHaveLength(1);
      expect(logs.stderr[0]).not.toContain('AIzaSyA1234567890');
      expect(logs.stderr[0]).not.toContain('super-secret-gemini-test-key-9999');
      expect(logs.stderr[0]).toContain('[REDACTED]');
    } finally {
      if (prevKey === undefined) {
        delete process.env.GEMINI_API_KEY;
      } else {
        process.env.GEMINI_API_KEY = prevKey;
      }
    }
  });
});

describe('Wave 11 — bake-runner & project-init', () => {
  it('validates bakeTownLocal dry-run, partial failure, timeout bounds, and subprocess timeout errors', async () => {
    const dir = makeTempDir('cw-bake-w11-');
    await initCharterWorkspace({ targetDir: dir, demo: true });
    const store = new ProjectStore({ worldsDir: join(dir, 'worlds') });

    const framesDir = join(dir, 'frames');
    mkdirSync(framesDir, { recursive: true });
    writeFileSync(join(framesDir, 'a.png'), await makeRgbaPng(32, 32));
    writeFileSync(join(framesDir, 'b.png'), await makeRgbaPng(32, 32));

    // Empty rooms -> BAKE_INVALID_INPUT_NAME
    await expect(
      bakeTownLocal({ store, projectId: 'cloister-chapel-demo', rooms: [], dryRun: true }),
    ).rejects.toMatchObject({ code: 'BAKE_INVALID_INPUT_NAME' });

    // Invalid timeoutMs -> BAKE_INVALID_TIMEOUT
    await expect(
      bakeTownLocal({
        store,
        projectId: 'cloister-chapel-demo',
        rooms: [{ roomId: 'cloister-courtyard', inputPath: framesDir }],
        timeoutMs: 500,
        dryRun: true,
      }),
    ).rejects.toMatchObject({ code: 'BAKE_INVALID_TIMEOUT' });

    // Successful dry-run across 2 rooms with progress callback
    const progress: string[] = [];
    const drySummary = await bakeTownLocal({
      store,
      projectId: 'cloister-chapel-demo',
      rooms: [
        { roomId: 'cloister-courtyard', inputPath: framesDir },
        { roomId: 'chapel-nave', inputPath: framesDir },
      ],
      preset: 'fast-5k',
      maxSplats: 25_000,
      timeoutMs: 60_000,
      dryRun: true,
      onProgress: (m) => progress.push(m),
    });
    expect(drySummary.action).toBe('bake-local-town');
    expect(drySummary.dryRun).toBe(true);
    expect(drySummary.succeeded).toBe(2);
    expect(drySummary.failed).toBe(0);
    expect(drySummary.timeoutMs).toBe(60_000);
    expect(progress.length).toBeGreaterThanOrEqual(2);

    // Partial failure when one room does not exist
    const partial = await bakeTownLocal({
      store,
      projectId: 'cloister-chapel-demo',
      rooms: [
        { roomId: 'cloister-courtyard', inputPath: framesDir },
        { roomId: 'missing-room', inputPath: framesDir },
      ],
      dryRun: true,
    });
    expect(partial.succeeded).toBe(1);
    expect(partial.failed).toBe(1);
    expect(partial.rooms[1]?.errorCode).toBe('BAKE_ROOM_NOT_FOUND');

    // Timeout propagation through _testSubprocessRunner for MapAnything & ffmpeg
    const fakeVideo = join(dir, 'walk.mp4');
    writeFileSync(fakeVideo, Buffer.from('fake-mp4-header'));

    await expect(
      bakeRoomLocal({
        store,
        projectId: 'cloister-chapel-demo',
        roomId: 'cloister-courtyard',
        inputPath: framesDir,
        timeoutMs: 2000,
        _testSubprocessRunner: async (_inv: SubprocessInvocation) => ({
          exitCode: 124,
          stdout: '',
          stderr: 'timed out',
          timedOut: true,
        }),
      }),
    ).rejects.toMatchObject({ code: 'BAKE_SUBPROCESS_TIMEOUT' });

    await expect(
      bakeRoomLocal({
        store,
        projectId: 'cloister-chapel-demo',
        roomId: 'cloister-courtyard',
        inputPath: fakeVideo,
        timeoutMs: 2000,
        _testSubprocessRunner: async (_inv: SubprocessInvocation) => ({
          exitCode: 124,
          stdout: '',
          stderr: 'probe timed out',
          timedOut: true,
        }),
      }),
    ).rejects.toMatchObject({ code: 'BAKE_SUBPROCESS_TIMEOUT' });

    // ffmpeg extract timeout after probe succeeds
    let callIdx = 0;
    await expect(
      bakeRoomLocal({
        store,
        projectId: 'cloister-chapel-demo',
        roomId: 'cloister-courtyard',
        inputPath: fakeVideo,
        timeoutMs: 2000,
        _testSubprocessRunner: async (_inv: SubprocessInvocation) => {
          callIdx += 1;
          if (callIdx === 1) {
            return { exitCode: 0, stdout: '', stderr: 'Duration: 00:00:10.00' };
          }
          return { exitCode: 124, stdout: '', stderr: 'extract timed out', timedOut: true };
        },
      }),
    ).rejects.toMatchObject({ code: 'BAKE_SUBPROCESS_TIMEOUT' });
  });

  it('scaffolds all 4 curated genres in both 1-room starter and 3-room --town modes', async () => {
    expect(isInitGenreKey('gothic')).toBe(true);
    expect(isInitGenreKey('unknown-genre')).toBe(false);

    for (const genre of INIT_GENRES) {
      const starterDir = makeTempDir(`cw-starter-${genre}-`);
      const starterRes = await initCharterWorkspace({
        targetDir: starterDir,
        genre,
        name: `Custom ${genre} Room`,
      });
      expect(starterRes.mode).toBe('starter');
      expect(starterRes.genre).toBe(genre);
      expect(starterRes.roomCount).toBe(1);
      expect(starterRes.solvable).toBe(true);

      const townDir = makeTempDir(`cw-town-${genre}-`);
      const townRes = await initCharterWorkspace({
        targetDir: townDir,
        genre,
        town: true,
      });
      expect(townRes.mode).toBe('town');
      expect(townRes.genre).toBe(genre);
      expect(townRes.roomCount).toBe(3);
      expect(townRes.solvable).toBe(true);
    }

    const errDir = makeTempDir('cw-init-err-');
    await expect(
      initCharterWorkspace({ targetDir: errDir, living: true }),
    ).rejects.toThrow(ProjectInitError);
    await expect(
      initCharterWorkspace({ targetDir: errDir, demo: true, town: true }),
    ).rejects.toThrow(ProjectInitError);
  });
});

describe('Wave 11 — shared prompt-compiler, schema templates, standee-math, player-state & foley-synth', () => {
  it('prioritizes hub exits, clamps portal clauses, and lints HUB_EXITS_TRUNCATED & MANUAL_OVERRIDE_MISSING_AUDIO', () => {
    expect(clampMaxPortalClauses(undefined)).toBe(3);
    expect(clampMaxPortalClauses(Number.NaN)).toBe(3);
    expect(clampMaxPortalClauses(0)).toBe(1);
    expect(clampMaxPortalClauses(12)).toBe(6);
    expect(clampMaxPortalClauses(4.8)).toBe(4);

    const project = createBlankRoomProject('Hub Test', 'dark gothic');
    const hub = project.rooms[0]!;
    // Create 4 destination rooms so hub has 4 exits spanning all 4 priority tiers
    for (let i = 1; i <= 4; i++) {
      project.rooms.push({
        ...structuredClone(hub),
        id: `wing-${i}`,
        name: `Wing ${i}`,
      });
    }
    hub.neural.bakedSplat = {
      relativePath: 'splats/hub.spz',
      format: 'spz',
      byteLength: 100,
      sha256: 'a'.repeat(64),
      portalAnchors: {
        'e-anchored': {
          position: [0, 1.5, -2],
          label: 'Anchored Wing',
          triggerRadiusMeters: 0.9,
          walkThroughEnabled: true,
        },
      },
      provenance: {
        generatorId: 'test',
        bakedAt: '2026-12-25T00:00:00.000Z',
        license: 'MIT',
        commercialUseAllowed: true,
      },
    };
    project.buildings.push({
      id: 'b-wing-4',
      name: 'Wing 4 Building',
      exteriorRoomId: hub.id,
      interiorRoomId: 'wing-4',
      entryExitId: 'e-building',
      facadeVisualPrompt: 'a vaulted limestone chapel facade with oak doors',
    });
    project.exits = [
      {
        id: 'e-locked',
        fromRoomId: hub.id,
        toRoomId: 'wing-1',
        bidirectional: true,
        kind: 'door',
        visualPortalPrompt: 'a heavy iron-bolted gate',
        transitionLabel: 'Locked Gate',
        requiresFlag: 'iron_key',
      },
      {
        id: 'e-unlocked',
        fromRoomId: hub.id,
        toRoomId: 'wing-2',
        bidirectional: true,
        kind: 'archway',
        visualPortalPrompt: 'an open stone archway',
        transitionLabel: 'Open Arch',
      },
      {
        id: 'e-anchored',
        fromRoomId: hub.id,
        toRoomId: 'wing-3',
        bidirectional: true,
        kind: 'door',
        visualPortalPrompt: 'a lantern-lit timber doorway',
        transitionLabel: 'Anchored Door',
      },
      {
        id: 'e-building',
        fromRoomId: hub.id,
        toRoomId: 'wing-4',
        bidirectional: true,
        kind: 'door',
        visualPortalPrompt: 'an arched oak chapel entrance',
        transitionLabel: 'Chapel Entry',
      },
    ];

    const ordered = prioritizeRoomExits(project, hub);
    expect(ordered.map((e) => e.id)).toEqual([
      'e-building',
      'e-anchored',
      'e-unlocked',
      'e-locked',
    ]);

    const compiled2 = compileRoomSeed(project, hub.id, { maxPortalClauses: 2 });
    expect(compiled2.compiledPrompt).toContain('arched oak chapel entrance');
    expect(compiled2.compiledPrompt).toContain('lantern-lit timber doorway');
    expect(compiled2.compiledPrompt).not.toContain('heavy iron-bolted gate');

    const lintTruncated = lintRoomSeed(project, hub.id, undefined, { maxPortalClauses: 2 });
    expect(lintTruncated.issues.some((i) => i.code === 'HUB_EXITS_TRUNCATED')).toBe(true);

    // Manual override without Audio: clause emits MANUAL_OVERRIDE_MISSING_AUDIO
    hub.neural.manualPromptOverride =
      'First-person POV standing in a quiet candlelit stone hall far away from me.';
    hub.neural.lockOverride = true;
    const lintManualMissingAudio = lintRoomSeed(project, hub.id);
    expect(
      lintManualMissingAudio.issues.some((i) => i.code === 'MANUAL_OVERRIDE_MISSING_AUDIO'),
    ).toBe(true);

    // Manual override WITH Audio: clause clears MANUAL_OVERRIDE_MISSING_AUDIO
    hub.neural.manualPromptOverride =
      'First-person POV standing in a quiet candlelit stone hall. Audio: soft footsteps on damp stone.';
    const lintManualWithAudio = lintRoomSeed(project, hub.id);
    expect(
      lintManualWithAudio.issues.some((i) => i.code === 'MANUAL_OVERRIDE_MISSING_AUDIO'),
    ).toBe(false);

    expect(() => lintRoomSeed(project, 'nonexistent-room')).toThrow();
  });

  it('exposes all 5 starter town templates and selects templates by genre', () => {
    expect(STARTER_TOWN_TEMPLATES).toHaveLength(5);
    expect(selectStarterTownTemplateForGenre('dark gothic')).toBe('gothic-cloister');
    expect(selectStarterTownTemplateForGenre('orbital sci-fi station')).toBe('scifi-outpost');
    expect(selectStarterTownTemplateForGenre('hardboiled noir detective')).toBe('noir-district');
    expect(selectStarterTownTemplateForGenre('arid desert canyon western')).toBe('desert-frontier');
    expect(selectStarterTownTemplateForGenre('coastal harbor fantasy')).toBe('harbor-frontier');

    for (const tpl of STARTER_TOWN_TEMPLATES) {
      const proj = createStarterTownProject(undefined, undefined, tpl.id);
      expect(proj.rooms).toHaveLength(3);
      expect(proj.exits.length).toBeGreaterThanOrEqual(2);
      expect(proj.rooms.some((r) => r.id === proj.startingRoomId)).toBe(true);
      for (const room of proj.rooms) {
        for (const ia of room.interactables) {
          expect(ia.inspectText?.trim().length).toBeGreaterThan(0);
          expect(ia.setsFlag?.trim().length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('applies turnaroundCalibration options in standee-math split depth & direction selection', () => {
    const defaultSplit = computeStandeeSplitDepth(3.0, 1.8, 0);
    const customSplit = computeStandeeSplitDepth(3.0, 1.8, 0, {
      splitPullForwardMeters: 0.3,
      nearFloorMeters: 0.1,
    });
    expect(customSplit).toBeCloseTo(2.7, 5);
    expect(defaultSplit).toBeCloseTo(2.85, 5);
    expect(
      computeStandeeSplitDepth(Number.NaN, Number.NaN, Number.NaN, {
        splitPullForwardMeters: Number.NaN,
        nearFloorMeters: 0.08,
      }),
    ).toBeCloseTo(0.08, 5);

    // Camera to the east (+X) of a standee facing north (0°): CW -> layer 2, CCW -> layer 6 on 8-dir
    const cwLayer = selectStandeeDirectionLayer(8, 0, 0, 0, 2, 0, -1, {
      directionOrder: 'cw',
      azimuthOffsetDeg: 0,
      hysteresisDeg: 2,
    });
    const ccwLayer = selectStandeeDirectionLayer(8, 0, 0, 0, 2, 0, -1, {
      directionOrder: 'ccw',
      azimuthOffsetDeg: 0,
      hysteresisDeg: 2,
    });
    expect(cwLayer).not.toBe(ccwLayer);

    const offsetLayer = selectStandeeDirectionLayer(4, 0, 0, 0, 0, -2, -1, {
      azimuthOffsetDeg: 90,
      hysteresisDeg: 0,
    });
    expect(offsetLayer).toBe(3);

    // Edge cases: frameCount <= 1, non-finite coordinates, coincident camera
    expect(selectStandeeDirectionLayer(1, 0, 0, 0, 1, 0, 0)).toBe(0);
    expect(selectStandeeDirectionLayer(4, Number.NaN, 0, 0, 1, 0, 2)).toBe(2);
    expect(selectStandeeDirectionLayer(4, 0, 0, 0, 0, 0, 1)).toBe(1);
  });

  it('returns splat quality guidance, overlay pin opacity modes, silent room acoustics, and LocalFoleySynth.setRoom', () => {
    expect(getSplatQualityGuidance('low').recommendedMaxCanvasPixels).toBe(
      MOBILE_MAX_CANVAS_PIXELS,
    );
    expect(getSplatQualityGuidance('standard').recommendedMaxCanvasPixels).toBe(
      DESKTOP_MAX_CANVAS_PIXELS,
    );
    expect(getSplatQualityGuidance('high').deviceGuidance).toContain('Discrete');

    expect(computeOverlayPinOpacity(20, 0, 0)).toBe(0);
    expect(computeOverlayPinOpacity(4, 0.8, 0.5, 6, 12, { highContrast: true })).toBe(1);
    expect(
      computeOverlayPinOpacity(4, 0.8, 0.5, 6, 12, { reducedTransparency: true }),
    ).toBeGreaterThanOrEqual(0.85);
    expect(
      computeOverlayPinOpacity(4, 0.9, 0.9, 6, 12, { peripheralFloor: 0.65 }),
    ).toBeCloseTo(0.65, 3);

    expect(ACOUSTIC_PROFILE_SPECS.silent.gain).toBe(0);
    expect(
      inferRoomAcousticProfile({
        name: 'Orbital Airlock',
        scaleKind: 'interior-room',
        ambient: { timeOfDay: 'night', lightingPrompt: 'dim', foleyAudioCues: ['vacuum seal'] },
      }),
    ).toBe('silent');
    expect(
      inferRoomAcousticProfile({
        name: 'Blank Chamber',
        scaleKind: 'interior-room',
        ambient: { timeOfDay: 'night', lightingPrompt: 'dim', foleyAudioCues: [] },
      }),
    ).toBe('silent');

    const synth = new LocalFoleySynth();
    synth.setRoom({
      name: 'Silent Vacuum Chamber',
      scaleKind: 'interior-room',
      ambient: { timeOfDay: 'night', lightingPrompt: 'dim', foleyAudioCues: [] },
    });
    expect(synth.getAcousticProfile()).toBe('silent');

    synth.setRoom({
      name: 'Hearth Tavern',
      scaleKind: 'interior-room',
      ambient: {
        timeOfDay: 'night',
        lightingPrompt: 'warm',
        foleyAudioCues: ['crackling hearth embers'],
      },
    });
    expect(synth.getAcousticProfile()).toBe('hearth');
    synth.dispose();
  });
});
