// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/content-pack-contract.test.ts
// Unified CharterContentPackSchema validation across exportStaticPlayer, startPlayerServer,
// exportEnginePack, and buildPhase2SplitExport; additive runtimeContractHash mismatch detection;
// and zero-Zod standalone Web Player content-pack loading & guard tests.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { exportEnginePack, type EngineExportTarget } from '../src/server/engine-exporter.js';
import { buildSignedPhase2Bundle, computeSidecarContentHash } from '../src/server/phase2-manifest.js';
import {
  exportStaticPlayer,
  startPlayerServer,
} from '../src/server/player-exporter.js';
import { ProjectStore } from '../src/server/project-store.js';
import { compileContentPack, validatePlayerContentPack } from '../src/shared/rpg-compile.js';
import { CharterRpgSession } from '../src/shared/rpg-session.js';
import {
  CHARTER_CONTENT_PACK_SCHEMA_VERSION,
  CharterContentPackSchema,
  CompiledContentPackSchema,
  buildPhase2SplitExport,
  parseCharterContentPack,
  parseWalkWorldProject,
  serializeCharterContentPack,
  type WalkWorldProject,
} from '../src/shared/schema.js';
import {
  SnapshotValidationError,
  decodeClipboardSaveCode,
  parseAndValidateRpgSnapshot,
  serializeRpgSnapshot,
} from '../src/shared/snapshot-codec.js';

const COMPAT_DIR = resolve(process.cwd(), 'test/fixtures/compat');
const tempDirs: string[] = [];
const runningServers: Array<Awaited<ReturnType<typeof startPlayerServer>>> = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeMockPlayerDist(rootDir: string): string {
  const distDir = join(rootDir, 'mock-player-dist');
  mkdirSync(join(distDir, 'assets'), { recursive: true });
  writeFileSync(join(distDir, 'index.html'), '<!doctype html><html><body></body></html>', 'utf8');
  writeFileSync(join(distDir, 'assets', 'index-test.js'), 'console.log("core");\n', 'utf8');
  writeFileSync(join(distDir, 'assets', 'rpg-engine-test.js'), 'console.log("rpg");\n', 'utf8');
  return distDir;
}

function loadRichLivingProject(): WalkWorldProject {
  const raw = JSON.parse(
    readFileSync(join(COMPAT_DIR, 'v0.12.0-living-showcase.charter.json'), 'utf8'),
  ) as WalkWorldProject;
  // Strip bakedSplat/anchor file refs so disk exports don't need binary assets staged
  const cloned = structuredClone(raw);
  for (const room of cloned.rooms) {
    delete room.neural.bakedSplat;
    delete room.neural.canonicalAnchor;
  }
  if (cloned.rpg) {
    cloned.rpg.voiceStems = [];
    cloned.rpg.startingFlags = ['intro_heard'];
    cloned.rpg.startingInventory = [cloned.rpg.items[0]!.id];
    const firstDlg = cloned.rpg.dialogues[0];
    if (firstDlg) {
      const entryNode = firstDlg.nodes[firstDlg.entryNodeId];
      if (entryNode) {
        entryNode.voiceCueId = 'cue_intro_01';
        if (entryNode.choices && entryNode.choices.length > 0) {
          entryNode.choices[0]!.skillCheck = {
            expression: '2d6+will',
            dc: 8,
            retryable: false,
          };
        }
      }
    }
  }
  return parseWalkWorldProject(cloned);
}

afterEach(async () => {
  while (runningServers.length > 0) {
    await runningServers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Unified CharterContentPackSchema & Export Parity', () => {
  it('validates compiled RPG packs with CharterContentPackSchema and rejects malformed payloads', () => {
    const project = loadRichLivingProject();
    const compiled = compileContentPack(project)!;
    expect(compiled.runtimeContractHash).toMatch(/^[a-f0-9]{64}$/);
    expect(compiled.runtimeContractHash).not.toBe(compiled.contentPackHash);

    const validated = serializeCharterContentPack(compiled);
    expect(validated.cwSchemaVersion).toBe(CHARTER_CONTENT_PACK_SCHEMA_VERSION);
    expect(parseCharterContentPack(JSON.parse(JSON.stringify(validated)))).toEqual(validated);

    // Rejects wrong cwSchemaVersion
    expect(() =>
      parseCharterContentPack({ ...validated, cwSchemaVersion: '2.0' }),
    ).toThrow();

    // Rejects mismatched packHash8
    expect(() =>
      parseCharterContentPack({ ...validated, packHash8: '00000000' }),
    ).toThrow(/packHash8/);

    // Rejects non-64-hex runtimeContractHash
    expect(() =>
      parseCharterContentPack({ ...validated, runtimeContractHash: 'short' }),
    ).toThrow();

    // Rejects missing Charter side-table
    const withoutExitLocks = { ...(validated as Record<string, unknown>) };
    delete withoutExitLocks.exitLocks;
    expect(() => parseCharterContentPack(withoutExitLocks)).toThrow();

    // Rejects prototype-pollution keys
    const protoPayload = JSON.parse(
      `{"__proto__":{"polluted":true},"worldId":"x"}`,
    ) as unknown;
    expect(() => parseCharterContentPack(protoPayload)).toThrow(/prototype-pollution/i);
  });

  it('emits identical CharterContentPackSchema-validated rpg/content-pack.json across exportStaticPlayer, startPlayerServer, and exportEnginePack', async () => {
    const project = loadRichLivingProject();
    const root = makeTempDir('cw-pack-parity-');
    const store = new ProjectStore({ worldsDir: join(root, 'worlds') });
    store.saveProject(project);
    const mockPlayerDist = makeMockPlayerDist(root);

    // 1. Static web player export
    const playerOut = join(root, 'player-out');
    exportStaticPlayer(store, project.id, {
      outDir: playerOut,
      playerDistDir: mockPlayerDist,
      allowUnsolvable: true,
    });
    const staticPack = parseCharterContentPack(
      JSON.parse(readFileSync(join(playerOut, 'rpg/content-pack.json'), 'utf8')),
    );

    // 2. Live loopback player server
    const srv = await startPlayerServer({
      target: project.id,
      dataDir: root,
      port: 0,
      playerDistDir: mockPlayerDist,
    });
    runningServers.push(srv);
    const res = await fetch(`${srv.url}/rpg/content-pack.json`);
    expect(res.status).toBe(200);
    const serverPack = parseCharterContentPack(await res.json());
    expect(serverPack).toEqual(staticPack);

    // 3. Multi-engine exports (Godot, Unity, UE5, glTF) all write the full validated pack with zero dropped side-tables
    const targets: EngineExportTarget[] = ['godot', 'unity', 'ue5', 'gltf'];
    for (const target of targets) {
      const engOut = join(root, `engine-${target}`);
      exportEnginePack(store, project.id, {
        target,
        outDir: engOut,
        allowUnsolvable: true,
      });
      const engPack = parseCharterContentPack(
        JSON.parse(readFileSync(join(engOut, 'rpg/content-pack.json'), 'utf8')),
      );
      expect(engPack).toEqual(staticPack);
      expect(engPack.cwSchemaVersion).toBe('1.0');
      expect(Object.keys(engPack.startingGlobals)).toContain('intro_heard');
      expect(Object.keys(engPack.exitLocks).length).toBeGreaterThan(0);
      expect(Object.keys(engPack.interactableBindings).length).toBeGreaterThan(0);
      expect(Object.keys(engPack.itemCatalog).length).toBeGreaterThan(0);
      expect(Object.keys(engPack.questCatalog).length).toBeGreaterThan(0);
      expect(Object.keys(engPack.dialogueNodeVoiceCues).length).toBeGreaterThan(0);
      expect(Object.keys(engPack.dialogueChoiceSkillChecks).length).toBeGreaterThan(0);
      expect(Object.keys(engPack.dialogueChoiceMaxPurchases).length).toBeGreaterThan(0);
    }
  });

  it('signs a complete standalone pack while preserving explicit hosts and overlay bytes', () => {
    const project = loadRichLivingProject();
    const overlay = buildSignedPhase2Bundle(project);
    const direct = buildSignedPhase2Bundle(project, undefined, true);
    const pack = CompiledContentPackSchema.parse(direct.contentPack);
    expect(direct.hostPackId).toBe(project.id);
    expect(direct.standaloneSpeakers).toEqual(new Set(pack.dialogues?.flatMap(d => d.speakers)));
    expect(direct.standaloneSpeakers?.size).toBeGreaterThan(0);
    expect(pack.factions?.['player-party']?.disposition).toBe('neutral');
    for (const e of pack.entities) {
      if (e.faction) expect(pack.factions?.[e.faction]?.id).toBe(e.faction);
    }
    for (const [id, def] of Object.entries(overlay.contentPack.factions ?? {})) {
      expect(pack.factions?.[id]).toEqual(def);
    }
    expect(direct.manifest.contentHash).toBe(computeSidecarContentHash(direct.contentPack));
    expect(buildSignedPhase2Bundle(project, 'explicit', true)).toEqual({ ...overlay, hostPackId: 'explicit' });
    expect(buildSignedPhase2Bundle(project)).toEqual(overlay);
  });

  it('populates dialogues, items, quests, and entityAi in buildPhase2SplitExport & buildSignedPhase2Bundle for RPG projects', () => {
    const project = loadRichLivingProject();
    const split = buildPhase2SplitExport(project);
    const parsedPack = CompiledContentPackSchema.parse(split.contentPack);

    expect(parsedPack.schemaVersion).toBe('4.5.0');
    expect(parsedPack.dialogues && parsedPack.dialogues.length).toBeGreaterThan(0);
    expect(parsedPack.items && parsedPack.items.length).toBeGreaterThan(0);
    expect(parsedPack.quests && parsedPack.quests.length).toBeGreaterThan(0);
    expect(parsedPack.entityAi && Object.keys(parsedPack.entityAi).length).toBeGreaterThan(0);

    const signed = buildSignedPhase2Bundle(project);
    expect(signed.manifest.contentHash).toBe(computeSidecarContentHash(signed.contentPack));
    expect(signed.manifest.contentHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(signed.contentPack).toEqual(split.contentPack);
  });
});

describe('Additive runtimeContractHash & SNAPSHOT_PACK_MISMATCH Detection', () => {
  it('changes runtimeContractHash when any Charter side-table is edited and rejects stale saves with SNAPSHOT_PACK_MISMATCH', async () => {
    const baseProject = loadRichLivingProject();
    const baseCompiled = compileContentPack(baseProject)!;
    const baseSession = CharterRpgSession.create(baseProject, { compiledPack: baseCompiled })!;
    const { snapshot, json } = baseSession.exportSnapshot({
      position: [0, 1.65, 0],
      yawDeg: 0,
      pitchDeg: 0,
    });
    const clipboardCode = await baseSession.exportClipboardCode({
      position: [0, 1.65, 0],
      yawDeg: 0,
      pitchDeg: 0,
    });

    expect(snapshot.runtimeContractHash).toBe(baseCompiled.runtimeContractHash);

    const mutations: Array<{ label: string; mutate: (p: WalkWorldProject) => void }> = [
      {
        label: 'startingGlobals',
        mutate: (p) => {
          p.rpg!.startingFlags = ['intro_heard', 'extra_flag'];
        },
      },
      {
        label: 'startingInventory',
        mutate: (p) => {
          p.rpg!.startingInventory = [];
        },
      },
      {
        label: 'exitLocks',
        mutate: (p) => {
          const lockedExit = p.exits.find((e) => Boolean(e.requiresFlag))!;
          lockedExit.lockedMessage = 'Updated lock flavor text.';
        },
      },
      {
        label: 'interactableBindings',
        mutate: (p) => {
          const roomWithIa = p.rooms.find((r) => r.interactables.length > 0)!;
          roomWithIa.interactables[0]!.inspectText = 'Edited inspection text.';
        },
      },
      {
        label: 'itemCatalog',
        mutate: (p) => {
          p.rpg!.items[0]!.unique = !p.rpg!.items[0]!.unique;
        },
      },
      {
        label: 'occupantCombatMeta',
        mutate: (p) => {
          const roomWithOcc = p.rooms.find((r) => r.occupants.length > 0)!;
          roomWithOcc.occupants[0]!.aggroRadiusMeters = 4.5;
        },
      },
      {
        label: 'questCatalog',
        mutate: (p) => {
          p.rpg!.quests[0]!.description = 'Edited quest description.';
        },
      },
      {
        label: 'dialogueChoiceSkillChecks',
        mutate: (p) => {
          const dlg = p.rpg!.dialogues[0]!;
          const node = dlg.nodes[dlg.entryNodeId]!;
          node.choices![0]!.skillCheck!.dc = 12;
        },
      },
    ];

    for (const { label, mutate } of mutations) {
      const edited = structuredClone(baseProject);
      mutate(edited);
      const editedCompiled = compileContentPack(edited)!;

      expect(editedCompiled.runtimeContractHash, `${label} must perturb runtimeContractHash`).not.toBe(
        baseCompiled.runtimeContractHash,
      );

      // Direct snapshot-codec check throws SNAPSHOT_PACK_MISMATCH
      try {
        parseAndValidateRpgSnapshot(json, {
          expectedWorldId: editedCompiled.worldId,
          expectedContentPackHash: editedCompiled.contentPackHash,
          expectedRuntimeContractHash: editedCompiled.runtimeContractHash,
        });
        expect.unreachable(`Expected SNAPSHOT_PACK_MISMATCH for ${label}`);
      } catch (err) {
        expect(err).toBeInstanceOf(SnapshotValidationError);
        expect((err as SnapshotValidationError).code).toBe('SNAPSHOT_PACK_MISMATCH');
      }

      // Session importSnapshotJson & importClipboardCode also reject stale save
      const editedSession = CharterRpgSession.create(edited, { compiledPack: editedCompiled })!;
      expect(() => editedSession.importSnapshotJson(json)).toThrow(SnapshotValidationError);
      await expect(editedSession.importClipboardCode(clipboardCode)).rejects.toThrow(
        SnapshotValidationError,
      );
      editedSession.dispose();
    }

    baseSession.dispose();
  });

  it('keeps legacy snapshots without runtimeContractHash readable and migratable', async () => {
    const project = loadRichLivingProject();
    const compiled = compileContentPack(project)!;
    const session = CharterRpgSession.create(project, { compiledPack: compiled })!;
    const { snapshot } = session.exportSnapshot({
      position: [0, 1.65, 0],
      yawDeg: 0,
      pitchDeg: 0,
    });

    // Simulate legacy v1.0 snapshot lacking runtimeContractHash
    const legacy = serializeRpgSnapshot({
      worldId: snapshot.worldId,
      contentPackHash: snapshot.contentPackHash,
      roomId: snapshot.roomId,
      pose: snapshot.pose,
      engineState: snapshot.engineState,
      savedAt: snapshot.savedAt,
      propStates: snapshot.propStates,
      inspectedHotspots: snapshot.inspectedHotspots,
    });
    expect(legacy.snapshot.runtimeContractHash).toBeUndefined();

    // Still passes parseAndValidateRpgSnapshot when expectedRuntimeContractHash is provided
    const parsed = parseAndValidateRpgSnapshot(legacy.json, {
      expectedWorldId: compiled.worldId,
      expectedContentPackHash: compiled.contentPackHash,
      expectedRuntimeContractHash: compiled.runtimeContractHash,
    });
    expect(parsed.snapshot.runtimeContractHash).toBeUndefined();

    // Still passes decodeClipboardSaveCode & session migration path
    const migrated = session.migrateSnapshotJson(legacy.json);
    expect(migrated.snapshot.worldId).toBe(compiled.worldId);
    expect(migrated.snapshot.runtimeContractHash).toBe(compiled.runtimeContractHash);

    const code = await session.exportClipboardCode({
      position: [0, 1.65, 0],
      yawDeg: 0,
      pitchDeg: 0,
    });
    const decoded = await decodeClipboardSaveCode(code, {
      expectedWorldId: compiled.worldId,
      expectedContentPackHash: compiled.contentPackHash,
      expectedRuntimeContractHash: compiled.runtimeContractHash,
    });
    expect(decoded.snapshot.runtimeContractHash).toBe(compiled.runtimeContractHash);
    session.dispose();
  });
});

describe('Zero-Zod Standalone Player Content-Pack Guard', () => {
  it('validates serialized CharterContentPack payloads and rejects malformed or mismatched packs', () => {
    const project = loadRichLivingProject();
    const compiled = compileContentPack(project)!;
    const wire = JSON.parse(JSON.stringify(serializeCharterContentPack(compiled))) as unknown;

    const validated = validatePlayerContentPack(wire, project.id);
    expect(validated.worldId).toBe(project.id);
    expect(validated.runtimeContractHash).toBe(compiled.runtimeContractHash);

    // Works when passed straight into CharterRpgSession.create without recompiling
    const session = CharterRpgSession.create(project, { compiledPack: validated })!;
    expect(session.compiled.runtimeContractHash).toBe(compiled.runtimeContractHash);
    session.dispose();

    // Rejects wrong worldId
    expect(() => validatePlayerContentPack(wire, 'other-world')).toThrow(/does not match project/);

    // Rejects unsupported cwSchemaVersion
    expect(() =>
      validatePlayerContentPack({ ...(wire as Record<string, unknown>), cwSchemaVersion: '2.0' }),
    ).toThrow(/cwSchemaVersion/);

    // Rejects missing runtimeContractHash
    const noRuntimeHash = { ...(wire as Record<string, unknown>) };
    delete noRuntimeHash.runtimeContractHash;
    expect(() => validatePlayerContentPack(noRuntimeHash)).toThrow(/runtimeContractHash/);

    // Rejects missing side-tables
    const noExitLocks = { ...(wire as Record<string, unknown>) };
    delete noExitLocks.exitLocks;
    expect(() => validatePlayerContentPack(noExitLocks)).toThrow(/side-table/);

    // Rejects prototype pollution
    expect(() =>
      validatePlayerContentPack(JSON.parse('{"__proto__":{"polluted":true}}')),
    ).toThrow(/forbidden prototype key/);

    // CharterContentPackSchema itself accepts the exact same wire payload
    expect(CharterContentPackSchema.safeParse(wire).success).toBe(true);
  });
});
