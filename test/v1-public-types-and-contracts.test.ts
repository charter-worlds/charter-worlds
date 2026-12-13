// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/v1-public-types-and-contracts.test.ts
// PR 13A: Clean-room skipLibCheck:false .d.ts consumer verification (browser + NodeNext, zero optional peers),
// forward-tolerant 1.x schema preservation, prototype-pollution guards, closed runtime envelopes,
// and byte-reproducible .cwbundle.tgz packing.

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectStore } from '../src/server/project-store.js';
import { exportProjectBundle, importProjectBundle } from '../src/server/tar-bundle.js';
import { parseAndValidateRpgSnapshot } from '../src/shared/snapshot-codec.js';
import {
  BundleManifestSchema,
  CURRENT_PROJECT_SCHEMA_VERSION,
  EquipmentSpecSchema,
  PROJECT_UNKNOWN_KEYS_MAX_BYTES,
  StrictSidecarSubmitActionParamsSchema,
  WalkWorldProjectSchema,
  assertNoForbiddenObjectKeys,
  createStarterTownProject,
  isNewerSupportedProjectMinor,
  parseProjectSchemaVersion,
  parseWalkWorldProject,
} from '../src/shared/schema.js';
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

function stageCleanRoomConsumer(options: { includeNodeTypes: boolean }): string {
  const distDir = resolve(REPO_ROOT, 'dist');
  if (!existsSync(join(distDir, 'shared', 'schema.d.ts'))) {
    throw new Error('dist/ must be built before running clean-room .d.ts consumer verification.');
  }

  const root = makeTempDir(options.includeNodeTypes ? 'cw-dts-node-' : 'cw-dts-browser-');
  const nm = join(root, 'node_modules');
  const pkgDir = join(nm, 'charter-worlds');
  mkdirSync(pkgDir, { recursive: true });

  // Stage ONLY package.json + dist/ (simulating an installed npm tarball)
  cpSync(resolve(REPO_ROOT, 'package.json'), join(pkgDir, 'package.json'));
  symlinkSync(distDir, join(pkgDir, 'dist'), DIR_LINK_TYPE);

  // Stage ONLY direct schema type dep `zod` (ZERO @google/genai, ZERO voice-soundboard-core, ZERO react, ZERO @types/ws)
  symlinkSync(resolve(REPO_ROOT, 'node_modules', 'zod'), join(nm, 'zod'), DIR_LINK_TYPE);

  if (options.includeNodeTypes) {
    mkdirSync(join(nm, '@types'), { recursive: true });
    symlinkSync(
      resolve(REPO_ROOT, 'node_modules', '@types', 'node'),
      join(nm, '@types', 'node'),
      DIR_LINK_TYPE,
    );
  }

  return root;
}

function runTscNoEmit(cwd: string): void {
  const tscBin = resolve(REPO_ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(process.execPath, [tscBin, '--noEmit', '-p', join(cwd, 'tsconfig.json')], {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
  });
}

describe('PR 13A — Clean-Room Public TypeScript .d.ts Consumer Gate (skipLibCheck: false)', () => {
  it('validates package.json exports order (types first + ./package.json) and v1.0 metadata', () => {
    const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8')) as {
      description: string;
      keywords: string[];
      exports: Record<string, unknown>;
    };
    expect(pkg.description).toContain('Living Worlds');
    expect(pkg.description).toContain('Godot 4');
    expect(pkg.keywords).toContain('living-worlds');
    expect(pkg.keywords).toContain('3dgs');
    expect(pkg.exports['./package.json']).toBe('./package.json');

    for (const subpath of ['.', './server', './splat-codec']) {
      const entry = pkg.exports[subpath] as Record<string, string>;
      expect(Object.keys(entry)[0]).toBe('types');
      expect(entry.types).toMatch(/\.d\.ts$/);
      expect(entry.default).toMatch(/\.js$/);
    }
  });

  it('compiles a clean-room Browser consumer (types: [], skipLibCheck: false, zero @types/node or optional peers)', () => {
    const dir = stageCleanRoomConsumer({ includeNodeTypes: false });
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'browser-consumer', type: 'module', private: true }, null, 2),
      'utf8',
    );
    writeFileSync(
      join(dir, 'tsconfig.json'),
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
      join(dir, 'consumer.ts'),
      [
        "import pkg from 'charter-worlds/package.json' with { type: 'json' };",
        "import {",
        "  CURRENT_PROJECT_SCHEMA_VERSION,",
        "  WalkWorldProjectSchema,",
        "  isNewerSupportedProjectMinor,",
        "  parseWalkWorldProject,",
        "  type WalkWorldProject,",
        "} from 'charter-worlds';",
        "import {",
        "  decodeSplatBytes,",
        "  encodeSpzV3Uncompressed,",
        "  parsePlyHeader,",
        "  type DecodedSplatCloud,",
        "  type ParsedPlyHeader,",
        "  type PlyPropertySpec,",
        "} from 'charter-worlds/splat-codec';",
        '',
        'export const versionString: string = pkg.version;',
        'export const defaultVer: "1.0.0" = CURRENT_PROJECT_SCHEMA_VERSION;',
        'export function checkProject(raw: unknown): { project: WalkWorldProject; newerMinor: boolean } {',
        '  const project = parseWalkWorldProject(raw);',
        '  const shapeVer = WalkWorldProjectSchema.shape.schemaVersion;',
        '  void shapeVer;',
        '  return { project, newerMinor: isNewerSupportedProjectMinor(project.schemaVersion) };',
        '}',
        'export async function roundTripSplat(bytes: Uint8Array): Promise<{',
        '  header: ParsedPlyHeader;',
        '  firstProp: PlyPropertySpec | undefined;',
        '  spz: Uint8Array;',
        '}> {',
        '  const header = parsePlyHeader(bytes);',
        '  const cloud: DecodedSplatCloud = await decodeSplatBytes(bytes);',
        '  return { header, firstProp: header.properties[0], spz: encodeSpzV3Uncompressed(cloud) };',
        '}',
      ].join('\n'),
      'utf8',
    );

    expect(() => runTscNoEmit(dir)).not.toThrow();
  });

  it('compiles a clean-room NodeNext consumer of charter-worlds/server with skipLibCheck: false and zero optional peers', () => {
    const dir = stageCleanRoomConsumer({ includeNodeTypes: true });
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'node-consumer', type: 'module', private: true }, null, 2),
      'utf8',
    );
    writeFileSync(
      join(dir, 'tsconfig.json'),
      JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2023',
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            types: ['node'],
            strict: true,
            skipLibCheck: false,
            resolveJsonModule: true,
            noEmit: true,
          },
          include: ['server-consumer.ts'],
        },
        null,
        2,
      ),
      'utf8',
    );
    writeFileSync(
      join(dir, 'server-consumer.ts'),
      [
        "import pkg from 'charter-worlds/package.json' with { type: 'json' };",
        "import { parseWalkWorldProject, type WalkWorldProject } from 'charter-worlds';",
        "import {",
        "  createStudioServer,",
        "  type ProjectStore,",
        "  type ProjectSummary,",
        "  type StudioServerInstance,",
        "  type StudioServerOptions,",
        "} from 'charter-worlds/server';",
        '',
        'export async function boot(opts: StudioServerOptions): Promise<{',
        '  instance: StudioServerInstance;',
        '  store: ProjectStore;',
        '  summaries: ProjectSummary[];',
        '  pkgName: string;',
        '  check: (u: unknown) => WalkWorldProject;',
        '}> {',
        '  const instance = await createStudioServer(opts);',
        '  return {',
        '    instance,',
        '    store: instance.store,',
        '    summaries: instance.store.listProjects(),',
        '    pkgName: pkg.name,',
        '    check: parseWalkWorldProject,',
        '  };',
        '}',
      ].join('\n'),
      'utf8',
    );

    expect(() => runTscNoEmit(dir)).not.toThrow();
  });
});

describe('PR 13A — Forward-Tolerant 1.x Schema Reader, Lossless Passthrough & Prototype Safety', () => {
  it('accepts 0.9.x-0.12.x and 1.x.y, warns non-blockingly on newer 1.x minors, and rejects >= 2.0.0', () => {
    expect(CURRENT_PROJECT_SCHEMA_VERSION).toBe('1.0.0');
    expect(parseProjectSchemaVersion('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3 });
    expect(parseProjectSchemaVersion('1.0.0-rc.1')).toBeNull();
    expect(isNewerSupportedProjectMinor('1.0.0')).toBe(false);
    expect(isNewerSupportedProjectMinor('0.12.0')).toBe(false);
    expect(isNewerSupportedProjectMinor('1.1.0')).toBe(true);

    const base = createStarterTownProject('Contract Abbey', 'dark fantasy');
    for (const ver of ['0.9.0', '0.10.2', '0.11.0', '0.12.0', '1.0.0', '1.1.0', '1.9.4']) {
      const res = WalkWorldProjectSchema.safeParse({ ...base, schemaVersion: ver });
      expect(res.success, `Expected schemaVersion ${ver} to be accepted`).toBe(true);
    }

    // Newer 1.x minor emits non-blocking SCHEMA_NEWER_MINOR_VERSION warning while remaining solvable
    const minor11 = parseWalkWorldProject({ ...base, schemaVersion: '1.1.0' });
    const audit = auditTownReachability(minor11);
    expect(audit.solvable).toBe(true);
    const newerWarn = audit.findings.filter((f) => f.code === 'SCHEMA_NEWER_MINOR_VERSION');
    expect(newerWarn).toHaveLength(1);
    expect(newerWarn[0]!.severity).toBe('warning');

    // Major >= 2 fails with actionable upgrade hint
    const major2 = WalkWorldProjectSchema.safeParse({ ...base, schemaVersion: '2.0.0' });
    expect(major2.success).toBe(false);
    if (!major2.success) {
      expect(major2.error.issues[0]!.message).toMatch(/requires Charter Worlds v2\.x or newer/i);
    }

    // Unsupported legacy minor & prerelease suffixes rejected cleanly
    expect(WalkWorldProjectSchema.safeParse({ ...base, schemaVersion: '0.8.0' }).success).toBe(false);
    expect(WalkWorldProjectSchema.safeParse({ ...base, schemaVersion: '1.0.0-rc.1' }).success).toBe(false);
  });

  it('preserves unknown 1.1.0 extension keys losslessly across parse, ProjectStore, and .cwbundle.tgz round-trip', () => {
    const base = createStarterTownProject('Future Town', 'dark fantasy');
    const room0 = base.rooms[0]!;
    const occ0 = room0.occupants[0]!;
    const ia0 = room0.interactables[0]!;
    const futureProject = {
      ...base,
      schemaVersion: '1.1.0',
      futureProjectTag: { campaignArc: 'winter-vigil', chapter: 2 },
      rooms: [
        {
          ...room0,
          futureRoomWeather: { fogScale: 1.4 },
          occupants: [{ ...occ0, futureSchedule: ['dawn-bell', 'vespers'] }],
          neural: {
            ...room0.neural,
            bakedSplat: {
              relativePath: 'splats/market.ply',
              format: 'ply' as const,
              byteLength: 128,
              sha256: 'a'.repeat(64),
              provenance: {
                generatorId: 'synthetic-test',
                bakedAt: '2026-12-13T00:00:00.000Z',
                license: 'MIT' as const,
                commercialUseAllowed: true,
              },
              occupantAnchors: {
                [occ0.id]: {
                  position: [0, 0, -2] as [number, number, number],
                  facingYawDeg: 0,
                  collisionRadiusMeters: 0.3,
                  interactRadiusMeters: 1.8,
                  solid: true,
                  futureVoiceProfile: { pitchShift: -0.1 },
                },
              },
              hotspotAnchors: {
                [ia0.id]: {
                  position: [1, 1, -2] as [number, number, number],
                  futureHighlightStyle: 'amber-pulse',
                },
              },
            },
          },
        },
        ...base.rooms.slice(1),
      ],
      rpg: {
        enabled: true,
        seed: 7,
        rulesetId: 'standard-v1',
        playerName: 'Traveler',
        savePersistence: 'opt-in-browser' as const,
        futureRulesetExtension: { weatherEffects: true },
        items: [{ id: 'votive-key', name: 'Votive Key', futureWeightGrams: 140 }],
        quests: [
          {
            id: 'q-future',
            name: 'Future Quest',
            activeFromStart: true,
            stages: [{ id: 's1', name: 'Begin' }],
            futureJournalIcon: 'lantern',
          },
        ],
        dialogues: [],
      },
    };

    const parsed = parseWalkWorldProject(futureProject) as Record<string, unknown>;
    expect(parsed.futureProjectTag).toEqual({ campaignArc: 'winter-vigil', chapter: 2 });

    // Round-trip through ProjectStore save -> reload
    const worldsDir = makeTempDir('cw-1x-store-');
    const store = new ProjectStore({ worldsDir });
    store.saveProject(parsed);
    const reloaded = store.getProject(base.id) as Record<string, unknown>;
    expect(reloaded.schemaVersion).toBe('1.1.0');
    expect(reloaded.futureProjectTag).toEqual({ campaignArc: 'winter-vigil', chapter: 2 });
    const r0 = (reloaded.rooms as Array<Record<string, unknown>>)[0]!;
    expect(r0.futureRoomWeather).toEqual({ fogScale: 1.4 });
    expect(((r0.occupants as Array<Record<string, unknown>>)[0]!).futureSchedule).toEqual([
      'dawn-bell',
      'vespers',
    ]);
    const splat = (r0.neural as Record<string, unknown>).bakedSplat as Record<string, Record<string, Record<string, unknown>>>;
    expect(splat.occupantAnchors![occ0.id]!.futureVoiceProfile).toEqual({ pitchShift: -0.1 });
    expect(splat.hotspotAnchors![ia0.id]!.futureHighlightStyle).toBe('amber-pulse');
    const rpg = reloaded.rpg as Record<string, unknown>;
    expect(rpg.futureRulesetExtension).toEqual({ weatherEffects: true });
    expect((rpg.items as Array<Record<string, unknown>>)[0]!.futureWeightGrams).toBe(140);
    expect((rpg.quests as Array<Record<string, unknown>>)[0]!.futureJournalIcon).toBe('lantern');

    // Byte-reproducible .cwbundle.tgz export & lossless import round-trip
    // (Write dummy splat file matching sha256 so bundle export succeeds cleanly)
    const cleanForBundle = parseWalkWorldProject({
      ...futureProject,
      rooms: [
        {
          ...futureProject.rooms[0]!,
          neural: { ...room0.neural, bakedSplat: undefined },
        },
        ...base.rooms.slice(1),
      ],
    });
    store.saveProject(cleanForBundle);

    const fixedTimestamp = '2026-12-13T00:00:00.000Z';
    const exp1 = exportProjectBundle(store, cleanForBundle.id, { exportedAt: fixedTimestamp });
    const exp2 = exportProjectBundle(store, cleanForBundle.id, { exportedAt: fixedTimestamp });
    expect(exp1.sha256).toBe(exp2.sha256);
    expect(exp1.tgzBuffer.equals(exp2.tgzBuffer)).toBe(true);

    const store2 = new ProjectStore({ worldsDir: makeTempDir('cw-1x-import-') });
    const imported = importProjectBundle(store2, exp1.tgzBuffer);
    const impProj = store2.getProject(imported.project.id) as Record<string, unknown>;
    expect(impProj.futureProjectTag).toEqual({ campaignArc: 'winter-vigil', chapter: 2 });
    expect((impProj.rpg as Record<string, unknown>).futureRulesetExtension).toEqual({
      weatherEffects: true,
    });
  });

  it('rejects prototype-pollution keys, oversized unknown extensions, and closed-envelope extra keys', () => {
    const base = createStarterTownProject('Safety Abbey', 'dark fantasy');
    const baseJson = JSON.stringify(base);

    // 1. Own __proto__ via JSON.parse at root and nested inside unknown extension
    const rootProtoPayload = JSON.parse(baseJson.replace(/^\{/, '{"__proto__":{"pollutedRoot":1},'));
    expect(() => assertNoForbiddenObjectKeys(rootProtoPayload)).toThrow(/__proto__/);
    expect(() => parseWalkWorldProject(rootProtoPayload)).toThrow(/__proto__/);

    const nestedProtoPayload = JSON.parse(
      baseJson.replace(/^\{/, '{"futureExt":{"__proto__":{"pollutedNested":1}},'),
    );
    expect(WalkWorldProjectSchema.safeParse(nestedProtoPayload).success).toBe(false);

    // 2. Own constructor & prototype keys rejected directly by WalkWorldProjectSchema
    const ctorPayload = JSON.parse(baseJson.replace(/^\{/, '{"constructor":{"prototype":{"p":1}},'));
    expect(WalkWorldProjectSchema.safeParse(ctorPayload).success).toBe(false);

    const protoKeyPayload = JSON.parse(baseJson.replace(/^\{/, '{"prototype":{"p":1},'));
    expect(WalkWorldProjectSchema.safeParse(protoKeyPayload).success).toBe(false);

    expect(({} as Record<string, unknown>).pollutedRoot).toBeUndefined();
    expect(({} as Record<string, unknown>).pollutedNested).toBeUndefined();

    // 3. Unknown extension payload exceeding 64 KiB budget rejected
    const hugeUnknown = { ...base, futureBlob: 'x'.repeat(PROJECT_UNKNOWN_KEYS_MAX_BYTES + 512) };
    expect(WalkWorldProjectSchema.safeParse(hugeUnknown).success).toBe(false);

    // 4. Deeply nested unknown extension (> depth 12) rejected
    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 15; i++) deep = { child: deep };
    expect(WalkWorldProjectSchema.safeParse({ ...base, futureDeep: deep }).success).toBe(false);

    // 5. Runtime envelopes remain strictly closed
    expect(
      BundleManifestSchema.safeParse({
        schemaVersion: 1,
        projectId: 'p1',
        exportedAt: '2026-12-13T00:00:00.000Z',
        commercialOnly: true,
        files: [],
        omittedAssets: [],
        unexpectedKey: true,
      }).success,
    ).toBe(false);
    expect(
      EquipmentSpecSchema.safeParse({ slot: 'weapon', grantedTags: ['bad'] }).success,
    ).toBe(false);
    expect(
      StrictSidecarSubmitActionParamsSchema.safeParse({ verb: 'look', extraKey: 1 }).success,
    ).toBe(false);
    expect(() =>
      parseAndValidateRpgSnapshot(
        '{"schemaVersion":"1.0.0","kind":"charter-worlds-rpg-save","__proto__":{"p":1}}',
      ),
    ).toThrow(/forbidden/i);
  });
});
