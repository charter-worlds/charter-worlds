// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/SplatTransformPanel.tsx
// Strictly prop-driven non-destructive 3DGS SplatTransform & Auto-Center/Floor authoring sub-panel.

import React, { useRef } from 'react';
import type { RoomNode } from '../../shared/schema.js';
import {
  DEFAULT_FRONT_HEMISPHERE_YAW_DEG,
  normalizeSplatAtmosphere,
  normalizeSplatCropBox,
  normalizeSplatTransform,
  type SplatAtmosphere,
  type SplatBasisPreset,
  type SplatCropBox,
  type SplatTransform,
} from '../../shared/splat-math.js';

function rgbUnitToHex(rgb: readonly [number, number, number]): string {
  const toByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toByte(rgb[0])}${toByte(rgb[1])}${toByte(rgb[2])}`;
}

function hexToRgbUnit(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = Number.parseInt(m[1]!, 16);
  return [
    Number((((n >> 16) & 0xff) / 255).toFixed(3)),
    Number((((n >> 8) & 0xff) / 255).toFixed(3)),
    Number(((n & 0xff) / 255).toFixed(3)),
  ];
}

export interface SplatTransformPanelProps {
  room: RoomNode;
  aligningSplat: boolean;
  uploadingSplat: boolean;
  importingPoses?: boolean;
  lockPosesToGeometry: boolean;
  alignNotice: string | null;
  onToggleLockPoses: (locked: boolean) => void;
  onUpdateTransform: (updater: (current: SplatTransform) => SplatTransform | undefined) => void;
  onPatchRoom?: (updater: (room: RoomNode) => RoomNode) => void;
  onAutoCenterAndFloor: () => void;
  onImportPosesFile?: (file: File | undefined) => void;
  onSpawnAtCamera0?: () => void;
  onSpawnAtCentroid?: () => void;
  onResetNotice: (msg: string) => void;
}

export const SplatTransformPanel: React.FC<SplatTransformPanelProps> = ({
  room,
  aligningSplat,
  uploadingSplat,
  importingPoses = false,
  lockPosesToGeometry,
  alignNotice,
  onToggleLockPoses,
  onUpdateTransform,
  onPatchRoom,
  onAutoCenterAndFloor,
  onImportPosesFile,
  onSpawnAtCamera0,
  onSpawnAtCentroid,
  onResetNotice,
}) => {
  const poseInputRef = useRef<HTMLInputElement | null>(null);
  const bakedSplat = room.neural.bakedSplat;
  if (!bakedSplat) return null;

  const activeTransform = normalizeSplatTransform(bakedSplat.transform);
  const activeAtmosphere = normalizeSplatAtmosphere(bakedSplat.atmosphere);
  const activeCropBox = normalizeSplatCropBox(bakedSplat.cropBox);
  const captureEnvelope = bakedSplat.captureEnvelope;

  const patchAtmosphere = (
    updater: (cur: SplatAtmosphere) => SplatAtmosphere | undefined,
  ) => {
    if (!onPatchRoom) return;
    onPatchRoom((r) => {
      const cur = r.neural.bakedSplat;
      if (!cur) return r;
      const next = updater(normalizeSplatAtmosphere(cur.atmosphere));
      return {
        ...r,
        neural: {
          ...r.neural,
          bakedSplat: {
            ...cur,
            atmosphere: next ? normalizeSplatAtmosphere(next) : undefined,
          },
        },
      };
    });
  };

  const patchCropBox = (next: SplatCropBox | undefined) => {
    if (!onPatchRoom) return;
    onPatchRoom((r) => {
      const cur = r.neural.bakedSplat;
      if (!cur) return r;
      const normalized = next ? normalizeSplatCropBox(next) : null;
      return {
        ...r,
        neural: {
          ...r.neural,
          bakedSplat: {
            ...cur,
            cropBox: normalized ?? undefined,
          },
        },
      };
    });
  };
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

      {(onImportPosesFile || captureEnvelope) && (
        <div
          style={{
            marginTop: 10,
            paddingTop: 8,
            borderTop: '1px solid var(--border)',
          }}
        >
          <div className="subcard-header" style={{ marginBottom: 6 }}>
            <span>Capture Envelope &amp; Camera-0 Spawn</span>
            {captureEnvelope && (
              <span
                className={
                  captureEnvelope.mode === 'front-hemisphere' ? 'pill sky' : 'pill emerald'
                }
              >
                {captureEnvelope.mode === 'front-hemisphere'
                  ? `Front-Hemisphere (±${captureEnvelope.maxYawDeviationDeg ?? DEFAULT_FRONT_HEMISPHERE_YAW_DEG}°)`
                  : '360° Room'}
              </span>
            )}
          </div>

          {captureEnvelope ? (
            <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 6 }}>
              Camera 0: (
              <code>
                {captureEnvelope.camera0Pose.position[0].toFixed(2)},{' '}
                {captureEnvelope.camera0Pose.position[1].toFixed(2)},{' '}
                {captureEnvelope.camera0Pose.position[2].toFixed(2)}
              </code>
              ) · yaw <code>{captureEnvelope.camera0Pose.yawDeg.toFixed(0)}°</code> · radius{' '}
              <code>{captureEnvelope.camera0Pose.moveRadiusMeters.toFixed(1)} m</code>
            </div>
          ) : (
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>
              Import COLMAP <code>images.bin</code>, <code>images.txt</code>, or{' '}
              <code>capture.json</code> to anchor Camera 0 and derive an oriented WalkGrid envelope.
            </div>
          )}

          {onImportPosesFile && (
            <input
              ref={poseInputRef}
              type="file"
              accept=".bin,.txt,.json"
              aria-label="Import COLMAP images.bin, images.txt, or capture.json poses"
              tabIndex={-1}
              style={{ display: 'none' }}
              onChange={(e) => {
                onImportPosesFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          )}

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
            {onImportPosesFile && (
              <button
                type="button"
                className="sm"
                disabled={importingPoses || uploadingSplat}
                onClick={() => poseInputRef.current?.click()}
              >
                {importingPoses ? 'Importing Poses…' : 'Import COLMAP Poses'}
              </button>
            )}
            {captureEnvelope && onSpawnAtCamera0 && (
              <button
                type="button"
                className="emerald sm"
                disabled={aligningSplat}
                onClick={onSpawnAtCamera0}
              >
                Spawn at Camera 0
              </button>
            )}
            {captureEnvelope && onSpawnAtCentroid && (
              <button
                type="button"
                className="sm"
                disabled={aligningSplat}
                onClick={onSpawnAtCentroid}
              >
                Spawn at Room Centroid
              </button>
            )}
          </div>

          {captureEnvelope?.mode === 'front-hemisphere' && onPatchRoom && (
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 11.5,
              }}
            >
              <input
                type="checkbox"
                checked={captureEnvelope.lockYawToEnvelope !== false}
                onChange={(e) => {
                  const locked = e.target.checked;
                  onPatchRoom((r) => {
                    const cur = r.neural.bakedSplat;
                    if (!cur?.captureEnvelope) return r;
                    return {
                      ...r,
                      neural: {
                        ...r.neural,
                        bakedSplat: {
                          ...cur,
                          captureEnvelope: {
                            ...cur.captureEnvelope,
                            lockYawToEnvelope: locked,
                          },
                        },
                      },
                    };
                  });
                }}
              />
              Lock yaw to capture cone (±
              {captureEnvelope.maxYawDeviationDeg ?? DEFAULT_FRONT_HEMISPHERE_YAW_DEG}°)
            </label>
          )}
        </div>
      )}

      {onPatchRoom && (
        <>
          <div
            style={{
              marginTop: 10,
              paddingTop: 8,
              borderTop: '1px solid var(--border)',
            }}
          >
            <div className="subcard-header" style={{ marginBottom: 6 }}>
              <span>Atmosphere &amp; Grading (Shader Mood)</span>
              <button
                type="button"
                className="sm"
                disabled={!bakedSplat.atmosphere}
                onClick={() => patchAtmosphere(() => undefined)}
              >
                Reset Mood
              </button>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 8,
                marginBottom: 8,
              }}
            >
              <div>
                <label className="field-label" htmlFor="splat-atm-exposure">
                  Exposure ({activeAtmosphere.exposure.toFixed(2)}×)
                </label>
                <input
                  id="splat-atm-exposure"
                  type="range"
                  min={0.25}
                  max={4}
                  step={0.05}
                  value={activeAtmosphere.exposure}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (!Number.isFinite(val)) return;
                    patchAtmosphere((cur) => ({ ...cur, exposure: val }));
                  }}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="splat-atm-fog-density">
                  Fog Density ({activeAtmosphere.fogDensity.toFixed(3)})
                </label>
                <input
                  id="splat-atm-fog-density"
                  type="range"
                  min={0}
                  max={0.5}
                  step={0.005}
                  value={activeAtmosphere.fogDensity}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (!Number.isFinite(val)) return;
                    patchAtmosphere((cur) => ({ ...cur, fogDensity: val }));
                  }}
                />
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr 1fr 1fr',
                gap: 6,
                marginBottom: 8,
              }}
            >
              <div>
                <label className="field-label" htmlFor="splat-atm-tint-r">
                  Tint R
                </label>
                <input
                  id="splat-atm-tint-r"
                  type="number"
                  min={0}
                  max={2}
                  step={0.05}
                  value={activeAtmosphere.tint[0]}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (!Number.isFinite(val)) return;
                    patchAtmosphere((cur) => ({
                      ...cur,
                      tint: [val, cur.tint[1], cur.tint[2]],
                    }));
                  }}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="splat-atm-tint-g">
                  Tint G
                </label>
                <input
                  id="splat-atm-tint-g"
                  type="number"
                  min={0}
                  max={2}
                  step={0.05}
                  value={activeAtmosphere.tint[1]}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (!Number.isFinite(val)) return;
                    patchAtmosphere((cur) => ({
                      ...cur,
                      tint: [cur.tint[0], val, cur.tint[2]],
                    }));
                  }}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="splat-atm-tint-b">
                  Tint B
                </label>
                <input
                  id="splat-atm-tint-b"
                  type="number"
                  min={0}
                  max={2}
                  step={0.05}
                  value={activeAtmosphere.tint[2]}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (!Number.isFinite(val)) return;
                    patchAtmosphere((cur) => ({
                      ...cur,
                      tint: [cur.tint[0], cur.tint[1], val],
                    }));
                  }}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="splat-atm-fog-color">
                  Fog Color
                </label>
                <input
                  id="splat-atm-fog-color"
                  type="color"
                  value={rgbUnitToHex(activeAtmosphere.fogColor)}
                  onChange={(e) => {
                    const rgb = hexToRgbUnit(e.target.value);
                    if (!rgb) return;
                    patchAtmosphere((cur) => ({ ...cur, fogColor: rgb }));
                  }}
                  style={{ width: '100%', height: 28, padding: 2 }}
                />
              </div>
            </div>
          </div>

          <div
            style={{
              marginTop: 8,
              paddingTop: 8,
              borderTop: '1px solid var(--border)',
            }}
          >
            <div className="subcard-header" style={{ marginBottom: 6 }}>
              <span>World-Space AABB Crop Box (Cull Floaters)</span>
              {activeCropBox && (
                <button
                  type="button"
                  className="sm"
                  onClick={() => patchCropBox(undefined)}
                >
                  Clear Crop
                </button>
              )}
            </div>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 11.5,
                marginBottom: activeCropBox ? 6 : 0,
              }}
            >
              <input
                id="splat-crop-enabled"
                type="checkbox"
                checked={Boolean(activeCropBox)}
                onChange={(e) => {
                  if (e.target.checked) {
                    patchCropBox({ min: [-8, -1, -8], max: [8, 6, 8] });
                  } else {
                    patchCropBox(undefined);
                  }
                }}
              />
              Enable AABB crop box (culls distant floaters in shader &amp; WalkGrid)
            </label>

            {activeCropBox && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr 1fr',
                  gap: 6,
                }}
              >
                {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                  <div key={`min-${axis}`}>
                    <label className="field-label" htmlFor={`splat-crop-min-${axis.toLowerCase()}`}>
                      Min {axis} (m)
                    </label>
                    <input
                      id={`splat-crop-min-${axis.toLowerCase()}`}
                      type="number"
                      step={0.25}
                      value={activeCropBox.min[idx]}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (!Number.isFinite(val) || val >= activeCropBox.max[idx]!) return;
                        const nextMin: [number, number, number] = [...activeCropBox.min];
                        nextMin[idx] = val;
                        patchCropBox({ min: nextMin, max: [...activeCropBox.max] });
                      }}
                    />
                  </div>
                ))}
                {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                  <div key={`max-${axis}`}>
                    <label className="field-label" htmlFor={`splat-crop-max-${axis.toLowerCase()}`}>
                      Max {axis} (m)
                    </label>
                    <input
                      id={`splat-crop-max-${axis.toLowerCase()}`}
                      type="number"
                      step={0.25}
                      value={activeCropBox.max[idx]}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (!Number.isFinite(val) || val <= activeCropBox.min[idx]!) return;
                        const nextMax: [number, number, number] = [...activeCropBox.max];
                        nextMax[idx] = val;
                        patchCropBox({ min: [...activeCropBox.min], max: nextMax });
                      }}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
