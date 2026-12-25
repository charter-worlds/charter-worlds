// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/CharacterAuthoringPanel.tsx
// Strictly prop-driven 3D Character placement ([Place Character Ahead] with WalkGrid floor snap),
// Phase 12 Encounter/Cognition authoring (role, combatStats, aiProfile, faction, opt-in [Confront]
// vs engageOnEntry / aggroRadiusMeters, defeatSetsFlag, lootItemIds), and straight-RGBA dilated
// <= 128 KiB WebP standee sprite uploader.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_OCCUPANT_COLLISION_RADIUS_METERS,
  DEFAULT_OCCUPANT_INTERACT_RADIUS_METERS,
  type OccupantAiProfile,
  type OccupantAnchor3D,
  type OccupantCombatStats,
  type RoomNode,
  type RoomOccupant,
  type RpgItemDefinition,
  type SpdxAssetLicense,
  type WalkWorldProject,
} from '../../shared/schema.js';
import {
  DEFAULT_SPLAT_SPAWN_POSE,
  computePortalAheadPosition,
  type SplatSpawnPose,
} from '../../shared/splat-math.js';
import { decodeWalkGrid, sampleWalkGridFloorY } from '../../shared/walk-grid-runtime.js';
import { spriteAssetUrl } from '../api.js';

export type StandeeKindOption = 'cutout-1dir' | 'turnaround-4dir' | 'turnaround-8dir';

export const AUTHORING_OCCUPANT_ROLES: readonly RoomOccupant['role'][] = [
  'npc',
  'merchant',
  'guard',
  'companion',
  'hostile',
] as const;

export const AUTHORING_AI_PROFILES: readonly OccupantAiProfile[] = [
  'passive',
  'aggressive',
  'territorial',
  'calculating',
  'cowardly',
  'follower',
] as const;

export function getDefaultCombatStatsForRole(role: RoomOccupant['role']): OccupantCombatStats {
  if (role === 'hostile') {
    return { maxHp: 18, maxStamina: 6, might: 4, agility: 3, will: 3 };
  }
  return { maxHp: 12, maxStamina: 6, might: 3, agility: 3, will: 3 };
}

export function getDefaultAiProfileForRole(role: RoomOccupant['role']): OccupantAiProfile {
  if (role === 'hostile') return 'territorial';
  if (role === 'companion') return 'follower';
  return 'passive';
}

export interface OccupantCombatConfigSectionProps {
  occ: RoomOccupant;
  items: readonly RpgItemDefinition[];
  idPrefix: string;
  showRoleSelector?: boolean;
  onPatchOccupant: (updater: (cur: RoomOccupant) => RoomOccupant) => void;
}

export const OccupantCombatConfigSection: React.FC<OccupantCombatConfigSectionProps> = ({
  occ,
  items,
  idPrefix,
  showRoleSelector = false,
  onPatchOccupant,
}) => {
  const [selectedLootId, setSelectedLootId] = useState<string>('');
  const [customLootId, setCustomLootId] = useState<string>('');

  const isCombatRole = occ.role === 'hostile' || occ.role === 'companion';
  const hasExplicitCombat = Boolean(
    occ.combatStats ||
      occ.engageOnEntry ||
      occ.aggroRadiusMeters !== undefined ||
      occ.defeatSetsFlag ||
      (occ.lootItemIds && occ.lootItemIds.length > 0),
  );
  const showCombatFields = isCombatRole || hasExplicitCombat;
  const effectiveStats = occ.combatStats ?? getDefaultCombatStatsForRole(occ.role);
  const effectiveAiProfile = occ.aiProfile ?? getDefaultAiProfileForRole(occ.role);
  const lootIds = occ.lootItemIds ?? [];
  const availableItems = items.filter((it) => !lootIds.includes(it.id));
  const nextLootChoice = selectedLootId && availableItems.some((it) => it.id === selectedLootId)
    ? selectedLootId
    : availableItems[0]?.id ?? '';

  const patchCombatStat = (
    field: keyof OccupantCombatStats,
    rawValue: string,
    minVal: number,
    maxVal: number,
  ) => {
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.max(minVal, Math.min(maxVal, Math.round(parsed)));
    onPatchOccupant((cur) => {
      const base = cur.combatStats ?? getDefaultCombatStatsForRole(cur.role);
      return {
        ...cur,
        combatStats: {
          ...base,
          [field]: clamped,
        },
      };
    });
  };

  const addLootItemId = (itemId: string) => {
    const clean = itemId.trim();
    if (!clean) return;
    onPatchOccupant((cur) => {
      const existing = cur.lootItemIds ?? [];
      if (existing.includes(clean) || existing.length >= 16) return cur;
      return { ...cur, lootItemIds: [...existing, clean] };
    });
  };

  const removeLootItemId = (itemId: string) => {
    onPatchOccupant((cur) => {
      const next = (cur.lootItemIds ?? []).filter((id) => id !== itemId);
      return { ...cur, lootItemIds: next.length > 0 ? next : undefined };
    });
  };

  return (
    <div
      style={{
        padding: 6,
        marginTop: 6,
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
          gap: 6,
          marginBottom: 5,
          flexWrap: 'wrap',
        }}
      >
        <span style={{ fontSize: 11, fontWeight: 600 }}>
          Encounter, Cognition &amp; Faction
        </span>
        {!isCombatRole && (
          <label
            htmlFor={`${idPrefix}-combat-enable-${occ.id}`}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10.5 }}
          >
            <input
              id={`${idPrefix}-combat-enable-${occ.id}`}
              type="checkbox"
              checked={Boolean(occ.combatStats)}
              onChange={(e) =>
                onPatchOccupant((cur) => ({
                  ...cur,
                  combatStats: e.target.checked
                    ? cur.combatStats ?? getDefaultCombatStatsForRole(cur.role)
                    : undefined,
                }))
              }
            />
            Custom Combat Stats
          </label>
        )}
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: showRoleSelector ? 'repeat(3, minmax(0, 1fr))' : '1fr 1fr',
          gap: 5,
          marginBottom: 6,
        }}
      >
        {showRoleSelector && (
          <div>
            <label className="field-label" htmlFor={`${idPrefix}-role-${occ.id}`}>
              Role
            </label>
            <select
              id={`${idPrefix}-role-${occ.id}`}
              value={occ.role}
              onChange={(e) => {
                const nextRole = e.target.value as RoomOccupant['role'];
                onPatchOccupant((cur) => ({
                  ...cur,
                  role: nextRole,
                  aiProfile: cur.aiProfile ?? getDefaultAiProfileForRole(nextRole),
                }));
              }}
            >
              {AUTHORING_OCCUPANT_ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="field-label" htmlFor={`${idPrefix}-ai-${occ.id}`}>
            AI Profile
          </label>
          <select
            id={`${idPrefix}-ai-${occ.id}`}
            value={effectiveAiProfile}
            onChange={(e) =>
              onPatchOccupant((cur) => ({
                ...cur,
                aiProfile: e.target.value as OccupantAiProfile,
              }))
            }
          >
            {!AUTHORING_AI_PROFILES.includes(effectiveAiProfile) && (
              <option value={effectiveAiProfile}>{effectiveAiProfile}</option>
            )}
            {AUTHORING_AI_PROFILES.map((prof) => (
              <option key={prof} value={prof}>
                {prof}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor={`${idPrefix}-faction-${occ.id}`}>
            Faction
          </label>
          <input
            id={`${idPrefix}-faction-${occ.id}`}
            type="text"
            placeholder={
              occ.role === 'companion'
                ? 'player-party'
                : occ.role === 'hostile'
                  ? 'hostile'
                  : 'neutral'
            }
            value={occ.faction ?? ''}
            onChange={(e) =>
              onPatchOccupant((cur) => ({
                ...cur,
                faction: e.target.value.trim() || undefined,
              }))
            }
          />
        </div>
      </div>

      {showCombatFields && (
        <>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
              gap: 4,
              marginBottom: 6,
            }}
          >
            <div>
              <label className="field-label" htmlFor={`${idPrefix}-hp-${occ.id}`}>
                Max HP
              </label>
              <input
                id={`${idPrefix}-hp-${occ.id}`}
                type="number"
                min={1}
                max={9999}
                step={1}
                value={effectiveStats.maxHp}
                onChange={(e) => patchCombatStat('maxHp', e.target.value, 1, 9999)}
              />
            </div>
            <div>
              <label className="field-label" htmlFor={`${idPrefix}-stam-${occ.id}`}>
                Stamina
              </label>
              <input
                id={`${idPrefix}-stam-${occ.id}`}
                type="number"
                min={0}
                max={999}
                step={1}
                value={effectiveStats.maxStamina}
                onChange={(e) => patchCombatStat('maxStamina', e.target.value, 0, 999)}
              />
            </div>
            <div>
              <label className="field-label" htmlFor={`${idPrefix}-might-${occ.id}`}>
                Might
              </label>
              <input
                id={`${idPrefix}-might-${occ.id}`}
                type="number"
                min={0}
                max={100}
                step={1}
                value={effectiveStats.might}
                onChange={(e) => patchCombatStat('might', e.target.value, 0, 100)}
              />
            </div>
            <div>
              <label className="field-label" htmlFor={`${idPrefix}-agil-${occ.id}`}>
                Agility
              </label>
              <input
                id={`${idPrefix}-agil-${occ.id}`}
                type="number"
                min={0}
                max={100}
                step={1}
                value={effectiveStats.agility}
                onChange={(e) => patchCombatStat('agility', e.target.value, 0, 100)}
              />
            </div>
            <div>
              <label className="field-label" htmlFor={`${idPrefix}-will-${occ.id}`}>
                Will
              </label>
              <input
                id={`${idPrefix}-will-${occ.id}`}
                type="number"
                min={0}
                max={100}
                step={1}
                value={effectiveStats.will}
                onChange={(e) => patchCombatStat('will', e.target.value, 0, 100)}
              />
            </div>
          </div>

          {(occ.role === 'hostile' ||
            occ.engageOnEntry ||
            occ.aggroRadiusMeters !== undefined ||
            occ.defeatSetsFlag ||
            lootIds.length > 0) && (
            <>
              <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', marginBottom: 5 }}>
                Engagement mode:{' '}
                <strong>
                  {occ.engageOnEntry
                    ? 'Engage on Room Entry'
                    : occ.aggroRadiusMeters !== undefined
                      ? `WalkGrid LOS Proximity (${occ.aggroRadiusMeters} m)`
                      : 'Opt-in [Confront] / [E] (default)'}
                </strong>
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 5,
                  alignItems: 'end',
                  marginBottom: 6,
                }}
              >
                <label
                  htmlFor={`${idPrefix}-engage-${occ.id}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 5,
                    fontSize: 11,
                    paddingBottom: 6,
                  }}
                >
                  <input
                    id={`${idPrefix}-engage-${occ.id}`}
                    type="checkbox"
                    checked={Boolean(occ.engageOnEntry)}
                    onChange={(e) =>
                      onPatchOccupant((cur) => ({
                        ...cur,
                        engageOnEntry: e.target.checked || undefined,
                      }))
                    }
                  />
                  Engage on Entry
                </label>
                <div>
                  <label className="field-label" htmlFor={`${idPrefix}-aggro-${occ.id}`}>
                    Aggro Radius (m, blank = [Confront])
                  </label>
                  <input
                    id={`${idPrefix}-aggro-${occ.id}`}
                    type="number"
                    min={0.5}
                    max={20}
                    step={0.5}
                    placeholder="Opt-in [Confront]"
                    value={occ.aggroRadiusMeters ?? ''}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      if (!raw) {
                        onPatchOccupant((cur) => ({ ...cur, aggroRadiusMeters: undefined }));
                        return;
                      }
                      const v = Number(raw);
                      if (!Number.isFinite(v)) return;
                      onPatchOccupant((cur) => ({
                        ...cur,
                        aggroRadiusMeters: Math.max(0.5, Math.min(20, v)),
                      }));
                    }}
                  />
                </div>
              </div>

              <div className="field-group" style={{ marginBottom: 6 }}>
                <label className="field-label" htmlFor={`${idPrefix}-defflag-${occ.id}`}>
                  Defeat Sets Flag (optional)
                </label>
                <input
                  id={`${idPrefix}-defflag-${occ.id}`}
                  type="text"
                  placeholder="e.g. crypt_guardian_cleared"
                  value={occ.defeatSetsFlag ?? ''}
                  onChange={(e) =>
                    onPatchOccupant((cur) => ({
                      ...cur,
                      defeatSetsFlag: e.target.value.trim() || undefined,
                    }))
                  }
                />
              </div>

              <div>
                <div className="field-label">Defeat Loot Items ({lootIds.length})</div>
                {lootIds.length > 0 && (
                  <div className="loot-chip-list">
                    {lootIds.map((itemId) => {
                      const matched = items.find((it) => it.id === itemId);
                      return (
                        <span key={itemId} className="loot-chip">
                          <span>{matched ? `${matched.name} (${itemId})` : itemId}</span>
                          <button
                            type="button"
                            aria-label={`Remove loot item ${itemId} from ${occ.name}`}
                            onClick={() => removeLootItemId(itemId)}
                          >
                            ✕
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}
                {availableItems.length > 0 ? (
                  <div style={{ display: 'flex', gap: 5 }}>
                    <select
                      aria-label={`Select loot item to add to ${occ.name}`}
                      style={{ flex: 1 }}
                      value={nextLootChoice}
                      onChange={(e) => setSelectedLootId(e.target.value)}
                    >
                      {availableItems.map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.name} ({it.id})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="sm"
                      style={{ whiteSpace: 'nowrap' }}
                      disabled={!nextLootChoice}
                      onClick={() => addLootItemId(nextLootChoice)}
                    >
                      + Add Loot
                    </button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 5 }}>
                    <input
                      type="text"
                      aria-label={`Custom loot item ID for ${occ.name}`}
                      placeholder={
                        items.length === 0
                          ? 'Add RPG items or enter item ID...'
                          : 'All catalog items added'
                      }
                      value={customLootId}
                      onChange={(e) => setCustomLootId(e.target.value)}
                    />
                    <button
                      type="button"
                      className="sm"
                      style={{ whiteSpace: 'nowrap' }}
                      disabled={!customLootId.trim()}
                      onClick={() => {
                        addLootItemId(customLootId);
                        setCustomLootId('');
                      }}
                    >
                      + Add Loot
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};

export interface CharacterAuthoringPanelProps {
  project: WalkWorldProject;
  room: RoomNode;
  focusedOccupantId?: string;
  focusNonce?: number;
  getCurrentSplatPose?: () => SplatSpawnPose | null;
  onPatchRoom: (updater: (room: RoomNode) => RoomNode) => void;
  onAddOccupant: () => void;
  onUploadOccupantSprite: (params: {
    roomId: string;
    occupantId: string;
    file: File;
    kind: StandeeKindOption;
    license: SpdxAssetLicense;
  }) => Promise<void>;
}

function wrapYawDeg(deg: number): number {
  const wrapped = (((deg % 360) + 540) % 360) - 180;
  const rounded = Math.round(wrapped * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export const CharacterAuthoringPanel: React.FC<CharacterAuthoringPanelProps> = ({
  project,
  room,
  focusedOccupantId,
  focusNonce,
  getCurrentSplatPose,
  onPatchRoom,
  onAddOccupant,
  onUploadOccupantSprite,
}) => {
  const bakedSplat = room.neural.bakedSplat;
  const occupantAnchors = bakedSplat?.occupantAnchors ?? {};
  const dialogues = project.rpg?.dialogues ?? [];
  const items = project.rpg?.items ?? [];

  const [uploadingOccId, setUploadingOccId] = useState<string | null>(null);
  const [kindByOcc, setKindByOcc] = useState<Record<string, StandeeKindOption>>({});
  const [licenseByOcc, setLicenseByOcc] = useState<Record<string, SpdxAssetLicense>>({});
  const fileInputsRef = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => {
    if (!focusedOccupantId || !focusNonce) return;
    const el = document.getElementById(`char-occ-card-${focusedOccupantId}`);
    if (el) {
      const reduceMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
      el.focus();
    }
  }, [focusedOccupantId, focusNonce]);

  const decodedWalkGrid = useMemo(() => {
    if (!bakedSplat?.walkGrid) return null;
    try {
      return decodeWalkGrid(bakedSplat.walkGrid);
    } catch {
      return null;
    }
  }, [bakedSplat?.walkGrid]);

  const placedCount = room.occupants.filter((occ) => Boolean(occupantAnchors[occ.id])).length;

  const patchOccupant = (occupantId: string, updater: (cur: RoomOccupant) => RoomOccupant) => {
    onPatchRoom((r) => ({
      ...r,
      occupants: r.occupants.map((o) => (o.id === occupantId ? updater(o) : o)),
    }));
  };

  const setOccupantAnchor = (
    occupantId: string,
    updater: (prev: OccupantAnchor3D | undefined) => OccupantAnchor3D | undefined,
  ) => {
    onPatchRoom((r) => {
      const splat = r.neural.bakedSplat;
      if (!splat) return r;
      const nextMap = { ...(splat.occupantAnchors ?? {}) };
      const nextVal = updater(nextMap[occupantId]);
      if (nextVal) nextMap[occupantId] = nextVal;
      else delete nextMap[occupantId];
      return {
        ...r,
        neural: {
          ...r.neural,
          bakedSplat: {
            ...splat,
            occupantAnchors: Object.keys(nextMap).length > 0 ? nextMap : undefined,
          },
        },
      };
    });
  };

  const bindOccupantDialogue = (occupantId: string, dialogueId: string | undefined) => {
    onPatchRoom((r) => {
      const nextOccupants = r.occupants.map((o) =>
        o.id === occupantId ? { ...o, dialogueId } : o,
      );
      const splat = r.neural.bakedSplat;
      if (!splat?.occupantAnchors?.[occupantId]) {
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
              [occupantId]: {
                ...splat.occupantAnchors[occupantId]!,
                dialogueId,
              },
            },
          },
        },
      };
    });
  };

  const handlePlaceAhead = (occupantId: string, occDialogueId?: string) => {
    if (!bakedSplat) return;
    const pose =
      getCurrentSplatPose?.() ?? bakedSplat.spawnPose ?? DEFAULT_SPLAT_SPAWN_POSE;
    const ahead = computePortalAheadPosition(pose, 2.0, pose.moveRadiusMeters);
    const sampledFloorY = decodedWalkGrid
      ? sampleWalkGridFloorY(decodedWalkGrid, ahead[0], ahead[2])
      : null;
    const footY =
      sampledFloorY !== null
        ? Math.round(sampledFloorY * 1000) / 1000
        : Math.round((pose.position[1] - 1.65) * 1000) / 1000;
    const facingYawDeg = wrapYawDeg(pose.yawDeg + 180);

    setOccupantAnchor(occupantId, (prev) => ({
      position: [ahead[0], footY, ahead[2]],
      facingYawDeg,
      collisionRadiusMeters: prev?.collisionRadiusMeters ?? DEFAULT_OCCUPANT_COLLISION_RADIUS_METERS,
      interactRadiusMeters: prev?.interactRadiusMeters ?? DEFAULT_OCCUPANT_INTERACT_RADIUS_METERS,
      solid: prev?.solid ?? true,
      dialogueId: prev?.dialogueId ?? occDialogueId,
      standeeVisual: prev?.standeeVisual,
      label: prev?.label,
    }));
  };

  const handleSpriteFile = async (occupantId: string, file: File | undefined) => {
    if (!file) return;
    setUploadingOccId(occupantId);
    try {
      const rawKind = occupantAnchors[occupantId]?.standeeVisual?.kind;
      const existingKind: StandeeKindOption | undefined =
        rawKind && rawKind !== 'prop-strip' ? rawKind : undefined;
      const existingLicense = occupantAnchors[occupantId]?.standeeVisual?.provenance?.license;
      await onUploadOccupantSprite({
        roomId: room.id,
        occupantId,
        file,
        kind: kindByOcc[occupantId] ?? existingKind ?? 'cutout-1dir',
        license: licenseByOcc[occupantId] ?? existingLicense ?? 'CC0-1.0',
      });
    } finally {
      setUploadingOccId(null);
    }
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
          3D Characters &amp; Standees ({placedCount}/{room.occupants.length} placed in 3D)
        </span>
        <button type="button" className="sm" onClick={onAddOccupant}>
          + Character
        </button>
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 8 }}>
        Place room occupants into the 3DGS stage with floor-snapped feet, solid{' '}
        <code>0.30 m</code> collision, encounter stats/cognition, and optional straight-RGBA dilated
        WebP standee art (<code>&le; 128 KiB</code>).
      </div>

      {room.occupants.length === 0 ? (
        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
          No occupants in this room yet. Click “+ Character” to add an NPC, merchant, hostile, or
          companion.
        </div>
      ) : (
        room.occupants.map((occ) => {
          const anchor = occupantAnchors[occ.id];
          const vis = anchor?.standeeVisual;
          const visKind: StandeeKindOption | undefined =
            vis?.kind && vis.kind !== 'prop-strip' ? vis.kind : undefined;
          const selectedKind: StandeeKindOption =
            kindByOcc[occ.id] ?? visKind ?? 'cutout-1dir';
          const selectedLicense: SpdxAssetLicense =
            licenseByOcc[occ.id] ?? vis?.provenance?.license ?? 'CC0-1.0';
          const spriteUrl = vis
            ? spriteAssetUrl(project.id, vis.relativePath, vis.sha256)
            : null;
          const activeDialogueId = anchor?.dialogueId ?? occ.dialogueId ?? '';
          const isFocused = focusedOccupantId === occ.id;

          return (
            <div
              key={occ.id}
              id={`char-occ-card-${occ.id}`}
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
                  flexWrap: 'wrap',
                }}
              >
                <span style={{ fontSize: 11.5, fontWeight: 600 }}>
                  {occ.name}{' '}
                  <span
                    className={`pill ${
                      occ.role === 'hostile'
                        ? 'warn'
                        : occ.role === 'companion'
                          ? 'emerald'
                          : ''
                    }`}
                    style={{ marginLeft: 4 }}
                  >
                    {occ.role}
                  </span>
                </span>
                <div style={{ display: 'flex', gap: 4 }}>
                  {bakedSplat && (
                    <>
                      <button
                        type="button"
                        className="emerald sm"
                        onClick={() => handlePlaceAhead(occ.id, occ.dialogueId)}
                        title={`Place ${occ.name} 2 m ahead of camera snapped to the room floor`}
                      >
                        {anchor ? 'Reposition Ahead' : 'Place Character Ahead'}
                      </button>
                      {anchor && (
                        <button
                          type="button"
                          className="sm"
                          aria-label={`Clear 3D anchor for ${occ.name}`}
                          onClick={() => setOccupantAnchor(occ.id, () => undefined)}
                        >
                          Clear 3D
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              <OccupantCombatConfigSection
                occ={occ}
                items={items}
                idPrefix="char"
                showRoleSelector
                onPatchOccupant={(updater) => patchOccupant(occ.id, updater)}
              />

              {anchor && (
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
                      <label className="field-label" htmlFor={`occ-x-${occ.id}`}>
                        Pos X (m)
                      </label>
                      <input
                        id={`occ-x-${occ.id}`}
                        type="number"
                        step={0.05}
                        value={anchor.position[0]}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isFinite(v)) return;
                          setOccupantAnchor(occ.id, (prev) =>
                            prev ? { ...prev, position: [v, prev.position[1], prev.position[2]] } : prev,
                          );
                        }}
                      />
                    </div>
                    <div>
                      <label className="field-label" htmlFor={`occ-y-${occ.id}`}>
                        Foot Y (m)
                      </label>
                      <input
                        id={`occ-y-${occ.id}`}
                        type="number"
                        step={0.05}
                        value={anchor.position[1]}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isFinite(v)) return;
                          setOccupantAnchor(occ.id, (prev) =>
                            prev ? { ...prev, position: [prev.position[0], v, prev.position[2]] } : prev,
                          );
                        }}
                      />
                    </div>
                    <div>
                      <label className="field-label" htmlFor={`occ-z-${occ.id}`}>
                        Pos Z (m)
                      </label>
                      <input
                        id={`occ-z-${occ.id}`}
                        type="number"
                        step={0.05}
                        value={anchor.position[2]}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isFinite(v)) return;
                          setOccupantAnchor(occ.id, (prev) =>
                            prev ? { ...prev, position: [prev.position[0], prev.position[1], v] } : prev,
                          );
                        }}
                      />
                    </div>
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                      gap: 5,
                      marginBottom: 6,
                    }}
                  >
                    <div>
                      <label className="field-label" htmlFor={`occ-yaw-${occ.id}`}>
                        Facing (°)
                      </label>
                      <input
                        id={`occ-yaw-${occ.id}`}
                        type="number"
                        step={5}
                        min={-360}
                        max={360}
                        value={anchor.facingYawDeg}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isFinite(v)) return;
                          setOccupantAnchor(occ.id, (prev) =>
                            prev ? { ...prev, facingYawDeg: Math.max(-360, Math.min(360, v)) } : prev,
                          );
                        }}
                      />
                    </div>
                    <div>
                      <label className="field-label" htmlFor={`occ-col-${occ.id}`}>
                        Solid R (m)
                      </label>
                      <input
                        id={`occ-col-${occ.id}`}
                        type="number"
                        step={0.05}
                        min={0}
                        max={0.8}
                        value={anchor.collisionRadiusMeters}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isFinite(v)) return;
                          setOccupantAnchor(occ.id, (prev) =>
                            prev
                              ? { ...prev, collisionRadiusMeters: Math.max(0, Math.min(0.8, v)) }
                              : prev,
                          );
                        }}
                      />
                    </div>
                    <div>
                      <label className="field-label" htmlFor={`occ-int-${occ.id}`}>
                        Talk R (m)
                      </label>
                      <input
                        id={`occ-int-${occ.id}`}
                        type="number"
                        step={0.1}
                        min={0.4}
                        max={5}
                        value={anchor.interactRadiusMeters}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isFinite(v)) return;
                          setOccupantAnchor(occ.id, (prev) =>
                            prev
                              ? { ...prev, interactRadiusMeters: Math.max(0.4, Math.min(5, v)) }
                              : prev,
                          );
                        }}
                      />
                    </div>
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr auto',
                      gap: 6,
                      alignItems: 'end',
                      marginBottom: 8,
                    }}
                  >
                    <div>
                      <label className="field-label" htmlFor={`occ-dlg-${occ.id}`}>
                        Bound RPG Dialogue
                      </label>
                      <select
                        id={`occ-dlg-${occ.id}`}
                        value={activeDialogueId}
                        onChange={(e) => bindOccupantDialogue(occ.id, e.target.value || undefined)}
                      >
                        <option value="">None (greeting line only)</option>
                        {dialogues.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.id} ({Object.keys(d.nodes).length} nodes)
                          </option>
                        ))}
                      </select>
                    </div>
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 5,
                        fontSize: 11,
                        paddingBottom: 6,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={anchor.solid !== false}
                        onChange={(e) =>
                          setOccupantAnchor(occ.id, (prev) =>
                            prev ? { ...prev, solid: e.target.checked } : prev,
                          )
                        }
                      />
                      Solid
                    </label>
                  </div>

                  {/* Standee WebP Sprite Uploader */}
                  <div
                    style={{
                      padding: 6,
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
                        gap: 6,
                        marginBottom: 6,
                      }}
                    >
                      <span style={{ fontSize: 11, fontWeight: 600 }}>
                        Standee Sprite (.webp &le; 128 KiB)
                      </span>
                      {vis && (
                        <button
                          type="button"
                          className="danger sm"
                          aria-label={`Clear Sprite for ${occ.name}`}
                          onClick={() =>
                            setOccupantAnchor(occ.id, (prev) =>
                              prev ? { ...prev, standeeVisual: undefined } : prev,
                            )
                          }
                        >
                          Clear Sprite
                        </button>
                      )}
                    </div>

                    {vis && spriteUrl && (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          marginBottom: 6,
                        }}
                      >
                        <img
                          src={spriteUrl}
                          alt={`${occ.name} standee sprite`}
                          style={{
                            width: 48,
                            height: 48,
                            objectFit: 'contain',
                            borderRadius: 4,
                            background: 'rgba(255,255,255,0.06)',
                            border: '1px solid var(--border)',
                          }}
                        />
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          <span className="pill emerald">
                            {(vis.byteLength / 1024).toFixed(1)} KiB
                          </span>
                          <span className="pill">
                            {vis.widthPx}×{vis.heightPx} · {vis.frameCount}-dir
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

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        gap: 5,
                        marginBottom: 6,
                      }}
                    >
                      <div>
                        <label className="field-label" htmlFor={`occ-sprite-kind-${occ.id}`}>
                          Sprite Layout
                        </label>
                        <select
                          id={`occ-sprite-kind-${occ.id}`}
                          value={selectedKind}
                          onChange={(e) =>
                            setKindByOcc((prev) => ({
                              ...prev,
                              [occ.id]: e.target.value as StandeeKindOption,
                            }))
                          }
                        >
                          <option value="cutout-1dir">1-Dir Cutout</option>
                          <option value="turnaround-4dir">4-Dir Turnaround Strip</option>
                          <option value="turnaround-8dir">8-Dir Turnaround Strip</option>
                        </select>
                      </div>
                      <div>
                        <label className="field-label" htmlFor={`occ-sprite-lic-${occ.id}`}>
                          SPDX License
                        </label>
                        <select
                          id={`occ-sprite-lic-${occ.id}`}
                          value={selectedLicense}
                          onChange={(e) =>
                            setLicenseByOcc((prev) => ({
                              ...prev,
                              [occ.id]: e.target.value as SpdxAssetLicense,
                            }))
                          }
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
                          <label className="field-label" htmlFor={`occ-sprite-w-${occ.id}`}>
                            World Width (m)
                          </label>
                          <input
                            id={`occ-sprite-w-${occ.id}`}
                            type="number"
                            step={0.05}
                            min={0.15}
                            max={1.6}
                            value={vis.worldWidthMeters}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (!Number.isFinite(v)) return;
                              setOccupantAnchor(occ.id, (prev) =>
                                prev?.standeeVisual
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
                          <label className="field-label" htmlFor={`occ-sprite-h-${occ.id}`}>
                            World Height (m)
                          </label>
                          <input
                            id={`occ-sprite-h-${occ.id}`}
                            type="number"
                            step={0.05}
                            min={0.25}
                            max={4.0}
                            value={vis.worldHeightMeters}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (!Number.isFinite(v)) return;
                              setOccupantAnchor(occ.id, (prev) =>
                                prev?.standeeVisual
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
                      ref={(el) => {
                        fileInputsRef.current[occ.id] = el;
                      }}
                      type="file"
                      accept="image/png,image/webp,image/jpeg"
                      aria-label={`Upload standee sprite image for ${occ.name}`}
                      tabIndex={-1}
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        void handleSpriteFile(occ.id, e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      className="sm"
                      disabled={uploadingOccId === occ.id}
                      onClick={() => fileInputsRef.current[occ.id]?.click()}
                    >
                      {uploadingOccId === occ.id
                        ? 'Encoding dilated WebP…'
                        : vis
                          ? '⬆ Replace Standee Sprite'
                          : '⬆ Upload Standee Sprite'}
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })
      )}
    </div>
  );
};
