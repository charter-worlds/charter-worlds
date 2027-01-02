// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/components/TownGraphPane.tsx
// Left Pane: Interactive 2D schematic Room / Building / Exit graph + quick add drawers.

import React, { useMemo, useRef, useState } from 'react';
import {
  DEFAULT_NEGATIVE_PROMPT_HINTS,
  slugifyId,
  type BuildingSpec,
  type ExitEdge,
  type RoomNode,
  type WalkWorldProject,
} from '../../shared/schema.js';

interface TownGraphPaneProps {
  project: WalkWorldProject;
  selectedRoomId: string;
  inert?: boolean;
  onSelectRoom(roomId: string): void;
  onChangeProject(next: WalkWorldProject): void;
}

const EXIT_KINDS: ExitEdge['kind'][] = [
  'door',
  'archway',
  'stairs',
  'street',
  'gate',
  'ladder',
  'secret',
];

const SCALE_KINDS: RoomNode['scaleKind'][] = [
  'interior-room',
  'street',
  'courtyard',
  'corridor',
  'clearing',
];

export const TownGraphPane: React.FC<TownGraphPaneProps> = ({
  project,
  selectedRoomId,
  inert,
  onSelectRoom,
  onChangeProject,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [addPanel, setAddPanel] = useState<'none' | 'room' | 'exit' | 'building'>('none');
  const [roomSearchQuery, setRoomSearchQuery] = useState('');
  const [roomFilter, setRoomFilter] = useState<'all' | 'unbaked' | 'no-anchor' | 'district'>('all');
  const [selectedDistrictFilterId, setSelectedDistrictFilterId] = useState<string>('');

  // Add Room form state
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomKind, setNewRoomKind] = useState<RoomNode['scaleKind']>('interior-room');

  // Add Exit form state
  const [exitToRoomId, setExitToRoomId] = useState('');
  const [exitKind, setExitKind] = useState<ExitEdge['kind']>('door');
  const [exitLabel, setExitLabel] = useState('');
  const [exitBidi, setExitBidi] = useState(true);

  // Add Building form state
  const [bldgName, setBldgName] = useState('');
  const [bldgExteriorId, setBldgExteriorId] = useState(selectedRoomId);
  const [bldgInteriorId, setBldgInteriorId] = useState('');

  // Compute auto-fitted SVG coordinate bounds from room graphRects
  const bounds = useMemo(() => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const r of project.rooms) {
      minX = Math.min(minX, r.graphRect.gridX);
      minY = Math.min(minY, r.graphRect.gridY);
      maxX = Math.max(maxX, r.graphRect.gridX + r.graphRect.gridWidth);
      maxY = Math.max(maxY, r.graphRect.gridY + r.graphRect.gridHeight);
    }
    if (!Number.isFinite(minX)) {
      return { minX: 0, minY: 0, spanX: 40, spanY: 40 };
    }
    const pad = 6;
    return {
      minX: minX - pad,
      minY: minY - pad,
      spanX: Math.max(24, maxX - minX + pad * 2),
      spanY: Math.max(24, maxY - minY + pad * 2),
    };
  }, [project.rooms]);

  const toSvg = (gx: number, gy: number) => ({
    x: ((gx - bounds.minX) / bounds.spanX) * 260 + 12,
    y: ((gy - bounds.minY) / bounds.spanY) * 238 + 14,
  });

  const roomCenters = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    for (const r of project.rooms) {
      map.set(
        r.id,
        toSvg(
          r.graphRect.gridX + r.graphRect.gridWidth / 2,
          r.graphRect.gridY + r.graphRect.gridHeight / 2,
        ),
      );
    }
    return map;
  }, [project.rooms, bounds]);

  const effectiveDistrictFilterId = useMemo(() => {
    if (
      selectedDistrictFilterId &&
      project.districts.some((d) => d.id === selectedDistrictFilterId)
    ) {
      return selectedDistrictFilterId;
    }
    const activeDistrict = project.rooms.find((r) => r.id === selectedRoomId)?.districtId;
    if (activeDistrict && project.districts.some((d) => d.id === activeDistrict)) {
      return activeDistrict;
    }
    return project.districts[0]?.id ?? '';
  }, [project.districts, project.rooms, selectedDistrictFilterId, selectedRoomId]);

  const filteredRooms = useMemo(() => {
    const q = roomSearchQuery.trim().toLowerCase();
    return project.rooms.filter((room) => {
      if (roomFilter === 'unbaked' && room.neural.bakedSplat) return false;
      if (roomFilter === 'no-anchor' && room.neural.canonicalAnchor) return false;
      if (roomFilter === 'district') {
        if (effectiveDistrictFilterId) {
          if (room.districtId !== effectiveDistrictFilterId) return false;
        } else if (!room.districtId) {
          return false;
        }
      }
      if (!q) return true;
      return (
        room.name.toLowerCase().includes(q) ||
        room.id.toLowerCase().includes(q) ||
        room.scaleKind.toLowerCase().includes(q)
      );
    });
  }, [effectiveDistrictFilterId, project.rooms, roomFilter, roomSearchQuery]);

  const matchingRoomIds = useMemo(
    () => new Set(filteredRooms.map((r) => r.id)),
    [filteredRooms],
  );
  const hasActiveRoomFilter = Boolean(roomSearchQuery.trim()) || roomFilter !== 'all';

  const nudgeRoomGrid = (roomId: string, dx: number, dy: number) => {
    onChangeProject({
      ...project,
      rooms: project.rooms.map((r) =>
        r.id === roomId
          ? {
              ...r,
              graphRect: {
                ...r.graphRect,
                gridX: r.graphRect.gridX + dx,
                gridY: r.graphRect.gridY + dy,
              },
            }
          : r,
      ),
    });
  };

  const handlePointerMove = (ev: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingId || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const px = ((ev.clientX - rect.left) / rect.width) * 284;
    const py = ((ev.clientY - rect.top) / rect.height) * 266;
    const gx = bounds.minX + ((px - 12) / 260) * bounds.spanX;
    const gy = bounds.minY + ((py - 14) / 238) * bounds.spanY;

    onChangeProject({
      ...project,
      rooms: project.rooms.map((r) =>
        r.id === draggingId
          ? {
              ...r,
              graphRect: {
                ...r.graphRect,
                gridX: Math.round(gx - r.graphRect.gridWidth / 2),
                gridY: Math.round(gy - r.graphRect.gridHeight / 2),
              },
            }
          : r,
      ),
    });
  };

  const handleAddRoom = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newRoomName.trim();
    if (!name) return;
    let id = slugifyId(name, 'room');
    let suffix = 2;
    while (project.rooms.some((r) => r.id === id)) {
      id = `${slugifyId(name, 'room')}-${suffix++}`;
    }

    const active = project.rooms.find((r) => r.id === selectedRoomId) ?? project.rooms[0];
    const nextX = (active?.graphRect.gridX ?? 0) + 18;
    const nextY = (active?.graphRect.gridY ?? 0) + 6;
    const povPrefix =
      newRoomKind === 'street' || newRoomKind === 'courtyard' || newRoomKind === 'clearing'
        ? `First-person POV standing in ${name.toLowerCase()}`
        : `First-person POV standing just inside ${name.toLowerCase()}`;

    const newRoom: RoomNode = {
      id,
      name,
      scaleKind: newRoomKind,
      districtId: active?.districtId ?? project.districts[0]?.id,
      graphRect: { gridX: nextX, gridY: nextY, gridWidth: 16, gridHeight: 10 },
      povOpeningClause: povPrefix,
      architectureAndMaterials: `Grounded architectural surfaces and lived-in details define ${name}.`,
      ambient: {
        timeOfDay: active?.ambient.timeOfDay ?? 'dusk',
        lightingPrompt: 'natural directional light with practical warm focal accents',
        foleyAudioCues: ['measured footsteps on weathered ground', 'quiet ambient air draft'],
      },
      landmarks: [],
      occupants: [],
      interactables: [],
      neural: {
        causalRules: [],
        negativePromptHints: [...DEFAULT_NEGATIVE_PROMPT_HINTS],
      },
    };

    onChangeProject({
      ...project,
      rooms: [...project.rooms, newRoom],
    });
    onSelectRoom(id);
    setNewRoomName('');
    setAddPanel('none');
  };

  const handleAddExit = (e: React.FormEvent) => {
    e.preventDefault();
    const target = exitToRoomId || project.rooms.find((r) => r.id !== selectedRoomId)?.id;
    if (!target || target === selectedRoomId) return;
    const destRoom = project.rooms.find((r) => r.id === target);
    const idBase = `${selectedRoomId}--${target}`;
    let id = idBase;
    let n = 2;
    while (project.exits.some((ex) => ex.id === id)) {
      id = `${idBase}-${n++}`;
    }
    const label = exitLabel.trim() || `To ${destRoom?.name ?? target}`;
    const newExit: ExitEdge = {
      id,
      fromRoomId: selectedRoomId,
      toRoomId: target,
      bidirectional: exitBidi,
      kind: exitKind,
      visualPortalPrompt: `a weathered ${exitKind} leading toward ${destRoom?.name ?? target}`,
      transitionLabel: label,
      transitionNarration: `You cross through the ${exitKind} toward ${destRoom?.name ?? target}.`,
    };
    onChangeProject({ ...project, exits: [...project.exits, newExit] });
    setExitLabel('');
    setAddPanel('none');
  };

  const handleAddBuilding = (e: React.FormEvent) => {
    e.preventDefault();
    const name = bldgName.trim();
    const ext = bldgExteriorId || selectedRoomId;
    const int = bldgInteriorId || project.rooms.find((r) => r.id !== ext)?.id;
    if (!name || !ext || !int || ext === int) return;

    const existingExit = project.exits.find(
      (ex) =>
        (ex.fromRoomId === ext && ex.toRoomId === int) ||
        (ex.bidirectional && ex.fromRoomId === int && ex.toRoomId === ext),
    );
    const exitId = existingExit?.id ?? `${ext}--${int}`;
    const nextExits = existingExit
      ? project.exits
      : [
          ...project.exits,
          {
            id: exitId,
            fromRoomId: ext,
            toRoomId: int,
            bidirectional: true,
            kind: 'door' as const,
            visualPortalPrompt: `a heavy timber doorway set into the facade of ${name}`,
            transitionLabel: `Enter ${name}`,
            transitionNarration: `You step across the threshold of ${name}.`,
          },
        ];

    const newBldg: BuildingSpec = {
      id: slugifyId(`bldg-${name}`, `bldg-${Date.now()}`),
      name,
      exteriorRoomId: ext,
      interiorRoomId: int,
      entryExitId: exitId,
      facadeVisualPrompt: `the weathered exterior facade of ${name} with framed windows and entrance lintel`,
    };

    onChangeProject({
      ...project,
      exits: nextExits,
      buildings: [...project.buildings, newBldg],
    });
    setBldgName('');
    setAddPanel('none');
  };

  const handleDeleteRoom = (roomId: string) => {
    if (project.rooms.length <= 1) return;
    const remainingRooms = project.rooms.filter((r) => r.id !== roomId);
    const nextStart =
      project.startingRoomId === roomId ? remainingRooms[0]!.id : project.startingRoomId;
    const nextProject: WalkWorldProject = {
      ...project,
      startingRoomId: nextStart,
      rooms: remainingRooms,
      exits: project.exits.filter((e) => e.fromRoomId !== roomId && e.toRoomId !== roomId),
      buildings: project.buildings.filter(
        (b) => b.exteriorRoomId !== roomId && b.interiorRoomId !== roomId,
      ),
      hubs: project.hubs.filter((h) => h.roomId !== roomId),
    };
    onChangeProject(nextProject);
    if (selectedRoomId === roomId) {
      onSelectRoom(nextStart);
    }
  };

  return (
    <aside className="pane" aria-label="Town and Room Graph" inert={inert}>
      <div className="pane-header">
        <h2 className="pane-title">Town &amp; Room Graph</h2>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            className="sm"
            aria-expanded={addPanel === 'room'}
            onClick={() => setAddPanel(addPanel === 'room' ? 'none' : 'room')}
            title="Add a new walkable room or street"
          >
            + Room
          </button>
          <button
            type="button"
            className="sm"
            aria-expanded={addPanel === 'exit'}
            onClick={() => {
              setExitToRoomId(project.rooms.find((r) => r.id !== selectedRoomId)?.id ?? '');
              setAddPanel(addPanel === 'exit' ? 'none' : 'exit');
            }}
            disabled={project.rooms.length < 2}
            title="Link selected room to another room"
          >
            + Exit
          </button>
          <button
            type="button"
            className="sm"
            aria-expanded={addPanel === 'building'}
            onClick={() => {
              setBldgExteriorId(selectedRoomId);
              setBldgInteriorId(project.rooms.find((r) => r.id !== selectedRoomId)?.id ?? '');
              setAddPanel(addPanel === 'building' ? 'none' : 'building');
            }}
            disabled={project.rooms.length < 2}
            title="Link a street facade to an interior room"
          >
            + Bldg
          </button>
        </div>
      </div>

      {/* Interactive SVG schematic layout */}
      <div className="graph-canvas-wrap">
        <svg
          ref={svgRef}
          className="graph-svg"
          role="group"
          aria-label="Interactive town and room schematic graph"
          viewBox="0 0 284 266"
          onPointerMove={handlePointerMove}
          onPointerUp={() => setDraggingId(null)}
          onPointerLeave={() => setDraggingId(null)}
        >
          {/* Exits */}
          {project.exits.map((ex) => {
            const a = roomCenters.get(ex.fromRoomId);
            const b = roomCenters.get(ex.toRoomId);
            if (!a || !b) return null;
            const isTouchingSelected =
              ex.fromRoomId === selectedRoomId || ex.toRoomId === selectedRoomId;
            const isExitDimmed =
              hasActiveRoomFilter &&
              !matchingRoomIds.has(ex.fromRoomId) &&
              !matchingRoomIds.has(ex.toRoomId);
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            return (
              <g key={ex.id} aria-hidden="true" opacity={isExitDimmed ? 0.22 : 1}>
                <line
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={isTouchingSelected ? '#eab054' : '#4a5b7a'}
                  strokeWidth={isTouchingSelected ? 2.2 : 1.4}
                  strokeDasharray={ex.bidirectional ? undefined : '4 3'}
                />
                <rect
                  x={mx - 18}
                  y={my - 7}
                  width={36}
                  height={13}
                  rx={4}
                  fill="#10151e"
                  stroke="#2a3447"
                  strokeWidth={0.8}
                />
                <text
                  x={mx}
                  y={my + 2.5}
                  textAnchor="middle"
                  fill="#aebed8"
                  fontSize="7.5"
                  fontFamily="var(--font-mono)"
                >
                  {ex.kind}
                </text>
              </g>
            );
          })}

          {/* Room Nodes */}
          {project.rooms.map((room) => {
            const pos = roomCenters.get(room.id) ?? { x: 140, y: 130 };
            const isSelected = room.id === selectedRoomId;
            const isStart = room.id === project.startingRoomId;
            const hasAnchor = Boolean(room.neural.canonicalAnchor);
            const isNodeDimmed = hasActiveRoomFilter && !matchingRoomIds.has(room.id);
            const label = room.name.length > 16 ? `${room.name.slice(0, 15)}…` : room.name;

            return (
              <g
                key={room.id}
                className={`graph-node${isNodeDimmed ? ' dimmed' : ''}`}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                aria-label={`Select room ${room.name} at grid (${room.graphRect.gridX}, ${room.graphRect.gridY})${isStart ? ' (starting room)' : ''}${hasAnchor ? ', anchor pinned' : ''}. Use arrow keys to reposition.`}
                transform={`translate(${pos.x}, ${pos.y})`}
                opacity={isNodeDimmed ? 0.28 : 1}
                style={{ cursor: draggingId === room.id ? 'grabbing' : 'grab' }}
                onPointerDown={(ev) => {
                  ev.stopPropagation();
                  onSelectRoom(room.id);
                  setDraggingId(room.id);
                }}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault();
                    ev.stopPropagation();
                    onSelectRoom(room.id);
                    return;
                  }
                  const step = ev.shiftKey ? 6 : 2;
                  if (ev.key === 'ArrowLeft') {
                    ev.preventDefault();
                    ev.stopPropagation();
                    nudgeRoomGrid(room.id, -step, 0);
                  } else if (ev.key === 'ArrowRight') {
                    ev.preventDefault();
                    ev.stopPropagation();
                    nudgeRoomGrid(room.id, step, 0);
                  } else if (ev.key === 'ArrowUp') {
                    ev.preventDefault();
                    ev.stopPropagation();
                    nudgeRoomGrid(room.id, 0, -step);
                  } else if (ev.key === 'ArrowDown') {
                    ev.preventDefault();
                    ev.stopPropagation();
                    nudgeRoomGrid(room.id, 0, step);
                  }
                }}
              >
                <rect
                  x={-48}
                  y={-15}
                  width={96}
                  height={30}
                  rx={6}
                  fill={isSelected ? '#272219' : '#18202e'}
                  stroke={isSelected ? '#eab054' : '#465775'}
                  strokeWidth={isSelected ? 2 : 1.1}
                />
                {/* Anchor indicator dot */}
                <circle
                  cx={-39}
                  cy={0}
                  r={3.5}
                  fill={hasAnchor ? '#4fd9a2' : '#657594'}
                />
                <text
                  x={-31}
                  y={3}
                  fill={isSelected ? '#f8dba4' : '#e4ebf7'}
                  fontSize="9"
                  fontWeight={isSelected ? 700 : 500}
                >
                  {label}
                </text>
                {isStart && (
                  <text x={39} y={-5} textAnchor="end" fill="#eab054" fontSize="8">
                    ★
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        <div className="graph-hint">Drag or Arrows to move · ● green = ≤44 KB anchor · ★ start</div>
        <div
          role="group"
          aria-label="Move selected room on town graph"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, marginTop: 4 }}
        >
          <button
            type="button"
            className="sm"
            aria-label="Move selected room left"
            onClick={() => nudgeRoomGrid(selectedRoomId, -2, 0)}
          >
            ←
          </button>
          <button
            type="button"
            className="sm"
            aria-label="Move selected room up"
            onClick={() => nudgeRoomGrid(selectedRoomId, 0, -2)}
          >
            ↑
          </button>
          <button
            type="button"
            className="sm"
            aria-label="Move selected room down"
            onClick={() => nudgeRoomGrid(selectedRoomId, 0, 2)}
          >
            ↓
          </button>
          <button
            type="button"
            className="sm"
            aria-label="Move selected room right"
            onClick={() => nudgeRoomGrid(selectedRoomId, 2, 0)}
          >
            →
          </button>
        </div>
      </div>

      <div className="pane-scroll">
        {addPanel === 'room' && (
          <form
            className="subcard"
            onSubmit={handleAddRoom}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setAddPanel('none');
              }
            }}
          >
            <div className="subcard-header">
              <span>Add Room / Street</span>
              <button
                type="button"
                className="ghost sm"
                aria-label="Close Add Room form"
                onClick={() => setAddPanel('none')}
              >
                ✕
              </button>
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="add-room-name-input">
                Room Name
              </label>
              <input
                id="add-room-name-input"
                type="text"
                placeholder="e.g. Watchtower Courtyard"
                value={newRoomName}
                onChange={(e) => setNewRoomName(e.target.value)}
                autoFocus
              />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="add-room-scale-select">
                Scale Kind
              </label>
              <select
                id="add-room-scale-select"
                value={newRoomKind}
                onChange={(e) => setNewRoomKind(e.target.value as RoomNode['scaleKind'])}
              >
                {SCALE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className="primary sm" style={{ width: '100%' }}>
              Create Room
            </button>
          </form>
        )}

        {addPanel === 'exit' && (
          <form
            className="subcard"
            onSubmit={handleAddExit}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setAddPanel('none');
              }
            }}
          >
            <div className="subcard-header">
              <span>Link Exit From Active Room</span>
              <button
                type="button"
                className="ghost sm"
                aria-label="Close Add Exit form"
                onClick={() => setAddPanel('none')}
              >
                ✕
              </button>
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="add-exit-dest-select">
                Destination Room
              </label>
              <select
                id="add-exit-dest-select"
                value={exitToRoomId}
                onChange={(e) => setExitToRoomId(e.target.value)}
              >
                {project.rooms
                  .filter((r) => r.id !== selectedRoomId)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.id})
                    </option>
                  ))}
              </select>
            </div>
            <div className="field-row">
              <div className="field-group">
                <label className="field-label" htmlFor="add-exit-kind-select">
                  Portal Kind
                </label>
                <select
                  id="add-exit-kind-select"
                  value={exitKind}
                  onChange={(e) => setExitKind(e.target.value as ExitEdge['kind'])}
                >
                  {EXIT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field-group">
                <div className="field-label">Direction</div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
                  <input
                    type="checkbox"
                    checked={exitBidi}
                    onChange={(e) => setExitBidi(e.target.checked)}
                  />
                  Two-way
                </label>
              </div>
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="add-exit-label-input">
                HUD Button Label
              </label>
              <input
                id="add-exit-label-input"
                type="text"
                placeholder="e.g. Open Oak Doors"
                value={exitLabel}
                onChange={(e) => setExitLabel(e.target.value)}
              />
            </div>
            <button type="submit" className="primary sm" style={{ width: '100%' }}>
              Link Exit
            </button>
          </form>
        )}

        {addPanel === 'building' && (
          <form
            className="subcard"
            onSubmit={handleAddBuilding}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setAddPanel('none');
              }
            }}
          >
            <div className="subcard-header">
              <span>Bind Building (Street ↔ Interior)</span>
              <button
                type="button"
                className="ghost sm"
                aria-label="Close Bind Building form"
                onClick={() => setAddPanel('none')}
              >
                ✕
              </button>
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="add-bldg-name-input">
                Building Name
              </label>
              <input
                id="add-bldg-name-input"
                type="text"
                placeholder="e.g. Old Apothecary"
                value={bldgName}
                onChange={(e) => setBldgName(e.target.value)}
                autoFocus
              />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="add-bldg-ext-select">
                Exterior Street / Courtyard
              </label>
              <select
                id="add-bldg-ext-select"
                value={bldgExteriorId}
                onChange={(e) => setBldgExteriorId(e.target.value)}
              >
                {project.rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="add-bldg-int-select">
                Interior Room
              </label>
              <select
                id="add-bldg-int-select"
                value={bldgInteriorId}
                onChange={(e) => setBldgInteriorId(e.target.value)}
              >
                {project.rooms
                  .filter((r) => r.id !== bldgExteriorId)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
              </select>
            </div>
            <button type="submit" className="primary sm" style={{ width: '100%' }}>
              Bind Building &amp; Door
            </button>
          </form>
        )}

        <div className="graph-filter-bar">
          <div className="graph-search-row">
            <label htmlFor="town-graph-room-search" className="sr-only">
              Filter rooms by name or ID
            </label>
            <input
              id="town-graph-room-search"
              type="text"
              className="graph-search-input"
              placeholder="Filter rooms… (/ to jump)"
              value={roomSearchQuery}
              onChange={(e) => setRoomSearchQuery(e.target.value)}
            />
            {roomSearchQuery && (
              <button
                type="button"
                className="ghost sm"
                aria-label="Clear room filter"
                onClick={() => setRoomSearchQuery('')}
              >
                ✕
              </button>
            )}
          </div>
          <div className="graph-filter-chips" role="group" aria-label="Room readiness filters">
            {(
              [
                ['all', 'All'],
                ['unbaked', 'Unbaked'],
                ['no-anchor', 'No Anchor'],
                ['district', 'District'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`sm filter-chip${roomFilter === key ? ' active' : ''}`}
                aria-pressed={roomFilter === key}
                onClick={() => setRoomFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
          {roomFilter === 'district' && project.districts.length > 0 && (
            <select
              aria-label="Filter rooms by district"
              className="graph-district-select"
              value={effectiveDistrictFilterId}
              onChange={(e) => setSelectedDistrictFilterId(e.target.value)}
            >
              {project.districts.map((d) => (
                <option key={d.id} value={d.id}>
                  District: {d.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="field-label" style={{ marginBottom: 6 }}>
          <span role="status" aria-live="polite" aria-atomic="true">
            Rooms ({hasActiveRoomFilter ? `${filteredRooms.length}/${project.rooms.length}` : project.rooms.length})
          </span>
          <span>
            {project.exits.length} exits · {project.buildings.length} bldgs
          </span>
        </div>

        <nav aria-label="Town Rooms">
          {filteredRooms.length === 0 ? (
            <div className="subcard" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              <div role="status" aria-live="polite">No rooms match the current filter.</div>
              <button
                type="button"
                className="sm"
                style={{ marginTop: 6 }}
                onClick={() => {
                  setRoomSearchQuery('');
                  setRoomFilter('all');
                }}
              >
                Reset Filter
              </button>
            </div>
          ) : (
            <ul className="room-list">
              {filteredRooms.map((room) => {
                const isSelected = room.id === selectedRoomId;
                const anchor = room.neural.canonicalAnchor;
                return (
                  <li key={room.id} className={`room-card ${isSelected ? 'active' : ''}`}>
                    <button
                      type="button"
                      className="room-card-select"
                      aria-current={isSelected ? 'page' : undefined}
                      onClick={() => onSelectRoom(room.id)}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div className="room-card-name">
                          {room.id === project.startingRoomId ? '★ ' : ''}
                          {room.name}
                        </div>
                        <div className="room-card-meta">
                          {room.scaleKind} · {room.occupants.length} cast ·{' '}
                          {room.neural.causalRules.length} rules
                        </div>
                      </div>
                      {anchor ? (
                        <span className="pill emerald" title={`Pinned ${anchor.byteLength} B JPEG`}>
                          {(anchor.byteLength / 1024).toFixed(1)} KB
                        </span>
                      ) : (
                        <span className="pill">Text</span>
                      )}
                    </button>
                    {project.rooms.length > 1 && (
                      <button
                        type="button"
                        className="ghost sm"
                        aria-label={`Delete room ${room.name}`}
                        title={`Delete ${room.name}`}
                        onClick={() => handleDeleteRoom(room.id)}
                      >
                        ✕
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </nav>
      </div>
    </aside>
  );
};
