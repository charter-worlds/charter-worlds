// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/sidecar-rpc.fuzz.test.ts
// Property-based & adversarial fuzzing for LSP Content-Length framing and state-patch security.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  LspFrameError,
  LspFrameReader,
  MAX_LSP_FRAME_BYTES,
  MAX_LSP_HEADER_BYTES,
  applyStatePatches,
  encodeLspFrame,
  type StatePatch,
} from '../../src/server/sidecar-bridge.js';

const NUM_RUNS = Math.max(10, Number(process.env.CHARTER_FUZZ_RUNS ?? 250));

describe('Fuzz: Sidecar LSP Frame Reader & State Patch Sandbox', () => {
  it('round-trips arbitrary JSON-RPC payloads across arbitrary chunk split boundaries', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            jsonrpc: fc.constant('2.0'),
            id: fc.integer({ min: 1, max: 100_000 }),
            method: fc.string({ minLength: 1, maxLength: 32 }),
            note: fc.string({ minLength: 0, maxLength: 64 }),
          }),
          { minLength: 1, maxLength: 6 },
        ),
        fc.array(fc.integer({ min: 1, max: 25 }), { minLength: 1, maxLength: 20 }),
        (messages, splitSizes) => {
          const combined = Buffer.concat(messages.map((m) => encodeLspFrame(m)));
          const decoded: Record<string, unknown>[] = [];
          const reader = new LspFrameReader((m) => decoded.push(m));

          let offset = 0;
          let stepIdx = 0;
          while (offset < combined.byteLength) {
            const len = splitSizes[stepIdx % splitSizes.length]!;
            stepIdx++;
            reader.push(combined.subarray(offset, Math.min(combined.byteLength, offset + len)));
            offset += len;
          }

          expect(decoded).toEqual(messages);
          expect(reader.bufferedBytes).toBe(0);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('bounds memory and rejects adversarial LSP byte streams without uncaught crashes', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.uint8Array({ minLength: 0, maxLength: 512 }),
          fc.integer({ min: MAX_LSP_FRAME_BYTES + 1, max: MAX_LSP_FRAME_BYTES * 4 }).map((n) =>
            new TextEncoder().encode(`Content-Length: ${n}\r\n\r\n{}`),
          ),
          fc.integer({ min: MAX_LSP_HEADER_BYTES + 16, max: MAX_LSP_HEADER_BYTES + 256 }).map((n) =>
            new Uint8Array(n).fill(0x41),
          ),
        ),
        (raw) => {
          const errors: Error[] = [];
          const reader = new LspFrameReader(
            () => {},
            (err) => errors.push(err),
          );
          reader.push(Buffer.from(raw));
          expect(reader.bufferedBytes).toBeLessThanOrEqual(MAX_LSP_HEADER_BYTES + MAX_LSP_FRAME_BYTES);
          for (const err of errors) {
            expect(err).toBeInstanceOf(LspFrameError);
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('never pollutes Object.prototype under arbitrary fuzz patch paths including prototype keys', () => {
    const keyArb = fc.oneof(
      fc.constant('__proto__'),
      fc.constant('constructor'),
      fc.constant('prototype'),
      fc.constant('toString'),
      fc.string({ minLength: 1, maxLength: 16 }),
      fc.integer({ min: -5, max: 10 }),
    );
    const patchArb: fc.Arbitrary<StatePatch> = fc.oneof(
      fc.record({
        op: fc.constant('set' as const),
        path: fc.array(keyArb, { minLength: 0, maxLength: 5 }),
        value: fc.oneof(fc.string({ maxLength: 16 }), fc.integer(), fc.boolean(), fc.constant(null)),
      }),
      fc.record({
        op: fc.constant('remove' as const),
        path: fc.array(keyArb, { minLength: 0, maxLength: 5 }),
      }),
    );

    const beforeKeys = new Set(Object.getOwnPropertyNames(Object.prototype));
    fc.assert(
      fc.property(fc.array(patchArb, { minLength: 1, maxLength: 15 }), (patches) => {
        const target: Record<string, unknown> = { zones: {} };
        applyStatePatches(target, patches);
        const afterKeys = Object.getOwnPropertyNames(Object.prototype);
        expect(afterKeys.length).toBe(beforeKeys.size);
        for (const k of afterKeys) {
          expect(beforeKeys.has(k)).toBe(true);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
