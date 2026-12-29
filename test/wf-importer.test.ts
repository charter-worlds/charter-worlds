// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import {
  StrictSidecarSubmitActionParamsSchema,
  WalkWorldProjectSchema,
  buildStrictSidecarMoveAction,
  createStarterTownProject,
} from '../src/shared/schema.js';
import {
  WfImportError,
  importFromWorldForge,
  inferLightingPrompt,
  inferTimeOfDay,
  mapWfZoneRect,
  mergeWorldForgeReimport,
  resolveStartingRoomId,
  unwrapWorldForgeEnvelope,
} from '../src/shared/wf-importer.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'fixtures/chapel-threshold.json');
const CHAPEL_FIXTURE = JSON.parse(readFileSync(CHAPEL_FIXTURE_PATH, 'utf8'));
const CHAPEL_V53_BUNDLE_GOLDEN = JSON.parse(
  readFileSync(resolve(process.cwd(), 'fixtures/chapel-threshold-v5.3.wfproject.json'), 'utf8'),
);

const tempDirs: string[] = [];
const runningServers: StudioServerInstance[] = [];

afterEach(async () => {
  while (runningServers.length > 0) {
    await runningServers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('wf-importer (world-forge@5.2.0 -> WalkWorldProject v1)', () => {
  it('imports real chapel-threshold.json with all 5 zones, gridRects, and spawnPointId resolution', () => {
    const { project, report } = importFromWorldForge(CHAPEL_FIXTURE);

    expect(() => WalkWorldProjectSchema.parse(project)).not.toThrow();
    expect(project.startingRoomId).toBe('chapel-entrance');
    expect(project.artPresetId).toBe('chiaroscuro-oil-impasto');
    expect(createStarterTownProject().artPresetId).toBe('storybook-gouache');
    expect(project.rooms.map((r) => r.id)).toEqual([
      'chapel-entrance',
      'chapel-nave',
      'chapel-alcove',
      'vestry-door',
      'crypt-chamber',
    ]);

    const entrance = project.rooms.find((r) => r.id === 'chapel-entrance')!;
    expect(entrance.graphRect).toEqual({ gridX: 10, gridY: 0, gridWidth: 20, gridHeight: 10 });
    expect(entrance.scaleKind).toBe('courtyard');
    expect(entrance.occupants).toHaveLength(1);
    expect(entrance.occupants[0]?.id).toBe('suspicious-pilgrim');
    expect(entrance.occupants[0]?.greetingDialogue).toContain('Something stirs below');

    const nave = project.rooms.find((r) => r.id === 'chapel-nave')!;
    expect(nave.graphRect).toEqual({ gridX: 10, gridY: 10, gridWidth: 20, gridHeight: 10 });
    expect(nave.landmarks.map((l) => l.name)).toContain('The Broken Altar');
    expect(nave.occupants[0]?.id).toBe('brother-aldric');
    expect(nave.occupants[0]?.role).toBe('companion');
    expect(nave.occupants[0]?.engineEntityId).toBe('brother-aldric');

    const crypt = project.rooms.find((r) => r.id === 'crypt-chamber')!;
    expect(crypt.ambient.timeOfDay).toBe('underground');
    expect(crypt.ambient.weatherPrompt).toContain('70 percent');
    expect(crypt.occupants[0]?.id).toBe('ash-ghoul');
    expect(crypt.occupants[0]?.role).toBe('hostile');

    // Exits enriched from zone.exits[] labels and inferred walkable kinds
    expect(project.exits).toHaveLength(4);
    const toNave = project.exits.find((e) => e.id === 'chapel-entrance--chapel-nave')!;
    expect(toNave.kind).toBe('door');
    expect(toNave.transitionLabel).toBe('Through the doors');
    const toCrypt = project.exits.find((e) => e.id === 'vestry-door--crypt-chamber')!;
    expect(toCrypt.kind).toBe('stairs');
    expect(toCrypt.transitionLabel).toBe('Descend into the crypt');

    // Honest drop report
    expect(report.dropped).toContain('buildCatalog');
    expect(report.dropped).toContain('progressionTrees');
    expect(report.dropped).toContain('encounterAnchors');
  });

  it('maps gridX/gridY/gridWidth/gridHeight with safe defaults', () => {
    expect(mapWfZoneRect({})).toEqual({ gridX: 0, gridY: 0, gridWidth: 4, gridHeight: 4 });
    expect(mapWfZoneRect({ gridX: -5, gridY: 12, gridWidth: 0, gridHeight: 8 })).toEqual({
      gridX: -5,
      gridY: 12,
      gridWidth: 1,
      gridHeight: 8,
    });
  });

  it('resolves startingRoomId from spawnPointId chain and falls back cleanly', () => {
    expect(
      resolveStartingRoomId({
        zones: [{ id: 'a' }, { id: 'b' }],
        spawnPoints: [{ id: 'sp-b', zoneId: 'b' }],
        playerTemplate: { spawnPointId: 'sp-b' },
      }),
    ).toBe('b');

    expect(resolveStartingRoomId({ zones: [{ id: 'only-room' }] })).toBe('only-room');
    expect(() => resolveStartingRoomId({ zones: [] })).toThrow(/zero zones/i);
  });

  it('enforces strict-in @ai-rpg-engine/sidecar v3.12.0 submitAction contract', () => {
    const moveAction = buildStrictSidecarMoveAction('chapel-nave');
    expect(moveAction).toEqual({ verb: 'move', targetIds: ['chapel-nave'] });

    // Must reject unlisted top-level targetZoneId (matches sidecar protocol.ts INVALID_PARAMS)
    const badResult = StrictSidecarSubmitActionParamsSchema.safeParse({
      verb: 'move',
      targetZoneId: 'chapel-nave',
    });
    expect(badResult.success).toBe(false);
  });

  it('imports rich districts, buildings, hubs, ambient layers, items, macro exits, and preserves all anchor slots on re-import', () => {
    const richWf = {
      id: 'port-lantern',
      name: 'Port Lantern',
      genre: 'coastal fantasy',
      tones: ['warm', 'weathered'],
      districts: [
        {
          id: 'docks',
          name: 'Old Docks',
          tags: ['salt', 'timber'],
          controllingFaction: 'Guild',
          baseMetrics: { safety: 70, commerce: 80 },
        },
        { id: 'slums', name: 'Low Quarter', tags: ['alley'], baseMetrics: { safety: 20 } },
      ],
      zones: [
        {
          id: 'dock-square',
          name: 'Dock Square',
          description: 'Salt-crusted planks overlook moored skiffs.',
          parentDistrictId: 'docks',
          gridX: 0,
          gridY: 0,
          gridWidth: 6,
          gridHeight: 6,
          light: 7,
          noise: 6,
          tags: ['exterior', 'street'],
          interactables: [{ name: 'harbor-bell', type: 'ring', description: 'tarnished bronze bell' }],
        },
        {
          id: 'smuggler-cellar',
          name: 'Smuggler Cellar',
          description: 'Damp brick cellar beneath the tavern.',
          parentDistrictId: 'slums',
          gridX: 6,
          gridY: 0,
          gridWidth: 4,
          gridHeight: 4,
          light: 2,
          noise: 2,
          tags: ['underground'],
          hazards: ['mold'],
        },
      ],
      connections: [
        { fromZoneId: 'dock-square', toZoneId: 'smuggler-cellar', kind: 'stairs', bidirectional: true },
        {
          id: 'dock-square--smuggler-cellar-warp',
          fromZoneId: 'dock-square',
          toZoneId: 'smuggler-cellar',
          kind: 'warp',
          bidirectional: false,
        },
      ],
      buildings: [
        {
          id: 'tavern-bldg',
          name: 'Salty Pint',
          zoneId: 'dock-square',
          interiorZoneId: 'smuggler-cellar',
          buildingType: 'tavern',
        },
      ],
      hubs: [{ id: 'dock-hub', name: 'Harbor Hub', zoneId: 'dock-square', serviceTypes: ['inn', 'trade'] }],
      landmarks: [
        { id: 'beacon', zoneId: 'dock-square', name: 'Iron Beacon', description: 'oil-fired lighthouse brazier' },
      ],
      entityPlacements: [
        { entityId: 'captain', name: 'Captain Vane', zoneId: 'dock-square', role: 'merchant', dialogueId: 'dlg-vane' },
        { entityId: 'cutthroat', name: 'Dock Cutthroat', zoneId: 'smuggler-cellar', role: 'enemy' },
      ],
      dialogues: [{ id: 'dlg-vane', nodes: { start: { text: 'Tide turns at dusk.' } }, entryNodeId: 'start' }],
      itemPlacements: [
        {
          itemId: 'brass-compass',
          name: 'Brass Compass',
          zoneId: 'dock-square',
          hidden: false,
          description: 'etched brass compass',
        },
        { itemId: 'hidden-key', name: 'Hidden Key', zoneId: 'smuggler-cellar', hidden: true },
      ],
      ambientLayers: [
        { name: 'harbor-rain', type: 'rain', zoneIds: ['dock-square'], intensity: 0.7 },
        { name: 'cellar-fog', type: 'fog', zoneIds: ['smuggler-cellar'], intensity: 0.6 },
      ],
      tilesets: [{ id: 't1' }],
      presentation: { mode: 'dimetric' },
    };

    const imported = importFromWorldForge(richWf);
    expect(imported.project.buildings).toHaveLength(1);
    expect(imported.project.hubs).toHaveLength(1);
    expect(imported.report.dropped).toContain('tilesets');
    expect(imported.report.simplified.some((s) => s.includes('warp'))).toBe(true);

    // Re-import preserves all anchor slots + lockOverride + manualPromptOverride
    const fakeAnchor = {
      relativePath: 'anchors/a.jpg',
      mimeType: 'image/jpeg' as const,
      width: 1280 as const,
      height: 720 as const,
      byteLength: 1000,
      sha256: 'a'.repeat(64),
      architecturalOnly: false,
      provenance: {
        kind: 'manual-upload' as const,
        capturedAt: new Date().toISOString(),
        synthIdWatermarked: false,
        license: 'UNSPECIFIED' as const,
        commercialUseAllowed: true,
      },
    };
    imported.project.rooms[0]!.neural.canonicalAnchor = fakeAnchor;
    imported.project.rooms[0]!.neural.architecturalAnchor = fakeAnchor;
    imported.project.rooms[0]!.neural.entryAnchors = { 'smuggler-cellar': fakeAnchor };
    imported.project.rooms[0]!.neural.variantAnchors = { v1: fakeAnchor };
    imported.project.rooms[0]!.neural.lockOverride = true;
    imported.project.rooms[0]!.neural.manualPromptOverride =
      'First-person POV locked custom dock view. Audio: Waves.';
    const merged = mergeWorldForgeReimport(imported.project, richWf);
    expect(merged.preservedAnchors).toBe(1);
    expect(merged.project.rooms[0]!.neural.canonicalAnchor?.sha256).toBe(fakeAnchor.sha256);
    expect(merged.project.rooms[0]!.neural.architecturalAnchor?.sha256).toBe(fakeAnchor.sha256);
    expect(merged.project.rooms[0]!.neural.entryAnchors?.['smuggler-cellar']?.sha256).toBe(
      fakeAnchor.sha256,
    );
    expect(merged.project.rooms[0]!.neural.variantAnchors?.v1?.sha256).toBe(fakeAnchor.sha256);
    expect(merged.preservedOverrides).toBe(1);
    // Unversioned WorldProject records honest 'unversioned' provenance rather than fabricating '5.2.0'
    expect(imported.project.importedFrom?.worldForgeVersion).toBe('unversioned');
    expect(imported.project.importedFrom?.envelope).toBe('bare-project');
  });

  it('imports real world-forge@5.3.0 serializeProject() ProjectBundle golden through POST /api/projects/import-wf and enforces .wfkit.json / source-mismatch / deletion-review gates', async () => {
    const base = mkdtempSync(join(tmpdir(), 'charter-wf53-http-'));
    tempDirs.push(base);
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(base, 'worlds'),
      ledgerPath: join(base, 'ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
    });
    runningServers.push(srv);
    const headers = {
      'Content-Type': 'application/json',
      'X-Charter-Token': srv.csrfToken,
    };

    // 1. Deliberately refuse `.wfkit.json` KitBundle envelopes with HTTP 422 WF_KIT_NOT_PROJECT
    const kitBundle = {
      bundleVersion: 1,
      name: 'Gothic Abbey Kit',
      description: 'Reusable starter kit',
      icon: 'castle',
      modes: ['dungeon', 'interior'],
      tags: ['gothic'],
      project: CHAPEL_V53_BUNDLE_GOLDEN.project,
      presetRefs: { region: [], encounter: [] },
      guideHints: {},
      exportedAt: '2026-12-25T00:00:00.000Z',
    };
    const kitResp = await fetch(`${srv.url}/api/projects/import-wf`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ wfJson: kitBundle }),
    });
    expect(kitResp.status).toBe(422);
    expect((await kitResp.json()).error).toBe('WF_KIT_NOT_PROJECT');

    // Also reject unsupported future ProjectBundle versions (422) and malformed bundles (400)
    const futureBundleResp = await fetch(`${srv.url}/api/projects/import-wf`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ wfJson: { ...CHAPEL_V53_BUNDLE_GOLDEN, bundleVersion: 99 } }),
    });
    expect(futureBundleResp.status).toBe(422);
    expect((await futureBundleResp.json()).error).toBe('WF_UNSUPPORTED_BUNDLE_VERSION');

    const badBundleResp = await fetch(`${srv.url}/api/projects/import-wf`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ wfJson: { bundleVersion: 1, name: '' } }),
    });
    expect(badBundleResp.status).toBe(400);
    expect((await badBundleResp.json()).error).toBe('WF_INVALID_BUNDLE');

    // 2. Import real World Forge 5.3 serializeProject() ProjectBundle golden through POST /api/projects/import-wf
    const importResp = await fetch(`${srv.url}/api/projects/import-wf`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ wfJson: CHAPEL_V53_BUNDLE_GOLDEN }),
    });
    expect(importResp.status).toBe(200);
    const importedData = (await importResp.json()) as {
      project: ReturnType<typeof importFromWorldForge>['project'];
      report: ReturnType<typeof importFromWorldForge>['report'];
    };
    const proj = importedData.project;
    const report = importedData.report;

    expect(proj.importedFrom?.envelope).toBe('project-bundle');
    expect(proj.importedFrom?.bundleVersion).toBe(1);
    expect(proj.importedFrom?.worldForgeVersion).toBe('5.3.0');
    expect(proj.importedFrom?.sourceProjectId).toBe('chapel-threshold');
    expect(proj.importedFrom?.sourceRoomIds).toEqual([
      'chapel-entrance',
      'chapel-nave',
      'chapel-alcove',
      'vestry-door',
      'crypt-chamber',
    ]);

    // Verify P1 mappings: startingEquipment -> startingInventory, flag condition + hard entryGate -> ExitEdge, TransitionEntity -> ExitEdge
    expect(proj.rpg?.startingInventory).toEqual(
      expect.arrayContaining(['chapel-lantern', 'rusted-mace', 'bone-talisman']),
    );
    const cryptExit = proj.exits.find((e) => e.id === 'vestry-door--crypt-chamber')!;
    expect(cryptExit.requiresFlag).toBe('vestry_seal');
    expect(cryptExit.lockedMessage).toBe(
      'The crypt stair is warded until you bear the vestry seal.',
    );
    const chuteExit = proj.exits.find((e) => e.id === 'alcove-crypt-chute')!;
    expect(chuteExit.kind).toBe('stairs');
    expect(chuteExit.bidirectional).toBe(false);
    expect(chuteExit.requiresFlag).toBe('vestry_seal');

    // Verify complete P1 fidelity & drop accounting
    expect(report.kept.some((k) => k.includes('ProjectBundle v1 envelope unwrapped'))).toBe(true);
    expect(report.simplified.some((s) => s.includes('playerTemplate.startingEquipment'))).toBe(true);
    expect(report.simplified.some((s) => s.includes('transitions (1)'))).toBe(true);
    expect(report.simplified.some((s) => s.includes('connection/entryGate conditions'))).toBe(true);
    expect(report.simplified.some((s) => s.includes('entityPlacements.spawnCondition'))).toBe(true);
    expect(report.simplified.some((s) => s.includes('hazardDefinitions'))).toBe(true);
    expect(report.dropped).toContain('assets');
    expect(report.dropped).toContain('assetPacks');
    expect(report.dropped).toContain('lootTables');
    expect(report.dropped.some((d) => d.includes('itemPlacements.lootTableId'))).toBe(true);
    expect(report.dropped.some((d) => d.includes('hazardDefinitions'))).toBe(true);
    expect(report.dropped.some((d) => d.includes('zone 2.5D/physics hints'))).toBe(true);

    // 3. Studio adds a custom Studio-only room (`bell-annex`), a Studio exit, switches artPresetId,
    //    and pins an anchor onto `chapel-alcove`
    const studioEdited = structuredClone(proj);
    studioEdited.artPresetId = 'storybook-gouache';
    studioEdited.artDirectionPrompt = 'Storybook gouache illustration, matte paper grain.';
    const alcove = studioEdited.rooms.find((r) => r.id === 'chapel-alcove')!;
    alcove.neural.canonicalAnchor = {
      relativePath: 'anchors/alcove.jpg',
      mimeType: 'image/jpeg',
      width: 1280,
      height: 720,
      byteLength: 1024,
      sha256: 'b'.repeat(64),
      architecturalOnly: false,
      provenance: {
        kind: 'manual-upload',
        capturedAt: '2026-12-25T00:00:00.000Z',
        synthIdWatermarked: false,
        license: 'MIT',
        commercialUseAllowed: true,
      },
    };
    studioEdited.rooms.push({
      ...structuredClone(alcove),
      id: 'bell-annex',
      name: 'Bell Annex',
      occupants: [
        {
          id: 'bell-ringer',
          name: 'Bell Ringer',
          role: 'npc',
          appearancePrompt: 'elderly cloaked bell ringer',
          waitForTrigger: true,
        },
      ],
    });
    studioEdited.exits.push({
      id: 'chapel-nave--bell-annex',
      fromRoomId: 'chapel-nave',
      toRoomId: 'bell-annex',
      bidirectional: true,
      kind: 'stairs',
      visualPortalPrompt: 'narrow spiral stair to the bell annex',
      transitionLabel: 'Climb to Bell Annex',
    });

    const saveStudioResp = await fetch(`${srv.url}/api/projects/${proj.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(studioEdited),
    });
    expect(saveStudioResp.status).toBe(200);

    // 4. Reject wrong-source re-import with HTTP 409 WF_SOURCE_MISMATCH
    const wrongSourceBundle = structuredClone(CHAPEL_V53_BUNDLE_GOLDEN);
    wrongSourceBundle.project.id = 'totally-different-town';
    const mismatchResp = await fetch(`${srv.url}/api/projects/import-wf`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        wfJson: wrongSourceBundle,
        targetProjectId: proj.id,
      }),
    });
    expect(mismatchResp.status).toBe(409);
    expect((await mismatchResp.json()).error).toBe('WF_SOURCE_MISMATCH');

    // 5. Re-import same source: Studio-only room `bell-annex`, its exit, and `artPresetId` survive intact!
    const reimportSameResp = await fetch(`${srv.url}/api/projects/import-wf`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        wfJson: CHAPEL_V53_BUNDLE_GOLDEN,
        targetProjectId: proj.id,
      }),
    });
    expect(reimportSameResp.status).toBe(200);
    const reimportedSame = (await reimportSameResp.json()) as {
      project: typeof proj;
      preservedStudioRooms: number;
      preservedAnchors: number;
    };
    expect(reimportedSame.preservedStudioRooms).toBe(1);
    expect(reimportedSame.project.artPresetId).toBe('storybook-gouache');
    expect(reimportedSame.project.rooms.some((r) => r.id === 'bell-annex')).toBe(true);
    expect(reimportedSame.project.exits.some((e) => e.id === 'chapel-nave--bell-annex')).toBe(true);

    // 6. Upstream removes `chapel-alcove` (which holds a pinned Studio anchor) ->
    //    blocks with HTTP 409 WF_REIMPORT_DELETION_CONFIRM_REQUIRED until confirmDropRemovedRooms: true!
    const bundleWithoutAlcove = structuredClone(CHAPEL_V53_BUNDLE_GOLDEN);
    bundleWithoutAlcove.project.zones = bundleWithoutAlcove.project.zones.filter(
      (z: { id: string }) => z.id !== 'chapel-alcove',
    );
    bundleWithoutAlcove.project.connections = bundleWithoutAlcove.project.connections.filter(
      (c: { fromZoneId: string; toZoneId: string }) =>
        c.fromZoneId !== 'chapel-alcove' && c.toZoneId !== 'chapel-alcove',
    );
    bundleWithoutAlcove.project.transitions = [];

    const blockedDropResp = await fetch(`${srv.url}/api/projects/import-wf`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        wfJson: bundleWithoutAlcove,
        targetProjectId: proj.id,
      }),
    });
    expect(blockedDropResp.status).toBe(409);
    const blockedBody = (await blockedDropResp.json()) as {
      error: string;
      droppedRoomsWithAssets: Array<{ roomId: string; hasAnchors: boolean }>;
    };
    expect(blockedBody.error).toBe('WF_REIMPORT_DELETION_CONFIRM_REQUIRED');
    expect(blockedBody.droppedRoomsWithAssets).toEqual([
      expect.objectContaining({ roomId: 'chapel-alcove', hasAnchors: true }),
    ]);

    // Confirming deletion succeeds while STILL preserving Studio-only `bell-annex`!
    const confirmedDropResp = await fetch(`${srv.url}/api/projects/import-wf`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        wfJson: bundleWithoutAlcove,
        targetProjectId: proj.id,
        confirmDropRemovedRooms: true,
      }),
    });
    expect(confirmedDropResp.status).toBe(200);
    const confirmedBody = (await confirmedDropResp.json()) as {
      project: typeof proj;
      preservedStudioRooms: number;
      droppedRoomsWithAssets: Array<{ roomId: string }>;
    };
    expect(confirmedBody.project.rooms.some((r) => r.id === 'chapel-alcove')).toBe(false);
    expect(confirmedBody.project.rooms.some((r) => r.id === 'bell-annex')).toBe(true);
    expect(confirmedBody.preservedStudioRooms).toBe(1);
    expect(confirmedBody.droppedRoomsWithAssets.map((d) => d.roomId)).toEqual(['chapel-alcove']);
  });

  it('covers spawnCondition="never", soft entryGate, hazard weather cue, consumable items, and native-project re-import guard', () => {
    expect(() => unwrapWorldForgeEnvelope(null)).toThrow(WfImportError);
    const nativeStudio = createStarterTownProject();
    expect(() => mergeWorldForgeReimport(nativeStudio, CHAPEL_V53_BUNDLE_GOLDEN)).toThrow(
      /native Studio project/i,
    );

    const specialWf = {
      id: 'hazard-watch',
      name: 'Hazard Watch',
      schemaVersion: '5.3.0',
      zones: [
        {
          id: 'watch-yard',
          name: 'Watch Yard',
          gridX: 0,
          gridY: 0,
          gridWidth: 6,
          gridHeight: 6,
          hazardRefs: ['ember-ash'],
          entryGate: { conditions: ['party-size:>=2'], mode: 'soft' as const },
        },
      ],
      hazardDefinitions: [{ id: 'ember-ash', name: 'Ember Ash' }],
      entityPlacements: [
        { entityId: 'disabled-guard', zoneId: 'watch-yard', role: 'npc', spawnCondition: 'never' },
      ],
      itemPlacements: [
        { itemId: 'healing-draught', zoneId: 'watch-yard', hidden: false, slot: 'consumable' },
        { itemId: 'watch-pike', zoneId: 'watch-yard', hidden: false, statModifiers: { vigor: 2 } },
      ],
      playerTemplate: {
        name: 'Warden',
        startingEquipment: { weapon: 'watch-pike' },
      },
    };
    const { project, report } = importFromWorldForge(specialWf);
    expect(project.rooms[0]!.ambient.weatherPrompt).toContain('ember ash');
    expect(project.rooms[0]!.occupants).toHaveLength(0);
    // watch-pike inherited weapon slot from playerTemplate.startingEquipment!
    expect(project.rpg?.items.find((i) => i.id === 'watch-pike')?.equipment?.slot).toBe('weapon');
    expect(report.simplified.some((s) => s.includes('spawnCondition="never"'))).toBe(true);
    expect(report.simplified.some((s) => s.includes('slot="consumable"'))).toBe(true);
    expect(report.simplified.some((s) => s.includes('1 soft advisory gate'))).toBe(true);
  });

  it('accounts for all populated v5.3.0 fields in chapel-threshold-v5.3.wfproject.json without silent loss', () => {
    const { project, report } = importFromWorldForge(CHAPEL_V53_BUNDLE_GOLDEN);
    expect(() => WalkWorldProjectSchema.parse(project)).not.toThrow();

    expect(report.dropped).toContain('difficulty');
    expect(report.dropped).toContain('narratorTone');
    expect(report.dropped).toContain('playerTemplate.defaultArchetypeId');
    expect(report.dropped).toContain('playerTemplate.custom');
    expect(report.dropped.some((d) => d.startsWith('entityPlacements.ai.goals'))).toBe(true);
    expect(report.dropped.some((d) => d.startsWith('entityPlacements.ai.fears'))).toBe(true);
    expect(report.dropped.some((d) => d.startsWith('itemPlacements.container'))).toBe(true);
    expect(report.dropped.some((d) => d.startsWith('transitions.tags'))).toBe(true);

    // chapel-entrance has light: 8 -> daytime lighting
    const entrance = project.rooms.find((r) => r.id === 'chapel-entrance')!;
    expect(entrance.ambient.timeOfDay).toBe('day');
    expect(entrance.ambient.lightingPrompt.toLowerCase()).toContain('daylight');
  });

  it('does not increment macroKindsSimplified for skipped duplicate connections', () => {
    const wfWithDupes = {
      id: 'dupe-conn-test',
      name: 'Duplicate Connection Test',
      zones: [
        { id: 'room-a', name: 'Room A', gridX: 0, gridY: 0, gridWidth: 4, gridHeight: 4 },
        { id: 'room-b', name: 'Room B', gridX: 4, gridY: 0, gridWidth: 4, gridHeight: 4 },
      ],
      connections: [
        { fromZoneId: 'room-a', toZoneId: 'room-b', kind: 'door', bidirectional: true },
        { fromZoneId: 'room-a', toZoneId: 'room-b', kind: 'warp', bidirectional: false },
      ],
    };
    const { project, report } = importFromWorldForge(wfWithDupes);
    expect(project.exits).toHaveLength(1);
    expect(project.exits[0]!.kind).toBe('door');
    expect(report.simplified.some((s) => s.includes('warp'))).toBe(false);
  });

  it('reports overlapping entryGate flag instead of silently dropping destGate.requiresFlag', () => {
    const wfWithOverlappingGates = {
      id: 'overlap-gates-test',
      name: 'Overlapping Gates Test',
      zones: [
        { id: 'hall', name: 'Hall', gridX: 0, gridY: 0, gridWidth: 4, gridHeight: 4 },
        {
          id: 'vault',
          name: 'Vault',
          gridX: 4,
          gridY: 0,
          gridWidth: 4,
          gridHeight: 4,
          entryGate: {
            conditions: ['flag:vault_ward_broken'],
            mode: 'hard' as const,
            reason: 'Sealed by ancient ward.',
          },
        },
        {
          id: 'sanctum',
          name: 'Sanctum',
          gridX: 8,
          gridY: 0,
          gridWidth: 4,
          gridHeight: 4,
          entryGate: {
            conditions: ['flag:same_seal'],
            mode: 'hard' as const,
          },
        },
      ],
      connections: [
        {
          fromZoneId: 'hall',
          toZoneId: 'vault',
          condition: 'flag:iron_key',
          bidirectional: true,
        },
        {
          fromZoneId: 'hall',
          toZoneId: 'sanctum',
          condition: 'flag:same_seal',
          bidirectional: true,
        },
      ],
    };
    const { project, report } = importFromWorldForge(wfWithOverlappingGates);
    const vaultExit = project.exits.find((e) => e.id === 'hall--vault')!;
    expect(vaultExit.requiresFlag).toBe('iron_key');
    expect(
      report.dropped.some(
        (d) => d.includes('vault_ward_broken') && d.includes('iron_key') && d.includes('hall--vault'),
      ),
    ).toBe(true);
    expect(report.simplified.some((s) => s.includes('1 non-flag predicate(s)'))).toBe(true);
    // Identical flag on conn.condition and entryGate should not produce a false-positive drop
    expect(report.dropped.some((d) => d.includes('same_seal'))).toBe(false);
  });

  it('synthesizes a valid ExitEdge when a building has no explicit connection', () => {
    const wfWithOrphanBuilding = {
      id: 'orphan-bldg-test',
      name: 'Orphan Building Test',
      zones: [
        { id: 'plaza', name: 'Plaza', gridX: 0, gridY: 0, gridWidth: 8, gridHeight: 8 },
        { id: 'smithy', name: 'Smithy Interior', gridX: 8, gridY: 0, gridWidth: 4, gridHeight: 4 },
      ],
      connections: [],
      buildings: [
        {
          id: 'iron-smithy',
          name: 'Iron Smithy',
          zoneId: 'plaza',
          interiorZoneId: 'smithy',
          buildingType: 'forge',
        },
      ],
    };
    const { project, report } = importFromWorldForge(wfWithOrphanBuilding);
    expect(() => WalkWorldProjectSchema.parse(project)).not.toThrow();
    expect(project.buildings).toHaveLength(1);
    const bldg = project.buildings[0]!;
    const matchingExit = project.exits.find((e) => e.id === bldg.entryExitId);
    expect(matchingExit).toBeDefined();
    expect(matchingExit!.fromRoomId).toBe('plaza');
    expect(matchingExit!.toRoomId).toBe('smithy');
    expect(matchingExit!.kind).toBe('door');
    expect(report.simplified.some((s) => s.includes('synthesized 1 missing building entry'))).toBe(
      true,
    );
  });

  it('infers daytime timeOfDay and daytime lightingPrompt for light levels above 6', () => {
    expect(inferTimeOfDay({ id: 'sunlit-yard', light: 7 })).toBe('day');
    expect(inferTimeOfDay({ id: 'sunlit-yard', light: 10 })).toBe('day');
    expect(inferTimeOfDay({ id: 'twilight-yard', light: 6 })).toBe('dusk');
    expect(inferTimeOfDay({ id: 'midnight-yard', light: 2 })).toBe('night');
    expect(inferTimeOfDay({ id: 'deep-crypt', light: 9 })).toBe('underground');
    expect(inferTimeOfDay({ id: 'override-yard', light: 9, timeOfDay: 'dawn' })).toBe('dawn');

    expect(inferLightingPrompt({ light: 8 }, 'day').toLowerCase()).toContain('daylight');
    expect(inferLightingPrompt({ light: 6 }, 'dusk').toLowerCase()).toContain('dusk');
  });
});
