// bench/colab/export-matrix.ts
// Generates bench/colab/bakeoff-matrix.json directly from Charter Worlds' live
// ART_STYLE_PRESETS + compileRoomSeed() + world-forge fixtures so Colab benchmarks
// the EXACT production prompts and <=44 KB anchors ($0.00).

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ART_STYLE_PRESETS } from '../../src/shared/art-presets.js';
import { compileRoomSeed, lintWorldSeed } from '../../src/shared/prompt-compiler.js';
import { createStarterTownProject } from '../../src/shared/schema.js';
import { importFromWorldForge } from '../../src/shared/wf-importer.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '../..');

const TARGET_PRESET_IDS = [
  'chiaroscuro-oil-impasto',
  'tinted-ink-woodcut',
  'storybook-gouache',
  'weathered-fresco',
] as const;

const chapelRaw = JSON.parse(
  readFileSync(resolve(REPO_ROOT, 'spike/fixtures/chapel-threshold.json'), 'utf8'),
);
const { project: chapelProject } = importFromWorldForge(chapelRaw);
const harborProject = createStarterTownProject('Harbor Crossing', 'low-fantasy frontier');

const ROOM_TARGETS = [
  { project: chapelProject, roomId: 'chapel-nave', role: 'interior-architecture' },
  { project: chapelProject, roomId: 'crypt-chamber', role: 'occupant-and-fog-steering' },
  { project: harborProject, roomId: 'market-square', role: 'exterior-street-and-water' },
] as const;

const MODELS = [
  {
    id: 'zing-0.5',
    hfRepo: 'seedleap/zing-0.5',
    githubRepo: 'https://github.com/seedleap/zing-world-model.git',
    license: 'Apache-2.0',
    paradigm: 'pixel-stream',
    nativeWidth: 832,
    nativeHeight: 480,
    targetFps: 24,
    supportsMidSessionText: true,
    requiresSeedImage: false,
    sm80Flags: ['--local-attn-size', '33', '--sink-size', '5'],
  },
  {
    id: 'abot-world-0.5-iris-5b',
    hfRepo: 'acvlab/ABot-World-0-5-5B-Iris',
    githubRepo: 'https://github.com/amap-cvlab/ABot-World.git',
    license: 'Apache-2.0',
    paradigm: 'pixel-stream',
    nativeWidth: 1280,
    nativeHeight: 704,
    targetFps: 12,
    supportsMidSessionText: false,
    requiresSeedImage: true,
    sm80Flags: [],
  },
  {
    id: 'flashworld',
    hfRepo: 'imlixinyang/FlashWorld',
    baseHfRepo: 'Wan-AI/Wan2.2-TI2V-5B-Diffusers',
    githubRepo: 'https://github.com/imlixinyang/FlashWorld.git',
    license: 'Apache-2.0 (code) / CC-BY-NC-SA-4.0 (weights - research ceiling only)',
    paradigm: 'static-splat-3d',
    nativeWidth: 704,
    nativeHeight: 480,
    targetFps: 60,
    supportsMidSessionText: false,
    requiresSeedImage: true,
    sm80Flags: [],
  },
] as const;

const cells = [];
for (const roomTarget of ROOM_TARGETS) {
  for (const presetId of TARGET_PRESET_IDS) {
    const preset = ART_STYLE_PRESETS.find((p) => p.id === presetId)!;
    const styledProject = {
      ...roomTarget.project,
      artPresetId: preset.id,
      artDirectionPrompt: preset.artDirectionPrompt,
      tones: [...preset.tones],
    };
    const seed = compileRoomSeed(styledProject, roomTarget.roomId);
    const archSeed = compileRoomSeed(styledProject, roomTarget.roomId, { architecturalOnly: true });
    const lint = lintWorldSeed(seed);
    if (!lint.ok) {
      throw new Error(
        `Matrix seed failed lint for ${roomTarget.roomId}/${presetId}: ${JSON.stringify(lint.issues)}`,
      );
    }

    for (const model of MODELS) {
      cells.push({
        cellId: `${model.id}__${roomTarget.roomId}__${preset.id}`,
        modelId: model.id,
        projectId: styledProject.id,
        roomId: roomTarget.roomId,
        roomRole: roomTarget.role,
        artPresetId: preset.id,
        artPresetName: preset.name,
        recommendedGrain: preset.recommendedGrain,
        compiledPrompt: seed.compiledPrompt,
        architecturalPrompt: archSeed.compiledPrompt,
        midStreamEvent:
          roomTarget.roomId === 'crypt-chamber'
            ? 'Iron wall sconces along the stone pillars flare with bright pale-blue flame, parting the swirling gray crypt fog'
            : roomTarget.roomId === 'chapel-nave'
              ? 'Dormant tallow candles along the stone altar flare to life with warm golden light'
              : 'The iron watch brazier surges with warm amber embers as coastal mist drifts past the fountain',
      });
    }
  }
}

const matrix = {
  schemaVersion: '1.0.0',
  generatedAt: new Date().toISOString(),
  models: MODELS,
  actionScript: {
    totalFrames: 385, // 1 + 4*96 (exact 1+4N temporal VAE chunk alignment, 16.04s @ 24fps)
    fps: 24,
    segments: [
      { startSec: 0, endSec: 4, action: 'key_w', label: 'walk_forward' },
      { startSec: 4, endSec: 6, action: 'key_j', label: 'look_left' },
      { startSec: 6, endSec: 8, action: 'key_l', label: 'look_right_return' },
      { startSec: 8, endSec: 12, action: 'key_s', label: 'walk_backward', triggerTextEventAtSec: 8 },
      { startSec: 12, endSec: 16, action: 'idle', label: 'settle_and_hold' },
    ],
  },
  rubricThresholds: {
    gate1_returnGazeCosineMin: 0.85,
    gate2_actionDirectionsRequired: 4,
    gate3_sharpnessRetentionMin: 0.65,
    gate5_maxBf16VramGib: 28.0,
    gate5_maxSetupSeconds: 720,
  },
  cells,
};

const outPath = resolve(THIS_DIR, 'eval-matrix.json');
writeFileSync(outPath, JSON.stringify(matrix, null, 2) + '\n', 'utf8');
console.log(`[export-matrix] Wrote ${cells.length} eval cells to ${outPath}`);
