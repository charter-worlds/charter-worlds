// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/rpg-compile.test.ts
// Unit & real-boundary verification for `compileContentPack()` against live
// `@ai-rpg-engine/{core,content-schema,modules,character-profile}@4.1.0` and `@mcptoolshop/roll@2.1.7`:
// - pure walkthrough null fast-path
// - legacy v0.9.0 requiresFlag/setsFlag lifting into canonical world.globals & ZoneDefinition.entryGate
// - live Engine + applyContentPack + traversalCore + createDialogueCore + createDistrictCore boot
// - byte-for-byte stateHash parity (incl. -0 quantization) vs `@ai-rpg-engine/core`
// - esbuild --platform=browser zero-`node:*` bundle proof

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  applyContentPack,
  validateGameContent,
} from '@ai-rpg-engine/content-schema';
import { Engine, stateHash } from '@ai-rpg-engine/core';
import {
  createDialogueCore,
  createDistrictCore,
  createEnvironmentCore,
  createStandardChannels,
  traversalCore,
} from '@ai-rpg-engine/modules';
import { roll } from '@mcptoolshop/roll';
import { build as esbuild } from 'esbuild';
import { describe, expect, it } from 'vitest';
import {
  compileContentPack,
  normalizeConditionForEngine,
  normalizeEffectForEngine,
} from '../src/shared/rpg-compile.js';
import { createStarterTownProject } from '../src/shared/schema.js';
import { computeCanonicalStateHash } from '../src/shared/sha256.js';
import { importFromWorldForge } from '../src/shared/wf-importer.js';

const CHAPEL_FIXTURE = JSON.parse(
  readFileSync(resolve(process.cwd(), 'fixtures/chapel-threshold.json'), 'utf8'),
);

describe('PR 10A compileContentPack() — Unified Single Flag Store Compiler', () => {
  it('returns null for pure non-RPG walkthroughs and when project.rpg.enabled === false', () => {
    const starter = createStarterTownProject('Quiet Harbor', 'coastal fantasy');
    expect(starter.rpg).toBeUndefined();
    expect(compileContentPack(starter)).toBeNull();

    starter.rpg = {
      enabled: false,
      seed: 1,
      rulesetId: 'standard-v1',
      playerName: 'Traveler',
      savePersistence: 'ephemeral',
      dialogues: [],
      items: [],
      quests: [],
    };
    expect(compileContentPack(starter)).toBeNull();
  });

  it('compiles imported chapel-threshold.json with deterministic contentPackHash, normalized dialogues/items/districts, and player placement', () => {
    const { project } = importFromWorldForge(CHAPEL_FIXTURE);
    const compiled1 = compileContentPack(project);
    const compiled2 = compileContentPack(project);

    expect(compiled1).not.toBeNull();
    expect(compiled1!.contentPackHash).toMatch(/^[a-f0-9]{64}$/);
    expect(compiled1!.packHash8).toBe(compiled1!.contentPackHash.slice(0, 8));
    expect(compiled1!.contentPackHash).toBe(compiled2!.contentPackHash);

    expect(compiled1!.contentPack.schemaVersion).toBe('4.5.0');
    expect(compiled1!.contentPack.zones).toHaveLength(5);
    expect(compiled1!.contentPack.entities.some((e) => e.id === 'player')).toBe(true);
    expect(compiled1!.contentPack.entities.find((e) => e.id === 'player')?.inventory).toEqual([
      'chapel-lantern',
      'rusted-mace',
    ]);
    expect(compiled1!.contentPack.dialogues).toHaveLength(1);
    expect(compiled1!.contentPack.items).toHaveLength(3);
    expect(compiled1!.contentPack.districts).toHaveLength(2);
    expect(compiled1!.contentPack.factions?.['chapel-order']).toBeDefined();
  });

  it('lifts legacy v0.9.0 requiresFlag/setsFlag into canonical world.globals & ZoneDefinition.entryGate and strips Charter-only fields from ContentPack', () => {
    const town = createStarterTownProject('Lantern Keep', 'dark gothic');
    town.exits[0]!.requiresFlag = 'nave_key';
    town.exits[0]!.lockedMessage = 'The heavy oak bolt is drawn.';
    town.rooms[0]!.interactables = [
      {
        id: 'lantern-key',
        name: 'Storm Lantern',
        visualPrompt: 'iron storm lantern',
        distanceHint: 'midground',
        inspectText: 'You pocket the brass nave key.',
        setsFlag: 'nave_key',
      },
    ];
    town.rooms[0]!.occupants = [
      {
        id: 'keeper',
        name: 'Lantern Keeper',
        role: 'npc',
        appearancePrompt: 'robed keeper',
        waitForTrigger: true,
        greetingDialogue: 'Keep your wick dry.',
      },
    ];
    town.rpg = {
      enabled: true,
      seed: 42,
      rulesetId: 'standard-v1',
      playerName: 'Warden',
      startingFlags: ['prologue_done'],
      savePersistence: 'opt-in-browser',
      items: [{ id: 'tinderbox', name: 'Tinderbox', initialSupply: 'inf', stackable: true }],
      dialogues: [
        {
          id: 'shrine-talk',
          speakers: ['keeper'],
          entryNodeId: 'n1',
          nodes: {
            n1: {
              id: 'n1',
              text: 'Test.',
              voiceCueId: 'vc-1',
              choices: [
                {
                  id: 'c1',
                  text: 'Unlock',
                  nextNodeId: 'n2',
                  condition: { type: 'has-flag', params: { flag: 'nave_key' } },
                  effects: [{ type: 'set-flag', params: { flag: 'blessed' } }],
                  skillCheck: { expression: '1d20', dc: 10, retryable: true },
                },
              ],
            },
            n2: { id: 'n2', text: 'Done.' },
          },
        },
      ],
      quests: [
        {
          id: 'q1',
          name: 'Enter Keep',
          stages: [
            {
              id: 's1',
              name: 'Find Key',
              triggers: [
                {
                  event: 'inspect',
                  condition: { type: 'has-item', params: { itemId: 'tinderbox' } },
                  effect: { type: 'set-flag', params: { flag: 'lit' } },
                },
              ],
            },
          ],
        },
      ],
    };

    const compiled = compileContentPack(town)!;
    expect(compiled.startingGlobals).toEqual({ prologue_done: true });

    // Target room has single locked entrance -> lifted onto native entryGate with canonical has-flag params.id!
    const targetZone = compiled.contentPack.zones.find((z) => z.id === town.exits[0]!.toRoomId)!;
    expect(targetZone.entryGate).toEqual({
      mode: 'hard',
      conditions: [{ type: 'has-flag', params: { id: 'nave_key' } }],
      reason: 'The heavy oak bolt is drawn.',
    });
    expect(compiled.exitLocks[`${town.exits[0]!.fromRoomId}-->${town.exits[0]!.toRoomId}`]?.requiresFlag).toBe(
      'nave_key',
    );
    expect(compiled.interactableBindings[`${town.rooms[0]!.id}:lantern-key`]?.setsFlag).toBe('nave_key');

    // Charter-only fields stripped off ContentPack wire items & dialogue nodes, kept on side tables
    const compiledItem = compiled.contentPack.items![0] as unknown as Record<string, unknown>;
    expect(compiledItem.initialSupply).toBeUndefined();
    expect(compiledItem.stackable).toBeUndefined();

    const shrineDlg = compiled.contentPack.dialogues!.find((d) => d.id === 'shrine-talk')!;
    const n1 = shrineDlg.nodes.n1! as unknown as Record<string, unknown>;
    expect(n1.voiceCueId).toBeUndefined();
    expect(n1.speaker).toBe('keeper');
    expect(shrineDlg.nodes.n1!.choices![0]!.condition).toEqual({
      type: 'has-flag',
      params: { id: 'nave_key' },
    });
    expect(shrineDlg.nodes.n1!.choices![0]!.effects).toEqual([
      { type: 'set-global', params: { key: 'blessed', value: true } },
    ]);
    expect(compiled.dialogueNodeVoiceCues['shrine-talk:n1']).toBe('vc-1');
    expect(compiled.dialogueChoiceSkillChecks['shrine-talk:n1:c1']?.dc).toBe(10);

    // Fallback greeting dialogue synthesized for occupant without dialogueId
    expect(compiled.contentPack.dialogues!.some((d) => d.id === 'dlg-keeper')).toBe(true);

    // Helper normalizers pass unknown types verbatim
    expect(normalizeConditionForEngine({ type: 'always', params: {} })).toEqual({
      type: 'always',
      params: {},
    });
    expect(normalizeEffectForEngine({ type: 'reputation-adjust', params: { factionId: 'order', delta: 5 } })).toEqual({
      type: 'reputation-adjust',
      params: { factionId: 'order', delta: 5 },
    });
  });

  it('REAL BOUNDARY: validates and boots compiled chapel-threshold & gated Lantern Keep in live @ai-rpg-engine@4.1.0 with byte-exact stateHash & engine-RNG roll parity', () => {
    // 1. Validate & boot imported chapel-threshold.json
    const { project } = importFromWorldForge(CHAPEL_FIXTURE);
    const compiled = compileContentPack(project)!;

    const validation = validateGameContent(compiled.contentPack);
    expect(validation.errors).toEqual([]);
    expect(validation.ok).toBe(true);

    const engine = new Engine({
      manifest: {
        id: compiled.worldId,
        title: project.name,
        version: '1.0.0',
        engineVersion: '4.1.0',
        ruleset: compiled.rulesetId,
        modules: ['traversal-core', 'dialogue-core', 'environment-core', 'district-core'],
        contentPacks: [compiled.worldId],
      },
      seed: compiled.seed,
      modules: [
        traversalCore,
        createDialogueCore(compiled.contentPack.dialogues ?? []),
        createEnvironmentCore(),
        createDistrictCore({ districts: [] }),
      ],
    });

    const intake = applyContentPack(engine, compiled.contentPack, {
      channels: createStandardChannels(),
    });
    expect(intake.errors).toEqual([]);
    expect(intake.ok).toBe(true);

    engine.store.state.playerId = compiled.playerId;
    engine.store.state.locationId = compiled.startingRoomId;
    Object.assign(engine.store.state.globals, compiled.startingGlobals);

    // Speak to Suspicious Pilgrim and pick dialogue choice -> sets `pilgrim-warned` in world.globals!
    const speakEvents = engine.submitAction('speak', { targetIds: ['suspicious-pilgrim'] });
    expect(speakEvents.some((e) => e.type === 'dialogue.started')).toBe(true);
    engine.submitAction('choose', { parameters: { choiceId: 'ask-what' } });
    const acceptEvents = engine.submitAction('choose', { parameters: { choiceId: 'accept' } });
    expect(acceptEvents.some((e) => e.type === 'world.flag.changed')).toBe(true);
    expect(engine.store.state.globals['pilgrim-warned']).toBe(true);

    // Move into chapel-nave
    const moveEvents = engine.submitAction('move', { targetIds: ['chapel-nave'] });
    expect(moveEvents.some((e) => e.type === 'world.zone.entered')).toBe(true);
    expect(engine.store.state.locationId).toBe('chapel-nave');

    // Byte-for-byte stateHash parity vs @ai-rpg-engine/core@4.1.0 (including -0 quantization!)
    expect(computeCanonicalStateHash(engine.store.state)).toBe(stateHash(engine.store.state));
    expect(computeCanonicalStateHash({ z: -0, q: -1e-9 })).toBe(
      stateHash({ z: -0, q: -1e-9 } as unknown as typeof engine.store.state),
    );

    // Seeded @mcptoolshop/roll@2.1.7 bound strictly to engine.store.rng is 100% deterministic
    const rngStateBefore = engine.store.rng.getState();
    const r1 = roll('1d20+3', (min, max) => engine.store.rng.int(min, max));
    engine.store.rng.setState(rngStateBefore);
    const r2 = roll('1d20+3', (min, max) => engine.store.rng.int(min, max));
    expect(r1.total).toBe(r2.total);

    // 2. Single flag store entryGate enforcement on locked v0.9.0 exit
    const gated = createStarterTownProject('Gated Cloister', 'dark gothic');
    gated.exits[0]!.requiresFlag = 'nave_key';
    gated.exits[0]!.lockedMessage = 'Iron bolt is drawn.';
    gated.rpg = {
      enabled: true,
      seed: 7,
      rulesetId: 'standard-v1',
      playerName: 'Traveler',
      savePersistence: 'opt-in-browser',
      dialogues: [],
      items: [],
      quests: [],
    };
    const gatedCompiled = compileContentPack(gated)!;
    const gatedEngine = new Engine({
      manifest: {
        id: gatedCompiled.worldId,
        title: gated.name,
        version: '1.0.0',
        engineVersion: '4.1.0',
        ruleset: gatedCompiled.rulesetId,
        modules: ['traversal-core'],
        contentPacks: [gatedCompiled.worldId],
      },
      seed: 7,
      modules: [traversalCore],
    });
    const gatedIntake = applyContentPack(gatedEngine, gatedCompiled.contentPack);
    expect(gatedIntake.ok).toBe(true);
    gatedEngine.store.state.playerId = 'player';
    gatedEngine.store.state.locationId = gatedCompiled.startingRoomId;

    const targetRoomId = gated.exits[0]!.toRoomId;
    const refused = gatedEngine.submitAction('move', { targetIds: [targetRoomId] });
    expect(refused.some((e) => e.type === 'world.zone.gate.refused')).toBe(true);
    expect(gatedEngine.store.state.locationId).toBe(gatedCompiled.startingRoomId);

    // Setting world.globals.nave_key = true unlocks the exact same ZoneDefinition.entryGate!
    gatedEngine.store.state.globals.nave_key = true;
    const allowed = gatedEngine.submitAction('move', { targetIds: [targetRoomId] });
    expect(allowed.some((e) => e.type === 'world.zone.entered')).toBe(true);
    expect(gatedEngine.store.state.locationId).toBe(targetRoomId);
  });

  it('REAL BOUNDARY: esbuild --platform=browser bundles @ai-rpg-engine/*@4.1.0 + @mcptoolshop/roll@2.1.7 + zero-Zod PR 10A shared modules with ZERO node:* imports', async () => {
    // 1. Lean Phase 10 lazy browser runtime bundle (zero Zod!)
    const leanResult = await esbuild({
      stdin: {
        contents: [
          `import { Engine, stateHash } from '@ai-rpg-engine/core';`,
          `import { applyContentPack } from '@ai-rpg-engine/content-schema';`,
          `import { traversalCore, createDialogueCore } from '@ai-rpg-engine/modules';`,
          `import { roll } from '@mcptoolshop/roll';`,
          `import { compileContentPack } from './src/shared/rpg-compile.ts';`,
          `import { parseAndValidateRpgSnapshot, decodeClipboardSaveCode } from './src/shared/snapshot-codec.ts';`,
          `export { Engine, stateHash, applyContentPack, traversalCore, createDialogueCore, roll, compileContentPack, parseAndValidateRpgSnapshot, decodeClipboardSaveCode };`,
        ].join('\n'),
        resolveDir: process.cwd(),
        loader: 'ts',
      },
      bundle: true,
      platform: 'browser',
      format: 'esm',
      minify: true,
      write: false,
      conditions: ['browser', 'import', 'default'],
    });

    expect(leanResult.errors).toEqual([]);
    const leanJs = leanResult.outputFiles![0]!.text;
    expect(leanJs).not.toMatch(/["']node:[a-z0-9_/-]+["']/i);
    expect(leanJs).not.toContain('readFileSync');
    const leanGzBytes = gzipSync(Buffer.from(leanJs, 'utf8')).byteLength;
    // Zero-Zod Phase 10 lazy RPG runtime stays lean (< 85 KiB gz)
    expect(leanGzBytes).toBeLessThan(85 * 1024);

    // 2. Full installed Wave 0 stack (including character-profile + validateGameContent + createStandardChannels) also bundles with ZERO node:* imports
    const fullResult = await esbuild({
      stdin: {
        contents: [
          `import { Engine } from '@ai-rpg-engine/core';`,
          `import { validateGameContent, applyContentPack } from '@ai-rpg-engine/content-schema';`,
          `import { createStandardChannels } from '@ai-rpg-engine/modules';`,
          `import { createProfile } from '@ai-rpg-engine/character-profile';`,
          `import { roll } from '@mcptoolshop/roll';`,
          `export { Engine, validateGameContent, applyContentPack, createStandardChannels, createProfile, roll };`,
        ].join('\n'),
        resolveDir: process.cwd(),
        loader: 'ts',
      },
      bundle: true,
      platform: 'browser',
      format: 'esm',
      minify: true,
      write: false,
      conditions: ['browser', 'import', 'default'],
    });
    expect(fullResult.errors).toEqual([]);
    const fullJs = fullResult.outputFiles![0]!.text;
    expect(fullJs).not.toMatch(/["']node:[a-z0-9_/-]+["']/i);
    expect(fullJs).not.toContain('readFileSync');
  });
});
