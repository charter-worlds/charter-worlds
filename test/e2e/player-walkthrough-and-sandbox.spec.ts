// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/e2e/player-walkthrough-and-sandbox.spec.ts
// Phase 6 Interactive 3-Room MIT Demo (/charter-worlds/demo/index.html) + PR 11B Zero-Touch
// Storage Getter Spy + Ephemeral RPG world spy + Sandboxed Null-Origin Iframe fallback.

import assert from 'node:assert/strict';
import { test } from './fixtures.js';
import {
  assertDialogFocusTrapAndRestore,
  assertZeroAxeViolations,
  attachPageErrorCollectors,
  E2E_TIMEOUTS,
  readCspViolations,
} from './helpers.js';

test.describe('Phase 6 demo walkthrough, zero-touch storage & sandboxed iframe fallback', () => {
  test('3-room MIT demo walkthrough, deep-link reset & zero-touch storage spy', async ({
    browser,
    browserEngine,
    playerWorlds,
  }) => {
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

    try {
      const demoPage = await walkthroughSpyContext.newPage();
      const demoCollectors = attachPageErrorCollectors(demoPage);

      const demoResp = await demoPage.goto(playerWorlds.phase6DemoSubpathUrl, {
        waitUntil: 'networkidle',
      });
      assert.ok(demoResp && demoResp.ok(), `Expected HTTP 200 on ${playerWorlds.phase6DemoSubpathUrl}`);

      const demoEnterBtn = demoPage.getByRole('button', { name: /Enter Cloister Chapel Demo/i });
      await demoEnterBtn.waitFor({ timeout: E2E_TIMEOUTS.webgl });
      await demoEnterBtn.click();
      await demoPage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.webgl });

      // Room 1: Cloister Courtyard
      await demoPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: E2E_TIMEOUTS.webgl });
      const phase6CourtyardStatus = (await demoPage.locator('#stage-status').textContent())?.trim() ?? '';
      assert.match(phase6CourtyardStatus, /LIVE 3DGS · WebGL2 · .*2\d\.\dk splats/i);
      assert.equal((await demoPage.locator('#clue-badge').textContent())?.trim(), 'Clues 0/3');

      if (browserEngine === 'chromium') {
        const phase6DemoWorkerUrl =
          demoCollectors.workerUrls.find(
            (u) => u.includes('/charter-worlds/demo/assets/') && u.includes('splat-decode.worker'),
          ) ?? null;
        assert.ok(
          phase6DemoWorkerUrl,
          `Expected relative subpath worker /charter-worlds/demo/assets/splat-decode.worker-*.js; observed: ${JSON.stringify(demoCollectors.workerUrls)}`,
        );
      }

      // Desktop HiDPI ResizeObserver check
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
      await assertZeroAxeViolations(demoPage, 'phase6 demo courtyard 3DGS');

      // Phase 7B: Hold strafe-right (KeyD) into WalkGrid wall, verify containment & WebGL2 health, reset pose (KeyR)
      await demoPage.keyboard.down('KeyD');
      await demoPage.waitForTimeout(900);
      await demoPage.keyboard.up('KeyD');
      assert.match((await demoPage.locator('#room-badge').textContent()) ?? '', /Cloister Courtyard/i);
      assert.match((await demoPage.locator('#stage-status').textContent()) ?? '', /LIVE 3DGS · WebGL2/i);
      await demoPage.keyboard.press('KeyR');
      await demoPage.waitForTimeout(150);

      // Locked Chapel Archway
      await demoPage.locator('#exit-bar button', { hasText: /Chapel Archway/i }).click();
      const lockedAnnouncement = (await demoPage.locator('#narration-bar').textContent())?.trim() ?? '';
      assert.match(lockedAnnouncement, /Inspect the Lantern Pedestal/i);
      assert.match((await demoPage.locator('#room-badge').textContent()) ?? '', /Cloister Courtyard/i);

      // Click 3D Lantern Pedestal hotspot -> Clues 1/3
      const lanternPin = demoPage.locator('.hotspot-pin[data-hotspot-id="lantern-pedestal"]');
      await lanternPin.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
      await lanternPin.click();
      await demoPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      assert.equal((await demoPage.locator('#clue-badge').textContent())?.trim(), 'Clues 1/3');
      await assertZeroAxeViolations(demoPage, 'phase6 demo lore card open');
      await demoPage.keyboard.press('KeyE');
      await demoPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

      // Room 2: Chapel Nave -> Altar Ledger (Clues 2/3)
      await demoPage.locator('#exit-bar button', { hasText: /Chapel Archway/i }).click();
      await demoPage.waitForFunction(
        () => /Chapel Nave/i.test(document.getElementById('room-badge')?.textContent ?? ''),
        { timeout: E2E_TIMEOUTS.webgl },
      );
      await demoPage.waitForFunction(
        () => /21\.\dk splats/i.test(document.getElementById('stage-status')?.textContent ?? ''),
        { timeout: E2E_TIMEOUTS.webgl },
      );
      const altarPin = demoPage.locator('.hotspot-pin[data-hotspot-id="altar-ledger"]');
      await altarPin.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
      await altarPin.click();
      await demoPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      assert.equal((await demoPage.locator('#clue-badge').textContent())?.trim(), 'Clues 2/3');
      await demoPage.keyboard.press('KeyE');
      await demoPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

      // Room 3: Descend to Crypt Threshold (3rd 3DGS room ~17.9k thin-surfel .spz + 3D Sealed Reliquary pin -> Clues 3/3)
      await demoPage.locator('#exit-bar button', { hasText: /Crypt Threshold/i }).click();
      await demoPage.waitForFunction(
        () => /Crypt Threshold/i.test(document.getElementById('room-badge')?.textContent ?? ''),
        { timeout: E2E_TIMEOUTS.webgl },
      );
      await demoPage.waitForFunction(
        () => /17\.9k splats/i.test(document.getElementById('stage-status')?.textContent ?? ''),
        { timeout: E2E_TIMEOUTS.webgl },
      );
      await assertZeroAxeViolations(demoPage, 'phase6 demo crypt 3DGS');

      const reliquaryDemoPin = demoPage.locator('.hotspot-pin[data-hotspot-id="sealed-reliquary"]');
      await reliquaryDemoPin.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
      await reliquaryDemoPin.click();
      await demoPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      assert.equal((await demoPage.locator('#clue-badge').textContent())?.trim(), 'Clues 3/3');
      await demoPage.keyboard.press('KeyE');
      await demoPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

      // SVG Town Map (`#map-toggle-btn`) + dialog focus trap
      const mapToggleBtn = demoPage.locator('#map-toggle-btn');
      await mapToggleBtn.click();
      const mapDrawer = demoPage.locator('#map-drawer:not([hidden])');
      await mapDrawer.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      assert.equal(await mapDrawer.getAttribute('role'), 'dialog', 'Expected #map-drawer role="dialog"');
      assert.equal(await mapDrawer.getAttribute('aria-modal'), 'true', 'Expected #map-drawer aria-modal="true"');
      const mapSvgText = (await demoPage.locator('#map-svg-host svg').textContent()) ?? '';
      assert.ok(
        mapSvgText.includes('Cloister Cour') &&
          mapSvgText.includes('Chapel Nave') &&
          mapSvgText.includes('Crypt Thresho'),
        `Expected all 3 visited rooms on SVG Town Map, got: "${mapSvgText}"`,
      );
      await assertZeroAxeViolations(demoPage, 'phase6 demo SVG town map drawer');
      await assertDialogFocusTrapAndRestore(demoPage, mapDrawer, mapToggleBtn, 'Web Player #map-drawer');

      // Quality preset switch
      await demoPage.locator('#quality-select').selectOption('low');
      assert.equal(await demoPage.locator('#quality-select').inputValue(), 'low');
      await demoPage.locator('#quality-select').selectOption('standard');
      assert.equal(await demoPage.locator('#quality-select').inputValue(), 'standard');

      // Confirm zero storage getter touches across pure walkthrough
      const pureWalkthroughTouches = await demoPage.evaluate(
        () => Number((window as unknown as Record<string, unknown>).__charterStorageTouches ?? -1),
      );
      assert.equal(
        pureWalkthroughTouches,
        0,
        `Pure walkthrough world must touch 0 localStorage/sessionStorage/indexedDB getters; got ${pureWalkthroughTouches}`,
      );
      const demoCspViolations = await readCspViolations(demoPage);
      assert.deepEqual(demoCspViolations, [], `Expected 0 CSP violations on Phase 6 demo`);
      assert.deepEqual(demoCollectors.consoleErrors, [], 'Expected 0 console errors on Phase 6 demo');
      assert.deepEqual(demoCollectors.pageErrors, [], 'Expected 0 page errors on Phase 6 demo');
      await demoPage.close();

      // Ephemeral RPG world zero-touch storage spy
      const ephemeralPage = await walkthroughSpyContext.newPage();
      const ephCollectors = attachPageErrorCollectors(ephemeralPage);
      const ephResp = await ephemeralPage.goto(playerWorlds.ephemeralUrl, { waitUntil: 'networkidle' });
      assert.ok(ephResp && ephResp.ok(), 'Expected HTTP 200 on demo-ephemeral/index.html');
      await ephemeralPage.getByRole('button', { name: /Enter Chapel Threshold/i }).click();
      await ephemeralPage
        .locator('#boot-overlay')
        .waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.webgl });
      await ephemeralPage.locator('#rpg-saves-btn').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await ephemeralPage.locator('#rpg-saves-btn').click();
      await ephemeralPage
        .getByText(/Portable Saves Only \(Ephemeral World\)/i)
        .waitFor({ timeout: E2E_TIMEOUTS.ui });
      await ephemeralPage.keyboard.press('Escape');
      const ephemeralStorageTouches = await ephemeralPage.evaluate(
        () => Number((window as unknown as Record<string, unknown>).__charterStorageTouches ?? -1),
      );
      assert.equal(
        ephemeralStorageTouches,
        0,
        `Ephemeral RPG world must touch 0 localStorage/sessionStorage/indexedDB getters; got ${ephemeralStorageTouches}`,
      );
      assert.deepEqual(await readCspViolations(ephemeralPage), [], 'Expected 0 CSP violations on ephemeral world');
      assert.deepEqual(ephCollectors.consoleErrors, [], 'Unexpected console.error on ephemeral world');
      assert.deepEqual(ephCollectors.pageErrors, [], 'Unexpected pageerror on ephemeral world');
      await ephemeralPage.close();
    } finally {
      await walkthroughSpyContext.close();
    }
  });

  test('deep-link #room=chapel-nave + [Reset] clears clues and writes zero web storage', async ({
    playerWorlds,
    e2ePage,
  }) => {
    const { page: deepLinkPage, collectors } = e2ePage;

    const deepResp = await deepLinkPage.goto(`${playerWorlds.phase6DemoSubpathUrl}#room=chapel-nave`, {
      waitUntil: 'networkidle',
    });
    assert.ok(deepResp && deepResp.ok(), 'Expected HTTP 200 on #room=chapel-nave deep link');
    await deepLinkPage.getByRole('button', { name: /Enter Cloister Chapel Demo/i }).click();
    await deepLinkPage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.webgl });
    await deepLinkPage.waitForFunction(
      () => /Chapel Nave/i.test(document.getElementById('room-badge')?.textContent ?? ''),
      { timeout: E2E_TIMEOUTS.webgl },
    );
    await deepLinkPage.locator('#reset-world-btn').click();
    await deepLinkPage.waitForFunction(
      () => /Cloister Courtyard/i.test(document.getElementById('room-badge')?.textContent ?? ''),
      { timeout: E2E_TIMEOUTS.webgl },
    );
    assert.equal((await deepLinkPage.locator('#clue-badge').textContent())?.trim(), 'Clues 0/3');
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
    assert.deepEqual(await readCspViolations(deepLinkPage), [], 'Expected 0 CSP violations on deep-link page');
    assert.deepEqual(collectors.consoleErrors, [], 'Expected 0 console errors on deep-link page');
    assert.deepEqual(collectors.pageErrors, [], 'Expected 0 page errors on deep-link page');
  });

  test('PR 11B sandboxed null-origin iframe (<iframe sandbox="allow-scripts">) portable saves fallback', async ({
    browserEngine,
    playerWorlds,
    e2ePage,
  }) => {
    const { page: sandboxPage, collectors } = e2ePage;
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

    const sandboxResp = await sandboxPage.goto(playerWorlds.sandboxHostUrl, {
      waitUntil: 'networkidle',
    });
    assert.ok(sandboxResp && sandboxResp.ok(), 'Expected HTTP 200 on sandbox-host.html');
    const sFrame = sandboxPage.frameLocator('#sandboxed-player');
    await sFrame
      .getByRole('button', { name: /Enter Chapel Threshold/i })
      .waitFor({ timeout: E2E_TIMEOUTS.webgl });
    await sFrame.getByRole('button', { name: /Enter Chapel Threshold/i }).click();
    await sFrame.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.webgl });
    await sFrame.locator('#rpg-saves-btn').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
    await sFrame.locator('#rpg-saves-btn').click();
    const sSavesDrawer = sFrame.locator('#rpg-saves-drawer[role="dialog"]:not([hidden])');
    await sSavesDrawer.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await sSavesDrawer
      .getByText(/Portable Saves Only \(Sandboxed Browser\)/i)
      .waitFor({ timeout: E2E_TIMEOUTS.ui });
    await sSavesDrawer.getByRole('button', { name: /Copy CW1\. Code/i }).click();
    const sandboxCode = await sSavesDrawer.locator('#cw-save-code-input').inputValue();
    assert.ok(
      sandboxCode.startsWith('CW1.'),
      `Expected valid CW1. code in sandbox iframe, got "${sandboxCode}"`,
    );
    await sSavesDrawer.getByRole('button', { name: /Load CW1\. Code/i }).click();
    await sFrame.locator('#rpg-saves-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });
    assert.deepEqual(
      collectors.consoleErrors,
      [],
      `Expected 0 console.error messages inside sandbox="allow-scripts" iframe, got: ${JSON.stringify(collectors.consoleErrors)}`,
    );
    assert.deepEqual(
      collectors.pageErrors,
      [],
      `Expected 0 uncaught SecurityErrors/pageerrors inside sandbox="allow-scripts" iframe, got: ${JSON.stringify(collectors.pageErrors)}`,
    );
  });
});
