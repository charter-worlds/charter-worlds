// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/fuzz-config.ts
// Shared environment parsing for fast-check fuzz suites (CHARTER_FUZZ_RUNS, legacy FUZZ_RUNS, CW_FUZZ_SEED).

function parseFinitePositiveInt(raw: string | undefined, varName: string): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    console.warn(`[fuzz-config] Ignoring invalid ${varName}="${raw}"; expected a finite positive integer.`);
    return undefined;
  }
  const floored = Math.floor(parsed);
  if (floored < 1) {
    console.warn(`[fuzz-config] Ignoring invalid ${varName}="${raw}"; expected an integer >= 1.`);
    return undefined;
  }
  return floored;
}

function parseFiniteInt(raw: string | undefined, varName: string): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    console.warn(`[fuzz-config] Ignoring invalid ${varName}="${raw}"; expected a finite integer.`);
    return undefined;
  }
  return Math.trunc(parsed);
}

/**
 * Resolves the fuzz run count from `CHARTER_FUZZ_RUNS` (falling back to legacy `FUZZ_RUNS`
 * when `CHARTER_FUZZ_RUNS` is unset), validated with `Number.isFinite()` and clamped to
 * positive integers `>= minRuns`.
 */
export function resolveFuzzRuns(defaultRuns: number, minRuns = 10): number {
  const safeMin = Math.max(1, Math.floor(Number.isFinite(minRuns) && minRuns >= 1 ? minRuns : 1));
  const safeDefault = Math.max(
    safeMin,
    Math.floor(Number.isFinite(defaultRuns) && defaultRuns > 0 ? defaultRuns : safeMin),
  );
  const usingPrimary = process.env.CHARTER_FUZZ_RUNS !== undefined;
  const raw = usingPrimary ? process.env.CHARTER_FUZZ_RUNS : process.env.FUZZ_RUNS;
  const varName = usingPrimary ? 'CHARTER_FUZZ_RUNS' : 'FUZZ_RUNS';
  const parsed = parseFinitePositiveInt(raw, varName);
  if (parsed === undefined) {
    return safeDefault;
  }
  return Math.max(safeMin, parsed);
}

/**
 * Resolves an optional integer `CW_FUZZ_SEED` validated with `Number.isFinite()`.
 */
export function resolveFuzzSeed(): number | undefined {
  return parseFiniteInt(process.env.CW_FUZZ_SEED, 'CW_FUZZ_SEED');
}

/**
 * Builds fast-check `fc.assert` options with validated `numRuns` and optional `seed`.
 */
export function fuzzAssertOptions(
  defaultRuns: number,
  extra?: { minRuns?: number; interruptAfterTimeLimit?: number },
): { numRuns: number; seed?: number; interruptAfterTimeLimit?: number } {
  const { minRuns = 10, interruptAfterTimeLimit } = extra ?? {};
  const seed = resolveFuzzSeed();
  return {
    numRuns: resolveFuzzRuns(defaultRuns, minRuns),
    ...(seed !== undefined ? { seed } : {}),
    ...(interruptAfterTimeLimit !== undefined ? { interruptAfterTimeLimit } : {}),
  };
}
