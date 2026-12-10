// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/zip-writer.fuzz.test.ts
// Direct fast-check property-based & adversarial fuzzing for write-only PKZIP encoder and PR 5C CLI parsers.

import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CliExitError, parseExportArgs, parsePlayArgs } from '../../src/server/cli.js';
import {
  ZipWriterError,
  encodeDeterministicZip,
  validateZipEntryPath,
} from '../../src/server/zip-writer.js';

const NUM_RUNS = Math.max(10, Number(process.env.CHARTER_FUZZ_RUNS ?? 250));

describe('Fuzz: Write-Only Deterministic PKZIP Writer & Player CLI Parsers', () => {
  it('encodes arbitrary file sets deterministically regardless of input order with valid PKZIP structure & CRC-32', () => {
    const safeSegArb = fc.stringMatching(/^[a-z0-9][a-z0-9_-]{0,14}$/);
    const extArb = fc.constantFrom('.html', '.js', '.json', '.ply', '.spz', '.jpg', '.css');
    const pathArb = fc
      .tuple(fc.array(safeSegArb, { minLength: 0, maxLength: 2 }), safeSegArb, extArb)
      .map(([dirs, name, ext]) => (dirs.length ? `${dirs.join('/')}/${name}${ext}` : `${name}${ext}`));

    const entryArb = fc.record({
      path: pathArb,
      bytes: fc.uint8Array({ minLength: 0, maxLength: 1024 }),
    });

    fc.assert(
      fc.property(
        fc.uniqueArray(entryArb, { selector: (e) => e.path, minLength: 1, maxLength: 8 }),
        (entries) => {
          const forward = entries.map((e) => ({ path: e.path, data: Buffer.from(e.bytes) }));
          const reversed = [...forward].reverse();

          const zipA = encodeDeterministicZip(forward);
          const zipB = encodeDeterministicZip(reversed);

          const shaA = createHash('sha256').update(zipA).digest('hex');
          const shaB = createHash('sha256').update(zipB).digest('hex');
          expect(shaA).toBe(shaB);

          // Verify EOCD trailer at the end of the ZIP archive
          const eocdOffset = zipA.byteLength - 22;
          expect(zipA.readUInt32LE(eocdOffset)).toBe(0x06054b50);
          const totalEntries = zipA.readUInt16LE(eocdOffset + 10);
          expect(totalEntries).toBe(forward.length);

          // Walk Central Directory headers and check CRC-32 + sizes match source buffers
          const cdOffset = zipA.readUInt32LE(eocdOffset + 16);
          const byPath = new Map(forward.map((f) => [f.path, f.data]));
          let pos = cdOffset;
          for (let i = 0; i < totalEntries; i++) {
            expect(zipA.readUInt32LE(pos)).toBe(0x02014b50);
            const expectedCrc = zipA.readUInt32LE(pos + 16);
            const uncompressedSize = zipA.readUInt32LE(pos + 24);
            const nameLen = zipA.readUInt16LE(pos + 28);
            const name = zipA.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
            const orig = byPath.get(name);
            expect(orig).toBeDefined();
            expect(uncompressedSize).toBe(orig!.byteLength);
            expect(expectedCrc).toBe(crc32(orig!) >>> 0);
            pos += 46 + nameLen;
          }
          expect(pos).toBe(eocdOffset);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('rejects every traversal, backslash, drive-letter, absolute, or NUL path with FORBIDDEN_ZIP_PATH', () => {
    const badPathArb = fc.oneof(
      fc.constant('../index.html'),
      fc.constant('assets/../../evil.js'),
      fc.constant('/etc/passwd'),
      fc.constant('C:\\Windows\\win.ini'),
      fc.constant('assets\\evil.js'),
      fc.constant('./index.html'),
      fc.constant('assets//double.js'),
      fc.string({ minLength: 1, maxLength: 24 }).map((s) => `../${s}`),
      fc.string({ minLength: 1, maxLength: 24 }).map((s) => `${s}\0.js`),
    );

    fc.assert(
      fc.property(badPathArb, (badPath) => {
        try {
          validateZipEntryPath(badPath);
          expect.unreachable(`Expected FORBIDDEN_ZIP_PATH for "${badPath}"`);
        } catch (err) {
          expect(err).toBeInstanceOf(ZipWriterError);
          expect((err as ZipWriterError).code).toBe('FORBIDDEN_ZIP_PATH');
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('safely parses or rejects arbitrary export player and play CLI argv arrays', () => {
    const tokenArb = fc.oneof(
      fc.constant('player'),
      fc.constant('--out'),
      fc.constant('--zip'),
      fc.constant('--commercial-only'),
      fc.constant('--strip-nc'),
      fc.constant('--host'),
      fc.constant('--port'),
      fc.constant('--allow-non-loopback'),
      fc.constant('--data-dir'),
      fc.constant('--log-level'),
      fc.constant('silent'),
      fc.constant('127.0.0.1'),
      fc.constant('0.0.0.0'),
      fc.constant('4315'),
      fc.constant('chapel-threshold'),
      fc.string({ minLength: 0, maxLength: 14 }),
    );

    fc.assert(
      fc.property(fc.array(tokenArb, { minLength: 0, maxLength: 7 }), (rest) => {
        try {
          const exp = parseExportArgs(['export', ...rest]);
          expect(exp === null || exp.kind === 'export-player').toBe(true);
        } catch (err) {
          expect(err).toBeInstanceOf(CliExitError);
        }
        try {
          const play = parsePlayArgs(['play', ...rest]);
          expect(play === null || play.kind === 'play').toBe(true);
        } catch (err) {
          expect(err).toBeInstanceOf(CliExitError);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
