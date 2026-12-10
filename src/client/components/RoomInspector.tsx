// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/RoomInspector.tsx
// Right Pane: Space / Cast & Rules / <=44 KB Anchors / Live Prompt Compiler & Linter / World Settings.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  getAuthoredDefaultVisualKey,
  resolveRoomAnchor,
} from '../../shared/anchor-resolver.js';
import { ART_STYLE_PRESETS } from '../../shared/art-presets.js';
import {
  compileRoomSeed,
  lintWorldSeed,
  measureWorldSetupWireBytes,
} from '../../shared/prompt-compiler.js';
import {
  ANCHOR_MAX_BYTES,
  DEFAULT_NEGATIVE_PROMPT_HINTS,
  WEBRTC_SCTP_MAX_BYTES,
  slugifyId,
  type CausalRuleSpec,
  type PortalAnchor3D,
  type RoomInteractable,
  type RoomLandmark,
  type RoomNode,
  type RoomOccupant,
  type SpdxAssetLicense,
  type WalkWorldProject,
} from '../../shared/schema.js';

function getLicensePillInfo(prov: {
  license: SpdxAssetLicense;
  commercialUseAllowed: boolean;
}): { label: string; className: string } {
  if (!prov.commercialUseAllowed || prov.license === 'CC-BY-NC-SA-4.0') {
    return { label: `NC — Non-Commercial (${prov.license})`, className: 'pill warn' };
  }
  if (prov.license === 'UNSPECIFIED') {
    return { label: 'Unspecified', className: 'pill' };
  }
  if (prov.license === 'PROPRIETARY') {
    return { label: 'Proprietary', className: 'pill sky' };
  }
  return { label: `Commercial OK (${prov.license})`, className: 'pill emerald' };
}
import {
  generateSyntheticChapelSplatPly,
  type SplatFormat,
} from '../../shared/splat-codec.js';
import {
  DEFAULT_SPLAT_SPAWN_POSE,
  coTransformPoseAndPortals,
  computeAutoCenterAndFloor,
  computePortalAheadPosition,
  normalizeSplatTransform,
  type SplatBasisPreset,
  type SplatSpawnPose,
  type SplatTransform,
} from '../../shared/splat-math.js';
import {
  anchorImageUrl,
  fetchRoomSplatBytes,
  type ClientAnchorSlot,
  type RoomCompiledDiagnostic,
} from '../api.js';
import { decodeSplatOffThread, sharedSplatLruCache } from '../splat-lru-cache.js';

type InspectorTab = 'space' | 'cast' | 'anchors' | 'prompt' | 'world';

interface RoomInspectorProps {
  project: WalkWorldProject;
  room: RoomNode;
  serverDiagnostic?: RoomCompiledDiagnostic;
  fromRoomId?: string;
  activeRoomVisualKey?: string;
  presentEntityIds?: string[];
  onChangeProject(next: WalkWorldProject): void;
  onUploadAnchor(
    roomId: string,
    slot: ClientAnchorSlot,
    base64Data: string,
    architecturalOnly: boolean,
  ): Promise<void>;
  onDeleteAnchor(roomId: string, slot: ClientAnchorSlot): Promise<void>;
  onUploadSplat(
    roomId: string,
    bytes: Uint8Array,
    format?: SplatFormat,
    generatorId?: string,
  ): Promise<void>;
  onDeleteSplat(roomId: string): Promise<void>;
  getCurrentSplatPose?(): SplatSpawnPose | null;
}

export const RoomInspector: React.FC<RoomInspectorProps> = ({
  project,
  room,
  serverDiagnostic,
  fromRoomId,
  activeRoomVisualKey,
  presentEntityIds,
  onChangeProject,
  onUploadAnchor,
  onDeleteAnchor,
  onUploadSplat,
  onDeleteSplat,
  getCurrentSplatPose,
}) => {
  const [tab, setTab] = useState<InspectorTab>('space');
  const [previewArchOnly, setPreviewArchOnly] = useState(false);
  const [uploadingSlot, setUploadingSlot] = useState<ClientAnchorSlot | null>(null);
  const [uploadingSplat, setUploadingSplat] = useState(false);
  const [aligningSplat, setAligningSplat] = useState(false);
  const [alignNotice, setAlignNotice] = useState<string | null>(null);
  const [lockPosesToGeometry, setLockPosesToGeometry] = useState(true);
  useEffect(() => {
    setAlignNotice(null);
  }, [room.id]);
  const [newFoleyCue, setNewFoleyCue] = useState('');
  const [selectedEntryFromId, setSelectedEntryFromId] = useState<string>('');
  const [customVariantKey, setCustomVariantKey] = useState<string>('');
  const canonicalInputRef = useRef<HTMLInputElement | null>(null);
  const archInputRef = useRef<HTMLInputElement | null>(null);
  const entryInputRef = useRef<HTMLInputElement | null>(null);
  const variantInputRef = useRef<HTMLInputElement | null>(null);
  const splatInputRef = useRef<HTMLInputElement | null>(null);

  const updateRoom = (updater: (r: RoomNode) => RoomNode) => {
    onChangeProject({
      ...project,
      rooms: project.rooms.map((r) => (r.id === room.id ? updater(r) : r)),
    });
  };

  // Instant browser-side compiled seed + lint preview on every keystroke!
  const livePreview = useMemo(() => {
    const seed = compileRoomSeed(project, room.id, { architecturalOnly: previewArchOnly });
    const lint = lintWorldSeed(seed);
    const textOnlyWireBytes = measureWorldSetupWireBytes(seed);
    const estAnchorBase64 = room.neural.canonicalAnchor
      ? Math.ceil(room.neural.canonicalAnchor.byteLength / 3) * 4 + 64
      : 0;
    const estTotalWireBytes =
      serverDiagnostic && !previewArchOnly
        ? Math.max(textOnlyWireBytes + estAnchorBase64, serverDiagnostic.wireBytesWithAnchor)
        : textOnlyWireBytes + estAnchorBase64;
    return { seed, lint, textOnlyWireBytes, estTotalWireBytes };
  }, [previewArchOnly, project, room, serverDiagnostic]);

  const handleFileSelected = async (
    slot: ClientAnchorSlot,
    file: File | undefined,
  ) => {
    if (!file) return;
    setUploadingSlot(slot);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Failed to read image file'));
        reader.readAsDataURL(file);
      });
      await onUploadAnchor(room.id, slot, dataUrl, slot === 'architectural');
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleSplatFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setUploadingSplat(true);
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const lower = file.name.toLowerCase();
      const fmt: SplatFormat | undefined = lower.endsWith('.spz')
        ? 'spz'
        : lower.endsWith('.ply')
          ? 'ply'
          : undefined;
      await onUploadSplat(room.id, buf, fmt, 'manual-upload');
    } finally {
      setUploadingSplat(false);
    }
  };

  const handleLoadSampleSplat = async () => {
    setUploadingSplat(true);
    try {
      const bytes = generateSyntheticChapelSplatPly(42);
      await onUploadSplat(room.id, bytes, 'ply', 'synthetic-chapel-sample');
    } finally {
      setUploadingSplat(false);
    }
  };

  const applySplatTransformUpdate = (
    updater: (current: SplatTransform) => SplatTransform | undefined,
  ) => {
    updateRoom((r) => {
      const splat = r.neural.bakedSplat;
      if (!splat) return r;
      const oldTransform = normalizeSplatTransform(splat.transform);
      const rawNext = updater(oldTransform);
      const nextNormalized = normalizeSplatTransform(rawNext);
      const coTransformed = lockPosesToGeometry
        ? coTransformPoseAndPortals(
            {
              spawnPose: splat.spawnPose,
              entryPoses: splat.entryPoses,
              portalAnchors: splat.portalAnchors,
            },
            oldTransform,
            nextNormalized,
          )
        : {
            spawnPose: splat.spawnPose,
            entryPoses: splat.entryPoses,
            portalAnchors: splat.portalAnchors,
          };

      return {
        ...r,
        neural: {
          ...r.neural,
          bakedSplat: {
            ...splat,
            transform: rawNext ? nextNormalized : undefined,
            spawnPose: coTransformed.spawnPose,
            entryPoses: coTransformed.entryPoses,
            portalAnchors: coTransformed.portalAnchors,
          },
        },
      };
    });
  };

  const handleAutoCenterAndFloor = async () => {
    const splat = room.neural.bakedSplat;
    if (!splat || aligningSplat) return;
    setAligningSplat(true);
    setAlignNotice(null);
    try {
      const cacheKey = `${project.id}:${room.id}:${splat.sha256}`;
      let cloud = sharedSplatLruCache.get(cacheKey);
      if (!cloud) {
        const bytes = await fetchRoomSplatBytes(project.id, room.id, splat);
        cloud = await decodeSplatOffThread(bytes, splat.format, {
          maxSplats: 262_144,
          minAlpha: 10,
        });
        sharedSplatLruCache.set(cacheKey, cloud);
      }
      const curTransform = normalizeSplatTransform(splat.transform);
      const res = computeAutoCenterAndFloor(
        cloud.positions,
        cloud.colors,
        curTransform.preset,
        curTransform.scale,
      );
      updateRoom((r) => {
        const cur = r.neural.bakedSplat;
        if (!cur) return r;
        const coAuto = lockPosesToGeometry
          ? coTransformPoseAndPortals(
              { entryPoses: cur.entryPoses, portalAnchors: cur.portalAnchors },
              curTransform,
              res.transform,
            )
          : { entryPoses: cur.entryPoses, portalAnchors: cur.portalAnchors };
        return {
          ...r,
          neural: {
            ...r.neural,
            bakedSplat: {
              ...cur,
              transform: res.transform,
              spawnPose: res.spawnPose,
              entryPoses: coAuto.entryPoses,
              portalAnchors: coAuto.portalAnchors,
            },
          },
        };
      });
      setAlignNotice(
        `Centered ${res.usedSplatCount.toLocaleString()} splats · floor snapped to y=0 · radius ${res.spawnPose.moveRadiusMeters.toFixed(1)} m.`,
      );
    } catch (err) {
      setAlignNotice(`Auto-center failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setAligningSplat(false);
    }
  };

  const addLandmark = () => {
    const lm: RoomLandmark = {
      id: `lm-${Date.now().toString(36)}`,
      name: 'New Landmark',
      visualPrompt: 'a distinctive weathered stone focal structure',
      distanceHint: 'far',
    };
    updateRoom((r) => ({ ...r, landmarks: [...r.landmarks, lm] }));
  };

  const addOccupant = () => {
    const id = `occ-${Date.now().toString(36)}`;
    const occ: RoomOccupant = {
      id,
      name: 'New Character',
      role: 'npc',
      appearancePrompt: 'a traveler in a weathered wool cloak carrying a small brass lantern',
      waitForTrigger: true,
      greetingDialogue: 'Careful along these flagstones after dusk.',
      engineEntityId: id,
    };
    updateRoom((r) => ({ ...r, occupants: [...r.occupants, occ] }));
  };

  const addInteractable = () => {
    const id = `ia-${Date.now().toString(36)}`;
    const ia: RoomInteractable = {
      id,
      name: 'Iron Sconce',
      visualPrompt: 'a hammered iron wall sconce mounted beside the stone pillar',
      distanceHint: 'far',
      actionKey: room.interactables.length === 0 ? 'KeyE' : room.interactables.length === 1 ? 'KeyQ' : 'KeyR',
      actionLabel: 'Ignite Sconce',
      impulsePrompt: 'The iron wall sconce flares with warm amber flame, throwing long shadows across the walls',
      engineInteractableId: id,
    };
    updateRoom((r) => ({ ...r, interactables: [...r.interactables, ia] }));
  };

  const addRule = () => {
    const rule: CausalRuleSpec = {
      id: `rule-${Date.now().toString(36)}`,
      triggerSubject: room.landmarks[0]?.name ?? 'the far focal structure',
      effectDescription: 'nearby practical lanterns brighten with warm golden flame and a soft oil crackle',
      spawnFarFromPlayer: true,
      enabled: true,
    };
    updateRoom((r) => ({
      ...r,
      neural: { ...r.neural, causalRules: [...r.neural.causalRules, rule] },
    }));
  };

  const roomExits = project.exits.filter(
    (e) => e.fromRoomId === room.id || (e.bidirectional && e.toRoomId === room.id),
  );

  const neighborRooms = useMemo(() => {
    const ids = new Set<string>();
    for (const ex of project.exits) {
      if (ex.toRoomId === room.id) ids.add(ex.fromRoomId);
      if (ex.bidirectional && ex.fromRoomId === room.id) ids.add(ex.toRoomId);
    }
    return project.rooms.filter((r) => r.id !== room.id && ids.has(r.id));
  }, [project.exits, project.rooms, room.id]);

  const effectiveEntryFromId =
    selectedEntryFromId && project.rooms.some((r) => r.id === selectedEntryFromId && r.id !== room.id)
      ? selectedEntryFromId
      : neighborRooms[0]?.id ?? project.rooms.find((r) => r.id !== room.id)?.id ?? '';

  const defaultVisualKey = getAuthoredDefaultVisualKey(room);
  const currentVisualKey = activeRoomVisualKey ?? defaultVisualKey;
  const targetVariantKey = customVariantKey.trim() || currentVisualKey;
  const resolvedAnchor = resolveRoomAnchor(room, {
    fromRoomId,
    roomVisualKey: currentVisualKey,
    presentEntityIds,
  });

  const errorCount = livePreview.lint.issues.filter((i) => i.severity === 'error').length;
  const warnCount = livePreview.lint.issues.filter((i) => i.severity === 'warning').length;

  return (
    <aside className="pane" aria-label="Room Inspector">
      <h2 className="sr-only">Room Inspector</h2>
      <div className="tabs" role="tablist" aria-label="Inspector Sections">
        <button
          type="button"
          role="tab"
          id="inspector-tab-space"
          aria-selected={tab === 'space'}
          aria-controls="inspector-panel-space"
          className={`tab-btn ${tab === 'space' ? 'active' : ''}`}
          onClick={() => setTab('space')}
        >
          Space
        </button>
        <button
          type="button"
          role="tab"
          id="inspector-tab-cast"
          aria-selected={tab === 'cast'}
          aria-controls="inspector-panel-cast"
          className={`tab-btn ${tab === 'cast' ? 'active' : ''}`}
          onClick={() => setTab('cast')}
        >
          Cast &amp; Rules
        </button>
        <button
          type="button"
          role="tab"
          id="inspector-tab-anchors"
          aria-selected={tab === 'anchors'}
          aria-controls="inspector-panel-anchors"
          className={`tab-btn ${tab === 'anchors' ? 'active' : ''}`}
          onClick={() => setTab('anchors')}
        >
          Anchors
        </button>
        <button
          type="button"
          role="tab"
          id="inspector-tab-prompt"
          aria-selected={tab === 'prompt'}
          aria-controls="inspector-panel-prompt"
          className={`tab-btn ${tab === 'prompt' ? 'active' : ''}`}
          onClick={() => setTab('prompt')}
        >
          Prompt {errorCount > 0 ? `(${errorCount}!)` : warnCount > 0 ? `(${warnCount})` : '✓'}
        </button>
        <button
          type="button"
          role="tab"
          id="inspector-tab-world"
          aria-selected={tab === 'world'}
          aria-controls="inspector-panel-world"
          className={`tab-btn ${tab === 'world' ? 'active' : ''}`}
          onClick={() => setTab('world')}
        >
          World
        </button>
      </div>

      <div
        className="pane-scroll"
        role="tabpanel"
        id={`inspector-panel-${tab}`}
        aria-labelledby={`inspector-tab-${tab}`}
      >
        {/* TAB 1: SPACE */}
        {tab === 'space' && (
          <>
            <div className="field-row">
              <div className="field-group">
                <label className="field-label" htmlFor="room-name-input">
                  Room Name
                </label>
                <input
                  id="room-name-input"
                  type="text"
                  value={room.name}
                  onChange={(e) => updateRoom((r) => ({ ...r, name: e.target.value }))}
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="room-scale-select">
                  Scale Kind
                </label>
                <select
                  id="room-scale-select"
                  value={room.scaleKind}
                  onChange={(e) =>
                    updateRoom((r) => ({ ...r, scaleKind: e.target.value as RoomNode['scaleKind'] }))
                  }
                >
                  <option value="interior-room">interior-room</option>
                  <option value="street">street</option>
                  <option value="courtyard">courtyard</option>
                  <option value="corridor">corridor</option>
                  <option value="clearing">clearing</option>
                </select>
              </div>
            </div>

            <div className="field-row">
              <div className="field-group">
                <label className="field-label" htmlFor="room-district-select">
                  District
                </label>
                <select
                  id="room-district-select"
                  value={room.districtId ?? ''}
                  onChange={(e) =>
                    updateRoom((r) => ({ ...r, districtId: e.target.value || undefined }))
                  }
                >
                  <option value="">(None)</option>
                  {project.districts.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="room-tod-select">
                  Time of Day
                </label>
                <select
                  id="room-tod-select"
                  value={room.ambient.timeOfDay}
                  onChange={(e) =>
                    updateRoom((r) => ({
                      ...r,
                      ambient: {
                        ...r.ambient,
                        timeOfDay: e.target.value as RoomNode['ambient']['timeOfDay'],
                      },
                    }))
                  }
                >
                  <option value="dawn">dawn</option>
                  <option value="day">day</option>
                  <option value="dusk">dusk</option>
                  <option value="night">night</option>
                  <option value="underground">underground</option>
                </select>
              </div>
            </div>

            <div className="field-group">
              <div className="field-label">
                <label htmlFor="room-pov-input">POV Opening Clause</label>
                <span style={{ color: 'var(--text-muted)' }}>Must start “First-person POV”</span>
              </div>
              <input
                id="room-pov-input"
                type="text"
                value={room.povOpeningClause}
                onChange={(e) => updateRoom((r) => ({ ...r, povOpeningClause: e.target.value }))}
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="room-arch-textarea">
                Architecture &amp; Materials
              </label>
              <textarea
                id="room-arch-textarea"
                value={room.architectureAndMaterials}
                onChange={(e) =>
                  updateRoom((r) => ({ ...r, architectureAndMaterials: e.target.value }))
                }
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="room-lighting-input">
                Lighting Prompt
              </label>
              <input
                id="room-lighting-input"
                type="text"
                value={room.ambient.lightingPrompt}
                onChange={(e) =>
                  updateRoom((r) => ({
                    ...r,
                    ambient: { ...r.ambient, lightingPrompt: e.target.value },
                  }))
                }
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="room-weather-input">
                Weather / Atmosphere (Optional)
              </label>
              <input
                id="room-weather-input"
                type="text"
                placeholder="e.g. Light coastal drizzle misting the flagstones"
                value={room.ambient.weatherPrompt ?? ''}
                onChange={(e) =>
                  updateRoom((r) => ({
                    ...r,
                    ambient: { ...r.ambient, weatherPrompt: e.target.value || undefined },
                  }))
                }
              />
            </div>

            <div className="field-group">
              <div className="field-label">
                <span>Physical Foley Audio Cues</span>
                <span style={{ color: 'var(--text-muted)' }}>No music keywords</span>
              </div>
              {room.ambient.foleyAudioCues.map((cue, idx) => (
                <div key={idx} style={{ display: 'flex', gap: 6, marginBottom: 5 }}>
                  <input
                    type="text"
                    aria-label={`Physical Foley audio cue ${idx + 1}`}
                    value={cue}
                    onChange={(e) => {
                      const next = [...room.ambient.foleyAudioCues];
                      next[idx] = e.target.value;
                      updateRoom((r) => ({ ...r, ambient: { ...r.ambient, foleyAudioCues: next } }));
                    }}
                  />
                  <button
                    type="button"
                    className="ghost sm"
                    aria-label={`Remove Foley audio cue ${idx + 1}`}
                    disabled={room.ambient.foleyAudioCues.length <= 1}
                    onClick={() =>
                      updateRoom((r) => ({
                        ...r,
                        ambient: {
                          ...r.ambient,
                          foleyAudioCues: r.ambient.foleyAudioCues.filter((_, i) => i !== idx),
                        },
                      }))
                    }
                  >
                    ✕
                  </button>
                </div>
              ))}
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  type="text"
                  aria-label="Add physical Foley audio cue"
                  placeholder="Add Foley cue (e.g. dripping water on limestone)"
                  value={newFoleyCue}
                  onChange={(e) => setNewFoleyCue(e.target.value)}
                />
                <button
                  type="button"
                  className="sm"
                  onClick={() => {
                    const clean = newFoleyCue.trim();
                    if (!clean) return;
                    updateRoom((r) => ({
                      ...r,
                      ambient: { ...r.ambient, foleyAudioCues: [...r.ambient.foleyAudioCues, clean] },
                    }));
                    setNewFoleyCue('');
                  }}
                >
                  + Add
                </button>
              </div>
            </div>
          </>
        )}

        {/* TAB 2: CAST, PROPS, EXITS & CAUSAL RULES */}
        {tab === 'cast' && (
          <>
            <div className="subcard-header">
              <span>Occupants ({room.occupants.length})</span>
              <button type="button" className="sm" onClick={addOccupant}>
                + Occupant
              </button>
            </div>
            {room.occupants.map((occ, idx) => (
              <div key={occ.id} className="subcard">
                <div className="subcard-header">
                  <span>{occ.name}</span>
                  <button
                    type="button"
                    className="ghost sm"
                    aria-label={`Remove occupant ${occ.name}`}
                    onClick={() =>
                      updateRoom((r) => ({ ...r, occupants: r.occupants.filter((_, i) => i !== idx) }))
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
                      updateRoom((r) => ({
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
                      updateRoom((r) => ({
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
                      updateRoom((r) => ({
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
                      updateRoom((r) => ({
                        ...r,
                        occupants: r.occupants.map((o, i) =>
                          i === idx ? { ...o, greetingDialogue: e.target.value || undefined } : o,
                        ),
                      }))
                    }
                  />
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5 }}>
                  <input
                    type="checkbox"
                    checked={occ.waitForTrigger}
                    onChange={(e) =>
                      updateRoom((r) => ({
                        ...r,
                        occupants: r.occupants.map((o, i) =>
                          i === idx ? { ...o, waitForTrigger: e.target.checked } : o,
                        ),
                      }))
                    }
                  />
                  Append “who waits until a rule is triggered”
                </label>
              </div>
            ))}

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
                        updateRoom((r) => ({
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
                      updateRoom((r) => ({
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
                      updateRoom((r) => ({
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
                      updateRoom((r) => ({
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
              <button type="button" className="sm" onClick={addInteractable}>
                + Prop
              </button>
            </div>
            {room.interactables.map((ia, idx) => (
              <div key={ia.id} className="subcard">
                <div className="subcard-header">
                  <span>{ia.name}</span>
                  <button
                    type="button"
                    className="ghost sm"
                    aria-label={`Remove interactable ${ia.name}`}
                    onClick={() =>
                      updateRoom((r) => ({
                        ...r,
                        interactables: r.interactables.filter((_, i) => i !== idx),
                      }))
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
                      updateRoom((r) => ({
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
                      updateRoom((r) => ({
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
                    updateRoom((r) => ({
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
                      updateRoom((r) => ({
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
                    updateRoom((r) => ({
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
                    updateRoom((r) => ({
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
              <div key={ex.id} className="subcard">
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
        )}

        {/* TAB 3: 4-TIER HYBRID ANCHOR MANAGER (<= 44 KB 16:9 JPEGS) */}
        {tab === 'anchors' && (
          <>
            <div className="subcard">
              <div className="subcard-header">
                <span>Active Resolution Precedence</span>
                <span className={`pill ${resolvedAnchor.anchor ? 'emerald' : 'warn'}`}>
                  {resolvedAnchor.tier}
                </span>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 6 }}>
                4-tier order: <code>variant[from@key]</code> → <code>variant[key]</code> →{' '}
                <code>entry[from]</code> → empty-room <code>architectural</code> → <code>canonical</code>.
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <span className="pill sky" title="Local visible room state signature">
                  key: {currentVisualKey}
                </span>
                {fromRoomId && <span className="pill">from: {fromRoomId}</span>}
                <span className="pill">slot: {resolvedAnchor.slotKey}</span>
              </div>
            </div>

            <div className="subcard">
              <div className="subcard-header">
                <span>Canonical Room Anchor (Default Base)</span>
                {room.neural.canonicalAnchor && (
                  <button
                    className="danger sm"
                    onClick={() => void onDeleteAnchor(room.id, 'canonical')}
                  >
                    Remove
                  </button>
                )}
              </div>
              {room.neural.canonicalAnchor ? (
                <>
                  <img
                    className="anchor-preview"
                    src={anchorImageUrl(project.id, room.neural.canonicalAnchor) ?? ''}
                    alt={`${room.name} canonical anchor`}
                  />
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                    <span className="pill emerald">
                      {room.neural.canonicalAnchor.byteLength.toLocaleString()} /{' '}
                      {ANCHOR_MAX_BYTES.toLocaleString()} B
                    </span>
                    <span className="pill">1280×720 JPEG</span>
                    <span className="pill">{room.neural.canonicalAnchor.provenance.kind}</span>
                    {(() => {
                      const lic = getLicensePillInfo(room.neural.canonicalAnchor.provenance);
                      return <span className={lic.className}>{lic.label}</span>;
                    })()}
                    {room.neural.canonicalAnchor.provenance.synthIdWatermarked && (
                      <span className="pill sky">SynthID</span>
                    )}
                  </div>
                </>
              ) : (
                <div style={{ color: 'var(--text-muted)', fontSize: 12, marginBottom: 8 }}>
                  No canonical anchor pinned yet. Upload any PNG/JPEG/WebP below or click “📌 Pin Frame” on the stage — sharp auto-crops to 1280×720 and compresses ≤44,000 B.
                </div>
              )}

              <input
                ref={canonicalInputRef}
                type="file"
                accept="image/*"
                aria-label="Upload canonical room anchor image"
                tabIndex={-1}
                style={{ display: 'none' }}
                onChange={(e) => {
                  void handleFileSelected('canonical', e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                className="dropzone"
                onClick={() => canonicalInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleFileSelected('canonical', e.dataTransfer.files[0]);
                }}
              >
                {uploadingSlot === 'canonical'
                  ? 'Compressing via sharp (≤44,000 B)…'
                  : 'Drop 16:9 concept image or click to upload (Canonical Anchor)'}
              </button>
            </div>

            <div className="subcard">
              <div className="subcard-header">
                <span>Architectural Base Plate ($0 Zero-Ghost Fallback)</span>
                {room.neural.architecturalAnchor && (
                  <button
                    type="button"
                    className="danger sm"
                    onClick={() => void onDeleteAnchor(room.id, 'architectural')}
                  >
                    Remove
                  </button>
                )}
              </div>
              <div style={{ color: 'var(--text-secondary)', fontSize: 11.5, marginBottom: 8 }}>
                Unpopulated room plate. Automatically activates at $0 during Play Mode when all occupants leave or fall, preventing phantom NPC ghosts from canonical anchors.
              </div>
              {room.neural.architecturalAnchor && (
                <>
                  <img
                    className="anchor-preview"
                    src={anchorImageUrl(project.id, room.neural.architecturalAnchor) ?? ''}
                    alt={`${room.name} architectural base plate`}
                  />
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                    <span className="pill emerald">
                      {room.neural.architecturalAnchor.byteLength.toLocaleString()} /{' '}
                      {ANCHOR_MAX_BYTES.toLocaleString()} B
                    </span>
                    <span className="pill">Empty Plate</span>
                    {(() => {
                      const lic = getLicensePillInfo(room.neural.architecturalAnchor.provenance);
                      return <span className={lic.className}>{lic.label}</span>;
                    })()}
                  </div>
                </>
              )}
              <input
                ref={archInputRef}
                type="file"
                accept="image/*"
                aria-label="Upload architectural base plate anchor image"
                tabIndex={-1}
                style={{ display: 'none' }}
                onChange={(e) => {
                  void handleFileSelected('architectural', e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                className="dropzone"
                onClick={() => archInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleFileSelected('architectural', e.dataTransfer.files[0]);
                }}
              >
                {uploadingSlot === 'architectural'
                  ? 'Compressing via sharp (≤44,000 B)…'
                  : 'Drop or click to upload Empty Architectural Base Plate'}
              </button>
            </div>

            <div className="subcard">
              <div className="subcard-header">
                <span>Directional Entry Anchors ({Object.keys(room.neural.entryAnchors ?? {}).length})</span>
                <span className="pill">Tier 3</span>
              </div>
              <div style={{ color: 'var(--text-secondary)', fontSize: 11.5, marginBottom: 8 }}>
                Match the exact doorway sightline when stepping in from a specific adjacent room.
              </div>
              {Object.entries(room.neural.entryAnchors ?? {}).map(([srcRoomId, ref]) => {
                const srcName = project.rooms.find((r) => r.id === srcRoomId)?.name ?? srcRoomId;
                return (
                  <div key={srcRoomId} className="anchor-mini-row">
                    <img
                      className="anchor-thumb"
                      src={anchorImageUrl(project.id, ref) ?? ''}
                      alt={`Entry from ${srcName}`}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 11.5 }}>From {srcName}</div>
                      <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                        entry:{srcRoomId} · {(ref.byteLength / 1024).toFixed(1)} KB
                      </div>
                    </div>
                    <button
                      type="button"
                      className="danger sm"
                      aria-label={`Remove directional entry anchor from ${srcName}`}
                      onClick={() => void onDeleteAnchor(room.id, `entry:${srcRoomId}`)}
                    >
                      ✕
                    </button>
                  </div>
                );
              })}
              {effectiveEntryFromId ? (
                <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                  <select
                    value={effectiveEntryFromId}
                    onChange={(e) => setSelectedEntryFromId(e.target.value)}
                    aria-label="Entry Source Room"
                  >
                    {project.rooms
                      .filter((r) => r.id !== room.id)
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          From: {r.name}
                        </option>
                      ))}
                  </select>
                  <input
                    ref={entryInputRef}
                    type="file"
                    accept="image/*"
                    aria-label="Upload directional entry anchor image"
                    tabIndex={-1}
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      if (effectiveEntryFromId) {
                        void handleFileSelected(`entry:${effectiveEntryFromId}`, e.target.files?.[0]);
                      }
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    className="sm"
                    style={{ whiteSpace: 'nowrap' }}
                    disabled={uploadingSlot === `entry:${effectiveEntryFromId}`}
                    onClick={() => entryInputRef.current?.click()}
                  >
                    {uploadingSlot === `entry:${effectiveEntryFromId}` ? 'Uploading…' : '+ Upload Entry'}
                  </button>
                </div>
              ) : (
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  Add a second room to bind directional entry plates.
                </div>
              )}
            </div>

            <div className="subcard">
              <div className="subcard-header">
                <span>State Variant Anchors ({Object.keys(room.neural.variantAnchors ?? {}).length})</span>
                <span className="pill accent">Tier 1–2</span>
              </div>
              <div style={{ color: 'var(--text-secondary)', fontSize: 11.5, marginBottom: 8 }}>
                Keyed by local visible state (<code>occ:...|tod:...</code> or{' '}
                <code>fromRoom@occ:...|tod:...</code>), overriding base anchors when NPCs arrive, depart, or lighting changes.
              </div>
              {Object.entries(room.neural.variantAnchors ?? {}).map(([vKey, ref]) => (
                <div key={vKey} className="anchor-mini-row">
                  <img
                    className="anchor-thumb"
                    src={anchorImageUrl(project.id, ref) ?? ''}
                    alt={`Variant ${vKey}`}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontWeight: 600,
                        fontSize: 11,
                        fontFamily: 'var(--font-mono)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={vKey}
                    >
                      {vKey}
                    </div>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      {(ref.byteLength / 1024).toFixed(1)} KB · {ref.provenance.kind}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="danger sm"
                    aria-label={`Remove state variant anchor ${vKey}`}
                    onClick={() => void onDeleteAnchor(room.id, `variant:${vKey}`)}
                  >
                    ✕
                  </button>
                </div>
              ))}
              <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                <input
                  type="text"
                  value={customVariantKey}
                  placeholder={currentVisualKey}
                  onChange={(e) => setCustomVariantKey(e.target.value)}
                  aria-label="Room Visual Variant Key"
                />
                <input
                  ref={variantInputRef}
                  type="file"
                  accept="image/*"
                  aria-label="Upload state variant anchor image"
                  tabIndex={-1}
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    void handleFileSelected(`variant:${targetVariantKey}`, e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  className="sm"
                  style={{ whiteSpace: 'nowrap' }}
                  disabled={uploadingSlot === `variant:${targetVariantKey}`}
                  onClick={() => variantInputRef.current?.click()}
                >
                  {uploadingSlot === `variant:${targetVariantKey}` ? 'Uploading…' : '+ Upload Variant'}
                </button>
              </div>
            </div>

            <div className="subcard">
              <div className="subcard-header">
                <span>Baked 3D Splat (.spz / .ply · WebGL2 3DGS)</span>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  {room.neural.bakedSplat ? (
                    <>
                      <span className="pill emerald">.{room.neural.bakedSplat.format} Ready</span>
                      <button
                        type="button"
                        className="danger sm"
                        disabled={uploadingSplat}
                        onClick={() => void onDeleteSplat(room.id)}
                      >
                        Remove
                      </button>
                    </>
                  ) : (
                    <span className="pill">Not Baked Yet</span>
                  )}
                </div>
              </div>
              {room.neural.bakedSplat ? (
                <>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                    <span className="pill sky">
                      {room.neural.bakedSplat.byteLength >= 1024 * 1024
                        ? `${(room.neural.bakedSplat.byteLength / (1024 * 1024)).toFixed(2)} MB`
                        : `${(room.neural.bakedSplat.byteLength / 1024).toFixed(1)} KB`}
                    </span>
                    {room.neural.bakedSplat.gaussianCount && (
                      <span className="pill">
                        {room.neural.bakedSplat.gaussianCount >= 1000
                          ? `${(room.neural.bakedSplat.gaussianCount / 1000).toFixed(1)}k gaussians`
                          : `${room.neural.bakedSplat.gaussianCount} gaussians`}
                      </span>
                    )}
                    <span className="pill">{room.neural.bakedSplat.provenance.generatorId}</span>
                    {(() => {
                      const lic = getLicensePillInfo(room.neural.bakedSplat.provenance);
                      return <span className={lic.className}>{lic.label}</span>;
                    })()}
                  </div>
                  {room.neural.bakedSplat.entryPoses &&
                    Object.keys(room.neural.bakedSplat.entryPoses).length > 0 && (
                      <div className="field-group" style={{ marginBottom: 8 }}>
                        <div className="field-label">
                          Directional Entry Poses ({Object.keys(room.neural.bakedSplat.entryPoses).length})
                        </div>
                        {Object.entries(room.neural.bakedSplat.entryPoses).map(([srcId, pose]) => (
                          <div
                            key={srcId}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              fontSize: 11,
                              padding: '3px 6px',
                              marginBottom: 4,
                              borderRadius: 4,
                              background: 'rgba(255,255,255,0.04)',
                            }}
                          >
                            <span>
                              ← <code>{srcId}</code> · ({pose.position[0].toFixed(1)},{' '}
                              {pose.position[1].toFixed(1)}, {pose.position[2].toFixed(1)}) ·{' '}
                              {pose.yawDeg.toFixed(0)}°
                            </span>
                            <button
                              type="button"
                              className="ghost sm"
                              aria-label={`Remove directional entry pose from ${srcId}`}
                              onClick={() =>
                                updateRoom((r) => {
                                  if (!r.neural.bakedSplat?.entryPoses) return r;
                                  const nextPoses = { ...r.neural.bakedSplat.entryPoses };
                                  delete nextPoses[srcId];
                                  return {
                                    ...r,
                                    neural: {
                                      ...r.neural,
                                      bakedSplat: {
                                        ...r.neural.bakedSplat,
                                        entryPoses:
                                          Object.keys(nextPoses).length > 0 ? nextPoses : undefined,
                                      },
                                    },
                                  };
                                })
                              }
                            >
                              ✕
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  <div className="field-group" style={{ marginBottom: 8 }}>
                    <div className="field-label">
                      <label htmlFor="splat-clamp-radius">Spawn Clamp Radius</label>
                      <span>{(room.neural.bakedSplat.spawnPose?.moveRadiusMeters ?? 3.5).toFixed(1)} m</span>
                    </div>
                    <input
                      id="splat-clamp-radius"
                      type="range"
                      min={0.5}
                      max={15}
                      step={0.5}
                      value={room.neural.bakedSplat.spawnPose?.moveRadiusMeters ?? 3.5}
                      onChange={(e) => {
                        const rad = Number(e.target.value);
                        updateRoom((r) => {
                          if (!r.neural.bakedSplat) return r;
                          const prevPose = r.neural.bakedSplat.spawnPose ?? {
                            position: [0, 1.65, 3.2] as [number, number, number],
                            yawDeg: 0,
                            moveRadiusMeters: 3.5,
                          };
                          return {
                            ...r,
                            neural: {
                              ...r.neural,
                              bakedSplat: {
                                ...r.neural.bakedSplat,
                                spawnPose: { ...prevPose, moveRadiusMeters: rad },
                              },
                            },
                          };
                        });
                      }}
                    />
                  </div>

                  {/* PR 5A: Non-Destructive SplatTransform & Auto-Center/Floor Controls */}
                  {(() => {
                    const activeTransform = normalizeSplatTransform(room.neural.bakedSplat.transform);
                    const showPlyHint =
                      room.neural.bakedSplat.format === 'ply' &&
                      room.neural.bakedSplat.provenance.generatorId === 'manual-upload' &&
                      !room.neural.bakedSplat.transform;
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
                              applySplatTransformUpdate((cur) => ({ ...cur, preset }));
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
                            <strong>Fresh .PLY Hint:</strong> Exports from PostShot, Brush, Polycam,
                            or COLMAP often use <code>Y-Down</code> — switch the preset above if the
                            room looks inverted.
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
                                applySplatTransformUpdate((cur) => ({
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
                                applySplatTransformUpdate((cur) => ({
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
                                applySplatTransformUpdate((cur) => ({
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
                              applySplatTransformUpdate((cur) => ({ ...cur, scale: val }));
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
                                applySplatTransformUpdate((cur) => ({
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
                                applySplatTransformUpdate((cur) => ({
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
                                applySplatTransformUpdate((cur) => ({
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
                            onChange={(e) => setLockPosesToGeometry(e.target.checked)}
                          />
                          Keep entry poses &amp; portals locked to geometry
                        </label>

                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="emerald sm"
                            disabled={aligningSplat || uploadingSplat}
                            onClick={() => void handleAutoCenterAndFloor()}
                            title="Center X/Z on 10th-90th percentile, snap central-60% 5th-percentile floor to y=0, and suggest walkable clamp radius"
                          >
                            {aligningSplat ? 'Aligning…' : '📐 Auto-Center & Floor'}
                          </button>
                          <button
                            type="button"
                            className="sm"
                            disabled={aligningSplat || !room.neural.bakedSplat.transform}
                            onClick={() => {
                              applySplatTransformUpdate(() => undefined);
                              setAlignNotice('Reset splat transform to default Y-Up identity.');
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
                      </div>
                    );
                  })()}

                  {/* PR 5B: In-World 3D Doorway Portals (per outgoing exit, scoped to this room's splat) */}
                  {roomExits.length > 0 && (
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
                          3D Doorway Portals ({Object.keys(room.neural.bakedSplat.portalAnchors ?? {}).length}/
                          {roomExits.length})
                        </span>
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 8 }}>
                        Stand facing a doorway in 3DGS view and click “Place Portal Ahead” to drop a
                        walk-through doorway plaque without a 3D gizmo.
                      </div>
                      {roomExits.map((ex) => {
                        const targetId = ex.fromRoomId === room.id ? ex.toRoomId : ex.fromRoomId;
                        const targetName = project.rooms.find((rr) => rr.id === targetId)?.name ?? targetId;
                        const placed = room.neural.bakedSplat?.portalAnchors?.[ex.id];

                        const updatePortal = (nextAnchor: PortalAnchor3D | undefined) => {
                          updateRoom((r) => {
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

                        return (
                          <div
                            key={ex.id}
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
                                marginBottom: placed ? 6 : 0,
                              }}
                            >
                              <span style={{ fontSize: 11.5, fontWeight: 600 }}>
                                {ex.transitionLabel} → {targetName}
                              </span>
                              <div style={{ display: 'flex', gap: 4 }}>
                                <button
                                  type="button"
                                  className="emerald sm"
                                  onClick={() => {
                                    const pose =
                                      getCurrentSplatPose?.() ??
                                      room.neural.bakedSplat?.spawnPose ??
                                      DEFAULT_SPLAT_SPAWN_POSE;
                                    const ahead = computePortalAheadPosition(
                                      pose,
                                      2.0,
                                      pose.moveRadiusMeters,
                                    );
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
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {room.neural.canonicalAnchor &&
                    room.neural.bakedSplat.provenance.sourceAnchorSha256 &&
                    room.neural.bakedSplat.provenance.sourceAnchorSha256 !==
                      room.neural.canonicalAnchor.sha256 && (
                      <div className="lint-item warning">
                        <strong>Anchor Updated:</strong> Re-bake 3DGS splat to match the new
                        canonical anchor.
                      </div>
                    )}
                </>
              ) : (
                <div style={{ color: 'var(--text-secondary)', fontSize: 11.5, marginBottom: 8 }}>
                  Upload a baked <code>.spz</code> or <code>.ply</code> Gaussian Splat (or load the built-in synthetic chapel sample) to walk this room at 60–120 FPS in WebGL2 at $0/s with 360° permanence.
                </div>
              )}
              <input
                ref={splatInputRef}
                type="file"
                accept=".ply,.spz"
                aria-label="Upload baked .spz or .ply 3DGS splat file"
                tabIndex={-1}
                style={{ display: 'none' }}
                onChange={(e) => {
                  void handleSplatFileSelected(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="sm"
                  disabled={uploadingSplat}
                  onClick={() => splatInputRef.current?.click()}
                >
                  {uploadingSplat ? 'Uploading…' : '⬆ Upload .spz / .ply'}
                </button>
                <button
                  type="button"
                  className="emerald sm"
                  disabled={uploadingSplat}
                  onClick={() => void handleLoadSampleSplat()}
                  title="Generate deterministic 3DGS chapel room (.ply) and upload through /api/projects/:id/rooms/:roomId/splat"
                >
                  {uploadingSplat ? 'Loading…' : '✨ Load Sample 3DGS (.ply)'}
                </button>
              </div>
            </div>
          </>
        )}

        {/* TAB 4: COMPILED PROMPT & GENIE 4 LINTER */}
        {tab === 'prompt' && (
          <>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 8,
                gap: 6,
                flexWrap: 'wrap',
              }}
            >
              <span className={`pill ${livePreview.lint.ok ? 'emerald' : 'danger'}`}>
                {livePreview.lint.ok
                  ? warnCount === 0
                    ? '✓ Lint Clean'
                    : `✓ 0 Errors · ${warnCount} Warn`
                  : `✕ ${errorCount} Error(s)`}
              </span>
              <span
                className={`pill ${
                  livePreview.estTotalWireBytes <= WEBRTC_SCTP_MAX_BYTES ? 'sky' : 'danger'
                }`}
                title="Serialized world_setup JSON including base64 anchor vs 65,536 B WebRTC SCTP ceiling"
              >
                Wire: {livePreview.estTotalWireBytes.toLocaleString()} / 65,536 B
              </span>
            </div>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                marginBottom: 8,
                fontSize: 12,
              }}
            >
              <input
                type="checkbox"
                checked={previewArchOnly}
                onChange={(e) => setPreviewArchOnly(e.target.checked)}
              />
              Architectural-Only Preview (strip cast for base plate generation)
            </label>

            <div className="field-group">
              <div className="field-label">Compiled world_setup Prompt</div>
              <div
                className="mono-box"
                tabIndex={0}
                role="region"
                aria-label="Compiled world_setup prompt preview"
              >
                {livePreview.seed.compiledPrompt}
              </div>
            </div>

            {livePreview.lint.issues.length > 0 && (
              <div className="field-group">
                <div className="field-label">Diagnostics</div>
                {livePreview.lint.issues.map((iss, idx) => (
                  <div key={idx} className={`lint-item ${iss.severity}`}>
                    <strong>{iss.code}:</strong> {iss.message}
                  </div>
                ))}
              </div>
            )}

            <div className="subcard">
              <div className="subcard-header">
                <span>Manual Prompt Override</span>
                <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(room.neural.lockOverride)}
                    onChange={(e) =>
                      updateRoom((r) => ({
                        ...r,
                        neural: {
                          ...r.neural,
                          lockOverride: e.target.checked,
                          manualPromptOverride:
                            e.target.checked && !r.neural.manualPromptOverride
                              ? livePreview.seed.compiledPrompt
                              : r.neural.manualPromptOverride,
                        },
                      }))
                    }
                  />
                  Lock across re-imports
                </label>
              </div>
              <textarea
                aria-label="Manual prompt override"
                placeholder="Leave blank to auto-compile from Space, Cast, Exits & Rules..."
                value={room.neural.manualPromptOverride ?? ''}
                onChange={(e) =>
                  updateRoom((r) => ({
                    ...r,
                    neural: {
                      ...r.neural,
                      manualPromptOverride: e.target.value || undefined,
                    },
                  }))
                }
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="room-negative-prompts">
                Negative Prompt Exclusions (comma-separated)
              </label>
              <input
                id="room-negative-prompts"
                type="text"
                value={(room.neural.negativePromptHints ?? [...DEFAULT_NEGATIVE_PROMPT_HINTS]).join(
                  ', ',
                )}
                onChange={(e) =>
                  updateRoom((r) => ({
                    ...r,
                    neural: {
                      ...r.neural,
                      negativePromptHints: e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    },
                  }))
                }
              />
            </div>
          </>
        )}

        {/* TAB 5: WORLD METADATA, DISTRICTS & BUILDINGS */}
        {tab === 'world' && (
          <>
            <div className="field-group">
              <label className="field-label" htmlFor="world-title-input">
                World Title
              </label>
              <input
                id="world-title-input"
                type="text"
                value={project.name}
                onChange={(e) => onChangeProject({ ...project, name: e.target.value })}
              />
            </div>
            <div className="field-row">
              <div className="field-group">
                <label className="field-label" htmlFor="world-genre-input">
                  Genre
                </label>
                <input
                  id="world-genre-input"
                  type="text"
                  value={project.genre}
                  onChange={(e) => onChangeProject({ ...project, genre: e.target.value })}
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="world-start-room-select">
                  Starting Room
                </label>
                <select
                  id="world-start-room-select"
                  value={project.startingRoomId}
                  onChange={(e) =>
                    onChangeProject({ ...project, startingRoomId: e.target.value })
                  }
                >
                  {project.rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="field-group">
              <div className="field-label">
                <span>Open-Weight “Constraint-Charm” Art Presets</span>
                <span style={{ color: 'var(--text-muted)' }}>480p–720p friendly</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 8 }}>
                {ART_STYLE_PRESETS.map((preset) => {
                  const selected = project.artPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      className={`room-card ${selected ? 'active' : ''}`}
                      style={{ padding: '6px 8px' }}
                      onClick={() =>
                        onChangeProject({
                          ...project,
                          artPresetId: preset.id,
                          artDirectionPrompt: preset.artDirectionPrompt,
                          tones: [...preset.tones],
                        })
                      }
                    >
                      <div>
                        <div className="room-card-name" style={{ fontSize: 12 }}>
                          {selected ? '✓ ' : ''}
                          {preset.name}
                        </div>
                        <div className="room-card-meta">{preset.tagline}</div>
                      </div>
                      <span className="pill">{preset.recommendedGrain}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="world-art-direction-textarea">
                Global Art Direction (Safety &amp; Style Lock)
              </label>
              <textarea
                id="world-art-direction-textarea"
                value={project.artDirectionPrompt}
                onChange={(e) =>
                  onChangeProject({ ...project, artDirectionPrompt: e.target.value })
                }
              />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="world-tones-input">
                Tones (comma-separated)
              </label>
              <input
                id="world-tones-input"
                type="text"
                value={project.tones.join(', ')}
                onChange={(e) =>
                  onChangeProject({
                    ...project,
                    tones: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
              />
            </div>

            <div className="subcard-header" style={{ marginTop: 12 }}>
              <span>Districts ({project.districts.length})</span>
              <button
                type="button"
                className="sm"
                onClick={() =>
                  onChangeProject({
                    ...project,
                    districts: [
                      ...project.districts,
                      {
                        id: slugifyId(`district-${project.districts.length + 1}`, 'district'),
                        name: `District ${project.districts.length + 1}`,
                        architecturePrompt: 'Weathered timber and masonry',
                        moodPrompt: 'Quiet twilight stillness',
                        safety: 'safe',
                        tags: [],
                      },
                    ],
                  })
                }
              >
                + District
              </button>
            </div>
            {project.districts.map((d, idx) => (
              <div key={d.id} className="subcard">
                <div className="field-row" style={{ marginBottom: 6 }}>
                  <input
                    type="text"
                    aria-label={`District ${idx + 1} name`}
                    value={d.name}
                    onChange={(e) =>
                      onChangeProject({
                        ...project,
                        districts: project.districts.map((x, i) =>
                          i === idx ? { ...x, name: e.target.value } : x,
                        ),
                      })
                    }
                  />
                  <select
                    aria-label={`District ${idx + 1} safety`}
                    value={d.safety}
                    onChange={(e) =>
                      onChangeProject({
                        ...project,
                        districts: project.districts.map((x, i) =>
                          i === idx
                            ? { ...x, safety: e.target.value as 'safe' | 'tense' | 'hostile' }
                            : x,
                        ),
                      })
                    }
                  >
                    <option value="safe">safe</option>
                    <option value="tense">tense</option>
                    <option value="hostile">hostile</option>
                  </select>
                </div>
                <input
                  type="text"
                  aria-label={`District ${idx + 1} mood prompt`}
                  value={d.moodPrompt}
                  onChange={(e) =>
                    onChangeProject({
                      ...project,
                      districts: project.districts.map((x, i) =>
                        i === idx ? { ...x, moodPrompt: e.target.value } : x,
                      ),
                    })
                  }
                />
              </div>
            ))}

            {project.buildings.length > 0 && (
              <>
                <div className="subcard-header" style={{ marginTop: 12 }}>
                  <span>Buildings ({project.buildings.length})</span>
                </div>
                {project.buildings.map((b) => (
                  <div key={b.id} className="subcard">
                    <div className="subcard-header">
                      <span>{b.name}</span>
                      <button
                        type="button"
                        className="ghost sm"
                        aria-label={`Remove building ${b.name}`}
                        onClick={() =>
                          onChangeProject({
                            ...project,
                            buildings: project.buildings.filter((x) => x.id !== b.id),
                          })
                        }
                      >
                        ✕
                      </button>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 5 }}>
                      {b.exteriorRoomId} → {b.interiorRoomId}
                    </div>
                    <input
                      type="text"
                      aria-label={`Facade visual prompt for ${b.name}`}
                      value={b.facadeVisualPrompt}
                      onChange={(e) =>
                        onChangeProject({
                          ...project,
                          buildings: project.buildings.map((x) =>
                            x.id === b.id ? { ...x, facadeVisualPrompt: e.target.value } : x,
                          ),
                        })
                      }
                    />
                  </div>
                ))}
              </>
            )}

            {project.importedFrom && (
              <div className="subcard" style={{ marginTop: 12 }}>
                <div className="subcard-header">
                  <span>world-forge Provenance</span>
                  <span className="pill sky">v{project.importedFrom.worldForgeVersion}</span>
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  Source: <code>{project.importedFrom.sourceProjectId}</code>
                  {project.importedFrom.sourceHash && (
                    <>
                      {' '}
                      · hash <code>{project.importedFrom.sourceHash}</code>
                    </>
                  )}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 5 }}>
                  Dropped 2D layers: {project.importedFrom.fidelity.dropped.join(', ') || 'none'}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
};
