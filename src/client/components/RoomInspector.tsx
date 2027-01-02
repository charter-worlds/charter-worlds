// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/RoomInspector.tsx
// Right Pane shell: Space / Cast & Rules / <=44 KB Anchors / Live Prompt Compiler & Linter / World Settings.

import React, { useEffect, useMemo, useState } from 'react';
import {
  compileRoomSeed,
  lintWorldSeed,
  measureWorldSetupWireBytes,
} from '../../shared/prompt-compiler.js';
import type {
  ExitEdge,
  RoomInteractable,
  RoomNode,
  RoomOccupant,
  SpdxAssetLicense,
  WalkWorldProject,
} from '../../shared/schema.js';
import type { SplatFormat } from '../../shared/splat-codec.js';
import type { SplatSpawnPose } from '../../shared/splat-math.js';
import type { TownAuditFinding } from '../../shared/town-audit.js';
import type { ClientAnchorSlot, RoomCompiledDiagnostic } from '../api.js';
import type { InspectorTabKey, StudioAuditFocusTarget } from '../audit-navigation.js';
import type { StandeeKindOption } from './CharacterAuthoringPanel.js';
import { AnchorsTab } from './inspector/AnchorsTab.js';
import { CastRulesTab } from './inspector/CastRulesTab.js';
import { PromptTab, WorldTab } from './inspector/PromptWorldTab.js';
import { SpaceTab } from './inspector/SpaceTab.js';

type InspectorTab = InspectorTabKey;

interface RoomInspectorProps {
  project: WalkWorldProject;
  room: RoomNode;
  serverDiagnostic?: RoomCompiledDiagnostic;
  fromRoomId?: string;
  activeRoomVisualKey?: string;
  presentEntityIds?: string[];
  auditFocusTarget?: StudioAuditFocusTarget | null;
  onFocusAuditFinding?: (finding: TownAuditFinding) => void;
  onChangeProject(next: WalkWorldProject | ((prev: WalkWorldProject) => WalkWorldProject)): void;
  onUploadAnchor(
    roomId: string,
    slot: ClientAnchorSlot,
    base64Data: string,
    architecturalOnly: boolean,
  ): Promise<void>;
  onDeleteAnchor(roomId: string, slot: ClientAnchorSlot): Promise<void>;
  onUploadSplat(
    roomId: string,
    bytes: Uint8Array | Blob,
    format?: SplatFormat,
    generatorId?: string,
  ): Promise<void>;
  onDeleteSplat(roomId: string): Promise<void>;
  onUploadOccupantSprite(params: {
    roomId: string;
    occupantId: string;
    file: File;
    kind: StandeeKindOption;
    license: SpdxAssetLicense;
  }): Promise<void>;
  onUploadHotspotSprite?(params: {
    roomId: string;
    interactableId: string;
    file: File;
    kind: 'prop-strip' | 'cutout-1dir';
    frameCount: number;
    license: SpdxAssetLicense;
  }): Promise<void>;
  onUploadNodeVoice?(params: {
    dialogueId: string;
    nodeId: string;
    file: File;
    voiceId?: string;
    speed?: number;
    license?: SpdxAssetLicense;
  }): Promise<void>;
  onImportPoses?(roomId: string, file: File): Promise<void>;
  getCurrentSplatPose?(): SplatSpawnPose | null;
  inert?: boolean;
}

export const RoomInspector: React.FC<RoomInspectorProps> = ({
  project,
  room,
  serverDiagnostic,
  fromRoomId,
  activeRoomVisualKey,
  presentEntityIds,
  auditFocusTarget,
  onFocusAuditFinding,
  onChangeProject,
  onUploadAnchor,
  onDeleteAnchor,
  onUploadSplat,
  onDeleteSplat,
  onUploadOccupantSprite,
  onUploadHotspotSprite,
  onUploadNodeVoice,
  onImportPoses,
  getCurrentSplatPose,
  inert,
}) => {
  const [tab, setTab] = useState<InspectorTab>('space');
  const [previewArchOnly, setPreviewArchOnly] = useState(false);

  useEffect(() => {
    if (!auditFocusTarget?.nonce) return;
    setTab(auditFocusTarget.tab);
  }, [auditFocusTarget?.nonce, auditFocusTarget?.tab]);

  const updateRoom = (updater: (r: RoomNode) => RoomNode) => {
    const targetRoomId = room.id;
    onChangeProject((prev) => ({
      ...prev,
      rooms: prev.rooms.map((r) => (r.id === targetRoomId ? updater(r) : r)),
    }));
  };

  const updateExit = (exitId: string, updater: (exit: ExitEdge) => ExitEdge) => {
    onChangeProject((prev) => ({
      ...prev,
      exits: prev.exits.map((ex) => (ex.id === exitId ? updater(ex) : ex)),
    }));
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
      actionKey:
        room.interactables.length === 0
          ? 'KeyE'
          : room.interactables.length === 1
            ? 'KeyQ'
            : 'KeyR',
      actionLabel: 'Ignite Sconce',
      impulsePrompt:
        'The iron wall sconce flares with warm amber flame, throwing long shadows across the walls',
      engineInteractableId: id,
    };
    updateRoom((r) => ({ ...r, interactables: [...r.interactables, ia] }));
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

  const roomExits = project.exits.filter(
    (e) => e.fromRoomId === room.id || (e.bidirectional && e.toRoomId === room.id),
  );

  const errorCount = livePreview.lint.issues.filter((i) => i.severity === 'error').length;
  const warnCount = livePreview.lint.issues.filter((i) => i.severity === 'warning').length;

  return (
    <aside className="pane" aria-label="Room Inspector" inert={inert}>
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
        {tab === 'space' && (
          <SpaceTab project={project} room={room} onUpdateRoom={updateRoom} />
        )}

        {tab === 'cast' && (
          <CastRulesTab
            project={project}
            room={room}
            roomExits={roomExits}
            auditFocusTarget={auditFocusTarget}
            onFocusAuditFinding={onFocusAuditFinding}
            onChangeProject={onChangeProject}
            onUpdateRoom={updateRoom}
            onAddInteractable={addInteractable}
            onAddOccupant={addOccupant}
            onUploadNodeVoice={onUploadNodeVoice}
          />
        )}

        {tab === 'anchors' && (
          <AnchorsTab
            project={project}
            room={room}
            roomExits={roomExits}
            fromRoomId={fromRoomId}
            activeRoomVisualKey={activeRoomVisualKey}
            presentEntityIds={presentEntityIds}
            focusedOccupantId={auditFocusTarget?.occupantId}
            focusedInteractableId={auditFocusTarget?.interactableId}
            focusedExitId={auditFocusTarget?.exitId}
            focusNonce={auditFocusTarget?.nonce}
            onUpdateRoom={updateRoom}
            onUpdateExit={updateExit}
            onAddInteractable={addInteractable}
            onAddOccupant={addOccupant}
            onUploadOccupantSprite={onUploadOccupantSprite}
            onUploadHotspotSprite={onUploadHotspotSprite}
            onUploadAnchor={onUploadAnchor}
            onDeleteAnchor={onDeleteAnchor}
            onUploadSplat={onUploadSplat}
            onDeleteSplat={onDeleteSplat}
            onImportPoses={onImportPoses}
            getCurrentSplatPose={getCurrentSplatPose}
          />
        )}

        {tab === 'prompt' && (
          <PromptTab
            room={room}
            livePreview={livePreview}
            errorCount={errorCount}
            warnCount={warnCount}
            previewArchOnly={previewArchOnly}
            onChangePreviewArchOnly={setPreviewArchOnly}
            onUpdateRoom={updateRoom}
          />
        )}

        {tab === 'world' && <WorldTab project={project} onChangeProject={onChangeProject} />}
      </div>
    </aside>
  );
};
