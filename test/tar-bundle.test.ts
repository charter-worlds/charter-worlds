// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/tar-bundle.test.ts
// Real-boundary verification for PR 4B: license provenance legacy compat, multi-room entryPoses,
// SplatLruCache eviction, deterministic POSIX ustar .cwbundle.tgz export/import, HTTP endpoints, and CLI.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CliExitError, parseBundleArgs, runCli } from '../src/server/cli.js';
import { SECURITY_HEADERS } from '../src/server/path-guard.js';
import { ProjectStore } from '../src/server/project-store.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import {
  TarBundleError,
  decodeSafeUstar,
  encodeDeterministicUstar,
  exportProjectBundle,
  exportProjectBundleAsync,
  gzipDeterministic,
  gzipDeterministicAsync,
  importProjectBundle,
  importProjectBundleAsync,
  inspectProjectBundle,
  verifyAndDecodeProjectBundleAsync,
} from '../src/server/tar-bundle.js';
import { encodeDeterministicZip, encodeDeterministicZipAsync } from '../src/server/zip-writer.js';
import { exportEnginePack, exportEnginePackAsync } from '../src/server/engine-exporter.js';
import { exportStaticPlayer } from '../src/server/player-exporter.js';
import { generateSyntheticRoomImage } from '../src/server/anchor-codec.js';
import { buildSilencePcm16MonoWav } from '../src/server/voice-audio.js';
import {
  AnchorImageRefSchema,
  BakedSplatRefSchema,
  WalkWorldProjectSchema,
  createStarterTownProject,
  inferAssetLicenseProvenance,
} from '../src/shared/schema.js';
import { StandeeProvenanceSchema } from '../src/shared/living-schema.js';
import { generateSyntheticChapelSplatPly, type DecodedSplatCloud } from '../src/shared/splat-codec.js';
import {
  SplatLruCache,
  estimateDecodedSplatBytes,
} from '../src/shared/splat-lru-cache.js';
import { DEFAULT_SPLAT_SPAWN_POSE, resolveDirectionalSplatPose } from '../src/shared/splat-math.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'fixtures/chapel-threshold.json');
const CLI_DIST_PATH = resolve(process.cwd(), 'dist/server/cli.js');

const tempDirs: string[] = [];
const runningServers: StudioServerInstance[] = [];

function createTempDir(prefix = 'charter-bundle-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeSyntheticCloud(count: number): DecodedSplatCloud {
  return {
    format: 'ply',
    count,
    originalCount: count,
    positions: new Float32Array(count * 3),
    scales: new Float32Array(count * 3),
    rotations: new Float32Array(count * 4),
    colors: new Uint8Array(count * 4),
    boundsMin: [-1, -1, -1],
    boundsMax: [1, 1, 1],
  };
}

function makeCustomTypeflagTar(path: string, typeflagChar: string, payload = Buffer.alloc(0)): Buffer {
  const header = Buffer.alloc(512, 0);
  header.write(path, 0, 100, 'utf8');
  header.write('0000644\0', 100, 8, 'ascii');
  header.write('0000000\0', 108, 8, 'ascii');
  header.write('0000000\0', 116, 8, 'ascii');
  header.write(payload.byteLength.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii');
  header.write('00000000000\0', 136, 12, 'ascii');
  header.fill(0x20, 148, 156);
  header[156] = typeflagChar.charCodeAt(0);
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += header[i]!;
  header.write(sum.toString(8).padStart(6, '0'), 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;
  const padLen = (512 - (payload.byteLength % 512)) % 512;
  return Buffer.concat([header, payload, Buffer.alloc(padLen, 0), Buffer.alloc(1024, 0)]);
}

afterEach(async () => {
  while (runningServers.length > 0) {
    await runningServers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('PR 4B Schema License Provenance, Entry Poses & SplatLruCache', () => {
  it('normalizes legacy v0.1.0/v0.2.0 anchor and splat provenance with conservative SPDX license defaults', () => {
    expect(inferAssetLicenseProvenance('flashworld')).toEqual({
      license: 'CC-BY-NC-SA-4.0',
      commercialUseAllowed: false,
    });
    expect(inferAssetLicenseProvenance('lingbot-world-2')).toEqual({
      license: 'CC-BY-NC-SA-4.0',
      commercialUseAllowed: false,
    });
    expect(inferAssetLicenseProvenance('zing-0.5')).toEqual({
      license: 'Apache-2.0',
      commercialUseAllowed: true,
    });
    expect(inferAssetLicenseProvenance('abot-world-0.5')).toEqual({
      license: 'Apache-2.0',
      commercialUseAllowed: true,
    });
    expect(inferAssetLicenseProvenance('iris-5b')).toEqual({
      license: 'Apache-2.0',
      commercialUseAllowed: true,
    });
    expect(inferAssetLicenseProvenance('genie-4')).toEqual({
      license: 'PROPRIETARY',
      commercialUseAllowed: true,
    });
    expect(inferAssetLicenseProvenance('manual-upload')).toEqual({
      license: 'UNSPECIFIED',
      commercialUseAllowed: false,
    });

    // Legacy v0.2.0 BakedSplatRef JSON lacking license/commercialUseAllowed parses cleanly
    const legacyFlashSplat = BakedSplatRefSchema.parse({
      relativePath: 'splats/chapel-nave.spz',
      format: 'spz',
      byteLength: 4_200_000,
      sha256: 'a'.repeat(64),
      provenance: {
        generatorId: 'flashworld-v1',
        bakedAt: '2026-12-09T00:00:00.000Z',
      },
    });
    expect(legacyFlashSplat.provenance.license).toBe('CC-BY-NC-SA-4.0');
    expect(legacyFlashSplat.provenance.commercialUseAllowed).toBe(false);

    // Legacy AnchorImageRef JSON lacking license/commercialUseAllowed parses cleanly
    const legacyAnchor = AnchorImageRefSchema.parse({
      relativePath: 'anchors/chapel-nave.canonical.jpg',
      mimeType: 'image/jpeg',
      width: 1280,
      height: 720,
      byteLength: 32_000,
      sha256: 'b'.repeat(64),
      architecturalOnly: false,
      provenance: {
        kind: 'pinned-walk-frame',
        providerId: 'zing-0.5',
        capturedAt: '2026-12-09T00:00:00.000Z',
        synthIdWatermarked: false,
      },
    });
    expect(legacyAnchor.provenance.license).toBe('Apache-2.0');
    expect(legacyAnchor.provenance.commercialUseAllowed).toBe(true);

    // Explicit license override + attribution + entryPoses
    const explicitSplat = BakedSplatRefSchema.parse({
      relativePath: 'splats/market-square.ply',
      format: 'ply',
      byteLength: 100_000,
      sha256: 'c'.repeat(64),
      spawnPose: { position: [0, 1.6, 3], yawDeg: 0, moveRadiusMeters: 3.5 },
      entryPoses: {
        'harbor-tavern': { position: [1.2, 1.6, -0.5], yawDeg: 90, moveRadiusMeters: 3.5 },
      },
      provenance: {
        generatorId: 'custom-baker',
        bakedAt: '2026-12-10T00:00:00.000Z',
        license: 'MIT',
        attribution: 'Charter Worlds Studio',
      },
    });
    expect(explicitSplat.provenance.license).toBe('MIT');
    expect(explicitSplat.provenance.commercialUseAllowed).toBe(true);
    expect(explicitSplat.provenance.attribution).toBe('Charter Worlds Studio');

    // Directional pose resolution
    const fromTavern = resolveDirectionalSplatPose(explicitSplat, 'harbor-tavern');
    expect(fromTavern.source).toBe('entryPose');
    expect(fromTavern.pose.yawDeg).toBe(90);

    const fromUnknown = resolveDirectionalSplatPose(explicitSplat, 'nowhere');
    expect(fromUnknown.source).toBe('spawnPose');
    expect(fromUnknown.pose.yawDeg).toBe(0);

    const fromEmpty = resolveDirectionalSplatPose(undefined);
    expect(fromEmpty.source).toBe('default');
    expect(fromEmpty.pose).toEqual(DEFAULT_SPLAT_SPAWN_POSE);
  });

  it.each<Array<[string, string, boolean]>[number]>([
    ['flashworld', 'CC-BY-NC-SA-4.0', false],
    ['lingbot-world-1', 'Apache-2.0', true],
    ['lingbot-v1', 'Apache-2.0', true],
    ['lingbot-world-2', 'CC-BY-NC-SA-4.0', false],
    ['lingbot-world-infinity', 'CC-BY-NC-SA-4.0', false],
    ['spatiallm', 'CC-BY-NC-4.0', false],
    ['spatialgen', 'MIT', true],
    ['FLUX.2 [klein 4B]', 'Apache-2.0', true],
    ['flux.2-klein-4b', 'Apache-2.0', true],
    ['FLUX.2 [dev]', 'NOASSERTION', false],
    ['FLUX.2 [klein 9B]', 'NOASSERTION', false],
    ['LTX-2.3', 'NOASSERTION', false],
    ['LTX-2.5', 'NOASSERTION', false],
    ['NVIDIA Cosmos 3', 'OpenMDW-1.1', true],
    ['HunyuanWorld', 'NOASSERTION', false],
    ['HY-World', 'NOASSERTION', false],
    ['Hunyuan3D', 'NOASSERTION', false],
    ['zing-0.5', 'Apache-2.0', true],
    ['iris-5b', 'Apache-2.0', true],
    ['abot-world-0.5', 'Apache-2.0', true],
    ['genie-4', 'PROPRIETARY', true],
    ['amazing', 'UNSPECIFIED', false],
    ['osiris', 'UNSPECIFIED', false],
    ['chatbot', 'UNSPECIFIED', false],
    ['hygienic', 'UNSPECIFIED', false],
    ['manual-upload', 'UNSPECIFIED', false],
  ])(
    'classifies SPDX license provenance for %s -> %s (commercial=%s)',
    (generatorId, license, commercialUseAllowed) => {
      expect(inferAssetLicenseProvenance(generatorId)).toEqual({
        license,
        commercialUseAllowed,
      });
    },
  );

  it('infers non-commercial standee provenance from generatorId when license is omitted', () => {
    const parsed = StandeeProvenanceSchema.parse({
      generatorId: 'spatiallm',
      createdAt: '2026-12-25T00:00:00.000Z',
    });
    expect(parsed.license).toBe('CC-BY-NC-4.0');
    expect(parsed.commercialUseAllowed).toBe(false);
  });

  it('enforces --commercial-only rejection and --strip-nc omission across version-split and late-2026 models', async () => {
    const base = createTempDir('charter-spdx-matrix-');
    const store = new ProjectStore({ worldsDir: join(base, 'worlds') });
    const town = createStarterTownProject('License Matrix Cove');
    store.saveProject(town);

    const img = await generateSyntheticRoomImage(23, 640, 360);
    await store.saveRoomAnchor({
      projectId: town.id,
      roomId: 'market-square',
      slot: 'canonical',
      imageBuffer: img,
      providerId: 'lingbot-world-1', // Apache-2.0 (commercial OK)
    });
    await store.saveRoomAnchor({
      projectId: town.id,
      roomId: 'market-square',
      slot: 'entry:harbor-tavern',
      imageBuffer: img,
      providerId: 'spatialgen', // MIT (commercial OK)
    });
    await store.saveRoomAnchor({
      projectId: town.id,
      roomId: 'market-square',
      slot: 'architectural',
      imageBuffer: img,
      providerId: 'spatiallm', // CC-BY-NC-4.0 (NC)
    });

    const plyBuf = Buffer.from(generateSyntheticChapelSplatPly(42));
    await store.saveRoomSplat({
      projectId: town.id,
      roomId: 'market-square',
      buffer: plyBuf,
      formatHint: 'ply',
      generatorId: 'hunyuanworld', // NOASSERTION (non-commercial)
    });

    try {
      exportProjectBundle(store, town.id, { commercialOnly: true, stripNc: false });
      expect.unreachable('Expected NON_COMMERCIAL_ASSET error');
    } catch (err) {
      expect(err).toBeInstanceOf(TarBundleError);
      const te = err as TarBundleError;
      expect(te.code).toBe('NON_COMMERCIAL_ASSET');
      expect(te.offendingAssets?.length).toBe(2);
    }

    const stripped = exportProjectBundle(store, town.id, {
      commercialOnly: true,
      stripNc: true,
      exportedAt: '2026-12-25T00:00:00.000Z',
    });
    expect(stripped.manifest.commercialOnly).toBe(true);
    expect(stripped.manifest.omittedAssets).toHaveLength(2);
    expect(stripped.manifest.files.every((f) => f.commercialUseAllowed)).toBe(true);

    const destStore = new ProjectStore({ worldsDir: join(base, 'dest-worlds') });
    const imported = importProjectBundle(destStore, stripped.tgzBuffer, {
      projectId: 'license-matrix-commercial',
    });
    const room = imported.project.rooms.find((r) => r.id === 'market-square')!;
    expect(room.neural.canonicalAnchor?.provenance.license).toBe('Apache-2.0');
    expect(room.neural.canonicalAnchor?.provenance.commercialUseAllowed).toBe(true);
    expect(room.neural.entryAnchors?.['harbor-tavern']?.provenance.license).toBe('MIT');
    expect(room.neural.architecturalAnchor).toBeUndefined();
    expect(room.neural.bakedSplat).toBeUndefined();
  });

  it('infers non-commercial provenance in ProjectStore sprite and voice saves and enforces --commercial-only / --strip-nc', async () => {
    const base = createTempDir('charter-spdx-sprite-voice-');
    const store = new ProjectStore({ worldsDir: join(base, 'worlds') });
    const town = createStarterTownProject('License Sprite Voice Cove');
    store.saveProject(town);

    const plyBuf = Buffer.from(generateSyntheticChapelSplatPly(42));
    await store.saveRoomSplat({
      projectId: town.id,
      roomId: 'market-square',
      buffer: plyBuf,
      formatHint: 'ply',
      generatorId: 'lingbot-world-1', // Apache-2.0 (commercial OK)
    });

    const spritePng = await sharp({
      create: {
        width: 64,
        height: 96,
        channels: 4,
        background: { r: 180, g: 120, b: 60, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
    const voiceWav = buildSilencePcm16MonoWav(250, 16_000);

    const occSaved = await store.saveOccupantSprite({
      projectId: town.id,
      roomId: 'market-square',
      occupantId: 'watch-keeper',
      buffer: spritePng,
      generatorId: 'flux.2-dev', // NOASSERTION (non-commercial)
      commercialUseAllowed: true, // must be clamped to false
    });
    expect(occSaved.standeeVisual.provenance?.license).toBe('NOASSERTION');
    expect(occSaved.standeeVisual.provenance?.commercialUseAllowed).toBe(false);

    const hotspotSaved = await store.saveHotspotSprite({
      projectId: town.id,
      roomId: 'market-square',
      interactableId: 'square-brazier',
      buffer: spritePng,
      generatorId: 'flashworld', // CC-BY-NC-SA-4.0 (non-commercial)
    });
    expect(hotspotSaved.standeeVisual.provenance?.license).toBe('CC-BY-NC-SA-4.0');
    expect(hotspotSaved.standeeVisual.provenance?.commercialUseAllowed).toBe(false);

    const ncVoiceSaved = store.saveVoiceStem({
      projectId: town.id,
      stemId: 'watch-keeper-nc',
      buffer: voiceWav,
      generatorId: 'spatiallm', // CC-BY-NC-4.0 (non-commercial)
      commercialUseAllowed: true, // must be clamped to false
    });
    expect(ncVoiceSaved.voiceStem.provenance?.license).toBe('CC-BY-NC-4.0');
    expect(ncVoiceSaved.voiceStem.provenance?.commercialUseAllowed).toBe(false);

    const unspecVoiceSaved = store.saveVoiceStem({
      projectId: town.id,
      stemId: 'watch-keeper-unspec',
      buffer: voiceWav,
      generatorId: '   ', // whitespace-only falls back to fail-closed UNSPECIFIED
    });
    expect(unspecVoiceSaved.voiceStem.provenance?.license).toBe('UNSPECIFIED');
    expect(unspecVoiceSaved.voiceStem.provenance?.commercialUseAllowed).toBe(false);

    const okVoiceSaved = store.saveVoiceStem({
      projectId: town.id,
      stemId: 'watch-keeper-ok',
      buffer: voiceWav,
      generatorId: 'spatialgen', // MIT (commercial OK)
    });
    expect(okVoiceSaved.voiceStem.provenance?.license).toBe('MIT');
    expect(okVoiceSaved.voiceStem.provenance?.commercialUseAllowed).toBe(true);

    const persisted = store.getProject(town.id)!;
    const persistedRoom = persisted.rooms.find((r) => r.id === 'market-square')!;
    expect(
      persistedRoom.neural.bakedSplat?.occupantAnchors?.['watch-keeper']?.standeeVisual?.provenance,
    ).toMatchObject({ license: 'NOASSERTION', commercialUseAllowed: false });
    expect(
      persistedRoom.neural.bakedSplat?.hotspotAnchors?.['square-brazier']?.standeeVisual?.provenance,
    ).toMatchObject({ license: 'CC-BY-NC-SA-4.0', commercialUseAllowed: false });
    expect(
      persisted.rpg?.voiceStems?.find((s) => s.id === 'watch-keeper-nc')?.provenance,
    ).toMatchObject({ license: 'CC-BY-NC-4.0', commercialUseAllowed: false });
    expect(
      persisted.rpg?.voiceStems?.find((s) => s.id === 'watch-keeper-unspec')?.provenance,
    ).toMatchObject({ license: 'UNSPECIFIED', commercialUseAllowed: false });

    try {
      exportProjectBundle(store, town.id, { commercialOnly: true, stripNc: false });
      expect.unreachable('Expected NON_COMMERCIAL_ASSET error');
    } catch (err) {
      expect(err).toBeInstanceOf(TarBundleError);
      const te = err as TarBundleError;
      expect(te.code).toBe('NON_COMMERCIAL_ASSET');
      expect(te.offendingAssets?.length).toBe(4);
    }

    const stripped = exportProjectBundle(store, town.id, {
      commercialOnly: true,
      stripNc: true,
      exportedAt: '2026-12-25T00:00:00.000Z',
    });
    expect(stripped.manifest.commercialOnly).toBe(true);
    expect(stripped.manifest.omittedAssets).toHaveLength(4);
    expect(stripped.manifest.files.every((f) => f.commercialUseAllowed)).toBe(true);

    const destStore = new ProjectStore({ worldsDir: join(base, 'dest-worlds') });
    const imported = importProjectBundle(destStore, stripped.tgzBuffer, {
      projectId: 'sprite-voice-commercial',
    });
    const importedRoom = imported.project.rooms.find((r) => r.id === 'market-square')!;
    expect(importedRoom.neural.bakedSplat?.provenance.license).toBe('Apache-2.0');
    expect(
      importedRoom.neural.bakedSplat?.occupantAnchors?.['watch-keeper']?.standeeVisual,
    ).toBeUndefined();
    expect(
      importedRoom.neural.bakedSplat?.hotspotAnchors?.['square-brazier']?.standeeVisual,
    ).toBeUndefined();
    expect(imported.project.rpg?.voiceStems?.map((s) => s.id)).toEqual(['watch-keeper-ok']);
  });

  it('infers non-commercial license in import-sprite --dry-run to match persisted save', async () => {
    const base = createTempDir('charter-import-sprite-dryrun-');
    const worldsDir = join(base, 'worlds');
    const store = new ProjectStore({ worldsDir });
    const town = createStarterTownProject('Dry Run License Cove');
    store.saveProject(town);

    await store.saveRoomSplat({
      projectId: town.id,
      roomId: 'market-square',
      buffer: Buffer.from(generateSyntheticChapelSplatPly(42)),
      formatHint: 'ply',
      generatorId: 'lingbot-world-1',
    });

    const sheetPath = join(base, 'keeper.png');
    writeFileSync(
      sheetPath,
      await sharp({
        create: {
          width: 64,
          height: 96,
          channels: 4,
          background: { r: 90, g: 160, b: 210, alpha: 1 },
        },
      })
        .png()
        .toBuffer(),
    );

    const logs: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    try {
      await runCli([
        'import-sprite',
        town.id,
        '--data-dir',
        base,
        '--room',
        'market-square',
        '--occupant',
        'watch-keeper',
        '--sheet',
        sheetPath,
        '--generator',
        'flux.2-dev',
        '--dry-run',
        '--json',
      ]);
      const dryPayload = JSON.parse(logs.join('\n')) as {
        imported: Array<{ license: string; dryRun?: boolean }>;
      };
      expect(dryPayload.imported[0]?.dryRun).toBe(true);
      expect(dryPayload.imported[0]?.license).toBe('NOASSERTION');

      logs.length = 0;
      await runCli([
        'import-sprite',
        town.id,
        '--data-dir',
        base,
        '--room',
        'market-square',
        '--occupant',
        'watch-keeper',
        '--sheet',
        sheetPath,
        '--generator',
        'flux.2-dev',
        '--json',
      ]);
      const realPayload = JSON.parse(logs.join('\n')) as {
        imported: Array<{ license: string }>;
      };
      expect(realPayload.imported[0]?.license).toBe('NOASSERTION');
    } finally {
      logSpy.mockRestore();
    }

    const persisted = store.getProject(town.id)!;
    const occProv = persisted.rooms
      .find((r) => r.id === 'market-square')
      ?.neural.bakedSplat?.occupantAnchors?.['watch-keeper']?.standeeVisual?.provenance;
    expect(occProv).toMatchObject({ license: 'NOASSERTION', commercialUseAllowed: false });
  });

  it('enforces <= 3 room cap and byte budget deterministically in SplatLruCache', () => {
    const c1 = makeSyntheticCloud(100); // 100 * (12+12+16+4) = 4,400 bytes
    const c2 = makeSyntheticCloud(100);
    const c3 = makeSyntheticCloud(100);
    const c4 = makeSyntheticCloud(100);
    expect(estimateDecodedSplatBytes(c1)).toBe(4_400);

    // 1. Room-count cap (maxRooms = 3) with LRU recency refresh
    const cache = new SplatLruCache({ maxRooms: 3, maxBytes: 100_000 });
    expect(cache.set('r1', c1)).toEqual([]);
    expect(cache.set('r2', c2)).toEqual([]);
    expect(cache.set('r3', c3)).toEqual([]);
    expect(cache.get('missing')).toBeUndefined();
    // Refresh r1 so r2 becomes least-recently-used
    expect(cache.get('r1')).toBe(c1);
    expect(cache.set('r4', c4)).toEqual(['r2']);
    expect(cache.has('r2')).toBe(false);
    expect(cache.keys()).toEqual(['r3', 'r1', 'r4']);

    // 2. Byte budget eviction (maxBytes = 9,000 fits at most 2 x 4,400 = 8,800 B)
    const byteCache = new SplatLruCache({ maxRooms: 3, maxBytes: 9_000 });
    byteCache.set('a', c1);
    byteCache.set('b', c2);
    expect(byteCache.set('c', c3)).toEqual(['a']);
    expect(byteCache.getStats().totalBytes).toBe(8_800);
    // Single item larger than maxBytes is refused cleanly without breaking existing budget
    const giant = makeSyntheticCloud(500); // 22,000 B > 9,000 B
    expect(byteCache.set('giant', giant)).toEqual([]);
    expect(byteCache.has('giant')).toBe(false);

    // Overwrite, delete, clear
    byteCache.set('b', c1);
    expect(byteCache.delete('b')).toBe(true);
    expect(byteCache.delete('nonexistent')).toBe(false);
    byteCache.clear();
    expect(byteCache.getStats().count).toBe(0);
    expect(byteCache.getStats().totalBytes).toBe(0);
  });
});

describe('PR 4B Deterministic .cwbundle.tgz Export/Import, Security Bounds, HTTP & CLI', () => {
  it('exports deterministic .cwbundle.tgz inspectable by real tar -tzf, enforces --commercial-only / --strip-nc, and round-trips cleanly', async () => {
    const base = createTempDir('charter-tar-rt-');
    const store = new ProjectStore({ worldsDir: join(base, 'worlds') });
    const town = createStarterTownProject('Lantern Cove');
    store.saveProject(town);

    const img = await generateSyntheticRoomImage(17, 640, 360);
    await store.saveRoomAnchor({
      projectId: town.id,
      roomId: 'market-square',
      slot: 'canonical',
      imageBuffer: img,
      providerId: 'zing-0.5', // Apache-2.0 (commercial OK)
    });
    await store.saveRoomAnchor({
      projectId: town.id,
      roomId: 'market-square',
      slot: 'architectural',
      imageBuffer: img,
      providerId: 'lingbot-world-2', // CC-BY-NC-SA-4.0 (NC)
    });
    await store.saveRoomAnchor({
      projectId: town.id,
      roomId: 'market-square',
      slot: 'entry:harbor-tavern',
      imageBuffer: img,
      providerId: 'zing-0.5',
    });
    await store.saveRoomAnchor({
      projectId: town.id,
      roomId: 'market-square',
      slot: 'variant:dusk-rain',
      imageBuffer: img,
      providerId: 'zing-0.5',
    });

    const plyBuf = Buffer.from(generateSyntheticChapelSplatPly(42));
    await store.saveRoomSplat({
      projectId: town.id,
      roomId: 'market-square',
      buffer: plyBuf,
      formatHint: 'ply',
      generatorId: 'flashworld', // CC-BY-NC-SA-4.0 (NC)
    });

    // Save an entryPose on the baked splat to prove multi-room continuity survives bundle round-trip
    const withPose = store.getProject(town.id)!;
    withPose.rooms[0]!.neural.bakedSplat!.entryPoses = {
      'harbor-tavern': { position: [0.5, 1.65, -1.0], yawDeg: -45, moveRadiusMeters: 3.5 },
    };
    store.saveProject(withPose);

    // 1. Deterministic SHA-256 across two exports with identical exportedAt
    const exp1 = exportProjectBundle(store, town.id, { exportedAt: '2026-12-10T00:00:00.000Z' });
    const exp2 = exportProjectBundle(store, town.id, { exportedAt: '2026-12-10T00:00:00.000Z' });
    expect(exp1.sha256).toBe(exp2.sha256);
    expect(Buffer.compare(exp1.tgzBuffer, exp2.tgzBuffer)).toBe(0);
    expect(exp1.manifest.omittedAssets).toEqual([]);

    // Verify with REAL OS `tar -tzf`
    const tgzFile = join(base, 'lantern-cove.cwbundle.tgz');
    writeFileSync(tgzFile, exp1.tgzBuffer);
    const tarList = execFileSync('tar', ['-tzf', tgzFile], { encoding: 'utf8' })
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    expect(tarList).toContain('bundle-manifest.json');
    expect(tarList).toContain('project.charter.json');
    expect(tarList.some((f) => f.startsWith('anchors/'))).toBe(true);
    expect(tarList.some((f) => f.startsWith('splats/'))).toBe(true);

    // 2. --commercial-only without --strip-nc fails with NON_COMMERCIAL_ASSET
    try {
      exportProjectBundle(store, town.id, { commercialOnly: true, stripNc: false });
      expect.unreachable('Expected NON_COMMERCIAL_ASSET error');
    } catch (err) {
      expect(err).toBeInstanceOf(TarBundleError);
      const te = err as TarBundleError;
      expect(te.code).toBe('NON_COMMERCIAL_ASSET');
      expect(te.offendingAssets?.length).toBe(2); // lingbot architectural anchor + flashworld splat
    }

    // 3. --commercial-only WITH --strip-nc strips NC assets and records omittedAssets[]
    const stripped = exportProjectBundle(store, town.id, {
      commercialOnly: true,
      stripNc: true,
      exportedAt: '2026-12-10T00:00:00.000Z',
    });
    expect(stripped.manifest.commercialOnly).toBe(true);
    expect(stripped.manifest.omittedAssets).toHaveLength(2);
    expect(stripped.manifest.files.every((f) => f.commercialUseAllowed)).toBe(true);

    // 4. Round-trip import full bundle + stripped bundle into a clean destination store
    const destStore = new ProjectStore({ worldsDir: join(base, 'dest-worlds') });
    const importedFull = importProjectBundle(destStore, exp1.tgzBuffer);
    expect(importedFull.project.id).toBe(town.id);
    const impRoom = importedFull.project.rooms.find((r) => r.id === 'market-square')!;
    expect(impRoom.neural.bakedSplat?.entryPoses?.['harbor-tavern']?.yawDeg).toBe(-45);
    expect(impRoom.neural.bakedSplat?.provenance.license).toBe('CC-BY-NC-SA-4.0');
    expect(destStore.readRoomSplatBuffer(importedFull.project.id, 'market-square')?.buffer.byteLength).toBe(
      plyBuf.byteLength,
    );

    const importedStripped = importProjectBundle(destStore, stripped.tgzBuffer, {
      projectId: 'lantern-cove-commercial',
    });
    expect(importedStripped.project.id).toBe('lantern-cove-commercial');
    expect(importedStripped.omittedAssets).toHaveLength(2);
    const commRoom = importedStripped.project.rooms.find((r) => r.id === 'market-square')!;
    expect(commRoom.neural.bakedSplat).toBeUndefined();
    expect(commRoom.neural.architecturalAnchor).toBeUndefined();
    expect(commRoom.neural.canonicalAnchor?.provenance.license).toBe('Apache-2.0');

    // Existing projectId rejected without overwrite, accepted with overwrite
    expect(() =>
      importProjectBundle(destStore, stripped.tgzBuffer, { projectId: 'lantern-cove-commercial' }),
    ).toThrow(/already exists/i);
    const overwritten = importProjectBundle(destStore, stripped.tgzBuffer, {
      projectId: 'lantern-cove-commercial',
      overwrite: true,
    });
    expect(overwritten.project.id).toBe('lantern-cove-commercial');
  });

  it('blocks gzip bombs, symlinks, hardlinks, traversals, tampered hashes, and leaves zero partial writes on disk', () => {
    const base = createTempDir('charter-tar-sec-');
    const worldsDir = join(base, 'worlds');
    const store = new ProjectStore({ worldsDir });

    const assertZeroLeakedDirs = () => {
      const entries = readdirSync(worldsDir);
      expect(entries).toEqual([]);
    };

    // 1. Gzip bomb (> maxDecompressedBytes)
    const bombGz = gzipSync(Buffer.alloc(128 * 1024, 0));
    expect(() =>
      importProjectBundle(store, bombGz, { maxDecompressedBytes: 32 * 1024 }),
    ).toThrow(/safety ceiling/i);
    assertZeroLeakedDirs();

    // 2. Corrupt gzip & empty payload
    expect(() => importProjectBundle(store, Buffer.alloc(0))).toThrow(/empty/i);
    expect(() => importProjectBundle(store, Buffer.from('not-a-gzip-stream'))).toThrow(/decompress/i);

    // 3. Symlink ('2'), hardlink ('1'), directory ('5'), FIFO ('6') rejected strictly
    for (const tf of ['1', '2', '3', '4', '5', '6', 'x']) {
      const badTar = makeCustomTypeflagTar('project.charter.json', tf);
      expect(() => decodeSafeUstar(badTar)).toThrow(/Non-regular tar entry typeflag/);
      expect(() => importProjectBundle(store, gzipDeterministic(badTar))).toThrow(
        /Non-regular tar entry typeflag/,
      );
    }
    assertZeroLeakedDirs();

    // 4. Path traversal & absolute path & bad checksum rejected
    const travTar = makeCustomTypeflagTar('../evil.json', '0', Buffer.from('{}'));
    expect(() => decodeSafeUstar(travTar)).toThrow(/Traversal/);

    const absTar = makeCustomTypeflagTar('/etc/passwd', '0', Buffer.from('x'));
    expect(() => decodeSafeUstar(absTar)).toThrow(/Absolute tar entry/);

    const badSumTar = makeCustomTypeflagTar('ok.json', '0', Buffer.from('{}'));
    badSumTar[10] = 0x5a; // corrupt header byte after checksum
    expect(() => decodeSafeUstar(badSumTar)).toThrow(/checksum mismatch/);

    // 5. Missing manifest, tampered SHA-256, undeclared extra file
    const noManifestTgz = gzipDeterministic(
      encodeDeterministicUstar([{ path: 'project.charter.json', data: Buffer.from('{}') }]),
    );
    expect(() => importProjectBundle(store, noManifestTgz)).toThrow(/missing required bundle-manifest/);

    const proj = WalkWorldProjectSchema.parse(createStarterTownProject('Hash Check'));
    const projBuf = Buffer.from(JSON.stringify(proj), 'utf8');
    const tamperedManifest = Buffer.from(
      JSON.stringify({
        schemaVersion: 1,
        projectId: proj.id,
        exportedAt: '2026-12-10T00:00:00.000Z',
        commercialOnly: false,
        files: [
          {
            path: 'project.charter.json',
            sha256: 'f'.repeat(64), // wrong hash
            byteLength: projBuf.byteLength,
            license: 'UNSPECIFIED',
            commercialUseAllowed: true,
          },
        ],
        omittedAssets: [],
      }),
      'utf8',
    );
    const tamperedTgz = gzipDeterministic(
      encodeDeterministicUstar([
        { path: 'project.charter.json', data: projBuf },
        { path: 'bundle-manifest.json', data: tamperedManifest },
      ]),
    );
    expect(() => importProjectBundle(store, tamperedTgz)).toThrow(/SHA-256 verification failed/);
    assertZeroLeakedDirs();
  });

  it('serves GET /bundle and POST /import-bundle over loopback HTTP with CSRF/Origin/size guards and runs real CLI bundle round-trip', async () => {
    const base = createTempDir('charter-bundle-http-');
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(base, 'worlds'),
      ledgerPath: join(base, 'ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
      bundleMaxBytes: 512 * 1024,
    });
    runningServers.push(srv);

    // Upload a FlashWorld (NC) splat onto chapel-nave so we can test 409 commercialOnly + 200 stripNc over HTTP
    const ply = Buffer.from(generateSyntheticChapelSplatPly(42));
    const upSplat = await fetch(
      `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat?format=ply&generatorId=flashworld`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Charter-Token': srv.csrfToken },
        body: ply,
      },
    );
    expect(upSplat.status).toBe(200);

    // 1. GET /bundle (full)
    const getFull = await fetch(`${srv.url}/api/projects/chapel-threshold/bundle`);
    expect(getFull.status).toBe(200);
    expect(getFull.headers.get('content-type')).toBe('application/gzip');
    expect(getFull.headers.get('x-content-type-options')).toBe(SECURITY_HEADERS['X-Content-Type-Options']);
    const fullBytes = Buffer.from(await getFull.arrayBuffer());
    expect(fullBytes.byteLength).toBeGreaterThan(1000);

    // 2. GET /bundle?commercialOnly=1 -> 409 NON_COMMERCIAL_ASSET
    const getNcBlocked = await fetch(`${srv.url}/api/projects/chapel-threshold/bundle?commercialOnly=1`);
    expect(getNcBlocked.status).toBe(409);
    const ncBody = (await getNcBlocked.json()) as { error: string; offendingAssets?: unknown[] };
    expect(ncBody.error).toBe('NON_COMMERCIAL_ASSET');
    expect(ncBody.offendingAssets?.length).toBe(1);

    // 3. GET /bundle?commercialOnly=1&stripNc=1 -> 200 with omitted header
    const getStripped = await fetch(`${srv.url}/api/projects/chapel-threshold/bundle?commercialOnly=1&stripNc=1`);
    expect(getStripped.status).toBe(200);
    expect(getStripped.headers.get('x-bundle-omitted-count')).toBe('1');
    const strippedBytes = Buffer.from(await getStripped.arrayBuffer());

    // 4. POST /import-bundle CSRF + Origin + binary + JSON import
    const noCsrf = await fetch(`${srv.url}/api/projects/import-bundle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/gzip' },
      body: strippedBytes,
    });
    expect(noCsrf.status).toBe(403);

    const badOrigin = await fetch(`${srv.url}/api/projects/import-bundle`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/gzip',
        'X-Charter-Token': srv.csrfToken,
        Origin: 'https://evil.example',
      },
      body: strippedBytes,
    });
    expect(badOrigin.status).toBe(403);

    const impBin = await fetch(`${srv.url}/api/projects/import-bundle?projectId=chapel-imported-bin`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/gzip',
        'X-Charter-Token': srv.csrfToken,
      },
      body: strippedBytes,
    });
    expect(impBin.status).toBe(201);
    const impBinJson = (await impBin.json()) as { project: { id: string }; omittedAssets: unknown[] };
    expect(impBinJson.project.id).toBe('chapel-imported-bin');
    expect(impBinJson.omittedAssets).toHaveLength(1);

    const impJson = await fetch(`${srv.url}/api/projects/import-bundle`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Charter-Token': srv.csrfToken,
      },
      body: JSON.stringify({
        base64Data: strippedBytes.toString('base64'),
        projectId: 'chapel-imported-json',
      }),
    });
    expect(impJson.status).toBe(201);

    // 5. Direct CLI parseBundleArgs + runCli coverage
    expect(parseBundleArgs(['--port', '4310'])).toBeNull();
    expect(() => parseBundleArgs(['bundle', 'unknown'])).toThrow(CliExitError);
    expect(() => parseBundleArgs(['bundle', 'export'])).toThrow(CliExitError);
    expect(() => parseBundleArgs(['bundle', 'export', 'chapel-threshold'])).toThrow(CliExitError);
    expect(() => parseBundleArgs(['bundle', 'import'])).toThrow(CliExitError);
    expect(() => parseBundleArgs(['bundle', 'export', 'id', '--bogus'])).toThrow(CliExitError);

    const cliOutFull = join(base, 'cli-full.cwbundle.tgz');
    const cliOutStrip = join(base, 'cli-strip.cwbundle.tgz');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await runCli(['bundle', '--help']);
      await runCli(['bundle', 'export', 'chapel-threshold', '--out', cliOutFull, '--data-dir', base]);
      expect(existsSync(cliOutFull)).toBe(true);

      await expect(
        runCli([
          'bundle',
          'export',
          'chapel-threshold',
          '--out',
          cliOutStrip,
          '--commercial-only',
          '--data-dir',
          base,
        ]),
      ).rejects.toThrow(/non-commercial/i);

      await runCli([
        'bundle',
        'export',
        'chapel-threshold',
        `--out=${cliOutStrip}`,
        '--commercial-only',
        '--strip-nc',
        `--data-dir=${base}`,
      ]);
      expect(existsSync(cliOutStrip)).toBe(true);

      await runCli([
        'bundle',
        'import',
        cliOutStrip,
        '--project-id=chapel-cli-reimported',
        '--data-dir',
        base,
      ]);
      expect(srv.store.getProject('chapel-cli-reimported')).not.toBeNull();

      await expect(
        runCli(['bundle', 'import', join(base, 'missing-file.cwbundle.tgz'), '--data-dir', base]),
      ).rejects.toThrow(/not found/i);
    } finally {
      logSpy.mockRestore();
    }

    // 6. Real child-process dist/server/cli.js smoke if built
    if (existsSync(CLI_DIST_PATH)) {
      const subOut = join(base, 'subproc.cwbundle.tgz');
      const expOut = execFileSync(
        process.execPath,
        [CLI_DIST_PATH, 'bundle', 'export', 'chapel-threshold', '--out', subOut, '--commercial-only', '--strip-nc', '--data-dir', base],
        { encoding: 'utf8' },
      );
      expect(JSON.parse(expOut.trim()).action).toBe('export');
      const impOut = execFileSync(
        process.execPath,
        [CLI_DIST_PATH, 'bundle', 'import', subOut, '--project-id', 'chapel-subproc', '--data-dir', base],
        { encoding: 'utf8' },
      );
      expect(JSON.parse(impOut.trim()).projectId).toBe('chapel-subproc');
    }
  });

  it('[c12bddac] handles 48-character room/occupant/hotspot/state IDs within USTAR limits and rejects bundles with missing declared assets on inspect/import', async () => {
    const base = createTempDir('charter-long-ids-');
    const store = new ProjectStore({ worldsDir: join(base, 'worlds') });

    const longRoomId = 'room-' + 'a'.repeat(43); // 48 chars
    const longOtherRoomId = 'room-' + 'b'.repeat(43); // 48 chars
    const longOccId = 'occ-' + 'c'.repeat(44); // 48 chars
    const longHotspotId = 'prop-' + 'd'.repeat(43); // 48 chars
    const longStateId = 'state-' + 'e'.repeat(18); // 24 chars

    const town = createStarterTownProject('Long Identifier Harbor');
    const r0 = town.rooms[0]!;
    r0.id = longRoomId;
    r0.occupants = [
      {
        id: longOccId,
        name: 'Long Id Watchman',
        role: 'npc',
        appearancePrompt: 'lantern watchman',
        waitForTrigger: true,
      },
    ];
    r0.interactables = [
      {
        id: longHotspotId,
        name: 'Long Id Mechanism',
        visualPrompt: 'brass mechanism',
        distanceHint: 'midground',
      },
    ];
    town.startingRoomId = longRoomId;
    town.rooms = [r0];
    town.exits = [];
    town.buildings = [];
    town.hubs = [];
    store.saveProject(town);

    const img = await generateSyntheticRoomImage(31, 640, 360);
    const entrySaved = await store.saveRoomAnchor({
      projectId: town.id,
      roomId: longRoomId,
      slot: `entry:${longOtherRoomId}`,
      imageBuffer: img,
      providerId: 'zing-0.5',
    });
    const entryFilename = entrySaved.anchorRef.relativePath.replace(/^anchors\//, '');
    expect(Buffer.byteLength(entryFilename, 'utf8')).toBeLessThanOrEqual(88);
    expect(Buffer.byteLength(entrySaved.anchorRef.relativePath, 'utf8')).toBeLessThanOrEqual(100);
    expect(store.readAnchorBuffer(town.id, entryFilename)).not.toBeNull();

    const plyBuf = Buffer.from(generateSyntheticChapelSplatPly(42));
    await store.saveRoomSplat({
      projectId: town.id,
      roomId: longRoomId,
      buffer: plyBuf,
      formatHint: 'ply',
      generatorId: 'lingbot-world-1',
      hotspotAnchors: {
        [longHotspotId]: {
          position: [0, 1, -2],
          propMachine: {
            initialState: longStateId,
            states: [{ id: longStateId, visible: true }],
            transitions: [],
          },
        },
      },
    });

    const spritePng = await sharp({
      create: { width: 64, height: 96, channels: 4, background: { r: 100, g: 140, b: 180, alpha: 1 } },
    })
      .png()
      .toBuffer();

    const occRes = await store.saveOccupantSprite({
      projectId: town.id,
      roomId: longRoomId,
      occupantId: longOccId,
      buffer: spritePng,
      license: 'MIT',
    });
    const occFile = occRes.standeeVisual.relativePath.replace(/^sprites\//, '');
    expect(Buffer.byteLength(occFile, 'utf8')).toBeLessThanOrEqual(88);
    expect(Buffer.byteLength(occRes.standeeVisual.relativePath, 'utf8')).toBeLessThanOrEqual(100);
    expect(store.readSpriteBuffer(town.id, occFile)).not.toBeNull();

    const propRes = await store.saveHotspotSprite({
      projectId: town.id,
      roomId: longRoomId,
      interactableId: longHotspotId,
      stateId: longStateId,
      buffer: spritePng,
      license: 'MIT',
    });
    const propFile = propRes.standeeVisual.relativePath.replace(/^sprites\//, '');
    expect(Buffer.byteLength(propFile, 'utf8')).toBeLessThanOrEqual(88);
    expect(Buffer.byteLength(propRes.standeeVisual.relativePath, 'utf8')).toBeLessThanOrEqual(100);
    expect(store.readSpriteBuffer(town.id, propFile)).not.toBeNull();

    // Export, inspect, and re-import must all succeed with zero FORBIDDEN_TAR_PATH or MISSING_ASSET
    const exported = exportProjectBundle(store, town.id, { commercialOnly: true });
    const inspected = inspectProjectBundle(exported.tgzBuffer);
    expect(inspected.projectId).toBe(town.id);
    expect(inspected.bakedSplatCount).toBe(1);

    const destStore = new ProjectStore({ worldsDir: join(base, 'dest-worlds') });
    const reimported = importProjectBundle(destStore, exported.tgzBuffer);
    expect(destStore.readSpriteBuffer(reimported.project.id, occFile)).not.toBeNull();
    expect(destStore.readSpriteBuffer(reimported.project.id, propFile)).not.toBeNull();

    // A bundle whose project.charter.json references an asset absent from tar must fail MISSING_ASSET on inspect & import
    const brokenProj = store.getProject(town.id)!;
    const brokenProjBuf = Buffer.from(JSON.stringify(brokenProj), 'utf8');
    const brokenSha = (await import('node:crypto')).createHash('sha256').update(brokenProjBuf).digest('hex');
    const brokenManifestBuf = Buffer.from(
      JSON.stringify({
        schemaVersion: 1,
        projectId: brokenProj.id,
        exportedAt: '2026-12-10T00:00:00.000Z',
        commercialOnly: false,
        files: [
          {
            path: 'project.charter.json',
            sha256: brokenSha,
            byteLength: brokenProjBuf.byteLength,
            license: 'UNSPECIFIED',
            commercialUseAllowed: true,
          },
        ],
        omittedAssets: [],
      }),
      'utf8',
    );
    const brokenTgz = gzipDeterministic(
      encodeDeterministicUstar([
        { path: 'project.charter.json', data: brokenProjBuf },
        { path: 'bundle-manifest.json', data: brokenManifestBuf },
      ]),
    );
    expect(() => inspectProjectBundle(brokenTgz)).toThrowError(TarBundleError);
    try {
      inspectProjectBundle(brokenTgz);
    } catch (err) {
      expect((err as TarBundleError).code).toBe('MISSING_ASSET');
    }
    expect(() => importProjectBundle(destStore, brokenTgz)).toThrowError(TarBundleError);
    try {
      importProjectBundle(destStore, brokenTgz);
    } catch (err) {
      expect((err as TarBundleError).code).toBe('MISSING_ASSET');
    }

    // Async verification & import paths must enforce the same MISSING_ASSET guard
    await expect(verifyAndDecodeProjectBundleAsync(brokenTgz)).rejects.toMatchObject({
      name: 'TarBundleError',
      code: 'MISSING_ASSET',
    });
    await expect(importProjectBundleAsync(destStore, brokenTgz)).rejects.toMatchObject({
      name: 'TarBundleError',
      code: 'MISSING_ASSET',
    });
  });

  it('[14b8172e] async archive compression/decompression produces byte-identical .tgz/.zip outputs off the event loop', async () => {
    const base = createTempDir('charter-async-arch-');
    const store = new ProjectStore({ worldsDir: join(base, 'worlds') });
    const town = createStarterTownProject('Async Archive Cove');
    store.saveProject(town);

    const plyBuf = Buffer.from(generateSyntheticChapelSplatPly(42));
    await store.saveRoomSplat({
      projectId: town.id,
      roomId: 'market-square',
      buffer: plyBuf,
      formatHint: 'ply',
      generatorId: 'lingbot-world-1',
    });

    const payload = Buffer.from('charter-worlds-async-test-'.repeat(2000), 'utf8');
    const gzSync = gzipDeterministic(payload);
    const gzAsync = await gzipDeterministicAsync(payload);
    expect(gzAsync.equals(gzSync)).toBe(true);

    const zipEntries = [
      { path: 'a.txt', data: payload },
      { path: 'nested/b.json', data: Buffer.from(JSON.stringify({ ok: true, pad: 'x'.repeat(4096) })) },
    ];
    const zipSync = encodeDeterministicZip(zipEntries);
    const zipAsync = await encodeDeterministicZipAsync(zipEntries);
    expect(zipAsync.equals(zipSync)).toBe(true);

    const expSync = exportProjectBundle(store, town.id, { exportedAt: '2026-12-10T00:00:00.000Z' });
    const expAsync = await exportProjectBundleAsync(store, town.id, { exportedAt: '2026-12-10T00:00:00.000Z' });
    expect(expAsync.sha256).toBe(expSync.sha256);
    expect(expAsync.tgzBuffer.equals(expSync.tgzBuffer)).toBe(true);

    const destStore = new ProjectStore({ worldsDir: join(base, 'dest-worlds') });
    const impAsync = await importProjectBundleAsync(destStore, expAsync.tgzBuffer, {
      projectId: 'async-reimported',
    });
    expect(impAsync.project.id).toBe('async-reimported');

    const engSync = exportEnginePack(store, town.id, {
      target: 'unity',
      returnZipBuffer: true,
      exportedAt: '2026-12-10T00:00:00.000Z',
    });
    const engAsync = await exportEnginePackAsync(store, town.id, {
      target: 'unity',
      returnZipBuffer: true,
      exportedAt: '2026-12-10T00:00:00.000Z',
    });
    expect(engAsync.zipSha256).toBe(engSync.zipSha256);
    expect(engAsync.zipBuffer!.equals(engSync.zipBuffer!)).toBe(true);
  });

  it('[a643c66f] fails closed with SHA256_MISMATCH on corrupt assets across exporters, inspect, and import', async () => {
    const base = createTempDir('charter-corrupt-asset-');
    const store = new ProjectStore({ worldsDir: join(base, 'worlds') });
    const town = createStarterTownProject('Integrity Harbor');
    store.saveProject(town);

    const plyBuf = Buffer.from(generateSyntheticChapelSplatPly(42));
    const saved = await store.saveRoomSplat({
      projectId: town.id,
      roomId: 'market-square',
      buffer: plyBuf,
      formatHint: 'ply',
      generatorId: 'lingbot-world-1',
    });
    const splatRelPath = saved.splatRef.relativePath;

    // Export a valid baseline bundle before tampering
    const validExport = exportProjectBundle(store, town.id, {
      exportedAt: '2026-12-10T00:00:00.000Z',
    });

    // Tamper the on-disk splat bytes without updating project.charter.json
    const tamperedBuf = Buffer.from(plyBuf);
    const lastIdx = tamperedBuf.byteLength - 1;
    tamperedBuf[lastIdx] = (tamperedBuf[lastIdx] ?? 0) ^ 0xff;
    writeFileSync(join(base, 'worlds', town.id, splatRelPath), tamperedBuf);

    const expectSha256Mismatch = (fn: () => unknown) => {
      let caught: unknown;
      try {
        fn();
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(TarBundleError);
      expect((caught as TarBundleError).code).toBe('SHA256_MISMATCH');
    };

    // All three exporters (+ async variant) must refuse to pack corrupted bytes with SHA256_MISMATCH
    expectSha256Mismatch(() => exportProjectBundle(store, town.id));
    await expect(exportProjectBundleAsync(store, town.id)).rejects.toMatchObject({
      name: 'TarBundleError',
      code: 'SHA256_MISMATCH',
    });
    expectSha256Mismatch(() => exportStaticPlayer(store, town.id, { returnZipBuffer: true }));
    expectSha256Mismatch(() =>
      exportEnginePack(store, town.id, { target: 'unity', returnZipBuffer: true }),
    );

    // Re-pack a bundle where bundle-manifest.json matches the tampered bytes,
    // while project.charter.json still declares the original digest/byteLength
    const { createHash } = await import('node:crypto');
    const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');
    const origProjBuf = Buffer.from(JSON.stringify(store.getProject(town.id)!), 'utf8');
    const reManifestFiles = validExport.manifest.files.map((f) => {
      if (f.path === 'project.charter.json') {
        return { ...f, sha256: sha256(origProjBuf), byteLength: origProjBuf.byteLength };
      }
      if (f.path === splatRelPath) {
        return { ...f, sha256: sha256(tamperedBuf), byteLength: tamperedBuf.byteLength };
      }
      return f;
    });
    const reManifestBuf = Buffer.from(
      JSON.stringify({ ...validExport.manifest, files: reManifestFiles }),
      'utf8',
    );
    const tamperedTarEntries: Array<{ path: string; data: Buffer }> = [
      { path: 'project.charter.json', data: origProjBuf },
      { path: splatRelPath, data: tamperedBuf },
      { path: 'bundle-manifest.json', data: reManifestBuf },
    ];
    for (const f of validExport.manifest.files) {
      if (f.path === 'project.charter.json' || f.path === splatRelPath) continue;
      if (f.path.startsWith('anchors/')) {
        const buf = store.readAnchorBuffer(town.id, f.path.slice('anchors/'.length));
        if (buf) tamperedTarEntries.push({ path: f.path, data: buf });
      }
    }
    const tamperedTgz = gzipDeterministic(encodeDeterministicUstar(tamperedTarEntries));
    const destStore = new ProjectStore({ worldsDir: join(base, 'dest-worlds') });

    expectSha256Mismatch(() => inspectProjectBundle(tamperedTgz));
    expectSha256Mismatch(() => importProjectBundle(destStore, tamperedTgz));
    await expect(verifyAndDecodeProjectBundleAsync(tamperedTgz)).rejects.toMatchObject({
      name: 'TarBundleError',
      code: 'SHA256_MISMATCH',
    });
    await expect(importProjectBundleAsync(destStore, tamperedTgz)).rejects.toMatchObject({
      name: 'TarBundleError',
      code: 'SHA256_MISMATCH',
    });
  });
});
