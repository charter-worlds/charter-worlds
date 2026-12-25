// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/inspector/CastRulesTab.tsx
// Room Inspector Tab 2: Occupants, Causal Rules, Interactables, Landmarks, and Connected Exits.

import React, { useEffect } from 'react';
import type {
  CausalRuleSpec,
  ExitEdge,
  RoomInteractable,
  RoomLandmark,
  RoomNode,
  RoomOccupant,
  SpdxAssetLicense,
  WalkWorldProject,
} from '../../../shared/schema.js';
import type { TownAuditFinding } from '../../../shared/town-audit.js';
import type { StudioAuditFocusTarget } from '../../audit-navigation.js';
import { OccupantCombatConfigSection } from '../CharacterAuthoringPanel.js';
import { DialogueAuthoringPanel } from '../DialogueAuthoringPanel.js';
import { ItemsAndQuestsPanel } from '../ItemsAndQuestsPanel.js';

export interface CastRulesTabProps {
  project: WalkWorldProject;
  room: RoomNode;
  roomExits: ExitEdge[];
  auditFocusTarget?: StudioAuditFocusTarget | null;
  onFocusAuditFinding?: (finding: TownAuditFinding) => void;
  onChangeProject(next: WalkWorldProject): void;
  onUpdateRoom(updater: (r: RoomNode) => RoomNode): void;
  onAddInteractable(): void;
  onAddOccupant(): void;
  onUploadNodeVoice?: (params: {
    dialogueId: string;
    nodeId: string;
    file: File;
    voiceId?: string;
    speed?: number;
    license?: SpdxAssetLicense;
  }) => Promise<void>;
}

export const CastRulesTab: React.FC<CastRulesTabProps> = ({
  project,
  room,
  roomExits,
  auditFocusTarget,
  onFocusAuditFinding,
  onChangeProject,
  onUpdateRoom,
  onAddInteractable,
  onAddOccupant,
  onUploadNodeVoice,
}) => {
  const dialogues = project.rpg?.dialogues ?? [];
  const items = project.rpg?.items ?? [];

  useEffect(() => {
    if (!auditFocusTarget?.nonce) return;
    const targetId = auditFocusTarget.occupantId
      ? `cast-occ-card-${auditFocusTarget.occupantId}`
      : auditFocusTarget.interactableId
        ? `cast-ia-card-${auditFocusTarget.interactableId}`
        : auditFocusTarget.exitId
          ? `cast-exit-card-${auditFocusTarget.exitId}`
          : null;
    if (!targetId) return;
    const el = document.getElementById(targetId);
    if (el) {
      const reduceMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
      el.focus();
    }
  }, [
    auditFocusTarget?.nonce,
    auditFocusTarget?.occupantId,
    auditFocusTarget?.interactableId,
    auditFocusTarget?.exitId,
  ]);
  const addLandmark = () => {
    const lm: RoomLandmark = {
      id: `lm-${Date.now().toString(36)}`,
      name: 'New Landmark',
      visualPrompt: 'a distinctive weathered stone focal structure',
      distanceHint: 'far',
    };
    onUpdateRoom((r) => ({ ...r, landmarks: [...r.landmarks, lm] }));
  };

  const addRule = () => {
    const rule: CausalRuleSpec = {
      id: `rule-${Date.now().toString(36)}`,
      triggerSubject: room.landmarks[0]?.name ?? 'the far focal structure',
      effectDescription: 'nearby practical lanterns brighten with warm golden flame and a soft oil crackle',
      spawnFarFromPlayer: true,
      enabled: true,
    };
    onUpdateRoom((r) => ({
      ...r,
      neural: { ...r.neural, causalRules: [...r.neural.causalRules, rule] },
    }));
  };

  return (
    <>
      <div className="subcard-header">
        <span>Occupants ({room.occupants.length})</span>
        <button type="button" className="sm" onClick={onAddOccupant}>
          + Occupant
        </button>
      </div>
      {room.occupants.map((occ, idx) => (
        <div
          key={occ.id}
          id={`cast-occ-card-${occ.id}`}
          tabIndex={-1}
          className={`subcard${auditFocusTarget?.occupantId === occ.id ? ' audit-focus-highlight' : ''}`}
        >
          <div className="subcard-header">
            <span>{occ.name}</span>
            <button
              type="button"
              className="ghost sm"
              aria-label={`Remove occupant ${occ.name}`}
              onClick={() =>
                onUpdateRoom((r) => {
                  const nextOccupants = r.occupants.filter((_, i) => i !== idx);
                  const splat = r.neural.bakedSplat;
                  if (!splat?.occupantAnchors || !(occ.id in splat.occupantAnchors)) {
                    return { ...r, occupants: nextOccupants };
                  }
                  const nextAnchors = { ...splat.occupantAnchors };
                  delete nextAnchors[occ.id];
                  return {
                    ...r,
                    occupants: nextOccupants,
                    neural: {
                      ...r.neural,
                      bakedSplat: {
                        ...splat,
                        occupantAnchors:
                          Object.keys(nextAnchors).length > 0 ? nextAnchors : undefined,
                      },
                    },
                  };
                })
              }
            >
              ✕
            </button>
          </div>
          <div className="field-row" style={{ marginBottom: 6 }}>
            <input
              type="text"
              aria-label={`Occupant ${idx + 1} name`}
              value={occ.name}
              onChange={(e) =>
                onUpdateRoom((r) => ({
                  ...r,
                  occupants: r.occupants.map((o, i) =>
                    i === idx ? { ...o, name: e.target.value } : o,
                  ),
                }))
              }
            />
            <select
              aria-label={`Occupant ${idx + 1} role`}
              value={occ.role}
              onChange={(e) =>
                onUpdateRoom((r) => ({
                  ...r,
                  occupants: r.occupants.map((o, i) =>
                    i === idx ? { ...o, role: e.target.value as RoomOccupant['role'] } : o,
                  ),
                }))
              }
            >
              <option value="npc">npc</option>
              <option value="merchant">merchant</option>
              <option value="guard">guard</option>
              <option value="companion">companion</option>
              <option value="hostile">hostile</option>
            </select>
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor={`occ-app-${occ.id}`}>
              Visual Appearance
            </label>
            <textarea
              id={`occ-app-${occ.id}`}
              style={{ minHeight: 46 }}
              value={occ.appearancePrompt}
              onChange={(e) =>
                onUpdateRoom((r) => ({
                  ...r,
                  occupants: r.occupants.map((o, i) =>
                    i === idx ? { ...o, appearancePrompt: e.target.value } : o,
                  ),
                }))
              }
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor={`occ-greet-${occ.id}`}>
              Greeting Line (HUD Subtitle + Diegetic Prompt)
            </label>
            <input
              id={`occ-greet-${occ.id}`}
              type="text"
              value={occ.greetingDialogue ?? ''}
              onChange={(e) =>
                onUpdateRoom((r) => ({
                  ...r,
                  occupants: r.occupants.map((o, i) =>
                    i === idx ? { ...o, greetingDialogue: e.target.value || undefined } : o,
                  ),
                }))
              }
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor={`occ-cast-dlg-${occ.id}`}>
              Bound Dialogue Graph
            </label>
            <select
              id={`occ-cast-dlg-${occ.id}`}
              value={occ.dialogueId ?? ''}
              onChange={(e) => {
                const nextDlgId = e.target.value || undefined;
                onUpdateRoom((r) => {
                  const nextOccupants = r.occupants.map((o, i) =>
                    i === idx ? { ...o, dialogueId: nextDlgId } : o,
                  );
                  const splat = r.neural.bakedSplat;
                  if (!splat?.occupantAnchors?.[occ.id]) {
                    return { ...r, occupants: nextOccupants };
                  }
                  return {
                    ...r,
                    occupants: nextOccupants,
                    neural: {
                      ...r.neural,
                      bakedSplat: {
                        ...splat,
                        occupantAnchors: {
                          ...splat.occupantAnchors,
                          [occ.id]: {
                            ...splat.occupantAnchors[occ.id]!,
                            dialogueId: nextDlgId,
                          },
                        },
                      },
                    },
                  };
                });
              }}
            >
              <option value="">None (greeting line only)</option>
              {dialogues.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.id} ({Object.keys(d.nodes).length} nodes)
                </option>
              ))}
            </select>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5 }}>
            <input
              type="checkbox"
              checked={occ.waitForTrigger}
              onChange={(e) =>
                onUpdateRoom((r) => ({
                  ...r,
                  occupants: r.occupants.map((o, i) =>
                    i === idx ? { ...o, waitForTrigger: e.target.checked } : o,
                  ),
                }))
              }
            />
            Append “who waits until a rule is triggered”
          </label>
          <OccupantCombatConfigSection
            occ={occ}
            items={items}
            idPrefix="cast"
            onPatchOccupant={(updater) =>
              onUpdateRoom((r) => ({
                ...r,
                occupants: r.occupants.map((o, i) => (i === idx ? updater(o) : o)),
              }))
            }
          />
        </div>
      ))}

      <DialogueAuthoringPanel
        project={project}
        onChangeProject={onChangeProject}
        focusDialogueId={auditFocusTarget?.dialogueId}
        focusNodeId={auditFocusTarget?.nodeId}
        focusNonce={auditFocusTarget?.nonce}
        onFocusAuditFinding={onFocusAuditFinding}
        onUploadNodeVoice={onUploadNodeVoice}
      />

      <ItemsAndQuestsPanel
        project={project}
        onChangeProject={onChangeProject}
        focusItemId={auditFocusTarget?.itemId}
        focusQuestId={auditFocusTarget?.questId}
        focusNonce={auditFocusTarget?.nonce}
        onFocusAuditFinding={onFocusAuditFinding}
      />

      <div className="subcard-header" style={{ marginTop: 12 }}>
        <span>Causal Rules ({room.neural.causalRules.length})</span>
        <button type="button" className="sm" onClick={addRule}>
          + Rule
        </button>
      </div>
      {room.neural.causalRules.map((rule, idx) => (
        <div key={rule.id} className="subcard">
          <div className="subcard-header">
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={rule.enabled}
                onChange={(e) =>
                  onUpdateRoom((r) => ({
                    ...r,
                    neural: {
                      ...r.neural,
                      causalRules: r.neural.causalRules.map((c, i) =>
                        i === idx ? { ...c, enabled: e.target.checked } : c,
                      ),
                    },
                  }))
                }
              />
              Rule: Approaching…
            </label>
            <button
              type="button"
              className="ghost sm"
              aria-label={`Remove causal rule ${idx + 1}`}
              onClick={() =>
                onUpdateRoom((r) => ({
                  ...r,
                  neural: {
                    ...r.neural,
                    causalRules: r.neural.causalRules.filter((_, i) => i !== idx),
                  },
                }))
              }
            >
              ✕
            </button>
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor={`rule-subj-${rule.id}`}>
              Trigger Subject
            </label>
            <input
              id={`rule-subj-${rule.id}`}
              type="text"
              value={rule.triggerSubject}
              onChange={(e) =>
                onUpdateRoom((r) => ({
                  ...r,
                  neural: {
                    ...r.neural,
                    causalRules: r.neural.causalRules.map((c, i) =>
                      i === idx ? { ...c, triggerSubject: e.target.value } : c,
                    ),
                  },
                }))
              }
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor={`rule-eff-${rule.id}`}>
              Physical Effect
            </label>
            <textarea
              id={`rule-eff-${rule.id}`}
              style={{ minHeight: 44 }}
              value={rule.effectDescription}
              onChange={(e) =>
                onUpdateRoom((r) => ({
                  ...r,
                  neural: {
                    ...r.neural,
                    causalRules: r.neural.causalRules.map((c, i) =>
                      i === idx ? { ...c, effectDescription: e.target.value } : c,
                    ),
                  },
                }))
              }
            />
          </div>
        </div>
      ))}

      <div className="subcard-header" style={{ marginTop: 12 }}>
        <span>Interactables ({room.interactables.length})</span>
        <button type="button" className="sm" onClick={onAddInteractable}>
          + Prop
        </button>
      </div>
      {room.interactables.map((ia, idx) => (
        <div
          key={ia.id}
          id={`cast-ia-card-${ia.id}`}
          tabIndex={-1}
          className={`subcard${auditFocusTarget?.interactableId === ia.id ? ' audit-focus-highlight' : ''}`}
        >
          <div className="subcard-header">
            <span>{ia.name}</span>
            <button
              type="button"
              className="ghost sm"
              aria-label={`Remove interactable ${ia.name}`}
              onClick={() =>
                onUpdateRoom((r) => {
                  const nextInteractables = r.interactables.filter((_, i) => i !== idx);
                  const splat = r.neural.bakedSplat;
                  if (!splat?.hotspotAnchors || !(ia.id in splat.hotspotAnchors)) {
                    return { ...r, interactables: nextInteractables };
                  }
                  const nextAnchors = { ...splat.hotspotAnchors };
                  delete nextAnchors[ia.id];
                  return {
                    ...r,
                    interactables: nextInteractables,
                    neural: {
                      ...r.neural,
                      bakedSplat: {
                        ...splat,
                        hotspotAnchors:
                          Object.keys(nextAnchors).length > 0 ? nextAnchors : undefined,
                      },
                    },
                  };
                })
              }
            >
              ✕
            </button>
          </div>
          <div className="field-row" style={{ marginBottom: 6 }}>
            <input
              type="text"
              aria-label={`Interactable ${idx + 1} HUD label`}
              value={ia.actionLabel ?? ia.name}
              placeholder="HUD Button Label"
              onChange={(e) =>
                onUpdateRoom((r) => ({
                  ...r,
                  interactables: r.interactables.map((x, i) =>
                    i === idx ? { ...x, actionLabel: e.target.value, name: e.target.value } : x,
                  ),
                }))
              }
            />
            <select
              aria-label={`Interactable ${idx + 1} hotkey`}
              value={ia.actionKey ?? ''}
              onChange={(e) =>
                onUpdateRoom((r) => ({
                  ...r,
                  interactables: r.interactables.map((x, i) =>
                    i === idx
                      ? {
                          ...x,
                          actionKey: (e.target.value || undefined) as RoomInteractable['actionKey'],
                        }
                      : x,
                  ),
                }))
              }
            >
              <option value="">No hotkey</option>
              <option value="KeyE">[E]</option>
              <option value="KeyQ">[Q]</option>
              <option value="KeyR">[R]</option>
            </select>
          </div>
          <input
            type="text"
            aria-label={`Interactable ${idx + 1} impulse prompt`}
            placeholder="Mid-session 10x impulse prompt text"
            value={ia.impulsePrompt ?? ''}
            onChange={(e) =>
              onUpdateRoom((r) => ({
                ...r,
                interactables: r.interactables.map((x, i) =>
                  i === idx ? { ...x, impulsePrompt: e.target.value || undefined } : x,
                ),
              }))
            }
          />
        </div>
      ))}

      <div className="subcard-header" style={{ marginTop: 12 }}>
        <span>Landmarks ({room.landmarks.length})</span>
        <button type="button" className="sm" onClick={addLandmark}>
          + Landmark
        </button>
      </div>
      {room.landmarks.map((lm, idx) => (
        <div key={lm.id} className="subcard">
          <div className="subcard-header">
            <span>{lm.name}</span>
            <button
              type="button"
              className="ghost sm"
              aria-label={`Remove landmark ${lm.name}`}
              onClick={() =>
                onUpdateRoom((r) => ({
                  ...r,
                  landmarks: r.landmarks.filter((_, i) => i !== idx),
                }))
              }
            >
              ✕
            </button>
          </div>
          <input
            type="text"
            aria-label={`Landmark ${idx + 1} name`}
            style={{ marginBottom: 5 }}
            value={lm.name}
            onChange={(e) =>
              onUpdateRoom((r) => ({
                ...r,
                landmarks: r.landmarks.map((x, i) =>
                  i === idx ? { ...x, name: e.target.value } : x,
                ),
              }))
            }
          />
          <input
            type="text"
            aria-label={`Landmark ${idx + 1} visual prompt`}
            value={lm.visualPrompt}
            onChange={(e) =>
              onUpdateRoom((r) => ({
                ...r,
                landmarks: r.landmarks.map((x, i) =>
                  i === idx ? { ...x, visualPrompt: e.target.value } : x,
                ),
              }))
            }
          />
        </div>
      ))}

      <div className="subcard-header" style={{ marginTop: 12 }}>
        <span>Connected Exits ({roomExits.length})</span>
      </div>
      {roomExits.map((ex) => (
        <div
          key={ex.id}
          id={`cast-exit-card-${ex.id}`}
          tabIndex={-1}
          className={`subcard${auditFocusTarget?.exitId === ex.id ? ' audit-focus-highlight' : ''}`}
        >
          <div className="subcard-header">
            <span>
              {ex.transitionLabel} ({ex.kind})
            </span>
            <button
              type="button"
              className="ghost sm"
              aria-label={`Remove exit ${ex.transitionLabel}`}
              onClick={() =>
                onChangeProject({
                  ...project,
                  exits: project.exits.filter((e) => e.id !== ex.id),
                })
              }
            >
              ✕
            </button>
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor={`exit-portal-${ex.id}`}>
              Visual Portal Prompt
            </label>
            <input
              id={`exit-portal-${ex.id}`}
              type="text"
              value={ex.visualPortalPrompt}
              onChange={(e) =>
                onChangeProject({
                  ...project,
                  exits: project.exits.map((x) =>
                    x.id === ex.id ? { ...x, visualPortalPrompt: e.target.value } : x,
                  ),
                })
              }
            />
          </div>
          <div className="field-group" style={{ marginBottom: 0 }}>
            <label className="field-label" htmlFor={`exit-narr-${ex.id}`}>
              Threshold Transition Beat Narration
            </label>
            <input
              id={`exit-narr-${ex.id}`}
              type="text"
              value={ex.transitionNarration ?? ''}
              onChange={(e) =>
                onChangeProject({
                  ...project,
                  exits: project.exits.map((x) =>
                    x.id === ex.id
                      ? { ...x, transitionNarration: e.target.value || undefined }
                      : x,
                  ),
                })
              }
            />
          </div>
        </div>
      ))}
    </>
  );
};
