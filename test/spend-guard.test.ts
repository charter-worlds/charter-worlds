// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  computePcm16RmsDb,
  extractUsageFromTerminalEvent,
  sanitizeWsEvent,
} from '../src/server/ws-audit.js';
import {
  BudgetCapError,
  GENIE4_ESTIMATED_USD_PER_SEC,
  SpendGuard,
  computeActualGenie4CostUsd,
} from '../src/server/spend-guard.js';

interface InteractionGetResponse {
  id: string;
  status: string;
  usage?: {
    total_output_tokens?: number;
    totalOutputTokens?: number;
    output_tokens_by_modality?: Array<{ modality: string; tokens: number }>;
    outputTokensByModality?: Array<{ modality: string; tokens: number }>;
  };
}

const TERMINAL_CANCEL_STATUSES = new Set(['cancelled', 'canceled', 'failed', 'completed']);
const EXP1A_TOKEN_TOLERANCE = 1920;
const EXP1B_MAX_TOKENS_AFTER_CANCEL = 85_000;

function normalizeInteractionId(interactionId: string): string {
  return interactionId.trim().replace(/^interactions\//, '');
}

function extractVideoOrOutputTokens(res: InteractionGetResponse): number {
  const modalities = res.usage?.output_tokens_by_modality ?? res.usage?.outputTokensByModality;
  const byVideo = modalities?.find((m) => m.modality.toLowerCase() === 'video')?.tokens;
  const totalOut = res.usage?.total_output_tokens ?? res.usage?.totalOutputTokens;
  if (typeof byVideo === 'number') return byVideo;
  if (typeof totalOut === 'number') return totalOut;
  throw new Error(`Missing usage token counts on interaction ${res.id} (status=${res.status})`);
}

function evaluateExp1A(res: InteractionGetResponse, framesEmitted: number) {
  const reasons: string[] = [];
  const tokens = extractVideoOrOutputTokens(res);
  const expectedTokens = framesEmitted * 240;
  if (res.status !== 'completed') reasons.push(`Expected status "completed", got "${res.status}"`);
  const delta = Math.abs(tokens - expectedTokens);
  if (delta > EXP1A_TOKEN_TOLERANCE) {
    reasons.push(`Token mismatch: actual=${tokens}, expected=${expectedTokens} (delta=${delta})`);
  }
  return { passed: reasons.length === 0, reasons, tokens, expectedTokens, status: res.status };
}

function evaluateExp1B(settled: InteractionGetResponse, final30s: InteractionGetResponse) {
  const reasons: string[] = [];
  const settledTokens = extractVideoOrOutputTokens(settled);
  const finalTokens = extractVideoOrOutputTokens(final30s);
  if (!TERMINAL_CANCEL_STATUSES.has(settled.status)) {
    reasons.push(`Settled status "${settled.status}" is not a terminal status`);
  }
  if (final30s.status !== settled.status) {
    reasons.push(`Status changed between settled ("${settled.status}") and +30s ("${final30s.status}")`);
  }
  if (finalTokens !== settledTokens) {
    reasons.push(`BILLING LEAK DETECTED: tokens grew after /cancel (${settledTokens} -> ${finalTokens})`);
  }
  if (finalTokens > EXP1B_MAX_TOKENS_AFTER_CANCEL) {
    reasons.push(`Post-cancel token total ${finalTokens} exceeds ${EXP1B_MAX_TOKENS_AFTER_CANCEL} ceiling`);
  }
  return { passed: reasons.length === 0, reasons, tokens: finalTokens, status: final30s.status };
}

const tempDirs: string[] = [];

function createTempLedgerPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'charter-spend-'));
  tempDirs.push(dir);
  return join(dir, 'spend-ledger.json');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('SpendGuard ($18 hard cap, Tier 1 RPD, persistence) & Exp 1 assertions', () => {
  it('enforces $18.00 cumulative cap, burst cap, session cap, and persists across reloads', () => {
    const ledgerPath = createTempLedgerPath();
    const guard = new SpendGuard({
      ledgerPath,
      maxCumulativeSpendUsd: 18.0,
      maxSessionCostUsd: 3.5,
      maxBurstSeconds: 30,
      dailyRpdLimit: 50,
    });

    // Rejects burst > 30s
    expect(() =>
      guard.reserveSession({
        sessionId: 'too-long',
        providerId: 'genie-4',
        roomId: 'chapel-entrance',
        plannedBurstSec: 35,
        costPerSecUsd: GENIE4_ESTIMATED_USD_PER_SEC,
      }),
    ).toThrow(BudgetCapError);

    // Reserve and settle 5 x 30s sessions (~$15.12 actual)
    for (let i = 0; i < 5; i++) {
      const id = `sess-${i}`;
      guard.reserveSession({
        sessionId: id,
        providerId: 'genie-4',
        roomId: 'chapel-entrance',
        plannedBurstSec: 30,
        costPerSecUsd: GENIE4_ESTIMATED_USD_PER_SEC,
      });
      guard.settleSession({
        sessionId: id,
        framesEmitted: 720,
        totalOutputTokens: 720 * 240,
        terminationReason: 'user_freeze',
        status: 'completed',
      });
    }

    // Reload from disk and verify 6th 30s session (~$18.14 total) is BLOCKED by $18.00 hard cap
    const reloaded = new SpendGuard({
      ledgerPath,
      maxCumulativeSpendUsd: 18.0,
      maxSessionCostUsd: 3.5,
      maxBurstSeconds: 30,
      dailyRpdLimit: 50,
    });
    expect(reloaded.getSnapshot().cumulativeActualUsd).toBeCloseTo(15.12, 2);

    expect(() =>
      reloaded.reserveSession({
        sessionId: 'over-cap',
        providerId: 'genie-4',
        roomId: 'chapel-nave',
        plannedBurstSec: 30,
        costPerSecUsd: GENIE4_ESTIMATED_USD_PER_SEC,
      }),
    ).toThrow(/maxCumulativeSpendUsd/);

    // Stub ($0/s) sessions are never blocked by dollar caps
    const stubRes = reloaded.reserveSession({
      sessionId: 'stub-free',
      providerId: 'stub',
      roomId: 'chapel-nave',
      plannedBurstSec: 30,
      costPerSecUsd: 0,
    });
    expect(stubRes.reservedUsd).toBe(0);
  });

  it('enforces Tier 1 50 RPD daily cap and warns at 40+', () => {
    const guard = new SpendGuard({
      ledgerPath: createTempLedgerPath(),
      maxCumulativeSpendUsd: 500,
      maxSessionCostUsd: 10,
      maxBurstSeconds: 30,
      dailyRpdLimit: 50,
    });
    const fixedNow = new Date('2026-12-08T20:00:00Z');

    let warned = false;
    for (let i = 0; i < 50; i++) {
      const res = guard.reserveSession({
        sessionId: `rpd-${i}`,
        providerId: 'genie-4',
        roomId: 'chapel-entrance',
        plannedBurstSec: 1,
        costPerSecUsd: GENIE4_ESTIMATED_USD_PER_SEC,
        now: fixedNow,
      });
      if (res.rpdWarning) warned = true;
    }
    expect(warned).toBe(true);

    expect(() =>
      guard.reserveSession({
        sessionId: 'rpd-51',
        providerId: 'genie-4',
        roomId: 'chapel-entrance',
        plannedBurstSec: 1,
        costPerSecUsd: GENIE4_ESTIMATED_USD_PER_SEC,
        now: fixedNow,
      }),
    ).toThrow(/Daily Tier 1 RPD cap/);
  });

  it('computes exact Genie 4 token cost and evaluates Exp 1A / 1B pass & leak gates', () => {
    // 240 frames * 240 tokens = 57,600 tokens -> $1.008
    expect(computeActualGenie4CostUsd(57_600, 0)).toBeCloseTo(1.008, 4);

    expect(
      evaluateExp1A(
        { id: 'int-1a', status: 'completed', usage: { total_output_tokens: 58_560 } },
        240,
      ).passed,
    ).toBe(true);

    // Exp 1B clean cancel with zero token drift between settled and +30s
    expect(
      evaluateExp1B(
        { id: 'int-1b', status: 'cancelled', usage: { total_output_tokens: 61_440 } },
        { id: 'int-1b', status: 'cancelled', usage: { total_output_tokens: 61_440 } },
      ).passed,
    ).toBe(true);

    // Exp 1B leak detection (tokens grew after /cancel) MUST fail
    const leak = evaluateExp1B(
      { id: 'int-1b', status: 'cancelled', usage: { total_output_tokens: 61_440 } },
      { id: 'int-1b', status: 'cancelled', usage: { total_output_tokens: 120_000 } },
    );
    expect(leak.passed).toBe(false);
    expect(leak.reasons.join(' ')).toContain('BILLING LEAK DETECTED');

    // Resource prefix normalization & camelCase defensive usage extraction
    expect(normalizeInteractionId('interactions/abc123')).toBe('abc123');
    expect(normalizeInteractionId('abc123')).toBe('abc123');
    expect(
      extractVideoOrOutputTokens({
        id: 'int-camel',
        status: 'completed',
        usage: { totalOutputTokens: 57_600 },
      }),
    ).toBe(57_600);

    // WS event sanitization omits raw base64 media while preserving terminal usage
    const mediaEv = sanitizeWsEvent(
      { event_type: 'step.delta', delta: { type: 'video', data: Buffer.from('abc').toString('base64') } },
      100,
    );
    expect(mediaEv.delta).toEqual({ type: 'video', byteLength: 3, omitted: true });

    const extracted = extractUsageFromTerminalEvent([
      mediaEv,
      sanitizeWsEvent(
        {
          event_type: 'interaction.completed',
          interaction: { usage: { total_output_tokens: 17_280, total_input_tokens: 450 } },
        },
        3200,
      ),
    ]);
    expect(extracted.terminalEventType).toBe('interaction.completed');
    expect(extracted.outputTokens).toBe(17_280);
    expect(extracted.inputTokens).toBe(450);

    // PCM16 RMS dBFS helper (empty buffer + silence + loud tone)
    expect(computePcm16RmsDb(Buffer.alloc(0))).toBe(-100);
    expect(computePcm16RmsDb(Buffer.alloc(160))).toBe(-100);
    const loud = Buffer.alloc(160);
    for (let i = 0; i < 80; i++) loud.writeInt16LE(16384, i * 2);
    expect(computePcm16RmsDb(loud)).toBeCloseTo(-6.02, 1);

    // Modality-breakdown usage extraction
    const modalityUsage = extractUsageFromTerminalEvent([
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
    expect(modalityUsage.outputTokens).toBe(2400);
    expect(modalityUsage.inputTokens).toBe(100);

    // Per-session cost cap enforcement
    const capped = new SpendGuard({
      ledgerPath: createTempLedgerPath(),
      maxCumulativeSpendUsd: 50,
      maxSessionCostUsd: 0.5,
      maxBurstSeconds: 30,
      dailyRpdLimit: 10,
    });
    expect(() =>
      capped.reserveSession({
        sessionId: 'too-expensive',
        providerId: 'genie-4',
        roomId: 'r1',
        plannedBurstSec: 20,
        costPerSecUsd: GENIE4_ESTIMATED_USD_PER_SEC,
      }),
    ).toThrow(/maxSessionCostUsd/);
  });

  it('rejects NaN, non-finite, or negative cap configuration in SpendGuard constructor (F-7b240d57)', () => {
    const base = {
      ledgerPath: createTempLedgerPath(),
      maxCumulativeSpendUsd: 18,
      maxSessionCostUsd: 3.5,
      maxBurstSeconds: 30,
      dailyRpdLimit: 50,
    };
    expect(() => new SpendGuard({ ...base, maxBurstSeconds: Number.NaN })).toThrow(RangeError);
    expect(() => new SpendGuard({ ...base, maxBurstSeconds: 0 })).toThrow(RangeError);
    expect(() => new SpendGuard({ ...base, maxSessionCostUsd: Number.NaN })).toThrow(RangeError);
    expect(() => new SpendGuard({ ...base, maxCumulativeSpendUsd: -1 })).toThrow(RangeError);
    expect(() => new SpendGuard({ ...base, dailyRpdLimit: Number.POSITIVE_INFINITY })).toThrow(
      RangeError,
    );
    expect(() => new SpendGuard({ ...base, dailyRpdWarnThreshold: -5 })).toThrow(RangeError);
  });
});
