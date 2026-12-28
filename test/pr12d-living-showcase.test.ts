// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/pr12d-living-showcase.test.ts
// PR 12D verification suite:
// 1. `charter-worlds init <dir> --demo --living [--force] [--json]` (0 B git/npm binary bloat,
//    synthesized MIT WebP character standees & 2-frame prop-strips, 0 audit errors/warnings,
//    Kokoro voiceId + {emotion} tags with 0 unbaked voiceStems -> 0 HTTP 404s, bake-voices ready).
// 2. Pure `init --demo` regression check (zero project.rpg, zero rpg-engine-*.js, zero sprites).
// 3. Complete two-route in-process simulation (Route A Combat + Defeat->Rewind + Bloodshed Epilogue;
//    Route B Peaceful Parley + effectiveStat() skill check + CW1. save/load + Peaceful Epilogue;
//    out-of-order `charter.quest.reconcile` invariant).
// 4. `scripts/overlay-pages-demo.mjs` living overlay preserving standees/props/dialogues & passing
//    fail-closed `auditTownReachability()` + `--commercial-only` player export.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parseInitArgs, runCli } from '../src/server/cli.js';
import {
  LIVING_DEMO_PROJECT_ID,
  LIVING_DEMO_PROJECT_NAME,
  buildLivingDemoAssets,
} from '../src/server/demo-living.js';
import { generateDemoCourtyardSpz, generateDemoNaveSpz } from '../src/server/demo-splats.js';
import { exportStaticPlayer } from '../src/server/player-exporter.js';
import { DEMO_PROJECT_ID, initCharterWorkspace } from '../src/server/project-init.js';
import { ProjectStore } from '../src/server/project-store.js';
import { bakeProjectVoices } from '../src/server/voice-baker.js';
import { CharterRpgSession } from '../src/shared/rpg-session.js';
import { WalkWorldProjectSchema } from '../src/shared/schema.js';
import { decodeSplatBytes } from '../src/shared/splat-codec.js';
import { buildRoomStandeeEntries } from '../src/client/splat-renderer.js';
import sharp from 'sharp';
import { auditTownReachability } from '../src/shared/town-audit.js';
import { extractWalkGrid } from '../src/shared/walk-grid.js';
import { decodeWalkGrid, sampleWalkGridFloorY } from '../src/shared/walk-grid-runtime.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const OVERLAY_SCRIPT_PATH = resolve(REPO_ROOT, 'scripts/overlay-pages-demo.mjs');

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sha256(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('PR 12D — init --demo --living (The Chapel Threshold Living Showcase)', () => {
  it('synthesizes 7 deterministic MIT WebP sprites, passes town-audit with 0 errors/0 warnings, and stays isolated from browser bundles', async () => {
    const builtA = await buildLivingDemoAssets();
    const builtB = await buildLivingDemoAssets();

    expect(builtA.project.id).toBe(LIVING_DEMO_PROJECT_ID);
    expect(builtA.project.name).toBe(LIVING_DEMO_PROJECT_NAME);
    expect(builtA.project.rpg?.enabled).toBe(true);
    expect(builtA.project.rpg?.voiceStems).toBeUndefined();
    expect(builtA.sprites).toHaveLength(7);

    // Deterministic sprite hashes + strict prop-strip even width & straight-RGBA invariants
    for (let i = 0; i < builtA.sprites.length; i++) {
      const a = builtA.sprites[i]!;
      const b = builtB.sprites[i]!;
      expect(a.relativePath).toBe(b.relativePath);
      expect(sha256(a.buffer)).toBe(sha256(b.buffer));
      expect(a.visual.premultipliedAlpha).toBe(false);
      expect(a.visual.provenance?.license).toBe('MIT');
      expect(a.visual.provenance?.commercialUseAllowed).toBe(true);
      if (a.visual.kind === 'prop-strip') {
        expect(a.visual.frameCount).toBe(2);
        expect(a.visual.widthPx % 2).toBe(0);
      } else {
        expect(a.visual.kind).toBe('cutout-1dir');
        expect(a.visual.frameCount).toBe(1);
      }
    }

    // Strict 0 errors AND 0 warnings on town-audit.ts (including Phase 12 hostile chokepoint & attitude checks!)
    const audit = auditTownReachability(builtA.project);
    expect(audit.solvable).toBe(true);
    expect(audit.findings.filter((f) => f.severity === 'error')).toEqual([]);
    expect(audit.findings.filter((f) => f.severity === 'warning')).toEqual([]);
    expect(audit.reachableRoomIds).toEqual(['chapel-nave', 'cloister-courtyard', 'crypt-threshold']);
    expect(audit.completableQuests).toEqual(['cross-crypt-threshold']);

    // Isolation check: demo-living.ts is CLI-only (never imported by player, client, or studio-server)
    const playerMainSrc = readFileSync(resolve(REPO_ROOT, 'src/player/main.ts'), 'utf8');
    const studioServerSrc = readFileSync(resolve(REPO_ROOT, 'src/server/studio-server.ts'), 'utf8');
    expect(playerMainSrc).not.toContain('demo-living');
    expect(studioServerSrc).not.toContain('demo-living');
  });

  it('supports parseInitArgs(--demo --living --force --json), rejects bare --living, exports commercial-only player, and bakes per-character Kokoro voices locally', async () => {
    expect(() => parseInitArgs(['init', './dir', '--living'])).toThrow(/--living requires --demo/);
    const parsed = parseInitArgs(['init', './dir', '--demo', '--living', '--force', '--json']);
    expect(parsed?.demo).toBe(true);
    expect(parsed?.living).toBe(true);
    expect(parsed?.force).toBe(true);
    expect(parsed?.json).toBe(true);

    // Pure `init --demo` remains 100% pure walkthrough (zero project.rpg, zero rpg-engine chunk, zero sprites)
    const pureDir = makeTempDir('cw-pr12d-pure-');
    const pureOut = makeTempDir('cw-pr12d-pure-out-');
    const pureRes = await initCharterWorkspace({ targetDir: pureDir, demo: true });
    expect(pureRes.mode).toBe('demo');
    expect(pureRes.splatCount).toBe(3);
    expect(pureRes.filesWritten).toHaveLength(5);
    const pureStore = new ProjectStore({ worldsDir: join(pureDir, 'worlds') });
    expect(pureStore.getProject(DEMO_PROJECT_ID)?.rpg).toBeUndefined();
    exportStaticPlayer(pureStore, DEMO_PROJECT_ID, { outDir: pureOut, commercialOnly: true });
    const pureAssets = readdirSync(join(pureOut, 'assets'));
    expect(pureAssets.some((f) => f.startsWith('rpg-engine-'))).toBe(false);
    expect(existsSync(join(pureOut, 'sprites'))).toBe(false);

    // Living `init --demo --living --force --json` via real CLI & in-process runCli
    const livingDir = makeTempDir('cw-pr12d-living-');
    const livingOut = makeTempDir('cw-pr12d-living-out-');
    await runCli(['init', livingDir, '--demo', '--living', '--force', '--json']);
    await runCli(['export', 'player', livingDir, '--out', livingOut, '--commercial-only']);

    expect(existsSync(join(livingOut, 'index.html'))).toBe(true);
    expect(existsSync(join(livingOut, 'rpg/content-pack.json'))).toBe(true);
    const livingAssets = readdirSync(join(livingOut, 'assets'));
    expect(livingAssets.some((f) => f.startsWith('rpg-engine-') && f.endsWith('.js'))).toBe(true);
    expect(readdirSync(join(livingOut, 'sprites')).sort()).toEqual([
      'altar-ledger.webp',
      'brother-anselm.webp',
      'courtyard-brazier.webp',
      'hollow-acolyte.webp',
      'lantern-pedestal.webp',
      'oathbound-sentinel.webp',
      'sister-mara.webp',
    ]);
    // Zero unbaked voice stems emitted by default -> zero HTTP 404s
    expect(existsSync(join(livingOut, 'voices'))).toBe(false);

    // Offline `bake-voices` works out-of-the-box locally and preserves per-character Kokoro voiceIds!
    const livingStore = new ProjectStore({ worldsDir: join(livingDir, 'worlds') });
    const baked = await bakeProjectVoices(livingStore, LIVING_DEMO_PROJECT_ID, {
      backend: 'synthetic',
      format: 'wav',
      ffmpegPath: null,
    });
    expect(baked.totalNodes).toBeGreaterThanOrEqual(10);
    expect(baked.bakedCount).toBe(baked.totalNodes);
    const voiceIdsUsed = new Set(baked.stems.map((s) => s.voiceId));
    expect(voiceIdsUsed.has('bf_emma')).toBe(true);
    expect(voiceIdsUsed.has('bm_george')).toBe(true);
    expect(voiceIdsUsed.has('am_fenrir')).toBe(true);

    // Real built dist/server/cli.js entrypoint proof (if built)
    const cliPath = resolve(REPO_ROOT, 'dist/server/cli.js');
    if (existsSync(cliPath)) {
      const cliDir = makeTempDir('cw-pr12d-cli-bin-');
      const stdout = execFileSync(
        process.execPath,
        [cliPath, 'init', cliDir, '--demo', '--living', '--force', '--json'],
        { encoding: 'utf8' },
      );
      const parsedOut = JSON.parse(stdout.trim()) as {
        mode: string;
        living: boolean;
        spriteCount: number;
        solvable: boolean;
        nextCommands: { bakeVoices?: string };
      };
      expect(parsedOut.mode).toBe('demo-living');
      expect(parsedOut.living).toBe(true);
      expect(parsedOut.spriteCount).toBe(7);
      expect(parsedOut.solvable).toBe(true);
      expect(parsedOut.nextCommands.bakeVoices).toContain('bake-voices');
    }
  });

  it('plays Route A (out-of-order quest reconcile, defeat -> rewind recovery, tactical combat victory, bloodshed epilogue) and Route B (effectiveStat skill check, peaceful parley, CW1. round-trip, peaceful epilogue)', async () => {
    const { project } = await buildLivingDemoAssets();
    const courtyard = project.rooms.find((r) => r.id === 'cloister-courtyard')!;
    const nave = project.rooms.find((r) => r.id === 'chapel-nave')!;
    const crypt = project.rooms.find((r) => r.id === 'crypt-threshold')!;
    const lanternIa = courtyard.interactables.find((i) => i.id === 'lantern-pedestal')!;
    const brazierIa = courtyard.interactables.find((i) => i.id === 'courtyard-brazier')!;
    const altarIa = nave.interactables.find((i) => i.id === 'altar-ledger')!;
    const reliquaryIa = crypt.interactables.find((i) => i.id === 'sealed-reliquary')!;

    // --- Verify `effectiveStat()` +2 Will boost on `1d20+will` skill check with identical RNG seed ---
    const sNoLantern = CharterRpgSession.create(project, { seed: 777 })!;
    const sWithLantern = CharterRpgSession.create(project, { seed: 777 })!;
    sWithLantern.grantItem('sanctified-lantern');
    expect(sWithLantern.equipItem('sanctified-lantern').ok).toBe(true);
    const rollBase = sNoLantern.performSkillCheck('1d20+will', 6);
    const rollBoosted = sWithLantern.performSkillCheck('1d20+will', 6);
    expect(rollBase.expression).toBe('1d20+3');
    expect(rollBoosted.expression).toBe('1d20+5');
    expect(rollBoosted.total - rollBase.total).toBe(2);
    expect(rollBoosted.passed).toBe(true);
    sNoLantern.dispose();
    sWithLantern.dispose();

    // --- ROUTE A: Out-of-order quest reconcile + Defeat->Rewind + Tactical Combat + Bloodshed Epilogue ---
    const sA = CharterRpgSession.create(project, { seed: 2026 })!;
    // Open Lantern Pedestal BEFORE talking to Sister Mara -> sets nave_key out of order!
    const openRel = sA.inspectHotspot('cloister-courtyard', lanternIa);
    expect(openRel.blocked).toBe(false);
    expect(sA.hasFlag('nave_key')).toBe(true);
    expect(sA.getInventory().filter((x) => x === 'monastery-tonic')).toHaveLength(2);

    // Now speak with Sister Mara -> quest offered & `charter.quest.reconcile` auto-advances stage 1 -> pass-sentinel!
    sA.startDialogueForOccupant('sister-mara', 'cloister-courtyard');
    sA.closeDialogue();
    const questAfterOffer = sA.getQuestJournalView().find((q) => q.questId === 'cross-crypt-threshold');
    expect(questAfterOffer?.status).toBe('active');
    expect(questAfterOffer?.currentStageId).toBe('pass-sentinel');

    // Present Votive Seal to Brother Anselm -> trust >= 0.30 + Warden's Mace + Cloister Hauberk
    sA.startDialogueForOccupant('brother-anselm', 'cloister-courtyard');
    const anselmBless = sA.chooseDialogueOption('present-votive-seal');
    expect(anselmBless.rejectedReason).toBeUndefined();
    expect(sA.getNpcAttitude('brother-anselm').trust).toBeGreaterThanOrEqual(0.3);
    expect(sA.getNpcAttitude('brother-anselm').disposition).toBe('Friendly');
    sA.closeDialogue();

    // Move to Chapel Nave -> crypt exit still locked by Oathbound Sentinel
    expect(sA.moveToRoom('chapel-nave').allowed).toBe(true);
    expect(sA.moveToRoom('crypt-threshold').allowed).toBe(false);

    // 1. Deliberate Defeat -> Rewind Before Encounter recovery (unequipped, consume 1x tonic, guard until defeated)
    const hpBeforeEncounter = sA.getPlayerVitals().hp!;
    const tonicsBeforeEncounter = sA.getInventory().filter((x) => x === 'monastery-tonic').length;
    sA.startDialogueForOccupant('oathbound-sentinel', 'chapel-nave');
    const startFight1 = sA.chooseDialogueOption('draw-weapon');
    expect(startFight1.startEncounterTriggered?.targetId).toBe('oathbound-sentinel');
    expect(sA.hasActiveEncounter()).toBe(true);
    // Drink 1 tonic mid-encounter, then guard passively until enemies defeat the unequipped player
    let defeated = false;
    let drankTonic = false;
    for (let round = 0; round < 20; round++) {
      const enc = sA.getEncounterState();
      if (enc?.outcome === 'defeat') {
        defeated = true;
        break;
      }
      if (!drankTonic && (sA.getPlayerVitals().hp ?? 99) < hpBeforeEncounter) {
        sA.submitEncounterAction('use', { itemId: 'monastery-tonic' });
        drankTonic = true;
      } else {
        sA.submitEncounterAction('guard');
      }
    }
    expect(defeated).toBe(true);
    expect(drankTonic).toBe(true);
    expect(sA.getInventory().filter((x) => x === 'monastery-tonic').length).toBe(tonicsBeforeEncounter - 1);

    // Rewind -> HP & consumed Monastery Tonic fully restored!
    const rewound = sA.rewindBeforeEncounter();
    expect(rewound.ok).toBe(true);
    expect(sA.hasActiveEncounter()).toBe(false);
    expect(sA.getPlayerVitals().hp).toBe(hpBeforeEncounter);
    expect(sA.getInventory().filter((x) => x === 'monastery-tonic').length).toBe(tonicsBeforeEncounter);

    // 2. Equip full kit (Lantern + Mace + Hauberk + decipher Altar for Vesper Charm) and win tactical combat!
    expect(sA.equipItem('sanctified-lantern').ok).toBe(true);
    expect(sA.equipItem('wardens-mace').ok).toBe(true);
    expect(sA.equipItem('cloister-hauberk').ok).toBe(true);
    const altarResA = sA.executeHotspotTransition('chapel-nave', altarIa, 'decipher-vesper-altar');
    expect(altarResA.blocked).toBe(false);
    expect(altarResA.checkOutcome?.passed).toBe(true);
    expect(sA.equipItem('vesper-charm').ok).toBe(true);

    sA.startDialogueForOccupant('oathbound-sentinel', 'chapel-nave');
    sA.chooseDialogueOption('draw-weapon');
    let victory = false;
    for (let round = 0; round < 15; round++) {
      const enc = sA.getEncounterState();
      if (!enc || enc.outcome === 'victory') {
        victory = true;
        break;
      }
      if ((enc.player.hp ?? 20) <= 8 && sA.getInventory().includes('monastery-tonic')) {
        sA.submitEncounterAction('use', { itemId: 'monastery-tonic' });
      } else {
        const target = enc.hostiles.find((h) => !h.defeated);
        if (!target) {
          victory = true;
          break;
        }
        const res = sA.submitEncounterAction('attack', { targetId: target.entityId });
        if (res.outcome === 'victory') {
          victory = true;
          break;
        }
      }
    }
    expect(victory).toBe(true);
    expect(sA.hasFlag('defeated:oathbound-sentinel')).toBe(true);
    expect(sA.hasFlag('slain:oathbound-sentinel')).toBe(true);
    expect(sA.hasFlag('crypt_sentinel_cleared')).toBe(true);
    expect(sA.hasFlag('pacified:oathbound-sentinel')).toBe(false);
    expect(sA.getNpcAttitude('brother-anselm').fear).toBeGreaterThanOrEqual(0.1);

    // Defeated Sentinel standee hidden & non-solid
    const naveStandeesA = buildRoomStandeeEntries(nave, (p) => p, undefined, new Set(sA.getActiveFlags()));
    const sentinelStandeeA = naveStandeesA.find((e) => e.id === 'occ:oathbound-sentinel');
    expect(sentinelStandeeA?.visible).toBe(false);
    expect(sentinelStandeeA?.solid).toBe(false);

    // Descend to Crypt Threshold & inspect Sealed Reliquary -> quest completed!
    expect(sA.moveToRoom('crypt-threshold').allowed).toBe(true);
    const relA = sA.inspectHotspot('crypt-threshold', reliquaryIa);
    expect(relA.blocked).toBe(false);
    expect(sA.hasFlag('reliquary_noted')).toBe(true);
    expect(sA.getQuestJournalView().find((q) => q.questId === 'cross-crypt-threshold')?.status).toBe('completed');

    // Return to Sister Mara -> Bloodshed epilogue available, peaceful epilogue NOT available
    expect(sA.moveToRoom('chapel-nave').allowed).toBe(true);
    expect(sA.moveToRoom('cloister-courtyard').allowed).toBe(true);
    // Verify CW1. clipboard save preserves slain:oathbound-sentinel across reload
    const cw1Combat = await sA.exportClipboardCode({
      position: [0, 1.6, 2.5],
      yawDeg: 0,
      pitchDeg: 0,
    });
    const sACombatReload = CharterRpgSession.create(project, { seed: 2026 })!;
    await sACombatReload.importClipboardCode(cw1Combat);
    expect(sACombatReload.hasFlag('slain:oathbound-sentinel')).toBe(true);
    const maraReloadCombat = sACombatReload.startDialogueForOccupant('sister-mara', 'cloister-courtyard')!;
    expect(maraReloadCombat.choices.some((c) => c.id === 'report-combat')).toBe(true);
    sACombatReload.dispose();

    const maraViewA = sA.startDialogueForOccupant('sister-mara', 'cloister-courtyard')!;
    expect(maraViewA.choices.some((c) => c.id === 'report-combat')).toBe(true);
    expect(maraViewA.choices.some((c) => c.id === 'report-peaceful')).toBe(false);
    const bloodStep = sA.chooseDialogueOption('report-combat');
    expect(bloodStep.dialogue?.nodeId).toBe('epilogue_blood');
    expect(bloodStep.dialogue?.lines.join(' ')).toMatch(/bloodshed/i);
    sA.dispose();

    // --- ROUTE B: Peaceful Parley + CW1. Save/Load Round-Trip + Peaceful Epilogue ---
    const sB = CharterRpgSession.create(project, { seed: 2026 })!;
    sB.startDialogueForOccupant('sister-mara', 'cloister-courtyard');
    sB.closeDialogue();
    sB.inspectHotspot('cloister-courtyard', lanternIa);
    expect(sB.equipItem('sanctified-lantern').ok).toBe(true);
    const brazierRes = sB.inspectHotspot('cloister-courtyard', brazierIa);
    expect(brazierRes.propStateChanged).toEqual({ from: 'unlit', to: 'lit' });
    sB.startDialogueForOccupant('brother-anselm', 'cloister-courtyard');
    sB.chooseDialogueOption('present-votive-seal');
    sB.closeDialogue();
    expect(sB.getNpcAttitude('brother-anselm').trust).toBeGreaterThanOrEqual(0.3);

    expect(sB.moveToRoom('chapel-nave').allowed).toBe(true);
    const altarResB = sB.executeHotspotTransition('chapel-nave', altarIa, 'decipher-vesper-altar');
    expect(altarResB.checkOutcome?.passed).toBe(true);
    expect(sB.hasItem('abbots-charter')).toBe(true);

    // Parley past Oathbound Sentinel using Abbot's Charter + Brother Anselm trust >= 0.25
    const sentDlg = sB.startDialogueForOccupant('oathbound-sentinel', 'chapel-nave')!;
    expect(sentDlg.choices.some((c) => c.id === 'present-charter')).toBe(true);
    const charterStep = sB.chooseDialogueOption('present-charter');
    expect(charterStep.dialogue?.choices.some((c) => c.id === 'invoke-charter')).toBe(true);
    const parleyStep = sB.chooseDialogueOption('invoke-charter');
    expect(parleyStep.dialogue?.nodeId).toBe('parley_passed');
    expect(sB.hasFlag('pacified:oathbound-sentinel')).toBe(true);
    expect(sB.hasFlag('crypt_sentinel_cleared')).toBe(true);
    sB.closeDialogue();

    // Pacified Sentinel remains visible at peace with solid: false!
    const naveStandeesB = buildRoomStandeeEntries(nave, (p) => p, undefined, new Set(sB.getActiveFlags()));
    const sentinelStandeeB = naveStandeesB.find((e) => e.id === 'occ:oathbound-sentinel');
    expect(sentinelStandeeB?.visible).toBe(true);
    expect(sentinelStandeeB?.solid).toBe(false);

    // Descend to Crypt Threshold & inspect Sealed Reliquary -> quest completed!
    expect(sB.moveToRoom('crypt-threshold').allowed).toBe(true);
    sB.inspectHotspot('crypt-threshold', reliquaryIa);
    expect(sB.getQuestJournalView().find((q) => q.questId === 'cross-crypt-threshold')?.status).toBe('completed');

    // Encode CW1. clipboard save code and reload into a fresh session -> identical stateHash & peaceful epilogue!
    const cw1Code = await sB.exportClipboardCode({
      position: [0, 1.65, 2.0],
      yawDeg: 0,
      pitchDeg: 0,
    });
    expect(cw1Code.startsWith('CW1.')).toBe(true);
    const hashBefore = sB.getStateHash();

    const sReload = CharterRpgSession.create(project, { seed: 2026 })!;
    const loaded = await sReload.importClipboardCode(cw1Code);
    expect(loaded.snapshot.roomId).toBe('crypt-threshold');
    expect(sReload.getStateHash()).toBe(hashBefore);
    expect(sReload.hasFlag('pacified:oathbound-sentinel')).toBe(true);
    expect(sReload.moveToRoom('chapel-nave').allowed).toBe(true);
    expect(sReload.moveToRoom('cloister-courtyard').allowed).toBe(true);
    const maraViewB = sReload.startDialogueForOccupant('sister-mara', 'cloister-courtyard')!;
    expect(maraViewB.choices.some((c) => c.id === 'report-peaceful')).toBe(true);
    expect(maraViewB.choices.some((c) => c.id === 'report-combat')).toBe(false);
    const peaceStep = sReload.chooseDialogueOption('report-peaceful');
    expect(peaceStep.dialogue?.nodeId).toBe('epilogue_peace');
    expect(peaceStep.dialogue?.lines.join(' ')).toMatch(/mercy above iron/i);

    sB.dispose();
    sReload.dispose();
  });

  it('gates Sister Mara report-combat on slain:oathbound-sentinel so killing hollow-acolyte then parleying with oathbound-sentinel offers only report-peaceful', async () => {
    const { project } = await buildLivingDemoAssets();
    const courtyard = project.rooms.find((r) => r.id === 'cloister-courtyard')!;
    const nave = project.rooms.find((r) => r.id === 'chapel-nave')!;
    const crypt = project.rooms.find((r) => r.id === 'crypt-threshold')!;
    const lanternIa = courtyard.interactables.find((i) => i.id === 'lantern-pedestal')!;
    const brazierIa = courtyard.interactables.find((i) => i.id === 'courtyard-brazier')!;
    const altarIa = nave.interactables.find((i) => i.id === 'altar-ledger')!;
    const reliquaryIa = crypt.interactables.find((i) => i.id === 'sealed-reliquary')!;

    const session = CharterRpgSession.create(project, { seed: 2026 })!;
    session.startDialogueForOccupant('sister-mara', 'cloister-courtyard');
    session.closeDialogue();
    session.inspectHotspot('cloister-courtyard', lanternIa);
    expect(session.equipItem('sanctified-lantern').ok).toBe(true);
    session.inspectHotspot('cloister-courtyard', brazierIa);
    session.startDialogueForOccupant('brother-anselm', 'cloister-courtyard');
    session.chooseDialogueOption('present-votive-seal');
    session.closeDialogue();
    session.startDialogueForOccupant('brother-anselm', 'cloister-courtyard');
    session.chooseDialogueOption('witness-brazier');
    session.closeDialogue();
    expect(session.equipItem('wardens-mace').ok).toBe(true);
    expect(session.equipItem('cloister-hauberk').ok).toBe(true);

    // Move to Chapel Nave, decipher Vesper Altar for Abbot's Charter + Vesper Charm
    expect(session.moveToRoom('chapel-nave').allowed).toBe(true);
    const altarRes = session.executeHotspotTransition('chapel-nave', altarIa, 'decipher-vesper-altar');
    expect(altarRes.checkOutcome?.passed).toBe(true);
    expect(session.equipItem('vesper-charm').ok).toBe(true);

    // Defeat hollow-acolyte in combat, then flee or pacify before oathbound-sentinel falls
    const enc = session.startEncounter({ roomId: 'chapel-nave', primaryTargetId: 'hollow-acolyte' });
    expect(enc?.active).toBe(true);
    for (let round = 0; round < 10; round++) {
      const cur = session.getEncounterState();
      if (!cur || !cur.active) break;
      const acolyte = cur.hostiles.find((h) => h.entityId === 'hollow-acolyte');
      if (!acolyte || acolyte.defeated) {
        session.submitEncounterAction('disengage');
        break;
      }
      session.submitEncounterAction('attack', { targetId: 'hollow-acolyte' });
    }
    expect(session.hasFlag('slain:hollow-acolyte')).toBe(true);
    expect(session.hasFlag('slain:oathbound-sentinel')).toBe(false);
    // Witness fear on brother-anselm is triggered by killing hollow-acolyte
    expect(session.getNpcAttitude('brother-anselm').fear).toBeGreaterThanOrEqual(0.1);

    // Parley peacefully with oathbound-sentinel
    const sentDlg = session.startDialogueForOccupant('oathbound-sentinel', 'chapel-nave')!;
    expect(sentDlg.choices.some((c) => c.id === 'present-charter')).toBe(true);
    session.chooseDialogueOption('present-charter');
    const parleyStep = session.chooseDialogueOption('invoke-charter');
    expect(parleyStep.dialogue?.nodeId).toBe('parley_passed');
    session.closeDialogue();
    expect(session.hasFlag('pacified:oathbound-sentinel')).toBe(true);
    expect(session.hasFlag('slain:oathbound-sentinel')).toBe(false);

    // Descend to Crypt Threshold, inspect Sealed Reliquary, and return to Sister Mara
    expect(session.moveToRoom('crypt-threshold').allowed).toBe(true);
    session.inspectHotspot('crypt-threshold', reliquaryIa);
    expect(session.moveToRoom('chapel-nave').allowed).toBe(true);
    expect(session.moveToRoom('cloister-courtyard').allowed).toBe(true);

    const maraView = session.startDialogueForOccupant('sister-mara', 'cloister-courtyard')!;
    expect(maraView.choices.some((c) => c.id === 'report-peaceful')).toBe(true);
    expect(maraView.choices.some((c) => c.id === 'report-combat')).toBe(false);
    session.dispose();
  });

  it('overlays Showcase .spz rooms onto --demo --living while preserving standees, 2-frame props, dialogues, and passing fail-closed town-audit', async () => {
    const mod = (await import(pathToFileURL(OVERLAY_SCRIPT_PATH).href)) as {
      DEMO_SHOWCASE_HF_COMMIT_SHA: string;
      DEMO_SHOWCASE_ROOMS: readonly Record<string, unknown>[];
      overlayPagesDemo(opts: Record<string, unknown>): Promise<{
        living: boolean;
        audit?: { solvable: boolean; errorCount: number; warningCount: number };
        rooms: readonly { roomId: string; cacheHit: boolean; reachableCellCount: number }[];
      }>;
    };

    // Pin unchanged
    expect(mod.DEMO_SHOWCASE_HF_COMMIT_SHA).toBe('f2b1fdbc1e20c139fda9cffbcafbc240dba92f5e');

    const root = makeTempDir('cw-pr12d-overlay-living-');
    const wsDir = join(root, 'workspace');
    const cacheDir = join(root, 'cache');
    const outDir = join(root, 'player-out');
    mkdirSync(cacheDir, { recursive: true });
    await initCharterWorkspace({ targetDir: wsDir, demo: true, living: true, force: true });

    const courtyardBytes = generateDemoCourtyardSpz(9101).spz;
    const naveBytes = generateDemoNaveSpz(9102).spz;
    writeFileSync(join(cacheDir, 'cloister-courtyard.spz'), courtyardBytes);
    writeFileSync(join(cacheDir, 'chapel-nave.spz'), naveBytes);

    const testSpecs = mod.DEMO_SHOWCASE_ROOMS.map((spec) => {
      const buf = spec.roomId === 'cloister-courtyard' ? courtyardBytes : naveBytes;
      return {
        ...spec,
        byteLength: buf.byteLength,
        sha256: sha256(buf),
        transform: { preset: 'opengl-y-up', rotationDeg: [0, 0, 0], scale: 1, offset: [0, 0, 0] },
      };
    });

    const res = await mod.overlayPagesDemo({
      workspaceDir: wsDir,
      cacheDir,
      roomSpecs: testSpecs,
      deps: { decodeSplatBytes, extractWalkGrid, WalkWorldProjectSchema, auditTownReachability },
    });

    expect(res.living).toBe(true);
    expect(res.audit?.solvable).toBe(true);
    expect(res.audit?.errorCount).toBe(0);
    expect(res.audit?.warningCount).toBe(0);

    const store = new ProjectStore({ worldsDir: join(wsDir, 'worlds') });
    const proj = store.getProject(LIVING_DEMO_PROJECT_ID)!;
    const courtyard = proj.rooms.find((r) => r.id === 'cloister-courtyard')!;
    const nave = proj.rooms.find((r) => r.id === 'chapel-nave')!;

    // Calibrated Showcase 3D coordinates applied while preserving standees, dialogues & propMachines
    expect(courtyard.neural.bakedSplat?.occupantAnchors?.['sister-mara']?.position).toEqual([-1.4, 0, 0.95]);
    expect(courtyard.neural.bakedSplat?.occupantAnchors?.['sister-mara']?.standeeVisual?.relativePath).toBe(
      'sprites/sister-mara.webp',
    );
    expect(courtyard.neural.bakedSplat?.hotspotAnchors?.['lantern-pedestal']?.position).toEqual([1.45, 0, -2.1]);
    expect(courtyard.neural.bakedSplat?.hotspotAnchors?.['lantern-pedestal']?.propMachine?.initialState).toBe('closed');
    expect(courtyard.neural.bakedSplat?.hotspotAnchors?.['courtyard-brazier']?.position).toEqual([-1.35, 0, -1.55]);

    expect(nave.neural.bakedSplat?.occupantAnchors?.['oathbound-sentinel']?.position).toEqual([-3.1, 0, -2.9]);
    expect(nave.neural.bakedSplat?.occupantAnchors?.['oathbound-sentinel']?.dialogueId).toBe('dlg-oathbound-sentinel');
    expect(nave.neural.bakedSplat?.hotspotAnchors?.['altar-ledger']?.position).toEqual([0.95, 0, -1.95]);
    expect(nave.neural.bakedSplat?.hotspotAnchors?.['altar-ledger']?.propMachine?.initialState).toBe('sealed');

    // Regression: every occupantAnchor and standeeVisual-backed hotspotAnchor in BOTH buildLivingDemoAssets()
    // and overlayPagesDemo() MUST sit flush on walkable floor (|y - floorY| <= 0.05) and outside blocker boxes!
    const assertProjectStandeesGrounded = (label: string, targetProj: typeof proj) => {
      for (const room of targetProj.rooms) {
        const splat = room.neural.bakedSplat;
        if (!splat?.walkGrid) continue;
        const decodedGrid = decodeWalkGrid(splat.walkGrid);
        const blockers = (splat.walkOverrides ?? []).filter((ov) => ov.kind === 'blocker');
        const checkAnchor = (kind: string, id: string, pos: readonly [number, number, number]) => {
          const floorY = sampleWalkGridFloorY(decodedGrid, pos[0], pos[2]);
          expect(
            floorY,
            `${label} ${room.id} ${kind}:${id} at [${pos.join(', ')}] must sit on a walkable WalkGrid cell`,
          ).not.toBeNull();
          expect(
            Math.abs(pos[1] - floorY!),
            `${label} ${room.id} ${kind}:${id} y=${pos[1]} must match WalkGrid floorY=${floorY}`,
          ).toBeLessThanOrEqual(0.05);
          for (const b of blockers) {
            const insideBlocker =
              pos[0] >= b.minX && pos[0] <= b.maxX && pos[2] >= b.minZ && pos[2] <= b.maxZ;
            expect(
              insideBlocker,
              `${label} ${room.id} ${kind}:${id} at [${pos.join(', ')}] must not sit inside blocker "${b.id}"`,
            ).toBe(false);
          }
        };
        for (const [occId, anchor] of Object.entries(splat.occupantAnchors ?? {})) {
          checkAnchor('occupant', occId, anchor.position);
        }
        for (const [iaId, pin] of Object.entries(splat.hotspotAnchors ?? {})) {
          const hasStandee = Boolean(
            pin.standeeVisual || pin.propMachine?.states.some((s) => Boolean(s.standeeVisual)),
          );
          if (hasStandee) {
            checkAnchor('prop-hotspot', iaId, pin.position);
          }
        }
      }
    };
    const offlineBuilt = await buildLivingDemoAssets();
    assertProjectStandeesGrounded('offline buildLivingDemoAssets', offlineBuilt.project);
    assertProjectStandeesGrounded('overlayPagesDemo', proj);

    // Regression: synthesized sprites must extend opaque pixels to within <= 2 px of the bottom edge (zero floating gap)
    for (const sp of offlineBuilt.sprites) {
      const { data, info } = await sharp(sp.buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      let maxOpaqueRow = -1;
      for (let y = 0; y < info.height; y++) {
        for (let x = 0; x < info.width; x++) {
          if (data[(y * info.width + x) * info.channels + 3]! >= 128) {
            maxOpaqueRow = y;
            break;
          }
        }
      }
      expect(
        info.height - 1 - maxOpaqueRow,
        `Sprite ${sp.relativePath} has floating bottom padding (maxOpaqueRow=${maxOpaqueRow}, height=${info.height})`,
      ).toBeLessThanOrEqual(2);
    }

    // Commercial-only export succeeds with 0 omitted assets
    const exported = exportStaticPlayer(store, LIVING_DEMO_PROJECT_ID, {
      outDir,
      commercialOnly: true,
    });
    expect(exported.omittedAssets).toEqual([]);
    expect(existsSync(join(outDir, 'rpg/content-pack.json'))).toBe(true);
    expect(existsSync(join(outDir, 'sprites/oathbound-sentinel.webp'))).toBe(true);
  });
});
