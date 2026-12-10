// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/e2e/studio-smoke.pw.ts
// Real headless Chromium + @axe-core/playwright E2E smoke test against the built Studio CLI,
// Phase 5A SplatTransform, Phase 5B 3D Doorway Portals, Phase 5C Town Audit + Web Player .zip,
// and the exported zero-React static Web Player mounted on a non-root HTTP subpath (/demo-town/index.html).

import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, relative, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import AxeBuilder from '@axe-core/playwright';
import { chromium, type Page } from 'playwright';
import { decodeSafeUstar } from '../../src/server/tar-bundle.js';

const REPO_ROOT = process.cwd();
const CLI_PATH = resolve(REPO_ROOT, 'dist/server/cli.js');
const CLIENT_INDEX_PATH = resolve(REPO_ROOT, 'dist/client/index.html');
const PLAYER_INDEX_PATH = resolve(REPO_ROOT, 'dist/player/index.html');

const STATIC_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ply': 'application/octet-stream',
  '.spz': 'application/octet-stream',
};

interface CspViolationRecord {
  violatedDirective: string;
  effectiveDirective: string;
  blockedURI: string;
  sourceFile: string;
  lineNumber: number;
}

interface StartedServer {
  url: string;
  child: ChildProcess;
  stop: () => Promise<void>;
}

interface PreloadedStaticServer {
  url: string;
  server: Server;
  fileCount: number;
  stop: () => Promise<void>;
}

/** Reads PKZIP Central Directory filenames directly from a Buffer without extracting. */
function listZipEntryNames(zipBytes: Buffer): string[] {
  assert.ok(zipBytes.byteLength >= 22, 'ZIP archive too short');
  assert.equal(zipBytes.readUInt32LE(0), 0x04034b50, 'Expected PKZIP local file header magic 0x04034b50');
  const eocdOffset = zipBytes.byteLength - 22;
  assert.equal(zipBytes.readUInt32LE(eocdOffset), 0x06054b50, 'Expected PKZIP EOCD signature 0x06054b50');
  const totalEntries = zipBytes.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBytes.readUInt32LE(eocdOffset + 16);
  const names: string[] = [];
  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    assert.equal(zipBytes.readUInt32LE(pos), 0x02014b50, `Invalid central directory signature at ${pos}`);
    const nameLen = zipBytes.readUInt16LE(pos + 28);
    const extraLen = zipBytes.readUInt16LE(pos + 30);
    const commentLen = zipBytes.readUInt16LE(pos + 32);
    names.push(zipBytes.subarray(pos + 46, pos + 46 + nameLen).toString('utf8'));
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

/**
 * Starts a read-only loopback static HTTP server backed strictly by a startup-preloaded file Map
 * (zero request-time filesystem access) to verify static Web Player subpath hosting (/demo-town/index.html).
 */
async function startPreloadedStaticServer(rootDir: string): Promise<PreloadedStaticServer> {
  const assetMap = new Map<string, { body: Buffer; mime: string }>();
  const stack: string[] = [rootDir];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        const relPosix = '/' + relative(rootDir, full).replace(/\\/g, '/');
        const mime = STATIC_MIME[extname(entry.name).toLowerCase()] ?? 'application/octet-stream';
        assetMap.set(relPosix, { body: readFileSync(full), mime });
      }
    }
  }

  const server = createServer((req, res) => {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', 'Allow': 'GET, HEAD' });
      res.end('Method Not Allowed');
      return;
    }
    const rawPath = (req.url ?? '/').split('?', 1)[0] ?? '/';
    const normalized = rawPath.endsWith('/') ? `${rawPath}index.html` : rawPath;
    const hit = assetMap.get(normalized);
    if (!hit) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': hit.mime,
      'Content-Length': hit.body.byteLength,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    });
    if (method === 'HEAD') {
      res.end();
      return;
    }
    res.end(hit.body);
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  assert.ok(addr && typeof addr === 'object', 'Expected numeric loopback server port');
  const url = `http://127.0.0.1:${addr.port}`;
  return {
    url,
    server,
    fileCount: assetMap.size,
    stop: () => new Promise<void>((resolveClose) => server.close(() => resolveClose())),
  };
}

async function startBuiltStudioCli(dataDir: string): Promise<StartedServer> {
  assert.ok(
    existsSync(CLI_PATH) && existsSync(CLIENT_INDEX_PATH) && existsSync(PLAYER_INDEX_PATH),
    'Built artifacts missing (dist/server/cli.js, dist/client/index.html, or dist/player/index.html). Run "npm run build" first.',
  );

  const child = spawn(
    process.execPath,
    [CLI_PATH, '--host', '127.0.0.1', '--port', '0', '--data-dir', dataDir],
    {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        NODE_ENV: 'production',
      },
    },
  );

  const url = await new Promise<string>((resolveUrl, rejectUrl) => {
    let stdout = '';
    let stderr = '';
    const timeout = setTimeout(() => {
      rejectUrl(new Error(`Timed out waiting for Studio CLI to bind.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, 15_000);

    const onData = (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      const match = stdout.match(/listening at (http:\/\/127\.0\.0\.1:\d+)/i);
      if (match?.[1]) {
        clearTimeout(timeout);
        resolveUrl(match[1]);
      }
    };

    child.stdout?.on('data', onData);
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.once('error', (err) => {
      clearTimeout(timeout);
      rejectUrl(err);
    });
    child.once('exit', (code) => {
      clearTimeout(timeout);
      rejectUrl(new Error(`Studio CLI exited prematurely with code ${String(code)}.\nstderr:\n${stderr}`));
    });
  });

  const stop = async () => {
    if (child.exitCode !== null || child.killed) return;
    await new Promise<void>((resolveStop) => {
      const killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        resolveStop();
      }, 5_000);
      child.once('exit', () => {
        clearTimeout(killTimer);
        resolveStop();
      });
      try {
        child.kill('SIGTERM');
      } catch {
        clearTimeout(killTimer);
        resolveStop();
      }
    });
  };

  return { url, child, stop };
}

async function assertZeroAxeViolations(page: Page, contextLabel: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  if (results.violations.length > 0) {
    const formatted = results.violations
      .map((v) => {
        const nodes = v.nodes
          .slice(0, 5)
          .map((n) => `    - ${n.target.join(' ')} :: ${n.failureSummary ?? ''}`)
          .join('\n');
        return `[${v.impact ?? 'unknown'}] ${v.id}: ${v.help} (${v.nodes.length} node(s))\n${nodes}`;
      })
      .join('\n');
    assert.fail(`WCAG 2.1 AA axe violations (${contextLabel}):\n${formatted}`);
  }
}

async function run(): Promise<void> {
  const dataDir = mkdtempSync(join(tmpdir(), 'charter-e2e-'));
  const subpathRoot = mkdtempSync(join(tmpdir(), 'charter-e2e-subpath-'));
  const server = await startBuiltStudioCli(dataDir);
  let staticServer: PreloadedStaticServer | null = null;

  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  });

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const workerUrls: string[] = [];
  const playerConsoleErrors: string[] = [];
  const playerPageErrors: string[] = [];
  const playerWorkerUrls: string[] = [];
  let axeAuditsPassed = 0;

  const runAxe = async (targetPage: Page, label: string) => {
    await assertZeroAxeViolations(targetPage, label);
    axeAuditsPassed += 1;
  };

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    });

    // Capture any Content-Security-Policy violation across every page in this context
    await context.addInitScript(() => {
      const storeKey = '__charterCspViolations';
      const win = window as unknown as Record<string, unknown>;
      win[storeKey] = [];
      document.addEventListener('securitypolicyviolation', (ev) => {
        const list = win[storeKey] as Array<Record<string, unknown>>;
        list.push({
          violatedDirective: ev.violatedDirective,
          effectiveDirective: ev.effectiveDirective,
          blockedURI: ev.blockedURI,
          sourceFile: ev.sourceFile,
          lineNumber: ev.lineNumber,
        });
      });
    });

    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    page.on('worker', (worker) => {
      workerUrls.push(worker.url());
    });

    // 1. Load the real Studio served by dist/server/cli.js
    const response = await page.goto(server.url, { waitUntil: 'networkidle' });
    assert.ok(response && response.ok(), `Expected HTTP 200 on ${server.url}`);
    await page.getByRole('heading', { level: 1, name: /Charter Worlds/i }).waitFor({ timeout: 10_000 });
    await page.getByRole('heading', { level: 2, name: /Chapel Entrance/i }).waitFor({ timeout: 10_000 });

    // Wait for Stage WS handshake to settle cleanly
    await page.getByText(/WS Ready/i).waitFor({ timeout: 10_000 });

    // 2. WCAG 2.1 AA audit on initial Studio view
    await runAxe(page, 'initial studio view');

    // 3. Keyboard room node activation in TownGraphPane (Focus + Enter & Space without WalkableStage hijacking Space)
    const naveGraphNode = page.locator('svg .graph-node[role="button"]').filter({ hasText: 'Chapel Nave' });
    await naveGraphNode.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { level: 2, name: /Chapel Nave/i }).waitFor({ timeout: 5_000 });

    const entranceGraphNode = page.locator('svg .graph-node[role="button"]').filter({ hasText: 'Chapel Entrance' });
    await entranceGraphNode.focus();
    await page.keyboard.press('Space');
    await page.getByRole('heading', { level: 2, name: /Chapel Entrance/i }).waitFor({ timeout: 5_000 });
    // Switch back to Chapel Nave for 3DGS splat + Transform + Portal verification
    await naveGraphNode.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { level: 2, name: /Chapel Nave/i }).waitFor({ timeout: 5_000 });

    // Audit remaining inspector tabs (Cast & Rules, Prompt, World) for WCAG 2.1 AA compliance
    await page.getByRole('tab', { name: /Cast & Rules/i }).click();
    await runAxe(page, 'cast & rules tab');
    await page.getByRole('tab', { name: /Prompt/i }).click();
    await runAxe(page, 'prompt tab');
    await page.getByRole('tab', { name: /World/i }).click();
    await runAxe(page, 'world tab');

    // 4. Open Export .cwbundle modal, verify WCAG 2.1 AA + Escape key dismissal
    await page.getByRole('button', { name: 'Export .cwbundle' }).click();
    const exportDialog = page.getByRole('dialog', { name: /Export Portable World Bundle/i });
    await exportDialog.waitFor({ timeout: 5_000 });
    await runAxe(page, 'export bundle modal open');
    await page.keyboard.press('Escape');
    await exportDialog.waitFor({ state: 'detached', timeout: 5_000 });

    // 5. Load real 3DGS .ply sample and prove real Web Worker + #version 300 es WebGL2 rendering
    await page.getByRole('tab', { name: 'Anchors' }).click();
    await runAxe(page, 'anchors tab before splat load');

    const loadSampleBtn = page.getByRole('button', { name: /Load Sample 3DGS/i });
    await loadSampleBtn.click();

    const walkSplatBtn = page.getByRole('button', { name: /3DGS \.ply/i });
    await walkSplatBtn.waitFor({ timeout: 15_000 });
    await walkSplatBtn.click();

    // Verify WebGL2 renderer badge reports LIVE 3DGS + WebGL2 (not fallback 2D or error)
    const webglBadge = page.getByText(/LIVE 3DGS · WebGL2 · .*k splats/i);
    await webglBadge.waitFor({ timeout: 15_000 });
    const webglStatusText = (await webglBadge.textContent()) ?? '';

    // Verify module Web Worker booted under strict CSP worker-src 'self'
    const splatWorkerUrl = workerUrls.find((u) => u.includes('splat-decode.worker'));
    assert.ok(
      splatWorkerUrl,
      `Expected real splat-decode.worker to instantiate; observed workers: ${JSON.stringify(workerUrls)}`,
    );

    // Verify WebGL2 canvas dimensions and zero axe violations while 3DGS stage is active
    const splatCanvasBox = await page.locator('canvas.splat-canvas').boundingBox();
    assert.ok(
      splatCanvasBox && splatCanvasBox.width > 300 && splatCanvasBox.height > 150,
      `Expected visible WebGL2 splat canvas, got ${JSON.stringify(splatCanvasBox)}`,
    );
    await runAxe(page, 'active 3DGS WebGL2 view');

    // 5A. Phase 5A: Exercise non-destructive SplatTransform preset selector + [Auto-Center & Floor]
    const basisSelect = page.locator('#splat-basis-preset');
    await basisSelect.selectOption('opencv-y-down');
    assert.equal(await basisSelect.inputValue(), 'opencv-y-down');
    await basisSelect.selectOption('opengl-y-up');
    assert.equal(await basisSelect.inputValue(), 'opengl-y-up');

    await page.getByRole('button', { name: /Auto-Center & Floor/i }).click();
    await page.getByText(/Centered .* splats · floor snapped to y=0/i).waitFor({ timeout: 10_000 });
    await runAxe(page, 'after SplatTransform Auto-Center & Floor');

    // 5B. Phase 5B: Place 3D Doorway Portal ahead, audit live plaque with axe-core, save, and click through
    const placePortalBtn = page.getByRole('button', { name: 'Place Portal Ahead' }).first();
    await placePortalBtn.waitFor({ timeout: 5_000 });
    await placePortalBtn.click();

    const studioPortalPlaque = page.locator('.portal-plaque:not([hidden])').first();
    await studioPortalPlaque.waitFor({ state: 'visible', timeout: 10_000 });
    await runAxe(page, 'active 3DGS view with live 3D portal plaque');

    // Persist SplatTransform + placed 3D portal to disk before clicking through and exporting
    const saveBtn = page.getByRole('button', { name: /Save Changes/i });
    if (await saveBtn.isEnabled()) {
      await saveBtn.click();
      await page.getByRole('button', { name: /^Saved$/i }).waitFor({ timeout: 10_000 });
    }

    // Click projected 3D doorway plaque and verify smooth transition away from Chapel Nave
    await studioPortalPlaque.click();
    await page.waitForFunction(
      () => {
        const h2 = document.querySelector('h2.stage-room-title');
        return Boolean(h2 && h2.textContent && !/Chapel Nave/i.test(h2.textContent));
      },
      { timeout: 10_000 },
    );
    const studioPortalDestHeading = (await page.locator('h2.stage-room-title').textContent())?.trim() ?? '';
    assert.ok(
      studioPortalDestHeading.length > 0 && !/Chapel Nave/i.test(studioPortalDestHeading),
      `Expected Studio room title to transition from Chapel Nave after portal click, got "${studioPortalDestHeading}"`,
    );

    // 5C-i. Phase 5C: Open Studio Town Audit modal, verify WCAG 2.1 AA + Escape dismissal
    await page.getByRole('button', { name: 'Town Audit' }).click();
    const auditDialog = page.getByRole('dialog', { name: /Town Readiness & License Audit/i });
    await auditDialog.waitFor({ timeout: 5_000 });
    await auditDialog.getByText(/1\/5 Rooms Baked \(3DGS\)/i).waitFor({ timeout: 5_000 });
    await auditDialog.getByText(/1 3D Doorway Portals/i).waitFor({ timeout: 5_000 });
    await runAxe(page, 'town audit modal open');
    await page.keyboard.press('Escape');
    await auditDialog.waitFor({ state: 'detached', timeout: 5_000 });

    // 6. Export real .cwbundle.tgz AND Export Web Player (.zip) from Studio UI
    await page.getByRole('button', { name: 'Export .cwbundle' }).click();
    await exportDialog.waitFor({ timeout: 5_000 });

    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 15_000 }),
      page.getByRole('button', { name: /Download \.cwbundle\.tgz/i }).click(),
    ]);
    const suggestedName = download.suggestedFilename();
    assert.match(suggestedName, /\.cwbundle\.tgz$/);

    const downloadPath = await download.path();
    assert.ok(downloadPath, 'Expected Playwright download path to exist on disk');
    const tgzBytes = readFileSync(downloadPath);
    assert.ok(tgzBytes.byteLength > 100, `Expected non-empty .cwbundle.tgz, got ${tgzBytes.byteLength} bytes`);
    assert.equal(tgzBytes[0], 0x1f, 'Expected gzip magic byte 0x1f');
    assert.equal(tgzBytes[1], 0x8b, 'Expected gzip magic byte 0x8b');

    const tarBytes = gunzipSync(tgzBytes);
    const entryMap = decodeSafeUstar(tarBytes);
    assert.ok(entryMap.has('bundle-manifest.json'), 'Missing bundle-manifest.json in downloaded .cwbundle.tgz');
    assert.ok(entryMap.has('project.charter.json'), 'Missing project.charter.json in downloaded .cwbundle.tgz');

    const manifest = JSON.parse(entryMap.get('bundle-manifest.json')!.toString('utf8')) as {
      schemaVersion: number;
      projectId: string;
      files: Array<{ path: string; sha256: string; byteLength: number }>;
    };
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.projectId, 'chapel-threshold');
    assert.ok(
      manifest.files.some((f) => f.path.endsWith('.ply')),
      'Expected exported bundle manifest to include the uploaded .ply 3DGS splat',
    );
    for (const fileEntry of manifest.files) {
      const content = entryMap.get(fileEntry.path);
      assert.ok(content, `Declared manifest file missing from tar: ${fileEntry.path}`);
      assert.equal(content.byteLength, fileEntry.byteLength, `Size mismatch on ${fileEntry.path}`);
      const actualSha = createHash('sha256').update(content).digest('hex');
      assert.equal(actualSha, fileEntry.sha256, `SHA-256 mismatch on ${fileEntry.path}`);
    }

    // Download Export Web Player (.zip) via Studio UI and verify PKZIP magic + index.html at ZIP root
    await page.getByRole('button', { name: 'Export .cwbundle' }).click();
    await exportDialog.waitFor({ timeout: 5_000 });
    const [playerZipDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 15_000 }),
      page.getByRole('button', { name: /Export Web Player \(\.zip\)/i }).click(),
    ]);
    const playerZipName = playerZipDownload.suggestedFilename();
    assert.match(playerZipName, /-player\.zip$/);
    const playerZipPath = await playerZipDownload.path();
    assert.ok(playerZipPath, 'Expected Web Player .zip download path to exist');
    const playerZipBytes = readFileSync(playerZipPath);
    const playerZipEntries = listZipEntryNames(playerZipBytes);
    assert.ok(playerZipEntries.includes('index.html'), 'Expected index.html at Web Player ZIP root');
    assert.ok(
      playerZipEntries.includes('project.charter.json'),
      'Expected project.charter.json in Web Player ZIP',
    );
    assert.ok(
      playerZipEntries.some((n) => n.startsWith('splats/') && n.endsWith('.ply')),
      'Expected baked .ply splat inside Web Player ZIP',
    );

    // 7. Phase 5C-ii: Export static Web Player via built CLI to non-root subpath /demo-town/ and verify live in Chromium
    const exportedDemoDir = join(subpathRoot, 'demo-town');
    const cliExportRaw = execFileSync(
      process.execPath,
      [CLI_PATH, 'export', 'player', 'chapel-threshold', '--out', exportedDemoDir, '--data-dir', dataDir],
      { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const cliExportReceipt = JSON.parse(cliExportRaw) as { action: string; fileCount: number };
    assert.equal(cliExportReceipt.action, 'export-player');
    assert.ok(cliExportReceipt.fileCount >= 5, 'Expected static player export to write >= 5 files');

    staticServer = await startPreloadedStaticServer(subpathRoot);
    const subpathUrl = `${staticServer.url}/demo-town/index.html`;

    const playerPage = await context.newPage();
    playerPage.on('console', (msg) => {
      if (msg.type() === 'error') {
        playerConsoleErrors.push(msg.text());
      }
    });
    playerPage.on('pageerror', (err) => {
      playerPageErrors.push(err.message);
    });
    playerPage.on('worker', (worker) => {
      playerWorkerUrls.push(worker.url());
    });

    const playerResp = await playerPage.goto(subpathUrl, { waitUntil: 'networkidle' });
    assert.ok(playerResp && playerResp.ok(), `Expected HTTP 200 on ${subpathUrl}`);

    // Boot plaque WCAG 2.1 AA audit
    const enterBtn = playerPage.getByRole('button', { name: /Enter Chapel Threshold/i });
    await enterBtn.waitFor({ timeout: 10_000 });
    await runAxe(playerPage, 'non-root subpath static player boot overlay');

    await enterBtn.click();
    await playerPage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: 5_000 });
    await runAxe(playerPage, 'non-root subpath static player after entering');

    // Walk into baked Chapel Nave via exit bar and prove non-root ./assets/splat-decode.worker + LIVE 3DGS WebGL2
    await playerPage.locator('#exit-bar button', { hasText: /Chapel Nave/i }).first().click();
    await playerPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: 15_000 });
    const playerWebglStatus = (await playerPage.locator('#stage-status').textContent())?.trim() ?? '';

    const subpathWorkerUrl = playerWorkerUrls.find(
      (u) => u.includes('/demo-town/assets/') && u.includes('splat-decode.worker'),
    );
    assert.ok(
      subpathWorkerUrl,
      `Expected relative non-root subpath worker /demo-town/assets/splat-decode.worker-*.js; observed: ${JSON.stringify(playerWorkerUrls)}`,
    );

    // Projected 3D portal plaque visible over WebGL2 canvas in standalone player + WCAG audit
    const playerPortalPlaque = playerPage.locator('.portal-plaque:not([hidden])').first();
    await playerPortalPlaque.waitFor({ state: 'visible', timeout: 10_000 });
    await runAxe(playerPage, 'non-root subpath static player live 3DGS + 3D portal');

    // Click projected 3D portal plaque -> transitions into unbaked room -> verify 2D Anchor Vignette fallback
    await playerPortalPlaque.click();
    await playerPage.locator('#anchor-fallback:not([hidden])').waitFor({ state: 'visible', timeout: 10_000 });
    const fallbackRoomTitle = (await playerPage.locator('#anchor-room-name').textContent())?.trim() ?? '';
    assert.ok(
      fallbackRoomTitle.length > 0 && !/Chapel Nave/i.test(fallbackRoomTitle),
      `Expected 2D fallback room title after portal transition, got "${fallbackRoomTitle}"`,
    );
    await runAxe(playerPage, 'non-root subpath static player 2D anchor fallback room');

    // 8. Verify zero CSP violations, zero console.error, zero uncaught pageerror across BOTH Studio & Static Player
    const cspViolations = await page.evaluate(() => {
      const win = window as unknown as Record<string, unknown>;
      return (win.__charterCspViolations as CspViolationRecord[] | undefined) ?? [];
    });
    const playerCspViolations = await playerPage.evaluate(() => {
      const win = window as unknown as Record<string, unknown>;
      return (win.__charterCspViolations as CspViolationRecord[] | undefined) ?? [];
    });

    assert.deepEqual(
      cspViolations,
      [],
      `Expected 0 Studio CSP securitypolicyviolation events, got: ${JSON.stringify(cspViolations, null, 2)}`,
    );
    assert.deepEqual(
      playerCspViolations,
      [],
      `Expected 0 Static Player CSP securitypolicyviolation events, got: ${JSON.stringify(playerCspViolations, null, 2)}`,
    );
    assert.deepEqual(
      consoleErrors,
      [],
      `Expected 0 Studio console.error messages, got: ${JSON.stringify(consoleErrors, null, 2)}`,
    );
    assert.deepEqual(
      playerConsoleErrors,
      [],
      `Expected 0 Static Player console.error messages, got: ${JSON.stringify(playerConsoleErrors, null, 2)}`,
    );
    assert.deepEqual(
      pageErrors,
      [],
      `Expected 0 Studio uncaught pageerror exceptions, got: ${JSON.stringify(pageErrors, null, 2)}`,
    );
    assert.deepEqual(
      playerPageErrors,
      [],
      `Expected 0 Static Player uncaught pageerror exceptions, got: ${JSON.stringify(playerPageErrors, null, 2)}`,
    );

    console.log(
      JSON.stringify(
        {
          status: 'E2E_BROWSER_SMOKE_OK',
          serverUrl: server.url,
          subpathPlayerUrl: subpathUrl,
          cspViolations: cspViolations.length + playerCspViolations.length,
          consoleErrors: consoleErrors.length + playerConsoleErrors.length,
          pageErrors: pageErrors.length + playerPageErrors.length,
          axeAuditsPassed,
          splatWorkerUrl,
          subpathWorkerUrl,
          webglStatusText: webglStatusText.trim(),
          playerWebglStatus,
          studioPortalDestHeading,
          fallbackRoomTitle,
          bundleFilename: suggestedName,
          bundleBytes: tgzBytes.byteLength,
          bundleManifestFiles: manifest.files.length,
          playerZipName,
          playerZipBytes: playerZipBytes.byteLength,
          playerZipFiles: playerZipEntries.length,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
    if (staticServer) {
      await staticServer.stop();
    }
    await server.stop();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(subpathRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('[e2e] studio-smoke failed:', err);
  process.exit(1);
});
