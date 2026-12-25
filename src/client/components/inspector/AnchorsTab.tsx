// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/inspector/AnchorsTab.tsx
// Room Inspector Tab 3: 4-Tier Hybrid <=44 KB Anchor Manager, Baked 3DGS Splat, Portals, WalkGrid & Hotspots.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  getAuthoredDefaultVisualKey,
  resolveRoomAnchor,
} from '../../../shared/anchor-resolver.js';
import {
  ANCHOR_MAX_BYTES,
  type ExitEdge,
  type RoomNode,
  type SpdxAssetLicense,
  type WalkWorldProject,
} from '../../../shared/schema.js';
import type { SplatFormat } from '../../../shared/splat-codec.js';
import {
  coTransformPoseAndPortals,
  computeAutoCenterAndFloor,
  normalizeSplatTransform,
  type SplatSpawnPose,
  type SplatTransform,
} from '../../../shared/splat-math.js';
import { extractWalkGrid } from '../../../shared/walk-grid.js';
import {
  anchorImageUrl,
  fetchRoomSplatBytes,
  type ClientAnchorSlot,
} from '../../api.js';
import { decodeSplatOffThread, sharedSplatLruCache } from '../../splat-worker-cache.js';
import { CharacterAuthoringPanel, type StandeeKindOption } from '../CharacterAuthoringPanel.js';
import { HotspotAuthoringPanel } from '../HotspotAuthoringPanel.js';
import { PortalAuthoringPanel } from '../PortalAuthoringPanel.js';
import { SplatTransformPanel } from '../SplatTransformPanel.js';
import { WalkGridPanel } from '../WalkGridPanel.js';

function getLicensePillInfo(prov: {
  license: SpdxAssetLicense;
  commercialUseAllowed: boolean;
}): { label: string; className: string } {
  if (!prov.commercialUseAllowed || prov.license === 'CC-BY-NC-SA-4.0') {
    return { label: `NC — Non-Commercial (${prov.license})`, className: 'pill warn' };
  }
  if (prov.license === 'UNSPECIFIED') {
    return { label: 'Unspecified', className: 'pill' };
  }
  if (prov.license === 'PROPRIETARY') {
    return { label: 'Proprietary', className: 'pill sky' };
  }
  return { label: `Commercial OK (${prov.license})`, className: 'pill emerald' };
}

export interface AnchorsTabProps {
  project: WalkWorldProject;
  room: RoomNode;
  roomExits: ExitEdge[];
  fromRoomId?: string;
  activeRoomVisualKey?: string;
  presentEntityIds?: string[];
  focusedOccupantId?: string;
  focusedInteractableId?: string;
  focusedExitId?: string;
  focusNonce?: number;
  onUpdateRoom(updater: (r: RoomNode) => RoomNode): void;
  onUpdateExit(exitId: string, updater: (exit: ExitEdge) => ExitEdge): void;
  onAddInteractable(): void;
  onAddOccupant(): void;
  onUploadOccupantSprite(params: {
    roomId: string;
    occupantId: string;
    file: File;
    kind: StandeeKindOption;
    license: SpdxAssetLicense;
  }): Promise<void>;
  onUploadHotspotSprite?(params: {
    roomId: string;
    interactableId: string;
    file: File;
    kind: 'prop-strip' | 'cutout-1dir';
    frameCount: number;
    license: SpdxAssetLicense;
  }): Promise<void>;
  onUploadAnchor(
    roomId: string,
    slot: ClientAnchorSlot,
    base64Data: string,
    architecturalOnly: boolean,
  ): Promise<void>;
  onDeleteAnchor(roomId: string, slot: ClientAnchorSlot): Promise<void>;
  onUploadSplat(
    roomId: string,
    bytes: Uint8Array | Blob,
    format?: SplatFormat,
    generatorId?: string,
  ): Promise<void>;
  onDeleteSplat(roomId: string): Promise<void>;
  onImportPoses?(roomId: string, file: File): Promise<void>;
  getCurrentSplatPose?(): SplatSpawnPose | null;
}

export const AnchorsTab: React.FC<AnchorsTabProps> = ({
  project,
  room,
  roomExits,
  fromRoomId,
  activeRoomVisualKey,
  presentEntityIds,
  focusedOccupantId,
  focusedInteractableId,
  focusedExitId,
  focusNonce,
  onUpdateRoom,
  onUpdateExit,
  onAddInteractable,
  onAddOccupant,
  onUploadOccupantSprite,
  onUploadHotspotSprite,
  onUploadAnchor,
  onDeleteAnchor,
  onUploadSplat,
  onDeleteSplat,
  onImportPoses,
  getCurrentSplatPose,
}) => {
  const [uploadingSlot, setUploadingSlot] = useState<ClientAnchorSlot | null>(null);
  const [uploadingSplat, setUploadingSplat] = useState(false);
  const [importingPoses, setImportingPoses] = useState(false);
  const [anchorError, setAnchorError] = useState<string | null>(null);
  const [aligningSplat, setAligningSplat] = useState(false);
  const [alignNotice, setAlignNotice] = useState<string | null>(null);
  const [computingWalkGrid, setComputingWalkGrid] = useState(false);
  const [walkGridNotice, setWalkGridNotice] = useState<string | null>(null);
  const [snappedSpawnPos, setSnappedSpawnPos] = useState<[number, number, number] | null>(null);
  const [lockPosesToGeometry, setLockPosesToGeometry] = useState(true);
  const [selectedEntryFromId, setSelectedEntryFromId] = useState<string>('');
  const [customVariantKey, setCustomVariantKey] = useState<string>('');

  const canonicalInputRef = useRef<HTMLInputElement | null>(null);
  const archInputRef = useRef<HTMLInputElement | null>(null);
  const entryInputRef = useRef<HTMLInputElement | null>(null);
  const variantInputRef = useRef<HTMLInputElement | null>(null);
  const splatInputRef = useRef<HTMLInputElement | null>(null);
  const uploadingSlotRef = useRef<ClientAnchorSlot | null>(null);
  const mountedRef = useRef(true);
  const alignReqRef = useRef(0);
  const walkGridReqRef = useRef(0);
  const liveSplatRef = useRef({
    projectId: project.id,
    roomId: room.id,
    splatSha256: room.neural.bakedSplat?.sha256,
    splat: room.neural.bakedSplat,
    onUpdateRoom,
    lockPosesToGeometry,
  });
  liveSplatRef.current = {
    projectId: project.id,
    roomId: room.id,
    splatSha256: room.neural.bakedSplat?.sha256,
    splat: room.neural.bakedSplat,
    onUpdateRoom,
    lockPosesToGeometry,
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    alignReqRef.current += 1;
    walkGridReqRef.current += 1;
    setAligningSplat(false);
    setComputingWalkGrid(false);
    setAnchorError(null);
    setAlignNotice(null);
    setWalkGridNotice(null);
    setSnappedSpawnPos(null);
  }, [room.id]);

  const isSplatTargetCurrent = (
    targetProjectId: string,
    targetRoomId: string,
    targetSha256: string,
  ): boolean =>
    mountedRef.current &&
    liveSplatRef.current.projectId === targetProjectId &&
    liveSplatRef.current.roomId === targetRoomId &&
    liveSplatRef.current.splatSha256 === targetSha256;

  const handleFileSelected = async (
    slot: ClientAnchorSlot,
    file: File | undefined,
  ) => {
    if (!file || uploadingSlotRef.current !== null) return;
    uploadingSlotRef.current = slot;
    setUploadingSlot(slot);
    setAnchorError(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Failed to read image file'));
        reader.readAsDataURL(file);
      });
      await onUploadAnchor(room.id, slot, dataUrl, slot === 'architectural');
    } catch (err) {
      setAnchorError(
        `Anchor upload failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      uploadingSlotRef.current = null;
      setUploadingSlot(null);
    }
  };

  const handleDeleteAnchorClick = async (slot: ClientAnchorSlot) => {
    setAnchorError(null);
    try {
      await onDeleteAnchor(room.id, slot);
    } catch (err) {
      setAnchorError(
        `Anchor delete failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const handleDeleteSplatClick = async () => {
    setAnchorError(null);
    try {
      await onDeleteSplat(room.id);
    } catch (err) {
      setAnchorError(
        `Splat delete failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const handleSplatFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setUploadingSplat(true);
    setAnchorError(null);
    try {
      const lower = file.name.toLowerCase();
      const fmt: SplatFormat | undefined = lower.endsWith('.spz')
        ? 'spz'
        : lower.endsWith('.ply')
          ? 'ply'
          : undefined;
      await onUploadSplat(room.id, file, fmt, 'manual-upload');
    } catch (err) {
      setAnchorError(
        `Splat upload failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setUploadingSplat(false);
    }
  };

  const handleLoadSampleSplat = async () => {
    setUploadingSplat(true);
    setAnchorError(null);
    try {
      const { generateSyntheticChapelSplatPly } = await import('../../../shared/splat-codec.js');
      const bytes = generateSyntheticChapelSplatPly(42);
      await onUploadSplat(room.id, bytes, 'ply', 'synthetic-chapel-sample');
    } catch (err) {
      setAnchorError(
        `Sample splat load failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setUploadingSplat(false);
    }
  };

  const applySplatTransformUpdate = (
    updater: (current: SplatTransform) => SplatTransform | undefined,
  ) => {
    onUpdateRoom((r) => {
      const splat = r.neural.bakedSplat;
      if (!splat) return r;
      const oldTransform = normalizeSplatTransform(splat.transform);
      const rawNext = updater(oldTransform);
      const nextNormalized = normalizeSplatTransform(rawNext);
      const coTransformed = lockPosesToGeometry
        ? coTransformPoseAndPortals(
            {
              spawnPose: splat.spawnPose,
              entryPoses: splat.entryPoses,
              portalAnchors: splat.portalAnchors,
              hotspotAnchors: splat.hotspotAnchors,
              occupantAnchors: splat.occupantAnchors,
              captureEnvelope: splat.captureEnvelope,
            },
            oldTransform,
            nextNormalized,
          )
        : {
            spawnPose: splat.spawnPose,
            entryPoses: splat.entryPoses,
            portalAnchors: splat.portalAnchors,
            hotspotAnchors: splat.hotspotAnchors,
            occupantAnchors: splat.occupantAnchors,
            captureEnvelope: splat.captureEnvelope,
          };

      return {
        ...r,
        neural: {
          ...r.neural,
          bakedSplat: {
            ...splat,
            transform: rawNext ? nextNormalized : undefined,
            spawnPose: coTransformed.spawnPose,
            entryPoses: coTransformed.entryPoses,
            portalAnchors: coTransformed.portalAnchors,
            hotspotAnchors: coTransformed.hotspotAnchors,
            occupantAnchors: coTransformed.occupantAnchors,
            captureEnvelope: coTransformed.captureEnvelope,
          },
        },
      };
    });
  };

  const handleAutoCenterAndFloor = async () => {
    const splat = room.neural.bakedSplat;
    if (!splat || aligningSplat) return;
    const targetProjectId = project.id;
    const targetRoomId = room.id;
    const targetSha256 = splat.sha256;
    const reqId = ++alignReqRef.current;
    setAligningSplat(true);
    setAlignNotice(null);
    try {
      const cacheKey = `${targetProjectId}:${targetRoomId}:${targetSha256}`;
      let cloud = sharedSplatLruCache.get(cacheKey);
      if (!cloud) {
        const bytes = await fetchRoomSplatBytes(targetProjectId, targetRoomId, splat);
        cloud = await decodeSplatOffThread(bytes, splat.format, {
          maxSplats: 262_144,
          minAlpha: 10,
        });
        sharedSplatLruCache.set(cacheKey, cloud);
      }
      if (!isSplatTargetCurrent(targetProjectId, targetRoomId, targetSha256)) return;
      const liveSplat = liveSplatRef.current.splat;
      if (!liveSplat || liveSplat.sha256 !== targetSha256) return;
      const curTransform = normalizeSplatTransform(liveSplat.transform);
      const res = computeAutoCenterAndFloor(
        cloud.positions,
        cloud.colors,
        curTransform.preset,
        curTransform.scale,
      );
      const lockPoses = liveSplatRef.current.lockPosesToGeometry;
      liveSplatRef.current.onUpdateRoom((r) => {
        const cur = r.neural.bakedSplat;
        if (!cur || cur.sha256 !== targetSha256) return r;
        const latestTransform = normalizeSplatTransform(cur.transform);
        const coAuto = lockPoses
          ? coTransformPoseAndPortals(
              {
                entryPoses: cur.entryPoses,
                portalAnchors: cur.portalAnchors,
                hotspotAnchors: cur.hotspotAnchors,
                occupantAnchors: cur.occupantAnchors,
                captureEnvelope: cur.captureEnvelope,
              },
              latestTransform,
              res.transform,
            )
          : {
              entryPoses: cur.entryPoses,
              portalAnchors: cur.portalAnchors,
              hotspotAnchors: cur.hotspotAnchors,
              occupantAnchors: cur.occupantAnchors,
              captureEnvelope: cur.captureEnvelope,
            };
        const nextSpawnPose =
          coAuto.captureEnvelope?.mode === 'front-hemisphere'
            ? coAuto.captureEnvelope.camera0Pose
            : res.spawnPose;
        return {
          ...r,
          neural: {
            ...r.neural,
            bakedSplat: {
              ...cur,
              transform: res.transform,
              spawnPose: nextSpawnPose,
              entryPoses: coAuto.entryPoses,
              portalAnchors: coAuto.portalAnchors,
              hotspotAnchors: coAuto.hotspotAnchors,
              occupantAnchors: coAuto.occupantAnchors,
              captureEnvelope: coAuto.captureEnvelope,
            },
          },
        };
      });
      setAlignNotice(
        `Centered ${res.usedSplatCount.toLocaleString()} splats · floor snapped to y=0 · radius ${res.spawnPose.moveRadiusMeters.toFixed(1)} m.`,
      );
    } catch (err) {
      if (isSplatTargetCurrent(targetProjectId, targetRoomId, targetSha256)) {
        setAlignNotice(`Auto-center failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      if (mountedRef.current && alignReqRef.current === reqId) {
        setAligningSplat(false);
      }
    }
  };

  const handleImportPosesFile = async (file: File | undefined) => {
    if (!file || !onImportPoses) return;
    setImportingPoses(true);
    setAlignNotice(null);
    try {
      await onImportPoses(room.id, file);
    } catch (err) {
      setAlignNotice(`Pose import failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setImportingPoses(false);
    }
  };

  const handleSpawnAtCamera0 = () => {
    const cam0 = room.neural.bakedSplat?.captureEnvelope?.camera0Pose;
    if (!cam0) return;
    onUpdateRoom((r) => {
      const cur = r.neural.bakedSplat;
      if (!cur) return r;
      return {
        ...r,
        neural: {
          ...r.neural,
          bakedSplat: {
            ...cur,
            spawnPose: {
              position: [cam0.position[0], cam0.position[1], cam0.position[2]],
              yawDeg: cam0.yawDeg,
              moveRadiusMeters: cam0.moveRadiusMeters,
            },
          },
        },
      };
    });
    setAlignNotice(
      `Spawn set to Camera 0 (${cam0.position[0].toFixed(2)}, ${cam0.position[1].toFixed(2)}, ${cam0.position[2].toFixed(2)}, yaw ${cam0.yawDeg.toFixed(0)}°).`,
    );
  };

  const handleSpawnAtCentroid = async () => {
    const splat = room.neural.bakedSplat;
    if (!splat || aligningSplat) return;
    const targetProjectId = project.id;
    const targetRoomId = room.id;
    const targetSha256 = splat.sha256;
    const reqId = ++alignReqRef.current;
    setAligningSplat(true);
    setAlignNotice(null);
    try {
      const cacheKey = `${targetProjectId}:${targetRoomId}:${targetSha256}`;
      let cloud = sharedSplatLruCache.get(cacheKey);
      if (!cloud) {
        const bytes = await fetchRoomSplatBytes(targetProjectId, targetRoomId, splat);
        cloud = await decodeSplatOffThread(bytes, splat.format, {
          maxSplats: 262_144,
          minAlpha: 10,
        });
        sharedSplatLruCache.set(cacheKey, cloud);
      }
      if (!isSplatTargetCurrent(targetProjectId, targetRoomId, targetSha256)) return;
      const liveSplat = liveSplatRef.current.splat;
      if (!liveSplat || liveSplat.sha256 !== targetSha256) return;
      const curTransform = normalizeSplatTransform(liveSplat.transform);
      const res = computeAutoCenterAndFloor(
        cloud.positions,
        cloud.colors,
        curTransform.preset,
        curTransform.scale,
      );
      // Map the auto-centered spawn [0, 1.65, 0] back into the current transform space without moving geometry
      const centroidPose = coTransformPoseAndPortals(
        { spawnPose: res.spawnPose },
        res.transform,
        curTransform,
      ).spawnPose!;
      liveSplatRef.current.onUpdateRoom((r) => {
        const cur = r.neural.bakedSplat;
        if (!cur || cur.sha256 !== targetSha256) return r;
        return {
          ...r,
          neural: {
            ...r.neural,
            bakedSplat: {
              ...cur,
              spawnPose: centroidPose,
            },
          },
        };
      });
      setAlignNotice(
        `Spawn set to Room Centroid (${centroidPose.position[0].toFixed(2)}, ${centroidPose.position[1].toFixed(2)}, ${centroidPose.position[2].toFixed(2)}).`,
      );
    } catch (err) {
      if (isSplatTargetCurrent(targetProjectId, targetRoomId, targetSha256)) {
        setAlignNotice(`Room centroid spawn failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      if (mountedRef.current && alignReqRef.current === reqId) {
        setAligningSplat(false);
      }
    }
  };

  const handleComputeWalkGrid = async () => {
    const splat = room.neural.bakedSplat;
    if (!splat || computingWalkGrid) return;
    const targetProjectId = project.id;
    const targetRoomId = room.id;
    const targetSha256 = splat.sha256;
    const reqId = ++walkGridReqRef.current;
    setComputingWalkGrid(true);
    setWalkGridNotice(null);
    setSnappedSpawnPos(null);
    try {
      const cacheKey = `${targetProjectId}:${targetRoomId}:${targetSha256}`;
      let cloud = sharedSplatLruCache.get(cacheKey);
      if (!cloud) {
        const bytes = await fetchRoomSplatBytes(targetProjectId, targetRoomId, splat);
        cloud = await decodeSplatOffThread(bytes, splat.format, {
          maxSplats: 262_144,
          minAlpha: 10,
        });
        sharedSplatLruCache.set(cacheKey, cloud);
      }
      if (!isSplatTargetCurrent(targetProjectId, targetRoomId, targetSha256)) return;
      const liveSplat = liveSplatRef.current.splat;
      if (!liveSplat || liveSplat.sha256 !== targetSha256) return;
      const extracted = extractWalkGrid(cloud, {
        transform: liveSplat.transform,
        cropBox: liveSplat.cropBox,
        spawnPose: liveSplat.spawnPose,
        entryPoses: liveSplat.entryPoses,
        portalAnchors: liveSplat.portalAnchors,
        walkOverrides: liveSplat.walkOverrides,
        captureEnvelope: liveSplat.captureEnvelope,
      });
      liveSplatRef.current.onUpdateRoom((r) => {
        const cur = r.neural.bakedSplat;
        if (!cur || cur.sha256 !== targetSha256) return r;
        return {
          ...r,
          neural: {
            ...r.neural,
            bakedSplat: {
              ...cur,
              walkGrid: extracted.walkGrid,
            },
          },
        };
      });
      setSnappedSpawnPos(extracted.snappedSpawnPos ?? null);
      const areaM2 = (
        extracted.walkGrid.reachableCellCount *
        extracted.walkGrid.cellSizeMeters *
        extracted.walkGrid.cellSizeMeters
      ).toFixed(1);
      setWalkGridNotice(
        `Extracted ${areaM2} m² walkable floor (${extracted.walkGrid.width}×${extracted.walkGrid.height}) from ${extracted.survivingSplatCount.toLocaleString()} surfels.`,
      );
    } catch (err) {
      if (isSplatTargetCurrent(targetProjectId, targetRoomId, targetSha256)) {
        setWalkGridNotice(`WalkGrid failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      if (mountedRef.current && walkGridReqRef.current === reqId) {
        setComputingWalkGrid(false);
      }
    }
  };

  const neighborRooms = useMemo(() => {
    const ids = new Set<string>();
    for (const ex of project.exits) {
      if (ex.toRoomId === room.id) ids.add(ex.fromRoomId);
      if (ex.bidirectional && ex.fromRoomId === room.id) ids.add(ex.toRoomId);
    }
    return project.rooms.filter((r) => r.id !== room.id && ids.has(r.id));
  }, [project.exits, project.rooms, room.id]);

  const effectiveEntryFromId =
    selectedEntryFromId && project.rooms.some((r) => r.id === selectedEntryFromId && r.id !== room.id)
      ? selectedEntryFromId
      : neighborRooms[0]?.id ?? project.rooms.find((r) => r.id !== room.id)?.id ?? '';

  const defaultVisualKey = getAuthoredDefaultVisualKey(room);
  const currentVisualKey = activeRoomVisualKey ?? defaultVisualKey;
  const targetVariantKey = customVariantKey.trim() || currentVisualKey;
  const resolvedAnchor = resolveRoomAnchor(room, {
    fromRoomId,
    roomVisualKey: currentVisualKey,
    presentEntityIds,
  });

  return (
    <>
      {anchorError && (
        <div className="lint-item error" role="alert" style={{ marginBottom: 8 }}>
          {anchorError}
        </div>
      )}
      <div className="subcard">
        <div className="subcard-header">
          <span>Active Resolution Precedence</span>
          <span className={`pill ${resolvedAnchor.anchor ? 'emerald' : 'warn'}`}>
            {resolvedAnchor.tier}
          </span>
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 6 }}>
          4-tier order: <code>variant[from@key]</code> → <code>variant[key]</code> →{' '}
          <code>entry[from]</code> → empty-room <code>architectural</code> → <code>canonical</code>.
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <span className="pill sky" title="Local visible room state signature">
            key: {currentVisualKey}
          </span>
          {fromRoomId && <span className="pill">from: {fromRoomId}</span>}
          <span className="pill">slot: {resolvedAnchor.slotKey}</span>
        </div>
      </div>

      <div className="subcard">
        <div className="subcard-header">
          <span>Canonical Room Anchor (Default Base)</span>
          {room.neural.canonicalAnchor && (
            <button
              className="danger sm"
              onClick={() => void handleDeleteAnchorClick('canonical')}
            >
              Remove
            </button>
          )}
        </div>
        {room.neural.canonicalAnchor ? (
          <>
            <img
              className="anchor-preview"
              src={anchorImageUrl(project.id, room.neural.canonicalAnchor) ?? ''}
              alt={`${room.name} canonical anchor`}
            />
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
              <span className="pill emerald">
                {room.neural.canonicalAnchor.byteLength.toLocaleString()} /{' '}
                {ANCHOR_MAX_BYTES.toLocaleString()} B
              </span>
              <span className="pill">1280×720 JPEG</span>
              <span className="pill">{room.neural.canonicalAnchor.provenance.kind}</span>
              {(() => {
                const lic = getLicensePillInfo(room.neural.canonicalAnchor.provenance);
                return <span className={lic.className}>{lic.label}</span>;
              })()}
              {room.neural.canonicalAnchor.provenance.synthIdWatermarked && (
                <span className="pill sky">SynthID</span>
              )}
            </div>
          </>
        ) : (
          <div style={{ color: 'var(--text-muted)', fontSize: 12, marginBottom: 8 }}>
            No canonical anchor pinned yet. Upload any PNG/JPEG/WebP below or click “📌 Pin Frame” on the stage — sharp auto-crops to 1280×720 and compresses ≤44,000 B.
          </div>
        )}

        <input
          ref={canonicalInputRef}
          type="file"
          accept="image/*"
          aria-label="Upload canonical room anchor image"
          tabIndex={-1}
          style={{ display: 'none' }}
          onChange={(e) => {
            void handleFileSelected('canonical', e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          className="dropzone"
          disabled={uploadingSlot !== null}
          aria-busy={uploadingSlot === 'canonical'}
          onClick={() => canonicalInputRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (uploadingSlotRef.current !== null) return;
            void handleFileSelected('canonical', e.dataTransfer.files[0]);
          }}
        >
          {uploadingSlot === 'canonical'
            ? 'Compressing via sharp (≤44,000 B)…'
            : 'Drop 16:9 concept image or click to upload (Canonical Anchor)'}
        </button>
      </div>

      <div className="subcard">
        <div className="subcard-header">
          <span>Architectural Base Plate ($0 Zero-Ghost Fallback)</span>
          {room.neural.architecturalAnchor && (
            <button
              type="button"
              className="danger sm"
              onClick={() => void handleDeleteAnchorClick('architectural')}
            >
              Remove
            </button>
          )}
        </div>
        <div style={{ color: 'var(--text-secondary)', fontSize: 11.5, marginBottom: 8 }}>
          Unpopulated room plate. Automatically activates at $0 during Play Mode when all occupants leave or fall, preventing phantom NPC ghosts from canonical anchors.
        </div>
        {room.neural.architecturalAnchor && (
          <>
            <img
              className="anchor-preview"
              src={anchorImageUrl(project.id, room.neural.architecturalAnchor) ?? ''}
              alt={`${room.name} architectural base plate`}
            />
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
              <span className="pill emerald">
                {room.neural.architecturalAnchor.byteLength.toLocaleString()} /{' '}
                {ANCHOR_MAX_BYTES.toLocaleString()} B
              </span>
              <span className="pill">Empty Plate</span>
              {(() => {
                const lic = getLicensePillInfo(room.neural.architecturalAnchor.provenance);
                return <span className={lic.className}>{lic.label}</span>;
              })()}
            </div>
          </>
        )}
        <input
          ref={archInputRef}
          type="file"
          accept="image/*"
          aria-label="Upload architectural base plate anchor image"
          tabIndex={-1}
          style={{ display: 'none' }}
          onChange={(e) => {
            void handleFileSelected('architectural', e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          className="dropzone"
          disabled={uploadingSlot !== null}
          aria-busy={uploadingSlot === 'architectural'}
          onClick={() => archInputRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (uploadingSlotRef.current !== null) return;
            void handleFileSelected('architectural', e.dataTransfer.files[0]);
          }}
        >
          {uploadingSlot === 'architectural'
            ? 'Compressing via sharp (≤44,000 B)…'
            : 'Drop or click to upload Empty Architectural Base Plate'}
        </button>
      </div>

      <div className="subcard">
        <div className="subcard-header">
          <span>Directional Entry Anchors ({Object.keys(room.neural.entryAnchors ?? {}).length})</span>
          <span className="pill">Tier 3</span>
        </div>
        <div style={{ color: 'var(--text-secondary)', fontSize: 11.5, marginBottom: 8 }}>
          Match the exact doorway sightline when stepping in from a specific adjacent room.
        </div>
        {Object.entries(room.neural.entryAnchors ?? {}).map(([srcRoomId, ref]) => {
          const srcName = project.rooms.find((r) => r.id === srcRoomId)?.name ?? srcRoomId;
          return (
            <div key={srcRoomId} className="anchor-mini-row">
              <img
                className="anchor-thumb"
                src={anchorImageUrl(project.id, ref) ?? ''}
                alt={`Entry from ${srcName}`}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 11.5 }}>From {srcName}</div>
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                  entry:{srcRoomId} · {(ref.byteLength / 1024).toFixed(1)} KB
                </div>
              </div>
              <button
                type="button"
                className="danger sm"
                aria-label={`Remove directional entry anchor from ${srcName}`}
                onClick={() => void handleDeleteAnchorClick(`entry:${srcRoomId}`)}
              >
                ✕
              </button>
            </div>
          );
        })}
        {effectiveEntryFromId ? (
          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <select
              value={effectiveEntryFromId}
              onChange={(e) => setSelectedEntryFromId(e.target.value)}
              aria-label="Entry Source Room"
            >
              {project.rooms
                .filter((r) => r.id !== room.id)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    From: {r.name}
                  </option>
                ))}
            </select>
            <input
              ref={entryInputRef}
              type="file"
              accept="image/*"
              aria-label="Upload directional entry anchor image"
              tabIndex={-1}
              style={{ display: 'none' }}
              onChange={(e) => {
                if (effectiveEntryFromId) {
                  void handleFileSelected(`entry:${effectiveEntryFromId}`, e.target.files?.[0]);
                }
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="sm"
              style={{ whiteSpace: 'nowrap' }}
              disabled={uploadingSlot !== null}
              aria-busy={uploadingSlot === `entry:${effectiveEntryFromId}`}
              onClick={() => entryInputRef.current?.click()}
            >
              {uploadingSlot === `entry:${effectiveEntryFromId}` ? 'Uploading…' : '+ Upload Entry'}
            </button>
          </div>
        ) : (
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            Add a second room to bind directional entry plates.
          </div>
        )}
      </div>

      <div className="subcard">
        <div className="subcard-header">
          <span>State Variant Anchors ({Object.keys(room.neural.variantAnchors ?? {}).length})</span>
          <span className="pill accent">Tier 1–2</span>
        </div>
        <div style={{ color: 'var(--text-secondary)', fontSize: 11.5, marginBottom: 8 }}>
          Keyed by local visible state (<code>occ:...|tod:...</code> or{' '}
          <code>fromRoom@occ:...|tod:...</code>), overriding base anchors when NPCs arrive, depart, or lighting changes.
        </div>
        {Object.entries(room.neural.variantAnchors ?? {}).map(([vKey, ref]) => (
          <div key={vKey} className="anchor-mini-row">
            <img
              className="anchor-thumb"
              src={anchorImageUrl(project.id, ref) ?? ''}
              alt={`Variant ${vKey}`}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontWeight: 600,
                  fontSize: 11,
                  fontFamily: 'var(--font-mono)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                title={vKey}
              >
                {vKey}
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                {(ref.byteLength / 1024).toFixed(1)} KB · {ref.provenance.kind}
              </div>
            </div>
            <button
              type="button"
              className="danger sm"
              aria-label={`Remove state variant anchor ${vKey}`}
              onClick={() => void handleDeleteAnchorClick(`variant:${vKey}`)}
            >
              ✕
            </button>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
          <input
            type="text"
            value={customVariantKey}
            placeholder={currentVisualKey}
            onChange={(e) => setCustomVariantKey(e.target.value)}
            aria-label="Room Visual Variant Key"
          />
          <input
            ref={variantInputRef}
            type="file"
            accept="image/*"
            aria-label="Upload state variant anchor image"
            tabIndex={-1}
            style={{ display: 'none' }}
            onChange={(e) => {
              void handleFileSelected(`variant:${targetVariantKey}`, e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="sm"
            style={{ whiteSpace: 'nowrap' }}
            disabled={uploadingSlot !== null}
            aria-busy={uploadingSlot === `variant:${targetVariantKey}`}
            onClick={() => variantInputRef.current?.click()}
          >
            {uploadingSlot === `variant:${targetVariantKey}` ? 'Uploading…' : '+ Upload Variant'}
          </button>
        </div>
      </div>

      <div className="subcard">
        <div className="subcard-header">
          <span>Baked 3D Splat (.spz / .ply · WebGL2 3DGS)</span>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {room.neural.bakedSplat ? (
              <>
                <span className="pill emerald">.{room.neural.bakedSplat.format} Ready</span>
                <button
                  type="button"
                  className="danger sm"
                  disabled={uploadingSplat}
                  onClick={() => void handleDeleteSplatClick()}
                >
                  Remove
                </button>
              </>
            ) : (
              <span className="pill">Not Baked Yet</span>
            )}
          </div>
        </div>
        {room.neural.bakedSplat ? (
          <>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
              <span className="pill sky">
                {room.neural.bakedSplat.byteLength >= 1024 * 1024
                  ? `${(room.neural.bakedSplat.byteLength / (1024 * 1024)).toFixed(2)} MB`
                  : `${(room.neural.bakedSplat.byteLength / 1024).toFixed(1)} KB`}
              </span>
              {room.neural.bakedSplat.gaussianCount && (
                <span className="pill">
                  {room.neural.bakedSplat.gaussianCount >= 1000
                    ? `${(room.neural.bakedSplat.gaussianCount / 1000).toFixed(1)}k gaussians`
                    : `${room.neural.bakedSplat.gaussianCount} gaussians`}
                </span>
              )}
              <span className="pill">{room.neural.bakedSplat.provenance.generatorId}</span>
              {(() => {
                const lic = getLicensePillInfo(room.neural.bakedSplat.provenance);
                return <span className={lic.className}>{lic.label}</span>;
              })()}
            </div>
            {room.neural.bakedSplat.entryPoses &&
              Object.keys(room.neural.bakedSplat.entryPoses).length > 0 && (
                <div className="field-group" style={{ marginBottom: 8 }}>
                  <div className="field-label">
                    Directional Entry Poses ({Object.keys(room.neural.bakedSplat.entryPoses).length})
                  </div>
                  {Object.entries(room.neural.bakedSplat.entryPoses).map(([srcId, pose]) => (
                    <div
                      key={srcId}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        fontSize: 11,
                        padding: '3px 6px',
                        marginBottom: 4,
                        borderRadius: 4,
                        background: 'rgba(255,255,255,0.04)',
                      }}
                    >
                      <span>
                        ← <code>{srcId}</code> · ({pose.position[0].toFixed(1)},{' '}
                        {pose.position[1].toFixed(1)}, {pose.position[2].toFixed(1)}) ·{' '}
                        {pose.yawDeg.toFixed(0)}°
                      </span>
                      <button
                        type="button"
                        className="ghost sm"
                        aria-label={`Remove directional entry pose from ${srcId}`}
                        onClick={() =>
                          onUpdateRoom((r) => {
                            if (!r.neural.bakedSplat?.entryPoses) return r;
                            const nextPoses = { ...r.neural.bakedSplat.entryPoses };
                            delete nextPoses[srcId];
                            return {
                              ...r,
                              neural: {
                                ...r.neural,
                                bakedSplat: {
                                  ...r.neural.bakedSplat,
                                  entryPoses:
                                    Object.keys(nextPoses).length > 0 ? nextPoses : undefined,
                                },
                              },
                            };
                          })
                        }
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
            <div className="field-group" style={{ marginBottom: 8 }}>
              <div className="field-label">
                <label htmlFor="splat-clamp-radius">Spawn Clamp Radius</label>
                <span>{(room.neural.bakedSplat.spawnPose?.moveRadiusMeters ?? 3.5).toFixed(1)} m</span>
              </div>
              <input
                id="splat-clamp-radius"
                type="range"
                min={0.5}
                max={15}
                step={0.5}
                value={room.neural.bakedSplat.spawnPose?.moveRadiusMeters ?? 3.5}
                onChange={(e) => {
                  const rad = Number(e.target.value);
                  onUpdateRoom((r) => {
                    if (!r.neural.bakedSplat) return r;
                    const prevPose = r.neural.bakedSplat.spawnPose ?? {
                      position: [0, 1.65, 3.2] as [number, number, number],
                      yawDeg: 0,
                      moveRadiusMeters: 3.5,
                    };
                    return {
                      ...r,
                      neural: {
                        ...r.neural,
                        bakedSplat: {
                          ...r.neural.bakedSplat,
                          spawnPose: { ...prevPose, moveRadiusMeters: rad },
                        },
                      },
                    };
                  });
                }}
              />
            </div>

            {/* PR 5A / 6A / 7B: Extracted Non-Destructive SplatTransform, Atmosphere & CropBox Panel */}
            <SplatTransformPanel
              room={room}
              aligningSplat={aligningSplat}
              uploadingSplat={uploadingSplat}
              importingPoses={importingPoses}
              lockPosesToGeometry={lockPosesToGeometry}
              alignNotice={alignNotice}
              onToggleLockPoses={setLockPosesToGeometry}
              onUpdateTransform={applySplatTransformUpdate}
              onPatchRoom={onUpdateRoom}
              onAutoCenterAndFloor={() => void handleAutoCenterAndFloor()}
              onImportPosesFile={
                onImportPoses ? (file) => void handleImportPosesFile(file) : undefined
              }
              onSpawnAtCamera0={handleSpawnAtCamera0}
              onSpawnAtCentroid={() => void handleSpawnAtCentroid()}
              onResetNotice={setAlignNotice}
            />

            {/* PR 5B / 6A: Extracted In-World 3D Doorway Portals + Flag Locks Panel */}
            <PortalAuthoringPanel
              room={room}
              rooms={project.rooms}
              roomExits={roomExits}
              focusedExitId={focusedExitId}
              focusNonce={focusNonce}
              getCurrentSplatPose={getCurrentSplatPose}
              onPatchRoom={onUpdateRoom}
              onPatchExit={onUpdateExit}
            />

            {/* PR 7A: 10 cm 2.5D WalkGrid Bounds, Overrides & .collision.glb Panel */}
            <WalkGridPanel
              room={room}
              roomExits={roomExits}
              computingWalkGrid={computingWalkGrid}
              walkGridNotice={walkGridNotice}
              snappedSpawnPos={snappedSpawnPos}
              getCurrentSplatPose={getCurrentSplatPose}
              onComputeWalkGrid={() => void handleComputeWalkGrid()}
              onPatchRoom={onUpdateRoom}
            />

            {room.neural.canonicalAnchor &&
              room.neural.bakedSplat.provenance.sourceAnchorSha256 &&
              room.neural.bakedSplat.provenance.sourceAnchorSha256 !==
                room.neural.canonicalAnchor.sha256 && (
                <div className="lint-item warning">
                  <strong>Anchor Updated:</strong> Re-bake 3DGS splat to match the new
                  canonical anchor.
                </div>
              )}
          </>
        ) : (
          <div style={{ color: 'var(--text-secondary)', fontSize: 11.5, marginBottom: 8 }}>
            Upload a baked <code>.spz</code> or <code>.ply</code> Gaussian Splat (up to 256 MiB raw <code>.ply</code> auto-compacted to SH0 <code>.spz</code> v3) or load the built-in synthetic chapel sample to walk this room at 60–120 FPS in WebGL2 at $0/s.
          </div>
        )}
        <input
          ref={splatInputRef}
          type="file"
          accept=".ply,.spz"
          aria-label="Upload baked .spz or .ply 3DGS splat file"
          tabIndex={-1}
          style={{ display: 'none' }}
          onChange={(e) => {
            void handleSplatFileSelected(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <CharacterAuthoringPanel
          project={project}
          room={room}
          focusedOccupantId={focusedOccupantId}
          focusNonce={focusNonce}
          getCurrentSplatPose={getCurrentSplatPose}
          onPatchRoom={onUpdateRoom}
          onAddOccupant={onAddOccupant}
          onUploadOccupantSprite={onUploadOccupantSprite}
        />
        <HotspotAuthoringPanel
          project={project}
          room={room}
          focusedInteractableId={focusedInteractableId}
          focusNonce={focusNonce}
          getCurrentSplatPose={getCurrentSplatPose}
          onPatchRoom={onUpdateRoom}
          onAddInteractable={onAddInteractable}
          onUploadHotspotSprite={onUploadHotspotSprite}
        />
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="sm"
            disabled={uploadingSplat}
            onClick={() => splatInputRef.current?.click()}
          >
            {uploadingSplat ? 'Uploading…' : '⬆ Upload .spz / .ply'}
          </button>
          <button
            type="button"
            className="emerald sm"
            disabled={uploadingSplat}
            onClick={() => void handleLoadSampleSplat()}
            title="Generate deterministic 3DGS chapel room (.ply) and upload through /api/projects/:id/rooms/:roomId/splat"
          >
            {uploadingSplat ? 'Loading…' : '✨ Load Sample 3DGS (.ply)'}
          </button>
        </div>
      </div>
    </>
  );
};
