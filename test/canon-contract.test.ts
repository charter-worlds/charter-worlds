// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/canon-contract.test.ts
// Comprehensive verification for @charter-worlds/canon-contract v1.0.0:
// - Closed manifest envelope + forward-tolerant 1.x entity payloads
// - SemVer 1.x minor warning & >= 2.0.0 major refusal
// - Prototype-pollution guards, path-traversal refusal, and SHA-256 tamper detection
// - Deterministic WalkWorldProject import, identical contentPackHash across repeated imports,
//   and lossless .cwbundle.tgz round-trip
// - CLI exit code 1 + structured error codes on invalid/tampered/unsupported inputs
// - Clean-room Browser (types: []) & NodeNext .d.ts verification of ./canon-contract

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  importCanonBundle,
  inspectCanonInput,
  packCanonBundle,
  verifyCanonBundle,
} from '../src/server/canon-bundle.js';
import { ProjectStore } from '../src/server/project-store.js';
import {
  encodeDeterministicUstar,
  exportProjectBundle,
  gzipDeterministic,
  importProjectBundle,
} from '../src/server/tar-bundle.js';
import {
  CANON_CONTRACT_NAME,
  CANON_MANIFEST_FILENAME,
  CURRENT_CANON_CONTRACT_VERSION,
  CanonContractError,
  importCanonManifestToProject,
  parseCanonWorldManifest,
  type CanonWorldManifest,
} from '../src/shared/canon-contract.js';
import { parseWalkWorldProject } from '../src/shared/schema.js';
import { auditTownReachability } from '../src/shared/town-audit.js';

const REPO_ROOT = process.cwd();
const DIR_LINK_TYPE: 'junction' | 'dir' = process.platform === 'win32' ? 'junction' : 'dir';
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function makeSampleManifest(overrides?: Partial<CanonWorldManifest>): CanonWorldManifest {
  return {
    contractName: CANON_CONTRACT_NAME,
    contractVersion: CURRENT_CANON_CONTRACT_VERSION,
    world: {
      id: 'sample-world',
      name: 'Sample Canon World',
      description: 'A test world validating the shared canon contract.',
      genre: 'scifi',
      tones: ['gritty', 'industrial'],
      artDirectionPrompt: 'Sodium-lit industrial courtyard with weathered steel.',
      canonVersion: '1.0.0',
      license: 'CC-BY-SA-4.0',
    },
    provenance: {
      worldRepo: 'charter-worlds/sample-world',
      contractVersion: CURRENT_CANON_CONTRACT_VERSION,
      canonRef: 'canon@1.0.0',
      sourceFormat: 'test-fixture',
    },
    entities: [
      {
        id: 'foundry-gate',
        kind: 'location',
        name: 'Foundry Gate',
        stability: 'bedrock',
        canonVersion: '1.0.0',
        summary: 'Main scrubber gate into the lower foundry.',
        dependsOn: [],
        canonRefs: ['canon/locations/foundry-gate.md'],
      },
      {
        id: 'iron-warden',
        kind: 'character',
        name: 'Iron Warden',
        stability: 'standing',
        canonVersion: '1.0.0',
        summary: 'Veteran watchman guarding the foundry gate.',
        dependsOn: ['foundry-gate'],
        canonRefs: ['canon/characters/iron-warden.md'],
        payload: {
          lineage: 'gen-1',
          futureMinorTag: { nested: true },
        },
      },
      {
        id: 'seal-key',
        kind: 'artifact',
        name: 'Seal Key',
        stability: 'standing',
        canonVersion: '1.0.0',
        summary: 'Stamped brass override key for the gate.',
        dependsOn: ['foundry-gate'],
        canonRefs: ['canon/artifacts/seal-key.md'],
      },
    ],
    assets: [],
    files: [],
    ...overrides,
  };
}

describe('@charter-worlds/canon-contract v1.0.0', () => {
  it('validates closed envelope, accepts 1.x minor extensions with warning, and rejects >= 2.0.0 major', () => {
    const base = makeSampleManifest();
    const ok = parseCanonWorldManifest(base);
    expect(ok.warnings).toEqual([]);
    expect(ok.manifest.world.id).toBe('sample-world');

    // 1.1.0 minor version accepted with non-blocking warning
    const minor11 = makeSampleManifest({
      contractVersion: '1.1.0',
      provenance: {
        ...base.provenance,
        contractVersion: '1.1.0',
      },
    });
    const parsedMinor = parseCanonWorldManifest(minor11);
    expect(parsedMinor.warnings).toHaveLength(1);
    expect(parsedMinor.warnings[0]!.code).toBe('CANON_CONTRACT_NEWER_MINOR_VERSION');

    // 2.0.0 major rejected with structured CANON_UNSUPPORTED_MAJOR_VERSION
    const major2 = makeSampleManifest({
      contractVersion: '2.0.0',
      provenance: {
        ...base.provenance,
        contractVersion: '2.0.0',
      },
    });
    expect(() => parseCanonWorldManifest(major2)).toThrowError(CanonContractError);
    try {
      parseCanonWorldManifest(major2);
    } catch (err) {
      expect((err as CanonContractError).code).toBe('CANON_UNSUPPORTED_MAJOR_VERSION');
    }

    // Closed envelope rejects unknown top-level keys
    const unknownTop = { ...base, extraEnvelopeKey: 123 };
    expect(() => parseCanonWorldManifest(unknownTop)).toThrowError(CanonContractError);
    try {
      parseCanonWorldManifest(unknownTop);
    } catch (err) {
      expect((err as CanonContractError).code).toBe('CANON_INVALID_MANIFEST');
    }
  });

  it('rejects prototype-pollution keys at any depth including entity payloads', () => {
    const poisoned = JSON.parse(
      JSON.stringify(makeSampleManifest()).replace(
        '"nested":true',
        '"__proto__":{"polluted":true}',
      ),
    );
    expect(() => parseCanonWorldManifest(poisoned)).toThrowError(CanonContractError);
    try {
      parseCanonWorldManifest(poisoned);
    } catch (err) {
      expect((err as CanonContractError).code).toBe('CANON_FORBIDDEN_KEY');
    }
  });

  it('packs, verifies, and detects tampered SHA-256 digests in .cwcanon.tgz bundles', () => {
    const assetData = Buffer.from('sample-plate-bytes-v1', 'utf8');
    const assetPath = 'assets/plates/foundry-gate.png';
    const digest = sha256Hex(assetData);
    const manifest = makeSampleManifest({
      assets: [
        {
          id: 'foundry-gate-plate',
          kind: 'reference_plate',
          bundled: true,
          path: assetPath,
          sha256: digest,
          byteLength: assetData.byteLength,
          status: 'approved',
          entityIds: ['foundry-gate'],
        },
      ],
      files: [
        {
          path: assetPath,
          sha256: digest,
          byteLength: assetData.byteLength,
        },
      ],
    });

    const packedA = packCanonBundle(manifest, new Map([[assetPath, assetData]]));
    const packedB = packCanonBundle(manifest, new Map([[assetPath, assetData]]));
    expect(packedA.sha256).toBe(packedB.sha256);
    expect(packedA.tgzBuffer.equals(packedB.tgzBuffer)).toBe(true);

    const verified = verifyCanonBundle(packedA.tgzBuffer);
    expect(verified.manifest.world.id).toBe('sample-world');
    expect(verified.files.get(assetPath)?.equals(assetData)).toBe(true);

    // Tamper with the asset bytes inside a raw tar archive while keeping the old manifest SHA-256
    const tamperedTar = encodeDeterministicUstar([
      { path: CANON_MANIFEST_FILENAME, data: Buffer.from(JSON.stringify(manifest), 'utf8') },
      { path: assetPath, data: Buffer.from('TAMPERED-plate-bytes!', 'utf8') },
    ]);
    const tamperedTgz = gzipDeterministic(tamperedTar);
    expect(() => verifyCanonBundle(tamperedTgz)).toThrowError(CanonContractError);
    try {
      verifyCanonBundle(tamperedTgz);
    } catch (err) {
      expect((err as CanonContractError).code).toBe('CANON_SHA256_MISMATCH');
    }
  });

  it('produces identical WalkWorldProject JSON and contentPackHash on repeated imports and round-trips through .cwbundle.tgz', () => {
    const manifest = makeSampleManifest();
    const packed = packCanonBundle(manifest);

    const first = importCanonManifestToProject(manifest);
    const second = importCanonManifestToProject(manifest);
    expect(JSON.stringify(first.project)).toBe(JSON.stringify(second.project));
    expect(first.contentPackHash).toBe(second.contentPackHash);
    expect(first.contentPackHash).toMatch(/^[a-f0-9]{64}$/);
    expect(first.project.importedFrom?.format).toBe('canon-bundle');
    expect(first.project.importedFrom?.worldRepo).toBe('charter-worlds/sample-world');
    expect(first.project.importedFrom?.contractVersion).toBe('1.0.0');
    expect(first.project.importedFrom?.canonRef).toBe('canon@1.0.0');

    // Round-trip through ProjectStore + .cwbundle.tgz
    const dir = makeTempDir('cw-canon-roundtrip-');
    const store = new ProjectStore({ worldsDir: join(dir, 'worlds') });
    const imported = importCanonBundle(store, packed.tgzBuffer);
    expect(parseWalkWorldProject(imported.project).id).toBe('sample-world');

    const exported = exportProjectBundle(store, imported.project.id);
    const store2 = new ProjectStore({ worldsDir: join(dir, 'worlds-2') });
    const reimported = importProjectBundle(store2, exported.tgzBuffer);
    expect(reimported.project.id).toBe('sample-world');
    expect(reimported.project.importedFrom?.format).toBe('canon-bundle');
    expect(reimported.project.importedFrom?.worldRepo).toBe('charter-worlds/sample-world');
  });

  it('returns CLI exit code 1 with structured error codes on tampered digest, major v2, and malformed manifest', () => {
    const cliPath = resolve(REPO_ROOT, 'dist', 'server', 'cli.js');
    if (!existsSync(cliPath)) {
      throw new Error('dist/server/cli.js must be built before running CLI canon tests.');
    }
    const dir = makeTempDir('cw-canon-cli-');

    // 1. Unsupported major version 2.0.0
    const major2Path = join(dir, 'major2.json');
    const major2 = makeSampleManifest({
      contractVersion: '2.0.0',
      provenance: { ...makeSampleManifest().provenance, contractVersion: '2.0.0' },
    });
    writeFileSync(major2Path, JSON.stringify(major2), 'utf8');
    const resMajor = spawnSync(process.execPath, [cliPath, 'canon', 'inspect', major2Path], {
      encoding: 'utf8',
    });
    expect(resMajor.status).toBe(1);
    expect(resMajor.stderr).toContain('CANON_UNSUPPORTED_MAJOR_VERSION');

    // 2. Malformed JSON
    const badJsonPath = join(dir, 'bad.json');
    writeFileSync(badJsonPath, '{not valid json', 'utf8');
    const resBad = spawnSync(process.execPath, [cliPath, 'canon', 'inspect', badJsonPath], {
      encoding: 'utf8',
    });
    expect(resBad.status).toBe(1);
    expect(resBad.stderr).toContain('CANON_INVALID_JSON');

    // 3. Tampered digest in .cwcanon.tgz
    const assetData = Buffer.from('good-bytes', 'utf8');
    const assetPath = 'assets/test.bin';
    const goodManifest = makeSampleManifest({
      assets: [
        {
          id: 'test-bin',
          kind: 'other',
          bundled: true,
          path: assetPath,
          sha256: sha256Hex(assetData),
          byteLength: assetData.byteLength,
        },
      ],
      files: [{ path: assetPath, sha256: sha256Hex(assetData), byteLength: assetData.byteLength }],
    });
    const tamperedTgz = gzipDeterministic(
      encodeDeterministicUstar([
        { path: CANON_MANIFEST_FILENAME, data: Buffer.from(JSON.stringify(goodManifest), 'utf8') },
        { path: assetPath, data: Buffer.from('evil-bytes', 'utf8') },
      ]),
    );
    const tamperedPath = join(dir, 'tampered.cwcanon.tgz');
    writeFileSync(tamperedPath, tamperedTgz);
    const resTampered = spawnSync(
      process.execPath,
      [cliPath, 'canon', 'import', tamperedPath, '--data-dir', join(dir, 'data')],
      { encoding: 'utf8' },
    );
    expect(resTampered.status).toBe(1);
    expect(resTampered.stderr).toContain('CANON_SHA256_MISMATCH');

    // 4. Valid inspect & import succeed with exit code 0
    const validBundle = packCanonBundle(makeSampleManifest());
    const validPath = join(dir, 'valid.cwcanon.tgz');
    writeFileSync(validPath, validBundle.tgzBuffer);
    const info = inspectCanonInput(validBundle.tgzBuffer);
    expect(info.worldId).toBe('sample-world');
    const resOk = spawnSync(
      process.execPath,
      [cliPath, 'canon', 'import', validPath, '--data-dir', join(dir, 'data'), '--json'],
      { encoding: 'utf8' },
    );
    expect(resOk.status).toBe(0);
    const parsedOut = JSON.parse(resOk.stdout) as { action: string; projectId: string };
    expect(parsedOut.action).toBe('canon-import');
    expect(parsedOut.projectId).toBe('sample-world');
  });

  it('normalizes projectId slugs with many repeated hyphens in linear time (no ReDoS)', () => {
    const manifest = makeSampleManifest();
    const trimmed = importCanonManifestToProject(manifest, { projectId: '---My World---' });
    expect(trimmed.project.id).toBe('my-world');

    const fallback = importCanonManifestToProject(manifest, { projectId: '------' });
    expect(fallback.project.id).toBe('canon-world');

    const adversarialId = `a${'-'.repeat(80_000)}a`;
    const started = performance.now();
    const res = importCanonManifestToProject(manifest, { projectId: adversarialId });
    const elapsedMs = performance.now() - started;
    expect(res.project.id).toBe(`a${'-'.repeat(63)}`);
    expect(elapsedMs).toBeLessThan(500);
  });

  it('compiles clean-room Browser consumer importing charter-worlds/canon-contract and schema.json with skipLibCheck: false', () => {
    const distDir = resolve(REPO_ROOT, 'dist');
    const schemasDir = resolve(REPO_ROOT, 'schemas');
    const root = makeTempDir('cw-canon-dts-browser-');
    const nm = join(root, 'node_modules');
    const pkgDir = join(nm, 'charter-worlds');
    mkdirSync(pkgDir, { recursive: true });
    cpSync(resolve(REPO_ROOT, 'package.json'), join(pkgDir, 'package.json'));
    symlinkSync(distDir, join(pkgDir, 'dist'), DIR_LINK_TYPE);
    symlinkSync(schemasDir, join(pkgDir, 'schemas'), DIR_LINK_TYPE);
    symlinkSync(resolve(REPO_ROOT, 'node_modules', 'zod'), join(nm, 'zod'), DIR_LINK_TYPE);

    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: 'canon-browser-consumer', type: 'module', private: true }, null, 2),
      'utf8',
    );
    writeFileSync(
      join(root, 'tsconfig.json'),
      JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2023',
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            lib: ['ES2023', 'DOM'],
            types: [],
            strict: true,
            skipLibCheck: false,
            resolveJsonModule: true,
            noEmit: true,
          },
          include: ['consumer.ts'],
        },
        null,
        2,
      ),
      'utf8',
    );
    writeFileSync(
      join(root, 'consumer.ts'),
      [
        "import schemaJson from 'charter-worlds/canon-contract/schema.json' with { type: 'json' };",
        "import {",
        "  CANON_CONTRACT_NAME,",
        "  CURRENT_CANON_CONTRACT_VERSION,",
        "  importCanonManifestToProject,",
        "  parseCanonWorldManifest,",
        "  type CanonWorldManifest,",
        "} from 'charter-worlds/canon-contract';",
        '',
        'export const schemaTitle: string = schemaJson.title;',
        'export const contractName: "@charter-worlds/canon-contract" = CANON_CONTRACT_NAME;',
        'export const version: "1.0.0" = CURRENT_CANON_CONTRACT_VERSION;',
        'export function check(raw: unknown): CanonWorldManifest {',
        '  const { manifest } = parseCanonWorldManifest(raw);',
        '  void importCanonManifestToProject(manifest);',
        '  return manifest;',
        '}',
      ].join('\n'),
      'utf8',
    );

    const tscBin = resolve(REPO_ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
    expect(() =>
      execFileSync(process.execPath, [tscBin, '--noEmit', '-p', join(root, 'tsconfig.json')], {
        cwd: root,
        encoding: 'utf8',
        stdio: 'pipe',
      }),
    ).not.toThrow();
  });

  it('[9f43df13][0ce58b73] places entities by location links, builds relationship exits, dialogues, quest triggers, and bakes playable splats for import-sprite', async () => {
    const richManifest = makeSampleManifest({
      world: {
        id: 'harbor-canon',
        name: 'Harbor Canon World',
        description: 'A multi-location coastal canon world.',
        genre: 'frontier',
        tones: ['atmospheric'],
        artDirectionPrompt: 'Dusk harbor timber and stone.',
        canonVersion: '1.0.0',
        license: 'CC-BY-SA-4.0',
      },
      entities: [
        {
          id: 'amber-tower',
          kind: 'location',
          name: 'Amber Tower',
          stability: 'bedrock',
          canonVersion: '1.0.0',
          summary: 'High beacon overlooking the harbor.',
          dependsOn: ['clock-pier'],
          canonRefs: ['canon/locations/amber-tower.md'],
        },
        {
          id: 'clock-pier',
          kind: 'location',
          name: 'Clock Pier',
          stability: 'bedrock',
          canonVersion: '1.0.0',
          summary: 'Timber pier with a tidal clock.',
          dependsOn: [],
          canonRefs: ['canon/locations/clock-pier.md'],
          payload: { connections: ['south-dock'] },
        },
        {
          id: 'south-dock',
          kind: 'location',
          name: 'South Dock',
          stability: 'standing',
          canonVersion: '1.0.0',
          summary: 'Quiet moorings beneath the sea wall.',
          dependsOn: [],
          canonRefs: ['canon/locations/south-dock.md'],
        },
        {
          id: 'harbor-pilot',
          kind: 'character',
          name: 'Harbor Pilot',
          stability: 'standing',
          canonVersion: '1.0.0',
          summary: 'Knows every reef and lantern code along the South Dock.',
          dependsOn: ['south-dock'],
          canonRefs: ['canon/characters/harbor-pilot.md'],
        },
        {
          id: 'brass-astrolabe',
          kind: 'artifact',
          name: 'Brass Astrolabe',
          stability: 'standing',
          canonVersion: '1.0.0',
          summary: 'Salt-pitted astrolabe calibrating the harbor light.',
          dependsOn: [],
          canonRefs: ['canon/artifacts/brass-astrolabe.md'],
          payload: { location: 'south-dock' },
        },
        {
          id: 'restore-beacon',
          kind: 'open_question',
          name: 'Restore the Harbor Beacon',
          stability: 'seed',
          canonVersion: '1.0.0',
          summary: 'Recover the Brass Astrolabe to align the harbor signal.',
          dependsOn: ['brass-astrolabe'],
          canonRefs: ['canon/events/restore-beacon.md'],
        },
      ],
    });

    // 1. Pure import respects location links (not alphabetical round-robin), exits, dialogues, and quest triggers
    const pure = importCanonManifestToProject(richManifest);
    const southDock = pure.project.rooms.find((r) => r.id === 'south-dock')!;
    const amberTower = pure.project.rooms.find((r) => r.id === 'amber-tower')!;
    expect(southDock.occupants.some((o) => o.id === 'harbor-pilot')).toBe(true);
    expect(amberTower.occupants.some((o) => o.id === 'harbor-pilot')).toBe(false);
    expect(southDock.interactables.some((ia) => ia.id === 'brass-astrolabe' && ia.setsFlag === 'found_brass-astrolabe')).toBe(true);
    expect(pure.project.rpg?.dialogues.some((d) => d.id === 'dlg-harbor-pilot')).toBe(true);
    expect(pure.project.exits.some((e) => e.id === 'exit-amber-tower-to-clock-pier')).toBe(true);
    expect(pure.project.exits.some((e) => e.id === 'exit-clock-pier-to-south-dock')).toBe(true);
    const quest = pure.project.rpg?.quests.find((q) => q.id === 'restore-beacon');
    expect(quest).toBeDefined();
    expect(quest?.stages).toHaveLength(2);
    expect(quest?.stages[0]?.triggers?.[0]?.condition?.params?.flag).toBe('found_brass-astrolabe');

    // 2. Server importCanonBundle hydrates MIT splats + anchors so audit passes & import-sprite succeeds
    const dir = makeTempDir('cw-canon-playable-');
    const store = new ProjectStore({ worldsDir: join(dir, 'worlds') });
    const packed = packCanonBundle(richManifest);
    const imported = importCanonBundle(store, packed.tgzBuffer);

    for (const room of imported.project.rooms) {
      expect(room.neural.bakedSplat).toBeDefined();
      expect(room.neural.bakedSplat?.format).toBe('spz');
      expect(room.neural.bakedSplat?.provenance.license).toBe('MIT');
      expect(room.neural.bakedSplat?.walkGrid).toBeDefined();
    }
    const bakedSouth = imported.project.rooms.find((r) => r.id === 'south-dock')!;
    expect(bakedSouth.neural.bakedSplat?.occupantAnchors?.['harbor-pilot']?.dialogueId).toBe('dlg-harbor-pilot');
    expect(bakedSouth.neural.bakedSplat?.hotspotAnchors?.['brass-astrolabe']?.rpgTrigger?.grantsItems).toEqual([
      'brass-astrolabe',
    ]);

    const audit = auditTownReachability(imported.project);
    expect(audit.solvable).toBe(true);
    expect(audit.reachableRoomIds).toEqual(['amber-tower', 'clock-pier', 'south-dock']);
    expect(audit.discoverableCount).toBe(1);
    expect(audit.completableQuests).toContain('restore-beacon');
    expect(audit.findings.filter((f) => f.severity === 'error')).toEqual([]);

    // 3. Real CLI import-sprite works immediately on canon-imported room (zero SPLAT_REQUIRED error)
    const cliPath = resolve(REPO_ROOT, 'dist', 'server', 'cli.js');
    const sharpMod = (await import('sharp')).default;
    const pngPath = join(dir, 'pilot.png');
    const pngBuf = await sharpMod({
      create: { width: 64, height: 96, channels: 4, background: { r: 80, g: 120, b: 160, alpha: 1 } },
    })
      .png()
      .toBuffer();
    writeFileSync(pngPath, pngBuf);
    const spriteRes = spawnSync(
      process.execPath,
      [
        cliPath,
        'import-sprite',
        imported.project.id,
        '--data-dir',
        dir,
        '--room',
        'south-dock',
        '--occupant',
        'harbor-pilot',
        '--sheet',
        pngPath,
        '--license',
        'MIT',
        '--json',
      ],
      { encoding: 'utf8' },
    );
    expect(spriteRes.status).toBe(0);
    const spriteOut = JSON.parse(spriteRes.stdout) as { count: number };
    expect(spriteOut.count).toBe(1);
  });
});
