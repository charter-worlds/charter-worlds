// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/engine-exporter.test.ts
// PR 7C real-boundary tests for multi-engine pack export (Godot 4, Unity 6, UE5, glTF KHR_gaussian_splatting),
// CLI `dist/server/cli.js export engine`, Python zipfile integrity, --commercial-only / --strip-nc gates,
// Studio read-only `GET /api/projects/:id/export/engine.zip?target=...`, and zero dist/player leakage.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { parseExportArgs, runCli } from '../src/server/cli.js';
import {
  ALLOWED_ENGINE_TARGETS,
  exportEnginePack,
  isEngineExportTarget,
  type EngineExportTarget,
  type EngineWorldManifest,
} from '../src/server/engine-exporter.js';
import { DEMO_PROJECT_ID, initCharterWorkspace } from '../src/server/project-init.js';
import { ProjectStore } from '../src/server/project-store.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import { TarBundleError } from '../src/server/tar-bundle.js';
import { GLB_CHUNK_JSON, GLB_MAGIC, GLB_VERSION } from '../src/shared/glb-writer.js';
import { generateSyntheticChapelSplatPly } from '../src/shared/splat-codec.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'fixtures/chapel-threshold.json');
const tempDirs: string[] = [];
const runningServers: StudioServerInstance[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function assertValidGlb(path: string): Record<string, unknown> {
  const bytes = readFileSync(path);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(view.getUint32(0, true)).toBe(GLB_MAGIC);
  expect(view.getUint32(4, true)).toBe(GLB_VERSION);
  const jsonLen = view.getUint32(12, true);
  expect(view.getUint32(16, true)).toBe(GLB_CHUNK_JSON);
  const jsonText = bytes.subarray(20, 20 + jsonLen).toString('utf8').trim();
  return JSON.parse(jsonText) as Record<string, unknown>;
}

function verifyZipWithPython(zipPath: string): string[] {
  const out = execFileSync(
    'python',
    [
      '-c',
      'import json, sys, zipfile; z = zipfile.ZipFile(sys.argv[1]); bad = z.testzip(); assert bad is None, f"corrupt: {bad}"; print(json.dumps(sorted(z.namelist())))',
      zipPath,
    ],
    { encoding: 'utf8' },
  );
  return JSON.parse(out.trim()) as string[];
}

afterEach(async () => {
  while (runningServers.length > 0) {
    await runningServers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('PR 7C Multi-Engine CLI Export (Godot · Unity · UE5 · glTF) & Python Zip Verification', () => {
  it('validates parseExportArgs engine flags and rejects invalid targets cleanly', () => {
    expect(isEngineExportTarget('godot')).toBe(true);
    expect(isEngineExportTarget('unity')).toBe(true);
    expect(isEngineExportTarget('ue5')).toBe(true);
    expect(isEngineExportTarget('gltf')).toBe(true);
    expect(isEngineExportTarget('blender')).toBe(false);
    expect(ALLOWED_ENGINE_TARGETS.size).toBe(4);

    expect(() => parseExportArgs(['export', 'bogus'])).toThrow(/Expected "player" or "engine"/);
    expect(() => parseExportArgs(['export', 'engine', 'demo', '--out', './out'])).toThrow(
      /requires --target/,
    );
    expect(() =>
      parseExportArgs(['export', 'engine', 'demo', '--target', 'invalid', '--out', './out']),
    ).toThrow(/requires --target/);
    expect(() =>
      parseExportArgs(['export', 'engine', 'demo', '--target=godot']),
    ).toThrow(/requires at least one of --out/);

    const parsed = parseExportArgs([
      'export',
      'engine',
      'demo',
      '--target=unity',
      '--out',
      './pack-dir',
      '--zip=./pack.zip',
      '--commercial-only',
    ]);
    expect(parsed?.kind).toBe('export-engine');
    if (parsed?.kind === 'export-engine') {
      expect(parsed.target).toBe('unity');
      expect(parsed.commercialOnly).toBe(true);
    }
  });

  it('exports all 4 engine packs via built dist/server/cli.js with co-registered collision.glb, zero lightness.json, and valid Python zipfiles', async () => {
    const demoDir = makeTempDir('cw-7c-demo-');
    await initCharterWorkspace({ targetDir: demoDir, demo: true });
    const cliPath = resolve(process.cwd(), 'dist/server/cli.js');

    const targets: EngineExportTarget[] = ['godot', 'unity', 'ue5', 'gltf'];
    for (const target of targets) {
      const outDir = makeTempDir(`cw-7c-${target}-out-`);
      const zipPath = join(makeTempDir(`cw-7c-${target}-zip-`), `demo-${target}.zip`);

      const stdout = execFileSync(
        process.execPath,
        [
          cliPath,
          'export',
          'engine',
          demoDir,
          '--target',
          target,
          '--out',
          outDir,
          '--zip',
          zipPath,
          '--commercial-only',
        ],
        { encoding: 'utf8' },
      );

      const receipt = JSON.parse(stdout.trim()) as {
        action: string;
        target: EngineExportTarget;
        projectId: string;
        bakedRoomCount: number;
        fileCount: number;
        commercialOnly: boolean;
      };
      expect(receipt.action).toBe('export-engine');
      expect(receipt.target).toBe(target);
      expect(receipt.projectId).toBe(DEMO_PROJECT_ID);
      expect(receipt.bakedRoomCount).toBe(2);
      expect(receipt.commercialOnly).toBe(true);

      // Verify ZIP archive integrity with real Python zipfile.ZipFile.testzip()
      const zipNames = verifyZipWithPython(zipPath);
      expect(zipNames).toContain('world.cw.json');
      expect(zipNames).toContain('IMPORT.md');
      expect(zipNames.some((n) => n.includes('lightness.json'))).toBe(false);

      // Verify world.cw.json structure
      const manifest = JSON.parse(
        readFileSync(join(outDir, 'world.cw.json'), 'utf8'),
      ) as EngineWorldManifest;
      expect(manifest.formatVersion).toBe(1);
      expect(manifest.target).toBe(target);
      expect(manifest.auditSummary.solvable).toBe(true);
      expect(manifest.auditSummary.bakedRoomCount).toBe(2);

      const courtyard = manifest.rooms.find((r) => r.id === 'cloister-courtyard')!;
      const nave = manifest.rooms.find((r) => r.id === 'chapel-nave')!;
      expect(courtyard.shDegreeOut).toBe(0);
      expect(courtyard.bakedCentroidRub).toHaveLength(3);
      expect(courtyard.atmosphere?.fogDensity).toBeGreaterThan(0);
      expect(courtyard.acoustics).toBe('open-air');
      expect(nave.acoustics).toBe('stone-hall');

      // Co-registered collision GLBs for both baked rooms
      const colCy = assertValidGlb(join(outDir, courtyard.collisionGlbFile!));
      const colNodes = (colCy.nodes as Array<{ name: string }>).map((n) => n.name);
      expect(colNodes).toContain('CW_Floor_Nav');
      expect(colNodes).toContain('CW_Wall_Collider');
      expect(colNodes).toContain('CW_Spawn');
      assertValidGlb(join(outDir, nave.collisionGlbFile!));

      const importMd = readFileSync(join(outDir, 'IMPORT.md'), 'utf8');
      if (target === 'godot') {
        expect(existsSync(join(outDir, 'rooms/cloister-courtyard.ply'))).toBe(true);
        expect(existsSync(join(outDir, 'charter_collision_post_import.gd'))).toBe(true);
        expect(existsSync(join(outDir, 'CharterRoomController.gd'))).toBe(true);
        expect(zipNames).toContain('CharterRoomController.gd');
        const gd = readFileSync(join(outDir, 'charter_collision_post_import.gd'), 'utf8');
        expect(gd).toContain('EditorScenePostImport');
        expect(gd).toContain('CW_Floor_Nav');
        const ctrl = readFileSync(join(outDir, 'CharterRoomController.gd'), 'utf8');
        expect(ctrl).toContain('class_name CharterRoomController');
        expect(ctrl).toContain('extends Node3D');
        expect(ctrl).toContain('signal portal_entered');
        expect(ctrl).toContain('signal hotspot_inspected');
        expect(ctrl).toContain('world.cw.json');
        expect(ctrl).toContain('CW_Portal_');
        expect(ctrl).toContain('CW_Hotspot_');
        expect(ctrl).toContain('portal_cooldown_sec');
        expect(ctrl).toContain('KEY_E');
        expect(ctrl).not.toMatch(/GDGS|GaussianSplat|SplatNode/i);
        expect(importMd).toContain('CharterRoomController.gd');
        expect(importMd).toContain('GDGS v3.3.0');
        expect(importMd).toContain('bakedCentroidRub');
      } else if (target === 'unity') {
        const spzBytes = readFileSync(join(outDir, 'StreamingAssets/CharterWorlds/cloister-courtyard.spz'));
        expect(spzBytes[0]).toBe(0x1f);
        expect(spzBytes[1]).toBe(0x8b);
        expect(existsSync(join(outDir, 'Collisions/cloister-courtyard.collision.glb'))).toBe(true);
        expect(existsSync(join(outDir, 'Scripts/CharterRoomTriggers.cs'))).toBe(true);
        expect(zipNames).toContain('Scripts/CharterRoomTriggers.cs');
        const cs = readFileSync(join(outDir, 'Editor/CharterWorldSetup.cs'), 'utf8');
        expect(cs).toContain('#if UNITY_EDITOR');
        expect(cs).toContain('using UnityEditor;');
        expect(cs).not.toContain('GaussianSplatting');
        const triggers = readFileSync(join(outDir, 'Scripts/CharterRoomTriggers.cs'), 'utf8');
        expect(triggers).toContain('public class CharterRoomTriggers : MonoBehaviour');
        expect(triggers).toContain('using UnityEngine;');
        expect(triggers).toContain('using UnityEngine.Events;');
        expect(triggers).toContain('world.cw.json');
        expect(triggers).toContain('OnTriggerEnter');
        expect(triggers).toContain('KeyCode.E');
        expect(triggers).toContain('CW_Portal_');
        expect(triggers).toContain('CW_Hotspot_');
        expect(triggers).not.toContain('using UnityEditor');
        expect(triggers).not.toMatch(/GaussianSplatting|UnitySplats|Newtonsoft/i);
        expect(importMd).toContain('Scripts/CharterRoomTriggers.cs');
        expect(importMd).toContain('180°');
        expect(importMd).toContain('Euler(0, 0, 180)');
      } else if (target === 'ue5') {
        expect(existsSync(join(outDir, 'rooms/cloister-courtyard.ply'))).toBe(true);
        const pyPath = join(outDir, 'import_charter_world.py');
        const py = readFileSync(pyPath, 'utf8');
        expect(py).toContain('import unreal');
        expect(py).toContain('world.cw.json');
        expect(py).toContain('unreal.PlayerStart');
        expect(py).toContain('unreal.TriggerBox');
        expect(py).toContain('CW_Spawn');
        expect(py).toContain('cw:portal:');
        expect(py).toContain('cw:hotspot:');
        expect(py).not.toMatch(/BlueprintEditor|K2Node|XVERSE|Luma|Niagara3DGS/i);
        // Verify emitted Python script parses and executes against a minimal unreal stub on the real world.cw.json
        execFileSync('python', [
          '-c',
          [
            'import ast, importlib.util, json, sys, types',
            'py_path = sys.argv[1]',
            'ast.parse(open(py_path, encoding="utf-8").read())',
            'u = types.ModuleType("unreal")',
            'class Vec:',
            '  def __init__(self, x, y, z): self.x, self.y, self.z = x, y, z',
            'class Rot:',
            '  def __init__(self, p, r, y): self.p, self.r, self.y = p, r, y',
            'class BoxComp:',
            '  def __init__(self): self.extent = None',
            '  def set_box_extent(self, v): self.extent = v',
            'class Actor:',
            '  def __init__(self, cls, loc, rot): self.cls, self.loc, self.rot, self.label, self.tags, self.box = cls, loc, rot, "", [], BoxComp()',
            '  def set_actor_label(self, l): self.label = l',
            '  def get_component_by_class(self, c): return self.box',
            'spawned = []',
            'class Sub:',
            '  def get_all_level_actors(self): return []',
            '  def spawn_actor_from_class(self, cls, loc, rot): a = Actor(cls, loc, rot); spawned.append(a); return a',
            'class Tools:',
            '  def import_asset_tasks(self, tasks): pass',
            'class Task: pass',
            'u.Vector, u.Rotator, u.Name, u.BoxComponent = Vec, Rot, str, BoxComp',
            'u.PlayerStart, u.TriggerBox, u.EditorActorSubsystem = "PlayerStart", "TriggerBox", Sub',
            'u.AssetImportTask = Task',
            'u.AssetToolsHelpers = types.SimpleNamespace(get_asset_tools=lambda: Tools())',
            'u.get_editor_subsystem = lambda cls: Sub()',
            'u.log = lambda msg: None',
            'u.log_warning = lambda msg: None',
            'sys.modules["unreal"] = u',
            'spec = importlib.util.spec_from_file_location("import_charter_world", py_path)',
            'mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)',
            'mod.import_charter_world()',
            'assert any(a.cls == "PlayerStart" and "cw:spawn" in a.tags for a in spawned), spawned',
            'assert any(a.cls == "TriggerBox" and any(t.startswith("cw:portal:") for t in a.tags) for a in spawned), spawned',
            'assert any(a.cls == "TriggerBox" and any(t.startswith("cw:hotspot:") for t in a.tags) for a in spawned), spawned',
          ].join('\n'),
          pyPath,
        ]);
        expect(importMd).toContain('RDF meters');
        expect(importMd).toContain('0.02');
        expect(importMd).toContain('cw:portal:');
        expect(importMd).toContain('cw:hotspot:');
        expect(importMd).toContain('3-Step Blueprint Overlap Wiring');
      } else {
        const splatGlb = assertValidGlb(join(outDir, 'rooms/cloister-courtyard.splat.glb'));
        expect(splatGlb.extensionsUsed).toEqual(['KHR_gaussian_splatting']);
        expect(splatGlb.extensionsRequired).toBeUndefined();
        expect(importMd).toContain('Identity');
      }
    }
  });

  it('auto-computes WalkGrid on-the-fly when absent and enforces --commercial-only / --strip-nc gates', async () => {
    const base = makeTempDir('cw-7c-nc-');
    const store = new ProjectStore({ worldsDir: join(base, 'worlds') });
    store.importWorldForge({
      wfJson: JSON.parse(readFileSync(CHAPEL_FIXTURE_PATH, 'utf8')),
      targetProjectId: 'chapel-threshold',
    });

    // Upload an NC (CC-BY-NC-SA-4.0 via flashworld) splat to chapel-nave with NO pre-computed walkGrid
    const ply = generateSyntheticChapelSplatPly(42);
    await store.saveRoomSplat({
      projectId: 'chapel-threshold',
      roomId: 'chapel-nave',
      buffer: Buffer.from(ply),
      formatHint: 'ply',
      generatorId: 'flashworld',
    });

    // Without --commercial-only: auto-extracts WalkGrid and emits rooms/chapel-nave.collision.glb
    const outOk = makeTempDir('cw-7c-auto-wg-');
    const res = exportEnginePack(store, 'chapel-threshold', {
      target: 'gltf',
      outDir: outOk,
      returnZipBuffer: true,
    });
    expect(res.bakedRoomCount).toBe(1);
    expect(existsSync(join(outOk, 'rooms/chapel-nave.splat.glb'))).toBe(true);
    expect(existsSync(join(outOk, 'rooms/chapel-nave.collision.glb'))).toBe(true);

    // With --commercial-only: fails with NON_COMMERCIAL_ASSET
    expect(() =>
      exportEnginePack(store, 'chapel-threshold', {
        target: 'godot',
        commercialOnly: true,
        returnZipBuffer: true,
      }),
    ).toThrow(TarBundleError);

    // With --commercial-only --strip-nc: omits NC splat cleanly and records omittedAssets[]
    const stripped = exportEnginePack(store, 'chapel-threshold', {
      target: 'godot',
      commercialOnly: true,
      stripNc: true,
      returnZipBuffer: true,
    });
    expect(stripped.bakedRoomCount).toBe(0);
    expect(stripped.omittedAssets.length).toBeGreaterThanOrEqual(1);

    // Also exercise in-process runCli('export', 'engine', ...) across unity, godot, and ue5 with portals/hotspots
    const demoInprocDir = makeTempDir('cw-7c-demo-inproc-');
    await initCharterWorkspace({ targetDir: demoInprocDir, demo: true });
    for (const t of ['godot', 'unity', 'ue5', 'gltf'] as const) {
      const targetZip = join(makeTempDir(`cw-7c-inproc-${t}-`), `${t}.zip`);
      await runCli([
        'export',
        'engine',
        demoInprocDir,
        '--target',
        t,
        '--zip',
        targetZip,
        '--commercial-only',
      ]);
      expect(existsSync(targetZip)).toBe(true);
    }
    const cliOut = makeTempDir('cw-7c-inproc-');
    await runCli([
      'export',
      'engine',
      'chapel-threshold',
      '--target',
      'ue5',
      '--data-dir',
      base,
      '--out',
      cliOut,
    ]);
    expect(existsSync(join(cliOut, 'import_charter_world.py'))).toBe(true);
  });
});

describe('PR 7C Studio Server Read-Only engine.zip Endpoint & Zero Player Bundle Leakage', () => {
  it('serves GET /api/projects/:id/export/engine.zip?target=... strictly from RAM and rejects invalid targets with 400', async () => {
    const base = makeTempDir('cw-7c-http-');
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(base, 'worlds'),
      ledgerPath: join(base, 'ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
    });
    runningServers.push(srv);

    // Upload synthetic MIT splat to chapel-nave
    const ply = generateSyntheticChapelSplatPly(42);
    const up = await fetch(
      `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat?format=ply&generatorId=synthetic-chapel-sample`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Charter-Token': srv.csrfToken,
        },
        body: Buffer.from(ply),
      },
    );
    expect(up.status).toBe(200);

    // 1. Missing or invalid target -> 400 INVALID_ENGINE_TARGET
    const missing = await fetch(`${srv.url}/api/projects/chapel-threshold/export/engine.zip`);
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { error: string }).error).toBe('INVALID_ENGINE_TARGET');

    const bad = await fetch(
      `${srv.url}/api/projects/chapel-threshold/export/engine.zip?target=../../etc/passwd`,
    );
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toBe('INVALID_ENGINE_TARGET');

    // 2. Valid targets stream deterministic PKZIP bytes directly from RAM
    const resA = await fetch(
      `${srv.url}/api/projects/chapel-threshold/export/engine.zip?target=godot&commercialOnly=1`,
    );
    expect(resA.status).toBe(200);
    expect(resA.headers.get('content-type')).toBe('application/zip');
    expect(resA.headers.get('x-engine-target')).toBe('godot');
    expect(resA.headers.get('content-disposition')).toBe(
      'attachment; filename="chapel-threshold-godot.zip"',
    );
    const bufA = Buffer.from(await resA.arrayBuffer());
    expect(bufA[0]).toBe(0x50); // 'P'
    expect(bufA[1]).toBe(0x4b); // 'K'

    const resB = await fetch(
      `${srv.url}/api/projects/chapel-threshold/export/engine.zip?target=godot&commercialOnly=1`,
    );
    expect(resB.headers.get('x-engine-sha256')).toBe(resA.headers.get('x-engine-sha256'));

    const resGltf = await fetch(
      `${srv.url}/api/projects/chapel-threshold/export/engine.zip?target=gltf`,
    );
    expect(resGltf.status).toBe(200);
    expect(resGltf.headers.get('x-engine-target')).toBe('gltf');
    expect(Number(resGltf.headers.get('x-engine-files'))).toBe(5); // splat.glb, collision.glb, world.cw.json, IMPORT.md, rpg/content-pack.json
  });

  it('keeps splat-baker.ts, engine-exporter.ts, and KHR_gaussian_splatting strictly out of dist/player/', () => {
    const assetsDir = resolve(process.cwd(), 'dist/player/assets');
    const mainJs = readdirSync(assetsDir).find((f) => f.startsWith('index-') && f.endsWith('.js'));
    expect(mainJs).toBeDefined();
    const rawBuf = readFileSync(join(assetsDir, mainJs!));
    const builtText = rawBuf.toString('utf8');
    expect(builtText).not.toContain('bakeNormalizedSplat');
    expect(builtText).not.toContain('exportEnginePack');
    expect(builtText).not.toContain('KHR_gaussian_splatting');
    expect(builtText).not.toContain('CharterWorldSetup');
    expect(builtText).not.toContain('CharterRoomController');
    expect(builtText).not.toContain('CharterRoomTriggers');
    expect(gzipSync(rawBuf, { level: 9 }).byteLength).toBeLessThanOrEqual(30 * 1024);
  });
});
