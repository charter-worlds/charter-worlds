// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/portal-guard.fuzz.test.ts
// Direct fast-check property-based fuzzing for PR 5B projectWorldToScreen() and PortalTriggerGuard hysteresis.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  PortalTriggerGuard,
  computePortalRearmRadius,
  computeViewMatrix,
  projectWorldToScreen,
  type PortalTriggerCandidate,
} from '../../src/shared/splat-math.js';
import { fuzzAssertOptions } from './fuzz-config.js';

const FUZZ_OPTIONS = fuzzAssertOptions(250);

const coordArb = fc.double({ min: -20, max: 20, noNaN: true, noDefaultInfinity: true });

describe('PR 5B Portal Projection & Trigger Guard Property Fuzzing (fast-check)', () => {
  it('guarantees strict frustum, opacity, and finite output invariants for projectWorldToScreen()', () => {
    fc.assert(
      fc.property(
        fc.record({
          x: coordArb,
          y: coordArb,
          z: coordArb,
          yawRad: fc.double({ min: -Math.PI, max: Math.PI, noNaN: true, noDefaultInfinity: true }),
          pitchRad: fc.double({ min: -1.15, max: 1.15, noNaN: true, noDefaultInfinity: true }),
        }),
        fc.tuple(coordArb, coordArb, coordArb),
        fc.double({ min: 0.4, max: 3.0, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 30, max: 110, noNaN: true, noDefaultInfinity: true }),
        (cam, worldPos, aspect, fovYDeg) => {
          const view = computeViewMatrix(cam, new Float32Array(16));
          const proj = projectWorldToScreen(worldPos, view, aspect, fovYDeg);

          expect(Number.isFinite(proj.distanceMeters)).toBe(true);
          expect(Number.isFinite(proj.opacity)).toBe(true);
          expect(proj.opacity).toBeGreaterThanOrEqual(0);
          expect(proj.opacity).toBeLessThanOrEqual(1);

          if (proj.visible) {
            expect(proj.distanceMeters).toBeLessThanOrEqual(12.001);
            expect(Math.abs(proj.ndcX)).toBeLessThanOrEqual(1.08);
            expect(Math.abs(proj.ndcY)).toBeLessThanOrEqual(1.08);
            expect(Number.isFinite(proj.uPct)).toBe(true);
            expect(Number.isFinite(proj.vPct)).toBe(true);
            expect(proj.scale).toBeGreaterThanOrEqual(0.72);
            expect(proj.scale).toBeLessThanOrEqual(1.15);
          } else {
            expect(proj.opacity).toBe(0);
          }
        },
      ),
      FUZZ_OPTIONS,
    );
  });

  it('never ping-pongs on arrival or fires when stepping away across arbitrary multi-step walks', () => {
    const stepDeltaArb = fc.tuple(
      fc.double({ min: -0.6, max: 0.6, noNaN: true, noDefaultInfinity: true }),
      fc.double({ min: -0.6, max: 0.6, noNaN: true, noDefaultInfinity: true }),
    );

    fc.assert(
      fc.property(
        fc.tuple(
          fc.double({ min: -3, max: 3, noNaN: true, noDefaultInfinity: true }),
          fc.double({ min: 0.5, max: 2.5, noNaN: true, noDefaultInfinity: true }),
          fc.double({ min: -3, max: 3, noNaN: true, noDefaultInfinity: true }),
        ),
        fc.double({ min: 0.25, max: 2.0, noNaN: true, noDefaultInfinity: true }),
        fc.array(stepDeltaArb, { minLength: 1, maxLength: 30 }),
        (arrival, triggerR, steps) => {
          // Place a return doorway RIGHT at arrival position to stress-test anti-ping-pong hysteresis
          const portal: PortalTriggerCandidate = {
            exitId: 'return-door',
            position: [arrival[0], arrival[1] - 0.15, arrival[2]],
            triggerRadiusMeters: triggerR,
            walkThroughEnabled: true,
          };
          const rearmR = computePortalRearmRadius(triggerR);
          const guard = new PortalTriggerGuard();
          guard.resetOnEntry(arrival, [portal]);

          let cur: [number, number, number] = [arrival[0], arrival[1], arrival[2]];
          let everExceededRearm = false;
          let triggerCount = 0;

          for (const [dx, dz] of steps) {
            const next: [number, number, number] = [cur[0] + dx, cur[1], cur[2] + dz];
            const dist3d = Math.hypot(
              portal.position[0] - next[0],
              portal.position[1] - next[1],
              portal.position[2] - next[2],
            );
            if (dist3d >= rearmR) {
              everExceededRearm = true;
            }

            const hit = guard.evaluateStep(cur, next, [portal]);
            if (hit !== null) {
              triggerCount++;
              // Must NEVER trigger before first leaving the spatial rearm deadband!
              expect(everExceededRearm).toBe(true);
              // Must NEVER trigger on a step moving away from the doorway!
              const dot = dx * (portal.position[0] - cur[0]) + dz * (portal.position[2] - cur[2]);
              expect(dot).toBeGreaterThan(0);
              // Must NEVER trigger while still within 0.15 m of arrival!
              expect(guard.hasMovedSinceEntry()).toBe(true);
            }
            cur = next;
          }

          // Must fire at most ONCE without clearTransition() / resetOnEntry()
          expect(triggerCount).toBeLessThanOrEqual(1);
        },
      ),
      FUZZ_OPTIONS,
    );
  });
});
