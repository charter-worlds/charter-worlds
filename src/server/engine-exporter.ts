// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/engine-exporter.ts
// Server/CLI-only 1-click multi-engine exporter (Godot 4, Unity 6, UE5, glTF KHR_gaussian_splatting).
// Emits SH0-honest normalized splats, co-registered room.collision.glb meshes, world.cw.json,
// compile-safe engine glue scripts (zero 3rd-party plugin imports), and concise IMPORT.md guides.
// Strictly excluded from dist/player/ (0 bytes in standalone Web Player).

import { createHash } from 'node:crypto';
import { compileBlockouts } from './room-blockout.js';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { CW_SCHEMA_VERSION, buildRoomCollisionGlb } from '../shared/glb-writer.js';
import { inferRoomAcousticProfile, type RoomAcousticProfile } from '../shared/player-state.js';
import { compileContentPack } from '../shared/rpg-compile.js';
import {
  DEFAULT_OCCUPANT_COLLISION_RADIUS_METERS,
  DEFAULT_OCCUPANT_INTERACT_RADIUS_METERS,
  type PropStateTransition,
} from '../shared/living-schema.js';
import {
  serializeCharterContentPack,
  type BundleOmittedAsset,
  type EquipmentRarityKey,
  type EquipmentSlotKey,
  type OccupantAiProfile,
  type OccupantCombatStats,
  type RoomNode,
  type WalkGridData,
} from '../shared/schema.js';
import {
  DEFAULT_SPLAT_SPAWN_POSE,
  normalizeSplatAtmosphere,
  type SplatAtmosphere,
  type SplatSpawnPose,
} from '../shared/splat-math.js';
import { computeWalkGridTransformHash, extractWalkGrid } from '../shared/walk-grid.js';
import { decodeWalkGrid, type DecodedWalkGrid } from '../shared/walk-grid-runtime.js';
import { buildGodotPostImportScript, buildGodotRoomControllerScript } from './engine-templates/godot.js';
import { buildImportGuideMarkdown } from './engine-templates/guides.js';
import { buildUe5ImportScript } from './engine-templates/ue5.js';
import { buildUnityRoomTriggersScript, buildUnitySetupScript } from './engine-templates/unity.js';
import { resolveContainedPath } from './path-guard.js';
import type { ProjectStore } from './project-store.js';
import {
  bakeNormalizedSplat,
  decodeSplatAsyncForBake,
  decodeSplatSyncForBake,
  encodeBakedPlyRdf,
  encodeBakedSplatGlb,
  encodeBakedSpzV3,
  encodeBakedSpzV3Async,
} from './splat-baker.js';
import { collectExportProjectAssets, runExportPreflightGate } from './tar-bundle.js';
import { encodeDeterministicZip, encodeDeterministicZipAsync, type ZipEntryInput } from './zip-writer.js';

export type EngineExportTarget = 'godot' | 'unity' | 'ue5' | 'gltf';

export const ALLOWED_ENGINE_TARGETS: ReadonlySet<EngineExportTarget> = new Set([
  'godot',
  'unity',
  'ue5',
  'gltf',
]);

export function isEngineExportTarget(value: string): value is EngineExportTarget {
  return ALLOWED_ENGINE_TARGETS.has(value as EngineExportTarget);
}

export interface ExportEnginePackOptions {
  readonly target: EngineExportTarget;
  /** Validated at the same boundary as external CLI plans. */
  readonly blockout?: unknown;
  readonly outDir?: string;
  readonly zipPath?: string;
  readonly returnZipBuffer?: boolean;
  readonly commercialOnly?: boolean;
  readonly stripNc?: boolean;
  readonly allowUnsolvable?: boolean;
  readonly exportedAt?: string;
}

export interface EngineWorldRoomManifest {
  readonly id: string;
  readonly name: string;
  readonly scaleKind: RoomNode['scaleKind'];
  readonly splatFile?: string;
  readonly collisionGlbFile?: string;
  readonly splatFormat?: 'ply-rdf-meters' | 'spz-v3-rub' | 'khr-gaussian-splatting-glb';
  readonly bakedCentroidRub?: [number, number, number];
  readonly shDegreeIn?: number;
  readonly shDegreeOut?: 0;
  readonly higherOrderShStripped?: boolean;
  readonly gaussianCount?: number;
  readonly prunedCount?: number;
  readonly atmosphere?: SplatAtmosphere;
  readonly acoustics: RoomAcousticProfile;
  readonly spawns: {
    readonly default: SplatSpawnPose;
    readonly entries: Record<string, SplatSpawnPose>;
  };
  readonly portals: Array<{
    readonly exitId: string;
    readonly targetRoomId?: string;
    readonly label: string;
    readonly position: [number, number, number];
    readonly triggerRadiusMeters: number;
    readonly walkThroughEnabled: boolean;
    readonly requiresFlag?: string;
    readonly lockedMessage?: string;
  }>;
  readonly hotspots: Array<{
    readonly interactableId: string;
    readonly name: string;
    readonly iconKind: string;
    readonly position: [number, number, number];
    readonly inspectText?: string;
    readonly setsFlag?: string;
    readonly requiresFlag?: string;
    readonly propInitialState?: string;
    readonly propStates?: Array<{
      readonly id: string;
      readonly label?: string;
      readonly visible: boolean;
      readonly spriteLayerIndex?: number;
      readonly collisionRadiusMeters?: number;
      readonly spriteFile?: string;
      readonly standeeKind?: string;
      readonly frameCount?: number;
      readonly footBaselineRatio?: number;
      readonly directionOrder?: 'cw' | 'ccw';
      readonly azimuthOffsetDeg?: number;
    }>;
    readonly propMachine?: {
      readonly initialState: string;
      readonly states: Array<{
        readonly id: string;
        readonly label?: string;
        readonly visible: boolean;
        readonly spriteLayerIndex?: number;
        readonly collisionRadiusMeters?: number;
        readonly spriteFile?: string;
        readonly standeeKind?: string;
        readonly frameCount?: number;
        readonly footBaselineRatio?: number;
        readonly directionOrder?: 'cw' | 'ccw';
        readonly azimuthOffsetDeg?: number;
      }>;
      readonly transitions: PropStateTransition[];
      readonly standeeKind?: string;
      readonly frameCount?: number;
    };
    readonly spriteFile?: string;
    readonly standeeKind?: string;
    readonly frameCount?: number;
    readonly footBaselineRatio?: number;
    readonly directionOrder?: 'cw' | 'ccw';
    readonly azimuthOffsetDeg?: number;
  }>;
  readonly occupants: Array<{
    readonly occupantId: string;
    readonly entityId: string;
    readonly name: string;
    readonly role: string;
    readonly position: [number, number, number];
    readonly facingYawDeg: number;
    readonly collisionRadiusMeters: number;
    readonly interactRadiusMeters: number;
    readonly solid: boolean;
    readonly dialogueId?: string;
    readonly spriteFile?: string;
    readonly standeeKind?: string;
    readonly frameCount: number;
    readonly footBaselineRatio?: number;
    readonly directionOrder?: 'cw' | 'ccw';
    readonly azimuthOffsetDeg?: number;
    readonly worldWidthMeters: number;
    readonly worldHeightMeters: number;
    readonly faction?: string;
    readonly aiProfile?: OccupantAiProfile;
    readonly combatStats?: OccupantCombatStats;
    readonly engageOnEntry?: boolean;
    readonly aggroRadiusMeters?: number;
    readonly defeatSetsFlag?: string;
    readonly lootItemIds?: string[];
  }>;
  readonly exits: Array<{
    readonly id: string;
    readonly targetRoomId: string;
    readonly kind: string;
    readonly label: string;
    readonly bidirectional: boolean;
    readonly requiresFlag?: string;
  }>;
}

export interface EngineWorldManifest {
  readonly formatVersion: 1;
  readonly cwSchemaVersion: typeof CW_SCHEMA_VERSION;
  readonly target: EngineExportTarget;
  readonly projectId: string;
  readonly name: string;
  readonly genre: string;
  readonly startingRoomId: string;
  readonly exportedAt: string;
  readonly commercialOnly: boolean;
  readonly omittedAssets: BundleOmittedAsset[];
  readonly rpgPackFile?: string;
  readonly spriteFiles: string[];
  readonly voiceFiles?: string[];
  readonly voiceStems?: Array<{
    readonly id: string;
    readonly relativePath: string;
    readonly voiceId: string;
    readonly speed: number;
    readonly mimeType: 'audio/mpeg' | 'audio/wav';
    readonly captionText: string;
  }>;
  readonly questsSummary?: Array<{
    readonly id: string;
    readonly name: string;
    readonly activeFromStart: boolean;
    readonly stageCount: number;
  }>;
  readonly equipmentSummary?: Array<{
    readonly id: string;
    readonly name: string;
    readonly slot: EquipmentSlotKey;
    readonly rarity: EquipmentRarityKey;
    readonly statModifiers?: {
      readonly might?: number;
      readonly agility?: number;
      readonly will?: number;
    };
    readonly resourceModifiers?: {
      readonly maxHp?: number;
      readonly maxStamina?: number;
    };
    readonly requiredTags?: string[];
  }>;
  readonly rooms: EngineWorldRoomManifest[];
  readonly auditSummary: {
    readonly solvable: boolean;
    readonly roomCount: number;
    readonly bakedRoomCount: number;
    readonly reachableRoomCount: number;
    readonly discoverableCount: number;
    readonly errorCount: number;
    readonly warningCount: number;
  };
}

export interface ExportEnginePackResult {
  readonly target: EngineExportTarget;
  readonly projectId: string;
  readonly projectName: string;
  readonly fileCount: number;
  readonly bakedRoomCount: number;
  readonly outDir?: string;
  readonly zipPath?: string;
  readonly zipBuffer?: Buffer;
  readonly zipSha256?: string;
  readonly zipBytes?: number;
  readonly manifest: EngineWorldManifest;
  readonly omittedAssets: BundleOmittedAsset[];
}

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * Exports a co-registered multi-engine asset pack (`godot`, `unity`, `ue5`, or `gltf`) to a folder
 * (`--out`) and/or deterministic PKZIP archive (`--zip` / in-memory buffer for Studio HTTP download).
 * Enforces identical `--commercial-only` / `--strip-nc` SPDX license gates as `.cwbundle.tgz`.
 */
interface EnginePackPrecomputedSplats {
  readonly decodedByRoom?: ReadonlyMap<string, ReturnType<typeof decodeSplatSyncForBake>>;
  readonly unitySpzByRoom?: ReadonlyMap<string, Buffer>;
}

interface PreparedEnginePackData {
  readonly target: EngineExportTarget;
  readonly projectId: string;
  readonly projectName: string;
  readonly bakedRoomCount: number;
  readonly allEntries: ZipEntryInput[];
  readonly resolvedOutDir?: string;
  readonly manifest: EngineWorldManifest;
  readonly omittedAssets: BundleOmittedAsset[];
}

function prepareEnginePackEntries(
  store: ProjectStore,
  projectId: string,
  options: ExportEnginePackOptions,
  precomputed?: EnginePackPrecomputedSplats,
): PreparedEnginePackData {
  const { target } = options;
  if (!isEngineExportTarget(target)) {
    throw new Error(
      `Unsupported engine export target "${String(target)}" (expected godot, unity, ue5, or gltf)`,
    );
  }

  const exportedAt = options.exportedAt ?? '2026-12-10T00:00:00.000Z';
  const collected = collectExportProjectAssets(store, projectId, {
    commercialOnly: options.commercialOnly,
    stripNc: options.stripNc,
    exportedAt,
  });

  const project = collected.project;
  const plans = options.blockout === undefined ? undefined : compileBlockouts(options.blockout, project);

  // Hydrate missing or stale WalkGrid data onto the cloned project BEFORE reachability auditing
  // so auditTownReachability evaluates the exact collision meshes that will be shipped.
  const preparedSplats = new Map<
    string,
    {
      decodedSource: ReturnType<typeof decodeSplatSyncForBake>;
      walkGridData: WalkGridData;
      decodedGrid: DecodedWalkGrid;
    }
  >();

  for (const room of project.rooms) {
    const splat = room.neural.bakedSplat;
    if (!splat) continue;
    const rawSplatAsset = collected.assetEntries.get(splat.relativePath);
    if (!rawSplatAsset) continue;

    const decodedSource =
      precomputed?.decodedByRoom?.get(room.id) ??
      decodeSplatSyncForBake(rawSplatAsset.data, splat.format);
    const expectedHash = computeWalkGridTransformHash(
      splat.transform,
      splat.cropBox,
      splat.captureEnvelope,
    );
    const existingGrid = splat.walkGrid;
    let walkGridData = existingGrid;
    let decodedGrid =
      existingGrid && existingGrid.sourceTransformHash === expectedHash
        ? (() => {
            try {
              return decodeWalkGrid(existingGrid);
            } catch {
              return null;
            }
          })()
        : null;

    if (!walkGridData || !decodedGrid) {
      const extracted = extractWalkGrid(decodedSource.cloud, {
        transform: splat.transform,
        cropBox: splat.cropBox,
        spawnPose: splat.spawnPose,
        entryPoses: splat.entryPoses,
        portalAnchors: splat.portalAnchors,
        walkOverrides: splat.walkOverrides,
        captureEnvelope: splat.captureEnvelope,
      });
      walkGridData = extracted.walkGrid;
      decodedGrid = extracted.decoded;
      splat.walkGrid = walkGridData;
    }

    preparedSplats.set(room.id, { decodedSource, walkGridData, decodedGrid });
  }

  const { auditSummary } = runExportPreflightGate(project, {
    allowUnsolvable: options.allowUnsolvable,
  });

  const byPath = new Map<string, Buffer>();
  const roomManifests: EngineWorldRoomManifest[] = [];
  let bakedRoomCount = 0;

  for (const room of project.rooms) {
    const splat = room.neural.bakedSplat;
    const roomExits = project.exits.filter(
      (e) => e.fromRoomId === room.id || (e.bidirectional && e.toRoomId === room.id),
    );
    const exitById = new Map(roomExits.map((e) => [e.id, e]));
    const interactableById = new Map(room.interactables.map((ia) => [ia.id, ia]));
    const occupantById = new Map(room.occupants.map((occ) => [occ.id, occ]));

    let splatFile: string | undefined;
    let collisionGlbFile: string | undefined;
    let splatFormat: EngineWorldRoomManifest['splatFormat'];
    let bakedCentroidRub: [number, number, number] | undefined;
    let shDegreeIn: number | undefined;
    let shDegreeOut: 0 | undefined;
    let higherOrderShStripped: boolean | undefined;
    let gaussianCount: number | undefined;
    let prunedCount: number | undefined;

    if (splat) {
      const prepared = preparedSplats.get(room.id);
      if (prepared) {
        const { decodedSource, walkGridData, decodedGrid } = prepared;
        const baked = bakeNormalizedSplat(decodedSource.cloud, {
          transform: splat.transform,
          cropBox: splat.cropBox,
          atmosphere: splat.atmosphere,
          pruneAlphaBelow: target === 'ue5' ? 0.02 : 0,
          shDegreeIn: decodedSource.shDegreeIn,
        });

        let splatBuf: Buffer;
        if (target === 'godot') {
          splatFile = `rooms/${room.id}.ply`;
          collisionGlbFile = `rooms/${room.id}.collision.glb`;
          splatFormat = 'ply-rdf-meters';
          splatBuf = encodeBakedPlyRdf(baked.cloud);
        } else if (target === 'unity') {
          splatFile = `StreamingAssets/CharterWorlds/${room.id}.spz`;
          collisionGlbFile = `Collisions/${room.id}.collision.glb`;
          splatFormat = 'spz-v3-rub';
          splatBuf = precomputed?.unitySpzByRoom?.get(room.id) ?? encodeBakedSpzV3(baked.cloud);
        } else if (target === 'ue5') {
          splatFile = `rooms/${room.id}.ply`;
          collisionGlbFile = `rooms/${room.id}.collision.glb`;
          splatFormat = 'ply-rdf-meters';
          splatBuf = encodeBakedPlyRdf(baked.cloud);
        } else {
          splatFile = `rooms/${room.id}.splat.glb`;
          collisionGlbFile = `rooms/${room.id}.collision.glb`;
          splatFormat = 'khr-gaussian-splatting-glb';
          splatBuf = Buffer.from(encodeBakedSplatGlb(baked.cloud, room.id));
        }
        byPath.set(splatFile, splatBuf);

        const collisionBytes = buildRoomCollisionGlb(room, walkGridData, decodedGrid, {
          roomExits,
        });
        byPath.set(collisionGlbFile, Buffer.from(collisionBytes));

        bakedCentroidRub = baked.bakedCentroidRub;
        shDegreeIn = baked.shDegreeIn;
        shDegreeOut = 0;
        higherOrderShStripped = baked.higherOrderShStripped;
        gaussianCount = baked.outputCount;
        prunedCount = baked.prunedCount;
        bakedRoomCount++;
      }
    }

    const plan = plans?.get(room.id);
    if (plan) {
      collisionGlbFile = target === 'unity'
        ? `Collisions/${room.id}.collision.glb`
        : `rooms/${room.id}.collision.glb`;
      const bytes = buildRoomCollisionGlb(room, plan.grid, undefined, { roomExits, markers: plan });
      byPath.set(collisionGlbFile, Buffer.from(bytes));
    }

    const portals = Object.entries(plan?.portalAnchors ?? splat?.portalAnchors ?? {})
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([exitId, anchor]) => {
        const exit = exitById.get(exitId);
        const targetRoomId = exit
          ? exit.fromRoomId === room.id
            ? exit.toRoomId
            : exit.fromRoomId
          : undefined;
        return {
          exitId,
          ...(targetRoomId ? { targetRoomId } : {}),
          label: anchor.label ?? exit?.transitionLabel ?? exitId,
          position: [anchor.position[0], anchor.position[1], anchor.position[2]] as [
            number,
            number,
            number,
          ],
          triggerRadiusMeters: anchor.triggerRadiusMeters,
          walkThroughEnabled: anchor.walkThroughEnabled,
          ...(exit?.requiresFlag ? { requiresFlag: exit.requiresFlag } : {}),
          ...(exit?.lockedMessage ? { lockedMessage: exit.lockedMessage } : {}),
        };
      });

    const hotspots: EngineWorldRoomManifest['hotspots'] = splat || plans
      ? Object.entries(plan?.hotspotAnchors ?? splat?.hotspotAnchors ?? {})
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([interactableId, pin]) => {
            const ia = interactableById.get(interactableId);
            const mappedPropStates = pin.propMachine
              ? pin.propMachine.states.map((st) => ({
                  id: st.id,
                  ...(st.label ? { label: st.label } : {}),
                  visible: st.visible !== false,
                  ...(st.spriteLayerIndex !== undefined
                    ? { spriteLayerIndex: st.spriteLayerIndex }
                    : {}),
                  ...(st.collisionRadiusMeters !== undefined
                    ? { collisionRadiusMeters: st.collisionRadiusMeters }
                    : {}),
                  ...(st.standeeVisual?.relativePath
                    ? {
                        spriteFile: st.standeeVisual.relativePath,
                        standeeKind: st.standeeVisual.kind,
                        frameCount: st.standeeVisual.frameCount,
                        ...(st.standeeVisual.turnaroundCalibration?.footBaselineRatio !== undefined
                          ? {
                              footBaselineRatio:
                                st.standeeVisual.turnaroundCalibration.footBaselineRatio,
                            }
                          : {}),
                        ...(st.standeeVisual.turnaroundCalibration?.directionOrder !== undefined
                          ? {
                              directionOrder: st.standeeVisual.turnaroundCalibration.directionOrder,
                            }
                          : {}),
                        ...(st.standeeVisual.turnaroundCalibration?.azimuthOffsetDeg !== undefined
                          ? {
                              azimuthOffsetDeg:
                                st.standeeVisual.turnaroundCalibration.azimuthOffsetDeg,
                            }
                          : {}),
                      }
                    : {}),
                }))
              : undefined;
            const mappedPropTransitions: PropStateTransition[] | undefined = pin.propMachine
              ? pin.propMachine.transitions.map((tr) => ({
                  id: tr.id,
                  fromState: tr.fromState,
                  toState: tr.toState,
                  ...(tr.toStateOnFail ? { toStateOnFail: tr.toStateOnFail } : {}),
                  ...(tr.actionLabel ? { actionLabel: tr.actionLabel } : {}),
                  ...(tr.requiresFlags && tr.requiresFlags.length > 0
                    ? { requiresFlags: [...tr.requiresFlags] }
                    : {}),
                  ...(tr.requiresItems && tr.requiresItems.length > 0
                    ? { requiresItems: [...tr.requiresItems] }
                    : {}),
                  ...(tr.consumesItems && tr.consumesItems.length > 0
                    ? { consumesItems: [...tr.consumesItems] }
                    : {}),
                  ...(tr.setsFlags && tr.setsFlags.length > 0
                    ? { setsFlags: [...tr.setsFlags] }
                    : {}),
                  ...(tr.grantsItems && tr.grantsItems.length > 0
                    ? { grantsItems: [...tr.grantsItems] }
                    : {}),
                  ...(tr.skillCheck
                    ? {
                        skillCheck: {
                          expression: tr.skillCheck.expression,
                          dc: tr.skillCheck.dc,
                          retryable: tr.skillCheck.retryable,
                          ...(tr.skillCheck.failState ? { failState: tr.skillCheck.failState } : {}),
                          ...(tr.skillCheck.toStateOnFail
                            ? { toStateOnFail: tr.skillCheck.toStateOnFail }
                            : {}),
                          ...(tr.skillCheck.failNextNodeId
                            ? { failNextNodeId: tr.skillCheck.failNextNodeId }
                            : {}),
                          ...(tr.skillCheck.failSetsFlags && tr.skillCheck.failSetsFlags.length > 0
                            ? { failSetsFlags: [...tr.skillCheck.failSetsFlags] }
                            : {}),
                        },
                      }
                    : {}),
                  ...(tr.narration ? { narration: tr.narration } : {}),
                }))
              : undefined;
            return {
              interactableId,
              name: ia?.name ?? interactableId,
              iconKind: ia?.iconKind ?? 'inspect',
              position: [pin.position[0], pin.position[1], pin.position[2]] as [
                number,
                number,
                number,
              ],
              ...(ia?.inspectText ? { inspectText: ia.inspectText } : {}),
              ...(ia?.setsFlag ? { setsFlag: ia.setsFlag } : {}),
              ...(ia?.requiresFlag ? { requiresFlag: ia.requiresFlag } : {}),
              ...(pin.propMachine && mappedPropStates
                ? {
                    propInitialState: pin.propMachine.initialState,
                    propStates: mappedPropStates,
                    propMachine: {
                      initialState: pin.propMachine.initialState,
                      states: mappedPropStates,
                      transitions: mappedPropTransitions ?? [],
                      ...(pin.standeeVisual
                        ? {
                            standeeKind: pin.standeeVisual.kind,
                            frameCount: pin.standeeVisual.frameCount,
                          }
                        : {}),
                    },
                  }
                : {}),
              ...(pin.standeeVisual?.relativePath
                ? {
                    spriteFile: pin.standeeVisual.relativePath,
                    standeeKind: pin.standeeVisual.kind,
                    frameCount: pin.standeeVisual.frameCount,
                    ...(pin.standeeVisual.turnaroundCalibration?.footBaselineRatio !== undefined
                      ? {
                          footBaselineRatio:
                            pin.standeeVisual.turnaroundCalibration.footBaselineRatio,
                        }
                      : {}),
                    ...(pin.standeeVisual.turnaroundCalibration?.directionOrder !== undefined
                      ? { directionOrder: pin.standeeVisual.turnaroundCalibration.directionOrder }
                      : {}),
                    ...(pin.standeeVisual.turnaroundCalibration?.azimuthOffsetDeg !== undefined
                      ? {
                          azimuthOffsetDeg:
                            pin.standeeVisual.turnaroundCalibration.azimuthOffsetDeg,
                        }
                      : {}),
                  }
                : {}),
            };
          })
      : [...room.interactables]
          .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
          .map((ia) => ({
            interactableId: ia.id,
            name: ia.name,
            iconKind: ia.iconKind ?? 'inspect',
            position: [0, 0, 0] as [number, number, number],
            ...(ia.inspectText ? { inspectText: ia.inspectText } : {}),
            ...(ia.setsFlag ? { setsFlag: ia.setsFlag } : {}),
            ...(ia.requiresFlag ? { requiresFlag: ia.requiresFlag } : {}),
          }));

    const occupants: EngineWorldRoomManifest['occupants'] = splat || plans
      ? Object.entries(splat?.occupantAnchors ?? {})
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([occupantId, anchor]) => {
            const occ = occupantById.get(occupantId);
            const dialogueId = anchor.dialogueId ?? occ?.dialogueId;
            const vis = anchor.standeeVisual;
            return {
              occupantId,
              entityId: occ?.engineEntityId ?? occupantId,
              name: anchor.label?.trim() || occ?.name || occupantId,
              role: occ?.role ?? 'npc',
              position: [anchor.position[0], anchor.position[1], anchor.position[2]] as [
                number,
                number,
                number,
              ],
              facingYawDeg: anchor.facingYawDeg,
              collisionRadiusMeters: anchor.collisionRadiusMeters,
              interactRadiusMeters: anchor.interactRadiusMeters,
              solid: anchor.solid !== false,
              ...(dialogueId ? { dialogueId } : {}),
              ...(vis?.relativePath ? { spriteFile: vis.relativePath } : {}),
              ...(vis?.kind ? { standeeKind: vis.kind } : {}),
              frameCount: vis?.frameCount ?? 1,
              ...(vis?.turnaroundCalibration?.footBaselineRatio !== undefined
                ? { footBaselineRatio: vis.turnaroundCalibration.footBaselineRatio }
                : {}),
              ...(vis?.turnaroundCalibration?.directionOrder !== undefined
                ? { directionOrder: vis.turnaroundCalibration.directionOrder }
                : {}),
              ...(vis?.turnaroundCalibration?.azimuthOffsetDeg !== undefined
                ? { azimuthOffsetDeg: vis.turnaroundCalibration.azimuthOffsetDeg }
                : {}),
              worldWidthMeters: vis?.worldWidthMeters ?? 0.72,
              worldHeightMeters: vis?.worldHeightMeters ?? 1.72,
              ...(occ?.faction ? { faction: occ.faction } : {}),
              ...(occ?.aiProfile ? { aiProfile: occ.aiProfile } : {}),
              ...(occ?.combatStats
                ? {
                    combatStats: {
                      maxHp: occ.combatStats.maxHp,
                      maxStamina: occ.combatStats.maxStamina,
                      might: occ.combatStats.might,
                      agility: occ.combatStats.agility,
                      will: occ.combatStats.will,
                    },
                  }
                : {}),
              ...(occ?.engageOnEntry ? { engageOnEntry: true } : {}),
              ...(occ?.aggroRadiusMeters !== undefined
                ? { aggroRadiusMeters: occ.aggroRadiusMeters }
                : {}),
              ...(occ?.defeatSetsFlag ? { defeatSetsFlag: occ.defeatSetsFlag } : {}),
              ...(occ?.lootItemIds && occ.lootItemIds.length > 0
                ? { lootItemIds: [...occ.lootItemIds] }
                : {}),
            };
          })
      : [...room.occupants]
          .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
          .map((occ) => ({
            occupantId: occ.id,
            entityId: occ.engineEntityId ?? occ.id,
            name: occ.name,
            role: occ.role,
            position: [0, 0, 0] as [number, number, number],
            facingYawDeg: 0,
            collisionRadiusMeters: DEFAULT_OCCUPANT_COLLISION_RADIUS_METERS,
            interactRadiusMeters: DEFAULT_OCCUPANT_INTERACT_RADIUS_METERS,
            solid: true,
            ...(occ.dialogueId ? { dialogueId: occ.dialogueId } : {}),
            frameCount: 1,
            worldWidthMeters: 0.72,
            worldHeightMeters: 1.72,
            ...(occ.faction ? { faction: occ.faction } : {}),
            ...(occ.aiProfile ? { aiProfile: occ.aiProfile } : {}),
            ...(occ.combatStats
              ? {
                  combatStats: {
                    maxHp: occ.combatStats.maxHp,
                    maxStamina: occ.combatStats.maxStamina,
                    might: occ.combatStats.might,
                    agility: occ.combatStats.agility,
                    will: occ.combatStats.will,
                  },
                }
              : {}),
            ...(occ.engageOnEntry ? { engageOnEntry: true } : {}),
            ...(occ.aggroRadiusMeters !== undefined
              ? { aggroRadiusMeters: occ.aggroRadiusMeters }
              : {}),
            ...(occ.defeatSetsFlag ? { defeatSetsFlag: occ.defeatSetsFlag } : {}),
            ...(occ.lootItemIds && occ.lootItemIds.length > 0
              ? { lootItemIds: [...occ.lootItemIds] }
              : {}),
          }));

    roomManifests.push({
      id: room.id,
      name: room.name,
      scaleKind: room.scaleKind,
      ...(splatFile ? { splatFile } : {}),
      ...(collisionGlbFile ? { collisionGlbFile } : {}),
      ...(splatFormat ? { splatFormat } : {}),
      ...(bakedCentroidRub ? { bakedCentroidRub } : {}),
      ...(shDegreeIn !== undefined ? { shDegreeIn } : {}),
      ...(shDegreeOut !== undefined ? { shDegreeOut } : {}),
      ...(higherOrderShStripped !== undefined ? { higherOrderShStripped } : {}),
      ...(gaussianCount !== undefined ? { gaussianCount } : {}),
      ...(prunedCount !== undefined ? { prunedCount } : {}),
      ...(splat ? { atmosphere: normalizeSplatAtmosphere(splat.atmosphere) } : {}),
      acoustics: inferRoomAcousticProfile(room),
      spawns: {
        default: plan?.spawnPose ?? splat?.spawnPose ?? {
          position: [...DEFAULT_SPLAT_SPAWN_POSE.position],
          yawDeg: DEFAULT_SPLAT_SPAWN_POSE.yawDeg,
          moveRadiusMeters: DEFAULT_SPLAT_SPAWN_POSE.moveRadiusMeters,
        },
        entries: splat?.entryPoses ?? {},
      },
      portals,
      hotspots,
      occupants,
      exits: roomExits.map((e) => ({
        id: e.id,
        targetRoomId: e.fromRoomId === room.id ? e.toRoomId : e.fromRoomId,
        kind: e.kind,
        label: e.transitionLabel,
        bidirectional: e.bidirectional,
        ...(e.requiresFlag ? { requiresFlag: e.requiresFlag } : {}),
      })),
    });
  }

  // Bundle declared standee sprites & RPG voice stems (SPDX commercial-only / strip-nc already enforced by collectExportProjectAssets)
  const spriteFiles: string[] = [];
  const voiceFiles: string[] = [];
  for (const [assetPath, entry] of collected.assetEntries) {
    if (assetPath.startsWith('sprites/')) {
      byPath.set(assetPath, entry.data);
      spriteFiles.push(assetPath);
    } else if (assetPath.startsWith('voices/')) {
      byPath.set(assetPath, entry.data);
      voiceFiles.push(assetPath);
    }
  }
  spriteFiles.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  voiceFiles.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const exportedVoiceStems = (project.rpg?.voiceStems ?? [])
    .filter((s) => byPath.has(s.relativePath))
    .map((s) => ({
      id: s.id,
      relativePath: s.relativePath,
      voiceId: s.voiceId,
      speed: s.speed,
      mimeType: s.mimeType,
      captionText: s.captionText,
    }));

  // Optional compiled @ai-rpg-engine/content-schema 4.5.0 ContentPack when RPG mode is enabled
  let rpgPackFile: string | undefined;
  const compiledRpg = compileContentPack(project);
  if (compiledRpg) {
    rpgPackFile = 'rpg/content-pack.json';
    const validatedRpgPack = serializeCharterContentPack(compiledRpg);
    byPath.set(
      rpgPackFile,
      Buffer.from(JSON.stringify(validatedRpgPack, null, 2) + '\n', 'utf8'),
    );
  }

  const questsSummary =
    project.rpg?.enabled && (project.rpg.quests?.length ?? 0) > 0
      ? project.rpg.quests.map((q) => ({
          id: q.id,
          name: q.name,
          activeFromStart: Boolean(q.activeFromStart),
          stageCount: q.stages.length,
        }))
      : [];

  const equipmentSummary =
    compiledRpg
      ? Object.values(compiledRpg.itemCatalog)
          .filter((it) => Boolean(it.equipment))
          .map((it) => {
            const eq = it.equipment!;
            return {
              id: it.id,
              name: it.name,
              slot: eq.slot,
              rarity: eq.rarity,
              ...(eq.statModifiers && Object.keys(eq.statModifiers).length > 0
                ? { statModifiers: { ...eq.statModifiers } }
                : {}),
              ...(eq.resourceModifiers && Object.keys(eq.resourceModifiers).length > 0
                ? { resourceModifiers: { ...eq.resourceModifiers } }
                : {}),
              ...(eq.requiredTags && eq.requiredTags.length > 0
                ? { requiredTags: [...eq.requiredTags] }
                : {}),
            };
          })
      : [];

  const manifest: EngineWorldManifest = {
    formatVersion: 1,
    cwSchemaVersion: CW_SCHEMA_VERSION,
    target,
    projectId: project.id,
    name: project.name,
    genre: project.genre,
    startingRoomId: project.startingRoomId,
    exportedAt,
    commercialOnly: Boolean(options.commercialOnly),
    omittedAssets: collected.manifest.omittedAssets,
    ...(rpgPackFile ? { rpgPackFile } : {}),
    spriteFiles,
    ...(voiceFiles.length > 0 ? { voiceFiles } : {}),
    ...(exportedVoiceStems.length > 0 ? { voiceStems: exportedVoiceStems } : {}),
    ...(questsSummary.length > 0 ? { questsSummary } : {}),
    ...(equipmentSummary.length > 0 ? { equipmentSummary } : {}),
    rooms: roomManifests,
    auditSummary: {
      ...auditSummary,
      bakedRoomCount,
    },
  };

  if (plans) {
    // Separate inventory keeps the frozen world manifest and baked-room counts unchanged.
    const rooms = roomManifests.map((r, index) => ({
      id: r.id,
      source: plans.has(r.id) ? 'blockout' : r.collisionGlbFile ? 'baked' : 'graph-only',
      exits: r.exits.length,
      portals: r.portals.length,
      ...(!r.splatFile ? {
        unplacedHotspots: project.rooms[index]!.interactables.filter(ia =>
          !r.hotspots.some(h => h.interactableId === ia.id)).map(ia => ia.id),
        unplacedOccupants: project.rooms[index]!.occupants.map(o => o.id),
      } : {}),
    }));
    byPath.set('room-sources.json', Buffer.from(JSON.stringify({ version: 1, projectId, rooms }, null, 2) + '\n'));
  }
  byPath.set('world.cw.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8'));
  byPath.set(
    'IMPORT.md',
    Buffer.from(buildImportGuideMarkdown(target, project, roomManifests, manifest), 'utf8'),
  );

  if (target === 'godot') {
    byPath.set('charter_collision_post_import.gd', Buffer.from(buildGodotPostImportScript(), 'utf8'));
    byPath.set('CharterRoomController.gd', Buffer.from(buildGodotRoomControllerScript(), 'utf8'));
  } else if (target === 'unity') {
    byPath.set('Editor/CharterWorldSetup.cs', Buffer.from(buildUnitySetupScript(), 'utf8'));
    byPath.set('Scripts/CharterRoomTriggers.cs', Buffer.from(buildUnityRoomTriggersScript(), 'utf8'));
  } else if (target === 'ue5') {
    byPath.set('import_charter_world.py', Buffer.from(buildUe5ImportScript(project.id), 'utf8'));
  }

  const allEntries: ZipEntryInput[] = [...byPath.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, data]) => ({ path, data }));

  let resolvedOutDir: string | undefined;
  if (options.outDir) {
    const outTarget = resolve(options.outDir);
    mkdirSync(outTarget, { recursive: true });
    const outReal = realpathSync(outTarget);
    for (const entry of allEntries) {
      const dest = resolveContainedPath(outReal, entry.path);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, entry.data);
    }
    resolvedOutDir = outReal;
  }

  return {
    target,
    projectId: project.id,
    projectName: project.name,
    bakedRoomCount,
    allEntries,
    resolvedOutDir,
    manifest,
    omittedAssets: collected.manifest.omittedAssets,
  };
}

export function exportEnginePack(
  store: ProjectStore,
  projectId: string,
  options: ExportEnginePackOptions,
): ExportEnginePackResult {
  const prepared = prepareEnginePackEntries(store, projectId, options);
  let zipBuffer: Buffer | undefined;
  let zipSha256: string | undefined;
  let zipBytes: number | undefined;
  let resolvedZipPath: string | undefined;

  if (options.zipPath || options.returnZipBuffer) {
    zipBuffer = encodeDeterministicZip(prepared.allEntries);
    zipSha256 = sha256Hex(zipBuffer);
    zipBytes = zipBuffer.byteLength;
    if (options.zipPath) {
      resolvedZipPath = resolve(options.zipPath);
      mkdirSync(dirname(resolvedZipPath), { recursive: true });
      writeFileSync(resolvedZipPath, zipBuffer);
    }
  }

  return {
    target: prepared.target,
    projectId: prepared.projectId,
    projectName: prepared.projectName,
    fileCount: prepared.allEntries.length,
    bakedRoomCount: prepared.bakedRoomCount,
    outDir: prepared.resolvedOutDir,
    zipPath: resolvedZipPath,
    zipBuffer: options.returnZipBuffer ? zipBuffer : undefined,
    zipSha256,
    zipBytes,
    manifest: prepared.manifest,
    omittedAssets: prepared.omittedAssets,
  };
}

/**
 * Non-blocking async variant of `exportEnginePack` used by Studio HTTP endpoints so `.spz`
 * decompression/re-encoding and PKZIP DEFLATE run on libuv worker threads off the event loop.
 */
export async function exportEnginePackAsync(
  store: ProjectStore,
  projectId: string,
  options: ExportEnginePackOptions,
): Promise<ExportEnginePackResult> {
  const { target } = options;
  if (!isEngineExportTarget(target)) {
    throw new Error(
      `Unsupported engine export target "${String(target)}" (expected godot, unity, ue5, or gltf)`,
    );
  }
  const exportedAt = options.exportedAt ?? '2026-12-10T00:00:00.000Z';
  const collected = collectExportProjectAssets(store, projectId, {
    commercialOnly: options.commercialOnly,
    stripNc: options.stripNc,
    exportedAt,
  });

  const decodedByRoom = new Map<string, ReturnType<typeof decodeSplatSyncForBake>>();
  const unitySpzByRoom = new Map<string, Buffer>();
  for (const room of collected.project.rooms) {
    const splat = room.neural.bakedSplat;
    if (!splat) continue;
    const raw = collected.assetEntries.get(splat.relativePath);
    if (!raw) continue;
    const decoded = await decodeSplatAsyncForBake(raw.data, splat.format);
    decodedByRoom.set(room.id, decoded);
    if (target === 'unity') {
      const baked = bakeNormalizedSplat(decoded.cloud, {
        transform: splat.transform,
        cropBox: splat.cropBox,
        atmosphere: splat.atmosphere,
        pruneAlphaBelow: 0,
        shDegreeIn: decoded.shDegreeIn,
      });
      unitySpzByRoom.set(room.id, await encodeBakedSpzV3Async(baked.cloud));
    }
  }

  const prepared = prepareEnginePackEntries(
    store,
    projectId,
    { ...options, exportedAt },
    { decodedByRoom, unitySpzByRoom },
  );

  let zipBuffer: Buffer | undefined;
  let zipSha256: string | undefined;
  let zipBytes: number | undefined;
  let resolvedZipPath: string | undefined;

  if (options.zipPath || options.returnZipBuffer) {
    zipBuffer = await encodeDeterministicZipAsync(prepared.allEntries);
    zipSha256 = sha256Hex(zipBuffer);
    zipBytes = zipBuffer.byteLength;
    if (options.zipPath) {
      resolvedZipPath = resolve(options.zipPath);
      mkdirSync(dirname(resolvedZipPath), { recursive: true });
      writeFileSync(resolvedZipPath, zipBuffer);
    }
  }

  return {
    target: prepared.target,
    projectId: prepared.projectId,
    projectName: prepared.projectName,
    fileCount: prepared.allEntries.length,
    bakedRoomCount: prepared.bakedRoomCount,
    outDir: prepared.resolvedOutDir,
    zipPath: resolvedZipPath,
    zipBuffer: options.returnZipBuffer ? zipBuffer : undefined,
    zipSha256,
    zipBytes,
    manifest: prepared.manifest,
    omittedAssets: prepared.omittedAssets,
  };
}
