// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/HotspotAuthoringPanel.tsx
// Strictly prop-driven 3D Hotspot & Standalone Player Exploration Flag authoring sub-panel.

import React, { useEffect, useMemo } from 'react';
import type {
  HotspotAnchor3D,
  HotspotIconKind,
  RoomInteractable,
  RoomNode,
  SpdxAssetLicense,
  WalkWorldProject,
} from '../../shared/schema.js';
import {
  DEFAULT_SPLAT_SPAWN_POSE,
  computePortalAheadPosition,
  type SplatSpawnPose,
} from '../../shared/splat-math.js';
import { decodeWalkGrid, sampleWalkGridFloorY } from '../../shared/walk-grid-runtime.js';
import { PropMachineAuthoringPanel } from './PropMachineAuthoringPanel.js';

export interface HotspotAuthoringPanelProps {
  project: WalkWorldProject;
  room: RoomNode;
  focusedInteractableId?: string;
  focusNonce?: number;
  getCurrentSplatPose?: () => SplatSpawnPose | null;
  onPatchRoom: (updater: (room: RoomNode) => RoomNode) => void;
  onAddInteractable: () => void;
  onUploadHotspotSprite?: (params: {
    roomId: string;
    interactableId: string;
    file: File;
    kind: 'prop-strip' | 'cutout-1dir';
    frameCount: number;
    license: SpdxAssetLicense;
  }) => Promise<void>;
}

export const HotspotAuthoringPanel: React.FC<HotspotAuthoringPanelProps> = ({
  project,
  room,
  focusedInteractableId,
  focusNonce,
  getCurrentSplatPose,
  onPatchRoom,
  onAddInteractable,
  onUploadHotspotSprite,
}) => {
  const bakedSplat = room.neural.bakedSplat;
  const hotspotAnchors = bakedSplat?.hotspotAnchors ?? {};
  const pinnedCount = room.interactables.filter((ia) => Boolean(hotspotAnchors[ia.id])).length;

  useEffect(() => {
    if (!focusedInteractableId || !focusNonce) return;
    const el = document.getElementById(`hotspot-card-${focusedInteractableId}`);
    if (el) {
      const reduceMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
      el.focus();
    }
  }, [focusedInteractableId, focusNonce]);
  const decodedWalkGrid = useMemo(() => {
    if (!bakedSplat?.walkGrid) return null;
    try {
      return decodeWalkGrid(bakedSplat.walkGrid);
    } catch {
      return null;
    }
  }, [bakedSplat?.walkGrid]);
  const sampleFloorY = (x: number, z: number): number => {
    const sampled = decodedWalkGrid ? sampleWalkGridFloorY(decodedWalkGrid, x, z) : null;
    return sampled !== null ? Math.round(sampled * 100) / 100 : 0;
  };

  const updateInteractable = (
    id: string,
    updater: (ia: RoomInteractable) => RoomInteractable,
  ) => {
    onPatchRoom((r) => ({
      ...r,
      interactables: r.interactables.map((ia) => (ia.id === id ? updater(ia) : ia)),
    }));
  };

  const setHotspotPin = (id: string, pos: [number, number, number] | undefined) => {
    onPatchRoom((r) => {
      const splat = r.neural.bakedSplat;
      if (!splat) return r;
      const nextMap = { ...(splat.hotspotAnchors ?? {}) };
      if (pos) {
        const existing = nextMap[id];
        nextMap[id] = existing ? { ...existing, position: pos } : { position: pos };
      } else {
        delete nextMap[id];
      }
      return {
        ...r,
        neural: {
          ...r.neural,
          bakedSplat: {
            ...splat,
            hotspotAnchors: Object.keys(nextMap).length > 0 ? nextMap : undefined,
          },
        },
      };
    });
  };

  const updateHotspotAnchor = (
    id: string,
    updater: (prev: HotspotAnchor3D) => HotspotAnchor3D,
  ) => {
    onPatchRoom((r) => {
      const splat = r.neural.bakedSplat;
      const cur = splat?.hotspotAnchors?.[id];
      if (!splat || !cur) return r;
      return {
        ...r,
        neural: {
          ...r.neural,
          bakedSplat: {
            ...splat,
            hotspotAnchors: {
              ...splat.hotspotAnchors,
              [id]: updater(cur),
            },
          },
        },
      };
    });
  };

  const deleteInteractableAndPin = (id: string) => {
    onPatchRoom((r) => {
      const nextInteractables = r.interactables.filter((ia) => ia.id !== id);
      const splat = r.neural.bakedSplat;
      if (!splat?.hotspotAnchors || !(id in splat.hotspotAnchors)) {
        return { ...r, interactables: nextInteractables };
      }
      const nextAnchors = { ...splat.hotspotAnchors };
      delete nextAnchors[id];
      return {
        ...r,
        interactables: nextInteractables,
        neural: {
          ...r.neural,
          bakedSplat: {
            ...splat,
            hotspotAnchors: Object.keys(nextAnchors).length > 0 ? nextAnchors : undefined,
          },
        },
      };
    });
  };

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
          Interactive Hotspots &amp; Flags ({pinnedCount}/{room.interactables.length} pinned in 3D)
        </span>
        <button type="button" className="sm" onClick={onAddInteractable}>
          + Hotspot
        </button>
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 8 }}>
        Standalone Player discovery clues &amp; key flags (lightweight static gates; full RPG state
        runs via <code>@ai-rpg-engine/sidecar</code>). Unpinned items with lore text appear as 2D
        inspect chips.
      </div>

      {room.interactables.length === 0 ? (
        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
          No props/hotspots in this room yet. Click “+ Hotspot” to create an inspectable object or
          clue.
        </div>
      ) : (
        room.interactables.map((ia) => {
          const pin = hotspotAnchors[ia.id];
          const isFocused = focusedInteractableId === ia.id;
          return (
            <div
              key={ia.id}
              id={`hotspot-card-${ia.id}`}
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
                  {ia.name}
                  {ia.setsFlag ? ` [→ ${ia.setsFlag}]` : ''}
                </span>
                <div style={{ display: 'flex', gap: 4 }}>
                  {bakedSplat && (
                    <>
                      <button
                        type="button"
                        className="emerald sm"
                        onClick={() => {
                          const pose =
                            getCurrentSplatPose?.() ??
                            bakedSplat.spawnPose ??
                            DEFAULT_SPLAT_SPAWN_POSE;
                          const ahead = computePortalAheadPosition(pose, 2.0, pose.moveRadiusMeters);
                          const isFloorProp = Boolean(pin?.standeeVisual || pin?.propMachine);
                          const placed: [number, number, number] = isFloorProp
                            ? [ahead[0], sampleFloorY(ahead[0], ahead[2]), ahead[2]]
                            : ahead;
                          setHotspotPin(ia.id, placed);
                        }}
                        title={`Place 3D hotspot pin 2m ahead of camera for ${ia.name}`}
                      >
                        {pin ? 'Reposition Ahead' : 'Place Hotspot Ahead'}
                      </button>
                      {pin && (pin.standeeVisual || pin.propMachine) && (
                        <button
                          type="button"
                          className="sm"
                          onClick={() =>
                            setHotspotPin(ia.id, [
                              pin.position[0],
                              sampleFloorY(pin.position[0], pin.position[2]),
                              pin.position[2],
                            ])
                          }
                          title={`Snap ${ia.name} base Y to WalkGrid floor`}
                        >
                          Snap to Floor
                        </button>
                      )}
                      {pin && (
                        <button
                          type="button"
                          className="sm"
                          aria-label={`Clear Pin for ${ia.name}`}
                          onClick={() => setHotspotPin(ia.id, undefined)}
                        >
                          Clear Pin
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    className="ghost sm"
                    aria-label={`Delete hotspot ${ia.name}`}
                    onClick={() => deleteInteractableAndPin(ia.id)}
                  >
                    ✕
                  </button>
                </div>
              </div>

              <div className="field-group" style={{ marginBottom: 6 }}>
                <label className="field-label" htmlFor={`hs-inspect-${ia.id}`}>
                  Inspect Lore / Clue Text
                </label>
                <textarea
                  id={`hs-inspect-${ia.id}`}
                  style={{ minHeight: 42 }}
                  placeholder="Plain-text description shown when inspected in the Web Player..."
                  value={ia.inspectText ?? ''}
                  onChange={(e) =>
                    updateInteractable(ia.id, (cur) => ({
                      ...cur,
                      inspectText: e.target.value.trim() ? e.target.value : undefined,
                    }))
                  }
                />
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr 0.9fr',
                  gap: 5,
                  marginBottom: pin ? 6 : 0,
                }}
              >
                <div>
                  <label className="field-label" htmlFor={`hs-sets-${ia.id}`}>
                    Sets Flag
                  </label>
                  <input
                    id={`hs-sets-${ia.id}`}
                    type="text"
                    placeholder="e.g. chapel_key"
                    value={ia.setsFlag ?? ''}
                    onChange={(e) =>
                      updateInteractable(ia.id, (cur) => ({
                        ...cur,
                        setsFlag: e.target.value.trim() || undefined,
                      }))
                    }
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor={`hs-req-${ia.id}`}>
                    Requires Flag
                  </label>
                  <input
                    id={`hs-req-${ia.id}`}
                    type="text"
                    placeholder="optional"
                    value={ia.requiresFlag ?? ''}
                    onChange={(e) =>
                      updateInteractable(ia.id, (cur) => ({
                        ...cur,
                        requiresFlag: e.target.value.trim() || undefined,
                      }))
                    }
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor={`hs-icon-${ia.id}`}>
                    Icon
                  </label>
                  <select
                    id={`hs-icon-${ia.id}`}
                    value={ia.iconKind ?? 'inspect'}
                    onChange={(e) =>
                      updateInteractable(ia.id, (cur) => ({
                        ...cur,
                        iconKind: e.target.value as HotspotIconKind,
                      }))
                    }
                  >
                    <option value="inspect">Inspect</option>
                    <option value="clue">Clue</option>
                    <option value="key">Key</option>
                    <option value="lore">Lore</option>
                  </select>
                </div>
              </div>

              {pin && (
                <>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                      gap: 5,
                    }}
                  >
                    <div>
                      <label className="field-label" htmlFor={`hs-x-${ia.id}`}>
                        Pin X (m)
                      </label>
                      <input
                        id={`hs-x-${ia.id}`}
                        type="number"
                        step={0.1}
                        value={pin.position[0]}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isFinite(v)) return;
                          setHotspotPin(ia.id, [v, pin.position[1], pin.position[2]]);
                        }}
                      />
                    </div>
                    <div>
                      <label className="field-label" htmlFor={`hs-y-${ia.id}`}>
                        Pin Y (m)
                      </label>
                      <input
                        id={`hs-y-${ia.id}`}
                        type="number"
                        step={0.1}
                        value={pin.position[1]}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isFinite(v)) return;
                          setHotspotPin(ia.id, [pin.position[0], v, pin.position[2]]);
                        }}
                      />
                    </div>
                    <div>
                      <label className="field-label" htmlFor={`hs-z-${ia.id}`}>
                        Pin Z (m)
                      </label>
                      <input
                        id={`hs-z-${ia.id}`}
                        type="number"
                        step={0.1}
                        value={pin.position[2]}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isFinite(v)) return;
                          setHotspotPin(ia.id, [pin.position[0], pin.position[1], v]);
                        }}
                      />
                    </div>
                  </div>
                  <PropMachineAuthoringPanel
                    project={project}
                    room={room}
                    interactable={ia}
                    pin={pin}
                    onUpdatePin={(updater) => updateHotspotAnchor(ia.id, updater)}
                    onUploadHotspotSprite={onUploadHotspotSprite}
                  />
                </>
              )}
            </div>
          );
        })
      )}
    </div>
  );
};
