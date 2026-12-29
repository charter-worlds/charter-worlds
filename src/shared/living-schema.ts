// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/living-schema.ts
// Pure browser+Node additive Living Worlds schemas (Phase 10+):
// - Standee visuals (1/4/8-direction sprite cards) & 3D OccupantAnchor3D
// - Prop state machines & RPG triggers on HotspotAnchor3D
// - Rule-aligned project.rpg AST matching @ai-rpg-engine/content-schema verbatim + authoring provenance

import { z } from 'zod';

// Ensure strict CSP (`script-src 'self'`) safety if imported directly.
z.config({ jitless: true });

export const LIVING_SPDX_LICENSES = [
  'Apache-2.0',
  'MIT',
  'BSD-3-Clause',
  'CC0-1.0',
  'CC-BY-4.0',
  'CC-BY-SA-4.0',
  'CC-BY-NC-4.0',
  'CC-BY-NC-SA-4.0',
  'OpenMDW-1.1',
  'PROPRIETARY',
  'NOASSERTION',
  'UNSPECIFIED',
] as const;

export const SPDX_ASSET_LICENSES = LIVING_SPDX_LICENSES;
export const SpdxAssetLicenseSchema = z.enum(SPDX_ASSET_LICENSES);
export type SpdxAssetLicense = z.infer<typeof SpdxAssetLicenseSchema>;

export function isLicenseCommerciallyPermissive(license: SpdxAssetLicense): boolean {
  return (
    license !== 'CC-BY-NC-SA-4.0' &&
    license !== 'CC-BY-NC-4.0' &&
    license !== 'NOASSERTION' &&
    license !== 'UNSPECIFIED'
  );
}

/**
 * Single shared predicate for non-commercial asset checks across server audits,
 * bundle inspection/export, and Studio UI badges/modals.
 * Fails closed whenever `commercialUseAllowed` is false or `license` is non-permissive
 * (`CC-BY-NC-4.0`, `CC-BY-NC-SA-4.0`, `NOASSERTION`, or `UNSPECIFIED`).
 */
export function isNonCommercialAsset(prov: {
  license: SpdxAssetLicense;
  commercialUseAllowed: boolean;
}): boolean {
  return !prov.commercialUseAllowed || !isLicenseCommerciallyPermissive(prov.license);
}

/**
 * Infers conservative SPDX license provenance from a generator or provider ID using ordered
 * word/token-boundary matchers (never bare substring checks).
 * - lingbot-world-1 / lingbot-world-v1 / lingbot-v1 -> Apache-2.0 (commercialUseAllowed: true)
 * - flashworld* / lingbot-world-2 / lingbot-world-v2 / lingbot-world-infinity -> CC-BY-NC-SA-4.0 (false)
 * - spatiallm / spatial-lm -> CC-BY-NC-4.0 (false); spatialgen -> MIT (true)
 * - flux.2-klein-4b / flux-schnell -> Apache-2.0 (true)
 * - flux.2-dev / flux.2-klein-9b / flux-1-dev -> NOASSERTION (false)
 * - ltx-2 / ltx-2.3 / ltx-2.5 / ltx-video-2 -> NOASSERTION (false)
 * - nvidia-cosmos / NVIDIA Cosmos 3 / cosmos-3 -> OpenMDW-1.1 (true)
 * - hy-world / hunyuanworld / hunyuan-world / hunyuan3d / hunyuanvideo -> NOASSERTION (false)
 * - zing-0.5 / iris-5b / abot-world-0.5 / synthetic -> Apache-2.0 (true)
 * - genie-4 / genie-4-cloud -> PROPRIETARY (true under Paid Services terms)
 * - manual / unknown -> UNSPECIFIED (false)
 */
export function inferAssetLicenseProvenance(generatorOrProviderId?: string): {
  license: SpdxAssetLicense;
  commercialUseAllowed: boolean;
} {
  const key = (generatorOrProviderId ?? '').trim().toLowerCase();
  if (!key) {
    return { license: 'UNSPECIFIED', commercialUseAllowed: false };
  }
  if (/(?:^|[^a-z0-9])lingbot(?:[-_\s]?world)?[-_\s]?v?1(?![0-9])/.test(key)) {
    return { license: 'Apache-2.0', commercialUseAllowed: true };
  }
  if (/(?:^|[^a-z0-9])(?:flashworld|flash-world|lingbot)(?=$|[^a-z0-9])/.test(key)) {
    return { license: 'CC-BY-NC-SA-4.0', commercialUseAllowed: false };
  }
  if (/(?:^|[^a-z0-9])spatial[-_\s]?lm(?=$|[^a-z0-9])/.test(key)) {
    return { license: 'CC-BY-NC-4.0', commercialUseAllowed: false };
  }
  if (/(?:^|[^a-z0-9])spatial[-_\s]?gen(?=$|[^a-z0-9])/.test(key)) {
    return { license: 'MIT', commercialUseAllowed: true };
  }
  if (
    /(?:^|[^a-z0-9])flux(?:[.\-_\s]?[12])?(?:[^a-z0-9]+(?:klein[-_\s]?4b|schnell))(?=$|[^a-z0-9])/.test(
      key,
    )
  ) {
    return { license: 'Apache-2.0', commercialUseAllowed: true };
  }
  if (
    /(?:^|[^a-z0-9])flux(?:[.\-_\s]?[12])?(?:[^a-z0-9]+(?:dev|klein[-_\s]?9b|pro|max|flex))(?=$|[^a-z0-9])/.test(
      key,
    )
  ) {
    return { license: 'NOASSERTION', commercialUseAllowed: false };
  }
  if (/(?:^|[^a-z0-9])ltx(?:[-_\s]?video)?[-_\s]?v?2(?![0-9])/.test(key)) {
    return { license: 'NOASSERTION', commercialUseAllowed: false };
  }
  if (
    /(?:^|[^a-z0-9])(?:nvidia[-_\s]+cosmos|cosmos[-_\s]?(?:v?[1-9]|predict|transfer|reason|world))(?=$|[^a-z0-9])/.test(
      key,
    )
  ) {
    return { license: 'OpenMDW-1.1', commercialUseAllowed: true };
  }
  if (
    /(?:^|[^a-z0-9])(?:hy[-_\s]?world|hunyuan(?:[-_\s]?(?:world|3d|video))?)(?=$|[^a-z0-9])/.test(
      key,
    )
  ) {
    return { license: 'NOASSERTION', commercialUseAllowed: false };
  }
  if (/(?:^|[^a-z0-9])(?:zing|iris|abot(?:[-_\s]?world)?|synthetic)(?=$|[^a-z0-9])/.test(key)) {
    return { license: 'Apache-2.0', commercialUseAllowed: true };
  }
  if (/(?:^|[^a-z0-9])genie(?=$|[^a-z0-9])/.test(key)) {
    return { license: 'PROPRIETARY', commercialUseAllowed: true };
  }
  return { license: 'UNSPECIFIED', commercialUseAllowed: false };
}

const LivingSafeFlagIdSchema = z
  .string()
  .trim()
  .regex(
    /^[a-z0-9][a-z0-9_-]{0,63}$/i,
    'Flag ID must start with a letter or digit and use only letters, digits, hyphens, or underscores (max 64 chars)',
  );

export const DEFAULT_OCCUPANT_COLLISION_RADIUS_METERS = 0.3;
export const DEFAULT_OCCUPANT_INTERACT_RADIUS_METERS = 1.8;

/** Maximum aggregate UTF-8 byte budget for preserved unknown 1.x extension fields per project. */
export const PROJECT_UNKNOWN_KEYS_MAX_BYTES = 65_536;
/** Maximum nesting depth allowed inside preserved unknown 1.x extension values. */
export const PROJECT_UNKNOWN_KEYS_MAX_DEPTH = 12;

const FORBIDDEN_EXTENSION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Maximum depth allowed during prototype-pollution key scanning (fails closed if exceeded). */
export const MAX_FORBIDDEN_KEY_SCAN_DEPTH = 64;

/**
 * Iteratively walks plain objects and arrays (using `Object.getOwnPropertyNames` so own
 * `"__proto__"` data properties created by `JSON.parse` are detected) and returns the first
 * forbidden prototype-pollution key path, a fail-closed sentinel path if nesting exceeds
 * `MAX_FORBIDDEN_KEY_SCAN_DEPTH`, or `null` when clean.
 */
export function findForbiddenObjectKeyPath(
  value: unknown,
  path: readonly string[] = [],
  depth = 0,
  visited: WeakSet<object> | Set<object> = new WeakSet<object>(),
): string[] | null {
  if (value === null || typeof value !== 'object') return null;

  const stack: Array<{ val: object; path: readonly string[]; depth: number }> = [
    { val: value, path, depth },
  ];

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.depth > MAX_FORBIDDEN_KEY_SCAN_DEPTH) {
      return [...current.path, '<max-depth-exceeded>'];
    }
    if (visited.has(current.val)) continue;
    visited.add(current.val);

    if (Array.isArray(current.val)) {
      for (let i = current.val.length - 1; i >= 0; i--) {
        const elem = current.val[i];
        if (elem !== null && typeof elem === 'object') {
          stack.push({
            val: elem,
            path: [...current.path, String(i)],
            depth: current.depth + 1,
          });
        }
      }
      continue;
    }

    const keys = Object.getOwnPropertyNames(current.val);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!;
      if (FORBIDDEN_EXTENSION_KEYS.has(key)) {
        return [...current.path, key];
      }
    }
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i]!;
      const child = (current.val as Record<string, unknown>)[key];
      if (child !== null && typeof child === 'object') {
        stack.push({
          val: child,
          path: [...current.path, key],
          depth: current.depth + 1,
        });
      }
    }
  }
  return null;
}

/** Throws if any object at any depth contains own `__proto__`, `constructor`, or `prototype` keys. */
export function assertNoForbiddenObjectKeys(value: unknown): void {
  const badPath = findForbiddenObjectKeyPath(value);
  if (badPath) {
    throw new Error(`Forbidden prototype-pollution key "${badPath.join('.')}" in project payload.`);
  }
}

function measureAndValidateUnknownValue(
  value: unknown,
  path: readonly string[],
  ctx: z.RefinementCtx,
  budget: { bytes: number; maxBytes: number },
  depth: number,
  visited: Set<object>,
): void {
  if (depth > PROJECT_UNKNOWN_KEYS_MAX_DEPTH) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [...path],
      message: `Unknown 1.x extension value exceeds maximum nesting depth (${PROJECT_UNKNOWN_KEYS_MAX_DEPTH}).`,
    });
    return;
  }
  if (value === null || typeof value === 'boolean') {
    budget.bytes += 5;
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [...path],
        message: 'Unknown 1.x extension numbers must be finite.',
      });
      return;
    }
    budget.bytes += String(value).length;
  } else if (typeof value === 'string') {
    budget.bytes += value.length + 2;
  } else if (typeof value === 'undefined') {
    return;
  } else if (typeof value === 'object') {
    if (visited.has(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [...path],
        message: 'Circular reference inside unknown 1.x extension value.',
      });
      return;
    }
    visited.add(value);
    if (Array.isArray(value)) {
      budget.bytes += 2;
      for (let i = 0; i < value.length; i++) {
        budget.bytes += 1;
        measureAndValidateUnknownValue(value[i], [...path, String(i)], ctx, budget, depth + 1, visited);
        if (budget.bytes > budget.maxBytes) break;
      }
    } else {
      budget.bytes += 2;
      for (const k of Object.getOwnPropertyNames(value)) {
        if (FORBIDDEN_EXTENSION_KEYS.has(k)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [...path, k],
            message: `Forbidden prototype-pollution key "${k}" inside unknown 1.x extension field.`,
          });
          return;
        }
        budget.bytes += k.length + 4;
        measureAndValidateUnknownValue(
          (value as Record<string, unknown>)[k],
          [...path, k],
          ctx,
          budget,
          depth + 1,
          visited,
        );
        if (budget.bytes > budget.maxBytes) break;
      }
    }
  } else {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [...path],
      message: `Unsupported non-JSON value type "${typeof value}" inside unknown 1.x extension field.`,
    });
    return;
  }

  if (budget.bytes > budget.maxBytes) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [...path],
      message: `Preserved unknown 1.x extension fields exceed maximum byte budget (${budget.maxBytes} bytes).`,
    });
  }
}

/**
 * Validates all unknown own keys preserved by `.passthrough()` on an authored 1.x schema object:
 * rejects prototype-pollution keys (`__proto__`, `constructor`, `prototype`), non-JSON / non-finite
 * values, excessive depth, and payloads exceeding `maxBytes`. Returns accumulated unknown-field bytes.
 */
export function validatePassthroughExtensionKeys(
  obj: Record<string, unknown>,
  knownKeys: ReadonlySet<string>,
  ctx: z.RefinementCtx,
  maxBytes = PROJECT_UNKNOWN_KEYS_MAX_BYTES,
  basePath: readonly string[] = [],
): number {
  const budget = { bytes: 0, maxBytes };
  const visited = new Set<object>();
  for (const key of Object.getOwnPropertyNames(obj)) {
    if (knownKeys.has(key)) continue;
    if (FORBIDDEN_EXTENSION_KEYS.has(key)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [...basePath, key],
        message: `Forbidden prototype-pollution key "${key}" in authored project record.`,
      });
      continue;
    }
    budget.bytes += key.length + 4;
    measureAndValidateUnknownValue(obj[key], [...basePath, key], ctx, budget, 0, visited);
    if (budget.bytes > budget.maxBytes) break;
  }
  return budget.bytes;
}

const URL_SCHEME_OR_DRIVE_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

/**
 * Pure defense-in-depth relative asset path check: rejects leading slashes, backslashes,
 * `..` / `.` traversal segments, Windows drive prefixes (`C:`), URL schemes (`http:`, `data:`,
 * `javascript:`, `file:`), and ASCII control bytes.
 */
export function isSafeRelativeAssetPath(value: string): boolean {
  if (typeof value !== 'string' || value.length === 0 || value.length > 256) return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  if (value.startsWith('/') || value.startsWith('\\') || value.includes('\\')) return false;
  if (value.includes(':') || URL_SCHEME_OR_DRIVE_RE.test(value)) return false;
  const segments = value.split('/');
  for (const seg of segments) {
    if (seg.length === 0 || seg === '.' || seg === '..') return false;
  }
  return true;
}

export const SafeRelativeAssetPathSchema = z
  .string()
  .min(1)
  .max(256)
  .refine(isSafeRelativeAssetPath, {
    message:
      'relativePath must be a clean relative POSIX path without leading slashes, backslashes, "..", drive letters, URL schemes, or control bytes',
  });

export const StandeeProvenanceSchema = z
  .object({
    license: SpdxAssetLicenseSchema.optional(),
    commercialUseAllowed: z.boolean().optional(),
    attribution: z.string().min(1).max(320).optional(),
    generatorId: z.string().min(1).max(120).optional(),
    createdAt: z.string().min(1).max(64).optional(),
    sourcePipeline: z.string().min(1).max(120).optional(),
    sourceAssetSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    clipAuditPassed: z.boolean().optional(),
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
export type StandeeProvenance = z.infer<typeof StandeeProvenanceSchema>;

export const TurnaroundCalibrationSchema = z.object({
  directionOrder: z.enum(['cw', 'ccw']).default('cw'),
  azimuthOffsetDeg: z.number().finite().min(-180).max(180).default(0),
  footBaselineRatio: z.number().finite().min(0).max(0.35).optional(),
  splitPullForwardMeters: z.number().finite().min(0).max(0.5).default(0.15),
  contactShadowRadiusMeters: z.number().finite().min(0.05).max(0.6).default(0.28),
});
export type TurnaroundCalibration = z.infer<typeof TurnaroundCalibrationSchema>;

export const StandeeVisualSchema = z
  .object({
    kind: z.enum(['cutout-1dir', 'turnaround-4dir', 'turnaround-8dir', 'prop-strip']),
    relativePath: SafeRelativeAssetPathSchema,
    widthPx: z.number().int().positive().max(4096),
    heightPx: z.number().int().positive().max(4096),
    byteLength: z.number().int().positive().max(2_097_152),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    frameCount: z.number().int().min(1).max(8).default(1),
    worldHeightMeters: z.number().finite().min(0.25).max(4.0).default(1.72),
    worldWidthMeters: z.number().finite().min(0.15).max(1.6).default(0.72),
    premultipliedAlpha: z.boolean().default(true),
    turnaroundCalibration: TurnaroundCalibrationSchema.optional(),
    provenance: StandeeProvenanceSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'cutout-1dir' && v.frameCount !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['frameCount'],
        message: `StandeeVisual kind "cutout-1dir" requires frameCount 1 (got ${v.frameCount})`,
      });
    } else if (v.kind === 'turnaround-4dir' && v.frameCount !== 4) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['frameCount'],
        message: `StandeeVisual kind "turnaround-4dir" requires frameCount 4 (got ${v.frameCount})`,
      });
    } else if (v.kind === 'turnaround-8dir' && v.frameCount !== 8) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['frameCount'],
        message: `StandeeVisual kind "turnaround-8dir" requires frameCount 8 (got ${v.frameCount})`,
      });
    }
  });
export type StandeeVisual = z.infer<typeof StandeeVisualSchema>;

const OCCUPANT_ANCHOR_3D_KNOWN_KEYS = new Set([
  'position',
  'facingYawDeg',
  'collisionRadiusMeters',
  'interactRadiusMeters',
  'dialogueId',
  'standeeVisual',
  'solid',
  'label',
]);

export const OccupantAnchor3DSchema = z
  .object({
    position: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
    facingYawDeg: z.number().finite().min(-360).max(360).default(0),
    /** Physical shoulder collision radius in meters (default 0.30 m = 0.60 m diameter). */
    collisionRadiusMeters: z
      .number()
      .finite()
      .min(0)
      .max(0.8)
      .default(DEFAULT_OCCUPANT_COLLISION_RADIUS_METERS),
    interactRadiusMeters: z
      .number()
      .finite()
      .min(0.4)
      .max(5.0)
      .default(DEFAULT_OCCUPANT_INTERACT_RADIUS_METERS),
    dialogueId: z.string().min(1).max(80).optional(),
    standeeVisual: StandeeVisualSchema.optional(),
    solid: z.boolean().default(true),
    label: z.string().min(1).max(80).optional(),
  })
  .passthrough()
  .superRefine((val, ctx) => {
    validatePassthroughExtensionKeys(val, OCCUPANT_ANCHOR_3D_KNOWN_KEYS, ctx);
  });
export type OccupantAnchor3D = z.infer<typeof OccupantAnchor3DSchema>;

export const SkillCheckSpecSchema = z.object({
  expression: z.string().min(1).max(64),
  dc: z.number().int().min(1).max(100),
  retryable: z.boolean().default(false),
  failState: z.string().min(1).max(64).optional(),
  toStateOnFail: z.string().min(1).max(64).optional(),
  failNextNodeId: z.string().min(1).max(80).optional(),
  failSetsFlags: z.array(LivingSafeFlagIdSchema).max(8).optional(),
});
export type SkillCheckSpec = z.infer<typeof SkillCheckSpecSchema>;

export const PropStateDefinitionSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(80).optional(),
  inspectText: z.string().max(1200).optional(),
  visible: z.boolean().default(true),
  standeeVisual: StandeeVisualSchema.optional(),
  spriteLayerIndex: z.number().int().nonnegative().max(63).optional(),
  /** Optional dynamic obstacle collision radius in meters when in this state (0 / omitted = non-blocking). */
  collisionRadiusMeters: z.number().finite().min(0).max(0.8).optional(),
});
export type PropStateDefinition = z.infer<typeof PropStateDefinitionSchema>;

export const PropStateTransitionSchema = z.object({
  id: z.string().min(1).max(64),
  fromState: z.string().min(1).max(64),
  toState: z.string().min(1).max(64),
  toStateOnFail: z.string().min(1).max(64).optional(),
  actionLabel: z.string().min(1).max(80).optional(),
  requiresFlags: z.array(LivingSafeFlagIdSchema).max(16).optional(),
  requiresItems: z.array(z.string().min(1).max(64)).max(16).optional(),
  consumesItems: z.array(z.string().min(1).max(64)).max(16).optional(),
  setsFlags: z.array(LivingSafeFlagIdSchema).max(16).optional(),
  grantsItems: z.array(z.string().min(1).max(64)).max(16).optional(),
  skillCheck: SkillCheckSpecSchema.optional(),
  narration: z.string().max(600).optional(),
});
export type PropStateTransition = z.infer<typeof PropStateTransitionSchema>;

export const PropStateMachineSchema = z
  .object({
    initialState: z.string().min(1).max(64),
    states: z.array(PropStateDefinitionSchema).min(1).max(32),
    transitions: z.array(PropStateTransitionSchema).max(64).default([]),
  })
  .superRefine((machine, ctx) => {
    const ids = new Set(machine.states.map((s) => s.id));
    if (!ids.has(machine.initialState)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['initialState'],
        message: `propMachine.initialState "${machine.initialState}" is not defined in states[]`,
      });
    }
    for (let i = 0; i < machine.transitions.length; i++) {
      const tr = machine.transitions[i]!;
      if (!ids.has(tr.fromState)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['transitions', i, 'fromState'],
          message: `Transition "${tr.id}" references unknown fromState "${tr.fromState}"`,
        });
      }
      if (!ids.has(tr.toState)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['transitions', i, 'toState'],
          message: `Transition "${tr.id}" references unknown toState "${tr.toState}"`,
        });
      }
      const failTarget = tr.toStateOnFail ?? tr.skillCheck?.toStateOnFail ?? tr.skillCheck?.failState;
      if (failTarget && !ids.has(failTarget)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['transitions', i, 'toStateOnFail'],
          message: `Transition "${tr.id}" references unknown fail target state "${failTarget}"`,
        });
      }
    }
  });
export type PropStateMachine = z.infer<typeof PropStateMachineSchema>;

export const HotspotRpgTriggerSchema = z.object({
  verb: z.string().min(1).max(64).default('inspect'),
  targetId: z.string().min(1).max(80).optional(),
  eventType: z.string().min(1).max(80).optional(),
  dialogueId: z.string().min(1).max(80).optional(),
  grantsItems: z.array(z.string().min(1).max(64)).max(16).optional(),
  requiresItems: z.array(z.string().min(1).max(64)).max(16).optional(),
  consumesItems: z.array(z.string().min(1).max(64)).max(16).optional(),
  questId: z.string().min(1).max(80).optional(),
});
export type HotspotRpgTrigger = z.infer<typeof HotspotRpgTriggerSchema>;

// --- Embedded @ai-rpg-engine/content-schema AST (Rule-Aligned Single Source of Truth) ---

export const RpgScalarValueSchema = z.union([z.string(), z.number().finite(), z.boolean()]);
export type RpgScalarValue = z.infer<typeof RpgScalarValueSchema>;

export const RpgConditionSpecSchema = z.object({
  type: z.string().min(1).max(64),
  params: z.record(z.string(), RpgScalarValueSchema),
});
export type RpgConditionSpec = z.infer<typeof RpgConditionSpecSchema>;

export const RpgEffectDefinitionSchema = z.object({
  type: z.string().min(1).max(64),
  target: z.enum(['actor', 'target', 'zone']).optional(),
  params: z.record(z.string(), RpgScalarValueSchema),
});
export type RpgEffectDefinition = z.infer<typeof RpgEffectDefinitionSchema>;

export const RpgTextBlockSchema = z.object({
  text: z.string(),
  condition: RpgConditionSpecSchema.optional(),
});
export type RpgTextBlock = z.infer<typeof RpgTextBlockSchema>;

export const RpgDialogueChoiceSchema = z.object({
  id: z.string().min(1).max(80),
  text: z.string().min(1).max(400),
  nextNodeId: z.string().min(1).max(80),
  condition: RpgConditionSpecSchema.optional(),
  effects: z.array(RpgEffectDefinitionSchema).max(32).optional(),
  skillCheck: SkillCheckSpecSchema.optional(),
  /** Optional merchant/barter stock cap for this dialogue choice (defaults to 1 for unique granted items). */
  maxPurchases: z.number().int().positive().max(999).optional(),
});
export type RpgDialogueChoice = z.infer<typeof RpgDialogueChoiceSchema>;

export const RpgDialogueNodeSchema = z.object({
  id: z.string().min(1).max(80),
  speaker: z.string().max(120).optional(),
  text: z.union([z.string(), z.array(RpgTextBlockSchema).max(32)]),
  choices: z.array(RpgDialogueChoiceSchema).max(16).optional(),
  effects: z.array(RpgEffectDefinitionSchema).max(32).optional(),
  nextNodeId: z.string().min(1).max(80).optional(),
  voiceCueId: z.string().min(1).max(80).optional(),
  voiceId: z.string().min(1).max(80).optional(),
});
export type RpgDialogueNode = z.infer<typeof RpgDialogueNodeSchema>;

export const RpgDialogueDefinitionSchema = z.object({
  id: z.string().min(1).max(80),
  speakers: z.array(z.string().min(1).max(80)).max(16),
  entryNodeId: z.string().min(1).max(80),
  nodes: z.record(z.string().min(1), RpgDialogueNodeSchema),
});
export type RpgDialogueDefinition = z.infer<typeof RpgDialogueDefinitionSchema>;

export const RpgItemUsableSpecSchema = z.object({
  consumeOnUse: z.boolean().default(true),
  setsFlag: LivingSafeFlagIdSchema.optional(),
  addGlobal: z
    .object({
      key: LivingSafeFlagIdSchema,
      delta: z.number().finite(),
      max: z.number().finite().optional(),
    })
    .optional(),
  resourceDeltas: z.record(z.string(), z.number().finite()).optional(),
  requiresRoomId: z.string().min(1).max(80).optional(),
  useText: z.string().min(1).max(600),
});
export type RpgItemUsableSpec = z.infer<typeof RpgItemUsableSpecSchema>;

export const EQUIPMENT_SLOT_VALUES = ['weapon', 'armor', 'accessory', 'tool', 'trinket'] as const;
export const EquipmentSlotSchema = z.enum(EQUIPMENT_SLOT_VALUES);
export type EquipmentSlotKey = z.infer<typeof EquipmentSlotSchema>;

export const EQUIPMENT_RARITY_VALUES = ['common', 'uncommon', 'rare', 'relic'] as const;
export const EquipmentRaritySchema = z.enum(EQUIPMENT_RARITY_VALUES);
export type EquipmentRarityKey = z.infer<typeof EquipmentRaritySchema>;

export const AI_PROFILE_VALUES = [
  'passive',
  'aggressive',
  'territorial',
  'calculating',
  'cowardly',
  'follower',
  'cautious',
] as const;
export const OccupantAiProfileSchema = z.enum(AI_PROFILE_VALUES);
export type OccupantAiProfile = z.infer<typeof OccupantAiProfileSchema>;

export const EquipmentStatModifiersSchema = z
  .object({
    might: z.number().finite().min(-50).max(50).optional(),
    agility: z.number().finite().min(-50).max(50).optional(),
    will: z.number().finite().min(-50).max(50).optional(),
  })
  .strict();
export type EquipmentStatModifiers = z.infer<typeof EquipmentStatModifiersSchema>;

export const EquipmentResourceModifiersSchema = z
  .object({
    maxHp: z.number().finite().min(-500).max(500).optional(),
    maxStamina: z.number().finite().min(-100).max(100).optional(),
  })
  .strict();
export type EquipmentResourceModifiers = z.infer<typeof EquipmentResourceModifiersSchema>;

/** Enforced `@ai-rpg-engine/equipment@4.1.0` item equipment spec (zero unenforced grantedTags/grantedVerbs). */
export const EquipmentSpecSchema = z
  .object({
    slot: EquipmentSlotSchema,
    rarity: EquipmentRaritySchema.default('common'),
    statModifiers: EquipmentStatModifiersSchema.optional(),
    resourceModifiers: EquipmentResourceModifiersSchema.optional(),
    requiredTags: z.array(z.string().min(1).max(64)).max(16).optional(),
  })
  .strict();
export type EquipmentSpec = z.infer<typeof EquipmentSpecSchema>;

export const OccupantCombatStatsSchema = z.object({
  maxHp: z.number().int().min(1).max(9999),
  maxStamina: z.number().int().min(0).max(999).default(6),
  might: z.number().int().min(0).max(100).default(3),
  agility: z.number().int().min(0).max(100).default(3),
  will: z.number().int().min(0).max(100).default(3),
});
export type OccupantCombatStats = z.infer<typeof OccupantCombatStatsSchema>;

const RPG_ITEM_KNOWN_KEYS = new Set([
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
]);

export const RpgItemDefinitionSchema = z
  .object({
    id: z.string().min(1).max(80),
    name: z.string().min(1).max(120),
    description: z.string().max(1200).optional(),
    slot: z.string().max(64).optional(),
    rarity: z.string().max(64).optional(),
    stackable: z.boolean().optional(),
    /** Marks a one-of-a-kind item (defaults merchant barter `maxPurchases` to 1). */
    unique: z.boolean().optional(),
    /** Declarative `inventory-core` consumable/use effect compiled into a registered `ItemEffect`. */
    usable: RpgItemUsableSpecSchema.optional(),
    /** Enforced Phase 12 5-slot equipment spec wired into `@ai-rpg-engine/equipment@4.1.0`. */
    equipment: EquipmentSpecSchema.optional(),
    /** Optional bounded supply hint for town-audit item lattice ('inf' for renewable/merchant sources). */
    initialSupply: z.union([z.number().int().nonnegative().max(9999), z.literal('inf')]).optional(),
    statModifiers: z.record(z.string(), z.number().finite()).optional(),
    resourceModifiers: z.record(z.string(), z.number().finite()).optional(),
    grantedTags: z.array(z.string()).max(32).optional(),
    grantedVerbs: z.array(z.string()).max(16).optional(),
    requiredTags: z.array(z.string()).max(32).optional(),
  })
  .passthrough()
  .superRefine((val, ctx) => {
    validatePassthroughExtensionKeys(val, RPG_ITEM_KNOWN_KEYS, ctx);
  });
export type RpgItemDefinition = z.infer<typeof RpgItemDefinitionSchema>;

export const RpgTriggerDefinitionSchema = z.object({
  event: z.string().min(1).max(80),
  condition: RpgConditionSpecSchema.optional(),
  effect: RpgEffectDefinitionSchema.default({ type: 'advance', params: {} }),
  /** Optional shorthand parameters for `flag-set`, `item-acquired`, `zone-entered`, `prop-state-changed`. */
  params: z.record(z.string(), RpgScalarValueSchema).optional(),
});
export type RpgTriggerDefinition = z.infer<typeof RpgTriggerDefinitionSchema>;

export const RpgQuestStageSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(120),
  description: z.string().max(1200).optional(),
  objectives: z.array(z.string().max(300)).max(16).optional(),
  triggers: z.array(RpgTriggerDefinitionSchema).max(32).optional(),
  nextStage: z.string().min(1).max(80).optional(),
  failStage: z.string().min(1).max(80).optional(),
});
export type RpgQuestStage = z.infer<typeof RpgQuestStageSchema>;

export const RpgRewardDefinitionSchema = z.object({
  type: z.string().min(1).max(64),
  params: z.record(z.string(), RpgScalarValueSchema),
});
export type RpgRewardDefinition = z.infer<typeof RpgRewardDefinitionSchema>;

const RPG_QUEST_KNOWN_KEYS = new Set([
  'id',
  'name',
  'description',
  'activeFromStart',
  'stages',
  'triggers',
  'rewards',
  'failConditions',
]);

export const RpgQuestDefinitionSchema = z
  .object({
    id: z.string().min(1).max(80),
    name: z.string().min(1).max(120),
    description: z.string().max(1200).optional(),
    /** When true, compiler synthesizes a `charter.session.boot` offer trigger so the quest starts active on new game boot. */
    activeFromStart: z.boolean().optional(),
    stages: z.array(RpgQuestStageSchema).min(1).max(32),
    triggers: z.array(RpgTriggerDefinitionSchema).max(32).optional(),
    rewards: z.array(RpgRewardDefinitionSchema).max(16).optional(),
    failConditions: z.array(RpgConditionSpecSchema).max(16).optional(),
  })
  .passthrough()
  .superRefine((val, ctx) => {
    validatePassthroughExtensionKeys(val, RPG_QUEST_KNOWN_KEYS, ctx);
  });
export type RpgQuestDefinition = z.infer<typeof RpgQuestDefinitionSchema>;

export const RpgVoiceStemSchema = z.object({
  id: z.string().min(1).max(80),
  contentKeySha256: z.string().regex(/^[a-f0-9]{64}$/),
  voiceId: z.string().min(1).max(80),
  speed: z.number().finite().min(0.5).max(2.0).default(1.0),
  relativePath: SafeRelativeAssetPathSchema,
  mimeType: z.enum(['audio/mpeg', 'audio/wav']),
  byteLength: z.number().int().positive().max(524_288),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  captionText: z.string().min(1).max(1200),
  provenance: StandeeProvenanceSchema.optional(),
});
export type RpgVoiceStem = z.infer<typeof RpgVoiceStemSchema>;

export const RpgRecordProvenanceSchema = z.object({
  source: z.enum(['world-forge', 'studio']),
  baseSha256: z.string().regex(/^[a-f0-9]{64}$/),
  editedInStudio: z.boolean().default(false),
});
export type RpgRecordProvenance = z.infer<typeof RpgRecordProvenanceSchema>;

const PROJECT_RPG_CONFIG_KNOWN_KEYS = new Set([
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
]);

export const ProjectRpgConfigSchema = z
  .object({
    enabled: z.boolean().default(true),
    seed: z.number().int().default(1),
    rulesetId: z.string().min(1).max(80).default('standard-v1'),
    playerName: z.string().min(1).max(80).default('Traveler'),
    playerStats: z.record(z.string(), z.number().finite()).optional(),
    playerCombatStats: OccupantCombatStatsSchema.partial().optional(),
    playerTags: z.array(z.string().min(1).max(64)).max(32).optional(),
    startingInventory: z.array(z.string().min(1).max(80)).max(64).optional(),
    startingFlags: z.array(LivingSafeFlagIdSchema).max(64).optional(),
    savePersistence: z.enum(['ephemeral', 'opt-in-browser']).default('opt-in-browser'),
    dialogues: z.array(RpgDialogueDefinitionSchema).max(128).default([]),
    items: z.array(RpgItemDefinitionSchema).max(256).default([]),
    quests: z.array(RpgQuestDefinitionSchema).max(64).default([]),
    voiceStems: z.array(RpgVoiceStemSchema).max(512).optional(),
    provenance: z
      .object({
        dialogues: z.record(z.string(), RpgRecordProvenanceSchema).optional(),
        items: z.record(z.string(), RpgRecordProvenanceSchema).optional(),
        quests: z.record(z.string(), RpgRecordProvenanceSchema).optional(),
        occupants: z.record(z.string(), RpgRecordProvenanceSchema).optional(),
      })
      .optional(),
  })
  .passthrough()
  .superRefine((val, ctx) => {
    validatePassthroughExtensionKeys(val, PROJECT_RPG_CONFIG_KNOWN_KEYS, ctx);
  });
export type ProjectRpgConfig = z.infer<typeof ProjectRpgConfigSchema>;
