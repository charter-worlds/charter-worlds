// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// Regression tests for fail-closed commercial-only SPDX gates, manifest clamping,
// conservative duplicate-path merging, ambient stem validation/gating, and Studio/server parity.

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { generateSyntheticRoomImage } from '../src/server/anchor-codec.js';
import { ProjectStore } from '../src/server/project-store.js';
import {
  TarBundleError,
  auditProjectWorkspace,
  collectExportProjectAssets,
  encodeDeterministicUstar,
  exportProjectBundle,
  inspectProjectBundle,
} from '../src/server/tar-bundle.js';
import {
  AmbientSpecSchema,
  BundleManifestFileEntrySchema,
  WalkWorldProjectSchema,
  createStarterTownProject,
  enumerateDeclaredProjectAssets,
  inferAssetLicenseProvenance,
  isLicenseCommerciallyPermissive,
  isNonCommercialAsset,
  type SpdxAssetLicense,
  type WalkWorldProject,
} from '../src/shared/schema.js';
import { generateSyntheticChapelSplatPly } from '../src/shared/splat-codec.js';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'charter-commercial-gates-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

async function makeTinySpritePng(): Promise<Buffer> {
  return sharp({
    create: {
      width: 64,
      height: 128,
      channels: 4,
      background: { r: 120, g: 180, b: 220, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

function makeTinyWav(): Buffer {
  const sampleRate = 16000;
  const numSamples = 1600;
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Fail-closed commercial-only SPDX gates', () => {
  it('treats UNSPECIFIED, CC-BY-NC-4.0, CC-BY-NC-SA-4.0, and NOASSERTION as non-commercial', () => {
    expect(isLicenseCommerciallyPermissive('UNSPECIFIED')).toBe(false);
    expect(isLicenseCommerciallyPermissive('CC-BY-NC-4.0')).toBe(false);
    expect(isLicenseCommerciallyPermissive('CC-BY-NC-SA-4.0')).toBe(false);
    expect(isLicenseCommerciallyPermissive('NOASSERTION')).toBe(false);

    expect(isLicenseCommerciallyPermissive('MIT')).toBe(true);
    expect(isLicenseCommerciallyPermissive('Apache-2.0')).toBe(true);
    expect(isLicenseCommerciallyPermissive('CC0-1.0')).toBe(true);
    expect(isLicenseCommerciallyPermissive('PROPRIETARY')).toBe(true);

    expect(inferAssetLicenseProvenance(undefined)).toEqual({
      license: 'UNSPECIFIED',
      commercialUseAllowed: false,
    });
    expect(inferAssetLicenseProvenance('')).toEqual({
      license: 'UNSPECIFIED',
      commercialUseAllowed: false,
    });
    expect(inferAssetLicenseProvenance('unknown-model')).toEqual({
      license: 'UNSPECIFIED',
      commercialUseAllowed: false,
    });

    const nonPermissive: SpdxAssetLicense[] = [
      'CC-BY-NC-4.0',
      'CC-BY-NC-SA-4.0',
      'NOASSERTION',
      'UNSPECIFIED',
    ];
    for (const license of nonPermissive) {
      expect(isNonCommercialAsset({ license, commercialUseAllowed: true })).toBe(true);
      expect(isNonCommercialAsset({ license, commercialUseAllowed: false })).toBe(true);
    }
    expect(isNonCommercialAsset({ license: 'MIT', commercialUseAllowed: false })).toBe(true);
    expect(isNonCommercialAsset({ license: 'MIT', commercialUseAllowed: true })).toBe(false);
  });

  it('clamps BundleManifestFileEntrySchema.commercialUseAllowed and flags tampered manifests in inspectProjectBundle', async () => {
    const clampedNc = BundleManifestFileEntrySchema.parse({
      path: 'anchors/room.canonical.jpg',
      sha256: 'a'.repeat(64),
      byteLength: 1024,
      license: 'CC-BY-NC-4.0',
      commercialUseAllowed: true,
    });
    expect(clampedNc.commercialUseAllowed).toBe(false);

    const clampedUnspecified = BundleManifestFileEntrySchema.parse({
      path: 'sprites/hero.webp',
      sha256: 'b'.repeat(64),
      byteLength: 2048,
      license: 'UNSPECIFIED',
      commercialUseAllowed: true,
    });
    expect(clampedUnspecified.commercialUseAllowed).toBe(false);

    // Craft a third-party .cwbundle.tgz claiming commercialUseAllowed: true on CC-BY-NC-4.0
    const town = createStarterTownProject('External Bundle Test');
    const projBuf = Buffer.from(JSON.stringify(town, null, 2) + '\n', 'utf8');
    const anchorBuf = await generateSyntheticRoomImage(7, 640, 360);
    const rawManifest = {
      schemaVersion: 1,
      projectId: town.id,
      exportedAt: '2026-12-28T00:00:00.000Z',
      commercialOnly: true,
      files: [
        {
          path: 'anchors/market-square.canonical.jpg',
          sha256: sha256Hex(anchorBuf),
          byteLength: anchorBuf.byteLength,
          license: 'CC-BY-NC-4.0',
          commercialUseAllowed: true,
        },
        {
          // Legacy project.charter.json with UNSPECIFIED must still be exempted
          path: 'project.charter.json',
          sha256: sha256Hex(projBuf),
          byteLength: projBuf.byteLength,
          license: 'UNSPECIFIED',
          commercialUseAllowed: true,
        },
      ],
      omittedAssets: [],
    };
    const manifestBuf = Buffer.from(JSON.stringify(rawManifest, null, 2) + '\n', 'utf8');
    const tgz = gzipSync(
      encodeDeterministicUstar([
        { path: 'anchors/market-square.canonical.jpg', data: anchorBuf },
        { path: 'bundle-manifest.json', data: manifestBuf },
        { path: 'project.charter.json', data: projBuf },
      ]),
    );

    const inspected = inspectProjectBundle(tgz);
    expect(inspected.commercialSafe).toBe(false);
    expect(inspected.nonCommercialAssets).toEqual([
      { path: 'anchors/market-square.canonical.jpg', license: 'CC-BY-NC-4.0' },
    ]);
    // Manifest entry itself was clamped by BundleManifestFileEntrySchema
    const anchorManifestEntry = inspected.manifest.files.find(
      (f) => f.path === 'anchors/market-square.canonical.jpg',
    );
    expect(anchorManifestEntry?.commercialUseAllowed).toBe(false);

    // Legacy bundle with ONLY project.charter.json (UNSPECIFIED) and commercial anchor must be commercialSafe: true
    const cleanManifest = {
      ...rawManifest,
      files: [
        {
          path: 'anchors/market-square.canonical.jpg',
          sha256: sha256Hex(anchorBuf),
          byteLength: anchorBuf.byteLength,
          license: 'MIT',
          commercialUseAllowed: true,
        },
        {
          path: 'project.charter.json',
          sha256: sha256Hex(projBuf),
          byteLength: projBuf.byteLength,
          license: 'UNSPECIFIED',
          commercialUseAllowed: true,
        },
      ],
    };
    const cleanTgz = gzipSync(
      encodeDeterministicUstar([
        { path: 'anchors/market-square.canonical.jpg', data: anchorBuf },
        { path: 'bundle-manifest.json', data: Buffer.from(JSON.stringify(cleanManifest)) },
        { path: 'project.charter.json', data: projBuf },
      ]),
    );
    const cleanInspected = inspectProjectBundle(cleanTgz);
    expect(cleanInspected.commercialSafe).toBe(true);
    expect(cleanInspected.nonCommercialAssets).toEqual([]);
  });

  it('merges duplicate relativePath references conservatively so NC status is never masked', async () => {
    const base = makeTempDir();
    const store = new ProjectStore({ worldsDir: join(base, 'worlds') });
    const town = createStarterTownProject('Duplicate Path Town');
    store.saveProject(town);

    const img = await generateSyntheticRoomImage(11, 640, 360);
    const saved = await store.saveRoomAnchor({
      projectId: town.id,
      roomId: town.rooms[0]!.id,
      slot: 'canonical',
      imageBuffer: img,
      license: 'MIT',
    });

    // Attach a second reference to the SAME relativePath with CC-BY-NC-4.0
    const proj = structuredClone(saved.project) as WalkWorldProject;
    const sharedAnchor = proj.rooms[0]!.neural.canonicalAnchor!;
    proj.rooms[0]!.neural.architecturalAnchor = {
      ...structuredClone(sharedAnchor),
      architecturalOnly: true,
      provenance: {
        ...sharedAnchor.provenance,
        license: 'CC-BY-NC-4.0',
        commercialUseAllowed: false,
      },
    };
    store.saveProject(proj);

    const enumerated = enumerateDeclaredProjectAssets(proj);
    expect(enumerated).toHaveLength(1);
    expect(enumerated[0]!.path).toBe(sharedAnchor.relativePath);
    expect(enumerated[0]!.license).toBe('CC-BY-NC-4.0');
    expect(enumerated[0]!.commercialUseAllowed).toBe(false);

    const audit = auditProjectWorkspace(store, town.id, { commercialOnly: true });
    expect(audit.commercialReady).toBe(false);
    expect(audit.ok).toBe(false);
    expect(audit.nonCommercialAssets).toEqual([
      { path: sharedAnchor.relativePath, license: 'CC-BY-NC-4.0' },
    ]);
  });

  it('defaults omitted upload licenses and missing provenance to UNSPECIFIED / commercialUseAllowed: false while allowing local authoring', async () => {
    const base = makeTempDir();
    const store = new ProjectStore({ worldsDir: join(base, 'worlds') });
    const town = createStarterTownProject('Unspecified Upload Town');
    const room = town.rooms[0]!;
    room.occupants.push({
      id: 'npc-guard',
      name: 'Gate Guard',
      role: 'guard',
      appearancePrompt: 'Weathered watchman',
      waitForTrigger: false,
    });
    room.interactables.push({
      id: 'prop-chest',
      name: 'Iron Chest',
      visualPrompt: 'A sturdy iron-bound chest',
      distanceHint: 'midground',
    });
    store.saveProject(town);

    const plyBuf = Buffer.from(generateSyntheticChapelSplatPly(48));
    await store.saveRoomSplat({
      projectId: town.id,
      roomId: room.id,
      buffer: plyBuf,
      formatHint: 'ply',
      license: 'MIT',
    });

    const spritePng = await makeTinySpritePng();
    const occUpload = await store.saveOccupantSprite({
      projectId: town.id,
      roomId: room.id,
      occupantId: 'npc-guard',
      buffer: spritePng,
      kind: 'cutout-1dir',
    });
    expect(occUpload.standeeVisual.provenance?.license).toBe('UNSPECIFIED');
    expect(occUpload.standeeVisual.provenance?.commercialUseAllowed).toBe(false);

    const propUpload = await store.saveHotspotSprite({
      projectId: town.id,
      roomId: room.id,
      interactableId: 'prop-chest',
      buffer: spritePng,
      kind: 'cutout-1dir',
    });
    expect(propUpload.standeeVisual.provenance?.license).toBe('UNSPECIFIED');
    expect(propUpload.standeeVisual.provenance?.commercialUseAllowed).toBe(false);

    const voiceUpload = store.saveVoiceStem({
      projectId: town.id,
      stemId: 'guard-hello',
      buffer: makeTinyWav(),
      normalizeWav: false,
    });
    expect(voiceUpload.voiceStem.provenance?.license).toBe('UNSPECIFIED');
    expect(voiceUpload.voiceStem.provenance?.commercialUseAllowed).toBe(false);

    // Local authoring (non-commercial) remains unblocked
    const localAudit = auditProjectWorkspace(store, town.id, { commercialOnly: false });
    expect(localAudit.ok).toBe(true);
    expect(localAudit.commercialReady).toBe(false);
    expect(localAudit.nonCommercialAssets).toHaveLength(3);

    // Commercial-only audit and export fail closed
    const commercialAudit = auditProjectWorkspace(store, town.id, { commercialOnly: true });
    expect(commercialAudit.ok).toBe(false);
    expect(() =>
      exportProjectBundle(store, town.id, { commercialOnly: true, stripNc: false }),
    ).toThrow(TarBundleError);

    // --strip-nc removes all three UNSPECIFIED assets cleanly
    const stripped = exportProjectBundle(store, town.id, { commercialOnly: true, stripNc: true });
    expect(stripped.manifest.omittedAssets).toHaveLength(3);
    const inspected = inspectProjectBundle(stripped.tgzBuffer);
    expect(inspected.commercialSafe).toBe(true);

    // Also verify legacy project with omitted provenance parses cleanly and fails closed
    const legacyProj = structuredClone(store.getProject(town.id)!) as WalkWorldProject;
    delete legacyProj.rooms[0]!.neural.bakedSplat!.occupantAnchors!['npc-guard']!.standeeVisual!.provenance;
    delete legacyProj.rpg!.voiceStems![0]!.provenance;
    const reparsed = WalkWorldProjectSchema.parse(legacyProj);
    store.saveProject(reparsed);
    const legacyAudit = auditProjectWorkspace(store, town.id, { commercialOnly: true });
    expect(legacyAudit.commercialReady).toBe(false);
    expect(legacyAudit.ok).toBe(false);
  });

  it('validates AmbientSpecSchema.localAmbientStem paths and gates ambient stems in audit and export', async () => {
    const baseAmbient = {
      timeOfDay: 'dusk' as const,
      lightingPrompt: 'Amber lanterns',
      foleyAudioCues: ['distant wind'],
    };

    for (const badPath of [
      '../escape.wav',
      '/etc/passwd',
      'ambient\\wind.wav',
      'https://example.com/wind.wav',
      'ambient/bad\0null.wav',
    ]) {
      expect(() =>
        AmbientSpecSchema.parse({ ...baseAmbient, localAmbientStem: badPath }),
      ).toThrow();
    }

    const parsedValid = AmbientSpecSchema.parse({
      ...baseAmbient,
      localAmbientStem: 'ambient/chapel-wind.wav',
      ambientStemProvenance: { license: 'CC-BY-NC-4.0', commercialUseAllowed: true },
    });
    expect(parsedValid.localAmbientStem).toBe('ambient/chapel-wind.wav');
    expect(parsedValid.ambientStemProvenance?.commercialUseAllowed).toBe(false);

    const base = makeTempDir();
    const store = new ProjectStore({ worldsDir: join(base, 'worlds') });
    const town = createStarterTownProject('Ambient Gate Town');
    town.rooms[0]!.ambient.localAmbientStem = 'ambient/chapel-wind.wav';
    // Omit ambientStemProvenance -> defaults to UNSPECIFIED / non-commercial
    store.saveProject(town);

    const ambientDir = join(base, 'worlds', town.id, 'ambient');
    mkdirSync(ambientDir, { recursive: true });
    writeFileSync(join(ambientDir, 'chapel-wind.wav'), makeTinyWav());

    const auditBlocked = auditProjectWorkspace(store, town.id, { commercialOnly: true });
    expect(auditBlocked.commercialReady).toBe(false);
    expect(auditBlocked.ok).toBe(false);
    expect(auditBlocked.nonCommercialAssets).toEqual([
      { path: 'ambient/chapel-wind.wav', license: 'UNSPECIFIED' },
    ]);

    expect(() =>
      collectExportProjectAssets(store, town.id, { commercialOnly: true, stripNc: false }),
    ).toThrow(TarBundleError);

    const stripped = exportProjectBundle(store, town.id, { commercialOnly: true, stripNc: true });
    expect(stripped.manifest.omittedAssets).toEqual([
      {
        path: 'ambient/chapel-wind.wav',
        reason: 'Stripped non-commercial asset (--commercial-only --strip-nc)',
        license: 'UNSPECIFIED',
      },
    ]);
    expect(inspectProjectBundle(stripped.tgzBuffer).commercialSafe).toBe(true);

    // Assign explicit commercial license -> passes audit, export, and bundle inspect
    const commercialProj = structuredClone(store.getProject(town.id)!) as WalkWorldProject;
    commercialProj.rooms[0]!.ambient.ambientStemProvenance = {
      license: 'CC0-1.0',
      commercialUseAllowed: true,
    };
    store.saveProject(commercialProj);

    const auditOk = auditProjectWorkspace(store, town.id, { commercialOnly: true });
    expect(auditOk.commercialReady).toBe(true);
    expect(auditOk.ok).toBe(true);

    const cleanBundle = exportProjectBundle(store, town.id, { commercialOnly: true });
    const cleanInspect = inspectProjectBundle(cleanBundle.tgzBuffer);
    expect(cleanInspect.commercialSafe).toBe(true);
    expect(cleanInspect.manifest.files.some((f) => f.path === 'ambient/chapel-wind.wav')).toBe(true);
  });

  it('enumerates all nine asset categories and all four non-permissive states identically between shared helper and workspace auditor', async () => {
    const base = makeTempDir();
    const store = new ProjectStore({ worldsDir: join(base, 'worlds') });
    const town = createStarterTownProject('Full Parity Town');
    const room = town.rooms[0]!;
    room.occupants.push({
      id: 'occ-1',
      name: 'Warden',
      role: 'npc',
      appearancePrompt: 'Stone warden',
      waitForTrigger: false,
    });
    room.interactables.push({
      id: 'ia-1',
      name: 'Lantern',
      visualPrompt: 'Flickering brass lantern',
      distanceHint: 'midground',
    });
    store.saveProject(town);

    const img = await generateSyntheticRoomImage(5, 640, 360);
    await store.saveRoomAnchor({
      projectId: town.id,
      roomId: room.id,
      slot: 'canonical',
      imageBuffer: img,
      license: 'CC-BY-NC-4.0',
    });
    await store.saveRoomAnchor({
      projectId: town.id,
      roomId: room.id,
      slot: 'architectural',
      imageBuffer: img,
      license: 'CC-BY-NC-SA-4.0',
    });
    await store.saveRoomAnchor({
      projectId: town.id,
      roomId: room.id,
      slot: `entry:${town.rooms[1]!.id}`,
      imageBuffer: img,
      license: 'NOASSERTION',
    });
    await store.saveRoomAnchor({
      projectId: town.id,
      roomId: room.id,
      slot: 'variant:night',
      imageBuffer: img,
      license: 'UNSPECIFIED',
    });

    const plyBuf = Buffer.from(generateSyntheticChapelSplatPly(48));
    await store.saveRoomSplat({
      projectId: town.id,
      roomId: room.id,
      buffer: plyBuf,
      formatHint: 'ply',
      license: 'CC-BY-NC-SA-4.0',
    });

    const spritePng = await makeTinySpritePng();
    await store.saveOccupantSprite({
      projectId: town.id,
      roomId: room.id,
      occupantId: 'occ-1',
      buffer: spritePng,
      kind: 'cutout-1dir',
      license: 'CC-BY-NC-4.0',
    });

    const hsRes = await store.saveHotspotSprite({
      projectId: town.id,
      roomId: room.id,
      interactableId: 'ia-1',
      buffer: spritePng,
      kind: 'cutout-1dir',
      license: 'NOASSERTION',
    });

    // Add propMachine state sprite + ambient stem + voice stem
    const withState = structuredClone(hsRes.project) as WalkWorldProject;
    const pin = withState.rooms[0]!.neural.bakedSplat!.hotspotAnchors!['ia-1']!;
    pin.propMachine = {
      initialState: 'lit',
      states: [
        {
          id: 'lit',
          label: 'Lit',
          visible: true,
          standeeVisual: {
            ...structuredClone(pin.standeeVisual!),
            relativePath: 'sprites/state-lit.webp',
            provenance: {
              license: 'UNSPECIFIED',
              commercialUseAllowed: false,
            },
          },
        },
      ],
      transitions: [],
    };
    withState.rooms[0]!.ambient.localAmbientStem = 'ambient/dusk-drone.wav';
    withState.rooms[0]!.ambient.ambientStemProvenance = {
      license: 'CC-BY-NC-4.0',
      commercialUseAllowed: false,
    };
    store.saveProject(withState);

    store.saveVoiceStem({
      projectId: town.id,
      stemId: 'warden-line',
      buffer: makeTinyWav(),
      normalizeWav: false,
      license: 'NOASSERTION',
    });

    const finalProject = store.getProject(town.id)!;
    const sharedNc = enumerateDeclaredProjectAssets(finalProject)
      .filter((a) => isNonCommercialAsset(a))
      .map((a) => ({ path: a.path, license: a.license }));
    const serverAudit = auditProjectWorkspace(store, town.id, { commercialOnly: true });

    expect(sharedNc).toEqual(serverAudit.nonCommercialAssets);
    expect(sharedNc).toHaveLength(10); // 4 anchors + 1 splat + 3 sprites (occ, hotspot, prop state) + 1 ambient + 1 voice
    const licenses = new Set(sharedNc.map((a) => a.license));
    expect(licenses).toEqual(
      new Set(['CC-BY-NC-4.0', 'CC-BY-NC-SA-4.0', 'NOASSERTION', 'UNSPECIFIED']),
    );
  });
});
