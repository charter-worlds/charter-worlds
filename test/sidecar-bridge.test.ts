// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/sidecar-bridge.test.ts
// Verifies 4-tier hybrid anchor resolution, DiT visual beat translation & cooldown gate,
// byte-exact LSP framing, non-disruptive worker probing, variant anchor HTTP CRUD,
// graceful 503 SIDECAR_NOT_FOUND, and REAL-BOUNDARY @ai-rpg-engine/cli stdio execution.

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import {
  DEFAULT_AI_RPG_ENGINE_CLI_PATH,
  LspFrameReader,
  encodeLspFrame,
  resolveAiRpgEngineCliPath,
} from '../src/server/sidecar-bridge.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import { generateSyntheticRoomImage } from '../src/shared/anchor-codec.js';
import {
  computeRoomVisualKey,
  resolveRoomAnchor,
} from '../src/shared/anchor-resolver.js';
import type {
  RpgSessionState,
  RpgVisualBeat,
  WorkerProbeResult,
} from '../src/shared/rpg-types.js';
import {
  ImpulseCooldownGate,
  reconcileImpulseAckSubtitle,
  sanitizeImpulseForDiT,
  translateRpgEventsToVisualBeat,
} from '../src/shared/rpg-visual-translator.js';
import type { AnchorImageRef, RoomNode } from '../src/shared/schema.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'spike/fixtures/chapel-threshold.json');
const tempDirs: string[] = [];
const activeServers: StudioServerInstance[] = [];
const activeWss: WebSocketServer[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeFakeAnchor(name: string, architecturalOnly = false): AnchorImageRef {
  return {
    relativePath: `anchors/${name}.jpg`,
    mimeType: 'image/jpeg',
    sha256: 'a'.repeat(64),
    width: 1280,
    height: 720,
    byteLength: 22_000,
    architecturalOnly,
    provenance: {
      kind: 'manual-upload',
      capturedAt: new Date().toISOString(),
      synthIdWatermarked: false,
      license: 'UNSPECIFIED',
      commercialUseAllowed: true,
    },
  };
}

function makeTestRoom(overrides?: Partial<RoomNode['neural']>): RoomNode {
  return {
    id: 'chapel-nave',
    name: 'Chapel Nave',
    scaleKind: 'interior-room',
    graphRect: { gridX: 0, gridY: 0, gridWidth: 4, gridHeight: 4 },
    povOpeningClause: 'First-person POV inside the chapel nave.',
    architectureAndMaterials: 'Vaulted limestone arches and candlelit nave pews.',
    ambient: {
      timeOfDay: 'dusk',
      lightingPrompt: 'Warm candlelight against damp masonry',
      foleyAudioCues: ['distant wind', 'wax candle crackle'],
    },
    landmarks: [],
    occupants: [
      {
        id: 'brother-aldric',
        name: 'Brother Aldric',
        role: 'npc',
        appearancePrompt: 'An elderly monk holding a brass lantern',
        waitForTrigger: true,
        engineEntityId: 'brother-aldric',
      },
    ],
    interactables: [],
    neural: {
      causalRules: [],
      ...overrides,
    },
  };
}

afterEach(async () => {
  while (activeServers.length > 0) {
    await activeServers.pop()!.close().catch(() => {});
  }
  while (activeWss.length > 0) {
    const wss = activeWss.pop()!;
    for (const client of wss.clients) client.terminate();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('4-Tier Hybrid Anchor Precedence (anchor-resolver.ts)', () => {
  it('computes deterministic local roomVisualKey ignoring order and duplicates', () => {
    expect(computeRoomVisualKey(['pilgrim', 'brother-aldric', 'pilgrim'], 'Dusk')).toBe(
      'occ:brother-aldric,pilgrim|tod:dusk',
    );
    expect(computeRoomVisualKey([], undefined)).toBe('occ:none|tod:default');
  });

  it('resolves variant-directional > variant-state > entry-directional > zero-ghost architectural > canonical', () => {
    const vDir = makeFakeAnchor('vdir');
    const vState = makeFakeAnchor('vstate');
    const entry = makeFakeAnchor('entry');
    const arch = makeFakeAnchor('arch', true);
    const canon = makeFakeAnchor('canon', false);
    const key = 'occ:brother-aldric|tod:dusk';

    const room = makeTestRoom({
      canonicalAnchor: canon,
      architecturalAnchor: arch,
      entryAnchors: { 'chapel-entrance': entry },
      variantAnchors: {
        [`chapel-entrance@${key}`]: vDir,
        [key]: vState,
      },
    });

    // Tier 1: Directional + state variant wins over everything
    expect(
      resolveRoomAnchor(room, { fromRoomId: 'chapel-entrance', roomVisualKey: key }),
    ).toMatchObject({ tier: 'variant-directional', anchor: vDir });

    // Tier 2: State variant wins when coming from another room
    expect(
      resolveRoomAnchor(room, { fromRoomId: 'vestry-door', roomVisualKey: key }),
    ).toMatchObject({ tier: 'variant-state', anchor: vState });

    // Tier 3: Entry anchor wins when no matching variant AND occupancy matches authored default
    const roomNoVariants = makeTestRoom({
      canonicalAnchor: canon,
      architecturalAnchor: arch,
      entryAnchors: { 'chapel-entrance': entry },
    });
    expect(
      resolveRoomAnchor(roomNoVariants, { fromRoomId: 'chapel-entrance', roomVisualKey: key }),
    ).toMatchObject({ tier: 'entry-directional', anchor: entry });

    // Tier 4 ($0 zero-ghost!): When room is cleared of occupants, skip entry/canonical and use architectural plate!
    expect(
      resolveRoomAnchor(roomNoVariants, {
        fromRoomId: 'chapel-entrance',
        roomVisualKey: 'occ:none|tod:dusk',
        presentEntityIds: [],
      }),
    ).toMatchObject({ tier: 'architectural-zero-ghost', anchor: arch });

    // Base canonical fallback when occupants still present and no entry/variant match
    expect(
      resolveRoomAnchor(roomNoVariants, {
        fromRoomId: 'crypt-chamber',
        roomVisualKey: key,
        presentEntityIds: ['brother-aldric'],
      }),
    ).toMatchObject({ tier: 'canonical-base', anchor: canon });
  });
});

describe('DiT Visual Beat Translator & Cooldown Gate', () => {
  it('sanitizes stat strings & gore and keeps inspect/look HUD-only', () => {
    expect(sanitizeImpulseForDiT('Deals 12 damage (HP 8/20) with bloody blade')).toBe(
      'Deals with crimson sparks blade',
    );

    const inspectBeat = translateRpgEventsToVisualBeat({
      verb: 'inspect',
      tick: 3,
      events: [],
      entityNamesById: {},
      roomName: 'Chapel Nave',
      nativeAudioOutput: false,
      locationChanged: false,
    });
    expect(inspectBeat.impulseText).toBeNull();
    expect(inspectBeat.narrationEntries.length).toBeGreaterThan(0);
  });

  it('adapts speak impulses for native audio vs video-only open-source models and strips stats on combat', () => {
    const felt = { speaker: { entityId: 'brother-aldric', text: 'Keep the lantern lit.' } };
    const names = { 'brother-aldric': 'Brother Aldric', 'ash-ghoul': 'Ash Ghoul' };

    const openSourceSpeak = translateRpgEventsToVisualBeat({
      verb: 'speak',
      tick: 4,
      events: [],
      felt,
      entityNamesById: names,
      roomName: 'Chapel Nave',
      nativeAudioOutput: false,
      locationChanged: false,
    });
    expect(openSourceSpeak.impulseKind).toBe('npc_speech');
    expect(openSourceSpeak.impulseText).toContain('lantern');
    expect(openSourceSpeak.subtitle).toEqual({
      speaker: 'Brother Aldric',
      text: 'Keep the lantern lit.',
    });

    const genieSpeak = translateRpgEventsToVisualBeat({
      verb: 'speak',
      tick: 4,
      events: [],
      felt,
      entityNamesById: names,
      roomName: 'Chapel Nave',
      nativeAudioOutput: true,
      locationChanged: false,
    });
    expect(genieSpeak.impulseText).toContain('"Keep the lantern lit."');

    const combatBeat = translateRpgEventsToVisualBeat({
      verb: 'attack',
      tick: 5,
      events: [
        {
          id: 'ev-1',
          tick: 5,
          type: 'combat.damage',
          targetIds: ['ash-ghoul'],
          payload: { damage: 6 },
        },
      ],
      entityNamesById: names,
      roomName: 'Crypt Chamber',
      nativeAudioOutput: false,
      locationChanged: false,
    });
    expect(combatBeat.impulseText).toContain('sparks');
    expect(combatBeat.impulseText).not.toMatch(/damage|hp/i);
    expect(combatBeat.narrationEntries[0]?.text).toContain('6 damage');
  });

  it('coalesces rapid impulses through a single-slot latest-wins cooldown gate', async () => {
    const dispatched: Array<{ kind: string; text: string }> = [];
    const gate = new ImpulseCooldownGate(60, (kind, text) => dispatched.push({ kind, text }));

    expect(gate.enqueue('interaction', 'first beat')).toBe(true);
    expect(gate.enqueue('interaction', 'superseded beat')).toBe(false);
    expect(gate.enqueue('npc_speech', 'final winning beat')).toBe(false);
    expect(dispatched).toHaveLength(1);

    await new Promise((r) => setTimeout(r, 90));
    expect(dispatched).toEqual([
      { kind: 'interaction', text: 'first beat' },
      { kind: 'npc_speech', text: 'final winning beat' },
    ]);
    gate.clear();
  });

  it('isolates action.rejected on use, attack, and speak to system narration only (null impulse & null subtitle)', () => {
    for (const verb of ['use', 'attack', 'speak'] as const) {
      const beat = translateRpgEventsToVisualBeat({
        verb,
        tick: 7,
        events: [
          {
            id: `rej-${verb}`,
            tick: 7,
            type: 'action.rejected',
            payload: { reason: verb === 'use' ? 'no item specified' : 'cannot perform action' },
          },
        ],
        entityNamesById: { 'brother-aldric': 'Brother Aldric' },
        roomName: 'Chapel Nave',
        nativeAudioOutput: false,
        locationChanged: false,
      });

      expect(beat.impulseText).toBeNull();
      expect(beat.subtitle).toBeNull();
      expect(beat.narrationEntries).toHaveLength(1);
      expect(beat.narrationEntries[0]?.kind).toBe('system');
    }
  });

  it('deduplicates identical dialogue emitted by both felt.speaker and a dialogue wire event on the same tick', () => {
    const spoken = 'The nave is quiet, save for what scratches below.';
    const beat = translateRpgEventsToVisualBeat({
      verb: 'speak',
      tick: 3,
      felt: {
        speaker: { entityId: 'brother-aldric', text: spoken },
      },
      events: [
        {
          id: 'ev-dlg-1',
          tick: 3,
          type: 'dialogue.started',
          actorId: 'player-wanderer',
          payload: { text: spoken },
        },
      ],
      entityNamesById: {
        'brother-aldric': 'Brother Aldric',
        'player-wanderer': 'Wanderer',
      },
      roomName: 'Chapel Nave',
      nativeAudioOutput: false,
      locationChanged: false,
    });

    expect(beat.narrationEntries).toHaveLength(1);
    expect(beat.narrationEntries[0]).toMatchObject({
      kind: 'dialogue',
      speaker: 'Brother Aldric',
      text: spoken,
    });
    expect(beat.subtitle).toEqual({
      speaker: 'Brother Aldric',
      text: spoken,
    });
  });

  it('preserves active spoken RPG NPC subtitle across npc_speech stage.impulse_ack', () => {
    const now = 10_000;
    const spokenSubtitle = {
      speaker: 'Brother Aldric',
      text: 'The nave is quiet, save for what scratches below.',
      burstProgress: 1,
      burstTotal: 1,
      expiresAt: now + 5500,
      source: 'rpg_speech' as const,
    };

    const reconciled = reconcileImpulseAckSubtitle(
      spokenSubtitle,
      {
        kind: 'npc_speech',
        speaker: 'RPG Engine',
        text: 'Brother Aldric gestures warmly with lantern light while speaking',
        burstTotal: 1,
      },
      now + 120,
    );
    expect(reconciled.speaker).toBe('Brother Aldric');
    expect(reconciled.text).toBe('The nave is quiet, save for what scratches below.');
    expect(reconciled.source).toBe('rpg_speech');

    // Non-RPG author impulse still populates caption normally when no active rpg_speech subtitle exists
    const authorCaption = reconcileImpulseAckSubtitle(
      null,
      {
        kind: 'interaction',
        speaker: 'Iron Brazier',
        text: 'Warm embers flare across the hearth.',
        burstTotal: 1,
      },
      now + 200,
    );
    expect(authorCaption.speaker).toBe('Iron Brazier');
    expect(authorCaption.text).toBe('Warm embers flare across the hearth.');
    expect(authorCaption.source).toBe('impulse');
  });
});

describe('Byte-Exact LSP Content-Length Framing', () => {
  it('handles multi-byte UTF-8 payloads split mid-character across arbitrary buffer chunks', () => {
    const received: Record<string, unknown>[] = [];
    const reader = new LspFrameReader((msg) => received.push(msg));
    const msg1 = { jsonrpc: '2.0', id: 1, result: { text: '“Dusk over the chapel — candles flicker” 🕯️' } };
    const msg2 = { jsonrpc: '2.0', id: 2, result: { ok: true } };

    const combined = Buffer.concat([encodeLspFrame(msg1), encodeLspFrame(msg2)]);
    // Feed 3 bytes at a time to force splits inside headers AND inside multi-byte UTF-8 sequences!
    for (let i = 0; i < combined.byteLength; i += 3) {
      reader.push(combined.subarray(i, Math.min(combined.byteLength, i + 3)));
    }

    expect(received).toEqual([msg1, msg2]);
  });
});

describe('Non-Disruptive Worker Probe & Variant Anchor HTTP Routes', () => {
  it('probes idle mock worker without triggering world_setup, reports busy while streaming, and saves/deletes variant: slots', async () => {
    const dir = makeTempDir('cw-probe-');

    // Start mock Open-Source WS Worker
    const mockWss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    activeWss.push(mockWss);
    await new Promise<void>((res) => mockWss.once('listening', res));
    const workerAddr = mockWss.address();
    const workerPort = typeof workerAddr === 'object' && workerAddr ? workerAddr.port : 0;
    const workerUrl = `ws://127.0.0.1:${workerPort}`;

    let worldSetupCount = 0;
    let connectionCount = 0;
    const sampleJpeg = await generateSyntheticRoomImage(42, 1280, 720);

    mockWss.on('connection', (ws) => {
      connectionCount++;
      ws.send(
        JSON.stringify({
          type: 'worker.hello',
          modelId: 'zing-0.5',
          nativeWidth: 832,
          nativeHeight: 480,
          targetFps: 24,
          gpuName: 'Mock RTX 5090',
          capabilities: { supportsMidSessionTextSteering: true },
        }),
      );
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as { type?: string };
        if (msg.type === 'world_setup') {
          worldSetupCount++;
          ws.send(Buffer.concat([Buffer.from([0x01]), sampleJpeg]));
        }
      });
    });

    const srv = await createStudioServer({
      port: 0,
      worldsDir: join(dir, 'worlds'),
      ledgerPath: join(dir, 'ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
      defaultOpenSourceWorkerUrl: workerUrl,
    });
    activeServers.push(srv);

    // 1. Idle probe succeeds and sends ZERO world_setup calls
    const idleRes = await fetch(`${srv.url}/api/worker/probe`);
    expect(idleRes.status).toBe(200);
    const idleProbe = (await idleRes.json()) as WorkerProbeResult;
    expect(idleProbe.online).toBe(true);
    expect(idleProbe.busy).toBe(false);
    expect(idleProbe.worker?.modelId).toBe('zing-0.5');
    expect(worldSetupCount).toBe(0);
    const connsAfterIdleProbe = connectionCount;

    // 2. While a live stage stream owns :8090, probe returns RAM-cached busy: true with ZERO extra connections!
    const stageWs = new WebSocket(
      `${srv.url.replace(/^http/, 'ws')}/api/stage?token=${encodeURIComponent(srv.csrfToken)}`,
      { headers: { origin: srv.url } },
    );
    await new Promise<void>((resolve, reject) => {
      stageWs.once('error', reject);
      stageWs.on('message', (data, isBinary) => {
        if (isBinary) return;
        const msg = JSON.parse(data.toString()) as { type: string };
        if (msg.type === 'stage.hello') {
          stageWs.send(
            JSON.stringify({
              type: 'stage.start',
              projectId: 'chapel-threshold',
              roomId: 'chapel-entrance',
              backendId: 'open-source-ws',
              burstDurationSec: 15,
              freshEntry: true,
              useAnchor: false,
              workerUrl,
            }),
          );
        } else if (msg.type === 'stage.live') {
          resolve();
        }
      });
    });

    const connsWhileLive = connectionCount;
    expect(connsWhileLive).toBe(connsAfterIdleProbe + 1);
    const busyRes = await fetch(`${srv.url}/api/worker/probe`);
    const busyProbe = (await busyRes.json()) as WorkerProbeResult;
    expect(busyProbe.online).toBe(true);
    expect(busyProbe.busy).toBe(true);
    expect(busyProbe.worker?.modelId).toBe('zing-0.5');
    // Crucial non-disruptive guarantee: ZERO extra WS connections opened while streaming!
    expect(connectionCount).toBe(connsWhileLive);

    stageWs.send(JSON.stringify({ type: 'stage.freeze', reason: 'user_freeze' }));
    stageWs.close();

    // 3. Variant anchor upload & URL-encoded DELETE round-trip
    const variantSlot = 'variant:occ:brother-aldric|tod:dusk';
    const upRes = await fetch(`${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/anchor`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Charter-Token': srv.csrfToken,
      },
      body: JSON.stringify({
        slot: variantSlot,
        base64Data: sampleJpeg.toString('base64'),
        provenanceKind: 'manual-upload',
      }),
    });
    expect(upRes.status).toBe(200);
    const upBody = (await upRes.json()) as {
      anchorRef: AnchorImageRef;
      project: { rooms: RoomNode[] };
    };
    expect(upBody.anchorRef.byteLength).toBeLessThanOrEqual(44_000);
    const naveAfterUp = upBody.project.rooms.find((r) => r.id === 'chapel-nave')!;
    expect(naveAfterUp.neural.variantAnchors?.['occ:brother-aldric|tod:dusk']).toBeDefined();

    const delRes = await fetch(
      `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/anchor/${encodeURIComponent(variantSlot)}`,
      {
        method: 'DELETE',
        headers: { 'X-Charter-Token': srv.csrfToken },
      },
    );
    expect(delRes.status).toBe(200);
    const delBody = (await delRes.json()) as { project: { rooms: RoomNode[] } };
    const naveAfterDel = delBody.project.rooms.find((r) => r.id === 'chapel-nave')!;
    expect(naveAfterDel.neural.variantAnchors?.['occ:brother-aldric|tod:dusk']).toBeUndefined();
  });

  it('returns graceful 503 SIDECAR_NOT_FOUND when AI_RPG_ENGINE_CLI_PATH does not exist', async () => {
    const dir = makeTempDir('cw-nosidecar-');
    const prev = process.env.AI_RPG_ENGINE_CLI_PATH;
    process.env.AI_RPG_ENGINE_CLI_PATH = join(dir, 'missing-bin.js');
    try {
      const srv = await createStudioServer({
        port: 0,
        worldsDir: join(dir, 'worlds'),
        ledgerPath: join(dir, 'ledger.json'),
        chapelFixturePath: CHAPEL_FIXTURE_PATH,
      });
      activeServers.push(srv);

      const res = await fetch(`${srv.url}/api/projects/chapel-threshold/rpg/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Charter-Token': srv.csrfToken,
        },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(503);
      const body = (await res.json()) as { error: string; expectedPath: string };
      expect(body.error).toBe('SIDECAR_NOT_FOUND');
      expect(body.expectedPath).toContain('missing-bin.js');
    } finally {
      if (prev === undefined) delete process.env.AI_RPG_ENGINE_CLI_PATH;
      else process.env.AI_RPG_ENGINE_CLI_PATH = prev;
    }
  });
});

const realCliPath = resolveAiRpgEngineCliPath();
const hasRealSidecarCli = existsSync(realCliPath) || existsSync(DEFAULT_AI_RPG_ENGINE_CLI_PATH);

describe.skipIf(!hasRealSidecarCli)(
  'REAL-BOUNDARY Phase 2 @ai-rpg-engine/sidecar CLI Integration (zero mocks)',
  () => {
    it(
      'boots Chapel Threshold AND Harbor Crossing with 0 dropped packIntake keys, moves rooms, inspects, saves, and stops cleanly',
      async () => {
        const dir = makeTempDir('cw-real-sidecar-');
        const srv = await createStudioServer({
          port: 0,
          worldsDir: join(dir, 'worlds'),
          ledgerPath: join(dir, 'ledger.json'),
          chapelFixturePath: CHAPEL_FIXTURE_PATH,
        });
        activeServers.push(srv);

        const headers = {
          'Content-Type': 'application/json',
          'X-Charter-Token': srv.csrfToken,
        };

        // 1. Boot Chapel Threshold against real @ai-rpg-engine CLI binary
        const startChapelRes = await fetch(`${srv.url}/api/projects/chapel-threshold/rpg/start`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ startRoomId: 'chapel-entrance', seed: 42 }),
        });
        expect(startChapelRes.status).toBe(200);
        const chapelStart = (await startChapelRes.json()) as RpgSessionState;
        expect(chapelStart.active).toBe(true);
        expect(chapelStart.hostPackId).toBe('chapel-threshold');
        expect(chapelStart.locationId).toBe('chapel-entrance');
        expect(chapelStart.stateHash.length).toBeGreaterThan(6);
        expect(chapelStart.packIntake.dropped).toEqual([]);
        expect(chapelStart.availableActions.length).toBeGreaterThan(0);
        // Internal engine tick verbs must never leak into player HUD chips
        expect(chapelStart.availableActions.some((a) => a.verb.endsWith('-tick'))).toBe(false);

        const moveChip = chapelStart.availableActions.find(
          (a) => a.group === 'move' && a.available,
        );
        expect(moveChip).toBeDefined();

        // 2. Submit real move action and verify deterministic tick/hash/room cutover
        const moveRes = await fetch(`${srv.url}/api/projects/chapel-threshold/rpg/action`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            verb: moveChip!.verb,
            targetIds: moveChip!.targetIds,
            toolId: moveChip!.toolId,
            parameters: moveChip!.parameters,
          }),
        });
        expect(moveRes.status).toBe(200);
        const moved = (await moveRes.json()) as {
          state: RpgSessionState;
          visualBeat: RpgVisualBeat;
        };
        expect(moved.visualBeat.locationChanged).toBe(true);
        expect(moved.visualBeat.fromRoomId).toBe('chapel-entrance');
        expect(moved.visualBeat.toRoomId).toBe(moved.state.locationId);
        expect(moved.visualBeat.toRoomId).not.toBe('chapel-entrance');
        expect(moved.visualBeat.impulseText).toBeNull();
        expect(moved.state.tick).toBeGreaterThan(chapelStart.tick);
        expect(moved.state.stateHash).not.toBe(chapelStart.stateHash);
        expect(moved.visualBeat.roomVisualKey).toMatch(/^occ:.+\|tod:.+$/);

        // 3. Submit inspect action -> HUD only (null DiT impulse)
        const inspectRes = await fetch(`${srv.url}/api/projects/chapel-threshold/rpg/action`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ verb: 'inspect' }),
        });
        expect(inspectRes.status).toBe(200);
        const inspected = (await inspectRes.json()) as {
          state: RpgSessionState;
          visualBeat: RpgVisualBeat;
        };
        expect(inspected.visualBeat.impulseText).toBeNull();

        // 3b. Real-boundary regression: Speak to Brother Aldric emits 1 deduplicated dialogue entry
        const speakChip = moved.state.availableActions.find(
          (a) => a.verb === 'speak' && a.targetIds?.includes('brother-aldric'),
        );
        if (speakChip) {
          const speakRes = await fetch(`${srv.url}/api/projects/chapel-threshold/rpg/action`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ verb: 'speak', targetIds: speakChip.targetIds }),
          });
          expect(speakRes.status).toBe(200);
          const spoken = (await speakRes.json()) as {
            state: RpgSessionState;
            visualBeat: RpgVisualBeat;
          };
          const dlgEntries = spoken.visualBeat.narrationEntries.filter((e) => e.kind === 'dialogue');
          expect(dlgEntries).toHaveLength(1);
          expect(spoken.visualBeat.subtitle?.speaker).toBe('Brother Aldric');
          expect(spoken.visualBeat.impulseKind).toBe('npc_speech');
        }

        // 3c. Real-boundary regression: bare `use` (action.rejected) stays system-only with null impulse & subtitle
        const rejectedUseRes = await fetch(`${srv.url}/api/projects/chapel-threshold/rpg/action`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ verb: 'use' }),
        });
        expect(rejectedUseRes.status).toBe(200);
        const rejectedUse = (await rejectedUseRes.json()) as {
          state: RpgSessionState;
          visualBeat: RpgVisualBeat;
        };
        expect(rejectedUse.visualBeat.impulseText).toBeNull();
        expect(rejectedUse.visualBeat.subtitle).toBeNull();
        expect(rejectedUse.visualBeat.narrationEntries.every((e) => e.kind === 'system')).toBe(true);

        // 4. Advance + Save deterministic checkpoint
        const advRes = await fetch(`${srv.url}/api/projects/chapel-threshold/rpg/advance`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ rounds: 1 }),
        });
        expect(advRes.status).toBe(200);

        const saveRes = await fetch(`${srv.url}/api/projects/chapel-threshold/rpg/save`, {
          method: 'POST',
          headers,
          body: JSON.stringify({}),
        });
        expect(saveRes.status).toBe(200);
        const saved = (await saveRes.json()) as { serialized: string; tick: number };
        expect(saved.serialized.length).toBeGreaterThan(20);
        expect(saved.tick).toBeGreaterThanOrEqual(moved.state.tick);

        // 5. Boot Harbor Crossing (verifies single-process reaper + 0 dropped keys on custom town!)
        const startHarborRes = await fetch(`${srv.url}/api/projects/harbor-crossing/rpg/start`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ startRoomId: 'market-square', seed: 7 }),
        });
        expect(startHarborRes.status).toBe(200);
        const harborStart = (await startHarborRes.json()) as RpgSessionState;
        expect(harborStart.active).toBe(true);
        expect(harborStart.locationId).toBe('market-square');
        expect(harborStart.packIntake.dropped).toEqual([]);
        expect(harborStart.availableActions.some((a) => a.group === 'move' && a.available)).toBe(
          true,
        );

        // 6. Clean stop
        const stopRes = await fetch(`${srv.url}/api/projects/harbor-crossing/rpg/stop`, {
          method: 'POST',
          headers,
          body: JSON.stringify({}),
        });
        expect(stopRes.status).toBe(200);

        const afterStopRes = await fetch(`${srv.url}/api/projects/harbor-crossing/rpg/state`);
        const afterStop = (await afterStopRes.json()) as RpgSessionState;
        expect(afterStop.active).toBe(false);
      },
      25_000,
    );
  },
);
