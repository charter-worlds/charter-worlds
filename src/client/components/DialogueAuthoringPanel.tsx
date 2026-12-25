// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/DialogueAuthoringPanel.tsx
// Accessible Studio editor for project.rpg.dialogues (nodes, branching choices, flags,
// quantity-aware has-item conditions, merchant barter-swap, skill checks, per-node voice stems
// with WebAudio preview, and copyable bake-voices CLI commands) paired with live 5-pass town-audit diagnostics.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  slugifyId,
  type ProjectRpgConfig,
  type RpgDialogueChoice,
  type RpgDialogueDefinition,
  type RpgDialogueNode,
  type SpdxAssetLicense,
  type WalkWorldProject,
} from '../../shared/schema.js';
import type { TownAuditFinding } from '../../shared/town-audit.js';
import { auditTownReachability } from '../../shared/town-audit.js';
import { voiceAssetUrl } from '../api.js';

export interface DialogueAuthoringPanelProps {
  project: WalkWorldProject;
  onChangeProject(next: WalkWorldProject): void;
  focusDialogueId?: string;
  focusNodeId?: string;
  focusNonce?: number;
  onFocusAuditFinding?: (finding: TownAuditFinding) => void;
  onUploadNodeVoice?: (params: {
    dialogueId: string;
    nodeId: string;
    file: File;
    voiceId?: string;
    speed?: number;
    license?: SpdxAssetLicense;
  }) => Promise<void>;
}

const KOKORO_VOICE_SUGGESTIONS = [
  'af_heart',
  'af_bella',
  'af_nicole',
  'am_fenrir',
  'am_michael',
  'bf_emma',
  'bm_george',
  'custom-upload',
] as const;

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

type AttitudeConditionKind =
  | 'min-trust'
  | 'max-fear'
  | 'min-admiration'
  | 'min-familiarity'
  | 'max-trust'
  | 'min-fear'
  | 'max-admiration'
  | 'max-familiarity';

type ChoiceConditionKind = 'none' | 'has-flag' | 'has-item' | AttitudeConditionKind;

const ATTITUDE_CONDITION_KINDS = new Set<string>([
  'min-trust',
  'max-fear',
  'min-admiration',
  'min-familiarity',
  'max-trust',
  'min-fear',
  'max-admiration',
  'max-familiarity',
]);

function isAttitudeConditionKind(kind: ChoiceConditionKind): kind is AttitudeConditionKind {
  return ATTITUDE_CONDITION_KINDS.has(kind);
}

function getChoiceConditionInfo(choice: RpgDialogueChoice): {
  kind: ChoiceConditionKind;
  targetId: string;
  minCount: number;
  threshold: number;
  entityId: string;
} {
  if (!choice.condition) {
    return { kind: 'none', targetId: '', minCount: 1, threshold: 0.25, entityId: '' };
  }
  const t = choice.condition.type.trim().toLowerCase();
  if (t === 'has-item' || t === 'inventory-has' || t === 'requires-item') {
    const id = String(
      choice.condition.params.id ??
        choice.condition.params.itemId ??
        choice.condition.params.item ??
        '',
    );
    const rawMin = Number(
      choice.condition.params.minCount ??
        choice.condition.params.count ??
        choice.condition.params.quantity ??
        1,
    );
    const minCount = Number.isFinite(rawMin) && rawMin >= 1 ? Math.floor(rawMin) : 1;
    return { kind: 'has-item', targetId: id, minCount, threshold: 0.25, entityId: '' };
  }
  if (t === 'has-flag' || t === 'flag-set' || t === 'has-global') {
    const val =
      choice.condition.params.id ?? choice.condition.params.flag ?? choice.condition.params.key;
    return {
      kind: 'has-flag',
      targetId: typeof val === 'string' ? val : '',
      minCount: 1,
      threshold: 0.25,
      entityId: '',
    };
  }
  if (ATTITUDE_CONDITION_KINDS.has(t)) {
    const rawVal = Number(
      choice.condition.params.value ??
        choice.condition.params.threshold ??
        choice.condition.params.min ??
        choice.condition.params.max ??
        0,
    );
    const threshold = Number.isFinite(rawVal) ? rawVal : 0;
    const rawNpc =
      choice.condition.params.entityId ??
      choice.condition.params.npcId ??
      choice.condition.params.speakerId ??
      choice.condition.params.targetId;
    return {
      kind: t as AttitudeConditionKind,
      targetId: '',
      minCount: 1,
      threshold,
      entityId: typeof rawNpc === 'string' ? rawNpc : '',
    };
  }
  return { kind: 'none', targetId: '', minCount: 1, threshold: 0.25, entityId: '' };
}

interface AttitudeEffectInfo {
  entityId: string;
  trust: number;
  fear: number;
  admiration: number;
  familiarity: number;
}

function getChoiceAttitudeEffect(choice: RpgDialogueChoice): AttitudeEffectInfo | null {
  const eff = choice.effects?.find((e) => e.type.trim().toLowerCase() === 'adjust-attitude');
  if (!eff) return null;
  const rawNpc =
    eff.params.entityId ?? eff.params.npcId ?? eff.params.speakerId ?? eff.params.targetId;
  const readNum = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return {
    entityId: typeof rawNpc === 'string' ? rawNpc : '',
    trust: readNum(eff.params.trust),
    fear: readNum(eff.params.fear),
    admiration: readNum(eff.params.admiration),
    familiarity: readNum(eff.params.familiarity),
  };
}

function getChoiceStartEncounterEffect(choice: RpgDialogueChoice): { targetId: string } | null {
  const eff = choice.effects?.find((e) => e.type.trim().toLowerCase() === 'start-encounter');
  if (!eff) return null;
  const raw = eff.params.targetId ?? eff.params.entityId ?? eff.params.hostileId;
  return { targetId: typeof raw === 'string' ? raw : '' };
}

function getChoicePacifyHostileEffect(choice: RpgDialogueChoice): { entityId: string } | null {
  const eff = choice.effects?.find((e) => e.type.trim().toLowerCase() === 'pacify-hostile');
  if (!eff) return null;
  const raw = eff.params.entityId ?? eff.params.npcId ?? eff.params.targetId;
  return { entityId: typeof raw === 'string' ? raw : '' };
}

function buildAttitudeEffectParams(info: AttitudeEffectInfo): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {};
  if (info.entityId.trim()) params.entityId = info.entityId.trim();
  if (info.trust !== 0) params.trust = Math.round(info.trust * 100) / 100;
  if (info.fear !== 0) params.fear = Math.round(info.fear * 100) / 100;
  if (info.admiration !== 0) params.admiration = Math.round(info.admiration * 100) / 100;
  if (info.familiarity !== 0) params.familiarity = Math.round(info.familiarity * 100) / 100;
  return params;
}

function getChoiceSetFlag(choice: RpgDialogueChoice): string {
  const eff = choice.effects?.find((e) => e.type === 'set-flag' || e.type === 'set-global');
  if (!eff) return '';
  const val = eff.params.key ?? eff.params.flag ?? eff.params.id;
  return typeof val === 'string' ? val : '';
}

interface BarterEffectInfo {
  takeItemId: string;
  takeCount: number;
  giveItemId: string;
  giveCount: number;
}

function getChoiceBarter(choice: RpgDialogueChoice): BarterEffectInfo | null {
  const eff = choice.effects?.find((e) => e.type.trim().toLowerCase() === 'barter-swap');
  if (!eff) return null;
  const takeItemId = String(
    eff.params.takeItemId ?? eff.params.costItemId ?? eff.params.take ?? '',
  );
  const rawTake = Number(eff.params.takeCount ?? eff.params.costCount ?? 1);
  const giveItemId = String(
    eff.params.giveItemId ?? eff.params.rewardItemId ?? eff.params.give ?? '',
  );
  const rawGive = Number(eff.params.giveCount ?? eff.params.rewardCount ?? 1);
  return {
    takeItemId,
    takeCount: Number.isFinite(rawTake) && rawTake >= 1 ? Math.floor(rawTake) : 1,
    giveItemId,
    giveCount: Number.isFinite(rawGive) && rawGive >= 1 ? Math.floor(rawGive) : 1,
  };
}

function getNodeTextString(node: RpgDialogueNode): string {
  if (typeof node.text === 'string') return node.text;
  return node.text.map((b) => b.text).join('\n');
}

export const DialogueAuthoringPanel: React.FC<DialogueAuthoringPanelProps> = ({
  project,
  onChangeProject,
  focusDialogueId,
  focusNodeId,
  focusNonce,
  onFocusAuditFinding,
  onUploadNodeVoice,
}) => {
  const dialogues = useMemo(() => project.rpg?.dialogues ?? [], [project.rpg?.dialogues]);
  const items = useMemo(() => project.rpg?.items ?? [], [project.rpg?.items]);
  const voiceStems = useMemo(() => project.rpg?.voiceStems ?? [], [project.rpg?.voiceStems]);
  const allNpcOptions = useMemo(() => {
    const seen = new Map<string, { id: string; label: string; role: string }>();
    for (const room of project.rooms) {
      for (const occ of room.occupants) {
        const eid = occ.engineEntityId ?? occ.id;
        if (!seen.has(eid)) {
          seen.set(eid, {
            id: eid,
            label: `${occ.name} (${occ.role}, ${room.name})`,
            role: occ.role,
          });
        }
      }
    }
    return [...seen.values()];
  }, [project.rooms]);
  const voiceStemById = useMemo(
    () => new Map(voiceStems.map((s) => [s.id, s])),
    [voiceStems],
  );

  const [selectedDialogueId, setSelectedDialogueId] = useState<string>('');
  const [newDialogueName, setNewDialogueName] = useState<string>('');
  const [uploadingNodeKey, setUploadingNodeKey] = useState<string | null>(null);
  const [playingNodeKey, setPlayingNodeKey] = useState<string | null>(null);
  const [voiceIdByNode, setVoiceIdByNode] = useState<Record<string, string>>({});
  const [voiceLicByNode, setVoiceLicByNode] = useState<Record<string, SpdxAssetLicense>>({});
  const [copiedBakeCmd, setCopiedBakeCmd] = useState(false);

  const voiceInputsRef = useRef<Record<string, HTMLInputElement | null>>({});
  const previewCtxRef = useRef<AudioContext | null>(null);
  const previewSourceRef = useRef<AudioBufferSourceNode | null>(null);

  useEffect(() => {
    if (!focusDialogueId || !focusNonce) return;
    if (dialogues.some((d) => d.id === focusDialogueId)) {
      setSelectedDialogueId(focusDialogueId);
    }
    const targetDomId = focusNodeId
      ? `dlg-node-card-${focusDialogueId}-${focusNodeId}`
      : `dlg-panel-root`;
    const timer = window.setTimeout(() => {
      const el = document.getElementById(targetDomId) ?? document.getElementById('dlg-panel-root');
      if (el) {
        const reduceMotion =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
        el.focus();
      }
    }, 30);
    return () => window.clearTimeout(timer);
  }, [dialogues, focusDialogueId, focusNodeId, focusNonce]);

  useEffect(() => {
    return () => {
      try {
        previewSourceRef.current?.stop();
      } catch {
        // ignore
      }
      previewSourceRef.current = null;
      if (previewCtxRef.current && previewCtxRef.current.state !== 'closed') {
        void previewCtxRef.current.close().catch(() => {});
      }
      previewCtxRef.current = null;
    };
  }, []);

  const stopVoicePreview = () => {
    try {
      previewSourceRef.current?.stop();
    } catch {
      // ignore
    }
    previewSourceRef.current = null;
    setPlayingNodeKey(null);
  };

  const playVoicePreview = async (nodeKey: string, url: string) => {
    stopVoicePreview();
    setPlayingNodeKey(nodeKey);
    try {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const arr = await resp.arrayBuffer();
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) {
        setPlayingNodeKey(null);
        return;
      }
      if (!previewCtxRef.current || previewCtxRef.current.state === 'closed') {
        previewCtxRef.current = new AudioCtor();
      }
      const ctx = previewCtxRef.current;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const decoded = await ctx.decodeAudioData(arr.slice(0));
      const src = ctx.createBufferSource();
      src.buffer = decoded;
      src.connect(ctx.destination);
      src.onended = () => {
        if (previewSourceRef.current === src) {
          previewSourceRef.current = null;
          setPlayingNodeKey(null);
        }
      };
      previewSourceRef.current = src;
      src.start();
    } catch {
      setPlayingNodeKey(null);
    }
  };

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
    const baseId = slugifyId(
      newDialogueName.trim() || `dialogue-${dialogues.length + 1}`,
      'dialogue',
    );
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

  const handleVoiceFile = async (dlgId: string, nid: string, file: File | undefined) => {
    if (!file || !onUploadNodeVoice) return;
    const nodeKey = `${dlgId}:${nid}`;
    setUploadingNodeKey(nodeKey);
    try {
      await onUploadNodeVoice({
        dialogueId: dlgId,
        nodeId: nid,
        file,
        voiceId: voiceIdByNode[nodeKey]?.trim() || 'af_heart',
        license: voiceLicByNode[nodeKey] ?? 'Apache-2.0',
      });
    } finally {
      setUploadingNodeKey(null);
    }
  };

  const nodeIds = activeDialogue ? Object.keys(activeDialogue.nodes) : [];
  const bakeVoicesCommand = `npx charter-worlds bake-voices ${project.id} --voice af_heart`;

  return (
    <div id="dlg-panel-root" tabIndex={-1} className="subcard" style={{ marginTop: 12 }}>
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

      <label
        style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, marginBottom: 8 }}
      >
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
            const nodeKey = `${activeDialogue.id}:${nid}`;
            const linkedStem = node.voiceCueId ? voiceStemById.get(node.voiceCueId) : undefined;
            const stemUrl = linkedStem
              ? voiceAssetUrl(project.id, linkedStem.relativePath, linkedStem.sha256)
              : null;
            const selectedVoiceId = voiceIdByNode[nodeKey] ?? linkedStem?.voiceId ?? 'af_heart';
            const selectedVoiceLic =
              voiceLicByNode[nodeKey] ?? linkedStem?.provenance?.license ?? 'Apache-2.0';

            const isFocusedNode =
              Boolean(focusDialogueId && focusDialogueId === activeDialogue.id) &&
              (!focusNodeId || focusNodeId === nid);

            return (
              <div
                key={nid}
                id={`dlg-node-card-${activeDialogue.id}-${nid}`}
                tabIndex={-1}
                className={isFocusedNode ? 'audit-focus-highlight' : undefined}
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
                    Node <code>{nid}</code>{' '}
                    {isEntry ? <span className="pill sky">entry</span> : null}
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
                    Dialogue Line (supports {'{emotion}'} / [pause:350ms] tags)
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

                {/* Per-Node Voice Stem Assignment & Preview */}
                <div
                  style={{
                    padding: 5,
                    marginBottom: 6,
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
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontSize: 10.5, fontWeight: 600 }}>
                      Voice Stem (.mp3 / .wav &le; 512 KiB)
                    </span>
                    {linkedStem && (
                      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                        {stemUrl && (
                          <button
                            type="button"
                            className="emerald sm"
                            aria-label={
                              playingNodeKey === nodeKey
                                ? `Stop voice preview for ${nid}`
                                : `Preview voice stem for ${nid}`
                            }
                            onClick={() => {
                              if (playingNodeKey === nodeKey) {
                                stopVoicePreview();
                              } else {
                                void playVoicePreview(nodeKey, stemUrl);
                              }
                            }}
                          >
                            {playingNodeKey === nodeKey ? '■ Stop' : '▶ Preview'}
                          </button>
                        )}
                        <button
                          type="button"
                          className="ghost sm"
                          aria-label={`Unlink voice stem from ${nid}`}
                          onClick={() => {
                            if (playingNodeKey === nodeKey) stopVoicePreview();
                            updateDialogue(activeDialogue.id, (cur) => ({
                              ...cur,
                              nodes: {
                                ...cur.nodes,
                                [nid]: { ...cur.nodes[nid]!, voiceCueId: undefined },
                              },
                            }));
                          }}
                        >
                          Unlink
                        </button>
                      </div>
                    )}
                  </div>

                  {linkedStem && (
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 4 }}>
                      <span className="pill emerald">
                        {(linkedStem.byteLength / 1024).toFixed(1)} KiB
                      </span>
                      <span className="pill">{linkedStem.voiceId}</span>
                      <span className="pill">
                        {linkedStem.mimeType === 'audio/mpeg' ? 'mp3' : 'wav'}
                      </span>
                      {linkedStem.provenance && (
                        <span className="pill sky">{linkedStem.provenance.license}</span>
                      )}
                    </div>
                  )}

                  {onUploadNodeVoice && (
                    <>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '1fr 1fr',
                          gap: 4,
                          marginBottom: 4,
                        }}
                      >
                        <div>
                          <label
                            className="field-label"
                            htmlFor={`dlg-voice-id-${activeDialogue.id}-${nid}`}
                          >
                            Kokoro Voice ID
                          </label>
                          <select
                            id={`dlg-voice-id-${activeDialogue.id}-${nid}`}
                            value={selectedVoiceId}
                            onChange={(e) =>
                              setVoiceIdByNode((prev) => ({
                                ...prev,
                                [nodeKey]: e.target.value,
                              }))
                            }
                          >
                            {!KOKORO_VOICE_SUGGESTIONS.includes(
                              selectedVoiceId as (typeof KOKORO_VOICE_SUGGESTIONS)[number],
                            ) && <option value={selectedVoiceId}>{selectedVoiceId}</option>}
                            {KOKORO_VOICE_SUGGESTIONS.map((vid) => (
                              <option key={vid} value={vid}>
                                {vid}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label
                            className="field-label"
                            htmlFor={`dlg-voice-lic-${activeDialogue.id}-${nid}`}
                          >
                            SPDX License
                          </label>
                          <select
                            id={`dlg-voice-lic-${activeDialogue.id}-${nid}`}
                            value={selectedVoiceLic}
                            onChange={(e) =>
                              setVoiceLicByNode((prev) => ({
                                ...prev,
                                [nodeKey]: e.target.value as SpdxAssetLicense,
                              }))
                            }
                          >
                            <option value="Apache-2.0">Apache-2.0</option>
                            <option value="CC0-1.0">CC0-1.0</option>
                            <option value="CC-BY-4.0">CC-BY-4.0</option>
                            <option value="MIT">MIT</option>
                            <option value="PROPRIETARY">PROPRIETARY</option>
                            <option value="CC-BY-NC-SA-4.0">CC-BY-NC-SA-4.0 (NC)</option>
                            <option value="UNSPECIFIED">UNSPECIFIED</option>
                          </select>
                        </div>
                      </div>

                      <input
                        ref={(el) => {
                          voiceInputsRef.current[nodeKey] = el;
                        }}
                        type="file"
                        accept="audio/wav,audio/mpeg,.wav,.mp3"
                        aria-label={`Upload pre-baked voice audio for node ${nid}`}
                        tabIndex={-1}
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          void handleVoiceFile(activeDialogue.id, nid, e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        className="sm"
                        disabled={uploadingNodeKey === nodeKey}
                        onClick={() => voiceInputsRef.current[nodeKey]?.click()}
                      >
                        {uploadingNodeKey === nodeKey
                          ? 'Normalizing -18 LUFS…'
                          : linkedStem
                            ? '⬆ Replace Voice (.wav/.mp3)'
                            : '⬆ Upload Voice (.wav/.mp3)'}
                      </button>
                    </>
                  )}
                </div>

                {choices.map((ch, cIdx) => {
                  const condInfo = getChoiceConditionInfo(ch);
                  const setFlag = getChoiceSetFlag(ch);
                  const barter = getChoiceBarter(ch);
                  const attitudeEff = getChoiceAttitudeEffect(ch);
                  const startEncounterEff = getChoiceStartEncounterEffect(ch);
                  const pacifyEff = getChoicePacifyHostileEffect(ch);
                  const hasSkill = Boolean(ch.skillCheck);
                  const grantedItemMeta = barter
                    ? items.find((it) => it.id === barter.giveItemId)
                    : undefined;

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

                      {/* Condition (None / has-flag / quantity has-item / Phase 12 attitude gates) + Sets Flag */}
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '0.9fr 1.1fr',
                          gap: 5,
                          marginBottom: 4,
                        }}
                      >
                        <select
                          aria-label={`Choice ${cIdx + 1} condition type on ${nid}`}
                          value={condInfo.kind}
                          onChange={(e) => {
                            const nextKind = e.target.value as ChoiceConditionKind;
                            updateChoice(activeDialogue.id, nid, cIdx, (prev): RpgDialogueChoice => {
                              if (nextKind === 'none') {
                                return { ...prev, condition: undefined };
                              }
                              if (nextKind === 'has-item') {
                                const params: Record<string, string | number | boolean> = {
                                  id: items[0]?.id ?? 'item_id',
                                };
                                return {
                                  ...prev,
                                  condition: { type: 'has-item', params },
                                };
                              }
                              if (isAttitudeConditionKind(nextKind)) {
                                const defaultVal = nextKind === 'max-fear' ? 0.5 : 0.25;
                                const params: Record<string, string | number | boolean> = {
                                  value: defaultVal,
                                };
                                return {
                                  ...prev,
                                  condition: { type: nextKind, params },
                                };
                              }
                              const params: Record<string, string | number | boolean> = {
                                id: 'required_flag',
                              };
                              return {
                                ...prev,
                                condition: { type: 'has-flag', params },
                              };
                            });
                          }}
                        >
                          <option value="none">No Condition</option>
                          <option value="has-flag">Requires Flag</option>
                          <option value="has-item">Requires Item</option>
                          <option value="min-trust">Min Trust (&ge;)</option>
                          <option value="max-fear">Max Fear (&le;)</option>
                          <option value="min-admiration">Min Admiration (&ge;)</option>
                          <option value="min-familiarity">Min Familiarity (&ge;)</option>
                          {condInfo.kind === 'max-trust' && (
                            <option value="max-trust">Max Trust (&le;)</option>
                          )}
                          {condInfo.kind === 'min-fear' && (
                            <option value="min-fear">Min Fear (&ge;)</option>
                          )}
                          {condInfo.kind === 'max-admiration' && (
                            <option value="max-admiration">Max Admiration (&le;)</option>
                          )}
                          {condInfo.kind === 'max-familiarity' && (
                            <option value="max-familiarity">Max Familiarity (&le;)</option>
                          )}
                        </select>

                        {condInfo.kind === 'has-flag' ? (
                          <input
                            type="text"
                            aria-label={`Choice ${cIdx + 1} required flag on ${nid}`}
                            placeholder="flag_id"
                            value={condInfo.targetId}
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
                        ) : condInfo.kind === 'has-item' ? (
                          <div style={{ display: 'flex', gap: 4 }}>
                            <select
                              aria-label={`Choice ${cIdx + 1} required item on ${nid}`}
                              style={{ flex: 1 }}
                              value={condInfo.targetId}
                              onChange={(e) => {
                                const params: Record<string, string | number | boolean> =
                                  condInfo.minCount > 1
                                    ? { id: e.target.value, minCount: condInfo.minCount }
                                    : { id: e.target.value };
                                updateChoice(activeDialogue.id, nid, cIdx, (prev) => ({
                                  ...prev,
                                  condition: { type: 'has-item', params },
                                }));
                              }}
                            >
                              {condInfo.targetId &&
                                !items.some((it) => it.id === condInfo.targetId) && (
                                  <option value={condInfo.targetId}>{condInfo.targetId}</option>
                                )}
                              {items.map((it) => (
                                <option key={it.id} value={it.id}>
                                  {it.name}
                                </option>
                              ))}
                            </select>
                            <input
                              type="number"
                              aria-label={`Choice ${cIdx + 1} required item count on ${nid}`}
                              title="Minimum item count (minCount)"
                              min={1}
                              max={99}
                              style={{ width: 48 }}
                              value={condInfo.minCount}
                              onChange={(e) => {
                                const minC = Math.max(
                                  1,
                                  Math.min(99, Math.round(Number(e.target.value) || 1)),
                                );
                                const params: Record<string, string | number | boolean> =
                                  minC > 1
                                    ? { id: condInfo.targetId, minCount: minC }
                                    : { id: condInfo.targetId };
                                updateChoice(activeDialogue.id, nid, cIdx, (prev) => ({
                                  ...prev,
                                  condition: { type: 'has-item', params },
                                }));
                              }}
                            />
                          </div>
                        ) : isAttitudeConditionKind(condInfo.kind) ? (
                          <div style={{ display: 'flex', gap: 4 }}>
                            <select
                              aria-label={`Choice ${cIdx + 1} attitude target NPC on ${nid}`}
                              style={{ flex: 1 }}
                              value={condInfo.entityId}
                              onChange={(e) => {
                                const npcId = e.target.value.trim();
                                const params: Record<string, string | number | boolean> = {
                                  value: condInfo.threshold,
                                  ...(npcId ? { entityId: npcId } : {}),
                                };
                                updateChoice(activeDialogue.id, nid, cIdx, (prev) => ({
                                  ...prev,
                                  condition: { type: condInfo.kind, params },
                                }));
                              }}
                            >
                              <option value="">Current Speaker</option>
                              {condInfo.entityId &&
                                !allNpcOptions.some((n) => n.id === condInfo.entityId) && (
                                  <option value={condInfo.entityId}>{condInfo.entityId}</option>
                                )}
                              {allNpcOptions.map((n) => (
                                <option key={n.id} value={n.id}>
                                  {n.label}
                                </option>
                              ))}
                            </select>
                            <input
                              type="number"
                              aria-label={`Choice ${cIdx + 1} attitude threshold on ${nid}`}
                              step={0.05}
                              min={
                                condInfo.kind.endsWith('fear') ||
                                condInfo.kind.endsWith('familiarity')
                                  ? 0
                                  : -1
                              }
                              max={1}
                              style={{ width: 64 }}
                              value={condInfo.threshold}
                              onChange={(e) => {
                                const parsed = Number(e.target.value);
                                if (!Number.isFinite(parsed)) return;
                                const minBound =
                                  condInfo.kind.endsWith('fear') ||
                                  condInfo.kind.endsWith('familiarity')
                                    ? 0
                                    : -1;
                                const clamped =
                                  Math.round(Math.max(minBound, Math.min(1, parsed)) * 100) / 100;
                                const params: Record<string, string | number | boolean> = {
                                  value: clamped,
                                  ...(condInfo.entityId ? { entityId: condInfo.entityId } : {}),
                                };
                                updateChoice(activeDialogue.id, nid, cIdx, (prev) => ({
                                  ...prev,
                                  condition: { type: condInfo.kind, params },
                                }));
                              }}
                            />
                          </div>
                        ) : (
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
                        )}
                      </div>

                      {condInfo.kind !== 'none' && (
                        <div className="field-group" style={{ marginBottom: 4 }}>
                          <input
                            type="text"
                            aria-label={`Choice ${cIdx + 1} sets flag on ${nid}`}
                            placeholder="Sets flag on select (optional)"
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
                      )}

                      {/* Merchant Barter-Swap, Attitude, Encounter, Pacify & Dice Check Toggles */}
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 4 }}>
                        <label
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            fontSize: 10.5,
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(barter)}
                            onChange={(e) =>
                              updateChoice(activeDialogue.id, nid, cIdx, (prev) => {
                                const others = (prev.effects ?? []).filter(
                                  (ef) => ef.type.trim().toLowerCase() !== 'barter-swap',
                                );
                                if (!e.target.checked) {
                                  return {
                                    ...prev,
                                    effects: others.length > 0 ? others : undefined,
                                    maxPurchases: undefined,
                                  };
                                }
                                const takeItemId = items[0]?.id ?? 'coin';
                                const giveItemId = items[1]?.id ?? items[0]?.id ?? 'relic';
                                return {
                                  ...prev,
                                  effects: [
                                    ...others,
                                    {
                                      type: 'barter-swap',
                                      params: {
                                        takeItemId,
                                        takeCount: 1,
                                        giveItemId,
                                        giveCount: 1,
                                      },
                                    },
                                  ],
                                };
                              })
                            }
                          />
                          Merchant Barter Swap
                        </label>

                        <label
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            fontSize: 10.5,
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(attitudeEff)}
                            onChange={(e) =>
                              updateChoice(activeDialogue.id, nid, cIdx, (prev) => {
                                const others = (prev.effects ?? []).filter(
                                  (ef) => ef.type.trim().toLowerCase() !== 'adjust-attitude',
                                );
                                if (!e.target.checked) {
                                  return {
                                    ...prev,
                                    effects: others.length > 0 ? others : undefined,
                                  };
                                }
                                return {
                                  ...prev,
                                  effects: [
                                    ...others,
                                    { type: 'adjust-attitude', params: { trust: 0.2 } },
                                  ],
                                };
                              })
                            }
                          />
                          Adjust Attitude
                        </label>

                        <label
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            fontSize: 10.5,
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(startEncounterEff)}
                            onChange={(e) =>
                              updateChoice(activeDialogue.id, nid, cIdx, (prev) => {
                                const others = (prev.effects ?? []).filter(
                                  (ef) => ef.type.trim().toLowerCase() !== 'start-encounter',
                                );
                                if (!e.target.checked) {
                                  return {
                                    ...prev,
                                    effects: others.length > 0 ? others : undefined,
                                  };
                                }
                                return {
                                  ...prev,
                                  effects: [...others, { type: 'start-encounter', params: {} }],
                                };
                              })
                            }
                          />
                          Start Encounter
                        </label>

                        <label
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            fontSize: 10.5,
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(pacifyEff)}
                            onChange={(e) =>
                              updateChoice(activeDialogue.id, nid, cIdx, (prev) => {
                                const others = (prev.effects ?? []).filter(
                                  (ef) => ef.type.trim().toLowerCase() !== 'pacify-hostile',
                                );
                                if (!e.target.checked) {
                                  return {
                                    ...prev,
                                    effects: others.length > 0 ? others : undefined,
                                  };
                                }
                                return {
                                  ...prev,
                                  effects: [...others, { type: 'pacify-hostile', params: {} }],
                                };
                              })
                            }
                          />
                          Pacify Hostile
                        </label>

                        <label
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            fontSize: 10.5,
                          }}
                        >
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
                      </div>

                      {attitudeEff && (
                        <div
                          style={{
                            padding: 5,
                            marginBottom: 4,
                            borderRadius: 4,
                            border: '1px solid var(--border)',
                            background: 'rgba(11, 15, 22, 0.45)',
                          }}
                        >
                          <div className="field-group" style={{ marginBottom: 4 }}>
                            <label
                              className="field-label"
                              htmlFor={`dlg-att-npc-${activeDialogue.id}-${nid}-${cIdx}`}
                            >
                              Attitude Target NPC
                            </label>
                            <select
                              id={`dlg-att-npc-${activeDialogue.id}-${nid}-${cIdx}`}
                              value={attitudeEff.entityId}
                              onChange={(e) => {
                                const nextInfo = { ...attitudeEff, entityId: e.target.value };
                                updateChoice(activeDialogue.id, nid, cIdx, (prev) => {
                                  const others = (prev.effects ?? []).filter(
                                    (ef) => ef.type.trim().toLowerCase() !== 'adjust-attitude',
                                  );
                                  return {
                                    ...prev,
                                    effects: [
                                      ...others,
                                      {
                                        type: 'adjust-attitude',
                                        params: buildAttitudeEffectParams(nextInfo),
                                      },
                                    ],
                                  };
                                });
                              }}
                            >
                              <option value="">Current Speaker</option>
                              {attitudeEff.entityId &&
                                !allNpcOptions.some((n) => n.id === attitudeEff.entityId) && (
                                  <option value={attitudeEff.entityId}>
                                    {attitudeEff.entityId}
                                  </option>
                                )}
                              {allNpcOptions.map((n) => (
                                <option key={n.id} value={n.id}>
                                  {n.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                              gap: 4,
                            }}
                          >
                            {(['trust', 'fear', 'admiration', 'familiarity'] as const).map(
                              (axis) => (
                                <div key={axis}>
                                  <label
                                    className="field-label"
                                    htmlFor={`dlg-att-${axis}-${activeDialogue.id}-${nid}-${cIdx}`}
                                  >
                                    {axis[0]!.toUpperCase() + axis.slice(1)} &Delta;
                                  </label>
                                  <input
                                    id={`dlg-att-${axis}-${activeDialogue.id}-${nid}-${cIdx}`}
                                    type="number"
                                    step={0.05}
                                    min={-1}
                                    max={1}
                                    value={attitudeEff[axis]}
                                    onChange={(e) => {
                                      const parsed = Number(e.target.value);
                                      if (!Number.isFinite(parsed)) return;
                                      const clamped = Math.max(-1, Math.min(1, parsed));
                                      const nextInfo = { ...attitudeEff, [axis]: clamped };
                                      updateChoice(activeDialogue.id, nid, cIdx, (prev) => {
                                        const others = (prev.effects ?? []).filter(
                                          (ef) =>
                                            ef.type.trim().toLowerCase() !== 'adjust-attitude',
                                        );
                                        return {
                                          ...prev,
                                          effects: [
                                            ...others,
                                            {
                                              type: 'adjust-attitude',
                                              params: buildAttitudeEffectParams(nextInfo),
                                            },
                                          ],
                                        };
                                      });
                                    }}
                                  />
                                </div>
                              ),
                            )}
                          </div>
                        </div>
                      )}

                      {startEncounterEff && (
                        <div
                          style={{
                            padding: 5,
                            marginBottom: 4,
                            borderRadius: 4,
                            border: '1px solid var(--border)',
                            background: 'rgba(11, 15, 22, 0.45)',
                          }}
                        >
                          <label
                            className="field-label"
                            htmlFor={`dlg-enc-target-${activeDialogue.id}-${nid}-${cIdx}`}
                          >
                            Encounter Target (start-encounter)
                          </label>
                          <select
                            id={`dlg-enc-target-${activeDialogue.id}-${nid}-${cIdx}`}
                            value={startEncounterEff.targetId}
                            onChange={(e) => {
                              const targetId = e.target.value.trim();
                              updateChoice(activeDialogue.id, nid, cIdx, (prev) => {
                                const others = (prev.effects ?? []).filter(
                                  (ef) => ef.type.trim().toLowerCase() !== 'start-encounter',
                                );
                                return {
                                  ...prev,
                                  effects: [
                                    ...others,
                                    {
                                      type: 'start-encounter',
                                      params: targetId ? { targetId } : {},
                                    },
                                  ],
                                };
                              });
                            }}
                          >
                            <option value="">Current Speaker / Room Hostiles</option>
                            {startEncounterEff.targetId &&
                              !allNpcOptions.some((n) => n.id === startEncounterEff.targetId) && (
                                <option value={startEncounterEff.targetId}>
                                  {startEncounterEff.targetId}
                                </option>
                              )}
                            {allNpcOptions.map((n) => (
                              <option key={n.id} value={n.id}>
                                {n.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {pacifyEff && (
                        <div
                          style={{
                            padding: 5,
                            marginBottom: 4,
                            borderRadius: 4,
                            border: '1px solid var(--border)',
                            background: 'rgba(11, 15, 22, 0.45)',
                          }}
                        >
                          <label
                            className="field-label"
                            htmlFor={`dlg-pacify-target-${activeDialogue.id}-${nid}-${cIdx}`}
                          >
                            Pacify Target Hostile (pacify-hostile)
                          </label>
                          <select
                            id={`dlg-pacify-target-${activeDialogue.id}-${nid}-${cIdx}`}
                            value={pacifyEff.entityId}
                            onChange={(e) => {
                              const entityId = e.target.value.trim();
                              updateChoice(activeDialogue.id, nid, cIdx, (prev) => {
                                const others = (prev.effects ?? []).filter(
                                  (ef) => ef.type.trim().toLowerCase() !== 'pacify-hostile',
                                );
                                return {
                                  ...prev,
                                  effects: [
                                    ...others,
                                    {
                                      type: 'pacify-hostile',
                                      params: entityId ? { entityId } : {},
                                    },
                                  ],
                                };
                              });
                            }}
                          >
                            <option value="">Current Speaker</option>
                            {pacifyEff.entityId &&
                              !allNpcOptions.some((n) => n.id === pacifyEff.entityId) && (
                                <option value={pacifyEff.entityId}>{pacifyEff.entityId}</option>
                              )}
                            {allNpcOptions.map((n) => (
                              <option key={n.id} value={n.id}>
                                {n.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {barter && (
                        <div
                          style={{
                            padding: 5,
                            marginBottom: 4,
                            borderRadius: 4,
                            border: '1px solid var(--border)',
                            background: 'rgba(11, 15, 22, 0.45)',
                          }}
                        >
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: '1fr 48px',
                              gap: 4,
                              marginBottom: 4,
                            }}
                          >
                            <select
                              aria-label={`Choice ${cIdx + 1} barter cost item on ${nid}`}
                              value={barter.takeItemId}
                              onChange={(e) =>
                                updateChoice(activeDialogue.id, nid, cIdx, (prev) => {
                                  const others = (prev.effects ?? []).filter(
                                    (ef) => ef.type.trim().toLowerCase() !== 'barter-swap',
                                  );
                                  return {
                                    ...prev,
                                    effects: [
                                      ...others,
                                      {
                                        type: 'barter-swap',
                                        params: { ...barter, takeItemId: e.target.value },
                                      },
                                    ],
                                  };
                                })
                              }
                            >
                              {barter.takeItemId &&
                                !items.some((it) => it.id === barter.takeItemId) && (
                                  <option value={barter.takeItemId}>
                                    Take: {barter.takeItemId}
                                  </option>
                                )}
                              {items.map((it) => (
                                <option key={it.id} value={it.id}>
                                  Take: {it.name}
                                </option>
                              ))}
                            </select>
                            <input
                              type="number"
                              aria-label={`Choice ${cIdx + 1} barter cost count on ${nid}`}
                              min={1}
                              max={99}
                              value={barter.takeCount}
                              onChange={(e) => {
                                const takeCount = Math.max(
                                  1,
                                  Math.min(99, Math.round(Number(e.target.value) || 1)),
                                );
                                updateChoice(activeDialogue.id, nid, cIdx, (prev) => {
                                  const others = (prev.effects ?? []).filter(
                                    (ef) => ef.type.trim().toLowerCase() !== 'barter-swap',
                                  );
                                  return {
                                    ...prev,
                                    effects: [
                                      ...others,
                                      {
                                        type: 'barter-swap',
                                        params: { ...barter, takeCount },
                                      },
                                    ],
                                  };
                                });
                              }}
                            />
                          </div>

                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: '1fr 48px',
                              gap: 4,
                              marginBottom: 4,
                            }}
                          >
                            <select
                              aria-label={`Choice ${cIdx + 1} barter grant item on ${nid}`}
                              value={barter.giveItemId}
                              onChange={(e) =>
                                updateChoice(activeDialogue.id, nid, cIdx, (prev) => {
                                  const others = (prev.effects ?? []).filter(
                                    (ef) => ef.type.trim().toLowerCase() !== 'barter-swap',
                                  );
                                  return {
                                    ...prev,
                                    effects: [
                                      ...others,
                                      {
                                        type: 'barter-swap',
                                        params: { ...barter, giveItemId: e.target.value },
                                      },
                                    ],
                                  };
                                })
                              }
                            >
                              {barter.giveItemId &&
                                !items.some((it) => it.id === barter.giveItemId) && (
                                  <option value={barter.giveItemId}>
                                    Give: {barter.giveItemId}
                                  </option>
                                )}
                              {items.map((it) => (
                                <option key={it.id} value={it.id}>
                                  Give: {it.name}
                                </option>
                              ))}
                            </select>
                            <input
                              type="number"
                              aria-label={`Choice ${cIdx + 1} barter grant count on ${nid}`}
                              min={1}
                              max={99}
                              value={barter.giveCount}
                              onChange={(e) => {
                                const giveCount = Math.max(
                                  1,
                                  Math.min(99, Math.round(Number(e.target.value) || 1)),
                                );
                                updateChoice(activeDialogue.id, nid, cIdx, (prev) => {
                                  const others = (prev.effects ?? []).filter(
                                    (ef) => ef.type.trim().toLowerCase() !== 'barter-swap',
                                  );
                                  return {
                                    ...prev,
                                    effects: [
                                      ...others,
                                      {
                                        type: 'barter-swap',
                                        params: { ...barter, giveCount },
                                      },
                                    ],
                                  };
                                });
                              }}
                            />
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <label
                              style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}
                              htmlFor={`dlg-stock-${activeDialogue.id}-${nid}-${cIdx}`}
                            >
                              Stock Cap:
                            </label>
                            <input
                              id={`dlg-stock-${activeDialogue.id}-${nid}-${cIdx}`}
                              type="number"
                              min={1}
                              max={999}
                              placeholder={grantedItemMeta?.unique ? '1 (unique)' : '∞'}
                              style={{ width: 72 }}
                              value={ch.maxPurchases ?? ''}
                              onChange={(e) => {
                                const raw = e.target.value.trim();
                                const parsed = raw ? Math.max(1, Math.min(999, Math.round(Number(raw)))) : undefined;
                                updateChoice(activeDialogue.id, nid, cIdx, (prev) => ({
                                  ...prev,
                                  maxPurchases:
                                    parsed !== undefined && Number.isFinite(parsed)
                                      ? parsed
                                      : undefined,
                                }));
                              }}
                            />
                          </div>
                        </div>
                      )}

                      {ch.skillCheck && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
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
                                  ? {
                                      ...prev.skillCheck,
                                      dc: Math.max(1, Math.min(100, Math.round(dc))),
                                    }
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
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </>
      )}

      {/* Copyable offline Kokoro bake-voices CLI helper */}
      <div
        style={{
          marginTop: 8,
          padding: 6,
          borderRadius: 5,
          border: '1px solid var(--border)',
          background: 'rgba(255, 255, 255, 0.02)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
            marginBottom: 4,
          }}
        >
          <span style={{ fontSize: 10.5, fontWeight: 600 }}>
            CLI Offline Voice Bake (-18 LUFS Kokoro)
          </span>
          <button
            type="button"
            className="sm"
            onClick={() => {
              void navigator.clipboard?.writeText(bakeVoicesCommand).then(() => {
                setCopiedBakeCmd(true);
                window.setTimeout(() => setCopiedBakeCmd(false), 1800);
              });
            }}
          >
            {copiedBakeCmd ? 'Copied!' : 'Copy bake-voices CLI'}
          </button>
        </div>
        <div className="mono-box" style={{ fontSize: 10.5, padding: '4px 6px' }}>
          {bakeVoicesCommand}
        </div>
      </div>

      {(errorFindings.length > 0 || warningFindings.length > 0) && (
        <div style={{ marginTop: 8 }}>
          {[...errorFindings, ...warningFindings].slice(0, 6).map((f, idx) => (
            <div
              key={`${f.code}-${idx}`}
              className={`lint-item lint-item-row ${f.severity === 'error' ? 'error' : 'warning'}`}
            >
              <span>
                <strong>{f.code}:</strong> {f.message}
              </span>
              {onFocusAuditFinding && (
                <button
                  type="button"
                  className="sm lint-item-focus-btn"
                  aria-label={`Focus ${f.code} finding`}
                  onClick={() => onFocusAuditFinding(f)}
                >
                  Focus
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
