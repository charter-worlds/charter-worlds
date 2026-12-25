// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/player/town-map.ts
// Zero-React static auto-fit SVG Town Map renderer (<=90 LOC, pure createElementNS, zero pan/zoom).

import type { WalkWorldProject } from '../shared/schema.js';
import { isExitLocked } from '../shared/town-audit.js';
import { bindFastTravelNode, computeFastTravelPaths, type FastTravelSelectHandler, type InteractiveSvgNodeLike } from './town-map-travel.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
export type { FastTravelSelectHandler } from './town-map-travel.js';

export interface TownMapModel {
  viewBox: string;
  nodes: Array<{ id: string; label: string; cx: number; cy: number; state: 'current' | 'visited' | 'neighbor'; travelPath?: readonly string[] }>;
  edges: Array<{ id: string; x1: number; y1: number; x2: number; y2: number; locked: boolean }>;
}

export function buildTownMapModel(
  project: Pick<WalkWorldProject, 'rooms' | 'exits'>,
  visitedRoomIds: ReadonlySet<string>,
  currentRoomId: string,
  activeFlags: ReadonlySet<string>,
): TownMapModel {
  const neighborIds = new Set<string>();
  for (const ex of project.exits) {
    if (visitedRoomIds.has(ex.fromRoomId) && !visitedRoomIds.has(ex.toRoomId)) neighborIds.add(ex.toRoomId);
    if (ex.bidirectional && visitedRoomIds.has(ex.toRoomId) && !visitedRoomIds.has(ex.fromRoomId)) neighborIds.add(ex.fromRoomId);
  }
  const travelPaths = computeFastTravelPaths(project, visitedRoomIds, currentRoomId, activeFlags);
  const visible = project.rooms.filter((r) => visitedRoomIds.has(r.id) || neighborIds.has(r.id));
  const posById = new Map<string, { cx: number; cy: number }>();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const nodes: TownMapModel['nodes'] = visible.map((r, idx) => {
    const g = r.graphRect;
    const cx = (g ? g.gridX + g.gridWidth * 0.5 : idx * 24) * 14;
    const cy = (g ? g.gridY + g.gridHeight * 0.5 : 0) * 14;
    posById.set(r.id, { cx, cy });
    if (cx < minX) minX = cx; if (cy < minY) minY = cy;
    if (cx > maxX) maxX = cx; if (cy > maxY) maxY = cy;
    const state = r.id === currentRoomId ? 'current' : visitedRoomIds.has(r.id) ? 'visited' : 'neighbor';
    const travelPath = state === 'visited' ? travelPaths.get(r.id) : undefined;
    return { id: r.id, label: state === 'neighbor' ? '?' : r.name, cx, cy, state, ...(travelPath ? { travelPath } : {}) };
  });
  const edges: TownMapModel['edges'] = [];
  for (const ex of project.exits) {
    const a = posById.get(ex.fromRoomId), b = posById.get(ex.toRoomId);
    if (a && b && (visitedRoomIds.has(ex.fromRoomId) || visitedRoomIds.has(ex.toRoomId))) {
      edges.push({ id: ex.id, x1: a.cx, y1: a.cy, x2: b.cx, y2: b.cy, locked: isExitLocked(ex, activeFlags) });
    }
  }
  const pad = 76, vx = (Number.isFinite(minX) ? minX : 0) - pad, vy = (Number.isFinite(minY) ? minY : 0) - pad;
  const w = Math.max(220, (Number.isFinite(minX) ? maxX - minX : 0) + pad * 2);
  const h = Math.max(150, (Number.isFinite(minY) ? maxY - minY : 0) + pad * 2);
  return { viewBox: `${vx} ${vy} ${w} ${h}`, nodes, edges };
}

export interface SvgNodeLike<T = unknown> { setAttribute(k: string, v: string): void; appendChild(c: T): unknown; textContent: string | null; }
export type SvgElementFactory<T extends SvgNodeLike<T>> = (ns: string, tag: string) => T;
export interface TownMapRenderOptions { onSelectRoom?: FastTravelSelectHandler; }
export function renderTownMapSvg(host: HTMLElement, model: TownMapModel, options?: TownMapRenderOptions): void;
export function renderTownMapSvg<T extends SvgNodeLike<T>>(host: Pick<SvgNodeLike<T>, 'textContent' | 'appendChild'>, model: TownMapModel, createEl: SvgElementFactory<T>, onSelectRoom?: FastTravelSelectHandler): void;
export function renderTownMapSvg<T extends SvgNodeLike<T> = SVGElement>(host: HTMLElement | Pick<SvgNodeLike<T>, 'textContent' | 'appendChild'>, model: TownMapModel, createElOrOpts?: SvgElementFactory<T> | TownMapRenderOptions, onSelectArg?: FastTravelSelectHandler): void {
  const createEl: SvgElementFactory<T> = typeof createElOrOpts === 'function' ? createElOrOpts : (ns, tag) => document.createElementNS(ns, tag) as unknown as T;
  const onSelectRoom = typeof createElOrOpts === 'function' ? onSelectArg : createElOrOpts?.onSelectRoom;
  const el = (tag: string, attrs: Record<string, string>): T => { const n = createEl(SVG_NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  host.textContent = '';
  const svg = el('svg', { viewBox: model.viewBox, class: 'player-map-svg', role: onSelectRoom ? 'group' : 'img', 'aria-label': `Town map showing ${model.nodes.length} discovered or adjacent rooms` });
  for (const e of model.edges) svg.appendChild(el('line', { x1: String(e.x1), y1: String(e.y1), x2: String(e.x2), y2: String(e.y2), class: e.locked ? 'map-edge locked' : 'map-edge' }));
  for (const n of model.nodes) {
    const g = el('g', { class: `map-node ${n.state}` });
    bindFastTravelNode(g as unknown as InteractiveSvgNodeLike, n, onSelectRoom);
    g.appendChild(el('rect', { x: String(n.cx - 46), y: String(n.cy - 18), width: '92', height: '36', rx: '8' }));
    const text = el('text', { x: String(n.cx), y: String(n.cy + 4), 'text-anchor': 'middle' });
    text.textContent = n.label.length > 14 ? `${n.label.slice(0, 13)}…` : n.label;
    g.appendChild(text);
    svg.appendChild(g);
  }
  (host as Pick<SvgNodeLike<T>, 'appendChild'>).appendChild(svg);
}
export function trapMapTab(el: HTMLElement, ev: KeyboardEvent): void {
  if (ev.key !== 'Tab') return;
  const f = Array.from(el.querySelectorAll<HTMLElement>('button:not(:disabled),[tabindex]:not([tabindex="-1"])')).filter((n) => !n.hidden && !n.closest('[hidden]'));
  ev.preventDefault();
  if (!f.length) return;
  const i = f.indexOf(document.activeElement as HTMLElement);
  f[ev.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : i < 0 || i >= f.length - 1 ? 0 : i + 1]!.focus();
}
