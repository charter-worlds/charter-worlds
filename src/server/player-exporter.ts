// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/player-exporter.ts
// Static standalone Web Player exporter (folder + itch.io .zip) and read-only loopback player server.
// Strictly server-side; enforces identical --commercial-only / --strip-nc license gates as .cwbundle.tgz.

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileContentPack } from '../shared/rpg-compile.js';
import {
  serializeCharterContentPack,
  type BundleManifest,
  type BundleManifestFileEntry,
  type BundleOmittedAsset,
  type WalkWorldProject,
} from '../shared/schema.js';
import {
  SECURITY_HEADERS,
  buildAllowedHostSet,
  isAllowedHostHeader,
  logServerEvent,
  resolveContainedPath,
  type LogLevel,
} from './path-guard.js';
import { ProjectStore } from './project-store.js';
import {
  TarBundleError,
  collectExportProjectAssets,
  runExportPreflightGate,
  verifyAndDecodeProjectBundle,
} from './tar-bundle.js';
import { encodeDeterministicZip, encodeDeterministicZipAsync, type ZipEntryInput } from './zip-writer.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(THIS_DIR, '../..');

export const PLAYER_SERVER_CSP =
  "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

export const PLAYER_SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  ...SECURITY_HEADERS,
  'Content-Security-Policy': PLAYER_SERVER_CSP,
});

const PLAYER_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.spz': 'application/octet-stream',
  '.ply': 'application/octet-stream',
};

export interface ExportStaticPlayerOptions {
  outDir?: string;
  zipPath?: string;
  returnZipBuffer?: boolean;
  commercialOnly?: boolean;
  stripNc?: boolean;
  allowUnsolvable?: boolean;
  exportedAt?: string;
  playerDistDir?: string;
}

export interface ExportStaticPlayerResult {
  projectId: string;
  projectName: string;
  fileCount: number;
  outDir?: string;
  zipPath?: string;
  zipBuffer?: Buffer;
  zipSha256?: string;
  zipBytes?: number;
  manifest: BundleManifest;
  omittedAssets: BundleOmittedAsset[];
}

export interface StartPlayerServerOptions {
  target: string;
  host?: string;
  port?: number;
  allowNonLoopback?: boolean;
  allowedHosts?: readonly string[];
  dataDir?: string;
  playerDistDir?: string;
  logLevel?: LogLevel;
  version?: string;
}

export interface PlayerServerInstance {
  server: Server;
  url: string;
  host: string;
  port: number;
  projectId: string;
  projectName: string;
  sourceKind: 'bundle' | 'project';
  close(): Promise<void>;
}

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function readPlayerPackageVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(resolve(PACKAGE_ROOT, 'package.json'), 'utf8')) as {
      version?: string;
    };
    return typeof pkg.version === 'string' && pkg.version ? pkg.version : '0.1.0';
  } catch {
    return '0.1.0';
  }
}

export function resolvePlayerDistDir(customDir?: string): string {
  const dir = resolve(customDir ?? resolve(PACKAGE_ROOT, 'dist/player'));
  if (!existsSync(dir) || !existsSync(resolve(dir, 'index.html'))) {
    throw new Error(
      `Standalone player assets not found at "${dir}". Run "npm run build:player" first.`,
    );
  }
  return realpathSync(dir);
}

function collectPlayerDistEntries(playerDistReal: string): ZipEntryInput[] {
  const entries: ZipEntryInput[] = [];
  const stack: string[] = [playerDistReal];

  while (stack.length > 0) {
    const cur = stack.pop()!;
    const dirEntries = readdirSync(cur, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const entry of dirEntries) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.map')) continue;
        const relPosix = relative(playerDistReal, full).replace(/\\/g, '/');
        entries.push({ path: relPosix, data: readFileSync(full) });
      }
    }
  }

  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return entries;
}

const RPG_CHUNK_PATH_RE = /^assets\/rpg-engine-.*\.js$/;

/**
 * Exports a self-contained static Web Player folder (`--out`) and/or itch.io-ready PKZIP archive (`--zip`)
 * with `index.html` at root and relative `./` asset URLs.
 *
 * Pure walkthrough worlds (`compileContentPack(project) === null`) strictly omit `assets/rpg-engine-*.js`
 * and `rpg/` so exported bundles carry zero RPG runtime bytes. RPG-enabled worlds include
 * `assets/rpg-engine-*.js` and `rpg/content-pack.json` with verified SHA-256 entries in `bundle-manifest.json`.
 */
function prepareStaticPlayerEntries(
  store: ProjectStore,
  projectId: string,
  options: ExportStaticPlayerOptions,
): {
  collected: ReturnType<typeof collectExportProjectAssets>;
  finalManifest: BundleManifest;
  allEntries: ZipEntryInput[];
  resolvedOutDir?: string;
} {
  const collected = collectExportProjectAssets(store, projectId, {
    commercialOnly: options.commercialOnly,
    stripNc: options.stripNc,
    exportedAt: options.exportedAt,
  });
  const { auditSummary } = runExportPreflightGate(collected.project, {
    allowUnsolvable: options.allowUnsolvable,
  });

  const compiledRpg = compileContentPack(collected.project);
  const playerDistReal = resolvePlayerDistDir(options.playerDistDir);
  const playerEntries = collectPlayerDistEntries(playerDistReal).filter((entry) => {
    if (compiledRpg !== null) return true;
    return !RPG_CHUNK_PATH_RE.test(entry.path) && !entry.path.startsWith('rpg/');
  });

  const byPath = new Map<string, Buffer>();
  for (const entry of playerEntries) {
    byPath.set(entry.path, Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data));
  }
  for (const entry of collected.entries) {
    if (compiledRpg === null && entry.path.startsWith('voices/')) continue;
    byPath.set(entry.path, entry.data);
  }

  let finalManifest: BundleManifest =
    compiledRpg === null
      ? {
          ...collected.manifest,
          files: collected.manifest.files.filter((f) => !f.path.startsWith('voices/')),
          auditSummary,
        }
      : {
          ...collected.manifest,
          auditSummary,
        };
  if (compiledRpg === null) {
    byPath.set(
      'bundle-manifest.json',
      Buffer.from(JSON.stringify(finalManifest, null, 2) + '\n', 'utf8'),
    );
  }
  if (compiledRpg !== null) {
    const rpgPackPath = 'rpg/content-pack.json';
    const validatedRpgPack = serializeCharterContentPack(compiledRpg);
    const rpgPackBuf = Buffer.from(JSON.stringify(validatedRpgPack, null, 2) + '\n', 'utf8');
    byPath.set(rpgPackPath, rpgPackBuf);

    const extraManifestFiles: BundleManifestFileEntry[] = [
      {
        path: rpgPackPath,
        sha256: sha256Hex(rpgPackBuf),
        byteLength: rpgPackBuf.byteLength,
        license: 'MIT',
        commercialUseAllowed: true,
      },
    ];
    for (const entry of playerEntries) {
      if (RPG_CHUNK_PATH_RE.test(entry.path)) {
        const buf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
        extraManifestFiles.push({
          path: entry.path,
          sha256: sha256Hex(buf),
          byteLength: buf.byteLength,
          license: 'MIT',
          commercialUseAllowed: true,
        });
      }
    }

    const mergedFiles = [...collected.manifest.files, ...extraManifestFiles].sort((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    );
    finalManifest = {
      ...collected.manifest,
      files: mergedFiles,
      auditSummary,
    };
    byPath.set(
      'bundle-manifest.json',
      Buffer.from(JSON.stringify(finalManifest, null, 2) + '\n', 'utf8'),
    );
  }

  const allEntries: ZipEntryInput[] = [...byPath.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, data]) => ({ path, data }));

  let resolvedOutDir: string | undefined;
  if (options.outDir) {
    const outTarget = resolve(options.outDir);
    mkdirSync(outTarget, { recursive: true });
    const outReal = realpathSync(outTarget);
    for (const entry of allEntries) {
      const dest = resolveContainedPath(outReal, entry.path);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, entry.data);
    }
    resolvedOutDir = outReal;
  }

  return { collected, finalManifest, allEntries, resolvedOutDir };
}

export function exportStaticPlayer(
  store: ProjectStore,
  projectId: string,
  options: ExportStaticPlayerOptions,
): ExportStaticPlayerResult {
  const { collected, finalManifest, allEntries, resolvedOutDir } = prepareStaticPlayerEntries(
    store,
    projectId,
    options,
  );

  let zipBuffer: Buffer | undefined;
  let zipSha256: string | undefined;
  let zipBytes: number | undefined;
  let resolvedZipPath: string | undefined;

  if (options.zipPath || options.returnZipBuffer) {
    zipBuffer = encodeDeterministicZip(allEntries);
    zipSha256 = sha256Hex(zipBuffer);
    zipBytes = zipBuffer.byteLength;
    if (options.zipPath) {
      resolvedZipPath = resolve(options.zipPath);
      mkdirSync(dirname(resolvedZipPath), { recursive: true });
      writeFileSync(resolvedZipPath, zipBuffer);
    }
  }

  return {
    projectId: collected.project.id,
    projectName: collected.project.name,
    fileCount: allEntries.length,
    outDir: resolvedOutDir,
    zipPath: resolvedZipPath,
    zipBuffer: options.returnZipBuffer ? zipBuffer : undefined,
    zipSha256,
    zipBytes,
    manifest: finalManifest,
    omittedAssets: finalManifest.omittedAssets,
  };
}

/** Non-blocking async variant of `exportStaticPlayer` offloading PKZIP DEFLATE off the event loop. */
export async function exportStaticPlayerAsync(
  store: ProjectStore,
  projectId: string,
  options: ExportStaticPlayerOptions,
): Promise<ExportStaticPlayerResult> {
  const { collected, finalManifest, allEntries, resolvedOutDir } = prepareStaticPlayerEntries(
    store,
    projectId,
    options,
  );

  let zipBuffer: Buffer | undefined;
  let zipSha256: string | undefined;
  let zipBytes: number | undefined;
  let resolvedZipPath: string | undefined;

  if (options.zipPath || options.returnZipBuffer) {
    zipBuffer = await encodeDeterministicZipAsync(allEntries);
    zipSha256 = sha256Hex(zipBuffer);
    zipBytes = zipBuffer.byteLength;
    if (options.zipPath) {
      resolvedZipPath = resolve(options.zipPath);
      mkdirSync(dirname(resolvedZipPath), { recursive: true });
      writeFileSync(resolvedZipPath, zipBuffer);
    }
  }

  return {
    projectId: collected.project.id,
    projectName: collected.project.name,
    fileCount: allEntries.length,
    outDir: resolvedOutDir,
    zipPath: resolvedZipPath,
    zipBuffer: options.returnZipBuffer ? zipBuffer : undefined,
    zipSha256,
    zipBytes,
    manifest: finalManifest,
    omittedAssets: finalManifest.omittedAssets,
  };
}

function sendPlayerResponse(
  res: ServerResponse,
  method: string,
  status: number,
  contentType: string,
  body: Buffer | string,
  extraHeaders?: Record<string, string>,
): void {
  const buf = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  res.writeHead(status, {
    ...PLAYER_SECURITY_HEADERS,
    'Content-Type': contentType,
    'Content-Length': buf.byteLength,
    ...(extraHeaders ?? {}),
  });
  if (method === 'HEAD') {
    res.end();
    return;
  }
  res.end(buf);
}

function findDeclaredAnchorFilename(project: WalkWorldProject, relPath: string): string | null {
  for (const room of project.rooms) {
    const candidates = [
      room.neural.canonicalAnchor,
      room.neural.architecturalAnchor,
      ...Object.values(room.neural.entryAnchors ?? {}),
      ...Object.values(room.neural.variantAnchors ?? {}),
    ];
    for (const anchor of candidates) {
      if (anchor?.relativePath === relPath && anchor.relativePath.startsWith('anchors/')) {
        return anchor.relativePath.slice('anchors/'.length);
      }
    }
  }
  return null;
}

function findDeclaredSpriteFilename(project: WalkWorldProject, relPath: string): string | null {
  if (!relPath.startsWith('sprites/')) return null;
  for (const room of project.rooms) {
    const splat = room.neural.bakedSplat;
    if (!splat) continue;
    for (const anchor of Object.values(splat.occupantAnchors ?? {})) {
      if (anchor.standeeVisual?.relativePath === relPath) {
        return relPath.slice('sprites/'.length);
      }
    }
    for (const pin of Object.values(splat.hotspotAnchors ?? {})) {
      if (pin.standeeVisual?.relativePath === relPath) {
        return relPath.slice('sprites/'.length);
      }
      for (const st of pin.propMachine?.states ?? []) {
        if (st.standeeVisual?.relativePath === relPath) {
          return relPath.slice('sprites/'.length);
        }
      }
    }
  }
  return null;
}

function findDeclaredVoiceFilename(project: WalkWorldProject, relPath: string): string | null {
  if (!relPath.startsWith('voices/')) return null;
  for (const stem of project.rpg?.voiceStems ?? []) {
    if (stem.relativePath === relPath) {
      return relPath.slice('voices/'.length);
    }
  }
  return null;
}

/**
 * Starts a read-only local HTTP server (`127.0.0.1` by default) serving the zero-React Web Player
 * for either a `.cwbundle.tgz` archive (verified strictly in RAM with zero disk extraction)
 * or a local workspace project ID.
 */
export async function startPlayerServer(
  options: StartPlayerServerOptions,
): Promise<PlayerServerInstance> {
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 4315;
  const allowedHosts = buildAllowedHostSet({
    bindHost: host,
    allowNonLoopback: options.allowNonLoopback,
    allowedHosts: options.allowedHosts,
  });
  const startedAtMs = Date.now();
  const serviceVersion = options.version ?? readPlayerPackageVersion();
  const playerDistReal = resolvePlayerDistDir(options.playerDistDir);
  const staticDistAssets = new Map<string, { data: Buffer; mime: string }>();
  for (const entry of collectPlayerDistEntries(playerDistReal)) {
    const buf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const mime = PLAYER_MIME_TYPES[extname(entry.path).toLowerCase()] ?? 'application/octet-stream';
    staticDistAssets.set(entry.path, { data: buf, mime });
  }

  const resolvedCandidate = resolve(options.target);
  const looksLikeBundleFile =
    options.target.endsWith('.cwbundle.tgz') ||
    options.target.endsWith('.tgz') ||
    (existsSync(resolvedCandidate) && statSync(resolvedCandidate).isFile());

  let sourceKind: 'bundle' | 'project';
  let projectId: string;
  let projectName: string;
  let bundleFiles: Map<string, Buffer> | null = null;
  let projectStore: ProjectStore | null = null;

  if (looksLikeBundleFile) {
    if (!existsSync(resolvedCandidate)) {
      throw new TarBundleError('INVALID_GZIP', `Bundle file not found: ${resolvedCandidate}`);
    }
    const decoded = verifyAndDecodeProjectBundle(readFileSync(resolvedCandidate));
    sourceKind = 'bundle';
    projectId = decoded.project.id;
    projectName = decoded.project.name;
    bundleFiles = decoded.files;
  } else {
    const dataDir = resolve(options.dataDir ?? resolve(process.cwd(), 'data'));
    const store = new ProjectStore({ worldsDir: resolve(dataDir, 'worlds') });
    const proj = store.getProject(options.target);
    if (!proj) {
      throw new TarBundleError(
        'PROJECT_NOT_FOUND',
        `Project "${options.target}" not found in "${resolve(dataDir, 'worlds')}"`,
      );
    }
    sourceKind = 'project';
    projectId = proj.id;
    projectName = proj.name;
    projectStore = store;
  }

  const readWorldAsset = (relPath: string): Buffer | null => {
    if (bundleFiles) {
      return bundleFiles.get(relPath) ?? null;
    }
    if (!projectStore) return null;
    if (relPath === 'project.charter.json') {
      const latest = projectStore.getProject(projectId);
      if (!latest) return null;
      return Buffer.from(JSON.stringify(latest, null, 2) + '\n', 'utf8');
    }
    if (relPath === 'rpg/content-pack.json') {
      const latest = projectStore.getProject(projectId);
      if (!latest) return null;
      const compiled = compileContentPack(latest);
      if (!compiled) return null;
      const validatedRpgPack = serializeCharterContentPack(compiled);
      return Buffer.from(JSON.stringify(validatedRpgPack, null, 2) + '\n', 'utf8');
    }
    if (relPath.startsWith('anchors/')) {
      const latest = projectStore.getProject(projectId);
      if (!latest) return null;
      const declaredFilename = findDeclaredAnchorFilename(latest, relPath);
      if (!declaredFilename) return null;
      return projectStore.readAnchorBuffer(projectId, declaredFilename);
    }
    if (relPath.startsWith('sprites/')) {
      const latest = projectStore.getProject(projectId);
      if (!latest) return null;
      const declaredFilename = findDeclaredSpriteFilename(latest, relPath);
      if (!declaredFilename) return null;
      return projectStore.readSpriteBuffer(projectId, declaredFilename);
    }
    if (relPath.startsWith('voices/')) {
      const latest = projectStore.getProject(projectId);
      if (!latest) return null;
      const declaredFilename = findDeclaredVoiceFilename(latest, relPath);
      if (!declaredFilename) return null;
      return projectStore.readVoiceBuffer(projectId, declaredFilename);
    }
    if (relPath.startsWith('splats/')) {
      const latest = projectStore.getProject(projectId);
      if (!latest) return null;
      const room = latest.rooms.find((r) => r.neural.bakedSplat?.relativePath === relPath);
      if (!room) return null;
      return projectStore.readRoomSplatBuffer(projectId, room.id)?.buffer ?? null;
    }
    return null;
  };

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const method = req.method ?? 'GET';
    if (!isAllowedHostHeader(req.headers.host, allowedHosts)) {
      logServerEvent(options.logLevel, 'verbose', 'player', 'forbidden_host', {
        host: Array.isArray(req.headers.host) ? req.headers.host.join(', ') : (req.headers.host ?? null),
      });
      sendPlayerResponse(res, method, 403, 'text/plain; charset=utf-8', 'Forbidden');
      return;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      sendPlayerResponse(
        res,
        method,
        405,
        'text/plain; charset=utf-8',
        'Method Not Allowed (read-only player server)',
        { Allow: 'GET, HEAD' },
      );
      return;
    }

    const rawPathPart = (req.url ?? '/').split('?', 1)[0] ?? '/';
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(rawPathPart);
    } catch {
      sendPlayerResponse(res, method, 400, 'text/plain; charset=utf-8', 'Bad Request');
      return;
    }

    const relPath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
    if (relPath === 'health') {
      const payload = JSON.stringify({
        ok: true,
        service: 'charter-worlds-player',
        version: serviceVersion,
        uptimeSec: Math.floor((Date.now() - startedAtMs) / 1000),
        projectId,
        sourceKind,
      });
      sendPlayerResponse(res, method, 200, 'application/json; charset=utf-8', payload, {
        'Cache-Control': 'no-store',
      });
      return;
    }

    if (
      relPath.includes('\0') ||
      relPath.includes('\\') ||
      relPath.split('/').some((seg) => seg === '..')
    ) {
      logServerEvent(options.logLevel, 'verbose', 'player', 'forbidden_path', { path: rawPathPart });
      sendPlayerResponse(res, method, 403, 'text/plain; charset=utf-8', 'Forbidden');
      return;
    }

    if (
      relPath === 'project.charter.json' ||
      relPath === 'rpg/content-pack.json' ||
      relPath.startsWith('anchors/') ||
      relPath.startsWith('sprites/') ||
      relPath.startsWith('voices/') ||
      relPath.startsWith('splats/')
    ) {
      const asset = readWorldAsset(relPath);
      if (!asset) {
        sendPlayerResponse(res, method, 404, 'text/plain; charset=utf-8', 'Not Found');
        return;
      }
      const mime = PLAYER_MIME_TYPES[extname(relPath).toLowerCase()] ?? 'application/octet-stream';
      sendPlayerResponse(res, method, 200, mime, asset, { 'Cache-Control': 'no-store' });
      return;
    }

    const staticAsset = staticDistAssets.get(relPath);
    if (!staticAsset) {
      sendPlayerResponse(res, method, 404, 'text/plain; charset=utf-8', 'Not Found');
      return;
    }
    sendPlayerResponse(res, method, 200, staticAsset.mime, staticAsset.data);
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, host, () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  const hostDisplay = host.includes(':') ? `[${host}]` : host;
  logServerEvent(options.logLevel, 'verbose', 'player', 'listening', {
    url: `http://${hostDisplay}:${actualPort}`,
    projectId,
    sourceKind,
  });

  return {
    server,
    url: `http://${hostDisplay}:${actualPort}`,
    host,
    port: actualPort,
    projectId,
    projectName,
    sourceKind,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}
