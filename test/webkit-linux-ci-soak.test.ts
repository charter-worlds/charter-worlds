// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/webkit-linux-ci-soak.test.ts
// Verifies that PR CI runs WebKit on ubuntu-24.04 with Xvfb + Mesa llvmpipe (zero macos-15
// dependency), that soak.yml runs a required Linux WebKit leg alongside an isolated native
// macOS Metal leg with distinct step-summary reporting, and that studio-smoke.pw.ts launches
// WebKit cleanly under Linux Xvfb while remaining headless on macOS.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..');

function extractJobSection(yml: string, jobId: string): string {
  const normalized = yml.replace(/\r\n/g, '\n');
  const startMatch = new RegExp(`^  ${jobId}:\\n`, 'm').exec(normalized);
  if (!startMatch) {
    throw new Error(`Job "${jobId}" not found in workflow`);
  }
  const rest = normalized.slice(startMatch.index + startMatch[0].length);
  const nextJobMatch = /^ {2}[a-zA-Z0-9_-]+:\n/m.exec(rest);
  return nextJobMatch ? rest.slice(0, nextJobMatch.index) : rest;
}

describe('WebKit Linux CI & macOS Soak configuration', () => {
  it('runs blocking e2e-webkit-smoke on ubuntu-24.04 with Xvfb + Mesa llvmpipe and zero macos-15 usage in ci.yml', () => {
    const ciYml = readFileSync(resolve(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');

    expect(ciYml).not.toContain('macos-15');

    const webkitJob = extractJobSection(ciYml, 'e2e-webkit-smoke');
    expect(webkitJob).toContain('runs-on: ubuntu-24.04');
    expect(webkitJob).not.toContain('continue-on-error: true');
    expect(webkitJob).toContain('xvfb libgl1-mesa-dri libglx-mesa0 libegl1');
    expect(webkitJob).toContain('./node_modules/.bin/playwright install --with-deps webkit');
    expect(webkitJob).toContain("LIBGL_ALWAYS_SOFTWARE: '1'");
    expect(webkitJob).toContain('GALLIUM_DRIVER: llvmpipe');
    expect(webkitJob).toContain(
      "xvfb-run --auto-servernum --server-args='-screen 0 1440x900x24' ./node_modules/.bin/tsx test/e2e/studio-smoke.pw.ts --browser webkit",
    );
  });

  it('runs required webkit-linux leg on ubuntu-24.04, isolates macos-15 Metal soak, and reports both distinctly in soak.yml', () => {
    const soakYml = readFileSync(resolve(REPO_ROOT, '.github/workflows/soak.yml'), 'utf8').replace(/\r\n/g, '\n');

    const fourRuntimeJob = extractJobSection(soakYml, 'four-runtime-and-live-surface-soak');
    expect(fourRuntimeJob).toContain('browser: webkit-linux');
    expect(fourRuntimeJob).not.toContain('os: macos-15');
    expect(fourRuntimeJob).not.toContain('continue-on-error: true');
    expect(fourRuntimeJob).toContain('xvfb libgl1-mesa-dri libglx-mesa0 libegl1');
    expect(fourRuntimeJob).toContain('./node_modules/.bin/playwright install --with-deps webkit');
    expect(fourRuntimeJob).toContain("LIBGL_ALWAYS_SOFTWARE: '1'");
    expect(fourRuntimeJob).toContain('GALLIUM_DRIVER: llvmpipe');
    expect(fourRuntimeJob).toContain(
      "xvfb-run --auto-servernum --server-args='-screen 0 1440x900x24' ./node_modules/.bin/tsx test/e2e/studio-smoke.pw.ts --browser webkit",
    );

    const macosJob = extractJobSection(soakYml, 'webkit-macos-metal-soak');
    expect(macosJob).toContain('continue-on-error: true');
    expect(macosJob).toContain('browser: webkit-macos');
    expect(macosJob).toContain('os: macos-15');
    expect(macosJob).toContain('runner_acquired:');
    expect(macosJob).toContain('test_outcome:');
    expect(macosJob).toContain('./node_modules/.bin/playwright install webkit');
    expect(macosJob).toContain('./node_modules/.bin/tsx test/e2e/studio-smoke.pw.ts --browser webkit');

    const summaryJob = extractJobSection(soakYml, 'webkit-soak-summary');
    expect(summaryJob).toContain('runs-on: ubuntu-24.04');
    expect(summaryJob).toContain('needs: [four-runtime-and-live-surface-soak, webkit-macos-metal-soak]');
    expect(summaryJob).toContain('if: always()');
    expect(summaryJob).toContain('QUEUE_TIMEOUT');
    expect(summaryJob).toContain('WebKit (Linux · Mesa llvmpipe)');
    expect(summaryJob).toContain('WebKit (macOS · Apple Metal)');
  });

  it('launches WebKit under Linux Xvfb when DISPLAY is set while keeping macOS headless in studio-smoke.pw.ts', () => {
    const e2eSrc = readFileSync(resolve(REPO_ROOT, 'test/e2e/studio-smoke.pw.ts'), 'utf8').replace(/\r\n/g, '\n');
    const launchFnMatch = /async function launchBrowserEngine[\s\S]*?\n\}/.exec(e2eSrc);
    expect(launchFnMatch).not.toBeNull();
    const launchFn = launchFnMatch?.[0] ?? '';

    expect(launchFn).toContain("if (engine === 'webkit')");
    expect(launchFn).toContain("process.platform === 'linux' && Boolean(process.env.DISPLAY)");
    expect(launchFn).toContain('webkit.launch({ headless: !useLinuxXvfb })');
  });
});
