// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/spend-guard.ts
// Persistent spend ledger, Tier 1 RPD guard, and hard dollar caps for Genie 4 sessions.

import { randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname } from 'node:path';
import type { TerminationReason } from '../adapters/world-model-adapter.js';

export const GENIE4_TOKENS_PER_FRAME = 240;
export const GENIE4_FPS = 24;
export const GENIE4_FLUSH_TAIL_FRAMES = 8; // Empirically verified in Phase 0: complete() flushes 2 x 4-frame steps (+8 frames)
export const GENIE4_FLUSH_TAIL_TOKENS = GENIE4_FLUSH_TAIL_FRAMES * GENIE4_TOKENS_PER_FRAME; // 1,920 tokens
export const GENIE4_OUTPUT_USD_PER_MILLION_TOKENS = 17.5;
export const GENIE4_INPUT_USD_PER_MILLION_TOKENS = 1.5;
export const GENIE4_FLUSH_TAIL_USD = Number(
  ((GENIE4_FLUSH_TAIL_TOKENS * GENIE4_OUTPUT_USD_PER_MILLION_TOKENS) / 1_000_000).toFixed(6),
); // $0.0336
export const GENIE4_ESTIMATED_USD_PER_SEC =
  (GENIE4_TOKENS_PER_FRAME * GENIE4_FPS * GENIE4_OUTPUT_USD_PER_MILLION_TOKENS) / 1_000_000; // $0.1008/s

export interface SpendGuardConfig {
  ledgerPath: string;
  maxCumulativeSpendUsd: number; // e.g. 18.00 for Phase 0 spike
  maxSessionCostUsd: number; // e.g. 3.50
  maxBurstSeconds: number; // hard ceiling 90s in code
  dailyRpdLimit: number; // Tier 1 = 50 RPD (resets midnight PT)
  dailyRpdWarnThreshold?: number; // default 40
}

export interface LedgerSessionRecord {
  sessionId: string;
  interactionId?: string;
  providerId: string;
  roomId: string;
  startedAt: string;
  endedAt?: string;
  plannedBurstSec: number;
  reservedUsd: number;
  framesEmitted?: number;
  totalInputTokens?: number;
  totalOutputTokens?: number;
  actualCostUsd?: number;
  terminationReason?: TerminationReason;
  status: 'active' | 'completed' | 'cancelled' | 'failed';
}

export interface SpendLedgerData {
  schemaVersion: '1.0.0';
  cumulativeEstimatedUsd: number;
  cumulativeActualUsd: number;
  dailyRequestsByPacificDate: Record<string, number>;
  sessions: LedgerSessionRecord[];
}

export class BudgetCapError extends Error {
  readonly code: 'CUMULATIVE_CAP' | 'SESSION_CAP' | 'BURST_CAP' | 'DAILY_RPD_CAP';

  constructor(code: BudgetCapError['code'], message: string) {
    super(message);
    this.name = 'BudgetCapError';
    this.code = code;
  }
}

export function getPacificDateKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function computeActualGenie4CostUsd(
  totalOutputTokens: number,
  totalInputTokens: number = 0,
): number {
  if (!Number.isFinite(totalOutputTokens) || totalOutputTokens < 0) {
    throw new RangeError(
      `Invalid totalOutputTokens (${String(totalOutputTokens)}): expected a finite non-negative number`,
    );
  }
  if (!Number.isFinite(totalInputTokens) || totalInputTokens < 0) {
    throw new RangeError(
      `Invalid totalInputTokens (${String(totalInputTokens)}): expected a finite non-negative number`,
    );
  }
  const outUsd = (totalOutputTokens * GENIE4_OUTPUT_USD_PER_MILLION_TOKENS) / 1_000_000;
  const inUsd = (totalInputTokens * GENIE4_INPUT_USD_PER_MILLION_TOKENS) / 1_000_000;
  return Number((outUsd + inUsd).toFixed(6));
}

export function estimateBurstCostUsd(durationSec: number, costPerSecUsd: number): number {
  if (!Number.isFinite(costPerSecUsd) || costPerSecUsd < 0) {
    throw new BudgetCapError(
      'BURST_CAP',
      `Invalid costPerSecUsd (${String(costPerSecUsd)}): expected a finite non-negative number`,
    );
  }
  if (costPerSecUsd === 0) {
    if (!Number.isFinite(durationSec) || durationSec < 0) {
      throw new BudgetCapError(
        'BURST_CAP',
        `Invalid durationSec (${String(durationSec)}): expected a finite non-negative number`,
      );
    }
    return 0;
  }
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new BudgetCapError(
      'BURST_CAP',
      `Invalid durationSec (${String(durationSec)}): expected a finite positive number`,
    );
  }
  // Include empirical +8 frame (1,920 token = $0.0336) Genie 4 completion flush-tail reserve
  const flushTail = Math.abs(costPerSecUsd - GENIE4_ESTIMATED_USD_PER_SEC) < 1e-6 ? GENIE4_FLUSH_TAIL_USD : 0;
  return Number((durationSec * costPerSecUsd + flushTail).toFixed(6));
}

const LEDGER_LOCK_STALE_MS = 10_000;
const LEDGER_LOCK_TIMEOUT_MS = 5_000;
const LEDGER_LOCK_RETRY_MS = 10;

const SLEEP_ARRAY =
  typeof SharedArrayBuffer !== 'undefined' ? new Int32Array(new SharedArrayBuffer(4)) : null;

function sleepSync(ms: number): void {
  if (SLEEP_ARRAY) {
    Atomics.wait(SLEEP_ARRAY, 0, 0, ms);
    return;
  }
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    // fallback spin
  }
}

export class SpendGuard {
  private readonly config: Required<SpendGuardConfig>;
  private ledger: SpendLedgerData;

  constructor(config: SpendGuardConfig) {
    if (!Number.isFinite(config.maxBurstSeconds) || config.maxBurstSeconds <= 0) {
      throw new RangeError(
        `Invalid maxBurstSeconds (${String(config.maxBurstSeconds)}): expected a finite positive number`,
      );
    }
    if (!Number.isFinite(config.maxSessionCostUsd) || config.maxSessionCostUsd < 0) {
      throw new RangeError(
        `Invalid maxSessionCostUsd (${String(config.maxSessionCostUsd)}): expected a finite non-negative number`,
      );
    }
    if (!Number.isFinite(config.maxCumulativeSpendUsd) || config.maxCumulativeSpendUsd < 0) {
      throw new RangeError(
        `Invalid maxCumulativeSpendUsd (${String(config.maxCumulativeSpendUsd)}): expected a finite non-negative number`,
      );
    }
    if (!Number.isFinite(config.dailyRpdLimit) || config.dailyRpdLimit < 0) {
      throw new RangeError(
        `Invalid dailyRpdLimit (${String(config.dailyRpdLimit)}): expected a finite non-negative number`,
      );
    }
    if (
      config.dailyRpdWarnThreshold !== undefined &&
      (!Number.isFinite(config.dailyRpdWarnThreshold) || config.dailyRpdWarnThreshold < 0)
    ) {
      throw new RangeError(
        `Invalid dailyRpdWarnThreshold (${String(config.dailyRpdWarnThreshold)}): expected a finite non-negative number`,
      );
    }
    this.config = {
      ...config,
      maxBurstSeconds: Math.min(90, Math.max(1, config.maxBurstSeconds)),
      dailyRpdWarnThreshold: config.dailyRpdWarnThreshold ?? Math.max(1, config.dailyRpdLimit - 10),
    };
    this.ledger = this.loadLedger();
  }

  private loadLedger(): SpendLedgerData {
    if (existsSync(this.config.ledgerPath)) {
      const parsed = JSON.parse(readFileSync(this.config.ledgerPath, 'utf8')) as SpendLedgerData;
      return {
        schemaVersion: '1.0.0',
        cumulativeEstimatedUsd: parsed.cumulativeEstimatedUsd ?? 0,
        cumulativeActualUsd: parsed.cumulativeActualUsd ?? 0,
        dailyRequestsByPacificDate: parsed.dailyRequestsByPacificDate ?? {},
        sessions: parsed.sessions ?? [],
      };
    }
    return {
      schemaVersion: '1.0.0',
      cumulativeEstimatedUsd: 0,
      cumulativeActualUsd: 0,
      dailyRequestsByPacificDate: {},
      sessions: [],
    };
  }

  private reloadLedger(): void {
    this.ledger = this.loadLedger();
  }

  private withLedgerLock<T>(fn: () => T): T {
    const lockPath = `${this.config.ledgerPath}.lock`;
    mkdirSync(dirname(lockPath), { recursive: true });
    const deadline = Date.now() + LEDGER_LOCK_TIMEOUT_MS;
    let acquired = false;

    while (!acquired) {
      let fd: number | null = null;
      try {
        fd = openSync(lockPath, 'wx');
        try {
          writeSync(fd, `${process.pid}:${Date.now()}\n`, undefined, 'utf8');
        } finally {
          closeSync(fd);
        }
        acquired = true;
      } catch (err) {
        if (fd !== null) {
          try {
            rmSync(lockPath, { force: true });
          } catch {
            // ignore cleanup failure
          }
          throw err;
        }
        const code = (err as NodeJS.ErrnoException | null)?.code;
        if (code !== 'EEXIST') {
          throw err;
        }
        try {
          const st = statSync(lockPath);
          if (Date.now() - st.mtimeMs > LEDGER_LOCK_STALE_MS) {
            rmSync(lockPath, { force: true });
            continue;
          }
        } catch {
          // Lockfile vanished between openSync and statSync; retry immediately
          continue;
        }
        if (Date.now() >= deadline) {
          throw new Error(
            `Timed out waiting for spend ledger lock "${lockPath}" after ${LEDGER_LOCK_TIMEOUT_MS}ms`,
            { cause: err },
          );
        }
        sleepSync(LEDGER_LOCK_RETRY_MS);
      }
    }

    try {
      return fn();
    } finally {
      try {
        unlinkSync(lockPath);
      } catch {
        try {
          rmSync(lockPath, { force: true });
        } catch {
          // ignore cleanup failure if already removed
        }
      }
    }
  }

  private persist(): void {
    mkdirSync(dirname(this.config.ledgerPath), { recursive: true });
    const tmpPath = `${this.config.ledgerPath}.${process.pid}.${randomUUID()}.tmp`;
    const payload = JSON.stringify(this.ledger, null, 2) + '\n';
    try {
      const fd = openSync(tmpPath, 'wx');
      try {
        writeSync(fd, payload, undefined, 'utf8');
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      let lastRenameErr: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          renameSync(tmpPath, this.config.ledgerPath);
          lastRenameErr = null;
          break;
        } catch (err) {
          const code = (err as NodeJS.ErrnoException | null)?.code;
          if ((code === 'EPERM' || code === 'EBUSY') && attempt < 2) {
            lastRenameErr = err;
            continue;
          }
          throw err;
        }
      }
      if (lastRenameErr) throw lastRenameErr;
    } catch (err) {
      try {
        rmSync(tmpPath, { force: true });
      } catch {
        // ignore cleanup failure
      }
      throw err;
    }
  }

  getSnapshot(): SpendLedgerData {
    this.reloadLedger();
    return structuredClone(this.ledger);
  }

  private computeActiveCommittedSpendUsd(): number {
    return this.ledger.sessions.reduce((sum, s) => {
      if (typeof s.actualCostUsd === 'number') return sum + s.actualCostUsd;
      return sum + s.reservedUsd;
    }, 0);
  }

  getActiveCommittedSpendUsd(): number {
    this.reloadLedger();
    return this.computeActiveCommittedSpendUsd();
  }

  /**
   * Atomically verify and reserve budget BEFORE calling interactions.create.
   * Zero-cost providers (costPerSecUsd === 0) bypass dollar and RPD caps while still logging sessions.
   */
  reserveSession(params: {
    sessionId: string;
    providerId: string;
    roomId: string;
    plannedBurstSec: number;
    costPerSecUsd: number;
    now?: Date;
  }): { reservedUsd: number; rpdCountToday: number; rpdWarning: boolean } {
    const { sessionId, providerId, roomId, plannedBurstSec, costPerSecUsd, now = new Date() } = params;

    if (!Number.isFinite(costPerSecUsd) || costPerSecUsd < 0) {
      throw new BudgetCapError(
        'BURST_CAP',
        `Invalid costPerSecUsd (${String(costPerSecUsd)}): expected a finite non-negative number`,
      );
    }
    if (!Number.isFinite(plannedBurstSec) || plannedBurstSec <= 0) {
      throw new BudgetCapError(
        'BURST_CAP',
        `Invalid plannedBurstSec (${String(plannedBurstSec)}): expected a finite positive number`,
      );
    }

    const isPaid = costPerSecUsd > 0;

    if (isPaid && plannedBurstSec > this.config.maxBurstSeconds) {
      throw new BudgetCapError(
        'BURST_CAP',
        `Planned burst ${plannedBurstSec}s exceeds hard maxBurstSeconds (${this.config.maxBurstSeconds}s)`,
      );
    }

    // Acquire cross-process exclusive lockfile around reload -> cap checks -> persist so
    // concurrent processes or SpendGuard instances sharing ledgerPath cannot clobber reservations.
    return this.withLedgerLock(() => {
      this.reloadLedger();

      const reservedUsd = isPaid ? estimateBurstCostUsd(plannedBurstSec, costPerSecUsd) : 0;

      if (isPaid && reservedUsd > this.config.maxSessionCostUsd) {
        throw new BudgetCapError(
          'SESSION_CAP',
          `Reserved session cost $${reservedUsd.toFixed(2)} exceeds maxSessionCostUsd ($${this.config.maxSessionCostUsd.toFixed(2)})`,
        );
      }

      const committed = this.computeActiveCommittedSpendUsd();
      if (isPaid && committed + reservedUsd > this.config.maxCumulativeSpendUsd + 1e-9) {
        throw new BudgetCapError(
          'CUMULATIVE_CAP',
          `Projected spend $${(committed + reservedUsd).toFixed(2)} exceeds maxCumulativeSpendUsd ($${this.config.maxCumulativeSpendUsd.toFixed(2)})`,
        );
      }

      const dateKey = getPacificDateKey(now);
      const todayCount = this.ledger.dailyRequestsByPacificDate[dateKey] ?? 0;
      if (isPaid && todayCount + 1 > this.config.dailyRpdLimit) {
        throw new BudgetCapError(
          'DAILY_RPD_CAP',
          `Daily Tier 1 RPD cap reached (${todayCount}/${this.config.dailyRpdLimit} on ${dateKey} PT)`,
        );
      }

      const nextCount = isPaid ? todayCount + 1 : todayCount;
      if (isPaid) {
        this.ledger.dailyRequestsByPacificDate[dateKey] = nextCount;
        this.ledger.cumulativeEstimatedUsd = Number((this.ledger.cumulativeEstimatedUsd + reservedUsd).toFixed(6));
      }

      this.ledger.sessions.push({
        sessionId,
        providerId,
        roomId,
        startedAt: now.toISOString(),
        plannedBurstSec,
        reservedUsd,
        status: 'active',
      });
      this.persist();

      return {
        reservedUsd,
        rpdCountToday: nextCount,
        rpdWarning: isPaid && nextCount >= this.config.dailyRpdWarnThreshold,
      };
    });
  }

  attachInteractionId(sessionId: string, interactionId: string): void {
    this.withLedgerLock(() => {
      this.reloadLedger();
      const rec = this.ledger.sessions.find((s) => s.sessionId === sessionId);
      if (!rec) return;
      rec.interactionId = interactionId;
      this.persist();
    });
  }

  settleSession(params: {
    sessionId: string;
    interactionId?: string;
    framesEmitted: number;
    totalOutputTokens?: number;
    totalInputTokens?: number;
    actualCostUsd?: number;
    terminationReason: TerminationReason;
    status: 'completed' | 'cancelled' | 'failed';
    now?: Date;
  }): LedgerSessionRecord {
    if (!Number.isFinite(params.framesEmitted) || params.framesEmitted < 0) {
      throw new RangeError(
        `Invalid framesEmitted (${String(params.framesEmitted)}): expected a finite non-negative number`,
      );
    }
    if (
      params.totalOutputTokens !== undefined &&
      (!Number.isFinite(params.totalOutputTokens) || params.totalOutputTokens < 0)
    ) {
      throw new RangeError(
        `Invalid totalOutputTokens (${String(params.totalOutputTokens)}): expected a finite non-negative number`,
      );
    }
    if (
      params.totalInputTokens !== undefined &&
      (!Number.isFinite(params.totalInputTokens) || params.totalInputTokens < 0)
    ) {
      throw new RangeError(
        `Invalid totalInputTokens (${String(params.totalInputTokens)}): expected a finite non-negative number`,
      );
    }
    if (
      params.actualCostUsd !== undefined &&
      (!Number.isFinite(params.actualCostUsd) || params.actualCostUsd < 0)
    ) {
      throw new RangeError(
        `Invalid actualCostUsd (${String(params.actualCostUsd)}): expected a finite non-negative number`,
      );
    }

    return this.withLedgerLock(() => {
      this.reloadLedger();
      const rec = this.ledger.sessions.find((s) => s.sessionId === params.sessionId);
      if (!rec) {
        throw new Error(`Unknown sessionId "${params.sessionId}" in SpendGuard.settleSession`);
      }
      if (params.interactionId) rec.interactionId = params.interactionId;
      rec.endedAt = (params.now ?? new Date()).toISOString();
      rec.framesEmitted = params.framesEmitted;
      rec.totalOutputTokens = params.totalOutputTokens;
      rec.totalInputTokens = params.totalInputTokens;
      rec.terminationReason = params.terminationReason;
      rec.status = params.status;

      const computedActual =
        typeof params.actualCostUsd === 'number'
          ? params.actualCostUsd
          : typeof params.totalOutputTokens === 'number'
            ? computeActualGenie4CostUsd(params.totalOutputTokens, params.totalInputTokens ?? 0)
            : rec.reservedUsd;

      rec.actualCostUsd = computedActual;
      this.ledger.cumulativeActualUsd = Number(
        this.ledger.sessions
          .reduce((sum, s) => sum + (s.actualCostUsd ?? 0), 0)
          .toFixed(6),
      );
      this.persist();
      return structuredClone(rec);
    });
  }
}
