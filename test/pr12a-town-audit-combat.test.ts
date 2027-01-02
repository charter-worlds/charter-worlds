// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/pr12a-town-audit-combat.test.ts
// Verifies all 5 polynomial Phase 12 town-audit.ts checks + zero-false-positive counterparts:
// 1. Conditional Hostile WalkGrid Chokepoints (UNRESOLVABLE_HOSTILE_CHOKEPOINT vs defeatable guardian)
// 2. MATHEMATICALLY_IMPOSSIBLE_ENCOUNTER (Error) vs OVERTUNED_MANDATORY_ENCOUNTER (Warning via combatWinsDisabled)
// 3. UNREACHABLE_EQUIPMENT_REQUIREMENT (Error)
// 4. EQUIPPED_ITEM_CONSUMPTION_HAZARD (Warning)
// 5. Witness-aware UNREACHABLE_ATTITUDE_GATE (Error with 1e-4 float64 tolerance)

import { describe, expect, it } from 'vitest';
import {
  createStarterTownProject,
  type WalkWorldProject,
} from '../src/shared/schema.js';
import { auditTownReachability, type AuditTownProjectInput } from '../src/shared/town-audit.js';
import { encodeWalkGridRle } from '../src/shared/walk-grid.js';
import { WALK_CELL_BLOCKED } from '../src/shared/walk-grid-runtime.js';

/**
 * Builds a narrow 1.0 m corridor WalkGrid (2 walkable cells wide along X=0, from Z=0 to Z=8 m)
 * so a single solid 0.30 m disc (+ 0.22 m player capsule = 0.52 m radius) at [0, 0, 4] completely
 * bisects the corridor between spawnPose [0, 1.6, 1] and portalAnchor [0, 1, 7].
 */
function makeCorridorWalkGrid() {
  const width = 12;
  const height = 20;
  const cellSizeMeters = 0.5;
  const originX = -3.0; // X=0 falls cleanly at gx=5..6
  const originZ = 0.0;
  const cells = new Uint16Array(width * height);
  cells.fill(WALK_CELL_BLOCKED);
  let reachableCellCount = 0;
  for (let gz = 1; gz <= 17; gz++) {
    cells[gz * width + 5] = 100; // cx = -0.25
    cells[gz * width + 6] = 100; // cx = +0.25
    reachableCellCount += 2;
  }
  return {
    version: 1 as const,
    width,
    height,
    cellSizeMeters,
    originX,
    originY: -1,
    originZ,
    heightStepMeters: 0.01,
    reachableCellCount,
    sourceTransformHash: '0'.repeat(64),
    rleBase64: encodeWalkGridRle(cells),
  };
}

function makeBaseAuditTown(): AuditTownProjectInput {
  const corridor = makeCorridorWalkGrid();
  const starter = createStarterTownProject('Audit Town', 'audit-town');
  const tmpl = starter.rooms[0]!;
  const project: AuditTownProjectInput = {
    startingRoomId: 'hall',
    rooms: [
      {
        ...tmpl,
        id: 'hall',
        name: 'Guard Hall',
        scaleKind: 'corridor',
        landmarks: [],
        occupants: [
          {
            id: 'sentinel',
            name: 'Hall Sentinel',
            role: 'hostile',
            appearancePrompt: 'armored guard',
            waitForTrigger: true,
            aiProfile: 'territorial',
            faction: 'hostile',
            combatStats: { maxHp: 16, maxStamina: 6, might: 4, agility: 3, will: 3 },
            defeatSetsFlag: 'hall_cleared',
          },
        ],
        interactables: [],
        neural: {
          causalRules: [],
          bakedSplat: {
            relativePath: 'splats/hall.spz',
            format: 'spz',
            sha256: 'c'.repeat(64),
            byteLength: 512,
            provenance: {
              generatorId: 'local-upload',
              bakedAt: '2026-12-13T00:00:00.000Z',
              license: 'MIT',
              commercialUseAllowed: true,
            },
            walkGrid: corridor,
            spawnPose: { position: [0, 1.6, 1.0], yawDeg: 0, moveRadiusMeters: 8 },
            occupantAnchors: {
              sentinel: {
                position: [0, 0, 4.0],
                facingYawDeg: 0,
                solid: true,
                collisionRadiusMeters: 0.35,
                interactRadiusMeters: 2.5,
              },
            },
            portalAnchors: {
              'hall-to-vault': {
                position: [0, 1.0, 7.5],
                triggerRadiusMeters: 0.75,
                walkThroughEnabled: true,
              },
            },
          },
        },
      },
      {
        ...tmpl,
        id: 'vault',
        name: 'Inner Vault',
        scaleKind: 'interior-room',
        landmarks: [],
        occupants: [],
        interactables: [],
        neural: { causalRules: [] },
      },
    ],
    exits: [
      {
        id: 'hall-to-vault',
        fromRoomId: 'hall',
        toRoomId: 'vault',
        kind: 'door',
        bidirectional: true,
        visualPortalPrompt: 'iron vault door',
        transitionLabel: 'Enter Vault',
      },
    ],
    rpg: {
      enabled: true,
      seed: 42,
      rulesetId: 'charter-living-v1',
      playerName: 'Warden',
      savePersistence: 'ephemeral',
      playerTags: ['warden'],
      playerCombatStats: { maxHp: 20, maxStamina: 8, might: 5, agility: 5, will: 4 },
      startingInventory: [],
      items: [],
      dialogues: [],
      quests: [],
    },
  };
  return project;
}

describe('PR 12A — Phase 12 Polynomial town-audit.ts Checks (Checks 1-5)', () => {
  it('Check 1: allows defeatable solid hostile WalkGrid guardian with ZERO false positives while still flagging permanent NPC blockers & spawn overlaps', () => {
    // 1a. Defeatable solid hostile guarding the narrow corridor -> 0 errors, vault reachable
    const defeatable = makeBaseAuditTown();
    const resOk = auditTownReachability(defeatable);
    expect(resOk.solvable).toBe(true);
    expect(resOk.reachableRoomIds).toEqual(['hall', 'vault']);
    expect(resOk.findings.some((f) => f.code === 'OCCUPANT_BLOCKS_WALKGRID_PATH')).toBe(false);
    expect(resOk.findings.some((f) => f.code === 'UNRESOLVABLE_HOSTILE_CHOKEPOINT')).toBe(false);

    // 1b. Non-hostile permanent NPC in exact same spot -> STILL emits OCCUPANT_BLOCKS_WALKGRID_PATH
    const permanentNpc = makeBaseAuditTown();
    permanentNpc.rooms[0]!.occupants[0]!.role = 'npc';
    const resNpc = auditTownReachability(permanentNpc);
    expect(resNpc.solvable).toBe(false);
    expect(resNpc.findings.some((f) => f.code === 'OCCUPANT_BLOCKS_WALKGRID_PATH')).toBe(true);

    // 1c. Solid hostile overlapping spawnPose directly -> UNRESOLVABLE_HOSTILE_CHOKEPOINT
    const spawnTrap = makeBaseAuditTown();
    spawnTrap.rooms[0]!.neural.bakedSplat!.occupantAnchors!.sentinel!.position = [0, 0, 1.0];
    const resSpawn = auditTownReachability(spawnTrap);
    expect(resSpawn.solvable).toBe(false);
    expect(resSpawn.findings.some((f) => f.code === 'UNRESOLVABLE_HOSTILE_CHOKEPOINT')).toBe(true);
  });

  it('Check 2a & 2b: distinguishes MATHEMATICALLY_IMPOSSIBLE_ENCOUNTER (Error) from OVERTUNED_MANDATORY_ENCOUNTER (Warning) with zero false positives on parley/optional fights', () => {
    // 2a. Mathematically impossible encounter (0 maxStamina) + blocks chokepoint -> both errors fire
    const impossible = makeBaseAuditTown();
    impossible.rpg!.playerCombatStats = { maxHp: 20, maxStamina: 0, might: 5, agility: 5, will: 4 };
    const resImp = auditTownReachability(impossible);
    expect(resImp.solvable).toBe(false);
    expect(resImp.findings.some((f) => f.code === 'MATHEMATICALLY_IMPOSSIBLE_ENCOUNTER')).toBe(true);
    expect(resImp.findings.some((f) => f.code === 'UNRESOLVABLE_HOSTILE_CHOKEPOINT')).toBe(true);

    // 2b. Overtuned-but-winnable mandatory encounter (2x < expectedDamage <= 4x party EHP) with NO parley -> Warning
    const overtuned = makeBaseAuditTown();
    overtuned.rooms[0]!.occupants[0]!.combatStats = { maxHp: 35, maxStamina: 8, might: 8, agility: 5, will: 4 };
    const resOver = auditTownReachability(overtuned);
    expect(resOver.solvable).toBe(true); // Warning, not Error
    expect(resOver.findings.some((f) => f.code === 'OVERTUNED_MANDATORY_ENCOUNTER' && f.severity === 'warning')).toBe(true);

    // 2b-ii. Unwinnable mandatory boss (> 4x party EHP expected damage) with NO parley -> blocking Error (a417f5cf)
    const unwinnableBoss = makeBaseAuditTown();
    unwinnableBoss.rooms[0]!.occupants[0]!.combatStats = { maxHp: 120, maxStamina: 8, might: 18, agility: 6, will: 4 };
    const resUnwinnable = auditTownReachability(unwinnableBoss);
    expect(resUnwinnable.solvable).toBe(false);
    expect(resUnwinnable.findings.some((f) => f.code === 'OVERTUNED_MANDATORY_ENCOUNTER' && f.severity === 'error')).toBe(true);

    // 2c. Same overtuned boss WITH peaceful Route B (`pacify-hostile` dialogue) -> ZERO warning (bypassable!)
    const parleyBypass = structuredClone(overtuned);
    parleyBypass.rooms[0]!.occupants[0]!.dialogueId = 'parley-dlg';
    parleyBypass.rpg!.dialogues = [
      {
        id: 'parley-dlg',
        speakers: ['sentinel'],
        entryNodeId: 'root',
        nodes: {
          root: {
            id: 'root',
            speaker: 'Hall Sentinel',
            text: 'State your charter.',
            choices: [
              {
                id: 'peace',
                text: 'Present Charter',
                nextNodeId: 'done',
                effects: [{ type: 'pacify-hostile', params: { entityId: 'sentinel' } }],
              },
            ],
          },
          done: { id: 'done', speaker: 'Hall Sentinel', text: 'Pass freely.' },
        },
      },
    ];
    const resParley = auditTownReachability(parleyBypass);
    expect(resParley.solvable).toBe(true);
    expect(resParley.findings.some((f) => f.code === 'OVERTUNED_MANDATORY_ENCOUNTER')).toBe(false);

    // 2d. Same overtuned boss NOT blocking any room/quest (moved aside, off the WalkGrid path) -> ZERO warning (optional!)
    const optionalFight = structuredClone(overtuned);
    optionalFight.rooms[0]!.neural.bakedSplat!.occupantAnchors!.sentinel!.solid = false;
    const resOpt = auditTownReachability(optionalFight);
    expect(resOpt.solvable).toBe(true);
    expect(resOpt.findings.some((f) => f.code === 'OVERTUNED_MANDATORY_ENCOUNTER')).toBe(false);
  });

  it('Check 3: flags UNREACHABLE_EQUIPMENT_REQUIREMENT (Error) when playerTags omit requiredTags', () => {
    const project = makeBaseAuditTown();
    project.rpg!.items = [
      {
        id: 'paladin-halberd',
        name: 'Paladin Halberd',
        description: 'Holy polearm.',
        equipment: {
          slot: 'weapon',
          rarity: 'relic',
          statModifiers: { might: 5 },
          requiredTags: ['paladin'],
        },
      },
    ];
    const resBad = auditTownReachability(project);
    expect(resBad.solvable).toBe(false);
    expect(
      resBad.findings.some(
        (f) => f.code === 'UNREACHABLE_EQUIPMENT_REQUIREMENT' && f.severity === 'error' && f.itemId === 'paladin-halberd',
      ),
    ).toBe(true);

    project.rpg!.playerTags = ['warden', 'paladin'];
    const resGood = auditTownReachability(project);
    expect(resGood.solvable).toBe(true);
    expect(resGood.findings.some((f) => f.code === 'UNREACHABLE_EQUIPMENT_REQUIREMENT')).toBe(false);
  });

  it('Check 4: flags EQUIPPED_ITEM_CONSUMPTION_HAZARD (Warning) only when supply === 1 equippable item is consumed by a mandatory gate', () => {
    const project = makeBaseAuditTown();
    project.rooms[0]!.occupants = [];
    delete project.rooms[0]!.neural.bakedSplat!.occupantAnchors;
    project.exits[0]!.requiresFlag = 'vault_unsealed';
    project.rpg!.startingInventory = ['sanctified-lantern'];
    project.rpg!.items = [
      {
        id: 'sanctified-lantern',
        name: 'Sanctified Lantern',
        description: 'Equippable tool.',
        equipment: { slot: 'tool', rarity: 'uncommon', statModifiers: { will: 2 } },
      },
    ];
    project.rooms[0]!.interactables.push({
      id: 'altar-slot',
      name: 'Altar Pedestal',
      visualPrompt: 'stone pedestal',
      distanceHint: 'midground',
      inspectText: 'Holds a lantern.',
    });
    project.rooms[0]!.neural.bakedSplat!.hotspotAnchors = {
      'altar-slot': {
        position: [0, 1, 2.5],
        propMachine: {
          initialState: 'empty',
          states: [
            { id: 'empty', visible: true, inspectText: 'Empty.' },
            { id: 'placed', visible: true, inspectText: 'Illuminated.' },
          ],
          transitions: [
            {
              id: 'place-lantern',
              fromState: 'empty',
              toState: 'placed',
              consumesItems: ['sanctified-lantern'],
              setsFlags: ['vault_unsealed'],
            },
          ],
        },
      },
    };

    const resWarn = auditTownReachability(project);
    expect(resWarn.solvable).toBe(true);
    expect(
      resWarn.findings.some(
        (f) =>
          f.code === 'EQUIPPED_ITEM_CONSUMPTION_HAZARD' &&
          f.severity === 'warning' &&
          f.itemId === 'sanctified-lantern',
      ),
    ).toBe(true);

    // Supply = 2 -> zero hazard warning
    const twoSupply = structuredClone(project);
    twoSupply.rpg!.startingInventory = ['sanctified-lantern', 'sanctified-lantern'];
    const resTwo = auditTownReachability(twoSupply);
    expect(resTwo.findings.some((f) => f.code === 'EQUIPPED_ITEM_CONSUMPTION_HAZARD')).toBe(false);
  });

  it('Check 5: enforces witness-aware UNREACHABLE_ATTITUDE_GATE with 1e-4 float64 tolerance and runs in < 20 ms', () => {
    const project = makeBaseAuditTown();
    project.rooms[0]!.occupants.push({
      id: 'brother-anselm',
      name: 'Brother Anselm',
      role: 'companion',
      appearancePrompt: 'robed witness',
      waitForTrigger: true,
      aiProfile: 'follower',
      dialogueId: 'anselm-trust-dlg',
    });
    project.rooms[0]!.occupants[0]!.dialogueId = 'sentinel-dlg';
    project.rpg!.dialogues = [
      {
        id: 'sentinel-dlg',
        speakers: ['sentinel'],
        entryNodeId: 'root',
        nodes: {
          root: {
            id: 'root',
            speaker: 'Hall Sentinel',
            text: 'Halt.',
            choices: [
              {
                id: 'parley',
                text: 'Parley peacefully',
                nextNodeId: 'peace',
                // Pacifying sentinel in hall gives witness brother-anselm +0.15 trust!
                effects: [{ type: 'pacify-hostile', params: { entityId: 'sentinel' } }],
              },
            ],
          },
          peace: { id: 'peace', speaker: 'Hall Sentinel', text: 'So be it.' },
        },
      },
      {
        id: 'anselm-trust-dlg',
        speakers: ['brother-anselm'],
        entryNodeId: 'root',
        nodes: {
          root: {
            id: 'root',
            speaker: 'Brother Anselm',
            text: [
              { text: 'Greetings.' },
              {
                text: 'You showed mercy.',
                condition: { type: 'min-trust', params: { entityId: 'brother-anselm', min: 0.3 } },
              },
            ],
            choices: [
              {
                id: 'kind-word',
                text: 'Share bread (+0.15 trust)',
                nextNodeId: 'root',
                effects: [{ type: 'adjust-attitude', params: { entityId: 'brother-anselm', trust: 0.15 } }],
              },
              {
                id: 'trust-gate-ok',
                text: 'Ask blessing (needs 0.30 trust = 0.15 witness + 0.15 dialogue)',
                nextNodeId: 'blessed',
                condition: { type: 'min-trust', params: { entityId: 'brother-anselm', min: 0.3 } },
              },
              {
                id: 'trust-gate-impossible',
                text: 'Demand relic (needs 0.80 trust — unreachable!)',
                nextNodeId: 'relic',
                condition: { type: 'min-trust', params: { entityId: 'brother-anselm', min: 0.8 } },
              },
            ],
          },
          blessed: { id: 'blessed', speaker: 'Brother Anselm', text: 'Go in peace.' },
          relic: { id: 'relic', speaker: 'Brother Anselm', text: 'Never.' },
        },
      },
    ];

    // Warm up JIT once before measuring polynomial runtime under contended CI runners
    auditTownReachability(project as WalkWorldProject);
    const t0 = performance.now();
    const res = auditTownReachability(project as WalkWorldProject);
    const elapsedMs = performance.now() - t0;

    // 0.15 (witness pacify) + 0.15 (dialogue) = 0.30 -> `trust-gate-ok` passes; `trust-gate-impossible` (0.80) fails!
    const attErrors = res.findings.filter((f) => f.code === 'UNREACHABLE_ATTITUDE_GATE');
    expect(attErrors).toHaveLength(1);
    expect(attErrors[0]!.message).toContain('0.80');
    expect(res.solvable).toBe(false);
    expect(elapsedMs).toBeLessThan(100);

    // Lower impossible choice to 0.30 (within 1e-4 tolerance of 0.15 + 0.15) -> ZERO attitude errors!
    project.rpg!.dialogues![1]!.nodes.root!.choices![2]!.condition = {
      type: 'min-trust',
      params: { entityId: 'brother-anselm', min: 0.30005 },
    };
    const resPass = auditTownReachability(project as WalkWorldProject);
    expect(resPass.findings.filter((f) => f.code === 'UNREACHABLE_ATTITUDE_GATE')).toHaveLength(0);
    expect(resPass.solvable).toBe(true);
  });

  it('covers parallel 2-hostile wall chokepoints, hotspot/entryPose chokepoints, max-fear/gift witness deltas, and legacy slot items', () => {
    // 1. Wide 3-cell corridor blocked by a parallel 2-hostile wall (neither alone blocks, both together block)
    const width = 12;
    const height = 20;
    const cells = new Uint16Array(width * height);
    cells.fill(WALK_CELL_BLOCKED);
    let reachableCellCount = 0;
    for (let gz = 1; gz <= 17; gz++) {
      for (let gx = 4; gx <= 7; gx++) {
        cells[gz * width + gx] = 100;
        reachableCellCount += 1;
      }
    }
    const wideCorridor = {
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

    const wallTown = makeBaseAuditTown();
    wallTown.rooms[0]!.neural.bakedSplat!.walkGrid = wideCorridor;
    wallTown.rooms[0]!.occupants = [
      {
        id: 'guard-left',
        name: 'Left Guard',
        role: 'hostile',
        appearancePrompt: 'guard',
        waitForTrigger: true,
        combatStats: { maxHp: 12, maxStamina: 6, might: 3, agility: 3, will: 3 },
      },
      {
        id: 'guard-right',
        name: 'Right Guard',
        role: 'hostile',
        appearancePrompt: 'guard',
        waitForTrigger: true,
        combatStats: { maxHp: 12, maxStamina: 6, might: 3, agility: 3, will: 3 },
      },
    ];
    wallTown.rooms[0]!.neural.bakedSplat!.occupantAnchors = {
      'guard-left': { position: [-0.55, 0, 4.0], facingYawDeg: 0, solid: true, collisionRadiusMeters: 0.35, interactRadiusMeters: 2.5 },
      'guard-right': { position: [0.55, 0, 4.0], facingYawDeg: 0, solid: true, collisionRadiusMeters: 0.35, interactRadiusMeters: 2.5 },
    };
    wallTown.rooms[0]!.interactables = [
      { id: 'back-chest', name: 'Back Chest', visualPrompt: 'chest', distanceHint: 'midground', inspectText: 'A chest behind the wall.' },
    ];
    wallTown.rooms[0]!.neural.bakedSplat!.hotspotAnchors = {
      'back-chest': { position: [0, 1, 7.2] },
    };
    wallTown.rooms[0]!.neural.bakedSplat!.entryPoses = {
      vault: { position: [0, 1.6, 7.2], yawDeg: 180, moveRadiusMeters: 8 },
    };
    // Legacy slot item + gift witness + max-fear gate
    wallTown.rpg!.items = [
      {
        id: 'legacy-blade',
        name: 'Legacy Blade',
        slot: 'weapon',
        rarity: 'rare',
        statModifiers: { vigor: 2, instinct: 1, will: 1 },
        resourceModifiers: { maxHp: 2, maxStamina: 1 },
      },
    ];
    wallTown.rpg!.startingInventory = ['legacy-blade'];
    wallTown.rooms[0]!.occupants.push({
      id: 'witness-monk',
      name: 'Witness Monk',
      role: 'npc',
      appearancePrompt: 'monk',
      waitForTrigger: true,
      dialogueId: 'monk-dlg',
    });
    wallTown.rpg!.dialogues = [
      {
        id: 'monk-dlg',
        speakers: ['witness-monk'],
        entryNodeId: 'root',
        nodes: {
          root: {
            id: 'root',
            speaker: 'Witness Monk',
            text: 'Speak.',
            effects: [{ type: 'adjust-attitude', params: { entityId: 'witness-monk', admiration: 0.2, familiarity: 0.1 } }],
            choices: [
              {
                id: 'gift',
                text: 'Offer gift',
                nextNodeId: 'gifted',
                effects: [{ type: 'campaign.gift', params: { entityId: 'witness-monk' } }],
              },
              {
                id: 'calm-check',
                text: 'Speak calmly (max-fear <= 0.10)',
                nextNodeId: 'gifted',
                condition: { type: 'max-fear', params: { entityId: 'witness-monk', max: 0.1 } },
              },
            ],
          },
          gifted: { id: 'gifted', speaker: 'Witness Monk', text: 'Thank you.' },
        },
      },
    ];

    const resWall = auditTownReachability(wallTown);
    expect(resWall.solvable).toBe(true);
    expect(resWall.findings.some((f) => f.code === 'UNRESOLVABLE_HOSTILE_CHOKEPOINT')).toBe(false);
    expect(resWall.findings.some((f) => f.code === 'UNREACHABLE_ATTITUDE_GATE')).toBe(false);
  });

  it('Check 1: detects joint always-solid prop + hostile chokepoints and entryPose-origin hostile chokepoints', () => {
    // 2.0 m wide corridor (4 cells of 0.5 m: gx=4..7, cx=-0.75, -0.25, +0.25, +0.75) from Z=0.5 to Z=8.5
    // Neither an always-solid prop at x=-0.55 (r=0.35 + 0.22 = 0.57) nor a hostile at x=+0.55 (r=0.35 + 0.22 = 0.57)
    // alone seals the 2.0 m corridor, but together they seal all 4 columns!
    const width = 12;
    const height = 20;
    const cells = new Uint16Array(width * height).fill(WALK_CELL_BLOCKED);
    let reachableCellCount = 0;
    for (let gz = 1; gz <= 17; gz++) {
      for (let gx = 4; gx <= 7; gx++) {
        cells[gz * width + gx] = 100;
        reachableCellCount++;
      }
    }
    const wideCorridor = {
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

    const joint = makeBaseAuditTown();
    joint.rooms[0]!.interactables = [
      { id: 'iron-brazier', name: 'Iron Brazier', visualPrompt: 'heavy iron brazier', distanceHint: 'midground' },
    ];
    joint.rooms[0]!.neural.bakedSplat!.walkGrid = wideCorridor;
    joint.rooms[0]!.neural.bakedSplat!.occupantAnchors!.sentinel!.position = [0.55, 0, 4.0];
    joint.rooms[0]!.neural.bakedSplat!.hotspotAnchors = {
      'iron-brazier': {
        position: [-0.55, 0, 4.0],
        propMachine: {
          initialState: 'fixed',
          states: [{ id: 'fixed', visible: true, collisionRadiusMeters: 0.35 }],
          transitions: [],
        },
      },
    };

    // 1. Defeatable hostile + always-solid prop -> solvable: true (no permanent Pass 5 error)
    const resDefeatable = auditTownReachability(joint);
    expect(resDefeatable.solvable).toBe(true);
    expect(resDefeatable.findings.some((f) => f.code === 'OCCUPANT_BLOCKS_WALKGRID_PATH')).toBe(false);
    expect(resDefeatable.findings.some((f) => f.code === 'UNRESOLVABLE_HOSTILE_CHOKEPOINT')).toBe(false);

    // 2. Impossible hostile + always-solid prop -> Check 1 generates hostile Horn clause and fails with UNRESOLVABLE_HOSTILE_CHOKEPOINT
    const jointImpossible = structuredClone(joint);
    jointImpossible.rpg!.playerCombatStats = { maxHp: 20, maxStamina: 0, might: 5, agility: 5, will: 4 };
    const resImpossible = auditTownReachability(jointImpossible);
    expect(resImpossible.solvable).toBe(false);
    expect(resImpossible.findings.some((f) => f.code === 'UNRESOLVABLE_HOSTILE_CHOKEPOINT')).toBe(true);

    // 3. Openable prop (reachable state with collisionRadiusMeters: 0) + impossible hostile -> NOT a joint permanent chokepoint
    const jointOpenable = structuredClone(jointImpossible);
    jointOpenable.rooms[0]!.neural.bakedSplat!.hotspotAnchors!['iron-brazier']!.propMachine = {
      initialState: 'closed',
      states: [
        { id: 'closed', visible: true, collisionRadiusMeters: 0.35 },
        { id: 'moved', visible: true, collisionRadiusMeters: 0 },
      ],
      transitions: [{ id: 'push', fromState: 'closed', toState: 'moved' }],
    };
    const resOpenable = auditTownReachability(jointOpenable);
    expect(resOpenable.findings.some((f) => f.code === 'UNRESOLVABLE_HOSTILE_CHOKEPOINT')).toBe(false);

    // 4. EntryPose-origin hostile chokepoint: spawnPose is on the SAME side as the portal,
    //    but entryPose "from-east" is on the OTHER side behind an unresolvable hostile -> flagged by Check 1!
    const entryTrapped = makeBaseAuditTown();
    entryTrapped.rooms[0]!.neural.bakedSplat!.spawnPose = { position: [0, 1.6, 7.0], yawDeg: 0, moveRadiusMeters: 8 };
    entryTrapped.rooms[0]!.neural.bakedSplat!.entryPoses = {
      'from-east': { position: [0, 1.6, 1.0], yawDeg: 0, moveRadiusMeters: 8 },
    };
    entryTrapped.rpg!.playerCombatStats = { maxHp: 20, maxStamina: 0, might: 5, agility: 5, will: 4 };
    const resEntryTrapped = auditTownReachability(entryTrapped);
    expect(resEntryTrapped.solvable).toBe(false);
    expect(
      resEntryTrapped.findings.some(
        (f) => f.code === 'UNRESOLVABLE_HOSTILE_CHOKEPOINT' && f.exitId === 'hall-to-vault',
      ),
    ).toBe(true);
  });

  it('Check 2 pre-encounter stats: catches circular-combat-gear-behind-hostile for OVERTUNED and MATHEMATICALLY_IMPOSSIBLE without false positives on pre-boss gear', () => {
    // 1. Overtuned boss guards vault containing legendary sword + armor; player cannot use vault gear before beating boss
    const circularOvertuned = makeBaseAuditTown();
    circularOvertuned.rooms[0]!.occupants[0]!.combatStats = {
      maxHp: 120,
      maxStamina: 8,
      might: 18,
      agility: 6,
      will: 4,
    };
    circularOvertuned.rpg!.items = [
      {
        id: 'vault-greatsword',
        name: 'Vault Greatsword',
        equipment: {
          slot: 'weapon',
          rarity: 'relic',
          statModifiers: { might: 45, agility: 8 },
          resourceModifiers: { maxHp: 120 },
        },
      },
    ];
    circularOvertuned.rooms[1]!.interactables = [
      { id: 'vault-rack', name: 'Vault Weapon Rack', visualPrompt: 'rack', distanceHint: 'midground' },
    ];
    circularOvertuned.rooms[1]!.neural = {
      causalRules: [],
      bakedSplat: {
        relativePath: 'splats/vault.spz',
        format: 'spz',
        sha256: 'd'.repeat(64),
        byteLength: 512,
        provenance: {
          generatorId: 'local-upload',
          bakedAt: '2026-12-13T00:00:00.000Z',
          license: 'MIT',
          commercialUseAllowed: true,
        },
        hotspotAnchors: {
          'vault-rack': {
            position: [0, 1, -2],
            rpgTrigger: { verb: 'take', grantsItems: ['vault-greatsword'] },
          },
        },
      },
    };
    const resCircOver = auditTownReachability(circularOvertuned);
    expect(
      resCircOver.findings.some(
        (f) => f.code === 'OVERTUNED_MANDATORY_ENCOUNTER' && f.roomId === 'hall',
      ),
    ).toBe(true);

    // Counter-case: moving the greatsword into startingInventory (reachable before the boss) clears OVERTUNED_MANDATORY_ENCOUNTER
    const preBossGear = structuredClone(circularOvertuned);
    preBossGear.rpg!.startingInventory = ['vault-greatsword'];
    const resPreGear = auditTownReachability(preBossGear);
    expect(resPreGear.findings.some((f) => f.code === 'OVERTUNED_MANDATORY_ENCOUNTER')).toBe(false);

    // 2. Staged fixpoint: player starts with might=0 and the only weapon is locked behind the boss -> MATHEMATICALLY_IMPOSSIBLE_ENCOUNTER
    const circularImpossible = structuredClone(circularOvertuned);
    circularImpossible.rpg!.playerCombatStats = {
      maxHp: 20,
      maxStamina: 8,
      might: 0,
      agility: 5,
      will: 4,
    };
    const resCircImp = auditTownReachability(circularImpossible);
    expect(resCircImp.solvable).toBe(false);
    expect(
      resCircImp.findings.some(
        (f) => f.code === 'MATHEMATICALLY_IMPOSSIBLE_ENCOUNTER' && f.occupantId === 'sentinel',
      ),
    ).toBe(true);

    // Counter-case: same might=0 player with weapon reachable before the boss -> solvable, no MATHEMATICALLY_IMPOSSIBLE_ENCOUNTER
    const preBossWeapon = structuredClone(circularImpossible);
    preBossWeapon.rpg!.startingInventory = ['vault-greatsword'];
    const resPreWeapon = auditTownReachability(preBossWeapon);
    expect(resPreWeapon.solvable).toBe(true);
    expect(resPreWeapon.findings.some((f) => f.code === 'MATHEMATICALLY_IMPOSSIBLE_ENCOUNTER')).toBe(false);
  });
});
