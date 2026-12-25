// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/ItemsAndQuestsPanel.tsx
// Studio RPG Items (unique, supply, declarative usable effects, starting bag) and
// Multi-Stage Quests (activeFromStart, high-level stage triggers, progress counts, rewards)
// authoring panel with live 5-pass town-audit diagnostics.

import React, { useEffect, useMemo, useState } from 'react';
import {
  EQUIPMENT_RARITY_VALUES,
  EQUIPMENT_SLOT_VALUES,
  type EquipmentRarityKey,
  type EquipmentSlotKey,
  type EquipmentSpec,
  type ProjectRpgConfig,
  type RpgItemDefinition,
  type RpgQuestDefinition,
  type RpgQuestStage,
  type RpgRewardDefinition,
  type RpgTriggerDefinition,
} from '../../shared/living-schema.js';
import type { WalkWorldProject } from '../../shared/schema.js';
import { auditTownReachability, type TownAuditFinding } from '../../shared/town-audit.js';

export interface ItemsAndQuestsPanelProps {
  project: WalkWorldProject;
  onChangeProject: (next: WalkWorldProject) => void;
  focusItemId?: string;
  focusQuestId?: string;
  focusNonce?: number;
  onFocusAuditFinding?: (finding: TownAuditFinding) => void;
}

const ITEM_QUEST_AUDIT_CODES = new Set([
  'QUEST_INVALID_REF',
  'QUEST_UNOFFERABLE',
  'QUEST_UNCOMPLETABLE',
  'UNREACHABLE_QUEST_STAGE',
  'MISSING_ITEM_PRODUCER',
  'INSUFFICIENT_ITEM_SUPPLY',
  'SHARED_CONSUMABLE_CONTENTION',
  'UNREACHABLE_EQUIPMENT_REQUIREMENT',
  'EQUIPPED_ITEM_CONSUMPTION_HAZARD',
  'PROP_INVALID_REF',
  'PROP_STATE_UNREACHABLE',
  'PROP_IRREVERSIBLE_CRITICAL_SINK',
]);

function toEnforcedEquipmentRarity(rarity: string | undefined): EquipmentRarityKey {
  if (rarity === 'uncommon' || rarity === 'rare' || rarity === 'relic') return rarity;
  if (rarity === 'legendary') return 'relic';
  return 'common';
}

function getEffectiveItemEquipment(item: RpgItemDefinition): EquipmentSpec | undefined {
  if (item.equipment) return item.equipment;
  const rawSlot = item.slot?.trim().toLowerCase();
  if (rawSlot && (EQUIPMENT_SLOT_VALUES as readonly string[]).includes(rawSlot)) {
    const statModifiers: NonNullable<EquipmentSpec['statModifiers']> = {};
    if (typeof item.statModifiers?.might === 'number') statModifiers.might = item.statModifiers.might;
    else if (typeof item.statModifiers?.vigor === 'number') statModifiers.might = item.statModifiers.vigor;
    if (typeof item.statModifiers?.agility === 'number') statModifiers.agility = item.statModifiers.agility;
    else if (typeof item.statModifiers?.instinct === 'number') statModifiers.agility = item.statModifiers.instinct;
    if (typeof item.statModifiers?.will === 'number') statModifiers.will = item.statModifiers.will;

    const resourceModifiers: NonNullable<EquipmentSpec['resourceModifiers']> = {};
    if (typeof item.resourceModifiers?.maxHp === 'number') resourceModifiers.maxHp = item.resourceModifiers.maxHp;
    if (typeof item.resourceModifiers?.maxStamina === 'number') {
      resourceModifiers.maxStamina = item.resourceModifiers.maxStamina;
    }

    return {
      slot: rawSlot as EquipmentSlotKey,
      rarity: toEnforcedEquipmentRarity(item.rarity),
      ...(Object.keys(statModifiers).length > 0 ? { statModifiers } : {}),
      ...(Object.keys(resourceModifiers).length > 0 ? { resourceModifiers } : {}),
      ...(item.requiredTags && item.requiredTags.length > 0
        ? { requiredTags: [...item.requiredTags] }
        : {}),
    };
  }
  return undefined;
}

type HighLevelTriggerEvent = 'flag-set' | 'item-acquired' | 'zone-entered' | 'prop-state-changed';

function ensureRpgConfig(project: WalkWorldProject): ProjectRpgConfig {
  return (
    project.rpg ?? {
      enabled: true,
      seed: 1,
      rulesetId: 'standard-v1',
      playerName: 'Traveler',
      savePersistence: 'opt-in-browser',
      dialogues: [],
      items: [],
      quests: [],
    }
  );
}

function slugifySafe(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned && /^[a-z0-9]/.test(cleaned) ? cleaned : fallback;
}

function normalizeTriggerEvent(ev: string): HighLevelTriggerEvent {
  const lower = ev.trim().toLowerCase();
  if (lower === 'item-acquired' || lower === 'item.acquired') return 'item-acquired';
  if (
    lower === 'zone-entered' ||
    lower === 'charter.zone.entered' ||
    lower === 'world.zone.entered'
  ) {
    return 'zone-entered';
  }
  if (lower === 'prop-state-changed' || lower === 'charter.prop.changed') {
    return 'prop-state-changed';
  }
  return 'flag-set';
}

function getTriggerParamString(tr: RpgTriggerDefinition | undefined, keys: string[]): string {
  if (!tr) return '';
  for (const k of keys) {
    const pVal = tr.params?.[k];
    if (typeof pVal === 'string' && pVal.trim()) return pVal.trim();
    const cVal = tr.condition?.params?.[k];
    if (typeof cVal === 'string' && cVal.trim()) return cVal.trim();
  }
  return '';
}

export const ItemsAndQuestsPanel: React.FC<ItemsAndQuestsPanelProps> = ({
  project,
  onChangeProject,
  focusItemId,
  focusQuestId,
  focusNonce,
  onFocusAuditFinding,
}) => {
  const items = useMemo(() => project.rpg?.items ?? [], [project.rpg?.items]);
  const quests = useMemo(() => project.rpg?.quests ?? [], [project.rpg?.quests]);
  const startingInventory = project.rpg?.startingInventory ?? [];

  const [newItemName, setNewItemName] = useState('');
  const [newQuestName, setNewQuestName] = useState('');
  const [selectedQuestId, setSelectedQuestId] = useState<string>(quests[0]?.id ?? '');

  useEffect(() => {
    if (!focusNonce) return;
    if (focusQuestId && quests.some((q) => q.id === focusQuestId)) {
      setSelectedQuestId(focusQuestId);
    }
    const domId = focusItemId
      ? `item-card-${focusItemId}`
      : focusQuestId
        ? 'quests-panel-section'
        : null;
    if (!domId) return;
    const timer = window.setTimeout(() => {
      const el = document.getElementById(domId) ?? document.getElementById('items-quests-panel-root');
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
  }, [focusItemId, focusQuestId, focusNonce, quests]);

  const activeQuest = useMemo(
    () => quests.find((q) => q.id === selectedQuestId) ?? quests[0] ?? null,
    [quests, selectedQuestId],
  );

  // Collect all rooms' prop machines so quest stage triggers can target them directly
  const propOptions = useMemo(() => {
    const list: Array<{ propKey: string; label: string; states: string[] }> = [];
    for (const r of project.rooms) {
      const anchors = r.neural.bakedSplat?.hotspotAnchors ?? {};
      for (const ia of r.interactables) {
        const pm = anchors[ia.id]?.propMachine;
        if (pm) {
          list.push({
            propKey: `${r.id}:${ia.id}`,
            label: `${r.name} / ${ia.name}`,
            states: pm.states.map((s) => s.id),
          });
        }
      }
    }
    return list;
  }, [project.rooms]);

  const auditFindings = useMemo(() => {
    const audit = auditTownReachability(project);
    return audit.findings.filter((f) => ITEM_QUEST_AUDIT_CODES.has(f.code));
  }, [project]);

  const patchRpg = (updater: (rpg: ProjectRpgConfig) => ProjectRpgConfig) => {
    const base = ensureRpgConfig(project);
    onChangeProject({
      ...project,
      rpg: updater(base),
    });
  };

  const handleAddItem = () => {
    const displayName = newItemName.trim() || `Item ${items.length + 1}`;
    const baseId = slugifySafe(displayName, `item-${items.length + 1}`);
    let id = baseId;
    let n = 2;
    while (items.some((it) => it.id === id)) {
      id = `${baseId}-${n++}`;
    }
    const nextItem: RpgItemDefinition = {
      id,
      name: displayName,
      description: '',
      rarity: 'common',
      stackable: true,
    };
    patchRpg((rpg) => ({
      ...rpg,
      enabled: true,
      items: [...rpg.items, nextItem],
    }));
    setNewItemName('');
  };

  const updateItem = (itemId: string, updater: (cur: RpgItemDefinition) => RpgItemDefinition) => {
    patchRpg((rpg) => ({
      ...rpg,
      items: rpg.items.map((it) => (it.id === itemId ? updater(it) : it)),
    }));
  };

  const removeItem = (itemId: string) => {
    patchRpg((rpg) => ({
      ...rpg,
      items: rpg.items.filter((it) => it.id !== itemId),
      startingInventory: (rpg.startingInventory ?? []).filter((id) => id !== itemId),
    }));
  };

  const toggleStartingInventory = (itemId: string, included: boolean) => {
    patchRpg((rpg) => {
      const cur = rpg.startingInventory ?? [];
      const next = included
        ? cur.includes(itemId)
          ? cur
          : [...cur, itemId]
        : cur.filter((id) => id !== itemId);
      return {
        ...rpg,
        startingInventory: next.length > 0 ? next : undefined,
      };
    });
  };

  const handleAddQuest = () => {
    const displayName = newQuestName.trim() || `Quest ${quests.length + 1}`;
    const baseId = slugifySafe(displayName, `quest-${quests.length + 1}`);
    let id = baseId;
    let n = 2;
    while (quests.some((q) => q.id === id)) {
      id = `${baseId}-${n++}`;
    }
    const nextQuest: RpgQuestDefinition = {
      id,
      name: displayName,
      description: '',
      activeFromStart: true,
      stages: [
        {
          id: 'stage-1',
          name: 'First Objective',
          objectives: ['Explore the area and uncover a clue.'],
          triggers: [
            {
              event: 'flag-set',
              params: { flag: `${id}_done` },
              effect: { type: 'advance', params: {} },
            },
          ],
        },
      ],
    };
    patchRpg((rpg) => ({
      ...rpg,
      enabled: true,
      quests: [...rpg.quests, nextQuest],
    }));
    setSelectedQuestId(id);
    setNewQuestName('');
  };

  const updateQuest = (
    questId: string,
    updater: (cur: RpgQuestDefinition) => RpgQuestDefinition,
  ) => {
    patchRpg((rpg) => ({
      ...rpg,
      quests: rpg.quests.map((q) => (q.id === questId ? updater(q) : q)),
    }));
  };

  const deleteQuest = (questId: string) => {
    const remaining = quests.filter((q) => q.id !== questId);
    patchRpg((rpg) => ({
      ...rpg,
      quests: remaining,
    }));
    if (selectedQuestId === questId) {
      setSelectedQuestId(remaining[0]?.id ?? '');
    }
  };

  const addStageToQuest = (quest: RpgQuestDefinition) => {
    const num = quest.stages.length + 1;
    let stageId = `stage-${num}`;
    let bump = num;
    while (quest.stages.some((s) => s.id === stageId)) {
      stageId = `stage-${++bump}`;
    }
    const newStage: RpgQuestStage = {
      id: stageId,
      name: `Stage ${num}`,
      objectives: ['Complete the next step.'],
      triggers: [
        {
          event: 'flag-set',
          params: { flag: `${quest.id}_${stageId}_done` },
          effect: { type: 'advance', params: {} },
        },
      ],
    };
    updateQuest(quest.id, (cur) => {
      const nextStages = cur.stages.map((st, idx) =>
        idx === cur.stages.length - 1 && !st.nextStage ? { ...st, nextStage: stageId } : st,
      );
      return { ...cur, stages: [...nextStages, newStage] };
    });
  };

  const buildTriggerForEvent = (
    ev: HighLevelTriggerEvent,
    prev: RpgTriggerDefinition | undefined,
    isOffer: boolean,
  ): RpgTriggerDefinition => {
    const effect: RpgTriggerDefinition['effect'] = isOffer
      ? { type: 'offer', params: {} }
      : prev?.effect?.type === 'progress'
        ? { type: 'progress', params: { count: Number(prev.effect.params.count ?? 2) || 2 } }
        : { type: 'advance', params: {} };
    if (ev === 'item-acquired') {
      return {
        event: 'item-acquired',
        params: { itemId: items[0]?.id ?? 'key_item' },
        effect,
      };
    }
    if (ev === 'zone-entered') {
      return {
        event: 'zone-entered',
        params: { roomId: project.rooms[0]?.id ?? project.startingRoomId },
        effect,
      };
    }
    if (ev === 'prop-state-changed') {
      const firstProp = propOptions[0];
      return {
        event: 'prop-state-changed',
        params: {
          propKey: firstProp?.propKey ?? `${project.startingRoomId}:prop-1`,
          stateId: firstProp?.states[1] ?? firstProp?.states[0] ?? 'open',
        },
        effect,
      };
    }
    return {
      event: 'flag-set',
      params: { flag: 'quest_flag' },
      effect,
    };
  };

  return (
    <div
      id="items-quests-panel-root"
      tabIndex={-1}
      style={{
        padding: 8,
        marginTop: 10,
        marginBottom: 8,
        borderRadius: 6,
        border: '1px solid var(--border)',
        background: 'rgba(255, 255, 255, 0.02)',
      }}
    >
      {/* Section 1: RPG Items & Starting Inventory */}
      <div className="subcard-header" style={{ marginBottom: 6 }}>
        <span>
          RPG Items &amp; Bag ({items.length} items · {startingInventory.length} starting)
        </span>
      </div>

      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        <input
          type="text"
          aria-label="New RPG item name"
          placeholder="New item name (e.g. Brass Crypt Key)"
          value={newItemName}
          onChange={(e) => setNewItemName(e.target.value)}
        />
        <button
          type="button"
          className="sm"
          style={{ whiteSpace: 'nowrap' }}
          onClick={handleAddItem}
        >
          + Item
        </button>
      </div>

      {items.map((item) => {
        const inStarting = startingInventory.includes(item.id);
        const isUsable = Boolean(item.usable);
        const eqSpec = getEffectiveItemEquipment(item);
        const isEquippable = Boolean(eqSpec);
        const isFocusedItem = focusItemId === item.id;
        const hpDelta =
          typeof item.usable?.resourceDeltas?.hp === 'number'
            ? item.usable.resourceDeltas.hp
            : 0;

        const patchEquipment = (updater: (curEq: EquipmentSpec) => EquipmentSpec) => {
          updateItem(item.id, (cur) => {
            const baseEq = getEffectiveItemEquipment(cur) ?? {
              slot: 'weapon' as const,
              rarity: toEnforcedEquipmentRarity(cur.rarity),
            };
            const nextEq = updater(baseEq);
            return {
              ...cur,
              slot: nextEq.slot,
              rarity: nextEq.rarity,
              statModifiers: undefined,
              resourceModifiers: undefined,
              requiredTags: undefined,
              equipment: nextEq,
            };
          });
        };

        return (
          <div
            key={item.id}
            id={`item-card-${item.id}`}
            tabIndex={-1}
            className={isFocusedItem ? 'audit-focus-highlight' : undefined}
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
                marginBottom: 5,
              }}
            >
              <span style={{ fontSize: 11.5, fontWeight: 600 }}>
                {item.name} <code>{item.id}</code>
              </span>
              <button
                type="button"
                className="ghost sm"
                aria-label={`Remove item ${item.name}`}
                onClick={() => removeItem(item.id)}
              >
                ✕
              </button>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1.3fr 0.9fr 0.7fr',
                gap: 5,
                marginBottom: 5,
              }}
            >
              <div>
                <label className="field-label" htmlFor={`item-name-${item.id}`}>
                  Name
                </label>
                <input
                  id={`item-name-${item.id}`}
                  type="text"
                  value={item.name}
                  onChange={(e) =>
                    updateItem(item.id, (cur) => ({ ...cur, name: e.target.value }))
                  }
                />
              </div>
              <div>
                <label className="field-label" htmlFor={`item-rarity-${item.id}`}>
                  Rarity
                </label>
                <select
                  id={`item-rarity-${item.id}`}
                  value={item.rarity ?? 'common'}
                  onChange={(e) =>
                    updateItem(item.id, (cur) => ({ ...cur, rarity: e.target.value }))
                  }
                >
                  <option value="common">common</option>
                  <option value="uncommon">uncommon</option>
                  <option value="rare">rare</option>
                  <option value="relic">relic</option>
                  <option value="key">key</option>
                  <option value="quest">quest</option>
                </select>
              </div>
              <div>
                <label className="field-label" htmlFor={`item-supply-${item.id}`}>
                  Supply
                </label>
                <input
                  id={`item-supply-${item.id}`}
                  type="text"
                  placeholder="auto / inf"
                  value={item.initialSupply === undefined ? '' : String(item.initialSupply)}
                  onChange={(e) => {
                    const raw = e.target.value.trim().toLowerCase();
                    if (!raw) {
                      updateItem(item.id, (cur) => ({ ...cur, initialSupply: undefined }));
                    } else if (raw === 'inf') {
                      updateItem(item.id, (cur) => ({ ...cur, initialSupply: 'inf' }));
                    } else {
                      const n = Number(raw);
                      if (Number.isInteger(n) && n >= 0 && n <= 9999) {
                        updateItem(item.id, (cur) => ({ ...cur, initialSupply: n }));
                      }
                    }
                  }}
                />
              </div>
            </div>

            <div className="field-group" style={{ marginBottom: 5 }}>
              <label className="field-label" htmlFor={`item-desc-${item.id}`}>
                Description
              </label>
              <input
                id={`item-desc-${item.id}`}
                type="text"
                placeholder="Shown when inspected in Bag (I)..."
                value={item.description ?? ''}
                onChange={(e) =>
                  updateItem(item.id, (cur) => ({
                    ...cur,
                    description: e.target.value || undefined,
                  }))
                }
              />
            </div>

            <div
              style={{
                display: 'flex',
                gap: 10,
                flexWrap: 'wrap',
                marginBottom: isUsable || isEquippable ? 6 : 0,
              }}
            >
              <label
                htmlFor={`item-start-${item.id}`}
                style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11 }}
              >
                <input
                  id={`item-start-${item.id}`}
                  type="checkbox"
                  checked={inStarting}
                  onChange={(e) => toggleStartingInventory(item.id, e.target.checked)}
                />
                Start in Bag
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
                <input
                  type="checkbox"
                  checked={Boolean(item.unique)}
                  onChange={(e) =>
                    updateItem(item.id, (cur) => ({
                      ...cur,
                      unique: e.target.checked || undefined,
                    }))
                  }
                />
                Unique
              </label>
              <label
                htmlFor={`item-equip-toggle-${item.id}`}
                style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11 }}
              >
                <input
                  id={`item-equip-toggle-${item.id}`}
                  type="checkbox"
                  checked={isEquippable}
                  onChange={(e) => {
                    if (e.target.checked) {
                      const nextEq: EquipmentSpec = {
                        slot: 'weapon',
                        rarity: toEnforcedEquipmentRarity(item.rarity),
                      };
                      updateItem(item.id, (cur) => ({
                        ...cur,
                        slot: nextEq.slot,
                        rarity: nextEq.rarity,
                        statModifiers: undefined,
                        resourceModifiers: undefined,
                        requiredTags: undefined,
                        equipment: nextEq,
                      }));
                    } else {
                      updateItem(item.id, (cur) => ({
                        ...cur,
                        slot: undefined,
                        statModifiers: undefined,
                        resourceModifiers: undefined,
                        requiredTags: undefined,
                        equipment: undefined,
                      }));
                    }
                  }}
                />
                Equippable (5-Slot)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
                <input
                  type="checkbox"
                  checked={isUsable}
                  onChange={(e) =>
                    updateItem(item.id, (cur) => ({
                      ...cur,
                      usable: e.target.checked
                        ? {
                            consumeOnUse: true,
                            useText: `You use ${cur.name}.`,
                          }
                        : undefined,
                    }))
                  }
                />
                Usable / Consumable
              </label>
            </div>

            {eqSpec && (
              <div
                style={{
                  padding: 6,
                  marginBottom: isUsable ? 6 : 0,
                  borderRadius: 4,
                  border: '1px solid var(--border)',
                  background: 'rgba(255, 255, 255, 0.02)',
                }}
              >
                <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 5 }}>
                  Enforced 5-Slot Equipment Spec
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 5,
                    marginBottom: 5,
                  }}
                >
                  <div>
                    <label className="field-label" htmlFor={`item-eq-slot-${item.id}`}>
                      Equipment Slot
                    </label>
                    <select
                      id={`item-eq-slot-${item.id}`}
                      value={eqSpec.slot}
                      onChange={(e) =>
                        patchEquipment((curEq) => ({
                          ...curEq,
                          slot: e.target.value as EquipmentSlotKey,
                        }))
                      }
                    >
                      {EQUIPMENT_SLOT_VALUES.map((slot) => (
                        <option key={slot} value={slot}>
                          {slot}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="field-label" htmlFor={`item-eq-rarity-${item.id}`}>
                      Equipment Rarity
                    </label>
                    <select
                      id={`item-eq-rarity-${item.id}`}
                      value={eqSpec.rarity}
                      onChange={(e) =>
                        patchEquipment((curEq) => ({
                          ...curEq,
                          rarity: e.target.value as EquipmentRarityKey,
                        }))
                      }
                    >
                      {EQUIPMENT_RARITY_VALUES.map((rar) => (
                        <option key={rar} value={rar}>
                          {rar}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                    gap: 5,
                    marginBottom: 5,
                  }}
                >
                  {(['might', 'agility', 'will'] as const).map((statKey) => (
                    <div key={statKey}>
                      <label className="field-label" htmlFor={`item-eq-${statKey}-${item.id}`}>
                        {statKey[0]!.toUpperCase() + statKey.slice(1)} Mod
                      </label>
                      <input
                        id={`item-eq-${statKey}-${item.id}`}
                        type="number"
                        step={1}
                        min={-50}
                        max={50}
                        placeholder="0"
                        value={eqSpec.statModifiers?.[statKey] ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          patchEquipment((curEq) => {
                            const nextStats = { ...(curEq.statModifiers ?? {}) };
                            if (!raw) {
                              delete nextStats[statKey];
                            } else {
                              const parsed = Number(raw);
                              if (!Number.isFinite(parsed)) return curEq;
                              const clamped = Math.max(-50, Math.min(50, Math.round(parsed)));
                              if (clamped === 0) delete nextStats[statKey];
                              else nextStats[statKey] = clamped;
                            }
                            return {
                              ...curEq,
                              statModifiers:
                                Object.keys(nextStats).length > 0 ? nextStats : undefined,
                            };
                          });
                        }}
                      />
                    </div>
                  ))}
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 5,
                    marginBottom: 5,
                  }}
                >
                  <div>
                    <label className="field-label" htmlFor={`item-eq-maxhp-${item.id}`}>
                      Max HP Mod
                    </label>
                    <input
                      id={`item-eq-maxhp-${item.id}`}
                      type="number"
                      step={1}
                      min={-500}
                      max={500}
                      placeholder="0"
                      value={eqSpec.resourceModifiers?.maxHp ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        patchEquipment((curEq) => {
                          const nextRes = { ...(curEq.resourceModifiers ?? {}) };
                          if (!raw) {
                            delete nextRes.maxHp;
                          } else {
                            const parsed = Number(raw);
                            if (!Number.isFinite(parsed)) return curEq;
                            const clamped = Math.max(-500, Math.min(500, Math.round(parsed)));
                            if (clamped === 0) delete nextRes.maxHp;
                            else nextRes.maxHp = clamped;
                          }
                          return {
                            ...curEq,
                            resourceModifiers:
                              Object.keys(nextRes).length > 0 ? nextRes : undefined,
                          };
                        });
                      }}
                    />
                  </div>
                  <div>
                    <label className="field-label" htmlFor={`item-eq-maxstam-${item.id}`}>
                      Max Stamina Mod
                    </label>
                    <input
                      id={`item-eq-maxstam-${item.id}`}
                      type="number"
                      step={1}
                      min={-100}
                      max={100}
                      placeholder="0"
                      value={eqSpec.resourceModifiers?.maxStamina ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        patchEquipment((curEq) => {
                          const nextRes = { ...(curEq.resourceModifiers ?? {}) };
                          if (!raw) {
                            delete nextRes.maxStamina;
                          } else {
                            const parsed = Number(raw);
                            if (!Number.isFinite(parsed)) return curEq;
                            const clamped = Math.max(-100, Math.min(100, Math.round(parsed)));
                            if (clamped === 0) delete nextRes.maxStamina;
                            else nextRes.maxStamina = clamped;
                          }
                          return {
                            ...curEq,
                            resourceModifiers:
                              Object.keys(nextRes).length > 0 ? nextRes : undefined,
                          };
                        });
                      }}
                    />
                  </div>
                </div>

                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label" htmlFor={`item-eq-reqtags-${item.id}`}>
                    Required Player Tags (comma-separated, optional)
                  </label>
                  <input
                    id={`item-eq-reqtags-${item.id}`}
                    type="text"
                    placeholder="e.g. devout, warded"
                    value={(eqSpec.requiredTags ?? []).join(', ')}
                    onChange={(e) => {
                      const tags = Array.from(
                        new Set(
                          e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        ),
                      ).slice(0, 16);
                      patchEquipment((curEq) => ({
                        ...curEq,
                        requiredTags: tags.length > 0 ? tags : undefined,
                      }));
                    }}
                  />
                </div>
              </div>
            )}

            {item.usable && (
              <div
                style={{
                  padding: 6,
                  borderRadius: 4,
                  border: '1px solid var(--border)',
                  background: 'rgba(255, 255, 255, 0.02)',
                }}
              >
                <div className="field-group" style={{ marginBottom: 5 }}>
                  <label className="field-label" htmlFor={`item-usetxt-${item.id}`}>
                    Use Narration
                  </label>
                  <input
                    id={`item-usetxt-${item.id}`}
                    type="text"
                    value={item.usable.useText}
                    onChange={(e) =>
                      updateItem(item.id, (cur) =>
                        cur.usable
                          ? { ...cur, usable: { ...cur.usable, useText: e.target.value } }
                          : cur,
                      )
                    }
                  />
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 0.7fr 1fr',
                    gap: 5,
                    marginBottom: 5,
                  }}
                >
                  <div>
                    <label className="field-label" htmlFor={`item-useflag-${item.id}`}>
                      Sets Flag
                    </label>
                    <input
                      id={`item-useflag-${item.id}`}
                      type="text"
                      placeholder="optional"
                      value={item.usable.setsFlag ?? ''}
                      onChange={(e) =>
                        updateItem(item.id, (cur) =>
                          cur.usable
                            ? {
                                ...cur,
                                usable: {
                                  ...cur.usable,
                                  setsFlag: e.target.value.trim() || undefined,
                                },
                              }
                            : cur,
                        )
                      }
                    />
                  </div>
                  <div>
                    <label className="field-label" htmlFor={`item-usehp-${item.id}`}>
                      HP Delta
                    </label>
                    <input
                      id={`item-usehp-${item.id}`}
                      type="number"
                      step={1}
                      value={hpDelta}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (!Number.isFinite(v)) return;
                        updateItem(item.id, (cur) => {
                          if (!cur.usable) return cur;
                          const nextRes = { ...(cur.usable.resourceDeltas ?? {}) };
                          if (v === 0) delete nextRes.hp;
                          else nextRes.hp = v;
                          return {
                            ...cur,
                            usable: {
                              ...cur.usable,
                              resourceDeltas: Object.keys(nextRes).length > 0 ? nextRes : undefined,
                            },
                          };
                        });
                      }}
                    />
                  </div>
                  <div>
                    <label className="field-label" htmlFor={`item-useroom-${item.id}`}>
                      Requires Room
                    </label>
                    <select
                      id={`item-useroom-${item.id}`}
                      value={item.usable.requiresRoomId ?? ''}
                      onChange={(e) =>
                        updateItem(item.id, (cur) =>
                          cur.usable
                            ? {
                                ...cur,
                                usable: {
                                  ...cur.usable,
                                  requiresRoomId: e.target.value || undefined,
                                },
                              }
                            : cur,
                        )
                      }
                    >
                      <option value="">Any room</option>
                      {project.rooms.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11 }}>
                  <input
                    type="checkbox"
                    checked={item.usable.consumeOnUse !== false}
                    onChange={(e) =>
                      updateItem(item.id, (cur) =>
                        cur.usable
                          ? { ...cur, usable: { ...cur.usable, consumeOnUse: e.target.checked } }
                          : cur,
                      )
                    }
                  />
                  Consume item on use
                </label>
              </div>
            )}
          </div>
        );
      })}

      {/* Section 2: Multi-Stage Quests */}
      <div
        id="quests-panel-section"
        tabIndex={-1}
        className="subcard-header"
        style={{ marginTop: 12, marginBottom: 6, paddingTop: 8, borderTop: '1px solid var(--border)' }}
      >
        <span>Multi-Stage Quests ({quests.length})</span>
      </div>

      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        <input
          type="text"
          aria-label="New quest name"
          placeholder="New quest title (e.g. Relight the Belfry)"
          value={newQuestName}
          onChange={(e) => setNewQuestName(e.target.value)}
        />
        <button
          type="button"
          className="sm"
          style={{ whiteSpace: 'nowrap' }}
          onClick={handleAddQuest}
        >
          + Quest
        </button>
      </div>

      {quests.length > 0 && activeQuest && (
        <>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}>
            <select
              aria-label="Select quest to edit"
              value={activeQuest.id}
              onChange={(e) => setSelectedQuestId(e.target.value)}
              style={{ flex: 1 }}
            >
              {quests.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.name} ({q.stages.length} stage{q.stages.length === 1 ? '' : 's'})
                </option>
              ))}
            </select>
            <button
              type="button"
              className="sm"
              onClick={() => addStageToQuest(activeQuest)}
            >
              + Stage
            </button>
            <button
              type="button"
              className="danger sm"
              aria-label={`Delete quest ${activeQuest.name}`}
              onClick={() => deleteQuest(activeQuest.id)}
            >
              Delete
            </button>
          </div>

          <div className="field-group" style={{ marginBottom: 5 }}>
            <label className="field-label" htmlFor={`q-name-${activeQuest.id}`}>
              Quest Title
            </label>
            <input
              id={`q-name-${activeQuest.id}`}
              type="text"
              value={activeQuest.name}
              onChange={(e) =>
                updateQuest(activeQuest.id, (cur) => ({ ...cur, name: e.target.value }))
              }
            />
          </div>

          <div className="field-group" style={{ marginBottom: 6 }}>
            <label className="field-label" htmlFor={`q-desc-${activeQuest.id}`}>
              Journal Summary
            </label>
            <input
              id={`q-desc-${activeQuest.id}`}
              type="text"
              placeholder="Shown in Quest Journal (J)..."
              value={activeQuest.description ?? ''}
              onChange={(e) =>
                updateQuest(activeQuest.id, (cur) => ({
                  ...cur,
                  description: e.target.value || undefined,
                }))
              }
            />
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
              checked={Boolean(activeQuest.activeFromStart)}
              onChange={(e) =>
                updateQuest(activeQuest.id, (cur) => ({
                  ...cur,
                  activeFromStart: e.target.checked,
                  triggers:
                    !e.target.checked && (!cur.triggers || cur.triggers.length === 0)
                      ? [
                          {
                            event: 'flag-set',
                            params: { flag: `${cur.id}_offered` },
                            effect: { type: 'offer', params: {} },
                          },
                        ]
                      : cur.triggers,
                }))
              }
            />
            Active from Start (auto-offered on New Game boot)
          </label>

          {!activeQuest.activeFromStart && (() => {
            const offerTr = activeQuest.triggers?.[0];
            const offerEv = normalizeTriggerEvent(offerTr?.event ?? 'flag-set');
            return (
              <div
                style={{
                  padding: 6,
                  marginBottom: 8,
                  borderRadius: 4,
                  border: '1px solid var(--border)',
                  background: 'rgba(255, 255, 255, 0.02)',
                }}
              >
                <div className="field-label" style={{ marginBottom: 4 }}>
                  Offer Trigger (Starts Quest)
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                  <select
                    aria-label="Quest offer trigger event"
                    value={offerEv}
                    onChange={(e) => {
                      const nextEv = e.target.value as HighLevelTriggerEvent;
                      updateQuest(activeQuest.id, (cur) => ({
                        ...cur,
                        triggers: [buildTriggerForEvent(nextEv, cur.triggers?.[0], true)],
                      }));
                    }}
                  >
                    <option value="flag-set">Flag Set</option>
                    <option value="item-acquired">Item Acquired</option>
                    <option value="zone-entered">Room Entered</option>
                    <option value="prop-state-changed">Prop State Changed</option>
                  </select>
                  {offerEv === 'flag-set' && (
                    <input
                      type="text"
                      aria-label="Quest offer flag ID"
                      placeholder="flag_id"
                      value={getTriggerParamString(offerTr, ['flag', 'key', 'id'])}
                      onChange={(e) =>
                        updateQuest(activeQuest.id, (cur) => ({
                          ...cur,
                          triggers: [
                            {
                              event: 'flag-set',
                              params: { flag: e.target.value.trim() },
                              effect: { type: 'offer', params: {} },
                            },
                          ],
                        }))
                      }
                    />
                  )}
                  {offerEv === 'item-acquired' && (
                    <select
                      aria-label="Quest offer item ID"
                      value={getTriggerParamString(offerTr, ['itemId', 'id'])}
                      onChange={(e) =>
                        updateQuest(activeQuest.id, (cur) => ({
                          ...cur,
                          triggers: [
                            {
                              event: 'item-acquired',
                              params: { itemId: e.target.value },
                              effect: { type: 'offer', params: {} },
                            },
                          ],
                        }))
                      }
                    >
                      <option value="">Select item…</option>
                      {items.map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.name} ({it.id})
                        </option>
                      ))}
                    </select>
                  )}
                  {offerEv === 'zone-entered' && (
                    <select
                      aria-label="Quest offer room ID"
                      value={getTriggerParamString(offerTr, ['roomId', 'zoneId'])}
                      onChange={(e) =>
                        updateQuest(activeQuest.id, (cur) => ({
                          ...cur,
                          triggers: [
                            {
                              event: 'zone-entered',
                              params: { roomId: e.target.value },
                              effect: { type: 'offer', params: {} },
                            },
                          ],
                        }))
                      }
                    >
                      {project.rooms.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} ({r.id})
                        </option>
                      ))}
                    </select>
                  )}
                  {offerEv === 'prop-state-changed' && (
                    <input
                      type="text"
                      aria-label="Quest offer prop key and state"
                      placeholder="room:prop=state"
                      value={`${getTriggerParamString(offerTr, ['propKey'])}=${getTriggerParamString(offerTr, ['stateId', 'toState'])}`}
                      onChange={(e) => {
                        const [pk = '', st = ''] = e.target.value.split('=');
                        updateQuest(activeQuest.id, (cur) => ({
                          ...cur,
                          triggers: [
                            {
                              event: 'prop-state-changed',
                              params: { propKey: pk.trim(), stateId: st.trim() },
                              effect: { type: 'offer', params: {} },
                            },
                          ],
                        }));
                      }}
                    />
                  )}
                </div>
              </div>
            );
          })()}

          {/* Quest Stages */}
          {activeQuest.stages.map((st, sIdx) => {
            const tr = st.triggers?.[0];
            const ev = normalizeTriggerEvent(tr?.event ?? 'flag-set');
            const isProgress = tr?.effect?.type === 'progress';
            const progressCount = Number(tr?.effect?.params?.count ?? 2) || 2;
            const currentPropKey = getTriggerParamString(tr, ['propKey']);
            const currentPropState = getTriggerParamString(tr, ['stateId', 'toState', 'state']);
            const matchedProp = propOptions.find((p) => p.propKey === currentPropKey);

            const patchStage = (updater: (cur: RpgQuestStage) => RpgQuestStage) => {
              updateQuest(activeQuest.id, (q) => ({
                ...q,
                stages: q.stages.map((item, idx) => (idx === sIdx ? updater(item) : item)),
              }));
            };

            const patchPrimaryTrigger = (nextTr: RpgTriggerDefinition) => {
              patchStage((cur) => ({
                ...cur,
                triggers: [nextTr, ...(cur.triggers?.slice(1) ?? [])],
              }));
            };

            return (
              <div
                key={st.id}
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
                    marginBottom: 5,
                  }}
                >
                  <span style={{ fontSize: 11.5, fontWeight: 600 }}>
                    Stage #{sIdx + 1} <code>{st.id}</code>
                  </span>
                  {activeQuest.stages.length > 1 && (
                    <button
                      type="button"
                      className="ghost sm"
                      aria-label={`Remove quest stage ${st.id}`}
                      onClick={() =>
                        updateQuest(activeQuest.id, (q) => ({
                          ...q,
                          stages: q.stages
                            .filter((_, idx) => idx !== sIdx)
                            .map((other) => ({
                              ...other,
                              nextStage: other.nextStage === st.id ? undefined : other.nextStage,
                            })),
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
                    gridTemplateColumns: '1.3fr 1fr',
                    gap: 5,
                    marginBottom: 5,
                  }}
                >
                  <div>
                    <label className="field-label" htmlFor={`qs-name-${activeQuest.id}-${st.id}`}>
                      Stage Name
                    </label>
                    <input
                      id={`qs-name-${activeQuest.id}-${st.id}`}
                      type="text"
                      value={st.name}
                      onChange={(e) => patchStage((cur) => ({ ...cur, name: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className="field-label" htmlFor={`qs-next-${activeQuest.id}-${st.id}`}>
                      Next Stage
                    </label>
                    <select
                      id={`qs-next-${activeQuest.id}-${st.id}`}
                      value={st.nextStage ?? ''}
                      onChange={(e) =>
                        patchStage((cur) => ({
                          ...cur,
                          nextStage: e.target.value || undefined,
                        }))
                      }
                    >
                      <option value="">(Complete Quest)</option>
                      {activeQuest.stages
                        .filter((other) => other.id !== st.id)
                        .map((other) => (
                          <option key={other.id} value={other.id}>
                            → {other.id}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <div className="field-group" style={{ marginBottom: 5 }}>
                  <label className="field-label" htmlFor={`qs-obj-${activeQuest.id}-${st.id}`}>
                    Objective Text
                  </label>
                  <input
                    id={`qs-obj-${activeQuest.id}-${st.id}`}
                    type="text"
                    value={st.objectives?.[0] ?? ''}
                    onChange={(e) =>
                      patchStage((cur) => ({
                        ...cur,
                        objectives: e.target.value.trim() ? [e.target.value] : undefined,
                      }))
                    }
                  />
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 5,
                    marginBottom: 5,
                  }}
                >
                  <div>
                    <label className="field-label" htmlFor={`qs-ev-${activeQuest.id}-${st.id}`}>
                      Trigger Event
                    </label>
                    <select
                      id={`qs-ev-${activeQuest.id}-${st.id}`}
                      value={ev}
                      onChange={(e) =>
                        patchPrimaryTrigger(
                          buildTriggerForEvent(e.target.value as HighLevelTriggerEvent, tr, false),
                        )
                      }
                    >
                      <option value="flag-set">flag-set</option>
                      <option value="item-acquired">item-acquired</option>
                      <option value="zone-entered">zone-entered</option>
                      <option value="prop-state-changed">prop-state-changed</option>
                    </select>
                  </div>

                  {ev === 'flag-set' && (
                    <div>
                      <label className="field-label" htmlFor={`qs-flag-${activeQuest.id}-${st.id}`}>
                        Flag ID
                      </label>
                      <input
                        id={`qs-flag-${activeQuest.id}-${st.id}`}
                        type="text"
                        value={getTriggerParamString(tr, ['flag', 'key', 'id'])}
                        onChange={(e) =>
                          patchPrimaryTrigger({
                            event: 'flag-set',
                            params: { flag: e.target.value.trim() },
                            effect: tr?.effect ?? { type: 'advance', params: {} },
                          })
                        }
                      />
                    </div>
                  )}

                  {ev === 'item-acquired' && (
                    <div>
                      <label className="field-label" htmlFor={`qs-item-${activeQuest.id}-${st.id}`}>
                        Item ID
                      </label>
                      <select
                        id={`qs-item-${activeQuest.id}-${st.id}`}
                        value={getTriggerParamString(tr, ['itemId', 'id'])}
                        onChange={(e) =>
                          patchPrimaryTrigger({
                            event: 'item-acquired',
                            params: { itemId: e.target.value },
                            effect: tr?.effect ?? { type: 'advance', params: {} },
                          })
                        }
                      >
                        <option value="">Select item…</option>
                        {items.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.name} ({it.id})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {ev === 'zone-entered' && (
                    <div>
                      <label className="field-label" htmlFor={`qs-room-${activeQuest.id}-${st.id}`}>
                        Room
                      </label>
                      <select
                        id={`qs-room-${activeQuest.id}-${st.id}`}
                        value={getTriggerParamString(tr, ['roomId', 'zoneId'])}
                        onChange={(e) =>
                          patchPrimaryTrigger({
                            event: 'zone-entered',
                            params: { roomId: e.target.value },
                            effect: tr?.effect ?? { type: 'advance', params: {} },
                          })
                        }
                      >
                        {project.rooms.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name} ({r.id})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {ev === 'prop-state-changed' && (
                    <div>
                      <label className="field-label" htmlFor={`qs-prop-${activeQuest.id}-${st.id}`}>
                        Target Prop
                      </label>
                      <select
                        id={`qs-prop-${activeQuest.id}-${st.id}`}
                        value={currentPropKey}
                        onChange={(e) => {
                          const pk = e.target.value;
                          const prop = propOptions.find((p) => p.propKey === pk);
                          patchPrimaryTrigger({
                            event: 'prop-state-changed',
                            params: {
                              propKey: pk,
                              stateId: prop?.states[1] ?? prop?.states[0] ?? 'open',
                            },
                            effect: tr?.effect ?? { type: 'advance', params: {} },
                          });
                        }}
                      >
                        <option value="">Select prop…</option>
                        {propOptions.map((p) => (
                          <option key={p.propKey} value={p.propKey}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {ev === 'prop-state-changed' && (
                  <div className="field-group" style={{ marginBottom: 5 }}>
                    <label className="field-label" htmlFor={`qs-pstate-${activeQuest.id}-${st.id}`}>
                      Target Prop State
                    </label>
                    {matchedProp ? (
                      <select
                        id={`qs-pstate-${activeQuest.id}-${st.id}`}
                        value={currentPropState}
                        onChange={(e) =>
                          patchPrimaryTrigger({
                            event: 'prop-state-changed',
                            params: { propKey: currentPropKey, stateId: e.target.value },
                            effect: tr?.effect ?? { type: 'advance', params: {} },
                          })
                        }
                      >
                        {matchedProp.states.map((sid) => (
                          <option key={sid} value={sid}>
                            {sid}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={`qs-pstate-${activeQuest.id}-${st.id}`}
                        type="text"
                        placeholder="e.g. open"
                        value={currentPropState}
                        onChange={(e) =>
                          patchPrimaryTrigger({
                            event: 'prop-state-changed',
                            params: { propKey: currentPropKey, stateId: e.target.value.trim() },
                            effect: tr?.effect ?? { type: 'advance', params: {} },
                          })
                        }
                      />
                    )}
                  </div>
                )}

                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10.5 }}>
                    <input
                      type="checkbox"
                      checked={isProgress}
                      onChange={(e) =>
                        patchPrimaryTrigger({
                          event: ev,
                          params: tr?.params ?? {},
                          effect: e.target.checked
                            ? { type: 'progress', params: { count: progressCount } }
                            : { type: 'advance', params: {} },
                        })
                      }
                    />
                    Counted progress
                  </label>
                  {isProgress && (
                    <input
                      type="number"
                      aria-label={`Required count for stage ${st.id}`}
                      min={1}
                      max={99}
                      style={{ width: 58 }}
                      value={progressCount}
                      onChange={(e) => {
                        const c = Math.max(1, Math.min(99, Math.round(Number(e.target.value) || 1)));
                        patchPrimaryTrigger({
                          event: ev,
                          params: tr?.params ?? {},
                          effect: { type: 'progress', params: { count: c } },
                        });
                      }}
                    />
                  )}
                </div>
              </div>
            );
          })}

          {/* Quest Rewards */}
          <div style={{ marginTop: 6 }}>
            <div className="subcard-header" style={{ marginBottom: 4 }}>
              <span style={{ fontSize: 11 }}>
                Completion Rewards ({(activeQuest.rewards ?? []).length})
              </span>
              <button
                type="button"
                className="sm"
                onClick={() => {
                  const nextReward: RpgRewardDefinition = items[0]
                    ? { type: 'item', params: { itemId: items[0].id } }
                    : { type: 'set-flag', params: { flag: `${activeQuest.id}_complete` } };
                  updateQuest(activeQuest.id, (q) => ({
                    ...q,
                    rewards: [...(q.rewards ?? []), nextReward],
                  }));
                }}
              >
                + Reward
              </button>
            </div>

            {(activeQuest.rewards ?? []).map((rw, rIdx) => {
              const rwType = rw.type === 'item' || rw.type === 'xp' ? rw.type : 'set-flag';
              return (
                <div
                  key={`${rw.type}-${rIdx}`}
                  style={{ display: 'grid', gridTemplateColumns: '0.9fr 1.2fr auto', gap: 5, marginBottom: 4 }}
                >
                  <select
                    aria-label={`Quest reward ${rIdx + 1} type`}
                    value={rwType}
                    onChange={(e) => {
                      const t = e.target.value;
                      const replacement: RpgRewardDefinition =
                        t === 'item'
                          ? { type: 'item', params: { itemId: items[0]?.id ?? '' } }
                          : t === 'xp'
                            ? { type: 'xp', params: { amount: 50 } }
                            : { type: 'set-flag', params: { flag: `${activeQuest.id}_reward` } };
                      updateQuest(activeQuest.id, (q) => ({
                        ...q,
                        rewards: (q.rewards ?? []).map((cur, i) => (i === rIdx ? replacement : cur)),
                      }));
                    }}
                  >
                    <option value="set-flag">Set Flag</option>
                    <option value="item">Grant Item</option>
                    <option value="xp">XP</option>
                  </select>

                  {rwType === 'item' ? (
                    <select
                      aria-label={`Quest reward ${rIdx + 1} item`}
                      value={String(rw.params.itemId ?? '')}
                      onChange={(e) =>
                        updateQuest(activeQuest.id, (q) => ({
                          ...q,
                          rewards: (q.rewards ?? []).map((cur, i) =>
                            i === rIdx ? { type: 'item', params: { itemId: e.target.value } } : cur,
                          ),
                        }))
                      }
                    >
                      <option value="">Select item…</option>
                      {items.map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.name} ({it.id})
                        </option>
                      ))}
                    </select>
                  ) : rwType === 'xp' ? (
                    <input
                      type="number"
                      aria-label={`Quest reward ${rIdx + 1} XP`}
                      min={1}
                      max={100000}
                      value={Number(rw.params.amount ?? 50)}
                      onChange={(e) =>
                        updateQuest(activeQuest.id, (q) => ({
                          ...q,
                          rewards: (q.rewards ?? []).map((cur, i) =>
                            i === rIdx
                              ? { type: 'xp', params: { amount: Math.max(1, Number(e.target.value) || 1) } }
                              : cur,
                          ),
                        }))
                      }
                    />
                  ) : (
                    <input
                      type="text"
                      aria-label={`Quest reward ${rIdx + 1} flag`}
                      value={String(rw.params.flag ?? rw.params.key ?? '')}
                      onChange={(e) =>
                        updateQuest(activeQuest.id, (q) => ({
                          ...q,
                          rewards: (q.rewards ?? []).map((cur, i) =>
                            i === rIdx
                              ? { type: 'set-flag', params: { flag: e.target.value.trim() } }
                              : cur,
                          ),
                        }))
                      }
                    />
                  )}

                  <button
                    type="button"
                    className="ghost sm"
                    aria-label={`Remove quest reward ${rIdx + 1}`}
                    onClick={() =>
                      updateQuest(activeQuest.id, (q) => {
                        const next = (q.rewards ?? []).filter((_, i) => i !== rIdx);
                        return { ...q, rewards: next.length > 0 ? next : undefined };
                      })
                    }
                  >
                    ✕
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}

      {auditFindings.length > 0 && (
        <div style={{ marginTop: 8 }}>
          {auditFindings.slice(0, 6).map((f, idx) => (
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
