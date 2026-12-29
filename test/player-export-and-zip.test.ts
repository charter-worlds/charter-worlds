// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/player-export-and-zip.test.ts
// Real-boundary verification for PR 5C: zero-React standalone Web Player, deterministic write-only PKZIP
// verified with real Python zipfile, bundle inspect, exportStaticPlayer, read-only loopback startPlayerServer,
// Studio GET /api/projects/:id/export/player.zip, and built CLI subcommands.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CliExitError,
  parseBundleArgs,
  parseExportArgs,
  parsePlayArgs,
  runCli,
} from '../src/server/cli.js';
import {
  PLAYER_SECURITY_HEADERS,
  exportStaticPlayer,
  resolvePlayerDistDir,
  startPlayerServer,
  type PlayerServerInstance,
} from '../src/server/player-exporter.js';
import { ProjectStore } from '../src/server/project-store.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import {
  TarBundleError,
  exportProjectBundle,
  inspectProjectBundle,
} from '../src/server/tar-bundle.js';
import {
  ZIP_MAX_ENTRIES,
  ZipWriterError,
  encodeDeterministicZip,
  validateZipEntryPath,
} from '../src/server/zip-writer.js';
import { generateSyntheticRoomImage } from '../src/server/anchor-codec.js';
import { createBlankRoomProject, createStarterTownProject } from '../src/shared/schema.js';
import { generateSyntheticChapelSplatPly } from '../src/shared/splat-codec.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'fixtures/chapel-threshold.json');
const CLI_DIST_PATH = resolve(process.cwd(), 'dist/server/cli.js');
const PLAYER_DIST_DIR = resolve(process.cwd(), 'dist/player');

const tempDirs: string[] = [];
const runningStudioServers: StudioServerInstance[] = [];
const runningPlayerServers: PlayerServerInstance[] = [];

function createTempDir(prefix = 'charter-player-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function findPythonExecutable(): string {
  for (const candidate of ['python3', 'python']) {
    try {
      execFileSync(candidate, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'] });
      return candidate;
    } catch {
      // try next
    }
  }
  throw new Error('Neither python3 nor python is available for real zipfile verification');
}

async function seedWorldWithAnchorAndSplat(
  worldsDir: string,
  opts?: { generatorId?: string; withPortalAnchor?: boolean },
): Promise<{ store: ProjectStore; projectId: string; roomId: string; anchorBuf: Buffer; splatBuf: Buffer }> {
  const store = new ProjectStore({
    worldsDir,
    chapelFixturePath: CHAPEL_FIXTURE_PATH,
  });
  const anchorBuf = await generateSyntheticRoomImage(19, 640, 360);
  const splatBuf = Buffer.from(generateSyntheticChapelSplatPly(96));

  if (opts?.withPortalAnchor) {
    const town = createStarterTownProject('Two Room Town', 'dark gothic');
    store.saveProject(town);
    const r0 = town.rooms[0]!;
    await store.saveRoomAnchor({
      projectId: town.id,
      roomId: r0.id,
      slot: 'canonical',
      imageBuffer: anchorBuf,
      provenanceKind: 'manual-upload',
      providerId: 'local-upload',
      license: 'MIT',
    });
    const s2 = await store.saveRoomSplat({
      projectId: town.id,
      roomId: r0.id,
      buffer: splatBuf,
      formatHint: 'ply',
      generatorId: opts.generatorId ?? 'local-upload',
    });
    const exit = s2.project.exits[0]!;
    s2.project.rooms[0]!.neural.bakedSplat!.portalAnchors = {
      [exit.id]: { position: [0, 1.5, -2.5], triggerRadiusMeters: 1.2, walkThroughEnabled: true },
    };
    store.saveProject(s2.project);
    return { store, projectId: town.id, roomId: r0.id, anchorBuf, splatBuf };
  }

  const proj = createBlankRoomProject('Lantern Crypt', 'dark gothic');
  store.saveProject(proj);
  const room = proj.rooms[0]!;
  await store.saveRoomAnchor({
    projectId: proj.id,
    roomId: room.id,
    slot: 'canonical',
    imageBuffer: anchorBuf,
    provenanceKind: 'manual-upload',
    providerId: 'local-upload',
    license: 'MIT',
  });
  await store.saveRoomSplat({
    projectId: proj.id,
    roomId: room.id,
    buffer: splatBuf,
    formatHint: 'ply',
    generatorId: opts?.generatorId ?? 'local-upload',
  });
  return { store, projectId: proj.id, roomId: room.id, anchorBuf, splatBuf };
}

afterEach(async () => {
  while (runningPlayerServers.length > 0) {
    await runningPlayerServers.pop()!.close();
  }
  while (runningStudioServers.length > 0) {
    await runningStudioServers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('PR 5C Standalone Zero-React Player Bundle Guard', () => {
  it('keeps src/player/main.ts free of React and runtime Zod imports, and builds dist/player/ with strict relative CSP', () => {
    const mainSrc = readFileSync(resolve(process.cwd(), 'src/player/main.ts'), 'utf8');
    expect(mainSrc).not.toMatch(/from\s+['"]react['"]/);
    expect(mainSrc).not.toMatch(/from\s+['"]react-dom/);
    expect(mainSrc).not.toMatch(/from\s+['"]zod['"]/);
    // Schema import must be type-only so Zod is never bundled into the player
    expect(mainSrc).toMatch(/import\s+type\s+\{[^}]*\}\s+from\s+['"]\.\.\/shared\/schema\.js['"]/);

    expect(existsSync(resolve(PLAYER_DIST_DIR, 'index.html'))).toBe(true);
    const html = readFileSync(resolve(PLAYER_DIST_DIR, 'index.html'), 'utf8');
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).not.toContain('unsafe-inline');
    expect(html).not.toContain('frame-ancestors');
    expect(html).toMatch(/src="\.\/assets\/index-[^"]+\.js"/);
    expect(html).toMatch(/href="\.\/assets\/index-[^"]+\.css"/);

    const assetsDir = resolve(PLAYER_DIST_DIR, 'assets');
    const jsFiles = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
    expect(jsFiles.length).toBeGreaterThanOrEqual(2); // main bundle + splat-decode.worker
    const mainJs = jsFiles.find((f) => f.startsWith('index-'))!;
    const mainJsBuf = readFileSync(join(assetsDir, mainJs));
    const gzipped = gzipSync(mainJsBuf, { level: 9 });
    expect(gzipped.byteLength).toBeLessThan(35 * 1024);
    expect(mainJsBuf.toString('utf8')).not.toContain('__REACT_DEVTOOLS_GLOBAL_HOOK__');
  });
});

describe('PR 5C Write-Only Deterministic PKZIP Writer (zip-writer.ts)', () => {
  it('encodes byte-identical PKZIP archives regardless of input order and picks STORE vs DEFLATE appropriately', () => {
    const entries = [
      { path: 'index.html', data: Buffer.from('<!doctype html><html><body>' + 'hello '.repeat(200) + '</body></html>', 'utf8') },
      { path: 'splats/room.spz', data: Buffer.from([0x1f, 0x8b, 0x08, 0x00, 1, 2, 3, 4, 5, 6]) },
      { path: 'anchors/empty.txt', data: Buffer.alloc(0) },
      { path: 'assets/tiny.js', data: Buffer.from('x', 'utf8') }, // incompressible 1-byte falls back to STORE
    ];

    const zipA = encodeDeterministicZip(entries);
    const zipB = encodeDeterministicZip([...entries].reverse());
    expect(Buffer.compare(zipA, zipB)).toBe(0);
    // PKZIP local file header magic
    expect(zipA.readUInt32LE(0)).toBe(0x04034b50);

    // Verify with real Python stdlib zipfile module
    const tmp = createTempDir('charter-zip-py-');
    const zipFile = join(tmp, 'test.zip');
    writeFileSync(zipFile, zipA);
    const py = findPythonExecutable();
    const out = execFileSync(
      py,
      [
        '-c',
        `import json, zipfile, sys
with zipfile.ZipFile(sys.argv[1], 'r') as zf:
    bad = zf.testzip()
    info = {i.filename: {"compress_type": i.compress_type, "size": len(zf.read(i.filename)), "date_time": list(i.date_time)} for i in zf.infolist()}
    print(json.dumps({"bad": bad, "names": zf.namelist(), "info": info}))`,
        zipFile,
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const parsed = JSON.parse(out) as {
      bad: string | null;
      names: string[];
      info: Record<string, { compress_type: number; size: number; date_time: number[] }>;
    };
    expect(parsed.bad).toBeNull();
    expect(parsed.names).toEqual(['anchors/empty.txt', 'assets/tiny.js', 'index.html', 'splats/room.spz']);
    expect(parsed.info['index.html']?.compress_type).toBe(8); // DEFLATE
    expect(parsed.info['splats/room.spz']?.compress_type).toBe(0); // STORE
    expect(parsed.info['anchors/empty.txt']?.compress_type).toBe(0); // STORE
    expect(parsed.info['assets/tiny.js']?.compress_type).toBe(0); // STORE fallback
    expect(parsed.info['index.html']?.date_time).toEqual([1980, 1, 1, 0, 0, 0]);
  });

  it('rejects traversal paths, duplicates, excessive entries, and archive size ceiling with ZipWriterError', () => {
    const badPaths = [
      '',
      '../escape.html',
      'assets/../../escape.js',
      '/etc/passwd',
      'C:\\Windows\\win.ini',
      'assets\\back.js',
      './dot.html',
      'a//b.html',
      'bad\0name.html',
      'a'.repeat(513),
    ];
    for (const p of badPaths) {
      expect(() => validateZipEntryPath(p)).toThrow(ZipWriterError);
    }

    expect(() =>
      encodeDeterministicZip([
        { path: 'index.html', data: Buffer.from('a') },
        { path: 'index.html', data: Buffer.from('b') },
      ]),
    ).toThrow(ZipWriterError);

    const tooMany = Array.from({ length: ZIP_MAX_ENTRIES + 1 }, (_, i) => ({
      path: `f${i}.txt`,
      data: Buffer.alloc(0),
    }));
    try {
      encodeDeterministicZip(tooMany);
      expect.unreachable('Expected TOO_MANY_ENTRIES');
    } catch (err) {
      expect(err).toBeInstanceOf(ZipWriterError);
      expect((err as ZipWriterError).code).toBe('TOO_MANY_ENTRIES');
    }

    try {
      encodeDeterministicZip([{ path: 'big.bin', data: Buffer.alloc(1024) }], {
        maxArchiveBytes: 512,
      });
      expect.unreachable('Expected ARCHIVE_TOO_LARGE');
    } catch (err) {
      expect(err).toBeInstanceOf(ZipWriterError);
      expect((err as ZipWriterError).code).toBe('ARCHIVE_TOO_LARGE');
    }
  });
});

describe('PR 5C Bundle Inspect, Static Web Player Export & Read-Only Loopback Server', () => {
  it('inspectProjectBundle audits rooms, splats, portals, and NC licenses purely in memory without touching disk', async () => {
    const base = createTempDir('charter-inspect-');
    const { store, projectId } = await seedWorldWithAnchorAndSplat(join(base, 'worlds'), {
      generatorId: 'flashworld',
      withPortalAnchor: true,
    });

    const fullBundle = exportProjectBundle(store, projectId);
    const inspected = inspectProjectBundle(fullBundle.tgzBuffer);
    expect(inspected.projectId).toBe(projectId);
    expect(inspected.roomCount).toBeGreaterThanOrEqual(2);
    expect(inspected.bakedSplatCount).toBe(1);
    expect(inspected.anchorCount).toBe(1);
    expect(inspected.portalAnchorCount).toBe(1);
    expect(inspected.commercialSafe).toBe(false);
    expect(inspected.nonCommercialAssets.length).toBe(1);
    expect(inspected.nonCommercialAssets[0]?.license).toBe('CC-BY-NC-SA-4.0');

    const strippedBundle = exportProjectBundle(store, projectId, {
      commercialOnly: true,
      stripNc: true,
    });
    const inspectedClean = inspectProjectBundle(strippedBundle.tgzBuffer);
    expect(inspectedClean.commercialSafe).toBe(true);
    expect(inspectedClean.nonCommercialAssets).toEqual([]);
    expect(inspectedClean.bakedSplatCount).toBe(0);
    expect(inspectedClean.omittedAssets.length).toBe(1);

    // Tampered archive fails closed
    const corrupted = Buffer.from(fullBundle.tgzBuffer);
    corrupted[corrupted.byteLength - 4] = (corrupted[corrupted.byteLength - 4]! ^ 0xff) & 0xff;
    expect(() => inspectProjectBundle(corrupted)).toThrow(TarBundleError);
  });

  it('exportStaticPlayer writes folder + itch.io .zip (verified via Python zipfile) and enforces --commercial-only / --strip-nc', async () => {
    const base = createTempDir('charter-export-player-');
    const { store, projectId } = await seedWorldWithAnchorAndSplat(join(base, 'worlds'), {
      generatorId: 'flashworld',
    });

    // Missing playerDistDir throws a clear build error
    expect(() => resolvePlayerDistDir(join(base, 'does-not-exist'))).toThrow(/build:player/i);

    // Commercial-only without --strip-nc rejects NC flashworld splat
    try {
      exportStaticPlayer(store, projectId, {
        outDir: join(base, 'blocked-out'),
        commercialOnly: true,
        playerDistDir: PLAYER_DIST_DIR,
      });
      expect.unreachable('Expected NON_COMMERCIAL_ASSET');
    } catch (err) {
      expect(err).toBeInstanceOf(TarBundleError);
      expect((err as TarBundleError).code).toBe('NON_COMMERCIAL_ASSET');
    }

    // Export full folder + itch.io .zip
    const outDir = join(base, 'dist-world');
    const zipPath = join(base, 'world-itch.zip');
    const exported = exportStaticPlayer(store, projectId, {
      outDir,
      zipPath,
      playerDistDir: PLAYER_DIST_DIR,
    });

    expect(existsSync(join(outDir, 'index.html'))).toBe(true);
    expect(existsSync(join(outDir, 'project.charter.json'))).toBe(true);
    expect(existsSync(join(outDir, 'bundle-manifest.json'))).toBe(true);
    expect(existsSync(zipPath)).toBe(true);
    expect(exported.zipSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(exported.fileCount).toBeGreaterThanOrEqual(6);

    // Verify itch.io .zip integrity and index.html at ZIP root with real Python zipfile
    const py = findPythonExecutable();
    const verifyOut = execFileSync(
      py,
      [
        '-c',
        `import json, zipfile, sys
with zipfile.ZipFile(sys.argv[1], 'r') as zf:
    bad = zf.testzip()
    names = zf.namelist()
    proj = json.loads(zf.read('project.charter.json').decode('utf-8'))
    print(json.dumps({"bad": bad, "hasIndexAtRoot": "index.html" in names, "hasAssets": any(n.startswith("assets/") for n in names), "hasSplat": any(n.startswith("splats/") for n in names), "projectId": proj["id"]}))`,
        zipPath,
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const pyVerify = JSON.parse(verifyOut) as {
      bad: string | null;
      hasIndexAtRoot: boolean;
      hasAssets: boolean;
      hasSplat: boolean;
      projectId: string;
    };
    expect(pyVerify.bad).toBeNull();
    expect(pyVerify.hasIndexAtRoot).toBe(true);
    expect(pyVerify.hasAssets).toBe(true);
    expect(pyVerify.hasSplat).toBe(true);
    expect(pyVerify.projectId).toBe(projectId);

    // Export commercial-only + strip-nc omits the NC splat cleanly
    const cleanDir = join(base, 'clean-world');
    const cleanZip = join(base, 'clean-world.zip');
    const cleanExport = exportStaticPlayer(store, projectId, {
      outDir: cleanDir,
      zipPath: cleanZip,
      commercialOnly: true,
      stripNc: true,
      playerDistDir: PLAYER_DIST_DIR,
    });
    expect(cleanExport.omittedAssets.length).toBe(1);
    const cleanProj = JSON.parse(readFileSync(join(cleanDir, 'project.charter.json'), 'utf8')) as {
      rooms: Array<{ neural: { bakedSplat?: unknown } }>;
    };
    expect(cleanProj.rooms[0]?.neural.bakedSplat).toBeUndefined();
  });

  it('startPlayerServer serves .cwbundle.tgz strictly from RAM and local projects read-only with full SECURITY_HEADERS', async () => {
    const base = createTempDir('charter-play-srv-');
    const { store, projectId, splatBuf } = await seedWorldWithAnchorAndSplat(join(base, 'worlds'));
    const exported = exportProjectBundle(store, projectId);
    const bundlePath = join(base, `${projectId}.cwbundle.tgz`);
    writeFileSync(bundlePath, exported.tgzBuffer);

    // 1. Serve .cwbundle.tgz from RAM
    const bundleSrv = await startPlayerServer({
      target: bundlePath,
      host: '127.0.0.1',
      port: 0,
      playerDistDir: PLAYER_DIST_DIR,
    });
    runningPlayerServers.push(bundleSrv);
    expect(bundleSrv.sourceKind).toBe('bundle');

    const rootRes = await fetch(`${bundleSrv.url}/`);
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get('content-type')).toContain('text/html');
    expect(rootRes.headers.get('x-frame-options')).toBe('DENY');
    expect(rootRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(rootRes.headers.get('content-security-policy')).toBe(
      PLAYER_SECURITY_HEADERS['Content-Security-Policy'],
    );

    const headRes = await fetch(`${bundleSrv.url}/`, { method: 'HEAD' });
    expect(headRes.status).toBe(200);
    expect((await headRes.text()).length).toBe(0);

    const projRes = await fetch(`${bundleSrv.url}/project.charter.json`);
    expect(projRes.status).toBe(200);
    const projJson = (await projRes.json()) as {
      id: string;
      rooms: Array<{ neural: { canonicalAnchor?: { relativePath: string }; bakedSplat?: { relativePath: string } } }>;
    };
    expect(projJson.id).toBe(projectId);

    const anchorRel = projJson.rooms[0]!.neural.canonicalAnchor!.relativePath;
    const anchorRes = await fetch(`${bundleSrv.url}/${anchorRel}`);
    expect(anchorRes.status).toBe(200);
    expect(anchorRes.headers.get('content-type')).toBe('image/jpeg');

    const splatRel = projJson.rooms[0]!.neural.bakedSplat!.relativePath;
    const splatRes = await fetch(`${bundleSrv.url}/${splatRel}`);
    expect(splatRes.status).toBe(200);
    expect(Buffer.compare(Buffer.from(await splatRes.arrayBuffer()), splatBuf)).toBe(0);

    // Read-only enforcement & path traversal containment
    const postRes = await fetch(`${bundleSrv.url}/project.charter.json`, { method: 'POST', body: '{}' });
    expect(postRes.status).toBe(405);
    expect(postRes.headers.get('allow')).toBe('GET, HEAD');

    const travStatus = await new Promise<number>((resolveStatus, rejectStatus) => {
      const req = httpRequest(
        { host: '127.0.0.1', port: bundleSrv.port, path: '/%2e%2e/package.json', method: 'GET' },
        (res) => {
          res.resume();
          resolveStatus(res.statusCode ?? 0);
        },
      );
      req.once('error', rejectStatus);
      req.end();
    });
    expect(travStatus).toBe(403);

    const badUriStatus = await new Promise<number>((resolveStatus, rejectStatus) => {
      const req = httpRequest(
        { host: '127.0.0.1', port: bundleSrv.port, path: '/%E0%A4%A', method: 'GET' },
        (res) => {
          res.resume();
          resolveStatus(res.statusCode ?? 0);
        },
      );
      req.once('error', rejectStatus);
      req.end();
    });
    expect(badUriStatus).toBe(400);

    const notFoundAsset = await fetch(`${bundleSrv.url}/anchors/missing.jpg`);
    expect(notFoundAsset.status).toBe(404);

    const notFoundStatic = await fetch(`${bundleSrv.url}/nonexistent.js`);
    expect(notFoundStatic.status).toBe(404);

    // 2. Serve directly from local project ID
    const projSrv = await startPlayerServer({
      target: projectId,
      host: '127.0.0.1',
      port: 0,
      dataDir: base,
      playerDistDir: PLAYER_DIST_DIR,
    });
    runningPlayerServers.push(projSrv);
    expect(projSrv.sourceKind).toBe('project');

    const p2Json = (await (await fetch(`${projSrv.url}/project.charter.json`)).json()) as { id: string };
    expect(p2Json.id).toBe(projectId);
    expect((await fetch(`${projSrv.url}/${anchorRel}`)).status).toBe(200);
    expect((await fetch(`${projSrv.url}/${splatRel}`)).status).toBe(200);
    expect((await fetch(`${projSrv.url}/splats/does-not-exist.ply`)).status).toBe(404);

    // Missing project & missing bundle file fail with TarBundleError
    await expect(
      startPlayerServer({ target: 'missing-world-id', dataDir: base, port: 0, playerDistDir: PLAYER_DIST_DIR }),
    ).rejects.toThrow(TarBundleError);
    await expect(
      startPlayerServer({ target: join(base, 'missing.cwbundle.tgz'), port: 0, playerDistDir: PLAYER_DIST_DIR }),
    ).rejects.toThrow(TarBundleError);
  });

  it('Studio HTTP GET /api/projects/:id/export/player.zip streams verified PKZIP and enforces commercial license gate', async () => {
    const base = createTempDir('charter-studio-zip-');
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(base, 'worlds'),
      ledgerPath: join(base, 'ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
      staticPlayerDir: PLAYER_DIST_DIR,
    });
    runningStudioServers.push(srv);

    // Attach a non-commercial flashworld splat to chapel-entrance
    const splatBuf = Buffer.from(generateSyntheticChapelSplatPly(64));
    await srv.store.saveRoomSplat({
      projectId: 'chapel-threshold',
      roomId: 'chapel-entrance',
      buffer: splatBuf,
      formatHint: 'ply',
      generatorId: 'flashworld',
    });

    // Full download succeeds with valid PKZIP magic + headers
    const zipRes = await fetch(`${srv.url}/api/projects/chapel-threshold/export/player.zip`);
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers.get('content-type')).toBe('application/zip');
    expect(zipRes.headers.get('content-disposition')).toContain('chapel-threshold-player.zip');
    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    expect(zipBuf.readUInt32LE(0)).toBe(0x04034b50);
    expect(zipRes.headers.get('x-player-sha256')).toBe(
      createHash('sha256').update(zipBuf).digest('hex'),
    );
    expect(Number(zipRes.headers.get('x-player-files'))).toBeGreaterThanOrEqual(5);

    // Commercial-only without stripNc -> 409 NON_COMMERCIAL_ASSET
    const blockedRes = await fetch(
      `${srv.url}/api/projects/chapel-threshold/export/player.zip?commercialOnly=1`,
    );
    expect(blockedRes.status).toBe(409);
    const blockedJson = (await blockedRes.json()) as { error: string };
    expect(blockedJson.error).toBe('NON_COMMERCIAL_ASSET');

    // Commercial-only with stripNc=1 -> 200 with omitted count header
    const cleanRes = await fetch(
      `${srv.url}/api/projects/chapel-threshold/export/player.zip?commercialOnly=1&stripNc=1`,
    );
    expect(cleanRes.status).toBe(200);
    expect(cleanRes.headers.get('x-bundle-omitted-count')).toBe('1');
  });
});

describe('PR 5C CLI Parsers & Built dist/server/cli.js Real-Boundary Commands', () => {
  it('parses bundle inspect, export player, and play CLI flags and rejects invalid inputs cleanly', () => {
    expect(parseBundleArgs(['bundle', 'inspect', 'world.cwbundle.tgz', '--json'])).toEqual({
      kind: 'inspect',
      inPath: resolve('world.cwbundle.tgz'),
      json: true,
    });
    expect(() => parseBundleArgs(['bundle', 'inspect'])).toThrow(CliExitError);

    expect(
      parseExportArgs([
        'export',
        'player',
        'chapel-threshold',
        '--out=./out-dir',
        '--zip=./out.zip',
        '--commercial-only',
        '--strip-nc',
        '--data-dir=./data-x',
        '--debug',
      ]),
    ).toEqual({
      kind: 'export-player',
      projectId: 'chapel-threshold',
      outDir: resolve('./out-dir'),
      zipPath: resolve('./out.zip'),
      commercialOnly: true,
      stripNc: true,
      allowUnsolvable: false,
      dataDir: resolve('./data-x'),
    });
    expect(
      parseExportArgs(['export', 'player', 'chapel', '--out', './d', '--zip', './z.zip', '--data-dir', './dd']),
    ).toMatchObject({ kind: 'export-player', projectId: 'chapel' });
    expect(parseExportArgs(['other'])).toBeNull();
    expect(() => parseExportArgs(['export', 'unknown'])).toThrow(CliExitError);
    expect(() => parseExportArgs(['export', 'player'])).toThrow(CliExitError);
    expect(() => parseExportArgs(['export', 'player', 'chapel'])).toThrow(CliExitError);
    expect(() => parseExportArgs(['export', 'player', 'chapel', '--out'])).toThrow(CliExitError);
    expect(() => parseExportArgs(['export', 'player', 'chapel', '--bad-flag'])).toThrow(CliExitError);

    expect(
      parsePlayArgs([
        'play',
        'chapel.cwbundle.tgz',
        '--host=0.0.0.0',
        '--allow-non-loopback',
        '--port=4500',
        '--data-dir=./d2',
        '--log-level',
        'silent',
      ]),
    ).toMatchObject({
      kind: 'play',
      target: 'chapel.cwbundle.tgz',
      host: '0.0.0.0',
      port: 4500,
      allowNonLoopback: true,
      logLevel: 'silent',
    });
    expect(
      parsePlayArgs(['play', 'chapel', '--host', '127.0.0.1', '--port', '4320', '--data-dir', './d3', '--debug']),
    ).toMatchObject({ kind: 'play', port: 4320, debug: true });
    expect(parsePlayArgs(['studio'])).toBeNull();
    expect(() => parsePlayArgs(['play'])).toThrow(CliExitError);
    expect(() => parsePlayArgs(['play', 'chapel', '--host', '0.0.0.0'])).toThrow(CliExitError);
    expect(() => parsePlayArgs(['play', 'chapel', '--port', '99999'])).toThrow(CliExitError);
    expect(() => parsePlayArgs(['play', 'chapel', '--log-level', 'loud'])).toThrow(CliExitError);
    expect(() => parsePlayArgs(['play', 'chapel', '--port'])).toThrow(CliExitError);
    expect(() => parsePlayArgs(['play', 'chapel', '--unknown'])).toThrow(CliExitError);
  });

  it('executes in-process runCli and the real built dist/server/cli.js binary for bundle inspect & export player', async () => {
    const base = createTempDir('charter-cli-5c-');
    const { store, projectId } = await seedWorldWithAnchorAndSplat(join(base, 'worlds'), {
      generatorId: 'flashworld',
    });
    const tgzPath = join(base, 'world.cwbundle.tgz');
    writeFileSync(tgzPath, exportProjectBundle(store, projectId).tgzBuffer);

    // In-process runCli coverage: help, inspect (human + json), export player (success + NC failure)
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await runCli(['play', '--help']);
      await runCli(['export', '--help']);
      await runCli(['bundle', 'inspect', tgzPath]);
      expect(logSpy.mock.calls.at(-1)?.[0]).toContain('Commercial-safe: NO');
      await runCli(['bundle', 'inspect', tgzPath, '--json']);
      const inspectJson = JSON.parse(String(logSpy.mock.calls.at(-1)?.[0])) as {
        action: string;
        projectId: string;
      };
      expect(inspectJson.action).toBe('inspect');
      expect(inspectJson.projectId).toBe(projectId);

      await expect(runCli(['bundle', 'inspect', join(base, 'missing.tgz')])).rejects.toThrow(CliExitError);
      await expect(
        runCli([
          'export',
          'player',
          projectId,
          '--out',
          join(base, 'blocked'),
          '--commercial-only',
          '--data-dir',
          base,
        ]),
      ).rejects.toThrow(CliExitError);

      await runCli([
        'export',
        'player',
        projectId,
        '--out',
        join(base, 'inproc-out'),
        '--zip',
        join(base, 'inproc.zip'),
        '--commercial-only',
        '--strip-nc',
        '--data-dir',
        base,
      ]);
      const exportJson = JSON.parse(String(logSpy.mock.calls.at(-1)?.[0])) as {
        action: string;
        omittedAssets: unknown[];
      };
      expect(exportJson.action).toBe('export-player');
      expect(exportJson.omittedAssets.length).toBe(1);
    } finally {
      logSpy.mockRestore();
    }

    // Real built binary smoke check (dist/server/cli.js)
    if (existsSync(CLI_DIST_PATH)) {
      const cliInspectOut = execFileSync(
        process.execPath,
        [CLI_DIST_PATH, 'bundle', 'inspect', tgzPath, '--json'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const cliInspect = JSON.parse(cliInspectOut) as { projectId: string; bakedSplatCount: number };
      expect(cliInspect.projectId).toBe(projectId);
      expect(cliInspect.bakedSplatCount).toBe(1);

      const cliZip = join(base, 'cli-itch.zip');
      const cliOutDir = join(base, 'cli-world');
      const cliExportOut = execFileSync(
        process.execPath,
        [CLI_DIST_PATH, 'export', 'player', projectId, '--out', cliOutDir, '--zip', cliZip, '--data-dir', base],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const cliExport = JSON.parse(cliExportOut) as { action: string; zipBytes: number };
      expect(cliExport.action).toBe('export-player');
      expect(cliExport.zipBytes).toBeGreaterThan(5_000);
      expect(existsSync(join(cliOutDir, 'index.html'))).toBe(true);
      expect(existsSync(cliZip)).toBe(true);
    }
  });
});
