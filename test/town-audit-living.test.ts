// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/town-audit-living.test.ts
// Comprehensive unit verification for all 5 polynomial passes of PR 10A `auditTownReachability`:
// Pass 1 (Item supply & contention, dialogues, quests, orphan/missing refs),
// Pass 2 (Murphy's Law pessimistic skill-check pass),
// Pass 3 (Per-choice XOR ablation for conjunctive mutex soft-locks & dead-end choice branches),
// Pass 4 (Tarjan SCC prop state machine sink detection),
// Pass 5 (Scratch 10 cm WalkGrid flood-fill with 0.30 m solid occupant discs).

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProjectRpgConfig } from '../src/shared/living-schema.js';
import {
  WalkWorldProjectSchema,
  type RoomNode,
  type WalkWorldProject,
} from '../src/shared/schema.js';
import { auditTownReachability } from '../src/shared/town-audit.js';
import { encodeWalkGridRle } from '../src/shared/walk-grid.js';
import { WALK_CELL_BLOCKED } from '../src/shared/walk-grid-runtime.js';
import { importFromWorldForge } from '../src/shared/wf-importer.js';

const CHAPEL_FIXTURE = JSON.parse(
  readFileSync(resolve(process.cwd(), 'fixtures/chapel-threshold.json'), 'utf8'),
);

function makeRoom(
  id: string,
  name: string,
  opts: Partial<Pick<RoomNode, 'interactables' | 'occupants' | 'neural'>> = {},
): RoomNode {
  return {
    id,
    name,
    scaleKind: 'interior-room',
    graphRect: { gridX: 0, gridY: 0, gridWidth: 10, gridHeight: 10 },
    povOpeningClause: `First-person POV inside ${name}`,
    architectureAndMaterials: 'Stone walls and floor.',
    ambient: { timeOfDay: 'dusk', lightingPrompt: 'soft warm light', foleyAudioCues: ['footsteps'] },
    landmarks: [],
    occupants: opts.occupants ?? [],
    interactables: opts.interactables ?? [],
    neural: opts.neural ?? { causalRules: [] },
  };
}

function makeLivingProject(
  rooms: RoomNode[],
  exits: WalkWorldProject['exits'],
  rpg?: Partial<ProjectRpgConfig>,
): WalkWorldProject {
  return WalkWorldProjectSchema.parse({
    schemaVersion: '1.0.0',
    id: 'living-audit-test',
    name: 'Living Audit Test',
    genre: 'dark gothic',
    tones: ['solemn'],
    artDirectionPrompt: 'painterly oil gouache, architectural silhouette',
    startingRoomId: rooms[0]!.id,
    districts: [],
    rooms,
    exits,
    buildings: [],
    hubs: [],
    ...(rpg
      ? {
          rpg: {
            enabled: true,
            seed: 1,
            rulesetId: 'standard-v1',
            playerName: 'Traveler',
            savePersistence: 'opt-in-browser',
            dialogues: [],
            items: [],
            quests: [],
            ...rpg,
          },
        }
      : {}),
  });
}

function makeDummySplat(extra: Partial<NonNullable<RoomNode['neural']['bakedSplat']>>) {
  return {
    relativePath: 'splats/room.ply',
    format: 'ply' as const,
    byteLength: 1024,
    sha256: 'a'.repeat(64),
    provenance: {
      generatorId: 'local-upload',
      bakedAt: '2026-12-12T00:00:00.000Z',
      license: 'CC0-1.0' as const,
      commercialUseAllowed: true,
    },
    ...extra,
  };
}

describe('PR 10A 5-Pass Polynomial Auditor (Living Worlds)', () => {
  it('audits real imported chapel-threshold.json with zero errors and zero false positives', () => {
    const { project } = importFromWorldForge(CHAPEL_FIXTURE);
    const audit = auditTownReachability(project);
    expect(audit.solvable).toBe(true);
    expect(audit.reachableRoomIds).toHaveLength(5);
    expect(audit.reachableDialogueNodes['pilgrim-talk']).toHaveLength(6);
    expect(audit.findings.filter((f) => f.severity === 'error')).toEqual([]);
    expect(audit.findings.some((f) => f.code === 'DEAD_END_CHOICE_BRANCH')).toBe(false);
    expect(audit.findings.some((f) => f.code === 'CONJUNCTIVE_MUTEX_SOFTLOCK')).toBe(false);
  });

  it('Pass 1: detects ORPHAN_OCCUPANT_ANCHOR, MISSING_DIALOGUE_REF, DEAD_DIALOGUE_NODE, and UNREACHABLE_QUEST_STAGE', () => {
    const r0 = makeRoom('r0', 'Entry', {
      occupants: [
        {
          id: 'pilgrim',
          name: 'Pilgrim',
          role: 'npc',
          appearancePrompt: 'robed figure',
          waitForTrigger: true,
          dialogueId: 'missing-dlg',
        },
        {
          id: 'scribe',
          name: 'Scribe',
          role: 'npc',
          appearancePrompt: 'hooded scribe',
          waitForTrigger: true,
          dialogueId: 'scribe-dlg',
        },
      ],
      neural: {
        causalRules: [],
        bakedSplat: makeDummySplat({
          occupantAnchors: {
            'ghost-npc': {
              position: [1, 0, -2],
              facingYawDeg: 0,
              collisionRadiusMeters: 0.3,
              interactRadiusMeters: 1.8,
              solid: true,
            },
          },
        }),
      },
    });
    const project = makeLivingProject([r0], [], {
      dialogues: [
        {
          id: 'scribe-dlg',
          speakers: ['scribe'],
          entryNodeId: 'start',
          nodes: {
            start: { id: 'start', text: 'Greetings.' },
            unreachable_secret: { id: 'unreachable_secret', text: 'Orphaned node.' },
          },
        },
      ],
      quests: [
        {
          id: 'q-bell',
          name: 'Ring the Bell',
          stages: [
            {
              id: 's1',
              name: 'Find Clapper',
              triggers: [
                {
                  event: 'inspect',
                  condition: { type: 'has-flag', params: { flag: 'never_produced' } },
                  effect: { type: 'set-flag', params: { flag: 'stage1_done' } },
                },
              ],
              nextStage: 's2',
            },
            { id: 's2', name: 'Ring Bell' },
          ],
        },
      ],
    });

    const audit = auditTownReachability(project);
    expect(audit.solvable).toBe(false);
    const codes = new Set(audit.findings.map((f) => f.code));
    expect(codes.has('ORPHAN_OCCUPANT_ANCHOR')).toBe(true);
    expect(codes.has('MISSING_DIALOGUE_REF')).toBe(true);
    expect(codes.has('DEAD_DIALOGUE_NODE')).toBe(true);
    expect(codes.has('UNREACHABLE_QUEST_STAGE')).toBe(true);
  });

  it('Pass 1: tracks bounded item supplies — catches MISSING_ITEM_PRODUCER, INSUFFICIENT_ITEM_SUPPLY, and SHARED_CONSUMABLE_CONTENTION (cleared by inf)', () => {
    const r0 = makeRoom('r0', 'Hall', {
      interactables: [
        { id: 'lock-a', name: 'Door A', visualPrompt: 'lock A', distanceHint: 'midground' },
        { id: 'lock-b', name: 'Door B', visualPrompt: 'lock B', distanceHint: 'midground' },
        { id: 'vault', name: 'Vault', visualPrompt: 'vault', distanceHint: 'far' },
        { id: 'ghost-shrine', name: 'Shrine', visualPrompt: 'shrine', distanceHint: 'far' },
      ],
      neural: {
        causalRules: [],
        bakedSplat: makeDummySplat({
          hotspotAnchors: {
            'lock-a': {
              position: [0, 1, -2],
              rpgTrigger: { verb: 'use', consumesItems: ['brass-key'] },
            },
            'lock-b': {
              position: [1, 1, -2],
              rpgTrigger: { verb: 'use', consumesItems: ['brass-key'] },
            },
            vault: {
              position: [2, 1, -2],
              rpgTrigger: { verb: 'use', requiresItems: ['gold-coin', 'gold-coin'] },
            },
            'ghost-shrine': {
              position: [3, 1, -2],
              rpgTrigger: { verb: 'use', requiresItems: ['unobtainable-relic'] },
            },
          },
        }),
      },
    });

    const project = makeLivingProject([r0], [], {
      startingInventory: ['brass-key', 'gold-coin'],
      items: [
        { id: 'brass-key', name: 'Brass Key' },
        { id: 'gold-coin', name: 'Gold Coin' },
      ],
    });
    const audit = auditTownReachability(project);
    const codes = new Set(audit.findings.map((f) => f.code));
    expect(codes.has('MISSING_ITEM_PRODUCER')).toBe(true);
    expect(codes.has('INSUFFICIENT_ITEM_SUPPLY')).toBe(true);
    expect(codes.has('SHARED_CONSUMABLE_CONTENTION')).toBe(true);
    expect(audit.obtainableItems['brass-key']).toBe(1);

    // Making brass-key infinite clears SHARED_CONSUMABLE_CONTENTION
    const infProject = makeLivingProject([r0], [], {
      items: [
        { id: 'brass-key', name: 'Brass Key', initialSupply: 'inf' },
        { id: 'gold-coin', name: 'Gold Coin', initialSupply: 3 },
        { id: 'unobtainable-relic', name: 'Relic', initialSupply: 1 },
      ],
    });
    const infAudit = auditTownReachability(infProject);
    expect(infAudit.solvable).toBe(true);
    expect(infAudit.obtainableItems['brass-key']).toBe('inf');
    expect(infAudit.findings.some((f) => f.code === 'SHARED_CONSUMABLE_CONTENTION')).toBe(false);
  });

  it('Pass 2: catches HARD_RNG_GATED_PROGRESSION on non-retryable skill checks with zero false positives on retryable checks', () => {
    const makeSkillTown = (retryable: boolean) => {
      const r0 = makeRoom('r0', 'Threshold', {
        interactables: [
          { id: 'iron-gate-lock', name: 'Iron Gate Lock', visualPrompt: 'lock', distanceHint: 'midground' },
        ],
        neural: {
          causalRules: [],
          bakedSplat: makeDummySplat({
            hotspotAnchors: {
              'iron-gate-lock': {
                position: [0, 1, -2],
                propMachine: {
                  initialState: 'locked',
                  states: [
                    { id: 'locked', visible: true },
                    { id: 'open', visible: true },
                    { id: 'jammed', visible: true },
                  ],
                  transitions: [
                    {
                      id: 'pick-lock',
                      fromState: 'locked',
                      toState: 'open',
                      setsFlags: ['gate_open'],
                      skillCheck: {
                        expression: '1d20+3',
                        dc: 14,
                        retryable,
                        failState: 'jammed',
                      },
                    },
                  ],
                },
              },
            },
          }),
        },
      });
      const r1 = makeRoom('r1', 'Sanctum');
      return makeLivingProject(
        [r0, r1],
        [
          {
            id: 'r0--r1',
            fromRoomId: 'r0',
            toRoomId: 'r1',
            bidirectional: true,
            kind: 'gate',
            visualPortalPrompt: 'iron gate',
            transitionLabel: 'Enter Sanctum',
            requiresFlag: 'gate_open',
          },
        ],
      );
    };

    const nonRetryableAudit = auditTownReachability(makeSkillTown(false));
    expect(nonRetryableAudit.solvable).toBe(false);
    expect(
      nonRetryableAudit.findings.some(
        (f) => f.code === 'HARD_RNG_GATED_PROGRESSION' && f.roomId === 'r1',
      ),
    ).toBe(true);

    const retryableAudit = auditTownReachability(makeSkillTown(true));
    expect(retryableAudit.solvable).toBe(true);
    expect(retryableAudit.findings.some((f) => f.code === 'HARD_RNG_GATED_PROGRESSION')).toBe(false);
  });

  it('Pass 3: detects CONJUNCTIVE_MUTEX_SOFTLOCK and DEAD_END_CHOICE_BRANCH while allowing looping hub menus', () => {
    // 1. Conjunctive mutex soft-lock: two mutually exclusive choices each grant half of what unlocks rFinal
    const r0Chained = makeRoom('r0', 'Square', {
      occupants: [
        {
          id: 'warden',
          name: 'Warden',
          role: 'npc',
          appearancePrompt: 'armored warden',
          waitForTrigger: true,
          dialogueId: 'warden-fork',
        },
      ],
      interactables: [
        {
          id: 'pedestal-1',
          name: 'Pedestal 1',
          visualPrompt: 'pedestal',
          distanceHint: 'midground',
          requiresFlag: 'left_sigil',
          setsFlag: 'step_1',
        },
      ],
    });
    const rMid = makeRoom('rMid', 'Antechamber', {
      interactables: [
        {
          id: 'pedestal-2',
          name: 'Pedestal 2',
          visualPrompt: 'pedestal',
          distanceHint: 'midground',
          requiresFlag: 'right_sigil',
          setsFlag: 'final_key',
        },
      ],
    });
    const rFinal = makeRoom('rFinal', 'Reliquary');

    const mutexProject = makeLivingProject(
      [r0Chained, rMid, rFinal],
      [
        {
          id: 'r0--rMid',
          fromRoomId: 'r0',
          toRoomId: 'rMid',
          bidirectional: true,
          kind: 'door',
          visualPortalPrompt: 'door',
          transitionLabel: 'Enter Antechamber',
          requiresFlag: 'step_1',
        },
        {
          id: 'rMid--rFinal',
          fromRoomId: 'rMid',
          toRoomId: 'rFinal',
          bidirectional: true,
          kind: 'door',
          visualPortalPrompt: 'vault door',
          transitionLabel: 'Enter Reliquary',
          requiresFlag: 'final_key',
        },
      ],
      {
        dialogues: [
          {
            id: 'warden-fork',
            speakers: ['warden'],
            entryNodeId: 'fork',
            nodes: {
              fork: {
                id: 'fork',
                text: 'Choose only one sigil.',
                choices: [
                  {
                    id: 'take-left',
                    text: 'Take Left Sigil',
                    nextNodeId: 'end-left',
                    effects: [{ type: 'set-flag', params: { flag: 'left_sigil' } }],
                  },
                  {
                    id: 'take-right',
                    text: 'Take Right Sigil',
                    nextNodeId: 'end-right',
                    effects: [{ type: 'set-flag', params: { flag: 'right_sigil' } }],
                  },
                ],
              },
              'end-left': { id: 'end-left', text: 'You took the left sigil.' },
              'end-right': { id: 'end-right', text: 'You took the right sigil.' },
            },
          },
        ],
      },
    );

    const mutexAudit = auditTownReachability(mutexProject);
    expect(mutexAudit.solvable).toBe(false);
    expect(
      mutexAudit.findings.some(
        (f) => f.code === 'CONJUNCTIVE_MUTEX_SOFTLOCK' && f.roomId === 'rFinal',
      ),
    ).toBe(true);
    // Also `take-right` cuts off `rMid` which `take-left` can reach -> DEAD_END_CHOICE_BRANCH
    expect(mutexAudit.findings.some((f) => f.code === 'DEAD_END_CHOICE_BRANCH')).toBe(true);

    // 2. Looping hub dialogue (choices return to `fork`) -> both sigils genuinely obtainable -> ZERO mutex/dead-end!
    const hubProject = structuredClone(mutexProject);
    hubProject.rpg!.dialogues[0]!.nodes['end-left']!.nextNodeId = 'fork';
    hubProject.rpg!.dialogues[0]!.nodes['end-right']!.nextNodeId = 'fork';
    const hubAudit = auditTownReachability(hubProject);
    expect(hubAudit.solvable).toBe(true);
    expect(hubAudit.findings.some((f) => f.code === 'CONJUNCTIVE_MUTEX_SOFTLOCK')).toBe(false);
    expect(hubAudit.findings.some((f) => f.code === 'DEAD_END_CHOICE_BRANCH')).toBe(false);
  });

  it('Pass 4: Tarjan SCC flags IRREVERSIBLE_PROP_SINK_WARNING on jammed dead-end sinks but NOT simple closed->open chests', () => {
    const r0 = makeRoom('r0', 'Boiler Room', {
      interactables: [
        { id: 'lever', name: 'Rusty Lever', visualPrompt: 'iron lever', distanceHint: 'midground' },
        { id: 'chest', name: 'Simple Chest', visualPrompt: 'oak chest', distanceHint: 'midground' },
      ],
      neural: {
        causalRules: [],
        bakedSplat: makeDummySplat({
          hotspotAnchors: {
            lever: {
              position: [0, 1, -2],
              propMachine: {
                initialState: 'neutral',
                states: [
                  { id: 'neutral', visible: true },
                  { id: 'pulled', visible: true },
                  { id: 'jammed', visible: true },
                ],
                transitions: [
                  { id: 'pull', fromState: 'neutral', toState: 'pulled', setsFlags: ['bridge_lowered'] },
                  { id: 'force', fromState: 'neutral', toState: 'jammed' },
                ],
              },
            },
            chest: {
              position: [1, 1, -2],
              propMachine: {
                initialState: 'closed',
                states: [
                  { id: 'closed', visible: true },
                  { id: 'open', visible: true },
                ],
                transitions: [
                  { id: 'open-chest', fromState: 'closed', toState: 'open', grantsItems: ['torch'] },
                ],
              },
            },
          },
        }),
      },
    });

    const audit = auditTownReachability(makeLivingProject([r0], []));
    const sinks = audit.findings.filter((f) => f.code === 'IRREVERSIBLE_PROP_SINK_WARNING');
    expect(sinks).toHaveLength(1);
    expect(sinks[0]!.interactableId).toBe('lever');
    expect(sinks[0]!.stateId).toBe('jammed');
  });

  it('Pass 5: Scratch 10 cm WalkGrid flood-fill catches narrow-hallway NPC blocks and passes wide clear rooms', () => {
    // 1.0 m wide x 4.0 m long narrow hallway (10 x 40 cells at 0.1 m)
    const buildHallway = (widthCells: number, npcX: number) => {
      const heightCells = 40;
      const cells = new Uint16Array(widthCells * heightCells);
      cells.fill(0);
      const rleBase64 = encodeWalkGridRle(cells);
      return makeRoom('hall', 'Narrow Hall', {
        occupants: [
          {
            id: 'guard',
            name: 'Hall Guard',
            role: 'guard',
            appearancePrompt: 'armored guard',
            waitForTrigger: true,
          },
        ],
        neural: {
          causalRules: [],
          bakedSplat: makeDummySplat({
            spawnPose: { position: [0.5, 1.65, 0.5], yawDeg: 0, moveRadiusMeters: 6 },
            portalAnchors: {
              'hall--exit': {
                position: [0.5, 1.4, 3.5],
                triggerRadiusMeters: 0.6,
                walkThroughEnabled: true,
              },
            },
            occupantAnchors: {
              guard: {
                position: [npcX, 0, 2.0],
                facingYawDeg: 180,
                collisionRadiusMeters: 0.3,
                interactRadiusMeters: 1.8,
                solid: true,
              },
            },
            walkGrid: {
              version: 1,
              cellSizeMeters: 0.1,
              width: widthCells,
              height: heightCells,
              originX: 0,
              originY: 0,
              originZ: 0,
              heightStepMeters: 0.002,
              rleBase64,
              sourceTransformHash: '0'.repeat(16),
              reachableCellCount: widthCells * heightCells,
            },
          }),
        },
      });
    };

    // 1.0 m hallway with 0.30 m guard (+ 0.22 m player capsule = 0.52 m half-width -> blocks full 1.0 m width!)
    const blockedAudit = auditTownReachability(makeLivingProject([buildHallway(10, 0.5)], []));
    expect(blockedAudit.solvable).toBe(false);
    expect(
      blockedAudit.findings.some(
        (f) => f.code === 'OCCUPANT_BLOCKS_WALKGRID_PATH' && f.exitId === 'hall--exit',
      ),
    ).toBe(true);

    // 2.4 m wide hallway with guard standing on left edge (x = 0.5) -> plenty of room to walk around on right!
    const clearAudit = auditTownReachability(makeLivingProject([buildHallway(24, 0.5)], []));
    expect(clearAudit.solvable).toBe(true);
    expect(clearAudit.findings.some((f) => f.code === 'OCCUPANT_BLOCKS_WALKGRID_PATH')).toBe(false);

    // Non-solid ghost occupant never blocks WalkGrid
    const ghostRoom = buildHallway(10, 0.5);
    ghostRoom.neural.bakedSplat!.occupantAnchors!.guard!.solid = false;
    const ghostAudit = auditTownReachability(makeLivingProject([ghostRoom], []));
    expect(ghostAudit.solvable).toBe(true);

    // Guard placed directly on spawnPose flags OCCUPANT_BLOCKS_WALKGRID_PATH immediately
    const spawnBlocked = buildHallway(24, 0.5);
    spawnBlocked.neural.bakedSplat!.occupantAnchors!.guard!.position = [0.5, 0, 0.5];
    const spawnBlockedAudit = auditTownReachability(makeLivingProject([spawnBlocked], []));
    expect(spawnBlockedAudit.solvable).toBe(false);
    expect(spawnBlockedAudit.findings.some((f) => f.code === 'OCCUPANT_BLOCKS_WALKGRID_PATH')).toBe(true);

    // Guard blocking hotspotAnchor and entryPose behind narrow corridor flags both
    const corridorWithTargets = buildHallway(10, 0.5);
    corridorWithTargets.interactables = [
      { id: 'far-relic', name: 'Far Relic', visualPrompt: 'relic', distanceHint: 'far' },
    ];
    corridorWithTargets.neural.bakedSplat!.hotspotAnchors = {
      'far-relic': { position: [0.5, 1.2, 3.6] },
    };
    corridorWithTargets.neural.bakedSplat!.entryPoses = {
      'from-crypt': { position: [0.5, 1.65, 3.6], yawDeg: 180, moveRadiusMeters: 6 },
    };
    const targetsAudit = auditTownReachability(makeLivingProject([corridorWithTargets], []));
    expect(
      targetsAudit.findings.some(
        (f) => f.code === 'OCCUPANT_BLOCKS_WALKGRID_PATH' && f.interactableId === 'far-relic',
      ),
    ).toBe(true);

    // Sanity verify WALK_CELL_BLOCKED constant imported cleanly
    expect(WALK_CELL_BLOCKED).toBe(0xffff);
  });

  it('completes multi-stage quests with rewards, dialogue item effects, hotspot dialogue triggers, and Pass 2/3 quest checks', () => {
    const r0 = makeRoom('r0', 'Chapel', {
      interactables: [
        { id: 'shrine', name: 'Shrine', visualPrompt: 'shrine', distanceHint: 'midground' },
      ],
      neural: {
        causalRules: [],
        bakedSplat: makeDummySplat({
          hotspotAnchors: {
            shrine: {
              position: [0, 1.2, -2],
              rpgTrigger: { verb: 'pray', dialogueId: 'shrine-voice', grantsItems: ['blessed-wax'] },
            },
          },
        }),
      },
    });
    const r1 = makeRoom('r1', 'Belfry');

    const project = makeLivingProject(
      [r0, r1],
      [
        {
          id: 'r0--r1',
          fromRoomId: 'r0',
          toRoomId: 'r1',
          bidirectional: true,
          kind: 'stairs',
          visualPortalPrompt: 'stone stairs',
          transitionLabel: 'Climb to Belfry',
          requiresFlag: 'belfry_unsealed',
        },
      ],
      {
        startingFlags: ['entered_chapel'],
        dialogues: [
          {
            id: 'shrine-voice',
            speakers: ['shrine'],
            entryNodeId: 'n1',
            nodes: {
              n1: {
                id: 'n1',
                text: 'Offer wax to hear the vow.',
                effects: [{ type: 'give-item', params: { itemId: 'token', count: 1 } }],
                choices: [
                  {
                    id: 'offer',
                    text: 'Offer wax',
                    nextNodeId: 'n2',
                    condition: { type: 'has-item', params: { itemId: 'blessed-wax', count: 1 } },
                    effects: [
                      { type: 'remove-item', params: { itemId: 'blessed-wax', count: 1 } },
                      { type: 'set-flag', params: { flag: 'vow_heard' } },
                    ],
                    skillCheck: {
                      expression: '1d20+2',
                      dc: 12,
                      retryable: false,
                      failNextNodeId: 'n-fail',
                      failSetsFlags: ['vow_rejected'],
                    },
                  },
                ],
              },
              n2: { id: 'n2', text: 'The belfry awaits.' },
              'n-fail': { id: 'n-fail', text: 'The wax sputters out.' },
            },
          },
        ],
        quests: [
          {
            id: 'q-belfry',
            name: 'Open the Belfry',
            triggers: [
              {
                event: 'enter',
                condition: { type: 'has-flag', params: { flag: 'entered_chapel' } },
                effect: { type: 'set-flag', params: { flag: 'quest_started' } },
              },
            ],
            stages: [
              {
                id: 's1',
                name: 'Hear Vow',
                triggers: [
                  {
                    event: 'flag',
                    condition: { type: 'has-flag', params: { flag: 'vow_heard' } },
                    effect: { type: 'set-flag', params: { flag: 'stage_cleared' } },
                  },
                ],
                nextStage: 's2',
              },
              { id: 's2', name: 'Ascend' },
            ],
            rewards: [{ type: 'set-flag', params: { flag: 'belfry_unsealed' } }],
          },
        ],
      },
    );

    const audit = auditTownReachability(project);
    // Pass 1 completes quest & reaches Belfry; Pass 2 catches non-retryable skill check blocking quest + room!
    expect(audit.completableQuests).toEqual(['q-belfry']);
    expect(audit.obtainableItems.token).toBe(1);
    expect(
      audit.findings.some((f) => f.code === 'HARD_RNG_GATED_PROGRESSION' && f.questId === 'q-belfry'),
    ).toBe(true);
    expect(
      audit.findings.some((f) => f.code === 'HARD_RNG_GATED_PROGRESSION' && f.roomId === 'r1'),
    ).toBe(true);

    // Making the skillCheck retryable makes the entire quest + room chain cleanly solvable
    const retryProj = structuredClone(project);
    retryProj.rpg!.dialogues[0]!.nodes.n1!.choices![0]!.skillCheck!.retryable = true;
    // Remove unreached fail node so no DEAD_DIALOGUE_NODE warning
    delete retryProj.rpg!.dialogues[0]!.nodes['n-fail'];
    const retryAudit = auditTownReachability(retryProj);
    expect(retryAudit.solvable).toBe(true);
    expect(retryAudit.reachableRoomIds).toEqual(['r0', 'r1']);
  });

  it('Pass 5: catches raw WalkGrid walls, unwalkable spawn/entry poses, trapped entryPoses (even with zero solid occupants), and attributes buried spawns to the exact overlapping disc', () => {
    const makeGrid = (width: number, height: number, cells: Uint16Array) => ({
      version: 1 as const,
      cellSizeMeters: 0.1,
      width,
      height,
      originX: 0,
      originY: 0,
      originZ: 0,
      heightStepMeters: 0.002,
      rleBase64: encodeWalkGridRle(cells),
      sourceTransformHash: '0'.repeat(16),
      reachableCellCount: cells.filter((c) => c !== WALK_CELL_BLOCKED).length,
    });

    // 1. unwalkable-spawn-pose: zero solid occupants, spawnPose > 1.5 m from any walkable cell
    {
      const width = 40;
      const height = 40;
      const cells = new Uint16Array(width * height).fill(WALK_CELL_BLOCKED);
      // Only top-right corner (x in [2.5, 4.0], z in [2.5, 4.0]) is walkable
      for (let gz = 25; gz < 40; gz++) {
        for (let gx = 25; gx < 40; gx++) {
          cells[gz * width + gx] = 0;
        }
      }
      const room = makeRoom('void-spawn', 'Void Spawn Room', {
        neural: {
          causalRules: [],
          bakedSplat: makeDummySplat({
            spawnPose: { position: [0.3, 1.65, 0.3], yawDeg: 0, moveRadiusMeters: 6 },
            portalAnchors: {
              'void--out': { position: [3.2, 1.4, 3.2], triggerRadiusMeters: 0.6, walkThroughEnabled: true },
            },
            walkGrid: makeGrid(width, height, cells),
          }),
        },
      });
      const audit = auditTownReachability(makeLivingProject([room], []));
      expect(audit.solvable).toBe(false);
      expect(audit.findings.some((f) => f.code === 'WALKGRID_UNWALKABLE_POSE' && f.severity === 'error')).toBe(true);
    }

    // 2. raw-walkgrid-unreachable-portal: zero solid occupants, solid raw WalkGrid wall bisects spawnPose from portal & hotspot
    {
      const width = 20;
      const height = 40;
      const cells = new Uint16Array(width * height).fill(0);
      // Horizontal raw WalkGrid wall across z = 2.0 m (gz = 19..21)
      for (let gz = 19; gz <= 21; gz++) {
        for (let gx = 0; gx < width; gx++) {
          cells[gz * width + gx] = WALK_CELL_BLOCKED;
        }
      }
      const room = makeRoom('walled-hall', 'Walled Hall', {
        interactables: [{ id: 'far-shrine', name: 'Far Shrine', visualPrompt: 'shrine', distanceHint: 'far' }],
        neural: {
          causalRules: [],
          bakedSplat: makeDummySplat({
            spawnPose: { position: [1.0, 1.65, 0.5], yawDeg: 0, moveRadiusMeters: 6 },
            portalAnchors: {
              'walled--out': { position: [1.0, 1.4, 3.5], triggerRadiusMeters: 0.6, walkThroughEnabled: true },
            },
            hotspotAnchors: {
              'far-shrine': { position: [1.0, 1.2, 3.6] },
            },
            walkGrid: makeGrid(width, height, cells),
          }),
        },
      });
      const audit = auditTownReachability(makeLivingProject([room], []));
      expect(audit.solvable).toBe(false);
      expect(
        audit.findings.some(
          (f) => f.code === 'WALKGRID_PATH_UNREACHABLE' && f.severity === 'error' && f.exitId === 'walled--out',
        ),
      ).toBe(true);
      expect(
        audit.findings.some(
          (f) =>
            f.code === 'WALKGRID_PATH_UNREACHABLE' && f.severity === 'error' && f.interactableId === 'far-shrine',
        ),
      ).toBe(true);
    }

    // 3. trapped-entry-pose: zero solid occupants, spawnPose reaches portal, but entryPose is trapped in a walled-off pocket
    {
      const width = 40;
      const height = 40;
      const cells = new Uint16Array(width * height).fill(0);
      // Vertical raw WalkGrid wall at gx = 20..21 splitting left (spawn + portal) from right (trapped entryPose)
      for (let gz = 0; gz < height; gz++) {
        cells[gz * width + 20] = WALK_CELL_BLOCKED;
        cells[gz * width + 21] = WALK_CELL_BLOCKED;
      }
      const room = makeRoom('trapped-entry', 'Trapped Entry Room', {
        neural: {
          causalRules: [],
          bakedSplat: makeDummySplat({
            spawnPose: { position: [0.8, 1.65, 0.8], yawDeg: 0, moveRadiusMeters: 6 },
            entryPoses: {
              'from-crypt': { position: [3.2, 1.65, 2.0], yawDeg: 180, moveRadiusMeters: 6 },
            },
            portalAnchors: {
              'entry--out': { position: [0.8, 1.4, 3.2], triggerRadiusMeters: 0.6, walkThroughEnabled: true },
            },
            walkGrid: makeGrid(width, height, cells),
          }),
        },
      });
      const audit = auditTownReachability(makeLivingProject([room], []));
      expect(audit.solvable).toBe(false);
      expect(
        audit.findings.some(
          (f) =>
            f.code === 'WALKGRID_PATH_UNREACHABLE' &&
            f.severity === 'error' &&
            f.exitId === 'entry--out' &&
            f.message.includes('entryPose "from-crypt"'),
        ),
      ).toBe(true);
    }

    // 4. Buried spawn attribution: two solid occupants where the SECOND occupant overlaps spawnPose -> attributes to second, NOT first
    {
      const width = 30;
      const height = 30;
      const cells = new Uint16Array(width * height).fill(0);
      const room = makeRoom('buried-spawn', 'Buried Spawn Room', {
        occupants: [
          {
            id: 'alpha-far',
            name: 'Alpha Far',
            role: 'npc',
            appearancePrompt: 'distant monk',
            waitForTrigger: true,
          },
          {
            id: 'beta-overlap',
            name: 'Beta Overlap',
            role: 'npc',
            appearancePrompt: 'overlapping guard',
            waitForTrigger: true,
          },
        ],
        neural: {
          causalRules: [],
          bakedSplat: makeDummySplat({
            spawnPose: { position: [0.5, 1.65, 0.5], yawDeg: 0, moveRadiusMeters: 6 },
            occupantAnchors: {
              'alpha-far': {
                position: [2.5, 0, 2.5],
                facingYawDeg: 0,
                collisionRadiusMeters: 0.3,
                interactRadiusMeters: 1.8,
                solid: true,
              },
              'beta-overlap': {
                position: [0.5, 0, 0.5],
                facingYawDeg: 0,
                collisionRadiusMeters: 0.3,
                interactRadiusMeters: 1.8,
                solid: true,
              },
            },
            walkGrid: makeGrid(width, height, cells),
          }),
        },
      });
      const audit = auditTownReachability(makeLivingProject([room], []));
      expect(audit.solvable).toBe(false);
      const buriedFindings = audit.findings.filter((f) => f.code === 'OCCUPANT_BLOCKS_WALKGRID_PATH');
      expect(buriedFindings).toHaveLength(1);
      expect(buriedFindings[0]!.occupantId).toBe('beta-overlap');
      expect(buriedFindings[0]!.message).toContain('beta-overlap');
      expect(buriedFindings[0]!.message).not.toContain('alpha-far');
    }

    // 5. Buried spawn attribution when an always-solid prop overlaps spawnPose while an occupant is elsewhere
    {
      const width = 30;
      const height = 30;
      const cells = new Uint16Array(width * height).fill(0);
      const room = makeRoom('buried-prop', 'Buried Prop Room', {
        occupants: [
          {
            id: 'alpha-far',
            name: 'Alpha Far',
            role: 'npc',
            appearancePrompt: 'distant monk',
            waitForTrigger: true,
          },
        ],
        interactables: [{ id: 'stone-pillar', name: 'Stone Pillar', visualPrompt: 'pillar', distanceHint: 'midground' }],
        neural: {
          causalRules: [],
          bakedSplat: makeDummySplat({
            spawnPose: { position: [0.5, 1.65, 0.5], yawDeg: 0, moveRadiusMeters: 6 },
            occupantAnchors: {
              'alpha-far': {
                position: [2.5, 0, 2.5],
                facingYawDeg: 0,
                collisionRadiusMeters: 0.3,
                interactRadiusMeters: 1.8,
                solid: true,
              },
            },
            hotspotAnchors: {
              'stone-pillar': {
                position: [0.5, 0, 0.5],
                propMachine: {
                  initialState: 'solid',
                  states: [{ id: 'solid', visible: true, collisionRadiusMeters: 0.35 }],
                  transitions: [],
                },
              },
            },
            walkGrid: makeGrid(width, height, cells),
          }),
        },
      });
      const audit = auditTownReachability(makeLivingProject([room], []));
      expect(audit.solvable).toBe(false);
      const buriedFindings = audit.findings.filter((f) => f.code === 'OCCUPANT_BLOCKS_WALKGRID_PATH');
      expect(buriedFindings).toHaveLength(1);
      expect(buriedFindings[0]!.interactableId).toBe('stone-pillar');
      expect(buriedFindings[0]!.occupantId).toBeUndefined();
      expect(buriedFindings[0]!.message).toContain('stone-pillar');
    }
  });

  it('Pass 1: catches consume-vs-require-item-softlock for single consumer + distinct non-consuming gate (and clears with extra supply or same-site check)', () => {
    const r0 = makeRoom('r0', 'Market', {
      occupants: [
        {
          id: 'peddler',
          name: 'Peddler',
          role: 'npc',
          appearancePrompt: 'merchant',
          waitForTrigger: true,
          dialogueId: 'peddler-barter',
        },
      ],
      interactables: [
        { id: 'bronze-gate', name: 'Bronze Gate', visualPrompt: 'bronze door', distanceHint: 'midground', setsFlag: 'gate_opened' },
      ],
      neural: {
        causalRules: [],
        bakedSplat: makeDummySplat({
          hotspotAnchors: {
            'bronze-gate': {
              position: [1, 1, -2],
              rpgTrigger: { verb: 'unlock', requiresItems: ['bronze-key'] },
            },
          },
        }),
      },
    });
    const r1 = makeRoom('r1', 'Inner Court');
    const makeConsumeVsRequire = (supplyCount: number) =>
      makeLivingProject(
        [r0, r1],
        [
          {
            id: 'r0--r1',
            fromRoomId: 'r0',
            toRoomId: 'r1',
            bidirectional: true,
            kind: 'gate',
            visualPortalPrompt: 'bronze gate',
            transitionLabel: 'Enter Inner Court',
            requiresFlag: 'gate_opened',
          },
        ],
        {
          items: [
            { id: 'bronze-key', name: 'Bronze Key', initialSupply: supplyCount },
            { id: 'trinket', name: 'Trinket' },
          ],
          dialogues: [
            {
              id: 'peddler-barter',
              speakers: ['peddler'],
              entryNodeId: 'root',
              nodes: {
                root: {
                  id: 'root',
                  text: 'Trade your bronze key for a trinket?',
                  choices: [
                    {
                      id: 'swap-key',
                      text: 'Trade Bronze Key',
                      nextNodeId: 'done',
                      condition: { type: 'has-item', params: { itemId: 'bronze-key' } },
                      effects: [
                        { type: 'barter-swap', params: { takeItemId: 'bronze-key', giveItemId: 'trinket' } },
                      ],
                    },
                  ],
                },
                done: { id: 'done', text: 'Pleasure doing business.' },
              },
            },
          ],
        },
      );

    // 1 copy of bronze-key: barter consumes it, leaving 0 for distinct non-consuming bronze-gate -> SHARED_CONSUMABLE_CONTENTION
    const softlockAudit = auditTownReachability(makeConsumeVsRequire(1));
    expect(
      softlockAudit.findings.some(
        (f) => f.code === 'SHARED_CONSUMABLE_CONTENTION' && f.itemId === 'bronze-key',
      ),
    ).toBe(true);

    // Counter-case 1: 2 copies of bronze-key -> 1 left after barter -> no SHARED_CONSUMABLE_CONTENTION
    const enoughSupplyAudit = auditTownReachability(makeConsumeVsRequire(2));
    expect(
      enoughSupplyAudit.findings.some(
        (f) => f.code === 'SHARED_CONSUMABLE_CONTENTION' && f.itemId === 'bronze-key',
      ),
    ).toBe(false);

    // Counter-case 2: single site that checks has-item AND consumes bronze-key with no distinct non-consuming gate -> no contention
    const singleSiteRoom = makeRoom('r0', 'Market', {
      occupants: r0.occupants,
    });
    const singleSiteProj = makeLivingProject([singleSiteRoom], [], {
      items: [
        { id: 'bronze-key', name: 'Bronze Key', initialSupply: 1 },
        { id: 'trinket', name: 'Trinket' },
      ],
      dialogues: makeConsumeVsRequire(1).rpg!.dialogues,
    });
    const singleSiteAudit = auditTownReachability(singleSiteProj);
    expect(singleSiteAudit.findings.some((f) => f.code === 'SHARED_CONSUMABLE_CONTENTION')).toBe(false);
  });

  it('Pass 3: detects not-flag-mutex-softlock (DEAD_END_CHOICE_BRANCH and CONJUNCTIVE_MUTEX_SOFTLOCK) on looping choices without false positives on self-guarding one-time choices', () => {
    const r0 = makeRoom('r0', 'Shrine', {
      occupants: [
        {
          id: 'oracle',
          name: 'Oracle',
          role: 'npc',
          appearancePrompt: 'masked oracle',
          waitForTrigger: true,
          dialogueId: 'oath-dlg',
        },
      ],
    });
    const r1 = makeRoom('r1', 'Sanctum');

    // 1. Dead-end choice branch: oath_a loops back to hub and sets oath_a, disabling oath_b (`not-flag: oath_a`) which unlocks r1
    const deadEndProj = makeLivingProject(
      [r0, r1],
      [
        {
          id: 'r0--r1',
          fromRoomId: 'r0',
          toRoomId: 'r1',
          bidirectional: true,
          kind: 'door',
          visualPortalPrompt: 'sanctum door',
          transitionLabel: 'Enter Sanctum',
          requiresFlag: 'oath_b',
        },
      ],
      {
        dialogues: [
          {
            id: 'oath-dlg',
            speakers: ['oracle'],
            entryNodeId: 'hub',
            nodes: {
              hub: {
                id: 'hub',
                text: 'Swear one oath.',
                choices: [
                  {
                    id: 'oath_a',
                    text: 'Swear Oath A',
                    nextNodeId: 'hub',
                    condition: { type: 'not-flag', params: { flag: 'oath_b' } },
                    effects: [{ type: 'set-flag', params: { flag: 'oath_a' } }],
                  },
                  {
                    id: 'oath_b',
                    text: 'Swear Oath B',
                    nextNodeId: 'hub',
                    condition: { type: 'not-flag', params: { flag: 'oath_a' } },
                    effects: [{ type: 'set-flag', params: { flag: 'oath_b' } }],
                  },
                ],
              },
            },
          },
        ],
      },
    );
    const deadEndAudit = auditTownReachability(deadEndProj);
    expect(
      deadEndAudit.findings.some(
        (f) =>
          (f.code === 'DEAD_END_CHOICE_BRANCH' || f.code === 'CONJUNCTIVE_MUTEX_SOFTLOCK') &&
          f.dialogueId === 'oath-dlg' &&
          f.message.includes('oath_a'),
      ),
    ).toBe(true);

    // 2. Conjunctive mutex softlock: r2 requires BOTH oath_a (r0->r1) and oath_b (r1->r2), with value===false flag check
    const r2 = makeRoom('r2', 'Inner Sanctum');
    const conjProj = makeLivingProject(
      [r0, r1, r2],
      [
        {
          id: 'r0--r1',
          fromRoomId: 'r0',
          toRoomId: 'r1',
          bidirectional: true,
          kind: 'door',
          visualPortalPrompt: 'door 1',
          transitionLabel: 'To Sanctum',
          requiresFlag: 'oath_a',
        },
        {
          id: 'r1--r2',
          fromRoomId: 'r1',
          toRoomId: 'r2',
          bidirectional: true,
          kind: 'door',
          visualPortalPrompt: 'door 2',
          transitionLabel: 'To Inner Sanctum',
          requiresFlag: 'oath_b',
        },
      ],
      {
        dialogues: [
          {
            id: 'oath-dlg',
            speakers: ['oracle'],
            entryNodeId: 'hub',
            nodes: {
              hub: {
                id: 'hub',
                text: 'Swear one oath.',
                choices: [
                  {
                    id: 'oath_a',
                    text: 'Swear Oath A',
                    nextNodeId: 'hub',
                    condition: { type: 'has-flag', params: { flag: 'oath_b', value: false } },
                    effects: [{ type: 'set-flag', params: { flag: 'oath_a' } }],
                  },
                  {
                    id: 'oath_b',
                    text: 'Swear Oath B',
                    nextNodeId: 'hub',
                    condition: { type: 'not-flag', params: { flag: 'oath_a' } },
                    effects: [{ type: 'set-flag', params: { flag: 'oath_b' } }],
                  },
                ],
              },
            },
          },
        ],
      },
    );
    const conjAudit = auditTownReachability(conjProj);
    expect(conjAudit.solvable).toBe(false);
    expect(
      conjAudit.findings.some(
        (f) => f.code === 'CONJUNCTIVE_MUTEX_SOFTLOCK' && f.roomId === 'r2',
      ),
    ).toBe(true);

    // 3. Non-soft-lock counter-case: benign self-guarding one-time choice + not-flag quest trigger
    const benignProj = makeLivingProject(
      [r0, r1],
      [
        {
          id: 'r0--r1',
          fromRoomId: 'r0',
          toRoomId: 'r1',
          bidirectional: true,
          kind: 'door',
          visualPortalPrompt: 'door',
          transitionLabel: 'Enter Sanctum',
          requiresFlag: 'claimed_blessing',
        },
      ],
      {
        dialogues: [
          {
            id: 'oath-dlg',
            speakers: ['oracle'],
            entryNodeId: 'hub',
            nodes: {
              hub: {
                id: 'hub',
                text: 'Take my blessing once.',
                choices: [
                  {
                    id: 'claim',
                    text: 'Claim Blessing',
                    nextNodeId: 'hub',
                    condition: { type: 'not-flag', params: { flag: 'claimed_blessing' } },
                    effects: [{ type: 'set-flag', params: { flag: 'claimed_blessing' } }],
                  },
                  {
                    id: 'chat',
                    text: 'Ask lore',
                    nextNodeId: 'hub',
                  },
                ],
              },
            },
          },
        ],
        quests: [
          {
            id: 'q-not-flag',
            name: 'Unbroken Vow',
            activeFromStart: true,
            stages: [
              {
                id: 's1',
                name: 'Receive Blessing',
                triggers: [
                  {
                    event: 'flag-set',
                    params: { flag: 'claimed_blessing' },
                    condition: { type: 'not-flag', params: { flag: 'vow_broken' } },
                    effect: { type: 'advance', params: {} },
                  },
                ],
              },
            ],
          },
        ],
      },
    );
    const benignAudit = auditTownReachability(benignProj);
    expect(benignAudit.solvable).toBe(true);
    expect(benignAudit.findings.some((f) => f.code === 'DEAD_END_CHOICE_BRANCH')).toBe(false);
    expect(benignAudit.findings.some((f) => f.code === 'CONJUNCTIVE_MUTEX_SOFTLOCK')).toBe(false);
    expect(benignAudit.findings.some((f) => f.code === 'QUEST_INVALID_REF')).toBe(false);
  });

  it('Pass 4: catches tarjan-locked-escape-and-fail-sink (PROP_IRREVERSIBLE_CRITICAL_SINK on jammed lockbox) and clears when escape flag is obtainable', () => {
    const makeLockboxTown = (includeResetProducer: boolean) => {
      const r0 = makeRoom('r0', 'Study', {
        interactables: [
          { id: 'lockbox', name: 'Lockbox', visualPrompt: 'iron lockbox', distanceHint: 'midground' },
          ...(includeResetProducer
            ? [
                {
                  id: 'repair-bench',
                  name: 'Repair Bench',
                  visualPrompt: 'workbench',
                  distanceHint: 'midground' as const,
                  setsFlag: 'has_reset_tool',
                },
              ]
            : [
                {
                  id: 'locked-note',
                  name: 'Locked Note',
                  visualPrompt: 'note',
                  distanceHint: 'midground' as const,
                  requiresFlag: 'has_reset_tool',
                },
              ]),
        ],
        neural: {
          causalRules: [],
          bakedSplat: makeDummySplat({
            hotspotAnchors: {
              lockbox: {
                position: [0, 1, -2],
                propMachine: {
                  initialState: 'locked',
                  states: [
                    { id: 'locked', visible: true },
                    { id: 'open', visible: true },
                    { id: 'jammed', visible: true },
                  ],
                  transitions: [
                    {
                      id: 'pick-lockbox',
                      fromState: 'locked',
                      toState: 'open',
                      toStateOnFail: 'jammed',
                      setsFlags: ['lockbox_opened'],
                      skillCheck: {
                        expression: '1d20+2',
                        dc: 14,
                        retryable: false,
                        toStateOnFail: 'jammed',
                      },
                    },
                    {
                      id: 'unjam-lockbox',
                      fromState: 'jammed',
                      toState: 'locked',
                      requiresFlags: ['has_reset_tool'],
                    },
                  ],
                },
              },
            },
          }),
        },
      });
      const r1 = makeRoom('r1', 'Vault');
      return makeLivingProject(
        [r0, r1],
        [
          {
            id: 'r0--r1',
            fromRoomId: 'r0',
            toRoomId: 'r1',
            bidirectional: true,
            kind: 'door',
            visualPortalPrompt: 'vault door',
            transitionLabel: 'Enter Vault',
            requiresFlag: 'lockbox_opened',
          },
        ],
      );
    };

    // Unsatisfiable escape transition -> jammed is a critical sink in addition to MISSING_FLAG_PRODUCER
    const sinkAudit = auditTownReachability(makeLockboxTown(false));
    expect(sinkAudit.solvable).toBe(false);
    expect(
      sinkAudit.findings.some(
        (f) =>
          f.code === 'PROP_IRREVERSIBLE_CRITICAL_SINK' &&
          f.interactableId === 'lockbox' &&
          f.stateId === 'jammed',
      ),
    ).toBe(true);
    expect(
      sinkAudit.findings.some(
        (f) => f.code === 'MISSING_FLAG_PRODUCER' && f.flag === 'has_reset_tool',
      ),
    ).toBe(true);

    // Counter-case: has_reset_tool is obtainable -> unjam-lockbox is satisfiable -> jammed is NOT a sink
    const reversibleAudit = auditTownReachability(makeLockboxTown(true));
    expect(
      reversibleAudit.findings.some(
        (f) => f.code === 'PROP_IRREVERSIBLE_CRITICAL_SINK' && f.interactableId === 'lockbox',
      ),
    ).toBe(false);
  });

  it('[2b47ad7d] catches dynamic propMachine chokepoints, unreachable occupant anchors, and one-way return-trip traps', () => {
    const makeCorridor = () => {
      const width = 12;
      const height = 20;
      const cells = new Uint16Array(width * height);
      cells.fill(WALK_CELL_BLOCKED);
      let reachableCellCount = 0;
      for (let gz = 1; gz <= 17; gz++) {
        cells[gz * width + 5] = 100;
        cells[gz * width + 6] = 100;
        reachableCellCount += 2;
      }
      return {
        version: 1 as const,
        width,
        height,
        cellSizeMeters: 0.5,
        originX: -3.0,
        originY: -1,
        originZ: 0.0,
        heightStepMeters: 0.01,
        reachableCellCount,
        sourceTransformHash: '0'.repeat(64),
        rleBase64: encodeWalkGridRle(cells),
      };
    };

    // 1. Dynamic propMachine barrier blocks corridor; lever behind gate = soft-lock, lever before gate = solvable
    const makeGateTown = (leverInRoom0: boolean) => {
      const r0 = makeRoom('r0', 'Gatehouse', {
        interactables: [
          { id: 'portcullis', name: 'Portcullis', visualPrompt: 'iron gate', distanceHint: 'midground' },
          ...(leverInRoom0
            ? [
                {
                  id: 'lever',
                  name: 'Gate Lever',
                  visualPrompt: 'wall lever',
                  distanceHint: 'midground' as const,
                  setsFlag: 'gate_lever_pulled',
                },
              ]
            : []),
        ],
        neural: {
          causalRules: [],
          bakedSplat: makeDummySplat({
            walkGrid: makeCorridor(),
            spawnPose: { position: [0, 1.6, 1.0], yawDeg: 0, moveRadiusMeters: 8 },
            portalAnchors: {
              'r0--r1': { position: [0, 1.0, 7.5], triggerRadiusMeters: 0.75, walkThroughEnabled: true },
            },
            hotspotAnchors: {
              portcullis: {
                position: [0, 0, 4.0],
                propMachine: {
                  initialState: 'closed',
                  states: [
                    { id: 'closed', visible: true, collisionRadiusMeters: 0.35 },
                    { id: 'open', visible: true, collisionRadiusMeters: 0 },
                  ],
                  transitions: [
                    {
                      id: 'raise-gate',
                      fromState: 'closed',
                      toState: 'open',
                      requiresFlags: ['gate_lever_pulled'],
                    },
                  ],
                },
              },
              ...(leverInRoom0 ? { lever: { position: [0, 1.0, 2.0] } } : {}),
            },
          }),
        },
      });
      const r1 = makeRoom('r1', 'Inner Keep', {
        interactables: leverInRoom0
          ? []
          : [
              {
                id: 'lever',
                name: 'Gate Lever',
                visualPrompt: 'wall lever',
                distanceHint: 'midground',
                setsFlag: 'gate_lever_pulled',
              },
            ],
      });
      return makeLivingProject([r0, r1], [
        {
          id: 'r0--r1',
          fromRoomId: 'r0',
          toRoomId: 'r1',
          bidirectional: true,
          kind: 'gate',
          visualPortalPrompt: 'iron gate',
          transitionLabel: 'Enter Inner Keep',
        },
      ]);
    };

    const lockedGateAudit = auditTownReachability(makeGateTown(false));
    expect(lockedGateAudit.solvable).toBe(false);
    expect(lockedGateAudit.reachableRoomIds).toEqual(['r0']);
    // Internal synthetic prop-clear flags must never leak into obtainableFlags
    expect(lockedGateAudit.obtainableFlags.some((f) => f.startsWith('__cw_prop_clear:'))).toBe(false);

    const solvableGateAudit = auditTownReachability(makeGateTown(true));
    expect(solvableGateAudit.solvable).toBe(true);
    expect(solvableGateAudit.reachableRoomIds).toEqual(['r0', 'r1']);
    expect(solvableGateAudit.obtainableFlags.some((f) => f.startsWith('__cw_prop_clear:'))).toBe(false);

    // 2. Unreachable occupantAnchor on WalkGrid (behind blocked wall) -> error; reachable anchor -> passes
    const makeOccupantReachTown = (anchorX: number) => {
      const r0 = makeRoom('r0', 'Corridor', {
        occupants: [
          {
            id: 'sage',
            name: 'Trapped Sage',
            role: 'npc',
            appearancePrompt: 'robed sage',
            waitForTrigger: true,
          },
        ],
        neural: {
          causalRules: [],
          bakedSplat: makeDummySplat({
            walkGrid: makeCorridor(),
            spawnPose: { position: [0, 1.6, 1.0], yawDeg: 0, moveRadiusMeters: 8 },
            occupantAnchors: {
              sage: {
                position: [anchorX, 0, 4.0],
                facingYawDeg: 0,
                collisionRadiusMeters: 0.3,
                interactRadiusMeters: 0.9,
                solid: false,
              },
            },
          }),
        },
      });
      return makeLivingProject([r0], []);
    };

    const trappedOccAudit = auditTownReachability(makeOccupantReachTown(2.5));
    expect(trappedOccAudit.solvable).toBe(false);
    expect(
      trappedOccAudit.findings.some(
        (f) => f.code === 'WALKGRID_PATH_UNREACHABLE' && f.occupantId === 'sage',
      ),
    ).toBe(true);
    expect(auditTownReachability(makeOccupantReachTown(0)).solvable).toBe(true);

    // 3. One-way chute return-trip trap: r0 -> r1 (one-way) sets vault_unlocked, r0 -> r2 requires vault_unlocked
    const makeOneWayTown = (includeReturn: boolean) => {
      const r0 = makeRoom('r0', 'Upper Hall');
      const r1 = makeRoom('r1', 'Pit', {
        interactables: [
          {
            id: 'pit-switch',
            name: 'Pit Switch',
            visualPrompt: 'rusted switch',
            distanceHint: 'midground',
            setsFlag: 'vault_unlocked',
          },
        ],
      });
      const r2 = makeRoom('r2', 'Vault');
      return makeLivingProject([r0, r1, r2], [
        {
          id: 'r0--r1',
          fromRoomId: 'r0',
          toRoomId: 'r1',
          bidirectional: false,
          kind: 'stairs',
          visualPortalPrompt: 'one-way chute',
          transitionLabel: 'Drop to Pit',
        },
        ...(includeReturn
          ? [
              {
                id: 'r1--r0',
                fromRoomId: 'r1',
                toRoomId: 'r0',
                bidirectional: false,
                kind: 'stairs' as const,
                visualPortalPrompt: 'ladder up',
                transitionLabel: 'Climb Back',
              },
            ]
          : []),
        {
          id: 'r0--r2',
          fromRoomId: 'r0',
          toRoomId: 'r2',
          bidirectional: true,
          kind: 'door',
          visualPortalPrompt: 'vault door',
          transitionLabel: 'Enter Vault',
          requiresFlag: 'vault_unlocked',
        },
      ]);
    };

    const sinkTrapAudit = auditTownReachability(makeOneWayTown(false));
    expect(sinkTrapAudit.solvable).toBe(false);
    expect(
      sinkTrapAudit.findings.some((f) => f.code === 'CIRCULAR_FLAG_SOFTLOCK' && f.roomId === 'r2'),
    ).toBe(true);
    expect(auditTownReachability(makeOneWayTown(true)).solvable).toBe(true);
  });

  it('[94ae3c37] enforces unique item caps, mandatory consumable errors, repeatable barter stock, and usable item flags', () => {
    // 1. unique: true caps simultaneous possession at 1 even with 2 pickups
    const uniqueRoom = makeRoom('r0', 'Archive', {
      interactables: [
        { id: 'seal-a', name: 'Seal A', visualPrompt: 'seal', distanceHint: 'midground' },
        { id: 'seal-b', name: 'Seal B', visualPrompt: 'seal', distanceHint: 'midground' },
        { id: 'double-lock', name: 'Double Seal Lock', visualPrompt: 'lock', distanceHint: 'midground' },
      ],
      neural: {
        causalRules: [],
        bakedSplat: makeDummySplat({
          hotspotAnchors: {
            'seal-a': { position: [0, 1, -2], rpgTrigger: { verb: 'take', grantsItems: ['royal-seal'] } },
            'seal-b': { position: [1, 1, -2], rpgTrigger: { verb: 'take', grantsItems: ['royal-seal'] } },
            'double-lock': {
              position: [2, 1, -2],
              rpgTrigger: { verb: 'use', requiresItems: ['royal-seal', 'royal-seal'] },
            },
          },
        }),
      },
    });
    const uniqueAudit = auditTownReachability(
      makeLivingProject([uniqueRoom], [], {
        items: [{ id: 'royal-seal', name: 'Royal Seal', unique: true }],
      }),
    );
    expect(uniqueAudit.solvable).toBe(false);
    expect(uniqueAudit.obtainableItems['royal-seal']).toBe(1);
    expect(
      uniqueAudit.findings.some(
        (f) => f.code === 'INSUFFICIENT_ITEM_SUPPLY' && f.itemId === 'royal-seal',
      ),
    ).toBe(true);

    // 2. Mandatory SHARED_CONSUMABLE_CONTENTION promoted to blocking error
    const contRoom = makeRoom('r0', 'Fork', {
      interactables: [
        { id: 'lock-a', name: 'Lock A', visualPrompt: 'lock A', distanceHint: 'midground', setsFlag: 'wing_a_open' },
        { id: 'lock-b', name: 'Lock B', visualPrompt: 'lock B', distanceHint: 'midground', setsFlag: 'wing_b_open' },
      ],
      neural: {
        causalRules: [],
        bakedSplat: makeDummySplat({
          hotspotAnchors: {
            'lock-a': {
              position: [0, 1, -2],
              rpgTrigger: { verb: 'use', consumesItems: ['gate-key'] },
            },
            'lock-b': {
              position: [1, 1, -2],
              rpgTrigger: { verb: 'use', consumesItems: ['gate-key'] },
            },
          },
        }),
      },
    });
    const contAudit = auditTownReachability(
      makeLivingProject(
        [contRoom, makeRoom('r1', 'Wing A'), makeRoom('r2', 'Wing B')],
        [
          {
            id: 'r0--r1',
            fromRoomId: 'r0',
            toRoomId: 'r1',
            bidirectional: true,
            kind: 'door',
            visualPortalPrompt: 'door A',
            transitionLabel: 'Wing A',
            requiresFlag: 'wing_a_open',
          },
          {
            id: 'r0--r2',
            fromRoomId: 'r0',
            toRoomId: 'r2',
            bidirectional: true,
            kind: 'door',
            visualPortalPrompt: 'door B',
            transitionLabel: 'Wing B',
            requiresFlag: 'wing_b_open',
          },
        ],
        {
          startingInventory: ['gate-key'],
          items: [{ id: 'gate-key', name: 'Gate Key' }],
        },
      ),
    );
    expect(contAudit.solvable).toBe(false);
    expect(
      contAudit.findings.some(
        (f) => f.code === 'SHARED_CONSUMABLE_CONTENTION' && f.severity === 'error' && f.itemId === 'gate-key',
      ),
    ).toBe(true);

    // 3. Repeatable barter-swap stock + usable item setsFlag pass with zero false errors
    const barterRoom = makeRoom('r0', 'Market', {
      occupants: [
        {
          id: 'peddler',
          name: 'Torch Peddler',
          role: 'merchant',
          appearancePrompt: 'lantern vendor',
          waitForTrigger: true,
          dialogueId: 'peddler-shop',
        },
      ],
      interactables: [
        { id: 'sconces', name: 'Twin Sconces', visualPrompt: 'sconces', distanceHint: 'midground', setsFlag: 'sconces_lit' },
      ],
      neural: {
        causalRules: [],
        bakedSplat: makeDummySplat({
          hotspotAnchors: {
            sconces: {
              position: [0, 1, -2],
              rpgTrigger: { verb: 'use', requiresItems: ['torch', 'torch'] },
            },
          },
        }),
      },
    });
    const barterAudit = auditTownReachability(
      makeLivingProject(
        [barterRoom, makeRoom('r1', 'Crypt')],
        [
          {
            id: 'r0--r1',
            fromRoomId: 'r0',
            toRoomId: 'r1',
            bidirectional: true,
            kind: 'archway',
            visualPortalPrompt: 'lit crypt arch',
            transitionLabel: 'Enter Crypt',
            requiresFlag: 'brazier_lit',
          },
        ],
        {
          items: [
            { id: 'coin', name: 'Coin', initialSupply: 'inf' },
            { id: 'torch', name: 'Torch' },
            {
              id: 'oil-flask',
              name: 'Oil Flask',
              initialSupply: 1,
              usable: { useText: 'You pour oil into the brazier.', setsFlag: 'brazier_lit', consumeOnUse: true },
            },
          ],
          dialogues: [
            {
              id: 'peddler-shop',
              speakers: ['peddler'],
              entryNodeId: 'root',
              nodes: {
                root: {
                  id: 'root',
                  text: 'Need torches?',
                  choices: [
                    {
                      id: 'buy-torch',
                      text: 'Buy Torch',
                      nextNodeId: 'root',
                      effects: [
                        {
                          type: 'barter-swap',
                          params: { takeItemId: 'coin', takeCount: 1, giveItemId: 'torch', giveCount: 1 },
                        },
                      ],
                    },
                  ],
                },
              },
            },
          ],
        },
      ),
    );
    expect(barterAudit.solvable).toBe(true);
    expect(barterAudit.reachableRoomIds).toEqual(['r0', 'r1']);
    expect(barterAudit.findings.some((f) => f.severity === 'error')).toBe(false);
  });

  it('[a417f5cf] catches negated startingFlags, non-dialogue flag conflicts, and slain-hostile dialogue traps', () => {
    // 1. Negated startingFlag blocks progression until a reachable clear-flag effect clears it
    const makeCurseTown = (hasClearer: boolean) => {
      const r0 = makeRoom('r0', 'Chapel', {
        occupants: [
          {
            id: 'priest',
            name: 'Priest',
            role: 'npc',
            appearancePrompt: 'robed priest',
            waitForTrigger: true,
            dialogueId: 'priest-dlg',
          },
        ],
      });
      const r1 = makeRoom('r1', 'Sanctuary');
      return makeLivingProject(
        [r0, r1],
        [
          {
            id: 'r0--r1',
            fromRoomId: 'r0',
            toRoomId: 'r1',
            bidirectional: true,
            kind: 'door',
            visualPortalPrompt: 'sanctuary door',
            transitionLabel: 'Enter Sanctuary',
            requiresFlag: 'blessed_entry',
          },
        ],
        {
          startingFlags: ['curse_active'],
          dialogues: [
            {
              id: 'priest-dlg',
              speakers: ['priest'],
              entryNodeId: 'root',
              nodes: {
                root: {
                  id: 'root',
                  text: 'Speak.',
                  choices: [
                    ...(hasClearer
                      ? [
                          {
                            id: 'cleanse',
                            text: 'Cleanse Curse',
                            nextNodeId: 'root',
                            effects: [{ type: 'clear-flag' as const, params: { flag: 'curse_active' } }],
                          },
                        ]
                      : []),
                    {
                      id: 'bless',
                      text: 'Receive Blessing',
                      nextNodeId: 'root',
                      condition: { type: 'not-flag', params: { flag: 'curse_active' } },
                      effects: [{ type: 'set-flag', params: { flag: 'blessed_entry' } }],
                    },
                  ],
                },
              },
            },
          ],
        },
      );
    };

    const blockedCurse = auditTownReachability(makeCurseTown(false));
    expect(blockedCurse.solvable).toBe(false);
    expect(blockedCurse.reachableRoomIds).toEqual(['r0']);

    const clearedCurse = auditTownReachability(makeCurseTown(true));
    expect(clearedCurse.solvable).toBe(true);
    expect(clearedCurse.reachableRoomIds).toEqual(['r0', 'r1']);

    // 2. Non-dialogue flag conflict: mandatory interactable sets alarm_raised while later gate needs not-flag alarm_raised
    const conflictRoom0 = makeRoom('r0', 'Courtyard', {
      interactables: [
        {
          id: 'loud-bell',
          name: 'Bell Pull',
          visualPrompt: 'bell rope',
          distanceHint: 'midground',
          setsFlag: 'alarm_raised',
        },
      ],
    });
    const conflictRoom1 = makeRoom('r1', 'Keep', {
      occupants: [
        {
          id: 'sentry',
          name: 'Sentry',
          role: 'npc',
          appearancePrompt: 'watchman',
          waitForTrigger: true,
          dialogueId: 'sentry-dlg',
        },
      ],
    });
    const conflictAudit = auditTownReachability(
      makeLivingProject(
        [conflictRoom0, conflictRoom1, makeRoom('r2', 'Treasury')],
        [
          {
            id: 'r0--r1',
            fromRoomId: 'r0',
            toRoomId: 'r1',
            bidirectional: true,
            kind: 'gate',
            visualPortalPrompt: 'keep gate',
            transitionLabel: 'Enter Keep',
            requiresFlag: 'alarm_raised',
          },
          {
            id: 'r1--r2',
            fromRoomId: 'r1',
            toRoomId: 'r2',
            bidirectional: true,
            kind: 'door',
            visualPortalPrompt: 'treasury door',
            transitionLabel: 'Enter Treasury',
            requiresFlag: 'quiet_pass',
          },
        ],
        {
          dialogues: [
            {
              id: 'sentry-dlg',
              speakers: ['sentry'],
              entryNodeId: 'root',
              nodes: {
                root: {
                  id: 'root',
                  text: 'Halt.',
                  choices: [
                    {
                      id: 'slip-past',
                      text: 'Slip Past Quietly',
                      nextNodeId: 'root',
                      condition: { type: 'not-flag', params: { flag: 'alarm_raised' } },
                      effects: [{ type: 'set-flag', params: { flag: 'quiet_pass' } }],
                    },
                  ],
                },
              },
            },
          ],
        },
      ),
    );
    expect(conflictAudit.solvable).toBe(false);
    expect(
      conflictAudit.findings.some(
        (f) => f.code === 'CONJUNCTIVE_MUTEX_SOFTLOCK' && f.roomId === 'r2',
      ),
    ).toBe(true);

    // 3. Slain hostile dialogue blocking: dialogue requires defeating the hostile speaker with no pacify path
    const slainRoom0 = makeRoom('r0', 'Arena', {
      occupants: [
        {
          id: 'captain',
          name: 'Iron Captain',
          role: 'hostile',
          appearancePrompt: 'armored captain',
          waitForTrigger: true,
          combatStats: { maxHp: 12, maxStamina: 6, might: 3, agility: 3, will: 3 },
          defeatSetsFlag: 'captain_slain',
          dialogueId: 'captain-dlg',
        },
      ],
    });
    const slainAudit = auditTownReachability(
      makeLivingProject(
        [slainRoom0, makeRoom('r1', 'Trophy Room')],
        [
          {
            id: 'r0--r1',
            fromRoomId: 'r0',
            toRoomId: 'r1',
            bidirectional: true,
            kind: 'door',
            visualPortalPrompt: 'trophy door',
            transitionLabel: 'Enter Trophy Room',
            requiresFlag: 'captain_confession',
          },
        ],
        {
          playerCombatStats: { maxHp: 25, maxStamina: 8, might: 6, agility: 5, will: 4 },
          dialogues: [
            {
              id: 'captain-dlg',
              speakers: ['captain'],
              entryNodeId: 'root',
              nodes: {
                root: {
                  id: 'root',
                  text: 'Yield!',
                  choices: [
                    {
                      id: 'after-death',
                      text: 'Demand secret after slaying',
                      nextNodeId: 'root',
                      condition: { type: 'has-flag', params: { flag: 'defeated:captain' } },
                      effects: [{ type: 'set-flag', params: { flag: 'captain_confession' } }],
                    },
                  ],
                },
              },
            },
          ],
        },
      ),
    );
    expect(slainAudit.solvable).toBe(false);
    expect(slainAudit.reachableRoomIds).toEqual(['r0']);
  });

  it('[2b47ad7d] Pass 4 flags irreversible prop sealing soft-locks on WalkGrid without false positives on reversible or non-blocking props', () => {
    const buildSealingHallway = (
      widthCells: number,
      propX: number,
      propMachine: NonNullable<
        NonNullable<RoomNode['neural']['bakedSplat']>['hotspotAnchors']
      >[string]['propMachine'],
    ) => {
      const heightCells = 40;
      const cells = new Uint16Array(widthCells * heightCells);
      cells.fill(0);
      const rleBase64 = encodeWalkGridRle(cells);
      return makeRoom('hall', 'Portcullis Hall', {
        interactables: [
          {
            id: 'portcullis',
            name: 'Iron Portcullis',
            visualPrompt: 'heavy iron gate',
            distanceHint: 'midground',
          },
        ],
        neural: {
          causalRules: [],
          bakedSplat: makeDummySplat({
            spawnPose: { position: [0.5, 1.65, 0.5], yawDeg: 0, moveRadiusMeters: 6 },
            portalAnchors: {
              'hall--vault': {
                position: [0.5, 1.4, 3.5],
                triggerRadiusMeters: 0.6,
                walkThroughEnabled: true,
              },
            },
            hotspotAnchors: {
              portcullis: {
                position: [propX, 0, 2.0],
                propMachine,
              },
            },
            walkGrid: {
              version: 1,
              cellSizeMeters: 0.1,
              width: widthCells,
              height: heightCells,
              originX: 0,
              originY: 0,
              originZ: 0,
              heightStepMeters: 0.002,
              rleBase64,
              sourceTransformHash: '0'.repeat(16),
              reachableCellCount: widthCells * heightCells,
            },
          }),
        },
      });
    };

    const vaultExit = {
      id: 'hall--vault',
      fromRoomId: 'hall',
      toRoomId: 'vault',
      bidirectional: true,
      kind: 'gate' as const,
      visualPortalPrompt: 'vault arch',
      transitionLabel: 'Enter Vault',
    };

    // 1. Starts open (non-blocking), one-way transition to solid sealed state blocks 1.0 m hallway -> soft-lock error
    const sealedHall = buildSealingHallway(10, 0.5, {
      initialState: 'open',
      states: [
        { id: 'open', visible: true, collisionRadiusMeters: 0 },
        { id: 'sealed', visible: true, collisionRadiusMeters: 0.45 },
      ],
      transitions: [
        { id: 'drop-gate', fromState: 'open', toState: 'sealed', actionLabel: 'Drop Portcullis' },
      ],
    });
    const sealedAudit = auditTownReachability(
      makeLivingProject([sealedHall, makeRoom('vault', 'Vault')], [vaultExit]),
    );
    expect(sealedAudit.solvable).toBe(false);
    expect(
      sealedAudit.findings.some(
        (f) =>
          f.code === 'PROP_IRREVERSIBLE_CRITICAL_SINK' &&
          f.severity === 'error' &&
          f.roomId === 'hall' &&
          f.interactableId === 'portcullis' &&
          f.stateId === 'sealed',
      ),
    ).toBe(true);

    // 2. Non-retryable skill-check failure sealing into a solid sink -> also caught
    const failSealHall = buildSealingHallway(10, 0.5, {
      initialState: 'open',
      states: [
        { id: 'open', visible: true, collisionRadiusMeters: 0 },
        { id: 'jammed', visible: true, collisionRadiusMeters: 0.45 },
      ],
      transitions: [
        {
          id: 'jam-check',
          fromState: 'open',
          toState: 'open',
          actionLabel: 'Brace Gate',
          skillCheck: {
            expression: '1d20',
            dc: 14,
            retryable: false,
            toStateOnFail: 'jammed',
          },
        },
      ],
    });
    const failSealAudit = auditTownReachability(
      makeLivingProject([failSealHall, makeRoom('vault', 'Vault')], [vaultExit]),
    );
    expect(failSealAudit.solvable).toBe(false);
    expect(
      failSealAudit.findings.some(
        (f) =>
          f.code === 'PROP_IRREVERSIBLE_CRITICAL_SINK' &&
          f.interactableId === 'portcullis' &&
          f.stateId === 'jammed',
      ),
    ).toBe(true);

    // 3. Counter-case: reversible portcullis (open <-> sealed) -> solvable, no PROP_IRREVERSIBLE_CRITICAL_SINK
    const reversibleHall = buildSealingHallway(10, 0.5, {
      initialState: 'open',
      states: [
        { id: 'open', visible: true, collisionRadiusMeters: 0 },
        { id: 'sealed', visible: true, collisionRadiusMeters: 0.45 },
      ],
      transitions: [
        { id: 'drop-gate', fromState: 'open', toState: 'sealed', actionLabel: 'Drop Portcullis' },
        { id: 'raise-gate', fromState: 'sealed', toState: 'open', actionLabel: 'Raise Portcullis' },
      ],
    });
    const reversibleAudit = auditTownReachability(
      makeLivingProject([reversibleHall, makeRoom('vault', 'Vault')], [vaultExit]),
    );
    expect(reversibleAudit.solvable).toBe(true);
    expect(reversibleAudit.findings.some((f) => f.code === 'PROP_IRREVERSIBLE_CRITICAL_SINK')).toBe(false);

    // 4. Counter-case: irreversible solid prop in a wide 2.4 m room that leaves WalkGrid pathing clear -> solvable, no error
    const sidePropHall = buildSealingHallway(24, 0.2, {
      initialState: 'open',
      states: [
        { id: 'open', visible: true, collisionRadiusMeters: 0 },
        { id: 'fallen', visible: true, collisionRadiusMeters: 0.35 },
      ],
      transitions: [
        { id: 'tip-crate', fromState: 'open', toState: 'fallen', actionLabel: 'Tip Crate' },
      ],
    });
    const sidePropAudit = auditTownReachability(
      makeLivingProject([sidePropHall, makeRoom('vault', 'Vault')], [vaultExit]),
    );
    expect(sidePropAudit.solvable).toBe(true);
    expect(sidePropAudit.findings.some((f) => f.code === 'PROP_IRREVERSIBLE_CRITICAL_SINK')).toBe(false);
  });
});
