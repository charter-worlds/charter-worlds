// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/pr13b-site-docs-gate.test.ts
// Real-boundary positive & negative tests for scripts/verify-site-docs.mjs anti-drift gate.

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

interface VerifySiteDocsStats {
  htmlFilesChecked: number;
  internalLinksChecked: number;
  fragmentAnchorsChecked: number;
  handbookPages: number;
  sidebarSlugs: number;
  cliSubcommandsChecked: number;
  cliFlagsChecked: number;
  auditCodesVerified: number;
  glbExtraKeysChecked: number;
  worldManifestKeysChecked: number;
  jsonFencesValidated: number;
  benchModelsChecked: number;
  releaseDocsChecked: number;
  readmeTranslationsChecked: number;
}

interface VerifySiteDocsModule {
  extractCanonicalTownAuditCodes(src: string): string[];
  extractSidebarSlugs(src: string): string[];
  extractCliTokensFromHelp(cliHelp: string): { subcommands: Set<string>; flags: Set<string> };
  extractCliTokensFromReference(refMd: string): { subcommands: Set<string>; flags: Set<string> };
  extractEngineExportDocKeys(engineMd: string): {
    glbHotspotKeys: Set<string>;
    glbOccupantKeys: Set<string>;
    manifestTopKeys: Set<string>;
    manifestRoomKeys: Set<string>;
    manifestPortalKeys: Set<string>;
    manifestHotspotKeys: Set<string>;
    manifestOccupantKeys: Set<string>;
  };
  stripJsoncComments(src: string): string;
  extractJsonFences(
    src: string,
  ): Array<{ startLine: number; lang: string; info: string; content: string; unclosed?: boolean }>;
  extractDocMetrics(content: string): {
    vitestSuites: string[];
    vitestTests: string[];
    coverageStatements: string[];
    coverageBranches: string[];
  };
  verifySiteDocs(options?: {
    repoRoot?: string;
    rootDocsDir?: string;
    releaseDocsRoot?: string;
    siteDir?: string;
    siteDistDir?: string;
    docsDir?: string;
    handbookDir?: string;
    astroConfigPath?: string;
    securityMdPath?: string;
    benchReadmePath?: string;
    evalMatrixPath?: string;
    requireBuiltSite?: boolean;
    basePath?: string;
  }): Promise<{ ok: boolean; errors: string[]; stats: VerifySiteDocsStats }>;
}

const REPO_ROOT = resolve(process.cwd());
const SITE_DIR = join(REPO_ROOT, 'site');
const SITE_DIST_DIR = join(SITE_DIR, 'dist');
const VERIFY_SCRIPT_URL = pathToFileURL(resolve(REPO_ROOT, 'scripts/verify-site-docs.mjs')).href;

async function loadVerifyModule(): Promise<VerifySiteDocsModule> {
  return (await import(VERIFY_SCRIPT_URL)) as VerifySiteDocsModule;
}

function createSyntheticDistFixture(rootDir: string): string {
  const distDir = join(rootDir, 'dist');
  mkdirSync(join(distDir, 'handbook', 'usage'), { recursive: true });
  mkdirSync(join(distDir, 'pagefind'), { recursive: true });
  writeFileSync(
    join(distDir, 'index.html'),
    '<!doctype html><html><body><h1 id="top">Home</h1><a href="./handbook/">Handbook</a><a href="./demo/#room=chapel-nave">Demo</a></body></html>',
    'utf8',
  );
  writeFileSync(
    join(distDir, 'handbook', 'index.html'),
    '<!doctype html><html><body><h1 id="overview">Overview</h1><a href="../">Back</a><a href="usage/#alignment">Usage</a></body></html>',
    'utf8',
  );
  writeFileSync(
    join(distDir, 'handbook', 'usage', 'index.html'),
    '<!doctype html><html><body><h2 id="alignment">Alignment</h2><a href="../#overview">Up</a></body></html>',
    'utf8',
  );
  writeFileSync(join(distDir, 'pagefind', 'pagefind.js'), 'export const ok = true;\n', 'utf8');
  writeFileSync(join(distDir, 'pagefind', 'pagefind-entry.json'), '{"version":"1.0.0"}\n', 'utf8');
  writeFileSync(join(distDir, 'pagefind', 'en_test.pf_index'), 'idx', 'utf8');
  writeFileSync(join(distDir, 'pagefind', 'en_test.pf_fragment'), 'frag', 'utf8');
  return distDir;
}

describe('PR 13B — scripts/verify-site-docs.mjs Anti-Drift Gate', () => {
  it('passes all 6 live anti-drift gates against the real Charter Worlds repository (and built site/dist when present)', async () => {
    const { verifySiteDocs } = await loadVerifyModule();
    const hasRealDist = existsSync(join(SITE_DIST_DIR, 'index.html'));
    const result = await verifySiteDocs({
      repoRoot: REPO_ROOT,
      requireBuiltSite: hasRealDist,
    });
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.stats.handbookPages).toBe(14);
    expect(result.stats.sidebarSlugs).toBe(14);
    expect(result.stats.auditCodesVerified).toBe(32);
    expect(result.stats.cliSubcommandsChecked).toBeGreaterThanOrEqual(10);
    expect(result.stats.cliFlagsChecked).toBeGreaterThanOrEqual(30);
    expect(result.stats.glbExtraKeysChecked).toBeGreaterThanOrEqual(20);
    expect(result.stats.worldManifestKeysChecked).toBeGreaterThanOrEqual(25);
    expect(result.stats.jsonFencesValidated).toBeGreaterThanOrEqual(2);
    expect(result.stats.benchModelsChecked).toBe(3);
    expect(result.stats.releaseDocsChecked).toBeGreaterThanOrEqual(12);
    expect(result.stats.readmeTranslationsChecked).toBe(7);
    if (hasRealDist) {
      expect(result.stats.htmlFilesChecked).toBeGreaterThanOrEqual(15);
      expect(result.stats.internalLinksChecked).toBeGreaterThanOrEqual(30);
    }
  });

  it('extracts all 32 canonical TownAuditFindingCode values, 14 sidebar slugs, and JSON fences cleanly', async () => {
    const { extractCanonicalTownAuditCodes, extractSidebarSlugs, extractJsonFences } = await loadVerifyModule();
    const codes = extractCanonicalTownAuditCodes(
      readFileSync(join(REPO_ROOT, 'src', 'shared', 'town-audit.ts'), 'utf8'),
    );
    expect(codes.length).toBe(32);
    expect(codes).toContain('SCHEMA_NEWER_MINOR_VERSION');
    expect(codes).toContain('UNRESOLVABLE_HOSTILE_CHOKEPOINT');
    expect(codes).toContain('WALKGRID_UNWALKABLE_POSE');
    expect(codes).toContain('WALKGRID_PATH_UNREACHABLE');

    const slugs = extractSidebarSlugs(readFileSync(join(SITE_DIR, 'astro.config.mjs'), 'utf8'));
    expect(slugs.length).toBe(14);
    expect(slugs).toContain('handbook');
    expect(slugs).toContain('handbook/town-audit');
    expect(slugs).toContain('handbook/contracts-and-schemas');

    const fences = extractJsonFences('```json\n{"a": 1}\n```\n');
    expect(fences).toHaveLength(1);
    expect(JSON.parse(fences[0]!.content)).toEqual({ a: 1 });
  });

  it('rejects broken internal links, missing #fragments, missing Pagefind, missing audit codes, stale tokens, and invalid JSON fences', async () => {
    const { verifySiteDocs } = await loadVerifyModule();
    const tmpRoot = mkdtempSync(join(tmpdir(), 'cw-site-docs-neg-'));
    try {
      const fakeSite = join(tmpRoot, 'site');
      cpSync(join(SITE_DIR, 'src'), join(fakeSite, 'src'), { recursive: true });
      cpSync(join(SITE_DIR, 'astro.config.mjs'), join(fakeSite, 'astro.config.mjs'));
      const fakeDist = createSyntheticDistFixture(fakeSite);

      // 1. Clean synthetic fixture passes
      const baseline = await verifySiteDocs({
        repoRoot: REPO_ROOT,
        siteDir: fakeSite,
        siteDistDir: fakeDist,
        requireBuiltSite: true,
      });
      expect(baseline.errors).toEqual([]);
      expect(baseline.ok).toBe(true);

      // 2. Inject faults across every gate
      writeFileSync(
        join(fakeDist, 'handbook', 'index.html'),
        '<!doctype html><html><body><h1 id="overview">Overview</h1><a href="missing-page/">Dead</a><a href="usage/#does-not-exist">BadAnchor</a></body></html>',
        'utf8',
      );
      rmSync(join(fakeDist, 'pagefind', 'pagefind.js'));

      const townAuditPath = join(fakeSite, 'src', 'content', 'docs', 'handbook', 'town-audit.md');
      const brokenAudit = readFileSync(townAuditPath, 'utf8')
        .replaceAll('`SCHEMA_NEWER_MINOR_VERSION`', '`REMOVED_CODE`')
        .concat('\n| `PHANTOM_FAKE_CODE` | `error` | 1 | stale | none |\n');
      writeFileSync(townAuditPath, brokenAudit, 'utf8');

      const refPath = join(fakeSite, 'src', 'content', 'docs', 'handbook', 'reference.md');
      writeFileSync(
        refPath,
        `${readFileSync(refPath, 'utf8')}\nStale key \`factionId\`\n\n\`\`\`json\n{ invalid json }\n\`\`\`\n`,
        'utf8',
      );

      writeFileSync(
        join(fakeSite, 'src', 'content', 'docs', 'handbook', 'unregistered-orphan.md'),
        '---\ntitle: Orphan\n---\nUnregistered page.\n',
        'utf8',
      );

      const failed = await verifySiteDocs({
        repoRoot: REPO_ROOT,
        siteDir: fakeSite,
        siteDistDir: fakeDist,
        requireBuiltSite: true,
      });
      expect(failed.ok).toBe(false);
      const joined = failed.errors.join('\n');
      expect(joined).toContain('[links]');
      expect(joined).toContain('[anchors]');
      expect(joined).toContain('[pagefind]');
      expect(joined).toContain('[sidebar]');
      expect(joined).toContain('SCHEMA_NEWER_MINOR_VERSION');
      expect(joined).toContain('PHANTOM_FAKE_CODE');
      expect(joined).toContain('[stale-token]');
      expect(joined).toContain('[json-fence]');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('Gate 3 enforces token-bounded bi-directional CLI parity (rejects stale flags and prevents --port matching --port-range)', async () => {
    const { extractCliTokensFromReference, verifySiteDocs } = await loadVerifyModule();
    const tokenTestMd = [
      '## CLI Reference',
      '```text',
      '  charter-worlds play --port-range 4000-4010',
      '```',
      '| `--port-range <range>` | default | desc |',
      '## Environment Variables',
    ].join('\n');
    const extracted = extractCliTokensFromReference(tokenTestMd);
    expect(extracted.flags.has('--port-range')).toBe(true);
    expect(extracted.flags.has('--port')).toBe(false);

    const tmpRoot = mkdtempSync(join(tmpdir(), 'cw-site-docs-gate3-'));
    try {
      const fakeSite = join(tmpRoot, 'site');
      cpSync(join(SITE_DIR, 'src'), join(fakeSite, 'src'), { recursive: true });
      cpSync(join(SITE_DIR, 'astro.config.mjs'), join(fakeSite, 'astro.config.mjs'));

      const refPath = join(fakeSite, 'src', 'content', 'docs', 'handbook', 'reference.md');
      const mutatedRef = readFileSync(refPath, 'utf8')
        .replaceAll('--port ', '--port-range ')
        .replace('| `--debug` |', '| `--debug` |\n| `--removed-legacy-flag` | off | Stale flag |');
      writeFileSync(refPath, mutatedRef, 'utf8');

      const res = await verifySiteDocs({
        repoRoot: REPO_ROOT,
        siteDir: fakeSite,
        requireBuiltSite: false,
      });
      expect(res.ok).toBe(false);
      const joined = res.errors.join('\n');
      expect(joined).toContain('CLI flag "--port" from --help is missing in handbook/reference.md');
      expect(joined).toContain('Stale CLI flag "--port-range" in handbook/reference.md');
      expect(joined).toContain('Stale CLI flag "--removed-legacy-flag" in handbook/reference.md');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('Gate 5 fails on stale documented GLB extras keys or world.cw.json keys in handbook/engine-exports.md', async () => {
    const { verifySiteDocs } = await loadVerifyModule();
    const tmpRoot = mkdtempSync(join(tmpdir(), 'cw-site-docs-gate5-'));
    try {
      const fakeSite = join(tmpRoot, 'site');
      cpSync(join(SITE_DIR, 'src'), join(fakeSite, 'src'), { recursive: true });
      cpSync(join(SITE_DIR, 'astro.config.mjs'), join(fakeSite, 'astro.config.mjs'));

      const enginePath = join(fakeSite, 'src', 'content', 'docs', 'handbook', 'engine-exports.md');
      const mutated = readFileSync(enginePath, 'utf8')
        .replace('`loot_item_ids` |', '`loot_item_ids`, `obsolete_glb_occ_key` |')
        .replace('`worldHeightMeters` |', '`worldHeightMeters`, `obsoleteHotspotKey` |')
        .replace('| `auditSummary` |', '| `obsoleteManifestKey` | removed |\n| `auditSummary` |')
        .replace('lootItemIds? }` |', 'lootItemIds?, staleOccField? }` |');
      writeFileSync(enginePath, mutated, 'utf8');

      const res = await verifySiteDocs({
        repoRoot: REPO_ROOT,
        siteDir: fakeSite,
        requireBuiltSite: false,
      });
      expect(res.ok).toBe(false);
      const joined = res.errors.join('\n');
      expect(joined).toContain('Stale CW_Occupant_* GLB extras key "obsolete_glb_occ_key"');
      expect(joined).toContain('Stale CW_Hotspot_* GLB extras key "obsoleteHotspotKey"');
      expect(joined).toContain('Stale world.cw.json top-level key "obsoleteManifestKey"');
      expect(joined).toContain('Stale world.cw.json occupants[] key "staleOccField"');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('Gate 6 validates titled Starlight JSON fences and JSONC fences while rejecting invalid blocks', async () => {
    const { extractJsonFences, stripJsoncComments, verifySiteDocs } = await loadVerifyModule();
    const sampleMd = [
      '```json title="world.cw.json"',
      '{ "cwSchemaVersion": "1.0" }',
      '```',
      '',
      '```jsonc title="config.jsonc"',
      '{',
      '  // URL inside string must remain intact',
      '  "homepage": "https://charter-worlds.github.io/charter-worlds/",',
      '  /* block comment */',
      '  "enabled": true,',
      '}',
      '```',
      '',
      '```jsonl',
      'not parsed as json',
      '```',
    ].join('\n');
    const blocks = extractJsonFences(sampleMd);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]!.lang).toBe('json');
    expect(blocks[0]!.info).toBe('title="world.cw.json"');
    expect(JSON.parse(blocks[0]!.content)).toEqual({ cwSchemaVersion: '1.0' });
    expect(blocks[1]!.lang).toBe('jsonc');
    expect(JSON.parse(stripJsoncComments(blocks[1]!.content))).toEqual({
      homepage: 'https://charter-worlds.github.io/charter-worlds/',
      enabled: true,
    });

    const tmpRoot = mkdtempSync(join(tmpdir(), 'cw-site-docs-gate6-'));
    try {
      const fakeSite = join(tmpRoot, 'site');
      cpSync(join(SITE_DIR, 'src'), join(fakeSite, 'src'), { recursive: true });
      cpSync(join(SITE_DIR, 'astro.config.mjs'), join(fakeSite, 'astro.config.mjs'));

      const usagePath = join(fakeSite, 'src', 'content', 'docs', 'handbook', 'usage.md');
      writeFileSync(
        usagePath,
        `${readFileSync(usagePath, 'utf8')}\n\n\`\`\`json title="broken.cw.json"\n{ "bad": }\n\`\`\`\n\n\`\`\`jsonc title="broken.jsonc"\n{ /* unclosed comment\n\`\`\`\n`,
        'utf8',
      );

      const res = await verifySiteDocs({
        repoRoot: REPO_ROOT,
        siteDir: fakeSite,
        requireBuiltSite: false,
      });
      expect(res.ok).toBe(false);
      const joined = res.errors.join('\n');
      expect(joined).toContain('[json-fence]');
      expect(joined).toContain('invalid JSON block');
      expect(joined).toContain('invalid JSONC block');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('rejects stale tokens, version mismatches, and conflicting test/coverage metrics in README.md, translated README.*.md, and SHIP_GATE.md', async () => {
    const { verifySiteDocs } = await loadVerifyModule();
    const tmpRoot = mkdtempSync(join(tmpdir(), 'cw-site-docs-root-'));
    try {
      const fakeRootDocs = join(tmpRoot, 'root-docs');
      mkdirSync(fakeRootDocs, { recursive: true });
      for (const name of [
        'package.json',
        'SECURITY.md',
        'SHIP_GATE.md',
        'README.md',
        'README.es.md',
        'README.fr.md',
        'README.hi.md',
        'README.it.md',
        'README.ja.md',
        'README.pt-BR.md',
        'README.zh.md',
      ]) {
        cpSync(join(REPO_ROOT, name), join(fakeRootDocs, name));
      }

      // Baseline passes with isolated rootDocsDir
      const okRes = await verifySiteDocs({
        repoRoot: REPO_ROOT,
        rootDocsDir: fakeRootDocs,
        requireBuiltSite: false,
      });
      expect(okRes.errors).toEqual([]);
      expect(okRes.ok).toBe(true);

      // Inject stale token in README.md, mismatched test count in README.ja.md,
      // mismatched branch coverage in README.pt-BR.md, and stale version + count in SHIP_GATE.md
      writeFileSync(
        join(fakeRootDocs, 'README.md'),
        `${readFileSync(join(fakeRootDocs, 'README.md'), 'utf8')}\nStale \`factionId\`\n`,
        'utf8',
      );
      writeFileSync(
        join(fakeRootDocs, 'README.ja.md'),
        readFileSync(join(fakeRootDocs, 'README.ja.md'), 'utf8').replace('592/592', '554/554'),
        'utf8',
      );
      writeFileSync(
        join(fakeRootDocs, 'README.pt-BR.md'),
        readFileSync(join(fakeRootDocs, 'README.pt-BR.md'), 'utf8').replace('80,78%', '80,82%'),
        'utf8',
      );
      const pkgVersion = JSON.parse(readFileSync(join(fakeRootDocs, 'package.json'), 'utf8')).version as string;
      writeFileSync(
        join(fakeRootDocs, 'SHIP_GATE.md'),
        readFileSync(join(fakeRootDocs, 'SHIP_GATE.md'), 'utf8')
          .replace(`charter-worlds v${pkgVersion}`, 'charter-worlds v0.9.9')
          .concat('\nStale `combatBehavior`\n'),
        'utf8',
      );

      const failRes = await verifySiteDocs({
        repoRoot: REPO_ROOT,
        rootDocsDir: fakeRootDocs,
        requireBuiltSite: false,
      });
      expect(failRes.ok).toBe(false);
      const joined = failRes.errors.join('\n');
      expect(joined).toContain('[stale-token] README.md: found banned stale GLB/manifest key `factionId`');
      expect(joined).toContain('[stale-token] SHIP_GATE.md: found banned stale GLB/manifest key `combatBehavior`');
      expect(joined).toContain(`[metric-consistency] SHIP_GATE.md: version claim "0.9.9" does not match package.json version "${pkgVersion}"`);
      expect(joined).toContain('[metric-consistency] Conflicting vitestTests across docs:');
      expect(joined).toContain('README.ja.md');
      expect(joined).toContain('[metric-consistency] Conflicting coverageBranches across docs:');
      expect(joined).toContain('README.pt-BR.md');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('rejects benchmark license drift, stale release metrics, and untranslated README.*.md line 10 taglines while allowing historical CHANGELOG.md entries', async () => {
    const { verifySiteDocs } = await loadVerifyModule();
    const tmpRoot = mkdtempSync(join(tmpdir(), 'cw-site-docs-parity-'));
    try {
      const fakeSite = join(tmpRoot, 'site');
      cpSync(join(SITE_DIR, 'src'), join(fakeSite, 'src'), { recursive: true });
      cpSync(join(SITE_DIR, 'astro.config.mjs'), join(fakeSite, 'astro.config.mjs'));
      const fakeDist = createSyntheticDistFixture(fakeSite);

      const fakeDocsRoot = join(tmpRoot, 'docs-root');
      mkdirSync(fakeDocsRoot, { recursive: true });
      for (const file of [
        'package.json',
        'README.md',
        'README.es.md',
        'SHIP_GATE.md',
        'SCORECARD.md',
        'SECURITY.md',
        'CHANGELOG.md',
      ]) {
        cpSync(join(REPO_ROOT, file), join(fakeDocsRoot, file));
      }
      const fakeBenchReadme = join(tmpRoot, 'bench-README.md');
      cpSync(join(REPO_ROOT, 'bench', 'colab', 'README.md'), fakeBenchReadme);

      // 1. Clean baseline passes (even with historical 429/80 entries in CHANGELOG.md)
      const baseline = await verifySiteDocs({
        repoRoot: REPO_ROOT,
        releaseDocsRoot: fakeDocsRoot,
        siteDir: fakeSite,
        siteDistDir: fakeDist,
        benchReadmePath: fakeBenchReadme,
        requireBuiltSite: true,
      });
      expect(baseline.errors).toEqual([]);
      expect(baseline.ok).toBe(true);
      expect(baseline.stats.benchModelsChecked).toBe(3);
      expect(baseline.stats.readmeTranslationsChecked).toBe(1);

      // 2. Inject benchmark license drift, stale release metrics, and untranslated README.es.md line 10
      writeFileSync(
        fakeBenchReadme,
        '# Track B\n\nBenchmarks three Apache-2.0 open-source candidates:\n\n3. **`FlashWorld`** (fast 3DGS)\n',
        'utf8',
      );

      const shipGatePath = join(fakeDocsRoot, 'SHIP_GATE.md');
      writeFileSync(
        shipGatePath,
        readFileSync(shipGatePath, 'utf8')
          .replace('592/592', '429/429')
          .replace('`87` dual-theme', '`80` dual-theme'),
        'utf8',
      );

      const handbookSecPath = join(fakeSite, 'src', 'content', 'docs', 'handbook', 'security.md');
      writeFileSync(
        handbookSecPath,
        readFileSync(handbookSecPath, 'utf8').replace('`592` Vitest', '`429` Vitest'),
        'utf8',
      );

      const enLines = readFileSync(join(fakeDocsRoot, 'README.md'), 'utf8').split(/\r?\n/);
      const esPath = join(fakeDocsRoot, 'README.es.md');
      const esLines = readFileSync(esPath, 'utf8').split(/\r?\n/);
      esLines[9] = enLines[9]!;
      writeFileSync(esPath, esLines.join('\n'), 'utf8');

      const failed = await verifySiteDocs({
        repoRoot: REPO_ROOT,
        releaseDocsRoot: fakeDocsRoot,
        siteDir: fakeSite,
        siteDistDir: fakeDist,
        benchReadmePath: fakeBenchReadme,
        requireBuiltSite: true,
      });
      expect(failed.ok).toBe(false);
      const joined = failed.errors.join('\n');
      expect(joined).toContain('[bench-license]');
      expect(joined).toContain('CC-BY-NC-SA-4.0');
      expect(joined).toContain('[release-metrics]');
      expect(joined).toContain('429/429');
      expect(joined).toContain('429 Vitest');
      expect(joined).toContain('WCAG audit count "80"');
      expect(joined).toContain('[readme-i18n]');
      expect(joined).toContain('README.es.md');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
