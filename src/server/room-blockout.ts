// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// Export-only flat room plans. World graph rectangles are never a source of metres.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { z } from 'zod';
import type { SplatSpawnPose } from '../shared/splat-math.js';
import type { HotspotAnchor3D, PortalAnchor3D, RoomNode, WalkGridData, WalkWorldProject } from '../shared/schema.js';
import { encodeWalkGridRle } from '../shared/walk-grid.js';
import { WALK_CELL_BLOCKED } from '../shared/walk-grid-runtime.js';

const id = z.string().min(1).max(256);
const index = z.number().int().nonnegative();
const cell = z.tuple([index, index]);
const planSchema = z.strictObject({
  version: z.literal(1),
  projectId: id,
  rooms: z.array(z.strictObject({
    roomId: id,
    cellSizeMeters: z.number().min(0.25).max(1),
    rows: z.array(z.string().min(1).max(96).regex(/^[.#]+$/)).min(1).max(96),
    spawn: cell,
    yawDeg: z.number().min(-360).max(360).default(0),
    portals: z.array(z.strictObject({ exitId: id, targetRoomId: id, cell })).max(128),
    hotspots: z.array(z.strictObject({ interactableId: id, cell })).max(128).default([]),
  })).min(1).max(128),
});

export class BlockoutError extends Error {}

export function readBlockoutFile(file: string): unknown {
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) {
      throw new Error('expected a JSON file of at most 2 MiB');
    }
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as unknown;
  } catch (err) {
    throw new BlockoutError(`Cannot read blockout "${file}": ${(err as Error).message}`);
  }
}

export interface RoomBlockout {
  grid: WalkGridData;
  spawnPose: SplatSpawnPose;
  portalAnchors: Record<string, PortalAnchor3D>;
  hotspotAnchors: Record<string, HotspotAnchor3D>;
}

type PlanRoom = z.output<typeof planSchema>['rooms'][number];
type Cell = [number, number];
const radius = 0.35;

function compileRoom(plan: PlanRoom, exits: Map<string, string>, room: RoomNode): RoomBlockout {
  const { roomId, rows, cellSizeMeters: size, spawn, yawDeg } = plan;
  const width = rows[0]!.length;
  const height = rows.length;
  if (rows.some(row => row.length !== width)) throw new BlockoutError(`${roomId}: ragged floor plan`);
  const cells = Uint16Array.from(rows.join('').split('').map(ch => ch === '#' ? WALK_CELL_BLOCKED : 0));
  const originX = -width * size / 2;
  const originZ = -height * size / 2;
  const position = ([x, z]: Cell): [number, number, number] =>
    [originX + (x + 0.5) * size, 1, originZ + (z + 0.5) * size];
  function floor([x, z]: Cell, marker: string): number {
    if (rows[z]?.[x] !== '.') throw new BlockoutError(`${roomId}: ${marker} at [${x},${z}] is outside the floor or blocked`);
    return z * width + x;
  }

  // Four neighbours only. Corner contact does not create a passage.
  const reachable = new Set([floor(spawn, 'spawn')]);
  for (const i of reachable) {
    const x = i % width;
    for (const next of [i - width, i + width, x ? i - 1 : -1, x + 1 < width ? i + 1 : -1]) {
      if (cells[next] === 0) reachable.add(next);
    }
  }
  const portalAnchors: Record<string, PortalAnchor3D> = Object.create(null);
  const used = new Map<string, Cell>([['spawn', spawn]]);
  for (const p of plan.portals) {
    const key = p.exitId;
    if (Object.hasOwn(portalAnchors, key)) throw new BlockoutError(`${roomId}: duplicate exit ${key}`);
    if (exits.get(key) !== p.targetRoomId) {
      throw new BlockoutError(`${roomId}: invalid outgoing exit or destination ${key} -> ${p.targetRoomId}`);
    }
    if (!reachable.has(floor(p.cell, key))) throw new BlockoutError(`${roomId}: unreachable exit ${key}`);
    for (const [name, at] of used) {
      // UE imports boxes. Also reject diagonal overlap that sphere checks alone would miss.
      if (Math.max(Math.abs(p.cell[0] - at[0]), Math.abs(p.cell[1] - at[1])) * size <= 2 * radius) {
        throw new BlockoutError(`${roomId}: ${key} overlaps ${name}`);
      }
    }
    used.set('exit ' + key, p.cell);
    portalAnchors[key] = { position: position(p.cell), triggerRadiusMeters: radius, walkThroughEnabled: true };
  }
  for (const key of exits.keys()) {
    if (!Object.hasOwn(portalAnchors, key)) throw new BlockoutError(`${roomId}: missing outgoing exit ${key}`);
  }
  if (cells.some((v, i) => v === 0 && !reachable.has(i))) {
    throw new BlockoutError(`${roomId}: disconnected floor cells`);
  }
  const hotspotAnchors: Record<string, HotspotAnchor3D> = Object.create(null);
  for (const { interactableId: key, cell: at } of plan.hotspots) {
    if (!room.interactables.some(i => i.id === key)) throw new BlockoutError(`${roomId}: unknown hotspot ${key}`);
    if (Object.hasOwn(hotspotAnchors, key)) throw new BlockoutError(`${roomId}: duplicate hotspot ${key}`);
    floor(at, key);
    hotspotAnchors[key] = { position: position(at) };
  }
  const sourceTransformHash = createHash('sha256').update(JSON.stringify({ rows, size })).digest('hex');
  return {
    grid: {
      version: 1, cellSizeMeters: size, width, height, originX, originY: 0, originZ,
      heightStepMeters: 0.002, rleBase64: encodeWalkGridRle(cells), reachableCellCount: reachable.size,
      sourceTransformHash,
    },
    spawnPose: { position: position(spawn), yawDeg, moveRadiusMeters: Math.min(25, Math.hypot(width, height) * size) },
    portalAnchors,
    hotspotAnchors,
  };
}

export function compileBlockouts(input: unknown, project: WalkWorldProject): Map<string, RoomBlockout> {
  const parsed = planSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new BlockoutError(`Blockout ${issue.path.join('.')}: ${issue.message}`);
  }
  if (parsed.data.projectId !== project.id) throw new BlockoutError(`Expected blockout for project ${project.id}`);
  const result = new Map<string, RoomBlockout>();
  for (const plan of parsed.data.rooms) {
    const room = project.rooms.find(r => r.id === plan.roomId);
    if (!room) throw new BlockoutError(`Unknown room ${plan.roomId}`);
    if (result.has(room.id)) throw new BlockoutError(`Duplicate room ${room.id}`);
    if (room.neural.bakedSplat) throw new BlockoutError(`${room.id}: cannot override a baked room`);
    const exits = new Map<string, string>();
    for (const e of project.exits) {
      if (e.fromRoomId === room.id) exits.set(e.id, e.toRoomId);
      else if (e.bidirectional && e.toRoomId === room.id) exits.set(e.id, e.fromRoomId);
    }
    result.set(room.id, compileRoom(plan, exits, room));
  }
  return result;
}
