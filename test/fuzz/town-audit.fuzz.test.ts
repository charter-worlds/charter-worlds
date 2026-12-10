// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/town-audit.fuzz.test.ts
// Direct fast-check property-based fuzzing for joint monotone fixpoint reachability,
// locked-door 1.20 m deadband invariants, reticle tie-breaking, and rigid ΔM hotspot co-transforms.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ExitEdge, RoomNode, WalkWorldProject } from '../../src/shared/schema.js';
import {
  PortalTriggerGuard,
  coTransformPoseAndPortals,
  pickReticleTarget,
  type PortalTriggerCandidate,
  type ReticleCandidate,
  type SplatBasisPreset,
  type SplatTransform,
} from '../../src/shared/splat-math.js';
import { auditTownReachability } from '../../src/shared/town-audit.js';

const NUM_RUNS = Math.max(10, Number(process.env.CHARTER_FUZZ_RUNS ?? 250));
const FLAGS = ['flag_a', 'flag_b', 'flag_c', 'flag_d'] as const;

function buildFuzzRoom(id: string, interactables: RoomNode['interactables']): RoomNode {
  return {
    id,
    name: `Room ${id}`,
    scaleKind: 'interior-room',
    graphRect: { gridX: 0, gridY: 0, gridWidth: 10, gridHeight: 10 },
    povOpeningClause: 'First-person POV inside room',
    architectureAndMaterials: 'Stone walls',
    ambient: { timeOfDay: 'dusk', lightingPrompt: 'soft light', foleyAudioCues: [] },
    landmarks: [],
    occupants: [],
    interactables,
    neural: { causalRules: [] },
  };
}

describe('Fuzz: Joint Monotone Town Reachability, Locked-Door Deadband, Reticle & Hotspot ΔM', () => {
  it('enforces soundness, order-invariance, and monotonicity across arbitrary flag-gated room graphs', () => {
    const optFlagArb = fc.option(fc.constantFrom(...FLAGS), { nil: undefined });
    const graphArb = fc
      .integer({ min: 1, max: 5 })
      .chain((roomCount) => {
        const roomIds = Array.from({ length: roomCount }, (_, i) => `r${i}`);
        const iaArb = fc.array(
          fc.record({
            setsFlag: optFlagArb,
            requiresFlag: optFlagArb,
            hasInspect: fc.boolean(),
          }),
          { minLength: 0, maxLength: 3 },
        );
        const exitArb = fc.record({
          fromIdx: fc.integer({ min: 0, max: roomCount - 1 }),
          toIdx: fc.integer({ min: 0, max: roomCount - 1 }),
          bidirectional: fc.boolean(),
          requiresFlag: optFlagArb,
        });
        return fc.record({
          roomIds: fc.constant(roomIds),
          roomIas: fc.array(iaArb, { minLength: roomCount, maxLength: roomCount }),
          exits: fc.array(exitArb, { minLength: 0, maxLength: 7 }),
          extraStartFlag: fc.constantFrom(...FLAGS),
        });
      });

    fc.assert(
      fc.property(graphArb, ({ roomIds, roomIas, exits, extraStartFlag }) => {
        const rooms: RoomNode[] = roomIds.map((id, rIdx) =>
          buildFuzzRoom(
            id,
            roomIas[rIdx]!.map((ia, iIdx) => ({
              id: `${id}-ia-${iIdx}`,
              name: `Prop ${iIdx}`,
              visualPrompt: 'stone prop',
              distanceHint: 'midground',
              inspectText: ia.hasInspect ? 'A weathered inscription.' : undefined,
              setsFlag: ia.setsFlag,
              requiresFlag: ia.requiresFlag,
            })),
          ),
        );
        const exitEdges: ExitEdge[] = exits.map((ex, idx) => ({
          id: `e-${idx}`,
          fromRoomId: roomIds[ex.fromIdx]!,
          toRoomId: roomIds[ex.toIdx]!,
          bidirectional: ex.bidirectional,
          kind: 'door',
          visualPortalPrompt: 'doorway',
          transitionLabel: `Door ${idx}`,
          requiresFlag: ex.requiresFlag,
        }));

        const proj: Pick<WalkWorldProject, 'startingRoomId' | 'rooms' | 'exits'> = {
          startingRoomId: roomIds[0]!,
          rooms,
          exits: exitEdges,
        };

        const auditA = auditTownReachability(proj);
        // 1. Order invariance (reversed rooms & exits)
        const auditB = auditTownReachability({
          startingRoomId: proj.startingRoomId,
          rooms: [...rooms].reverse(),
          exits: [...exitEdges].reverse(),
        });
        expect(auditA.solvable).toBe(auditB.solvable);
        expect(auditA.reachableRoomIds).toEqual(auditB.reachableRoomIds);
        expect(auditA.obtainableFlags).toEqual(auditB.obtainableFlags);

        // 2. Starting room is always reachable
        expect(auditA.reachableRoomIds).toContain(proj.startingRoomId);

        // 3. Soundness: if solvable === true, all rooms are reachable and all required flags are obtainable
        if (auditA.solvable) {
          expect(auditA.reachableRoomIds.length).toBe(rooms.length);
          const obtained = new Set(auditA.obtainableFlags);
          for (const ex of exitEdges) {
            if (ex.requiresFlag) expect(obtained.has(ex.requiresFlag)).toBe(true);
          }
          for (const r of rooms) {
            for (const ia of r.interactables) {
              if (ia.requiresFlag) expect(obtained.has(ia.requiresFlag)).toBe(true);
            }
          }
        }

        // 4. Monotonicity: adding a free flag producer in startingRoomId never shrinks reachable rooms or flags
        const boostedRooms = rooms.map((r, idx) =>
          idx === 0
            ? {
                ...r,
                interactables: [
                  ...r.interactables,
                  {
                    id: 'boost-flag',
                    name: 'Boost',
                    visualPrompt: 'stone',
                    distanceHint: 'midground' as const,
                    setsFlag: extraStartFlag,
                  },
                ],
              }
            : r,
        );
        const boostedAudit = auditTownReachability({
          startingRoomId: proj.startingRoomId,
          rooms: boostedRooms,
          exits: exitEdges,
        });
        const boostedRoomsSet = new Set(boostedAudit.reachableRoomIds);
        const boostedFlagsSet = new Set(boostedAudit.obtainableFlags);
        for (const rId of auditA.reachableRoomIds) expect(boostedRoomsSet.has(rId)).toBe(true);
        for (const fl of auditA.obtainableFlags) expect(boostedFlagsSet.has(fl)).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('never fires triggeredExitId on locked portals and never fires lockedBumpExitId twice without retreating >= rearmRadius', () => {
    const stepArb = fc.array(fc.double({ min: 0.05, max: 0.45, noNaN: true }), {
      minLength: 2,
      maxLength: 12,
    });
    fc.assert(
      fc.property(stepArb, (deltas) => {
        const guard = new PortalTriggerGuard();
        const portal: PortalTriggerCandidate = {
          exitId: 'locked-exit',
          position: [0, 1.65, -2.5],
          triggerRadiusMeters: 0.75,
          walkThroughEnabled: true,
          locked: true,
        };
        guard.resetOnEntry([0, 1.65, 0], [portal]);

        let z = 0;
        let bumpCount = 0;
        for (const dz of deltas) {
          const prevZ = z;
          z -= dz; // monotonically advancing forward toward locked portal (never retreating!)
          const res = guard.evaluateStepWithEvents([0, 1.65, prevZ], [0, 1.65, z], [portal]);
          expect(res.triggeredExitId).toBeNull();
          if (res.lockedBumpExitId !== null) {
            bumpCount++;
          }
        }
        expect(bumpCount).toBeLessThanOrEqual(1);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('always prefers an uninspected unlocked hotspot over a locked portal inside the 0.18 NDC reticle cone', () => {
    const ndcInCone = fc.double({ min: -0.12, max: 0.12, noNaN: true });
    fc.assert(
      fc.property(
        ndcInCone,
        ndcInCone,
        ndcInCone,
        ndcInCone,
        fc.double({ min: 0.5, max: 10, noNaN: true }),
        fc.double({ min: 0.5, max: 10, noNaN: true }),
        (hx, hy, px, py, hd, pd) => {
          const list: ReticleCandidate[] = [
            { kind: 'portal', id: 'p-locked', ndcX: px, ndcY: py, distanceMeters: pd, visible: true, locked: true },
            {
              kind: 'hotspot',
              id: 'h-uninspected',
              ndcX: hx,
              ndcY: hy,
              distanceMeters: hd,
              visible: true,
              inspected: false,
              locked: false,
            },
          ];
          expect(pickReticleTarget(list)?.id).toBe('h-uninspected');
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('round-trips arbitrary 3D hotspotAnchors through ΔM = M_new * M_old^-1 and back', () => {
    const presetArb = fc.constantFrom<SplatBasisPreset>('opengl-y-up', 'opencv-y-down', 'z-up');
    const transformArb: fc.Arbitrary<SplatTransform> = fc.record({
      preset: presetArb,
      rotationDeg: fc.tuple(
        fc.double({ min: -180, max: 180, noNaN: true }),
        fc.double({ min: -180, max: 180, noNaN: true }),
        fc.double({ min: -180, max: 180, noNaN: true }),
      ),
      scale: fc.double({ min: 0.1, max: 10, noNaN: true }),
      offset: fc.tuple(
        fc.double({ min: -20, max: 20, noNaN: true }),
        fc.double({ min: -20, max: 20, noNaN: true }),
        fc.double({ min: -20, max: 20, noNaN: true }),
      ),
    });
    const ptArb = fc.tuple(
      fc.double({ min: -15, max: 15, noNaN: true }),
      fc.double({ min: -5, max: 10, noNaN: true }),
      fc.double({ min: -15, max: 15, noNaN: true }),
    );

    fc.assert(
      fc.property(transformArb, transformArb, ptArb, (t1, t2, pt) => {
        const fwd = coTransformPoseAndPortals({ hotspotAnchors: { h1: { position: pt } } }, t1, t2);
        const rev = coTransformPoseAndPortals({ hotspotAnchors: fwd.hotspotAnchors }, t2, t1);
        for (let i = 0; i < 3; i++) {
          expect(Math.abs(rev.hotspotAnchors!.h1!.position[i]! - pt[i]!)).toBeLessThan(0.05);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
