// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { clampPositionToSpawnRadius, computeViewMatrix } from '../src/shared/splat-math.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import { generateSyntheticRoomImage } from '../src/server/anchor-codec.js';
import type { BakedSplatRef, WalkWorldProject } from '../src/shared/schema.js';
import type { BackendDescriptor } from '../src/shared/stage-protocol.js';
import {
  compressGzipBytes,
  decodePlySplat,
  decodeSplatBytes,
  encodeSpzUncompressed,
  encodeSpzV3Uncompressed,
  generateSyntheticChapelSplatPly,
  inspectSplatBytes,
  parsePlyHeader,
  parseSpzHeaderFromUncompressed,
} from '../src/shared/splat-codec.js';
import { mergeWorldForgeReimport } from '../src/shared/wf-importer.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'fixtures/chapel-threshold.json');
const SAMPLE_PLY_FIXTURE_PATH = resolve(process.cwd(), 'fixtures/chapel-nave-sample.ply');

const tempDirs: string[] = [];
const runningServers: StudioServerInstance[] = [];

function createTempWorkspace(): { worldsDir: string; ledgerPath: string } {
  const dir = mkdtempSync(join(tmpdir(), 'charter-splat-test-'));
  tempDirs.push(dir);
  return {
    worldsDir: join(dir, 'worlds'),
    ledgerPath: join(dir, 'spend-ledger.json'),
  };
}

afterEach(async () => {
  while (runningServers.length > 0) {
    await runningServers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Phase 3A 3DGS Splat Codec (.ply & .spz NGSP) & Camera Clamp', () => {
  it('matches the checked-in deterministic chapel-nave-sample.ply fixture and decodes valid Gaussians', async () => {
    const generated = generateSyntheticChapelSplatPly(42);
    const fixtureBytes = new Uint8Array(readFileSync(SAMPLE_PLY_FIXTURE_PATH));
    expect(Buffer.compare(Buffer.from(generated), Buffer.from(fixtureBytes))).toBe(0);

    const header = await inspectSplatBytes(fixtureBytes);
    expect(header.format).toBe('ply');
    expect(header.gaussianCount).toBeGreaterThan(2500);

    const cloud = await decodeSplatBytes(fixtureBytes);
    expect(cloud.format).toBe('ply');
    expect(cloud.count).toBe(header.gaussianCount);
    expect(cloud.positions.length).toBe(cloud.count * 3);
    expect(cloud.scales.length).toBe(cloud.count * 3);
    expect(cloud.rotations.length).toBe(cloud.count * 4);
    expect(cloud.colors.length).toBe(cloud.count * 4);

    // Check chapel bounds and unit quaternions
    expect(cloud.boundsMin[0]).toBeLessThan(-3.5);
    expect(cloud.boundsMax[0]).toBeGreaterThan(3.5);
    expect(cloud.boundsMax[1]).toBeGreaterThan(4.0);
    for (let i = 0; i < Math.min(200, cloud.count); i++) {
      const w = cloud.rotations[i * 4]!;
      const x = cloud.rotations[i * 4 + 1]!;
      const y = cloud.rotations[i * 4 + 2]!;
      const z = cloud.rotations[i * 4 + 3]!;
      expect(Math.hypot(w, x, y, z)).toBeCloseTo(1.0, 4);
      expect(cloud.scales[i * 3]!).toBeGreaterThan(0);
    }
  });

  it('round-trips decoded clouds through gzipped .spz (NGSP v2) within quantization tolerance', async () => {
    const plyBytes = generateSyntheticChapelSplatPly(42);
    const original = await decodeSplatBytes(plyBytes);

    const rawSpz = encodeSpzUncompressed(original, 12);
    const gzSpz = await compressGzipBytes(rawSpz);

    // Gzipped SPZ should be substantially smaller than raw binary PLY
    expect(gzSpz.byteLength).toBeLessThan(plyBytes.byteLength * 0.6);

    const info = await inspectSplatBytes(gzSpz);
    expect(info.format).toBe('spz');
    expect(info.version).toBe(2);
    expect(info.gaussianCount).toBe(original.count);

    const decoded = await decodeSplatBytes(gzSpz);
    expect(decoded.format).toBe('spz');
    expect(decoded.count).toBe(original.count);

    for (let i = 0; i < 64; i++) {
      const idx = Math.floor((i * original.count) / 64);
      expect(decoded.positions[idx * 3]!).toBeCloseTo(original.positions[idx * 3]!, 2);
      expect(decoded.positions[idx * 3 + 1]!).toBeCloseTo(original.positions[idx * 3 + 1]!, 2);
      expect(decoded.positions[idx * 3 + 2]!).toBeCloseTo(original.positions[idx * 3 + 2]!, 2);
      expect(Math.abs(decoded.colors[idx * 4]! - original.colors[idx * 4]!)).toBeLessThanOrEqual(8);
    }
  });

  it('round-trips SPZ v3 smallest-three quaternions, fine sub-mm scales, and budgeted maxSplats decimation', async () => {
    // Non-trivial asymmetric quaternions testing all 4 largest-component cases (x, y, z, w) + sub-mm FlashWorld scales
    const quats: Array<[number, number, number, number]> = [
      [0.85, 0.25, -0.35, 0.3], // w largest
      [0.12, -0.92, 0.28, -0.24], // x largest (negative -> tests sign flip)
      [0.18, 0.22, 0.91, -0.3], // y largest
      [-0.2, 0.31, -0.15, 0.91], // z largest
    ];
    const n = 40;
    const positions = new Float32Array(n * 3);
    const scales = new Float32Array(n * 3);
    const rotations = new Float32Array(n * 4);
    const colors = new Uint8Array(n * 4);

    for (let i = 0; i < n; i++) {
      positions[i * 3] = (i - 20) * 0.05;
      positions[i * 3 + 1] = 0.1;
      positions[i * 3 + 2] = -1.2 - i * 0.02;
      scales[i * 3] = 0.0008; // FlashWorld sub-mm scale (must not clamp up to 0.002!)
      scales[i * 3 + 1] = 0.0012;
      scales[i * 3 + 2] = 0.0005;
      const [qw, qx, qy, qz] = quats[i % 4]!;
      const len = Math.hypot(qw, qx, qy, qz);
      rotations[i * 4] = qw / len;
      rotations[i * 4 + 1] = qx / len;
      rotations[i * 4 + 2] = qy / len;
      rotations[i * 4 + 3] = qz / len;
      colors[i * 4] = 180;
      colors[i * 4 + 1] = 140;
      colors[i * 4 + 2] = 90;
      colors[i * 4 + 3] = i < 15 ? 4 : 200 + (i % 50); // 15 low-alpha dust + 25 opaque splats
    }

    const rawV3 = encodeSpzV3Uncompressed({
      format: 'spz',
      count: n,
      positions,
      scales,
      rotations,
      colors,
      boundsMin: [-1, 0, -2],
      boundsMax: [1, 1, -1],
    });
    const gzV3 = await compressGzipBytes(rawV3);
    const info = await inspectSplatBytes(gzV3);
    expect(info.format).toBe('spz');
    expect(info.version).toBe(3);
    expect(info.gaussianCount).toBe(n);

    const decodedFull = await decodeSplatBytes(gzV3);
    expect(decodedFull.count).toBe(n);
    // Sub-mm FlashWorld scales preserved (< 0.0015, never clamped up to 0.002)
    expect(decodedFull.scales[0]).toBeLessThan(0.0011);
    expect(decodedFull.scales[0]).toBeGreaterThan(0.0006);
    expect(decodedFull.scales[2]).toBeLessThan(0.0007);

    // Verify all 4 quaternion largest-index slots decode back to exact same rotation (q == +q or -q)
    for (let i = 0; i < 4; i++) {
      const dot =
        Math.abs(
          decodedFull.rotations[i * 4]! * rotations[i * 4]! +
            decodedFull.rotations[i * 4 + 1]! * rotations[i * 4 + 1]! +
            decodedFull.rotations[i * 4 + 2]! * rotations[i * 4 + 2]! +
            decodedFull.rotations[i * 4 + 3]! * rotations[i * 4 + 3]!,
        );
      expect(dot).toBeGreaterThan(0.999);
    }

    // Verify budgeted decimation skips minAlpha dust and caps output count cleanly
    const decimated = await decodeSplatBytes(gzV3, 'spz', { maxSplats: 12, minAlpha: 10 });
    expect(decimated.originalCount).toBe(n);
    expect(decimated.count).toBe(12);
    for (let i = 0; i < decimated.count; i++) {
      expect(decimated.colors[i * 4 + 3]!).toBeGreaterThanOrEqual(200);
    }
  });

  it('decodes ASCII .ply files and rejects malformed or truncated splat payloads', async () => {
    const asciiPly = new TextEncoder().encode(
      [
        'ply',
        'format ascii 1.0',
        'element vertex 2',
        'property float x',
        'property float y',
        'property float z',
        'property uchar red',
        'property uchar green',
        'property uchar blue',
        'property float opacity',
        'property float scale_0',
        'property float scale_1',
        'property float scale_2',
        'property float rot_0',
        'property float rot_1',
        'property float rot_2',
        'property float rot_3',
        'end_header',
        '0.0 1.0 -2.0 220 120 40 2.0 -2.3 -2.3 -2.3 1.0 0.0 0.0 0.0',
        '1.5 2.0 -3.0 80 140 210 1.5 -2.0 -2.0 -2.0 1.0 0.0 0.0 0.0',
        '',
      ].join('\n'),
    );

    const cloud = await decodeSplatBytes(asciiPly);
    expect(cloud.count).toBe(2);
    expect(cloud.positions[0]).toBeCloseTo(0.0, 5);
    expect(cloud.positions[2]).toBeCloseTo(-2.0, 5);
    expect(cloud.colors[0]).toBe(220);
    expect(cloud.colors[5]).toBe(140);

    // Garbage bytes rejected
    await expect(inspectSplatBytes(new TextEncoder().encode('not-a-valid-splat-binary-file'))).rejects.toThrow(
      /unrecognized splat/i,
    );

    // Truncated PLY rejected
    const truncated = generateSyntheticChapelSplatPly(42).subarray(0, 500);
    await expect(inspectSplatBytes(truncated)).rejects.toThrow(/truncated/i);
  });

  it('applies maxSplats and minAlpha opacity decimation cleanly to both binary and ASCII .ply inputs', async () => {
    // 1. Binary LE .ply via decodeSplatBytes forwarding
    const plyBytes = generateSyntheticChapelSplatPly(42);
    const full = await decodeSplatBytes(plyBytes);
    expect(full.originalCount).toBe(full.count);
    expect(full.count).toBeGreaterThan(2500);

    const capped = await decodeSplatBytes(plyBytes, 'ply', { maxSplats: 256, minAlpha: 20 });
    expect(capped.format).toBe('ply');
    expect(capped.originalCount).toBe(full.count);
    expect(capped.count).toBe(256);
    expect(capped.positions.length).toBe(256 * 3);
    expect(capped.scales.length).toBe(256 * 3);
    expect(capped.rotations.length).toBe(256 * 4);
    expect(capped.colors.length).toBe(256 * 4);
    for (let i = 0; i < capped.count; i++) {
      expect(capped.colors[i * 4 + 3]!).toBeGreaterThanOrEqual(20);
    }

    // 2. ASCII .ply with mixed low-opacity dust (sigmoid(-6) ~= 0.002 -> alpha 1) and opaque splats
    const rows: string[] = [];
    for (let i = 0; i < 30; i++) {
      const opacityLogit = i < 12 ? -6.0 : 1.0 + (i - 12) * 0.15;
      rows.push(`${i * 0.1} 1.0 -2.0 200 160 110 ${opacityLogit.toFixed(3)} -2.5 -2.5 -2.5 1.0 0.0 0.0 0.0`);
    }
    const asciiPly = new TextEncoder().encode(
      [
        'ply',
        'format ascii 1.0',
        `element vertex ${rows.length}`,
        'property float x',
        'property float y',
        'property float z',
        'property uchar red',
        'property uchar green',
        'property uchar blue',
        'property float opacity',
        'property float scale_0',
        'property float scale_1',
        'property float scale_2',
        'property float rot_0',
        'property float rot_1',
        'property float rot_2',
        'property float rot_3',
        'end_header',
        ...rows,
        '',
      ].join('\n'),
    );

    const decimatedAscii = await decodeSplatBytes(asciiPly, 'ply', { maxSplats: 10, minAlpha: 30 });
    expect(decimatedAscii.originalCount).toBe(30);
    expect(decimatedAscii.count).toBe(10);
    for (let i = 0; i < decimatedAscii.count; i++) {
      expect(decimatedAscii.colors[i * 4 + 3]!).toBeGreaterThanOrEqual(180);
    }

    // 3. minAlpha-only filtering (passes 18 of 30)
    const filteredAscii = await decodeSplatBytes(asciiPly, 'ply', { minAlpha: 30 });
    expect(filteredAscii.originalCount).toBe(30);
    expect(filteredAscii.count).toBe(18);
  });

  it('decodes SPZ v1 float16 and raw uncompressed SPZ payloads cleanly and rejects invalid headers', async () => {
    // Build a valid uncompressed SPZ v1 buffer (2 points, float16 positions: 0.0, 1.5, -2.0 and subnormal + negative)
    const count = 2;
    const total = 16 + count * 6 + count + count * 3 + count * 3 + count * 3;
    const spzV1 = new Uint8Array(total);
    const dv = new DataView(spzV1.buffer);
    dv.setUint32(0, 0x5053474e, true); // NGSP
    dv.setUint32(4, 1, true); // version 1
    dv.setUint32(8, count, true);
    dv.setUint8(12, 0); // shDegree
    dv.setUint8(13, 12); // fractionalBits
    dv.setUint8(14, 0);
    dv.setUint8(15, 0);

    // float16 helper values: 1.5 = 0x3e00, -2.0 = 0xc000, subnormal = 0x0001, 0.0 = 0x0000
    let off = 16;
    dv.setUint16(off, 0x3e00, true); off += 2; // x0 = 1.5
    dv.setUint16(off, 0x0001, true); off += 2; // y0 = tiny subnormal
    dv.setUint16(off, 0xc000, true); off += 2; // z0 = -2.0
    dv.setUint16(off, 0x0000, true); off += 2; // x1 = 0
    dv.setUint16(off, 0x3c00, true); off += 2; // y1 = 1.0
    dv.setUint16(off, 0xbc00, true); off += 2; // z1 = -1.0

    spzV1[off++] = 240; // alpha0
    spzV1[off++] = 10; // alpha1 (filtered out by minAlpha)
    // colors (2 * 3)
    for (let i = 0; i < 6; i++) spzV1[off++] = 128;
    // scales (2 * 3)
    for (let i = 0; i < 6; i++) spzV1[off++] = 112;
    // rotations (2 * 3)
    for (let i = 0; i < 6; i++) spzV1[off++] = 128;

    const info = await inspectSplatBytes(spzV1);
    expect(info.format).toBe('spz');
    expect(info.version).toBe(1);
    expect(info.gaussianCount).toBe(2);

    const decodedV1 = await decodeSplatBytes(spzV1);
    expect(decodedV1.format).toBe('spz');
    expect(decodedV1.count).toBe(2);
    expect(decodedV1.positions[0]).toBeCloseTo(1.5, 4);
    expect(decodedV1.positions[1]).toBeGreaterThan(0);
    expect(decodedV1.positions[2]).toBeCloseTo(-2.0, 4);

    // Filtered raw SPZ v1
    const filteredV1 = await decodeSplatBytes(spzV1, 'spz', { minAlpha: 50 });
    expect(filteredV1.count).toBe(1);
    expect(filteredV1.originalCount).toBe(2);

    // Corrupt SPZ version & truncated body rejected
    const badVer = spzV1.slice();
    new DataView(badVer.buffer).setUint32(4, 99, true);
    await expect(inspectSplatBytes(badVer)).rejects.toThrow(/Unsupported SPZ version/);
    await expect(decodeSplatBytes(spzV1.subarray(0, 20))).rejects.toThrow(/Truncated SPZ/);
  });

  it('strictly clamps walking movement to spawnPose.moveRadiusMeters', () => {
    const spawn = { position: [0, 1.65, 3.2] as [number, number, number], yawDeg: 0, moveRadiusMeters: 2.5 };

    const inside = clampPositionToSpawnRadius(spawn, 1.0, 1.65, 2.2);
    expect(inside.clamped).toBe(false);
    expect(inside.x).toBeCloseTo(1.0, 5);
    expect(inside.z).toBeCloseTo(2.2, 5);
    expect(inside.distanceFromSpawn).toBeCloseTo(Math.hypot(1.0, -1.0), 5);

    const outside = clampPositionToSpawnRadius(spawn, 6.0, 5.0, 3.2);
    expect(outside.clamped).toBe(true);
    expect(outside.distanceFromSpawn).toBeCloseTo(2.5, 5);
    expect(outside.x).toBeCloseTo(2.5, 5);
    expect(outside.z).toBeCloseTo(3.2, 5);
    expect(outside.y).toBeCloseTo(2.45, 5); // sy + 0.8 ceiling

    // Verify pure view-matrix math (yaw=0, pitch=0 at origin -> identity; translated camera -> -camPos)
    const mat = computeViewMatrix({ x: 1, y: 2, z: 3, yawRad: 0, pitchRad: 0 }, new Float32Array(16));
    expect(mat[0]).toBeCloseTo(1, 5);
    expect(mat[5]).toBeCloseTo(1, 5);
    expect(mat[10]).toBeCloseTo(1, 5);
    expect(mat[12]).toBeCloseTo(-1, 5);
    expect(mat[13]).toBeCloseTo(-2, 5);
    expect(mat[14]).toBeCloseTo(-3, 5);
    expect(mat[15]).toBe(1);
  });
});

describe('Phase 3A Studio Server /splat HTTP Routes (real 127.0.0.1 boundary)', () => {
  it('registers baked-splat-3d in stage.hello backends and enforces CSRF, Origin, format, and size bounds', async () => {
    const { worldsDir, ledgerPath } = createTempWorkspace();
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir,
      ledgerPath,
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
      splatMaxBytes: 32 * 1024, // 32 KiB limit for fast deterministic 413 test
    });
    runningServers.push(srv);

    const boot = (await (await fetch(`${srv.url}/api/bootstrap`)).json()) as {
      csrfToken: string;
      limits: { splatMaxBytes: number };
    };
    expect(boot.limits.splatMaxBytes).toBe(32 * 1024);

    // Real WebSocket stage.hello handshake advertises baked-splat-3d descriptor
    const helloBackends = await new Promise<BackendDescriptor[]>((resolveWs, rejectWs) => {
      const ws = new WebSocket(`${srv.url.replace(/^http/, 'ws')}/api/stage?token=${boot.csrfToken}`);
      ws.once('error', rejectWs);
      ws.once('message', (raw) => {
        const msg = JSON.parse(String(raw)) as { type?: string; availableBackends?: BackendDescriptor[] };
        ws.close();
        resolveWs(msg.availableBackends ?? []);
      });
    });
    const splatDesc = helloBackends.find((b) => b.id === 'baked-splat-3d');
    expect(splatDesc).toBeDefined();
    expect(splatDesc?.tier).toBe('baked-3dgs');
    expect(splatDesc?.available).toBe(true);
    expect(splatDesc?.estimatedCostPerSecUsd).toBe(0);

    // 404 before any splat exists
    const missingGet = await fetch(`${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`);
    expect(missingGet.status).toBe(404);

    // 403 without CSRF token
    const noCsrf = await fetch(`${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: Buffer.from('0123456789abcdef0123456789abcdef'),
    });
    expect(noCsrf.status).toBe(403);

    // 403 with non-loopback Origin
    const badOrigin = await fetch(`${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Charter-Token': boot.csrfToken,
        Origin: 'https://untrusted.example',
      },
      body: Buffer.from('0123456789abcdef0123456789abcdef'),
    });
    expect(badOrigin.status).toBe(403);

    // 400 INVALID_SPLAT on garbage bytes
    const corrupt = await fetch(`${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Charter-Token': boot.csrfToken,
      },
      body: Buffer.from('totally-invalid-splat-binary-content'),
    });
    expect(corrupt.status).toBe(400);
    const corruptJson = (await corrupt.json()) as { error: string };
    expect(corruptJson.error).toBe('INVALID_SPLAT');

    // 413 PAYLOAD_TOO_LARGE when exceeding server splatMaxBytes
    const oversizedBuf = readFileSync(SAMPLE_PLY_FIXTURE_PATH); // ~180+ KB > 32 KiB test bound
    const tooLarge = await fetch(`${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Charter-Token': boot.csrfToken,
      },
      body: oversizedBuf,
    });
    expect(tooLarge.status).toBe(413);
    const tooLargeJson = (await tooLarge.json()) as { error: string };
    expect(tooLargeJson.error).toBe('PAYLOAD_TOO_LARGE');
  });

  it('supports binary .ply upload, JSON gzip .spz replacement, ETag GET, staleness tracking, re-import preservation, and DELETE cleanup', async () => {
    const { worldsDir, ledgerPath } = createTempWorkspace();
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir,
      ledgerPath,
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
    });
    runningServers.push(srv);

    const token = srv.csrfToken;

    // 1. Upload initial canonical anchor on chapel-nave so bakedSplat stamps sourceAnchorSha256
    const anchor1Img = await generateSyntheticRoomImage(101, 640, 360);
    const anchor1Res = await fetch(
      `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/anchor`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Charter-Token': token },
        body: JSON.stringify({
          slot: 'canonical',
          base64Data: anchor1Img.toString('base64'),
          provenanceKind: 'manual-upload',
        }),
      },
    );
    expect(anchor1Res.status).toBe(200);
    const anchor1Data = (await anchor1Res.json()) as { anchorRef: { sha256: string } };
    const initialAnchorSha = anchor1Data.anchorRef.sha256;

    // 2. Upload real binary .ply fixture via application/octet-stream
    const plyBuf = readFileSync(SAMPLE_PLY_FIXTURE_PATH);
    const expectedPlySha = createHash('sha256').update(plyBuf).digest('hex');
    const postPly = await fetch(
      `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat?format=ply&generatorId=synthetic-chapel-fixture&moveRadiusMeters=4.2`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Charter-Token': token,
        },
        body: plyBuf,
      },
    );
    expect(postPly.status).toBe(200);
    const plyResult = (await postPly.json()) as {
      splatRef: BakedSplatRef;
      project: WalkWorldProject;
    };
    expect(plyResult.splatRef.format).toBe('ply');
    expect(plyResult.splatRef.sha256).toBe(expectedPlySha);
    expect(plyResult.splatRef.spawnPose?.moveRadiusMeters).toBe(4.2);
    expect(plyResult.splatRef.provenance.sourceAnchorSha256).toBe(initialAnchorSha);
    expect(plyResult.splatRef.gaussianCount).toBeGreaterThan(2500);

    const plyDiskPath = join(worldsDir, 'chapel-threshold', 'splats', 'chapel-nave.ply');
    expect(existsSync(plyDiskPath)).toBe(true);

    // 3. GET /splat serves byte-identical .ply with ETag and X-Splat-Format
    const getPly = await fetch(`${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`);
    expect(getPly.status).toBe(200);
    expect(getPly.headers.get('x-splat-format')).toBe('ply');
    expect(getPly.headers.get('etag')).toBe(`"${expectedPlySha}"`);
    const downloadedPly = Buffer.from(await getPly.arrayBuffer());
    expect(Buffer.compare(downloadedPly, plyBuf)).toBe(0);

    // 4. Replace with gzipped .spz via JSON base64Data — old .ply file must be removed
    const decodedCloud = await decodeSplatBytes(new Uint8Array(plyBuf));
    const gzSpzBytes = await compressGzipBytes(encodeSpzUncompressed(decodedCloud, 12));
    const spzBuf = Buffer.from(gzSpzBytes);
    const expectedSpzSha = createHash('sha256').update(spzBuf).digest('hex');

    const postSpz = await fetch(
      `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Charter-Token': token,
        },
        body: JSON.stringify({
          base64Data: spzBuf.toString('base64'),
          format: 'spz',
          generatorId: 'flashworld-test',
          spawnPose: { position: [0, 1.6, 2.8], yawDeg: 10, moveRadiusMeters: 5.0 },
        }),
      },
    );
    expect(postSpz.status).toBe(200);
    const spzResult = (await postSpz.json()) as {
      splatRef: BakedSplatRef;
      project: WalkWorldProject;
    };
    expect(spzResult.splatRef.format).toBe('spz');
    expect(spzResult.splatRef.sha256).toBe(expectedSpzSha);
    expect(spzResult.splatRef.gaussianCount).toBe(decodedCloud.count);
    expect(spzResult.splatRef.spawnPose?.moveRadiusMeters).toBe(5.0);
    expect(spzResult.splatRef.provenance.sourceAnchorSha256).toBe(initialAnchorSha);

    // Old .ply file cleaned up, .spz file on disk
    const spzDiskPath = join(worldsDir, 'chapel-threshold', 'splats', 'chapel-nave.spz');
    expect(existsSync(plyDiskPath)).toBe(false);
    expect(existsSync(spzDiskPath)).toBe(true);

    const getSpz = await fetch(`${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`);
    expect(getSpz.status).toBe(200);
    expect(getSpz.headers.get('x-splat-format')).toBe('spz');
    const redownloadedSpz = new Uint8Array(await getSpz.arrayBuffer());
    const roundTripped = await decodeSplatBytes(redownloadedSpz);
    expect(roundTripped.format).toBe('spz');
    expect(roundTripped.count).toBe(decodedCloud.count);

    // 5. Updating canonical anchor causes anchor-staleness mismatch (sourceAnchorSha256 !== canonicalAnchor.sha256)
    const anchor2Img = await generateSyntheticRoomImage(999, 640, 360);
    const anchor2Res = await fetch(
      `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/anchor`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Charter-Token': token },
        body: JSON.stringify({
          slot: 'canonical',
          base64Data: anchor2Img.toString('base64'),
          provenanceKind: 'pinned-walk-frame',
        }),
      },
    );
    expect(anchor2Res.status).toBe(200);
    const anchor2Data = (await anchor2Res.json()) as {
      anchorRef: { sha256: string };
      project: WalkWorldProject;
    };
    const naveAfterAnchorUpdate = anchor2Data.project.rooms.find((r) => r.id === 'chapel-nave')!;
    expect(naveAfterAnchorUpdate.neural.canonicalAnchor?.sha256).toBe(anchor2Data.anchorRef.sha256);
    expect(naveAfterAnchorUpdate.neural.bakedSplat?.provenance.sourceAnchorSha256).toBe(initialAnchorSha);
    expect(naveAfterAnchorUpdate.neural.bakedSplat?.provenance.sourceAnchorSha256).not.toBe(
      naveAfterAnchorUpdate.neural.canonicalAnchor?.sha256,
    );

    // 6. Non-destructive world-forge re-import preserves bakedSplat
    const wfJson = JSON.parse(readFileSync(CHAPEL_FIXTURE_PATH, 'utf8'));
    const reimported = mergeWorldForgeReimport(anchor2Data.project, wfJson);
    const naveAfterReimport = reimported.project.rooms.find((r) => r.id === 'chapel-nave')!;
    expect(naveAfterReimport.neural.bakedSplat?.sha256).toBe(expectedSpzSha);

    // 7. DELETE /splat removes metadata & disk file; GET returns 404
    const delRes = await fetch(`${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`, {
      method: 'DELETE',
      headers: { 'X-Charter-Token': token },
    });
    expect(delRes.status).toBe(200);
    const delData = (await delRes.json()) as { project: WalkWorldProject };
    expect(delData.project.rooms.find((r) => r.id === 'chapel-nave')?.neural.bakedSplat).toBeUndefined();
    expect(existsSync(spzDiskPath)).toBe(false);

    const getAfterDel = await fetch(`${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`);
    expect(getAfterDel.status).toBe(404);
  });

  it('decodes all PLY scalar types (double/uchar/char/ushort/short/uint/int), ASCII SH+alpha, and rejects malformed PLY/SPZ headers', async () => {
    // Binary PLY exercising double, uchar, char, ushort, short, uint, int + RGB/alpha (no f_dc_0 / opacity)
    const headerStr = [
      'ply',
      'format binary_little_endian 1.0',
      'comment multi-type vertex test',
      'element vertex 1',
      'property double x',
      'property double y',
      'property double z',
      'property uchar red',
      'property uchar green',
      'property uchar blue',
      'property uchar alpha',
      'property char c_pad',
      'property ushort us_pad',
      'property short s_pad',
      'property uint ui_pad',
      'property int i_pad',
      'element face 0',
      'end_header',
      '',
    ].join('\n');
    const hdrBytes = new TextEncoder().encode(headerStr);
    const bodyBytes = new Uint8Array(8 * 3 + 4 + 1 + 2 + 2 + 4 + 4);
    const dv = new DataView(bodyBytes.buffer);
    dv.setFloat64(0, 1.25, true);
    dv.setFloat64(8, 2.5, true);
    dv.setFloat64(16, -3.75, true);
    dv.setUint8(24, 200);
    dv.setUint8(25, 100);
    dv.setUint8(26, 50);
    dv.setUint8(27, 230);
    dv.setInt8(28, -5);
    dv.setUint16(29, 10, true);
    dv.setInt16(31, -10, true);
    dv.setUint32(33, 100, true);
    dv.setInt32(37, -100, true);
    const binPly = new Uint8Array(hdrBytes.byteLength + bodyBytes.byteLength);
    binPly.set(hdrBytes, 0);
    binPly.set(bodyBytes, hdrBytes.byteLength);

    const decBin = decodePlySplat(binPly);
    expect(decBin.count).toBe(1);
    expect(decBin.positions[0]).toBeCloseTo(1.25, 4);
    expect(decBin.colors[0]).toBe(200);
    expect(decBin.colors[3]).toBe(230);

    // ASCII PLY with f_dc_0/1/2 + alpha float (no opacity/scale/rot)
    const asciiSh = new TextEncoder().encode(
      [
        'ply',
        'format ascii 1.0',
        'element vertex 1',
        'property float x',
        'property float y',
        'property float z',
        'property float f_dc_0',
        'property float f_dc_1',
        'property float f_dc_2',
        'property float alpha',
        'end_header',
        '0 1 -2 0.5 -0.2 0.1 0.8',
        '',
      ].join('\n'),
    );
    const decAsciiSh = await decodeSplatBytes(asciiSh);
    expect(decAsciiSh.count).toBe(1);
    expect(decAsciiSh.colors[3]).toBe(204);

    // PLY & SPZ header error branches
    expect(() => parsePlyHeader(new TextEncoder().encode('not-ply'))).toThrow(/missing "ply"/);
    expect(() => parsePlyHeader(new TextEncoder().encode('ply\nformat ascii 1.0\n'))).toThrow(
      /end_header/,
    );
    expect(() =>
      parsePlyHeader(new TextEncoder().encode('ply\nformat binary_big_endian 1.0\nend_header\n')),
    ).toThrow(/Unsupported PLY format/);
    expect(() =>
      parsePlyHeader(
        new TextEncoder().encode(
          'ply\nformat ascii 1.0\nelement vertex 1\nproperty list uchar int idx\nend_header\n',
        ),
      ),
    ).toThrow(/list property/);
    expect(() =>
      parsePlyHeader(
        new TextEncoder().encode(
          'ply\nformat ascii 1.0\nelement vertex 1\nproperty bogus x\nend_header\n',
        ),
      ),
    ).toThrow(/Unsupported PLY vertex property/);
    expect(() =>
      parsePlyHeader(
        new TextEncoder().encode('ply\nelement vertex 1\nproperty float x\nend_header\n'),
      ),
    ).toThrow(/missing format/);
    expect(() =>
      parsePlyHeader(
        new TextEncoder().encode(
          'ply\nformat ascii 1.0\nelement vertex 0\nproperty float x\nend_header\n',
        ),
      ),
    ).toThrow(/positive integer/);
    expect(() =>
      parsePlyHeader(
        new TextEncoder().encode(
          'ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nend_header\n',
        ),
      ),
    ).toThrow(/x, y, z/);
    expect(() => parseSpzHeaderFromUncompressed(new Uint8Array(4))).toThrow(/shorter than 16/);
    expect(() => parseSpzHeaderFromUncompressed(new Uint8Array(16))).toThrow(/Invalid SPZ magic/);
    await expect(inspectSplatBytes(new Uint8Array(4))).rejects.toThrow(/too small/);
    await expect(decodeSplatBytes(new Uint8Array(20), 'ply')).rejects.toThrow(/Cannot decode splat/);
  });
});
