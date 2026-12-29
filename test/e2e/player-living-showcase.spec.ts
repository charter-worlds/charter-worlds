// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/e2e/player-living-showcase.spec.ts
// PR 12D Two-Route 3-Browser E2E on Exported `init --demo --living` (The Chapel Threshold)
// + PR 13A 4-Runtime Byte-Exact stateHash + Bidirectional CW1. Cross-Decode Parity
// (Node <-> Chromium/Firefox/WebKit) inside `#sandboxed-living-player` iframe.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ProjectStore } from '../../src/server/project-store.js';
import { CharterRpgSession } from '../../src/shared/rpg-session.js';
import { decodeClipboardSaveCode } from '../../src/shared/snapshot-codec.js';
import { test } from './fixtures.js';
import {
  assertWebglCanvasNonBlank,
  assertZeroAxeViolations,
  attachCspAndAudioInitScript,
  attachPageErrorCollectors,
  E2E_TIMEOUTS,
  readCspViolations,
} from './helpers.js';

const EXPECTED_ROUTE_B_PACK_HASH =
  '04578bf5ade251240965aafb367a3a41a2dd95eabe434662f8b247daa0fa81c6';
const EXPECTED_ROUTE_B_LIVE_STATE_HASH = 'ab4514d5aab5f2ce9d4943b30caa5870';
const EXPECTED_ROUTE_B_SNAPSHOT_STATE_HASH = 'fc0a1f9bbb5106f7ec5b8280086be286';
const EXPECTED_POST_EPILOGUE_LIVE_STATE_HASH = '034757909b712d591192bc6508d3fa76';
const EXPECTED_POST_EPILOGUE_SNAPSHOT_STATE_HASH = '98ba5d73db392a703d774e1024607c66';

test.describe('PR 12D Living Showcase two-route & PR 13A 4-runtime stateHash parity', () => {
  test('Route A: out-of-order quest, defeat rewind, tactical combat victory & Crypt Threshold', async ({
    browserEngine,
    playerWorlds,
    e2ePage,
  }) => {
    const { page: routeAPage, collectors } = e2ePage;

    const routeAResp = await routeAPage.goto(playerWorlds.livingDemoUrl, {
      waitUntil: 'networkidle',
    });
    assert.ok(routeAResp && routeAResp.ok(), `Expected HTTP 200 on ${playerWorlds.livingDemoUrl}`);
    await routeAPage.getByRole('button', { name: /Enter The Chapel Threshold/i }).click();
    await routeAPage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.webgl });
    await routeAPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: E2E_TIMEOUTS.webgl });
    await assertWebglCanvasNonBlank(
      routeAPage,
      `Cloister Courtyard demo WebGL2 canvas (${browserEngine})`,
      'canvas#splat-canvas',
    );
    await assertZeroAxeViolations(
      routeAPage,
      'PR 12D Living Showcase Cloister Courtyard 3DGS + standees + 2-frame props',
    );

    // Open Lantern Pedestal (2-frame prop-strip) -> sets nave_key + grants Lantern, 2x Tonic, Votive Seal
    const livingLanternA = routeAPage.locator('.hotspot-pin[data-hotspot-id="lantern-pedestal"]');
    await livingLanternA.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
    await livingLanternA.click();
    await routeAPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await routeAPage.keyboard.press('KeyE');
    await routeAPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

    // Present Votive Seal to Brother Anselm -> grants Warden's Mace + Cloister Hauberk
    const anselmPinA = routeAPage.locator('.occupant-pin[data-occupant-id="brother-anselm"]');
    await anselmPinA.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
    await anselmPinA.click();
    await routeAPage
      .locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])')
      .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await routeAPage.keyboard.press('Digit1');
    await routeAPage.locator('#rpg-dialogue-drawer').getByText(/Warden's Mace/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await routeAPage.keyboard.press('Escape');
    await routeAPage.locator('#rpg-dialogue-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

    // Speak with Sister Mara AFTER taking nave_key -> offers quest & reconciles stage 1 -> stage 2
    const maraPinA = routeAPage.locator('.occupant-pin[data-occupant-id="sister-mara"]');
    await maraPinA.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
    await maraPinA.click();
    await routeAPage
      .locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])')
      .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await routeAPage.keyboard.press('Escape');
    await routeAPage.locator('#rpg-dialogue-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

    // Enter Chapel Nave -> verify Crypt Threshold exit is locked by Oathbound Sentinel
    await routeAPage.locator('#exit-bar button', { hasText: /Chapel Archway/i }).click();
    await routeAPage.waitForFunction(
      () => /Chapel Nave/i.test(document.getElementById('room-badge')?.textContent ?? ''),
      { timeout: E2E_TIMEOUTS.webgl },
    );
    await routeAPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: E2E_TIMEOUTS.webgl });
    const cryptExitBtnA = routeAPage.locator('#exit-bar button', { hasText: /Crypt Threshold/i });
    assert.equal(
      await cryptExitBtnA.evaluate((el) => el.classList.contains('locked')),
      true,
      'Expected nave--crypt exit locked until Oathbound Sentinel is resolved',
    );

    // 1. Test Defeat -> [1] Rewind Before Encounter recovery
    const livingSentinelA = routeAPage.locator('.occupant-pin[data-occupant-id="oathbound-sentinel"]');
    await livingSentinelA.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
    await livingSentinelA.click();
    await routeAPage
      .locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])')
      .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await routeAPage.keyboard.press('Digit1'); // Draw weapon — [Confront]
    const encHudA = routeAPage.locator('#rpg-encounter-hud[role="dialog"]:not([hidden])');
    await encHudA.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    let drankInTestDefeat = false;
    for (let step = 0; step < 22; step++) {
      if (await encHudA.locator('[data-enc-verb="rewind"]').isVisible()) break;
      if (!drankInTestDefeat && step === 1) {
        await routeAPage.keyboard.press('Digit4');
        const tonicBtn = encHudA.locator('.cw-enc-item-btn[data-item-id="monastery-tonic"]');
        await tonicBtn.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
        await tonicBtn.click();
        drankInTestDefeat = true;
      } else {
        await routeAPage.keyboard.press('Digit2');
      }
      await routeAPage.waitForTimeout(80);
    }
    await encHudA.locator('[data-enc-verb="rewind"]').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await routeAPage.keyboard.press('Digit1'); // [1] Rewind Before Encounter
    await routeAPage.locator('#rpg-encounter-hud').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

    // Verify Bag (I) restored 2x Monastery Tonic & equip Sanctified Lantern + Warden's Mace + Cloister Hauberk
    await routeAPage.keyboard.press('KeyI');
    const bagA = routeAPage.locator('#rpg-bag-drawer[role="dialog"]:not([hidden])');
    await bagA.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await bagA.getByText(/Monastery Tonic ×2/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await bagA.getByRole('button', { name: 'Equip Sanctified Lantern' }).click();
    await bagA.getByRole('button', { name: "Equip Warden's Mace" }).click();
    await bagA.getByRole('button', { name: 'Equip Cloister Hauberk' }).click();
    await routeAPage.keyboard.press('Escape');
    await routeAPage.locator('#rpg-bag-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

    // Decipher Vesper Altar & equip Vesper Charm
    const altarPinA = routeAPage.locator('.hotspot-pin[data-hotspot-id="altar-ledger"]');
    await altarPinA.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
    await altarPinA.click();
    await routeAPage
      .locator('#rpg-prop-drawer[role="dialog"]:not([hidden])')
      .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await routeAPage.keyboard.press('Digit1');
    await routeAPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await routeAPage.keyboard.press('KeyE');
    await routeAPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

    await routeAPage.keyboard.press('KeyI');
    await bagA.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await bagA.getByRole('button', { name: 'Equip Vesper Charm' }).click();
    await bagA.getByText(/Might 7 \(4\+3\)/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await bagA.getByText(/Will 6 \(3\+3\)/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await routeAPage.keyboard.press('Escape');
    await routeAPage.locator('#rpg-bag-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

    // 2. Defeat Oathbound Sentinel & Hollow Acolyte in tactical combat via keyboard controls
    await livingSentinelA.click();
    const sentDlgA = routeAPage.locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])');
    await sentDlgA.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await sentDlgA.getByRole('button', { name: /Confront Oathbound Sentinel/i }).click();
    await encHudA.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(routeAPage, 'PR 12D Living Showcase Tactical Combat Encounter HUD');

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
    await encHudA.locator('[data-enc-verb="continue"]').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await routeAPage.keyboard.press('Enter');
    await routeAPage.locator('#rpg-encounter-hud').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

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
      { timeout: E2E_TIMEOUTS.webgl },
    );
    await routeAPage.waitForFunction(
      () => /LIVE 3DGS · WebGL2 · .*17\.9k splats/i.test(document.getElementById('stage-status')?.textContent ?? ''),
      { timeout: E2E_TIMEOUTS.webgl },
    );
    const reliquaryPinA = routeAPage.locator('.hotspot-pin[data-hotspot-id="sealed-reliquary"]');
    await reliquaryPinA.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
    await reliquaryPinA.click();
    await routeAPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await routeAPage.keyboard.press('KeyE');
    await routeAPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(
      routeAPage,
      'PR 12D Living Showcase Crypt Threshold 3DGS after combat victory',
    );

    // Verify quest completed in Quests (J)
    await routeAPage.keyboard.press('KeyJ');
    const qDrawerA = routeAPage.locator('#rpg-quests-drawer[role="dialog"]:not([hidden])');
    await qDrawerA.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await qDrawerA.getByText(/Cross the Crypt Threshold/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await qDrawerA.getByText('Completed', { exact: true }).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await routeAPage.keyboard.press('Escape');

    assert.deepEqual(await readCspViolations(routeAPage), [], 'Expected 0 CSP violations on PR 12D Route A');
    assert.deepEqual(collectors.httpErrors, [], 'Expected 0 HTTP errors on PR 12D Route A');
    assert.deepEqual(collectors.consoleErrors, [], 'Expected 0 console errors on PR 12D Route A');
    assert.deepEqual(collectors.pageErrors, [], 'Expected 0 page errors on PR 12D Route A');
  });

  test('Route B: peaceful parley + PR 13A 4-runtime byte-exact stateHash & sandboxed iframe CW1. parity', async ({
    browser,
    browserEngine,
    playerWorlds,
  }) => {
    const routeBContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await attachCspAndAudioInitScript(routeBContext);

    try {
      const routeBPage = await routeBContext.newPage();
      const routeBCollectors = attachPageErrorCollectors(routeBPage);

      const routeBResp = await routeBPage.goto(playerWorlds.livingDemoUrl, {
        waitUntil: 'networkidle',
      });
      assert.ok(routeBResp && routeBResp.ok(), `Expected HTTP 200 on ${playerWorlds.livingDemoUrl} (Route B)`);
      await routeBPage.getByRole('button', { name: /Enter The Chapel Threshold/i }).click();
      await routeBPage.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.webgl });
      await routeBPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: E2E_TIMEOUTS.webgl });

      // Open Lantern Pedestal -> Equip Sanctified Lantern (Will 5) -> Kindle Courtyard Brazier -> Present Votive Seal to Anselm
      await routeBPage.locator('.hotspot-pin[data-hotspot-id="lantern-pedestal"]').click();
      await routeBPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await routeBPage.keyboard.press('KeyE');
      await routeBPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

      await routeBPage.keyboard.press('KeyI');
      const bagB = routeBPage.locator('#rpg-bag-drawer[role="dialog"]:not([hidden])');
      await bagB.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await bagB.getByRole('button', { name: 'Equip Sanctified Lantern' }).click();
      await bagB.getByText(/Will 5 \(3\+2\)/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
      await routeBPage.keyboard.press('Escape');
      await routeBPage.locator('#rpg-bag-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

      await routeBPage.locator('.hotspot-pin[data-hotspot-id="courtyard-brazier"]').click();
      await routeBPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await routeBPage.keyboard.press('KeyE');
      await routeBPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

      await routeBPage.locator('.occupant-pin[data-occupant-id="brother-anselm"]').click();
      await routeBPage
        .locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])')
        .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await routeBPage.keyboard.press('Digit1'); // Present Votive Seal -> Trust +0.30
      await routeBPage.keyboard.press('Escape');
      await routeBPage.locator('#rpg-dialogue-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

      // Offer quest from Sister Mara
      await routeBPage.locator('.occupant-pin[data-occupant-id="sister-mara"]').click();
      await routeBPage
        .locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])')
        .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await routeBPage.keyboard.press('Escape');
      await routeBPage.locator('#rpg-dialogue-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

      // Enter Chapel Nave -> Decipher Vesper Altar -> Parley peacefully past Oathbound Sentinel (`pacify-hostile`)
      await routeBPage.locator('#exit-bar button', { hasText: /Chapel Archway/i }).click();
      await routeBPage.waitForFunction(
        () => /Chapel Nave/i.test(document.getElementById('room-badge')?.textContent ?? ''),
        { timeout: E2E_TIMEOUTS.webgl },
      );
      await routeBPage.getByText(/LIVE 3DGS · WebGL2/i).waitFor({ timeout: E2E_TIMEOUTS.webgl });

      await routeBPage.locator('.hotspot-pin[data-hotspot-id="altar-ledger"]').click();
      await routeBPage
        .locator('#rpg-prop-drawer[role="dialog"]:not([hidden])')
        .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await routeBPage.keyboard.press('Digit1');
      await routeBPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await routeBPage.keyboard.press('KeyE');
      await routeBPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

      const livingSentinelB = routeBPage.locator('.occupant-pin[data-occupant-id="oathbound-sentinel"]');
      await livingSentinelB.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
      await livingSentinelB.click();
      const sentDlgB = routeBPage.locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])');
      await sentDlgB.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await routeBPage.keyboard.press('Digit1'); // Present Abbot's Charter
      await sentDlgB.getByText(/Invoke the Abbot's Charter/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
      await routeBPage.keyboard.press('Digit1'); // Invoke Charter -> pacify-hostile!
      await sentDlgB
        .getByText(/descend to the Crypt Threshold in peace/i)
        .waitFor({ timeout: E2E_TIMEOUTS.ui });
      await assertZeroAxeViolations(routeBPage, 'PR 12D Living Showcase Peaceful Parley Dialogue');
      await routeBPage.keyboard.press('Escape');
      await routeBPage.locator('#rpg-dialogue-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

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
        { timeout: E2E_TIMEOUTS.webgl },
      );
      await routeBPage.waitForFunction(
        () => /LIVE 3DGS · WebGL2 · .*17\.9k splats/i.test(document.getElementById('stage-status')?.textContent ?? ''),
        { timeout: E2E_TIMEOUTS.webgl },
      );
      const reliquaryPinB = routeBPage.locator('.hotspot-pin[data-hotspot-id="sealed-reliquary"]');
      await reliquaryPinB.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
      await reliquaryPinB.click();
      await routeBPage.locator('#lore-card:not([hidden])').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await routeBPage.keyboard.press('KeyE');
      await routeBPage.locator('#lore-card').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

      await routeBPage.locator('#rpg-saves-btn').click();
      const savesB = routeBPage.locator('#rpg-saves-drawer[role="dialog"]:not([hidden])');
      await savesB.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await savesB.getByRole('button', { name: /Copy CW1\. Code/i }).click();
      await routeBPage.waitForFunction(
        () =>
          (document.getElementById('cw-save-code-input') as HTMLTextAreaElement | null)?.value.startsWith(
            'CW1.',
          ),
        { timeout: E2E_TIMEOUTS.ui },
      );
      const livingCw1Code = await savesB.locator('#cw-save-code-input').inputValue();
      assert.ok(livingCw1Code.startsWith('CW1.'), 'Expected valid CW1. clipboard save code on Route B');

      const livingDemoProject = new ProjectStore({
        worldsDir: join(playerWorlds.livingDemoInitDir, 'worlds'),
      }).getProject('cloister-chapel-demo');
      assert.ok(
        livingDemoProject,
        'Expected initialized cloister-chapel-demo project for Node parity check',
      );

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

      // Direction 2 (Node -> Browser -> Node)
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

      assert.deepEqual(await readCspViolations(routeBPage), [], 'Expected 0 CSP violations on PR 12D Route B');
      assert.deepEqual(routeBCollectors.httpErrors, [], 'Expected 0 HTTP errors on PR 12D Route B');
      assert.deepEqual(routeBCollectors.consoleErrors, [], 'Expected 0 console errors on PR 12D Route B');
      assert.deepEqual(routeBCollectors.pageErrors, [], 'Expected 0 page errors on PR 12D Route B');
      await routeBPage.close();

      // Import Node-encoded Route B CW1. code inside `#sandboxed-living-player` iframe
      const livingSandboxPage = await routeBContext.newPage();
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
      const sandboxCollectors = attachPageErrorCollectors(livingSandboxPage);
      const livingSandboxResp = await livingSandboxPage.goto(playerWorlds.livingSandboxHostUrl, {
        waitUntil: 'networkidle',
      });
      assert.ok(
        livingSandboxResp && livingSandboxResp.ok(),
        'Expected HTTP 200 on sandbox-living-host.html',
      );
      const lsFrame = livingSandboxPage.frameLocator('#sandboxed-living-player');
      await lsFrame
        .getByRole('button', { name: /Enter The Chapel Threshold/i })
        .waitFor({ timeout: E2E_TIMEOUTS.webgl });
      await lsFrame.getByRole('button', { name: /Enter The Chapel Threshold/i }).click();
      await lsFrame.locator('#boot-overlay').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.webgl });
      await lsFrame.locator('#rpg-saves-btn').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
      await lsFrame.locator('#rpg-saves-btn').click();
      const lsSaves = lsFrame.locator('#rpg-saves-drawer[role="dialog"]:not([hidden])');
      await lsSaves.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await lsSaves.locator('#cw-save-code-input').fill(nodeEncodedRouteBCw1);
      await lsSaves.getByRole('button', { name: /Load CW1\. Code/i }).click();
      await lsFrame.locator('#rpg-saves-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });
      await lsFrame
        .locator('#room-badge')
        .getByText(/Crypt Threshold/i)
        .waitFor({ timeout: E2E_TIMEOUTS.webgl });

      // Traverse back Crypt Threshold -> Chapel Nave -> Cloister Courtyard -> Sister Mara peaceful epilogue!
      await lsFrame.locator('#exit-bar button', { hasText: /Chapel Nave/i }).click();
      await lsFrame
        .locator('#room-badge')
        .getByText(/Chapel Nave/i)
        .waitFor({ timeout: E2E_TIMEOUTS.webgl });
      await lsFrame.locator('#exit-bar button', { hasText: /Cloister Courtyard/i }).click();
      await lsFrame
        .locator('#room-badge')
        .getByText(/Cloister Courtyard/i)
        .waitFor({ timeout: E2E_TIMEOUTS.webgl });
      const maraSandboxPin = lsFrame.locator('.occupant-pin[data-occupant-id="sister-mara"]');
      await maraSandboxPin.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
      await maraSandboxPin.click();
      const maraSandboxDlg = lsFrame.locator('#rpg-dialogue-drawer[role="dialog"]:not([hidden])');
      await maraSandboxDlg.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await maraSandboxDlg.getByText(/Report peaceful passage/i).click();
      await maraSandboxDlg.getByText(/mercy above iron/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
      await maraSandboxDlg.getByRole('button', { name: /Close/i }).click();
      await lsFrame.locator('#rpg-dialogue-drawer').waitFor({ state: 'hidden', timeout: E2E_TIMEOUTS.ui });

      // Export post-epilogue CW1. from sandboxed browser engine & assert byte-exact stateHash parity against Node!
      await lsFrame.locator('#rpg-saves-btn').click();
      const lsSavesPost = lsFrame.locator('#rpg-saves-drawer[role="dialog"]:not([hidden])');
      await lsSavesPost.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
      await lsSavesPost.locator('#cw-save-code-input').fill('');
      await lsSavesPost.getByRole('button', { name: /Copy CW1\. Code/i }).click();
      let browserPostEpilogueCw1 = '';
      const postDeadline = Date.now() + E2E_TIMEOUTS.ui;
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

      assert.deepEqual(
        await readCspViolations(livingSandboxPage),
        [],
        'Expected 0 CSP violations on PR 12D living sandbox host',
      );
      assert.deepEqual(sandboxCollectors.httpErrors, [], 'Expected 0 HTTP errors on living sandbox host');
      assert.deepEqual(sandboxCollectors.consoleErrors, [], 'Expected 0 console errors on living sandbox host');
      assert.deepEqual(sandboxCollectors.pageErrors, [], 'Expected 0 page errors on living sandbox host');
    } finally {
      await routeBContext.close();
    }
  });
});
