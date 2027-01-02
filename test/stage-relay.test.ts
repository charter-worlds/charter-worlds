// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import {
  GENIE_SDK_INSTALL_MESSAGE,
  Genie4SdkNotInstalledError,
  attachStageRelay,
  type Genie4ClientFactory,
  type Genie4UpstreamSession,
} from '../src/server/stage-relay.js';
import { SpendGuard } from '../src/server/spend-guard.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import { encodeAnchorJpeg, generateSyntheticRoomImage } from '../src/server/anchor-codec.js';
import { ART_STYLE_PRESETS } from '../src/shared/art-presets.js';
import { compileRoomSeed, lintWorldSeed } from '../src/shared/prompt-compiler.js';
import {
  ANCHOR_MAX_BYTES,
  BakedSplatRefSchema,
  createStarterTownProject,
} from '../src/shared/schema.js';
import {
  STAGE_BIN_JPEG,
  STAGE_BIN_PCM16,
  type ServerStageMessage,
} from '../src/shared/stage-protocol.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'fixtures/chapel-threshold.json');

const tempDirs: string[] = [];
const runningServers: StudioServerInstance[] = [];
const mockWorkers: WebSocketServer[] = [];

function createTempPaths() {
  const dir = mkdtempSync(join(tmpdir(), 'charter-ws-relay-'));
  tempDirs.push(dir);
  return {
    worldsDir: join(dir, 'worlds'),
    ledgerPath: join(dir, 'spend-ledger.json'),
    activeRescuePath: join(dir, 'active-genie4-session.json'),
  };
}

afterEach(async () => {
  while (mockWorkers.length > 0) {
    const wss = mockWorkers.pop()!;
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

describe('Track A Unified Binary WS Stage Relay (Stub + Open-Source Worker + Art Presets)', () => {
  it('rejects WebSocket upgrade without valid CSRF token and streams binary 0x01 JPEGs in Stub mode', async () => {
    const paths = createTempPaths();
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      ...paths,
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
    });
    runningServers.push(srv);

    const wsBase = srv.url.replace('http://', 'ws://');

    // 1. Bad token -> rejected before open
    const badStatus = await new Promise<number>((resolveStatus) => {
      const ws = new WebSocket(`${wsBase}/api/stage?token=wrong-token`);
      ws.once('unexpected-response', (_req, res) => resolveStatus(res.statusCode ?? 0));
      ws.once('error', () => {});
    });
    expect(badStatus).toBe(403);

    // 2. Valid token -> receives stage.hello, streams binary 0x01 JPEGs, pins frame <=44 KB, freezes cleanly
    const jsonMsgs: ServerStageMessage[] = [];
    const binaryFrames: Buffer[] = [];
    const ws = new WebSocket(`${wsBase}/api/stage?token=${encodeURIComponent(srv.csrfToken)}`);
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        binaryFrames.push(Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer));
      } else {
        jsonMsgs.push(JSON.parse(data.toString('utf8')) as ServerStageMessage);
      }
    });

    await new Promise<void>((resolveOpen, rejectOpen) => {
      ws.once('open', () => resolveOpen());
      ws.once('error', rejectOpen);
    });

    const waitForType = async <T extends ServerStageMessage['type']>(
      type: T,
      timeoutMs = 5000,
    ): Promise<Extract<ServerStageMessage, { type: T }>> => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const found = jsonMsgs.find((m) => m.type === type);
        if (found) return found as Extract<ServerStageMessage, { type: T }>;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error(`Timed out waiting for WS message "${type}". Got: ${jsonMsgs.map((m) => m.type).join(', ')}`);
    };

    const hello = await waitForType('stage.hello');
    expect(hello.availableBackends.map((b) => b.id)).toEqual([
      'stub',
      'open-source-ws',
      'baked-splat-3d',
      'genie-4-cloud',
    ]);

    // Refuse Genie 4 without explicit confirmPaidSpend
    ws.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'harbor-crossing',
        roomId: 'market-square',
        backendId: 'genie-4-cloud',
        burstDurationSec: 15,
        freshEntry: true,
        useAnchor: false,
        confirmPaidSpend: false,
      }),
    );
    const errMsg = await waitForType('stage.error');
    expect(['PAID_SPEND_UNCONFIRMED', 'GENIE4_NO_KEY']).toContain(errMsg.code);

    // Start $0 Stub binary WS burst
    ws.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'harbor-crossing',
        roomId: 'market-square',
        backendId: 'stub',
        burstDurationSec: 15,
        freshEntry: true,
        useAnchor: false,
        ttffMode: 'dev',
      }),
    );

    const live = await waitForType('stage.live');
    expect(live.backendId).toBe('stub');
    expect(live.estimatedCostPerSecUsd).toBe(0);

    // Wait for at least 2 binary 0x01 JPEG frames
    const waitStart = Date.now();
    while (binaryFrames.length < 2 && Date.now() - waitStart < 3000) {
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(binaryFrames.length).toBeGreaterThanOrEqual(2);
    expect(binaryFrames[0]![0]).toBe(STAGE_BIN_JPEG);
    // Verify real JPEG magic bytes FF D8
    expect(binaryFrames[0]![1]).toBe(0xff);
    expect(binaryFrames[0]![2]).toBe(0xd8);

    // Fire impulse & verify cooldown
    ws.send(
      JSON.stringify({
        type: 'stage.impulse',
        kind: 'interaction',
        speaker: 'Brazier',
        text: 'The brazier flares brightly.',
      }),
    );
    const ack = await waitForType('stage.impulse_ack');
    expect(ack.accepted).toBe(true);
    expect(ack.burstTotal).toBe(10);

    // Lossless server-side RAM frame pin <= 44,000 B
    ws.send(JSON.stringify({ type: 'stage.pin_frame', slot: 'canonical' }));
    const pinned = await waitForType('stage.pinned');
    expect(pinned.anchorRef.byteLength).toBeLessThanOrEqual(ANCHOR_MAX_BYTES);
    expect(pinned.anchorRef.width).toBe(1280);
    expect(pinned.anchorRef.height).toBe(720);

    // Freeze cleanly
    ws.send(JSON.stringify({ type: 'stage.freeze', reason: 'user_freeze' }));
    const frozen = await waitForType('stage.frozen');
    expect(frozen.receipt.estimatedCostUsd).toBe(0);
    expect(frozen.receipt.framesEmitted).toBeGreaterThanOrEqual(2);

    ws.close();
  });

  it('bridges an upstream Open-Source WS Worker (worker.hello + 4-frame VAE burst pacing + controls + worker.stop)', async () => {
    const paths = createTempPaths();
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      ...paths,
    });
    runningServers.push(srv);

    // Spin up a real upstream loopback WebSocket server mimicking a Zing-0.5 worker (832x480 @ 24fps)
    const workerReceived: Array<Record<string, unknown>> = [];
    const sample832 = await sharp(await generateSyntheticRoomImage(9, 832, 480))
      .jpeg({ quality: 75 })
      .toBuffer();

    const workerWss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    mockWorkers.push(workerWss);
    await new Promise<void>((res) => workerWss.once('listening', () => res()));
    const workerAddr = workerWss.address();
    const workerPort = typeof workerAddr === 'object' && workerAddr ? workerAddr.port : 0;

    workerWss.on('connection', (w) => {
      w.send(
        JSON.stringify({
          type: 'worker.hello',
          modelId: 'zing-0.5',
          nativeWidth: 832,
          nativeHeight: 480,
          targetFps: 24,
          gpuName: 'Colab A100-40GB (Mock)',
          capabilities: {
            requiresSeedImage: false,
            supportsMidSessionTextSteering: true,
            nativeAudioOutput: false,
          },
        }),
      );
      w.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
        workerReceived.push(msg);
        if (msg.event_type === 'world_setup') {
          // Simulate a 4-frame VAE chunk burst emitted back-to-back in <2 ms
          const bin = Buffer.concat([Buffer.from([STAGE_BIN_JPEG]), sample832]);
          for (let i = 0; i < 4; i++) w.send(bin);
        }
      });
    });

    const wsBase = srv.url.replace('http://', 'ws://');
    const client = new WebSocket(`${wsBase}/api/stage?token=${encodeURIComponent(srv.csrfToken)}`);
    const msgs: ServerStageMessage[] = [];
    const frames: Buffer[] = [];
    client.on('message', (d, isBin) => {
      if (isBin) frames.push(Buffer.isBuffer(d) ? d : Buffer.from(d as ArrayBuffer));
      else msgs.push(JSON.parse(d.toString('utf8')) as ServerStageMessage);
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
        workerUrl: `ws://127.0.0.1:${workerPort}`,
        burstDurationSec: 30,
        freshEntry: true,
        useAnchor: false,
      }),
    );

    const start = Date.now();
    while ((!msgs.some((m) => m.type === 'stage.live') || frames.length < 3) && Date.now() - start < 4000) {
      await new Promise((r) => setTimeout(r, 25));
    }

    const live = msgs.find((m) => m.type === 'stage.live') as Extract<ServerStageMessage, { type: 'stage.live' }> | undefined;
    expect(live).toBeDefined();
    expect(live!.modelId).toBe('zing-0.5');
    expect(live!.nativeWidth).toBe(832);
    expect(live!.nativeHeight).toBe(480);
    expect(live!.capabilities.nativeAudioOutput).toBe(false);
    expect(frames.length).toBeGreaterThanOrEqual(3);
    expect(frames[0]![0]).toBe(STAGE_BIN_JPEG);

    // Send WASD control + mid-stream text impulse -> forwarded to worker
    client.send(JSON.stringify({ type: 'stage.control', control: 'move_forward', state: 'down' }));
    client.send(
      JSON.stringify({
        type: 'stage.impulse',
        kind: 'environment',
        text: 'Warm sparks rise from the iron brazier',
      }),
    );
    await new Promise((r) => setTimeout(r, 80));
    expect(workerReceived.some((m) => m.event_type === 'user_action' && m.input === 'key_w')).toBe(true);
    expect(workerReceived.some((m) => m.event_type === 'input')).toBe(true);

    // Freeze sends worker.stop cleanly
    client.send(JSON.stringify({ type: 'stage.freeze', reason: 'user_freeze' }));
    await new Promise((r) => setTimeout(r, 100));
    expect(workerReceived.some((m) => m.type === 'worker.stop')).toBe(true);
    client.close();
  });

  it('validates all curated Open-Weight Art Presets (lint-clean) and enriched bakedSplat schema', async () => {
    const town = createStarterTownProject('Preset Test Town');
    for (const preset of ART_STYLE_PRESETS) {
      const styled = {
        ...town,
        artPresetId: preset.id,
        artDirectionPrompt: preset.artDirectionPrompt,
        tones: [...preset.tones],
      };
      const seed = compileRoomSeed(styled, 'market-square');
      const lint = lintWorldSeed(seed);
      expect(lint.ok, `Preset ${preset.id} failed lint: ${JSON.stringify(lint.issues)}`).toBe(true);
    }

    const anchor = await encodeAnchorJpeg(await generateSyntheticRoomImage(3), ANCHOR_MAX_BYTES);
    const splat = BakedSplatRefSchema.parse({
      relativePath: 'splats/chapel-nave.spz',
      format: 'spz',
      byteLength: 5_400_000,
      sha256: anchor.sha256,
      gaussianCount: 420_000,
      spawnPose: {
        position: [0, 1.6, 0],
        yawDeg: 0,
        moveRadiusMeters: 2.5,
      },
      provenance: {
        generatorId: 'flashworld',
        sourceAnchorSha256: anchor.sha256,
        bakedAt: new Date().toISOString(),
      },
    });
    expect(splat.format).toBe('spz');
    expect(splat.spawnPose?.moveRadiusMeters).toBe(2.5);
  });

  it('exercises full Genie 4 WS stream, PCM audio, 10x impulse, auto-cutoff, error handling, and crash-rescue over real 127.0.0.1 sockets', async () => {
    const sampleJpeg = (await encodeAnchorJpeg(await generateSyntheticRoomImage(11, 640, 360), ANCHOR_MAX_BYTES)).buffer;
    const samplePcm = Buffer.alloc(320, 0x20);
    const genieServerEvents: Array<Record<string, unknown>> = [];
    let mode: 'normal' | 'error' | 'rescue' = 'normal';

    // Real 127.0.0.1 WebSocket server speaking the Genie 4 Interactions WS protocol
    const genieWss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    mockWorkers.push(genieWss);
    await new Promise<void>((res) => genieWss.once('listening', () => res()));
    const geniePort = (genieWss.address() as { port: number }).port;

    genieWss.on('connection', (sock) => {
      sock.on('message', (raw) => {
        const parsed = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
        genieServerEvents.push(parsed);
        if (parsed.event_type === 'world_setup') {
          if (mode === 'error') {
            sock.send(
              JSON.stringify({
                event_type: 'interaction.error',
                error: { message: 'Safety filter triggered in mock' },
              }),
            );
            return;
          }
          // Emit 3 video frames + 1 audio chunk
          for (let i = 0; i < 3; i++) {
            sock.send(
              JSON.stringify({
                event_type: 'step.delta',
                delta: { type: 'video', data: sampleJpeg.toString('base64') },
              }),
            );
          }
          sock.send(
            JSON.stringify({
              event_type: 'step.delta',
              delta: { type: 'audio', data: samplePcm.toString('base64') },
            }),
          );
        } else if (parsed.event_type === 'interaction.complete') {
          sock.send(
            JSON.stringify({
              event_type: 'interaction.completed',
              interaction: {
                usage: {
                  total_output_tokens: 720,
                  total_input_tokens: 200,
                },
              },
            }),
          );
          sock.close();
        }
      });
    });

    const createLoopbackGenie4Factory = (): Genie4ClientFactory => {
      let counter = 0;
      return {
        async createInteraction() {
          counter += 1;
          return { id: `interactions/loopback-${counter}` };
        },
        async connectInteraction(_apiKey, _interactionId): Promise<Genie4UpstreamSession> {
          const ws = new WebSocket(`ws://127.0.0.1:${geniePort}`);
          const queue: Record<string, unknown>[] = [];
          let closed = false;
          let waiter: (() => void) | null = null;
          const wake = () => {
            if (waiter) {
              const fn = waiter;
              waiter = null;
              fn();
            }
          };
          ws.on('message', (d) => {
            queue.push(JSON.parse(d.toString('utf8')) as Record<string, unknown>);
            wake();
          });
          ws.on('close', () => {
            closed = true;
            wake();
          });
          await new Promise<void>((res, rej) => {
            ws.once('open', () => res());
            ws.once('error', rej);
          });
          return {
            async send(payload) {
              if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
            },
            async complete() {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ event_type: 'interaction.complete' }));
              }
            },
            detach() {
              if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
                ws.close();
              }
            },
            async *receive() {
              while (!closed || queue.length > 0) {
                if (queue.length > 0) {
                  yield queue.shift()!;
                } else {
                  await new Promise<void>((r) => {
                    waiter = r;
                  });
                }
              }
            },
          };
        },
      };
    };

    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'sentinel-loopback-genie4-test-key';
    try {
      const paths = createTempPaths();
      // Pre-seed an orphaned Genie 4 rescue record + reserved spend ledger entry before server boot!
      const preGuard = new SpendGuard({
        ledgerPath: paths.ledgerPath,
        maxCumulativeSpendUsd: 18,
        maxSessionCostUsd: 5,
        maxBurstSeconds: 30,
        dailyRpdLimit: 50,
      });
      preGuard.reserveSession({
        sessionId: 'orphan-sess-1',
        providerId: 'genie-4',
        roomId: 'market-square',
        plannedBurstSec: 10,
        costPerSecUsd: 0.1008,
      });
      writeFileSync(
        paths.activeRescuePath,
        JSON.stringify({ sessionId: 'orphan-sess-1', interactionId: 'interactions/orphan-1' }),
        'utf8',
      );

      mode = 'rescue';
      const srv = await createStudioServer({
        host: '127.0.0.1',
        port: 0,
        ...paths,
        genie4ClientFactory: createLoopbackGenie4Factory(),
        genie4ImpulseIntervalMs: 5,
        genie4CompleteWaitMs: 30,
        genie4MaxCutoffFrames: 3,
      });
      runningServers.push(srv);

      // Startup rescue completed the orphaned interaction over real loopback WS
      expect(genieServerEvents.some((e) => e.event_type === 'interaction.complete')).toBe(true);

      // Now run a normal live Genie 4 burst over real loopback WS
      mode = 'normal';
      genieServerEvents.length = 0;

      const wsBase = srv.url.replace('http://', 'ws://');
      const client = new WebSocket(`${wsBase}/api/stage?token=${encodeURIComponent(srv.csrfToken)}`);
      const msgs: ServerStageMessage[] = [];
      const jpegs: Buffer[] = [];
      const pcms: Buffer[] = [];
      client.on('message', (d, isBin) => {
        if (isBin) {
          const buf = Buffer.isBuffer(d) ? d : Buffer.from(d as ArrayBuffer);
          if (buf[0] === STAGE_BIN_JPEG) jpegs.push(buf);
          else if (buf[0] === STAGE_BIN_PCM16) pcms.push(buf);
        } else {
          msgs.push(JSON.parse(d.toString('utf8')) as ServerStageMessage);
        }
      });
      await new Promise<void>((res, rej) => {
        client.once('open', () => res());
        client.once('error', rej);
      });

      // Confirm-paid-spend guard triggers when confirmPaidSpend is false
      client.send(
        JSON.stringify({
          type: 'stage.start',
          projectId: 'harbor-crossing',
          roomId: 'market-square',
          backendId: 'genie-4-cloud',
          burstDurationSec: 10,
          freshEntry: true,
          useAnchor: false,
          confirmPaidSpend: false,
        }),
      );
      const waitMsg = async (pred: (m: ServerStageMessage) => boolean, ms = 4000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < ms) {
          const hit = msgs.find(pred);
          if (hit) return hit;
          await new Promise((r) => setTimeout(r, 15));
        }
        throw new Error(`Timed out waiting for message. Got: ${msgs.map((m) => m.type).join(', ')}`);
      };

      const unconfirmed = await waitMsg((m) => m.type === 'stage.error' && m.code === 'PAID_SPEND_UNCONFIRMED');
      expect(unconfirmed.type).toBe('stage.error');

      // Launch confirmed Genie 4 session with maxCutoffFrames=3 so it emits live + 3 video + 1 PCM + auto-completes!
      client.send(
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

      await waitMsg((m) => m.type === 'stage.live' && m.backendId === 'genie-4-cloud');
      // Send control + impulse (first accepted, second hits cooldown or session_ended)
      client.send(JSON.stringify({ type: 'stage.control', control: 'look_left', state: 'down' }));
      client.send(JSON.stringify({ type: 'stage.impulse', kind: 'npc_speech', text: 'State your business.' }));
      await waitMsg((m) => m.type === 'stage.frozen');

      expect(jpegs.length).toBeGreaterThanOrEqual(3);
      expect(pcms.length).toBeGreaterThanOrEqual(1);
      expect(genieServerEvents.some((e) => e.event_type === 'world_setup')).toBe(true);
      expect(genieServerEvents.some((e) => e.event_type === 'interaction.complete')).toBe(true);

      // Now verify interaction.error handling cleans up session and emits GENIE4_ERROR
      mode = 'error';
      msgs.length = 0;
      client.send(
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
      const errEvt = await waitMsg((m) => m.type === 'stage.error' && m.code === 'GENIE4_ERROR');
      expect(errEvt.type).toBe('stage.error');
      await waitMsg((m) => m.type === 'stage.frozen');
      client.close();
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });

  it('handles worker probe, backpressure drops, non-loopback rejection, worker.error, SESSION_BUSY, and error codes', async () => {
    const paths = createTempPaths();
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      ...paths,
    });
    runningServers.push(srv);

    // 1. Worker probe rejects non-loopback URL cleanly via HTTP /api/worker/probe
    const badProbe = (await (
      await fetch(`${srv.url}/api/worker/probe?workerUrl=${encodeURIComponent('ws://evil.example:8090')}`, {
        headers: { 'X-Charter-Token': srv.csrfToken },
      })
    ).json()) as { online: boolean; error?: string };
    expect(badProbe.online).toBe(false);
    expect(badProbe.error).toMatch(/loopback/i);

    // 2. Spin up a real loopback worker that emits worker.hello (no mid-session text), >12 back-to-back frames (triggers FramePacer queue drop), PCM, and worker.error
    const sampleJpeg = (await encodeAnchorJpeg(await generateSyntheticRoomImage(4, 320, 180), ANCHOR_MAX_BYTES)).buffer;
    const workerWss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    mockWorkers.push(workerWss);
    await new Promise<void>((res) => workerWss.once('listening', () => res()));
    const workerPort = (workerWss.address() as { port: number }).port;
    const workerUrl = `ws://127.0.0.1:${workerPort}`;

    workerWss.on('connection', (w) => {
      w.send(
        JSON.stringify({
          type: 'worker.hello',
          modelId: 'iris-5b',
          nativeWidth: 1280,
          nativeHeight: 704,
          targetFps: 16,
          gpuName: 'RTX 5090 (Mock)',
          capabilities: {
            requiresSeedImage: true,
            supportsMidSessionTextSteering: false,
            nativeAudioOutput: false,
          },
        }),
      );
      w.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8')) as { event_type?: string };
        if (msg.event_type === 'world_setup') {
          const binJpeg = Buffer.concat([Buffer.from([STAGE_BIN_JPEG]), sampleJpeg]);
          for (let i = 0; i < 14; i++) w.send(binJpeg); // exceeds MAX_PACER_QUEUE=8 -> exercises backpressure drop
          w.send(Buffer.concat([Buffer.from([STAGE_BIN_PCM16]), Buffer.alloc(64)]));
          w.send(JSON.stringify({ type: 'worker.error', message: 'Transient VAE warning' }));
        }
      });
    });

    // Online idle probe succeeds cleanly
    const onlineProbe = (await (
      await fetch(`${srv.url}/api/worker/probe?workerUrl=${encodeURIComponent(workerUrl)}`, {
        headers: { 'X-Charter-Token': srv.csrfToken },
      })
    ).json()) as { online: boolean; busy: boolean; worker?: { modelId: string } };
    expect(onlineProbe.online).toBe(true);
    expect(onlineProbe.busy).toBe(false);
    expect(onlineProbe.worker?.modelId).toBe('iris-5b');

    const wsBase = srv.url.replace('http://', 'ws://');
    const c1 = new WebSocket(`${wsBase}/api/stage?token=${encodeURIComponent(srv.csrfToken)}`);
    const c1Msgs: ServerStageMessage[] = [];
    c1.on('message', (d, isBin) => {
      if (!isBin) c1Msgs.push(JSON.parse(d.toString('utf8')) as ServerStageMessage);
    });
    await new Promise<void>((res, rej) => {
      c1.once('open', () => res());
      c1.once('error', rej);
    });

    const waitC1 = async (pred: (m: ServerStageMessage) => boolean, ms = 3000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        const hit = c1Msgs.find(pred);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 15));
      }
      throw new Error(`Timed out on c1. Got: ${c1Msgs.map((m) => m.type).join(', ')}`);
    };

    // Bad JSON, pin without frame, frozen impulse, unknown project/room, non-loopback worker URL
    c1.send('{not-valid-json');
    await waitC1((m) => m.type === 'stage.error' && m.code === 'BAD_JSON');

    c1.send(JSON.stringify({ type: 'stage.pin_frame', slot: 'canonical' }));
    await waitC1((m) => m.type === 'stage.error' && m.code === 'NO_FRAME_AVAILABLE');

    c1.send(JSON.stringify({ type: 'stage.impulse', kind: 'npc_speech', speaker: 'Guard', text: 'Stay back.' }));
    const frozenAck = await waitC1((m) => m.type === 'stage.impulse_ack' && m.burstTotal === 1);
    expect(frozenAck.type).toBe('stage.impulse_ack');

    c1.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'no-such-world',
        roomId: 'x',
        backendId: 'stub',
        burstDurationSec: 10,
        useAnchor: false,
      }),
    );
    await waitC1((m) => m.type === 'stage.error' && m.code === 'PROJECT_NOT_FOUND');

    c1.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'harbor-crossing',
        roomId: 'no-such-room',
        backendId: 'stub',
        burstDurationSec: 10,
        useAnchor: false,
      }),
    );
    await waitC1((m) => m.type === 'stage.error' && m.code === 'ROOM_NOT_FOUND');

    c1.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'harbor-crossing',
        roomId: 'market-square',
        backendId: 'open-source-ws',
        workerUrl: 'ws://remote.example:8090',
        burstDurationSec: 10,
        useAnchor: false,
      }),
    );
    await waitC1((m) => m.type === 'stage.error' && m.code === 'NON_LOOPBACK_WORKER');

    // Connect to live loopback Iris-5B mock worker
    c1.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'harbor-crossing',
        roomId: 'market-square',
        backendId: 'open-source-ws',
        workerUrl,
        burstDurationSec: 20,
        useAnchor: false,
      }),
    );
    await waitC1((m) => m.type === 'stage.live' && m.modelId === 'iris-5b');
    await waitC1((m) => m.type === 'stage.error' && m.code === 'WORKER_ERROR');

    // While active, /api/worker/probe returns busy=true from RAM without opening a second socket
    const busyProbe = (await (
      await fetch(`${srv.url}/api/worker/probe?workerUrl=${encodeURIComponent(workerUrl)}`, {
        headers: { 'X-Charter-Token': srv.csrfToken },
      })
    ).json()) as { online: boolean; busy: boolean };
    expect(busyProbe.online).toBe(true);
    expect(busyProbe.busy).toBe(true);

    // Mid-session impulse rejected cleanly when supportsMidSessionTextSteering === false
    c1Msgs.length = 0;
    c1.send(JSON.stringify({ type: 'stage.impulse', kind: 'environment', text: 'Rain starts' }));
    const rejectedImp = (await waitC1((m) => m.type === 'stage.impulse_ack')) as Extract<
      ServerStageMessage,
      { type: 'stage.impulse_ack' }
    >;
    expect(rejectedImp.accepted).toBe(false);
    expect(rejectedImp.reason).toBe('model_no_mid_session_text');

    // Second client attempting stage.start gets SESSION_BUSY
    const c2 = new WebSocket(`${wsBase}/api/stage?token=${encodeURIComponent(srv.csrfToken)}`);
    const c2Msgs: ServerStageMessage[] = [];
    c2.on('message', (d, isBin) => {
      if (!isBin) c2Msgs.push(JSON.parse(d.toString('utf8')) as ServerStageMessage);
    });
    await new Promise<void>((res, rej) => {
      c2.once('open', () => res());
      c2.once('error', rej);
    });
    c2.send(
      JSON.stringify({
        type: 'stage.start',
        projectId: 'harbor-crossing',
        roomId: 'market-square',
        backendId: 'stub',
        burstDurationSec: 10,
        useAnchor: false,
      }),
    );
    const tBusy = Date.now();
    while (!c2Msgs.some((m) => m.type === 'stage.error' && m.code === 'SESSION_BUSY') && Date.now() - tBusy < 3000) {
      await new Promise((r) => setTimeout(r, 15));
    }
    expect(c2Msgs.some((m) => m.type === 'stage.error' && m.code === 'SESSION_BUSY')).toBe(true);
    c2.close();

    // Closing worker socket triggers provider_eof clean teardown
    for (const w of workerWss.clients) w.close();
    await waitC1((m) => m.type === 'stage.frozen');
    c1.close();

    // Ensure attachStageRelay export type-checks cleanly
    expect(typeof attachStageRelay).toBe('function');
  });

  it('returns GENIE_SDK_NOT_INSTALLED before SpendGuard reservation when optional @google/genai peer is absent', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'test-fake-genie-key-no-sdk';
    const paths = createTempPaths();

    try {
      const srv = await createStudioServer({
        host: '127.0.0.1',
        port: 0,
        ...paths,
        chapelFixturePath: CHAPEL_FIXTURE_PATH,
        genie4SdkLoader: async () => {
          throw new Genie4SdkNotInstalledError();
        },
      });
      runningServers.push(srv);

      const wsBase = srv.url.replace('http://', 'ws://');
      const ws = new WebSocket(`${wsBase}/api/stage?token=${encodeURIComponent(srv.csrfToken)}`);
      const msgs: ServerStageMessage[] = [];
      ws.on('message', (d, isBin) => {
        if (!isBin) msgs.push(JSON.parse(d.toString('utf8')) as ServerStageMessage);
      });
      await new Promise<void>((res, rej) => {
        ws.once('open', () => res());
        ws.once('error', rej);
      });

      ws.send(
        JSON.stringify({
          type: 'stage.start',
          projectId: 'chapel-threshold',
          roomId: 'chapel-entrance',
          backendId: 'genie-4-cloud',
          burstDurationSec: 10,
          useAnchor: false,
          confirmPaidSpend: true,
        }),
      );

      const start = Date.now();
      while (
        !msgs.some((m) => m.type === 'stage.error' && m.code === 'GENIE_SDK_NOT_INSTALLED') &&
        Date.now() - start < 3000
      ) {
        await new Promise((r) => setTimeout(r, 15));
      }

      const sdkErr = msgs.find(
        (m): m is Extract<ServerStageMessage, { type: 'stage.error' }> =>
          m.type === 'stage.error' && m.code === 'GENIE_SDK_NOT_INSTALLED',
      );
      expect(sdkErr).toBeDefined();
      expect(sdkErr?.message).toBe(GENIE_SDK_INSTALL_MESSAGE);
      ws.close();

      // Critical: SpendGuard ledger must have ZERO sessions/RPD leaked when SDK is missing!
      const guard = new SpendGuard({
        ledgerPath: paths.ledgerPath,
        maxCumulativeSpendUsd: 18,
        maxSessionCostUsd: 3.5,
        maxBurstSeconds: 30,
        dailyRpdLimit: 50,
      });
      expect(guard.getSnapshot().sessions).toHaveLength(0);
      expect(guard.getSnapshot().cumulativeActualUsd).toBe(0);
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });

  it('sends Authorization Bearer header (and no Origin header) to Open-Source WS Worker when CHARTER_OS_WORKER_TOKEN is set', async () => {
    const prevToken = process.env.CHARTER_OS_WORKER_TOKEN;
    process.env.CHARTER_OS_WORKER_TOKEN = 'test-worker-shared-secret';

    try {
      const seenHeaders: Array<{ authorization: string | undefined; origin: string | undefined }> = [];
      const workerWss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
      mockWorkers.push(workerWss);
      await new Promise<void>((res) => workerWss.once('listening', () => res()));
      const workerAddr = workerWss.address();
      const workerPort = typeof workerAddr === 'object' && workerAddr ? workerAddr.port : 0;
      const workerUrl = `ws://127.0.0.1:${workerPort}`;

      const paths = createTempPaths();
      const srv = await createStudioServer({
        host: '127.0.0.1',
        port: 0,
        defaultOpenSourceWorkerUrl: workerUrl,
        ...paths,
      });
      runningServers.push(srv);

      workerWss.on('connection', (w, req) => {
        seenHeaders.push({
          authorization: req.headers.authorization,
          origin: req.headers.origin,
        });
        w.send(
          JSON.stringify({
            type: 'worker.hello',
            modelId: 'mock-open-source-worker',
            nativeWidth: 832,
            nativeHeight: 480,
            targetFps: 24,
            gpuName: 'Local Mock CPU',
            capabilities: {
              requiresSeedImage: false,
              supportsMidSessionTextSteering: true,
              nativeAudioOutput: false,
            },
          }),
        );
      });

      // 1) Probe connection (probeOpenSourceWorker)
      const probeRes = await fetch(
        `${srv.url}/api/worker/probe?workerUrl=${encodeURIComponent(workerUrl)}`,
        { headers: { 'X-Charter-Token': srv.csrfToken } },
      );
      expect(probeRes.status).toBe(200);
      const probeJson = (await probeRes.json()) as { online: boolean; busy: boolean };
      expect(probeJson.online).toBe(true);
      expect(seenHeaders).toHaveLength(1);
      expect(seenHeaders[0]).toEqual({
        authorization: 'Bearer test-worker-shared-secret',
        origin: undefined,
      });

      // 2) Session connection (stage.start with open-source-ws)
      const wsBase = srv.url.replace('http://', 'ws://');
      const client = new WebSocket(`${wsBase}/api/stage?token=${encodeURIComponent(srv.csrfToken)}`);
      const msgs: ServerStageMessage[] = [];
      client.on('message', (d, isBin) => {
        if (!isBin) msgs.push(JSON.parse(d.toString('utf8')) as ServerStageMessage);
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
          workerUrl,
          burstDurationSec: 5,
          useAnchor: false,
        }),
      );

      const start = Date.now();
      while (!msgs.some((m) => m.type === 'stage.live') && Date.now() - start < 3000) {
        await new Promise((r) => setTimeout(r, 15));
      }
      expect(msgs.some((m) => m.type === 'stage.live')).toBe(true);
      expect(seenHeaders).toHaveLength(2);
      expect(seenHeaders[1]).toEqual({
        authorization: 'Bearer test-worker-shared-secret',
        origin: undefined,
      });

      client.send(JSON.stringify({ type: 'stage.freeze', reason: 'user_freeze' }));
      const freezeStart = Date.now();
      while (!msgs.some((m) => m.type === 'stage.frozen') && Date.now() - freezeStart < 3000) {
        await new Promise((r) => setTimeout(r, 15));
      }
      client.close();
    } finally {
      if (prevToken === undefined) delete process.env.CHARTER_OS_WORKER_TOKEN;
      else process.env.CHARTER_OS_WORKER_TOKEN = prevToken;
    }
  });
});
