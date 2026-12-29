// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/pr13c-soak-and-release-gate.test.ts
// Verifies scripts/run-soak-checks.mjs, pre-release-safe release.yml, daily soak.yml,
// and the zero-src-diff SemVer release invariant.

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readPackageVersion } from '../src/server/cli.js';

interface ParserBucketStats {
  payloads: number;
  rejected: number;
  unexpectedPass: number;
  untypedCrash: number;
  durationMs: number;
  maxPayloadMs: number;
  distinctCodes: number;
}

interface SoakChecksResult {
  status: string;
  ok: boolean;
  parserSoak: {
    ok: boolean;
    seed: number;
    totalPayloads: number;
    rejectedCount: number;
    unexpectedPassCount: number;
    uncaughtCrashCount: number;
    leakedProjects: number;
    totalDurationMs: number;
    maxPayloadMs: number;
    byParser: Record<string, ParserBucketStats>;
  };
  memorySoak: {
    ok: boolean;
    gcExposed: boolean;
    warmupSessions: number;
    sessionCount: number;
    deterministicStateHash: string;
    baselineHeapMiB: number;
    finalHeapMiB: number;
    heapGrowthMiB: number;
    maxHeapGrowthMiB: number;
    durationMs: number;
    checkpoints: Array<{ session: number; heapUsedMiB: number }>;
  };
}

interface SoakChecksModule {
  runAllSoakChecks(options?: {
    repoRoot?: string;
    seed?: number;
    parserIterations?: number;
    sessions?: number;
    warmupSessions?: number;
    maxHeapGrowthMiB?: number;
    requireGc?: boolean;
  }): Promise<SoakChecksResult>;
}

const REPO_ROOT = resolve(process.cwd());
const SOAK_SCRIPT_URL = pathToFileURL(resolve(REPO_ROOT, 'scripts/run-soak-checks.mjs')).href;

function extractYamlRunBlocks(yamlText: string): string[] {
  const lines = yamlText.split(/\r?\n/);
  const blocks: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const inlineMatch = /^(\s*)run:\s*(.+)$/.exec(line);
    if (!inlineMatch) continue;
    const indent = (inlineMatch[1] ?? '').length;
    const rhs = (inlineMatch[2] ?? '').trim();
    if (rhs === '|' || rhs === '|-' || rhs === '>' || rhs === '>-') {
      const body: string[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j] ?? '';
        if (next.trim() === '') {
          body.push('');
          continue;
        }
        const nextIndent = next.length - next.trimStart().length;
        if (nextIndent <= indent) break;
        body.push(next);
        i = j;
      }
      blocks.push(body.join('\n'));
    } else {
      blocks.push(rhs);
    }
  }
  return blocks;
}

function walkSourceFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(full, acc);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      acc.push(full);
    }
  }
  return acc;
}

describe('PR 13C — Soak Harness, Pre-Release release.yml, Daily soak.yml & Zero-src-Diff RC Gate', () => {
  it('executes scripts/run-soak-checks.mjs across all 10 adversarial parsers and sequential CharterRpgSession lifecycles', async () => {
    const mod = (await import(SOAK_SCRIPT_URL)) as SoakChecksModule;
    const res = await mod.runAllSoakChecks({
      repoRoot: REPO_ROOT,
      seed: 20261213,
      parserIterations: 100,
      sessions: 15,
      warmupSessions: 2,
      maxHeapGrowthMiB: 32,
      requireGc: false,
    });

    expect(
      res.ok,
      `parserOk=${String(res.parserSoak.ok)} memOk=${String(res.memorySoak.ok)} heapGrowthMiB=${String(res.memorySoak.heapGrowthMiB)}`,
    ).toBe(true);
    expect(res.status).toBe('SOAK_CHECKS_OK');

    // Adversarial parser DoS checks across all 10 parser buckets
    expect(res.parserSoak.ok).toBe(true);
    expect(res.parserSoak.totalPayloads).toBe(100);
    expect(res.parserSoak.rejectedCount).toBe(100);
    expect(res.parserSoak.unexpectedPassCount).toBe(0);
    expect(res.parserSoak.uncaughtCrashCount).toBe(0);
    expect(res.parserSoak.leakedProjects).toBe(0);
    expect(Object.keys(res.parserSoak.byParser).sort()).toEqual([
      'decodeClipboardSaveCode',
      'encodeAnchorJpeg',
      'encodeStandeeSpriteWebp',
      'importProjectBundle',
      'ingestSplatStreamAndHeader',
      'inspectAndDecodeSplatBytes',
      'inspectVoiceAudioBytes',
      'parseAndValidateRpgSnapshot',
      'parseColmapPoseAndModel',
      'parseStageRelayFrame',
    ]);
    for (const bucket of Object.values(res.parserSoak.byParser)) {
      expect(bucket.rejected).toBe(bucket.payloads);
      expect(bucket.unexpectedPass).toBe(0);
      expect(bucket.untypedCrash).toBe(0);
    }

    // Sequential CharterRpgSession memory & determinism checks
    expect(res.memorySoak.ok).toBe(true);
    expect(res.memorySoak.sessionCount).toBe(15);
    expect(res.memorySoak.deterministicStateHash).toMatch(/^[0-9a-f]{32}$/);
    expect(res.memorySoak.heapGrowthMiB).toBeLessThan(32);
  });

  it('enforces SHA-pinned actions, zero inline ${{ }} in run: blocks, and SemVer pre-release routing in release.yml & soak.yml', () => {
    const releaseYml = readFileSync(resolve(REPO_ROOT, '.github/workflows/release.yml'), 'utf8').replace(/\r\n/g, '\n');
    const soakYml = readFileSync(resolve(REPO_ROOT, '.github/workflows/soak.yml'), 'utf8').replace(/\r\n/g, '\n');

    for (const [label, yml] of [
      ['release.yml', releaseYml],
      ['soak.yml', soakYml],
    ] as const) {
      expect(yml, `${label} must set top-level permissions: {}`).toMatch(/^permissions:\s*\{\}/m);

      // Every uses: reference must be pinned to a 40-hex commit SHA
      const usesLines = [...yml.matchAll(/^\s*uses:\s*([^\s#]+)/gm)].map((m) => m[1]);
      expect(usesLines.length, `${label} must have pinned actions`).toBeGreaterThanOrEqual(2);
      for (const ref of usesLines) {
        expect(ref, `${label} action "${ref}" must be 40-hex SHA-pinned`).toMatch(/@[0-9a-f]{40}$/);
      }

      // Zero inline GitHub expression interpolation inside run: shell scripts (CodeQL actions hygiene)
      const runBlocks = extractYamlRunBlocks(yml);
      expect(runBlocks.length).toBeGreaterThan(0);
      for (const block of runBlocks) {
        expect(block, `${label} run: block must pass expressions via env:, never inline \${{ }}`).not.toContain('${{');
      }
    }

    // release.yml SemVer pre-release routing + isolated tarball OIDC publish + verify:docs
    expect(releaseYml).toContain('npm run verify:docs');
    expect(releaseYml).toContain('npm publish "./${TARBALL}" --provenance --access public --tag next');
    expect(releaseYml).toContain('npm publish "./${TARBALL}" --provenance --access public\n');
    expect(releaseYml).toContain('--prerelease');
    expect(releaseYml).toContain('gh release edit "${RELEASE_TAG}" --draft=false --prerelease=true');
    expect(releaseYml).toContain('gh release edit "${RELEASE_TAG}" --draft=false --latest');

    // soak.yml schedule, 600-run fuzzing, --expose-gc soak, 3 browsers, npm clean-room, and live Pages 200 checks
    expect(soakYml).toContain("cron: '17 7 * * *'");
    expect(soakYml).toContain("default: 'next'");
    expect(soakYml).toContain("CHARTER_FUZZ_RUNS: '600'");
    expect(soakYml).toContain('node --expose-gc scripts/run-soak-checks.mjs');
    expect(soakYml).toContain('node scripts/verify-reproducible-build.mjs');
    expect(soakYml).toContain('npm run verify:docs');
    expect(soakYml).toContain('browser: chromium');
    expect(soakYml).toContain('browser: firefox');
    expect(soakYml).toContain('browser: webkit');
    expect(soakYml).toContain('os: macos-15');
    expect(soakYml).toContain('/tmp/cw-soak-npm');
    expect(soakYml).toContain('https://charter-worlds.github.io/charter-worlds/demo/');
  });

  it('keeps src/ free of -rc prerelease branches and reads CLI version dynamically from package.json', () => {
    const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8')) as {
      version: string;
    };
    expect(readPackageVersion()).toBe(pkg.version);

    const srcFiles = walkSourceFiles(resolve(REPO_ROOT, 'src'));
    expect(srcFiles.length).toBeGreaterThan(20);
    for (const file of srcFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content, `${file} must not branch on -rc prerelease strings`).not.toMatch(/-rc\.\d+/i);
    }
  });
});
