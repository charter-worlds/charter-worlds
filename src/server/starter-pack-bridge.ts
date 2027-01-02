// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/starter-pack-bridge.ts
// Bridges world starter-pack repos (starter-pack.anchors.json + sdlab-projects/**/records/*.json)
// into a `charter-worlds import-sprite --manifest` payload, using local approved PNGs when present
// or synthesizing deterministic, labeled placeholder PNG sheets when external art plates are absent.

import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import sharp from 'sharp';
import {
  SPDX_ASSET_LICENSES,
  inferAssetLicenseProvenance,
  parseWalkWorldProject,
  type SpdxAssetLicense,
  type WalkWorldProject,
} from '../shared/schema.js';
import type { StandeeSpriteKind } from './sprite-codec.js';

export const STARTER_PACK_ANCHOR_SCHEMA_VERSION = '1.0.0';
export const DEFAULT_ANCHORS_FILENAME = 'starter-pack.anchors.json';
export const PLACEHOLDER_GENERATOR_ID = 'sdlab-placeholder-bridge';
export const APPROVED_PLATE_GENERATOR_ID = 'sdlab-approved-plate';

const VALID_SPRITE_KINDS: ReadonlySet<StandeeSpriteKind> = new Set([
  'cutout-1dir',
  'turnaround-4dir',
  'turnaround-8dir',
  'prop-strip',
]);

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export interface StarterPackAnchorEntry {
  readonly recordId: string;
  readonly canonId?: string;
  readonly label?: string;
  readonly room: string;
  readonly occupant?: string;
  readonly hotspot?: string;
  readonly state?: string;
  readonly kind?: StandeeSpriteKind;
  readonly frameCount?: number;
  readonly license?: SpdxAssetLicense;
  readonly attribution?: string;
  readonly generator?: string;
  readonly worldHeightMeters?: number;
  readonly worldWidthMeters?: number;
  readonly palette?: readonly string[];
}

export interface StarterPackAnchorManifest {
  readonly schemaVersion: '1.0.0';
  readonly worldId: string;
  readonly title: string;
  readonly canonDir?: string;
  readonly sdlabProjects?: readonly string[];
  readonly defaultLicense?: SpdxAssetLicense;
  readonly defaultAttribution?: string;
  readonly anchors: readonly StarterPackAnchorEntry[];
}

export interface SdlabApprovedRecord {
  readonly id: string;
  readonly assetPath: string;
  readonly projectDir: string;
  readonly recordPath: string;
  readonly prompt?: string;
  readonly license?: SpdxAssetLicense;
  readonly generatorId?: string;
}

export type BridgedSpriteSourceKind = 'approved-plate' | 'placeholder';

export interface BridgedSpriteManifestEntry {
  readonly room: string;
  readonly occupant?: string;
  readonly hotspot?: string;
  readonly state?: string;
  readonly sheet: string;
  readonly kind: StandeeSpriteKind;
  readonly frameCount: number;
  readonly license: SpdxAssetLicense;
  readonly attribution: string;
  readonly generator: string;
  readonly worldHeightMeters?: number;
  readonly worldWidthMeters?: number;
  readonly placeholder: boolean;
  readonly sourceKind: BridgedSpriteSourceKind;
  readonly placeholderReason?: 'missing-local-asset';
  readonly sdlabRecordId: string;
  readonly canonId?: string;
  readonly expectedAssetPath: string;
  readonly replacementHint?: string;
}

export interface BridgedSpriteManifest {
  readonly schemaVersion: '1.0.0';
  readonly generatedBy: 'charter-worlds bridge-starter-pack';
  readonly worldId: string;
  readonly worldTitle: string;
  readonly anchorsFile: string;
  readonly summary: {
    readonly totalSprites: number;
    readonly approvedPlateCount: number;
    readonly placeholderCount: number;
    readonly hasPlaceholders: boolean;
  };
  readonly sprites: readonly BridgedSpriteManifestEntry[];
}

export interface BridgeStarterPackOptions {
  readonly worldDir: string;
  readonly anchorsPath?: string;
  readonly outManifestPath: string;
  readonly placeholdersDir?: string;
  /** Optional imported WalkWorldProject to validate every anchor room/occupant/hotspot/state target against. */
  readonly project?: WalkWorldProject;
  /** Optional path to a `project.charter.json` file to load and validate anchor targets against. */
  readonly projectJsonPath?: string;
}

export interface BridgeStarterPackResult {
  readonly manifestPath: string;
  readonly placeholdersDir: string;
  readonly manifest: BridgedSpriteManifest;
}

export class StarterPackBridgeError extends Error {
  readonly code:
    | 'STARTER_PACK_NOT_FOUND'
    | 'ANCHORS_INVALID'
    | 'SDLAB_RECORD_NOT_FOUND'
    | 'ASSET_PATH_UNSAFE'
    | 'ANCHOR_TARGET_MISMATCH';
  readonly hint: string;

  constructor(
    code:
      | 'STARTER_PACK_NOT_FOUND'
      | 'ANCHORS_INVALID'
      | 'SDLAB_RECORD_NOT_FOUND'
      | 'ASSET_PATH_UNSAFE'
      | 'ANCHOR_TARGET_MISMATCH',
    message: string,
    hint: string,
  ) {
    super(message);
    this.name = 'StarterPackBridgeError';
    this.code = code;
    this.hint = hint;
  }
}

function toPosixPath(p: string): string {
  return p.replace(/\\/g, '/');
}

function validateSafeRelativePath(rawPath: string, baseDir: string, label: string): string {
  if (typeof rawPath !== 'string' || !rawPath.trim() || rawPath.includes('\0')) {
    throw new StarterPackBridgeError(
      'ASSET_PATH_UNSAFE',
      `Invalid ${label}: empty or non-string path.`,
      'Use a clean repo-relative POSIX path without leading slashes or ".." segments.',
    );
  }
  const trimmed = rawPath.trim();
  if (trimmed.startsWith('/') || trimmed.includes('\\') || trimmed.includes(':')) {
    throw new StarterPackBridgeError(
      'ASSET_PATH_UNSAFE',
      `Unsafe ${label} "${trimmed}": must be a relative POSIX path.`,
      'Remove leading slashes, backslashes, or drive letters.',
    );
  }
  const parts = trimmed.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) {
    throw new StarterPackBridgeError(
      'ASSET_PATH_UNSAFE',
      `Unsafe ${label} "${trimmed}": empty, ".", or ".." segments are disallowed.`,
      'Keep asset paths strictly inside the sdlab project directory.',
    );
  }
  const rootResolved = resolve(baseDir);
  const full = resolve(rootResolved, ...parts);
  const rel = relative(rootResolved, full);
  if (rel.startsWith('..') || rel === '' || rel.startsWith('/')) {
    throw new StarterPackBridgeError(
      'ASSET_PATH_UNSAFE',
      `Unsafe ${label} "${trimmed}": resolves outside "${rootResolved}".`,
      'Keep asset paths strictly inside the sdlab project directory.',
    );
  }

  let cur = rootResolved;
  for (const part of parts) {
    cur = join(cur, part);
    if (existsSync(cur) && lstatSync(cur).isSymbolicLink()) {
      throw new StarterPackBridgeError(
        'ASSET_PATH_UNSAFE',
        `Unsafe ${label} "${trimmed}": symlink component refused.`,
        'Replace symlinks with regular files inside the repository.',
      );
    }
  }
  return full;
}

function parseSpdxLicense(raw: unknown, fieldLabel: string): SpdxAssetLicense {
  if (typeof raw !== 'string' || !(SPDX_ASSET_LICENSES as readonly string[]).includes(raw.trim())) {
    throw new StarterPackBridgeError(
      'ANCHORS_INVALID',
      `Invalid ${fieldLabel} "${String(raw)}". Allowed: ${SPDX_ASSET_LICENSES.join(', ')}.`,
      'Use a valid SPDX identifier such as "CC0-1.0" or "MIT".',
    );
  }
  return raw.trim() as SpdxAssetLicense;
}

export function parseStarterPackAnchors(rawJson: unknown, sourceLabel: string): StarterPackAnchorManifest {
  if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) {
    throw new StarterPackBridgeError(
      'ANCHORS_INVALID',
      `Anchor manifest "${sourceLabel}" must be a JSON object.`,
      'Provide a valid starter-pack.anchors.json object.',
    );
  }
  const obj = rawJson as Record<string, unknown>;
  if (obj.schemaVersion !== STARTER_PACK_ANCHOR_SCHEMA_VERSION) {
    throw new StarterPackBridgeError(
      'ANCHORS_INVALID',
      `Unsupported schemaVersion "${String(obj.schemaVersion)}" in "${sourceLabel}". Expected "${STARTER_PACK_ANCHOR_SCHEMA_VERSION}".`,
      `Set "schemaVersion": "${STARTER_PACK_ANCHOR_SCHEMA_VERSION}".`,
    );
  }
  if (typeof obj.worldId !== 'string' || !obj.worldId.trim()) {
    throw new StarterPackBridgeError(
      'ANCHORS_INVALID',
      `Anchor manifest "${sourceLabel}" requires a non-empty string "worldId".`,
      'Add a slug worldId such as "hesperia" or "tallow-fen".',
    );
  }
  if (typeof obj.title !== 'string' || !obj.title.trim()) {
    throw new StarterPackBridgeError(
      'ANCHORS_INVALID',
      `Anchor manifest "${sourceLabel}" requires a non-empty string "title".`,
      'Add a display title for the world starter pack.',
    );
  }
  if (!Array.isArray(obj.anchors) || obj.anchors.length === 0) {
    throw new StarterPackBridgeError(
      'ANCHORS_INVALID',
      `Anchor manifest "${sourceLabel}" must contain a non-empty "anchors" array.`,
      'Map at least one approved sdlab recordId to a room and occupant or hotspot.',
    );
  }

  const defaultLicense =
    obj.defaultLicense !== undefined
      ? parseSpdxLicense(obj.defaultLicense, 'defaultLicense')
      : undefined;
  const defaultAttribution =
    typeof obj.defaultAttribution === 'string' && obj.defaultAttribution.trim()
      ? obj.defaultAttribution.trim()
      : undefined;
  const sdlabProjects = Array.isArray(obj.sdlabProjects)
    ? obj.sdlabProjects.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    : undefined;

  const anchors: StarterPackAnchorEntry[] = [];
  const seenTargets = new Set<string>();
  for (let idx = 0; idx < obj.anchors.length; idx++) {
    const raw = obj.anchors[idx];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new StarterPackBridgeError(
        'ANCHORS_INVALID',
        `anchors[${idx}] in "${sourceLabel}" must be an object.`,
        'Fix the anchor entry structure and retry.',
      );
    }
    const entry = raw as Record<string, unknown>;
    const recordId = typeof entry.recordId === 'string' ? entry.recordId.trim() : '';
    const room = typeof entry.room === 'string' ? entry.room.trim() : '';
    const occupant = typeof entry.occupant === 'string' && entry.occupant.trim() ? entry.occupant.trim() : undefined;
    const hotspot = typeof entry.hotspot === 'string' && entry.hotspot.trim() ? entry.hotspot.trim() : undefined;
    if (!recordId) {
      throw new StarterPackBridgeError(
        'ANCHORS_INVALID',
        `anchors[${idx}] in "${sourceLabel}" is missing a non-empty "recordId".`,
        'Set recordId to an approved sdlab record ID.',
      );
    }
    if (!room || ((!occupant && !hotspot) || (occupant && hotspot))) {
      throw new StarterPackBridgeError(
        'ANCHORS_INVALID',
        `anchors[${idx}] ("${recordId}") must specify "room" and exactly one of "occupant" or "hotspot".`,
        'Provide room plus either occupant or hotspot.',
      );
    }
    let kind: StandeeSpriteKind | undefined;
    if (entry.kind !== undefined) {
      const k = String(entry.kind) as StandeeSpriteKind;
      if (!VALID_SPRITE_KINDS.has(k)) {
        throw new StarterPackBridgeError(
          'ANCHORS_INVALID',
          `anchors[${idx}] ("${recordId}") has unsupported kind "${String(entry.kind)}".`,
          'Use cutout-1dir, turnaround-4dir, turnaround-8dir, or prop-strip.',
        );
      }
      kind = k;
    }
    let frameCount: number | undefined;
    if (entry.frameCount !== undefined) {
      const n = Number(entry.frameCount);
      if (!Number.isInteger(n) || n < 1 || n > 8) {
        throw new StarterPackBridgeError(
          'ANCHORS_INVALID',
          `anchors[${idx}] ("${recordId}") has invalid frameCount "${String(entry.frameCount)}".`,
          'Use an integer between 1 and 8.',
        );
      }
      frameCount = n;
    }
    const license =
      entry.license !== undefined ? parseSpdxLicense(entry.license, `anchors[${idx}].license`) : undefined;
    const palette = Array.isArray(entry.palette)
      ? entry.palette.filter((c): c is string => typeof c === 'string' && HEX_COLOR_RE.test(c))
      : undefined;

    const stateVal = typeof entry.state === 'string' && entry.state.trim() ? entry.state.trim() : undefined;
    const targetKey = occupant
      ? `${room}::occ::${occupant}`
      : `${room}::hot::${hotspot!}::${stateVal ?? ''}`;
    if (seenTargets.has(targetKey)) {
      throw new StarterPackBridgeError(
        'ANCHORS_INVALID',
        `Duplicate anchor target "${targetKey}" at anchors[${idx}] ("${recordId}") in "${sourceLabel}".`,
        'Ensure each (room, occupant) or (room, hotspot, state) target appears at most once.',
      );
    }
    seenTargets.add(targetKey);

    anchors.push({
      recordId,
      canonId: typeof entry.canonId === 'string' && entry.canonId.trim() ? entry.canonId.trim() : undefined,
      label: typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : undefined,
      room,
      occupant,
      hotspot,
      state: stateVal,
      kind,
      frameCount,
      license,
      attribution:
        typeof entry.attribution === 'string' && entry.attribution.trim() ? entry.attribution.trim() : undefined,
      generator: typeof entry.generator === 'string' && entry.generator.trim() ? entry.generator.trim() : undefined,
      worldHeightMeters:
        typeof entry.worldHeightMeters === 'number' && Number.isFinite(entry.worldHeightMeters)
          ? entry.worldHeightMeters
          : undefined,
      worldWidthMeters:
        typeof entry.worldWidthMeters === 'number' && Number.isFinite(entry.worldWidthMeters)
          ? entry.worldWidthMeters
          : undefined,
      palette: palette && palette.length > 0 ? palette : undefined,
    });
  }

  return {
    schemaVersion: STARTER_PACK_ANCHOR_SCHEMA_VERSION,
    worldId: obj.worldId.trim(),
    title: obj.title.trim(),
    canonDir: typeof obj.canonDir === 'string' && obj.canonDir.trim() ? obj.canonDir.trim() : undefined,
    sdlabProjects,
    defaultLicense,
    defaultAttribution,
    anchors,
  };
}

export function discoverApprovedSdlabRecords(
  worldDir: string,
  sdlabProjects?: readonly string[],
): Map<string, SdlabApprovedRecord> {
  const root = resolve(worldDir);
  const projectDirs: string[] = [];

  if (sdlabProjects && sdlabProjects.length > 0) {
    for (const relProj of sdlabProjects) {
      const projDir = validateSafeRelativePath(relProj, root, 'sdlabProjects entry');
      if (existsSync(projDir) && lstatSync(projDir).isDirectory()) {
        projectDirs.push(projDir);
      }
    }
  } else {
    const sdlabRoot = join(root, 'sdlab-projects');
    if (existsSync(sdlabRoot) && lstatSync(sdlabRoot).isDirectory()) {
      for (const dirent of readdirSync(sdlabRoot, { withFileTypes: true })) {
        if (dirent.isDirectory()) {
          projectDirs.push(join(sdlabRoot, dirent.name));
        }
      }
    }
  }

  const approved = new Map<string, SdlabApprovedRecord>();
  for (const projDir of projectDirs.sort()) {
    const recordsDir = join(projDir, 'records');
    if (!existsSync(recordsDir) || !lstatSync(recordsDir).isDirectory()) continue;
    for (const fileName of readdirSync(recordsDir).sort()) {
      if (!fileName.endsWith('.json')) continue;
      const recordPath = join(recordsDir, fileName);
      if (lstatSync(recordPath).isSymbolicLink() || !lstatSync(recordPath).isFile()) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(recordPath, 'utf8'));
      } catch {
        continue;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const rec = parsed as Record<string, unknown>;
      const judgment = rec.judgment as Record<string, unknown> | undefined;
      if (!judgment || judgment.status !== 'approved') continue;
      const id = typeof rec.id === 'string' ? rec.id.trim() : '';
      const assetPath = typeof rec.asset_path === 'string' ? rec.asset_path.trim() : '';
      if (!id || !assetPath) continue;
      if (!approved.has(id)) {
        const provenance = rec.provenance as Record<string, unknown> | undefined;
        const rawLicCandidates = [
          rec.license,
          rec.spdx_license,
          provenance?.license,
          provenance?.spdx_license,
        ];
        let recLicense: SpdxAssetLicense | undefined;
        for (const cand of rawLicCandidates) {
          if (typeof cand === 'string' && (SPDX_ASSET_LICENSES as readonly string[]).includes(cand.trim())) {
            recLicense = cand.trim() as SpdxAssetLicense;
            break;
          }
        }
        const rawGenCandidates = [
          provenance?.generatorId,
          provenance?.generator_id,
          provenance?.generator,
          provenance?.model,
          rec.generator,
        ];
        let recGen: string | undefined;
        for (const cand of rawGenCandidates) {
          if (typeof cand === 'string' && cand.trim()) {
            recGen = cand.trim();
            break;
          }
        }
        approved.set(id, {
          id,
          assetPath,
          projectDir: projDir,
          recordPath,
          prompt: typeof provenance?.prompt === 'string' ? provenance.prompt : undefined,
          ...(recLicense ? { license: recLicense } : {}),
          ...(recGen ? { generatorId: recGen } : {}),
        });
      }
    }
  }
  return approved;
}

function escapeXml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function truncateLabel(input: string, maxLen: number): string {
  return input.length <= maxLen ? input : `${input.slice(0, maxLen - 1)}…`;
}

function defaultFrameCountForKind(kind: StandeeSpriteKind, requested?: number): number {
  if (kind === 'turnaround-8dir') return 8;
  if (kind === 'turnaround-4dir') return 4;
  if (kind === 'prop-strip') return requested ?? 1;
  return 1;
}

export interface SynthesizePlaceholderOptions {
  readonly worldId: string;
  readonly recordId: string;
  readonly label: string;
  readonly room: string;
  readonly targetTag: string;
  readonly kind: StandeeSpriteKind;
  readonly frameCount: number;
  readonly palette?: readonly string[];
}

export async function synthesizePlaceholderSheetPng(
  opts: SynthesizePlaceholderOptions,
): Promise<Buffer> {
  const frameWidth = 256;
  const frameHeight = opts.kind === 'prop-strip' ? 256 : 384;
  const totalWidth = frameWidth * opts.frameCount;

  const digest = createHash('sha256')
    .update(`${opts.worldId}:${opts.recordId}:${opts.room}:${opts.targetTag}`)
    .digest();
  const fallbackBg = `#${digest.subarray(0, 3).toString('hex')}`;
  const palette = opts.palette && opts.palette.length >= 2 ? opts.palette : [fallbackBg, '#c8a24a', '#d9d2be'];
  const primary = palette[0]!;
  const accent = palette[1]!;
  const ink = palette[2] ?? '#e6dfd1';

  const frameSvgs: string[] = [];
  for (let f = 0; f < opts.frameCount; f++) {
    const xOff = f * frameWidth;
    const cx = xOff + frameWidth / 2;
    const isProp = opts.kind === 'prop-strip';
    const bodySvg = isProp
      ? `<rect x="${xOff + 48}" y="72" width="160" height="116" rx="14" fill="${primary}" stroke="${accent}" stroke-width="4" />`
      : `<circle cx="${cx}" cy="112" r="34" fill="${primary}" stroke="${accent}" stroke-width="4" />
         <path d="M ${cx - 56} 296 L ${cx - 42} 162 C ${cx - 38} 150 ${cx + 38} 150 ${cx + 42} 162 L ${cx + 56} 296 Z" fill="${primary}" stroke="${accent}" stroke-width="4" />`;

    const swatches = palette
      .slice(0, 5)
      .map(
        (hex, idx) =>
          `<rect x="${xOff + 22 + idx * 24}" y="${frameHeight - 36}" width="18" height="14" rx="3" fill="${hex}" stroke="#111111" stroke-width="1" />`,
      )
      .join('');

    const frameBadge =
      opts.frameCount > 1
        ? `<text x="${xOff + frameWidth - 16}" y="${frameHeight - 24}" text-anchor="end" font-family="DejaVu Sans, Arial, sans-serif" font-size="12" fill="${ink}">F${f + 1}/${opts.frameCount}</text>`
        : '';

    frameSvgs.push(`
      <g>
        <rect x="${xOff + 8}" y="8" width="${frameWidth - 16}" height="${frameHeight - 16}" rx="12" fill="#181613" fill-opacity="0.92" stroke="${accent}" stroke-width="2" stroke-dasharray="6 4" />
        <rect x="${xOff + 18}" y="18" width="${frameWidth - 36}" height="24" rx="4" fill="${accent}" />
        <text x="${cx}" y="35" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="12" font-weight="bold" fill="#141210">PLACEHOLDER · ${escapeXml(opts.worldId.toUpperCase())}</text>
        ${bodySvg}
        <text x="${cx}" y="${frameHeight - 76}" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" font-weight="bold" fill="${ink}">${escapeXml(truncateLabel(opts.label, 22))}</text>
        <text x="${cx}" y="${frameHeight - 56}" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="11" fill="${accent}">${escapeXml(truncateLabel(`${opts.room} / ${opts.targetTag}`, 30))}</text>
        ${swatches}
        ${frameBadge}
      </g>
    `);
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${frameHeight}" viewBox="0 0 ${totalWidth} ${frameHeight}">${frameSvgs.join('')}</svg>`;
  return sharp(Buffer.from(svg, 'utf8')).ensureAlpha().png().toBuffer();
}

function sanitizeFilename(input: string): string {
  return input.replace(/[^a-zA-Z0-9._-]+/g, '_');
}

export async function bridgeStarterPack(
  options: BridgeStarterPackOptions,
): Promise<BridgeStarterPackResult> {
  const worldRoot = resolve(options.worldDir);
  if (!existsSync(worldRoot) || !lstatSync(worldRoot).isDirectory()) {
    throw new StarterPackBridgeError(
      'STARTER_PACK_NOT_FOUND',
      `World starter-pack directory not found: "${worldRoot}".`,
      'Pass the path to a cloned world repository such as hesperia or tallow-fen.',
    );
  }

  const anchorsPath = options.anchorsPath
    ? resolve(options.anchorsPath)
    : join(worldRoot, DEFAULT_ANCHORS_FILENAME);
  if (!existsSync(anchorsPath) || lstatSync(anchorsPath).isSymbolicLink() || !lstatSync(anchorsPath).isFile()) {
    throw new StarterPackBridgeError(
      'STARTER_PACK_NOT_FOUND',
      `Starter-pack anchor manifest not found: "${anchorsPath}".`,
      `Create "${DEFAULT_ANCHORS_FILENAME}" in the world repo or pass --anchors <file>.`,
    );
  }

  let anchorsRaw: unknown;
  try {
    anchorsRaw = JSON.parse(readFileSync(anchorsPath, 'utf8'));
  } catch (err) {
    throw new StarterPackBridgeError(
      'ANCHORS_INVALID',
      `Invalid JSON in starter-pack anchor manifest "${anchorsPath}": ${err instanceof Error ? err.message : String(err)}`,
      'Fix JSON syntax in starter-pack.anchors.json and retry.',
    );
  }

  const anchorManifest = parseStarterPackAnchors(anchorsRaw, anchorsPath);

  // [0ce58b73] Validate every starter-pack anchor target against the imported WalkWorldProject when supplied
  let targetProject: WalkWorldProject | undefined = options.project;
  if (!targetProject && options.projectJsonPath) {
    const pPath = resolve(options.projectJsonPath);
    if (!existsSync(pPath) || lstatSync(pPath).isSymbolicLink() || !lstatSync(pPath).isFile()) {
      throw new StarterPackBridgeError(
        'ANCHOR_TARGET_MISMATCH',
        `Target project file not found: "${pPath}".`,
        'Pass a valid --project <project-id | init-dir | project.charter.json> path.',
      );
    }
    try {
      targetProject = parseWalkWorldProject(JSON.parse(readFileSync(pPath, 'utf8')));
    } catch (err) {
      throw new StarterPackBridgeError(
        'ANCHOR_TARGET_MISMATCH',
        `Invalid target project JSON at "${pPath}": ${err instanceof Error ? err.message : String(err)}`,
        'Import or initialize a valid Charter Worlds project before validating starter-pack anchors.',
      );
    }
  }
  if (targetProject) {
    const roomById = new Map(targetProject.rooms.map((r) => [r.id, r]));
    const mismatches: string[] = [];
    for (const anchor of anchorManifest.anchors) {
      const room = roomById.get(anchor.room);
      if (!room) {
        mismatches.push(
          `record "${anchor.recordId}": room "${anchor.room}" not found (available: ${targetProject.rooms.map((r) => r.id).join(', ')})`,
        );
        continue;
      }
      if (anchor.occupant && !room.occupants.some((o) => o.id === anchor.occupant)) {
        mismatches.push(
          `record "${anchor.recordId}": occupant "${anchor.occupant}" not found in room "${anchor.room}" (available: ${room.occupants.map((o) => o.id).join(', ') || '(none)'})`,
        );
      }
      if (anchor.hotspot) {
        if (!room.interactables.some((ia) => ia.id === anchor.hotspot)) {
          mismatches.push(
            `record "${anchor.recordId}": hotspot "${anchor.hotspot}" not found in room "${anchor.room}" (available: ${room.interactables.map((ia) => ia.id).join(', ') || '(none)'})`,
          );
        } else if (anchor.state) {
          const pm = room.neural.bakedSplat?.hotspotAnchors?.[anchor.hotspot]?.propMachine;
          if (!pm || !pm.states.some((st) => st.id === anchor.state)) {
            mismatches.push(
              `record "${anchor.recordId}": prop state "${anchor.state}" not found on hotspot "${anchor.hotspot}" in room "${anchor.room}"`,
            );
          }
        }
      }
    }
    if (mismatches.length > 0) {
      throw new StarterPackBridgeError(
        'ANCHOR_TARGET_MISMATCH',
        `Starter-pack anchor manifest has ${mismatches.length} target mismatch(es) against project "${targetProject.id}": ${mismatches.join('; ')}`,
        'Update room/occupant/hotspot IDs in starter-pack.anchors.json or re-import canon with location links so anchors match the target project.',
      );
    }
  }

  const approvedRecords = discoverApprovedSdlabRecords(worldRoot, anchorManifest.sdlabProjects);

  const manifestPath = resolve(options.outManifestPath);
  const manifestDir = dirname(manifestPath);
  const placeholdersDir = options.placeholdersDir
    ? resolve(options.placeholdersDir)
    : join(manifestDir, 'placeholders');
  mkdirSync(manifestDir, { recursive: true });

  const sprites: BridgedSpriteManifestEntry[] = [];
  let approvedPlateCount = 0;
  let placeholderCount = 0;

  for (const anchor of anchorManifest.anchors) {
    const rec = approvedRecords.get(anchor.recordId);
    if (!rec) {
      throw new StarterPackBridgeError(
        'SDLAB_RECORD_NOT_FOUND',
        `Approved sdlab record "${anchor.recordId}" not found under "${worldRoot}/sdlab-projects/**/records/*.json".`,
        'Verify that the record exists and has judgment.status === "approved".',
      );
    }

    const resolvedAssetPath = validateSafeRelativePath(
      rec.assetPath,
      rec.projectDir,
      `asset_path for record "${rec.id}"`,
    );
    const repoRelativeAssetPath = toPosixPath(relative(worldRoot, resolvedAssetPath));

    const kind: StandeeSpriteKind = anchor.kind ?? (anchor.hotspot ? 'prop-strip' : 'cutout-1dir');
    const frameCount = defaultFrameCountForKind(kind, anchor.frameCount);
    const attribution =
      anchor.attribution ??
      anchorManifest.defaultAttribution ??
      `${anchorManifest.title} (${anchorManifest.worldId})`;

    const hasLocalPlate =
      existsSync(resolvedAssetPath) &&
      !lstatSync(resolvedAssetPath).isSymbolicLink() &&
      lstatSync(resolvedAssetPath).isFile();

    let sheetPath: string;
    let isPlaceholder: boolean;
    let sourceKind: BridgedSpriteSourceKind;
    let generator: string;

    if (hasLocalPlate) {
      sheetPath = toPosixPath(relative(manifestDir, resolvedAssetPath));
      isPlaceholder = false;
      sourceKind = 'approved-plate';
      generator = anchor.generator ?? rec.generatorId ?? APPROVED_PLATE_GENERATOR_ID;
      approvedPlateCount++;
    } else {
      mkdirSync(placeholdersDir, { recursive: true });
      const targetTag = anchor.occupant ? `occ:${anchor.occupant}` : `hot:${anchor.hotspot!}`;
      const pngBuffer = await synthesizePlaceholderSheetPng({
        worldId: anchorManifest.worldId,
        recordId: rec.id,
        label: anchor.label ?? anchor.canonId ?? anchor.occupant ?? anchor.hotspot ?? rec.id,
        room: anchor.room,
        targetTag,
        kind,
        frameCount,
        palette: anchor.palette,
      });
      const outPng = join(placeholdersDir, `${sanitizeFilename(rec.id)}.png`);
      writeFileSync(outPng, pngBuffer);
      sheetPath = toPosixPath(relative(manifestDir, outPng));
      isPlaceholder = true;
      sourceKind = 'placeholder';
      generator = anchor.generator ?? PLACEHOLDER_GENERATOR_ID;
      placeholderCount++;
    }

    // [b7ab49e5] Never default omitted SPDX licenses to permissive CC0-1.0:
    // inherit from anchor -> manifest -> sdlab record -> conservative generator provenance (MIT for our own placeholders).
    const license: SpdxAssetLicense =
      anchor.license ??
      anchorManifest.defaultLicense ??
      (isPlaceholder
        ? anchor.generator
          ? inferAssetLicenseProvenance(anchor.generator).license
          : 'MIT'
        : (rec.license ?? inferAssetLicenseProvenance(generator).license));

    sprites.push({
      room: anchor.room,
      ...(anchor.occupant ? { occupant: anchor.occupant } : {}),
      ...(anchor.hotspot ? { hotspot: anchor.hotspot } : {}),
      ...(anchor.state ? { state: anchor.state } : {}),
      sheet: sheetPath,
      kind,
      frameCount,
      license,
      attribution,
      generator,
      ...(anchor.worldHeightMeters !== undefined ? { worldHeightMeters: anchor.worldHeightMeters } : {}),
      ...(anchor.worldWidthMeters !== undefined ? { worldWidthMeters: anchor.worldWidthMeters } : {}),
      placeholder: isPlaceholder,
      sourceKind,
      ...(isPlaceholder ? { placeholderReason: 'missing-local-asset' as const } : {}),
      sdlabRecordId: rec.id,
      ...(anchor.canonId ? { canonId: anchor.canonId } : {}),
      expectedAssetPath: repoRelativeAssetPath,
      ...(isPlaceholder
        ? {
            replacementHint: `Place the approved plate at ${repoRelativeAssetPath} and re-run bridge-starter-pack to swap out this placeholder.`,
          }
        : {}),
    });
  }

  const manifest: BridgedSpriteManifest = {
    schemaVersion: STARTER_PACK_ANCHOR_SCHEMA_VERSION,
    generatedBy: 'charter-worlds bridge-starter-pack',
    worldId: anchorManifest.worldId,
    worldTitle: anchorManifest.title,
    anchorsFile: toPosixPath(relative(worldRoot, anchorsPath)),
    summary: {
      totalSprites: sprites.length,
      approvedPlateCount,
      placeholderCount,
      hasPlaceholders: placeholderCount > 0,
    },
    sprites,
  };

  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return {
    manifestPath,
    placeholdersDir,
    manifest,
  };
}
