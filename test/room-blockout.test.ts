// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { parseExportArgs } from '../src/server/cli.js';
import { exportEnginePack } from '../src/server/engine-exporter.js';
import { ProjectStore } from '../src/server/project-store.js';
import { BlockoutError, compileBlockouts } from '../src/server/room-blockout.js';
import { importFromWorldForge } from '../src/shared/wf-importer.js';

const source = importFromWorldForge({
  id: 'drydock', name: 'Drydock', genre: 'sci-fi',
  zones: [{ id: 'lock', name: 'Lock' }, { id: 'bench', name: 'Bench' }],
  connections: [{ fromZoneId: 'lock', toZoneId: 'bench', label: 'Curtain', kind: 'door', bidirectional: false }],
}).project;
const exitId = source.exits[0]!.id;
const room = {
  roomId: 'lock', rows: ['.....', '.###.', '.....'], cellSizeMeters: 0.5,
  spawn: [0, 1], portals: [{ exitId, targetRoomId: 'bench', cell: [4, 1] }],
};
const other = { roomId: 'bench', rows: ['...'], cellSizeMeters: 1, spawn: [1, 0], portals: [] };
const plan = { version: 1, projectId: source.id, rooms: [room, other] };
const dirs: string[] = [];
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cw-plan-'));
  dirs.push(dir);
  const store = new ProjectStore({ worldsDir: join(dir, 'worlds') });
  store.saveProject(source);
  return { dir, store };
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

it.each(['godot', 'ue5', 'unity', 'gltf'] as const)('makes %s collision without a splat and never rewrites the graph', target => {
  const { dir, store } = setup();
  const outDir = join(dir, 'pack');
  const before = store.getProject(source.id);
  const control = exportEnginePack(store, source.id, { target });
  expect(control.manifest.rooms[0]?.collisionGlbFile).toBeUndefined();
  const options = { target, blockout: plan, returnZipBuffer: true };
  const result = exportEnginePack(store, source.id, { ...options, outDir });
  const [a, b] = result.manifest.rooms;
  expect(result.bakedRoomCount).toBe(0);
  expect(a?.splatFile).toBeUndefined();
  expect(a?.spawns.default.position).toEqual([-1, 1, 0]);
  expect(b?.portals).toEqual([]);
  expect(a?.portals).toMatchObject([{ exitId, position: [1, 1, 0], targetRoomId: 'bench' }]);
  const bytes = readFileSync(join(outDir, a!.collisionGlbFile!));
  const doc = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  expect(doc.nodes).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: 'CW_Floor_Nav' }),
    expect.objectContaining({ name: 'CW_Wall_Collider' }),
    expect.objectContaining({ name: 'CW_Spawn', translation: [-1, 1, 0] }),
    expect.objectContaining({ name: 'CW_Portal_' + exitId, translation: [1, 1, 0] }),
  ]));
  expect(doc.nodes[0].extras.reachableCellCount).toBe(12);
  expect(readFileSync(join(outDir, 'IMPORT.md'), 'utf8')).toContain('Authored blockouts');
  expect(exportEnginePack(store, source.id, options).zipBuffer).toEqual(result.zipBuffer);
  expect(store.getProject(source.id)).toEqual(before);
});

it.each([
  ['ragged', { rows: ['.....', '..', '.....'] }],
  ['blocked', { spawn: [2, 1] }],
  ['blocked', { spawn: [5, 0] }],
  ['unreachable', { rows: ['..#..', '..#..', '..#..'] }],
  ['unreachable', { rows: ['.####', '.#...', '#.###'] }],
  ['disconnected', { rows: ['.....', '.###.', '.#.#.'] }],
  ['missing outgoing', { portals: [] }],
  ['overlaps', { spawn: [4, 0] }],
  ['overlaps', { spawn: [3, 0] }],
  ['unknown hotspot', { hotspots: [{ interactableId: 'missing', cell: [2, 0] }] }],
  ['duplicate exit', { portals: [...room.portals, ...room.portals] }],
  ['invalid outgoing', { portals: [{ exitId, cell: [4, 1], targetRoomId: 'typo' }] }],
  ['invalid outgoing', { ...other, portals: [{ exitId, cell: [2, 0], targetRoomId: 'lock' }] }],
  ['Unknown room', { roomId: 'elsewhere' }],
  ['cellSizeMeters', { cellSizeMeters: 0 }],
  ['rows', { rows: ['..x.'] }],
] as const)('rejects %s plans before writing', (reason, patch) => {
  const { dir, store } = setup();
  const blockout = { ...plan, rooms: [{ ...room, ...patch }] };
  const outDir = join(dir, 'pack');
  expect(() => exportEnginePack(store, source.id, { target: 'godot', outDir, blockout })).toThrow(reason);
  expect(existsSync(outDir)).toBe(false);
});

it('places only explicit hotspots and inventories missing coordinates across partial plans', () => {
  const { dir, store } = setup();
  const project = structuredClone(source);
  const pin = (id: string) => ({ id, name: id, distanceHint: 'midground' as const, visualPrompt: 'red' });
  project.rooms[0]!.interactables.push(pin('stripe'), pin('spare'));
  project.rooms[1]!.interactables.push(pin('lamp'));
  store.saveProject(project);
  const blockout = { ...plan, rooms: [{ ...room, hotspots: [{ interactableId: 'stripe', cell: [2, 0] }] }] };
  const outDir = join(dir, 'pack');
  const { manifest } = exportEnginePack(store, project.id, { target: 'ue5', blockout, outDir });
  expect(manifest.rooms[0]?.hotspots).toMatchObject([{ interactableId: 'stripe', position: [0, 1, -0.5] }]);
  expect(manifest.rooms[1]?.hotspots).toEqual([]);
  expect(JSON.parse(readFileSync(join(outDir, 'room-sources.json'), 'utf8')).rooms)
    .toMatchObject([{ unplacedHotspots: ['spare'] }, { unplacedHotspots: ['lamp'] }]);
});

it('matches the source and permits exactly one plan for each unbaked room', () => {
  expect(() => compileBlockouts({ ...plan, projectId: 'other' }, source)).toThrow(BlockoutError);
  expect(() => compileBlockouts({ ...plan, rooms: [room, room] }, source)).toThrow('Duplicate room');
  const baked = structuredClone(source);
  Object.assign(baked.rooms[0]!.neural, { bakedSplat: {} });
  expect(() => compileBlockouts(plan, baked)).toThrow('cannot override');
  const locked = structuredClone(source);
  Object.assign(locked.exits[0]!, { requiresFlag: 'pass', lockedMessage: 'Wait here' });
  const { store } = setup();
  store.saveProject(locked);
  const result = exportEnginePack(store, source.id, { target: 'ue5', blockout: plan, allowUnsolvable: true });
  expect(result.manifest.rooms[0]?.portals[0]).toMatchObject({ requiresFlag: 'pass', lockedMessage: 'Wait here' });
});

it('validates the built CLI, lists graph-only destinations and rejects invalid input', () => {
  const { dir } = setup();
  const cli = resolve('dist/server/cli.js');
  const args = ['export', 'engine', '.', '--target', 'godot', '--out', 'pack'];
  writeFileSync(join(dir, 'plan.json'), JSON.stringify({ ...plan, rooms: [room] }));
  const run = execFileSync(process.execPath, [cli, ...args, '--blockout=plan.json'], { cwd: dir, encoding: 'utf8' });
  expect(JSON.parse(run)).toMatchObject({ blockoutRoomCount: 1, graphOnlyRoomIds: ['bench'] });
  expect(JSON.parse(readFileSync(join(dir, 'pack', 'room-sources.json'), 'utf8')).rooms)
    .toMatchObject([{ source: 'blockout' }, { source: 'graph-only' }]);
  expect(() => parseExportArgs([...args, '--blockout='])).toThrow();
  expect(() => parseExportArgs([...args, '--blockout', 'plan.json', '--blockout=x'])).toThrow();
  expect(() => parseExportArgs(['export', 'player', '.', '--out', 'pack', '--blockout', 'plan.json'])).toThrow();
  const fail = spawnSync(process.execPath, [cli, ...args, '--blockout', 'missing.json'], { cwd: dir, encoding: 'utf8' });
  expect(fail.status).not.toBe(0);
  expect(fail.stderr).toContain('INPUT_INVALID_BLOCKOUT');
});
