// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/e2e/studio-authoring.spec.ts
// Studio UI, WCAG 2.1 AA audits, WebGL2 3DGS + Web Worker, SplatTransform, WalkGrid,
// Camera Poses, 3D Portals/Characters/Props (response-awaited uploads & saves),
// Town Audit click-to-focus, Bundle/Player/Engine exports, and Studio In-Process Play Mode.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import sharp from 'sharp';
import { decodeSafeUstar } from '../../src/server/tar-bundle.js';
import { synthesizeDeterministicSpeechWav } from '../../src/server/voice-audio.js';
import { test } from './fixtures.js';
import {
  assertDialogFocusTrapAndRestore,
  assertNoHorizontalOverflow,
  assertWebglCanvasNonBlank,
  assertZeroAxeViolations,
  CLI_PATH,
  E2E_TIMEOUTS,
  listZipEntryNames,
  readCspViolations,
  REPO_ROOT,
} from './helpers.js';

test.describe('Studio authoring, exports & in-process play mode', () => {
  test('dist/player main JS stays within the 27,500 B gz9 size budget', () => {
    const playerAssetsDir = resolve(REPO_ROOT, 'dist/player/assets');
    const playerMainJs = readdirSync(playerAssetsDir).find(
      (f) => f.startsWith('index-') && f.endsWith('.js'),
    );
    assert.ok(playerMainJs, 'Expected built dist/player/assets/index-*.js');
    const playerMainRawBytes = readFileSync(join(playerAssetsDir, playerMainJs));
    const playerBundleGzipBytes = gzipSync(playerMainRawBytes, { level: 9 }).byteLength;
    assert.ok(
      playerBundleGzipBytes <= 27_500,
      `Player main JS gzip (${playerBundleGzipBytes} B) exceeded 27,500 B PR 11C ceiling`,
    );
  });

  test('Studio 3DGS authoring, response-awaited prop-strip upload, exports & in-process RPG play mode', async ({
    browserEngine,
    studioServer,
    e2ePage,
  }) => {
    const { page, collectors } = e2ePage;

    // 1. Load the real Studio served by dist/server/cli.js
    const response = await page.goto(studioServer.url, { waitUntil: 'networkidle' });
    assert.ok(response && response.ok(), `Expected HTTP 200 on ${studioServer.url}`);
    await page
      .getByRole('heading', { level: 1, name: /Charter Worlds/i })
      .waitFor({ timeout: E2E_TIMEOUTS.ui });
    await page
      .getByRole('heading', { level: 2, name: /Chapel Entrance/i })
      .waitFor({ timeout: E2E_TIMEOUTS.ui });

    // Wait for Stage WS handshake to settle cleanly
    await page.getByText(/WS Ready/i).waitFor({ timeout: E2E_TIMEOUTS.ui });

    // 2. WCAG 2.1 AA audit on initial Studio view + Stage D overflow checks (1440x900 and 1024x768)
    await assertZeroAxeViolations(page, 'initial studio view');
    await assertNoHorizontalOverflow(page, 'Studio initial view 1440x900');

    await page.setViewportSize({ width: 1024, height: 768 });
    await assertNoHorizontalOverflow(page, 'Studio Anchors tab 1024x768');
    await page.getByRole('tab', { name: /Cast & Rules/i }).click();
    await assertNoHorizontalOverflow(page, 'Studio Cast & Rules tab 1024x768');
    await page.getByRole('tab', { name: /Prompt/i }).click();
    await assertNoHorizontalOverflow(page, 'Studio Prompt tab 1024x768');
    await page.getByRole('tab', { name: /World/i }).click();
    await assertNoHorizontalOverflow(page, 'Studio World tab 1024x768');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('tab', { name: 'Anchors' }).click();

    // 3. Keyboard room node activation in TownGraphPane (Focus + Enter & Space without WalkableStage hijacking Space)
    const naveGraphNode = page
      .locator('svg .graph-node[role="button"]')
      .filter({ hasText: 'Chapel Nave' });
    await naveGraphNode.focus();
    await page.keyboard.press('Enter');
    await page
      .getByRole('heading', { level: 2, name: /Chapel Nave/i })
      .waitFor({ timeout: E2E_TIMEOUTS.ui });

    const entranceGraphNode = page
      .locator('svg .graph-node[role="button"]')
      .filter({ hasText: 'Chapel Entrance' });
    await entranceGraphNode.focus();
    await page.keyboard.press('Space');
    await page
      .getByRole('heading', { level: 2, name: /Chapel Entrance/i })
      .waitFor({ timeout: E2E_TIMEOUTS.ui });

    // Switch back to Chapel Nave for 3DGS splat + Transform + Portal verification
    await naveGraphNode.focus();
    await page.keyboard.press('Enter');
    await page
      .getByRole('heading', { level: 2, name: /Chapel Nave/i })
      .waitFor({ timeout: E2E_TIMEOUTS.ui });

    // Audit remaining inspector tabs (Cast & Rules, Prompt, World) for WCAG 2.1 AA compliance
    await page.getByRole('tab', { name: /Cast & Rules/i }).click();
    await assertZeroAxeViolations(page, 'cast & rules tab');
    await page.getByRole('tab', { name: /Prompt/i }).click();
    await assertZeroAxeViolations(page, 'prompt tab');
    await page.getByRole('tab', { name: /World/i }).click();
    await assertZeroAxeViolations(page, 'world tab');

    // 4. Open Export .cwbundle modal, verify WCAG 2.1 AA + Tab/Shift+Tab trap + Escape focus restore
    const exportBtn = page.getByRole('button', { name: 'Export .cwbundle' });
    await exportBtn.click();
    const exportDialog = page.getByRole('dialog', { name: /Export Portable World Bundle/i });
    await exportDialog.waitFor({ timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(page, 'export bundle modal open');
    await assertDialogFocusTrapAndRestore(page, exportDialog, exportBtn, 'Studio Export .cwbundle modal');

    // 5. Load real 3DGS .ply sample and prove real Web Worker + #version 300 es WebGL2 rendering
    await page.getByRole('tab', { name: 'Anchors' }).click();
    await assertZeroAxeViolations(page, 'anchors tab before splat load');

    const loadSampleBtn = page.getByRole('button', { name: /Load Sample 3DGS/i });
    await loadSampleBtn.click();

    const walkSplatBtn = page.getByRole('button', { name: /3DGS \.ply/i });
    await walkSplatBtn.waitFor({ timeout: E2E_TIMEOUTS.webgl });
    await walkSplatBtn.click();

    // Verify WebGL2 renderer badge reports LIVE 3DGS + WebGL2 (never Canvas2D fallback on any engine!)
    const webglBadge = page.getByText(/LIVE 3DGS · WebGL2 · .*k splats/i);
    await webglBadge.waitFor({ timeout: E2E_TIMEOUTS.webgl });
    const hasActiveWebgl2 = await page.evaluate(() => {
      const c = document.querySelector('canvas.splat-canvas') as HTMLCanvasElement | null;
      return (
        typeof WebGL2RenderingContext !== 'undefined' &&
        Boolean(c && c.getContext('webgl2') instanceof WebGL2RenderingContext)
      );
    });
    assert.equal(hasActiveWebgl2, true, `Expected active WebGL2RenderingContext in ${browserEngine}`);

    // Verify module Web Worker booted under strict CSP worker-src 'self' (Playwright worker event is Chromium-reliable)
    const splatWorkerUrl = collectors.workerUrls.find((u) => u.includes('splat-decode.worker')) ?? null;
    if (browserEngine === 'chromium') {
      assert.ok(
        splatWorkerUrl,
        `Expected real splat-decode.worker to instantiate; observed workers: ${JSON.stringify(collectors.workerUrls)}`,
      );
    }

    // Verify WebGL2 canvas dimensions, non-blank rendered pixels, and zero axe violations while 3DGS stage is active
    const splatCanvasBox = await page.locator('canvas.splat-canvas').boundingBox();
    assert.ok(
      splatCanvasBox && splatCanvasBox.width > 300 && splatCanvasBox.height > 150,
      `Expected visible WebGL2 splat canvas, got ${JSON.stringify(splatCanvasBox)}`,
    );
    await assertWebglCanvasNonBlank(page, `Studio 3DGS WebGL2 canvas (${browserEngine})`);
    await assertZeroAxeViolations(page, 'active 3DGS WebGL2 view');

    // 5A. Phase 5A: Exercise non-destructive SplatTransform preset selector + [Auto-Center & Floor]
    const basisSelect = page.locator('#splat-basis-preset');
    await basisSelect.selectOption('opencv-y-down');
    assert.equal(await basisSelect.inputValue(), 'opencv-y-down');
    await basisSelect.selectOption('opengl-y-up');
    assert.equal(await basisSelect.inputValue(), 'opengl-y-up');

    await page.getByRole('button', { name: /Auto-Center & Floor/i }).click();
    await page
      .getByText(/Centered .* splats · floor snapped to y=0/i)
      .waitFor({ timeout: E2E_TIMEOUTS.webgl });
    await assertZeroAxeViolations(page, 'after SplatTransform Auto-Center & Floor');

    // 5A-ii. Phase 7B: Exercise Atmosphere & Grading + World-Space AABB Crop Box controls & axe audit
    const cropCheckbox = page.locator('#splat-crop-enabled');
    await cropCheckbox.check();
    await page.locator('#splat-crop-min-x').waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await page.locator('#splat-atm-fog-density').fill('0.05');
    await assertZeroAxeViolations(page, 'after enabling AABB Crop Box and shader fog');
    await page.getByRole('button', { name: /^Clear Crop$/i }).click();
    await page.getByRole('button', { name: /^Reset Mood$/i }).click();

    // 5A-iii. Phase 7A: Compute 10 cm 2.5D WalkGrid bounds in Studio WalkGridPanel & verify .collision.glb button + axe audit
    await page.getByRole('button', { name: /Compute Walkable Bounds/i }).click();
    await page
      .getByText(/Extracted .* walkable floor/i)
      .waitFor({ timeout: E2E_TIMEOUTS.webgl });
    await page
      .getByRole('button', { name: /Download \.collision\.glb/i })
      .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(page, 'after computing WalkGrid bounds in Studio');

    // 5A-iv. Phase 8B: Import camera poses -> Front-Hemisphere envelope + Spawn at Camera 0 / Centroid + yaw cone lock + WalkGrid re-extract
    const poseFileInput = page.locator('input[aria-label*="Import COLMAP"]');
    const syntheticCaptureJson = Buffer.from(
      JSON.stringify({
        coordSystem: 'rub',
        alreadyWorldSpace: true,
        poses: [
          { name: 'frame_0002.png', position: [-0.2, 1.65, 0.2], yawDeg: -10 },
          { name: 'frame_0000.png', position: [0, 1.65, 2.0], yawDeg: 0 },
          { name: 'frame_0001.png', position: [0.25, 1.65, 1.0], yawDeg: 12 },
        ],
      }),
      'utf8',
    );
    await poseFileInput.setInputFiles({
      name: 'capture.json',
      mimeType: 'application/json',
      buffer: syntheticCaptureJson,
    });
    await page.getByText(/Front-Hemisphere \(±55°\)/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await page
      .getByText(/Transform \/ Crop Changed:/i)
      .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await page.getByRole('button', { name: /Spawn at Room Centroid/i }).click();
    await page.getByText(/Spawn set to Room Centroid/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await page.getByRole('button', { name: /Spawn at Camera 0/i }).click();
    await page.getByText(/Spawn set to Camera 0/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    const yawLockCheckbox = page.getByLabel(/Lock yaw to capture cone/i);
    assert.equal(await yawLockCheckbox.isChecked(), true);
    await yawLockCheckbox.uncheck();
    assert.equal(await yawLockCheckbox.isChecked(), false);
    await yawLockCheckbox.check();
    assert.equal(await yawLockCheckbox.isChecked(), true);
    await page.getByRole('button', { name: /Compute Walkable Bounds/i }).click();
    await page
      .getByText(/Transform \/ Crop Changed:/i)
      .waitFor({ state: 'detached', timeout: E2E_TIMEOUTS.webgl });
    await page
      .getByText(/Extracted .* walkable floor/i)
      .waitFor({ timeout: E2E_TIMEOUTS.webgl });
    await assertZeroAxeViolations(page, 'after COLMAP pose import & front-hemisphere capture envelope');

    // 5B. Phase 5B: Place 3D Doorway Portal ahead, audit live plaque with axe-core, save, and click through
    const placePortalBtn = page.getByRole('button', { name: 'Place Portal Ahead' }).first();
    await placePortalBtn.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
    await placePortalBtn.click();

    const studioPortalPlaque = page.locator('.portal-plaque:not([hidden])').first();
    await studioPortalPlaque.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
    await assertZeroAxeViolations(page, 'active 3DGS view with live 3D portal plaque');

    // 5B-ii. Phase 10D: Place Character Ahead (floor-snapped) + Upload dilated <= 128 KiB WebP Sprite + Dialogue Editor
    const placeCharBtn = page.getByRole('button', { name: 'Place Character Ahead' }).first();
    await placeCharBtn.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await placeCharBtn.click();
    await page.getByText(/1\/1 placed in 3D/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await page.locator('#occ-x-brother-aldric').fill('1.1');
    await assertZeroAxeViolations(page, 'after placing 3D character ahead');

    // Upload a non-multiple-of-8 width 8-direction turnaround strip (515x96) for Brother Aldric
    await page.locator('#occ-sprite-kind-brother-aldric').selectOption('turnaround-8dir');
    const standeeWidth = 515;
    const standeeHeight = 96;
    const standeeRgba = Buffer.alloc(standeeWidth * standeeHeight * 4, 0);
    const approxCellW = standeeWidth / 8;
    for (let dir = 0; dir < 8; dir++) {
      const xStart = Math.floor(dir * approxCellW + approxCellW * 0.25);
      const xEnd = Math.floor(dir * approxCellW + approxCellW * 0.75);
      for (let y = 12; y < 84; y++) {
        for (let x = xStart; x < xEnd; x++) {
          const i = (y * standeeWidth + x) * 4;
          standeeRgba[i] = 175 + dir * 8;
          standeeRgba[i + 1] = 148;
          standeeRgba[i + 2] = 74 + (dir % 3) * 20;
          standeeRgba[i + 3] = 255;
        }
      }
    }
    const standeePngBuf = await sharp(standeeRgba, {
      raw: { width: standeeWidth, height: standeeHeight, channels: 4 },
    })
      .png()
      .toBuffer();
    const spriteFileInput = page.locator('input[aria-label*="Upload standee sprite image"]').first();
    const standeeUploadPromise = page.waitForResponse(
      (resp) =>
        resp.request().method() === 'POST' &&
        /\/api\/projects\/[^/]+\/rooms\/[^/]+\/occupants\/[^/]+\/sprite$/.test(
          new URL(resp.url()).pathname,
        ),
      { timeout: E2E_TIMEOUTS.upload },
    );
    await spriteFileInput.setInputFiles({
      name: 'brother-aldric-8dir.png',
      mimeType: 'image/png',
      buffer: standeePngBuf,
    });
    const standeeUploadResp = await standeeUploadPromise;
    assert.ok(
      standeeUploadResp.ok(),
      `Expected 2xx from occupant standee sprite upload, got HTTP ${standeeUploadResp.status()}`,
    );
    await page.waitForFunction(
      () => {
        const img = document.querySelector<HTMLImageElement>('img[alt*="standee sprite"]');
        if (!img) return false;
        const rect = img.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      },
      undefined,
      { polling: 100, timeout: E2E_TIMEOUTS.upload },
    );
    await page
      .locator('img[alt*="standee sprite"]')
      .first()
      .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.upload });
    await assertZeroAxeViolations(page, 'after uploading 8-dir WebP standee sprite');

    // Open Cast & Rules tab -> create & bind a dialogue in DialogueAuthoringPanel -> PR 11D Items/Quests/Barter/Voice authoring
    await page.getByRole('tab', { name: /Cast & Rules/i }).click();
    await page.getByLabel('New dialogue name or ID').fill('aldric-oath');
    await page.getByRole('button', { name: '+ Dialogue' }).click();
    await page.getByText(/Node greet/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await page.locator('#occ-cast-dlg-brother-aldric').selectOption('aldric-oath');

    // PR 11D: Author an RPG item (Silver Coin, Start in Bag) & a multi-stage quest (Relight the Nave) in ItemsAndQuestsPanel
    await page.getByLabel('New RPG item name').fill('Silver Coin');
    await page.getByRole('button', { name: '+ Item' }).click();
    await page.getByLabel('New RPG item name').fill('Reliquary Token');
    await page.getByRole('button', { name: '+ Item' }).click();
    await page.locator('#item-start-silver-coin').check();
    await page.getByLabel('New quest name').fill('Relight the Nave');
    await page.getByRole('button', { name: '+ Quest' }).click();
    await page.getByText(/Stage #1/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await page.locator('#qs-ev-relight-the-nave-stage-1').selectOption('zone-entered');
    await page.locator('#qs-room-relight-the-nave-stage-1').selectOption('chapel-nave');

    // PR 11D: Configure Merchant Barter Swap + upload pre-baked .wav voice stem on greet node in DialogueAuthoringPanel
    await page.getByLabel('Merchant Barter Swap').first().check();
    await page
      .getByRole('button', { name: /Copy bake-voices CLI/i })
      .waitFor({ timeout: E2E_TIMEOUTS.ui });
    const studioVoiceWavBuf = synthesizeDeterministicSpeechWav(
      'Mind your step along the stones.',
      'af_heart',
      1.0,
      16_000,
    );
    const voiceUploadPromise = page.waitForResponse(
      (resp) =>
        resp.request().method() === 'POST' &&
        /\/api\/projects\/[^/]+\/dialogues\/[^/]+\/nodes\/[^/]+\/voice$/.test(
          new URL(resp.url()).pathname,
        ),
      { timeout: E2E_TIMEOUTS.upload },
    );
    await page
      .locator('input[aria-label="Upload pre-baked voice audio for node greet"]')
      .setInputFiles({
        name: 'aldric-greet.wav',
        mimeType: 'audio/wav',
        buffer: studioVoiceWavBuf,
      });
    const voiceUploadResp = await voiceUploadPromise;
    assert.ok(
      voiceUploadResp.ok(),
      `Expected 2xx from dialogue voice upload, got HTTP ${voiceUploadResp.status()}`,
    );
    await page
      .getByRole('button', { name: /Preview voice stem for greet/i })
      .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.upload });
    await assertZeroAxeViolations(
      page,
      'PR 11D dialogue, barter, voice, items & quests authoring panels',
    );

    // PR 12C: Author 5-slot equipment (zero dead grantedTags/grantedVerbs), attitude/encounter dialogue gates,
    // character combat stats, and verify Studio Audit Phase 12 diagnostics click-to-focus navigation + axe-core
    await page.getByLabel('New RPG item name').fill('Warden Blade');
    await page.getByRole('button', { name: '+ Item' }).click();
    await page.locator('#item-equip-toggle-warden-blade').check();
    await page.locator('#item-eq-slot-warden-blade').selectOption('weapon');
    await page.locator('#item-eq-rarity-warden-blade').selectOption('relic');
    await page.locator('#item-eq-might-warden-blade').fill('3');
    await page.locator('#item-eq-maxhp-warden-blade').fill('4');
    await page.locator('#item-eq-reqtags-warden-blade').fill('impossible_oath_tag');
    assert.equal(
      await page
        .locator('[id*="granted"], [aria-label*="grantedTags" i], [aria-label*="grantedVerbs" i]')
        .count(),
      0,
      'ItemsAndQuestsPanel must not expose dead grantedTags/grantedVerbs inputs',
    );

    // Configure Phase 12 attitude condition + adjust-attitude + start-encounter + pacify-hostile on greet choice 1
    await page.getByLabel('Choice 1 condition type on greet').selectOption('min-trust');
    await page.getByLabel('Choice 1 attitude threshold on greet').fill('0.95');
    await page.getByLabel('Adjust Attitude').first().check();
    await page.getByLabel('Start Encounter').first().check();
    await page.getByLabel('Pacify Hostile').first().check();

    // Configure Brother Aldric combat/cognition metadata on Cast & Rules
    await page.locator('#cast-faction-brother-aldric').fill('chapel-order');
    await page.locator('#cast-hp-brother-aldric').fill('16');
    assert.equal(await page.locator('#cast-ai-brother-aldric').inputValue(), 'follower');
    await assertZeroAxeViolations(
      page,
      'PR 12C Studio encounter, attitude & 5-slot equipment authoring panels',
    );

    // Open Town Audit modal -> verify Phase 12 diagnostics surface with accessible click-to-focus navigation
    await page.getByRole('button', { name: 'Town Audit' }).click();
    const pr12cAuditDialog = page.getByRole('dialog', { name: /Town Readiness & License Audit/i });
    await pr12cAuditDialog.waitFor({ timeout: E2E_TIMEOUTS.ui });
    await pr12cAuditDialog
      .getByText(/UNREACHABLE_EQUIPMENT_REQUIREMENT/i)
      .waitFor({ timeout: E2E_TIMEOUTS.ui });
    await pr12cAuditDialog
      .getByText(/UNREACHABLE_ATTITUDE_GATE/i)
      .waitFor({ timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(
      page,
      'PR 12C town audit modal with Phase 12 diagnostics and Focus buttons',
    );

    // Click-to-focus UNREACHABLE_EQUIPMENT_REQUIREMENT -> closes modal & highlights #item-card-warden-blade
    await pr12cAuditDialog.getByRole('button', { name: /Focus Item warden-blade/i }).click();
    await pr12cAuditDialog.waitFor({ state: 'detached', timeout: E2E_TIMEOUTS.ui });
    await page
      .locator('#item-card-warden-blade.audit-focus-highlight')
      .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });

    // Re-open Town Audit -> click-to-focus UNREACHABLE_ATTITUDE_GATE -> highlights #dlg-node-card-aldric-oath-greet
    await page.getByRole('button', { name: 'Town Audit' }).click();
    await pr12cAuditDialog.waitFor({ timeout: E2E_TIMEOUTS.ui });
    await pr12cAuditDialog.getByRole('button', { name: /Focus aldric-oath:greet/i }).click();
    await pr12cAuditDialog.waitFor({ state: 'detached', timeout: E2E_TIMEOUTS.ui });
    await page
      .locator('#dlg-node-card-aldric-oath-greet.audit-focus-highlight')
      .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });

    // Resolve the two deliberate audit error triggers while keeping valid 5-slot equipment & Adjust Attitude authored
    await page.locator('#item-eq-reqtags-warden-blade').fill('');
    await page.getByLabel('Choice 1 condition type on greet').selectOption('none');
    await page.getByLabel('Start Encounter').first().uncheck();
    await page.getByLabel('Pacify Hostile').first().uncheck();

    await page.getByRole('tab', { name: 'Anchors' }).click();
    await page
      .locator('#char-role-brother-aldric')
      .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    assert.equal(await page.locator('#char-faction-brother-aldric').inputValue(), 'chapel-order');
    assert.equal(await page.locator('#char-hp-brother-aldric').inputValue(), '16');
    await assertZeroAxeViolations(
      page,
      'PR 12C Anchors CharacterAuthoringPanel with combat & cognition controls',
    );

    // PR 11D: Pin a 3D hotspot in Chapel Nave (offset +1.1 m on X so it does not overlap the doorway portal),
    // enable PropStateMachine, and upload a 2-frame prop-strip WebP — explicitly awaiting both the
    // dirty-project save (PUT /api/projects/:id) and POST /api/projects/:id/rooms/:roomId/hotspots/:interactableId/sprite
    // HTTP responses before asserting the rendered standee strip image.
    const placeHotspotBtn = page.getByRole('button', { name: /Place Hotspot Ahead/i }).first();
    await placeHotspotBtn.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.webgl });
    await placeHotspotBtn.click();
    await page.locator('input[id^="hs-x-"]').first().fill('1.1');
    await page.getByRole('button', { name: '+ Enable State Machine' }).first().click();
    await page.getByText(/State closed/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    const propStripPngBuf = await sharp({
      create: {
        width: 256,
        height: 128,
        channels: 4,
        background: { r: 212, g: 162, b: 86, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const preUploadSavePromise = page.waitForResponse(
      (resp) =>
        resp.request().method() === 'PUT' &&
        /\/api\/projects\/[^/]+$/.test(new URL(resp.url()).pathname),
      { timeout: E2E_TIMEOUTS.upload },
    );
    const hotspotSpriteUploadPromise = page.waitForResponse(
      (resp) =>
        resp.request().method() === 'POST' &&
        /\/api\/projects\/[^/]+\/rooms\/[^/]+\/hotspots\/[^/]+\/sprite$/.test(
          new URL(resp.url()).pathname,
        ),
      { timeout: E2E_TIMEOUTS.upload },
    );
    await page.locator('input[aria-label*="Upload prop-strip sprite image"]').first().setInputFiles({
      name: 'altar-strip.png',
      mimeType: 'image/png',
      buffer: propStripPngBuf,
    });
    const [preUploadSaveResp, hotspotSpriteUploadResp] = await Promise.all([
      preUploadSavePromise,
      hotspotSpriteUploadPromise,
    ]);
    assert.ok(
      preUploadSaveResp.ok(),
      `Expected 2xx from pre-upload PUT /api/projects/:id, got HTTP ${preUploadSaveResp.status()}`,
    );
    assert.ok(
      hotspotSpriteUploadResp.ok(),
      `Expected 2xx from POST /api/projects/:id/rooms/:roomId/hotspots/:interactableId/sprite, got HTTP ${hotspotSpriteUploadResp.status()}`,
    );
    // Under headless Chromium + SwiftShader, Playwright's rAF-polled locator.waitFor can stall right
    // after file-input upload + WebGL2 texture decode even when the preview <img> is already mounted
    // and laid out. Wait via interval polling for the rendered preview <img>, then assert visibility.
    await page.waitForFunction(
      () => {
        const img = document.querySelector<HTMLImageElement>('img[alt*="prop standee strip"]');
        if (!img) return false;
        const rect = img.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      },
      undefined,
      { polling: 100, timeout: E2E_TIMEOUTS.upload },
    );
    await page.locator('img[alt*="prop standee strip"]').first().waitFor({
      state: 'visible',
      timeout: 30_000,
    });
    await assertZeroAxeViolations(page, 'PR 11D PropStateMachine and prop-strip WebP upload');

    // Persist SplatTransform + placed 3D portal + character + dialogue to disk before clicking through and exporting
    const saveBtn = page.getByRole('button', { name: /Save Changes/i });
    if ((await saveBtn.count()) > 0 && (await saveBtn.isEnabled())) {
      const saveRespPromise = page.waitForResponse(
        (resp) =>
          resp.request().method() === 'PUT' &&
          /\/api\/projects\/[^/]+$/.test(new URL(resp.url()).pathname),
        { timeout: E2E_TIMEOUTS.upload },
      );
      await saveBtn.click();
      const saveResp = await saveRespPromise;
      assert.ok(saveResp.ok(), `Expected 2xx from Save Changes PUT, got HTTP ${saveResp.status()}`);
      await page.getByRole('button', { name: /^Saved$/i }).waitFor({ timeout: E2E_TIMEOUTS.ui });
    }

    // Click projected 3D doorway plaque and verify smooth transition away from Chapel Nave
    await studioPortalPlaque.click();
    await page.waitForFunction(
      () => {
        const h2 = document.querySelector('h2.stage-room-title');
        return Boolean(h2 && h2.textContent && !/Chapel Nave/i.test(h2.textContent));
      },
      { timeout: E2E_TIMEOUTS.webgl },
    );
    const studioPortalDestHeading =
      (await page.locator('h2.stage-room-title').textContent())?.trim() ?? '';
    assert.ok(
      studioPortalDestHeading.length > 0 && !/Chapel Nave/i.test(studioPortalDestHeading),
      `Expected Studio room title to transition from Chapel Nave after portal click, got "${studioPortalDestHeading}"`,
    );

    // 5C-i. Phase 5C: Open Studio Town Audit modal, verify WCAG 2.1 AA + Tab/Shift+Tab trap + Escape focus restore
    const auditBtn = page.getByRole('button', { name: 'Town Audit' });
    await auditBtn.click();
    const auditDialog = page.getByRole('dialog', { name: /Town Readiness & License Audit/i });
    await auditDialog.waitFor({ timeout: E2E_TIMEOUTS.ui });
    await auditDialog.getByText(/1\/5 Rooms Baked \(3DGS\)/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await auditDialog.getByText(/1 3D Doorway Portals/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await auditDialog.getByText(/1 3D Characters/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(page, 'town audit modal open');
    await assertDialogFocusTrapAndRestore(page, auditDialog, auditBtn, 'Studio Town Audit modal');

    // 6. Export real .cwbundle.tgz (verifying HTTP 422 UNSOLVABLE_WORLD preflight gate + Allow unsolvable draft opt-in) AND Export Web Player (.zip) from Studio UI
    await page.getByRole('tab', { name: /Cast & Rules/i }).click();
    await page.locator('#item-eq-reqtags-warden-blade').fill('unobtainable_draft_tag');
    await page.getByRole('button', { name: 'Export .cwbundle' }).click();
    await exportDialog.waitFor({ timeout: E2E_TIMEOUTS.ui });
    await exportDialog.getByTestId('export-preflight-callout').waitFor({ timeout: E2E_TIMEOUTS.ui });

    const preflightErrFloor = collectors.consoleErrors.length;
    const preflightHttpFloor = collectors.httpErrors.length;
    const [preflight422Resp] = await Promise.all([
      page.waitForResponse(
        (resp) =>
          resp.url().includes('/api/projects/chapel-threshold/bundle') && resp.status() === 422,
        { timeout: E2E_TIMEOUTS.upload },
      ),
      exportDialog.getByRole('button', { name: /Download \.cwbundle\.tgz/i }).click(),
    ]);
    assert.equal(
      preflight422Resp.status(),
      422,
      'Expected HTTP 422 UNSOLVABLE_WORLD without allowUnsolvable=1',
    );
    await exportDialog.getByText(/UNSOLVABLE_WORLD/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    for (let ci = collectors.consoleErrors.length - 1; ci >= preflightErrFloor; ci--) {
      if (/status of 422\b/i.test(collectors.consoleErrors[ci] ?? '')) {
        collectors.consoleErrors.splice(ci, 1);
      }
    }
    for (let hi = collectors.httpErrors.length - 1; hi >= preflightHttpFloor; hi--) {
      if (/^HTTP 422\b/i.test(collectors.httpErrors[hi] ?? '')) {
        collectors.httpErrors.splice(hi, 1);
      }
    }
    await assertZeroAxeViolations(page, 'export modal 422 unsolvable preflight gate');

    const allowUnsolvableCheckbox = exportDialog.getByLabel(/Allow unsolvable draft/i);
    await allowUnsolvableCheckbox.check();

    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: E2E_TIMEOUTS.download }),
      exportDialog.getByRole('button', { name: /Download \.cwbundle\.tgz/i }).click(),
    ]);
    const suggestedName = download.suggestedFilename();
    assert.match(suggestedName, /\.cwbundle\.tgz$/);

    const downloadPath = await download.path();
    assert.ok(downloadPath, 'Expected Playwright download path to exist on disk');
    const tgzBytes = readFileSync(downloadPath);
    assert.ok(tgzBytes.byteLength > 100, `Expected non-empty .cwbundle.tgz, got ${tgzBytes.byteLength} bytes`);
    assert.equal(tgzBytes[0], 0x1f, 'Expected gzip magic byte 0x1f');
    assert.equal(tgzBytes[1], 0x8b, 'Expected gzip magic byte 0x8b');

    const tarBytes = gunzipSync(tgzBytes);
    const entryMap = decodeSafeUstar(tarBytes);
    assert.ok(entryMap.has('bundle-manifest.json'), 'Missing bundle-manifest.json in downloaded .cwbundle.tgz');
    assert.ok(entryMap.has('project.charter.json'), 'Missing project.charter.json in downloaded .cwbundle.tgz');

    const manifest = JSON.parse(entryMap.get('bundle-manifest.json')!.toString('utf8')) as {
      schemaVersion: number;
      projectId: string;
      files: Array<{ path: string; sha256: string; byteLength: number }>;
    };
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.projectId, 'chapel-threshold');
    assert.ok(
      manifest.files.some((f) => f.path.endsWith('.ply')),
      'Expected exported bundle manifest to include the uploaded .ply 3DGS splat',
    );
    assert.ok(
      manifest.files.some((f) => f.path.startsWith('sprites/') && f.path.endsWith('.webp')),
      'Expected exported bundle manifest to include the uploaded .webp standee sprite',
    );
    const bundledProject = JSON.parse(
      entryMap.get('project.charter.json')!.toString('utf8'),
    ) as {
      rooms: Array<{
        neural: {
          bakedSplat?: {
            occupantAnchors?: Record<
              string,
              {
                standeeVisual?: {
                  kind: string;
                  frameCount: number;
                  widthPx: number;
                  premultipliedAlpha: boolean;
                  relativePath: string;
                };
              }
            >;
          };
        };
      }>;
    };
    const bundledAldricVis = bundledProject.rooms
      .map((r) => r.neural.bakedSplat?.occupantAnchors?.['brother-aldric']?.standeeVisual)
      .find(Boolean);
    assert.ok(bundledAldricVis, 'Expected Brother Aldric standeeVisual in bundled project.charter.json');
    assert.equal(bundledAldricVis.kind, 'turnaround-8dir');
    assert.equal(bundledAldricVis.frameCount, 8);
    assert.equal(bundledAldricVis.widthPx % 8, 0);
    assert.equal(bundledAldricVis.premultipliedAlpha, false);
    assert.ok(
      manifest.files.some((f) => f.path === bundledAldricVis.relativePath),
      'Expected bundle manifest to declare the 8-dir standee sprite path',
    );
    assert.ok(
      manifest.files.some((f) => f.path.startsWith('voices/') && f.path.endsWith('.wav')),
      'Expected exported bundle manifest to include the Studio-uploaded .wav voice stem',
    );
    for (const fileEntry of manifest.files) {
      const content = entryMap.get(fileEntry.path);
      assert.ok(content, `Declared manifest file missing from tar: ${fileEntry.path}`);
      assert.equal(content.byteLength, fileEntry.byteLength, `Size mismatch on ${fileEntry.path}`);
      const actualSha = createHash('sha256').update(content).digest('hex');
      assert.equal(actualSha, fileEntry.sha256, `SHA-256 mismatch on ${fileEntry.path}`);
    }

    // Restore solvable draft state and reset allowUnsolvable before Web Player & Engine Pack exports
    await page.locator('#item-eq-reqtags-warden-blade').fill('');

    // Download Export Web Player (.zip) via Studio UI and verify PKZIP magic + index.html at ZIP root
    await page.getByRole('button', { name: 'Export .cwbundle' }).click();
    await exportDialog.waitFor({ timeout: E2E_TIMEOUTS.ui });
    await exportDialog.getByLabel(/Allow unsolvable draft/i).uncheck();
    const [playerZipDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: E2E_TIMEOUTS.download }),
      page.getByRole('button', { name: /Export Web Player \(\.zip\)/i }).click(),
    ]);
    const playerZipName = playerZipDownload.suggestedFilename();
    assert.match(playerZipName, /-player\.zip$/);
    const playerZipPath = await playerZipDownload.path();
    assert.ok(playerZipPath, 'Expected Web Player .zip download path to exist');
    const playerZipBytes = readFileSync(playerZipPath);
    const playerZipEntries = listZipEntryNames(playerZipBytes);
    assert.ok(playerZipEntries.includes('index.html'), 'Expected index.html at Web Player ZIP root');
    assert.ok(
      playerZipEntries.includes('project.charter.json'),
      'Expected project.charter.json in Web Player ZIP',
    );
    assert.ok(
      playerZipEntries.some((n) => n.startsWith('splats/') && n.endsWith('.ply')),
      'Expected baked .ply splat inside Web Player ZIP',
    );
    assert.ok(
      playerZipEntries.some((n) => n.startsWith('sprites/') && n.endsWith('.webp')),
      'Expected dilated .webp standee sprite inside Web Player ZIP',
    );

    // 6B. Phase 7C: Export Multi-Engine Pack (.zip, glTF KHR_gaussian_splatting) from Studio Export Modal + direct HTTP verification
    await page.getByRole('button', { name: 'Export .cwbundle' }).click();
    await exportDialog.waitFor({ timeout: E2E_TIMEOUTS.ui });
    await page.locator('#engine-export-target').selectOption('gltf');
    await assertZeroAxeViolations(page, 'export modal with gltf engine pack target selected');
    const [engineZipDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: E2E_TIMEOUTS.download }),
      page.getByRole('button', { name: /Export Engine Pack \(\.zip\)/i }).click(),
    ]);
    const studioEngineZipName = engineZipDownload.suggestedFilename();
    assert.match(studioEngineZipName, /-gltf\.zip$/);
    const engineZipPath = await engineZipDownload.path();
    assert.ok(engineZipPath, 'Expected Engine Pack .zip download path to exist');
    const engineZipBytes = readFileSync(engineZipPath);
    assert.equal(engineZipBytes[0], 0x50, 'Expected PKZIP magic byte P');
    assert.equal(engineZipBytes[1], 0x4b, 'Expected PKZIP magic byte K');
    const engineZipEntries = listZipEntryNames(engineZipBytes);
    assert.ok(engineZipEntries.includes('world.cw.json'), 'Expected world.cw.json in Studio Engine ZIP');
    assert.ok(engineZipEntries.includes('IMPORT.md'), 'Expected IMPORT.md in Studio Engine ZIP');
    assert.ok(
      engineZipEntries.some((n) => n.endsWith('.splat.glb')),
      'Expected KHR_gaussian_splatting .splat.glb in glTF Engine ZIP',
    );
    assert.ok(
      engineZipEntries.some((n) => n.endsWith('.collision.glb')),
      'Expected co-registered .collision.glb in glTF Engine ZIP',
    );
    assert.ok(
      engineZipEntries.includes('rpg/content-pack.json'),
      'Expected rpg/content-pack.json in RPG-enabled Engine ZIP',
    );
    assert.ok(
      engineZipEntries.some((n) => n.startsWith('sprites/') && n.endsWith('.webp')),
      'Expected dilated .webp standee sprite in Engine ZIP',
    );
    assert.ok(
      engineZipEntries.some((n) => n.startsWith('voices/') && n.endsWith('.wav')),
      'Expected Studio-uploaded .wav voice stem in Engine ZIP',
    );
    const directEngineResp = await fetch(
      `${studioServer.url}/api/projects/chapel-threshold/export/engine.zip?target=gltf`,
    );
    assert.equal(directEngineResp.status, 200, 'Expected HTTP 200 on GET /export/engine.zip?target=gltf');
    const directEngineBuf = Buffer.from(await directEngineResp.arrayBuffer());
    assert.equal(directEngineBuf[0], 0x50);
    assert.equal(directEngineBuf[1], 0x4b);

    // 7. CLI export player manifest check on Studio-authored RPG project
    const cliExportTmpDir = mkdtempSync(join(tmpdir(), 'charter-e2e-cli-export-'));
    try {
      const cliExportRaw = execFileSync(
        process.execPath,
        [
          CLI_PATH,
          'export',
          'player',
          'chapel-threshold',
          '--out',
          cliExportTmpDir,
          '--data-dir',
          studioServer.dataDir,
        ],
        { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const cliExportReceipt = JSON.parse(cliExportRaw) as { action: string; fileCount: number };
      assert.equal(cliExportReceipt.action, 'export-player');
      assert.ok(cliExportReceipt.fileCount >= 5, 'Expected static player export to write >= 5 files');

      const chapelAssets = readdirSync(join(cliExportTmpDir, 'assets'));
      const chapelRpgChunk = chapelAssets.find((f) => f.startsWith('rpg-engine-') && f.endsWith('.js'));
      assert.ok(chapelRpgChunk, 'Expected RPG-enabled export to include assets/rpg-engine-*.js');
      assert.equal(
        existsSync(join(cliExportTmpDir, 'rpg', 'content-pack.json')),
        true,
        'Expected RPG-enabled export to include rpg/content-pack.json',
      );
      const chapelExportManifest = JSON.parse(
        readFileSync(join(cliExportTmpDir, 'bundle-manifest.json'), 'utf8'),
      ) as { files: Array<{ path: string; sha256: string }> };
      assert.ok(
        chapelExportManifest.files.some((f) => f.path === 'rpg/content-pack.json'),
        'Expected rpg/content-pack.json in RPG export bundle-manifest.json',
      );
      assert.ok(
        chapelExportManifest.files.some((f) => f.path === `assets/${chapelRpgChunk}`),
        'Expected assets/rpg-engine-*.js in RPG export bundle-manifest.json',
      );
    } finally {
      rmSync(cliExportTmpDir, { recursive: true, force: true });
    }

    // PR 10C / 11B / 11D: Studio In-Process Play Mode + WCAG Dialogue, Bag, Quests, Saves drawers
    await page.getByRole('button', { name: /Play RPG/i }).click();
    await page.getByText(/PLAY MODE · IN-PROCESS/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    const studioSpeakBtn = page.getByRole('button', { name: /Speak: Suspicious Pilgrim/i });
    await studioSpeakBtn.click();
    const studioDlgDrawer = page.locator('#studio-dialogue-drawer[role="dialog"]');
    await studioDlgDrawer.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(page, 'studio in-process Play Mode WCAG 2.1 AA Dialogue Drawer open');
    await page.keyboard.press('Digit1');
    await page
      .getByRole('button', { name: /I accept your gift/i })
      .waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await page.keyboard.press('Digit1');
    await page.getByText(/Flags: 1/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await assertDialogFocusTrapAndRestore(
      page,
      studioDlgDrawer,
      studioSpeakBtn,
      'Studio Play Mode Dialogue Drawer',
    );

    const studioBagBtn = page.getByRole('button', { name: /^Bag \(/i });
    await studioBagBtn.click();
    const studioBagDrawer = page.locator('#studio-bag-drawer[role="dialog"]');
    await studioBagDrawer.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await studioBagDrawer.getByText(/Silver Coin/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(page, 'studio Play Mode Bag Drawer open');
    await assertDialogFocusTrapAndRestore(
      page,
      studioBagDrawer,
      studioBagBtn,
      'Studio Play Mode Bag Drawer',
    );

    const studioQuestsBtn = page.getByRole('button', { name: /^Quests \(/i });
    await studioQuestsBtn.click();
    const studioQuestsDrawer = page.locator('#studio-quests-drawer[role="dialog"]');
    await studioQuestsDrawer.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await studioQuestsDrawer.getByText(/Relight the Nave/i).waitFor({ timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(page, 'studio Play Mode Quests Drawer open');
    await assertDialogFocusTrapAndRestore(
      page,
      studioQuestsDrawer,
      studioQuestsBtn,
      'Studio Play Mode Quests Drawer',
    );

    const studioSavesBtn = page.getByRole('button', { name: /^Saves$/i });
    await studioSavesBtn.click();
    const studioSavesDrawer = page.locator('#studio-saves-drawer[role="dialog"]');
    await studioSavesDrawer.waitFor({ state: 'visible', timeout: E2E_TIMEOUTS.ui });
    await assertZeroAxeViolations(page, 'studio Play Mode Saves Drawer open');
    await assertDialogFocusTrapAndRestore(
      page,
      studioSavesDrawer,
      studioSavesBtn,
      'Studio Play Mode Saves Drawer',
    );
    await page.getByRole('button', { name: /Stop RPG/i }).click();
    await page.getByRole('button', { name: /Play RPG/i }).waitFor({ timeout: E2E_TIMEOUTS.ui });

    // Final CSP, console, and pageerror assertions for Studio
    const cspViolations = await readCspViolations(page);
    assert.deepEqual(
      cspViolations,
      [],
      `Expected 0 CSP violations in Studio, got: ${JSON.stringify(cspViolations)}`,
    );
    assert.deepEqual(
      collectors.consoleErrors,
      [],
      `Expected 0 console errors in Studio, got: ${JSON.stringify(collectors.consoleErrors)}`,
    );
    assert.deepEqual(
      collectors.pageErrors,
      [],
      `Expected 0 uncaught page errors in Studio, got: ${JSON.stringify(collectors.pageErrors)}`,
    );
  });
});
