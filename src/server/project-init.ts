// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/project-init.ts
// Strictly CLI-only project scaffolding for `charter-worlds init <dir> [--demo] [--force]`.
// Never imported or exposed by `studio-server.ts` HTTP routes.

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  buildLivingDemoAssets,
} from './demo-living.js';
import {
  generateDemoCourtyardSpz,
  generateDemoCryptSpz,
  generateDemoNaveSpz,
  generateStarterTownRoomSpz,
  generateSyntheticCryptAnchorJpeg,
  type StarterTownRoomRole,
} from './demo-splats.js';
import { selectDefaultArtPreset } from '../shared/art-presets.js';
import {
  ANCHOR_HEIGHT,
  ANCHOR_WIDTH,
  WalkWorldProjectSchema,
  createBlankRoomProject,
  createStarterTownProject,
  selectStarterTownTemplateForGenre,
  slugifyId,
  type AmbientSpec,
  type BakedSplatRef,
  type HotspotAnchor3D,
  type OccupantAnchor3D,
  type PortalAnchor3D,
  type WalkWorldProject,
} from '../shared/schema.js';
import { auditTownReachability } from '../shared/town-audit.js';
import { extractWalkGrid } from '../shared/walk-grid.js';
import { resolveContainedPath } from './path-guard.js';

export const DEMO_PROJECT_ID = 'cloister-chapel-demo';
export const STARTER_PROJECT_ID = 'starter-room';
const DEMO_FIXED_TIMESTAMP = '2026-12-10T00:00:00.000Z';

const DEMO_PROJECT_JSON_REL = 'worlds/cloister-chapel-demo/project.charter.json';
const DEMO_COURTYARD_SPLAT_REL = 'worlds/cloister-chapel-demo/splats/cloister-courtyard.spz';
const DEMO_NAVE_SPLAT_REL = 'worlds/cloister-chapel-demo/splats/chapel-nave.spz';
const DEMO_CRYPT_SPLAT_REL = 'worlds/cloister-chapel-demo/splats/crypt-threshold.spz';
const DEMO_CRYPT_ANCHOR_REL = 'worlds/cloister-chapel-demo/anchors/crypt-threshold.jpg';

export class ProjectInitError extends Error {
  readonly code: 'INIT_TARGET_EXISTS' | 'INIT_INVALID_PROJECT';
  constructor(code: 'INIT_TARGET_EXISTS' | 'INIT_INVALID_PROJECT', message: string) {
    super(message);
    this.name = 'ProjectInitError';
    this.code = code;
  }
}

export const INIT_GENRES = ['gothic', 'frontier', 'scifi', 'noir'] as const;
export type InitGenreKey = (typeof INIT_GENRES)[number];

export function isInitGenreKey(value: string): value is InitGenreKey {
  return (INIT_GENRES as readonly string[]).includes(value);
}

interface GenreStarterTemplate {
  readonly genreLabel: string;
  readonly defaultRoomName: string;
  readonly defaultTownName: string;
  readonly tonesHint: readonly string[];
  readonly districtName: string;
  readonly districtArchitecture: string;
  readonly districtMood: string;
  readonly roomName: string;
  readonly povOpeningClause: string;
  readonly architectureAndMaterials: string;
  readonly timeOfDay: AmbientSpec['timeOfDay'];
  readonly lightingPrompt: string;
  readonly weatherPrompt?: string;
  readonly foleyAudioCues: readonly [string, string, string];
  readonly landmarkName: string;
  readonly landmarkPrompt: string;
  readonly interactableName: string;
  readonly interactablePrompt: string;
  readonly actionLabel: string;
  readonly impulsePrompt: string;
  readonly townDistrictName: string;
  readonly townArchitecturePrompt: string;
  readonly townMoodPrompt: string;
  readonly townLightingPrompt: string;
  readonly townWeatherPrompt?: string;
  readonly townFoleyCues: readonly [string, string, string];
}

const GENRE_STARTER_TEMPLATES: Readonly<Record<InitGenreKey, GenreStarterTemplate>> = Object.freeze({
  gothic: {
    genreLabel: 'dark gothic',
    defaultRoomName: 'Starter Room',
    defaultTownName: 'Ashen Cloister',
    tonesHint: ['atmospheric', 'solemn', 'dark'],
    districtName: 'Cloister Ward',
    districtArchitecture: 'Weathered limestone arches, candlelit flagstones, and wrought-iron sconces',
    districtMood: 'Quiet nocturnal stillness beneath vaulted stone',
    roomName: 'Sanctuary Chamber',
    povOpeningClause: 'First-person POV standing inside a candlelit stone sanctuary chamber at night',
    architectureAndMaterials:
      'Tall vaulted limestone walls, damp flagstones, and iron-banded oak doors frame a narrow lancet window overlooking moonlight.',
    timeOfDay: 'night',
    lightingPrompt: 'warm amber tallow candlelight contrasting with cool silver moonlight through tall lancets',
    weatherPrompt: 'Cool night mist drifting past the stone mullions',
    foleyAudioCues: [
      'soft footsteps echoing across damp stone flagstones',
      'distant night wind through arched stone cloisters',
      'quiet crackle of tallow candles in iron sconces',
    ],
    landmarkName: 'Carved Stone Lectern',
    landmarkPrompt: 'a weathered limestone lectern holding a bound iron-clasped codex',
    interactableName: 'Iron Sanctuary Lantern',
    interactablePrompt: 'a hammered wrought-iron lantern hanging beside the carved lectern',
    actionLabel: 'Lift Sanctuary Lantern',
    impulsePrompt: 'The wrought-iron lantern flares warmly, casting amber shadows across the vaulted limestone',
    townDistrictName: 'Old Cloister Quarter',
    townArchitecturePrompt: 'Damp cobblestone lanes framed by pointed limestone gables and hanging iron lanterns',
    townMoodPrompt: 'Moonlit dusk settling over an austere stone parish',
    townLightingPrompt: 'cool silver moonlight over wet flagstones with warm amber lantern pools',
    townWeatherPrompt: 'Low nocturnal mist threading between stone buttresses',
    townFoleyCues: [
      'measured footsteps on damp limestone cobbles',
      'distant bell resonance drifting across the courtyard',
      'night breeze rustling ivy along weathered masonry',
    ],
  },
  frontier: {
    genreLabel: 'low-fantasy frontier',
    defaultRoomName: 'Outpost Bunkhouse',
    defaultTownName: 'Harbor Crossing',
    tonesHint: ['lived-in', 'warm', 'frontier'],
    districtName: 'Timberland Outpost',
    districtArchitecture: 'Rough-hewn cedar planks, red-brick hearths, and hammered tin lanterns',
    districtMood: 'Sun-baked dusk settling across a busy frontier crossroads',
    roomName: 'Outpost Common Room',
    povOpeningClause: 'First-person POV standing just inside a cedar-timber frontier common room at dusk',
    architectureAndMaterials:
      'Rough-hewn pine walls, scarred plank floors, and heavy canvas shutters frame a wide brick hearth and map table.',
    timeOfDay: 'dusk',
    lightingPrompt: 'golden-hour sunset slanting through open shutters to meet warm oil-lamp glow',
    weatherPrompt: 'Dry evening breeze carrying red canyon dust outside',
    foleyAudioCues: [
      'boots creaking across worn pine floorboards',
      'dry frontier wind brushing timber eaves',
      'steady crackle of cedar embers in the brick hearth',
    ],
    landmarkName: 'Surveyor Map Table',
    landmarkPrompt: 'a heavy pine table covered with hand-inked trail charts and brass dividers',
    interactableName: 'Tin Oil Lantern',
    interactablePrompt: 'a dented tin storm lantern resting beside the rolled trail maps',
    actionLabel: 'Trim Oil Lantern',
    impulsePrompt: 'The storm lantern brightens with a steady golden flame, illuminating every ink contour on the map',
    townDistrictName: 'Crossroads Strip',
    townArchitecturePrompt: 'Timber boardwalks, brick supply depots, and swinging iron trail lanterns',
    townMoodPrompt: 'Warm twilight settling over a lively frontier trade post',
    townLightingPrompt: 'amber sunset horizon paired with warm oil lamps glowing beneath wooden awnings',
    townWeatherPrompt: 'Warm twilight breeze sweeping gently down the main street',
    townFoleyCues: [
      'boots drumming lightly along wooden boardwalk planks',
      'distant canvas awnings snapping in the evening breeze',
      'soft clink of harness rings outside the timber depot',
    ],
  },
  scifi: {
    genreLabel: 'sci-fi orbital station',
    defaultRoomName: 'Deck Observation Bay',
    defaultTownName: 'Meridian Station',
    tonesHint: ['crisp', 'historic', 'industrial'],
    districtName: 'Concourse Ring',
    districtArchitecture: 'Riveted composite bulkheads, ribbed deck grating, and recessed amber utility strips',
    districtMood: 'Quiet low-gravity hum inside an orbital transit bay',
    roomName: 'Observation Concourse',
    povOpeningClause: 'First-person POV standing inside a pressurized orbital observation bay',
    architectureAndMaterials:
      'Brushed ceramic-alloy bulkheads, ribbed steel deck plates, and armored viewport mullions overlook deep starlit twilight.',
    timeOfDay: 'night',
    lightingPrompt: 'cool slate-blue viewport bounce light balanced by warm amber deck strip luminaires',
    foleyAudioCues: [
      'muted magnetic boot steps on ribbed alloy decking',
      'steady low-frequency hum of life-support circulation',
      'soft pneumatic hiss from a distant bulkhead seal',
    ],
    landmarkName: 'Starboard Telemetry Console',
    landmarkPrompt: 'a sloped ceramic-and-steel station console angled beneath the armored viewport',
    interactableName: 'Aux Illumination Switch',
    interactablePrompt: 'a tactile yellow-and-black bulkhead breaker handle mounted beside the console',
    actionLabel: 'Engage Deck Worklights',
    impulsePrompt: 'Overhead amber worklights hum to full brightness, casting sharp highlights across the riveted hull ribs',
    townDistrictName: 'Transit Habitat Ring',
    townArchitecturePrompt: 'Modular alloy corridors, reinforced airlock hatches, and warm ceramic transit alcoves',
    townMoodPrompt: 'Controlled industrial stillness across a lived-in orbital hub',
    townLightingPrompt: 'crisp overhead sodium-amber task strips contrasting cool viewport rim light',
    townFoleyCues: [
      'measured footsteps across metallic concourse grating',
      'steady turbine hum vibrating softly through the hull',
      'distant airlock pressure vent cycling cleanly',
    ],
  },
  noir: {
    genreLabel: 'hardboiled noir detective',
    defaultRoomName: 'Rainy Precinct Office',
    defaultTownName: 'Ashford Dockside',
    tonesHint: ['moody', 'noir', 'tense'],
    districtName: 'Midtown Rain Quarter',
    districtArchitecture: 'Dark varnished wainscot, frosted office glass, and rain-slick slate ledges',
    districtMood: 'Late-night drizzle and coiled suspense beneath flickering tungsten lamps',
    roomName: 'Detective Office',
    povOpeningClause: 'First-person POV standing inside a dimly lit fourth-floor detective office during night rain',
    architectureAndMaterials:
      'Dark oak wainscoting, battered filing cabinets, and venetian blinds cast stark shadow stripes across rain-streaked glass.',
    timeOfDay: 'night',
    lightingPrompt: 'sharp warm tungsten desk-lamp cone slicing through cool rain-slick window reflections',
    weatherPrompt: 'Steady midnight rain streaming down the frosted office window',
    foleyAudioCues: [
      'steady midnight rain drumming against glass panes',
      'creak of worn leather shoes on waxed parquet wood',
      'distant low rumble of a late streetcar down the wet avenue',
    ],
    landmarkName: 'Venetian Window Blinds',
    landmarkPrompt: 'slatted aluminum blinds framing wet streetlamp glow through rain-beaded glass',
    interactableName: 'Green Banker Lamp',
    interactablePrompt: 'a heavy brass-and-emerald banker lamp angled over scattered case folders',
    actionLabel: 'Pull Lamp Chain',
    impulsePrompt: 'The emerald banker lamp clicks on with a sharp warm glow, throwing crisp shadow bars across the desk',
    townDistrictName: 'Wet Dockside Alley',
    townArchitecturePrompt: 'Rain-slick brick alleys, cast-iron fire escapes, and warm tungsten doorway lamps',
    townMoodPrompt: 'Tense midnight stillness after a coastal downpour',
    townLightingPrompt: 'high-contrast charcoal shadows pierced by warm tungsten practical lamps and wet asphalt reflections',
    townWeatherPrompt: 'Fine cold rain glistening over cobblestones and iron awnings',
    townFoleyCues: [
      'wet leather footsteps splashing softly across dark cobbles',
      'steady trickle of rainwater pouring from tin downspouts',
      'distant foghorn echoing low across the darkened harbor',
    ],
  },
});

export interface InitCharterWorkspaceOptions {
  targetDir: string;
  demo?: boolean;
  living?: boolean;
  town?: boolean;
  genre?: InitGenreKey;
  name?: string;
  force?: boolean;
}

export interface InitCharterWorkspaceResult {
  action: 'init';
  mode: 'demo' | 'demo-living' | 'starter' | 'town';
  genre?: InitGenreKey;
  targetDir: string;
  projectId: string;
  projectName: string;
  projectJsonPath: string;
  roomCount: number;
  splatCount: number;
  anchorCount: number;
  spriteCount?: number;
  living?: boolean;
  discoverableCount: number;
  solvable: boolean;
  filesWritten: string[];
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function hasExistingProjectFiles(targetReal: string, projectRelPath: string): string | null {
  const candidates = [
    resolveContainedPath(targetReal, projectRelPath),
    resolveContainedPath(targetReal, 'project.charter.json'),
    resolveContainedPath(targetReal, 'world.walkworld.json'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  const topEntries = readdirSync(targetReal, { withFileTypes: true });
  for (const entry of topEntries) {
    if (
      entry.isFile() &&
      (entry.name.endsWith('.walkworld.json') || entry.name.endsWith('.charter.json'))
    ) {
      return resolveContainedPath(targetReal, entry.name);
    }
  }
  return null;
}

/**
 * Builds the 3-room MIT interactive demo (`cloister-chapel-demo`) along with its deterministic
 * crisp thin-surfel 3DGS `.spz` v3 splats and pure raw-RGB 2D anchor JPEG (zero non-commercial assets).
 */
export async function buildInteractiveDemoAssets(): Promise<{
  project: WalkWorldProject;
  courtyardSpz: Buffer;
  naveSpz: Buffer;
  cryptSpz: Buffer;
  cryptAnchorJpeg: Buffer;
}> {
  const { spz: courtyardSpz, cloud: courtyardDecoded } = generateDemoCourtyardSpz(2026);
  const { spz: naveSpz, cloud: naveDecoded } = generateDemoNaveSpz(42);
  const { spz: cryptSpz, cloud: cryptDecoded } = generateDemoCryptSpz(77);
  const cryptAnchor = await generateSyntheticCryptAnchorJpeg(20_000);

  const courtyardSpawnPose = { position: [0, 1.6, 3.2] as [number, number, number], yawDeg: 0, moveRadiusMeters: 4.5 };
  const courtyardEntryPoses = {
    'chapel-nave': { position: [0, 1.6, -2.5] as [number, number, number], yawDeg: 180, moveRadiusMeters: 4.5 },
  };
  const courtyardPortalAnchors = {
    'courtyard--nave': {
      position: [0, 1.55, -4.25] as [number, number, number],
      label: 'Chapel Archway',
      triggerRadiusMeters: 0.9,
      walkThroughEnabled: true,
    },
  };
  const courtyardWalkGrid = extractWalkGrid(courtyardDecoded, {
    spawnPose: courtyardSpawnPose,
    entryPoses: courtyardEntryPoses,
    portalAnchors: courtyardPortalAnchors,
  }).walkGrid;

  const naveSpawnPose = { position: [0, 1.6, 3.2] as [number, number, number], yawDeg: 0, moveRadiusMeters: 4.2 };
  const naveEntryPoses = {
    'crypt-threshold': { position: [-2.0, 1.6, -2.1] as [number, number, number], yawDeg: -140, moveRadiusMeters: 4.2 },
  };
  const navePortalAnchors = {
    'courtyard--nave': {
      position: [0, 1.5, 4.15] as [number, number, number],
      label: 'Return to Cloister Courtyard',
      triggerRadiusMeters: 0.9,
      walkThroughEnabled: true,
    },
    'nave--crypt': {
      position: [-2.6, 1.35, -3.5] as [number, number, number],
      label: 'Descend to Crypt Threshold',
      triggerRadiusMeters: 0.9,
      walkThroughEnabled: true,
    },
  };
  const naveWalkGrid = extractWalkGrid(naveDecoded, {
    spawnPose: naveSpawnPose,
    entryPoses: naveEntryPoses,
    portalAnchors: navePortalAnchors,
  }).walkGrid;

  const cryptSpawnPose = { position: [0, 1.6, 2.2] as [number, number, number], yawDeg: 0, moveRadiusMeters: 3.4 };
  const cryptEntryPoses = {
    'chapel-nave': { position: [0, 1.6, 2.2] as [number, number, number], yawDeg: 0, moveRadiusMeters: 3.4 },
  };
  const cryptPortalAnchors = {
    'nave--crypt': {
      position: [0, 1.5, 3.1] as [number, number, number],
      label: 'Ascend to Chapel Nave',
      triggerRadiusMeters: 0.9,
      walkThroughEnabled: true,
    },
  };
  const cryptWalkGrid = extractWalkGrid(cryptDecoded, {
    spawnPose: cryptSpawnPose,
    entryPoses: cryptEntryPoses,
    portalAnchors: cryptPortalAnchors,
  }).walkGrid;

  const rawProject: WalkWorldProject = {
    schemaVersion: '1.0.0',
    id: DEMO_PROJECT_ID,
    name: 'Cloister Chapel Demo',
    genre: 'dark gothic mystery',
    artPresetId: 'storybook-gouache',
    artDirectionPrompt:
      'Hand-painted nocturnal storybook gouache architecture, moonlit damp limestone, warm amber lantern light, zero modern text',
    tones: ['atmospheric', 'mysterious', 'reverent'],
    startingRoomId: 'cloister-courtyard',
    districts: [
      {
        id: 'cloister-grounds',
        name: 'Cloister Grounds',
        moodPrompt: 'quiet moonlit monastic courtyard overlooking a weathered stone chapel',
        architecturePrompt: 'weathered pale limestone arches, flagstones, wrought iron lanterns',
        safety: 'tense',
        tags: ['cloister', 'moonlit'],
      },
    ],
    buildings: [
      {
        id: 'old-chapel',
        name: 'Old Cloister Chapel',
        exteriorRoomId: 'cloister-courtyard',
        interiorRoomId: 'chapel-nave',
        entryExitId: 'courtyard--nave',
        facadeVisualPrompt: 'pointed stone archway with bolted oak doors and warm amber rose oculus',
      },
    ],
    hubs: [],
    rooms: [
      {
        id: 'cloister-courtyard',
        name: 'Cloister Courtyard',
        scaleKind: 'courtyard',
        districtId: 'cloister-grounds',
        graphRect: { gridX: 0, gridY: 0, gridWidth: 12, gridHeight: 10 },
        povOpeningClause:
          'First-person POV standing on moonlit cobblestones inside a quiet stone cloister courtyard',
        architectureAndMaterials:
          'Central pale flagstone walk framed by arcaded limestone walls, mossy stone well on the left, dark cypress spires, and a bolted chapel archway ahead with a warm glowing lantern pedestal beside it',
        ambient: {
          timeOfDay: 'night',
          lightingPrompt: 'cool silver moonlight over wet stone with warm amber lantern glow to the right',
          weatherPrompt: 'calm mist drifting low across flagstones',
          foleyAudioCues: [
            'gentle night breeze through cypress needles',
            'soft footsteps across damp courtyard flagstones',
          ],
        },
        landmarks: [
          {
            id: 'cloister-well',
            name: 'Mossy Cloister Well',
            visualPrompt: 'circular weathered limestone well with peaked timber canopy to the left',
            distanceHint: 'midground',
          },
          {
            id: 'chapel-arch-landmark',
            name: 'Chapel Archway',
            visualPrompt: 'tall pointed stone archway with iron-banded oak doors straight ahead',
            distanceHint: 'far',
          },
        ],
        occupants: [],
        interactables: [
          {
            id: 'lantern-pedestal',
            name: 'Lantern Pedestal',
            visualPrompt: 'carved stone pedestal bearing a warm glowing wrought-iron lantern',
            distanceHint: 'midground',
            actionKey: 'KeyE',
            actionLabel: 'Lantern Pedestal',
            inspectText:
              'Warm amber glass shields a heavy iron key tied to the lantern bail. You slip the Nave Key free — the bolted chapel archway will yield now.',
            setsFlag: 'nave_key',
            iconKind: 'key',
          },
        ],
        neural: {
          bakedSplat: {
            relativePath: 'splats/cloister-courtyard.spz',
            format: 'spz',
            byteLength: courtyardSpz.byteLength,
            sha256: sha256Hex(courtyardSpz),
            gaussianCount: courtyardDecoded.originalCount,
            spawnPose: courtyardSpawnPose,
            entryPoses: courtyardEntryPoses,
            portalAnchors: courtyardPortalAnchors,
            hotspotAnchors: {
              'lantern-pedestal': {
                position: [1.45, 1.45, -1.2],
              },
            },
            walkGrid: courtyardWalkGrid,
            atmosphere: {
              exposure: 1.05,
              tint: [0.97, 0.99, 1.05],
              fogColor: [0.05, 0.08, 0.14],
              fogDensity: 0.032,
            },
            provenance: {
              generatorId: 'charter-synthetic-demo',
              bakedAt: DEMO_FIXED_TIMESTAMP,
              license: 'MIT',
              commercialUseAllowed: true,
              attribution: 'Procedural MIT 3DGS Cloister Courtyard generated by Charter Worlds',
            },
          },
          causalRules: [],
        },
      },
      {
        id: 'chapel-nave',
        name: 'Chapel Nave',
        scaleKind: 'interior-room',
        districtId: 'cloister-grounds',
        graphRect: { gridX: 16, gridY: 0, gridWidth: 12, gridHeight: 10 },
        povOpeningClause:
          'First-person POV stepping into the vaulted limestone Chapel Nave illuminated by twin candle braziers',
        architectureAndMaterials:
          'Weathered dark-oak pews flanking a damp flagstone aisle, moonlight lancet windows along both walls, stained-glass rose window above a crimson-draped stone altar, and narrow steps descending left toward the crypt',
        ambient: {
          timeOfDay: 'night',
          lightingPrompt: 'warm golden candle braziers contrasting cool silver moonlight through tall lancets',
          foleyAudioCues: [
            'quiet reverberant stone hall air',
            'soft footsteps along chapel flagstones',
          ],
        },
        landmarks: [
          {
            id: 'rose-window',
            name: 'Pointed Rose Window',
            visualPrompt: 'amber and cobalt stained-glass rose window glowing high behind the stone altar',
            distanceHint: 'far',
          },
        ],
        occupants: [],
        interactables: [
          {
            id: 'altar-ledger',
            name: 'Altar Ledger',
            visualPrompt: 'open leather-bound sexton ledger resting beside brass candelabras on the altar',
            distanceHint: 'midground',
            actionKey: 'KeyE',
            actionLabel: 'Altar Ledger',
            inspectText:
              'The sexton’s ink is still sharp: "Three lanterns keep the cloister watch — one beside the arch, one upon the altar, and one sealed beneath the north crypt steps."',
            setsFlag: 'ledger_read',
            iconKind: 'lore',
          },
        ],
        neural: {
          bakedSplat: {
            relativePath: 'splats/chapel-nave.spz',
            format: 'spz',
            byteLength: naveSpz.byteLength,
            sha256: sha256Hex(naveSpz),
            gaussianCount: naveDecoded.originalCount,
            spawnPose: naveSpawnPose,
            entryPoses: naveEntryPoses,
            portalAnchors: navePortalAnchors,
            hotspotAnchors: {
              'altar-ledger': {
                position: [0.25, 1.35, -3.85],
              },
            },
            walkGrid: naveWalkGrid,
            atmosphere: {
              exposure: 1.06,
              tint: [1.04, 1.0, 0.95],
              fogColor: [0.08, 0.06, 0.07],
              fogDensity: 0.024,
            },
            provenance: {
              generatorId: 'charter-synthetic-demo',
              bakedAt: DEMO_FIXED_TIMESTAMP,
              license: 'MIT',
              commercialUseAllowed: true,
              attribution: 'Procedural MIT 3DGS Chapel Nave generated by Charter Worlds',
            },
          },
          causalRules: [],
        },
      },
      {
        id: 'crypt-threshold',
        name: 'Crypt Threshold',
        scaleKind: 'interior-room',
        districtId: 'cloister-grounds',
        graphRect: { gridX: 32, gridY: 0, gridWidth: 12, gridHeight: 10 },
        povOpeningClause:
          'First-person POV descending damp limestone steps into the quiet vaulted Crypt Threshold',
        architectureAndMaterials:
          'Cold blue-slate ashlar archway framing a warm amber hanging lantern and a dark iron-bound reliquary resting on a weathered stone plinth',
        ambient: {
          timeOfDay: 'underground',
          lightingPrompt: 'single warm hanging lantern reflecting off damp slate stonework',
          foleyAudioCues: [
            'slow water drip echoing in stone crypt',
            'cool subterranean draft along damp steps',
          ],
        },
        landmarks: [
          {
            id: 'crypt-arch',
            name: 'Slate Vault Archway',
            visualPrompt: 'beveled blue-slate stone arch framing the recessed reliquary niche',
            distanceHint: 'midground',
          },
        ],
        occupants: [],
        interactables: [
          {
            id: 'sealed-reliquary',
            name: 'Sealed Reliquary',
            visualPrompt: 'iron-bound reliquary chest stamped with an intact lantern wax crest',
            distanceHint: 'midground',
            actionKey: 'KeyE',
            actionLabel: 'Sealed Reliquary',
            inspectText:
              'An iron-bound reliquary rests behind the wet stonework, its three-lantern wax crest unbroken. All three cloister clues now align.',
            setsFlag: 'reliquary_noted',
            iconKind: 'clue',
          },
        ],
        neural: {
          bakedSplat: {
            relativePath: 'splats/crypt-threshold.spz',
            format: 'spz',
            byteLength: cryptSpz.byteLength,
            sha256: sha256Hex(cryptSpz),
            gaussianCount: cryptDecoded.originalCount,
            spawnPose: cryptSpawnPose,
            entryPoses: cryptEntryPoses,
            portalAnchors: cryptPortalAnchors,
            hotspotAnchors: {
              'sealed-reliquary': {
                position: [0, 1.25, -2.55],
              },
            },
            walkGrid: cryptWalkGrid,
            atmosphere: {
              exposure: 1.04,
              tint: [0.95, 0.98, 1.06],
              fogColor: [0.04, 0.06, 0.11],
              fogDensity: 0.028,
            },
            provenance: {
              generatorId: 'charter-synthetic-demo',
              bakedAt: DEMO_FIXED_TIMESTAMP,
              license: 'MIT',
              commercialUseAllowed: true,
              attribution: 'Procedural MIT 3DGS Crypt Threshold generated by Charter Worlds',
            },
          },
          canonicalAnchor: {
            relativePath: 'anchors/crypt-threshold.jpg',
            mimeType: 'image/jpeg',
            width: ANCHOR_WIDTH,
            height: ANCHOR_HEIGHT,
            byteLength: cryptAnchor.buffer.byteLength,
            sha256: cryptAnchor.sha256,
            architecturalOnly: true,
            provenance: {
              kind: 'still-pregen',
              providerId: 'charter-synthetic-demo',
              capturedAt: DEMO_FIXED_TIMESTAMP,
              synthIdWatermarked: false,
              license: 'MIT',
              commercialUseAllowed: true,
              attribution: 'Procedural MIT raw-RGB Crypt Threshold anchor generated by Charter Worlds',
            },
          },
          causalRules: [],
        },
      },
    ],
    exits: [
      {
        id: 'courtyard--nave',
        fromRoomId: 'cloister-courtyard',
        toRoomId: 'chapel-nave',
        bidirectional: true,
        kind: 'archway',
        visualPortalPrompt: 'pointed limestone archway with bolted iron-banded oak chapel doors',
        transitionLabel: 'Chapel Archway',
        transitionNarration:
          'The Nave Key turns with a heavy iron click. You step through the stone archway into the candlelit Chapel Nave.',
        requiresFlag: 'nave_key',
        lockedMessage:
          'The iron chapel latch is cold and bolted. Inspect the Lantern Pedestal beside the arch.',
      },
      {
        id: 'nave--crypt',
        fromRoomId: 'chapel-nave',
        toRoomId: 'crypt-threshold',
        bidirectional: true,
        kind: 'stairs',
        visualPortalPrompt: 'narrow damp limestone stairs descending beneath the north transept',
        transitionLabel: 'Descend to Crypt Threshold',
        transitionNarration:
          'Cold stone steps wind beneath the north transept into the quiet Crypt Threshold.',
      },
    ],
  };

  const project = WalkWorldProjectSchema.parse(rawProject);
  const audit = auditTownReachability(project);
  if (!audit.solvable || audit.findings.some((f) => f.severity === 'error')) {
    throw new ProjectInitError(
      'INIT_INVALID_PROJECT',
      `Generated demo project failed town reachability audit (${audit.findings.map((f) => f.code).join(', ')})`,
    );
  }

  return {
    project,
    courtyardSpz,
    naveSpz,
    cryptSpz,
    cryptAnchorJpeg: cryptAnchor.buffer,
  };
}

/**
 * Initializes a Charter Worlds data directory on disk (CLI-only).
 * Refuses to overwrite existing project JSON unless `force: true`.
 * Every write is strictly routed through `resolveContainedPath(targetReal, CONSTANT_REL_PATH)`.
 */
export async function initCharterWorkspace(
  options: InitCharterWorkspaceOptions,
): Promise<InitCharterWorkspaceResult> {
  const demo = Boolean(options.demo);
  const living = Boolean(options.living);
  const town = Boolean(options.town);
  const force = Boolean(options.force);
  const genre: InitGenreKey = options.genre ?? 'gothic';
  if (living && !demo) {
    throw new ProjectInitError(
      'INIT_INVALID_PROJECT',
      '--living requires --demo (Living Showcase is built on top of the 3-room cloister-chapel-demo).',
    );
  }
  if (town && demo) {
    throw new ProjectInitError(
      'INIT_INVALID_PROJECT',
      '--town cannot be combined with --demo (--demo already scaffolds the 3-room cloister-chapel-demo).',
    );
  }
  const template = GENRE_STARTER_TEMPLATES[genre];
  const customName = options.name?.trim() || undefined;
  const targetAbs = resolve(options.targetDir);
  mkdirSync(targetAbs, { recursive: true });
  const targetReal = realpathSync(targetAbs);

  const resolvedNonDemoName = customName ?? (town ? template.defaultTownName : template.defaultRoomName);
  const resolvedNonDemoId = town
    ? slugifyId(resolvedNonDemoName, `${genre}-town`)
    : customName
      ? slugifyId(customName, STARTER_PROJECT_ID)
      : STARTER_PROJECT_ID;
  const projectRel = demo
    ? DEMO_PROJECT_JSON_REL
    : `worlds/${resolvedNonDemoId}/project.charter.json`;
  const existing = hasExistingProjectFiles(targetReal, projectRel);
  if (existing && !force) {
    throw new ProjectInitError(
      'INIT_TARGET_EXISTS',
      `Refusing to overwrite existing Charter Worlds project file: ${existing}`,
    );
  }

  const filesWritten: string[] = [];
  const writeContained = (relPath: string, data: Buffer | Uint8Array | string): string => {
    const dest = resolveContainedPath(targetReal, relPath);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, data);
    filesWritten.push(relPath);
    return dest;
  };

  if (demo && living) {
    const built = await buildLivingDemoAssets();
    writeContained(DEMO_COURTYARD_SPLAT_REL, built.courtyardSpz);
    writeContained(DEMO_NAVE_SPLAT_REL, built.naveSpz);
    writeContained(DEMO_CRYPT_SPLAT_REL, built.cryptSpz);
    writeContained(DEMO_CRYPT_ANCHOR_REL, built.cryptAnchorJpeg);
    for (const spr of built.sprites) {
      writeContained(`worlds/${DEMO_PROJECT_ID}/${spr.relativePath}`, spr.buffer);
    }
    const projectJsonPath = writeContained(
      DEMO_PROJECT_JSON_REL,
      JSON.stringify(built.project, null, 2) + '\n',
    );
    const audit = auditTownReachability(built.project);
    return {
      action: 'init',
      mode: 'demo-living',
      living: true,
      targetDir: targetReal,
      projectId: built.project.id,
      projectName: built.project.name,
      projectJsonPath,
      roomCount: built.project.rooms.length,
      splatCount: 3,
      anchorCount: 1,
      spriteCount: built.sprites.length,
      discoverableCount: audit.discoverableCount,
      solvable: audit.solvable,
      filesWritten,
    };
  }

  if (demo) {
    const built = await buildInteractiveDemoAssets();
    writeContained(DEMO_COURTYARD_SPLAT_REL, built.courtyardSpz);
    writeContained(DEMO_NAVE_SPLAT_REL, built.naveSpz);
    writeContained(DEMO_CRYPT_SPLAT_REL, built.cryptSpz);
    writeContained(DEMO_CRYPT_ANCHOR_REL, built.cryptAnchorJpeg);
    const projectJsonPath = writeContained(
      DEMO_PROJECT_JSON_REL,
      JSON.stringify(built.project, null, 2) + '\n',
    );
    const audit = auditTownReachability(built.project);
    return {
      action: 'init',
      mode: 'demo',
      targetDir: targetReal,
      projectId: built.project.id,
      projectName: built.project.name,
      projectJsonPath,
      roomCount: built.project.rooms.length,
      splatCount: 3,
      anchorCount: 1,
      discoverableCount: audit.discoverableCount,
      solvable: audit.solvable,
      filesWritten,
    };
  }

  const preset = selectDefaultArtPreset(template.genreLabel, template.tonesHint);

  if (town) {
    const templateId = selectStarterTownTemplateForGenre(template.genreLabel);
    const baseTown = createStarterTownProject(resolvedNonDemoName, template.genreLabel, templateId);
    const exteriorRoom =
      baseTown.rooms.find((r) => r.id === baseTown.startingRoomId) ?? baseTown.rooms[0]!;
    const interiorRooms = baseTown.rooms.filter((r) => r.id !== exteriorRoom.id);

    const bakedRooms = baseTown.rooms.map((r, idx) => {
      const isExterior = r.id === exteriorRoom.id;
      const interiorIndex = isExterior ? -1 : interiorRooms.findIndex((ir) => ir.id === r.id);
      const role: StarterTownRoomRole = isExterior
        ? 'exterior'
        : interiorIndex === 0
          ? 'interior-primary'
          : 'interior-secondary';

      const { spz, cloud, atmosphere } = generateStarterTownRoomSpz(templateId, role);
      const splatRelPath = `splats/${r.id}.spz`;
      writeContained(`worlds/${resolvedNonDemoId}/${splatRelPath}`, spz);

      const spawnPose: NonNullable<BakedSplatRef['spawnPose']> = isExterior
        ? { position: [0, 1.6, 3.2], yawDeg: 0, moveRadiusMeters: 4.4 }
        : { position: [0, 1.6, 2.8], yawDeg: 0, moveRadiusMeters: 3.9 };

      const entryPoses: Record<string, NonNullable<BakedSplatRef['spawnPose']>> = {};
      const portalAnchors: Record<string, PortalAnchor3D> = {};

      if (isExterior) {
        const portalXSlots = [-2.2, 2.2];
        const connectedExits = baseTown.exits.filter(
          (e) => e.fromRoomId === r.id || (e.bidirectional && e.toRoomId === r.id),
        );
        connectedExits.forEach((exit, exitIdx) => {
          const otherRoomId = exit.fromRoomId === r.id ? exit.toRoomId : exit.fromRoomId;
          const slotX = portalXSlots[exitIdx] ?? (exitIdx % 2 === 0 ? -2.2 : 2.2);
          entryPoses[otherRoomId] = {
            position: [slotX, 1.6, -2.9],
            yawDeg: 180,
            moveRadiusMeters: 4.4,
          };
          portalAnchors[exit.id] = {
            position: [slotX, 1.55, -4.25],
            label: exit.transitionLabel,
            triggerRadiusMeters: 0.9,
            walkThroughEnabled: true,
          };
        });
      } else {
        const connectedExits = baseTown.exits.filter(
          (e) => e.fromRoomId === r.id || (e.bidirectional && e.toRoomId === r.id),
        );
        for (const exit of connectedExits) {
          const otherRoomId = exit.fromRoomId === r.id ? exit.toRoomId : exit.fromRoomId;
          const otherRoom = baseTown.rooms.find((cand) => cand.id === otherRoomId);
          entryPoses[otherRoomId] = {
            position: [0, 1.6, 2.8],
            yawDeg: 0,
            moveRadiusMeters: 3.9,
          };
          portalAnchors[exit.id] = {
            position: [0, 1.5, 3.85],
            label: otherRoom ? `Return to ${otherRoom.name}` : exit.transitionLabel,
            triggerRadiusMeters: 0.9,
            walkThroughEnabled: true,
          };
        }
      }

      const hotspotAnchors: Record<string, HotspotAnchor3D> = {};
      r.interactables.forEach((ia, iaIdx) => {
        hotspotAnchors[ia.id] = {
          position: isExterior
            ? [1.55 + iaIdx * 0.4, 1.35, -1.35]
            : [0.3 + iaIdx * 0.4, 1.3, -3.1],
        };
      });

      const occupantAnchors: Record<string, OccupantAnchor3D> = {};
      const exteriorOccSlots: ReadonlyArray<readonly [number, number, number]> = [
        [-1.55, 0, -1.35],
        [-2.2, 0, 1.2],
        [2.2, 0, 1.2],
      ];
      const interiorOccSlots: ReadonlyArray<readonly [number, number, number]> = [
        [-1.4, 0, -1.6],
        [1.6, 0, -1.6],
        [-1.8, 0, 0.4],
      ];
      r.occupants.forEach((occ, occIdx) => {
        const slots = isExterior ? exteriorOccSlots : interiorOccSlots;
        const pos = slots[occIdx] ?? [
          (occIdx % 2 === 0 ? -1 : 1) * (1.4 + Math.floor(occIdx / 2) * 0.6),
          0,
          -1.4 + Math.floor(occIdx / 2) * 0.8,
        ];
        occupantAnchors[occ.id] = {
          position: [pos[0], pos[1], pos[2]],
          facingYawDeg: 0,
          collisionRadiusMeters: 0.3,
          interactRadiusMeters: 2.2,
          solid: true,
          label: occ.name,
          ...(occ.dialogueId ? { dialogueId: occ.dialogueId } : {}),
        };
      });

      const walkGrid = extractWalkGrid(cloud, {
        spawnPose,
        entryPoses,
        portalAnchors,
      }).walkGrid;

      const roomWithAmbient =
        idx === 0
          ? {
              ...r,
              ambient: {
                ...r.ambient,
                timeOfDay: template.timeOfDay,
                lightingPrompt: template.townLightingPrompt,
                ...(template.townWeatherPrompt ? { weatherPrompt: template.townWeatherPrompt } : {}),
                foleyAudioCues: [...template.townFoleyCues],
              },
            }
          : r;

      return {
        ...roomWithAmbient,
        neural: {
          ...roomWithAmbient.neural,
          bakedSplat: {
            relativePath: splatRelPath,
            format: 'spz' as const,
            byteLength: spz.byteLength,
            sha256: sha256Hex(spz),
            gaussianCount: cloud.originalCount,
            spawnPose,
            entryPoses,
            portalAnchors,
            hotspotAnchors,
            ...(Object.keys(occupantAnchors).length > 0 ? { occupantAnchors } : {}),
            walkGrid,
            atmosphere,
            provenance: {
              generatorId: 'charter-synthetic-starter-town',
              bakedAt: DEMO_FIXED_TIMESTAMP,
              license: 'MIT' as const,
              commercialUseAllowed: true,
              attribution: `Procedural MIT 3DGS ${r.name} (${templateId}) generated by Charter Worlds`,
            },
          },
        },
      };
    });

    const townProject = WalkWorldProjectSchema.parse({
      ...baseTown,
      schemaVersion: '1.0.0',
      id: resolvedNonDemoId,
      name: resolvedNonDemoName,
      genre: template.genreLabel,
      tones: [...preset.tones],
      artPresetId: preset.id,
      artDirectionPrompt: preset.artDirectionPrompt,
      districts: baseTown.districts.map((d, idx) =>
        idx === 0
          ? {
              ...d,
              name: template.townDistrictName,
              architecturePrompt: template.townArchitecturePrompt,
              moodPrompt: template.townMoodPrompt,
              tags: [...new Set([...d.tags, genre])],
            }
          : d,
      ),
      rooms: bakedRooms,
    });
    const audit = auditTownReachability(townProject);
    if (!audit.solvable || audit.findings.some((f) => f.severity === 'error')) {
      throw new ProjectInitError(
        'INIT_INVALID_PROJECT',
        `Generated ${genre} town failed reachability audit (${audit.findings.map((f) => f.code).join(', ')})`,
      );
    }
    const projectJsonPath = writeContained(
      projectRel,
      JSON.stringify(townProject, null, 2) + '\n',
    );
    return {
      action: 'init',
      mode: 'town',
      genre,
      targetDir: targetReal,
      projectId: townProject.id,
      projectName: townProject.name,
      projectJsonPath,
      roomCount: townProject.rooms.length,
      splatCount: townProject.rooms.length,
      anchorCount: 0,
      discoverableCount: audit.discoverableCount,
      solvable: audit.solvable,
      filesWritten,
    };
  }

  const baseStarter = createBlankRoomProject(resolvedNonDemoName, template.genreLabel);
  const firstRoom = baseStarter.rooms[0]!;
  const starter = WalkWorldProjectSchema.parse({
    ...baseStarter,
    schemaVersion: '1.0.0',
    id: resolvedNonDemoId,
    name: resolvedNonDemoName,
    genre: template.genreLabel,
    tones: [...preset.tones],
    artPresetId: preset.id,
    artDirectionPrompt: preset.artDirectionPrompt,
    districts: baseStarter.districts.map((d, idx) =>
      idx === 0
        ? {
            ...d,
            name: template.districtName,
            architecturePrompt: template.districtArchitecture,
            moodPrompt: template.districtMood,
            tags: [...new Set([...d.tags, genre])],
          }
        : d,
    ),
    rooms: [
      {
        ...firstRoom,
        name: template.roomName,
        povOpeningClause: template.povOpeningClause,
        architectureAndMaterials: template.architectureAndMaterials,
        ambient: {
          timeOfDay: template.timeOfDay,
          lightingPrompt: template.lightingPrompt,
          ...(template.weatherPrompt ? { weatherPrompt: template.weatherPrompt } : {}),
          foleyAudioCues: [...template.foleyAudioCues],
        },
        landmarks: [
          {
            id: 'main-landmark',
            name: template.landmarkName,
            visualPrompt: template.landmarkPrompt,
            distanceHint: 'far',
          },
        ],
        interactables: [
          {
            id: 'starter-lamp',
            name: template.interactableName,
            visualPrompt: template.interactablePrompt,
            distanceHint: 'far',
            actionKey: 'KeyE',
            actionLabel: template.actionLabel,
            inspectText: template.impulsePrompt,
            setsFlag: `inspected_${genre}_starter`,
            iconKind: 'lore',
            impulsePrompt: template.impulsePrompt,
          },
        ],
      },
    ],
  });
  const audit = auditTownReachability(starter);
  if (!audit.solvable || audit.findings.some((f) => f.severity === 'error')) {
    throw new ProjectInitError(
      'INIT_INVALID_PROJECT',
      `Generated ${genre} starter failed reachability audit (${audit.findings.map((f) => f.code).join(', ')})`,
    );
  }
  const projectJsonPath = writeContained(
    projectRel,
    JSON.stringify(starter, null, 2) + '\n',
  );
  return {
    action: 'init',
    mode: 'starter',
    genre,
    targetDir: targetReal,
    projectId: starter.id,
    projectName: starter.name,
    projectJsonPath,
    roomCount: starter.rooms.length,
    splatCount: 0,
    anchorCount: 0,
    discoverableCount: audit.discoverableCount,
    solvable: audit.solvable,
    filesWritten,
  };
}
