// src/shared/schema.ts
import { z } from 'zod';

export const ANCHOR_MAX_BYTES = 46_000;
export const ANCHOR_WIDTH = 1280 as const;
export const ANCHOR_HEIGHT = 720 as const;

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
    entryAnchors: z.record(z.string(), AnchorImageRefSchema).optional(),
    causalRules: z.array(CausalRuleSpecSchema),
    manualPromptOverride: z.string().optional(),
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
