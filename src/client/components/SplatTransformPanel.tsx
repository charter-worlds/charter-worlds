// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/SplatTransformPanel.tsx
// Strictly prop-driven non-destructive 3DGS SplatTransform & Auto-Center/Floor authoring sub-panel.

import React from 'react';
import type { RoomNode } from '../../shared/schema.js';
import {
  normalizeSplatTransform,
  type SplatBasisPreset,
  type SplatTransform,
} from '../../shared/splat-math.js';

export interface SplatTransformPanelProps {
  room: RoomNode;
  aligningSplat: boolean;
  uploadingSplat: boolean;
  lockPosesToGeometry: boolean;
  alignNotice: string | null;
  onToggleLockPoses: (locked: boolean) => void;
  onUpdateTransform: (updater: (current: SplatTransform) => SplatTransform | undefined) => void;
  onAutoCenterAndFloor: () => void;
  onResetNotice: (msg: string) => void;
}

export const SplatTransformPanel: React.FC<SplatTransformPanelProps> = ({
  room,
  aligningSplat,
  uploadingSplat,
  lockPosesToGeometry,
  alignNotice,
  onToggleLockPoses,
  onUpdateTransform,
  onAutoCenterAndFloor,
  onResetNotice,
}) => {
  const bakedSplat = room.neural.bakedSplat;
  if (!bakedSplat) return null;

  const activeTransform = normalizeSplatTransform(bakedSplat.transform);
  const showPlyHint =
    bakedSplat.format === 'ply' &&
    bakedSplat.provenance.generatorId === 'manual-upload' &&
    !bakedSplat.transform;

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
        <span>Transform &amp; Alignment (Non-Destructive)</span>
      </div>
      <div className="field-group" style={{ marginBottom: 8 }}>
        <label className="field-label" htmlFor="splat-basis-preset">
          Coordinate System Preset
        </label>
        <select
          id="splat-basis-preset"
          value={activeTransform.preset}
          onChange={(e) => {
            const preset = e.target.value as SplatBasisPreset;
            onUpdateTransform((cur) => ({ ...cur, preset }));
          }}
        >
          <option value="opengl-y-up">
            Y-Up (.SPZ / Scaniverse / World Labs / Three.js)
          </option>
          <option value="opencv-y-down">
            Y-Down (.PLY / COLMAP / PostShot / Brush / Polycam)
          </option>
          <option value="z-up">
            Z-Up (Blender / Nerfstudio / CloudCompare)
          </option>
        </select>
      </div>

      {showPlyHint && (
        <div className="lint-item warning" style={{ marginBottom: 8 }}>
          <strong>Fresh .PLY Hint:</strong> Exports from PostShot, Brush, Polycam, or COLMAP often
          use <code>Y-Down</code> — switch the preset above if the room looks inverted.
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: 6,
          marginBottom: 8,
        }}
      >
        <div>
          <label className="field-label" htmlFor="splat-rot-pitch">
            Pitch (°)
          </label>
          <input
            id="splat-rot-pitch"
            type="number"
            min={-180}
            max={180}
            step={1}
            value={activeTransform.rotationDeg[0]}
            onChange={(e) => {
              const val = Number(e.target.value);
              if (!Number.isFinite(val)) return;
              onUpdateTransform((cur) => ({
                ...cur,
                rotationDeg: [val, cur.rotationDeg[1], cur.rotationDeg[2]],
              }));
            }}
          />
        </div>
        <div>
          <label className="field-label" htmlFor="splat-rot-yaw">
            Yaw (°)
          </label>
          <input
            id="splat-rot-yaw"
            type="number"
            min={-180}
            max={180}
            step={1}
            value={activeTransform.rotationDeg[1]}
            onChange={(e) => {
              const val = Number(e.target.value);
              if (!Number.isFinite(val)) return;
              onUpdateTransform((cur) => ({
                ...cur,
                rotationDeg: [cur.rotationDeg[0], val, cur.rotationDeg[2]],
              }));
            }}
          />
        </div>
        <div>
          <label className="field-label" htmlFor="splat-rot-roll">
            Roll (°)
          </label>
          <input
            id="splat-rot-roll"
            type="number"
            min={-180}
            max={180}
            step={1}
            value={activeTransform.rotationDeg[2]}
            onChange={(e) => {
              const val = Number(e.target.value);
              if (!Number.isFinite(val)) return;
              onUpdateTransform((cur) => ({
                ...cur,
                rotationDeg: [cur.rotationDeg[0], cur.rotationDeg[1], val],
              }));
            }}
          />
        </div>
      </div>

      <div className="field-group" style={{ marginBottom: 8 }}>
        <label className="field-label" htmlFor="splat-scale-input">
          <span>Uniform Scale (0.001–1000×)</span>
          <span>{activeTransform.scale}×</span>
        </label>
        <input
          id="splat-scale-input"
          type="number"
          min={0.001}
          max={1000}
          step={0.1}
          value={activeTransform.scale}
          onChange={(e) => {
            const val = Number(e.target.value);
            if (!Number.isFinite(val) || val <= 0) return;
            onUpdateTransform((cur) => ({ ...cur, scale: val }));
          }}
        />
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: 6,
          marginBottom: 8,
        }}
      >
        <div>
          <label className="field-label" htmlFor="splat-offset-x">
            Offset X (m)
          </label>
          <input
            id="splat-offset-x"
            type="number"
            step={0.1}
            value={activeTransform.offset[0]}
            onChange={(e) => {
              const val = Number(e.target.value);
              if (!Number.isFinite(val)) return;
              onUpdateTransform((cur) => ({
                ...cur,
                offset: [val, cur.offset[1], cur.offset[2]],
              }));
            }}
          />
        </div>
        <div>
          <label className="field-label" htmlFor="splat-offset-y">
            Offset Y (m)
          </label>
          <input
            id="splat-offset-y"
            type="number"
            step={0.1}
            value={activeTransform.offset[1]}
            onChange={(e) => {
              const val = Number(e.target.value);
              if (!Number.isFinite(val)) return;
              onUpdateTransform((cur) => ({
                ...cur,
                offset: [cur.offset[0], val, cur.offset[2]],
              }));
            }}
          />
        </div>
        <div>
          <label className="field-label" htmlFor="splat-offset-z">
            Offset Z (m)
          </label>
          <input
            id="splat-offset-z"
            type="number"
            step={0.1}
            value={activeTransform.offset[2]}
            onChange={(e) => {
              const val = Number(e.target.value);
              if (!Number.isFinite(val)) return;
              onUpdateTransform((cur) => ({
                ...cur,
                offset: [cur.offset[0], cur.offset[1], val],
              }));
            }}
          />
        </div>
      </div>

      <label
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 11.5,
          marginBottom: 8,
        }}
      >
        <input
          type="checkbox"
          checked={lockPosesToGeometry}
          onChange={(e) => onToggleLockPoses(e.target.checked)}
        />
        Keep entry poses, portals &amp; hotspots locked to geometry
      </label>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="emerald sm"
          disabled={aligningSplat || uploadingSplat}
          onClick={onAutoCenterAndFloor}
          title="Center X/Z on 10th-90th percentile, snap central-60% 5th-percentile floor to y=0, and suggest walkable clamp radius"
        >
          {aligningSplat ? 'Aligning…' : '📐 Auto-Center & Floor'}
        </button>
        <button
          type="button"
          className="sm"
          disabled={aligningSplat || !bakedSplat.transform}
          onClick={() => {
            onUpdateTransform(() => undefined);
            onResetNotice('Reset splat transform to default Y-Up identity.');
          }}
        >
          Reset Transform
        </button>
      </div>

      {alignNotice && (
        <div
          role="status"
          aria-live="polite"
          style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 6 }}
        >
          {alignNotice}
        </div>
      )}
    </div>
  );
};
