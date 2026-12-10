// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/path-guard.ts
// Strict canonical filesystem containment, constant-time CSRF verification, and HTTP security headers.

import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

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

/**
 * Resolves `relPath` strictly inside `baseDirReal`, blocking sibling-prefix bypasses,
 * `..` traversals, null bytes, drive/UNC escapes, and symlinks / NTFS junctions pointing outside `baseDirReal`.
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

  const rawSegments = relPath.split(/[/\\]+/);
  if (rawSegments.some((seg) => seg === '..')) {
    throw new PathContainmentError(`Parent traversal segment rejected: "${relPath}"`);
  }

  const canonicalBase = existsSync(baseDirReal) ? realpathSync(baseDirReal) : resolve(baseDirReal);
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
