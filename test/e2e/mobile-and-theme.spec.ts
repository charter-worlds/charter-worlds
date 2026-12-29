// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/e2e/mobile-and-theme.spec.ts
// Phase 8B + Showcase PR 1 Mobile Retina Touch Viewport (390x844, dpr=2, hasTouch: true)
// + Stage D mobile overflow checks + Stage D colorScheme:'light' dark-shell contract & reduced-motion.

import assert from 'node:assert/strict';
import { test } from './fixtures.js';
import {
  assertNoHorizontalOverflow,
  assertReducedMotionCollapsed,
  assertZeroAxeViolations,
  attachCspAndAudioInitScript,
  attachPageErrorCollectors,
  E2E_TIMEOUTS,
  panAndClickMobile3dPin,
  readCspViolations,
} from './helpers.js';

test.describe('Mobile Retina touch viewport, light colorScheme contract & reduced motion', () => {
  test('390x844 dpr=2 touch viewport HiDPI cap, 3D pin alignment & RPG/Encounter overflow checks', async ({
    browser,
    browserEngine,
    playerWorlds,
  }) => {
    const mobileContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
      ...(browserEngine === 'firefox' ? {} : { isMobile: true }),
    });
    await attachCspAndAudioInitScript(mobileContext);

    try {
      const mobilePage = await mobileContext.newPage();
      const mobileCollectors = attachPageErrorCollectors(mobilePage);

      const mobileResp = await mobilePage.goto(playerWorlds.phase6DemoSubpathUrl, {
        waitUntil: 'networkidle',
      });
      assert.ok(mobileResp && mobileResp.ok(), 'Expected HTTP 200 on mobile standalone player');
      await mobilePage.getByRole('button', { name: /Enter Cloister Chapel Demo/i }).click();
      await mobilePage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.webgl });
      await mobilePage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: E2E_TIMEOUTS.webgl });

      // Verify Retina dpr=2 HiDPI backing store + mobile pixel cap + CSS-px 3D pin alignment
      const mobilePin = mobilePage
        .locator('.portal-plaque:not([hidden]), .hotspot-pin:not([hidden])')
        .first();
      await mobilePin.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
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
      await touchPad.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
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
      await assertZeroAxeViolations(mobilePage, 'mobile 390x844 standalone player with #touch-pad');
      await assertNoHorizontalOverflow(mobilePage, 'mobile 390x844 standalone player stage');
      await mobilePage.locator('#map-toggle-btn').click();
      await mobilePage.locator('#map-drawer:not([hidden])').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await assertNoHorizontalOverflow(mobilePage, 'mobile 390x844 Town Map drawer open');
      await mobilePage.keyboard.press('Escape');
      await mobilePage.locator('#map-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });
      assert.deepEqual(
        await readCspViolations(mobilePage),
        [],
        'Expected 0 Mobile Player CSP violations',
      );
      await mobilePage.close();

      // Stage D mobile 390x844 overflow checks across RPG drawers
      const mobileRpgPage = await mobileContext.newPage();
      const mobileRpgCollectors = attachPageErrorCollectors(mobileRpgPage);
      await mobileRpgPage.goto(playerWorlds.subpathUrl, { waitUntil: 'networkidle' });
      await mobileRpgPage.getByRole('button', { name: /Enter Chapel Threshold/i }).click();
      await mobileRpgPage
        .locator('#boot-overlay')
        .waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.webgl });
      await mobileRpgPage.locator('#exit-bar button', { hasText: /Chapel Nave/i }).first().click();
      await mobileRpgPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: E2E_TIMEOUTS.webgl });
      await assertNoHorizontalOverflow(mobileRpgPage, 'mobile 390x844 RPG stage');
      await panAndClickMobile3dPin(mobileRpgPage, '.occupant-pin');
      await mobileRpgPage
        .locator('#rpg-dialogue-drawer:not([hidden])')
        .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await assertNoHorizontalOverflow(mobileRpgPage, 'mobile 390x844 Dialogue drawer');
      await mobileRpgPage.keyboard.press('Escape');
      await mobileRpgPage
        .locator('#rpg-dialogue-drawer')
        .waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });
      await mobileRpgPage.locator('#rpg-bag-btn').click();
      await mobileRpgPage
        .locator('#rpg-bag-drawer:not([hidden])')
        .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await assertNoHorizontalOverflow(mobileRpgPage, 'mobile 390x844 Bag drawer');
      await mobileRpgPage.keyboard.press('Escape');
      await mobileRpgPage.locator('#rpg-bag-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });
      await mobileRpgPage.locator('#rpg-quests-btn').click();
      await mobileRpgPage
        .locator('#rpg-quests-drawer:not([hidden])')
        .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await assertNoHorizontalOverflow(mobileRpgPage, 'mobile 390x844 Quests drawer');
      await mobileRpgPage.keyboard.press('Escape');
      await mobileRpgPage
        .locator('#rpg-quests-drawer')
        .waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });
      await panAndClickMobile3dPin(mobileRpgPage, '.hotspot-pin[data-hotspot-id="altar-reliquary"]');
      await mobileRpgPage
        .locator('#rpg-prop-drawer:not([hidden])')
        .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await assertNoHorizontalOverflow(mobileRpgPage, 'mobile 390x844 Prop Choice drawer');
      await mobileRpgPage.keyboard.press('Escape');
      await mobileRpgPage.locator('#rpg-prop-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });
      await mobileRpgPage.locator('#rpg-saves-btn').click();
      await mobileRpgPage
        .locator('#rpg-saves-drawer:not([hidden])')
        .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await assertNoHorizontalOverflow(mobileRpgPage, 'mobile 390x844 Saves drawer');
      await mobileRpgPage.keyboard.press('Escape');
      await mobileRpgPage.locator('#rpg-saves-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });
      await mobileRpgPage.close();

      // Stage D mobile 390x844 Encounter HUD overflow check
      const mobileCombatPage = await mobileContext.newPage();
      const mobileCombatCollectors = attachPageErrorCollectors(mobileCombatPage);
      await mobileCombatPage.goto(playerWorlds.combatUrl, { waitUntil: 'networkidle' });
      await mobileCombatPage.getByRole('button', { name: /Enter Chapel Threshold/i }).click();
      await mobileCombatPage
        .locator('#boot-overlay')
        .waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.webgl });
      await mobileCombatPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: E2E_TIMEOUTS.webgl });
      await panAndClickMobile3dPin(mobileCombatPage, '.occupant-pin[data-occupant-id="oathbound-sentinel"]');
      await mobileCombatPage
        .locator('#rpg-dialogue-drawer:not([hidden])')
        .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await mobileCombatPage.getByRole('button', { name: /Confront Oathbound Sentinel/i }).click();
      await mobileCombatPage
        .locator('#rpg-encounter-hud:not([hidden])')
        .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await assertNoHorizontalOverflow(mobileCombatPage, 'mobile 390x844 Encounter HUD');
      await mobileCombatPage.close();

      assert.deepEqual(
        [
          ...mobileCollectors.consoleErrors,
          ...mobileRpgCollectors.consoleErrors,
          ...mobileCombatCollectors.consoleErrors,
        ],
        [],
        'Expected 0 Mobile Player console.error messages',
      );
      assert.deepEqual(
        [
          ...mobileCollectors.pageErrors,
          ...mobileRpgCollectors.pageErrors,
          ...mobileCombatCollectors.pageErrors,
        ],
        [],
        'Expected 0 Mobile Player pageerror exceptions',
      );
    } finally {
      await mobileContext.close();
    }
  });

  test('Stage D colorScheme:light dark-shell contract & prefers-reduced-motion on Studio & Web Player', async ({
    browser,
    studioServer,
    playerWorlds,
  }) => {
    const lightSchemeContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'light',
    });

    try {
      const lightStudioPage = await lightSchemeContext.newPage();
      const studioCollectors = attachPageErrorCollectors(lightStudioPage);
      await lightStudioPage.goto(studioServer.url, { waitUntil: 'networkidle' });
      await lightStudioPage
        .getByRole('heading', { level: 1, name: /Charter Worlds/i })
        .waitFor({ timeout: E2E_TIMEOUTS.ui });
      await lightStudioPage.getByText(/WS Ready/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
      const studioColorScheme = await lightStudioPage.evaluate(
        () => getComputedStyle(document.documentElement).colorScheme,
      );
      assert.ok(
        studioColorScheme.includes('dark'),
        `Expected Studio to enforce color-scheme: dark under colorScheme:'light', got "${studioColorScheme}"`,
      );
      await assertZeroAxeViolations(lightStudioPage, 'Studio under colorScheme:light (dark cinema shell)');
      await lightStudioPage.getByRole('tab', { name: /Cast & Rules/i }).click();
      await assertZeroAxeViolations(lightStudioPage, 'Studio Cast & Rules tab under colorScheme:light');
      await lightStudioPage.getByRole('button', { name: 'Export .cwbundle' }).click();
      await lightStudioPage
        .getByRole('dialog', { name: /Export Portable World Bundle/i })
        .waitFor({ timeout: E2E_TIMEOUTS.ui });
      await assertZeroAxeViolations(lightStudioPage, 'Studio Export modal under colorScheme:light');
      await lightStudioPage.keyboard.press('Escape');
      await lightStudioPage.getByRole('button', { name: 'Town Audit' }).click();
      await lightStudioPage
        .getByRole('dialog', { name: /Town Readiness & License Audit/i })
        .waitFor({ timeout: E2E_TIMEOUTS.ui });
      await assertZeroAxeViolations(lightStudioPage, 'Studio Town Audit modal under colorScheme:light');
      await lightStudioPage.keyboard.press('Escape');
      await lightStudioPage.emulateMedia({ reducedMotion: 'reduce' });
      await assertReducedMotionCollapsed(lightStudioPage, 'Studio prefers-reduced-motion: reduce');
      await lightStudioPage.close();

      const lightPlayerPage = await lightSchemeContext.newPage();
      const playerCollectors = attachPageErrorCollectors(lightPlayerPage);
      await lightPlayerPage.goto(playerWorlds.subpathUrl, { waitUntil: 'networkidle' });
      await lightPlayerPage.getByRole('button', { name: /Enter Chapel Threshold/i }).click();
      await lightPlayerPage
        .locator('#boot-overlay')
        .waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.webgl });
      const playerColorScheme = await lightPlayerPage.evaluate(
        () => getComputedStyle(document.documentElement).colorScheme,
      );
      assert.ok(
        playerColorScheme.includes('dark'),
        `Expected Web Player to enforce color-scheme: dark under colorScheme:'light', got "${playerColorScheme}"`,
      );
      await lightPlayerPage.locator('#exit-bar button', { hasText: /Chapel Nave/i }).first().click();
      await lightPlayerPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: E2E_TIMEOUTS.webgl });
      await assertZeroAxeViolations(
        lightPlayerPage,
        'Web Player under colorScheme:light (dark cinema shell)',
      );
      await lightPlayerPage.locator('#rpg-bag-btn').click();
      await lightPlayerPage
        .locator('#rpg-bag-drawer:not([hidden])')
        .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await assertZeroAxeViolations(lightPlayerPage, 'Web Player Bag Drawer under colorScheme:light');
      await lightPlayerPage.keyboard.press('Escape');
      await lightPlayerPage.emulateMedia({ reducedMotion: 'reduce' });
      await assertReducedMotionCollapsed(lightPlayerPage, 'Web Player prefers-reduced-motion: reduce');
      await lightPlayerPage.close();

      assert.deepEqual(
        [...studioCollectors.consoleErrors, ...playerCollectors.consoleErrors],
        [],
        'Expected 0 console errors in colorScheme:light context',
      );
      assert.deepEqual(
        [...studioCollectors.pageErrors, ...playerCollectors.pageErrors],
        [],
        'Expected 0 page errors in colorScheme:light context',
      );
    } finally {
      await lightSchemeContext.close();
    }
  });
});
