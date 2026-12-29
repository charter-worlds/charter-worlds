// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop

import { describe, expect, it } from 'vitest';
import {
  WALK_CELL_BLOCKED,
  decodeWalkGrid,
  hasWalkGridLineOfSight,
  resolveDynamicCircleSlide,
  resolveObstaclePushOut,
  resolveWalkGridSlide,
  sampleWalkGridFloorY,
  type DecodedWalkGrid,
} from '../src/shared/walk-grid-runtime.js';
import {
  compileContentPack,
  normalizeConditionForEngine,
  normalizeEffectForEngine,
  normalizeQuestConditionForEngine,
  normalizeQuestForEngine,
} from '../src/shared/rpg-compile.js';
import { createStarterTownProject } from '../src/shared/schema.js';

function makeGrid(width: number, height: number, fillVal = 0, cellSizeMeters = 0.5): DecodedWalkGrid {
  const cells = new Uint16Array(width * height);
  cells.fill(fillVal);
  return {
    cellSizeMeters,
    width,
    height,
    originX: 0,
    originY: 0,
    originZ: 0,
    heightStepMeters: 0.01,
    cells,
  };
}

function encodeRle(runs: Array<[number, number]>): string {
  const buf = Buffer.alloc(runs.length * 4);
  for (let i = 0; i < runs.length; i++) {
    buf.writeUInt16LE(runs[i]![0], i * 4);
    buf.writeUInt16LE(runs[i]![1], i * 4 + 2);
  }
  return buf.toString('base64');
}

describe('walk-grid-runtime.ts — decoder, LOS, obstacle pushout & slide branch coverage', () => {
  it('validates decodeWalkGrid error bounds and sampleWalkGridFloorY edge cases', () => {
    const base = {
      version: 1 as const,
      width: 2,
      height: 2,
      cellSizeMeters: 0.2,
      originX: 0,
      originY: 0,
      originZ: 0,
      heightStepMeters: 0.002,
      rleBase64: encodeRle([[0, 4]]),
      sourceTransformHash: '0'.repeat(64),
      reachableCellCount: 0,
    };
    const decoded = decodeWalkGrid({ ...base, heightStepMeters: undefined as unknown as number });
    expect(decoded.heightStepMeters).toBe(0.002);

    expect(() => decodeWalkGrid({ ...base, width: 0 })).toThrow(/Invalid WalkGrid metadata/);
    expect(() => decodeWalkGrid({ ...base, height: 300 })).toThrow(/Invalid WalkGrid metadata/);
    expect(() => decodeWalkGrid({ ...base, cellSizeMeters: 2.0 })).toThrow(/Invalid WalkGrid metadata/);
    expect(() => decodeWalkGrid({ ...base, originX: Number.NaN })).toThrow(/Invalid WalkGrid origin/);
    expect(() => decodeWalkGrid({ ...base, rleBase64: Buffer.from([1, 2, 3]).toString('base64') })).toThrow(
      /Corrupt WalkGrid RLE/,
    );
    expect(() => decodeWalkGrid({ ...base, rleBase64: encodeRle([[0, 0]]) })).toThrow(/RLE run overflow/);
    expect(() => decodeWalkGrid({ ...base, rleBase64: encodeRle([[0, 5]]) })).toThrow(/RLE run overflow/);
    expect(() => decodeWalkGrid({ ...base, rleBase64: encodeRle([[0, 2]]) })).toThrow(/Truncated WalkGrid RLE/);

    expect(sampleWalkGridFloorY(decoded, Number.NaN, 0)).toBeNull();
    expect(sampleWalkGridFloorY(decoded, -1, 0)).toBeNull();
    expect(sampleWalkGridFloorY(decoded, 10, 0)).toBeNull();
  });

  it('covers resolveDynamicCircleSlide and resolveObstaclePushOut fallback paths', () => {
    expect(resolveDynamicCircleSlide(1, 2, undefined)).toEqual({ x: 1, z: 2, collided: false });
    expect(resolveDynamicCircleSlide(1, 2, [{ x: 1, z: 2, radiusMeters: 0 }])).toEqual({
      x: 1,
      z: 2,
      collided: false,
    });
    // Exact center overlap (d2 <= 1e-10) pushes along +X
    const exact = resolveDynamicCircleSlide(1, 2, [{ x: 1, z: 2, radiusMeters: 0.3 }], 0.22);
    expect(exact.collided).toBe(true);
    expect(exact.x).toBeCloseTo(1.52);

    // No collision -> pushed: false
    expect(resolveObstaclePushOut(5, 5, [{ x: 0, z: 0, radiusMeters: 0.3 }])).toEqual({
      x: 5,
      z: 5,
      pushed: false,
    });

    // Collision where radial pushout lands on blocked cell -> 8-direction ring search finds walkable cell
    const gRing = makeGrid(6, 6, 0, 0.5);
    // Block right side where direct pushout (+X) would land
    gRing.cells[2 * 6 + 3] = WALK_CELL_BLOCKED;
    gRing.cells[2 * 6 + 4] = WALK_CELL_BLOCKED;
    const pushedRing = resolveObstaclePushOut(1.25, 1.25, [{ x: 1.25, z: 1.25, radiusMeters: 0.3 }], gRing);
    expect(pushedRing.pushed).toBe(true);
    expect(sampleWalkGridFloorY(gRing, pushedRing.x, pushedRing.z)).not.toBeNull();

    // Collision where all 8 ring directions are blocked -> falls back to findNearestWalkableCenter
    const gFar = makeGrid(8, 8, WALK_CELL_BLOCKED, 0.5);
    gFar.cells[7 * 8 + 7] = 0; // single walkable cell far away
    const pushedFar = resolveObstaclePushOut(1.0, 1.0, [{ x: 1.0, z: 1.0, radiusMeters: 0.3 }], gFar);
    expect(pushedFar.pushed).toBe(true);
    expect(pushedFar.x).toBeCloseTo(3.75);
    expect(pushedFar.z).toBeCloseTo(3.75);

    // All cells blocked -> nearest is null -> returns out.x, out.z
    const gBlocked = makeGrid(4, 4, WALK_CELL_BLOCKED, 0.5);
    const pushedNone = resolveObstaclePushOut(1.0, 1.0, [{ x: 1.0, z: 1.0, radiusMeters: 0.3 }], gBlocked);
    expect(pushedNone.pushed).toBe(true);
  });

  it('covers hasWalkGridLineOfSight across cardinal/diagonal/negative/blocked rays', () => {
    const g = makeGrid(6, 6, 0, 0.5);
    g.cells[2 * 6 + 2] = WALK_CELL_BLOCKED;

    expect(hasWalkGridLineOfSight(g, Number.NaN, 0, 1, 1)).toBe(false);
    // Same cell
    expect(hasWalkGridLineOfSight(g, 0.1, 0.1, 0.2, 0.2)).toBe(true);
    // Negative dx & dz clear ray
    expect(hasWalkGridLineOfSight(g, 2.7, 2.7, 0.2, 2.7)).toBe(true);
    expect(hasWalkGridLineOfSight(g, 0.2, 2.7, 0.2, 0.2)).toBe(true);
    // Blocked mid-ray (far from end)
    expect(hasWalkGridLineOfSight(g, 0.2, 1.25, 2.7, 1.25)).toBe(false);
    // Blocked cell adjacent to walkable destination -> false
    expect(hasWalkGridLineOfSight(g, 0.2, 1.25, 1.75, 1.25)).toBe(false);
    // Blocked cell adjacent to blocked destination (wall plaque) -> true
    g.cells[2 * 6 + 3] = WALK_CELL_BLOCKED;
    expect(hasWalkGridLineOfSight(g, 0.2, 1.25, 1.75, 1.25)).toBe(true);
  });

  it('covers resolveWalkGridSlide trapped escape, bounds clamping, cell-center pushout, and obstacle collision', () => {
    // 1. Trapped in blocked cell -> direct move to walkable cell
    const g = makeGrid(6, 6, 0, 0.5);
    g.cells[0] = WALK_CELL_BLOCKED;
    const directEsc = resolveWalkGridSlide(g, [0.2, 1.65, 0.2], [0.75, 1.65, 0.75]);
    expect(directEsc.escapedBlocked).toBe(true);
    expect(directEsc.floorY).toBe(0);

    // 2. All-blocked grid -> returns toPos with floorY: null
    const allBlocked = makeGrid(3, 3, WALK_CELL_BLOCKED, 0.5);
    const noWalk = resolveWalkGridSlide(allBlocked, [0.5, 1.65, 0.5], [0.7, 1.65, 0.7]);
    expect(noWalk.escapedBlocked).toBe(true);
    expect(noWalk.floorY).toBeNull();

    // 3. Starting outside grid moving away from nearest walkable -> steered toward nearest
    const steerEsc = resolveWalkGridSlide(g, [-1.0, 1.65, 0.75], [-1.5, 1.65, 0.75]);
    expect(steerEsc.escapedBlocked).toBe(true);
    expect(steerEsc.x).toBeGreaterThan(-1.0);

    // 4. Starting outside grid with zero movement -> stays put
    const zeroEsc = resolveWalkGridSlide(g, [-1.0, 1.65, 0.75], [-1.0, 1.65, 0.75]);
    expect(zeroEsc.escapedBlocked).toBe(false);
    expect(zeroEsc.collided).toBe(true);

    // 5. Boundary clamps (minX, maxX, minZ, maxZ)
    expect(resolveWalkGridSlide(g, [1.0, 1.65, 1.0], [-5.0, 1.65, 1.0]).collided).toBe(true);
    expect(resolveWalkGridSlide(g, [1.0, 1.65, 1.0], [10.0, 1.65, 1.0]).collided).toBe(true);
    expect(resolveWalkGridSlide(g, [1.0, 1.65, 1.0], [1.0, 1.65, -5.0]).collided).toBe(true);
    expect(resolveWalkGridSlide(g, [1.0, 1.65, 1.0], [1.0, 1.65, 10.0]).collided).toBe(true);

    // 6. Step inside blocked cell center (hits d2 <= 1e-10 branches for dl, dr, dt, db) + dynamic obstacles (radius<=0 & exact center)
    const gCenter = makeGrid(6, 6, 0, 0.5);
    gCenter.cells[2 * 6 + 2] = WALK_CELL_BLOCKED; // [1.0..1.5, 1.0..1.5]
    // Approaches from all 4 sides directly inside the blocked cell
    expect(resolveWalkGridSlide(gCenter, [0.9, 1.65, 1.25], [1.05, 1.65, 1.25]).collided).toBe(true);
    expect(resolveWalkGridSlide(gCenter, [1.6, 1.65, 1.25], [1.45, 1.65, 1.25]).collided).toBe(true);
    expect(resolveWalkGridSlide(gCenter, [1.25, 1.65, 0.9], [1.25, 1.65, 1.05]).collided).toBe(true);
    expect(resolveWalkGridSlide(gCenter, [1.25, 1.65, 1.6], [1.25, 1.65, 1.45]).collided).toBe(true);

    // Dynamic obstacles inside resolveWalkGridSlide (radius <= 0 ignored, exact center overlap pushed)
    const obsRes = resolveWalkGridSlide(
      gCenter,
      [2.0, 1.65, 2.0],
      [2.2, 1.65, 2.0],
      0.22,
      0.3,
      [
        { x: 2.2, z: 2.0, radiusMeters: 0 },
        { x: 2.2, z: 2.0, radiusMeters: 0.3 },
      ],
    );
    expect(obsRes.collided).toBe(true);

    // Unreachable high ledge triggers nextFloor rollback
    const gLedge = makeGrid(4, 4, 0, 0.5);
    gLedge.cells[1 * 4 + 2] = 500; // 5.0m high (> 0.3m maxStepMeters)
    const ledgeRes = resolveWalkGridSlide(gLedge, [0.75, 1.65, 0.75], [1.25, 1.65, 0.75], 0.05, 0.3);
    expect(ledgeRes.collided).toBe(true);
  });
});

describe('rpg-compile.ts — condition/trigger normalization & pack compilation branch coverage', () => {
  it('covers normalizeConditionForEngine and normalizeQuestConditionForEngine shorthands', () => {
    expect(normalizeConditionForEngine({ type: 'zone-flag', params: { flagId: 'gate_open' } })).toEqual({
      type: 'has-flag',
      params: { id: 'gate_open' },
    });
    expect(normalizeConditionForEngine({ type: 'has-flag', params: { key: 'k1' } })).toEqual({
      type: 'has-flag',
      params: { id: 'k1' },
    });
    expect(normalizeConditionForEngine({ type: 'requires-item', params: { item: 'coin', quantity: 3 } })).toEqual({
      type: 'has-item',
      params: { id: 'coin', minCount: 3 },
    });
    expect(normalizeConditionForEngine({ type: 'inventory-has', params: { itemId: 'key', count: 1 } })).toEqual({
      type: 'has-item',
      params: { id: 'key' },
    });
    expect(normalizeConditionForEngine({ type: 'custom-cond', params: { x: 1 } })).toEqual({
      type: 'custom-cond',
      params: { x: 1 },
    });

    // normalizeQuestConditionForEngine
    expect(normalizeQuestConditionForEngine({ type: 'zone-state', params: { flagId: 'f1', value: 'lit' } })).toEqual({
      type: 'global-equals',
      params: { key: 'f1', value: 'lit' },
    });
    expect(normalizeQuestConditionForEngine({ type: 'global-set', params: { flag: 'f2' } })).toEqual({
      type: 'global-set',
      params: { key: 'f2' },
    });
    expect(normalizeQuestConditionForEngine({ type: 'item-acquired', params: { item: 'relic' } })).toEqual({
      type: 'global-equals',
      params: { key: 'has_item:relic', value: true },
    });
    expect(normalizeQuestConditionForEngine({ type: 'visited-room', params: { zoneId: 'crypt' } })).toEqual({
      type: 'global-equals',
      params: { key: 'visited:crypt', value: true },
    });
    expect(
      normalizeQuestConditionForEngine({
        type: 'prop-state-changed',
        params: { roomId: 'nave', propId: 'lantern', toState: 'lit' },
      }),
    ).toEqual({
      type: 'global-equals',
      params: { key: 'prop:nave:lantern', value: 'lit' },
    });
    expect(
      normalizeQuestConditionForEngine({
        type: 'prop-state',
        params: { propKey: 'nave:bell', state: 'rung' },
      }),
    ).toEqual({
      type: 'global-equals',
      params: { key: 'prop:nave:bell', value: 'rung' },
    });
    expect(
      normalizeQuestConditionForEngine({ type: 'hostile-defeated', params: { targetId: 'acolyte' } }),
    ).toEqual({
      type: 'global-equals',
      params: { key: 'defeated:acolyte', value: true },
    });
    expect(normalizeQuestConditionForEngine({ type: 'payload-equals', params: { key: 'id' } })).toEqual({
      type: 'payload-equals',
      params: { key: 'id', value: '' },
    });
    expect(normalizeQuestConditionForEngine({ type: 'payload-entity-has-tag', params: { tag: 'undead' } })).toEqual({
      type: 'payload-entity-has-tag',
      params: { key: 'entityId', tag: 'undead' },
    });
    expect(normalizeQuestConditionForEngine({ type: 'totally-unknown', params: {} })).toEqual({
      type: 'global-equals',
      params: { key: '__unsupported_cond:totally-unknown', value: true },
    });
  });

  it('covers normalizeQuestForEngine trigger shorthands (flag, item, zone, prop, hostile, progress, fail, custom)', () => {
    const compiled = normalizeQuestForEngine({
      id: 'q-branches',
      name: 'Branch Quest',
      description: 'Covers all trigger variants',
      triggers: [
        { event: 'flag-set', params: { key: 'offer_flag' }, effect: { type: 'offer', params: {} } },
        { event: 'item-acquired', params: { item: 'offer_item' }, effect: { type: 'offer', params: {} } },
      ],
      stages: [
        {
          id: 's1',
          name: 'Gather & Explore',
          objectives: ['Test triggers'],
          nextStage: 'done',
          failStage: 'failed',
          triggers: [
            { event: 'flag-set', condition: { type: 'has-flag', params: { id: 'f_cond', value: 'yes' } }, effect: { type: 'advance', params: {} } },
            { event: 'item-acquired', params: { id: 'shard' }, effect: { type: 'progress', params: { count: 2 } } },
            { event: 'item-acquired', condition: { type: 'has-item', params: { id: 'key' } }, effect: { type: 'advance', params: {} } },
            { event: 'zone-entered', params: { zoneId: 'nave' }, effect: { type: 'advance', params: {} } },
            { event: 'zone-entered', condition: { type: 'visited-room', params: { roomId: 'crypt' } }, effect: { type: 'advance', params: {} } },
            { event: 'prop-state-changed', params: { roomId: 'nave', interactableId: 'brazier', state: 'lit' }, effect: { type: 'advance', params: {} } },
            { event: 'prop-state-changed', params: { propKey: 'nave:bell', value: 'rung' }, effect: { type: 'advance', params: {} } },
            { event: 'hostile-defeated', params: { targetId: 'wraith' }, effect: { type: 'advance', params: {} } },
            { event: 'entity-defeated', condition: { type: 'entity-defeated', params: { id: 'sentinel' } }, effect: { type: 'advance', params: {} } },
            { event: 'custom.evt', condition: { type: 'has-flag', params: { id: 'custom_ok' } }, effect: { type: 'advance', params: {} } },
            { event: 'flag-set', params: { id: 'failed_flag' }, effect: { type: 'fail', params: {} } },
          ],
        },
        { id: 'done', name: 'Done', objectives: ['Complete'] },
        { id: 'failed', name: 'Failed', objectives: ['Failed'] },
      ],
    });
    expect(compiled.compiled.stages[0]!.triggers!.length).toBeGreaterThan(10);
    expect(compiled.compiled.stages[0]!.triggers!.some((t) => t.event === 'charter.quest.reconcile')).toBe(true);
    expect(compiled.compiled.stages[0]!.triggers!.some((t) => t.effect.type === 'fail')).toBe(true);
    expect(compiled.compiled.stages[0]!.triggers!.some((t) => t.effect.type === 'progress')).toBe(true);
  });

  it('covers compileContentPack timeOfDay/scaleKind, legacy equipment fields, unique barter caps, and occupant roles', () => {
    const project = createStarterTownProject();
    // Vary timeOfDay & scaleKind across rooms
    const tods = ['day', 'dawn', 'dusk', 'night', 'underground'] as const;
    const scales = ['street', 'courtyard', 'clearing', 'interior-room', 'corridor'] as const;
    project.rooms.forEach((r, idx) => {
      r.ambient.timeOfDay = tods[idx % tods.length]!;
      r.scaleKind = scales[idx % scales.length]!;
    });
    // Add companion and hostile (with player-party faction override + no combatStats)
    const firstRoom = project.rooms[0]!;
    firstRoom.occupants.push(
      {
        id: 'occ-companion',
        name: 'Faithful Guide',
        role: 'companion',
        appearancePrompt: 'Cloaked scout',
        waitForTrigger: false,
        positionRub: [1, 0, -2],
        interactionRadiusMeters: 2,
      },
      {
        id: 'occ-hostile-override',
        name: 'Turncoat Guard',
        role: 'hostile',
        faction: 'player-party',
        appearancePrompt: 'Armored sentry',
        waitForTrigger: false,
        positionRub: [2, 0, -3],
        interactionRadiusMeters: 2,
      },
    );

    // Populate rpg items (legacy slot/vigor/instinct/will/legendary + unique), duplicate dialogue, barter-swap & grant-item
    project.rpg = {
      enabled: true,
      seed: 42,
      rulesetId: 'charter-test',
      playerName: 'Traveler',
      savePersistence: 'ephemeral',
      startingInventory: ['unique-relic'],
      items: [
        {
          id: 'legacy-blade',
          name: 'Legacy Blade',
          slot: 'weapon',
          rarity: 'legendary',
          statModifiers: { vigor: 3, instinct: 2, will: 1 },
          resourceModifiers: { maxHp: 5, maxStamina: 2 },
          requiredTags: ['trained'],
        },
        {
          id: 'rare-cloak',
          name: 'Rare Cloak',
          slot: 'armor',
          rarity: 'rare',
          statModifiers: { might: 1, agility: 2 },
        },
        {
          id: 'unique-relic',
          name: 'Unique Relic',
          unique: true,
          stackable: false,
        },
      ],
      dialogues: [
        {
          id: 'dlg-merchant',
          speakers: [],
          entryNodeId: 'n1',
          nodes: {
            n1: {
              id: 'n1',
              text: [{ text: 'Trade?', condition: { type: 'has-flag', params: { flag: 'met' } } }],
              choices: [
                {
                  id: 'c-barter',
                  text: 'Swap for relic',
                  nextNodeId: 'n1',
                  effects: [{ type: 'barter-swap', params: { rewardItemId: 'unique-relic', takeItemId: 'rare-cloak' } }],
                },
                {
                  id: 'c-grant',
                  text: 'Claim relic',
                  nextNodeId: 'n1',
                  effects: [{ type: 'grant-item', params: { item: 'unique-relic' } }],
                },
              ],
            },
          },
        },
        // Duplicate dialogue ID should be skipped cleanly
        {
          id: 'dlg-merchant',
          speakers: ['Dup'],
          entryNodeId: 'n1',
          nodes: { n1: { id: 'n1', text: 'Duplicate' } },
        },
      ],
      quests: [],
      factions: [],
      audioCues: [],
    };

    const pack = compileContentPack(project)!;
    expect(pack).not.toBeNull();
    expect(pack.equipmentCatalog.some((e) => e.id === 'legacy-blade' && e.rarity === 'legendary')).toBe(true);
    expect(pack.equipmentCatalog.some((e) => e.id === 'rare-cloak' && e.rarity === 'rare')).toBe(true);
    expect(pack.dialogueChoiceMaxPurchases['dlg-merchant:n1:c-barter']).toBe(1);
    expect(pack.dialogueChoiceMaxPurchases['dlg-merchant:n1:c-grant']).toBe(1);
    expect(pack.contentPack.entities.find((e) => e.id === 'occ-hostile-override')?.faction).toBe('hostile');
    expect(pack.contentPack.entityAi?.['occ-companion']?.profileId).toBe('follower');
  });

  it('covers normalizeQuestForEngine rewards, failConditions, trigger dedupe, and normalizeEffectForEngine shorthands', () => {
    const res = normalizeQuestForEngine({
      id: 'q-rewards',
      name: 'Reward Quest',
      activeFromStart: true,
      triggers: [
        { event: 'flag-set', params: { key: 'dup_flag' }, effect: { type: 'offer', params: {} } },
        { event: 'flag-set', params: { key: 'dup_flag' }, effect: { type: 'offer', params: {} } },
      ],
      stages: [{ id: 's1', name: 'Only Stage' }],
      rewards: [
        { type: 'xp', params: { amount: 50 } },
        { type: 'xp', params: { amount: 0 } },
        { type: 'xp', params: {} },
        { type: 'currency', params: { amount: 10, currencyId: 'gold' } },
        { type: 'currency', params: { amount: 5, id: 'silver' } },
        { type: 'currency', params: { amount: 2 } },
        { type: 'currency', params: { amount: 0 } },
        { type: 'item', params: { itemId: 'i1' } },
        { type: 'give-item', params: { id: 'i2' } },
        { type: 'grant-item', params: { item: 'i3' } },
        { type: 'item', params: {} },
        { type: 'set-flag', params: { flag: 'f1' } },
        { type: 'set-global', params: { key: 'f2' } },
        { type: 'grant-flag', params: { id: 'f3' } },
        { type: 'set-flag', params: { flag: 'f1' } },
        { type: 'set-flag', params: {} },
      ],
      failConditions: [{ type: 'has-flag', params: { flag: 'cursed' } }],
    });
    expect(res.compiled.rewards).toHaveLength(7);
    expect(res.compiled.failConditions).toHaveLength(1);
    expect(res.meta.completionFlags).toEqual(['f1', 'f2', 'f3']);

    expect(normalizeEffectForEngine({ type: 'set-flag', target: 'actor', params: { key: 'a', value: false } })).toEqual({
      type: 'set-global',
      target: 'actor',
      params: { key: 'a', value: false },
    });
    expect(normalizeEffectForEngine({ type: 'zone-flag', params: { flag: 'b' } }).params).toEqual({ key: 'b', value: true });
    expect(normalizeEffectForEngine({ type: 'set-zone-state', params: { flagId: 'c' } }).params).toEqual({
      key: 'c',
      value: true,
    });
    expect(normalizeEffectForEngine({ type: 'grant-flag', params: { id: 'd' } }).params).toEqual({ key: 'd', value: true });
    expect(normalizeEffectForEngine({ type: 'set-global', params: {} }).params).toEqual({ key: '', value: true });
    expect(normalizeEffectForEngine({ type: 'custom-fx', target: 'zone', params: { x: 1 } })).toEqual({
      type: 'custom-fx',
      target: 'zone',
      params: { x: 1 },
    });
  });
});
