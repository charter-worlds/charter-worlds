// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/coverage-uplift.test.ts
// Real-boundary branch & error-path verification across server, adapter, and shared modules.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';
import { StubWorldModelAdapter } from '../src/adapters/stub-adapter.js';
import { runCli } from '../src/server/cli.js';
import { ProjectStore } from '../src/server/project-store.js';
import { SidecarManager, SidecarNotFoundError } from '../src/server/sidecar-bridge.js';
import { SpendGuard } from '../src/server/spend-guard.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import {
  computePcm16RmsDb,
  extractUsageFromTerminalEvent,
  sanitizeWsEvent,
} from '../src/server/ws-audit.js';
import { encodeAnchorJpeg, generateSyntheticRoomImage } from '../src/shared/anchor-codec.js';
import {
  DEFAULT_DARK_ART_PRESET_ID,
  DEFAULT_TOWN_ART_PRESET_ID,
  getArtStylePreset,
  selectDefaultArtPreset,
} from '../src/shared/art-presets.js';
import {
  ImpulseCooldownGate,
  reconcileImpulseAckSubtitle,
  translateRpgEventsToVisualBeat,
} from '../src/shared/rpg-visual-translator.js';
import {
  compileRoomSeed,
  formatGenie4InputEvent,
  lintWorldSeed,
} from '../src/shared/prompt-compiler.js';
import { ANCHOR_MAX_BYTES, createStarterTownProject } from '../src/shared/schema.js';
import {
  decodePlySplat,
  decodeSplatBytes,
  generateSyntheticChapelSplatPly,
  inspectSplatBytes,
  parsePlyHeader,
  parseSpzHeaderFromUncompressed,
} from '../src/shared/splat-codec.js';
import { importFromWorldForge, mergeWorldForgeReimport } from '../src/shared/wf-importer.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'spike/fixtures/chapel-threshold.json');

const tempDirs: string[] = [];
const runningServers: StudioServerInstance[] = [];
const mockServers: WebSocketServer[] = [];

function createTempDir(prefix = 'charter-cov-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (mockServers.length > 0) {
    const wss = mockServers.pop()!;
    for (const c of wss.clients) c.terminate();
    await new Promise<void>((res) => wss.close(() => res()));
  }
  while (runningServers.length > 0) {
    await runningServers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Coverage Uplift: ProjectStore & StudioServer Full Route Matrix', () => {
  it('exercises ProjectStore multi-slot anchors, deletes, uniqueId collisions, corrupt-folder resilience, and splat errors', async () => {
    const base = createTempDir('charter-store-');
    const worldsDir = join(base, 'worlds');
    const store = new ProjectStore({ worldsDir, chapelFixturePath: CHAPEL_FIXTURE_PATH });
    await store.ensureSeededWorlds();

    // Corrupt folder inside worldsDir is skipped cleanly by listProjects()
    const corruptDir = join(worldsDir, 'corrupt-world');
    mkdirSync(corruptDir, { recursive: true });
    writeFileSync(join(corruptDir, 'project.charter.json'), '{not-valid-json', 'utf8');
    expect(store.listProjects().some((p) => p.id === 'corrupt-world')).toBe(false);

    // Duplicate names produce unique suffixed IDs
    const p1 = store.createProject({ kind: 'room', name: 'Quiet Study' });
    const p2 = store.createProject({ kind: 'room', name: 'Quiet Study' });
    const p3 = store.createProject({ kind: 'town', name: 'Quiet Study' });
    expect(p1.id).toBe('quiet-study');
    expect(p2.id).toBe('quiet-study-2');
    expect(p3.id).toBe('quiet-study-3');

    // Strip artPresetId on disk to verify getProject backfill
    const rawDisk = JSON.parse(readFileSync(join(worldsDir, p1.id, 'project.charter.json'), 'utf8')) as Record<string, unknown>;
    delete rawDisk.artPresetId;
    writeFileSync(join(worldsDir, p1.id, 'project.charter.json'), JSON.stringify(rawDisk), 'utf8');
    const backfilled = store.getProject(p1.id);
    expect(backfilled?.artPresetId).toBeTruthy();

    // Multi-slot anchors: canonical, architectural, entry:<from>, variant:<hash>
    const img = await generateSyntheticRoomImage(21, 640, 360);
    const roomId = p1.rooms[0]!.id;
    for (const slot of ['canonical', 'architectural', 'entry:street', 'variant:night-rain'] as const) {
      const saved = await store.saveRoomAnchor({
        projectId: p1.id,
        roomId,
        slot,
        imageBuffer: img,
      });
      expect(saved.anchorRef.byteLength).toBeLessThanOrEqual(ANCHOR_MAX_BYTES);
    }

    for (const slot of ['architectural', 'entry:street', 'variant:night-rain', 'canonical'] as const) {
      const updated = store.deleteRoomAnchor({ projectId: p1.id, roomId, slot });
      expect(updated.id).toBe(p1.id);
    }

    // Error paths on missing project/room
    await expect(
      store.saveRoomAnchor({ projectId: 'no-such-proj', roomId, slot: 'canonical', imageBuffer: img }),
    ).rejects.toThrow(/not found/);
    await expect(
      store.saveRoomAnchor({ projectId: p1.id, roomId: 'no-such-room', slot: 'canonical', imageBuffer: img }),
    ).rejects.toThrow(/not found/);
    expect(() =>
      store.deleteRoomAnchor({ projectId: 'no-such-proj', roomId, slot: 'canonical' }),
    ).toThrow(/not found/);
    expect(() =>
      store.deleteRoomAnchor({ projectId: p1.id, roomId: 'no-such-room', slot: 'canonical' }),
    ).toThrow(/not found/);

    // Splat error paths + explicit empty sourceAnchorSha256 + delete errors
    const ply = Buffer.from(generateSyntheticChapelSplatPly(9));
    await expect(
      store.saveRoomSplat({ projectId: 'no-such-proj', roomId, buffer: ply }),
    ).rejects.toThrow(/not found/);
    await expect(
      store.saveRoomSplat({ projectId: p1.id, roomId: 'no-such-room', buffer: ply }),
    ).rejects.toThrow(/not found/);
    const splatSaved = await store.saveRoomSplat({
      projectId: p1.id,
      roomId,
      buffer: ply,
      sourceAnchorSha256: '',
      generatorId: '  ',
    });
    expect(splatSaved.splatRef.provenance.generatorId).toBe('manual-upload');
    expect(splatSaved.splatRef.provenance.sourceAnchorSha256).toBeUndefined();
    expect(() => store.deleteRoomSplat({ projectId: 'no-such-proj', roomId })).toThrow(/not found/);
    expect(() => store.deleteRoomSplat({ projectId: p1.id, roomId: 'no-such-room' })).toThrow(/not found/);

    // Re-import via store.importWorldForge (fresh + merge into targetProjectId)
    const wfJson = JSON.parse(readFileSync(CHAPEL_FIXTURE_PATH, 'utf8'));
    const freshImp = store.importWorldForge({ wfJson });
    expect(freshImp.preservedAnchors).toBe(0);
    const mergedImp = store.importWorldForge({ wfJson, targetProjectId: freshImp.project.id });
    expect(mergedImp.project.id).toBe(freshImp.project.id);

    // Delete existing, non-existent, and invalid project IDs
    expect(store.deleteProject(p2.id)).toBe(true);
    expect(store.deleteProject('nonexistent-world')).toBe(false);
    expect(store.deleteProject('Bad Upper')).toBe(false);
    expect(store.getProject('Bad Upper')).toBeNull();
  });

  it('exercises remaining StudioServer HTTP routes (PUT, DELETE, import-wf, anchor DELETE, RPG 409/503, SPA/fallback, malformed URI)', async () => {
    const base = createTempDir('charter-http-');
    const clientDir = join(base, 'client');
    mkdirSync(clientDir, { recursive: true });
    writeFileSync(join(clientDir, 'index.html'), '<!doctype html><html><body>SPA</body></html>', 'utf8');

    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(base, 'worlds'),
      ledgerPath: join(base, 'ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
      staticClientDir: clientDir,
    });
    runningServers.push(srv);
    const headers = { 'Content-Type': 'application/json', 'X-Charter-Token': srv.csrfToken };

    // 404 on unknown project / export / route
    expect((await fetch(`${srv.url}/api/projects/does-not-exist`)).status).toBe(404);
    expect((await fetch(`${srv.url}/api/projects/does-not-exist/export/split`)).status).toBe(404);
    expect((await fetch(`${srv.url}/api/unknown-endpoint`)).status).toBe(404);
    expect((await fetch(`${srv.url}/%E0%A4%A`)).status).toBe(400);

    // SPA fallback for unknown non-api route serves index.html
    const spa = await fetch(`${srv.url}/rooms/chapel-nave`);
    expect(spa.status).toBe(200);
    expect(await spa.text()).toContain('SPA');

    // import-wf 400 + 200 fresh + 200 re-import
    expect(
      (await fetch(`${srv.url}/api/projects/import-wf`, { method: 'POST', headers, body: '{}' })).status,
    ).toBe(400);
    const wfJson = JSON.parse(readFileSync(CHAPEL_FIXTURE_PATH, 'utf8'));
    const imp1 = await fetch(`${srv.url}/api/projects/import-wf`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ wfJson }),
    });
    expect(imp1.status).toBe(200);
    const imp1Data = (await imp1.json()) as { project: { id: string; name: string } };

    // PUT update + DELETE project (200 then 404)
    const putRes = await fetch(`${srv.url}/api/projects/${imp1Data.project.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...imp1Data.project, name: 'Updated Chapel' }),
    });
    expect(putRes.status).toBe(200);

    // Anchor validation errors (missing base64Data, too small) + valid upload + DELETE slot
    expect(
      (
        await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rooms/chapel-nave/anchor`, {
          method: 'POST',
          headers,
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rooms/chapel-nave/anchor`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ base64Data: 'AAAA' }),
        })
      ).status,
    ).toBe(400);

    const img = await generateSyntheticRoomImage(3, 640, 360);
    const upArch = await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rooms/chapel-nave/anchor`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ slot: 'architectural', base64Data: img.toString('base64') }),
    });
    expect(upArch.status).toBe(200);

    const delArch = await fetch(
      `${srv.url}/api/projects/${imp1Data.project.id}/rooms/chapel-nave/anchor/architectural`,
      { method: 'DELETE', headers },
    );
    expect(delArch.status).toBe(200);

    // Splat validation errors (JSON missing base64Data, binary too small) + query pose params
    expect(
      (
        await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rooms/chapel-nave/splat`, {
          method: 'POST',
          headers,
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rooms/chapel-nave/splat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'X-Charter-Token': srv.csrfToken },
          body: Buffer.from('tiny'),
        })
      ).status,
    ).toBe(400);
    const posePost = await fetch(
      `${srv.url}/api/projects/${imp1Data.project.id}/rooms/chapel-nave/splat?format=ply&spawnX=0.5&spawnY=1.6&spawnZ=2.0&yawDeg=15&moveRadiusMeters=3.0&sourceAnchorSha256=`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Charter-Token': srv.csrfToken },
        body: Buffer.from(generateSyntheticChapelSplatPly(12)),
      },
    );
    expect(posePost.status).toBe(200);

    // RPG endpoints when inactive (state, 409 action/advance/save, 200 stop, 404/503 start)
    expect((await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rpg/state`)).status).toBe(200);
    expect(
      (
        await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rpg/action`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ verb: 'inspect' }),
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rpg/advance`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ rounds: 1 }),
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rpg/save`, {
          method: 'POST',
          headers,
          body: '{}',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rpg/stop`, {
          method: 'POST',
          headers,
          body: '{}',
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${srv.url}/api/projects/no-such-project/rpg/start`, {
          method: 'POST',
          headers,
          body: '{}',
        })
      ).status,
    ).toBe(404);

    // 503 SidecarNotFoundError when AI_RPG_ENGINE_CLI_PATH points to missing binary
    const prevCli = process.env.AI_RPG_ENGINE_CLI_PATH;
    process.env.AI_RPG_ENGINE_CLI_PATH = join(base, 'definitely-missing-cli.js');
    try {
      const missingSidecar = await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rpg/start`, {
        method: 'POST',
        headers,
        body: '{}',
      });
      expect(missingSidecar.status).toBe(503);
    } finally {
      if (prevCli === undefined) delete process.env.AI_RPG_ENGINE_CLI_PATH;
      else process.env.AI_RPG_ENGINE_CLI_PATH = prevCli;
    }

    // DELETE project -> 200 then 404
    expect((await fetch(`${srv.url}/api/projects/${imp1Data.project.id}`, { method: 'DELETE', headers })).status).toBe(200);
    expect((await fetch(`${srv.url}/api/projects/${imp1Data.project.id}`, { method: 'DELETE', headers })).status).toBe(404);

    // Plain-text fallback when staticClientDir is omitted
    const apiOnly = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(base, 'worlds-api-only'),
      ledgerPath: join(base, 'ledger-api-only.json'),
    });
    runningServers.push(apiOnly);
    const plainRes = await fetch(`${apiOnly.url}/`);
    expect(plainRes.status).toBe(200);
    expect(await plainRes.text()).toContain('Charter Worlds API server running');
  });
});

describe('Coverage Uplift: Real Subprocess Sidecar RPC Edges, Splat Formats, Importer, Compiler & Helpers', () => {
  it('exercises real spawned sidecar notifications (sim/tick, sim/closing), expansions, combat chips, advance, save, RPC errors, and killSync', async () => {
    const base = createTempDir('charter-mock-sidecar-');
    const cliScript = join(base, 'fake-sidecar.mjs');
    writeFileSync(
      cliScript,
      `
import { Buffer } from 'node:buffer';
function send(msg) {
  const b = Buffer.from(JSON.stringify(msg), 'utf8');
  process.stdout.write(Buffer.concat([Buffer.from('Content-Length: ' + b.byteLength + '\\r\\n\\r\\n', 'ascii'), b]));
}
let buf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  for (;;) {
    const idx = buf.indexOf('\\r\\n\\r\\n');
    if (idx < 0) return;
    const hdr = buf.subarray(0, idx).toString('ascii');
    const m = /Content-Length:\\s*(\\d+)/i.exec(hdr);
    const len = Number(m[1]);
    if (buf.byteLength < idx + 4 + len) return;
    const msg = JSON.parse(buf.subarray(idx + 4, idx + 4 + len).toString('utf8'));
    buf = buf.subarray(idx + 4 + len);
    if (msg.method === 'initialize') {
      process.stderr.write('sidecar-boot-stderr\\n');
      send({ jsonrpc: '2.0', id: msg.id, result: { engineVersion: '3.12.0', tick: 0, playerId: 'hero', locationId: 'market-square', packIntake: { dropped: [], advisories: [] } } });
    } else if (msg.method === 'snapshot') {
      send({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          tick: 0,
          hash: 'h0',
          snapshotSeq: 2,
          delta: [
            { op: 'set', path: ['playerId'], value: 'hero' },
            { op: 'set', path: ['locationId'], value: 'market-square' },
            { op: 'set', path: ['zones', 'market-square'], value: { name: 'Market Square', neighbors: ['harbor-tavern'], scene: { timeOfDay: 'dusk' } } },
            { op: 'set', path: ['zones', 'harbor-tavern'], value: { name: 'Harbor Tavern', neighbors: ['market-square'] } },
            { op: 'set', path: ['entities', 'hero'], value: { name: 'Hero', type: 'player', zoneId: 'market-square', resources: { hp: 20, maxHp: 20, stamina: 10, maxStamina: 10 }, tags: [] } },
            { op: 'set', path: ['entities', 'merchant'], value: { name: 'Merchant', type: 'npc', zoneId: 'market-square', resources: { hp: 10, maxHp: 10 }, tags: [] } },
            { op: 'set', path: ['entities', 'raider'], value: { name: 'Raider', type: 'enemy', zoneId: 'market-square', resources: { hp: 12, maxHp: 12 }, tags: ['hostile'] } },
            { op: 'set', path: ['entities', 'fallen'], value: { name: 'Fallen', type: 'enemy', zoneId: 'market-square', resources: { hp: 0, maxHp: 10 }, tags: ['hostile'] } },
          ],
        },
      });
    } else if (msg.method === 'listActions') {
      send({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          actions: [
            { verb: 'cognition-tick', available: true },
            { verb: 'move', available: true },
            { verb: 'speak', available: true },
            { verb: 'attack', available: true },
            { verb: 'defend', available: true },
            { verb: 'inspect', available: true, expansions: [{ targetIds: ['merchant'], label: 'Inspect Merchant' }] },
            { verb: 'locked-verb', available: false, reason: 'locked' },
            { verb: 'wait', available: true },
          ],
        },
      });
    } else if (msg.method === 'submitAction') {
      if (msg.params.verb === 'boom') {
        send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'Bad action verb' } });
      } else {
        // Also emit a stale snapshotSeq notification, a duplicate tick notification, and a fresh live sim/tick
        send({ jsonrpc: '2.0', method: 'sim/tick', params: { tick: 99, snapshotSeq: 1, hash: 'stale' } });
        send({ jsonrpc: '2.0', method: 'sim/tick', params: { tick: 0, snapshotSeq: 2, hash: 'dup' } });
        send({ jsonrpc: '2.0', id: msg.id, result: { tick: 1, hash: 'h1', events: [], delta: [{ op: 'set', path: ['entities', 'raider', 'resources', 'hp'], value: 8 }] } });
        setTimeout(() => {
          send({ jsonrpc: '2.0', method: 'sim/tick', params: { tick: 2, snapshotSeq: 2, hash: 'h2', delta: [{ op: 'set', path: ['entities', 'raider', 'resources', 'hp'], value: 6 }] } });
        }, 15);
      }
    } else if (msg.method === 'advance') {
      send({ jsonrpc: '2.0', id: msg.id, result: { tick: 3, hash: 'h3', events: [], delta: [] } });
    } else if (msg.method === 'save') {
      send({ jsonrpc: '2.0', id: msg.id, result: { serialized: '{"tick":3}', tick: 3 } });
    } else if (msg.method === 'shutdown') {
      send({ jsonrpc: '2.0', method: 'sim/closing', params: {} });
      send({ jsonrpc: '2.0', id: msg.id, result: { ok: true } });
      setTimeout(() => process.exit(0), 10);
    }
  }
});
`,
      'utf8',
    );

    const prevCli = process.env.AI_RPG_ENGINE_CLI_PATH;
    process.env.AI_RPG_ENGINE_CLI_PATH = cliScript;
    const manager = new SidecarManager(join(base, 'sessions'));
    const town = createStarterTownProject('Sidecar Test Town');

    try {
      // 1. Drive real StudioServer HTTP /rpg/* endpoints against the spawned LSP sidecar (runs identically on Ubuntu CI!)
      const srv = await createStudioServer({
        host: '127.0.0.1',
        port: 0,
        worldsDir: join(base, 'worlds-rpg-http'),
        ledgerPath: join(base, 'ledger-rpg-http.json'),
      });
      runningServers.push(srv);
      const httpHeaders = { 'Content-Type': 'application/json', 'X-Charter-Token': srv.csrfToken };

      const httpStart = await fetch(`${srv.url}/api/projects/harbor-crossing/rpg/start`, {
        method: 'POST',
        headers: httpHeaders,
        body: JSON.stringify({ seed: 7 }),
      });
      expect(httpStart.status).toBe(200);
      const httpState = await fetch(`${srv.url}/api/projects/harbor-crossing/rpg/state`);
      expect(httpState.status).toBe(200);
      const httpAct = await fetch(`${srv.url}/api/projects/harbor-crossing/rpg/action`, {
        method: 'POST',
        headers: httpHeaders,
        body: JSON.stringify({ verb: 'attack', targetIds: ['raider'] }),
      });
      expect(httpAct.status).toBe(200);
      const httpAdv = await fetch(`${srv.url}/api/projects/harbor-crossing/rpg/advance`, {
        method: 'POST',
        headers: httpHeaders,
        body: JSON.stringify({ rounds: 1 }),
      });
      expect(httpAdv.status).toBe(200);
      const httpSave = await fetch(`${srv.url}/api/projects/harbor-crossing/rpg/save`, {
        method: 'POST',
        headers: httpHeaders,
        body: '{}',
      });
      expect(httpSave.status).toBe(200);
      const httpStop = await fetch(`${srv.url}/api/projects/harbor-crossing/rpg/stop`, {
        method: 'POST',
        headers: httpHeaders,
        body: '{}',
      });
      expect(httpStop.status).toBe(200);

      // 2. Direct SidecarManager edge checks (stderr, expansions, RPC error, live sim/tick, restart reap, killSync)
      const state = await manager.start({ project: town });
      expect(state.active).toBe(true);
      expect(state.availableActions.some((a) => a.verb === 'attack')).toBe(true);
      expect(state.availableActions.some((a) => a.verb === 'speak')).toBe(true);
      expect(state.availableActions.some((a) => a.verb === 'inspect' && a.label === 'Inspect Merchant')).toBe(true);
      expect(state.stderrTail?.some((l) => l.includes('sidecar-boot-stderr'))).toBe(true);

      const active = manager.getActive()!;
      active.updateProjectSnapshot(town);
      await expect(active.submitAction({ verb: 'boom' })).rejects.toThrow(/Bad action verb/);
      const actRes = await active.submitAction({ verb: 'attack', targetIds: ['raider'] });
      expect(actRes.state.tick).toBeGreaterThanOrEqual(1);
      await new Promise((r) => setTimeout(r, 40)); // let tick=2 notification arrive
      expect(manager.getStateForProject(town.id).tick).toBeGreaterThanOrEqual(2);

      const advRes = await active.advance(2, true);
      expect(advRes.state.tick).toBe(3);

      const saved = await active.save();
      expect(saved.tick).toBe(3);

      // Re-starting while active reaps the old session cleanly
      const restarted = await manager.start({ project: town });
      expect(restarted.active).toBe(true);
      manager.getActive()!.killSync();
      await manager.close();
      expect(manager.getStateForProject('other').active).toBe(false);
    } finally {
      await manager.close();
      if (prevCli === undefined) delete process.env.AI_RPG_ENGINE_CLI_PATH;
      else process.env.AI_RPG_ENGINE_CLI_PATH = prevCli;
    }

    const err = new SidecarNotFoundError('/tmp/missing');
    expect(err.code).toBe('SIDECAR_NOT_FOUND');
  });

  it('exercises all PLY scalar types, RGB/alpha/SH branches, header errors, rich wf-importer, prompt-compiler, art-presets, stub-adapter, ws-audit, and cli helpers', async () => {
    // 1. Binary PLY exercising double, uchar, char, ushort, short, uint, int + RGB/alpha (no f_dc_0 / opacity)
    const headerStr = [
      'ply',
      'format binary_little_endian 1.0',
      'comment multi-type vertex test',
      'element vertex 1',
      'property double x',
      'property double y',
      'property double z',
      'property uchar red',
      'property uchar green',
      'property uchar blue',
      'property uchar alpha',
      'property char c_pad',
      'property ushort us_pad',
      'property short s_pad',
      'property uint ui_pad',
      'property int i_pad',
      'element face 0',
      'end_header',
      '',
    ].join('\n');
    const hdrBytes = new TextEncoder().encode(headerStr);
    const bodyBytes = new Uint8Array(8 * 3 + 4 + 1 + 2 + 2 + 4 + 4);
    const dv = new DataView(bodyBytes.buffer);
    dv.setFloat64(0, 1.25, true);
    dv.setFloat64(8, 2.5, true);
    dv.setFloat64(16, -3.75, true);
    dv.setUint8(24, 200);
    dv.setUint8(25, 100);
    dv.setUint8(26, 50);
    dv.setUint8(27, 230);
    dv.setInt8(28, -5);
    dv.setUint16(29, 10, true);
    dv.setInt16(31, -10, true);
    dv.setUint32(33, 100, true);
    dv.setInt32(37, -100, true);
    const binPly = new Uint8Array(hdrBytes.byteLength + bodyBytes.byteLength);
    binPly.set(hdrBytes, 0);
    binPly.set(bodyBytes, hdrBytes.byteLength);

    const decBin = decodePlySplat(binPly);
    expect(decBin.count).toBe(1);
    expect(decBin.positions[0]).toBeCloseTo(1.25, 4);
    expect(decBin.colors[0]).toBe(200);
    expect(decBin.colors[3]).toBe(230);

    // ASCII PLY with f_dc_0/1/2 + alpha float (no opacity/scale/rot)
    const asciiSh = new TextEncoder().encode(
      [
        'ply',
        'format ascii 1.0',
        'element vertex 1',
        'property float x',
        'property float y',
        'property float z',
        'property float f_dc_0',
        'property float f_dc_1',
        'property float f_dc_2',
        'property float alpha',
        'end_header',
        '0 1 -2 0.5 -0.2 0.1 0.8',
        '',
      ].join('\n'),
    );
    const decAsciiSh = await decodeSplatBytes(asciiSh);
    expect(decAsciiSh.count).toBe(1);
    expect(decAsciiSh.colors[3]).toBe(204);

    // PLY & SPZ header error branches
    expect(() => parsePlyHeader(new TextEncoder().encode('not-ply'))).toThrow(/missing "ply"/);
    expect(() => parsePlyHeader(new TextEncoder().encode('ply\nformat ascii 1.0\n'))).toThrow(/end_header/);
    expect(() => parsePlyHeader(new TextEncoder().encode('ply\nformat binary_big_endian 1.0\nend_header\n'))).toThrow(/Unsupported PLY format/);
    expect(() => parsePlyHeader(new TextEncoder().encode('ply\nformat ascii 1.0\nelement vertex 1\nproperty list uchar int idx\nend_header\n'))).toThrow(/list property/);
    expect(() => parsePlyHeader(new TextEncoder().encode('ply\nformat ascii 1.0\nelement vertex 1\nproperty bogus x\nend_header\n'))).toThrow(/Unsupported PLY vertex property/);
    expect(() => parsePlyHeader(new TextEncoder().encode('ply\nelement vertex 1\nproperty float x\nend_header\n'))).toThrow(/missing format/);
    expect(() => parsePlyHeader(new TextEncoder().encode('ply\nformat ascii 1.0\nelement vertex 0\nproperty float x\nend_header\n'))).toThrow(/positive integer/);
    expect(() => parsePlyHeader(new TextEncoder().encode('ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nend_header\n'))).toThrow(/x, y, z/);
    expect(() => parseSpzHeaderFromUncompressed(new Uint8Array(4))).toThrow(/shorter than 16/);
    expect(() => parseSpzHeaderFromUncompressed(new Uint8Array(16))).toThrow(/Invalid SPZ magic/);
    await expect(inspectSplatBytes(new Uint8Array(4))).rejects.toThrow(/too small/);
    await expect(decodeSplatBytes(new Uint8Array(20), 'ply')).rejects.toThrow(/Cannot decode splat/);

    // 2. Rich World-Forge importer covering districts, buildings, hubs, rain/fog/hazards, entities, items, macro exits, droppable fields, & re-import preservation
    const richWf = {
      id: 'port-lantern',
      name: 'Port Lantern',
      genre: 'coastal fantasy',
      tones: ['warm', 'weathered'],
      districts: [
        { id: 'docks', name: 'Old Docks', tags: ['salt', 'timber'], controllingFaction: 'Guild', baseMetrics: { safety: 70, commerce: 80 } },
        { id: 'slums', name: 'Low Quarter', tags: ['alley'], baseMetrics: { safety: 20 } },
      ],
      zones: [
        {
          id: 'dock-square',
          name: 'Dock Square',
          description: 'Salt-crusted planks overlook moored skiffs.',
          parentDistrictId: 'docks',
          gridX: 0,
          gridY: 0,
          gridWidth: 6,
          gridHeight: 6,
          light: 7,
          noise: 6,
          tags: ['exterior', 'street'],
          interactables: [{ name: 'harbor-bell', type: 'ring', description: 'tarnished bronze bell' }],
        },
        {
          id: 'smuggler-cellar',
          name: 'Smuggler Cellar',
          description: 'Damp brick cellar beneath the tavern.',
          parentDistrictId: 'slums',
          gridX: 6,
          gridY: 0,
          gridWidth: 4,
          gridHeight: 4,
          light: 2,
          noise: 2,
          tags: ['underground'],
          hazards: ['mold'],
        },
      ],
      connections: [
        { fromZoneId: 'dock-square', toZoneId: 'smuggler-cellar', kind: 'stairs', bidirectional: true },
        { fromZoneId: 'dock-square', toZoneId: 'smuggler-cellar', kind: 'warp', bidirectional: false },
      ],
      buildings: [{ id: 'tavern-bldg', name: 'Salty Pint', zoneId: 'dock-square', interiorZoneId: 'smuggler-cellar', buildingType: 'tavern' }],
      hubs: [{ id: 'dock-hub', name: 'Harbor Hub', zoneId: 'dock-square', serviceTypes: ['inn', 'trade'] }],
      landmarks: [{ id: 'beacon', zoneId: 'dock-square', name: 'Iron Beacon', description: 'oil-fired lighthouse brazier' }],
      entityPlacements: [
        { entityId: 'captain', name: 'Captain Vane', zoneId: 'dock-square', role: 'merchant', dialogueId: 'dlg-vane' },
        { entityId: 'cutthroat', name: 'Dock Cutthroat', zoneId: 'smuggler-cellar', role: 'enemy' },
      ],
      dialogues: [{ id: 'dlg-vane', nodes: { start: { text: 'Tide turns at dusk.' } }, entryNodeId: 'start' }],
      itemPlacements: [
        { itemId: 'brass-compass', name: 'Brass Compass', zoneId: 'dock-square', hidden: false, description: 'etched brass compass' },
        { itemId: 'hidden-key', name: 'Hidden Key', zoneId: 'smuggler-cellar', hidden: true },
      ],
      ambientLayers: [
        { name: 'harbor-rain', type: 'rain', zoneIds: ['dock-square'], intensity: 0.7 },
        { name: 'cellar-fog', type: 'fog', zoneIds: ['smuggler-cellar'], intensity: 0.6 },
      ],
      tilesets: [{ id: 't1' }],
      presentation: { mode: 'dimetric' },
    };

    const imported = importFromWorldForge(richWf);
    expect(imported.project.buildings).toHaveLength(1);
    expect(imported.project.hubs).toHaveLength(1);
    expect(imported.report.dropped).toContain('tilesets');
    expect(imported.report.simplified.some((s) => s.includes('warp'))).toBe(true);

    // Re-import preserves all anchor slots + lockOverride + bakedSplat
    const fakeAnchor = {
      relativePath: 'anchors/a.jpg',
      mimeType: 'image/jpeg' as const,
      width: 1280 as const,
      height: 720 as const,
      byteLength: 1000,
      sha256: 'a'.repeat(64),
      architecturalOnly: false,
      provenance: {
        kind: 'manual-upload' as const,
        capturedAt: new Date().toISOString(),
        synthIdWatermarked: false,
        license: 'UNSPECIFIED' as const,
        commercialUseAllowed: true,
      },
    };
    imported.project.rooms[0]!.neural.canonicalAnchor = fakeAnchor;
    imported.project.rooms[0]!.neural.architecturalAnchor = fakeAnchor;
    imported.project.rooms[0]!.neural.entryAnchors = { 'smuggler-cellar': fakeAnchor };
    imported.project.rooms[0]!.neural.variantAnchors = { v1: fakeAnchor };
    imported.project.rooms[0]!.neural.lockOverride = true;
    imported.project.rooms[0]!.neural.manualPromptOverride = 'First-person POV locked custom dock view. Audio: Waves.';
    const merged = mergeWorldForgeReimport(imported.project, richWf);
    expect(merged.preservedAnchors).toBe(1);
    expect(merged.project.rooms[0]!.neural.canonicalAnchor?.sha256).toBe(fakeAnchor.sha256);
    expect(merged.project.rooms[0]!.neural.architecturalAnchor?.sha256).toBe(fakeAnchor.sha256);
    expect(merged.project.rooms[0]!.neural.entryAnchors?.['smuggler-cellar']?.sha256).toBe(fakeAnchor.sha256);
    expect(merged.project.rooms[0]!.neural.variantAnchors?.v1?.sha256).toBe(fakeAnchor.sha256);
    expect(merged.preservedOverrides).toBe(1);

    // 3. Prompt compiler + linter + art-presets + formatGenie4InputEvent
    expect(selectDefaultArtPreset('gothic dungeon', ['solemn']).id).toBe(DEFAULT_DARK_ART_PRESET_ID);
    expect(selectDefaultArtPreset('sunny harbor', ['warm']).id).toBe(DEFAULT_TOWN_ART_PRESET_ID);
    expect(getArtStylePreset(undefined)).toBeUndefined();
    expect(getArtStylePreset('noir-charcoal')?.id).toBe('noir-charcoal');

    const lockedSeed = compileRoomSeed(merged.project, 'dock-square');
    expect(lockedSeed.compiledPrompt).toContain('locked custom dock view');

    const dynamicSeed = compileRoomSeed(imported.project, 'smuggler-cellar', {
      architecturalOnly: false,
      lightingOverride: 'flickering tallow candle glow',
      weatherOverride: 'damp sea mist',
      dynamicOccupants: [
        {
          id: 'scout',
          name: 'Lantern Scout',
          role: 'companion',
          appearancePrompt: 'hooded scout holding a brass lantern',
          waitForTrigger: true,
        },
      ],
    });
    expect(dynamicSeed.compiledPrompt).toContain('hooded scout holding a brass lantern');
    expect(formatGenie4InputEvent({ kind: 'npc_speech', text: 'Hold there' }).content[0]!.text).toContain('"Hold there"');
    expect(formatGenie4InputEvent({ kind: 'interaction', text: 'Pull the lever' }).content[0]!.text).toContain('Pull the lever');

    const badLint = lintWorldSeed({
      roomId: 'x',
      compiledPrompt: 'Cut to wide shot with epic orchestral soundtrack music.',
      seedImage: {
        mimeType: 'image/jpeg',
        base64Data: 'A'.repeat(70_000),
        byteLength: 52_000,
        width: 1280,
        height: 720,
      },
    });
    expect(badLint.ok).toBe(false);
    expect(badLint.issues.length).toBeGreaterThanOrEqual(3);

    // 4. StubWorldModelAdapter edge branches
    const stub = new StubWorldModelAdapter({ ttffMs: 0, impulseCooldownMs: 50 });
    const seedImg = (await encodeAnchorJpeg(await generateSyntheticRoomImage(2), ANCHOR_MAX_BYTES)).payload;
    const h = await stub.startSession({ roomId: 'dock-square', compiledPrompt: 'First-person POV dock.', seedImage: seedImg });
    expect((await h.captureFrameJpeg(ANCHOR_MAX_BYTES)).byteLength).toBe(seedImg.byteLength);
    await h.terminate('user_freeze');
    await expect(h.terminate('user_freeze')).rejects.toThrow(/more than once/);
    await expect(h.sendControl('move_forward', 'down')).rejects.toThrow(/already terminated/);
    expect((await h.steerWorld({ kind: 'environment', text: 'late' })).accepted).toBe(false);
    expect(stub.traces).toHaveLength(1);

    // 5. src/server/ws-audit.ts direct coverage
    expect(computePcm16RmsDb(Buffer.alloc(0))).toBe(-100);
    expect(computePcm16RmsDb(Buffer.alloc(160))).toBe(-100);
    const tone = Buffer.alloc(160);
    for (let i = 0; i < 80; i++) tone.writeInt16LE(16384, i * 2);
    expect(computePcm16RmsDb(tone)).toBeCloseTo(-6.02, 1);
    const san = sanitizeWsEvent({ event_type: 'step.delta', delta: { type: 'video', data: 'AAAA' } }, 10);
    expect(san.delta).toEqual({ type: 'video', byteLength: 3, omitted: true });
    const usage = extractUsageFromTerminalEvent([
      sanitizeWsEvent(
        {
          event_type: 'interaction.completed',
          interaction: {
            usage: {
              output_tokens_by_modality: [{ modality: 'VIDEO', tokens: 2400 }],
              input_tokens_by_modality: [{ modality: 'TEXT', tokens: 100 }],
              total_input_tokens: 100,
            },
          },
        },
        100,
      ),
    ]);
    expect(usage.outputTokens).toBe(2400);
    expect(usage.inputTokens).toBe(100);

    // 6. SpendGuard session-cap error & settle unknown session edge
    const guard = new SpendGuard({
      ledgerPath: join(createTempDir('charter-sg-'), 'ledger.json'),
      maxCumulativeSpendUsd: 50,
      maxSessionCostUsd: 0.5,
      maxBurstSeconds: 30,
      dailyRpdLimit: 10,
    });
    expect(() =>
      guard.reserveSession({
        sessionId: 'too-expensive',
        providerId: 'genie-4',
        roomId: 'r1',
        plannedBurstSec: 20,
        costPerSecUsd: 0.1008,
      }),
    ).toThrow(/maxSessionCostUsd/);

    // 7. runCli(['--help']) and runCli(['--version']) direct calls
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    await runCli(['--version']);
    await runCli(['--help']);
    expect(logSpy).toHaveBeenCalledTimes(2);
    logSpy.mockRestore();

    // 8. rpg-visual-translator branch matrix (combat defeat/miss, zone.entered, use, inspect fallback, ImpulseCooldownGate.clear)
    const defeatBeat = translateRpgEventsToVisualBeat({
      verb: 'attack',
      tick: 5,
      events: [
        { id: 'e1', tick: 5, type: 'combat.defeat', targetIds: ['raider'], presentation: { narrative: 'The raider falls.' } },
      ],
      entityNamesById: { raider: 'Dock Raider' },
      roomName: 'Dock Square',
      nativeAudioOutput: false,
      locationChanged: false,
    });
    expect(defeatBeat.impulseText).toContain('Dock Raider');
    expect(defeatBeat.narrationEntries[0]?.text).toBe('The raider falls.');

    const missBeat = translateRpgEventsToVisualBeat({
      verb: 'attack',
      tick: 6,
      events: [{ id: 'e2', tick: 6, type: 'combat.miss', targetIds: ['raider'], payload: { damage: 0 } }],
      entityNamesById: { raider: 'Dock Raider' },
      roomName: 'Dock Square',
      nativeAudioOutput: false,
      locationChanged: false,
    });
    expect(missBeat.impulseText).toContain('sidesteps');

    const moveBeat = translateRpgEventsToVisualBeat({
      verb: 'move',
      tick: 7,
      events: [{ id: 'e3', tick: 7, type: 'zone.entered' }],
      entityNamesById: {},
      roomName: 'Smuggler Cellar',
      nativeAudioOutput: false,
      locationChanged: true,
    });
    expect(moveBeat.impulseText).toBeNull();
    expect(moveBeat.narrationEntries[0]?.text).toContain('Smuggler Cellar');

    const useBeat = translateRpgEventsToVisualBeat({
      verb: 'use',
      tick: 8,
      events: [{ id: 'e4', tick: 8, type: 'mechanism.activated', payload: { description: 'Iron chains groan open.' } }],
      entityNamesById: {},
      roomName: 'Dock Square',
      nativeAudioOutput: false,
      locationChanged: false,
    });
    expect(useBeat.impulseKind).toBe('interaction');
    expect(useBeat.impulseText).toContain('Iron chains groan open');

    const inspectEmpty = translateRpgEventsToVisualBeat({
      verb: 'inspect',
      tick: 9,
      events: [],
      entityNamesById: {},
      roomName: 'Dock Square',
      nativeAudioOutput: false,
      locationChanged: false,
    });
    expect(inspectEmpty.impulseText).toBeNull();
    expect(inspectEmpty.narrationEntries[0]?.text).toContain('Dock Square');

    const sub = reconcileImpulseAckSubtitle(null, { kind: 'environment', text: 'Thunder rolls', burstTotal: 1 }, 1000);
    expect(sub.speaker).toBe('World Event');

    const dispatched: string[] = [];
    let fakeNow = 1000;
    const gate = new ImpulseCooldownGate(200, (_k, t) => dispatched.push(t), () => fakeNow);
    expect(gate.enqueue('environment', '   ')).toBe(false);
    expect(gate.enqueue('environment', 'First')).toBe(true);
    fakeNow = 1010;
    expect(gate.enqueue('environment', 'Pending')).toBe(false);
    gate.clear();
    expect(dispatched).toEqual(['First']);
  });
});
