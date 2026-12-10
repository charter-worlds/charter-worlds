// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/tar-bundle.fuzz.test.ts
// Direct fast-check property-based & adversarial fuzzing for POSIX ustar .cwbundle.tgz codec & CLI parser.

import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { CliExitError, parseBundleArgs } from '../../src/server/cli.js';
import { ProjectStore } from '../../src/server/project-store.js';
import {
  TarBundleError,
  decodeSafeUstar,
  encodeDeterministicUstar,
  gzipDeterministic,
  importProjectBundle,
} from '../../src/server/tar-bundle.js';

const NUM_RUNS = Math.max(10, Number(process.env.CHARTER_FUZZ_RUNS ?? 250));
const fuzzBase = mkdtempSync(join(tmpdir(), 'charter-tar-fuzz-'));
const fuzzStore = new ProjectStore({ worldsDir: join(fuzzBase, 'worlds') });

afterAll(() => {
  rmSync(fuzzBase, { recursive: true, force: true });
});

function buildTarHeaderWithTypeflag(rawPath: string, typeflag: number): Buffer {
  const header = Buffer.alloc(512, 0);
  header.write(rawPath, 0, Math.min(100, Buffer.byteLength(rawPath, 'utf8')), 'utf8');
  header.write('0000644\0', 100, 8, 'ascii');
  header.write('0000000\0', 108, 8, 'ascii');
  header.write('0000000\0', 116, 8, 'ascii');
  header.write('00000000000\0', 124, 12, 'ascii');
  header.write('00000000000\0', 136, 12, 'ascii');
  header.fill(0x20, 148, 156);
  header[156] = typeflag;
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += header[i]!;
  header.write(sum.toString(8).padStart(6, '0'), 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;
  return Buffer.concat([header, Buffer.alloc(1024, 0)]);
}

describe('Fuzz: POSIX ustar .cwbundle.tgz Codec, Security Rejections & CLI Parser', () => {
  it('round-trips arbitrary regular-file sets deterministically regardless of input order (including long ustar prefix paths)', () => {
    const safeSegArb = fc.stringMatching(/^[a-z0-9][a-z0-9_-]{0,16}$/);
    const longSegArb = fc.stringMatching(/^[a-z0-9]{17,22}$/);
    const filePathArb = fc.oneof(
      fc.tuple(safeSegArb, safeSegArb).map(([d, f]) => `${d}/${f}.dat`),
      // Construct >100-byte paths directly (no rejection filtering) to exercise POSIX ustar prefix splitting
      fc.array(longSegArb, { minLength: 6, maxLength: 8 }).map((segs) => `${segs.join('/')}.bin`),
    );

    const entryArb = fc.record({
      path: filePathArb,
      bytes: fc.uint8Array({ minLength: 0, maxLength: 1024 }),
    });

    fc.assert(
      fc.property(fc.uniqueArray(entryArb, { selector: (e) => e.path, minLength: 1, maxLength: 8 }), (entries) => {
        const forward = entries.map((e) => ({ path: e.path, data: Buffer.from(e.bytes) }));
        const reversed = [...forward].reverse();

        const tgzA = gzipDeterministic(encodeDeterministicUstar(forward));
        const tgzB = gzipDeterministic(encodeDeterministicUstar(reversed));

        const shaA = createHash('sha256').update(tgzA).digest('hex');
        const shaB = createHash('sha256').update(tgzB).digest('hex');
        expect(shaA).toBe(shaB);

        const decoded = decodeSafeUstar(gunzipSync(tgzA));
        expect(decoded.size).toBe(entries.length);
        for (const e of forward) {
          const got = decoded.get(e.path);
          expect(got).toBeDefined();
          expect(Buffer.compare(got!, e.data)).toBe(0);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('rejects every non-regular tar typeflag (symlinks, hardlinks, devices, FIFOs, PAX) with FORBIDDEN_TAR_TYPEFLAG', () => {
    const forbiddenTypeflagArb = fc.integer({ min: 1, max: 255 }).filter((b) => b !== 0x30);
    fc.assert(
      fc.property(forbiddenTypeflagArb, (tf) => {
        const tar = buildTarHeaderWithTypeflag('anchors/safe.jpg', tf);
        try {
          decodeSafeUstar(tar);
          expect.unreachable(`Expected FORBIDDEN_TAR_TYPEFLAG for byte ${tf}`);
        } catch (err) {
          expect(err).toBeInstanceOf(TarBundleError);
          expect((err as TarBundleError).code).toBe('FORBIDDEN_TAR_TYPEFLAG');
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('rejects path traversals, absolute paths, and backslashes in tar headers with FORBIDDEN_TAR_PATH', () => {
    const badPathArb = fc.oneof(
      fc.constant('../escape.json'),
      fc.constant('anchors/../../escape.jpg'),
      fc.constant('/etc/passwd'),
      fc.constant('C:\\Windows\\win.ini'),
      fc.constant('anchors\\evil.jpg'),
      fc.constant('./dot.json'),
      fc.constant('a//b.json'),
      fc.string({ minLength: 1, maxLength: 30 }).map((s) => `../${s.replace(/\0/g, '')}`),
    );
    fc.assert(
      fc.property(badPathArb, (badPath) => {
        const tar = buildTarHeaderWithTypeflag(badPath, 0x30);
        try {
          decodeSafeUstar(tar);
          expect.unreachable(`Expected FORBIDDEN_TAR_PATH for "${badPath}"`);
        } catch (err) {
          expect(err).toBeInstanceOf(TarBundleError);
          expect((err as TarBundleError).code).toBe('FORBIDDEN_TAR_PATH');
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('never crashes unexpectedly on arbitrary untrusted binary payloads fed to decodeSafeUstar or importProjectBundle', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 1024 }), (raw) => {
        const buf = Buffer.from(raw);
        try {
          decodeSafeUstar(buf);
        } catch (err) {
          expect(err).toBeInstanceOf(TarBundleError);
        }
        try {
          importProjectBundle(fuzzStore, buf, { maxDecompressedBytes: 64 * 1024 });
        } catch (err) {
          expect(err).toBeInstanceOf(TarBundleError);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('safely parses or rejects arbitrary bundle CLI argv arrays', () => {
    const argvArb = fc
      .array(
        fc.oneof(
          fc.constant('export'),
          fc.constant('import'),
          fc.constant('inspect'),
          fc.constant('--out'),
          fc.constant('--commercial-only'),
          fc.constant('--strip-nc'),
          fc.constant('--project-id'),
          fc.constant('--overwrite'),
          fc.constant('--json'),
          fc.constant('--data-dir'),
          fc.constant('chapel-threshold'),
          fc.constant('out.cwbundle.tgz'),
          fc.string({ minLength: 0, maxLength: 16 }),
        ),
        { minLength: 0, maxLength: 7 },
      )
      .map((rest) => ['bundle', ...rest]);

    fc.assert(
      fc.property(argvArb, (argv) => {
        try {
          const parsed = parseBundleArgs(argv);
          expect(
            parsed === null ||
              parsed.kind === 'export' ||
              parsed.kind === 'import' ||
              parsed.kind === 'inspect',
          ).toBe(true);
        } catch (err) {
          expect(err).toBeInstanceOf(CliExitError);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
