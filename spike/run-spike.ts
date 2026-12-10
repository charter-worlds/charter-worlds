// spike/run-spike.ts
// Sequential Phase 0 empirical spike runner (Exp 1 -> Exp 4) for charter-worlds.
// Defaults to --backend=stub ($0.00). Live genie-4 runs require BOTH --backend=genie-4
// AND --confirm-spend, plus SpendGuard's $18.00 hard cap and SIGINT emergency cleanup.
// Usage is captured directly from WebSocket terminal events (interaction.completed /
// interaction.cancelled) because GET /v1beta/interactions/{id} returns 500 on genie-4.

import { fork } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { StubWorldModelAdapter } from '../src/adapters/stub-adapter.js';
import type { SeedImagePayload, WorldSeedPayload } from '../src/adapters/world-model-adapter.js';
import {
  GENIE4_ESTIMATED_USD_PER_SEC,
  GENIE4_TOKENS_PER_FRAME,
  SpendGuard,
  computeActualGenie4CostUsd,
} from '../src/server/spend-guard.js';
import {
  buildWavFromPcm16,
  computeImageCosineSimilarity,
  encodeAnchorJpeg,
  generateSyntheticRoomImage,
} from '../src/shared/anchor-codec.js';
import {
  compileRoomSeed,
  formatGenie4InputEvent,
  formatGenie4WorldSetupPayload,
  lintWorldSeed,
} from '../src/shared/prompt-compiler.js';
import { ANCHOR_MAX_BYTES } from '../src/shared/schema.js';
import { importFromWorldForge } from '../src/shared/wf-importer.js';
import {
  evaluateExp1A,
  evaluateExp1B,
  normalizeInteractionId,
} from './assertions/exp1-assertions.js';
import {
  computePcm16RmsDb,
  extractUsageFromTerminalEvent,
  sanitizeWsEvent,
  type SanitizedWsEvent,
} from './ws-audit.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '..');
const FIXTURE_PATH = resolve(THIS_DIR, 'fixtures/chapel-threshold.json');
const EVIDENCE_DIR = resolve(THIS_DIR, 'evidence');
const LEDGER_PATH = resolve(REPO_ROOT, 'data/spend-ledger.json');
const REST_BASE = 'https://generativelanguage.googleapis.com/v1beta/interactions';

const EXP_PROMPTS = {
  chapelEntrance:
    'First-person POV standing on damp flagstones outside a weathered gothic stone chapel entrance at dusk, rendered as a stylized dark-fantasy oil painting with tactile brushwork and amber chiaroscuro. A worn stone path leads past low iron railings toward tall weathered oak chapel doors with iron hinges standing far away from me beneath a carved stone archway. Midground beside a flickering iron post-lantern stands a hooded pilgrim traveler in a patched grey wool cloak who waits until a rule is triggered. Rule: Approaching the tall weathered oak chapel doors makes the heavy oak doors swing inward slightly, spilling warm golden candlelight across the wet threshold stones with a low timber creak. Audio: Gentle evening wind rustling dry leaves, footsteps on damp flagstone, soft lantern flame crackle.',
  chapelNaveArch:
    'First-person POV standing just inside a vaulted stone chapel nave, rendered as a stylized dark-fantasy oil painting with tactile brushwork and cool moonlight cutting through tall lancet windows. Rows of worn timber pews flank a central flagstone aisle leading toward a cracked stone Broken Altar draped in faded velvet standing far away from me, with a heavy iron-banded vestry door set into the far stone wall beside it. Rule: Approaching the cracked stone Broken Altar makes dormant tallow candles along the altar base flare to life with warm golden light and a soft flint spark sound. Audio: Measured footsteps echoing softly on stone flags, drafty wind whispering through high window tracery, faint wax candle crackle.',
  brotherAldricInject:
    'Standing midground beside an arched stone pillar is a robed chapel brother in silver-trimmed slate vestments holding a warm brass lantern who waits until a rule is triggered.',
  cryptChamber:
    'First-person POV at the foot of worn stone stairs inside an ancient vaulted limestone crypt chamber, rendered as a stylized dark-fantasy oil painting with tactile brushwork and cool slate-blue shadows. Dense knee-high silver-gray crypt fog curls slowly at 70 percent cover across carved floor slabs between square stone pillars and weathered stone sarcophagi. Standing motionless far away from me before a sealed stone reliquary arch is a tall gaunt cinder-clad spectral sentinel draped in tattered ash-gray shroud cloth with faint glowing amber eyes who waits until a rule is triggered. Audio: Slow water droplets echoing in stone vaults, boots scraping dusty limestone, low draft whistling softly through stonework.',
  exp4ImpulseEnv:
    'Iron wall sconces along the stone pillars flare with bright pale-blue flame, parting the swirling gray crypt fog across the floor',
  exp4ImpulseSpeech: 'Who disturbs the ashes beneath the chapel seal?',
} as const;

type ExpName = 'exp1' | 'exp1a' | 'exp1b' | 'exp2' | 'exp3' | 'exp4';

interface CliOptions {
  backend: 'stub' | 'genie-4';
  confirmSpend: boolean;
  only: Set<ExpName>;
  maxSpendUsd: number;
}

function loadDotEnvIfPresent(): void {
  const envPath = resolve(REPO_ROOT, '.env');
  if (!existsSync(envPath)) return;
  const lines = readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    if (!(key in process.env) || process.env[key] === '') {
      process.env[key] = val;
    }
  }
}

function parseCliArgs(argv: string[]): CliOptions {
  let backend: 'stub' | 'genie-4' =
    process.env.WORLD_MODEL_BACKEND === 'genie-4' ? 'genie-4' : 'stub';
  let confirmSpend = false;
  let only = new Set<ExpName>(['exp1', 'exp2', 'exp3', 'exp4']);
  let maxSpendUsd = Number(process.env.MAX_CUMULATIVE_SPEND_USD ?? '18.00');

  for (const arg of argv) {
    if (arg.startsWith('--backend=')) {
      const v = arg.slice('--backend='.length);
      if (v !== 'stub' && v !== 'genie-4') throw new Error(`Invalid --backend=${v}`);
      backend = v;
    } else if (arg === '--confirm-spend') {
      confirmSpend = true;
    } else if (arg.startsWith('--only=')) {
      const items = arg
        .slice('--only='.length)
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean) as ExpName[];
      const valid = new Set<ExpName>(['exp1', 'exp1a', 'exp1b', 'exp2', 'exp3', 'exp4']);
      for (const item of items) {
        if (!valid.has(item)) {
          throw new Error(`Unknown experiment "${item}" in --only`);
        }
      }
      only = new Set(items);
    } else if (arg.startsWith('--max-spend=')) {
      maxSpendUsd = Number(arg.slice('--max-spend='.length));
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: tsx spike/run-spike.ts [options]',
          '  --backend=stub|genie-4           Backend adapter (default: stub, $0.00)',
          '  --only=exp1a,exp1b,exp2,exp3,exp4 Subset of experiments to run',
          '  --confirm-spend                  Required guard when --backend=genie-4',
          '  --max-spend=18.00                Hard cumulative spend ceiling in USD',
        ].join('\n'),
      );
      process.exit(0);
    }
  }

  return { backend, confirmSpend, only, maxSpendUsd };
}

type ActiveLiveHandle = {
  interactionId: string;
  completeFn?: () => Promise<void>;
};

const activeLiveHandles = new Map<string, ActiveLiveHandle>();

async function restCancelInteractionRaw(
  interactionId: string,
  apiKey: string,
): Promise<{ status: number; ok: boolean; body: string }> {
  const bareId = normalizeInteractionId(interactionId);
  const res = await fetch(`${REST_BASE}/${encodeURIComponent(bareId)}/cancel`, {
    method: 'POST',
    headers: {
      'x-goog-api-key': apiKey,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  const body = await res.text().catch(() => '');
  return { status: res.status, ok: res.ok, body };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function runGenie4WsBurst(params: {
  ai: GoogleGenAI;
  apiKey: string;
  spendGuard: SpendGuard;
  sessionId: string;
  seed: WorldSeedPayload;
  targetSeconds: number;
  artifactPrefix: string;
  /** Frame numbers around which to save step-aligned keyframes (every 4th frame for 72 frames = 3.0s). */
  denseKeyframeStartFrames?: number[];
  onFrame?: (
    frameNum: number,
    jpegBuf: Buffer,
    elapsedMs: number,
    sendAction: (event: Record<string, unknown>) => Promise<void>,
  ) => Promise<void> | void;
}): Promise<{
  interactionId: string;
  ttffMs: number;
  framesEmitted: number;
  effectiveFps: number;
  audioBytes: number;
  terminalEventType: string | null;
  outputTokens: number;
  inputTokens: number;
  inputTokensByModality: Array<{ modality?: string; tokens?: number }> | null;
  outputTokensByModality: Array<{ modality?: string; tokens?: number }> | null;
  usageSource: 'ws-terminal' | 'frame-estimate';
  actualCostUsd: number;
  savedKeyframes: string[];
  clientActionsLog: Array<{ frameNum: number; elapsedMs: number; event_type: string; summary: string }>;
  audioRmsSummary: { chunkCount: number; peakDb: number; meanDb: number; peaksAfterFrames?: Record<string, { peakDb: number; onsetFrameDelta: number | null }> };
}> {
  const { ai, spendGuard, sessionId, seed, targetSeconds, artifactPrefix } = params;
  spendGuard.reserveSession({
    sessionId,
    providerId: 'genie-4',
    roomId: seed.roomId,
    plannedBurstSec: targetSeconds,
    costPerSecUsd: GENIE4_ESTIMATED_USD_PER_SEC,
  });

  const interaction = await ai.interactions.create({
    model: 'genie-4',
    api_version: 'v1beta',
  } as Parameters<typeof ai.interactions.create>[0]);
  const interactionId = (interaction as { id: string }).id;
  spendGuard.attachInteractionId(sessionId, interactionId);

  const session = await ai.interactions.connect(interactionId, {
    transport: 'websocket',
    api_version: 'v1beta',
  });

  activeLiveHandles.set(interactionId, {
    interactionId,
    completeFn: async () => {
      await session.complete();
    },
  });

  const setupPayload = formatGenie4WorldSetupPayload(seed);
  const setupSentAt = Date.now();
  await session.send(setupPayload);

  let ttffMs = -1;
  let firstFrameAt = 0;
  let framesEmitted = 0;
  const targetFrames = Math.round(targetSeconds * 24);
  const pcmChunks: Buffer[] = [];
  const pcmRmsSeries: Array<{ chunkIdx: number; atVideoFrame: number; elapsedMs: number; rmsDb: number }> = [];
  const savedKeyframes: string[] = [];
  const wsEvents: SanitizedWsEvent[] = [];
  const clientActionsLog: Array<{ frameNum: number; elapsedMs: number; event_type: string; summary: string }> = [];
  const pendingAsyncTasks: Array<Promise<void>> = [];
  let completionSent = false;
  let wallClockExceeded = false;
  let postCompleteTimedOut = false;
  let streamError: string | null = null;

  const denseStarts = params.denseKeyframeStartFrames ?? [];
  const isDenseStepFrame = (n: number) =>
    denseStarts.some((start) => n >= start && n <= start + 72 && (n - start) % 4 === 0);

  const sendActionSafe = async (evt: Record<string, unknown>) => {
    if (completionSent) return;
    const elapsedMs = firstFrameAt ? Date.now() - firstFrameAt : 0;
    const summary =
      evt.event_type === 'user_action'
        ? `${String(evt.action)}:${String(evt.input)}`
        : evt.event_type === 'input'
          ? String((evt.content as Array<{ text?: string }> | undefined)?.[0]?.text ?? '').slice(0, 80)
          : String(evt.event_type);
    clientActionsLog.push({
      frameNum: framesEmitted,
      elapsedMs,
      event_type: String(evt.event_type ?? 'unknown'),
      summary,
    });
    await session.send(evt as { event_type: string });
  };

  const wallTimeoutMs = Math.max(30_000, (targetSeconds + 20) * 1000);
  let postCompleteTimer: ReturnType<typeof setTimeout> | null = null;
  const wallTimer = setTimeout(() => {
    wallClockExceeded = true;
    void session.complete().catch(() => {});
    setTimeout(() => {
      try {
        session.detach();
      } catch {
        // ignore
      }
    }, 3000);
  }, wallTimeoutMs);

  try {
    for await (const rawEvent of session.receive()) {
      const now = Date.now();
      const ev = rawEvent as {
        event_type?: string;
        delta?: { type?: string; data?: string };
        error?: { message?: string };
        message?: string;
      };

      // Log all non-media events + every 24th video step.delta so ws-events JSON stays compact
      if (ev.event_type !== 'step.delta' || framesEmitted % 24 === 0) {
        wsEvents.push(sanitizeWsEvent(ev, now - setupSentAt));
      }

      if (ev.event_type === 'error' || ev.event_type === 'interaction.error') {
        streamError = ev.error?.message ?? ev.message ?? JSON.stringify(ev);
        await session.complete().catch(() => {});
        break;
      }

      if (ev.event_type === 'step.delta' && ev.delta?.type === 'video' && ev.delta.data) {
        if (ttffMs < 0) {
          ttffMs = now - setupSentAt;
          firstFrameAt = now;
        }
        framesEmitted += 1;
        const elapsedMs = now - firstFrameAt;
        const jpegBuf = Buffer.from(ev.delta.data, 'base64');
        if (
          framesEmitted === 1 ||
          framesEmitted % 24 === 0 ||
          framesEmitted === targetFrames ||
          isDenseStepFrame(framesEmitted)
        ) {
          const framePath = resolve(
            EVIDENCE_DIR,
            `${artifactPrefix}-frame-${String(framesEmitted).padStart(4, '0')}.jpg`,
          );
          writeFileSync(framePath, jpegBuf);
          savedKeyframes.push(framePath);
        }
        if (params.onFrame) {
          const res = params.onFrame(framesEmitted, jpegBuf, elapsedMs, sendActionSafe);
          if (res && typeof (res as Promise<void>).then === 'function') {
            pendingAsyncTasks.push((res as Promise<void>).catch(() => {}));
          }
        }
        if (!completionSent && framesEmitted >= targetFrames) {
          completionSent = true;
          await session.complete();
          postCompleteTimer = setTimeout(() => {
            postCompleteTimedOut = true;
            try {
              session.detach();
            } catch {
              // ignore
            }
          }, 5000);
        }
      } else if (ev.event_type === 'step.delta' && ev.delta?.type === 'audio' && ev.delta.data) {
        const pcmBuf = Buffer.from(ev.delta.data, 'base64');
        pcmChunks.push(pcmBuf);
        pcmRmsSeries.push({
          chunkIdx: pcmChunks.length,
          atVideoFrame: framesEmitted,
          elapsedMs: firstFrameAt ? now - firstFrameAt : 0,
          rmsDb: computePcm16RmsDb(pcmBuf),
        });
      } else if (
        ev.event_type === 'interaction.completed' ||
        ev.event_type === 'interaction.cancelled' ||
        ev.event_type === 'interaction.canceled'
      ) {
        break;
      }
    }
  } finally {
    clearTimeout(wallTimer);
    if (postCompleteTimer) clearTimeout(postCompleteTimer);
    if (!completionSent && !wallClockExceeded) {
      try {
        await session.complete();
      } catch {
        // Fallback to proven WS Rescue-Attach -> complete()
        await runRescueAttachProbe(ai, interactionId, 500, true).catch(() => {});
      }
    }
    if (pendingAsyncTasks.length > 0) await Promise.allSettled(pendingAsyncTasks);
    activeLiveHandles.delete(interactionId);

    // Always dump sanitized WS events, client action log, and per-frame audio RMS to disk BEFORE throwing/asserting
    writeFileSync(
      resolve(EVIDENCE_DIR, `${artifactPrefix}-ws-events.json`),
      JSON.stringify({ wsEvents, clientActionsLog, pcmRmsSeries }, null, 2) + '\n',
      'utf8',
    );
  }

  if (pcmChunks.length > 0) {
    writeFileSync(
      resolve(EVIDENCE_DIR, `${artifactPrefix}.wav`),
      buildWavFromPcm16(pcmChunks, 48_000, 2),
    );
  }

  const extracted = extractUsageFromTerminalEvent(wsEvents);
  const usageSource: 'ws-terminal' | 'frame-estimate' =
    typeof extracted.outputTokens === 'number' ? 'ws-terminal' : 'frame-estimate';
  const outputTokens = extracted.outputTokens ?? framesEmitted * GENIE4_TOKENS_PER_FRAME;
  const inputTokens = extracted.inputTokens ?? 0;
  const actualCostUsd = computeActualGenie4CostUsd(outputTokens, inputTokens);

  spendGuard.settleSession({
    sessionId,
    interactionId,
    framesEmitted,
    totalOutputTokens: outputTokens,
    totalInputTokens: inputTokens,
    actualCostUsd,
    terminationReason: streamError ? 'error' : 'user_freeze',
    status: streamError
      ? 'failed'
      : extracted.terminalEventType === 'interaction.cancelled' ||
          extracted.terminalEventType === 'interaction.canceled'
        ? 'cancelled'
        : 'completed',
  });

  if (streamError) {
    throw new Error(`Genie 4 stream error on ${artifactPrefix} (${interactionId}): ${streamError}`);
  }
  if (wallClockExceeded && !postCompleteTimedOut) {
    throw new Error(`Genie 4 wall-clock timeout (${wallTimeoutMs}ms) on ${artifactPrefix} (${interactionId})`);
  }

  const rmsValues = pcmRmsSeries.map((x) => x.rmsDb);
  const peakDb = rmsValues.length > 0 ? Math.max(...rmsValues) : -100;
  const meanDb =
    rmsValues.length > 0
      ? Number((rmsValues.reduce((a, b) => a + b, 0) / rmsValues.length).toFixed(2))
      : -100;

  const peaksAfterFrames: Record<string, { peakDb: number; onsetFrameDelta: number | null }> = {};
  for (const startF of denseStarts) {
    const baselineSlice = pcmRmsSeries.filter((x) => x.atVideoFrame >= Math.max(1, startF - 24) && x.atVideoFrame < startF);
    const baselineMean =
      baselineSlice.length > 0
        ? baselineSlice.reduce((a, b) => a + b.rmsDb, 0) / baselineSlice.length
        : meanDb;
    const afterSlice = pcmRmsSeries.filter((x) => x.atVideoFrame >= startF && x.atVideoFrame <= startF + 96);
    const winPeak = afterSlice.length > 0 ? Math.max(...afterSlice.map((x) => x.rmsDb)) : -100;
    const onset = afterSlice.find((x) => x.rmsDb >= baselineMean + 4.0);
    peaksAfterFrames[`frame_${startF}`] = {
      peakDb: winPeak,
      onsetFrameDelta: onset ? onset.atVideoFrame - startF : null,
    };
  }

  const streamDurationSec = Math.max(0.1, (Date.now() - (firstFrameAt || setupSentAt)) / 1000);
  return {
    interactionId,
    ttffMs,
    framesEmitted,
    effectiveFps: Number((framesEmitted / streamDurationSec).toFixed(2)),
    audioBytes: pcmChunks.reduce((sum, b) => sum + b.byteLength, 0),
    terminalEventType: extracted.terminalEventType,
    outputTokens,
    inputTokens,
    inputTokensByModality: extracted.inputTokensByModality,
    outputTokensByModality: extracted.outputTokensByModality,
    usageSource,
    actualCostUsd,
    savedKeyframes,
    clientActionsLog,
    audioRmsSummary: {
      chunkCount: pcmRmsSeries.length,
      peakDb,
      meanDb,
      ...(denseStarts.length > 0 ? { peaksAfterFrames } : {}),
    },
  };
}

async function runRescueAttachProbe(
  ai: GoogleGenAI,
  interactionId: string,
  listenWindowMs: number,
  completeAfterListen: boolean,
): Promise<{
  connected: boolean;
  connectError?: string;
  framesObserved: number;
  wsEvents: SanitizedWsEvent[];
  extractedUsage: ReturnType<typeof extractUsageFromTerminalEvent>;
}> {
  const wsEvents: SanitizedWsEvent[] = [];
  let framesObserved = 0;
  const startedAt = Date.now();

  let conn: Awaited<ReturnType<typeof ai.interactions.connect>>;
  try {
    conn = await ai.interactions.connect(interactionId, {
      transport: 'websocket',
      api_version: 'v1beta',
    });
  } catch (err) {
    return {
      connected: false,
      connectError: err instanceof Error ? err.message : String(err),
      framesObserved: 0,
      wsEvents,
      extractedUsage: extractUsageFromTerminalEvent(wsEvents),
    };
  }

  let completeSent = false;
  let detachTimer: ReturnType<typeof setTimeout> | null = null;

  const listenTimer = setTimeout(() => {
    if (completeAfterListen && !completeSent) {
      completeSent = true;
      void conn.complete().catch(async () => {
        await conn.cancel().catch(() => {});
      });
      detachTimer = setTimeout(() => {
        try {
          conn.detach();
        } catch {
          // ignore
        }
      }, 4500);
    } else if (!completeAfterListen) {
      try {
        conn.detach();
      } catch {
        // ignore
      }
    }
  }, listenWindowMs);

  try {
    for await (const rawEvent of conn.receive()) {
      const ev = rawEvent as { event_type?: string; delta?: { type?: string } };
      wsEvents.push(sanitizeWsEvent(ev, Date.now() - startedAt));
      if (ev.event_type === 'step.delta' && ev.delta?.type === 'video') {
        framesObserved += 1;
        if (completeAfterListen && !completeSent && framesObserved >= 24) {
          completeSent = true;
          clearTimeout(listenTimer);
          await conn.complete().catch(async () => {
            await conn.cancel().catch(() => {});
          });
          detachTimer = setTimeout(() => {
            try {
              conn.detach();
            } catch {
              // ignore
            }
          }, 4500);
        }
      } else if (
        ev.event_type === 'interaction.completed' ||
        ev.event_type === 'interaction.cancelled' ||
        ev.event_type === 'interaction.canceled'
      ) {
        break;
      }
    }
  } catch (err) {
    wsEvents.push({
      tsMs: Date.now() - startedAt,
      event_type: 'client.receive_error',
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    clearTimeout(listenTimer);
    if (detachTimer) clearTimeout(detachTimer);
  }

  return {
    connected: true,
    framesObserved,
    wsEvents,
    extractedUsage: extractUsageFromTerminalEvent(wsEvents),
  };
}

async function sendTenXImpulseBurst(
  sendAction: (evt: Record<string, unknown>) => Promise<void>,
  impulse: { kind: 'environment' | 'npc_speech'; text: string },
): Promise<void> {
  const payload = formatGenie4InputEvent(impulse);
  for (let i = 0; i < 10; i++) {
    await sendAction(payload);
    if (i < 9) await sleep(150);
  }
}

async function main(): Promise<void> {
  loadDotEnvIfPresent();
  const opts = parseCliArgs(process.argv.slice(2));
  mkdirSync(EVIDENCE_DIR, { recursive: true });

  if (opts.backend === 'genie-4') {
    if (!opts.confirmSpend) {
      console.error(
        '[charter-worlds] Refusing live genie-4 spend without explicit --confirm-spend flag. Run `npm run spike:stub` for $0 offline verification.',
      );
      process.exit(2);
    }
    if (!process.env.GEMINI_API_KEY) {
      console.error('[charter-worlds] Missing GEMINI_API_KEY in environment or .env');
      process.exit(2);
    }
  }

  // Emergency SIGINT/SIGTERM in-band complete() + proven WS Rescue-Attach -> complete() sweep
  const emergencySweep = async (signalName: string) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (activeLiveHandles.size > 0) {
      const handles = Array.from(activeLiveHandles.values());
      const rescueAi = apiKey
        ? new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } })
        : null;
      console.error(`[WATCHDOG] ${signalName}: terminating ${handles.length} active Genie 4 session(s)...`);
      await Promise.allSettled(
        handles.map(async (h) => {
          if (h.completeFn) {
            await h.completeFn().catch(async () => {
              if (rescueAi) await runRescueAttachProbe(rescueAi, h.interactionId, 500, true).catch(() => {});
            });
          } else if (rescueAi) {
            await runRescueAttachProbe(rescueAi, h.interactionId, 500, true).catch(() => {});
          }
        }),
      );
      activeLiveHandles.clear();
    }
    process.exit(130);
  };
  process.on('SIGINT', () => void emergencySweep('SIGINT'));
  process.on('SIGTERM', () => void emergencySweep('SIGTERM'));

  const rawFixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'));
  const { project, report: importFidelity } = importFromWorldForge(rawFixture);
  const compiledAutoSeeds = project.rooms.map((r) => {
    const seed = compileRoomSeed(project, r.id);
    const lint = lintWorldSeed(seed);
    if (!lint.ok) {
      throw new Error(`Lint failed on imported room ${r.id}: ${JSON.stringify(lint.issues)}`);
    }
    return { roomId: r.id, lintOk: lint.ok, issueCount: lint.issues.length };
  });

  const spendGuard = new SpendGuard({
    ledgerPath: opts.backend === 'stub' ? resolve(EVIDENCE_DIR, 'stub-ledger.json') : LEDGER_PATH,
    maxCumulativeSpendUsd: opts.maxSpendUsd,
    maxSessionCostUsd: 3.5,
    maxBurstSeconds: 30,
    dailyRpdLimit: 50,
  });

  const receipt: Record<string, unknown> = {
    schemaVersion: '1.0.0',
    backend: opts.backend,
    executedAt: new Date().toISOString(),
    fixture: 'spike/fixtures/chapel-threshold.json',
    importedRooms: project.rooms.map((r) => r.id),
    startingRoomId: project.startingRoomId,
    importFidelity,
    compiledAutoSeeds,
    experiments: {} as Record<string, unknown>,
  };
  const experiments = receipt.experiments as Record<string, unknown>;

  const wantExp1A = opts.only.has('exp1') || opts.only.has('exp1a');
  const wantExp1B = opts.only.has('exp1') || opts.only.has('exp1b');

  if (opts.backend === 'stub') {
    const stub = new StubWorldModelAdapter({ ttffMs: 10, impulseCooldownMs: 50 });
    const anchorPath = resolve(EVIDENCE_DIR, 'chapel-nave.arch.jpg');
    let archAnchor: SeedImagePayload | undefined;
    let archAnchorBuf: Buffer | undefined;

    if (wantExp1A || wantExp1B) {
      const seed: WorldSeedPayload = { roomId: 'chapel-entrance', compiledPrompt: EXP_PROMPTS.chapelEntrance };
      spendGuard.reserveSession({
        sessionId: 'stub-exp1a',
        providerId: 'stub',
        roomId: seed.roomId,
        plannedBurstSec: 10,
        costPerSecUsd: 0,
      });
      const h = await stub.startSession(seed);
      const r = await h.terminate('user_freeze');
      spendGuard.settleSession({
        sessionId: 'stub-exp1a',
        framesEmitted: r.framesEmitted,
        actualCostUsd: 0,
        terminationReason: 'user_freeze',
        status: 'completed',
      });
      const mock1A = evaluateExp1A(
        { id: 'stub-1a', status: 'completed', usage: { total_output_tokens: 57_600 } },
        240,
      );
      const mock1B = evaluateExp1B(
        { id: 'stub-1b', status: 'cancelled', usage: { total_output_tokens: 17_280 } },
        { id: 'stub-1b', status: 'cancelled', usage: { total_output_tokens: 17_280 } },
      );
      experiments.exp1 = { mode: 'stub', exp1A: mock1A, exp1B: mock1B, costUsd: 0 };
    }

    if (opts.only.has('exp2')) {
      const s2a: WorldSeedPayload = { roomId: 'chapel-entrance', compiledPrompt: EXP_PROMPTS.chapelEntrance };
      const s2b: WorldSeedPayload = { roomId: 'chapel-nave', compiledPrompt: EXP_PROMPTS.chapelNaveArch };
      const h2a = await stub.startSession(s2a);
      await h2a.sendControl('move_forward', 'down');
      await h2a.sendControl('move_forward', 'up');
      const r2a = await h2a.terminate('user_freeze');

      const h2b = await stub.startSession(s2b);
      await h2b.sendControl('move_forward', 'down');
      const captured = await h2b.captureFrameJpeg(ANCHOR_MAX_BYTES);
      archAnchor = captured;
      archAnchorBuf = Buffer.from(captured.base64Data, 'base64');
      writeFileSync(anchorPath, archAnchorBuf);
      await h2b.sendControl('move_forward', 'up');
      const r2b = await h2b.terminate('user_freeze');

      experiments.exp2 = {
        mode: 'stub',
        exp2A: r2a,
        exp2B: r2b,
        extractedAnchorBytes: captured.byteLength,
        lint2A: lintWorldSeed(s2a).ok,
        lint2B: lintWorldSeed(s2b).ok,
      };
    }

    if (opts.only.has('exp3')) {
      if (!archAnchor || !archAnchorBuf) {
        const enc = await encodeAnchorJpeg(await generateSyntheticRoomImage(42), ANCHOR_MAX_BYTES);
        archAnchor = enc.payload;
        archAnchorBuf = enc.buffer;
        writeFileSync(anchorPath, archAnchorBuf);
      }
      const textOnlyBuf = (await encodeAnchorJpeg(await generateSyntheticRoomImage(99), ANCHOR_MAX_BYTES)).buffer;
      const anchoredSeed: WorldSeedPayload = {
        roomId: 'chapel-nave',
        compiledPrompt: EXP_PROMPTS.chapelNaveArch,
        seedImage: archAnchor,
      };
      const hydratedSeed: WorldSeedPayload = {
        roomId: 'chapel-nave',
        compiledPrompt: EXP_PROMPTS.chapelNaveArch.replace(
          'Rule:',
          `${EXP_PROMPTS.brotherAldricInject} Rule:`,
        ),
        seedImage: archAnchor,
      };

      const h3b = await stub.startSession(anchoredSeed);
      const frame3b = Buffer.from((await h3b.captureFrameJpeg()).base64Data, 'base64');
      await h3b.terminate('user_freeze');

      const h3c = await stub.startSession(hydratedSeed);
      await h3c.terminate('user_freeze');

      const simTextOnly = await computeImageCosineSimilarity(archAnchorBuf, textOnlyBuf);
      const simAnchored = await computeImageCosineSimilarity(archAnchorBuf, frame3b);
      experiments.exp3 = {
        mode: 'stub',
        anchorBytes: archAnchor.byteLength,
        cosineSimilarityTextOnly: Number(simTextOnly.toFixed(4)),
        cosineSimilarityAnchored: Number(simAnchored.toFixed(4)),
        hydratedPromptLintOk: lintWorldSeed(hydratedSeed).ok,
      };
    }

    if (opts.only.has('exp4')) {
      const s4: WorldSeedPayload = { roomId: 'crypt-chamber', compiledPrompt: EXP_PROMPTS.cryptChamber };
      const h4 = await stub.startSession(s4);
      const resEnv = await h4.steerWorld({ kind: 'environment', text: EXP_PROMPTS.exp4ImpulseEnv });
      await sleep(60);
      const resSpeech = await h4.steerWorld({ kind: 'npc_speech', text: EXP_PROMPTS.exp4ImpulseSpeech });
      const r4 = await h4.terminate('user_freeze');
      experiments.exp4 = {
        mode: 'stub',
        lint4Ok: lintWorldSeed(s4).ok,
        envAccepted: resEnv.accepted,
        speechAccepted: resSpeech.accepted,
        speechWireFormat: formatGenie4InputEvent({ kind: 'npc_speech', text: EXP_PROMPTS.exp4ImpulseSpeech }),
        receipt: r4,
      };
    }

    stub.assertNoLeakedSessions();
  } else {
    // Live Genie 4 path (--backend=genie-4 --confirm-spend)
    const apiKey = process.env.GEMINI_API_KEY!;
    const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } });
    const anchorPath = resolve(EVIDENCE_DIR, 'chapel-nave.arch.jpg');
    let archAnchor: SeedImagePayload | undefined;
    let archAnchorBuf: Buffer | undefined;

    if (wantExp1A) {
      const run1A = await runGenie4WsBurst({
        ai,
        apiKey,
        spendGuard,
        sessionId: `live-exp1a-${Date.now()}`,
        seed: { roomId: 'chapel-entrance', compiledPrompt: EXP_PROMPTS.chapelEntrance },
        targetSeconds: 10,
        artifactPrefix: 'exp1a-chapel-entrance',
      });
      const eval1A = evaluateExp1A(
        {
          id: run1A.interactionId,
          status: run1A.terminalEventType === 'interaction.completed' ? 'completed' : 'incomplete',
          usage: { total_output_tokens: run1A.outputTokens },
        },
        run1A.framesEmitted,
      );
      experiments.exp1a = { ...run1A, evaluation: eval1A };
    }

    if (wantExp1B) {
      // Redesigned 48-frame (2.0s) Exp 1B: SIGKILL -> Probe 1 (REST /cancel) -> Probe 2 (WS Rescue + complete()) -> Probe 3 (+10s zero-GET proof)
      const session1bId = `live-exp1b-${Date.now()}`;
      spendGuard.reserveSession({
        sessionId: session1bId,
        providerId: 'genie-4',
        roomId: 'chapel-entrance',
        plannedBurstSec: 5,
        costPerSecUsd: GENIE4_ESTIMATED_USD_PER_SEC,
      });

      const workerPath = resolve(THIS_DIR, 'exp1b-worker.ts');
      const worker = fork(workerPath, [], {
        execArgv: process.execArgv,
        env: {
          ...process.env,
          CHARTER_WORKER_PROMPT: EXP_PROMPTS.chapelEntrance,
          CHARTER_WORKER_TARGET_FRAMES: '48',
        },
      });

      let workerInteractionId = '';
      let interactionId = '';
      let framesEmitted: number;
      const workerWsEvents: SanitizedWsEvent[] = [];

      try {
        const res = await new Promise<{ interactionId: string; framesEmitted: number }>(
          (resolvePromise, rejectPromise) => {
            const timeout = setTimeout(() => {
              worker.kill('SIGKILL');
              rejectPromise(new Error('Exp 1B worker timed out (30s) before reaching 48 frames'));
            }, 30_000);

            worker.on(
              'message',
              (msg: {
                type?: string;
                interactionId?: string;
                framesEmitted?: number;
                event?: SanitizedWsEvent;
                message?: string;
              }) => {
                if (msg.type === 'INTERACTION_CREATED' && msg.interactionId) {
                  workerInteractionId = msg.interactionId;
                  activeLiveHandles.set(workerInteractionId, { interactionId: workerInteractionId });
                  spendGuard.attachInteractionId(session1bId, workerInteractionId);
                } else if (msg.type === 'WS_EVENT' && msg.event) {
                  workerWsEvents.push(msg.event);
                } else if (msg.type === 'REACHED_TARGET_FRAMES' && msg.interactionId) {
                  clearTimeout(timeout);
                  resolvePromise({
                    interactionId: msg.interactionId,
                    framesEmitted: msg.framesEmitted ?? 48,
                  });
                } else if (msg.type === 'WORKER_ERROR') {
                  clearTimeout(timeout);
                  rejectPromise(new Error(msg.message ?? 'Exp 1B worker error'));
                }
              },
            );
            worker.on('error', (err) => {
              clearTimeout(timeout);
              rejectPromise(err);
            });
            worker.on('exit', (code) => {
              if (!interactionId && code !== 0 && code !== null) {
                clearTimeout(timeout);
                rejectPromise(new Error(`Exp 1B worker exited early with code ${code}`));
              }
            });
          },
        );
        interactionId = res.interactionId;
        framesEmitted = res.framesEmitted;
      } catch (err) {
        worker.kill('SIGKILL');
        if (workerInteractionId) {
          await restCancelInteractionRaw(workerInteractionId, apiKey).catch(() => {});
          activeLiveHandles.delete(workerInteractionId);
        }
        throw err;
      }

      // Hard-kill child immediately (Win32 TerminateProcess — zero userland cleanup)
      worker.kill('SIGKILL');
      await sleep(1500);

      // Probe 1: Active REST POST /cancel
      const probe1 = await restCancelInteractionRaw(interactionId, apiKey);
      writeFileSync(
        resolve(EVIDENCE_DIR, 'exp1b-probe1-rest-cancel.json'),
        JSON.stringify({ interactionId, ...probe1 }, null, 2) + '\n',
        'utf8',
      );

      // Probe 2: Immediate WS Rescue-Attach + up to 1.0s listen (<=24 frames) + complete()
      let probe2 = await runRescueAttachProbe(ai, interactionId, 1000, true);
      let probe2RetriedAfter5s = false;
      if (!probe2.connected) {
        writeFileSync(
          resolve(EVIDENCE_DIR, 'exp1b-probe2-rescue-error-first.json'),
          JSON.stringify({ interactionId, connectError: probe2.connectError }, null, 2) + '\n',
          'utf8',
        );
        await sleep(5000);
        probe2RetriedAfter5s = true;
        probe2 = await runRescueAttachProbe(ai, interactionId, 1000, true);
      }
      writeFileSync(
        resolve(EVIDENCE_DIR, 'exp1b-probe2-ws-events.json'),
        JSON.stringify({ workerWsEvents, rescue: probe2 }, null, 2) + '\n',
        'utf8',
      );
      activeLiveHandles.delete(interactionId);

      // Probe 3: +10s post-complete zero-GET termination proof (connect rejects OR 0 new video frames)
      await sleep(10_000);
      const probe3 = await runRescueAttachProbe(ai, interactionId, 3000, false);
      writeFileSync(
        resolve(EVIDENCE_DIR, 'exp1b-probe3-verify.json'),
        JSON.stringify({ interactionId, verify: probe3 }, null, 2) + '\n',
        'utf8',
      );

      const probe3Passed = !probe3.connected || probe3.framesObserved === 0;
      const totalFramesObserved = framesEmitted + probe2.framesObserved + probe3.framesObserved;
      const outputTokens =
        probe2.extractedUsage.outputTokens ?? totalFramesObserved * GENIE4_TOKENS_PER_FRAME;
      const inputTokens = probe2.extractedUsage.inputTokens ?? 0;
      const actualCostUsd = computeActualGenie4CostUsd(outputTokens, inputTokens);

      spendGuard.settleSession({
        sessionId: session1bId,
        interactionId,
        framesEmitted: totalFramesObserved,
        totalOutputTokens: outputTokens,
        totalInputTokens: inputTokens,
        actualCostUsd,
        terminationReason: 'watchdog_cancel',
        status: probe3Passed ? 'completed' : 'failed',
      });

      experiments.exp1b = {
        interactionId,
        workerFramesBeforeKill: framesEmitted,
        probe1RestCancel: probe1,
        probe2Rescue: {
          connected: probe2.connected,
          retriedAfter5s: probe2RetriedAfter5s,
          connectError: probe2.connectError,
          framesBeforeComplete: probe2.framesObserved,
          terminalEventType: probe2.extractedUsage.terminalEventType,
          outputTokens: probe2.extractedUsage.outputTokens,
        },
        probe3ZeroGetVerify: {
          passed: probe3Passed,
          connected: probe3.connected,
          connectError: probe3.connectError,
          framesObserved: probe3.framesObserved,
          outputTokens: probe3.extractedUsage.outputTokens,
        },
        actualCostUsd,
      };
    }

    if (opts.only.has('exp2')) {
      // Frame-driven triggers (eliminating TTFF jitter):
      // frame 96 (4.0s) -> key_down: key_w; frame 384 (16.0s) -> key_up: key_w; frame 528 (22.0s) -> complete()
      const run2A = await runGenie4WsBurst({
        ai,
        apiKey,
        spendGuard,
        sessionId: `live-exp2a-${Date.now()}`,
        seed: { roomId: 'chapel-entrance', compiledPrompt: EXP_PROMPTS.chapelEntrance },
        targetSeconds: 22,
        artifactPrefix: 'exp2a-chapel-entrance',
        onFrame: async (frameNum, _jpegBuf, _elapsedMs, sendAction) => {
          if (frameNum === 96) {
            await sendAction({ event_type: 'user_action', action: 'key_down', input: 'key_w' });
          } else if (frameNum === 384) {
            await sendAction({ event_type: 'user_action', action: 'key_up', input: 'key_w' });
          }
        },
      });

      let frame24Buf: Buffer | null = null;
      const run2B = await runGenie4WsBurst({
        ai,
        apiKey,
        spendGuard,
        sessionId: `live-exp2b-${Date.now()}`,
        seed: { roomId: 'chapel-nave', compiledPrompt: EXP_PROMPTS.chapelNaveArch },
        targetSeconds: 22,
        artifactPrefix: 'exp2b-chapel-nave-arch',
        onFrame: async (frameNum, jpegBuf, _elapsedMs, sendAction) => {
          if (frameNum === 24) frame24Buf = jpegBuf;
          if (frameNum === 96) {
            await sendAction({ event_type: 'user_action', action: 'key_down', input: 'key_w' });
          } else if (frameNum === 384) {
            await sendAction({ event_type: 'user_action', action: 'key_up', input: 'key_w' });
          }
        },
      });

      if (frame24Buf) {
        const encoded = await encodeAnchorJpeg(frame24Buf, ANCHOR_MAX_BYTES);
        archAnchor = encoded.payload;
        archAnchorBuf = encoded.buffer;
        writeFileSync(anchorPath, archAnchorBuf);
      }

      experiments.exp2 = {
        mode: 'genie-4',
        exp2A: run2A,
        exp2B: run2B,
        extractedAnchorBytes: archAnchor?.byteLength ?? null,
      };
    }

    if (opts.only.has('exp3')) {
      if (!archAnchor && existsSync(anchorPath)) {
        const diskBuf = readFileSync(anchorPath);
        const enc = await encodeAnchorJpeg(diskBuf, ANCHOR_MAX_BYTES);
        archAnchor = enc.payload;
        archAnchorBuf = enc.buffer;
      }
      if (!archAnchor || !archAnchorBuf) {
        throw new Error('Exp 3 requires chapel-nave.arch.jpg from Exp 2B (run --only=exp2,exp3)');
      }

      // Avoid exact-string determinism trap: both Exp 3A (text-only) and Exp 3C (anchored) use the SAME
      // hydrated revisit prompt (Brother Aldric + dusk lantern shift), while Exp 3B tests pure anchor fidelity.
      const hydratedPrompt = EXP_PROMPTS.chapelNaveArch.replace(
        'Rule:',
        `${EXP_PROMPTS.brotherAldricInject} Warm amber lantern light now pools along the flagstones near the pillar. Rule:`,
      );

      let f1_3a: Buffer | null = null;
      const run3A = await runGenie4WsBurst({
        ai,
        apiKey,
        spendGuard,
        sessionId: `live-exp3a-${Date.now()}`,
        seed: { roomId: 'chapel-nave', compiledPrompt: hydratedPrompt },
        targetSeconds: 13,
        artifactPrefix: 'exp3a-text-only-hydrated',
        onFrame: (n, buf) => {
          if (n === 1) f1_3a = buf;
        },
      });

      let f1_3b: Buffer | null = null;
      const run3B = await runGenie4WsBurst({
        ai,
        apiKey,
        spendGuard,
        sessionId: `live-exp3b-${Date.now()}`,
        seed: { roomId: 'chapel-nave', compiledPrompt: EXP_PROMPTS.chapelNaveArch, seedImage: archAnchor },
        targetSeconds: 13,
        artifactPrefix: 'exp3b-anchored-base',
        onFrame: (n, buf) => {
          if (n === 1) f1_3b = buf;
        },
      });

      let f1_3c: Buffer | null = null;
      const run3C = await runGenie4WsBurst({
        ai,
        apiKey,
        spendGuard,
        sessionId: `live-exp3c-${Date.now()}`,
        seed: { roomId: 'chapel-nave', compiledPrompt: hydratedPrompt, seedImage: archAnchor },
        targetSeconds: 13,
        artifactPrefix: 'exp3c-anchored-hydrated-aldric',
        onFrame: (n, buf) => {
          if (n === 1) f1_3c = buf;
        },
      });

      const sim3A = f1_3a ? await computeImageCosineSimilarity(archAnchorBuf, f1_3a) : null;
      const sim3B = f1_3b ? await computeImageCosineSimilarity(archAnchorBuf, f1_3b) : null;
      const sim3C = f1_3c ? await computeImageCosineSimilarity(archAnchorBuf, f1_3c) : null;
      experiments.exp3 = {
        mode: 'genie-4',
        anchorBytes: archAnchor.byteLength,
        cosineSimilarity2Bvs3A_textOnlyHydrated: sim3A ? Number(sim3A.toFixed(4)) : null,
        cosineSimilarity2Bvs3B_anchoredBase: sim3B ? Number(sim3B.toFixed(4)) : null,
        cosineSimilarity2Bvs3C_anchoredHydrated: sim3C ? Number(sim3C.toFixed(4)) : null,
        exp3A: run3A,
        exp3B: run3B,
        exp3C: run3C,
      };
    }

    if (opts.only.has('exp4')) {
      // Frame-driven impulses + step-aligned keyframes (every 4th frame for 3.0s) + per-frame PCM RMS:
      // frame 96 (4.0s) -> Impulse 1 (sconce flare); frame 264 (11.0s) -> Impulse 2 (quoted speech); frame 456 (19.0s) -> complete()
      const run4A = await runGenie4WsBurst({
        ai,
        apiKey,
        spendGuard,
        sessionId: `live-exp4a-${Date.now()}`,
        seed: { roomId: 'crypt-chamber', compiledPrompt: EXP_PROMPTS.cryptChamber },
        targetSeconds: 19,
        artifactPrefix: 'exp4a-oneshot',
        denseKeyframeStartFrames: [96, 264],
        onFrame: async (frameNum, _buf, _elapsedMs, sendAction) => {
          if (frameNum === 96) {
            await sendAction(
              formatGenie4InputEvent({ kind: 'environment', text: EXP_PROMPTS.exp4ImpulseEnv }),
            );
          } else if (frameNum === 264) {
            await sendAction(
              formatGenie4InputEvent({ kind: 'npc_speech', text: EXP_PROMPTS.exp4ImpulseSpeech }),
            );
          }
        },
      });

      const run4B = await runGenie4WsBurst({
        ai,
        apiKey,
        spendGuard,
        sessionId: `live-exp4b-${Date.now()}`,
        seed: { roomId: 'crypt-chamber', compiledPrompt: EXP_PROMPTS.cryptChamber },
        targetSeconds: 19,
        artifactPrefix: 'exp4b-10x-burst',
        denseKeyframeStartFrames: [96, 264],
        onFrame: (frameNum, _buf, _elapsedMs, sendAction) => {
          if (frameNum === 96) {
            return sendTenXImpulseBurst(sendAction, {
              kind: 'environment',
              text: EXP_PROMPTS.exp4ImpulseEnv,
            });
          }
          if (frameNum === 264) {
            return sendTenXImpulseBurst(sendAction, {
              kind: 'npc_speech',
              text: EXP_PROMPTS.exp4ImpulseSpeech,
            });
          }
          return undefined;
        },
      });

      experiments.exp4 = { mode: 'genie-4', exp4A: run4A, exp4B: run4B };
    }
  }

  const finalLedger = spendGuard.getSnapshot();
  receipt.spendSummary = {
    cumulativeEstimatedUsd: finalLedger.cumulativeEstimatedUsd,
    cumulativeActualUsd: finalLedger.cumulativeActualUsd,
    sessionCount: finalLedger.sessions.length,
  };

  const receiptPath = resolve(EVIDENCE_DIR, 'spike-receipt.json');
  writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n', 'utf8');

  const mdLines = [
    `# Phase 0 Spike Report (${opts.backend})`,
    '',
    `- **Executed at:** ${receipt.executedAt}`,
    `- **Fixture:** \`spike/fixtures/chapel-threshold.json\` (${project.rooms.length} zones, startingRoomId=\`${project.startingRoomId}\`)`,
    `- **Cumulative Actual Spend:** $${finalLedger.cumulativeActualUsd.toFixed(4)} (cap: $${opts.maxSpendUsd.toFixed(2)})`,
    `- **Experiments Run:** ${Array.from(opts.only).join(', ')}`,
    '',
    'See `spike/evidence/spike-receipt.json` for full structured metrics.',
  ];
  writeFileSync(resolve(EVIDENCE_DIR, 'report.md'), mdLines.join('\n') + '\n', 'utf8');
  console.log(
    `[charter-worlds] Phase 0 spike (${opts.backend}) finished cleanly. Actual spend: $${finalLedger.cumulativeActualUsd.toFixed(4)}. Receipt: ${receiptPath}`,
  );
}

void main().catch((err) => {
  console.error('[charter-worlds] Spike failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
