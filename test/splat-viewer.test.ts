import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { clampPositionToSpawnRadius } from '../src/client/splat-renderer.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import { generateSyntheticRoomImage } from '../src/shared/anchor-codec.js';
import type { BakedSplatRef, WalkWorldProject } from '../src/shared/schema.js';
import type { BackendDescriptor } from '../src/shared/stage-protocol.js';
import {
  compressGzipBytes,
  decodeSplatBytes,
  encodeSpzUncompressed,
  generateSyntheticChapelSplatPly,
  inspectSplatBytes,
} from '../src/shared/splat-codec.js';
import { mergeWorldForgeReimport } from '../src/shared/wf-importer.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'spike/fixtures/chapel-threshold.json');
const SAMPLE_PLY_FIXTURE_PATH = resolve(process.cwd(), 'spike/fixtures/chapel-nave-sample.ply');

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
});
