// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  compileRoomSeed,
  formatGenie4InputEvent,
  formatGenie4WorldSetupPayload,
  lintWorldSeed,
  sanitizeVisualText,
} from '../src/shared/prompt-compiler.js';
import { importFromWorldForge } from '../src/shared/wf-importer.js';

const CHAPEL_FIXTURE = JSON.parse(
  readFileSync(resolve(process.cwd(), 'spike/fixtures/chapel-threshold.json'), 'utf8'),
);

describe('prompt-compiler & Genie 4 linter', () => {
  it('compiles all 5 Chapel Threshold zones into lint-clean Genie 4 prompts', () => {
    const { project } = importFromWorldForge(CHAPEL_FIXTURE);

    for (const room of project.rooms) {
      const seed = compileRoomSeed(project, room.id);
      const lint = lintWorldSeed(seed);
      expect(lint.ok, `Room ${room.id} failed lint: ${JSON.stringify(lint.issues)}`).toBe(true);
      expect(seed.compiledPrompt.startsWith('First-person POV')).toBe(true);
      expect(seed.compiledPrompt).toContain('Audio:');
    }
  });

  it('supports architecturalOnly mode (Exp 2B) and dynamic occupant hydration (Exp 3C)', () => {
    const { project } = importFromWorldForge(CHAPEL_FIXTURE);

    const archSeed = compileRoomSeed(project, 'chapel-nave', { architecturalOnly: true });
    expect(archSeed.compiledPrompt).not.toContain('Brother Aldric');
    expect(archSeed.compiledPrompt).toContain('The Broken Altar');
    expect(lintWorldSeed(archSeed).ok).toBe(true);

    const hydratedSeed = compileRoomSeed(project, 'chapel-nave', {
      dynamicOccupants: project.rooms.find((r) => r.id === 'chapel-nave')!.occupants,
    });
    expect(hydratedSeed.compiledPrompt).toContain('Brother Aldric');
    expect(hydratedSeed.compiledPrompt).toContain('who waits until a rule is triggered');
    expect(lintWorldSeed(hydratedSeed).ok).toBe(true);
  });

  it('sanitizes Ash Ghoul / gore nouns and catches music words & camera cuts in lint', () => {
    expect(sanitizeVisualText('An Ash Ghoul stands over a rotting bloody corpse')).not.toMatch(
      /ghoul|rotting|blood|corpse/i,
    );

    const badLint = lintWorldSeed({
      roomId: 'bad',
      compiledPrompt:
        'Third-person camera cut to wide establishing shot of a hall. Audio: Epic orchestral soundtrack with synth melody.',
      foleyAudioPrompt: 'Audio: Epic orchestral soundtrack',
    });
    expect(badLint.ok).toBe(false);
    const codes = badLint.issues.map((i) => i.code);
    expect(codes).toContain('MISSING_POV');
    expect(codes).toContain('MUSIC_KEYWORD_IN_AUDIO');
    expect(codes).toContain('CAMERA_CUT_VERB');
  });

  it('formats exact Interactions API v1beta world_setup and quoted npc_speech input events', () => {
    const setup = formatGenie4WorldSetupPayload({
      roomId: 'chapel-nave',
      compiledPrompt: 'First-person POV inside a stone chapel. Audio: Footsteps on stone.',
      seedImage: {
        mimeType: 'image/jpeg',
        base64Data: 'AAAA',
        byteLength: 3,
        width: 1280,
        height: 720,
      },
    });
    expect(setup).toEqual({
      event_type: 'world_setup',
      world_prompt: { text: 'First-person POV inside a stone chapel. Audio: Footsteps on stone.' },
      reference_image: { mime_type: 'image/jpeg', data: 'AAAA' },
    });

    const speechEvent = formatGenie4InputEvent({
      kind: 'npc_speech',
      text: 'Who disturbs the ashes beneath the chapel seal?',
    });
    expect(speechEvent).toEqual({
      event_type: 'input',
      content: [{ type: 'text', text: '"Who disturbs the ashes beneath the chapel seal?"' }],
    });
  });
});
