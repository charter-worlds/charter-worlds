// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/town-audit.test.ts
// Real-boundary & unit verification for PR 6A: backward-compatible hotspot/flag schema,
// joint monotone fixpoint reachability audit, rigid ΔM hotspot co-transform, locked-door
// 1.20 m deadband, reticle tie-breaking, and real `bundle inspect` CLI soft-lock reporting.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectStore } from '../src/server/project-store.js';
import { exportProjectBundle, inspectProjectBundle } from '../src/server/tar-bundle.js';
import {
  BakedSplatRefSchema,
  ExitEdgeSchema,
  RoomInteractableSchema,
  SIDECAR_SUBMIT_ACTION_ALLOWED_KEYS,
  WalkWorldProjectSchema,
  createStarterTownProject,
  type RoomNode,
  type WalkWorldProject,
} from '../src/shared/schema.js';
import { generateSyntheticChapelSplatPly } from '../src/shared/splat-codec.js';
import {
  PortalTriggerGuard,
  coTransformPoint,
  coTransformPoseAndPortals,
  computePinZIndex,
  pickReticleTarget,
  type PortalTriggerCandidate,
  type ReticleCandidate,
  type SplatTransform,
} from '../src/shared/splat-math.js';
import {
  auditTownReachability,
  countDiscoverableInteractables,
  isExitLocked,
  isInteractableLocked,
} from '../src/shared/town-audit.js';

const CLI_DIST_PATH = resolve(process.cwd(), 'dist/server/cli.js');
const tempDirs: string[] = [];

function createTempDir(prefix = 'charter-audit-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeMinimalRoom(id: string, name: string, interactables: RoomNode['interactables'] = []): RoomNode {
  return {
    id,
    name,
    scaleKind: 'interior-room',
    graphRect: { gridX: 0, gridY: 0, gridWidth: 10, gridHeight: 10 },
    povOpeningClause: `First-person POV inside ${name}`,
    architectureAndMaterials: 'Weathered limestone walls and flagstone floor.',
    ambient: {
      timeOfDay: 'dusk',
      lightingPrompt: 'soft warm candlelight',
      foleyAudioCues: ['footsteps on stone'],
    },
    landmarks: [],
    occupants: [],
    interactables,
    neural: { causalRules: [] },
  };
}

function makeProject(
  rooms: RoomNode[],
  exits: WalkWorldProject['exits'],
  startingRoomId = rooms[0]!.id,
): WalkWorldProject {
  return WalkWorldProjectSchema.parse({
    schemaVersion: '1.0.0',
    id: 'audit-test-world',
    name: 'Audit Test World',
    genre: 'dark gothic',
    tones: ['solemn'],
    artDirectionPrompt: 'painterly oil gouache, crisp architectural silhouettes',
    startingRoomId,
    districts: [],
    rooms,
    exits,
    buildings: [],
    hubs: [],
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('PR 6A Schema Extensions & Backward Compatibility', () => {
  it('validates optional hotspot/flag fields on RoomInteractable, ExitEdge, and BakedSplatRef while keeping Sidecar allowlist untouched', () => {
    expect(SIDECAR_SUBMIT_ACTION_ALLOWED_KEYS).toEqual([
      'verb',
      'targetIds',
      'toolId',
      'parameters',
      'actorId',
    ]);

    const ia = RoomInteractableSchema.parse({
      id: 'lantern-pedestal',
      name: 'Lantern Pedestal',
      visualPrompt: 'An iron pedestal holding a weathered storm lantern',
      distanceHint: 'midground',
      inspectText: 'Tucked beneath the rusted oil reservoir sits a heavy brass nave key.',
      setsFlag: 'nave_key',
      iconKind: 'key',
    });
    expect(ia.setsFlag).toBe('nave_key');
    expect(ia.iconKind).toBe('key');

    // Invalid flag IDs with spaces or path chars are rejected
    expect(() =>
      RoomInteractableSchema.parse({
        id: 'bad',
        name: 'Bad',
        visualPrompt: 'x',
        distanceHint: 'far',
        setsFlag: '../evil flag',
      }),
    ).toThrow();

    const exit = ExitEdgeSchema.parse({
      id: 'court--nave',
      fromRoomId: 'courtyard',
      toRoomId: 'nave',
      bidirectional: true,
      kind: 'archway',
      visualPortalPrompt: 'heavy arched oak chapel door',
      transitionLabel: 'Enter Chapel Nave',
      requiresFlag: 'nave_key',
      lockedMessage: 'The iron bolt on the chapel door is drawn tight.',
    });
    expect(exit.requiresFlag).toBe('nave_key');
    expect(exit.lockedMessage).toContain('iron bolt');

    const splat = BakedSplatRefSchema.parse({
      relativePath: 'splats/courtyard.ply',
      format: 'ply',
      byteLength: 4096,
      sha256: 'a'.repeat(64),
      hotspotAnchors: {
        'lantern-pedestal': { position: [1.2, 1.4, -2.5] },
      },
      provenance: { generatorId: 'local-upload', bakedAt: '2026-12-10T00:00:00.000Z' },
    });
    expect(splat.hotspotAnchors?.['lantern-pedestal']?.position).toEqual([1.2, 1.4, -2.5]);
  });
});

describe('PR 6A Joint Monotone Fixpoint Town Reachability Audit', () => {
  it('solves multi-step chained flag progression (interactable -> flag -> interactable -> flag -> exit)', () => {
    const project = makeProject(
      [
        makeMinimalRoom('room-a', 'Courtyard', [
          {
            id: 'note',
            name: 'Note',
            visualPrompt: 'a folded note',
            distanceHint: 'midground',
            inspectText: 'The vestry code is etched under the lantern.',
            setsFlag: 'has_hint',
            iconKind: 'clue',
          },
          {
            id: 'lockbox',
            name: 'Iron Lockbox',
            visualPrompt: 'a small lockbox',
            distanceHint: 'midground',
            inspectText: 'Inside rests the tarnished chapel key.',
            requiresFlag: 'has_hint',
            setsFlag: 'chapel_key',
            iconKind: 'key',
          },
        ]),
        makeMinimalRoom('room-b', 'Chapel Nave', [
          {
            id: 'ledger',
            name: 'Altar Ledger',
            visualPrompt: 'an open parchment ledger',
            distanceHint: 'far',
            inspectText: 'A solemn record of the abbey watch.',
            setsFlag: 'read_ledger',
            iconKind: 'lore',
          },
        ]),
      ],
      [
        {
          id: 'a--b',
          fromRoomId: 'room-a',
          toRoomId: 'room-b',
          bidirectional: true,
          kind: 'door',
          visualPortalPrompt: 'heavy oak chapel door',
          transitionLabel: 'Enter Chapel Nave',
          requiresFlag: 'chapel_key',
          lockedMessage: 'Locked tight.',
        },
      ],
    );

    const audit = auditTownReachability(project);
    expect(audit.solvable).toBe(true);
    expect(audit.reachableRoomIds).toEqual(['room-a', 'room-b']);
    expect(audit.obtainableFlags).toEqual(['chapel_key', 'has_hint', 'read_ledger']);
    expect(audit.discoverableCount).toBe(3);
    expect(countDiscoverableInteractables(project)).toBe(3);
    // Pure lore flag `read_ledger` is reported as non-blocking info, not error
    expect(audit.findings).toHaveLength(1);
    expect(audit.findings[0]?.code).toBe('DISCOVERY_FLAG');
    expect(audit.findings[0]?.severity).toBe('info');
    expect(audit.findings[0]?.flag).toBe('read_ledger');

    // Shared lock helpers agree identically
    const emptyFlags = new Set<string>();
    const withHint = new Set<string>(['has_hint']);
    const withKey = new Set<string>(['chapel_key']);
    expect(isExitLocked(project.exits[0]!, emptyFlags)).toBe(true);
    expect(isExitLocked(project.exits[0]!, withKey)).toBe(false);
    expect(isInteractableLocked(project.rooms[0]!.interactables[1]!, emptyFlags)).toBe(true);
    expect(isInteractableLocked(project.rooms[0]!.interactables[1]!, withHint)).toBe(false);
  });

  it('detects CIRCULAR_FLAG_SOFTLOCK (key behind the locked door it opens), MISSING_FLAG_PRODUCER, DISCONNECTED_ROOM, and ORPHAN_HOTSPOT_ANCHOR', () => {
    // 1. Key behind locked door (circular soft-lock)
    const circular = makeProject(
      [
        makeMinimalRoom('entry', 'Entry'),
        makeMinimalRoom('vault', 'Vault', [
          {
            id: 'vault-key',
            name: 'Vault Key',
            visualPrompt: 'key on pedestal',
            distanceHint: 'midground',
            setsFlag: 'vault_key',
          },
        ]),
      ],
      [
        {
          id: 'entry--vault',
          fromRoomId: 'entry',
          toRoomId: 'vault',
          bidirectional: true,
          kind: 'gate',
          visualPortalPrompt: 'iron gate',
          transitionLabel: 'Enter Vault',
          requiresFlag: 'vault_key',
        },
      ],
    );
    const circularAudit = auditTownReachability(circular);
    expect(circularAudit.solvable).toBe(false);
    expect(circularAudit.findings.some((f) => f.code === 'CIRCULAR_FLAG_SOFTLOCK')).toBe(true);
    expect(circularAudit.reachableRoomIds).toEqual(['entry']);

    // 2. Missing flag producer + disconnected room + orphan hotspot anchor
    const roomA = makeMinimalRoom('room-a', 'Room A', [
      {
        id: 'chest',
        name: 'Locked Chest',
        visualPrompt: 'banded chest',
        distanceHint: 'midground',
        requiresFlag: 'nonexistent_key',
      },
    ]);
    roomA.neural.bakedSplat = {
      relativePath: 'splats/room-a.ply',
      format: 'ply',
      byteLength: 1024,
      sha256: 'b'.repeat(64),
      hotspotAnchors: {
        'deleted-prop-id': { position: [0, 1.5, -2] },
      },
      provenance: {
        generatorId: 'local-upload',
        bakedAt: '2026-12-10T00:00:00.000Z',
        license: 'CC0-1.0',
        commercialUseAllowed: true,
      },
    };
    const roomB = makeMinimalRoom('room-b', 'Disconnected Island');
    const broken = makeProject(
      [roomA, roomB],
      [
        {
          id: 'self-locked',
          fromRoomId: 'room-a',
          toRoomId: 'room-a',
          bidirectional: false,
          kind: 'door',
          visualPortalPrompt: 'sealed hatch',
          transitionLabel: 'Open Hatch',
          requiresFlag: 'typo_flag',
        },
      ],
    );
    const brokenAudit = auditTownReachability(broken);
    expect(brokenAudit.solvable).toBe(false);
    const codes = new Set(brokenAudit.findings.map((f) => f.code));
    expect(codes.has('MISSING_FLAG_PRODUCER')).toBe(true);
    expect(codes.has('DISCONNECTED_ROOM')).toBe(true);
    expect(codes.has('ORPHAN_HOTSPOT_ANCHOR')).toBe(true);
  });
});

describe('PR 6A Rigid ΔM Hotspot Co-Transform, Locked-Door 1.20m Deadband & Reticle Priority', () => {
  it('rigidly co-transforms hotspotAnchors alongside portalAnchors across SplatTransform updates', () => {
    const oldT: SplatTransform = {
      preset: 'opengl-y-up',
      rotationDeg: [0, 0, 0],
      scale: 1,
      offset: [0, 0, 0],
    };
    const newT: SplatTransform = {
      preset: 'opencv-y-down',
      rotationDeg: [10, 45, -5],
      scale: 1.5,
      offset: [2.0, -0.8, 1.25],
    };

    const origHotspot: [number, number, number] = [1.2, 1.45, -2.6];
    const forward = coTransformPoseAndPortals(
      {
        hotspotAnchors: {
          lantern: { position: origHotspot },
        },
      },
      oldT,
      newT,
    );
    const expected = coTransformPoint(origHotspot, oldT, newT);
    expect(forward.hotspotAnchors?.lantern?.position).toEqual(expected);

    // Round-trip invertibility
    const back = coTransformPoseAndPortals(
      { hotspotAnchors: forward.hotspotAnchors },
      newT,
      oldT,
    );
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(back.hotspotAnchors!.lantern!.position[i]! - origHotspot[i]!)).toBeLessThan(0.01);
    }
  });

  it('latches locked-door walk-up bumps with >=1.20 m rearm deadband (zero 60 FPS spam)', () => {
    const guard = new PortalTriggerGuard();
    const lockedPortal: PortalTriggerCandidate = {
      exitId: 'crypt-gate',
      position: [0, 1.65, -2.0],
      triggerRadiusMeters: 0.75, // rearm = max(1.20, 0.75 + 0.45) = 1.20 m
      walkThroughEnabled: true,
      locked: true,
    };

    guard.resetOnEntry([0, 1.65, 0], [lockedPortal]);

    // Step forward into trigger radius -> fires lockedBumpExitId ONCE (never triggeredExitId!)
    const bump1 = guard.evaluateStepWithEvents([0, 1.65, -1.1], [0, 1.65, -1.4], [lockedPortal]);
    expect(bump1).toEqual({ triggeredExitId: null, lockedBumpExitId: 'crypt-gate' });

    // Holding W inside trigger radius -> silenced!
    const hold1 = guard.evaluateStepWithEvents([0, 1.65, -1.4], [0, 1.65, -1.6], [lockedPortal]);
    const hold2 = guard.evaluateStepWithEvents([0, 1.65, -1.6], [0, 1.65, -1.8], [lockedPortal]);
    expect(hold1).toEqual({ triggeredExitId: null, lockedBumpExitId: null });
    expect(hold2).toEqual({ triggeredExitId: null, lockedBumpExitId: null });

    // Step back slightly (still within 1.20 m rearm radius: dist = 0.9 m) -> still disarmed
    const partialBack = guard.evaluateStepWithEvents([0, 1.65, -1.8], [0, 1.65, -1.1], [lockedPortal]);
    expect(partialBack).toEqual({ triggeredExitId: null, lockedBumpExitId: null });
    const bumpTooSoon = guard.evaluateStepWithEvents([0, 1.65, -1.1], [0, 1.65, -1.4], [lockedPortal]);
    expect(bumpTooSoon).toEqual({ triggeredExitId: null, lockedBumpExitId: null });

    // Back outside 1.20 m rearm radius (z = -0.5 -> dist = 1.5 m) -> re-arms, next approach fires ONCE again
    guard.evaluateStepWithEvents([0, 1.65, -1.4], [0, 1.65, -0.5], [lockedPortal]);
    expect(guard.isPortalArmed('crypt-gate')).toBe(true);
    const bump2 = guard.evaluateStepWithEvents([0, 1.65, -1.1], [0, 1.65, -1.4], [lockedPortal]);
    expect(bump2).toEqual({ triggeredExitId: null, lockedBumpExitId: 'crypt-gate' });
  });

  it('prefers uninspected hotspot over adjacent locked portal in reticle cone and computes monotonic zIndex', () => {
    const candidates: ReticleCandidate[] = [
      {
        kind: 'portal',
        id: 'locked-gate',
        ndcX: 0.01,
        ndcY: 0.01,
        distanceMeters: 1.8,
        visible: true,
        locked: true,
      },
      {
        kind: 'hotspot',
        id: 'lantern-key',
        ndcX: 0.12,
        ndcY: 0.05,
        distanceMeters: 2.3,
        visible: true,
        inspected: false,
        locked: false,
      },
      {
        kind: 'hotspot',
        id: 'outside-cone',
        ndcX: 0.4,
        ndcY: 0.0,
        distanceMeters: 1.0,
        visible: true,
        inspected: false,
      },
    ];

    expect(pickReticleTarget(candidates)?.id).toBe('lantern-key');

    // Once hotspot is inspected and gate is unlocked, open doorway wins over inspected hotspot
    const afterUnlock: ReticleCandidate[] = [
      { ...candidates[0]!, locked: false },
      { ...candidates[1]!, inspected: true },
    ];
    expect(pickReticleTarget(afterUnlock)?.id).toBe('locked-gate');

    // Outside reticle cone returns null
    expect(pickReticleTarget([candidates[2]!])).toBeNull();

    // Closer pins stack above distant pins in [1, 1000]
    expect(computePinZIndex(1.0)).toBeGreaterThan(computePinZIndex(5.0));
    expect(computePinZIndex(100)).toBe(1);
    expect(computePinZIndex(0)).toBe(1000);
  });
});

describe('PR 6A Real CLI Boundary: bundle inspect Soft-Lock & Solvable Receipts', () => {
  it('surfaces reachabilityAudit, hotspotAnchorCount, and soft-lock errors via inspectProjectBundle and built dist/server/cli.js', async () => {
    const base = createTempDir('charter-cli-6a-');
    const store = new ProjectStore({ worldsDir: join(base, 'worlds') });

    // 1. Solvable town with 3D hotspot + locked doorway unlocked by key in room 0
    const solvableTown = createStarterTownProject('Lantern Cloister', 'dark gothic');
    const r0 = solvableTown.rooms[0]!;
    r0.interactables = [
      {
        id: 'lantern-key',
        name: 'Storm Lantern',
        visualPrompt: 'iron storm lantern on stone ledge',
        distanceHint: 'midground',
        inspectText: 'A brass inn key hangs beneath the storm lantern.',
        setsFlag: 'inn_key',
        iconKind: 'key',
      },
    ];
    solvableTown.exits[0]!.requiresFlag = 'inn_key';
    solvableTown.exits[0]!.lockedMessage = 'The tavern door is latched from within.';
    store.saveProject(solvableTown);

    const splatBuf = Buffer.from(generateSyntheticChapelSplatPly(64));
    const savedSolvable = await store.saveRoomSplat({
      projectId: solvableTown.id,
      roomId: r0.id,
      buffer: splatBuf,
      formatHint: 'ply',
      generatorId: 'local-upload',
    });
    savedSolvable.project.rooms[0]!.neural.bakedSplat!.hotspotAnchors = {
      'lantern-key': { position: [0.5, 1.5, -2.0] },
    };
    store.saveProject(savedSolvable.project);

    const solvableTgz = join(base, 'solvable.cwbundle.tgz');
    writeFileSync(solvableTgz, exportProjectBundle(store, solvableTown.id).tgzBuffer);

    const inMemSolvable = inspectProjectBundle(exportProjectBundle(store, solvableTown.id).tgzBuffer);
    expect(inMemSolvable.solvable).toBe(true);
    expect(inMemSolvable.hotspotAnchorCount).toBe(1);
    expect(inMemSolvable.discoverableCount).toBe(1);

    // 2. Soft-locked town (key placed behind the locked door!)
    const lockedTown = createStarterTownProject('Softlock Keep', 'dark gothic');
    lockedTown.rooms[1]!.interactables = [
      {
        id: 'trapped-key',
        name: 'Trapped Key',
        visualPrompt: 'a key behind the locked door',
        distanceHint: 'midground',
        setsFlag: 'keep_key',
      },
    ];
    lockedTown.exits[0]!.requiresFlag = 'keep_key';
    store.saveProject(lockedTown);
    const lockedTgz = join(base, 'softlocked.cwbundle.tgz');
    writeFileSync(
      lockedTgz,
      exportProjectBundle(store, lockedTown.id, { allowUnsolvable: true }).tgzBuffer,
    );

    if (existsSync(CLI_DIST_PATH)) {
      const solvableHuman = execFileSync(
        process.execPath,
        [CLI_DIST_PATH, 'bundle', 'inspect', solvableTgz],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      expect(solvableHuman).toContain('3D Hotspots: 1');
      expect(solvableHuman).toContain('Reachability: solvable');

      const lockedJsonRaw = execFileSync(
        process.execPath,
        [CLI_DIST_PATH, 'bundle', 'inspect', lockedTgz, '--json'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const lockedJson = JSON.parse(lockedJsonRaw) as {
        solvable: boolean;
        reachabilityAudit: { findings: Array<{ code: string }> };
      };
      expect(lockedJson.solvable).toBe(false);
      expect(lockedJson.reachabilityAudit.findings.some((f) => f.code === 'CIRCULAR_FLAG_SOFTLOCK')).toBe(
        true,
      );

      const lockedHuman = execFileSync(
        process.execPath,
        [CLI_DIST_PATH, 'bundle', 'inspect', lockedTgz],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      expect(lockedHuman).toContain('Reachability: SOFT-LOCK / ERROR');
      expect(lockedHuman).toContain('CIRCULAR_FLAG_SOFTLOCK');
    }
  });
});
