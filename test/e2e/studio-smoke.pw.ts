// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/e2e/studio-smoke.pw.ts
// Real headless Chromium + @axe-core/playwright E2E smoke test against the built Studio CLI.

import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import AxeBuilder from '@axe-core/playwright';
import { chromium, type Page } from 'playwright';
import { decodeSafeUstar } from '../../src/server/tar-bundle.js';

const REPO_ROOT = process.cwd();
const CLI_PATH = resolve(REPO_ROOT, 'dist/server/cli.js');
const CLIENT_INDEX_PATH = resolve(REPO_ROOT, 'dist/client/index.html');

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

async function startBuiltStudioCli(dataDir: string): Promise<StartedServer> {
  assert.ok(
    existsSync(CLI_PATH) && existsSync(CLIENT_INDEX_PATH),
    'Built artifacts missing (dist/server/cli.js or dist/client/index.html). Run "npm run build" first.',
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
  const server = await startBuiltStudioCli(dataDir);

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

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    });

    // Capture any Content-Security-Policy violation from document load through teardown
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
    await assertZeroAxeViolations(page, 'initial studio view');

    // 3. Keyboard room node activation in TownGraphPane (Focus + Enter & Space without WalkableStage hijacking Space)
    const naveGraphNode = page.locator('svg .graph-node[role="button"]').filter({ hasText: 'Chapel Nave' });
    await naveGraphNode.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { level: 2, name: /Chapel Nave/i }).waitFor({ timeout: 5_000 });

    const entranceGraphNode = page.locator('svg .graph-node[role="button"]').filter({ hasText: 'Chapel Entrance' });
    await entranceGraphNode.focus();
    await page.keyboard.press('Space');
    await page.getByRole('heading', { level: 2, name: /Chapel Entrance/i }).waitFor({ timeout: 5_000 });
    // Switch back to Chapel Nave for 3DGS splat verification
    await naveGraphNode.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { level: 2, name: /Chapel Nave/i }).waitFor({ timeout: 5_000 });

    // Audit remaining inspector tabs (Cast & Rules, Prompt, World) for WCAG 2.1 AA compliance
    await page.getByRole('tab', { name: /Cast & Rules/i }).click();
    await assertZeroAxeViolations(page, 'cast & rules tab');
    await page.getByRole('tab', { name: /Prompt/i }).click();
    await assertZeroAxeViolations(page, 'prompt tab');
    await page.getByRole('tab', { name: /World/i }).click();
    await assertZeroAxeViolations(page, 'world tab');

    // 4. Open Export .cwbundle modal, verify WCAG 2.1 AA + Escape key dismissal
    await page.getByRole('button', { name: 'Export .cwbundle' }).click();
    const exportDialog = page.getByRole('dialog', { name: /Export Portable World Bundle/i });
    await exportDialog.waitFor({ timeout: 5_000 });
    await assertZeroAxeViolations(page, 'export bundle modal open');
    await page.keyboard.press('Escape');
    await exportDialog.waitFor({ state: 'detached', timeout: 5_000 });

    // 5. Load real 3DGS .ply sample and prove real Web Worker + #version 300 es WebGL2 rendering
    await page.getByRole('tab', { name: 'Anchors' }).click();
    await assertZeroAxeViolations(page, 'anchors tab before splat load');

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
    await assertZeroAxeViolations(page, 'active 3DGS WebGL2 view');

    // 6. Export real .cwbundle.tgz from Studio UI and verify gzip magic + tar manifest contents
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

    // 7. Verify zero CSP violations, zero console.error, zero uncaught pageerror across full run
    const cspViolations = await page.evaluate(() => {
      const win = window as unknown as Record<string, unknown>;
      return (win.__charterCspViolations as CspViolationRecord[] | undefined) ?? [];
    });

    assert.deepEqual(
      cspViolations,
      [],
      `Expected 0 CSP securitypolicyviolation events, got: ${JSON.stringify(cspViolations, null, 2)}`,
    );
    assert.deepEqual(
      consoleErrors,
      [],
      `Expected 0 console.error messages, got: ${JSON.stringify(consoleErrors, null, 2)}`,
    );
    assert.deepEqual(
      pageErrors,
      [],
      `Expected 0 uncaught pageerror exceptions, got: ${JSON.stringify(pageErrors, null, 2)}`,
    );

    console.log(
      JSON.stringify(
        {
          status: 'E2E_BROWSER_SMOKE_OK',
          serverUrl: server.url,
          cspViolations: cspViolations.length,
          consoleErrors: consoleErrors.length,
          pageErrors: pageErrors.length,
          axeAuditsPassed: 7,
          splatWorkerUrl,
          webglStatusText: webglStatusText.trim(),
          bundleFilename: suggestedName,
          bundleBytes: tgzBytes.byteLength,
          bundleManifestFiles: manifest.files.length,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
    await server.stop();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('[e2e] studio-smoke failed:', err);
  process.exit(1);
});
