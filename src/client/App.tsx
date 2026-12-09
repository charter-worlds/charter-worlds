// src/client/App.tsx
// Root Charter Worlds — Phase 1A ($0 Offline Walkable Room & Town Studio).

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { WalkWorldProject } from '../shared/schema.js';
import {
  createProject,
  deleteRoomAnchor,
  fetchBootstrap,
  fetchPhase2SplitExport,
  importWorldForgeProject,
  listProjects,
  loadProject,
  saveProject,
  uploadRoomAnchor,
  type BootstrapResponse,
  type ProjectSummary,
  type RoomCompiledDiagnostic,
} from './api.js';
import { RoomInspector } from './components/RoomInspector.js';
import { TownGraphPane } from './components/TownGraphPane.js';
import { WalkableStage } from './components/WalkableStage.js';

function downloadJsonFile(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const App: React.FC = () => {
  const [bootstrap, setBootstrap] = useState<BootstrapResponse | null>(null);
  const [summaries, setSummaries] = useState<ProjectSummary[]>([]);
  const [project, setProject] = useState<WalkWorldProject | null>(null);
  const [compiledRooms, setCompiledRooms] = useState<Record<string, RoomCompiledDiagnostic>>({});
  const [selectedRoomId, setSelectedRoomId] = useState<string>('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Create New Project modal
  const [newModalKind, setNewModalKind] = useState<'room' | 'town' | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newGenre, setNewGenre] = useState('low-fantasy frontier');
  const [reimportIntoCurrent, setReimportIntoCurrent] = useState(false);
  const wfFileInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const refreshSummaries = useCallback(async () => {
    const list = await listProjects();
    setSummaries(list);
    return list;
  }, []);

  const openProjectById = useCallback(async (id: string) => {
    const bundle = await loadProject(id);
    setProject(bundle.project);
    setCompiledRooms(bundle.compiledRooms);
    setSelectedRoomId(bundle.project.startingRoomId);
    setDirty(false);
  }, []);

  // Initial bootstrap
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const boot = await fetchBootstrap();
        if (!active) return;
        setBootstrap(boot);
        const list = await listProjects();
        if (!active) return;
        setSummaries(list);
        if (list[0]) {
          // Prefer chapel-threshold if present (has live Phase 0 nave anchor!), otherwise newest
          const preferred = list.find((p) => p.id === 'chapel-threshold') ?? list[0];
          await openProjectById(preferred.id);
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
  }, [openProjectById]);

  const handleSave = useCallback(async () => {
    if (!project || saving) return;
    setSaving(true);
    try {
      const res = await saveProject(project);
      setProject(res.project);
      setCompiledRooms(res.compiledRooms);
      setDirty(false);
      await refreshSummaries();
      showToast(`Saved "${res.project.name}" to local workspace.`);
    } catch (err) {
      showToast(`Save failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  }, [project, refreshSummaries, saving, showToast]);

  // Ctrl+S / Cmd+S shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave]);

  const handleChangeProject = useCallback((next: WalkWorldProject) => {
    setProject(next);
    setDirty(true);
  }, []);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newModalKind) return;
    try {
      const res = await createProject({
        kind: newModalKind,
        name: newTitle.trim() || (newModalKind === 'room' ? 'Untitled Room' : 'New Town'),
        genre: newGenre.trim() || 'atmospheric fiction',
      });
      setProject(res.project);
      setCompiledRooms(res.compiledRooms);
      setSelectedRoomId(res.project.startingRoomId);
      setDirty(false);
      setNewModalKind(null);
      setNewTitle('');
      await refreshSummaries();
      showToast(`Created ${newModalKind}: "${res.project.name}"`);
    } catch (err) {
      showToast(`Create failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleImportWfFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const wfJson = JSON.parse(text);
      const targetProjectId = reimportIntoCurrent && project ? project.id : undefined;
      const res = await importWorldForgeProject({ wfJson, targetProjectId });
      setProject(res.project);
      setCompiledRooms(res.compiledRooms);
      if (!res.project.rooms.some((r) => r.id === selectedRoomId)) {
        setSelectedRoomId(res.project.startingRoomId);
      }
      setDirty(false);
      await refreshSummaries();
      const preserveNote =
        targetProjectId && (res.preservedAnchors > 0 || res.preservedOverrides > 0)
          ? ` (preserved ${res.preservedAnchors} anchored rooms, ${res.preservedOverrides} locked prompts)`
          : '';
      showToast(
        `Imported "${res.project.name}" (${res.project.rooms.length} rooms, dropped ${res.report.dropped.length} 2D layers)${preserveNote}.`,
      );
    } catch (err) {
      showToast(`world-forge import failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleUploadAnchor = async (
    roomId: string,
    slot: 'canonical' | 'architectural',
    base64Data: string,
    architecturalOnly: boolean,
    provenanceKind: 'manual-upload' | 'pinned-walk-frame' = 'manual-upload',
  ) => {
    if (!project) return;
    // Save any pending room edits first so upload persists against current room list
    if (dirty) {
      await saveProject(project);
      setDirty(false);
    }
    const res = await uploadRoomAnchor({
      projectId: project.id,
      roomId,
      slot,
      base64Data,
      architecturalOnly,
      provenanceKind,
      providerId: provenanceKind === 'pinned-walk-frame' ? 'stub' : undefined,
    });
    setProject(res.project);
    setCompiledRooms(res.compiledRooms);
    await refreshSummaries();
    showToast(
      `Pinned ${slot} anchor (${res.anchorRef.byteLength.toLocaleString()} B · Q${res.qualityUsed} · 1280×720 JPEG).`,
    );
  };

  const handleDeleteAnchor = async (roomId: string, slot: 'canonical' | 'architectural') => {
    if (!project) return;
    const res = await deleteRoomAnchor({ projectId: project.id, roomId, slot });
    setProject(res.project);
    setCompiledRooms(res.compiledRooms);
    await refreshSummaries();
    showToast(`Removed ${slot} anchor from ${roomId}.`);
  };

  const handleExportSplit = async () => {
    if (!project) return;
    if (dirty) await handleSave();
    const split = await fetchPhase2SplitExport(project.id);
    downloadJsonFile(`${project.id}.content-pack.json`, split.contentPack);
    downloadJsonFile(`${project.id}.stage.neural.json`, split.stageManifest);
    showToast(`Exported Phase 2 split (${project.id}.content-pack.json + stage.neural.json).`);
  };

  const handleProjectFromServer = useCallback(
    (updated: WalkWorldProject, toastMsg: string) => {
      setProject(updated);
      setDirty(false);
      void refreshSummaries();
      showToast(toastMsg);
    },
    [refreshSummaries, showToast],
  );

  const handleSpendSummaryUpdate = useCallback(
    (summary: BootstrapResponse['spendSummary']) => {
      setBootstrap((prev) => (prev ? { ...prev, spendSummary: summary } : prev));
    },
    [],
  );

  if (loadError) {
    return (
      <div style={{ padding: 32 }}>
        <h2>Charter Worlds Studio failed to connect to local server</h2>
        <p style={{ color: 'var(--danger)' }}>{loadError}</p>
        <p style={{ color: 'var(--text-secondary)' }}>
          Start the local loopback server with <code>npm start</code> (or <code>npm run dev:server</code>).
        </p>
      </div>
    );
  }

  if (!project) {
    return (
      <div style={{ padding: 32, color: 'var(--text-secondary)' }}>
        Loading Charter Worlds Studio ($0 Offline Stub)…
      </div>
    );
  }

  const activeRoom =
    project.rooms.find((r) => r.id === selectedRoomId) ?? project.rooms[0]!;

  return (
    <div className="studio-shell">
      {/* Top Studio Header */}
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand">
            <span className="brand-mark">C</span>
            <span>Charter Worlds</span>
          </div>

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

          <button
            className="sm"
            onClick={() => {
              setNewModalKind('town');
              setNewTitle('');
            }}
          >
            + New Town
          </button>
          <button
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
            style={{ display: 'none' }}
            onChange={(e) => {
              void handleImportWfFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button
            className="sm"
            onClick={() => {
              setReimportIntoCurrent(false);
              wfFileInputRef.current?.click();
            }}
            title="Import a world-forge@5.2.0 .wfproject.json as a new Charter World"
          >
            Import world-forge
          </button>
          {project.importedFrom?.format === 'world-forge' && (
            <button
              className="sm"
              onClick={() => {
                setReimportIntoCurrent(true);
                wfFileInputRef.current?.click();
              }}
              title="Re-import updated world-forge JSON while preserving pinned anchors & locked prompts"
            >
              Re-import (Keep Anchors)
            </button>
          )}
        </div>

        <div className="topbar-right">
          <button
            className="sm"
            onClick={() => downloadJsonFile(`${project.id}.charter.json`, project)}
            title="Download single durable .charter.json project file"
          >
            Export JSON
          </button>
          <button
            className="sm"
            onClick={() => void handleExportSplit()}
            title="Export Phase 2 deterministic @ai-rpg-engine/content-schema pack + stage.neural.json"
          >
            Export Phase 2 Split
          </button>
          <button
            className={dirty ? 'primary sm' : 'sm'}
            onClick={() => void handleSave()}
            disabled={!dirty || saving}
          >
            {saving ? 'Saving…' : dirty ? 'Save Changes (Ctrl+S)' : 'Saved'}
          </button>

          <span className="pill emerald" title="Phase 1A runs 100% offline on StubWorldModelAdapter">
            <span className="dot" /> STUB · $0.00/s
          </span>
          {bootstrap && (
            <span
              className="pill"
              title="Verified Phase 0 ledger spend (read-only in Phase 1A)"
            >
              Ledger ${bootstrap.spendSummary.cumulativeActualUsd.toFixed(2)} / $
              {bootstrap.spendSummary.maxCumulativeSpendUsd.toFixed(0)} ·{' '}
              {bootstrap.spendSummary.rpdToday}/{bootstrap.spendSummary.dailyRpdLimit} RPD
            </span>
          )}
        </div>
      </header>

      {/* Main 3-Pane Studio */}
      <main className="workspace-grid">
        <TownGraphPane
          project={project}
          selectedRoomId={activeRoom.id}
          onSelectRoom={setSelectedRoomId}
          onChangeProject={handleChangeProject}
        />

        <WalkableStage
          project={project}
          room={activeRoom}
          csrfToken={bootstrap?.csrfToken ?? ''}
          defaultWorkerUrl={bootstrap?.defaultOpenSourceWorkerUrl ?? 'ws://127.0.0.1:8090'}
          genie4Configured={Boolean(bootstrap?.genie4Configured)}
          onNavigateRoom={(targetId) => setSelectedRoomId(targetId)}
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
        />

        <RoomInspector
          project={project}
          room={activeRoom}
          serverDiagnostic={compiledRooms[activeRoom.id]}
          onChangeProject={handleChangeProject}
          onUploadAnchor={(roomId, slot, base64, archOnly) =>
            handleUploadAnchor(roomId, slot, base64, archOnly, 'manual-upload')
          }
          onDeleteAnchor={handleDeleteAnchor}
        />
      </main>

      {/* Create New Room / Town Modal */}
      {newModalKind && (
        <div className="modal-backdrop" onClick={() => setNewModalKind(null)}>
          <form
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleCreateSubmit(e)}
          >
            <h3 className="modal-title">
              Create New Walkable {newModalKind === 'room' ? 'Room' : 'Town'} ($0 Offline)
            </h3>
            <div className="field-group">
              <div className="field-label">World Title</div>
              <input
                type="text"
                placeholder={newModalKind === 'room' ? 'e.g. Rainy Noir Office' : 'e.g. Redstone Outpost'}
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                autoFocus
              />
            </div>
            <div className="field-group">
              <div className="field-label">Genre / Aesthetic</div>
              <input
                type="text"
                placeholder="e.g. sci-fi station, dark fantasy, frontier noir..."
                value={newGenre}
                onChange={(e) => setNewGenre(e.target.value)}
              />
            </div>
            <div className="modal-actions">
              <button type="button" onClick={() => setNewModalKind(null)}>
                Cancel
              </button>
              <button type="submit" className="primary">
                Create {newModalKind === 'room' ? 'Room' : 'Town'}
              </button>
            </div>
          </form>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};
