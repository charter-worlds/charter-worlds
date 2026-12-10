// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/town-audit.ts
// Pure zero-React, zero-Node, zero-Zod town reachability & discovery-flag soft-lock auditor.
// Shared identically by Studio Town Audit, `charter-worlds bundle inspect`, and runtime portal/hotspot guards.

import type { ExitEdge, RoomInteractable, WalkWorldProject } from './schema.js';

export type TownAuditFindingCode =
  | 'DISCONNECTED_ROOM'
  | 'MISSING_FLAG_PRODUCER'
  | 'CIRCULAR_FLAG_SOFTLOCK'
  | 'DISCOVERY_FLAG'
  | 'ORPHAN_HOTSPOT_ANCHOR';

export type TownAuditSeverity = 'error' | 'warning' | 'info';

export interface TownAuditFinding {
  code: TownAuditFindingCode;
  severity: TownAuditSeverity;
  message: string;
  roomId?: string;
  exitId?: string;
  interactableId?: string;
  flag?: string;
}

export interface TownReachabilityAudit {
  solvable: boolean;
  reachableRoomIds: string[];
  obtainableFlags: string[];
  discoverableCount: number;
  findings: TownAuditFinding[];
}

/** Single source of truth for whether an ExitEdge is currently locked given collected discovery flags. */
export function isExitLocked(
  exit: Pick<ExitEdge, 'requiresFlag'>,
  flags: ReadonlySet<string>,
): boolean {
  const req = exit.requiresFlag?.trim();
  return Boolean(req && !flags.has(req));
}

/** Single source of truth for whether a RoomInteractable is currently locked given collected discovery flags. */
export function isInteractableLocked(
  interactable: Pick<RoomInteractable, 'requiresFlag'>,
  flags: ReadonlySet<string>,
): boolean {
  const req = interactable.requiresFlag?.trim();
  return Boolean(req && !flags.has(req));
}

/** Whether an interactable contributes to the standalone Player discovery counter (has lore text or sets a flag). */
export function isDiscoverableInteractable(
  interactable: Pick<RoomInteractable, 'inspectText' | 'setsFlag'>,
): boolean {
  return Boolean(interactable.inspectText?.trim() || interactable.setsFlag?.trim());
}

/** Counts total discoverable interactables across the project (independent of flag count). */
export function countDiscoverableInteractables(
  project: Pick<WalkWorldProject, 'rooms'>,
): number {
  let count = 0;
  for (const room of project.rooms) {
    for (const ia of room.interactables) {
      if (isDiscoverableInteractable(ia)) {
        count++;
      }
    }
  }
  return count;
}

/**
 * Runs a joint monotone fixpoint over `(reachableRooms, obtainableFlags)` starting from `project.startingRoomId`
 * to detect disconnected rooms, missing flag producers, circular/behind-door flag soft-locks,
 * non-blocking discovery flags, and orphan 3D hotspot anchors.
 */
export function auditTownReachability(
  project: Pick<WalkWorldProject, 'startingRoomId' | 'rooms' | 'exits'>,
): TownReachabilityAudit {
  const roomById = new Map(project.rooms.map((r) => [r.id, r]));
  const findings: TownAuditFinding[] = [];

  // 1. Plain graph BFS ignoring all flag locks (distinguishes DISCONNECTED_ROOM vs CIRCULAR_FLAG_SOFTLOCK)
  const graphReachable = new Set<string>();
  if (roomById.has(project.startingRoomId)) {
    const queue: string[] = [project.startingRoomId];
    graphReachable.add(project.startingRoomId);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const ex of project.exits) {
        if (ex.fromRoomId === cur && roomById.has(ex.toRoomId) && !graphReachable.has(ex.toRoomId)) {
          graphReachable.add(ex.toRoomId);
          queue.push(ex.toRoomId);
        } else if (
          ex.bidirectional &&
          ex.toRoomId === cur &&
          roomById.has(ex.fromRoomId) &&
          !graphReachable.has(ex.fromRoomId)
        ) {
          graphReachable.add(ex.fromRoomId);
          queue.push(ex.fromRoomId);
        }
      }
    }
  }

  // 2. Index globally produced and consumed flags + detect orphan hotspotAnchors
  const allProducedFlags = new Set<string>();
  const allConsumedFlags = new Set<string>();

  for (const room of project.rooms) {
    const iaIds = new Set(room.interactables.map((i) => i.id));
    for (const ia of room.interactables) {
      const setFlag = ia.setsFlag?.trim();
      const reqFlag = ia.requiresFlag?.trim();
      if (setFlag) allProducedFlags.add(setFlag);
      if (reqFlag) allConsumedFlags.add(reqFlag);
    }

    const hotspotAnchors = room.neural.bakedSplat?.hotspotAnchors;
    if (hotspotAnchors) {
      for (const anchorKey of Object.keys(hotspotAnchors).sort()) {
        if (!iaIds.has(anchorKey)) {
          findings.push({
            code: 'ORPHAN_HOTSPOT_ANCHOR',
            severity: 'warning',
            roomId: room.id,
            interactableId: anchorKey,
            message: `Room "${room.name}" has a 3D hotspot anchor for missing interactable "${anchorKey}".`,
          });
        }
      }
    }
  }

  for (const ex of project.exits) {
    const reqFlag = ex.requiresFlag?.trim();
    if (reqFlag) allConsumedFlags.add(reqFlag);
  }

  // 3. Joint monotone fixpoint over (reachableRooms, obtainableFlags)
  const reachableRooms = new Set<string>();
  const obtainableFlags = new Set<string>();
  if (roomById.has(project.startingRoomId)) {
    reachableRooms.add(project.startingRoomId);
  }

  let changed = true;
  while (changed) {
    changed = false;

    for (const roomId of reachableRooms) {
      const room = roomById.get(roomId);
      if (!room) continue;
      for (const ia of room.interactables) {
        const setFlag = ia.setsFlag?.trim();
        if (setFlag && !isInteractableLocked(ia, obtainableFlags) && !obtainableFlags.has(setFlag)) {
          obtainableFlags.add(setFlag);
          changed = true;
        }
      }
    }

    for (const ex of project.exits) {
      if (isExitLocked(ex, obtainableFlags)) continue;
      if (reachableRooms.has(ex.fromRoomId) && roomById.has(ex.toRoomId) && !reachableRooms.has(ex.toRoomId)) {
        reachableRooms.add(ex.toRoomId);
        changed = true;
      }
      if (
        ex.bidirectional &&
        reachableRooms.has(ex.toRoomId) &&
        roomById.has(ex.fromRoomId) &&
        !reachableRooms.has(ex.fromRoomId)
      ) {
        reachableRooms.add(ex.fromRoomId);
        changed = true;
      }
    }
  }

  // 4. Classify lock errors (missing producers vs. circular/behind-door soft-locks)
  for (const ex of project.exits) {
    const reqFlag = ex.requiresFlag?.trim();
    if (!reqFlag) continue;
    if (!allProducedFlags.has(reqFlag)) {
      findings.push({
        code: 'MISSING_FLAG_PRODUCER',
        severity: 'error',
        exitId: ex.id,
        roomId: ex.fromRoomId,
        flag: reqFlag,
        message: `Exit "${ex.transitionLabel}" requires flag "${reqFlag}", but no interactable produces it.`,
      });
    } else if (!obtainableFlags.has(reqFlag)) {
      findings.push({
        code: 'CIRCULAR_FLAG_SOFTLOCK',
        severity: 'error',
        exitId: ex.id,
        roomId: ex.fromRoomId,
        flag: reqFlag,
        message: `Exit "${ex.transitionLabel}" requires flag "${reqFlag}", which cannot be obtained before unlocking this path.`,
      });
    }
  }

  for (const room of project.rooms) {
    for (const ia of room.interactables) {
      const reqFlag = ia.requiresFlag?.trim();
      if (!reqFlag) continue;
      if (!allProducedFlags.has(reqFlag)) {
        findings.push({
          code: 'MISSING_FLAG_PRODUCER',
          severity: 'error',
          roomId: room.id,
          interactableId: ia.id,
          flag: reqFlag,
          message: `Interactable "${ia.name}" in "${room.name}" requires flag "${reqFlag}", but no interactable produces it.`,
        });
      } else if (!obtainableFlags.has(reqFlag)) {
        findings.push({
          code: 'CIRCULAR_FLAG_SOFTLOCK',
          severity: 'error',
          roomId: room.id,
          interactableId: ia.id,
          flag: reqFlag,
          message: `Interactable "${ia.name}" in "${room.name}" requires flag "${reqFlag}", which is locked behind a circular or unreachable dependency.`,
        });
      }
    }
  }

  // 5. Classify unreachable rooms (disconnected vs. soft-locked behind a circular lock)
  for (const room of project.rooms) {
    if (reachableRooms.has(room.id)) continue;
    if (!graphReachable.has(room.id)) {
      findings.push({
        code: 'DISCONNECTED_ROOM',
        severity: 'error',
        roomId: room.id,
        message: `Room "${room.name}" (${room.id}) is not reachable by any exit from starting room "${project.startingRoomId}".`,
      });
    } else {
      const blockedByMissingOnly = findings.some((f) => f.code === 'MISSING_FLAG_PRODUCER') &&
        !findings.some((f) => f.code === 'CIRCULAR_FLAG_SOFTLOCK');
      if (!blockedByMissingOnly) {
        findings.push({
          code: 'CIRCULAR_FLAG_SOFTLOCK',
          severity: 'error',
          roomId: room.id,
          message: `Room "${room.name}" (${room.id}) is connected by exits but soft-locked behind an unobtainable flag.`,
        });
      }
    }
  }

  // 6. Non-blocking info note for pure discovery/lore flags (produced, never gating any exit/interactable)
  for (const flag of [...allProducedFlags].sort()) {
    if (!allConsumedFlags.has(flag)) {
      findings.push({
        code: 'DISCOVERY_FLAG',
        severity: 'info',
        flag,
        message: `Flag "${flag}" is recorded as a discovery/lore flag (not gating any exit or interactable).`,
      });
    }
  }

  const solvable = !findings.some((f) => f.severity === 'error');
  return {
    solvable,
    reachableRoomIds: [...reachableRooms].sort(),
    obtainableFlags: [...obtainableFlags].sort(),
    discoverableCount: countDiscoverableInteractables(project),
    findings,
  };
}
