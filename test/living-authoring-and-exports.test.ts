// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/living-authoring-and-exports.test.ts
// PR 10D real-boundary tests: straight-RGBA border-dilated <= 128 KiB WebP standee codec,
// Studio sprite upload/serve endpoints, .cwbundle / static-player / --strip-nc SPDX round-trip,
// frozen cw_schema_version: "1.0" CW_Occupant_* glTF markers, and multi-engine pack exports.

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import {
  exportEnginePack,
  type EngineExportTarget,
  type EngineWorldManifest,
} from '../src/server/engine-exporter.js';
import { exportStaticPlayer, startPlayerServer } from '../src/server/player-exporter.js';
import { ProjectStore } from '../src/server/project-store.js';
import {
  SPRITE_OUTPUT_MAX_BYTES,
  SPRITE_UPLOAD_MAX_BYTES,
  SpriteCodecError,
  dilateStraightRgbaBorder,
  encodeStandeeSpriteWebp,
} from '../src/server/sprite-codec.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import {
  TarBundleError,
  exportProjectBundle,
  importProjectBundle,
} from '../src/server/tar-bundle.js';
import {
  CW_SCHEMA_VERSION,
  GLB_CHUNK_JSON,
  GLB_MAGIC,
  GLB_VERSION,
  buildRoomCollisionGlb,
} from '../src/shared/glb-writer.js';
import { createStarterTownProject } from '../src/shared/schema.js';
import { generateSyntheticChapelSplatPly } from '../src/shared/splat-codec.js';
import { encodeWalkGridRle } from '../src/shared/walk-grid.js';
import { importFromWorldForge } from '../src/shared/wf-importer.js';

const CHAPEL_FIXTURE = resolve(process.cwd(), 'fixtures/chapel-threshold.json');
const tempDirs: string[] = [];
const runningServers: StudioServerInstance[] = [];
const runningPlayerServers: Array<{ close(): Promise<void> }> = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function createSyntheticStandeePng(width: number, height: number): Promise<Buffer> {
  const rgba = Buffer.alloc(width * height * 4, 0);
  // Paint an opaque colorful figure silhouette in the center surrounded by transparent border
  const x0 = Math.floor(width * 0.25);
  const x1 = Math.floor(width * 0.75);
  const y0 = Math.floor(height * 0.15);
  const y1 = Math.floor(height * 0.9);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * width + x) * 4;
      rgba[idx] = 210;
      rgba[idx + 1] = 140;
      rgba[idx + 2] = 60;
      rgba[idx + 3] = 255;
    }
  }
  return sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

function parseGlbDoc(bytes: Uint8Array): {
  nodes: Array<{
    name: string;
    translation?: [number, number, number];
    rotation?: [number, number, number, number];
    extras?: Record<string, unknown>;
  }>;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(view.getUint32(0, true)).toBe(GLB_MAGIC);
  expect(view.getUint32(4, true)).toBe(GLB_VERSION);
  const jsonLen = view.getUint32(12, true);
  expect(view.getUint32(16, true)).toBe(GLB_CHUNK_JSON);
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen))) as {
    nodes: Array<{
      name: string;
      translation?: [number, number, number];
      rotation?: [number, number, number, number];
      extras?: Record<string, unknown>;
    }>;
  };
}

afterEach(async () => {
  while (runningServers.length > 0) {
    await runningServers.pop()!.close();
  }
  while (runningPlayerServers.length > 0) {
    await runningPlayerServers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('PR 10D Straight-RGBA Dilated WebP Standee Codec', () => {
  it('dilates opaque neighbor RGB into transparent pixels WITHOUT premultiplying straight RGBA', () => {
    // 3x3 image: center (1,1) opaque warm gold (200, 100, 50, 255); top-left (0,0) semi-transparent (200, 100, 50, 128);
    // adjacent (1,0) fully transparent (0, 0, 0, 0)
    const buf = new Uint8ClampedArray(3 * 3 * 4);
    const setPx = (x: number, y: number, r: number, g: number, b: number, a: number) => {
      const i = (y * 3 + x) * 4;
      buf[i] = r;
      buf[i + 1] = g;
      buf[i + 2] = b;
      buf[i + 3] = a;
    };
    setPx(1, 1, 200, 100, 50, 255);
    setPx(0, 0, 200, 100, 50, 128);

    const out = dilateStraightRgbaBorder(buf, 3, 3, 2);
    // Semi-transparent pixel (0,0) keeps straight un-premultiplied RGB (NEVER darkened to 100, 50, 25)
    expect([out[0], out[1], out[2], out[3]]).toEqual([200, 100, 50, 128]);
    // Transparent neighbor (1,0) receives dilated opaque RGB while alpha stays 0
    const idx10 = (0 * 3 + 1) * 4;
    expect([out[idx10], out[idx10 + 1], out[idx10 + 2], out[idx10 + 3]]).toEqual([200, 100, 50, 0]);
    // Opaque center stays untouched
    const idx11 = (1 * 3 + 1) * 4;
    expect([out[idx11], out[idx11 + 1], out[idx11 + 2], out[idx11 + 3]]).toEqual([200, 100, 50, 255]);
  });

  it('encodes 1-dir, 4-dir, and 8-dir sprites strictly <= 128 KiB with premultipliedAlpha: false', async () => {
    const png1 = await createSyntheticStandeePng(256, 384);
    const res1 = await encodeStandeeSpriteWebp(png1, { kind: 'cutout-1dir' });
    expect(res1.buffer.byteLength).toBeLessThanOrEqual(SPRITE_OUTPUT_MAX_BYTES);
    expect(res1.buffer.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(res1.buffer.subarray(8, 12).toString('ascii')).toBe('WEBP');
    expect(res1.frameCount).toBe(1);
    expect(res1.premultipliedAlpha).toBe(false);
    expect(res1.sha256).toMatch(/^[a-f0-9]{64}$/);

    const png4 = await createSyntheticStandeePng(515, 256); // intentionally non-multiple of 4
    const res4 = await encodeStandeeSpriteWebp(png4, { kind: 'turnaround-4dir' });
    expect(res4.frameCount).toBe(4);
    expect(res4.widthPx % 4).toBe(0);
    expect(res4.byteLength).toBeLessThanOrEqual(SPRITE_OUTPUT_MAX_BYTES);

    const png8 = await createSyntheticStandeePng(1027, 256); // non-multiple of 8
    const res8 = await encodeStandeeSpriteWebp(png8, { kind: 'turnaround-8dir' });
    expect(res8.frameCount).toBe(8);
    expect(res8.widthPx % 8).toBe(0);
    expect(res8.byteLength).toBeLessThanOrEqual(SPRITE_OUTPUT_MAX_BYTES);
  });

  it('rejects oversized (> 4 MiB) and invalid sprite buffers with structured SpriteCodecError codes', async () => {
    const huge = Buffer.alloc(SPRITE_UPLOAD_MAX_BYTES + 1, 0);
    await expect(encodeStandeeSpriteWebp(huge)).rejects.toMatchObject({
      name: 'SpriteCodecError',
      code: 'PAYLOAD_TOO_LARGE',
    });

    await expect(encodeStandeeSpriteWebp(Buffer.from('not-an-image', 'utf8'))).rejects.toThrow(
      SpriteCodecError,
    );
    await expect(encodeStandeeSpriteWebp(Buffer.from('not-an-image', 'utf8'))).rejects.toMatchObject({
      code: 'INVALID_SPRITE',
    });
  });
});

describe('PR 10D Studio Sprite Endpoints, Packaging & Commercial SPDX Gate', () => {
  it('uploads/serves declared WebP sprites over Studio HTTP, round-trips .cwbundle & Static Player, and enforces --strip-nc', async () => {
    const rootDir = makeTempDir('cw-10d-studio-');
    const worldsDir = join(rootDir, 'worlds');
    const ledgerPath = join(rootDir, 'spend-ledger.json');
    const server = await createStudioServer({
      worldsDir,
      ledgerPath,
      host: '127.0.0.1',
      port: 0,
      chapelFixturePath: CHAPEL_FIXTURE,
    });
    runningServers.push(server);

    const boot = (await (await fetch(`${server.url}/api/bootstrap`)).json()) as {
      csrfToken: string;
    };
    const csrfHeaders = { 'X-Charter-Token': boot.csrfToken };

    // Load chapel-threshold and find an occupant in chapel-entrance
    const projRes = (await (await fetch(`${server.url}/api/projects/chapel-threshold`)).json()) as {
      project: ReturnType<typeof createStarterTownProject>;
    };
    const entrance = projRes.project.rooms.find((r) => r.id === 'chapel-entrance')!;
    const occId = entrance.occupants[0]!.id;
    const samplePng = await createSyntheticStandeePng(200, 320);

    // 1. Before splat exists -> 409 SPLAT_REQUIRED
    const preSplat = await fetch(
      `${server.url}/api/projects/chapel-threshold/rooms/chapel-entrance/occupants/${occId}/sprite`,
      {
        method: 'POST',
        headers: { ...csrfHeaders, 'Content-Type': 'application/octet-stream' },
        body: new Uint8Array(samplePng),
      },
    );
    expect(preSplat.status).toBe(409);
    const preBody = (await preSplat.json()) as { error: string };
    expect(preBody.error).toBe('SPLAT_REQUIRED');

    // 2. Upload synthetic chapel splat to chapel-entrance
    const plyBytes = generateSyntheticChapelSplatPly(42);
    const splatUpload = await fetch(
      `${server.url}/api/projects/chapel-threshold/rooms/chapel-entrance/splat?format=ply&generatorId=synthetic-chapel`,
      {
        method: 'POST',
        headers: { ...csrfHeaders, 'Content-Type': 'application/octet-stream' },
        body: new Uint8Array(plyBytes),
      },
    );
    expect(splatUpload.status).toBe(200);

    // 3. Upload sprite (CC0-1.0) -> 200 with premultipliedAlpha: false & <= 128 KiB
    const spriteUp = await fetch(
      `${server.url}/api/projects/chapel-threshold/rooms/chapel-entrance/occupants/${occId}/sprite?kind=turnaround-4dir&license=CC0-1.0`,
      {
        method: 'POST',
        headers: { ...csrfHeaders, 'Content-Type': 'application/octet-stream' },
        body: new Uint8Array(samplePng),
      },
    );
    expect(spriteUp.status).toBe(200);
    const spriteBody = (await spriteUp.json()) as {
      standeeVisual: {
        relativePath: string;
        frameCount: number;
        byteLength: number;
        premultipliedAlpha: boolean;
        provenance?: { license: string; commercialUseAllowed: boolean };
      };
    };
    expect(spriteBody.standeeVisual.relativePath).toMatch(/^sprites\/chapel-entrance-.*\.webp$/);
    expect(spriteBody.standeeVisual.frameCount).toBe(4);
    expect(spriteBody.standeeVisual.byteLength).toBeLessThanOrEqual(SPRITE_OUTPUT_MAX_BYTES);
    expect(spriteBody.standeeVisual.premultipliedAlpha).toBe(false);
    expect(spriteBody.standeeVisual.provenance?.license).toBe('CC0-1.0');

    // 4. GET declared sprite returns 200 image/webp; undeclared sprite returns 404
    const filename = spriteBody.standeeVisual.relativePath.replace(/^sprites\//, '');
    const getDeclared = await fetch(`${server.url}/api/projects/chapel-threshold/sprites/${filename}`);
    expect(getDeclared.status).toBe(200);
    expect(getDeclared.headers.get('content-type')).toBe('image/webp');
    const fetchedBuf = Buffer.from(await getDeclared.arrayBuffer());
    expect(fetchedBuf.byteLength).toBe(spriteBody.standeeVisual.byteLength);

    const getUndeclared = await fetch(
      `${server.url}/api/projects/chapel-threshold/sprites/not-declared.webp`,
    );
    expect(getUndeclared.status).toBe(404);

    // 5. .cwbundle.tgz round-trip preserves sprites/*.webp
    const store = new ProjectStore({ worldsDir });
    const exported = exportProjectBundle(store, 'chapel-threshold', { commercialOnly: true });
    expect(
      exported.manifest.files.some((f) => f.path === spriteBody.standeeVisual.relativePath),
    ).toBe(true);

    const importStore = new ProjectStore({ worldsDir: makeTempDir('cw-10d-import-') });
    const imported = importProjectBundle(importStore, exported.tgzBuffer, {
      projectId: 'chapel-roundtrip',
    });
    const roundtripRoom = imported.project.rooms.find((r) => r.id === 'chapel-entrance')!;
    expect(roundtripRoom.neural.bakedSplat?.occupantAnchors?.[occId]?.standeeVisual?.relativePath).toBe(
      spriteBody.standeeVisual.relativePath,
    );
    expect(importStore.readSpriteBuffer('chapel-roundtrip', filename)?.byteLength).toBe(
      spriteBody.standeeVisual.byteLength,
    );

    // 6. Static Player export + serve returns 200 image/webp for declared sprite and 404 for undeclared
    const playerOutDir = makeTempDir('cw-10d-player-');
    exportStaticPlayer(store, 'chapel-threshold', { outDir: playerOutDir });
    expect(existsSync(join(playerOutDir, spriteBody.standeeVisual.relativePath))).toBe(true);
    const playerSrv = await startPlayerServer({
      target: 'chapel-threshold',
      dataDir: rootDir,
      host: '127.0.0.1',
      port: 0,
    });
    runningPlayerServers.push(playerSrv);
    const pSprite = await fetch(`${playerSrv.url}/${spriteBody.standeeVisual.relativePath}`);
    expect(pSprite.status).toBe(200);
    expect(pSprite.headers.get('content-type')).toBe('image/webp');
    const pMissing = await fetch(`${playerSrv.url}/sprites/unknown.webp`);
    expect(pMissing.status).toBe(404);

    // 7. Re-upload sprite tagged CC-BY-NC-SA-4.0 -> commercialOnly throws; commercialOnly + stripNc clears ref cleanly
    const ncUpload = await fetch(
      `${server.url}/api/projects/chapel-threshold/rooms/chapel-entrance/occupants/${occId}/sprite?kind=cutout-1dir&license=CC-BY-NC-SA-4.0`,
      {
        method: 'POST',
        headers: { ...csrfHeaders, 'Content-Type': 'application/octet-stream' },
        body: new Uint8Array(samplePng),
      },
    );
    expect(ncUpload.status).toBe(200);

    expect(() => exportProjectBundle(store, 'chapel-threshold', { commercialOnly: true })).toThrow(
      TarBundleError,
    );
    const stripped = exportProjectBundle(store, 'chapel-threshold', {
      commercialOnly: true,
      stripNc: true,
    });
    expect(stripped.manifest.omittedAssets.some((o) => o.path.startsWith('sprites/'))).toBe(true);
    const strippedImportStore = new ProjectStore({ worldsDir: makeTempDir('cw-10d-stripped-') });
    const strippedImported = importProjectBundle(strippedImportStore, stripped.tgzBuffer);
    const strippedEntrance = strippedImported.project.rooms.find((r) => r.id === 'chapel-entrance')!;
    expect(strippedEntrance.neural.bakedSplat?.occupantAnchors?.[occId]?.standeeVisual).toBeUndefined();
  });
});

describe('PR 10D Frozen cw_schema_version: "1.0" GLB & Multi-Engine Exports', () => {
  it('emits cw_schema_version: "1.0" on room/hotspot/occupant nodes and deterministic CW_Occupant_* markers', () => {
    const project = createStarterTownProject('Schema Freeze Town', 'dark fantasy');
    const room = project.rooms[0]!;
    room.occupants = [
      {
        id: 'zeta-guard',
        name: 'Zeta Guard',
        role: 'guard',
        appearancePrompt: 'iron halberdier',
        waitForTrigger: true,
        dialogueId: 'guard-talk',
        engineEntityId: 'entity-zeta',
      },
      {
        id: 'alpha-pilgrim',
        name: 'Alpha Pilgrim',
        role: 'npc',
        appearancePrompt: 'hooded pilgrim',
        waitForTrigger: true,
        dialogueId: 'pilgrim-talk',
        engineEntityId: 'entity-alpha',
      },
    ];
    const cells = new Uint16Array(16).fill(0);
    const walkGrid = {
      version: 1 as const,
      cellSizeMeters: 0.25,
      width: 4,
      height: 4,
      originX: -0.5,
      originY: 0,
      originZ: -0.5,
      heightStepMeters: 0.002,
      rleBase64: encodeWalkGridRle(cells),
      sourceTransformHash: 'test-hash-10d',
      reachableCellCount: 16,
    };
    room.neural.bakedSplat = {
      relativePath: 'splats/room.ply',
      format: 'ply',
      byteLength: 1024,
      sha256: 'a'.repeat(64),
      occupantAnchors: {
        'zeta-guard': {
          position: [1.5, 0, -2.0],
          facingYawDeg: 90,
          collisionRadiusMeters: 0.35,
          interactRadiusMeters: 2.1,
          solid: true,
          dialogueId: 'guard-talk',
        },
        'alpha-pilgrim': {
          position: [-1.0, 0, -1.5],
          facingYawDeg: -45,
          collisionRadiusMeters: 0.3,
          interactRadiusMeters: 1.8,
          solid: true,
          dialogueId: 'pilgrim-talk',
          standeeVisual: {
            kind: 'turnaround-4dir',
            relativePath: 'sprites/alpha-pilgrim.webp',
            widthPx: 512,
            heightPx: 256,
            byteLength: 12_345,
            sha256: 'b'.repeat(64),
            frameCount: 4,
            worldWidthMeters: 0.72,
            worldHeightMeters: 1.72,
            premultipliedAlpha: false,
          },
        },
      },
      provenance: {
        generatorId: 'synthetic-chapel',
        bakedAt: '2026-12-12T00:00:00.000Z',
        license: 'Apache-2.0',
        commercialUseAllowed: true,
      },
    };

    const glb = buildRoomCollisionGlb(room, walkGrid, undefined, { roomExits: project.exits });
    const doc = parseGlbDoc(glb);

    const rootNode = doc.nodes[0]!;
    expect(rootNode.extras?.cw_schema_version).toBe(CW_SCHEMA_VERSION);
    expect(CW_SCHEMA_VERSION).toBe('1.0');

    const occNodes = doc.nodes.filter((n) => n.name.startsWith('CW_Occupant_'));
    // Sorted deterministically by occupantId
    expect(occNodes.map((n) => n.name)).toEqual([
      'CW_Occupant_alpha-pilgrim',
      'CW_Occupant_zeta-guard',
    ]);

    const alpha = occNodes[0]!;
    expect(alpha.translation).toEqual([-1.0, 0, -1.5]);
    expect(alpha.rotation).toHaveLength(4);
    expect(alpha.extras).toMatchObject({
      cw_schema_version: '1.0',
      cwKind: 'occupant',
      occupantId: 'alpha-pilgrim',
      entityId: 'entity-alpha',
      name: 'Alpha Pilgrim',
      role: 'npc',
      facingYawDeg: -45,
      collisionRadiusMeters: 0.3,
      interactRadiusMeters: 1.8,
      solid: true,
      dialogueId: 'pilgrim-talk',
      standeeSpritePath: 'sprites/alpha-pilgrim.webp',
      frameCount: 4,
      worldWidthMeters: 0.72,
      worldHeightMeters: 1.72,
    });
  });

  it('exports CW_Occupant_*, sprites/*, rpg/content-pack.json, and updated templates across all 4 targets', async () => {
    const worldsDir = makeTempDir('cw-10d-engine-');
    const store = new ProjectStore({ worldsDir });
    const project = importFromWorldForge(
      JSON.parse(readFileSync(CHAPEL_FIXTURE, 'utf8')),
    ).project;
    store.saveProject(project);

    // Attach synthetic splat + sprite + RPG dialogue on chapel-entrance
    const ply = generateSyntheticChapelSplatPly(42);
    await store.saveRoomSplat({
      projectId: project.id,
      roomId: 'chapel-entrance',
      buffer: Buffer.from(ply),
      formatHint: 'ply',
      generatorId: 'synthetic-chapel',
    });

    const entrance = store.getProject(project.id)!.rooms.find((r) => r.id === 'chapel-entrance')!;
    const occId = entrance.occupants[0]!.id;
    const png = await createSyntheticStandeePng(200, 300);
    const savedSprite = await store.saveOccupantSprite({
      projectId: project.id,
      roomId: 'chapel-entrance',
      occupantId: occId,
      buffer: png,
      kind: 'cutout-1dir',
      license: 'CC0-1.0',
    });

    // Enable RPG with a dialogue bound to the occupant
    const projWithRpg = savedSprite.project;
    projWithRpg.rpg = {
      enabled: true,
      seed: 42,
      rulesetId: 'standard-v1',
      playerName: 'Traveler',
      savePersistence: 'opt-in-browser',
      dialogues: [
        {
          id: 'pilgrim-greet',
          speakers: ['Pilgrim'],
          entryNodeId: 'start',
          nodes: {
            start: {
              id: 'start',
              speaker: 'Pilgrim',
              text: 'The crypt door stays barred until dawn.',
            },
          },
        },
      ],
      items: [],
      quests: [],
    };
    const entRoom = projWithRpg.rooms.find((r) => r.id === 'chapel-entrance')!;
    entRoom.occupants[0]!.dialogueId = 'pilgrim-greet';
    entRoom.neural.bakedSplat!.occupantAnchors![occId]!.dialogueId = 'pilgrim-greet';
    store.saveProject(projWithRpg);

    const targets: EngineExportTarget[] = ['godot', 'unity', 'ue5', 'gltf'];
    for (const target of targets) {
      const outDir = makeTempDir(`cw-10d-eng-${target}-`);
      const res = exportEnginePack(store, project.id, {
        target,
        outDir,
        commercialOnly: true,
      });

      const manifest = JSON.parse(
        readFileSync(join(outDir, 'world.cw.json'), 'utf8'),
      ) as EngineWorldManifest;
      expect(manifest.cwSchemaVersion).toBe('1.0');
      expect(manifest.rpgPackFile).toBe('rpg/content-pack.json');
      expect(manifest.spriteFiles).toContain(savedSprite.standeeVisual.relativePath);
      expect(existsSync(join(outDir, savedSprite.standeeVisual.relativePath))).toBe(true);
      expect(existsSync(join(outDir, 'rpg/content-pack.json'))).toBe(true);

      const rpgPackJson = JSON.parse(
        readFileSync(join(outDir, 'rpg/content-pack.json'), 'utf8'),
      ) as { cwSchemaVersion: string; contentPack: { dialogues?: Array<{ id: string }> } };
      expect(rpgPackJson.cwSchemaVersion).toBe('1.0');
      expect(rpgPackJson.contentPack.dialogues?.map((d) => d.id)).toContain('pilgrim-greet');

      const entManifest = manifest.rooms.find((r) => r.id === 'chapel-entrance')!;
      expect(entManifest.occupants).toHaveLength(1);
      expect(entManifest.occupants[0]).toMatchObject({
        occupantId: occId,
        dialogueId: 'pilgrim-greet',
        spriteFile: savedSprite.standeeVisual.relativePath,
        solid: true,
      });

      // Verify collision GLB has CW_Occupant_<occId> with cw_schema_version: "1.0"
      const colDoc = parseGlbDoc(readFileSync(join(outDir, entManifest.collisionGlbFile!)));
      const occNode = colDoc.nodes.find((n) => n.name === `CW_Occupant_${occId}`);
      expect(occNode?.extras?.cw_schema_version).toBe('1.0');
      expect(occNode?.extras?.dialogueId).toBe('pilgrim-greet');
      expect(occNode?.extras?.standeeSpritePath).toBe(savedSprite.standeeVisual.relativePath);

      const guide = readFileSync(join(outDir, 'IMPORT.md'), 'utf8');
      expect(guide).toContain('cw_schema_version: "1.0"');
      expect(guide).toContain('CW_Occupant_*');
      expect(guide).toContain('rpg/content-pack.json');

      if (target === 'godot') {
        const post = readFileSync(join(outDir, 'charter_collision_post_import.gd'), 'utf8');
        const ctrl = readFileSync(join(outDir, 'CharterRoomController.gd'), 'utf8');
        expect(post).toContain('CW_Occupant_');
        expect(post).toContain('StaticBody3D');
        expect(ctrl).toContain('signal occupant_interacted');
        expect(ctrl).toContain('interact_active_occupant');
      } else if (target === 'unity') {
        const setup = readFileSync(join(outDir, 'Editor/CharterWorldSetup.cs'), 'utf8');
        const trig = readFileSync(join(outDir, 'Scripts/CharterRoomTriggers.cs'), 'utf8');
        expect(setup).toContain('CW_Occupant_');
        expect(setup).toContain('CapsuleCollider');
        expect(trig).toContain('OccupantInteractedEvent');
        expect(trig).toContain('onOccupantInteracted');
        expect(trig).toContain('InteractActiveOccupant');
      } else if (target === 'ue5') {
        const py = readFileSync(join(outDir, 'import_charter_world.py'), 'utf8');
        expect(py).toContain('CW_Occupant_');
        expect(py).toContain('cw:occupant:');
        expect(py).toContain('cw:dialogue:');
      }

      expect(res.fileCount).toBeGreaterThanOrEqual(4);
    }
  });

  it('round-trips non-multiple-of-8 turnaround-8dir sprites across Studio HTTP, .cwbundle, Static Player, --strip-nc, and all 4 engine packs', async () => {
    const rootDir = makeTempDir('cw-8dir-e2e-');
    const worldsDir = join(rootDir, 'worlds');
    const ledgerPath = join(rootDir, 'spend-ledger.json');
    const server = await createStudioServer({
      worldsDir,
      ledgerPath,
      host: '127.0.0.1',
      port: 0,
      chapelFixturePath: CHAPEL_FIXTURE,
    });
    runningServers.push(server);

    const boot = (await (await fetch(`${server.url}/api/bootstrap`)).json()) as {
      csrfToken: string;
    };
    const csrfHeaders = { 'X-Charter-Token': boot.csrfToken };

    const projRes = (await (await fetch(`${server.url}/api/projects/chapel-threshold`)).json()) as {
      project: ReturnType<typeof createStarterTownProject>;
    };
    const entrance = projRes.project.rooms.find((r) => r.id === 'chapel-entrance')!;
    const occId = entrance.occupants[0]!.id;

    // Upload synthetic splat first
    const plyBytes = generateSyntheticChapelSplatPly(42);
    const splatUpload = await fetch(
      `${server.url}/api/projects/chapel-threshold/rooms/chapel-entrance/splat?format=ply&generatorId=synthetic-chapel`,
      {
        method: 'POST',
        headers: { ...csrfHeaders, 'Content-Type': 'application/octet-stream' },
        body: new Uint8Array(plyBytes),
      },
    );
    expect(splatUpload.status).toBe(200);

    // Intentionally non-multiple-of-8 width (515x192) for turnaround-8dir
    const png8 = await createSyntheticStandeePng(515, 192);
    const spriteUp = await fetch(
      `${server.url}/api/projects/chapel-threshold/rooms/chapel-entrance/occupants/${occId}/sprite?kind=turnaround-8dir&license=CC0-1.0`,
      {
        method: 'POST',
        headers: { ...csrfHeaders, 'Content-Type': 'application/octet-stream' },
        body: new Uint8Array(png8),
      },
    );
    expect(spriteUp.status).toBe(200);
    const spriteBody = (await spriteUp.json()) as {
      standeeVisual: {
        kind: string;
        relativePath: string;
        widthPx: number;
        heightPx: number;
        frameCount: number;
        byteLength: number;
        worldWidthMeters: number;
        worldHeightMeters: number;
        premultipliedAlpha: boolean;
        provenance?: { license: string; commercialUseAllowed: boolean };
      };
    };
    const vis = spriteBody.standeeVisual;
    expect(vis.kind).toBe('turnaround-8dir');
    expect(vis.frameCount).toBe(8);
    expect(vis.widthPx % 8).toBe(0);
    expect(vis.premultipliedAlpha).toBe(false);
    expect(vis.byteLength).toBeLessThanOrEqual(SPRITE_OUTPUT_MAX_BYTES);
    expect(vis.provenance?.license).toBe('CC0-1.0');
    expect(vis.provenance?.commercialUseAllowed).toBe(true);

    // Studio HTTP serve returns 200 image/webp with matching byteLength
    const filename = vis.relativePath.replace(/^sprites\//, '');
    const getDeclared = await fetch(`${server.url}/api/projects/chapel-threshold/sprites/${filename}`);
    expect(getDeclared.status).toBe(200);
    expect(getDeclared.headers.get('content-type')).toBe('image/webp');
    expect((await getDeclared.arrayBuffer()).byteLength).toBe(vis.byteLength);

    // .cwbundle.tgz commercial round-trip preserves 8-dir dimensions, premultipliedAlpha: false, and SPDX provenance
    const store = new ProjectStore({ worldsDir });
    const exported = exportProjectBundle(store, 'chapel-threshold', { commercialOnly: true });
    const manifestEntry = exported.manifest.files.find((f) => f.path === vis.relativePath);
    expect(manifestEntry).toMatchObject({
      path: vis.relativePath,
      license: 'CC0-1.0',
      commercialUseAllowed: true,
    });

    const importStore = new ProjectStore({ worldsDir: makeTempDir('cw-8dir-import-') });
    const imported = importProjectBundle(importStore, exported.tgzBuffer, {
      projectId: 'chapel-8dir-roundtrip',
    });
    const rtVis = imported.project.rooms
      .find((r) => r.id === 'chapel-entrance')!
      .neural.bakedSplat?.occupantAnchors?.[occId]?.standeeVisual;
    expect(rtVis).toMatchObject({
      kind: 'turnaround-8dir',
      relativePath: vis.relativePath,
      frameCount: 8,
      premultipliedAlpha: false,
      provenance: {
        license: 'CC0-1.0',
        commercialUseAllowed: true,
      },
    });
    expect((rtVis?.widthPx ?? 0) % 8).toBe(0);
    expect(importStore.readSpriteBuffer('chapel-8dir-roundtrip', filename)?.byteLength).toBe(
      vis.byteLength,
    );

    // Static Player export + serve returns 200 image/webp for declared 8-dir sprite
    const playerOutDir = makeTempDir('cw-8dir-player-');
    exportStaticPlayer(store, 'chapel-threshold', { outDir: playerOutDir });
    expect(existsSync(join(playerOutDir, vis.relativePath))).toBe(true);
    const playerSrv = await startPlayerServer({
      target: 'chapel-threshold',
      dataDir: rootDir,
      host: '127.0.0.1',
      port: 0,
    });
    runningPlayerServers.push(playerSrv);
    const pSprite = await fetch(`${playerSrv.url}/${vis.relativePath}`);
    expect(pSprite.status).toBe(200);
    expect(pSprite.headers.get('content-type')).toBe('image/webp');
    const pMissing = await fetch(`${playerSrv.url}/sprites/missing-8dir.webp`);
    expect(pMissing.status).toBe(404);

    // All 4 engine packs preserve cw_schema_version: "1.0", frameCount: 8, and standeeSpritePath
    const targets: EngineExportTarget[] = ['godot', 'unity', 'ue5', 'gltf'];
    for (const target of targets) {
      const outDir = makeTempDir(`cw-8dir-eng-${target}-`);
      exportEnginePack(store, 'chapel-threshold', {
        target,
        outDir,
        commercialOnly: true,
      });

      const manifest = JSON.parse(
        readFileSync(join(outDir, 'world.cw.json'), 'utf8'),
      ) as EngineWorldManifest;
      expect(manifest.cwSchemaVersion).toBe('1.0');
      expect(manifest.commercialOnly).toBe(true);
      expect(manifest.omittedAssets).toEqual([]);
      expect(manifest.spriteFiles).toContain(vis.relativePath);
      expect(existsSync(join(outDir, vis.relativePath))).toBe(true);

      const entManifest = manifest.rooms.find((r) => r.id === 'chapel-entrance')!;
      expect(entManifest.occupants[0]).toMatchObject({
        occupantId: occId,
        frameCount: 8,
        spriteFile: vis.relativePath,
        solid: true,
      });

      const colDoc = parseGlbDoc(readFileSync(join(outDir, entManifest.collisionGlbFile!)));
      const occNode = colDoc.nodes.find((n) => n.name === `CW_Occupant_${occId}`);
      expect(occNode?.extras).toMatchObject({
        cw_schema_version: '1.0',
        frameCount: 8,
        standeeSpritePath: vis.relativePath,
        worldWidthMeters: vis.worldWidthMeters,
        worldHeightMeters: vis.worldHeightMeters,
      });
    }

    // Re-upload 8-dir sprite tagged CC-BY-NC-SA-4.0 -> commercialOnly rejects; stripNc omits cleanly
    const ncUpload = await fetch(
      `${server.url}/api/projects/chapel-threshold/rooms/chapel-entrance/occupants/${occId}/sprite?kind=turnaround-8dir&license=CC-BY-NC-SA-4.0`,
      {
        method: 'POST',
        headers: { ...csrfHeaders, 'Content-Type': 'application/octet-stream' },
        body: new Uint8Array(png8),
      },
    );
    expect(ncUpload.status).toBe(200);
    expect(() => exportProjectBundle(store, 'chapel-threshold', { commercialOnly: true })).toThrow(
      TarBundleError,
    );
    const stripped = exportProjectBundle(store, 'chapel-threshold', {
      commercialOnly: true,
      stripNc: true,
    });
    expect(stripped.manifest.omittedAssets.some((o) => o.path.startsWith('sprites/'))).toBe(true);
    const strippedStore = new ProjectStore({ worldsDir: makeTempDir('cw-8dir-stripped-') });
    const strippedImported = importProjectBundle(strippedStore, stripped.tgzBuffer);
    expect(
      strippedImported.project.rooms
        .find((r) => r.id === 'chapel-entrance')!
        .neural.bakedSplat?.occupantAnchors?.[occId]?.standeeVisual,
    ).toBeUndefined();
  });
});
