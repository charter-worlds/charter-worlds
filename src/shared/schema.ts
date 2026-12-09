// src/shared/schema.ts
import { z } from 'zod';

export const ANCHOR_MAX_BYTES = 44_000;
export const WEBRTC_SCTP_MAX_BYTES = 65_536;
export const ANCHOR_WIDTH = 1280 as const;
export const ANCHOR_HEIGHT = 720 as const;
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
  localAmbientStem: z.string().optional(),
});
export type AmbientSpec = z.infer<typeof AmbientSpecSchema>;

export const AnchorImageRefSchema = z.object({
  relativePath: z.string().min(1),
  mimeType: z.literal('image/jpeg'),
  width: z.literal(ANCHOR_WIDTH),
  height: z.literal(ANCHOR_HEIGHT),
  byteLength: z.number().int().positive().max(ANCHOR_MAX_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  architecturalOnly: z.boolean(),
  provenance: z.object({
    kind: z.enum(['manual-upload', 'still-pregen', 'pinned-walk-frame']),
    providerId: z.string().optional(),
    capturedAt: z.string().min(1),
    synthIdWatermarked: z.boolean(),
  }),
});
export type AnchorImageRef = z.infer<typeof AnchorImageRefSchema>;

export const BakedSplatRefSchema = z.object({
  relativePath: z.string().min(1), // e.g. 'splats/chapel-nave.spz'
  format: z.enum(['spz', 'ply']), // Prefer '.spz' (~4-8 MB compressed vs 50-90 MB raw .ply)
  byteLength: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  gaussianCount: z.number().int().positive().optional(),
  spawnPose: z
    .object({
      position: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
      yawDeg: z.number().finite(),
      moveRadiusMeters: z.number().positive().max(25), // e.g. 2.5m clamp before single-view disocclusion fringes
    })
    .optional(),
  provenance: z.object({
    generatorId: z.string().min(1), // e.g. 'flashworld' | 'manual-upload'
    sourceAnchorSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    bakedAt: z.string().min(1),
  }),
});
export type BakedSplatRef = z.infer<typeof BakedSplatRefSchema>;

export const CausalRuleSpecSchema = z.object({
  id: z.string().min(1),
  triggerSubject: z.string().min(1),
  effectDescription: z.string().min(1),
  spawnFarFromPlayer: z.boolean(),
  enabled: z.boolean(),
});
export type CausalRuleSpec = z.infer<typeof CausalRuleSpecSchema>;

export const RoomOccupantSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  role: z.enum(['npc', 'merchant', 'guard', 'hostile', 'companion']),
  appearancePrompt: z.string().min(1),
  waitForTrigger: z.boolean(),
  greetingDialogue: z.string().optional(),
  engineEntityId: z.string().optional(),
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
});
export type RoomInteractable = z.infer<typeof RoomInteractableSchema>;

export const RoomNodeSchema = z.object({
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

export const WalkWorldProjectSchema = z
  .object({
    schemaVersion: z.literal('1.0.0'),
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
    importedFrom: z
      .object({
        format: z.literal('world-forge'),
        sourceProjectId: z.string().min(1),
        sourceHash: z.string().min(1).optional(),
        worldForgeVersion: z.string().min(1),
        importedAt: z.string().min(1),
        fidelity: z.object({
          kept: z.array(z.string()),
          simplified: z.array(z.string()),
          dropped: z.array(z.string()),
        }),
      })
      .optional(),
  })
  .superRefine((proj, ctx) => {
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

export function slugifyId(input: string, fallback: string = 'world'): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || fallback;
}

/** Create a clean, genre-agnostic single walkable room from scratch ($0 offline starter). */
export function createBlankRoomProject(
  name: string = 'Untitled Room',
  genre: string = 'atmospheric fiction',
): WalkWorldProject {
  const id = slugifyId(name, 'untitled-room');
  return WalkWorldProjectSchema.parse({
    schemaVersion: '1.0.0',
    id,
    name: name.trim() || 'Untitled Room',
    genre: genre.trim() || 'atmospheric fiction',
    tones: ['grounded', 'tactile'],
    artDirectionPrompt:
      'Stylized painterly illustration with grounded architectural proportions, rich surface textures, and natural bounce light',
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

/** Create a starter 3-room walkable town (Square + Inn + Workshop) demonstrating street <-> interior links. */
export function createStarterTownProject(
  name: string = 'Harbor Crossing',
  genre: string = 'low-fantasy frontier',
): WalkWorldProject {
  const id = slugifyId(name, 'harbor-crossing');
  return WalkWorldProjectSchema.parse({
    schemaVersion: '1.0.0',
    id,
    name: name.trim() || 'Harbor Crossing',
    genre: genre.trim() || 'low-fantasy frontier',
    tones: ['lived-in', 'atmospheric'],
    artDirectionPrompt:
      'Stylized painterly illustration with crisp architectural silhouettes, tactile brushwork, and warm golden-hour contrast',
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

/**
 * Phase 2 Two-File Export Seam: splits WalkWorldProject cleanly into:
 * 1) contentPack: deterministic @ai-rpg-engine/content-schema skeleton (RoomSchema + EntitySchema IDs 1:1)
 * 2) stageManifest: presentation-only neural anchors, Foley, and causal rules (mutating never changes sim hashes)
 */
export function buildPhase2SplitExport(project: WalkWorldProject): {
  contentPack: Record<string, unknown>;
  stageManifest: Record<string, unknown>;
} {
  const zones = project.rooms.map((room) => {
    const connected = project.exits
      .filter((e) => e.fromRoomId === room.id || (e.bidirectional && e.toRoomId === room.id))
      .map((e) => ({
        targetZoneId: e.fromRoomId === room.id ? e.toRoomId : e.fromRoomId,
        label: e.transitionLabel,
        kind: e.kind,
      }));
    return {
      id: room.id,
      name: room.name,
      description: room.architectureAndMaterials,
      districtId: room.districtId,
      neighbors: Array.from(new Set(connected.map((c) => c.targetZoneId))),
      exits: connected,
      interactables: room.interactables.map((ia) => ({
        id: ia.engineInteractableId ?? ia.id,
        name: ia.name,
        label: ia.actionLabel ?? `Inspect ${ia.name}`,
      })),
    };
  });

  const entities = project.rooms.flatMap((room) =>
    room.occupants.map((occ) => ({
      id: occ.engineEntityId ?? occ.id,
      name: occ.name,
      role: occ.role,
      zoneId: room.id,
      greetingLine: occ.greetingDialogue,
    })),
  );

  return {
    contentPack: {
      schemaVersion: '1.0.0',
      target: '@ai-rpg-engine/content-schema',
      id: project.id,
      name: project.name,
      genre: project.genre,
      tones: project.tones,
      startingZoneId: project.startingRoomId,
      districts: project.districts.map((d) => ({
        id: d.id,
        name: d.name,
        safety: d.safety,
        controllingFaction: d.controllingFaction,
        tags: d.tags,
      })),
      zones,
      entities,
    },
    stageManifest: {
      schemaVersion: '1.0.0',
      projectId: project.id,
      artDirectionPrompt: project.artDirectionPrompt,
      rooms: project.rooms.map((room) => ({
        roomId: room.id,
        scaleKind: room.scaleKind,
        povOpeningClause: room.povOpeningClause,
        ambient: room.ambient,
        landmarks: room.landmarks,
        neural: room.neural,
      })),
      buildings: project.buildings,
    },
  };
}
