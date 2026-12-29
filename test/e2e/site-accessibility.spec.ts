// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/e2e/site-accessibility.spec.ts
// PR 13B: Dual-Theme (dark + light) Landing Page & 14-Page Starlight Handbook WCAG 2.1 AA Audit
// + Stage D narrow-viewport (390x844) overflow check & reduced-motion collapse check.

import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from './fixtures.js';
import {
  assertNoHorizontalOverflow,
  assertReducedMotionCollapsed,
  assertZeroAxeViolations,
  attachPageErrorCollectors,
  SITE_DIST_DIR,
  startPreloadedStaticServer,
} from './helpers.js';

test.describe('PR 13B dual-theme Landing Page & Starlight Handbook WCAG 2.1 AA audit', () => {
  test('all 15 built site routes pass dark/light axe-core, 390x844 overflow & reduced-motion checks', async ({
    browser,
    browserEngine,
  }) => {
    test.skip(
      browserEngine !== 'chromium',
      'Dual-theme Starlight Handbook audit runs on Chromium project',
    );
    const hasBuiltSite = existsSync(join(SITE_DIST_DIR, 'index.html'));
    if (process.env.CI) {
      assert.ok(
        hasBuiltSite,
        'Expected built site/dist/index.html in CI for PR 13B dual-theme Starlight axe-core audit',
      );
    }
    test.skip(!hasBuiltSite, 'Skipping Starlight site audit locally (site/dist not built)');

    const siteServer = await startPreloadedStaticServer(SITE_DIST_DIR, '/charter-worlds');
    const siteContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });

    try {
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

      const sitePage = await siteContext.newPage();
      const collectors = attachPageErrorCollectors(sitePage);

      for (const route of siteRoutes) {
        const resp = await sitePage.goto(`${siteServer.url}${route}`, { waitUntil: 'networkidle' });
        assert.ok(resp && resp.ok(), `Expected HTTP 200 on built site route ${route}`);
        await assertNoHorizontalOverflow(sitePage, `PR 13B site ${route} 1440x900`);
        for (const theme of ['dark', 'light'] as const) {
          await sitePage.evaluate(async (t) => {
            document.documentElement.dataset.theme = t;
            await new Promise<void>((r) => requestAnimationFrame(() => r()));
          }, theme);
          await assertZeroAxeViolations(sitePage, `PR 13B site ${route} [data-theme="${theme}"]`);
        }
      }

      // Stage D narrow-viewport (390x844) overflow check across all 15 Starlight site routes + reduced-motion collapse
      await sitePage.setViewportSize({ width: 390, height: 844 });
      for (const route of siteRoutes) {
        const resp = await sitePage.goto(`${siteServer.url}${route}`, { waitUntil: 'networkidle' });
        assert.ok(resp && resp.ok(), `Expected HTTP 200 on mobile site route ${route}`);
        await assertNoHorizontalOverflow(sitePage, `PR 13B site ${route} 390x844`);
      }
      await sitePage.emulateMedia({ reducedMotion: 'reduce' });
      await assertReducedMotionCollapsed(sitePage, 'Starlight site prefers-reduced-motion: reduce');

      assert.deepEqual(
        collectors.httpErrors,
        [],
        `Expected 0 HTTP 4xx/5xx errors across built Landing + Handbook pages: ${JSON.stringify(collectors.httpErrors)}`,
      );
      assert.deepEqual(
        collectors.consoleErrors,
        [],
        `Expected 0 console errors across built Landing + Handbook pages: ${JSON.stringify(collectors.consoleErrors)}`,
      );
      assert.deepEqual(
        collectors.pageErrors,
        [],
        `Expected 0 page errors across built Landing + Handbook pages: ${JSON.stringify(collectors.pageErrors)}`,
      );
    } finally {
      await siteContext.close();
      await siteServer.stop();
    }
  });
});
