// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/stage-relay.fuzz.test.ts
// Property-based & adversarial fuzzing for Stage Relay inbound WebSocket JSON and binary frame parsing.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  STAGE_WS_MAX_PAYLOAD_BYTES,
  isValidPinSlot,
  parseClientStageControlFrame,
  parseWorkerFrame,
} from '../../src/server/stage-relay.js';
import { STAGE_BIN_JPEG, STAGE_BIN_PCM16 } from '../../src/shared/stage-protocol.js';
import { fuzzAssertOptions } from './fuzz-config.js';

const FUZZ_OPTIONS = fuzzAssertOptions(200);

const ALLOWED_CONTROLS = [
  'move_forward',
  'move_backward',
  'strafe_left',
  'strafe_right',
  'look_up',
  'look_down',
  'look_left',
  'look_right',
] as const;

describe('Fuzz: Stage Relay Inbound Frame Parsing & Validation', () => {
  it('validates isValidPinSlot strictly across arbitrary values without throwing', () => {
    fc.assert(
      fc.property(fc.anything(), (val) => {
        const ok = isValidPinSlot(val);
        expect(typeof ok).toBe('boolean');
        if (ok) {
          expect(typeof val).toBe('string');
          const s = val as string;
          const valid =
            s === 'canonical' ||
            s === 'architectural' ||
            (s.startsWith('entry:') && s.length > 6 && s.length <= 128) ||
            (s.startsWith('variant:') && s.length > 8 && s.length <= 128);
          expect(valid).toBe(true);
        }
      }),
      FUZZ_OPTIONS,
    );
  });

  it('enforces STAGE_WS_MAX_PAYLOAD_BYTES (256 KiB) cap on client control and worker text frames', () => {
    const oversized = Buffer.alloc(STAGE_WS_MAX_PAYLOAD_BYTES + 1, 0x20);
    oversized[0] = 0x7b; // '{'
    oversized[oversized.byteLength - 1] = 0x7d; // '}'

    const clientRes = parseClientStageControlFrame(oversized);
    expect(clientRes.ok).toBe(false);
    if (!clientRes.ok) {
      expect(clientRes.code).toBe('PAYLOAD_TOO_LARGE');
    }

    const workerRes = parseWorkerFrame(oversized, false);
    expect(workerRes.kind).toBe('ignore');
    if (workerRes.kind === 'ignore') {
      expect(workerRes.reason).toBe('PAYLOAD_TOO_LARGE');
    }
  });

  it('handles arbitrary strings, JSON values, and prototype-pollution payloads without unhandled errors or pollution', () => {
    const protoKeys = fc.constantFrom(
      '__proto__',
      'constructor',
      'prototype',
      'toString',
      'valueOf',
      'hasOwnProperty',
    );

    fc.assert(
      fc.property(
        fc.oneof(
          fc.string({ minLength: 0, maxLength: 300 }),
          fc.jsonValue().map((v) => JSON.stringify(v)),
          fc
            .tuple(protoKeys, fc.string({ maxLength: 40 }))
            .map(([k, v]) => `{"${k}":{"polluted":true},"type":"stage.control","control":"${k}","state":"${v}"}`),
          fc
            .tuple(protoKeys, fc.string({ maxLength: 40 }))
            .map(([k, v]) => `{"type":"stage.pin_frame","${k}":"canonical","slot":${JSON.stringify(v)}}`),
        ),
        (raw) => {
          const res = parseClientStageControlFrame(raw);
          expect(typeof res.ok).toBe('boolean');
          if (!res.ok) {
            expect(typeof res.code).toBe('string');
            expect(res.message.length).toBeGreaterThan(0);
          }
          expect(({} as Record<string, unknown>).polluted).toBeUndefined();
        },
      ),
      FUZZ_OPTIONS,
    );
  });

  it('accepts valid stage.control and stage.pin_frame messages and rejects invalid control/slot mutations', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALLOWED_CONTROLS),
        fc.constantFrom('down' as const, 'up' as const),
        fc.stringMatching(/^[a-zA-Z0-9_-]{1,40}$/),
        (control, state, slotSuffix) => {
          const validCtrl = parseClientStageControlFrame(
            JSON.stringify({ type: 'stage.control', control, state }),
          );
          expect(validCtrl.ok).toBe(true);

          const badCtrl = parseClientStageControlFrame(
            JSON.stringify({ type: 'stage.control', control: 'constructor', state }),
          );
          expect(badCtrl.ok).toBe(false);
          if (!badCtrl.ok) expect(badCtrl.code).toBe('INVALID_CONTROL');

          const validPin = parseClientStageControlFrame(
            JSON.stringify({ type: 'stage.pin_frame', slot: `entry:${slotSuffix}` }),
          );
          expect(validPin.ok).toBe(true);

          const tooLongPin = parseClientStageControlFrame(
            JSON.stringify({ type: 'stage.pin_frame', slot: `entry:${'a'.repeat(129)}` }),
          );
          expect(tooLongPin.ok).toBe(false);
          if (!tooLongPin.ok) expect(tooLongPin.code).toBe('INVALID_SLOT');
        },
      ),
      FUZZ_OPTIONS,
    );
  });

  it('routes arbitrary binary and text worker frames safely without throwing', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 0, maxLength: 512 }),
        fc.boolean(),
        (raw, isBinary) => {
          const res = parseWorkerFrame(raw, isBinary);
          if (isBinary) {
            if (raw.byteLength < 2) {
              expect(res.kind).toBe('ignore');
            } else if (raw[0] === STAGE_BIN_JPEG) {
              expect(res.kind).toBe('jpeg');
              if (res.kind === 'jpeg') {
                expect(res.payload.byteLength).toBe(raw.byteLength - 1);
              }
            } else if (raw[0] === STAGE_BIN_PCM16) {
              expect(res.kind).toBe('pcm16');
              if (res.kind === 'pcm16') {
                expect(res.payload.byteLength).toBe(raw.byteLength - 1);
              }
            } else {
              expect(res.kind).toBe('ignore');
            }
          } else {
            expect(['hello', 'error', 'ignore']).toContain(res.kind);
          }
        },
      ),
      FUZZ_OPTIONS,
    );
  });
});
