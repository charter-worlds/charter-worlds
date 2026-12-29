// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/pr11d-authoring-exports-compat.test.ts
// PR 11D verification:
// 1. Hotspot prop-strip sprite upload endpoint & declared GET /sprites/:filename + SPDX gating
// 2. Additive cw_schema_version "1.0" multi-engine export parity (Godot 4, Unity 6, UE5, glTF)
//    with multi-state prop-strip hotspots, questsSummary, and baked voices/*
// 3. Explicit v0.9.0 walkthrough & v0.10.0 RPG backward-compatibility guarantees.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { exportEnginePack, type EngineExportTarget } from '../src/server/engine-exporter.js';
import { exportStaticPlayer } from '../src/server/player-exporter.js';
import { ProjectStore } from '../src/server/project-store.js';
import { createStudioServer } from '../src/server/studio-server.js';
import {
  TarBundleError,
  exportProjectBundle,
  importProjectBundle,
} from '../src/server/tar-bundle.js';
import { synthesizeDeterministicSpeechWav } from '../src/server/voice-audio.js';
import { CW_SCHEMA_VERSION } from '../src/shared/glb-writer.js';
import { compileContentPack } from '../src/shared/rpg-compile.js';
import { CharterRpgSession } from '../src/shared/rpg-session.js';
import { WalkWorldProjectSchema, createStarterTownProject } from '../src/shared/schema.js';
import { generateSyntheticChapelSplatPly } from '../src/shared/splat-codec.js';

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

async function makeStripPng(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 196, g: 148, b: 84, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

function parseGlbJsonChunk(glbBytes: Buffer): Record<string, unknown> {
  const view = new DataView(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength);
  expect(view.getUint32(0, true)).toBe(0x46546c67);
  expect(view.getUint32(4, true)).toBe(2);
  const jsonLen = view.getUint32(12, true);
  expect(view.getUint32(16, true)).toBe(0x4e4f534a);
  const jsonStr = glbBytes.subarray(20, 20 + jsonLen).toString('utf8').trim();
  return JSON.parse(jsonStr) as Record<string, unknown>;
}

describe('PR 11D: Hotspot prop-strip HTTP upload, SPDX gating & Multi-Engine Export Parity', () => {
  it('uploads 3-frame prop-strip WebP (widthPx % 3 === 0, <= 128 KiB), serves via GET /sprites, and enforces SPDX gates', async () => {
    const dataDir = makeTempDir('cw-pr11d-prop-');
    const store = new ProjectStore({ worldsDir: join(dataDir, 'worlds') });
    const project = createStarterTownProject('Prop Strip Chapel', 'prop-strip-chapel');
    const room = project.rooms[0]!;
    room.interactables.push({
      id: 'belfry-chest',
      name: 'Belfry Reliquary',
      visualPrompt: 'an iron-bound wooden reliquary chest',
      distanceHint: 'far',
      actionKey: 'KeyE',
      actionLabel: 'Open Reliquary',
      inspectText: 'An iron-bound chest with three keyhole notches.',
    });
    store.saveProject(project);

    const splatBytes = Buffer.from(generateSyntheticChapelSplatPly());
    await store.saveRoomSplat({
      projectId: project.id,
      roomId: room.id,
      buffer: splatBytes,
      formatHint: 'ply',
      generatorId: 'synthetic-test',
      license: 'MIT',
      commercialUseAllowed: true,
    });

    // Attach PropStateMachine to the hotspot pin
    const withSplat = store.getProject(project.id)!;
    withSplat.rooms[0]!.neural.bakedSplat!.hotspotAnchors = {
      'belfry-chest': {
        position: [0.2, 0.0, -1.6],
        propMachine: {
          initialState: 'locked',
          states: [
            { id: 'locked', label: 'Locked Reliquary', visible: true, spriteLayerIndex: 0, collisionRadiusMeters: 0.35 },
            { id: 'open', label: 'Open Reliquary', visible: true, spriteLayerIndex: 1 },
            { id: 'empty', label: 'Empty Reliquary', visible: true, spriteLayerIndex: 2 },
          ],
          transitions: [
            {
              id: 'tr-unlock',
              fromState: 'locked',
              toState: 'open',
              actionLabel: 'Unlock Reliquary',
              setsFlags: ['reliquary_opened'],
            },
            {
              id: 'tr-loot',
              fromState: 'open',
              toState: 'empty',
              actionLabel: 'Take Relic',
            },
          ],
        },
      },
    };
    store.saveProject(withSplat);

    const server = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(dataDir, 'worlds'),
      ledgerPath: join(dataDir, 'ledger.json'),
    });

    try {
      const boot = (await (await fetch(`${server.url}/api/bootstrap`)).json()) as {
        csrfToken: string;
      };
      // Deliberately pick 301px wide (not divisible by 3) to verify alignWidthToFrames enforces widthPx % 3 === 0!
      const stripPng = await makeStripPng(301, 128);

      const uploadResp = await fetch(
        `${server.url}/api/projects/${project.id}/rooms/${room.id}/hotspots/belfry-chest/sprite?kind=prop-strip&frameCount=3&license=CC0-1.0`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Charter-Token': boot.csrfToken,
          },
          body: new Uint8Array(stripPng),
        },
      );
      expect(uploadResp.status).toBe(200);
      const uploaded = (await uploadResp.json()) as {
        standeeVisual: {
          kind: string;
          relativePath: string;
          widthPx: number;
          heightPx: number;
          byteLength: number;
          frameCount: number;
          premultipliedAlpha: boolean;
        };
      };
      expect(uploaded.standeeVisual.kind).toBe('prop-strip');
      expect(uploaded.standeeVisual.frameCount).toBe(3);
      expect(uploaded.standeeVisual.widthPx % 3).toBe(0);
      expect(uploaded.standeeVisual.byteLength).toBeLessThanOrEqual(128 * 1024);
      expect(uploaded.standeeVisual.premultipliedAlpha).toBe(false);

      // Verify GET /api/projects/:id/sprites/:filename serves hotspot-level pin.standeeVisual!
      const filename = uploaded.standeeVisual.relativePath.replace(/^sprites\//, '');
      const getSpriteResp = await fetch(`${server.url}/api/projects/${project.id}/sprites/${filename}`);
      expect(getSpriteResp.status).toBe(200);
      expect(getSpriteResp.headers.get('content-type')).toBe('image/webp');
      const spriteBytes = Buffer.from(await getSpriteResp.arrayBuffer());
      expect(spriteBytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(spriteBytes.subarray(8, 12).toString('ascii')).toBe('WEBP');

      // Verify JSON upload with unknown stateId fails closed with 400 and __proto__ fails cleanly
      const badStateResp = await fetch(
        `${server.url}/api/projects/${project.id}/rooms/${room.id}/hotspots/belfry-chest/sprite`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Charter-Token': boot.csrfToken,
          },
          body: JSON.stringify({
            base64Data: stripPng.toString('base64'),
            kind: 'prop-strip',
            frameCount: 2,
            stateId: 'nonexistent-state',
          }),
        },
      );
      expect(badStateResp.status).toBe(400);

      const protoResp = await fetch(
        `${server.url}/api/projects/${project.id}/rooms/${room.id}/hotspots/__proto__/sprite`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Charter-Token': boot.csrfToken,
          },
          body: new Uint8Array(stripPng),
        },
      );
      expect(protoResp.status).toBe(404);

      // Upload NC prop-strip sprite -> verify --commercial-only blocks and --strip-nc strips pin.standeeVisual
      const ncUploadResp = await fetch(
        `${server.url}/api/projects/${project.id}/rooms/${room.id}/hotspots/belfry-chest/sprite?kind=prop-strip&frameCount=2&license=CC-BY-NC-SA-4.0`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Charter-Token': boot.csrfToken,
          },
          body: new Uint8Array(stripPng),
        },
      );
      expect(ncUploadResp.status).toBe(200);

      expect(() =>
        exportProjectBundle(store, project.id, { commercialOnly: true }),
      ).toThrow(TarBundleError);

      const strippedBundle = exportProjectBundle(store, project.id, {
        commercialOnly: true,
        stripNc: true,
        allowUnsolvable: true,
      });
      expect(
        strippedBundle.manifest.omittedAssets.some((a) => a.path.startsWith('sprites/')),
      ).toBe(true);
      expect(
        strippedBundle.manifest.files.some((f) => f.path.startsWith('sprites/')),
      ).toBe(false);
    } finally {
      await server.close();
    }
  });

  it('exports additive cw_schema_version 1.0 parity (propMachine, prop-strip, questsSummary, voices/*) across Godot, Unity, UE5 & glTF', async () => {
    const dataDir = makeTempDir('cw-pr11d-engines-');
    const store = new ProjectStore({ worldsDir: join(dataDir, 'worlds') });
    const project = createStarterTownProject('Engine Parity Abbey', 'engine-parity-abbey');
    const room = project.rooms[0]!;
    room.interactables.push({
      id: 'iron-brazier',
      name: 'Iron Brazier',
      visualPrompt: 'a hammered iron standing brazier',
      distanceHint: 'far',
      actionKey: 'KeyE',
      actionLabel: 'Light Brazier',
      inspectText: 'Cold ash fills the iron bowl.',
    });
    project.rpg = {
      enabled: true,
      seed: 17,
      rulesetId: 'standard-v1',
      playerName: 'Traveler',
      savePersistence: 'opt-in-browser',
      items: [
        {
          id: 'tinderbox',
          name: 'Brass Tinderbox',
          unique: true,
          rarity: 'key',
        },
      ],
      startingInventory: ['tinderbox'],
      quests: [
        {
          id: 'relight-brazier',
          name: 'Relight the Abbey Brazier',
          activeFromStart: true,
          stages: [
            {
              id: 'stage-light',
              name: 'Ignite the Brazier',
              objectives: ['Light the iron brazier in the courtyard.'],
              triggers: [
                {
                  event: 'prop-state-changed',
                  params: { propKey: `${room.id}:iron-brazier`, stateId: 'lit' },
                  effect: { type: 'advance', params: {} },
                },
              ],
            },
          ],
        },
      ],
      dialogues: [
        {
          id: 'warden-greet',
          speakers: ['Warden'],
          entryNodeId: 'entry',
          nodes: {
            entry: {
              id: 'entry',
              speaker: 'Warden',
              text: '{whisper}Strike the iron brazier before nightfall.{/whisper}',
            },
          },
        },
      ],
    };
    store.saveProject(project);

    await store.saveRoomSplat({
      projectId: project.id,
      roomId: room.id,
      buffer: Buffer.from(generateSyntheticChapelSplatPly()),
      formatHint: 'ply',
      generatorId: 'synthetic-test',
      license: 'MIT',
      commercialUseAllowed: true,
    });

    const loaded = store.getProject(project.id)!;
    loaded.rooms[0]!.neural.bakedSplat!.hotspotAnchors = {
      'iron-brazier': {
        position: [0.0, 0.0, -2.0],
        propMachine: {
          initialState: 'unlit',
          states: [
            { id: 'unlit', label: 'Unlit Brazier', visible: true, spriteLayerIndex: 0, collisionRadiusMeters: 0.35 },
            { id: 'lit', label: 'Lit Brazier', visible: true, spriteLayerIndex: 1, collisionRadiusMeters: 0.35 },
          ],
          transitions: [
            {
              id: 'tr-light',
              fromState: 'unlit',
              toState: 'lit',
              actionLabel: 'Ignite Brazier',
              requiresItems: ['tinderbox'],
              setsFlags: ['brazier_lit'],
            },
          ],
        },
      },
    };
    store.saveProject(loaded);

    const stripBuf = await makeStripPng(256, 128);
    await store.saveHotspotSprite({
      projectId: project.id,
      roomId: room.id,
      interactableId: 'iron-brazier',
      buffer: stripBuf,
      kind: 'prop-strip',
      frameCount: 2,
      license: 'CC0-1.0',
      commercialUseAllowed: true,
    });

    const wavBuf = synthesizeDeterministicSpeechWav(
      'Strike the iron brazier before nightfall.',
      'af_heart',
      1.0,
      16_000,
    );
    store.saveVoiceStem({
      projectId: project.id,
      stemId: 'warden-greet-entry',
      dialogueId: 'warden-greet',
      nodeId: 'entry',
      buffer: wavBuf,
      voiceId: 'af_heart',
      license: 'Apache-2.0',
      commercialUseAllowed: true,
    });

    const targets: EngineExportTarget[] = ['godot', 'unity', 'ue5', 'gltf'];
    for (const target of targets) {
      const outDir = join(dataDir, `out-${target}`);
      const res = exportEnginePack(store, project.id, {
        target,
        outDir,
        commercialOnly: true,
      });
      expect(res.manifest.cwSchemaVersion).toBe(CW_SCHEMA_VERSION);
      expect(res.manifest.questsSummary).toEqual([
        {
          id: 'relight-brazier',
          name: 'Relight the Abbey Brazier',
          activeFromStart: true,
          stageCount: 1,
        },
      ]);
      expect(res.manifest.voiceFiles?.length).toBe(1);
      expect(res.manifest.voiceStems?.[0]?.captionText).toBe(
        'Strike the iron brazier before nightfall.',
      );
      expect(res.manifest.spriteFiles.length).toBe(1);

      const exportedRoom = res.manifest.rooms[0]!;
      const hs = exportedRoom.hotspots.find((h) => h.interactableId === 'iron-brazier');
      expect(hs).toBeDefined();
      expect(hs?.propInitialState).toBe('unlit');
      expect(hs?.standeeKind).toBe('prop-strip');
      expect(hs?.frameCount).toBe(2);
      expect(hs?.propStates?.map((s) => s.id)).toEqual(['unlit', 'lit']);
      expect(hs?.propMachine?.initialState).toBe('unlit');
      expect(hs?.propMachine?.standeeKind).toBe('prop-strip');
      expect(hs?.propMachine?.frameCount).toBe(2);

      // Verify binary collision.glb carries additive cw_schema_version "1.0" CW_Hotspot_iron-brazier extras
      const glbPath = join(outDir, exportedRoom.collisionGlbFile!);
      expect(existsSync(glbPath)).toBe(true);
      const gltf = parseGlbJsonChunk(readFileSync(glbPath));
      const nodes = gltf.nodes as Array<{ name: string; extras?: Record<string, unknown> }>;
      const hsNode = nodes.find((n) => n.name === 'CW_Hotspot_iron-brazier');
      expect(hsNode?.extras?.cw_schema_version).toBe('1.0');
      expect(hsNode?.extras?.propInitialState).toBe('unlit');
      expect(hsNode?.extras?.propStates).toEqual(['unlit', 'lit']);
      expect(hsNode?.extras?.standeeKind).toBe('prop-strip');
      expect(hsNode?.extras?.frameCount).toBe(2);
      expect((hsNode?.extras?.propMachine as { initialState?: string } | undefined)?.initialState).toBe(
        'unlit',
      );

      // Verify IMPORT.md documents prop-strip, questsSummary, and voices/*
      const guide = readFileSync(join(outDir, 'IMPORT.md'), 'utf8');
      expect(guide).toContain('prop-strip');
      expect(guide).toContain('questsSummary[]');
      expect(guide).toContain('voices/*');

      // Verify engine glue scripts remain compile-safe & zero 3rd-party plugin imports
      if (target === 'unity') {
        const cs = readFileSync(join(outDir, 'Scripts', 'CharterRoomTriggers.cs'), 'utf8');
        expect(cs).toContain('public string standeeKind;');
        expect(cs).toContain('public int frameCount = 1;');
      } else if (target === 'ue5') {
        const py = readFileSync(join(outDir, 'import_charter_world.py'), 'utf8');
        expect(py).toContain('cw:prop_initial:');
        expect(py).toContain('cw:standee_kind:');
      } else if (target === 'godot') {
        const gd = readFileSync(join(outDir, 'charter_collision_post_import.gd'), 'utf8');
        expect(gd).toContain('CW_Hotspot_');
      }
    }
  });
});

describe('PR 11D: Explicit v0.9.0 Walkthrough & v0.10.0 RPG Backward Compatibility', () => {
  it('v0.9.0 walkthrough project (no rpg, no propMachine, no voices) validates, round-trips bundles, and exports 0 B RPG static player', async () => {
    const dataDir = makeTempDir('cw-compat-v090-');
    const store = new ProjectStore({ worldsDir: join(dataDir, 'worlds') });

    const base = createStarterTownProject('Legacy v0.9.0 Cloister', 'legacy-v090-cloister');
    // Strip all v0.10.0 / v0.11.0 optional fields to replicate a pure v0.9.0 saved JSON
    const rawV090Json = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
    delete rawV090Json.rpg;

    const parsed = WalkWorldProjectSchema.parse(rawV090Json);
    expect(parsed.rpg).toBeUndefined();
    expect(compileContentPack(parsed)).toBeNull();
    store.saveProject(parsed);

    await store.saveRoomSplat({
      projectId: parsed.id,
      roomId: parsed.rooms[0]!.id,
      buffer: Buffer.from(generateSyntheticChapelSplatPly()),
      formatHint: 'ply',
      generatorId: 'synthetic-v090',
      license: 'MIT',
      commercialUseAllowed: true,
    });

    // .cwbundle.tgz export -> import lossless round-trip
    const bundle = exportProjectBundle(store, parsed.id, { commercialOnly: true });
    const imported = importProjectBundle(store, bundle.tgzBuffer, {
      projectId: 'legacy-v090-reimported',
    });
    expect(imported.project.rpg).toBeUndefined();
    expect(imported.project.rooms.length).toBe(parsed.rooms.length);

    // Static player export strictly omits rpg-engine-*.js, rpg/, and voices/
    const mockPlayerDist = join(dataDir, 'mock-player-dist');
    mkdirSync(join(mockPlayerDist, 'assets'), { recursive: true });
    writeFileSync(join(mockPlayerDist, 'index.html'), '<!doctype html><html><body></body></html>', 'utf8');
    writeFileSync(join(mockPlayerDist, 'assets', 'index-test.js'), 'console.log("core");\n', 'utf8');
    writeFileSync(join(mockPlayerDist, 'assets', 'rpg-engine-test.js'), 'console.log("rpg");\n', 'utf8');

    const playerOut = join(dataDir, 'player-v090');
    const playerRes = exportStaticPlayer(store, parsed.id, {
      outDir: playerOut,
      commercialOnly: true,
      playerDistDir: mockPlayerDist,
    });
    expect(existsSync(join(playerOut, 'assets', 'index-test.js'))).toBe(true);
    expect(existsSync(join(playerOut, 'assets', 'rpg-engine-test.js'))).toBe(false);
    expect(existsSync(join(playerOut, 'rpg'))).toBe(false);
    expect(existsSync(join(playerOut, 'voices'))).toBe(false);
    expect(
      playerRes.manifest.files.some((f) => f.path.includes('rpg-engine-') || f.path.startsWith('voices/')),
    ).toBe(false);

    // Engine pack exports cleanly with frozen cwSchemaVersion "1.0" and no RPG fields
    const engRes = exportEnginePack(store, parsed.id, {
      target: 'gltf',
      outDir: join(dataDir, 'engine-v090'),
      commercialOnly: true,
    });
    expect(engRes.manifest.cwSchemaVersion).toBe('1.0');
    expect(engRes.manifest.rpgPackFile).toBeUndefined();
    expect(engRes.manifest.questsSummary).toBeUndefined();
    expect(engRes.manifest.voiceStems).toBeUndefined();
  });

  it('v0.10.0 RPG project (dialogues + skillCheck + 1-dir standee, no items/quests/props/voices) boots, hydrates v0.10.0 snapshot, and exports cleanly', async () => {
    const dataDir = makeTempDir('cw-compat-v0100-');
    const store = new ProjectStore({ worldsDir: join(dataDir, 'worlds') });

    const base = createStarterTownProject('Legacy v0.10.0 Chapel', 'legacy-v0100-chapel');
    const room = base.rooms[0]!;
    room.occupants.push({
      id: 'brother-v010',
      name: 'Brother Vesper',
      role: 'npc',
      appearancePrompt: 'robed friar holding a brass lantern',
      waitForTrigger: true,
      dialogueId: 'vesper-oath',
    });
    base.rpg = {
      enabled: true,
      seed: 42,
      rulesetId: 'standard-v1',
      playerName: 'Traveler',
      savePersistence: 'opt-in-browser',
      dialogues: [
        {
          id: 'vesper-oath',
          speakers: ['Brother Vesper'],
          entryNodeId: 'greet',
          nodes: {
            greet: {
              id: 'greet',
              speaker: 'Brother Vesper',
              text: 'Do you swear to guard the threshold?',
              choices: [
                {
                  id: 'swear',
                  text: 'I swear it.',
                  nextNodeId: 'blessed',
                  skillCheck: { expression: '1d20+10', dc: 10, retryable: true },
                  effects: [{ type: 'set-flag', params: { key: 'vesper_oath_sworn', value: true } }],
                },
              ],
            },
            blessed: {
              id: 'blessed',
              speaker: 'Brother Vesper',
              text: 'Then pass in peace.',
            },
          },
        },
      ],
      items: [],
      quests: [],
    };

    const parsed = WalkWorldProjectSchema.parse(base);
    store.saveProject(parsed);

    await store.saveRoomSplat({
      projectId: parsed.id,
      roomId: room.id,
      buffer: Buffer.from(generateSyntheticChapelSplatPly()),
      formatHint: 'ply',
      generatorId: 'synthetic-v0100',
      license: 'MIT',
      commercialUseAllowed: true,
    });

    const png = await makeStripPng(128, 192);
    await store.saveOccupantSprite({
      projectId: parsed.id,
      roomId: room.id,
      occupantId: 'brother-v010',
      buffer: png,
      kind: 'cutout-1dir',
      license: 'CC0-1.0',
      commercialUseAllowed: true,
    });

    const savedProj = store.getProject(parsed.id)!;
    const session = CharterRpgSession.create(savedProj);
    expect(session).not.toBeNull();
    try {
      const started = session!.startDialogueById('vesper-oath', 'brother-v010');
      expect(started?.nodeId).toBe('greet');
      const stepped = session!.chooseDialogueOption('swear');
      expect(stepped.checkOutcome?.passed).toBe(true);
      expect(session!.getActiveFlags().has('vesper_oath_sworn')).toBe(true);

      // Simulate loading a v0.10.0-era snapshot (omitting optional propStates / inspectedHotspots)
      const { snapshot } = session!.exportSnapshot({
        position: [0, 1.65, 2.5],
        yawDeg: 0,
        pitchDeg: 0,
      });
      const legacySnapshot = { ...snapshot };
      delete (legacySnapshot as { propStates?: unknown }).propStates;
      delete (legacySnapshot as { inspectedHotspots?: unknown }).inspectedHotspots;
      const legacySnapJson = JSON.stringify(legacySnapshot);
      const reloaded = CharterRpgSession.create(savedProj)!;
      try {
        const res = reloaded.importSnapshotJson(legacySnapJson);
        expect(res.snapshot.roomId).toBe(room.id);
        expect(reloaded.getActiveFlags().has('vesper_oath_sworn')).toBe(true);
      } finally {
        reloaded.dispose();
      }
    } finally {
      session!.dispose();
    }

    const eng = exportEnginePack(store, savedProj.id, {
      target: 'godot',
      outDir: join(dataDir, 'engine-v0100'),
      commercialOnly: true,
    });
    expect(eng.manifest.cwSchemaVersion).toBe('1.0');
    expect(eng.manifest.rpgPackFile).toBe('rpg/content-pack.json');
    expect(eng.manifest.spriteFiles.length).toBe(1);
    expect(eng.manifest.questsSummary).toBeUndefined();
    expect(eng.manifest.voiceStems).toBeUndefined();
  });
});
