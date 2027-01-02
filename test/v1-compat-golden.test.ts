// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/v1-compat-golden.test.ts
// PR 13A: Permanent golden v0.9.0-v0.12.0 compatibility fixtures, locked 64-hex contentPackHash
// & 32-hex stateHash regressions, CW1. golden reload, 1.1.0 unknown-key invariance,
// CharterRpgSession vs ActiveInProcessRpgSession lockstep parity (numeric-string IDs + equip/unequip/re-equip),
// and 5-target multi-engine export parity.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildLivingDemoAssets } from '../src/server/demo-living.js';
import { exportEnginePack, type EngineExportTarget } from '../src/server/engine-exporter.js';
import { InProcessRpgManager } from '../src/server/in-process-rpg.js';
import { exportStaticPlayer } from '../src/server/player-exporter.js';
import { ProjectStore } from '../src/server/project-store.js';
import { compileContentPack } from '../src/shared/rpg-compile.js';
import { CharterRpgSession } from '../src/shared/rpg-session.js';
import { parseWalkWorldProject, type WalkWorldProject } from '../src/shared/schema.js';
import { decodeClipboardSaveCode } from '../src/shared/snapshot-codec.js';
import { auditTownReachability } from '../src/shared/town-audit.js';

const COMPAT_DIR = resolve(process.cwd(), 'test/fixtures/compat');

const GOLDEN_V10_PACK_HASH =
  'd3abee213cf7a670e800ba950c25a0c21345dfa5052c3903b54a5d8e6c7b3b36';
const GOLDEN_V11_PACK_HASH =
  'ba579650b97358213c93d3c52ab15201d6dc03608fd8eb4cfde790dc15513b9b';
const GOLDEN_V12_PACK_HASH =
  '1b9a0a5f0c35ff6a41873de2d3164a2ad95a58433ec0ee029a43e392d8b38ffb';

const GOLDEN_V12_ROUTE_B_LIVE_HASH = '12af060c758a9b889ec21ce8fb538f13';
const GOLDEN_V12_ROUTE_B_SNAPSHOT_HASH = 'c3476d44d86812678a092cc38241a94b';
const GOLDEN_V12_POST_EPILOGUE_LIVE_HASH = 'df1b52a12b9b188029f2a24fa8272d41';

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function loadGoldenProject(filename: string): WalkWorldProject {
  const raw = JSON.parse(readFileSync(join(COMPAT_DIR, filename), 'utf8'));
  return parseWalkWorldProject(raw);
}

function makeMockPlayerDist(rootDir: string): string {
  const distDir = join(rootDir, 'mock-player-dist');
  mkdirSync(join(distDir, 'assets'), { recursive: true });
  writeFileSync(join(distDir, 'index.html'), '<!doctype html><html><body></body></html>', 'utf8');
  writeFileSync(join(distDir, 'assets', 'index-test.js'), 'console.log("core");\n', 'utf8');
  writeFileSync(join(distDir, 'assets', 'rpg-engine-test.js'), 'console.log("rpg");\n', 'utf8');
  return distDir;
}

describe('PR 13A — Golden v0.9.0-v0.12.0 Compatibility Fixtures, Locked Hashes & 5-Target Exports', () => {
  it('loads, audits, locks 64-hex contentPackHash, and exports all 4 golden fixtures across all 5 targets', async () => {
    const v09 = loadGoldenProject('v0.9.0-walkthrough.charter.json');
    const v10 = loadGoldenProject('v0.10.0-rpg.charter.json');
    const v11 = loadGoldenProject('v0.11.0-living.charter.json');
    const v12 = loadGoldenProject('v0.12.0-living-showcase.charter.json');

    // 1. Audit all 4 golden fixtures: 0 errors, solvable === true
    for (const [label, proj] of [
      ['v0.9.0', v09],
      ['v0.10.0', v10],
      ['v0.11.0', v11],
      ['v0.12.0', v12],
    ] as const) {
      const audit = auditTownReachability(proj);
      expect(audit.solvable, `${label} must remain solvable`).toBe(true);
      expect(audit.findings.filter((f) => f.severity === 'error')).toEqual([]);
    }

    // 2. Hardcoded 64-hex contentPackHash locks (must NEVER drift across patch/minor bumps)
    expect(compileContentPack(v09)).toBeNull();
    const pkgVersion = (
      JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as { version: string }
    ).version;
    for (const [proj, expectedHash] of [
      [v10, GOLDEN_V10_PACK_HASH],
      [v11, GOLDEN_V11_PACK_HASH],
      [v12, GOLDEN_V12_PACK_HASH],
    ] as const) {
      const compiled = compileContentPack(proj)!;
      expect(compiled.contentPackHash).toBe(expectedHash);
      expect(JSON.stringify(compiled.contentPack)).not.toContain(pkgVersion);
    }

    // 3. Forward-compatible 1.1.0 schemaVersion + safe unknown keys never perturb contentPackHash
    const v12As11 = parseWalkWorldProject({
      ...v12,
      schemaVersion: '1.1.0',
      futureShowcaseFlag: { previewBanner: true },
    });
    expect(compileContentPack(v12As11)!.contentPackHash).toBe(GOLDEN_V12_PACK_HASH);
    const audit11 = auditTownReachability(v12As11);
    expect(audit11.solvable).toBe(true);
    expect(audit11.findings.some((f) => f.code === 'SCHEMA_NEWER_MINOR_VERSION')).toBe(true);

    // 4. Export all 4 golden projects across all 5 targets (Web Player + Godot/Unity/UE5/glTF)
    const root = makeTempDir('cw-golden-5target-');
    const store = new ProjectStore({ worldsDir: join(root, 'worlds') });
    const mockPlayerDist = makeMockPlayerDist(root);
    const targets: EngineExportTarget[] = ['godot', 'unity', 'ue5', 'gltf'];

    // Stage real synthesized binary assets for v12 so all 5 targets export with 0 missing files
    const livingAssets = await buildLivingDemoAssets();
    for (const proj of [v09, v10, v11]) {
      store.saveProject(proj);
      const playerOut = join(root, `player-${proj.id}`);
      const pRes = exportStaticPlayer(store, proj.id, {
        outDir: playerOut,
        commercialOnly: true,
        playerDistDir: mockPlayerDist,
      });
      expect(pRes.fileCount).toBeGreaterThan(0);
      for (const target of targets) {
        const res = exportEnginePack(store, proj.id, {
          target,
          returnZipBuffer: true,
          commercialOnly: true,
        });
        expect(res.manifest.equipmentSummary).toBeUndefined();
        for (const room of res.manifest.rooms) {
          for (const occ of room.occupants) {
            expect(occ.combatStats).toBeUndefined();
            expect(occ.aiProfile).toBeUndefined();
            expect(occ.faction).toBeUndefined();
          }
        }
      }
    }

    // Save v12 + matching synthesized sprites, splats, and crypt anchor.
    // Sync the temp export copy's standeeVisual digests to the freshly synthesized sprite
    // buffers written to disk (the frozen golden fixture & GOLDEN_V12_PACK_HASH remain untouched).
    const { createHash } = await import('node:crypto');
    const spriteMetaByPath = new Map(
      livingAssets.sprites.map((sp) => [
        sp.relativePath,
        {
          byteLength: sp.buffer.byteLength,
          sha256: createHash('sha256').update(sp.buffer).digest('hex'),
        },
      ]),
    );
    const v12ForExport = structuredClone(v12);
    for (const room of v12ForExport.rooms) {
      for (const anchor of [
        ...Object.values(room.neural.bakedSplat?.occupantAnchors ?? {}),
        ...Object.values(room.neural.bakedSplat?.hotspotAnchors ?? {}),
      ]) {
        const visual = anchor.standeeVisual;
        if (!visual) continue;
        const meta = spriteMetaByPath.get(visual.relativePath);
        if (meta) {
          visual.byteLength = meta.byteLength;
          visual.sha256 = meta.sha256;
        }
      }
    }
    store.saveProject(v12ForExport);
    const v12Dir = join(root, 'worlds', v12.id);
    mkdirSync(join(v12Dir, 'splats'), { recursive: true });
    mkdirSync(join(v12Dir, 'sprites'), { recursive: true });
    mkdirSync(join(v12Dir, 'anchors'), { recursive: true });
    writeFileSync(join(v12Dir, 'splats', 'cloister-courtyard.spz'), livingAssets.courtyardSpz);
    writeFileSync(join(v12Dir, 'splats', 'chapel-nave.spz'), livingAssets.naveSpz);
    writeFileSync(join(v12Dir, 'anchors', 'crypt-threshold.jpg'), livingAssets.cryptAnchorJpeg);
    for (const sp of livingAssets.sprites) {
      writeFileSync(join(v12Dir, sp.relativePath), sp.buffer);
    }

    const v12Player = exportStaticPlayer(store, v12.id, {
      outDir: join(root, 'player-v12'),
      commercialOnly: true,
      playerDistDir: mockPlayerDist,
    });
    expect(v12Player.fileCount).toBeGreaterThan(10);
    for (const target of targets) {
      const res = exportEnginePack(store, v12.id, {
        target,
        returnZipBuffer: true,
        commercialOnly: true,
      });
      expect(res.manifest.equipmentSummary?.length).toBeGreaterThanOrEqual(3);
      expect(res.manifest.questsSummary?.length).toBe(1);
    }
  });

  it('replays Route B to locked live & snapshot stateHashes and decodes committed v0.12.0 CW1. save code', async () => {
    const v12 = loadGoldenProject('v0.12.0-living-showcase.charter.json');
    const committedCw1 = readFileSync(join(COMPAT_DIR, 'v0.12.0-route-b-save.cw1.txt'), 'utf8').trim();
    expect(committedCw1.startsWith('CW1.')).toBe(true);

    // 1. Fresh Route B execution matches locked 32-hex live & snapshot hashes
    const s = CharterRpgSession.create(v12)!;
    const courtyard = v12.rooms.find((r) => r.id === 'cloister-courtyard')!;
    const nave = v12.rooms.find((r) => r.id === 'chapel-nave')!;
    const crypt = v12.rooms.find((r) => r.id === 'crypt-threshold')!;
    s.inspectHotspot('cloister-courtyard', courtyard.interactables.find((i) => i.id === 'lantern-pedestal')!);
    s.equipItem('sanctified-lantern');
    s.inspectHotspot('cloister-courtyard', courtyard.interactables.find((i) => i.id === 'courtyard-brazier')!);
    s.startDialogueForOccupant('brother-anselm', 'cloister-courtyard');
    s.chooseDialogueOption('present-votive-seal');
    s.closeDialogue();
    s.startDialogueForOccupant('sister-mara', 'cloister-courtyard');
    s.closeDialogue();
    s.moveToRoom('chapel-nave');
    s.executeHotspotTransition(
      'chapel-nave',
      nave.interactables.find((i) => i.id === 'altar-ledger')!,
      'decipher-vesper-altar',
    );
    s.startDialogueForOccupant('oathbound-sentinel', 'chapel-nave');
    s.chooseDialogueOption('present-charter');
    s.chooseDialogueOption('invoke-charter');
    s.closeDialogue();
    s.moveToRoom('crypt-threshold');
    s.inspectHotspot('crypt-threshold', crypt.interactables.find((i) => i.id === 'sealed-reliquary')!);

    expect(s.getStateHash()).toBe(GOLDEN_V12_ROUTE_B_LIVE_HASH);
    const snap = s.exportSnapshot({ position: [0, 1.65, 0], yawDeg: 0, pitchDeg: 0 }).snapshot;
    expect(snap.stateHash).toBe(GOLDEN_V12_ROUTE_B_SNAPSHOT_HASH);
    expect(snap.contentPackHash).toBe(GOLDEN_V12_PACK_HASH);
    s.dispose();

    // 2. Committed golden v0.12.0 CW1. save decodes cleanly, matches locked hashes, and reaches peaceful epilogue
    const decoded = await decodeClipboardSaveCode(committedCw1, {
      expectedWorldId: v12.id,
      expectedContentPackHash: GOLDEN_V12_PACK_HASH,
    });
    expect(decoded.snapshot.stateHash).toBe(GOLDEN_V12_ROUTE_B_SNAPSHOT_HASH);

    const hydrated = CharterRpgSession.create(v12)!;
    const loaded = await hydrated.importClipboardCode(committedCw1);
    expect(loaded.snapshot.roomId).toBe('crypt-threshold');
    expect(hydrated.getStateHash()).toBe(GOLDEN_V12_ROUTE_B_LIVE_HASH);

    expect(hydrated.moveToRoom('chapel-nave').allowed).toBe(true);
    expect(hydrated.moveToRoom('cloister-courtyard').allowed).toBe(true);
    hydrated.startDialogueForOccupant('sister-mara', 'cloister-courtyard');
    const ep = hydrated.chooseDialogueOption('report-peaceful');
    expect(ep.dialogue?.lines.join(' ')).toMatch(/mercy above iron/i);
    hydrated.closeDialogue();
    expect(hydrated.getStateHash()).toBe(GOLDEN_V12_POST_EPILOGUE_LIVE_HASH);
    hydrated.dispose();
  });

  it('maintains CharterRpgSession vs ActiveInProcessRpgSession lockstep stateHash parity across numeric-string IDs ("2" vs "10") and equip -> unequip -> re-equip', async () => {
    const v12 = loadGoldenProject('v0.12.0-living-showcase.charter.json');

    // Add numeric-string IDs ("2" and "10") for both items and occupants to guard against engine key-ordering drift
    const numericProject = parseWalkWorldProject({
      ...v12,
      rooms: v12.rooms.map((r, idx) =>
        idx === 0
          ? {
              ...r,
              occupants: [
                ...r.occupants,
                {
                  id: '10',
                  name: 'Bellringer Ten',
                  role: 'npc' as const,
                  appearancePrompt: 'stone-faced bellringer',
                  waitForTrigger: true,
                },
                {
                  id: '2',
                  name: 'Bellringer Two',
                  role: 'npc' as const,
                  appearancePrompt: 'cloaked bellringer',
                  waitForTrigger: true,
                },
              ],
            }
          : r,
      ),
      rpg: {
        ...v12.rpg!,
        startingInventory: [...(v12.rpg!.startingInventory ?? []), '10', '2'],
        items: [
          ...v12.rpg!.items,
          {
            id: '10',
            name: 'Relic Ring Ten',
            equipment: { slot: 'accessory' as const, rarity: 'rare' as const, statModifiers: { will: 1 } },
          },
          {
            id: '2',
            name: 'Relic Charm Two',
            equipment: { slot: 'trinket' as const, rarity: 'rare' as const, statModifiers: { agility: 1 } },
          },
        ],
      },
    });

    const direct = CharterRpgSession.create(numericProject)!;
    const mgr = new InProcessRpgManager();
    const initialIp = mgr.start({ project: numericProject });
    const ip = mgr.getActive()!;

    expect(direct.getStateHash()).toBe(initialIp.stateHash);
    // Present entities sorted deterministically via UTF-16 code units: "10" < "2"
    const directIds = direct.getPresentEntities('cloister-courtyard').map((e) => e.id);
    expect(directIds.indexOf('10')).toBeGreaterThanOrEqual(0);
    expect(directIds.indexOf('2')).toBeGreaterThanOrEqual(0);
    expect(directIds.indexOf('10')).toBeLessThan(directIds.indexOf('2'));

    // Lockstep equip -> equip -> unequip -> re-equip across numeric-string & named slots
    direct.equipItem('2');
    ip.submitAction({ verb: 'equip', targetIds: ['2'] });
    expect(direct.getStateHash()).toBe(ip.getState().stateHash);

    direct.equipItem('10');
    ip.submitAction({ verb: 'equip', targetIds: ['10'] });
    expect(direct.getStateHash()).toBe(ip.getState().stateHash);

    direct.unequipItem('trinket');
    ip.submitAction({ verb: 'unequip', targetIds: ['trinket'] });
    expect(direct.getStateHash()).toBe(ip.getState().stateHash);

    direct.equipItem('2');
    ip.submitAction({ verb: 'equip', targetIds: ['2'] });
    expect(direct.getStateHash()).toBe(ip.getState().stateHash);

    // Cross-save & reload from ActiveInProcessRpgSession into a fresh CharterRpgSession
    const saved = await ip.save();
    const fresh = CharterRpgSession.create(numericProject)!;
    await fresh.importClipboardCode(saved.clipboardCode);
    expect(fresh.getStateHash()).toBe(direct.getStateHash());
    const loadout = fresh.getEquipmentLoadout();
    expect(loadout.slots.find((s) => s.slot === 'accessory')?.itemId).toBe('10');
    expect(loadout.slots.find((s) => s.slot === 'trinket')?.itemId).toBe('2');

    direct.dispose();
    fresh.dispose();
    mgr.stop();
  });
});
