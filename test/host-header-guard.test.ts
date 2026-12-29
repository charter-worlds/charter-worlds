// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  LOOPBACK_HOSTS,
  SECURITY_HEADERS,
  buildAllowedHostSet,
  isAllowedHostHeader,
  parseHostHeader,
} from '../src/server/path-guard.js';
import {
  PLAYER_SECURITY_HEADERS,
  startPlayerServer,
  type PlayerServerInstance,
} from '../src/server/player-exporter.js';
import { ProjectStore } from '../src/server/project-store.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'fixtures/chapel-threshold.json');

const tempDirs: string[] = [];
const runningStudioServers: StudioServerInstance[] = [];
const runningPlayerServers: PlayerServerInstance[] = [];

function createTempDir(prefix = 'charter-host-guard-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createFakePlayerDistDir(baseDir: string): string {
  const distDir = join(baseDir, 'player-dist');
  mkdirSync(distDir, { recursive: true });
  writeFileSync(
    join(distDir, 'index.html'),
    '<!doctype html><html><body>Player Stub</body></html>',
    'utf8',
  );
  return distDir;
}

function rawHttpGet(
  port: number,
  path: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolveReq, rejectReq) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method: 'GET',
        path,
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

function sendRawSocketRequest(port: number, rawHttp: string): Promise<string> {
  return new Promise((resolveSock, rejectSock) => {
    const socket = net.connect({ host: '127.0.0.1', port }, () => {
      socket.write(rawHttp);
    });
    const chunks: Buffer[] = [];
    socket.on('data', (c: Buffer) => chunks.push(c));
    socket.on('end', () => resolveSock(Buffer.concat(chunks).toString('utf8')));
    socket.on('error', rejectSock);
  });
}

afterEach(async () => {
  while (runningStudioServers.length > 0) {
    await runningStudioServers.pop()!.close();
  }
  while (runningPlayerServers.length > 0) {
    await runningPlayerServers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Shared HTTP Host header validation helpers (path-guard.ts)', () => {
  it('parses valid IPv4, localhost, DNS, and bracketed IPv6 Host headers with and without ports', () => {
    expect(parseHostHeader('127.0.0.1:4310')).toEqual({ hostname: '127.0.0.1', port: 4310 });
    expect(parseHostHeader('127.0.0.1')).toEqual({ hostname: '127.0.0.1' });
    expect(parseHostHeader('localhost:4310')).toEqual({ hostname: 'localhost', port: 4310 });
    expect(parseHostHeader('LOCALHOST:4310')).toEqual({ hostname: 'localhost', port: 4310 });
    expect(parseHostHeader('LocalHost')).toEqual({ hostname: 'localhost' });
    expect(parseHostHeader('[::1]:4310')).toEqual({ hostname: '::1', port: 4310 });
    expect(parseHostHeader('[::1]')).toEqual({ hostname: '::1' });
    expect(parseHostHeader('[FD00::1]:8080')).toEqual({ hostname: 'fd00::1', port: 8080 });
    expect(parseHostHeader('Studio.LAN:4310')).toEqual({ hostname: 'studio.lan', port: 4310 });
  });

  it('rejects missing, duplicate, whitespace, userinfo, path, multi-host, and malformed Host headers', () => {
    const invalidCases: Array<string | string[] | undefined> = [
      undefined,
      '',
      ['127.0.0.1:4310', 'evil.invalid:4310'],
      ' 127.0.0.1:4310',
      '127.0.0.1:4310 ',
      '127.0.0.1\t:4310',
      '127.0.0.1:4310 evil.invalid',
      'user@127.0.0.1:4310',
      '127.0.0.1@evil.invalid',
      '127.0.0.1/api/bootstrap',
      '127.0.0.1\\api',
      '127.0.0.1?foo=1',
      '127.0.0.1#frag',
      '127.0.0.1:4310, evil.invalid:4310',
      '127.0.0.1:4310,localhost:4310',
      '::1',
      '::1:4310',
      '[127.0.0.1]:4310',
      '[localhost]:4310',
      '[::1',
      '::1]',
      '[::1]:',
      '[::1]:0',
      '[::1]:65536',
      '[::1]:abc',
      '127.0.0.1:',
      '127.0.0.1:0',
      '127.0.0.1:65536',
      '127.0.0.1:abc',
      '127.0.0.1:-1',
      '127.0.0.1:4310:4310',
      'localhost.',
      '-bad.local',
      'bad..local',
    ];
    for (const candidate of invalidCases) {
      expect(parseHostHeader(candidate), `Expected parseHostHeader(${JSON.stringify(candidate)}) to be null`).toBeNull();
      expect(isAllowedHostHeader(candidate, LOOPBACK_HOSTS)).toBe(false);
    }
  });

  it('enforces loopback-only allowlist by default and permits configured bindHost / allowedHosts with allowNonLoopback', () => {
    const loopbackOnly = buildAllowedHostSet({ bindHost: '192.168.1.50', allowNonLoopback: false });
    expect(isAllowedHostHeader('127.0.0.1:4310', loopbackOnly)).toBe(true);
    expect(isAllowedHostHeader('localhost:4310', loopbackOnly)).toBe(true);
    expect(isAllowedHostHeader('[::1]:4310', loopbackOnly)).toBe(true);
    expect(isAllowedHostHeader('192.168.1.50:4310', loopbackOnly)).toBe(false);
    expect(isAllowedHostHeader('rebind-canary.invalid:4310', loopbackOnly)).toBe(false);

    const specificLan = buildAllowedHostSet({ bindHost: '192.168.1.50', allowNonLoopback: true });
    expect(isAllowedHostHeader('192.168.1.50:4310', specificLan)).toBe(true);
    expect(isAllowedHostHeader('192.168.1.50', specificLan)).toBe(true);
    expect(isAllowedHostHeader('127.0.0.1:4310', specificLan)).toBe(true);
    expect(isAllowedHostHeader('rebind-canary.invalid:4310', specificLan)).toBe(false);

    const wildcardWithAllowlist = buildAllowedHostSet({
      bindHost: '0.0.0.0',
      allowNonLoopback: true,
      allowedHosts: ['studio.lan', '[fd00::42]'],
    });
    expect(isAllowedHostHeader('0.0.0.0:4310', wildcardWithAllowlist)).toBe(false);
    expect(isAllowedHostHeader('[::]:4310', wildcardWithAllowlist)).toBe(false);
    expect(isAllowedHostHeader('studio.lan:4310', wildcardWithAllowlist)).toBe(true);
    expect(isAllowedHostHeader('[fd00::42]:4310', wildcardWithAllowlist)).toBe(true);
    expect(isAllowedHostHeader('rebind-canary.invalid:4310', wildcardWithAllowlist)).toBe(false);
  });
});

describe('HTTP Host header enforcement on Studio Server, Player Server, and Stage WS Relay', () => {
  it('rejects non-loopback, malformed, multi-host, and missing Host headers on Studio HTTP routes while allowing loopback hosts', async () => {
    const base = createTempDir('charter-studio-host-');
    const clientDir = join(base, 'client');
    mkdirSync(clientDir, { recursive: true });
    writeFileSync(join(clientDir, 'index.html'), '<!doctype html><html><body>Studio</body></html>', 'utf8');

    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(base, 'worlds'),
      ledgerPath: join(base, 'ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
      staticClientDir: clientDir,
      logLevel: 'silent',
    });
    runningStudioServers.push(srv);

    // Valid loopback Host headers succeed on /api/bootstrap, /api/health, and static /
    for (const validHost of [
      `127.0.0.1:${srv.port}`,
      '127.0.0.1',
      `localhost:${srv.port}`,
      `LOCALHOST:${srv.port}`,
      'localhost',
      `[::1]:${srv.port}`,
      '[::1]',
    ]) {
      const boot = await rawHttpGet(srv.port, '/api/bootstrap', { Host: validHost });
      expect(boot.status, `Expected 200 on /api/bootstrap for Host: ${validHost}`).toBe(200);
      expect(JSON.parse(boot.body).csrfToken).toBe(srv.csrfToken);

      const health = await rawHttpGet(srv.port, '/api/health', { Host: validHost });
      expect(health.status, `Expected 200 on /api/health for Host: ${validHost}`).toBe(200);

      const index = await rawHttpGet(srv.port, '/', { Host: validHost });
      expect(index.status, `Expected 200 on / for Host: ${validHost}`).toBe(200);
    }

    // Non-loopback, malformed, and multi-host headers are rejected with 403 FORBIDDEN_HOST across all routes
    const badHosts = [
      `rebind-canary.invalid:${srv.port}`,
      'evil.example',
      `127.0.0.1:${srv.port}, evil.example`,
      `user@127.0.0.1:${srv.port}`,
      '127.0.0.1/api/bootstrap',
      '::1',
    ];
    for (const route of ['/api/bootstrap', '/api/health', '/api/projects', '/']) {
      for (const badHost of badHosts) {
        const res = await rawHttpGet(srv.port, route, { Host: badHost });
        expect(res.status, `Expected 403 on ${route} for Host: ${badHost}`).toBe(403);
        const parsed = JSON.parse(res.body) as { error?: string };
        expect(parsed.error).toBe('FORBIDDEN_HOST');
        expect(res.body).not.toContain(srv.csrfToken);
        expect(res.headers['x-content-type-options']).toBe(SECURITY_HEADERS['X-Content-Type-Options']);
      }
    }

    // Missing Host header (HTTP/1.0) is rejected with 403 FORBIDDEN_HOST
    const rawResp = await sendRawSocketRequest(
      srv.port,
      'GET /api/bootstrap HTTP/1.0\r\nConnection: close\r\n\r\n',
    );
    expect(rawResp).toMatch(/^HTTP\/1\.1 403 Forbidden\r\n/);
    expect(rawResp).toContain('FORBIDDEN_HOST');
    expect(rawResp).not.toContain(srv.csrfToken);
  });

  it('rejects non-loopback, malformed, multi-host, and missing Host headers on Player Server while allowing loopback hosts', async () => {
    const base = createTempDir('charter-player-host-');
    const worldsDir = join(base, 'worlds');
    const store = new ProjectStore({
      worldsDir,
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
    });
    await store.ensureSeededWorlds();

    const playerDistDir = createFakePlayerDistDir(base);
    const srv = await startPlayerServer({
      target: 'chapel-threshold',
      host: '127.0.0.1',
      port: 0,
      dataDir: base,
      playerDistDir,
      logLevel: 'silent',
    });
    runningPlayerServers.push(srv);

    // Valid loopback Host headers succeed on /health, /project.charter.json, and /
    for (const validHost of [
      `127.0.0.1:${srv.port}`,
      '127.0.0.1',
      `localhost:${srv.port}`,
      `LOCALHOST:${srv.port}`,
      `[::1]:${srv.port}`,
      '[::1]',
    ]) {
      const health = await rawHttpGet(srv.port, '/health', { Host: validHost });
      expect(health.status, `Expected 200 on /health for Host: ${validHost}`).toBe(200);

      const proj = await rawHttpGet(srv.port, '/project.charter.json', { Host: validHost });
      expect(proj.status, `Expected 200 on /project.charter.json for Host: ${validHost}`).toBe(200);

      const index = await rawHttpGet(srv.port, '/', { Host: validHost });
      expect(index.status, `Expected 200 on / for Host: ${validHost}`).toBe(200);
    }

    // Non-loopback, malformed, and multi-host headers are rejected with 403 across all routes
    const badHosts = [
      `rebind-canary.invalid:${srv.port}`,
      'evil.example',
      `127.0.0.1:${srv.port}, evil.example`,
      `user@127.0.0.1:${srv.port}`,
      '127.0.0.1/project.charter.json',
      '::1',
    ];
    for (const route of ['/health', '/project.charter.json', '/rpg/content-pack.json', '/']) {
      for (const badHost of badHosts) {
        const res = await rawHttpGet(srv.port, route, { Host: badHost });
        expect(res.status, `Expected 403 on ${route} for Host: ${badHost}`).toBe(403);
        expect(res.body).not.toContain('chapel-threshold');
        expect(res.headers['content-security-policy']).toBe(
          PLAYER_SECURITY_HEADERS['Content-Security-Policy'],
        );
      }
    }

    // Missing Host header (HTTP/1.0) is rejected with 403
    const rawResp = await sendRawSocketRequest(
      srv.port,
      'GET /project.charter.json HTTP/1.0\r\nConnection: close\r\n\r\n',
    );
    expect(rawResp).toMatch(/^HTTP\/1\.1 403 Forbidden\r\n/);
    expect(rawResp).not.toContain('chapel-threshold');
  });

  it('rejects non-loopback, malformed, and missing Host headers on Stage WebSocket /api/stage upgrade', async () => {
    const base = createTempDir('charter-ws-host-');
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(base, 'worlds'),
      ledgerPath: join(base, 'ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
      logLevel: 'silent',
    });
    runningStudioServers.push(srv);

    const wsUrl = `ws://127.0.0.1:${srv.port}/api/stage?token=${encodeURIComponent(srv.csrfToken)}`;

    // 1. Non-loopback and malformed Host headers are rejected with 403 even with valid CSRF token + loopback Origin
    for (const badHost of [
      `rebind-canary.invalid:${srv.port}`,
      `127.0.0.1:${srv.port}, evil.example`,
      '127.0.0.1/api/stage',
    ]) {
      const status = await new Promise<number>((resolveStatus) => {
        const ws = new WebSocket(wsUrl, {
          headers: {
            Host: badHost,
            Origin: `http://127.0.0.1:${srv.port}`,
          },
        });
        ws.once('unexpected-response', (_req, res) => resolveStatus(res.statusCode ?? 0));
        ws.once('error', () => {});
      });
      expect(status, `Expected WS upgrade 403 for Host: ${badHost}`).toBe(403);
    }

    // 2. Missing Host header on raw upgrade request is rejected with 403
    const rawUpgradeResp = await sendRawSocketRequest(
      srv.port,
      [
        `GET /api/stage?token=${encodeURIComponent(srv.csrfToken)} HTTP/1.0`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version: 13',
        '',
        '',
      ].join('\r\n'),
    );
    expect(rawUpgradeResp).toMatch(/^HTTP\/1\.1 403 Forbidden\r\n/);

    // 3. Valid loopback Host headers succeed with valid CSRF token
    for (const validHost of [`127.0.0.1:${srv.port}`, `localhost:${srv.port}`, `[::1]:${srv.port}`]) {
      await new Promise<void>((resolveOpen, rejectOpen) => {
        const ws = new WebSocket(wsUrl, {
          headers: {
            Host: validHost,
            Origin: `http://127.0.0.1:${srv.port}`,
          },
        });
        ws.once('open', () => {
          ws.close();
          resolveOpen();
        });
        ws.once('error', rejectOpen);
      });
    }
  });

  it('allows explicitly allowlisted non-loopback hosts when allowNonLoopback is enabled', async () => {
    const base = createTempDir('charter-allowlist-host-');
    const worldsDir = join(base, 'worlds');
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      allowNonLoopback: true,
      allowedHosts: ['studio.lan'],
      worldsDir,
      ledgerPath: join(base, 'ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
      logLevel: 'silent',
    });
    runningStudioServers.push(srv);

    const allowedRes = await rawHttpGet(srv.port, '/api/health', { Host: `studio.lan:${srv.port}` });
    expect(allowedRes.status).toBe(200);

    const blockedRes = await rawHttpGet(srv.port, '/api/health', {
      Host: `rebind-canary.invalid:${srv.port}`,
    });
    expect(blockedRes.status).toBe(403);

    const playerDistDir = createFakePlayerDistDir(base);
    const playerSrv = await startPlayerServer({
      target: 'chapel-threshold',
      host: '127.0.0.1',
      port: 0,
      allowNonLoopback: true,
      allowedHosts: ['player.lan'],
      dataDir: base,
      playerDistDir,
      logLevel: 'silent',
    });
    runningPlayerServers.push(playerSrv);

    const playerAllowed = await rawHttpGet(playerSrv.port, '/health', {
      Host: `player.lan:${playerSrv.port}`,
    });
    expect(playerAllowed.status).toBe(200);

    const playerBlocked = await rawHttpGet(playerSrv.port, '/health', {
      Host: `rebind-canary.invalid:${playerSrv.port}`,
    });
    expect(playerBlocked.status).toBe(403);
  });
});
