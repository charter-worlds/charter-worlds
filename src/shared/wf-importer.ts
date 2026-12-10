// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/wf-importer.ts
// Pure one-way importer from world-forge@5.2.0 WorldProject JSON -> WalkWorldProject v1.

import { selectDefaultArtPreset } from './art-presets.js';
import {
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

export interface FidelityReport {
  kept: string[];
  simplified: string[];
  dropped: string[];
}

export interface WfImportResult {
  project: WalkWorldProject;
  report: FidelityReport;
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
  dialogueId?: string;
  factionId?: string;
  tags?: string[];
  custom?: Record<string, string>;
}

interface WfDialogueNode {
  id: string;
  speaker?: string;
  text?: string;
}

interface WfDialogue {
  id: string;
  entryNodeId?: string;
  nodes?: Record<string, WfDialogueNode>;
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
  itemPlacements?: Array<{ itemId: string; name?: string; zoneId: string; description?: string; hidden?: boolean }>;
  dialogues?: WfDialogue[];
  playerTemplate?: { spawnPointId?: string };
  spawnPoints?: WfSpawnPoint[];
  ambientLayers?: WfAmbientLayer[];
  buildings?: WfBuilding[];
  hubs?: WfHub[];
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

// 1. Zone Layout Mapping (world-forge v5.2.0 spatial.ts)
// Reads gridX, gridY, gridWidth, gridHeight (NEVER x, y, width, height).
export function mapWfZoneRect(z: {
  gridX?: number;
  gridY?: number;
  gridWidth?: number;
  gridHeight?: number;
}) {
  return {
    gridX: z.gridX ?? 0,
    gridY: z.gridY ?? 0,
    gridWidth: Math.max(1, z.gridWidth ?? 4),
    gridHeight: Math.max(1, z.gridHeight ?? 4),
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

function inferTimeOfDay(zone: WfZone): AmbientSpec['timeOfDay'] {
  const tags = new Set((zone.tags ?? []).map((t) => t.toLowerCase()));
  if (tags.has('underground') || zone.id.includes('crypt') || zone.id.includes('cellar')) {
    return 'underground';
  }
  const raw = zone.timeOfDay?.toLowerCase();
  if (raw === 'dawn' || raw === 'day' || raw === 'dusk' || raw === 'night' || raw === 'underground') {
    return raw;
  }
  const light = zone.light ?? 5;
  if (light <= 2) return 'night';
  if (light <= 6) return 'dusk';
  return 'dusk';
}

function inferLightingPrompt(zone: WfZone, timeOfDay: AmbientSpec['timeOfDay']): string {
  const light = zone.light ?? 5;
  if (timeOfDay === 'underground' || light <= 2) {
    return 'dim cool slate-blue shadows pierced only by faint flickering embers and lantern light';
  }
  if (light <= 5) {
    return 'cool moonlight and muted twilight slanting through high stone openings with deep chiaroscuro shadows';
  }
  return 'muted golden-amber dusk light casting long shadows across weathered stone';
}

function inferFoleyCues(zone: WfZone, ambientLayers: WfAmbientLayer[]): string[] {
  const tags = new Set((zone.tags ?? []).map((t) => t.toLowerCase()));
  const cues: string[] = [];

  if (tags.has('outdoor')) {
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
    if (t === 'rain') cues.push('steady rain pattering on stone and slate');
    else if (t === 'fog') cues.push('low cold draft moving slowly through damp air');
    else if (t === 'dust') cues.push('dry grit shifting softly in still air');
  }

  if ((zone.noise ?? 0) >= 2 && tags.has('outdoor')) {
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
      return 'hostile';
    case 'npc':
    case 'quest-giver':
    default:
      return 'npc';
  }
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

function resolveDialogueGreeting(
  dialogueId: string | undefined,
  dialogues: WfDialogue[],
): string | undefined {
  if (!dialogueId) return undefined;
  const dlg = dialogues.find((d) => d.id === dialogueId);
  if (!dlg?.nodes) return undefined;
  const entry = (dlg.entryNodeId ? dlg.nodes[dlg.entryNodeId] : undefined) ?? Object.values(dlg.nodes)[0];
  return entry?.text?.trim() || undefined;
}

function mapDistrictSafety(safetyMetric: number | undefined): DistrictSpec['safety'] {
  if (typeof safetyMetric !== 'number') return 'tense';
  if (safetyMetric >= 60) return 'safe';
  if (safetyMetric >= 25) return 'tense';
  return 'hostile';
}

export function importFromWorldForge(rawInput: unknown): WfImportResult {
  if (!rawInput || typeof rawInput !== 'object') {
    throw new Error('Expected a world-forge JSON object');
  }
  const wf = rawInput as WfRawProject;
  const zones = wf.zones ?? wf.map?.zones ?? [];
  if (zones.length === 0) {
    throw new Error('Cannot import world-forge project with zero zones');
  }

  const kept: string[] = [];
  const simplified: string[] = [];
  const dropped: string[] = [];

  const startingRoomId = resolveStartingRoomId(wf);
  const dialogues = wf.dialogues ?? [];
  const ambientLayers = wf.ambientLayers ?? [];
  const landmarks = wf.landmarks ?? [];
  const entities = wf.entityPlacements ?? [];
  const items = wf.itemPlacements ?? [];

  kept.push(`zones (${zones.length}) -> rooms[] preserving 1:1 Zone.id and gridX/gridY/gridWidth/gridHeight`);
  kept.push(`startingRoomId (${startingRoomId}) via playerTemplate.spawnPointId -> spawnPoints[].zoneId`);

  // Districts
  const districts: DistrictSpec[] = (wf.districts ?? []).map((d) => ({
    id: d.id,
    name: d.name ?? humanizeSlug(d.id),
    architecturePrompt: `weathered ${(d.tags ?? ['stone']).join(', ')} stonework`,
    moodPrompt: `${(d.tags ?? ['atmospheric']).join(', ')} atmosphere`,
    controllingFaction: d.controllingFaction,
    safety: mapDistrictSafety(d.baseMetrics?.safety),
    tags: d.tags ?? [],
  }));
  if (districts.length > 0) {
    simplified.push(`districts (${districts.length}) -> DistrictSpec (dropped economyProfile & numeric sliders)`);
  }

  const zoneById = new Map(zones.map((z) => [z.id, z]));

  // Exits from connections[] enriched by zone.exits[]
  const exits: ExitEdge[] = [];
  const seenEdgeIds = new Set<string>();
  const macroKindsSimplified: string[] = [];

  for (const conn of wf.connections ?? []) {
    if (!zoneById.has(conn.fromZoneId) || !zoneById.has(conn.toZoneId)) continue;
    const fromZone = zoneById.get(conn.fromZoneId);
    const toZone = zoneById.get(conn.toZoneId);
    const matchingExit = fromZone?.exits?.find((e) => e.targetZoneId === conn.toZoneId);
    const transitionLabel = matchingExit?.label ?? conn.label ?? `To ${toZone?.name ?? conn.toZoneId}`;
    const { kind, simplifiedMacroKind } = inferExitKind(conn, transitionLabel, fromZone, toZone);
    if (simplifiedMacroKind) macroKindsSimplified.push(simplifiedMacroKind);

    const id = conn.id ?? `${conn.fromZoneId}--${conn.toZoneId}`;
    if (seenEdgeIds.has(id)) continue;
    seenEdgeIds.add(id);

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
      visualPortalPrompt: `a ${portalWord} leading ${transitionLabel.toLowerCase()}`,
      transitionLabel,
      transitionNarration: `You move ${transitionLabel.toLowerCase()} into ${toZone?.name ?? conn.toZoneId}.`,
    });
  }

  if (exits.length > 0) {
    kept.push(`connections (${exits.length}) -> exits[] enriched with zone.exits[] labels`);
  }
  if (macroKindsSimplified.length > 0) {
    simplified.push(`macro connection kinds (${macroKindsSimplified.join(', ')}) collapsed to walkable kinds`);
  }

  // Rooms
  const rooms: RoomNode[] = zones.map((z) => {
    const scaleKind = inferScaleKind(z);
    const timeOfDay = inferTimeOfDay(z);
    const boundAmbient = ambientLayers.filter((a) => a.zoneIds?.includes(z.id));
    const fogLayer = boundAmbient.find((a) => a.type === 'fog');
    const rainLayer = boundAmbient.find((a) => a.type === 'rain');

    let weatherPrompt: string | undefined;
    if (fogLayer) {
      const pct = Math.round((fogLayer.intensity ?? 0.5) * 100);
      weatherPrompt = `dense knee-high silver-gray ${humanizeSlug(fogLayer.name ?? 'fog').toLowerCase()} curling slowly at ${pct} percent cover across the floor slabs`;
    } else if (rainLayer) {
      weatherPrompt = 'light steady drizzle dampening weathered stone surfaces';
    } else if ((z.hazards ?? []).length > 0) {
      weatherPrompt = 'drifting ancient dust and damp subterranean chill in the air';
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
      .filter((e) => e.zoneId === z.id)
      .map((e) => ({
        id: e.entityId,
        name: e.name ?? humanizeSlug(e.entityId),
        role: mapEntityRole(e.role),
        appearancePrompt: buildAppearancePrompt(e),
        waitForTrigger: true,
        greetingDialogue: resolveDialogueGreeting(e.dialogueId, dialogues),
        engineEntityId: e.entityId,
      }));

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
        effectDescription: `dormant tallow candles along ${primaryLandmark.name} flare to life with warm golden light and a soft flint spark sound`,
        spawnFarFromPlayer: true,
        enabled: true,
      });
    } else if (primaryInteractable) {
      causalRules.push({
        id: `${z.id}-rule-interactable`,
        triggerSubject: primaryInteractable.name,
        effectDescription: `the ${primaryInteractable.name} shifts with a resonant iron-and-stone creak as lantern light catches its carved surface`,
        spawnFarFromPlayer: true,
        enabled: true,
      });
    }

    const resolvedRoomName = z.name?.trim() || humanizeSlug(z.id) || 'Room';
    const povPrefix =
      scaleKind === 'courtyard' || scaleKind === 'street'
        ? `First-person POV standing outside ${resolvedRoomName.toLowerCase()}`
        : timeOfDay === 'underground'
          ? `First-person POV at the foot of worn stone stairs inside ${resolvedRoomName.toLowerCase()}`
          : `First-person POV standing just inside ${resolvedRoomName.toLowerCase()}`;

    return {
      id: z.id,
      name: resolvedRoomName,
      scaleKind,
      districtId: z.parentDistrictId,
      graphRect: mapWfZoneRect(z),
      povOpeningClause: povPrefix,
      architectureAndMaterials: z.description?.trim() || `Weathered stone architecture of ${resolvedRoomName}.`,
      ambient: {
        timeOfDay,
        lightingPrompt: inferLightingPrompt(z, timeOfDay),
        weatherPrompt,
        foleyAudioCues: inferFoleyCues(z, boundAmbient),
      },
      landmarks: roomLandmarks,
      occupants: roomOccupants,
      interactables: roomInteractables,
      neural: {
        causalRules,
      },
    };
  });

  if (landmarks.length > 0) kept.push(`landmarks (${landmarks.length})`);
  if (entities.length > 0) {
    simplified.push(`entityPlacements (${entities.length}) -> RoomOccupant[] (stats/AI deferred to Phase 2 sidecar)`);
  }
  if (ambientLayers.length > 0) kept.push(`ambientLayers (${ambientLayers.length}) -> AmbientSpec weather & Foley`);
  if (dialogues.length > 0) {
    simplified.push(`dialogues (${dialogues.length}) -> occupant greetingDialogue (full trees deferred to sidecar)`);
  }

  // Buildings & Hubs
  const buildings: BuildingSpec[] = [];
  for (const b of wf.buildings ?? []) {
    if (!b.zoneId || !b.interiorZoneId) continue;
    if (!zoneById.has(b.zoneId) || !zoneById.has(b.interiorZoneId)) continue;
    const matchingExit = exits.find(
      (e) =>
        (e.fromRoomId === b.zoneId && e.toRoomId === b.interiorZoneId) ||
        (e.bidirectional && e.fromRoomId === b.interiorZoneId && e.toRoomId === b.zoneId),
    );
    buildings.push({
      id: b.id,
      name: b.name ?? humanizeSlug(b.id),
      exteriorRoomId: b.zoneId,
      interiorRoomId: b.interiorZoneId,
      entryExitId: matchingExit?.id ?? `${b.zoneId}--${b.interiorZoneId}`,
      facadeVisualPrompt: `the weathered exterior facade of ${b.name ?? humanizeSlug(b.id)} (${b.buildingType ?? 'building'})`,
    });
  }
  if (buildings.length > 0) kept.push(`buildings (${buildings.length}) -> BuildingSpec[]`);

  const hubs: HubSpec[] = (wf.hubs ?? [])
    .filter((h) => zoneById.has(h.zoneId))
    .map((h) => ({
      id: h.id,
      name: h.name ?? humanizeSlug(h.id),
      roomId: h.zoneId,
      services: h.serviceTypes ?? [],
    }));
  if (hubs.length > 0) kept.push(`hubs (${hubs.length}) -> HubSpec[]`);

  // Honest drop accounting
  const droppableFields: Array<[keyof WfRawProject, string]> = [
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
    ['lootTables', 'lootTables'],
    ['presentation', 'WorldPresentation (dimetric 2:1 layer)'],
  ];
  for (const [key, label] of droppableFields) {
    const val = wf[key];
    if (Array.isArray(val) ? val.length > 0 : Boolean(val)) {
      dropped.push(label);
    }
  }

  const sourceHash = computeDeterministicSourceHash(JSON.stringify(wf));
  const report: FidelityReport = { kept, simplified, dropped };

  const resolvedId = wf.id?.trim() || 'imported-world';
  const resolvedName = wf.name?.trim() || 'Imported World';
  const resolvedGenre = wf.genre?.trim() || 'fantasy';
  const cleanedTones = (wf.tones ?? []).map((t) => t.trim()).filter(Boolean);
  const resolvedTones = cleanedTones.length > 0 ? cleanedTones : ['atmospheric'];
  const defaultPreset = selectDefaultArtPreset(
    `${resolvedGenre} ${resolvedName} ${resolvedId}`,
    resolvedTones,
  );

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
    importedFrom: {
      format: 'world-forge',
      sourceProjectId: wf.id?.trim() || 'unknown',
      sourceHash,
      worldForgeVersion: wf.schemaVersion?.trim() || '5.2.0',
      importedAt: new Date().toISOString(),
      fidelity: report,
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

/**
 * Non-destructive world-forge re-import: updates structural rooms/exits/districts from the new
 * .wfproject.json while preserving existing pinned anchors (canonical/architectural/entry/variant),
 * custom causal rules, and locked manualPromptOverrides (`lockOverride === true`).
 */
export function mergeWorldForgeReimport(
  existing: WalkWorldProject,
  wfRaw: unknown,
): WfImportResult & { preservedAnchors: number; preservedOverrides: number } {
  const { project: fresh, report } = importFromWorldForge(wfRaw);
  const existingById = new Map(existing.rooms.map((r) => [r.id, r]));
  let preservedAnchors = 0;
  let preservedOverrides = 0;

  const mergedRooms = fresh.rooms.map((freshRoom) => {
    const prev = existingById.get(freshRoom.id);
    if (!prev) return freshRoom;

    const hasAnchors = Boolean(
      prev.neural.canonicalAnchor ||
        prev.neural.architecturalAnchor ||
        (prev.neural.entryAnchors && Object.keys(prev.neural.entryAnchors).length > 0) ||
        (prev.neural.variantAnchors && Object.keys(prev.neural.variantAnchors).length > 0),
    );
    if (hasAnchors) preservedAnchors += 1;

    const keepOverride = Boolean(prev.neural.lockOverride && prev.neural.manualPromptOverride?.trim());
    if (keepOverride) preservedOverrides += 1;

    return {
      ...freshRoom,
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

  const merged = WalkWorldProjectSchema.parse({
    ...fresh,
    id: existing.id,
    artDirectionPrompt: existing.artDirectionPrompt,
    rooms: mergedRooms,
  });

  return {
    project: merged,
    report,
    preservedAnchors,
    preservedOverrides,
  };
}
