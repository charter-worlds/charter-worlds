// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/ws-audit.ts
// Non-media WebSocket event logger & terminal usage extractor for live genie-4 sessions
// (since GET /v1beta/interactions/{id} returns 500 on ephemeral genie-4 interactions).

export interface SanitizedWsEvent {
  tsMs: number;
  event_type?: string;
  [key: string]: unknown;
}

export interface ExtractedWsUsage {
  terminalEventType: string | null;
  rawUsage: Record<string, unknown> | null;
  outputTokens: number | null;
  inputTokens: number | null;
  inputTokensByModality: Array<{ modality?: string; tokens?: number }> | null;
  outputTokensByModality: Array<{ modality?: string; tokens?: number }> | null;
}

/** Compute RMS level in dBFS for a signed 16-bit LE PCM audio chunk (returns -100 dBFS for silence). */
export function computePcm16RmsDb(pcmBuf: Buffer): number {
  const sampleCount = Math.floor(pcmBuf.byteLength / 2);
  if (sampleCount === 0) return -100;
  let sumSq = 0;
  for (let i = 0; i < sampleCount; i++) {
    const sample = pcmBuf.readInt16LE(i * 2) / 32768;
    sumSq += sample * sample;
  }
  const rms = Math.sqrt(sumSq / sampleCount);
  if (rms <= 1e-5) return -100;
  return Number((20 * Math.log10(rms)).toFixed(2));
}

export function sanitizeWsEvent(ev: unknown, tsMs: number): SanitizedWsEvent {
  const obj = (ev && typeof ev === 'object' ? ev : {}) as Record<string, unknown>;
  const delta = obj.delta as { type?: string; data?: string } | undefined;
  if (obj.event_type === 'step.delta' && delta && typeof delta.data === 'string') {
    return {
      tsMs,
      event_type: 'step.delta',
      delta: {
        type: delta.type ?? 'unknown',
        byteLength: Buffer.byteLength(delta.data, 'base64'),
        omitted: true,
      },
    };
  }
  return { tsMs, ...obj };
}

export function extractUsageFromTerminalEvent(events: SanitizedWsEvent[]): ExtractedWsUsage {
  const term = [...events]
    .reverse()
    .find(
      (e) =>
        e.event_type === 'interaction.completed' ||
        e.event_type === 'interaction.cancelled' ||
        e.event_type === 'interaction.canceled',
    );

  const interaction = term?.interaction as Record<string, unknown> | undefined;
  const usage = (interaction?.usage ?? term?.usage ?? null) as Record<string, unknown> | null;

  const modalities = (usage?.output_tokens_by_modality ??
    usage?.outputTokensByModality) as Array<{ modality?: string; tokens?: number }> | undefined;
  const videoModality = modalities?.find(
    (m) => typeof m.modality === 'string' && m.modality.toLowerCase() === 'video',
  )?.tokens;

  const rawTotalOut = usage?.total_output_tokens ?? usage?.totalOutputTokens;
  const outputTokens =
    typeof videoModality === 'number'
      ? videoModality
      : typeof rawTotalOut === 'number'
        ? rawTotalOut
        : null;

  const rawTotalIn = usage?.total_input_tokens ?? usage?.totalInputTokens;
  const inputTokens = typeof rawTotalIn === 'number' ? rawTotalIn : null;
  const inputModalities = (usage?.input_tokens_by_modality ??
    usage?.inputTokensByModality ??
    null) as Array<{ modality?: string; tokens?: number }> | null;

  return {
    terminalEventType: (term?.event_type as string | undefined) ?? null,
    rawUsage: usage,
    outputTokens,
    inputTokens,
    inputTokensByModality: inputModalities,
    outputTokensByModality: modalities ?? null,
  };
}
