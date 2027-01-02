// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/zip-writer.ts
// Write-only zero-dependency deterministic PKZIP encoder using Node 22+ native zlib.crc32 + deflateRawSync.
// Strictly server-side; zero ZIP parsing/extraction surface (no decompression bomb risk).

import { extname } from 'node:path';
import { promisify } from 'node:util';
import { crc32, deflateRaw, deflateRawSync } from 'node:zlib';

const deflateRawAsync = promisify(deflateRaw);

export const ZIP_MAX_ENTRIES = 4096;
export const ZIP_MAX_UINT32 = 0xffff_fffe;

const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const END_OF_CENTRAL_DIR_SIG = 0x06054b50;

const ZIP_VERSION_NEEDED = 20; // 2.0 (DEFLATE + folders)
const ZIP_VERSION_MADE_BY = (3 << 8) | 20; // Unix (3) + spec 2.0
const ZIP_FLAG_UTF8 = 0x0800; // Bit 11: UTF-8 filename encoding
const ZIP_METHOD_STORE = 0;
const ZIP_METHOD_DEFLATE = 8;
const ZIP_DOS_TIME_ZERO = 0x0000; // 00:00:00 (deterministic)
const ZIP_DOS_DATE_1980 = 0x0021; // 1980-01-01 (deterministic)
const ZIP_UNIX_FILE_ATTR = (0o100644 << 16) >>> 0; // -rw-r--r-- regular file

const STORE_ONLY_EXTENSIONS = new Set([
  '.spz',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.gz',
  '.tgz',
  '.zip',
  '.woff2',
  '.mp3',
  '.ogg',
  '.opus',
]);

export type ZipWriterErrorCode =
  | 'FORBIDDEN_ZIP_PATH'
  | 'DUPLICATE_ZIP_ENTRY'
  | 'TOO_MANY_ENTRIES'
  | 'ARCHIVE_TOO_LARGE';

export class ZipWriterError extends Error {
  readonly code: ZipWriterErrorCode;

  constructor(code: ZipWriterErrorCode, message: string) {
    super(message);
    this.name = 'ZipWriterError';
    this.code = code;
  }
}

export interface ZipEntryInput {
  path: string;
  data: Buffer | Uint8Array;
}

export function validateZipEntryPath(rawPath: string): string {
  if (
    !rawPath ||
    Buffer.byteLength(rawPath, 'utf8') > 512 ||
    rawPath.includes('\0') ||
    rawPath.includes('\\')
  ) {
    throw new ZipWriterError('FORBIDDEN_ZIP_PATH', `Rejected unsafe ZIP entry path: "${rawPath}"`);
  }
  if (rawPath.startsWith('/') || /^[a-zA-Z]:/.test(rawPath)) {
    throw new ZipWriterError(
      'FORBIDDEN_ZIP_PATH',
      `Absolute ZIP entry path rejected: "${rawPath}"`,
    );
  }
  const segs = rawPath.split('/');
  if (segs.some((s) => s === '' || s === '.' || s === '..')) {
    throw new ZipWriterError(
      'FORBIDDEN_ZIP_PATH',
      `Traversal or empty path segment rejected: "${rawPath}"`,
    );
  }
  return rawPath;
}

/**
 * Encodes regular-file entries into a byte-deterministic PKZIP archive suitable for itch.io HTML5 uploads.
 * Uses STORE (0) for already-compressed binaries (.spz/.jpg/.png/.gz) and DEFLATE (8) for compressible text/JS/PLY,
 * falling back to STORE when DEFLATE does not shrink the payload.
 */
export function encodeDeterministicZip(
  entries: readonly ZipEntryInput[],
  options?: { maxArchiveBytes?: number },
): Buffer {
  if (entries.length > ZIP_MAX_ENTRIES) {
    throw new ZipWriterError(
      'TOO_MANY_ENTRIES',
      `ZIP entry count (${entries.length}) exceeds limit (${ZIP_MAX_ENTRIES})`,
    );
  }

  const maxArchiveBytes = Math.min(options?.maxArchiveBytes ?? ZIP_MAX_UINT32, ZIP_MAX_UINT32);
  const seen = new Set<string>();
  const normalized = entries.map((entry) => {
    const cleanPath = validateZipEntryPath(entry.path);
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    return { path: cleanPath, data };
  });

  normalized.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  for (const item of normalized) {
    if (seen.has(item.path)) {
      throw new ZipWriterError('DUPLICATE_ZIP_ENTRY', `Duplicate ZIP entry path: "${item.path}"`);
    }
    seen.add(item.path);
  }

  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let localOffset = 0;
  let centralSize = 0;

  for (const item of normalized) {
    const nameBuf = Buffer.from(item.path, 'utf8');
    const uncompressedSize = item.data.byteLength;
    if (uncompressedSize > maxArchiveBytes) {
      throw new ZipWriterError(
        'ARCHIVE_TOO_LARGE',
        `ZIP entry "${item.path}" (${uncompressedSize} bytes) exceeds 32-bit PKZIP limit`,
      );
    }

    const ext = extname(item.path).toLowerCase();
    let method = ZIP_METHOD_STORE;
    let payload = item.data;

    if (uncompressedSize > 0 && !STORE_ONLY_EXTENSIONS.has(ext)) {
      const deflated = deflateRawSync(item.data, { level: 6 });
      if (deflated.byteLength < uncompressedSize) {
        method = ZIP_METHOD_DEFLATE;
        payload = deflated;
      }
    }

    const compressedSize = payload.byteLength;
    const entryCrc = crc32(item.data) >>> 0;

    if (localOffset > maxArchiveBytes) {
      throw new ZipWriterError('ARCHIVE_TOO_LARGE', 'ZIP archive exceeds 32-bit offset limit');
    }

    // Local File Header (30 bytes + filename)
    const lfh = Buffer.allocUnsafe(30);
    lfh.writeUInt32LE(LOCAL_FILE_HEADER_SIG, 0);
    lfh.writeUInt16LE(ZIP_VERSION_NEEDED, 4);
    lfh.writeUInt16LE(ZIP_FLAG_UTF8, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(ZIP_DOS_TIME_ZERO, 10);
    lfh.writeUInt16LE(ZIP_DOS_DATE_1980, 12);
    lfh.writeUInt32LE(entryCrc, 14);
    lfh.writeUInt32LE(compressedSize, 18);
    lfh.writeUInt32LE(uncompressedSize, 22);
    lfh.writeUInt16LE(nameBuf.byteLength, 26);
    lfh.writeUInt16LE(0, 28); // extra field length

    localChunks.push(lfh, nameBuf);
    if (compressedSize > 0) {
      localChunks.push(payload);
    }

    // Central Directory File Header (46 bytes + filename)
    const cdh = Buffer.allocUnsafe(46);
    cdh.writeUInt32LE(CENTRAL_DIR_HEADER_SIG, 0);
    cdh.writeUInt16LE(ZIP_VERSION_MADE_BY, 4);
    cdh.writeUInt16LE(ZIP_VERSION_NEEDED, 6);
    cdh.writeUInt16LE(ZIP_FLAG_UTF8, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(ZIP_DOS_TIME_ZERO, 12);
    cdh.writeUInt16LE(ZIP_DOS_DATE_1980, 14);
    cdh.writeUInt32LE(entryCrc, 16);
    cdh.writeUInt32LE(compressedSize, 20);
    cdh.writeUInt32LE(uncompressedSize, 24);
    cdh.writeUInt16LE(nameBuf.byteLength, 28);
    cdh.writeUInt16LE(0, 30); // extra field length
    cdh.writeUInt16LE(0, 32); // comment length
    cdh.writeUInt16LE(0, 34); // disk number start
    cdh.writeUInt16LE(0, 36); // internal file attributes
    cdh.writeUInt32LE(ZIP_UNIX_FILE_ATTR, 38); // external file attributes
    cdh.writeUInt32LE(localOffset, 42); // relative offset of local header

    centralChunks.push(cdh, nameBuf);
    centralSize += 46 + nameBuf.byteLength;
    localOffset += 30 + nameBuf.byteLength + compressedSize;

    if (localOffset + centralSize + 22 > maxArchiveBytes) {
      throw new ZipWriterError('ARCHIVE_TOO_LARGE', 'ZIP archive exceeds maximum size limit');
    }
  }

  // End of Central Directory Record (22 bytes)
  const eocd = Buffer.allocUnsafe(22);
  eocd.writeUInt32LE(END_OF_CENTRAL_DIR_SIG, 0);
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // disk with start of CD
  eocd.writeUInt16LE(normalized.length, 8); // entries on this disk
  eocd.writeUInt16LE(normalized.length, 10); // total entries
  eocd.writeUInt32LE(centralSize, 12); // size of CD
  eocd.writeUInt32LE(localOffset, 16); // offset of start of CD
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}

/**
 * Non-blocking async variant of `encodeDeterministicZip` that offloads per-entry raw DEFLATE
 * compression to Node's libuv worker pool so Studio HTTP exports never stall the event loop.
 * Emits byte-identical PKZIP archives to `encodeDeterministicZip`.
 */
export async function encodeDeterministicZipAsync(
  entries: readonly ZipEntryInput[],
  options?: { maxArchiveBytes?: number },
): Promise<Buffer> {
  if (entries.length > ZIP_MAX_ENTRIES) {
    throw new ZipWriterError(
      'TOO_MANY_ENTRIES',
      `ZIP entry count (${entries.length}) exceeds limit (${ZIP_MAX_ENTRIES})`,
    );
  }

  const maxArchiveBytes = Math.min(options?.maxArchiveBytes ?? ZIP_MAX_UINT32, ZIP_MAX_UINT32);
  const seen = new Set<string>();
  const normalized = entries.map((entry) => {
    const cleanPath = validateZipEntryPath(entry.path);
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    return { path: cleanPath, data };
  });

  normalized.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  for (const item of normalized) {
    if (seen.has(item.path)) {
      throw new ZipWriterError('DUPLICATE_ZIP_ENTRY', `Duplicate ZIP entry path: "${item.path}"`);
    }
    seen.add(item.path);
  }

  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let localOffset = 0;
  let centralSize = 0;

  for (const item of normalized) {
    const nameBuf = Buffer.from(item.path, 'utf8');
    const uncompressedSize = item.data.byteLength;
    if (uncompressedSize > maxArchiveBytes) {
      throw new ZipWriterError(
        'ARCHIVE_TOO_LARGE',
        `ZIP entry "${item.path}" (${uncompressedSize} bytes) exceeds 32-bit PKZIP limit`,
      );
    }

    const ext = extname(item.path).toLowerCase();
    let method = ZIP_METHOD_STORE;
    let payload = item.data;

    if (uncompressedSize > 0 && !STORE_ONLY_EXTENSIONS.has(ext)) {
      const deflated = await deflateRawAsync(item.data, { level: 6 });
      if (deflated.byteLength < uncompressedSize) {
        method = ZIP_METHOD_DEFLATE;
        payload = deflated;
      }
    }

    const compressedSize = payload.byteLength;
    const entryCrc = crc32(item.data) >>> 0;

    if (localOffset > maxArchiveBytes) {
      throw new ZipWriterError('ARCHIVE_TOO_LARGE', 'ZIP archive exceeds 32-bit offset limit');
    }

    const lfh = Buffer.allocUnsafe(30);
    lfh.writeUInt32LE(LOCAL_FILE_HEADER_SIG, 0);
    lfh.writeUInt16LE(ZIP_VERSION_NEEDED, 4);
    lfh.writeUInt16LE(ZIP_FLAG_UTF8, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(ZIP_DOS_TIME_ZERO, 10);
    lfh.writeUInt16LE(ZIP_DOS_DATE_1980, 12);
    lfh.writeUInt32LE(entryCrc, 14);
    lfh.writeUInt32LE(compressedSize, 18);
    lfh.writeUInt32LE(uncompressedSize, 22);
    lfh.writeUInt16LE(nameBuf.byteLength, 26);
    lfh.writeUInt16LE(0, 28);

    localChunks.push(lfh, nameBuf);
    if (compressedSize > 0) {
      localChunks.push(payload);
    }

    const cdh = Buffer.allocUnsafe(46);
    cdh.writeUInt32LE(CENTRAL_DIR_HEADER_SIG, 0);
    cdh.writeUInt16LE(ZIP_VERSION_MADE_BY, 4);
    cdh.writeUInt16LE(ZIP_VERSION_NEEDED, 6);
    cdh.writeUInt16LE(ZIP_FLAG_UTF8, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(ZIP_DOS_TIME_ZERO, 12);
    cdh.writeUInt16LE(ZIP_DOS_DATE_1980, 14);
    cdh.writeUInt32LE(entryCrc, 16);
    cdh.writeUInt32LE(compressedSize, 20);
    cdh.writeUInt32LE(uncompressedSize, 24);
    cdh.writeUInt16LE(nameBuf.byteLength, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(ZIP_UNIX_FILE_ATTR, 38);
    cdh.writeUInt32LE(localOffset, 42);

    centralChunks.push(cdh, nameBuf);
    centralSize += 46 + nameBuf.byteLength;
    localOffset += 30 + nameBuf.byteLength + compressedSize;

    if (localOffset + centralSize + 22 > maxArchiveBytes) {
      throw new ZipWriterError('ARCHIVE_TOO_LARGE', 'ZIP archive exceeds maximum size limit');
    }
  }

  const eocd = Buffer.allocUnsafe(22);
  eocd.writeUInt32LE(END_OF_CENTRAL_DIR_SIG, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(normalized.length, 8);
  eocd.writeUInt16LE(normalized.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(localOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}
