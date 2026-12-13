// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/pr12-combat-equipment-memory.fuzz.test.ts
// PR 13A — Dedicated Phase 12 fast-check fuzzing suite wired into weekly fuzz.yml (CHARTER_FUZZ_RUNS):
// 1. Split-Run CW1. Metamorphic Invariance across equip/unequip/combat/attitude/move traces
//    (run(A[1..n]) === run(A[1..k]) -> encode CW1. -> decode CW1. into fresh session -> run(A[k+1..n])).
// 2. Phase 12 town-audit.ts Soundness Oracle over generated mini-towns (a real CharterRpgSession
//    executor never reaches a room or quest completion that auditTownReachability() marked unreachable).

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { getConnectedExits } from '../../src/shared/player-state.js';
import { CharterRpgSession } from '../../src/shared/rpg-session.js';
import {
  WalkWorldProjectSchema,
  createStarterTownProject,
  type ExitEdge,
  type RoomNode,
  type WalkWorldProject,
} from '../../src/shared/schema.js';
import { decodeClipboardSaveCode } from '../../src/shared/snapshot-codec.js';
import { auditTownReachability, isExitLocked } from '../../src/shared/town-audit.js';

const ENV_RUNS = Number(process.env.CHARTER_FUZZ_RUNS ?? 60);
const METAMORPHIC_RUNS = Math.max(12, Math.min(ENV_RUNS, 200));
const ORACLE_RUNS = Math.max(20, Math.min(ENV_RUNS, 400));
const OPTIONAL_SEED = process.env.CW_FUZZ_SEED ? Number(process.env.CW_FUZZ_SEED) : undefined;

function makePhase12FuzzProject(): WalkWorldProject {
  const base = createStarterTownProject('Fuzz Cloister', 'dark fantasy');
  const roomA = base.rooms[0]!;
  const roomB = base.rooms[1]!;
  return WalkWorldProjectSchema.parse({
    ...base,
    id: 'fuzz-phase12-cloister',
    startingRoomId: 'courtyard',
    rooms: [
      {
        ...roomA,
        id: 'courtyard',
        name: 'Cloister Courtyard',
        occupants: [
          {
            id: 'sister-mara',
            name: 'Sister Mara',
            role: 'npc',
            appearancePrompt: 'hooded cloister keeper',
            waitForTrigger: true,
          },
        ],
        interactables: [
          {
            id: 'brazier',
            name: 'Brazier',
            visualPrompt: 'iron brazier',
            distanceHint: 'midground',
            inspectText: 'Embers glow.',
            setsFlag: 'brazier_lit',
          },
        ],
        neural: { causalRules: [] },
      },
      {
        ...roomB,
        id: 'crypt',
        name: 'Crypt Chamber',
        occupants: [
          {
            id: 'sentinel',
            name: 'Crypt Sentinel',
            role: 'hostile',
            appearancePrompt: 'armored iron sentinel',
            waitForTrigger: true,
            faction: 'hostile',
            aiProfile: 'aggressive',
            combatStats: { maxHp: 12, maxStamina: 6, might: 3, agility: 3, will: 2 },
            defeatSetsFlag: 'sentinel_cleared',
          },
        ],
        interactables: [],
        neural: { causalRules: [] },
      },
    ],
    exits: [
      {
        id: 'courtyard--crypt',
        fromRoomId: 'courtyard',
        toRoomId: 'crypt',
        bidirectional: true,
        kind: 'stairs',
        transitionLabel: 'Descend to Crypt',
        visualPortalPrompt: 'stone crypt stairs',
      },
    ],
    buildings: [],
    hubs: [],
    rpg: {
      enabled: true,
      seed: 20261213,
      rulesetId: 'standard-v1',
      playerName: 'Warden',
      playerCombatStats: { maxHp: 18, maxStamina: 8, might: 4, agility: 4, will: 3 },
      startingInventory: ['wardens-mace', 'cloister-hauberk', 'sanctified-lantern', 'tonic'],
      items: [
        {
          id: 'wardens-mace',
          name: "Warden's Mace",
          equipment: { slot: 'weapon', rarity: 'uncommon', statModifiers: { might: 2 } },
        },
        {
          id: 'cloister-hauberk',
          name: 'Cloister Hauberk',
          equipment: { slot: 'armor', rarity: 'uncommon', resourceModifiers: { maxHp: 4 } },
        },
        {
          id: 'sanctified-lantern',
          name: 'Sanctified Lantern',
          equipment: { slot: 'tool', rarity: 'rare', statModifiers: { will: 2 } },
        },
        {
          id: 'tonic',
          name: 'Monastery Tonic',
          stackable: true,
          usable: { healHp: 6, consumeOnUse: true, useText: 'Restores 6 HP.' },
        },
      ],
      dialogues: [],
      quests: [],
    },
  });
}

type FuzzAction =
  | { kind: 'equip'; itemId: 'wardens-mace' | 'cloister-hauberk' | 'sanctified-lantern' }
  | { kind: 'unequip'; slot: 'weapon' | 'armor' | 'tool' }
  | { kind: 'move'; roomId: 'courtyard' | 'crypt' }
  | { kind: 'start-combat' }
  | { kind: 'encounter'; verb: 'attack' | 'guard' | 'brace' | 'reposition' | 'disengage' }
  | { kind: 'attitude'; trust: number; fear: number };

const FUZZ_ACTION_ARB: fc.Arbitrary<FuzzAction> = fc.oneof(
  fc.constant<FuzzAction>({ kind: 'equip', itemId: 'wardens-mace' }),
  fc.constant<FuzzAction>({ kind: 'equip', itemId: 'cloister-hauberk' }),
  fc.constant<FuzzAction>({ kind: 'equip', itemId: 'sanctified-lantern' }),
  fc.constant<FuzzAction>({ kind: 'unequip', slot: 'weapon' }),
  fc.constant<FuzzAction>({ kind: 'unequip', slot: 'armor' }),
  fc.constant<FuzzAction>({ kind: 'unequip', slot: 'tool' }),
  fc.constant<FuzzAction>({ kind: 'move', roomId: 'crypt' }),
  fc.constant<FuzzAction>({ kind: 'move', roomId: 'courtyard' }),
  fc.constant<FuzzAction>({ kind: 'start-combat' }),
  fc.constant<FuzzAction>({ kind: 'encounter', verb: 'attack' }),
  fc.constant<FuzzAction>({ kind: 'encounter', verb: 'guard' }),
  fc.constant<FuzzAction>({ kind: 'encounter', verb: 'brace' }),
  fc.constant<FuzzAction>({ kind: 'encounter', verb: 'reposition' }),
  fc.constant<FuzzAction>({ kind: 'encounter', verb: 'disengage' }),
  fc.record({
    kind: fc.constant<'attitude'>('attitude'),
    trust: fc.constantFrom(-0.1, 0.05, 0.15),
    fear: fc.constantFrom(0, 0.05, 0.1),
  }),
);

function executeFuzzAction(session: CharterRpgSession, act: FuzzAction): void {
  if (act.kind === 'equip') {
    session.equipItem(act.itemId);
  } else if (act.kind === 'unequip') {
    session.unequipItem(act.slot);
  } else if (act.kind === 'move') {
    if (!session.hasActiveEncounter()) {
      session.moveToRoom(act.roomId);
    }
  } else if (act.kind === 'start-combat') {
    if (!session.hasActiveEncounter() && session.locationId === 'crypt') {
      session.startEncounter();
    }
  } else if (act.kind === 'encounter') {
    if (session.hasActiveEncounter()) {
      const res = session.submitEncounterAction(act.verb);
      if (res.outcome === 'defeat') {
        session.pressOnWounded();
      }
    }
  } else {
    session.adjustNpcAttitude('sister-mara', {
      trust: act.trust,
      fear: act.fear,
      familiarity: 0.05,
    });
  }
}

const POSE = { position: [0, 1.65, 0] as [number, number, number], yawDeg: 0, pitchDeg: 0 };

describe('PR 13A — Phase 12 Combat, Equipment & Campaign Memory Property-Based Fuzzing', () => {
  it('Split-Run CW1. Metamorphic Invariance: run(A[1..n]) === import(export(run(A[1..k]))) + run(A[k+1..n])', async () => {
    const project = makePhase12FuzzProject();

    await fc.assert(
      fc.asyncProperty(
        fc.array(FUZZ_ACTION_ARB, { minLength: 3, maxLength: 12 }),
        fc.nat({ max: 12 }),
        async (actions, rawSplit) => {
          const splitTarget = rawSplit % (actions.length + 1);

          // Session A: uninterrupted full trace
          const full = CharterRpgSession.create(project)!;
          for (const act of actions) {
            executeFuzzAction(full, act);
            expect(full.getPlayerVitals().hp).toBeGreaterThanOrEqual(0);
            expect(full.getPlayerVitals().stamina).toBeGreaterThanOrEqual(0);
          }

          // Session B -> split at first non-encounter checkpoint >= splitTarget -> CW1. encode/decode -> fresh Session C
          let current = CharterRpgSession.create(project)!;
          let didSplit = false;
          for (let i = 0; i <= actions.length; i++) {
            if (!didSplit && i >= splitTarget && !current.hasActiveEncounter()) {
              const code = await current.exportClipboardCode(POSE);
              const decoded = await decodeClipboardSaveCode(code, {
                expectedWorldId: project.id,
                expectedContentPackHash: current.compiled.contentPackHash,
              });
              expect(decoded.snapshot.stateHash).toMatch(/^[a-f0-9]{32}$/);

              const hydrated = CharterRpgSession.create(project)!;
              await hydrated.importClipboardCode(code);
              expect(hydrated.getStateHash()).toBe(current.getStateHash());
              current.dispose();
              current = hydrated;
              didSplit = true;
            }
            if (i < actions.length) {
              executeFuzzAction(current, actions[i]!);
            }
          }

          expect(current.getStateHash()).toBe(full.getStateHash());
          expect(current.exportSnapshot(POSE).snapshot.stateHash).toBe(
            full.exportSnapshot(POSE).snapshot.stateHash,
          );
          expect(current.getNpcAttitude('sister-mara')).toEqual(full.getNpcAttitude('sister-mara'));
          expect(current.getEquipmentLoadout().effectiveStats).toEqual(
            full.getEquipmentLoadout().effectiveStats,
          );

          full.dispose();
          current.dispose();
        },
      ),
      {
        numRuns: METAMORPHIC_RUNS,
        interruptAfterTimeLimit: 4_000,
        ...(OPTIONAL_SEED !== undefined ? { seed: OPTIONAL_SEED } : {}),
      },
    );
  });

  it('Phase 12 town-audit.ts Soundness Oracle: real CharterRpgSession never reaches rooms or quest completion marked unreachable by audit', () => {
    const base = createStarterTownProject('Oracle Keep', 'dark fantasy');
    const templateRoom = base.rooms[0]!;
    const flagChoices = fc.constantFrom<string | undefined>(undefined, 'f_key', 'f_seal', 'f_ghost');

    const townSpecArb = fc.record({
      r0SetsFlag: fc.constantFrom<string | undefined>(undefined, 'f_key', 'f_seal'),
      e01Requires: flagChoices,
      e12Requires: flagChoices,
      e01Exists: fc.boolean(),
      e12Exists: fc.boolean(),
      hasHostileInR1: fc.boolean(),
      hostileHp: fc.constantFrom(6, 14, 900),
      hostileMight: fc.constantFrom(1, 3, 90),
      hostileDefeatFlag: fc.constantFrom<string | undefined>(undefined, 'f_seal'),
      questTargetRoom: fc.constantFrom<'r1' | 'r2'>('r1', 'r2'),
      questReqFlag: fc.constantFrom<string | undefined>(undefined, 'f_seal', 'f_ghost'),
    });

    fc.assert(
      fc.property(townSpecArb, (spec) => {
        const makeRoom = (id: string, name: string): RoomNode => ({
          ...templateRoom,
          id,
          name,
          occupants: [],
          interactables: [],
          neural: { causalRules: [] },
        });
        const r0 = makeRoom('r0', 'Entry');
        const r1 = makeRoom('r1', 'Hall');
        const r2 = makeRoom('r2', 'Vault');

        if (spec.r0SetsFlag) {
          r0.interactables.push({
            id: 'ia-r0',
            name: 'Stone Plaque',
            visualPrompt: 'carved plaque',
            distanceHint: 'midground',
            inspectText: 'An inscription.',
            setsFlag: spec.r0SetsFlag,
          });
        }
        if (spec.hasHostileInR1) {
          r1.occupants.push({
            id: 'guard-1',
            name: 'Hall Warden',
            role: 'hostile',
            appearancePrompt: 'armored warden',
            waitForTrigger: true,
            faction: 'hostile',
            aiProfile: 'aggressive',
            combatStats: {
              maxHp: spec.hostileHp,
              maxStamina: 6,
              might: spec.hostileMight,
              agility: 3,
              will: 2,
            },
            ...(spec.hostileDefeatFlag ? { defeatSetsFlag: spec.hostileDefeatFlag } : {}),
          });
        }

        const exits: ExitEdge[] = [];
        if (spec.e01Exists) {
          exits.push({
            id: 'r0--r1',
            fromRoomId: 'r0',
            toRoomId: 'r1',
            bidirectional: true,
            kind: 'door',
            transitionLabel: 'Enter Hall',
            visualPortalPrompt: 'hall door',
            ...(spec.e01Requires ? { requiresFlag: spec.e01Requires } : {}),
          });
        }
        if (spec.e12Exists) {
          exits.push({
            id: 'r1--r2',
            fromRoomId: 'r1',
            toRoomId: 'r2',
            bidirectional: true,
            kind: 'door',
            transitionLabel: 'Enter Vault',
            visualPortalPrompt: 'vault door',
            ...(spec.e12Requires ? { requiresFlag: spec.e12Requires } : {}),
          });
        }

        const project = WalkWorldProjectSchema.parse({
          ...base,
          id: 'oracle-mini-town',
          startingRoomId: 'r0',
          rooms: [r0, r1, r2],
          exits,
          buildings: [],
          hubs: [],
          rpg: {
            enabled: true,
            seed: 42,
            rulesetId: 'standard-v1',
            playerName: 'Scout',
            playerCombatStats: { maxHp: 14, maxStamina: 6, might: 4, agility: 4, will: 3 },
            items: [],
            dialogues: [],
            quests: [
              {
                id: 'q-main',
                name: 'Reach Target',
                activeFromStart: true,
                stages: [
                  {
                    id: 'reach',
                    name: 'Reach target',
                    triggers: [
                      spec.questReqFlag
                        ? {
                            event: 'flag-set',
                            params: { flag: spec.questReqFlag },
                            effect: { type: 'complete', params: {} },
                          }
                        : {
                            event: 'zone-entered',
                            params: { zoneId: spec.questTargetRoom },
                            effect: { type: 'complete', params: {} },
                          },
                    ],
                  },
                ],
              },
            ],
          },
        });

        const audit = auditTownReachability(project);
        const auditRooms = new Set(audit.reachableRoomIds);
        const auditQuests = new Set(audit.completableQuests);

        // Real runtime BFS/greedy executor
        const session = CharterRpgSession.create(project)!;
        const visited = new Set<string>([session.locationId]);

        for (let pass = 0; pass < 4; pass++) {
          const curRoom = project.rooms.find((r) => r.id === session.locationId)!;
          for (const ia of curRoom.interactables) {
            session.inspectHotspot(curRoom.id, ia);
          }
          if (curRoom.id === 'r1' && spec.hasHostileInR1 && !session.hasFlag('defeated:guard-1')) {
            if (session.startEncounter()?.active) {
              for (let r = 0; r < 10 && session.hasActiveEncounter(); r++) {
                const res = session.submitEncounterAction('attack');
                if (res.outcome === 'defeat') {
                  session.rewindBeforeEncounter();
                  break;
                }
              }
            }
          }
          for (const { exit, targetId } of getConnectedExits(project, session.locationId)) {
            if (isExitLocked(exit, session.getActiveFlags())) continue;
            if (!session.hasActiveEncounter() && session.moveToRoom(targetId).allowed) {
              visited.add(session.locationId);
              const nr = project.rooms.find((r) => r.id === session.locationId)!;
              for (const ia of nr.interactables) session.inspectHotspot(nr.id, ia);
            }
          }
        }

        // Soundness invariant: nothing actually reached by runtime may be marked unreachable by town-audit
        for (const roomId of visited) {
          expect(
            auditRooms.has(roomId),
            `Audit soundness violation: runtime reached "${roomId}" but audit omitted it`,
          ).toBe(true);
        }
        const qView = session.getQuestJournalView().find((q) => q.questId === 'q-main');
        if (qView?.status === 'completed') {
          expect(
            auditQuests.has('q-main'),
            'Audit soundness violation: runtime completed q-main but audit marked it uncompletable',
          ).toBe(true);
        }

        session.dispose();
      }),
      {
        numRuns: ORACLE_RUNS,
        interruptAfterTimeLimit: 4_000,
        ...(OPTIONAL_SEED !== undefined ? { seed: OPTIONAL_SEED } : {}),
      },
    );
  });
});
