// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/inspector/SpaceTab.tsx
// Room Inspector Tab 1: Space geometry, lighting, weather, and physical Foley audio cues.

import React, { useState } from 'react';
import type { RoomNode, WalkWorldProject } from '../../../shared/schema.js';

export interface SpaceTabProps {
  project: WalkWorldProject;
  room: RoomNode;
  onUpdateRoom(updater: (r: RoomNode) => RoomNode): void;
}

export const SpaceTab: React.FC<SpaceTabProps> = ({ project, room, onUpdateRoom }) => {
  const [newFoleyCue, setNewFoleyCue] = useState('');

  return (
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
            onChange={(e) => onUpdateRoom((r) => ({ ...r, name: e.target.value }))}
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
              onUpdateRoom((r) => ({ ...r, scaleKind: e.target.value as RoomNode['scaleKind'] }))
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
              onUpdateRoom((r) => ({ ...r, districtId: e.target.value || undefined }))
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
              onUpdateRoom((r) => ({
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

      <div className="field-row">
        <div className="field-group">
          <label className="field-label" htmlFor="room-grid-x-input">
            Graph Grid X
          </label>
          <input
            id="room-grid-x-input"
            type="number"
            step={1}
            value={room.graphRect.gridX}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) {
                onUpdateRoom((r) => ({
                  ...r,
                  graphRect: { ...r.graphRect, gridX: Math.round(n) },
                }));
              }
            }}
          />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="room-grid-y-input">
            Graph Grid Y
          </label>
          <input
            id="room-grid-y-input"
            type="number"
            step={1}
            value={room.graphRect.gridY}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) {
                onUpdateRoom((r) => ({
                  ...r,
                  graphRect: { ...r.graphRect, gridY: Math.round(n) },
                }));
              }
            }}
          />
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
          onChange={(e) => onUpdateRoom((r) => ({ ...r, povOpeningClause: e.target.value }))}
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
            onUpdateRoom((r) => ({ ...r, architectureAndMaterials: e.target.value }))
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
            onUpdateRoom((r) => ({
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
            onUpdateRoom((r) => ({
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
                onUpdateRoom((r) => ({ ...r, ambient: { ...r.ambient, foleyAudioCues: next } }));
              }}
            />
            <button
              type="button"
              className="ghost sm"
              aria-label={`Remove Foley audio cue ${idx + 1}`}
              disabled={room.ambient.foleyAudioCues.length <= 1}
              onClick={() =>
                onUpdateRoom((r) => ({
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
              onUpdateRoom((r) => ({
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
  );
};
