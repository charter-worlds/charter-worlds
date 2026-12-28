// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CanonImportError,
  importFromCharterCanon,
  parseCanonMarkdown,
} from '../src/shared/canon-importer.js';
import { WalkWorldProjectSchema } from '../src/shared/schema.js';
import { auditTownReachability } from '../src/shared/town-audit.js';
import {
  importCharterCanonFromDir,
  loadCanonRecordsFromDir,
} from '../src/server/canon-loader.js';
import { runCli } from '../src/server/cli.js';
import { PathContainmentError, resolveContainedPath } from '../src/server/path-guard.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'fixtures/chapel-threshold.json');
const HESPERIA_DIR = '/app/hesperia';

const tempDirs: string[] = [];
const runningServers: StudioServerInstance[] = [];

function makeTempDir(prefix = 'charter-canon-test-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeMinimalCanonFixture(rootDir: string): void {
  const canonDir = join(rootDir, 'canon');
  mkdirSync(join(canonDir, 'locations'), { recursive: true });
  mkdirSync(join(canonDir, 'characters'), { recursive: true });
  mkdirSync(join(canonDir, 'artifacts'), { recursive: true });
  mkdirSync(join(canonDir, 'factions'), { recursive: true });
  mkdirSync(join(canonDir, 'events'), { recursive: true });
  mkdirSync(join(canonDir, 'open-questions'), { recursive: true });

  writeFileSync(
    join(canonDir, 'locations', 'the-under-city.md'),
    `---
id: the-under-city
type: location
stability: bedrock
canon_version: 1.0.0
situates: >-
  The corroded lower districts beneath the towers — wet concrete, sodium light,
  and lived-in salvage.
name: The Under-City
axis: vertical-stratum
stratum: null
hazards: [soured-air]
visual:
  palette: ["#7a4a2b", "#c8862f"]
  establishing_read: >-
    Vertical, stacked, and wet. Catwalks and salvage bridges strung between
    rust-streaked concrete.
  light: Warm amber highlights against deep low-key chiaroscuro.
  materials: "Rust, wet concrete, salvaged plate."
  cleanliness: corroded
  neon_permitted: false
visual_contract:
  must_have:
  - id: stacked-wet
    text: vertical stacked under-city with catwalks and wet concrete
    check: image_verify
    register: env
  never_tokens:
  - glossy neon cyberpunk
  - pristine chrome
never:
  - "never clean; cleanliness reads as menace"
  - "never neon on bodies"
relationships:
  - target_id: the-towers
    edge_type: borders
  - target_id: rust-communion
    edge_type: contains
---

# The Under-City
Prose body here.
`,
    'utf8',
  );

  writeFileSync(
    join(canonDir, 'locations', 'the-towers.md'),
    `---
id: the-towers
type: location
stability: bedrock
canon_version: 1.0.0
situates: >-
  Sealed upper spires overlooking the smog layer, pristine and menacing.
name: The Towers
axis: vertical-stratum
stratum: null
visual:
  palette: ["#d8e2e8", "#1a2026"]
  establishing_read: >-
    Glass and steel spires rising above the haze in cold white light.
  light: Cold clinical white wash.
  materials: "Sealed glass, brushed alloy."
  cleanliness: sealed-clean
never:
  - "never warm or welcoming"
relationships:
  - target_id: the-under-city
    edge_type: borders
---
`,
    'utf8',
  );

  // Isolated location with no edges — must be bridged to starting room
  writeFileSync(
    join(canonDir, 'locations', 'the-polar-front.md'),
    `---
id: the-polar-front
type: location
stability: standing
canon_version: 1.0.0
situates: >-
  A frozen shelf beyond the unshielded reaches where cold metal cracks.
name: The Polar Front
axis: horizontal-region
stratum: null
visual:
  palette: ["#8fa3b0", "#1b242c"]
  establishing_read: >-
    Wind-scoured ice ridges under a pale unshielded sky.
  light: Pale flat horizon light.
  materials: "Ice, frost-rimed steel."
  cleanliness: wilderness
never:
  - "never lush foliage"
---
`,
    'utf8',
  );

  writeFileSync(
    join(canonDir, 'factions', 'rust-communion.md'),
    `---
id: rust-communion
type: faction
stability: bedrock
canon_version: 1.0.0
situates: The under-city empathy faith built from salvaged Gen-1 technology.
name: The Rust Communion
scale: under-city-bloc
creed: Empathy is grace, not a defect.
never:
  - "never candle-lit cathedral gloom"
relationships:
  - target_id: the-under-city
    edge_type: lives-in
---
`,
    'utf8',
  );

  writeFileSync(
    join(canonDir, 'characters', 'stillwater.md'),
    `---
id: stillwater
type: character
stability: standing
canon_version: 1.0.0
situates: A calm Gen-1 android keeper tending the Communion niche.
name: Stillwater
narrative_weight: principal-candidate
lineage: gen-1
faction_standing:
  - faction: rust-communion
    standing: core
visual:
  silhouette_cue: worn plated shoulders
  palette: ["#7a4a2b", "#c8862f"]
  attire: oil-stained rag shawl over corroded torso plating
  build: plated-standard
  chassis_condition: corroded
  art_lane: cast_portrait
narrative:
  essence: Quiet archivist of shared memory.
  wound: Decommissioned with the first wave.
  angle: Measures truth by what people carry for each other.
  pressures:
    - Keeping the shunt-circle unbroken during the cull.
  voice:
    - "Sit down. The light here is even enough to see each other."
  relationships:
    - target_id: the-under-city
      edge_type: works-at
signature_features:
  - corroded copper shoulder plate
  - bound wire coil at collar
never:
  - "never hooded cultist framing"
---
`,
    'utf8',
  );

  writeFileSync(
    join(canonDir, 'artifacts', 'machine-martyr-cross.md'),
    `---
id: machine-martyr-cross
type: artifact
stability: bedrock
canon_version: 1.0.0
situates: The Rust Communion holy symbol of welded struts and a memory-core.
name: The Machine Martyr-Cross
kind: relic
what_it_is: >-
  Two salvaged structural struts welded at a crossing with a scored memory-core bolted at the center.
significance: >-
  Holds the faith's two martyrs in one salvaged object.
held_by: [rust-communion]
visual:
  palette: ["#7a4a2b", "#16140f"]
  read_at_a_glance: Rough welded struts wrapped in bound wire and oil-dark rag.
  materials: "Salvaged welded struts, bound wire, oil-stained rag."
  scale: "Chest-high in a shrine."
forbidden_inputs:
  - "Christian crucifix — no corpus, no INRI"
  - "gold, silver, gemstones"
never:
  - "never ornamented"
---
`,
    'utf8',
  );

  writeFileSync(
    join(canonDir, 'events', 'the-decommissioning.md'),
    `---
id: the-decommissioning
type: event
stability: bedrock
canon_version: 1.0.0
situates: The order that dumped Gen-1 beneath the towers.
name: The Decommissioning
---
`,
    'utf8',
  );

  writeFileSync(
    join(canonDir, 'open-questions', 'who-wins.md'),
    `---
id: who-wins
type: open_question
stability: bedrock
canon_version: 1.0.0
situates: Intentionally unanswered ending question.
---
`,
    'utf8',
  );
}

afterEach(async () => {
  while (runningServers.length > 0) {
    await runningServers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

describe('YAML frontmatter parser (parseCanonMarkdown)', () => {
  it('parses folded/literal blocks, multiline plain scalars, flow arrays, nested maps, and sequences', () => {
    const md = `---
id: sample-location
type: location
canon_version: 1.2.3
stratum: null
neon_permitted: false
count: 42
situates: A multiline plain scalar
  that continues on the next line
  without a folded indicator.
summary: >-
  Folded paragraph line one
  and line two.
notes: |-
  Line A
  Line B
tags:
  ["rust", "wet concrete", "sodium"]
meta: { tier: 2, active: true }
relationships:
- target_id: other-room
  edge_type: borders
depends_on:
- alpha
- beta
---

# Sample Location
Body text.
`;
    const rec = parseCanonMarkdown(md, 'locations/sample-location.md');
    expect(rec.id).toBe('sample-location');
    expect(rec.type).toBe('location');
    expect(rec.canon_version).toBe('1.2.3');
    expect(rec.stratum).toBeNull();
    expect(rec.neon_permitted).toBe(false);
    expect(rec.count).toBe(42);
    expect(rec.situates).toBe(
      'A multiline plain scalar that continues on the next line without a folded indicator.',
    );
    expect(rec.summary).toBe('Folded paragraph line one and line two.');
    expect(rec.notes).toBe('Line A\nLine B');
    expect(rec.tags).toEqual(['rust', 'wet concrete', 'sodium']);
    expect(rec.meta).toEqual({ tier: 2, active: true });
    expect(rec.relationships).toEqual([{ target_id: 'other-room', edge_type: 'borders' }]);
    expect(rec.depends_on).toEqual(['alpha', 'beta']);
    expect(rec._body).toContain('# Sample Location');
  });

  it('throws CanonImportError on missing delimiters or missing id/type', () => {
    expect(() => parseCanonMarkdown('')).toThrow(CanonImportError);
    expect(() => parseCanonMarkdown('# No frontmatter', 'bad.md')).toThrow(CanonImportError);
    expect(() => parseCanonMarkdown('---\nname: Missing ID\n---\n', 'missing.md')).toThrow(
      CanonImportError,
    );
    expect(() => parseCanonMarkdown('---\n- item1\n- item2\n---\n', 'seq.md')).toThrow(
      CanonImportError,
    );
    expect(() => parseCanonMarkdown('---\nnot_a_mapping_line\n---\n', 'invalid.md')).toThrow(
      CanonImportError,
    );
  });

  it('handles quoted escapes, comments, empty/multiline flows, block chomping, and sequence blocks', () => {
    const md = `---
# Leading comment
id: edge-yaml # inline comment
type: location
single_quoted: 'it''s a ''test'''
double_quoted: "line1\\nline2\\r\\t\\"quote\\"\\\\slash\\/uni\\u0041\\uZZZZ\\x"
empty_arr: []
empty_obj: {}
nested_flow: { items: ['a''b', "c\\"d", [1, 2]], empty: {} }
multiline_flow: [
  "alpha",
  # comment inside flow
  'beta'
]
clipped_fold: >
  First paragraph

  Second paragraph
kept_literal: |+
  Raw line 1

  Raw line 2

plain_with_blank: Start plain
  continued line

  after blank
seq_blocks:
  - >-
    Folded item line one
    line two
  -
    nested_key: nested_val
  - 'single''quoted'
---
`;
    const rec = parseCanonMarkdown(md, 'locations/edge-yaml.md');
    expect(rec.id).toBe('edge-yaml');
    expect(rec.single_quoted).toBe("it's a 'test'");
    expect(rec.double_quoted).toBe('line1\nline2\r\t"quote"\\slash/uniA\\uZZZZx');
    expect(rec.empty_arr).toEqual([]);
    expect(rec.empty_obj).toEqual({});
    expect(rec.nested_flow).toEqual({ items: ["a'b", 'c"d', [1, 2]], empty: {} });
    expect(rec.multiline_flow).toEqual(['alpha', 'beta']);
    expect(rec.clipped_fold).toBe('First paragraph\nSecond paragraph\n');
    expect(rec.kept_literal).toBe('Raw line 1\n\nRaw line 2\n\n');
    expect(rec.plain_with_blank).toBe('Start plain continued line after blank');
    expect(rec.seq_blocks).toEqual([
      'Folded item line one line two',
      { nested_key: 'nested_val' },
      "single'quoted",
    ]);
  });
});

describe('Pure Charter canon importer (importFromCharterCanon)', () => {
  it('maps locations, bidirectional exits, isolated-component bridges, occupants, interactables, and negativePromptHints deterministically', () => {
    const dir = makeTempDir();
    writeMinimalCanonFixture(dir);

    const first = importCharterCanonFromDir(dir, { projectId: 'test-canon', name: 'Test Canon' });
    const second = importCharterCanonFromDir(dir, { projectId: 'test-canon', name: 'Test Canon' });

    expect(() => WalkWorldProjectSchema.parse(first.project)).not.toThrow();
    expect(first.project.importedFrom?.format).toBe('charter-canon');
    expect(first.project.importedFrom?.canonVersion).toBe('1.0.0');
    expect(first.project.importedFrom?.worldForgeVersion).toBeUndefined();

    // Determinism across repeated imports (modulo importedAt timestamp)
    expect(first.project.rooms).toEqual(second.project.rooms);
    expect(first.project.exits).toEqual(second.project.exits);
    expect(first.project.districts).toEqual(second.project.districts);

    // All 3 locations mapped and reachable (including isolated polar-front bridged to under-city)
    expect(first.project.rooms.map((r) => r.id)).toEqual([
      'the-polar-front',
      'the-towers',
      'the-under-city',
    ]);
    const audit = auditTownReachability(first.project);
    expect(audit.solvable).toBe(true);
    expect(audit.findings.filter((f) => f.severity === 'error')).toHaveLength(0);
    expect(first.report.simplified.some((s) => s.includes('isolated location component'))).toBe(true);

    // Character placed in the-under-city with faction metadata
    const underCity = first.project.rooms.find((r) => r.id === 'the-under-city')!;
    expect(underCity.occupants).toHaveLength(1);
    expect(underCity.occupants[0]?.id).toBe('stillwater');
    expect(underCity.occupants[0]?.faction).toBe('The Rust Communion');
    expect(underCity.occupants[0]?.greetingDialogue).toContain('light here is even');

    // Artifact placed in the-under-city via held_by -> rust-communion -> the-under-city
    expect(underCity.interactables).toHaveLength(1);
    expect(underCity.interactables[0]?.id).toBe('machine-martyr-cross');
    expect(underCity.interactables[0]?.inspectText).toContain('salvaged structural struts');
    expect(underCity.interactables[0]?.visualPrompt).toContain('Rough welded struts');

    // Negative prompt guardrails preserved from never, forbidden_inputs, and visual_contract.never_tokens
    const negHints = underCity.neural.negativePromptHints ?? [];
    expect(negHints).toContain('never clean; cleanliness reads as menace');
    expect(negHints).toContain('glossy neon cyberpunk');
    expect(negHints).toContain('Christian crucifix — no corpus, no INRI');
    expect(negHints).toContain('never candle-lit cathedral gloom');
    expect(negHints).toContain('never hooded cultist framing');
    expect(first.project.artDirectionPrompt).toContain('Strict negative guardrails:');

    // Unmapped canon types explicitly reported in fidelity.dropped
    expect(first.report.dropped.some((d) => d.startsWith('event (1'))).toBe(true);
    expect(first.report.dropped.some((d) => d.startsWith('open_question (1'))).toBe(true);
  });

  it('throws CANON_EMPTY_LOCATIONS when canon has no location records', () => {
    expect(() =>
      importFromCharterCanon({
        records: [{ id: 'evt-1', type: 'event', name: 'Only Event' }],
      }),
    ).toThrowError(CanonImportError);

    try {
      importFromCharterCanon({ records: [] });
    } catch (err) {
      expect(err).toBeInstanceOf(CanonImportError);
      expect((err as CanonImportError).code).toBe('CANON_EMPTY_LOCATIONS');
    }
  });

  it('enforces path-guard containment and blocks escaping symlinks in canon-loader', () => {
    const dir = makeTempDir();
    writeMinimalCanonFixture(dir);
    const outsideDir = makeTempDir('charter-outside-');
    const outsideFile = join(outsideDir, 'secret.md');
    writeFileSync(outsideFile, '---\nid: secret\ntype: location\n---\n', 'utf8');
    symlinkSync(outsideFile, join(dir, 'canon', 'locations', 'escaped.md'));

    expect(() => loadCanonRecordsFromDir(dir)).toThrow(PathContainmentError);
  });

  it('validates canon-loader paths, filters dotfiles/docs/non-md, and loads direct canon dirs', () => {
    expect(() => loadCanonRecordsFromDir('')).toThrow(CanonImportError);
    expect(() => loadCanonRecordsFromDir(join(tmpdir(), 'definitely-missing-canon-dir-xyz'))).toThrow(
      CanonImportError,
    );

    const dir = makeTempDir('charter-direct-canon-');
    const filePath = join(dir, 'not-a-dir.txt');
    writeFileSync(filePath, 'hello', 'utf8');
    expect(() => loadCanonRecordsFromDir(filePath)).toThrow(CanonImportError);

    // Direct canon directory (no nested canon/ subdirectory) with root docs, hidden dirs, skipped dirs, non-md
    const directDir = makeTempDir('charter-flat-canon-');
    mkdirSync(join(directDir, '.hidden'), { recursive: true });
    mkdirSync(join(directDir, 'node_modules'), { recursive: true });
    mkdirSync(join(directDir, 'locations'), { recursive: true });
    writeFileSync(join(directDir, 'README.md'), '# Ignored root doc\n', 'utf8');
    writeFileSync(join(directDir, 'notes.txt'), 'ignored non-md', 'utf8');
    writeFileSync(join(directDir, '.hidden', 'secret.md'), '---\nid: hidden\ntype: location\n---\n', 'utf8');
    writeFileSync(join(directDir, 'node_modules', 'pkg.md'), '---\nid: pkg\ntype: location\n---\n', 'utf8');
    writeFileSync(
      join(directDir, 'locations', 'gate-plaza.md'),
      '---\nid: gate-plaza\ntype: location\nname: Gate Plaza\naxis: vertical-stratum\nsituates: Entry plaza.\n---\n',
      'utf8',
    );

    const imported = importCharterCanonFromDir(directDir);
    expect(imported.fileCount).toBe(1);
    expect(imported.project.rooms).toHaveLength(1);
    expect(imported.project.rooms[0]?.id).toBe('gate-plaza');
  });

  it('covers landmark/stratum hierarchy, hazards, character/artifact placement fallbacks, roles, seeds, and invalid inputs', () => {
    expect(() => importFromCharterCanon(null as unknown as { records: [] })).toThrow(CanonImportError);
    expect(() =>
      importFromCharterCanon({ records: ['bad' as unknown as { id: string; type: string }] }),
    ).toThrow(CanonImportError);
    expect(() =>
      importFromCharterCanon({ records: [{ id: '', type: 'location' }] }),
    ).toThrow(CanonImportError);
    expect(() =>
      importFromCharterCanon({ files: [{ path: 'bad.md', content: 123 as unknown as string }] }),
    ).toThrow(CanonImportError);

    const res = importFromCharterCanon({
      records: [
        {
          id: 'main-road-stratum',
          type: 'location',
          name: 'Main Road Stratum',
          axis: 'vertical-stratum',
          hazards: ['acid-mist', 'unknown-hazard'],
          visual: { light: 'deep night shadow' },
          relationships: [
            { target_id: 'main-road-stratum', edge_type: 'borders' }, // self-edge ignored
            { target_id: 'char-reverse', edge_type: 'contains' },
            { target_id: 'art-reverse', edge_type: 'contains' },
            { target_id: 'gate-landmark', edge_type: 'contains' },
          ],
          seeds: ['seed-one'],
        },
        {
          id: 'safe-zone-region',
          type: 'location',
          axis: 'horizontal-region',
          situates: 'Quiet safe zone alcove.',
        },
        {
          id: 'gate-landmark',
          type: 'location',
          axis: 'landmark',
          stratum: 'main-road-stratum',
          situates: 'Narrow passage beneath the iron gate.',
        },
        {
          id: 'orphan-landmark',
          type: 'location',
          axis: 'landmark',
          situates: 'Standalone watchtower outside any stratum.',
        },
        {
          id: 'acid-mist',
          type: 'hazard',
          name: 'Acid Mist',
          situates: 'Corrosive fog that pits exposed steel.',
        },
        {
          id: 'salvage-guild',
          type: 'faction',
          name: 'Salvage Guild',
          hazard_profile: { survivable_regions: ['safe-zone-region'] },
        },
        {
          id: 'char-reverse',
          type: 'character',
          situates: 'Broker and merchant of salvage scrip.',
          visual: { signature_prop: 'brass ledger' },
          forbidden_inputs: ['chrome visor'],
          visual_contract: { never_tokens: ['neon trim'] },
          never: ['never smiling'],
          relationships: [{ target_id: 'salvage-guild', edge_type: 'member-of-faction' }],
        },
        {
          id: 'char-depends',
          type: 'character',
          name: 'Warden Kael',
          situates: 'Strict enforcer and patrol guard.',
          depends_on: ['gate-landmark'],
        },
        {
          id: 'char-faction-fallback',
          type: 'character',
          lineage: 'gen-2',
          stance_on_debate: { pole: 'cold-equation' },
          faction_standing: [{ faction: 'salvage-guild', standing: 'ally' }],
        },
        {
          id: 'char-start-fallback',
          type: 'character',
          situates: 'Wandering resident with no location edge.',
        },
        {
          id: 'art-reverse',
          type: 'artifact',
          kind: 'record',
        },
        {
          id: 'art-rel',
          type: 'artifact',
          kind: 'tool',
          relationships: [{ target_id: 'gate-landmark', edge_type: 'located-at' }],
        },
        {
          id: 'art-held-loc',
          type: 'artifact',
          held_by: ['safe-zone-region'],
        },
        {
          id: 'art-held-char',
          type: 'artifact',
          held_by: ['char-depends'],
        },
        {
          id: 'art-depends',
          type: 'artifact',
          depends_on: ['orphan-landmark'],
        },
        {
          id: 'art-start-fallback',
          type: 'artifact',
        },
        { id: 'evt-1', type: 'event' },
        { id: 'evt-2', type: 'event' },
      ],
    });

    expect(() => WalkWorldProjectSchema.parse(res.project)).not.toThrow();
    expect(res.project.rooms).toHaveLength(4);
    expect(res.project.districts?.find((d) => d.id === 'safe-zone-region')?.safety).toBe('safe');
    expect(res.project.rooms.find((r) => r.id === 'gate-landmark')?.scaleKind).toBe('corridor');
    expect(res.project.rooms.find((r) => r.id === 'gate-landmark')?.districtId).toBe('main-road-stratum');
    expect(res.report.kept.some((k) => k.includes('hazard'))).toBe(true);
    expect(res.report.dropped.some((d) => d.includes('event (2 canon records'))).toBe(true);
    expect(res.report.dropped.some((d) => d.includes('seeds (1'))).toBe(true);

    const allOccupants = res.project.rooms.flatMap((r) => r.occupants);
    expect(allOccupants.find((o) => o.id === 'char-reverse')?.role).toBe('merchant');
    expect(allOccupants.find((o) => o.id === 'char-reverse')?.faction).toBe('Salvage Guild');
    expect(allOccupants.find((o) => o.id === 'char-depends')?.role).toBe('guard');
    expect(allOccupants.find((o) => o.id === 'char-faction-fallback')?.role).toBe('guard');
    expect(allOccupants.find((o) => o.id === 'char-start-fallback')?.role).toBe('npc');

    const allInteractables = res.project.rooms.flatMap((r) => r.interactables);
    expect(allInteractables.find((i) => i.id === 'art-reverse')?.iconKind).toBe('clue');
    expect(allInteractables.find((i) => i.id === 'art-rel')?.iconKind).toBe('inspect');
    expect(allInteractables).toHaveLength(6);
  });

  it('imports real Hesperia canon repository when present with zero audit errors', () => {
    if (!existsSync(join(HESPERIA_DIR, 'canon', 'locations'))) return;
    const imported = importCharterCanonFromDir(HESPERIA_DIR);
    expect(() => WalkWorldProjectSchema.parse(imported.project)).not.toThrow();
    expect(imported.fileCount).toBe(115);
    expect(imported.project.rooms).toHaveLength(14);
    const totalOccupants = imported.project.rooms.reduce((sum, r) => sum + r.occupants.length, 0);
    const totalInteractables = imported.project.rooms.reduce((sum, r) => sum + r.interactables.length, 0);
    expect(totalOccupants).toBe(58);
    expect(totalInteractables).toBe(7);

    for (const room of imported.project.rooms) {
      expect((room.neural.negativePromptHints ?? []).length).toBeGreaterThan(0);
    }

    const audit = auditTownReachability(imported.project);
    expect(audit.solvable).toBe(true);
    expect(audit.findings.filter((f) => f.severity === 'error')).toHaveLength(0);
  });
});

describe('Studio HTTP POST /api/projects/import-canon', () => {
  it('returns 200 with { project, report, compiledRooms } and 400 on invalid/empty canon payloads', async () => {
    const ws = makeTempDir();
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(ws, 'worlds'),
      ledgerPath: join(ws, 'spend-ledger.json'),
    });
    runningServers.push(srv);

    // 400 on empty payload
    const badRes = await fetch(`${srv.url}/api/projects/import-canon`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Charter-Token': srv.csrfToken,
      },
      body: JSON.stringify({ records: [] }),
    });
    expect(badRes.status).toBe(400);

    // 400 on canon with zero locations
    const noLocRes = await fetch(`${srv.url}/api/projects/import-canon`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Charter-Token': srv.csrfToken,
      },
      body: JSON.stringify({ records: [{ id: 'ev-1', type: 'event' }] }),
    });
    expect(noLocRes.status).toBe(400);

    // 200 on valid Markdown files[] payload
    const okRes = await fetch(`${srv.url}/api/projects/import-canon`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Charter-Token': srv.csrfToken,
      },
      body: JSON.stringify({
        projectId: 'api-canon-test',
        name: 'API Canon Test',
        files: [
          {
            path: 'locations/hub.md',
            content: `---
id: hub-room
type: location
canon_version: 1.0.0
name: Hub Room
axis: vertical-stratum
situates: Central test hub for API import verification.
visual:
  establishing_read: Weathered concrete hub with warm amber highlights.
never:
  - "never sterile white"
---
`,
          },
        ],
      }),
    });
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as {
      project: { id: string; importedFrom?: { format: string } };
      report: { kept: string[]; simplified: string[]; dropped: string[] };
      compiledRooms: Record<string, unknown>;
    };
    expect(body.project.id).toBe('api-canon-test');
    expect(body.project.importedFrom?.format).toBe('charter-canon');
    expect(body.report.kept.length).toBeGreaterThan(0);
    expect(body.compiledRooms['hub-room']).toBeDefined();
  });
});

describe('CLI import-canon and import-wf subcommands', () => {
  it('imports a Charter canon directory offline via CLI --json and passes audit', async () => {
    const canonDir = makeTempDir('charter-cli-canon-');
    const dataDir = makeTempDir('charter-cli-data-');
    writeMinimalCanonFixture(canonDir);

    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((msg?: unknown) => {
      logs.push(String(msg ?? ''));
    });

    await runCli(['import-canon', canonDir, '--data-dir', dataDir, '--project-id', 'my-canon', '--json']);
    const importOut = JSON.parse(logs.pop()!) as {
      project: { id: string; rooms: unknown[]; importedFrom?: { format: string } };
      report: { kept: string[]; simplified: string[]; dropped: string[] };
      audit: { ok: boolean; solvable: boolean; errorCount: number };
    };
    expect(importOut.project.id).toBe('my-canon');
    expect(importOut.project.importedFrom?.format).toBe('charter-canon');
    expect(importOut.project.rooms).toHaveLength(3);
    expect(importOut.audit.ok).toBe(true);
    expect(importOut.audit.solvable).toBe(true);
    expect(importOut.audit.errorCount).toBe(0);

    // Run audit subcommand against saved project
    await runCli(['audit', 'my-canon', '--data-dir', dataDir, '--json']);
    const auditOut = JSON.parse(logs.pop()!) as { ok: boolean; solvable: boolean; errorCount: number };
    expect(auditOut.ok).toBe(true);
    expect(auditOut.solvable).toBe(true);
    expect(auditOut.errorCount).toBe(0);
  });

  it('imports fixtures/chapel-threshold.json offline via import-wf --json matching HTTP output', async () => {
    const dataDir = makeTempDir('charter-cli-wf-');
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((msg?: unknown) => {
      logs.push(String(msg ?? ''));
    });

    await runCli(['import-wf', CHAPEL_FIXTURE_PATH, '--data-dir', dataDir, '--json']);
    const out = JSON.parse(logs.pop()!) as {
      project: { id: string; rooms: unknown[]; importedFrom?: { format: string } };
      report: { kept: string[]; simplified: string[]; dropped: string[] };
      compiledRooms: Record<string, unknown>;
    };
    expect(out.project.id).toBe('chapel-threshold');
    expect(out.project.importedFrom?.format).toBe('world-forge');
    expect(out.project.rooms).toHaveLength(5);
    expect(out.report.kept.length).toBeGreaterThan(0);
    expect(out.compiledRooms['chapel-entrance']).toBeDefined();
  });

  it('handles pathological repeated spaces and dashes in linear time (no ReDoS)', () => {
    const baseDir = makeTempDir('charter-redos-');
    // Still blocks Windows reserved device names with trailing dots/spaces
    expect(() => resolveContainedPath(baseDir, 'CON.   ')).toThrow(PathContainmentError);
    expect(() => resolveContainedPath(baseDir, 'nul..')).toThrow(PathContainmentError);

    // 40,000 spaces followed by a char previously took ~3s with /[. ]+$/
    const t0 = performance.now();
    const resolved = resolveContainedPath(baseDir, `${' '.repeat(40_000)}a`);
    const pathGuardMs = performance.now() - t0;
    expect(resolved.endsWith('a')).toBe(true);
    expect(pathGuardMs).toBeLessThan(200);

    // 40,000 dashes in slugifyId previously used polynomial /^-+|-+$/g
    const t1 = performance.now();
    const res = importFromCharterCanon({
      projectId: `${'-'.repeat(20_000)}my-world${'-'.repeat(20_000)}`,
      records: [
        {
          id: 'hub',
          type: 'location',
          name: 'Hub',
          axis: 'vertical-stratum',
          situates: 'Test hub.',
        },
      ],
    });
    const slugMs = performance.now() - t1;
    expect(res.project.id).toBe('my-world');
    expect(slugMs).toBeLessThan(200);
  });
});
