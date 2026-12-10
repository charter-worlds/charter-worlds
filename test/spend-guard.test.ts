// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  evaluateExp1A,
  evaluateExp1B,
  extractVideoOrOutputTokens,
  normalizeInteractionId,
} from '../spike/assertions/exp1-assertions.js';
import {
  computePcm16RmsDb,
  extractUsageFromTerminalEvent,
  sanitizeWsEvent,
} from '../spike/ws-audit.js';
import {
  BudgetCapError,
  GENIE4_ESTIMATED_USD_PER_SEC,
  SpendGuard,
  computeActualGenie4CostUsd,
} from '../src/server/spend-guard.js';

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

    // PCM16 RMS dBFS helper
    expect(computePcm16RmsDb(Buffer.alloc(160))).toBe(-100);
    const loud = Buffer.alloc(160);
    for (let i = 0; i < 80; i++) loud.writeInt16LE(16384, i * 2);
    expect(computePcm16RmsDb(loud)).toBeCloseTo(-6.02, 1);
  });
});
