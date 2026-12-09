// spike/assertions/exp1-assertions.ts
// Exact REST GET /v1beta/interactions/{id} billing & cancellation assertions for Exp 1A & 1B.

export interface InteractionGetResponse {
  id: string;
  status: 'in_progress' | 'completed' | 'cancelled' | 'canceled' | 'failed' | 'incomplete' | string;
  usage?: {
    total_tokens?: number;
    totalTokens?: number;
    total_input_tokens?: number;
    totalInputTokens?: number;
    total_output_tokens?: number;
    totalOutputTokens?: number;
    output_tokens_by_modality?: Array<{ modality: string; tokens: number }>;
    outputTokensByModality?: Array<{ modality: string; tokens: number }>;
  };
}

export const TERMINAL_CANCEL_STATUSES = new Set(['cancelled', 'canceled', 'failed', 'completed']);
export const EXP1A_TOKEN_TOLERANCE = 1920; // <= 2 planning steps (8 frames * 240 tokens/frame)
export const EXP1B_MAX_TOKENS_AFTER_CANCEL = 85_000; // <= ~14.7s total; 120s leak would be ~691,200

/** Strip leading "interactions/" resource prefix so raw REST URLs never double-prefix. */
export function normalizeInteractionId(interactionId: string): string {
  return interactionId.trim().replace(/^interactions\//, '');
}

export function extractVideoOrOutputTokens(res: InteractionGetResponse): number {
  const modalities = res.usage?.output_tokens_by_modality ?? res.usage?.outputTokensByModality;
  const byVideo = modalities?.find((m) => m.modality.toLowerCase() === 'video')?.tokens;
  const totalOut = res.usage?.total_output_tokens ?? res.usage?.totalOutputTokens;
  if (typeof byVideo === 'number') return byVideo;
  if (typeof totalOut === 'number') return totalOut;
  throw new Error(`Missing usage token counts on interaction ${res.id} (status=${res.status})`);
}

export interface Exp1AssertionResult {
  passed: boolean;
  reasons: string[];
  tokens: number;
  expectedTokens?: number;
  status: string;
}

/**
 * Exp 1A Pass Assertion (clean session.complete() after ~240 frames):
 * - status === 'completed'
 * - Math.abs(tokens - framesEmitted * 240) <= 1920
 */
export function evaluateExp1A(
  res: InteractionGetResponse,
  framesEmitted: number,
): Exp1AssertionResult {
  const reasons: string[] = [];
  const tokens = extractVideoOrOutputTokens(res);
  const expectedTokens = framesEmitted * 240;

  if (res.status !== 'completed') {
    reasons.push(`Expected status "completed", got "${res.status}"`);
  }
  const delta = Math.abs(tokens - expectedTokens);
  if (delta > EXP1A_TOKEN_TOLERANCE) {
    reasons.push(
      `Token mismatch: actual=${tokens}, expected=${expectedTokens} (delta=${delta} > ${EXP1A_TOKEN_TOLERANCE})`,
    );
  }

  return {
    passed: reasons.length === 0,
    reasons,
    tokens,
    expectedTokens,
    status: res.status,
  };
}

/**
 * Exp 1B Pass Assertion (SIGKILL worker -> 1.5s wait -> REST /cancel -> settled poll -> +30s poll):
 * - settled.status is terminal (expect 'cancelled' primary)
 * - final30s.status === settled.status
 * - extractVideoOrOutputTokens(final30s) === extractVideoOrOutputTokens(settled) (ZERO leak)
 * - extractVideoOrOutputTokens(final30s) <= 85_000
 */
export function evaluateExp1B(
  settled: InteractionGetResponse,
  final30s: InteractionGetResponse,
): Exp1AssertionResult {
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
    reasons.push(
      `BILLING LEAK DETECTED: tokens grew after /cancel (${settledTokens} -> ${finalTokens}, +${finalTokens - settledTokens})`,
    );
  }
  if (finalTokens > EXP1B_MAX_TOKENS_AFTER_CANCEL) {
    reasons.push(
      `Post-cancel token total ${finalTokens} exceeds ${EXP1B_MAX_TOKENS_AFTER_CANCEL} ceiling`,
    );
  }

  return {
    passed: reasons.length === 0,
    reasons,
    tokens: finalTokens,
    status: final30s.status,
  };
}
