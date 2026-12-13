// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/pr12a-combat-cognition-equipment.test.ts
// Comprehensive Phase 12A runtime suite covering:
// - Additive strict EquipmentSpec & OccupantCombatStats schemas + compiler metadata
// - Faction-safe cognition-core override (zero hostile-on-hostile friendly fire)
// - Full combat cluster (>10-turn stamina recovery, sorted-entityId AI break on player.hp <= 0,
//   disengage anti-cheese reset, non-bricking Rewind vs Press On Wounded defeat recovery)
// - 5-slot equipment loadouts, effectiveStat combat flow, maxHp save/load clamp regression,
//   multi-session statusRegistry isolation, and hasItemPossessed vs hasItemSpendable
// - Dual bounded campaign memory (Journal <= 250 monotonic cr_N + NpcMemoryBank <= 128) & 1e-4 attitude quant
// - Defeated/pacified standee unblocking + WalkGrid spatial snap preservation
// - SNAPSHOT_PACK_MISMATCH cross-pack migration (re-equip, relationships, defeated/pacified, followers)
// - fast-check deterministic stateHash serialize/deserialize replay parity

import fc from 'fast-check';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  CAMPAIGN_MEMORY_STATE_KEY,
  CampaignJournal,
  NpcMemoryBank,
  type CampaignMemoryModuleState,
} from '@ai-rpg-engine/campaign-memory';
import { buildRoomStandeeEntries } from '../src/client/splat-renderer.js';
import {
  EquipmentSpecSchema,
  OccupantCombatStatsSchema,
  ProjectRpgConfigSchema,
} from '../src/shared/living-schema.js';
import {
  MAX_CAMPAIGN_JOURNAL_RECORDS,
  MAX_NPC_MEMORY_BANK_ENTRIES,
  compareAttitudeMax,
  compareAttitudeMin,
  cowardlyProfile,
  deriveNpcDisposition,
  factionSafeAggressiveProfile,
  formatEncounterEventSummary,
  quantizeAttitude,
  resolveEntityCombatStat,
  trimCampaignMemoryBounds,
} from '../src/shared/rpg-combat.js';
import { COMBAT_STATES, type CognitionState } from '@ai-rpg-engine/modules';
import type { EntityState, ResolvedEvent, WorldState } from '@ai-rpg-engine/core';
import { compileContentPack } from '../src/shared/rpg-compile.js';
import { CharterRpgSession } from '../src/shared/rpg-session.js';
import {
  createStarterTownProject,
  WalkWorldProjectSchema,
  type WalkWorldProject,
} from '../src/shared/schema.js';
import { encodeWalkGridRle } from '../src/shared/walk-grid.js';
import { WALK_CELL_BLOCKED } from '../src/shared/walk-grid-runtime.js';

function makeFlatWalkGrid(width = 24, height = 24, originX = -6, originZ = -6) {
  const cells = new Uint16Array(width * height);
  cells.fill(100);
  return {
    version: 1 as const,
    width,
    height,
    cellSizeMeters: 0.5,
    originX,
    originY: -1,
    originZ,
    heightStepMeters: 0.01,
    reachableCellCount: width * height,
    sourceTransformHash: '0'.repeat(64),
    rleBase64: encodeWalkGridRle(cells),
  };
}

function makeDummySplat(
  relativePath: string,
  extra: Partial<NonNullable<WalkWorldProject['rooms'][number]['neural']['bakedSplat']>> = {},
) {
  return {
    relativePath,
    format: 'spz' as const,
    byteLength: 1024,
    sha256: 'a'.repeat(64),
    provenance: {
      generatorId: 'local-upload',
      bakedAt: '2026-12-13T00:00:00.000Z',
      license: 'MIT' as const,
      commercialUseAllowed: true,
    },
    ...extra,
  };
}

function makeCombatFixture(): WalkWorldProject {
  const walkGrid = makeFlatWalkGrid();
  const starter = createStarterTownProject('Phase 12A Combat Fixture', 'pr12a-combat-fixture');
  const templateRoom = starter.rooms[0]!;

  const project: WalkWorldProject = {
    ...starter,
    startingRoomId: 'courtyard',
    rooms: [
      {
        ...templateRoom,
        id: 'courtyard',
        name: 'Cloister Courtyard',
        scaleKind: 'courtyard',
        landmarks: [],
        occupants: [
          {
            id: 'brother-anselm',
            name: 'Brother Anselm',
            role: 'companion',
            appearancePrompt: 'robed monk holding a staff',
            waitForTrigger: true,
            aiProfile: 'follower',
            faction: 'player-party',
            combatStats: { maxHp: 14, maxStamina: 6, might: 3, agility: 4, will: 4 },
            dialogueId: 'anselm-dlg',
          },
          {
            id: 'sister-mara',
            name: 'Sister Mara',
            role: 'npc',
            appearancePrompt: 'elder abbess by the cloister lantern',
            waitForTrigger: true,
            aiProfile: 'passive',
            faction: 'abbey',
            dialogueId: 'mara-dlg',
          },
        ],
        interactables: [
          {
            id: 'votive-brazier',
            name: 'Votive Brazier',
            visualPrompt: 'iron brazier',
            distanceHint: 'midground',
            inspectText: 'An unlit brazier waiting for a lantern flame.',
          },
        ],
        neural: {
          causalRules: [],
          bakedSplat: makeDummySplat('splats/courtyard.spz', {
            walkGrid,
            spawnPose: { position: [0, 1.6, 0], yawDeg: 0, moveRadiusMeters: 6 },
            occupantAnchors: {
              'brother-anselm': {
                position: [-2, 0, 1],
                facingYawDeg: 0,
                solid: true,
                collisionRadiusMeters: 0.3,
                interactRadiusMeters: 2.5,
              },
              'sister-mara': {
                position: [2, 0, 1],
                facingYawDeg: 0,
                solid: true,
                collisionRadiusMeters: 0.3,
                interactRadiusMeters: 2.5,
              },
            },
            hotspotAnchors: {
              'votive-brazier': {
                position: [0, 1, -2],
                propMachine: {
                  initialState: 'unlit',
                  states: [
                    { id: 'unlit', visible: true, inspectText: 'Cold ash.' },
                    { id: 'lit', visible: true, inspectText: 'Steady amber flame.' },
                  ],
                  transitions: [
                    {
                      id: 'offer-lantern',
                      fromState: 'unlit',
                      toState: 'lit',
                      actionLabel: 'Sacrifice Lantern Flame',
                      consumesItems: ['sanctified-lantern'],
                      setsFlags: ['brazier_sacrificed'],
                    },
                  ],
                },
              },
            },
          }),
        },
      },
      {
        ...templateRoom,
        id: 'crypt',
        name: 'Crypt Threshold',
        scaleKind: 'interior-room',
        landmarks: [],
        occupants: [
          {
            id: 'sentinel-a',
            name: 'Oathbound Sentinel',
            role: 'hostile',
            appearancePrompt: 'armored stone warden',
            waitForTrigger: true,
            aiProfile: 'aggressive',
            faction: 'hostile',
            combatStats: { maxHp: 14, maxStamina: 6, might: 4, agility: 3, will: 3 },
            defeatSetsFlag: 'crypt_cleared',
            lootItemIds: ['warden-key'],
            dialogueId: 'sentinel-parley',
          },
          {
            id: 'sentinel-b',
            name: 'Ash Acolyte',
            role: 'hostile',
            appearancePrompt: 'cinder-clad acolyte',
            waitForTrigger: true,
            aiProfile: 'aggressive',
            faction: 'hostile',
            combatStats: { maxHp: 12, maxStamina: 6, might: 3, agility: 3, will: 3 },
          },
        ],
        interactables: [],
        neural: {
          causalRules: [],
          bakedSplat: makeDummySplat('splats/crypt.spz', {
            walkGrid,
            spawnPose: { position: [0, 1.6, 3], yawDeg: 0, moveRadiusMeters: 6 },
            occupantAnchors: {
              'sentinel-a': {
                position: [0, 0, 0],
                facingYawDeg: 0,
                solid: true,
                collisionRadiusMeters: 0.3,
                interactRadiusMeters: 2.5,
                standeeVisual: {
                  kind: 'cutout-1dir',
                  relativePath: 'standees/sentinel-a.webp',
                  sha256: 'd'.repeat(64),
                  byteLength: 512,
                  widthPx: 256,
                  heightPx: 512,
                  frameCount: 1,
                  worldHeightMeters: 1.85,
                  worldWidthMeters: 0.9,
                  premultipliedAlpha: true,
                  provenance: {
                    generatorId: 'local-upload',
                    createdAt: '2026-12-13T00:00:00.000Z',
                    license: 'MIT',
                    commercialUseAllowed: true,
                  },
                },
              },
              'sentinel-b': {
                position: [1.5, 0, 0],
                facingYawDeg: 0,
                solid: true,
                collisionRadiusMeters: 0.3,
                interactRadiusMeters: 2.5,
              },
            },
          }),
        },
      },
      {
        ...templateRoom,
        id: 'inner-sanctum',
        name: 'Inner Sanctum',
        scaleKind: 'interior-room',
        landmarks: [],
        occupants: [],
        interactables: [],
        neural: { causalRules: [] },
      },
    ],
    exits: [
      {
        id: 'courtyard-to-crypt',
        fromRoomId: 'courtyard',
        toRoomId: 'crypt',
        kind: 'stairs',
        bidirectional: true,
        visualPortalPrompt: 'iron crypt stairs',
        transitionLabel: 'Descend to Crypt',
      },
      {
        id: 'crypt-to-sanctum',
        fromRoomId: 'crypt',
        toRoomId: 'inner-sanctum',
        kind: 'door',
        bidirectional: true,
        visualPortalPrompt: 'sealed inner gate',
        transitionLabel: 'Enter Inner Sanctum',
      },
    ],
    rpg: {
      enabled: true,
      seed: 1201,
      rulesetId: 'charter-living-v1',
      playerName: 'Warden',
      savePersistence: 'ephemeral',
      playerTags: ['warden', 'initiate'],
      playerCombatStats: { maxHp: 12, maxStamina: 6, might: 4, agility: 5, will: 4 },
      startingInventory: [
        'wardens-mace',
        'rusty-dagger',
        'cloister-hauberk',
        'sanctified-lantern',
        'vesper-charm',
        'pilgrim-signet',
        'paladin-blade',
        'monastery-tonic',
        'monastery-tonic',
      ],
      items: [
        {
          id: 'wardens-mace',
          name: "Warden's Mace",
          description: 'Heavy abbey iron mace.',
          equipment: {
            slot: 'weapon',
            rarity: 'rare',
            statModifiers: { might: 4, agility: 1 },
          },
        },
        {
          id: 'rusty-dagger',
          name: 'Rusty Dagger',
          description: 'A worn sidearm.',
          equipment: {
            slot: 'weapon',
            rarity: 'common',
            statModifiers: { might: 1 },
          },
        },
        {
          id: 'cloister-hauberk',
          name: 'Cloister Hauberk',
          description: 'Chain mail blessed by the abbey.',
          equipment: {
            slot: 'armor',
            rarity: 'uncommon',
            resourceModifiers: { maxHp: 4, maxStamina: 2 },
            requiredTags: ['warden'],
          },
        },
        {
          id: 'sanctified-lantern',
          name: 'Sanctified Lantern',
          description: 'A silver lantern glowing with steady amber fire.',
          unique: true,
          equipment: {
            slot: 'tool',
            rarity: 'relic',
            statModifiers: { will: 2 },
          },
        },
        {
          id: 'vesper-charm',
          name: 'Vesper Charm',
          description: 'Carved bone pendant.',
          equipment: {
            slot: 'trinket',
            rarity: 'uncommon',
            statModifiers: { agility: 1 },
          },
        },
        {
          id: 'pilgrim-signet',
          name: 'Pilgrim Signet',
          description: 'Bronze cloister ring.',
          equipment: {
            slot: 'accessory',
            rarity: 'common',
            statModifiers: { will: 1 },
          },
        },
        {
          id: 'paladin-blade',
          name: 'Paladin Blade',
          description: 'Requires knightly oath.',
          equipment: {
            slot: 'weapon',
            rarity: 'relic',
            statModifiers: { might: 6 },
            requiredTags: ['paladin'],
          },
        },
        {
          id: 'monastery-tonic',
          name: 'Monastery Tonic',
          description: 'Bitter herbal draught restoring 6 HP.',
          usable: {
            consumeOnUse: true,
            useText: 'You drink the Monastery Tonic (+6 HP).',
            resourceDeltas: { hp: 6 },
          },
        },
        {
          id: 'warden-key',
          name: 'Warden Key',
          description: 'Recovered from the fallen sentinel.',
        },
        {
          id: 'abbey-charter',
          name: 'Abbey Charter',
          description: 'Sealed parchment.',
        },
      ],
      dialogues: [
        {
          id: 'mara-dlg',
          speakers: ['sister-mara'],
          entryNodeId: 'root',
          nodes: {
            root: {
              id: 'root',
              speaker: 'Sister Mara',
              text: 'May the cloister flame steady your stride.',
              choices: [
                {
                  id: 'recognize-lantern',
                  text: 'Show the Sanctified Lantern',
                  nextNodeId: 'praise',
                  condition: { type: 'has-item', params: { itemId: 'sanctified-lantern' } },
                  effects: [
                    { type: 'set-global', params: { key: 'lantern_recognized', value: true } },
                    { type: 'adjust-attitude', params: { entityId: 'sister-mara', trust: 0.7 } },
                  ],
                },
                {
                  id: 'barter-lantern',
                  text: 'Trade Sanctified Lantern for Abbey Charter',
                  nextNodeId: 'traded',
                  effects: [
                    {
                      type: 'barter-swap',
                      params: { takeItemId: 'sanctified-lantern', giveItemId: 'abbey-charter' },
                    },
                  ],
                },
                {
                  id: 'trust-check',
                  text: 'Ask for the secret oath (trust >= 0.30)',
                  nextNodeId: 'oath',
                  condition: { type: 'min-trust', params: { entityId: 'sister-mara', min: 0.3 } },
                  effects: [{ type: 'set-global', params: { key: 'secret_oath_known', value: true } }],
                },
              ],
            },
            praise: { id: 'praise', speaker: 'Sister Mara', text: 'Its flame still answers you.' },
            traded: { id: 'traded', speaker: 'Sister Mara', text: 'Take the charter in exchange.' },
            oath: { id: 'oath', speaker: 'Sister Mara', text: 'Only the trusted hear these words.' },
          },
        },
        {
          id: 'anselm-dlg',
          speakers: ['brother-anselm'],
          entryNodeId: 'root',
          nodes: {
            root: {
              id: 'root',
              speaker: 'Brother Anselm',
              text: 'I walk beside you, Warden.',
              choices: [],
            },
          },
        },
        {
          id: 'sentinel-parley',
          speakers: ['sentinel-a'],
          entryNodeId: 'root',
          nodes: {
            root: {
              id: 'root',
              speaker: 'Oathbound Sentinel',
              text: 'Halt at the crypt threshold.',
              choices: [
                {
                  id: 'parley-stand-down',
                  text: 'Present the Abbey Charter and ask safe passage',
                  nextNodeId: 'pacified',
                  effects: [{ type: 'pacify-hostile', params: { entityId: 'sentinel-a' } }],
                },
                {
                  id: 'provoke-fight',
                  text: 'Draw your weapon',
                  nextNodeId: 'fight',
                  effects: [{ type: 'start-encounter', params: { targetId: 'sentinel-a' } }],
                },
              ],
            },
            pacified: { id: 'pacified', speaker: 'Oathbound Sentinel', text: 'The seal holds. Pass in peace.' },
            fight: { id: 'fight', speaker: 'Oathbound Sentinel', text: 'Then prove your oath in iron!' },
          },
        },
      ],
      quests: [
        {
          id: 'clear-crypt',
          name: 'Clear the Crypt Threshold',
          description: 'Defeat or parley past the Oathbound Sentinel.',
          activeFromStart: true,
          stages: [
            {
              id: 'confront',
              name: 'Deal with the Sentinel',
              triggers: [
                {
                  event: 'entity-defeated',
                  params: { entityId: 'sentinel-a' },
                  effect: { type: 'advance', params: {} },
                },
              ],
            },
          ],
          rewards: [{ type: 'set-flag', params: { flag: 'crypt_quest_done' } }],
        },
      ],
    },
  };
  return WalkWorldProjectSchema.parse(project);
}

describe('PR 12A — Combat Cluster, Faction-Safe Cognition, 5-Slot Equipment & Bounded Campaign Memory', () => {
  it('validates strict EquipmentSpec & OccupantCombatStats schemas and compiles maxHp/maxStamina/faction/equipment', () => {
    // Rejects dead/unenforced grantedTags / grantedVerbs on strict EquipmentSpecSchema
    expect(
      EquipmentSpecSchema.safeParse({
        slot: 'weapon',
        rarity: 'relic',
        statModifiers: { might: 3 },
        grantedTags: ['dead-field'],
      }).success,
    ).toBe(false);
    expect(
      EquipmentSpecSchema.safeParse({
        slot: 'armor',
        resourceModifiers: { maxHp: 4 },
        grantedVerbs: ['dead-verb'],
      }).success,
    ).toBe(false);
    expect(OccupantCombatStatsSchema.safeParse({ maxHp: 20, maxStamina: 6, might: 5, agility: 4, will: 3 }).success).toBe(true);
    expect(ProjectRpgConfigSchema.safeParse({ playerTags: ['warden'] }).success).toBe(true);

    const project = makeCombatFixture();
    expect(project.schemaVersion).toBe('1.0.0');

    const compiled = compileContentPack(project);
    expect(compiled).not.toBeNull();
    const playerEnt = compiled!.contentPack.entities.find((e) => e.id === 'player');
    expect(playerEnt?.baseResources?.maxHp).toBe(12);
    expect(playerEnt?.baseResources?.maxStamina).toBe(6);

    const sentinelEnt = compiled!.contentPack.entities?.find((e) => e.id === 'sentinel-a');
    expect(sentinelEnt?.baseResources?.maxHp).toBe(14);
    expect(sentinelEnt?.baseResources?.maxStamina).toBe(6);
    expect(sentinelEnt?.faction).toBe('hostile');
    expect(compiled!.contentPack.entityAi?.['sentinel-a']?.profileId).toBe('aggressive');

    const lanternDef = compiled!.equipmentCatalog.find((d) => d.id === 'sanctified-lantern');
    expect(lanternDef?.slot).toBe('tool');
    expect(lanternDef?.rarity).toBe('legendary'); // Charter 'relic' -> @ai-rpg-engine/equipment 'legendary'
    expect(lanternDef?.statModifiers).toEqual({ will: 2 });
  });

  it('prevents hostile-on-hostile friendly fire under aggressive cognition and breaks AI turns immediately on player HP <= 0', () => {
    const project = makeCombatFixture();
    // Place 3 lethal aggressive hostiles in crypt so a_alpha downs player immediately
    const crypt = project.rooms.find((r) => r.id === 'crypt')!;
    crypt.occupants = [
      {
        id: 'a-alpha',
        name: 'Alpha Warden',
        role: 'hostile',
        appearancePrompt: 'iron sentinel',
        waitForTrigger: true,
        aiProfile: 'aggressive',
        faction: 'hostile',
        combatStats: { maxHp: 40, maxStamina: 10, might: 30, agility: 20, will: 4 },
      },
      {
        id: 'b-beta',
        name: 'Beta Warden',
        role: 'hostile',
        appearancePrompt: 'iron sentinel',
        waitForTrigger: true,
        aiProfile: 'aggressive',
        faction: 'hostile',
        combatStats: { maxHp: 40, maxStamina: 10, might: 30, agility: 20, will: 4 },
      },
      {
        id: 'c-gamma',
        name: 'Gamma Warden',
        role: 'hostile',
        appearancePrompt: 'iron sentinel',
        waitForTrigger: true,
        aiProfile: 'aggressive',
        faction: 'hostile',
        combatStats: { maxHp: 40, maxStamina: 10, might: 30, agility: 20, will: 4 },
      },
    ];
    // Remove companion so hostiles only have player as enemy target
    project.rooms[0]!.occupants = project.rooms[0]!.occupants.filter((o) => o.id !== 'brother-anselm');
    // Moderate damage first to test multiple rounds without friendly fire
    const multiRoundProject = structuredClone(project);
    for (const h of multiRoundProject.rooms[1]!.occupants) {
      h.combatStats!.might = 1;
      h.combatStats!.maxHp = 50;
    }
    multiRoundProject.rpg!.playerCombatStats = { maxHp: 80, maxStamina: 10, might: 1, agility: 3, will: 4 };

    const s1 = CharterRpgSession.create(multiRoundProject)!;
    expect(s1.moveToRoom('crypt').allowed).toBe(true);
    expect(s1.startEncounter()?.active).toBe(true);
    for (let r = 0; r < 5; r++) {
      const res = s1.submitEncounterAction('guard');
      expect(res.ok).toBe(true);
      // Every hostile HP must remain 50 (ZERO hostile-on-hostile friendly fire!)
      for (const h of res.encounter.hostiles) {
        expect(h.hp).toBe(50);
      }
      // Every hostile attack event must target player, NEVER another hostile
      for (const ev of res.events) {
        if (ev.actorId && ['a-alpha', 'b-beta', 'c-gamma'].includes(ev.actorId) && ev.targetId) {
          expect(['a-alpha', 'b-beta', 'c-gamma']).not.toContain(ev.targetId);
        }
      }
    }

    // Now test immediate loop break when a-alpha kills the player on round 1
    project.rpg!.playerCombatStats = { maxHp: 5, maxStamina: 6, might: 1, agility: 1, will: 1 };
    const s2 = CharterRpgSession.create(project)!;
    expect(s2.moveToRoom('crypt').allowed).toBe(true);
    s2.startEncounter();
    const lethalRes = s2.submitEncounterAction('guard');
    expect(lethalRes.ok).toBe(true);
    expect(lethalRes.outcome).toBe('defeat');
    expect(lethalRes.encounter.player.hp).toBe(0);
    // Find which hostile struck the killing blow; NO later hostile in sorted order may act afterward
    const hostileEventActors = lethalRes.events
      .map((e) => e.actorId)
      .filter((id): id is string => Boolean(id && ['a-alpha', 'b-beta', 'c-gamma'].includes(id)));
    expect(hostileEventActors.length).toBeGreaterThan(0);
    const killerIdx = ['a-alpha', 'b-beta', 'c-gamma'].indexOf(hostileEventActors[hostileEventActors.length - 1]!);
    // If a-alpha hit (high agility 20 vs 1 -> 95% hit), b-beta and c-gamma must NOT have acted
    if (killerIdx === 0) {
      expect(hostileEventActors.every((a) => a === 'a-alpha')).toBe(true);
    }
  });

  it('supports >10-turn stamina recovery, disengage anti-cheese reset, victory loot/quest reconcile, and standee unblocking', () => {
    const project = makeCombatFixture();
    // Single tough hostile for >10-turn stamina recovery check
    project.rooms[1]!.occupants = [project.rooms[1]!.occupants[0]!];
    project.rooms[1]!.occupants[0]!.combatStats = { maxHp: 75, maxStamina: 6, might: 1, agility: 2, will: 3 };
    project.rpg!.playerCombatStats = { maxHp: 60, maxStamina: 4, might: 4, agility: 6, will: 4 };

    const s = CharterRpgSession.create(project)!;
    expect(s.equipItem('wardens-mace').ok).toBe(true);
    expect(s.moveToRoom('crypt').allowed).toBe(true);

    // Follower companion co-locates into crypt on move
    const cryptEnts = s.getPresentEntities('crypt');
    expect(cryptEnts.some((e) => e.id === 'brother-anselm')).toBe(true);

    const started = s.startEncounter();
    expect(started?.active).toBe(true);
    expect(started?.allies.some((a) => a.entityId === 'brother-anselm')).toBe(true);

    // Run 3 rounds, damage sentinel, then disengage -> anti-cheese resets sentinel to full 45/45 HP
    for (let i = 0; i < 3; i++) {
      const r = s.submitEncounterAction(i === 0 ? 'guard' : 'attack', { targetId: 'sentinel-a' });
      expect(r.ok).toBe(true);
      if (r.outcome !== 'ongoing') break;
    }
    const dis = s.disengageEncounter();
    expect(dis.ok).toBe(true);
    expect(dis.outcome).toBe('retreat');
    expect(dis.events.some((e) => e.type === 'combat.encounter.cleared')).toBe(true);
    expect(dis.encounter.player.statuses).toEqual([]);
    const sentinelAfterRetreat = s.getPresentEntities('crypt').find((e) => e.id === 'sentinel-a');
    expect(sentinelAfterRetreat?.hp).toBe(75);

    // Re-engage and run >10 rounds alternating guard/brace/reposition/attack -> proves stamina never deadlocks
    s.startEncounter();
    let turns = 0;
    let victoryRes = null;
    while (turns < 30) {
      turns += 1;
      const verb = turns <= 6 ? (turns % 2 === 0 ? 'brace' : 'guard') : 'attack';
      const res = s.submitEncounterAction(verb, { targetId: 'sentinel-a' });
      expect(res.ok).toBe(true);
      expect(res.encounter.player.stamina).toBeGreaterThanOrEqual(0);
      if (res.outcome === 'victory') {
        victoryRes = res;
        break;
      }
    }
    expect(turns).toBeGreaterThan(10);
    expect(victoryRes).not.toBeNull();
    expect(s.hasFlag('defeated:sentinel-a')).toBe(true);
    expect(s.hasFlag('crypt_cleared')).toBe(true);
    expect(s.hasItem('warden-key')).toBe(true);
    // Quest `clear-crypt` reconciled via `entity-defeated` -> `crypt_quest_done`
    expect(s.hasFlag('crypt_quest_done')).toBe(true);

    // Before defeat, sentinel-a standee is visible and solid (0.30 m)
    const beforeDefeat = buildRoomStandeeEntries(project.rooms[1]!, (p) => p, undefined, new Set());
    const beforeSentinel = beforeDefeat.find((e) => e.id === 'occ:sentinel-a');
    expect(beforeSentinel?.solid).toBe(true);
    expect(beforeSentinel?.visible).toBe(true);

    // Defeated standee drops solid collision (0 m) & sets visible: false in buildRoomStandeeEntries
    const activeFlags = new Set(s.getActiveFlags());
    const cryptRoom = project.rooms[1]!;
    const entriesAfterDefeat = buildRoomStandeeEntries(cryptRoom, (p) => p, undefined, activeFlags);
    const afterSentinel = entriesAfterDefeat.find((e) => e.id === 'occ:sentinel-a');
    expect(afterSentinel?.solid).toBe(false);
    expect(afterSentinel?.collisionRadiusMeters).toBe(0);
    expect(afterSentinel?.visible).toBe(false);

    // Saving while standing on defeated hostile's exact [0, 1.6, 0] position reloads WITHOUT snapping away
    const savedOnSpot = s.exportSnapshot({ position: [0, 1.6, 0], yawDeg: 0, pitchDeg: 0 });
    const reloaded = CharterRpgSession.create(project)!;
    const loaded = reloaded.importSnapshotJson(savedOnSpot.json);
    expect(loaded.poseSnapped).toBe(false);
    expect(loaded.snapshot.pose.position).toEqual([0, 1.6, 0]);
  });

  it('supports non-bricking defeat recovery: Rewind Before Encounter restores consumables & Press On Wounded revives at 50% HP', () => {
    const project = makeCombatFixture();
    project.rooms[0]!.occupants = []; // solo player
    project.rooms[1]!.occupants = [
      {
        id: 'boss',
        name: 'Crypt Boss',
        role: 'hostile',
        appearancePrompt: 'colossal warden',
        waitForTrigger: true,
        aiProfile: 'aggressive',
        faction: 'hostile',
        combatStats: { maxHp: 80, maxStamina: 10, might: 25, agility: 20, will: 5 },
      },
    ];
    project.rpg!.playerCombatStats = { maxHp: 12, maxStamina: 6, might: 2, agility: 1, will: 2 };

    // Option 1: Rewind Before Encounter
    const s1 = CharterRpgSession.create(project)!;
    s1.moveToRoom('crypt');
    const hashBeforeFight = s1.getStateHash();
    const tonicsBefore = s1.getInventoryView().find((i) => i.id === 'monastery-tonic')?.count;
    expect(tonicsBefore).toBe(2);

    s1.startEncounter();
    // Spend a tonic during combat, then get knocked out
    const r1 = s1.submitEncounterAction('use', { itemId: 'monastery-tonic' });
    expect(r1.ok).toBe(true);
    let finalOutcome = r1.outcome;
    let guardSteps = 0;
    while (finalOutcome === 'ongoing' && guardSteps < 5) {
      guardSteps += 1;
      finalOutcome = s1.submitEncounterAction('guard').outcome;
    }
    expect(finalOutcome).toBe('defeat');
    expect(s1.getEncounterState()?.canRewind).toBe(true);
    expect(s1.getInventoryView().find((i) => i.id === 'monastery-tonic')?.count).toBe(1);

    const rewound = s1.rewindBeforeEncounter();
    expect(rewound.ok).toBe(true);
    expect(s1.getStateHash()).toBe(hashBeforeFight);
    expect(s1.getPlayerVitals().hp).toBe(12);
    expect(s1.getInventoryView().find((i) => i.id === 'monastery-tonic')?.count).toBe(2);

    // Option 2: Press On Wounded
    const s2 = CharterRpgSession.create(project)!;
    s2.moveToRoom('crypt');
    s2.adjustNpcAttitude('boss', { familiarity: 0.25 });
    s2.startEncounter();
    let out2 = s2.submitEncounterAction('attack', { targetId: 'boss' }).outcome;
    while (out2 === 'ongoing') {
      out2 = s2.submitEncounterAction('guard').outcome;
    }
    expect(out2).toBe('defeat');
    const revived = s2.pressOnWounded();
    expect(revived.ok).toBe(true);
    expect(revived.hp).toBe(6); // ceil(12 * 0.5)
    expect(revived.maxHp).toBe(12);
    expect(revived.stamina).toBe(6);
    expect(s2.getPlayerVitals().hp).toBe(6);
    // Undefeated boss reset to full 80 HP & campaign memory preserved
    expect(s2.getPresentEntities('crypt').find((e) => e.id === 'boss')?.hp).toBe(80);
    expect(s2.getNpcAttitude('boss').familiarity).toBeCloseTo(0.25, 4);
  });

  it('enforces 5-slot equipment, maxHp load clamp regression, multi-session statusRegistry isolation, and possessed vs spendable split', () => {
    const project = makeCombatFixture();
    const s = CharterRpgSession.create(project)!;

    // 1. Equip across all 5 slots + swap weapon + requiredTags rejection
    expect(s.equipItem('rusty-dagger').ok).toBe(true);
    const swap = s.equipItem('wardens-mace');
    expect(swap.ok).toBe(true);
    expect(swap.displacedItemId).toBe('rusty-dagger');
    expect(s.hasItemSpendable('rusty-dagger')).toBe(true);

    expect(s.equipItem('cloister-hauberk').ok).toBe(true); // +4 maxHp (12 -> 16), +2 maxStamina (6 -> 8)
    expect(s.equipItem('sanctified-lantern').ok).toBe(true); // +2 will
    expect(s.equipItem('vesper-charm').ok).toBe(true); // +1 agility
    expect(s.equipItem('pilgrim-signet').ok).toBe(true); // +1 will

    const paladinReject = s.equipItem('paladin-blade');
    expect(paladinReject.ok).toBe(false);
    expect(paladinReject.reason?.toLowerCase()).toContain('paladin');

    const loadout = s.getEquipmentLoadout();
    expect(loadout.effectiveStats.might).toBe(8); // 4 base + 4 mace
    expect(loadout.effectiveStats.agility).toBe(7); // 5 base + 1 mace + 1 charm
    expect(loadout.effectiveStats.will).toBe(7); // 4 base + 2 lantern + 1 signet
    expect(loadout.vitals.maxHp).toBe(16);
    expect(loadout.vitals.maxStamina).toBe(8);

    // 2. maxHp save/load clamp regression: heal to 16/16 HP, export, load into a fresh session -> MUST stay 16/16!
    expect(s.useInventoryItem('monastery-tonic').ok).toBe(true);
    expect(s.getPlayerVitals().hp).toBe(16);
    expect(s.getPlayerVitals().maxHp).toBe(16);

    const snap = s.exportSnapshot({ position: [0, 1.6, 0], yawDeg: 0, pitchDeg: 0 });
    const sLoaded = CharterRpgSession.create(project)!;
    sLoaded.importSnapshotJson(snap.json);
    expect(sLoaded.getPlayerVitals().hp).toBe(16);
    expect(sLoaded.getPlayerVitals().maxHp).toBe(16);
    expect(sLoaded.getEquipmentLoadout().effectiveStats.might).toBe(8);

    // 3. Multi-session statusRegistry isolation (different statModifiers on same itemId)
    const altProject = makeCombatFixture();
    const altMace = altProject.rpg!.items!.find((i) => i.id === 'wardens-mace')!;
    altMace.equipment!.statModifiers = { might: 9 };
    const sAlt = CharterRpgSession.create(altProject)!;
    expect(sAlt.equipItem('wardens-mace').ok).toBe(true);
    expect(sAlt.getEquipmentLoadout().effectiveStats.might).toBe(13); // 4 + 9
    // Original session MUST still read +4 (total 8), never polluted by sAlt!
    expect(sLoaded.getEquipmentLoadout().effectiveStats.might).toBe(8);

    // 4. Split hasItemPossessed vs hasItemSpendable on equipped unique `sanctified-lantern`
    expect(s.hasItemPossessed('sanctified-lantern')).toBe(true);
    expect(s.hasItemSpendable('sanctified-lantern')).toBe(false);

    // Dialogue recognition (`has-item`) PASSES while equipped, barter-swap REJECTS with blockedEquippedOnly!
    const dlg = s.startDialogueById('mara-dlg')!;
    const recognizeChoice = dlg.choices.find((c) => c.id === 'recognize-lantern');
    expect(recognizeChoice).toBeDefined();
    expect(recognizeChoice?.blockedEquippedOnly).toBeFalsy();

    const barterChoice = dlg.choices.find((c) => c.id === 'barter-lantern');
    expect(barterChoice?.blockedEquippedOnly).toBe(true);
    expect(barterChoice?.blockedReason).toContain('Equipped — unequip in Bag [I] first');

    const barterAttempt = s.chooseDialogueOption('barter-lantern');
    expect(barterAttempt.rejectedReason).toContain('Equipped');
    s.closeDialogue();

    // Prop transition consuming equipped item ALSO reports blockedEquippedOnly
    const propView = s.getHotspotActionView('courtyard', project.rooms[0]!.interactables[0]!);
    expect(propView.transitions[0]?.blockedEquippedOnly).toBe(true);
    expect(propView.transitions[0]?.lockedReason).toContain('Equipped — unequip in Bag [I] first');

    // Unequip lantern -> NOW both prop transition or barter succeed!
    expect(s.unequipItem('tool').ok).toBe(true);
    expect(s.hasItemSpendable('sanctified-lantern')).toBe(true);
    const dlgAfter = s.startDialogueById('mara-dlg')!;
    expect(dlgAfter.choices.find((c) => c.id === 'barter-lantern')?.blockedEquippedOnly).toBeFalsy();
    const barterOk = s.chooseDialogueOption('barter-lantern');
    expect(barterOk.rejectedReason).toBeUndefined();
    expect(s.hasItemPossessed('abbey-charter')).toBe(true);
  });

  it('enforces dual campaign memory caps (Journal <= 250 monotonic cr_N, Bank <= 128), 1e-4 attitude quantization, and pacify/dialogue effects', () => {
    const project = makeCombatFixture();
    const s = CharterRpgSession.create(project)!;

    // 1. Float64 1e-4 attitude quantization: 0.7 - 0.4 === 0.29999999999999993 MUST still pass min-trust: 0.3
    expect(compareAttitudeMin(0.7 - 0.4, 0.3)).toBe(true);
    s.adjustNpcAttitude('sister-mara', { trust: 0.7 });
    s.adjustNpcAttitude('sister-mara', { trust: -0.4 });
    const dlg = s.startDialogueById('mara-dlg')!;
    const oathChoice = dlg.choices.find((c) => c.id === 'trust-check');
    expect(oathChoice).toBeDefined();
    expect(s.chooseDialogueOption('trust-check').rejectedReason).toBeUndefined();
    expect(s.hasFlag('secret_oath_known')).toBe(true);
    s.closeDialogue();

    // 2. Dual memory bounds trimmer: 300 journal records + 180 NPC memories
    const journal = new CampaignJournal();
    const bank = new NpcMemoryBank('sister-mara', { maxMemoriesPerSubject: 500 });
    for (let i = 0; i < 300; i++) {
      const rec = journal.record({
        tick: i,
        category: 'discovery',
        actorId: 'player',
        targetId: 'sister-mara',
        zoneId: 'courtyard',
        description: `Event #${i}`,
        significance: 0.5,
        witnesses: ['sister-mara'],
        data: {},
      });
      if (i < 180) {
        bank.remember(rec, 0.5, 0.2);
        bank.adjustRelationship('player', { trust: 0.005, familiarity: 0.004 });
      }
    }
    const relBeforeTrim = bank.getRelationship('player');
    const mockWorld = {
      modules: {
        [CAMPAIGN_MEMORY_STATE_KEY]: {
          journal: journal.serialize(),
          banks: { 'sister-mara': bank.serialize() },
        } satisfies CampaignMemoryModuleState,
      },
    } as unknown as Parameters<typeof trimCampaignMemoryBounds>[0];

    trimCampaignMemoryBounds(mockWorld);
    const trimmedState = mockWorld.modules[CAMPAIGN_MEMORY_STATE_KEY] as CampaignMemoryModuleState;
    expect(trimmedState.journal.records.length).toBe(MAX_CAMPAIGN_JOURNAL_RECORDS);
    // Monotonic cr_N preserved at tail so deserialized journal never collides with earlier IDs
    const lastId = trimmedState.journal.records[trimmedState.journal.records.length - 1]!.id;
    expect(lastId).toBe('cr_300');
    const reloadedJournal = CampaignJournal.deserialize(trimmedState.journal);
    const nextRec = reloadedJournal.record({
      tick: 301,
      category: 'discovery',
      actorId: 'player',
      description: 'Post-reload event',
      significance: 0.5,
      witnesses: [],
      data: {},
    });
    expect(nextRec.id).toBe('cr_301');

    const trimmedBank = NpcMemoryBank.deserialize(trimmedState.banks['sister-mara']!);
    expect(trimmedBank.getEntry('player')?.memories.length).toBe(MAX_NPC_MEMORY_BANK_ENTRIES);
    // Cumulative relationships strictly preserved after fragment trimming!
    expect(trimmedBank.getRelationship('player').trust).toBeCloseTo(relBeforeTrim.trust, 6);
    expect(trimmedBank.getRelationship('player').familiarity).toBeCloseTo(relBeforeTrim.familiarity, 6);

    // 3. Dialogue `pacify-hostile` & `start-encounter` + visible-non-solid pacified standee
    s.moveToRoom('crypt');
    s.startDialogueById('sentinel-parley');
    const parley = s.chooseDialogueOption('parley-stand-down');
    expect(parley.rejectedReason).toBeUndefined();
    expect(s.hasFlag('pacified:sentinel-a')).toBe(true);
    expect(s.hasFlag('defeated:sentinel-a')).toBe(true);
    expect(s.hasFlag('crypt_cleared')).toBe(true);
    // Pacified standee stays visible with solid: false & collisionRadiusMeters: 0!
    const pacEntries = buildRoomStandeeEntries(project.rooms[1]!, (p) => p, undefined, new Set(s.getActiveFlags()));
    const pacSentinel = pacEntries.find((e) => e.id === 'occ:sentinel-a');
    expect(pacSentinel).toBeDefined();
    expect(pacSentinel?.visible).toBe(true);
    expect(pacSentinel?.solid).toBe(false);
    expect(pacSentinel?.collisionRadiusMeters).toBe(0);

    // 4. Dialogue `start-encounter` starts live encounter directly
    const sFight = CharterRpgSession.create(project)!;
    sFight.moveToRoom('crypt');
    sFight.startDialogueById('sentinel-parley');
    const provoke = sFight.chooseDialogueOption('provoke-fight');
    expect(provoke.startEncounterTriggered?.targetId).toBe('sentinel-a');
    expect(sFight.getEncounterState()?.active).toBe(true);

    // 5. Non-adjacent jump emits canonical `world.zone.entered` and co-locates follower companion
    const sJump = CharterRpgSession.create(project)!;
    const jump = sJump.moveToRoom('inner-sanctum');
    expect(jump.allowed).toBe(true);
    expect(sJump.getPresentEntities('inner-sanctum').some((e) => e.id === 'brother-anselm')).toBe(true);
  });

  it('migrates equipped gear, tightened requiredTags fallback, defeated/pacified flags, and NPC attitudes across SNAPSHOT_PACK_MISMATCH', () => {
    const v1 = makeCombatFixture();
    const s1 = CharterRpgSession.create(v1)!;
    expect(s1.equipItem('wardens-mace').ok).toBe(true);
    expect(s1.equipItem('cloister-hauberk').ok).toBe(true);
    s1.adjustNpcAttitude('sister-mara', { trust: 0.45, admiration: 0.2 });
    s1.moveToRoom('crypt');
    s1.pacifyHostile('sentinel-a');

    const v1Snap = s1.exportSnapshot({ position: [0, 1.6, 2], yawDeg: 90, pitchDeg: 0 });

    // Build v2 pack: tighten cloister-hauberk requiredTags -> ['paladin'] (player lacks it), buff mace might +5
    const v2 = makeCombatFixture();
    v2.rpg!.items!.find((i) => i.id === 'wardens-mace')!.equipment!.statModifiers = { might: 5 };
    v2.rpg!.items!.find((i) => i.id === 'cloister-hauberk')!.equipment!.requiredTags = ['paladin'];

    const s2 = CharterRpgSession.create(v2)!;
    expect(s2.compiled.contentPackHash).not.toBe(s1.compiled.contentPackHash);
    const mig = s2.migrateSnapshotJson(v1Snap.json);

    // Valid weapon re-equipped with v2's updated +5 might; tightened armor kept safely in Bag (NOT dropped!)
    const loadout2 = s2.getEquipmentLoadout();
    expect(loadout2.slots.find((sl) => sl.slot === 'weapon')?.itemId).toBe('wardens-mace');
    expect(loadout2.effectiveStats.might).toBe(9); // 4 base + 5 v2 mace
    expect(loadout2.slots.find((sl) => sl.slot === 'armor')?.itemId).toBeNull();
    expect(s2.hasItemSpendable('cloister-hauberk')).toBe(true);
    expect(mig.migrated.itemsKept).toContain('cloister-hauberk');

    // Pacified hostile, NPC attitude, and follower companion co-location all migrated cleanly
    expect(s2.hasFlag('pacified:sentinel-a')).toBe(true);
    expect(s2.getNpcAttitude('sister-mara').trust).toBeCloseTo(0.45, 4);
    expect(s2.getNpcAttitude('sister-mara').admiration).toBeCloseTo(0.2, 4);
    expect(s2.getPresentEntities('crypt').some((e) => e.id === 'brother-anselm')).toBe(true);
  });

  it('fast-check fuzz: preserves deterministic stateHash serialize/deserialize replay parity across mixed equip/combat/attitude/move traces', () => {
    const project = makeCombatFixture();
    const actionArb = fc.oneof(
      fc.constant({ kind: 'equip' as const, itemId: 'wardens-mace' }),
      fc.constant({ kind: 'equip' as const, itemId: 'cloister-hauberk' }),
      fc.constant({ kind: 'equip' as const, itemId: 'sanctified-lantern' }),
      fc.constant({ kind: 'unequip' as const, ref: 'weapon' }),
      fc.constant({ kind: 'move' as const, roomId: 'crypt' }),
      fc.constant({ kind: 'move' as const, roomId: 'courtyard' }),
      fc.constant({ kind: 'encounter' as const, verb: 'attack' as const }),
      fc.constant({ kind: 'encounter' as const, verb: 'guard' as const }),
      fc.constant({ kind: 'encounter' as const, verb: 'brace' as const }),
      fc.constant({ kind: 'encounter' as const, verb: 'reposition' as const }),
      fc.constant({ kind: 'encounter' as const, verb: 'disengage' as const }),
      fc.constant({ kind: 'attitude' as const, delta: 0.1 }),
      fc.constant({ kind: 'roundtrip' as const }),
    );

    const applyAction = (
      session: CharterRpgSession,
      act:
        | { kind: 'equip'; itemId: string }
        | { kind: 'unequip'; ref: string }
        | { kind: 'move'; roomId: string }
        | { kind: 'encounter'; verb: 'attack' | 'guard' | 'brace' | 'reposition' | 'disengage' }
        | { kind: 'attitude'; delta: number }
        | { kind: 'roundtrip' },
    ): void => {
      if (act.kind === 'equip') {
        session.equipItem(act.itemId);
      } else if (act.kind === 'unequip') {
        session.unequipItem(act.ref);
      } else if (act.kind === 'move') {
        if (!session.getEncounterState()?.active) {
          session.moveToRoom(act.roomId);
        }
      } else if (act.kind === 'encounter') {
        const res = session.submitEncounterAction(act.verb);
        if (res.outcome === 'defeat') {
          session.pressOnWounded();
        }
      } else if (act.kind === 'attitude') {
        session.adjustNpcAttitude('sister-mara', { trust: act.delta, familiarity: 0.05 });
      } else {
        if (!session.getEncounterState()?.active) {
          const snap = session.exportSnapshot({ position: [0, 1.6, 0], yawDeg: 0, pitchDeg: 0 });
          session.importSnapshotJson(snap.json);
        }
      }
    };

    fc.assert(
      fc.property(fc.array(actionArb, { minLength: 4, maxLength: 16 }), (trace) => {
        const a = CharterRpgSession.create(project)!;
        const b = CharterRpgSession.create(project)!;
        expect(a.getStateHash()).toBe(b.getStateHash());
        for (const step of trace) {
          applyAction(a, step);
          applyAction(b, step);
          expect(a.getStateHash()).toBe(b.getStateHash());
          expect(a.getPlayerVitals().hp).toBeGreaterThanOrEqual(0);
          expect(a.getPlayerVitals().stamina).toBeGreaterThanOrEqual(0);
        }
      }),
      { numRuns: 24, seed: 20261213 },
    );
  });

  it('keeps dist/player/assets/index-*.js <= 30,450 B gz9 (0 B RPG bloat) and lazy rpg-engine-*.js <= 115 KiB gz9', () => {
    const assetsDir = join(process.cwd(), 'dist', 'player', 'assets');
    const files = readdirSync(assetsDir);
    const mainJs = files.find((f) => /^index-.*\.js$/.test(f));
    const rpgJs = files.find((f) => /^rpg-engine-.*\.js$/.test(f));
    expect(mainJs).toBeTruthy();
    expect(rpgJs).toBeTruthy();

    const mainGz = gzipSync(readFileSync(join(assetsDir, mainJs!)), { level: 9 }).byteLength;
    const rpgBuf = readFileSync(join(assetsDir, rpgJs!));
    const rpgGz = gzipSync(rpgBuf, { level: 9 }).byteLength;

    expect(mainGz).toBeLessThanOrEqual(30_450);
    expect(rpgGz).toBeLessThanOrEqual(115 * 1024);
    expect(rpgBuf.toString('utf8')).not.toMatch(/["']node:[a-z0-9_/-]+["']/i);
  });

  it('covers rpg-combat profile branches (aggressive morale/flee/cornered, cowardly, disposition badges, event formatters) & session error guards', () => {
    // 1. Disposition badges + quantize/compare helpers
    expect(quantizeAttitude(Number.NaN)).toBe(0);
    expect(compareAttitudeMax(0.4 - 0.1, 0.3)).toBe(true);
    expect(compareAttitudeMax(0.5, 0.3)).toBe(false);
    expect(deriveNpcDisposition({ trust: 0.3, fear: 0.1, admiration: 0, familiarity: 0 })).toBe('Friendly');
    expect(deriveNpcDisposition({ trust: 0.5, fear: 0.6, admiration: 0, familiarity: 0 })).toBe('Feared');
    expect(deriveNpcDisposition({ trust: -0.2, fear: 0.1, admiration: 0, familiarity: 0 })).toBe('Wary');
    expect(deriveNpcDisposition({ trust: 0, fear: 0, admiration: 0, familiarity: 0 })).toBe('Neutral');

    // 2. factionSafeAggressiveProfile + cowardlyProfile + resolveEntityCombatStat legacy vigor/instinct
    const makeEntity = (id: string, overrides: Partial<EntityState> = {}): EntityState => ({
      id,
      blueprintId: id,
      type: 'npc',
      name: id,
      zoneId: 'z1',
      tags: ['hostile', 'enemy'],
      faction: 'hostile',
      stats: { vigor: 5, instinct: 6, will: 4 },
      resources: { hp: 20, maxHp: 20, stamina: 6, maxStamina: 6 },
      statuses: [],
      ...overrides,
    });
    const playerEnt = makeEntity('player', { type: 'player', faction: 'player-party', tags: ['player'] });
    const mob = makeEntity('mob');
    const worldWithExit = {
      playerId: 'player',
      locationId: 'z1',
      entities: { player: playerEnt, mob },
      zones: { z1: { id: 'z1', name: 'Z1', neighbors: ['z2'], tags: [], light: 5, noise: 3, interactables: [] } },
      globals: {},
      modules: {},
      meta: { tick: 1, seed: 1, gameId: 't', worldId: 't' },
      factions: {},
      eventLog: [],
      pending: [],
    } as unknown as WorldState;
    const worldCornered = {
      ...worldWithExit,
      zones: { z1: { id: 'z1', name: 'Z1', neighbors: [], tags: [], light: 5, noise: 3, interactables: [] } },
    } as unknown as WorldState;

    expect(resolveEntityCombatStat(mob, 'might', worldWithExit)).toBe(5);
    expect(resolveEntityCombatStat(mob, 'agility', worldWithExit)).toBe(6);
    expect(resolveEntityCombatStat(mob, 'will', worldWithExit)).toBe(4);

    // Aggressive: fleeing with exit -> disengage; low morale cornered -> guard; wounded -> guard; no enemies -> inspect
    const makeCog = (morale: number): CognitionState => ({
      beliefs: [],
      memories: [],
      morale,
      suspicion: 0,
      currentIntent: null,
    });
    const cogLow = makeCog(10);
    const mobFlee = makeEntity('mob', {
      statuses: [{ id: 's1', statusId: COMBAT_STATES.FLEEING, stacks: 1, appliedAtTick: 1, expiresAtTick: 5 }],
    });
    expect(factionSafeAggressiveProfile.evaluate(mobFlee, cogLow, worldWithExit)[0]?.verb).toBe('disengage');
    expect(factionSafeAggressiveProfile.evaluate(mob, cogLow, worldWithExit)[0]?.verb).toBe('disengage');
    expect(factionSafeAggressiveProfile.evaluate(mob, cogLow, worldCornered)[0]?.verb).toBe('guard');

    const cogMid = makeCog(40);
    const mobWounded = makeEntity('mob', { resources: { hp: 4, maxHp: 20, stamina: 6, maxStamina: 6 } });
    expect(factionSafeAggressiveProfile.evaluate(mobWounded, cogMid, worldWithExit)[0]?.verb).toBe('guard');

    const worldAlone = { ...worldWithExit, entities: { mob } } as unknown as WorldState;
    expect(factionSafeAggressiveProfile.evaluate(mob, cogMid, worldAlone)[0]?.verb).toBe('inspect');

    // Cowardly: disengage when exit exists, guard when cornered, inspect when alone
    expect(cowardlyProfile.evaluate(mob, cogMid, worldWithExit)[0]?.verb).toBe('disengage');
    expect(cowardlyProfile.evaluate(mob, cogMid, worldCornered)[0]?.verb).toBe('guard');
    expect(cowardlyProfile.evaluate(mob, cogMid, worldAlone)[0]?.verb).toBe('inspect');

    // 3. formatEncounterEventSummary across every combat/encounter event type
    const ev = (type: string, payload: Record<string, unknown>): ResolvedEvent => ({
      id: 'e1',
      tick: 1,
      type,
      payload,
    });
    expect(formatEncounterEventSummary(ev('combat.damage.applied', { attackerId: 'player', targetId: 'mob', damage: 4, currentHp: 16 }), worldWithExit)).toContain('4 damage');
    expect(formatEncounterEventSummary(ev('combat.contact.miss', { attackerId: 'player', targetId: 'mob' }), worldWithExit)).toContain('misses');
    expect(formatEncounterEventSummary(ev('combat.guard.start', { entityId: 'player' }), worldWithExit)).toContain('guard');
    expect(formatEncounterEventSummary(ev('combat.guard.absorbed', { entityId: 'player', reducedDamage: 2 }), worldWithExit)).toContain('absorbs');
    expect(formatEncounterEventSummary(ev('combat.brace.start', { entityId: 'player' }), worldWithExit)).toContain('braces');
    expect(formatEncounterEventSummary(ev('combat.reposition.success', { entityId: 'player' }), worldWithExit)).toContain('repositions');
    expect(formatEncounterEventSummary(ev('combat.reposition.outflank', { entityId: 'player', targetId: 'mob' }), worldWithExit)).toContain('outflanks');
    expect(formatEncounterEventSummary(ev('combat.reposition.fail', { entityId: 'player' }), worldWithExit)).toContain('stumbles');
    expect(formatEncounterEventSummary(ev('combat.entity.defeated', { entityId: 'mob' }), worldWithExit)).toContain('defeated');
    expect(formatEncounterEventSummary(ev('combat.encounter.cleared', { outcome: 'victory' }), worldWithExit)).toContain('victory');
    expect(formatEncounterEventSummary(ev('combat.encounter.cleared', { outcome: 'retreat' }), worldWithExit)).toContain('Disengaged');
    expect(formatEncounterEventSummary(ev('combat.disengage.success', { entityId: 'player' }), worldWithExit)).toContain('disengages');
    expect(formatEncounterEventSummary(ev('combat.disengage.fail', { entityId: 'player' }), worldWithExit)).toContain('fails to break free');
    expect(formatEncounterEventSummary(ev('charter.hostile.pacified', { entityId: 'mob' }), worldWithExit)).toContain('peacefully');
    expect(formatEncounterEventSummary(ev('charter.player.revived', { hp: 6, maxHp: 12 }), worldWithExit)).toContain('6/12');
    expect(formatEncounterEventSummary(ev('unknown.event', {}), worldWithExit)).toBeNull();

    // 4. Session error/edge guards (equip/unequip/attitudes/rewind/no-hostile encounter)
    const project = makeCombatFixture();
    const s = CharterRpgSession.create(project)!;
    expect(s.equipItem('nonexistent-item').ok).toBe(false);
    expect(s.equipItem('monastery-tonic').ok).toBe(false);
    expect(s.unequipItem('weapon').ok).toBe(false);
    expect(s.equipItem('wardens-mace').ok).toBe(true);
    expect(s.equipItem('wardens-mace').ok).toBe(false); // single copy already equipped (not in carried bag)
    expect(s.unequipItem('wardens-mace').ok).toBe(true); // unequip by itemId
    expect(s.rewindBeforeEncounter().ok).toBe(false);
    expect(s.submitEncounterAction('attack').ok).toBe(false); // courtyard has no hostiles
    expect(Object.keys(s.getAllNpcAttitudes())).toContain('sister-mara');
    expect(s.adjustNpcAttitude('', { trust: 0.1 }).disposition).toBe('Neutral');
    s.dispose();
  });
});

// Keep WALK_CELL_BLOCKED referenced cleanly so unused import lint stays zero-warning
void WALK_CELL_BLOCKED;
