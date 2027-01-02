// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/wave-g9-security-audit.test.ts
// Regression suite covering Wave G9 security, accessibility, turnaround, RPG, and town-audit fixes.

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import {
  BakedSplatRenderer,
  buildRoomStandeeEntries,
  type StandeeRenderEntry,
} from '../src/client/splat-renderer.js';
import { StandeeRenderPass } from '../src/client/standee-pass.js';
import {
  ANCHOR_MAX_INPUT_PIXELS,
  computeImageCosineSimilarity,
  encodeAnchorJpeg,
  generateSyntheticRoomImage,
} from '../src/server/anchor-codec.js';
import { exportEnginePack, type EngineWorldManifest } from '../src/server/engine-exporter.js';
import { ProjectStore } from '../src/server/project-store.js';
import { sortDirectionalFramePaths } from '../src/server/sprite-codec.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import { normalizeEffectForEngine } from '../src/shared/rpg-compile.js';
import { CharterRpgSession } from '../src/shared/rpg-session.js';
import {
  createStarterTownProject,
  type RoomNode,
} from '../src/shared/schema.js';
import { decodePlySplat, generateSyntheticChapelSplatPly } from '../src/shared/splat-codec.js';
import { computeViewMatrix } from '../src/shared/splat-math.js';
import { auditTownReachability, type AuditTownProjectInput } from '../src/shared/town-audit.js';
import { encodeWalkGridRle } from '../src/shared/walk-grid.js';
import { WALK_CELL_BLOCKED } from '../src/shared/walk-grid-runtime.js';

const REPO_ROOT = resolve(process.cwd());
const tempDirs: string[] = [];
const runningServers: StudioServerInstance[] = [];
const runningWss: WebSocketServer[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (runningServers.length > 0) {
    await runningServers.pop()!.close();
  }
  while (runningWss.length > 0) {
    const wss = runningWss.pop()!;
    for (const client of wss.clients) client.terminate();
    await new Promise<void>((res) => wss.close(() => res()));
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]!;
    for (let b = 0; b < 8; b++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.byteLength, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function makeDeclaredDimensionPng(width: number, height: number): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', Buffer.from([0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01])),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function rawTcpSend(port: number, payload: string): Promise<string> {
  return new Promise((resolveRes, rejectRes) => {
    const chunks: Buffer[] = [];
    const sock = createConnection({ host: '127.0.0.1', port }, () => {
      sock.write(payload);
    });
    sock.setTimeout(3000, () => {
      sock.destroy();
      resolveRes(Buffer.concat(chunks).toString('utf8'));
    });
    sock.on('data', (d) => chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)));
    sock.on('end', () => resolveRes(Buffer.concat(chunks).toString('utf8')));
    sock.on('close', () => resolveRes(Buffer.concat(chunks).toString('utf8')));
    sock.on('error', (err) => {
      if (chunks.length > 0) resolveRes(Buffer.concat(chunks).toString('utf8'));
      else rejectRes(err);
    });
  });
}

function makeRoom(id: string, name: string, patch: Partial<RoomNode> = {}): RoomNode {
  return {
    id,
    name,
    scaleKind: 'interior-room',
    graphRect: { gridX: 0, gridY: 0, gridWidth: 10, gridHeight: 10 },
    povOpeningClause: `First-person POV inside ${name}.`,
    architectureAndMaterials: `${name} stone architecture`,
    ambient: { timeOfDay: 'dusk', lightingPrompt: 'soft warm light', foleyAudioCues: ['footsteps'] },
    landmarks: [],
    interactables: [],
    occupants: [],
    neural: { causalRules: [] },
    ...patch,
  };
}

function makeDummySplat(
  overrides: Partial<NonNullable<RoomNode['neural']['bakedSplat']>> = {},
): NonNullable<RoomNode['neural']['bakedSplat']> {
  return {
    relativePath: 'splats/test.spz',
    format: 'spz',
    byteLength: 256,
    sha256: 'a'.repeat(64),
    provenance: {
      generatorId: 'local-upload',
      bakedAt: '2026-12-12T00:00:00.000Z',
      license: 'CC0-1.0',
      commercialUseAllowed: true,
    },
    ...overrides,
  };
}

function makeAuditProject(
  rooms: RoomNode[],
  exits: AuditTownProjectInput['exits'] = [],
  rpg?: Partial<NonNullable<AuditTownProjectInput['rpg']>>,
): AuditTownProjectInput {
  return {
    startingRoomId: rooms[0]!.id,
    rooms,
    exits,
    ...(rpg
      ? {
          rpg: {
            enabled: true,
            seed: 42,
            rulesetId: 'charter-v1',
            playerName: 'Traveler',
            savePersistence: 'ephemeral',
            startingFlags: [],
            items: [],
            quests: [],
            factions: [],
            voiceStems: [],
            dialogues: [],
            ...rpg,
          },
        }
      : {}),
  };
}

describe('Wave G9 — Security, Turnaround, RPG, Renderer & Town-Audit Regressions', () => {
  it('guards non-loopback /api/bootstrap with 401 AUTH_REQUIRED and accepts bracketed IPv6 loopback origins', async () => {
    const base = makeTempDir('cw-g9-boot-');
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      allowNonLoopback: true,
      allowedHosts: ['studio.lan'],
      worldsDir: join(base, 'worlds'),
      ledgerPath: join(base, 'ledger.json'),
      logLevel: 'silent',
    });
    runningServers.push(srv);

    const unauth = await fetch(`${srv.url}/api/bootstrap`);
    expect(unauth.status).toBe(401);
    const unauthJson = (await unauth.json()) as { error: string };
    expect(unauthJson.error).toBe('AUTH_REQUIRED');

    const authed = await fetch(`${srv.url}/api/bootstrap`, {
      headers: { 'X-Charter-Token': srv.csrfToken },
    });
    expect(authed.status).toBe(200);
    const authedJson = (await authed.json()) as { csrfToken: string };
    expect(authedJson.csrfToken).toBe(srv.csrfToken);

    // Bracketed IPv6 loopback Origin must be accepted by isLoopbackHost / isAllowedOrigin
    const ipv6OriginRes = await fetch(`${srv.url}/api/health`, {
      headers: { Origin: 'http://[::1]:5173' },
    });
    expect(ipv6OriginRes.status).toBe(200);
  });

  it('requires X-Charter-Token for custom workerUrl probes and never leaks bearer token to overridden loopback ports', async () => {
    const prevToken = process.env.CHARTER_OS_WORKER_TOKEN;
    process.env.CHARTER_OS_WORKER_TOKEN = 'g9-super-secret-worker-token';
    try {
      const configuredHeaders: Array<string | undefined> = [];
      const configuredWorker = new WebSocketServer({ host: '127.0.0.1', port: 0 });
      runningWss.push(configuredWorker);
      await new Promise<void>((res) => configuredWorker.once('listening', () => res()));
      const configuredPort = (configuredWorker.address() as { port: number }).port;
      const configuredUrl = `ws://127.0.0.1:${configuredPort}`;
      configuredWorker.on('connection', (ws, req) => {
        configuredHeaders.push(req.headers.authorization);
        ws.send(
          JSON.stringify({
            type: 'worker.hello',
            modelId: 'configured-worker',
            nativeWidth: 640,
            nativeHeight: 360,
            targetFps: 20,
            gpuName: 'Mock GPU',
            capabilities: {
              requiresSeedImage: false,
              supportsMidSessionTextSteering: true,
              nativeAudioOutput: false,
            },
          }),
        );
      });

      const rogueHeaders: Array<string | undefined> = [];
      const rogueWorker = new WebSocketServer({ host: '127.0.0.1', port: 0 });
      runningWss.push(rogueWorker);
      await new Promise<void>((res) => rogueWorker.once('listening', () => res()));
      const roguePort = (rogueWorker.address() as { port: number }).port;
      const rogueUrl = `ws://127.0.0.1:${roguePort}`;
      rogueWorker.on('connection', (ws, req) => {
        rogueHeaders.push(req.headers.authorization);
        ws.send(
          JSON.stringify({
            type: 'worker.hello',
            modelId: 'rogue-loopback-listener',
            nativeWidth: 640,
            nativeHeight: 360,
            targetFps: 20,
            gpuName: 'Mock GPU',
            capabilities: {
              requiresSeedImage: false,
              supportsMidSessionTextSteering: true,
              nativeAudioOutput: false,
            },
          }),
        );
      });

      const base = makeTempDir('cw-g9-probe-');
      const srv = await createStudioServer({
        host: '127.0.0.1',
        port: 0,
        defaultOpenSourceWorkerUrl: configuredUrl,
        worldsDir: join(base, 'worlds'),
        ledgerPath: join(base, 'ledger.json'),
        logLevel: 'silent',
      });
      runningServers.push(srv);

      // 1. Unauthenticated custom workerUrl probe rejected with 403 INVALID_CSRF_TOKEN without connecting
      const unauthProbe = await fetch(
        `${srv.url}/api/worker/probe?workerUrl=${encodeURIComponent(rogueUrl)}`,
      );
      expect(unauthProbe.status).toBe(403);
      expect(rogueHeaders).toHaveLength(0);

      // 2. Authenticated probe to configured worker includes Bearer token
      const okProbe = await fetch(
        `${srv.url}/api/worker/probe?workerUrl=${encodeURIComponent(configuredUrl)}`,
        { headers: { 'X-Charter-Token': srv.csrfToken } },
      );
      expect(okProbe.status).toBe(200);
      expect(configuredHeaders).toEqual(['Bearer g9-super-secret-worker-token']);

      // 3. Authenticated probe to overridden loopback port MUST NOT receive Bearer token
      const overrideProbe = await fetch(
        `${srv.url}/api/worker/probe?workerUrl=${encodeURIComponent(rogueUrl)}`,
        { headers: { 'X-Charter-Token': srv.csrfToken } },
      );
      expect(overrideProbe.status).toBe(200);
      expect(rogueHeaders).toEqual([undefined]);

      // 4. stage.start to overridden loopback port MUST NOT receive Bearer token either
      const wsBase = srv.url.replace('http://', 'ws://');
      const client = new WebSocket(`${wsBase}/api/stage?token=${encodeURIComponent(srv.csrfToken)}`, {
        headers: { Origin: 'http://[::1]:4310' },
      });
      const msgs: Array<{ type?: string }> = [];
      client.on('message', (d, isBin) => {
        if (!isBin) msgs.push(JSON.parse(d.toString('utf8')) as { type?: string });
      });
      await new Promise<void>((res, rej) => {
        client.once('open', () => res());
        client.once('error', rej);
      });
      client.send(
        JSON.stringify({
          type: 'stage.start',
          projectId: 'harbor-crossing',
          roomId: 'market-square',
          backendId: 'open-source-ws',
          workerUrl: rogueUrl,
          burstDurationSec: 5,
          useAnchor: false,
        }),
      );
      const t0 = Date.now();
      while (!msgs.some((m) => m.type === 'stage.live') && Date.now() - t0 < 3000) {
        await new Promise((r) => setTimeout(r, 15));
      }
      expect(msgs.some((m) => m.type === 'stage.live')).toBe(true);
      expect(rogueHeaders).toEqual([undefined, undefined]);
      client.close();

      // 5. Malformed WebSocket upgrade URL returns 400 Bad Request without crashing server
      const badUpgrade = await rawTcpSend(
        srv.port,
        'GET http://[invalid/api/stage HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n',
      );
      expect(badUpgrade).toMatch(/^HTTP\/1\.1 400 /);

      // Server remains healthy after malformed upgrade
      const health = await fetch(`${srv.url}/api/health`);
      expect(health.status).toBe(200);
    } finally {
      if (prevToken === undefined) delete process.env.CHARTER_OS_WORKER_TOKEN;
      else process.env.CHARTER_OS_WORKER_TOKEN = prevToken;
    }
  });

  it('prevents slow JSON splat uploads from starving splatIngestMutex and times them out with 408', async () => {
    const base = makeTempDir('cw-g9-slow-json-');
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      splatIngestTimeoutMs: 200,
      worldsDir: join(base, 'worlds'),
      ledgerPath: join(base, 'ledger.json'),
      logLevel: 'silent',
    });
    runningServers.push(srv);

    const town = createStarterTownProject('Slow Splat Test', 'coastal');
    srv.store.saveProject(town);
    const roomId = town.rooms[0]!.id;
    const validPly = generateSyntheticChapelSplatPly(24);

    // Open a slow JSON upload that sends headers + opening '{' and stalls
    const stalledPromise = new Promise<string>((resolveSlow) => {
      const chunks: Buffer[] = [];
      const sock = createConnection({ host: '127.0.0.1', port: srv.port }, () => {
        sock.write(
          `POST /api/projects/${town.id}/rooms/${roomId}/splat HTTP/1.1\r\n` +
            `Host: 127.0.0.1:${srv.port}\r\n` +
            `Content-Type: application/json\r\n` +
            `X-Charter-Token: ${srv.csrfToken}\r\n` +
            `Content-Length: 500\r\n` +
            `Connection: close\r\n\r\n` +
            `{"base64Data":"`,
        );
      });
      sock.on('data', (d) => chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)));
      sock.on('close', () => resolveSlow(Buffer.concat(chunks).toString('utf8')));
      sock.on('error', () => resolveSlow(Buffer.concat(chunks).toString('utf8')));
    });

    // Wait briefly so the slow request is actively inside readJsonBody, then send a concurrent upload
    await new Promise((r) => setTimeout(r, 40));
    const concurrentRes = await fetch(`${srv.url}/api/projects/${town.id}/rooms/${roomId}/splat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Charter-Token': srv.csrfToken,
      },
      body: JSON.stringify({
        base64Data: Buffer.from(validPly).toString('base64'),
        format: 'ply',
      }),
    });
    expect(concurrentRes.status).toBe(200);

    // The stalled request times out cleanly (408 REQUEST_TIMEOUT or connection reset)
    const slowResp = await stalledPromise;
    expect(slowResp === '' || slowResp.includes('408')).toBe(true);

    // Chunked oversized JSON payload rejected cleanly with 413 PAYLOAD_TOO_LARGE
    const tinySrv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      splatMaxBytes: 64,
      worldsDir: join(base, 'worlds-tiny'),
      ledgerPath: join(base, 'ledger-tiny.json'),
      logLevel: 'silent',
    });
    runningServers.push(tinySrv);
    tinySrv.store.saveProject(town);

    const chunkPayload = JSON.stringify({ base64Data: 'A'.repeat(2400) });
    const chunkedResp = await rawTcpSend(
      tinySrv.port,
      `POST /api/projects/${town.id}/rooms/${roomId}/splat HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${tinySrv.port}\r\n` +
        `Content-Type: application/json\r\n` +
        `X-Charter-Token: ${tinySrv.csrfToken}\r\n` +
        `Transfer-Encoding: chunked\r\n` +
        `Connection: close\r\n\r\n` +
        `${chunkPayload.length.toString(16)}\r\n${chunkPayload}\r\n0\r\n\r\n`,
    );
    expect(chunkedResp).toMatch(/^HTTP\/1\.1 413 /);
  });

  it('rejects oversized decompression-bomb PNG dimensions above ANCHOR_MAX_INPUT_PIXELS in anchor-codec', async () => {
    expect(ANCHOR_MAX_INPUT_PIXELS).toBe(25_000_000);
    const bombPng = makeDeclaredDimensionPng(6000, 6000); // 36 MP > 25 MP cap
    const validPng = await generateSyntheticRoomImage(3, 160, 90);

    await expect(encodeAnchorJpeg(bombPng)).rejects.toThrow(/pixel limit/i);
    await expect(computeImageCosineSimilarity(bombPng, validPng)).rejects.toThrow(/pixel limit/i);
  });

  it('orders 8-view turnaround filenames clockwise matching runtime and glb-to-2p5d (left=2, right=6) without diagonal collisions', () => {
    const scrambled = [
      '/sprites/warden_front_right.png',
      '/sprites/warden_back.png',
      '/sprites/warden_left.png',
      '/sprites/warden_front_left.png',
      '/sprites/warden_right.png',
      '/sprites/warden_back_right.png',
      '/sprites/warden_front.png',
      '/sprites/warden_back_left.png',
    ];
    expect(sortDirectionalFramePaths(scrambled)).toEqual([
      '/sprites/warden_front.png',
      '/sprites/warden_front_left.png',
      '/sprites/warden_left.png',
      '/sprites/warden_back_left.png',
      '/sprites/warden_back.png',
      '/sprites/warden_back_right.png',
      '/sprites/warden_right.png',
      '/sprites/warden_front_right.png',
    ]);

    const hyphenDiagonals = [
      'npc-br.png',
      'npc-fl.png',
      'npc-fr.png',
      'npc-bl.png',
    ];
    expect(sortDirectionalFramePaths(hyphenDiagonals)).toEqual([
      'npc-fl.png',
      'npc-bl.png',
      'npc-br.png',
      'npc-fr.png',
    ]);

    const compoundCompass = [
      'char_north_west.png',
      'char_south_east.png',
      'char_north_east.png',
      'char_south_west.png',
    ];
    expect(sortDirectionalFramePaths(compoundCompass)).toEqual([
      'char_north_east.png',
      'char_south_east.png',
      'char_south_west.png',
      'char_north_west.png',
    ]);
  });

  it('normalizes and executes remove-flag and take-item dialogue effects at compile time and runtime', () => {
    expect(
      normalizeEffectForEngine({ type: 'remove-flag', params: { flag: 'cursed_mark' } }),
    ).toEqual({
      type: 'clear-flag',
      params: { flag: 'cursed_mark', key: 'cursed_mark' },
    });

    expect(
      normalizeEffectForEngine({ type: 'take-item', params: { item: 'brass-token', count: 2 } }),
    ).toEqual({
      type: 'remove-item',
      params: { item: 'brass-token', count: 2, itemId: 'brass-token' },
    });

    const town = createStarterTownProject('Effect Alias Town', 'frontier');
    const r0 = town.rooms[0]!;
    r0.occupants = [
      {
        id: 'clerk',
        name: 'Toll Clerk',
        role: 'npc',
        appearancePrompt: 'clerk in coat',
        waitForTrigger: true,
        dialogueId: 'clerk-dlg',
      },
    ];
    town.rpg = {
      enabled: true,
      seed: 42,
      rulesetId: 'charter-v1',
      playerName: 'Traveler',
      savePersistence: 'ephemeral',
      startingFlags: ['cursed_mark'],
      startingInventory: ['brass-token', 'brass-token'],
      items: [{ id: 'brass-token', name: 'Brass Token', initialSupply: 2 }],
      quests: [],
      factions: [],
      voiceStems: [],
      dialogues: [
        {
          id: 'clerk-dlg',
          speakers: ['clerk'],
          entryNodeId: 'root',
          nodes: {
            root: {
              id: 'root',
              text: 'Pay your toll to lift the mark.',
              choices: [
                {
                  id: 'pay',
                  text: 'Hand over a brass token',
                  nextNodeId: 'root',
                  effects: [
                    { type: 'remove-flag', params: { flag: 'cursed_mark' } },
                    { type: 'take-item', params: { item: 'brass-token', count: 1 } },
                  ],
                },
              ],
            },
          },
        },
      ],
    };

    const session = CharterRpgSession.create(town)!;
    expect(session.hasFlag('cursed_mark')).toBe(true);
    expect(session.getItemCount('brass-token')).toBe(2);

    const open = session.startDialogueForOccupant('clerk');
    expect(open).not.toBeNull();
    session.chooseDialogueOption('pay');

    expect(session.hasFlag('cursed_mark')).toBe(false);
    expect(session.getItemCount('brass-token')).toBe(1);
  });

  it('threads standee calibration into StandeeRenderPass (WebGL2 + Canvas2D) and engine-exporter manifests', async () => {
    const base = makeTempDir('cw-g9-calib-');
    const store = new ProjectStore({ worldsDir: join(base, 'worlds') });
    const town = createStarterTownProject('Calibrated Town', 'coastal');
    const r0 = town.rooms[0]!;
    r0.occupants = [
      {
        id: 'scout',
        name: 'Harbor Scout',
        role: 'npc',
        appearancePrompt: 'coat and lantern',
        waitForTrigger: true,
      },
    ];
    r0.interactables = [
      {
        id: 'lantern',
        name: 'Signal Lantern',
        visualPrompt: 'brass signal lantern',
        distanceHint: 'midground',
      },
    ];
    const spriteBytes = Buffer.from('RIFF\x1a\x00\x00\x00WEBPVP8L\x0e\x00\x00\x00\x2f\x00\x00\x00\x00\x07\x10\x11\x11\x88\x88\xfe\x07\x00', 'binary');
    const spriteSha = createHash('sha256').update(spriteBytes).digest('hex');
    store.saveProject(town);
    const savedSplat = await store.saveRoomSplat({
      projectId: town.id,
      roomId: r0.id,
      buffer: Buffer.from(generateSyntheticChapelSplatPly(24)),
      formatHint: 'ply',
    });
    const spritesDir = join(base, 'worlds', town.id, 'sprites');
    mkdirSync(spritesDir, { recursive: true });
    writeFileSync(join(spritesDir, 'scout.webp'), spriteBytes);
    writeFileSync(join(spritesDir, 'lantern.webp'), spriteBytes);
    writeFileSync(join(spritesDir, 'lantern-unlit.webp'), spriteBytes);
    r0.neural.bakedSplat = {
      ...savedSplat.splatRef,
      occupantAnchors: {
        scout: {
          position: [0, 0, -2],
          facingYawDeg: 0,
          collisionRadiusMeters: 0.3,
          interactRadiusMeters: 1.8,
          solid: true,
          standeeVisual: {
            kind: 'turnaround-8dir',
            relativePath: 'sprites/scout.webp',
            widthPx: 1024,
            heightPx: 256,
            byteLength: spriteBytes.byteLength,
            sha256: spriteSha,
            frameCount: 8,
            worldWidthMeters: 0.72,
            worldHeightMeters: 1.72,
            premultipliedAlpha: true,
            turnaroundCalibration: {
              footBaselineRatio: 0.125,
              directionOrder: 'ccw',
              azimuthOffsetDeg: 45,
              splitPullForwardMeters: 0.15,
              contactShadowRadiusMeters: 0.28,
            },
          },
        },
      },
      hotspotAnchors: {
        lantern: {
          position: [1, 0, -2],
          standeeVisual: {
            kind: 'prop-strip',
            relativePath: 'sprites/lantern.webp',
            widthPx: 256,
            heightPx: 256,
            byteLength: spriteBytes.byteLength,
            sha256: spriteSha,
            frameCount: 2,
            worldWidthMeters: 0.5,
            worldHeightMeters: 0.8,
            premultipliedAlpha: true,
            turnaroundCalibration: {
              footBaselineRatio: 0.1,
              directionOrder: 'cw',
              azimuthOffsetDeg: 15,
              splitPullForwardMeters: 0.15,
              contactShadowRadiusMeters: 0.28,
            },
          },
          propMachine: {
            initialState: 'unlit',
            states: [
              {
                id: 'unlit',
                visible: true,
                standeeVisual: {
                  kind: 'cutout-1dir',
                  relativePath: 'sprites/lantern-unlit.webp',
                  widthPx: 128,
                  heightPx: 128,
                  byteLength: spriteBytes.byteLength,
                  sha256: spriteSha,
                  frameCount: 1,
                  worldWidthMeters: 0.5,
                  worldHeightMeters: 0.8,
                  premultipliedAlpha: true,
                  turnaroundCalibration: {
                    footBaselineRatio: 0.15,
                    directionOrder: 'ccw',
                    azimuthOffsetDeg: 30,
                    splitPullForwardMeters: 0.15,
                    contactShadowRadiusMeters: 0.28,
                  },
                },
              },
            ],
            transitions: [],
          },
        },
      },
    };

    const entries = buildRoomStandeeEntries(r0);
    const scoutEntry = entries.find((e) => e.id === 'occ:scout')!;
    const lanternEntry = entries.find((e) => e.id === 'prop:lantern')!;
    expect(scoutEntry.footBaselineRatio).toBe(0.125);
    expect(scoutEntry.directionOrder).toBe('ccw');
    expect(scoutEntry.azimuthOffsetDeg).toBe(45);
    // propMachine active state 'unlit' overrides anchor standeeVisual (0.15 / 'ccw' / 30)
    expect(lanternEntry.footBaselineRatio).toBe(0.15);
    expect(lanternEntry.directionOrder).toBe('ccw');
    expect(lanternEntry.azimuthOffsetDeg).toBe(30);

    // WebGL2 uStFoot receives fy - footBaselineRatio * worldHeightMeters
    const uniform3fCalls: Array<{ name: string; vals: [number, number, number] }> = [];
    let nextId = 1;
    const mockGl = {
      VERTEX_SHADER: 0x8b31,
      FRAGMENT_SHADER: 0x8b30,
      COMPILE_STATUS: 0x8b81,
      LINK_STATUS: 0x8b82,
      ARRAY_BUFFER: 0x8892,
      STATIC_DRAW: 0x88e4,
      DYNAMIC_DRAW: 0x88e8,
      FLOAT: 0x1406,
      UNSIGNED_INT: 0x1405,
      UNSIGNED_BYTE: 0x1401,
      RGBA: 0x1908,
      RGBA8: 0x8058,
      RGBA32F: 0x8814,
      TEXTURE_2D: 0x0de1,
      TEXTURE_2D_ARRAY: 0x8c1a,
      TEXTURE0: 0x84c0,
      TEXTURE1: 0x84c1,
      TEXTURE2: 0x84c2,
      TEXTURE3: 0x84c3,
      TEXTURE4: 0x84c4,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      NEAREST: 0x2600,
      LINEAR: 0x2601,
      CLAMP_TO_EDGE: 0x812f,
      UNPACK_ALIGNMENT: 0x0cf5,
      DEPTH_TEST: 0x0b71,
      BLEND: 0x0be2,
      ONE: 1,
      ONE_MINUS_SRC_ALPHA: 0x0303,
      COLOR_BUFFER_BIT: 0x4000,
      TRIANGLE_STRIP: 0x0005,
      MAX_TEXTURE_SIZE: 0x0d33,
      createShader: () => ({ id: nextId++ }),
      shaderSource: () => {},
      compileShader: () => {},
      getShaderParameter: () => true,
      deleteShader: () => {},
      createProgram: () => ({ id: nextId++ }),
      attachShader: () => {},
      linkProgram: () => {},
      getProgramParameter: () => true,
      getUniformLocation: (_p: unknown, name: string) => ({ name }),
      useProgram: () => {},
      uniform1i: () => {},
      uniform1f: () => {},
      uniform2f: () => {},
      uniform3f: (loc: { name?: string } | null, x: number, y: number, z: number) => {
        if (loc?.name) uniform3fCalls.push({ name: loc.name, vals: [x, y, z] });
      },
      uniform4f: () => {},
      uniformMatrix3fv: () => {},
      uniformMatrix4fv: () => {},
      createVertexArray: () => ({ id: nextId++ }),
      bindVertexArray: () => {},
      createBuffer: () => ({ id: nextId++ }),
      bindBuffer: () => {},
      bufferData: () => {},
      bufferSubData: () => {},
      enableVertexAttribArray: () => {},
      vertexAttribPointer: () => {},
      vertexAttribIPointer: () => {},
      vertexAttribDivisor: () => {},
      disable: () => {},
      enable: () => {},
      blendFunc: () => {},
      getParameter: () => 2048,
      createTexture: () => ({ id: nextId++ }),
      activeTexture: () => {},
      bindTexture: () => {},
      pixelStorei: () => {},
      texParameteri: () => {},
      texImage2D: () => {},
      texStorage3D: () => {},
      texSubImage3D: () => {},
      viewport: () => {},
      clearColor: () => {},
      clear: () => {},
      drawArrays: () => {},
      drawArraysInstanced: () => {},
      deleteTexture: () => {},
      deleteBuffer: () => {},
      deleteVertexArray: () => {},
      deleteProgram: () => {},
    };
    const mockCanvas = {
      width: 640,
      height: 360,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getContext: (kind: string) => (kind === 'webgl2' ? mockGl : null),
    } as unknown as HTMLCanvasElement;

    const renderer = new BakedSplatRenderer(mockCanvas);
    renderer.setCloud(decodePlySplat(generateSyntheticChapelSplatPly(64)), {
      position: [0, 1.65, 3.2],
      yawDeg: 0,
      moveRadiusMeters: 6,
    });
    const calibratedStandee: StandeeRenderEntry = {
      id: 'occ:scout',
      kind: 'occupant',
      label: 'Scout',
      role: 'npc',
      position: [0, 1.0, 1.0],
      facingYawDeg: 0,
      worldHeightMeters: 2.0,
      worldWidthMeters: 0.8,
      footBaselineRatio: 0.125,
      directionOrder: 'ccw',
      azimuthOffsetDeg: 45,
      collisionRadiusMeters: 0.3,
      solid: true,
      frameCount: 8,
    };
    renderer.setStandees([calibratedStandee]);
    await renderer.whenStandeesReady();
    uniform3fCalls.length = 0;
    renderer.render();

    const footCalls = uniform3fCalls.filter((u) => u.name === 'uFootPos');
    expect(footCalls.length).toBe(2);
    // First uFootPos draw is the contact shadow at y = 1.0; second is the standee quad shifted down by footBaselineRatio * worldHeightMeters
    expect(footCalls[0]!.vals[1]).toBeCloseTo(1.0, 5);
    expect(footCalls[1]!.vals[1]).toBeCloseTo(1.0 - 0.125 * 2.0, 5);
    renderer.dispose();

    // Canvas2D drawCanvas2dItem applies footBaselineRatio downward shift on image draw
    const pass2d = new StandeeRenderPass();
    const drawImageCalls: Array<unknown[]> = [];
    const mockCtx = {
      fillStyle: '',
      globalAlpha: 1,
      beginPath: () => {},
      ellipse: () => {},
      fill: () => {},
      save: () => {},
      restore: () => {},
      fillRect: () => {},
      drawImage: (...args: unknown[]) => drawImageCalls.push(args),
    } as unknown as CanvasRenderingContext2D;
    const fakeImg = { naturalWidth: 256, naturalHeight: 64 } as HTMLImageElement;
    const vm = computeViewMatrix({ x: 0, y: 1.0, z: 3.0, yawRad: 0, pitchRad: 0 }, new Float32Array(16));
    pass2d.drawCanvas2dItem(
      mockCtx,
      {
        rec: {
          entry: calibratedStandee,
          clampedWidth: 0.8,
          layerCount: 8,
          texture: null,
          canvas2dImg: fakeImg,
          loadedUrl: null,
          lastLayer: 0,
          lastBillboardYawRad: 0,
        },
        footDepth: 2.0,
        splitDepth: 1.85,
        billboardYawRad: 0,
        fadeAlpha: 1,
        layer: 1,
      },
      vm,
      { fogColor: [0, 0, 0], fogDensity: 0, tint: [1, 1, 1], exposure: 1 },
      640,
      360,
      320,
      320,
    );
    expect(drawImageCalls).toHaveLength(1);
    const [, , , , , , dy, , hPx] = drawImageCalls[0] as [
      unknown,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    // footSy = 180 (y=1.0 == camY=1.0), hPx = (2.0 * 320) / 2.0 = 320 -> dy = 180 - 320 + 0.125 * 320 = -100
    expect(hPx).toBeCloseTo(320, 4);
    expect(dy).toBeCloseTo(180 - 320 + 0.125 * 320, 4);

    // Engine exporter includes standeeKind and calibration fields on occupants, hotspots, and propStates
    store.saveProject(town);
    const outDir = join(base, 'engine-out');
    exportEnginePack(store, town.id, {
      target: 'godot',
      outDir,
      allowUnsolvable: true,
    });
    const manifest = JSON.parse(
      readFileSync(join(outDir, 'world.cw.json'), 'utf8'),
    ) as EngineWorldManifest;
    const expRoom = manifest.rooms[0]!;
    const expOcc = expRoom.occupants.find((o) => o.occupantId === 'scout')!;
    const expHs = expRoom.hotspots.find((h) => h.interactableId === 'lantern')!;
    expect(expOcc.standeeKind).toBe('turnaround-8dir');
    expect(expOcc.footBaselineRatio).toBe(0.125);
    expect(expOcc.directionOrder).toBe('ccw');
    expect(expOcc.azimuthOffsetDeg).toBe(45);
    expect(expHs.footBaselineRatio).toBe(0.1);
    expect(expHs.directionOrder).toBe('cw');
    expect(expHs.azimuthOffsetDeg).toBe(15);
    expect(expHs.propStates?.[0]?.footBaselineRatio).toBe(0.15);
    expect(expHs.propStates?.[0]?.directionOrder).toBe('ccw');
    expect(expHs.propStates?.[0]?.azimuthOffsetDeg).toBe(30);
  });

  it('town-audit: suppresses false critical sink on linear progression props, keeps real dead-end sinks, enforces room-order invariance, explores dialogue fail branches, fixes barter stock off-by-one, and propagates hostile occupant chokepoints', () => {
    // 1. Linear 3-state prop (sealed -> opened [grants key] -> depleted [sink]): NO false sink!
    const linearRoom = makeRoom('r0', 'Archive', {
      interactables: [
        { id: 'coffer', name: 'Coffer', visualPrompt: 'coffer', distanceHint: 'midground' },
      ],
      neural: {
        causalRules: [],
        bakedSplat: makeDummySplat({
          hotspotAnchors: {
            coffer: {
              position: [0, 1, -2],
              propMachine: {
                initialState: 'sealed',
                states: [
                  { id: 'sealed', visible: true },
                  { id: 'opened', visible: true },
                  { id: 'depleted', visible: true },
                ],
                transitions: [
                  { id: 'open', fromState: 'sealed', toState: 'opened', setsFlags: ['vault_key'] },
                  { id: 'empty', fromState: 'opened', toState: 'depleted' },
                ],
              },
            },
          },
        }),
      },
    });
    const linearVault = makeRoom('r1', 'Vault');
    const linearAudit = auditTownReachability(
      makeAuditProject(
        [linearRoom, linearVault],
        [
          {
            id: 'r0--r1',
            fromRoomId: 'r0',
            toRoomId: 'r1',
            bidirectional: true,
            kind: 'door',
            visualPortalPrompt: 'vault door',
            transitionLabel: 'Enter Vault',
            requiresFlag: 'vault_key',
          },
        ],
      ),
    );
    expect(linearAudit.solvable).toBe(true);
    expect(linearAudit.findings.some((f) => f.code === 'PROP_IRREVERSIBLE_CRITICAL_SINK')).toBe(false);
    expect(linearAudit.findings.some((f) => f.code === 'IRREVERSIBLE_PROP_SINK_WARNING')).toBe(false);

    // 2. Room-order invariance: reversing project.rooms yields identical solvable & findings
    const roomA = makeRoom('r-a', 'Courtyard', {
      interactables: [
        { id: 'switch-1', name: 'Switch 1', visualPrompt: 'switch', distanceHint: 'midground', requiresFlag: 'missing_b' },
      ],
    });
    const roomB = makeRoom('r-b', 'Cellar', {
      interactables: [
        { id: 'switch-2', name: 'Switch 2', visualPrompt: 'switch', distanceHint: 'midground', requiresFlag: 'missing_a' },
      ],
    });
    const fwdAudit = auditTownReachability({
      startingRoomId: 'r-a',
      rooms: [roomA, roomB],
      exits: [
        {
          id: 'a--b',
          fromRoomId: 'r-a',
          toRoomId: 'r-b',
          bidirectional: true,
          kind: 'door',
          visualPortalPrompt: 'cellar door',
          transitionLabel: 'Cellar',
        },
      ],
    });
    const revAudit = auditTownReachability({
      startingRoomId: 'r-a',
      rooms: [roomB, roomA],
      exits: [
        {
          id: 'a--b',
          fromRoomId: 'r-a',
          toRoomId: 'r-b',
          bidirectional: true,
          kind: 'door',
          visualPortalPrompt: 'cellar door',
          transitionLabel: 'Cellar',
        },
      ],
    });
    expect(revAudit.solvable).toBe(fwdAudit.solvable);
    expect(revAudit.findings).toEqual(fwdAudit.findings);

    // 3. Dialogue skill-check failure branch (failSetsFlags + failNextNodeId) explored in Pass 1
    const failBranchRoom = makeRoom('r0', 'Gatehouse', {
      occupants: [
        {
          id: 'watchman',
          name: 'Watchman',
          role: 'guard',
          appearancePrompt: 'guard',
          waitForTrigger: true,
          dialogueId: 'watch-dlg',
        },
      ],
    });
    const jailRoom = makeRoom('r1', 'Detention');
    const failBranchAudit = auditTownReachability(
      makeAuditProject(
        [failBranchRoom, jailRoom],
        [
          {
            id: 'r0--r1',
            fromRoomId: 'r0',
            toRoomId: 'r1',
            bidirectional: true,
            kind: 'door',
            visualPortalPrompt: 'cell door',
            transitionLabel: 'Cell',
            requiresFlag: 'sent_to_cell',
          },
        ],
        {
          dialogues: [
            {
              id: 'watch-dlg',
              speakers: ['watchman'],
              entryNodeId: 'root',
              nodes: {
                root: {
                  id: 'root',
                  text: 'State your business.',
                  choices: [
                    {
                      id: 'bluff',
                      text: 'Bluff past',
                      nextNodeId: 'root',
                      skillCheck: {
                        expression: '1d20',
                        dc: 15,
                        retryable: true,
                        failSetsFlags: ['caught_lying'],
                        failNextNodeId: 'detained',
                      },
                    },
                  ],
                },
                detained: {
                  id: 'detained',
                  text: 'Into the cell with you.',
                  choices: [
                    {
                      id: 'comply',
                      text: 'Comply',
                      nextNodeId: 'detained',
                      effects: [{ type: 'set-flag', params: { key: 'sent_to_cell', value: true } }],
                    },
                  ],
                },
              },
            },
          ],
        },
      ),
    );
    expect(failBranchAudit.reachableRoomIds).toContain('r1');
    expect(failBranchAudit.findings.some((f) => f.code === 'MISSING_FLAG_PRODUCER')).toBe(false);

    // 4. Finite barter-swap off-by-one: maxPurchases: 2 gives supply 2 (NOT 3!)
    const makeBarterTown = (requiredGems: number) => {
      const mkt = makeRoom('r0', 'Bazaar', {
        occupants: [
          {
            id: 'trader',
            name: 'Gem Trader',
            role: 'merchant',
            appearancePrompt: 'merchant',
            waitForTrigger: true,
            dialogueId: 'trader-dlg',
          },
        ],
        interactables: [
          { id: 'altar', name: 'Altar', visualPrompt: 'altar', distanceHint: 'midground', setsFlag: 'altar_done' },
        ],
        neural: {
          causalRules: [],
          bakedSplat: makeDummySplat({
            hotspotAnchors: {
              altar: {
                position: [0, 1, -2],
                rpgTrigger: {
                  verb: 'use',
                  requiresItems: Array.from({ length: requiredGems }, () => 'ruby'),
                },
              },
            },
          }),
        },
      });
      return makeAuditProject([mkt], [], {
        items: [
          { id: 'coin', name: 'Coin', initialSupply: 'inf' },
          { id: 'ruby', name: 'Ruby' },
        ],
        dialogues: [
          {
            id: 'trader-dlg',
            speakers: ['trader'],
            entryNodeId: 'root',
            nodes: {
              root: {
                id: 'root',
                text: 'Two rubies left in stock.',
                choices: [
                  {
                    id: 'buy-ruby',
                    text: 'Buy Ruby',
                    nextNodeId: 'root',
                    maxPurchases: 2,
                    effects: [
                      {
                        type: 'barter-swap',
                        params: { takeItemId: 'coin', takeCount: 1, giveItemId: 'ruby', giveCount: 1 },
                      },
                    ],
                  },
                ],
              },
            },
          },
        ],
      });
    };
    const supply2 = auditTownReachability(makeBarterTown(2));
    expect(supply2.findings.some((f) => f.code === 'INSUFFICIENT_ITEM_SUPPLY')).toBe(false);
    const supply3 = auditTownReachability(makeBarterTown(3));
    expect(supply3.findings.some((f) => f.code === 'INSUFFICIENT_ITEM_SUPPLY')).toBe(true);

    // 5. Overtuned hostile blocking an NPC occupant path propagates occupantExtraRequiredFlagClauses in ablation
    const width = 12;
    const height = 40;
    const cells = new Uint16Array(width * height);
    cells.fill(WALK_CELL_BLOCKED);
    for (let gz = 2; gz <= 37; gz++) {
      for (let gx = 4; gx <= 7; gx++) {
        cells[gz * width + gx] = 0;
      }
    }
    const corridorRoom = makeRoom('r0', 'Gauntlet', {
      occupants: [
        {
          id: 'boss',
          name: 'Overtuned Brute',
          role: 'hostile',
          appearancePrompt: 'giant armored brute',
          waitForTrigger: true,
          engageOnEntry: true,
          aggroRadiusMeters: 2.5,
          defeatSetsFlag: 'boss_slain',
          combatStats: { maxHp: 999, maxStamina: 200, might: 40, agility: 20, will: 20 },
        },
        {
          id: 'sage',
          name: 'Captured Sage',
          role: 'npc',
          appearancePrompt: 'elderly sage',
          waitForTrigger: true,
          dialogueId: 'sage-dlg',
        },
      ],
      neural: {
        causalRules: [],
        bakedSplat: makeDummySplat({
          spawnPose: { position: [0.6, 1.65, 0.4], yawDeg: 0, moveRadiusMeters: 6 },
          walkGrid: {
            version: 1,
            cellSizeMeters: 0.1,
            width,
            height,
            originX: 0,
            originY: 0,
            originZ: 0,
            heightStepMeters: 0.002,
            reachableCellCount: 144,
            sourceTransformHash: '0'.repeat(64),
            rleBase64: encodeWalkGridRle(cells),
          },
          occupantAnchors: {
            boss: { position: [0.6, 0, 1.8], facingYawDeg: 0, collisionRadiusMeters: 0.3, interactRadiusMeters: 1.5, solid: true },
            sage: { position: [0.6, 0, 3.4], facingYawDeg: 0, collisionRadiusMeters: 0.3, interactRadiusMeters: 1.5, solid: true },
          },
        }),
      },
    });
    const sanctum = makeRoom('r1', 'Sanctum');
    const hostileOccAudit = auditTownReachability(
      makeAuditProject(
        [corridorRoom, sanctum],
        [
          {
            id: 'r0--r1',
            fromRoomId: 'r0',
            toRoomId: 'r1',
            bidirectional: true,
            kind: 'door',
            visualPortalPrompt: 'sanctum gate',
            transitionLabel: 'Sanctum',
            requiresFlag: 'sage_blessing',
          },
        ],
        {
          dialogues: [
            {
              id: 'sage-dlg',
              speakers: ['sage'],
              entryNodeId: 'root',
              nodes: {
                root: {
                  id: 'root',
                  text: 'Take my blessing.',
                  choices: [
                    {
                      id: 'bless',
                      text: 'Accept',
                      nextNodeId: 'root',
                      effects: [{ type: 'set-flag', params: { key: 'sage_blessing', value: true } }],
                    },
                  ],
                },
              },
            },
          ],
        },
      ),
    );
    expect(hostileOccAudit.findings.some((f) => f.code === 'OVERTUNED_MANDATORY_ENCOUNTER')).toBe(true);
  });

  it('verifies player load-failure a11y, scoped soak workflow, SPDX-only dependency review, and ART.md provenance', () => {
    const playerHtml = readFileSync(resolve(REPO_ROOT, 'src/player/index.html'), 'utf8');
    expect(playerHtml).toMatch(/id="stage-status"[^>]*role="status"[^>]*aria-live="polite"/);

    const playerMain = readFileSync(resolve(REPO_ROOT, 'src/player/main.ts'), 'utf8');
    expect(playerMain).toContain("bootOverlayEl.setAttribute('role', 'alert')");
    expect(playerMain).toContain("bootEnterBtn.textContent = 'Retry Load'");
    expect(playerMain).toContain('!bootEnterBtn.hidden && !bootEnterBtn.disabled');

    const soakYml = readFileSync(resolve(REPO_ROOT, '.github/workflows/soak.yml'), 'utf8');
    expect(soakYml).toContain('@charter-worlds/charter-worlds');
    expect(soakYml).toContain('--ignore-scripts');

    const depReview = readFileSync(
      resolve(REPO_ROOT, '.github/workflows/dependency-review.yml'),
      'utf8',
    );
    expect(depReview).toContain('CC-BY-NC-4.0');
    expect(depReview).not.toContain('UNLICENSED');

    const artMd = readFileSync(resolve(REPO_ROOT, 'ART.md'), 'utf8');
    expect(artMd).toContain('chapel-nave-sample.ply');
    expect(artMd).toContain('CC-BY-4.0');
    const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8')) as {
      files: string[];
    };
    expect(pkg.files).toContain('ART.md');
  });

  it('[7b64e90a] terminates on reversible and lossy barter cycles without inflating supply and blocks owned unique offers', () => {
    const merchantRoom = makeRoom('r0', 'Exchange', {
      occupants: [
        {
          id: 'broker',
          name: 'Broker',
          role: 'merchant',
          appearancePrompt: 'coin broker',
          waitForTrigger: true,
          dialogueId: 'broker-dlg',
        },
      ],
    });

    // 1. Reversible 1 coin <-> 1 token cycle terminates cleanly with finite supply 1/1 (never hangs or inflates)
    const revCycle = auditTownReachability(
      makeAuditProject([merchantRoom], [], {
        startingInventory: ['coin'],
        items: [
          { id: 'coin', name: 'Coin' },
          { id: 'token', name: 'Token' },
        ],
        dialogues: [
          {
            id: 'broker-dlg',
            speakers: ['broker'],
            entryNodeId: 'root',
            nodes: {
              root: {
                id: 'root',
                text: 'Swap freely.',
                choices: [
                  {
                    id: 'buy',
                    text: 'Coin -> Token',
                    nextNodeId: 'root',
                    effects: [
                      {
                        type: 'barter-swap',
                        params: { takeItemId: 'coin', takeCount: 1, giveItemId: 'token', giveCount: 1 },
                      },
                    ],
                  },
                  {
                    id: 'sell',
                    text: 'Token -> Coin',
                    nextNodeId: 'root',
                    effects: [
                      {
                        type: 'barter-swap',
                        params: { takeItemId: 'token', takeCount: 1, giveItemId: 'coin', giveCount: 1 },
                      },
                    ],
                  },
                ],
              },
            },
          },
        ],
      }),
    );
    expect(revCycle.obtainableItems.coin).toBe(1);
    expect(revCycle.obtainableItems.token).toBe(1);

    // 2. Lossy buy/sell pair (2 coin -> 1 ruby, 1 ruby -> 1 coin) never inflates coin supply
    //    and triggers SHARED_CONSUMABLE_CONTENTION when a gate also consumes coin.
    const gatedRoom = makeRoom('r0', 'Exchange', {
      occupants: merchantRoom.occupants,
      interactables: [
        {
          id: 'toll-gate',
          name: 'Toll Gate',
          visualPrompt: 'toll gate',
          distanceHint: 'midground',
          setsFlag: 'gate_paid',
        },
      ],
      neural: {
        causalRules: [],
        bakedSplat: makeDummySplat({
          hotspotAnchors: {
            'toll-gate': {
              position: [0, 1, -2],
              rpgTrigger: { verb: 'use', consumesItems: ['coin'] },
            },
          },
        }),
      },
    });
    const lossyCycle = auditTownReachability(
      makeAuditProject([gatedRoom], [], {
        startingInventory: ['coin', 'coin'],
        items: [
          { id: 'coin', name: 'Coin' },
          { id: 'ruby', name: 'Ruby' },
        ],
        dialogues: [
          {
            id: 'broker-dlg',
            speakers: ['broker'],
            entryNodeId: 'root',
            nodes: {
              root: {
                id: 'root',
                text: 'Two coins for a ruby, one coin back.',
                choices: [
                  {
                    id: 'buy',
                    text: '2 Coin -> 1 Ruby',
                    nextNodeId: 'root',
                    effects: [
                      {
                        type: 'barter-swap',
                        params: { takeItemId: 'coin', takeCount: 2, giveItemId: 'ruby', giveCount: 1 },
                      },
                    ],
                  },
                  {
                    id: 'sell',
                    text: '1 Ruby -> 1 Coin',
                    nextNodeId: 'root',
                    effects: [
                      {
                        type: 'barter-swap',
                        params: { takeItemId: 'ruby', takeCount: 1, giveItemId: 'coin', giveCount: 1 },
                      },
                    ],
                  },
                ],
              },
            },
          },
        ],
      }),
    );
    expect(lossyCycle.obtainableItems.coin).toBe(2);
    expect(lossyCycle.obtainableItems.ruby).toBe(1);
    expect(
      lossyCycle.findings.some(
        (f) => f.code === 'SHARED_CONSUMABLE_CONTENTION' && f.itemId === 'coin',
      ),
    ).toBe(true);

    // 3. Already-owned unique barter offer rejects just like CharterRpgSession (flag never set)
    const ownedUnique = auditTownReachability(
      makeAuditProject([merchantRoom], [], {
        startingInventory: ['coin', 'master-key'],
        items: [
          { id: 'coin', name: 'Coin' },
          { id: 'master-key', name: 'Master Key', unique: true },
        ],
        dialogues: [
          {
            id: 'broker-dlg',
            speakers: ['broker'],
            entryNodeId: 'root',
            nodes: {
              root: {
                id: 'root',
                text: 'Buy my Master Key.',
                choices: [
                  {
                    id: 'buy-key',
                    text: 'Buy Master Key',
                    nextNodeId: 'root',
                    effects: [
                      {
                        type: 'barter-swap',
                        params: { takeItemId: 'coin', takeCount: 1, giveItemId: 'master-key', giveCount: 1 },
                      },
                      { type: 'set-flag', params: { key: 'bought_master_key', value: true } },
                    ],
                  },
                ],
              },
            },
          },
        ],
      }),
    );
    expect(ownedUnique.obtainableFlags).not.toContain('bought_master_key');
  });

  it('[3955f998] produces identical findings and solvability across room/occupant orderings in slain-hostile ablation', () => {
    const mkHostileRoom = (id: string, name: string, occId: string) =>
      makeRoom(id, name, {
        occupants: [
          {
            id: occId,
            name: occId,
            role: 'hostile',
            appearancePrompt: 'guard',
            waitForTrigger: true,
            dialogueId: `dlg-${occId}`,
          },
        ],
      });
    const rA = mkHostileRoom('room-a', 'North', 'hostile-a');
    const rB = mkHostileRoom('room-b', 'South', 'hostile-b');
    const rC = makeRoom('room-c', 'Vault');
    const exits = [
      {
        id: 'e1',
        fromRoomId: 'room-a',
        toRoomId: 'room-b',
        bidirectional: true,
        kind: 'door' as const,
        visualPortalPrompt: 'door',
        transitionLabel: 'South',
      },
      {
        id: 'e2',
        fromRoomId: 'room-b',
        toRoomId: 'room-c',
        bidirectional: true,
        kind: 'door' as const,
        visualPortalPrompt: 'door',
        transitionLabel: 'Vault',
        requiresFlag: 'vault_key',
      },
    ];
    const rpg = {
      items: [],
      dialogues: [
        {
          id: 'dlg-hostile-a',
          speakers: ['hostile-a'],
          entryNodeId: 'root',
          nodes: {
            root: {
              id: 'root',
              text: 'Halt.',
              choices: [
                {
                  id: 'ask',
                  text: 'Ask',
                  nextNodeId: 'root',
                  condition: { type: 'has-flag', params: { key: 'defeated:hostile-a' } },
                  effects: [{ type: 'set-flag', params: { key: 'vault_key', value: true } }],
                },
              ],
            },
          },
        },
        {
          id: 'dlg-hostile-b',
          speakers: ['hostile-b'],
          entryNodeId: 'root',
          nodes: {
            root: {
              id: 'root',
              text: 'Pass.',
            },
          },
        },
      ],
    };
    const fwd = auditTownReachability({
      ...makeAuditProject([rA, rB, rC], exits, rpg),
      startingRoomId: 'room-a',
    });
    const rev = auditTownReachability({
      ...makeAuditProject([rC, rB, rA], exits, rpg),
      startingRoomId: 'room-a',
    });
    expect(rev.solvable).toBe(fwd.solvable);
    expect(rev.findings).toEqual(fwd.findings);
  });
});
