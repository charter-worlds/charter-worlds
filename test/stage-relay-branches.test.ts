// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop

import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import {
  Genie4SdkNotInstalledError,
  attachStageRelay,
  isGenie4SdkInstalled,
  type Genie4ClientFactory,
  type Genie4UpstreamSession,
  type StageRelayHandle,
} from '../src/server/stage-relay.js';
import { ProjectStore } from '../src/server/project-store.js';
import { createStarterTownProject } from '../src/shared/schema.js';
import {
  STAGE_BIN_JPEG,
  STAGE_BIN_PCM16,
  type ServerStageMessage,
} from '../src/shared/stage-protocol.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'fixtures/chapel-threshold.json');

interface RelayHarness {
  server: Server;
  relay: StageRelayHandle;
  store: ProjectStore;
  port: number;
  wsUrl: string;
  csrfToken: string;
  activeRescuePath: string;
  ledgerPath: string;
  worldsDir: string;
}

describe('stage-relay.ts — protocol, worker, Genie 4 setup/error & lifecycle branch coverage', () => {
  const tempDirs: string[] = [];
  const harnesses: RelayHarness[] = [];
  const mockWorkers: WebSocketServer[] = [];
  const openClients: WebSocket[] = [];
  const origApiKey = process.env.GEMINI_API_KEY;

  async function createHarness(opts?: {
    genie4ClientFactory?: Genie4ClientFactory;
    genie4SdkLoader?: Parameters<typeof attachStageRelay>[0]['genie4SdkLoader'];
    defaultOpenSourceWorkerUrl?: string;
    genie4ImpulseIntervalMs?: number;
    genie4CompleteWaitMs?: number;
    genie4MaxCutoffFrames?: number;
  }): Promise<RelayHarness> {
    const dir = mkdtempSync(join(tmpdir(), 'cw-relay-br-'));
    tempDirs.push(dir);
    const worldsDir = join(dir, 'worlds');
    const store = new ProjectStore({
      worldsDir,
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
    });
    store.saveProject(createStarterTownProject());
    const csrfToken = 'test-csrf-token-1234567890';
    const ledgerPath = join(dir, 'spend-ledger.json');
    const activeRescuePath = join(dir, 'active-genie4-session.json');

    const server = createServer((_req, res) => {
      res.statusCode = 404;
      res.end();
    });
    const relay = attachStageRelay({
      server,
      store,
      csrfToken,
      ledgerPath,
      activeRescuePath,
      genie4CompleteWaitMs: opts?.genie4CompleteWaitMs ?? 20,
      genie4ImpulseIntervalMs: opts?.genie4ImpulseIntervalMs ?? 5,
      ...opts,
    });

    await new Promise<void>((resolveListen) => {
      server.listen(0, '127.0.0.1', () => resolveListen());
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const h: RelayHarness = {
      server,
      relay,
      store,
      port,
      wsUrl: `ws://127.0.0.1:${port}/api/stage?token=${csrfToken}`,
      csrfToken,
      activeRescuePath,
      ledgerPath,
      worldsDir,
    };
    harnesses.push(h);
    return h;
  }

  async function connectClient(
    url: string,
    headers?: Record<string, string>,
  ): Promise<{
    ws: WebSocket;
    jsonMsgs: ServerStageMessage[];
    binaryFrames: Buffer[];
    waitFor: <T extends ServerStageMessage['type']>(
      type: T,
      predicate?: (m: Extract<ServerStageMessage, { type: T }>) => boolean,
      timeoutMs?: number,
    ) => Promise<Extract<ServerStageMessage, { type: T }>>;
  }> {
    const jsonMsgs: ServerStageMessage[] = [];
    const binaryFrames: Buffer[] = [];
    const ws = new WebSocket(url, { headers });
    openClients.push(ws);
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        binaryFrames.push(Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer));
      } else {
        jsonMsgs.push(JSON.parse(data.toString('utf8')) as ServerStageMessage);
      }
    });
    await new Promise<void>((res, rej) => {
      ws.once('open', () => res());
      ws.once('error', rej);
    });
    const waitFor = async <T extends ServerStageMessage['type']>(
      type: T,
      predicate?: (m: Extract<ServerStageMessage, { type: T }>) => boolean,
      timeoutMs = 4000,
    ): Promise<Extract<ServerStageMessage, { type: T }>> => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const found = jsonMsgs.find(
          (m) => m.type === type && (!predicate || predicate(m as Extract<ServerStageMessage, { type: T }>)),
        );
        if (found) return found as Extract<ServerStageMessage, { type: T }>;
        await new Promise((r) => setTimeout(r, 15));
      }
      throw new Error(`Timed out waiting for "${type}". Got: ${jsonMsgs.map((m) => m.type).join(', ')}`);
    };
    return { ws, jsonMsgs, binaryFrames, waitFor };
  }

  afterEach(async () => {
    if (origApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = origApiKey;

    while (openClients.length > 0) {
      const c = openClients.pop()!;
      try {
        c.terminate();
      } catch {
        // ignore
      }
    }
    while (mockWorkers.length > 0) {
      const wss = mockWorkers.pop()!;
      for (const c of wss.clients) c.terminate();
      await new Promise<void>((res) => wss.close(() => res()));
    }
    while (harnesses.length > 0) {
      const h = harnesses.pop()!;
      await h.relay.close();
      await new Promise<void>((res) => h.server.close(() => res()));
    }
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('covers upgrade origin/path checks, client message validation, pin slots, stub cooldown, anchor reuse, and relay.close()', async () => {
    expect(typeof isGenie4SdkInstalled()).toBe('boolean');
    const h = await createHarness();

    // Reject non-loopback Origin and malformed Origin
    for (const badOrigin of ['https://evil.example.com', 'not-a-valid-url']) {
      const status = await new Promise<number>((res) => {
        const ws = new WebSocket(h.wsUrl, { headers: { origin: badOrigin } });
        ws.once('unexpected-response', (_req, r) => res(r.statusCode ?? 0));
        ws.once('error', () => {});
      });
      expect(status).toBe(403);
    }

    // Allow loopback Origin (localhost)
    const client = await connectClient(h.wsUrl, { origin: 'http://localhost:5173' });
    await client.waitFor('stage.hello');

    // Binary message from client is ignored; bad JSON returns BAD_JSON
    client.ws.send(Buffer.from([0x01, 0x02]));
    client.ws.send('{invalid-json');
    await client.waitFor('stage.error', (m) => m.code === 'BAD_JSON');

    // Invalid controls -> INVALID_CONTROL
    client.ws.send(JSON.stringify({ type: 'stage.control', control: 123, state: 'down' }));
    await client.waitFor('stage.error', (m) => m.code === 'INVALID_CONTROL');
    client.ws.send(JSON.stringify({ type: 'stage.control', control: 'move_forward', state: 'hold' }));
    // Valid control with no active session -> silent no-op
    client.ws.send(JSON.stringify({ type: 'stage.control', control: 'move_forward', state: 'down' }));

    // Impulse while frozen -> deterministic ack (burstTotal: 1)
    client.ws.send(JSON.stringify({ type: 'stage.impulse', kind: 'environment', text: 'Rain starts' }));
    const frozenAck = await client.waitFor('stage.impulse_ack', (m) => m.burstTotal === 1);
    expect(frozenAck.accepted).toBe(true);

    // Invalid pin slots -> INVALID_SLOT (non-string, empty entry:, empty variant:, unknown)
    for (const slot of [42, 'entry:', 'variant:', 'unknown-slot']) {
      client.ws.send(JSON.stringify({ type: 'stage.pin_frame', slot }));
    }
    await client.waitFor('stage.error', (m) => m.code === 'INVALID_SLOT');

    // Valid pin slot with no frame yet -> NO_FRAME_AVAILABLE
    client.ws.send(JSON.stringify({ type: 'stage.pin_frame', slot: 'architectural' }));
    await client.waitFor('stage.error', (m) => m.code === 'NO_FRAME_AVAILABLE');

    // Start stub session in market-square, exercise sendControl, impulse + cooldown, pin slots (architectural, entry:, variant:)
    client.ws.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'harbor-crossing',
        roomId: 'market-square',
        backendId: 'stub',
        burstDurationSec: 10,
        freshEntry: true,
        useAnchor: false,
        ttffMode: 'dev',
      }),
    );
    await client.waitFor('stage.live');

    client.ws.send(JSON.stringify({ type: 'stage.control', control: 'move_forward', state: 'down' }));
    client.ws.send(JSON.stringify({ type: 'stage.impulse', kind: 'interaction', text: 'Ring bell' }));
    await client.waitFor('stage.impulse_ack', (m) => m.accepted === true && m.burstTotal === 10);

    // Second immediate impulse hits 2000ms cooldown
    client.ws.send(JSON.stringify({ type: 'stage.impulse', kind: 'interaction', text: 'Ring again' }));
    const cooled = await client.waitFor('stage.impulse_ack', (m) => m.accepted === false);
    expect(cooled.reason).toBe('cooldown_active');

    // Pin architectural, entry:<id>, and variant:<key>
    client.ws.send(JSON.stringify({ type: 'stage.pin_frame', slot: 'architectural' }));
    await client.waitFor('stage.pinned', (m) => m.slot === 'architectural');
    client.ws.send(JSON.stringify({ type: 'stage.pin_frame', slot: 'entry:dock-gate' }));
    await client.waitFor('stage.pinned', (m) => m.slot === 'entry:dock-gate');
    client.ws.send(JSON.stringify({ type: 'stage.pin_frame', slot: 'variant:dusk' }));
    await client.waitFor('stage.pinned', (m) => m.slot === 'variant:dusk');

    // Start a new stub session on same client with useAnchor: true (triggers teardownOwned('room_exit') + anchor resolution)
    const liveCountBefore = client.jsonMsgs.filter((m) => m.type === 'stage.live').length;
    client.ws.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'harbor-crossing',
        roomId: 'market-square',
        backendId: 'stub',
        burstDurationSec: 10,
        freshEntry: true,
        useAnchor: true,
        ttffMode: 'dev',
      }),
    );
    await client.waitFor('stage.frozen');
    await new Promise<void>((res, rej) => {
      const start = Date.now();
      const iv = setInterval(() => {
        if (client.jsonMsgs.filter((m) => m.type === 'stage.live').length > liveCountBefore) {
          clearInterval(iv);
          res();
        } else if (Date.now() - start > 4000) {
          clearInterval(iv);
          rej(new Error('Timed out waiting for second stage.live'));
        }
      }, 20);
    });

    // Freeze without explicit reason -> defaults to 'user_freeze'
    client.ws.send(JSON.stringify({ type: 'stage.freeze' }));
    await client.waitFor('stage.frozen', (m) => m.receipt.terminationReason === 'user_freeze');

    // Delete project and try to pin cached frame -> NO_FRAME_AVAILABLE
    const projDir = join(h.worldsDir, 'harbor-crossing');
    rmSync(projDir, { recursive: true, force: true });
    const noFrameBefore = client.jsonMsgs.filter((m) => m.type === 'stage.error' && m.code === 'NO_FRAME_AVAILABLE').length;
    client.ws.send(JSON.stringify({ type: 'stage.pin_frame', slot: 'canonical' }));
    await new Promise<void>((res) => setTimeout(res, 100));
    expect(
      client.jsonMsgs.filter((m) => m.type === 'stage.error' && m.code === 'NO_FRAME_AVAILABLE').length,
    ).toBeGreaterThan(noFrameBefore);
  });

  it('covers rescueOrphanedGenie4Sessions edge cases (no key, missing interactionId, invalid JSON, no sessionId)', async () => {
    const h = await createHarness({
      genie4ClientFactory: {
        async createInteraction() {
          return { id: 'interactions/x' };
        },
        async connectInteraction(_key, _id): Promise<Genie4UpstreamSession> {
          return {
            async send() {},
            async complete() {},
            detach() {},
            async *receive() {
              yield { event_type: 'interaction.completed' };
            },
          };
        },
      },
    });

    // 1. Orphan exists, no GEMINI_API_KEY -> returns 0, health reports orphanedRescuePending
    delete process.env.GEMINI_API_KEY;
    writeFileSync(h.activeRescuePath, JSON.stringify({ interactionId: 'interactions/o1' }), 'utf8');
    expect(await h.relay.rescueOrphanedGenie4Sessions()).toBe(0);
    expect(h.relay.getHealthSnapshot().orphanedRescuePending).toBe(true);

    // 2. With key, orphan missing interactionId -> cleans up and returns 0
    process.env.GEMINI_API_KEY = 'test-key';
    writeFileSync(h.activeRescuePath, JSON.stringify({ sessionId: 'no-id' }), 'utf8');
    expect(await h.relay.rescueOrphanedGenie4Sessions()).toBe(0);

    // 3. With key, malformed JSON -> catches and returns 0
    writeFileSync(h.activeRescuePath, '{bad json', 'utf8');
    expect(await h.relay.rescueOrphanedGenie4Sessions()).toBe(0);

    // 4. With key, valid interactionId without sessionId -> completes and returns 1
    writeFileSync(h.activeRescuePath, JSON.stringify({ interactionId: 'interactions/no-sess' }), 'utf8');
    expect(await h.relay.rescueOrphanedGenie4Sessions()).toBe(1);
    expect(h.relay.getHealthSnapshot().startupRescuedCount).toBe(1);
  });

  it('covers probeOpenSourceWorker timeout/close/binary-ignore and worker streaming PCM/error/cooldown/EOF', async () => {
    // 1. Silent worker that ignores binary/non-JSON then closes without worker.hello
    const closingWorker = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    mockWorkers.push(closingWorker);
    closingWorker.on('connection', (ws) => {
      ws.send(Buffer.from([0x01, 0x02]));
      ws.send('not-json');
      ws.close();
    });
    await new Promise<void>((res) => closingWorker.once('listening', () => res()));
    const closePort = (closingWorker.address() as { port: number }).port;

    // 2. Hanging worker that never sends worker.hello (triggers 350ms probe timeout)
    const hangWorker = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    mockWorkers.push(hangWorker);
    await new Promise<void>((res) => hangWorker.once('listening', () => res()));
    const hangPort = (hangWorker.address() as { port: number }).port;

    // 3. Full worker that sends PCM, short 1-byte binary, malformed JSON, worker.error without message, and closes
    const liveWorker = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    mockWorkers.push(liveWorker);
    liveWorker.on('connection', (ws) => {
      ws.send(
        JSON.stringify({
          type: 'worker.hello',
          modelId: 'iris-5b',
          nativeWidth: 640,
          nativeHeight: 360,
          targetFps: 20,
          gpuName: 'Test GPU',
          capabilities: { supportsMidSessionTextSteering: true },
        }),
      );
      ws.on('message', (raw) => {
        const parsed = JSON.parse(raw.toString('utf8')) as { event_type?: string };
        if (parsed.event_type === 'world_setup') {
          ws.send(Buffer.from([0x01])); // < 2 bytes -> ignored
          ws.send(Buffer.concat([Buffer.from([STAGE_BIN_JPEG]), Buffer.from([0xff, 0xd8, 0xff, 0xd9])]));
          ws.send(Buffer.concat([Buffer.from([STAGE_BIN_PCM16]), Buffer.alloc(64)]));
          ws.send('not-json-from-worker');
          ws.send(JSON.stringify({ type: 'worker.error' })); // default error message
        }
      });
    });
    await new Promise<void>((res) => liveWorker.once('listening', () => res()));
    const livePort = (liveWorker.address() as { port: number }).port;

    const h = await createHarness({ defaultOpenSourceWorkerUrl: `ws://127.0.0.1:${hangPort}` });

    // Probe closing worker
    const resClose = await h.relay.probeOpenSourceWorker(`ws://127.0.0.1:${closePort}`);
    expect(resClose.online).toBe(false);
    expect(resClose.error).toContain('closed before emitting worker.hello');

    // Probe hanging worker via defaultWorkerUrl
    const resTimeout = await h.relay.probeOpenSourceWorker();
    expect(resTimeout.online).toBe(false);
    expect(resTimeout.error).toContain('Timed out');

    // Connect client and stream from liveWorker
    const client = await connectClient(h.wsUrl);
    await client.waitFor('stage.hello');

    client.ws.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'harbor-crossing',
        roomId: 'market-square',
        backendId: 'open-source-ws',
        workerUrl: `ws://127.0.0.1:${livePort}`,
        burstDurationSec: 15,
        freshEntry: true,
        useAnchor: false,
      }),
    );
    await client.waitFor('stage.live');
    await client.waitFor('stage.error', (m) => m.code === 'WORKER_ERROR');

    // Probe while open-source-ws is active -> returns busy: true from RAM
    const busyProbe = await h.relay.probeOpenSourceWorker(`ws://127.0.0.1:${livePort}`);
    expect(busyProbe.online).toBe(true);
    expect(busyProbe.busy).toBe(true);

    // Impulse accepted then cooldown_active
    client.ws.send(JSON.stringify({ type: 'stage.impulse', kind: 'environment', text: 'Fog rolls in' }));
    await client.waitFor('stage.impulse_ack', (m) => m.accepted === true);
    client.ws.send(JSON.stringify({ type: 'stage.impulse', kind: 'environment', text: 'More fog' }));
    const cooled = await client.waitFor('stage.impulse_ack', (m) => m.accepted === false);
    expect(cooled.reason).toBe('cooldown_active');

    // Close worker sockets -> triggers provider_eof
    for (const c of liveWorker.clients) c.close();
    const frozen = await client.waitFor('stage.frozen');
    expect(frozen.receipt.terminationReason).toBe('provider_eof');
  });

  it('covers Genie 4 SDK loader errors, setup disconnect rescue, stream errors, controls, and provider_eof', async () => {
    process.env.GEMINI_API_KEY = 'test-genie-key';

    // 1. Default factory with SDK loader throwing Genie4SdkNotInstalledError
    const hSdkMissing = await createHarness({
      genie4SdkLoader: async () => {
        throw new Genie4SdkNotInstalledError();
      },
    });
    const c1 = await connectClient(hSdkMissing.wsUrl);
    await c1.waitFor('stage.hello');
    c1.ws.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'harbor-crossing',
        roomId: 'market-square',
        backendId: 'genie-4-cloud',
        burstDurationSec: 10,
        freshEntry: true,
        useAnchor: false,
        confirmPaidSpend: true,
      }),
    );
    await c1.waitFor('stage.error', (m) => m.code === 'GENIE_SDK_NOT_INSTALLED');

    // 2. Default factory with SDK whose interactions.create returns no id -> cleanupFailedSetup
    const hNoId = await createHarness({
      genie4SdkLoader: async () => ({
        GoogleGenAI: class {
          interactions = {
            create: async () => ({}),
            connect: async () => ({}),
          };
        },
      }),
    });
    const c2 = await connectClient(hNoId.wsUrl);
    await c2.waitFor('stage.hello');
    c2.ws.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'harbor-crossing',
        roomId: 'market-square',
        backendId: 'genie-4-cloud',
        burstDurationSec: 10,
        freshEntry: true,
        useAnchor: false,
        confirmPaidSpend: true,
      }),
    );
    await c2.waitFor('stage.error', (m) => m.code === 'STAGE_ERROR');

    // 3. Client disconnects during createInteraction -> cleanupFailedSetup(..., attemptRescueConnect=true)
    let rescueConnected = false;
    let createGate!: () => void;
    const hDiscCreate = await createHarness({
      genie4ClientFactory: {
        async createInteraction() {
          await new Promise<void>((r) => {
            createGate = r;
          });
          return { id: 'interactions/disc-1' };
        },
        async connectInteraction(): Promise<Genie4UpstreamSession> {
          rescueConnected = true;
          return {
            async send() {},
            async complete() {},
            detach() {},
            async *receive() {},
          };
        },
      },
    });
    const c3 = await connectClient(hDiscCreate.wsUrl);
    await c3.waitFor('stage.hello');
    c3.ws.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'harbor-crossing',
        roomId: 'market-square',
        backendId: 'genie-4-cloud',
        burstDurationSec: 10,
        freshEntry: true,
        useAnchor: false,
        confirmPaidSpend: true,
      }),
    );
    await c3.waitFor('stage.warming_up');
    c3.ws.close();
    await new Promise((r) => setTimeout(r, 40));
    createGate();
    await new Promise((r) => setTimeout(r, 80));
    expect(rescueConnected).toBe(true);

    // 4. Stream throws error + control down/up + impulse cooldown + provider_eof
    const sentUpstream: Array<Record<string, unknown>> = [];
    let throwOnReceive = true;
    const hStream = await createHarness({
      genie4ClientFactory: {
        async createInteraction() {
          return { id: 'interactions/stream-1' };
        },
        async connectInteraction(): Promise<Genie4UpstreamSession> {
          return {
            async send(p) {
              sentUpstream.push(p);
            },
            async complete() {},
            detach() {},
            async *receive() {
              yield {
                event_type: 'step.delta',
                delta: { type: 'video', data: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64') },
              };
              await new Promise((r) => setTimeout(r, 60));
              if (throwOnReceive) {
                throw new Error('upstream dropped');
              }
              yield { event_type: 'interaction.completed' };
            },
          };
        },
      },
    });
    const c4 = await connectClient(hStream.wsUrl);
    await c4.waitFor('stage.hello');
    c4.ws.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'harbor-crossing',
        roomId: 'market-square',
        backendId: 'genie-4-cloud',
        burstDurationSec: 10,
        freshEntry: true,
        useAnchor: false,
        confirmPaidSpend: true,
      }),
    );
    await c4.waitFor('stage.live');
    c4.ws.send(JSON.stringify({ type: 'stage.control', control: 'move_forward', state: 'down' }));
    c4.ws.send(JSON.stringify({ type: 'stage.control', control: 'move_forward', state: 'up' }));
    c4.ws.send(JSON.stringify({ type: 'stage.impulse', kind: 'environment', text: 'Wind' }));
    c4.ws.send(JSON.stringify({ type: 'stage.impulse', kind: 'environment', text: 'Wind 2' }));
    await c4.waitFor('stage.error', (m) => m.code === 'GENIE4_STREAM_CLOSED');
    await c4.waitFor('stage.frozen', (m) => m.receipt.terminationReason === 'error');
    expect(sentUpstream.some((e) => e.action === 'key_down')).toBe(true);
    expect(sentUpstream.some((e) => e.action === 'key_up')).toBe(true);

    // Now test clean provider_eof (without cutoffTriggered)
    throwOnReceive = false;
    c4.ws.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'harbor-crossing',
        roomId: 'market-square',
        backendId: 'genie-4-cloud',
        burstDurationSec: 10,
        freshEntry: true,
        useAnchor: false,
        confirmPaidSpend: true,
      }),
    );
    await c4.waitFor('stage.frozen', (m) => m.receipt.terminationReason === 'provider_eof');

    // Exercise relay.close() while a stub session is actively running
    c4.ws.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'harbor-crossing',
        roomId: 'market-square',
        backendId: 'stub',
        burstDurationSec: 10,
        freshEntry: true,
        useAnchor: false,
        ttffMode: 'dev',
      }),
    );
    await c4.waitFor('stage.live', (m) => m.backendId === 'stub');
    expect(hStream.relay.getHealthSnapshot().active).toBe(true);
    await hStream.relay.close();
    expect(hStream.relay.getHealthSnapshot().active).toBe(false);
  });

  it('covers cancelActiveSession idle/active, Genie 4 connectInteraction disconnect cleanup, and non-steering worker impulse', async () => {
    process.env.GEMINI_API_KEY = 'test-genie-key';

    // 1. Worker with supportsMidSessionTextSteering: false
    const noSteerWorker = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    mockWorkers.push(noSteerWorker);
    noSteerWorker.on('connection', (ws) => {
      ws.send(
        JSON.stringify({
          type: 'worker.hello',
          modelId: 'no-steer-model',
          nativeWidth: 640,
          nativeHeight: 360,
          targetFps: 20,
          gpuName: 'Test GPU',
          capabilities: { supportsMidSessionTextSteering: false },
        }),
      );
    });
    await new Promise<void>((res) => noSteerWorker.once('listening', () => res()));
    const nsPort = (noSteerWorker.address() as { port: number }).port;

    let connectGate!: () => void;
    let upstreamCompleted = false;
    let upstreamDetached = false;
    const h = await createHarness({
      genie4ClientFactory: {
        async createInteraction() {
          return { id: 'interactions/disc-connect' };
        },
        async connectInteraction(): Promise<Genie4UpstreamSession> {
          await new Promise<void>((r) => {
            connectGate = r;
          });
          return {
            async send() {},
            async complete() {
              upstreamCompleted = true;
            },
            detach() {
              upstreamDetached = true;
            },
            async *receive() {},
          };
        },
      },
    });

    // Idle cancelActiveSession returns cancelled: false
    const idleCancel = await h.relay.cancelActiveSession();
    expect(idleCancel.cancelled).toBe(false);

    // Non-steering worker rejects stage.impulse with model_no_mid_session_text, then rapid cancelActiveSession settles it
    const c1 = await connectClient(h.wsUrl);
    await c1.waitFor('stage.hello');
    c1.ws.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'harbor-crossing',
        roomId: 'market-square',
        backendId: 'open-source-ws',
        workerUrl: `ws://127.0.0.1:${nsPort}`,
        burstDurationSec: 10,
        freshEntry: true,
        useAnchor: false,
      }),
    );
    await c1.waitFor('stage.live');
    c1.ws.send(JSON.stringify({ type: 'stage.impulse', kind: 'environment', text: 'Storm' }));
    const rejected = await c1.waitFor('stage.impulse_ack', (m) => m.accepted === false);
    expect(rejected.reason).toBe('model_no_mid_session_text');

    const activeCancel = await h.relay.cancelActiveSession('watchdog_cancel');
    expect(activeCancel.cancelled).toBe(true);
    expect(activeCancel.backendId).toBe('open-source-ws');

    // Client disconnects during connectInteraction -> cleanupFailedSetup calls upstream.complete() & detach()
    const c2 = await connectClient(h.wsUrl);
    await c2.waitFor('stage.hello');
    c2.ws.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'harbor-crossing',
        roomId: 'market-square',
        backendId: 'genie-4-cloud',
        burstDurationSec: 10,
        freshEntry: true,
        useAnchor: false,
        confirmPaidSpend: true,
      }),
    );
    await c2.waitFor('stage.warming_up');
    await new Promise((r) => setTimeout(r, 25));
    c2.ws.close();
    await new Promise((r) => setTimeout(r, 30));
    connectGate();
    await new Promise((r) => setTimeout(r, 60));
    expect(upstreamCompleted).toBe(true);
    expect(upstreamDetached).toBe(true);
  });
});
