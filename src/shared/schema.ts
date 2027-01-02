// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/schema.ts
import { z } from 'zod';
import { selectDefaultArtPreset } from './art-presets.js';
import {
  EquipmentSpecSchema,
  HotspotRpgTriggerSchema,
  OccupantAiProfileSchema,
  OccupantAnchor3DSchema,
  OccupantCombatStatsSchema,
  PROJECT_UNKNOWN_KEYS_MAX_BYTES,
  ProjectRpgConfigSchema,
  PropStateMachineSchema,
  RpgItemUsableSpecSchema,
  RpgRecordProvenanceSchema,
  RpgScalarValueSchema,
  SafeRelativeAssetPathSchema,
  SkillCheckSpecSchema,
  SpdxAssetLicenseSchema,
  StandeeProvenanceSchema,
  StandeeVisualSchema,
  assertNoForbiddenObjectKeys,
  inferAssetLicenseProvenance,
  isLicenseCommerciallyPermissive,
  isNonCommercialAsset,
  validatePassthroughExtensionKeys,
  type SpdxAssetLicense,
} from './living-schema.js';
import { compileContentPack, type CompiledCharterRpgPack } from './rpg-compile.js';

export * from './living-schema.js';

// Disable Zod v4's `new Function("")` JIT eval probe so strict CSP (`script-src 'self'`) emits zero violations.
z.config({ jitless: true });

export const ANCHOR_MAX_BYTES = 44_000;
export const WEBRTC_SCTP_MAX_BYTES = 65_536;
export const ANCHOR_WIDTH = 1280 as const;
export const ANCHOR_HEIGHT = 720 as const;
export const CURRENT_PROJECT_SCHEMA_VERSION = '1.0.0' as const;
export const SUPPORTED_PROJECT_SCHEMA_VERSION_RE = /^(?:0\.(?:9|10|11|12)\.\d+|1\.\d+\.\d+)$/;

export interface ParsedSemverTriple {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

/** Parses a strict `MAJOR.MINOR.PATCH` string (no prerelease suffix) into integer components. */
export function parseProjectSchemaVersion(version: string): ParsedSemverTriple | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}

/** True when `version` is a newer `1.x` minor (e.g. `1.1.0`) opened by a `1.0.x` reader. */
export function isNewerSupportedProjectMinor(version: string): boolean {
  const parsed = parseProjectSchemaVersion(version);
  return Boolean(parsed && parsed.major === 1 && parsed.minor > 0);
}

/**
 * Forward-tolerant `1.x` project schemaVersion validator:
 * - Accepts legacy `0.9.x`–`0.12.x` plus any `1.<minor>.<patch>` string.
 * - Defaults newly constructed projects to `'1.0.0'`.
 * - Rejects `major >= 2` with an actionable upgrade error.
 */
export const ProjectSchemaVersionSchema = z
  .string()
  .default(CURRENT_PROJECT_SCHEMA_VERSION)
  .superRefine((val, ctx) => {
    if (SUPPORTED_PROJECT_SCHEMA_VERSION_RE.test(val)) return;
    const parsed = parseProjectSchemaVersion(val);
    if (parsed && parsed.major >= 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Project schemaVersion "${val}" requires Charter Worlds v${parsed.major}.x or newer (this release supports 0.9.x–0.12.x and 1.x). Upgrade charter-worlds before opening this project.`,
      });
      return;
    }
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Unsupported project schemaVersion "${val}" (expected 0.9.x–0.12.x or 1.x.y).`,
    });
  });
export const DEFAULT_NEGATIVE_PROMPT_HINTS = [
  'readable text signs',
  'clocks',
  'gauges',
  'HUD overlays',
] as const;

export const DistrictSpecSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  architecturePrompt: z.string().min(1),
  moodPrompt: z.string().min(1),
  controllingFaction: z.string().min(1).optional(),
  safety: z.enum(['safe', 'tense', 'hostile']),
  tags: z.array(z.string()),
});
export type DistrictSpec = z.infer<typeof DistrictSpecSchema>;

export const AmbientSpecSchema = z.object({
  timeOfDay: z.enum(['dawn', 'day', 'dusk', 'night', 'underground']),
  lightingPrompt: z.string().min(1),
  weatherPrompt: z.string().optional(),
  foleyAudioCues: z.array(z.string().min(1)).min(1),
  localAmbientStem: SafeRelativeAssetPathSchema.optional(),
  ambientStemProvenance: StandeeProvenanceSchema.optional(),
});
export type AmbientSpec = z.infer<typeof AmbientSpecSchema>;

export const AnchorProvenanceSchema = z
  .object({
    kind: z.enum(['manual-upload', 'still-pregen', 'pinned-walk-frame']),
    providerId: z.string().optional(),
    capturedAt: z.string().min(1),
    synthIdWatermarked: z.boolean(),
    license: SpdxAssetLicenseSchema.optional(),
    commercialUseAllowed: z.boolean().optional(),
    attribution: z.string().min(1).optional(),
  })
  .transform((p) => {
    const inferred = inferAssetLicenseProvenance(p.providerId);
    const license = p.license ?? inferred.license;
    const permissive = isLicenseCommerciallyPermissive(license);
    const requested =
      p.commercialUseAllowed ??
      (p.license !== undefined ? permissive : inferred.commercialUseAllowed);
    const commercialUseAllowed = permissive ? requested : false;
    return {
      ...p,
      license,
      commercialUseAllowed,
    };
  });

export const AnchorImageRefSchema = z.object({
  relativePath: SafeRelativeAssetPathSchema,
  mimeType: z.literal('image/jpeg'),
  width: z.literal(ANCHOR_WIDTH),
  height: z.literal(ANCHOR_HEIGHT),
  byteLength: z.number().int().positive().max(ANCHOR_MAX_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  architecturalOnly: z.boolean(),
  provenance: AnchorProvenanceSchema,
});
export type AnchorImageRef = z.infer<typeof AnchorImageRefSchema>;

export const SplatBasisPresetSchema = z.enum(['opengl-y-up', 'opencv-y-down', 'z-up']);
export type SplatBasisPreset = z.infer<typeof SplatBasisPresetSchema>;

export const SplatTransformSchema = z.object({
  preset: SplatBasisPresetSchema.default('opengl-y-up'),
  rotationDeg: z
    .tuple([
      z.number().finite().min(-180).max(180),
      z.number().finite().min(-180).max(180),
      z.number().finite().min(-180).max(180),
    ])
    .default([0, 0, 0]),
  scale: z.number().finite().min(0.001).max(1000).default(1),
  offset: z
    .tuple([z.number().finite(), z.number().finite(), z.number().finite()])
    .default([0, 0, 0]),
});
export type SplatTransform = z.infer<typeof SplatTransformSchema>;

export const SplatSpawnPoseSchema = z.object({
  position: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
  yawDeg: z.number().finite(),
  moveRadiusMeters: z.number().positive().max(25), // e.g. 2.5m clamp before single-view disocclusion fringes
});

export const SAFE_FLAG_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

export const SafeFlagIdSchema = z
  .string()
  .trim()
  .regex(
    SAFE_FLAG_ID_RE,
    'Flag ID must start with a letter or digit and use only letters, digits, hyphens, or underscores (max 64 chars)',
  );

export const HotspotIconKindSchema = z.enum(['inspect', 'clue', 'key', 'lore']);
export type HotspotIconKind = z.infer<typeof HotspotIconKindSchema>;

const HOTSPOT_ANCHOR_3D_KNOWN_KEYS = new Set([
  'position',
  'propMachine',
  'rpgTrigger',
  'standeeVisual',
]);

export const HotspotAnchor3DSchema = z
  .object({
    position: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
    propMachine: PropStateMachineSchema.optional(),
    rpgTrigger: HotspotRpgTriggerSchema.optional(),
    standeeVisual: StandeeVisualSchema.optional(),
  })
  .passthrough()
  .superRefine((val, ctx) => {
    validatePassthroughExtensionKeys(val, HOTSPOT_ANCHOR_3D_KNOWN_KEYS, ctx);
  });
export type HotspotAnchor3D = z.infer<typeof HotspotAnchor3DSchema>;

export const PortalAnchor3DSchema = z.object({
  position: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
  label: z.string().min(1).max(80).optional(),
  triggerRadiusMeters: z.number().finite().min(0.25).max(3.0).default(0.75),
  walkThroughEnabled: z.boolean().default(true),
});
export type PortalAnchor3D = z.infer<typeof PortalAnchor3DSchema>;

export const WalkGridOverrideSchema = z
  .object({
    id: z.string().min(1).max(64),
    kind: z.enum(['blocker', 'bridge']),
    minX: z.number().finite(),
    maxX: z.number().finite(),
    minZ: z.number().finite(),
    maxZ: z.number().finite(),
    floorY: z.number().finite().optional(),
    label: z.string().min(1).max(80).optional(),
  })
  .refine((o) => o.maxX > o.minX && o.maxZ > o.minZ, {
    message: 'Walk override bounds must satisfy maxX > minX and maxZ > minZ',
  });
export type WalkGridOverride = z.infer<typeof WalkGridOverrideSchema>;

export const WalkGridDataSchema = z.object({
  version: z.literal(1),
  cellSizeMeters: z.number().finite().min(0.05).max(1.0),
  width: z.number().int().min(1).max(256),
  height: z.number().int().min(1).max(256),
  originX: z.number().finite(),
  originY: z.number().finite(),
  originZ: z.number().finite(),
  heightStepMeters: z.number().finite().min(0.001).max(0.05).default(0.002),
  rleBase64: z.string().min(1).max(65_536),
  sourceTransformHash: z.string().min(1).max(64),
  reachableCellCount: z.number().int().nonnegative(),
  spawnSnappedFrom: z
    .tuple([z.number().finite(), z.number().finite(), z.number().finite()])
    .optional(),
  warnings: z.array(z.string().min(1).max(240)).max(16).optional(),
});
export type WalkGridData = z.infer<typeof WalkGridDataSchema>;

export const SplatCropBoxSchema = z
  .object({
    min: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
    max: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
  })
  .refine((b) => b.max[0] > b.min[0] && b.max[1] > b.min[1] && b.max[2] > b.min[2], {
    message: 'Splat cropBox must satisfy max > min on all axes (X, Y, Z)',
  });
export type SplatCropBox = z.infer<typeof SplatCropBoxSchema>;

export const CaptureArcBoundsSchema = z
  .object({
    min: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
    max: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
  })
  .refine((b) => b.max[0] >= b.min[0] && b.max[1] >= b.min[1] && b.max[2] >= b.min[2], {
    message: 'captureEnvelope.arcBoundsRub must satisfy max >= min on all axes (X, Y, Z)',
  });
export type CaptureArcBounds = z.infer<typeof CaptureArcBoundsSchema>;

export const CaptureEnvelopeSchema = z.object({
  mode: z.enum(['360-room', 'front-hemisphere']),
  camera0Pose: SplatSpawnPoseSchema,
  arcBoundsRub: CaptureArcBoundsSchema.optional(),
  maxYawDeviationDeg: z.number().finite().min(10).max(175).optional(),
  lockYawToEnvelope: z.boolean().optional(),
});
export type CaptureEnvelope = z.infer<typeof CaptureEnvelopeSchema>;

export const SplatAtmosphereSchema = z.object({
  exposure: z.number().finite().min(0.25).max(4.0).default(1.0),
  tint: z
    .tuple([
      z.number().finite().min(0).max(2.0),
      z.number().finite().min(0).max(2.0),
      z.number().finite().min(0).max(2.0),
    ])
    .default([1, 1, 1]),
  fogColor: z
    .tuple([
      z.number().finite().min(0).max(1.0),
      z.number().finite().min(0).max(1.0),
      z.number().finite().min(0).max(1.0),
    ])
    .default([0.06, 0.08, 0.12]),
  fogDensity: z.number().finite().min(0).max(0.5).default(0),
});
export type SplatAtmosphere = z.infer<typeof SplatAtmosphereSchema>;

export const SplatProvenanceSchema = z
  .object({
    generatorId: z.string().min(1), // e.g. 'flashworld' | 'manual-upload'
    sourceAnchorSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    bakedAt: z.string().min(1),
    license: SpdxAssetLicenseSchema.optional(),
    commercialUseAllowed: z.boolean().optional(),
    attribution: z.string().min(1).optional(),
  })
  .transform((p) => {
    const inferred = inferAssetLicenseProvenance(p.generatorId);
    const license = p.license ?? inferred.license;
    const permissive = isLicenseCommerciallyPermissive(license);
    const requested =
      p.commercialUseAllowed ??
      (p.license !== undefined ? permissive : inferred.commercialUseAllowed);
    const commercialUseAllowed = permissive ? requested : false;
    return {
      ...p,
      license,
      commercialUseAllowed,
    };
  });

export const BakedSplatRefSchema = z.object({
  relativePath: SafeRelativeAssetPathSchema, // e.g. 'splats/chapel-nave.spz'
  format: z.enum(['spz', 'ply']), // Prefer '.spz' (~4-8 MB compressed vs 50-90 MB raw .ply)
  byteLength: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  gaussianCount: z.number().int().positive().optional(),
  spawnPose: SplatSpawnPoseSchema.optional(),
  /** Optional directional arrival poses keyed by the source room ID the player walked from. */
  entryPoses: z.record(z.string().min(1), SplatSpawnPoseSchema).optional(),
  /** Optional non-destructive coordinate-system, leveling, scale, and floor offset transform. */
  transform: SplatTransformSchema.optional(),
  /** Optional in-world 3D doorway portal anchors keyed by exitId (supports bidirectional exits independently per room). */
  portalAnchors: z.record(z.string().min(1), PortalAnchor3DSchema).optional(),
  /** Optional in-world 3D hotspot pins keyed by room interactable.id (rigidly co-transformed with SplatTransform). */
  hotspotAnchors: z.record(z.string().min(1), HotspotAnchor3DSchema).optional(),
  /** Optional in-world 3D occupant anchors keyed by room occupant.id (rigidly co-transformed with SplatTransform). */
  occupantAnchors: z.record(z.string().min(1), OccupantAnchor3DSchema).optional(),
  /** Optional 10 cm 2.5D walkable heightfield + headroom collision grid (inline RLE Uint16). */
  walkGrid: WalkGridDataSchema.optional(),
  /** Optional Studio 2D blocker boxes (glass/mirrors) or walk bridges (sparse thresholds), max 64. */
  walkOverrides: z.array(WalkGridOverrideSchema).max(64).optional(),
  /** Optional world-space AABB crop box culling floater splats outside [min, max]. */
  cropBox: SplatCropBoxSchema.optional(),
  /** Optional non-destructive shader exposure, RGB tint, and exponential depth fog grading. */
  atmosphere: SplatAtmosphereSchema.optional(),
  /** Optional capture camera-0 pose & parallax arc envelope (front-hemisphere vs 360-room). */
  captureEnvelope: CaptureEnvelopeSchema.optional(),
  provenance: SplatProvenanceSchema,
});
export type BakedSplatRef = z.infer<typeof BakedSplatRefSchema>;

export const BundleManifestFileEntrySchema = z
  .object({
    path: SafeRelativeAssetPathSchema,
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    byteLength: z.number().int().nonnegative(),
    license: SpdxAssetLicenseSchema,
    commercialUseAllowed: z.boolean(),
  })
  .strict()
  .transform((entry) => ({
    ...entry,
    commercialUseAllowed: isLicenseCommerciallyPermissive(entry.license)
      ? entry.commercialUseAllowed
      : false,
  }));
export type BundleManifestFileEntry = z.infer<typeof BundleManifestFileEntrySchema>;

export const BundleOmittedAssetSchema = z
  .object({
    path: SafeRelativeAssetPathSchema,
    reason: z.string().min(1),
    license: SpdxAssetLicenseSchema,
  })
  .strict();
export type BundleOmittedAsset = z.infer<typeof BundleOmittedAssetSchema>;

export const BundleAuditSummarySchema = z
  .object({
    solvable: z.boolean(),
    roomCount: z.number().int().nonnegative(),
    bakedRoomCount: z.number().int().nonnegative(),
    reachableRoomCount: z.number().int().nonnegative(),
    discoverableCount: z.number().int().nonnegative(),
    errorCount: z.number().int().nonnegative(),
    warningCount: z.number().int().nonnegative(),
  })
  .strict();
export type BundleAuditSummary = z.infer<typeof BundleAuditSummarySchema>;

export const BundleManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    projectId: z.string().min(1),
    exportedAt: z.string().min(1),
    commercialOnly: z.boolean(),
    files: z.array(BundleManifestFileEntrySchema),
    omittedAssets: z.array(BundleOmittedAssetSchema),
    auditSummary: BundleAuditSummarySchema.optional(),
  })
  .strict();
export type BundleManifest = z.infer<typeof BundleManifestSchema>;

export const CausalRuleSpecSchema = z.object({
  id: z.string().min(1),
  triggerSubject: z.string().min(1),
  effectDescription: z.string().min(1),
  spawnFarFromPlayer: z.boolean(),
  enabled: z.boolean(),
});
export type CausalRuleSpec = z.infer<typeof CausalRuleSpecSchema>;

const ROOM_OCCUPANT_KNOWN_KEYS = new Set([
  'id',
  'name',
  'role',
  'appearancePrompt',
  'waitForTrigger',
  'greetingDialogue',
  'dialogueId',
  'engineEntityId',
  'combatStats',
  'aiProfile',
  'faction',
  'engageOnEntry',
  'aggroRadiusMeters',
  'defeatSetsFlag',
  'lootItemIds',
]);

export const RoomOccupantSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    role: z.enum(['npc', 'merchant', 'guard', 'hostile', 'companion']),
    appearancePrompt: z.string().min(1),
    waitForTrigger: z.boolean(),
    greetingDialogue: z.string().optional(),
    dialogueId: z.string().min(1).max(80).optional(),
    engineEntityId: z.string().optional(),
    /** Phase 12 additive combat/cognition metadata (strictly optional for v0.9-v0.11 compatibility). */
    combatStats: OccupantCombatStatsSchema.optional(),
    aiProfile: OccupantAiProfileSchema.optional(),
    faction: z.string().trim().min(1).max(64).optional(),
    engageOnEntry: z.boolean().optional(),
    aggroRadiusMeters: z.number().finite().min(0.5).max(20).optional(),
    defeatSetsFlag: SafeFlagIdSchema.optional(),
    lootItemIds: z.array(z.string().min(1).max(80)).max(16).optional(),
  })
  .passthrough()
  .superRefine((val, ctx) => {
    validatePassthroughExtensionKeys(val, ROOM_OCCUPANT_KNOWN_KEYS, ctx);
  });
export type RoomOccupant = z.infer<typeof RoomOccupantSchema>;

export const RoomLandmarkSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  visualPrompt: z.string().min(1),
  distanceHint: z.enum(['near', 'midground', 'far']),
});
export type RoomLandmark = z.infer<typeof RoomLandmarkSchema>;

export const RoomInteractableSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  visualPrompt: z.string().min(1),
  distanceHint: z.enum(['midground', 'far']),
  actionKey: z.enum(['KeyE', 'KeyQ', 'KeyR']).optional(),
  actionLabel: z.string().optional(),
  impulsePrompt: z.string().optional(),
  engineInteractableId: z.string().optional(),
  /** Optional standalone Web Player inspection body text (XSS-safe plain text). */
  inspectText: z.string().trim().min(1).max(1200).optional(),
  /** Optional lightweight boolean discovery flag granted when inspected in the standalone Web Player. */
  setsFlag: SafeFlagIdSchema.optional(),
  /** Optional discovery flag required before this interactable can be inspected in the standalone Web Player. */
  requiresFlag: SafeFlagIdSchema.optional(),
  /** Optional visual pin icon classification for 3D hotspot badges and 2D inspect chips. */
  iconKind: HotspotIconKindSchema.optional(),
});
export type RoomInteractable = z.infer<typeof RoomInteractableSchema>;

const ROOM_NODE_KNOWN_KEYS = new Set([
  'id',
  'name',
  'scaleKind',
  'districtId',
  'graphRect',
  'povOpeningClause',
  'architectureAndMaterials',
  'ambient',
  'landmarks',
  'occupants',
  'interactables',
  'neural',
]);

export const RoomNodeSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    scaleKind: z.enum(['interior-room', 'street', 'courtyard', 'corridor', 'clearing']),
    districtId: z.string().optional(),
    graphRect: z.object({
      gridX: z.number().finite(),
      gridY: z.number().finite(),
      gridWidth: z.number().positive(),
      gridHeight: z.number().positive(),
    }),
    povOpeningClause: z.string().min(1),
    architectureAndMaterials: z.string().min(1),
    ambient: AmbientSpecSchema,
    landmarks: z.array(RoomLandmarkSchema),
    occupants: z.array(RoomOccupantSchema),
    interactables: z.array(RoomInteractableSchema),
    neural: z.object({
      canonicalAnchor: AnchorImageRefSchema.optional(),
      architecturalAnchor: AnchorImageRefSchema.optional(),
      entryAnchors: z.record(z.string(), AnchorImageRefSchema).optional(),
      variantAnchors: z.record(z.string(), AnchorImageRefSchema).optional(),
      bakedSplat: BakedSplatRefSchema.optional(),
      causalRules: z.array(CausalRuleSpecSchema),
      negativePromptHints: z.array(z.string().min(1)).optional(),
      manualPromptOverride: z.string().optional(),
      lockOverride: z.boolean().optional(),
    }),
  })
  .passthrough()
  .superRefine((val, ctx) => {
    validatePassthroughExtensionKeys(val, ROOM_NODE_KNOWN_KEYS, ctx);
  });
export type RoomNode = z.infer<typeof RoomNodeSchema>;

export const ExitEdgeSchema = z.object({
  id: z.string().min(1),
  fromRoomId: z.string().min(1),
  toRoomId: z.string().min(1),
  bidirectional: z.boolean(),
  kind: z.enum(['door', 'archway', 'stairs', 'street', 'gate', 'ladder', 'secret']),
  visualPortalPrompt: z.string().min(1),
  transitionLabel: z.string().min(1),
  transitionNarration: z.string().optional(),
  /** Optional standalone Web Player discovery flag required to cross this exit. */
  requiresFlag: SafeFlagIdSchema.optional(),
  /** Optional plain-text message announced when a locked exit is clicked or approached. */
  lockedMessage: z.string().trim().min(1).max(240).optional(),
});
export type ExitEdge = z.infer<typeof ExitEdgeSchema>;

export const BuildingSpecSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  exteriorRoomId: z.string().min(1),
  interiorRoomId: z.string().min(1),
  entryExitId: z.string().min(1),
  facadeVisualPrompt: z.string().min(1),
});
export type BuildingSpec = z.infer<typeof BuildingSpecSchema>;

export const HubSpecSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  roomId: z.string().min(1),
  services: z.array(z.string()),
});
export type HubSpec = z.infer<typeof HubSpecSchema>;

const WALK_WORLD_PROJECT_KNOWN_KEYS = new Set([
  'schemaVersion',
  'id',
  'name',
  'genre',
  'tones',
  'artPresetId',
  'artDirectionPrompt',
  'startingRoomId',
  'districts',
  'rooms',
  'exits',
  'buildings',
  'hubs',
  'rpg',
  'importedFrom',
]);

function countPassthroughUnknownBytes(obj: Record<string, unknown>, known: ReadonlySet<string>): number {
  let bytes = 0;
  for (const key of Object.getOwnPropertyNames(obj)) {
    if (known.has(key)) continue;
    try {
      bytes += key.length + 4 + (JSON.stringify(obj[key])?.length ?? 0);
    } catch {
      bytes += PROJECT_UNKNOWN_KEYS_MAX_BYTES + 1;
    }
  }
  return bytes;
}

export const WalkWorldProjectSchema = z
  .object({
    schemaVersion: ProjectSchemaVersionSchema,
    id: z.string().min(1),
    name: z.string().min(1),
    genre: z.string().min(1),
    tones: z.array(z.string()),
    artPresetId: z.string().min(1).optional(),
    artDirectionPrompt: z.string().min(1),
    startingRoomId: z.string().min(1),
    districts: z.array(DistrictSpecSchema),
    rooms: z.array(RoomNodeSchema).min(1),
    exits: z.array(ExitEdgeSchema),
    buildings: z.array(BuildingSpecSchema),
    hubs: z.array(HubSpecSchema),
    /** Optional embedded @ai-rpg-engine/content-schema AST & authoring provenance (Living Worlds Phase 10+). */
    rpg: ProjectRpgConfigSchema.optional(),
    importedFrom: z
      .object({
        format: z.enum(['world-forge', 'canon-bundle']),
        sourceProjectId: z.string().min(1).optional(),
        sourceHash: z.string().min(1).optional(),
        worldForgeVersion: z.string().min(1).optional(),
        envelope: z.enum(['project-bundle', 'bare-project']).optional(),
        bundleVersion: z.number().int().positive().optional(),
        sourceRoomIds: z.array(z.string().min(1)).optional(),
        worldRepo: z.string().min(1).optional(),
        contractVersion: z.string().min(1).optional(),
        canonRef: z.string().min(1).optional(),
        sourceWorldId: z.string().min(1).optional(),
        warnings: z.array(z.string().min(1)).optional(),
        importedAt: z.string().min(1),
        fidelity: z.object({
          kept: z.array(z.string()),
          simplified: z.array(z.string()),
          dropped: z.array(z.string()),
        }),
        provenance: z
          .object({
            exits: z.record(z.string(), RpgRecordProvenanceSchema).optional(),
            buildings: z.record(z.string(), RpgRecordProvenanceSchema).optional(),
            hubs: z.record(z.string(), RpgRecordProvenanceSchema).optional(),
            roomAmbient: z.record(z.string(), RpgRecordProvenanceSchema).optional(),
            roomInteractables: z.record(z.string(), RpgRecordProvenanceSchema).optional(),
            roomLandmarks: z.record(z.string(), RpgRecordProvenanceSchema).optional(),
          })
          .optional(),
      })
      .superRefine((imp, ctx) => {
        if (imp.format === 'world-forge') {
          if (!imp.sourceProjectId) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['sourceProjectId'],
              message: 'world-forge importedFrom requires sourceProjectId',
            });
          }
          if (!imp.worldForgeVersion) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['worldForgeVersion'],
              message: 'world-forge importedFrom requires worldForgeVersion',
            });
          }
        } else if (imp.format === 'canon-bundle') {
          if (!imp.worldRepo) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['worldRepo'],
              message: 'canon-bundle importedFrom requires worldRepo',
            });
          }
          if (!imp.contractVersion) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['contractVersion'],
              message: 'canon-bundle importedFrom requires contractVersion',
            });
          }
          if (!imp.canonRef) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['canonRef'],
              message: 'canon-bundle importedFrom requires canonRef',
            });
          }
        }
      })
      .optional(),
  })
  .passthrough()
  .superRefine((proj, ctx) => {
    let aggregateUnknownBytes = validatePassthroughExtensionKeys(
      proj,
      WALK_WORLD_PROJECT_KNOWN_KEYS,
      ctx,
    );
    for (const room of proj.rooms) {
      aggregateUnknownBytes += countPassthroughUnknownBytes(room, ROOM_NODE_KNOWN_KEYS);
      for (const occ of room.occupants) {
        aggregateUnknownBytes += countPassthroughUnknownBytes(occ, ROOM_OCCUPANT_KNOWN_KEYS);
      }
      const splat = room.neural.bakedSplat;
      if (splat?.hotspotAnchors) {
        for (const anchor of Object.values(splat.hotspotAnchors)) {
          aggregateUnknownBytes += countPassthroughUnknownBytes(anchor, HOTSPOT_ANCHOR_3D_KNOWN_KEYS);
        }
      }
      if (splat?.occupantAnchors) {
        for (const anchor of Object.values(splat.occupantAnchors)) {
          aggregateUnknownBytes += countPassthroughUnknownBytes(
            anchor,
            new Set([
              'position',
              'facingYawDeg',
              'collisionRadiusMeters',
              'interactRadiusMeters',
              'dialogueId',
              'standeeVisual',
              'solid',
              'label',
            ]),
          );
        }
      }
    }
    if (proj.rpg) {
      aggregateUnknownBytes += countPassthroughUnknownBytes(
        proj.rpg,
        new Set([
          'enabled',
          'seed',
          'rulesetId',
          'playerName',
          'playerStats',
          'playerCombatStats',
          'playerTags',
          'startingInventory',
          'startingFlags',
          'savePersistence',
          'dialogues',
          'items',
          'quests',
          'voiceStems',
          'provenance',
        ]),
      );
      for (const item of proj.rpg.items) {
        aggregateUnknownBytes += countPassthroughUnknownBytes(
          item,
          new Set([
            'id',
            'name',
            'description',
            'slot',
            'rarity',
            'stackable',
            'unique',
            'usable',
            'equipment',
            'initialSupply',
            'statModifiers',
            'resourceModifiers',
            'grantedTags',
            'grantedVerbs',
            'requiredTags',
          ]),
        );
      }
      for (const quest of proj.rpg.quests) {
        aggregateUnknownBytes += countPassthroughUnknownBytes(
          quest,
          new Set([
            'id',
            'name',
            'description',
            'activeFromStart',
            'stages',
            'triggers',
            'rewards',
            'failConditions',
          ]),
        );
      }
    }
    if (aggregateUnknownBytes > PROJECT_UNKNOWN_KEYS_MAX_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Total preserved unknown 1.x extension fields (${aggregateUnknownBytes} bytes) exceed maximum project budget (${PROJECT_UNKNOWN_KEYS_MAX_BYTES} bytes).`,
      });
    }

    const roomIds = new Set(proj.rooms.map((r) => r.id));
    if (!roomIds.has(proj.startingRoomId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['startingRoomId'],
        message: `startingRoomId "${proj.startingRoomId}" does not exist in rooms[]`,
      });
    }
    for (let i = 0; i < proj.exits.length; i++) {
      const ex = proj.exits[i]!;
      if (!roomIds.has(ex.fromRoomId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['exits', i, 'fromRoomId'],
          message: `Exit "${ex.id}" references unknown fromRoomId "${ex.fromRoomId}"`,
        });
      }
      if (!roomIds.has(ex.toRoomId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['exits', i, 'toRoomId'],
          message: `Exit "${ex.id}" references unknown toRoomId "${ex.toRoomId}"`,
        });
      }
    }
  });
export type WalkWorldProject = z.infer<typeof WalkWorldProjectSchema>;

/**
 * Parses and validates an untrusted project JSON object: rejects any own `__proto__`,
 * `constructor`, or `prototype` key at any depth BEFORE Zod parsing, then preserves safe
 * forward-compatible `1.x` unknown fields losslessly up to `PROJECT_UNKNOWN_KEYS_MAX_BYTES`.
 */
export function parseWalkWorldProject(input: unknown): WalkWorldProject {
  assertNoForbiddenObjectKeys(input);
  return WalkWorldProjectSchema.parse(input);
}

// Strict-In Sidecar submitAction Contract (@ai-rpg-engine/sidecar v3.12.0 protocol.ts)
// protocol.ts rejects ANY unlisted top-level key with INVALID_PARAMS.
export const SIDECAR_SUBMIT_ACTION_ALLOWED_KEYS = [
  'verb',
  'targetIds',
  'toolId',
  'parameters',
  'actorId',
] as const;

export const StrictSidecarSubmitActionParamsSchema = z
  .object({
    verb: z.string().min(1),
    targetIds: z.array(z.string().min(1)).optional(),
    toolId: z.string().min(1).optional(),
    parameters: z.record(z.string(), z.unknown()).optional(),
    actorId: z.string().min(1).optional(),
  })
  .strict();

export type StrictSidecarSubmitActionParams = z.infer<typeof StrictSidecarSubmitActionParamsSchema>;

export function buildStrictSidecarMoveAction(
  targetZoneId: string,
  actorId?: string,
): StrictSidecarSubmitActionParams {
  const payload: StrictSidecarSubmitActionParams = {
    verb: 'move',
    targetIds: [targetZoneId],
    ...(actorId ? { actorId } : {}),
  };
  return StrictSidecarSubmitActionParamsSchema.parse(payload);
}

/**
 * Linear O(n) slug normalizer (zero regex backtracking — immune to polynomial ReDoS on repeated dashes).
 */
export function slugifyId(input: string, fallback: string = 'world'): string {
  let out = '';
  let prevDash = true;
  const lower = input.toLowerCase();
  for (let i = 0; i < lower.length && out.length < 48; i++) {
    const code = lower.charCodeAt(i);
    const isAlnum = (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
    if (isAlnum) {
      out += lower[i]!;
      prevDash = false;
    } else if (!prevDash && out.length > 0) {
      out += '-';
      prevDash = true;
    }
  }
  let end = out.length;
  while (end > 0 && out.charCodeAt(end - 1) === 45) {
    end--;
  }
  const slug = end === out.length ? out : out.slice(0, end);
  return slug || fallback;
}

/** Create a clean, genre-agnostic single walkable room from scratch ($0 offline starter). */
export function createBlankRoomProject(
  name: string = 'Untitled Room',
  genre: string = 'atmospheric fiction',
): WalkWorldProject {
  const id = slugifyId(name, 'untitled-room');
  const resolvedGenre = genre.trim() || 'atmospheric fiction';
  const preset = selectDefaultArtPreset(resolvedGenre);
  return WalkWorldProjectSchema.parse({
    schemaVersion: '1.0.0',
    id,
    name: name.trim() || 'Untitled Room',
    genre: resolvedGenre,
    tones: [...preset.tones],
    artPresetId: preset.id,
    artDirectionPrompt: preset.artDirectionPrompt,
    startingRoomId: 'main-room',
    districts: [
      {
        id: 'primary-ward',
        name: 'Primary Area',
        architecturePrompt: 'Weathered timber, dressed stone, and warm hand-worked fixtures',
        moodPrompt: 'Quiet, lived-in stillness waiting to be explored',
        safety: 'safe',
        tags: ['interior'],
      },
    ],
    rooms: [
      {
        id: 'main-room',
        name: 'Main Chamber',
        scaleKind: 'interior-room',
        districtId: 'primary-ward',
        graphRect: { gridX: 4, gridY: 4, gridWidth: 16, gridHeight: 12 },
        povOpeningClause: 'First-person POV standing just inside the main chamber',
        architectureAndMaterials:
          'Tall timber-framed walls and worn floorboards stretch toward an arched window looking out onto twilight.',
        ambient: {
          timeOfDay: 'dusk',
          lightingPrompt: 'warm practical lamp glow contrasting with cool dusk light from the tall window',
          foleyAudioCues: [
            'soft footsteps on weathered floorboards',
            'gentle evening draft against the window glass',
            'quiet warm lamp crackle',
          ],
        },
        landmarks: [
          {
            id: 'main-table',
            name: 'Drafting Table',
            visualPrompt: 'a heavy oak drafting table strewn with brass calipers and rolled parchment maps',
            distanceHint: 'far',
          },
        ],
        occupants: [],
        interactables: [
          {
            id: 'desk-lamp',
            name: 'Brass Desk Lamp',
            visualPrompt: 'a tarnished brass desk lamp with a glass shade on the drafting table',
            distanceHint: 'far',
            actionKey: 'KeyE',
            actionLabel: 'Light Brass Lamp',
            inspectText:
              'A tarnished brass drafting lamp with soot along the rim; dried ink notes on the parchment beside it mark a shoreline survey.',
            setsFlag: 'inspected_desk_lamp',
            iconKind: 'lore',
            impulsePrompt: 'The brass desk lamp flares warmly, casting golden light across the oak drafting table',
          },
        ],
        neural: {
          causalRules: [
            {
              id: 'rule-lamp',
              triggerSubject: 'the oak drafting table',
              effectDescription:
                'the brass desk lamp warms brighter, throwing crisp golden highlights across the wooden floor',
              spawnFarFromPlayer: true,
              enabled: true,
            },
          ],
          negativePromptHints: [...DEFAULT_NEGATIVE_PROMPT_HINTS],
        },
      },
    ],
    exits: [],
    buildings: [],
    hubs: [],
  });
}

export type StarterTownTemplateId =
  | 'harbor-frontier'
  | 'gothic-cloister'
  | 'scifi-outpost'
  | 'noir-district'
  | 'desert-frontier';

export interface StarterTownTemplateMeta {
  readonly id: StarterTownTemplateId;
  readonly name: string;
  readonly defaultProjectName: string;
  readonly defaultGenre: string;
  readonly description: string;
  readonly hostPackId: string;
}

export const STARTER_TOWN_TEMPLATES: readonly StarterTownTemplateMeta[] = [
  {
    id: 'harbor-frontier',
    name: 'Harbor Frontier',
    defaultProjectName: 'Harbor Crossing',
    defaultGenre: 'low-fantasy frontier',
    description:
      'Coastal crossroads with a cobblestone market square, warm hearth inn, and brass clockmaker workshop.',
    hostPackId: 'salt-road-ledger',
  },
  {
    id: 'gothic-cloister',
    name: 'Gothic Cloister',
    defaultProjectName: 'Ashen Cloister',
    defaultGenre: 'dark gothic',
    description:
      'Moonlit limestone parish square linking a candlelit belfry chapel and a vaulted ossuary scriptorium.',
    hostPackId: 'ashen-cloister',
  },
  {
    id: 'scifi-outpost',
    name: 'Sci-Fi Outpost',
    defaultProjectName: 'Meridian Relay',
    defaultGenre: 'sci-fi outpost',
    description:
      'Frontier orbital relay with a pressurized docking concourse, glowing hydroponics bay, and signal tower.',
    hostPackId: 'neon-lockbox',
  },
  {
    id: 'noir-district',
    name: 'Noir District',
    defaultProjectName: 'Rainline Precinct',
    defaultGenre: 'noir detective',
    description:
      'Rain-slick midnight street linking a shuttered detective office and a warm tungsten late-night diner.',
    hostPackId: 'gaslight-detective',
  },
  {
    id: 'desert-frontier',
    name: 'Desert Frontier',
    defaultProjectName: 'Sunwell Caravanserai',
    defaultGenre: 'desert frontier',
    description:
      'Sun-baked oasis plaza linking a shaded caravanserai hall and a cool limestone cistern workshop.',
    hostPackId: 'dust-devils-bargain',
  },
] as const;

export function selectStarterTownTemplateForGenre(genre: string): StarterTownTemplateId {
  const g = genre.toLowerCase();
  if (/\b(sci-?fi|space|outpost|orbital|cyber|cyberpunk|neon|starship|station)\b/.test(g)) {
    return 'scifi-outpost';
  }
  if (/\b(noir|detective|victorian|hardboiled)\b/.test(g)) {
    return 'noir-district';
  }
  if (/\b(gothic|cloister|monastic|dark\s+fantasy|eldritch|cathedral|crypt|occult|macabre|parish)\b/.test(g)) {
    return 'gothic-cloister';
  }
  if (/\b(mystery)\b/.test(g)) {
    return 'noir-district';
  }
  if (/\b(desert|western|west|dune|oasis|canyon|arid|badlands)\b/.test(g)) {
    return 'desert-frontier';
  }
  return 'harbor-frontier';
}

function getStarterTownTemplateMeta(templateId: StarterTownTemplateId): StarterTownTemplateMeta {
  return (
    STARTER_TOWN_TEMPLATES.find((t) => t.id === templateId) ?? STARTER_TOWN_TEMPLATES[0]!
  );
}

function buildScifiOutpostTemplateBody(projectName: string): Pick<
  WalkWorldProject,
  'startingRoomId' | 'districts' | 'rooms' | 'exits' | 'buildings' | 'hubs'
> {
  return {
    startingRoomId: 'docking-concourse',
    districts: [
      {
        id: 'orbital-ring',
        name: 'Outer Docking Ring',
        architecturePrompt:
          'Riveted alloy bulkheads, pressurized glass walkways, and amber hazard beacons',
        moodPrompt: 'Quiet night shift aboard a weathered frontier relay station',
        safety: 'safe',
        tags: ['outpost', 'hub'],
      },
    ],
    rooms: [
      {
        id: 'docking-concourse',
        name: 'Docking Concourse',
        scaleKind: 'street',
        districtId: 'orbital-ring',
        graphRect: { gridX: 12, gridY: 2, gridWidth: 18, gridHeight: 10 },
        povOpeningClause:
          'First-person POV standing on grated steel deck plates inside the frontier docking concourse',
        architectureAndMaterials:
          'Brushed alloy ribs and weathered ceramic bulkhead panels arch above cargo pallets, sodium corridor lamps, and a reinforced viewport looking onto distant stars.',
        ambient: {
          timeOfDay: 'night',
          lightingPrompt:
            'warm amber sodium bay lamps contrasting cool cyan deck strips across worn steel grating',
          weatherPrompt: 'Thin chilled vapor curling softly from overhead thermal vents',
          foleyAudioCues: [
            'boot steps clanking lightly on steel deck grating',
            'low steady hum of station ventilation fans',
            'distant pneumatic hiss from a cargo pressure valve',
          ],
        },
        landmarks: [
          {
            id: 'cargo-beacon',
            name: 'Docking Beacon Pylon',
            visualPrompt:
              'a weathered alloy cargo beacon pylon pulsing softly with amber guidance lights at the concourse center',
            distanceHint: 'midground',
          },
        ],
        occupants: [
          {
            id: 'deck-quartermaster',
            name: 'Quartermaster Solis',
            role: 'npc',
            appearancePrompt:
              'a calm station quartermaster in a patched slate flight jacket carrying a rugged inspection slate',
            waitForTrigger: true,
            greetingDialogue:
              'Cargo lock three is sealed for the night. Check the hydroponics bay or the comms relay if you need supplies.',
            engineEntityId: 'deck-quartermaster',
          },
        ],
        interactables: [
          {
            id: 'concourse-beacon-switch',
            name: 'Beacon Relay Lever',
            visualPrompt: 'a heavy ceramic-handled guidance lever bolted to the beacon pylon',
            distanceHint: 'far',
            actionKey: 'KeyE',
            actionLabel: 'Cycle Docking Beacon',
            inspectText:
              'The guidance switch plate is etched with orbital approach codes; a log strip shows the last shuttle cleared lock three before dusk.',
            setsFlag: 'inspected_concourse_beacon',
            iconKind: 'lore',
            impulsePrompt:
              'The amber guidance lamps along the docking pylon brighten in sequence, washing the grated deck in warm orange light',
          },
        ],
        neural: {
          causalRules: [
            {
              id: 'rule-beacon',
              triggerSubject: 'the weathered alloy docking beacon pylon',
              effectDescription:
                'the amber guidance lights pulse brighter across the steel deck plates with a soft relay click',
              spawnFarFromPlayer: true,
              enabled: true,
            },
          ],
          negativePromptHints: [...DEFAULT_NEGATIVE_PROMPT_HINTS],
        },
      },
      {
        id: 'hydroponics-bay',
        name: 'Hydroponics Bay',
        scaleKind: 'interior-room',
        districtId: 'orbital-ring',
        graphRect: { gridX: 2, gridY: 16, gridWidth: 16, gridHeight: 10 },
        povOpeningClause:
          'First-person POV standing just inside the curved pressurized threshold of the station hydroponics bay',
        architectureAndMaterials:
          'Curved matte-white ceramic ribs frame tiered ceramic planters overflowing with ferns and citrus saplings beneath suspended warm spectrum lamps.',
        ambient: {
          timeOfDay: 'day',
          lightingPrompt:
            'soft rose-amber grow lamps mingling with cool mist and verdant green leaf shadows',
          foleyAudioCues: [
            'gentle water trickling through ceramic irrigation troughs',
            'soft rubber-soled footsteps on damp deck tiles',
            'quiet misting sprayers hissing over broad leaves',
          ],
        },
        landmarks: [
          {
            id: 'central-planter-well',
            name: 'Central Nursery Well',
            visualPrompt:
              'a circular tiled nursery basin supporting a gnarled dwarf citrus tree beneath warm glass lamps',
            distanceHint: 'far',
          },
        ],
        occupants: [
          {
            id: 'botanist-chen',
            name: 'Botanist Lin',
            role: 'merchant',
            appearancePrompt:
              'an attentive outpost botanist in a canvas utility vest trimming citrus shoots beside a ceramic tray',
            waitForTrigger: true,
            greetingDialogue:
              'Fresh tea leaf and dry rations are ready. The relay technician left a spare conduit cell on the upper bench.',
            engineEntityId: 'botanist-chen',
          },
        ],
        interactables: [
          {
            id: 'mister-valve',
            name: 'Irrigation Valve Wheel',
            visualPrompt: 'a painted brass irrigation wheel mounted along the central nursery basin',
            distanceHint: 'far',
            actionKey: 'KeyE',
            actionLabel: 'Open Misting Valve',
            inspectText:
              'Cool condensation beads along the brass valve rim; a brass maintenance tag notes mineral-rich condensate drawn from Ring Four.',
            setsFlag: 'inspected_mister_valve',
            iconKind: 'lore',
            impulsePrompt:
              'Fine silver mist rises across the citrus leaves, catching warm amber beams from the overhead grow lamps',
          },
        ],
        neural: {
          causalRules: [
            {
              id: 'rule-hydroponics',
              triggerSubject: 'the circular tiled nursery basin',
              effectDescription:
                'fine irrigation mist drifts gently upward through the warm grow-lamp beams',
              spawnFarFromPlayer: true,
              enabled: true,
            },
          ],
          negativePromptHints: [...DEFAULT_NEGATIVE_PROMPT_HINTS],
        },
      },
      {
        id: 'comms-relay',
        name: 'Comms Relay Room',
        scaleKind: 'interior-room',
        districtId: 'orbital-ring',
        graphRect: { gridX: 22, gridY: 16, gridWidth: 16, gridHeight: 10 },
        povOpeningClause:
          'First-person POV standing inside a quiet orbital communications relay room',
        architectureAndMaterials:
          'Ribbed acoustic wall panels and dark slate equipment racks surround a central brass-and-ceramic antenna gimbal beneath a tall armored skylight.',
        ambient: {
          timeOfDay: 'night',
          lightingPrompt:
            'focused cyan indicator glow and warm tungsten desk lamps gleaming across brushed alloy cabinets',
          foleyAudioCues: [
            'soft mechanical clicking of ceramic relay switches',
            'low quiet cooling fan airflow inside tall racks',
            'gentle boot steps on insulated rubber flooring',
          ],
        },
        landmarks: [
          {
            id: 'signal-gimbal',
            name: 'Deep-Space Gimbal Core',
            visualPrompt:
              'a suspended brass-and-ceramic directional antenna gimbal rotating slowly under the armored dome',
            distanceHint: 'far',
          },
        ],
        occupants: [],
        interactables: [
          {
            id: 'gimbal-align-switch',
            name: 'Antenna Alignment Lever',
            visualPrompt: 'a heavy matte-black toggle handle set beside the gimbal pedestal',
            distanceHint: 'far',
            actionKey: 'KeyE',
            actionLabel: 'Align Dish Gimbal',
            inspectText:
              'The relay dial locks onto an outer-rim distress repeater; faint carrier tones pulse on the ceramic calibration scale.',
            setsFlag: 'inspected_gimbal_switch',
            iconKind: 'lore',
            impulsePrompt:
              'The brass-and-ceramic antenna gimbal turns smoothly into alignment as cool cyan reflections sweep the acoustic panels',
          },
        ],
        neural: {
          causalRules: [
            {
              id: 'rule-gimbal',
              triggerSubject: 'the directional antenna gimbal',
              effectDescription:
                'the gimbal rings rotate smoothly into focus with a soft resonant hum',
              spawnFarFromPlayer: true,
              enabled: true,
            },
          ],
          negativePromptHints: [...DEFAULT_NEGATIVE_PROMPT_HINTS],
        },
      },
    ],
    exits: [
      {
        id: 'docking-concourse--hydroponics-bay',
        fromRoomId: 'docking-concourse',
        toRoomId: 'hydroponics-bay',
        bidirectional: true,
        kind: 'door',
        visualPortalPrompt:
          'a curved pressurized hatchway framed by warm green foliage glowing through reinforced glass',
        transitionLabel: 'Enter Hydroponics Bay',
        transitionNarration:
          'The pressure seal cycles open, releasing warm humid air scented with citrus leaf and damp soil.',
      },
      {
        id: 'docking-concourse--comms-relay',
        fromRoomId: 'docking-concourse',
        toRoomId: 'comms-relay',
        bidirectional: true,
        kind: 'door',
        visualPortalPrompt:
          'a ribbed steel bulkhead door beneath a steady cyan corridor beacon',
        transitionLabel: 'Enter Comms Relay Room',
        transitionNarration:
          'The insulated hatch slides clear, revealing the quiet hush of the relay racks.',
      },
    ],
    buildings: [
      {
        id: 'bldg-hydroponics-bay',
        name: 'Hydroponics Bay',
        exteriorRoomId: 'docking-concourse',
        interiorRoomId: 'hydroponics-bay',
        entryExitId: 'docking-concourse--hydroponics-bay',
        facadeVisualPrompt:
          'the ribbed ceramic bulkhead facade of the Hydroponics Bay with warm glowing glass portholes',
      },
      {
        id: 'bldg-comms-relay',
        name: 'Comms Relay Room',
        exteriorRoomId: 'docking-concourse',
        interiorRoomId: 'comms-relay',
        entryExitId: 'docking-concourse--comms-relay',
        facadeVisualPrompt:
          'the armored slate facade of the Comms Relay Room topped by bundled conduit pipes',
      },
    ],
    hubs: [
      {
        id: 'hub-concourse',
        name: `${projectName} Concourse`,
        roomId: 'docking-concourse',
        services: ['resupply', 'comms', 'transit'],
      },
    ],
  };
}

function buildNoirDistrictTemplateBody(projectName: string): Pick<
  WalkWorldProject,
  'startingRoomId' | 'districts' | 'rooms' | 'exits' | 'buildings' | 'hubs'
> {
  return {
    startingRoomId: 'rainline-alley',
    districts: [
      {
        id: 'midtown-ward',
        name: 'Rainline Ward',
        architecturePrompt:
          'Dark brick tenements, cast-iron fire escapes, and wet asphalt reflecting warm streetlamps',
        moodPrompt: 'Late-night drizzle settling over a quiet detective quarter',
        safety: 'tense',
        tags: ['noir', 'hub'],
      },
    ],
    rooms: [
      {
        id: 'rainline-alley',
        name: 'Rainline Street',
        scaleKind: 'street',
        districtId: 'midtown-ward',
        graphRect: { gridX: 12, gridY: 2, gridWidth: 18, gridHeight: 10 },
        povOpeningClause:
          'First-person POV standing on rain-slick dark pavement along a quiet midnight street',
        architectureAndMaterials:
          'Soaked brick facades, iron fire escapes, and shuttered storefront awnings line a narrow city block lit by glowing tungsten streetlamps.',
        ambient: {
          timeOfDay: 'night',
          lightingPrompt:
            'warm tungsten streetlamp pools reflecting sharply across wet dark asphalt and drifting mist',
          weatherPrompt: 'Steady midnight drizzle tapping softly across tin awnings',
          foleyAudioCues: [
            'steady rainfall tapping on wet pavement and tin awnings',
            'leather shoe footsteps splashing softly in shallow puddles',
            'distant low rumble of a late night streetcar',
          ],
        },
        landmarks: [
          {
            id: 'corner-lamp-post',
            name: 'Cast-Iron Corner Lamp',
            visualPrompt:
              'a tall fluted cast-iron streetlamp casting a warm amber halo through drifting rain',
            distanceHint: 'midground',
          },
        ],
        occupants: [
          {
            id: 'newsstand-keeper',
            name: 'Lou at the Corner Stand',
            role: 'npc',
            appearancePrompt:
              'a sharp-eyed night watchman in a dark wool coat standing beside a shuttered wooden kiosk',
            waitForTrigger: true,
            greetingDialogue:
              'Rough night out here. The precinct office upstairs still has a desk lamp burning, and the diner coffee is fresh.',
            engineEntityId: 'newsstand-keeper',
          },
        ],
        interactables: [
          {
            id: 'street-callbox',
            name: 'Iron Police Callbox',
            visualPrompt: 'a weathered dark-blue iron callbox bolted to the brick corner pillar',
            distanceHint: 'far',
            actionKey: 'KeyE',
            actionLabel: 'Check Callbox Lamp',
            inspectText:
              'Rainwater beads on the iron callbox door; tucked inside the bezel is a penciled dockside slip timestamped 11:40 PM.',
            setsFlag: 'inspected_street_callbox',
            iconKind: 'lore',
            impulsePrompt:
              'The small frosted glass lamp atop the iron callbox flickers to life, casting warm ripples across the wet brick',
          },
        ],
        neural: {
          causalRules: [
            {
              id: 'rule-callbox',
              triggerSubject: 'the cast-iron streetlamp near the brick corner',
              effectDescription:
                'its warm tungsten halo brightens softly through the falling rain',
              spawnFarFromPlayer: true,
              enabled: true,
            },
          ],
          negativePromptHints: [...DEFAULT_NEGATIVE_PROMPT_HINTS],
        },
      },
      {
        id: 'precinct-office',
        name: 'Detective Office',
        scaleKind: 'interior-room',
        districtId: 'midtown-ward',
        graphRect: { gridX: 2, gridY: 16, gridWidth: 16, gridHeight: 10 },
        povOpeningClause:
          'First-person POV standing just inside the frosted-glass door of a dimly lit detective office',
        architectureAndMaterials:
          'Wood-paneled wainscoting, slatted venetian blinds, and steel filing cabinets frame a heavy mahogany desk beneath a green-glass banker lamp.',
        ambient: {
          timeOfDay: 'night',
          lightingPrompt:
            'sliced amber streetlamp beams through venetian blinds meeting a focused emerald banker lamp',
          foleyAudioCues: [
            'rain drumming steadily against tall frosted office windows',
            'slow wooden creak of ceiling fan blades turning overhead',
            'quiet footsteps across worn herringbone parquet floors',
          ],
        },
        landmarks: [
          {
            id: 'case-desk',
            name: 'Mahogany Case Desk',
            visualPrompt:
              'a scarred mahogany desk stacked with twine-bound case folders beneath a glowing green banker lamp',
            distanceHint: 'far',
          },
        ],
        occupants: [],
        interactables: [
          {
            id: 'venetian-blind-cord',
            name: 'Venetian Blind Cord',
            visualPrompt: 'a braided cotton cord hanging beside the rain-streaked office window',
            distanceHint: 'far',
            actionKey: 'KeyE',
            actionLabel: 'Tilt Blinds',
            inspectText:
              'Parting the wooden slats reveals the reflection of Pier Nine across the wet roofs and a smudged initial pressed into the sill dust.',
            setsFlag: 'inspected_blind_cord',
            iconKind: 'lore',
            impulsePrompt:
              'The wooden venetian blinds tilt smoothly, sweeping bright diagonal bands of streetlamp glow across the mahogany desk',
          },
        ],
        neural: {
          causalRules: [
            {
              id: 'rule-office-lamp',
              triggerSubject: 'the mahogany case desk',
              effectDescription:
                'the green banker lamp glows warmer, highlighting rain-streaked shadows on the blinds',
              spawnFarFromPlayer: true,
              enabled: true,
            },
          ],
          negativePromptHints: [...DEFAULT_NEGATIVE_PROMPT_HINTS],
        },
      },
      {
        id: 'late-night-diner',
        name: 'Late-Night Diner',
        scaleKind: 'interior-room',
        districtId: 'midtown-ward',
        graphRect: { gridX: 22, gridY: 16, gridWidth: 16, gridHeight: 10 },
        povOpeningClause:
          'First-person POV standing inside a warm chrome-and-tile late-night corner diner',
        architectureAndMaterials:
          'Checkered linoleum tiles, curved chrome counter stools, and fogged plate-glass windows enclose a cozy row of leather booths and gleaming coffee urns.',
        ambient: {
          timeOfDay: 'night',
          lightingPrompt:
            'warm amber pendant lamps reflecting softly across polished chrome counters and steamy glass',
          foleyAudioCues: [
            'gentle percolating hiss of chrome coffee urns',
            'ceramic mugs clinking softly on the laminate counter',
            'muffled rainfall pattering against fogged plate glass',
          ],
        },
        landmarks: [
          {
            id: 'coffee-counter',
            name: 'Chrome Coffee Counter',
            visualPrompt:
              'a long polished chrome diner counter topped with steaming glass coffee carafes and ceramic mugs',
            distanceHint: 'far',
          },
        ],
        occupants: [
          {
            id: 'diner-cook',
            name: 'Nora Behind the Counter',
            role: 'merchant',
            appearancePrompt:
              'a steady night-shift diner proprietor in a crisp apron wiping down the chrome counter',
            waitForTrigger: true,
            greetingDialogue:
              'Take a booth and dry off. Nobody crosses Rainline Street after midnight without a story.',
            engineEntityId: 'diner-cook',
          },
        ],
        interactables: [
          {
            id: 'coffee-urn-tap',
            name: 'Chrome Coffee Urn',
            visualPrompt: 'a gleaming twin-spout chrome coffee urn steaming softly on the back bar',
            distanceHint: 'far',
            actionKey: 'KeyE',
            actionLabel: 'Pour Hot Coffee',
            inspectText:
              'A fresh pot hisses behind the counter beside a matchbook stamped with the Rainline Pier emblem.',
            setsFlag: 'inspected_coffee_urn',
            iconKind: 'lore',
            impulsePrompt:
              'Warm curls of white steam billow upward from the chrome urn, catching the golden glow of the diner pendants',
          },
        ],
        neural: {
          causalRules: [
            {
              id: 'rule-diner-steam',
              triggerSubject: 'the long polished chrome diner counter',
              effectDescription:
                'warm fragrant steam rises gently from the glass coffee carafes under the pendant lamps',
              spawnFarFromPlayer: true,
              enabled: true,
            },
          ],
          negativePromptHints: [...DEFAULT_NEGATIVE_PROMPT_HINTS],
        },
      },
    ],
    exits: [
      {
        id: 'rainline-alley--precinct-office',
        fromRoomId: 'rainline-alley',
        toRoomId: 'precinct-office',
        bidirectional: true,
        kind: 'door',
        visualPortalPrompt:
          'a recessed dark-wood office entry beneath a glowing frosted transom window',
        transitionLabel: 'Enter Detective Office',
        transitionNarration:
          'You shake rain from your coat and step inside the hushed wood-paneled office.',
      },
      {
        id: 'rainline-alley--late-night-diner',
        fromRoomId: 'rainline-alley',
        toRoomId: 'late-night-diner',
        bidirectional: true,
        kind: 'door',
        visualPortalPrompt:
          'a warm amber-lit diner doorway framed by fogged plate-glass windows',
        transitionLabel: 'Enter Late-Night Diner',
        transitionNarration:
          'A small brass door chime clicks softly as warm coffee steam greets you from the counter.',
      },
    ],
    buildings: [
      {
        id: 'bldg-precinct-office',
        name: 'Detective Office',
        exteriorRoomId: 'rainline-alley',
        interiorRoomId: 'precinct-office',
        entryExitId: 'rainline-alley--precinct-office',
        facadeVisualPrompt:
          'the weathered brownstone facade of the Detective Office with glowing slatted blinds upstairs',
      },
      {
        id: 'bldg-late-night-diner',
        name: 'Late-Night Diner',
        exteriorRoomId: 'rainline-alley',
        interiorRoomId: 'late-night-diner',
        entryExitId: 'rainline-alley--late-night-diner',
        facadeVisualPrompt:
          'the curved stainless-and-brick corner facade of the Late-Night Diner glowing warmly into the rain',
      },
    ],
    hubs: [
      {
        id: 'hub-rainline',
        name: `${projectName} Corner`,
        roomId: 'rainline-alley',
        services: ['leads', 'coffee', 'shelter'],
      },
    ],
  };
}

function buildDesertFrontierTemplateBody(projectName: string): Pick<
  WalkWorldProject,
  'startingRoomId' | 'districts' | 'rooms' | 'exits' | 'buildings' | 'hubs'
> {
  return {
    startingRoomId: 'sunwell-plaza',
    districts: [
      {
        id: 'oasis-court',
        name: 'Sunwell Oasis',
        architecturePrompt:
          'Lime-washed adobe walls, carved sandstone arches, and woven indigo shade canopies',
        moodPrompt: 'Warm late-afternoon stillness over a desert caravan crossroads',
        safety: 'safe',
        tags: ['desert', 'hub'],
      },
    ],
    rooms: [
      {
        id: 'sunwell-plaza',
        name: 'Sunwell Plaza',
        scaleKind: 'courtyard',
        districtId: 'oasis-court',
        graphRect: { gridX: 12, gridY: 2, gridWidth: 18, gridHeight: 10 },
        povOpeningClause:
          'First-person POV standing on sun-warmed sandstone flagstones inside a desert oasis plaza',
        architectureAndMaterials:
          'Thick ochre plaster walls, carved limestone colonnades, and billowing indigo cloth canopies shade a broad courtyard centered around a terraced stone water basin.',
        ambient: {
          timeOfDay: 'day',
          lightingPrompt:
            'luminous late-afternoon desert sunlight slicing through woven shade canopies onto warm terracotta and plaster',
          weatherPrompt: 'Dry warm breeze lifting faint golden dust motes across the sunlit arches',
          foleyAudioCues: [
            'sandal footsteps crunching softly on dusty sandstone flagstones',
            'clear cool water spilling across terraced stone well steps',
            'warm desert breeze snapping woven canvas shade awnings',
          ],
        },
        landmarks: [
          {
            id: 'terraced-sunwell',
            name: 'Terraced Sunwell Basin',
            visualPrompt:
              'a carved sandstone cistern basin inlaid with faded verdigris ceramic tiles at the center of the courtyard',
            distanceHint: 'midground',
          },
        ],
        occupants: [
          {
            id: 'caravan-guide',
            name: 'Guide Tariq',
            role: 'npc',
            appearancePrompt:
              'a weathered desert caravan guide in layered linen robes and an indigo headscarf resting near the shade pillars',
            waitForTrigger: true,
            greetingDialogue:
              'Peace on the road, traveler. Cool water awaits inside the caravanserai hall, and the cistern workshop stays shaded till sundown.',
            engineEntityId: 'caravan-guide',
          },
        ],
        interactables: [
          {
            id: 'plaza-wind-chimes',
            name: 'Hammered Copper Chimes',
            visualPrompt: 'a cluster of hammered copper wind chimes hung along the sandstone arcade',
            distanceHint: 'far',
            actionKey: 'KeyE',
            actionLabel: 'Ring Copper Chimes',
            inspectText:
              'Each hammered copper tube is stamped with caravan waypoints marking the high salt pass and the cistern rest stops.',
            setsFlag: 'inspected_plaza_chimes',
            iconKind: 'lore',
            impulsePrompt:
              'The hammered copper chimes sway gently in the sunlit breeze, flashing warm bronze highlights across the plastered arcade',
          },
        ],
        neural: {
          causalRules: [
            {
              id: 'rule-sunwell',
              triggerSubject: 'the carved sandstone cistern basin',
              effectDescription:
                'clear water ripples brightly across the verdigris tiles as golden dust drifts through the sunbeams',
              spawnFarFromPlayer: true,
              enabled: true,
            },
          ],
          negativePromptHints: [...DEFAULT_NEGATIVE_PROMPT_HINTS],
        },
      },
      {
        id: 'caravanserai-hall',
        name: 'Caravanserai Hall',
        scaleKind: 'interior-room',
        districtId: 'oasis-court',
        graphRect: { gridX: 2, gridY: 16, gridWidth: 16, gridHeight: 10 },
        povOpeningClause:
          'First-person POV standing beneath a cool vaulted lime-plaster archway inside the caravanserai hall',
        architectureAndMaterials:
          'Domed plaster vaults, woven crimson kilim rugs, and carved cedar screens frame low brass tea tables bathed in soft amber shafts from high clerestory openings.',
        ambient: {
          timeOfDay: 'dusk',
          lightingPrompt:
            'golden dust-filled shafts from high arched clerestories meeting pierced brass hanging lanterns',
          foleyAudioCues: [
            'soft footsteps muffled across woven wool carpets',
            'quiet pour of spiced tea into hammered brass cups',
            'distant wind hushed behind thick earthen walls',
          ],
        },
        landmarks: [
          {
            id: 'brass-tea-brazier',
            name: 'Pierced Brass Tea Brazier',
            visualPrompt:
              'a wide hammered brass tea brazier surrounded by woven floor cushions beneath a painted plaster dome',
            distanceHint: 'far',
          },
        ],
        occupants: [
          {
            id: 'host-amina',
            name: 'Amina the Caravanserai Keeper',
            role: 'merchant',
            appearancePrompt:
              'a poised caravanserai keeper in ochre and indigo woven textiles pouring tea beside a carved cedar counter',
            waitForTrigger: true,
            greetingDialogue:
              'Rest out of the sun. The water engineer in the cistern workshop keeps spare bronze seals for long crossings.',
            engineEntityId: 'host-amina',
          },
        ],
        interactables: [
          {
            id: 'hanging-brass-lantern',
            name: 'Pierced Brass Lantern',
            visualPrompt: 'a large pierced-brass lantern suspended over the tea brazier',
            distanceHint: 'far',
            actionKey: 'KeyE',
            actionLabel: 'Kindle Hanging Lantern',
            inspectText:
              'The pierced brass filigree casts constellation arcs used by night caravans crossing the southern dunes.',
            setsFlag: 'inspected_brass_lantern',
            iconKind: 'lore',
            impulsePrompt:
              'Warm star-shaped patterns of amber light bloom outward across the vaulted plaster dome from the pierced brass lantern',
          },
        ],
        neural: {
          causalRules: [
            {
              id: 'rule-caravanserai',
              triggerSubject: 'the wide hammered brass tea brazier',
              effectDescription:
                'fragrant steam curls upward through the golden shafts of light beneath the plaster dome',
              spawnFarFromPlayer: true,
              enabled: true,
            },
          ],
          negativePromptHints: [...DEFAULT_NEGATIVE_PROMPT_HINTS],
        },
      },
      {
        id: 'cistern-workshop',
        name: 'Cistern Workshop',
        scaleKind: 'interior-room',
        districtId: 'oasis-court',
        graphRect: { gridX: 22, gridY: 16, gridWidth: 16, gridHeight: 10 },
        povOpeningClause:
          'First-person POV standing inside a cool stone cistern workshop beside recessed water channels',
        architectureAndMaterials:
          'Dressed limestone arches, terracotta aqueduct conduits, and timber drafting benches surround a narrow stone channel carrying clear spring water.',
        ambient: {
          timeOfDay: 'day',
          lightingPrompt:
            'cool reflected turquoise light bouncing off the stone water channel onto warm limestone vaults',
          foleyAudioCues: [
            'clear spring water murmuring steadily along carved stone channels',
            'quiet footsteps echoing softly off cool limestone arches',
            'gentle bronze valve creak against weathered timber',
          ],
        },
        landmarks: [
          {
            id: 'bronze-sluice-wheel',
            name: 'Bronze Sluice Wheel',
            visualPrompt:
              'a spoked bronze waterwheel and geared limestone sluice gate straddling the far spring channel',
            distanceHint: 'far',
          },
        ],
        occupants: [],
        interactables: [
          {
            id: 'sluice-lever',
            name: 'Sluice Gate Lever',
            visualPrompt: 'a timber-and-bronze sluice lever anchored beside the limestone channel',
            distanceHint: 'far',
            actionKey: 'KeyE',
            actionLabel: 'Turn Sluice Wheel',
            inspectText:
              'Chiseled tally marks beside the bronze lever track the seasonal spring level feeding Sunwell Oasis.',
            setsFlag: 'inspected_sluice_lever',
            iconKind: 'lore',
            impulsePrompt:
              'The spoked bronze waterwheel turns smoothly, sending shimmering turquoise ripples along the limestone vault',
          },
        ],
        neural: {
          causalRules: [
            {
              id: 'rule-sluice',
              triggerSubject: 'the spoked bronze waterwheel',
              effectDescription:
                'its bronze paddles turn slowly, casting dancing turquoise reflections onto the stone arches',
              spawnFarFromPlayer: true,
              enabled: true,
            },
          ],
          negativePromptHints: [...DEFAULT_NEGATIVE_PROMPT_HINTS],
        },
      },
    ],
    exits: [
      {
        id: 'sunwell-plaza--caravanserai-hall',
        fromRoomId: 'sunwell-plaza',
        toRoomId: 'caravanserai-hall',
        bidirectional: true,
        kind: 'archway',
        visualPortalPrompt:
          'a deep carved cedar-and-plaster archway draped with indigo woven curtains',
        transitionLabel: 'Enter Caravanserai Hall',
        transitionNarration:
          'You part the heavy indigo drapes and step out of the glare into cool cedar-scented shade.',
      },
      {
        id: 'sunwell-plaza--cistern-workshop',
        fromRoomId: 'sunwell-plaza',
        toRoomId: 'cistern-workshop',
        bidirectional: true,
        kind: 'door',
        visualPortalPrompt:
          'a recessed limestone workshop archway set beneath terracotta water spouts',
        transitionLabel: 'Enter Cistern Workshop',
        transitionNarration:
          'Cool air rises from the underground stone channels as you step beneath the limestone vault.',
      },
    ],
    buildings: [
      {
        id: 'bldg-caravanserai-hall',
        name: 'Caravanserai Hall',
        exteriorRoomId: 'sunwell-plaza',
        interiorRoomId: 'caravanserai-hall',
        entryExitId: 'sunwell-plaza--caravanserai-hall',
        facadeVisualPrompt:
          'the lime-washed domed facade of the Caravanserai Hall with deep shaded sandstone arches',
      },
      {
        id: 'bldg-cistern-workshop',
        name: 'Cistern Workshop',
        exteriorRoomId: 'sunwell-plaza',
        interiorRoomId: 'cistern-workshop',
        entryExitId: 'sunwell-plaza--cistern-workshop',
        facadeVisualPrompt:
          'the low dressed-limestone facade of the Cistern Workshop framed by terracotta conduits',
      },
    ],
    hubs: [
      {
        id: 'hub-sunwell',
        name: `${projectName} Plaza`,
        roomId: 'sunwell-plaza',
        services: ['shelter', 'provisions', 'water'],
      },
    ],
  };
}

function buildGothicCloisterTemplateBody(projectName: string): Pick<
  WalkWorldProject,
  'startingRoomId' | 'districts' | 'rooms' | 'exits' | 'buildings' | 'hubs'
> {
  return {
    startingRoomId: 'cloister-square',
    districts: [
      {
        id: 'cloister-quarter',
        name: 'Old Cloister Quarter',
        architecturePrompt:
          'Weathered limestone arches, pointed gables, damp flagstones, and wrought-iron sconces',
        moodPrompt: 'Moonlit dusk settling over an austere nocturnal stone parish',
        safety: 'tense',
        tags: ['gothic', 'hub'],
      },
    ],
    rooms: [
      {
        id: 'cloister-square',
        name: 'Cloister Square',
        scaleKind: 'courtyard',
        districtId: 'cloister-quarter',
        graphRect: { gridX: 12, gridY: 2, gridWidth: 18, gridHeight: 10 },
        povOpeningClause:
          'First-person POV standing on moonlit flagstones inside a weathered gothic cloister square at night',
        architectureAndMaterials:
          'Pointed limestone arcades, ivy-draped buttresses, and wrought-iron lantern brackets frame a quiet stone courtyard beneath a vaulted belfry.',
        ambient: {
          timeOfDay: 'night',
          lightingPrompt:
            'cool silver moonlight across damp limestone flagstones meeting warm amber tallow lantern pools',
          weatherPrompt: 'Low nocturnal mist threading softly between weathered stone buttresses',
          foleyAudioCues: [
            'measured footsteps echoing across damp limestone cobbles',
            'distant iron bell resonance drifting over the cloister',
            'night breeze rustling ivy along weathered masonry',
          ],
        },
        landmarks: [
          {
            id: 'weathered-font',
            name: 'Carved Stone Font',
            visualPrompt:
              'a mossy octagonal limestone basin etched with worn liturgical reliefs at the center of the courtyard',
            distanceHint: 'midground',
          },
        ],
        occupants: [
          {
            id: 'sexton-alder',
            name: 'Sexton Alder',
            role: 'npc',
            appearancePrompt:
              'a stooped parish sexton in a heavy charcoal wool cloak holding a ring of blackened iron keys',
            waitForTrigger: true,
            greetingDialogue:
              'Keep your lantern steady, traveler. The belfry chapel candles still burn, and the scriptorium keeper stays late over the ledgers.',
            engineEntityId: 'sexton-alder',
          },
        ],
        interactables: [
          {
            id: 'cloister-cresset',
            name: 'Wrought-Iron Cresset',
            visualPrompt: 'a hammered iron tallow cresset mounted beside the carved stone font',
            distanceHint: 'far',
            actionKey: 'KeyE',
            actionLabel: 'Lift Cloister Lantern',
            inspectText:
              'Soot-darkened iron bands clasp the parish crest of three hooded bells; fresh wax drips show the watch passed minutes ago.',
            setsFlag: 'inspected_cloister_cresset',
            iconKind: 'lore',
            impulsePrompt:
              'The wrought-iron cresset flares warmly, throwing amber shadows across the moonlit limestone arches',
          },
        ],
        neural: {
          causalRules: [
            {
              id: 'rule-cloister-cresset',
              triggerSubject: 'the wrought-iron cresset beside the carved stone font',
              effectDescription:
                'its warm tallow flame steadies and brightens against the cool silver mist',
              spawnFarFromPlayer: true,
              enabled: true,
            },
          ],
          negativePromptHints: [...DEFAULT_NEGATIVE_PROMPT_HINTS],
        },
      },
      {
        id: 'belfry-chapel',
        name: 'Belfry Chapel',
        scaleKind: 'interior-room',
        districtId: 'cloister-quarter',
        graphRect: { gridX: 2, gridY: 16, gridWidth: 16, gridHeight: 10 },
        povOpeningClause:
          'First-person POV standing inside a quiet vaulted gothic belfry chapel lit by tiered beeswax candles',
        architectureAndMaterials:
          'Ribbed limestone vaults, scarred oak pews, and narrow lancet windows frame a wrought-iron chandelier and braided bell ropes.',
        ambient: {
          timeOfDay: 'night',
          lightingPrompt:
            'warm amber candlelight pooling around dark oak pews beneath silver lancet moonbeams',
          foleyAudioCues: [
            'soft footsteps echoing off cold flagstone aisles',
            'quiet crackle of beeswax candles in iron stands',
            'faint hemp creak of bell ropes swaying overhead',
          ],
        },
        landmarks: [
          {
            id: 'chapel-chancel-altar',
            name: 'Limestone Chancel Altar',
            visualPrompt:
              'a weathered limestone altar draped in charcoal linen beneath iron candelabra',
            distanceHint: 'far',
          },
        ],
        occupants: [
          {
            id: 'cantor-vesper',
            name: 'Cantor Vesper',
            role: 'merchant',
            appearancePrompt:
              'a solemn gothic archivist and chandler in dark layered robes tending tallow tapers beside the chancel',
            waitForTrigger: true,
            greetingDialogue:
              'Quiet in the nave tonight. The bell rope holds an old inscription if you care to look closer.',
            engineEntityId: 'cantor-vesper',
          },
        ],
        interactables: [
          {
            id: 'belfry-bell-rope',
            name: 'Braided Bell Rope',
            visualPrompt: 'a thick hemp bell rope hanging beside a carved stone pillar',
            distanceHint: 'far',
            actionKey: 'KeyE',
            actionLabel: 'Inspect Bell Rope',
            inspectText:
              'Woven brass thread marks the vigil pull; a Latin date carved into the stone boss beneath reads MDCCXLI.',
            setsFlag: 'inspected_belfry_bell_rope',
            iconKind: 'lore',
            impulsePrompt:
              'A deep muted bronze resonance vibrates down from the high belfry as candle flames tremble',
          },
        ],
        neural: {
          causalRules: [
            {
              id: 'rule-belfry-candles',
              triggerSubject: 'the iron candelabra along the limestone chancel altar',
              effectDescription:
                'the tiered beeswax flames rise together, warming the vaulted stone ribs',
              spawnFarFromPlayer: true,
              enabled: true,
            },
          ],
          negativePromptHints: [...DEFAULT_NEGATIVE_PROMPT_HINTS],
        },
      },
      {
        id: 'ossuary-scriptorium',
        name: 'Ossuary Scriptorium',
        scaleKind: 'interior-room',
        districtId: 'cloister-quarter',
        graphRect: { gridX: 22, gridY: 16, gridWidth: 16, gridHeight: 10 },
        povOpeningClause:
          'First-person POV standing inside a vaulted gothic scriptorium lined with iron-bound ledgers',
        architectureAndMaterials:
          'Tall stone alcoves stacked with vellum folios, iron inkwells, and oak lectern desks stretch beneath low ribbed arches.',
        ambient: {
          timeOfDay: 'night',
          lightingPrompt:
            'focused amber tallow lamps gleaming across brass clasps and aged vellum pages',
          foleyAudioCues: [
            'dry rustle of parchment folios settling on oak lecterns',
            'quiet footsteps along worn slate floor slabs',
            'distant night wind murmuring through a high slit window',
          ],
        },
        landmarks: [
          {
            id: 'iron-codex-lectern',
            name: 'Iron-Clasped Lectern',
            visualPrompt:
              'a heavy carved oak lectern holding an open iron-bound parish chronicle beneath a hanging lamp',
            distanceHint: 'far',
          },
        ],
        occupants: [],
        interactables: [
          {
            id: 'parish-chronicle',
            name: 'Iron-Bound Parish Chronicle',
            visualPrompt: 'a thick vellum codex with oxidized brass clasps resting open on the lectern',
            distanceHint: 'far',
            actionKey: 'KeyE',
            actionLabel: 'Read Parish Chronicle',
            inspectText:
              'Faded iron-gall ink chronicles the founding of Ashen Cloister and notes a sealed undercroft beneath the north archway.',
            setsFlag: 'inspected_parish_chronicle',
            iconKind: 'lore',
            impulsePrompt:
              'The iron-bound pages settle open as warm lamp light picks out the gilded vermilion initials',
          },
        ],
        neural: {
          causalRules: [
            {
              id: 'rule-scriptorium-lamp',
              triggerSubject: 'the carved oak lectern holding the parish chronicle',
              effectDescription:
                'warm amber lamp light brightens across the open vellum pages and iron clasps',
              spawnFarFromPlayer: true,
              enabled: true,
            },
          ],
          negativePromptHints: [...DEFAULT_NEGATIVE_PROMPT_HINTS],
        },
      },
    ],
    exits: [
      {
        id: 'cloister-square--belfry-chapel',
        fromRoomId: 'cloister-square',
        toRoomId: 'belfry-chapel',
        bidirectional: true,
        kind: 'archway',
        visualPortalPrompt:
          'a pointed limestone chapel archway framed by iron-banded oak doors and glowing lancets',
        transitionLabel: 'Enter Belfry Chapel',
        transitionNarration:
          'Heavy iron hinges yield quietly as beeswax warmth and quiet stone echoes greet you inside the chapel.',
      },
      {
        id: 'cloister-square--ossuary-scriptorium',
        fromRoomId: 'cloister-square',
        toRoomId: 'ossuary-scriptorium',
        bidirectional: true,
        kind: 'door',
        visualPortalPrompt:
          'a recessed vaulted oak doorway beneath a carved limestone lintel and hanging lantern',
        transitionLabel: 'Enter Ossuary Scriptorium',
        transitionNarration:
          'You step down beneath the ribbed arch into the cool hush of vellum and iron-gall ink.',
      },
    ],
    buildings: [
      {
        id: 'bldg-belfry-chapel',
        name: 'Belfry Chapel',
        exteriorRoomId: 'cloister-square',
        interiorRoomId: 'belfry-chapel',
        entryExitId: 'cloister-square--belfry-chapel',
        facadeVisualPrompt:
          'the pointed limestone gable facade of the Belfry Chapel with amber rose glass',
      },
      {
        id: 'bldg-ossuary-scriptorium',
        name: 'Ossuary Scriptorium',
        exteriorRoomId: 'cloister-square',
        interiorRoomId: 'ossuary-scriptorium',
        entryExitId: 'cloister-square--ossuary-scriptorium',
        facadeVisualPrompt:
          'the low buttressed limestone facade of the Ossuary Scriptorium with iron lantern brackets',
      },
    ],
    hubs: [
      {
        id: 'hub-cloister',
        name: `${projectName} Square`,
        roomId: 'cloister-square',
        services: ['sanctuary', 'archives', 'candles'],
      },
    ],
  };
}

/**
 * Create a starter 3-room walkable town demonstrating street/courtyard <-> interior links ($0 offline).
 * Defaults to `'harbor-frontier'` when `templateId` is omitted so existing callers behave identically.
 */
export function createStarterTownProject(
  name?: string,
  genre?: string,
  templateId: StarterTownTemplateId = 'harbor-frontier',
): WalkWorldProject {
  const meta = getStarterTownTemplateMeta(templateId);
  const resolvedName = (name ?? '').trim() || meta.defaultProjectName;
  const resolvedGenre = (genre ?? '').trim() || meta.defaultGenre;
  const id = slugifyId(resolvedName, slugifyId(meta.defaultProjectName, 'harbor-crossing'));
  const preset = selectDefaultArtPreset(resolvedGenre);

  if (templateId === 'gothic-cloister') {
    return WalkWorldProjectSchema.parse({
      schemaVersion: '1.0.0',
      id,
      name: resolvedName,
      genre: resolvedGenre,
      tones: [...preset.tones],
      artPresetId: preset.id,
      artDirectionPrompt: preset.artDirectionPrompt,
      ...buildGothicCloisterTemplateBody(resolvedName),
    });
  }
  if (templateId === 'scifi-outpost') {
    return WalkWorldProjectSchema.parse({
      schemaVersion: '1.0.0',
      id,
      name: resolvedName,
      genre: resolvedGenre,
      tones: [...preset.tones],
      artPresetId: preset.id,
      artDirectionPrompt: preset.artDirectionPrompt,
      ...buildScifiOutpostTemplateBody(resolvedName),
    });
  }
  if (templateId === 'noir-district') {
    return WalkWorldProjectSchema.parse({
      schemaVersion: '1.0.0',
      id,
      name: resolvedName,
      genre: resolvedGenre,
      tones: [...preset.tones],
      artPresetId: preset.id,
      artDirectionPrompt: preset.artDirectionPrompt,
      ...buildNoirDistrictTemplateBody(resolvedName),
    });
  }
  if (templateId === 'desert-frontier') {
    return WalkWorldProjectSchema.parse({
      schemaVersion: '1.0.0',
      id,
      name: resolvedName,
      genre: resolvedGenre,
      tones: [...preset.tones],
      artPresetId: preset.id,
      artDirectionPrompt: preset.artDirectionPrompt,
      ...buildDesertFrontierTemplateBody(resolvedName),
    });
  }

  return WalkWorldProjectSchema.parse({
    schemaVersion: '1.0.0',
    id,
    name: resolvedName,
    genre: resolvedGenre,
    tones: [...preset.tones],
    artPresetId: preset.id,
    artDirectionPrompt: preset.artDirectionPrompt,
    startingRoomId: 'market-square',
    districts: [
      {
        id: 'old-quarter',
        name: 'Old Quarter',
        architecturePrompt: 'Cobblestone streets lined with timber-and-brick storefronts and hanging iron lanterns',
        moodPrompt: 'Dusk settling over a bustling coastal crossroads',
        safety: 'safe',
        tags: ['town', 'hub'],
      },
    ],
    rooms: [
      {
        id: 'market-square',
        name: 'Market Square',
        scaleKind: 'street',
        districtId: 'old-quarter',
        graphRect: { gridX: 12, gridY: 2, gridWidth: 18, gridHeight: 10 },
        povOpeningClause: 'First-person POV standing on rain-slick cobblestones in the town market square at dusk',
        architectureAndMaterials:
          'Weathered brick facades and timber awnings enclose an open stone plaza with empty wooden market stalls and a carved stone fountain.',
        ambient: {
          timeOfDay: 'dusk',
          lightingPrompt: 'amber twilight sky with warm hanging iron street lanterns reflecting in shallow puddles',
          weatherPrompt: 'Light coastal mist drifting gently between rooftops',
          foleyAudioCues: [
            'boot footsteps on damp cobblestone',
            'water trickling softly in the stone fountain',
            'distant wind rustling canvas stall awnings',
          ],
        },
        landmarks: [
          {
            id: 'stone-fountain',
            name: 'Stone Fountain',
            visualPrompt: 'a mossy carved stone basin fountain at the center of the square',
            distanceHint: 'midground',
          },
        ],
        occupants: [
          {
            id: 'watch-keeper',
            name: 'Lamppost Keeper',
            role: 'npc',
            appearancePrompt: 'a weathered town lamplighter in a waxed canvas coat carrying a long brass taper pole',
            waitForTrigger: true,
            greetingDialogue: 'Evening, traveler. The Anchor Inn still has a warm hearth if the fog rolls in.',
            engineEntityId: 'watch-keeper',
          },
        ],
        interactables: [
          {
            id: 'square-brazier',
            name: 'Iron Watch Brazier',
            visualPrompt: 'a hammered iron street brazier beside the fountain',
            distanceHint: 'far',
            actionKey: 'KeyE',
            actionLabel: 'Stoke Brazier',
            inspectText:
              'Salt-crusted coals glow inside the watch brazier; the harbor master stamps tide marks along its iron rim each dusk.',
            setsFlag: 'inspected_square_brazier',
            iconKind: 'lore',
            impulsePrompt: 'The iron watch brazier surges with bright orange embers, sending warm sparks upward into the mist',
          },
        ],
        neural: {
          causalRules: [
            {
              id: 'rule-fountain',
              triggerSubject: 'the iron street lanterns near the inn doorway',
              effectDescription: 'the warm lantern flames brighten against the cool twilight mist with a soft oil crackle',
              spawnFarFromPlayer: true,
              enabled: true,
            },
          ],
          negativePromptHints: [...DEFAULT_NEGATIVE_PROMPT_HINTS],
        },
      },
      {
        id: 'anchor-inn',
        name: 'The Anchor Inn',
        scaleKind: 'interior-room',
        districtId: 'old-quarter',
        graphRect: { gridX: 2, gridY: 16, gridWidth: 16, gridHeight: 10 },
        povOpeningClause: 'First-person POV standing just inside the heavy timber doorway of a cozy harbor inn',
        architectureAndMaterials:
          'Low blackened oak ceiling beams span rows of scarred wooden tables leading toward a wide brick fireplace and polished copper bar.',
        ambient: {
          timeOfDay: 'night',
          lightingPrompt: 'rich golden hearthfire and tallow candles casting soft shadows across dark oak panels',
          foleyAudioCues: [
            'crackling oak logs in the brick hearth',
            'boots creaking across worn plank floors',
            'muffled clinking of stoneware mugs',
          ],
        },
        landmarks: [
          {
            id: 'inn-hearth',
            name: 'Brick Hearth',
            visualPrompt: 'a broad stone-and-brick fireplace hung with a blackened iron kettle',
            distanceHint: 'far',
          },
        ],
        occupants: [
          {
            id: 'innkeeper-maren',
            name: 'Maren the Innkeeper',
            role: 'merchant',
            appearancePrompt: 'a sturdy innkeeper in a linen apron polishing a pewter tankard behind the bar',
            waitForTrigger: true,
            greetingDialogue: 'Warm your hands by the fire. Rumor says the clockmaker left his shutters unlatched again.',
            engineEntityId: 'innkeeper-maren',
          },
        ],
        interactables: [
          {
            id: 'hearth-kettle',
            name: 'Iron Kettle',
            visualPrompt: 'the blackened iron kettle suspended over red hearth coals',
            distanceHint: 'far',
            actionKey: 'KeyE',
            actionLabel: 'Stir Hearth Coals',
            inspectText:
              'Spiced harbor broth simmers above oak embers; a folded shipping tally tucked beside the mantle mentions delayed brass clockwork.',
            setsFlag: 'inspected_hearth_kettle',
            iconKind: 'lore',
            impulsePrompt: 'Bright golden flames leap up around the iron kettle as steam curls toward the oak mantle',
          },
        ],
        neural: {
          causalRules: [
            {
              id: 'rule-hearth',
              triggerSubject: 'the broad brick hearth',
              effectDescription: 'the hearth fire crackles louder and sends warm golden light across the oak tables',
              spawnFarFromPlayer: true,
              enabled: true,
            },
          ],
          negativePromptHints: [...DEFAULT_NEGATIVE_PROMPT_HINTS],
        },
      },
      {
        id: 'clockmaker-workshop',
        name: 'Clockmaker Workshop',
        scaleKind: 'interior-room',
        districtId: 'old-quarter',
        graphRect: { gridX: 22, gridY: 16, gridWidth: 16, gridHeight: 10 },
        povOpeningClause: 'First-person POV standing inside a cramped artisan workshop lined with wooden shelves',
        architectureAndMaterials:
          'Tall shelves packed with brass springs, glass lenses, and carved wooden casings frame a central workbench lit by green-shaded oil lamps.',
        ambient: {
          timeOfDay: 'night',
          lightingPrompt: 'focused emerald-tinted oil lamp light gleaming off polished brass tools and dusty wood',
          foleyAudioCues: [
            'steady mechanical ticking of brass pendulums',
            'soft wooden floorboard creaks',
            'rain tapping lightly on high workshop panes',
          ],
        },
        landmarks: [
          {
            id: 'brass-orrery',
            name: 'Brass Orrery',
            visualPrompt: 'an intricate geared brass planetary orrery resting at the far end of the workbench',
            distanceHint: 'far',
          },
        ],
        occupants: [],
        interactables: [
          {
            id: 'orrery-crank',
            name: 'Orrery Brass Lever',
            visualPrompt: 'a small brass winding lever mounted on the orrery pedestal',
            distanceHint: 'far',
            actionKey: 'KeyE',
            actionLabel: 'Turn Brass Lever',
            inspectText:
              'Fine vernier graduations along the brass lever align the harbor tide rings with the winter solstice eclipse.',
            setsFlag: 'inspected_orrery_crank',
            iconKind: 'lore',
            impulsePrompt: 'The geared brass rings of the orrery begin rotating smoothly with a resonant metallic chime',
          },
        ],
        neural: {
          causalRules: [
            {
              id: 'rule-orrery',
              triggerSubject: 'the geared brass orrery',
              effectDescription: 'its brass rings spin slowly into alignment with a gentle metallic hum',
              spawnFarFromPlayer: true,
              enabled: true,
            },
          ],
          negativePromptHints: [...DEFAULT_NEGATIVE_PROMPT_HINTS],
        },
      },
    ],
    exits: [
      {
        id: 'market-square--anchor-inn',
        fromRoomId: 'market-square',
        toRoomId: 'anchor-inn',
        bidirectional: true,
        kind: 'door',
        visualPortalPrompt: 'a sturdy oak inn door beneath a swinging iron anchor lantern',
        transitionLabel: 'Enter The Anchor Inn',
        transitionNarration: 'You lift the heavy iron latch and step out of the coastal mist into warm hearthlight.',
      },
      {
        id: 'market-square--clockmaker-workshop',
        fromRoomId: 'market-square',
        toRoomId: 'clockmaker-workshop',
        bidirectional: true,
        kind: 'door',
        visualPortalPrompt: 'a narrow timber workshop door beside tall paned windows',
        transitionLabel: 'Enter Clockmaker Workshop',
        transitionNarration: 'The workshop bell chimes softly overhead as the smell of machine oil and cedar greets you.',
      },
    ],
    buildings: [
      {
        id: 'bldg-anchor-inn',
        name: 'The Anchor Inn',
        exteriorRoomId: 'market-square',
        interiorRoomId: 'anchor-inn',
        entryExitId: 'market-square--anchor-inn',
        facadeVisualPrompt: 'the timber-and-brick facade of The Anchor Inn with glowing leaded windows',
      },
      {
        id: 'bldg-workshop',
        name: 'Clockmaker Workshop',
        exteriorRoomId: 'market-square',
        interiorRoomId: 'clockmaker-workshop',
        entryExitId: 'market-square--clockmaker-workshop',
        facadeVisualPrompt: 'the narrow slate-roofed facade of the Clockmaker Workshop with brass lantern brackets',
      },
    ],
    hubs: [
      {
        id: 'hub-market',
        name: 'Harbor Crossing Square',
        roomId: 'market-square',
        services: ['inn', 'craft', 'rumors'],
      },
    ],
  });
}

export { SIDECAR_SIM_AFFECTING_KEYS, canonicalizeSimValue } from './sha256.js';

export function selectHostPackForGenre(genre: string): string {
  const g = genre.toLowerCase();
  if (g.includes('cyber') || g.includes('neon') || g.includes('sci-fi')) return 'neon-lockbox';
  if (g.includes('detective') || g.includes('mystery') || g.includes('noir') || g.includes('victorian')) {
    return 'gaslight-detective';
  }
  if (g.includes('pirate') || g.includes('nautical') || g.includes('sea')) return 'black-flag-requiem';
  if (g.includes('merchant') || g.includes('trade') || g.includes('harbor') || g.includes('coastal')) {
    return 'salt-road-ledger';
  }
  if (g.includes('west') || g.includes('frontier')) return 'dust-devils-bargain';
  if (g.includes('vampire') || g.includes('court')) return 'crimson-court';
  if (g.includes('zombie') || g.includes('apoc')) return 'ashfall-dead';
  return 'chapel-threshold';
}

function lightForTimeOfDay(tod: AmbientSpec['timeOfDay']): number {
  switch (tod) {
    case 'day':
      return 9;
    case 'dawn':
      return 6;
    case 'dusk':
      return 5;
    case 'night':
      return 3;
    case 'underground':
      return 2;
  }
}

function noiseForScaleKind(scaleKind: RoomNode['scaleKind']): number {
  switch (scaleKind) {
    case 'street':
      return 6;
    case 'courtyard':
      return 5;
    case 'clearing':
      return 4;
    case 'interior-room':
      return 3;
    case 'corridor':
      return 2;
  }
}

export const CHARTER_CONTENT_PACK_SCHEMA_VERSION = '1.0' as const;

const HEX64_SCHEMA = z.string().regex(/^[a-f0-9]{64}$/);
const HEX8_SCHEMA = z.string().regex(/^[a-f0-9]{8}$/);

export const CompiledConditionSpecSchema = z.object({
  type: z.string().min(1),
  params: z.record(z.string(), RpgScalarValueSchema),
});

export const CompiledEffectDefinitionSchema = z.object({
  type: z.string().min(1),
  target: z.enum(['actor', 'target', 'zone']).optional(),
  params: z.record(z.string(), RpgScalarValueSchema),
});

export const CompiledEntryGateSchema = z.object({
  conditions: z.array(CompiledConditionSpecSchema),
  mode: z.enum(['hard', 'soft']),
  reason: z.string().optional(),
});

export const CompiledZoneDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  tags: z.array(z.string()),
  neighbors: z.array(z.string().min(1)),
  light: z.number().finite(),
  noise: z.number().finite(),
  interactables: z.array(z.string()),
  entryGate: CompiledEntryGateSchema.optional(),
  scene: z.object({
    timeOfDay: z.enum(['dawn', 'day', 'dusk', 'night', 'underground']),
    dressingDensity: z.literal('normal'),
  }),
});

export const CompiledEntityBlueprintSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  name: z.string().min(1),
  tags: z.array(z.string()),
  faction: z.string().min(1).optional(),
  aiProfile: OccupantAiProfileSchema.optional(),
  baseStats: z.record(z.string(), z.number().finite()),
  baseResources: z.record(z.string(), z.number().finite()),
  inventory: z.array(z.string().min(1)).optional(),
});

export const CompiledDialogueChoiceSchema = z.object({
  id: z.string().min(1),
  text: z.string(),
  nextNodeId: z.string().min(1),
  condition: CompiledConditionSpecSchema.optional(),
  effects: z.array(CompiledEffectDefinitionSchema).optional(),
});

export const CompiledDialogueNodeSchema = z.object({
  id: z.string().min(1),
  speaker: z.string(),
  text: z.union([
    z.string(),
    z.array(
      z.object({
        text: z.string(),
        condition: CompiledConditionSpecSchema.optional(),
      }),
    ),
  ]),
  choices: z.array(CompiledDialogueChoiceSchema).optional(),
  effects: z.array(CompiledEffectDefinitionSchema).optional(),
  nextNodeId: z.string().min(1).optional(),
});

export const CompiledDialogueDefinitionSchema = z.object({
  id: z.string().min(1),
  speakers: z.array(z.string().min(1)),
  entryNodeId: z.string().min(1),
  nodes: z.record(z.string().min(1), CompiledDialogueNodeSchema),
});

export const CompiledItemDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
  description: z.string().optional(),
  slot: z.string().optional(),
  rarity: z.string().optional(),
  statModifiers: z.record(z.string(), z.number().finite()).optional(),
  resourceModifiers: z.record(z.string(), z.number().finite()).optional(),
  grantedTags: z.array(z.string()).optional(),
  grantedVerbs: z.array(z.string()).optional(),
  requiredTags: z.array(z.string()).optional(),
});

const CompiledQuestTriggerSchema = z.object({
  event: z.string().min(1),
  condition: CompiledConditionSpecSchema.optional(),
  effect: CompiledEffectDefinitionSchema,
});

export const CompiledQuestDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  stages: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      description: z.string().optional(),
      objectives: z.array(z.string()).optional(),
      triggers: z.array(CompiledQuestTriggerSchema).optional(),
      nextStage: z.string().min(1).optional(),
      failStage: z.string().min(1).optional(),
    }),
  ),
  triggers: z.array(CompiledQuestTriggerSchema).optional(),
  rewards: z
    .array(
      z.object({
        type: z.string().min(1),
        params: z.record(z.string(), RpgScalarValueSchema),
      }),
    )
    .optional(),
  failConditions: z.array(CompiledConditionSpecSchema).optional(),
});

export const CompiledEntityAiSchema = z.object({
  profileId: z.string().min(1),
  goals: z.array(z.string()).optional(),
  fears: z.array(z.string()).optional(),
  alertLevel: z.number().finite().optional(),
  knowledge: z.record(z.string(), RpgScalarValueSchema).optional(),
});

export const CompiledDistrictDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  zoneIds: z.array(z.string().min(1)),
  tags: z.array(z.string()),
  controllingFaction: z.string().min(1).optional(),
  baseMetrics: z.record(z.string(), z.number().finite()),
});

export const CompiledFactionDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  reputation: z.number().finite(),
  disposition: z.enum(['neutral', 'hostile']),
});

/** Validates a Phase 2 `@ai-rpg-engine/content-schema` 4.5.0 ContentPack (entities/placements optional for non-RPG worlds). */
export const Phase2ContentPackSchema = z
  .object({
    schemaVersion: z.literal('4.5.0'),
    zones: z.array(CompiledZoneDefinitionSchema).min(1),
    entities: z.array(CompiledEntityBlueprintSchema).optional(),
    placements: z.array(z.object({ entityId: z.string().min(1), zoneId: z.string().min(1) })).optional(),
    entityAi: z.record(z.string().min(1), CompiledEntityAiSchema).optional(),
    dialogues: z.array(CompiledDialogueDefinitionSchema).optional(),
    items: z.array(CompiledItemDefinitionSchema).optional(),
    quests: z.array(CompiledQuestDefinitionSchema).optional(),
    districts: z.array(CompiledDistrictDefinitionSchema).optional(),
    factions: z.record(z.string().min(1), CompiledFactionDefinitionSchema).optional(),
  })
  .strict();

/** Validates an RPG-compiled `@ai-rpg-engine/content-schema` 4.5.0 ContentPack. */
export const CompiledContentPackSchema = Phase2ContentPackSchema.extend({
  entities: z.array(CompiledEntityBlueprintSchema).min(1),
  placements: z.array(z.object({ entityId: z.string().min(1), zoneId: z.string().min(1) })).min(1),
}).strict();

export const CompiledExitLockBindingSchema = z.object({
  exitId: z.string().min(1),
  fromRoomId: z.string().min(1),
  toRoomId: z.string().min(1),
  requiresFlag: z.string().min(1),
  lockedMessage: z.string().optional(),
});

export const CompiledInteractableBindingSchema = z.object({
  roomId: z.string().min(1),
  interactableId: z.string().min(1),
  name: z.string().min(1),
  inspectText: z.string().optional(),
  requiresFlag: z.string().optional(),
  setsFlag: z.string().optional(),
  rpgTrigger: HotspotRpgTriggerSchema.optional(),
  propMachine: PropStateMachineSchema.optional(),
});

export const CompiledCharterItemMetaSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  slot: z.string().optional(),
  rarity: z.string().optional(),
  stackable: z.boolean().optional(),
  unique: z.boolean().optional(),
  usable: RpgItemUsableSpecSchema.optional(),
  equipment: EquipmentSpecSchema.optional(),
  statModifiers: z.record(z.string(), z.number().finite()).optional(),
  resourceModifiers: z.record(z.string(), z.number().finite()).optional(),
});

export const CompiledEquipmentItemDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  slot: z.string().min(1),
  rarity: z.enum(['common', 'uncommon', 'rare', 'legendary', 'cursed']),
  statModifiers: z.record(z.string(), z.number().finite()).optional(),
  resourceModifiers: z.record(z.string(), z.number().finite()).optional(),
  requiredTags: z.array(z.string()).optional(),
});

export const CompiledOccupantCombatMetaSchema = z.object({
  entityId: z.string().min(1),
  occupantId: z.string().min(1),
  roomId: z.string().min(1),
  name: z.string().min(1),
  role: z.enum(['npc', 'merchant', 'guard', 'hostile', 'companion']),
  aiProfile: OccupantAiProfileSchema,
  faction: z.string().min(1),
  engageOnEntry: z.boolean(),
  aggroRadiusMeters: z.number().finite().optional(),
  defeatSetsFlag: z.string().min(1).optional(),
  lootItemIds: z.array(z.string().min(1)),
  maxHp: z.number().int().min(1),
  maxStamina: z.number().int().min(0),
});

export const CompiledCharterQuestMetaSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  activeFromStart: z.boolean(),
  completionFlags: z.array(z.string()),
});

/**
 * Versioned Zod schema validating the unified Charter Worlds `rpg/content-pack.json` envelope
 * (all `CompiledCharterRpgPack` fields + embedded `@ai-rpg-engine/content-schema` 4.5.0 `contentPack`).
 */
export const CharterContentPackSchema = z
  .object({
    cwSchemaVersion: z.literal(CHARTER_CONTENT_PACK_SCHEMA_VERSION).default(CHARTER_CONTENT_PACK_SCHEMA_VERSION),
    worldId: z.string().min(1),
    gameId: z.string().min(1),
    startingRoomId: z.string().min(1),
    seed: z.number().int(),
    rulesetId: z.string().min(1),
    playerId: z.literal('player'),
    playerName: z.string().min(1),
    savePersistence: z.enum(['ephemeral', 'opt-in-browser']),
    contentPackHash: HEX64_SCHEMA,
    runtimeContractHash: HEX64_SCHEMA,
    packHash8: HEX8_SCHEMA,
    contentPack: CompiledContentPackSchema,
    startingGlobals: z.record(z.string(), z.boolean()),
    startingInventory: z.array(z.string().min(1)),
    exitLocks: z.record(z.string(), CompiledExitLockBindingSchema),
    interactableBindings: z.record(z.string(), CompiledInteractableBindingSchema),
    dialogueNodeVoiceCues: z.record(z.string(), z.string()),
    dialogueChoiceSkillChecks: z.record(z.string(), SkillCheckSpecSchema),
    dialogueChoiceMaxPurchases: z.record(z.string(), z.number().int().positive()),
    itemCatalog: z.record(z.string(), CompiledCharterItemMetaSchema),
    equipmentCatalog: z.array(CompiledEquipmentItemDefinitionSchema),
    occupantCombatMeta: z.record(z.string(), CompiledOccupantCombatMetaSchema),
    questCatalog: z.record(z.string(), CompiledCharterQuestMetaSchema),
  })
  .strict()
  .superRefine((pack, ctx) => {
    if (pack.packHash8 !== pack.contentPackHash.slice(0, 8)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['packHash8'],
        message: `packHash8 "${pack.packHash8}" does not match contentPackHash prefix "${pack.contentPackHash.slice(0, 8)}".`,
      });
    }
  });
export type CharterContentPack = z.infer<typeof CharterContentPackSchema>;

/** Parses and validates an untrusted `rpg/content-pack.json` payload against `CharterContentPackSchema`. */
export function parseCharterContentPack(raw: unknown): CharterContentPack {
  assertNoForbiddenObjectKeys(raw);
  return CharterContentPackSchema.parse(raw);
}

/** Validates and wraps a compiled RPG pack into the versioned `CharterContentPackSchema` wire format. */
export function serializeCharterContentPack(compiled: CompiledCharterRpgPack): CharterContentPack {
  return parseCharterContentPack({
    cwSchemaVersion: CHARTER_CONTENT_PACK_SCHEMA_VERSION,
    ...compiled,
  });
}

/**
 * Phase 2 Two-File Export Seam: splits WalkWorldProject cleanly into:
 * 1) contentPack: load-gate-valid @ai-rpg-engine/content-schema 4.5.0 ContentPack
 *    (strict ALLOWED_PACK_KEYS only; zero dropped keys on applyContentPack!)
 *    For RPG-enabled projects, compiled via `compileContentPack` (including `dialogues`, `items`, `quests`, `entityAi`)
 *    and validated against `CharterContentPackSchema` / `CompiledContentPackSchema`.
 * 2) stageManifest: presentation-only neural anchors, Foley, and causal rules (mutating never changes sim hashes)
 */
export function buildPhase2SplitExport(project: WalkWorldProject): {
  contentPack: Record<string, unknown>;
  stageManifest: Record<string, unknown>;
  hostPackId: string;
} {
  const stageDialogues: Array<Record<string, unknown>> = [];
  const seenStageEntities = new Set<string>();
  for (const room of project.rooms) {
    for (const occ of room.occupants) {
      const entityId = occ.engineEntityId ?? occ.id;
      if (!seenStageEntities.has(entityId)) {
        seenStageEntities.add(entityId);
        if (occ.greetingDialogue && occ.greetingDialogue.trim().length > 0) {
          stageDialogues.push({
            id: `dlg-${entityId}`,
            speakers: [entityId],
            entryNodeId: 'greet',
            nodes: {
              greet: {
                id: 'greet',
                speaker: occ.name,
                text: occ.greetingDialogue.trim(),
              },
            },
          });
        }
      }
    }
  }

  let contentPack: Record<string, unknown>;
  const compiledRpg = compileContentPack(project);
  if (compiledRpg) {
    const validatedEnvelope = serializeCharterContentPack(compiledRpg);
    // JSON round-trip guarantees undefined keys never create hash drift between RAM and disk
    const roundTripped = JSON.parse(JSON.stringify(validatedEnvelope.contentPack)) as Record<string, unknown>;
    contentPack = CompiledContentPackSchema.parse(roundTripped) as Record<string, unknown>;
  } else {
    const roomIds = new Set(project.rooms.map((r) => r.id));

    const zones = project.rooms.map((room) => {
      const connected = project.exits
        .filter((e) => e.fromRoomId === room.id || (e.bidirectional && e.toRoomId === room.id))
        .map((e) => ({
          targetZoneId: e.fromRoomId === room.id ? e.toRoomId : e.fromRoomId,
          label: e.transitionLabel,
        }))
        .filter((c) => roomIds.has(c.targetZoneId) && c.targetZoneId !== room.id);

      const isOutdoor = room.scaleKind === 'street' || room.scaleKind === 'courtyard' || room.scaleKind === 'clearing';
      const tags = [isOutdoor ? 'outdoor' : 'indoor', room.scaleKind];

      // Emit ONLY runtime-ingested ZoneState fields (no prose `description` or `exits` — those belong in stageManifest!)
      return {
        id: room.id,
        name: room.name,
        tags,
        neighbors: Array.from(new Set(connected.map((c) => c.targetZoneId))),
        light: lightForTimeOfDay(room.ambient.timeOfDay),
        noise: noiseForScaleKind(room.scaleKind),
        interactables: room.interactables.map((ia) => ia.name),
        scene: {
          timeOfDay: room.ambient.timeOfDay,
          dressingDensity: 'normal' as const,
        },
      };
    });

    const seenEntities = new Set<string>();
    const entities: Array<Record<string, unknown>> = [];
    const placements: Array<{ entityId: string; zoneId: string }> = [];

    for (const room of project.rooms) {
      for (const occ of room.occupants) {
        const entityId = occ.engineEntityId ?? occ.id;
        placements.push({ entityId, zoneId: room.id });
        if (!seenEntities.has(entityId)) {
          seenEntities.add(entityId);
          const isHostile = occ.role === 'hostile';
          entities.push({
            id: entityId,
            type: isHostile ? 'enemy' : 'npc',
            name: occ.name,
            tags: isHostile ? ['hostile', 'enemy'] : ['named', occ.role],
            baseStats: isHostile
              ? { vigor: 4, instinct: 3, will: 3 }
              : { vigor: 2, instinct: 3, will: 4 },
            baseResources: {
              hp: isHostile ? 18 : 12,
              stamina: 6,
            },
          });
        }
      }
    }

    const factions: Record<string, { id: string; name: string; reputation: number; disposition: 'neutral' | 'hostile' }> = {};
    const districts = project.districts
      .map((d) => {
        const zoneIds = project.rooms.filter((r) => r.districtId === d.id).map((r) => r.id);
        if (zoneIds.length === 0) return null;
        const base: Record<string, unknown> = {
          id: d.id,
          name: d.name,
          zoneIds,
          tags: d.tags,
          baseMetrics: {
            commerce: 50,
            morale: d.safety === 'safe' ? 65 : d.safety === 'tense' ? 40 : 25,
            stability: d.safety === 'safe' ? 75 : d.safety === 'tense' ? 45 : 20,
            surveillance: 40,
          },
        };
        if (d.controllingFaction) {
          const fid = d.controllingFaction.trim();
          if (fid.length > 0) {
            base.controllingFaction = fid;
            if (!Object.hasOwn(factions, fid)) {
              const label = fid
                .split(/[-_]+/)
                .filter(Boolean)
                .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
                .join(' ');
              factions[fid] = {
                id: fid,
                name: label || fid,
                reputation: 0,
                disposition: d.safety === 'hostile' ? 'hostile' : 'neutral',
              };
            }
          }
        }
        return base;
      })
      .filter((d): d is Record<string, unknown> => d !== null);

    const rawPack: Record<string, unknown> = {
      schemaVersion: '4.5.0',
      zones,
    };
    if (entities.length > 0) rawPack.entities = entities;
    if (placements.length > 0) rawPack.placements = placements;
    if (districts.length > 0) rawPack.districts = districts;
    if (Object.keys(factions).length > 0) rawPack.factions = factions;

    // JSON round-trip guarantees undefined keys never create hash drift between RAM and disk
    const roundTripped = JSON.parse(JSON.stringify(rawPack)) as Record<string, unknown>;
    contentPack = Phase2ContentPackSchema.parse(roundTripped) as Record<string, unknown>;
  }

  return {
    contentPack,
    hostPackId: selectHostPackForGenre(project.genre),
    stageManifest: {
      schemaVersion: '1.0.0',
      projectId: project.id,
      projectName: project.name,
      startingRoomId: project.startingRoomId,
      genre: project.genre,
      tones: project.tones,
      artDirectionPrompt: project.artDirectionPrompt,
      artPresetId: project.artPresetId,
      rooms: project.rooms.map((room) => ({
        roomId: room.id,
        scaleKind: room.scaleKind,
        povOpeningClause: room.povOpeningClause,
        architectureAndMaterials: room.architectureAndMaterials,
        ambient: room.ambient,
        landmarks: room.landmarks,
        neural: room.neural,
      })),
      exits: project.exits,
      dialogues: stageDialogues,
      buildings: project.buildings,
    },
  };
}

export type DeclaredProjectAssetKind = 'anchor' | 'splat' | 'sprite' | 'voice' | 'ambient';

export interface DeclaredProjectAsset {
  readonly path: string;
  readonly kind: DeclaredProjectAssetKind;
  readonly roomId?: string;
  readonly roomIds?: readonly string[];
  readonly expectedSha256?: string;
  readonly expectedByteLength?: number;
  readonly license: SpdxAssetLicense;
  readonly commercialUseAllowed: boolean;
}

/**
 * Conservatively merges two provenance records that reference the same asset path.
 * If either reference is non-commercial, the merged result preserves `commercialUseAllowed: false`
 * and retains a non-permissive SPDX license when present.
 */
export function mergeProvenanceConservatively(
  existing: { license: SpdxAssetLicense; commercialUseAllowed: boolean },
  incoming: { license: SpdxAssetLicense; commercialUseAllowed: boolean },
): { license: SpdxAssetLicense; commercialUseAllowed: boolean } {
  const existingNc = isNonCommercialAsset(existing);
  const incomingNc = isNonCommercialAsset(incoming);
  if (!existingNc && !incomingNc) {
    return existing;
  }
  if (!existingNc && incomingNc) {
    return {
      license: incoming.license,
      commercialUseAllowed: false,
    };
  }
  if (existingNc && !incomingNc) {
    return {
      license: existing.license,
      commercialUseAllowed: false,
    };
  }
  // Both are non-commercial: prefer an explicitly non-permissive license over a permissive one with commercialUseAllowed=false.
  const license = !isLicenseCommerciallyPermissive(existing.license)
    ? existing.license
    : !isLicenseCommerciallyPermissive(incoming.license)
      ? incoming.license
      : existing.license;
  return {
    license,
    commercialUseAllowed: false,
  };
}

/**
 * Enumerates every declared on-disk asset referenced by a Charter Worlds project
 * (`anchors/*`, `splats/*`, `sprites/*`, `voices/*`, and room `localAmbientStem` audio)
 * in deterministic sorted path order. Shared by server workspace auditing and Studio UI.
 * Duplicate references to the same `relativePath` merge conservatively so non-commercial
 * provenance can never be masked by an earlier permissive reference.
 */
export function enumerateDeclaredProjectAssets(project: WalkWorldProject): DeclaredProjectAsset[] {
  const byPath = new Map<string, DeclaredProjectAsset>();

  const record = (asset: DeclaredProjectAsset): void => {
    const existing = byPath.get(asset.path);
    if (!existing) {
      const normalizedProv = {
        license: asset.license,
        commercialUseAllowed: isLicenseCommerciallyPermissive(asset.license)
          ? asset.commercialUseAllowed
          : false,
      };
      byPath.set(asset.path, {
        ...asset,
        ...(asset.roomId ? { roomIds: [asset.roomId] } : {}),
        license: normalizedProv.license,
        commercialUseAllowed: normalizedProv.commercialUseAllowed,
      });
      return;
    }

    const mergedProv = mergeProvenanceConservatively(existing, asset);
    const mergedRoomIds = existing.roomIds ? [...existing.roomIds] : existing.roomId ? [existing.roomId] : [];
    if (asset.roomId && !mergedRoomIds.includes(asset.roomId)) {
      mergedRoomIds.push(asset.roomId);
    }

    byPath.set(asset.path, {
      ...existing,
      ...(mergedRoomIds.length > 0 ? { roomId: existing.roomId ?? mergedRoomIds[0], roomIds: mergedRoomIds } : {}),
      expectedSha256: existing.expectedSha256 ?? asset.expectedSha256,
      expectedByteLength: existing.expectedByteLength ?? asset.expectedByteLength,
      license: mergedProv.license,
      commercialUseAllowed: mergedProv.commercialUseAllowed,
    });
  };

  const recordAnchor = (ref: AnchorImageRef | undefined, roomId: string): void => {
    if (!ref) return;
    record({
      path: ref.relativePath,
      kind: 'anchor',
      roomId,
      expectedSha256: ref.sha256,
      expectedByteLength: ref.byteLength,
      license: ref.provenance.license,
      commercialUseAllowed: ref.provenance.commercialUseAllowed,
    });
  };

  const recordSprite = (
    vis:
      | {
          relativePath: string;
          sha256: string;
          byteLength: number;
          provenance?: { license: SpdxAssetLicense; commercialUseAllowed: boolean };
        }
      | undefined,
    roomId: string,
  ): void => {
    if (!vis) return;
    const prov = vis.provenance ?? {
      license: 'UNSPECIFIED' as SpdxAssetLicense,
      commercialUseAllowed: false,
    };
    record({
      path: vis.relativePath,
      kind: 'sprite',
      roomId,
      expectedSha256: vis.sha256,
      expectedByteLength: vis.byteLength,
      license: prov.license,
      commercialUseAllowed: prov.commercialUseAllowed,
    });
  };

  for (const room of project.rooms) {
    recordAnchor(room.neural.canonicalAnchor, room.id);
    recordAnchor(room.neural.architecturalAnchor, room.id);
    for (const ref of Object.values(room.neural.entryAnchors ?? {})) {
      recordAnchor(ref, room.id);
    }
    for (const ref of Object.values(room.neural.variantAnchors ?? {})) {
      recordAnchor(ref, room.id);
    }

    const splat = room.neural.bakedSplat;
    if (splat) {
      record({
        path: splat.relativePath,
        kind: 'splat',
        roomId: room.id,
        expectedSha256: splat.sha256,
        expectedByteLength: splat.byteLength,
        license: splat.provenance.license,
        commercialUseAllowed: splat.provenance.commercialUseAllowed,
      });

      for (const anchor of Object.values(splat.occupantAnchors ?? {})) {
        recordSprite(anchor.standeeVisual, room.id);
      }
      for (const pin of Object.values(splat.hotspotAnchors ?? {})) {
        recordSprite(pin.standeeVisual, room.id);
        for (const st of pin.propMachine?.states ?? []) {
          recordSprite(st.standeeVisual, room.id);
        }
      }
    }

    if (room.ambient.localAmbientStem) {
      const prov = room.ambient.ambientStemProvenance ?? {
        license: 'UNSPECIFIED' as SpdxAssetLicense,
        commercialUseAllowed: false,
      };
      record({
        path: room.ambient.localAmbientStem,
        kind: 'ambient',
        roomId: room.id,
        license: prov.license,
        commercialUseAllowed: prov.commercialUseAllowed,
      });
    }
  }

  for (const stem of project.rpg?.voiceStems ?? []) {
    const prov = stem.provenance ?? {
      license: 'UNSPECIFIED' as SpdxAssetLicense,
      commercialUseAllowed: false,
    };
    record({
      path: stem.relativePath,
      kind: 'voice',
      expectedSha256: stem.sha256,
      expectedByteLength: stem.byteLength,
      license: prov.license,
      commercialUseAllowed: prov.commercialUseAllowed,
    });
  }

  return [...byPath.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

