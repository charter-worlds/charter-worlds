// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  PathContainmentError,
  SECURITY_HEADERS,
  STUDIO_CSP,
  resolveContainedPath,
  verifyCsrfToken,
} from '../src/server/path-guard.js';
import {
  LspFrameError,
  LspFrameReader,
  MAX_LSP_FRAME_BYTES,
  MAX_LSP_HEADER_BYTES,
  SidecarManager,
  applyStatePatches,
  buildSafeSubprocessEnv,
  encodeLspFrame,
} from '../src/server/sidecar-bridge.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import { generateSyntheticRoomImage } from '../src/server/anchor-codec.js';
import { generateSyntheticChapelSplatPly } from '../src/shared/splat-codec.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'fixtures/chapel-threshold.json');
const DIR_LINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir';

const tempDirs: string[] = [];
const runningServers: StudioServerInstance[] = [];

function createTempDir(prefix = 'charter-sec-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function rawHttpGet(
  port: number,
  rawPath: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolveReq, rejectReq) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method: 'GET',
        path: rawPath,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolveReq({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', rejectReq);
    req.end();
  });
}

function assertSecurityHeaders(headers: Headers | Record<string, string | string[] | undefined>): void {
  const read = (name: string): string | null => {
    if (headers instanceof Headers) return headers.get(name);
    const val = headers[name.toLowerCase()];
    return Array.isArray(val) ? val.join(', ') : (val ?? null);
  };
  expect(read('content-security-policy')).toBe(STUDIO_CSP);
  expect(read('x-content-type-options')).toBe(SECURITY_HEADERS['X-Content-Type-Options']);
  expect(read('x-frame-options')).toBe(SECURITY_HEADERS['X-Frame-Options']);
  expect(read('referrer-policy')).toBe(SECURITY_HEADERS['Referrer-Policy']);
  expect(read('cross-origin-resource-policy')).toBe(SECURITY_HEADERS['Cross-Origin-Resource-Policy']);
}

function collectFilesRecursive(rootDir: string, exts: ReadonlySet<string>): string[] {
  const out: string[] = [];
  if (!existsSync(rootDir)) return out;
  const stack = [rootDir];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        stack.push(full);
      } else if (entry.isFile()) {
        const dot = entry.name.lastIndexOf('.');
        const ext = dot >= 0 ? entry.name.slice(dot).toLowerCase() : '';
        if (exts.has(ext)) out.push(full);
      }
    }
  }
  return out;
}

afterEach(async () => {
  while (runningServers.length > 0) {
    await runningServers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('PR 4A-1 Subprocess Environment Isolation (Real Spawn Boundary)', () => {
  it('strips secret keys from a real spawned Node subprocess while preserving allowlisted OS keys', async () => {
    const dirtyEnv: NodeJS.ProcessEnv = {
      ...process.env,
      GEMINI_API_KEY: 'sentinel-gemini-secret-not-real',
      GOOGLE_API_KEY: 'sentinel-google-secret-not-real',
      GITHUB_TOKEN: 'sentinel-github-secret-not-real',
      OPENAI_API_KEY: 'sentinel-openai-secret-not-real',
      NPM_TOKEN: 'sentinel-npm-secret-not-real',
      NODE_ENV: 'test',
      NO_COLOR: '1',
    };

    const safeEnv = buildSafeSubprocessEnv(dirtyEnv);
    expect(safeEnv.GEMINI_API_KEY).toBeUndefined();
    expect(safeEnv.GOOGLE_API_KEY).toBeUndefined();
    expect(safeEnv.GITHUB_TOKEN).toBeUndefined();
    expect(safeEnv.OPENAI_API_KEY).toBeUndefined();
    expect(safeEnv.NPM_TOKEN).toBeUndefined();
    expect(safeEnv.NODE_ENV).toBe('test');
    expect(safeEnv.NO_COLOR).toBe('1');

    // Spawn a real child Node process with buildSafeSubprocessEnv(dirtyEnv) and inspect its live process.env
    const childResult = await new Promise<Record<string, string | null>>((resolveChild, rejectChild) => {
      const child = spawn(
        process.execPath,
        [
          '-e',
          'console.log(JSON.stringify({ gemini: process.env.GEMINI_API_KEY ?? null, google: process.env.GOOGLE_API_KEY ?? null, gh: process.env.GITHUB_TOKEN ?? null, nodeEnv: process.env.NODE_ENV ?? null, hasPath: Boolean(process.env.PATH || process.env.Path) }))',
        ],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          env: safeEnv,
        },
      );
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (c: Buffer) => {
        stdout += c.toString('utf8');
      });
      child.stderr.on('data', (c: Buffer) => {
        stderr += c.toString('utf8');
      });
      child.once('error', rejectChild);
      child.once('exit', (code) => {
        if (code !== 0) {
          rejectChild(new Error(`Child exited ${code}: ${stderr}`));
          return;
        }
        resolveChild(JSON.parse(stdout.trim()) as Record<string, string | null>);
      });
    });

    expect(childResult.gemini).toBeNull();
    expect(childResult.google).toBeNull();
    expect(childResult.gh).toBeNull();
    expect(childResult.nodeEnv).toBe('test');
    expect(childResult.hasPath).toBe(true);
  });

  it('never leaks GEMINI_API_KEY, GOOGLE_API_KEY, or GITHUB_TOKEN through real SidecarManager.start() spawn', async () => {
    const base = createTempDir('charter-sidecar-env-');
    const envDumpPath = join(base, 'child-env.json');
    const probeCliPath = join(base, 'probe-sidecar-cli.mjs');
    writeFileSync(
      probeCliPath,
      [
        "import { writeFileSync } from 'node:fs';",
        `writeFileSync(${JSON.stringify(envDumpPath)}, JSON.stringify(process.env), 'utf8');`,
        'process.exit(0);',
      ].join('\n'),
      'utf8',
    );

    const prevCli = process.env.AI_RPG_ENGINE_CLI_PATH;
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevGoogle = process.env.GOOGLE_API_KEY;
    const prevGh = process.env.GITHUB_TOKEN;

    process.env.AI_RPG_ENGINE_CLI_PATH = probeCliPath;
    process.env.GEMINI_API_KEY = 'sentinel-sidecar-gemini';
    process.env.GOOGLE_API_KEY = 'sentinel-sidecar-google';
    process.env.GITHUB_TOKEN = 'sentinel-sidecar-github';

    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(base, 'worlds'),
      ledgerPath: join(base, 'ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
    });
    runningServers.push(srv);
    const project = srv.store.getProject('chapel-threshold')!;
    const manager = new SidecarManager(join(base, 'sessions'));

    try {
      // Probe script exits cleanly right after dumping its actual spawned environment
      await expect(manager.start({ project })).rejects.toThrow(/exited prematurely/i);
      expect(existsSync(envDumpPath)).toBe(true);
      const childEnv = JSON.parse(readFileSync(envDumpPath, 'utf8')) as Record<string, string>;
      expect(childEnv.GEMINI_API_KEY).toBeUndefined();
      expect(childEnv.GOOGLE_API_KEY).toBeUndefined();
      expect(childEnv.GITHUB_TOKEN).toBeUndefined();
      expect(childEnv.AI_RPG_ENGINE_CLI_PATH).toBeUndefined();
    } finally {
      await manager.close();
      if (prevCli === undefined) delete process.env.AI_RPG_ENGINE_CLI_PATH;
      else process.env.AI_RPG_ENGINE_CLI_PATH = prevCli;
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
      if (prevGoogle === undefined) delete process.env.GOOGLE_API_KEY;
      else process.env.GOOGLE_API_KEY = prevGoogle;
      if (prevGh === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = prevGh;
    }
  });
});

describe('PR 4A-1 Filesystem Containment & Traversal Hardening (Real FS & HTTP)', () => {
  it('blocks sibling-prefix, parent traversal, null bytes, and directory symlink/junction escapes', async () => {
    const base = createTempDir('charter-contain-');
    const clientDir = join(base, 'client');
    const clientEvilDir = join(base, 'client-evil');
    const worldsDir = join(base, 'worlds');
    const worldsEvilDir = join(base, 'worlds-evil');

    mkdirSync(clientDir, { recursive: true });
    mkdirSync(clientEvilDir, { recursive: true });
    mkdirSync(worldsEvilDir, { recursive: true });

    writeFileSync(join(clientDir, 'index.html'), '<!doctype html><html><body>Studio</body></html>', 'utf8');
    writeFileSync(join(clientEvilDir, 'secret.txt'), 'TOP_SECRET_SIBLING_DATA', 'utf8');
    const fakeImg = await generateSyntheticRoomImage(7, 320, 180);
    writeFileSync(join(worldsEvilDir, 'stolen.jpg'), fakeImg);
    writeFileSync(join(worldsEvilDir, 'stolen.ply'), generateSyntheticChapelSplatPly(7));

    // Real junction/symlink from inside clientDir -> sibling client-evil
    symlinkSync(clientEvilDir, join(clientDir, 'escaped-dir'), DIR_LINK_TYPE);

    // Direct path-guard unit/boundary checks
    expect(() => resolveContainedPath(clientDir, '../client-evil/secret.txt')).toThrow(PathContainmentError);
    expect(() => resolveContainedPath(clientDir, 'sub/../../client-evil/secret.txt')).toThrow(PathContainmentError);
    expect(() => resolveContainedPath(clientDir, 'index.html\0.png')).toThrow(PathContainmentError);
    expect(() => resolveContainedPath(clientDir, 'escaped-dir/secret.txt', { mustExist: true })).toThrow(
      PathContainmentError,
    );
    expect(() => resolveContainedPath(clientDir, 'escaped-dir/new-file.txt')).toThrow(PathContainmentError);
    expect(() => resolveContainedPath(clientDir, 'CON. ')).toThrow(PathContainmentError);
    expect(() => resolveContainedPath(clientDir, 'nul...   ')).toThrow(PathContainmentError);
    expect(() => resolveContainedPath(clientDir, 'sub/LPT1.txt')).toThrow(PathContainmentError);
    const t0 = performance.now();
    expect(resolveContainedPath(clientDir, `${' '.repeat(60_000)}a`, { mustExist: true })).toBeNull();
    expect(performance.now() - t0).toBeLessThan(250);

    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir,
      ledgerPath: join(base, 'ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
      staticClientDir: clientDir,
    });
    runningServers.push(srv);

    // 1. Static serving blocks raw .., percent-encoded .., backslash, and real symlink/junction escapes with 403
    const rawDotDot = await rawHttpGet(srv.port, '/../client-evil/secret.txt');
    expect(rawDotDot.status).toBe(403);
    expect(rawDotDot.body).not.toContain('TOP_SECRET_SIBLING_DATA');
    assertSecurityHeaders(rawDotDot.headers);

    const encodedDotDot = await rawHttpGet(srv.port, '/%2e%2e/client-evil/secret.txt');
    expect(encodedDotDot.status).toBe(403);
    expect(encodedDotDot.body).not.toContain('TOP_SECRET_SIBLING_DATA');
    assertSecurityHeaders(encodedDotDot.headers);

    const backslashTraversal = await rawHttpGet(srv.port, '/..\\client-evil\\secret.txt');
    expect(backslashTraversal.status).toBe(403);
    expect(backslashTraversal.body).not.toContain('TOP_SECRET_SIBLING_DATA');

    const symlinkStatic = await rawHttpGet(srv.port, '/escaped-dir/secret.txt');
    expect(symlinkStatic.status).toBe(403);
    expect(symlinkStatic.body).not.toContain('TOP_SECRET_SIBLING_DATA');
    assertSecurityHeaders(symlinkStatic.headers);

    // 2. worldsDir containment blocks sibling-prefix + real junction escapes on anchors, splats, and writes
    expect(() => srv.store.getProject('../worlds-evil')).toThrow(PathContainmentError);
    expect(() => srv.store.readAnchorBuffer('../worlds-evil', 'stolen.jpg')).toThrow(PathContainmentError);

    const escapeProject = srv.store.createProject({ kind: 'room', name: 'Escape Test' });
    escapeProject.rooms[0]!.neural.bakedSplat = {
      relativePath: 'splats/stolen.ply',
      format: 'ply',
      byteLength: 1024,
      sha256: '0'.repeat(64),
      gaussianCount: 100,
      provenance: {
        generatorId: 'test',
        bakedAt: new Date().toISOString(),
        license: 'UNSPECIFIED',
        commercialUseAllowed: true,
      },
    };
    srv.store.saveProject(escapeProject);

    const projDiskDir = join(worldsDir, escapeProject.id);
    const anchorsDiskDir = join(projDiskDir, 'anchors');
    rmSync(anchorsDiskDir, { recursive: true, force: true });
    symlinkSync(worldsEvilDir, anchorsDiskDir, DIR_LINK_TYPE);

    // Both HTTP reads AND store writes fail closed when anchors/ is an escaping junction
    expect(() => srv.store.saveProject(escapeProject)).toThrow(PathContainmentError);

    const escapedAnchorRes = await fetch(
      `${srv.url}/api/projects/${escapeProject.id}/anchors/stolen.jpg`,
    );
    expect(escapedAnchorRes.status).toBe(403);
    assertSecurityHeaders(escapedAnchorRes.headers);

    // Replace splats/ with a real junction to worlds-evil and verify HTTP splat read fails closed with 403
    const splatsDiskDir = join(projDiskDir, 'splats');
    rmSync(splatsDiskDir, { recursive: true, force: true });
    symlinkSync(worldsEvilDir, splatsDiskDir, DIR_LINK_TYPE);

    const escapedSplatRes = await fetch(
      `${srv.url}/api/projects/${escapeProject.id}/rooms/${escapeProject.rooms[0]!.id}/splat`,
    );
    expect(escapedSplatRes.status).toBe(403);
    assertSecurityHeaders(escapedSplatRes.headers);
  });
});

describe('PR 4A-1 Sidecar RPC Hardening (Prototype Pollution & LSP Frame Caps)', () => {
  it('blocks __proto__, constructor, and prototype segments in applyStatePatches while preserving valid patches', () => {
    const world: Record<string, unknown> = { zones: {} };
    applyStatePatches(world, [
      { op: 'set', path: ['__proto__', 'pollutedA'], value: 'pwned' },
      { op: 'set', path: ['constructor', 'prototype', 'pollutedB'], value: 'pwned' },
      { op: 'set', path: ['nested', '__proto__', 'pollutedC'], value: 'pwned' },
      { op: 'set', path: ['nested', 'prototype', 'pollutedD'], value: 'pwned' },
      { op: 'remove', path: ['__proto__', 'toString'] },
      { op: 'set', path: ['zones', 'chapel-nave', 'name'], value: 'Chapel Nave' },
    ]);

    const probe = {} as Record<string, unknown>;
    expect(probe.pollutedA).toBeUndefined();
    expect(probe.pollutedB).toBeUndefined();
    expect(probe.pollutedC).toBeUndefined();
    expect(probe.pollutedD).toBeUndefined();
    expect(typeof probe.toString).toBe('function');
    expect((world.zones as Record<string, { name: string }>)['chapel-nave']?.name).toBe('Chapel Nave');
  });

  it('rejects > 8 KiB headerless floods and > 16 MiB Content-Length headers cleanly without retaining memory', () => {
    // 1. Headerless flood exceeding MAX_LSP_HEADER_BYTES
    const received: Record<string, unknown>[] = [];
    const reader1 = new LspFrameReader((m) => received.push(m));
    reader1.push(Buffer.alloc(4096, 0x41));
    expect(reader1.bufferedBytes).toBe(4096);
    expect(() => reader1.push(Buffer.alloc(MAX_LSP_HEADER_BYTES, 0x41))).toThrow(LspFrameError);
    expect(reader1.bufferedBytes).toBe(0);
    expect(received).toHaveLength(0);

    // 2. Oversized header with terminator (> 8 KiB)
    const reader2 = new LspFrameReader((m) => received.push(m));
    const hugeHeader = Buffer.from(`X-Pad: ${'a'.repeat(MAX_LSP_HEADER_BYTES + 32)}\r\n\r\n`, 'ascii');
    expect(() => reader2.push(hugeHeader)).toThrow(LspFrameError);
    expect(reader2.bufferedBytes).toBe(0);

    // 3. Oversized Content-Length (> 16 MiB) rejected immediately on tiny 28-byte header without OOM
    const reader3 = new LspFrameReader((m) => received.push(m));
    const oversizedLenHeader = Buffer.from(`Content-Length: ${MAX_LSP_FRAME_BYTES + 1024}\r\n\r\n`, 'ascii');
    expect(() => reader3.push(oversizedLenHeader)).toThrow(LspFrameError);
    expect(reader3.bufferedBytes).toBe(0);

    // 4. onError callback handles breaches without throwing synchronously, and normal UTF-8 split frames decode cleanly
    const errors: Error[] = [];
    const msgs: Record<string, unknown>[] = [];
    const reader4 = new LspFrameReader(
      (m) => msgs.push(m),
      (err) => errors.push(err),
    );
    const frame = encodeLspFrame({ jsonrpc: '2.0', id: 1, result: { title: 'Chapel — Ω' } });
    reader4.push(frame.subarray(0, 12));
    reader4.push(frame.subarray(12));
    expect(msgs).toHaveLength(1);
    expect((msgs[0]!.result as { title: string }).title).toBe('Chapel — Ω');

    reader4.push(Buffer.from(`Content-Length: ${MAX_LSP_FRAME_BYTES + 1}\r\n\r\n`, 'ascii'));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(LspFrameError);
    expect(reader4.bufferedBytes).toBe(0);
  });
});

describe('PR 4A-1 CSRF Timing-Safe Auth, Cross-Origin Blocking & Security Headers', () => {
  it('enforces constant-time CSRF tokens, blocks cross-origin HTTP & WS hijacks, and emits full security headers', async () => {
    expect(verifyCsrfToken('abc123', 'abc123')).toBe(true);
    expect(verifyCsrfToken('abc124', 'abc123')).toBe(false);
    expect(verifyCsrfToken('abc', 'abc123')).toBe(false);
    expect(verifyCsrfToken('', 'abc123')).toBe(false);
    expect(verifyCsrfToken(undefined, 'abc123')).toBe(false);
    expect(verifyCsrfToken(['abc123'], 'abc123')).toBe(false);

    const base = createTempDir('charter-hdrs-');
    const clientDir = join(base, 'client');
    mkdirSync(clientDir, { recursive: true });
    writeFileSync(join(clientDir, 'index.html'), '<!doctype html><html><body>OK</body></html>', 'utf8');

    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(base, 'worlds'),
      ledgerPath: join(base, 'ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
      staticClientDir: clientDir,
    });
    runningServers.push(srv);

    // 1. Static HTML carries full security headers
    const htmlRes = await fetch(`${srv.url}/`);
    expect(htmlRes.status).toBe(200);
    assertSecurityHeaders(htmlRes.headers);

    // 2. JSON API 200 carries full security headers
    const bootRes = await fetch(`${srv.url}/api/bootstrap`);
    expect(bootRes.status).toBe(200);
    assertSecurityHeaders(bootRes.headers);

    // 3. CSRF mismatch & cross-origin HTTP requests fail with 403 + security headers
    const wrongCsrf = await fetch(`${srv.url}/api/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Charter-Token': srv.csrfToken.slice(0, -1) + (srv.csrfToken.endsWith('0') ? '1' : '0'),
      },
      body: JSON.stringify({ kind: 'room', name: 'Blocked' }),
    });
    expect(wrongCsrf.status).toBe(403);
    assertSecurityHeaders(wrongCsrf.headers);

    const crossOriginHttp = await fetch(`${srv.url}/api/projects`, {
      headers: { Origin: 'https://attacker.example' },
    });
    expect(crossOriginHttp.status).toBe(403);
    assertSecurityHeaders(crossOriginHttp.headers);

    // 4. Upload real anchor + splat and verify binary GET responses carry full security headers
    const img = await generateSyntheticRoomImage(5, 640, 360);
    const upAnchor = await fetch(`${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/anchor`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Charter-Token': srv.csrfToken },
      body: JSON.stringify({ slot: 'canonical', base64Data: img.toString('base64') }),
    });
    expect(upAnchor.status).toBe(200);
    const anchorJson = (await upAnchor.json()) as { anchorRef: { relativePath: string } };
    const anchorFilename = anchorJson.anchorRef.relativePath.replace(/^anchors\//, '');

    const getAnchor = await fetch(`${srv.url}/api/projects/chapel-threshold/anchors/${anchorFilename}`);
    expect(getAnchor.status).toBe(200);
    assertSecurityHeaders(getAnchor.headers);

    const getMissingAnchor = await fetch(`${srv.url}/api/projects/chapel-threshold/anchors/missing.jpg`);
    expect(getMissingAnchor.status).toBe(404);
    assertSecurityHeaders(getMissingAnchor.headers);

    const ply = generateSyntheticChapelSplatPly(42);
    const upSplat = await fetch(`${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat?format=ply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Charter-Token': srv.csrfToken },
      body: Buffer.from(ply),
    });
    expect(upSplat.status).toBe(200);

    const getSplat = await fetch(`${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`);
    expect(getSplat.status).toBe(200);
    assertSecurityHeaders(getSplat.headers);

    // 5. WebSocket /api/stage rejects wrong token and cross-origin Origin with HTTP 403
    const wsBase = srv.url.replace(/^http/, 'ws');
    const badWsToken = await new Promise<number>((resolveStatus) => {
      const ws = new WebSocket(`${wsBase}/api/stage?token=wrong-token`);
      ws.once('unexpected-response', (_req, res) => resolveStatus(res.statusCode ?? 0));
      ws.once('open', () => {
        ws.close();
        resolveStatus(101);
      });
      ws.once('error', () => {
        // handled by unexpected-response
      });
    });
    expect(badWsToken).toBe(403);

    const crossOriginWs = await new Promise<number>((resolveStatus) => {
      const ws = new WebSocket(`${wsBase}/api/stage?token=${srv.csrfToken}`, {
        headers: { Origin: 'https://evil-ws.example' },
      });
      ws.once('unexpected-response', (_req, res) => resolveStatus(res.statusCode ?? 0));
      ws.once('open', () => {
        ws.close();
        resolveStatus(101);
      });
      ws.once('error', () => {
        // handled by unexpected-response
      });
    });
    expect(crossOriginWs).toBe(403);
  });
});

describe('PR 4A-1 Secret/Identity Leak Scan & Zero Non-Loopback Offline Sockets', () => {
  it('contains zero API keys, PATs, private keys, or local home paths in src/, dist/client/, and dist/player/', () => {
    const secretPatterns: Array<{ name: string; re: RegExp }> = [
      { name: 'Google API key', re: new RegExp('AIza[0-9A-Za-z_-]{30,}') },
      { name: 'GitHub token', re: new RegExp('\\b(?:ghp_|gho_|github_pat_)[0-9A-Za-z_]{20,}') },
      { name: 'Private key block', re: new RegExp('-----BEGIN [A-Z ]*PRIVATE KEY-----') },
      { name: 'Windows user home path', re: new RegExp('[A-Za-z]:[\\\\/]Users[\\\\/][^\\\\/\\s\'"]+', 'i') },
      { name: 'POSIX user home path', re: new RegExp('(?:/Users/|/home/)[A-Za-z0-9._-]+') },
    ];

    const srcFiles = collectFilesRecursive(
      resolve(process.cwd(), 'src'),
      new Set(['.ts', '.tsx', '.js', '.mjs', '.css', '.html']),
    );
    expect(srcFiles.length).toBeGreaterThan(10);

    for (const file of srcFiles) {
      const content = readFileSync(file, 'utf8');
      for (const { name, re } of secretPatterns) {
        expect(content, `${name} found in ${file}`).not.toMatch(re);
      }
    }

    const clientForbidden = [
      ...secretPatterns,
      { name: 'GEMINI_API_KEY symbol', re: /\bGEMINI_API_KEY\b/ },
      { name: 'GOOGLE_API_KEY symbol', re: /\bGOOGLE_API_KEY\b/ },
      { name: 'node:child_process import', re: /node:child_process/ },
    ];

    for (const relDistDir of ['dist/client', 'dist/player']) {
      const distDir = resolve(process.cwd(), relDistDir);
      if (existsSync(distDir)) {
        const distFiles = collectFilesRecursive(distDir, new Set(['.js', '.css', '.html']));
        expect(distFiles.length).toBeGreaterThan(0);
        for (const file of distFiles) {
          const content = readFileSync(file, 'utf8');
          for (const { name, re } of clientForbidden) {
            expect(content, `${name} leaked into ${file}`).not.toMatch(re);
          }
        }
      }
    }
  });

  it('opens zero non-loopback TCP sockets during a full offline stub studio + WS stage session', async () => {
    const observedHosts: string[] = [];
    const origConnect = net.Socket.prototype.connect;

    const recordHost = (args: unknown[]) => {
      const normalized = Array.isArray(args[0]) ? args[0] : args;
      const first = normalized[0];
      if (typeof first === 'object' && first !== null) {
        const opts = first as { host?: string; hostname?: string; port?: number; path?: string };
        if (opts.host || opts.hostname) {
          observedHosts.push(opts.host ?? opts.hostname!);
        } else if (opts.port !== undefined) {
          observedHosts.push('localhost');
        }
      } else if (typeof first === 'number') {
        const hostArg = typeof normalized[1] === 'string' ? normalized[1] : 'localhost';
        observedHosts.push(hostArg);
      }
    };

    (net.Socket.prototype as { connect: (...args: unknown[]) => net.Socket }).connect = function (
      this: net.Socket,
      ...args: unknown[]
    ) {
      recordHost(args);
      return (origConnect as (...a: unknown[]) => net.Socket).apply(this, args);
    };

    try {
      const base = createTempDir('charter-offline-net-');
      const srv = await createStudioServer({
        host: '127.0.0.1',
        port: 0,
        worldsDir: join(base, 'worlds'),
        ledgerPath: join(base, 'ledger.json'),
        chapelFixturePath: CHAPEL_FIXTURE_PATH,
      });
      runningServers.push(srv);

      const bootRes = await fetch(`${srv.url}/api/bootstrap`);
      expect(bootRes.status).toBe(200);
      const projectsRes = await fetch(`${srv.url}/api/projects`);
      expect(projectsRes.status).toBe(200);

      // Run a full live offline stub WS burst (stage.start -> stage.live -> 0x01 JPEG -> stage.freeze -> stage.frozen)
      const gotJpegAndFrozen = await new Promise<boolean>((resolveWs, rejectWs) => {
        const ws = new WebSocket(`${srv.url.replace(/^http/, 'ws')}/api/stage?token=${srv.csrfToken}`);
        let sawBinaryJpeg = false;
        const timer = setTimeout(() => {
          ws.close();
          rejectWs(new Error('Timed out waiting for stub WS stage lifecycle'));
        }, 8000);

        ws.once('error', (err) => {
          clearTimeout(timer);
          rejectWs(err);
        });

        ws.on('message', (data, isBinary) => {
          if (isBinary) {
            const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
            if (buf[0] === 0x01 && buf.byteLength > 100 && !sawBinaryJpeg) {
              sawBinaryJpeg = true;
              ws.send(JSON.stringify({ type: 'stage.freeze', reason: 'user_freeze' }));
            }
            return;
          }
          const msg = JSON.parse(data.toString('utf8')) as { type?: string };
          if (msg.type === 'stage.hello') {
            ws.send(
              JSON.stringify({
                type: 'stage.start',
                projectId: 'chapel-threshold',
                roomId: 'chapel-entrance',
                backendId: 'stub',
                burstDurationSec: 10,
                useAnchor: false,
                ttffMode: 'fast',
              }),
            );
          } else if (msg.type === 'stage.frozen') {
            clearTimeout(timer);
            ws.close();
            resolveWs(sawBinaryJpeg);
          }
        });
      });

      expect(gotJpegAndFrozen).toBe(true);
      expect(observedHosts.length).toBeGreaterThan(0);
      const allowedLoopback = new Set(['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1']);
      for (const h of observedHosts) {
        expect(allowedLoopback.has(h), `Unexpected non-loopback socket target: ${h}`).toBe(true);
      }
    } finally {
      net.Socket.prototype.connect = origConnect;
    }
  });

  it('verifies every tracked source, script, and test file carries the MIT SPDX license header', () => {
    const dirsToCheck = [
      resolve(process.cwd(), 'src'),
      resolve(process.cwd(), 'test'),
      resolve(process.cwd(), 'scripts'),
    ];
    const exts = new Set(['.ts', '.tsx', '.mjs']);
    let checked = 0;
    for (const dir of dirsToCheck) {
      for (const file of collectFilesRecursive(dir, exts)) {
        checked += 1;
        const head = readFileSync(file, 'utf8').split(/\r?\n/).slice(0, 4).join('\n');
        expect(head, `Missing SPDX-License-Identifier in ${file}`).toContain(
          '// SPDX-License-Identifier: MIT',
        );
        expect(head, `Missing Copyright header in ${file}`).toContain(
          '// Copyright (c) 2026 MCP Tool Shop',
        );
      }
    }
    expect(checked).toBeGreaterThan(30);
  });

  it('enforces 100% pure browser+Node isomorphism across every src/shared/**/*.ts file', () => {
    const sharedDir = resolve(process.cwd(), 'src/shared');
    const sharedFiles = collectFilesRecursive(sharedDir, new Set(['.ts']));
    expect(sharedFiles.length).toBeGreaterThan(8);

    const forbiddenSharedImports: Array<{ name: string; re: RegExp }> = [
      { name: 'node:* built-in', re: /\bfrom\s+['"]node:[^'"]+['"]|\bimport\s*\(\s*['"]node:[^'"]+['"]\s*\)/ },
      { name: 'sharp', re: /\bfrom\s+['"]sharp['"]|\bimport\s*\(\s*['"]sharp['"]\s*\)/ },
      { name: 'ws', re: /\bfrom\s+['"]ws['"]|\bimport\s*\(\s*['"]ws['"]\s*\)/ },
      { name: 'react', re: /\bfrom\s+['"]react(?:-dom)?(?:\/[^'"]*)?['"]/ },
      { name: '@google/genai', re: /\bfrom\s+['"]@google\/genai(?:\/[^'"]*)?['"]|\bimport\s*\(\s*['"]@google\/genai/ },
      { name: '../server/*', re: /\bfrom\s+['"]\.\.\/server\// },
      { name: '../client/*', re: /\bfrom\s+['"]\.\.\/client\// },
    ];

    for (const file of sharedFiles) {
      const content = readFileSync(file, 'utf8');
      for (const { name, re } of forbiddenSharedImports) {
        expect(content, `Forbidden ${name} import in pure src/shared file ${file}`).not.toMatch(re);
      }
    }
  });

  it('emits zero @google/genai, @mcptoolshop/voice-soundboard-core, or react references in dist/**/*.d.ts and generates an accurate production CycloneDX SBOM', () => {
    const distDir = resolve(process.cwd(), 'dist');
    if (existsSync(distDir)) {
      const dtsFiles = collectFilesRecursive(distDir, new Set(['.ts'])).filter((f) =>
        f.endsWith('.d.ts'),
      );
      expect(dtsFiles.length).toBeGreaterThan(10);
      for (const file of dtsFiles) {
        const content = readFileSync(file, 'utf8');
        expect(content, `@google/genai leaked into declaration ${file}`).not.toContain('@google/genai');
        expect(content, `voice-soundboard-core leaked into declaration ${file}`).not.toContain(
          '@mcptoolshop/voice-soundboard-core',
        );
        expect(content, `react leaked into declaration ${file}`).not.toMatch(/\bfrom\s+['"]react(?:-dom)?['"]/);
      }
    }

    const sbomRaw = execFileSync(
      process.execPath,
      [resolve(process.cwd(), 'scripts/generate-prod-sbom.mjs')],
      {
        cwd: process.cwd(),
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    const sbom = JSON.parse(sbomRaw) as {
      specVersion?: string;
      metadata?: { component?: { name?: string; version?: string } };
      components?: Array<{
        name?: string;
        group?: string;
        version?: string;
        purl?: string;
        licenses?: Array<{ license?: { id?: string }; expression?: string }>;
        hashes?: Array<{ alg?: string; content?: string }>;
      }>;
      dependencies?: Array<{ ref?: string; dependsOn?: string[] }>;
    };
    expect(sbom.specVersion).toBe('1.5');
    expect(sbom.metadata?.component?.name).toBe('charter-worlds');

    const components = sbom.components ?? [];
    expect(components.length).toBeGreaterThan(0);

    const leaked = components.filter((c) => {
      const id = `${c.group ?? ''}/${c.name ?? ''} ${c.purl ?? ''}`;
      return (
        (c.group === '@google' && c.name === 'genai') ||
        (c.group === '@mcptoolshop' && c.name === 'voice-soundboard-core') ||
        (!c.group && (c.name === 'vitest' || c.name === 'eslint' || c.name === 'playwright')) ||
        id.includes('pkg:npm/%40google/genai') ||
        id.includes('pkg:npm/%40mcptoolshop/voice-soundboard-core')
      );
    });
    expect(leaked, `Unexpected dev/peer components in production SBOM: ${JSON.stringify(leaked)}`).toEqual([]);

    const componentsByName = new Map(
      components.map((c) => [c.group ? `${c.group}/${c.name}` : (c.name ?? ''), c]),
    );
    for (const required of ['sharp', 'ws', 'zod', 'semver', 'react', 'react-dom', 'scheduler']) {
      expect(componentsByName.has(required), `Missing required prod/bundled component "${required}" in SBOM`).toBe(
        true,
      );
    }

    for (const bundledName of ['react', 'react-dom', 'scheduler']) {
      const comp = componentsByName.get(bundledName);
      expect(comp?.version, `Missing version for bundled component ${bundledName}`).toBeTruthy();
      expect(comp?.purl, `Missing purl for bundled component ${bundledName}`).toContain(
        `pkg:npm/${bundledName}@`,
      );
      expect(
        comp?.hashes?.some((h) => h.alg === 'SHA-512' && Boolean(h.content)),
        `Missing SHA-512 integrity hash for bundled component ${bundledName}`,
      ).toBe(true);
    }

    const rootDepEntry = (sbom.dependencies ?? []).find((d) => d.ref?.startsWith('charter-worlds@'));
    expect(rootDepEntry, 'Missing charter-worlds root entry in SBOM dependencies').toBeDefined();
    const rootDependsOn = rootDepEntry?.dependsOn ?? [];
    for (const directPrefix of ['sharp@', 'ws@', 'zod@', 'react@', 'react-dom@']) {
      expect(
        rootDependsOn.some((dep) => dep.startsWith(directPrefix)),
        `Expected charter-worlds dependsOn to include ${directPrefix}*; got ${JSON.stringify(rootDependsOn)}`,
      ).toBe(true);
    }

    const reactDomDepEntry = (sbom.dependencies ?? []).find((d) => d.ref?.startsWith('react-dom@'));
    expect(reactDomDepEntry, 'Missing react-dom entry in SBOM dependencies').toBeDefined();
    expect(
      (reactDomDepEntry?.dependsOn ?? []).some((dep) => dep.startsWith('scheduler@')),
      `Expected react-dom dependsOn to include scheduler@*; got ${JSON.stringify(reactDomDepEntry?.dependsOn)}`,
    ).toBe(true);
  });

  it('enforces CLI-only hard isolation for src/server/voice-baker.ts and preserves strict Web Player CSP', () => {
    const srcFiles = collectFilesRecursive(
      resolve(process.cwd(), 'src'),
      new Set(['.ts', '.tsx', '.js', '.mjs']),
    );
    const cliFile = resolve(process.cwd(), 'src/server/cli.ts');
    const bakerFile = resolve(process.cwd(), 'src/server/voice-baker.ts');

    for (const file of srcFiles) {
      if (file === cliFile || file === bakerFile) continue;
      const content = readFileSync(file, 'utf8');
      expect(
        content,
        `CLI-only voice-baker.ts must NEVER be imported outside src/server/cli.ts (found in ${file})`,
      ).not.toMatch(/voice-baker(?:\.js|\.ts)?['"]/);
      expect(
        content,
        `Optional peer @mcptoolshop/voice-soundboard-core must ONLY be dynamically loaded by src/server/voice-baker.ts (found in ${file})`,
      ).not.toContain('@mcptoolshop/voice-soundboard-core');
    }

    const playerDistDir = resolve(process.cwd(), 'dist/player');
    if (existsSync(playerDistDir)) {
      const playerFiles = collectFilesRecursive(playerDistDir, new Set(['.js', '.html', '.css']));
      for (const file of playerFiles) {
        const content = readFileSync(file, 'utf8');
        expect(content, `voice-baker leaked into dist/player file ${file}`).not.toContain('voice-baker');
        expect(content, `voice-soundboard-core leaked into dist/player file ${file}`).not.toContain(
          'voice-soundboard-core',
        );
      }
    }

    const playerHtml = readFileSync(resolve(process.cwd(), 'src/player/index.html'), 'utf8');
    expect(playerHtml).toContain(
      "content=\"default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'\"",
    );
    expect(playerHtml).not.toContain('media-src');
  });

  it('bans locale-dependent String.prototype.localeCompare across src/ for 4-runtime determinism', () => {
    const srcFiles = collectFilesRecursive(
      resolve(process.cwd(), 'src'),
      new Set(['.ts', '.tsx', '.js', '.mjs']),
    );
    for (const file of srcFiles) {
      const content = readFileSync(file, 'utf8');
      expect(
        content,
        `Locale-dependent .localeCompare() is banned in src/ (found in ${file}); use UTF-16 code-unit comparison (a < b ? -1 : a > b ? 1 : 0).`,
      ).not.toMatch(/\.localeCompare\s*\(/);
    }
  });
});
