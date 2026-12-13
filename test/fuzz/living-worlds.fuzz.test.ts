// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/living-worlds.fuzz.test.ts
// Property-based fast-check fuzzing for PR 10A:
// 1. Pure UTF-8 SHA-256 parity vs Node `node:crypto` over arbitrary Unicode strings
// 2. Rigid ΔM round-trip + invariant collisionRadiusMeters on OccupantAnchor3D
// 3. Hostile JSON / snapshot-codec round-trip & safety invariants
// 4. Order-invariance and termination of the 5-pass polynomial RPG auditor

import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ProjectRpgConfig } from '../../src/shared/living-schema.js';
import type { ExitEdge, RoomNode, WalkWorldProject } from '../../src/shared/schema.js';
import { sha256Utf8 } from '../../src/shared/sha256.js';
import {
  SnapshotValidationError,
  parseAndValidateRpgSnapshot,
  serializeRpgSnapshot,
} from '../../src/shared/snapshot-codec.js';
import {
  coTransformPoseAndPortals,
  type SplatBasisPreset,
  type SplatTransform,
} from '../../src/shared/splat-math.js';
import { auditTownReachability } from '../../src/shared/town-audit.js';

const NUM_RUNS = Math.max(10, Number(process.env.CHARTER_FUZZ_RUNS ?? 200));

describe('Fuzz: PR 10A Living Worlds Core Invariants', () => {
  it('matches Node crypto SHA-256 identically on arbitrary UTF-8 strings', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 512 }), (s) => {
        const expected = createHash('sha256').update(s, 'utf8').digest('hex');
        expect(sha256Utf8(s)).toBe(expected);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('round-trips arbitrary occupantAnchors through ΔM and preserves physical collisionRadiusMeters', () => {
    const presetArb = fc.constantFrom<SplatBasisPreset>('opengl-y-up', 'opencv-y-down', 'z-up');
    // Keep X/Z tilt within ±60 deg so facingYawDeg stays outside gimbal-lock singularity for yaw invertibility
    const transformArb: fc.Arbitrary<SplatTransform> = fc.record({
      preset: presetArb,
      rotationDeg: fc.tuple(
        fc.double({ min: -45, max: 45, noNaN: true }),
        fc.double({ min: -180, max: 180, noNaN: true }),
        fc.double({ min: -45, max: 45, noNaN: true }),
      ),
      scale: fc.double({ min: 0.1, max: 5, noNaN: true }),
      offset: fc.tuple(
        fc.double({ min: -15, max: 15, noNaN: true }),
        fc.double({ min: -10, max: 10, noNaN: true }),
        fc.double({ min: -15, max: 15, noNaN: true }),
      ),
    });
    const ptArb = fc.tuple(
      fc.double({ min: -10, max: 10, noNaN: true }),
      fc.double({ min: -3, max: 6, noNaN: true }),
      fc.double({ min: -10, max: 10, noNaN: true }),
    );
    const colRArb = fc.double({ min: 0, max: 0.8, noNaN: true });
    const yawArb = fc.double({ min: -180, max: 180, noNaN: true });

    fc.assert(
      fc.property(transformArb, transformArb, ptArb, yawArb, colRArb, (t1, t2, pt, yaw, colR) => {
        const fwd = coTransformPoseAndPortals(
          {
            occupantAnchors: {
              npc1: {
                position: pt,
                facingYawDeg: yaw,
                collisionRadiusMeters: colR,
                interactRadiusMeters: 1.8,
                solid: true,
              },
            },
          },
          t1,
          t2,
        );
        expect(fwd.occupantAnchors!.npc1!.collisionRadiusMeters).toBe(colR);

        const rev = coTransformPoseAndPortals({ occupantAnchors: fwd.occupantAnchors }, t2, t1);
        expect(rev.occupantAnchors!.npc1!.collisionRadiusMeters).toBe(colR);
        for (let i = 0; i < 3; i++) {
          expect(Math.abs(rev.occupantAnchors!.npc1!.position[i]! - pt[i]!)).toBeLessThan(0.05);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('round-trips arbitrary valid snapshots and rejects arbitrary garbage JSON cleanly via SnapshotValidationError', () => {
    const safeScalarArb = fc.oneof(
      fc.string({ maxLength: 40 }),
      fc.integer({ min: -10_000, max: 10_000 }),
      fc.boolean(),
    );
    const safeKeyArb = fc
      .stringMatching(/^[a-z][a-z0-9_]{0,12}$/)
      .filter((k) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype');

    fc.assert(
      fc.property(
        fc.dictionary(safeKeyArb, safeScalarArb, { maxKeys: 12 }),
        fc.tuple(
          fc.double({ min: -50, max: 50, noNaN: true }),
          fc.double({ min: -5, max: 20, noNaN: true }),
          fc.double({ min: -50, max: 50, noNaN: true }),
        ),
        fc.double({ min: -180, max: 180, noNaN: true }),
        fc.double({ min: -80, max: 80, noNaN: true }),
        (globals, pos, yaw, pitch) => {
          const { snapshot, json } = serializeRpgSnapshot({
            worldId: 'fuzz-world',
            contentPackHash: 'a'.repeat(32),
            roomId: 'r0',
            pose: { position: pos, yawDeg: yaw, pitchDeg: pitch },
            engineState: { tick: 1, globals },
            savedAt: '2026-12-12T00:00:00.000Z',
          });
          const parsed = parseAndValidateRpgSnapshot(json, {
            expectedWorldId: 'fuzz-world',
            expectedContentPackHash: 'a'.repeat(32),
          });
          expect(parsed.snapshot.stateHash).toBe(snapshot.stateHash);
          expect(parsed.snapshot.engineState).toEqual(snapshot.engineState);
        },
      ),
      { numRuns: NUM_RUNS },
    );

    // Hostile arbitrary string fuzzing never throws uncaught non-SnapshotValidationError
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }), (raw) => {
        try {
          parseAndValidateRpgSnapshot(raw);
        } catch (err) {
          expect(err).toBeInstanceOf(SnapshotValidationError);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('maintains deterministic order-invariance across arbitrary 5-pass RPG graphs with items, dialogues, and skill checks', () => {
    const flagArb = fc.constantFrom('f1', 'f2', 'f3');
    const itemArb = fc.constantFrom('key_a', 'key_b');

    const scenarioArb = fc.record({
      lockFlag: fc.option(flagArb, { nil: undefined }),
      c1Flag: flagArb,
      c2Flag: flagArb,
      c1Item: fc.option(itemArb, { nil: undefined }),
      retryable: fc.boolean(),
      useSkillCheck: fc.boolean(),
      startSupply: fc.integer({ min: 0, max: 2 }),
    });

    fc.assert(
      fc.property(scenarioArb, (sc) => {
        const rooms: RoomNode[] = [
          {
            id: 'r0',
            name: 'Entry',
            scaleKind: 'interior-room',
            graphRect: { gridX: 0, gridY: 0, gridWidth: 8, gridHeight: 8 },
            povOpeningClause: 'First-person POV inside Entry',
            architectureAndMaterials: 'Stone',
            ambient: { timeOfDay: 'dusk', lightingPrompt: 'dim', foleyAudioCues: [] },
            landmarks: [],
            occupants: [
              {
                id: 'npc0',
                name: 'Guide',
                role: 'npc',
                appearancePrompt: 'robed guide',
                waitForTrigger: true,
                dialogueId: 'd0',
              },
            ],
            interactables: [
              { id: 'box', name: 'Box', visualPrompt: 'box', distanceHint: 'midground' },
            ],
            neural: {
              causalRules: [],
              bakedSplat: {
                relativePath: 'splats/r0.ply',
                format: 'ply',
                byteLength: 512,
                sha256: 'b'.repeat(64),
                hotspotAnchors: {
                  box: {
                    position: [0, 1, -2],
                    propMachine: {
                      initialState: 'closed',
                      states: [
                        { id: 'closed', visible: true },
                        { id: 'open', visible: true },
                        { id: 'jammed', visible: true },
                      ],
                      transitions: [
                        {
                          id: 't1',
                          fromState: 'closed',
                          toState: 'open',
                          consumesItems: sc.c1Item ? [sc.c1Item] : undefined,
                          setsFlags: [sc.c2Flag],
                          skillCheck: sc.useSkillCheck
                            ? { expression: '1d20', dc: 12, retryable: sc.retryable, failState: 'jammed' }
                            : undefined,
                        },
                      ],
                    },
                  },
                },
                provenance: {
                  generatorId: 'local-upload',
                  bakedAt: '2026-12-12T00:00:00.000Z',
                  license: 'CC0-1.0',
                  commercialUseAllowed: true,
                },
              },
            },
          },
          {
            id: 'r1',
            name: 'Vault',
            scaleKind: 'interior-room',
            graphRect: { gridX: 8, gridY: 0, gridWidth: 8, gridHeight: 8 },
            povOpeningClause: 'First-person POV inside Vault',
            architectureAndMaterials: 'Stone',
            ambient: { timeOfDay: 'dusk', lightingPrompt: 'dim', foleyAudioCues: [] },
            landmarks: [],
            occupants: [],
            interactables: [],
            neural: { causalRules: [] },
          },
        ];

        const exits: ExitEdge[] = [
          {
            id: 'r0--r1',
            fromRoomId: 'r0',
            toRoomId: 'r1',
            bidirectional: true,
            kind: 'door',
            visualPortalPrompt: 'door',
            transitionLabel: 'Enter Vault',
            requiresFlag: sc.lockFlag,
          },
        ];

        const rpg: ProjectRpgConfig = {
          enabled: true,
          seed: 1,
          rulesetId: 'standard-v1',
          playerName: 'Traveler',
          savePersistence: 'opt-in-browser',
          items: [{ id: 'key_a', name: 'Key A', initialSupply: sc.startSupply }],
          dialogues: [
            {
              id: 'd0',
              speakers: ['npc0'],
              entryNodeId: 'n0',
              nodes: {
                n0: {
                  id: 'n0',
                  text: 'Choose.',
                  choices: [
                    {
                      id: 'c1',
                      text: 'Path 1',
                      nextNodeId: 'n1',
                      effects: [{ type: 'set-flag', params: { flag: sc.c1Flag } }],
                    },
                    {
                      id: 'c2',
                      text: 'Path 2',
                      nextNodeId: 'n2',
                      effects: [{ type: 'give-item', params: { itemId: 'key_b', count: 1 } }],
                    },
                  ],
                },
                n1: { id: 'n1', text: 'End 1' },
                n2: { id: 'n2', text: 'End 2' },
              },
            },
          ],
          quests: [],
        };

        const projA: Pick<WalkWorldProject, 'startingRoomId' | 'rooms' | 'exits' | 'rpg'> = {
          startingRoomId: 'r0',
          rooms,
          exits,
          rpg,
        };
        const projB: Pick<WalkWorldProject, 'startingRoomId' | 'rooms' | 'exits' | 'rpg'> = {
          startingRoomId: 'r0',
          rooms: [...rooms].reverse(),
          exits: [...exits].reverse(),
          rpg,
        };

        const resA = auditTownReachability(projA);
        const resB = auditTownReachability(projB);
        expect(resA.solvable).toBe(resB.solvable);
        expect(resA.reachableRoomIds).toEqual(resB.reachableRoomIds);
        expect(resA.obtainableFlags).toEqual(resB.obtainableFlags);
        expect(resA.obtainableItems).toEqual(resB.obtainableItems);
        expect(resA.findings.map((f) => f.code).sort()).toEqual(resB.findings.map((f) => f.code).sort());
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
