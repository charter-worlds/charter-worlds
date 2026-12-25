// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/PropMachineAuthoringPanel.tsx
// Studio 3D Prop State Machine & multi-frame `prop-strip` (<= 128 KiB dilated WebP) authoring panel.

import React, { useMemo, useRef, useState } from 'react';
import type {
  PropStateDefinition,
  PropStateMachine,
  PropStateTransition,
} from '../../shared/living-schema.js';
import type {
  HotspotAnchor3D,
  RoomInteractable,
  RoomNode,
  SpdxAssetLicense,
  WalkWorldProject,
} from '../../shared/schema.js';
import { spriteAssetUrl } from '../api.js';
import { StandeeTurntablePreview } from './StandeeTurntablePreview.js';

export interface PropMachineAuthoringPanelProps {
  project: WalkWorldProject;
  room: RoomNode;
  interactable: RoomInteractable;
  pin: HotspotAnchor3D;
  onUpdatePin: (updater: (prev: HotspotAnchor3D) => HotspotAnchor3D) => void;
  onUploadHotspotSprite?: (params: {
    roomId: string;
    interactableId: string;
    file: File;
    kind: 'prop-strip' | 'cutout-1dir';
    frameCount: number;
    license: SpdxAssetLicense;
  }) => Promise<void>;
}

function parseCsvIds(raw: string): string[] | undefined {
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : undefined;
}

export const PropMachineAuthoringPanel: React.FC<PropMachineAuthoringPanelProps> = ({
  project,
  room,
  interactable,
  pin,
  onUpdatePin,
  onUploadHotspotSprite,
}) => {
  const pm = pin.propMachine;
  const vis = pin.standeeVisual;
  const [frameCount, setFrameCount] = useState<number>(vis?.frameCount ?? 2);
  const [license, setLicense] = useState<SpdxAssetLicense>(
    vis?.provenance?.license ?? 'CC0-1.0',
  );
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const spriteUrl = vis ? spriteAssetUrl(project.id, vis.relativePath, vis.sha256) : null;

  const stateLabelsByFrame = useMemo(() => {
    const map: Record<number, string[]> = {};
    for (const st of pm?.states ?? []) {
      const idx = st.spriteLayerIndex ?? 0;
      const list = map[idx] ?? [];
      list.push(st.id);
      map[idx] = list;
    }
    return map;
  }, [pm?.states]);

  const enablePropMachine = () => {
    const initialMachine: PropStateMachine = {
      initialState: 'closed',
      states: [
        {
          id: 'closed',
          label: `${interactable.name} (Closed)`,
          inspectText: interactable.inspectText ?? `The ${interactable.name} is closed.`,
          visible: true,
          spriteLayerIndex: 0,
        },
        {
          id: 'open',
          label: `${interactable.name} (Open)`,
          inspectText: `The ${interactable.name} stands open.`,
          visible: true,
          spriteLayerIndex: 1,
        },
      ],
      transitions: [
        {
          id: 'tr-open',
          fromState: 'closed',
          toState: 'open',
          actionLabel: `Open ${interactable.name}`,
          narration: `You open the ${interactable.name}.`,
        },
      ],
    };
    onUpdatePin((prev) => ({ ...prev, propMachine: initialMachine }));
  };

  const patchMachine = (updater: (cur: PropStateMachine) => PropStateMachine) => {
    onUpdatePin((prev) => {
      if (!prev.propMachine) return prev;
      return { ...prev, propMachine: updater(prev.propMachine) };
    });
  };

  const handleUploadFile = async (file: File | undefined) => {
    if (!file || !onUploadHotspotSprite) return;
    setUploading(true);
    try {
      const clampedFrames = Math.max(1, Math.min(8, Math.round(frameCount)));
      await onUploadHotspotSprite({
        roomId: room.id,
        interactableId: interactable.id,
        file,
        kind: clampedFrames > 1 ? 'prop-strip' : 'cutout-1dir',
        frameCount: clampedFrames,
        license,
      });
    } finally {
      setUploading(false);
    }
  };

  const addState = () => {
    if (!pm) return;
    const idx = pm.states.length;
    let id = `state-${idx + 1}`;
    let bump = idx + 1;
    while (pm.states.some((s) => s.id === id)) {
      id = `state-${++bump}`;
    }
    const nextState: PropStateDefinition = {
      id,
      label: `State ${idx + 1}`,
      visible: true,
      spriteLayerIndex: Math.min(7, idx),
    };
    patchMachine((cur) => ({ ...cur, states: [...cur.states, nextState] }));
  };

  const addTransition = () => {
    if (!pm || pm.states.length === 0) return;
    const fromState = pm.states[0]!.id;
    const toState = pm.states[1]?.id ?? pm.states[0]!.id;
    let id = `tr-${pm.transitions.length + 1}`;
    let bump = pm.transitions.length + 1;
    while (pm.transitions.some((t) => t.id === id)) {
      id = `tr-${++bump}`;
    }
    const nextTr: PropStateTransition = {
      id,
      fromState,
      toState,
      actionLabel: `Trigger ${interactable.name}`,
    };
    patchMachine((cur) => ({ ...cur, transitions: [...cur.transitions, nextTr] }));
  };

  return (
    <div
      style={{
        marginTop: 6,
        padding: 6,
        borderRadius: 4,
        border: '1px solid var(--border)',
        background: 'rgba(255, 255, 255, 0.02)',
      }}
    >
      {/* Prop Standee Strip Uploader */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          marginBottom: 6,
        }}
      >
        <span style={{ fontSize: 11, fontWeight: 600 }}>
          Prop Standee Strip (.webp &le; 128 KiB)
        </span>
        {vis && (
          <button
            type="button"
            className="danger sm"
            aria-label={`Clear Sprite for ${interactable.name}`}
            onClick={() => onUpdatePin((prev) => ({ ...prev, standeeVisual: undefined }))}
          >
            Clear Sprite
          </button>
        )}
      </div>

      {vis && spriteUrl && (
        <div style={{ marginBottom: 6 }}>
          <StandeeTurntablePreview
            spriteUrl={spriteUrl}
            alt={`${interactable.name} prop standee strip`}
            label={interactable.name}
            frameCount={vis.frameCount}
            widthPx={vis.widthPx}
            heightPx={vis.heightPx}
            mode="prop-strip"
            stateLabelsByFrame={stateLabelsByFrame}
            idPrefix={`prop-strip-${interactable.id}`}
          />
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 5 }}>
            <span className="pill emerald">{(vis.byteLength / 1024).toFixed(1)} KiB</span>
            <span className="pill">
              {vis.widthPx}×{vis.heightPx} · {vis.frameCount}f ({vis.kind})
            </span>
            {vis.provenance && (
              <span
                className={`pill ${
                  !vis.provenance.commercialUseAllowed ||
                  vis.provenance.license === 'CC-BY-NC-SA-4.0'
                    ? 'warn'
                    : 'sky'
                }`}
              >
                {vis.provenance.license}
              </span>
            )}
          </div>
        </div>
      )}

      {onUploadHotspotSprite && (
        <>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '0.7fr 1.3fr',
              gap: 5,
              marginBottom: 6,
            }}
          >
            <div>
              <label className="field-label" htmlFor={`prop-frames-${interactable.id}`}>
                Strip Frames (1–8)
              </label>
              <input
                id={`prop-frames-${interactable.id}`}
                type="number"
                min={1}
                max={8}
                step={1}
                value={frameCount}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n)) setFrameCount(Math.max(1, Math.min(8, Math.round(n))));
                }}
              />
            </div>
            <div>
              <label className="field-label" htmlFor={`prop-lic-${interactable.id}`}>
                SPDX License
              </label>
              <select
                id={`prop-lic-${interactable.id}`}
                value={license}
                onChange={(e) => setLicense(e.target.value as SpdxAssetLicense)}
              >
                <option value="CC0-1.0">CC0-1.0</option>
                <option value="CC-BY-4.0">CC-BY-4.0</option>
                <option value="MIT">MIT</option>
                <option value="Apache-2.0">Apache-2.0</option>
                <option value="PROPRIETARY">PROPRIETARY</option>
                <option value="CC-BY-NC-SA-4.0">CC-BY-NC-SA-4.0 (NC)</option>
                <option value="UNSPECIFIED">UNSPECIFIED</option>
              </select>
            </div>
          </div>

          {vis && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 5,
                marginBottom: 6,
              }}
            >
              <div>
                <label className="field-label" htmlFor={`prop-w-${interactable.id}`}>
                  World Width (m)
                </label>
                <input
                  id={`prop-w-${interactable.id}`}
                  type="number"
                  step={0.05}
                  min={0.15}
                  max={1.6}
                  value={vis.worldWidthMeters}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (!Number.isFinite(v)) return;
                    onUpdatePin((prev) =>
                      prev.standeeVisual
                        ? {
                            ...prev,
                            standeeVisual: {
                              ...prev.standeeVisual,
                              worldWidthMeters: Math.max(0.15, Math.min(1.6, v)),
                            },
                          }
                        : prev,
                    );
                  }}
                />
              </div>
              <div>
                <label className="field-label" htmlFor={`prop-h-${interactable.id}`}>
                  World Height (m)
                </label>
                <input
                  id={`prop-h-${interactable.id}`}
                  type="number"
                  step={0.05}
                  min={0.25}
                  max={4.0}
                  value={vis.worldHeightMeters}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (!Number.isFinite(v)) return;
                    onUpdatePin((prev) =>
                      prev.standeeVisual
                        ? {
                            ...prev,
                            standeeVisual: {
                              ...prev.standeeVisual,
                              worldHeightMeters: Math.max(0.25, Math.min(4.0, v)),
                            },
                          }
                        : prev,
                    );
                  }}
                />
              </div>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/webp,image/jpeg"
            aria-label={`Upload prop-strip sprite image for ${interactable.name}`}
            tabIndex={-1}
            style={{ display: 'none' }}
            onChange={(e) => {
              void handleUploadFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="sm"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            style={{ marginBottom: 8 }}
          >
            {uploading
              ? 'Encoding prop-strip WebP…'
              : vis
                ? '⬆ Replace Prop Strip'
                : '⬆ Upload Prop Strip'}
          </button>
        </>
      )}

      {/* Multi-State Prop Machine Editor */}
      <div
        style={{
          paddingTop: 6,
          borderTop: '1px solid var(--border)',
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
          <span style={{ fontSize: 11, fontWeight: 600 }}>
            Prop State Machine {pm ? `(${pm.states.length} states · ${pm.transitions.length} tr)` : ''}
          </span>
          {!pm ? (
            <button
              type="button"
              className="sm"
              onClick={enablePropMachine}
            >
              + Enable State Machine
            </button>
          ) : (
            <button
              type="button"
              className="danger sm"
              aria-label={`Disable state machine for ${interactable.name}`}
              onClick={() => onUpdatePin((prev) => ({ ...prev, propMachine: undefined }))}
            >
              Disable
            </button>
          )}
        </div>

        {pm && (
          <>
            <div style={{ display: 'flex', gap: 5, alignItems: 'end', marginBottom: 6 }}>
              <div style={{ flex: 1 }}>
                <label className="field-label" htmlFor={`pm-init-${interactable.id}`}>
                  Initial State
                </label>
                <select
                  id={`pm-init-${interactable.id}`}
                  value={pm.initialState}
                  onChange={(e) =>
                    patchMachine((cur) => ({ ...cur, initialState: e.target.value }))
                  }
                >
                  {pm.states.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.id}
                    </option>
                  ))}
                </select>
              </div>
              <button type="button" className="sm" onClick={addState}>
                + State
              </button>
              <button type="button" className="sm" onClick={addTransition}>
                + Transition
              </button>
            </div>

            {pm.states.map((st, sIdx) => (
              <div
                key={st.id}
                style={{
                  padding: 5,
                  marginBottom: 5,
                  borderRadius: 4,
                  border: '1px solid var(--border)',
                  background: 'rgba(11, 15, 22, 0.45)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 4,
                    marginBottom: 4,
                  }}
                >
                  <span style={{ fontSize: 10.5, fontWeight: 600 }}>
                    State <code>{st.id}</code>
                  </span>
                  {pm.states.length > 1 && st.id !== pm.initialState && (
                    <button
                      type="button"
                      className="ghost sm"
                      aria-label={`Remove state ${st.id}`}
                      onClick={() =>
                        patchMachine((cur) => ({
                          ...cur,
                          states: cur.states.filter((_, i) => i !== sIdx),
                          transitions: cur.transitions.filter(
                            (t) => t.fromState !== st.id && t.toState !== st.id,
                          ),
                        }))
                      }
                    >
                      ✕
                    </button>
                  )}
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1.2fr 0.6fr 0.7fr',
                    gap: 4,
                    marginBottom: 4,
                  }}
                >
                  <div>
                    <label className="field-label" htmlFor={`pms-lbl-${interactable.id}-${st.id}`}>
                      Label
                    </label>
                    <input
                      id={`pms-lbl-${interactable.id}-${st.id}`}
                      type="text"
                      value={st.label ?? ''}
                      onChange={(e) =>
                        patchMachine((cur) => ({
                          ...cur,
                          states: cur.states.map((c, i) =>
                            i === sIdx ? { ...c, label: e.target.value || undefined } : c,
                          ),
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label className="field-label" htmlFor={`pms-layer-${interactable.id}-${st.id}`}>
                      Frame
                    </label>
                    <input
                      id={`pms-layer-${interactable.id}-${st.id}`}
                      type="number"
                      min={0}
                      max={7}
                      value={st.spriteLayerIndex ?? 0}
                      onChange={(e) => {
                        const idx = Math.max(0, Math.min(7, Math.round(Number(e.target.value) || 0)));
                        patchMachine((cur) => ({
                          ...cur,
                          states: cur.states.map((c, i) =>
                            i === sIdx ? { ...c, spriteLayerIndex: idx } : c,
                          ),
                        }));
                      }}
                    />
                  </div>
                  <div>
                    <label className="field-label" htmlFor={`pms-col-${interactable.id}-${st.id}`}>
                      Solid R
                    </label>
                    <input
                      id={`pms-col-${interactable.id}-${st.id}`}
                      type="number"
                      step={0.05}
                      min={0}
                      max={0.8}
                      value={st.collisionRadiusMeters ?? 0}
                      onChange={(e) => {
                        const r = Number(e.target.value);
                        if (!Number.isFinite(r)) return;
                        patchMachine((cur) => ({
                          ...cur,
                          states: cur.states.map((c, i) =>
                            i === sIdx
                              ? { ...c, collisionRadiusMeters: r > 0 ? Math.min(0.8, r) : undefined }
                              : c,
                          ),
                        }));
                      }}
                    />
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="text"
                    aria-label={`Inspect text for state ${st.id}`}
                    placeholder="Inspect text in this state…"
                    style={{ flex: 1 }}
                    value={st.inspectText ?? ''}
                    onChange={(e) =>
                      patchMachine((cur) => ({
                        ...cur,
                        states: cur.states.map((c, i) =>
                          i === sIdx ? { ...c, inspectText: e.target.value || undefined } : c,
                        ),
                      }))
                    }
                  />
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10.5 }}>
                    <input
                      type="checkbox"
                      checked={st.visible !== false}
                      onChange={(e) =>
                        patchMachine((cur) => ({
                          ...cur,
                          states: cur.states.map((c, i) =>
                            i === sIdx ? { ...c, visible: e.target.checked } : c,
                          ),
                        }))
                      }
                    />
                    Visible
                  </label>
                </div>
              </div>
            ))}

            {pm.transitions.map((tr, tIdx) => (
              <div
                key={tr.id}
                style={{
                  padding: 5,
                  marginBottom: 5,
                  borderRadius: 4,
                  border: '1px solid var(--border)',
                  background: 'rgba(11, 15, 22, 0.45)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 4,
                    marginBottom: 4,
                  }}
                >
                  <span style={{ fontSize: 10.5, fontWeight: 600 }}>
                    Transition <code>{tr.id}</code>
                  </span>
                  <button
                    type="button"
                    className="ghost sm"
                    aria-label={`Remove transition ${tr.id}`}
                    onClick={() =>
                      patchMachine((cur) => ({
                        ...cur,
                        transitions: cur.transitions.filter((_, i) => i !== tIdx),
                      }))
                    }
                  >
                    ✕
                  </button>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 4,
                    marginBottom: 4,
                  }}
                >
                  <select
                    aria-label={`Transition ${tr.id} from state`}
                    value={tr.fromState}
                    onChange={(e) =>
                      patchMachine((cur) => ({
                        ...cur,
                        transitions: cur.transitions.map((c, i) =>
                          i === tIdx ? { ...c, fromState: e.target.value } : c,
                        ),
                      }))
                    }
                  >
                    {pm.states.map((s) => (
                      <option key={s.id} value={s.id}>
                        From: {s.id}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={`Transition ${tr.id} to state`}
                    value={tr.toState}
                    onChange={(e) =>
                      patchMachine((cur) => ({
                        ...cur,
                        transitions: cur.transitions.map((c, i) =>
                          i === tIdx ? { ...c, toState: e.target.value } : c,
                        ),
                      }))
                    }
                  >
                    {pm.states.map((s) => (
                      <option key={s.id} value={s.id}>
                        To: {s.id}
                      </option>
                    ))}
                  </select>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 4,
                    marginBottom: 4,
                  }}
                >
                  <input
                    type="text"
                    aria-label={`Transition ${tr.id} action label`}
                    placeholder="Action label (e.g. Unlock Chest)"
                    value={tr.actionLabel ?? ''}
                    onChange={(e) =>
                      patchMachine((cur) => ({
                        ...cur,
                        transitions: cur.transitions.map((c, i) =>
                          i === tIdx ? { ...c, actionLabel: e.target.value || undefined } : c,
                        ),
                      }))
                    }
                  />
                  <input
                    type="text"
                    aria-label={`Transition ${tr.id} narration`}
                    placeholder="Transition narration…"
                    value={tr.narration ?? ''}
                    onChange={(e) =>
                      patchMachine((cur) => ({
                        ...cur,
                        transitions: cur.transitions.map((c, i) =>
                          i === tIdx ? { ...c, narration: e.target.value || undefined } : c,
                        ),
                      }))
                    }
                  />
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 4,
                    marginBottom: 4,
                  }}
                >
                  <input
                    type="text"
                    aria-label={`Transition ${tr.id} required items`}
                    placeholder="Requires items (csv)"
                    value={(tr.requiresItems ?? []).join(', ')}
                    onChange={(e) =>
                      patchMachine((cur) => ({
                        ...cur,
                        transitions: cur.transitions.map((c, i) =>
                          i === tIdx ? { ...c, requiresItems: parseCsvIds(e.target.value) } : c,
                        ),
                      }))
                    }
                  />
                  <input
                    type="text"
                    aria-label={`Transition ${tr.id} grants items`}
                    placeholder="Grants items (csv)"
                    value={(tr.grantsItems ?? []).join(', ')}
                    onChange={(e) =>
                      patchMachine((cur) => ({
                        ...cur,
                        transitions: cur.transitions.map((c, i) =>
                          i === tIdx ? { ...c, grantsItems: parseCsvIds(e.target.value) } : c,
                        ),
                      }))
                    }
                  />
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 4,
                  }}
                >
                  <input
                    type="text"
                    aria-label={`Transition ${tr.id} sets flags`}
                    placeholder="Sets flags (csv)"
                    value={(tr.setsFlags ?? []).join(', ')}
                    onChange={(e) =>
                      patchMachine((cur) => ({
                        ...cur,
                        transitions: cur.transitions.map((c, i) =>
                          i === tIdx ? { ...c, setsFlags: parseCsvIds(e.target.value) } : c,
                        ),
                      }))
                    }
                  />
                  <input
                    type="text"
                    aria-label={`Transition ${tr.id} consumes items`}
                    placeholder="Consumes items (csv)"
                    value={(tr.consumesItems ?? []).join(', ')}
                    onChange={(e) =>
                      patchMachine((cur) => ({
                        ...cur,
                        transitions: cur.transitions.map((c, i) =>
                          i === tIdx ? { ...c, consumesItems: parseCsvIds(e.target.value) } : c,
                        ),
                      }))
                    }
                  />
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
};
