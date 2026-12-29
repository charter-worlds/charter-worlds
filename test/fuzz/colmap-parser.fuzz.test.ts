// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/fuzz/colmap-parser.fuzz.test.ts
// Property-based & adversarial fuzzing for binary/text COLMAP parsers and capture.json pose imports.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ColmapParseError,
  POSE_IMPORT_MAX_BYTES,
  colmapW2cToRdfPose,
  deriveCaptureEnvelopeFromPoses,
  parseCaptureJsonPoses,
  parseColmapCamerasBin,
  parseColmapCamerasTxt,
  parseColmapImagesBin,
  parseColmapImagesTxt,
  parseColmapPoints3DBin,
  parseColmapPoints3DTxt,
  parsePosePayload,
  subsampleColmapPoints3DBin,
  subsampleColmapPoints3DTxt,
} from '../../src/server/colmap-parser.js';
import { fuzzAssertOptions } from './fuzz-config.js';

const FUZZ_OPTIONS = fuzzAssertOptions(150);

const CAMERA_MODELS: ReadonlyArray<{ id: number; name: string; numParams: number }> = [
  { id: 0, name: 'SIMPLE_PINHOLE', numParams: 3 },
  { id: 1, name: 'PINHOLE', numParams: 4 },
  { id: 2, name: 'SIMPLE_RADIAL', numParams: 4 },
  { id: 3, name: 'RADIAL', numParams: 5 },
  { id: 4, name: 'OPENCV', numParams: 8 },
  { id: 5, name: 'OPENCV_FISHEYE', numParams: 8 },
  { id: 6, name: 'FULL_OPENCV', numParams: 12 },
  { id: 7, name: 'FOV', numParams: 5 },
  { id: 8, name: 'SIMPLE_RADIAL_FISHEYE', numParams: 4 },
  { id: 9, name: 'RADIAL_FISHEYE', numParams: 5 },
  { id: 10, name: 'THIN_PRISM_FISHEYE', numParams: 12 },
];

function encodePoints3DBin(
  points: ReadonlyArray<{
    id: number;
    x: number;
    y: number;
    z: number;
    r: number;
    g: number;
    b: number;
    error: number;
    trackLen: number;
  }>,
): Uint8Array {
  let totalBytes = 8;
  for (const p of points) {
    totalBytes += 51 + p.trackLen * 8;
  }
  const buf = new Uint8Array(totalBytes);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  view.setBigUint64(0, BigInt(points.length), true);
  let off = 8;
  for (const p of points) {
    view.setBigUint64(off, BigInt(p.id), true);
    off += 8;
    view.setFloat64(off, p.x, true);
    view.setFloat64(off + 8, p.y, true);
    view.setFloat64(off + 16, p.z, true);
    off += 24;
    buf[off] = p.r & 0xff;
    buf[off + 1] = p.g & 0xff;
    buf[off + 2] = p.b & 0xff;
    off += 3;
    view.setFloat64(off, p.error, true);
    off += 8;
    view.setBigUint64(off, BigInt(p.trackLen), true);
    off += 8;
    for (let t = 0; t < p.trackLen; t++) {
      view.setUint32(off, t + 1, true);
      view.setUint32(off + 4, t, true);
      off += 8;
    }
  }
  return buf;
}

describe('Fuzz: COLMAP Binary/Text & capture.json Parsers', () => {
  it('enforces POSE_IMPORT_MAX_BYTES (16 MiB) with typed ColmapParseError', () => {
    const oversized = new Uint8Array(POSE_IMPORT_MAX_BYTES + 1);
    oversized[0] = 0x7b; // '{'
    try {
      parsePosePayload(oversized, { filename: 'capture.json' });
      expect.unreachable('Expected PAYLOAD_TOO_LARGE');
    } catch (err) {
      expect(err).toBeInstanceOf(ColmapParseError);
      expect((err as ColmapParseError).code).toBe('PAYLOAD_TOO_LARGE');
    }
  });

  it('rejects arbitrary untrusted binary payloads with ColmapParseError across all binary parsers', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 512 }), (raw) => {
        for (const fn of [
          () => parseColmapCamerasBin(raw),
          () => parseColmapImagesBin(raw),
          () => parseColmapPoints3DBin(raw),
          () => subsampleColmapPoints3DBin(raw, 16),
          () => parsePosePayload(raw),
          () => parsePosePayload(raw, { filename: 'images.bin' }),
          () => parsePosePayload(raw, { filename: 'images.txt', contentType: 'text/plain' }),
          () => parsePosePayload(raw, { filename: 'capture.json', contentType: 'application/json' }),
        ]) {
          try {
            fn();
          } catch (err) {
            expect(err).toBeInstanceOf(ColmapParseError);
            expect(typeof (err as ColmapParseError).code).toBe('string');
          }
        }
      }),
      FUZZ_OPTIONS,
    );
  });

  it('rejects arbitrary malformed text payloads with ColmapParseError across text parsers', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 0, maxLength: 400 }), (text) => {
        for (const fn of [
          () => parseColmapCamerasTxt(text),
          () => parseColmapImagesTxt(text),
          () => parseColmapPoints3DTxt(text),
          () => subsampleColmapPoints3DTxt(text, 8),
        ]) {
          try {
            fn();
          } catch (err) {
            expect(err).toBeInstanceOf(ColmapParseError);
          }
        }
      }),
      FUZZ_OPTIONS,
    );
  });

  it('rejects arbitrary unknown JSON structures in parseCaptureJsonPoses with ColmapParseError', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (val) => {
        try {
          const parsed = parseCaptureJsonPoses(val);
          expect(parsed.format).toBe('capture-json');
          expect(parsed.poses.length).toBeGreaterThan(0);
          for (const pose of parsed.poses) {
            expect(pose.position.every(Number.isFinite)).toBe(true);
            expect(pose.forward.every(Number.isFinite)).toBe(true);
            const norm = Math.hypot(pose.forward[0], pose.forward[1], pose.forward[2]);
            expect(norm).toBeCloseTo(1, 3);
          }
        } catch (err) {
          expect(err).toBeInstanceOf(ColmapParseError);
        }
      }),
      FUZZ_OPTIONS,
    );
  });

  it('preserves camera binary/text parsing parity across all 11 COLMAP camera models', () => {
    const camArb = fc
      .record({
        cameraId: fc.integer({ min: 1, max: 10_000 }),
        modelIdx: fc.integer({ min: 0, max: CAMERA_MODELS.length - 1 }),
        width: fc.integer({ min: 16, max: 8192 }),
        height: fc.integer({ min: 16, max: 8192 }),
        paramsPool: fc.array(fc.double({ min: 0.1, max: 5000, noNaN: true, noDefaultInfinity: true }), {
          minLength: 12,
          maxLength: 12,
        }),
      })
      .map((c) => {
        const spec = CAMERA_MODELS[c.modelIdx]!;
        return {
          cameraId: c.cameraId,
          spec,
          width: c.width,
          height: c.height,
          params: c.paramsPool.slice(0, spec.numParams),
        };
      });

    fc.assert(
      fc.property(fc.array(camArb, { minLength: 1, maxLength: 8 }), (cams) => {
        const totalBytes =
          8 + cams.reduce((sum, c) => sum + 24 + c.spec.numParams * 8, 0);
        const bin = new Uint8Array(totalBytes);
        const view = new DataView(bin.buffer);
        view.setBigUint64(0, BigInt(cams.length), true);
        let off = 8;
        const txtLines: string[] = ['# cameras.txt'];
        for (const c of cams) {
          view.setUint32(off, c.cameraId, true);
          view.setInt32(off + 4, c.spec.id, true);
          view.setBigUint64(off + 8, BigInt(c.width), true);
          view.setBigUint64(off + 16, BigInt(c.height), true);
          off += 24;
          for (const p of c.params) {
            view.setFloat64(off, p, true);
            off += 8;
          }
          txtLines.push(`${c.cameraId} ${c.spec.name} ${c.width} ${c.height} ${c.params.join(' ')}`);
        }

        const fromBin = parseColmapCamerasBin(bin);
        const fromTxt = parseColmapCamerasTxt(txtLines.join('\n'));
        expect(fromBin.length).toBe(cams.length);
        expect(fromTxt.length).toBe(cams.length);
        for (let i = 0; i < cams.length; i++) {
          expect(fromBin[i]!.modelName).toBe(fromTxt[i]!.modelName);
          expect(fromBin[i]!.width).toBe(fromTxt[i]!.width);
          expect(fromBin[i]!.height).toBe(fromTxt[i]!.height);
          expect(fromBin[i]!.fx).toBeCloseTo(fromTxt[i]!.fx, 6);
          expect(fromBin[i]!.fy).toBeCloseTo(fromTxt[i]!.fy, 6);
        }
      }),
      FUZZ_OPTIONS,
    );
  });

  it('maintains unit-forward & finite-envelope invariants for colmapW2cToRdfPose and deriveCaptureEnvelopeFromPoses', () => {
    const poseArb = fc.record({
      qw: fc.double({ min: -1, max: 1, noNaN: true, noDefaultInfinity: true }),
      qx: fc.double({ min: -1, max: 1, noNaN: true, noDefaultInfinity: true }),
      qy: fc.double({ min: -1, max: 1, noNaN: true, noDefaultInfinity: true }),
      qz: fc.double({ min: -1, max: 1, noNaN: true, noDefaultInfinity: true }),
      tx: fc.double({ min: -50, max: 50, noNaN: true, noDefaultInfinity: true }),
      ty: fc.double({ min: -50, max: 50, noNaN: true, noDefaultInfinity: true }),
      tz: fc.double({ min: -50, max: 50, noNaN: true, noDefaultInfinity: true }),
    });

    fc.assert(
      fc.property(
        fc.array(poseArb, { minLength: 1, maxLength: 12 }),
        fc.constantFrom('spz' as const, 'ply' as const),
        (items, storedFormat) => {
          const validPoses = [];
          for (let i = 0; i < items.length; i++) {
            const p = items[i]!;
            const norm = Math.hypot(p.qw, p.qx, p.qy, p.qz);
            if (norm < 1e-8) {
              expect(() => colmapW2cToRdfPose([p.qw, p.qx, p.qy, p.qz], [p.tx, p.ty, p.tz])).toThrow(
                ColmapParseError,
              );
              continue;
            }
            const res = colmapW2cToRdfPose([p.qw, p.qx, p.qy, p.qz], [p.tx, p.ty, p.tz]);
            expect(res.positionRdf.every(Number.isFinite)).toBe(true);
            const fNorm = Math.hypot(res.forwardRdf[0], res.forwardRdf[1], res.forwardRdf[2]);
            expect(fNorm).toBeCloseTo(1, 5);
            validPoses.push({
              name: `cam_${String(i).padStart(3, '0')}.jpg`,
              position: res.positionRdf,
              forward: res.forwardRdf,
              coordSystem: 'rdf' as const,
            });
          }
          if (validPoses.length > 0) {
            const env = deriveCaptureEnvelopeFromPoses(validPoses, { storedFormat });
            expect(env.importedCameraCount).toBe(validPoses.length);
            expect(Number.isFinite(env.yawSpanDeg)).toBe(true);
            expect(env.captureEnvelope.camera0Pose.position.every(Number.isFinite)).toBe(true);
          }
        },
      ),
      FUZZ_OPTIONS,
    );
  });

  it('subsamples binary points3D.bin deterministically and preserves valid re-parseable binary layout', () => {
    const ptArb = fc.record({
      id: fc.integer({ min: 1, max: 100_000 }),
      x: fc.double({ min: -100, max: 100, noNaN: true, noDefaultInfinity: true }),
      y: fc.double({ min: -100, max: 100, noNaN: true, noDefaultInfinity: true }),
      z: fc.double({ min: -100, max: 100, noNaN: true, noDefaultInfinity: true }),
      r: fc.integer({ min: 0, max: 255 }),
      g: fc.integer({ min: 0, max: 255 }),
      b: fc.integer({ min: 0, max: 255 }),
      error: fc.double({ min: 0, max: 10, noNaN: true, noDefaultInfinity: true }),
      trackLen: fc.integer({ min: 0, max: 4 }),
    });

    fc.assert(
      fc.property(
        fc.array(ptArb, { minLength: 1, maxLength: 24 }),
        fc.integer({ min: 1, max: 30 }),
        (pts, maxPoints) => {
          const bin = encodePoints3DBin(pts);
          const parsedAll = parseColmapPoints3DBin(bin);
          expect(parsedAll.length).toBe(pts.length);

          const sub = subsampleColmapPoints3DBin(bin, maxPoints);
          expect(sub.originalCount).toBe(pts.length);
          expect(sub.keptCount).toBe(Math.min(pts.length, maxPoints));
          expect(sub.subsampled).toBe(pts.length > maxPoints);

          const reparsed = parseColmapPoints3DBin(sub.buffer);
          expect(reparsed.length).toBe(sub.keptCount);
        },
      ),
      FUZZ_OPTIONS,
    );
  });
});
