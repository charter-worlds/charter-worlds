// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/e2e/player-rpg-drawers.spec.ts
// Exported voiced RPG Chapel Threshold (/demo-town/index.html) non-root subpath test:
// WebGL2 + worker, 3D portal & occupant standee, Dialogue + Voice + Mute, Bag, Quests,
// Prop Action Choice + Caption Pill, Saves (Slot 1 + CW1. code), and 2D Anchor Vignette fallback.

import assert from 'node:assert/strict';
import { test } from './fixtures.js';
import {
  assertDialogFocusTrap,
  assertDialogFocusTrapAndRestore,
  assertWebglCanvasNonBlank,
  assertZeroAxeViolations,
  E2E_TIMEOUTS,
  readCspViolations,
} from './helpers.js';

test.describe('Exported RPG Web Player drawers, voice & subpath hosting', () => {
  test('non-root /demo-town/ WebGL2, voice ducking, 4 lazy WCAG drawers & 2D portal fallback', async ({
    browserEngine,
    playerWorlds,
    e2ePage,
  }) => {
    const { page: playerPage, collectors } = e2ePage;

    const playerResp = await playerPage.goto(playerWorlds.subpathUrl, { waitUntil: 'networkidle' });
    assert.ok(playerResp && playerResp.ok(), `Expected HTTP 200 on ${playerWorlds.subpathUrl}`);

    // Boot plaque WCAG 2.1 AA audit
    const enterBtn = playerPage.getByRole('button', { name: /Enter Chapel Threshold/i });
    await enterBtn.waitFor({ timeout: E2E_TIMEOUTS.webgl });
    await assertZeroAxeViolations(playerPage, 'non-root subpath static player boot overlay');

    await enterBtn.click();
    await playerPage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.webgl });
    await assertZeroAxeViolations(playerPage, 'non-root subpath static player after entering');

    // Walk into baked Chapel Nave via exit bar and prove non-root ./assets/splat-decode.worker + LIVE 3DGS WebGL2
    await playerPage.locator('#exit-bar button', { hasText: /Chapel Nave/i }).first().click();
    await playerPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: E2E_TIMEOUTS.webgl });
    await assertWebglCanvasNonBlank(playerPage, `Static Player Chapel Nave (${browserEngine})`);

    const subpathWorkerUrl =
      collectors.workerUrls.find(
        (u) => u.includes('/demo-town/assets/') && u.includes('splat-decode.worker'),
      ) ?? null;
    if (browserEngine === 'chromium') {
      assert.ok(
        subpathWorkerUrl,
        `Expected relative non-root subpath worker /demo-town/assets/splat-decode.worker-*.js; observed: ${JSON.stringify(collectors.workerUrls)}`,
      );
    }

    // Projected 3D portal plaque + PR 10B placed 3D occupant standee [Talk] pin visible over WebGL2 canvas
    const playerPortalPlaque = playerPage.locator('.portal-plaque:not([hidden])').first();
    await playerPortalPlaque.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
    const playerOccupantPin = playerPage.locator('.occupant-pin:not([hidden])').first();
    await playerOccupantPin.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
    await assertZeroAxeViolations(
      playerPage,
      'non-root subpath static player live 3DGS + 3D portal + standee',
    );

    // PR 10C: Verify Vestry Door is locked initially -> click occupant [Talk] pin -> Dialogue Drawer
    assert.equal(
      await playerPage.locator('#exit-bar button.locked').count(),
      1,
      'Expected Vestry Door exit to start locked before Aldric dialogue',
    );
    await playerOccupantPin.click();
    const dlgDrawer = playerPage.locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])');
    await dlgDrawer.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });

    // PR 11C: Stripped dialogue lines, single-announce WCAG guarantee, WebAudio decodeAudioData, Replay Voice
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
    await replayVoiceBtn.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await playerPage.waitForFunction(
      () => Number((window as unknown as Record<string, unknown>).__charterDecodedVoices ?? 0) >= 1,
      { timeout: E2E_TIMEOUTS.ui },
    );
    await replayVoiceBtn.click();
    await replayVoiceBtn.click();
    await assertZeroAxeViolations(
      playerPage,
      'non-root subpath static player WCAG 2.1 AA Dialogue Drawer + Voice open',
    );
    await playerPage.keyboard.press('Digit1');
    await playerPage.locator('#rpg-dialogue-drawer .cw-dialogue-check.pass').waitFor({
      state: 'visible',
      timeout: E2E_TIMEOUTS.ui,
    });
    const noticeText =
      (await playerPage.locator('#rpg-dialogue-drawer .cw-dialogue-notice').textContent())?.trim() ??
      '';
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

    // Toggle global Mute (Audio: On -> Audio: Off -> Audio: On)
    await playerPage.locator('#audio-toggle-btn').click();
    assert.equal(await playerPage.locator('#audio-toggle-btn').getAttribute('aria-pressed'), 'false');
    await playerPage.locator('#audio-toggle-btn').click();
    assert.equal(await playerPage.locator('#audio-toggle-btn').getAttribute('aria-pressed'), 'true');
    assert.equal(
      await playerPage.locator('#exit-bar button.locked').count(),
      0,
      'Expected Vestry Door exit to unlock immediately after dialogue set aldric_blessing in world.globals',
    );

    // 1. Bag Drawer (`#rpg-bag-btn`)
    const playerBagBtn = playerPage.locator('#rpg-bag-btn');
    await playerBagBtn.click();
    const bagDrawer = playerPage.locator('#rpg-bag-drawer[role="dialog"]:not([hidden])');
    await bagDrawer.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(playerPage, 'PR 11B Web Player Bag Drawer open');
    const useBellBtn = bagDrawer.getByRole('button', { name: 'Use Vespers Bell' });
    assert.equal(
      await useBellBtn.isDisabled(),
      true,
      'Expected Vespers Bell disabled outside Vestry Door',
    );
    await bagDrawer.getByRole('button', { name: 'Use Votive Salve' }).click();
    await bagDrawer.getByText(/warm myrrh steadies your nerves/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await assertDialogFocusTrapAndRestore(playerPage, bagDrawer, playerBagBtn, 'Web Player Bag Drawer');

    // 2. Quest Journal Drawer (`#rpg-quests-btn`)
    const playerQuestsBtn = playerPage.locator('#rpg-quests-btn');
    await playerQuestsBtn.click();
    const questsDrawer = playerPage.locator('#rpg-quests-drawer[role="dialog"]:not([hidden])');
    await questsDrawer.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await questsDrawer.getByText(/Vigil of the Nave/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await questsDrawer.getByText(/0 \/ 2/).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(playerPage, 'PR 11B Web Player Quest Journal Drawer open');
    await assertDialogFocusTrapAndRestore(
      playerPage,
      questsDrawer,
      playerQuestsBtn,
      'Web Player Quest Journal Drawer',
    );

    // 3. Prop Action Choice Drawer + closed-drawer Voice Caption Pill
    const reliquaryPin = playerPage.locator('.hotspot-pin[data-hotspot-id="altar-reliquary"]');
    await reliquaryPin.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
    await reliquaryPin.click();
    const propDrawer = playerPage.locator('#rpg-prop-drawer[role="dialog"]:not([hidden])');
    await propDrawer.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    const lockedPropBtn = propDrawer.locator('button[data-transition-id="unlock-sigil"]');
    assert.equal(await lockedPropBtn.isDisabled(), true, 'Expected locked Abbey Sigil transition disabled');
    assert.match((await lockedPropBtn.textContent()) ?? '', /Requires: Abbey Sigil/i);
    await assertZeroAxeViolations(playerPage, 'PR 11B Web Player Prop Action Choice Drawer open');
    await assertDialogFocusTrap(playerPage, propDrawer, 'Web Player Prop Action Choice Drawer');
    await playerPage.keyboard.press('Digit2');
    await playerPage.locator('#rpg-prop-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });
    await playerPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await playerPage.keyboard.press('KeyE');
    await playerPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

    const closedCaptionPill = playerPage.locator('#rpg-voice-caption:not([hidden])');
    await closedCaptionPill.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    const closedCaptionText = (await closedCaptionPill.textContent())?.trim() ?? '';
    assert.ok(
      closedCaptionText.includes('The iron reliquary yields with a hollow chime.') &&
        !closedCaptionText.includes('{whisper}'),
      `Expected clean closed-drawer caption text, got "${closedCaptionText}"`,
    );
    await assertZeroAxeViolations(
      playerPage,
      'PR 11C Web Player closed-drawer WCAG 2.1 AA Voice Caption Pill',
    );

    // 4. Saves Drawer -> Save Slot 1 -> Copy CW1. Code -> Load Slot 1
    const playerSavesBtn = playerPage.locator('#rpg-saves-btn');
    await playerSavesBtn.click();
    const savesDrawer = playerPage.locator('#rpg-saves-drawer[role="dialog"]:not([hidden])');
    await savesDrawer.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await savesDrawer.getByText(/Browser Saves Active/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(playerPage, 'PR 11B Web Player Saves Drawer open');
    await assertDialogFocusTrapAndRestore(
      playerPage,
      savesDrawer,
      playerSavesBtn,
      'Web Player Saves Drawer',
    );
    await playerSavesBtn.click();
    await savesDrawer.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await savesDrawer.getByRole('button', { name: /Save to Slot 1/i }).click();
    await savesDrawer.getByRole('button', { name: /Load Slot 1/i }).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await savesDrawer.getByRole('button', { name: /Copy CW1\. Code/i }).click();
    await playerPage.waitForFunction(
      () =>
        (document.getElementById('cw-save-code-input') as HTMLTextAreaElement | null)?.value.startsWith(
          'CW1.',
        ),
      { timeout: E2E_TIMEOUTS.ui },
    );
    await savesDrawer.getByRole('button', { name: /Load Slot 1/i }).click();
    await playerPage.locator('#rpg-saves-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });
    await playerPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: E2E_TIMEOUTS.webgl });

    // Click projected 3D portal plaque -> transitions into unbaked room -> verify 2D Anchor Vignette fallback
    await playerPortalPlaque.click();
    await playerPage
      .locator('#anchor-fallback:not([hidden])')
      .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
    const fallbackRoomTitle = (await playerPage.locator('#anchor-room-name').textContent())?.trim() ?? '';
    assert.ok(
      fallbackRoomTitle.length > 0 && !/Chapel Nave/i.test(fallbackRoomTitle),
      `Expected 2D fallback room title after portal transition, got "${fallbackRoomTitle}"`,
    );
    await assertZeroAxeViolations(playerPage, 'non-root subpath static player 2D anchor fallback room');

    const cspViolations = await readCspViolations(playerPage);
    assert.deepEqual(
      cspViolations,
      [],
      `Expected 0 CSP violations on /demo-town/ player, got: ${JSON.stringify(cspViolations)}`,
    );
    assert.deepEqual(
      collectors.consoleErrors,
      [],
      `Expected 0 console errors on /demo-town/ player, got: ${JSON.stringify(collectors.consoleErrors)}`,
    );
    assert.deepEqual(
      collectors.pageErrors,
      [],
      `Expected 0 page errors on /demo-town/ player, got: ${JSON.stringify(collectors.pageErrors)}`,
    );
  });
});
