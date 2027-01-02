// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/canon-contract.ts
// Pure browser+Node @charter-worlds/canon-contract v1.0.0 schema, SemVer policy,
// security guards, and deterministic WalkWorldProject importer.

import { z } from 'zod';
import { selectDefaultArtPreset } from './art-presets.js';
import {
  assertNoForbiddenObjectKeys,
  SafeRelativeAssetPathSchema,
  SpdxAssetLicenseSchema,
  type ProjectRpgConfig,
  type RpgDialogueDefinition,
  type RpgItemDefinition,
  type RpgQuestDefinition,
} from './living-schema.js';
import { compileContentPack } from './rpg-compile.js';
import {
  CURRENT_PROJECT_SCHEMA_VERSION,
  parseWalkWorldProject,
  type CausalRuleSpec,
  type DistrictSpec,
  type ExitEdge,
  type RoomInteractable,
  type RoomLandmark,
  type RoomNode,
  type RoomOccupant,
  type WalkWorldProject,
} from './schema.js';
import { sha256Utf8 } from './sha256.js';

// Ensure strict CSP (`script-src 'self'`) safety if imported directly.
z.config({ jitless: true });

export const CANON_CONTRACT_NAME = '@charter-worlds/canon-contract' as const;
export const CURRENT_CANON_CONTRACT_VERSION = '1.0.0' as const;
export const CANON_MANIFEST_FILENAME = 'world-manifest.json' as const;
export const CANON_PAYLOAD_MAX_DEPTH = 12;
export const CANON_PAYLOAD_MAX_BYTES = 512 * 1024; // 512 KiB aggregate payload ceiling

export const CANON_STABILITY_STRATA = ['bedrock', 'standing', 'seed'] as const;
export type CanonStabilityStratum = (typeof CANON_STABILITY_STRATA)[number];

export const CANON_ENTITY_KINDS = [
  'character',
  'faction',
  'location',
  'lineage',
  'artifact',
  'hazard',
  'event',
  'open_question',
  'creature',
  'lore',
  'rule',
  'lane',
] as const;
export type CanonEntityKind = (typeof CANON_ENTITY_KINDS)[number];

export const CANON_ASSET_KINDS = [
  'reference_plate',
  'candidate_plate',
  'concept_art',
  'sprite',
  'splat',
  'audio',
  'document',
  'other',
] as const;
export type CanonAssetKind = (typeof CANON_ASSET_KINDS)[number];

export const CANON_ASSET_STATUSES = [
  'approved',
  'candidate',
  'borderline',
  'rejected',
  'unreviewed',
] as const;
export type CanonAssetStatus = (typeof CANON_ASSET_STATUSES)[number];

export type CanonContractErrorCode =
  | 'CANON_INVALID_JSON'
  | 'CANON_FORBIDDEN_KEY'
  | 'CANON_UNSUPPORTED_MAJOR_VERSION'
  | 'CANON_INVALID_VERSION'
  | 'CANON_INVALID_MANIFEST'
  | 'CANON_DUPLICATE_ID'
  | 'CANON_PAYLOAD_LIMIT_EXCEEDED'
  | 'CANON_PAYLOAD_TOO_LARGE'
  | 'CANON_INVALID_GZIP'
  | 'CANON_GZIP_BOMB'
  | 'CANON_INVALID_TAR'
  | 'CANON_FORBIDDEN_PATH'
  | 'CANON_MISSING_MANIFEST'
  | 'CANON_FILE_LIST_MISMATCH'
  | 'CANON_SHA256_MISMATCH'
  | 'CANON_PROJECT_ALREADY_EXISTS';

export class CanonContractError extends Error {
  readonly code: CanonContractErrorCode;

  constructor(code: CanonContractErrorCode, message: string, cause?: unknown) {
    super(message, cause ? { cause } : undefined);
    this.name = 'CanonContractError';
    this.code = code;
  }
}

export interface CanonContractWarning {
  readonly code: 'CANON_CONTRACT_NEWER_MINOR_VERSION';
  readonly message: string;
}

export interface ParsedCanonSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

/** Deterministic UTF-16 code-unit comparison (locale-independent across all JS runtimes). */
export function utf16Compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses a strict `MAJOR.MINOR.PATCH` string (no prerelease suffix). */
export function parseCanonContractVersion(version: string): ParsedCanonSemver | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
  };
}

/** True when `version` is a newer `1.x` minor (e.g. `1.1.0`) opened by a `1.0.x` reader. */
export function isNewerSupportedCanonContractMinor(version: string): boolean {
  const parsed = parseCanonContractVersion(version);
  return Boolean(parsed && parsed.major === 1 && parsed.minor > 0);
}

const SLUG_ID_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

const CanonSlugIdSchema = z.string().regex(SLUG_ID_RE, 'Expected lowercase slug ID');
const CanonSemVerSchema = z.string().regex(SEMVER_RE, 'Expected MAJOR.MINOR.PATCH');
const CanonSha256Schema = z.string().regex(SHA256_HEX_RE, 'Expected 64-char lowercase hex SHA-256');

export const CanonContractVersionSchema = z.string().superRefine((val, ctx) => {
  const parsed = parseCanonContractVersion(val);
  if (!parsed) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Invalid contractVersion "${val}" (expected MAJOR.MINOR.PATCH in 1.x).`,
    });
    return;
  }
  if (parsed.major >= 2) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Canon contract version "${val}" requires Charter Worlds v${parsed.major}.x or newer (this reader supports 1.x). Upgrade charter-worlds before importing this bundle.`,
    });
    return;
  }
  if (parsed.major !== 1) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Unsupported canon contract version "${val}" (expected 1.x.y).`,
    });
  }
});

export const CanonWorldMetadataSchema = z
  .object({
    id: CanonSlugIdSchema,
    name: z.string().min(1).max(160),
    description: z.string().min(1).max(2000),
    genre: z.string().min(1).max(80),
    tones: z.array(z.string().min(1).max(64)).max(16),
    artPresetId: z.string().min(1).max(80).optional(),
    artDirectionPrompt: z.string().min(1).max(2000),
    canonVersion: CanonSemVerSchema,
    license: SpdxAssetLicenseSchema.optional(),
    homepage: z.string().min(1).max(256).optional(),
    generatedAt: z.string().min(1).max(64).optional(),
  })
  .strict();
export type CanonWorldMetadata = z.infer<typeof CanonWorldMetadataSchema>;

export const CanonProvenanceSchema = z
  .object({
    worldRepo: z.string().min(1).max(160),
    contractVersion: CanonContractVersionSchema,
    canonRef: z.string().min(1).max(160),
    sourceCommit: z
      .string()
      .regex(/^[a-f0-9]{7,40}$/)
      .optional(),
    sourceFormat: z.string().min(1).max(64).optional(),
    exporter: z.string().min(1).max(120).optional(),
    exporterVersion: CanonSemVerSchema.optional(),
  })
  .strict();
export type CanonProvenance = z.infer<typeof CanonProvenanceSchema>;

export const CanonEntitySchema = z
  .object({
    id: CanonSlugIdSchema,
    kind: z.enum(CANON_ENTITY_KINDS),
    name: z.string().min(1).max(160),
    stability: z.enum(CANON_STABILITY_STRATA),
    canonVersion: CanonSemVerSchema,
    summary: z.string().min(1).max(2000),
    situates: z.string().min(1).max(800).optional(),
    dependsOn: z.array(CanonSlugIdSchema),
    canonRefs: z.array(z.string().min(1).max(240)).min(1),
    tags: z.array(z.string().min(1).max(80)).optional(),
    never: z.array(z.string().min(1).max(240)).optional(),
    aliases: z.array(z.string().min(1).max(200)).optional(),
    assetIds: z.array(CanonSlugIdSchema).optional(),
    payload: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type CanonEntity = z.infer<typeof CanonEntitySchema>;

export const CanonAssetSchema = z
  .object({
    id: CanonSlugIdSchema,
    kind: z.enum(CANON_ASSET_KINDS),
    bundled: z.boolean(),
    path: SafeRelativeAssetPathSchema.optional(),
    externalUri: z.string().min(1).max(320).optional(),
    sha256: CanonSha256Schema.optional(),
    byteLength: z.number().int().nonnegative().optional(),
    mimeType: z.string().min(1).max(120).optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    license: SpdxAssetLicenseSchema.optional(),
    commercialUseAllowed: z.boolean().optional(),
    status: z.enum(CANON_ASSET_STATUSES).optional(),
    entityIds: z.array(CanonSlugIdSchema).optional(),
    provenance: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .superRefine((asset, ctx) => {
    if (asset.bundled) {
      if (!asset.path) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['path'],
          message: `Bundled asset "${asset.id}" must declare a safe relative path.`,
        });
      }
      if (!asset.sha256) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['sha256'],
          message: `Bundled asset "${asset.id}" must declare a SHA-256 digest.`,
        });
      }
      if (asset.byteLength === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['byteLength'],
          message: `Bundled asset "${asset.id}" must declare byteLength.`,
        });
      }
    }
  });
export type CanonAsset = z.infer<typeof CanonAssetSchema>;

export const CanonBundleFileDigestSchema = z
  .object({
    path: SafeRelativeAssetPathSchema,
    sha256: CanonSha256Schema,
    byteLength: z.number().int().nonnegative(),
    license: SpdxAssetLicenseSchema.optional(),
    commercialUseAllowed: z.boolean().optional(),
  })
  .strict();
export type CanonBundleFileDigest = z.infer<typeof CanonBundleFileDigestSchema>;

export const CanonWorldManifestSchema = z
  .object({
    contractName: z.literal(CANON_CONTRACT_NAME),
    contractVersion: CanonContractVersionSchema,
    world: CanonWorldMetadataSchema,
    provenance: CanonProvenanceSchema,
    entities: z.array(CanonEntitySchema),
    assets: z.array(CanonAssetSchema),
    files: z.array(CanonBundleFileDigestSchema),
  })
  .strict();
export type CanonWorldManifest = z.infer<typeof CanonWorldManifestSchema>;

function measureDepth(value: unknown, depth = 0): number {
  if (depth > CANON_PAYLOAD_MAX_DEPTH) return depth;
  if (value === null || typeof value !== 'object') return depth;
  if (Array.isArray(value)) {
    let maxD = depth;
    for (const item of value) {
      const d = measureDepth(item, depth + 1);
      if (d > maxD) maxD = d;
      if (maxD > CANON_PAYLOAD_MAX_DEPTH) return maxD;
    }
    return maxD;
  }
  let maxD = depth;
  for (const key of Object.getOwnPropertyNames(value)) {
    const d = measureDepth((value as Record<string, unknown>)[key], depth + 1);
    if (d > maxD) maxD = d;
    if (maxD > CANON_PAYLOAD_MAX_DEPTH) return maxD;
  }
  return maxD;
}

export interface ParsedCanonManifestResult {
  readonly manifest: CanonWorldManifest;
  readonly warnings: CanonContractWarning[];
}

/**
 * Validates an untrusted `@charter-worlds/canon-contract` manifest object:
 * - Rejects prototype-pollution keys at every depth before Zod parsing.
 * - Rejects unsupported major versions (>= 2.0.0) with `CANON_UNSUPPORTED_MAJOR_VERSION`.
 * - Accepts `1.x` minor versions with a non-blocking `CANON_CONTRACT_NEWER_MINOR_VERSION` warning.
 * - Enforces strictly closed envelope keys while permitting forward-tolerant `entities[].payload`.
 */
export function parseCanonWorldManifest(input: unknown): ParsedCanonManifestResult {
  try {
    assertNoForbiddenObjectKeys(input);
  } catch (err) {
    throw new CanonContractError(
      'CANON_FORBIDDEN_KEY',
      err instanceof Error ? err.message : 'Forbidden prototype-pollution key detected in canon manifest.',
      err,
    );
  }

  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new CanonContractError(
      'CANON_INVALID_MANIFEST',
      'Canon world manifest must be a JSON object.',
    );
  }

  const rawVersion = (input as Record<string, unknown>).contractVersion;
  if (typeof rawVersion === 'string') {
    const parsedVer = parseCanonContractVersion(rawVersion);
    if (!parsedVer) {
      throw new CanonContractError(
        'CANON_INVALID_VERSION',
        `Invalid canon contractVersion "${rawVersion}" (expected MAJOR.MINOR.PATCH in 1.x).`,
      );
    }
    if (parsedVer.major >= 2) {
      throw new CanonContractError(
        'CANON_UNSUPPORTED_MAJOR_VERSION',
        `Canon contract version "${rawVersion}" requires Charter Worlds v${parsedVer.major}.x or newer (this release supports 1.x). Upgrade charter-worlds before importing this bundle.`,
      );
    }
    if (parsedVer.major !== 1) {
      throw new CanonContractError(
        'CANON_INVALID_VERSION',
        `Unsupported canon contract version "${rawVersion}" (expected 1.x.y).`,
      );
    }
  }

  const parsed = CanonWorldManifestSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const loc = first?.path?.length ? first.path.join('.') : '(root)';
    throw new CanonContractError(
      'CANON_INVALID_MANIFEST',
      `Invalid canon world manifest at ${loc}: ${first?.message ?? parsed.error.message}`,
      parsed.error,
    );
  }

  const manifest = parsed.data;
  if (manifest.provenance.contractVersion !== manifest.contractVersion) {
    throw new CanonContractError(
      'CANON_INVALID_MANIFEST',
      `Manifest contractVersion "${manifest.contractVersion}" does not match provenance.contractVersion "${manifest.provenance.contractVersion}".`,
    );
  }

  const entityIds = new Set<string>();
  let totalPayloadBytes = 0;
  for (const entity of manifest.entities) {
    if (entityIds.has(entity.id)) {
      throw new CanonContractError(
        'CANON_DUPLICATE_ID',
        `Duplicate entity id "${entity.id}" in canon manifest.`,
      );
    }
    entityIds.add(entity.id);
    if (entity.payload) {
      if (measureDepth(entity.payload) > CANON_PAYLOAD_MAX_DEPTH) {
        throw new CanonContractError(
          'CANON_PAYLOAD_LIMIT_EXCEEDED',
          `Entity "${entity.id}" payload exceeds maximum nesting depth (${CANON_PAYLOAD_MAX_DEPTH}).`,
        );
      }
      totalPayloadBytes += JSON.stringify(entity.payload).length;
      if (totalPayloadBytes > CANON_PAYLOAD_MAX_BYTES) {
        throw new CanonContractError(
          'CANON_PAYLOAD_LIMIT_EXCEEDED',
          `Aggregate entity payload bytes exceed maximum budget (${CANON_PAYLOAD_MAX_BYTES} bytes).`,
        );
      }
    }
  }

  const assetIds = new Set<string>();
  for (const asset of manifest.assets) {
    if (assetIds.has(asset.id)) {
      throw new CanonContractError(
        'CANON_DUPLICATE_ID',
        `Duplicate asset id "${asset.id}" in canon manifest.`,
      );
    }
    assetIds.add(asset.id);
    if (asset.provenance && measureDepth(asset.provenance) > CANON_PAYLOAD_MAX_DEPTH) {
      throw new CanonContractError(
        'CANON_PAYLOAD_LIMIT_EXCEEDED',
        `Asset "${asset.id}" provenance exceeds maximum nesting depth (${CANON_PAYLOAD_MAX_DEPTH}).`,
      );
    }
  }

  const filePaths = new Set<string>();
  for (const f of manifest.files) {
    if (filePaths.has(f.path)) {
      throw new CanonContractError(
        'CANON_DUPLICATE_ID',
        `Duplicate file path "${f.path}" in canon manifest files[].`,
      );
    }
    filePaths.add(f.path);
  }

  const warnings: CanonContractWarning[] = [];
  if (isNewerSupportedCanonContractMinor(manifest.contractVersion)) {
    warnings.push({
      code: 'CANON_CONTRACT_NEWER_MINOR_VERSION',
      message: `Canon manifest uses contractVersion "${manifest.contractVersion}" (newer 1.x minor than reader v${CURRENT_CANON_CONTRACT_VERSION}); additive entity payload fields are preserved.`,
    });
  }

  return { manifest, warnings };
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  const out: Record<string, unknown> = {};
  const keys = Object.getOwnPropertyNames(value).sort(utf16Compare);
  for (const key of keys) {
    const v = (value as Record<string, unknown>)[key];
    if (v !== undefined) {
      out[key] = canonicalizeValue(v);
    }
  }
  return out;
}

/** Deterministically serializes a validated canon manifest with UTF-16 key ordering. */
export function canonicalizeCanonManifestJson(manifest: CanonWorldManifest): string {
  return JSON.stringify(canonicalizeValue(manifest));
}

export interface CanonFidelityReport {
  readonly kept: string[];
  readonly simplified: string[];
  readonly dropped: string[];
}

export interface CanonImportOptions {
  /** Override the resulting WalkWorldProject ID (defaults to `manifest.world.id`). */
  readonly projectId?: string;
  /** Override `importedFrom.importedAt` (defaults deterministically to `manifest.world.generatedAt ?? '1970-01-01T00:00:00.000Z'`). */
  readonly importedAt?: string;
}

export interface CanonImportResult {
  readonly project: WalkWorldProject;
  readonly manifest: CanonWorldManifest;
  readonly report: CanonFidelityReport;
  readonly warnings: CanonContractWarning[];
  readonly contentPackHash: string | null;
}

function safeProjectSlug(raw: string): string {
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-');
  let start = 0;
  let end = normalized.length;
  while (start < end && normalized.charCodeAt(start) === 45 /* '-' */) start += 1;
  while (end > start && normalized.charCodeAt(end - 1) === 45 /* '-' */) end -= 1;
  const cleaned = normalized.slice(start, Math.min(end, start + 64));
  return cleaned || 'canon-world';
}

function deriveDeterministicSeed(id: string): number {
  const hex = sha256Utf8(id).slice(0, 8);
  const parsed = Number.parseInt(hex, 16);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1337;
}

function clampString(text: string, maxLen: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, Math.max(1, maxLen - 3)).trimEnd()}...`;
}

function buildEntityVisualPrompt(entity: CanonEntity, fallback: string): string {
  const parts: string[] = [];
  const payload = entity.payload;
  if (payload && typeof payload === 'object') {
    const visual = payload.visual;
    if (visual && typeof visual === 'object' && !Array.isArray(visual)) {
      const v = visual as Record<string, unknown>;
      for (const field of ['establishing_read', 'silhouette_cue', 'attire', 'materials', 'light']) {
        const val = v[field];
        if (typeof val === 'string' && val.trim()) {
          parts.push(val.trim());
        }
      }
    }
  }
  if (parts.length === 0) {
    parts.push(entity.situates ?? entity.summary ?? fallback);
  }
  return clampString(parts.join(' '), 600);
}

/**
 * Pure deterministic importer from `@charter-worlds/canon-contract` v1.x manifest
 * to a validated `WalkWorldProject`.
 *
 * Calling this twice with the same manifest produces byte-identical `WalkWorldProject`
 * JSON and identical `contentPackHash` values.
 */
export function importCanonManifestToProject(
  input: unknown,
  options?: CanonImportOptions,
): CanonImportResult {
  const { manifest, warnings } = parseCanonWorldManifest(input);
  const canonicalManifestJson = canonicalizeCanonManifestJson(manifest);
  const sourceHash = sha256Utf8(canonicalManifestJson);

  const sortedEntities = [...manifest.entities].sort((a, b) => utf16Compare(a.id, b.id));
  const sortedAssets = [...manifest.assets].sort((a, b) => utf16Compare(a.id, b.id));

  const locations = sortedEntities.filter((e) => e.kind === 'location');
  const factions = sortedEntities.filter((e) => e.kind === 'faction');
  const characters = sortedEntities.filter((e) => e.kind === 'character' || e.kind === 'creature');
  const artifacts = sortedEntities.filter((e) => e.kind === 'artifact');
  const hazards = sortedEntities.filter((e) => e.kind === 'hazard');
  const questsSource = sortedEntities.filter((e) => e.kind === 'event' || e.kind === 'open_question');
  const loreEntities = sortedEntities.filter(
    (e) => e.kind === 'lineage' || e.kind === 'lore' || e.kind === 'rule' || e.kind === 'lane',
  );

  const kept: string[] = [];
  const simplified: string[] = [];
  const dropped: string[] = [];

  // Map factions -> districts
  const districts: DistrictSpec[] = factions.map((fac) => ({
    id: fac.id,
    name: fac.name,
    architecturePrompt: buildEntityVisualPrompt(fac, manifest.world.artDirectionPrompt),
    moodPrompt: clampString(fac.situates ?? fac.summary, 300),
    controllingFaction: fac.id,
    safety: fac.stability === 'bedrock' ? 'tense' : 'safe',
    tags: [...(fac.tags ?? []), `stability:${fac.stability}`].sort(utf16Compare),
  }));
  if (districts.length > 0) {
    kept.push(`${districts.length} faction(s) -> districts`);
  }

  // Map locations -> rooms (or synthesize a primary hub room when no locations are authored)
  const rooms: RoomNode[] = [];
  if (locations.length > 0) {
    const cols = Math.max(1, Math.ceil(Math.sqrt(locations.length)));
    for (let i = 0; i < locations.length; i++) {
      const loc = locations[i]!;
      const col = i % cols;
      const row = Math.floor(i / cols);
      const lighting = buildEntityVisualPrompt(loc, manifest.world.artDirectionPrompt);
      rooms.push({
        id: loc.id,
        name: loc.name,
        scaleKind: 'courtyard',
        ...(districts.length > 0 ? { districtId: districts[i % districts.length]!.id } : {}),
        graphRect: {
          gridX: col * 3,
          gridY: row * 3,
          gridWidth: 2,
          gridHeight: 2,
        },
        povOpeningClause: clampString(loc.situates ?? loc.summary, 400),
        architectureAndMaterials: lighting,
        ambient: {
          timeOfDay: 'dusk',
          lightingPrompt: clampString(manifest.world.artDirectionPrompt, 300),
          foleyAudioCues: [`ambient-${loc.id}`],
        },
        landmarks: [],
        occupants: [],
        interactables: [],
        neural: {
          causalRules: [],
          ...(loc.never && loc.never.length > 0
            ? { negativePromptHints: [...loc.never].sort(utf16Compare).slice(0, 12) }
            : {}),
        },
      });
    }
    kept.push(`${rooms.length} location(s) -> rooms`);
  } else {
    const hubId = `${safeProjectSlug(manifest.world.id)}-hub`;
    rooms.push({
      id: hubId,
      name: `${manifest.world.name} Hub`,
      scaleKind: 'clearing',
      ...(districts.length > 0 ? { districtId: districts[0]!.id } : {}),
      graphRect: { gridX: 0, gridY: 0, gridWidth: 2, gridHeight: 2 },
      povOpeningClause: clampString(manifest.world.description, 400),
      architectureAndMaterials: clampString(manifest.world.artDirectionPrompt, 600),
      ambient: {
        timeOfDay: 'dusk',
        lightingPrompt: clampString(manifest.world.artDirectionPrompt, 300),
        foleyAudioCues: ['ambient-wind'],
      },
      landmarks: [],
      occupants: [],
      interactables: [],
      neural: {
        causalRules: [],
      },
    });
    simplified.push('Synthesized 1 primary hub room (world manifest defines 0 location entities)');
  }

  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const locationAliasToRoomId = new Map<string, string>();
  for (const loc of locations) {
    locationAliasToRoomId.set(loc.id.toLowerCase(), loc.id);
    locationAliasToRoomId.set(safeProjectSlug(loc.name), loc.id);
    for (const alias of loc.aliases ?? []) {
      const a = alias.trim().toLowerCase();
      if (a) {
        locationAliasToRoomId.set(a, loc.id);
        locationAliasToRoomId.set(safeProjectSlug(a), loc.id);
      }
    }
  }

  const resolveLocationToken = (raw: unknown): string | undefined => {
    if (typeof raw !== 'string') return undefined;
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (roomById.has(trimmed)) return trimmed;
    const lower = trimmed.toLowerCase();
    return locationAliasToRoomId.get(lower) ?? locationAliasToRoomId.get(safeProjectSlug(trimmed));
  };

  const extractLinkedLocationIds = (entity: CanonEntity): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    const addToken = (tok: unknown) => {
      const resolved = resolveLocationToken(tok);
      if (resolved && !seen.has(resolved)) {
        seen.add(resolved);
        out.push(resolved);
      }
    };
    const payload = entity.payload;
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const p = payload as Record<string, unknown>;
      for (const field of [
        'location',
        'locationId',
        'location_id',
        'room',
        'roomId',
        'room_id',
        'homeLocation',
        'home_location',
        'locations',
        'locationIds',
        'connections',
        'exits',
        'neighbors',
        'adjacent',
        'connectedLocations',
      ]) {
        const val = p[field];
        if (typeof val === 'string') {
          addToken(val);
        } else if (Array.isArray(val)) {
          for (const item of val) {
            if (typeof item === 'string') {
              addToken(item);
            } else if (item && typeof item === 'object' && !Array.isArray(item)) {
              const rec = item as Record<string, unknown>;
              addToken(rec.target ?? rec.to ?? rec.roomId ?? rec.locationId ?? rec.entityId ?? rec.id);
            }
          }
        }
      }
      if (Array.isArray(p.relationships)) {
        for (const rel of p.relationships) {
          if (rel && typeof rel === 'object' && !Array.isArray(rel)) {
            const rec = rel as Record<string, unknown>;
            addToken(rec.target ?? rec.to ?? rec.entityId ?? rec.id ?? rec.location);
          }
        }
      }
    }
    for (const dep of entity.dependsOn) {
      addToken(dep);
    }
    return out;
  };

  // Map factions to rooms when they link to locations so entities depending on a faction inherit placement
  const entityRoomMap = new Map<string, string>();
  for (const loc of locations) {
    entityRoomMap.set(loc.id, loc.id);
  }
  for (const fac of factions) {
    const linked = extractLinkedLocationIds(fac)[0];
    if (linked) entityRoomMap.set(fac.id, linked);
  }

  const resolveEntityRoom = (entity: CanonEntity, fallbackIdx: number): RoomNode => {
    const directLoc = extractLinkedLocationIds(entity)[0];
    if (directLoc && roomById.has(directLoc)) {
      return roomById.get(directLoc)!;
    }
    for (const dep of entity.dependsOn) {
      const mapped = entityRoomMap.get(dep);
      if (mapped && roomById.has(mapped)) {
        return roomById.get(mapped)!;
      }
    }
    return rooms[fallbackIdx % rooms.length]!;
  };

  // Assign characters & creatures to rooms via location links (falling back to round-robin only when unlinked)
  const rpgDialogues: RpgDialogueDefinition[] = [];
  const characterFlagById = new Map<string, string>();
  for (let i = 0; i < characters.length; i++) {
    const ch = characters[i]!;
    const targetRoom = resolveEntityRoom(ch, i);
    entityRoomMap.set(ch.id, targetRoom.id);
    const role: RoomOccupant['role'] = ch.kind === 'creature' ? 'hostile' : 'npc';
    const dialogueId = `dlg-${ch.id}`;
    const talkFlag = `talked_${ch.id}`.replace(/[^a-z0-9_-]/gi, '_').slice(0, 64);
    characterFlagById.set(ch.id, talkFlag);
    const greeting = clampString(ch.situates ?? ch.summary, 240);
    const loreBody = clampString(ch.summary, 400);
    rpgDialogues.push({
      id: dialogueId,
      speakers: [ch.id],
      entryNodeId: 'greet',
      nodes: {
        greet: {
          id: 'greet',
          speaker: ch.name,
          text: greeting,
          choices: [
            {
              id: 'ask-lore',
              text: clampString(`Ask ${ch.name} about ${targetRoom.name}`, 96),
              nextNodeId: 'lore',
              effects: [{ type: 'set-flag', params: { flag: talkFlag } }],
            },
            {
              id: 'step-back',
              text: 'Step back',
              nextNodeId: 'done',
            },
          ],
        },
        lore: {
          id: 'lore',
          speaker: ch.name,
          text: loreBody,
          choices: [
            {
              id: 'finish',
              text: 'Continue exploring',
              nextNodeId: 'done',
            },
          ],
        },
        done: {
          id: 'done',
          speaker: ch.name,
          text: `${ch.name} watches quietly.`,
        },
      },
    });
    targetRoom.occupants.push({
      id: ch.id,
      name: ch.name,
      role,
      appearancePrompt: buildEntityVisualPrompt(ch, ch.summary),
      waitForTrigger: true,
      greetingDialogue: greeting,
      dialogueId,
      engineEntityId: ch.id,
    });
  }
  if (characters.length > 0) {
    kept.push(`${characters.length} character/creature entity(s) -> room occupants & dialogues`);
  }

  // Map artifacts -> room interactables (with inspectText + setsFlag) & RPG items
  const rpgItems: RpgItemDefinition[] = [];
  const artifactFlagById = new Map<string, string>();
  for (let i = 0; i < artifacts.length; i++) {
    const art = artifacts[i]!;
    const targetRoom = resolveEntityRoom(art, i);
    entityRoomMap.set(art.id, targetRoom.id);
    const foundFlag = `found_${art.id}`.replace(/[^a-z0-9_-]/gi, '_').slice(0, 64);
    artifactFlagById.set(art.id, foundFlag);
    const interactable: RoomInteractable = {
      id: art.id,
      name: art.name,
      visualPrompt: buildEntityVisualPrompt(art, art.summary),
      distanceHint: 'midground',
      actionKey: 'KeyE',
      actionLabel: clampString(`Inspect ${art.name}`, 60),
      inspectText: clampString(art.situates ?? art.summary, 1000),
      setsFlag: foundFlag,
      iconKind: 'lore',
    };
    targetRoom.interactables.push(interactable);
    rpgItems.push({
      id: art.id,
      name: art.name,
      description: clampString(art.summary, 400),
      stackable: false,
      unique: true,
      initialSupply: 1,
    });
  }
  if (artifacts.length > 0) {
    kept.push(`${artifacts.length} artifact(s) -> interactables & rpg.items`);
  }

  // Map hazards -> room causalRules
  for (let i = 0; i < hazards.length; i++) {
    const haz = hazards[i]!;
    const targetRoom = resolveEntityRoom(haz, i);
    entityRoomMap.set(haz.id, targetRoom.id);
    const rule: CausalRuleSpec = {
      id: haz.id,
      triggerSubject: haz.name,
      effectDescription: clampString(haz.situates ?? haz.summary, 400),
      spawnFarFromPlayer: false,
      enabled: true,
    };
    targetRoom.neural.causalRules.push(rule);
  }
  if (hazards.length > 0) {
    kept.push(`${hazards.length} hazard(s) -> room causalRules`);
  }

  // Map lineage/lore/rule/lane -> room landmarks
  for (let i = 0; i < loreEntities.length; i++) {
    const lore = loreEntities[i]!;
    const targetRoom = resolveEntityRoom(lore, i);
    entityRoomMap.set(lore.id, targetRoom.id);
    const landmark: RoomLandmark = {
      id: lore.id,
      name: lore.name,
      visualPrompt: clampString(lore.situates ?? lore.summary, 400),
      distanceHint: 'midground',
    };
    targetRoom.landmarks.push(landmark);
  }
  if (loreEntities.length > 0) {
    simplified.push(`${loreEntities.length} lineage/lore/rule/lane entity(s) -> room landmarks`);
  }

  // Map events & open_questions -> playable RPG quests with reachable stage triggers
  const fallbackTriggerFlag =
    (artifacts[0] ? artifactFlagById.get(artifacts[0].id) : undefined) ??
    (characters[0] ? characterFlagById.get(characters[0].id) : undefined);
  const rpgQuests: RpgQuestDefinition[] = questsSource.map((q) => {
    let triggerFlag: string | undefined;
    for (const dep of q.dependsOn) {
      const f = artifactFlagById.get(dep) ?? characterFlagById.get(dep);
      if (f) {
        triggerFlag = f;
        break;
      }
    }
    triggerFlag ??= fallbackTriggerFlag;
    if (triggerFlag) {
      return {
        id: q.id,
        name: q.name,
        description: clampString(q.situates ?? q.summary, 500),
        activeFromStart: true,
        stages: [
          {
            id: `${q.id}-investigate`,
            name: `Investigate ${q.name}`,
            description: clampString(q.summary, 300),
            triggers: [
              {
                event: 'flag-set',
                params: { flag: triggerFlag },
                condition: { type: 'has-flag', params: { flag: triggerFlag } },
                effect: { type: 'advance', params: {} },
              },
            ],
            nextStage: `${q.id}-complete`,
          },
          {
            id: `${q.id}-complete`,
            name: `Resolved: ${q.name}`,
            description: clampString(q.situates ?? q.summary, 300),
          },
        ],
      };
    }
    return {
      id: q.id,
      name: q.name,
      description: clampString(q.situates ?? q.summary, 500),
      activeFromStart: true,
      stages: [
        {
          id: `${q.id}-investigate`,
          name: `Investigate ${q.name}`,
          description: clampString(q.summary, 300),
        },
      ],
    };
  });
  if (rpgQuests.length > 0) {
    kept.push(`${rpgQuests.length} event/open_question entity(s) -> rpg.quests`);
  }

  // Build exits from explicit location relationships / dependsOn first, then ensure full graph connectivity
  const exits: ExitEdge[] = [];
  const edgePairs = new Set<string>();
  const adjacency = new Map<string, Set<string>>(rooms.map((r) => [r.id, new Set()]));
  const addBidirectionalExit = (fromId: string, toId: string): void => {
    if (fromId === toId) return;
    const fromRoom = roomById.get(fromId);
    const toRoom = roomById.get(toId);
    if (!fromRoom || !toRoom) return;
    const [a, b] = utf16Compare(fromId, toId) <= 0 ? [fromId, toId] : [toId, fromId];
    const key = `${a}::${b}`;
    if (edgePairs.has(key)) return;
    edgePairs.add(key);
    adjacency.get(a)!.add(b);
    adjacency.get(b)!.add(a);
    const aRoom = roomById.get(a)!;
    const bRoom = roomById.get(b)!;
    exits.push({
      id: `exit-${a}-to-${b}`,
      fromRoomId: a,
      toRoomId: b,
      bidirectional: true,
      kind: 'street',
      visualPortalPrompt: `Pathway from ${aRoom.name} toward ${bRoom.name}`,
      transitionLabel: `Go to ${bRoom.name}`,
    });
  };

  for (const loc of locations) {
    for (const neighborId of extractLinkedLocationIds(loc)) {
      if (neighborId !== loc.id) {
        addBidirectionalExit(loc.id, neighborId);
      }
    }
  }

  // Bridge any disconnected room components deterministically so every room stays reachable from startingRoomId
  const computeReachable = (): Set<string> => {
    const visited = new Set<string>();
    if (rooms.length === 0) return visited;
    const queue = [rooms[0]!.id];
    visited.add(rooms[0]!.id);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const next of adjacency.get(cur) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    return visited;
  };
  let connected = computeReachable();
  for (let i = 1; i < rooms.length; i++) {
    const candidate = rooms[i]!;
    if (!connected.has(candidate.id)) {
      addBidirectionalExit(rooms[i - 1]!.id, candidate.id);
      connected = computeReachable();
    }
  }
  exits.sort((a, b) => utf16Compare(a.id, b.id));

  // Summarize asset catalog in fidelity report
  const bundledAssetCount = sortedAssets.filter((a) => a.bundled).length;
  const externalAssetCount = sortedAssets.length - bundledAssetCount;
  if (bundledAssetCount > 0) {
    kept.push(`${bundledAssetCount} bundled asset(s) verified by SHA-256`);
  }
  if (externalAssetCount > 0) {
    simplified.push(`${externalAssetCount} external asset reference(s) recorded in canon metadata`);
  }

  const rpgConfig: ProjectRpgConfig = {
    enabled: true,
    seed: deriveDeterministicSeed(manifest.world.id),
    rulesetId: 'canon-world-v1',
    playerName: 'Traveler',
    playerStats: { resolve: 10, insight: 10 },
    playerTags: ['traveler', `world:${manifest.world.id}`],
    startingInventory: [],
    startingFlags: [],
    savePersistence: 'opt-in-browser',
    dialogues: rpgDialogues,
    items: rpgItems,
    quests: rpgQuests,
    voiceStems: [],
  };

  const projectId = safeProjectSlug(options?.projectId ?? manifest.world.id);
  const importedAt =
    options?.importedAt ?? manifest.world.generatedAt ?? '1970-01-01T00:00:00.000Z';
  const tones =
    manifest.world.tones.length > 0
      ? [...manifest.world.tones].sort(utf16Compare)
      : ['atmospheric'];

  const rawProject = {
    schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
    id: projectId,
    name: manifest.world.name,
    genre: manifest.world.genre,
    tones,
    artPresetId: manifest.world.artPresetId ?? selectDefaultArtPreset(manifest.world.genre).id,
    artDirectionPrompt: manifest.world.artDirectionPrompt,
    startingRoomId: rooms[0]!.id,
    districts,
    rooms,
    exits,
    buildings: [],
    hubs: [],
    rpg: rpgConfig,
    importedFrom: {
      format: 'canon-bundle' as const,
      worldRepo: manifest.provenance.worldRepo,
      contractVersion: manifest.contractVersion,
      canonRef: manifest.provenance.canonRef,
      sourceWorldId: manifest.world.id,
      sourceHash,
      importedAt,
      ...(warnings.length > 0 ? { warnings: warnings.map((w) => w.code) } : {}),
      fidelity: {
        kept,
        simplified,
        dropped,
      },
    },
  };

  const project = parseWalkWorldProject(rawProject);
  const compiled = compileContentPack(project);

  return {
    project,
    manifest,
    report: { kept, simplified, dropped },
    warnings,
    contentPackHash: compiled?.contentPackHash ?? null,
  };
}
