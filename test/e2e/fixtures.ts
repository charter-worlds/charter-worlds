// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/e2e/fixtures.ts

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test as base, type Page } from '@playwright/test';
import {
  attachCspAndAudioInitScript,
  attachPageErrorCollectors,
  buildExportedPlayerWorlds,
  startBuiltStudioCli,
  type BrowserEngine,
  type ExportedPlayerWorlds,
  type PageErrorCollectors,
  type StartedServer,
} from './helpers.js';

interface TestFixtures {
  browserEngine: BrowserEngine;
  studioServer: StartedServer;
  e2ePage: {
    page: Page;
    collectors: PageErrorCollectors;
  };
}

interface WorkerFixtures {
  playerWorlds: ExportedPlayerWorlds;
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  browserEngine: async ({ browserName }, use) => {
    const engine: BrowserEngine =
      browserName === 'firefox' ? 'firefox' : browserName === 'webkit' ? 'webkit' : 'chromium';
    await use(engine);
  },

  studioServer: async ({ browserName: _browserName }, use, testInfo) => {
    const dataDir = mkdtempSync(join(tmpdir(), 'charter-e2e-studio-'));
    const server = await startBuiltStudioCli(dataDir);
    try {
      await use(server);
    } finally {
      if (testInfo.status !== testInfo.expectedStatus) {
        const logs = server.getLogs();
        if (logs.length > 0) {
          const logPath = testInfo.outputPath('studio-server.log');
          writeFileSync(logPath, logs, 'utf8');
          await testInfo.attach('studio-server.log', {
            path: logPath,
            contentType: 'text/plain',
          });
        }
      }
      await server.stop();
      rmSync(dataDir, { recursive: true, force: true });
    }
  },

  playerWorlds: [
    async ({ browserName }, use) => {
      const engine: BrowserEngine =
        browserName === 'firefox' ? 'firefox' : browserName === 'webkit' ? 'webkit' : 'chromium';
      const worlds = await buildExportedPlayerWorlds(engine);
      try {
        await use(worlds);
      } finally {
        await worlds.stop();
      }
    },
    { scope: 'worker' },
  ],

  e2ePage: async ({ context }, use, testInfo) => {
    await attachCspAndAudioInitScript(context);
    const page = await context.newPage();
    const collectors = attachPageErrorCollectors(page);
    try {
      await use({ page, collectors });
    } finally {
      if (testInfo.status !== testInfo.expectedStatus) {
        const summary = JSON.stringify(
          {
            url: page.isClosed() ? '<closed>' : page.url(),
            consoleErrors: collectors.consoleErrors,
            pageErrors: collectors.pageErrors,
            httpErrors: collectors.httpErrors,
          },
          null,
          2,
        );
        const diagPath = testInfo.outputPath('browser-diagnostics.json');
        writeFileSync(diagPath, summary, 'utf8');
        await testInfo.attach('browser-diagnostics.json', {
          path: diagPath,
          contentType: 'application/json',
        });
      }
    }
  },
});

export { expect } from '@playwright/test';
