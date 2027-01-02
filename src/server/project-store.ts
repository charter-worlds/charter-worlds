// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/project-store.ts
// Persistent local workspace storage for Charter Worlds (.charter.json + <=44 KB 16:9 JPEG anchors).

import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { resolveContainedPath } from './path-guard.js';
import { encodeAnchorJpeg } from './anchor-codec.js';
import {
  SpriteCodecError,
  encodeStandeeSpriteWebp,
  type StandeeSpriteKind,
} from './sprite-codec.js';
import {
  VoiceAudioError,
  inspectVoiceAudioBytes,
  normalizeWavToLufsFallback,
  resampleMonoWav,
} from './voice-audio.js';
import { selectDefaultArtPreset } from '../shared/art-presets.js';
import {
  DEFAULT_OCCUPANT_COLLISION_RADIUS_METERS,
  DEFAULT_OCCUPANT_INTERACT_RADIUS_METERS,
  type RpgVoiceStem,
  type StandeeVisual,
} from '../shared/living-schema.js';
import {
  VOICE_STEM_MAX_BYTES,
  computeVoiceStemContentKey,
  stripVoiceMarkupForCaption,
} from '../shared/voice-text.js';
import {
  ANCHOR_MAX_BYTES,
  createBlankRoomProject,
  createStarterTownProject,
  inferAssetLicenseProvenance,
  isLicenseCommerciallyPermissive,
  isSafeRelativeAssetPath,
  parseWalkWorldProject,
  selectStarterTownTemplateForGenre,
  slugifyId,
  type AnchorImageRef,
  type BakedSplatRef,
  type SpdxAssetLicense,
  type WalkWorldProject,
} from '../shared/schema.js';
import {
  SPLAT_MAX_BYTES,
  inspectSplatBytes,
  type SplatFormat,
} from '../shared/splat-codec.js';
import type { SplatTransform } from '../shared/splat-math.js';
import {
  importFromWorldForge,
  mergeWorldForgeReimport,
  type DroppedRoomAssetCaveat,
  type FidelityReport,
  type WfReimportOptions,
} from '../shared/wf-importer.js';

const SAFE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SAFE_FILENAME_RE = /^[a-z0-9][a-z0-9._-]{0,127}\.jpg$/;
const SAFE_SPLAT_FILENAME_RE = /^[a-z0-9][a-z0-9._-]{0,127}\.(ply|spz)$/;
const SAFE_SPRITE_FILENAME_RE = /^[a-z0-9][a-z0-9._-]{0,127}\.(webp|png)$/;
const SAFE_VOICE_FILENAME_RE = /^[a-z0-9][a-z0-9._-]{0,127}\.(mp3|wav)$/;

export type AnchorSlot =
  | 'canonical'
  | 'architectural'
  | `entry:${string}`
  | `variant:${string}`;

export interface ProjectSummary {
  id: string;
  name: string;
  genre: string;
  roomCount: number;
  anchoredRoomCount: number;
  exitCount: number;
  buildingCount: number;
  updatedAt: string;
  importedFromWorldForge: boolean;
}

export interface ProjectStoreOptions {
  worldsDir: string;
  chapelFixturePath?: string;
  chapelPhase0AnchorPath?: string;
}

function assertSafeId(value: string, label: string): string {
  if (!SAFE_ID_RE.test(value)) {
    throw new Error(`Invalid ${label}: "${value}"`);
  }
  return value;
}

/**
 * Keeps generated anchor/sprite basenames strictly <= 88 bytes so `anchors/<file>` / `sprites/<file>`
 * stays <= 96 bytes (within the 100-byte POSIX ustar name field ceiling and the 133-char sprite
 * filename allowlist) while preserving existing names verbatim for short IDs and staying
 * collision-free for 48-character IDs.
 */
function buildBoundedAssetFilename(
  segments: readonly string[],
  identitySeed: string,
  suffix: string,
  separator: string = '-',
  maxBytes: number = 88,
): string {
  const cleanSegments = segments.filter((s) => s.length > 0);
  const direct = `${cleanSegments.join(separator)}${suffix}`;
  if (Buffer.byteLength(direct, 'utf8') <= maxBytes) {
    return direct;
  }
  const idHash = createHash('sha256').update(identitySeed).digest('hex').slice(0, 8);
  const hashTag = `${separator}${idHash}`;
  const available = Math.max(
    8,
    maxBytes - Buffer.byteLength(suffix, 'utf8') - Buffer.byteLength(hashTag, 'utf8'),
  );
  const sepBudget = Math.max(0, cleanSegments.length - 1) * separator.length;
  const perSeg = Math.max(4, Math.floor((available - sepBudget) / Math.max(1, cleanSegments.length)));
  const trimmed = cleanSegments.map((seg) => seg.slice(0, perSeg).replace(/[-._]+$/, '') || seg.slice(0, 1));
  return `${trimmed.join(separator)}${hashTag}${suffix}`;
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const tmpPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
    renameSync(tmpPath, filePath);
  } catch (err) {
    rmSync(tmpPath, { force: true });
    throw err;
  }
}

export class ProjectStore {
  private readonly worldsDir: string;
  private readonly worldsDirReal: string;
  private readonly chapelFixturePath?: string;
  private readonly chapelPhase0AnchorPath?: string;

  constructor(options: ProjectStoreOptions) {
    this.worldsDir = resolve(options.worldsDir);
    this.chapelFixturePath = options.chapelFixturePath;
    this.chapelPhase0AnchorPath = options.chapelPhase0AnchorPath;
    mkdirSync(this.worldsDir, { recursive: true });
    this.worldsDirReal = realpathSync(this.worldsDir);
  }

  getWorldsDirReal(): string {
    return this.worldsDirReal;
  }

  resolveUniqueProjectId(base: string): string {
    return this.uniqueId(base);
  }

  private projectDir(id: string): string {
    return resolveContainedPath(this.worldsDirReal, assertSafeId(id, 'projectId'));
  }

  private projectFile(id: string): string {
    return resolveContainedPath(
      this.worldsDirReal,
      `${assertSafeId(id, 'projectId')}/project.charter.json`,
    );
  }

  private anchorsDir(id: string): string {
    return resolveContainedPath(this.worldsDirReal, `${assertSafeId(id, 'projectId')}/anchors`);
  }

  private splatsDir(id: string): string {
    return resolveContainedPath(this.worldsDirReal, `${assertSafeId(id, 'projectId')}/splats`);
  }

  private spritesDir(id: string): string {
    return resolveContainedPath(this.worldsDirReal, `${assertSafeId(id, 'projectId')}/sprites`);
  }

  private voicesDir(id: string): string {
    return resolveContainedPath(this.worldsDirReal, `${assertSafeId(id, 'projectId')}/voices`);
  }

  private uniqueId(base: string): string {
    const clean = slugifyId(base, 'world');
    if (!existsSync(this.projectFile(clean))) return clean;
    for (let i = 2; i < 1000; i++) {
      const candidate = `${clean}-${i}`;
      if (!existsSync(this.projectFile(candidate))) return candidate;
    }
    return `${clean}-${Date.now()}`;
  }

  /** Seed initial offline sample projects on first launch ($0.00). */
  async ensureSeededWorlds(): Promise<void> {
    if (this.listProjects().length > 0) return;

    // 1. Starter multi-room walkable town (genre-agnostic town design example)
    const starterTown = createStarterTownProject('Harbor Crossing', 'low-fantasy frontier');
    this.saveProject(starterTown);

    // 2. Chapel Threshold imported from world-forge@5.2.0 fixture (+ real Phase 0 nave anchor if present)
    if (this.chapelFixturePath && existsSync(this.chapelFixturePath)) {
      try {
        const wfRaw = JSON.parse(readFileSync(this.chapelFixturePath, 'utf8'));
        const { project } = importFromWorldForge(wfRaw);
        this.saveProject(project);

        if (this.chapelPhase0AnchorPath && existsSync(this.chapelPhase0AnchorPath)) {
          const rawAnchor = readFileSync(this.chapelPhase0AnchorPath);
          await this.saveRoomAnchor({
            projectId: project.id,
            roomId: 'chapel-nave',
            slot: 'canonical',
            imageBuffer: rawAnchor,
            architecturalOnly: true,
            provenanceKind: 'pinned-walk-frame',
            providerId: 'genie-4',
            synthIdWatermarked: true,
          });
          await this.saveRoomAnchor({
            projectId: project.id,
            roomId: 'chapel-nave',
            slot: 'architectural',
            imageBuffer: rawAnchor,
            architecturalOnly: true,
            provenanceKind: 'pinned-walk-frame',
            providerId: 'genie-4',
            synthIdWatermarked: true,
          });
        }
      } catch {
        // Non-fatal: starter town is already seeded
      }
    }
  }

  listProjects(): ProjectSummary[] {
    if (!existsSync(this.worldsDir)) return [];
    const entries = readdirSync(this.worldsDir, { withFileTypes: true });
    const summaries: ProjectSummary[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory() || !SAFE_ID_RE.test(entry.name)) continue;
      const pFile = this.projectFile(entry.name);
      if (!existsSync(pFile)) continue;
      try {
        const raw = JSON.parse(readFileSync(pFile, 'utf8'));
        const project = parseWalkWorldProject(raw);
        const st = statSync(pFile);
        const anchoredRoomCount = project.rooms.filter((r) => Boolean(r.neural.canonicalAnchor)).length;
        summaries.push({
          id: project.id,
          name: project.name,
          genre: project.genre,
          roomCount: project.rooms.length,
          anchoredRoomCount,
          exitCount: project.exits.length,
          buildingCount: project.buildings.length,
          updatedAt: st.mtime.toISOString(),
          importedFromWorldForge: project.importedFrom?.format === 'world-forge',
        });
      } catch {
        // Skip corrupt folder rather than crashing the studio list
      }
    }

    return summaries.sort((a, b) =>
      b.updatedAt < a.updatedAt ? -1 : b.updatedAt > a.updatedAt ? 1 : 0,
    );
  }

  getProject(id: string): WalkWorldProject | null {
    if (id.includes('..') || id.includes('/') || id.includes('\\') || id.includes('\0')) {
      resolveContainedPath(this.worldsDirReal, id);
    }
    if (!SAFE_ID_RE.test(id)) return null;
    const pFile = this.projectFile(id);
    if (!existsSync(pFile)) return null;
    const raw = JSON.parse(readFileSync(pFile, 'utf8'));
    const parsed = parseWalkWorldProject(raw);
    if (!parsed.artPresetId) {
      return {
        ...parsed,
        artPresetId: selectDefaultArtPreset(
          `${parsed.genre} ${parsed.name} ${parsed.id}`,
          parsed.tones,
        ).id,
      };
    }
    return parsed;
  }

  saveProject(input: unknown): WalkWorldProject {
    const project = parseWalkWorldProject(input);
    const dir = this.projectDir(project.id);
    mkdirSync(dir, { recursive: true });
    mkdirSync(this.anchorsDir(project.id), { recursive: true });
    atomicWriteJson(this.projectFile(project.id), project);
    return project;
  }

  createProject(params: { kind: 'room' | 'town'; name: string; genre?: string }): WalkWorldProject {
    const base =
      params.kind === 'room'
        ? createBlankRoomProject(params.name, params.genre)
        : createStarterTownProject(
            params.name,
            params.genre,
            params.genre ? selectStarterTownTemplateForGenre(params.genre) : undefined,
          );
    const uniqueProjectId = this.uniqueId(base.id);
    return this.saveProject({ ...base, id: uniqueProjectId });
  }

  deleteProject(id: string): boolean {
    if (id.includes('..') || id.includes('/') || id.includes('\\') || id.includes('\0')) {
      resolveContainedPath(this.worldsDirReal, id);
    }
    if (!SAFE_ID_RE.test(id)) return false;
    const dir = this.projectDir(id);
    if (!existsSync(dir)) return false;
    rmSync(dir, { recursive: true, force: true });
    return true;
  }

  importWorldForge(params: {
    wfJson: unknown;
    targetProjectId?: string;
    allowSourceMismatch?: boolean;
    confirmDropRemovedRooms?: boolean;
  }): {
    project: WalkWorldProject;
    report: FidelityReport;
    preservedAnchors: number;
    preservedOverrides: number;
    preservedStudioRooms: number;
    droppedRoomsWithAssets: DroppedRoomAssetCaveat[];
  } {
    if (params.targetProjectId) {
      const existing = this.getProject(params.targetProjectId);
      if (existing) {
        const opts: WfReimportOptions = {
          allowSourceMismatch: params.allowSourceMismatch,
          confirmDropRemovedRooms: params.confirmDropRemovedRooms,
        };
        const merged = mergeWorldForgeReimport(existing, params.wfJson, opts);
        const saved = this.saveProject(merged.project);
        return {
          project: saved,
          report: merged.report,
          preservedAnchors: merged.preservedAnchors,
          preservedOverrides: merged.preservedOverrides,
          preservedStudioRooms: merged.preservedStudioRooms,
          droppedRoomsWithAssets: merged.droppedRoomsWithAssets,
        };
      }
    }

    const imported = importFromWorldForge(params.wfJson);
    const uniqueProjectId = this.uniqueId(imported.project.id);
    const saved = this.saveProject({ ...imported.project, id: uniqueProjectId });
    return {
      project: saved,
      report: imported.report,
      preservedAnchors: 0,
      preservedOverrides: 0,
      preservedStudioRooms: 0,
      droppedRoomsWithAssets: [],
    };
  }

  async saveRoomAnchor(params: {
    projectId: string;
    roomId: string;
    slot: AnchorSlot;
    imageBuffer: Buffer;
    architecturalOnly?: boolean;
    provenanceKind?: 'manual-upload' | 'still-pregen' | 'pinned-walk-frame';
    providerId?: string;
    synthIdWatermarked?: boolean;
    license?: SpdxAssetLicense;
    commercialUseAllowed?: boolean;
    attribution?: string;
  }): Promise<{
    project: WalkWorldProject;
    anchorRef: AnchorImageRef;
    qualityUsed: number;
  }> {
    const project = this.getProject(params.projectId);
    if (!project) throw new Error(`Project "${params.projectId}" not found`);
    const room = project.rooms.find((r) => r.id === params.roomId);
    if (!room) throw new Error(`Room "${params.roomId}" not found in project "${params.projectId}"`);

    const encoded = await encodeAnchorJpeg(params.imageBuffer, ANCHOR_MAX_BYTES);
    const safeRoom = slugifyId(params.roomId, 'room');
    let safeSlot: string;
    if (params.slot === 'canonical') {
      safeSlot = 'canonical';
    } else if (params.slot === 'architectural') {
      safeSlot = 'architectural';
    } else if (params.slot.startsWith('entry:')) {
      safeSlot = `entry-${slugifyId(params.slot.slice('entry:'.length), 'from')}`;
    } else {
      const variantKey = params.slot.slice('variant:'.length);
      const shortHash = createHash('sha256').update(variantKey).digest('hex').slice(0, 12);
      safeSlot = `variant-${shortHash}`;
    }
    const filename = buildBoundedAssetFilename(
      [safeRoom, safeSlot],
      `${params.roomId}:${params.slot}`,
      '.jpg',
      '.',
    );

    const aDir = this.anchorsDir(project.id);
    mkdirSync(aDir, { recursive: true });
    const destPath = resolveContainedPath(
      this.worldsDirReal,
      `${assertSafeId(project.id, 'projectId')}/anchors/${filename}`,
    );
    const tmpPath = resolveContainedPath(
      this.worldsDirReal,
      `${assertSafeId(project.id, 'projectId')}/anchors/${filename}.${process.pid}.${randomUUID()}.tmp`,
    );
    try {
      writeFileSync(tmpPath, encoded.buffer);
      renameSync(tmpPath, destPath);
    } catch (err) {
      rmSync(tmpPath, { force: true });
      throw err;
    }

    const inferredLicense = inferAssetLicenseProvenance(params.providerId);
    const resolvedLicense = params.license ?? inferredLicense.license;
    const resolvedCommercial = isLicenseCommerciallyPermissive(resolvedLicense)
      ? (params.commercialUseAllowed ??
        (params.license !== undefined ? true : inferredLicense.commercialUseAllowed))
      : false;

    const anchorRef: AnchorImageRef = {
      relativePath: `anchors/${filename}`,
      mimeType: 'image/jpeg',
      width: encoded.payload.width,
      height: encoded.payload.height,
      byteLength: encoded.payload.byteLength,
      sha256: encoded.sha256,
      architecturalOnly:
        params.architecturalOnly ?? (params.slot === 'architectural'),
      provenance: {
        kind: params.provenanceKind ?? 'manual-upload',
        providerId: params.providerId,
        capturedAt: new Date().toISOString(),
        synthIdWatermarked: params.synthIdWatermarked ?? false,
        license: resolvedLicense,
        commercialUseAllowed: resolvedCommercial,
        ...(params.attribution ? { attribution: params.attribution } : {}),
      },
    };

    if (params.slot === 'canonical') {
      room.neural.canonicalAnchor = anchorRef;
    } else if (params.slot === 'architectural') {
      room.neural.architecturalAnchor = anchorRef;
    } else if (params.slot.startsWith('entry:')) {
      const fromRoomId = params.slot.slice('entry:'.length);
      room.neural.entryAnchors = {
        ...(room.neural.entryAnchors ?? {}),
        [fromRoomId]: anchorRef,
      };
    } else if (params.slot.startsWith('variant:')) {
      const variantKey = params.slot.slice('variant:'.length);
      room.neural.variantAnchors = {
        ...(room.neural.variantAnchors ?? {}),
        [variantKey]: anchorRef,
      };
    }

    const saved = this.saveProject(project);
    return { project: saved, anchorRef, qualityUsed: encoded.qualityUsed };
  }

  deleteRoomAnchor(params: {
    projectId: string;
    roomId: string;
    slot: AnchorSlot;
  }): WalkWorldProject {
    const project = this.getProject(params.projectId);
    if (!project) throw new Error(`Project "${params.projectId}" not found`);
    const room = project.rooms.find((r) => r.id === params.roomId);
    if (!room) throw new Error(`Room "${params.roomId}" not found`);

    let removedPath: string | undefined;
    if (params.slot === 'canonical') {
      removedPath = room.neural.canonicalAnchor?.relativePath;
      delete room.neural.canonicalAnchor;
    } else if (params.slot === 'architectural') {
      removedPath = room.neural.architecturalAnchor?.relativePath;
      delete room.neural.architecturalAnchor;
    } else if (params.slot.startsWith('entry:')) {
      const fromRoomId = params.slot.slice('entry:'.length);
      removedPath = room.neural.entryAnchors?.[fromRoomId]?.relativePath;
      if (room.neural.entryAnchors) {
        delete room.neural.entryAnchors[fromRoomId];
      }
    } else if (params.slot.startsWith('variant:')) {
      const variantKey = params.slot.slice('variant:'.length);
      removedPath = room.neural.variantAnchors?.[variantKey]?.relativePath;
      if (room.neural.variantAnchors) {
        delete room.neural.variantAnchors[variantKey];
      }
    }

    const saved = this.saveProject(project);
    if (removedPath) {
      const filename = removedPath.replace(/^anchors\//, '');
      if (SAFE_FILENAME_RE.test(filename)) {
        const diskPath = resolveContainedPath(
          this.worldsDirReal,
          `${assertSafeId(project.id, 'projectId')}/anchors/${filename}`,
          { mustExist: true },
        );
        if (diskPath) {
          rmSync(diskPath, { force: true });
        }
      }
    }
    return saved;
  }

  readAnchorBuffer(projectId: string, filename: string): Buffer | null {
    const diskPath = resolveContainedPath(
      this.worldsDirReal,
      `${projectId}/anchors/${filename}`,
      { mustExist: true },
    );
    if (!SAFE_ID_RE.test(projectId) || !SAFE_FILENAME_RE.test(filename)) return null;
    if (!diskPath) return null;
    return readFileSync(diskPath);
  }

  async saveRoomSplat(params: {
    projectId: string;
    roomId: string;
    buffer: Buffer;
    formatHint?: SplatFormat;
    generatorId?: string;
    sourceAnchorSha256?: string;
    license?: SpdxAssetLicense;
    commercialUseAllowed?: boolean;
    attribution?: string;
    spawnPose?: {
      position: [number, number, number];
      yawDeg: number;
      moveRadiusMeters: number;
    };
    transform?: SplatTransform;
    portalAnchors?: BakedSplatRef['portalAnchors'];
    hotspotAnchors?: BakedSplatRef['hotspotAnchors'];
    occupantAnchors?: BakedSplatRef['occupantAnchors'];
    walkGrid?: BakedSplatRef['walkGrid'];
    walkOverrides?: BakedSplatRef['walkOverrides'];
    cropBox?: BakedSplatRef['cropBox'];
    atmosphere?: BakedSplatRef['atmosphere'];
    captureEnvelope?: BakedSplatRef['captureEnvelope'];
    resetMetadata?: boolean;
  }): Promise<{
    project: WalkWorldProject;
    splatRef: BakedSplatRef;
  }> {
    const project = this.getProject(params.projectId);
    if (!project) throw new Error(`Project "${params.projectId}" not found`);
    const room = project.rooms.find((r) => r.id === params.roomId);
    if (!room) throw new Error(`Room "${params.roomId}" not found in project "${params.projectId}"`);

    if (params.buffer.byteLength > SPLAT_MAX_BYTES) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }

    const inspected = await inspectSplatBytes(params.buffer, params.formatHint);
    const safeProjectId = assertSafeId(project.id, 'projectId');
    const safeRoom = slugifyId(params.roomId, 'room');
    const filename = `${safeRoom}.${inspected.format}`;
    const sDir = this.splatsDir(project.id);
    mkdirSync(sDir, { recursive: true });

    const prevRel = room.neural.bakedSplat?.relativePath;
    const prevName = prevRel ? prevRel.replace(/^splats\//, '') : '';

    const destSplatPath = resolveContainedPath(
      this.worldsDirReal,
      `${safeProjectId}/splats/${filename}`,
    );
    const tmpSplatPath = resolveContainedPath(
      this.worldsDirReal,
      `${safeProjectId}/splats/${filename}.${process.pid}.${randomUUID()}.tmp`,
    );
    try {
      writeFileSync(tmpSplatPath, params.buffer);
      renameSync(tmpSplatPath, destSplatPath);
    } catch (err) {
      rmSync(tmpSplatPath, { force: true });
      throw err;
    }
    const sha256 = createHash('sha256').update(params.buffer).digest('hex');

    const prevSplat = params.resetMetadata ? undefined : room.neural.bakedSplat;
    const existingPose = prevSplat?.spawnPose;
    const isOriginCam = inspected.format === 'spz' && !(params.generatorId ?? '').startsWith('synthetic');
    const resolvedPose = params.spawnPose ?? existingPose ?? (
      isOriginCam
        ? {
            position: [0, 0, 0] as [number, number, number],
            yawDeg: 0,
            moveRadiusMeters: 1.5,
          }
        : {
            position: [0, 1.65, 3.2] as [number, number, number],
            yawDeg: 0,
            moveRadiusMeters: 3.5,
          }
    );

    const sourceAnchorSha256 =
      params.sourceAnchorSha256 !== undefined
        ? params.sourceAnchorSha256 || undefined
        : room.neural.canonicalAnchor?.sha256;

    const resolvedGeneratorId = (params.generatorId ?? 'manual-upload').trim() || 'manual-upload';
    const inferredSplatLicense = inferAssetLicenseProvenance(resolvedGeneratorId);
    const resolvedSplatLicense = params.license ?? inferredSplatLicense.license;
    const resolvedSplatCommercial = isLicenseCommerciallyPermissive(resolvedSplatLicense)
      ? (params.commercialUseAllowed ??
        (params.license !== undefined ? true : inferredSplatLicense.commercialUseAllowed))
      : false;

    const resolvedTransform = params.transform ?? prevSplat?.transform;
    const resolvedPortalAnchors = params.portalAnchors ?? prevSplat?.portalAnchors;
    const resolvedHotspotAnchors = params.hotspotAnchors ?? prevSplat?.hotspotAnchors;
    const resolvedOccupantAnchors = params.occupantAnchors ?? prevSplat?.occupantAnchors;
    const resolvedWalkGrid = params.walkGrid ?? prevSplat?.walkGrid;
    const resolvedWalkOverrides = params.walkOverrides ?? prevSplat?.walkOverrides;
    const resolvedCropBox = params.cropBox ?? prevSplat?.cropBox;
    const resolvedAtmosphere = params.atmosphere ?? prevSplat?.atmosphere;
    const resolvedCaptureEnvelope = params.captureEnvelope ?? prevSplat?.captureEnvelope;

    const splatRef: BakedSplatRef = {
      relativePath: `splats/${filename}`,
      format: inspected.format,
      byteLength: params.buffer.byteLength,
      sha256,
      gaussianCount: inspected.gaussianCount,
      spawnPose: {
        position: resolvedPose.position,
        yawDeg: resolvedPose.yawDeg,
        moveRadiusMeters: Math.max(0.25, Math.min(25, resolvedPose.moveRadiusMeters)),
      },
      ...(prevSplat?.entryPoses ? { entryPoses: prevSplat.entryPoses } : {}),
      ...(resolvedTransform ? { transform: resolvedTransform } : {}),
      ...(resolvedPortalAnchors ? { portalAnchors: resolvedPortalAnchors } : {}),
      ...(resolvedHotspotAnchors ? { hotspotAnchors: resolvedHotspotAnchors } : {}),
      ...(resolvedOccupantAnchors ? { occupantAnchors: resolvedOccupantAnchors } : {}),
      ...(resolvedWalkGrid ? { walkGrid: resolvedWalkGrid } : {}),
      ...(resolvedWalkOverrides ? { walkOverrides: resolvedWalkOverrides } : {}),
      ...(resolvedCropBox ? { cropBox: resolvedCropBox } : {}),
      ...(resolvedAtmosphere ? { atmosphere: resolvedAtmosphere } : {}),
      ...(resolvedCaptureEnvelope ? { captureEnvelope: resolvedCaptureEnvelope } : {}),
      provenance: {
        generatorId: resolvedGeneratorId,
        sourceAnchorSha256,
        bakedAt: new Date().toISOString(),
        license: resolvedSplatLicense,
        commercialUseAllowed: resolvedSplatCommercial,
        ...(params.attribution ? { attribution: params.attribution } : {}),
      },
    };

    room.neural.bakedSplat = splatRef;
    const saved = this.saveProject(project);

    // Unlink stale previous splat file ONLY AFTER atomic .tmp -> rename + project save succeed
    if (prevName && prevName !== filename && SAFE_SPLAT_FILENAME_RE.test(prevName)) {
      const prevDisk = resolveContainedPath(
        this.worldsDirReal,
        `${safeProjectId}/splats/${prevName}`,
        { mustExist: true },
      );
      if (prevDisk) rmSync(prevDisk, { force: true });
    }

    return { project: saved, splatRef };
  }

  deleteRoomSplat(params: { projectId: string; roomId: string }): WalkWorldProject {
    const project = this.getProject(params.projectId);
    if (!project) throw new Error(`Project "${params.projectId}" not found`);
    const room = project.rooms.find((r) => r.id === params.roomId);
    if (!room) throw new Error(`Room "${params.roomId}" not found`);

    const removedPath = room.neural.bakedSplat?.relativePath;
    delete room.neural.bakedSplat;
    const saved = this.saveProject(project);

    if (removedPath) {
      const filename = removedPath.replace(/^splats\//, '');
      if (SAFE_SPLAT_FILENAME_RE.test(filename)) {
        const diskPath = resolveContainedPath(
          this.worldsDirReal,
          `${assertSafeId(project.id, 'projectId')}/splats/${filename}`,
          { mustExist: true },
        );
        if (diskPath) {
          rmSync(diskPath, { force: true });
        }
      }
    }
    return saved;
  }

  readRoomSplatBuffer(
    projectId: string,
    roomId: string,
  ): { buffer: Buffer; format: SplatFormat; sha256: string } | null {
    const project = this.getProject(projectId);
    if (!project) return null;
    const room = project.rooms.find((r) => r.id === roomId);
    const splat = room?.neural.bakedSplat;
    if (!splat) return null;
    const filename = splat.relativePath.replace(/^splats\//, '');
    const diskPath = resolveContainedPath(
      this.worldsDirReal,
      `${projectId}/splats/${filename}`,
      { mustExist: true },
    );
    if (!SAFE_SPLAT_FILENAME_RE.test(filename)) return null;
    if (!diskPath) return null;
    return {
      buffer: readFileSync(diskPath),
      format: splat.format,
      sha256: splat.sha256,
    };
  }

  async saveOccupantSprite(params: {
    projectId: string;
    roomId: string;
    occupantId: string;
    buffer: Buffer;
    kind?: StandeeSpriteKind;
    license?: SpdxAssetLicense;
    commercialUseAllowed?: boolean;
    attribution?: string;
    generatorId?: string;
    worldHeightMeters?: number;
    worldWidthMeters?: number;
  }): Promise<{
    project: WalkWorldProject;
    standeeVisual: StandeeVisual;
    qualityUsed: number;
  }> {
    const project = this.getProject(params.projectId);
    if (!project) throw new Error(`Project "${params.projectId}" not found`);
    const room = project.rooms.find((r) => r.id === params.roomId);
    if (!room) throw new Error(`Room "${params.roomId}" not found in project "${params.projectId}"`);
    const occ = room.occupants.find((o) => o.id === params.occupantId);
    if (!occ) {
      throw new Error(`Occupant "${params.occupantId}" not found in room "${params.roomId}"`);
    }
    const splat = room.neural.bakedSplat;
    if (!splat) {
      throw new Error('SPLAT_REQUIRED');
    }

    const encoded = await encodeStandeeSpriteWebp(params.buffer, { kind: params.kind });
    const safeProjectId = assertSafeId(project.id, 'projectId');
    const safeRoom = slugifyId(params.roomId, 'room');
    const safeOcc = slugifyId(params.occupantId, 'occ');
    const filename = buildBoundedAssetFilename(
      [safeRoom, safeOcc],
      `${params.roomId}:${params.occupantId}`,
      `-${encoded.sha256.slice(0, 8)}.webp`,
    );

    const sDir = this.spritesDir(project.id);
    mkdirSync(sDir, { recursive: true });
    const destPath = resolveContainedPath(
      this.worldsDirReal,
      `${safeProjectId}/sprites/${filename}`,
    );
    const tmpPath = resolveContainedPath(
      this.worldsDirReal,
      `${safeProjectId}/sprites/${filename}.${process.pid}.${randomUUID()}.tmp`,
    );
    try {
      writeFileSync(tmpPath, encoded.buffer);
      renameSync(tmpPath, destPath);
    } catch (err) {
      rmSync(tmpPath, { force: true });
      throw err;
    }

    const { license: resolvedLicense, commercialUseAllowed: resolvedCommercial } =
      this.resolveAssetLicenseProvenance(params);

    const existingAnchor = splat.occupantAnchors?.[occ.id];
    const worldHeightMeters =
      params.worldHeightMeters !== undefined && Number.isFinite(params.worldHeightMeters)
        ? Math.max(0.25, Math.min(4.0, params.worldHeightMeters))
        : (existingAnchor?.standeeVisual?.worldHeightMeters ?? 1.72);
    const worldWidthMeters =
      params.worldWidthMeters !== undefined && Number.isFinite(params.worldWidthMeters)
        ? Math.max(0.15, Math.min(1.6, params.worldWidthMeters))
        : (existingAnchor?.standeeVisual?.worldWidthMeters ?? 0.72);

    const standeeVisual: StandeeVisual = {
      kind: encoded.kind,
      relativePath: `sprites/${filename}`,
      widthPx: encoded.widthPx,
      heightPx: encoded.heightPx,
      byteLength: encoded.byteLength,
      sha256: encoded.sha256,
      frameCount: encoded.frameCount,
      worldHeightMeters,
      worldWidthMeters,
      premultipliedAlpha: false,
      provenance: {
        license: resolvedLicense,
        commercialUseAllowed: resolvedCommercial,
        ...(params.attribution?.trim() ? { attribution: params.attribution.trim() } : {}),
        ...(params.generatorId?.trim() ? { generatorId: params.generatorId.trim() } : {}),
        createdAt: new Date().toISOString(),
      },
    };

    const prevRelPath = existingAnchor?.standeeVisual?.relativePath;

    splat.occupantAnchors = {
      ...(splat.occupantAnchors ?? {}),
      [occ.id]: {
        position: existingAnchor?.position ?? [0, 0, -1.5],
        facingYawDeg: existingAnchor?.facingYawDeg ?? 0,
        collisionRadiusMeters:
          existingAnchor?.collisionRadiusMeters ?? DEFAULT_OCCUPANT_COLLISION_RADIUS_METERS,
        interactRadiusMeters:
          existingAnchor?.interactRadiusMeters ?? DEFAULT_OCCUPANT_INTERACT_RADIUS_METERS,
        solid: existingAnchor?.solid ?? true,
        ...(existingAnchor?.dialogueId ? { dialogueId: existingAnchor.dialogueId } : {}),
        ...(existingAnchor?.label ? { label: existingAnchor.label } : {}),
        standeeVisual,
      },
    };

    const saved = this.saveProject(project);
    this.unlinkOrphanSpriteIfUnreferenced(saved, safeProjectId, prevRelPath, standeeVisual.relativePath);
    return { project: saved, standeeVisual, qualityUsed: encoded.qualityUsed };
  }

  async saveHotspotSprite(params: {
    projectId: string;
    roomId: string;
    interactableId: string;
    stateId?: string;
    buffer: Buffer;
    kind?: StandeeSpriteKind;
    frameCount?: number;
    license?: SpdxAssetLicense;
    commercialUseAllowed?: boolean;
    attribution?: string;
    generatorId?: string;
    worldHeightMeters?: number;
    worldWidthMeters?: number;
  }): Promise<{
    project: WalkWorldProject;
    standeeVisual: StandeeVisual;
    qualityUsed: number;
  }> {
    if (
      params.interactableId === '__proto__' ||
      params.interactableId === 'constructor' ||
      params.interactableId === 'prototype'
    ) {
      throw new SpriteCodecError('INVALID_SPRITE', 'Invalid interactableId.');
    }
    const project = this.getProject(params.projectId);
    if (!project) throw new Error(`Project "${params.projectId}" not found`);
    const room = project.rooms.find((r) => r.id === params.roomId);
    if (!room) throw new Error(`Room "${params.roomId}" not found in project "${params.projectId}"`);
    const ia = room.interactables.find((item) => item.id === params.interactableId);
    if (!ia) {
      throw new Error(`Interactable "${params.interactableId}" not found in room "${params.roomId}"`);
    }
    const splat = room.neural.bakedSplat;
    if (!splat) {
      throw new Error('SPLAT_REQUIRED');
    }

    const existingPin =
      splat.hotspotAnchors && Object.prototype.hasOwnProperty.call(splat.hotspotAnchors, ia.id)
        ? splat.hotspotAnchors[ia.id]
        : undefined;
    const requestedStateId = params.stateId?.trim() || undefined;
    if (requestedStateId) {
      if (
        !existingPin?.propMachine ||
        !existingPin.propMachine.states.some((st) => st.id === requestedStateId)
      ) {
        throw new SpriteCodecError(
          'INVALID_SPRITE',
          `Prop state "${requestedStateId}" not found on interactable "${ia.id}".`,
        );
      }
    }

    const requestedKind: StandeeSpriteKind = params.kind ?? 'prop-strip';
    const encoded = await encodeStandeeSpriteWebp(params.buffer, {
      kind: requestedKind,
      frameCount: params.frameCount,
    });
    const safeProjectId = assertSafeId(project.id, 'projectId');
    const safeRoom = slugifyId(params.roomId, 'room');
    const safeIa = slugifyId(params.interactableId, 'prop');
    const safeStateSeg = requestedStateId ? slugifyId(requestedStateId, 'st').slice(0, 20) : '';
    const filename = buildBoundedAssetFilename(
      safeStateSeg ? [safeRoom, 'prop', safeIa, safeStateSeg] : [safeRoom, 'prop', safeIa],
      `${params.roomId}:${params.interactableId}:${requestedStateId ?? ''}`,
      `-${encoded.sha256.slice(0, 8)}.webp`,
    );

    const sDir = this.spritesDir(project.id);
    mkdirSync(sDir, { recursive: true });
    const destPath = resolveContainedPath(
      this.worldsDirReal,
      `${safeProjectId}/sprites/${filename}`,
    );
    const tmpPath = resolveContainedPath(
      this.worldsDirReal,
      `${safeProjectId}/sprites/${filename}.${process.pid}.${randomUUID()}.tmp`,
    );
    try {
      writeFileSync(tmpPath, encoded.buffer);
      renameSync(tmpPath, destPath);
    } catch (err) {
      rmSync(tmpPath, { force: true });
      throw err;
    }

    const { license: resolvedLicense, commercialUseAllowed: resolvedCommercial } =
      this.resolveAssetLicenseProvenance(params);

    const existingVisual = requestedStateId
      ? existingPin?.propMachine?.states.find((st) => st.id === requestedStateId)?.standeeVisual
      : existingPin?.standeeVisual;
    const worldHeightMeters =
      params.worldHeightMeters !== undefined && Number.isFinite(params.worldHeightMeters)
        ? Math.max(0.25, Math.min(4.0, params.worldHeightMeters))
        : (existingVisual?.worldHeightMeters ?? 1.0);
    const worldWidthMeters =
      params.worldWidthMeters !== undefined && Number.isFinite(params.worldWidthMeters)
        ? Math.max(0.15, Math.min(1.6, params.worldWidthMeters))
        : (existingVisual?.worldWidthMeters ?? 0.72);

    const standeeVisual: StandeeVisual = {
      kind: encoded.kind,
      relativePath: `sprites/${filename}`,
      widthPx: encoded.widthPx,
      heightPx: encoded.heightPx,
      byteLength: encoded.byteLength,
      sha256: encoded.sha256,
      frameCount: encoded.frameCount,
      worldHeightMeters,
      worldWidthMeters,
      premultipliedAlpha: false,
      provenance: {
        license: resolvedLicense,
        commercialUseAllowed: resolvedCommercial,
        ...(params.attribution?.trim() ? { attribution: params.attribution.trim() } : {}),
        ...(params.generatorId?.trim() ? { generatorId: params.generatorId.trim() } : {}),
        createdAt: new Date().toISOString(),
      },
    };

    const nextPin = existingPin
      ? {
          ...existingPin,
          ...(requestedStateId && existingPin.propMachine
            ? {
                propMachine: {
                  ...existingPin.propMachine,
                  states: existingPin.propMachine.states.map((st) =>
                    st.id === requestedStateId ? { ...st, standeeVisual } : st,
                  ),
                },
              }
            : { standeeVisual }),
        }
      : {
          position: [0, 0, -1.5] as [number, number, number],
          standeeVisual,
        };

    const prevRelPath = existingVisual?.relativePath;
    splat.hotspotAnchors = {
      ...(splat.hotspotAnchors ?? {}),
      [ia.id]: nextPin,
    };

    const saved = this.saveProject(project);
    this.unlinkOrphanSpriteIfUnreferenced(saved, safeProjectId, prevRelPath, standeeVisual.relativePath);
    return { project: saved, standeeVisual, qualityUsed: encoded.qualityUsed };
  }

  private unlinkOrphanSpriteIfUnreferenced(
    project: WalkWorldProject,
    safeProjectId: string,
    prevRelPath: string | undefined,
    nextRelPath: string,
  ): void {
    if (!prevRelPath || prevRelPath === nextRelPath || !prevRelPath.startsWith('sprites/')) return;
    const stillReferenced = project.rooms.some((r) => {
      const sp = r.neural.bakedSplat;
      if (!sp) return false;
      for (const a of Object.values(sp.occupantAnchors ?? {})) {
        if (a.standeeVisual?.relativePath === prevRelPath) return true;
      }
      for (const p of Object.values(sp.hotspotAnchors ?? {})) {
        if (p.standeeVisual?.relativePath === prevRelPath) return true;
        for (const st of p.propMachine?.states ?? []) {
          if (st.standeeVisual?.relativePath === prevRelPath) return true;
        }
      }
      return false;
    });
    if (stillReferenced) return;
    const prevName = prevRelPath.slice('sprites/'.length);
    if (!SAFE_SPRITE_FILENAME_RE.test(prevName)) return;
    const prevDisk = resolveContainedPath(
      this.worldsDirReal,
      `${safeProjectId}/sprites/${prevName}`,
      { mustExist: true },
    );
    if (prevDisk) rmSync(prevDisk, { force: true });
  }

  readSpriteBuffer(projectId: string, filename: string): Buffer | null {
    if (!SAFE_ID_RE.test(projectId) || !SAFE_SPRITE_FILENAME_RE.test(filename)) return null;
    const diskPath = resolveContainedPath(
      this.worldsDirReal,
      `${projectId}/sprites/${filename}`,
      { mustExist: true },
    );
    if (!diskPath) return null;
    return readFileSync(diskPath);
  }

  saveVoiceStem(params: {
    projectId: string;
    stemId: string;
    buffer: Buffer;
    voiceId?: string;
    speed?: number;
    captionText?: string;
    contentKeySha256?: string;
    dialogueId?: string;
    nodeId?: string;
    normalizeWav?: boolean;
    license?: SpdxAssetLicense;
    commercialUseAllowed?: boolean;
    attribution?: string;
    generatorId?: string;
  }): {
    project: WalkWorldProject;
    voiceStem: RpgVoiceStem;
  } {
    const project = this.getProject(params.projectId);
    if (!project) throw new Error(`Project "${params.projectId}" not found`);

    const cleanStemId = slugifyId(params.stemId, 'voice').slice(0, 80);
    const voiceId = (params.voiceId ?? 'custom-upload').trim().slice(0, 80) || 'custom-upload';
    const rawSpeed = params.speed ?? 1.0;
    const speed = Number.isFinite(rawSpeed) ? Math.max(0.5, Math.min(2.0, rawSpeed)) : 1.0;

    // Validate raw magic bytes first (allowing slightly larger pre-downsample WAV uploads up to 2 MiB if normalizing)
    const preMaxBytes = params.normalizeWav !== false ? 2 * 1024 * 1024 : VOICE_STEM_MAX_BYTES;
    const initialInfo = inspectVoiceAudioBytes(params.buffer, { maxBytes: preMaxBytes });

    let finalBuffer = params.buffer;
    if (initialInfo.mimeType === 'audio/wav' && params.normalizeWav !== false) {
      finalBuffer = normalizeWavToLufsFallback(finalBuffer);
      if (finalBuffer.byteLength > VOICE_STEM_MAX_BYTES) {
        finalBuffer = resampleMonoWav(finalBuffer, 16_000);
      }
    }

    const finalInfo = inspectVoiceAudioBytes(finalBuffer, { maxBytes: VOICE_STEM_MAX_BYTES });
    if (finalBuffer.byteLength > VOICE_STEM_MAX_BYTES) {
      throw new VoiceAudioError(
        'VOICE_STEM_TOO_LARGE',
        `Voice stem "${cleanStemId}" (${finalBuffer.byteLength} bytes) exceeds ${VOICE_STEM_MAX_BYTES}-byte cap.`,
      );
    }

    const sha256 = createHash('sha256').update(finalBuffer).digest('hex');
    const safeProjectId = assertSafeId(project.id, 'projectId');
    const filename = `${cleanStemId.slice(0, 64)}-${sha256.slice(0, 8)}.${finalInfo.ext}`;

    const vDir = this.voicesDir(project.id);
    mkdirSync(vDir, { recursive: true });
    const destPath = resolveContainedPath(
      this.worldsDirReal,
      `${safeProjectId}/voices/${filename}`,
    );
    const tmpPath = resolveContainedPath(
      this.worldsDirReal,
      `${safeProjectId}/voices/${filename}.${process.pid}.${randomUUID()}.tmp`,
    );
    try {
      writeFileSync(tmpPath, finalBuffer);
      renameSync(tmpPath, destPath);
    } catch (err) {
      rmSync(tmpPath, { force: true });
      throw err;
    }

    if (!project.rpg) {
      project.rpg = {
        enabled: true,
        seed: 1,
        rulesetId: 'standard-v1',
        playerName: 'Traveler',
        savePersistence: 'opt-in-browser',
        dialogues: [],
        items: [],
        quests: [],
        voiceStems: [],
      };
    }

    let boundDialogueText = '';
    if (params.dialogueId && params.nodeId) {
      const forbiddenKey =
        params.nodeId === '__proto__' ||
        params.nodeId === 'constructor' ||
        params.nodeId === 'prototype';
      const dlg = project.rpg.dialogues.find((d) => d.id === params.dialogueId);
      const hasOwnNode =
        !forbiddenKey &&
        Boolean(dlg && Object.prototype.hasOwnProperty.call(dlg.nodes, params.nodeId));
      const node = hasOwnNode && dlg ? dlg.nodes[params.nodeId] : undefined;
      if (!dlg || !node) {
        rmSync(destPath, { force: true });
        throw new VoiceAudioError(
          'DIALOGUE_NODE_NOT_FOUND',
          `Dialogue node "${params.dialogueId}:${params.nodeId}" not found in project "${project.id}"`,
        );
      }
      boundDialogueText =
        typeof node.text === 'string'
          ? node.text
          : node.text.map((b) => b.text).join(' ');
      node.voiceCueId = cleanStemId;
    }

    const captionRaw = params.captionText?.trim() || boundDialogueText || cleanStemId;
    const captionText = (stripVoiceMarkupForCaption(captionRaw) || cleanStemId).slice(0, 1200);
    const contentKeySha256 =
      params.contentKeySha256 && /^[a-f0-9]{64}$/.test(params.contentKeySha256)
        ? params.contentKeySha256
        : computeVoiceStemContentKey({
            v: 1,
            rawText: captionRaw,
            voiceId,
            speed,
            ext: finalInfo.ext,
          });

    const { license: resolvedLicense, commercialUseAllowed: resolvedCommercial } =
      this.resolveAssetLicenseProvenance(params);

    const existingList = [...(project.rpg.voiceStems ?? [])];
    const prevIdx = existingList.findIndex((s) => s.id === cleanStemId);
    const prevRelPath = prevIdx >= 0 ? existingList[prevIdx]!.relativePath : undefined;

    const voiceStem: RpgVoiceStem = {
      id: cleanStemId,
      contentKeySha256,
      voiceId,
      speed,
      relativePath: `voices/${filename}`,
      mimeType: finalInfo.mimeType,
      byteLength: finalBuffer.byteLength,
      sha256,
      captionText,
      provenance: {
        license: resolvedLicense,
        commercialUseAllowed: resolvedCommercial,
        ...(params.attribution?.trim() ? { attribution: params.attribution.trim() } : {}),
        ...(params.generatorId?.trim() ? { generatorId: params.generatorId.trim() } : {}),
        createdAt: new Date().toISOString(),
      },
    };

    if (prevIdx >= 0) {
      existingList[prevIdx] = voiceStem;
    } else {
      existingList.push(voiceStem);
    }
    project.rpg.voiceStems = existingList;

    const saved = this.saveProject(project);

    // Unlink stale prior voice file ONLY AFTER atomic save succeeds and if unreferenced
    if (
      prevRelPath &&
      prevRelPath !== voiceStem.relativePath &&
      !existingList.some((s) => s.relativePath === prevRelPath)
    ) {
      const prevName = prevRelPath.replace(/^voices\//, '');
      if (SAFE_VOICE_FILENAME_RE.test(prevName)) {
        const prevDisk = resolveContainedPath(
          this.worldsDirReal,
          `${safeProjectId}/voices/${prevName}`,
          { mustExist: true },
        );
        if (prevDisk) rmSync(prevDisk, { force: true });
      }
    }

    return { project: saved, voiceStem };
  }

  readVoiceBuffer(projectId: string, filename: string): Buffer | null {
    if (!SAFE_ID_RE.test(projectId) || !SAFE_VOICE_FILENAME_RE.test(filename)) return null;
    const diskPath = resolveContainedPath(
      this.worldsDirReal,
      `${projectId}/voices/${filename}`,
      { mustExist: true },
    );
    if (!diskPath) return null;
    return readFileSync(diskPath);
  }

  readProjectAssetBuffer(projectId: string, relativePath: string): Buffer | null {
    if (!SAFE_ID_RE.test(projectId) || !isSafeRelativeAssetPath(relativePath)) return null;
    try {
      const diskPath = resolveContainedPath(
        this.worldsDirReal,
        `${projectId}/${relativePath}`,
        { mustExist: true },
      );
      if (!diskPath || !statSync(diskPath).isFile()) return null;
      return readFileSync(diskPath);
    } catch {
      return null;
    }
  }

  private resolveAssetLicenseProvenance(params: {
    generatorId?: string;
    license?: SpdxAssetLicense;
    commercialUseAllowed?: boolean;
  }): { license: SpdxAssetLicense; commercialUseAllowed: boolean } {
    const inferred = inferAssetLicenseProvenance(params.generatorId);
    const license: SpdxAssetLicense = params.license ?? inferred.license;
    const permissive = isLicenseCommerciallyPermissive(license);
    const requested =
      params.commercialUseAllowed ??
      (params.license !== undefined ? permissive : inferred.commercialUseAllowed);
    return {
      license,
      commercialUseAllowed: permissive ? requested : false,
    };
  }
}
