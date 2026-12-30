// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import { expect, it } from 'vitest';
import { importFromWorldForge, mergeWorldForgeReimport } from '../src/shared/wf-importer.js';

function chart(genre: string) {
  return {
    id: 'little-hauler', name: 'Little Hauler', genre,
    zones: [
      { id: 'lock', name: 'Lock', tags: ['underground'], description: 'Painted tin walls.' },
      { id: 'bunk', name: 'Berth', tags: [], light: 8 },
    ],
    connections: [{ fromZoneId: 'lock', toZoneId: 'bunk', kind: 'door', label: 'Privacy curtain' }],
    landmarks: [{ id: 'chart', zoneId: 'lock', name: 'Paper chart' }],
  };
}

it.each(['sci-fi', 'scifi'])('keeps %s imports free of fantasy defaults and respects the named crossing', genre => {
  const input = chart(genre);
  const { project } = importFromWorldForge(input);
  expect(project.rooms[0]?.architectureAndMaterials).toBe('Painted tin walls.');
  expect(project.exits[0]?.visualPortalPrompt).toContain('Privacy curtain');
  expect(JSON.stringify(project.rooms)).not.toMatch(/stone|lantern|tallow|ember|candle/i);
  expect(project.rooms[0]?.neural.causalRules[0]?.triggerSubject).toBe('Paper chart');
  const edited = structuredClone(project);
  edited.rooms[0]!.neural.causalRules[0]!.effectDescription = 'The chart curls at the edge.';
  const again = mergeWorldForgeReimport(edited, input);
  expect(again.project.rooms[0]?.neural.causalRules[0]?.effectDescription).toBe('The chart curls at the edge.');
});

it('retains other genres and explicitly authored materials', () => {
  const old = importFromWorldForge(chart('fantasy')).project;
  expect(old.exits[0]?.visualPortalPrompt).toContain('iron-banded');
  expect(old.rooms[0]?.neural.causalRules[0]?.effectDescription).toContain('tallow');
  const input = chart('sci-fi');
  input.zones[0]!.description = 'A stone shrine lit by candles.';
  expect(importFromWorldForge(input).project.rooms[0]?.architectureAndMaterials).toBe(input.zones[0]!.description);
});
