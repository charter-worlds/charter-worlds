// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/wf-importer.ts
// Pure one-way & 3-way provenance-aware importer from World Forge (.wfproject.json ProjectBundle or bare WorldProject) -> WalkWorldProject v1.

import { DEFAULT_SCIFI_ART_PRESET_ID, selectDefaultArtPreset } from './art-presets.js';
import {
  AI_PROFILE_VALUES,
  EQUIPMENT_SLOT_VALUES,
  type EquipmentRarityKey,
  type EquipmentSlotKey,
  type EquipmentSpec,
  type OccupantAiProfile,
  type OccupantCombatStats,
  type ProjectRpgConfig,
  type RpgConditionSpec,
  type RpgDialogueChoice,
  type RpgDialogueDefinition,
  type RpgDialogueNode,
  type RpgEffectDefinition,
  type RpgItemDefinition,
  type RpgQuestDefinition,
  type RpgRecordProvenance,
  type RpgScalarValue,
} from './living-schema.js';
import {
  SAFE_FLAG_ID_RE,
  type AmbientSpec,
  type BuildingSpec,
  type CausalRuleSpec,
  type DistrictSpec,
  type ExitEdge,
  type HubSpec,
  type RoomInteractable,
  type RoomLandmark,
  type RoomNode,
  type RoomOccupant,
  type WalkWorldProject,
  WalkWorldProjectSchema,
} from './schema.js';
import { canonicalizeForStateHash, sha256Utf8 } from './sha256.js';

export interface FidelityReport {
  kept: string[];
  simplified: string[];
  dropped: string[];
}

export interface WfImportResult {
  project: WalkWorldProject;
  report: FidelityReport;
}

export type WfImportErrorCode =
  | 'WF_INVALID_JSON'
  | 'WF_KIT_NOT_PROJECT'
  | 'WF_INVALID_BUNDLE'
  | 'WF_UNSUPPORTED_BUNDLE_VERSION'
  | 'WF_EMPTY_ZONES'
  | 'WF_SOURCE_MISMATCH'
  | 'WF_REIMPORT_DELETION_CONFIRM_REQUIRED';

export class WfImportError extends Error {
  readonly code: WfImportErrorCode;
  readonly statusCode: 400 | 409 | 422;
  readonly droppedRoomsWithAssets?: DroppedRoomAssetCaveat[];

  constructor(
    code: WfImportErrorCode,
    message: string,
    statusCode: 400 | 409 | 422 = 400,
    droppedRoomsWithAssets?: DroppedRoomAssetCaveat[],
  ) {
    super(message);
    this.name = 'WfImportError';
    this.code = code;
    this.statusCode = statusCode;
    this.droppedRoomsWithAssets = droppedRoomsWithAssets;
  }
}

export interface WfReimportOptions {
  /** Allow re-importing a World Forge project whose ID differs from existing.importedFrom.sourceProjectId (or into a native Studio project). */
  allowSourceMismatch?: boolean;
  /** Explicitly confirm dropping upstream-removed World Forge rooms that hold pinned anchors, baked splats, locked overrides, or Studio-edited occupants. */
  confirmDropRemovedRooms?: boolean;
}

const MAX_SUPPORTED_WF_PROJECT_BUNDLE_VERSION = 1;

interface WfZoneEntryGate {
  conditions?: string[];
  mode?: 'hard' | 'soft';
  reason?: string;
}

interface WfHazardDefinition {
  id: string;
  name?: string;
  trigger?: string;
  passable?: string;
  effects?: unknown[];
  tags?: string[];
}

interface WfTransitionEntity {
  id?: string;
  zoneId: string;
  targetZoneId: string;
  type?: 'elevator' | 'warp' | 'transporter' | 'cargo-lift' | 'stairwell' | string;
  label?: string;
  animation?: string;
  durationSeconds?: number;
  tags?: string[];
}

interface WfZoneExit {
  targetZoneId: string;
  label?: string;
  condition?: string;
}

interface WfInteractable {
  name: string;
  type?: string;
  description?: string;
}

interface WfZone {
  id: string;
  name?: string;
  tags?: string[];
  description?: string;
  gridX?: number;
  gridY?: number;
  gridWidth?: number;
  gridHeight?: number;
  neighbors?: string[];
  exits?: WfZoneExit[];
  light?: number;
  noise?: number;
  hazards?: string[];
  hazardRefs?: string[];
  entryGate?: WfZoneEntryGate;
  elevation?: number;
  elevationRange?: { floor?: number; ceiling?: number };
  parallaxLayers?: unknown[];
  skylineRef?: string;
  skyAtmosphereRef?: string;
  physicsMode?: string;
  gravityOverride?: number;
  gravityDirection?: string;
  collisionType?: string;
  interactables?: WfInteractable[];
  parentDistrictId?: string;
  timeOfDay?: string;
}

interface WfConnection {
  id?: string;
  fromZoneId: string;
  toZoneId: string;
  bidirectional?: boolean;
  kind?: string;
  label?: string;
  condition?: string;
}

interface WfDistrict {
  id: string;
  name?: string;
  zoneIds?: string[];
  tags?: string[];
  controllingFaction?: string;
  baseMetrics?: {
    commerce?: number;
    morale?: number;
    safety?: number;
    stability?: number;
  };
}

interface WfLandmark {
  id: string;
  name?: string;
  zoneId: string;
  description?: string;
  tags?: string[];
}

interface WfEntityPlacement {
  entityId: string;
  name?: string;
  zoneId: string;
  role?: string;
  spawnCondition?: string;
  dialogueId?: string;
  factionId?: string;
  faction?: string;
  aiProfile?: string;
  ai?: {
    profileId?: string;
    goals?: string[];
    fears?: string[];
  };
  stats?: Record<string, number>;
  resources?: Record<string, number>;
  combatStats?: {
    maxHp?: number;
    maxStamina?: number;
    might?: number;
    agility?: number;
    will?: number;
  };
  engageOnEntry?: boolean;
  aggroRadiusMeters?: number;
  defeatSetsFlag?: string;
  lootItemIds?: string[];
  loot?: string[];
  tags?: string[];
  custom?: Record<string, string>;
}

interface WfConditionSpec {
  type: string;
  params?: Record<string, unknown>;
}

interface WfEffectDefinition {
  type: string;
  target?: 'actor' | 'target' | 'zone';
  params?: Record<string, unknown>;
}

interface WfDialogueChoice {
  id?: string;
  text: string;
  nextNodeId: string;
  condition?: WfConditionSpec;
  effects?: WfEffectDefinition[];
}

interface WfDialogueNode {
  id?: string;
  speaker?: string;
  text?: string | Array<{ text: string; condition?: WfConditionSpec }>;
  choices?: WfDialogueChoice[];
  effects?: WfEffectDefinition[];
  nextNodeId?: string;
}

interface WfDialogue {
  id: string;
  speakers?: string[];
  entryNodeId?: string;
  nodes?: Record<string, WfDialogueNode>;
}

interface WfItemPlacement {
  itemId: string;
  name?: string;
  zoneId: string;
  container?: string;
  description?: string;
  hidden?: boolean;
  slot?: string;
  rarity?: string;
  stackable?: boolean;
  unique?: boolean;
  equipment?: {
    slot?: string;
    rarity?: string;
    statModifiers?: Record<string, number>;
    resourceModifiers?: Record<string, number>;
    requiredTags?: string[];
  };
  statModifiers?: Record<string, number>;
  resourceModifiers?: Record<string, number>;
  grantedTags?: string[];
  grantedVerbs?: string[];
  requiredTags?: string[];
  lootTableId?: string;
}

interface WfAmbientLayer {
  id: string;
  name?: string;
  zoneIds?: string[];
  type?: string;
  intensity?: number;
  color?: string;
}

interface WfBuilding {
  id: string;
  name?: string;
  buildingType?: string;
  zoneId?: string;
  interiorZoneId?: string;
  tags?: string[];
}

interface WfHub {
  id: string;
  name?: string;
  zoneId: string;
  serviceTypes?: string[];
}

interface WfSpawnPoint {
  id: string;
  zoneId: string;
  isDefault?: boolean;
}

interface WfRawProject {
  id?: string;
  name?: string;
  description?: string;
  version?: string;
  schemaVersion?: string;
  genre?: string;
  tones?: string[];
  difficulty?: string;
  narratorTone?: string;
  mode?: string;
  map?: {
    zones?: WfZone[];
    spawnPoints?: WfSpawnPoint[];
  };
  zones?: WfZone[];
  connections?: WfConnection[];
  districts?: WfDistrict[];
  landmarks?: WfLandmark[];
  entityPlacements?: WfEntityPlacement[];
  itemPlacements?: WfItemPlacement[];
  dialogues?: WfDialogue[];
  playerTemplate?: {
    name?: string;
    defaultArchetypeId?: string;
    spawnPointId?: string;
    baseStats?: Record<string, number>;
    baseResources?: Record<string, number>;
    startingInventory?: string[];
    startingEquipment?: Record<string, string>;
    tags?: string[];
    custom?: Record<string, unknown>;
  };
  spawnPoints?: WfSpawnPoint[];
  ambientLayers?: WfAmbientLayer[];
  buildings?: WfBuilding[];
  hubs?: WfHub[];
  hazardDefinitions?: WfHazardDefinition[];
  transitions?: WfTransitionEntity[];
  assets?: unknown[];
  assetPacks?: unknown[];
  // Dropped layers we explicitly report when present:
  buildCatalog?: unknown;
  progressionTrees?: unknown[];
  encounterAnchors?: unknown[];
  factionPresences?: unknown[];
  pressureHotspots?: unknown[];
  craftingStations?: unknown[];
  marketNodes?: unknown[];
  strongholds?: unknown[];
  strata?: unknown[];
  stratumLinks?: unknown[];
  tilesets?: unknown[];
  tileLayers?: unknown[];
  props?: unknown[];
  propPlacements?: unknown[];
  lootTables?: unknown[];
  presentation?: unknown;
}

export interface UnwrappedWfEnvelope {
  wf: WfRawProject;
  envelope: 'project-bundle' | 'bare-project';
  bundleVersion?: number;
  bundleName?: string;
  kitName?: string;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Validates and unwraps either a World Forge `.wfproject.json` `ProjectBundle`
 * (`{ bundleVersion: 1, ..., project: WorldProject }`) or a bare `WorldProject`,
 * while deliberately detecting and refusing `.wfkit.json` `KitBundle` starter-kit files.
 */
export function unwrapWorldForgeEnvelope(rawInput: unknown): UnwrappedWfEnvelope {
  if (!isPlainRecord(rawInput)) {
    throw new WfImportError('WF_INVALID_JSON', 'Expected a world-forge JSON object', 400);
  }

  // Detect `.wfkit.json` KitBundle envelopes (`modes`, `presetRefs`, `guideHints`, `speedPanelPresets`)
  const looksLikeKitBundle =
    Array.isArray(rawInput.modes) ||
    isPlainRecord(rawInput.presetRefs) ||
    isPlainRecord(rawInput.guideHints) ||
    isPlainRecord(rawInput.speedPanelPresets) ||
    rawInput.kind === 'kit';
  if (looksLikeKitBundle && ('bundleVersion' in rawInput || isPlainRecord(rawInput.project))) {
    throw new WfImportError(
      'WF_KIT_NOT_PROJECT',
      'Cannot import a World Forge starter kit (.wfkit.json) directly: open the kit in World Forge and export a .wfproject.json project bundle first.',
      422,
    );
  }

  // Detect `.wfproject.json` ProjectBundle envelopes emitted by World Forge `serializeProject()`
  const hasBundleDiscriminator =
    'bundleVersion' in rawInput ||
    ('project' in rawInput &&
      ('summary' in rawInput || 'dependencies' in rawInput || 'exportedAt' in rawInput));
  if (hasBundleDiscriminator) {
    if (
      typeof rawInput.bundleVersion !== 'number' ||
      !Number.isInteger(rawInput.bundleVersion)
    ) {
      throw new WfImportError(
        'WF_INVALID_BUNDLE',
        'Invalid World Forge project bundle: missing integer bundleVersion',
        400,
      );
    }
    if (
      rawInput.bundleVersion < 1 ||
      rawInput.bundleVersion > MAX_SUPPORTED_WF_PROJECT_BUNDLE_VERSION
    ) {
      throw new WfImportError(
        'WF_UNSUPPORTED_BUNDLE_VERSION',
        `Unsupported World Forge project bundleVersion ${rawInput.bundleVersion} (expected 1..${MAX_SUPPORTED_WF_PROJECT_BUNDLE_VERSION})`,
        422,
      );
    }
    if (typeof rawInput.name !== 'string' || !rawInput.name.trim()) {
      throw new WfImportError(
        'WF_INVALID_BUNDLE',
        'Invalid World Forge project bundle: bundle name is required',
        400,
      );
    }
    if (!isPlainRecord(rawInput.project)) {
      throw new WfImportError(
        'WF_INVALID_BUNDLE',
        'Invalid World Forge project bundle: nested project object is required',
        400,
      );
    }
    const deps = isPlainRecord(rawInput.dependencies) ? rawInput.dependencies : undefined;
    const kitName =
      typeof deps?.kitName === 'string' && deps.kitName.trim() ? deps.kitName.trim() : undefined;
    return {
      wf: rawInput.project as WfRawProject,
      envelope: 'project-bundle',
      bundleVersion: rawInput.bundleVersion,
      bundleName: rawInput.name.trim(),
      ...(kitName ? { kitName } : {}),
    };
  }

  return {
    wf: rawInput as WfRawProject,
    envelope: 'bare-project',
  };
}

function finiteOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

// 1. Zone Layout Mapping (world-forge v5.2.0 spatial.ts)
// Reads gridX, gridY, gridWidth, gridHeight (NEVER x, y, width, height).
export function mapWfZoneRect(z: {
  gridX?: number;
  gridY?: number;
  gridWidth?: number;
  gridHeight?: number;
}) {
  return {
    gridX: finiteOr(z.gridX, 0),
    gridY: finiteOr(z.gridY, 0),
    gridWidth: Math.max(1, finiteOr(z.gridWidth, 4)),
    gridHeight: Math.max(1, finiteOr(z.gridHeight, 4)),
  };
}

// 2. Starting Room Resolution (world-forge v5.2.0 project.ts + player-template.ts)
// project.ts has NO startingZoneId; resolve via playerTemplate.spawnPointId -> spawnPoints[].zoneId.
export function resolveStartingRoomId(wf: {
  playerTemplate?: { spawnPointId?: string };
  spawnPoints?: Array<{ id: string; zoneId: string; isDefault?: boolean }>;
  map?: {
    spawnPoints?: Array<{ id: string; zoneId: string; isDefault?: boolean }>;
    zones?: Array<{ id: string }>;
  };
  zones?: Array<{ id: string }>;
}): string {
  const zones = wf.zones ?? wf.map?.zones ?? [];
  const spawnPoints = wf.spawnPoints ?? wf.map?.spawnPoints ?? [];
  const wantedSpawnId = wf.playerTemplate?.spawnPointId;
  const matchedSpawn = wantedSpawnId
    ? spawnPoints.find((sp) => sp.id === wantedSpawnId)
    : spawnPoints.find((sp) => sp.isDefault) ?? spawnPoints[0];

  if (matchedSpawn?.zoneId && zones.some((z) => z.id === matchedSpawn.zoneId)) {
    return matchedSpawn.zoneId;
  }
  if (zones.length === 0) {
    throw new Error('Cannot import world-forge project with zero zones');
  }
  return zones[0]!.id;
}

function humanizeSlug(slug: string): string {
  return slug
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function inferScaleKind(zone: WfZone): RoomNode['scaleKind'] {
  const tags = new Set((zone.tags ?? []).map((t) => t.toLowerCase()));
  const text = `${zone.id} ${zone.name ?? ''} ${zone.description ?? ''}`.toLowerCase();
  if (tags.has('outdoor') || text.includes('courtyard') || text.includes('entrance') || text.includes('yard')) {
    return text.includes('street') || text.includes('road') || text.includes('market') ? 'street' : 'courtyard';
  }
  if (tags.has('transition') || text.includes('corridor') || text.includes('hallway') || text.includes('passage')) {
    return 'corridor';
  }
  if (text.includes('clearing') || text.includes('forest') || text.includes('trail')) {
    return 'clearing';
  }
  return 'interior-room';
}

export function inferTimeOfDay(
  zone: Pick<WfZone, 'id' | 'tags' | 'timeOfDay' | 'light'>,
): AmbientSpec['timeOfDay'] {
  const tags = new Set((zone.tags ?? []).map((t) => t.toLowerCase()));
  if (tags.has('underground') || zone.id.includes('crypt') || zone.id.includes('cellar')) {
    return 'underground';
  }
  const raw = zone.timeOfDay?.toLowerCase();
  if (raw === 'dawn' || raw === 'day' || raw === 'dusk' || raw === 'night' || raw === 'underground') {
    return raw;
  }
  const light = finiteOr(zone.light, 5);
  if (light <= 2) return 'night';
  if (light <= 6) return 'dusk';
  return 'day';
}

export function inferLightingPrompt(
  zone: Pick<WfZone, 'light'>,
  timeOfDay: AmbientSpec['timeOfDay'],
): string {
  if (timeOfDay === 'day') {
    return 'clear natural daylight illuminating weathered stone surfaces with crisp open-air shadows';
  }
  const light = finiteOr(zone.light, 5);
  if (timeOfDay === 'underground' || light <= 2) {
    return 'dim cool slate-blue shadows pierced only by faint flickering embers and lantern light';
  }
  if (light <= 5) {
    return 'cool moonlight and muted twilight slanting through high stone openings with deep chiaroscuro shadows';
  }
  return 'muted golden-amber dusk light casting long shadows across weathered stone';
}

function scienceFictionLight(time: AmbientSpec['timeOfDay']): string {
  if (time === 'day') return 'broad daylight with clear contact shadows';
  if (time === 'dusk') return 'warm work lights against the cool evening light';
  return 'low guide lights and pools of warm light at the controls';
}

function inferFoleyCues(zone: WfZone, ambientLayers: WfAmbientLayer[], sciFi: boolean): string[] {
  const tags = new Set((zone.tags ?? []).map((t) => t.toLowerCase()));
  const cues: string[] = [];

  if (sciFi) {
    cues.push('footsteps on a hard surface');
    if (!tags.has('outdoor')) cues.push('a quiet ventilation hum');
  } else if (tags.has('outdoor')) {
    cues.push('gentle evening wind rustling dry leaves');
    cues.push('footsteps on damp flagstone');
  } else if (tags.has('underground')) {
    cues.push('slow water droplets echoing in stone vaults');
    cues.push('boots scraping dusty limestone');
  } else {
    cues.push('measured footsteps echoing softly on stone flags');
    cues.push('drafty wind whispering through old stonework');
  }

  for (const layer of ambientLayers) {
    const t = (layer.type ?? '').toLowerCase();
    if (t === 'rain') cues.push(sciFi ? 'rain tapping on exposed panels' : 'steady rain pattering on stone and slate');
    else if (t === 'fog') cues.push('low cold draft moving slowly through damp air');
    else if (t === 'dust') cues.push('dry grit shifting softly in still air');
  }

  if (sciFi) return Array.from(new Set(cues));
  if (finiteOr(zone.noise, 0) >= 2 && tags.has('outdoor')) {
    cues.push('soft iron lantern flame crackle');
  } else if (!tags.has('underground')) {
    cues.push('faint tallow candle crackle');
  }

  return Array.from(new Set(cues));
}

function inferExitKind(
  conn: WfConnection,
  exitLabel: string | undefined,
  fromZone: WfZone | undefined,
  toZone: WfZone | undefined,
): { kind: ExitEdge['kind']; simplifiedMacroKind?: string } {
  const validKinds = new Set<ExitEdge['kind']>([
    'door',
    'archway',
    'stairs',
    'street',
    'gate',
    'ladder',
    'secret',
  ]);
  const rawKind = conn.kind?.toLowerCase();
  if (rawKind && validKinds.has(rawKind as ExitEdge['kind'])) {
    return { kind: rawKind as ExitEdge['kind'] };
  }
  if (rawKind && ['warp', 'docking', 'channel', 'route', 'portal', 'trail', 'road'].includes(rawKind)) {
    const mapped: ExitEdge['kind'] =
      rawKind === 'road' || rawKind === 'trail' ? 'street' : 'archway';
    return { kind: mapped, simplifiedMacroKind: rawKind };
  }

  const clue = `${exitLabel ?? ''} ${conn.label ?? ''} ${fromZone?.name ?? ''} ${toZone?.name ?? ''}`.toLowerCase();
  const toTags = new Set((toZone?.tags ?? []).map((t) => t.toLowerCase()));
  if (clue.includes('descend') || clue.includes('climb') || clue.includes('stair') || toTags.has('underground')) {
    return { kind: 'stairs' };
  }
  if (clue.includes('gate')) return { kind: 'gate' };
  if (clue.includes('door') || clue.includes('vestry')) return { kind: 'door' };
  if (clue.includes('ladder')) return { kind: 'ladder' };
  if (clue.includes('secret') || toTags.has('hidden')) return { kind: 'secret' };
  if (clue.includes('street') || clue.includes('road')) return { kind: 'street' };
  return { kind: 'archway' };
}

function mapEntityRole(role: string | undefined): RoomOccupant['role'] {
  switch (role?.toLowerCase()) {
    case 'merchant':
      return 'merchant';
    case 'companion':
      return 'companion';
    case 'guard':
      return 'guard';
    case 'enemy':
    case 'boss':
    case 'hostile':
      return 'hostile';
    case 'npc':
    case 'quest-giver':
    default:
      return 'npc';
  }
}

const VALID_AI_PROFILE_SET = new Set<string>(AI_PROFILE_VALUES);
const VALID_EQUIPMENT_SLOT_SET = new Set<string>(EQUIPMENT_SLOT_VALUES);

function clampInt(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

function finiteNum(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function mapEntityAiProfile(
  entity: WfEntityPlacement,
  mappedRole: RoomOccupant['role'],
): OccupantAiProfile | undefined {
  const raw = (entity.aiProfile ?? entity.ai?.profileId ?? entity.custom?.aiProfile ?? '')
    .trim()
    .toLowerCase();
  if (raw && VALID_AI_PROFILE_SET.has(raw)) {
    return raw as OccupantAiProfile;
  }
  if (mappedRole === 'hostile') return 'territorial';
  if (mappedRole === 'companion') return 'follower';
  return undefined;
}

function extractEntityCombatStats(
  entity: WfEntityPlacement,
  mappedRole: RoomOccupant['role'],
): OccupantCombatStats | undefined {
  const cs = entity.combatStats;
  const stats = entity.stats;
  const res = entity.resources;
  if (!cs && !stats && !res) return undefined;

  const rawMaxHp = finiteNum(cs?.maxHp ?? res?.maxHp ?? res?.hp);
  const rawMaxStam = finiteNum(cs?.maxStamina ?? res?.maxStamina ?? res?.stamina);
  const rawMight = finiteNum(cs?.might ?? stats?.might ?? stats?.vigor);
  const rawAgility = finiteNum(cs?.agility ?? stats?.agility ?? stats?.instinct);
  const rawWill = finiteNum(cs?.will ?? stats?.will);

  if (
    rawMaxHp === undefined &&
    rawMaxStam === undefined &&
    rawMight === undefined &&
    rawAgility === undefined &&
    rawWill === undefined
  ) {
    return undefined;
  }

  return {
    maxHp: clampInt(rawMaxHp ?? (mappedRole === 'hostile' ? 18 : 12), 1, 9999),
    maxStamina: clampInt(rawMaxStam ?? 6, 0, 999),
    might: clampInt(rawMight ?? (mappedRole === 'hostile' ? 4 : 3), 0, 100),
    agility: clampInt(rawAgility ?? 3, 0, 100),
    will: clampInt(rawWill ?? 3, 0, 100),
  };
}

function extractEntityEncounterMetadata(
  entity: WfEntityPlacement,
  mappedRole: RoomOccupant['role'],
): Pick<
  RoomOccupant,
  'combatStats' | 'aiProfile' | 'faction' | 'engageOnEntry' | 'aggroRadiusMeters' | 'defeatSetsFlag' | 'lootItemIds'
> {
  const combatStats = extractEntityCombatStats(entity, mappedRole);
  const aiProfile = mapEntityAiProfile(entity, mappedRole);
  const rawFaction = (entity.faction ?? entity.factionId ?? '').trim().slice(0, 64);
  const faction = rawFaction || undefined;

  const engageOnEntry =
    typeof entity.engageOnEntry === 'boolean'
      ? entity.engageOnEntry || undefined
      : entity.custom?.engageOnEntry?.trim().toLowerCase() === 'true'
        ? true
        : undefined;

  const rawAggro =
    finiteNum(entity.aggroRadiusMeters) ??
    (entity.custom?.aggroRadiusMeters ? Number(entity.custom.aggroRadiusMeters) : undefined);
  const aggroRadiusMeters =
    rawAggro !== undefined && Number.isFinite(rawAggro) && rawAggro > 0
      ? Math.max(0.5, Math.min(20, rawAggro))
      : undefined;

  const rawDefeatFlag = (entity.defeatSetsFlag ?? entity.custom?.defeatSetsFlag ?? '').trim();
  const defeatSetsFlag =
    rawDefeatFlag && SAFE_FLAG_ID_RE.test(rawDefeatFlag) ? rawDefeatFlag : undefined;

  const rawLootList = Array.isArray(entity.lootItemIds)
    ? entity.lootItemIds
    : Array.isArray(entity.loot)
      ? entity.loot
      : entity.custom?.lootItemIds
        ? entity.custom.lootItemIds.split(',')
        : [];
  const lootItemIds = Array.from(
    new Set(
      rawLootList
        .filter((x): x is string => typeof x === 'string')
        .map((x) => x.trim())
        .filter((x) => x.length > 0 && x.length <= 80),
    ),
  ).slice(0, 16);

  return {
    ...(combatStats ? { combatStats } : {}),
    ...(aiProfile ? { aiProfile } : {}),
    ...(faction ? { faction } : {}),
    ...(engageOnEntry ? { engageOnEntry } : {}),
    ...(aggroRadiusMeters !== undefined ? { aggroRadiusMeters } : {}),
    ...(defeatSetsFlag ? { defeatSetsFlag } : {}),
    ...(lootItemIds.length > 0 ? { lootItemIds } : {}),
  };
}

function toEnforcedEquipmentRarity(raw: string | undefined): EquipmentRarityKey {
  const key = (raw ?? '').trim().toLowerCase();
  if (key === 'uncommon' || key === 'rare' || key === 'relic') return key;
  if (key === 'legendary') return 'relic';
  return 'common';
}

function extractWfItemEquipment(
  item: WfItemPlacement,
  fallbackSlot?: string,
): {
  equipment?: EquipmentSpec;
  strippedUnenforcedMeta: boolean;
} {
  const strippedUnenforcedMeta = Boolean(
    (item.grantedTags && item.grantedTags.length > 0) ||
      (item.grantedVerbs && item.grantedVerbs.length > 0),
  );
  const srcSlot = (item.equipment?.slot ?? item.slot ?? fallbackSlot ?? '').trim().toLowerCase();
  if (!srcSlot || !VALID_EQUIPMENT_SLOT_SET.has(srcSlot)) {
    return { strippedUnenforcedMeta: false };
  }

  const rawStats = item.equipment?.statModifiers ?? item.statModifiers;
  const statModifiers: NonNullable<EquipmentSpec['statModifiers']> = {};
  const might = finiteNum(rawStats?.might ?? rawStats?.vigor);
  const agility = finiteNum(rawStats?.agility ?? rawStats?.instinct);
  const will = finiteNum(rawStats?.will);
  if (might !== undefined && might !== 0) statModifiers.might = Math.max(-50, Math.min(50, might));
  if (agility !== undefined && agility !== 0) {
    statModifiers.agility = Math.max(-50, Math.min(50, agility));
  }
  if (will !== undefined && will !== 0) statModifiers.will = Math.max(-50, Math.min(50, will));

  const rawRes = item.equipment?.resourceModifiers ?? item.resourceModifiers;
  const resourceModifiers: NonNullable<EquipmentSpec['resourceModifiers']> = {};
  const maxHp = finiteNum(rawRes?.maxHp ?? rawRes?.hp);
  const maxStamina = finiteNum(rawRes?.maxStamina ?? rawRes?.stamina);
  if (maxHp !== undefined && maxHp !== 0) {
    resourceModifiers.maxHp = Math.max(-500, Math.min(500, maxHp));
  }
  if (maxStamina !== undefined && maxStamina !== 0) {
    resourceModifiers.maxStamina = Math.max(-100, Math.min(100, maxStamina));
  }

  const rawReqTags = item.equipment?.requiredTags ?? item.requiredTags ?? [];
  const requiredTags = Array.from(
    new Set(
      rawReqTags
        .filter((t): t is string => typeof t === 'string')
        .map((t) => t.trim())
        .filter((t) => t.length > 0 && t.length <= 64),
    ),
  ).slice(0, 16);

  return {
    equipment: {
      slot: srcSlot as EquipmentSlotKey,
      rarity: toEnforcedEquipmentRarity(item.equipment?.rarity ?? item.rarity),
      ...(Object.keys(statModifiers).length > 0 ? { statModifiers } : {}),
      ...(Object.keys(resourceModifiers).length > 0 ? { resourceModifiers } : {}),
      ...(requiredTags.length > 0 ? { requiredTags } : {}),
    },
    strippedUnenforcedMeta,
  };
}

function buildAppearancePrompt(entity: WfEntityPlacement): string {
  const name = entity.name ?? humanizeSlug(entity.entityId);
  const role = entity.role?.toLowerCase() ?? 'npc';
  const tags = (entity.tags ?? []).map((t) => t.toLowerCase());
  const customRole = entity.custom?.companionRole;

  if (tags.includes('undead') || role === 'boss') {
    return `a tall gaunt cinder-clad spectral sentinel draped in tattered ash-gray shroud cloth with faint glowing amber eyes (${name})`;
  }
  if (role === 'companion' || customRole === 'healer') {
    return `a robed chapel brother in silver-trimmed slate vestments holding a warm brass lantern (${name})`;
  }
  if (name.toLowerCase().includes('pilgrim')) {
    return `a hooded pilgrim traveler in a patched grey wool cloak standing beside a flickering post-lantern (${name})`;
  }
  if (name.toLowerCase().includes('sister')) {
    return `a quiet hooded archivist in dark wool vestments holding bound parchment folios (${name})`;
  }
  return `a weathered dark-fantasy traveler in layered cloak and leather travel gear (${name})`;
}

function extractNodePlainText(text: WfDialogueNode['text']): string | undefined {
  if (typeof text === 'string') return text.trim() || undefined;
  if (Array.isArray(text)) {
    const first = text.find((b) => typeof b?.text === 'string' && b.text.trim().length > 0);
    return first?.text.trim() || undefined;
  }
  return undefined;
}

function resolveDialogueGreeting(
  dialogueId: string | undefined,
  dialogues: WfDialogue[],
): string | undefined {
  if (!dialogueId) return undefined;
  const dlg = dialogues.find((d) => d.id === dialogueId);
  if (!dlg?.nodes) return undefined;
  const entry = (dlg.entryNodeId ? dlg.nodes[dlg.entryNodeId] : undefined) ?? Object.values(dlg.nodes)[0];
  return extractNodePlainText(entry?.text);
}

function sanitizeScalarParams(raw: Record<string, unknown> | undefined): Record<string, RpgScalarValue> {
  const out: Record<string, RpgScalarValue> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) {
      out[k] = v;
    }
  }
  return out;
}

function sanitizeCondition(raw: WfConditionSpec | undefined): RpgConditionSpec | undefined {
  if (!raw || typeof raw.type !== 'string' || !raw.type.trim()) return undefined;
  return {
    type: raw.type.trim(),
    params: sanitizeScalarParams(raw.params),
  };
}

function sanitizeEffects(raw: WfEffectDefinition[] | undefined): RpgEffectDefinition[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const effects: RpgEffectDefinition[] = [];
  for (const ef of raw) {
    if (!ef || typeof ef.type !== 'string' || !ef.type.trim()) continue;
    effects.push({
      type: ef.type.trim(),
      ...(ef.target === 'actor' || ef.target === 'target' || ef.target === 'zone'
        ? { target: ef.target }
        : {}),
      params: sanitizeScalarParams(ef.params),
    });
  }
  return effects.length > 0 ? effects : undefined;
}

function sanitizeNumberRecord(raw: Record<string, number> | undefined): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Deterministic SHA-256 hash over a canonicalized RPG record for 3-way merge provenance tracking. */
export function computeRpgRecordSha256(record: unknown): string {
  return sha256Utf8(JSON.stringify(canonicalizeForStateHash(record)));
}

function convertWfDialogues(
  rawDialogues: WfDialogue[],
  entities: WfEntityPlacement[],
): RpgDialogueDefinition[] {
  const result: RpgDialogueDefinition[] = [];
  const seenIds = new Set<string>();

  for (const dlg of rawDialogues) {
    const id = dlg.id?.trim();
    if (!id || seenIds.has(id) || !dlg.nodes || typeof dlg.nodes !== 'object') continue;
    const nodeKeys = Object.keys(dlg.nodes);
    if (nodeKeys.length === 0) continue;
    seenIds.add(id);

    const nodes: Record<string, RpgDialogueNode> = {};
    const inferredSpeakers = new Set<string>();

    for (const key of nodeKeys) {
      const rawNode = dlg.nodes[key];
      if (!rawNode || typeof rawNode !== 'object') continue;
      const nodeId = rawNode.id?.trim() || key;
      const speaker = rawNode.speaker?.trim() || undefined;
      if (speaker) inferredSpeakers.add(speaker);

      const text: RpgDialogueNode['text'] = Array.isArray(rawNode.text)
        ? rawNode.text
            .filter((b) => typeof b?.text === 'string')
            .map((b) => ({
              text: b.text,
              ...(sanitizeCondition(b.condition) ? { condition: sanitizeCondition(b.condition) } : {}),
            }))
        : typeof rawNode.text === 'string'
          ? rawNode.text
          : '';

      const choices: RpgDialogueChoice[] | undefined =
        Array.isArray(rawNode.choices) && rawNode.choices.length > 0
          ? rawNode.choices
              .filter(
                (c) =>
                  typeof c?.text === 'string' &&
                  c.text.trim().length > 0 &&
                  typeof c?.nextNodeId === 'string' &&
                  c.nextNodeId.trim().length > 0,
              )
              .map((c, idx) => ({
                id: c.id?.trim() || `${nodeId}-choice-${idx + 1}`,
                text: c.text.trim(),
                nextNodeId: c.nextNodeId.trim(),
                ...(sanitizeCondition(c.condition) ? { condition: sanitizeCondition(c.condition) } : {}),
                ...(sanitizeEffects(c.effects) ? { effects: sanitizeEffects(c.effects) } : {}),
              }))
          : undefined;

      const effects = sanitizeEffects(rawNode.effects);
      nodes[key] = {
        id: nodeId,
        ...(speaker ? { speaker } : {}),
        text,
        ...(choices && choices.length > 0 ? { choices } : {}),
        ...(effects ? { effects } : {}),
        ...(rawNode.nextNodeId?.trim() ? { nextNodeId: rawNode.nextNodeId.trim() } : {}),
      };
    }

    const finalKeys = Object.keys(nodes);
    if (finalKeys.length === 0) continue;
    const entryNodeId =
      dlg.entryNodeId && nodes[dlg.entryNodeId] ? dlg.entryNodeId : finalKeys[0]!;

    const entitySpeakers = entities
      .filter((e) => e.dialogueId === id)
      .map((e) => e.entityId.trim())
      .filter(Boolean);
    const speakers =
      Array.isArray(dlg.speakers) && dlg.speakers.length > 0
        ? dlg.speakers.map((s) => s.trim()).filter(Boolean)
        : entitySpeakers.length > 0
          ? entitySpeakers
          : Array.from(inferredSpeakers);

    result.push({
      id,
      speakers,
      entryNodeId,
      nodes,
    });
  }

  return result;
}

function convertWfItems(
  rawItems: WfItemPlacement[],
  startingEquipSlotsByItemId?: ReadonlyMap<string, string>,
): {
  items: RpgItemDefinition[];
  equipmentCount: number;
  consumableCount: number;
  lootTableRefCount: number;
  strippedUnenforcedCount: number;
} {
  const result: RpgItemDefinition[] = [];
  const seenIds = new Set<string>();
  let equipmentCount = 0;
  let consumableCount = 0;
  let lootTableRefCount = 0;
  let strippedUnenforcedCount = 0;

  for (const item of rawItems) {
    const id = item.itemId?.trim();
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);

    if (item.slot?.trim().toLowerCase() === 'consumable') {
      consumableCount += 1;
    }
    if (item.lootTableId?.trim()) {
      lootTableRefCount += 1;
    }

    const { equipment, strippedUnenforcedMeta } = extractWfItemEquipment(
      item,
      startingEquipSlotsByItemId?.get(id),
    );
    if (equipment) equipmentCount += 1;
    if (strippedUnenforcedMeta) strippedUnenforcedCount += 1;

    const statModifiers = equipment ? undefined : sanitizeNumberRecord(item.statModifiers);
    const resourceModifiers = equipment ? undefined : sanitizeNumberRecord(item.resourceModifiers);
    result.push({
      id,
      name: item.name?.trim() || humanizeSlug(id),
      ...(item.description?.trim() ? { description: item.description.trim() } : {}),
      ...(equipment ? { slot: equipment.slot } : item.slot?.trim() ? { slot: item.slot.trim() } : {}),
      ...(equipment
        ? { rarity: equipment.rarity }
        : item.rarity?.trim()
          ? { rarity: item.rarity.trim() }
          : {}),
      ...(typeof item.stackable === 'boolean' ? { stackable: item.stackable } : {}),
      ...(typeof item.unique === 'boolean' ? { unique: item.unique } : {}),
      ...(equipment ? { equipment } : {}),
      ...(statModifiers ? { statModifiers } : {}),
      ...(resourceModifiers ? { resourceModifiers } : {}),
      ...(!equipment && item.requiredTags?.length ? { requiredTags: [...item.requiredTags] } : {}),
    });
  }

  return {
    items: result,
    equipmentCount,
    consumableCount,
    lootTableRefCount,
    strippedUnenforcedCount,
  };
}

function parseConditionFlagOrUnsupported(rawCond: string | undefined): {
  flagId?: string;
  unsupportedPredicate?: string;
} {
  const trimmed = (rawCond ?? '').trim();
  if (!trimmed || trimmed === 'always') return {};
  if (trimmed.startsWith('flag:')) {
    const candidate = trimmed.slice('flag:'.length).trim();
    if (SAFE_FLAG_ID_RE.test(candidate)) {
      return { flagId: candidate };
    }
  } else if (!trimmed.includes(':') && SAFE_FLAG_ID_RE.test(trimmed)) {
    return { flagId: trimmed };
  }
  return { unsupportedPredicate: trimmed };
}

function mapDistrictSafety(safetyMetric: number | undefined): DistrictSpec['safety'] {
  if (typeof safetyMetric !== 'number') return 'tense';
  if (safetyMetric >= 60) return 'safe';
  if (safetyMetric >= 25) return 'tense';
  return 'hostile';
}

export function importFromWorldForge(rawInput: unknown): WfImportResult {
  const unwrapped = unwrapWorldForgeEnvelope(rawInput);
  const wf = unwrapped.wf;
  const zones = wf.zones ?? wf.map?.zones ?? [];
  if (!Array.isArray(zones) || zones.length === 0) {
    throw new WfImportError(
      'WF_EMPTY_ZONES',
      'Cannot import world-forge project with zero zones',
      400,
    );
  }

  const kept: string[] = [];
  const simplified: string[] = [];
  const dropped: string[] = [];

  if (unwrapped.envelope === 'project-bundle') {
    kept.push(
      `ProjectBundle v${unwrapped.bundleVersion ?? 1} envelope unwrapped${unwrapped.kitName ? ` (kit: ${unwrapped.kitName})` : ''}`,
    );
  }

  const resolvedId = wf.id?.trim() || 'imported-world';
  const resolvedName = wf.name?.trim() || unwrapped.bundleName || 'Imported World';
  const resolvedGenre = wf.genre?.trim() || 'fantasy';
  const cleanedTones = (wf.tones ?? []).map((t) => t.trim()).filter(Boolean);
  const resolvedTones = cleanedTones.length > 0 ? cleanedTones : ['atmospheric'];
  const defaultPreset = selectDefaultArtPreset(
    `${resolvedGenre} ${resolvedName} ${resolvedId}`,
    resolvedTones,
  );
  const sciFi = defaultPreset.id === DEFAULT_SCIFI_ART_PRESET_ID;

  const startingRoomId = resolveStartingRoomId(wf);
  const dialogues = wf.dialogues ?? [];
  const ambientLayers = wf.ambientLayers ?? [];
  const landmarks = wf.landmarks ?? [];
  const entities = wf.entityPlacements ?? [];
  const items = wf.itemPlacements ?? [];
  const hazardDefs = wf.hazardDefinitions ?? [];
  const hazardById = new Map(hazardDefs.map((h) => [h.id, h]));
  const transitions = wf.transitions ?? [];

  kept.push(`zones (${zones.length}) -> rooms[] preserving 1:1 Zone.id and gridX/gridY/gridWidth/gridHeight`);
  kept.push(`startingRoomId (${startingRoomId}) via playerTemplate.spawnPointId -> spawnPoints[].zoneId`);

  // Districts
  const districts: DistrictSpec[] = (wf.districts ?? []).map((d) => ({
    id: d.id,
    name: d.name ?? humanizeSlug(d.id),
    architecturePrompt: sciFi ? `Working district of ${d.name ?? d.id}` : `weathered ${(d.tags ?? ['stone']).join(', ')} stonework`,
    moodPrompt: `${(d.tags ?? ['atmospheric']).join(', ')} atmosphere`,
    controllingFaction: d.controllingFaction,
    safety: mapDistrictSafety(d.baseMetrics?.safety),
    tags: d.tags ?? [],
  }));
  if (districts.length > 0) {
    simplified.push(`districts (${districts.length}) -> DistrictSpec (dropped economyProfile & numeric sliders)`);
  }

  const zoneById = new Map(zones.map((z) => [z.id, z]));

  // Exits from connections[] enriched by zone.exits[], conditions, entryGate, and transitions[]
  const exits: ExitEdge[] = [];
  const seenEdgeIds = new Set<string>();
  const macroKindsSimplified: string[] = [];
  let mappedExitFlagGates = 0;
  let unmappedExitConditions = 0;
  let softEntryGateCount = 0;

  // Pre-scan zone entryGates so each zone's gate predicates are accounted accurately once
  const entryGateByZoneId = new Map<
    string,
    { requiresFlag?: string; lockedMessage?: string }
  >();
  for (const z of zones) {
    const gate = z.entryGate;
    if (!gate) continue;
    const conds = Array.isArray(gate.conditions) ? gate.conditions : [];
    if (gate.mode === 'soft') {
      softEntryGateCount += 1;
      continue;
    }
    let gateFlag: string | undefined;
    for (const c of conds) {
      const parsed = parseConditionFlagOrUnsupported(c);
      if (parsed.flagId && !gateFlag) {
        gateFlag = parsed.flagId;
      } else if (parsed.unsupportedPredicate || (parsed.flagId && gateFlag)) {
        unmappedExitConditions += 1;
      }
    }
    entryGateByZoneId.set(z.id, {
      ...(gateFlag ? { requiresFlag: gateFlag } : {}),
      ...(gate.reason?.trim() ? { lockedMessage: gate.reason.trim().slice(0, 240) } : {}),
    });
  }

  for (const conn of wf.connections ?? []) {
    if (!zoneById.has(conn.fromZoneId) || !zoneById.has(conn.toZoneId)) continue;
    const id = conn.id ?? `${conn.fromZoneId}--${conn.toZoneId}`;
    if (seenEdgeIds.has(id)) continue;
    seenEdgeIds.add(id);

    const fromZone = zoneById.get(conn.fromZoneId);
    const toZone = zoneById.get(conn.toZoneId);
    const matchingExit = fromZone?.exits?.find((e) => e.targetZoneId === conn.toZoneId);
    const transitionLabel = matchingExit?.label ?? conn.label ?? `To ${toZone?.name ?? conn.toZoneId}`;
    const { kind, simplifiedMacroKind } = inferExitKind(conn, transitionLabel, fromZone, toZone);
    if (simplifiedMacroKind) macroKindsSimplified.push(simplifiedMacroKind);

    const rawCond = conn.condition?.trim() || matchingExit?.condition?.trim();
    const parsedCond = parseConditionFlagOrUnsupported(rawCond);
    if (parsedCond.unsupportedPredicate) {
      unmappedExitConditions += 1;
    }
    const destGate = entryGateByZoneId.get(conn.toZoneId);
    const requiresFlag = parsedCond.flagId ?? destGate?.requiresFlag;
    if (
      parsedCond.flagId &&
      destGate?.requiresFlag &&
      parsedCond.flagId !== destGate.requiresFlag
    ) {
      unmappedExitConditions += 1;
      dropped.push(
        `overlapping entryGate flag "${destGate.requiresFlag}" on exit "${id}" (kept primary flag "${parsedCond.flagId}")`,
      );
    }
    const lockedMessage =
      destGate?.lockedMessage ??
      (requiresFlag ? `Requires flag: ${requiresFlag}` : undefined);
    if (requiresFlag) {
      mappedExitFlagGates += 1;
    }

    const portalWord =
      kind === 'stairs'
        ? 'worn stone stairs descending'
        : kind === 'door'
          ? 'heavy weathered iron-banded wooden door'
          : kind === 'gate'
            ? 'wrought-iron archway gate'
            : 'carved stone archway passage';

    exits.push({
      id,
      fromRoomId: conn.fromZoneId,
      toRoomId: conn.toZoneId,
      bidirectional: conn.bidirectional ?? true,
      kind,
      // A topological door can be a curtain or a hatch. Let its authored label lead.
      visualPortalPrompt: sciFi ? transitionLabel : `a ${portalWord} leading ${transitionLabel.toLowerCase()}`,
      transitionLabel,
      transitionNarration: `You move ${transitionLabel.toLowerCase()} into ${toZone?.name ?? conn.toZoneId}.`,
      ...(requiresFlag ? { requiresFlag } : {}),
      ...(requiresFlag && lockedMessage ? { lockedMessage } : {}),
    });
  }

  let mappedTransitionsCount = 0;
  for (const tr of transitions) {
    if (!tr || !zoneById.has(tr.zoneId) || !zoneById.has(tr.targetZoneId)) continue;
    const toZone = zoneById.get(tr.targetZoneId);
    const trType = (tr.type ?? 'stairwell').toLowerCase();
    const kind: ExitEdge['kind'] =
      trType === 'stairwell'
        ? 'stairs'
        : trType === 'elevator' || trType === 'cargo-lift'
          ? 'ladder'
          : 'archway';
    const baseId = tr.id?.trim() || `${tr.zoneId}--${tr.targetZoneId}--${trType}`;
    const edgeId = seenEdgeIds.has(baseId) ? `transition-${baseId}` : baseId;
    if (seenEdgeIds.has(edgeId)) continue;
    seenEdgeIds.add(edgeId);

    const destGate = entryGateByZoneId.get(tr.targetZoneId);
    const transitionLabel =
      tr.label?.trim() || `${humanizeSlug(trType)} to ${toZone?.name ?? tr.targetZoneId}`;
    if (destGate?.requiresFlag) mappedExitFlagGates += 1;

    exits.push({
      id: edgeId,
      fromRoomId: tr.zoneId,
      toRoomId: tr.targetZoneId,
      bidirectional: false,
      kind,
      visualPortalPrompt: `a ${humanizeSlug(trType)} leading toward ${toZone?.name ?? tr.targetZoneId}`,
      transitionLabel,
      transitionNarration: `You take ${transitionLabel.toLowerCase()} into ${toZone?.name ?? tr.targetZoneId}.`,
      ...(destGate?.requiresFlag ? { requiresFlag: destGate.requiresFlag } : {}),
      ...(destGate?.requiresFlag && destGate.lockedMessage
        ? { lockedMessage: destGate.lockedMessage }
        : {}),
    });
    mappedTransitionsCount += 1;
  }

  if (exits.length > 0) {
    kept.push(
      `connections (${exits.length - mappedTransitionsCount}) -> exits[] enriched with zone.exits[] labels${mappedExitFlagGates > 0 ? ` (${mappedExitFlagGates} flag gate(s) mapped to ExitEdge.requiresFlag)` : ''}`,
    );
  }
  if (mappedTransitionsCount > 0) {
    simplified.push(
      `transitions (${mappedTransitionsCount}) -> one-way ExitEdge[] (dropped animation/durationSeconds sequencer metadata)`,
    );
  }
  if (unmappedExitConditions > 0 || softEntryGateCount > 0) {
    simplified.push(
      `connection/entryGate conditions (${unmappedExitConditions} non-flag predicate(s), ${softEntryGateCount} soft advisory gate(s) not enforced in 1.x)`,
    );
  }
  if (macroKindsSimplified.length > 0) {
    simplified.push(`macro connection kinds (${macroKindsSimplified.join(', ')}) collapsed to walkable kinds`);
  }

  let totalHazardRefs = 0;
  let zone25dPhysicsCount = 0;
  let skippedNeverSpawnCount = 0;
  let conditionalSpawnCount = 0;

  // Rooms
  const rooms: RoomNode[] = zones.map((z) => {
    const scaleKind = inferScaleKind(z);
    const timeOfDay = inferTimeOfDay(z);
    const boundAmbient = ambientLayers.filter((a) => a.zoneIds?.includes(z.id));
    const fogLayer = boundAmbient.find((a) => a.type === 'fog');
    const rainLayer = boundAmbient.find((a) => a.type === 'rain');
    const resolvedTypedHazards = (z.hazardRefs ?? [])
      .map((id) => hazardById.get(id))
      .filter((h): h is WfHazardDefinition => Boolean(h));
    totalHazardRefs += (z.hazardRefs ?? []).length;

    if (
      z.elevation !== undefined ||
      z.elevationRange !== undefined ||
      (z.parallaxLayers && z.parallaxLayers.length > 0) ||
      Boolean(z.skylineRef) ||
      Boolean(z.skyAtmosphereRef) ||
      Boolean(z.physicsMode) ||
      z.gravityOverride !== undefined ||
      Boolean(z.gravityDirection) ||
      Boolean(z.collisionType)
    ) {
      zone25dPhysicsCount += 1;
    }

    let weatherPrompt: string | undefined;
    if (fogLayer) {
      const pct = Math.round(finiteOr(fogLayer.intensity, 0.5) * 100);
      weatherPrompt = `dense knee-high silver-gray ${humanizeSlug(fogLayer.name ?? 'fog').toLowerCase()} curling slowly at ${pct} percent cover across the floor slabs`;
    } else if (rainLayer) {
      weatherPrompt = sciFi ? 'light drizzle on exposed surfaces' : 'light steady drizzle dampening weathered stone surfaces';
    } else if (resolvedTypedHazards.length > 0) {
      const hazardNames = resolvedTypedHazards
        .map((h) => (h.name?.trim() || humanizeSlug(h.id)).toLowerCase())
        .join(' and ');
      weatherPrompt = sciFi ? hazardNames : `lingering ${hazardNames} drifting across damp stone floors`;
    } else if ((z.hazards ?? []).length > 0) {
      weatherPrompt = sciFi ? undefined : 'drifting ancient dust and damp subterranean chill in the air';
    }

    const roomLandmarks: RoomLandmark[] = landmarks
      .filter((l) => l.zoneId === z.id)
      .map((l) => ({
        id: l.id,
        name: l.name ?? humanizeSlug(l.id),
        visualPrompt: l.description ? `${l.name ?? humanizeSlug(l.id)}: ${l.description}` : l.name ?? humanizeSlug(l.id),
        distanceHint: 'far',
      }));

    const roomOccupants: RoomOccupant[] = entities
      .filter((e) => {
        if (e.zoneId !== z.id) return false;
        const cond = e.spawnCondition?.trim();
        if (cond === 'never') {
          skippedNeverSpawnCount += 1;
          return false;
        }
        if (cond && cond !== 'always') {
          conditionalSpawnCount += 1;
        }
        return true;
      })
      .map((e) => {
        const mappedRole = mapEntityRole(e.role);
        const encounterMeta = extractEntityEncounterMetadata(e, mappedRole);
        return {
          id: e.entityId,
          name: e.name ?? humanizeSlug(e.entityId),
          role: mappedRole,
          appearancePrompt: buildAppearancePrompt(e),
          waitForTrigger: true,
          greetingDialogue: resolveDialogueGreeting(e.dialogueId, dialogues),
          ...(e.dialogueId?.trim() ? { dialogueId: e.dialogueId.trim() } : {}),
          engineEntityId: e.entityId,
          ...encounterMeta,
        };
      });

    const roomInteractables: RoomInteractable[] = (z.interactables ?? []).map((ia, idx) => {
      const label = humanizeSlug(ia.name);
      return {
        id: `${z.id}-ia-${idx + 1}-${ia.name}`,
        name: label,
        visualPrompt: ia.description ? `${label} (${ia.description})` : `a weathered ${label}`,
        distanceHint: 'far',
        actionKey: idx === 0 ? 'KeyE' : undefined,
        actionLabel: `${ia.type ?? 'inspect'} ${label}`,
        engineInteractableId: ia.name,
      };
    });

    // Add visible non-hidden items as midground/far interactables
    for (const item of items.filter((it) => it.zoneId === z.id && !it.hidden)) {
      const label = item.name ?? humanizeSlug(item.itemId);
      roomInteractables.push({
        id: `${z.id}-item-${item.itemId}`,
        name: label,
        visualPrompt: item.description ? `${label}: ${item.description}` : label,
        distanceHint: 'midground',
        engineInteractableId: item.itemId,
      });
    }

    // Auto-scaffold one grounded causal Rule: from primary landmark or first interactable
    const causalRules: CausalRuleSpec[] = [];
    const primaryLandmark = roomLandmarks[0];
    const primaryInteractable = roomInteractables[0];
    if (primaryLandmark) {
      causalRules.push({
        id: `${z.id}-rule-landmark`,
        triggerSubject: primaryLandmark.name,
        effectDescription: sciFi
          ? `a passing band of light catches ${primaryLandmark.name}`
          : `dormant tallow candles along ${primaryLandmark.name} flare to life with warm golden light and a soft flint spark sound`,
        spawnFarFromPlayer: true,
        enabled: true,
      });
    } else if (primaryInteractable) {
      causalRules.push({
        id: `${z.id}-rule-interactable`,
        triggerSubject: primaryInteractable.name,
        effectDescription: sciFi
          ? `a small status light comes on beside ${primaryInteractable.name}`
          : `the ${primaryInteractable.name} shifts with a resonant iron-and-stone creak as lantern light catches its carved surface`,
        spawnFarFromPlayer: true,
        enabled: true,
      });
    }

    const resolvedRoomName = z.name?.trim() || humanizeSlug(z.id) || 'Room';
    const povPrefix =
      scaleKind === 'courtyard' || scaleKind === 'street'
        ? `First-person POV standing outside ${resolvedRoomName.toLowerCase()}`
        : !sciFi && timeOfDay === 'underground'
          ? `First-person POV at the foot of worn stone stairs inside ${resolvedRoomName.toLowerCase()}`
          : `First-person POV standing just inside ${resolvedRoomName.toLowerCase()}`;

    return {
      id: z.id,
      name: resolvedRoomName,
      scaleKind,
      districtId: z.parentDistrictId,
      graphRect: mapWfZoneRect(z),
      povOpeningClause: povPrefix,
      architectureAndMaterials: z.description?.trim() || (sciFi
        ? `Fitted panels and worn working surfaces in ${resolvedRoomName}.`
        : `Weathered stone architecture of ${resolvedRoomName}.`),
      ambient: {
        timeOfDay,
        lightingPrompt: sciFi ? scienceFictionLight(timeOfDay) : inferLightingPrompt(z, timeOfDay),
        weatherPrompt,
        foleyAudioCues: inferFoleyCues(z, boundAmbient, sciFi),
      },
      landmarks: roomLandmarks,
      occupants: roomOccupants,
      interactables: roomInteractables,
      neural: {
        causalRules,
      },
    };
  });

  const rawStartingEquip = isPlainRecord(wf.playerTemplate?.startingEquipment)
    ? wf.playerTemplate!.startingEquipment!
    : undefined;
  const startingEquipSlotsByItemId = new Map<string, string>();
  const startingEquipItemIds: string[] = [];
  if (rawStartingEquip) {
    for (const [slotKey, itemIdRaw] of Object.entries(rawStartingEquip)) {
      if (typeof itemIdRaw !== 'string') continue;
      const itemId = itemIdRaw.trim();
      if (!itemId) continue;
      startingEquipItemIds.push(itemId);
      if (!startingEquipSlotsByItemId.has(itemId)) {
        startingEquipSlotsByItemId.set(itemId, slotKey.trim().toLowerCase());
      }
    }
  }

  const rpgDialogues = convertWfDialogues(dialogues, entities);
  const convertedItems = convertWfItems(items, startingEquipSlotsByItemId);
  const rpgItems = convertedItems.items;
  const allImportedOccupants = rooms.flatMap((r) => r.occupants);
  const combatMappedOccupantCount = allImportedOccupants.filter(
    (occ) =>
      Boolean(
        occ.combatStats ||
          occ.aiProfile ||
          occ.faction ||
          occ.engageOnEntry ||
          occ.aggroRadiusMeters !== undefined ||
          occ.defeatSetsFlag ||
          (occ.lootItemIds && occ.lootItemIds.length > 0),
      ),
  ).length;
  const combinedStartingInventory = Array.from(
    new Set([
      ...(wf.playerTemplate?.startingInventory ?? [])
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim())
        .filter(Boolean),
      ...startingEquipItemIds,
    ]),
  ).slice(0, 64);

  let rpgConfig: ProjectRpgConfig | undefined;
  if (
    rpgDialogues.length > 0 ||
    rpgItems.length > 0 ||
    combatMappedOccupantCount > 0 ||
    combinedStartingInventory.length > 0
  ) {
    const dialogueProvenance: Record<string, RpgRecordProvenance> = {};
    for (const d of rpgDialogues) {
      dialogueProvenance[d.id] = {
        source: 'world-forge',
        baseSha256: computeRpgRecordSha256(d),
        editedInStudio: false,
      };
    }
    const itemProvenance: Record<string, RpgRecordProvenance> = {};
    for (const it of rpgItems) {
      itemProvenance[it.id] = {
        source: 'world-forge',
        baseSha256: computeRpgRecordSha256(it),
        editedInStudio: false,
      };
    }
    const occIdCounts = new Map<string, number>();
    for (const room of rooms) {
      for (const occ of room.occupants) {
        occIdCounts.set(occ.id, (occIdCounts.get(occ.id) ?? 0) + 1);
      }
    }
    const occupantProvenance: Record<string, RpgRecordProvenance> = {};
    for (const room of rooms) {
      for (const occ of room.occupants) {
        const provKey = (occIdCounts.get(occ.id) ?? 0) > 1 ? `${room.id}::${occ.id}` : occ.id;
        occupantProvenance[provKey] = {
          source: 'world-forge',
          baseSha256: computeRpgRecordSha256(occ),
          editedInStudio: false,
        };
      }
    }
    const playerStats = sanitizeNumberRecord(wf.playerTemplate?.baseStats);
    const playerRes = sanitizeNumberRecord(wf.playerTemplate?.baseResources);
    const playerCombatStats: Partial<OccupantCombatStats> = {};
    const pMaxHp = finiteNum(playerRes?.maxHp ?? playerRes?.hp);
    const pMaxStam = finiteNum(playerRes?.maxStamina ?? playerRes?.stamina);
    const pMight = finiteNum(playerStats?.might ?? playerStats?.vigor);
    const pAgility = finiteNum(playerStats?.agility ?? playerStats?.instinct);
    const pWill = finiteNum(playerStats?.will);
    if (pMaxHp !== undefined) playerCombatStats.maxHp = clampInt(pMaxHp, 1, 9999);
    if (pMaxStam !== undefined) playerCombatStats.maxStamina = clampInt(pMaxStam, 0, 999);
    if (pMight !== undefined) playerCombatStats.might = clampInt(pMight, 0, 100);
    if (pAgility !== undefined) playerCombatStats.agility = clampInt(pAgility, 0, 100);
    if (pWill !== undefined) playerCombatStats.will = clampInt(pWill, 0, 100);
    const playerTags = Array.from(
      new Set(
        (wf.playerTemplate?.tags ?? [])
          .filter((t): t is string => typeof t === 'string')
          .map((t) => t.trim())
          .filter((t) => t.length > 0 && t.length <= 64),
      ),
    ).slice(0, 32);
    rpgConfig = {
      enabled: true,
      seed: 1,
      rulesetId: 'standard-v1',
      playerName: wf.playerTemplate?.name?.trim() || 'Traveler',
      ...(playerStats ? { playerStats } : {}),
      ...(Object.keys(playerCombatStats).length > 0 ? { playerCombatStats } : {}),
      ...(playerTags.length > 0 ? { playerTags } : {}),
      ...(combinedStartingInventory.length > 0
        ? { startingInventory: combinedStartingInventory }
        : {}),
      savePersistence: 'opt-in-browser',
      dialogues: rpgDialogues,
      items: rpgItems,
      quests: [],
      provenance: {
        ...(Object.keys(dialogueProvenance).length > 0 ? { dialogues: dialogueProvenance } : {}),
        ...(Object.keys(itemProvenance).length > 0 ? { items: itemProvenance } : {}),
        ...(Object.keys(occupantProvenance).length > 0 ? { occupants: occupantProvenance } : {}),
      },
    };
  }

  if (landmarks.length > 0) kept.push(`landmarks (${landmarks.length})`);
  if (entities.length > 0) {
    if (combatMappedOccupantCount > 0) {
      kept.push(
        `entityPlacements (${allImportedOccupants.length}) -> RoomOccupant[] (${combatMappedOccupantCount} with combatStats/aiProfile/faction + baseSha256 provenance)`,
      );
    } else if (allImportedOccupants.length > 0) {
      simplified.push(`entityPlacements (${allImportedOccupants.length}) -> RoomOccupant[]`);
    }
  }
  if (skippedNeverSpawnCount > 0) {
    simplified.push(
      `omitted ${skippedNeverSpawnCount} entityPlacement(s) with spawnCondition="never"`,
    );
  }
  if (conditionalSpawnCount > 0) {
    simplified.push(
      `entityPlacements.spawnCondition (${conditionalSpawnCount}) imported unconditionally (runtime spawn gating not enforced in 1.x)`,
    );
  }
  if (startingEquipItemIds.length > 0) {
    simplified.push(
      `playerTemplate.startingEquipment (${startingEquipItemIds.length} slot binding(s)) merged into startingInventory (equip in Bag)`,
    );
  }
  if (ambientLayers.length > 0) kept.push(`ambientLayers (${ambientLayers.length}) -> AmbientSpec weather & Foley`);
  if (rpgDialogues.length > 0) {
    kept.push(`dialogues (${rpgDialogues.length}) -> project.rpg.dialogues[] with baseSha256 provenance`);
  }
  if (rpgItems.length > 0) {
    kept.push(
      `itemPlacements (${rpgItems.length}) -> project.rpg.items[] (${convertedItems.equipmentCount} enforced 5-slot equipment) with baseSha256 provenance`,
    );
  }
  if (convertedItems.consumableCount > 0) {
    simplified.push(
      `itemPlacements slot="consumable" (${convertedItems.consumableCount}) preserved as inventory items`,
    );
  }
  if (convertedItems.lootTableRefCount > 0) {
    dropped.push(
      `itemPlacements.lootTableId (${convertedItems.lootTableRefCount} weighted loot roll binding(s))`,
    );
  }
  if (convertedItems.strippedUnenforcedCount > 0) {
    simplified.push(
      `omitted unenforced grantedTags/grantedVerbs on ${convertedItems.strippedUnenforcedCount} equipment item(s) (4.1.0 live fields only)`,
    );
  }

  // Buildings & Hubs
  const buildings: BuildingSpec[] = [];
  let synthesizedBuildingExitCount = 0;
  for (const b of wf.buildings ?? []) {
    if (!b.zoneId || !b.interiorZoneId) continue;
    if (!zoneById.has(b.zoneId) || !zoneById.has(b.interiorZoneId)) continue;
    const matchingExit = exits.find(
      (e) =>
        (e.fromRoomId === b.zoneId && e.toRoomId === b.interiorZoneId) ||
        (e.bidirectional && e.fromRoomId === b.interiorZoneId && e.toRoomId === b.zoneId),
    );
    const buildingName = b.name ?? humanizeSlug(b.id);
    let entryExitId = matchingExit?.id;
    if (!entryExitId) {
      const baseId = `${b.zoneId}--${b.interiorZoneId}`;
      entryExitId = seenEdgeIds.has(baseId) ? `building-${b.id}--${baseId}` : baseId;
      seenEdgeIds.add(entryExitId);
      const interiorZone = zoneById.get(b.interiorZoneId);
      const destGate = entryGateByZoneId.get(b.interiorZoneId);
      const requiresFlag = destGate?.requiresFlag;
      const lockedMessage =
        destGate?.lockedMessage ??
        (requiresFlag ? `Requires flag: ${requiresFlag}` : undefined);
      exits.push({
        id: entryExitId,
        fromRoomId: b.zoneId,
        toRoomId: b.interiorZoneId,
        bidirectional: true,
        kind: 'door',
        visualPortalPrompt: `a weathered doorway entering ${buildingName}`,
        transitionLabel: `Enter ${buildingName}`,
        transitionNarration: `You step through the entrance of ${buildingName} into ${interiorZone?.name ?? b.interiorZoneId}.`,
        ...(requiresFlag ? { requiresFlag } : {}),
        ...(requiresFlag && lockedMessage ? { lockedMessage } : {}),
      });
      synthesizedBuildingExitCount += 1;
    }
    buildings.push({
      id: b.id,
      name: buildingName,
      exteriorRoomId: b.zoneId,
      interiorRoomId: b.interiorZoneId,
      entryExitId,
      facadeVisualPrompt: `the weathered exterior facade of ${buildingName} (${b.buildingType ?? 'building'})`,
    });
  }
  if (buildings.length > 0) kept.push(`buildings (${buildings.length}) -> BuildingSpec[]`);
  if (synthesizedBuildingExitCount > 0) {
    simplified.push(
      `synthesized ${synthesizedBuildingExitCount} missing building entry ExitEdge(s) for buildings without explicit connections`,
    );
  }

  const hubs: HubSpec[] = (wf.hubs ?? [])
    .filter((h) => zoneById.has(h.zoneId))
    .map((h) => ({
      id: h.id,
      name: h.name ?? humanizeSlug(h.id),
      roomId: h.zoneId,
      services: h.serviceTypes ?? [],
    }));
  if (hubs.length > 0) kept.push(`hubs (${hubs.length}) -> HubSpec[]`);

  // Honest drop accounting across all World Forge 5.x layers
  const droppableFields: Array<[keyof WfRawProject, string]> = [
    ['difficulty', 'difficulty'],
    ['narratorTone', 'narratorTone'],
    ['buildCatalog', 'buildCatalog'],
    ['progressionTrees', 'progressionTrees'],
    ['encounterAnchors', 'encounterAnchors'],
    ['factionPresences', 'factionPresences'],
    ['pressureHotspots', 'pressureHotspots'],
    ['craftingStations', 'craftingStations'],
    ['marketNodes', 'marketNodes'],
    ['strongholds', 'strongholds'],
    ['strata', 'strata'],
    ['stratumLinks', 'stratumLinks'],
    ['tilesets', 'tilesets'],
    ['tileLayers', 'tileLayers'],
    ['props', 'props'],
    ['propPlacements', 'propPlacements'],
    ['assets', 'assets'],
    ['assetPacks', 'assetPacks'],
    ['lootTables', 'lootTables'],
    ['presentation', 'WorldPresentation (dimetric 2:1 layer)'],
  ];
  for (const [key, label] of droppableFields) {
    const val = wf[key];
    const isPopulated = Array.isArray(val)
      ? val.length > 0
      : typeof val === 'string'
        ? val.trim().length > 0
        : Boolean(val);
    if (isPopulated) {
      dropped.push(label);
    }
  }
  if (wf.playerTemplate?.defaultArchetypeId?.trim()) {
    dropped.push('playerTemplate.defaultArchetypeId');
  }
  if (
    isPlainRecord(wf.playerTemplate?.custom) &&
    Object.keys(wf.playerTemplate.custom).length > 0
  ) {
    dropped.push('playerTemplate.custom');
  }
  const entityAiGoalsCount = entities.filter(
    (e) => Array.isArray(e.ai?.goals) && e.ai.goals.some((g) => typeof g === 'string' && g.trim().length > 0),
  ).length;
  if (entityAiGoalsCount > 0) {
    dropped.push(`entityPlacements.ai.goals (${entityAiGoalsCount} entity placement(s))`);
  }
  const entityAiFearsCount = entities.filter(
    (e) => Array.isArray(e.ai?.fears) && e.ai.fears.some((f) => typeof f === 'string' && f.trim().length > 0),
  ).length;
  if (entityAiFearsCount > 0) {
    dropped.push(`entityPlacements.ai.fears (${entityAiFearsCount} entity placement(s))`);
  }
  const itemContainerCount = items.filter((it) => Boolean(it.container?.trim())).length;
  if (itemContainerCount > 0) {
    dropped.push(`itemPlacements.container (${itemContainerCount} container binding(s))`);
  }
  const transitionTagsCount = transitions.filter(
    (tr) => Array.isArray(tr?.tags) && tr.tags.some((t) => typeof t === 'string' && t.trim().length > 0),
  ).length;
  if (transitionTagsCount > 0) {
    dropped.push(`transitions.tags (${transitionTagsCount} transition(s))`);
  }
  if (hazardDefs.length > 0 || totalHazardRefs > 0) {
    simplified.push(
      `hazardDefinitions (${hazardDefs.length} definition(s), ${totalHazardRefs} zone ref(s)) -> atmospheric cues only`,
    );
    dropped.push('hazardDefinitions (runtime damage/status/passability ticks)');
  }
  if (zone25dPhysicsCount > 0) {
    dropped.push(
      `zone 2.5D/physics hints on ${zone25dPhysicsCount} zone(s) (elevation/parallaxLayers/skylineRef/physicsMode)`,
    );
  }

  const sourceHash = computeDeterministicSourceHash(JSON.stringify(wf));
  const report: FidelityReport = { kept, simplified, dropped };

  // Never fabricate "5.2.0" when WorldProject.schemaVersion is omitted (pre-stamp 4.x or unversioned JSON)
  const resolvedWfVersion = wf.schemaVersion?.trim() || 'unversioned';
  const sourceRoomIds = rooms.map((r) => r.id);

  // Stamp deterministic baseSha256 provenance for world-structure collections & room details
  const exitProvenance: Record<string, RpgRecordProvenance> = {};
  for (const e of exits) {
    exitProvenance[e.id] = {
      source: 'world-forge',
      baseSha256: computeRpgRecordSha256(e),
      editedInStudio: false,
    };
  }
  const buildingProvenance: Record<string, RpgRecordProvenance> = {};
  for (const b of buildings) {
    buildingProvenance[b.id] = {
      source: 'world-forge',
      baseSha256: computeRpgRecordSha256(b),
      editedInStudio: false,
    };
  }
  const hubProvenance: Record<string, RpgRecordProvenance> = {};
  for (const h of hubs) {
    hubProvenance[h.id] = {
      source: 'world-forge',
      baseSha256: computeRpgRecordSha256(h),
      editedInStudio: false,
    };
  }
  const roomAmbientProvenance: Record<string, RpgRecordProvenance> = {};
  const roomInteractablesProvenance: Record<string, RpgRecordProvenance> = {};
  const roomLandmarksProvenance: Record<string, RpgRecordProvenance> = {};
  for (const room of rooms) {
    roomAmbientProvenance[room.id] = {
      source: 'world-forge',
      baseSha256: computeRpgRecordSha256(room.ambient),
      editedInStudio: false,
    };
    for (const ia of room.interactables) {
      roomInteractablesProvenance[`${room.id}::${ia.id}`] = {
        source: 'world-forge',
        baseSha256: computeRpgRecordSha256(ia),
        editedInStudio: false,
      };
    }
    for (const lm of room.landmarks) {
      roomLandmarksProvenance[`${room.id}::${lm.id}`] = {
        source: 'world-forge',
        baseSha256: computeRpgRecordSha256(lm),
        editedInStudio: false,
      };
    }
  }

  const project: WalkWorldProject = WalkWorldProjectSchema.parse({
    schemaVersion: '1.0.0',
    id: resolvedId,
    name: resolvedName,
    genre: resolvedGenre,
    tones: resolvedTones,
    artPresetId: defaultPreset.id,
    artDirectionPrompt: defaultPreset.artDirectionPrompt,
    startingRoomId,
    districts,
    rooms,
    exits,
    buildings,
    hubs,
    ...(rpgConfig ? { rpg: rpgConfig } : {}),
    importedFrom: {
      format: 'world-forge',
      sourceProjectId: wf.id?.trim() || 'unknown',
      sourceHash,
      worldForgeVersion: resolvedWfVersion,
      envelope: unwrapped.envelope,
      ...(unwrapped.bundleVersion !== undefined
        ? { bundleVersion: unwrapped.bundleVersion }
        : {}),
      sourceRoomIds,
      importedAt: new Date().toISOString(),
      fidelity: report,
      provenance: {
        ...(Object.keys(exitProvenance).length > 0 ? { exits: exitProvenance } : {}),
        ...(Object.keys(buildingProvenance).length > 0 ? { buildings: buildingProvenance } : {}),
        ...(Object.keys(hubProvenance).length > 0 ? { hubs: hubProvenance } : {}),
        ...(Object.keys(roomAmbientProvenance).length > 0
          ? { roomAmbient: roomAmbientProvenance }
          : {}),
        ...(Object.keys(roomInteractablesProvenance).length > 0
          ? { roomInteractables: roomInteractablesProvenance }
          : {}),
        ...(Object.keys(roomLandmarksProvenance).length > 0
          ? { roomLandmarks: roomLandmarksProvenance }
          : {}),
      },
    },
  });

  return { project, report };
}

/** Pure browser+Node deterministic 64-bit FNV-1a hex hash for non-destructive re-import tracking. */
function computeDeterministicSourceHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export type ReimportConflictKind =
  | 'dialogue'
  | 'item'
  | 'quest'
  | 'occupant'
  | 'interactable'
  | 'landmark'
  | 'ambient'
  | 'exit'
  | 'building'
  | 'hub';

export interface RpgReimportConflict {
  kind: ReimportConflictKind;
  id: string;
  reason: 'modified-in-both-studio-and-world-forge';
  resolution: 'kept-studio';
  baseSha256: string;
  studioSha256: string;
  incomingSha256: string;
}

export interface DroppedRoomAssetCaveat {
  roomId: string;
  roomName: string;
  hasAnchors: boolean;
  hasBakedSplat: boolean;
  studioOccupantIds: string[];
}

export interface WfMergeResult extends WfImportResult {
  preservedAnchors: number;
  preservedOverrides: number;
  preservedStudioRooms: number;
  preservedRpgRecords: number;
  fastForwardedRpgRecords: number;
  mergeConflicts: RpgReimportConflict[];
  droppedRoomsWithAssets: DroppedRoomAssetCaveat[];
}

function mergeRpgRecordCollection<T extends { id: string }>(
  kind: ReimportConflictKind,
  existingList: readonly T[],
  incomingList: readonly T[],
  existingProvenance: Record<string, RpgRecordProvenance> | undefined,
  conflicts: RpgReimportConflict[],
): {
  merged: T[];
  provenance: Record<string, RpgRecordProvenance>;
  preservedCount: number;
  fastForwardedCount: number;
} {
  const existingById = new Map(existingList.map((r) => [r.id, r]));
  const incomingById = new Map(incomingList.map((r) => [r.id, r]));
  const merged: T[] = [];
  const provenance: Record<string, RpgRecordProvenance> = {};
  let preservedCount = 0;
  let fastForwardedCount = 0;
  const handled = new Set<string>();

  // 1. Process incoming records in deterministic incoming order
  for (const incomingRec of incomingList) {
    const id = incomingRec.id;
    handled.add(id);
    const incomingHash = computeRpgRecordSha256(incomingRec);
    const prevRec = existingById.get(id);
    if (!prevRec) {
      merged.push(incomingRec);
      provenance[id] = {
        source: 'world-forge',
        baseSha256: incomingHash,
        editedInStudio: false,
      };
      continue;
    }

    const prevHash = computeRpgRecordSha256(prevRec);
    const prov = existingProvenance?.[id];

    if (prevHash === incomingHash) {
      merged.push(incomingRec);
      provenance[id] = {
        source: prov?.source ?? 'world-forge',
        baseSha256: incomingHash,
        editedInStudio: false,
      };
      continue;
    }

    const studioEdited = prov
      ? prov.source === 'studio' || prov.editedInStudio || prevHash !== prov.baseSha256
      : true;
    const upstreamChanged = prov ? incomingHash !== prov.baseSha256 : true;

    if (!studioEdited) {
      // Unmodified in Studio -> fast-forward cleanly to new world-forge revision
      merged.push(incomingRec);
      provenance[id] = {
        source: 'world-forge',
        baseSha256: incomingHash,
        editedInStudio: false,
      };
      if (upstreamChanged) fastForwardedCount += 1;
    } else if (!upstreamChanged) {
      // Only Studio modified it -> preserve Studio version silently
      merged.push(prevRec);
      provenance[id] = {
        source: prov?.source ?? 'world-forge',
        baseSha256: prov?.baseSha256 ?? incomingHash,
        editedInStudio: true,
      };
      preservedCount += 1;
    } else {
      // 3-way conflict: both Studio and world-forge edited this record -> preserve Studio + log conflict
      merged.push(prevRec);
      const baseSha256 = prov?.baseSha256 ?? incomingHash;
      provenance[id] = {
        source: prov?.source ?? 'world-forge',
        baseSha256,
        editedInStudio: true,
      };
      preservedCount += 1;
      conflicts.push({
        kind,
        id,
        reason: 'modified-in-both-studio-and-world-forge',
        resolution: 'kept-studio',
        baseSha256,
        studioSha256: prevHash,
        incomingSha256: incomingHash,
      });
    }
  }

  // 2. Process existing-only records (Studio-authored or Studio-edited records survive upstream removal)
  for (const prevRec of existingList) {
    const id = prevRec.id;
    if (handled.has(id) || incomingById.has(id)) continue;
    const prevHash = computeRpgRecordSha256(prevRec);
    const prov = existingProvenance?.[id];
    const isUnmodifiedWf =
      prov?.source === 'world-forge' && !prov.editedInStudio && prevHash === prov.baseSha256;
    if (isUnmodifiedWf) {
      // Upstream deleted an untouched world-forge record -> drop cleanly
      continue;
    }
    merged.push(prevRec);
    provenance[id] = prov
      ? { ...prov, editedInStudio: prov.source === 'world-forge' ? true : prov.editedInStudio }
      : { source: 'studio', baseSha256: prevHash, editedInStudio: true };
    preservedCount += 1;
  }

  return { merged, provenance, preservedCount, fastForwardedCount };
}

function mergeSingleProvenanceRecord<T>(
  kind: ReimportConflictKind,
  id: string,
  existingVal: T,
  incomingVal: T,
  existingProv: RpgRecordProvenance | undefined,
  conflicts: RpgReimportConflict[],
): { merged: T; provenance: RpgRecordProvenance } {
  const prevHash = computeRpgRecordSha256(existingVal);
  const incomingHash = computeRpgRecordSha256(incomingVal);

  if (prevHash === incomingHash) {
    return {
      merged: incomingVal,
      provenance: {
        source: existingProv?.source ?? 'world-forge',
        baseSha256: incomingHash,
        editedInStudio: false,
      },
    };
  }

  const studioEdited = existingProv
    ? existingProv.source === 'studio' ||
      existingProv.editedInStudio ||
      prevHash !== existingProv.baseSha256
    : true;
  const upstreamChanged = existingProv ? incomingHash !== existingProv.baseSha256 : true;

  if (!studioEdited) {
    return {
      merged: incomingVal,
      provenance: {
        source: 'world-forge',
        baseSha256: incomingHash,
        editedInStudio: false,
      },
    };
  }
  if (!upstreamChanged) {
    return {
      merged: existingVal,
      provenance: {
        source: existingProv?.source ?? 'world-forge',
        baseSha256: existingProv?.baseSha256 ?? incomingHash,
        editedInStudio: true,
      },
    };
  }
  const baseSha256 = existingProv?.baseSha256 ?? incomingHash;
  conflicts.push({
    kind,
    id,
    reason: 'modified-in-both-studio-and-world-forge',
    resolution: 'kept-studio',
    baseSha256,
    studioSha256: prevHash,
    incomingSha256: incomingHash,
  });
  return {
    merged: existingVal,
    provenance: {
      source: existingProv?.source ?? 'world-forge',
      baseSha256,
      editedInStudio: true,
    },
  };
}

function sliceRoomScopedProvenance(
  map: Record<string, RpgRecordProvenance> | undefined,
  roomId: string,
): Record<string, RpgRecordProvenance> | undefined {
  if (!map) return undefined;
  const prefix = `${roomId}::`;
  const sliced: Record<string, RpgRecordProvenance> = {};
  let hasAny = false;
  for (const [k, v] of Object.entries(map)) {
    if (k.startsWith(prefix)) {
      sliced[k.slice(prefix.length)] = v;
      hasAny = true;
    }
  }
  return hasAny ? sliced : undefined;
}

/**
 * Provenance-aware 3-way World Forge re-import:
 * - Rejects wrong-source re-imports (`WF_SOURCE_MISMATCH`) unless `allowSourceMismatch: true`.
 * - Preserves Studio-authored rooms & their Studio exits/buildings/hubs automatically.
 * - Requires explicit deletion confirmation (`WF_REIMPORT_DELETION_CONFIRM_REQUIRED`) before
 *   dropping any upstream-removed World Forge room that holds pinned anchors, baked splats,
 *   locked prompt overrides, or Studio-edited occupants.
 * - Preserves `artPresetId`, `artDirectionPrompt`, room anchors/splats/overrides, and 3-way
 *   `baseSha256`-merged `project.rpg` dialogues/items/quests/occupants.
 */
export function mergeWorldForgeReimport(
  existing: WalkWorldProject,
  wfRaw: unknown,
  options?: WfReimportOptions,
): WfMergeResult {
  const { project: fresh, report } = importFromWorldForge(wfRaw);
  const incomingSourceId = fresh.importedFrom?.sourceProjectId ?? 'unknown';
  const existingSourceId = existing.importedFrom?.sourceProjectId;

  if (!options?.allowSourceMismatch) {
    if (!existing.importedFrom || existing.importedFrom.format !== 'world-forge') {
      throw new WfImportError(
        'WF_SOURCE_MISMATCH',
        `Cannot re-import World Forge project "${incomingSourceId}" into native Studio project "${existing.id}" without allowSourceMismatch: true.`,
        409,
      );
    }
    if (
      existingSourceId &&
      existingSourceId !== 'unknown' &&
      incomingSourceId !== 'unknown' &&
      existingSourceId !== incomingSourceId
    ) {
      throw new WfImportError(
        'WF_SOURCE_MISMATCH',
        `Source project ID mismatch: existing project was imported from "${existingSourceId}", incoming World Forge project is "${incomingSourceId}".`,
        409,
      );
    }
  }

  const existingById = new Map(existing.rooms.map((r) => [r.id, r]));
  const freshRoomIds = new Set(fresh.rooms.map((r) => r.id));
  const trackedWfRoomIds = existing.importedFrom?.sourceRoomIds
    ? new Set(existing.importedFrom.sourceRoomIds)
    : null;
  let preservedAnchors = 0;
  let preservedOverrides = 0;
  let preservedStudioRooms = 0;

  // Global 3-way baseSha256 merge for RoomOccupant records across all rooms (tracks moves without
  // duplicating occupants across old/new rooms and avoids cross-room provenance key collisions).
  const mergeConflicts: RpgReimportConflict[] = [];
  let preservedOccupantRecords = 0;
  let fastForwardedOccupantRecords = 0;

  const existingOccProv = existing.rpg?.provenance?.occupants;
  const getExistingOccProv = (roomId: string, occId: string): RpgRecordProvenance | undefined => {
    if (!existingOccProv) return undefined;
    const scopedKey = `${roomId}::${occId}`;
    if (Object.hasOwn(existingOccProv, scopedKey)) return existingOccProv[scopedKey];
    if (Object.hasOwn(existingOccProv, occId)) return existingOccProv[occId];
    return undefined;
  };

  interface ExistingOccSlot {
    slotKey: string;
    roomId: string;
    occupant: RoomOccupant;
  }
  const existingOccSlots: ExistingOccSlot[] = [];
  for (const room of existing.rooms) {
    room.occupants.forEach((occupant, idx) => {
      existingOccSlots.push({
        slotKey: `${room.id}::${occupant.id}::${idx}`,
        roomId: room.id,
        occupant,
      });
    });
  }

  const matchedExistingSlots = new Set<string>();
  const incomingMatchByKey = new Map<string, ExistingOccSlot>();

  // Pass 1: Match same-room occupants first so in-place occupants pair with their own room.
  for (const freshRoom of fresh.rooms) {
    freshRoom.occupants.forEach((incomingOcc, idx) => {
      const incKey = `${freshRoom.id}::${incomingOcc.id}::${idx}`;
      const sameRoom = existingOccSlots.find(
        (e) =>
          !matchedExistingSlots.has(e.slotKey) &&
          e.roomId === freshRoom.id &&
          e.occupant.id === incomingOcc.id,
      );
      if (sameRoom) {
        matchedExistingSlots.add(sameRoom.slotKey);
        incomingMatchByKey.set(incKey, sameRoom);
      }
    });
  }

  // Pass 2: Match cross-room moved occupants so moving an occupant in world-forge migrates Studio
  // edits cleanly without duplicating the occupant in the old room.
  for (const freshRoom of fresh.rooms) {
    freshRoom.occupants.forEach((incomingOcc, idx) => {
      const incKey = `${freshRoom.id}::${incomingOcc.id}::${idx}`;
      if (incomingMatchByKey.has(incKey)) return;
      const movedFrom = existingOccSlots.find(
        (e) => !matchedExistingSlots.has(e.slotKey) && e.occupant.id === incomingOcc.id,
      );
      if (movedFrom) {
        matchedExistingSlots.add(movedFrom.slotKey);
        incomingMatchByKey.set(incKey, movedFrom);
      }
    });
  }

  const pendingOccProvenance: Array<{
    roomId: string;
    occId: string;
    prov: RpgRecordProvenance;
  }> = [];

  const existingWorldProv = existing.importedFrom?.provenance;
  const mergedRoomAmbientProvenance: Record<string, RpgRecordProvenance> = {};
  const mergedRoomInteractablesProvenance: Record<string, RpgRecordProvenance> = {};
  const mergedRoomLandmarksProvenance: Record<string, RpgRecordProvenance> = {};

  const mergedRooms = fresh.rooms.map((freshRoom) => {
    const prev = existingById.get(freshRoom.id);
    const mergedOccupants: RoomOccupant[] = [];

    // 1. Merge incoming occupants (in-place, moved from another room, or brand new)
    freshRoom.occupants.forEach((incomingOcc, idx) => {
      const incKey = `${freshRoom.id}::${incomingOcc.id}::${idx}`;
      const incomingHash = computeRpgRecordSha256(incomingOcc);
      const matchedPrev = incomingMatchByKey.get(incKey);
      if (!matchedPrev) {
        mergedOccupants.push(incomingOcc);
        pendingOccProvenance.push({
          roomId: freshRoom.id,
          occId: incomingOcc.id,
          prov: {
            source: 'world-forge',
            baseSha256: incomingHash,
            editedInStudio: false,
          },
        });
        return;
      }

      const prevRec = matchedPrev.occupant;
      const prevHash = computeRpgRecordSha256(prevRec);
      const prov = getExistingOccProv(matchedPrev.roomId, prevRec.id);
      let chosen: RoomOccupant;
      let nextProv: RpgRecordProvenance;

      if (prevHash === incomingHash) {
        chosen = incomingOcc;
        nextProv = {
          source: prov?.source ?? 'world-forge',
          baseSha256: incomingHash,
          editedInStudio: false,
        };
      } else {
        const studioEdited = prov
          ? prov.source === 'studio' || prov.editedInStudio || prevHash !== prov.baseSha256
          : true;
        const upstreamChanged = prov ? incomingHash !== prov.baseSha256 : true;

        if (!studioEdited) {
          chosen = incomingOcc;
          nextProv = {
            source: 'world-forge',
            baseSha256: incomingHash,
            editedInStudio: false,
          };
          if (upstreamChanged) fastForwardedOccupantRecords += 1;
        } else if (!upstreamChanged) {
          chosen = prevRec;
          nextProv = {
            source: prov?.source ?? 'world-forge',
            baseSha256: prov?.baseSha256 ?? incomingHash,
            editedInStudio: true,
          };
          preservedOccupantRecords += 1;
        } else {
          chosen = prevRec;
          const baseSha256 = prov?.baseSha256 ?? incomingHash;
          nextProv = {
            source: prov?.source ?? 'world-forge',
            baseSha256,
            editedInStudio: true,
          };
          preservedOccupantRecords += 1;
          mergeConflicts.push({
            kind: 'occupant',
            id: incomingOcc.id,
            reason: 'modified-in-both-studio-and-world-forge',
            resolution: 'kept-studio',
            baseSha256,
            studioSha256: prevHash,
            incomingSha256: incomingHash,
          });
        }
      }

      if (!chosen.dialogueId && prevRec.dialogueId) {
        chosen = { ...chosen, dialogueId: prevRec.dialogueId };
      }
      mergedOccupants.push(chosen);
      pendingOccProvenance.push({
        roomId: freshRoom.id,
        occId: chosen.id,
        prov: nextProv,
      });
    });

    if (!prev) {
      mergedRoomAmbientProvenance[freshRoom.id] = {
        source: 'world-forge',
        baseSha256: computeRpgRecordSha256(freshRoom.ambient),
        editedInStudio: false,
      };
      for (const ia of freshRoom.interactables) {
        mergedRoomInteractablesProvenance[`${freshRoom.id}::${ia.id}`] = {
          source: 'world-forge',
          baseSha256: computeRpgRecordSha256(ia),
          editedInStudio: false,
        };
      }
      for (const lm of freshRoom.landmarks) {
        mergedRoomLandmarksProvenance[`${freshRoom.id}::${lm.id}`] = {
          source: 'world-forge',
          baseSha256: computeRpgRecordSha256(lm),
          editedInStudio: false,
        };
      }
      return {
        ...freshRoom,
        occupants: mergedOccupants,
      };
    }

    // 2. Retain unmatched Studio-authored / Studio-edited occupants still owned by this surviving room
    prev.occupants.forEach((prevOcc, idx) => {
      const slotKey = `${prev.id}::${prevOcc.id}::${idx}`;
      if (matchedExistingSlots.has(slotKey)) return;
      const prevHash = computeRpgRecordSha256(prevOcc);
      const prov = getExistingOccProv(prev.id, prevOcc.id);
      const isUnmodifiedWf =
        prov?.source === 'world-forge' && !prov.editedInStudio && prevHash === prov.baseSha256;
      if (isUnmodifiedWf) {
        return;
      }
      mergedOccupants.push(prevOcc);
      pendingOccProvenance.push({
        roomId: freshRoom.id,
        occId: prevOcc.id,
        prov: prov
          ? { ...prov, editedInStudio: prov.source === 'world-forge' ? true : prov.editedInStudio }
          : { source: 'studio', baseSha256: prevHash, editedInStudio: true },
      });
      preservedOccupantRecords += 1;
    });

    const hasAnchors = Boolean(
      prev.neural.canonicalAnchor ||
        prev.neural.architecturalAnchor ||
        (prev.neural.entryAnchors && Object.keys(prev.neural.entryAnchors).length > 0) ||
        (prev.neural.variantAnchors && Object.keys(prev.neural.variantAnchors).length > 0),
    );
    if (hasAnchors) preservedAnchors += 1;

    const keepOverride = Boolean(prev.neural.lockOverride && prev.neural.manualPromptOverride?.trim());
    if (keepOverride) preservedOverrides += 1;

    // 3-way provenance merge for room ambient, interactables, and landmarks
    const ambientRes = mergeSingleProvenanceRecord<AmbientSpec>(
      'ambient',
      freshRoom.id,
      prev.ambient,
      freshRoom.ambient,
      existingWorldProv?.roomAmbient?.[freshRoom.id],
      mergeConflicts,
    );
    mergedRoomAmbientProvenance[freshRoom.id] = ambientRes.provenance;

    const interactablesRes = mergeRpgRecordCollection<RoomInteractable>(
      'interactable',
      prev.interactables,
      freshRoom.interactables,
      sliceRoomScopedProvenance(existingWorldProv?.roomInteractables, freshRoom.id),
      mergeConflicts,
    );
    for (const [id, prov] of Object.entries(interactablesRes.provenance)) {
      mergedRoomInteractablesProvenance[`${freshRoom.id}::${id}`] = prov;
    }

    const landmarksRes = mergeRpgRecordCollection<RoomLandmark>(
      'landmark',
      prev.landmarks,
      freshRoom.landmarks,
      sliceRoomScopedProvenance(existingWorldProv?.roomLandmarks, freshRoom.id),
      mergeConflicts,
    );
    for (const [id, prov] of Object.entries(landmarksRes.provenance)) {
      mergedRoomLandmarksProvenance[`${freshRoom.id}::${id}`] = prov;
    }

    return {
      ...freshRoom,
      ambient: ambientRes.merged,
      landmarks: landmarksRes.merged,
      interactables: interactablesRes.merged,
      occupants: mergedOccupants,
      neural: {
        ...freshRoom.neural,
        canonicalAnchor: prev.neural.canonicalAnchor,
        architecturalAnchor: prev.neural.architecturalAnchor,
        entryAnchors: prev.neural.entryAnchors,
        variantAnchors: prev.neural.variantAnchors,
        bakedSplat: prev.neural.bakedSplat,
        negativePromptHints: prev.neural.negativePromptHints ?? freshRoom.neural.negativePromptHints,
        causalRules: prev.neural.causalRules.length > 0 ? prev.neural.causalRules : freshRoom.neural.causalRules,
        ...(keepOverride
          ? {
              manualPromptOverride: prev.neural.manualPromptOverride,
              lockOverride: true,
            }
          : {}),
      },
    };
  });

  // Distinguish Studio-created rooms (preserve automatically) from upstream-removed World Forge
  // rooms (drop cleanly if untouched; require explicit confirmation if they hold Studio assets/edits).
  const preservedExtraRooms: RoomNode[] = [];
  const preservedStudioRoomIds = new Set<string>();
  const droppedRoomsWithAssets: DroppedRoomAssetCaveat[] = [];

  for (const prevRoom of existing.rooms) {
    if (freshRoomIds.has(prevRoom.id)) continue;
    const hasAnchors = Boolean(
      prevRoom.neural.canonicalAnchor ||
        prevRoom.neural.architecturalAnchor ||
        (prevRoom.neural.entryAnchors && Object.keys(prevRoom.neural.entryAnchors).length > 0) ||
        (prevRoom.neural.variantAnchors && Object.keys(prevRoom.neural.variantAnchors).length > 0),
    );
    const hasBakedSplat = Boolean(prevRoom.neural.bakedSplat);
    const hasLockedOverride = Boolean(
      prevRoom.neural.lockOverride && prevRoom.neural.manualPromptOverride?.trim(),
    );

    let hasWfBaselineOccupant = false;
    const studioOccupantIds: string[] = [];
    prevRoom.occupants.forEach((prevOcc, idx) => {
      const prov = getExistingOccProv(prevRoom.id, prevOcc.id);
      if (prov?.source === 'world-forge') {
        hasWfBaselineOccupant = true;
      }
      const slotKey = `${prevRoom.id}::${prevOcc.id}::${idx}`;
      if (matchedExistingSlots.has(slotKey)) return; // occupant moved to a surviving room
      const prevHash = computeRpgRecordSha256(prevOcc);
      const isUnmodifiedWf =
        prov?.source === 'world-forge' && !prov.editedInStudio && prevHash === prov.baseSha256;
      if (!isUnmodifiedWf) {
        studioOccupantIds.push(prevOcc.id);
      }
    });

    const wasFromWorldForge = trackedWfRoomIds
      ? trackedWfRoomIds.has(prevRoom.id)
      : hasWfBaselineOccupant;

    if (!wasFromWorldForge) {
      // Studio-authored room: preserve room, assets, and unmatched occupants intact
      const survivingOccs: RoomOccupant[] = [];
      prevRoom.occupants.forEach((prevOcc, idx) => {
        const slotKey = `${prevRoom.id}::${prevOcc.id}::${idx}`;
        if (matchedExistingSlots.has(slotKey)) return;
        survivingOccs.push(prevOcc);
        const prevHash = computeRpgRecordSha256(prevOcc);
        const prov = getExistingOccProv(prevRoom.id, prevOcc.id);
        pendingOccProvenance.push({
          roomId: prevRoom.id,
          occId: prevOcc.id,
          prov: prov ?? { source: 'studio', baseSha256: prevHash, editedInStudio: true },
        });
        preservedOccupantRecords += 1;
      });
      if (hasAnchors) preservedAnchors += 1;
      if (hasLockedOverride) preservedOverrides += 1;
      mergedRoomAmbientProvenance[prevRoom.id] = existingWorldProv?.roomAmbient?.[prevRoom.id] ?? {
        source: 'studio',
        baseSha256: computeRpgRecordSha256(prevRoom.ambient),
        editedInStudio: true,
      };
      for (const ia of prevRoom.interactables) {
        const key = `${prevRoom.id}::${ia.id}`;
        mergedRoomInteractablesProvenance[key] = existingWorldProv?.roomInteractables?.[key] ?? {
          source: 'studio',
          baseSha256: computeRpgRecordSha256(ia),
          editedInStudio: true,
        };
      }
      for (const lm of prevRoom.landmarks) {
        const key = `${prevRoom.id}::${lm.id}`;
        mergedRoomLandmarksProvenance[key] = existingWorldProv?.roomLandmarks?.[key] ?? {
          source: 'studio',
          baseSha256: computeRpgRecordSha256(lm),
          editedInStudio: true,
        };
      }
      preservedExtraRooms.push({
        ...prevRoom,
        occupants: survivingOccs,
      });
      preservedStudioRoomIds.add(prevRoom.id);
      preservedStudioRooms += 1;
      continue;
    }

    if (hasAnchors || hasBakedSplat || hasLockedOverride || studioOccupantIds.length > 0) {
      droppedRoomsWithAssets.push({
        roomId: prevRoom.id,
        roomName: prevRoom.name,
        hasAnchors,
        hasBakedSplat,
        studioOccupantIds,
      });
      const details: string[] = [];
      if (hasAnchors) details.push('pinned anchors');
      if (hasBakedSplat) details.push('baked splat');
      if (hasLockedOverride) details.push('locked prompt override');
      if (studioOccupantIds.length > 0) {
        details.push(`Studio-edited occupant(s): ${studioOccupantIds.join(', ')}`);
      }
      report.dropped.push(`removed/renamed room "${prevRoom.id}" (${details.join(', ')})`);
    } else {
      report.dropped.push(`removed unmodified upstream room "${prevRoom.id}"`);
    }
  }

  if (droppedRoomsWithAssets.length > 0 && !options?.confirmDropRemovedRooms) {
    const summaryList = droppedRoomsWithAssets.map((d) => d.roomId).join(', ');
    throw new WfImportError(
      'WF_REIMPORT_DELETION_CONFIRM_REQUIRED',
      `Re-import would remove ${droppedRoomsWithAssets.length} upstream-deleted room(s) that hold Studio assets or edits (${summaryList}). Pass confirmDropRemovedRooms: true to confirm deletion.`,
      409,
      droppedRoomsWithAssets,
    );
  }

  const allMergedRooms = [...mergedRooms, ...preservedExtraRooms];
  const allMergedRoomIds = new Set(allMergedRooms.map((r) => r.id));
  if (preservedStudioRooms > 0) {
    report.kept.push(`preserved ${preservedStudioRooms} Studio-authored room(s) on re-import`);
  }

  // Recompute occupant provenance keys after appending any preserved Studio-only room occupants
  const mergedOccIdCounts = new Map<string, number>();
  for (const item of pendingOccProvenance) {
    mergedOccIdCounts.set(item.occId, (mergedOccIdCounts.get(item.occId) ?? 0) + 1);
  }
  const mergedOccupantProvenance: Record<string, RpgRecordProvenance> = {};
  for (const item of pendingOccProvenance) {
    const provKey =
      (mergedOccIdCounts.get(item.occId) ?? 0) > 1 ? `${item.roomId}::${item.occId}` : item.occId;
    mergedOccupantProvenance[provKey] = item.prov;
  }

  // 3-way provenance merge for exits, buildings, and hubs (retains Studio additions even between WF rooms)
  const exitMergeRes = mergeRpgRecordCollection<ExitEdge>(
    'exit',
    existing.exits,
    fresh.exits,
    existingWorldProv?.exits,
    mergeConflicts,
  );
  const mergedExits: ExitEdge[] = [];
  const mergedExitProvenance: Record<string, RpgRecordProvenance> = {};
  for (const e of exitMergeRes.merged) {
    if (!allMergedRoomIds.has(e.fromRoomId) || !allMergedRoomIds.has(e.toRoomId)) continue;
    mergedExits.push(e);
    if (exitMergeRes.provenance[e.id]) {
      mergedExitProvenance[e.id] = exitMergeRes.provenance[e.id]!;
    }
  }

  const buildingMergeRes = mergeRpgRecordCollection<BuildingSpec>(
    'building',
    existing.buildings,
    fresh.buildings,
    existingWorldProv?.buildings,
    mergeConflicts,
  );
  const mergedBuildings: BuildingSpec[] = [];
  const mergedBuildingProvenance: Record<string, RpgRecordProvenance> = {};
  for (const b of buildingMergeRes.merged) {
    if (!allMergedRoomIds.has(b.exteriorRoomId) || !allMergedRoomIds.has(b.interiorRoomId)) continue;
    mergedBuildings.push(b);
    if (buildingMergeRes.provenance[b.id]) {
      mergedBuildingProvenance[b.id] = buildingMergeRes.provenance[b.id]!;
    }
  }

  const hubMergeRes = mergeRpgRecordCollection<HubSpec>(
    'hub',
    existing.hubs,
    fresh.hubs,
    existingWorldProv?.hubs,
    mergeConflicts,
  );
  const mergedHubs: HubSpec[] = [];
  const mergedHubProvenance: Record<string, RpgRecordProvenance> = {};
  for (const h of hubMergeRes.merged) {
    if (!allMergedRoomIds.has(h.roomId)) continue;
    mergedHubs.push(h);
    if (hubMergeRes.provenance[h.id]) {
      mergedHubProvenance[h.id] = hubMergeRes.provenance[h.id]!;
    }
  }

  let preservedRpgRecords = preservedOccupantRecords;
  let fastForwardedRpgRecords = fastForwardedOccupantRecords;
  let mergedRpg: ProjectRpgConfig | undefined;

  if (existing.rpg || fresh.rpg) {
    const dlgRes = mergeRpgRecordCollection<RpgDialogueDefinition>(
      'dialogue',
      existing.rpg?.dialogues ?? [],
      fresh.rpg?.dialogues ?? [],
      existing.rpg?.provenance?.dialogues,
      mergeConflicts,
    );
    const itemRes = mergeRpgRecordCollection<RpgItemDefinition>(
      'item',
      existing.rpg?.items ?? [],
      fresh.rpg?.items ?? [],
      existing.rpg?.provenance?.items,
      mergeConflicts,
    );
    const questRes = mergeRpgRecordCollection<RpgQuestDefinition>(
      'quest',
      existing.rpg?.quests ?? [],
      fresh.rpg?.quests ?? [],
      existing.rpg?.provenance?.quests,
      mergeConflicts,
    );
    preservedRpgRecords +=
      dlgRes.preservedCount + itemRes.preservedCount + questRes.preservedCount;
    fastForwardedRpgRecords +=
      dlgRes.fastForwardedCount + itemRes.fastForwardedCount + questRes.fastForwardedCount;

    mergedRpg = {
      enabled: existing.rpg?.enabled ?? fresh.rpg?.enabled ?? true,
      seed: existing.rpg?.seed ?? fresh.rpg?.seed ?? 1,
      rulesetId: existing.rpg?.rulesetId ?? fresh.rpg?.rulesetId ?? 'standard-v1',
      playerName: existing.rpg?.playerName ?? fresh.rpg?.playerName ?? 'Traveler',
      ...(existing.rpg?.playerStats ?? fresh.rpg?.playerStats
        ? { playerStats: existing.rpg?.playerStats ?? fresh.rpg?.playerStats }
        : {}),
      ...(existing.rpg?.playerCombatStats ?? fresh.rpg?.playerCombatStats
        ? { playerCombatStats: existing.rpg?.playerCombatStats ?? fresh.rpg?.playerCombatStats }
        : {}),
      ...(existing.rpg?.playerTags ?? fresh.rpg?.playerTags
        ? { playerTags: existing.rpg?.playerTags ?? fresh.rpg?.playerTags }
        : {}),
      ...(existing.rpg?.startingInventory ?? fresh.rpg?.startingInventory
        ? { startingInventory: existing.rpg?.startingInventory ?? fresh.rpg?.startingInventory }
        : {}),
      ...(existing.rpg?.startingFlags ?? fresh.rpg?.startingFlags
        ? { startingFlags: existing.rpg?.startingFlags ?? fresh.rpg?.startingFlags }
        : {}),
      savePersistence: existing.rpg?.savePersistence ?? fresh.rpg?.savePersistence ?? 'opt-in-browser',
      dialogues: dlgRes.merged,
      items: itemRes.merged,
      quests: questRes.merged,
      ...(existing.rpg?.voiceStems ? { voiceStems: existing.rpg.voiceStems } : {}),
      provenance: {
        ...(Object.keys(dlgRes.provenance).length > 0 ? { dialogues: dlgRes.provenance } : {}),
        ...(Object.keys(itemRes.provenance).length > 0 ? { items: itemRes.provenance } : {}),
        ...(Object.keys(questRes.provenance).length > 0 ? { quests: questRes.provenance } : {}),
        ...(Object.keys(mergedOccupantProvenance).length > 0
          ? { occupants: mergedOccupantProvenance }
          : {}),
      },
    };
  }

  const resolvedStartingRoomId =
    preservedStudioRoomIds.has(existing.startingRoomId) &&
    allMergedRoomIds.has(existing.startingRoomId)
      ? existing.startingRoomId
      : allMergedRoomIds.has(fresh.startingRoomId)
        ? fresh.startingRoomId
        : allMergedRooms[0]!.id;

  const merged = WalkWorldProjectSchema.parse({
    ...fresh,
    id: existing.id,
    artPresetId: existing.artPresetId ?? fresh.artPresetId,
    artDirectionPrompt: existing.artDirectionPrompt,
    startingRoomId: resolvedStartingRoomId,
    rooms: allMergedRooms,
    exits: mergedExits,
    buildings: mergedBuildings,
    hubs: mergedHubs,
    ...(mergedRpg ? { rpg: mergedRpg } : {}),
    importedFrom: fresh.importedFrom
      ? {
          ...fresh.importedFrom,
          sourceRoomIds: fresh.rooms.map((r) => r.id),
          provenance: {
            ...(Object.keys(mergedExitProvenance).length > 0
              ? { exits: mergedExitProvenance }
              : {}),
            ...(Object.keys(mergedBuildingProvenance).length > 0
              ? { buildings: mergedBuildingProvenance }
              : {}),
            ...(Object.keys(mergedHubProvenance).length > 0
              ? { hubs: mergedHubProvenance }
              : {}),
            ...(Object.keys(mergedRoomAmbientProvenance).length > 0
              ? { roomAmbient: mergedRoomAmbientProvenance }
              : {}),
            ...(Object.keys(mergedRoomInteractablesProvenance).length > 0
              ? { roomInteractables: mergedRoomInteractablesProvenance }
              : {}),
            ...(Object.keys(mergedRoomLandmarksProvenance).length > 0
              ? { roomLandmarks: mergedRoomLandmarksProvenance }
              : {}),
          },
        }
      : existing.importedFrom,
  });

  return {
    project: merged,
    report,
    preservedAnchors,
    preservedOverrides,
    preservedStudioRooms,
    preservedRpgRecords,
    fastForwardedRpgRecords,
    mergeConflicts,
    droppedRoomsWithAssets,
  };
}
