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
  extractJsonFences(src: string): Array<{ startLine: number; content: string; unclosed?: boolean }>;
  verifySiteDocs(options?: {
    repoRoot?: string;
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

  it('rejects benchmark license drift, stale v1.0.0-rc.2 release metrics, and untranslated README.*.md line 10 taglines while allowing historical CHANGELOG.md entries', async () => {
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
          .replace('431/431', '429/429')
          .replace('`86` dual-theme', '`80` dual-theme'),
        'utf8',
      );

      const handbookSecPath = join(fakeSite, 'src', 'content', 'docs', 'handbook', 'security.md');
      writeFileSync(
        handbookSecPath,
        readFileSync(handbookSecPath, 'utf8').replace('`431` Vitest', '`429` Vitest'),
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
