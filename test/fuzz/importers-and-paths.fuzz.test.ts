// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/importers-and-paths.fuzz.test.ts
// Property-based & adversarial fuzzing for path containment, world-forge importer, prompt compiler, and CLI parser.

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { CliExitError, isLoopbackHost, parseCliArgs } from '../../src/server/cli.js';
import { PathContainmentError, resolveContainedPath } from '../../src/server/path-guard.js';
import { compileRoomSeed, lintWorldSeed } from '../../src/shared/prompt-compiler.js';
import { WalkWorldProjectSchema } from '../../src/shared/schema.js';
import { importFromWorldForge } from '../../src/shared/wf-importer.js';

const NUM_RUNS = Math.max(10, Number(process.env.CHARTER_FUZZ_RUNS ?? 250));
const fuzzRoot = mkdtempSync(join(tmpdir(), 'charter-path-fuzz-'));
const fuzzRootReal = realpathSync(fuzzRoot);

afterAll(() => {
  rmSync(fuzzRoot, { recursive: true, force: true });
});

describe('Fuzz: Path Containment, World-Forge Importer, Prompt Compiler & CLI Parser', () => {
  it('never resolves any fuzzed relative path outside the canonical base directory', () => {
    const adversarialPathArb = fc.oneof(
      fc.string({ minLength: 0, maxLength: 80 }),
      fc
        .array(
          fc.oneof(
            fc.constant('..'),
            fc.constant('.'),
            fc.constant('client-evil'),
            fc.constant('anchors'),
            fc.constant('room.jpg'),
            fc.constant('a\0b'),
            fc.constant('C:\\Windows\\win.ini'),
            fc.constant('\\\\server\\share'),
            fc.string({ minLength: 1, maxLength: 12 }),
          ),
          { minLength: 1, maxLength: 6 },
        )
        .map((parts) => parts.join('/')),
    );

    fc.assert(
      fc.property(adversarialPathArb, (relPath) => {
        try {
          const resolved = resolveContainedPath(fuzzRootReal, relPath);
          const rel = relative(fuzzRootReal, resolved);
          expect(isAbsolute(rel)).toBe(false);
          expect(rel === '..' || rel.startsWith('..\\') || rel.startsWith('../')).toBe(false);
        } catch (err) {
          expect(err).toBeInstanceOf(PathContainmentError);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('handles arbitrary semi-structured world-forge JSON payloads safely and produces valid projects', () => {
    const wfLikeArb = fc.record({
      id: fc.string({ minLength: 0, maxLength: 32 }),
      name: fc.string({ minLength: 0, maxLength: 48 }),
      genre: fc.oneof(fc.constant('dark fantasy'), fc.constant('cyberpunk'), fc.string({ maxLength: 24 })),
      tones: fc.array(fc.string({ minLength: 1, maxLength: 16 }), { maxLength: 4 }),
      zones: fc.array(
        fc.record({
          id: fc.string({ minLength: 1, maxLength: 24 }),
          name: fc.string({ minLength: 1, maxLength: 32 }),
          description: fc.string({ maxLength: 80 }),
          gridX: fc.integer({ min: -20, max: 20 }),
          gridY: fc.integer({ min: -20, max: 20 }),
          gridWidth: fc.integer({ min: -2, max: 20 }),
          gridHeight: fc.integer({ min: -2, max: 20 }),
          light: fc.integer({ min: 0, max: 10 }),
          noise: fc.integer({ min: 0, max: 10 }),
        }),
        { minLength: 1, maxLength: 5 },
      ),
      connections: fc.array(
        fc.record({
          fromZoneId: fc.string({ minLength: 1, maxLength: 24 }),
          toZoneId: fc.string({ minLength: 1, maxLength: 24 }),
          kind: fc.oneof(
            fc.constant('door'),
            fc.constant('passage'),
            fc.constant('stairs'),
            fc.constant('warp'),
            fc.string({ maxLength: 12 }),
          ),
          bidirectional: fc.boolean(),
        }),
        { maxLength: 6 },
      ),
    });

    fc.assert(
      fc.property(wfLikeArb, (wfJson) => {
        const { project, report } = importFromWorldForge(wfJson);
        const validated = WalkWorldProjectSchema.parse(project);
        expect(validated.rooms.length).toBeGreaterThanOrEqual(1);
        expect(Array.isArray(report.kept)).toBe(true);

        const firstRoom = validated.rooms[0]!;
        const seed = compileRoomSeed(validated, firstRoom.id);
        const lint = lintWorldSeed(seed);
        expect(typeof lint.ok).toBe('boolean');
        expect(seed.compiledPrompt.length).toBeGreaterThan(20);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('enforces port bounds and loopback safety across arbitrary CLI argv arrays', () => {
    const argvArb = fc.array(
      fc.oneof(
        fc.constant('--help'),
        fc.constant('--version'),
        fc.constant('--debug'),
        fc.constant('--allow-non-loopback'),
        fc.constant('--port'),
        fc.constant('--host'),
        fc.constant('--data-dir'),
        fc.constant('--log-level'),
        fc.constant('4310'),
        fc.constant('99999'),
        fc.constant('-1'),
        fc.constant('127.0.0.1'),
        fc.constant('0.0.0.0'),
        fc.constant('silent'),
        fc.constant('badlevel'),
        fc.string({ minLength: 0, maxLength: 20 }),
      ),
      { minLength: 0, maxLength: 8 },
    );

    fc.assert(
      fc.property(argvArb, (argv) => {
        try {
          const opts = parseCliArgs(argv);
          expect(Number.isInteger(opts.port)).toBe(true);
          expect(opts.port).toBeGreaterThanOrEqual(0);
          expect(opts.port).toBeLessThanOrEqual(65535);
          if (!opts.help && !opts.version && !opts.allowNonLoopback) {
            expect(isLoopbackHost(opts.host)).toBe(true);
          }
        } catch (err) {
          expect(err).toBeInstanceOf(CliExitError);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
