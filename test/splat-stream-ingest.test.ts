// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/splat-stream-ingest.test.ts
// Real-boundary tests for PR 8A: streaming SH0-compacting binary-LE .ply ingest (<= 256 MiB -> .spz v3),
// bit-for-bit parity with decodePlySplat, anti-OOM DoS guards, mutex/timeout, RDF->RUB flip,
// atomic .tmp -> rename + post-rename stale .ply unlink, and a real >100 MiB Brush SH3 HTTP upload.

import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';

import {
  SplatIngestError,
  applyRdfToRubInPlace,
  createPlyStreamIngestor,
  parseStreamingPlyHeader,
  type SplatIngestReport,
} from '../src/server/splat-stream-ingest.js';
import { createStudioServer } from '../src/server/studio-server.js';
import { decodeSplatSyncForBake, encodeBakedSpzV3 } from '../src/server/splat-baker.js';
import {
  SH_C0,
  decodePlySplat,
  generateSyntheticChapelSplatPly,
} from '../src/shared/splat-codec.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'spike/fixtures/chapel-threshold.json');
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Build a Brush v0.3.0-style SH3 binary-LE .ply buffer (59 floats = 236 B/vertex, trailing x,y,z). */
function buildBrushSh3Ply(
  vertices: ReadonlyArray<{
    x: number;
    y: number;
    z: number;
    dc: [number, number, number];
    opacity: number;
    scale: [number, number, number];
    rot: [number, number, number, number];
  }>,
  trailingBlock?: Buffer,
): Buffer {
  const propLines: string[] = [
    'property float f_dc_0',
    'property float f_dc_1',
    'property float f_dc_2',
  ];
  for (let i = 0; i < 45; i++) {
    propLines.push(`property float f_rest_${i}`);
  }
  propLines.push(
    'property float opacity',
    'property float rot_0',
    'property float rot_1',
    'property float rot_2',
    'property float rot_3',
    'property float scale_0',
    'property float scale_1',
    'property float scale_2',
    'property float x',
    'property float y',
    'property float z',
  );

  const headerLines = [
    'ply',
    'format binary_little_endian 1.0',
    'comment Exported from Brush',
    'comment SH degree: 3',
    `element vertex ${vertices.length}`,
    ...propLines,
  ];
  if (trailingBlock) {
    headerLines.push('element face 1', 'property list uchar int vertex_indices');
  }
  headerLines.push('end_header\n');

  const headerBuf = Buffer.from(headerLines.join('\n'), 'ascii');
  const stride = 59 * 4; // 236 bytes
  const bodyBuf = Buffer.alloc(vertices.length * stride);
  const view = new DataView(bodyBuf.buffer, bodyBuf.byteOffset, bodyBuf.byteLength);

  for (let i = 0; i < vertices.length; i++) {
    const v = vertices[i]!;
    const base = i * stride;
    view.setFloat32(base + 0, v.dc[0], true);
    view.setFloat32(base + 4, v.dc[1], true);
    view.setFloat32(base + 8, v.dc[2], true);
    // Fill f_rest_0..44 with non-zero SH3 noise (must be discarded cleanly on ingest)
    for (let k = 0; k < 45; k++) {
      view.setFloat32(base + 12 + k * 4, ((i + k) % 7) * 0.03 - 0.09, true);
    }
    view.setFloat32(base + 192, v.opacity, true);
    view.setFloat32(base + 196, v.rot[0], true);
    view.setFloat32(base + 200, v.rot[1], true);
    view.setFloat32(base + 204, v.rot[2], true);
    view.setFloat32(base + 208, v.rot[3], true);
    view.setFloat32(base + 212, v.scale[0], true);
    view.setFloat32(base + 216, v.scale[1], true);
    view.setFloat32(base + 220, v.scale[2], true);
    view.setFloat32(base + 224, v.x, true);
    view.setFloat32(base + 228, v.y, true);
    view.setFloat32(base + 232, v.z, true);
  }

  return trailingBlock ? Buffer.concat([headerBuf, bodyBuf, trailingBlock]) : Buffer.concat([headerBuf, bodyBuf]);
}

/** Stream a Readable over raw Node HTTP so large >100 MiB tests never allocate a full raw Buffer. */
async function postStreamHttp(
  urlStr: string,
  headers: Record<string, string>,
  bodyStream: Readable,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const url = new URL(urlStr);
  return new Promise((resolveReq, rejectReq) => {
    const req = httpRequest(
      {
        hostname: url.hostname,
        port: Number(url.port),
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: Record<string, unknown>;
          try {
            parsed = JSON.parse(text) as Record<string, unknown>;
          } catch {
            parsed = { raw: text };
          }
          resolveReq({ status: res.statusCode ?? 0, body: parsed });
        });
      },
    );
    req.on('error', rejectReq);
    bodyStream.on('error', (err) => {
      req.destroy(err);
      rejectReq(err);
    });
    bodyStream.pipe(req);
  });
}

describe('PR 8A — Streaming SH0-Compacting .ply Ingest', () => {
  it('matches decodePlySplat bit-for-bit on standard Inria .ply and Brush trailing-xyz SH3 .ply across fragmented chunks', () => {
    // 1. Standard Inria layout (generated synthetic chapel PLY) sliced into tiny 73-byte chunks
    const standardPly = generateSyntheticChapelSplatPly(123);
    const refStandard = decodePlySplat(standardPly);

    const ingStandard = createPlyStreamIngestor({ initialSlabVertices: 256 });
    for (let off = 0; off < standardPly.byteLength; off += 73) {
      ingStandard.push(standardPly.subarray(off, Math.min(standardPly.byteLength, off + 73)));
    }
    const resStandard = ingStandard.finish();

    expect(resStandard.header.shDegreeIn).toBe(0);
    expect(resStandard.cloud.count).toBe(refStandard.count);
    expect(resStandard.cloud.positions).toEqual(refStandard.positions);
    expect(resStandard.cloud.scales).toEqual(refStandard.scales);
    expect(resStandard.cloud.rotations).toEqual(refStandard.rotations);
    expect(resStandard.cloud.colors).toEqual(refStandard.colors);
    expect(resStandard.cloud.boundsMin).toEqual(refStandard.boundsMin);
    expect(resStandard.cloud.boundsMax).toEqual(refStandard.boundsMax);
    expect(resStandard.peakSlabCapacity).toBeGreaterThanOrEqual(refStandard.count);

    // 2. Brush v0.3.0 trailing-xyz SH3 layout (236 B/vertex) + trailing element face block ignored
    const brushVerts = Array.from({ length: 64 }, (_, i) => ({
      x: -2.0 + i * 0.08,
      y: -1.5 + (i % 5) * 0.4,
      z: 0.5 + (i % 7) * 0.3,
      dc: [(0.2 + (i % 4) * 0.2 - 0.5) / SH_C0, 0.1, -0.3] as [number, number, number],
      opacity: -1.5 + (i % 6) * 0.8,
      scale: [-4.0 + (i % 3) * 0.5, -3.5, -2.8] as [number, number, number],
      rot: [0.8, 0.2, -0.4, 0.3] as [number, number, number, number],
    }));
    const trailingFacePayload = Buffer.from([3, 0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0]);
    const brushPly = buildBrushSh3Ply(brushVerts, trailingFacePayload);
    const refBrush = decodePlySplat(brushPly);

    const ingBrush = createPlyStreamIngestor({ initialSlabVertices: 16 });
    for (let off = 0; off < brushPly.byteLength; off += 19) {
      ingBrush.push(brushPly.subarray(off, Math.min(brushPly.byteLength, off + 19)));
    }
    const resBrush = ingBrush.finish();

    expect(resBrush.header.shDegreeIn).toBe(3);
    expect(resBrush.header.restPropertyCount).toBe(45);
    expect(resBrush.cloud.count).toBe(64);
    expect(resBrush.cloud.positions).toEqual(refBrush.positions);
    expect(resBrush.cloud.scales).toEqual(refBrush.scales);
    expect(resBrush.cloud.rotations).toEqual(refBrush.rotations);
    expect(resBrush.cloud.colors).toEqual(refBrush.colors);
    expect(resBrush.cloud.boundsMin).toEqual(refBrush.boundsMin);
    expect(resBrush.cloud.boundsMax).toEqual(refBrush.boundsMax);
  });

  it('rejects spoofed element vertex 10000000 headers instantly with ZERO slab allocation', () => {
    const spoofHeader = Buffer.from(
      [
        'ply',
        'format binary_little_endian 1.0',
        'element vertex 10000000',
        'property float x',
        'property float y',
        'property float z',
        'property float opacity',
        'end_header\n',
      ].join('\n'),
      'ascii',
    );
    expect(spoofHeader.byteLength).toBeLessThan(256);

    // 1. Content-Length mismatch catches spoof before allocating any slab
    const ing1 = createPlyStreamIngestor({ declaredContentLength: spoofHeader.byteLength });
    expect(() => ing1.push(spoofHeader)).toThrow(SplatIngestError);
    expect(ing1.getPeakSlabCapacity()).toBe(0);

    // 2. Without Content-Length, 10,000,000 * 56 B = 560 MB > 256 MiB catches spoof before slab allocation
    const spoof56 = Buffer.from(
      [
        'ply',
        'format binary_little_endian 1.0',
        'element vertex 10000000',
        'property float x',
        'property float y',
        'property float z',
        'property float f_dc_0',
        'property float f_dc_1',
        'property float f_dc_2',
        'property float opacity',
        'property float scale_0',
        'property float scale_1',
        'property float scale_2',
        'property float rot_0',
        'property float rot_1',
        'property float rot_2',
        'property float rot_3',
        'end_header\n',
      ].join('\n'),
      'ascii',
    );
    const ing2 = createPlyStreamIngestor();
    expect(() => ing2.push(spoof56)).toThrow(SplatIngestError);
    expect(ing2.getPeakSlabCapacity()).toBe(0);

    // 3. Chunked spoof claiming 500,000 vertices that ends after header allocates ZERO slabs
    const spoofChunked = Buffer.from(
      [
        'ply',
        'format binary_little_endian 1.0',
        'element vertex 500000',
        'property float x',
        'property float y',
        'property float z',
        'end_header\n',
      ].join('\n'),
      'ascii',
    );
    const ing3 = createPlyStreamIngestor();
    ing3.push(spoofChunked);
    expect(ing3.getPeakSlabCapacity()).toBe(0);
    expect(() => ing3.finish()).toThrow(/Truncated binary PLY/i);
  });

  it('rejects property list inside element vertex with INVALID_PLY_VARIABLE_STRIDE and oversized headers without end_header', () => {
    const listPly = Buffer.from(
      [
        'ply',
        'format binary_little_endian 1.0',
        'element vertex 4',
        'property float x',
        'property float y',
        'property float z',
        'property list uchar float weights',
        'end_header\n',
      ].join('\n'),
      'ascii',
    );
    try {
      parseStreamingPlyHeader(listPly);
      expect.unreachable('Should reject variable-stride property list');
    } catch (err) {
      expect(err).toBeInstanceOf(SplatIngestError);
      expect((err as SplatIngestError).code).toBe('INVALID_PLY_VARIABLE_STRIDE');
      expect((err as SplatIngestError).statusCode).toBe(400);
    }

    // Header > 16 KiB without end_header rejected cleanly
    const hugeNoEnd = Buffer.concat([Buffer.from('ply\nformat binary_little_endian 1.0\n'), Buffer.alloc(17_000, 0x20)]);
    expect(() => parseStreamingPlyHeader(hugeNoEnd)).toThrow(SplatIngestError);
  });

  it('applies exact SO(3) RDF -> RUB involution C = diag(1, -1, -1) on positions and quaternions', () => {
    const brushPly = buildBrushSh3Ply([
      {
        x: 1.25,
        y: -0.75,
        z: 3.5,
        dc: [0.5, 0.2, -0.1],
        opacity: 2.0,
        scale: [-3.0, -3.0, -3.0],
        rot: [0.5, 0.5, 0.5, -0.5],
      },
    ]);
    const ing = createPlyStreamIngestor();
    ing.push(brushPly);
    const { cloud } = ing.finish();
    const flipped = applyRdfToRubInPlace(cloud);

    expect(flipped.positions[0]).toBeCloseTo(1.25, 5);
    expect(flipped.positions[1]).toBeCloseTo(0.75, 5);
    expect(flipped.positions[2]).toBeCloseTo(-3.5, 5);
    expect(flipped.rotations[0]).toBeCloseTo(0.5, 5);
    expect(flipped.rotations[1]).toBeCloseTo(0.5, 5);
    expect(flipped.rotations[2]).toBeCloseTo(-0.5, 5);
    expect(flipped.rotations[3]).toBeCloseTo(0.5, 5);
    expect(flipped.boundsMin[1]).toBeCloseTo(0.75, 5);
    expect(flipped.boundsMax[2]).toBeCloseTo(-3.5, 5);
  });

  it('streams a real >100 MiB Brush SH3 .ply over HTTP -> compacts to <15 MiB upright RUB .spz v3 and unlinks stale .ply', async () => {
    const dataDir = makeTempDir('cw-p8a-100mb-');
    const srv = await createStudioServer({
      worldsDir: join(dataDir, 'worlds'),
      ledgerPath: join(dataDir, 'ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
      port: 0,
    });

    try {
      // 1. First seed room with a small SH0 .ply so splats/chapel-nave.ply exists on disk
      const smallPly = generateSyntheticChapelSplatPly(7);
      const seedRes = await fetch(
        `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat?format=ply`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Charter-Token': srv.csrfToken,
          },
          body: smallPly.slice(),
        },
      );
      expect(seedRes.status).toBe(200);
      const stalePlyDisk = join(dataDir, 'worlds', 'chapel-threshold', 'splats', 'chapel-nave.ply');
      expect(existsSync(stalePlyDisk)).toBe(true);

      // 2. Stream a real 460,000-vertex Brush SH3 .ply (460,000 * 236 B = 108.56 MiB > 96 MiB!)
      //    generated lazily chunk-by-chunk (never allocating a 108 MiB Buffer!)
      const VERTEX_COUNT = 460_000;
      const STRIDE = 59 * 4; // 236 bytes
      const propLines: string[] = [
        'property float f_dc_0',
        'property float f_dc_1',
        'property float f_dc_2',
      ];
      for (let k = 0; k < 45; k++) propLines.push(`property float f_rest_${k}`);
      propLines.push(
        'property float opacity',
        'property float rot_0',
        'property float rot_1',
        'property float rot_2',
        'property float rot_3',
        'property float scale_0',
        'property float scale_1',
        'property float scale_2',
        'property float x',
        'property float y',
        'property float z',
      );
      const headerBuf = Buffer.from(
        [
          'ply',
          'format binary_little_endian 1.0',
          'comment Exported from Brush',
          'comment SH degree: 3',
          `element vertex ${VERTEX_COUNT}`,
          ...propLines,
          'end_header\n',
        ].join('\n'),
        'ascii',
      );
      const totalStreamBytes = headerBuf.byteLength + VERTEX_COUNT * STRIDE;
      expect(totalStreamBytes).toBeGreaterThan(100 * 1024 * 1024);

      // Build one reusable 2,000-vertex tile (472 KB) with known RDF coords:
      // vertex 0 is at RDF (1.5, -2.0, 4.0) -> must flip to RUB (1.5, +2.0, -4.0)!
      const TILE_VERTS = 2_000;
      const tileBuf = Buffer.alloc(TILE_VERTS * STRIDE);
      const tv = new DataView(tileBuf.buffer, tileBuf.byteOffset, tileBuf.byteLength);
      for (let i = 0; i < TILE_VERTS; i++) {
        const base = i * STRIDE;
        tv.setFloat32(base + 0, 0.35, true); // f_dc_0
        tv.setFloat32(base + 4, 0.15, true); // f_dc_1
        tv.setFloat32(base + 8, -0.2, true); // f_dc_2
        tv.setFloat32(base + 192, 1.8, true); // opacity
        tv.setFloat32(base + 196, 1.0, true); // rot_0 (w)
        tv.setFloat32(base + 200, 0.0, true); // rot_1 (x)
        tv.setFloat32(base + 204, 0.0, true); // rot_2 (y)
        tv.setFloat32(base + 208, 0.0, true); // rot_3 (z)
        tv.setFloat32(base + 212, -3.5, true); // scale_0
        tv.setFloat32(base + 216, -3.5, true); // scale_1
        tv.setFloat32(base + 220, -3.5, true); // scale_2
        tv.setFloat32(base + 224, i === 0 ? 1.5 : -2.0 + (i % 100) * 0.04, true); // x
        tv.setFloat32(base + 228, i === 0 ? -2.0 : -1.0 + (i % 20) * 0.1, true); // y (RDF)
        tv.setFloat32(base + 232, i === 0 ? 4.0 : 1.0 + (i % 50) * 0.08, true); // z (RDF)
      }

      let emittedHeader = false;
      let emittedTiles = 0;
      const totalTiles = VERTEX_COUNT / TILE_VERTS;
      const plyStream = new Readable({
        read() {
          if (!emittedHeader) {
            emittedHeader = true;
            this.push(headerBuf);
            return;
          }
          if (emittedTiles < totalTiles) {
            emittedTiles++;
            this.push(tileBuf);
            return;
          }
          this.push(null);
        },
      });

      const resp = await postStreamHttp(
        `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat?format=ply&generatorId=brush-v0.3.0`,
        {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(totalStreamBytes),
          'X-Charter-Token': srv.csrfToken,
        },
        plyStream,
      );

      expect(resp.status).toBe(200);
      const splatRef = resp.body.splatRef as {
        format: string;
        relativePath: string;
        byteLength: number;
        sha256: string;
        gaussianCount: number;
        transform?: { preset: string };
      };
      const report = resp.body.ingestReport as SplatIngestReport;

      expect(splatRef.format).toBe('spz');
      expect(splatRef.relativePath).toBe('splats/chapel-nave.spz');
      expect(splatRef.gaussianCount).toBe(VERTEX_COUNT);
      expect(splatRef.byteLength).toBeLessThan(15 * 1024 * 1024);
      expect(splatRef.transform?.preset).toBe('opengl-y-up');

      expect(report.originalFormat).toBe('ply');
      expect(report.originalBytes).toBe(totalStreamBytes);
      expect(report.storedFormat).toBe('spz');
      expect(report.storedBytes).toBe(splatRef.byteLength);
      expect(report.shDegreeIn).toBe(3);
      expect(report.shDegreeOut).toBe(0);
      expect(report.compacted).toBe(true);
      expect(report.axisNormalized).toBe('rdf-to-rub');
      expect(report.compressionRatio).toBeGreaterThan(8);

      // Verify atomic extension flip: stale .ply unlinked, .spz on disk matches sha256 & flipped RUB coords!
      const newSpzDisk = join(dataDir, 'worlds', 'chapel-threshold', 'splats', 'chapel-nave.spz');
      expect(existsSync(newSpzDisk)).toBe(true);
      expect(existsSync(stalePlyDisk)).toBe(false);

      const diskBytes = readFileSync(newSpzDisk);
      const diskSha = createHash('sha256').update(diskBytes).digest('hex');
      expect(splatRef.sha256).toBe(diskSha);

      const decodedSpz = decodeSplatSyncForBake(diskBytes, 'spz');
      expect(decodedSpz.cloud.count).toBe(VERTEX_COUNT);
      expect(decodedSpz.shDegreeIn).toBe(0);
      // Vertex 0 flipped cleanly from RDF (1.5, -2.0, 4.0) -> RUB (1.5, +2.0, -4.0)
      expect(decodedSpz.cloud.positions[0]).toBeCloseTo(1.5, 2);
      expect(decodedSpz.cloud.positions[1]).toBeCloseTo(2.0, 2);
      expect(decodedSpz.cloud.positions[2]).toBeCloseTo(-4.0, 2);
    } finally {
      await srv.close();
    }
  }, 30_000);

  it('enforces 1-active-ingest mutex (429 INGEST_BUSY), stream timeout (408 INGEST_TIMEOUT), compact=keep-ply, and compact=spz', async () => {
    const dataDir = makeTempDir('cw-p8a-guards-');
    const srv = await createStudioServer({
      worldsDir: join(dataDir, 'worlds'),
      ledgerPath: join(dataDir, 'ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
      splatIngestTimeoutMs: 180,
      port: 0,
    });

    try {
      // 1. Concurrent ingest hits 429 INGEST_BUSY while first upload stream is stalled, then first hits 408 INGEST_TIMEOUT
      const stalledStream = new Readable({
        read() {
          // Push opening PLY magic then stall indefinitely so server holds mutex until timeout
        },
      });
      stalledStream.push(Buffer.from('ply\nformat binary_little_endian 1.0\n'));

      const firstPromise = postStreamHttp(
        `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`,
        {
          'Content-Type': 'application/octet-stream',
          'X-Charter-Token': srv.csrfToken,
        },
        stalledStream,
      );

      // Give server 40ms to acquire the mutex on firstPromise
      await new Promise((r) => setTimeout(r, 40));

      const smallBrush = buildBrushSh3Ply([
        {
          x: 0.2,
          y: 0.4,
          z: 1.0,
          dc: [0.1, 0.2, 0.3],
          opacity: 1.5,
          scale: [-3, -3, -3],
          rot: [1, 0, 0, 0],
        },
      ]);

      const secondRes = await fetch(
        `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Charter-Token': srv.csrfToken,
          },
          body: smallBrush.slice(),
        },
      );
      expect(secondRes.status).toBe(429);
      const secondJson = (await secondRes.json()) as { error: string };
      expect(secondJson.error).toBe('INGEST_BUSY');

      const firstRes = await firstPromise;
      expect(firstRes.status).toBe(408);
      expect(firstRes.body.error).toBe('INGEST_TIMEOUT');

      // 2. Mutex released cleanly after timeout -> ?compact=keep-ply keeps raw SH3 .ply with opencv-y-down
      const keepRes = await fetch(
        `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat?compact=keep-ply`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Charter-Token': srv.csrfToken,
          },
          body: smallBrush.slice(),
        },
      );
      expect(keepRes.status).toBe(200);
      const keepJson = (await keepRes.json()) as {
        splatRef: { format: string; transform?: { preset: string } };
        ingestReport: SplatIngestReport;
      };
      expect(keepJson.splatRef.format).toBe('ply');
      expect(keepJson.splatRef.transform?.preset).toBe('opencv-y-down');
      expect(keepJson.ingestReport.compacted).toBe(false);
      expect(keepJson.ingestReport.shDegreeIn).toBe(3);

      // 3. Explicit ?compact=spz compacts small SH0 .ply to RUB .spz v3
      const smallSh0 = generateSyntheticChapelSplatPly(11);
      const forceSpz = await fetch(
        `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat?compact=spz`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Charter-Token': srv.csrfToken,
          },
          body: smallSh0.slice(),
        },
      );
      expect(forceSpz.status).toBe(200);
      const forceJson = (await forceSpz.json()) as {
        splatRef: { format: string; transform?: { preset: string } };
        ingestReport: SplatIngestReport;
      };
      expect(forceJson.splatRef.format).toBe('spz');
      expect(forceJson.splatRef.transform?.preset).toBe('opengl-y-up');
      expect(forceJson.ingestReport.compacted).toBe(true);
      expect(forceJson.ingestReport.axisNormalized).toBe('rdf-to-rub');

      // 4. Raw .spz upload passes through untouched
      const directSpz = encodeBakedSpzV3(decodePlySplat(smallSh0));
      const spzRes = await fetch(
        `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat?format=spz`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Charter-Token': srv.csrfToken,
          },
          body: directSpz.slice(),
        },
      );
      expect(spzRes.status).toBe(200);
      const spzJson = (await spzRes.json()) as {
        splatRef: { format: string; byteLength: number };
        ingestReport: SplatIngestReport;
      };
      expect(spzJson.splatRef.format).toBe('spz');
      expect(spzJson.splatRef.byteLength).toBe(directSpz.byteLength);
      expect(spzJson.ingestReport.compacted).toBe(false);

      // 5. Spoofed 200 B HTTP upload claiming element vertex 10000000 gets 400 INVALID_SPLAT
      const spoof = Buffer.from(
        'ply\nformat binary_little_endian 1.0\nelement vertex 10000000\nproperty float x\nproperty float y\nproperty float z\nend_header\n',
        'ascii',
      );
      const spoofRes = await fetch(
        `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Charter-Token': srv.csrfToken,
          },
          body: spoof.slice(),
        },
      );
      expect(spoofRes.status).toBe(400);
      const spoofJson = (await spoofRes.json()) as { error: string };
      expect(spoofJson.error).toBe('INVALID_SPLAT');

      // 6. property list inside element vertex over HTTP gets 400 INVALID_PLY_VARIABLE_STRIDE
      const listPly = Buffer.from(
        'ply\nformat binary_little_endian 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nproperty list uchar int idx\nend_header\n',
        'ascii',
      );
      const listRes = await fetch(
        `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Charter-Token': srv.csrfToken,
          },
          body: listPly.slice(),
        },
      );
      expect(listRes.status).toBe(400);
      const listJson = (await listRes.json()) as { error: string };
      expect(listJson.error).toBe('INVALID_PLY_VARIABLE_STRIDE');

      // 7. ASCII .ply fallback works cleanly and Zstd SPZ v4 is rejected with 400 INVALID_SPLAT
      const asciiPly = Buffer.from(
        [
          'ply',
          'format ascii 1.0',
          'element vertex 2',
          'property float x',
          'property float y',
          'property float z',
          'property float opacity',
          'end_header',
          '0.1 -0.2 1.0 1.5',
          '-0.3 0.4 2.0 0.8',
          '',
        ].join('\n'),
        'ascii',
      );
      const asciiRes = await fetch(
        `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat?compact=spz`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Charter-Token': srv.csrfToken,
          },
          body: asciiPly.slice(),
        },
      );
      expect(asciiRes.status).toBe(200);
      const asciiJson = (await asciiRes.json()) as {
        splatRef: { format: string; gaussianCount: number };
        ingestReport: SplatIngestReport;
      };
      expect(asciiJson.splatRef.format).toBe('spz');
      expect(asciiJson.splatRef.gaussianCount).toBe(2);
      expect(asciiJson.ingestReport.compacted).toBe(true);

      const zstdFake = Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
      const zstdRes = await fetch(
        `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Charter-Token': srv.csrfToken,
          },
          body: zstdFake.slice(),
        },
      );
      expect(zstdRes.status).toBe(400);
      expect(((await zstdRes.json()) as { error: string }).error).toBe('INVALID_SPLAT');
    } finally {
      await srv.close();
    }
  });

  it('grows progressive typed-array slabs strictly on demand and enforces keep-ply 413 ceiling', async () => {
    const verts = Array.from({ length: 200 }, (_, i) => ({
      x: i * 0.01,
      y: 0.5,
      z: 1.0,
      dc: [0.1, 0.2, 0.3] as [number, number, number],
      opacity: 1.0,
      scale: [-3, -3, -3] as [number, number, number],
      rot: [1, 0, 0, 0] as [number, number, number, number],
    }));
    const ply = buildBrushSh3Ply(verts);
    const ing = createPlyStreamIngestor({ initialSlabVertices: 16 });
    const hdr = parseStreamingPlyHeader(ply)!;
    // Push header only -> 0 slab allocated
    ing.push(ply.subarray(0, hdr.headerEndOffset));
    expect(ing.getPeakSlabCapacity()).toBe(0);
    // Push 10 vertices -> initial slab of 16
    ing.push(ply.subarray(hdr.headerEndOffset, hdr.headerEndOffset + 10 * hdr.vertexStride));
    expect(ing.getPeakSlabCapacity()).toBe(16);
    // Push remaining 190 vertices -> grows up to exact 200 (never exceeds vertexCount)
    ing.push(ply.subarray(hdr.headerEndOffset + 10 * hdr.vertexStride));
    const done = ing.finish();
    expect(done.cloud.count).toBe(200);
    expect(done.peakSlabCapacity).toBe(200);

    // Server with splatMaxBytes = 32 KiB, plyStreamMaxBytes = 512 KiB:
    // compact=keep-ply on 48 KiB Brush SH3 PLY fails 413, while default compact=auto succeeds as small .spz v3!
    const dataDir = makeTempDir('cw-p8a-keep413-');
    const srv = await createStudioServer({
      worldsDir: join(dataDir, 'worlds'),
      ledgerPath: join(dataDir, 'ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
      splatMaxBytes: 32 * 1024,
      splatStreamIngestMaxBytes: 512 * 1024,
      port: 0,
    });
    try {
      expect(ply.byteLength).toBeGreaterThan(32 * 1024);
      const keepFail = await fetch(
        `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat?compact=keep-ply`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Charter-Token': srv.csrfToken,
          },
          body: ply.slice(),
        },
      );
      expect(keepFail.status).toBe(413);
      expect(((await keepFail.json()) as { error: string }).error).toBe('PAYLOAD_TOO_LARGE');

      const autoOk = await fetch(
        `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Charter-Token': srv.csrfToken,
          },
          body: ply.slice(),
        },
      );
      expect(autoOk.status).toBe(200);
      const autoJson = (await autoOk.json()) as {
        splatRef: { format: string; byteLength: number };
        ingestReport: SplatIngestReport;
      };
      expect(autoJson.splatRef.format).toBe('spz');
      expect(autoJson.splatRef.byteLength).toBeLessThan(32 * 1024);
      expect(autoJson.ingestReport.compacted).toBe(true);
    } finally {
      await srv.close();
    }
  });
});
