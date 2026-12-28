// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// playwright.config.ts

import { defineConfig } from '@playwright/test';

const isCi = Boolean(process.env.CI);
// On Linux CI, native Firefox headless disables GLX/WebGL2; running under Xvfb (DISPLAY set)
// with headless: false + Mesa llvmpipe exercises real Firefox WebGL2 #version 300 es shaders.
const useFirefoxLinuxXvfb = process.platform === 'linux' && Boolean(process.env.DISPLAY);

export default defineConfig({
  testDir: './test/e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: isCi,
  retries: isCi ? 2 : 0,
  timeout: 180_000,
  expect: {
    timeout: 15_000,
  },
  outputDir: 'test-results',
  reporter: isCi
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : [['list']],
  use: {
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        headless: true,
        launchOptions: {
          args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        },
      },
    },
    {
      name: 'firefox',
      use: {
        browserName: 'firefox',
        headless: !useFirefoxLinuxXvfb,
        launchOptions: {
          firefoxUserPrefs: {
            'webgl.force-enabled': true,
            'webgl.disabled': false,
            'webgl.enable-webgl2': true,
            'gfx.webrender.software': true,
            'gfx.webrender.software.webgl': true,
          },
        },
      },
    },
    {
      name: 'webkit',
      use: {
        browserName: 'webkit',
        headless: true,
      },
    },
  ],
});
