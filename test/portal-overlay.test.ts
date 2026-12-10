// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/portal-overlay.test.ts
// Unit tests for PR 5B PortalAnchor3D schema, zero-React PortalOverlayController isolation,
// projectWorldToScreen(), computePortalAheadPosition(), PortalTriggerGuard hysteresis,
// and SplatTransform co-transform locking of portalAnchors.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BakedSplatRefSchema, PortalAnchor3DSchema } from '../src/shared/schema.js';
import {
  DEFAULT_SPLAT_FOV_Y_DEG,
  PortalTriggerGuard,
  coTransformPoseAndPortals,
  computePortalAheadPosition,
  computePortalRearmRadius,
  computeViewMatrix,
  projectWorldToScreen,
  type PortalTriggerCandidate,
  type SplatTransform,
} from '../src/shared/splat-math.js';

function expectClose(actual: number, expected: number, eps = 1e-3): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(eps);
}

describe('PR 5B PortalAnchor3D Schema & Zero-React Overlay Isolation', () => {
  it('validates PortalAnchor3D defaults/bounds and stores per-room bidirectional anchors on BakedSplatRef', () => {
    const defaults = PortalAnchor3DSchema.parse({ position: [0, 1.5, -2.5] });
    expect(defaults).toEqual({
      position: [0, 1.5, -2.5],
      triggerRadiusMeters: 0.75,
      walkThroughEnabled: true,
    });

    expect(() =>
      PortalAnchor3DSchema.parse({ position: [0, 1, -2], triggerRadiusMeters: 0.1 }),
    ).toThrow();
    expect(() =>
      PortalAnchor3DSchema.parse({ position: [0, 1, -2], triggerRadiusMeters: 3.5 }),
    ).toThrow();

    const roomASplat = BakedSplatRefSchema.parse({
      relativePath: 'splats/room-a.spz',
      format: 'spz',
      byteLength: 4096,
      sha256: 'a'.repeat(64),
      portalAnchors: {
        'a--b': { position: [0, 1.5, -3.0], label: 'Enter Chapel Nave' },
      },
      provenance: { generatorId: 'synthetic-chapel-sample', bakedAt: '2026-12-10T00:00:00.000Z' },
    });

    const roomBSplat = BakedSplatRefSchema.parse({
      relativePath: 'splats/room-b.spz',
      format: 'spz',
      byteLength: 4096,
      sha256: 'b'.repeat(64),
      portalAnchors: {
        'a--b': { position: [0.5, 1.5, 2.8], label: 'Return to Entrance', walkThroughEnabled: false },
      },
      provenance: { generatorId: 'synthetic-chapel-sample', bakedAt: '2026-12-10T00:00:00.000Z' },
    });

    expect(roomASplat.portalAnchors?.['a--b']?.position).toEqual([0, 1.5, -3.0]);
    expect(roomBSplat.portalAnchors?.['a--b']?.position).toEqual([0.5, 1.5, 2.8]);
    expect(roomBSplat.portalAnchors?.['a--b']?.walkThroughEnabled).toBe(false);
  });

  it('enforces zero React imports in shared src/client/portal-overlay.ts', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/client/portal-overlay.ts'), 'utf8');
    expect(src).not.toMatch(/from\s+['"]react['"]/i);
    expect(src).not.toMatch(/import\s+.*react/i);
  });
});

describe('PR 5B projectWorldToScreen & computePortalAheadPosition', () => {
  it('projects dead-ahead points accurately, enforces strict frustum hides, and computes distance x gaze fade', () => {
    const view = computeViewMatrix(
      { x: 0, y: 1.65, z: 0, yawRad: 0, pitchRad: 0 },
      new Float32Array(16),
    );
    const aspect = 16 / 9;

    // 1. Dead ahead at 2 m
    const center = projectWorldToScreen([0, 1.65, -2.0], view, aspect, DEFAULT_SPLAT_FOV_Y_DEG);
    expect(center.visible).toBe(true);
    expectClose(center.uPct, 50, 0.01);
    expectClose(center.vPct, 50, 0.01);
    expectClose(center.distanceMeters, 2.0, 0.01);
    expectClose(center.opacity, 1.0, 0.01);

    // 2. Behind camera (+Z) -> hidden
    const behind = projectWorldToScreen([0, 1.65, 2.0], view, aspect);
    expect(behind.visible).toBe(false);
    expect(behind.opacity).toBe(0);

    // 3. Inside near plane (-0.1 m) -> hidden
    const tooClose = projectWorldToScreen([0, 1.65, -0.1], view, aspect);
    expect(tooClose.visible).toBe(false);

    // 4. Beyond max distance (13 m > 12 m) -> hidden
    const tooFar = projectWorldToScreen([0, 1.65, -13.0], view, aspect);
    expect(tooFar.visible).toBe(false);

    // 5. Off-frustum horizontally -> hidden
    const offSide = projectWorldToScreen([10, 1.65, -2.0], view, aspect);
    expect(offSide.visible).toBe(false);

    // 6. Midpoint distance fade (9 m between 6 m and 12 m -> distFade = 0.5)
    const midFar = projectWorldToScreen([0, 1.65, -9.0], view, aspect);
    expect(midFar.visible).toBe(true);
    expectClose(midFar.opacity, 0.5, 0.02);

    // 7. Off-center gaze fade inside 6 m (42%..100%)
    const offCenter = projectWorldToScreen([1.4, 1.65, -2.0], view, aspect);
    expect(offCenter.visible).toBe(true);
    expect(offCenter.uPct).toBeGreaterThan(70);
    expect(offCenter.opacity).toBeGreaterThanOrEqual(0.42);
    expect(offCenter.opacity).toBeLessThan(1.0);

    // 8. Narrower FOV (58° vs 62°) pushes off-center point outward
    const narrowed = projectWorldToScreen([1.4, 1.65, -2.0], view, aspect, 58);
    expect(narrowed.visible).toBe(true);
    expect(narrowed.uPct).toBeGreaterThan(offCenter.uPct);
  });

  it('places portals cleanly ahead of camera along XZ forward and clamps reach to moveRadiusMeters', () => {
    expect(
      computePortalAheadPosition({ position: [0, 1.65, 0], yawDeg: 0, moveRadiusMeters: 3.5 }, 2.0),
    ).toEqual([0, 1.5, -2]);

    // yaw = 90° faces -X
    expect(
      computePortalAheadPosition({ position: [1, 1.65, 2], yawDeg: 90, moveRadiusMeters: 3.5 }, 2.0),
    ).toEqual([-1, 1.5, 2]);

    // Clamps requested distance to moveRadiusMeters (1.2 m)
    expect(
      computePortalAheadPosition({ position: [0, 1.65, 0], yawDeg: 180, moveRadiusMeters: 1.2 }, 5.0),
    ).toEqual([0, 1.5, 1.2]);
  });
});

describe('PR 5B PortalTriggerGuard Spatial + Movement Hysteresis', () => {
  it('prevents ping-pong teleport on arrival, requires stepping past rearmRadius, and ignores walking away', () => {
    const portal: PortalTriggerCandidate = {
      exitId: 'nave--entrance',
      position: [0, 1.5, 0],
      triggerRadiusMeters: 0.75,
      walkThroughEnabled: true,
    };
    expect(computePortalRearmRadius(0.75)).toBe(1.2);
    expect(computePortalRearmRadius(1.0)).toBe(1.45);

    const guard = new PortalTriggerGuard();
    // Spawn directly on top of the return doorway -> starts DISARMED
    guard.resetOnEntry([0, 1.65, 0], [portal]);
    expect(guard.isPortalArmed('nave--entrance')).toBe(false);
    expect(guard.hasMovedSinceEntry()).toBe(false);

    // Small jitters inside rearm radius (< 1.2 m) never trigger
    expect(guard.evaluateStep([0, 1.65, 0], [0, 1.65, -0.3], [portal])).toBeNull();
    expect(guard.hasMovedSinceEntry()).toBe(true);
    expect(guard.isPortalArmed('nave--entrance')).toBe(false);
    expect(guard.evaluateStep([0, 1.65, -0.3], [0, 1.65, -0.1], [portal])).toBeNull();

    // Walk away past rearmRadius (1.35 m > 1.20 m) -> arms portal cleanly without triggering
    expect(guard.evaluateStep([0, 1.65, -0.1], [0, 1.65, -1.35], [portal])).toBeNull();
    expect(guard.isPortalArmed('nave--entrance')).toBe(true);

    // Walking further away from portal NEVER triggers
    expect(guard.evaluateStep([0, 1.65, -1.35], [0, 1.65, -1.6], [portal])).toBeNull();

    // Turning around and walking INTO portal (dot > 0, dist 0.6 m <= 0.75 m) triggers!
    expect(guard.evaluateStep([0, 1.65, -1.0], [0, 1.65, -0.6], [portal])).toBe('nave--entrance');

    // While in transition, subsequent frames never double-fire
    expect(guard.evaluateStep([0, 1.65, -0.6], [0, 1.65, -0.2], [portal])).toBeNull();
    guard.clearTransition();
    expect(guard.isPortalArmed('nave--entrance')).toBe(false);
  });

  it('respects walkThroughEnabled=false, vertical tolerance |dy|<=1.6m, and picks closest eligible portal', () => {
    const disabledPortal: PortalTriggerCandidate = {
      exitId: 'locked-door',
      position: [0, 1.5, -2.0],
      triggerRadiusMeters: 0.9,
      walkThroughEnabled: false,
    };
    const upstairsPortal: PortalTriggerCandidate = {
      exitId: 'upper-loft',
      position: [0, 4.0, -2.0],
      triggerRadiusMeters: 0.9,
      walkThroughEnabled: true,
    };
    const activeNear: PortalTriggerCandidate = {
      exitId: 'crypt-stairs',
      position: [0, 1.5, -2.2],
      triggerRadiusMeters: 0.9,
      walkThroughEnabled: true,
    };
    const activeFarther: PortalTriggerCandidate = {
      exitId: 'alcove-arch',
      position: [0, 1.5, -2.5],
      triggerRadiusMeters: 0.9,
      walkThroughEnabled: true,
    };

    const guard = new PortalTriggerGuard();
    guard.resetOnEntry([0, 1.65, 0], [disabledPortal, upstairsPortal]);
    // Step into disabled + upstairs portals -> neither fires
    expect(
      guard.evaluateStep([0, 1.65, -1.0], [0, 1.65, -1.8], [disabledPortal, upstairsPortal]),
    ).toBeNull();

    // Dynamically added portal (previously unseen by resetOnEntry) arms cleanly if outside rearmRadius
    expect(
      guard.evaluateStep(
        [0, 1.65, -1.5],
        [0, 1.65, -1.9],
        [disabledPortal, upstairsPortal, activeFarther, activeNear],
      ),
    ).toBe('crypt-stairs');
  });

  it('co-transforms placed portalAnchors rigidly when SplatTransform updates', () => {
    const oldT: SplatTransform = {
      preset: 'opengl-y-up',
      rotationDeg: [0, 0, 0],
      scale: 1,
      offset: [0, 0, 0],
    };
    const newT: SplatTransform = {
      preset: 'opencv-y-down',
      rotationDeg: [0, 0, 0],
      scale: 2,
      offset: [0, 3, 0],
    };

    const res = coTransformPoseAndPortals(
      {
        portalAnchors: {
          'exit-nave': {
            position: [1, 1, -2],
            label: 'Nave Door',
            triggerRadiusMeters: 0.75,
            walkThroughEnabled: true,
          },
        },
      },
      oldT,
      newT,
    );

    // (1, 1, -2) -> R_x(180°) (1, -1, 2) -> *2 (2, -2, 4) -> + (0, 3, 0) = (2, 1, 4)
    expect(res.portalAnchors?.['exit-nave']?.position).toEqual([2, 1, 4]);
    expect(res.portalAnchors?.['exit-nave']?.triggerRadiusMeters).toBe(1.5);
    expect(res.portalAnchors?.['exit-nave']?.label).toBe('Nave Door');
    expect(res.portalAnchors?.['exit-nave']?.walkThroughEnabled).toBe(true);
  });
});
