// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/path-guard.ts
// Strict canonical filesystem containment, constant-time CSRF verification, and HTTP security headers.

import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';

function stripTrailingDotsAndSpaces(segment: string): string {
  let end = segment.length;
  while (end > 0) {
    const ch = segment.charCodeAt(end - 1);
    if (ch === 0x2e /* '.' */ || ch === 0x20 /* ' ' */) {
      end -= 1;
    } else {
      break;
    }
  }
  return end === segment.length ? segment : segment.slice(0, end);
}

const WINDOWS_RESERVED_DEVICE_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;

export const STUDIO_CSP =
  "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

export const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Content-Security-Policy': STUDIO_CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
});

export class PathContainmentError extends Error {
  readonly code = 'PATH_CONTAINMENT_VIOLATION';
  constructor(message: string) {
    super(message);
    this.name = 'PathContainmentError';
  }
}

function isWithinBase(baseReal: string, targetPath: string): boolean {
  const rel = relative(baseReal, targetPath);
  if (rel === '') return true;
  if (rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith('../') || rel.startsWith('..\\')) {
    return false;
  }
  if (isAbsolute(rel)) {
    return false;
  }
  return true;
}

function canonicalizeBaseDir(baseDir: string): string {
  const resolved = resolve(baseDir);
  if (existsSync(resolved)) {
    return realpathSync(resolved);
  }
  const missingSegments: string[] = [];
  let cursor = resolved;
  while (cursor && cursor !== dirname(cursor)) {
    if (existsSync(cursor)) {
      return resolve(realpathSync(cursor), ...missingSegments.reverse());
    }
    const seg = basename(cursor);
    if (seg) missingSegments.push(seg);
    cursor = dirname(cursor);
  }
  return existsSync(cursor)
    ? resolve(realpathSync(cursor), ...missingSegments.reverse())
    : resolved;
}

/**
 * Resolves `relPath` strictly inside `baseDirReal`, blocking sibling-prefix bypasses,
 * `..` traversals, null bytes, drive/UNC escapes, NTFS Alternate Data Streams (`:`),
 * Windows reserved device names, and symlinks / NTFS junctions pointing outside `baseDirReal`.
 */
export function resolveContainedPath(
  baseDirReal: string,
  relPath: string,
  options?: { mustExist?: false },
): string;
export function resolveContainedPath(
  baseDirReal: string,
  relPath: string,
  options: { mustExist: true },
): string | null;
export function resolveContainedPath(
  baseDirReal: string,
  relPath: string,
  options?: { mustExist?: boolean },
): string | null {
  if (typeof relPath !== 'string' || relPath.includes('\0')) {
    throw new PathContainmentError('Invalid path: null byte or non-string input');
  }

  // Reject absolute paths, drive-qualified paths (e.g. C:\...), UNC paths, and raw .. segments
  if (
    isAbsolute(relPath) ||
    /^[a-zA-Z]:/.test(relPath) ||
    relPath.startsWith('\\\\') ||
    relPath.startsWith('/') ||
    relPath.startsWith('\\')
  ) {
    throw new PathContainmentError(`Absolute path rejected: "${relPath}"`);
  }

  // Reject any remaining colon (blocks Windows NTFS Alternate Data Streams like foo.jpg:zone.identifier or bar::$DATA)
  if (relPath.includes(':')) {
    throw new PathContainmentError(`Colon / NTFS Alternate Data Stream rejected: "${relPath}"`);
  }

  const rawSegments = relPath.split(/[/\\]+/);
  for (const seg of rawSegments) {
    if (seg === '..') {
      throw new PathContainmentError(`Parent traversal segment rejected: "${relPath}"`);
    }
    if (seg.length > 0 && WINDOWS_RESERVED_DEVICE_RE.test(stripTrailingDotsAndSpaces(seg))) {
      throw new PathContainmentError(`Reserved Windows device name rejected: "${relPath}"`);
    }
  }

  const canonicalBase = canonicalizeBaseDir(baseDirReal);
  const candidate = resolve(canonicalBase, relPath);

  if (!isWithinBase(canonicalBase, candidate)) {
    throw new PathContainmentError(`Path escapes base directory: "${relPath}"`);
  }

  // Check if candidate itself is a symlink (including dangling symlinks/junctions)
  let lstatOk: boolean;
  try {
    const lst = lstatSync(candidate);
    lstatOk = true;
    if (lst.isSymbolicLink()) {
      let resolvedLink: string;
      try {
        resolvedLink = realpathSync(candidate);
      } catch {
        throw new PathContainmentError(`Dangling symlink rejected: "${relPath}"`);
      }
      if (!isWithinBase(canonicalBase, resolvedLink)) {
        throw new PathContainmentError(`Symlink escapes base directory: "${relPath}"`);
      }
    }
  } catch (err) {
    if (err instanceof PathContainmentError) throw err;
    lstatOk = false;
  }

  if (lstatOk && existsSync(candidate)) {
    const realTarget = realpathSync(candidate);
    if (!isWithinBase(canonicalBase, realTarget)) {
      throw new PathContainmentError(`Resolved path escapes base directory: "${relPath}"`);
    }
    return realTarget;
  }

  // Target does not exist yet: verify every existing ancestor (including dangling symlinks) up to canonicalBase stays contained
  let cursor = dirname(candidate);
  while (cursor && cursor !== dirname(cursor)) {
    let ancLstat: ReturnType<typeof lstatSync> | null;
    try {
      ancLstat = lstatSync(cursor);
    } catch {
      ancLstat = null;
    }
    if (ancLstat) {
      let realAnc: string;
      try {
        realAnc = realpathSync(cursor);
      } catch {
        throw new PathContainmentError(`Dangling ancestor symlink rejected: "${relPath}"`);
      }
      if (!isWithinBase(canonicalBase, realAnc)) {
        throw new PathContainmentError(`Ancestor symlink escapes base directory: "${relPath}"`);
      }
      break;
    }
    cursor = dirname(cursor);
  }

  if (options?.mustExist) {
    return null;
  }

  return candidate;
}

/** Constant-time CSRF token verification using equal-length SHA-256 digests + timingSafeEqual. */
export function verifyCsrfToken(
  presented: string | string[] | undefined | null,
  expected: string,
): boolean {
  if (typeof presented !== 'string' || typeof expected !== 'string') return false;
  if (presented.length === 0 || expected.length === 0) return false;
  const a = createHash('sha256').update(presented, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(a, b);
}

export type LogLevel = 'silent' | 'normal' | 'verbose' | 'debug';

const LOG_LEVEL_RANK: Readonly<Record<LogLevel, number>> = Object.freeze({
  silent: 0,
  normal: 1,
  verbose: 2,
  debug: 3,
});

/** Redacts Google/Gemini API keys and configured secret env values from diagnostic strings. */
export function redactSecrets(input: string): string {
  let out = input.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED]');
  for (const envKey of ['GEMINI_API_KEY', 'GOOGLE_API_KEY']) {
    const val = process.env[envKey];
    if (val && val.length >= 6) {
      out = out.split(val).join('[REDACTED]');
    }
  }
  return out;
}

export function shouldLogAtLevel(configured: LogLevel | undefined, required: Exclude<LogLevel, 'silent'>): boolean {
  const effective: LogLevel = configured ?? 'normal';
  return LOG_LEVEL_RANK[effective] >= LOG_LEVEL_RANK[required];
}

export function logServerEvent(
  configured: LogLevel | undefined,
  required: Exclude<LogLevel, 'silent'>,
  component: string,
  event: string,
  fields?: Record<string, unknown>,
): void {
  if (!shouldLogAtLevel(configured, required)) return;
  const payload = fields
    ? ` ${redactSecrets(JSON.stringify(fields))}`
    : '';
  console.error(`[charter-worlds:${component}] ${redactSecrets(event)}${payload}`);
}
