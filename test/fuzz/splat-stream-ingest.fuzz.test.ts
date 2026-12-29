// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/splat-stream-ingest.fuzz.test.ts
// Property-based & adversarial fuzzing for streaming PLY header parsing, chunk-split ingestion, and stream caps.

import { Readable } from 'node:stream';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  PLY_HEADER_MAX_BYTES,
  SplatIngestError,
  createPlyStreamIngestor,
  ingestSplatStream,
  parseStreamingPlyHeader,
} from '../../src/server/splat-stream-ingest.js';
import { fuzzAssertOptions } from './fuzz-config.js';

const FUZZ_OPTIONS = fuzzAssertOptions(150);

function buildValidBinaryPly(
  vertices: ReadonlyArray<{
    x: number;
    y: number;
    z: number;
    s0: number;
    s1: number;
    s2: number;
    r0: number;
    r1: number;
    r2: number;
    r3: number;
    op: number;
    dc0: number;
    dc1: number;
    dc2: number;
  }>,
  useCrlf: boolean,
): Buffer {
  const eol = useCrlf ? '\r\n' : '\n';
  const headerStr = [
    'ply',
    'format binary_little_endian 1.0',
    `element vertex ${vertices.length}`,
    'property float x',
    'property float y',
    'property float z',
    'property float scale_0',
    'property float scale_1',
    'property float scale_2',
    'property float rot_0',
    'property float rot_1',
    'property float rot_2',
    'property float rot_3',
    'property float opacity',
    'property float f_dc_0',
    'property float f_dc_1',
    'property float f_dc_2',
    'end_header',
    '',
  ].join(eol);
  const headerBuf = Buffer.from(headerStr, 'ascii');
  const stride = 14 * 4;
  const body = Buffer.allocUnsafe(vertices.length * stride);
  for (let i = 0; i < vertices.length; i++) {
    const v = vertices[i]!;
    const off = i * stride;
    body.writeFloatLE(v.x, off);
    body.writeFloatLE(v.y, off + 4);
    body.writeFloatLE(v.z, off + 8);
    body.writeFloatLE(v.s0, off + 12);
    body.writeFloatLE(v.s1, off + 16);
    body.writeFloatLE(v.s2, off + 20);
    body.writeFloatLE(v.r0, off + 24);
    body.writeFloatLE(v.r1, off + 28);
    body.writeFloatLE(v.r2, off + 32);
    body.writeFloatLE(v.r3, off + 36);
    body.writeFloatLE(v.op, off + 40);
    body.writeFloatLE(v.dc0, off + 44);
    body.writeFloatLE(v.dc1, off + 48);
    body.writeFloatLE(v.dc2, off + 52);
  }
  return Buffer.concat([headerBuf, body]);
}

function splitBufferAtPoints(buf: Buffer, rawPoints: readonly number[]): Buffer[] {
  if (buf.byteLength === 0) return [];
  const cuts = Array.from(
    new Set(
      rawPoints
        .map((p) => Math.max(1, Math.min(buf.byteLength - 1, p % buf.byteLength)))
        .filter((p) => p > 0 && p < buf.byteLength),
    ),
  ).sort((a, b) => a - b);
  const chunks: Buffer[] = [];
  let prev = 0;
  for (const cut of cuts) {
    chunks.push(buf.subarray(prev, cut));
    prev = cut;
  }
  chunks.push(buf.subarray(prev));
  return chunks;
}

describe('Fuzz: Splat Stream Ingestor & Streaming PLY Header Parser', () => {
  it('enforces PLY_HEADER_MAX_BYTES (16 KiB) bound on headers missing end_header', () => {
    const hugeHeader = Buffer.alloc(PLY_HEADER_MAX_BYTES + 16, 0x20);
    Buffer.from('ply\nformat binary_little_endian 1.0\ncomment ', 'ascii').copy(hugeHeader, 0);
    try {
      parseStreamingPlyHeader(hugeHeader);
      expect.unreachable('Expected SplatIngestError for oversized header');
    } catch (err) {
      expect(err).toBeInstanceOf(SplatIngestError);
      expect((err as SplatIngestError).code).toBe('INVALID_SPLAT');
    }
  });

  it('rejects variable-stride property list declarations with INVALID_PLY_VARIABLE_STRIDE', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('uchar', 'uint8', 'int', 'uint32'),
        fc.constantFrom('float', 'int', 'uchar'),
        fc.stringMatching(/^[a-z_]{1,16}$/),
        (countType, itemType, propName) => {
          const hdr = Buffer.from(
            [
              'ply',
              'format binary_little_endian 1.0',
              'element vertex 4',
              'property float x',
              'property float y',
              'property float z',
              `property list ${countType} ${itemType} ${propName}`,
              'end_header',
              '',
            ].join('\n'),
            'ascii',
          );
          try {
            parseStreamingPlyHeader(hdr);
            expect.unreachable('Expected INVALID_PLY_VARIABLE_STRIDE');
          } catch (err) {
            expect(err).toBeInstanceOf(SplatIngestError);
            expect((err as SplatIngestError).code).toBe('INVALID_PLY_VARIABLE_STRIDE');
          }
        },
      ),
      FUZZ_OPTIONS,
    );
  });

  it('never crashes unexpectedly on arbitrary untrusted binary payloads in parseStreamingPlyHeader and createPlyStreamIngestor', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 0, maxLength: 512 }),
        fc.array(fc.integer({ min: 1, max: 64 }), { minLength: 1, maxLength: 8 }),
        (raw, splitPts) => {
          const buf = Buffer.from(raw);
          try {
            const hdr = parseStreamingPlyHeader(buf);
            if (hdr !== null) {
              expect(hdr.vertexCount).toBeGreaterThan(0);
              expect(hdr.vertexStride).toBeGreaterThan(0);
            }
          } catch (err) {
            expect(err).toBeInstanceOf(SplatIngestError);
          }

          const ingestor = createPlyStreamIngestor({ maxPlyBytes: 64 * 1024 });
          try {
            for (const chunk of splitBufferAtPoints(buf, splitPts)) {
              ingestor.push(chunk);
            }
            ingestor.finish();
          } catch (err) {
            expect(err).toBeInstanceOf(SplatIngestError);
          }
        },
      ),
      FUZZ_OPTIONS,
    );
  });

  it('rejects malformed or oversized payloads via ingestSplatStream with SplatIngestError', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ minLength: 0, maxLength: 512 }),
        fc.array(fc.integer({ min: 1, max: 64 }), { minLength: 1, maxLength: 6 }),
        fc.constantFrom('auto' as const, 'spz' as const, 'keep-ply' as const),
        async (raw, splitPts, compactMode) => {
          const buf = Buffer.from(raw);
          const chunks = splitBufferAtPoints(buf, splitPts);
          const stream = Readable.from(chunks);
          try {
            const res = await ingestSplatStream(stream, {
              compactMode,
              splatMaxBytes: 64 * 1024,
              plyStreamMaxBytes: 64 * 1024,
              timeoutMs: 2_000,
            });
            expect(['ply', 'spz']).toContain(res.format);
            expect(res.buffer.byteLength).toBeGreaterThan(0);
          } catch (err) {
            expect(err).toBeInstanceOf(SplatIngestError);
            expect(typeof (err as SplatIngestError).code).toBe('string');
          }
        },
      ),
      FUZZ_OPTIONS,
    );
  });

  it('enforces maxPlyBytes and declaredContentLength caps with PAYLOAD_TOO_LARGE or INVALID_SPLAT', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 65_537, max: 512 * 1024 * 1024 }),
        async (declaredContentLength) => {
          const stream = Readable.from([Buffer.from('ply\n', 'ascii')]);
          try {
            await ingestSplatStream(stream, {
              declaredContentLength,
              splatMaxBytes: 64 * 1024,
              plyStreamMaxBytes: 64 * 1024,
              timeoutMs: 1_000,
            });
            expect.unreachable('Expected PAYLOAD_TOO_LARGE');
          } catch (err) {
            expect(err).toBeInstanceOf(SplatIngestError);
            expect((err as SplatIngestError).code).toBe('PAYLOAD_TOO_LARGE');
          }
        },
      ),
      FUZZ_OPTIONS,
    );
  });

  it('produces chunk-split-invariant clouds with finite positions and unit quaternions across random chunk boundaries', async () => {
    const vertArb = fc.record({
      x: fc.double({ min: -50, max: 50, noNaN: true, noDefaultInfinity: true }),
      y: fc.double({ min: -50, max: 50, noNaN: true, noDefaultInfinity: true }),
      z: fc.double({ min: -50, max: 50, noNaN: true, noDefaultInfinity: true }),
      s0: fc.double({ min: -6, max: 2, noNaN: true, noDefaultInfinity: true }),
      s1: fc.double({ min: -6, max: 2, noNaN: true, noDefaultInfinity: true }),
      s2: fc.double({ min: -6, max: 2, noNaN: true, noDefaultInfinity: true }),
      r0: fc.double({ min: -1, max: 1, noNaN: true, noDefaultInfinity: true }),
      r1: fc.double({ min: -1, max: 1, noNaN: true, noDefaultInfinity: true }),
      r2: fc.double({ min: -1, max: 1, noNaN: true, noDefaultInfinity: true }),
      r3: fc.double({ min: -1, max: 1, noNaN: true, noDefaultInfinity: true }),
      op: fc.double({ min: -10, max: 10, noNaN: true, noDefaultInfinity: true }),
      dc0: fc.double({ min: -2, max: 2, noNaN: true, noDefaultInfinity: true }),
      dc1: fc.double({ min: -2, max: 2, noNaN: true, noDefaultInfinity: true }),
      dc2: fc.double({ min: -2, max: 2, noNaN: true, noDefaultInfinity: true }),
    });

    await fc.assert(
      fc.asyncProperty(
        fc.array(vertArb, { minLength: 1, maxLength: 16 }),
        fc.boolean(),
        fc.array(fc.integer({ min: 1, max: 500 }), { minLength: 1, maxLength: 16 }),
        async (verts, useCrlf, splitPts) => {
          const fullBuf = buildValidBinaryPly(verts, useCrlf);
          const chunks = splitBufferAtPoints(fullBuf, splitPts);

          const single = createPlyStreamIngestor({ initialSlabVertices: 4 });
          single.push(fullBuf);
          const singleRes = single.finish();

          const chunked = createPlyStreamIngestor({ initialSlabVertices: 4 });
          for (const chunk of chunks) {
            chunked.push(chunk);
          }
          const chunkedRes = chunked.finish();

          expect(chunkedRes.cloud.count).toBe(verts.length);
          expect(chunkedRes.cloud.positions).toEqual(singleRes.cloud.positions);
          expect(chunkedRes.cloud.rotations).toEqual(singleRes.cloud.rotations);
          expect(chunkedRes.cloud.colors).toEqual(singleRes.cloud.colors);
          expect(chunkedRes.peakSlabCapacity).toBeLessThanOrEqual(verts.length);

          for (let i = 0; i < chunkedRes.cloud.count; i++) {
            const norm = Math.hypot(
              chunkedRes.cloud.rotations[i * 4]!,
              chunkedRes.cloud.rotations[i * 4 + 1]!,
              chunkedRes.cloud.rotations[i * 4 + 2]!,
              chunkedRes.cloud.rotations[i * 4 + 3]!,
            );
            expect(norm).toBeCloseTo(1, 3);
          }

          const ingested = await ingestSplatStream(Readable.from(chunks), {
            compactMode: 'spz',
            timeoutMs: 5_000,
          });
          expect(ingested.format).toBe('spz');
          expect(ingested.ingestReport.compacted).toBe(true);
          expect(ingested.ingestReport.axisNormalized).toBe('rdf-to-rub');
        },
      ),
      FUZZ_OPTIONS,
    );
  });
});
