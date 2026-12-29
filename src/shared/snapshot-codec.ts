// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/snapshot-codec.ts
// Zero-Node, zero-Zod, zero-React deterministic RPG snapshot serializer, validator,
// WalkGrid safe-snapper, and zip-bomb-hardened `CW1.<base64url>` gzip clipboard codec.

import { computeCanonicalStateHash } from './sha256.js';
import {
  WALK_CELL_BLOCKED,
  sampleWalkGridFloorY,
  type DecodedWalkGrid,
} from './walk-grid-runtime.js';

export const SNAPSHOT_SCHEMA_VERSION = '1.0.0' as const;
export const SNAPSHOT_KIND = 'charter-worlds-rpg-save' as const;
export const SNAPSHOT_CLIPBOARD_PREFIX = 'CW1.' as const;

export const SNAPSHOT_MAX_JSON_BYTES = 524_288; // 512 KiB
export const SNAPSHOT_CLIPBOARD_MAX_COMPRESSED_BYTES = 65_536; // 64 KiB
export const SNAPSHOT_MAX_DEPTH = 16;
export const SNAPSHOT_MAX_KEYS_PER_OBJECT = 512;
export const SNAPSHOT_MAX_ARRAY_LENGTH = 2_048;
export const SNAPSHOT_MAX_TOTAL_NODES = 16_384;

const MAX_BASE64URL_PAYLOAD_CHARS = Math.ceil((SNAPSHOT_CLIPBOARD_MAX_COMPRESSED_BYTES * 4) / 3);
const CLIPBOARD_CODE_REGEX = /^[A-Za-z0-9_-]+$/;
const STATE_HASH_REGEX = /^[a-f0-9]{32}$/;
const SAFE_PROP_ID_REGEX = /^[a-zA-Z0-9_.:-]{1,160}$/;
const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export type SnapshotValidationErrorCode =
  | 'SNAPSHOT_TOO_LARGE'
  | 'SNAPSHOT_INVALID_JSON'
  | 'SNAPSHOT_FORBIDDEN_KEY'
  | 'SNAPSHOT_DEPTH_EXCEEDED'
  | 'SNAPSHOT_CARDINALITY_EXCEEDED'
  | 'SNAPSHOT_SCHEMA_INVALID'
  | 'SNAPSHOT_WORLD_MISMATCH'
  | 'SNAPSHOT_PACK_MISMATCH'
  | 'SNAPSHOT_STATE_HASH_MISMATCH'
  | 'SNAPSHOT_INVALID_CODE'
  | 'SNAPSHOT_DECOMPRESSED_LIMIT';

export class SnapshotValidationError extends Error {
  readonly code: SnapshotValidationErrorCode;

  constructor(code: SnapshotValidationErrorCode, message: string) {
    super(message);
    this.name = 'SnapshotValidationError';
    this.code = code;
  }
}

export interface CharterRpgSnapshotPose {
  position: [number, number, number];
  yawDeg: number;
  pitchDeg: number;
}

export interface CharterRpgSnapshotV1 {
  schemaVersion: typeof SNAPSHOT_SCHEMA_VERSION;
  kind: typeof SNAPSHOT_KIND;
  worldId: string;
  contentPackHash: string;
  /** Optional additive 64-char SHA-256 hex digest covering contentPackHash + Charter side-tables. */
  runtimeContractHash?: string;
  savedAt: string;
  roomId: string;
  pose: CharterRpgSnapshotPose;
  /** Opaque serialized `@ai-rpg-engine/core` WorldState object. */
  engineState: Record<string, unknown>;
  /** 32-char lowercase hex canonical state hash over `engineState`. */
  stateHash: string;
  /** Optional prop state overrides keyed by `${roomId}:${interactableId}`. */
  propStates?: Record<string, string>;
  /** Optional inspected hotspot IDs. */
  inspectedHotspots?: string[];
}

export interface SnapshotSolidOccupant {
  readonly position: readonly [number, number, number];
  readonly collisionRadiusMeters: number;
}

export interface ValidateRpgSnapshotOptions {
  /** Expected `project.id`; mismatch throws `SNAPSHOT_WORLD_MISMATCH`. */
  expectedWorldId?: string;
  /** Expected canonical content-pack hash; mismatch throws `SNAPSHOT_PACK_MISMATCH`. */
  expectedContentPackHash?: string;
  /** Expected additive runtime-contract hash; mismatch throws `SNAPSHOT_PACK_MISMATCH` when snapshot carries one. */
  expectedRuntimeContractHash?: string;
  /** Optional set of valid room IDs in the loaded project. */
  validRoomIds?: ReadonlySet<string>;
  /** Optional decoded WalkGrid for `snapshot.roomId` to safe-snap blocked or out-of-bounds poses. */
  walkGrid?: DecodedWalkGrid | null;
  /** Optional room default spawn pose used as fallback if the saved pose is blocked. */
  roomSpawnPose?: CharterRpgSnapshotPose;
  /** Optional solid occupants in `snapshot.roomId` to avoid spawning overlapped with an NPC. */
  solidOccupants?: readonly SnapshotSolidOccupant[];
  /** Whether to verify `computeCanonicalStateHash(engineState) === stateHash` (default `true`). */
  verifyStateHash?: boolean;
}

export interface ParsedRpgSnapshotResult {
  snapshot: CharterRpgSnapshotV1;
  poseSnapped: boolean;
}

const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertTreeSafe(root: unknown): void {
  let totalNodes = 0;
  const stack: Array<{ value: unknown; depth: number }> = [{ value: root, depth: 0 }];

  while (stack.length > 0) {
    const item = stack.pop()!;
    totalNodes += 1;
    if (totalNodes > SNAPSHOT_MAX_TOTAL_NODES) {
      throw new SnapshotValidationError(
        'SNAPSHOT_CARDINALITY_EXCEEDED',
        `Snapshot exceeded maximum node budget (${SNAPSHOT_MAX_TOTAL_NODES}).`,
      );
    }
    const { value, depth } = item;
    if (value === null || typeof value !== 'object') continue;
    if (depth >= SNAPSHOT_MAX_DEPTH) {
      throw new SnapshotValidationError(
        'SNAPSHOT_DEPTH_EXCEEDED',
        `Snapshot nesting depth exceeded limit (${SNAPSHOT_MAX_DEPTH}).`,
      );
    }

    if (Array.isArray(value)) {
      if (value.length > SNAPSHOT_MAX_ARRAY_LENGTH) {
        throw new SnapshotValidationError(
          'SNAPSHOT_CARDINALITY_EXCEEDED',
          `Snapshot array length (${value.length}) exceeded limit (${SNAPSHOT_MAX_ARRAY_LENGTH}).`,
        );
      }
      for (let i = value.length - 1; i >= 0; i--) {
        stack.push({ value: value[i], depth: depth + 1 });
      }
      continue;
    }

    const keys = Object.getOwnPropertyNames(value);
    if (keys.length > SNAPSHOT_MAX_KEYS_PER_OBJECT) {
      throw new SnapshotValidationError(
        'SNAPSHOT_CARDINALITY_EXCEEDED',
        `Snapshot object key count (${keys.length}) exceeded limit (${SNAPSHOT_MAX_KEYS_PER_OBJECT}).`,
      );
    }
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]!;
      if (FORBIDDEN_OBJECT_KEYS.has(k)) {
        throw new SnapshotValidationError(
          'SNAPSHOT_FORBIDDEN_KEY',
          `Snapshot contains forbidden property key "${k}".`,
        );
      }
      stack.push({
        value: (value as Record<string, unknown>)[k],
        depth: depth + 1,
      });
    }
  }
}

function findNearestWalkableCellCenter(
  grid: DecodedWalkGrid,
  x: number,
  z: number,
  solidOccupants: readonly SnapshotSolidOccupant[],
): [number, number, number] | null {
  const cs = grid.cellSizeMeters;
  let bestD2 = Infinity;
  let best: [number, number, number] | null = null;
  const playerRadius = 0.22;

  for (let gz = 0; gz < grid.height; gz++) {
    const cz = grid.originZ + (gz + 0.5) * cs;
    const dz = cz - z;
    const row = gz * grid.width;
    for (let gx = 0; gx < grid.width; gx++) {
      const v = grid.cells[row + gx]!;
      if (v === WALK_CELL_BLOCKED) continue;
      const cx = grid.originX + (gx + 0.5) * cs;
      let blockedByNpc = false;
      for (const occ of solidOccupants) {
        const minClear = occ.collisionRadiusMeters + playerRadius;
        const ox = cx - occ.position[0];
        const oz = cz - occ.position[2];
        if (ox * ox + oz * oz < minClear * minClear) {
          blockedByNpc = true;
          break;
        }
      }
      if (blockedByNpc) continue;
      const dx = cx - x;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = [cx, grid.originY + v * grid.heightStepMeters, cz];
      }
    }
  }
  return best;
}

function overlapsSolidOccupant(
  x: number,
  z: number,
  solidOccupants: readonly SnapshotSolidOccupant[],
): boolean {
  const playerRadius = 0.22;
  for (const occ of solidOccupants) {
    const minClear = occ.collisionRadiusMeters + playerRadius;
    const dx = x - occ.position[0];
    const dz = z - occ.position[2];
    if (dx * dx + dz * dz < minClear * minClear) return true;
  }
  return false;
}

export function safeSnapPose(
  pose: CharterRpgSnapshotPose,
  walkGrid: DecodedWalkGrid | null | undefined,
  roomSpawnPose: CharterRpgSnapshotPose | undefined,
  solidOccupants: readonly SnapshotSolidOccupant[],
): { pose: CharterRpgSnapshotPose; snapped: boolean } {
  const yawDeg = ((pose.yawDeg % 360) + 360) % 360;
  const clampedYaw = yawDeg > 180 ? yawDeg - 360 : yawDeg;
  const clampedPitch = Math.max(-85, Math.min(85, pose.pitchDeg));
  const normalizedPose: CharterRpgSnapshotPose = {
    position: [pose.position[0], pose.position[1], pose.position[2]],
    yawDeg: clampedYaw,
    pitchDeg: clampedPitch,
  };

  if (!walkGrid) {
    if (solidOccupants.length > 0 && overlapsSolidOccupant(normalizedPose.position[0], normalizedPose.position[2], solidOccupants)) {
      if (roomSpawnPose && !overlapsSolidOccupant(roomSpawnPose.position[0], roomSpawnPose.position[2], solidOccupants)) {
        return {
          pose: {
            position: [...roomSpawnPose.position] as [number, number, number],
            yawDeg: roomSpawnPose.yawDeg,
            pitchDeg: Math.max(-85, Math.min(85, roomSpawnPose.pitchDeg)),
          },
          snapped: true,
        };
      }
    }
    return { pose: normalizedPose, snapped: false };
  }

  const savedFloorY = sampleWalkGridFloorY(
    walkGrid,
    normalizedPose.position[0],
    normalizedPose.position[2],
  );
  const blockedByNpc = overlapsSolidOccupant(
    normalizedPose.position[0],
    normalizedPose.position[2],
    solidOccupants,
  );

  if (savedFloorY !== null && !blockedByNpc) {
    const eyeHeight = normalizedPose.position[1] - savedFloorY;
    if (eyeHeight >= 0.5 && eyeHeight <= 2.5) {
      return { pose: normalizedPose, snapped: false };
    }
    return {
      pose: {
        ...normalizedPose,
        position: [normalizedPose.position[0], savedFloorY + 1.65, normalizedPose.position[2]],
      },
      snapped: true,
    };
  }

  // Fallback 1: room default spawn pose if walkable and clear of solid occupants
  if (roomSpawnPose) {
    const spawnFloor = sampleWalkGridFloorY(
      walkGrid,
      roomSpawnPose.position[0],
      roomSpawnPose.position[2],
    );
    if (
      spawnFloor !== null &&
      !overlapsSolidOccupant(roomSpawnPose.position[0], roomSpawnPose.position[2], solidOccupants)
    ) {
      return {
        pose: {
          position: [roomSpawnPose.position[0], spawnFloor + 1.65, roomSpawnPose.position[2]],
          yawDeg: roomSpawnPose.yawDeg,
          pitchDeg: Math.max(-85, Math.min(85, roomSpawnPose.pitchDeg)),
        },
        snapped: true,
      };
    }
  }

  // Fallback 2: nearest walkable cell center clear of solid occupants (or any walkable cell)
  const nearestClear =
    findNearestWalkableCellCenter(
      walkGrid,
      normalizedPose.position[0],
      normalizedPose.position[2],
      solidOccupants,
    ) ??
    findNearestWalkableCellCenter(
      walkGrid,
      normalizedPose.position[0],
      normalizedPose.position[2],
      [],
    );
  if (nearestClear) {
    return {
      pose: {
        ...normalizedPose,
        position: [nearestClear[0], nearestClear[1] + 1.65, nearestClear[2]],
      },
      snapped: true,
    };
  }

  return { pose: normalizedPose, snapped: false };
}

/**
 * Builds and canonically serializes a `CharterRpgSnapshotV1` JSON string, computing `stateHash`
 * from `engineState` and asserting the `512 KiB` size cap and tree safety bounds.
 */
export function serializeRpgSnapshot(input: {
  worldId: string;
  contentPackHash: string;
  runtimeContractHash?: string;
  roomId: string;
  pose: CharterRpgSnapshotPose;
  engineState: Record<string, unknown>;
  savedAt?: string;
  propStates?: Record<string, string>;
  inspectedHotspots?: readonly string[];
}): { snapshot: CharterRpgSnapshotV1; json: string; byteLength: number } {
  if (!input.worldId.trim() || !input.contentPackHash.trim() || !input.roomId.trim()) {
    throw new SnapshotValidationError(
      'SNAPSHOT_SCHEMA_INVALID',
      'worldId, contentPackHash, and roomId must be non-empty strings.',
    );
  }
  const normalizedRuntimeContractHash =
    input.runtimeContractHash !== undefined ? input.runtimeContractHash.trim() : undefined;
  if (input.runtimeContractHash !== undefined && !normalizedRuntimeContractHash) {
    throw new SnapshotValidationError(
      'SNAPSHOT_SCHEMA_INVALID',
      'runtimeContractHash must be a non-empty string when provided.',
    );
  }
  if (
    !Array.isArray(input.pose.position) ||
    input.pose.position.length !== 3 ||
    !input.pose.position.every((n) => typeof n === 'number' && Number.isFinite(n)) ||
    !Number.isFinite(input.pose.yawDeg) ||
    !Number.isFinite(input.pose.pitchDeg)
  ) {
    throw new SnapshotValidationError(
      'SNAPSHOT_SCHEMA_INVALID',
      'Snapshot pose coordinates and angles must be finite numbers.',
    );
  }
  if (!isPlainRecord(input.engineState)) {
    throw new SnapshotValidationError(
      'SNAPSHOT_SCHEMA_INVALID',
      'Snapshot engineState must be a plain JSON object.',
    );
  }

  assertTreeSafe(input.engineState);

  let sortedPropStates: Record<string, string> | undefined;
  if (input.propStates && Object.keys(input.propStates).length > 0) {
    sortedPropStates = {};
    for (const key of Object.keys(input.propStates).sort()) {
      const val = input.propStates[key]!;
      if (!SAFE_PROP_ID_REGEX.test(key) || typeof val !== 'string' || !val.trim()) {
        throw new SnapshotValidationError(
          'SNAPSHOT_SCHEMA_INVALID',
          `Invalid propStates entry for key "${key}".`,
        );
      }
      sortedPropStates[key] = val;
    }
  }

  const sortedHotspots =
    input.inspectedHotspots && input.inspectedHotspots.length > 0
      ? Array.from(new Set(input.inspectedHotspots)).sort()
      : undefined;

  const stateHash = computeCanonicalStateHash(input.engineState);
  const snapshot: CharterRpgSnapshotV1 = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    kind: SNAPSHOT_KIND,
    worldId: input.worldId.trim(),
    contentPackHash: input.contentPackHash.trim(),
    ...(normalizedRuntimeContractHash ? { runtimeContractHash: normalizedRuntimeContractHash } : {}),
    savedAt: input.savedAt ?? new Date().toISOString(),
    roomId: input.roomId.trim(),
    pose: {
      position: [input.pose.position[0], input.pose.position[1], input.pose.position[2]],
      yawDeg: input.pose.yawDeg,
      pitchDeg: Math.max(-85, Math.min(85, input.pose.pitchDeg)),
    },
    engineState: input.engineState,
    stateHash,
    ...(sortedPropStates ? { propStates: sortedPropStates } : {}),
    ...(sortedHotspots ? { inspectedHotspots: sortedHotspots } : {}),
  };

  assertTreeSafe(snapshot);
  const json = JSON.stringify(snapshot);
  const byteLength = UTF8_ENCODER.encode(json).byteLength;
  if (byteLength > SNAPSHOT_MAX_JSON_BYTES) {
    throw new SnapshotValidationError(
      'SNAPSHOT_TOO_LARGE',
      `Serialized snapshot (${byteLength} bytes) exceeds 512 KiB limit (${SNAPSHOT_MAX_JSON_BYTES} bytes).`,
    );
  }
  return { snapshot, json, byteLength };
}

/**
 * Parses and strictly validates an untrusted `.cwsave.json` or clipboard JSON snapshot:
 * enforces `512 KiB` byte ceiling, blocks prototype-pollution keys during `JSON.parse` reviver
 * and tree traversal, enforces depth `<= 16` & cardinality caps, verifies `stateHash`, and
 * safe-snaps blocked 3D poses onto the room `WalkGrid`.
 */
export function parseAndValidateRpgSnapshot(
  rawJson: string,
  options: ValidateRpgSnapshotOptions = {},
): ParsedRpgSnapshotResult {
  if (typeof rawJson !== 'string' || rawJson.length === 0) {
    throw new SnapshotValidationError('SNAPSHOT_INVALID_JSON', 'Snapshot input must be a non-empty JSON string.');
  }
  const byteLength = UTF8_ENCODER.encode(rawJson).byteLength;
  if (byteLength > SNAPSHOT_MAX_JSON_BYTES) {
    throw new SnapshotValidationError(
      'SNAPSHOT_TOO_LARGE',
      `Snapshot payload (${byteLength} bytes) exceeds 512 KiB limit (${SNAPSHOT_MAX_JSON_BYTES} bytes).`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson, (key, value) => {
      if (FORBIDDEN_OBJECT_KEYS.has(key)) {
        throw new SnapshotValidationError(
          'SNAPSHOT_FORBIDDEN_KEY',
          `Snapshot contains forbidden property key "${key}".`,
        );
      }
      return value;
    });
  } catch (err) {
    if (err instanceof SnapshotValidationError) throw err;
    throw new SnapshotValidationError(
      'SNAPSHOT_INVALID_JSON',
      `Malformed snapshot JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  assertTreeSafe(parsed);

  if (!isPlainRecord(parsed)) {
    throw new SnapshotValidationError('SNAPSHOT_SCHEMA_INVALID', 'Snapshot root must be a JSON object.');
  }

  if (parsed.schemaVersion !== SNAPSHOT_SCHEMA_VERSION || parsed.kind !== SNAPSHOT_KIND) {
    throw new SnapshotValidationError(
      'SNAPSHOT_SCHEMA_INVALID',
      `Unsupported snapshot header (schemaVersion=${String(parsed.schemaVersion)}, kind=${String(parsed.kind)}).`,
    );
  }

  const worldId = parsed.worldId;
  const contentPackHash = parsed.contentPackHash;
  const savedAt = parsed.savedAt;
  const roomId = parsed.roomId;
  const stateHash = parsed.stateHash;
  if (
    typeof worldId !== 'string' ||
    !worldId.trim() ||
    typeof contentPackHash !== 'string' ||
    !contentPackHash.trim() ||
    typeof savedAt !== 'string' ||
    !savedAt.trim() ||
    typeof roomId !== 'string' ||
    !roomId.trim() ||
    typeof stateHash !== 'string' ||
    !STATE_HASH_REGEX.test(stateHash)
  ) {
    throw new SnapshotValidationError(
      'SNAPSHOT_SCHEMA_INVALID',
      'Snapshot is missing required string metadata or valid 32-hex stateHash.',
    );
  }

  let runtimeContractHash: string | undefined;
  if (parsed.runtimeContractHash !== undefined) {
    if (typeof parsed.runtimeContractHash !== 'string' || !parsed.runtimeContractHash.trim()) {
      throw new SnapshotValidationError(
        'SNAPSHOT_SCHEMA_INVALID',
        'Snapshot runtimeContractHash must be a non-empty string when present.',
      );
    }
    runtimeContractHash = parsed.runtimeContractHash.trim();
  }

  if (options.expectedWorldId && worldId !== options.expectedWorldId) {
    throw new SnapshotValidationError(
      'SNAPSHOT_WORLD_MISMATCH',
      `Snapshot worldId "${worldId}" does not match loaded world "${options.expectedWorldId}".`,
    );
  }

  if (options.expectedContentPackHash && contentPackHash !== options.expectedContentPackHash) {
    throw new SnapshotValidationError(
      'SNAPSHOT_PACK_MISMATCH',
      `Snapshot contentPackHash "${contentPackHash}" does not match loaded pack "${options.expectedContentPackHash}".`,
    );
  }

  if (
    options.expectedRuntimeContractHash &&
    runtimeContractHash !== undefined &&
    runtimeContractHash !== options.expectedRuntimeContractHash
  ) {
    throw new SnapshotValidationError(
      'SNAPSHOT_PACK_MISMATCH',
      `Snapshot runtimeContractHash "${runtimeContractHash}" does not match loaded pack "${options.expectedRuntimeContractHash}".`,
    );
  }

  if (options.validRoomIds && !options.validRoomIds.has(roomId)) {
    throw new SnapshotValidationError(
      'SNAPSHOT_SCHEMA_INVALID',
      `Snapshot roomId "${roomId}" does not exist in this world.`,
    );
  }

  const rawPose = parsed.pose;
  if (!isPlainRecord(rawPose)) {
    throw new SnapshotValidationError('SNAPSHOT_SCHEMA_INVALID', 'Snapshot pose must be an object.');
  }
  const rawPos = rawPose.position;
  const yawDeg = rawPose.yawDeg;
  const pitchDeg = rawPose.pitchDeg;
  if (
    !Array.isArray(rawPos) ||
    rawPos.length !== 3 ||
    typeof rawPos[0] !== 'number' ||
    typeof rawPos[1] !== 'number' ||
    typeof rawPos[2] !== 'number' ||
    !Number.isFinite(rawPos[0]) ||
    !Number.isFinite(rawPos[1]) ||
    !Number.isFinite(rawPos[2]) ||
    typeof yawDeg !== 'number' ||
    !Number.isFinite(yawDeg) ||
    typeof pitchDeg !== 'number' ||
    !Number.isFinite(pitchDeg)
  ) {
    throw new SnapshotValidationError(
      'SNAPSHOT_SCHEMA_INVALID',
      'Snapshot pose must have finite position [x,y,z], yawDeg, and pitchDeg.',
    );
  }

  const engineState = parsed.engineState;
  if (!isPlainRecord(engineState)) {
    throw new SnapshotValidationError('SNAPSHOT_SCHEMA_INVALID', 'Snapshot engineState must be a plain object.');
  }

  if (options.verifyStateHash !== false) {
    const actualHash = computeCanonicalStateHash(engineState);
    if (actualHash !== stateHash) {
      throw new SnapshotValidationError(
        'SNAPSHOT_STATE_HASH_MISMATCH',
        `Snapshot stateHash mismatch (expected ${stateHash}, computed ${actualHash}).`,
      );
    }
  }

  let propStates: Record<string, string> | undefined;
  if (parsed.propStates !== undefined) {
    if (!isPlainRecord(parsed.propStates)) {
      throw new SnapshotValidationError('SNAPSHOT_SCHEMA_INVALID', 'Snapshot propStates must be a string map.');
    }
    propStates = {};
    for (const [k, v] of Object.entries(parsed.propStates)) {
      if (!SAFE_PROP_ID_REGEX.test(k) || typeof v !== 'string' || !v.trim() || v.length > 64) {
        throw new SnapshotValidationError(
          'SNAPSHOT_SCHEMA_INVALID',
          `Invalid propStates entry for key "${k}".`,
        );
      }
      propStates[k] = v;
    }
  }

  let inspectedHotspots: string[] | undefined;
  if (parsed.inspectedHotspots !== undefined) {
    if (
      !Array.isArray(parsed.inspectedHotspots) ||
      !parsed.inspectedHotspots.every((s) => typeof s === 'string' && s.length > 0 && s.length <= 160)
    ) {
      throw new SnapshotValidationError(
        'SNAPSHOT_SCHEMA_INVALID',
        'Snapshot inspectedHotspots must be an array of non-empty strings.',
      );
    }
    inspectedHotspots = [...parsed.inspectedHotspots];
  }

  const snappedResult = safeSnapPose(
    {
      position: [rawPos[0], rawPos[1], rawPos[2]],
      yawDeg,
      pitchDeg,
    },
    options.walkGrid,
    options.roomSpawnPose,
    options.solidOccupants ?? [],
  );

  const snapshot: CharterRpgSnapshotV1 = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    kind: SNAPSHOT_KIND,
    worldId,
    contentPackHash,
    ...(runtimeContractHash ? { runtimeContractHash } : {}),
    savedAt,
    roomId,
    pose: snappedResult.pose,
    engineState,
    stateHash,
    ...(propStates ? { propStates } : {}),
    ...(inspectedHotspots ? { inspectedHotspots } : {}),
  };

  return {
    snapshot,
    poseSnapped: snappedResult.snapped,
  };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += CHUNK) {
    const sub = bytes.subarray(i, Math.min(i + CHUNK, bytes.byteLength));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const base64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (base64.length % 4)) % 4;
  const padded = base64 + '='.repeat(padLen);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new SnapshotValidationError('SNAPSHOT_INVALID_CODE', 'Clipboard save code has invalid base64url encoding.');
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i) & 0xff;
  }
  return out;
}

async function gzipCompressBounded(raw: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('gzip');
  const writer = cs.writable.getWriter();
  const writePromise = (async () => {
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    await writer.write(copy);
    await writer.close();
  })();

  const reader = cs.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > SNAPSHOT_CLIPBOARD_MAX_COMPRESSED_BYTES) {
          await reader.cancel();
          throw new SnapshotValidationError(
            'SNAPSHOT_TOO_LARGE',
            `Compressed clipboard code exceeds 64 KiB limit (${SNAPSHOT_CLIPBOARD_MAX_COMPRESSED_BYTES} bytes).`,
          );
        }
        chunks.push(value);
      }
    }
    await writePromise;
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

async function gzipDecompressBounded(compressed: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  const writePromise = (async () => {
    const copy = new Uint8Array(compressed.byteLength);
    copy.set(compressed);
    await writer.write(copy);
    await writer.close();
  })().catch(() => {
    // Ignore downstream write abort when reader cancels early on zip-bomb limit or bad stream.
  });

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      let readResult: ReadableStreamReadResult<Uint8Array>;
      try {
        readResult = await reader.read();
      } catch (err) {
        throw new SnapshotValidationError(
          'SNAPSHOT_INVALID_CODE',
          `Corrupt gzip payload in clipboard save code: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (readResult.done) break;
      const chunk = readResult.value;
      if (chunk) {
        total += chunk.byteLength;
        if (total > SNAPSHOT_MAX_JSON_BYTES) {
          await reader.cancel().catch(() => {});
          throw new SnapshotValidationError(
            'SNAPSHOT_DECOMPRESSED_LIMIT',
            `Clipboard save code decompressed past hard 512 KiB safety ceiling (${SNAPSHOT_MAX_JSON_BYTES} bytes).`,
          );
        }
        chunks.push(chunk);
      }
    }
    await writePromise;
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/**
 * Encodes a `CharterRpgSnapshotV1` into a `CW1.<base64url>` gzip clipboard save code.
 */
export async function encodeClipboardSaveCode(snapshot: CharterRpgSnapshotV1): Promise<string> {
  const { json } = serializeRpgSnapshot({
    worldId: snapshot.worldId,
    contentPackHash: snapshot.contentPackHash,
    runtimeContractHash: snapshot.runtimeContractHash,
    roomId: snapshot.roomId,
    pose: snapshot.pose,
    engineState: snapshot.engineState,
    savedAt: snapshot.savedAt,
    propStates: snapshot.propStates,
    inspectedHotspots: snapshot.inspectedHotspots,
  });
  const compressed = await gzipCompressBounded(UTF8_ENCODER.encode(json));
  return `${SNAPSHOT_CLIPBOARD_PREFIX}${bytesToBase64Url(compressed)}`;
}

/**
 * Hardened decoder for untrusted `CW1.<base64url>` clipboard save codes:
 * 1. Validates prefix, strict base64url charset, and `<= 64 KiB` compressed ceiling BEFORE decompression.
 * 2. Streams gzip decompression via `reader.read()` with hard `512 KiB` abort (zip-bomb safe).
 * 3. Runs full `parseAndValidateRpgSnapshot()` validation + `stateHash` check + `WalkGrid` safe-snap.
 */
export async function decodeClipboardSaveCode(
  rawCode: string,
  options: ValidateRpgSnapshotOptions = {},
): Promise<ParsedRpgSnapshotResult> {
  if (typeof rawCode !== 'string') {
    throw new SnapshotValidationError('SNAPSHOT_INVALID_CODE', 'Clipboard save code must be a string.');
  }
  const trimmed = rawCode.trim();
  if (!trimmed.startsWith(SNAPSHOT_CLIPBOARD_PREFIX)) {
    throw new SnapshotValidationError(
      'SNAPSHOT_INVALID_CODE',
      `Clipboard save code must start with "${SNAPSHOT_CLIPBOARD_PREFIX}".`,
    );
  }
  const payload = trimmed.slice(SNAPSHOT_CLIPBOARD_PREFIX.length);
  if (payload.length === 0) {
    throw new SnapshotValidationError('SNAPSHOT_INVALID_CODE', 'Clipboard save code payload is empty.');
  }
  if (payload.length > MAX_BASE64URL_PAYLOAD_CHARS) {
    throw new SnapshotValidationError(
      'SNAPSHOT_TOO_LARGE',
      `Clipboard save code exceeds maximum compressed size (${SNAPSHOT_CLIPBOARD_MAX_COMPRESSED_BYTES} bytes).`,
    );
  }
  if (!CLIPBOARD_CODE_REGEX.test(payload)) {
    throw new SnapshotValidationError(
      'SNAPSHOT_INVALID_CODE',
      'Clipboard save code contains non-base64url characters.',
    );
  }

  const compressed = base64UrlToBytes(payload);
  if (compressed.byteLength === 0 || compressed.byteLength > SNAPSHOT_CLIPBOARD_MAX_COMPRESSED_BYTES) {
    throw new SnapshotValidationError(
      'SNAPSHOT_TOO_LARGE',
      `Clipboard save code compressed size (${compressed.byteLength} bytes) exceeds 64 KiB cap.`,
    );
  }

  const decompressed = await gzipDecompressBounded(compressed);
  let jsonText: string;
  try {
    jsonText = UTF8_DECODER.decode(decompressed);
  } catch {
    throw new SnapshotValidationError(
      'SNAPSHOT_INVALID_JSON',
      'Decompressed clipboard save code is not valid UTF-8.',
    );
  }

  return parseAndValidateRpgSnapshot(jsonText, options);
}
