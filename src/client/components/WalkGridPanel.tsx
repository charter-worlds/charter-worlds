// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/WalkGridPanel.tsx
// Prop-driven 2D Top-Down WalkGrid Preview, Blocker/Bridge Overrides, and .collision.glb Export panel.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { buildRoomCollisionGlb } from '../../shared/glb-writer.js';
import type { ExitEdge, RoomNode, WalkGridOverride } from '../../shared/schema.js';
import {
  DEFAULT_SPLAT_SPAWN_POSE,
  computePortalAheadPosition,
  type SplatSpawnPose,
} from '../../shared/splat-math.js';
import { computeWalkGridTransformHash } from '../../shared/walk-grid.js';
import { WALK_CELL_BLOCKED, decodeWalkGrid } from '../../shared/walk-grid-runtime.js';

export interface WalkGridPanelProps {
  room: RoomNode;
  roomExits: readonly ExitEdge[];
  computingWalkGrid: boolean;
  walkGridNotice: string | null;
  snappedSpawnPos: [number, number, number] | null;
  getCurrentSplatPose?: () => SplatSpawnPose | null;
  onComputeWalkGrid: () => void;
  onPatchRoom: (updater: (room: RoomNode) => RoomNode) => void;
}

export const WalkGridPanel: React.FC<WalkGridPanelProps> = ({
  room,
  roomExits,
  computingWalkGrid,
  walkGridNotice,
  snappedSpawnPos,
  getCurrentSplatPose,
  onComputeWalkGrid,
  onPatchRoom,
}) => {
  const splat = room.neural.bakedSplat;
  const walkGrid = splat?.walkGrid;
  const overrides = splat?.walkOverrides ?? [];
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [ovKind, setOvKind] = useState<'blocker' | 'bridge'>('blocker');
  const [ovMinX, setOvMinX] = useState('-0.5');
  const [ovMaxX, setOvMaxX] = useState('0.5');
  const [ovMinZ, setOvMinZ] = useState('-1.5');
  const [ovMaxZ, setOvMaxZ] = useState('-0.5');
  const [ovFloorY, setOvFloorY] = useState('0');
  const [ovLabel, setOvLabel] = useState('');

  const decoded = useMemo(() => {
    if (!walkGrid) return null;
    try {
      return decodeWalkGrid(walkGrid);
    } catch {
      return null;
    }
  }, [walkGrid]);

  const currentTransformHash = useMemo(
    () =>
      splat
        ? computeWalkGridTransformHash(splat.transform, splat.cropBox, splat.captureEnvelope)
        : '',
    [splat],
  );
  const isStale = Boolean(walkGrid && walkGrid.sourceTransformHash !== currentTransformHash);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !decoded) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cw = canvas.width;
    const ch = canvas.height;
    ctx.fillStyle = '#0b1019';
    ctx.fillRect(0, 0, cw, ch);

    const pad = 12;
    const scaleX = (cw - pad * 2) / (decoded.width * decoded.cellSizeMeters);
    const scaleZ = (ch - pad * 2) / (decoded.height * decoded.cellSizeMeters);
    const pxPerM = Math.min(scaleX, scaleZ);
    const drawW = decoded.width * decoded.cellSizeMeters * pxPerM;
    const drawH = decoded.height * decoded.cellSizeMeters * pxPerM;
    const offX = (cw - drawW) * 0.5;
    const offZ = (ch - drawH) * 0.5;

    const toPxX = (wx: number) => offX + (wx - decoded.originX) * pxPerM;
    const toPxZ = (wz: number) => offZ + (wz - decoded.originZ) * pxPerM;

    // Height normalization for elevation shading
    let minV = WALK_CELL_BLOCKED;
    let maxV = 0;
    for (let i = 0; i < decoded.cells.length; i++) {
      const v = decoded.cells[i]!;
      if (v === WALK_CELL_BLOCKED) continue;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const vRange = Math.max(1, maxV - minV);
    const cellPx = Math.max(1, decoded.cellSizeMeters * pxPerM);

    // Draw walkable vs blocked cells
    for (let gz = 0; gz < decoded.height; gz++) {
      const row = gz * decoded.width;
      const py = offZ + gz * decoded.cellSizeMeters * pxPerM;
      for (let gx = 0; gx < decoded.width; gx++) {
        const v = decoded.cells[row + gx]!;
        if (v === WALK_CELL_BLOCKED) continue;
        const t = (v - minV) / vRange;
        const r = Math.round(24 + t * 38);
        const g = Math.round(118 + t * 88);
        const b = Math.round(108 + t * 76);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(offX + gx * decoded.cellSizeMeters * pxPerM, py, Math.ceil(cellPx), Math.ceil(cellPx));
      }
    }

    // Draw Blocker Box / Walk Bridge overrides
    ctx.lineWidth = 1.5;
    for (const ov of overrides) {
      const x0 = toPxX(ov.minX);
      const z0 = toPxZ(ov.minZ);
      const rw = (ov.maxX - ov.minX) * pxPerM;
      const rh = (ov.maxZ - ov.minZ) * pxPerM;
      ctx.fillStyle = ov.kind === 'blocker' ? 'rgba(239,68,68,0.28)' : 'rgba(245,158,11,0.28)';
      ctx.strokeStyle = ov.kind === 'blocker' ? '#f87171' : '#fbbf24';
      ctx.fillRect(x0, z0, rw, rh);
      ctx.strokeRect(x0, z0, rw, rh);
    }

    // Draw 3D portals (emerald diamonds)
    for (const anchor of Object.values(splat?.portalAnchors ?? {})) {
      const px = toPxX(anchor.position[0]);
      const pz = toPxZ(anchor.position[2]);
      ctx.fillStyle = '#34d399';
      ctx.beginPath();
      ctx.moveTo(px, pz - 5);
      ctx.lineTo(px + 5, pz);
      ctx.lineTo(px, pz + 5);
      ctx.lineTo(px - 5, pz);
      ctx.closePath();
      ctx.fill();
    }

    // Draw 3D hotspots (amber dots)
    for (const pin of Object.values(splat?.hotspotAnchors ?? {})) {
      const px = toPxX(pin.position[0]);
      const pz = toPxZ(pin.position[2]);
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(px, pz, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw Spawn pose (sky circle)
    const spawn = splat?.spawnPose ?? DEFAULT_SPLAT_SPAWN_POSE;
    ctx.fillStyle = '#38bdf8';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(toPxX(spawn.position[0]), toPxZ(spawn.position[2]), 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }, [decoded, overrides, splat]);

  if (!splat) return null;

  const updateOverrides = (next: WalkGridOverride[]) => {
    onPatchRoom((r) => {
      if (!r.neural.bakedSplat) return r;
      return {
        ...r,
        neural: {
          ...r.neural,
          bakedSplat: {
            ...r.neural.bakedSplat,
            walkOverrides: next.length > 0 ? next : undefined,
          },
        },
      };
    });
  };

  const handlePrefillAhead = () => {
    const pose = getCurrentSplatPose?.() ?? splat.spawnPose ?? DEFAULT_SPLAT_SPAWN_POSE;
    const ahead = computePortalAheadPosition(pose, 1.5, pose.moveRadiusMeters);
    setOvMinX((ahead[0] - 0.5).toFixed(2));
    setOvMaxX((ahead[0] + 0.5).toFixed(2));
    setOvMinZ((ahead[2] - 0.5).toFixed(2));
    setOvMaxZ((ahead[2] + 0.5).toFixed(2));
    setOvFloorY((ahead[1] - 1.65).toFixed(2));
  };

  const handleAddOverride = () => {
    const minX = Number(ovMinX);
    const maxX = Number(ovMaxX);
    const minZ = Number(ovMinZ);
    const maxZ = Number(ovMaxZ);
    if (
      !Number.isFinite(minX) ||
      !Number.isFinite(maxX) ||
      !Number.isFinite(minZ) ||
      !Number.isFinite(maxZ) ||
      maxX <= minX ||
      maxZ <= minZ
    ) {
      return;
    }
    const floorYNum = Number(ovFloorY);
    const item: WalkGridOverride = {
      id: `ov-${Date.now().toString(36)}-${overrides.length + 1}`,
      kind: ovKind,
      minX,
      maxX,
      minZ,
      maxZ,
      ...(ovKind === 'bridge' && Number.isFinite(floorYNum) ? { floorY: floorYNum } : {}),
      ...(ovLabel.trim() ? { label: ovLabel.trim().slice(0, 80) } : {}),
    };
    updateOverrides([...overrides.slice(0, 63), item]);
    setOvLabel('');
  };

  const handleSnapSpawnToClearFloor = () => {
    if (!snappedSpawnPos) return;
    onPatchRoom((r) => {
      const cur = r.neural.bakedSplat;
      if (!cur) return r;
      const basePose = cur.spawnPose ?? DEFAULT_SPLAT_SPAWN_POSE;
      return {
        ...r,
        neural: {
          ...r.neural,
          bakedSplat: {
            ...cur,
            spawnPose: {
              ...basePose,
              position: [snappedSpawnPos[0], snappedSpawnPos[1], snappedSpawnPos[2]],
            },
            walkGrid: cur.walkGrid
              ? { ...cur.walkGrid, spawnSnappedFrom: undefined }
              : undefined,
          },
        },
      };
    });
  };

  const handleDownloadCollisionGlb = () => {
    if (!walkGrid || !decoded) return;
    const glbBytes = buildRoomCollisionGlb(room, walkGrid, decoded, { roomExits });
    const blob = new Blob([glbBytes.buffer as ArrayBuffer], { type: 'model/gltf-binary' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${room.id}.collision.glb`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const walkableAreaM2 = walkGrid
    ? (walkGrid.reachableCellCount * walkGrid.cellSizeMeters * walkGrid.cellSizeMeters).toFixed(1)
    : '0.0';

  return (
    <div
      style={{
        padding: 8,
        marginBottom: 8,
        borderRadius: 6,
        border: '1px solid var(--border)',
        background: 'rgba(255, 255, 255, 0.02)',
      }}
    >
      <div className="subcard-header" style={{ marginBottom: 6 }}>
        <span>Walkable Bounds (10 cm 2.5D WalkGrid)</span>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            className="emerald sm"
            disabled={computingWalkGrid}
            onClick={onComputeWalkGrid}
          >
            {computingWalkGrid ? 'Computing…' : 'Compute Walkable Bounds'}
          </button>
          {walkGrid && decoded && (
            <button
              type="button"
              className="sm"
              onClick={handleDownloadCollisionGlb}
              title="Download binary glTF 2.0 room.collision.glb for Godot, Unity, UE5, or Blender"
            >
              Download .collision.glb
            </button>
          )}
        </div>
      </div>

      {walkGridNotice && (
        <div
          role="status"
          aria-live="polite"
          style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 6 }}
        >
          {walkGridNotice}
        </div>
      )}

      {isStale && (
        <div className="lint-item warning" style={{ marginBottom: 6 }}>
          <strong>Transform / Crop Changed:</strong> Click “Compute Walkable Bounds” to refresh
          WalkGrid collision for the updated <code>SplatTransform</code> or AABB crop box.
        </div>
      )}

      {walkGrid?.warnings && walkGrid.warnings.length > 0 && (
        <div className="lint-item warning" style={{ marginBottom: 6 }}>
          {walkGrid.warnings.map((w, idx) => (
            <div key={idx}>{w}</div>
          ))}
          {snappedSpawnPos && (
            <button
              type="button"
              className="sm"
              style={{ marginTop: 6 }}
              onClick={handleSnapSpawnToClearFloor}
            >
              Snap Spawn to Clear Floor
            </button>
          )}
        </div>
      )}

      {walkGrid && decoded ? (
        <div style={{ marginBottom: 8 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
            <span className="pill emerald">{walkableAreaM2} m² walkable</span>
            <span className="pill">
              {walkGrid.width}×{walkGrid.height} @ {(walkGrid.cellSizeMeters * 100).toFixed(0)} cm
            </span>
            <span className="pill sky">{walkGrid.rleBase64.length} B inline RLE</span>
          </div>
          <canvas
            ref={canvasRef}
            width={280}
            height={190}
            role="img"
            aria-label={`Top-down 2D walkable floor map for ${room.name}: ${walkableAreaM2} square meters reachable`}
            style={{
              width: '100%',
              height: 'auto',
              borderRadius: 5,
              border: '1px solid var(--border)',
              display: 'block',
            }}
          />
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 5, fontSize: 10.5 }}>
            <span className="pill">Teal: Floor</span>
            <span className="pill sky">Blue: Spawn</span>
            <span className="pill emerald">Green: Portal</span>
            <span className="pill warn">Amber: Hotspot/Bridge</span>
          </div>
        </div>
      ) : (
        <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 8 }}>
          No WalkGrid computed yet. Click “Compute Walkable Bounds” to extract wall/step collision
          and export <code>room.collision.glb</code>.
        </div>
      )}

      <div
        style={{
          padding: 6,
          borderRadius: 5,
          border: '1px solid var(--border)',
          background: 'rgba(11, 15, 22, 0.45)',
        }}
      >
        <div className="subcard-header" style={{ marginBottom: 6 }}>
          <span>2D Overrides ({overrides.length})</span>
          <button type="button" className="sm" onClick={handlePrefillAhead}>
            Prefill Ahead
          </button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5, marginBottom: 5 }}>
          <div>
            <label className="field-label" htmlFor={`wg-ov-kind-${room.id}`}>
              Override Kind
            </label>
            <select
              id={`wg-ov-kind-${room.id}`}
              value={ovKind}
              onChange={(e) => setOvKind(e.target.value === 'bridge' ? 'bridge' : 'blocker')}
            >
              <option value="blocker">Blocker Box (Glass / Hazard)</option>
              <option value="bridge">Walk Bridge (Threshold / Ramp)</option>
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor={`wg-ov-label-${room.id}`}>
              Label (optional)
            </label>
            <input
              id={`wg-ov-label-${room.id}`}
              type="text"
              placeholder="e.g. Glass door"
              value={ovLabel}
              onChange={(e) => setOvLabel(e.target.value)}
            />
          </div>
        </div>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: ovKind === 'bridge' ? 'repeat(5, 1fr)' : 'repeat(4, 1fr)',
            gap: 4,
            marginBottom: 6,
          }}
        >
          <div>
            <label className="field-label" htmlFor={`wg-minx-${room.id}`}>
              Min X
            </label>
            <input
              id={`wg-minx-${room.id}`}
              type="number"
              step="0.1"
              value={ovMinX}
              onChange={(e) => setOvMinX(e.target.value)}
            />
          </div>
          <div>
            <label className="field-label" htmlFor={`wg-maxx-${room.id}`}>
              Max X
            </label>
            <input
              id={`wg-maxx-${room.id}`}
              type="number"
              step="0.1"
              value={ovMaxX}
              onChange={(e) => setOvMaxX(e.target.value)}
            />
          </div>
          <div>
            <label className="field-label" htmlFor={`wg-minz-${room.id}`}>
              Min Z
            </label>
            <input
              id={`wg-minz-${room.id}`}
              type="number"
              step="0.1"
              value={ovMinZ}
              onChange={(e) => setOvMinZ(e.target.value)}
            />
          </div>
          <div>
            <label className="field-label" htmlFor={`wg-maxz-${room.id}`}>
              Max Z
            </label>
            <input
              id={`wg-maxz-${room.id}`}
              type="number"
              step="0.1"
              value={ovMaxZ}
              onChange={(e) => setOvMaxZ(e.target.value)}
            />
          </div>
          {ovKind === 'bridge' && (
            <div>
              <label className="field-label" htmlFor={`wg-fy-${room.id}`}>
                Floor Y
              </label>
              <input
                id={`wg-fy-${room.id}`}
                type="number"
                step="0.05"
                value={ovFloorY}
                onChange={(e) => setOvFloorY(e.target.value)}
              />
            </div>
          )}
        </div>
        <button type="button" className="sm" onClick={handleAddOverride}>
          + Add {ovKind === 'blocker' ? 'Blocker Box' : 'Walk Bridge'}
        </button>

        {overrides.length > 0 && (
          <div style={{ marginTop: 6 }}>
            {overrides.map((ov) => (
              <div
                key={ov.id}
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
                  <strong>{ov.kind === 'blocker' ? 'Blocker' : 'Bridge'}</strong>
                  {ov.label ? ` (${ov.label})` : ''} · X[{ov.minX.toFixed(1)},{ov.maxX.toFixed(1)}]
                  Z[{ov.minZ.toFixed(1)},{ov.maxZ.toFixed(1)}]
                </span>
                <button
                  type="button"
                  className="ghost sm"
                  aria-label={`Remove walk override ${ov.label ?? ov.id}`}
                  onClick={() => updateOverrides(overrides.filter((x) => x.id !== ov.id))}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
