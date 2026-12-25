// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/living-schema-and-snapshot.test.ts
// Unit & security verification for PR 10A: pure UTF-8 SHA-256 parity, Living Worlds schemas,
// occupantAnchor rigid ΔM co-transform, 3-way baseSha256 world-forge re-import merge,
// and hardened `.cwsave.json` / `CW1.<base64url>` gzip snapshot codec (incl. zip-bomb defense).

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OCCUPANT_COLLISION_RADIUS_METERS,
  DEFAULT_OCCUPANT_INTERACT_RADIUS_METERS,
  OccupantAnchor3DSchema,
  ProjectRpgConfigSchema,
  PropStateMachineSchema,
  StandeeVisualSchema,
} from '../src/shared/living-schema.js';
import { WalkWorldProjectSchema } from '../src/shared/schema.js';
import {
  canonicalizeForStateHash,
  computeCanonicalStateHash,
  computeVoiceStemContentKey,
  sha256Bytes,
  sha256Utf8,
} from '../src/shared/sha256.js';
import {
  SNAPSHOT_CLIPBOARD_PREFIX,
  SnapshotValidationError,
  decodeClipboardSaveCode,
  encodeClipboardSaveCode,
  parseAndValidateRpgSnapshot,
  serializeRpgSnapshot,
} from '../src/shared/snapshot-codec.js';
import {
  coTransformPoint,
  coTransformPoseAndPortals,
  type SplatTransform,
} from '../src/shared/splat-math.js';
import { WALK_CELL_BLOCKED, type DecodedWalkGrid } from '../src/shared/walk-grid-runtime.js';
import {
  computeRpgRecordSha256,
  importFromWorldForge,
  mergeWorldForgeReimport,
} from '../src/shared/wf-importer.js';

const CHAPEL_FIXTURE = JSON.parse(
  readFileSync(resolve(process.cwd(), 'fixtures/chapel-threshold.json'), 'utf8'),
);

function makeFlatWalkGrid(width: number, height: number, cellSize = 0.1): DecodedWalkGrid {
  const cells = new Uint16Array(width * height);
  cells.fill(0); // floor at originY = 0
  return {
    cellSizeMeters: cellSize,
    width,
    height,
    originX: 0,
    originY: 0,
    originZ: 0,
    heightStepMeters: 0.002,
    cells,
  };
}

function toBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

describe('PR 10A Pure UTF-8 SHA-256 & Canonical State Hash', () => {
  it('matches Node crypto.createHash("sha256") byte-for-byte across ASCII, block boundaries, and Unicode', () => {
    const samples = [
      '',
      'a',
      'abc',
      'a'.repeat(55),
      'a'.repeat(56),
      'a'.repeat(63),
      'a'.repeat(64),
      'a'.repeat(129),
      'Lanterns in the chapel nave — café naïve 日本語 🏮⚔️',
      JSON.stringify({ z: 1.123456789, a: [true, false, null, '🔥'] }),
    ];
    for (const s of samples) {
      const expected = createHash('sha256').update(s, 'utf8').digest('hex');
      expect(sha256Utf8(s)).toBe(expected);
      expect(sha256Bytes(new TextEncoder().encode(s))).toBe(expected);
    }
  });

  it('canonicalizes keys deterministically and quantizes non-integers to 6 decimals', () => {
    const h1 = computeCanonicalStateHash({ b: 1.1234564, a: 42, c: undefined });
    const h2 = computeCanonicalStateHash({ a: 42, b: 1.1234561 });
    expect(h1).toHaveLength(32);
    expect(h1).toBe(h2);
    expect(canonicalizeForStateHash({ x: Number.NaN, y: Number.POSITIVE_INFINITY })).toEqual({
      x: null,
      y: null,
    });

    const vKey1 = computeVoiceStemContentKey('  Hold still, traveler. ', 'am_fenrir', 1);
    const vKey2 = computeVoiceStemContentKey('Hold still, traveler.', 'am_fenrir', 1.0);
    expect(vKey1).toBe(vKey2);
    expect(vKey1).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('PR 10A Living Worlds Additive Schemas & OccupantAnchor3D ΔM Co-Transform', () => {
  it('validates StandeeVisual, OccupantAnchor3D defaults, PropStateMachine superRefine, and ProjectRpgConfig', () => {
    const standee = StandeeVisualSchema.parse({
      kind: 'turnaround-8dir',
      relativePath: 'standees/pilgrim.webp',
      widthPx: 2048,
      heightPx: 512,
      byteLength: 82_000,
      sha256: 'a'.repeat(64),
      frameCount: 8,
    });
    expect(standee.premultipliedAlpha).toBe(true);
    expect(standee.worldHeightMeters).toBe(1.72);

    const occ = OccupantAnchor3DSchema.parse({ position: [1, 0, -2] });
    expect(occ.collisionRadiusMeters).toBe(DEFAULT_OCCUPANT_COLLISION_RADIUS_METERS);
    expect(occ.interactRadiusMeters).toBe(DEFAULT_OCCUPANT_INTERACT_RADIUS_METERS);
    expect(occ.solid).toBe(true);
    expect(occ.facingYawDeg).toBe(0);

    const validMachine = PropStateMachineSchema.parse({
      initialState: 'closed',
      states: [{ id: 'closed' }, { id: 'open', visible: true }],
      transitions: [{ id: 'unlock', fromState: 'closed', toState: 'open', setsFlags: ['chest_open'] }],
    });
    expect(validMachine.states).toHaveLength(2);

    // Rejects unknown initialState / fromState / toState
    expect(() =>
      PropStateMachineSchema.parse({
        initialState: 'ghost',
        states: [{ id: 'closed' }],
        transitions: [],
      }),
    ).toThrow(/initialState/);
    expect(() =>
      PropStateMachineSchema.parse({
        initialState: 'closed',
        states: [{ id: 'closed' }],
        transitions: [{ id: 'bad', fromState: 'missing', toState: 'closed' }],
      }),
    ).toThrow(/fromState/);
    expect(() =>
      PropStateMachineSchema.parse({
        initialState: 'closed',
        states: [{ id: 'closed' }],
        transitions: [{ id: 'bad', fromState: 'closed', toState: 'missing' }],
      }),
    ).toThrow(/toState/);

    const rpg = ProjectRpgConfigSchema.parse({});
    expect(rpg.enabled).toBe(true);
    expect(rpg.savePersistence).toBe('opt-in-browser');
    expect(rpg.dialogues).toEqual([]);
  });

  it('rigidly co-transforms occupantAnchors across SplatTransform updates while keeping collisionRadiusMeters invariant', () => {
    const oldT: SplatTransform = {
      preset: 'opengl-y-up',
      rotationDeg: [0, 0, 0],
      scale: 1,
      offset: [0, 0, 0],
    };
    const newT: SplatTransform = {
      preset: 'opencv-y-down',
      rotationDeg: [0, 90, 0],
      scale: 0.01, // simulates cm -> m rescaling
      offset: [1.5, -0.5, 2.0],
    };
    const origPos: [number, number, number] = [100, 0, -200];
    const fwd = coTransformPoseAndPortals(
      {
        occupantAnchors: {
          pilgrim: {
            position: origPos,
            facingYawDeg: 45,
            collisionRadiusMeters: 0.3,
            interactRadiusMeters: 2.0,
            solid: true,
          },
        },
      },
      oldT,
      newT,
    );
    const moved = fwd.occupantAnchors!.pilgrim!;
    expect(moved.position).toEqual(coTransformPoint(origPos, oldT, newT));
    // Physical shoulder collision radius MUST stay invariant in meters (never shrunk to 0.003 m!)
    expect(moved.collisionRadiusMeters).toBe(0.3);
    // Interact radius rescales and clamps cleanly into [0.4, 5.0]
    expect(moved.interactRadiusMeters).toBeGreaterThanOrEqual(0.4);
    expect(moved.interactRadiusMeters).toBeLessThanOrEqual(5.0);

    // Round-trip back to original transform restores position & facingYawDeg
    const back = coTransformPoseAndPortals(
      { occupantAnchors: fwd.occupantAnchors },
      newT,
      oldT,
    );
    const restored = back.occupantAnchors!.pilgrim!;
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(restored.position[i]! - origPos[i]!)).toBeLessThan(0.05);
    }
    const yawDiff = Math.abs((((restored.facingYawDeg - 45) % 360) + 540) % 360 - 180);
    expect(yawDiff).toBeLessThan(1.0);
  });
});

describe('PR 10A World-Forge RPG Import & 3-Way baseSha256 Re-Import Merge', () => {
  it('imports full chapel-threshold dialogues, items, startingInventory, dialogueId, and provenance hashes', () => {
    const { project } = importFromWorldForge(CHAPEL_FIXTURE);
    expect(() => WalkWorldProjectSchema.parse(project)).not.toThrow();

    expect(project.rpg).toBeDefined();
    expect(project.rpg!.enabled).toBe(true);
    expect(project.rpg!.playerName).toBe('Wanderer');
    expect(project.rpg!.startingInventory).toEqual(['chapel-lantern', 'rusted-mace']);
    expect(project.rpg!.dialogues).toHaveLength(1);
    expect(project.rpg!.dialogues[0]!.id).toBe('pilgrim-talk');
    expect(Object.keys(project.rpg!.dialogues[0]!.nodes)).toHaveLength(6);
    expect(project.rpg!.items.map((i) => i.id)).toEqual([
      'rusted-mace',
      'chapel-lantern',
      'bone-talisman',
    ]);

    const entrance = project.rooms.find((r) => r.id === 'chapel-entrance')!;
    expect(entrance.occupants[0]?.dialogueId).toBe('pilgrim-talk');

    const dlgProv = project.rpg!.provenance?.dialogues?.['pilgrim-talk'];
    expect(dlgProv?.source).toBe('world-forge');
    expect(dlgProv?.editedInStudio).toBe(false);
    expect(dlgProv?.baseSha256).toBe(computeRpgRecordSha256(project.rpg!.dialogues[0]));
  });

  it('performs true 3-way baseSha256 merge: fast-forward, Studio-only preserve, conflict preservation, and Studio-created keep', () => {
    const baseWf = structuredClone(CHAPEL_FIXTURE);
    const { project: v1 } = importFromWorldForge(baseWf);

    // 1. Studio adds a custom quest + custom item, edits `rusted-mace`, and leaves `chapel-lantern` + `pilgrim-talk` untouched
    const studioEdited = structuredClone(v1);
    studioEdited.rpg!.items.push({
      id: 'studio-amulet',
      name: 'Studio Amulet',
      description: 'Authored directly inside Charter Worlds Studio.',
    });
    const mace = studioEdited.rpg!.items.find((i) => i.id === 'rusted-mace')!;
    mace.description = 'Studio-polished rusted iron mace.';
    const talisman = studioEdited.rpg!.items.find((i) => i.id === 'bone-talisman')!;
    talisman.description = 'Studio-only tweak to bone talisman.';

    // 2. Upstream world-forge updates BOTH `chapel-lantern` (unmodified in Studio -> fast-forward)
    //    AND `rusted-mace` (modified in both -> 3-way conflict, keep Studio + report!),
    //    AND leaves `bone-talisman` unchanged (Studio-only edit -> keep Studio silently!).
    const updatedWf = structuredClone(CHAPEL_FIXTURE);
    updatedWf.itemPlacements[1].description = 'Upstream revised chapel lantern description.';
    updatedWf.itemPlacements[0].description = 'Upstream conflicting rusted mace description.';

    const merged = mergeWorldForgeReimport(studioEdited, updatedWf);

    // Fast-forwarded unmodified record
    const mergedLantern = merged.project.rpg!.items.find((i) => i.id === 'chapel-lantern')!;
    expect(mergedLantern.description).toBe('Upstream revised chapel lantern description.');
    expect(merged.fastForwardedRpgRecords).toBe(1);

    // Preserved Studio-only edit without conflict
    const mergedTalisman = merged.project.rpg!.items.find((i) => i.id === 'bone-talisman')!;
    expect(mergedTalisman.description).toBe('Studio-only tweak to bone talisman.');

    // Preserved Studio-created item
    expect(merged.project.rpg!.items.some((i) => i.id === 'studio-amulet')).toBe(true);

    // 3-way conflict on rusted-mace kept Studio edit AND reported structured conflict
    const mergedMace = merged.project.rpg!.items.find((i) => i.id === 'rusted-mace')!;
    expect(mergedMace.description).toBe('Studio-polished rusted iron mace.');
    expect(merged.mergeConflicts).toHaveLength(1);
    expect(merged.mergeConflicts[0]).toMatchObject({
      kind: 'item',
      id: 'rusted-mace',
      reason: 'modified-in-both-studio-and-world-forge',
      resolution: 'kept-studio',
    });

    // Upstream deletion drops untouched world-forge item while keeping Studio-edited item & Studio-assigned occupant dialogueId
    const prunedWf = structuredClone(CHAPEL_FIXTURE);
    prunedWf.itemPlacements = prunedWf.itemPlacements.filter(
      (it: { itemId: string }) => it.itemId !== 'chapel-lantern' && it.itemId !== 'bone-talisman',
    );
    const reimportTarget = structuredClone(merged.project);
    reimportTarget.rooms.find((r) => r.id === 'chapel-nave')!.occupants[0]!.dialogueId = 'pilgrim-talk';
    const afterPrune = mergeWorldForgeReimport(reimportTarget, prunedWf);
    expect(afterPrune.project.rpg!.items.some((i) => i.id === 'chapel-lantern')).toBe(false);
    expect(afterPrune.project.rpg!.items.some((i) => i.id === 'bone-talisman')).toBe(true);
    expect(afterPrune.project.rooms.find((r) => r.id === 'chapel-nave')!.occupants[0]!.dialogueId).toBe(
      'pilgrim-talk',
    );
  });

  it('imports array-block dialogue text and choice conditions cleanly', () => {
    const wfWithBlocks = {
      id: 'block-test',
      name: 'Block Test',
      zones: [{ id: 'z1', name: 'Hall' }],
      entityPlacements: [{ entityId: 'npc1', zoneId: 'z1', dialogueId: 'd1' }],
      dialogues: [
        {
          id: 'd1',
          entryNodeId: 'n1',
          nodes: {
            n1: {
              speaker: 'Archivist',
              text: [{ text: 'Conditional greeting.', condition: { type: 'has-flag', params: { flag: 'f1' } } }],
              choices: [
                {
                  text: 'Reply',
                  nextNodeId: 'n2',
                  condition: { type: 'has-item', params: { itemId: 'key', count: 1 } },
                  effects: [{ type: 'set-flag', target: 'actor', params: { flag: 'met', value: true } }],
                },
              ],
            },
            n2: { text: 'Farewell.', nextNodeId: 'n1' },
          },
        },
      ],
    };
    const { project } = importFromWorldForge(wfWithBlocks);
    expect(project.rooms[0]!.occupants[0]!.greetingDialogue).toBe('Conditional greeting.');
    expect(project.rpg!.dialogues[0]!.nodes.n1!.choices![0]!.condition?.type).toBe('has-item');
  });
});

describe('PR 10A Hardened Snapshot & CW1.<base64url> Codec', () => {
  const baseInput = {
    worldId: 'chapel-threshold',
    contentPackHash: 'f'.repeat(32),
    roomId: 'chapel-nave',
    pose: { position: [1.5, 1.65, 1.5] as [number, number, number], yawDeg: 35, pitchDeg: -4 },
    engineState: {
      tick: 12,
      locationId: 'chapel-nave',
      globals: { pilgrim_warned: true },
      entities: { player: { inventory: ['chapel-lantern'] } },
    },
    savedAt: '2026-12-12T00:00:00.000Z',
    propStates: { 'chapel-nave:altar': 'lit' },
    inspectedHotspots: ['altar'],
  };

  it('round-trips JSON and CW1.<base64url> gzip codes with stateHash verification', async () => {
    const { snapshot, json } = serializeRpgSnapshot(baseInput);
    const parsed = parseAndValidateRpgSnapshot(json, {
      expectedWorldId: 'chapel-threshold',
      expectedContentPackHash: 'f'.repeat(32),
      validRoomIds: new Set(['chapel-entrance', 'chapel-nave']),
    });
    expect(parsed.poseSnapped).toBe(false);
    expect(parsed.snapshot).toEqual(snapshot);

    const code = await encodeClipboardSaveCode(snapshot);
    expect(code.startsWith(SNAPSHOT_CLIPBOARD_PREFIX)).toBe(true);
    const decoded = await decodeClipboardSaveCode(code, {
      expectedWorldId: 'chapel-threshold',
      expectedContentPackHash: 'f'.repeat(32),
    });
    expect(decoded.snapshot).toEqual(snapshot);
  });

  it('rejects tampered stateHash, wrong world/pack, prototype pollution, excess depth, cardinality, and size', () => {
    const { json } = serializeRpgSnapshot(baseInput);

    // 1. Tampered engineState -> SNAPSHOT_STATE_HASH_MISMATCH
    const tampered = json.replace('"tick":12', '"tick":999');
    expect(() => parseAndValidateRpgSnapshot(tampered)).toThrowError(SnapshotValidationError);
    try {
      parseAndValidateRpgSnapshot(tampered);
    } catch (e) {
      expect((e as SnapshotValidationError).code).toBe('SNAPSHOT_STATE_HASH_MISMATCH');
    }

    // 2. Mismatched worldId / contentPackHash
    try {
      parseAndValidateRpgSnapshot(json, { expectedWorldId: 'other-world' });
      expect.fail('Expected mismatch error');
    } catch (e) {
      expect((e as SnapshotValidationError).code).toBe('SNAPSHOT_WORLD_MISMATCH');
    }
    try {
      parseAndValidateRpgSnapshot(json, { expectedContentPackHash: '0'.repeat(32) });
      expect.fail('Expected pack mismatch');
    } catch (e) {
      expect((e as SnapshotValidationError).code).toBe('SNAPSHOT_PACK_MISMATCH');
    }

    // 3. Prototype pollution keys rejected immediately in reviver
    const protoPayload = '{"__proto__":{"polluted":true}}';
    try {
      parseAndValidateRpgSnapshot(protoPayload);
      expect.fail('Expected forbidden key error');
    } catch (e) {
      expect((e as SnapshotValidationError).code).toBe('SNAPSHOT_FORBIDDEN_KEY');
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    // 4. Excess depth (> 16)
    const deep = '{"a":'.repeat(20) + '1' + '}'.repeat(20);
    try {
      parseAndValidateRpgSnapshot(deep);
      expect.fail('Expected depth error');
    } catch (e) {
      expect((e as SnapshotValidationError).code).toBe('SNAPSHOT_DEPTH_EXCEEDED');
    }

    // 5. Excess object keys (> 512)
    const hugeObjEntries = Array.from({ length: 520 }, (_, i) => `"k${i}":${i}`).join(',');
    try {
      parseAndValidateRpgSnapshot(`{${hugeObjEntries}}`);
      expect.fail('Expected cardinality error');
    } catch (e) {
      expect((e as SnapshotValidationError).code).toBe('SNAPSHOT_CARDINALITY_EXCEEDED');
    }

    // 6. Oversized raw JSON (> 512 KiB)
    try {
      parseAndValidateRpgSnapshot(' '.repeat(530_000));
      expect.fail('Expected too large error');
    } catch (e) {
      expect((e as SnapshotValidationError).code).toBe('SNAPSHOT_TOO_LARGE');
    }
  });

  it('safe-snaps a saved pose trapped inside a blocked WalkGrid wall or solid occupant back onto walkable space', () => {
    const grid = makeFlatWalkGrid(30, 30, 0.1); // 3m x 3m
    // Block cells around (0.5, 0.5)
    for (let gz = 0; gz < 10; gz++) {
      for (let gx = 0; gx < 10; gx++) {
        grid.cells[gz * grid.width + gx] = WALK_CELL_BLOCKED;
      }
    }

    const { json } = serializeRpgSnapshot({
      ...baseInput,
      pose: { position: [0.4, 1.65, 0.4], yawDeg: 0, pitchDeg: 0 },
    });
    const res = parseAndValidateRpgSnapshot(json, {
      walkGrid: grid,
      roomSpawnPose: { position: [2.0, 1.65, 2.0], yawDeg: 180, pitchDeg: 0 },
    });
    expect(res.poseSnapped).toBe(true);
    expect(res.snapshot.pose.position).toEqual([2.0, 1.65, 2.0]);

    // Also snaps if saved on top of a solid occupant at [2.0, 0, 2.0]
    const { json: jsonOnNpc } = serializeRpgSnapshot({
      ...baseInput,
      pose: { position: [2.0, 1.65, 2.0], yawDeg: 0, pitchDeg: 0 },
    });
    const resNpc = parseAndValidateRpgSnapshot(jsonOnNpc, {
      walkGrid: grid,
      solidOccupants: [{ position: [2.0, 0, 2.0], collisionRadiusMeters: 0.3 }],
    });
    expect(resNpc.poseSnapped).toBe(true);
    const dist = Math.hypot(
      resNpc.snapshot.pose.position[0] - 2.0,
      resNpc.snapshot.pose.position[2] - 2.0,
    );
    expect(dist).toBeGreaterThanOrEqual(0.5);
  });

  it('aborts streaming gzip decompression on zip-bomb CW1 codes exceeding 512 KiB and rejects malformed codes', async () => {
    // 1. Real zip bomb: 700 KiB of spaces compresses to < 1 KiB gzip!
    const bombBytes = gzipSync(Buffer.alloc(700_000, 0x20));
    expect(bombBytes.byteLength).toBeLessThan(4096);
    const bombCode = `CW1.${toBase64Url(bombBytes)}`;

    await expect(decodeClipboardSaveCode(bombCode)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof SnapshotValidationError && err.code === 'SNAPSHOT_DECOMPRESSED_LIMIT',
    );

    // 2. Bad prefix & non-base64url chars
    await expect(decodeClipboardSaveCode('BAD.abc')).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof SnapshotValidationError && err.code === 'SNAPSHOT_INVALID_CODE',
    );
    await expect(decodeClipboardSaveCode('CW1.abc$not-b64url!')).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof SnapshotValidationError && err.code === 'SNAPSHOT_INVALID_CODE',
    );

    // 3. Oversized compressed payload (> 64 KiB) rejected BEFORE decompression
    const oversizedCode = `CW1.${'A'.repeat(90_000)}`;
    await expect(decodeClipboardSaveCode(oversizedCode)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof SnapshotValidationError && err.code === 'SNAPSHOT_TOO_LARGE',
    );

    // 4. Empty payload & corrupt gzip stream rejected cleanly
    await expect(decodeClipboardSaveCode('CW1.')).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof SnapshotValidationError && err.code === 'SNAPSHOT_INVALID_CODE',
    );
    await expect(decodeClipboardSaveCode('CW1.AAAA')).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof SnapshotValidationError && err.code === 'SNAPSHOT_INVALID_CODE',
    );
  });

  it('validates serializer errors, malformed snapshot headers, array cardinality, and extreme eye-height snapping', () => {
    expect(() => serializeRpgSnapshot({ ...baseInput, worldId: '' })).toThrowError(SnapshotValidationError);
    expect(() =>
      serializeRpgSnapshot({
        ...baseInput,
        pose: { position: [Number.NaN, 1.65, 0], yawDeg: 0, pitchDeg: 0 },
      }),
    ).toThrowError(SnapshotValidationError);
    expect(() =>
      serializeRpgSnapshot({ ...baseInput, propStates: { 'bad key with spaces!': 'open' } }),
    ).toThrowError(SnapshotValidationError);

    expect(() => parseAndValidateRpgSnapshot('')).toThrowError(SnapshotValidationError);
    expect(() => parseAndValidateRpgSnapshot('{not json')).toThrowError(SnapshotValidationError);
    expect(() => parseAndValidateRpgSnapshot('[]')).toThrowError(SnapshotValidationError);
    expect(() => parseAndValidateRpgSnapshot('{"schemaVersion":"9.9.9"}')).toThrowError(
      SnapshotValidationError,
    );
    expect(() =>
      parseAndValidateRpgSnapshot(JSON.stringify({ big: Array.from({ length: 2100 }, () => 1) })),
    ).toThrowError(SnapshotValidationError);

    const { json } = serializeRpgSnapshot(baseInput);
    expect(() =>
      parseAndValidateRpgSnapshot(json, { validRoomIds: new Set(['only-other-room']) }),
    ).toThrowError(SnapshotValidationError);

    // Saved with absurd eye height (y = 9.0) on flat WalkGrid -> snaps eye height to floor + 1.65
    const grid = makeFlatWalkGrid(30, 30, 0.1);
    const { json: tallJson } = serializeRpgSnapshot({
      ...baseInput,
      pose: { position: [1.5, 9.0, 1.5], yawDeg: 400, pitchDeg: 10 },
    });
    const tallRes = parseAndValidateRpgSnapshot(tallJson, { walkGrid: grid });
    expect(tallRes.poseSnapped).toBe(true);
    expect(tallRes.snapshot.pose.position[1]).toBeCloseTo(1.65, 4);

    // Non-WalkGrid occupant overlap snaps to roomSpawnPose
    const { json: overlapJson } = serializeRpgSnapshot({
      ...baseInput,
      pose: { position: [2.0, 1.65, 2.0], yawDeg: 0, pitchDeg: 0 },
    });
    const noGridRes = parseAndValidateRpgSnapshot(overlapJson, {
      roomSpawnPose: { position: [0.2, 1.65, 0.2], yawDeg: 0, pitchDeg: 0 },
      solidOccupants: [{ position: [2.0, 0, 2.0], collisionRadiusMeters: 0.3 }],
    });
    expect(noGridRes.poseSnapped).toBe(true);
    expect(noGridRes.snapshot.pose.position).toEqual([0.2, 1.65, 0.2]);
  });
});
