// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/export-preflight-and-manifest.test.ts
// Regression tests for fail-closed export preflight gating (MISSING_ASSET, UNSOLVABLE_WORLD),
// --allow-unsolvable / allowUnsolvable=1 overrides, pre-audit WalkGrid hydration in engine export,
// and complete world.cw.json serialization (propMachine.transitions + unbaked room interactions).

import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  exportEnginePack,
  type EngineWorldManifest,
} from '../src/server/engine-exporter.js';
import { exportStaticPlayer } from '../src/server/player-exporter.js';
import { DEMO_PROJECT_ID, initCharterWorkspace } from '../src/server/project-init.js';
import { ProjectStore } from '../src/server/project-store.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import {
  TarBundleError,
  exportProjectBundle,
  verifyAndDecodeProjectBundle,
} from '../src/server/tar-bundle.js';
import { createStarterTownProject } from '../src/shared/schema.js';
import { generateSyntheticChapelSplatPly } from '../src/shared/splat-codec.js';

const CLI_DIST_PATH = resolve(process.cwd(), 'dist/server/cli.js');
const PLAYER_DIST_DIR = resolve(process.cwd(), 'dist/player');
const tempDirs: string[] = [];
const runningServers: StudioServerInstance[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runBuiltCli(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [CLI_DIST_PATH, ...args], {
    encoding: 'utf8',
  });
  return {
    status: res.status,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

afterEach(async () => {
  while (runningServers.length > 0) {
    await runningServers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Fail-closed export preflight gate & complete world.cw.json manifest', () => {
  it('fails closed with MISSING_ASSET (exit 1, no output archive) when a referenced splat, anchor, sprite, or voice file is missing on disk', async () => {
    const cases: Array<{ label: string; deleteRelPath: (projectDir: string) => string }> = [
      {
        label: 'splat',
        deleteRelPath: (dir) => join(dir, 'splats', 'cloister-courtyard.spz'),
      },
      {
        label: 'anchor',
        deleteRelPath: (dir) => join(dir, 'anchors', 'crypt-threshold.jpg'),
      },
      {
        label: 'sprite',
        deleteRelPath: (dir) => {
          const proj = JSON.parse(readFileSync(join(dir, 'project.charter.json'), 'utf8')) as {
            rooms: Array<{
              neural: {
                bakedSplat?: {
                  occupantAnchors?: Record<string, { standeeVisual?: { relativePath: string } }>;
                };
              };
            }>;
          };
          for (const room of proj.rooms) {
            for (const occ of Object.values(room.neural.bakedSplat?.occupantAnchors ?? {})) {
              if (occ.standeeVisual?.relativePath) {
                return join(dir, occ.standeeVisual.relativePath);
              }
            }
          }
          throw new Error('Expected at least one occupant sprite in living demo');
        },
      },
      {
        label: 'voice',
        deleteRelPath: (dir) => {
          const projPath = join(dir, 'project.charter.json');
          const proj = JSON.parse(readFileSync(projPath, 'utf8')) as {
            rpg?: { voiceStems?: Array<Record<string, unknown>> };
          };
          proj.rpg = proj.rpg ?? {};
          proj.rpg.voiceStems = [
            ...(proj.rpg.voiceStems ?? []),
            {
              id: 'missing-cue',
              contentKeySha256: 'b'.repeat(64),
              relativePath: 'voices/missing-cue.wav',
              voiceId: 'af_heart',
              speed: 1,
              mimeType: 'audio/wav',
              byteLength: 1024,
              sha256: 'a'.repeat(64),
              captionText: 'Missing voice cue.',
              provenance: {
                license: 'Apache-2.0',
                commercialUseAllowed: true,
              },
            },
          ];
          writeFileSync(projPath, JSON.stringify(proj, null, 2) + '\n', 'utf8');
          return join(dir, 'voices', 'missing-cue.wav');
        },
      },
    ];

    const templateWs = makeTempDir('cw-missing-template-');
    await initCharterWorkspace({ targetDir: templateWs, demo: true, living: true });

    for (const tc of cases) {
      const wsDir = makeTempDir(`cw-missing-${tc.label}-`);
      cpSync(templateWs, wsDir, { recursive: true });
      const projectDir = join(wsDir, 'worlds', DEMO_PROJECT_ID);
      const targetFile = tc.deleteRelPath(projectDir);
      if (existsSync(targetFile)) {
        unlinkSync(targetFile);
      }

      const outRoot = makeTempDir(`cw-missing-out-${tc.label}-`);
      const bundleOut = join(outRoot, 'out.cwbundle.tgz');
      const playerZip = join(outRoot, 'player.zip');
      const engineZip = join(outRoot, 'engine.zip');

      // Even with --allow-unsolvable, MISSING_ASSET must fail closed and write no archive
      const bundleRes = runBuiltCli([
        'bundle',
        'export',
        DEMO_PROJECT_ID,
        '--data-dir',
        wsDir,
        '--out',
        bundleOut,
        '--allow-unsolvable',
      ]);
      expect(bundleRes.status, `${tc.label}: bundle export`).toBe(1);
      expect(bundleRes.stderr).toContain('MISSING_ASSET');
      expect(existsSync(bundleOut)).toBe(false);

      const playerRes = runBuiltCli([
        'export',
        'player',
        wsDir,
        '--zip',
        playerZip,
        '--allow-unsolvable',
      ]);
      expect(playerRes.status, `${tc.label}: export player`).toBe(1);
      expect(playerRes.stderr).toContain('MISSING_ASSET');
      expect(existsSync(playerZip)).toBe(false);

      const engineRes = runBuiltCli([
        'export',
        'engine',
        wsDir,
        '--target',
        'godot',
        '--zip',
        engineZip,
        '--allow-unsolvable',
      ]);
      expect(engineRes.status, `${tc.label}: export engine`).toBe(1);
      expect(engineRes.stderr).toContain('MISSING_ASSET');
      expect(existsSync(engineZip)).toBe(false);
    }
  }, 30_000);

  it('fails closed with UNSOLVABLE_WORLD on unsettable requiresFlag and --strip-nc soft-lock, and succeeds with --allow-unsolvable recording solvable: false', async () => {
    // 1. Unsettable requiresFlag soft-lock
    const wsDir = makeTempDir('cw-unsolvable-flag-');
    await initCharterWorkspace({ targetDir: wsDir, demo: true, living: true });
    const store = new ProjectStore({ worldsDir: join(wsDir, 'worlds') });
    const project = store.getProject(DEMO_PROJECT_ID)!;
    project.exits[0]!.requiresFlag = 'impossible_never_set_flag';
    store.saveProject(project);

    const outRoot = makeTempDir('cw-unsolvable-out-');
    const bundleOut = join(outRoot, 'softlocked.cwbundle.tgz');
    const playerDir = join(outRoot, 'player');
    const engineDir = join(outRoot, 'engine');

    // All three fail closed with exit 1 and UNSOLVABLE_WORLD
    const bFail = runBuiltCli([
      'bundle',
      'export',
      DEMO_PROJECT_ID,
      '--data-dir',
      wsDir,
      '--out',
      bundleOut,
    ]);
    expect(bFail.status).toBe(1);
    expect(bFail.stderr).toContain('UNSOLVABLE_WORLD');
    expect(existsSync(bundleOut)).toBe(false);

    const pFail = runBuiltCli(['export', 'player', wsDir, '--out', playerDir]);
    expect(pFail.status).toBe(1);
    expect(pFail.stderr).toContain('UNSOLVABLE_WORLD');
    expect(existsSync(playerDir)).toBe(false);

    const eFail = runBuiltCli([
      'export',
      'engine',
      wsDir,
      '--target',
      'gltf',
      '--out',
      engineDir,
    ]);
    expect(eFail.status).toBe(1);
    expect(eFail.stderr).toContain('UNSOLVABLE_WORLD');
    expect(existsSync(engineDir)).toBe(false);

    // Re-running all three with --allow-unsolvable exits 0 and records solvable: false in manifest
    const bOk = runBuiltCli([
      'bundle',
      'export',
      DEMO_PROJECT_ID,
      '--data-dir',
      wsDir,
      '--out',
      bundleOut,
      '--allow-unsolvable',
    ]);
    expect(bOk.status).toBe(0);
    const decodedBundle = verifyAndDecodeProjectBundle(readFileSync(bundleOut));
    expect(decodedBundle.manifest.auditSummary?.solvable).toBe(false);
    expect(decodedBundle.manifest.auditSummary?.errorCount).toBeGreaterThan(0);

    const pOk = runBuiltCli([
      'export',
      'player',
      wsDir,
      '--out',
      playerDir,
      '--allow-unsolvable',
    ]);
    expect(pOk.status).toBe(0);
    const playerManifest = JSON.parse(
      readFileSync(join(playerDir, 'bundle-manifest.json'), 'utf8'),
    ) as { auditSummary?: { solvable: boolean; errorCount: number } };
    expect(playerManifest.auditSummary?.solvable).toBe(false);
    expect(playerManifest.auditSummary?.errorCount).toBeGreaterThan(0);

    const eOk = runBuiltCli([
      'export',
      'engine',
      wsDir,
      '--target',
      'gltf',
      '--out',
      engineDir,
      '--allow-unsolvable',
    ]);
    expect(eOk.status).toBe(0);
    const engineManifest = JSON.parse(
      readFileSync(join(engineDir, 'world.cw.json'), 'utf8'),
    ) as EngineWorldManifest;
    expect(engineManifest.auditSummary.solvable).toBe(false);
    expect(engineManifest.auditSummary.errorCount).toBeGreaterThan(0);

    // 2. Stripping a required non-commercial splat via --commercial-only --strip-nc causes UNSOLVABLE_WORLD
    const ncDir = makeTempDir('cw-strip-nc-softlock-');
    await initCharterWorkspace({ targetDir: ncDir, demo: true, living: true });
    const ncStore = new ProjectStore({ worldsDir: join(ncDir, 'worlds') });
    const ncProj = ncStore.getProject(DEMO_PROJECT_ID)!;
    const courtyard = ncProj.rooms.find((r) => r.id === 'cloister-courtyard')!;
    // Mark courtyard splat (which holds the propMachine producing progression flags/items) as CC-BY-NC-SA-4.0
    courtyard.neural.bakedSplat!.provenance.license = 'CC-BY-NC-SA-4.0';
    courtyard.neural.bakedSplat!.provenance.commercialUseAllowed = false;
    ncStore.saveProject(ncProj);

    const ncOutRoot = makeTempDir('cw-strip-nc-out-');
    const ncBundleRes = runBuiltCli([
      'bundle',
      'export',
      DEMO_PROJECT_ID,
      '--data-dir',
      ncDir,
      '--out',
      join(ncOutRoot, 'nc.cwbundle.tgz'),
      '--commercial-only',
      '--strip-nc',
    ]);
    expect(ncBundleRes.status).toBe(1);
    expect(ncBundleRes.stderr).toContain('UNSOLVABLE_WORLD');

    const ncPlayerRes = runBuiltCli([
      'export',
      'player',
      ncDir,
      '--out',
      join(ncOutRoot, 'nc-player'),
      '--commercial-only',
      '--strip-nc',
    ]);
    expect(ncPlayerRes.status).toBe(1);
    expect(ncPlayerRes.stderr).toContain('UNSOLVABLE_WORLD');

    const ncEngineRes = runBuiltCli([
      'export',
      'engine',
      ncDir,
      '--target',
      'godot',
      '--out',
      join(ncOutRoot, 'nc-engine'),
      '--commercial-only',
      '--strip-nc',
    ]);
    expect(ncEngineRes.status).toBe(1);
    expect(ncEngineRes.stderr).toContain('UNSOLVABLE_WORLD');
  }, 30_000);

  it('auto-extracts missing or stale WalkGrid before running auditTownReachability in exportEnginePack', async () => {
    const base = makeTempDir('cw-stale-wg-');
    const store = new ProjectStore({ worldsDir: join(base, 'worlds') });
    const town = createStarterTownProject('WalkGrid Gate Abbey', 'gothic');
    const room = town.rooms[0]!;
    store.saveProject(town);

    const ply = generateSyntheticChapelSplatPly(42);
    await store.saveRoomSplat({
      projectId: town.id,
      roomId: room.id,
      buffer: Buffer.from(ply),
      formatHint: 'ply',
      generatorId: 'synthetic-chapel-sample',
    });

    // Attach a stale walkGrid hash (and verify missing walkGrid too) so exportEnginePack must extract before auditing
    const saved = store.getProject(town.id)!;
    const splat = saved.rooms[0]!.neural.bakedSplat!;
    delete splat.walkGrid;
    // Place a solid occupant directly on the spawn point with a huge radius to test WalkGrid collision auditing,
    // or verify normal walkable extraction succeeds with fresh collision GLB + solvable audit.
    store.saveProject(saved);

    const outDir = makeTempDir('cw-stale-wg-out-');
    const res = exportEnginePack(store, town.id, {
      target: 'gltf',
      outDir,
    });
    expect(res.manifest.auditSummary.solvable).toBe(true);
    expect(existsSync(join(outDir, `rooms/${room.id}.collision.glb`))).toBe(true);

    // Now set a stale sourceTransformHash on walkGrid and confirm re-extraction runs cleanly
    const saved2 = store.getProject(town.id)!;
    saved2.rooms[0]!.neural.bakedSplat!.walkGrid = {
      version: 1,
      cellSizeMeters: 0.25,
      width: 2,
      height: 2,
      originX: -2,
      originY: 0,
      originZ: -2,
      heightStepMeters: 0.05,
      rleBase64: Buffer.from([0, 0, 0, 0]).toString('base64'),
      sourceTransformHash: 'stale-hash-mismatch',
      reachableCellCount: 0,
    };
    store.saveProject(saved2);

    const res2 = exportEnginePack(store, town.id, {
      target: 'gltf',
      returnZipBuffer: true,
    });
    expect(res2.manifest.auditSummary.solvable).toBe(true);
    expect(res2.bakedRoomCount).toBe(1);
  });

  it('serializes propMachine.transitions and preserves unbaked room interactables and occupants in world.cw.json', async () => {
    const wsDir = makeTempDir('cw-manifest-complete-');
    await initCharterWorkspace({ targetDir: wsDir, demo: true, living: true });
    const store = new ProjectStore({ worldsDir: join(wsDir, 'worlds') });

    // Strip bakedSplat on crypt-threshold and add an occupant to verify unbaked rooms preserve interactables and occupants
    const proj = store.getProject(DEMO_PROJECT_ID)!;
    const crypt = proj.rooms.find((r) => r.id === 'crypt-threshold')!;
    expect(crypt.neural.bakedSplat).toBeDefined();
    delete crypt.neural.bakedSplat;
    crypt.occupants.push({
      id: 'crypt-echo',
      name: 'Crypt Echo',
      role: 'npc',
      appearancePrompt: 'faint lantern-lit silhouette beside the reliquary',
      waitForTrigger: false,
      faction: 'cloister-wardens',
    });
    store.saveProject(proj);

    const outDir = makeTempDir('cw-manifest-out-');
    const exported = exportEnginePack(store, DEMO_PROJECT_ID, {
      target: 'godot',
      outDir,
    });
    const manifest = JSON.parse(
      readFileSync(join(outDir, 'world.cw.json'), 'utf8'),
    ) as EngineWorldManifest;
    expect(exported.manifest.auditSummary.solvable).toBe(true);

    // Every propMachine hotspot in the living demo must include its transitions array
    const propHotspots = manifest.rooms.flatMap((r) =>
      r.hotspots.filter((h) => Boolean(h.propMachine)),
    );
    expect(propHotspots.length).toBeGreaterThanOrEqual(3);
    for (const hs of propHotspots) {
      expect(Array.isArray(hs.propMachine!.transitions)).toBe(true);
      expect(hs.propMachine!.transitions.length).toBeGreaterThan(0);
      for (const tr of hs.propMachine!.transitions) {
        expect(tr.id).toBeTruthy();
        expect(tr.fromState).toBeTruthy();
        expect(tr.toState).toBeTruthy();
      }
    }

    // Unbaked room crypt-threshold must include its interactable metadata and occupant metadata alongside exits
    const manifestCrypt = manifest.rooms.find((r) => r.id === 'crypt-threshold')!;
    expect(manifestCrypt).toBeDefined();
    expect(manifestCrypt.splatFile).toBeUndefined();
    expect(manifestCrypt.exits.length).toBeGreaterThan(0);

    const reliquary = manifestCrypt.hotspots.find((h) => h.interactableId === 'sealed-reliquary');
    expect(reliquary).toBeDefined();
    expect(reliquary!.name).toBe('Sealed Reliquary');
    expect(reliquary!.setsFlag).toBe('reliquary_noted');
    expect(reliquary!.inspectText).toContain('reliquary');

    const echo = manifestCrypt.occupants.find((o) => o.occupantId === 'crypt-echo');
    expect(echo).toBeDefined();
    expect(echo!.name).toBe('Crypt Echo');
    expect(echo!.role).toBe('npc');
    expect(echo!.faction).toBe('cloister-wardens');
  });

  it('returns HTTP 422 on Studio export routes when preflight fails and succeeds with allowUnsolvable=1', async () => {
    const wsDir = makeTempDir('cw-studio-422-');
    await initCharterWorkspace({ targetDir: wsDir, demo: true, living: true });
    const worldsDir = join(wsDir, 'worlds');
    const store = new ProjectStore({ worldsDir });

    // Make project unsolvable via unsettable requiresFlag
    const proj = store.getProject(DEMO_PROJECT_ID)!;
    proj.exits[0]!.requiresFlag = 'never_set_http_flag';
    store.saveProject(proj);

    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir,
      ledgerPath: join(wsDir, 'ledger.json'),
      staticPlayerDir: PLAYER_DIST_DIR,
    });
    runningServers.push(srv);

    // All three HTTP export routes return 422 UNSOLVABLE_WORLD by default
    const routes = [
      `/api/projects/${DEMO_PROJECT_ID}/bundle`,
      `/api/projects/${DEMO_PROJECT_ID}/export/player.zip`,
      `/api/projects/${DEMO_PROJECT_ID}/export/engine.zip?target=gltf`,
    ];

    for (const route of routes) {
      const resp = await fetch(`${srv.url}${route}`);
      expect(resp.status, route).toBe(422);
      const body = (await resp.json()) as {
        error: string;
        message: string;
        auditFindings?: Array<{ code: string }>;
      };
      expect(body.error).toBe('UNSOLVABLE_WORLD');
      expect(body.message).toContain('allowUnsolvable=1');
      expect(body.auditFindings?.length).toBeGreaterThan(0);

      // Retrying with allowUnsolvable=1 succeeds with HTTP 200
      const sep = route.includes('?') ? '&' : '?';
      const okResp = await fetch(`${srv.url}${route}${sep}allowUnsolvable=1`);
      expect(okResp.status, `${route} with allowUnsolvable=1`).toBe(200);
    }

    // Deleting a referenced anchor causes HTTP 422 MISSING_ASSET even with allowUnsolvable=1
    unlinkSync(join(worldsDir, DEMO_PROJECT_ID, 'anchors', 'crypt-threshold.jpg'));
    for (const route of routes) {
      const sep = route.includes('?') ? '&' : '?';
      const resp = await fetch(`${srv.url}${route}${sep}allowUnsolvable=1`);
      expect(resp.status, `${route} missing asset`).toBe(422);
      const body = (await resp.json()) as {
        error: string;
        message: string;
        offendingAssets?: Array<{ path: string }>;
      };
      expect(body.error).toBe('MISSING_ASSET');
      expect(body.offendingAssets?.some((a) => a.path === 'anchors/crypt-threshold.jpg')).toBe(
        true,
      );
    }
  });

  it('preserves byte-identical deterministic exports across bundle, player, and engine pipelines', async () => {
    const wsDir = makeTempDir('cw-det-exports-');
    await initCharterWorkspace({ targetDir: wsDir, demo: true, living: true });
    const store = new ProjectStore({ worldsDir: join(wsDir, 'worlds') });
    const fixedTime = '2026-12-10T00:00:00.000Z';

    const b1 = exportProjectBundle(store, DEMO_PROJECT_ID, { exportedAt: fixedTime });
    const b2 = exportProjectBundle(store, DEMO_PROJECT_ID, { exportedAt: fixedTime });
    expect(b1.tgzBuffer.equals(b2.tgzBuffer)).toBe(true);
    expect(b1.manifest.auditSummary?.solvable).toBe(true);

    const p1 = exportStaticPlayer(store, DEMO_PROJECT_ID, {
      returnZipBuffer: true,
      exportedAt: fixedTime,
      playerDistDir: PLAYER_DIST_DIR,
    });
    const p2 = exportStaticPlayer(store, DEMO_PROJECT_ID, {
      returnZipBuffer: true,
      exportedAt: fixedTime,
      playerDistDir: PLAYER_DIST_DIR,
    });
    expect(p1.zipBuffer!.equals(p2.zipBuffer!)).toBe(true);
    expect(p1.manifest.auditSummary?.solvable).toBe(true);

    const e1 = exportEnginePack(store, DEMO_PROJECT_ID, {
      target: 'godot',
      returnZipBuffer: true,
      exportedAt: fixedTime,
    });
    const e2 = exportEnginePack(store, DEMO_PROJECT_ID, {
      target: 'godot',
      returnZipBuffer: true,
      exportedAt: fixedTime,
    });
    expect(e1.zipBuffer!.equals(e2.zipBuffer!)).toBe(true);

    // Also verify TarBundleError is thrown directly on missing asset
    unlinkSync(join(wsDir, 'worlds', DEMO_PROJECT_ID, 'anchors', 'crypt-threshold.jpg'));
    expect(() => exportProjectBundle(store, DEMO_PROJECT_ID)).toThrow(TarBundleError);
  });
});
