// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/player/town-map-travel.ts
// Fast-travel shortest-path BFS reachability & SVG node binding for lazy town-map-*.js.

import type { WalkWorldProject } from '../shared/schema.js';
import { isExitLocked } from '../shared/town-audit.js';

export type FastTravelSelectHandler = (
  targetRoomId: string,
  pathRoomIds: readonly string[],
) => void;

export interface FastTravelNodeLike {
  id: string;
  label: string;
  state: 'current' | 'visited' | 'neighbor';
  travelPath?: readonly string[];
}

export interface InteractiveSvgNodeLike {
  setAttribute(k: string, v: string): void;
  addEventListener?: (type: string, listener: (ev: Event) => void) => void;
}

/**
 * Computes shortest-path BFS reachability from `currentRoomId` over currently-unlocked
 * `project.exits` restricted exclusively to `visitedRoomIds`.
 */
export function computeFastTravelPaths(
  project: Pick<WalkWorldProject, 'exits'>,
  visitedRoomIds: ReadonlySet<string>,
  currentRoomId: string,
  activeFlags: ReadonlySet<string>,
): Map<string, readonly string[]> {
  const paths = new Map<string, readonly string[]>();
  if (!visitedRoomIds.has(currentRoomId)) return paths;

  const adj = new Map<string, string[]>();
  const addEdge = (from: string, to: string): void => {
    if (!visitedRoomIds.has(from) || !visitedRoomIds.has(to)) return;
    let list = adj.get(from);
    if (!list) {
      list = [];
      adj.set(from, list);
    }
    if (!list.includes(to)) list.push(to);
  };

  for (const ex of project.exits) {
    if (isExitLocked(ex, activeFlags)) continue;
    addEdge(ex.fromRoomId, ex.toRoomId);
    if (ex.bidirectional) addEdge(ex.toRoomId, ex.fromRoomId);
  }

  const parent = new Map<string, string | null>([[currentRoomId, null]]);
  const queue: string[] = [currentRoomId];
  let head = 0;

  while (head < queue.length) {
    const cur = queue[head++]!;
    const neighbors = adj.get(cur);
    if (!neighbors) continue;
    for (const next of neighbors) {
      if (parent.has(next)) continue;
      parent.set(next, cur);
      queue.push(next);
    }
  }

  for (const roomId of parent.keys()) {
    if (roomId === currentRoomId) continue;
    const chain: string[] = [];
    let cursor: string | null | undefined = roomId;
    while (cursor) {
      chain.push(cursor);
      cursor = parent.get(cursor);
    }
    chain.reverse();
    paths.set(roomId, chain);
  }

  return paths;
}

/**
 * Marks a reachable visited `<g>` node as an accessible SVG button (`role="button"`,
 * `tabindex="0"`, `data-room-id`, `aria-label`) and binds click + Enter/Space activation.
 */
export function bindFastTravelNode(
  groupEl: InteractiveSvgNodeLike,
  node: FastTravelNodeLike,
  onSelectRoom?: FastTravelSelectHandler,
): void {
  if (!onSelectRoom || node.state !== 'visited' || !node.travelPath || node.travelPath.length < 2) {
    return;
  }
  const travelPath = node.travelPath;
  groupEl.setAttribute('class', 'map-node visited travelable');
  groupEl.setAttribute('role', 'button');
  groupEl.setAttribute('tabindex', '0');
  groupEl.setAttribute('data-room-id', node.id);
  groupEl.setAttribute('aria-label', `Fast travel to ${node.label}`);

  if (typeof groupEl.addEventListener !== 'function') return;

  const activate = (): void => {
    onSelectRoom(node.id, travelPath);
  };
  groupEl.addEventListener('click', (ev) => {
    ev.stopPropagation?.();
    activate();
  });
  groupEl.addEventListener('keydown', (ev) => {
    const kev = ev as KeyboardEvent;
    if (kev.key === 'Enter' || kev.key === ' ' || kev.code === 'Space') {
      kev.preventDefault();
      kev.stopPropagation?.();
      activate();
    }
  });
}
