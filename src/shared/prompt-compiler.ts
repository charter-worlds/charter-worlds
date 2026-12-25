// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/prompt-compiler.ts
// Pure deterministic compiler + linter: RoomNode -> Genie 4 WorldSeedPayload + wire events.

import type {
  SeedImagePayload,
  WorldEventImpulse,
  WorldSeedPayload,
} from '../adapters/world-model-adapter.js';
import {
  ANCHOR_HEIGHT,
  ANCHOR_MAX_BYTES,
  ANCHOR_WIDTH,
  DEFAULT_NEGATIVE_PROMPT_HINTS,
  WEBRTC_SCTP_MAX_BYTES,
  type ExitEdge,
  type RoomNode,
  type RoomOccupant,
  type WalkWorldProject,
} from './schema.js';

export const DEFAULT_MAX_PORTAL_CLAUSES = 3;
export const MIN_PORTAL_CLAUSES = 1;
export const MAX_PORTAL_CLAUSES = 6;

export interface CompileRoomOptions {
  /** Omit occupants so the compiled prompt produces a clean base architectural room anchor. */
  architecturalOnly?: boolean;
  /** Optional dynamic occupants injected from Phase 2 WorldState (appended or replacing authored ones). */
  dynamicOccupants?: RoomOccupant[];
  /** Override lighting prompt (e.g., Phase 2 time-of-day or district mood shift). */
  lightingOverride?: string;
  /** Override weather prompt (e.g., Phase 2 world pressure shift). */
  weatherOverride?: string;
  /** Optional <= 46 KB 1280x720 JPEG reference_image sibling payload. */
  seedImage?: SeedImagePayload;
  /** Maximum number of visible portal clauses included in the compiled seed (default 3, clamped 1..6). */
  maxPortalClauses?: number;
}

export interface PromptLintIssue {
  severity: 'error' | 'warning';
  code:
    | 'MISSING_POV'
    | 'MUSIC_KEYWORD_IN_AUDIO'
    | 'CAMERA_CUT_VERB'
    | 'UNSAFE_GORE_TERM'
    | 'RULE_MISSING_FAR_DISTANCE'
    | 'NPC_DOORWAY_BLOCKER'
    | 'HUB_EXITS_TRUNCATED'
    | 'MANUAL_OVERRIDE_MISSING_AUDIO'
    | 'SEED_IMAGE_TOO_LARGE'
    | 'SEED_IMAGE_BAD_DIMENSIONS'
    | 'PROMPT_OVER_WEBRTC_BUDGET'
    | 'PROMPT_EMPTY';
  message: string;
}

export interface PromptLintResult {
  ok: boolean;
  issues: PromptLintIssue[];
}

const BANNED_MUSIC_WORDS = [
  'orchestral',
  'soundtrack',
  'synth',
  'synthesizer',
  'symphony',
  'melody',
  'background music',
  'musical score',
  'epic score',
  'violin score',
  'piano score',
  'choir music',
  'bgm',
] as const;

const BANNED_CAMERA_CUT_VERBS = [
  'cut to',
  'jump cut',
  'fade to black',
  'switch camera',
  'wide establishing shot',
  'close-up shot',
  'cinematic cut',
] as const;

export interface VisualSafetyReplacement {
  readonly pattern: RegExp;
  readonly replacement: string;
  readonly impulseReplacement?: string;
}

/**
 * Single source of truth for filter-safe dark-fantasy visual descriptors shared by room seed
 * compilation/linting and live DiT impulse sanitization (`sanitizeImpulseForDiT`).
 */
export const VISUAL_SAFETY_REPLACEMENTS: readonly VisualSafetyReplacement[] = [
  { pattern: /\bash\s+ghoul\b/gi, replacement: 'cinder-clad spectral sentinel' },
  { pattern: /\bghoul\b/gi, replacement: 'spectral sentinel' },
  {
    pattern: /\bcorpses?\b/gi,
    replacement: 'ancient shrouded stone effigies',
    impulseReplacement: 'fallen armor',
  },
  { pattern: /\bviscera\b/gi, replacement: 'fallen armor' },
  { pattern: /\brotting\b/gi, replacement: 'weathered' },
  {
    pattern: /\bblood(?:y|ied|shed|stained)?\b/gi,
    replacement: 'rust-stained',
    impulseReplacement: 'crimson sparks',
  },
  {
    pattern: /\bgore\b/gi,
    replacement: 'scattered ash',
    impulseReplacement: 'fallen armor',
  },
  { pattern: /\bdecapitated\b/gi, replacement: 'shattered' },
  { pattern: /\bmutilated\b/gi, replacement: 'fractured' },
  { pattern: /\bundead\b/gi, replacement: 'spectral' },
] as const;

export function clampMaxPortalClauses(maxPortalClauses?: number): number {
  if (typeof maxPortalClauses !== 'number' || !Number.isFinite(maxPortalClauses)) {
    return DEFAULT_MAX_PORTAL_CLAUSES;
  }
  return Math.max(MIN_PORTAL_CLAUSES, Math.min(MAX_PORTAL_CLAUSES, Math.floor(maxPortalClauses)));
}

/**
 * Deterministically orders a room's connected exits before portal clause slicing:
 * 1) Building entry exits
 * 2) Exits with 3D `bakedSplat.portalAnchors`
 * 3) Unlocked exits
 * 4) Remaining (locked) exits
 * Ties preserve original declaration order in `project.exits`.
 */
export function prioritizeRoomExits(
  project: Pick<WalkWorldProject, 'exits' | 'buildings'>,
  room: Pick<RoomNode, 'id' | 'neural'>,
): ExitEdge[] {
  const roomExits = project.exits.filter(
    (e) => e.fromRoomId === room.id || (e.bidirectional && e.toRoomId === room.id),
  );
  if (roomExits.length <= 1) return roomExits;

  const buildingEntryIds = new Set(
    project.buildings
      .filter((b) => b.exteriorRoomId === room.id || b.interiorRoomId === room.id)
      .map((b) => b.entryExitId),
  );
  const portalAnchors = room.neural.bakedSplat?.portalAnchors;

  const tierOf = (exit: ExitEdge): number => {
    if (buildingEntryIds.has(exit.id)) return 0;
    if (portalAnchors && Object.hasOwn(portalAnchors, exit.id)) return 1;
    if (!exit.requiresFlag?.trim()) return 2;
    return 3;
  };

  return roomExits
    .map((exit, idx) => ({ exit, tier: tierOf(exit), idx }))
    .sort((a, b) => a.tier - b.tier || a.idx - b.idx)
    .map((entry) => entry.exit);
}

/** Replace high-false-positive gore/horror tokens with filter-safe dark-fantasy descriptors. */
export function sanitizeVisualText(text: string): string {
  let out = text;
  for (const rule of VISUAL_SAFETY_REPLACEMENTS) {
    out = out.replace(rule.pattern, rule.replacement);
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Strip music-score phrases from Foley audio cues so Genie 4 generates clean physical Foley. */
export function sanitizeFoleyCues(cues: string[]): string[] {
  return cues
    .map((cue) => {
      let cleaned = cue;
      for (const word of BANNED_MUSIC_WORDS) {
        cleaned = cleaned.replace(new RegExp(`\\b${word}\\b`, 'gi'), '').trim();
      }
      return cleaned.replace(/\s+/g, ' ').trim();
    })
    .filter((c) => c.length > 0);
}

function ensureTrailingPeriod(s: string): string {
  const trimmed = s.trim();
  if (!trimmed) return '';
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

export function compileRoomSeed(
  project: WalkWorldProject,
  roomId: string,
  options: CompileRoomOptions = {},
): WorldSeedPayload {
  const room = project.rooms.find((r) => r.id === roomId);
  if (!room) {
    throw new Error(`Room "${roomId}" not found in project "${project.id}"`);
  }

  const foleyCues = sanitizeFoleyCues(room.ambient.foleyAudioCues);
  const foleyAudioPrompt =
    foleyCues.length > 0
      ? `Audio: ${foleyCues.join(', ')}.`
      : 'Audio: Measured footsteps on weathered stone, quiet ambient draft.';

  // Manual prompt override bypasses auto-assembly when populated (or lockOverride is active)
  if (room.neural.manualPromptOverride?.trim() && room.neural.lockOverride !== false) {
    const manualText = sanitizeVisualText(room.neural.manualPromptOverride);
    return {
      roomId: room.id,
      compiledPrompt: manualText,
      foleyAudioPrompt,
      causalRules: room.neural.causalRules
        .filter((r) => r.enabled)
        .map((r) =>
          ensureTrailingPeriod(
            `Rule: Approaching ${sanitizeVisualText(r.triggerSubject)} makes ${sanitizeVisualText(r.effectDescription)}`,
          ),
        ),
      ...(options.seedImage ? { seedImage: options.seedImage } : {}),
    };
  }

  const parts: string[] = [];

  // 1. POV opening + global art direction + lighting
  const lighting = sanitizeVisualText(options.lightingOverride ?? room.ambient.lightingPrompt);
  const artDir = sanitizeVisualText(project.artDirectionPrompt);
  parts.push(
    ensureTrailingPeriod(
      `${sanitizeVisualText(room.povOpeningClause)}, rendered as ${artDir.charAt(0).toLowerCase()}${artDir.slice(1)} with ${lighting}`,
    ),
  );

  // 2. Architecture, materials & weather
  parts.push(ensureTrailingPeriod(sanitizeVisualText(room.architectureAndMaterials)));
  const weather = options.weatherOverride ?? room.ambient.weatherPrompt;
  if (weather?.trim()) {
    parts.push(ensureTrailingPeriod(sanitizeVisualText(weather)));
  }

  // 3. Connected portals & building facades so exits are visually grounded in the scene
  const prioritizedExits = prioritizeRoomExits(project, room);
  const maxPortals = clampMaxPortalClauses(options.maxPortalClauses);
  const roomBuildings = project.buildings.filter((b) => b.exteriorRoomId === room.id);
  for (const b of roomBuildings) {
    parts.push(
      ensureTrailingPeriod(
        `${sanitizeVisualText(b.facadeVisualPrompt)} rises prominently far away from me`,
      ),
    );
  }
  if (prioritizedExits.length > 0) {
    const portalClauses = prioritizedExits
      .slice(0, maxPortals)
      .map((e) => sanitizeVisualText(e.visualPortalPrompt));
    parts.push(
      ensureTrailingPeriod(
        `Visible ahead far away from me: ${portalClauses.join('; ')}`,
      ),
    );
  }

  // 4. Landmarks
  for (const lm of room.landmarks) {
    const dist = lm.distanceHint === 'far' ? 'standing far away from me' : `visible in the ${lm.distanceHint}`;
    parts.push(ensureTrailingPeriod(`${sanitizeVisualText(lm.visualPrompt)} ${dist}`));
  }

  // 5. Occupants (omitted when architecturalOnly === true for clean Phase 2 anchors)
  const effectiveOccupants: RoomOccupant[] = options.architecturalOnly
    ? []
    : options.dynamicOccupants ?? room.occupants;

  for (const occ of effectiveOccupants) {
    const waitSuffix = occ.waitForTrigger ? ' who waits until a rule is triggered' : '';
    const placement =
      occ.role === 'hostile'
        ? 'Standing motionless far away from me is'
        : 'Standing midground beside the chamber walls is';
    parts.push(
      ensureTrailingPeriod(`${placement} ${sanitizeVisualText(occ.appearancePrompt)}${waitSuffix}`),
    );
  }

  // 6. Causal Rules (placed after visual anchors)
  const causalRules: string[] = [];
  for (const rule of room.neural.causalRules) {
    if (!rule.enabled) continue;
    const subject = sanitizeVisualText(rule.triggerSubject);
    const farClause = rule.spawnFarFromPlayer && !parts.join(' ').toLowerCase().includes('far away from me')
      ? ' standing far away from me'
      : '';
    const ruleText = ensureTrailingPeriod(
      `Rule: Approaching ${subject}${farClause} makes ${sanitizeVisualText(rule.effectDescription)}`,
    );
    causalRules.push(ruleText);
    parts.push(ruleText);
  }

  // 7. Rolling-horizon exclusion guard (no deformed text signs, clocks, gauges, or HUD overlays)
  const negHints = room.neural.negativePromptHints ?? [...DEFAULT_NEGATIVE_PROMPT_HINTS];
  if (negHints.length > 0) {
    parts.push(ensureTrailingPeriod(`Avoid ${negHints.join(', ')}`));
  }

  // 8. Broadband physical Foley audio
  parts.push(foleyAudioPrompt);

  return {
    roomId: room.id,
    compiledPrompt: parts.filter(Boolean).join(' '),
    foleyAudioPrompt,
    causalRules,
    ...(options.seedImage ? { seedImage: options.seedImage } : {}),
  };
}

export function lintWorldSeed(seed: WorldSeedPayload): PromptLintResult {
  const issues: PromptLintIssue[] = [];
  const full = seed.compiledPrompt.trim();
  const lower = full.toLowerCase();

  if (!full) {
    issues.push({ severity: 'error', code: 'PROMPT_EMPTY', message: 'compiledPrompt is empty' });
  }
  if (!lower.startsWith('first-person pov')) {
    issues.push({
      severity: 'error',
      code: 'MISSING_POV',
      message: 'compiledPrompt must start with "First-person POV" for Genie 4 spatial stability',
    });
  }

  const audioSection = `${seed.foleyAudioPrompt ?? ''} ${full.slice(full.toLowerCase().indexOf('audio:'))}`.toLowerCase();
  for (const word of BANNED_MUSIC_WORDS) {
    if (new RegExp(`\\b${word}\\b`, 'i').test(audioSection)) {
      issues.push({
        severity: 'error',
        code: 'MUSIC_KEYWORD_IN_AUDIO',
        message: `Music keyword "${word}" found in audio prompt; Genie 4 requires physical contact Foley only`,
      });
    }
  }

  for (const verb of BANNED_CAMERA_CUT_VERBS) {
    if (lower.includes(verb)) {
      issues.push({
        severity: 'error',
        code: 'CAMERA_CUT_VERB',
        message: `Camera cut phrase "${verb}" fractures Genie 4 spatial continuity`,
      });
    }
  }

  for (const rule of VISUAL_SAFETY_REPLACEMENTS) {
    rule.pattern.lastIndex = 0;
    const match = rule.pattern.exec(full);
    if (match) {
      issues.push({
        severity: 'warning',
        code: 'UNSAFE_GORE_TERM',
        message: `Prompt still contains potentially filter-triggering phrase "${match[0]}"; consider replacing with "${rule.replacement}"`,
      });
    }
  }

  if ((seed.causalRules?.length ?? 0) > 0 && !lower.includes('far away from me')) {
    issues.push({
      severity: 'warning',
      code: 'RULE_MISSING_FAR_DISTANCE',
      message: 'Causal rules are present without "far away from me" spacing; triggers may fire prematurely at frame 1',
    });
  }

  if (/\b(blocking|in front of|barring)\s+(the\s+)?(door|doorway|exit|gate)\b/i.test(full)) {
    issues.push({
      severity: 'warning',
      code: 'NPC_DOORWAY_BLOCKER',
      message:
        'Placing an NPC directly in front of a doorway can trigger Genie 4 planner refusal (Exp 2A); keep waiting NPCs midground beside walls unless intentional',
    });
  }

  if (seed.seedImage) {
    if (seed.seedImage.byteLength > ANCHOR_MAX_BYTES) {
      issues.push({
        severity: 'error',
        code: 'SEED_IMAGE_TOO_LARGE',
        message: `seedImage byteLength (${seed.seedImage.byteLength}) exceeds ${ANCHOR_MAX_BYTES} byte WebRTC SCTP budget`,
      });
    }
    if (seed.seedImage.width !== ANCHOR_WIDTH || seed.seedImage.height !== ANCHOR_HEIGHT) {
      issues.push({
        severity: 'error',
        code: 'SEED_IMAGE_BAD_DIMENSIONS',
        message: `seedImage must be ${ANCHOR_WIDTH}x${ANCHOR_HEIGHT}, got ${seed.seedImage.width}x${seed.seedImage.height}`,
      });
    }
  }

  const wireBytes = measureWorldSetupWireBytes(seed);
  if (wireBytes > WEBRTC_SCTP_MAX_BYTES) {
    issues.push({
      severity: 'error',
      code: 'PROMPT_OVER_WEBRTC_BUDGET',
      message: `Serialized world_setup JSON (${wireBytes} B) exceeds ${WEBRTC_SCTP_MAX_BYTES} B WebRTC SCTP ceiling`,
    });
  }

  return {
    ok: issues.every((i) => i.severity !== 'error'),
    issues,
  };
}

/**
 * Room-aware linter built on `lintWorldSeed` that also checks hub-room portal truncation
 * (`HUB_EXITS_TRUNCATED`) and manual prompt overrides missing an `Audio:` clause
 * (`MANUAL_OVERRIDE_MISSING_AUDIO`).
 */
export function lintRoomSeed(
  project: WalkWorldProject,
  roomId: string,
  seed?: WorldSeedPayload,
  options: CompileRoomOptions = {},
): PromptLintResult {
  const room = project.rooms.find((r) => r.id === roomId);
  if (!room) {
    throw new Error(`Room "${roomId}" not found in project "${project.id}"`);
  }
  const targetSeed = seed ?? compileRoomSeed(project, roomId, options);
  const base = lintWorldSeed(targetSeed);
  const issues: PromptLintIssue[] = [...base.issues];

  const manualActive =
    Boolean(room.neural.manualPromptOverride?.trim()) && room.neural.lockOverride !== false;

  if (manualActive) {
    if (!/\baudio:/i.test(targetSeed.compiledPrompt)) {
      issues.push({
        severity: 'warning',
        code: 'MANUAL_OVERRIDE_MISSING_AUDIO',
        message: `Room "${room.id}" uses manualPromptOverride without an "Audio:" Foley clause; Genie 4 spatial audio may drift`,
      });
    }
  } else {
    const maxPortals = clampMaxPortalClauses(options.maxPortalClauses);
    const prioritized = prioritizeRoomExits(project, room);
    if (prioritized.length > maxPortals) {
      const omitted = prioritized.slice(maxPortals);
      const omittedList = omitted.map((e) => `${e.id} (${e.transitionLabel})`).join(', ');
      issues.push({
        severity: 'warning',
        code: 'HUB_EXITS_TRUNCATED',
        message: `Room "${room.id}" has ${prioritized.length} exits but maxPortalClauses=${maxPortals}; omitted exits: ${omittedList}`,
      });
    }
  }

  return {
    ok: issues.every((i) => i.severity !== 'error'),
    issues,
  };
}

/** Measure exact UTF-8 byte length of the serialized Genie 4 world_setup payload (browser + Node safe). */
export function measureWorldSetupWireBytes(seed: WorldSeedPayload): number {
  const json = JSON.stringify(formatGenie4WorldSetupPayload(seed));
  return new TextEncoder().encode(json).byteLength;
}

/** Format exact Gemini Interactions API v1beta `world_setup` client event. */
export function formatGenie4WorldSetupPayload(seed: WorldSeedPayload): {
  event_type: 'world_setup';
  world_prompt: { text: string };
  reference_image?: { mime_type: 'image/jpeg'; data: string };
} {
  return {
    event_type: 'world_setup',
    world_prompt: { text: seed.compiledPrompt },
    ...(seed.seedImage
      ? {
          reference_image: {
            mime_type: seed.seedImage.mimeType,
            data: seed.seedImage.base64Data,
          },
        }
      : {}),
  };
}

/** Format exact Gemini Interactions API v1beta `input` steering event (quote-wraps npc_speech). */
export function formatGenie4InputEvent(impulse: WorldEventImpulse): {
  event_type: 'input';
  content: Array<{ type: 'text'; text: string }>;
} {
  const cleaned = sanitizeVisualText(impulse.text);
  let wireText = cleaned;
  if (impulse.kind === 'npc_speech') {
    const unwrapped = cleaned.replace(/^"+|"+$/g, '');
    wireText = `"${unwrapped}"`;
  }
  return {
    event_type: 'input',
    content: [{ type: 'text', text: wireText }],
  };
}
