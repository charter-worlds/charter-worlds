// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/pr11a-runtime.fuzz.test.ts
// Property-based `fast-check` fuzzing for PR 11A invariants:
// 1. `alignWidthToFrames(w, fc)` exact divisibility & bounds across all frameCount 1..8
// 2. `resolveObstaclePushOut` non-NaN, clearance & WalkGrid walkability invariants
// 3. Random action-sequence deterministic `stateHash` replay + snapshot round-trip parity

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { alignWidthToFrames, SPRITE_MAX_DIM_PX } from '../../src/server/sprite-codec.js';
import { CharterRpgSession } from '../../src/shared/rpg-session.js';
import { createStarterTownProject, WalkWorldProjectSchema } from '../../src/shared/schema.js';
import {
  resolveObstaclePushOut,
  sampleWalkGridFloorY,
  WALK_CELL_BLOCKED,
  type DecodedWalkGrid,
} from '../../src/shared/walk-grid-runtime.js';
import { fuzzAssertOptions } from './fuzz-config.js';

function makeFuzzWalkGrid(): DecodedWalkGrid {
  const width = 40;
  const height = 40;
  const cells = new Uint16Array(width * height);
  for (let gz = 0; gz < height; gz++) {
    for (let gx = 0; gx < width; gx++) {
      cells[gz * width + gx] =
        gx === 0 || gz === 0 || gx === width - 1 || gz === height - 1 ? WALK_CELL_BLOCKED : 0;
    }
  }
  return {
    cellSizeMeters: 0.1,
    width,
    height,
    originX: -2.0,
    originY: 0,
    originZ: -2.0,
    heightStepMeters: 0.002,
    cells,
  };
}

function makeFuzzRpgProject(seed: number) {
  const town = createStarterTownProject('Fuzz Keep', 'dark gothic');
  const r0 = town.rooms[0]!;
  r0.occupants = [
    {
      id: 'keeper',
      name: 'Keeper',
      role: 'merchant',
      appearancePrompt: 'robed keeper',
      waitForTrigger: true,
      dialogueId: 'keeper-dlg',
    },
  ];
  r0.interactables = [
    { id: 'lever', name: 'Lever', visualPrompt: 'lever', distanceHint: 'midground' },
  ];
  r0.neural.bakedSplat = {
    relativePath: 'splats/r0.spz',
    format: 'spz',
    byteLength: 64,
    sha256: 'a'.repeat(64),
    hotspotAnchors: {
      lever: {
        position: [0, 0, -1],
        propMachine: {
          initialState: 'off',
          states: [
            { id: 'off', visible: true },
            { id: 'on', visible: true },
          ],
          transitions: [
            { id: 'flip-on', fromState: 'off', toState: 'on', setsFlags: ['lever_on'] },
            { id: 'flip-off', fromState: 'on', toState: 'off' },
          ],
        },
      },
    },
    provenance: {
      generatorId: 'local-upload',
      bakedAt: '2026-12-13T00:00:00.000Z',
      license: 'MIT',
      commercialUseAllowed: true,
    },
  };
  town.rpg = {
    enabled: true,
    seed,
    rulesetId: 'standard-v1',
    playerName: 'Runner',
    savePersistence: 'opt-in-browser',
    startingInventory: ['coin', 'coin', 'tonic'],
    items: [
      { id: 'coin', name: 'Coin', stackable: true },
      { id: 'token', name: 'Token', stackable: true },
      {
        id: 'tonic',
        name: 'Tonic',
        usable: { consumeOnUse: true, resourceDeltas: { hp: 2 }, useText: 'Refreshing.' },
      },
    ],
    dialogues: [
      {
        id: 'keeper-dlg',
        speakers: ['keeper'],
        entryNodeId: 'n0',
        nodes: {
          n0: {
            id: 'n0',
            text: 'Trade?',
            choices: [
              {
                id: 'swap',
                text: 'Swap coin for token',
                nextNodeId: 'n0',
                maxPurchases: 3,
                effects: [
                  { type: 'barter-swap', params: { takeItemId: 'coin', takeCount: 1, giveItemId: 'token', giveCount: 1 } },
                ],
              },
            ],
          },
        },
      },
    ],
    quests: [
      {
        id: 'q-flip',
        name: 'Flip Lever',
        activeFromStart: true,
        stages: [
          {
            id: 's1',
            name: 'Flip On',
            triggers: [
              { event: 'flag-set', params: { flag: 'lever_on' }, effect: { type: 'advance', params: {} } },
            ],
          },
        ],
      },
    ],
  };
  return WalkWorldProjectSchema.parse(town);
}

describe('PR 11A Property-Based Fuzzing (fast-check)', () => {
  it('alignWidthToFrames guarantees exact divisibility and bounds for all frame counts 1..8', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 8192 }),
        fc.integer({ min: 1, max: 8 }),
        (rawWidth, frameCount) => {
          const aligned = alignWidthToFrames(rawWidth, frameCount);
          expect(Number.isInteger(aligned)).toBe(true);
          expect(aligned % frameCount).toBe(0);
          expect(aligned).toBeGreaterThanOrEqual(frameCount * 8);
          expect(aligned).toBeLessThanOrEqual(SPRITE_MAX_DIM_PX);
        },
      ),
      fuzzAssertOptions(200),
    );
  });

  it('resolveObstaclePushOut never emits NaN and always lands on a walkable WalkGrid cell', () => {
    const grid = makeFuzzWalkGrid();
    fc.assert(
      fc.property(
        fc.double({ min: -1.2, max: 1.2, noNaN: true }),
        fc.double({ min: -1.2, max: 1.2, noNaN: true }),
        fc.double({ min: -0.8, max: 0.8, noNaN: true }),
        fc.double({ min: -0.8, max: 0.8, noNaN: true }),
        fc.double({ min: 0.1, max: 0.6, noNaN: true }),
        (px, pz, ox, oz, rad) => {
          const out = resolveObstaclePushOut(px, pz, [{ x: ox, z: oz, radiusMeters: rad }], grid, 0.22, 0.02);
          expect(Number.isFinite(out.x)).toBe(true);
          expect(Number.isFinite(out.z)).toBe(true);
          expect(sampleWalkGridFloorY(grid, out.x, out.z)).not.toBeNull();
          if (out.pushed) {
            // Either outside obstacle clearance or fallback walkable cell
            const dist = Math.hypot(out.x - ox, out.z - oz);
            expect(dist).toBeGreaterThanOrEqual(0.22 + rad - 0.15);
          }
        },
      ),
      fuzzAssertOptions(150),
    );
  });

  it('random action traces replay to byte-exact stateHash and preserve global mirrors across snapshots', () => {
    const opArb = fc.oneof(
      fc.constant({ kind: 'grant' as const, item: 'coin' }),
      fc.constant({ kind: 'consume' as const, item: 'coin' }),
      fc.constant({ kind: 'use' as const, item: 'tonic' }),
      fc.constant({ kind: 'barter' as const }),
      fc.constant({ kind: 'flip' as const, tr: 'flip-on' }),
      fc.constant({ kind: 'flip' as const, tr: 'flip-off' }),
      fc.constant({ kind: 'flag' as const, flag: 'custom_f' }),
    );

    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 99999 }),
        fc.array(opArb, { minLength: 1, maxLength: 18 }),
        (seed, ops) => {
          const project = makeFuzzRpgProject(seed);
          const leverIa = project.rooms[0]!.interactables[0]!;
          const run = (s: CharterRpgSession) => {
            for (const op of ops) {
              if (op.kind === 'grant') s.grantItem(op.item);
              else if (op.kind === 'consume') s.consumeItem(op.item);
              else if (op.kind === 'use') s.useInventoryItem(op.item);
              else if (op.kind === 'flag') s.setFlag(op.flag, true);
              else if (op.kind === 'flip') s.executeHotspotTransition(project.rooms[0]!.id, leverIa, op.tr);
              else if (op.kind === 'barter') {
                s.startDialogueForOccupant('keeper');
                s.chooseDialogueOption('swap');
                s.closeDialogue();
              }
            }
          };

          const s1 = CharterRpgSession.create(project)!;
          const s2 = CharterRpgSession.create(project)!;
          run(s1);
          run(s2);

          expect(s1.getStateHash()).toBe(s2.getStateHash());
          expect(s1.getGlobals()['item_count:coin']).toBe(s1.getItemCount('coin'));
          expect(s1.getGlobals()['has_item:coin']).toBe(s1.getItemCount('coin') > 0);
          expect(s1.getGlobals()[`prop:${project.rooms[0]!.id}:lever`]).toBe(
            s1.getPropStates()[`${project.rooms[0]!.id}:lever`],
          );

          const snap = s1.exportSnapshot(
            { position: [0, 1.65, 0], yawDeg: 0, pitchDeg: 0 },
            [],
            '2026-12-13T00:00:00.000Z',
          );
          const s3 = CharterRpgSession.create(project)!;
          s3.importSnapshotJson(snap.json);
          expect(s3.getStateHash()).toBe(s1.getStateHash());

          s1.dispose();
          s2.dispose();
          s3.dispose();
        },
      ),
      fuzzAssertOptions(35),
    );
  }, 120_000);
});
