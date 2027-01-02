// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/App.tsx
// Root Charter Worlds — Walkable Neural Room & Town Studio + Phase 2 Sidecar Play Mode.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { selectDefaultArtPreset } from '../shared/art-presets.js';
import { matchesCharShortcut, type SingleKeyShortcutMode } from '../shared/player-state.js';
import type {
  RpgAvailableActionChip,
  RpgSessionState,
  RpgVisualBeat,
  WorkerProbeResult,
} from '../shared/rpg-types.js';
import {
  enumerateDeclaredProjectAssets,
  isNonCommercialAsset,
  type SpdxAssetLicense,
  type WalkWorldProject,
} from '../shared/schema.js';
import type { SplatFormat } from '../shared/splat-codec.js';
import type { SplatSpawnPose } from '../shared/splat-math.js';
import { auditTownReachability, type TownAuditFinding } from '../shared/town-audit.js';
import { decodeWalkGrid, sampleWalkGridFloorY } from '../shared/walk-grid-runtime.js';
import {
  resolveAuditFindingFocusTarget,
  type StudioAuditFocusTarget,
} from './audit-navigation.js';
import {
  captureStudioModalOpener,
  installStudioFocusTracker,
} from './modal-focus.js';
import {
  ApiError,
  missingSidecarMessage,
  advanceRpgTurn,
  createProject,
  deleteRoomAnchor,
  deleteRoomSplat,
  downloadEngineZip,
  downloadPlayerZip,
  downloadProjectBundle,
  fetchBootstrap,
  fetchPhase2SplitExport,
  importProjectBundleBytes,
  importRoomPoses,
  importWorldForgeProject,
  listProjects,
  loadProject,
  loadRpgCheckpoint,
  probeLocalWorker,
  saveProject,
  saveRpgCheckpoint,
  startRpgSession,
  stopRpgSession,
  submitRpgAction,
  uploadDialogueNodeVoice,
  uploadHotspotSprite,
  uploadOccupantSprite,
  uploadRoomAnchor,
  uploadRoomSplat,
  type BootstrapResponse,
  type ClientAnchorSlot,
  type ClientEngineExportTarget,
  type ProjectSummary,
  type RoomCompiledDiagnostic,
  type StudioRpgLoadMismatch,
} from './api.js';
import type { StandeeKindOption } from './components/CharacterAuthoringPanel.js';
import {
  QuickJumpPalette,
  type QuickJumpCommandId,
} from './components/QuickJumpPalette.js';
import { RoomInspector } from './components/RoomInspector.js';
import { TownGraphPane } from './components/TownGraphPane.js';
import { WalkableStage } from './components/WalkableStage.js';
import { useProjectHistory } from './hooks/useProjectHistory.js';

const GENRE_QUICK_TEMPLATES = [
  { label: 'Harbor Frontier', genre: 'harbor frontier' },
  { label: 'Gothic Chapel', genre: 'gothic chapel' },
  { label: 'Woodcut Outpost', genre: 'woodcut outpost' },
  { label: 'Desert Sanctuary', genre: 'desert sanctuary' },
  { label: 'Noir Rain Alley', genre: 'noir rain alley' },
] as const;

function isFormControlTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable || target.getAttribute('contenteditable') === 'true') return true;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}

function isTextEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.getAttribute('contenteditable') === 'true') return true;
  if (target.tagName === 'TEXTAREA') return true;
  if (target.tagName === 'INPUT') {
    const type = ((target as HTMLInputElement).type || 'text').toLowerCase();
    return (
      type === 'text' ||
      type === 'search' ||
      type === 'url' ||
      type === 'tel' ||
      type === 'email' ||
      type === 'password' ||
      type === 'number'
    );
  }
  return false;
}

function downloadJsonFile(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function mergeRoomNeuralFromServer(
  prev: WalkWorldProject,
  serverProject: WalkWorldProject,
  roomId: string,
  mode: 'anchors' | 'splat' | 'occupants' | 'hotspots',
): WalkWorldProject {
  const serverRoom = serverProject.rooms.find((r) => r.id === roomId);
  if (!serverRoom) return prev;
  return {
    ...prev,
    rooms: prev.rooms.map((r) => {
      if (r.id !== roomId) return r;
      if (mode === 'anchors') {
        return {
          ...r,
          neural: {
            ...r.neural,
            canonicalAnchor: serverRoom.neural.canonicalAnchor,
            architecturalAnchor: serverRoom.neural.architecturalAnchor,
            entryAnchors: serverRoom.neural.entryAnchors,
            variantAnchors: serverRoom.neural.variantAnchors,
          },
        };
      }
      if (mode === 'splat') {
        return {
          ...r,
          neural: {
            ...r.neural,
            bakedSplat: serverRoom.neural.bakedSplat,
          },
        };
      }
      if (mode === 'occupants') {
        const curSplat = r.neural.bakedSplat;
        const srvSplat = serverRoom.neural.bakedSplat;
        if (!srvSplat) return r;
        return {
          ...r,
          neural: {
            ...r.neural,
            bakedSplat: curSplat
              ? { ...curSplat, occupantAnchors: srvSplat.occupantAnchors }
              : srvSplat,
          },
        };
      }
      const curSplat = r.neural.bakedSplat;
      const srvSplat = serverRoom.neural.bakedSplat;
      if (!srvSplat) return r;
      return {
        ...r,
        neural: {
          ...r.neural,
          bakedSplat: curSplat
            ? { ...curSplat, hotspotAnchors: srvSplat.hotspotAnchors }
            : srvSplat,
        },
      };
    }),
  };
}

function mergeVoiceFromServer(
  prev: WalkWorldProject,
  serverProject: WalkWorldProject,
  dialogueId: string,
  nodeId: string,
): WalkWorldProject {
  const srvRpg = serverProject.rpg;
  if (!srvRpg) return prev;
  const srvDlg = srvRpg.dialogues?.find((d) => d.id === dialogueId);
  const srvNode = srvDlg?.nodes[nodeId];
  const prevRpg = prev.rpg ?? srvRpg;
  return {
    ...prev,
    rpg: {
      ...prevRpg,
      voiceStems: srvRpg.voiceStems,
      dialogues: prevRpg.dialogues?.map((d) => {
        if (d.id !== dialogueId || !srvNode) return d;
        const curNode = d.nodes[nodeId];
        if (!curNode) return d;
        return {
          ...d,
          nodes: {
            ...d.nodes,
            [nodeId]: { ...curNode, voiceCueId: srvNode.voiceCueId },
          },
        };
      }),
    },
  };
}

export const App: React.FC = () => {
  const [bootstrap, setBootstrap] = useState<BootstrapResponse | null>(null);
  const [bootstrapLoaded, setBootstrapLoaded] = useState(false);
  const [summaries, setSummaries] = useState<ProjectSummary[]>([]);
  const history = useProjectHistory();
  const { project, dirty } = history;
  const [compiledRooms, setCompiledRooms] = useState<Record<string, RoomCompiledDiagnostic>>({});
  const [selectedRoomId, setSelectedRoomId] = useState<string>('');
  const [fromRoomId, setFromRoomId] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone: 'info' | 'error' } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const editRevisionRef = useRef(0);
  const projectIdRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  const openProjectReqIdRef = useRef(0);
  projectIdRef.current = project?.id ?? null;
  dirtyRef.current = dirty;

  // Non-disruptive Local Open-Source Worker Probe (:8090)
  const [workerProbe, setWorkerProbe] = useState<WorkerProbeResult | null>(null);
  const [probingWorker, setProbingWorker] = useState(false);
  const [workerModalOpen, setWorkerModalOpen] = useState(false);

  // Live Phase 2 @ai-rpg-engine/sidecar Play Mode state
  const [rpgState, setRpgState] = useState<RpgSessionState | null>(null);
  const [rpgBusy, setRpgBusy] = useState(false);
  const [rpgError, setRpgError] = useState<string | null>(null);

  // Create New Project modal
  const [newModalKind, setNewModalKind] = useState<'room' | 'town' | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newGenre, setNewGenre] = useState('low-fantasy frontier');
  const [creatingProject, setCreatingProject] = useState(false);
  const creatingProjectRef = useRef(false);
  const [exportingSplit, setExportingSplit] = useState(false);
  const exportingSplitRef = useRef(false);
  const [reimportIntoCurrent, setReimportIntoCurrent] = useState(false);
  const wfFileInputRef = useRef<HTMLInputElement | null>(null);
  const bundleFileInputRef = useRef<HTMLInputElement | null>(null);
  const splatPoseReaderRef = useRef<(() => SplatSpawnPose | null) | null>(null);
  const handleRegisterSplatPoseReader = useCallback(
    (reader: (() => SplatSpawnPose | null) | null) => {
      splatPoseReaderRef.current = reader;
    },
    [],
  );
  const readCurrentSplatPose = useCallback(
    () => splatPoseReaderRef.current?.() ?? null,
    [],
  );
  const [bundleModalOpen, setBundleModalOpen] = useState(false);
  const [bundleCommercialOnly, setBundleCommercialOnly] = useState(false);
  const [bundleStripNc, setBundleStripNc] = useState(false);
  const [bundleAllowUnsolvable, setBundleAllowUnsolvable] = useState(false);
  const [bundlePreflightError, setBundlePreflightError] = useState<{
    code?: string;
    message: string;
    findings?: TownAuditFinding[];
  } | null>(null);
  const [bundleBusy, setBundleBusy] = useState(false);
  const [engineExportTarget, setEngineExportTarget] = useState<ClientEngineExportTarget>('godot');
  const [auditModalOpen, setAuditModalOpen] = useState(false);
  const [auditSeverityFilter, setAuditSeverityFilter] = useState<'all' | 'error' | 'warning' | 'info'>('all');
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  const [stageModalOpen, setStageModalOpen] = useState(false);
  const [shortcutMode, setShortcutMode] = useState<SingleKeyShortcutMode>('single');
  const [auditFocusTarget, setAuditFocusTarget] = useState<StudioAuditFocusTarget | null>(null);
  const auditFocusNonceRef = useRef(0);
  const modalReturnFocusRef = useRef<HTMLElement | null>(null);
  const skipModalRestoreRef = useRef(false);
  const activeModalDialogRef = useRef<HTMLElement | null>(null);

  const showToast = useCallback((msg: string, tone: 'info' | 'error' = 'info') => {
    setToast({ message: msg, tone });
  }, []);

  const commitServerMutation = useCallback(
    (
      res: { project: WalkWorldProject; compiledRooms: Record<string, RoomCompiledDiagnostic> },
      startRev: number,
      targetProjectId: string,
      mergeConcurrent: (prev: WalkWorldProject, srv: WalkWorldProject) => WalkWorldProject,
    ) => {
      if (projectIdRef.current !== targetProjectId) return;
      if (editRevisionRef.current === startRev) {
        history.markSaved(res.project);
        setCompiledRooms(res.compiledRooms);
      } else {
        history.replacePresent((prev) =>
          prev && prev.id === targetProjectId ? mergeConcurrent(prev, res.project) : prev,
        );
        setCompiledRooms(res.compiledRooms);
      }
    },
    [history],
  );

  useEffect(() => {
    if (!bundleModalOpen) {
      setBundlePreflightError(null);
    }
  }, [bundleModalOpen]);

  useEffect(() => {
    if (!toast) return;
    const durationMs = toast.tone === 'error' ? 12_000 : 4_200;
    const t = window.setTimeout(() => setToast(null), durationMs);
    return () => window.clearTimeout(t);
  }, [toast]);

  const refreshSummaries = useCallback(async () => {
    const list = await listProjects();
    setSummaries(list);
    return list;
  }, []);

  const refreshWorkerProbe = useCallback(async () => {
    setProbingWorker(true);
    try {
      const res = await probeLocalWorker();
      setWorkerProbe(res);
    } catch {
      // ignore probe failure
    } finally {
      setProbingWorker(false);
    }
  }, []);

  const openProjectById = useCallback(
    async (id: string) => {
      const reqId = ++openProjectReqIdRef.current;
      try {
        if (rpgState?.active && rpgState.projectId && rpgState.projectId !== id) {
          await stopRpgSession(rpgState.projectId).catch(() => {});
          if (openProjectReqIdRef.current !== reqId) return;
          setRpgState(null);
        }
        setRpgError(null);
        const bundle = await loadProject(id);
        if (openProjectReqIdRef.current !== reqId) return;
        editRevisionRef.current += 1;
        projectIdRef.current = bundle.project.id;
        history.reset(bundle.project);
        setCompiledRooms(bundle.compiledRooms);
        setSelectedRoomId(bundle.project.startingRoomId);
        setFromRoomId(undefined);
      } catch (err) {
        if (openProjectReqIdRef.current !== reqId) return;
        showToast(
          `Failed to open project: ${err instanceof Error ? err.message : String(err)}`,
          'error',
        );
      }
    },
    [history, rpgState, showToast],
  );

  // Initial bootstrap + single non-disruptive local worker probe
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const boot = await fetchBootstrap();
        if (!active) return;
        setBootstrap(boot);
        void probeLocalWorker()
          .then((probe) => {
            if (active) setWorkerProbe(probe);
          })
          .catch(() => {});
        const list = await listProjects();
        if (!active) return;
        setSummaries(list);
        if (list[0]) {
          const preferred = list.find((p) => p.id === 'chapel-threshold') ?? list[0];
          const bundle = await loadProject(preferred.id);
          if (!active) return;
          editRevisionRef.current += 1;
          projectIdRef.current = bundle.project.id;
          history.reset(bundle.project);
          setCompiledRooms(bundle.compiledRooms);
          setSelectedRoomId(bundle.project.startingRoomId);
          setFromRoomId(undefined);
        }
        if (active) {
          setBootstrapLoaded(true);
        }
      } catch (err) {
        if (active) {
          setLoadError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleSave = useCallback(async (): Promise<boolean> => {
    if (!project || saving) return false;
    const saveRevision = editRevisionRef.current;
    const saveProjectId = project.id;
    setSaving(true);
    try {
      const res = await saveProject(project);
      if (
        editRevisionRef.current === saveRevision &&
        projectIdRef.current === saveProjectId
      ) {
        history.markSaved(res.project);
        setCompiledRooms(res.compiledRooms);
      }
      await refreshSummaries();
      showToast(`Saved "${res.project.name}" to local workspace.`);
      return true;
    } catch (err) {
      showToast(`Save failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
      return false;
    } finally {
      setSaving(false);
    }
  }, [history, project, refreshSummaries, saving, showToast]);

  const handleUndo = useCallback(() => {
    const restored = history.undo();
    if (!restored) return;
    editRevisionRef.current += 1;
    if (!restored.rooms.some((r) => r.id === selectedRoomId)) {
      setSelectedRoomId(restored.startingRoomId);
      setFromRoomId(undefined);
    }
  }, [history, selectedRoomId]);

  const handleRedo = useCallback(() => {
    const restored = history.redo();
    if (!restored) return;
    editRevisionRef.current += 1;
    if (!restored.rooms.some((r) => r.id === selectedRoomId)) {
      setSelectedRoomId(restored.startingRoomId);
      setFromRoomId(undefined);
    }
  }, [history, selectedRoomId]);

  // Modal focus-trap & focus-restore for App-level modals (Export, Town Audit, Worker Probe, New World)
  const anyAppModalOpen =
    bundleModalOpen || auditModalOpen || workerModalOpen || newModalKind !== null;

  useEffect(() => {
    installStudioFocusTracker();
  }, []);

  useEffect(() => {
    if (anyAppModalOpen) {
      skipModalRestoreRef.current = false;
      if (!modalReturnFocusRef.current) {
        modalReturnFocusRef.current = captureStudioModalOpener(activeModalDialogRef.current);
      }
      return;
    }
    const target = modalReturnFocusRef.current;
    modalReturnFocusRef.current = null;
    if (!skipModalRestoreRef.current && target && target.isConnected) {
      try {
        target.focus();
      } catch {
        // ignore focus error
      }
    }
    skipModalRestoreRef.current = false;
  }, [anyAppModalOpen]);

  // Warn before closing or refreshing the browser tab when unsaved edits exist
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Global Studio shortcuts: Ctrl+S, Ctrl+K / /, Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y, Modal Tab trap & Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const lowerKey = e.key.toLowerCase();

      if (mod && lowerKey === 's') {
        e.preventDefault();
        void handleSave();
        return;
      }

      if (mod && lowerKey === 'k') {
        if (project && !rpgState?.active && !creatingProjectRef.current) {
          e.preventDefault();
          setQuickJumpOpen((open) => !open);
        }
        return;
      }

      if (
        e.key === '/' &&
        matchesCharShortcut(e, shortcutMode) &&
        project &&
        !rpgState?.active &&
        !anyAppModalOpen &&
        !quickJumpOpen &&
        !document.querySelector('[role="dialog"]') &&
        !isFormControlTarget(e.target) &&
        !isFormControlTarget(document.activeElement)
      ) {
        e.preventDefault();
        setQuickJumpOpen(true);
        return;
      }

      if (
        mod &&
        !e.altKey &&
        (lowerKey === 'z' || lowerKey === 'y') &&
        project &&
        !rpgState?.active &&
        !anyAppModalOpen &&
        !quickJumpOpen &&
        !document.querySelector('[role="dialog"]') &&
        !isTextEditableTarget(e.target) &&
        !isTextEditableTarget(document.activeElement)
      ) {
        if (lowerKey === 'y' || e.shiftKey) {
          e.preventDefault();
          handleRedo();
        } else {
          e.preventDefault();
          handleUndo();
        }
        return;
      }

      if (e.key === 'Tab' && anyAppModalOpen && activeModalDialogRef.current) {
        const selector =
          'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';
        const focusables = Array.from(
          activeModalDialogRef.current.querySelectorAll<HTMLElement>(selector),
        ).filter((node) => !node.hidden && !node.closest('[hidden]'));
        if (focusables.length > 0) {
          const idx = focusables.indexOf(document.activeElement as HTMLElement);
          const nextIdx = e.shiftKey
            ? idx <= 0
              ? focusables.length - 1
              : idx - 1
            : idx < 0 || idx >= focusables.length - 1
              ? 0
              : idx + 1;
          e.preventDefault();
          focusables[nextIdx]!.focus();
        }
        return;
      }

      if (e.key === 'Escape') {
        if (quickJumpOpen) {
          e.preventDefault();
          setQuickJumpOpen(false);
        } else if (bundleModalOpen) {
          e.preventDefault();
          setBundleModalOpen(false);
        } else if (auditModalOpen) {
          e.preventDefault();
          setAuditModalOpen(false);
        } else if (workerModalOpen) {
          e.preventDefault();
          setWorkerModalOpen(false);
        } else if (newModalKind && !creatingProjectRef.current) {
          e.preventDefault();
          setNewModalKind(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    anyAppModalOpen,
    auditModalOpen,
    bundleModalOpen,
    handleRedo,
    handleSave,
    handleUndo,
    newModalKind,
    project,
    quickJumpOpen,
    rpgState?.active,
    shortcutMode,
    workerModalOpen,
  ]);

  const handleChangeProject = useCallback(
    (next: WalkWorldProject | ((prev: WalkWorldProject) => WalkWorldProject)) => {
      editRevisionRef.current += 1;
      history.pushChange(next);
    },
    [history],
  );

  const handleNavigateRoom = useCallback(
    (targetId: string) => {
      if (targetId && targetId !== selectedRoomId) {
        setFromRoomId(selectedRoomId || undefined);
        setSelectedRoomId(targetId);
      }
    },
    [selectedRoomId],
  );

  const handleSelectRoomFromGraph = useCallback((roomId: string) => {
    setFromRoomId(undefined);
    setSelectedRoomId(roomId);
  }, []);

  const handleFocusAuditFinding = useCallback(
    (finding: TownAuditFinding) => {
      if (!project) return;
      auditFocusNonceRef.current += 1;
      const target = resolveAuditFindingFocusTarget(project, finding, auditFocusNonceRef.current);
      if (!target) return;
      if (target.roomId && project.rooms.some((r) => r.id === target.roomId)) {
        setSelectedRoomId(target.roomId);
        setFromRoomId(undefined);
      }
      skipModalRestoreRef.current = true;
      setAuditModalOpen(false);
      setAuditFocusTarget(target);
    },
    [project],
  );

  const handleJumpToRoomAnchors = useCallback(
    (roomId: string) => {
      if (!project) return;
      auditFocusNonceRef.current += 1;
      setSelectedRoomId(roomId);
      setFromRoomId(undefined);
      skipModalRestoreRef.current = true;
      setAuditModalOpen(false);
      setAuditFocusTarget({
        nonce: auditFocusNonceRef.current,
        tab: 'anchors',
        roomId,
        buttonLabel: 'Focus Anchors',
      });
    },
    [project],
  );

  const handleQuickJumpFocusTarget = useCallback(
    (target: Omit<StudioAuditFocusTarget, 'nonce'>) => {
      auditFocusNonceRef.current += 1;
      if (target.roomId && project?.rooms.some((r) => r.id === target.roomId)) {
        setSelectedRoomId(target.roomId);
        setFromRoomId(undefined);
      }
      setAuditFocusTarget({
        ...target,
        nonce: auditFocusNonceRef.current,
      });
    },
    [project],
  );

  const handleQuickJumpCommand = useCallback(
    (cmd: QuickJumpCommandId) => {
      if (cmd === 'save') {
        void handleSave();
      } else if (cmd === 'audit') {
        setAuditSeverityFilter('all');
        setAuditModalOpen(true);
      } else if (cmd === 'export') {
        setBundleModalOpen(true);
      } else if (cmd === 'new-room') {
        setNewModalKind('room');
        setNewTitle('');
      } else if (cmd === 'new-town') {
        setNewModalKind('town');
        setNewTitle('');
      }
    },
    [handleSave],
  );

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newModalKind || creatingProjectRef.current) return;
    creatingProjectRef.current = true;
    setCreatingProject(true);
    try {
      if (rpgState?.active && rpgState.projectId) {
        await stopRpgSession(rpgState.projectId).catch(() => {});
        setRpgState(null);
      }
      const res = await createProject({
        kind: newModalKind,
        name: newTitle.trim() || (newModalKind === 'room' ? 'Untitled Room' : 'New Town'),
        genre: newGenre.trim() || 'atmospheric fiction',
      });
      openProjectReqIdRef.current += 1;
      editRevisionRef.current += 1;
      projectIdRef.current = res.project.id;
      history.reset(res.project);
      setCompiledRooms(res.compiledRooms);
      setSelectedRoomId(res.project.startingRoomId);
      setFromRoomId(undefined);
      setNewModalKind(null);
      setNewTitle('');
      await refreshSummaries();
      showToast(`Created ${newModalKind}: "${res.project.name}"`);
    } catch (err) {
      showToast(`Create failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      creatingProjectRef.current = false;
      setCreatingProject(false);
    }
  };

  const handleImportWfFile = async (file: File | undefined) => {
    if (!file) return;
    const startRev = editRevisionRef.current;
    try {
      const text = await file.text();
      const wfJson = JSON.parse(text);
      const targetProjectId = reimportIntoCurrent && project ? project.id : undefined;
      let res: Awaited<ReturnType<typeof importWorldForgeProject>>;
      try {
        res = await importWorldForgeProject({ wfJson, targetProjectId });
      } catch (firstErr) {
        if (
          targetProjectId &&
          firstErr instanceof ApiError &&
          firstErr.status === 409 &&
          firstErr.code === 'WF_REIMPORT_DELETION_CONFIRM_REQUIRED'
        ) {
          const roomSummary =
            firstErr.droppedRoomsWithAssets
              ?.map((r) => `${r.roomName} (${r.roomId})`)
              .join(', ') ?? 'removed upstream rooms';
          const ok = window.confirm(
            `Upstream World Forge file removes room(s) containing Studio anchors, splats, or edited occupants: ${roomSummary}.\n\nConfirm removing those upstream-deleted rooms?`,
          );
          if (!ok) {
            showToast('Cancelled World Forge re-import; existing rooms and assets were kept intact.');
            return;
          }
          res = await importWorldForgeProject({
            wfJson,
            targetProjectId,
            confirmDropRemovedRooms: true,
          });
        } else {
          throw firstErr;
        }
      }
      openProjectReqIdRef.current += 1;
      const concurrentSameProject =
        Boolean(targetProjectId) &&
        projectIdRef.current === targetProjectId &&
        editRevisionRef.current !== startRev;
      if (!concurrentSameProject) {
        editRevisionRef.current += 1;
        projectIdRef.current = res.project.id;
        history.reset(res.project);
        setCompiledRooms(res.compiledRooms);
        if (!res.project.rooms.some((r) => r.id === selectedRoomId)) {
          setSelectedRoomId(res.project.startingRoomId);
          setFromRoomId(undefined);
        }
      }
      await refreshSummaries();
      const preserveNote =
        targetProjectId && (res.preservedAnchors > 0 || res.preservedOverrides > 0)
          ? ` (preserved ${res.preservedAnchors} anchored rooms, ${res.preservedOverrides} locked prompts)`
          : '';
      showToast(
        concurrentSameProject
          ? `Imported "${res.project.name}" on server, keeping unsaved concurrent local edits.`
          : `Imported "${res.project.name}" (${res.project.rooms.length} rooms, dropped ${res.report.dropped.length} 2D layers)${preserveNote}.`,
      );
    } catch (err) {
      showToast(
        `world-forge import failed: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    }
  };

  const handleUploadAnchor = async (
    roomId: string,
    slot: ClientAnchorSlot,
    base64Data: string,
    architecturalOnly: boolean,
    provenanceKind: 'manual-upload' | 'pinned-walk-frame' = 'manual-upload',
  ) => {
    if (!project) return;
    const startRev = editRevisionRef.current;
    const targetProjectId = project.id;
    try {
      if (dirty) {
        await saveProject(project);
      }
      const res = await uploadRoomAnchor({
        projectId: targetProjectId,
        roomId,
        slot,
        base64Data,
        architecturalOnly,
        provenanceKind,
        providerId: provenanceKind === 'pinned-walk-frame' ? 'stub' : undefined,
      });
      commitServerMutation(res, startRev, targetProjectId, (prev, srv) =>
        mergeRoomNeuralFromServer(prev, srv, roomId, 'anchors'),
      );
      await refreshSummaries();
      showToast(
        `Pinned ${slot} anchor (${res.anchorRef.byteLength.toLocaleString()} B · Q${res.qualityUsed} · 1280×720 JPEG).`,
      );
    } catch (err) {
      showToast(`Anchor upload failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleDeleteAnchor = async (roomId: string, slot: ClientAnchorSlot) => {
    if (!project) return;
    const startRev = editRevisionRef.current;
    const targetProjectId = project.id;
    try {
      const res = await deleteRoomAnchor({ projectId: targetProjectId, roomId, slot });
      commitServerMutation(res, startRev, targetProjectId, (prev, srv) =>
        mergeRoomNeuralFromServer(prev, srv, roomId, 'anchors'),
      );
      await refreshSummaries();
      showToast(`Removed ${slot} anchor from ${roomId}.`);
    } catch (err) {
      showToast(`Anchor delete failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleUploadSplat = async (
    roomId: string,
    bytes: Uint8Array | Blob,
    format?: SplatFormat,
    generatorId?: string,
  ) => {
    if (!project) return;
    const startRev = editRevisionRef.current;
    const targetProjectId = project.id;
    try {
      if (dirty) {
        await saveProject(project);
      }
      const res = await uploadRoomSplat({
        projectId: targetProjectId,
        roomId,
        bytes,
        format,
        generatorId,
      });
      commitServerMutation(res, startRev, targetProjectId, (prev, srv) =>
        mergeRoomNeuralFromServer(prev, srv, roomId, 'splat'),
      );
      await refreshSummaries();
      const gLabel = res.splatRef.gaussianCount
        ? ` · ${res.splatRef.gaussianCount.toLocaleString()} gaussians`
        : '';
      const rep = res.ingestReport;
      if (rep?.compacted) {
        const origMb = (rep.originalBytes / (1024 * 1024)).toFixed(1);
        const storedMb = (rep.storedBytes / (1024 * 1024)).toFixed(2);
        showToast(
          `Compacted ${origMb} MiB SH${rep.shDegreeIn} .${rep.originalFormat} → ${storedMb} MiB SH0 .${rep.storedFormat} v3 (${rep.compressionRatio}× smaller${gLabel}).`,
        );
      } else {
        showToast(
          `Uploaded .${res.splatRef.format} 3DGS splat (${(res.splatRef.byteLength / 1024).toFixed(1)} KB${gLabel}).`,
        );
      }
    } catch (err) {
      showToast(`Splat upload failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleDeleteSplat = async (roomId: string) => {
    if (!project) return;
    const startRev = editRevisionRef.current;
    const targetProjectId = project.id;
    try {
      const res = await deleteRoomSplat({ projectId: targetProjectId, roomId });
      commitServerMutation(res, startRev, targetProjectId, (prev, srv) =>
        mergeRoomNeuralFromServer(prev, srv, roomId, 'splat'),
      );
      await refreshSummaries();
      showToast(`Removed baked 3DGS splat from ${roomId}.`);
    } catch (err) {
      showToast(`Splat delete failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleUploadOccupantSprite = async (params: {
    roomId: string;
    occupantId: string;
    file: File;
    kind: StandeeKindOption;
    license: SpdxAssetLicense;
  }) => {
    if (!project) return;
    const startRev = editRevisionRef.current;
    const targetProjectId = project.id;
    try {
      if (dirty) {
        await saveProject(project);
      }
      const res = await uploadOccupantSprite({
        projectId: targetProjectId,
        roomId: params.roomId,
        occupantId: params.occupantId,
        bytes: params.file,
        kind: params.kind,
        license: params.license,
      });
      commitServerMutation(res, startRev, targetProjectId, (prev, srv) =>
        mergeRoomNeuralFromServer(prev, srv, params.roomId, 'occupants'),
      );
      await refreshSummaries();
      showToast(
        `Uploaded dilated WebP standee (${(res.standeeVisual.byteLength / 1024).toFixed(1)} KiB · ${res.standeeVisual.widthPx}×${res.standeeVisual.heightPx} · Q${res.qualityUsed}).`,
      );
    } catch (err) {
      showToast(`Sprite upload failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleUploadHotspotSprite = async (params: {
    roomId: string;
    interactableId: string;
    file: File;
    kind: 'prop-strip' | 'cutout-1dir';
    frameCount: number;
    license: SpdxAssetLicense;
  }) => {
    if (!project) return;
    const startRev = editRevisionRef.current;
    const targetProjectId = project.id;
    try {
      if (dirty) {
        await saveProject(project);
      }
      const res = await uploadHotspotSprite({
        projectId: targetProjectId,
        roomId: params.roomId,
        interactableId: params.interactableId,
        bytes: params.file,
        kind: params.kind,
        frameCount: params.frameCount,
        license: params.license,
      });
      let nextProject = res.project;
      let nextCompiledRooms = res.compiledRooms;
      const targetRoom = nextProject.rooms.find((r) => r.id === params.roomId);
      const targetSplat = targetRoom?.neural.bakedSplat;
      const targetPin = targetSplat?.hotspotAnchors?.[params.interactableId];
      if (targetRoom && targetSplat && targetPin && targetSplat.walkGrid) {
        let sampled: number | null = null;
        try {
          sampled = sampleWalkGridFloorY(
            decodeWalkGrid(targetSplat.walkGrid),
            targetPin.position[0],
            targetPin.position[2],
          );
        } catch {
          sampled = null;
        }
        const floorY = sampled !== null ? Math.round(sampled * 100) / 100 : 0;
        if (Math.abs(targetPin.position[1] - floorY) > 0.25) {
          const snappedProject: WalkWorldProject = {
            ...nextProject,
            rooms: nextProject.rooms.map((r) =>
              r.id !== params.roomId || !r.neural.bakedSplat?.hotspotAnchors?.[params.interactableId]
                ? r
                : {
                    ...r,
                    neural: {
                      ...r.neural,
                      bakedSplat: {
                        ...r.neural.bakedSplat,
                        hotspotAnchors: {
                          ...r.neural.bakedSplat.hotspotAnchors,
                          [params.interactableId]: {
                            ...r.neural.bakedSplat.hotspotAnchors[params.interactableId]!,
                            position: [targetPin.position[0], floorY, targetPin.position[2]],
                          },
                        },
                      },
                    },
                  },
            ),
          };
          const savedSnapped = await saveProject(snappedProject);
          nextProject = savedSnapped.project;
          nextCompiledRooms = savedSnapped.compiledRooms;
        }
      }
      commitServerMutation(
        { project: nextProject, compiledRooms: nextCompiledRooms },
        startRev,
        targetProjectId,
        (prev, srv) => mergeRoomNeuralFromServer(prev, srv, params.roomId, 'hotspots'),
      );
      await refreshSummaries();
      showToast(
        `Uploaded prop-strip WebP (${(res.standeeVisual.byteLength / 1024).toFixed(1)} KiB · ${res.standeeVisual.widthPx}×${res.standeeVisual.heightPx} · ${res.standeeVisual.frameCount}f).`,
      );
    } catch (err) {
      showToast(
        `Prop sprite upload failed: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    }
  };

  const handleUploadDialogueNodeVoice = async (params: {
    dialogueId: string;
    nodeId: string;
    file: File;
    voiceId?: string;
    speed?: number;
    license?: SpdxAssetLicense;
  }) => {
    if (!project) return;
    const startRev = editRevisionRef.current;
    const targetProjectId = project.id;
    try {
      if (dirty) {
        await saveProject(project);
      }
      const res = await uploadDialogueNodeVoice({
        projectId: targetProjectId,
        dialogueId: params.dialogueId,
        nodeId: params.nodeId,
        bytes: params.file,
        voiceId: params.voiceId,
        speed: params.speed,
        license: params.license,
      });
      commitServerMutation(res, startRev, targetProjectId, (prev, srv) =>
        mergeVoiceFromServer(prev, srv, params.dialogueId, params.nodeId),
      );
      await refreshSummaries();
      showToast(
        `Uploaded voice stem "${res.voiceStem.id}" (${(res.voiceStem.byteLength / 1024).toFixed(1)} KiB · ${res.voiceStem.voiceId}).`,
      );
    } catch (err) {
      showToast(`Voice upload failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleImportPoses = async (roomId: string, file: File) => {
    if (!project) return;
    const startRev = editRevisionRef.current;
    const targetProjectId = project.id;
    try {
      if (dirty) {
        await saveProject(project);
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const res = await importRoomPoses({
        projectId: targetProjectId,
        roomId,
        bytes,
        filename: file.name,
      });
      commitServerMutation(res, startRev, targetProjectId, (prev, srv) =>
        mergeRoomNeuralFromServer(prev, srv, roomId, 'splat'),
      );
      await refreshSummaries();
      showToast(
        `Imported ${res.importedCameraCount} camera pose(s) (${res.captureEnvelope.mode}, Camera 0: ${res.camera0Name}, yaw ${res.captureEnvelope.camera0Pose.yawDeg.toFixed(0)}°).`,
      );
    } catch (err) {
      showToast(`Pose import failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleCaptureEntryPose = useCallback(
    async (roomId: string, sourceRoomId: string, pose: SplatSpawnPose) => {
      if (!project) return;
      const startRev = editRevisionRef.current;
      const targetProjectId = project.id;
      const updated: WalkWorldProject = {
        ...project,
        rooms: project.rooms.map((r) => {
          if (r.id !== roomId || !r.neural.bakedSplat) return r;
          return {
            ...r,
            neural: {
              ...r.neural,
              bakedSplat: {
                ...r.neural.bakedSplat,
                entryPoses: {
                  ...(r.neural.bakedSplat.entryPoses ?? {}),
                  [sourceRoomId]: pose,
                },
              },
            },
          };
        }),
      };
      try {
        const res = await saveProject(updated);
        commitServerMutation(res, startRev, targetProjectId, (prev) => ({
          ...prev,
          rooms: prev.rooms.map((r) =>
            r.id !== roomId || !r.neural.bakedSplat
              ? r
              : {
                  ...r,
                  neural: {
                    ...r.neural,
                    bakedSplat: {
                      ...r.neural.bakedSplat,
                      entryPoses: {
                        ...(r.neural.bakedSplat.entryPoses ?? {}),
                        [sourceRoomId]: pose,
                      },
                    },
                  },
                },
          ),
        }));
        showToast(
          `Captured directional entry pose for ${roomId} ← ${sourceRoomId} (${pose.yawDeg.toFixed(0)}°).`,
        );
      } catch (err) {
        showToast(
          `Capture entry pose failed: ${err instanceof Error ? err.message : String(err)}`,
          'error',
        );
      }
    },
    [commitServerMutation, project, showToast],
  );

  const recordExportPreflightFailure = (err: unknown): void => {
    if (
      err instanceof ApiError &&
      (err.status === 422 || err.code === 'UNSOLVABLE_WORLD' || err.code === 'MISSING_ASSET')
    ) {
      setBundlePreflightError({
        code: err.code,
        message: err.message,
        findings: err.auditFindings,
      });
    }
  };

  const handleExportBundle = async () => {
    if (!project || bundleBusy) return;
    setBundleBusy(true);
    setBundlePreflightError(null);
    try {
      if (dirty && !(await handleSave())) return;
      const { blob, sha256, omittedCount } = await downloadProjectBundle(project.id, {
        commercialOnly: bundleCommercialOnly,
        stripNc: bundleCommercialOnly && bundleStripNc,
        allowUnsolvable: bundleAllowUnsolvable,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.id}.cwbundle.tgz`;
      a.click();
      URL.revokeObjectURL(url);
      setBundleModalOpen(false);
      const omitNote = omittedCount > 0 ? ` · stripped ${omittedCount} NC asset(s)` : '';
      showToast(
        `Exported ${project.id}.cwbundle.tgz (${(blob.size / 1024).toFixed(1)} KB · sha256 ${sha256.slice(0, 12)}…${omitNote}).`,
      );
    } catch (err) {
      recordExportPreflightFailure(err);
      showToast(`Bundle export failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBundleBusy(false);
    }
  };

  const handleExportPlayerZip = async () => {
    if (!project || bundleBusy) return;
    setBundleBusy(true);
    setBundlePreflightError(null);
    try {
      if (dirty && !(await handleSave())) return;
      const { blob, sha256, fileCount, omittedCount } = await downloadPlayerZip(project.id, {
        commercialOnly: bundleCommercialOnly,
        stripNc: bundleCommercialOnly && bundleStripNc,
        allowUnsolvable: bundleAllowUnsolvable,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.id}-player.zip`;
      a.click();
      URL.revokeObjectURL(url);
      setBundleModalOpen(false);
      const omitNote = omittedCount > 0 ? ` · stripped ${omittedCount} NC asset(s)` : '';
      showToast(
        `Exported ${project.id}-player.zip (${(blob.size / 1024).toFixed(1)} KB · ${fileCount} files · sha256 ${sha256.slice(0, 12)}…${omitNote}).`,
      );
    } catch (err) {
      recordExportPreflightFailure(err);
      showToast(
        `Web Player export failed: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    } finally {
      setBundleBusy(false);
    }
  };

  const handleExportEngineZip = async () => {
    if (!project || bundleBusy) return;
    setBundleBusy(true);
    setBundlePreflightError(null);
    try {
      if (dirty && !(await handleSave())) return;
      const { blob, sha256, fileCount, omittedCount } = await downloadEngineZip(
        project.id,
        engineExportTarget,
        {
          commercialOnly: bundleCommercialOnly,
          stripNc: bundleCommercialOnly && bundleStripNc,
          allowUnsolvable: bundleAllowUnsolvable,
        },
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.id}-${engineExportTarget}.zip`;
      a.click();
      URL.revokeObjectURL(url);
      setBundleModalOpen(false);
      const omitNote = omittedCount > 0 ? ` · stripped ${omittedCount} NC asset(s)` : '';
      showToast(
        `Exported ${project.id}-${engineExportTarget}.zip (${(blob.size / 1024).toFixed(1)} KB · ${fileCount} files · sha256 ${sha256.slice(0, 12)}…${omitNote}).`,
      );
    } catch (err) {
      recordExportPreflightFailure(err);
      showToast(`Engine export failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBundleBusy(false);
    }
  };

  const handleImportBundleFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const res = await importProjectBundleBytes(bytes);
      openProjectReqIdRef.current += 1;
      editRevisionRef.current += 1;
      projectIdRef.current = res.project.id;
      history.reset(res.project);
      setCompiledRooms(res.compiledRooms);
      setSelectedRoomId(res.project.startingRoomId);
      setFromRoomId(undefined);
      await refreshSummaries();
      const omitNote =
        res.omittedAssets.length > 0 ? ` (${res.omittedAssets.length} omitted NC assets noted)` : '';
      showToast(
        `Imported bundle "${res.project.name}" (${res.manifest.files.length} verified files${omitNote}).`,
      );
    } catch (err) {
      showToast(`Bundle import failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleExportSplit = async () => {
    if (!project || exportingSplitRef.current) return;
    exportingSplitRef.current = true;
    setExportingSplit(true);
    try {
      if (dirty && !(await handleSave())) return;
      const split = await fetchPhase2SplitExport(project.id);
      downloadJsonFile(`${project.id}.content-pack.json`, split.contentPack);
      downloadJsonFile(`${project.id}.manifest.json`, split.manifest);
      downloadJsonFile(`${project.id}.stage.neural.json`, split.stageManifest);
      const hash =
        typeof split.manifest.contentHash === 'string'
          ? split.manifest.contentHash.slice(0, 15)
          : 'signed';
      showToast(
        `Exported signed Phase 2 bundle (host: ${split.hostPackId} · ${hash}… · 3 JSON files).`,
      );
    } catch (err) {
      showToast(
        `Phase 2 split export failed: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    } finally {
      exportingSplitRef.current = false;
      setExportingSplit(false);
    }
  };

  // Phase 2 Live @ai-rpg-engine/sidecar Play Mode Handlers
  const handleStartRpg = useCallback(async () => {
    if (!project || rpgBusy) return;
    setRpgBusy(true);
    setRpgError(null);
    const startRev = editRevisionRef.current;
    const targetProjectId = project.id;
    try {
      if (dirty) {
        const saved = await saveProject(project);
        if (
          editRevisionRef.current === startRev &&
          projectIdRef.current === targetProjectId
        ) {
          history.markSaved(saved.project);
          setCompiledRooms(saved.compiledRooms);
        }
      }
      const startRoomId = selectedRoomId || project.startingRoomId;
      const state = await startRpgSession(project.id, { startRoomId, mode: 'in-process' });
      setRpgState(state);
      if (state.locationId) {
        setSelectedRoomId(state.locationId);
        setFromRoomId(undefined);
      }
      showToast(
        state.runtimeMode === 'in-process'
          ? `In-process RPG Play Mode active (seed ${state.seed ?? 42} · Tick #${state.tick}).`
          : `Sidecar booted (host: ${state.hostPackId ?? 'default'} · ${state.packIntake.dropped.length} dropped keys · Tick #${state.tick}).`,
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === 'SIDECAR_NOT_FOUND') {
        setRpgError(missingSidecarMessage(err.expectedPath));
      } else {
        setRpgError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setRpgBusy(false);
    }
  }, [dirty, history, project, rpgBusy, selectedRoomId, showToast]);

  const handleStopRpg = useCallback(async () => {
    if (!project || rpgBusy) return;
    setRpgBusy(true);
    try {
      await stopRpgSession(project.id);
      setRpgState(null);
      setRpgError(null);
      showToast('Stopped @ai-rpg-engine/sidecar session. Returned to Author Mode.');
    } catch (err) {
      showToast(`Stop RPG failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setRpgBusy(false);
    }
  }, [project, rpgBusy, showToast]);

  const handleSubmitRpgAction = useCallback(
    async (
      chip: RpgAvailableActionChip,
      nativeAudioOutput: boolean,
    ): Promise<RpgVisualBeat | null> => {
      if (!project || rpgBusy) return null;
      setRpgBusy(true);
      try {
        const res = await submitRpgAction(project.id, {
          verb: chip.verb,
          targetIds: chip.targetIds,
          toolId: chip.toolId,
          parameters: chip.parameters,
          nativeAudioOutput,
        });
        setRpgState(res.state);
        if (res.visualBeat.locationChanged && res.visualBeat.toRoomId) {
          setFromRoomId(res.visualBeat.fromRoomId);
          setSelectedRoomId(res.visualBeat.toRoomId);
        }
        return res.visualBeat;
      } catch (err) {
        showToast(`RPG action failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
        return null;
      } finally {
        setRpgBusy(false);
      }
    },
    [project, rpgBusy, showToast],
  );

  const handleAdvanceRpg = useCallback(
    async (nativeAudioOutput: boolean): Promise<RpgVisualBeat | null> => {
      if (!project || rpgBusy) return null;
      setRpgBusy(true);
      try {
        const res = await advanceRpgTurn(project.id, { rounds: 1, nativeAudioOutput });
        setRpgState(res.state);
        if (res.visualBeat.locationChanged && res.visualBeat.toRoomId) {
          setFromRoomId(res.visualBeat.fromRoomId);
          setSelectedRoomId(res.visualBeat.toRoomId);
        }
        return res.visualBeat;
      } catch (err) {
        showToast(`Advance failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
        return null;
      } finally {
        setRpgBusy(false);
      }
    },
    [project, rpgBusy, showToast],
  );

  const handleFetchRpgSave = useCallback(async () => {
    if (!project || rpgBusy) return null;
    setRpgBusy(true);
    try {
      return await saveRpgCheckpoint(project.id);
    } catch (err) {
      showToast(
        `Save checkpoint failed: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
      return null;
    } finally {
      setRpgBusy(false);
    }
  }, [project, rpgBusy, showToast]);

  const handleLoadRpg = useCallback(
    async (body: {
      rawJson?: string;
      clipboardCode?: string;
      migrate?: boolean;
    }): Promise<{ ok: boolean; mismatch?: StudioRpgLoadMismatch; message?: string }> => {
      if (!project || rpgBusy) return { ok: false, message: 'RPG busy.' };
      setRpgBusy(true);
      try {
        const res = await loadRpgCheckpoint(project.id, body);
        if (!res.ok) {
          return { ok: false, mismatch: res, message: res.message };
        }
        setRpgState(res.state);
        if (res.state.locationId) {
          setSelectedRoomId(res.state.locationId);
          setFromRoomId(undefined);
        }
        const msg = res.migrated
          ? `Migrated checkpoint (${res.migrated.flagsKept.length} flags, ${res.migrated.itemsKept.length} items, ${res.migrated.propsKept.length} props).`
          : `Loaded checkpoint at Tick #${res.state.tick}.`;
        showToast(msg);
        return { ok: true, message: msg };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`Load checkpoint failed: ${msg}`, 'error');
        return { ok: false, message: msg };
      } finally {
        setRpgBusy(false);
      }
    },
    [project, rpgBusy, showToast],
  );

  const handleSaveRpg = useCallback(async () => {
    if (!project || rpgBusy) return;
    setRpgBusy(true);
    try {
      const checkpoint = await saveRpgCheckpoint(project.id);
      let parsed: unknown = checkpoint.serialized;
      try {
        parsed = JSON.parse(checkpoint.serialized);
      } catch {
        parsed = { serialized: checkpoint.serialized, tick: checkpoint.tick };
      }
      downloadJsonFile(`${project.id}-tick${checkpoint.tick}.cwsave.json`, parsed);
      showToast(`Saved deterministic checkpoint at Tick #${checkpoint.tick}.`);
    } catch (err) {
      showToast(
        `Save checkpoint failed: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    } finally {
      setRpgBusy(false);
    }
  }, [project, rpgBusy, showToast]);

  const handleProjectFromServer = useCallback(
    (updated: WalkWorldProject, toastMsg: string) => {
      if (projectIdRef.current !== updated.id) {
        void refreshSummaries();
        showToast(toastMsg);
        return;
      }
      if (!dirtyRef.current) {
        history.markSaved(updated);
      } else {
        history.replacePresent((prev) => {
          if (!prev || prev.id !== updated.id) return prev;
          const byId = new Map(updated.rooms.map((r) => [r.id, r]));
          return {
            ...prev,
            rooms: prev.rooms.map((r) => {
              const srv = byId.get(r.id);
              if (!srv) return r;
              return {
                ...r,
                neural: {
                  ...r.neural,
                  canonicalAnchor: srv.neural.canonicalAnchor,
                  architecturalAnchor: srv.neural.architecturalAnchor,
                  entryAnchors: srv.neural.entryAnchors,
                  variantAnchors: srv.neural.variantAnchors,
                },
              };
            }),
          };
        });
      }
      void refreshSummaries();
      showToast(toastMsg);
    },
    [history, refreshSummaries, showToast],
  );

  const handleSpendSummaryUpdate = useCallback(
    (summary: BootstrapResponse['spendSummary']) => {
      setBootstrap((prev) => (prev ? { ...prev, spendSummary: summary } : prev));
    },
    [],
  );

  const createProjectModal = newModalKind ? (() => {
    const matchedPreset = selectDefaultArtPreset(newGenre);
    return (
      <div
        className="modal-backdrop"
        onClick={() => {
          if (!creatingProjectRef.current) setNewModalKind(null);
        }}
      >
        <form
          ref={(el) => {
            activeModalDialogRef.current = el;
          }}
          className="modal-card"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-world-modal-title"
          onClick={(e) => e.stopPropagation()}
          onSubmit={(e) => void handleCreateSubmit(e)}
        >
          <h2 id="create-world-modal-title" className="modal-title">
            Create New Walkable {newModalKind === 'room' ? 'Room' : 'Town'} ($0 Offline)
          </h2>
          <div className="field-group">
            <label className="field-label" htmlFor="create-world-title-input">
              World Title
            </label>
            <input
              id="create-world-title-input"
              type="text"
              placeholder={
                newModalKind === 'room' ? 'e.g. Rainy Noir Office' : 'e.g. Redstone Outpost'
              }
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              disabled={creatingProject}
              autoFocus
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="create-world-genre-input">
              Genre / Aesthetic
            </label>
            <input
              id="create-world-genre-input"
              type="text"
              placeholder="e.g. sci-fi station, dark fantasy, frontier noir..."
              value={newGenre}
              onChange={(e) => setNewGenre(e.target.value)}
              disabled={creatingProject}
            />
            <div className="genre-chip-row" role="group" aria-label="Genre quick templates">
              {GENRE_QUICK_TEMPLATES.map((tpl) => {
                const isActive = newGenre.trim().toLowerCase() === tpl.genre;
                return (
                  <button
                    key={tpl.label}
                    type="button"
                    className={`sm filter-chip${isActive ? ' active' : ''}`}
                    aria-pressed={isActive}
                    disabled={creatingProject}
                    onClick={() => setNewGenre(tpl.genre)}
                  >
                    {tpl.label}
                  </button>
                );
              })}
            </div>
            <div className="preset-live-preview" aria-live="polite">
              <div className="art-preset-header">
                <span className="preset-live-label">
                  Auto-selected preset: <strong>{matchedPreset.name}</strong>
                </span>
                <span className="art-preset-badges">
                  {matchedPreset.badge && (
                    <span className="pill accent">{matchedPreset.badge}</span>
                  )}
                  <span className="pill">{matchedPreset.recommendedGrain}</span>
                </span>
              </div>
              {matchedPreset.swatchHex && (
                <div className="art-swatch-strip" aria-hidden="true">
                  {matchedPreset.swatchHex.map((hex, idx) => (
                    <span
                      key={`create-sw-${idx}`}
                      className="art-swatch-cell"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              )}
              <div className="art-preset-bestfor">
                <strong>Best for:</strong> {matchedPreset.bestFor}
              </div>
            </div>
          </div>
          <div className="modal-actions">
            <button
              type="button"
              disabled={creatingProject}
              onClick={() => setNewModalKind(null)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="primary"
              disabled={creatingProject}
              aria-busy={creatingProject}
            >
              {creatingProject
                ? 'Creating…'
                : `Create ${newModalKind === 'room' ? 'Room' : 'Town'}`}
            </button>
          </div>
        </form>
      </div>
    );
  })() : null;

  const toastBanner = toast ? (
    <div
      className={`toast${toast.tone === 'error' ? ' toast-error' : ''}`}
      role={toast.tone === 'error' ? 'alert' : 'status'}
      aria-live={toast.tone === 'error' ? 'assertive' : 'polite'}
    >
      {toast.tone === 'error' && (
        <span className="toast-badge" aria-hidden="true">
          ⚠
        </span>
      )}
      <div className="toast-message">
        {toast.tone === 'error' && <strong className="toast-prefix">Error: </strong>}
        {toast.message}
      </div>
      <button
        type="button"
        className="ghost sm toast-dismiss"
        aria-label="Dismiss notification"
        onClick={() => setToast(null)}
      >
        ✕
      </button>
    </div>
  ) : null;

  if (loadError) {
    return (
      <main style={{ padding: 32 }}>
        <h1>Charter Worlds Studio failed to connect to local server</h1>
        <p role="alert" style={{ color: 'var(--danger)' }}>
          {loadError}
        </p>
        <p style={{ color: 'var(--text-secondary)' }}>
          Start the local loopback server with <code>npm start</code> (or <code>npm run dev:server</code>).
        </p>
      </main>
    );
  }

  if (!project) {
    if (!bootstrapLoaded) {
      return (
        <main style={{ padding: 32, color: 'var(--text-secondary)' }} aria-live="polite">
          <h1 className="sr-only">Charter Worlds Studio</h1>
          Loading Charter Worlds Studio ($0 Offline Stub)…
        </main>
      );
    }

    return (
      <main className="empty-studio-shell">
        <div className="empty-studio-card" inert={newModalKind !== null}>
          <div className="empty-studio-brand">
            <span className="brand-mark" aria-hidden="true">
              C
            </span>
            <h1 className="empty-studio-title">Charter Worlds Studio</h1>
          </div>
          <p className="empty-studio-copy">
            Your workspace currently has no world projects. Create your first walkable town or
            single room offline at $0, or import an existing <code>world-forge</code> JSON or{' '}
            <code>.cwbundle.tgz</code> archive.
          </p>
          <input
            ref={wfFileInputRef}
            type="file"
            accept=".json,application/json"
            aria-label="Import world-forge JSON file"
            tabIndex={-1}
            style={{ display: 'none' }}
            onChange={(e) => {
              void handleImportWfFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <input
            ref={bundleFileInputRef}
            type="file"
            accept=".tgz,.gz,application/gzip"
            aria-label="Import portable .cwbundle.tgz archive"
            tabIndex={-1}
            style={{ display: 'none' }}
            onChange={(e) => {
              void handleImportBundleFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <div className="empty-studio-actions">
            <button
              type="button"
              className="primary"
              onClick={() => {
                setNewModalKind('town');
                setNewTitle('');
              }}
            >
              + New Town
            </button>
            <button
              type="button"
              onClick={() => {
                setNewModalKind('room');
                setNewTitle('');
              }}
            >
              + New Room
            </button>
            <button
              type="button"
              onClick={() => {
                setReimportIntoCurrent(false);
                wfFileInputRef.current?.click();
              }}
            >
              Import world-forge
            </button>
            <button type="button" onClick={() => bundleFileInputRef.current?.click()}>
              Import .cwbundle
            </button>
          </div>
        </div>
        {createProjectModal}
        {toastBanner}
      </main>
    );
  }

  const activeRoom =
    project.rooms.find((r) => r.id === selectedRoomId) ?? project.rooms[0]!;
  const rpgMatchesActiveRoom = Boolean(rpgState?.active && rpgState.locationId === activeRoom.id);
  const anyAppOrPaletteModalOpen = anyAppModalOpen || quickJumpOpen;
  const anyStudioModalOpen = anyAppOrPaletteModalOpen || stageModalOpen;

  return (
    <div className="studio-shell">
      <a className="skip-link" href="#studio-main-stage" inert={anyStudioModalOpen}>
        Skip to Walkable Stage
      </a>

      {/* Top Studio Header */}
      <header className="topbar" inert={anyStudioModalOpen}>
        <div className="topbar-left">
          <h1 className="brand">
            <span className="brand-mark" aria-hidden="true">
              C
            </span>
            <span>Charter Worlds</span>
          </h1>

          <select
            className="project-select"
            value={project.id}
            onChange={(e) => void openProjectById(e.target.value)}
            aria-label="Select World Project"
          >
            {summaries.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.roomCount} rooms)
              </option>
            ))}
          </select>

          <div className="topbar-group">
            <button
              type="button"
              className="sm"
              onClick={() => {
                setNewModalKind('town');
                setNewTitle('');
              }}
            >
              + New Town
            </button>
            <button
              type="button"
              className="sm"
              onClick={() => {
                setNewModalKind('room');
                setNewTitle('');
              }}
            >
              + New Room
            </button>

            <input
              ref={wfFileInputRef}
              type="file"
              accept=".json,application/json"
              aria-label="Import world-forge JSON file"
              tabIndex={-1}
              style={{ display: 'none' }}
              onChange={(e) => {
                void handleImportWfFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="sm"
              onClick={() => {
                setReimportIntoCurrent(false);
                wfFileInputRef.current?.click();
              }}
              title="Import a World Forge .wfproject.json bundle or WorldProject JSON as a new Charter World"
            >
              Import world-forge
            </button>
            {project.importedFrom?.format === 'world-forge' && (
              <button
                type="button"
                className="sm"
                onClick={() => {
                  setReimportIntoCurrent(true);
                  wfFileInputRef.current?.click();
                }}
                title="3-way re-import an updated .wfproject.json from the same source project (preserves Studio rooms, anchors & splats; prompts before dropping removed asset-bearing rooms)"
              >
                Re-import (Keep Anchors)
              </button>
            )}
          </div>
        </div>

        <div className="topbar-right">
          <div className="topbar-group">
            <input
              ref={bundleFileInputRef}
              type="file"
              accept=".tgz,.gz,application/gzip"
              aria-label="Import portable .cwbundle.tgz archive"
              tabIndex={-1}
              style={{ display: 'none' }}
              onChange={(e) => {
                void handleImportBundleFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="sm"
              onClick={() => bundleFileInputRef.current?.click()}
              title="Import a verified portable .cwbundle.tgz world archive"
            >
              Import .cwbundle
            </button>
            <button
              type="button"
              className="sm"
              onClick={(e) => {
                modalReturnFocusRef.current = e.currentTarget;
                setAuditSeverityFilter('all');
                setAuditModalOpen(true);
              }}
              title="Inspect per-room 3DGS splat readiness, staleness, 3D portal coverage, and commercial license audit"
            >
              Town Audit
            </button>
            <button
              type="button"
              className="sm"
              onClick={(e) => {
                modalReturnFocusRef.current = e.currentTarget;
                setBundleModalOpen(true);
              }}
              title="Export portable SHA-256 verified .cwbundle.tgz archive or standalone itch.io Web Player .zip"
            >
              Export .cwbundle
            </button>
            <button
              type="button"
              className="sm"
              onClick={() => downloadJsonFile(`${project.id}.charter.json`, project)}
              title="Download single durable .charter.json project file"
            >
              Export JSON
            </button>
            <button
              type="button"
              className="sm"
              disabled={exportingSplit}
              aria-busy={exportingSplit}
              onClick={() => void handleExportSplit()}
              title="Export signed Phase 2 @ai-rpg-engine/content-schema 4.5.0 pack + manifest.json + stage.neural.json"
            >
              {exportingSplit ? 'Exporting Split…' : 'Export Phase 2 Split'}
            </button>
            <button
              type="button"
              className="sm"
              disabled={!history.canUndo}
              onClick={handleUndo}
              aria-label={
                history.canUndo ? `Undo (${history.undoCount} available)` : 'Undo'
              }
              title={
                history.canUndo
                  ? `Undo last edit (Ctrl+Z · ${history.undoCount} step${history.undoCount === 1 ? '' : 's'})`
                  : 'Nothing to undo (Ctrl+Z)'
              }
            >
              ↶ Undo
            </button>
            <button
              type="button"
              className="sm"
              disabled={!history.canRedo}
              onClick={handleRedo}
              aria-label={
                history.canRedo ? `Redo (${history.redoCount} available)` : 'Redo'
              }
              title={
                history.canRedo
                  ? `Redo edit (Ctrl+Shift+Z / Ctrl+Y · ${history.redoCount} step${history.redoCount === 1 ? '' : 's'})`
                  : 'Nothing to redo (Ctrl+Shift+Z / Ctrl+Y)'
              }
            >
              ↷ Redo
            </button>
            <select
              id="studio-shortcut-mode-select"
              className="sm"
              aria-label="Single-key shortcuts mode"
              title="Configure single-key shortcuts (WCAG 2.1.4): Single-key, require Alt+Key, or Off"
              value={shortcutMode}
              onChange={(e) => setShortcutMode(e.target.value as SingleKeyShortcutMode)}
            >
              <option value="single">Keys: Single</option>
              <option value="alt">Keys: Alt+Key</option>
              <option value="off">Keys: Off</option>
            </select>
            <button
              type="button"
              className="sm"
              disabled={Boolean(rpgState?.active)}
              onClick={() => setQuickJumpOpen(true)}
              aria-label="Quick Jump (Ctrl+K)"
              title="Quick Jump to any room, tab, character, dialogue, item, quest, or command (Ctrl+K or /)"
            >
              Jump
            </button>
            <button
              type="button"
              className={dirty ? 'primary sm' : 'sm'}
              onClick={() => void handleSave()}
              disabled={!dirty || saving}
            >
              {saving ? 'Saving…' : dirty ? 'Save Changes (Ctrl+S)' : 'Saved'}
            </button>
          </div>

          <div className="topbar-group">
            <button
              type="button"
              className={`pill ${
                workerProbe?.online ? (workerProbe.busy ? 'sky' : 'emerald') : ''
              }`}
              style={{ cursor: 'pointer' }}
              onClick={(e) => {
                modalReturnFocusRef.current = e.currentTarget;
                setWorkerModalOpen(true);
              }}
              title="Inspect local open-source GPU worker status (ws://127.0.0.1:8090)"
            >
              <span className="dot" aria-hidden="true" />
              {workerProbe?.online
                ? workerProbe.busy
                  ? `Worker: Streaming (${workerProbe.worker?.modelId ?? 'GPU'})`
                  : `Worker: Ready (${workerProbe.worker?.modelId ?? 'GPU'})`
                : 'Worker: Offline'}
            </button>

            {bootstrap && (
              <span
                className="pill"
                title={`Verified Phase 0 ledger spend: $${bootstrap.spendSummary.cumulativeActualUsd.toFixed(2)} / $${bootstrap.spendSummary.maxCumulativeSpendUsd.toFixed(0)} · ${bootstrap.spendSummary.rpdToday}/${bootstrap.spendSummary.dailyRpdLimit} RPD`}
              >
                Ledger ${bootstrap.spendSummary.cumulativeActualUsd.toFixed(2)} / $
                {bootstrap.spendSummary.maxCumulativeSpendUsd.toFixed(0)}
                <span className="ledger-detail">
                  {' '}
                  · {bootstrap.spendSummary.rpdToday}/{bootstrap.spendSummary.dailyRpdLimit} RPD
                </span>
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Main 3-Pane Studio */}
      <div className="workspace-grid" inert={anyAppOrPaletteModalOpen}>
        <TownGraphPane
          project={project}
          selectedRoomId={activeRoom.id}
          inert={stageModalOpen}
          onSelectRoom={handleSelectRoomFromGraph}
          onChangeProject={handleChangeProject}
        />

        <WalkableStage
          project={project}
          room={activeRoom}
          fromRoomId={fromRoomId}
          csrfToken={bootstrap?.csrfToken ?? ''}
          defaultWorkerUrl={bootstrap?.defaultOpenSourceWorkerUrl ?? 'ws://127.0.0.1:8090'}
          genie4Configured={Boolean(bootstrap?.genie4Configured)}
          rpgState={rpgState}
          rpgBusy={rpgBusy}
          rpgError={rpgError}
          shortcutMode={shortcutMode}
          onStartRpg={handleStartRpg}
          onStopRpg={handleStopRpg}
          onSubmitRpgAction={handleSubmitRpgAction}
          onAdvanceRpg={handleAdvanceRpg}
          onSaveRpg={handleSaveRpg}
          onFetchRpgSave={handleFetchRpgSave}
          onLoadRpg={handleLoadRpg}
          onNavigateRoom={(targetId) => handleNavigateRoom(targetId)}
          onCaptureEntryPose={handleCaptureEntryPose}
          onRegisterSplatPoseReader={handleRegisterSplatPoseReader}
          onPinCanvasFrame={(dataUrl, slot) =>
            handleUploadAnchor(
              activeRoom.id,
              slot,
              dataUrl,
              slot === 'architectural',
              'pinned-walk-frame',
            )
          }
          onProjectFromServer={handleProjectFromServer}
          onSpendSummaryUpdate={handleSpendSummaryUpdate}
          onToast={showToast}
          onModalOpenChange={setStageModalOpen}
        />

        <RoomInspector
          project={project}
          room={activeRoom}
          serverDiagnostic={compiledRooms[activeRoom.id]}
          fromRoomId={fromRoomId}
          activeRoomVisualKey={rpgMatchesActiveRoom ? rpgState?.roomVisualKey : undefined}
          presentEntityIds={rpgMatchesActiveRoom ? rpgState?.presentEntityIds : undefined}
          auditFocusTarget={auditFocusTarget}
          onFocusAuditFinding={handleFocusAuditFinding}
          onChangeProject={handleChangeProject}
          onUploadAnchor={(roomId, slot, base64, archOnly) =>
            handleUploadAnchor(roomId, slot, base64, archOnly, 'manual-upload')
          }
          onDeleteAnchor={handleDeleteAnchor}
          onUploadSplat={handleUploadSplat}
          onDeleteSplat={handleDeleteSplat}
          onUploadOccupantSprite={handleUploadOccupantSprite}
          onUploadHotspotSprite={handleUploadHotspotSprite}
          onUploadNodeVoice={handleUploadDialogueNodeVoice}
          onImportPoses={handleImportPoses}
          getCurrentSplatPose={readCurrentSplatPose}
          inert={stageModalOpen}
        />
      </div>

      {/* Export Portable .cwbundle.tgz Modal */}
      {bundleModalOpen && (() => {
        const exportReachability = auditTownReachability(project);
        const exportBlockingFindings =
          bundlePreflightError?.findings ??
          exportReachability.findings.filter((f) => f.severity === 'error');
        return (
          <div className="modal-backdrop" onClick={() => setBundleModalOpen(false)}>
            <div
              ref={(el) => {
                activeModalDialogRef.current = el;
              }}
              className="modal-card"
              role="dialog"
              aria-modal="true"
              aria-labelledby="bundle-export-modal-title"
              onClick={(e) => e.stopPropagation()}
            >
              <h2 id="bundle-export-modal-title" className="modal-title">
                Export Portable World Bundle (.cwbundle.tgz)
              </h2>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>
                Packs <code>project.charter.json</code>, all room anchors, baked 3DGS splats, and a
                SHA-256 verified <code>bundle-manifest.json</code> into a standard{' '}
                <code>tar -xzf</code> archive or a self-contained static Web Player{' '}
                <code>.zip</code> (<code>index.html</code> at root for itch.io / GitHub Pages).
              </div>
              {(!exportReachability.solvable || bundlePreflightError) && (
                <div
                  className={`lint-item ${bundleAllowUnsolvable && !bundlePreflightError ? 'info' : 'error'}`}
                  role={bundlePreflightError ? 'alert' : 'status'}
                  data-testid="export-preflight-callout"
                  style={{ marginBottom: 10 }}
                >
                  <div>
                    <strong>
                      {bundlePreflightError?.code
                        ? `Preflight Gate (${bundlePreflightError.code})`
                        : `Reachability Preflight: ${exportBlockingFindings.length} blocking error(s)`}
                      :
                    </strong>{' '}
                    {bundlePreflightError?.message ??
                      'Fail-closed export refuses unsolvable worlds by default unless you fix the audit findings or enable Allow unsolvable draft below.'}
                  </div>
                  {exportBlockingFindings.length > 0 && (
                    <div style={{ marginTop: 4 }}>
                      {exportBlockingFindings.slice(0, 3).map((finding, idx) => (
                        <div key={`${finding.code}-${idx}`}>
                          <code>{finding.code}</code>: {finding.message}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, marginBottom: 8 }}>
                <input
                  type="checkbox"
                  autoFocus
                  checked={bundleCommercialOnly}
                  onChange={(e) => {
                    setBundleCommercialOnly(e.target.checked);
                    if (!e.target.checked) setBundleStripNc(false);
                  }}
                />
                Commercial-Only License Gate (reject non-commercial CC-BY-NC-SA-4.0 assets)
              </label>
              {bundleCommercialOnly && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, marginBottom: 10, paddingLeft: 18 }}>
                  <input
                    type="checkbox"
                    checked={bundleStripNc}
                    onChange={(e) => setBundleStripNc(e.target.checked)}
                  />
                  Strip non-commercial assets instead of failing (record in <code>omittedAssets[]</code>)
                </label>
              )}
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, marginBottom: 8 }}>
                <input
                  type="checkbox"
                  checked={bundleAllowUnsolvable}
                  onChange={(e) => {
                    setBundleAllowUnsolvable(e.target.checked);
                    setBundlePreflightError(null);
                  }}
                />
                Allow unsolvable draft (bypass 422 reachability preflight gate via <code>allowUnsolvable=1</code>)
              </label>
              <div
                style={{
                  marginTop: 10,
                  padding: 8,
                  borderRadius: 6,
                  border: '1px solid var(--border)',
                  background: 'rgba(255, 255, 255, 0.02)',
                  marginBottom: 10,
                }}
              >
                <label className="field-label" htmlFor="engine-export-target">
                  Game Engine Pack (SH0-Normalized Splat + Co-Registered .collision.glb)
                </label>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4 }}>
                  <select
                    id="engine-export-target"
                    value={engineExportTarget}
                    onChange={(e) => setEngineExportTarget(e.target.value as ClientEngineExportTarget)}
                    style={{ flex: 1 }}
                  >
                    <option value="godot">Godot 4 (.ply RDF + .collision.glb + post-import)</option>
                    <option value="unity">Unity 6 (.spz RUB + .collision.glb + Editor script)</option>
                    <option value="ue5">Unreal Engine 5 (.ply RDF + .collision.glb + Python)</option>
                    <option value="gltf">glTF 2.0 KHR_gaussian_splatting (.splat.glb + .collision.glb)</option>
                  </select>
                  <button
                    type="button"
                    className="sm"
                    disabled={bundleBusy}
                    onClick={() => void handleExportEngineZip()}
                  >
                    {bundleBusy ? 'Exporting…' : 'Export Engine Pack (.zip)'}
                  </button>
                </div>
              </div>
              <div className="modal-actions">
                <button type="button" onClick={() => setBundleModalOpen(false)}>
                  Cancel
                </button>
                {!exportReachability.solvable && (
                  <button
                    type="button"
                    onClick={() => {
                      setBundleModalOpen(false);
                      setAuditModalOpen(true);
                    }}
                  >
                    Review Town Audit…
                  </button>
                )}
                <button
                  type="button"
                  className="emerald"
                  disabled={bundleBusy}
                  onClick={() => void handleExportPlayerZip()}
                >
                  {bundleBusy ? 'Exporting…' : 'Export Web Player (.zip)'}
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={bundleBusy}
                  onClick={() => void handleExportBundle()}
                >
                  {bundleBusy ? 'Exporting…' : 'Download .cwbundle.tgz'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Town Readiness & License Audit Modal */}
      {auditModalOpen && (() => {
        const declaredAssets = enumerateDeclaredProjectAssets(project);
        const nonCommercialAssets = declaredAssets.filter((asset) => isNonCommercialAsset(asset));
        const projectLevelNcAssets = nonCommercialAssets.filter(
          (asset) => !asset.roomId && (!asset.roomIds || asset.roomIds.length === 0),
        );
        const rows = project.rooms.map((room) => {
          const splat = room.neural.bakedSplat;
          const anchor = room.neural.canonicalAnchor;
          const staleSplat = Boolean(
            splat &&
              splat.provenance.sourceAnchorSha256 &&
              anchor &&
              splat.provenance.sourceAnchorSha256 !== anchor.sha256,
          );
          const connectedCount = project.exits.filter(
            (e) => e.fromRoomId === room.id || (e.bidirectional && e.toRoomId === room.id),
          ).length;
          const placedPortals = Object.keys(splat?.portalAnchors ?? {}).length;
          const ncReasons: string[] = [];
          const seenReasonKeys = new Set<string>();
          for (const asset of nonCommercialAssets) {
            const belongsToRoom =
              asset.roomId === room.id || Boolean(asset.roomIds?.includes(room.id));
            if (!belongsToRoom) continue;
            const reason = `${asset.kind} (${asset.license})`;
            if (!seenReasonKeys.has(reason)) {
              seenReasonKeys.add(reason);
              ncReasons.push(reason);
            }
          }
          return {
            room,
            splat,
            anchor,
            staleSplat,
            connectedCount,
            placedPortals,
            ncReasons,
          };
        });
        const bakedCount = rows.filter((r) => Boolean(r.splat)).length;
        const totalPortals = rows.reduce((sum, r) => sum + r.placedPortals, 0);
        const totalHotspots = project.rooms.reduce(
          (sum, r) => sum + Object.keys(r.neural.bakedSplat?.hotspotAnchors ?? {}).length,
          0,
        );
        const totalCharacters = project.rooms.reduce(
          (sum, r) => sum + Object.keys(r.neural.bakedSplat?.occupantAnchors ?? {}).length,
          0,
        );
        const reachability = auditTownReachability(project);
        const reachabilityErrors = reachability.findings.filter((f) => f.severity === 'error');
        const reachabilityWarnings = reachability.findings.filter((f) => f.severity === 'warning');
        const reachabilityInfos = reachability.findings.filter((f) => f.severity === 'info');
        const visibleFindings =
          auditSeverityFilter === 'all'
            ? reachability.findings
            : reachability.findings.filter((f) => f.severity === auditSeverityFilter);

        return (
          <div className="modal-backdrop" onClick={() => setAuditModalOpen(false)}>
            <div
              ref={(el) => {
                activeModalDialogRef.current = el;
              }}
              className="modal-card wide"
              role="dialog"
              aria-modal="true"
              aria-labelledby="town-audit-modal-title"
              onClick={(e) => e.stopPropagation()}
            >
              <h2 id="town-audit-modal-title" className="modal-title">
                Town Readiness &amp; License Audit — {project.name}
              </h2>
              <div className="audit-summary-row">
                <span className="pill emerald">
                  {bakedCount}/{rows.length} Rooms Baked (3DGS)
                </span>
                <span className="pill sky">{totalPortals} 3D Doorway Portals</span>
                <span className="pill sky">{totalCharacters} 3D Characters</span>
                <span className="pill sky">{totalHotspots} 3D Hotspots</span>
                <span className={`pill ${reachability.solvable ? 'emerald' : 'warn'}`}>
                  {reachability.solvable
                    ? `Solvable (${reachability.reachableRoomIds.length}/${rows.length} reachable)`
                    : `${reachabilityErrors.length} Reachability Issue(s)`}
                </span>
                <span className={`pill ${nonCommercialAssets.length > 0 ? 'warn' : 'emerald'}`}>
                  {nonCommercialAssets.length > 0
                    ? `${nonCommercialAssets.length} Non-Commercial Asset(s)`
                    : 'Commercial-Safe (0 NC Assets)'}
                </span>
              </div>

              <div className="modal-body">
                <div
                  className="audit-scroll"
                  tabIndex={0}
                  role="region"
                  aria-label="Room readiness audit table"
                >
                  <table className="audit-table">
                    <thead>
                      <tr>
                        <th scope="col">Room</th>
                        <th scope="col">3DGS Splat</th>
                        <th scope="col">3D Portals</th>
                        <th scope="col">License</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map(({ room, splat, anchor, staleSplat, connectedCount, placedPortals, ncReasons }) => {
                        const splatCellLabel = splat
                          ? staleSplat
                            ? `Stale .${splat.format} (Anchor changed)`
                            : `Baked .${splat.format} (${(splat.byteLength / 1024).toFixed(0)} KB)`
                          : anchor
                            ? '2D Anchor Only'
                            : 'Text Prompt Only';
                        const portalsCellLabel = `${placedPortals} / ${connectedCount}`;
                        return (
                        <tr key={room.id}>
                          <td>
                            <button
                              type="button"
                              className="audit-room-link"
                              onClick={() => {
                                setSelectedRoomId(room.id);
                                setFromRoomId(undefined);
                                skipModalRestoreRef.current = true;
                                setAuditModalOpen(false);
                              }}
                            >
                              {room.name}
                            </button>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="audit-cell-btn"
                              aria-label={`${splatCellLabel} — Open Anchors tab for ${room.name}`}
                              onClick={() => handleJumpToRoomAnchors(room.id)}
                            >
                              {splat ? (
                                <span className={`pill ${staleSplat ? 'warn' : 'emerald'}`}>
                                  {splatCellLabel}
                                </span>
                              ) : (
                                <span className="pill">{splatCellLabel}</span>
                              )}
                            </button>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="audit-cell-btn"
                              aria-label={`${portalsCellLabel} 3D Portals — Open Anchors tab for ${room.name}`}
                              onClick={() => handleJumpToRoomAnchors(room.id)}
                            >
                              <span className="audit-mono">
                                {portalsCellLabel}
                              </span>
                            </button>
                          </td>
                          <td>
                            {ncReasons.length > 0 ? (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                                {ncReasons.map((reason) => (
                                  <span key={reason} className="pill warn">
                                    NC — {reason}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="pill emerald">Commercial OK</span>
                            )}
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {projectLevelNcAssets.length > 0 && (
                  <div style={{ marginTop: 8 }}>
                    <div className="field-label">
                      Project-Level Non-Commercial Assets ({projectLevelNcAssets.length})
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {projectLevelNcAssets.map((asset) => (
                        <span key={asset.path} className="pill warn">
                          {asset.kind}: {asset.path} ({asset.license})
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {reachability.findings.length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <div className="audit-findings-header">
                      <div
                        className="field-label"
                        style={{ marginBottom: 0 }}
                        role="status"
                        aria-live="polite"
                        aria-atomic="true"
                      >
                        Reachability, Encounter &amp; Equipment Audit ({visibleFindings.length}/
                        {reachability.findings.length})
                      </div>
                      <div
                        className="audit-filter-row"
                        role="group"
                        aria-label="Filter audit findings by severity"
                      >
                        {(
                          [
                            ['all', `All (${reachability.findings.length})`],
                            ['error', `Errors (${reachabilityErrors.length})`],
                            ['warning', `Warnings (${reachabilityWarnings.length})`],
                            ['info', `Info (${reachabilityInfos.length})`],
                          ] as const
                        ).map(([sevKey, sevLabel]) => (
                          <button
                            key={sevKey}
                            type="button"
                            className={`sm filter-chip${auditSeverityFilter === sevKey ? ' active' : ''}`}
                            aria-pressed={auditSeverityFilter === sevKey}
                            onClick={() => setAuditSeverityFilter(sevKey)}
                          >
                            {sevLabel}
                          </button>
                        ))}
                      </div>
                    </div>
                    {visibleFindings.length === 0 ? (
                      <div className="lint-item info" role="status" aria-live="polite">
                        No {auditSeverityFilter} findings in this project.
                      </div>
                    ) : (
                      visibleFindings.map((finding, idx) => {
                        const navTarget = resolveAuditFindingFocusTarget(project, finding, idx + 1);
                        const auditFinding = finding as TownAuditFinding & {
                          title?: string;
                          remediation?: string;
                        };
                        const severityClass =
                          finding.severity === 'error'
                            ? 'error'
                            : finding.severity === 'warning'
                              ? 'warning'
                              : 'info';
                        return (
                          <div
                            key={`${finding.code}-${idx}`}
                            className={`lint-item lint-item-row ${severityClass}`}
                          >
                            <div className="lint-item-content">
                              <div>
                                <strong>
                                  {auditFinding.title
                                    ? `${auditFinding.title} (${finding.code})`
                                    : finding.code}
                                  :
                                </strong>{' '}
                                {finding.message}
                              </div>
                              {auditFinding.remediation && (
                                <div className="lint-item-remediation">
                                  {auditFinding.remediation}
                                </div>
                              )}
                            </div>
                            {navTarget && (
                              <button
                                type="button"
                                className="sm lint-item-focus-btn"
                                aria-label={`${navTarget.buttonLabel} (${finding.code})`}
                                onClick={() => handleFocusAuditFinding(finding)}
                              >
                                {navTarget.buttonLabel} →
                              </button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  className="emerald"
                  onClick={() => {
                    setAuditModalOpen(false);
                    setBundleModalOpen(true);
                  }}
                >
                  Open Export Dialog…
                </button>
                <button type="button" autoFocus onClick={() => setAuditModalOpen(false)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Local Open-Source GPU Worker Probe Modal */}
      {workerModalOpen && (
        <div className="modal-backdrop" onClick={() => setWorkerModalOpen(false)}>
          <div
            ref={(el) => {
              activeModalDialogRef.current = el;
            }}
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="worker-probe-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="worker-probe-modal-title" className="modal-title">
              Open-Source World-Model Worker Probe
            </h2>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
              <span
                className={`pill ${
                  workerProbe?.online ? (workerProbe.busy ? 'sky' : 'emerald') : 'warn'
                }`}
              >
                <span className="dot" aria-hidden="true" />
                {workerProbe?.online
                  ? workerProbe.busy
                    ? 'Online (Active Stream)'
                    : 'Online & Idle'
                  : 'Offline'}
              </span>
              <span className="pill">
                {workerProbe?.workerUrl ?? bootstrap?.defaultOpenSourceWorkerUrl ?? 'ws://127.0.0.1:8090'}
              </span>
              {workerProbe?.worker && (
                <>
                  <span className="pill sky">{workerProbe.worker.modelId}</span>
                  <span className="pill">
                    {workerProbe.worker.nativeWidth}×{workerProbe.worker.nativeHeight} @{' '}
                    {workerProbe.worker.targetFps}fps
                  </span>
                  <span className="pill">{workerProbe.worker.gpuName}</span>
                </>
              )}
            </div>
            <div className="field-group">
              <div className="field-label">Local Launch Command (Zero-CUDA Probe Safe)</div>
              <div
                className="mono-box"
                tabIndex={0}
                role="region"
                aria-label="Local open-source worker launch command"
                style={{ maxHeight: 90 }}
              >
                {workerProbe?.launchCommand ??
                  'python bench/colab/ws_worker.py --backend zing-0.5 --host 127.0.0.1 --port 8090'}
              </div>
            </div>
            {workerProbe?.error && !workerProbe.online && (
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 8 }}>
                Last probe note: {workerProbe.error}
              </div>
            )}
            <div className="modal-actions">
              <button
                type="button"
                onClick={() => {
                  const cmd =
                    workerProbe?.launchCommand ??
                    'python bench/colab/ws_worker.py --backend zing-0.5 --host 127.0.0.1 --port 8090';
                  void navigator.clipboard?.writeText(cmd).then(() => {
                    showToast('Copied ws_worker.py launch command.');
                  });
                }}
              >
                Copy Launch Cmd
              </button>
              <button
                type="button"
                className="emerald"
                disabled={probingWorker}
                onClick={() => void refreshWorkerProbe()}
              >
                {probingWorker ? 'Probing…' : 'Re-probe :8090'}
              </button>
              <button type="button" autoFocus onClick={() => setWorkerModalOpen(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick-Jump Command Palette (Ctrl+K / Cmd+K and /) */}
      <QuickJumpPalette
        open={quickJumpOpen}
        project={project}
        selectedRoomId={activeRoom.id}
        dirty={dirty}
        onClose={() => setQuickJumpOpen(false)}
        onSelectRoom={handleSelectRoomFromGraph}
        onFocusTarget={handleQuickJumpFocusTarget}
        onRunCommand={handleQuickJumpCommand}
      />

      {/* Create New Room / Town Modal */}
      {createProjectModal}

      {toastBanner}
    </div>
  );
};
