// spike/exp1b-worker.ts
// Isolated child process for Exp 1B (default 48 frames / 2.0s).
// Parent hard-kills this process via worker.kill('SIGKILL') (Win32 TerminateProcess)
// once targetFrames are emitted, guaranteeing zero userland ws Close frames or SDK teardown.

import { GoogleGenAI } from '@google/genai';
import { sanitizeWsEvent } from './ws-audit.js';

const apiKey = process.env.GEMINI_API_KEY;
const promptText = process.env.CHARTER_WORKER_PROMPT;
const targetFrames = Number(process.env.CHARTER_WORKER_TARGET_FRAMES ?? '48');

if (!apiKey || !promptText) {
  console.error('[exp1b-worker] Missing GEMINI_API_KEY or CHARTER_WORKER_PROMPT');
  process.exit(2);
}

async function main(): Promise<void> {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { apiVersion: 'v1beta' },
  });

  const interaction = await ai.interactions.create({
    model: 'genie-4',
    api_version: 'v1beta',
  } as Parameters<typeof ai.interactions.create>[0]);

  const interactionId = (interaction as { id: string }).id;
  process.send?.({ type: 'INTERACTION_CREATED', interactionId });

  const session = await ai.interactions.connect(interactionId, {
    transport: 'websocket',
    api_version: 'v1beta',
  });

  await session.send({
    event_type: 'world_setup',
    world_prompt: { text: promptText },
  });

  let framesEmitted = 0;
  let notifiedTarget = false;
  const startedAt = Date.now();

  for await (const rawEvent of session.receive()) {
    const ev = rawEvent as {
      event_type?: string;
      delta?: { type?: string };
      error?: { message?: string };
      message?: string;
    };

    if (ev.event_type !== 'step.delta') {
      process.send?.({
        type: 'WS_EVENT',
        event: sanitizeWsEvent(ev, Date.now() - startedAt),
      });
    }

    if (ev.event_type === 'error' || ev.event_type === 'interaction.error') {
      process.send?.({
        type: 'WORKER_ERROR',
        message: ev.error?.message ?? ev.message ?? JSON.stringify(ev),
      });
      process.exit(1);
    }

    if (ev.event_type === 'step.delta' && ev.delta?.type === 'video') {
      framesEmitted += 1;
      if (!notifiedTarget && framesEmitted >= targetFrames) {
        notifiedTarget = true;
        process.send?.({
          type: 'REACHED_TARGET_FRAMES',
          interactionId,
          framesEmitted,
        });
      }
    }
  }
}

void main().catch((err) => {
  process.send?.({
    type: 'WORKER_ERROR',
    message: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
