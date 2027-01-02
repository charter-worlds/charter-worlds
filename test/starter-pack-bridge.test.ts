// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/starter-pack-bridge.test.ts

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { CliExitError, parseBridgeStarterPackArgs } from '../src/server/cli.js';
import { ProjectStore } from '../src/server/project-store.js';
import {
  APPROVED_PLATE_GENERATOR_ID,
  PLACEHOLDER_GENERATOR_ID,
  StarterPackBridgeError,
  bridgeStarterPack,
  synthesizePlaceholderSheetPng,
} from '../src/server/starter-pack-bridge.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

function seedSampleWorldRepo(root: string, opts?: { createLocalPngFor?: string[] }): void {
  const projDir = join(root, 'sdlab-projects', 'sample-world');
  const recordsDir = join(projDir, 'records');
  mkdirSync(recordsDir, { recursive: true });

  writeFileSync(
    join(recordsDir, 'concept_mire-maw_v0.json'),
    JSON.stringify(
      {
        id: 'concept_mire-maw_v0',
        asset_path: 'outputs/approved/concept_mire-maw_v0.png',
        judgment: { status: 'approved' },
        provenance: { prompt: 'A towering leaning peat cone' },
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(recordsDir, 'prop_lantern-post_v0.json'),
    JSON.stringify(
      {
        id: 'prop_lantern-post_v0',
        asset_path: 'outputs/approved/prop_lantern-post_v0.png',
        judgment: { status: 'approved' },
        provenance: { prompt: 'A tallow lantern post' },
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(recordsDir, 'rejected_draft_v0.json'),
    JSON.stringify(
      {
        id: 'rejected_draft_v0',
        asset_path: 'outputs/rejected/rejected_draft_v0.png',
        judgment: { status: 'rejected' },
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(root, 'starter-pack.anchors.json'),
    JSON.stringify(
      {
        schemaVersion: '1.0.0',
        worldId: 'sample-world',
        title: 'Sample World Starter Pack',
        canonDir: 'canon',
        sdlabProjects: ['sdlab-projects/sample-world'],
        defaultLicense: 'CC0-1.0',
        defaultAttribution: 'Sample World (test)',
        anchors: [
          {
            recordId: 'concept_mire-maw_v0',
            canonId: 'mire-maw',
            label: 'Mire Maw',
            room: 'sunken-peat-shelf',
            occupant: 'mire-maw',
            kind: 'cutout-1dir',
            frameCount: 1,
            worldHeightMeters: 3.5,
            palette: ['#2b2620', '#6e2b22', '#d9d2be'],
          },
          {
            recordId: 'prop_lantern-post_v0',
            canonId: 'lantern-post',
            label: 'Lantern Post',
            room: 'sunken-peat-shelf',
            hotspot: 'lantern-post',
            kind: 'prop-strip',
            frameCount: 1,
            worldHeightMeters: 1.4,
            palette: ['#2b2620', '#c8a24a', '#d9d2be'],
          },
        ],
      },
      null,
      2,
    ),
  );

  if (opts?.createLocalPngFor && opts.createLocalPngFor.length > 0) {
    const approvedDir = join(projDir, 'outputs', 'approved');
    mkdirSync(approvedDir, { recursive: true });
    for (const filename of opts.createLocalPngFor) {
      writeFileSync(join(approvedDir, filename), Buffer.from('placeholder-overwritten-below'));
    }
  }
}

async function seedCharterProjectWithSplat(worldsDir: string): Promise<string> {
  const store = new ProjectStore({ worldsDir });
  const proj = store.createProject({ kind: 'room', name: 'Starter Pack Test World' });
  const room = proj.rooms[0]!;
  room.id = 'sunken-peat-shelf';
  room.name = 'Sunken Peat Shelf';
  proj.startingRoomId = 'sunken-peat-shelf';
  room.occupants = [
    {
      id: 'mire-maw',
      name: 'Mire Maw',
      role: 'hostile',
      appearancePrompt: 'Towering leaning cone of sodden peat rising from black bog water',
      waitForTrigger: false,
    },
  ];
  room.interactables = [
    {
      id: 'lantern-post',
      name: 'Lantern Post',
      visualPrompt: 'A dripping tallow guide-post on sagging bog timbers',
      distanceHint: 'midground',
    },
  ];
  const samplePly = readFileSync(resolve(process.cwd(), 'fixtures', 'chapel-nave-sample.ply'));
  store.saveProject(proj);
  await store.saveRoomSplat({
    projectId: proj.id,
    roomId: 'sunken-peat-shelf',
    buffer: samplePly,
    formatHint: 'ply',
  });
  return proj.id;
}

describe('parseBridgeStarterPackArgs', () => {
  it('parses required world-dir and optional flags', () => {
    const cmd = parseBridgeStarterPackArgs([
      'bridge-starter-pack',
      './worlds/hesperia',
      '--anchors',
      './custom.anchors.json',
      '--out',
      './out/manifest.json',
      '--placeholders-dir',
      './out/ph',
      '--json',
    ]);
    expect(cmd).not.toBeNull();
    expect(cmd?.kind).toBe('bridge-starter-pack');
    expect(cmd?.worldDir).toBe(resolve('./worlds/hesperia'));
    expect(cmd?.anchorsPath).toBe(resolve('./custom.anchors.json'));
    expect(cmd?.outManifestPath).toBe(resolve('./out/manifest.json'));
    expect(cmd?.placeholdersDir).toBe(resolve('./out/ph'));
    expect(cmd?.json).toBe(true);
  });

  it('returns null for other subcommands and throws on missing world-dir or unknown flag', () => {
    expect(parseBridgeStarterPackArgs(['audit', 'p'])).toBeNull();
    expect(() => parseBridgeStarterPackArgs(['bridge-starter-pack'])).toThrow(CliExitError);
    expect(() => parseBridgeStarterPackArgs(['bridge-starter-pack', './w', '--bogus'])).toThrow(
      CliExitError,
    );
  });
});

describe('bridgeStarterPack', () => {
  it('synthesizes deterministic labeled placeholder PNGs when external plates are absent', async () => {
    const worldDir = makeTempDir('cw-world-ph-');
    const outDir = makeTempDir('cw-out-ph-');
    seedSampleWorldRepo(worldDir);

    const outManifest = join(outDir, 'sprite-manifest.json');
    const res = await bridgeStarterPack({
      worldDir,
      outManifestPath: outManifest,
    });

    expect(existsSync(outManifest)).toBe(true);
    expect(res.manifest.summary).toEqual({
      totalSprites: 2,
      approvedPlateCount: 0,
      placeholderCount: 2,
      hasPlaceholders: true,
    });

    for (const sprite of res.manifest.sprites) {
      expect(sprite.placeholder).toBe(true);
      expect(sprite.sourceKind).toBe('placeholder');
      expect(sprite.placeholderReason).toBe('missing-local-asset');
      expect(sprite.generator).toBe(PLACEHOLDER_GENERATOR_ID);
      expect(sprite.replacementHint).toContain(sprite.expectedAssetPath);
      const absSheet = resolve(outDir, sprite.sheet);
      expect(existsSync(absSheet)).toBe(true);
      const meta = await sharp(absSheet).metadata();
      expect(meta.format).toBe('png');
      expect(meta.channels).toBe(4);
    }
  });

  it('uses local approved PNGs directly when asset_path exists and skips placeholder generation', async () => {
    const worldDir = makeTempDir('cw-world-local-');
    const outDir = makeTempDir('cw-out-local-');
    seedSampleWorldRepo(worldDir);

    const approvedDir = join(worldDir, 'sdlab-projects', 'sample-world', 'outputs', 'approved');
    mkdirSync(approvedDir, { recursive: true });
    const realPng = await sharp({
      create: { width: 128, height: 128, channels: 4, background: { r: 120, g: 80, b: 40, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const localPlatePath = join(approvedDir, 'concept_mire-maw_v0.png');
    writeFileSync(localPlatePath, realPng);

    const outManifest = join(outDir, 'sprite-manifest.json');
    const res = await bridgeStarterPack({
      worldDir,
      outManifestPath: outManifest,
    });

    expect(res.manifest.summary).toEqual({
      totalSprites: 2,
      approvedPlateCount: 1,
      placeholderCount: 1,
      hasPlaceholders: true,
    });

    const maw = res.manifest.sprites.find((s) => s.sdlabRecordId === 'concept_mire-maw_v0')!;
    expect(maw.placeholder).toBe(false);
    expect(maw.sourceKind).toBe('approved-plate');
    expect(maw.generator).toBe(APPROVED_PLATE_GENERATOR_ID);
    expect(maw.placeholderReason).toBeUndefined();
    expect(maw.replacementHint).toBeUndefined();
    expect(resolve(outDir, maw.sheet)).toBe(localPlatePath);

    const lantern = res.manifest.sprites.find((s) => s.sdlabRecordId === 'prop_lantern-post_v0')!;
    expect(lantern.placeholder).toBe(true);
    expect(lantern.sourceKind).toBe('placeholder');
  });

  it('rejects unapproved records, unsafe asset_path traversal, and invalid anchors', async () => {
    const worldDir = makeTempDir('cw-world-err-');
    const outDir = makeTempDir('cw-out-err-');
    seedSampleWorldRepo(worldDir);

    // Unapproved record referenced in anchors
    writeFileSync(
      join(worldDir, 'bad-unapproved.anchors.json'),
      JSON.stringify({
        schemaVersion: '1.0.0',
        worldId: 'sample-world',
        title: 'Bad',
        anchors: [{ recordId: 'rejected_draft_v0', room: 'r1', occupant: 'o1' }],
      }),
    );
    await expect(
      bridgeStarterPack({
        worldDir,
        anchorsPath: join(worldDir, 'bad-unapproved.anchors.json'),
        outManifestPath: join(outDir, 'm1.json'),
      }),
    ).rejects.toMatchObject({ code: 'SDLAB_RECORD_NOT_FOUND' });

    // Both occupant and hotspot set
    writeFileSync(
      join(worldDir, 'bad-target.anchors.json'),
      JSON.stringify({
        schemaVersion: '1.0.0',
        worldId: 'sample-world',
        title: 'Bad',
        anchors: [{ recordId: 'concept_mire-maw_v0', room: 'r1', occupant: 'o1', hotspot: 'h1' }],
      }),
    );
    await expect(
      bridgeStarterPack({
        worldDir,
        anchorsPath: join(worldDir, 'bad-target.anchors.json'),
        outManifestPath: join(outDir, 'm2.json'),
      }),
    ).rejects.toMatchObject({ code: 'ANCHORS_INVALID' });

    // Path traversal in asset_path
    writeFileSync(
      join(worldDir, 'sdlab-projects', 'sample-world', 'records', 'traversal.json'),
      JSON.stringify({
        id: 'traversal',
        asset_path: '../../etc/passwd',
        judgment: { status: 'approved' },
      }),
    );
    writeFileSync(
      join(worldDir, 'bad-traversal.anchors.json'),
      JSON.stringify({
        schemaVersion: '1.0.0',
        worldId: 'sample-world',
        title: 'Bad',
        anchors: [{ recordId: 'traversal', room: 'r1', occupant: 'o1' }],
      }),
    );
    await expect(
      bridgeStarterPack({
        worldDir,
        anchorsPath: join(worldDir, 'bad-traversal.anchors.json'),
        outManifestPath: join(outDir, 'm3.json'),
      }),
    ).rejects.toThrow(StarterPackBridgeError);
  });

  it('produces a deterministic PNG and valid manifest accepted by import-sprite --manifest --dry-run', async () => {
    const buf1 = await synthesizePlaceholderSheetPng({
      worldId: 'tallow-fen',
      recordId: 'concept_mire-maw_v0',
      label: 'Mire Maw',
      room: 'sunken-peat-shelf',
      targetTag: 'occ:mire-maw',
      kind: 'cutout-1dir',
      frameCount: 1,
      palette: ['#2b2620', '#6e2b22', '#d9d2be'],
    });
    const buf2 = await synthesizePlaceholderSheetPng({
      worldId: 'tallow-fen',
      recordId: 'concept_mire-maw_v0',
      label: 'Mire Maw',
      room: 'sunken-peat-shelf',
      targetTag: 'occ:mire-maw',
      kind: 'cutout-1dir',
      frameCount: 1,
      palette: ['#2b2620', '#6e2b22', '#d9d2be'],
    });
    expect(buf1.equals(buf2)).toBe(true);

    const worldDir = makeTempDir('cw-world-e2e-');
    const outDir = makeTempDir('cw-out-e2e-');
    const dataDir = makeTempDir('cw-data-e2e-');
    seedSampleWorldRepo(worldDir);
    const projectId = await seedCharterProjectWithSplat(join(dataDir, 'worlds'));

    const outManifest = join(outDir, 'sprite-manifest.json');
    await bridgeStarterPack({ worldDir, outManifestPath: outManifest });

    const cliTs = resolve(process.cwd(), 'src', 'server', 'cli.ts');
    const rawOut = execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        cliTs,
        'import-sprite',
        projectId,
        '--data-dir',
        dataDir,
        '--manifest',
        outManifest,
        '--dry-run',
        '--json',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const parsed = JSON.parse(rawOut) as {
      action: string;
      dryRun: boolean;
      count: number;
      imported: Array<{ placeholder?: boolean; sourceKind?: string; sdlabRecordId?: string }>;
    };
    expect(parsed.action).toBe('import-sprite');
    expect(parsed.dryRun).toBe(true);
    expect(parsed.count).toBe(2);
    expect(parsed.imported.every((item) => item.placeholder === true)).toBe(true);
    expect(parsed.imported.every((item) => item.sourceKind === 'placeholder')).toBe(true);
  });

  it('[b7ab49e5] never defaults omitted SPDX licenses to CC0-1.0 — infers conservative provenance from sdlab record / generator', async () => {
    const worldDir = makeTempDir('cw-world-lic-');
    const outDir = makeTempDir('cw-out-lic-');
    const projDir = join(worldDir, 'sdlab-projects', 'lic-world');
    const recordsDir = join(projDir, 'records');
    const approvedDir = join(projDir, 'outputs', 'approved');
    mkdirSync(recordsDir, { recursive: true });
    mkdirSync(approvedDir, { recursive: true });

    const realPng = await sharp({
      create: { width: 64, height: 64, channels: 4, background: { r: 90, g: 90, b: 90, alpha: 1 } },
    })
      .png()
      .toBuffer();
    writeFileSync(join(approvedDir, 'unlicensed.png'), realPng);
    writeFileSync(join(approvedDir, 'flux_dev.png'), realPng);
    writeFileSync(join(approvedDir, 'apache_plate.png'), realPng);

    writeFileSync(
      join(recordsDir, 'rec_unlicensed.json'),
      JSON.stringify({
        id: 'rec_unlicensed',
        asset_path: 'outputs/approved/unlicensed.png',
        judgment: { status: 'approved' },
        provenance: { prompt: 'Unlicensed plate' },
      }),
    );
    writeFileSync(
      join(recordsDir, 'rec_flux_dev.json'),
      JSON.stringify({
        id: 'rec_flux_dev',
        asset_path: 'outputs/approved/flux_dev.png',
        judgment: { status: 'approved' },
        provenance: { generator: 'flux.2-dev' },
      }),
    );
    writeFileSync(
      join(recordsDir, 'rec_apache.json'),
      JSON.stringify({
        id: 'rec_apache',
        asset_path: 'outputs/approved/apache_plate.png',
        judgment: { status: 'approved' },
        provenance: { license: 'Apache-2.0', generator: 'flux.2-klein-4b' },
      }),
    );
    writeFileSync(
      join(recordsDir, 'rec_placeholder.json'),
      JSON.stringify({
        id: 'rec_placeholder',
        asset_path: 'outputs/approved/missing_plate.png',
        judgment: { status: 'approved' },
      }),
    );

    // Manifest intentionally omits defaultLicense and per-anchor license
    writeFileSync(
      join(worldDir, 'starter-pack.anchors.json'),
      JSON.stringify({
        schemaVersion: '1.0.0',
        worldId: 'lic-world',
        title: 'License Provenance World',
        sdlabProjects: ['sdlab-projects/lic-world'],
        anchors: [
          { recordId: 'rec_unlicensed', room: 'r1', occupant: 'o1' },
          { recordId: 'rec_flux_dev', room: 'r1', occupant: 'o2' },
          { recordId: 'rec_apache', room: 'r1', hotspot: 'h1' },
          { recordId: 'rec_placeholder', room: 'r1', hotspot: 'h2' },
        ],
      }),
    );

    const res = await bridgeStarterPack({
      worldDir,
      outManifestPath: join(outDir, 'manifest.json'),
    });
    const byId = new Map(res.manifest.sprites.map((s) => [s.sdlabRecordId, s]));
    expect(byId.get('rec_unlicensed')?.license).toBe('UNSPECIFIED');
    expect(byId.get('rec_flux_dev')?.license).toBe('NOASSERTION');
    expect(byId.get('rec_apache')?.license).toBe('Apache-2.0');
    expect(byId.get('rec_placeholder')?.license).toBe('MIT');
  });

  it('[0ce58b73] validates anchor targets against a target project and rejects mismatched or duplicate anchors', async () => {
    const worldDir = makeTempDir('cw-world-val-');
    const outDir = makeTempDir('cw-out-val-');
    const dataDir = makeTempDir('cw-data-val-');
    seedSampleWorldRepo(worldDir);
    const projectId = await seedCharterProjectWithSplat(join(dataDir, 'worlds'));
    const store = new ProjectStore({ worldsDir: join(dataDir, 'worlds') });
    const project = store.getProject(projectId)!;

    // Matching project passes cleanly
    const okRes = await bridgeStarterPack({
      worldDir,
      outManifestPath: join(outDir, 'ok.json'),
      project,
    });
    expect(okRes.manifest.summary.totalSprites).toBe(2);

    // Mismatched occupant target fails with ANCHOR_TARGET_MISMATCH
    writeFileSync(
      join(worldDir, 'mismatch.anchors.json'),
      JSON.stringify({
        schemaVersion: '1.0.0',
        worldId: 'sample-world',
        title: 'Mismatched',
        sdlabProjects: ['sdlab-projects/sample-world'],
        anchors: [
          { recordId: 'concept_mire-maw_v0', room: 'sunken-peat-shelf', occupant: 'wrong-npc-id' },
        ],
      }),
    );
    await expect(
      bridgeStarterPack({
        worldDir,
        anchorsPath: join(worldDir, 'mismatch.anchors.json'),
        outManifestPath: join(outDir, 'bad.json'),
        project,
      }),
    ).rejects.toMatchObject({ code: 'ANCHOR_TARGET_MISMATCH' });

    // Duplicate target in starter-pack.anchors.json fails with ANCHORS_INVALID
    writeFileSync(
      join(worldDir, 'dup.anchors.json'),
      JSON.stringify({
        schemaVersion: '1.0.0',
        worldId: 'sample-world',
        title: 'Duplicate',
        sdlabProjects: ['sdlab-projects/sample-world'],
        anchors: [
          { recordId: 'concept_mire-maw_v0', room: 'sunken-peat-shelf', occupant: 'mire-maw' },
          { recordId: 'prop_lantern-post_v0', room: 'sunken-peat-shelf', occupant: 'mire-maw' },
        ],
      }),
    );
    await expect(
      bridgeStarterPack({
        worldDir,
        anchorsPath: join(worldDir, 'dup.anchors.json'),
        outManifestPath: join(outDir, 'dup.json'),
      }),
    ).rejects.toMatchObject({ code: 'ANCHORS_INVALID' });
  });
});
