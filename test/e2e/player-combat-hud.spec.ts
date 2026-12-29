// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/e2e/player-combat-hud.spec.ts
// PR 12B: 3-Browser WCAG 2.1 AA Encounter HUD, 5-Slot Equipment Loadout & NPC Disposition Pill E2E.

import assert from 'node:assert/strict';
import { test } from './fixtures.js';
import {
  assertDialogFocusTrap,
  assertReducedMotionCollapsed,
  assertZeroAxeViolations,
  E2E_TIMEOUTS,
  readCspViolations,
} from './helpers.js';

test.describe('PR 12B Encounter HUD, 5-slot equipment loadout & NPC disposition', () => {
  test('equip weapon, confront hostile, 0-stamina focus, radiogroup, item picker & defeat rewind', async ({
    playerWorlds,
    e2ePage,
  }) => {
    const { page: combatPage, collectors } = e2ePage;

    const combatResp = await combatPage.goto(playerWorlds.combatUrl, { waitUntil: 'networkidle' });
    assert.ok(combatResp && combatResp.ok(), `Expected HTTP 200 on ${playerWorlds.combatUrl}`);
    await combatPage.getByRole('button', { name: /Enter Chapel Threshold/i }).click();
    await combatPage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.webgl });
    await combatPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: E2E_TIMEOUTS.webgl });

    // 1. 5-Slot Equipment Loadout inside Bag (I): axe-core -> Equip Warden Mace -> verify effective Might 7 (4+3)
    await combatPage.keyboard.press('KeyI');
    const cBag = combatPage.locator('#rpg-bag-drawer[role="dialog"]:not([hidden])');
    await cBag.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await cBag.getByText(/Equipped Loadout \(5 Slots\)/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(combatPage, 'PR 12B Bag Drawer 5-Slot Equipment Loadout');
    await cBag.getByRole('button', { name: 'Equip Warden Mace' }).click();
    await cBag.getByText(/Might 7 \(4\+3\)/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(combatPage, 'PR 12B Bag Drawer after Equipping Weapon');
    await combatPage.keyboard.press('Escape');
    await combatPage.locator('#rpg-bag-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

    // 2. Dialogue Drawer NPC Disposition Pill + [Confront] button on parleyable hostile
    const sentinelPin = combatPage.locator('.occupant-pin[data-occupant-id="oathbound-sentinel"]');
    await sentinelPin.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
    const acolytePin = combatPage.locator('.occupant-pin[data-occupant-id="hollow-acolyte"]');
    await acolytePin.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
    assert.equal(
      await acolytePin.evaluate((el) => el.classList.contains('hostile')),
      true,
      'Expected direct hostile pin to carry .hostile class',
    );
    await sentinelPin.click();
    const cDlg = combatPage.locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])');
    await cDlg.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await cDlg.getByText(/Disposition: Neutral/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(combatPage, 'PR 12B Dialogue Drawer with Disposition Pill and Confront');

    // 3. Click [Confront] -> WCAG 2.1 AA Encounter HUD opens (0-stamina auto-focuses Guard, Saves disabled)
    await cDlg.getByRole('button', { name: /Confront Oathbound Sentinel/i }).click();
    const encHud = combatPage.locator('#rpg-encounter-hud[role="dialog"]:not([hidden])');
    await encHud.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    assert.equal(
      await combatPage.locator('#rpg-saves-btn').isDisabled(),
      true,
      'Expected Saves button disabled while encounter is active',
    );
    const strikeAriaDisabled = await encHud
      .locator('[data-enc-verb="attack"]')
      .getAttribute('aria-disabled');
    assert.equal(strikeAriaDisabled, 'true', 'Expected Strike aria-disabled="true" at 0 stamina');
    const activeVerb0 = await combatPage.evaluate(
      () => (document.activeElement as HTMLElement | null)?.dataset?.encVerb ?? null,
    );
    assert.equal(activeVerb0, 'guard', 'Expected 0-stamina focus auto-advanced to Guard (never body)');
    await assertZeroAxeViolations(combatPage, 'PR 12B Encounter HUD multi-target + 0-stamina state');
    await assertDialogFocusTrap(combatPage, encHud, 'Web Player Encounter HUD');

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
    await encHud
      .locator('.cw-enc-item-picker:not([hidden])')
      .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(combatPage, 'PR 12B Encounter HUD consumable picker open');
    await combatPage.keyboard.press('Escape');
    await encHud.locator('.cw-enc-item-picker').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });
    const restoredVerb = await combatPage.evaluate(
      () => (document.activeElement as HTMLElement | null)?.dataset?.encVerb ?? null,
    );
    assert.equal(restoredVerb, 'use', 'Expected Escape from item picker to restore focus to [4] Use Item');

    // 6. Drive to Defeat Recovery bar via [2] Guard -> axe-core -> [1] Rewind
    for (let step = 0; step < 6; step++) {
      const hasDefeat = await encHud.locator('[data-enc-verb="rewind"]').isVisible();
      if (hasDefeat) break;
      await combatPage.keyboard.press('Digit2');
      await combatPage.waitForTimeout(100);
    }
    await encHud.locator('[data-enc-verb="rewind"]').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(combatPage, 'PR 12B Encounter HUD Defeat Recovery bar');
    await combatPage.keyboard.press('Digit1');
    await combatPage.locator('#rpg-encounter-hud').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });
    assert.equal(
      await combatPage.locator('#rpg-saves-btn').isDisabled(),
      false,
      'Expected Saves button re-enabled after Rewind Before Encounter',
    );

    const combatCspViolations = await readCspViolations(combatPage);
    assert.deepEqual(combatCspViolations, [], 'Expected 0 CSP violations on PR 12B combat player');
    assert.deepEqual(collectors.consoleErrors, [], 'Expected 0 console errors on PR 12B combat player');
    assert.deepEqual(collectors.pageErrors, [], 'Expected 0 page errors on PR 12B combat player');
  });
});
