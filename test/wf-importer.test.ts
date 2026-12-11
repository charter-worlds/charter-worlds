// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  StrictSidecarSubmitActionParamsSchema,
  WalkWorldProjectSchema,
  buildStrictSidecarMoveAction,
  createStarterTownProject,
} from '../src/shared/schema.js';
import {
  importFromWorldForge,
  mapWfZoneRect,
  mergeWorldForgeReimport,
  resolveStartingRoomId,
} from '../src/shared/wf-importer.js';

const CHAPEL_FIXTURE = JSON.parse(
  readFileSync(resolve(process.cwd(), 'fixtures/chapel-threshold.json'), 'utf8'),
);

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
        { fromZoneId: 'dock-square', toZoneId: 'smuggler-cellar', kind: 'warp', bidirectional: false },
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
  });
});
