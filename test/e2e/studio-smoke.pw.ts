// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/e2e/studio-smoke.pw.ts
// Real headless Chromium + @axe-core/playwright E2E smoke test against the built Studio CLI,
// Phase 5A SplatTransform, Phase 5B 3D Doorway Portals, Phase 5C Town Audit + Web Player .zip,
// and Phase 6 interactive 3-room MIT demo (`init --demo` -> `export player --commercial-only`)
// mounted on non-root HTTP subpaths (/demo-town/index.html and /charter-worlds/demo/index.html).

import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, relative, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import AxeBuilder from '@axe-core/playwright';
import { chromium, firefox, webkit, type Browser, type Locator, type Page } from 'playwright';
import sharp from 'sharp';
import { ProjectStore } from '../../src/server/project-store.js';
import { decodeSafeUstar } from '../../src/server/tar-bundle.js';
import { synthesizeDeterministicSpeechWav } from '../../src/server/voice-audio.js';
import { CharterRpgSession } from '../../src/shared/rpg-session.js';
import { decodeClipboardSaveCode } from '../../src/shared/snapshot-codec.js';

type BrowserEngine = 'chromium' | 'firefox' | 'webkit';

function parseBrowserArg(argv: readonly string[]): BrowserEngine {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    let raw: string | undefined;
    if (arg === '--browser') {
      raw = argv[i + 1];
    } else if (arg.startsWith('--browser=')) {
      raw = arg.slice('--browser='.length);
    }
    if (raw !== undefined) {
      if (raw === 'chromium' || raw === 'firefox' || raw === 'webkit') {
        return raw;
      }
      throw new Error(`Unsupported --browser "${raw}" (expected chromium, firefox, or webkit)`);
    }
  }
  return 'chromium';
}

async function launchBrowserEngine(engine: BrowserEngine): Promise<Browser> {
  if (engine === 'firefox') {
    // On Linux CI, native Firefox headless disables GLX/WebGL2; running under Xvfb (DISPLAY set)
    // with headless: false + Mesa llvmpipe exercises real Firefox WebGL2 #version 300 es shaders.
    const useLinuxXvfb = process.platform === 'linux' && Boolean(process.env.DISPLAY);
    return firefox.launch({
      headless: !useLinuxXvfb,
      firefoxUserPrefs: {
        'webgl.force-enabled': true,
        'webgl.disabled': false,
        'webgl.enable-webgl2': true,
        'gfx.webrender.software': true,
        'gfx.webrender.software.webgl': true,
      },
    });
  }
  if (engine === 'webkit') {
    // On Linux CI under Xvfb (DISPLAY set), launch headed with Mesa llvmpipe software WebGL2;
    // on macOS (or when DISPLAY is unset), continue launching headlessly.
    const useLinuxXvfb = process.platform === 'linux' && Boolean(process.env.DISPLAY);
    return webkit.launch({ headless: !useLinuxXvfb });
  }
  return chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--disable-gpu-vsync',
    ],
  });
}

const REPO_ROOT = process.cwd();
const CLI_PATH = resolve(REPO_ROOT, 'dist/server/cli.js');
const CLIENT_INDEX_PATH = resolve(REPO_ROOT, 'dist/client/index.html');
const PLAYER_INDEX_PATH = resolve(REPO_ROOT, 'dist/player/index.html');

const SITE_DIST_DIR = resolve(REPO_ROOT, 'site/dist');

const STATIC_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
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
async function startPreloadedStaticServer(
  rootDir: string,
  mountPrefix = '',
): Promise<PreloadedStaticServer> {
  const normalizedPrefix = mountPrefix
    ? '/' + mountPrefix.replace(/^\/+|\/+$/g, '')
    : '';
  const assetMap = new Map<string, { body: Buffer; mime: string }>();
  const stack: string[] = [rootDir];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        const relPosix = normalizedPrefix + '/' + relative(rootDir, full).replace(/\\/g, '/');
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
      'Access-Control-Allow-Origin': '*',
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

async function assertWebglCanvasNonBlank(
  page: Page,
  label: string,
  canvasSelector = 'canvas.splat-canvas, canvas#splat-canvas',
): Promise<{ meanLuma: number; stdDevLuma: number; nonBgFraction: number }> {
  const canvas = page.locator(canvasSelector).first();
  const box = await canvas.boundingBox();
  assert.ok(
    box && box.width > 100 && box.height > 100,
    `Expected visible WebGL2 canvas for ${label}, got ${JSON.stringify(box)}`,
  );

  // Capture the rendered WebGL2 drawing buffer directly inside the post-render rAF turn.
  // Avoids Playwright WebKit WKPage.shouldToggleStyleSheetToSyncAnimations injecting an inline
  // <style>body {}</style> tag that trips our strict zero-unsafe-inline style-src 'self' CSP.
  const pngBase64 = await canvas.evaluate(
    (el) =>
      new Promise<string>((resolveRaf, rejectRaf) => {
        if (!(el instanceof HTMLCanvasElement)) {
          rejectRaf(new Error('Expected HTMLCanvasElement'));
          return;
        }
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            try {
              const url = el.toDataURL('image/png');
              const comma = url.indexOf(',');
              resolveRaf(comma >= 0 ? url.slice(comma + 1) : '');
            } catch (err) {
              rejectRaf(err);
            }
          });
        });
      }),
  );
  assert.ok(pngBase64.length > 64, `Expected non-empty WebGL2 PNG data URL for ${label}`);
  const shotBuf = Buffer.from(pngBase64, 'base64');
  const { data, info } = await sharp(shotBuf)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pixelCount = info.width * info.height;
  assert.ok(pixelCount > 0, `Expected non-empty screenshot pixels for ${label}`);

  const corner = (x: number, y: number): [number, number, number] => {
    const idx = (y * info.width + x) * 4;
    return [data[idx] ?? 0, data[idx + 1] ?? 0, data[idx + 2] ?? 0];
  };
  const corners = [
    corner(0, 0),
    corner(info.width - 1, 0),
    corner(0, info.height - 1),
    corner(info.width - 1, info.height - 1),
  ];
  const bgR = (corners[0]![0] + corners[1]![0] + corners[2]![0] + corners[3]![0]) / 4;
  const bgG = (corners[0]![1] + corners[1]![1] + corners[2]![1] + corners[3]![1]) / 4;
  const bgB = (corners[0]![2] + corners[1]![2] + corners[2]![2] + corners[3]![2]) / 4;

  let sumLuma = 0;
  let sumSqLuma = 0;
  let nonBgPixels = 0;
  const lumaBuckets = new Set<number>();

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sumLuma += luma;
    sumSqLuma += luma * luma;
    lumaBuckets.add(Math.round(luma / 4));
    if (Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB) > 12) {
      nonBgPixels += 1;
    }
  }

  const meanLuma = sumLuma / pixelCount;
  const variance = Math.max(0, sumSqLuma / pixelCount - meanLuma * meanLuma);
  const stdDevLuma = Math.sqrt(variance);
  const nonBgFraction = nonBgPixels / pixelCount;

  assert.ok(
    stdDevLuma >= 1.5,
    `Expected non-uniform rendered WebGL2 canvas variance for ${label}, got stdDevLuma=${stdDevLuma.toFixed(2)} (meanLuma=${meanLuma.toFixed(2)})`,
  );
  assert.ok(
    lumaBuckets.size >= 4,
    `Expected >= 4 distinct luminance buckets on WebGL2 canvas for ${label}, got ${lumaBuckets.size}`,
  );
  assert.ok(
    nonBgFraction >= 0.01,
    `Expected >= 1% non-background painted splat pixels for ${label}, got ${(nonBgFraction * 100).toFixed(2)}%`,
  );

  return { meanLuma, stdDevLuma, nonBgFraction };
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
    let settled = false;

    const cleanup = () => {
      clearTimeout(timeout);
      child.stdout?.off('data', onData);
      child.stderr?.off('data', onStderr);
      child.off('error', onError);
      child.off('exit', onExit);
    };

    const onData = (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      const match = stdout.match(/listening at (http:\/\/127\.0\.0\.1:\d+)/i);
      if (match?.[1] && !settled) {
        settled = true;
        cleanup();
        child.stdout?.resume();
        child.stderr?.resume();
        resolveUrl(match[1]);
      }
    };

    const onStderr = (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    };

    const onError = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectUrl(err);
    };

    const onExit = (code: number | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectUrl(new Error(`Studio CLI exited prematurely with code ${String(code)}.\nstderr:\n${stderr}`));
    };

    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      if (child.exitCode === null && !child.killed) {
        const killFallback = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
        }, 2_000);
        killFallback.unref?.();
        child.once('exit', () => clearTimeout(killFallback));
        try {
          child.kill('SIGTERM');
        } catch {
          clearTimeout(killFallback);
        }
      }
      rejectUrl(new Error(`Timed out waiting for Studio CLI to bind.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, 15_000);

    child.stdout?.on('data', onData);
    child.stderr?.on('data', onStderr);
    child.once('error', onError);
    child.once('exit', onExit);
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
  // setLegacyMode(true) runs axe.run() directly inside `page` (all audited pages are single-frame)
  // instead of opening/closing a transient about:blank tab on every audit that steals modal focus.
  const results = await new AxeBuilder({ page })
    .setLegacyMode(true)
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

async function assertNoHorizontalOverflow(page: Page, contextLabel: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(
    metrics.scrollWidth <= metrics.innerWidth + 1,
    `Horizontal overflow detected (${contextLabel}): scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
  );
}

async function assertReducedMotionCollapsed(page: Page, contextLabel: string): Promise<void> {
  const offenders = await page.evaluate(() => {
    const results: Array<{
      tag: string;
      cls: string;
      transitionDuration: string;
      animationDuration: string;
    }> = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('*'))) {
      const style = getComputedStyle(el);
      let td = 0;
      for (const part of style.transitionDuration.split(',')) {
        const trimmed = part.trim();
        if (trimmed.endsWith('ms')) {
          const n = Number.parseFloat(trimmed.slice(0, -2));
          if (Number.isFinite(n)) td = Math.max(td, n / 1000);
        } else if (trimmed.endsWith('s')) {
          const n = Number.parseFloat(trimmed.slice(0, -1));
          if (Number.isFinite(n)) td = Math.max(td, n);
        }
      }
      let ad = 0;
      for (const part of style.animationDuration.split(',')) {
        const trimmed = part.trim();
        if (trimmed.endsWith('ms')) {
          const n = Number.parseFloat(trimmed.slice(0, -2));
          if (Number.isFinite(n)) ad = Math.max(ad, n / 1000);
        } else if (trimmed.endsWith('s')) {
          const n = Number.parseFloat(trimmed.slice(0, -1));
          if (Number.isFinite(n)) ad = Math.max(ad, n);
        }
      }
      if (td > 0.011 || ad > 0.011) {
        results.push({
          tag: el.tagName.toLowerCase(),
          cls: typeof el.className === 'string' ? el.className.slice(0, 80) : '',
          transitionDuration: style.transitionDuration,
          animationDuration: style.animationDuration,
        });
        if (results.length >= 10) break;
      }
    }
    return results;
  });
  assert.deepEqual(
    offenders,
    [],
    `Expected transition/animation durations <= 0.01s under prefers-reduced-motion: reduce (${contextLabel}), found: ${JSON.stringify(offenders)}`,
  );
}

async function panAndClickMobile3dPin(page: Page, pinSelector: string): Promise<void> {
  const pin = page.locator(pinSelector).first();
  await pin.waitFor({ state: 'attached', timeout: 10_000 });
  for (let step = 0; step < 6; step++) {
    const probe = await page.evaluate((sel) => {
      const target = document.querySelector<HTMLElement>(sel);
      const canvas = document.getElementById('splat-canvas');
      if (!target || !canvas) return { unobstructed: false, dy: -45 };
      if (!target.hidden) {
        const r = target.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const inBounds =
          r.width > 4 &&
          r.height > 4 &&
          cx >= 8 &&
          cy >= 8 &&
          cx <= window.innerWidth - 8 &&
          cy <= window.innerHeight - 8;
        if (inBounds) {
          const hit = document.elementFromPoint(cx, cy);
          if (hit && (hit === target || target.contains(hit))) {
            return { unobstructed: true, dy: 0 };
          }
        }
      }
      // Dispatch real PointerEvent drag directly on #splat-canvas (works on Chromium, Firefox, and WebKit isMobile)
      // Negative dy pitches camera slightly down so floor/altar pins rise above bottom-left #touch-pad;
      // 6 steps * (-85 * 0.0045 = 22 deg) = 132 deg total sweep without wrapping 360 deg.
      const cr = canvas.getBoundingClientRect();
      const x0 = Math.round(cr.left + cr.width * 0.72);
      const y0 = Math.round(cr.top + cr.height * 0.36);
      canvas.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerId: 7,
          pointerType: 'touch',
          clientX: x0,
          clientY: y0,
        }),
      );
      canvas.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          pointerId: 7,
          pointerType: 'touch',
          clientX: x0 - 85,
          clientY: y0 - 40,
        }),
      );
      canvas.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          pointerId: 7,
          pointerType: 'touch',
          clientX: x0 - 85,
          clientY: y0 - 40,
        }),
      );
      return { unobstructed: false, dy: -40 };
    }, pinSelector);
    if (probe.unobstructed) break;
    await page.evaluate(
      () =>
        new Promise<void>((r) => {
          requestAnimationFrame(() => requestAnimationFrame(() => r()));
        }),
    );
  }
  await pin.click();
}

async function assertDialogFocusTrap(
  page: Page,
  dialogLocator: Locator,
  label: string,
): Promise<void> {
  await dialogLocator.waitFor({ state: 'visible', timeout: 5_000 });
  const focusableSelector =
    'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';
  const initiallyInside = await dialogLocator.evaluate((el) =>
    el.contains(document.activeElement),
  );
  if (!initiallyInside) {
    const firstFocusable = dialogLocator.locator(focusableSelector).first();
    if ((await firstFocusable.count()) > 0) {
      await firstFocusable.focus();
    }
  }
  const focusableCount = await dialogLocator.evaluate(
    (el, sel) =>
      Array.from(el.querySelectorAll<HTMLElement>(sel)).filter(
        (node) => !node.hidden && !node.closest('[hidden]'),
      ).length,
    focusableSelector,
  );
  const steps = Math.max(2, Math.min(focusableCount + 1, 10));
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press('Tab');
    const inside = await dialogLocator.evaluate((el) => el.contains(document.activeElement));
    assert.equal(inside, true, `Focus escaped dialog (${label}) on Tab step ${i + 1}`);
  }
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press('Shift+Tab');
    const inside = await dialogLocator.evaluate((el) => el.contains(document.activeElement));
    assert.equal(inside, true, `Focus escaped dialog (${label}) on Shift+Tab step ${i + 1}`);
  }
}

async function assertDialogFocusTrapAndRestore(
  page: Page,
  dialogLocator: Locator,
  openerLocator: Locator | null,
  label: string,
  options?: { restoreCheck?: boolean },
): Promise<void> {
  await assertDialogFocusTrap(page, dialogLocator, label);
  await page.keyboard.press('Escape');
  await dialogLocator.waitFor({ state: 'hidden', timeout: 5_000 });
  if (options?.restoreCheck !== false && openerLocator) {
    const openerHandle = await openerLocator.elementHandle();
    const restored = await page.evaluate(
      (target) => target === document.activeElement,
      openerHandle,
    );
    await openerHandle?.dispose();
    assert.equal(
      restored,
      true,
      `Focus did not restore to opener trigger after Escape dismissal (${label})`,
    );
  }
}

async function run(): Promise<void> {
  const browserEngine = parseBrowserArg(process.argv.slice(2));
  const dataDir = mkdtempSync(join(tmpdir(), 'charter-e2e-'));
  const voicedDataDir = mkdtempSync(join(tmpdir(), 'charter-e2e-voiced-'));
  const subpathRoot = mkdtempSync(join(tmpdir(), 'charter-e2e-subpath-'));
  const demoInitDir = mkdtempSync(join(tmpdir(), 'charter-e2e-demo-init-'));
  const livingDemoInitDir = mkdtempSync(join(tmpdir(), 'charter-e2e-living-demo-init-'));
  const enginePacksRoot = mkdtempSync(join(tmpdir(), 'charter-e2e-engine-packs-'));
  const server = await startBuiltStudioCli(dataDir);
  let staticServer: PreloadedStaticServer | null = null;
  let siteServer: PreloadedStaticServer | null = null;
  let handbookDualThemeAuditsPassed = 0;

  // Hard size budget assertion on dist/player main JS (PR 11C ceiling <= 27,500 B gz9)
  const playerAssetsDir = resolve(REPO_ROOT, 'dist/player/assets');
  const playerMainJs = readdirSync(playerAssetsDir).find(
    (f) => f.startsWith('index-') && f.endsWith('.js'),
  );
  assert.ok(playerMainJs, 'Expected built dist/player/assets/index-*.js');
  const playerMainRawBytes = readFileSync(join(playerAssetsDir, playerMainJs));
  const playerBundleGzipBytes = gzipSync(playerMainRawBytes, { level: 9 }).byteLength;
  assert.ok(
    playerBundleGzipBytes <= 27_500,
    `Player main JS gzip (${playerBundleGzipBytes} B) exceeded 27,500 B PR 11C ceiling`,
  );

  const browser = await launchBrowserEngine(browserEngine);

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const workerUrls: string[] = [];
  const playerConsoleErrors: string[] = [];
  const playerPageErrors: string[] = [];
  const playerWorkerUrls: string[] = [];
  const demoConsoleErrors: string[] = [];
  const demoPageErrors: string[] = [];
  const demoWorkerUrls: string[] = [];
  let axeAuditsPassed = 0;
  let stageDOverflowChecksPassed = 0;
  let stageDFocusTrapsVerified = 0;

  const runAxe = async (targetPage: Page, label: string) => {
    await assertZeroAxeViolations(targetPage, label);
    axeAuditsPassed += 1;
  };
  const checkOverflow = async (targetPage: Page, label: string) => {
    await assertNoHorizontalOverflow(targetPage, label);
    stageDOverflowChecksPassed += 1;
  };

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    });

    // Capture any Content-Security-Policy violation + real browser WebAudio decodeAudioData count
    await context.addInitScript(() => {
      const storeKey = '__charterCspViolations';
      const win = window as unknown as Record<string, unknown>;
      win[storeKey] = [];
      win.__charterDecodedVoices = 0;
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
      const proto = window.AudioContext?.prototype;
      if (proto && typeof proto.decodeAudioData === 'function') {
        const origDecode = proto.decodeAudioData;
        proto.decodeAudioData = function (
          this: AudioContext,
          buf: ArrayBuffer,
          ok?: DecodeSuccessCallback,
          err?: DecodeErrorCallback,
        ) {
          const p = origDecode.call(this, buf, ok, err);
          if (p && typeof p.then === 'function') {
            p.then(() => {
              win.__charterDecodedVoices = Number(win.__charterDecodedVoices ?? 0) + 1;
            }).catch(() => {});
          }
          return p;
        } as typeof proto.decodeAudioData;
      }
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

    // 2. WCAG 2.1 AA audit on initial Studio view + Stage D overflow checks (1440x900 and 1024x768)
    await runAxe(page, 'initial studio view');
    await checkOverflow(page, 'Studio initial view 1440x900');

    await page.setViewportSize({ width: 1024, height: 768 });
    await checkOverflow(page, 'Studio Anchors tab 1024x768');
    await page.getByRole('tab', { name: /Cast & Rules/i }).click();
    await checkOverflow(page, 'Studio Cast & Rules tab 1024x768');
    await page.getByRole('tab', { name: /Prompt/i }).click();
    await checkOverflow(page, 'Studio Prompt tab 1024x768');
    await page.getByRole('tab', { name: /World/i }).click();
    await checkOverflow(page, 'Studio World tab 1024x768');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('tab', { name: 'Anchors' }).click();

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

    // 4. Open Export .cwbundle modal, verify WCAG 2.1 AA + Tab/Shift+Tab trap + Escape focus restore
    const exportBtn = page.getByRole('button', { name: 'Export .cwbundle' });
    await exportBtn.click();
    const exportDialog = page.getByRole('dialog', { name: /Export Portable World Bundle/i });
    await exportDialog.waitFor({ timeout: 5_000 });
    await runAxe(page, 'export bundle modal open');
    await assertDialogFocusTrapAndRestore(page, exportDialog, exportBtn, 'Studio Export .cwbundle modal');
    stageDFocusTrapsVerified += 1;

    // 5. Load real 3DGS .ply sample and prove real Web Worker + #version 300 es WebGL2 rendering
    await page.getByRole('tab', { name: 'Anchors' }).click();
    await runAxe(page, 'anchors tab before splat load');

    const loadSampleBtn = page.getByRole('button', { name: /Load Sample 3DGS/i });
    await loadSampleBtn.click();

    const walkSplatBtn = page.getByRole('button', { name: /3DGS \.ply/i });
    await walkSplatBtn.waitFor({ timeout: 15_000 });
    await walkSplatBtn.click();

    // Verify WebGL2 renderer badge reports LIVE 3DGS + WebGL2 (never Canvas2D fallback on any engine!)
    const webglBadge = page.getByText(/LIVE 3DGS · WebGL2 · .*k splats/i);
    await webglBadge.waitFor({ timeout: 20_000 });
    const webglStatusText = (await webglBadge.textContent()) ?? '';
    const hasActiveWebgl2 = await page.evaluate(() => {
      const c = document.querySelector('canvas.splat-canvas') as HTMLCanvasElement | null;
      return (
        typeof WebGL2RenderingContext !== 'undefined' &&
        Boolean(c && c.getContext('webgl2') instanceof WebGL2RenderingContext)
      );
    });
    assert.equal(hasActiveWebgl2, true, `Expected active WebGL2RenderingContext in ${browserEngine}`);

    // Verify module Web Worker booted under strict CSP worker-src 'self' (Playwright worker event is Chromium-reliable)
    const splatWorkerUrl = workerUrls.find((u) => u.includes('splat-decode.worker')) ?? null;
    if (browserEngine === 'chromium') {
      assert.ok(
        splatWorkerUrl,
        `Expected real splat-decode.worker to instantiate; observed workers: ${JSON.stringify(workerUrls)}`,
      );
    }

    // Verify WebGL2 canvas dimensions, non-blank rendered pixels, and zero axe violations while 3DGS stage is active
    const splatCanvasBox = await page.locator('canvas.splat-canvas').boundingBox();
    assert.ok(
      splatCanvasBox && splatCanvasBox.width > 300 && splatCanvasBox.height > 150,
      `Expected visible WebGL2 splat canvas, got ${JSON.stringify(splatCanvasBox)}`,
    );
    await assertWebglCanvasNonBlank(page, `Studio 3DGS WebGL2 canvas (${browserEngine})`);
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

    // 5A-ii. Phase 7B: Exercise Atmosphere & Grading + World-Space AABB Crop Box controls & axe audit
    const cropCheckbox = page.locator('#splat-crop-enabled');
    await cropCheckbox.check();
    await page.locator('#splat-crop-min-x').waitFor({ state: 'visible', timeout: 5_000 });
    await page.locator('#splat-atm-fog-density').fill('0.05');
    await runAxe(page, 'after enabling AABB Crop Box and shader fog');
    await page.getByRole('button', { name: /^Clear Crop$/i }).click();
    await page.getByRole('button', { name: /^Reset Mood$/i }).click();

    // 5A-iii. Phase 7A: Compute 10 cm 2.5D WalkGrid bounds in Studio WalkGridPanel & verify .collision.glb button + axe audit
    await page.getByRole('button', { name: /Compute Walkable Bounds/i }).click();
    await page.getByText(/Extracted .* walkable floor/i).waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: /Download \.collision\.glb/i }).waitFor({ state: 'visible', timeout: 5_000 });
    await runAxe(page, 'after computing WalkGrid bounds in Studio');

    // 5A-iv. Phase 8B: Import camera poses -> Front-Hemisphere envelope + Spawn at Camera 0 / Centroid + yaw cone lock + WalkGrid re-extract
    const poseFileInput = page.locator('input[aria-label*="Import COLMAP"]');
    const syntheticCaptureJson = Buffer.from(
      JSON.stringify({
        coordSystem: 'rub',
        alreadyWorldSpace: true,
        poses: [
          { name: 'frame_0002.png', position: [-0.2, 1.65, 0.2], yawDeg: -10 },
          { name: 'frame_0000.png', position: [0, 1.65, 2.0], yawDeg: 0 },
          { name: 'frame_0001.png', position: [0.25, 1.65, 1.0], yawDeg: 12 },
        ],
      }),
      'utf8',
    );
    await poseFileInput.setInputFiles({
      name: 'capture.json',
      mimeType: 'application/json',
      buffer: syntheticCaptureJson,
    });
    await page.getByText(/Front-Hemisphere \(±55°\)/i).waitFor({ timeout: 10_000 });
    await page.getByText(/Transform \/ Crop Changed:/i).waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByRole('button', { name: /Spawn at Room Centroid/i }).click();
    await page.getByText(/Spawn set to Room Centroid/i).waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: /Spawn at Camera 0/i }).click();
    await page.getByText(/Spawn set to Camera 0/i).waitFor({ timeout: 10_000 });
    const yawLockCheckbox = page.getByLabel(/Lock yaw to capture cone/i);
    assert.equal(await yawLockCheckbox.isChecked(), true);
    await yawLockCheckbox.uncheck();
    assert.equal(await yawLockCheckbox.isChecked(), false);
    await yawLockCheckbox.check();
    assert.equal(await yawLockCheckbox.isChecked(), true);
    await page.getByRole('button', { name: /Compute Walkable Bounds/i }).click();
    await page.getByText(/Transform \/ Crop Changed:/i).waitFor({ state: 'detached', timeout: 15_000 });
    await page.getByText(/Extracted .* walkable floor/i).waitFor({ timeout: 10_000 });
    await runAxe(page, 'after COLMAP pose import & front-hemisphere capture envelope');

    // 5B. Phase 5B: Place 3D Doorway Portal ahead, audit live plaque with axe-core, save, and click through
    const placePortalBtn = page.getByRole('button', { name: 'Place Portal Ahead' }).first();
    await placePortalBtn.waitFor({ state: 'visible', timeout: 15_000 });
    await placePortalBtn.click();

    const studioPortalPlaque = page.locator('.portal-plaque:not([hidden])').first();
    await studioPortalPlaque.waitFor({ state: 'visible', timeout: 10_000 });
    await runAxe(page, 'active 3DGS view with live 3D portal plaque');

    // 5B-ii. Phase 10D: Place Character Ahead (floor-snapped) + Upload dilated <= 128 KiB WebP Sprite + Dialogue Editor
    const placeCharBtn = page.getByRole('button', { name: 'Place Character Ahead' }).first();
    await placeCharBtn.waitFor({ state: 'visible', timeout: 10_000 });
    await placeCharBtn.click();
    await page.getByText(/1\/1 placed in 3D/i).waitFor({ timeout: 5_000 });
    // Offset Brother Aldric slightly to +1.1 m X so his standee stands clear of the doorway portal plaque
    await page.locator('#occ-x-brother-aldric').fill('1.1');
    await runAxe(page, 'after placing 3D character ahead');

    // Upload a non-multiple-of-8 width 8-direction turnaround strip (515x96) for Brother Aldric
    await page.locator('#occ-sprite-kind-brother-aldric').selectOption('turnaround-8dir');
    const standeeWidth = 515;
    const standeeHeight = 96;
    const standeeRgba = Buffer.alloc(standeeWidth * standeeHeight * 4, 0);
    const approxCellW = standeeWidth / 8;
    for (let dir = 0; dir < 8; dir++) {
      const xStart = Math.floor(dir * approxCellW + approxCellW * 0.25);
      const xEnd = Math.floor(dir * approxCellW + approxCellW * 0.75);
      for (let y = 12; y < 84; y++) {
        for (let x = xStart; x < xEnd; x++) {
          const i = (y * standeeWidth + x) * 4;
          standeeRgba[i] = 175 + dir * 8;
          standeeRgba[i + 1] = 148;
          standeeRgba[i + 2] = 74 + (dir % 3) * 20;
          standeeRgba[i + 3] = 255;
        }
      }
    }
    const standeePngBuf = await sharp(standeeRgba, {
      raw: { width: standeeWidth, height: standeeHeight, channels: 4 },
    })
      .png()
      .toBuffer();
    const spriteFileInput = page.locator('input[aria-label*="Upload standee sprite image"]').first();
    const [standeeSpriteUploadResp] = await Promise.all([
      page.waitForResponse(
        (resp) =>
          resp.request().method() === 'POST' &&
          resp.url().includes('/occupants/') &&
          resp.url().includes('/sprite'),
        { timeout: 15_000 },
      ),
      spriteFileInput.setInputFiles({
        name: 'brother-aldric-8dir.png',
        mimeType: 'image/png',
        buffer: standeePngBuf,
      }),
    ]);
    assert.equal(
      standeeSpriteUploadResp.status(),
      200,
      `Expected HTTP 200 from occupant standee sprite upload, got ${standeeSpriteUploadResp.status()}`,
    );
    await page.waitForFunction(
      () => {
        const img = document.querySelector<HTMLImageElement>('img[alt*="standee sprite"]');
        if (!img) return false;
        const rect = img.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      },
      undefined,
      { polling: 100, timeout: 15_000 },
    );
    await page.locator('img[alt*="standee sprite"]').first().waitFor({ state: 'visible', timeout: 10_000 });
    await runAxe(page, 'after uploading 8-dir WebP standee sprite');

    // Open Cast & Rules tab -> create & bind a dialogue in DialogueAuthoringPanel -> PR 11D Items/Quests/Barter/Voice authoring
    await page.getByRole('tab', { name: /Cast & Rules/i }).click();
    await page.getByLabel('New dialogue name or ID').fill('aldric-oath');
    await page.getByRole('button', { name: '+ Dialogue' }).click();
    await page.getByText(/Node greet/i).waitFor({ timeout: 5_000 });
    await page.locator('#occ-cast-dlg-brother-aldric').selectOption('aldric-oath');

    // PR 11D: Author an RPG item (Silver Coin, Start in Bag) & a multi-stage quest (Relight the Nave) in ItemsAndQuestsPanel
    await page.getByLabel('New RPG item name').fill('Silver Coin');
    await page.getByRole('button', { name: '+ Item' }).click();
    await page.getByLabel('New RPG item name').fill('Reliquary Token');
    await page.getByRole('button', { name: '+ Item' }).click();
    await page.locator('#item-start-silver-coin').check();
    await page.getByLabel('New quest name').fill('Relight the Nave');
    await page.getByRole('button', { name: '+ Quest' }).click();
    await page.getByText(/Stage #1/i).waitFor({ timeout: 5_000 });
    await page.locator('#qs-ev-relight-the-nave-stage-1').selectOption('zone-entered');
    await page.locator('#qs-room-relight-the-nave-stage-1').selectOption('chapel-nave');

    // PR 11D: Configure Merchant Barter Swap + upload pre-baked .wav voice stem on greet node in DialogueAuthoringPanel
    await page.getByLabel('Merchant Barter Swap').first().check();
    await page.getByRole('button', { name: /Copy bake-voices CLI/i }).waitFor({ timeout: 5_000 });
    const studioVoiceWavBuf = synthesizeDeterministicSpeechWav(
      'Mind your step along the stones.',
      'af_heart',
      1.0,
      16_000,
    );
    await page.locator('input[aria-label="Upload pre-baked voice audio for node greet"]').setInputFiles({
      name: 'aldric-greet.wav',
      mimeType: 'audio/wav',
      buffer: studioVoiceWavBuf,
    });
    await page.getByRole('button', { name: /Preview voice stem for greet/i }).waitFor({
      state: 'visible',
      timeout: 10_000,
    });
    await runAxe(page, 'PR 11D dialogue, barter, voice, items & quests authoring panels');

    // PR 12C: Author 5-slot equipment (zero dead grantedTags/grantedVerbs), attitude/encounter dialogue gates,
    // character combat stats, and verify Studio Audit Phase 12 diagnostics click-to-focus navigation + axe-core
    await page.getByLabel('New RPG item name').fill('Warden Blade');
    await page.getByRole('button', { name: '+ Item' }).click();
    await page.locator('#item-equip-toggle-warden-blade').check();
    await page.locator('#item-eq-slot-warden-blade').selectOption('weapon');
    await page.locator('#item-eq-rarity-warden-blade').selectOption('relic');
    await page.locator('#item-eq-might-warden-blade').fill('3');
    await page.locator('#item-eq-maxhp-warden-blade').fill('4');
    await page.locator('#item-eq-reqtags-warden-blade').fill('impossible_oath_tag');
    assert.equal(
      await page
        .locator('[id*="granted"], [aria-label*="grantedTags" i], [aria-label*="grantedVerbs" i]')
        .count(),
      0,
      'ItemsAndQuestsPanel must not expose dead grantedTags/grantedVerbs inputs',
    );

    // Configure Phase 12 attitude condition + adjust-attitude + start-encounter + pacify-hostile on greet choice 1
    await page.getByLabel('Choice 1 condition type on greet').selectOption('min-trust');
    await page.getByLabel('Choice 1 attitude threshold on greet').fill('0.95');
    await page.getByLabel('Adjust Attitude').first().check();
    await page.getByLabel('Start Encounter').first().check();
    await page.getByLabel('Pacify Hostile').first().check();

    // Configure Brother Aldric combat/cognition metadata on Cast & Rules
    await page.locator('#cast-faction-brother-aldric').fill('chapel-order');
    await page.locator('#cast-hp-brother-aldric').fill('16');
    assert.equal(await page.locator('#cast-ai-brother-aldric').inputValue(), 'follower');
    await runAxe(page, 'PR 12C Studio encounter, attitude & 5-slot equipment authoring panels');

    // Open Town Audit modal -> verify Phase 12 diagnostics surface with accessible click-to-focus navigation
    await page.getByRole('button', { name: 'Town Audit' }).click();
    const pr12cAuditDialog = page.getByRole('dialog', { name: /Town Readiness & License Audit/i });
    await pr12cAuditDialog.waitFor({ timeout: 15_000 });
    await pr12cAuditDialog.getByText(/UNREACHABLE_EQUIPMENT_REQUIREMENT/i).waitFor({ timeout: 15_000 });
    await pr12cAuditDialog.getByText(/UNREACHABLE_ATTITUDE_GATE/i).waitFor({ timeout: 15_000 });
    await runAxe(page, 'PR 12C town audit modal with Phase 12 diagnostics and Focus buttons');

    // Click-to-focus UNREACHABLE_EQUIPMENT_REQUIREMENT -> closes modal & highlights #item-card-warden-blade
    await pr12cAuditDialog.getByRole('button', { name: /Focus Item warden-blade/i }).click();
    await pr12cAuditDialog.waitFor({ state: 'detached', timeout: 15_000 });
    await page.locator('#item-card-warden-blade.audit-focus-highlight').waitFor({
      state: 'visible',
      timeout: 15_000,
    });

    // Re-open Town Audit -> click-to-focus UNREACHABLE_ATTITUDE_GATE -> highlights #dlg-node-card-aldric-oath-greet
    await page.getByRole('button', { name: 'Town Audit' }).click();
    await pr12cAuditDialog.waitFor({ timeout: 15_000 });
    await pr12cAuditDialog.getByRole('button', { name: /Focus aldric-oath:greet/i }).click();
    await pr12cAuditDialog.waitFor({ state: 'detached', timeout: 15_000 });
    await page.locator('#dlg-node-card-aldric-oath-greet.audit-focus-highlight').waitFor({
      state: 'visible',
      timeout: 15_000,
    });

    // Resolve the two deliberate audit error triggers while keeping valid 5-slot equipment & Adjust Attitude authored
    await page.locator('#item-eq-reqtags-warden-blade').fill('');
    await page.getByLabel('Choice 1 condition type on greet').selectOption('none');
    await page.getByLabel('Start Encounter').first().uncheck();
    await page.getByLabel('Pacify Hostile').first().uncheck();

    await page.getByRole('tab', { name: 'Anchors' }).click();
    // Verify CharacterAuthoringPanel on Anchors tab exposes synced role, AI profile, faction & combat stats
    await page.locator('#char-role-brother-aldric').waitFor({ state: 'visible', timeout: 15_000 });
    assert.equal(await page.locator('#char-faction-brother-aldric').inputValue(), 'chapel-order');
    assert.equal(await page.locator('#char-hp-brother-aldric').inputValue(), '16');
    await runAxe(page, 'PR 12C Anchors CharacterAuthoringPanel with combat & cognition controls');

    // PR 11D: Pin a 3D hotspot in Chapel Nave (offset +1.1 m on X so it does not overlap the doorway portal), enable PropStateMachine, and upload a 2-frame prop-strip WebP
    const placeHotspotBtn = page.getByRole('button', { name: /Place Hotspot Ahead/i }).first();
    await placeHotspotBtn.waitFor({ state: 'visible', timeout: 20_000 });
    await placeHotspotBtn.click();
    await page.locator('input[id^="hs-x-"]').first().fill('1.1');
    await page.getByRole('button', { name: '+ Enable State Machine' }).first().click();
    await page.getByText(/State closed/i).waitFor({ timeout: 15_000 });
    const propStripPngBuf = await sharp({
      create: {
        width: 256,
        height: 128,
        channels: 4,
        background: { r: 212, g: 162, b: 86, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
    const [propSpriteUploadResp] = await Promise.all([
      page.waitForResponse(
        (resp) =>
          resp.request().method() === 'POST' &&
          resp.url().includes('/hotspots/') &&
          resp.url().includes('/sprite'),
        { timeout: 15_000 },
      ),
      page.locator('input[aria-label*="Upload prop-strip sprite image"]').first().setInputFiles({
        name: 'altar-strip.png',
        mimeType: 'image/png',
        buffer: propStripPngBuf,
      }),
    ]);
    assert.equal(
      propSpriteUploadResp.status(),
      200,
      `Expected HTTP 200 from hotspot prop-strip sprite upload, got ${propSpriteUploadResp.status()}`,
    );
    // Under headless Chromium + SwiftShader, Playwright's rAF-polled locator.waitFor can stall right
    // after file-input upload + WebGL2 texture decode even when the preview <img> is already mounted
    // and laid out. Wait via interval polling for the rendered preview <img>, then assert visibility.
    await page.waitForFunction(
      () => {
        const img = document.querySelector<HTMLImageElement>('img[alt*="prop standee strip"]');
        if (!img) return false;
        const rect = img.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      },
      undefined,
      { polling: 100, timeout: 15_000 },
    );
    await page.locator('img[alt*="prop standee strip"]').first().waitFor({
      state: 'visible',
      timeout: 30_000,
    });
    await runAxe(page, 'PR 11D PropStateMachine and prop-strip WebP upload');

    // Persist SplatTransform + placed 3D portal + character + dialogue to disk before clicking through and exporting
    const saveBtn = page.getByRole('button', { name: /Save Changes/i });
    if ((await saveBtn.count()) > 0 && (await saveBtn.isEnabled())) {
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

    // 5C-i. Phase 5C: Open Studio Town Audit modal, verify WCAG 2.1 AA + Tab/Shift+Tab trap + Escape focus restore
    const auditBtn = page.getByRole('button', { name: 'Town Audit' });
    await auditBtn.click();
    const auditDialog = page.getByRole('dialog', { name: /Town Readiness & License Audit/i });
    await auditDialog.waitFor({ timeout: 5_000 });
    await auditDialog.getByText(/1\/5 Rooms Baked \(3DGS\)/i).waitFor({ timeout: 5_000 });
    await auditDialog.getByText(/1 3D Doorway Portals/i).waitFor({ timeout: 5_000 });
    await auditDialog.getByText(/1 3D Characters/i).waitFor({ timeout: 5_000 });
    await runAxe(page, 'town audit modal open');
    await assertDialogFocusTrapAndRestore(page, auditDialog, auditBtn, 'Studio Town Audit modal');
    stageDFocusTrapsVerified += 1;

    // 6. Export real .cwbundle.tgz (verifying HTTP 422 UNSOLVABLE_WORLD preflight gate + Allow unsolvable draft opt-in) AND Export Web Player (.zip) from Studio UI
    await page.getByRole('tab', { name: /Cast & Rules/i }).click();
    await page.locator('#item-eq-reqtags-warden-blade').fill('unobtainable_draft_tag');
    await page.getByRole('button', { name: 'Export .cwbundle' }).click();
    await exportDialog.waitFor({ timeout: 5_000 });
    await exportDialog.getByTestId('export-preflight-callout').waitFor({ timeout: 5_000 });

    const preflightErrFloor = consoleErrors.length;
    const [preflight422Resp] = await Promise.all([
      page.waitForResponse(
        (resp) =>
          resp.url().includes('/api/projects/chapel-threshold/bundle') && resp.status() === 422,
        { timeout: 15_000 },
      ),
      exportDialog.getByRole('button', { name: /Download \.cwbundle\.tgz/i }).click(),
    ]);
    assert.equal(preflight422Resp.status(), 422, 'Expected HTTP 422 UNSOLVABLE_WORLD without allowUnsolvable=1');
    await exportDialog.getByText(/UNSOLVABLE_WORLD/i).waitFor({ timeout: 5_000 });
    for (let ci = consoleErrors.length - 1; ci >= preflightErrFloor; ci--) {
      if (/status of 422\b/i.test(consoleErrors[ci] ?? '')) {
        consoleErrors.splice(ci, 1);
      }
    }
    await runAxe(page, 'export modal 422 unsolvable preflight gate');

    const allowUnsolvableCheckbox = exportDialog.getByLabel(/Allow unsolvable draft/i);
    await allowUnsolvableCheckbox.check();

    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 15_000 }),
      exportDialog.getByRole('button', { name: /Download \.cwbundle\.tgz/i }).click(),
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
    assert.ok(
      manifest.files.some((f) => f.path.startsWith('sprites/') && f.path.endsWith('.webp')),
      'Expected exported bundle manifest to include the uploaded .webp standee sprite',
    );
    const bundledProject = JSON.parse(
      entryMap.get('project.charter.json')!.toString('utf8'),
    ) as {
      rooms: Array<{
        neural: {
          bakedSplat?: {
            occupantAnchors?: Record<
              string,
              {
                standeeVisual?: {
                  kind: string;
                  frameCount: number;
                  widthPx: number;
                  premultipliedAlpha: boolean;
                  relativePath: string;
                };
              }
            >;
          };
        };
      }>;
    };
    const bundledAldricVis = bundledProject.rooms
      .map((r) => r.neural.bakedSplat?.occupantAnchors?.['brother-aldric']?.standeeVisual)
      .find(Boolean);
    assert.ok(bundledAldricVis, 'Expected Brother Aldric standeeVisual in bundled project.charter.json');
    assert.equal(bundledAldricVis.kind, 'turnaround-8dir');
    assert.equal(bundledAldricVis.frameCount, 8);
    assert.equal(bundledAldricVis.widthPx % 8, 0);
    assert.equal(bundledAldricVis.premultipliedAlpha, false);
    assert.ok(
      manifest.files.some((f) => f.path === bundledAldricVis.relativePath),
      'Expected bundle manifest to declare the 8-dir standee sprite path',
    );
    assert.ok(
      manifest.files.some((f) => f.path.startsWith('voices/') && f.path.endsWith('.wav')),
      'Expected exported bundle manifest to include the Studio-uploaded .wav voice stem',
    );
    for (const fileEntry of manifest.files) {
      const content = entryMap.get(fileEntry.path);
      assert.ok(content, `Declared manifest file missing from tar: ${fileEntry.path}`);
      assert.equal(content.byteLength, fileEntry.byteLength, `Size mismatch on ${fileEntry.path}`);
      const actualSha = createHash('sha256').update(content).digest('hex');
      assert.equal(actualSha, fileEntry.sha256, `SHA-256 mismatch on ${fileEntry.path}`);
    }

    // Restore solvable draft state and reset allowUnsolvable before Web Player & Engine Pack exports
    await page.locator('#item-eq-reqtags-warden-blade').fill('');

    // Download Export Web Player (.zip) via Studio UI and verify PKZIP magic + index.html at ZIP root
    await page.getByRole('button', { name: 'Export .cwbundle' }).click();
    await exportDialog.waitFor({ timeout: 5_000 });
    await exportDialog.getByLabel(/Allow unsolvable draft/i).uncheck();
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
    assert.ok(
      playerZipEntries.some((n) => n.startsWith('sprites/') && n.endsWith('.webp')),
      'Expected dilated .webp standee sprite inside Web Player ZIP',
    );

    // 6B. Phase 7C: Export Multi-Engine Pack (.zip, glTF KHR_gaussian_splatting) from Studio Export Modal + direct HTTP verification
    await page.getByRole('button', { name: 'Export .cwbundle' }).click();
    await exportDialog.waitFor({ timeout: 5_000 });
    await page.locator('#engine-export-target').selectOption('gltf');
    await runAxe(page, 'export modal with gltf engine pack target selected');
    const [engineZipDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 15_000 }),
      page.getByRole('button', { name: /Export Engine Pack \(\.zip\)/i }).click(),
    ]);
    const studioEngineZipName = engineZipDownload.suggestedFilename();
    assert.match(studioEngineZipName, /-gltf\.zip$/);
    const engineZipPath = await engineZipDownload.path();
    assert.ok(engineZipPath, 'Expected Engine Pack .zip download path to exist');
    const engineZipBytes = readFileSync(engineZipPath);
    assert.equal(engineZipBytes[0], 0x50, 'Expected PKZIP magic byte P');
    assert.equal(engineZipBytes[1], 0x4b, 'Expected PKZIP magic byte K');
    const engineZipEntries = listZipEntryNames(engineZipBytes);
    assert.ok(engineZipEntries.includes('world.cw.json'), 'Expected world.cw.json in Studio Engine ZIP');
    assert.ok(engineZipEntries.includes('IMPORT.md'), 'Expected IMPORT.md in Studio Engine ZIP');
    assert.ok(
      engineZipEntries.some((n) => n.endsWith('.splat.glb')),
      'Expected KHR_gaussian_splatting .splat.glb in glTF Engine ZIP',
    );
    assert.ok(
      engineZipEntries.some((n) => n.endsWith('.collision.glb')),
      'Expected co-registered .collision.glb in glTF Engine ZIP',
    );
    assert.ok(
      engineZipEntries.includes('rpg/content-pack.json'),
      'Expected rpg/content-pack.json in RPG-enabled Engine ZIP',
    );
    assert.ok(
      engineZipEntries.some((n) => n.startsWith('sprites/') && n.endsWith('.webp')),
      'Expected dilated .webp standee sprite in Engine ZIP',
    );
    assert.ok(
      engineZipEntries.some((n) => n.startsWith('voices/') && n.endsWith('.wav')),
      'Expected Studio-uploaded .wav voice stem in Engine ZIP',
    );
    const directEngineResp = await fetch(
      `${server.url}/api/projects/chapel-threshold/export/engine.zip?target=gltf`,
    );
    assert.equal(directEngineResp.status, 200, 'Expected HTTP 200 on GET /export/engine.zip?target=gltf');
    const directEngineBuf = Buffer.from(await directEngineResp.arrayBuffer());
    assert.equal(directEngineBuf[0], 0x50);
    assert.equal(directEngineBuf[1], 0x4b);

    // 7. Phase 5C-ii + Phase 6: Export BOTH Chapel Threshold (/demo-town/) AND `init --demo` (/charter-worlds/demo/)
    const exportedDemoDir = join(subpathRoot, 'demo-town');
    const cliExportRaw = execFileSync(
      process.execPath,
      [CLI_PATH, 'export', 'player', 'chapel-threshold', '--out', exportedDemoDir, '--data-dir', dataDir],
      { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const cliExportReceipt = JSON.parse(cliExportRaw) as { action: string; fileCount: number };
    assert.equal(cliExportReceipt.action, 'export-player');
    assert.ok(cliExportReceipt.fileCount >= 5, 'Expected static player export to write >= 5 files');

    // PR 10C: RPG-enabled Chapel Threshold export MUST include assets/rpg-engine-*.js & rpg/content-pack.json in manifest
    const chapelAssets = readdirSync(join(exportedDemoDir, 'assets'));
    const chapelRpgChunk = chapelAssets.find((f) => f.startsWith('rpg-engine-') && f.endsWith('.js'));
    assert.ok(chapelRpgChunk, 'Expected RPG-enabled export to include assets/rpg-engine-*.js');
    assert.equal(
      existsSync(join(exportedDemoDir, 'rpg', 'content-pack.json')),
      true,
      'Expected RPG-enabled export to include rpg/content-pack.json',
    );
    const chapelExportManifest = JSON.parse(
      readFileSync(join(exportedDemoDir, 'bundle-manifest.json'), 'utf8'),
    ) as { files: Array<{ path: string; sha256: string }> };
    assert.ok(
      chapelExportManifest.files.some((f) => f.path === 'rpg/content-pack.json'),
      'Expected rpg/content-pack.json in RPG export bundle-manifest.json',
    );
    assert.ok(
      chapelExportManifest.files.some((f) => f.path === `assets/${chapelRpgChunk}`),
      'Expected assets/rpg-engine-*.js in RPG export bundle-manifest.json',
    );

    // PR 10C: Studio In-Process Play Mode (zero sibling ../../ai-rpg-engine required) + WCAG Dialogue Drawer
    await page.getByRole('button', { name: /Play RPG/i }).click();
    await page.getByText(/PLAY MODE · IN-PROCESS/i).waitFor({ timeout: 10_000 });
    const studioSpeakBtn = page.getByRole('button', { name: /Speak: Suspicious Pilgrim/i });
    await studioSpeakBtn.click();
    const studioDlgDrawer = page.locator('#studio-dialogue-drawer[role="dialog"]');
    await studioDlgDrawer.waitFor({ state: 'visible', timeout: 5_000 });
    await runAxe(page, 'studio in-process Play Mode WCAG 2.1 AA Dialogue Drawer open');
    await page.keyboard.press('Digit1');
    await page.getByRole('button', { name: /I accept your gift/i }).waitFor({
      state: 'visible',
      timeout: 5_000,
    });
    await page.keyboard.press('Digit1');
    await page.getByText(/Flags: 1/i).waitFor({ timeout: 5_000 });
    await assertDialogFocusTrapAndRestore(
      page,
      studioDlgDrawer,
      studioSpeakBtn,
      'Studio Play Mode Dialogue Drawer',
    );
    stageDFocusTrapsVerified += 1;
    // PR 11B / 11D: Verify Studio Play Mode parity Bag (showing Studio-authored Silver Coin), Quests (Relight the Nave), and Saves drawers + axe-core + Tab trap / focus restore
    const studioBagBtn = page.getByRole('button', { name: /^Bag \(/i });
    await studioBagBtn.click();
    const studioBagDrawer = page.locator('#studio-bag-drawer[role="dialog"]');
    await studioBagDrawer.waitFor({ state: 'visible', timeout: 5_000 });
    await studioBagDrawer.getByText(/Silver Coin/i).waitFor({ timeout: 5_000 });
    await runAxe(page, 'studio Play Mode Bag Drawer open');
    await assertDialogFocusTrapAndRestore(
      page,
      studioBagDrawer,
      studioBagBtn,
      'Studio Play Mode Bag Drawer',
    );
    stageDFocusTrapsVerified += 1;
    const studioQuestsBtn = page.getByRole('button', { name: /^Quests \(/i });
    await studioQuestsBtn.click();
    const studioQuestsDrawer = page.locator('#studio-quests-drawer[role="dialog"]');
    await studioQuestsDrawer.waitFor({ state: 'visible', timeout: 5_000 });
    await studioQuestsDrawer.getByText(/Relight the Nave/i).waitFor({ timeout: 5_000 });
    await runAxe(page, 'studio Play Mode Quests Drawer open');
    await assertDialogFocusTrapAndRestore(
      page,
      studioQuestsDrawer,
      studioQuestsBtn,
      'Studio Play Mode Quests Drawer',
    );
    stageDFocusTrapsVerified += 1;
    const studioSavesBtn = page.getByRole('button', { name: /^Saves$/i });
    await studioSavesBtn.click();
    const studioSavesDrawer = page.locator('#studio-saves-drawer[role="dialog"]');
    await studioSavesDrawer.waitFor({ state: 'visible', timeout: 5_000 });
    await runAxe(page, 'studio Play Mode Saves Drawer open');
    await assertDialogFocusTrapAndRestore(
      page,
      studioSavesDrawer,
      studioSavesBtn,
      'Studio Play Mode Saves Drawer',
    );
    stageDFocusTrapsVerified += 1;
    await page.getByRole('button', { name: /Stop RPG/i }).click();
    await page.getByRole('button', { name: /Play RPG/i }).waitFor({ timeout: 5_000 });

    const cliInitRaw = execFileSync(
      process.execPath,
      [CLI_PATH, 'init', demoInitDir, '--demo', '--force'],
      { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const cliInitReceipt = JSON.parse(cliInitRaw) as {
      action: string;
      projectId: string;
      solvable: boolean;
    };
    assert.equal(cliInitReceipt.action, 'init');
    assert.equal(cliInitReceipt.projectId, 'cloister-chapel-demo');
    assert.equal(cliInitReceipt.solvable, true);

    const exportedPhase6DemoDir = join(subpathRoot, 'charter-worlds', 'demo');
    const cliDemoExportRaw = execFileSync(
      process.execPath,
      [
        CLI_PATH,
        'export',
        'player',
        'cloister-chapel-demo',
        '--data-dir',
        demoInitDir,
        '--out',
        exportedPhase6DemoDir,
        '--commercial-only',
      ],
      { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const cliDemoExportReceipt = JSON.parse(cliDemoExportRaw) as {
      action: string;
      commercialOnly: boolean;
      omittedAssets: unknown[];
    };
    assert.equal(cliDemoExportReceipt.action, 'export-player');
    assert.equal(cliDemoExportReceipt.commercialOnly, true);
    assert.deepEqual(cliDemoExportReceipt.omittedAssets, []);

    // PR 10C: Pure walkthrough export (cloister-chapel-demo) MUST omit assets/rpg-engine-*.js & rpg/ completely
    const pureDemoAssets = readdirSync(join(exportedPhase6DemoDir, 'assets'));
    assert.equal(
      pureDemoAssets.some((f) => f.startsWith('rpg-engine-')),
      false,
      'Pure walkthrough export must omit assets/rpg-engine-*.js',
    );
    assert.equal(
      existsSync(join(exportedPhase6DemoDir, 'rpg')),
      false,
      'Pure walkthrough export must omit rpg/ directory',
    );

    // Verify init --demo exported WalkGrids + atmosphere into project.charter.json
    const exportedDemoProject = JSON.parse(
      readFileSync(join(exportedPhase6DemoDir, 'project.charter.json'), 'utf8'),
    ) as {
      rooms: Array<{
        id: string;
        neural: {
          bakedSplat?: {
            walkGrid?: { reachableCellCount: number };
            atmosphere?: { fogDensity: number };
          };
        };
      }>;
    };
    for (const rid of ['cloister-courtyard', 'chapel-nave']) {
      const rm = exportedDemoProject.rooms.find((r) => r.id === rid);
      assert.ok(
        (rm?.neural.bakedSplat?.walkGrid?.reachableCellCount ?? 0) > 100,
        `Expected demo room ${rid} to embed WalkGrid with >100 reachable cells`,
      );
      assert.ok(
        (rm?.neural.bakedSplat?.atmosphere?.fogDensity ?? 0) > 0,
        `Expected demo room ${rid} to embed subtle atmospheric depth fog`,
      );
    }

    // 7A-ii. Phase 7C Real Built-CLI Multi-Engine Pack Smoke across all 4 targets (Chromium run only to keep Firefox/WebKit CI fast)
    const phase7EngineTargets: Array<'godot' | 'unity' | 'ue5' | 'gltf'> =
      browserEngine === 'chromium' ? ['godot', 'unity', 'ue5', 'gltf'] : [];
    for (const target of phase7EngineTargets) {
      const targetDir = join(enginePacksRoot, target);
      const rawReceipt = execFileSync(
        process.execPath,
        [
          CLI_PATH,
          'export',
          'engine',
          'cloister-chapel-demo',
          '--data-dir',
          demoInitDir,
          '--target',
          target,
          '--out',
          targetDir,
          '--commercial-only',
        ],
        { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const parsedReceipt = JSON.parse(rawReceipt) as {
        action: string;
        target: string;
        bakedRoomCount: number;
      };
      assert.equal(parsedReceipt.action, 'export-engine');
      assert.equal(parsedReceipt.target, target);
      assert.equal(parsedReceipt.bakedRoomCount, 3);

      const cwManifest = JSON.parse(
        readFileSync(join(targetDir, 'world.cw.json'), 'utf8'),
      ) as {
        formatVersion: number;
        rooms: Array<{
          id: string;
          splatFile?: string;
          collisionGlbFile?: string;
          shDegreeOut?: number;
          bakedCentroidRub?: number[];
        }>;
      };
      assert.equal(cwManifest.formatVersion, 1);
      assert.equal(existsSync(join(targetDir, 'lightness.json')), false, 'lightness.json must not exist');
      assert.equal(existsSync(join(targetDir, 'IMPORT.md')), true, `Missing IMPORT.md for ${target}`);

      const cyRoom = cwManifest.rooms.find((r) => r.id === 'cloister-courtyard');
      assert.ok(cyRoom?.collisionGlbFile && cyRoom?.splatFile);
      assert.equal(cyRoom.shDegreeOut, 0);
      assert.equal(cyRoom.bakedCentroidRub?.length, 3);

      const colBytes = readFileSync(join(targetDir, cyRoom.collisionGlbFile));
      assert.equal(
        new DataView(colBytes.buffer, colBytes.byteOffset, colBytes.byteLength).getUint32(0, true),
        0x46546c67,
        `Expected binary glTF 2.0 magic on ${target} collision.glb`,
      );
      if (target === 'godot') {
        assert.equal(existsSync(join(targetDir, 'charter_collision_post_import.gd')), true);
        assert.equal(existsSync(join(targetDir, 'CharterRoomController.gd')), true);
      } else if (target === 'unity') {
        assert.equal(existsSync(join(targetDir, 'Editor/CharterWorldSetup.cs')), true);
        assert.equal(existsSync(join(targetDir, 'Scripts/CharterRoomTriggers.cs')), true);
      } else if (target === 'ue5') {
        assert.equal(existsSync(join(targetDir, 'import_charter_world.py')), true);
        const uePy = readFileSync(join(targetDir, 'import_charter_world.py'), 'utf8');
        assert.ok(uePy.includes('cw:portal:') && uePy.includes('cw:hotspot:'));
      } else {
        const splatGlb = readFileSync(join(targetDir, cyRoom.splatFile));
        const glbView = new DataView(splatGlb.buffer, splatGlb.byteOffset, splatGlb.byteLength);
        assert.equal(glbView.getUint32(0, true), 0x46546c67, 'Expected glTF magic on .splat.glb');
        const jsonLen = glbView.getUint32(12, true);
        const glbJson = splatGlb.subarray(20, 20 + jsonLen).toString('utf8');
        assert.ok(glbJson.includes('KHR_gaussian_splatting'), 'Expected KHR_gaussian_splatting in .splat.glb');
      }
    }

    // PR 10B + PR 10C + PR 11B: Inject placed 3D occupantAnchor + branching skill-check dialogue +
    // usable items, active progress quest, and multi-transition 3D prop on baked Chapel Nave
    // so Chromium/Firefox/WebKit E2E verifies WCAG 2.1 AA across Dialogue, Bag, Quests, Prop Choice,
    // and Saves drawers, plus 4-tier sandboxed iframe fallback & zero-touch storage spy!
    const demoTownProjPath = join(subpathRoot, 'demo-town', 'project.charter.json');
    const demoTownProj = JSON.parse(readFileSync(demoTownProjPath, 'utf8')) as {
      rooms: Array<{
        id: string;
        occupants: Array<{ id: string; dialogueId?: string }>;
        interactables: Array<Record<string, unknown>>;
        neural: {
          bakedSplat?: {
            occupantAnchors?: Record<string, unknown>;
            hotspotAnchors?: Record<string, unknown>;
          };
        };
      }>;
      exits: Array<{
        id: string;
        fromRoomId: string;
        toRoomId: string;
        requiresFlag?: string;
        lockedMessage?: string;
      }>;
      rpg?: {
        enabled?: boolean;
        savePersistence?: 'ephemeral' | 'opt-in-browser';
        startingInventory?: string[];
        items?: Array<Record<string, unknown>>;
        quests?: Array<Record<string, unknown>>;
        dialogues: Array<Record<string, unknown>>;
      };
    };
    const naveForStandee = demoTownProj.rooms.find((r) => r.id === 'chapel-nave');
    if (naveForStandee?.neural.bakedSplat && naveForStandee.occupants.length > 0) {
      const occ = naveForStandee.occupants[0]!;
      occ.dialogueId = 'aldric-talk';
      naveForStandee.neural.bakedSplat.occupantAnchors = {
        ...(naveForStandee.neural.bakedSplat.occupantAnchors ?? {}),
        [occ.id]: {
          position: [0.35, 0.0, 0.8],
          facingYawDeg: 0,
          collisionRadiusMeters: 0.3,
          interactRadiusMeters: 3.0,
          dialogueId: 'aldric-talk',
          solid: true,
        },
      };
      if (!naveForStandee.interactables.some((i) => i.id === 'altar-reliquary')) {
        naveForStandee.interactables.push({
          id: 'altar-reliquary',
          name: 'Altar Reliquary',
          visualPrompt: 'iron-bound reliquary casket on the nave steps',
          distanceHint: 'midground',
          actionLabel: 'Inspect Reliquary',
          inspectText: 'A heavy iron-bound reliquary rests on the stone steps.',
        });
      }
      naveForStandee.neural.bakedSplat.hotspotAnchors = {
        ...(naveForStandee.neural.bakedSplat.hotspotAnchors ?? {}),
        'altar-reliquary': {
          position: [0.32, 1.58, 0.55],
          propMachine: {
            initialState: 'sealed',
            states: [
              {
                id: 'sealed',
                label: 'Altar Reliquary',
                inspectText: 'Two ancient clasps guard the reliquary lid.',
                visible: true,
              },
              {
                id: 'opened',
                label: 'Opened Reliquary',
                inspectText: 'The reliquary stands open, revealing velvet lining.',
                visible: true,
              },
            ],
            transitions: [
              {
                id: 'unlock-sigil',
                fromState: 'sealed',
                toState: 'opened',
                actionLabel: 'Unlock with Abbey Sigil',
                requiresItems: ['abbey-sigil'],
              },
              {
                id: 'pry-clasp',
                fromState: 'sealed',
                toState: 'opened',
                actionLabel: 'Pry Brass Clasp',
                skillCheck: { expression: '1d20+20', dc: 12, retryable: true },
                grantsItems: ['chapel-token'],
                setsFlags: ['reliquary_opened'],
                narration: 'The brass clasp yields cleanly and you recover the Chapel Token.',
              },
            ],
          },
        },
      };
      const vestryExit = demoTownProj.exits.find(
        (e) =>
          (e.fromRoomId === 'chapel-nave' && e.toRoomId === 'vestry-door') ||
          (e.toRoomId === 'chapel-nave' && e.fromRoomId === 'vestry-door'),
      );
      if (vestryExit) {
        vestryExit.requiresFlag = 'aldric_blessing';
        vestryExit.lockedMessage = 'Brother Aldric keeps the vestry seal.';
      }
      if (demoTownProj.rpg) {
        demoTownProj.rpg.savePersistence = 'opt-in-browser';
        demoTownProj.rpg.startingInventory = ['votive-salve', 'vespers-bell'];
        demoTownProj.rpg.items = [
          ...(demoTownProj.rpg.items ?? []).filter(
            (i) => !['votive-salve', 'vespers-bell', 'abbey-sigil', 'chapel-token'].includes(String(i.id)),
          ),
          {
            id: 'votive-salve',
            name: 'Votive Salve',
            description: 'Warm myrrh balm prepared by the chapel wardens.',
            usable: {
              consumeOnUse: true,
              setsFlag: 'salve_used',
              useText: 'The warm myrrh steadies your nerves.',
            },
          },
          {
            id: 'vespers-bell',
            name: 'Vespers Bell',
            description: 'A small bronze bell meant for the vestry threshold.',
            unique: true,
            usable: {
              consumeOnUse: false,
              requiresRoomId: 'vestry-door',
              setsFlag: 'vespers_rung',
              useText: 'A clear note echoes across the vestry door.',
            },
          },
          { id: 'abbey-sigil', name: 'Abbey Sigil', unique: true },
          { id: 'chapel-token', name: 'Chapel Token', unique: true },
        ];
        demoTownProj.rpg.quests = [
          {
            id: 'chapel-vigil',
            name: 'Vigil of the Nave',
            description: 'Examine the chapel nave and lift the vestry seal.',
            activeFromStart: true,
            stages: [
              {
                id: 'vigil-step',
                name: 'Speak with Brother Aldric',
                description: 'Receive the vestry seal and inspect the reliquary.',
                objectives: ['Speak with Brother Aldric', 'Inspect the Altar Reliquary'],
                triggers: [
                  {
                    event: 'flag-set',
                    params: { flag: 'reliquary_opened' },
                    effect: { type: 'progress', params: { count: 2 } },
                  },
                ],
              },
            ],
          },
        ];
        demoTownProj.rpg.dialogues = [
          ...demoTownProj.rpg.dialogues.filter((d) => d.id !== 'aldric-talk'),
          {
            id: 'aldric-talk',
            speakers: [occ.id],
            entryNodeId: 'greet',
            nodes: {
              greet: {
                id: 'greet',
                speaker: 'Brother Aldric',
                text: '{whisper}The vestry door remains barred until you speak the chapel vow.{/whisper}',
                choices: [
                  {
                    id: 'accept-vow',
                    text: 'Speak the chapel vow and claim the vestry seal',
                    nextNodeId: 'granted',
                    skillCheck: { expression: '1d20+20', dc: 12, retryable: true },
                    effects: [{ type: 'set-flag', params: { flag: 'aldric_blessing' } }],
                  },
                  {
                    id: 'leave',
                    text: 'Step back quietly',
                    nextNodeId: 'farewell',
                  },
                ],
              },
              granted: {
                id: 'granted',
                speaker: 'Brother Aldric',
                text: 'The vestry latch is yours. Tread carefully.',
              },
              farewell: {
                id: 'farewell',
                speaker: 'Brother Aldric',
                text: 'Return when you are ready.',
              },
            },
          },
        ];
      }
      // PR 11C: Stage this RPG project in `voicedDataDir`, run real built CLI `bake-voices --backend synthetic`,
      // attach a closed-drawer prop bark stem for `chapel-nave-altar-reliquary`, and re-export `/demo-town/`
      // with `--commercial-only` so all 3 browsers verify real WebAudio `decodeAudioData`, ducking & WCAG captions!
      const voicedWorldDir = join(voicedDataDir, 'worlds', 'chapel-threshold');
      mkdirSync(voicedWorldDir, { recursive: true });
      for (const assetSub of ['anchors', 'splats', 'sprites']) {
        const srcSub = join(exportedDemoDir, assetSub);
        if (existsSync(srcSub)) {
          cpSync(srcSub, join(voicedWorldDir, assetSub), { recursive: true });
        }
      }
      writeFileSync(
        join(voicedWorldDir, 'project.charter.json'),
        JSON.stringify(demoTownProj, null, 2),
        'utf8',
      );

      const bakeVoiceRaw = execFileSync(
        process.execPath,
        [
          CLI_PATH,
          'bake-voices',
          'chapel-threshold',
          '--data-dir',
          voicedDataDir,
          '--backend',
          'synthetic',
          '--format',
          'wav',
          '--json',
        ],
        { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const bakeVoiceReceipt = JSON.parse(bakeVoiceRaw) as {
        action: string;
        bakedCount: number;
      };
      assert.equal(bakeVoiceReceipt.action, 'bake-voices');
      assert.ok(bakeVoiceReceipt.bakedCount >= 3, 'Expected CLI bake-voices to bake Aldric dialogue lines');

      // Attach a closed-drawer ambient/prop voice bark so clicking Altar Reliquary mounts bottom WCAG Caption Pill
      const voicedStore = new ProjectStore({ worldsDir: join(voicedDataDir, 'worlds') });
      const barkWav = synthesizeDeterministicSpeechWav(
        'The iron reliquary yields with a hollow chime.',
        'bm_george',
        1.0,
        16_000,
      );
      voicedStore.saveVoiceStem({
        projectId: 'chapel-threshold',
        stemId: 'chapel-nave-altar-reliquary',
        buffer: barkWav,
        voiceId: 'bm_george',
        captionText: '{whisper}The iron reliquary yields with a hollow chime.{/whisper}',
        license: 'Apache-2.0',
        commercialUseAllowed: true,
      });

      execFileSync(
        process.execPath,
        [
          CLI_PATH,
          'export',
          'player',
          'chapel-threshold',
          '--out',
          exportedDemoDir,
          '--data-dir',
          voicedDataDir,
          '--commercial-only',
          '--allow-unsolvable',
        ],
        { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const voicedManifest = JSON.parse(
        readFileSync(join(exportedDemoDir, 'bundle-manifest.json'), 'utf8'),
      ) as { files: Array<{ path: string }> };
      assert.ok(
        voicedManifest.files.filter((f) => f.path.startsWith('voices/') && f.path.endsWith('.wav')).length >= 4,
        'Expected exported demo-town bundle-manifest.json to declare >= 4 baked voices/*.wav stems',
      );
    }

    // Write ephemeral RPG copy (`demo-ephemeral`) to verify 0 storage-getter touches on ephemeral RPG worlds
    const ephemeralProjDir = join(subpathRoot, 'demo-ephemeral');
    execFileSync(
      process.execPath,
      [CLI_PATH, 'export', 'player', 'chapel-threshold', '--out', ephemeralProjDir, '--data-dir', dataDir],
      { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const ephemeralProjPath = join(ephemeralProjDir, 'project.charter.json');
    const ephemeralProj = JSON.parse(readFileSync(ephemeralProjPath, 'utf8')) as {
      rpg?: { savePersistence?: string };
    };
    if (ephemeralProj.rpg) {
      ephemeralProj.rpg.savePersistence = 'ephemeral';
      writeFileSync(ephemeralProjPath, JSON.stringify(ephemeralProj, null, 2), 'utf8');
    }

    // PR 12B: Export a dedicated Living World combat + 5-slot equipment + disposition showcase (`demo-combat`)
    // so all 3 browsers (Chromium, Firefox, WebKit) audit EVERY WCAG 2.1 AA Encounter HUD sub-state with axe-core!
    const combatDemoDir = join(subpathRoot, 'demo-combat');
    execFileSync(
      process.execPath,
      [CLI_PATH, 'export', 'player', 'chapel-threshold', '--out', combatDemoDir, '--data-dir', dataDir],
      { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    {
      const combatProjPath = join(combatDemoDir, 'project.charter.json');
      const combatProj = JSON.parse(readFileSync(combatProjPath, 'utf8')) as {
        startingRoomId: string;
        rooms: Array<{
          id: string;
          occupants: Array<Record<string, unknown>>;
          neural: {
            bakedSplat?: {
              occupantAnchors?: Record<string, Record<string, unknown>>;
            };
          };
        }>;
        rpg?: Record<string, unknown>;
      };
      combatProj.startingRoomId = 'chapel-nave';
      const nave = combatProj.rooms.find((r) => r.id === 'chapel-nave');
      if (nave) {
        nave.occupants = [
          {
            id: 'oathbound-sentinel',
            engineEntityId: 'oathbound-sentinel',
            name: 'Oathbound Sentinel',
            role: 'hostile',
            appearancePrompt: 'Weathered limestone warden holding a halberd',
            waitForTrigger: true,
            dialogueId: 'sentinel-parley',
            aiProfile: 'aggressive',
            faction: 'crypt-guard',
            combatStats: { maxHp: 40, maxStamina: 6, might: 16, agility: 6, will: 3 },
            defeatSetsFlag: 'sentinel_defeated',
          },
          {
            id: 'hollow-acolyte',
            engineEntityId: 'hollow-acolyte',
            name: 'Hollow Acolyte',
            role: 'hostile',
            appearancePrompt: 'Ashen robed sentinel',
            waitForTrigger: true,
            aiProfile: 'aggressive',
            faction: 'crypt-guard',
            combatStats: { maxHp: 30, maxStamina: 6, might: 14, agility: 5, will: 3 },
          },
        ];
        if (nave.neural.bakedSplat) {
          nave.neural.bakedSplat.occupantAnchors = {
            'oathbound-sentinel': {
              position: [0, 0, -2.6],
              facingYawDeg: 0,
              interactRadiusMeters: 4.5,
              solid: true,
              collisionRadiusMeters: 0.3,
              dialogueId: 'sentinel-parley',
              label: 'Oathbound Sentinel',
            },
            'hollow-acolyte': {
              position: [1.2, 0, -2.9],
              facingYawDeg: 0,
              interactRadiusMeters: 4.5,
              solid: true,
              collisionRadiusMeters: 0.3,
              label: 'Hollow Acolyte',
            },
          };
        }
      }
      combatProj.rpg = {
        enabled: true,
        seed: 77,
        rulesetId: 'standard-v1',
        playerName: 'Traveler',
        savePersistence: 'opt-in-browser',
        playerCombatStats: { maxHp: 8, maxStamina: 0, might: 4, agility: 3, will: 3 },
        startingInventory: ['warden-mace', 'monastery-tonic'],
        items: [
          {
            id: 'warden-mace',
            name: 'Warden Mace',
            description: 'Heavy iron chapel mace.',
            equipment: {
              slot: 'weapon',
              rarity: 'uncommon',
              statModifiers: { might: 3 },
            },
          },
          {
            id: 'monastery-tonic',
            name: 'Monastery Tonic',
            description: 'Warm herbal restorative.',
            usable: {
              consumeOnUse: true,
              useText: 'Warm tonic steadies your hands.',
              resourceDeltas: { hp: 3 },
            },
          },
        ],
        quests: [],
        dialogues: [
          {
            id: 'sentinel-parley',
            speakers: ['oathbound-sentinel'],
            entryNodeId: 'halt',
            nodes: {
              halt: {
                id: 'halt',
                speaker: 'Oathbound Sentinel',
                text: 'State your charter before crossing the nave.',
                choices: [
                  {
                    id: 'draw-steel',
                    text: 'Draw steel and challenge the Sentinel',
                    nextNodeId: 'fight',
                    effects: [{ type: 'start-encounter', params: { targetId: 'oathbound-sentinel' } }],
                  },
                  { id: 'step-back', text: 'Step back', nextNodeId: 'back' },
                ],
              },
              back: { id: 'back', speaker: 'Oathbound Sentinel', text: 'Stand aside.' },
            },
          },
        ],
      };
      writeFileSync(combatProjPath, JSON.stringify(combatProj, null, 2), 'utf8');
    }

    // Write sandboxed iframe host pages for PR 11B null-origin Tier 3/4 fallback verification.
    // Chromium & Firefox execute strict `<meta>` CSP `'self'` scripts cleanly under `sandbox="allow-scripts"`
    // (opaque null origin). WebKit evaluates `<meta>` `'self'` against opaque origins (WebKit #223848), so on
    // WebKit we use `sandbox="allow-scripts allow-same-origin"` paired with a `SecurityError` storage blocker
    // to exercise the exact same sandboxed Tier 3/4 portable-saves cascade without weakening player CSP.
    const sandboxAttr =
      browserEngine === 'webkit' ? 'allow-scripts allow-same-origin' : 'allow-scripts';
    writeFileSync(
      join(subpathRoot, 'sandbox-host.html'),
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sandbox Host</title></head><body style="margin:0"><iframe id="sandboxed-player" title="Sandboxed Charter Worlds Player" sandbox="${sandboxAttr}" src="./demo-town/index.html" width="1280" height="720"></iframe></body></html>`,
      'utf8',
    );

    // PR 12D: Scaffold & export The Chapel Threshold Living Showcase (`init --demo --living`) + sandbox host
    const livingDemoExportDir = join(subpathRoot, 'charter-worlds/living-demo');
    execFileSync(
      process.execPath,
      [CLI_PATH, 'init', livingDemoInitDir, '--demo', '--living', '--force', '--json'],
      { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    execFileSync(
      process.execPath,
      [
        CLI_PATH,
        'export',
        'player',
        'cloister-chapel-demo',
        '--data-dir',
        livingDemoInitDir,
        '--out',
        livingDemoExportDir,
        '--commercial-only',
      ],
      { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    writeFileSync(
      join(subpathRoot, 'sandbox-living-host.html'),
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Living Showcase Sandbox Host</title></head><body style="margin:0"><iframe id="sandboxed-living-player" title="Sandboxed Living Showcase Player" sandbox="${sandboxAttr}" src="./charter-worlds/living-demo/index.html" width="1280" height="720"></iframe></body></html>`,
      'utf8',
    );

    staticServer = await startPreloadedStaticServer(subpathRoot);
    const subpathUrl = `${staticServer.url}/demo-town/index.html`;
    const phase6DemoSubpathUrl = `${staticServer.url}/charter-worlds/demo/index.html`;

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
    await playerPage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: 15_000 });
    await runAxe(playerPage, 'non-root subpath static player after entering');

    // Walk into baked Chapel Nave via exit bar and prove non-root ./assets/splat-decode.worker + LIVE 3DGS WebGL2
    await playerPage.locator('#exit-bar button', { hasText: /Chapel Nave/i }).first().click();
    await playerPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: 15_000 });
    const playerWebglStatus = (await playerPage.locator('#stage-status').textContent())?.trim() ?? '';

    const subpathWorkerUrl =
      playerWorkerUrls.find(
        (u) => u.includes('/demo-town/assets/') && u.includes('splat-decode.worker'),
      ) ?? null;
    if (browserEngine === 'chromium') {
      assert.ok(
        subpathWorkerUrl,
        `Expected relative non-root subpath worker /demo-town/assets/splat-decode.worker-*.js; observed: ${JSON.stringify(playerWorkerUrls)}`,
      );
    }

    // Projected 3D portal plaque + PR 10B placed 3D occupant standee [Talk] pin visible over WebGL2 canvas
    const playerPortalPlaque = playerPage.locator('.portal-plaque:not([hidden])').first();
    await playerPortalPlaque.waitFor({ state: 'visible', timeout: 10_000 });
    const playerOccupantPin = playerPage.locator('.occupant-pin:not([hidden])').first();
    await playerOccupantPin.waitFor({ state: 'visible', timeout: 10_000 });
    await runAxe(playerPage, 'non-root subpath static player live 3DGS + 3D portal + standee');

    // PR 10C: Verify Vestry Door is locked initially -> click occupant [Talk] pin -> opens WCAG 2.1 AA
    // Dialogue Drawer from lazy rpg-engine.js -> axe-core audit while open -> press Digit1 to pass check &
    // set `aldric_blessing` in engine.store.state.globals -> Escape closes -> Vestry Door immediately unlocked!
    assert.equal(
      await playerPage.locator('#exit-bar button.locked').count(),
      1,
      'Expected Vestry Door exit to start locked before Aldric dialogue',
    );
    await playerOccupantPin.click();
    const dlgDrawer = playerPage.locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])');
    await dlgDrawer.waitFor({ state: 'visible', timeout: 5_000 });
    // PR 11C: Stripped dialogue lines (zero raw {whisper}), single-announce WCAG guarantee (bottom caption pill hidden while drawer open),
    // real browser WebAudio decodeAudioData on ./voices/*.wav, and accessible [Replay Voice] rapid-click cancellation!
    const dlgLinesText = (await dlgDrawer.locator('.cw-dialogue-lines').textContent()) ?? '';
    assert.ok(
      dlgLinesText.includes('The vestry door remains barred') && !dlgLinesText.includes('{whisper}'),
      `Expected stripped dialogue text without {whisper}, got "${dlgLinesText}"`,
    );
    assert.equal(
      await playerPage.locator('#rpg-voice-caption').isHidden(),
      true,
      'WCAG single-announce: bottom voice caption pill MUST stay hidden while Dialogue Drawer is open',
    );
    const replayVoiceBtn = dlgDrawer.getByRole('button', { name: /Replay voice line/i });
    await replayVoiceBtn.waitFor({ state: 'visible', timeout: 5_000 });
    await playerPage.waitForFunction(
      () => Number((window as unknown as Record<string, unknown>).__charterDecodedVoices ?? 0) >= 1,
      { timeout: 10_000 },
    );
    // Rapid double-click on Replay Voice exercises 18 ms pop-free micro-ramp stop cleanly across Chromium/Firefox/WebKit
    await replayVoiceBtn.click();
    await replayVoiceBtn.click();
    await runAxe(playerPage, 'non-root subpath static player WCAG 2.1 AA Dialogue Drawer + Voice open');
    await playerPage.keyboard.press('Digit1');
    await playerPage.locator('#rpg-dialogue-drawer .cw-dialogue-check.pass').waitFor({
      state: 'visible',
      timeout: 5_000,
    });
    const noticeText = (
      await playerPage.locator('#rpg-dialogue-drawer .cw-dialogue-notice').textContent()
    )?.trim() ?? '';
    assert.ok(
      noticeText.includes('aldric_blessing'),
      `Expected dialogue notice to record aldric_blessing, got "${noticeText}"`,
    );
    await assertDialogFocusTrapAndRestore(
      playerPage,
      dlgDrawer,
      playerOccupantPin,
      'Web Player Dialogue Drawer',
    );
    stageDFocusTrapsVerified += 1;
    // Toggle global Mute (Audio: On -> Audio: Off -> Audio: On) verifying outputMuteGain control works with 0 errors
    await playerPage.locator('#audio-toggle-btn').click();
    assert.equal(await playerPage.locator('#audio-toggle-btn').getAttribute('aria-pressed'), 'false');
    await playerPage.locator('#audio-toggle-btn').click();
    assert.equal(await playerPage.locator('#audio-toggle-btn').getAttribute('aria-pressed'), 'true');
    assert.equal(
      await playerPage.locator('#exit-bar button.locked').count(),
      0,
      'Expected Vestry Door exit to unlock immediately after dialogue set aldric_blessing in world.globals',
    );

    // PR 11B: Audit all 4 new lazy WCAG 2.1 AA drawers (Bag, Quests, Prop Choice, Saves) on 3 browsers!
    // 1. Bag Drawer (`#rpg-bag-btn`) -> axe-core audit -> Use Votive Salve -> Vespers Bell disabled -> Tab trap + Esc focus restore
    const playerBagBtn = playerPage.locator('#rpg-bag-btn');
    await playerBagBtn.click();
    const bagDrawer = playerPage.locator('#rpg-bag-drawer[role="dialog"]:not([hidden])');
    await bagDrawer.waitFor({ state: 'visible', timeout: 5_000 });
    await runAxe(playerPage, 'PR 11B Web Player Bag Drawer open');
    const useBellBtn = bagDrawer.getByRole('button', { name: 'Use Vespers Bell' });
    assert.equal(await useBellBtn.isDisabled(), true, 'Expected Vespers Bell disabled outside Vestry Door');
    await bagDrawer.getByRole('button', { name: 'Use Votive Salve' }).click();
    await bagDrawer.getByText(/warm myrrh steadies your nerves/i).waitFor({ timeout: 5_000 });
    await assertDialogFocusTrapAndRestore(
      playerPage,
      bagDrawer,
      playerBagBtn,
      'Web Player Bag Drawer',
    );
    stageDFocusTrapsVerified += 1;

    // 2. Quest Journal Drawer (`#rpg-quests-btn`) -> verify progress counter `0 / 2` -> axe-core -> Tab trap + Esc focus restore
    const playerQuestsBtn = playerPage.locator('#rpg-quests-btn');
    await playerQuestsBtn.click();
    const questsDrawer = playerPage.locator('#rpg-quests-drawer[role="dialog"]:not([hidden])');
    await questsDrawer.waitFor({ state: 'visible', timeout: 5_000 });
    await questsDrawer.getByText(/Vigil of the Nave/i).waitFor({ timeout: 5_000 });
    await questsDrawer.getByText(/0 \/ 2/).waitFor({ timeout: 5_000 });
    await runAxe(playerPage, 'PR 11B Web Player Quest Journal Drawer open');
    await assertDialogFocusTrapAndRestore(
      playerPage,
      questsDrawer,
      playerQuestsBtn,
      'Web Player Quest Journal Drawer',
    );
    stageDFocusTrapsVerified += 1;

    // 3. Prop Action Choice Drawer -> click 3D altar-reliquary pin -> verify disabled locked option + Tab trap -> axe-core -> Digit2
    const reliquaryPin = playerPage.locator('.hotspot-pin[data-hotspot-id="altar-reliquary"]');
    await reliquaryPin.waitFor({ state: 'visible', timeout: 10_000 });
    await reliquaryPin.click();
    const propDrawer = playerPage.locator('#rpg-prop-drawer[role="dialog"]:not([hidden])');
    await propDrawer.waitFor({ state: 'visible', timeout: 5_000 });
    const lockedPropBtn = propDrawer.locator('button[data-transition-id="unlock-sigil"]');
    assert.equal(await lockedPropBtn.isDisabled(), true, 'Expected locked Abbey Sigil transition disabled');
    assert.match((await lockedPropBtn.textContent()) ?? '', /Requires: Abbey Sigil/i);
    await runAxe(playerPage, 'PR 11B Web Player Prop Action Choice Drawer open');
    await assertDialogFocusTrap(playerPage, propDrawer, 'Web Player Prop Action Choice Drawer');
    stageDFocusTrapsVerified += 1;
    await playerPage.keyboard.press('Digit2');
    await playerPage.locator('#rpg-prop-drawer').waitFor({ state: 'hidden', timeout: 5_000 });
    await playerPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: 5_000 });
    await playerPage.keyboard.press('KeyE');
    await playerPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: 5_000 });
    // PR 11C: Closed-drawer prop voice bark mounts bottom WCAG 2.1 AA Caption Pill with stripped text & >=4.5:1 contrast!
    const closedCaptionPill = playerPage.locator('#rpg-voice-caption:not([hidden])');
    await closedCaptionPill.waitFor({ state: 'visible', timeout: 5_000 });
    const closedCaptionText = (await closedCaptionPill.textContent())?.trim() ?? '';
    assert.ok(
      closedCaptionText.includes('The iron reliquary yields with a hollow chime.') &&
        !closedCaptionText.includes('{whisper}'),
      `Expected clean closed-drawer caption text, got "${closedCaptionText}"`,
    );
    await runAxe(playerPage, 'PR 11C Web Player closed-drawer WCAG 2.1 AA Voice Caption Pill');

    // 4. Saves Drawer -> axe-core audit -> Tab trap + Esc focus restore -> Save Slot 1 -> Copy CW1. Code -> Load Slot 1 cleanly!
    const playerSavesBtn = playerPage.locator('#rpg-saves-btn');
    await playerSavesBtn.click();
    const savesDrawer = playerPage.locator('#rpg-saves-drawer[role="dialog"]:not([hidden])');
    await savesDrawer.waitFor({ state: 'visible', timeout: 15_000 });
    await savesDrawer.getByText(/Browser Saves Active/i).waitFor({ timeout: 15_000 });
    await runAxe(playerPage, 'PR 11B Web Player Saves Drawer open');
    await assertDialogFocusTrapAndRestore(
      playerPage,
      savesDrawer,
      playerSavesBtn,
      'Web Player Saves Drawer',
    );
    stageDFocusTrapsVerified += 1;
    await playerSavesBtn.click();
    await savesDrawer.waitFor({ state: 'visible', timeout: 15_000 });
    await savesDrawer.getByRole('button', { name: /Save to Slot 1/i }).click();
    await savesDrawer.getByRole('button', { name: /Load Slot 1/i }).waitFor({ timeout: 15_000 });
    await savesDrawer.getByRole('button', { name: /Copy CW1\. Code/i }).click();
    await playerPage.waitForFunction(
      () => (document.getElementById('cw-save-code-input') as HTMLTextAreaElement | null)?.value.startsWith('CW1.'),
      { timeout: 15_000 },
    );
    await savesDrawer.getByRole('button', { name: /Load Slot 1/i }).click();
    await playerPage.locator('#rpg-saves-drawer').waitFor({ state: 'hidden', timeout: 15_000 });
    await playerPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: 15_000 });

    // Click projected 3D portal plaque -> transitions into unbaked room -> verify 2D Anchor Vignette fallback
    await playerPortalPlaque.click();
    await playerPage.locator('#anchor-fallback:not([hidden])').waitFor({ state: 'visible', timeout: 10_000 });
    const fallbackRoomTitle = (await playerPage.locator('#anchor-room-name').textContent())?.trim() ?? '';
    assert.ok(
      fallbackRoomTitle.length > 0 && !/Chapel Nave/i.test(fallbackRoomTitle),
      `Expected 2D fallback room title after portal transition, got "${fallbackRoomTitle}"`,
    );
    await runAxe(playerPage, 'non-root subpath static player 2D anchor fallback room');
    const playerCspViolations = await playerPage.evaluate(() => {
      const win = window as unknown as Record<string, unknown>;
      return (win.__charterCspViolations as CspViolationRecord[] | undefined) ?? [];
    });
    await playerPage.close();

    // 7B. Phase 6 Interactive 3-Room MIT Demo Subpath E2E (/charter-worlds/demo/index.html) + PR 11B Zero-Touch Storage Getter Spy
    const walkthroughSpyContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    await walkthroughSpyContext.addInitScript(() => {
      const win = window as unknown as Record<string, unknown>;
      win.__charterCspViolations = [];
      win.__charterStorageTouches = 0;
      document.addEventListener('securitypolicyviolation', (ev) => {
        (win.__charterCspViolations as Array<Record<string, unknown>>).push({
          violatedDirective: ev.violatedDirective,
          blockedURI: ev.blockedURI,
        });
      });
      for (const prop of ['localStorage', 'sessionStorage', 'indexedDB'] as const) {
        const orig = Object.getOwnPropertyDescriptor(window, prop);
        try {
          Object.defineProperty(window, prop, {
            configurable: true,
            get() {
              win.__charterStorageTouches = Number(win.__charterStorageTouches ?? 0) + 1;
              return orig?.get ? orig.get.call(window) : orig?.value;
            },
          });
        } catch {
          // ignore non-configurable engine edge
        }
      }
    });
    const demoPage = await walkthroughSpyContext.newPage();
    await demoPage.bringToFront();
    demoPage.on('console', (msg) => {
      if (msg.type() === 'error') demoConsoleErrors.push(msg.text());
    });
    demoPage.on('pageerror', (err) => {
      demoPageErrors.push(err.message);
    });
    demoPage.on('worker', (worker) => {
      demoWorkerUrls.push(worker.url());
    });

    const demoResp = await demoPage.goto(phase6DemoSubpathUrl, { waitUntil: 'networkidle' });
    assert.ok(demoResp && demoResp.ok(), `Expected HTTP 200 on ${phase6DemoSubpathUrl}`);

    const demoEnterBtn = demoPage.getByRole('button', { name: /Enter Cloister Chapel Demo/i });
    await demoEnterBtn.waitFor({ timeout: 15_000 });
    await demoEnterBtn.click();
    await demoPage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: 15_000 });

    // Room 1: Cloister Courtyard (WebGL2 3DGS ~20.4k thin-surfel .spz + HiDPI canvas + WalkGrid + 3D Lantern Pedestal)
    await demoPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: 15_000 });
    const phase6CourtyardStatus = (await demoPage.locator('#stage-status').textContent())?.trim() ?? '';
    assert.match(phase6CourtyardStatus, /LIVE 3DGS · WebGL2 · .*2\d\.\dk splats/i);
    assert.equal((await demoPage.locator('#clue-badge').textContent())?.trim(), 'Clues 0/3');

    // Verify desktop HiDPI ResizeObserver matched #splat-canvas backing store to #viewport-frame CSS dimensions
    const desktopCanvasCheck = await demoPage.evaluate(() => {
      const frame = document.getElementById('viewport-frame');
      const canvas = document.getElementById('splat-canvas') as HTMLCanvasElement | null;
      if (!frame || !canvas) return null;
      const rect = frame.getBoundingClientRect();
      return {
        cssW: rect.width,
        cssH: rect.height,
        backingW: canvas.width,
        backingH: canvas.height,
      };
    });
    assert.ok(desktopCanvasCheck, 'Expected #viewport-frame and #splat-canvas on desktop demo');
    assert.ok(
      Math.abs(desktopCanvasCheck.backingW - Math.round(desktopCanvasCheck.cssW)) <= 4 &&
        Math.abs(desktopCanvasCheck.backingH - Math.round(desktopCanvasCheck.cssH)) <= 4,
      `Expected desktop backing store to track #viewport-frame CSS size, got ${JSON.stringify(desktopCanvasCheck)}`,
    );
    await runAxe(demoPage, 'phase6 demo courtyard 3DGS');

    // Phase 7B: Hold strafe-right (KeyD) into Cloister Courtyard east WalkGrid wall, verify player stays contained & WebGL2 stays healthy, then reset pose (KeyR)
    await demoPage.keyboard.down('KeyD');
    await demoPage.waitForTimeout(900);
    await demoPage.keyboard.up('KeyD');
    assert.match((await demoPage.locator('#room-badge').textContent()) ?? '', /Cloister Courtyard/i);
    assert.match((await demoPage.locator('#stage-status').textContent()) ?? '', /LIVE 3DGS · WebGL2/i);
    await demoPage.keyboard.press('KeyR');
    await demoPage.waitForTimeout(150);

    // Locked Chapel Archway blocks traversal and announces lockedMessage via aria-live="polite"
    await demoPage.locator('#exit-bar button', { hasText: /Chapel Archway/i }).click();
    const lockedAnnouncement = (await demoPage.locator('#narration-bar').textContent())?.trim() ?? '';
    assert.match(lockedAnnouncement, /Inspect the Lantern Pedestal/i);
    assert.match((await demoPage.locator('#room-badge').textContent()) ?? '', /Cloister Courtyard/i);

    // Click 3D Lantern Pedestal hotspot -> XSS-safe Lore Card opens + Clues 1/3 + unlocks Chapel Archway
    const lanternPin = demoPage.locator('.hotspot-pin[data-hotspot-id="lantern-pedestal"]');
    await lanternPin.waitFor({ state: 'visible', timeout: 10_000 });
    await lanternPin.click();
    await demoPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal((await demoPage.locator('#clue-badge').textContent())?.trim(), 'Clues 1/3');
    await runAxe(demoPage, 'phase6 demo lore card open');
    await demoPage.keyboard.press('KeyE');
    await demoPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: 5_000 });

    // Room 2: Activate unlocked Chapel Archway -> Chapel Nave (2nd 3DGS room ~21.8k thin-surfel .spz) -> Altar Ledger (Clues 2/3)
    await demoPage.locator('#exit-bar button', { hasText: /Chapel Archway/i }).click();
    await demoPage.waitForFunction(
      () => /Chapel Nave/i.test(document.getElementById('room-badge')?.textContent ?? ''),
      { timeout: 10_000 },
    );
    await demoPage.waitForFunction(
      () => /21\.\dk splats/i.test(document.getElementById('stage-status')?.textContent ?? ''),
      { timeout: 15_000 },
    );
    const phase6NaveStatus = (await demoPage.locator('#stage-status').textContent())?.trim() ?? '';
    const altarPin = demoPage.locator('.hotspot-pin[data-hotspot-id="altar-ledger"]');
    await altarPin.waitFor({ state: 'visible', timeout: 10_000 });
    await altarPin.click();
    await demoPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal((await demoPage.locator('#clue-badge').textContent())?.trim(), 'Clues 2/3');
    await demoPage.keyboard.press('KeyE');
    await demoPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: 5_000 });

    // Room 3: Descend to Crypt Threshold (3rd 3DGS room ~17.9k thin-surfel .spz + 3D Sealed Reliquary pin -> Clues 3/3)
    await demoPage.locator('#exit-bar button', { hasText: /Crypt Threshold/i }).click();
    await demoPage.waitForFunction(
      () => /Crypt Threshold/i.test(document.getElementById('room-badge')?.textContent ?? ''),
      { timeout: 10_000 },
    );
    await demoPage.waitForFunction(
      () => /17\.9k splats/i.test(document.getElementById('stage-status')?.textContent ?? ''),
      { timeout: 15_000 },
    );
    await runAxe(demoPage, 'phase6 demo crypt 3DGS');

    const reliquaryDemoPin = demoPage.locator('.hotspot-pin[data-hotspot-id="sealed-reliquary"]');
    await reliquaryDemoPin.waitFor({ state: 'visible', timeout: 10_000 });
    await reliquaryDemoPin.click();
    await demoPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal((await demoPage.locator('#clue-badge').textContent())?.trim(), 'Clues 3/3');
    await demoPage.keyboard.press('KeyE');
    await demoPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: 5_000 });

    // SVG Town Map (`#map-toggle-btn` / `M` key) shows all 3 visited rooms + dialog keyboard contract (role=dialog, Tab trap, Escape focus restore)
    const mapToggleBtn = demoPage.locator('#map-toggle-btn');
    await mapToggleBtn.click();
    const mapDrawer = demoPage.locator('#map-drawer:not([hidden])');
    await mapDrawer.waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(await mapDrawer.getAttribute('role'), 'dialog', 'Expected #map-drawer role="dialog"');
    assert.equal(await mapDrawer.getAttribute('aria-modal'), 'true', 'Expected #map-drawer aria-modal="true"');
    const mapSvgText = (await demoPage.locator('#map-svg-host svg').textContent()) ?? '';
    assert.ok(
      mapSvgText.includes('Cloister Cour') &&
        mapSvgText.includes('Chapel Nave') &&
        mapSvgText.includes('Crypt Thresho'),
      `Expected all 3 visited rooms on SVG Town Map, got: "${mapSvgText}"`,
    );
    await runAxe(demoPage, 'phase6 demo SVG town map drawer');
    await assertDialogFocusTrapAndRestore(
      demoPage,
      mapDrawer,
      mapToggleBtn,
      'Web Player #map-drawer',
    );
    stageDFocusTrapsVerified += 1;

    // Quality preset switch (64k / 262k) cleanly accepted without error
    await demoPage.locator('#quality-select').selectOption('low');
    assert.equal(await demoPage.locator('#quality-select').inputValue(), 'low');
    await demoPage.locator('#quality-select').selectOption('standard');
    assert.equal(await demoPage.locator('#quality-select').inputValue(), 'standard');

    // Deep-link `#room=chapel-nave` + `[Reset]` -> returns cleanly to Cloister Courtyard, Clues 0/3, flags cleared
    const deepLinkPage = await context.newPage();
    await deepLinkPage.bringToFront();
    deepLinkPage.on('console', (msg) => {
      if (msg.type() === 'error') demoConsoleErrors.push(msg.text());
    });
    deepLinkPage.on('pageerror', (err) => {
      demoPageErrors.push(err.message);
    });
    const deepResp = await deepLinkPage.goto(`${phase6DemoSubpathUrl}#room=chapel-nave`, {
      waitUntil: 'networkidle',
    });
    assert.ok(deepResp && deepResp.ok(), 'Expected HTTP 200 on #room=chapel-nave deep link');
    await deepLinkPage.getByRole('button', { name: /Enter Cloister Chapel Demo/i }).click();
    await deepLinkPage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: 15_000 });
    await deepLinkPage.waitForFunction(
      () => /Chapel Nave/i.test(document.getElementById('room-badge')?.textContent ?? ''),
      { timeout: 10_000 },
    );
    await deepLinkPage.locator('#reset-world-btn').click();
    await deepLinkPage.waitForFunction(
      () => /Cloister Courtyard/i.test(document.getElementById('room-badge')?.textContent ?? ''),
      { timeout: 10_000 },
    );
    assert.equal((await deepLinkPage.locator('#clue-badge').textContent())?.trim(), 'Clues 0/3');
    // Confirm Chapel Archway is locked again after [Reset] and zero web storage was written
    await deepLinkPage.locator('#exit-bar button', { hasText: /Chapel Archway/i }).click();
    assert.match(
      (await deepLinkPage.locator('#narration-bar').textContent()) ?? '',
      /Inspect the Lantern Pedestal/i,
    );
    const storageCheck = await deepLinkPage.evaluate(() => ({
      ls: window.localStorage.length,
      ss: window.sessionStorage.length,
    }));
    assert.deepEqual(storageCheck, { ls: 0, ss: 0 }, 'Standalone Web Player must never write web storage');

    // Confirm zero storage getter touches across the entire pure walkthrough session!
    const pureWalkthroughTouches = await demoPage.evaluate(
      () => Number((window as unknown as Record<string, unknown>).__charterStorageTouches ?? -1),
    );
    assert.equal(
      pureWalkthroughTouches,
      0,
      `Pure walkthrough world must touch 0 localStorage/sessionStorage/indexedDB getters; got ${pureWalkthroughTouches}`,
    );
    const demoCspViolations = await demoPage.evaluate(() => {
      const win = window as unknown as Record<string, unknown>;
      return (win.__charterCspViolations as CspViolationRecord[] | undefined) ?? [];
    });
    await demoPage.close();
    const deepCspViolations = await deepLinkPage.evaluate(() => {
      const win = window as unknown as Record<string, unknown>;
      return (win.__charterCspViolations as CspViolationRecord[] | undefined) ?? [];
    });
    await deepLinkPage.close();

    // Confirm zero storage getter touches on an `ephemeral` RPG world even after opening Bag, Quests, and Saves!
    const ephemeralPage = await walkthroughSpyContext.newPage();
    await ephemeralPage.bringToFront();
    const ephemeralConsoleErrors: string[] = [];
    const ephemeralErrors: string[] = [];
    ephemeralPage.on('console', (msg) => {
      if (msg.type() === 'error') ephemeralConsoleErrors.push(msg.text());
    });
    ephemeralPage.on('pageerror', (err) => ephemeralErrors.push(err.message));
    const ephResp = await ephemeralPage.goto(`${staticServer.url}/demo-ephemeral/index.html`, {
      waitUntil: 'networkidle',
    });
    assert.ok(ephResp && ephResp.ok(), 'Expected HTTP 200 on demo-ephemeral/index.html');
    await ephemeralPage.getByRole('button', { name: /Enter Chapel Threshold/i }).click();
    await ephemeralPage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: 10_000 });
    await ephemeralPage.locator('#rpg-saves-btn').waitFor({ state: 'visible', timeout: 10_000 });
    await ephemeralPage.locator('#rpg-saves-btn').click();
    await ephemeralPage.getByText(/Portable Saves Only \(Ephemeral World\)/i).waitFor({ timeout: 15_000 });
    await ephemeralPage.keyboard.press('Escape');
    const ephemeralStorageTouches = await ephemeralPage.evaluate(
      () => Number((window as unknown as Record<string, unknown>).__charterStorageTouches ?? -1),
    );
    assert.equal(
      ephemeralStorageTouches,
      0,
      `Ephemeral RPG world must touch 0 localStorage/sessionStorage/indexedDB getters; got ${ephemeralStorageTouches}`,
    );
    const ephemeralCspViolations = await ephemeralPage.evaluate(() => {
      const win = window as unknown as Record<string, unknown>;
      return (win.__charterCspViolations as CspViolationRecord[] | undefined) ?? [];
    });
    assert.deepEqual(
      ephemeralCspViolations,
      [],
      `Expected 0 CSP violations on ephemeral world: ${JSON.stringify(ephemeralCspViolations)}`,
    );
    assert.deepEqual(
      ephemeralConsoleErrors,
      [],
      `Unexpected console.error on ephemeral world: ${JSON.stringify(ephemeralConsoleErrors)}`,
    );
    assert.deepEqual(ephemeralErrors, [], `Unexpected pageerror on ephemeral world: ${JSON.stringify(ephemeralErrors)}`);
    await ephemeralPage.close();

    // 7B-ii. PR 11B Sandboxed Null-Origin Iframe (<iframe sandbox="allow-scripts">) Fallback Verification
    const sandboxPage = await context.newPage();
    if (browserEngine === 'webkit') {
      await sandboxPage.addInitScript(() => {
        if (window.self !== window.top) {
          for (const prop of ['localStorage', 'indexedDB'] as const) {
            try {
              Object.defineProperty(window, prop, {
                configurable: true,
                get() {
                  throw new DOMException('The operation is insecure.', 'SecurityError');
                },
              });
            } catch {
              // ignore
            }
          }
        }
      });
    }
    const sandboxConsoleErrors: string[] = [];
    const sandboxPageErrors: string[] = [];
    sandboxPage.on('console', (msg) => {
      if (msg.type() === 'error') sandboxConsoleErrors.push(msg.text());
    });
    sandboxPage.on('pageerror', (err) => {
      sandboxPageErrors.push(err.message);
    });
    const sandboxResp = await sandboxPage.goto(`${staticServer.url}/sandbox-host.html`, {
      waitUntil: 'networkidle',
    });
    assert.ok(sandboxResp && sandboxResp.ok(), 'Expected HTTP 200 on sandbox-host.html');
    const sFrame = sandboxPage.frameLocator('#sandboxed-player');
    await sFrame.getByRole('button', { name: /Enter Chapel Threshold/i }).waitFor({ timeout: 15_000 });
    await sFrame.getByRole('button', { name: /Enter Chapel Threshold/i }).click();
    await sFrame.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: 10_000 });
    await sFrame.locator('#rpg-saves-btn').waitFor({ state: 'visible', timeout: 10_000 });
    await sFrame.locator('#rpg-saves-btn').click();
    const sSavesDrawer = sFrame.locator('#rpg-saves-drawer[role="dialog"]:not([hidden])');
    await sSavesDrawer.waitFor({ state: 'visible', timeout: 15_000 });
    await sSavesDrawer.getByText(/Portable Saves Only \(Sandboxed Browser\)/i).waitFor({ timeout: 15_000 });
    await sSavesDrawer.getByRole('button', { name: /Copy CW1\. Code/i }).click();
    const sandboxCode = await sSavesDrawer.locator('#cw-save-code-input').inputValue();
    assert.ok(sandboxCode.startsWith('CW1.'), `Expected valid CW1. code in sandbox iframe, got "${sandboxCode}"`);
    await sSavesDrawer.getByRole('button', { name: /Load CW1\. Code/i }).click();
    await sFrame.locator('#rpg-saves-drawer').waitFor({ state: 'hidden', timeout: 15_000 });
    assert.deepEqual(
      sandboxConsoleErrors,
      [],
      `Expected 0 console.error messages inside sandbox="allow-scripts" iframe, got: ${JSON.stringify(sandboxConsoleErrors)}`,
    );
    assert.deepEqual(
      sandboxPageErrors,
      [],
      `Expected 0 uncaught SecurityErrors/pageerrors inside sandbox="allow-scripts" iframe, got: ${JSON.stringify(sandboxPageErrors)}`,
    );
    await sandboxPage.close();

    // 7D. PR 12B: 3-Browser WCAG 2.1 AA Encounter HUD, 5-Slot Equipment Loadout & NPC Disposition Pill E2E
    const combatPage = await context.newPage();
    await combatPage.bringToFront();
    const combatConsoleErrors: string[] = [];
    const combatPageErrors: string[] = [];
    combatPage.on('console', (msg) => {
      if (msg.type() === 'error') combatConsoleErrors.push(msg.text());
    });
    combatPage.on('pageerror', (err) => {
      combatPageErrors.push(err.message);
    });
    const combatUrl = `${staticServer.url}/demo-combat/index.html`;
    const combatResp = await combatPage.goto(combatUrl, { waitUntil: 'networkidle' });
    assert.ok(combatResp && combatResp.ok(), `Expected HTTP 200 on ${combatUrl}`);
    await combatPage.getByRole('button', { name: /Enter Chapel Threshold/i }).click();
    await combatPage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: 15_000 });
    await combatPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: 15_000 });

    // 1. 5-Slot Equipment Loadout inside Bag (I): axe-core -> Equip Warden Mace -> verify effective Might 7 (4+3)
    await combatPage.keyboard.press('KeyI');
    const cBag = combatPage.locator('#rpg-bag-drawer[role="dialog"]:not([hidden])');
    await cBag.waitFor({ state: 'visible', timeout: 5_000 });
    await cBag.getByText(/Equipped Loadout \(5 Slots\)/i).waitFor({ timeout: 5_000 });
    await runAxe(combatPage, 'PR 12B Bag Drawer 5-Slot Equipment Loadout');
    await cBag.getByRole('button', { name: 'Equip Warden Mace' }).click();
    await cBag.getByText(/Might 7 \(4\+3\)/i).waitFor({ timeout: 5_000 });
    await runAxe(combatPage, 'PR 12B Bag Drawer after Equipping Weapon');
    await combatPage.keyboard.press('Escape');
    await combatPage.locator('#rpg-bag-drawer').waitFor({ state: 'hidden', timeout: 5_000 });

    // 2. Dialogue Drawer NPC Disposition Pill + [Confront] button on parleyable hostile
    const sentinelPin = combatPage.locator('.occupant-pin[data-occupant-id="oathbound-sentinel"]');
    await sentinelPin.waitFor({ state: 'visible', timeout: 10_000 });
    const acolytePin = combatPage.locator('.occupant-pin[data-occupant-id="hollow-acolyte"]');
    await acolytePin.waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(
      await acolytePin.evaluate((el) => el.classList.contains('hostile')),
      true,
      'Expected direct hostile pin to carry .hostile class',
    );
    await sentinelPin.click();
    const cDlg = combatPage.locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])');
    await cDlg.waitFor({ state: 'visible', timeout: 5_000 });
    await cDlg.getByText(/Disposition: Neutral/i).waitFor({ timeout: 5_000 });
    await runAxe(combatPage, 'PR 12B Dialogue Drawer with Disposition Pill and Confront');

    // 3. Click [Confront] -> WCAG 2.1 AA Encounter HUD opens (0-stamina auto-focuses Guard, Saves disabled)
    await cDlg.getByRole('button', { name: /Confront Oathbound Sentinel/i }).click();
    const encHud = combatPage.locator('#rpg-encounter-hud[role="dialog"]:not([hidden])');
    await encHud.waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(
      await combatPage.locator('#rpg-saves-btn').isDisabled(),
      true,
      'Expected Saves button disabled while encounter is active',
    );
    // 0-stamina focus preservation: Strike has aria-disabled="true" (NOT disabled) & focus sits on Guard (never body!)
    const strikeAriaDisabled = await encHud
      .locator('[data-enc-verb="attack"]')
      .getAttribute('aria-disabled');
    assert.equal(strikeAriaDisabled, 'true', 'Expected Strike aria-disabled="true" at 0 stamina');
    const activeVerb0 = await combatPage.evaluate(
      () => (document.activeElement as HTMLElement | null)?.dataset?.encVerb ?? null,
    );
    assert.equal(activeVerb0, 'guard', 'Expected 0-stamina focus auto-advanced to Guard (never body)');
    await runAxe(combatPage, 'PR 12B Encounter HUD multi-target + 0-stamina state');
    await assertDialogFocusTrap(combatPage, encHud, 'Web Player Encounter HUD');
    stageDFocusTrapsVerified += 1;

    // Stage D reduced-motion check on Web Player while Encounter HUD + .cw-enc-vignette are mounted
    await combatPage.emulateMedia({ reducedMotion: 'reduce' });
    await assertReducedMotionCollapsed(combatPage, 'Web Player Encounter HUD + vignette reduced-motion');
    await combatPage.emulateMedia({ reducedMotion: 'no-preference' });

    // 4. Multi-target radiogroup ArrowRight cycling (separate from Tab)
    await encHud.locator('[role="radio"]').first().focus();
    await combatPage.keyboard.press('ArrowRight');
    const secondChecked = await encHud
      .locator('[role="radio"]')
      .nth(1)
      .getAttribute('aria-checked');
    assert.equal(secondChecked, 'true', 'Expected ArrowRight in radiogroup to select second hostile');

    // 5. Inline consumable picker [4] -> axe-core -> Escape restores focus to [4]
    await combatPage.keyboard.press('Digit4');
    await encHud.locator('.cw-enc-item-picker:not([hidden])').waitFor({ state: 'visible', timeout: 5_000 });
    await runAxe(combatPage, 'PR 12B Encounter HUD consumable picker open');
    await combatPage.keyboard.press('Escape');
    await encHud.locator('.cw-enc-item-picker').waitFor({ state: 'hidden', timeout: 5_000 });
    const restoredVerb = await combatPage.evaluate(
      () => (document.activeElement as HTMLElement | null)?.dataset?.encVerb ?? null,
    );
    assert.equal(restoredVerb, 'use', 'Expected Escape from item picker to restore focus to [4] Use Item');

    // 6. Drive to Defeat Recovery bar via [2] Guard (two high-might enemies defeat 8 HP player) -> axe-core -> [1] Rewind
    for (let step = 0; step < 6; step++) {
      const hasDefeat = await encHud.locator('[data-enc-verb="rewind"]').isVisible();
      if (hasDefeat) break;
      await combatPage.keyboard.press('Digit2');
      await combatPage.waitForTimeout(100);
    }
    await encHud.locator('[data-enc-verb="rewind"]').waitFor({ state: 'visible', timeout: 5_000 });
    await runAxe(combatPage, 'PR 12B Encounter HUD Defeat Recovery bar');
    await combatPage.keyboard.press('Digit1');
    await combatPage.locator('#rpg-encounter-hud').waitFor({ state: 'hidden', timeout: 5_000 });
    assert.equal(
      await combatPage.locator('#rpg-saves-btn').isDisabled(),
      false,
      'Expected Saves button re-enabled after Rewind Before Encounter',
    );
    const combatCspViolations = await combatPage.evaluate(() => {
      const win = window as unknown as Record<string, unknown>;
      return (win.__charterCspViolations as CspViolationRecord[] | undefined) ?? [];
    });
    assert.deepEqual(combatCspViolations, [], 'Expected 0 CSP violations on PR 12B combat player');
    assert.deepEqual(combatConsoleErrors, [], 'Expected 0 console errors on PR 12B combat player');
    assert.deepEqual(combatPageErrors, [], 'Expected 0 page errors on PR 12B combat player');
    await combatPage.close();

    // 7E. PR 12D: Two-Route 3-Browser E2E on Exported `init --demo --living` (The Chapel Threshold)
    const livingDemoUrl = `${staticServer.url}/charter-worlds/living-demo/index.html`;
    const livingConsoleErrors: string[] = [];
    const livingPageErrors: string[] = [];
    const livingHttpErrors: string[] = [];

    // --- Route A: Out-of-order quest, Bag (I) equip, Defeat -> [1] Rewind recovery, Tactical Combat Victory, Crypt Threshold ---
    const routeAContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await routeAContext.addInitScript(() => {
      const win = window as unknown as Record<string, unknown>;
      win.__charterCspViolations = [];
      document.addEventListener('securitypolicyviolation', (ev) => {
        (win.__charterCspViolations as Array<Record<string, unknown>>).push({
          violatedDirective: ev.violatedDirective,
          blockedURI: ev.blockedURI,
        });
      });
    });
    const routeAPage = await routeAContext.newPage();
    routeAPage.on('console', (msg) => {
      if (msg.type() === 'error') livingConsoleErrors.push(`routeA: ${msg.text()}`);
    });
    routeAPage.on('pageerror', (err) => livingPageErrors.push(`routeA: ${err.message}`));
    routeAPage.on('response', (resp) => {
      if (resp.status() >= 400) livingHttpErrors.push(`routeA HTTP ${resp.status()} ${resp.url()}`);
    });
    const routeAResp = await routeAPage.goto(livingDemoUrl, { waitUntil: 'networkidle' });
    assert.ok(routeAResp && routeAResp.ok(), `Expected HTTP 200 on ${livingDemoUrl}`);
    await routeAPage.getByRole('button', { name: /Enter The Chapel Threshold/i }).click();
    await routeAPage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: 10_000 });
    await routeAPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: 20_000 });
    await assertWebglCanvasNonBlank(
      routeAPage,
      `Cloister Courtyard demo WebGL2 canvas (${browserEngine})`,
      'canvas#splat-canvas',
    );
    await runAxe(routeAPage, 'PR 12D Living Showcase Cloister Courtyard 3DGS + standees + 2-frame props');

    // Open Lantern Pedestal (2-frame prop-strip) -> sets nave_key + grants Lantern, 2x Tonic, Votive Seal
    const livingLanternA = routeAPage.locator('.hotspot-pin[data-hotspot-id="lantern-pedestal"]');
    await livingLanternA.waitFor({ state: 'visible', timeout: 15_000 });
    await livingLanternA.click();
    await routeAPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: 10_000 });
    await routeAPage.keyboard.press('KeyE');
    await routeAPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: 10_000 });

    // Present Votive Seal to Brother Anselm -> grants Warden's Mace + Cloister Hauberk
    const anselmPinA = routeAPage.locator('.occupant-pin[data-occupant-id="brother-anselm"]');
    await anselmPinA.waitFor({ state: 'visible', timeout: 15_000 });
    await anselmPinA.click();
    await routeAPage.locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])').waitFor({ state: 'visible', timeout: 10_000 });
    await routeAPage.keyboard.press('Digit1');
    await routeAPage.locator('#rpg-dialogue-drawer').getByText(/Warden's Mace/i).waitFor({ timeout: 10_000 });
    await routeAPage.keyboard.press('Escape');
    await routeAPage.locator('#rpg-dialogue-drawer').waitFor({ state: 'hidden', timeout: 10_000 });

    // Speak with Sister Mara AFTER taking nave_key -> offers quest & reconciles stage 1 -> stage 2
    const maraPinA = routeAPage.locator('.occupant-pin[data-occupant-id="sister-mara"]');
    await maraPinA.waitFor({ state: 'visible', timeout: 15_000 });
    await maraPinA.click();
    await routeAPage.locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])').waitFor({ state: 'visible', timeout: 10_000 });
    await routeAPage.keyboard.press('Escape');
    await routeAPage.locator('#rpg-dialogue-drawer').waitFor({ state: 'hidden', timeout: 10_000 });

    // Enter Chapel Nave -> verify Crypt Threshold exit is locked by Oathbound Sentinel
    await routeAPage.locator('#exit-bar button', { hasText: /Chapel Archway/i }).click();
    await routeAPage.waitForFunction(
      () => /Chapel Nave/i.test(document.getElementById('room-badge')?.textContent ?? ''),
      { timeout: 15_000 },
    );
    await routeAPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: 20_000 });
    const cryptExitBtnA = routeAPage.locator('#exit-bar button', { hasText: /Crypt Threshold/i });
    assert.equal(
      await cryptExitBtnA.evaluate((el) => el.classList.contains('locked')),
      true,
      'Expected nave--crypt exit locked until Oathbound Sentinel is resolved',
    );

    // 1. Test Defeat -> [1] Rewind Before Encounter recovery (unequipped, drink 1x tonic, then guard to defeat)
    const livingSentinelA = routeAPage.locator('.occupant-pin[data-occupant-id="oathbound-sentinel"]');
    await livingSentinelA.waitFor({ state: 'visible', timeout: 15_000 });
    await livingSentinelA.click();
    await routeAPage.locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])').waitFor({ state: 'visible', timeout: 10_000 });
    await routeAPage.keyboard.press('Digit1'); // Draw weapon — [Confront]
    const encHudA = routeAPage.locator('#rpg-encounter-hud[role="dialog"]:not([hidden])');
    await encHudA.waitFor({ state: 'visible', timeout: 10_000 });
    let drankInTestDefeat = false;
    for (let step = 0; step < 22; step++) {
      if (await encHudA.locator('[data-enc-verb="rewind"]').isVisible()) break;
      if (!drankInTestDefeat && step === 1) {
        await routeAPage.keyboard.press('Digit4');
        const tonicBtn = encHudA.locator('.cw-enc-item-btn[data-item-id="monastery-tonic"]');
        await tonicBtn.waitFor({ state: 'visible', timeout: 5_000 });
        await tonicBtn.click();
        drankInTestDefeat = true;
      } else {
        await routeAPage.keyboard.press('Digit2');
      }
      await routeAPage.waitForTimeout(80);
    }
    await encHudA.locator('[data-enc-verb="rewind"]').waitFor({ state: 'visible', timeout: 10_000 });
    await routeAPage.keyboard.press('Digit1'); // [1] Rewind Before Encounter
    await routeAPage.locator('#rpg-encounter-hud').waitFor({ state: 'hidden', timeout: 10_000 });

    // Verify Bag (I) restored 2x Monastery Tonic & equip Sanctified Lantern + Warden's Mace + Cloister Hauberk
    await routeAPage.keyboard.press('KeyI');
    const bagA = routeAPage.locator('#rpg-bag-drawer[role="dialog"]:not([hidden])');
    await bagA.waitFor({ state: 'visible', timeout: 10_000 });
    await bagA.getByText(/Monastery Tonic ×2/i).waitFor({ timeout: 10_000 });
    await bagA.getByRole('button', { name: 'Equip Sanctified Lantern' }).click();
    await bagA.getByRole('button', { name: "Equip Warden's Mace" }).click();
    await bagA.getByRole('button', { name: 'Equip Cloister Hauberk' }).click();
    await routeAPage.keyboard.press('Escape');
    await routeAPage.locator('#rpg-bag-drawer').waitFor({ state: 'hidden', timeout: 10_000 });

    // Decipher Vesper Altar (boosted by +2 Will from Sanctified Lantern) & equip Vesper Charm
    const altarPinA = routeAPage.locator('.hotspot-pin[data-hotspot-id="altar-ledger"]');
    await altarPinA.waitFor({ state: 'visible', timeout: 15_000 });
    await altarPinA.click();
    await routeAPage.locator('#rpg-prop-drawer[role="dialog"]:not([hidden])').waitFor({ state: 'visible', timeout: 10_000 });
    await routeAPage.keyboard.press('Digit1');
    await routeAPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: 10_000 });
    await routeAPage.keyboard.press('KeyE');
    await routeAPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: 10_000 });

    await routeAPage.keyboard.press('KeyI');
    await bagA.waitFor({ state: 'visible', timeout: 10_000 });
    await bagA.getByRole('button', { name: 'Equip Vesper Charm' }).click();
    await bagA.getByText(/Might 7 \(4\+3\)/i).waitFor({ timeout: 10_000 });
    await bagA.getByText(/Will 6 \(3\+3\)/i).waitFor({ timeout: 10_000 });
    await routeAPage.keyboard.press('Escape');
    await routeAPage.locator('#rpg-bag-drawer').waitFor({ state: 'hidden', timeout: 10_000 });

    // 2. Defeat Oathbound Sentinel & Hollow Acolyte in tactical combat via keyboard controls
    await livingSentinelA.click();
    const sentDlgA = routeAPage.locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])');
    await sentDlgA.waitFor({ state: 'visible', timeout: 10_000 });
    await sentDlgA.getByRole('button', { name: /Confront Oathbound Sentinel/i }).click();
    await encHudA.waitFor({ state: 'visible', timeout: 10_000 });
    await runAxe(routeAPage, 'PR 12D Living Showcase Tactical Combat Encounter HUD');

    for (let turn = 0; turn < 20; turn++) {
      if (await encHudA.locator('[data-enc-verb="continue"]').isVisible()) break;
      const strikeDisabled =
        (await encHudA.locator('[data-enc-verb="attack"]').getAttribute('aria-disabled')) === 'true';
      if (strikeDisabled) {
        await routeAPage.keyboard.press('Digit2');
      } else {
        await routeAPage.keyboard.press('Digit1');
      }
      await routeAPage.waitForTimeout(80);
    }
    await encHudA.locator('[data-enc-verb="continue"]').waitFor({ state: 'visible', timeout: 10_000 });
    await routeAPage.keyboard.press('Enter');
    await routeAPage.locator('#rpg-encounter-hud').waitFor({ state: 'hidden', timeout: 10_000 });

    // Verify nave--crypt unblocked, defeated Sentinel hidden, enter Crypt Threshold & inspect Sealed Reliquary
    assert.equal(
      await cryptExitBtnA.evaluate((el) => el.classList.contains('locked')),
      false,
      'Expected nave--crypt unlocked after defeating Oathbound Sentinel',
    );
    assert.equal(
      await routeAPage.locator('.occupant-pin[data-occupant-id="oathbound-sentinel"]').count(),
      0,
      'Expected defeated Oathbound Sentinel standee hidden',
    );
    await cryptExitBtnA.click();
    await routeAPage.waitForFunction(
      () => /Crypt Threshold/i.test(document.getElementById('room-badge')?.textContent ?? ''),
      { timeout: 15_000 },
    );
    await routeAPage.waitForFunction(
      () => /LIVE 3DGS · WebGL2 · .*17\.9k splats/i.test(document.getElementById('stage-status')?.textContent ?? ''),
      { timeout: 15_000 },
    );
    const reliquaryPinA = routeAPage.locator('.hotspot-pin[data-hotspot-id="sealed-reliquary"]');
    await reliquaryPinA.waitFor({ state: 'visible', timeout: 15_000 });
    await reliquaryPinA.click();
    await routeAPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: 10_000 });
    await routeAPage.keyboard.press('KeyE');
    await routeAPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: 10_000 });
    await runAxe(routeAPage, 'PR 12D Living Showcase Crypt Threshold 3DGS after combat victory');

    // Verify quest completed in Quests (J)
    await routeAPage.keyboard.press('KeyJ');
    const qDrawerA = routeAPage.locator('#rpg-quests-drawer[role="dialog"]:not([hidden])');
    await qDrawerA.waitFor({ state: 'visible', timeout: 10_000 });
    await qDrawerA.getByText(/Cross the Crypt Threshold/i).waitFor({ timeout: 10_000 });
    await qDrawerA.getByText('Completed', { exact: true }).waitFor({ timeout: 10_000 });
    await routeAPage.keyboard.press('Escape');
    const routeACspViolations = await routeAPage.evaluate(
      () => ((window as unknown as Record<string, unknown>).__charterCspViolations as CspViolationRecord[] | undefined) ?? [],
    );
    assert.deepEqual(routeACspViolations, [], 'Expected 0 CSP violations on PR 12D Route A');
    await routeAContext.close();

    // --- Route B: Courtyard trust + Lantern + Vesper Altar roll + Peaceful Parley + CW1. Sandboxed Save/Load + Peaceful Epilogue ---
    const routeBContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await routeBContext.addInitScript(() => {
      const win = window as unknown as Record<string, unknown>;
      win.__charterCspViolations = [];
      document.addEventListener('securitypolicyviolation', (ev) => {
        (win.__charterCspViolations as Array<Record<string, unknown>>).push({
          violatedDirective: ev.violatedDirective,
          blockedURI: ev.blockedURI,
        });
      });
    });
    const routeBPage = await routeBContext.newPage();
    routeBPage.on('console', (msg) => {
      if (msg.type() === 'error') livingConsoleErrors.push(`routeB: ${msg.text()}`);
    });
    routeBPage.on('pageerror', (err) => livingPageErrors.push(`routeB: ${err.message}`));
    routeBPage.on('response', (resp) => {
      if (resp.status() >= 400) livingHttpErrors.push(`routeB HTTP ${resp.status()} ${resp.url()}`);
    });
    const routeBResp = await routeBPage.goto(livingDemoUrl, { waitUntil: 'networkidle' });
    assert.ok(routeBResp && routeBResp.ok(), `Expected HTTP 200 on ${livingDemoUrl} (Route B)`);
    await routeBPage.getByRole('button', { name: /Enter The Chapel Threshold/i }).click();
    await routeBPage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: 10_000 });
    await routeBPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: 20_000 });

    // Open Lantern Pedestal -> Equip Sanctified Lantern (Will 5) -> Kindle Courtyard Brazier -> Present Votive Seal to Anselm (Trust >= 0.30)
    await routeBPage.locator('.hotspot-pin[data-hotspot-id="lantern-pedestal"]').click();
    await routeBPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: 10_000 });
    await routeBPage.keyboard.press('KeyE');
    await routeBPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: 10_000 });

    await routeBPage.keyboard.press('KeyI');
    const bagB = routeBPage.locator('#rpg-bag-drawer[role="dialog"]:not([hidden])');
    await bagB.waitFor({ state: 'visible', timeout: 10_000 });
    await bagB.getByRole('button', { name: 'Equip Sanctified Lantern' }).click();
    await bagB.getByText(/Will 5 \(3\+2\)/i).waitFor({ timeout: 10_000 });
    await routeBPage.keyboard.press('Escape');
    await routeBPage.locator('#rpg-bag-drawer').waitFor({ state: 'hidden', timeout: 10_000 });

    await routeBPage.locator('.hotspot-pin[data-hotspot-id="courtyard-brazier"]').click();
    await routeBPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: 10_000 });
    await routeBPage.keyboard.press('KeyE');
    await routeBPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: 10_000 });

    await routeBPage.locator('.occupant-pin[data-occupant-id="brother-anselm"]').click();
    await routeBPage.locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])').waitFor({ state: 'visible', timeout: 10_000 });
    await routeBPage.keyboard.press('Digit1'); // Present Votive Seal -> Trust +0.30
    await routeBPage.keyboard.press('Escape');
    await routeBPage.locator('#rpg-dialogue-drawer').waitFor({ state: 'hidden', timeout: 10_000 });

    // Offer quest from Sister Mara
    await routeBPage.locator('.occupant-pin[data-occupant-id="sister-mara"]').click();
    await routeBPage.locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])').waitFor({ state: 'visible', timeout: 10_000 });
    await routeBPage.keyboard.press('Escape');
    await routeBPage.locator('#rpg-dialogue-drawer').waitFor({ state: 'hidden', timeout: 10_000 });

    // Enter Chapel Nave -> Decipher Vesper Altar -> Parley peacefully past Oathbound Sentinel (`pacify-hostile`)
    await routeBPage.locator('#exit-bar button', { hasText: /Chapel Archway/i }).click();
    await routeBPage.waitForFunction(
      () => /Chapel Nave/i.test(document.getElementById('room-badge')?.textContent ?? ''),
      { timeout: 15_000 },
    );
    await routeBPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: 20_000 });

    await routeBPage.locator('.hotspot-pin[data-hotspot-id="altar-ledger"]').click();
    await routeBPage.locator('#rpg-prop-drawer[role="dialog"]:not([hidden])').waitFor({ state: 'visible', timeout: 10_000 });
    await routeBPage.keyboard.press('Digit1');
    await routeBPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: 10_000 });
    await routeBPage.keyboard.press('KeyE');
    await routeBPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: 10_000 });

    const livingSentinelB = routeBPage.locator('.occupant-pin[data-occupant-id="oathbound-sentinel"]');
    await livingSentinelB.waitFor({ state: 'visible', timeout: 15_000 });
    await livingSentinelB.click();
    const sentDlgB = routeBPage.locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])');
    await sentDlgB.waitFor({ state: 'visible', timeout: 10_000 });
    await routeBPage.keyboard.press('Digit1'); // Present Abbot's Charter
    await sentDlgB.getByText(/Invoke the Abbot's Charter/i).waitFor({ timeout: 10_000 });
    await routeBPage.keyboard.press('Digit1'); // Invoke Charter -> pacify-hostile!
    await sentDlgB.getByText(/descend to the Crypt Threshold in peace/i).waitFor({ timeout: 10_000 });
    await runAxe(routeBPage, 'PR 12D Living Showcase Peaceful Parley Dialogue');
    await routeBPage.keyboard.press('Escape');
    await routeBPage.locator('#rpg-dialogue-drawer').waitFor({ state: 'hidden', timeout: 10_000 });

    // Pacified Sentinel remains visible & Crypt Threshold is unblocked -> inspect Sealed Reliquary -> export CW1. code
    assert.equal(
      await routeBPage.locator('.occupant-pin[data-occupant-id="oathbound-sentinel"]').count(),
      1,
      'Expected pacified Oathbound Sentinel standee to remain visible at peace',
    );
    const cryptExitBtnB = routeBPage.locator('#exit-bar button', { hasText: /Crypt Threshold/i });
    assert.equal(
      await cryptExitBtnB.evaluate((el) => el.classList.contains('locked')),
      false,
      'Expected nave--crypt unlocked after peaceful parley',
    );
    await cryptExitBtnB.click();
    await routeBPage.waitForFunction(
      () => /Crypt Threshold/i.test(document.getElementById('room-badge')?.textContent ?? ''),
      { timeout: 15_000 },
    );
    await routeBPage.waitForFunction(
      () => /LIVE 3DGS · WebGL2 · .*17\.9k splats/i.test(document.getElementById('stage-status')?.textContent ?? ''),
      { timeout: 15_000 },
    );
    const reliquaryPinB = routeBPage.locator('.hotspot-pin[data-hotspot-id="sealed-reliquary"]');
    await reliquaryPinB.waitFor({ state: 'visible', timeout: 15_000 });
    await reliquaryPinB.click();
    await routeBPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: 10_000 });
    await routeBPage.keyboard.press('KeyE');
    await routeBPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: 10_000 });

    await routeBPage.locator('#rpg-saves-btn').click();
    const savesB = routeBPage.locator('#rpg-saves-drawer[role="dialog"]:not([hidden])');
    await savesB.waitFor({ state: 'visible', timeout: 15_000 });
    await savesB.getByRole('button', { name: /Copy CW1\. Code/i }).click();
    await routeBPage.waitForFunction(
      () => (document.getElementById('cw-save-code-input') as HTMLTextAreaElement | null)?.value.startsWith('CW1.'),
      { timeout: 15_000 },
    );
    const livingCw1Code = await savesB.locator('#cw-save-code-input').inputValue();
    assert.ok(livingCw1Code.startsWith('CW1.'), 'Expected valid CW1. clipboard save code on Route B');

    // PR 13A — 4-Runtime Byte-Exact stateHash + Bidirectional CW1. Cross-Decode Parity (Node <-> Chromium/Firefox/WebKit):
    // Never compare compressed CW1. base64 bytes across WebKit libz vs V8/Firefox zlib; assert exact canonical stateHash parity!
    const EXPECTED_ROUTE_B_PACK_HASH =
      '04578bf5ade251240965aafb367a3a41a2dd95eabe434662f8b247daa0fa81c6';
    const EXPECTED_ROUTE_B_LIVE_STATE_HASH = 'ab4514d5aab5f2ce9d4943b30caa5870';
    const EXPECTED_ROUTE_B_SNAPSHOT_STATE_HASH = 'fc0a1f9bbb5106f7ec5b8280086be286';
    const EXPECTED_POST_EPILOGUE_LIVE_STATE_HASH = '034757909b712d591192bc6508d3fa76';
    const EXPECTED_POST_EPILOGUE_SNAPSHOT_STATE_HASH = '98ba5d73db392a703d774e1024607c66';

    const livingDemoProject = new ProjectStore({
      worldsDir: join(livingDemoInitDir, 'worlds'),
    }).getProject('cloister-chapel-demo');
    assert.ok(livingDemoProject, 'Expected initialized cloister-chapel-demo project for Node parity check');

    // Direction 1 (Browser -> Node): Decode browser-exported CW1. in Node & assert exact Route B stateHash parity
    const browserRouteBDecoded = await decodeClipboardSaveCode(livingCw1Code, {
      expectedWorldId: livingDemoProject.id,
      expectedContentPackHash: EXPECTED_ROUTE_B_PACK_HASH,
    });
    assert.equal(
      browserRouteBDecoded.snapshot.stateHash,
      EXPECTED_ROUTE_B_SNAPSHOT_STATE_HASH,
      `4-runtime parity mismatch (${browserEngine} -> Node Route B snapshot stateHash)`,
    );
    const nodeHydratedFromBrowser = CharterRpgSession.create(livingDemoProject)!;
    await nodeHydratedFromBrowser.importClipboardCode(livingCw1Code);
    assert.equal(
      nodeHydratedFromBrowser.getStateHash(),
      EXPECTED_ROUTE_B_LIVE_STATE_HASH,
      `4-runtime parity mismatch (${browserEngine} -> Node Route B live stateHash)`,
    );
    nodeHydratedFromBrowser.dispose();

    // Direction 2 (Node -> Browser -> Node): Run Route B in Node, encode CW1. with Node zlib,
    // load that Node-encoded CW1. into the opaque sandboxed browser iframe, advance deterministic steps,
    // and verify the browser's post-epilogue stateHash matches Node byte-for-byte!
    const nodeRefSession = CharterRpgSession.create(livingDemoProject)!;
    const nodeCourtyard = livingDemoProject.rooms.find((r) => r.id === 'cloister-courtyard')!;
    const nodeNave = livingDemoProject.rooms.find((r) => r.id === 'chapel-nave')!;
    const nodeCrypt = livingDemoProject.rooms.find((r) => r.id === 'crypt-threshold')!;
    nodeRefSession.inspectHotspot(
      'cloister-courtyard',
      nodeCourtyard.interactables.find((i) => i.id === 'lantern-pedestal')!,
    );
    nodeRefSession.equipItem('sanctified-lantern');
    nodeRefSession.inspectHotspot(
      'cloister-courtyard',
      nodeCourtyard.interactables.find((i) => i.id === 'courtyard-brazier')!,
    );
    nodeRefSession.startDialogueForOccupant('brother-anselm', 'cloister-courtyard');
    nodeRefSession.chooseDialogueOption('present-votive-seal');
    nodeRefSession.closeDialogue();
    nodeRefSession.startDialogueForOccupant('sister-mara', 'cloister-courtyard');
    nodeRefSession.closeDialogue();
    nodeRefSession.moveToRoom('chapel-nave');
    nodeRefSession.executeHotspotTransition(
      'chapel-nave',
      nodeNave.interactables.find((i) => i.id === 'altar-ledger')!,
      'decipher-vesper-altar',
    );
    nodeRefSession.startDialogueForOccupant('oathbound-sentinel', 'chapel-nave');
    nodeRefSession.chooseDialogueOption('present-charter');
    nodeRefSession.chooseDialogueOption('invoke-charter');
    nodeRefSession.closeDialogue();
    nodeRefSession.moveToRoom('crypt-threshold');
    nodeRefSession.inspectHotspot(
      'crypt-threshold',
      nodeCrypt.interactables.find((i) => i.id === 'sealed-reliquary')!,
    );
    assert.equal(nodeRefSession.getStateHash(), EXPECTED_ROUTE_B_LIVE_STATE_HASH);
    const nodeEncodedRouteBCw1 = await nodeRefSession.exportClipboardCode({
      position: [0, 1.65, 0],
      yawDeg: 0,
      pitchDeg: 0,
    });
    nodeRefSession.dispose();

    const routeBCspViolations = await routeBPage.evaluate(
      () => ((window as unknown as Record<string, unknown>).__charterCspViolations as CspViolationRecord[] | undefined) ?? [],
    );
    assert.deepEqual(routeBCspViolations, [], 'Expected 0 CSP violations on PR 12D Route B');
    await routeBContext.close();

    // Import Node-encoded Route B CW1. code inside sandboxed iframe -> verify Crypt Threshold restored ->
    // advance deterministic traversal + Sister Mara peaceful epilogue -> verify post-epilogue stateHash parity!
    const livingSandboxPage = await context.newPage();
    if (browserEngine === 'webkit') {
      await livingSandboxPage.addInitScript(() => {
        if (window.self !== window.top) {
          for (const prop of ['localStorage', 'indexedDB'] as const) {
            try {
              Object.defineProperty(window, prop, {
                configurable: true,
                get() {
                  throw new DOMException('The operation is insecure.', 'SecurityError');
                },
              });
            } catch {
              // ignore
            }
          }
        }
      });
    }
    livingSandboxPage.on('console', (msg) => {
      if (msg.type() === 'error') livingConsoleErrors.push(`sandbox: ${msg.text()}`);
    });
    livingSandboxPage.on('pageerror', (err) => livingPageErrors.push(`sandbox: ${err.message}`));
    livingSandboxPage.on('response', (resp) => {
      if (resp.status() >= 400) livingHttpErrors.push(`sandbox HTTP ${resp.status()} ${resp.url()}`);
    });
    const livingSandboxResp = await livingSandboxPage.goto(
      `${staticServer.url}/sandbox-living-host.html`,
      { waitUntil: 'networkidle' },
    );
    assert.ok(livingSandboxResp && livingSandboxResp.ok(), 'Expected HTTP 200 on sandbox-living-host.html');
    const lsFrame = livingSandboxPage.frameLocator('#sandboxed-living-player');
    await lsFrame.getByRole('button', { name: /Enter The Chapel Threshold/i }).waitFor({ timeout: 15_000 });
    await lsFrame.getByRole('button', { name: /Enter The Chapel Threshold/i }).click();
    await lsFrame.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: 10_000 });
    await lsFrame.locator('#rpg-saves-btn').waitFor({ state: 'visible', timeout: 15_000 });
    await lsFrame.locator('#rpg-saves-btn').click();
    const lsSaves = lsFrame.locator('#rpg-saves-drawer[role="dialog"]:not([hidden])');
    await lsSaves.waitFor({ state: 'visible', timeout: 15_000 });
    await lsSaves.locator('#cw-save-code-input').fill(nodeEncodedRouteBCw1);
    await lsSaves.getByRole('button', { name: /Load CW1\. Code/i }).click();
    await lsFrame.locator('#rpg-saves-drawer').waitFor({ state: 'hidden', timeout: 15_000 });
    await lsFrame.locator('#room-badge').getByText(/Crypt Threshold/i).waitFor({ timeout: 15_000 });
    // Traverse back Crypt Threshold -> Chapel Nave -> Cloister Courtyard -> Sister Mara peaceful epilogue!
    await lsFrame.locator('#exit-bar button', { hasText: /Chapel Nave/i }).click();
    await lsFrame.locator('#room-badge').getByText(/Chapel Nave/i).waitFor({ timeout: 15_000 });
    await lsFrame.locator('#exit-bar button', { hasText: /Cloister Courtyard/i }).click();
    await lsFrame.locator('#room-badge').getByText(/Cloister Courtyard/i).waitFor({ timeout: 15_000 });
    const maraSandboxPin = lsFrame.locator('.occupant-pin[data-occupant-id="sister-mara"]');
    await maraSandboxPin.waitFor({ state: 'visible', timeout: 15_000 });
    await maraSandboxPin.click();
    const maraSandboxDlg = lsFrame.locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])');
    await maraSandboxDlg.waitFor({ state: 'visible', timeout: 10_000 });
    await maraSandboxDlg.getByText(/Report peaceful passage/i).click();
    await maraSandboxDlg.getByText(/mercy above iron/i).waitFor({ timeout: 10_000 });
    await maraSandboxDlg.getByRole('button', { name: /Close/i }).click();
    await lsFrame.locator('#rpg-dialogue-drawer').waitFor({ state: 'hidden', timeout: 10_000 });

    // Export post-epilogue CW1. from sandboxed browser engine & assert byte-exact stateHash parity against Node!
    await lsFrame.locator('#rpg-saves-btn').click();
    const lsSavesPost = lsFrame.locator('#rpg-saves-drawer[role="dialog"]:not([hidden])');
    await lsSavesPost.waitFor({ state: 'visible', timeout: 15_000 });
    await lsSavesPost.locator('#cw-save-code-input').fill('');
    await lsSavesPost.getByRole('button', { name: /Copy CW1\. Code/i }).click();
    let browserPostEpilogueCw1 = '';
    const postDeadline = Date.now() + 15_000;
    while (Date.now() < postDeadline) {
      browserPostEpilogueCw1 = await lsSavesPost.locator('#cw-save-code-input').inputValue();
      if (browserPostEpilogueCw1.startsWith('CW1.')) break;
      await livingSandboxPage.waitForTimeout(50);
    }
    assert.ok(
      browserPostEpilogueCw1.startsWith('CW1.'),
      'Expected post-epilogue CW1. clipboard save code from sandboxed browser',
    );
    const postEpilogueDecoded = await decodeClipboardSaveCode(browserPostEpilogueCw1, {
      expectedWorldId: livingDemoProject.id,
      expectedContentPackHash: EXPECTED_ROUTE_B_PACK_HASH,
    });
    assert.equal(
      postEpilogueDecoded.snapshot.stateHash,
      EXPECTED_POST_EPILOGUE_SNAPSHOT_STATE_HASH,
      `4-runtime parity mismatch (Node -> ${browserEngine} -> Node post-epilogue snapshot stateHash)`,
    );
    const nodePostEpilogue = CharterRpgSession.create(livingDemoProject)!;
    await nodePostEpilogue.importClipboardCode(browserPostEpilogueCw1);
    assert.equal(
      nodePostEpilogue.getStateHash(),
      EXPECTED_POST_EPILOGUE_LIVE_STATE_HASH,
      `4-runtime parity mismatch (Node -> ${browserEngine} -> Node post-epilogue live stateHash)`,
    );
    nodePostEpilogue.dispose();
    const livingSandboxCspViolations = await livingSandboxPage.evaluate(
      () => ((window as unknown as Record<string, unknown>).__charterCspViolations as CspViolationRecord[] | undefined) ?? [],
    );
    assert.deepEqual(
      livingSandboxCspViolations,
      [],
      `Expected 0 CSP violations on PR 12D living sandbox host: ${JSON.stringify(livingSandboxCspViolations)}`,
    );
    await livingSandboxPage.close();

    assert.deepEqual(livingHttpErrors, [], `Expected 0 HTTP 404/error responses on PR 12D Living Showcase: ${JSON.stringify(livingHttpErrors)}`);
    assert.deepEqual(livingConsoleErrors, [], `Expected 0 console errors on PR 12D Living Showcase: ${JSON.stringify(livingConsoleErrors)}`);
    assert.deepEqual(livingPageErrors, [], `Expected 0 page errors on PR 12D Living Showcase: ${JSON.stringify(livingPageErrors)}`);

    // 7C. Phase 8B + Showcase PR 1: Mobile Retina Touch Viewport (390x844, dpr=2, hasTouch: true; omit unsupported isMobile on Firefox)
    const mobileConsoleErrors: string[] = [];
    const mobilePageErrors: string[] = [];
    const mobileContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
      ...(browserEngine === 'firefox' ? {} : { isMobile: true }),
    });
    await mobileContext.addInitScript(() => {
      const win = window as unknown as Record<string, unknown>;
      win.__charterCspViolations = [];
      document.addEventListener('securitypolicyviolation', (ev) => {
        (win.__charterCspViolations as Array<Record<string, unknown>>).push({
          violatedDirective: ev.violatedDirective,
          blockedURI: ev.blockedURI,
        });
      });
    });
    const mobilePage = await mobileContext.newPage();
    await mobilePage.bringToFront();
    mobilePage.on('console', (msg) => {
      if (msg.type() === 'error') mobileConsoleErrors.push(msg.text());
    });
    mobilePage.on('pageerror', (err) => {
      mobilePageErrors.push(err.message);
    });
    const mobileResp = await mobilePage.goto(phase6DemoSubpathUrl, { waitUntil: 'networkidle' });
    assert.ok(mobileResp && mobileResp.ok(), 'Expected HTTP 200 on mobile standalone player');
    await mobilePage.getByRole('button', { name: /Enter Cloister Chapel Demo/i }).click();
    await mobilePage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: 15_000 });
    await mobilePage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: 15_000 });

    // Verify Retina dpr=2 HiDPI backing store + mobile pixel cap + CSS-px 3D pin alignment inside portrait viewport!
    const mobilePin = mobilePage.locator('.portal-plaque:not([hidden]), .hotspot-pin:not([hidden])').first();
    await mobilePin.waitFor({ state: 'visible', timeout: 10_000 });
    const mobileHidpiCheck = await mobilePage.evaluate(() => {
      const frame = document.getElementById('viewport-frame');
      const canvas = document.getElementById('splat-canvas') as HTMLCanvasElement | null;
      const pin = document.querySelector('.portal-plaque:not([hidden]), .hotspot-pin:not([hidden])');
      if (!frame || !canvas || !pin) return null;
      const fRect = frame.getBoundingClientRect();
      const pRect = pin.getBoundingClientRect();
      return {
        dpr: window.devicePixelRatio,
        cssW: fRect.width,
        cssH: fRect.height,
        backingW: canvas.width,
        backingH: canvas.height,
        pinCenterX: pRect.left + pRect.width / 2,
        pinCenterY: pRect.top + pRect.height / 2,
        frameLeft: fRect.left,
        frameRight: fRect.right,
        frameTop: fRect.top,
        frameBottom: fRect.bottom,
      };
    });
    assert.ok(mobileHidpiCheck, 'Expected mobile HiDPI canvas & visible 3D pin metrics');
    assert.ok(
      mobileHidpiCheck.backingW >= Math.round(mobileHidpiCheck.cssW * 1.5) &&
        mobileHidpiCheck.backingH >= Math.round(mobileHidpiCheck.cssH * 1.5),
      `Expected dpr=2 HiDPI backing store >1.5x CSS px, got ${JSON.stringify(mobileHidpiCheck)}`,
    );
    assert.ok(
      mobileHidpiCheck.backingW * mobileHidpiCheck.backingH <= 1_500_000,
      `Expected mobile backing store <= 1.5M px Jetsam cap, got ${JSON.stringify(mobileHidpiCheck)}`,
    );
    assert.ok(
      Math.abs(
        mobileHidpiCheck.backingW / mobileHidpiCheck.backingH -
          mobileHidpiCheck.cssW / mobileHidpiCheck.cssH,
      ) < 0.02,
      `Expected backing aspect ratio to match portrait CSS viewport, got ${JSON.stringify(mobileHidpiCheck)}`,
    );
    assert.ok(
      mobileHidpiCheck.pinCenterX >= mobileHidpiCheck.frameLeft &&
        mobileHidpiCheck.pinCenterX <= mobileHidpiCheck.frameRight &&
        mobileHidpiCheck.pinCenterY >= mobileHidpiCheck.frameTop &&
        mobileHidpiCheck.pinCenterY <= mobileHidpiCheck.frameBottom,
      `Expected CSS-px 3D pin center inside portrait #viewport-frame on dpr=2, got ${JSON.stringify(mobileHidpiCheck)}`,
    );

    const touchPad = mobilePage.locator('#touch-pad');
    await touchPad.waitFor({ state: 'visible', timeout: 10_000 });
    const fwdBtn = touchPad.locator('[data-move="forward"]');
    const fwdBox = await fwdBtn.boundingBox();
    assert.ok(
      fwdBox && fwdBox.width >= 44 && fwdBox.height >= 44,
      `Expected >=44x44 mobile touch target, got ${JSON.stringify(fwdBox)}`,
    );
    const touchActionVal = await fwdBtn.evaluate((el) => getComputedStyle(el).touchAction);
    assert.equal(touchActionVal, 'none', 'Expected touch-action: none on mobile D-pad button');

    await fwdBtn.dispatchEvent('pointerdown', { pointerId: 1, pointerType: 'touch' });
    await mobilePage.waitForTimeout(450);
    await fwdBtn.dispatchEvent('pointerup', { pointerId: 1, pointerType: 'touch' });
    assert.match((await mobilePage.locator('#stage-status').textContent()) ?? '', /LIVE 3DGS · WebGL2/i);
    await runAxe(mobilePage, 'mobile 390x844 standalone player with #touch-pad');
    await checkOverflow(mobilePage, 'mobile 390x844 standalone player stage');
    await mobilePage.locator('#map-toggle-btn').click();
    await mobilePage.locator('#map-drawer:not([hidden])').waitFor({ state: 'visible', timeout: 5_000 });
    await checkOverflow(mobilePage, 'mobile 390x844 Town Map drawer open');
    await mobilePage.keyboard.press('Escape');
    await mobilePage.locator('#map-drawer').waitFor({ state: 'hidden', timeout: 5_000 });

    const mobileCspViolations = await mobilePage.evaluate(() => {
      const win = window as unknown as Record<string, unknown>;
      return (win.__charterCspViolations as CspViolationRecord[] | undefined) ?? [];
    });

    // Stage D mobile 390x844 overflow checks across RPG drawers (Dialogue, Bag, Quests, Prop Choice, Saves) + Encounter HUD
    const mobileRpgPage = await mobileContext.newPage();
    await mobileRpgPage.bringToFront();
    mobileRpgPage.on('console', (msg) => {
      if (msg.type() === 'error') mobileConsoleErrors.push(`mobileRpg: ${msg.text()}`);
    });
    mobileRpgPage.on('pageerror', (err) => {
      mobilePageErrors.push(`mobileRpg: ${err.message}`);
    });
    await mobileRpgPage.goto(subpathUrl, { waitUntil: 'networkidle' });
    await mobileRpgPage.getByRole('button', { name: /Enter Chapel Threshold/i }).click();
    await mobileRpgPage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: 15_000 });
    await mobileRpgPage.locator('#exit-bar button', { hasText: /Chapel Nave/i }).first().click();
    await mobileRpgPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: 15_000 });
    await checkOverflow(mobileRpgPage, 'mobile 390x844 RPG stage');
    await panAndClickMobile3dPin(mobileRpgPage, '.occupant-pin');
    await mobileRpgPage.locator('#rpg-dialogue-drawer:not([hidden])').waitFor({ state: 'visible', timeout: 5_000 });
    await checkOverflow(mobileRpgPage, 'mobile 390x844 Dialogue drawer');
    await mobileRpgPage.keyboard.press('Escape');
    await mobileRpgPage.locator('#rpg-dialogue-drawer').waitFor({ state: 'hidden', timeout: 5_000 });
    await mobileRpgPage.locator('#rpg-bag-btn').click();
    await mobileRpgPage.locator('#rpg-bag-drawer:not([hidden])').waitFor({ state: 'visible', timeout: 5_000 });
    await checkOverflow(mobileRpgPage, 'mobile 390x844 Bag drawer');
    await mobileRpgPage.keyboard.press('Escape');
    await mobileRpgPage.locator('#rpg-bag-drawer').waitFor({ state: 'hidden', timeout: 5_000 });
    await mobileRpgPage.locator('#rpg-quests-btn').click();
    await mobileRpgPage.locator('#rpg-quests-drawer:not([hidden])').waitFor({ state: 'visible', timeout: 5_000 });
    await checkOverflow(mobileRpgPage, 'mobile 390x844 Quests drawer');
    await mobileRpgPage.keyboard.press('Escape');
    await mobileRpgPage.locator('#rpg-quests-drawer').waitFor({ state: 'hidden', timeout: 5_000 });
    await panAndClickMobile3dPin(mobileRpgPage, '.hotspot-pin[data-hotspot-id="altar-reliquary"]');
    await mobileRpgPage.locator('#rpg-prop-drawer:not([hidden])').waitFor({ state: 'visible', timeout: 5_000 });
    await checkOverflow(mobileRpgPage, 'mobile 390x844 Prop Choice drawer');
    await mobileRpgPage.keyboard.press('Escape');
    await mobileRpgPage.locator('#rpg-prop-drawer').waitFor({ state: 'hidden', timeout: 5_000 });
    await mobileRpgPage.locator('#rpg-saves-btn').click();
    await mobileRpgPage.locator('#rpg-saves-drawer:not([hidden])').waitFor({ state: 'visible', timeout: 15_000 });
    await checkOverflow(mobileRpgPage, 'mobile 390x844 Saves drawer');
    await mobileRpgPage.keyboard.press('Escape');
    await mobileRpgPage.locator('#rpg-saves-drawer').waitFor({ state: 'hidden', timeout: 5_000 });
    await mobileRpgPage.close();

    const mobileCombatPage = await mobileContext.newPage();
    await mobileCombatPage.bringToFront();
    mobileCombatPage.on('console', (msg) => {
      if (msg.type() === 'error') mobileConsoleErrors.push(`mobileCombat: ${msg.text()}`);
    });
    mobileCombatPage.on('pageerror', (err) => {
      mobilePageErrors.push(`mobileCombat: ${err.message}`);
    });
    await mobileCombatPage.goto(combatUrl, { waitUntil: 'networkidle' });
    await mobileCombatPage.getByRole('button', { name: /Enter Chapel Threshold/i }).click();
    await mobileCombatPage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: 15_000 });
    await mobileCombatPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: 15_000 });
    await panAndClickMobile3dPin(mobileCombatPage, '.occupant-pin[data-occupant-id="oathbound-sentinel"]');
    await mobileCombatPage.locator('#rpg-dialogue-drawer:not([hidden])').waitFor({ state: 'visible', timeout: 5_000 });
    await mobileCombatPage.getByRole('button', { name: /Confront Oathbound Sentinel/i }).click();
    await mobileCombatPage.locator('#rpg-encounter-hud:not([hidden])').waitFor({ state: 'visible', timeout: 5_000 });
    await checkOverflow(mobileCombatPage, 'mobile 390x844 Encounter HUD');
    await mobileCombatPage.close();

    await mobileContext.close();

    assert.deepEqual(
      mobileCspViolations,
      [],
      `Expected 0 Mobile Player CSP violations, got: ${JSON.stringify(mobileCspViolations)}`,
    );
    assert.deepEqual(
      mobileConsoleErrors,
      [],
      `Expected 0 Mobile Player console.error messages, got: ${JSON.stringify(mobileConsoleErrors)}`,
    );
    assert.deepEqual(
      mobilePageErrors,
      [],
      `Expected 0 Mobile Player pageerror exceptions, got: ${JSON.stringify(mobilePageErrors)}`,
    );

    // 7F. PR 13B: Dual-Theme (dark + light) Landing Page & 14-Page Starlight Handbook WCAG 2.1 AA Audit
    const siteConsoleErrors: string[] = [];
    const sitePageErrors: string[] = [];
    if (browserEngine === 'chromium') {
      const hasBuiltSite = existsSync(join(SITE_DIST_DIR, 'index.html'));
      if (process.env.CI) {
        assert.ok(
          hasBuiltSite,
          'Expected built site/dist/index.html in CI for PR 13B dual-theme Starlight axe-core audit',
        );
      }
      if (hasBuiltSite) {
        siteServer = await startPreloadedStaticServer(SITE_DIST_DIR, '/charter-worlds');
        const siteRoutes: string[] = [];
        const walkSiteStack = [SITE_DIST_DIR];
        while (walkSiteStack.length > 0) {
          const cur = walkSiteStack.pop()!;
          for (const entry of readdirSync(cur, { withFileTypes: true })) {
            const full = join(cur, entry.name);
            if (entry.isDirectory()) {
              if (entry.name === 'demo' && cur === SITE_DIST_DIR) continue;
              walkSiteStack.push(full);
            } else if (entry.isFile() && entry.name === 'index.html') {
              const rel = relative(SITE_DIST_DIR, full).replace(/\\/g, '/');
              const urlPath =
                rel === 'index.html'
                  ? '/charter-worlds/'
                  : `/charter-worlds/${rel.slice(0, -'index.html'.length)}`;
              siteRoutes.push(urlPath);
            }
          }
        }
        siteRoutes.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        assert.equal(
          siteRoutes.length,
          15,
          `Expected 15 built site routes (Landing Page + 14 Handbook pages), got ${siteRoutes.length}: ${JSON.stringify(siteRoutes)}`,
        );

        const siteContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const sitePage = await siteContext.newPage();
        const siteHttpErrors: string[] = [];
        sitePage.on('console', (msg) => {
          if (msg.type() === 'error') siteConsoleErrors.push(msg.text());
        });
        sitePage.on('pageerror', (err) => sitePageErrors.push(err.message));
        sitePage.on('response', (resp) => {
          if (resp.status() >= 400) siteHttpErrors.push(`HTTP ${resp.status()} ${resp.url()}`);
        });

        for (const route of siteRoutes) {
          const resp = await sitePage.goto(`${siteServer.url}${route}`, { waitUntil: 'networkidle' });
          assert.ok(resp && resp.ok(), `Expected HTTP 200 on built site route ${route}`);
          await checkOverflow(sitePage, `PR 13B site ${route} 1440x900`);
          for (const theme of ['dark', 'light'] as const) {
            await sitePage.evaluate(async (t) => {
              document.documentElement.dataset.theme = t;
              await new Promise<void>((r) => requestAnimationFrame(() => r()));
            }, theme);
            await runAxe(sitePage, `PR 13B site ${route} [data-theme="${theme}"]`);
            handbookDualThemeAuditsPassed++;
          }
        }

        // Stage D narrow-viewport (390x844) overflow check across all 15 Starlight site routes + reduced-motion collapse check
        await sitePage.setViewportSize({ width: 390, height: 844 });
        for (const route of siteRoutes) {
          const resp = await sitePage.goto(`${siteServer.url}${route}`, { waitUntil: 'networkidle' });
          assert.ok(resp && resp.ok(), `Expected HTTP 200 on mobile site route ${route}`);
          await checkOverflow(sitePage, `PR 13B site ${route} 390x844`);
        }
        await sitePage.emulateMedia({ reducedMotion: 'reduce' });
        await assertReducedMotionCollapsed(sitePage, 'Starlight site prefers-reduced-motion: reduce');

        await siteContext.close();
        assert.deepEqual(
          siteHttpErrors,
          [],
          `Expected 0 HTTP 4xx/5xx errors across built Landing + Handbook pages: ${JSON.stringify(siteHttpErrors)}`,
        );
        assert.deepEqual(
          siteConsoleErrors,
          [],
          `Expected 0 console errors across built Landing + Handbook pages: ${JSON.stringify(siteConsoleErrors)}`,
        );
        assert.deepEqual(
          sitePageErrors,
          [],
          `Expected 0 page errors across built Landing + Handbook pages: ${JSON.stringify(sitePageErrors)}`,
        );
      }
    }

    // 7G. Stage D: colorScheme: 'light' single-theme dark-shell contract + Studio reduced-motion check
    const lightSchemeContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'light',
    });
    const lightSchemeConsoleErrors: string[] = [];
    const lightSchemePageErrors: string[] = [];
    const lightStudioPage = await lightSchemeContext.newPage();
    await lightStudioPage.bringToFront();
    lightStudioPage.on('console', (msg) => {
      if (msg.type() === 'error') lightSchemeConsoleErrors.push(`studio: ${msg.text()}`);
    });
    lightStudioPage.on('pageerror', (err) => lightSchemePageErrors.push(`studio: ${err.message}`));
    await lightStudioPage.goto(server.url, { waitUntil: 'networkidle' });
    await lightStudioPage.getByRole('heading', { level: 1, name: /Charter Worlds/i }).waitFor({ timeout: 10_000 });
    await lightStudioPage.getByText(/WS Ready/i).waitFor({ timeout: 10_000 });
    const studioColorScheme = await lightStudioPage.evaluate(
      () => getComputedStyle(document.documentElement).colorScheme,
    );
    assert.ok(
      studioColorScheme.includes('dark'),
      `Expected Studio to enforce color-scheme: dark under colorScheme:'light', got "${studioColorScheme}"`,
    );
    await runAxe(lightStudioPage, 'Studio under colorScheme:light (dark cinema shell)');
    await lightStudioPage.getByRole('tab', { name: /Cast & Rules/i }).click();
    await runAxe(lightStudioPage, 'Studio Cast & Rules tab under colorScheme:light');
    await lightStudioPage.getByRole('button', { name: 'Export .cwbundle' }).click();
    await lightStudioPage.getByRole('dialog', { name: /Export Portable World Bundle/i }).waitFor({ timeout: 5_000 });
    await runAxe(lightStudioPage, 'Studio Export modal under colorScheme:light');
    await lightStudioPage.keyboard.press('Escape');
    await lightStudioPage.getByRole('button', { name: 'Town Audit' }).click();
    await lightStudioPage.getByRole('dialog', { name: /Town Readiness & License Audit/i }).waitFor({ timeout: 5_000 });
    await runAxe(lightStudioPage, 'Studio Town Audit modal under colorScheme:light');
    await lightStudioPage.keyboard.press('Escape');
    await lightStudioPage.emulateMedia({ reducedMotion: 'reduce' });
    await assertReducedMotionCollapsed(lightStudioPage, 'Studio prefers-reduced-motion: reduce');
    await lightStudioPage.close();

    const lightPlayerPage = await lightSchemeContext.newPage();
    await lightPlayerPage.bringToFront();
    lightPlayerPage.on('console', (msg) => {
      if (msg.type() === 'error') lightSchemeConsoleErrors.push(`player: ${msg.text()}`);
    });
    lightPlayerPage.on('pageerror', (err) => lightSchemePageErrors.push(`player: ${err.message}`));
    await lightPlayerPage.goto(subpathUrl, { waitUntil: 'networkidle' });
    await lightPlayerPage.getByRole('button', { name: /Enter Chapel Threshold/i }).click();
    await lightPlayerPage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: 15_000 });
    const playerColorScheme = await lightPlayerPage.evaluate(
      () => getComputedStyle(document.documentElement).colorScheme,
    );
    assert.ok(
      playerColorScheme.includes('dark'),
      `Expected Web Player to enforce color-scheme: dark under colorScheme:'light', got "${playerColorScheme}"`,
    );
    await lightPlayerPage.locator('#exit-bar button', { hasText: /Chapel Nave/i }).first().click();
    await lightPlayerPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: 15_000 });
    await runAxe(lightPlayerPage, 'Web Player under colorScheme:light (dark cinema shell)');
    await lightPlayerPage.locator('#rpg-bag-btn').click();
    await lightPlayerPage.locator('#rpg-bag-drawer:not([hidden])').waitFor({ state: 'visible', timeout: 5_000 });
    await runAxe(lightPlayerPage, 'Web Player Bag Drawer under colorScheme:light');
    await lightPlayerPage.keyboard.press('Escape');
    await lightPlayerPage.emulateMedia({ reducedMotion: 'reduce' });
    await assertReducedMotionCollapsed(lightPlayerPage, 'Web Player prefers-reduced-motion: reduce');
    await lightPlayerPage.close();

    await lightSchemeContext.close();
    assert.deepEqual(
      lightSchemeConsoleErrors,
      [],
      `Expected 0 console errors in colorScheme:light context: ${JSON.stringify(lightSchemeConsoleErrors)}`,
    );
    assert.deepEqual(
      lightSchemePageErrors,
      [],
      `Expected 0 page errors in colorScheme:light context: ${JSON.stringify(lightSchemePageErrors)}`,
    );

    // 8. Verify zero CSP violations, zero console.error, zero uncaught pageerror across Studio, Static Player & Phase 6 Demo
    const cspViolations = await page.evaluate(() => {
      const win = window as unknown as Record<string, unknown>;
      return (win.__charterCspViolations as CspViolationRecord[] | undefined) ?? [];
    });
    await walkthroughSpyContext.close();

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
      demoCspViolations,
      [],
      `Expected 0 Phase 6 Demo CSP securitypolicyviolation events, got: ${JSON.stringify(demoCspViolations, null, 2)}`,
    );
    assert.deepEqual(
      deepCspViolations,
      [],
      `Expected 0 Deep-Link Demo CSP securitypolicyviolation events, got: ${JSON.stringify(deepCspViolations, null, 2)}`,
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
      demoConsoleErrors,
      [],
      `Expected 0 Phase 6 Demo console.error messages, got: ${JSON.stringify(demoConsoleErrors, null, 2)}`,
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
    assert.deepEqual(
      demoPageErrors,
      [],
      `Expected 0 Phase 6 Demo uncaught pageerror exceptions, got: ${JSON.stringify(demoPageErrors, null, 2)}`,
    );

    const phase6DemoWorkerUrl =
      demoWorkerUrls.find(
        (u) => u.includes('/charter-worlds/demo/assets/') && u.includes('splat-decode.worker'),
      ) ?? null;
    if (browserEngine === 'chromium') {
      assert.ok(
        phase6DemoWorkerUrl,
        `Expected subpath demo worker /charter-worlds/demo/assets/splat-decode.worker-*.js; observed: ${JSON.stringify(demoWorkerUrls)}`,
      );
    }

    console.log(
      JSON.stringify(
        {
          status: 'E2E_BROWSER_SMOKE_OK',
          browserEngine,
          webgl2Verified: true,
          serverUrl: server.url,
          subpathPlayerUrl: subpathUrl,
          phase6DemoSubpathUrl,
          cspViolations:
            cspViolations.length +
            playerCspViolations.length +
            demoCspViolations.length +
            deepCspViolations.length +
            ephemeralCspViolations.length +
            combatCspViolations.length +
            routeACspViolations.length +
            routeBCspViolations.length +
            livingSandboxCspViolations.length +
            mobileCspViolations.length,
          consoleErrors:
            consoleErrors.length +
            playerConsoleErrors.length +
            demoConsoleErrors.length +
            ephemeralConsoleErrors.length +
            sandboxConsoleErrors.length +
            combatConsoleErrors.length +
            livingConsoleErrors.length +
            mobileConsoleErrors.length +
            siteConsoleErrors.length,
          pageErrors:
            pageErrors.length +
            playerPageErrors.length +
            demoPageErrors.length +
            ephemeralErrors.length +
            sandboxPageErrors.length +
            combatPageErrors.length +
            livingPageErrors.length +
            mobilePageErrors.length +
            sitePageErrors.length,
          axeAuditsPassed,
          playerBundleGzipBytes,
          splatWorkerUrl,
          subpathWorkerUrl,
          phase6DemoWorkerUrl,
          webglStatusText: webglStatusText.trim(),
          playerWebglStatus,
          phase6CourtyardStatus,
          phase6NaveStatus,
          phase6FinalClues: 'Clues 3/3',
          studioPortalDestHeading,
          fallbackRoomTitle,
          bundleFilename: suggestedName,
          bundleBytes: tgzBytes.byteLength,
          bundleManifestFiles: manifest.files.length,
          playerZipName,
          playerZipBytes: playerZipBytes.byteLength,
          playerZipFiles: playerZipEntries.length,
          studioEngineZipName,
          studioEngineZipBytes: engineZipBytes.byteLength,
          studioEngineZipFiles: engineZipEntries.length,
          walkGridComputedInStudio: true,
          phase8bCaptureEnvelopeAndMobileTouchVerified: true,
          phase10cDialogueDrawerAndInProcessRpgVerified: true,
          phase10dAuthoringAndExportsVerified: true,
          phase11bDrawersAndSandboxedSavesVerified: true,
          phase11cVoiceBakingDuckingAndCaptionsVerified: true,
          phase11dStudioAuthoringAndExportsVerified: true,
          phase12bEncounterHudLoadoutAndAudioVerified: true,
          phase12dLivingShowcaseTwoRouteVerified: true,
          phase13aFourRuntimeStateHashParityVerified: true,
          phase13bHandbookDualThemeAxeVerified: handbookDualThemeAuditsPassed > 0,
          handbookDualThemeAuditsPassed,
          stageDCssLightSchemeVerified: true,
          stageDReducedMotionVerified: true,
          stageDOverflowChecksPassed,
          stageDFocusTrapsVerified,
          routeBStateHash: browserRouteBDecoded.snapshot.stateHash,
          postEpilogueStateHash: postEpilogueDecoded.snapshot.stateHash,
          phase7EngineTargetsVerified: [...phase7EngineTargets],
        },
        null,
        2,
      ),
    );
  } catch (err) {
    try {
      const studioPages = browser.contexts().flatMap((c) => c.pages());
      const mainPage = studioPages[0];
      if (mainPage && !mainPage.isClosed()) {
        const snap = await mainPage
          .evaluate(() => ({
            url: window.location.href,
            roomTitle: document.querySelector('h2.stage-room-title')?.textContent?.trim() ?? null,
            activeTab:
              document.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim() ??
              null,
            placePortalCount: Array.from(document.querySelectorAll('button')).filter(
              (b) => b.textContent?.trim() === 'Place Portal Ahead',
            ).length,
            hudBadges: Array.from(document.querySelectorAll('.hud-badge-dark')).map((el) =>
              el.textContent?.trim(),
            ),
            webgl2Test: (() => {
              try {
                const c = document.createElement('canvas');
                const g = c.getContext('webgl2');
                return g ? String(g.getParameter(g.RENDERER)) : 'null';
              } catch (e) {
                return `err:${String(e)}`;
              }
            })(),
          }))
          .catch(() => null);
        console.error(
          '[e2e] failure snapshot:',
          JSON.stringify({ snap, consoleErrors, pageErrors, playerConsoleErrors, playerPageErrors }),
        );
      }
    } catch {
      // ignore diagnostic errors
    }
    throw err;
  } finally {
    await browser.close();
    if (staticServer) {
      await staticServer.stop();
    }
    if (siteServer) {
      await siteServer.stop();
    }
    await server.stop();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(voicedDataDir, { recursive: true, force: true });
    rmSync(subpathRoot, { recursive: true, force: true });
    rmSync(demoInitDir, { recursive: true, force: true });
    rmSync(livingDemoInitDir, { recursive: true, force: true });
    rmSync(enginePacksRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('[e2e] studio-smoke failed:', err);
  process.exit(1);
});
