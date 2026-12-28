// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/e2e/cli-engine-exports.spec.ts
// CLI init --demo pure walkthrough export checks + Phase 7C 4-target Multi-Engine Pack smoke.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from './fixtures.js';
import { CLI_PATH, REPO_ROOT } from './helpers.js';

test.describe('CLI demo player and multi-engine pack exports', () => {
  test('init --demo exports pure walkthrough without rpg-engine and embeds WalkGrids + atmosphere', () => {
    const demoInitDir = mkdtempSync(join(tmpdir(), 'charter-e2e-cli-demo-init-'));
    const exportedDemoDir = mkdtempSync(join(tmpdir(), 'charter-e2e-cli-demo-out-'));
    try {
      const cliInitRaw = execFileSync(
        process.execPath,
        [CLI_PATH, 'init', demoInitDir, '--demo', '--force'],
        { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const cliInitReceipt = JSON.parse(cliInitRaw) as {
        action: string;
        projectId: string;
        solvable: boolean;
      };
      assert.equal(cliInitReceipt.action, 'init');
      assert.equal(cliInitReceipt.projectId, 'cloister-chapel-demo');
      assert.equal(cliInitReceipt.solvable, true);

      const cliDemoExportRaw = execFileSync(
        process.execPath,
        [
          CLI_PATH,
          'export',
          'player',
          'cloister-chapel-demo',
          '--data-dir',
          demoInitDir,
          '--out',
          exportedDemoDir,
          '--commercial-only',
        ],
        { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const cliDemoExportReceipt = JSON.parse(cliDemoExportRaw) as {
        action: string;
        commercialOnly: boolean;
        omittedAssets: unknown[];
      };
      assert.equal(cliDemoExportReceipt.action, 'export-player');
      assert.equal(cliDemoExportReceipt.commercialOnly, true);
      assert.deepEqual(cliDemoExportReceipt.omittedAssets, []);

      // Pure walkthrough export MUST omit assets/rpg-engine-*.js & rpg/ completely
      const pureDemoAssets = readdirSync(join(exportedDemoDir, 'assets'));
      assert.equal(
        pureDemoAssets.some((f) => f.startsWith('rpg-engine-')),
        false,
        'Pure walkthrough export must omit assets/rpg-engine-*.js',
      );
      assert.equal(
        existsSync(join(exportedDemoDir, 'rpg')),
        false,
        'Pure walkthrough export must omit rpg/ directory',
      );

      // Verify init --demo exported WalkGrids + atmosphere into project.charter.json
      const exportedDemoProject = JSON.parse(
        readFileSync(join(exportedDemoDir, 'project.charter.json'), 'utf8'),
      ) as {
        rooms: Array<{
          id: string;
          neural: {
            bakedSplat?: {
              walkGrid?: { reachableCellCount: number };
              atmosphere?: { fogDensity: number };
            };
          };
        }>;
      };
      for (const rid of ['cloister-courtyard', 'chapel-nave']) {
        const rm = exportedDemoProject.rooms.find((r) => r.id === rid);
        assert.ok(
          (rm?.neural.bakedSplat?.walkGrid?.reachableCellCount ?? 0) > 100,
          `Expected demo room ${rid} to embed WalkGrid with >100 reachable cells`,
        );
        assert.ok(
          (rm?.neural.bakedSplat?.atmosphere?.fogDensity ?? 0) > 0,
          `Expected demo room ${rid} to embed subtle atmospheric depth fog`,
        );
      }
    } finally {
      rmSync(demoInitDir, { recursive: true, force: true });
      rmSync(exportedDemoDir, { recursive: true, force: true });
    }
  });

  test('Phase 7C built-CLI Multi-Engine Pack smoke across godot, unity, ue5, gltf', ({
    browserEngine,
  }) => {
    test.skip(
      browserEngine !== 'chromium',
      'Multi-engine CLI pack smoke runs on Chromium project to keep Firefox/WebKit CI fast',
    );
    const demoInitDir = mkdtempSync(join(tmpdir(), 'charter-e2e-engine-init-'));
    const enginePacksRoot = mkdtempSync(join(tmpdir(), 'charter-e2e-engine-packs-'));
    try {
      execFileSync(process.execPath, [CLI_PATH, 'init', demoInitDir, '--demo', '--force'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const phase7EngineTargets: Array<'godot' | 'unity' | 'ue5' | 'gltf'> = [
        'godot',
        'unity',
        'ue5',
        'gltf',
      ];
      for (const target of phase7EngineTargets) {
        const targetDir = join(enginePacksRoot, target);
        const rawReceipt = execFileSync(
          process.execPath,
          [
            CLI_PATH,
            'export',
            'engine',
            'cloister-chapel-demo',
            '--data-dir',
            demoInitDir,
            '--target',
            target,
            '--out',
            targetDir,
            '--commercial-only',
          ],
          { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
        );
        const parsedReceipt = JSON.parse(rawReceipt) as {
          action: string;
          target: string;
          bakedRoomCount: number;
        };
        assert.equal(parsedReceipt.action, 'export-engine');
        assert.equal(parsedReceipt.target, target);
        assert.equal(parsedReceipt.bakedRoomCount, 2);

        const cwManifest = JSON.parse(readFileSync(join(targetDir, 'world.cw.json'), 'utf8')) as {
          formatVersion: number;
          rooms: Array<{
            id: string;
            splatFile?: string;
            collisionGlbFile?: string;
            shDegreeOut?: number;
            bakedCentroidRub?: number[];
          }>;
        };
        assert.equal(cwManifest.formatVersion, 1);
        assert.equal(
          existsSync(join(targetDir, 'lightness.json')),
          false,
          'lightness.json must not exist',
        );
        assert.equal(existsSync(join(targetDir, 'IMPORT.md')), true, `Missing IMPORT.md for ${target}`);

        const cyRoom = cwManifest.rooms.find((r) => r.id === 'cloister-courtyard');
        assert.ok(cyRoom?.collisionGlbFile && cyRoom?.splatFile);
        assert.equal(cyRoom.shDegreeOut, 0);
        assert.equal(cyRoom.bakedCentroidRub?.length, 3);

        const colBytes = readFileSync(join(targetDir, cyRoom.collisionGlbFile));
        assert.equal(
          new DataView(colBytes.buffer, colBytes.byteOffset, colBytes.byteLength).getUint32(0, true),
          0x46546c67,
          `Expected binary glTF 2.0 magic on ${target} collision.glb`,
        );
        if (target === 'godot') {
          assert.equal(existsSync(join(targetDir, 'charter_collision_post_import.gd')), true);
          assert.equal(existsSync(join(targetDir, 'CharterRoomController.gd')), true);
        } else if (target === 'unity') {
          assert.equal(existsSync(join(targetDir, 'Editor/CharterWorldSetup.cs')), true);
          assert.equal(existsSync(join(targetDir, 'Scripts/CharterRoomTriggers.cs')), true);
        } else if (target === 'ue5') {
          assert.equal(existsSync(join(targetDir, 'import_charter_world.py')), true);
          const uePy = readFileSync(join(targetDir, 'import_charter_world.py'), 'utf8');
          assert.ok(uePy.includes('cw:portal:') && uePy.includes('cw:hotspot:'));
        } else {
          const splatGlb = readFileSync(join(targetDir, cyRoom.splatFile));
          const glbView = new DataView(splatGlb.buffer, splatGlb.byteOffset, splatGlb.byteLength);
          assert.equal(glbView.getUint32(0, true), 0x46546c67, 'Expected glTF magic on .splat.glb');
          const jsonLen = glbView.getUint32(12, true);
          const glbJson = splatGlb.subarray(20, 20 + jsonLen).toString('utf8');
          assert.ok(
            glbJson.includes('KHR_gaussian_splatting'),
            'Expected KHR_gaussian_splatting in .splat.glb',
          );
        }
      }
    } finally {
      rmSync(demoInitDir, { recursive: true, force: true });
      rmSync(enginePacksRoot, { recursive: true, force: true });
    }
  });
});
