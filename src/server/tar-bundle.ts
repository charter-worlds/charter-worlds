// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/tar-bundle.ts
// Zero-dependency deterministic POSIX ustar + gzip (.cwbundle.tgz) exporter and hardened importer.
// Strictly server-side (uses node:zlib / node:fs / node:crypto — never imported by browser client).

import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gunzipSync, gzip, gzipSync } from 'node:zlib';

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);
import {
  BundleManifestSchema,
  WalkWorldProjectSchema,
  enumerateDeclaredProjectAssets,
  isLicenseCommerciallyPermissive,
  isNonCommercialAsset,
  mergeProvenanceConservatively,
  parseWalkWorldProject,
  type AnchorImageRef,
  type BundleAuditSummary,
  type BundleManifest,
  type BundleManifestFileEntry,
  type BundleOmittedAsset,
  type DeclaredProjectAsset,
  type DeclaredProjectAssetKind,
  type SpdxAssetLicense,
  type WalkWorldProject,
} from '../shared/schema.js';
export {
  enumerateDeclaredProjectAssets,
  isNonCommercialAsset,
  type DeclaredProjectAsset,
  type DeclaredProjectAssetKind,
};
import {
  auditTownReachability,
  type TownAuditFinding,
  type TownReachabilityAudit,
} from '../shared/town-audit.js';
import { resolveContainedPath } from './path-guard.js';
import type { ProjectStore } from './project-store.js';

export const BUNDLE_MAX_COMPRESSED_BYTES = 128 * 1024 * 1024; // 128 MiB upload limit
export const BUNDLE_MAX_DECOMPRESSED_BYTES = 256 * 1024 * 1024; // 256 MiB gzip bomb ceiling
export const BUNDLE_MAX_ENTRIES = 1024;

const TAR_BLOCK_SIZE = 512;
const SAFE_PROJECT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ALLOWED_BUNDLE_ASSET_RE =
  /^(?:project\.charter\.json|anchors\/[a-z0-9][a-z0-9._-]{0,127}\.jpg|splats\/[a-z0-9][a-z0-9._-]{0,127}\.(?:ply|spz)|sprites\/[a-z0-9][a-z0-9._-]{0,127}\.(?:webp|png)|voices\/[a-z0-9][a-z0-9._-]{0,127}\.(?:mp3|wav)|ambient\/[a-z0-9][a-z0-9._-]{0,127}\.(?:mp3|wav|ogg))$/;

export type TarBundleErrorCode =
  | 'PROJECT_NOT_FOUND'
  | 'NON_COMMERCIAL_ASSET'
  | 'MISSING_ASSET'
  | 'UNSOLVABLE_WORLD'
  | 'PAYLOAD_TOO_LARGE'
  | 'INVALID_GZIP'
  | 'GZIP_BOMB'
  | 'INVALID_TAR_HEADER'
  | 'FORBIDDEN_TAR_TYPEFLAG'
  | 'FORBIDDEN_TAR_PATH'
  | 'DUPLICATE_TAR_ENTRY'
  | 'TOO_MANY_ENTRIES'
  | 'MISSING_MANIFEST'
  | 'MANIFEST_MISMATCH'
  | 'SHA256_MISMATCH'
  | 'INVALID_PROJECT'
  | 'PROJECT_ALREADY_EXISTS';

export class TarBundleError extends Error {
  readonly code: TarBundleErrorCode;
  readonly offendingAssets?: readonly BundleOmittedAsset[];
  readonly auditFindings?: readonly TownAuditFinding[];

  constructor(
    code: TarBundleErrorCode,
    message: string,
    offendingAssets?: readonly BundleOmittedAsset[],
    auditFindings?: readonly TownAuditFinding[],
  ) {
    super(message);
    this.name = 'TarBundleError';
    this.code = code;
    this.offendingAssets = offendingAssets;
    this.auditFindings = auditFindings;
  }
}

export interface TarEntryInput {
  path: string;
  data: Buffer;
}

export interface ExportBundleOptions {
  commercialOnly?: boolean;
  stripNc?: boolean;
  allowUnsolvable?: boolean;
  exportedAt?: string;
}

export interface ExportPreflightOptions {
  allowUnsolvable?: boolean;
}

export interface ExportPreflightResult {
  audit: TownReachabilityAudit;
  auditSummary: BundleAuditSummary;
}

export interface ExportBundleResult {
  tgzBuffer: Buffer;
  manifest: BundleManifest;
  sha256: string;
}

export interface CollectedProjectAsset {
  data: Buffer;
  license: SpdxAssetLicense;
  commercialUseAllowed: boolean;
}

export interface CollectedProjectExport {
  project: WalkWorldProject;
  projectBuf: Buffer;
  assetEntries: Map<string, CollectedProjectAsset>;
  manifest: BundleManifest;
  manifestBuf: Buffer;
  entries: TarEntryInput[];
}

export interface VerifyBundleOptions {
  maxCompressedBytes?: number;
  maxDecompressedBytes?: number;
}

export interface DecodedProjectBundle {
  project: WalkWorldProject;
  manifest: BundleManifest;
  files: Map<string, Buffer>;
  sha256: string;
  compressedBytes: number;
  totalDecompressedBytes: number;
}

export interface InspectBundleResult {
  projectId: string;
  name: string;
  genre: string;
  roomCount: number;
  exitCount: number;
  bakedSplatCount: number;
  anchorCount: number;
  portalAnchorCount: number;
  hotspotAnchorCount: number;
  discoverableCount: number;
  solvable: boolean;
  reachabilityAudit: TownReachabilityAudit;
  fileCount: number;
  compressedBytes: number;
  totalDecompressedBytes: number;
  sha256: string;
  commercialOnly: boolean;
  commercialSafe: boolean;
  nonCommercialAssets: Array<{ path: string; license: SpdxAssetLicense }>;
  omittedAssets: BundleOmittedAsset[];
  manifest: BundleManifest;
}

export interface ImportBundleOptions extends VerifyBundleOptions {
  projectId?: string;
  overwrite?: boolean;
}

export interface ImportBundleResult {
  project: WalkWorldProject;
  manifest: BundleManifest;
  omittedAssets: BundleOmittedAsset[];
}

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function validateTarEntryPath(rawPath: string): string {
  if (!rawPath || rawPath.length > 255 || rawPath.includes('\0') || rawPath.includes('\\')) {
    throw new TarBundleError('FORBIDDEN_TAR_PATH', `Rejected unsafe tar entry path: "${rawPath}"`);
  }
  if (rawPath.startsWith('/') || /^[a-zA-Z]:/.test(rawPath)) {
    throw new TarBundleError('FORBIDDEN_TAR_PATH', `Absolute tar entry path rejected: "${rawPath}"`);
  }
  const segs = rawPath.split('/');
  if (segs.some((s) => s === '' || s === '.' || s === '..')) {
    throw new TarBundleError('FORBIDDEN_TAR_PATH', `Traversal or empty segment rejected: "${rawPath}"`);
  }
  return rawPath;
}

function splitUstarNameAndPrefix(entryPath: string): { name: string; prefix: string } {
  const bytesLen = Buffer.byteLength(entryPath, 'utf8');
  if (bytesLen <= 100) {
    return { name: entryPath, prefix: '' };
  }
  if (bytesLen > 255) {
    throw new TarBundleError('FORBIDDEN_TAR_PATH', `Tar entry path exceeds 255 bytes: "${entryPath}"`);
  }
  let splitIdx = entryPath.lastIndexOf('/');
  while (splitIdx > 0) {
    const prefix = entryPath.slice(0, splitIdx);
    const name = entryPath.slice(splitIdx + 1);
    if (Buffer.byteLength(prefix, 'utf8') <= 155 && Buffer.byteLength(name, 'utf8') <= 100) {
      return { name, prefix };
    }
    splitIdx = entryPath.lastIndexOf('/', splitIdx - 1);
  }
  throw new TarBundleError(
    'FORBIDDEN_TAR_PATH',
    `Cannot fit path into POSIX ustar name/prefix fields: "${entryPath}"`,
  );
}

function writeOctalField(buf: Buffer, offset: number, length: number, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TarBundleError('INVALID_TAR_HEADER', `Invalid tar octal value: ${String(value)}`);
  }
  const octal = value.toString(8).padStart(length - 1, '0');
  if (octal.length > length - 1) {
    throw new TarBundleError('INVALID_TAR_HEADER', `Tar octal field overflow: ${value}`);
  }
  buf.write(octal, offset, length - 1, 'ascii');
  buf[offset + length - 1] = 0;
}

function computeUstarChecksum(header: Buffer): number {
  let sum = 0;
  for (let i = 0; i < TAR_BLOCK_SIZE; i++) {
    sum += i >= 148 && i < 156 ? 0x20 : header[i]!;
  }
  return sum;
}

/** Encodes sorted regular-file entries into a deterministic POSIX ustar archive (mtime=0, uid=0, gid=0, mode=0644). */
export function encodeDeterministicUstar(entries: readonly TarEntryInput[]): Buffer {
  const seen = new Set<string>();
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const chunks: Buffer[] = [];

  for (const entry of sorted) {
    const cleanPath = validateTarEntryPath(entry.path);
    if (seen.has(cleanPath)) {
      throw new TarBundleError('DUPLICATE_TAR_ENTRY', `Duplicate tar entry path: "${cleanPath}"`);
    }
    seen.add(cleanPath);

    const { name, prefix } = splitUstarNameAndPrefix(cleanPath);
    const header = Buffer.alloc(TAR_BLOCK_SIZE, 0);

    header.write(name, 0, 100, 'utf8');
    writeOctalField(header, 100, 8, 0o644); // mode
    writeOctalField(header, 108, 8, 0); // uid
    writeOctalField(header, 116, 8, 0); // gid
    writeOctalField(header, 124, 12, entry.data.byteLength); // size
    writeOctalField(header, 136, 12, 0); // mtime = 0 (deterministic)
    header.fill(0x20, 148, 156); // checksum placeholder spaces
    header[156] = 0x30; // typeflag '0' (regular file)
    header.write('ustar\0', 257, 6, 'ascii');
    header.write('00', 263, 2, 'ascii');
    writeOctalField(header, 329, 8, 0); // devmajor
    writeOctalField(header, 337, 8, 0); // devminor
    if (prefix) {
      header.write(prefix, 345, 155, 'utf8');
    }

    const chksum = computeUstarChecksum(header);
    header.write(chksum.toString(8).padStart(6, '0'), 148, 6, 'ascii');
    header[154] = 0;
    header[155] = 0x20;

    chunks.push(header);
    if (entry.data.byteLength > 0) {
      chunks.push(entry.data);
      const padLen = (TAR_BLOCK_SIZE - (entry.data.byteLength % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;
      if (padLen > 0) {
        chunks.push(Buffer.alloc(padLen, 0));
      }
    }
  }

  // Standard POSIX tar EOF marker: two 512-byte zero blocks
  chunks.push(Buffer.alloc(TAR_BLOCK_SIZE * 2, 0));
  return Buffer.concat(chunks);
}

function normalizeDeterministicGzipHeader(gz: Buffer): Buffer {
  if (gz.byteLength >= 10 && gz[0] === 0x1f && gz[1] === 0x8b) {
    gz[4] = 0;
    gz[5] = 0;
    gz[6] = 0;
    gz[7] = 0;
    gz[9] = 3; // Unix OS byte for cross-platform byte determinism
  }
  return gz;
}

/** Compresses a tar buffer into a deterministic .tgz stream (zeroed MTIME bytes 4..7, OS=Unix 0x03). */
export function gzipDeterministic(tarBuf: Buffer): Buffer {
  return normalizeDeterministicGzipHeader(gzipSync(tarBuf, { level: 6 }));
}

/** Non-blocking async variant of `gzipDeterministic` offloading gzip compression to libuv worker threads. */
export async function gzipDeterministicAsync(tarBuf: Buffer): Promise<Buffer> {
  return normalizeDeterministicGzipHeader(await gzipAsync(tarBuf, { level: 6 }));
}

function readCString(buf: Buffer, offset: number, length: number): string {
  const slice = buf.subarray(offset, offset + length);
  const nul = slice.indexOf(0);
  return (nul >= 0 ? slice.subarray(0, nul) : slice).toString('utf8');
}

function parseOctalField(buf: Buffer, offset: number, length: number, fieldName: string): number {
  const raw = readCString(buf, offset, length).trim();
  if (!raw) return 0;
  if (!/^[0-7]+$/.test(raw)) {
    throw new TarBundleError('INVALID_TAR_HEADER', `Malformed octal ${fieldName}: "${raw}"`);
  }
  const val = Number.parseInt(raw, 8);
  if (!Number.isSafeInteger(val) || val < 0) {
    throw new TarBundleError('INVALID_TAR_HEADER', `Out-of-range octal ${fieldName}: "${raw}"`);
  }
  return val;
}

function isZeroBlock(buf: Buffer, offset: number): boolean {
  for (let i = 0; i < TAR_BLOCK_SIZE; i++) {
    if (buf[offset + i] !== 0) return false;
  }
  return true;
}

/**
 * Strictly parses an uncompressed POSIX ustar archive, rejecting non-regular typeflags
 * (symlinks, hardlinks, directories, FIFOs, devices, PAX/GNU headers), invalid checksums,
 * path traversals, and duplicate entries.
 */
export function decodeSafeUstar(tarBuf: Buffer): Map<string, Buffer> {
  if (tarBuf.byteLength < TAR_BLOCK_SIZE || tarBuf.byteLength % TAR_BLOCK_SIZE !== 0) {
    throw new TarBundleError(
      'INVALID_TAR_HEADER',
      `Invalid tar archive length ${tarBuf.byteLength} (must be non-empty multiple of 512 bytes)`,
    );
  }

  const files = new Map<string, Buffer>();
  let offset = 0;

  while (offset + TAR_BLOCK_SIZE <= tarBuf.byteLength) {
    if (isZeroBlock(tarBuf, offset)) {
      break;
    }

    if (files.size >= BUNDLE_MAX_ENTRIES) {
      throw new TarBundleError(
        'TOO_MANY_ENTRIES',
        `Bundle exceeds maximum allowed entry count (${BUNDLE_MAX_ENTRIES})`,
      );
    }

    const header = tarBuf.subarray(offset, offset + TAR_BLOCK_SIZE);
    const declaredChecksum = parseOctalField(header, 148, 8, 'checksum');
    const computedChecksum = computeUstarChecksum(header);
    if (declaredChecksum !== computedChecksum) {
      throw new TarBundleError(
        'INVALID_TAR_HEADER',
        `Tar header checksum mismatch at offset ${offset} (declared ${declaredChecksum}, computed ${computedChecksum})`,
      );
    }

    const typeflagByte = header[156]!;
    if (typeflagByte !== 0x30 && typeflagByte !== 0x00) {
      const printable = typeflagByte >= 0x20 && typeflagByte <= 0x7e ? String.fromCharCode(typeflagByte) : `0x${typeflagByte.toString(16)}`;
      throw new TarBundleError(
        'FORBIDDEN_TAR_TYPEFLAG',
        `Non-regular tar entry typeflag "${printable}" rejected (only regular files '0' allowed)`,
      );
    }

    const name = readCString(header, 0, 100);
    const prefix = readCString(header, 345, 155);
    const rawPath = prefix ? `${prefix}/${name}` : name;
    const cleanPath = validateTarEntryPath(rawPath);

    if (files.has(cleanPath)) {
      throw new TarBundleError('DUPLICATE_TAR_ENTRY', `Duplicate tar entry rejected: "${cleanPath}"`);
    }

    const size = parseOctalField(header, 124, 12, 'size');
    const dataStart = offset + TAR_BLOCK_SIZE;
    const paddedSize = Math.ceil(size / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE;
    if (dataStart + paddedSize > tarBuf.byteLength) {
      throw new TarBundleError(
        'INVALID_TAR_HEADER',
        `Truncated tar entry "${cleanPath}": declared ${size} bytes exceeds archive bounds`,
      );
    }

    const data = Buffer.from(tarBuf.subarray(dataStart, dataStart + size));
    files.set(cleanPath, data);
    offset = dataStart + paddedSize;
  }

  return files;
}

export interface AuditProjectWorkspaceOptions {
  readonly commercialOnly?: boolean;
  readonly strict?: boolean;
}

export interface AuditMissingAsset {
  readonly path: string;
  readonly kind: DeclaredProjectAssetKind;
}

export interface AuditCorruptAsset {
  readonly path: string;
  readonly kind: DeclaredProjectAssetKind;
  readonly reason: string;
  readonly expectedSha256?: string;
  readonly actualSha256?: string;
  readonly expectedByteLength?: number;
  readonly actualByteLength?: number;
}

export interface ProjectWorkspaceAuditResult {
  readonly action: 'audit';
  readonly projectId: string;
  readonly projectName: string;
  readonly ok: boolean;
  readonly solvable: boolean;
  readonly commercialReady: boolean;
  readonly commercialOnly: boolean;
  readonly strict: boolean;
  readonly roomCount: number;
  readonly exitCount: number;
  readonly declaredAssetCount: number;
  readonly discoverableCount: number;
  readonly errorCount: number;
  readonly warningCount: number;
  readonly infoCount: number;
  readonly missingAssets: readonly AuditMissingAsset[];
  readonly corruptAssets: readonly AuditCorruptAsset[];
  readonly nonCommercialAssets: readonly { path: string; license: SpdxAssetLicense }[];
  readonly findings: readonly TownAuditFinding[];
}

/**
 * Read-only workspace auditor: runs the 5-pass `auditTownReachability` check, inspects SPDX
 * commercial readiness across all declared anchors/splats/sprites/voices/ambient stems, and verifies on-disk
 * existence, byteLength, and SHA-256 integrity for every referenced asset without packing a bundle.
 */
export function auditProjectWorkspace(
  store: ProjectStore,
  projectId: string,
  options?: AuditProjectWorkspaceOptions,
): ProjectWorkspaceAuditResult {
  const project = store.getProject(projectId);
  if (!project) {
    throw new TarBundleError('PROJECT_NOT_FOUND', `Project "${projectId}" not found`);
  }

  const commercialOnly = Boolean(options?.commercialOnly);
  const strict = Boolean(options?.strict);
  const reachability = auditTownReachability(project);
  const declaredAssets = enumerateDeclaredProjectAssets(project);

  const missingAssets: AuditMissingAsset[] = [];
  const corruptAssets: AuditCorruptAsset[] = [];
  const nonCommercialAssets: Array<{ path: string; license: SpdxAssetLicense }> = [];

  for (const asset of declaredAssets) {
    if (isNonCommercialAsset({ license: asset.license, commercialUseAllowed: asset.commercialUseAllowed })) {
      nonCommercialAssets.push({ path: asset.path, license: asset.license });
    }

    let buf: Buffer | null = null;
    if (asset.kind === 'anchor' && asset.path.startsWith('anchors/')) {
      buf = store.readAnchorBuffer(project.id, asset.path.slice('anchors/'.length));
    } else if (asset.kind === 'splat' && asset.roomId) {
      buf = store.readRoomSplatBuffer(project.id, asset.roomId)?.buffer ?? null;
    } else if (asset.kind === 'sprite' && asset.path.startsWith('sprites/')) {
      buf = store.readSpriteBuffer(project.id, asset.path.slice('sprites/'.length));
    } else if (asset.kind === 'voice' && asset.path.startsWith('voices/')) {
      buf = store.readVoiceBuffer(project.id, asset.path.slice('voices/'.length));
    } else if (asset.kind === 'ambient') {
      buf = store.readProjectAssetBuffer(project.id, asset.path);
    }

    if (!buf) {
      missingAssets.push({ path: asset.path, kind: asset.kind });
      continue;
    }

    const actualByteLength = buf.byteLength;
    const actualSha256 = sha256Hex(buf);
    const byteLengthMismatch =
      asset.expectedByteLength !== undefined && actualByteLength !== asset.expectedByteLength;
    const sha256Mismatch =
      asset.expectedSha256 !== undefined && actualSha256 !== asset.expectedSha256;
    if (byteLengthMismatch || sha256Mismatch) {
      const reasons: string[] = [];
      if (byteLengthMismatch) {
        reasons.push(`byteLength mismatch (expected=${asset.expectedByteLength}, actual=${actualByteLength})`);
      }
      if (sha256Mismatch) {
        reasons.push(`sha256 mismatch (expected=${asset.expectedSha256}, actual=${actualSha256})`);
      }
      corruptAssets.push({
        path: asset.path,
        kind: asset.kind,
        reason: reasons.join('; '),
        expectedSha256: asset.expectedSha256,
        actualSha256,
        expectedByteLength: asset.expectedByteLength,
        actualByteLength,
      });
    }
  }

  const errorCount = reachability.findings.filter((f) => f.severity === 'error').length;
  const warningCount = reachability.findings.filter((f) => f.severity === 'warning').length;
  const infoCount = reachability.findings.filter((f) => f.severity === 'info').length;
  const commercialReady = nonCommercialAssets.length === 0;
  const ok =
    reachability.solvable &&
    errorCount === 0 &&
    missingAssets.length === 0 &&
    corruptAssets.length === 0 &&
    (!commercialOnly || commercialReady) &&
    (!strict || warningCount === 0);

  return {
    action: 'audit',
    projectId: project.id,
    projectName: project.name,
    ok,
    solvable: reachability.solvable,
    commercialReady,
    commercialOnly,
    strict,
    roomCount: project.rooms.length,
    exitCount: project.exits.length,
    declaredAssetCount: declaredAssets.length,
    discoverableCount: reachability.discoverableCount,
    errorCount,
    warningCount,
    infoCount,
    missingAssets,
    corruptAssets,
    nonCommercialAssets,
    findings: reachability.findings,
  };
}

/**
 * Collects and license-validates a Charter Worlds project and all referenced anchors/splats
 * into deterministic archive entries + manifest. Reused by both `.cwbundle.tgz` and static Web Player export.
 */
export function collectExportProjectAssets(
  store: ProjectStore,
  projectId: string,
  options?: ExportBundleOptions,
): CollectedProjectExport {
  const source = store.getProject(projectId);
  if (!source) {
    throw new TarBundleError('PROJECT_NOT_FOUND', `Project "${projectId}" not found`);
  }

  const commercialOnly = Boolean(options?.commercialOnly);
  const stripNc = Boolean(options?.stripNc);
  const exportedAt = options?.exportedAt ?? new Date().toISOString();

  // Deep clone so stripping non-commercial refs never mutates live in-memory structures
  const cloned = structuredClone(source) as WalkWorldProject;
  const omittedAssets: BundleOmittedAsset[] = [];
  const omittedPathSet = new Set<string>();
  const nonCommercialViolations: BundleOmittedAsset[] = [];
  const missingAssets: BundleOmittedAsset[] = [];
  const missingPathSet = new Set<string>();
  const corruptAssets: BundleOmittedAsset[] = [];
  const corruptPathSet = new Set<string>();
  const assetEntries = new Map<string, CollectedProjectAsset>();

  const recordMissingAsset = (
    path: string,
    license: SpdxAssetLicense,
    reason: string,
  ): void => {
    if (!missingPathSet.has(path)) {
      missingPathSet.add(path);
      missingAssets.push({ path, reason, license });
    }
  };

  const recordCorruptAsset = (
    path: string,
    license: SpdxAssetLicense,
    reason: string,
  ): void => {
    if (!corruptPathSet.has(path)) {
      corruptPathSet.add(path);
      corruptAssets.push({ path, reason, license });
    }
  };

  const recordViolationOrStrip = (path: string, license: SpdxAssetLicense): boolean => {
    if (!commercialOnly) return false;
    if (!stripNc) {
      if (!nonCommercialViolations.some((v) => v.path === path)) {
        nonCommercialViolations.push({
          path,
          reason: `Asset carries non-commercial license (${license})`,
          license,
        });
      }
      return false;
    }
    if (!omittedPathSet.has(path)) {
      omittedPathSet.add(path);
      omittedAssets.push({
        path,
        reason: 'Stripped non-commercial asset (--commercial-only --strip-nc)',
        license,
      });
    }
    return true;
  };

  const upsertAssetEntry = (
    relPath: string,
    readBuffer: () => Buffer | null,
    prov: { license: SpdxAssetLicense; commercialUseAllowed: boolean },
    missingReason: string,
    expected?: { sha256?: string; byteLength?: number },
  ): void => {
    const normalized = {
      license: prov.license,
      commercialUseAllowed: isLicenseCommerciallyPermissive(prov.license)
        ? prov.commercialUseAllowed
        : false,
    };
    const checkExpected = (buf: Buffer): void => {
      if (!expected) return;
      const reasons: string[] = [];
      if (expected.byteLength !== undefined && buf.byteLength !== expected.byteLength) {
        reasons.push(
          `byteLength mismatch (expected=${expected.byteLength}, actual=${buf.byteLength})`,
        );
      }
      if (expected.sha256 !== undefined) {
        const actualSha = sha256Hex(buf);
        if (actualSha !== expected.sha256) {
          reasons.push(`sha256 mismatch (expected=${expected.sha256}, actual=${actualSha})`);
        }
      }
      if (reasons.length > 0) {
        recordCorruptAsset(relPath, normalized.license, reasons.join('; '));
      }
    };
    const existing = assetEntries.get(relPath);
    if (existing) {
      const merged = mergeProvenanceConservatively(existing, normalized);
      existing.license = merged.license;
      existing.commercialUseAllowed = merged.commercialUseAllowed;
      checkExpected(existing.data);
      return;
    }
    const buf = readBuffer();
    if (buf) {
      checkExpected(buf);
      assetEntries.set(relPath, {
        data: buf,
        license: normalized.license,
        commercialUseAllowed: normalized.commercialUseAllowed,
      });
    } else {
      recordMissingAsset(relPath, normalized.license, missingReason);
    }
  };

  const includeAnchor = (ref: AnchorImageRef | undefined): AnchorImageRef | undefined => {
    if (!ref) return undefined;
    const relPath = ref.relativePath;
    if (isNonCommercialAsset(ref.provenance)) {
      const stripped = recordViolationOrStrip(relPath, ref.provenance.license);
      if (stripped) return undefined;
    }
    upsertAssetEntry(
      relPath,
      () => store.readAnchorBuffer(source.id, relPath.replace(/^anchors\//, '')),
      ref.provenance,
      'Referenced anchor image file is missing on disk',
      { sha256: ref.sha256, byteLength: ref.byteLength },
    );
    return ref;
  };

  for (const room of cloned.rooms) {
    room.neural.canonicalAnchor = includeAnchor(room.neural.canonicalAnchor);
    room.neural.architecturalAnchor = includeAnchor(room.neural.architecturalAnchor);

    if (room.neural.entryAnchors) {
      const nextEntries: Record<string, AnchorImageRef> = {};
      for (const [k, v] of Object.entries(room.neural.entryAnchors)) {
        const kept = includeAnchor(v);
        if (kept) nextEntries[k] = kept;
      }
      room.neural.entryAnchors = Object.keys(nextEntries).length > 0 ? nextEntries : undefined;
    }

    if (room.neural.variantAnchors) {
      const nextVariants: Record<string, AnchorImageRef> = {};
      for (const [k, v] of Object.entries(room.neural.variantAnchors)) {
        const kept = includeAnchor(v);
        if (kept) nextVariants[k] = kept;
      }
      room.neural.variantAnchors = Object.keys(nextVariants).length > 0 ? nextVariants : undefined;
    }

    if (room.ambient.localAmbientStem) {
      const ambientPath = room.ambient.localAmbientStem;
      const prov = room.ambient.ambientStemProvenance ?? {
        license: 'UNSPECIFIED' as SpdxAssetLicense,
        commercialUseAllowed: false,
      };
      let stripped = false;
      if (isNonCommercialAsset(prov)) {
        stripped = recordViolationOrStrip(ambientPath, prov.license);
        if (stripped) {
          delete room.ambient.localAmbientStem;
          delete room.ambient.ambientStemProvenance;
        }
      }
      if (!stripped) {
        upsertAssetEntry(
          ambientPath,
          () => store.readProjectAssetBuffer(source.id, ambientPath),
          prov,
          'Referenced ambient audio stem file is missing on disk',
        );
      }
    }

    if (room.neural.bakedSplat) {
      const splat = room.neural.bakedSplat;
      if (isNonCommercialAsset(splat.provenance)) {
        const stripped = recordViolationOrStrip(splat.relativePath, splat.provenance.license);
        if (stripped) {
          delete room.neural.bakedSplat;
          continue;
        }
      }
      upsertAssetEntry(
        splat.relativePath,
        () => store.readRoomSplatBuffer(source.id, room.id)?.buffer ?? null,
        splat.provenance,
        'Referenced baked splat file is missing on disk',
        { sha256: splat.sha256, byteLength: splat.byteLength },
      );

      const includeStandeeSprite = (
        vis:
          | {
              relativePath: string;
              sha256?: string;
              byteLength?: number;
              provenance?: { license: SpdxAssetLicense; commercialUseAllowed: boolean };
            }
          | undefined,
      ): boolean => {
        if (!vis) return true;
        const prov = vis.provenance ?? {
          license: 'UNSPECIFIED' as SpdxAssetLicense,
          commercialUseAllowed: false,
        };
        if (isNonCommercialAsset(prov)) {
          const stripped = recordViolationOrStrip(vis.relativePath, prov.license);
          if (stripped) return false;
        }
        if (vis.relativePath.startsWith('sprites/')) {
          const filename = vis.relativePath.slice('sprites/'.length);
          upsertAssetEntry(
            vis.relativePath,
            () => store.readSpriteBuffer(source.id, filename),
            prov,
            'Referenced standee sprite file is missing on disk',
            { sha256: vis.sha256, byteLength: vis.byteLength },
          );
        }
        return true;
      };

      if (splat.occupantAnchors) {
        for (const anchor of Object.values(splat.occupantAnchors)) {
          if (anchor.standeeVisual && !includeStandeeSprite(anchor.standeeVisual)) {
            delete anchor.standeeVisual;
          }
        }
      }
      if (splat.hotspotAnchors) {
        for (const pin of Object.values(splat.hotspotAnchors)) {
          if (pin.standeeVisual && !includeStandeeSprite(pin.standeeVisual)) {
            delete pin.standeeVisual;
          }
          if (pin.propMachine) {
            for (const st of pin.propMachine.states) {
              if (st.standeeVisual && !includeStandeeSprite(st.standeeVisual)) {
                delete st.standeeVisual;
              }
            }
          }
        }
      }
    }
  }

  // Collect declared RPG voice stems (`voices/*.mp3|wav`) with identical SPDX commercial-only / strip-nc gating
  if (cloned.rpg?.voiceStems && cloned.rpg.voiceStems.length > 0) {
    const keptVoiceStems: typeof cloned.rpg.voiceStems = [];
    const strippedVoiceIds = new Set<string>();

    for (const stem of cloned.rpg.voiceStems) {
      const prov = stem.provenance ?? {
        license: 'UNSPECIFIED' as SpdxAssetLicense,
        commercialUseAllowed: false,
      };
      if (isNonCommercialAsset(prov)) {
        const stripped = recordViolationOrStrip(stem.relativePath, prov.license);
        if (stripped) {
          strippedVoiceIds.add(stem.id);
          continue;
        }
      }
      if (stem.relativePath.startsWith('voices/')) {
        const filename = stem.relativePath.slice('voices/'.length);
        upsertAssetEntry(
          stem.relativePath,
          () => store.readVoiceBuffer(source.id, filename),
          prov,
          'Referenced voice stem file is missing on disk',
          { sha256: stem.sha256, byteLength: stem.byteLength },
        );
      }
      keptVoiceStems.push(stem);
    }

    if (strippedVoiceIds.size > 0) {
      cloned.rpg.voiceStems = keptVoiceStems;
      for (const dlg of cloned.rpg.dialogues) {
        for (const node of Object.values(dlg.nodes)) {
          if (node.voiceCueId && strippedVoiceIds.has(node.voiceCueId)) {
            delete node.voiceCueId;
          }
        }
      }
    }
  }

  if (nonCommercialViolations.length > 0) {
    const summary = nonCommercialViolations.map((v) => `${v.path} (${v.license})`).join(', ');
    throw new TarBundleError(
      'NON_COMMERCIAL_ASSET',
      `Refusing --commercial-only export: ${nonCommercialViolations.length} non-commercial asset(s) present (${summary}). Re-run with --strip-nc to omit them.`,
      nonCommercialViolations,
    );
  }

  if (missingAssets.length > 0) {
    missingAssets.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const summary = missingAssets.map((m) => m.path).join(', ');
    throw new TarBundleError(
      'MISSING_ASSET',
      `Refusing export: ${missingAssets.length} referenced asset file(s) missing on disk (${summary}).`,
      missingAssets,
    );
  }

  if (corruptAssets.length > 0) {
    corruptAssets.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const summary = corruptAssets.map((c) => `${c.path} (${c.reason})`).join(', ');
    throw new TarBundleError(
      'SHA256_MISMATCH',
      `Refusing export: ${corruptAssets.length} referenced asset file(s) failed integrity verification (${summary}).`,
      corruptAssets,
    );
  }

  const normalizedProject = WalkWorldProjectSchema.parse(cloned);
  const projectBuf = Buffer.from(JSON.stringify(normalizedProject, null, 2) + '\n', 'utf8');

  const manifestFiles: BundleManifestFileEntry[] = [
    {
      path: 'project.charter.json',
      sha256: sha256Hex(projectBuf),
      byteLength: projectBuf.byteLength,
      license: 'MIT',
      commercialUseAllowed: true,
    },
  ];

  const entries: TarEntryInput[] = [{ path: 'project.charter.json', data: projectBuf }];

  const sortedAssetPaths = [...assetEntries.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const relPath of sortedAssetPaths) {
    const item = assetEntries.get(relPath)!;
    manifestFiles.push({
      path: relPath,
      sha256: sha256Hex(item.data),
      byteLength: item.data.byteLength,
      license: item.license,
      commercialUseAllowed: item.commercialUseAllowed,
    });
    entries.push({ path: relPath, data: item.data });
  }

  manifestFiles.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  omittedAssets.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const manifest = BundleManifestSchema.parse({
    schemaVersion: 1,
    projectId: normalizedProject.id,
    exportedAt,
    commercialOnly,
    files: manifestFiles,
    omittedAssets,
  });

  const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  entries.push({ path: 'bundle-manifest.json', data: manifestBuf });

  return {
    project: normalizedProject,
    projectBuf,
    assetEntries,
    manifest,
    manifestBuf,
    entries,
  };
}

/**
 * Shared server-side export preflight gate: runs `auditTownReachability` on the post-strip
 * cloned project and fails closed with `TarBundleError('UNSOLVABLE_WORLD')` when
 * `audit.solvable === false`, unless the caller explicitly sets `allowUnsolvable: true`.
 */
export function runExportPreflightGate(
  project: WalkWorldProject,
  options?: ExportPreflightOptions,
): ExportPreflightResult {
  const audit = auditTownReachability(project);
  const errorFindings = audit.findings.filter((f) => f.severity === 'error');
  const warningCount = audit.findings.filter((f) => f.severity === 'warning').length;
  const bakedRoomCount = project.rooms.filter((r) => Boolean(r.neural.bakedSplat)).length;
  const auditSummary: BundleAuditSummary = {
    solvable: audit.solvable,
    roomCount: project.rooms.length,
    bakedRoomCount,
    reachableRoomCount: audit.reachableRoomIds.length,
    discoverableCount: audit.discoverableCount,
    errorCount: errorFindings.length,
    warningCount,
  };

  if (!audit.solvable && !options?.allowUnsolvable) {
    const details = errorFindings
      .slice(0, 5)
      .map((f) => `${f.code}: ${f.message}`)
      .join('; ');
    const suffix = errorFindings.length > 5 ? ` (+${errorFindings.length - 5} more)` : '';
    throw new TarBundleError(
      'UNSOLVABLE_WORLD',
      `Refusing export: reachability audit reported solvable=false with ${errorFindings.length} error(s)${details ? ` (${details}${suffix})` : ''}. Fix the audit findings or re-run with --allow-unsolvable.`,
      undefined,
      errorFindings,
    );
  }

  return { audit, auditSummary };
}

/**
 * Exports a Charter Worlds project and all referenced anchors/splats into a deterministic
 * `.cwbundle.tgz` archive with SHA-256 manifest, reachability preflight, and commercial-license gate enforcement.
 */
export function exportProjectBundle(
  store: ProjectStore,
  projectId: string,
  options?: ExportBundleOptions,
): ExportBundleResult {
  const collected = collectExportProjectAssets(store, projectId, options);
  const { auditSummary } = runExportPreflightGate(collected.project, {
    allowUnsolvable: options?.allowUnsolvable,
  });
  const manifest = BundleManifestSchema.parse({
    ...collected.manifest,
    auditSummary,
  });
  const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  const entries = collected.entries.map((entry) =>
    entry.path === 'bundle-manifest.json' ? { path: entry.path, data: manifestBuf } : entry,
  );
  const tarBuf = encodeDeterministicUstar(entries);
  const tgzBuffer = gzipDeterministic(tarBuf);
  return {
    tgzBuffer,
    manifest,
    sha256: sha256Hex(tgzBuffer),
  };
}

/** Non-blocking async variant of `exportProjectBundle` offloading gzip compression off the event loop. */
export async function exportProjectBundleAsync(
  store: ProjectStore,
  projectId: string,
  options?: ExportBundleOptions,
): Promise<ExportBundleResult> {
  const collected = collectExportProjectAssets(store, projectId, options);
  const { auditSummary } = runExportPreflightGate(collected.project, {
    allowUnsolvable: options?.allowUnsolvable,
  });
  const manifest = BundleManifestSchema.parse({
    ...collected.manifest,
    auditSummary,
  });
  const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  const entries = collected.entries.map((entry) =>
    entry.path === 'bundle-manifest.json' ? { path: entry.path, data: manifestBuf } : entry,
  );
  const tarBuf = encodeDeterministicUstar(entries);
  const tgzBuffer = await gzipDeterministicAsync(tarBuf);
  return {
    tgzBuffer,
    manifest,
    sha256: sha256Hex(tgzBuffer),
  };
}

function verifyDecodedTarBundle(
  rawBuf: Buffer,
  tarBuf: Buffer,
): DecodedProjectBundle {
  const extracted = decodeSafeUstar(tarBuf);
  const manifestRaw = extracted.get('bundle-manifest.json');
  if (!manifestRaw) {
    throw new TarBundleError('MISSING_MANIFEST', 'Bundle is missing required bundle-manifest.json');
  }

  let manifest: BundleManifest;
  try {
    manifest = BundleManifestSchema.parse(JSON.parse(manifestRaw.toString('utf8')));
  } catch (err) {
    throw new TarBundleError(
      'MANIFEST_MISMATCH',
      `Invalid bundle-manifest.json: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const expectedPaths = new Set<string>(['bundle-manifest.json']);
  let totalDecompressedBytes = manifestRaw.byteLength;
  for (const entry of manifest.files) {
    if (!ALLOWED_BUNDLE_ASSET_RE.test(entry.path)) {
      throw new TarBundleError(
        'FORBIDDEN_TAR_PATH',
        `Manifest declares disallowed asset path: "${entry.path}"`,
      );
    }
    expectedPaths.add(entry.path);
    const data = extracted.get(entry.path);
    if (!data) {
      throw new TarBundleError(
        'MANIFEST_MISMATCH',
        `Manifest entry "${entry.path}" is missing from tar archive`,
      );
    }
    if (data.byteLength !== entry.byteLength) {
      throw new TarBundleError(
        'MANIFEST_MISMATCH',
        `Byte length mismatch for "${entry.path}" (manifest=${entry.byteLength}, actual=${data.byteLength})`,
      );
    }
    const actualSha = sha256Hex(data);
    if (actualSha !== entry.sha256) {
      throw new TarBundleError(
        'SHA256_MISMATCH',
        `SHA-256 verification failed for "${entry.path}" (manifest=${entry.sha256}, actual=${actualSha})`,
      );
    }
    totalDecompressedBytes += data.byteLength;
  }

  for (const actualPath of extracted.keys()) {
    if (!expectedPaths.has(actualPath)) {
      throw new TarBundleError(
        'MANIFEST_MISMATCH',
        `Archive contains undeclared extra file "${actualPath}" not listed in bundle-manifest.json`,
      );
    }
  }

  const projectRaw = extracted.get('project.charter.json');
  if (!projectRaw) {
    throw new TarBundleError('INVALID_PROJECT', 'Bundle is missing project.charter.json');
  }

  let parsedProject: WalkWorldProject;
  try {
    parsedProject = parseWalkWorldProject(JSON.parse(projectRaw.toString('utf8')));
  } catch (err) {
    throw new TarBundleError(
      'INVALID_PROJECT',
      `Invalid project.charter.json: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // [c12bddac] Verify every asset declared by project.charter.json is actually present in the bundle archive
  const declaredAssets = enumerateDeclaredProjectAssets(parsedProject);
  const missingDeclared: BundleOmittedAsset[] = [];
  for (const asset of declaredAssets) {
    if (!extracted.has(asset.path)) {
      missingDeclared.push({
        path: asset.path,
        reason: `Declared ${asset.kind} asset is missing from bundle archive`,
        license: asset.license,
      });
    }
  }
  if (missingDeclared.length > 0) {
    const preview = missingDeclared
      .slice(0, 5)
      .map((m) => m.path)
      .join(', ');
    throw new TarBundleError(
      'MISSING_ASSET',
      `Bundle project.charter.json references ${missingDeclared.length} missing asset(s) absent from archive: ${preview}`,
      missingDeclared,
    );
  }

  const corruptDeclared: BundleOmittedAsset[] = [];
  for (const asset of declaredAssets) {
    const data = extracted.get(asset.path);
    if (!data) continue;
    const reasons: string[] = [];
    if (asset.expectedByteLength !== undefined && data.byteLength !== asset.expectedByteLength) {
      reasons.push(
        `byteLength mismatch (expected=${asset.expectedByteLength}, actual=${data.byteLength})`,
      );
    }
    if (asset.expectedSha256 !== undefined) {
      const actualSha = sha256Hex(data);
      if (actualSha !== asset.expectedSha256) {
        reasons.push(`sha256 mismatch (expected=${asset.expectedSha256}, actual=${actualSha})`);
      }
    }
    if (reasons.length > 0) {
      corruptDeclared.push({
        path: asset.path,
        reason: `Declared ${asset.kind} asset failed integrity verification: ${reasons.join('; ')}`,
        license: asset.license,
      });
    }
  }
  if (corruptDeclared.length > 0) {
    const preview = corruptDeclared
      .slice(0, 5)
      .map((c) => c.path)
      .join(', ');
    throw new TarBundleError(
      'SHA256_MISMATCH',
      `Bundle project.charter.json integrity verification failed for ${corruptDeclared.length} asset(s): ${preview}`,
      corruptDeclared,
    );
  }

  return {
    project: parsedProject,
    manifest,
    files: extracted,
    sha256: sha256Hex(rawBuf),
    compressedBytes: rawBuf.byteLength,
    totalDecompressedBytes,
  };
}

/**
 * Strictly verifies and decodes a `.cwbundle.tgz` archive entirely in memory (zero disk writes).
 * Enforces compressed upload cap, gzip bomb cap (256 MiB), regular-file-only tar entries,
 * allowed asset path whitelist, and SHA-256 + byteLength verification for every file.
 */
export function verifyAndDecodeProjectBundle(
  tgzBytes: Buffer | Uint8Array,
  options?: VerifyBundleOptions,
): DecodedProjectBundle {
  const maxCompressed = options?.maxCompressedBytes ?? BUNDLE_MAX_COMPRESSED_BYTES;
  const maxDecompressed = options?.maxDecompressedBytes ?? BUNDLE_MAX_DECOMPRESSED_BYTES;
  const rawBuf = Buffer.isBuffer(tgzBytes) ? tgzBytes : Buffer.from(tgzBytes);

  if (rawBuf.byteLength === 0) {
    throw new TarBundleError('INVALID_GZIP', 'Bundle payload is empty');
  }
  if (rawBuf.byteLength > maxCompressed) {
    throw new TarBundleError(
      'PAYLOAD_TOO_LARGE',
      `Compressed bundle (${rawBuf.byteLength} bytes) exceeds ${maxCompressed} byte limit`,
    );
  }

  let tarBuf: Buffer;
  try {
    tarBuf = gunzipSync(rawBuf, { maxOutputLength: maxDecompressed });
  } catch (err) {
    const e = err as { code?: string; message?: string };
    if (e.code === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength/i.test(e.message ?? '')) {
      throw new TarBundleError(
        'GZIP_BOMB',
        `Decompressed bundle exceeds ${maxDecompressed} byte safety ceiling`,
      );
    }
    throw new TarBundleError(
      'INVALID_GZIP',
      `Failed to decompress gzip bundle: ${e.message ?? String(err)}`,
    );
  }

  return verifyDecodedTarBundle(rawBuf, tarBuf);
}

/** Non-blocking async variant of `verifyAndDecodeProjectBundle` offloading gunzip off the event loop. */
export async function verifyAndDecodeProjectBundleAsync(
  tgzBytes: Buffer | Uint8Array,
  options?: VerifyBundleOptions,
): Promise<DecodedProjectBundle> {
  const maxCompressed = options?.maxCompressedBytes ?? BUNDLE_MAX_COMPRESSED_BYTES;
  const maxDecompressed = options?.maxDecompressedBytes ?? BUNDLE_MAX_DECOMPRESSED_BYTES;
  const rawBuf = Buffer.isBuffer(tgzBytes) ? tgzBytes : Buffer.from(tgzBytes);

  if (rawBuf.byteLength === 0) {
    throw new TarBundleError('INVALID_GZIP', 'Bundle payload is empty');
  }
  if (rawBuf.byteLength > maxCompressed) {
    throw new TarBundleError(
      'PAYLOAD_TOO_LARGE',
      `Compressed bundle (${rawBuf.byteLength} bytes) exceeds ${maxCompressed} byte limit`,
    );
  }

  let tarBuf: Buffer;
  try {
    tarBuf = await gunzipAsync(rawBuf, { maxOutputLength: maxDecompressed });
  } catch (err) {
    const e = err as { code?: string; message?: string };
    if (e.code === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength/i.test(e.message ?? '')) {
      throw new TarBundleError(
        'GZIP_BOMB',
        `Decompressed bundle exceeds ${maxDecompressed} byte safety ceiling`,
      );
    }
    throw new TarBundleError(
      'INVALID_GZIP',
      `Failed to decompress gzip bundle: ${e.message ?? String(err)}`,
    );
  }

  return verifyDecodedTarBundle(rawBuf, tarBuf);
}

/**
 * Inspects a `.cwbundle.tgz` archive purely in memory (zero disk writes), reporting
 * room/splat/anchor/portal counts, SHA-256 integrity, and commercial-license audit status.
 */
export function inspectProjectBundle(
  tgzBytes: Buffer | Uint8Array,
  options?: VerifyBundleOptions,
): InspectBundleResult {
  const decoded = verifyAndDecodeProjectBundle(tgzBytes, options);
  const bakedSplatCount = decoded.project.rooms.filter((r) => Boolean(r.neural.bakedSplat)).length;
  const portalAnchorCount = decoded.project.rooms.reduce(
    (sum, r) => sum + Object.keys(r.neural.bakedSplat?.portalAnchors ?? {}).length,
    0,
  );
  const hotspotAnchorCount = decoded.project.rooms.reduce(
    (sum, r) => sum + Object.keys(r.neural.bakedSplat?.hotspotAnchors ?? {}).length,
    0,
  );
  const reachabilityAudit = auditTownReachability(decoded.project);
  const anchorCount = decoded.manifest.files.filter((f) => f.path.startsWith('anchors/')).length;
  const nonCommercialAssets = decoded.manifest.files
    .filter((f) => f.path !== 'project.charter.json' && isNonCommercialAsset(f))
    .map((f) => ({ path: f.path, license: f.license }));

  return {
    projectId: decoded.project.id,
    name: decoded.project.name,
    genre: decoded.project.genre,
    roomCount: decoded.project.rooms.length,
    exitCount: decoded.project.exits.length,
    bakedSplatCount,
    anchorCount,
    portalAnchorCount,
    hotspotAnchorCount,
    discoverableCount: reachabilityAudit.discoverableCount,
    solvable: reachabilityAudit.solvable,
    reachabilityAudit,
    fileCount: decoded.manifest.files.length,
    compressedBytes: decoded.compressedBytes,
    totalDecompressedBytes: decoded.totalDecompressedBytes,
    sha256: decoded.sha256,
    commercialOnly: decoded.manifest.commercialOnly,
    commercialSafe: nonCommercialAssets.length === 0,
    nonCommercialAssets,
    omittedAssets: decoded.manifest.omittedAssets,
    manifest: decoded.manifest,
  };
}

function persistDecodedProjectBundle(
  store: ProjectStore,
  decoded: DecodedProjectBundle,
  options?: ImportBundleOptions,
): ImportBundleResult {
  const { project: parsedProject, manifest, files: extracted } = decoded;
  const worldsDirReal = store.getWorldsDirReal();
  let targetProjectId: string;
  if (options?.projectId !== undefined) {
    const clean = options.projectId.trim();
    if (!SAFE_PROJECT_ID_RE.test(clean)) {
      throw new TarBundleError('INVALID_PROJECT', `Invalid target projectId: "${options.projectId}"`);
    }
    targetProjectId = clean;
    const existingDir = resolveContainedPath(worldsDirReal, targetProjectId);
    if (existsSync(existingDir) && !options.overwrite) {
      throw new TarBundleError(
        'PROJECT_ALREADY_EXISTS',
        `Project "${targetProjectId}" already exists. Omit --project-id to allocate a unique ID or choose another.`,
      );
    }
  } else {
    targetProjectId = store.resolveUniqueProjectId(parsedProject.id);
  }

  const finalProject: WalkWorldProject = WalkWorldProjectSchema.parse({
    ...parsedProject,
    id: targetProjectId,
  });

  const stageName = `.bundle-stage-${randomUUID().slice(0, 8)}`;
  const stageDir = resolveContainedPath(worldsDirReal, stageName);
  const targetDir = resolveContainedPath(worldsDirReal, targetProjectId);
  let backupDir: string | null = null;

  try {
    mkdirSync(stageDir, { recursive: true });
    mkdirSync(resolveContainedPath(stageDir, 'anchors'), { recursive: true });

    for (const entry of manifest.files) {
      if (entry.path === 'project.charter.json') continue;
      const destPath = resolveContainedPath(stageDir, entry.path);
      mkdirSync(dirname(destPath), { recursive: true });
      writeFileSync(destPath, extracted.get(entry.path)!);
    }

    writeFileSync(
      resolveContainedPath(stageDir, 'project.charter.json'),
      JSON.stringify(finalProject, null, 2) + '\n',
      'utf8',
    );

    if (existsSync(targetDir) && options?.overwrite) {
      backupDir = resolveContainedPath(worldsDirReal, `${targetProjectId}.bak-${randomUUID()}`);
      renameSync(targetDir, backupDir);
    }
    renameSync(stageDir, targetDir);
  } catch (err) {
    if (backupDir && existsSync(backupDir) && !existsSync(targetDir)) {
      try {
        renameSync(backupDir, targetDir);
        backupDir = null;
      } catch {
        // Keep backupDir intact on disk if rollback rename also fails.
      }
    }
    rmSync(stageDir, { recursive: true, force: true });
    throw err;
  }

  if (backupDir && existsSync(backupDir)) {
    rmSync(backupDir, { recursive: true, force: true });
  }

  const persisted = store.getProject(targetProjectId);
  if (!persisted) {
    throw new TarBundleError('INVALID_PROJECT', `Failed to reload imported project "${targetProjectId}"`);
  }

  return {
    project: persisted,
    manifest,
    omittedAssets: manifest.omittedAssets,
  };
}

/**
 * Verifies and atomically imports a `.cwbundle.tgz` archive into `ProjectStore`.
 * Enforces gzip bomb cap (256 MiB), regular-file-only tar entries, strict SHA-256 + byteLength
 * manifest verification, and atomic staging so failed imports leave zero partial writes on disk.
 */
export function importProjectBundle(
  store: ProjectStore,
  tgzBytes: Buffer | Uint8Array,
  options?: ImportBundleOptions,
): ImportBundleResult {
  const decoded = verifyAndDecodeProjectBundle(tgzBytes, options);
  return persistDecodedProjectBundle(store, decoded, options);
}

/** Non-blocking async variant of `importProjectBundle` offloading gunzip off the event loop. */
export async function importProjectBundleAsync(
  store: ProjectStore,
  tgzBytes: Buffer | Uint8Array,
  options?: ImportBundleOptions,
): Promise<ImportBundleResult> {
  const decoded = await verifyAndDecodeProjectBundleAsync(tgzBytes, options);
  return persistDecodedProjectBundle(store, decoded, options);
}
