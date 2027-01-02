// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// scripts/verify-site-docs.mjs
// Automated Zero-Drift CI Gate for Charter Worlds Starlight Handbook & Landing Page:
// 1. Built HTML DOM link, asset & #fragment anchor integrity across site/dist/**/*.html
// 2. Sidebar registration (1:1 with handbook/*.md) & Pagefind search index completeness
// 3. Bi-directional CLI parity against live `dist/server/cli.js --help`
// 4. 1:1 TownAuditFindingCode coverage (30/30) against live src/shared/town-audit.ts
// 5. Live CW_Occupant_* / CW_Hotspot_* GLB extras & world.cw.json serializer key parity + banned stale-token scan
// 6. Strict JSON.parse validation of every ```json fenced code block in site/src/content/docs/

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = resolve(THIS_DIR, '..');
const SITE_BASE_PATH = '/charter-worlds';

function walkFiles(dir, filterFn, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, filterFn, acc);
    } else if (!filterFn || filterFn(full, entry.name)) {
      acc.push(full);
    }
  }
  return acc;
}

/**
 * Linear O(n) HTML tag scanner that skips text inside <script>/<style> blocks without
 * HTML-filtering regexes (zero CodeQL js/bad-tag-filter or incomplete-sanitization alerts).
 */
function scanHtmlTags(html) {
  const tags = [];
  const lower = html.toLowerCase();
  const len = html.length;
  let i = 0;
  let rawEndTag = null;

  while (i < len) {
    if (rawEndTag) {
      const closeIdx = lower.indexOf(rawEndTag, i);
      if (closeIdx < 0) break;
      const gtIdx = html.indexOf('>', closeIdx + rawEndTag.length);
      if (gtIdx < 0) break;
      i = gtIdx + 1;
      rawEndTag = null;
      continue;
    }

    const lt = html.indexOf('<', i);
    if (lt < 0) break;
    if (html.startsWith('<!--', lt)) {
      const commentEnd = html.indexOf('-->', lt + 4);
      i = commentEnd < 0 ? len : commentEnd + 3;
      continue;
    }

    // Find matching '>' outside quoted attribute values
    let quote = '';
    let gt = -1;
    for (let j = lt + 1; j < len; j++) {
      const ch = html[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        gt = j;
        break;
      }
    }
    if (gt < 0) break;

    const rawTag = html.slice(lt + 1, gt);
    const trimmed = rawTag.trim();
    i = gt + 1;
    if (!trimmed || trimmed.startsWith('/') || trimmed.startsWith('!')) continue;

    const nameMatch = /^([a-zA-Z][a-zA-Z0-9:-]*)/.exec(trimmed);
    if (!nameMatch) continue;
    const name = nameMatch[1].toLowerCase();
    const attrText = trimmed.slice(nameMatch[0].length);
    const attrs = new Map();
    const attrRe = /\b([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    for (const m of attrRe[Symbol.matchAll](attrText)) {
      attrs.set(m[1].toLowerCase(), (m[2] ?? m[3] ?? '').trim());
    }
    tags.push({ name, attrs });

    if ((name === 'script' || name === 'style') && !trimmed.endsWith('/')) {
      rawEndTag = `</${name}`;
    }
  }
  return tags;
}

function extractElementIds(html) {
  const ids = new Set();
  for (const tag of scanHtmlTags(html)) {
    const id = tag.attrs.get('id');
    if (id) ids.add(id);
  }
  return ids;
}

function extractInternalRefs(html) {
  const refs = [];
  const REF_TAGS = new Set(['a', 'link', 'img', 'script', 'source']);
  const SKIP_LINK_RELS = new Set(['canonical', 'alternate', 'dns-prefetch', 'preconnect']);
  for (const tag of scanHtmlTags(html)) {
    if (!REF_TAGS.has(tag.name)) continue;
    if (tag.name === 'link') {
      const rel = (tag.attrs.get('rel') ?? '').toLowerCase();
      if (SKIP_LINK_RELS.has(rel)) continue;
    }
    for (const attr of ['href', 'src']) {
      const raw = tag.attrs.get(attr);
      if (raw) refs.push({ tag: tag.name, attr, raw });
    }
  }
  return refs;
}

function isExternalOrSpecialHref(raw) {
  return /^(?:https?:|mailto:|tel:|data:|javascript:|blob:|\/\/)/i.test(raw);
}

function htmlFileToUrlPath(siteDistDir, htmlPath, basePath = SITE_BASE_PATH) {
  const rel = relative(siteDistDir, htmlPath).replace(/\\/g, '/');
  if (rel === 'index.html') return `${basePath}/`;
  if (rel.endsWith('/index.html')) {
    return `${basePath}/${rel.slice(0, -'index.html'.length)}`;
  }
  return `${basePath}/${rel}`;
}

function resolveDistTargetFile(siteDistDir, pathname, basePath = SITE_BASE_PATH) {
  const normalizedBase = basePath.endsWith('/') ? basePath.slice(0, -1) : basePath;
  let relPath = pathname.replace(/\\/g, '/');
  if (normalizedBase) {
    if (relPath === normalizedBase) {
      relPath = '/';
    } else if (relPath.startsWith(`${normalizedBase}/`)) {
      relPath = relPath.slice(normalizedBase.length);
    } else {
      return { kind: 'outside-base', relPath };
    }
  }

  const resolvedDistDir = resolve(siteDistDir);
  const distPrefix = resolvedDistDir.endsWith(sep) ? resolvedDistDir : `${resolvedDistDir}${sep}`;
  const isWithinDistDir = (candidatePath) => {
    const resolvedCand = resolve(candidatePath);
    if (process.platform === 'win32') {
      return resolvedCand.toLowerCase().startsWith(distPrefix.toLowerCase());
    }
    return resolvedCand.startsWith(distPrefix);
  };

  const trimmed = relPath.replace(/^\/+/, '');
  if (trimmed === 'demo' || trimmed === 'demo/' || trimmed === 'demo/index.html') {
    const demoIndex = join(resolvedDistDir, 'demo', 'index.html');
    return {
      kind: existsSync(demoIndex) ? 'file' : 'demo-overlay',
      filePath: demoIndex,
      relPath: `/${trimmed}`,
    };
  }

  const candidates = [];
  if (!trimmed || trimmed.endsWith('/')) {
    candidates.push(join(resolvedDistDir, trimmed, 'index.html'));
  } else {
    candidates.push(join(resolvedDistDir, trimmed));
    candidates.push(join(resolvedDistDir, trimmed, 'index.html'));
  }

  for (const cand of candidates) {
    if (!isWithinDistDir(cand)) {
      return { kind: 'outside-base', relPath: `/${trimmed}` };
    }
    const resolvedCand = resolve(cand);
    if (existsSync(resolvedCand) && statSync(resolvedCand).isFile()) {
      return { kind: 'file', filePath: resolvedCand, relPath: `/${trimmed}` };
    }
  }
  return { kind: 'missing', filePath: resolve(candidates[0]), relPath: `/${trimmed}` };
}

function parseGlbJsonChunk(glbBytes) {
  const buf = Buffer.from(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength);
  if (buf.byteLength < 20 || buf.readUInt32LE(0) !== 0x46546c67) {
    throw new Error('Invalid GLB binary header');
  }
  const chunkLen = buf.readUInt32LE(12);
  const chunkType = buf.readUInt32LE(16);
  if (chunkType !== 0x4e4f534a) {
    throw new Error('Expected JSON chunk first in GLB');
  }
  return JSON.parse(buf.subarray(20, 20 + chunkLen).toString('utf8'));
}

export function extractCanonicalTownAuditCodes(townAuditSource) {
  const m = /export\s+type\s+TownAuditFindingCode\s*=([\s\S]*?);/.exec(townAuditSource);
  if (!m) {
    throw new Error('Could not locate export type TownAuditFindingCode in src/shared/town-audit.ts');
  }
  const codes = [...m[1].matchAll(/'([A-Z][A-Z0-9_]+)'/g)].map((x) => x[1]);
  return [...new Set(codes)];
}

export function extractSidebarSlugs(astroConfigSource) {
  const slugs = [...astroConfigSource.matchAll(/\bslug\s*:\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  return [...new Set(slugs)];
}

export function extractCliTokensFromHelp(cliHelp) {
  const subcommands = new Set();
  for (const line of cliHelp.split(/\r?\n/)) {
    const m =
      /^\s+charter-worlds\s+([a-z][a-z0-9-]*(?:\s+(?:colmap|player|engine|export|import|inspect))?)(?![a-zA-Z0-9-])/.exec(
        line,
      );
    if (m) subcommands.add(m[1]);
  }
  const flags = new Set(
    [...cliHelp.matchAll(/(?<![a-zA-Z0-9-])(--[a-z][a-z0-9-]*)(?![a-zA-Z0-9-])/g)].map((m) => m[1]),
  );
  return { subcommands, flags };
}

export function extractCliTokensFromReference(refMd) {
  const startIdx = refMd.indexOf('## CLI Reference');
  if (startIdx < 0) {
    return { subcommands: new Set(), flags: new Set() };
  }
  const rest = refMd.slice(startIdx);
  const nextHeading = /\r?\n##\s+/.exec(rest.slice(1));
  const cliSection = nextHeading ? rest.slice(0, nextHeading.index + 1) : rest;

  const subcommands = new Set();
  const flags = new Set();
  const lines = cliSection.split(/\r?\n/);
  let inFence = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^`{3,}/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      const subMatch =
        /^\s*charter-worlds\s+([a-z][a-z0-9-]*(?:\s+(?:colmap|player|engine|export|import|inspect))?)(?![a-zA-Z0-9-])/.exec(
          line,
        );
      if (subMatch) subcommands.add(subMatch[1]);
      for (const m of line.matchAll(/(?<![a-zA-Z0-9-])(--[a-z][a-z0-9-]*)(?![a-zA-Z0-9-])/g)) {
        flags.add(m[1]);
      }
    } else if (trimmed.startsWith('|')) {
      for (const m of line.matchAll(/(?<![a-zA-Z0-9-])(--[a-z][a-z0-9-]*)(?![a-zA-Z0-9-])/g)) {
        flags.add(m[1]);
      }
    }
  }
  return { subcommands, flags };
}

function splitMarkdownTableRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) return null;
  const cells = [];
  let cur = '';
  let escaped = false;
  for (let i = 1; i < trimmed.length - 1; i++) {
    const ch = trimmed[i];
    if (escaped) {
      cur += ch;
      escaped = false;
    } else if (ch === '\\') {
      escaped = true;
    } else if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function extractBacktickKeys(cellText) {
  const keys = new Set();
  for (const m of cellText.matchAll(/`([^`]+)`/g)) {
    const raw = m[1].trim();
    const head = raw.split(':')[0].trim().replace(/\[\]$/, '').replace(/\?$/, '');
    if (/^[a-zA-Z][a-zA-Z0-9_]*$/.test(head)) {
      keys.add(head);
    }
  }
  return keys;
}

function extractBracedKeys(cellText) {
  const keys = new Set();
  const openIdx = cellText.indexOf('{');
  if (openIdx < 0) return keys;
  let depth = 0;
  let topLevelParts = '';
  for (let i = openIdx; i < cellText.length; i++) {
    const ch = cellText[i];
    if (ch === '{') {
      depth++;
      if (depth === 1) continue;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) break;
    } else if (depth === 1) {
      topLevelParts += ch;
    }
  }
  for (const part of topLevelParts.split(',')) {
    const head = part
      .trim()
      .replace(/\([\s\S]*$/, '')
      .trim()
      .replace(/\[\]$/, '')
      .replace(/\?$/, '');
    if (/^[a-zA-Z][a-zA-Z0-9_]*$/.test(head)) {
      keys.add(head);
    }
  }
  return keys;
}

function sliceMarkdownSection(md, headingPrefix, nextHeadingRe) {
  const idx = md.indexOf(headingPrefix);
  if (idx < 0) return '';
  const rest = md.slice(idx);
  const next = nextHeadingRe.exec(rest.slice(1));
  return next ? rest.slice(0, next.index + 1) : rest;
}

export function extractEngineExportDocKeys(engineMd) {
  const glbHotspotKeys = new Set();
  const glbOccupantKeys = new Set();
  const manifestTopKeys = new Set();
  const manifestRoomKeys = new Set();
  const manifestPortalKeys = new Set();
  const manifestHotspotKeys = new Set();
  const manifestOccupantKeys = new Set();

  const glbSection = sliceMarkdownSection(
    engineMd,
    '## Exact `room.collision.glb`',
    /\r?\n##\s+/,
  );
  for (const line of glbSection.split(/\r?\n/)) {
    const cells = splitMarkdownTableRow(line);
    if (!cells || cells.length < 3) continue;
    if (cells[0].includes('CW_Hotspot_')) {
      for (const k of extractBacktickKeys(cells[2])) glbHotspotKeys.add(k);
    } else if (cells[0].includes('CW_Occupant_')) {
      for (const k of extractBacktickKeys(cells[2])) glbOccupantKeys.add(k);
    }
  }

  const topSection = sliceMarkdownSection(
    engineMd,
    '### Top-Level Manifest Keys',
    /\r?\n###?\s+/,
  );
  for (const line of topSection.split(/\r?\n/)) {
    const cells = splitMarkdownTableRow(line);
    if (!cells || cells.length < 2 || /^:?-{2,}/.test(cells[0])) continue;
    for (const k of extractBacktickKeys(cells[0])) manifestTopKeys.add(k);
  }

  const roomSection = sliceMarkdownSection(
    engineMd,
    '### Per-Room Manifest Keys',
    /\r?\n##\s+/,
  );
  for (const line of roomSection.split(/\r?\n/)) {
    const cells = splitMarkdownTableRow(line);
    if (!cells || cells.length < 2 || /^:?-{2,}/.test(cells[0])) continue;
    for (const k of extractBacktickKeys(cells[0])) manifestRoomKeys.add(k);
    if (cells[0].includes('`portals[]`')) {
      for (const k of extractBracedKeys(cells[1])) manifestPortalKeys.add(k);
    } else if (cells[0].includes('`hotspots[]`')) {
      for (const k of extractBracedKeys(cells[1])) manifestHotspotKeys.add(k);
    } else if (cells[0].includes('`occupants[]`')) {
      for (const k of extractBracedKeys(cells[1])) manifestOccupantKeys.add(k);
    }
  }

  return {
    glbHotspotKeys,
    glbOccupantKeys,
    manifestTopKeys,
    manifestRoomKeys,
    manifestPortalKeys,
    manifestHotspotKeys,
    manifestOccupantKeys,
  };
}

export function stripJsoncComments(source) {
  let noComments = '';
  const len = source.length;
  let i = 0;
  let inString = false;

  while (i < len) {
    const ch = source[i];
    if (inString) {
      noComments += ch;
      if (ch === '\\' && i + 1 < len) {
        noComments += source[i + 1];
        i += 2;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      i++;
      continue;
    }

    if (ch === '"') {
      inString = true;
      noComments += ch;
      i++;
      continue;
    }

    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < len && source[i] !== '\n') i++;
      continue;
    }

    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      let closed = false;
      while (i < len) {
        if (source[i] === '*' && source[i + 1] === '/') {
          i += 2;
          closed = true;
          break;
        }
        if (source[i] === '\n') noComments += '\n';
        i++;
      }
      if (!closed) {
        throw new SyntaxError('Unterminated block comment in JSONC');
      }
      continue;
    }

    noComments += ch;
    i++;
  }

  // Strip trailing commas before '}' or ']' outside string literals
  let result = '';
  inString = false;
  for (let j = 0; j < noComments.length; j++) {
    const ch = noComments[j];
    if (inString) {
      result += ch;
      if (ch === '\\' && j + 1 < noComments.length) {
        result += noComments[j + 1];
        j++;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      result += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < noComments.length && /\s/.test(noComments[k])) k++;
      if (k < noComments.length && (noComments[k] === '}' || noComments[k] === ']')) {
        continue;
      }
    }
    result += ch;
  }
  return result;
}

export function extractJsonFences(markdownSource) {
  const lines = markdownSource.split(/\r?\n/);
  const blocks = [];
  let inJson = false;
  let openTicks = 3;
  let lang = 'json';
  let info = '';
  let startLine = 0;
  let buf = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!inJson) {
      const m = /^(`{3,})(jsonc?)(?=\s|$)(.*)$/i.exec(trimmed);
      if (m) {
        inJson = true;
        openTicks = m[1].length;
        lang = m[2].toLowerCase();
        info = m[3].trim();
        startLine = i + 1;
        buf = [];
      }
    } else if (trimmed.startsWith('`'.repeat(openTicks)) && /^`+$/.test(trimmed)) {
      blocks.push({ startLine, lang, info, content: buf.join('\n') });
      inJson = false;
      buf = [];
    } else {
      buf.push(line);
    }
  }
  if (inJson) {
    blocks.push({ startLine, lang, info, content: buf.join('\n'), unclosed: true });
  }
  return blocks;
}

function normalizePercent(raw) {
  return raw.replace(',', '.');
}

export function extractDocMetrics(content) {
  const metrics = {
    vitestSuites: [],
    vitestTests: [],
    coverageStatements: [],
    coverageBranches: [],
  };

  // Language-agnostic README table row: "(559/559 + 30 ...)" and "83 ... Vitest" / "83 विटेस्ट"
  for (const m of content.matchAll(/\((\d+)\s*\/\s*(\d+)\s*\+\s*\d+\b/g)) {
    metrics.vitestTests.push(m[1]);
    if (m[2] !== m[1]) metrics.vitestTests.push(m[2]);
  }
  for (const m of content.matchAll(/\|\s*(\d+)[\s\u00a0]+[^|\n]*(?:Vitest|विटेस्ट)/gi)) {
    metrics.vitestSuites.push(m[1]);
  }

  // English handbook / SHIP_GATE patterns
  for (const m of content.matchAll(/\*\*(\d+)\s+suites\s*\/\s*(\d+)\s+tests\*\*/gi)) {
    metrics.vitestSuites.push(m[1]);
    metrics.vitestTests.push(m[2]);
  }
  for (const m of content.matchAll(/`(\d+)`\s+suites\s*\/\s*`(\d+)`\s+Vitest\s+tests/gi)) {
    metrics.vitestSuites.push(m[1]);
    metrics.vitestTests.push(m[2]);
  }
  for (const m of content.matchAll(/`(\d+)`\s+Vitest\s*\(`(\d+)`\s+suites\)/gi)) {
    metrics.vitestTests.push(m[1]);
    metrics.vitestSuites.push(m[2]);
  }
  for (const m of content.matchAll(/Vitest\s+`(\d+)(?:\/(\d+))?`\s+across\s+`(\d+)`\s+suites/gi)) {
    metrics.vitestTests.push(m[1]);
    if (m[2] && m[2] !== m[1]) metrics.vitestTests.push(m[2]);
    metrics.vitestSuites.push(m[3]);
  }

  // Language-agnostic README V8 coverage row: ">= 90% / 80%" followed by 4 percentages
  for (const line of content.split(/\r?\n/)) {
    if (line.includes('>= 90% / 80%')) {
      const cells = splitMarkdownTableRow(line);
      const detailCell = cells?.[2] ?? '';
      const pcts = [...detailCell.matchAll(/(\d+[.,]\d+)[\s\u00a0]*%/g)].map((x) =>
        normalizePercent(x[1]),
      );
      if (pcts.length >= 2) {
        metrics.coverageStatements.push(pcts[0]);
        metrics.coverageBranches.push(pcts[1]);
      }
    }
  }

  // Handbook / SHIP_GATE coverage patterns
  for (const m of content.matchAll(/`(\d+(?:\.\d+)?)%`\s*stmts\s*\/\s*`(\d+(?:\.\d+)?)%`\s*branches/gi)) {
    metrics.coverageStatements.push(m[1]);
    metrics.coverageBranches.push(m[2]);
  }
  for (const m of content.matchAll(/`(\d+(?:\.\d+)?)%`\s*\/\s*`(\d+(?:\.\d+)?)%`\s*V8/gi)) {
    metrics.coverageStatements.push(m[1]);
    metrics.coverageBranches.push(m[2]);
  }

  return metrics;
}

export function extractDocVersionClaims(content) {
  const versions = [];
  const patterns = [
    /Checked for \*\*charter-worlds v(\d+\.\d+\.\d+)\*\*/g,
    /Version in manifest \(`(\d+\.\d+\.\d+)`\)/g,
    /charter-worlds-(\d+\.\d+\.\d+)\.(?:tgz|sbom\.cdx\.json)/g,
    /Living Worlds \(`v(\d+\.\d+\.\d+)`\)/g,
    /\|\s*v(\d+\.\d+\.\d+)\b[^|\n]*\|/g,
    /Charter Worlds v(\d+\.\d+\.\d+)\b/gi,
  ];
  for (const re of patterns) {
    for (const m of content.matchAll(re)) {
      versions.push(m[1]);
    }
  }
  return versions;
}

export async function verifySiteDocs(options = {}) {
  const repoRoot = resolve(options.repoRoot ?? DEFAULT_REPO_ROOT);
  const rootDocsDir = resolve(options.rootDocsDir ?? options.releaseDocsRoot ?? repoRoot);
  const siteDir = resolve(options.siteDir ?? join(repoRoot, 'site'));
  const siteDistDir = resolve(options.siteDistDir ?? join(siteDir, 'dist'));
  const docsDir = resolve(options.docsDir ?? join(siteDir, 'src', 'content', 'docs'));
  const handbookDir = resolve(options.handbookDir ?? join(docsDir, 'handbook'));
  const astroConfigPath = resolve(options.astroConfigPath ?? join(siteDir, 'astro.config.mjs'));
  const securityMdPath = resolve(options.securityMdPath ?? join(rootDocsDir, 'SECURITY.md'));
  const benchReadmePath = resolve(options.benchReadmePath ?? join(repoRoot, 'bench', 'colab', 'README.md'));
  const evalMatrixPath = resolve(options.evalMatrixPath ?? join(repoRoot, 'bench', 'colab', 'eval-matrix.json'));
  const requireBuiltSite = options.requireBuiltSite ?? true;
  const basePath = options.basePath ?? SITE_BASE_PATH;

  const errors = [];
  const stats = {
    htmlFilesChecked: 0,
    internalLinksChecked: 0,
    fragmentAnchorsChecked: 0,
    handbookPages: 0,
    sidebarSlugs: 0,
    cliSubcommandsChecked: 0,
    cliFlagsChecked: 0,
    auditCodesVerified: 0,
    glbExtraKeysChecked: 0,
    worldManifestKeysChecked: 0,
    jsonFencesValidated: 0,
    benchModelsChecked: 0,
    releaseDocsChecked: 0,
    readmeTranslationsChecked: 0,
  };

  // --- Gate 1: Built HTML DOM Link, Asset & #fragment Integrity ---
  const hasBuiltSite = existsSync(join(siteDistDir, 'index.html'));
  if (requireBuiltSite && !hasBuiltSite) {
    errors.push(`Built site missing at ${siteDistDir} (run "cd site && npm run build" first).`);
  }

  if (hasBuiltSite) {
    const htmlFiles = walkFiles(siteDistDir, (full, name) => {
      if (!name.endsWith('.html')) return false;
      const rel = relative(siteDistDir, full).replace(/\\/g, '/');
      return !rel.startsWith('demo/');
    });
    stats.htmlFilesChecked = htmlFiles.length;

    const idCache = new Map();
    const getIdsForFile = (filePath) => {
      if (!idCache.has(filePath)) {
        idCache.set(filePath, extractElementIds(readFileSync(filePath, 'utf8')));
      }
      return idCache.get(filePath);
    };

    for (const htmlFile of htmlFiles) {
      const html = readFileSync(htmlFile, 'utf8');
      const relHtml = relative(siteDistDir, htmlFile).replace(/\\/g, '/');
      const currentUrlPath = htmlFileToUrlPath(siteDistDir, htmlFile, basePath);
      const refs = extractInternalRefs(html);

      for (const ref of refs) {
        if (isExternalOrSpecialHref(ref.raw)) continue;
        stats.internalLinksChecked++;

        let resolvedUrl;
        try {
          resolvedUrl = new URL(ref.raw, `https://charter-worlds.invalid${currentUrlPath}`);
        } catch {
          errors.push(`[links] ${relHtml}: malformed ${ref.tag} ${ref.attr}="${ref.raw}"`);
          continue;
        }

        let decodedPathname;
        try {
          decodedPathname = decodeURIComponent(resolvedUrl.pathname);
        } catch {
          errors.push(
            `[links] ${relHtml}: broken ${ref.tag} ${ref.attr}="${ref.raw}" (malformed percent-encoding in URL path)`,
          );
          continue;
        }

        const target = resolveDistTargetFile(siteDistDir, decodedPathname, basePath);
        if (target.kind === 'outside-base') {
          errors.push(
            `[links] ${relHtml}: ${ref.tag} ${ref.attr}="${ref.raw}" resolves outside base "${basePath}" (${resolvedUrl.pathname})`,
          );
          continue;
        }
        if (target.kind === 'missing') {
          errors.push(
            `[links] ${relHtml}: broken ${ref.tag} ${ref.attr}="${ref.raw}" -> missing ${target.relPath}`,
          );
          continue;
        }

        if (resolvedUrl.hash && resolvedUrl.hash.length > 1) {
          let frag;
          try {
            frag = decodeURIComponent(resolvedUrl.hash.slice(1));
          } catch {
            errors.push(
              `[links] ${relHtml}: broken ${ref.tag} ${ref.attr}="${ref.raw}" (malformed percent-encoding in URL fragment)`,
            );
            continue;
          }
          if (target.kind === 'demo-overlay' && frag.startsWith('room=')) {
            continue;
          }
          if (target.kind === 'file' && target.filePath.endsWith('.html')) {
            stats.fragmentAnchorsChecked++;
            const targetIds = getIdsForFile(target.filePath);
            if (!targetIds.has(frag)) {
              const targetRel = relative(siteDistDir, target.filePath).replace(/\\/g, '/');
              errors.push(
                `[anchors] ${relHtml}: broken fragment ${ref.attr}="${ref.raw}" -> #${frag} not found in ${targetRel}`,
              );
            }
          }
        }
      }
    }

    // --- Gate 2b: Pagefind index completeness ---
    const pagefindDir = join(siteDistDir, 'pagefind');
    const pagefindJs = join(pagefindDir, 'pagefind.js');
    const pagefindEntry = join(pagefindDir, 'pagefind-entry.json');
    if (!existsSync(pagefindJs) || statSync(pagefindJs).size === 0) {
      errors.push('[pagefind] Missing or empty site/dist/pagefind/pagefind.js');
    }
    if (!existsSync(pagefindEntry) || statSync(pagefindEntry).size === 0) {
      errors.push('[pagefind] Missing or empty site/dist/pagefind/pagefind-entry.json');
    }
    const pfIndexFiles = walkFiles(pagefindDir, (_full, name) => name.endsWith('.pf_index'));
    const pfFragFiles = walkFiles(pagefindDir, (_full, name) => name.endsWith('.pf_fragment'));
    if (pfIndexFiles.length === 0) {
      errors.push('[pagefind] Expected at least one .pf_index chunk under site/dist/pagefind/');
    }
    if (pfFragFiles.length === 0) {
      errors.push('[pagefind] Expected at least one .pf_fragment chunk under site/dist/pagefind/');
    }
  }

  // --- Gate 2a: Sidebar completeness (1:1 with handbook/*.md) ---
  const handbookMdFiles = walkFiles(handbookDir, (_full, name) => /\.mdx?$/i.test(name));
  stats.handbookPages = handbookMdFiles.length;
  const fileSlugs = new Set(
    handbookMdFiles.map((f) => {
      const rel = relative(docsDir, f).replace(/\\/g, '/').replace(/\.mdx?$/i, '');
      return rel.endsWith('/index') ? rel.slice(0, -'/index'.length) : rel;
    }),
  );

  const astroConfigSrc = readFileSync(astroConfigPath, 'utf8');
  const sidebarSlugs = new Set(extractSidebarSlugs(astroConfigSrc));
  stats.sidebarSlugs = sidebarSlugs.size;

  for (const slug of fileSlugs) {
    if (!sidebarSlugs.has(slug)) {
      errors.push(`[sidebar] Handbook page "${slug}" is not registered in site/astro.config.mjs sidebar`);
    }
  }
  for (const slug of sidebarSlugs) {
    if (!fileSlugs.has(slug)) {
      errors.push(`[sidebar] Sidebar slug "${slug}" in site/astro.config.mjs has no matching .md file`);
    }
  }

  // --- Gate 3: Bi-Directional CLI Parity against live dist/server/cli.js --help ---
  const cliJsPath = join(repoRoot, 'dist', 'server', 'cli.js');
  const referenceMdPath = join(handbookDir, 'reference.md');
  if (!existsSync(cliJsPath)) {
    errors.push(`[cli-parity] Built CLI missing at ${cliJsPath} (run "npm run build" first).`);
  } else if (!existsSync(referenceMdPath)) {
    errors.push(`[cli-parity] Missing ${referenceMdPath}`);
  } else {
    const cliHelp = execFileSync(process.execPath, [cliJsPath, '--help'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const refMd = readFileSync(referenceMdPath, 'utf8');
    const liveCli = extractCliTokensFromHelp(cliHelp);
    const docCli = extractCliTokensFromReference(refMd);

    stats.cliSubcommandsChecked = liveCli.subcommands.size;
    for (const sub of liveCli.subcommands) {
      if (!docCli.subcommands.has(sub)) {
        errors.push(`[cli-parity] CLI subcommand "charter-worlds ${sub}" from --help is missing in handbook/reference.md`);
      }
    }
    for (const sub of docCli.subcommands) {
      if (!liveCli.subcommands.has(sub)) {
        errors.push(`[cli-parity] Stale CLI subcommand "charter-worlds ${sub}" in handbook/reference.md does not exist in --help`);
      }
    }

    stats.cliFlagsChecked = liveCli.flags.size;
    for (const flag of liveCli.flags) {
      if (!docCli.flags.has(flag)) {
        errors.push(`[cli-parity] CLI flag "${flag}" from --help is missing in handbook/reference.md`);
      }
    }
    for (const flag of docCli.flags) {
      if (!liveCli.flags.has(flag)) {
        errors.push(`[cli-parity] Stale CLI flag "${flag}" in handbook/reference.md does not exist in --help`);
      }
    }
  }

  // --- Gate 4: 1:1 TownAuditFindingCode Coverage (30/30) ---
  const townAuditSrcPath = join(repoRoot, 'src', 'shared', 'town-audit.ts');
  const townAuditMdPath = join(handbookDir, 'town-audit.md');
  if (!existsSync(townAuditMdPath)) {
    errors.push(`[town-audit] Missing ${townAuditMdPath}`);
  } else {
    const canonicalCodes = extractCanonicalTownAuditCodes(readFileSync(townAuditSrcPath, 'utf8'));
    const canonicalSet = new Set(canonicalCodes);
    const townAuditMd = readFileSync(townAuditMdPath, 'utf8');
    stats.auditCodesVerified = canonicalCodes.length;

    for (const code of canonicalCodes) {
      if (!townAuditMd.includes(`\`${code}\``)) {
        errors.push(`[town-audit] Canonical TownAuditFindingCode "${code}" is missing from handbook/town-audit.md`);
      }
    }

    const documentedTableCodes = [
      ...townAuditMd.matchAll(/^\|\s*`([A-Z][A-Z0-9_]{3,})`\s*\|/gm),
    ].map((m) => m[1]);
    for (const docCode of documentedTableCodes) {
      if (!canonicalSet.has(docCode)) {
        errors.push(
          `[town-audit] Stale or unknown diagnostic code "${docCode}" listed in handbook/town-audit.md catalog table`,
        );
      }
    }
  }

  // --- Gate 5: Live Serializer Key Parity & Stale-Token Ban ---
  const engineExportsMdPath = join(handbookDir, 'engine-exports.md');
  const contractsMdPath = join(handbookDir, 'contracts-and-schemas.md');
  const projectInitUrl = pathToFileURL(join(repoRoot, 'dist', 'server', 'project-init.js')).href;
  const projectStoreUrl = pathToFileURL(join(repoRoot, 'dist', 'server', 'project-store.js')).href;
  const glbWriterUrl = pathToFileURL(join(repoRoot, 'dist', 'shared', 'glb-writer.js')).href;
  const engineExporterUrl = pathToFileURL(join(repoRoot, 'dist', 'server', 'engine-exporter.js')).href;

  if (!existsSync(engineExportsMdPath)) {
    errors.push(`[serializer-parity] Missing ${engineExportsMdPath}`);
  } else if (!existsSync(contractsMdPath)) {
    errors.push(`[serializer-parity] Missing ${contractsMdPath}`);
  } else {
    const engineMd = readFileSync(engineExportsMdPath, 'utf8');
    const contractsMd = readFileSync(contractsMdPath, 'utf8');

    const { initCharterWorkspace } = await import(projectInitUrl);
    const { ProjectStore } = await import(projectStoreUrl);
    const { buildRoomCollisionGlb } = await import(glbWriterUrl);
    const { exportEnginePack } = await import(engineExporterUrl);

    const tmpRoot = mkdtempSync(join(tmpdir(), 'cw-verify-docs-'));
    try {
      const initDir = join(tmpRoot, 'ws');
      await initCharterWorkspace({ targetDir: initDir, demo: true, living: true, force: true });
      const store = new ProjectStore({ worldsDir: join(initDir, 'worlds') });
      const loaded = store.getProject('cloister-chapel-demo');
      const project = loaded ? JSON.parse(JSON.stringify(loaded)) : null;
      const naveRoom = project?.rooms?.find((r) => r.id === 'chapel-nave');
      if (!project || !naveRoom || !naveRoom.neural?.bakedSplat?.walkGrid) {
        errors.push('[serializer-parity] Built Living Demo missing chapel-nave room or WalkGrid');
      } else {
        // Enrich one hostile, one hotspot, one exit, and one voice stem so every live serializer key is exercised
        const sentinel = naveRoom.occupants.find((o) => o.id === 'oathbound-sentinel');
        if (sentinel) {
          sentinel.engageOnEntry = true;
          sentinel.aggroRadiusMeters = 4.5;
          sentinel.lootItemIds = ['monastery-tonic'];
        }
        const sentinelAnchor = naveRoom.neural?.bakedSplat?.occupantAnchors?.['oathbound-sentinel'];
        if (sentinelAnchor?.standeeVisual) {
          sentinelAnchor.standeeVisual.turnaroundCalibration = {
            footBaselineRatio: 0.08,
            directionOrder: 'cw',
            azimuthOffsetDeg: 0,
          };
        }
        const ledgerIa = naveRoom.interactables?.find((ia) => ia.id === 'altar-ledger');
        if (ledgerIa) {
          ledgerIa.setsFlag = ledgerIa.setsFlag ?? 'verify_ledger_read';
          ledgerIa.requiresFlag = ledgerIa.requiresFlag ?? 'verify_courtyard_entered';
        }
        const ledgerPin = naveRoom.neural?.bakedSplat?.hotspotAnchors?.['altar-ledger'];
        if (ledgerPin && !ledgerPin.rpgTrigger) {
          ledgerPin.rpgTrigger = { verb: 'inspect' };
        }
        if (ledgerPin?.standeeVisual) {
          ledgerPin.standeeVisual.turnaroundCalibration = {
            footBaselineRatio: 0.08,
            directionOrder: 'cw',
            azimuthOffsetDeg: 0,
          };
        }
        const firstExit = (project.exits ?? []).find((e) => e.fromRoomId === 'chapel-nave' || e.toRoomId === 'chapel-nave');
        if (firstExit) {
          firstExit.requiresFlag = firstExit.requiresFlag ?? 'verify_portal_flag';
          firstExit.lockedMessage = firstExit.lockedMessage ?? 'Locked for verification.';
        }
        const voicesDir = join(initDir, 'worlds', project.id, 'voices');
        mkdirSync(voicesDir, { recursive: true });
        const wavBytes = Buffer.alloc(44, 0);
        wavBytes.write('RIFF', 0, 'ascii');
        wavBytes.writeUInt32LE(36, 4);
        wavBytes.write('WAVEfmt ', 8, 'ascii');
        wavBytes.writeUInt32LE(16, 16);
        wavBytes.writeUInt16LE(1, 20);
        wavBytes.writeUInt16LE(1, 22);
        wavBytes.writeUInt32LE(16000, 24);
        wavBytes.writeUInt32LE(32000, 28);
        wavBytes.writeUInt16LE(2, 32);
        wavBytes.writeUInt16LE(16, 34);
        wavBytes.write('data', 36, 'ascii');
        wavBytes.writeUInt32LE(0, 40);
        writeFileSync(join(voicesDir, 'verify-stem.wav'), wavBytes);
        const wavSha = createHash('sha256').update(wavBytes).digest('hex');
        if (project.rpg) {
          project.rpg.voiceStems = [
            ...(project.rpg.voiceStems ?? []),
            {
              id: 'verify-stem',
              contentKeySha256: wavSha,
              voiceId: 'af_heart',
              speed: 1.0,
              relativePath: 'voices/verify-stem.wav',
              mimeType: 'audio/wav',
              byteLength: wavBytes.byteLength,
              sha256: wavSha,
              captionText: 'Verification voice stem.',
            },
          ];
        }
        store.saveProject(project);

        const docKeys = extractEngineExportDocKeys(engineMd);

        const glbBytes = buildRoomCollisionGlb(naveRoom, naveRoom.neural.bakedSplat.walkGrid);
        const gltfJson = parseGlbJsonChunk(glbBytes);
        const occNode = (gltfJson.nodes ?? []).find((n) => n.name === 'CW_Occupant_oathbound-sentinel');
        const hotspotNode = (gltfJson.nodes ?? []).find((n) => n.name === 'CW_Hotspot_altar-ledger');
        if (!occNode?.extras || !hotspotNode?.extras) {
          errors.push('[serializer-parity] Expected CW_Occupant_oathbound-sentinel and CW_Hotspot_altar-ledger extras in GLB');
        } else {
          const liveOccGlbKeys = new Set([
            ...Object.keys(occNode.extras),
            ...(occNode.extras.combat_stats && typeof occNode.extras.combat_stats === 'object'
              ? Object.keys(occNode.extras.combat_stats)
              : []),
          ]);
          const liveHotspotGlbKeys = new Set([
            ...Object.keys(hotspotNode.extras),
            ...(hotspotNode.extras.propMachine && typeof hotspotNode.extras.propMachine === 'object'
              ? Object.keys(hotspotNode.extras.propMachine)
              : []),
          ]);
          const allLiveGlbKeys = new Set([...liveOccGlbKeys, ...liveHotspotGlbKeys]);
          stats.glbExtraKeysChecked = allLiveGlbKeys.size;

          for (const key of liveOccGlbKeys) {
            if (!docKeys.glbOccupantKeys.has(key)) {
              errors.push(`[serializer-parity] Live CW_Occupant_* GLB extras key "${key}" is undocumented in handbook/engine-exports.md`);
            }
          }
          for (const key of docKeys.glbOccupantKeys) {
            if (!liveOccGlbKeys.has(key)) {
              errors.push(`[serializer-parity] Stale CW_Occupant_* GLB extras key "${key}" in handbook/engine-exports.md does not exist in live output`);
            }
          }
          for (const key of liveHotspotGlbKeys) {
            if (!docKeys.glbHotspotKeys.has(key)) {
              errors.push(`[serializer-parity] Live CW_Hotspot_* GLB extras key "${key}" is undocumented in handbook/engine-exports.md`);
            }
          }
          for (const key of docKeys.glbHotspotKeys) {
            if (!liveHotspotGlbKeys.has(key)) {
              errors.push(`[serializer-parity] Stale CW_Hotspot_* GLB extras key "${key}" in handbook/engine-exports.md does not exist in live output`);
            }
          }
        }

        const exportRes = exportEnginePack(store, project.id, {
          target: 'godot',
          outDir: join(tmpRoot, 'godot-pack'),
          allowUnsolvable: true,
        });
        const manifest = exportRes.manifest;
        const liveManifestTopKeys = new Set(Object.keys(manifest));
        const manifestNave = manifest.rooms.find((r) => r.id === 'chapel-nave');
        const manifestOcc = manifestNave?.occupants.find((o) => o.occupantId === 'oathbound-sentinel');
        const manifestHotspot = manifestNave?.hotspots.find((h) => h.interactableId === 'altar-ledger');
        if (!manifestNave || !manifestOcc || !manifestHotspot) {
          errors.push('[serializer-parity] Expected chapel-nave room, oathbound-sentinel occupant, and altar-ledger hotspot in world.cw.json');
        } else {
          const liveRoomKeys = new Set(Object.keys(manifestNave));
          const liveOccKeys = new Set(Object.keys(manifestOcc));
          const liveHotspotKeys = new Set(Object.keys(manifestHotspot));
          const livePortalKeys = new Set(
            manifest.rooms.flatMap((r) => (r.portals ?? []).flatMap((p) => Object.keys(p))),
          );

          const requiredManifestKeys = new Set([
            ...liveManifestTopKeys,
            ...liveOccKeys,
            ...liveHotspotKeys,
          ]);
          stats.worldManifestKeysChecked = requiredManifestKeys.size;

          for (const key of liveManifestTopKeys) {
            if (!docKeys.manifestTopKeys.has(key)) {
              errors.push(`[serializer-parity] Live world.cw.json top-level key "${key}" is undocumented in handbook/engine-exports.md`);
            }
          }
          for (const key of docKeys.manifestTopKeys) {
            if (!liveManifestTopKeys.has(key)) {
              errors.push(`[serializer-parity] Stale world.cw.json top-level key "${key}" in handbook/engine-exports.md does not exist in live output`);
            }
          }
          for (const key of docKeys.manifestRoomKeys) {
            if (!liveRoomKeys.has(key)) {
              errors.push(`[serializer-parity] Stale world.cw.json room key "${key}" in handbook/engine-exports.md does not exist in live output`);
            }
          }
          for (const key of liveOccKeys) {
            if (!docKeys.manifestOccupantKeys.has(key)) {
              errors.push(`[serializer-parity] Live world.cw.json occupants[] key "${key}" is undocumented in handbook/engine-exports.md`);
            }
          }
          for (const key of docKeys.manifestOccupantKeys) {
            if (!liveOccKeys.has(key)) {
              errors.push(`[serializer-parity] Stale world.cw.json occupants[] key "${key}" in handbook/engine-exports.md does not exist in live output`);
            }
          }
          for (const key of liveHotspotKeys) {
            if (!docKeys.manifestHotspotKeys.has(key)) {
              errors.push(`[serializer-parity] Live world.cw.json hotspots[] key "${key}" is undocumented in handbook/engine-exports.md`);
            }
          }
          for (const key of docKeys.manifestHotspotKeys) {
            if (!liveHotspotKeys.has(key)) {
              errors.push(`[serializer-parity] Stale world.cw.json hotspots[] key "${key}" in handbook/engine-exports.md does not exist in live output`);
            }
          }
          for (const key of docKeys.manifestPortalKeys) {
            if (!livePortalKeys.has(key)) {
              errors.push(`[serializer-parity] Stale world.cw.json portals[] key "${key}" in handbook/engine-exports.md does not exist in live output`);
            }
          }
        }
        if (!contractsMd.includes('cw_schema_version') || !contractsMd.includes('cwSchemaVersion')) {
          errors.push('[serializer-parity] handbook/contracts-and-schemas.md must document cw_schema_version and cwSchemaVersion');
        }
      }
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  }

  // Banned stale tokens across handbook + site config + landing page + root READMEs + SHIP_GATE.md
  const rootReadmeFiles = existsSync(rootDocsDir)
    ? readdirSync(rootDocsDir)
        .filter((name) => /^README(?:\.[a-zA-Z-]+)?\.md$/.test(name))
        .sort()
        .map((name) => join(rootDocsDir, name))
    : [];
  const shipGatePath = join(rootDocsDir, 'SHIP_GATE.md');
  const siteStaleTargets = [
    ...handbookMdFiles,
    astroConfigPath,
    join(siteDir, 'src', 'site-config.ts'),
    join(siteDir, 'src', 'pages', 'index.astro'),
  ].filter((p) => existsSync(p));
  const staleScanTargets = [
    ...siteStaleTargets,
    ...rootReadmeFiles,
    ...(existsSync(shipGatePath) ? [shipGatePath] : []),
  ];

  const bannedGlobalRules = [
    { re: /`factionId`/, label: 'stale GLB/manifest key `factionId` (live key is `faction`)' },
    { re: /`combatBehavior`/, label: 'stale GLB/manifest key `combatBehavior` (live key is `ai_profile` / `aiProfile`)' },
    { re: /Charter Worlds v0\.8\.0/i, label: 'stale "Charter Worlds v0.8.0" version claim' },
  ];
  const siteOnlyRules = [
    { re: /\[SECURITY\.md\]\(SECURITY\.md\)/, label: 'broken relative [SECURITY.md](SECURITY.md) link' },
  ];

  const formatRelPath = (filePath) => {
    const relFromRoot = relative(repoRoot, filePath).replace(/\\/g, '/');
    if (!relFromRoot.startsWith('..') && !isAbsolute(relFromRoot) && !/^[a-zA-Z]:\//.test(relFromRoot)) {
      return relFromRoot;
    }
    const relFromDocs = relative(rootDocsDir, filePath).replace(/\\/g, '/');
    if (!relFromDocs.startsWith('..') && !isAbsolute(relFromDocs) && !/^[a-zA-Z]:\//.test(relFromDocs)) {
      return relFromDocs;
    }
    return relFromRoot;
  };

  for (const filePath of staleScanTargets) {
    const content = readFileSync(filePath, 'utf8');
    const rel = formatRelPath(filePath);
    for (const rule of bannedGlobalRules) {
      if (rule.re.test(content)) {
        errors.push(`[stale-token] ${rel}: found banned ${rule.label}`);
      }
    }
  }
  for (const filePath of siteStaleTargets) {
    const content = readFileSync(filePath, 'utf8');
    const rel = formatRelPath(filePath);
    for (const rule of siteOnlyRules) {
      if (rule.re.test(content)) {
        errors.push(`[stale-token] ${rel}: found banned ${rule.label}`);
      }
    }
  }

  for (const secFile of [securityMdPath, join(handbookDir, 'security.md')]) {
    if (!existsSync(secFile)) continue;
    const content = readFileSync(secFile, 'utf8');
    const rel = formatRelPath(secFile);
    if (/users\.noreply\.github\.com/i.test(content)) {
      errors.push(`[stale-token] ${rel}: contains bouncing users.noreply.github.com vulnerability contact`);
    }
  }

  // --- Cross-file metric & package.json version consistency check ---
  const pkgJsonPath = existsSync(join(rootDocsDir, 'package.json'))
    ? join(rootDocsDir, 'package.json')
    : join(repoRoot, 'package.json');
  const expectedPkgVersion = existsSync(pkgJsonPath)
    ? JSON.parse(readFileSync(pkgJsonPath, 'utf8')).version
    : null;

  const metricTargets = [
    ...rootReadmeFiles,
    ...(existsSync(shipGatePath) ? [shipGatePath] : []),
    ...handbookMdFiles,
  ];
  const observedMetrics = {
    vitestSuites: new Map(),
    vitestTests: new Map(),
    coverageStatements: new Map(),
    coverageBranches: new Map(),
  };

  for (const filePath of metricTargets) {
    const content = readFileSync(filePath, 'utf8');
    const rel = formatRelPath(filePath);

    if (expectedPkgVersion) {
      for (const claimedVersion of extractDocVersionClaims(content)) {
        if (claimedVersion !== expectedPkgVersion) {
          errors.push(
            `[metric-consistency] ${rel}: version claim "${claimedVersion}" does not match package.json version "${expectedPkgVersion}"`,
          );
        }
      }
    }

    const fileMetrics = extractDocMetrics(content);
    for (const [metricName, values] of Object.entries(fileMetrics)) {
      const bucket = observedMetrics[metricName];
      for (const val of values) {
        if (!bucket.has(val)) bucket.set(val, new Set());
        bucket.get(val).add(rel);
      }
    }
  }

  for (const [metricName, valueMap] of Object.entries(observedMetrics)) {
    if (valueMap.size > 1) {
      const summary = [...valueMap.entries()]
        .map(([val, files]) => `${val} (${[...files].join(', ')})`)
        .join(' vs ');
      errors.push(`[metric-consistency] Conflicting ${metricName} across docs: ${summary}`);
    }
  }

  // --- Gate 7a: Benchmark license parity (bench/colab/README.md vs eval-matrix.json) ---
  if (existsSync(evalMatrixPath) && existsSync(benchReadmePath)) {
    const evalMatrix = JSON.parse(readFileSync(evalMatrixPath, 'utf8'));
    const models = Array.isArray(evalMatrix?.models) ? evalMatrix.models : [];
    stats.benchModelsChecked = models.length;
    const nonCommercialModels = models.filter(
      (m) => typeof m?.license === 'string' && /CC-BY-NC|non-commercial|research/i.test(m.license),
    );
    if (nonCommercialModels.length > 0) {
      const benchReadme = readFileSync(benchReadmePath, 'utf8');
      const relBenchReadme = formatRelPath(benchReadmePath);
      if (/\bthree\s+Apache-2\.0\b/i.test(benchReadme)) {
        errors.push(
          `[bench-license] ${relBenchReadme}: claims three Apache-2.0 candidates despite non-commercial model(s) in eval-matrix.json`,
        );
      }
      for (const model of nonCommercialModels) {
        if (!benchReadme.includes(model.license)) {
          errors.push(
            `[bench-license] ${relBenchReadme}: missing non-commercial license notice "${model.license}" for model "${model.id}"`,
          );
        }
      }
    }
  }

  // --- Gate 7b: Release metric parity across current release docs (excluding historical CHANGELOG.md) ---
  const translatedReadmeNames = existsSync(rootDocsDir)
    ? readdirSync(rootDocsDir)
        .filter((name) => /^README\.[^.]+\.md$/.test(name))
        .sort()
    : [];
  const releaseMetricTargets = [
    ...new Set(
      [
        join(rootDocsDir, 'README.md'),
        ...translatedReadmeNames.map((name) => join(rootDocsDir, name)),
        shipGatePath,
        join(rootDocsDir, 'SCORECARD.md'),
        securityMdPath,
        join(handbookDir, 'security.md'),
      ].filter((p) => existsSync(p)),
    ),
  ];
  stats.releaseDocsChecked = releaseMetricTargets.length;

  const staleReleaseMetricRules = [
    {
      re: /(?<![0-9.])(?:429\/429|431\/431)(?![0-9])/,
      label: 'stale pre-Wave-1 Vitest count "429/429" or "431/431" (current count is 559/559)',
    },
    {
      re: /(?<![0-9.])`?(?:429|431)`?\s+Vitest\b/i,
      label: 'stale pre-Wave-1 Vitest count "429 Vitest" or "431 Vitest" (current count is 559)',
    },
    {
      re: /(?<![0-9.])`?(?:80|86)`?[\s\u00a0]+(?:dual-theme|audits?\b|auditorías|auditorias|ऑडिट|件の監査|次审核)/i,
      label: 'stale WCAG audit count "80" or "86" (current count is 87)',
    },
    {
      re: /`(?:80|86)`\s*\(`(?:50|56)`\s+Studio\/Player/i,
      label: 'stale WCAG audit breakdown (current breakdown is 87 (57 Studio/Player...))',
    },
  ];

  for (const docPath of releaseMetricTargets) {
    const content = readFileSync(docPath, 'utf8');
    const rel = formatRelPath(docPath);
    for (const rule of staleReleaseMetricRules) {
      if (rule.re.test(content)) {
        errors.push(`[release-metrics] ${rel}: found ${rule.label}`);
      }
    }
  }

  // --- Gate 7c: README.*.md hero tagline translation parity (line 10) ---
  const englishReadmePath = join(rootDocsDir, 'README.md');
  if (existsSync(englishReadmePath) && translatedReadmeNames.length > 0) {
    const englishHeroLine = (readFileSync(englishReadmePath, 'utf8').split(/\r?\n/)[9] ?? '').trim();
    const requiredHeroTokens = ['3DGS', 'Apache-2.0', '-18 LUFS', '26.39 KiB', 'cw_schema_version: "1.0"'];
    stats.readmeTranslationsChecked = translatedReadmeNames.length;

    for (const name of translatedReadmeNames) {
      const translatedPath = join(rootDocsDir, name);
      const translatedHeroLine = (readFileSync(translatedPath, 'utf8').split(/\r?\n/)[9] ?? '').trim();
      const rel = formatRelPath(translatedPath);
      if (!translatedHeroLine || translatedHeroLine === englishHeroLine) {
        errors.push(`[readme-i18n] ${rel}: line 10 hero tagline is untranslated (matches README.md:L10)`);
        continue;
      }
      for (const token of requiredHeroTokens) {
        if (!translatedHeroLine.includes(token)) {
          errors.push(`[readme-i18n] ${rel}: line 10 hero tagline is missing required token "${token}"`);
        }
      }
    }
  }

  // --- Gate 6: JSON & JSONC Code-Fence Validation ---
  const allDocMdFiles = walkFiles(docsDir, (_full, name) => /\.mdx?$/i.test(name));
  for (const mdFile of allDocMdFiles) {
    const rel = formatRelPath(mdFile);
    const blocks = extractJsonFences(readFileSync(mdFile, 'utf8'));
    for (const block of blocks) {
      stats.jsonFencesValidated++;
      if (block.unclosed) {
        errors.push(`[json-fence] ${rel}:${block.startLine}: unclosed \`\`\`${block.lang} fence`);
        continue;
      }
      try {
        const parseSource = block.lang === 'jsonc' ? stripJsoncComments(block.content) : block.content;
        JSON.parse(parseSource);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`[json-fence] ${rel}:${block.startLine}: invalid ${block.lang.toUpperCase()} block (${msg})`);
      }
    }
  }

  return { ok: errors.length === 0, errors, stats };
}

const CLI_USAGE = `Usage: node scripts/verify-site-docs.mjs [options]

Verifies built Starlight handbook HTML links, anchors, Pagefind index, sidebar
parity, CLI parity, TownAuditFindingCode coverage, serializer keys, and JSON fences.

Options:
  --json      Emit structured JSON on stdout for both pass and fail results
  -h, --help  Show this help message and exit`;

function parseCliArgs(argv) {
  const opts = { help: false, json: false };
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

const isCliInvocation =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isCliInvocation) {
  const rawArgs = process.argv.slice(2);
  if (rawArgs.includes('--help') || rawArgs.includes('-h')) {
    console.log(CLI_USAGE);
    process.exit(0);
  }
  let opts;
  try {
    opts = parseCliArgs(rawArgs);
  } catch (err) {
    console.error(`[verify-site-docs] ${err instanceof Error ? err.message : String(err)}`);
    console.error(CLI_USAGE);
    process.exit(1);
  }
  const result = await verifySiteDocs({ requireBuiltSite: true });
  if (!result.ok) {
    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            status: 'VERIFY_SITE_DOCS_FAILED',
            errors: result.errors,
            ...result.stats,
          },
          null,
          2,
        ),
      );
    } else {
      console.error('[verify-site-docs] FAILED with', result.errors.length, 'error(s):');
      for (const err of result.errors) {
        console.error('  -', err);
      }
    }
    process.exit(1);
  }
  console.log(
    JSON.stringify(
      {
        status: 'VERIFY_SITE_DOCS_OK',
        ...result.stats,
      },
      null,
      2,
    ),
  );
}
