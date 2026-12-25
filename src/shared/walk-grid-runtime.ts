// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/walk-grid-runtime.ts
// Ultra-lean (< 1.0 kB gz), zero-React, zero-Node, zero-Zod runtime decoder and 2D sliding-capsule
// wall/step collision solver for the standalone Web Player and Studio WalkableStage.

import type { WalkGridData } from './schema.js';

export const WALK_CELL_BLOCKED = 0xffff;
const MAX_GRID_DIM = 256;
const MAX_RLE_BASE64_LEN = 65_536;

export interface DecodedWalkGrid {
  readonly cellSizeMeters: number;
  readonly width: number;
  readonly height: number;
  readonly originX: number;
  readonly originY: number;
  readonly originZ: number;
  readonly heightStepMeters: number;
  readonly cells: Uint16Array;
}

export interface WalkSlideResult {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly floorY: number | null;
  readonly collided: boolean;
  readonly escapedBlocked: boolean;
}

export interface DynamicCircleObstacle {
  readonly x: number;
  readonly z: number;
  readonly radiusMeters: number;
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i) & 0xff;
  }
  return out;
}

/** Decodes an inline RLE Uint16 WalkGrid payload with strict dimension and overflow bounds. */
export function decodeWalkGrid(data: WalkGridData): DecodedWalkGrid {
  const { width, height, cellSizeMeters, originX, originY, originZ, rleBase64 } = data;
  const heightStepMeters = data.heightStepMeters ?? 0.002;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > MAX_GRID_DIM ||
    height > MAX_GRID_DIM ||
    !(cellSizeMeters >= 0.05 && cellSizeMeters <= 1.0) ||
    !(heightStepMeters >= 0.001 && heightStepMeters <= 0.05) ||
    typeof rleBase64 !== 'string' ||
    rleBase64.length === 0 ||
    rleBase64.length > MAX_RLE_BASE64_LEN
  ) {
    throw new Error('Invalid WalkGrid metadata or payload bounds');
  }
  if (!Number.isFinite(originX) || !Number.isFinite(originY) || !Number.isFinite(originZ)) {
    throw new Error('Invalid WalkGrid origin coordinates');
  }

  const raw = decodeBase64ToBytes(rleBase64);
  if (raw.byteLength === 0 || (raw.byteLength & 3) !== 0) {
    throw new Error('Corrupt WalkGrid RLE payload length');
  }

  const total = width * height;
  const cells = new Uint16Array(total);
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let cursor = 0;
  for (let o = 0; o < raw.byteLength; o += 4) {
    const val = view.getUint16(o, true);
    const run = view.getUint16(o + 2, true);
    if (run === 0 || cursor + run > total) {
      throw new Error('WalkGrid RLE run overflow');
    }
    cells.fill(val, cursor, cursor + run);
    cursor += run;
  }
  if (cursor !== total) {
    throw new Error(`Truncated WalkGrid RLE: decoded ${cursor} of ${total} cells`);
  }

  return {
    cellSizeMeters,
    width,
    height,
    originX,
    originY,
    originZ,
    heightStepMeters,
    cells,
  };
}

/** Returns world floor elevation (meters) at (x, z), or null when blocked / out of bounds. */
export function sampleWalkGridFloorY(grid: DecodedWalkGrid, x: number, z: number): number | null {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const gx = Math.floor((x - grid.originX) / grid.cellSizeMeters);
  const gz = Math.floor((z - grid.originZ) / grid.cellSizeMeters);
  if (
    !Number.isInteger(gx) ||
    !Number.isInteger(gz) ||
    gx < 0 ||
    gz < 0 ||
    gx >= grid.width ||
    gz >= grid.height
  ) {
    return null;
  }
  const v = grid.cells[gz * grid.width + gx];
  if (v === undefined || v === WALK_CELL_BLOCKED) return null;
  return grid.originY + v * grid.heightStepMeters;
}

function findNearestWalkableCenter(
  grid: DecodedWalkGrid,
  x: number,
  z: number,
): [number, number, number] | null {
  const cs = grid.cellSizeMeters;
  let bestD2 = Infinity;
  let bestX = 0;
  let bestZ = 0;
  let bestY = 0;
  for (let gz = 0; gz < grid.height; gz++) {
    const cz = grid.originZ + (gz + 0.5) * cs;
    const dz = cz - z;
    const row = gz * grid.width;
    for (let gx = 0; gx < grid.width; gx++) {
      const v = grid.cells[row + gx]!;
      if (v === WALK_CELL_BLOCKED) continue;
      const cx = grid.originX + (gx + 0.5) * cs;
      const dx = cx - x;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestX = cx;
        bestZ = cz;
        bestY = grid.originY + v * grid.heightStepMeters;
      }
    }
  }
  return bestD2 < Infinity ? [bestX, bestY, bestZ] : null;
}

/**
 * Pure 2D tangential circle-vs-circle pushout for dynamic solid occupants (default 0.30 m radius
 * + 0.22 m player capsule = 0.52 m center standoff). Used both inside `resolveWalkGridSlide()`
 * and in spawn-radius fallback rooms without a WalkGrid.
 */
export function resolveDynamicCircleSlide(
  x: number,
  z: number,
  obstacles: readonly DynamicCircleObstacle[] | undefined,
  playerRadiusMeters = 0.22,
): { readonly x: number; readonly z: number; readonly collided: boolean } {
  if (!obstacles || obstacles.length === 0) {
    return { x, z, collided: false };
  }
  const rPlayer = Math.max(0.05, Math.min(0.6, playerRadiusMeters));
  let cx = x;
  let cz = z;
  let collided = false;
  for (let iter = 0; iter < 3; iter++) {
    let pushed = false;
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i]!;
      const rObs = obs.radiusMeters;
      if (!(rObs > 0)) continue;
      const minDist = rPlayer + rObs;
      const dx = cx - obs.x;
      const dz = cz - obs.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= minDist * minDist) continue;
      collided = true;
      pushed = true;
      if (d2 > 1e-10) {
        const d = Math.sqrt(d2);
        const push = minDist - d;
        cx += (dx / d) * push;
        cz += (dz / d) * push;
      } else {
        cx += minDist;
      }
    }
    if (!pushed) break;
  }
  return { x: cx, z: cz, collided };
}

/**
 * Radially pushes a player standing inside a newly materialized dynamic circle obstacle
 * (such as a closing door or solid prop state with `collisionRadiusMeters > 0`) outside
 * `R_prop + R_player + clearanceMeters` (default `+0.02 m`), clamped onto walkable `WalkGrid` cells.
 */
export function resolveObstaclePushOut(
  x: number,
  z: number,
  obstacles: readonly DynamicCircleObstacle[] | undefined,
  walkGrid?: DecodedWalkGrid | null,
  playerRadiusMeters = 0.22,
  clearanceMeters = 0.02,
): { readonly x: number; readonly z: number; readonly pushed: boolean } {
  const hit = resolveDynamicCircleSlide(x, z, obstacles, playerRadiusMeters);
  if (!hit.collided) return { x, z, pushed: false };
  const rPlayer = Math.max(0.05, Math.min(0.6, playerRadiusMeters));
  const extra = Math.max(0, Math.min(0.25, clearanceMeters));
  const out = resolveDynamicCircleSlide(x, z, obstacles, rPlayer + extra);
  if (!walkGrid || sampleWalkGridFloorY(walkGrid, out.x, out.z) !== null) {
    return { x: out.x, z: out.z, pushed: true };
  }
  const blocker = obstacles?.find(
    (o) => o.radiusMeters > 0 && Math.hypot(x - o.x, z - o.z) < rPlayer + o.radiusMeters,
  );
  if (blocker) {
    const td = rPlayer + blocker.radiusMeters + extra;
    let bx = out.x;
    let bz = out.z;
    let bd2 = Infinity;
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      const cx = blocker.x + Math.cos(a) * td;
      const cz = blocker.z + Math.sin(a) * td;
      if (sampleWalkGridFloorY(walkGrid, cx, cz) === null) continue;
      if (resolveDynamicCircleSlide(cx, cz, obstacles, rPlayer - 1e-4).collided) continue;
      const d2 = (cx - x) * (cx - x) + (cz - z) * (cz - z);
      if (d2 < bd2) {
        bd2 = d2;
        bx = cx;
        bz = cz;
      }
    }
    if (bd2 < Infinity) return { x: bx, z: bz, pushed: true };
  }
  const nearest = findNearestWalkableCenter(walkGrid, out.x, out.z);
  return nearest ? { x: nearest[0], z: nearest[2], pushed: true } : { x: out.x, z: out.z, pushed: true };
}

/**
 * 2D grid DDA raycast over a `DecodedWalkGrid` to determine whether unobstructed line-of-sight
 * exists between camera `(fromX, fromZ)` and target `(toX, toZ)`.
 * Excludes the starting cell and the final target cell (so wall-mounted plaques flush on a
 * wall boundary stay visible while pins behind wall cells are dimmed).
 */
export function hasWalkGridLineOfSight(
  grid: DecodedWalkGrid,
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
): boolean {
  if (
    !Number.isFinite(fromX) ||
    !Number.isFinite(fromZ) ||
    !Number.isFinite(toX) ||
    !Number.isFinite(toZ)
  ) {
    return false;
  }
  const cs = grid.cellSizeMeters;
  const x0 = (fromX - grid.originX) / cs;
  const z0 = (fromZ - grid.originZ) / cs;
  const x1 = (toX - grid.originX) / cs;
  const z1 = (toZ - grid.originZ) / cs;

  let gx = Math.floor(x0);
  let gz = Math.floor(z0);
  const endGx = Math.floor(x1);
  const endGz = Math.floor(z1);

  if (gx === endGx && gz === endGz) return true;

  const dx = x1 - x0;
  const dz = z1 - z0;
  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;
  const tDeltaX = stepX !== 0 ? Math.abs(1 / dx) : Infinity;
  const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dz) : Infinity;
  let tMaxX =
    stepX > 0
      ? (gx + 1 - x0) * tDeltaX
      : stepX < 0
        ? (x0 - gx) * tDeltaX
        : Infinity;
  let tMaxZ =
    stepZ > 0
      ? (gz + 1 - z0) * tDeltaZ
      : stepZ < 0
        ? (z0 - gz) * tDeltaZ
        : Infinity;

  const maxSteps = Math.min(
    Math.max(514, grid.width + grid.height + 2),
    Math.abs(endGx - gx) + Math.abs(endGz - gz) + 2,
  );
  for (let step = 0; step < maxSteps; step++) {
    if (gx !== endGx && (gz === endGz || tMaxX < tMaxZ)) {
      gx += stepX;
      tMaxX += tDeltaX;
    } else {
      gz += stepZ;
      tMaxZ += tDeltaZ;
    }
    if (gx === endGx && gz === endGz) return true;
    // Allow 1-cell border immediately adjacent to the destination when destination itself sits on a wall
    const nearEnd = Math.abs(gx - endGx) <= 1 && Math.abs(gz - endGz) <= 1;
    if (gx >= 0 && gz >= 0 && gx < grid.width && gz < grid.height) {
      if (grid.cells[gz * grid.width + gx] === WALK_CELL_BLOCKED) {
        if (!nearEnd) return false;
        // If near destination, check if destination itself is blocked (front-of-wall plaque vs behind-wall pin)
        const endBlocked =
          endGx < 0 ||
          endGz < 0 ||
          endGx >= grid.width ||
          endGz >= grid.height ||
          grid.cells[endGz * grid.width + endGx] === WALK_CELL_BLOCKED;
        if (!endBlocked) return false;
      }
    }
  }
  return false;
}

/**
 * 3-iteration 2D sliding-circle-vs-cell-AABB solver with smooth floor height stepping,
 * dynamic solid-occupant circle pushout (default 0.30 m radius -> 0.52 m standoff),
 * and trapped-capsule clearance-gradient escape (never freezes a player starting in a blocked cell).
 */
export function resolveWalkGridSlide(
  grid: DecodedWalkGrid,
  fromPos: readonly [number, number, number],
  toPos: readonly [number, number, number],
  radiusMeters = 0.22,
  maxStepMeters = 0.3,
  obstacles?: readonly DynamicCircleObstacle[],
): WalkSlideResult {
  const cs = grid.cellSizeMeters;
  const r = Math.max(0.05, Math.min(0.6, radiusMeters));
  const fromFloor = sampleWalkGridFloorY(grid, fromPos[0], fromPos[2]);
  const eyeOffset =
    fromFloor !== null ? Math.max(0.5, Math.min(2.5, fromPos[1] - fromFloor)) : 1.65;

  // Trapped-capsule clearance-gradient escape when starting outside walkable space
  if (fromFloor === null) {
    const directFloor = sampleWalkGridFloorY(grid, toPos[0], toPos[2]);
    if (directFloor !== null) {
      return {
        x: toPos[0],
        y: directFloor + eyeOffset,
        z: toPos[2],
        floorY: directFloor,
        collided: false,
        escapedBlocked: true,
      };
    }
    const nearest = findNearestWalkableCenter(grid, fromPos[0], fromPos[2]);
    if (!nearest) {
      return {
        x: toPos[0],
        y: toPos[1],
        z: toPos[2],
        floorY: null,
        collided: false,
        escapedBlocked: true,
      };
    }
    const dFrom = Math.hypot(nearest[0] - fromPos[0], nearest[2] - fromPos[2]);
    const dTo = Math.hypot(nearest[0] - toPos[0], nearest[2] - toPos[2]);
    if (dTo < dFrom - 1e-5) {
      return {
        x: toPos[0],
        y: toPos[1],
        z: toPos[2],
        floorY: null,
        collided: false,
        escapedBlocked: true,
      };
    }
    const moveLen = Math.hypot(toPos[0] - fromPos[0], toPos[2] - fromPos[2]);
    if (moveLen > 1e-5 && dFrom > 1e-5) {
      const step = Math.min(moveLen, dFrom);
      const nx = fromPos[0] + ((nearest[0] - fromPos[0]) / dFrom) * step;
      const nz = fromPos[2] + ((nearest[2] - fromPos[2]) / dFrom) * step;
      const nf = sampleWalkGridFloorY(grid, nx, nz);
      return {
        x: nx,
        y: nf !== null ? nf + eyeOffset : toPos[1],
        z: nz,
        floorY: nf,
        collided: true,
        escapedBlocked: true,
      };
    }
    return {
      x: fromPos[0],
      y: fromPos[1],
      z: fromPos[2],
      floorY: null,
      collided: true,
      escapedBlocked: false,
    };
  }

  const minXBound = grid.originX + Math.min(r, grid.width * cs * 0.5);
  const maxXBound = grid.originX + grid.width * cs - Math.min(r, grid.width * cs * 0.5);
  const minZBound = grid.originZ + Math.min(r, grid.height * cs * 0.5);
  const maxZBound = grid.originZ + grid.height * cs - Math.min(r, grid.height * cs * 0.5);

  const totalDx = toPos[0] - fromPos[0];
  const totalDz = toPos[2] - fromPos[2];
  const totalDist = Math.hypot(totalDx, totalDz);
  const substeps = Math.max(1, Math.min(8, Math.ceil(totalDist / Math.max(0.05, r * 0.5))));
  const stepDx = totalDx / substeps;
  const stepDz = totalDz / substeps;

  let x = fromPos[0];
  let z = fromPos[2];
  let curFloor = fromFloor;
  let collided = false;

  for (let s = 0; s < substeps; s++) {
    const prevX = x;
    const prevZ = z;
    x += stepDx;
    z += stepDz;

    if (x < minXBound) {
      x = minXBound;
      collided = true;
    } else if (x > maxXBound) {
      x = maxXBound;
      collided = true;
    }
    if (z < minZBound) {
      z = minZBound;
      collided = true;
    } else if (z > maxZBound) {
      z = maxZBound;
      collided = true;
    }

    // 3-iteration 2D circle-vs-cell-AABB sliding pass per substep
    for (let iter = 0; iter < 3; iter++) {
      const refFloor = sampleWalkGridFloorY(grid, x, z) ?? curFloor;
      const gx0 = Math.max(0, Math.floor((x - r - grid.originX) / cs));
      const gx1 = Math.min(grid.width - 1, Math.floor((x + r - grid.originX) / cs));
      const gz0 = Math.max(0, Math.floor((z - r - grid.originZ) / cs));
      const gz1 = Math.min(grid.height - 1, Math.floor((z + r - grid.originZ) / cs));

      for (let gz = gz0; gz <= gz1; gz++) {
        const cz0 = grid.originZ + gz * cs;
        const cz1 = cz0 + cs;
        const row = gz * grid.width;
        for (let gx = gx0; gx <= gx1; gx++) {
          const v = grid.cells[row + gx]!;
          const solid =
            v === WALK_CELL_BLOCKED ||
            Math.abs(grid.originY + v * grid.heightStepMeters - refFloor) > maxStepMeters;
          if (!solid) continue;

          const cx0 = grid.originX + gx * cs;
          const cx1 = cx0 + cs;
          const qx = x < cx0 ? cx0 : x > cx1 ? cx1 : x;
          const qz = z < cz0 ? cz0 : z > cz1 ? cz1 : z;
          const dx = x - qx;
          const dz = z - qz;
          const d2 = dx * dx + dz * dz;
          if (d2 >= r * r) continue;

          collided = true;
          if (d2 > 1e-10) {
            const d = Math.sqrt(d2);
            const push = r - d;
            x += (dx / d) * push;
            z += (dz / d) * push;
          } else {
            const dl = x - cx0;
            const dr = cx1 - x;
            const dt = z - cz0;
            const db = cz1 - z;
            const m = Math.min(dl, dr, dt, db);
            if (m === dl) x = cx0 - r;
            else if (m === dr) x = cx1 + r;
            else if (m === dt) z = cz0 - r;
            else z = cz1 + r;
          }
        }
      }

      if (obstacles && obstacles.length > 0) {
        for (let oi = 0; oi < obstacles.length; oi++) {
          const obs = obstacles[oi]!;
          if (!(obs.radiusMeters > 0)) continue;
          const minDist = r + obs.radiusMeters;
          const dx = x - obs.x;
          const dz = z - obs.z;
          const d2 = dx * dx + dz * dz;
          if (d2 >= minDist * minDist) continue;
          collided = true;
          if (d2 > 1e-10) {
            const d = Math.sqrt(d2);
            const push = minDist - d;
            x += (dx / d) * push;
            z += (dz / d) * push;
          } else {
            x += minDist;
          }
        }
      }
    }

    const nextFloor = sampleWalkGridFloorY(grid, x, z);
    if (nextFloor === null || Math.abs(nextFloor - curFloor) > maxStepMeters) {
      x = prevX;
      z = prevZ;
      collided = true;
      break;
    }
    curFloor = nextFloor;
  }

  return {
    x,
    y: curFloor + eyeOffset,
    z,
    floorY: curFloor,
    collided,
    escapedBlocked: false,
  };
}
