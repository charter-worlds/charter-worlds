// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/inspector/PromptWorldTab.tsx
// Room Inspector Tabs 4 & 5: Live Compiled Prompt & Linter + World Metadata, Presets, Districts & Buildings.

import React from 'react';
import { ART_STYLE_PRESETS } from '../../../shared/art-presets.js';
import type { compileRoomSeed, lintWorldSeed } from '../../../shared/prompt-compiler.js';
import {
  DEFAULT_NEGATIVE_PROMPT_HINTS,
  WEBRTC_SCTP_MAX_BYTES,
  slugifyId,
  type RoomNode,
  type WalkWorldProject,
} from '../../../shared/schema.js';

export interface LivePromptPreview {
  seed: ReturnType<typeof compileRoomSeed>;
  lint: ReturnType<typeof lintWorldSeed>;
  textOnlyWireBytes: number;
  estTotalWireBytes: number;
}

export interface PromptTabProps {
  room: RoomNode;
  livePreview: LivePromptPreview;
  errorCount: number;
  warnCount: number;
  previewArchOnly: boolean;
  onChangePreviewArchOnly(next: boolean): void;
  onUpdateRoom(updater: (r: RoomNode) => RoomNode): void;
}

export const PromptTab: React.FC<PromptTabProps> = ({
  room,
  livePreview,
  errorCount,
  warnCount,
  previewArchOnly,
  onChangePreviewArchOnly,
  onUpdateRoom,
}) => (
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
        onChange={(e) => onChangePreviewArchOnly(e.target.checked)}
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
              onUpdateRoom((r) => ({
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
          onUpdateRoom((r) => ({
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
          onUpdateRoom((r) => ({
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
);

export interface WorldTabProps {
  project: WalkWorldProject;
  onChangeProject(next: WalkWorldProject): void;
}

export const WorldTab: React.FC<WorldTabProps> = ({ project, onChangeProject }) => (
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
      <div className="art-preset-list">
        {ART_STYLE_PRESETS.map((preset) => {
          const selected = project.artPresetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              aria-pressed={selected}
              className={`art-preset-card${selected ? ' active' : ''}`}
              onClick={() =>
                onChangeProject({
                  ...project,
                  artPresetId: preset.id,
                  artDirectionPrompt: preset.artDirectionPrompt,
                  tones: [...preset.tones],
                })
              }
            >
              <div className="art-preset-header">
                <span className="art-preset-name">
                  {selected ? '✓ ' : ''}
                  {preset.name}
                </span>
                <span className="art-preset-badges">
                  {preset.badge && (
                    <span className={`pill ${selected ? 'accent' : 'sky'}`}>{preset.badge}</span>
                  )}
                  <span className="pill">{preset.recommendedGrain}</span>
                </span>
              </div>
              {preset.swatchHex && (
                <div className="art-swatch-strip" aria-hidden="true">
                  {preset.swatchHex.map((hex, idx) => (
                    <span
                      key={`${preset.id}-sw-${idx}`}
                      className="art-swatch-cell"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              )}
              <div className="art-preset-tagline">{preset.tagline}</div>
              <div className="art-preset-bestfor">
                <strong>Best for:</strong> {preset.bestFor}
              </div>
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
          <span>{project.importedFrom.format} Provenance</span>
          <span className="pill sky">
            v
            {project.importedFrom.format === 'canon-bundle'
              ? project.importedFrom.contractVersion
              : project.importedFrom.worldForgeVersion}
          </span>
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
          {project.importedFrom.format === 'canon-bundle' ? (
            <>
              Repo: <code>{project.importedFrom.worldRepo}</code> · ref{' '}
              <code>{project.importedFrom.canonRef}</code>
            </>
          ) : (
            <>
              Source: <code>{project.importedFrom.sourceProjectId}</code>
            </>
          )}
          {project.importedFrom.sourceHash && (
            <>
              {' '}
              · hash <code>{project.importedFrom.sourceHash}</code>
            </>
          )}
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 5 }}>
          {project.importedFrom.format === 'canon-bundle'
            ? `Dropped: ${project.importedFrom.fidelity.dropped.join(', ') || 'none'}`
            : `Dropped 2D layers: ${project.importedFrom.fidelity.dropped.join(', ') || 'none'}`}
        </div>
      </div>
    )}
  </>
);
