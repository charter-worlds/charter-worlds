// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/splat-math.ts
// Pure camera pose & spawn-radius clamping math shared by WebGL2 3DGS renderer and Node tests.

export interface SplatSpawnPose {
  position: [number, number, number];
  yawDeg: number;
  moveRadiusMeters: number;
}

export interface SplatCameraState {
  x: number;
  y: number;
  z: number;
  yawRad: number;
  pitchRad: number;
}

export interface SplatClampResult {
  x: number;
  y: number;
  z: number;
  distanceFromSpawn: number;
  clamped: boolean;
}

/** Pure spawn-radius clamp enforcing BakedSplatRef.spawnPose.moveRadiusMeters. */
export function clampPositionToSpawnRadius(
  spawn: SplatSpawnPose,
  x: number,
  y: number,
  z: number,
): SplatClampResult {
  const [sx, sy, sz] = spawn.position;
  const maxR = Math.max(0.25, spawn.moveRadiusMeters);
  const dx = x - sx;
  const dz = z - sz;
  const dist = Math.hypot(dx, dz);
  const clampedY = Math.max(sy - 0.6, Math.min(sy + 0.8, y));
  if (dist > maxR && dist > 1e-6) {
    const scale = maxR / dist;
    return {
      x: sx + dx * scale,
      y: clampedY,
      z: sz + dz * scale,
      distanceFromSpawn: maxR,
      clamped: true,
    };
  }
  return {
    x,
    y: clampedY,
    z,
    distanceFromSpawn: dist,
    clamped: false,
  };
}

export const DEFAULT_SPLAT_SPAWN_POSE: Readonly<SplatSpawnPose> = Object.freeze({
  position: [0, 1.65, 3.2] as [number, number, number],
  yawDeg: 0,
  moveRadiusMeters: 3.5,
});

export interface ResolvedSplatPose {
  pose: SplatSpawnPose;
  source: 'entryPose' | 'spawnPose' | 'default';
  fromRoomId?: string;
}

/** Resolves directional arrival pose (`entryPoses[fromRoomId]`) with fallback to `spawnPose` then default. */
export function resolveDirectionalSplatPose(
  splat: {
    spawnPose?: SplatSpawnPose;
    entryPoses?: Record<string, SplatSpawnPose>;
  } | null | undefined,
  fromRoomId?: string,
): ResolvedSplatPose {
  if (fromRoomId && splat?.entryPoses?.[fromRoomId]) {
    const ep = splat.entryPoses[fromRoomId]!;
    return {
      pose: {
        position: [ep.position[0], ep.position[1], ep.position[2]],
        yawDeg: ep.yawDeg,
        moveRadiusMeters: ep.moveRadiusMeters,
      },
      source: 'entryPose',
      fromRoomId,
    };
  }
  if (splat?.spawnPose) {
    const sp = splat.spawnPose;
    return {
      pose: {
        position: [sp.position[0], sp.position[1], sp.position[2]],
        yawDeg: sp.yawDeg,
        moveRadiusMeters: sp.moveRadiusMeters,
      },
      source: 'spawnPose',
    };
  }
  return {
    pose: {
      position: [
        DEFAULT_SPLAT_SPAWN_POSE.position[0],
        DEFAULT_SPLAT_SPAWN_POSE.position[1],
        DEFAULT_SPLAT_SPAWN_POSE.position[2],
      ],
      yawDeg: DEFAULT_SPLAT_SPAWN_POSE.yawDeg,
      moveRadiusMeters: DEFAULT_SPLAT_SPAWN_POSE.moveRadiusMeters,
    },
    source: 'default',
  };
}

/** Builds column-major OpenGL view matrix for right-handed Y-up camera (yaw=0 faces -Z). */
export function computeViewMatrix(cam: SplatCameraState, out: Float32Array): Float32Array {
  const cosY = Math.cos(cam.yawRad);
  const sinY = Math.sin(cam.yawRad);
  const cosP = Math.cos(cam.pitchRad);
  const sinP = Math.sin(cam.pitchRad);

  // Forward F (unit), Right R (unit), Up U = R x F
  const fx = -sinY * cosP;
  const fy = sinP;
  const fz = -cosY * cosP;

  const rx = cosY;
  const ry = 0;
  const rz = -sinY;

  const ux = -sinP * -sinY;
  const uy = cosP;
  const uz = -sinP * -cosY;

  // Back Z = -F
  const bx = -fx;
  const by = -fy;
  const bz = -fz;

  // Column-major 4x4: [R; U; B] * (p - camPos)
  out[0] = rx;
  out[1] = ux;
  out[2] = bx;
  out[3] = 0;

  out[4] = ry;
  out[5] = uy;
  out[6] = by;
  out[7] = 0;

  out[8] = rz;
  out[9] = uz;
  out[10] = bz;
  out[11] = 0;

  out[12] = -(rx * cam.x + ry * cam.y + rz * cam.z);
  out[13] = -(ux * cam.x + uy * cam.y + uz * cam.z);
  out[14] = -(bx * cam.x + by * cam.y + bz * cam.z);
  out[15] = 1;

  return out;
}
