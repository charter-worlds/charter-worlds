// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/PortalAuthoringPanel.tsx
// Strictly prop-driven in-world 3D doorway portal + exit discovery-flag lock authoring sub-panel.

import React, { useEffect } from 'react';
import type { ExitEdge, PortalAnchor3D, RoomNode } from '../../shared/schema.js';
import {
  DEFAULT_SPLAT_SPAWN_POSE,
  computePortalAheadPosition,
  type SplatSpawnPose,
} from '../../shared/splat-math.js';

export interface PortalAuthoringPanelProps {
  room: RoomNode;
  rooms: readonly RoomNode[];
  roomExits: readonly ExitEdge[];
  focusedExitId?: string;
  focusNonce?: number;
  getCurrentSplatPose?: () => SplatSpawnPose | null;
  onPatchRoom: (updater: (room: RoomNode) => RoomNode) => void;
  onPatchExit: (exitId: string, updater: (exit: ExitEdge) => ExitEdge) => void;
}

export const PortalAuthoringPanel: React.FC<PortalAuthoringPanelProps> = ({
  room,
  rooms,
  roomExits,
  focusedExitId,
  focusNonce,
  getCurrentSplatPose,
  onPatchRoom,
  onPatchExit,
}) => {
  const bakedSplat = room.neural.bakedSplat;

  useEffect(() => {
    if (!focusedExitId || !focusNonce || !bakedSplat) return;
    const el = document.getElementById(`portal-card-${focusedExitId}`);
    if (el) {
      const reduceMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
      el.focus();
    }
  }, [bakedSplat, focusedExitId, focusNonce]);

  if (!bakedSplat || roomExits.length === 0) return null;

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
        <span>
          3D Doorway Portals ({Object.keys(bakedSplat.portalAnchors ?? {}).length}/
          {roomExits.length})
        </span>
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 8 }}>
        Stand facing a doorway in 3DGS view and click “Place Portal Ahead” to drop a walk-through
        doorway plaque. Optionally gate exits with a discovery flag.
      </div>
      {roomExits.map((ex) => {
        const targetId = ex.fromRoomId === room.id ? ex.toRoomId : ex.fromRoomId;
        const targetName = rooms.find((rr) => rr.id === targetId)?.name ?? targetId;
        const placed = bakedSplat.portalAnchors?.[ex.id];

        const updatePortal = (nextAnchor: PortalAnchor3D | undefined) => {
          onPatchRoom((r) => {
            const splat = r.neural.bakedSplat;
            if (!splat) return r;
            const nextMap = { ...(splat.portalAnchors ?? {}) };
            if (nextAnchor) nextMap[ex.id] = nextAnchor;
            else delete nextMap[ex.id];
            return {
              ...r,
              neural: {
                ...r.neural,
                bakedSplat: {
                  ...splat,
                  portalAnchors: Object.keys(nextMap).length > 0 ? nextMap : undefined,
                },
              },
            };
          });
        };

        const isFocused = focusedExitId === ex.id;
        return (
          <div
            key={ex.id}
            id={`portal-card-${ex.id}`}
            tabIndex={-1}
            className={isFocused ? 'audit-focus-highlight' : undefined}
            style={{
              padding: 6,
              marginBottom: 6,
              borderRadius: 5,
              border: '1px solid var(--border)',
              background: 'rgba(11, 15, 22, 0.5)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
                marginBottom: 6,
              }}
            >
              <span style={{ fontSize: 11.5, fontWeight: 600 }}>
                {ex.transitionLabel} → {targetName}
                {ex.requiresFlag ? ' 🔒' : ''}
              </span>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  className="emerald sm"
                  onClick={() => {
                    const pose =
                      getCurrentSplatPose?.() ??
                      bakedSplat.spawnPose ??
                      DEFAULT_SPLAT_SPAWN_POSE;
                    const ahead = computePortalAheadPosition(pose, 2.0, pose.moveRadiusMeters);
                    updatePortal({
                      position: ahead,
                      label: placed?.label ?? ex.transitionLabel,
                      triggerRadiusMeters: placed?.triggerRadiusMeters ?? 0.75,
                      walkThroughEnabled: placed?.walkThroughEnabled ?? true,
                    });
                  }}
                  title={`Place doorway portal 2m ahead of current camera toward ${targetName}`}
                >
                  {placed ? 'Reposition Ahead' : 'Place Portal Ahead'}
                </button>
                {placed && (
                  <button
                    type="button"
                    className="ghost sm"
                    aria-label={`Remove 3D portal for ${ex.transitionLabel}`}
                    onClick={() => updatePortal(undefined)}
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>

            {placed && (
              <>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                    gap: 5,
                    marginBottom: 6,
                  }}
                >
                  <div>
                    <label className="field-label" htmlFor={`portal-x-${ex.id}`}>
                      X (m)
                    </label>
                    <input
                      id={`portal-x-${ex.id}`}
                      type="number"
                      step={0.1}
                      value={placed.position[0]}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (!Number.isFinite(v)) return;
                        updatePortal({
                          ...placed,
                          position: [v, placed.position[1], placed.position[2]],
                        });
                      }}
                    />
                  </div>
                  <div>
                    <label className="field-label" htmlFor={`portal-y-${ex.id}`}>
                      Y (m)
                    </label>
                    <input
                      id={`portal-y-${ex.id}`}
                      type="number"
                      step={0.1}
                      value={placed.position[1]}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (!Number.isFinite(v)) return;
                        updatePortal({
                          ...placed,
                          position: [placed.position[0], v, placed.position[2]],
                        });
                      }}
                    />
                  </div>
                  <div>
                    <label className="field-label" htmlFor={`portal-z-${ex.id}`}>
                      Z (m)
                    </label>
                    <input
                      id={`portal-z-${ex.id}`}
                      type="number"
                      step={0.1}
                      value={placed.position[2]}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (!Number.isFinite(v)) return;
                        updatePortal({
                          ...placed,
                          position: [placed.position[0], placed.position[1], v],
                        });
                      }}
                    />
                  </div>
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    marginBottom: 6,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <label
                      className="field-label"
                      htmlFor={`portal-radius-${ex.id}`}
                      style={{ marginBottom: 0 }}
                    >
                      Trigger (m)
                    </label>
                    <input
                      id={`portal-radius-${ex.id}`}
                      type="number"
                      min={0.25}
                      max={3.0}
                      step={0.05}
                      style={{ width: 68 }}
                      value={placed.triggerRadiusMeters}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (!Number.isFinite(v)) return;
                        updatePortal({
                          ...placed,
                          triggerRadiusMeters: Math.max(0.25, Math.min(3.0, v)),
                        });
                      }}
                    />
                  </div>
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 5,
                      fontSize: 11,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={placed.walkThroughEnabled}
                      onChange={(e) =>
                        updatePortal({
                          ...placed,
                          walkThroughEnabled: e.target.checked,
                        })
                      }
                    />
                    Walk-through
                  </label>
                </div>
              </>
            )}

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1.4fr',
                gap: 6,
              }}
            >
              <div>
                <label className="field-label" htmlFor={`portal-req-flag-${ex.id}`}>
                  Requires Flag
                </label>
                <input
                  id={`portal-req-flag-${ex.id}`}
                  type="text"
                  placeholder="e.g. chapel_key"
                  value={ex.requiresFlag ?? ''}
                  onChange={(e) => {
                    const clean = e.target.value.trim();
                    onPatchExit(ex.id, (cur) => ({
                      ...cur,
                      requiresFlag: clean || undefined,
                    }));
                  }}
                />
              </div>
              <div>
                <label className="field-label" htmlFor={`portal-locked-msg-${ex.id}`}>
                  Locked Message
                </label>
                <input
                  id={`portal-locked-msg-${ex.id}`}
                  type="text"
                  placeholder="The heavy iron latch won't budge."
                  value={ex.lockedMessage ?? ''}
                  onChange={(e) => {
                    const clean = e.target.value.trim();
                    onPatchExit(ex.id, (cur) => ({
                      ...cur,
                      lockedMessage: clean || undefined,
                    }));
                  }}
                />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};
