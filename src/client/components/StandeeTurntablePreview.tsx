// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/StandeeTurntablePreview.tsx
// Studio-only interactive standee 4-dir/8-dir turntable & prop-strip frame-slice previewer.
// Keeps completely outside splat-renderer.ts and standee-pass.ts (zero Web Player bundle impact).

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { selectStandeeDirectionLayer } from '../../shared/standee-math.js';

export interface StandeeTurntablePreviewProps {
  spriteUrl: string;
  alt: string;
  label: string;
  frameCount: number;
  widthPx: number;
  heightPx: number;
  mode: 'turnaround' | 'prop-strip';
  /** Optional prop state labels keyed by spriteLayerIndex for prop-strip inspection. */
  stateLabelsByFrame?: Readonly<Record<number, readonly string[]>>;
  idPrefix: string;
}

const DIR_LABELS_4: readonly string[] = ['Front (0°)', 'Left (+90°)', 'Back (±180°)', 'Right (−90°)'];
const DIR_LABELS_8: readonly string[] = [
  'Front (0°)',
  'Front-Left (+45°)',
  'Left (+90°)',
  'Back-Left (+135°)',
  'Back (±180°)',
  'Back-Right (−135°)',
  'Right (−90°)',
  'Front-Right (−45°)',
];

function wrapSignedDeg(deg: number): number {
  let d = (((deg + 180) % 360) + 360) % 360 - 180;
  if (d === 180) d = -180;
  return d;
}

function getDirectionLabel(frameCount: number, layerIndex: number): string {
  if (frameCount === 1) return 'Front (1-Dir Cutout)';
  if (frameCount === 4) return DIR_LABELS_4[layerIndex] ?? `Dir ${layerIndex + 1}/4`;
  if (frameCount === 8) return DIR_LABELS_8[layerIndex] ?? `Dir ${layerIndex + 1}/8`;
  const centerDeg = Math.round(wrapSignedDeg(layerIndex * (360 / frameCount)));
  return `Frame ${layerIndex + 1}/${frameCount} (${centerDeg >= 0 ? `+${centerDeg}` : centerDeg}°)`;
}

function detectPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export const StandeeTurntablePreview: React.FC<StandeeTurntablePreviewProps> = ({
  spriteUrl,
  alt,
  label,
  frameCount,
  widthPx,
  heightPx,
  mode,
  stateLabelsByFrame,
  idPrefix,
}) => {
  const safeFrameCount = Math.max(1, Math.min(8, Math.round(frameCount || 1)));
  const [checkerboard, setCheckerboard] = useState(true);
  const [azimuthDeg, setAzimuthDeg] = useState(0);
  const [propFrame, setPropFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(
    detectPrefersReducedMotion,
  );
  const prevLayerRef = useRef<number>(0);

  // Respect prefers-reduced-motion: reduce dynamically and pause turntable auto-spin immediately
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => {
      const reduced = mq.matches;
      setPrefersReducedMotion(reduced);
      if (reduced) setPlaying(false);
    };
    onChange();
    mq.addEventListener?.('change', onChange);
    return () => {
      mq.removeEventListener?.('change', onChange);
    };
  }, []);

  // Clamp propFrame if frameCount shrinks
  useEffect(() => {
    setPropFrame((cur) => Math.max(0, Math.min(safeFrameCount - 1, cur)));
    prevLayerRef.current = Math.max(0, Math.min(safeFrameCount - 1, prevLayerRef.current));
  }, [safeFrameCount]);

  // Turntable auto-spin timer (only active for multi-frame turnarounds when reduced motion is off)
  useEffect(() => {
    if (!playing || prefersReducedMotion || mode !== 'turnaround' || safeFrameCount <= 1) {
      return;
    }
    const timer = window.setInterval(() => {
      setAzimuthDeg((prev) => {
        const next = prev + 15;
        return next > 180 ? next - 360 : next;
      });
    }, 160);
    return () => window.clearInterval(timer);
  }, [mode, playing, prefersReducedMotion, safeFrameCount]);

  const turnaroundLayer = useMemo(() => {
    if (mode !== 'turnaround' || safeFrameCount <= 1) return 0;
    const rad = (azimuthDeg * Math.PI) / 180;
    // Matches standee-math.ts OpenGL -Z convention: atan2(-camX, -camZ) == azimuthDeg
    const camX = -Math.sin(rad);
    const camZ = -Math.cos(rad);
    const selected = selectStandeeDirectionLayer(
      safeFrameCount,
      0,
      0,
      0,
      camX,
      camZ,
      prevLayerRef.current,
    );
    prevLayerRef.current = selected;
    return selected;
  }, [azimuthDeg, mode, safeFrameCount]);

  const activeFrame = mode === 'turnaround' ? turnaroundLayer : propFrame;

  const frameDims = useMemo(() => {
    const singleW = Math.max(1, widthPx / safeFrameCount);
    const singleH = Math.max(1, heightPx);
    const rawAspect = singleW / singleH;
    const clampedAspect = Math.max(0.45, Math.min(1.9, rawAspect));
    const displayH = 88;
    const displayW = Math.round(displayH * clampedAspect);
    return { displayW, displayH };
  }, [heightPx, safeFrameCount, widthPx]);

  const stepFrame = (delta: number) => {
    if (safeFrameCount <= 1) return;
    if (mode === 'turnaround') {
      setPlaying(false);
      const nextLayer = (activeFrame + delta + safeFrameCount) % safeFrameCount;
      prevLayerRef.current = nextLayer;
      const centerDeg = Math.round(wrapSignedDeg(nextLayer * (360 / safeFrameCount)));
      setAzimuthDeg(centerDeg);
    } else {
      setPropFrame((cur) => (cur + delta + safeFrameCount) % safeFrameCount);
    }
  };

  const propStateNames =
    mode === 'prop-strip' && stateLabelsByFrame ? stateLabelsByFrame[activeFrame] : undefined;

  const sliceSummary =
    mode === 'turnaround'
      ? `${getDirectionLabel(safeFrameCount, activeFrame)} · Slice ${activeFrame + 1}/${safeFrameCount}`
      : `Frame ${activeFrame + 1}/${safeFrameCount}${
          propStateNames && propStateNames.length > 0 ? ` · ${propStateNames.join(', ')}` : ''
        }`;

  return (
    <div className="standee-preview-card">
      <div className="standee-preview-top">
        <div
          className={`standee-preview-viewport ${checkerboard ? 'checkerboard' : 'dark'}`}
          style={{ width: frameDims.displayW, height: frameDims.displayH }}
        >
          <img
            src={spriteUrl}
            alt={alt}
            className="standee-preview-sheet"
            style={{
              width: `${safeFrameCount * 100}%`,
              height: '100%',
              transform: `translateX(-${(activeFrame / safeFrameCount) * 100}%)`,
            }}
          />
        </div>

        <div className="standee-preview-meta">
          <div className="standee-preview-status">{sliceSummary}</div>
          <div className="standee-preview-btn-row">
            <button
              type="button"
              className="sm"
              aria-pressed={checkerboard}
              aria-label={`${checkerboard ? 'Backdrop: Alpha' : 'Backdrop: Dark'} — toggle backdrop for ${label}`}
              onClick={() => setCheckerboard((v) => !v)}
            >
              {checkerboard ? 'Backdrop: Alpha' : 'Backdrop: Dark'}
            </button>
            {safeFrameCount > 1 && (
              <>
                <button
                  type="button"
                  className="sm"
                  aria-label={`Prev frame for ${label}`}
                  onClick={() => stepFrame(-1)}
                >
                  ◀ Prev
                </button>
                <button
                  type="button"
                  className="sm"
                  aria-label={`Next frame for ${label}`}
                  onClick={() => stepFrame(1)}
                >
                  Next ▶
                </button>
              </>
            )}
            {mode === 'turnaround' && safeFrameCount > 1 && (
              <button
                type="button"
                className={`sm${playing ? ' primary' : ''}`}
                disabled={prefersReducedMotion}
                aria-pressed={playing && !prefersReducedMotion}
                title={
                  prefersReducedMotion
                    ? 'Turntable auto-spin paused under prefers-reduced-motion: reduce'
                    : playing
                      ? 'Pause turntable auto-spin'
                      : 'Play turntable auto-spin'
                }
                onClick={() => {
                  if (!prefersReducedMotion) setPlaying((p) => !p);
                }}
              >
                {prefersReducedMotion ? '⏸ Reduced Motion' : playing ? '⏸ Pause' : '▶ Spin'}
              </button>
            )}
          </div>
        </div>
      </div>

      {mode === 'turnaround' && safeFrameCount > 1 && (
        <div className="standee-preview-scrubber">
          <div className="field-label" style={{ marginBottom: 2 }}>
            <label htmlFor={`${idPrefix}-azimuth`}>Camera Azimuth</label>
            <span className="audit-mono">
              {azimuthDeg >= 0 ? `+${azimuthDeg}°` : `${azimuthDeg}°`}
            </span>
          </div>
          <input
            id={`${idPrefix}-azimuth`}
            type="range"
            min={-180}
            max={180}
            step={5}
            value={azimuthDeg}
            onChange={(e) => {
              setPlaying(false);
              setAzimuthDeg(Number(e.target.value));
            }}
          />
        </div>
      )}

      {mode === 'prop-strip' && safeFrameCount > 1 && (
        <div className="standee-preview-scrubber">
          <div className="field-label" style={{ marginBottom: 2 }}>
            <label htmlFor={`${idPrefix}-frame`}>Prop Strip Frame</label>
            <span className="audit-mono">
              #{activeFrame} ({activeFrame + 1}/{safeFrameCount})
            </span>
          </div>
          <input
            id={`${idPrefix}-frame`}
            type="range"
            min={0}
            max={safeFrameCount - 1}
            step={1}
            value={activeFrame}
            onChange={(e) => setPropFrame(Number(e.target.value))}
          />
        </div>
      )}
    </div>
  );
};
