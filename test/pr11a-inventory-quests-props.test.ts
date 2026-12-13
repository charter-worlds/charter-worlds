// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/pr11a-inventory-quests-props.test.ts
// Comprehensive unit + integration verification for PR 11A:
// - `prop-strip` StandeeVisualSchema (`1..8` frames) & exact `widthPx % frameCount === 0` sprite-codec alignment
// - `quest-core` closed vocabulary compiler, deterministic `gameId` registry isolation, ref-counted `dispose()`
// - Out-of-order item->quest reconciliation (`charter.quest.reconcile`), non-double-counted `progress` counters,
//   and byte-exact `stateHash` replay & snapshot parity
// - `inventory-core` declarative `usable` (`consumeOnUse`, `requiresRoomId`, `addGlobal`, `resourceDeltas`),
//   atomic `give`, transactional `barter-swap`, `minCount`, and `maxPurchases` stock persistence
// - Multi-transition 3D props (`getHotspotActionView`, `executeHotspotTransition`, `toStateOnFail`, `spentChecks`),
//   dynamic StandeeRenderEntry swaps, radial obstacle push-out clamped to `WalkGrid`, and ghost-chip suppression
// - Sound `town-audit.ts` rules (`QUEST_INVALID_REF`, `PROP_INVALID_REF`, `QUEST_UNOFFERABLE`,
//   `QUEST_UNCOMPLETABLE`, `PROP_STATE_UNREACHABLE`, `PROP_IRREVERSIBLE_CRITICAL_SINK`, barter supply, WalkGrid)

import { validateGameContent } from '@ai-rpg-engine/content-schema';
import { getQuestDefinitions, validateQuestRuntimeContent } from '@ai-rpg-engine/modules';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  BakedSplatRenderer,
  buildRoomStandeeEntries,
  isTerminalHiddenProp,
} from '../src/client/splat-renderer.js';
import {
  alignWidthToFrames,
  encodeStandeeSpriteWebp,
  frameCountForStandeeKind,
  SpriteCodecError,
} from '../src/server/sprite-codec.js';
import {
  PropStateMachineSchema,
  StandeeVisualSchema,
  type ProjectRpgConfig,
} from '../src/shared/living-schema.js';
import {
  compileContentPack,
  normalizeQuestConditionForEngine,
} from '../src/shared/rpg-compile.js';
import { CharterRpgSession } from '../src/shared/rpg-session.js';
import {
  createStarterTownProject,
  WalkWorldProjectSchema,
  type RoomNode,
  type WalkWorldProject,
} from '../src/shared/schema.js';
import { auditTownReachability } from '../src/shared/town-audit.js';
import { encodeWalkGridRle } from '../src/shared/walk-grid.js';
import {
  decodeWalkGrid,
  resolveObstaclePushOut,
  sampleWalkGridFloorY,
  WALK_CELL_BLOCKED,
  type DecodedWalkGrid,
} from '../src/shared/walk-grid-runtime.js';

function makeDummySplat(extra: Partial<NonNullable<RoomNode['neural']['bakedSplat']>> = {}) {
  return {
    relativePath: 'splats/room.spz',
    format: 'spz' as const,
    byteLength: 128,
    sha256: 'b'.repeat(64),
    provenance: {
      generatorId: 'local-upload',
      bakedAt: '2026-12-13T00:00:00.000Z',
      license: 'MIT' as const,
      commercialUseAllowed: true,
    },
    ...extra,
  };
}

function makeBorderedWalkGrid(width: number, height: number, cellSize = 0.1): DecodedWalkGrid {
  const cells = new Uint16Array(width * height);
  for (let gz = 0; gz < height; gz++) {
    for (let gx = 0; gx < width; gx++) {
      const border = gx === 0 || gz === 0 || gx === width - 1 || gz === height - 1;
      cells[gz * width + gx] = border ? WALK_CELL_BLOCKED : 0;
    }
  }
  return {
    cellSizeMeters: cellSize,
    width,
    height,
    originX: -(width * cellSize) / 2,
    originY: 0,
    originZ: -(height * cellSize) / 2,
    heightStepMeters: 0.002,
    cells,
  };
}

function buildPhase11AdventureProject(): WalkWorldProject {
  const town = createStarterTownProject('Belfry Abbey', 'dark gothic');
  const courtyard = town.rooms[0]!;
  const nave = town.rooms[1]!;

  courtyard.occupants = [
    {
      id: 'broker',
      name: 'Sister Maren',
      role: 'merchant',
      appearancePrompt: 'lantern merchant in oiled wool cloak',
      waitForTrigger: true,
      dialogueId: 'broker-talk',
    },
  ];

  courtyard.interactables = [
    {
      id: 'crypt-chest',
      name: 'Iron Reliquary',
      visualPrompt: 'heavy ironbound reliquary chest',
      distanceHint: 'midground',
      inspectText: 'An ironbound reliquary chest.',
    },
    {
      id: 'loose-coin',
      name: 'Dropped Coin',
      visualPrompt: 'glinting tarnished coin on wet cobbles',
      distanceHint: 'midground',
      inspectText: 'A tarnished silver coin.',
    },
    {
      id: 'iron-portcullis',
      name: 'Iron Portcullis',
      visualPrompt: 'heavy iron grating',
      distanceHint: 'far',
      inspectText: 'A heavy iron portcullis.',
    },
  ];

  courtyard.neural.bakedSplat = makeDummySplat({
    hotspotAnchors: {
      'crypt-chest': {
        position: [0.6, 0, -1.5],
        standeeVisual: {
          kind: 'prop-strip',
          relativePath: 'sprites/chest-3state.webp',
          widthPx: 768,
          heightPx: 256,
          byteLength: 14_000,
          sha256: 'c'.repeat(64),
          frameCount: 3,
          worldHeightMeters: 0.9,
          worldWidthMeters: 0.72,
          premultipliedAlpha: false,
        },
        propMachine: {
          initialState: 'locked',
          states: [
            {
              id: 'locked',
              label: 'Locked Reliquary',
              inspectText: 'Sealed with an intricate brass ward.',
              visible: true,
              spriteLayerIndex: 0,
            },
            {
              id: 'open',
              label: 'Open Reliquary',
              inspectText: 'The lid rests open, empty inside.',
              visible: true,
              spriteLayerIndex: 1,
            },
            {
              id: 'jammed',
              label: 'Jammed Reliquary',
              inspectText: 'A snapped pick jams the cylinder.',
              visible: true,
              spriteLayerIndex: 2,
            },
          ],
          transitions: [
            {
              id: 'pick-lock',
              fromState: 'locked',
              toState: 'open',
              toStateOnFail: 'jammed',
              actionLabel: 'Pick Brass Ward',
              grantsItems: ['crypt-key'],
              setsFlags: ['chest_opened'],
              skillCheck: {
                expression: '1d4',
                dc: 99,
                retryable: false,
                failSetsFlags: ['pick_snapped'],
              },
              narration: 'The ward clicks open, revealing the Crypt Key.',
            },
            {
              id: 'use-master-key',
              fromState: 'locked',
              toState: 'open',
              actionLabel: 'Unlock with Master Key',
              requiresItems: ['master-key'],
              consumesItems: ['master-key'],
              grantsItems: ['crypt-key'],
              setsFlags: ['chest_opened'],
              narration: 'The master key glides cleanly and frees the Crypt Key.',
            },
          ],
        },
      },
      'loose-coin': {
        position: [-0.4, 0, -1.2],
        standeeVisual: {
          kind: 'cutout-1dir',
          relativePath: 'sprites/coin.webp',
          widthPx: 128,
          heightPx: 128,
          byteLength: 4000,
          sha256: 'd'.repeat(64),
          frameCount: 1,
          worldHeightMeters: 0.35,
          worldWidthMeters: 0.35,
          premultipliedAlpha: false,
        },
        propMachine: {
          initialState: 'present',
          states: [
            { id: 'present', label: 'Take Coin', inspectText: 'A silver coin glints in the moss.', visible: true },
            { id: 'taken', visible: false },
          ],
          transitions: [
            {
              id: 'pickup-coin',
              fromState: 'present',
              toState: 'taken',
              actionLabel: 'Pick Up Coin',
              grantsItems: ['silver-coin'],
              narration: 'You pocket the silver coin.',
            },
          ],
        },
      },
      'iron-portcullis': {
        position: [0, 0, 0],
        propMachine: {
          initialState: 'raised',
          states: [
            { id: 'raised', label: 'Portcullis (Raised)', inspectText: 'Raised clear overhead.', visible: true, collisionRadiusMeters: 0 },
            { id: 'lowered', label: 'Portcullis (Lowered)', inspectText: 'Heavy iron bars seal the passage.', visible: true, collisionRadiusMeters: 0.45 },
          ],
          transitions: [
            { id: 'drop-gate', fromState: 'raised', toState: 'lowered', actionLabel: 'Drop Portcullis' },
            { id: 'lift-gate', fromState: 'lowered', toState: 'raised', actionLabel: 'Lift Portcullis' },
          ],
        },
      },
    },
  });

  town.rpg = {
    enabled: true,
    seed: 4242,
    rulesetId: 'standard-v1',
    playerName: 'Warden',
    savePersistence: 'opt-in-browser',
    startingFlags: [],
    startingInventory: ['silver-coin', 'silver-coin', 'prayer-salve', 'brass-bell', 'iron-badge'],
    items: [
      { id: 'silver-coin', name: 'Silver Coin', stackable: true },
      { id: 'crypt-key', name: 'Crypt Key', unique: true },
      { id: 'master-key', name: 'Master Key', unique: true },
      { id: 'abbey-relic', name: 'Abbey Relic', unique: true },
      { id: 'votive-candle', name: 'Votive Candle', stackable: true },
      { id: 'iron-badge', name: 'Iron Badge', description: 'A non-usable keepsake.' },
      {
        id: 'prayer-salve',
        name: 'Prayer Salve',
        usable: {
          consumeOnUse: true,
          setsFlag: 'anointed',
          addGlobal: { key: 'devotion', delta: 2, max: 3 },
          resourceDeltas: { hp: 4 },
          requiresRoomId: nave.id,
          useText: 'Warm myrrh steadies your breath.',
        },
      },
      {
        id: 'brass-bell',
        name: 'Brass Bell',
        usable: {
          consumeOnUse: false,
          setsFlag: 'bell_rung',
          useText: 'A clear bronze note echoes through the stones.',
        },
      },
      {
        id: 'healing-tonic',
        name: 'Healing Tonic',
        usable: {
          consumeOnUse: true,
          resourceDeltas: { hp: 3 },
          useText: 'You drink the bitter herbal tonic.',
        },
      },
    ],
    dialogues: [
      {
        id: 'broker-talk',
        speakers: ['broker'],
        entryNodeId: 'menu',
        nodes: {
          menu: {
            id: 'menu',
            speaker: 'Sister Maren',
            text: 'Trade fair, traveler, and I will tell you of the crypt.',
            choices: [
              {
                id: 'buy-master-key',
                text: 'Trade 3 Silver Coins for the Master Key',
                nextNodeId: 'bought',
                effects: [
                  {
                    type: 'barter-swap',
                    params: { takeItemId: 'silver-coin', takeCount: 3, giveItemId: 'master-key', giveCount: 1 },
                  },
                ],
              },
              {
                id: 'buy-tonic',
                text: 'Trade 1 Silver Coin for a Healing Tonic',
                nextNodeId: 'menu',
                maxPurchases: 2,
                condition: { type: 'has-item', params: { id: 'silver-coin', minCount: 1 } },
                effects: [
                  {
                    type: 'barter-swap',
                    params: { takeItemId: 'silver-coin', takeCount: 1, giveItemId: 'healing-tonic', giveCount: 1 },
                  },
                ],
              },
              {
                id: 'accept-crypt-quest',
                text: 'Ask about the Abbey Relic',
                nextNodeId: 'quest-brief',
                effects: [{ type: 'set-flag', params: { flag: 'crypt_quest_accepted' } }],
              },
            ],
          },
          bought: {
            id: 'bought',
            speaker: 'Sister Maren',
            text: 'Use the master key well.',
            nextNodeId: 'menu',
          },
          'quest-brief': {
            id: 'quest-brief',
            speaker: 'Sister Maren',
            text: 'Take the Crypt Key, ring the Brass Bell, and enter the inner room.',
          },
        },
      },
    ],
    quests: [
      {
        id: 'q-votive',
        name: 'Gather Votive Candles',
        description: 'Collect three votive candles for the nave.',
        activeFromStart: true,
        stages: [
          {
            id: 'collect-3',
            name: 'Collect 3 Candles',
            objectives: ['Gather 3 votive candles'],
            triggers: [
              {
                event: 'item-acquired',
                params: { itemId: 'votive-candle' },
                effect: { type: 'progress', params: { count: 3 } },
              },
            ],
          },
        ],
        rewards: [
          { type: 'xp', params: { amount: 25 } },
          { type: 'currency', params: { currencyId: 'coin', amount: 10 } },
        ],
      },
      {
        id: 'q-crypt',
        name: 'The Abbey Relic',
        description: 'Recover the Crypt Key, sound the Brass Bell, and enter the inner room.',
        triggers: [
          {
            event: 'flag-set',
            params: { flag: 'crypt_quest_accepted' },
            effect: { type: 'offer', params: {} },
          },
        ],
        stages: [
          {
            id: 'find-key',
            name: 'Obtain Crypt Key',
            objectives: ['Acquire the Crypt Key'],
            triggers: [
              {
                event: 'item-acquired',
                params: { itemId: 'crypt-key' },
                effect: { type: 'advance', params: {} },
              },
            ],
            nextStage: 'ring-bell',
          },
          {
            id: 'ring-bell',
            name: 'Sound the Brass Bell',
            objectives: ['Ring the Brass Bell'],
            triggers: [
              {
                event: 'flag-set',
                params: { flag: 'bell_rung' },
                effect: { type: 'advance', params: {} },
              },
            ],
            nextStage: 'enter-inner',
          },
          {
            id: 'enter-inner',
            name: 'Enter the Inner Room',
            objectives: ['Step into the inner sanctuary'],
            triggers: [
              {
                event: 'zone-entered',
                params: { roomId: nave.id },
                effect: { type: 'advance', params: {} },
              },
            ],
          },
        ],
        rewards: [
          { type: 'item', params: { itemId: 'abbey-relic' } },
          { type: 'set-flag', params: { flag: 'relic_recovered' } },
        ],
      },
    ],
  };

  return WalkWorldProjectSchema.parse(town);
}

describe('PR 11A Schemas & Non-POT prop-strip Sprite Codec Width Alignment', () => {
  it('validates prop-strip frameCount 1..8 while keeping 1/4/8 strict for character turnarounds', () => {
    for (let fc = 1; fc <= 8; fc++) {
      const parsed = StandeeVisualSchema.parse({
        kind: 'prop-strip',
        relativePath: `sprites/prop-${fc}.webp`,
        widthPx: fc * 64,
        heightPx: 64,
        byteLength: 4096,
        sha256: 'a'.repeat(64),
        frameCount: fc,
      });
      expect(parsed.frameCount).toBe(fc);
    }

    expect(() =>
      StandeeVisualSchema.parse({
        kind: 'turnaround-4dir',
        relativePath: 'sprites/bad.webp',
        widthPx: 300,
        heightPx: 100,
        byteLength: 4096,
        sha256: 'a'.repeat(64),
        frameCount: 3,
      }),
    ).toThrow(/turnaround-4dir/);

    expect(() =>
      PropStateMachineSchema.parse({
        initialState: 'a',
        states: [{ id: 'a', visible: true }],
        transitions: [{ id: 't1', fromState: 'a', toState: 'a', toStateOnFail: 'missing_state' }],
      }),
    ).toThrow(/fail target state/);
  });

  it('encodes real PNG strips across frameCount 1..8 with exact widthPx % frameCount === 0 and <= 128 KiB', async () => {
    const srcPng = await sharp({
      create: { width: 1024, height: 128, channels: 4, background: { r: 180, g: 120, b: 60, alpha: 1 } },
    })
      .png()
      .toBuffer();

    for (const fc of [1, 2, 3, 5, 6, 7, 8]) {
      const encoded = await encodeStandeeSpriteWebp(srcPng, { kind: 'prop-strip', frameCount: fc });
      expect(encoded.kind).toBe('prop-strip');
      expect(encoded.frameCount).toBe(fc);
      expect(encoded.widthPx % fc).toBe(0);
      expect(encoded.byteLength).toBeLessThanOrEqual(131_072);
      expect(encoded.premultipliedAlpha).toBe(false);
    }

    expect(alignWidthToFrames(1024, 3)).toBe(1023);
    expect(alignWidthToFrames(1024, 5)).toBe(1020);
    expect(alignWidthToFrames(1024, 7)).toBe(1022);
    expect(() => frameCountForStandeeKind('prop-strip', 0)).toThrow(SpriteCodecError);
    expect(() => frameCountForStandeeKind('prop-strip', 9)).toThrow(SpriteCodecError);

    // Character cutout-1dir & turnaround-8dir strict schema rejection branches
    expect(() =>
      StandeeVisualSchema.parse({
        kind: 'cutout-1dir',
        relativePath: 'sprites/c1.webp',
        widthPx: 128,
        heightPx: 128,
        byteLength: 1000,
        sha256: 'a'.repeat(64),
        frameCount: 2,
      }),
    ).toThrow(/cutout-1dir/);
    expect(() =>
      StandeeVisualSchema.parse({
        kind: 'turnaround-8dir',
        relativePath: 'sprites/c8.webp',
        widthPx: 256,
        heightPx: 64,
        byteLength: 1000,
        sha256: 'a'.repeat(64),
        frameCount: 4,
      }),
    ).toThrow(/turnaround-8dir/);
  });
});

describe('PR 11A Compiler, Session & Auditor Edge Branch Matrix', () => {
  it('normalizes all quest condition & trigger shorthands (prop-state-changed, fail stage, payload-equals, unknown fail-closed) and session error guards', async () => {
    expect(normalizeQuestConditionForEngine({ type: 'global-set', params: { flag: 'seen' } })).toEqual({
      type: 'global-set',
      params: { key: 'seen' },
    });
    expect(normalizeQuestConditionForEngine({ type: 'has-item', params: { itemId: 'key' } })).toEqual({
      type: 'global-equals',
      params: { key: 'has_item:key', value: true },
    });
    expect(normalizeQuestConditionForEngine({ type: 'zone-entered', params: { roomId: 'crypt' } })).toEqual({
      type: 'global-equals',
      params: { key: 'visited:crypt', value: true },
    });
    expect(
      normalizeQuestConditionForEngine({
        type: 'prop-state-changed',
        params: { roomId: 'r0', hotspotId: 'door', stateId: 'open' },
      }),
    ).toEqual({
      type: 'global-equals',
      params: { key: 'prop:r0:door', value: 'open' },
    });
    expect(
      normalizeQuestConditionForEngine({ type: 'payload-equals', params: { key: 'zoneId', value: 'r1' } }),
    ).toEqual({
      type: 'payload-equals',
      params: { key: 'zoneId', value: 'r1' },
    });
    expect(
      normalizeQuestConditionForEngine({ type: 'payload-entity-has-tag', params: { tag: 'hostile' } }),
    ).toEqual({
      type: 'payload-entity-has-tag',
      params: { key: 'entityId', tag: 'hostile' },
    });
    expect(normalizeQuestConditionForEngine({ type: 'bogus-cond', params: {} })).toEqual({
      type: 'global-equals',
      params: { key: '__unsupported_cond:bogus-cond', value: true },
    });

    // Prop-state-changed quest trigger + fail-stage branch + single locked transition + session edge guards
    const project = buildPhase11AdventureProject();
    const r0 = project.rooms[0]!;
    r0.interactables.push({
      id: 'locked-shrine',
      name: 'Locked Shrine',
      visualPrompt: 'sealed stone shrine',
      distanceHint: 'midground',
      requiresFlag: 'never_set_flag',
    });
    r0.interactables.push({
      id: 'one-locked-prop',
      name: 'Warded Latch',
      visualPrompt: 'iron latch',
      distanceHint: 'midground',
      inspectText: 'A stubborn iron latch.',
    });
    r0.neural.bakedSplat!.hotspotAnchors!['one-locked-prop'] = {
      position: [1, 0, -1],
      propMachine: {
        initialState: 'closed',
        states: [
          { id: 'closed', inspectText: 'A stubborn iron latch.', visible: true },
          { id: 'open', inspectText: 'Unlatched.', visible: true },
        ],
        transitions: [
          {
            id: 'unlatch',
            fromState: 'closed',
            toState: 'open',
            actionLabel: 'Unlatch',
            requiresFlags: ['latch_sigil'],
            requiresItems: ['master-key'],
          },
        ],
      },
    };
    project.rpg!.quests.push({
      id: 'q-prop-branch',
      name: 'Portcullis Test',
      activeFromStart: true,
      stages: [
        {
          id: 'drop',
          name: 'Drop Gate',
          triggers: [
            {
              event: 'prop-state-changed',
              params: { roomId: r0.id, hotspotId: 'iron-portcullis', stateId: 'lowered' },
              effect: { type: 'advance', params: {} },
            },
            {
              event: 'flag-set',
              params: { flag: 'fail_gate' },
              effect: { type: 'fail', params: {} },
            },
          ],
          failStage: 'failed-gate',
        },
        { id: 'failed-gate', name: 'Gate Jammed' },
      ],
    });

    const s = CharterRpgSession.create(project)!;
    // Lowering portcullis completes `prop-state-changed` quest via charter.prop.changed!
    const gateIa = r0.interactables[2]!;
    expect(s.executeHotspotTransition(r0.id, gateIa, 'drop-gate').blocked).toBe(false);
    expect(s.getQuestJournalView().find((q) => q.questId === 'q-prop-branch')?.status).toBe('completed');

    // Single locked transition surfaces disabled `"Requires: ..."` on both view & inspectHotspot
    const oneLockedIa = r0.interactables.find((i) => i.id === 'one-locked-prop')!;
    const lockedView = s.getHotspotActionView(r0.id, oneLockedIa);
    expect(lockedView.requiresChoiceModal).toBe(true);
    expect(lockedView.transitions[0]!.available).toBe(false);
    expect(lockedView.transitions[0]!.lockedReason).toContain('Requires:');
    const lockedInspect = s.inspectHotspot(r0.id, oneLockedIa);
    expect(lockedInspect.lockedTransitionReason).toContain('Requires:');
    expect(s.executeHotspotTransition(r0.id, oneLockedIa, 'unlatch').blocked).toBe(true);
    expect(s.executeHotspotTransition(r0.id, oneLockedIa, 'unknown-tr').blocked).toBe(true);

    // Flag-gated & non-propMachine executeHotspotTransition guards
    const flagGatedIa = r0.interactables.find((i) => i.id === 'locked-shrine')!;
    expect(s.executeHotspotTransition(r0.id, flagGatedIa, 'any').blocked).toBe(true);
    expect(s.getHotspotActionView(r0.id, flagGatedIa).transitions).toEqual([]);

    // Item use & give error guards
    expect(s.useInventoryItem('missing-item').ok).toBe(false);
    expect(s.giveItemToOccupant('', '').ok).toBe(false);
    expect(s.giveItemToOccupant('broker', 'missing-item').ok).toBe(false);
    expect(s.getInventoryView().some((i) => i.id === 'prayer-salve' && i.usable?.canUseHere === false)).toBe(true);

    // Unique item barter guard: if player already carries unique `master-key`, buying another rejects atomically
    s.grantItem('silver-coin');
    s.grantItem('master-key');
    s.startDialogueForOccupant('broker');
    const dupUnique = s.chooseDialogueOption('buy-master-key');
    expect(dupUnique.rejectedReason).toContain('already carry unique');
    s.closeDialogue();

    // Snapshot meta.gameId tamper guard + legacy v0.10.0 bare worldId upgrade path
    const snap = s.exportSnapshot({ position: [0, 1.65, 0], yawDeg: 0, pitchDeg: 0 });
    const tampered = JSON.parse(snap.json) as {
      engineState: { world: { state: { meta: { gameId: string } } } };
    };
    tampered.engineState.world.state.meta.gameId = 'foreign-pack:deadbeef';
    expect(() => s.importSnapshotJson(JSON.stringify(tampered))).toThrow();

    // Legacy v0.10.0 save with bare worldId in meta.gameId upgrades cleanly to deterministic gameId
    const legacyRaw = JSON.parse(snap.json) as {
      worldId: string;
      contentPackHash: string;
      roomId: string;
      pose: { position: [number, number, number]; yawDeg: number; pitchDeg: number };
      engineState: { world: { state: { meta: { gameId: string } } } };
    };
    legacyRaw.engineState.world.state.meta.gameId = s.compiled.worldId;
    const { serializeRpgSnapshot } = await import('../src/shared/snapshot-codec.js');
    const legacySnap = serializeRpgSnapshot({
      worldId: legacyRaw.worldId,
      contentPackHash: legacyRaw.contentPackHash,
      roomId: legacyRaw.roomId,
      pose: legacyRaw.pose,
      engineState: legacyRaw.engineState,
    });
    const sLegacy = CharterRpgSession.create(project)!;
    sLegacy.importSnapshotJson(legacySnap.json);
    expect(sLegacy.getEngine().store.state.meta.gameId).toBe(s.compiled.gameId);
    sLegacy.dispose();

    s.dispose();
  });

  it('catches remaining QUEST_INVALID_REF & PROP_INVALID_REF structural errors in town-audit.ts', () => {
    const r0: RoomNode = {
      id: 'r0',
      name: 'Hall',
      scaleKind: 'interior-room',
      graphRect: { gridX: 0, gridY: 0, gridWidth: 10, gridHeight: 10 },
      povOpeningClause: 'First-person POV inside Hall',
      architectureAndMaterials: 'Stone.',
      ambient: { timeOfDay: 'dusk', lightingPrompt: 'dim', foleyAudioCues: ['footsteps'] },
      landmarks: [],
      occupants: [],
      interactables: [{ id: 'p1', name: 'P1', visualPrompt: 'p1', distanceHint: 'midground' }],
      neural: {
        causalRules: [],
        bakedSplat: makeDummySplat({
          hotspotAnchors: {
            p1: {
              position: [0, 0, -1],
              propMachine: {
                initialState: 'missing_init',
                states: [{ id: 'a', visible: true, spriteLayerIndex: 0 }],
                transitions: [
                  { id: 't1', fromState: 'missing_from', toState: 'missing_to', toStateOnFail: 'missing_fail' },
                ],
              },
            },
          },
        }),
      },
    };
    const audit = auditTownReachability({
      startingRoomId: 'r0',
      rooms: [r0],
      exits: [],
      rpg: {
        enabled: true,
        seed: 1,
        rulesetId: 'standard-v1',
        playerName: 'P',
        savePersistence: 'opt-in-browser',
        dialogues: [],
        items: [],
        quests: [
          {
            id: 'q-bad',
            name: 'Bad Quest',
            activeFromStart: true,
            stages: [
              {
                id: 'dup',
                name: 'S1',
                failStage: 'missing_fail_stage',
                triggers: [
                  {
                    event: 'prop-state-changed',
                    params: { roomId: 'r0', hotspotId: 'p1', stateId: 'no_such_state' },
                    condition: { type: 'unknown-cond', params: {} },
                    effect: { type: 'fail', params: {} },
                  },
                  {
                    event: 'item-acquired',
                    params: { itemId: 'ghost-item' },
                    effect: { type: 'progress', params: { count: 0 } },
                  },
                ],
              },
              { id: 'dup', name: 'Duplicate' },
            ],
          },
        ],
      },
    });
    expect(audit.findings.filter((f) => f.code === 'PROP_INVALID_REF').length).toBeGreaterThanOrEqual(4);
    expect(audit.findings.filter((f) => f.code === 'QUEST_INVALID_REF').length).toBeGreaterThanOrEqual(4);
    expect(audit.findings.some((f) => f.code === 'MISSING_ITEM_PRODUCER' && f.itemId === 'ghost-item')).toBe(true);
  });
});

describe('PR 11A quest-core, inventory-core, Atomic Barter & Deterministic StateHash Parity', () => {
  it('compiles strict quest-core vocabulary passing validateQuestRuntimeContent + validateGameContent and isolates gameId across edits', () => {
    const project = buildPhase11AdventureProject();
    const compiled = compileContentPack(project)!;
    expect(compiled.gameId).toBe(`${project.id}:${compiled.contentPackHash.slice(0, 12)}`);

    const contentValidation = validateGameContent(compiled.contentPack);
    expect(contentValidation.errors).toEqual([]);
    expect(contentValidation.ok).toBe(true);
    expect(
      validateQuestRuntimeContent(
        compiled.contentPack.quests as Parameters<typeof validateQuestRuntimeContent>[0],
      ),
    ).toEqual([]);

    // Never leaks `has-flag` (`params.id`) into quest-core conditions
    expect(normalizeQuestConditionForEngine({ type: 'has-flag', params: { flag: 'altar_lit' } })).toEqual({
      type: 'global-equals',
      params: { key: 'altar_lit', value: true },
    });

    // Editing a quest produces a brand-new contentPackHash & gameId; ref-counted dispose preserves sibling sessions
    const s1 = CharterRpgSession.create(project)!;
    const s2 = CharterRpgSession.create(project)!;
    expect(s1.getEngine().store.state.meta.gameId).toBe(compiled.gameId);

    const edited = structuredClone(project);
    edited.rpg!.quests[0]!.name = 'Gather Four Candles';
    const sEdited = CharterRpgSession.create(edited)!;
    expect(sEdited.compiled.gameId).not.toBe(compiled.gameId);

    s1.dispose();
    // Sibling s2 still sees its registered quest definitions while alive
    expect(getQuestDefinitions(s2.getEngine().store.state).length).toBe(2);
    s2.dispose();
    // Once all refs for that gameId dispose, registry entry is cleanly removed
    expect(getQuestDefinitions(s2.getEngine().store.state)).toEqual([]);
    sEdited.dispose();
  });

  it('reconciles out-of-order item->quest pickup without double-counting progress and keeps byte-exact stateHash across replay + snapshot', () => {
    const project = buildPhase11AdventureProject();
    const runSequence = (session: CharterRpgSession) => {
      // 1. activeFromStart quest `q-votive` booted automatically on fresh session
      const initialQuests = session.getQuestJournalView();
      expect(initialQuests.map((q) => q.questId)).toEqual(['q-votive']);
      expect(initialQuests[0]!.stages[0]!.progressCount).toBe(0);
      expect(initialQuests[0]!.stages[0]!.progressRequired).toBe(3);

      // 2. Counted progress quest increments strictly once per item.acquired (no double-increment!)
      session.grantItem('votive-candle');
      expect(session.getQuestJournalView()[0]!.stages[0]!.progressCount).toBe(1);
      session.grantItem('votive-candle');
      expect(session.getQuestJournalView()[0]!.stages[0]!.progressCount).toBe(2);
      session.grantItem('votive-candle');
      expect(session.getQuestJournalView()[0]!.status).toBe('completed');

      // 3. Pick up 3rd coin BEFORE talking to broker, ring reusable Brass Bell BEFORE accepting q-crypt!
      const coinIa = project.rooms[0]!.interactables[1]!;
      const coinView = session.getHotspotActionView(project.rooms[0]!.id, coinIa);
      expect(coinView.autoTransitionId).toBe('pickup-coin');
      expect(coinView.requiresChoiceModal).toBe(false);
      const coinRes = session.executeHotspotTransition(project.rooms[0]!.id, coinIa, 'pickup-coin');
      expect(coinRes.blocked).toBe(false);
      expect(session.getItemCount('silver-coin')).toBe(3);
      // Terminal hidden prop suppresses ghost pin!
      expect(session.getHotspotActionView(project.rooms[0]!.id, coinIa).suppressPin).toBe(true);

      // Ring reusable Brass Bell (`consumeOnUse: false`) -> item stays in inventory!
      const bellUse = session.useInventoryItem('brass-bell');
      expect(bellUse.ok).toBe(true);
      expect(bellUse.consumed).toBe(false);
      expect(session.hasItem('brass-bell')).toBe(true);
      expect(session.hasFlag('bell_rung')).toBe(true);

      // Non-usable item (`iron-badge`) rejected honestly without consuming it!
      const badgeUse = session.useInventoryItem('iron-badge');
      expect(badgeUse.ok).toBe(false);
      expect(session.hasItem('iron-badge')).toBe(true);

      // Room-restricted consumable (`prayer-salve`) rejected in courtyard with zero consumption!
      const wrongRoomUse = session.useInventoryItem('prayer-salve');
      expect(wrongRoomUse.ok).toBe(false);
      expect(session.hasItem('prayer-salve')).toBe(true);

      // 4. Atomic barter-swap for unique Master Key (3 coins -> 1 master-key; maxPurchases auto-capped at 1)
      session.startDialogueForOccupant('broker');
      const buyKey = session.chooseDialogueOption('buy-master-key');
      expect(buyKey.rejectedReason).toBeUndefined();
      expect(session.getItemCount('silver-coin')).toBe(0);
      expect(session.hasItem('master-key')).toBe(true);

      // Return to menu & verify buy-master-key is now sold out!
      const backMenu = session.continueDialogue();
      const keyChoice = backMenu.dialogue!.choices.find((c) => c.id === 'buy-master-key')!;
      expect(keyChoice.soldOut).toBe(true);
      expect(keyChoice.remainingStock).toBe(0);
      const hashBeforeSoldOut = session.getStateHash();
      const soldOutRetry = session.chooseDialogueOption('buy-master-key');
      expect(soldOutRetry.rejectedReason).toContain('Out of stock');
      expect(session.getStateHash()).toBe(hashBeforeSoldOut);
      session.closeDialogue();

      // 5. Unlock chest with Master Key BEFORE accepting `q-crypt` -> obtains `crypt-key` out of order!
      const chestIa = project.rooms[0]!.interactables[0]!;
      const chestView = session.getHotspotActionView(project.rooms[0]!.id, chestIa);
      expect(chestView.requiresChoiceModal).toBe(true);
      const unlockRes = session.executeHotspotTransition(project.rooms[0]!.id, chestIa, 'use-master-key');
      expect(unlockRes.blocked).toBe(false);
      expect(unlockRes.itemsConsumed).toEqual(['master-key']);
      expect(unlockRes.itemsGranted).toEqual(['crypt-key']);
      expect(session.hasItem('crypt-key')).toBe(true);
      expect(session.getGlobals()['has_item:crypt-key']).toBe(true);

      // 6. NOW talk to broker and accept `q-crypt` -> bounded `charter.quest.reconcile` skips Stage 1 (crypt-key)
      //    AND Stage 2 (bell_rung) straight into Stage 3 (`enter-inner`)!
      session.startDialogueForOccupant('broker');
      session.chooseDialogueOption('accept-crypt-quest');
      session.closeDialogue();

      const qCryptMid = session.getQuestJournalView().find((q) => q.questId === 'q-crypt')!;
      expect(qCryptMid.status).toBe('active');
      expect(qCryptMid.currentStageId).toBe('enter-inner');
      expect(qCryptMid.stages[0]!.status).toBe('completed');
      expect(qCryptMid.stages[1]!.status).toBe('completed');
      expect(qCryptMid.stages[2]!.status).toBe('active');

      // 7. Move to inner room -> completes `q-crypt`, grants `abbey-relic` + `relic_recovered` flag!
      const targetRoomId = project.rooms[1]!.id;
      expect(session.moveToRoom(targetRoomId).allowed).toBe(true);
      const qCryptDone = session.getQuestJournalView().find((q) => q.questId === 'q-crypt')!;
      expect(qCryptDone.status).toBe('completed');
      expect(session.hasItem('abbey-relic')).toBe(true);
      expect(session.hasFlag('relic_recovered')).toBe(true);

      // 8. Prayer Salve now succeeds inside inner room (`consumeOnUse: true`, `addGlobal` capped, `setsFlag`)
      const salveUse = session.useInventoryItem('prayer-salve');
      expect(salveUse.ok).toBe(true);
      expect(salveUse.consumed).toBe(true);
      expect(session.hasItem('prayer-salve')).toBe(false);
      expect(session.hasFlag('anointed')).toBe(true);
      expect(session.getGlobals().devotion).toBe(2);
    };

    const s1 = CharterRpgSession.create(project)!;
    const s2 = CharterRpgSession.create(project)!;
    runSequence(s1);
    runSequence(s2);
    expect(s1.getStateHash()).toBe(s2.getStateHash());

    // Snapshot round-trip preserves exact stateHash, meta.gameId, quests, inventory & barterPurchases
    const snap = s1.exportSnapshot(
      { position: [0, 1.65, 0], yawDeg: 0, pitchDeg: 0 },
      [],
      '2026-12-13T00:00:00.000Z',
    );
    const s3 = CharterRpgSession.create(project)!;
    s3.importSnapshotJson(snap.json);
    expect(s3.getStateHash()).toBe(s1.getStateHash());
    expect(s3.getEngine().store.state.meta.gameId).toBe(s1.compiled.gameId);
    expect(s3.getQuestJournalView()).toEqual(s1.getQuestJournalView());
    expect(s3.getInventoryView()).toEqual(s1.getInventoryView());

    s1.dispose();
    s2.dispose();
    s3.dispose();
  });

  it('enforces atomic barter rollback on insufficient coins, maxPurchases cap, atomic give, and non-retryable prop check persistence', () => {
    const project = buildPhase11AdventureProject();
    const s = CharterRpgSession.create(project)!;

    // Only 2 coins at start: attempting 3-coin barter-swap rejects atomically with zero mutation!
    s.startDialogueForOccupant('broker');
    const hashBefore = s.getStateHash();
    const failBarter = s.chooseDialogueOption('buy-master-key');
    expect(failBarter.rejectedReason).toContain('Requires 3x Silver Coin');
    expect(s.getItemCount('silver-coin')).toBe(2);
    expect(s.hasItem('master-key')).toBe(false);
    expect(s.getStateHash()).toBe(hashBefore);

    // Buy 2 healing tonics (hits maxPurchases: 2 stock cap cleanly)
    expect(s.chooseDialogueOption('buy-tonic').rejectedReason).toBeUndefined();
    expect(s.chooseDialogueOption('buy-tonic').rejectedReason).toBeUndefined();
    expect(s.getItemCount('healing-tonic')).toBe(2);
    expect(s.getItemCount('silver-coin')).toBe(0);
    // Grant another coin -> still blocked by maxPurchases: 2!
    s.grantItem('silver-coin');
    const capHit = s.chooseDialogueOption('buy-tonic');
    expect(capHit.rejectedReason).toContain('Out of stock');
    expect(s.getItemCount('silver-coin')).toBe(1);
    s.closeDialogue();

    // Atomic `inventory-core` `give` transfers item to co-located broker
    const giveRes = s.giveItemToOccupant('broker', 'silver-coin');
    expect(giveRes.ok).toBe(true);
    expect(s.getItemCount('silver-coin')).toBe(0);

    // Chest view without master-key surfaces locked transition with `"Requires: Master Key"` (never silent no-op!)
    const chestIa = project.rooms[0]!.interactables[0]!;
    const chestView = s.getHotspotActionView(project.rooms[0]!.id, chestIa);
    const keyOpt = chestView.transitions.find((t) => t.id === 'use-master-key')!;
    expect(keyOpt.available).toBe(false);
    expect(keyOpt.lockedReason).toBe('Requires: Master Key');

    // Failing non-retryable prop check persists in spentChecks & transitions to `toStateOnFail: 'jammed'`
    const pickRes = s.executeHotspotTransition(project.rooms[0]!.id, chestIa, 'pick-lock');
    expect(pickRes.blocked).toBe(false);
    expect(pickRes.checkOutcome?.passed).toBe(false);
    expect(pickRes.propStateChanged).toEqual({ from: 'locked', to: 'jammed' });
    expect(s.hasFlag('pick_snapped')).toBe(true);
    const modState = s.getEngine().store.state.modules['charter-runtime'] as {
      spentChecks: string[];
    };
    expect(modState.spentChecks).toContain(`prop:${project.rooms[0]!.id}:crypt-chest:pick-lock`);

    s.dispose();
  });
});

describe('PR 11A Standee Prop Visual Swaps, Radial Push-Out & Ghost-Chip Suppression', () => {
  it('resolves prop fixedLayerIndex, visibility, preload URLs, and smoothly pushes camera out of a closing gate clamped to WalkGrid', () => {
    const project = buildPhase11AdventureProject();
    const room = project.rooms[0]!;
    const grid = makeBorderedWalkGrid(30, 30, 0.1);

    // 1. Locked state -> layer 0; open state -> layer 1; coin taken -> visible: false & terminal hidden
    const entriesInitial = buildRoomStandeeEntries(room, (p) => `./${p}`);
    const chest0 = entriesInitial.find((e) => e.id === 'prop:crypt-chest')!;
    expect(chest0.fixedLayerIndex).toBe(0);
    expect(chest0.frameCount).toBe(3);
    expect(chest0.visible).toBe(true);

    const entriesChanged = buildRoomStandeeEntries(room, (p) => `./${p}`, {
      [`${room.id}:crypt-chest`]: 'open',
      [`${room.id}:loose-coin`]: 'taken',
      [`${room.id}:iron-portcullis`]: 'lowered',
    });
    const chest1 = entriesChanged.find((e) => e.id === 'prop:crypt-chest')!;
    expect(chest1.fixedLayerIndex).toBe(1);
    const coinTaken = entriesChanged.find((e) => e.id === 'prop:loose-coin')!;
    expect(coinTaken.visible).toBe(false);
    const gateClosed = entriesChanged.find((e) => e.id === 'prop:iron-portcullis')!;
    expect(gateClosed.solid).toBe(true);
    expect(gateClosed.collisionRadiusMeters).toBe(0.45);
    expect(gateClosed.colliderOnly).toBe(true);

    expect(
      isTerminalHiddenProp(room.neural.bakedSplat!.hotspotAnchors!['loose-coin'], 'taken'),
    ).toBe(true);
    expect(
      isTerminalHiddenProp(room.neural.bakedSplat!.hotspotAnchors!['loose-coin'], 'present'),
    ).toBe(false);

    // 2. Direct radial push-out test: player standing at (0.05, 0) inside 0.45 m gate pushes >= 0.69 m onto walkable floor
    const push = resolveObstaclePushOut(
      0.05,
      0,
      [{ x: 0, z: 0, radiusMeters: 0.45 }],
      grid,
      0.22,
      0.02,
    );
    expect(push.pushed).toBe(true);
    expect(Math.hypot(push.x, push.z)).toBeGreaterThanOrEqual(0.45 + 0.22 + 0.02 - 1e-4);
    expect(sampleWalkGridFloorY(grid, push.x, push.z)).not.toBeNull();

    // 3. BakedSplatRenderer.setStandees() automatically pushes live camera out when portcullis lowers!
    const fakeCanvas = {
      width: 640,
      height: 360,
      getContext: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as HTMLCanvasElement;
    const renderer = new BakedSplatRenderer(fakeCanvas);
    renderer.setWalkGrid(grid);
    renderer.updateSpawnPose({ position: [0.05, 1.65, 0], yawDeg: 0, moveRadiusMeters: 5 });
    renderer.resetCameraToSpawn();
    expect(renderer.getCameraPosition()[0]).toBeCloseTo(0.05, 3);
    renderer.setStandees(entriesChanged);
    const afterPos = renderer.getCameraPosition();
    expect(Math.hypot(afterPos[0], afterPos[2])).toBeGreaterThanOrEqual(0.68);
    expect(sampleWalkGridFloorY(grid, afterPos[0], afterPos[2])).not.toBeNull();
    renderer.dispose();
  });
});

describe('PR 11A Sound town-audit.ts Quest, Prop & WalkGrid Rules', () => {
  it('flags QUEST_INVALID_REF, PROP_INVALID_REF, QUEST_UNOFFERABLE, QUEST_UNCOMPLETABLE, PROP_STATE_UNREACHABLE, PROP_IRREVERSIBLE_CRITICAL_SINK, and barter supply', () => {
    const makeRoom = (id: string, name: string, extra: Partial<RoomNode> = {}): RoomNode => ({
      id,
      name,
      scaleKind: 'interior-room',
      graphRect: { gridX: 0, gridY: 0, gridWidth: 10, gridHeight: 10 },
      povOpeningClause: `First-person POV inside ${name}`,
      architectureAndMaterials: 'Carved stone.',
      ambient: { timeOfDay: 'dusk', lightingPrompt: 'candlelight', foleyAudioCues: ['footsteps'] },
      landmarks: [],
      occupants: [],
      interactables: [],
      neural: { causalRules: [] },
      ...extra,
    });

    const r0 = makeRoom('r0', 'Entry', {
      occupants: [
        { id: 'merch', name: 'Merchant', role: 'merchant', appearancePrompt: 'merchant', waitForTrigger: true, dialogueId: 'd-barter' },
      ],
      interactables: [
        { id: 'bad-prop', name: 'Bad Prop', visualPrompt: 'broken strip', distanceHint: 'midground' },
        { id: 'crit-lever', name: 'Gate Lever', visualPrompt: 'lever', distanceHint: 'midground' },
      ],
      neural: {
        causalRules: [],
        bakedSplat: makeDummySplat({
          hotspotAnchors: {
            'bad-prop': {
              position: [0, 0, -2],
              standeeVisual: {
                kind: 'prop-strip',
                relativePath: 'sprites/bad.webp',
                widthPx: 100, // not divisible by 3!
                heightPx: 64,
                byteLength: 2048,
                sha256: 'e'.repeat(64),
                frameCount: 3,
                worldHeightMeters: 1,
                worldWidthMeters: 0.7,
                premultipliedAlpha: false,
              },
              propMachine: {
                initialState: 's0',
                states: [
                  { id: 's0', visible: true, spriteLayerIndex: 5 }, // >= frameCount 3!
                  { id: 'orphan_state', visible: true }, // unreachable!
                ],
                transitions: [],
              },
            },
            'crit-lever': {
              position: [1, 0, -2],
              propMachine: {
                initialState: 'idle',
                states: [
                  { id: 'idle', visible: true },
                  { id: 'pulled', visible: true },
                  { id: 'snapped', visible: true },
                ],
                transitions: [
                  { id: 'pull', fromState: 'idle', toState: 'pulled', setsFlags: ['exit_key'] },
                  { id: 'snap', fromState: 'idle', toState: 'snapped' }, // critical sink forfeiting exit_key!
                ],
              },
            },
          },
        }),
      },
    });
    const r1 = makeRoom('r1', 'Vault');

    const rpg: ProjectRpgConfig = {
      enabled: true,
      seed: 1,
      rulesetId: 'standard-v1',
      playerName: 'Hero',
      savePersistence: 'opt-in-browser',
      startingInventory: ['coin'],
      items: [{ id: 'coin', name: 'Coin' }, { id: 'gem', name: 'Gem' }],
      dialogues: [
        {
          id: 'd-barter',
          speakers: ['merch'],
          entryNodeId: 'n0',
          nodes: {
            n0: {
              id: 'n0',
              text: 'Three coins for a gem.',
              choices: [
                {
                  id: 'buy-gem',
                  text: 'Buy Gem',
                  nextNodeId: 'n0',
                  effects: [
                    { type: 'barter-swap', params: { takeItemId: 'coin', takeCount: 3, giveItemId: 'gem', giveCount: 1 } },
                  ],
                },
              ],
            },
          },
        },
      ],
      quests: [
        {
          id: 'q-unofferable',
          name: 'Dormant Quest',
          stages: [{ id: 's1', name: 'Wait' }],
        },
        {
          id: 'q-broken-refs',
          name: 'Broken Refs',
          activeFromStart: true,
          stages: [
            {
              id: 'st1',
              name: 'Bad Room',
              triggers: [
                { event: 'zone-entered', params: { roomId: 'ghost-room' }, effect: { type: 'advance', params: {} } },
              ],
              nextStage: 'nonexistent-stage',
            },
          ],
        },
        {
          id: 'q-with-fail-branch',
          name: 'Optional Fail Branch',
          activeFromStart: true,
          stages: [
            {
              id: 'go',
              name: 'Enter Entry',
              triggers: [
                { event: 'zone-entered', params: { roomId: 'r0' }, effect: { type: 'advance', params: {} } },
                { event: 'flag-set', params: { flag: 'never_failed' }, effect: { type: 'fail', params: {} } },
              ],
              failStage: 'failed-end',
            },
            { id: 'failed-end', name: 'Failed Branch' },
          ],
        },
      ],
    };

    const audit = auditTownReachability({
      startingRoomId: 'r0',
      rooms: [r0, r1],
      exits: [
        {
          id: 'e1',
          fromRoomId: 'r0',
          toRoomId: 'r1',
          kind: 'door',
          bidirectional: true,
          visualPortalPrompt: 'vault door',
          transitionLabel: 'Vault',
          requiresFlag: 'exit_key',
        },
      ],
      rpg,
    });

    const codes = new Set(audit.findings.map((f) => f.code));
    expect(codes.has('PROP_INVALID_REF')).toBe(true);
    expect(codes.has('PROP_STATE_UNREACHABLE')).toBe(true);
    expect(codes.has('PROP_IRREVERSIBLE_CRITICAL_SINK')).toBe(true);
    expect(codes.has('QUEST_UNOFFERABLE')).toBe(true);
    expect(codes.has('QUEST_INVALID_REF')).toBe(true);
    expect(codes.has('QUEST_UNCOMPLETABLE')).toBe(true);
    expect(codes.has('INSUFFICIENT_ITEM_SUPPLY')).toBe(true);
    // Pure failStage branch (`failed-end`) MUST NOT emit UNREACHABLE_QUEST_STAGE!
    expect(
      audit.findings.some(
        (f) => f.code === 'UNREACHABLE_QUEST_STAGE' && f.questId === 'q-with-fail-branch' && f.stageId === 'failed-end',
      ),
    ).toBe(false);
    expect(audit.completableQuests).toContain('q-with-fail-branch');
  });

  it('stamps dynamic prop obstacles in WalkGrid BFS ONLY when every reachable state blocks', () => {
    const widthCells = 10;
    const heightCells = 40;
    const cells = new Uint16Array(widthCells * heightCells);
    cells.fill(0);
    const walkGrid = {
      version: 1 as const,
      cellSizeMeters: 0.1,
      width: widthCells,
      height: heightCells,
      originX: 0,
      originY: 0,
      originZ: 0,
      heightStepMeters: 0.002,
      rleBase64: encodeWalkGridRle(cells),
      sourceTransformHash: '0'.repeat(16),
      reachableCellCount: widthCells * heightCells,
    };
    expect(decodeWalkGrid(walkGrid).width).toBe(10);

    const makeGateRoom = (canOpen: boolean): RoomNode => ({
      id: 'corridor',
      name: 'Narrow Corridor',
      scaleKind: 'corridor',
      graphRect: { gridX: 0, gridY: 0, gridWidth: 10, gridHeight: 10 },
      povOpeningClause: 'First-person POV in a narrow stone corridor',
      architectureAndMaterials: 'Stone walls.',
      ambient: { timeOfDay: 'dusk', lightingPrompt: 'dim torch', foleyAudioCues: ['footsteps'] },
      landmarks: [],
      occupants: [],
      interactables: [{ id: 'gate', name: 'Iron Gate', visualPrompt: 'iron gate', distanceHint: 'midground' }],
      neural: {
        causalRules: [],
        bakedSplat: makeDummySplat({
          spawnPose: { position: [0.5, 1.65, 0.5], yawDeg: 0, moveRadiusMeters: 6 },
          portalAnchors: {
            'corridor--next': { position: [0.5, 1.4, 3.5], triggerRadiusMeters: 0.6, walkThroughEnabled: true },
          },
          hotspotAnchors: {
            gate: {
              position: [0.5, 0, 2.0],
              propMachine: {
                initialState: 'closed',
                states: canOpen
                  ? [
                      { id: 'closed', visible: true, collisionRadiusMeters: 0.4 },
                      { id: 'open', visible: true, collisionRadiusMeters: 0 },
                    ]
                  : [{ id: 'closed', visible: true, collisionRadiusMeters: 0.4 }],
                transitions: canOpen ? [{ id: 'open-gate', fromState: 'closed', toState: 'open' }] : [],
              },
            },
          },
          walkGrid,
        }),
      },
    });

    // Openable gate (can reach collisionRadiusMeters: 0) -> NOT flagged as permanent WalkGrid block!
    const openableAudit = auditTownReachability({
      startingRoomId: 'corridor',
      rooms: [makeGateRoom(true)],
      exits: [],
    });
    expect(openableAudit.findings.some((f) => f.code === 'OCCUPANT_BLOCKS_WALKGRID_PATH')).toBe(false);

    // Permanently solid prop blocking the entire 1.0 m corridor -> flagged!
    const permBlockedAudit = auditTownReachability({
      startingRoomId: 'corridor',
      rooms: [makeGateRoom(false)],
      exits: [],
    });
    expect(permBlockedAudit.findings.some((f) => f.code === 'OCCUPANT_BLOCKS_WALKGRID_PATH')).toBe(true);
  });
});
