// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/e2e/helpers.ts

import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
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
import AxeBuilder from '@axe-core/playwright';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import sharp from 'sharp';
import { ProjectStore } from '../../src/server/project-store.js';
import { synthesizeDeterministicSpeechWav } from '../../src/server/voice-audio.js';

export type BrowserEngine = 'chromium' | 'firefox' | 'webkit';

/**
 * Standardized timeout budgets tuned for SwiftShader (Chromium), Mesa llvmpipe (Firefox),
 * and software WebKit WebGL2 runners in CI.
 */
export const E2E_TIMEOUTS = {
  /** Standard UI controls, modals, drawers, focus traps. */
  ui: 15_000,
  /** Software WebGL2 initialization, #boot-overlay dismissal, sandboxed iframe boot, 3D pins. */
  webgl: 30_000,
  /** Server save + sharp/WebP sprite/voice upload round-trips and subsequent DOM render. */
  upload: 30_000,
  /** Archive/bundle download events (.cwbundle.tgz, player .zip, engine pack .zip). */
  download: 30_000,
  /** Built Studio CLI HTTP server bind timeout. */
  serverStart: 20_000,
} as const;

export const REPO_ROOT = process.cwd();
export const CLI_PATH = resolve(REPO_ROOT, 'dist/server/cli.js');
export const CLIENT_INDEX_PATH = resolve(REPO_ROOT, 'dist/client/index.html');
export const PLAYER_INDEX_PATH = resolve(REPO_ROOT, 'dist/player/index.html');
export const SITE_DIST_DIR = resolve(REPO_ROOT, 'site/dist');
export const SAMPLE_PLY_PATH = resolve(REPO_ROOT, 'fixtures/chapel-nave-sample.ply');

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

export interface CspViolationRecord {
  violatedDirective: string;
  effectiveDirective: string;
  blockedURI: string;
  sourceFile: string;
  lineNumber: number;
}

export interface StartedServer {
  url: string;
  dataDir: string;
  child: ChildProcess;
  getLogs: () => string;
  stop: () => Promise<void>;
}

export interface PreloadedStaticServer {
  url: string;
  server: Server;
  fileCount: number;
  stop: () => Promise<void>;
}

export interface ExportedPlayerWorlds {
  staticServer: PreloadedStaticServer;
  subpathUrl: string;
  phase6DemoSubpathUrl: string;
  ephemeralUrl: string;
  sandboxHostUrl: string;
  combatUrl: string;
  livingDemoUrl: string;
  livingSandboxHostUrl: string;
  livingDemoInitDir: string;
  livingDemoExportDir: string;
  stop: () => Promise<void>;
}

export interface PageErrorCollectors {
  consoleErrors: string[];
  pageErrors: string[];
  workerUrls: string[];
  httpErrors: string[];
}

/** Reads PKZIP Central Directory filenames directly from a Buffer without extracting. */
export function listZipEntryNames(zipBytes: Buffer): string[] {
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
export async function startPreloadedStaticServer(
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

export async function assertWebglCanvasNonBlank(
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

export async function startBuiltStudioCli(dataDir: string): Promise<StartedServer> {
  assert.ok(
    existsSync(CLI_PATH) && existsSync(CLIENT_INDEX_PATH) && existsSync(PLAYER_INDEX_PATH),
    'Built artifacts missing (dist/server/cli.js, dist/client/index.html, or dist/player/index.html). Run "npm run build" first.',
  );

  const logChunks: string[] = [];
  const appendLog = (stream: 'stdout' | 'stderr', chunk: Buffer) => {
    logChunks.push(`[${stream}] ${chunk.toString('utf8')}`);
    if (logChunks.length > 500) {
      logChunks.splice(0, logChunks.length - 500);
    }
  };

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

  child.stdout?.on('data', (chunk: Buffer) => appendLog('stdout', chunk));
  child.stderr?.on('data', (chunk: Buffer) => appendLog('stderr', chunk));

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
    }, E2E_TIMEOUTS.serverStart);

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

  return {
    url,
    dataDir,
    child,
    getLogs: () => logChunks.join(''),
    stop,
  };
}

export async function assertZeroAxeViolations(page: Page, contextLabel: string): Promise<void> {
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

export async function assertNoHorizontalOverflow(page: Page, contextLabel: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(
    metrics.scrollWidth <= metrics.innerWidth + 1,
    `Horizontal overflow detected (${contextLabel}): scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
  );
}

export async function assertReducedMotionCollapsed(page: Page, contextLabel: string): Promise<void> {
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

export async function panAndClickMobile3dPin(page: Page, pinSelector: string): Promise<void> {
  const pin = page.locator(pinSelector).first();
  await pin.waitFor({ state: 'attached', timeout: E2E_TIMEOUTS.webgl });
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

export async function assertDialogFocusTrap(
  page: Page,
  dialogLocator: Locator,
  label: string,
): Promise<void> {
  await dialogLocator.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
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

export async function assertDialogFocusTrapAndRestore(
  page: Page,
  dialogLocator: Locator,
  openerLocator: Locator | null,
  label: string,
  options?: { restoreCheck?: boolean },
): Promise<void> {
  await assertDialogFocusTrap(page, dialogLocator, label);
  await page.keyboard.press('Escape');
  await dialogLocator.waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });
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

/** Attaches CSP violation listener and WebAudio decodeAudioData counter to a BrowserContext. */
export async function attachCspAndAudioInitScript(context: BrowserContext): Promise<void> {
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
}

export async function readCspViolations(page: Page): Promise<CspViolationRecord[]> {
  return page.evaluate(() => {
    const win = window as unknown as Record<string, unknown>;
    return (win.__charterCspViolations as CspViolationRecord[] | undefined) ?? [];
  });
}

export function attachPageErrorCollectors(page: Page): PageErrorCollectors {
  const collectors: PageErrorCollectors = {
    consoleErrors: [],
    pageErrors: [],
    workerUrls: [],
    httpErrors: [],
  };
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      collectors.consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    collectors.pageErrors.push(err.message);
  });
  page.on('worker', (worker) => {
    collectors.workerUrls.push(worker.url());
  });
  page.on('response', (resp) => {
    if (resp.status() >= 400) {
      collectors.httpErrors.push(`HTTP ${resp.status()} ${resp.url()}`);
    }
  });
  return collectors;
}

/**
 * Builds all exported static player worlds (demo-town, demo-ephemeral, demo-combat,
 * charter-worlds/demo, charter-worlds/living-demo, and sandbox iframe hosts) in an
 * isolated temp root and serves them over a preloaded loopback HTTP server.
 */
export async function buildExportedPlayerWorlds(
  browserEngine: BrowserEngine,
): Promise<ExportedPlayerWorlds> {
  const seedDataDir = mkdtempSync(join(tmpdir(), 'charter-e2e-seed-'));
  const voicedDataDir = mkdtempSync(join(tmpdir(), 'charter-e2e-voiced-'));
  const subpathRoot = mkdtempSync(join(tmpdir(), 'charter-e2e-subpath-'));
  const demoInitDir = mkdtempSync(join(tmpdir(), 'charter-e2e-demo-init-'));
  const livingDemoInitDir = mkdtempSync(join(tmpdir(), 'charter-e2e-living-demo-init-'));

  const cleanupDirs = () => {
    rmSync(seedDataDir, { recursive: true, force: true });
    rmSync(voicedDataDir, { recursive: true, force: true });
    rmSync(subpathRoot, { recursive: true, force: true });
    rmSync(demoInitDir, { recursive: true, force: true });
    rmSync(livingDemoInitDir, { recursive: true, force: true });
  };

  try {
    // Seed chapel-threshold with baked chapel-nave .ply + 3D doorway portal + RPG enabled
    const store = new ProjectStore({
      worldsDir: join(seedDataDir, 'worlds'),
      chapelFixturePath: resolve(REPO_ROOT, 'fixtures/chapel-threshold.json'),
    });
    await store.ensureSeededWorlds();
    const chapel = store.getProject('chapel-threshold');
    assert.ok(chapel, 'Expected seeded chapel-threshold project');

    const naveOutgoingExit = chapel.exits.find(
      (e) =>
        (e.fromRoomId === 'chapel-nave' && e.toRoomId !== 'chapel-nave') ||
        (e.bidirectional !== false && e.toRoomId === 'chapel-nave' && e.fromRoomId !== 'chapel-nave'),
    );
    assert.ok(naveOutgoingExit, 'Expected outgoing exit from chapel-nave');

    const plyBuf = readFileSync(SAMPLE_PLY_PATH);
    const { project: withSplat } = await store.saveRoomSplat({
      projectId: 'chapel-threshold',
      roomId: 'chapel-nave',
      buffer: plyBuf,
      formatHint: 'ply',
      license: 'Apache-2.0',
      commercialUseAllowed: true,
      portalAnchors: {
        [naveOutgoingExit.id]: {
          position: [-0.8, 1.4, -2.0],
          triggerRadiusMeters: 0.75,
          walkThroughEnabled: true,
          label: 'Chapel Threshold',
        },
      },
    });
    store.saveProject({
      ...withSplat,
      rpg: {
        ...(withSplat.rpg ?? {
          seed: 42,
          rulesetId: 'standard-v1',
          playerName: 'Traveler',
          savePersistence: 'opt-in-browser',
          startingInventory: [],
          items: [],
          quests: [],
          dialogues: [],
        }),
        enabled: true,
      },
    });

    // 1. Export /demo-town/ with PR 10B/10C/11B/11C voiced RPG setup
    const exportedDemoDir = join(subpathRoot, 'demo-town');
    execFileSync(
      process.execPath,
      [CLI_PATH, 'export', 'player', 'chapel-threshold', '--out', exportedDemoDir, '--data-dir', seedDataDir],
      { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );

    const demoTownProjPath = join(exportedDemoDir, 'project.charter.json');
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

    // 2. Ephemeral RPG copy (`demo-ephemeral`)
    const ephemeralProjDir = join(subpathRoot, 'demo-ephemeral');
    execFileSync(
      process.execPath,
      [CLI_PATH, 'export', 'player', 'chapel-threshold', '--out', ephemeralProjDir, '--data-dir', seedDataDir],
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

    // 3. Dedicated Living World combat + 5-slot equipment + disposition showcase (`demo-combat`)
    const combatDemoDir = join(subpathRoot, 'demo-combat');
    execFileSync(
      process.execPath,
      [CLI_PATH, 'export', 'player', 'chapel-threshold', '--out', combatDemoDir, '--data-dir', seedDataDir],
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

    // 4. Phase 6 pure walkthrough MIT demo (`/charter-worlds/demo/`)
    execFileSync(
      process.execPath,
      [CLI_PATH, 'init', demoInitDir, '--demo', '--force'],
      { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const exportedPhase6DemoDir = join(subpathRoot, 'charter-worlds', 'demo');
    execFileSync(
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

    // 5. PR 12D Living Showcase (`init --demo --living`)
    const livingDemoExportDir = join(subpathRoot, 'charter-worlds', 'living-demo');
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

    // 6. Sandboxed iframe host pages
    const sandboxAttr =
      browserEngine === 'webkit' ? 'allow-scripts allow-same-origin' : 'allow-scripts';
    writeFileSync(
      join(subpathRoot, 'sandbox-host.html'),
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sandbox Host</title></head><body style="margin:0"><iframe id="sandboxed-player" title="Sandboxed Charter Worlds Player" sandbox="${sandboxAttr}" src="./demo-town/index.html" width="1280" height="720"></iframe></body></html>`,
      'utf8',
    );
    writeFileSync(
      join(subpathRoot, 'sandbox-living-host.html'),
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Living Showcase Sandbox Host</title></head><body style="margin:0"><iframe id="sandboxed-living-player" title="Sandboxed Living Showcase Player" sandbox="${sandboxAttr}" src="./charter-worlds/living-demo/index.html" width="1280" height="720"></iframe></body></html>`,
      'utf8',
    );

    const staticServer = await startPreloadedStaticServer(subpathRoot);
    return {
      staticServer,
      subpathUrl: `${staticServer.url}/demo-town/index.html`,
      phase6DemoSubpathUrl: `${staticServer.url}/charter-worlds/demo/index.html`,
      ephemeralUrl: `${staticServer.url}/demo-ephemeral/index.html`,
      sandboxHostUrl: `${staticServer.url}/sandbox-host.html`,
      combatUrl: `${staticServer.url}/demo-combat/index.html`,
      livingDemoUrl: `${staticServer.url}/charter-worlds/living-demo/index.html`,
      livingSandboxHostUrl: `${staticServer.url}/sandbox-living-host.html`,
      livingDemoInitDir,
      livingDemoExportDir,
      stop: async () => {
        await staticServer.stop();
        cleanupDirs();
      },
    };
  } catch (err) {
    cleanupDirs();
    throw err;
  }
}
