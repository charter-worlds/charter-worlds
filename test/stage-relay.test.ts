import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import { encodeAnchorJpeg, generateSyntheticRoomImage } from '../src/shared/anchor-codec.js';
import { ART_STYLE_PRESETS } from '../src/shared/art-presets.js';
import { compileRoomSeed, lintWorldSeed } from '../src/shared/prompt-compiler.js';
import {
  ANCHOR_MAX_BYTES,
  BakedSplatRefSchema,
  createStarterTownProject,
} from '../src/shared/schema.js';
import {
  STAGE_BIN_JPEG,
  type ServerStageMessage,
} from '../src/shared/stage-protocol.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'spike/fixtures/chapel-threshold.json');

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
});
