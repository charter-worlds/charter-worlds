// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/rpg-runtime-and-dialogue.test.ts
// Comprehensive verification for PR 10C:
// - Pure walkthrough vs RPG-enabled exportStaticPlayer isolation (`assets/rpg-engine-*.js` & `rpg/content-pack.json`)
// - Core dist/player/assets/index-*.js <= 30 KiB gz9 with zero localStorage/innerHTML/RPG eager symbols
// - Unified single flag store (`engine.store.state.globals`), multi-node dialogue, RpgTextBlock[] condition filtering,
//   linear nextNodeId continuation, propMachine state transitions, and deterministic engine.store.rng @mcptoolshop/roll skill checks
// - Hardened JSON & CW1. clipboard snapshot round-trip + savePersistence: 'ephemeral' zero-storage guard
// - XSS textContent-only immunity & WCAG 2.1 AA keyboard navigation on DialogueDrawerController
// - Studio in-process Play Mode over real 127.0.0.1 HTTP with ZERO sibling ../../ai-rpg-engine repo required

import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DialogueDrawerController } from '../src/player/dialogue-drawer.js';
import { createLazyPlayerRpgController } from '../src/player/rpg-engine.js';
import { exportStaticPlayer, startPlayerServer, type PlayerServerInstance } from '../src/server/player-exporter.js';
import { ProjectStore } from '../src/server/project-store.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import { compileContentPack } from '../src/shared/rpg-compile.js';
import { CharterRpgSession } from '../src/shared/rpg-session.js';
import type { RpgSessionState, RpgVisualBeat } from '../src/shared/rpg-types.js';
import { createStarterTownProject, type WalkWorldProject } from '../src/shared/schema.js';
import { isExitLocked } from '../src/shared/town-audit.js';

const REPO_ROOT = process.cwd();
const PLAYER_DIST_DIR = resolve(REPO_ROOT, 'dist/player');

const tempDirs: string[] = [];
const runningStudioServers: StudioServerInstance[] = [];
const runningPlayerServers: PlayerServerInstance[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (runningStudioServers.length > 0) {
    await runningStudioServers.pop()!.close();
  }
  while (runningPlayerServers.length > 0) {
    await runningPlayerServers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function buildRichRpgTownProject(): WalkWorldProject {
  const town = createStarterTownProject('Lantern Sanctum', 'dark gothic');
  const startRoom = town.rooms[0]!;
  const lockedExit = town.exits[0]!;
  lockedExit.requiresFlag = 'sanctum_seal';
  lockedExit.lockedMessage = 'The iron sanctum bolt holds fast.';

  startRoom.occupants = [
    {
      id: 'warden',
      name: 'Brother Corvus',
      role: 'npc',
      appearancePrompt: 'robed lantern warden',
      waitForTrigger: true,
      dialogueId: 'warden-talk',
      greetingDialogue: 'Mind the flame.',
    },
  ];
  startRoom.interactables = [
    {
      id: 'ash-brazier',
      name: 'Ash Brazier',
      visualPrompt: 'iron ash brazier with unlit wicks',
      distanceHint: 'midground',
      inspectText: 'Cold ash fills the basin.',
      setsFlag: 'brazier_inspected',
    },
    {
      id: 'reliquary-box',
      name: 'Reliquary Box',
      visualPrompt: 'sealed brass reliquary',
      distanceHint: 'midground',
      inspectText: 'A latched brass box.',
      requiresFlag: 'brazier_inspected',
    },
  ];
  startRoom.neural.bakedSplat = {
    relativePath: 'splats/start.spz',
    format: 'spz',
    byteLength: 64,
    sha256: 'a'.repeat(64),
    hotspotAnchors: {
      'reliquary-box': {
        position: [0.5, 1.0, -1.5],
        propMachine: {
          initialState: 'latched',
          states: [
            { id: 'latched', inspectText: 'A latched brass box.', visible: true },
            { id: 'opened', inspectText: 'The brass box stands open.', visible: true },
          ],
          transitions: [
            {
              id: 'open-box',
              fromState: 'latched',
              toState: 'opened',
              requiresFlags: ['brazier_inspected'],
              setsFlags: ['reliquary_open'],
              grantsItems: ['silver-sigil'],
              narration: 'You lift the brass latch and retrieve the silver sigil.',
            },
          ],
        },
      },
    },
    provenance: {
      generatorId: 'local-upload',
      bakedAt: '2026-12-12T00:00:00.000Z',
      license: 'MIT',
      commercialUseAllowed: true,
    },
  };

  town.rpg = {
    enabled: true,
    seed: 1337,
    rulesetId: 'standard-v1',
    playerName: 'Pilgrim',
    savePersistence: 'opt-in-browser',
    startingFlags: ['lantern_lit'],
    startingInventory: ['flint'],
    items: [
      { id: 'flint', name: 'Flint Striker' },
      { id: 'silver-sigil', name: 'Silver Sigil' },
      { id: 'sanctum-key', name: 'Sanctum Key' },
    ],
    quests: [],
    dialogues: [
      {
        id: 'warden-talk',
        speakers: ['warden'],
        entryNodeId: 'entry',
        nodes: {
          entry: {
            id: 'entry',
            speaker: 'Brother Corvus',
            text: [
              { text: 'The nave bolt stays drawn until a worthy traveler speaks the oath.' },
              {
                text: 'I see ash on your fingers — you found the cold brazier.',
                condition: { type: 'has-flag', params: { flag: 'brazier_inspected' } },
              },
            ],
            choices: [
              {
                id: 'swear-oath',
                text: 'Swear the sanctum oath (persuasion)',
                nextNodeId: 'blessed',
                skillCheck: {
                  expression: '1d20+20',
                  dc: 12,
                  retryable: true,
                },
                effects: [
                  { type: 'set-flag', params: { flag: 'sanctum_seal' } },
                  { type: 'give-item', params: { itemId: 'sanctum-key' } },
                ],
              },
              {
                id: 'impossible-bluff',
                text: 'Bluff that you are the abbot',
                nextNodeId: 'blessed',
                skillCheck: {
                  expression: '1d4',
                  dc: 99,
                  retryable: false,
                  failSetsFlags: ['caught_bluffing'],
                  failNextNodeId: 'scolded',
                },
              },
              {
                id: 'sigil-secret',
                text: 'Present the Silver Sigil',
                nextNodeId: 'blessed',
                condition: { type: 'has-item', params: { itemId: 'silver-sigil' } },
                effects: [{ type: 'set-flag', params: { flag: 'sanctum_seal' } }],
              },
            ],
          },
          scolded: {
            id: 'scolded',
            speaker: 'Brother Corvus',
            text: 'Do not jest inside sacred walls.',
            nextNodeId: 'entry',
          },
          blessed: {
            id: 'blessed',
            speaker: 'Brother Corvus',
            text: 'Then the bolt is lifted. Step carefully.',
            nextNodeId: 'parting',
          },
          parting: {
            id: 'parting',
            speaker: 'Brother Corvus',
            text: 'May the lantern hold.',
          },
        },
      },
    ],
  };

  return town;
}

describe('PR 10C Player Export Isolation & Core Bundle Budget (<= 30 KiB gz9)', () => {
  it('omits assets/rpg-engine-*.js & rpg/ for pure walkthroughs and includes them with SHA-256 manifest for RPG worlds', async () => {
    // 1. Core entry stays <= 30 KiB gz9 with zero eager RPG/storage/innerHTML symbols
    const assetsDir = resolve(PLAYER_DIST_DIR, 'assets');
    const builtFiles = readdirSync(assetsDir);
    const mainJs = builtFiles.find((f) => f.startsWith('index-') && f.endsWith('.js'));
    const rpgChunk = builtFiles.find((f) => f.startsWith('rpg-engine-') && f.endsWith('.js'));
    expect(mainJs).toBeTruthy();
    expect(rpgChunk).toBeTruthy();

    const mainBuf = readFileSync(join(assetsDir, mainJs!));
    const mainGz = gzipSync(mainBuf, { level: 9 }).byteLength;
    expect(mainGz).toBeLessThanOrEqual(30 * 1024);

    const mainText = mainBuf.toString('utf8');
    expect(mainText).not.toMatch(/\blocalStorage\b|\bsessionStorage\b|\.innerHTML\b/);
    expect(mainText).not.toContain('DialogueDrawerController');
    expect(mainText).not.toContain('@ai-rpg-engine');
    expect(mainText).not.toContain('@mcptoolshop/roll');

    // 2. Pure walkthrough export omits assets/rpg-engine-*.js and rpg/
    const base = makeTempDir('cw-pr10c-export-');
    const store = new ProjectStore({ worldsDir: join(base, 'worlds') });

    const pureTown = createStarterTownProject('Quiet Harbor', 'coastal');
    expect(compileContentPack(pureTown)).toBeNull();
    store.saveProject(pureTown);

    const pureOut = join(base, 'pure-out');
    const pureExport = exportStaticPlayer(store, pureTown.id, {
      outDir: pureOut,
      zipPath: join(base, 'pure.zip'),
      playerDistDir: PLAYER_DIST_DIR,
    });
    const pureAssetFiles = readdirSync(join(pureOut, 'assets'));
    expect(pureAssetFiles.some((f) => f.startsWith('rpg-engine-'))).toBe(false);
    expect(existsSync(join(pureOut, 'rpg'))).toBe(false);
    expect(pureExport.manifest.files.some((f) => f.path.includes('rpg'))).toBe(false);

    // 3. RPG-enabled export includes assets/rpg-engine-*.js and rpg/content-pack.json with verified SHA-256
    const rpgTown = buildRichRpgTownProject();
    delete rpgTown.rooms[0]!.neural.bakedSplat; // avoid missing splat file on disk
    store.saveProject(rpgTown);

    const rpgOut = join(base, 'rpg-out');
    const rpgExport = exportStaticPlayer(store, rpgTown.id, {
      outDir: rpgOut,
      zipPath: join(base, 'rpg.zip'),
      playerDistDir: PLAYER_DIST_DIR,
      allowUnsolvable: true,
    });
    const rpgAssetFiles = readdirSync(join(rpgOut, 'assets'));
    expect(rpgExport.fileCount).toBeGreaterThan(pureExport.fileCount);
    const exportedRpgChunk = rpgAssetFiles.find((f) => f.startsWith('rpg-engine-'));
    expect(exportedRpgChunk).toBeTruthy();
    expect(existsSync(join(rpgOut, 'rpg', 'content-pack.json'))).toBe(true);

    const manifestJson = JSON.parse(
      readFileSync(join(rpgOut, 'bundle-manifest.json'), 'utf8'),
    ) as typeof rpgExport.manifest;
    const packEntry = manifestJson.files.find((f) => f.path === 'rpg/content-pack.json');
    const chunkEntry = manifestJson.files.find((f) => f.path === `assets/${exportedRpgChunk}`);
    expect(packEntry).toBeDefined();
    expect(chunkEntry).toBeDefined();
    expect(packEntry!.sha256).toBe(
      createHash('sha256').update(readFileSync(join(rpgOut, 'rpg/content-pack.json'))).digest('hex'),
    );
    expect(chunkEntry!.sha256).toBe(
      createHash('sha256')
        .update(readFileSync(join(rpgOut, 'assets', exportedRpgChunk!)))
        .digest('hex'),
    );

    // 4. startPlayerServer serves rpg/content-pack.json (200) for RPG worlds and 404 for pure walkthroughs
    const rpgSrv = await startPlayerServer({
      target: rpgTown.id,
      dataDir: base,
      port: 0,
      playerDistDir: PLAYER_DIST_DIR,
    });
    runningPlayerServers.push(rpgSrv);
    const packResp = await fetch(`${rpgSrv.url}/rpg/content-pack.json`);
    expect(packResp.status).toBe(200);
    const packJson = (await packResp.json()) as { worldId: string; contentPackHash: string };
    expect(packJson.worldId).toBe(rpgTown.id);

    const pureSrv = await startPlayerServer({
      target: pureTown.id,
      dataDir: base,
      port: 0,
      playerDistDir: PLAYER_DIST_DIR,
    });
    runningPlayerServers.push(pureSrv);
    expect((await fetch(`${pureSrv.url}/rpg/content-pack.json`)).status).toBe(404);
  });
});

describe('PR 10C CharterRpgSession — Unified Flag Store, Branching Dialogue, Deterministic RNG Rolls & Snapshots', () => {
  it('enforces locked exits, evaluates condition-filtered text blocks, runs engine.store.rng skill checks, unlocks doorways, and round-trips snapshots', async () => {
    const town = buildRichRpgTownProject();
    const s1 = CharterRpgSession.create(town)!;
    const s2 = CharterRpgSession.create(town)!;
    expect(s1).not.toBeNull();
    expect(s1.getStateHash()).toBe(s2.getStateHash());

    const lockedTargetId = town.exits[0]!.toRoomId;

    // 1. Exit is locked initially in unified engine.store.state.globals
    expect(isExitLocked(town.exits[0]!, s1.getActiveFlags())).toBe(true);
    const refusedMove = s1.moveToRoom(lockedTargetId);
    expect(refusedMove.allowed).toBe(false);
    expect(refusedMove.reason).toContain('iron sanctum bolt');

    // 2. Inspect Ash Brazier -> sets brazier_inspected in world.globals -> unlocks Reliquary propMachine -> grants silver-sigil
    const brazierRes = s1.inspectHotspot(town.rooms[0]!.id, town.rooms[0]!.interactables[0]!);
    expect(brazierRes.blocked).toBe(false);
    expect(brazierRes.flagsChanged).toContain('brazier_inspected');
    expect(s1.hasFlag('brazier_inspected')).toBe(true);

    const boxRes = s1.inspectHotspot(town.rooms[0]!.id, town.rooms[0]!.interactables[1]!);
    expect(boxRes.blocked).toBe(false);
    expect(boxRes.propStateChanged).toEqual({ from: 'latched', to: 'opened' });
    expect(boxRes.flagsChanged).toContain('reliquary_open');
    expect(boxRes.itemsGranted).toContain('silver-sigil');
    expect(s1.hasItem('silver-sigil')).toBe(true);

    // 3. Open Warden dialogue -> RpgTextBlock[] condition reveals second line + silver-sigil choice!
    const dlgOpen = s1.startDialogueForOccupant('warden');
    expect(dlgOpen).not.toBeNull();
    expect(dlgOpen!.lines).toHaveLength(2);
    expect(dlgOpen!.lines[1]).toContain('ash on your fingers');
    expect(dlgOpen!.choices.map((c) => c.id)).toEqual([
      'swear-oath',
      'impossible-bluff',
      'sigil-secret',
    ]);

    // 4. Failing one-shot (retryable: false) skill check triggers failSetsFlags + failNextNodeId + disables retry
    const bluffRes = s1.chooseDialogueOption('impossible-bluff');
    expect(bluffRes.checkOutcome).not.toBeNull();
    expect(bluffRes.checkOutcome!.passed).toBe(false);
    expect(bluffRes.checkOutcome!.summary).toMatch(/^Check 1d4 vs DC 99 -> \d+ \(Fail\)$/);
    expect(bluffRes.flagsChanged).toContain('caught_bluffing');
    expect(s1.hasFlag('caught_bluffing')).toBe(true);
    expect(bluffRes.dialogue?.nodeId).toBe('scolded');
    expect(bluffRes.dialogue?.canContinue).toBe(true);

    // Linear nextNodeId continuation back to entry -> impossible-bluff now marked alreadyFailed!
    const backToEntry = s1.continueDialogue();
    expect(backToEntry.dialogue?.nodeId).toBe('entry');
    const bluffChoice = backToEntry.dialogue!.choices.find((c) => c.id === 'impossible-bluff')!;
    expect(bluffChoice.skillCheck?.alreadyFailed).toBe(true);
    const retryRefused = s1.chooseDialogueOption('impossible-bluff');
    expect(retryRefused.rejectedReason).toContain('already been attempted');

    // 5. Passing deterministic skill check via engine.store.rng sets sanctum_seal + grants sanctum-key
    const passRes = s1.chooseDialogueOption('swear-oath');
    expect(passRes.checkOutcome!.passed).toBe(true);
    expect(passRes.checkOutcome!.summary).toMatch(/^Check 1d20\+20 vs DC 12 -> \d+ \(Pass\)$/);
    expect(s1.hasFlag('sanctum_seal')).toBe(true);
    expect(s1.hasItem('sanctum-key')).toBe(true);
    expect(passRes.dialogue?.nodeId).toBe('blessed');
    expect(passRes.dialogue?.canContinue).toBe(true);

    const leafRes = s1.continueDialogue();
    expect(leafRes.dialogue?.nodeId).toBe('parting');
    expect(leafRes.dialogue?.isLeaf).toBe(true);
    s1.closeDialogue();

    // 6. Locked doorway is NOW unlocked directly from engine.store.state.globals!
    expect(isExitLocked(town.exits[0]!, s1.getActiveFlags())).toBe(false);
    const moveOk = s1.moveToRoom(lockedTargetId);
    expect(moveOk.allowed).toBe(true);
    expect(s1.locationId).toBe(lockedTargetId);

    // 7. Replay exact sequence on independent session s2 -> byte-identical roll & stateHash!
    s2.inspectHotspot(town.rooms[0]!.id, town.rooms[0]!.interactables[0]!);
    s2.inspectHotspot(town.rooms[0]!.id, town.rooms[0]!.interactables[1]!);
    s2.startDialogueForOccupant('warden');
    const bluff2 = s2.chooseDialogueOption('impossible-bluff');
    s2.continueDialogue();
    const pass2 = s2.chooseDialogueOption('swear-oath');
    s2.continueDialogue();
    s2.closeDialogue();
    s2.moveToRoom(lockedTargetId);

    expect(bluff2.checkOutcome!.total).toBe(bluffRes.checkOutcome!.total);
    expect(pass2.checkOutcome!.total).toBe(passRes.checkOutcome!.total);
    expect(s2.getStateHash()).toBe(s1.getStateHash());

    // 8. JSON + CW1. clipboard snapshot export/import restores exact stateHash, flags, inventory & propStates
    const exportedJson = s1.exportSnapshot(
      { position: [0.2, 1.65, -0.5], yawDeg: 15, pitchDeg: 0 },
      ['room-1:ash-brazier'],
      '2026-12-13T00:00:00.000Z',
    ).json;
    const clipCode = await s1.exportClipboardCode(
      { position: [0.2, 1.65, -0.5], yawDeg: 15, pitchDeg: 0 },
      ['room-1:ash-brazier'],
      '2026-12-13T00:00:00.000Z',
    );
    expect(clipCode.startsWith('CW1.')).toBe(true);

    const s3 = CharterRpgSession.create(town)!;
    expect(s3.hasFlag('sanctum_seal')).toBe(false);
    s3.importSnapshotJson(exportedJson);
    expect(s3.getStateHash()).toBe(s1.getStateHash());
    expect(s3.hasFlag('sanctum_seal')).toBe(true);
    expect(s3.hasItem('sanctum-key')).toBe(true);
    expect(s3.getPropStates()[`${town.rooms[0]!.id}:reliquary-box`]).toBe('opened');

    const s4 = CharterRpgSession.create(town)!;
    await s4.importClipboardCode(clipCode);
    expect(s4.getStateHash()).toBe(s1.getStateHash());
  });
});

describe('PR 10C XSS textContent Immunity, WCAG Focus & Keyboard Navigation on DialogueDrawerController', () => {
  it('renders XSS payloads strictly via textContent (0 innerHTML writes), exits pointer lock, handles Digit1/Arrows/Tab/Esc, and honors ephemeral persistence', async () => {
    let innerHtmlWriteCount = 0;
    let pointerLockExited = false;
    let activeMockEl: MockDomEl | null = null;
    const setActiveMockEl = (el: MockDomEl): void => {
      activeMockEl = el;
    };

    class MockDomEl {
      id = '';
      className = '';
      type = '';
      hidden = false;
      disabled = false;
      isConnected = true;
      dataset: Record<string, string> = {};
      attrs: Record<string, string> = {};
      children: MockDomEl[] = [];
      listeners: Record<string, Array<(ev: unknown) => void>> = {};
      private _text = '';

      constructor(readonly tagName: string) {}

      get textContent(): string {
        return this._text;
      }
      set textContent(v: string) {
        this._text = v;
        if (v === '') this.children = [];
      }
      get innerHTML(): string {
        return '';
      }
      set innerHTML(_v: string) {
        innerHtmlWriteCount++;
        throw new Error('XSS VIOLATION: innerHTML must never be assigned');
      }
      setAttribute(k: string, v: string): void {
        this.attrs[k] = v;
      }
      hasAttribute(k: string): boolean {
        return k in this.attrs || (k === 'hidden' && this.hidden);
      }
      appendChild(child: MockDomEl): MockDomEl {
        this.children.push(child);
        return child;
      }
      remove(): void {
        this.isConnected = false;
      }
      contains(target: unknown): boolean {
        if (target === this) return true;
        return this.children.some((c) => c.contains(target));
      }
      focus(): void {
        setActiveMockEl(this);
      }
      addEventListener(ev: string, fn: (e: unknown) => void): void {
        (this.listeners[ev] ??= []).push(fn);
      }
      querySelectorAll(sel: string): MockDomEl[] {
        const out: MockDomEl[] = [];
        const walk = (el: MockDomEl) => {
          for (const c of el.children) {
            if (sel.includes('button') && c.tagName === 'button' && !c.disabled) {
              out.push(c);
            }
            walk(c);
          }
        };
        walk(this);
        return out;
      }
    }

    const prevDoc = (globalThis as { document?: unknown }).document;
    const prevHtmlEl = (globalThis as { HTMLElement?: unknown }).HTMLElement;
    const prevBtnEl = (globalThis as { HTMLButtonElement?: unknown }).HTMLButtonElement;
    const fallbackEl = new MockDomEl('canvas');
    const hostEl = new MockDomEl('div');
    activeMockEl = fallbackEl;

    (globalThis as { HTMLElement?: unknown }).HTMLElement = MockDomEl;
    (globalThis as { HTMLButtonElement?: unknown }).HTMLButtonElement = MockDomEl;
    (globalThis as { document?: unknown }).document = {
      createElement: (tag: string) => new MockDomEl(tag.toLowerCase()),
      get activeElement() {
        return activeMockEl;
      },
      pointerLockElement: fallbackEl,
      exitPointerLock: () => {
        pointerLockExited = true;
      },
    };

    try {
      const xssPayload = '<img src=x onerror=alert(1)>';
      const chosen: string[] = [];
      let closedCount = 0;

      const drawer = new DialogueDrawerController(
        hostEl as unknown as HTMLElement,
        {
          onChoose: (id) => chosen.push(id),
          onContinue: () => {},
          onClose: () => {
            closedCount++;
            drawer.close();
          },
        },
        fallbackEl as unknown as HTMLElement,
      );

      drawer.render({
        dialogueId: 'xss-test',
        nodeId: 'n1',
        speakerId: 'evil',
        speakerName: xssPayload,
        lines: [`Line with ${xssPayload}`],
        choices: [
          { id: 'c1', index: 0, text: `Choose ${xssPayload}` },
          { id: 'c2', index: 1, text: 'Safe option' },
        ],
        canContinue: false,
        isLeaf: false,
        lastCheck: {
          expression: '1d20',
          dc: 10,
          total: 15,
          passed: true,
          summary: 'Check 1d20 vs DC 10 -> 15 (Pass)',
        },
        flagsChanged: ['flag_a'],
        itemsGranted: [],
      });

      expect(innerHtmlWriteCount).toBe(0);
      expect(pointerLockExited).toBe(true);
      expect(drawer.isOpen()).toBe(true);

      const backdrop = hostEl.children[0]!;
      expect(backdrop.attrs.role).toBe('dialog');
      expect(backdrop.attrs['aria-modal']).toBe('true');
      expect(backdrop.attrs['aria-labelledby']).toBe('cw-dialogue-speaker');

      // First choice received focus on open, and XSS payload stayed literal textContent
      expect(activeMockEl?.dataset.choiceId).toBe('c1');
      const card = backdrop.children[0]!;
      expect(card.children[0]!.children[0]!.textContent).toBe(xssPayload);
      expect(card.children[1]!.children[0]!.textContent).toBe(`Line with ${xssPayload}`);

      // Keyboard ArrowDown moves focus to choice 2; Digit1 triggers choice 1; Escape closes & restores focus
      const makeKey = (key: string, code: string) =>
        ({ key, code, shiftKey: false, repeat: false, preventDefault: vi.fn() }) as unknown as KeyboardEvent;

      expect(drawer.handleKeyDown(makeKey('ArrowDown', 'ArrowDown'))).toBe(true);
      expect(activeMockEl?.dataset.choiceId).toBe('c2');

      expect(drawer.handleKeyDown(makeKey('1', 'Digit1'))).toBe(true);
      expect(chosen).toEqual(['c1']);

      expect(drawer.handleKeyDown(makeKey('Escape', 'Escape'))).toBe(true);
      expect(closedCount).toBe(1);
      expect(drawer.isOpen()).toBe(false);
      expect(activeMockEl).toBe(fallbackEl);

      // Ephemeral savePersistence refuses browser storage writes cleanly
      const ephemeralTown = buildRichRpgTownProject();
      ephemeralTown.rpg!.savePersistence = 'ephemeral';
      const ctrl = await createLazyPlayerRpgController({
        project: ephemeralTown,
        mountParent: hostEl as unknown as HTMLElement,
        callbacks: { onStateChanged: () => {}, onPlayChime: () => {} },
      });
      expect(ctrl).not.toBeNull();
      expect(
        ctrl!.saveToOptInBrowserSlot('slot1', { position: [0, 1.65, 0], yawDeg: 0, pitchDeg: 0 }),
      ).toBe(false);
      expect(ctrl!.loadFromOptInBrowserSlot('slot1')).toBeNull();
      ctrl!.dispose();
      drawer.dispose();
    } finally {
      (globalThis as { document?: unknown }).document = prevDoc;
      (globalThis as { HTMLElement?: unknown }).HTMLElement = prevHtmlEl;
      (globalThis as { HTMLButtonElement?: unknown }).HTMLButtonElement = prevBtnEl;
    }
  });
});

describe('PR 10C Studio In-Process Play Mode (Zero External Sidecar Clone Required)', () => {
  it('runs branching dialogue, @mcptoolshop/roll skill checks, unified flag unlocks, room moves, and snapshot saves over real 127.0.0.1 HTTP', async () => {
    const base = makeTempDir('cw-inproc-rpg-');
    const prevCli = process.env.AI_RPG_ENGINE_CLI_PATH;
    delete process.env.AI_RPG_ENGINE_CLI_PATH;

    try {
      const srv = await createStudioServer({
        port: 0,
        worldsDir: join(base, 'worlds'),
        ledgerPath: join(base, 'ledger.json'),
      });
      runningStudioServers.push(srv);

      const town = buildRichRpgTownProject();
      delete town.rooms[0]!.neural.bakedSplat;
      srv.store.saveProject(town);

      const headers = {
        'Content-Type': 'application/json',
        'X-Charter-Token': srv.csrfToken,
      };

      // 1. Start in-process Play Mode explicitly (zero sibling ../../ai-rpg-engine required)
      const startRes = await fetch(`${srv.url}/api/projects/${town.id}/rpg/start`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ mode: 'in-process', seed: 1337 }),
      });
      expect(startRes.status).toBe(200);
      const startState = (await startRes.json()) as RpgSessionState;
      expect(startState.active).toBe(true);
      expect(startState.runtimeMode).toBe('in-process');
      expect(startState.stateHash).toMatch(/^[a-f0-9]{32}$/);
      const lockedMove = startState.availableActions.find((a) => a.group === 'move')!;
      expect(lockedMove.available).toBe(false);

      // 2. Speak to Brother Corvus -> opens activeDialogue
      const speakRes = await fetch(`${srv.url}/api/projects/${town.id}/rpg/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ verb: 'speak', targetIds: ['warden'] }),
      });
      expect(speakRes.status).toBe(200);
      const speakBody = (await speakRes.json()) as {
        state: RpgSessionState;
        visualBeat: RpgVisualBeat;
      };
      expect(speakBody.state.activeDialogue?.dialogueId).toBe('warden-talk');
      expect(speakBody.state.activeDialogue?.speakerName).toBe('Brother Corvus');

      // 3. Choose swear-oath -> deterministic skill check passes, sets sanctum_seal, updates stateHash, unlocks exit!
      const chooseRes = await fetch(`${srv.url}/api/projects/${town.id}/rpg/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ verb: 'choose', parameters: { choiceId: 'swear-oath' } }),
      });
      expect(chooseRes.status).toBe(200);
      const chooseBody = (await chooseRes.json()) as {
        state: RpgSessionState;
        visualBeat: RpgVisualBeat;
      };
      expect(chooseBody.state.lastSkillCheck?.passed).toBe(true);
      expect(chooseBody.state.globals?.sanctum_seal).toBe(true);
      expect(chooseBody.state.inventory).toContain('sanctum-key');
      expect(chooseBody.state.stateHash).not.toBe(startState.stateHash);
      const unlockedMove = chooseBody.state.availableActions.find((a) => a.group === 'move')!;
      expect(unlockedMove.available).toBe(true);

      // 4. Continue linear dialogue & close cleanly, then move through unlocked exit
      const contRes = await fetch(`${srv.url}/api/projects/${town.id}/rpg/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ verb: 'continue' }),
      });
      expect(contRes.status).toBe(200);
      const closeRes = await fetch(`${srv.url}/api/projects/${town.id}/rpg/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ verb: 'close-dialogue' }),
      });
      expect(((await closeRes.json()) as { state: RpgSessionState }).state.activeDialogue).toBeNull();

      const moveRes = await fetch(`${srv.url}/api/projects/${town.id}/rpg/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ verb: 'move', targetIds: unlockedMove.targetIds }),
      });
      expect(moveRes.status).toBe(200);
      const moveBody = (await moveRes.json()) as {
        state: RpgSessionState;
        visualBeat: RpgVisualBeat;
      };
      expect(moveBody.visualBeat.locationChanged).toBe(true);
      expect(moveBody.state.locationId).toBe(unlockedMove.targetIds![0]);

      // 5. Advance tick, inspect GET /rpg/state, save CharterRpgSnapshotV1, and stop cleanly
      const advRes = await fetch(`${srv.url}/api/projects/${town.id}/rpg/advance`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ rounds: 2 }),
      });
      expect(advRes.status).toBe(200);

      const getStateRes = await fetch(`${srv.url}/api/projects/${town.id}/rpg/state`);
      expect(getStateRes.status).toBe(200);
      expect(((await getStateRes.json()) as RpgSessionState).runtimeMode).toBe('in-process');

      const saveRes = await fetch(`${srv.url}/api/projects/${town.id}/rpg/save`, {
        method: 'POST',
        headers,
        body: '{}',
      });
      expect(saveRes.status).toBe(200);
      const saved = (await saveRes.json()) as { serialized: string; tick: number };
      expect(JSON.parse(saved.serialized).kind).toBe('charter-worlds-rpg-save');

      const stopRes = await fetch(`${srv.url}/api/projects/${town.id}/rpg/stop`, {
        method: 'POST',
        headers,
        body: '{}',
      });
      expect(stopRes.status).toBe(200);

      // 6. Plain starter town (no project.rpg) still boots in-process cleanly and exercises inspect/speak/move/unknown verbs
      const plainTown = createStarterTownProject('Plain Village', 'frontier');
      plainTown.exits[0]!.requiresFlag = 'village_gate';
      plainTown.rooms[0]!.occupants = [
        {
          id: 'villager',
          name: 'Villager',
          role: 'npc',
          appearancePrompt: 'weathered villager',
          waitForTrigger: true,
          greetingDialogue: 'Evening, traveler.',
        },
      ];
      plainTown.rooms[0]!.interactables = [
        {
          id: 'well-stone',
          name: 'Well Stone',
          visualPrompt: 'carved well stone',
          distanceHint: 'midground',
          inspectText: 'You find the gate token beneath the stone.',
          setsFlag: 'village_gate',
        },
      ];
      srv.store.saveProject(plainTown);

      const pStart = await fetch(`${srv.url}/api/projects/${plainTown.id}/rpg/start`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ mode: 'in-process', seed: 9 }),
      });
      expect(pStart.status).toBe(200);

      // Move missing target + move refused while locked
      const badMove1 = await fetch(`${srv.url}/api/projects/${plainTown.id}/rpg/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ verb: 'move' }),
      });
      expect(badMove1.status).toBe(200);
      const badMove2 = await fetch(`${srv.url}/api/projects/${plainTown.id}/rpg/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ verb: 'move', targetIds: [plainTown.exits[0]!.toRoomId] }),
      });
      expect(((await badMove2.json()) as { visualBeat: RpgVisualBeat }).visualBeat.locationChanged).toBe(false);

      // Speak fallback (unknown occupant) + real synthesized greeting + choose rejected + inspect setting flag + unknown verb
      await fetch(`${srv.url}/api/projects/${plainTown.id}/rpg/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ verb: 'speak', targetIds: ['ghost-id'] }),
      });
      await fetch(`${srv.url}/api/projects/${plainTown.id}/rpg/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ verb: 'speak', targetIds: ['villager'], nativeAudioOutput: true }),
      });
      await fetch(`${srv.url}/api/projects/${plainTown.id}/rpg/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ verb: 'choose', parameters: { choiceIndex: 0 } }),
      });
      const inspRes = await fetch(`${srv.url}/api/projects/${plainTown.id}/rpg/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ verb: 'inspect', targetIds: ['well-stone'] }),
      });
      const inspBody = (await inspRes.json()) as { state: RpgSessionState };
      expect(inspBody.state.globals?.village_gate).toBe(true);
      await fetch(`${srv.url}/api/projects/${plainTown.id}/rpg/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ verb: 'custom-emote' }),
      });
      await fetch(`${srv.url}/api/projects/${plainTown.id}/rpg/stop`, {
        method: 'POST',
        headers,
        body: '{}',
      });
    } finally {
      if (prevCli !== undefined) process.env.AI_RPG_ENGINE_CLI_PATH = prevCli;
    }
  });

  it('covers CharterRpgSession condition/effect edge matrix, propMachine skill checks, non-adjacent moves, and inactive dialogue guards', () => {
    const pure = createStarterTownProject('Pure Still', 'ambient');
    expect(CharterRpgSession.create(pure)).toBeNull();

    const town = buildRichRpgTownProject();
    // Add extra dialogue exercising all effect & condition variants + exit-to-missing-node
    town.rpg!.dialogues.push({
      id: 'edge-dlg',
      speakers: ['narrator'],
      entryNodeId: 'start',
      nodes: {
        start: {
          id: 'start',
          speaker: 'Narrator',
          text: [
            { text: 'Equals match.', condition: { type: 'global-equals', params: { key: 'lantern_lit', value: true } } },
            { text: 'Set match.', condition: { type: 'global-set', params: { key: 'lantern_lit' } } },
            { text: 'Not flag match.', condition: { type: 'not-flag', params: { flag: 'missing_flag' } } },
            { text: 'Unknown cond default.', condition: { type: 'custom-unknown', params: {} } },
          ],
          choices: [
            {
              id: 'mutate-all',
              text: 'Apply effects and end',
              nextNodeId: 'nonexistent-end',
              effects: [
                { type: 'clear-flag', params: { flag: 'lantern_lit' } },
                { type: 'remove-item', params: { itemId: 'flint' } },
                { type: 'reputation-adjust', params: { factionId: 'order', delta: 5 } },
                { type: 'resource-modify', params: { resource: 'stamina', delta: -1 } },
                { type: 'stat-modify', params: { stat: 'will', delta: 1 } },
              ],
            },
          ],
        },
      },
    });
    // Add a propMachine with failing one-shot skillCheck + rpgTrigger with requiresItems/consumesItems/dialogueId
    town.rooms[0]!.interactables.push(
      {
        id: 'rune-lock',
        name: 'Rune Lock',
        visualPrompt: 'stone rune lock',
        distanceHint: 'midground',
        inspectText: 'Sealed by runes.',
      },
      {
        id: 'altar-bell',
        name: 'Altar Bell',
        visualPrompt: 'bronze bell',
        distanceHint: 'midground',
        inspectText: 'A quiet bell.',
      },
    );
    town.rooms[0]!.neural.bakedSplat!.hotspotAnchors!['rune-lock'] = {
      position: [1, 1, -1],
      propMachine: {
        initialState: 'locked',
        states: [
          { id: 'locked', inspectText: 'Still locked.', visible: true },
          { id: 'jammed', inspectText: 'The mechanism jammed.', visible: true },
          { id: 'open', inspectText: 'Open.', visible: true },
        ],
        transitions: [
          {
            id: 'pick-fail',
            fromState: 'locked',
            toState: 'open',
            skillCheck: {
              expression: '1d4',
              dc: 99,
              retryable: false,
              failState: 'jammed',
              failSetsFlags: ['lock_jammed'],
            },
          },
        ],
      },
    };
    town.rooms[0]!.neural.bakedSplat!.hotspotAnchors!['altar-bell'] = {
      position: [-1, 1, -1],
      rpgTrigger: {
        verb: 'use',
        requiresItems: ['flint'],
        consumesItems: ['flint'],
        grantsItems: ['bell-shard'],
        dialogueId: 'edge-dlg',
      },
    };

    const s = CharterRpgSession.create(town)!;
    // Inactive dialogue guards
    expect(s.chooseDialogueOption(0).ended).toBe(true);
    expect(s.continueDialogue().ended).toBe(true);
    expect(s.startDialogueById('no-such-dlg')).toBeNull();
    expect(s.startDialogueForOccupant('no-such-occ')).toBeNull();

    // Blocked reliquary-box before brazier_inspected
    expect(s.inspectHotspot(town.rooms[0]!.id, town.rooms[0]!.interactables[1]!).blocked).toBe(true);

    // Failing propMachine skillCheck -> jammed + lock_jammed flag
    const runeFail = s.inspectHotspot(town.rooms[0]!.id, town.rooms[0]!.interactables[2]!);
    expect(runeFail.checkOutcome?.passed).toBe(false);
    expect(runeFail.propStateChanged).toEqual({ from: 'locked', to: 'jammed' });
    expect(s.hasFlag('lock_jammed')).toBe(true);

    // Altar bell consumes flint, grants bell-shard, returns openDialogueId; second attempt blocked (no flint left)
    const bell1 = s.inspectHotspot(town.rooms[0]!.id, town.rooms[0]!.interactables[3]!);
    expect(bell1.blocked).toBe(false);
    expect(bell1.itemsConsumed).toEqual(['flint']);
    expect(bell1.itemsGranted).toEqual(['bell-shard']);
    expect(bell1.openDialogueId).toBe('edge-dlg');
    const bell2 = s.inspectHotspot(town.rooms[0]!.id, town.rooms[0]!.interactables[3]!);
    expect(bell2.blocked).toBe(true);

    // Start edge-dlg (non-entity speaker path) -> 3 known conditional text blocks visible (custom-unknown fails closed) -> invalid choice -> choice 0 applies effects & ends
    const edgeView = s.startDialogueById('edge-dlg');
    expect(edgeView?.lines).toEqual(['Equals match.', 'Set match.', 'Not flag match.']);
    expect(s.chooseDialogueOption('bad-id').rejectedReason).toContain('unavailable');
    const done = s.chooseDialogueOption(0);
    expect(done.ended).toBe(true);
    expect(s.hasFlag('lantern_lit')).toBe(false);
    expect(s.getGlobals().reputation_order).toBe(5);
    expect(s.getPlayerVitals().stamina).toBe(5);

    // Move edge cases: same room, non-adjacent jump, unknown room
    expect(s.moveToRoom(town.rooms[0]!.id).allowed).toBe(true);
    expect(s.moveToRoom('does-not-exist').allowed).toBe(false);
    const otherRoom = town.rooms[town.rooms.length - 1]!.id;
    s.setFlag('sanctum_seal', true);
    expect(s.moveToRoom(otherRoom).allowed).toBe(true);
    expect(s.locationId).toBe(otherRoom);
  });
});
