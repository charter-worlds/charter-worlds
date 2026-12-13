// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/DialogueAuthoringPanel.tsx
// Accessible Studio editor for project.rpg.dialogues (nodes, branching choices, flags, skill checks)
// paired with live 5-pass auditTownReachability() diagnostics.

import React, { useMemo, useState } from 'react';
import {
  slugifyId,
  type ProjectRpgConfig,
  type RpgDialogueChoice,
  type RpgDialogueDefinition,
  type RpgDialogueNode,
  type WalkWorldProject,
} from '../../shared/schema.js';
import { auditTownReachability } from '../../shared/town-audit.js';

export interface DialogueAuthoringPanelProps {
  project: WalkWorldProject;
  onChangeProject(next: WalkWorldProject): void;
}

function createDefaultRpgConfig(): ProjectRpgConfig {
  return {
    enabled: true,
    seed: 42,
    rulesetId: 'standard-v1',
    playerName: 'Traveler',
    savePersistence: 'opt-in-browser',
    dialogues: [],
    items: [],
    quests: [],
  };
}

function getChoiceRequiredFlag(choice: RpgDialogueChoice): string {
  if (!choice.condition) return '';
  const t = choice.condition.type.trim().toLowerCase();
  if (t !== 'has-flag' && t !== 'flag-set' && t !== 'has-global') return '';
  const val = choice.condition.params.id ?? choice.condition.params.flag ?? choice.condition.params.key;
  return typeof val === 'string' ? val : '';
}

function getChoiceSetFlag(choice: RpgDialogueChoice): string {
  const eff = choice.effects?.find((e) => e.type === 'set-flag' || e.type === 'set-global');
  if (!eff) return '';
  const val = eff.params.key ?? eff.params.flag ?? eff.params.id;
  return typeof val === 'string' ? val : '';
}

function getNodeTextString(node: RpgDialogueNode): string {
  if (typeof node.text === 'string') return node.text;
  return node.text.map((b) => b.text).join('\n');
}

export const DialogueAuthoringPanel: React.FC<DialogueAuthoringPanelProps> = ({
  project,
  onChangeProject,
}) => {
  const dialogues = useMemo(() => project.rpg?.dialogues ?? [], [project.rpg?.dialogues]);
  const [selectedDialogueId, setSelectedDialogueId] = useState<string>('');
  const [newDialogueName, setNewDialogueName] = useState<string>('');

  const activeDialogue =
    dialogues.find((d) => d.id === selectedDialogueId) ?? dialogues[0] ?? null;

  const audit = useMemo(() => auditTownReachability(project), [project]);
  const errorFindings = audit.findings.filter((f) => f.severity === 'error');
  const warningFindings = audit.findings.filter((f) => f.severity === 'warning');

  const updateRpg = (updater: (cur: ProjectRpgConfig) => ProjectRpgConfig) => {
    const base = project.rpg ?? createDefaultRpgConfig();
    onChangeProject({
      ...project,
      rpg: updater(base),
    });
  };

  const updateDialogue = (
    dialogueId: string,
    updater: (dlg: RpgDialogueDefinition) => RpgDialogueDefinition,
  ) => {
    updateRpg((rpg) => ({
      ...rpg,
      dialogues: rpg.dialogues.map((d) => (d.id === dialogueId ? updater(d) : d)),
    }));
  };

  const handleToggleRpg = (enabled: boolean) => {
    updateRpg((rpg) => ({ ...rpg, enabled }));
  };

  const handleCreateDialogue = () => {
    const baseId = slugifyId(newDialogueName.trim() || `dialogue-${dialogues.length + 1}`, 'dialogue');
    let id = baseId;
    let suffix = 2;
    while (dialogues.some((d) => d.id === id)) {
      id = `${baseId}-${suffix++}`;
    }
    const speakerName = newDialogueName.trim() || 'Traveler';
    const created: RpgDialogueDefinition = {
      id,
      speakers: [speakerName],
      entryNodeId: 'greet',
      nodes: {
        greet: {
          id: 'greet',
          speaker: speakerName,
          text: 'Mind your step along the stones.',
          choices: [
            {
              id: 'ask-more',
              text: 'Tell me about this place.',
              nextNodeId: 'reply',
            },
          ],
        },
        reply: {
          id: 'reply',
          speaker: speakerName,
          text: 'The lantern stays lit until the threshold opens.',
        },
      },
    };
    updateRpg((rpg) => ({
      ...rpg,
      enabled: true,
      dialogues: [...rpg.dialogues, created],
    }));
    setSelectedDialogueId(created.id);
    setNewDialogueName('');
  };

  const handleDeleteDialogue = (dialogueId: string) => {
    updateRpg((rpg) => ({
      ...rpg,
      dialogues: rpg.dialogues.filter((d) => d.id !== dialogueId),
    }));
    if (selectedDialogueId === dialogueId) {
      setSelectedDialogueId('');
    }
  };

  const handleAddNode = (dlg: RpgDialogueDefinition) => {
    let idx = Object.keys(dlg.nodes).length + 1;
    let nodeId = `node-${idx}`;
    while (dlg.nodes[nodeId]) {
      idx += 1;
      nodeId = `node-${idx}`;
    }
    const nextNode: RpgDialogueNode = {
      id: nodeId,
      speaker: dlg.speakers[0] ?? 'Speaker',
      text: 'New dialogue beat.',
    };
    updateDialogue(dlg.id, (cur) => ({
      ...cur,
      nodes: { ...cur.nodes, [nodeId]: nextNode },
    }));
  };

  const handleDeleteNode = (dlg: RpgDialogueDefinition, nodeId: string) => {
    if (nodeId === dlg.entryNodeId) return;
    updateDialogue(dlg.id, (cur) => {
      const nextNodes: Record<string, RpgDialogueNode> = {};
      for (const [k, node] of Object.entries(cur.nodes)) {
        if (k === nodeId) continue;
        nextNodes[k] = {
          ...node,
          nextNodeId: node.nextNodeId === nodeId ? undefined : node.nextNodeId,
          choices: node.choices?.filter((c) => c.nextNodeId !== nodeId),
        };
      }
      return { ...cur, nodes: nextNodes };
    });
  };

  const handleAddChoice = (dlg: RpgDialogueDefinition, nodeId: string) => {
    const node = dlg.nodes[nodeId];
    if (!node) return;
    const nodeIds = Object.keys(dlg.nodes);
    const defaultTarget = nodeIds.find((id) => id !== nodeId) ?? nodeId;
    const existing = node.choices ?? [];
    const choiceId = `choice-${existing.length + 1}-${Date.now().toString(36).slice(-3)}`;
    const nextChoice: RpgDialogueChoice = {
      id: choiceId,
      text: 'Continue…',
      nextNodeId: defaultTarget,
    };
    updateDialogue(dlg.id, (cur) => ({
      ...cur,
      nodes: {
        ...cur.nodes,
        [nodeId]: {
          ...cur.nodes[nodeId]!,
          choices: [...(cur.nodes[nodeId]!.choices ?? []), nextChoice],
        },
      },
    }));
  };

  const updateChoice = (
    dlgId: string,
    nodeId: string,
    choiceIdx: number,
    updater: (choice: RpgDialogueChoice) => RpgDialogueChoice,
  ) => {
    updateDialogue(dlgId, (cur) => {
      const targetNode = cur.nodes[nodeId];
      if (!targetNode?.choices) return cur;
      return {
        ...cur,
        nodes: {
          ...cur.nodes,
          [nodeId]: {
            ...targetNode,
            choices: targetNode.choices.map((c, i) => (i === choiceIdx ? updater(c) : c)),
          },
        },
      };
    });
  };

  const nodeIds = activeDialogue ? Object.keys(activeDialogue.nodes) : [];

  return (
    <div className="subcard" style={{ marginTop: 12 }}>
      <div className="subcard-header">
        <span>Living Worlds RPG &amp; Dialogues ({dialogues.length})</span>
        <span
          className={`pill ${
            errorFindings.length > 0 ? 'warn' : warningFindings.length > 0 ? 'sky' : 'emerald'
          }`}
        >
          {errorFindings.length > 0
            ? `${errorFindings.length} Audit Error(s)`
            : warningFindings.length > 0
              ? `${warningFindings.length} Warning(s)`
              : 'Audit Clean'}
        </span>
      </div>

      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, marginBottom: 8 }}>
        <input
          type="checkbox"
          checked={project.rpg?.enabled === true}
          onChange={(e) => handleToggleRpg(e.target.checked)}
        />
        Enable in-browser RPG runtime &amp; dialogue drawers
      </label>

      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        <input
          type="text"
          aria-label="New dialogue name or ID"
          placeholder="New dialogue name (e.g. pilgrim-intro)"
          value={newDialogueName}
          onChange={(e) => setNewDialogueName(e.target.value)}
        />
        <button
          type="button"
          className="sm"
          style={{ whiteSpace: 'nowrap' }}
          onClick={handleCreateDialogue}
        >
          + Dialogue
        </button>
      </div>

      {dialogues.length > 0 && activeDialogue && (
        <>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}>
            <select
              aria-label="Select dialogue to edit"
              value={activeDialogue.id}
              onChange={(e) => setSelectedDialogueId(e.target.value)}
              style={{ flex: 1 }}
            >
              {dialogues.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.id} ({Object.keys(d.nodes).length} nodes)
                </option>
              ))}
            </select>
            <button
              type="button"
              className="sm"
              onClick={() => handleAddNode(activeDialogue)}
            >
              + Node
            </button>
            <button
              type="button"
              className="danger sm"
              aria-label={`Delete dialogue ${activeDialogue.id}`}
              onClick={() => handleDeleteDialogue(activeDialogue.id)}
            >
              Delete
            </button>
          </div>

          <div className="field-group" style={{ marginBottom: 8 }}>
            <label className="field-label" htmlFor={`dlg-entry-${activeDialogue.id}`}>
              Entry Node
            </label>
            <select
              id={`dlg-entry-${activeDialogue.id}`}
              value={activeDialogue.entryNodeId}
              onChange={(e) =>
                updateDialogue(activeDialogue.id, (cur) => ({
                  ...cur,
                  entryNodeId: e.target.value,
                }))
              }
            >
              {nodeIds.map((nid) => (
                <option key={nid} value={nid}>
                  {nid}
                </option>
              ))}
            </select>
          </div>

          {nodeIds.map((nid) => {
            const node = activeDialogue.nodes[nid]!;
            const choices = node.choices ?? [];
            const isEntry = nid === activeDialogue.entryNodeId;
            return (
              <div
                key={nid}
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
                    Node <code>{nid}</code> {isEntry ? <span className="pill sky">entry</span> : null}
                  </span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className="sm"
                      onClick={() => handleAddChoice(activeDialogue, nid)}
                    >
                      + Choice
                    </button>
                    {!isEntry && (
                      <button
                        type="button"
                        className="ghost sm"
                        aria-label={`Delete node ${nid}`}
                        onClick={() => handleDeleteNode(activeDialogue, nid)}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>

                <div className="field-group" style={{ marginBottom: 5 }}>
                  <label className="field-label" htmlFor={`dlg-spk-${activeDialogue.id}-${nid}`}>
                    Speaker
                  </label>
                  <input
                    id={`dlg-spk-${activeDialogue.id}-${nid}`}
                    type="text"
                    value={node.speaker ?? ''}
                    onChange={(e) =>
                      updateDialogue(activeDialogue.id, (cur) => ({
                        ...cur,
                        nodes: {
                          ...cur.nodes,
                          [nid]: { ...cur.nodes[nid]!, speaker: e.target.value || undefined },
                        },
                      }))
                    }
                  />
                </div>

                <div className="field-group" style={{ marginBottom: 5 }}>
                  <label className="field-label" htmlFor={`dlg-txt-${activeDialogue.id}-${nid}`}>
                    Dialogue Line
                  </label>
                  <textarea
                    id={`dlg-txt-${activeDialogue.id}-${nid}`}
                    style={{ minHeight: 42 }}
                    value={getNodeTextString(node)}
                    onChange={(e) =>
                      updateDialogue(activeDialogue.id, (cur) => ({
                        ...cur,
                        nodes: {
                          ...cur.nodes,
                          [nid]: { ...cur.nodes[nid]!, text: e.target.value },
                        },
                      }))
                    }
                  />
                </div>

                {choices.map((ch, cIdx) => {
                  const reqFlag = getChoiceRequiredFlag(ch);
                  const setFlag = getChoiceSetFlag(ch);
                  const hasSkill = Boolean(ch.skillCheck);
                  return (
                    <div
                      key={ch.id}
                      style={{
                        padding: 5,
                        marginTop: 5,
                        borderRadius: 4,
                        border: '1px solid var(--border)',
                        background: 'rgba(255, 255, 255, 0.02)',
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
                        <span style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                          Choice #{cIdx + 1}
                        </span>
                        <button
                          type="button"
                          className="ghost sm"
                          aria-label={`Remove choice ${cIdx + 1} from ${nid}`}
                          onClick={() =>
                            updateDialogue(activeDialogue.id, (cur) => ({
                              ...cur,
                              nodes: {
                                ...cur.nodes,
                                [nid]: {
                                  ...cur.nodes[nid]!,
                                  choices: (cur.nodes[nid]!.choices ?? []).filter(
                                    (_, i) => i !== cIdx,
                                  ),
                                },
                              },
                            }))
                          }
                        >
                          ✕
                        </button>
                      </div>

                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '1.4fr 1fr',
                          gap: 5,
                          marginBottom: 4,
                        }}
                      >
                        <input
                          type="text"
                          aria-label={`Choice ${cIdx + 1} label on ${nid}`}
                          value={ch.text}
                          onChange={(e) =>
                            updateChoice(activeDialogue.id, nid, cIdx, (prev) => ({
                              ...prev,
                              text: e.target.value,
                            }))
                          }
                        />
                        <select
                          aria-label={`Choice ${cIdx + 1} target node on ${nid}`}
                          value={ch.nextNodeId}
                          onChange={(e) =>
                            updateChoice(activeDialogue.id, nid, cIdx, (prev) => ({
                              ...prev,
                              nextNodeId: e.target.value,
                            }))
                          }
                        >
                          {nodeIds.map((targetId) => (
                            <option key={targetId} value={targetId}>
                              → {targetId}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '1fr 1fr',
                          gap: 5,
                          marginBottom: 4,
                        }}
                      >
                        <input
                          type="text"
                          aria-label={`Choice ${cIdx + 1} required flag on ${nid}`}
                          placeholder="Requires flag (optional)"
                          value={reqFlag}
                          onChange={(e) => {
                            const val = e.target.value.trim();
                            updateChoice(activeDialogue.id, nid, cIdx, (prev) => ({
                              ...prev,
                              condition: val
                                ? { type: 'has-flag', params: { id: val } }
                                : undefined,
                            }));
                          }}
                        />
                        <input
                          type="text"
                          aria-label={`Choice ${cIdx + 1} sets flag on ${nid}`}
                          placeholder="Sets flag (optional)"
                          value={setFlag}
                          onChange={(e) => {
                            const val = e.target.value.trim();
                            updateChoice(activeDialogue.id, nid, cIdx, (prev) => {
                              const others = (prev.effects ?? []).filter(
                                (ef) => ef.type !== 'set-flag' && ef.type !== 'set-global',
                              );
                              const nextEffects = val
                                ? [...others, { type: 'set-flag', params: { key: val, value: true } }]
                                : others;
                              return {
                                ...prev,
                                effects: nextEffects.length > 0 ? nextEffects : undefined,
                              };
                            });
                          }}
                        />
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10.5 }}>
                          <input
                            type="checkbox"
                            checked={hasSkill}
                            onChange={(e) =>
                              updateChoice(activeDialogue.id, nid, cIdx, (prev) => ({
                                ...prev,
                                skillCheck: e.target.checked
                                  ? { expression: '1d20+2', dc: 12, retryable: true }
                                  : undefined,
                              }))
                            }
                          />
                          Dice check
                        </label>
                        {ch.skillCheck && (
                          <>
                            <input
                              type="text"
                              aria-label={`Choice ${cIdx + 1} dice expression on ${nid}`}
                              style={{ width: 82 }}
                              value={ch.skillCheck.expression}
                              onChange={(e) =>
                                updateChoice(activeDialogue.id, nid, cIdx, (prev) => ({
                                  ...prev,
                                  skillCheck: prev.skillCheck
                                    ? { ...prev.skillCheck, expression: e.target.value }
                                    : undefined,
                                }))
                              }
                            />
                            <input
                              type="number"
                              aria-label={`Choice ${cIdx + 1} DC on ${nid}`}
                              style={{ width: 54 }}
                              min={1}
                              max={100}
                              value={ch.skillCheck.dc}
                              onChange={(e) => {
                                const dc = Number(e.target.value);
                                if (!Number.isFinite(dc)) return;
                                updateChoice(activeDialogue.id, nid, cIdx, (prev) => ({
                                  ...prev,
                                  skillCheck: prev.skillCheck
                                    ? { ...prev.skillCheck, dc: Math.max(1, Math.min(100, Math.round(dc))) }
                                    : undefined,
                                }));
                              }}
                            />
                            <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10.5 }}>
                              <input
                                type="checkbox"
                                checked={ch.skillCheck.retryable}
                                onChange={(e) =>
                                  updateChoice(activeDialogue.id, nid, cIdx, (prev) => ({
                                    ...prev,
                                    skillCheck: prev.skillCheck
                                      ? { ...prev.skillCheck, retryable: e.target.checked }
                                      : undefined,
                                  }))
                                }
                              />
                              Retryable
                            </label>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </>
      )}

      {(errorFindings.length > 0 || warningFindings.length > 0) && (
        <div style={{ marginTop: 8 }}>
          {[...errorFindings, ...warningFindings].slice(0, 5).map((f, idx) => (
            <div
              key={`${f.code}-${idx}`}
              className={`lint-item ${f.severity === 'error' ? 'error' : 'warning'}`}
            >
              <strong>{f.code}:</strong> {f.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
