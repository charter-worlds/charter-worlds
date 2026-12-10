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
  resolveStartingRoomId,
} from '../src/shared/wf-importer.js';

const CHAPEL_FIXTURE = JSON.parse(
  readFileSync(resolve(process.cwd(), 'spike/fixtures/chapel-threshold.json'), 'utf8'),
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
});
