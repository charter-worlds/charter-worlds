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
// 7. Benchmark license parity (bench/colab/README.md vs eval-matrix.json), v1.0.0 release metric parity, and README.*.md hero tagline localization

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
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

export function extractJsonFences(markdownSource) {
  const lines = markdownSource.split(/\r?\n/);
  const blocks = [];
  let inJson = false;
  let startLine = 0;
  let buf = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!inJson) {
      if (/^```json\s*$/i.test(line.trim())) {
        inJson = true;
        startLine = i + 1;
        buf = [];
      }
    } else if (/^```\s*$/.test(line.trim())) {
      blocks.push({ startLine, content: buf.join('\n') });
      inJson = false;
      buf = [];
    } else {
      buf.push(line);
    }
  }
  if (inJson) {
    blocks.push({ startLine, content: buf.join('\n'), unclosed: true });
  }
  return blocks;
}

export async function verifySiteDocs(options = {}) {
  const repoRoot = resolve(options.repoRoot ?? DEFAULT_REPO_ROOT);
  const releaseDocsRoot = resolve(options.releaseDocsRoot ?? repoRoot);
  const siteDir = resolve(options.siteDir ?? join(repoRoot, 'site'));
  const siteDistDir = resolve(options.siteDistDir ?? join(siteDir, 'dist'));
  const docsDir = resolve(options.docsDir ?? join(siteDir, 'src', 'content', 'docs'));
  const handbookDir = resolve(options.handbookDir ?? join(docsDir, 'handbook'));
  const astroConfigPath = resolve(options.astroConfigPath ?? join(siteDir, 'astro.config.mjs'));
  const securityMdPath = resolve(options.securityMdPath ?? join(releaseDocsRoot, 'SECURITY.md'));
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

    const usageSubcommands = new Set();
    for (const line of cliHelp.split(/\r?\n/)) {
      const m = /^\s+charter-worlds\s+([a-z][a-z0-9-]*(?:\s+(?:colmap|player|engine|export|import|inspect))?)\b/.exec(
        line,
      );
      if (m) usageSubcommands.add(m[1]);
    }
    stats.cliSubcommandsChecked = usageSubcommands.size;
    for (const sub of usageSubcommands) {
      if (!refMd.includes(`charter-worlds ${sub}`)) {
        errors.push(`[cli-parity] CLI subcommand "charter-worlds ${sub}" from --help is missing in handbook/reference.md`);
      }
    }

    const cliFlags = new Set([...cliHelp.matchAll(/(?<![a-zA-Z0-9-])(--[a-z][a-z0-9-]*)/g)].map((m) => m[1]));
    stats.cliFlagsChecked = cliFlags.size;
    for (const flag of cliFlags) {
      if (!refMd.includes(flag)) {
        errors.push(`[cli-parity] CLI flag "${flag}" from --help is missing in handbook/reference.md`);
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
        // Enrich one hostile with all optional combat extras so every live serializer key is exercised
        const sentinel = naveRoom.occupants.find((o) => o.id === 'oathbound-sentinel');
        if (sentinel) {
          sentinel.engageOnEntry = true;
          sentinel.aggroRadiusMeters = 4.5;
          sentinel.lootItemIds = ['monastery-tonic'];
        }
        store.saveProject(project);

        const glbBytes = buildRoomCollisionGlb(naveRoom, naveRoom.neural.bakedSplat.walkGrid);
        const gltfJson = parseGlbJsonChunk(glbBytes);
        const occNode = (gltfJson.nodes ?? []).find((n) => n.name === 'CW_Occupant_oathbound-sentinel');
        const hotspotNode = (gltfJson.nodes ?? []).find((n) => n.name === 'CW_Hotspot_altar-ledger');
        if (!occNode?.extras || !hotspotNode?.extras) {
          errors.push('[serializer-parity] Expected CW_Occupant_oathbound-sentinel and CW_Hotspot_altar-ledger extras in GLB');
        } else {
          const glbKeys = new Set([...Object.keys(occNode.extras), ...Object.keys(hotspotNode.extras)]);
          stats.glbExtraKeysChecked = glbKeys.size;
          for (const key of glbKeys) {
            if (!engineMd.includes(`\`${key}\``) && !engineMd.includes(key)) {
              errors.push(`[serializer-parity] Live GLB extras key "${key}" is undocumented in handbook/engine-exports.md`);
            }
          }
        }

        const exportRes = exportEnginePack(store, project.id, {
          target: 'godot',
          outDir: join(tmpRoot, 'godot-pack'),
        });
        const manifest = exportRes.manifest;
        const manifestTopKeys = Object.keys(manifest);
        const manifestNave = manifest.rooms.find((r) => r.id === 'chapel-nave');
        const manifestOcc = manifestNave?.occupants.find((o) => o.occupantId === 'oathbound-sentinel');
        const manifestHotspot = manifestNave?.hotspots.find((h) => h.interactableId === 'altar-ledger');
        if (!manifestNave || !manifestOcc || !manifestHotspot) {
          errors.push('[serializer-parity] Expected chapel-nave room, oathbound-sentinel occupant, and altar-ledger hotspot in world.cw.json');
        }
        const requiredManifestKeys = new Set([
          ...manifestTopKeys,
          ...(manifestOcc ? Object.keys(manifestOcc) : []),
          ...(manifestHotspot ? Object.keys(manifestHotspot) : []),
        ]);
        stats.worldManifestKeysChecked = requiredManifestKeys.size;
        for (const key of requiredManifestKeys) {
          if (!engineMd.includes(key)) {
            errors.push(`[serializer-parity] Live world.cw.json key "${key}" is undocumented in handbook/engine-exports.md`);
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

  // Banned stale tokens across handbook + site config + landing page
  const staleScanTargets = [
    ...handbookMdFiles,
    astroConfigPath,
    join(siteDir, 'src', 'site-config.ts'),
    join(siteDir, 'src', 'pages', 'index.astro'),
  ].filter((p) => existsSync(p));

  const bannedGlobalRules = [
    { re: /`factionId`/, label: 'stale GLB/manifest key `factionId` (live key is `faction`)' },
    { re: /`combatBehavior`/, label: 'stale GLB/manifest key `combatBehavior` (live key is `ai_profile` / `aiProfile`)' },
    { re: /Charter Worlds v0\.8\.0/i, label: 'stale "Charter Worlds v0.8.0" version claim' },
    { re: /\[SECURITY\.md\]\(SECURITY\.md\)/, label: 'broken relative [SECURITY.md](SECURITY.md) link' },
  ];

  for (const filePath of staleScanTargets) {
    const content = readFileSync(filePath, 'utf8');
    const rel = relative(repoRoot, filePath).replace(/\\/g, '/');
    for (const rule of bannedGlobalRules) {
      if (rule.re.test(content)) {
        errors.push(`[stale-token] ${rel}: found banned ${rule.label}`);
      }
    }
  }

  for (const secFile of [securityMdPath, join(handbookDir, 'security.md')]) {
    if (!existsSync(secFile)) continue;
    const content = readFileSync(secFile, 'utf8');
    const rel = relative(repoRoot, secFile).replace(/\\/g, '/');
    if (/users\.noreply\.github\.com/i.test(content)) {
      errors.push(`[stale-token] ${rel}: contains bouncing users.noreply.github.com vulnerability contact`);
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
      const relBenchReadme = relative(repoRoot, benchReadmePath).replace(/\\/g, '/');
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
  const translatedReadmeNames = existsSync(releaseDocsRoot)
    ? readdirSync(releaseDocsRoot)
        .filter((name) => /^README\.[^.]+\.md$/.test(name))
        .sort()
    : [];
  const releaseMetricTargets = [
    ...new Set(
      [
        join(releaseDocsRoot, 'README.md'),
        ...translatedReadmeNames.map((name) => join(releaseDocsRoot, name)),
        join(releaseDocsRoot, 'SHIP_GATE.md'),
        join(releaseDocsRoot, 'SCORECARD.md'),
        securityMdPath,
        join(handbookDir, 'security.md'),
      ].filter((p) => existsSync(p)),
    ),
  ];
  stats.releaseDocsChecked = releaseMetricTargets.length;

  const staleReleaseMetricRules = [
    {
      re: /(?<![0-9.])429\/429(?![0-9])/,
      label: 'stale v1.0.0-rc.2 Vitest count "429/429" (v1.0.0 GA is 431/431)',
    },
    {
      re: /(?<![0-9.])`?429`?\s+Vitest\b/i,
      label: 'stale v1.0.0-rc.2 Vitest count "429 Vitest" (v1.0.0 GA is 431)',
    },
    {
      re: /(?<![0-9.])`?80`?[\s\u00a0]+(?:dual-theme|audits?\b|auditorías|auditorias|ऑडिट|件の監査|次审核)/i,
      label: 'stale v1.0.0-rc.2 WCAG audit count "80" (v1.0.0 GA is 86)',
    },
    {
      re: /`80`\s*\(`50`\s+Studio\/Player/i,
      label: 'stale v1.0.0-rc.2 WCAG audit breakdown "80 (50 Studio/Player...)" (v1.0.0 GA is 86 (56 Studio/Player...))',
    },
  ];

  for (const docPath of releaseMetricTargets) {
    const content = readFileSync(docPath, 'utf8');
    const rel = relative(repoRoot, docPath).replace(/\\/g, '/');
    for (const rule of staleReleaseMetricRules) {
      if (rule.re.test(content)) {
        errors.push(`[release-metrics] ${rel}: found ${rule.label}`);
      }
    }
  }

  // --- Gate 7c: README.*.md hero tagline translation parity (line 10) ---
  const englishReadmePath = join(releaseDocsRoot, 'README.md');
  if (existsSync(englishReadmePath) && translatedReadmeNames.length > 0) {
    const englishHeroLine = (readFileSync(englishReadmePath, 'utf8').split(/\r?\n/)[9] ?? '').trim();
    const requiredHeroTokens = ['3DGS', 'Apache-2.0', '-18 LUFS', '26.39 KiB', 'cw_schema_version: "1.0"'];
    stats.readmeTranslationsChecked = translatedReadmeNames.length;

    for (const name of translatedReadmeNames) {
      const translatedPath = join(releaseDocsRoot, name);
      const translatedHeroLine = (readFileSync(translatedPath, 'utf8').split(/\r?\n/)[9] ?? '').trim();
      const rel = relative(repoRoot, translatedPath).replace(/\\/g, '/');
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

  // --- Gate 6: JSON Code-Fence Validation ---
  const allDocMdFiles = walkFiles(docsDir, (_full, name) => /\.mdx?$/i.test(name));
  for (const mdFile of allDocMdFiles) {
    const rel = relative(repoRoot, mdFile).replace(/\\/g, '/');
    const blocks = extractJsonFences(readFileSync(mdFile, 'utf8'));
    for (const block of blocks) {
      stats.jsonFencesValidated++;
      if (block.unclosed) {
        errors.push(`[json-fence] ${rel}:${block.startLine}: unclosed \`\`\`json fence`);
        continue;
      }
      try {
        JSON.parse(block.content);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`[json-fence] ${rel}:${block.startLine}: invalid JSON block (${msg})`);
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
