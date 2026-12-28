// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/canon-loader.ts
// Node.js filesystem loader for Charter canon repositories with strict path-guard containment.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import {
  CanonImportError,
  importFromCharterCanon,
  parseCanonMarkdown,
  type CanonImportInput,
  type CanonImportResult,
  type CanonRecord,
} from '../shared/canon-importer.js';
import { resolveContainedPath } from './path-guard.js';

const SKIPPED_DIRS = new Set(['schemas', '.git', 'node_modules', 'tests', 'sdlab-projects']);
const SKIPPED_ROOT_DOCS = new Set(['readme.md', 'for_creators.md', 'license.md', 'notice.md', 'changelog.md']);

export interface LoadCanonDirOptions {
  projectId?: string;
  name?: string;
  canonVersion?: string;
  genre?: string;
}

export interface LoadedCanonDirectory {
  canonRoot: string;
  scanDir: string;
  records: CanonRecord[];
  filePaths: string[];
  defaultProjectId: string;
  defaultName: string;
}

function cmpUtf16(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function humanizeDirName(raw: string): string {
  return raw
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function collectContainedMarkdownFiles(
  baseReal: string,
  currentRelDir: string,
  acc: Array<{ relPath: string; absPath: string }>,
): void {
  const dirAbs =
    currentRelDir === ''
      ? baseReal
      : resolveContainedPath(baseReal, currentRelDir, { mustExist: true });
  if (!dirAbs) return;

  const entries = readdirSync(dirAbs, { withFileTypes: true }).sort((a, b) =>
    cmpUtf16(a.name, b.name),
  );

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const relPath = currentRelDir ? `${currentRelDir}/${entry.name}` : entry.name;

    if (entry.isDirectory()) {
      if (SKIPPED_DIRS.has(entry.name.toLowerCase())) continue;
      // Validate directory containment (blocks symlink directory escapes)
      const resolvedSub = resolveContainedPath(baseReal, relPath, { mustExist: true });
      if (resolvedSub && statSync(resolvedSub).isDirectory()) {
        collectContainedMarkdownFiles(baseReal, relPath, acc);
      }
      continue;
    }

    if (!entry.name.toLowerCase().endsWith('.md')) continue;
    if (currentRelDir === '' && SKIPPED_ROOT_DOCS.has(entry.name.toLowerCase())) continue;

    // Validate file containment (blocks symlink file escapes, .., null bytes, ADS)
    const resolvedFile = resolveContainedPath(baseReal, relPath, { mustExist: true });
    if (!resolvedFile) continue;
    const st = statSync(resolvedFile);
    if (!st.isFile()) continue;

    acc.push({ relPath, absPath: resolvedFile });
  }
}

/**
 * Reads all Markdown + YAML frontmatter canon records from a Charter canon repository
 * (either the repository root containing `canon/` or a direct `canon/` directory).
 * Enforces path containment with `resolveContainedPath` on every traversed directory and file.
 */
export function loadCanonRecordsFromDir(
  dirPath: string,
  options?: LoadCanonDirOptions,
): LoadedCanonDirectory {
  if (typeof dirPath !== 'string' || !dirPath.trim()) {
    throw new CanonImportError('CANON_INVALID_PAYLOAD', 'Canon directory path is required.', 400);
  }
  const resolvedInput = resolve(dirPath);
  if (!existsSync(resolvedInput)) {
    throw new CanonImportError(
      'CANON_INVALID_PAYLOAD',
      `Canon directory does not exist: "${resolvedInput}"`,
      400,
    );
  }
  const inputStat = statSync(resolvedInput);
  if (!inputStat.isDirectory()) {
    throw new CanonImportError(
      'CANON_INVALID_PAYLOAD',
      `Canon path is not a directory: "${resolvedInput}"`,
      400,
    );
  }

  const canonRootReal = realpathSync(resolvedInput);
  const dirLabel = basename(canonRootReal);
  const defaultProjectId = options?.projectId?.trim() || dirLabel;
  const defaultName = options?.name?.trim() || humanizeDirName(dirLabel);

  // If `<dir>/canon` exists and is a contained directory, scan inside `canon/`
  let scanRel = '';
  const nestedCanon = resolveContainedPath(canonRootReal, 'canon', { mustExist: true });
  if (nestedCanon && statSync(nestedCanon).isDirectory()) {
    scanRel = relative(canonRootReal, nestedCanon).replace(/\\/g, '/');
  }

  const files: Array<{ relPath: string; absPath: string }> = [];
  collectContainedMarkdownFiles(canonRootReal, scanRel, files);
  files.sort((a, b) => cmpUtf16(a.relPath, b.relPath));

  const records: CanonRecord[] = [];
  const filePaths: string[] = [];

  for (const file of files) {
    const content = readFileSync(file.absPath, 'utf8');
    const record = parseCanonMarkdown(content, file.relPath);
    records.push(record);
    filePaths.push(file.relPath);
  }

  return {
    canonRoot: canonRootReal,
    scanDir: scanRel ? join(canonRootReal, scanRel) : canonRootReal,
    records,
    filePaths,
    defaultProjectId,
    defaultName,
  };
}

/**
 * Convenience helper: reads a canon directory from disk and converts it into a validated
 * `WalkWorldProject` + `FidelityReport` via `importFromCharterCanon`.
 */
export function importCharterCanonFromDir(
  dirPath: string,
  options?: LoadCanonDirOptions,
): CanonImportResult & { fileCount: number; scanDir: string } {
  const loaded = loadCanonRecordsFromDir(dirPath, options);
  const input: CanonImportInput = {
    records: loaded.records,
    projectId: options?.projectId ?? loaded.defaultProjectId,
    name: options?.name ?? loaded.defaultName,
    canonVersion: options?.canonVersion,
    genre: options?.genre,
  };
  const result = importFromCharterCanon(input);
  return {
    ...result,
    fileCount: loaded.filePaths.length,
    scanDir: loaded.scanDir,
  };
}
