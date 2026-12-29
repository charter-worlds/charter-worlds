// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/pr12c-authoring-wf-merge-exports.test.ts
// PR 12C verification:
// 1. Studio Audit Phase 12 diagnostics click-to-focus resolver + zero dead equipment fields in UI
// 2. world-forge combat/faction/AI/loot/equipment import & provenance[id].baseSha256 3-way merge
// 3. Additive cw_schema_version: "1.0" 5-target export parity (Godot 4, Unity 6, UE5, glTF 2.0, Web Player)
//    + Python AST/runtime check on UE5 importer + SPDX --commercial-only / --strip-nc enforcement
// 4. Explicit v0.9.0, v0.10.0, and v0.11.0 backward-compatibility fixtures across all 5 export targets.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveAuditFindingFocusTarget } from '../src/client/audit-navigation.js';
import {
  exportEnginePack,
  type EngineExportTarget,
  type EngineWorldManifest,
} from '../src/server/engine-exporter.js';
import { exportStaticPlayer } from '../src/server/player-exporter.js';
import { ProjectStore } from '../src/server/project-store.js';
import { TarBundleError, exportProjectBundle } from '../src/server/tar-bundle.js';
import { synthesizeDeterministicSpeechWav } from '../src/server/voice-audio.js';
import { CW_SCHEMA_VERSION, GLB_CHUNK_JSON, GLB_MAGIC, GLB_VERSION } from '../src/shared/glb-writer.js';
import { compileContentPack } from '../src/shared/rpg-compile.js';
import { CharterRpgSession } from '../src/shared/rpg-session.js';
import {
  WalkWorldProjectSchema,
  createStarterTownProject,
  type WalkWorldProject,
} from '../src/shared/schema.js';
import { generateSyntheticChapelSplatPly } from '../src/shared/splat-codec.js';
import { auditTownReachability, type TownAuditFinding } from '../src/shared/town-audit.js';
import {
  computeRpgRecordSha256,
  importFromWorldForge,
  mergeWorldForgeReimport,
} from '../src/shared/wf-importer.js';

const CHAPEL_FIXTURE = JSON.parse(
  readFileSync(resolve(process.cwd(), 'fixtures/chapel-threshold.json'), 'utf8'),
);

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

async function makeStandeePng(width = 128, height = 192): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 185, g: 120, b: 64, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

function parseGlbJsonChunk(glbBytes: Buffer): {
  nodes: Array<{ name: string; extras?: Record<string, unknown> }>;
} {
  const view = new DataView(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength);
  expect(view.getUint32(0, true)).toBe(GLB_MAGIC);
  expect(view.getUint32(4, true)).toBe(GLB_VERSION);
  const jsonLen = view.getUint32(12, true);
  expect(view.getUint32(16, true)).toBe(GLB_CHUNK_JSON);
  const raw = glbBytes.subarray(20, 20 + jsonLen).toString('utf8').trim();
  return JSON.parse(raw) as {
    nodes: Array<{ name: string; extras?: Record<string, unknown> }>;
  };
}

function makeMockPlayerDist(rootDir: string): string {
  const distDir = join(rootDir, 'mock-player-dist');
  mkdirSync(join(distDir, 'assets'), { recursive: true });
  writeFileSync(join(distDir, 'index.html'), '<!doctype html><html><body></body></html>', 'utf8');
  writeFileSync(join(distDir, 'assets', 'index-test.js'), 'console.log("core");\n', 'utf8');
  writeFileSync(join(distDir, 'assets', 'rpg-engine-test.js'), 'console.log("rpg");\n', 'utf8');
  return distDir;
}

describe('PR 12C Studio Authoring Discipline & Phase 12 Audit Click-to-Focus Navigation', () => {
  it('ItemsAndQuestsPanel enforces strictly live 4.1.0 equipment fields (zero dead grantedTags / grantedVerbs inputs)', () => {
    const itemsPanelSource = readFileSync(
      resolve(process.cwd(), 'src/client/components/ItemsAndQuestsPanel.tsx'),
      'utf8',
    );
    expect(itemsPanelSource).not.toMatch(/grantedTags|grantedVerbs/);
    expect(itemsPanelSource).toContain('EQUIPMENT_SLOT_VALUES');
    expect(itemsPanelSource).toContain('EQUIPMENT_RARITY_VALUES');
    expect(itemsPanelSource).toContain('statModifiers');
    expect(itemsPanelSource).toContain('resourceModifiers');
    expect(itemsPanelSource).toContain('requiredTags');
  });

  it('resolves all 6 Phase 12 town-audit diagnostics and legacy findings to exact Studio room/tab/entity targets', () => {
    const project = createStarterTownProject('Audit Nav Abbey', 'dark fantasy');
    const square = project.rooms[0]!;
    const inn = project.rooms[1]!;
    square.occupants.push({
      id: 'crypt-warden',
      name: 'Crypt Warden',
      role: 'hostile',
      appearancePrompt: 'iron-armored crypt sentinel',
      waitForTrigger: true,
      dialogueId: 'warden-parley',
      engineEntityId: 'warden-entity',
      combatStats: { maxHp: 30, maxStamina: 6, might: 5, agility: 3, will: 2 },
    });
    square.neural.bakedSplat = {
      relativePath: 'splats/square.ply',
      format: 'ply',
      byteLength: 512,
      sha256: 'a'.repeat(64),
      provenance: {
        generatorId: 'synthetic-test',
        bakedAt: '2026-12-13T00:00:00.000Z',
        license: 'MIT',
        commercialUseAllowed: true,
      },
    };
    project.rpg = {
      enabled: true,
      seed: 1,
      rulesetId: 'standard-v1',
      playerName: 'Traveler',
      savePersistence: 'opt-in-browser',
      items: [
        {
          id: 'warden-blade',
          name: 'Warden Blade',
          equipment: {
            slot: 'weapon',
            rarity: 'relic',
            statModifiers: { might: 3 },
            requiredTags: ['oathbound'],
          },
        },
      ],
      dialogues: [
        {
          id: 'warden-parley',
          speakers: ['warden-entity'],
          entryNodeId: 'greet',
          nodes: {
            greet: { id: 'greet', speaker: 'Crypt Warden', text: 'Halt.' },
          },
        },
      ],
      quests: [
        {
          id: 'open-crypt',
          name: 'Open the Crypt',
          activeFromStart: true,
          stages: [{ id: 's1', name: 'Enter' }],
        },
      ],
    };

    // 1. UNRESOLVABLE_HOSTILE_CHOKEPOINT on baked room -> anchors tab + occupantId
    const f1: TownAuditFinding = {
      code: 'UNRESOLVABLE_HOSTILE_CHOKEPOINT',
      severity: 'error',
      roomId: square.id,
      occupantId: 'warden-entity',
      message: 'Blocked path',
    };
    expect(resolveAuditFindingFocusTarget(project, f1, 1)).toMatchObject({
      nonce: 1,
      tab: 'anchors',
      roomId: square.id,
      occupantId: 'crypt-warden',
      code: 'UNRESOLVABLE_HOSTILE_CHOKEPOINT',
    });

    // 1b. UNRESOLVABLE_HOSTILE_CHOKEPOINT on non-splat room -> cast tab
    const f1NoSplat: TownAuditFinding = {
      code: 'UNRESOLVABLE_HOSTILE_CHOKEPOINT',
      severity: 'error',
      roomId: inn.id,
      occupantId: 'innkeeper-maren',
      message: 'Blocked path',
    };
    expect(resolveAuditFindingFocusTarget(project, f1NoSplat, 2)).toMatchObject({
      tab: 'cast',
      roomId: inn.id,
    });

    // 2. MATHEMATICALLY_IMPOSSIBLE_ENCOUNTER & OVERTUNED_MANDATORY_ENCOUNTER -> cast tab + occupantId
    expect(
      resolveAuditFindingFocusTarget(
        project,
        {
          code: 'MATHEMATICALLY_IMPOSSIBLE_ENCOUNTER',
          severity: 'error',
          roomId: square.id,
          occupantId: 'crypt-warden',
          message: 'Impossible',
        },
        3,
      ),
    ).toMatchObject({ tab: 'cast', roomId: square.id, occupantId: 'crypt-warden' });

    expect(
      resolveAuditFindingFocusTarget(
        project,
        {
          code: 'OVERTUNED_MANDATORY_ENCOUNTER',
          severity: 'warning',
          occupantId: 'warden-entity',
          message: 'Overtuned',
        },
        4,
      ),
    ).toMatchObject({ tab: 'cast', roomId: square.id, occupantId: 'crypt-warden' });

    // 3. UNREACHABLE_EQUIPMENT_REQUIREMENT & EQUIPPED_ITEM_CONSUMPTION_HAZARD -> cast tab + itemId
    expect(
      resolveAuditFindingFocusTarget(
        project,
        {
          code: 'UNREACHABLE_EQUIPMENT_REQUIREMENT',
          severity: 'error',
          itemId: 'warden-blade',
          message: 'Missing tag',
        },
        5,
      ),
    ).toMatchObject({ tab: 'cast', itemId: 'warden-blade' });

    expect(
      resolveAuditFindingFocusTarget(
        project,
        {
          code: 'EQUIPPED_ITEM_CONSUMPTION_HAZARD',
          severity: 'warning',
          itemId: 'warden-blade',
          message: 'Hazard',
        },
        6,
      ),
    ).toMatchObject({ tab: 'cast', itemId: 'warden-blade' });

    // 4. UNREACHABLE_ATTITUDE_GATE -> cast tab + dialogueId + nodeId + inferred roomId
    expect(
      resolveAuditFindingFocusTarget(
        project,
        {
          code: 'UNREACHABLE_ATTITUDE_GATE',
          severity: 'error',
          dialogueId: 'warden-parley',
          nodeId: 'greet',
          occupantId: 'warden-entity',
          message: 'Unreachable trust',
        },
        7,
      ),
    ).toMatchObject({
      tab: 'cast',
      roomId: square.id,
      dialogueId: 'warden-parley',
      nodeId: 'greet',
    });

    // 5. Quest, prop, disconnected room, missing-item-in-dialogue, and non-navigable discovery flag
    expect(
      resolveAuditFindingFocusTarget(
        project,
        { code: 'QUEST_UNCOMPLETABLE', severity: 'error', questId: 'open-crypt', message: 'Stuck' },
        8,
      ),
    ).toMatchObject({ tab: 'cast', questId: 'open-crypt' });

    expect(
      resolveAuditFindingFocusTarget(
        project,
        {
          code: 'PROP_STATE_UNREACHABLE',
          severity: 'warning',
          roomId: square.id,
          interactableId: 'square-brazier',
          message: 'Unreachable prop state',
        },
        9,
      ),
    ).toMatchObject({ tab: 'anchors', roomId: square.id, interactableId: 'square-brazier' });

    expect(
      resolveAuditFindingFocusTarget(
        project,
        { code: 'DISCONNECTED_ROOM', severity: 'error', roomId: inn.id, message: 'Disconnected' },
        10,
      ),
    ).toMatchObject({ tab: 'space', roomId: inn.id });

    expect(
      resolveAuditFindingFocusTarget(
        project,
        {
          code: 'MISSING_ITEM_PRODUCER',
          severity: 'error',
          dialogueId: 'warden-parley',
          nodeId: 'greet',
          itemId: 'ghost-key',
          message: 'Missing producer',
        },
        11,
      ),
    ).toMatchObject({ tab: 'cast', dialogueId: 'warden-parley', nodeId: 'greet' });

    expect(
      resolveAuditFindingFocusTarget(
        project,
        { code: 'DISCOVERY_FLAG', severity: 'info', flag: 'lore_found', message: 'Lore note' },
        12,
      ),
    ).toBeNull();
  });
});

describe('PR 12C world-forge Combat/Equipment Import & 3-Way baseSha256 Non-Destructive Merge', () => {
  it('maps real chapel-threshold enemy/companion stats, factions, AI profiles, and enforced 5-slot equipment with provenance', () => {
    const { project, report } = importFromWorldForge(CHAPEL_FIXTURE);
    expect(() => WalkWorldProjectSchema.parse(project)).not.toThrow();

    // Hostile boss ash-ghoul mapped with stats (vigor->might, instinct->agility), resources, faction, and AI profile
    const crypt = project.rooms.find((r) => r.id === 'crypt-chamber')!;
    const ghoul = crypt.occupants.find((o) => o.id === 'ash-ghoul')!;
    expect(ghoul.role).toBe('hostile');
    expect(ghoul.faction).toBe('chapel-undead');
    expect(ghoul.aiProfile).toBe('aggressive');
    expect(ghoul.combatStats).toEqual({
      maxHp: 12,
      maxStamina: 4,
      might: 4,
      agility: 3,
      will: 1,
    });

    // Companion brother-aldric defaults aiProfile to 'follower' and keeps faction & stats
    const nave = project.rooms.find((r) => r.id === 'chapel-nave')!;
    const aldric = nave.occupants.find((o) => o.id === 'brother-aldric')!;
    expect(aldric.role).toBe('companion');
    expect(aldric.faction).toBe('chapel-order');
    expect(aldric.aiProfile).toBe('follower');
    expect(aldric.combatStats).toEqual({
      maxHp: 12,
      maxStamina: 6,
      might: 3,
      agility: 3,
      will: 7,
    });

    // Player combat stats & tags mapped from playerTemplate
    expect(project.rpg?.playerCombatStats).toEqual({
      maxHp: 12,
      maxStamina: 6,
      might: 3,
      agility: 4,
      will: 2,
    });
    expect(project.rpg?.playerTags).toEqual(['player', 'mortal']);

    // Enforced 5-slot equipment mapped cleanly with ZERO dead grantedTags/grantedVerbs
    const mace = project.rpg!.items.find((i) => i.id === 'rusted-mace')!;
    expect(mace.equipment).toEqual({
      slot: 'weapon',
      rarity: 'common',
      statModifiers: { might: 1 },
    });
    expect(mace.grantedTags).toBeUndefined();
    expect(mace.grantedVerbs).toBeUndefined();

    const talisman = project.rpg!.items.find((i) => i.id === 'bone-talisman')!;
    expect(talisman.equipment).toEqual({
      slot: 'trinket',
      rarity: 'uncommon',
      statModifiers: { will: 1 },
    });

    // Occupant provenance stamped deterministically for 3-way merge
    const ghoulProv = project.rpg?.provenance?.occupants?.['ash-ghoul'];
    expect(ghoulProv).toEqual({
      source: 'world-forge',
      baseSha256: computeRpgRecordSha256(ghoul),
      editedInStudio: false,
    });

    // Fidelity report honestly documents mapped combat stats & stripped unenforced tags/verbs
    expect(report.kept.some((k) => k.includes('combatStats/aiProfile/faction'))).toBe(true);
    expect(report.simplified.some((s) => s.includes('grantedTags/grantedVerbs'))).toBe(true);
  });

  it('3-way merges updated world-forge combat stats, loot, and equipment without clobbering Studio edits or 3D occupantAnchors', () => {
    const wfV1 = structuredClone(CHAPEL_FIXTURE);
    wfV1.entityPlacements.push({
      entityId: 'vestry-acolyte',
      name: 'Hollow Acolyte',
      zoneId: 'vestry-door',
      role: 'hostile',
      faction: 'chapel-undead',
      aiProfile: 'territorial',
      combatStats: { maxHp: 10, maxStamina: 4, might: 3, agility: 3, will: 2 },
      engageOnEntry: true,
      aggroRadiusMeters: 2.5,
      defeatSetsFlag: 'vestry_acolyte_cleared',
      lootItemIds: ['bone-talisman'],
    });
    wfV1.itemPlacements.push({
      itemId: 'warden-hauberk',
      name: 'Warden Hauberk',
      zoneId: 'chapel-alcove',
      slot: 'armor',
      rarity: 'legendary',
      resourceModifiers: { maxHp: 4, maxStamina: 2 },
      requiredTags: ['mortal'],
    });

    const { project: v1 } = importFromWorldForge(wfV1);
    const hauberkV1 = v1.rpg!.items.find((i) => i.id === 'warden-hauberk')!;
    expect(hauberkV1.equipment).toEqual({
      slot: 'armor',
      rarity: 'relic',
      resourceModifiers: { maxHp: 4, maxStamina: 2 },
      requiredTags: ['mortal'],
    });

    // Studio customizes:
    // 1. Places 3D occupantAnchors on crypt-chamber (must survive untouched!)
    // 2. Edits `brother-aldric` combatStats (Studio-only edit)
    // 3. Edits `vestry-acolyte` aggroRadiusMeters & loot (will conflict with upstream edit -> Studio wins + conflict logged!)
    // 4. Leaves `ash-ghoul` completely untouched (upstream buff -> fast-forwards!)
    // 5. Adds a Studio-authored occupant `studio-scribe` in chapel-nave
    // 6. Edits `rusted-mace` equipment.statModifiers.might = 4 (conflicts with upstream -> Studio wins + conflict logged!)
    const studioProject = structuredClone(v1);
    const cryptRoom = studioProject.rooms.find((r) => r.id === 'crypt-chamber')!;
    cryptRoom.neural.bakedSplat = {
      relativePath: 'splats/crypt.spz',
      format: 'spz',
      byteLength: 4096,
      sha256: 'c'.repeat(64),
      occupantAnchors: {
        'ash-ghoul': {
          position: [0.5, 0.0, -3.2],
          facingYawDeg: 180,
          collisionRadiusMeters: 0.3,
          interactRadiusMeters: 1.8,
          solid: true,
        },
      },
      provenance: {
        generatorId: 'synthetic-test',
        bakedAt: '2026-12-13T00:00:00.000Z',
        license: 'MIT',
        commercialUseAllowed: true,
      },
    };
    const naveRoom = studioProject.rooms.find((r) => r.id === 'chapel-nave')!;
    const studioAldric = naveRoom.occupants.find((o) => o.id === 'brother-aldric')!;
    studioAldric.combatStats = { maxHp: 22, maxStamina: 8, might: 5, agility: 4, will: 9 };
    naveRoom.occupants.push({
      id: 'studio-scribe',
      name: 'Studio Scribe',
      role: 'npc',
      appearancePrompt: 'robed archivist',
      waitForTrigger: true,
      engineEntityId: 'studio-scribe',
    });

    const vestryRoom = studioProject.rooms.find((r) => r.id === 'vestry-door')!;
    const studioAcolyte = vestryRoom.occupants.find((o) => o.id === 'vestry-acolyte')!;
    studioAcolyte.aggroRadiusMeters = 4.0;
    studioAcolyte.lootItemIds = ['rusted-mace'];

    const studioMace = studioProject.rpg!.items.find((i) => i.id === 'rusted-mace')!;
    studioMace.equipment = { slot: 'weapon', rarity: 'rare', statModifiers: { might: 4 } };

    // Upstream world-forge v2:
    // - Buffs untouched `ash-ghoul` HP 12 -> 24 + adds custom defeatSetsFlag + loot
    // - Changes `vestry-acolyte` maxHp 10 -> 15 (3-way conflict with Studio edit!)
    // - Changes `rusted-mace` statModifiers.vigor 1 -> 2 (3-way conflict with Studio edit!)
    // - Updates untouched `warden-hauberk` maxHp 4 -> 6 (fast-forwards!)
    // - Adds a brand-new zone `bell-tower` with an occupant
    const wfV2 = structuredClone(wfV1);
    const ghoulV2 = wfV2.entityPlacements.find((e: { entityId: string }) => e.entityId === 'ash-ghoul')!;
    ghoulV2.resources.hp = 24;
    ghoulV2.custom = {
      defeatSetsFlag: 'ash_ghoul_vanquished',
      aggroRadiusMeters: '3.0',
      engageOnEntry: 'true',
      lootItemIds: 'bone-talisman, chapel-lantern',
    };
    const acolyteV2 = wfV2.entityPlacements.find(
      (e: { entityId: string }) => e.entityId === 'vestry-acolyte',
    )!;
    acolyteV2.combatStats.maxHp = 15;
    wfV2.itemPlacements.find((i: { itemId: string }) => i.itemId === 'rusted-mace')!.statModifiers.vigor = 2;
    wfV2.itemPlacements.find((i: { itemId: string }) => i.itemId === 'warden-hauberk')!.resourceModifiers.maxHp = 6;
    wfV2.zones.push({
      id: 'bell-tower',
      name: 'Bell Tower',
      description: 'Wind-scoured timber belfry.',
      gridX: 30,
      gridY: 10,
      gridWidth: 10,
      gridHeight: 10,
    });
    wfV2.entityPlacements.push({
      entityId: 'tower-owl-keeper',
      name: 'Tower Keeper',
      zoneId: 'bell-tower',
      role: 'guard',
      factionId: 'chapel-order',
      stats: { might: 4, agility: 5, will: 3 },
      resources: { maxHp: 14, maxStamina: 7 },
    });

    const merged = mergeWorldForgeReimport(studioProject, wfV2);

    // 1. Untouched ash-ghoul fast-forwarded AND its 3D occupantAnchor survived intact!
    const mergedCrypt = merged.project.rooms.find((r) => r.id === 'crypt-chamber')!;
    const mergedGhoul = mergedCrypt.occupants.find((o) => o.id === 'ash-ghoul')!;
    expect(mergedGhoul.combatStats?.maxHp).toBe(24);
    expect(mergedGhoul.defeatSetsFlag).toBe('ash_ghoul_vanquished');
    expect(mergedGhoul.aggroRadiusMeters).toBe(3.0);
    expect(mergedGhoul.engageOnEntry).toBe(true);
    expect(mergedGhoul.lootItemIds).toEqual(['bone-talisman', 'chapel-lantern']);
    expect(mergedCrypt.neural.bakedSplat?.occupantAnchors?.['ash-ghoul']?.position).toEqual([
      0.5, 0.0, -3.2,
    ]);

    // 2. Studio-only edit on brother-aldric preserved silently, plus Studio-created occupant kept!
    const mergedNave = merged.project.rooms.find((r) => r.id === 'chapel-nave')!;
    expect(mergedNave.occupants.find((o) => o.id === 'brother-aldric')?.combatStats?.maxHp).toBe(22);
    expect(mergedNave.occupants.some((o) => o.id === 'studio-scribe')).toBe(true);

    // 3. 3-way conflicts on vestry-acolyte (occupant) AND rusted-mace (item): Studio wins & conflicts reported!
    const mergedVestry = merged.project.rooms.find((r) => r.id === 'vestry-door')!;
    const mergedAcolyte = mergedVestry.occupants.find((o) => o.id === 'vestry-acolyte')!;
    expect(mergedAcolyte.aggroRadiusMeters).toBe(4.0);
    expect(mergedAcolyte.lootItemIds).toEqual(['rusted-mace']);
    expect(
      merged.project.rpg!.items.find((i) => i.id === 'rusted-mace')?.equipment?.statModifiers?.might,
    ).toBe(4);
    expect(merged.mergeConflicts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'occupant',
          id: 'vestry-acolyte',
          resolution: 'kept-studio',
        }),
        expect.objectContaining({
          kind: 'item',
          id: 'rusted-mace',
          resolution: 'kept-studio',
        }),
      ]),
    );

    // 4. Untouched warden-hauberk fast-forwarded to maxHp: 6
    expect(
      merged.project.rpg!.items.find((i) => i.id === 'warden-hauberk')?.equipment?.resourceModifiers
        ?.maxHp,
    ).toBe(6);
    expect(merged.fastForwardedRpgRecords).toBeGreaterThanOrEqual(2);

    // 5. Brand-new room's occupant got provenance stamped
    expect(merged.project.rpg?.provenance?.occupants?.['tower-owl-keeper']?.source).toBe(
      'world-forge',
    );
  });

  it('imports a combat-only world-forge JSON (zero dialogues/items) cleanly with occupant provenance', () => {
    const combatOnlyWf = {
      id: 'arena-cellar',
      name: 'Arena Cellar',
      zones: [{ id: 'pit', name: 'Stone Pit', gridX: 0, gridY: 0, gridWidth: 8, gridHeight: 8 }],
      entityPlacements: [
        {
          entityId: 'pit-brute',
          name: 'Pit Brute',
          zoneId: 'pit',
          role: 'enemy',
          faction: 'raiders',
          aiProfile: 'calculating',
          stats: { might: 6, agility: 2, will: 2 },
          resources: { hp: 20, stamina: 5 },
          loot: ['iron-club'],
        },
      ],
    };
    const { project } = importFromWorldForge(combatOnlyWf);
    expect(project.rpg?.enabled).toBe(true);
    expect(project.rpg?.provenance?.occupants?.['pit-brute']?.source).toBe('world-forge');
    const brute = project.rooms[0]!.occupants[0]!;
    expect(brute.aiProfile).toBe('calculating');
    expect(brute.lootItemIds).toEqual(['iron-club']);
  });

  it('3-way merges room interactables, landmarks, ambient, and top-level exits, buildings, and hubs without losing Studio edits or Studio additions between WF rooms', () => {
    const wfV1 = {
      id: 'harbor-ward',
      name: 'Harbor Ward',
      schemaVersion: '5.3.0',
      zones: [
        {
          id: 'wharf',
          name: 'Old Wharf',
          gridX: 0,
          gridY: 0,
          gridWidth: 8,
          gridHeight: 8,
          light: 8,
          interactables: [
            { name: 'mooring-post', type: 'inspect', description: 'tarred timber post' },
            { name: 'cargo-crane', type: 'use', description: 'iron pulley crane' },
            { name: 'harbor-ledger', type: 'read', description: 'salt-stained ledger' },
          ],
        },
        {
          id: 'customs-house',
          name: 'Customs House',
          gridX: 8,
          gridY: 0,
          gridWidth: 6,
          gridHeight: 6,
          light: 5,
        },
      ],
      connections: [
        { id: 'wharf--customs-house', fromZoneId: 'wharf', toZoneId: 'customs-house', kind: 'door', bidirectional: true },
        { id: 'wharf--customs-alley', fromZoneId: 'wharf', toZoneId: 'customs-house', kind: 'street', bidirectional: true },
      ],
      landmarks: [
        { id: 'lm-bell', zoneId: 'wharf', name: 'Fog Bell', description: 'verdigris bronze bell' },
        { id: 'lm-statue', zoneId: 'wharf', name: 'Mariner Statue', description: 'weathered granite' },
      ],
      buildings: [
        {
          id: 'customs-bldg',
          name: 'Customs Office',
          zoneId: 'wharf',
          interiorZoneId: 'customs-house',
          buildingType: 'office',
        },
      ],
      hubs: [
        { id: 'wharf-hub', name: 'Wharf Services', zoneId: 'wharf', serviceTypes: ['trade'] },
      ],
    };

    const { project: v1 } = importFromWorldForge(wfV1);
    expect(v1.importedFrom?.provenance?.exits?.['wharf--customs-house']?.source).toBe('world-forge');
    expect(v1.importedFrom?.provenance?.roomAmbient?.['wharf']?.source).toBe('world-forge');

    const studio = structuredClone(v1);
    const studioWharf = studio.rooms.find((r) => r.id === 'wharf')!;

    // 1. Studio edits ambient on wharf (upstream unchanged -> preserved silently)
    studioWharf.ambient.lightingPrompt = 'Studio-tuned golden morning harbour haze';

    // 2. Studio edits interactable `mooring-post` (upstream unchanged -> preserved silently),
    //    edits `cargo-crane` (upstream ALSO edits -> Studio wins + conflict!),
    //    leaves `harbor-ledger` untouched (upstream edits -> fast-forwards!),
    //    and adds a Studio-only interactable `studio-lantern`.
    const studioPost = studioWharf.interactables.find((i) => i.engineInteractableId === 'mooring-post')!;
    studioPost.inspectText = 'Carved with sailor knots in Studio.';
    const studioCrane = studioWharf.interactables.find((i) => i.engineInteractableId === 'cargo-crane')!;
    studioCrane.actionLabel = 'Hoist Studio Crate';
    studioWharf.interactables.push({
      id: 'studio-lantern',
      name: 'Studio Lantern',
      visualPrompt: 'a brass storm lantern',
      distanceHint: 'midground',
    });

    // 3. Studio edits landmark `lm-bell` (upstream unchanged -> preserved silently),
    //    leaves `lm-statue` untouched (upstream updates -> fast-forwards!),
    //    and adds a Studio landmark `studio-obelisk`.
    const studioBell = studioWharf.landmarks.find((l) => l.id === 'lm-bell')!;
    studioBell.visualPrompt = 'Studio-detailed verdigris fog bell with frayed rope';
    studioWharf.landmarks.push({
      id: 'studio-obelisk',
      name: 'Tide Obelisk',
      visualPrompt: 'barnacle-encrusted tidal marker',
      distanceHint: 'far',
    });

    // 4. Studio adds an exit, a building, and a hub strictly between surviving World Forge rooms!
    studio.exits.push({
      id: 'studio-secret-tunnel',
      fromRoomId: 'wharf',
      toRoomId: 'customs-house',
      bidirectional: true,
      kind: 'secret',
      visualPortalPrompt: 'a hidden brick smuggling tunnel',
      transitionLabel: 'Slip through smuggling tunnel',
    });
    studio.buildings.push({
      id: 'studio-boathouse',
      name: 'Studio Boathouse',
      exteriorRoomId: 'wharf',
      interiorRoomId: 'customs-house',
      entryExitId: 'studio-secret-tunnel',
      facadeVisualPrompt: 'weathered cedar boathouse',
    });
    studio.hubs.push({
      id: 'studio-guild-hub',
      name: 'Studio Guild Post',
      roomId: 'customs-house',
      services: ['craft', 'rest'],
    });

    // 5. Studio also edits WF hub `wharf-hub` concurrently with upstream -> conflict!
    const studioWharfHub = studio.hubs.find((h) => h.id === 'wharf-hub')!;
    studioWharfHub.services = ['trade', 'inn'];

    // Upstream v2:
    const wfV2 = structuredClone(wfV1);
    // - Updates `cargo-crane` (conflicts with Studio) and `harbor-ledger` (fast-forwards)
    wfV2.zones[0]!.interactables![1]!.description = 'heavy rusted iron crane';
    wfV2.zones[0]!.interactables![2]!.description = 'updated customs manifest ledger';
    // - Updates `lm-statue` (fast-forwards)
    wfV2.landmarks[1]!.description = 'carved granite mariner holding a sextant';
    // - Removes untouched WF exit `wharf--customs-alley` (should drop cleanly!)
    wfV2.connections = wfV2.connections.filter((c) => c.id !== 'wharf--customs-alley');
    // - Updates `wharf-hub` concurrently with Studio -> conflict!
    wfV2.hubs[0]!.serviceTypes = ['trade', 'repair'];
    // - Updates untouched ambient on `customs-house` (light 5 -> 9, should fast-forward to 'day')
    wfV2.zones[1]!.light = 9;

    const merged = mergeWorldForgeReimport(studio, wfV2);
    expect(() => WalkWorldProjectSchema.parse(merged.project)).not.toThrow();

    const mergedWharf = merged.project.rooms.find((r) => r.id === 'wharf')!;
    const mergedCustoms = merged.project.rooms.find((r) => r.id === 'customs-house')!;

    // Ambient: Studio edit on wharf preserved; untouched customs-house fast-forwarded to 'day'
    expect(mergedWharf.ambient.lightingPrompt).toBe('Studio-tuned golden morning harbour haze');
    expect(mergedCustoms.ambient.timeOfDay).toBe('day');

    // Interactables: Studio-only edit preserved, Studio-added kept, untouched fast-forwarded, conflict kept Studio
    expect(
      mergedWharf.interactables.find((i) => i.engineInteractableId === 'mooring-post')?.inspectText,
    ).toBe('Carved with sailor knots in Studio.');
    expect(
      mergedWharf.interactables.find((i) => i.engineInteractableId === 'cargo-crane')?.actionLabel,
    ).toBe('Hoist Studio Crate');
    expect(
      mergedWharf.interactables.find((i) => i.engineInteractableId === 'harbor-ledger')
        ?.visualPrompt,
    ).toContain('updated customs manifest ledger');
    expect(mergedWharf.interactables.some((i) => i.id === 'studio-lantern')).toBe(true);

    // Landmarks: Studio edit preserved, Studio-added kept, untouched fast-forwarded
    expect(mergedWharf.landmarks.find((l) => l.id === 'lm-bell')?.visualPrompt).toBe(
      'Studio-detailed verdigris fog bell with frayed rope',
    );
    expect(mergedWharf.landmarks.find((l) => l.id === 'lm-statue')?.visualPrompt).toContain(
      'holding a sextant',
    );
    expect(mergedWharf.landmarks.some((l) => l.id === 'studio-obelisk')).toBe(true);

    // Exits, buildings, hubs: Studio additions between WF rooms survive; untouched deleted WF exit drops cleanly
    expect(merged.project.exits.some((e) => e.id === 'studio-secret-tunnel')).toBe(true);
    expect(merged.project.exits.some((e) => e.id === 'wharf--customs-alley')).toBe(false);
    expect(merged.project.buildings.some((b) => b.id === 'studio-boathouse')).toBe(true);
    expect(merged.project.hubs.some((h) => h.id === 'studio-guild-hub')).toBe(true);
    expect(merged.project.hubs.find((h) => h.id === 'wharf-hub')?.services).toEqual([
      'trade',
      'inn',
    ]);

    // Conflicts recorded for concurrent edits on interactable and hub
    expect(merged.mergeConflicts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'interactable',
          id: studioCrane.id,
          resolution: 'kept-studio',
        }),
        expect.objectContaining({
          kind: 'hub',
          id: 'wharf-hub',
          resolution: 'kept-studio',
        }),
      ]),
    );

    // Backward compatibility: legacy saved project without `importedFrom.provenance` parses and merges cleanly
    const legacyStudio = structuredClone(studio);
    delete legacyStudio.importedFrom!.provenance;
    expect(() => WalkWorldProjectSchema.parse(legacyStudio)).not.toThrow();
    const legacyMerged = mergeWorldForgeReimport(legacyStudio, wfV1);
    expect(legacyMerged.project.exits.some((e) => e.id === 'studio-secret-tunnel')).toBe(true);
    expect(legacyMerged.project.buildings.some((b) => b.id === 'studio-boathouse')).toBe(true);
    expect(legacyMerged.project.hubs.some((h) => h.id === 'studio-guild-hub')).toBe(true);
  });
});

describe('PR 12C Additive cw_schema_version: "1.0" 5-Target Multi-Engine Export Parity & SPDX', () => {
  it('emits additive CW_Occupant_* combat extras, equipmentSummary, and content-pack metadata across Godot 4, Unity 6, UE5, glTF 2.0 & Web Player', async () => {
    const dataDir = makeTempDir('cw-pr12c-5target-');
    const store = new ProjectStore({ worldsDir: join(dataDir, 'worlds') });
    const project = createStarterTownProject('Sentinel Cloister', 'dark fantasy');
    const room = project.rooms[0]!;

    room.occupants.push(
      {
        id: 'oath-sentinel',
        name: 'Oathbound Sentinel',
        role: 'hostile',
        appearancePrompt: 'armored limestone guardian with tarnished halberd',
        waitForTrigger: true,
        dialogueId: 'sentinel-parley',
        engineEntityId: 'oath-sentinel',
        faction: 'crypt-wardens',
        aiProfile: 'territorial',
        combatStats: { maxHp: 22, maxStamina: 6, might: 5, agility: 3, will: 4 },
        engageOnEntry: true,
        aggroRadiusMeters: 3.5,
        defeatSetsFlag: 'sentinel_cleared',
        lootItemIds: ['wardens-mace'],
      },
      {
        id: 'brother-anselm',
        name: 'Brother Anselm',
        role: 'companion',
        appearancePrompt: 'hooded abbey brother bearing a brass censer',
        waitForTrigger: true,
        engineEntityId: 'brother-anselm',
        faction: 'chapel-order',
        aiProfile: 'follower',
        combatStats: { maxHp: 14, maxStamina: 6, might: 3, agility: 3, will: 5 },
      },
    );

    project.rpg = {
      enabled: true,
      seed: 12,
      rulesetId: 'standard-v1',
      playerName: 'Pilgrim',
      playerTags: ['oathbearer'],
      playerCombatStats: { maxHp: 16, maxStamina: 6, might: 4, agility: 4, will: 4 },
      savePersistence: 'opt-in-browser',
      startingInventory: ['cloister-hauberk'],
      items: [
        {
          id: 'wardens-mace',
          name: "Warden's Mace",
          description: 'Weighted bronze mace etched with vows.',
          slot: 'weapon',
          rarity: 'rare',
          unique: true,
          equipment: {
            slot: 'weapon',
            rarity: 'rare',
            statModifiers: { might: 3 },
            requiredTags: ['oathbearer'],
          },
        },
        {
          id: 'cloister-hauberk',
          name: 'Cloister Hauberk',
          description: 'Riveted mail shirt.',
          slot: 'armor',
          rarity: 'uncommon',
          equipment: {
            slot: 'armor',
            rarity: 'uncommon',
            resourceModifiers: { maxHp: 4, maxStamina: 1 },
          },
        },
      ],
      dialogues: [
        {
          id: 'sentinel-parley',
          speakers: ['oath-sentinel'],
          entryNodeId: 'challenge',
          nodes: {
            challenge: {
              id: 'challenge',
              speaker: 'Oathbound Sentinel',
              text: 'State your oath or draw steel.',
              choices: [
                {
                  id: 'earn-trust',
                  text: 'Lower your lantern in deference.',
                  nextNodeId: 'calm',
                  effects: [{ type: 'adjust-attitude', params: { entityId: 'oath-sentinel', trust: 0.3 } }],
                },
                {
                  id: 'parley-pass',
                  text: 'Swear the abbot charter.',
                  nextNodeId: 'yield',
                  condition: { type: 'min-trust', params: { entityId: 'oath-sentinel', value: 0.25 } },
                  effects: [{ type: 'pacify-hostile', params: { entityId: 'oath-sentinel' } }],
                },
                {
                  id: 'draw-steel',
                  text: 'Raise your mace.',
                  nextNodeId: 'battle',
                  effects: [{ type: 'start-encounter', params: { targetId: 'oath-sentinel' } }],
                },
              ],
            },
            calm: { id: 'calm', speaker: 'Oathbound Sentinel', text: 'You know the old gesture.' },
            yield: { id: 'yield', speaker: 'Oathbound Sentinel', text: 'Pass in peace.' },
            battle: { id: 'battle', speaker: 'Oathbound Sentinel', text: 'Then stand your ground!' },
          },
        },
      ],
      quests: [
        {
          id: 'cross-threshold',
          name: 'Cross the Crypt Threshold',
          activeFromStart: true,
          stages: [
            {
              id: 'clear-sentinel',
              name: 'Best or Parley with the Sentinel',
              triggers: [
                {
                  event: 'flag-set',
                  params: { flag: 'defeated:oath-sentinel' },
                  effect: { type: 'advance', params: {} },
                },
              ],
            },
          ],
        },
      ],
    };
    store.saveProject(project);

    await store.saveRoomSplat({
      projectId: project.id,
      roomId: room.id,
      buffer: Buffer.from(generateSyntheticChapelSplatPly(42)),
      formatHint: 'ply',
      generatorId: 'synthetic-test',
      license: 'MIT',
      commercialUseAllowed: true,
    });

    const loaded = store.getProject(project.id)!;
    loaded.rooms[0]!.neural.bakedSplat!.occupantAnchors = {
      'oath-sentinel': {
        position: [0.0, 0.0, -2.4],
        facingYawDeg: 0,
        collisionRadiusMeters: 0.3,
        interactRadiusMeters: 1.8,
        solid: true,
        dialogueId: 'sentinel-parley',
      },
      'brother-anselm': {
        position: [1.2, 0.0, -1.5],
        facingYawDeg: -45,
        collisionRadiusMeters: 0.3,
        interactRadiusMeters: 1.8,
        solid: true,
      },
    };
    store.saveProject(loaded);

    await store.saveOccupantSprite({
      projectId: project.id,
      roomId: room.id,
      occupantId: 'oath-sentinel',
      buffer: await makeStandeePng(128, 192),
      kind: 'cutout-1dir',
      license: 'CC0-1.0',
      commercialUseAllowed: true,
    });

    const targets: EngineExportTarget[] = ['godot', 'unity', 'ue5', 'gltf'];
    for (const target of targets) {
      const outDir = join(dataDir, `out-${target}`);
      const res = exportEnginePack(store, project.id, {
        target,
        outDir,
        commercialOnly: true,
      });

      const manifest = JSON.parse(
        readFileSync(join(outDir, 'world.cw.json'), 'utf8'),
      ) as EngineWorldManifest;
      expect(manifest.cwSchemaVersion).toBe(CW_SCHEMA_VERSION);
      expect(CW_SCHEMA_VERSION).toBe('1.0');
      expect(manifest.rpgPackFile).toBe('rpg/content-pack.json');

      // Additive equipmentSummary in world.cw.json (strictly enforced 4.1.0 fields, zero dead fields)
      expect(manifest.equipmentSummary).toEqual([
        {
          id: 'wardens-mace',
          name: "Warden's Mace",
          slot: 'weapon',
          rarity: 'rare',
          statModifiers: { might: 3 },
          requiredTags: ['oathbearer'],
        },
        {
          id: 'cloister-hauberk',
          name: 'Cloister Hauberk',
          slot: 'armor',
          rarity: 'uncommon',
          resourceModifiers: { maxHp: 4, maxStamina: 1 },
        },
      ]);

      // Additive combat/AI/faction/aggro/defeat/loot on room occupants in world.cw.json
      const exportedRoom = manifest.rooms[0]!;
      const sentinel = exportedRoom.occupants.find((o) => o.occupantId === 'oath-sentinel')!;
      expect(sentinel).toMatchObject({
        occupantId: 'oath-sentinel',
        entityId: 'oath-sentinel',
        role: 'hostile',
        faction: 'crypt-wardens',
        aiProfile: 'territorial',
        combatStats: { maxHp: 22, maxStamina: 6, might: 5, agility: 3, will: 4 },
        engageOnEntry: true,
        aggroRadiusMeters: 3.5,
        defeatSetsFlag: 'sentinel_cleared',
        lootItemIds: ['wardens-mace'],
      });

      // Additive equipmentCatalog & occupantCombatMeta in rpg/content-pack.json
      const packJson = JSON.parse(
        readFileSync(join(outDir, 'rpg/content-pack.json'), 'utf8'),
      ) as {
        cwSchemaVersion: string;
        equipmentCatalog?: Array<{ id: string; slot: string }>;
        occupantCombatMeta?: Record<string, { faction: string; aiProfile: string; aggroRadiusMeters?: number }>;
      };
      expect(packJson.cwSchemaVersion).toBe('1.0');
      expect(packJson.equipmentCatalog?.map((e) => e.id)).toEqual([
        'wardens-mace',
        'cloister-hauberk',
      ]);
      expect(packJson.occupantCombatMeta?.['oath-sentinel']).toMatchObject({
        faction: 'crypt-wardens',
        aiProfile: 'territorial',
        aggroRadiusMeters: 3.5,
      });

      // Real binary collision.glb carries additive cw_schema_version "1.0" CW_Occupant_* combat extras!
      const glbDoc = parseGlbJsonChunk(readFileSync(join(outDir, exportedRoom.collisionGlbFile!)));
      const occNode = glbDoc.nodes.find((n) => n.name === 'CW_Occupant_oath-sentinel');
      expect(occNode?.extras).toMatchObject({
        cw_schema_version: '1.0',
        cwKind: 'occupant',
        occupantId: 'oath-sentinel',
        faction: 'crypt-wardens',
        ai_profile: 'territorial',
        combat_stats: { maxHp: 22, maxStamina: 6, might: 5, agility: 3, will: 4 },
        engage_on_entry: true,
        aggro_radius_m: 3.5,
        defeat_sets_flag: 'sentinel_cleared',
        loot_item_ids: ['wardens-mace'],
      });

      const guide = readFileSync(join(outDir, 'IMPORT.md'), 'utf8');
      expect(guide).toContain('equipmentSummary[]');
      expect(guide).toContain('aggro_radius_m');
      expect(guide).toContain('cw_schema_version: "1.0"');

      if (target === 'godot') {
        const postGd = readFileSync(join(outDir, 'charter_collision_post_import.gd'), 'utf8');
        const ctrlGd = readFileSync(join(outDir, 'CharterRoomController.gd'), 'utf8');
        expect(postGd).toContain('aggro_radius_m');
        expect(postGd).toContain('_Aggro');
        expect(ctrlGd).toContain('signal encounter_triggered');
        expect(ctrlGd).toContain('get_equipment_summary');
        expect(ctrlGd).toContain('get_occupant_combat_meta');
        expect(ctrlGd).not.toMatch(/GDGS|GaussianSplat|SplatNode/i);
      } else if (target === 'unity') {
        const trigCs = readFileSync(join(outDir, 'Scripts/CharterRoomTriggers.cs'), 'utf8');
        expect(trigCs).toContain('public class CombatStatsManifest');
        expect(trigCs).toContain('public class EquipmentSummaryManifest');
        expect(trigCs).toContain('public EncounterTriggeredEvent onEncounterTriggered');
        expect(trigCs).toContain('public EquipmentSummaryManifest[] GetEquipmentSummary()');
        expect(trigCs).not.toContain('using UnityEditor');
        expect(trigCs).not.toMatch(/GaussianSplatting|UnitySplats|Newtonsoft/i);
      } else if (target === 'ue5') {
        const pyPath = join(outDir, 'import_charter_world.py');
        const py = readFileSync(pyPath, 'utf8');
        expect(py).toContain('cw:faction:');
        expect(py).toContain('cw:ai:');
        expect(py).toContain('cw:aggro_m:');
        expect(py).toContain('cw:defeat_flag:');
        // Execute the emitted UE5 Python script against a stub `unreal` module to verify real parsing + actor tags!
        const tagsJson = execFileSync(
          'python',
          [
            '-c',
            [
              'import ast, importlib.util, json, sys, types',
              'py_path = sys.argv[1]',
              'ast.parse(open(py_path, encoding="utf-8").read())',
              'u = types.ModuleType("unreal")',
              'u.Vector = lambda x, y, z: (x, y, z)',
              'u.Rotator = lambda p, y, r: (p, y, r)',
              'u.Name = lambda s: str(s)',
              'u.PlayerStart = type("PlayerStart", (), {})',
              'u.TriggerBox = type("TriggerBox", (), {})',
              'u.BoxComponent = type("BoxComponent", (), {})',
              'u.AssetImportTask = type("AssetImportTask", (), {})',
              'spawned = []',
              'class Actor:',
              '  def __init__(self, cls): self.cls = cls; self.label = ""; self.tags = []',
              '  def set_actor_label(self, l): self.label = l',
              '  def get_component_by_class(self, _): return types.SimpleNamespace(set_box_extent=lambda v: None)',
              'class ActorSub:',
              '  def get_all_level_actors(self): return []',
              '  def spawn_actor_from_class(self, cls, loc, rot): a = Actor(cls); spawned.append(a); return a',
              'u.EditorActorSubsystem = ActorSub',
              'u.get_editor_subsystem = lambda _: ActorSub()',
              'u.AssetToolsHelpers = types.SimpleNamespace(get_asset_tools=lambda: types.SimpleNamespace(import_asset_tasks=lambda t: None))',
              'u.log = lambda msg: None',
              'u.log_warning = lambda msg: None',
              'sys.modules["unreal"] = u',
              'spec = importlib.util.spec_from_file_location("cw_ue5", py_path)',
              'mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)',
              'mod.import_charter_world()',
              'print(json.dumps({a.label: a.tags for a in spawned}))',
            ].join('\n'),
            pyPath,
          ],
          { encoding: 'utf8' },
        );
        const actorTags = JSON.parse(tagsJson.trim()) as Record<string, string[]>;
        expect(actorTags['CW_Occupant_oath-sentinel']).toEqual(
          expect.arrayContaining([
            'cw:occupant:oath-sentinel',
            'cw:role:hostile',
            'cw:faction:crypt-wardens',
            'cw:ai:territorial',
            'cw:aggro_m:3.5',
            'cw:defeat_flag:sentinel_cleared',
          ]),
        );
      }

      expect(res.fileCount).toBeGreaterThanOrEqual(5);
    }

    // Target #5: Web Player export preserves Phase 12 combat & equipment metadata + lazy rpg-engine
    const mockPlayerDist = makeMockPlayerDist(dataDir);
    const playerOut = join(dataDir, 'out-player');
    const playerRes = exportStaticPlayer(store, project.id, {
      outDir: playerOut,
      commercialOnly: true,
      playerDistDir: mockPlayerDist,
    });
    expect(existsSync(join(playerOut, 'assets/rpg-engine-test.js'))).toBe(true);
    const exportedProj = JSON.parse(
      readFileSync(join(playerOut, 'project.charter.json'), 'utf8'),
    ) as WalkWorldProject;
    expect(exportedProj.rooms[0]!.occupants.find((o) => o.id === 'oath-sentinel')?.aggroRadiusMeters).toBe(
      3.5,
    );
    expect(exportedProj.rpg?.items.find((i) => i.id === 'wardens-mace')?.equipment?.slot).toBe(
      'weapon',
    );
    expect(playerRes.manifest.commercialOnly).toBe(true);

    // SPDX enforcement: re-upload sprite as CC-BY-NC-SA-4.0 -> --commercial-only fails, --strip-nc strips cleanly!
    await store.saveOccupantSprite({
      projectId: project.id,
      roomId: room.id,
      occupantId: 'oath-sentinel',
      buffer: await makeStandeePng(128, 192),
      kind: 'cutout-1dir',
      license: 'CC-BY-NC-SA-4.0',
      commercialUseAllowed: false,
    });
    expect(() =>
      exportEnginePack(store, project.id, { target: 'gltf', commercialOnly: true }),
    ).toThrow(TarBundleError);
    const strippedEng = exportEnginePack(store, project.id, {
      target: 'gltf',
      outDir: join(dataDir, 'out-gltf-stripped'),
      commercialOnly: true,
      stripNc: true,
    });
    expect(strippedEng.omittedAssets.some((o) => o.path.startsWith('sprites/'))).toBe(true);
    expect(strippedEng.manifest.spriteFiles).toEqual([]);
    // Combat metadata on the occupant survives even when its NC standee sprite is stripped!
    expect(
      strippedEng.manifest.rooms[0]!.occupants.find((o) => o.occupantId === 'oath-sentinel')
        ?.faction,
    ).toBe('crypt-wardens');
    expect(() => exportProjectBundle(store, project.id, { commercialOnly: true })).toThrow(
      TarBundleError,
    );
  });
});

describe('PR 12C Backward Compatibility Fixtures (v0.9.0, v0.10.0, v0.11.0 -> All 5 Targets)', () => {
  it('v0.9.0 walkthrough, v0.10.0 RPG, and v0.11.0 inventory/quest/voice projects audit, run, and export across all 5 targets without spurious Phase 12 keys', async () => {
    const dataDir = makeTempDir('cw-pr12c-compat-');
    const mockPlayerDist = makeMockPlayerDist(dataDir);
    const store = new ProjectStore({ worldsDir: join(dataDir, 'worlds') });

    // --- Fixture 1: v0.9.0 pure walkthrough (no rpg) ---
    const v090 = createStarterTownProject('Legacy v090 Town', 'fantasy');
    delete (v090 as { rpg?: unknown }).rpg;
    const parsed090 = WalkWorldProjectSchema.parse(v090);
    expect(auditTownReachability(parsed090).solvable).toBe(true);
    expect(compileContentPack(parsed090)).toBeNull();
    store.saveProject(parsed090);
    await store.saveRoomSplat({
      projectId: parsed090.id,
      roomId: parsed090.rooms[0]!.id,
      buffer: Buffer.from(generateSyntheticChapelSplatPly(7)),
      formatHint: 'ply',
      generatorId: 'synthetic-v090',
      license: 'MIT',
      commercialUseAllowed: true,
    });
    for (const target of ['godot', 'unity', 'ue5', 'gltf'] as const) {
      const res = exportEnginePack(store, parsed090.id, {
        target,
        outDir: join(dataDir, `v090-${target}`),
        commercialOnly: true,
      });
      expect(res.manifest.cwSchemaVersion).toBe('1.0');
      expect(res.manifest.equipmentSummary).toBeUndefined();
      expect(res.manifest.rpgPackFile).toBeUndefined();
    }
    const p090 = exportStaticPlayer(store, parsed090.id, {
      outDir: join(dataDir, 'v090-player'),
      commercialOnly: true,
      playerDistDir: mockPlayerDist,
    });
    expect(p090.manifest.files.some((f) => f.path.includes('rpg-engine-'))).toBe(false);

    // --- Fixture 2: v0.11.0 Living World (inventory + quests + propMachine + voice, zero combatStats/equipment) ---
    const v0110 = createStarterTownProject('Legacy v0110 Chapel', 'dark fantasy');
    const r0 = v0110.rooms[0]!;
    r0.occupants = [
      {
        id: 'keeper-v0110',
        name: 'Lantern Keeper',
        role: 'npc',
        appearancePrompt: 'robed keeper',
        waitForTrigger: true,
        dialogueId: 'keeper-talk',
        engineEntityId: 'keeper-v0110',
      },
    ];
    v0110.rpg = {
      enabled: true,
      seed: 11,
      rulesetId: 'standard-v1',
      playerName: 'Traveler',
      savePersistence: 'opt-in-browser',
      startingInventory: ['brass-token'],
      items: [{ id: 'brass-token', name: 'Brass Token', unique: true, rarity: 'key' }],
      dialogues: [
        {
          id: 'keeper-talk',
          speakers: ['keeper-v0110'],
          entryNodeId: 'greet',
          nodes: {
            greet: {
              id: 'greet',
              speaker: 'Lantern Keeper',
              text: 'The lantern burns steady.',
              choices: [
                {
                  id: 'ack',
                  text: 'I bear the token.',
                  nextNodeId: 'done',
                  condition: { type: 'has-item', params: { id: 'brass-token' } },
                  effects: [{ type: 'set-flag', params: { key: 'v0110_greeted', value: true } }],
                },
              ],
            },
            done: { id: 'done', speaker: 'Lantern Keeper', text: 'Go safely.' },
          },
        },
      ],
      quests: [
        {
          id: 'v0110-quest',
          name: 'Greet the Keeper',
          activeFromStart: true,
          stages: [
            {
              id: 's1',
              name: 'Speak with Keeper',
              triggers: [
                {
                  event: 'flag-set',
                  params: { flag: 'v0110_greeted' },
                  effect: { type: 'advance', params: {} },
                },
              ],
            },
          ],
        },
      ],
    };

    const parsed0110 = WalkWorldProjectSchema.parse(v0110);
    expect(auditTownReachability(parsed0110).solvable).toBe(true);
    store.saveProject(parsed0110);
    await store.saveRoomSplat({
      projectId: parsed0110.id,
      roomId: r0.id,
      buffer: Buffer.from(generateSyntheticChapelSplatPly(11)),
      formatHint: 'ply',
      generatorId: 'synthetic-v0110',
      license: 'MIT',
      commercialUseAllowed: true,
    });
    const loaded0110 = store.getProject(parsed0110.id)!;
    loaded0110.rooms[0]!.neural.bakedSplat!.occupantAnchors = {
      'keeper-v0110': {
        position: [0.4, 0.0, -1.8],
        facingYawDeg: 0,
        collisionRadiusMeters: 0.3,
        interactRadiusMeters: 1.8,
        solid: true,
        dialogueId: 'keeper-talk',
      },
    };
    store.saveProject(loaded0110);
    store.saveVoiceStem({
      projectId: parsed0110.id,
      stemId: 'keeper-greet-stem',
      dialogueId: 'keeper-talk',
      nodeId: 'greet',
      buffer: synthesizeDeterministicSpeechWav('The lantern burns steady.', 'af_heart', 1.0, 16_000),
      voiceId: 'af_heart',
      license: 'Apache-2.0',
      commercialUseAllowed: true,
    });

    const saved0110 = store.getProject(parsed0110.id)!;
    const session = CharterRpgSession.create(saved0110)!;
    try {
      session.startDialogueById('keeper-talk', 'keeper-v0110');
      session.chooseDialogueOption('ack');
      expect(session.getActiveFlags().has('v0110_greeted')).toBe(true);
      const { snapshot } = session.exportSnapshot({
        position: [0, 1.65, 2],
        yawDeg: 0,
        pitchDeg: 0,
      });
      // Simulate v0.11.0 snapshot omitting Phase 12 optional fields
      const legacySnapJson = JSON.stringify(snapshot);
      const restored = CharterRpgSession.create(saved0110)!;
      try {
        restored.importSnapshotJson(legacySnapJson);
        expect(restored.getActiveFlags().has('v0110_greeted')).toBe(true);
      } finally {
        restored.dispose();
      }
    } finally {
      session.dispose();
    }

    for (const target of ['godot', 'unity', 'ue5', 'gltf'] as const) {
      const outDir = join(dataDir, `v0110-${target}`);
      const eng = exportEnginePack(store, saved0110.id, {
        target,
        outDir,
        commercialOnly: true,
      });
      expect(eng.manifest.cwSchemaVersion).toBe('1.0');
      expect(eng.manifest.equipmentSummary).toBeUndefined();
      expect(eng.manifest.questsSummary).toHaveLength(1);
      expect(eng.manifest.voiceStems).toHaveLength(1);

      const exportedOcc = eng.manifest.rooms[0]!.occupants[0]!;
      expect(exportedOcc.combatStats).toBeUndefined();
      expect(exportedOcc.aggroRadiusMeters).toBeUndefined();
      expect(exportedOcc.faction).toBeUndefined();

      const glbDoc = parseGlbJsonChunk(
        readFileSync(join(outDir, eng.manifest.rooms[0]!.collisionGlbFile!)),
      );
      const occNode = glbDoc.nodes.find((n) => n.name === 'CW_Occupant_keeper-v0110')!;
      expect(occNode.extras?.cw_schema_version).toBe('1.0');
      expect(occNode.extras?.combat_stats).toBeUndefined();
      expect(occNode.extras?.aggro_radius_m).toBeUndefined();
      expect(occNode.extras?.faction).toBeUndefined();
    }

    const p0110 = exportStaticPlayer(store, saved0110.id, {
      outDir: join(dataDir, 'v0110-player'),
      commercialOnly: true,
      playerDistDir: mockPlayerDist,
    });
    expect(existsSync(join(dataDir, 'v0110-player', 'assets/rpg-engine-test.js'))).toBe(true);
    expect(p0110.manifest.files.some((f) => f.path.startsWith('voices/'))).toBe(true);
  });
});
