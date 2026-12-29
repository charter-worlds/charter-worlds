// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop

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
} from '../src/server/colmap-parser.js';

function buildCamerasBin(
  records: Array<{
    cameraId: number;
    modelId: number;
    width: bigint;
    height: bigint;
    params: number[];
  }>,
  countOverride?: bigint,
): Uint8Array {
  const totalBytes = 8 + records.reduce((acc, r) => acc + 24 + r.params.length * 8, 0);
  const buf = new Uint8Array(totalBytes);
  const view = new DataView(buf.buffer);
  view.setBigUint64(0, countOverride ?? BigInt(records.length), true);
  let offset = 8;
  for (const r of records) {
    view.setUint32(offset, r.cameraId, true);
    offset += 4;
    view.setInt32(offset, r.modelId, true);
    offset += 4;
    view.setBigUint64(offset, r.width, true);
    offset += 8;
    view.setBigUint64(offset, r.height, true);
    offset += 8;
    for (const p of r.params) {
      view.setFloat64(offset, p, true);
      offset += 8;
    }
  }
  return buf;
}

function buildImagesBin(
  records: Array<{
    imageId: number;
    qvec: [number, number, number, number];
    tvec: [number, number, number];
    cameraId: number;
    name: string;
    numPoints2D: bigint;
    points2DBytes?: number;
    terminateName?: boolean;
  }>,
  countOverride?: bigint,
): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const header = new Uint8Array(8);
  new DataView(header.buffer).setBigUint64(0, countOverride ?? BigInt(records.length), true);
  chunks.push(header);

  for (const r of records) {
    const nameBytes = encoder.encode(r.name);
    const hasNull = r.terminateName !== false;
    const ptsBytes = r.points2DBytes ?? Number(r.numPoints2D) * 24;
    const rec = new Uint8Array(64 + nameBytes.length + (hasNull ? 1 : 0) + (hasNull ? 8 + ptsBytes : 0));
    const view = new DataView(rec.buffer);
    let offset = 0;
    view.setUint32(offset, r.imageId, true);
    offset += 4;
    for (const q of r.qvec) {
      view.setFloat64(offset, q, true);
      offset += 8;
    }
    for (const t of r.tvec) {
      view.setFloat64(offset, t, true);
      offset += 8;
    }
    view.setUint32(offset, r.cameraId, true);
    offset += 4;
    rec.set(nameBytes, offset);
    offset += nameBytes.length;
    if (hasNull) {
      rec[offset++] = 0;
      view.setBigUint64(offset, r.numPoints2D, true);
    }
    chunks.push(rec);
  }

  const total = chunks.reduce((s, c) => s + c.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

function buildPoints3DBin(
  records: Array<{
    id: bigint;
    xyz: [number, number, number];
    rgb: [number, number, number];
    error: number;
    trackLength: bigint;
    actualTrackBytes?: number;
  }>,
  countOverride?: bigint,
): Uint8Array {
  const chunks: Uint8Array[] = [];
  const header = new Uint8Array(8);
  new DataView(header.buffer).setBigUint64(0, countOverride ?? BigInt(records.length), true);
  chunks.push(header);

  for (const r of records) {
    const trackBytes = r.actualTrackBytes ?? Number(r.trackLength) * 8;
    const rec = new Uint8Array(51 + trackBytes);
    const view = new DataView(rec.buffer);
    view.setBigUint64(0, r.id, true);
    view.setFloat64(8, r.xyz[0], true);
    view.setFloat64(16, r.xyz[1], true);
    view.setFloat64(24, r.xyz[2], true);
    rec[32] = r.rgb[0];
    rec[33] = r.rgb[1];
    rec[34] = r.rgb[2];
    view.setFloat64(35, r.error, true);
    view.setBigUint64(43, r.trackLength, true);
    chunks.push(rec);
  }

  const total = chunks.reduce((s, c) => s + c.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

describe('colmap-parser.ts — binary/text COLMAP & capture.json branch coverage', () => {
  it('validates colmapW2cToRdfPose errors and -0 normalization', () => {
    expect(() => colmapW2cToRdfPose([0, 0, 0, 0], [0, 0, 0])).toThrowError(ColmapParseError);
    expect(() => colmapW2cToRdfPose([Number.NaN, 0, 0, 1], [0, 0, 0])).toThrowError(ColmapParseError);
    expect(() => colmapW2cToRdfPose([1, 0, 0, 0], [Number.POSITIVE_INFINITY, 0, 0])).toThrowError(ColmapParseError);
    expect(() => colmapW2cToRdfPose([1, 0, 0, 0], [0, Number.NaN, 0])).toThrowError(ColmapParseError);
    expect(() => colmapW2cToRdfPose([1, 0, 0, 0], [0, 0, Number.NEGATIVE_INFINITY])).toThrowError(ColmapParseError);

    const pose = colmapW2cToRdfPose([1, 0, 0, 0], [0, 0, 0]);
    expect(Object.is(pose.positionRdf[0], -0)).toBe(false);
    expect(Object.is(pose.positionRdf[1], -0)).toBe(false);
    expect(Object.is(pose.positionRdf[2], -0)).toBe(false);
    expect(pose.forwardRdf).toEqual([0, 0, 1]);
  });

  it('parses cameras.bin for single/dual focal models and rejects malformed binary inputs', () => {
    const valid = buildCamerasBin([
      { cameraId: 1, modelId: 0, width: 1280n, height: 720n, params: [900, 640, 360] },
      { cameraId: 2, modelId: 1, width: 1920n, height: 1080n, params: [1000, 1010, 960, 540] },
    ]);
    const cams = parseColmapCamerasBin(valid);
    expect(cams).toHaveLength(2);
    expect(cams[0]).toMatchObject({ modelName: 'SIMPLE_PINHOLE', fx: 900, fy: 900, cx: 640, cy: 360 });
    expect(cams[1]).toMatchObject({ modelName: 'PINHOLE', fx: 1000, fy: 1010, cx: 960, cy: 540 });

    // Truncated header
    expect(() => parseColmapCamerasBin(new Uint8Array(4))).toThrow(/Truncated cameras\.bin header/);
    // Unreasonable count
    expect(() => parseColmapCamerasBin(buildCamerasBin([], 1_000_001n))).toThrow(/Unreasonable camera count/);
    // Truncated camera record
    expect(() => parseColmapCamerasBin(buildCamerasBin([], 1n))).toThrow(/Truncated camera record/);
    // Unsupported model id
    expect(() =>
      parseColmapCamerasBin(buildCamerasBin([{ cameraId: 1, modelId: 99, width: 640n, height: 480n, params: [] }])),
    ).toThrow(/Unsupported COLMAP camera model id/);
    // Truncated camera parameters
    expect(() =>
      parseColmapCamerasBin(buildCamerasBin([{ cameraId: 1, modelId: 0, width: 640n, height: 480n, params: [500] }])),
    ).toThrow(/Truncated camera parameters/);
    // Non-finite parameter
    expect(() =>
      parseColmapCamerasBin(
        buildCamerasBin([{ cameraId: 1, modelId: 0, width: 640n, height: 480n, params: [Number.NaN, 320, 240] }]),
      ),
    ).toThrow(/Non-finite camera parameter/);
    // Zero width/height
    expect(() =>
      parseColmapCamerasBin(
        buildCamerasBin([{ cameraId: 1, modelId: 0, width: 0n, height: 480n, params: [500, 320, 240] }]),
      ),
    ).toThrow(/Invalid camera dimensions/);
  });

  it('parses cameras.txt and rejects malformed text inputs', () => {
    const txt = [
      '# Camera list',
      '',
      '1 SIMPLE_PINHOLE 640 480 500 320 240',
      '2 PINHOLE 1280 720 800 810 640 360',
    ].join('\n');
    const cams = parseColmapCamerasTxt(txt);
    expect(cams).toHaveLength(2);
    expect(cams[0]!.fy).toBe(500);
    expect(cams[1]!.fy).toBe(810);

    expect(() => parseColmapCamerasTxt('1 SIMPLE_PINHOLE 640')).toThrow(/Malformed camera line/);
    expect(() => parseColmapCamerasTxt('-1 SIMPLE_PINHOLE 640 480 500 320 240')).toThrow(/Unsupported or malformed/);
    expect(() => parseColmapCamerasTxt('1 UNKNOWN_MODEL 640 480 500 320 240')).toThrow(/Unsupported or malformed/);
    expect(() => parseColmapCamerasTxt('1 PINHOLE 640 480 500 320')).toThrow(/Invalid parameter count/);
    expect(() => parseColmapCamerasTxt('1 SIMPLE_PINHOLE 640 480 NaN 320 240')).toThrow(/Invalid parameter count/);
  });

  it('parses images.bin, sorts by name + imageId tie-break, and rejects malformed inputs', () => {
    const valid = buildImagesBin([
      { imageId: 10, qvec: [1, 0, 0, 0], tvec: [1, 0, 0], cameraId: 1, name: 'b.jpg', numPoints2D: 2n },
      { imageId: 5, qvec: [1, 0, 0, 0], tvec: [0, 0, 0], cameraId: 1, name: 'a.jpg', numPoints2D: 0n },
      { imageId: 2, qvec: [1, 0, 0, 0], tvec: [0, 1, 0], cameraId: 1, name: 'a.jpg', numPoints2D: 1n },
    ]);
    const poses = parseColmapImagesBin(valid);
    expect(poses.map((p) => [p.name, p.imageId])).toEqual([
      ['a.jpg', 2],
      ['a.jpg', 5],
      ['b.jpg', 10],
    ]);

    expect(() => parseColmapImagesBin(new Uint8Array(4))).toThrow(/Truncated images\.bin header/);
    expect(() => parseColmapImagesBin(buildImagesBin([], 500_001n))).toThrow(/Unreasonable image count/);
    expect(() => parseColmapImagesBin(buildImagesBin([], 1n))).toThrow(/Truncated image record header/);
    // Unterminated image name
    expect(() =>
      parseColmapImagesBin(
        buildImagesBin([
          { imageId: 1, qvec: [1, 0, 0, 0], tvec: [0, 0, 0], cameraId: 1, name: 'no_nul', numPoints2D: 0n, terminateName: false },
        ]),
      ),
    ).toThrow(/Unterminated image name/);
    // Truncated num_points2D
    const truncatedPtsCount = valid.subarray(0, 8 + 64 + 6 + 4);
    expect(() => parseColmapImagesBin(truncatedPtsCount)).toThrow(/Truncated num_points2D/);
    // Unreasonable num_points2D
    expect(() =>
      parseColmapImagesBin(
        buildImagesBin([
          { imageId: 1, qvec: [1, 0, 0, 0], tvec: [0, 0, 0], cameraId: 1, name: 'x.jpg', numPoints2D: 50_000_001n, points2DBytes: 0 },
        ]),
      ),
    ).toThrow(/Unreasonable num_points2D/);
    // Truncated points2D array
    expect(() =>
      parseColmapImagesBin(
        buildImagesBin([
          { imageId: 1, qvec: [1, 0, 0, 0], tvec: [0, 0, 0], cameraId: 1, name: 'x.jpg', numPoints2D: 3n, points2DBytes: 8 },
        ]),
      ),
    ).toThrow(/Truncated points2D array/);
  });

  it('parses images.txt with leading/interleaved blank lines and rejects malformed lines', () => {
    const txt = [
      '# Comment',
      '',
      '2 1 0 0 0 0 0 1 1 frame_b.png',
      '10 20 -1',
      '',
      '1 1 0 0 0 0 0 0 1 frame_a.png',
      '',
    ].join('\n');
    const poses = parseColmapImagesTxt(txt);
    expect(poses.map((p) => p.name)).toEqual(['frame_a.png', 'frame_b.png']);

    expect(() => parseColmapImagesTxt('1 1 0 0 0')).toThrow(/Malformed image metadata line/);
    expect(() => parseColmapImagesTxt('1.5 1 0 0 0 0 0 0 1 a.png\n')).toThrow(/Invalid numeric field/);
    expect(() => parseColmapImagesTxt('1 NaN 0 0 0 0 0 0 1 a.png\n')).toThrow(/Invalid numeric field/);
  });

  it('parses and subsamples points3D.bin and points3D.txt across valid and error paths', () => {
    const bin = buildPoints3DBin([
      { id: 1n, xyz: [1, 2, 3], rgb: [10, 20, 30], error: 0.5, trackLength: 2n },
      { id: 2n, xyz: [4, 5, 6], rgb: [40, 50, 60], error: 0.2, trackLength: 0n },
      { id: 3n, xyz: [7, 8, 9], rgb: [70, 80, 90], error: 0.1, trackLength: 1n },
    ]);
    const pts = parseColmapPoints3DBin(bin);
    expect(pts).toHaveLength(3);
    expect(pts[0]).toMatchObject({ point3DId: 1, rgb: [10, 20, 30], trackLength: 2 });

    // parseColmapPoints3DBin error paths
    expect(() => parseColmapPoints3DBin(new Uint8Array(4))).toThrow(/Truncated points3D\.bin header/);
    expect(() => parseColmapPoints3DBin(buildPoints3DBin([], 5_000_001n))).toThrow(/Unreasonable point count/);
    expect(() => parseColmapPoints3DBin(buildPoints3DBin([], 1n))).toThrow(/Truncated point record/);
    expect(() =>
      parseColmapPoints3DBin(
        buildPoints3DBin([{ id: 1n, xyz: [0, 0, 0], rgb: [0, 0, 0], error: 0, trackLength: 1_000_001n, actualTrackBytes: 0 }]),
      ),
    ).toThrow(/Unreasonable track_length/);
    expect(() =>
      parseColmapPoints3DBin(
        buildPoints3DBin([{ id: 1n, xyz: [0, 0, 0], rgb: [0, 0, 0], error: 0, trackLength: 3n, actualTrackBytes: 4 }]),
      ),
    ).toThrow(/Truncated track array/);
    expect(() =>
      parseColmapPoints3DBin(
        buildPoints3DBin([{ id: 1n, xyz: [Number.NaN, 0, 0], rgb: [0, 0, 0], error: 0, trackLength: 0n }]),
      ),
    ).toThrow(/Non-finite point coordinate/);

    // subsampleColmapPoints3DBin valid + error paths
    expect(() => subsampleColmapPoints3DBin(bin, 0)).toThrow(/maxPoints must be a positive integer/);
    expect(() => subsampleColmapPoints3DBin(new Uint8Array(4), 2)).toThrow(/Truncated points3D\.bin header/);
    expect(() => subsampleColmapPoints3DBin(buildPoints3DBin([], 5_000_001n), 2)).toThrow(/Unreasonable point count/);
    expect(() => subsampleColmapPoints3DBin(buildPoints3DBin([], 1n), 2)).toThrow(/Truncated point record/);
    expect(() =>
      subsampleColmapPoints3DBin(
        buildPoints3DBin([{ id: 1n, xyz: [0, 0, 0], rgb: [0, 0, 0], error: 0, trackLength: 1_000_001n, actualTrackBytes: 0 }]),
        2,
      ),
    ).toThrow(/Unreasonable track_length/);
    expect(() =>
      subsampleColmapPoints3DBin(
        buildPoints3DBin([{ id: 1n, xyz: [0, 0, 0], rgb: [0, 0, 0], error: 0, trackLength: 2n, actualTrackBytes: 4 }]),
        2,
      ),
    ).toThrow(/Truncated track array/);
    expect(() =>
      subsampleColmapPoints3DBin(
        buildPoints3DBin([{ id: 1n, xyz: [0, 0, 0], rgb: [0, 0, 0], error: Number.POSITIVE_INFINITY, trackLength: 0n }]),
        2,
      ),
    ).toThrow(/Non-finite point coordinate/);

    const noSub = subsampleColmapPoints3DBin(bin, 5);
    expect(noSub.subsampled).toBe(false);
    expect(noSub.keptCount).toBe(3);

    const sub = subsampleColmapPoints3DBin(bin, 2);
    expect(sub.subsampled).toBe(true);
    expect(sub.keptCount).toBe(2);
    expect(parseColmapPoints3DBin(sub.buffer)).toHaveLength(2);

    // parseColmapPoints3DTxt + subsampleColmapPoints3DTxt
    const ptsTxt = [
      '# 3D point list',
      '',
      '1 1.0 2.0 3.0 -5 300 128 0.5 1 0 2 1',
      '2 4.0 5.0 6.0 10 20 30 0.2',
      '3 7.0 8.0 9.0 40 50 60 0.1',
    ].join('\n');
    const parsedTxt = parseColmapPoints3DTxt(ptsTxt);
    expect(parsedTxt).toHaveLength(3);
    expect(parsedTxt[0]!.rgb).toEqual([0, 255, 128]);
    expect(parsedTxt[0]!.trackLength).toBe(2);

    expect(() => parseColmapPoints3DTxt('1 2 3 4')).toThrow(/Malformed point line/);
    expect(() => parseColmapPoints3DTxt('1 NaN 2 3 4 5 6 0.1')).toThrow(/Non-finite field/);

    expect(() => subsampleColmapPoints3DTxt(ptsTxt, 0)).toThrow(/maxPoints must be a positive integer/);
    expect(subsampleColmapPoints3DTxt(ptsTxt, 5).subsampled).toBe(false);
    const subTxt = subsampleColmapPoints3DTxt(ptsTxt, 2);
    expect(subTxt.subsampled).toBe(true);
    expect(subTxt.keptCount).toBe(2);
    expect(subTxt.text).toContain('# 3D point list');
  });

  it('parses capture.json pose variants (qvec/tvec, flat/nested c2w, position/forward/yawDeg/default) and rejects invalid inputs', () => {
    expect(() => parseCaptureJsonPoses('not-an-object')).toThrow(/Invalid capture\.json pose schema/);
    expect(() => parseCaptureJsonPoses({})).toThrow(/must contain a non-empty poses/);

    // cameras alias + frame string/number/omitted + all pose forms in RDF
    const rdfSet = parseCaptureJsonPoses({
      coordSystem: 'rdf',
      cameras: [
        { frame: 'custom_frame', qvec: [1, 0, 0, 0], tvec: [0, 0, -2] },
        {
          frame: 7,
          c2w: [
            [1, 0, 0, 1],
            [0, 1, 0, 2],
            [0, 0, 1, 3],
            [0, 0, 0, 1],
          ],
        },
        { position: [1, 0, 0], forward: [0, 0, 2] },
        { position: [2, 0, 0], yawDeg: 45 },
        { position: [3, 0, 0] },
      ],
    });
    expect(rdfSet.poses.map((p) => p.name)).toEqual([
      'custom_frame',
      'frame_00007',
      'frame_00002',
      'frame_00003',
      'frame_00004',
    ]);
    expect(rdfSet.poses[4]!.forward).toEqual([0, 0, 1]);

    // frames alias + flat c2w + RUB defaults + explicit name sorting
    const rubSet = parseCaptureJsonPoses({
      coordSystem: 'rub',
      alreadyWorldSpace: true,
      mode: '360-room',
      maxYawDeviationDeg: 90,
      frames: [
        { name: 'z_cam', c2w: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
        { name: 'a_cam', position: [0, 0, 0], yawDeg: 90, pitchDeg: 10 },
        { name: 'm_cam', position: [1, 2, 3] },
      ],
    });
    expect(rubSet.poses.map((p) => p.name)).toEqual(['a_cam', 'm_cam', 'z_cam']);
    expect(rubSet.poses[2]!.forward[0]).toBeCloseTo(0);
    expect(rubSet.poses[2]!.forward[1]).toBeCloseTo(0);
    expect(rubSet.poses[2]!.forward[2]).toBeCloseTo(-1);
    expect(rubSet.poses[1]!.forward).toEqual([0, 0, -1]);

    // Degenerate c2w forward axis
    expect(() =>
      parseCaptureJsonPoses({
        poses: [{ c2w: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1] }],
      }),
    ).toThrow(/Degenerate c2w forward axis/);

    // Degenerate forward vector
    expect(() =>
      parseCaptureJsonPoses({
        poses: [{ position: [0, 0, 0], forward: [0, 0, 0] }],
      }),
    ).toThrow(/Degenerate forward vector/);

    // Missing pose fields
    expect(() => parseCaptureJsonPoses({ poses: [{ name: 'empty' }] })).toThrow(
      /must provide \(qvec \+ tvec\), c2w, or position/,
    );
  });

  it('auto-detects JSON, text, and binary payloads in parsePosePayload and rejects bad/oversized inputs', () => {
    const enc = new TextEncoder();

    expect(() => parsePosePayload(new Uint8Array(0))).toThrow(/Empty pose payload/);
    expect(() => parsePosePayload(new Uint8Array(POSE_IMPORT_MAX_BYTES + 1))).toThrow(/exceeds 16 MiB/);

    // Leading whitespace JSON auto-detection & malformed JSON
    const wsJson = enc.encode('  \t\r\n{"poses":[{"position":[0,0,0]}]}');
    expect(parsePosePayload(wsJson).format).toBe('capture-json');
    expect(() => parsePosePayload(enc.encode('{bad json'), { filename: 'capture.json' })).toThrow(/Malformed JSON/);

    // Explicit .txt valid and empty
    const txtBuf = enc.encode('1 1 0 0 0 0 0 0 1 img0.jpg\n\n');
    expect(parsePosePayload(txtBuf, { filename: 'images.txt' }).format).toBe('colmap-images-txt');
    expect(() => parsePosePayload(enc.encode('# only comments\n'), { contentType: 'text/plain' })).toThrow(
      /zero registered camera poses/,
    );

    // Generic octet-stream heuristic -> text
    expect(parsePosePayload(txtBuf, { contentType: 'application/octet-stream' }).format).toBe('colmap-images-txt');

    // Printable whitespace-only falls through to binary -> fails as truncated binary
    expect(() => parsePosePayload(enc.encode('   \n  '))).toThrowError(ColmapParseError);

    // Explicit .bin empty vs valid
    expect(() => parsePosePayload(buildImagesBin([]), { filename: 'images.bin' })).toThrow(
      /zero registered camera poses/,
    );
    const binBuf = buildImagesBin([
      { imageId: 1, qvec: [1, 0, 0, 0], tvec: [0, 0, 0], cameraId: 1, name: 'img0.jpg', numPoints2D: 0n },
    ]);
    expect(parsePosePayload(binBuf, { filename: 'images.bin' }).format).toBe('colmap-images-bin');
  });

  it('derives capture envelopes for alreadyWorldSpace, ply/spz, front-hemisphere, 360-room, and overrides', () => {
    expect(() => deriveCaptureEnvelopeFromPoses([], { storedFormat: 'spz' })).toThrow(/zero camera poses/);

    // alreadyWorldSpace + front-hemisphere with maxYawDeviationDegOverride clamping
    const worldRes = deriveCaptureEnvelopeFromPoses(
      [
        { name: 'c0', position: [0, 1, 0], forward: [0, 0, -1], coordSystem: 'rub', alreadyWorldSpace: true },
        { name: 'c1', position: [2, 1, 1], forward: [0.3, 0, -0.95], coordSystem: 'rub', alreadyWorldSpace: true },
        { name: 'c2', position: [-1, 0, -1], forward: [-0.3, 0, -0.95], coordSystem: 'rub', alreadyWorldSpace: true },
      ],
      { storedFormat: 'spz', maxYawDeviationDegOverride: 200 },
    );
    expect(worldRes.captureEnvelope.mode).toBe('front-hemisphere');
    expect(worldRes.captureEnvelope.maxYawDeviationDeg).toBe(175);

    // PLY (no RDF->RUB flip) + 360-room auto-classification
    const room360 = deriveCaptureEnvelopeFromPoses(
      [
        { name: 'c0', position: [0, 0, 0], forward: [0, 0, 1], coordSystem: 'rdf' },
        { name: 'c1', position: [1, 0, 0], forward: [1, 0, 0], coordSystem: 'rdf' },
        { name: 'c2', position: [0, 0, 1], forward: [0, 0, -1], coordSystem: 'rdf' },
        { name: 'c3', position: [-1, 0, 0], forward: [-1, 0, 0], coordSystem: 'rdf' },
      ],
      { storedFormat: 'ply' },
    );
    expect(room360.captureEnvelope.mode).toBe('360-room');
    expect(room360.captureEnvelope.lockYawToEnvelope).toBe(false);

    // Explicit modeOverride
    const forced = deriveCaptureEnvelopeFromPoses(
      [{ name: 'c0', position: [0, 0, 0], forward: [0, 0, 1], coordSystem: 'rdf' }],
      { storedFormat: 'spz', modeOverride: '360-room' },
    );
    expect(forced.captureEnvelope.mode).toBe('360-room');
  });
});
