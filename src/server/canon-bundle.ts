// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/canon-bundle.ts
// Deterministic POSIX ustar + gzip (.cwcanon.tgz) packer, hardened verifier,
// and ProjectStore importer for @charter-worlds/canon-contract v1.x bundles.
// Strictly server-side (uses node:crypto / node:zlib — never imported by browser client).

import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import {
  CANON_MANIFEST_FILENAME,
  CanonContractError,
  canonicalizeCanonManifestJson,
  importCanonManifestToProject,
  parseCanonWorldManifest,
  utf16Compare,
  type CanonContractWarning,
  type CanonFidelityReport,
  type CanonImportOptions,
  type CanonWorldManifest,
} from '../shared/canon-contract.js';
import type { WalkWorldProject } from '../shared/schema.js';
import type { ProjectStore } from './project-store.js';
import {
  BUNDLE_MAX_COMPRESSED_BYTES,
  BUNDLE_MAX_DECOMPRESSED_BYTES,
  TarBundleError,
  decodeSafeUstar,
  encodeDeterministicUstar,
  gzipDeterministic,
  type TarEntryInput,
} from './tar-bundle.js';

export const CANON_BUNDLE_MAX_COMPRESSED_BYTES = BUNDLE_MAX_COMPRESSED_BYTES;
export const CANON_BUNDLE_MAX_DECOMPRESSED_BYTES = BUNDLE_MAX_DECOMPRESSED_BYTES;

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

export interface PackCanonBundleResult {
  readonly tgzBuffer: Buffer;
  readonly sha256: string;
  readonly manifest: CanonWorldManifest;
}

/**
 * Packs a validated `@charter-worlds/canon-contract` manifest and optional asset buffers
 * into a deterministic POSIX ustar + gzip `.cwcanon.tgz` archive.
 */
export function packCanonBundle(
  manifestInput: unknown,
  assetBuffers?: ReadonlyMap<string, Buffer>,
): PackCanonBundleResult {
  const { manifest } = parseCanonWorldManifest(manifestInput);
  const files = assetBuffers ?? new Map<string, Buffer>();

  // Verify every declared file in manifest.files[] is present and matches digest/byteLength
  const declaredByPath = new Map(manifest.files.map((f) => [f.path, f]));
  for (const [path, buf] of files.entries()) {
    if (path === CANON_MANIFEST_FILENAME) {
      throw new CanonContractError(
        'CANON_FORBIDDEN_PATH',
        `Asset map must not override reserved "${CANON_MANIFEST_FILENAME}" entry.`,
      );
    }
    const decl = declaredByPath.get(path);
    if (!decl) {
      throw new CanonContractError(
        'CANON_FILE_LIST_MISMATCH',
        `Provided asset "${path}" is not declared in manifest.files[].`,
      );
    }
    if (buf.byteLength !== decl.byteLength) {
      throw new CanonContractError(
        'CANON_SHA256_MISMATCH',
        `Asset "${path}" byteLength mismatch: expected ${decl.byteLength}, got ${buf.byteLength}.`,
      );
    }
    const actualSha = sha256Hex(buf);
    if (actualSha !== decl.sha256) {
      throw new CanonContractError(
        'CANON_SHA256_MISMATCH',
        `Asset "${path}" SHA-256 mismatch: expected ${decl.sha256}, got ${actualSha}.`,
      );
    }
  }
  for (const decl of manifest.files) {
    if (!files.has(decl.path)) {
      throw new CanonContractError(
        'CANON_FILE_LIST_MISMATCH',
        `Manifest declares bundled file "${decl.path}" which was not provided.`,
      );
    }
  }

  const manifestBuf = Buffer.from(`${canonicalizeCanonManifestJson(manifest)}\n`, 'utf8');
  const entries: TarEntryInput[] = [{ path: CANON_MANIFEST_FILENAME, data: manifestBuf }];
  for (const path of [...files.keys()].sort(utf16Compare)) {
    entries.push({ path, data: files.get(path)! });
  }

  const tarBuf = encodeDeterministicUstar(entries);
  const tgzBuffer = gzipDeterministic(tarBuf);
  return {
    tgzBuffer,
    sha256: sha256Hex(tgzBuffer),
    manifest,
  };
}

export interface VerifyCanonBundleOptions {
  readonly maxCompressedBytes?: number;
  readonly maxDecompressedBytes?: number;
}

export interface VerifiedCanonBundle {
  readonly manifest: CanonWorldManifest;
  readonly files: Map<string, Buffer>;
  readonly warnings: CanonContractWarning[];
  readonly sha256: string;
  readonly compressedBytes: number;
  readonly totalDecompressedBytes: number;
}

function mapTarError(err: unknown): CanonContractError {
  if (err instanceof CanonContractError) return err;
  if (err instanceof TarBundleError) {
    switch (err.code) {
      case 'FORBIDDEN_TAR_PATH':
      case 'FORBIDDEN_TAR_TYPEFLAG':
        return new CanonContractError('CANON_FORBIDDEN_PATH', err.message, err);
      case 'PAYLOAD_TOO_LARGE':
        return new CanonContractError('CANON_PAYLOAD_TOO_LARGE', err.message, err);
      case 'GZIP_BOMB':
        return new CanonContractError('CANON_GZIP_BOMB', err.message, err);
      default:
        return new CanonContractError('CANON_INVALID_TAR', err.message, err);
    }
  }
  return new CanonContractError(
    'CANON_INVALID_TAR',
    err instanceof Error ? err.message : String(err),
    err,
  );
}

/**
 * Verifies a `.cwcanon.tgz` archive against hard gzip-bomb caps, POSIX ustar regular-file-only
 * security rules, `@charter-worlds/canon-contract` schema validation, and per-file SHA-256 digests.
 */
export function verifyCanonBundle(
  tgzBuffer: Buffer,
  options?: VerifyCanonBundleOptions,
): VerifiedCanonBundle {
  const maxCompressed = options?.maxCompressedBytes ?? CANON_BUNDLE_MAX_COMPRESSED_BYTES;
  const maxDecompressed = options?.maxDecompressedBytes ?? CANON_BUNDLE_MAX_DECOMPRESSED_BYTES;

  if (tgzBuffer.byteLength > maxCompressed) {
    throw new CanonContractError(
      'CANON_PAYLOAD_TOO_LARGE',
      `Canon bundle size (${tgzBuffer.byteLength} bytes) exceeds maximum allowed (${maxCompressed} bytes).`,
    );
  }

  let tarBuf: Buffer;
  try {
    tarBuf = gunzipSync(tgzBuffer, { maxOutputLength: maxDecompressed });
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === 'ERR_BUFFER_TOO_LARGE' || code === 'ERR_ZLIB_MAX_OUTPUT_LENGTH') {
      throw new CanonContractError(
        'CANON_GZIP_BOMB',
        `Decompressed canon bundle exceeds maximum allowed (${maxDecompressed} bytes).`,
        err,
      );
    }
    throw new CanonContractError(
      'CANON_INVALID_GZIP',
      `Invalid gzip stream in canon bundle: ${err instanceof Error ? err.message : String(err)}`,
      err,
    );
  }

  let files: Map<string, Buffer>;
  try {
    files = decodeSafeUstar(tarBuf);
  } catch (err) {
    throw mapTarError(err);
  }

  const manifestBuf = files.get(CANON_MANIFEST_FILENAME);
  if (!manifestBuf) {
    throw new CanonContractError(
      'CANON_MISSING_MANIFEST',
      `Canon bundle is missing required "${CANON_MANIFEST_FILENAME}" entry.`,
    );
  }

  let rawManifest: unknown;
  try {
    rawManifest = JSON.parse(manifestBuf.toString('utf8'));
  } catch (err) {
    throw new CanonContractError(
      'CANON_INVALID_JSON',
      `Malformed JSON in "${CANON_MANIFEST_FILENAME}": ${err instanceof Error ? err.message : String(err)}`,
      err,
    );
  }

  const { manifest, warnings } = parseCanonWorldManifest(rawManifest);

  // Verify 1:1 parity between archive non-manifest entries and manifest.files[], plus SHA-256 digests
  const declaredByPath = new Map(manifest.files.map((f) => [f.path, f]));
  for (const [entryPath, entryBuf] of files.entries()) {
    if (entryPath === CANON_MANIFEST_FILENAME) continue;
    const decl = declaredByPath.get(entryPath);
    if (!decl) {
      throw new CanonContractError(
        'CANON_FILE_LIST_MISMATCH',
        `Archive contains undeclared file "${entryPath}" not listed in manifest.files[].`,
      );
    }
    if (entryBuf.byteLength !== decl.byteLength) {
      throw new CanonContractError(
        'CANON_SHA256_MISMATCH',
        `File "${entryPath}" byteLength mismatch: manifest declares ${decl.byteLength}, archive has ${entryBuf.byteLength}.`,
      );
    }
    const actualSha = sha256Hex(entryBuf);
    if (actualSha !== decl.sha256) {
      throw new CanonContractError(
        'CANON_SHA256_MISMATCH',
        `File "${entryPath}" SHA-256 digest mismatch: manifest declares ${decl.sha256}, archive has ${actualSha}.`,
      );
    }
  }
  for (const decl of manifest.files) {
    if (!files.has(decl.path)) {
      throw new CanonContractError(
        'CANON_FILE_LIST_MISMATCH',
        `Manifest declares bundled file "${decl.path}" missing from archive.`,
      );
    }
  }

  // Also verify every bundled asset's path/sha256/byteLength matches files[]
  for (const asset of manifest.assets) {
    if (!asset.bundled) continue;
    const decl = asset.path ? declaredByPath.get(asset.path) : undefined;
    if (!decl) {
      throw new CanonContractError(
        'CANON_FILE_LIST_MISMATCH',
        `Bundled asset "${asset.id}" references "${asset.path ?? ''}" missing from manifest.files[].`,
      );
    }
    if (decl.sha256 !== asset.sha256 || decl.byteLength !== asset.byteLength) {
      throw new CanonContractError(
        'CANON_SHA256_MISMATCH',
        `Bundled asset "${asset.id}" digest metadata disagrees with manifest.files["${decl.path}"].`,
      );
    }
  }

  return {
    manifest,
    files,
    warnings,
    sha256: sha256Hex(tgzBuffer),
    compressedBytes: tgzBuffer.byteLength,
    totalDecompressedBytes: tarBuf.byteLength,
  };
}

export interface InspectCanonBundleResult {
  readonly worldId: string;
  readonly name: string;
  readonly genre: string;
  readonly contractName: string;
  readonly contractVersion: string;
  readonly canonVersion: string;
  readonly worldRepo: string;
  readonly canonRef: string;
  readonly entityCount: number;
  readonly assetCount: number;
  readonly bundledFileCount: number;
  readonly warnings: CanonContractWarning[];
  readonly sha256: string;
  readonly compressedBytes: number;
  readonly totalDecompressedBytes: number;
}

/** Inspects a `.cwcanon.tgz` archive or raw `world-manifest.json` buffer without writing to disk. */
export function inspectCanonInput(
  rawBytes: Buffer,
  options?: VerifyCanonBundleOptions,
): InspectCanonBundleResult {
  const isGzip = rawBytes.byteLength >= 2 && rawBytes[0] === 0x1f && rawBytes[1] === 0x8b;
  if (isGzip) {
    const verified = verifyCanonBundle(rawBytes, options);
    return {
      worldId: verified.manifest.world.id,
      name: verified.manifest.world.name,
      genre: verified.manifest.world.genre,
      contractName: verified.manifest.contractName,
      contractVersion: verified.manifest.contractVersion,
      canonVersion: verified.manifest.world.canonVersion,
      worldRepo: verified.manifest.provenance.worldRepo,
      canonRef: verified.manifest.provenance.canonRef,
      entityCount: verified.manifest.entities.length,
      assetCount: verified.manifest.assets.length,
      bundledFileCount: verified.manifest.files.length,
      warnings: verified.warnings,
      sha256: verified.sha256,
      compressedBytes: verified.compressedBytes,
      totalDecompressedBytes: verified.totalDecompressedBytes,
    };
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(rawBytes.toString('utf8'));
  } catch (err) {
    throw new CanonContractError(
      'CANON_INVALID_JSON',
      `Invalid JSON in canon manifest: ${err instanceof Error ? err.message : String(err)}`,
      err,
    );
  }
  const { manifest, warnings } = parseCanonWorldManifest(rawJson);
  return {
    worldId: manifest.world.id,
    name: manifest.world.name,
    genre: manifest.world.genre,
    contractName: manifest.contractName,
    contractVersion: manifest.contractVersion,
    canonVersion: manifest.world.canonVersion,
    worldRepo: manifest.provenance.worldRepo,
    canonRef: manifest.provenance.canonRef,
    entityCount: manifest.entities.length,
    assetCount: manifest.assets.length,
    bundledFileCount: manifest.files.length,
    warnings,
    sha256: sha256Hex(rawBytes),
    compressedBytes: rawBytes.byteLength,
    totalDecompressedBytes: rawBytes.byteLength,
  };
}

export interface ImportCanonBundleOptions extends VerifyCanonBundleOptions, CanonImportOptions {
  readonly overwrite?: boolean;
}

export interface ImportCanonBundleResult {
  readonly project: WalkWorldProject;
  readonly manifest: CanonWorldManifest;
  readonly report: CanonFidelityReport;
  readonly warnings: CanonContractWarning[];
  readonly contentPackHash: string | null;
}

/**
 * Verifies a `.cwcanon.tgz` bundle (or raw `world-manifest.json` buffer), compiles it into a
 * `WalkWorldProject`, and persists it into `ProjectStore`.
 */
export function importCanonBundle(
  store: ProjectStore,
  rawBytes: Buffer,
  options?: ImportCanonBundleOptions,
): ImportCanonBundleResult {
  const isGzip = rawBytes.byteLength >= 2 && rawBytes[0] === 0x1f && rawBytes[1] === 0x8b;
  let manifest: CanonWorldManifest;
  if (isGzip) {
    manifest = verifyCanonBundle(rawBytes, options).manifest;
  } else {
    let rawJson: unknown;
    try {
      rawJson = JSON.parse(rawBytes.toString('utf8'));
    } catch (err) {
      throw new CanonContractError(
        'CANON_INVALID_JSON',
        `Invalid JSON in canon manifest: ${err instanceof Error ? err.message : String(err)}`,
        err,
      );
    }
    manifest = parseCanonWorldManifest(rawJson).manifest;
  }

  const imported = importCanonManifestToProject(manifest, {
    projectId: options?.projectId,
    importedAt: options?.importedAt,
  });

  const existing = store.getProject(imported.project.id);
  if (existing && !options?.overwrite) {
    throw new CanonContractError(
      'CANON_PROJECT_ALREADY_EXISTS',
      `Project "${imported.project.id}" already exists in store (pass overwrite: true or --overwrite to replace).`,
    );
  }

  store.saveProject(imported.project);
  return imported;
}
