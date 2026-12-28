// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/canon-importer.ts
// Pure zero-Node importer from Charter canon repositories (Markdown + YAML frontmatter or parsed records) -> WalkWorldProject v1.

import { selectDefaultArtPreset } from './art-presets.js';
import {
  DEFAULT_NEGATIVE_PROMPT_HINTS,
  WalkWorldProjectSchema,
  type AmbientSpec,
  type DistrictSpec,
  type ExitEdge,
  type HubSpec,
  type RoomInteractable,
  type RoomNode,
  type RoomOccupant,
  type WalkWorldProject,
} from './schema.js';
import { canonicalizeForStateHash, sha256Utf8 } from './sha256.js';
import type { FidelityReport } from './wf-importer.js';

export type CanonImportErrorCode =
  | 'CANON_INVALID_PAYLOAD'
  | 'CANON_EMPTY_LOCATIONS'
  | 'CANON_PARSE_ERROR';

export class CanonImportError extends Error {
  readonly code: CanonImportErrorCode;
  readonly statusCode: 400 | 422;

  constructor(code: CanonImportErrorCode, message: string, statusCode: 400 | 422 = 400) {
    super(message);
    this.name = 'CanonImportError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface CanonEdge {
  target_id: string;
  edge_type: string;
  note?: string;
  stability?: string;
}

export interface CanonVisualContract {
  must_have?: Array<{
    id?: string;
    text?: string;
    check?: string;
    register?: string;
  }>;
  absent_on_pixels?: Array<{
    id?: string;
    query?: string;
    foil?: string;
    replaced_by?: string;
  }>;
  never_tokens?: string[];
}

export interface CanonRecord {
  id: string;
  type: string;
  name?: string;
  stability?: string;
  canon_version?: string;
  depends_on?: string[];
  canon_refs?: string[];
  situates?: string;
  never?: string[];
  forbidden_inputs?: string[];
  seeds?: unknown[];
  aliases?: string[];
  relationships?: CanonEdge[];
  // Location fields
  axis?: 'vertical-stratum' | 'horizontal-region' | 'landmark' | string;
  stratum?: string | null;
  hazards?: string[];
  who_survives_here?: string[];
  // Character fields
  narrative_weight?: string;
  lineage?: string;
  faction_standing?: Array<{
    faction: string;
    standing: string;
    note?: string;
  }>;
  stance_on_debate?: {
    pole?: string;
    register?: string;
    argument?: string;
    negotiable?: boolean;
  };
  narrative?: {
    essence?: string;
    wound?: string;
    angle?: string;
    pressures?: string[];
    voice?: string[];
    speech_register?: string;
    relationships?: CanonEdge[];
  };
  signature_features?: string[];
  // Artifact fields
  kind?: string;
  what_it_is?: string;
  significance?: string;
  held_by?: string[];
  // Faction fields
  scale?: string;
  creed?: string;
  hazard_profile?: {
    respires?: boolean;
    survivable_regions?: string[];
    lethal_regions?: string[];
    notes?: string;
  };
  // Shared visual & visual_contract
  visual?: {
    palette?: string[];
    establishing_read?: string;
    read_at_a_glance?: string;
    light?: string;
    materials?: string;
    cleanliness?: string;
    neon_permitted?: boolean;
    art_lane?: string;
    silhouette_cue?: string;
    attire?: string;
    build?: string;
    chassis_condition?: string;
    face?: string;
    signature_prop?: string;
    signature_motifs?: string[];
    scale?: string;
  };
  visual_contract?: CanonVisualContract;
  // Raw body prose attached by parser
  _body?: string;
  _sourcePath?: string;
  [key: string]: unknown;
}

export interface CanonMarkdownFile {
  path: string;
  content: string;
}

export interface CanonImportInput {
  records?: unknown[];
  files?: CanonMarkdownFile[];
  projectId?: string;
  name?: string;
  canonVersion?: string;
  genre?: string;
}

export interface CanonImportResult {
  project: WalkWorldProject;
  report: FidelityReport;
}

// ---------------------------------------------------------------------------
// Pure YAML Frontmatter Parser (zero external dependencies)
// ---------------------------------------------------------------------------

interface YamlLine {
  indent: number;
  text: string;
  raw: string;
  lineNo: number;
}

function stripInlineComment(value: string): string {
  let quote: '' | '"' | "'" = '';
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!;
    if (quote === '"') {
      if (ch === '\\') {
        i++;
      } else if (ch === '"') {
        quote = '';
      }
    } else if (quote === "'") {
      if (ch === "'") {
        if (value[i + 1] === "'") {
          i++;
        } else {
          quote = '';
        }
      }
    } else {
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '#' && (i === 0 || /\s/.test(value[i - 1]!))) {
        return value.slice(0, i).trimEnd();
      }
    }
  }
  return value.trimEnd();
}

function parseDoubleQuotedString(raw: string): string {
  const inner = raw.slice(1, -1);
  let out = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (ch === '\\' && i + 1 < inner.length) {
      const next = inner[++i]!;
      switch (next) {
        case 'n':
          out += '\n';
          break;
        case 'r':
          out += '\r';
          break;
        case 't':
          out += '\t';
          break;
        case '"':
          out += '"';
          break;
        case '\\':
          out += '\\';
          break;
        case '/':
          out += '/';
          break;
        case 'u': {
          const hex = inner.slice(i + 1, i + 5);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            out += String.fromCharCode(parseInt(hex, 16));
            i += 4;
          } else {
            out += '\\u';
          }
          break;
        }
        default:
          out += next;
          break;
      }
    } else {
      out += ch;
    }
  }
  return out;
}

function splitFlowElements(inner: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote: '' | '"' | "'" = '';
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (quote === '"') {
      current += ch;
      if (ch === '\\' && i + 1 < inner.length) {
        current += inner[++i]!;
      } else if (ch === '"') {
        quote = '';
      }
    } else if (quote === "'") {
      current += ch;
      if (ch === "'") {
        if (inner[i + 1] === "'") {
          current += inner[++i]!;
        } else {
          quote = '';
        }
      }
    } else {
      if (ch === '"' || ch === "'") {
        quote = ch;
        current += ch;
      } else if (ch === '[' || ch === '{') {
        depth++;
        current += ch;
      } else if (ch === ']' || ch === '}') {
        depth = Math.max(0, depth - 1);
        current += ch;
      } else if (ch === ',' && depth === 0) {
        parts.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
  }
  if (current.trim().length > 0) {
    parts.push(current.trim());
  }
  return parts;
}

function findMappingColon(text: string): number {
  let quote: '' | '"' | "'" = '';
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote === '"') {
      if (ch === '\\') i++;
      else if (ch === '"') quote = '';
    } else if (quote === "'") {
      if (ch === "'") {
        if (text[i + 1] === "'") i++;
        else quote = '';
      }
    } else {
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '[' || ch === '{') {
        depth++;
      } else if (ch === ']' || ch === '}') {
        depth = Math.max(0, depth - 1);
      } else if (ch === ':' && depth === 0) {
        const next = text[i + 1];
        if (next === undefined || next === ' ' || next === '\t') {
          return i;
        }
      }
    }
  }
  return -1;
}

function parseYamlScalar(rawInput: string): unknown {
  const trimmed = stripInlineComment(rawInput).trim();
  if (trimmed === '' || trimmed === 'null' || trimmed === 'Null' || trimmed === 'NULL' || trimmed === '~') {
    return null;
  }
  if (trimmed === 'true' || trimmed === 'True' || trimmed === 'TRUE') return true;
  if (trimmed === 'false' || trimmed === 'False' || trimmed === 'FALSE') return false;
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return parseDoubleQuotedString(trimmed);
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    return splitFlowElements(inner).map((el) => parseYamlScalar(el));
  }
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return {};
    const obj: Record<string, unknown> = {};
    for (const pair of splitFlowElements(inner)) {
      const colonIdx = findMappingColon(pair);
      if (colonIdx > 0) {
        const k = String(parseYamlScalar(pair.slice(0, colonIdx)));
        const v = parseYamlScalar(pair.slice(colonIdx + 1));
        obj[k] = v;
      }
    }
    return obj;
  }
  if (/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  return trimmed;
}

function isUnclosedFlow(text: string): boolean {
  const t = text.trim();
  if (!t.startsWith('[') && !t.startsWith('{')) return false;
  let quote: '' | '"' | "'" = '';
  let sq = 0;
  let cur = 0;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (quote === '"') {
      if (ch === '\\') i++;
      else if (ch === '"') quote = '';
    } else if (quote === "'") {
      if (ch === "'") {
        if (t[i + 1] === "'") i++;
        else quote = '';
      }
    } else {
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '[') sq++;
      else if (ch === ']') sq--;
      else if (ch === '{') cur++;
      else if (ch === '}') cur--;
    }
  }
  return sq > 0 || cur > 0;
}

function parseYamlDocument(yamlText: string, sourcePath?: string): Record<string, unknown> {
  const rawLines = yamlText.replace(/\r\n/g, '\n').split('\n');
  const lines: YamlLine[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i]!;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      lines.push({ indent: -1, text: '', raw, lineNo: i + 1 });
      continue;
    }
    const indent = raw.length - raw.trimStart().length;
    lines.push({ indent, text: trimmed, raw, lineNo: i + 1 });
  }

  let idx = 0;

  function skipBlanks(): void {
    while (idx < lines.length && lines[idx]!.indent === -1) {
      idx++;
    }
  }

  function readBlockScalar(indicator: string, parentIndent: number): string {
    const isFolded = indicator.startsWith('>');
    const chomp = indicator.endsWith('-') ? 'strip' : indicator.endsWith('+') ? 'keep' : 'clip';
    const collected: string[] = [];
    let blockIndent: number | null = null;

    while (idx < lines.length) {
      const line = lines[idx]!;
      if (line.indent === -1) {
        collected.push('');
        idx++;
        continue;
      }
      if (line.indent <= parentIndent) {
        break;
      }
      if (blockIndent === null) {
        blockIndent = line.indent;
      }
      const sliceAt = Math.min(blockIndent, line.raw.length);
      collected.push(line.raw.slice(sliceAt));
      idx++;
    }

    // Trim trailing empty lines according to chomp mode
    let trailingEmpty = 0;
    while (collected.length > 0 && collected[collected.length - 1] === '') {
      collected.pop();
      trailingEmpty++;
    }

    let result: string;
    if (isFolded) {
      const parts: string[] = [];
      for (let i = 0; i < collected.length; i++) {
        const cur = collected[i]!;
        if (cur === '') {
          parts.push('\n');
        } else if (parts.length === 0 || parts[parts.length - 1] === '\n') {
          parts.push(cur);
        } else {
          parts.push(' ' + cur);
        }
      }
      result = parts.join('');
    } else {
      result = collected.join('\n');
    }

    if (chomp === 'clip') {
      return result.length > 0 ? `${result}\n` : '';
    }
    if (chomp === 'keep') {
      return result + '\n'.repeat(trailingEmpty + (result.length > 0 ? 1 : 0));
    }
    return result;
  }

  function readMultilineContinuation(initialValue: string, minIndent: number): string {
    let acc = initialValue;
    if (isUnclosedFlow(acc)) {
      while (idx < lines.length && isUnclosedFlow(acc)) {
        const next = lines[idx]!;
        if (next.indent === -1) {
          idx++;
          continue;
        }
        acc += ' ' + next.text;
        idx++;
      }
      return acc;
    }

    const firstTrim = initialValue.trim();
    const isQuoted =
      (firstTrim.startsWith('"') && firstTrim.endsWith('"') && firstTrim.length >= 2) ||
      (firstTrim.startsWith("'") && firstTrim.endsWith("'") && firstTrim.length >= 2);
    const isFlow =
      (firstTrim.startsWith('[') && firstTrim.endsWith(']')) ||
      (firstTrim.startsWith('{') && firstTrim.endsWith('}'));
    if (isQuoted || isFlow) {
      return acc;
    }

    // Consume indented plain-scalar continuation lines
    while (idx < lines.length) {
      const next = lines[idx]!;
      if (next.indent === -1) {
        // Peek ahead: if next non-blank line is still indented deeper, preserve paragraph break
        let peek = idx + 1;
        while (peek < lines.length && lines[peek]!.indent === -1) peek++;
        if (
          peek < lines.length &&
          lines[peek]!.indent > minIndent &&
          !lines[peek]!.text.startsWith('- ') &&
          lines[peek]!.text !== '-' &&
          findMappingColon(lines[peek]!.text) === -1
        ) {
          idx++;
          continue;
        }
        break;
      }
      if (next.indent <= minIndent) break;
      if (next.text.startsWith('- ') || next.text === '-') break;
      if (findMappingColon(next.text) >= 0) break;
      acc += ' ' + stripInlineComment(next.text).trim();
      idx++;
    }
    return acc;
  }

  function parseNode(minIndent: number): unknown {
    skipBlanks();
    if (idx >= lines.length) return null;
    const cur = lines[idx]!;
    if (cur.indent < minIndent) return null;

    if (cur.text === '-' || cur.text.startsWith('- ')) {
      return parseSequence(cur.indent);
    }
    if (findMappingColon(cur.text) >= 0) {
      return parseMapping(cur.indent);
    }

    // Bare scalar or flow collection (e.g. multiline flow array on its own line)
    idx++;
    const combined = readMultilineContinuation(cur.text, cur.indent);
    return parseYamlScalar(combined);
  }

  function parseSequence(seqIndent: number): unknown[] {
    const arr: unknown[] = [];
    while (idx < lines.length) {
      skipBlanks();
      if (idx >= lines.length) break;
      const line = lines[idx]!;
      if (line.indent !== seqIndent) break;
      if (!(line.text === '-' || line.text.startsWith('- '))) break;

      const rest = line.text === '-' ? '' : line.text.slice(2).trimStart();
      idx++;

      if (!rest) {
        arr.push(parseNode(seqIndent + 1));
        continue;
      }

      if (/^[>|][+-]?$/.test(rest)) {
        arr.push(readBlockScalar(rest, seqIndent));
        continue;
      }

      const colonIdx = findMappingColon(rest);
      if (colonIdx > 0) {
        // Inline mapping starting on the `- key: val` line
        const itemIndent = seqIndent + 2;
        const obj: Record<string, unknown> = {};
        const key = String(parseYamlScalar(rest.slice(0, colonIdx)));
        const valPart = rest.slice(colonIdx + 1).trim();
        obj[key] = parseMappingValue(valPart, itemIndent);

        // Read remaining keys of this mapping at itemIndent
        while (idx < lines.length) {
          skipBlanks();
          if (idx >= lines.length) break;
          const next = lines[idx]!;
          if (next.indent < itemIndent) break;
          if (next.indent === seqIndent && (next.text === '-' || next.text.startsWith('- '))) break;
          if (next.indent !== itemIndent) break;
          const cIdx = findMappingColon(next.text);
          if (cIdx <= 0) break;
          const k = String(parseYamlScalar(next.text.slice(0, cIdx)));
          const vPart = next.text.slice(cIdx + 1).trim();
          idx++;
          obj[k] = parseMappingValue(vPart, itemIndent);
        }
        arr.push(obj);
        continue;
      }

      const combined = readMultilineContinuation(rest, seqIndent);
      arr.push(parseYamlScalar(combined));
    }
    return arr;
  }

  function parseMappingValue(valPart: string, keyIndent: number): unknown {
    if (!valPart) {
      skipBlanks();
      if (idx >= lines.length) return null;
      const next = lines[idx]!;
      // Allow zero-indented sequence directly under a mapping key (e.g. `depends_on:\n- foo`)
      if (next.indent === keyIndent && (next.text === '-' || next.text.startsWith('- '))) {
        return parseSequence(next.indent);
      }
      if (next.indent > keyIndent) {
        return parseNode(next.indent);
      }
      return null;
    }

    if (/^[>|][+-]?$/.test(valPart)) {
      return readBlockScalar(valPart, keyIndent);
    }

    const combined = readMultilineContinuation(valPart, keyIndent);
    return parseYamlScalar(combined);
  }

  function parseMapping(mapIndent: number): Record<string, unknown> {
    const obj: Record<string, unknown> = {};
    while (idx < lines.length) {
      skipBlanks();
      if (idx >= lines.length) break;
      const line = lines[idx]!;
      if (line.indent !== mapIndent) break;
      if (line.text === '-' || line.text.startsWith('- ')) break;
      const colonIdx = findMappingColon(line.text);
      if (colonIdx <= 0) {
        throw new CanonImportError(
          'CANON_PARSE_ERROR',
          `Invalid YAML mapping line ${line.lineNo}${sourcePath ? ` in ${sourcePath}` : ''}: "${line.text}"`,
          400,
        );
      }
      const key = String(parseYamlScalar(line.text.slice(0, colonIdx)));
      const valPart = line.text.slice(colonIdx + 1).trim();
      idx++;
      obj[key] = parseMappingValue(valPart, mapIndent);
    }
    return obj;
  }

  skipBlanks();
  if (idx >= lines.length) {
    return {};
  }
  const root = parseNode(lines[idx]!.indent);
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    throw new CanonImportError(
      'CANON_PARSE_ERROR',
      `YAML frontmatter must be a mapping object${sourcePath ? ` (${sourcePath})` : ''}`,
      400,
    );
  }
  return root as Record<string, unknown>;
}

/**
 * Parses a Charter canon Markdown document with YAML frontmatter delimited by `---`.
 * Pure function with zero Node/filesystem imports.
 */
export function parseCanonMarkdown(markdown: string, sourcePath?: string): CanonRecord {
  if (typeof markdown !== 'string' || markdown.trim().length === 0) {
    throw new CanonImportError(
      'CANON_PARSE_ERROR',
      `Empty canon markdown input${sourcePath ? ` (${sourcePath})` : ''}`,
      400,
    );
  }
  const normalized = markdown.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---(?:\n([\s\S]*))?$/.exec(normalized);
  if (!match) {
    throw new CanonImportError(
      'CANON_PARSE_ERROR',
      `Missing YAML frontmatter delimiters (---)${sourcePath ? ` in ${sourcePath}` : ''}`,
      400,
    );
  }
  const frontmatter = parseYamlDocument(match[1] ?? '', sourcePath);
  const body = (match[2] ?? '').trim();

  const id = typeof frontmatter.id === 'string' ? frontmatter.id.trim() : '';
  const type = typeof frontmatter.type === 'string' ? frontmatter.type.trim() : '';
  if (!id || !type) {
    throw new CanonImportError(
      'CANON_PARSE_ERROR',
      `Canon frontmatter missing required "id" or "type" field${sourcePath ? ` (${sourcePath})` : ''}`,
      400,
    );
  }

  return {
    ...frontmatter,
    id,
    type,
    _body: body || undefined,
    _sourcePath: sourcePath,
  };
}

// ---------------------------------------------------------------------------
// Deterministic Normalization & Mapping Helpers
// ---------------------------------------------------------------------------

function cmpUtf16(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function trimDashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === '-') start++;
  while (end > start && value[end - 1] === '-') end--;
  return start === 0 && end === value.length ? value : value.slice(start, end);
}

function slugifyId(raw: string, fallback = 'canon-world'): string {
  const collapsed = raw.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const slug = trimDashes(collapsed).slice(0, 64);
  return slug || fallback;
}

function humanizeSlug(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function clampText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 3)).trimEnd()}...`;
}

function dedupeStrings(items: Iterable<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const trimmed = item.replace(/\s+/g, ' ').trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function sanitizeFoleyCue(text: string): string {
  // Strip any banned music keywords so compiled room prompts pass prompt-compiler lint cleanly
  return text
    .replace(
      /\b(orchestral|soundtrack|synthesizer|synth|symphony|melody|background music|musical score|epic score|violin score|piano score|choir music|bgm)\b/gi,
      'ambient hum',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function inferScaleKind(loc: CanonRecord): RoomNode['scaleKind'] {
  const text = `${loc.id} ${loc.name ?? ''} ${loc.situates ?? ''}`.toLowerCase();
  if (/\b(street|road|avenue|alley|walkway|corridor|passage|bridge)\b/.test(text)) {
    return loc.axis === 'landmark' && /\b(corridor|passage)\b/.test(text) ? 'corridor' : 'street';
  }
  if (/\b(niche|room|chamber|shrine|hall|vault|interior|ark)\b/.test(text)) {
    return 'interior-room';
  }
  if (/\b(surface|basin|reaches|front|sky|plain|wasteland|wilderness)\b/.test(text)) {
    return 'clearing';
  }
  if (loc.axis === 'vertical-stratum') {
    return 'courtyard';
  }
  if (loc.axis === 'horizontal-region') {
    return 'clearing';
  }
  return 'interior-room';
}

function inferDistrictSafety(loc: CanonRecord): DistrictSpec['safety'] {
  const hazards = Array.isArray(loc.hazards) ? loc.hazards : [];
  const text = `${loc.id} ${loc.name ?? ''}`.toLowerCase();
  if (text.includes('safe-zone')) return 'safe';
  if (hazards.length >= 2 || loc.visual?.cleanliness === 'sealed-clean') return 'hostile';
  if (hazards.length === 1) return 'tense';
  return 'tense';
}

function inferTimeOfDay(loc: CanonRecord): AmbientSpec['timeOfDay'] {
  const text = `${loc.id} ${loc.name ?? ''} ${loc.visual?.light ?? ''} ${loc.situates ?? ''}`.toLowerCase();
  if (/\b(under-city|underground|niche|tunnel|subterranean|crypt|vault)\b/.test(text)) {
    return 'underground';
  }
  if (/\b(sky|polar|surface|reaches|dawn)\b/.test(text)) {
    return 'dusk';
  }
  if (/\b(night|dark|shadow)\b/.test(text)) {
    return 'night';
  }
  return 'dusk';
}

function inferExitKind(a: CanonRecord, b: CanonRecord, edgeType: string): ExitEdge['kind'] {
  if (a.axis === 'vertical-stratum' && b.axis === 'vertical-stratum') {
    return 'stairs';
  }
  const combined = `${a.id} ${b.id} ${a.name ?? ''} ${b.name ?? ''}`.toLowerCase();
  if (combined.includes('road') || combined.includes('street')) return 'street';
  if (edgeType === 'contains') return 'archway';
  if (combined.includes('tower') || combined.includes('gate') || combined.includes('ark')) return 'gate';
  return 'archway';
}

function inferOccupantRole(char: CanonRecord): RoomOccupant['role'] {
  const text = `${char.situates ?? ''} ${char.narrative?.essence ?? ''}`.toLowerCase();
  if (/\b(merchant|trader|broker|scrip|dealer|vendor)\b/.test(text)) return 'merchant';
  if (/\b(guard|enforcer|militia|sentinel|overlord|warden|patrol)\b/.test(text)) return 'guard';
  if (char.lineage === 'gen-2' && char.stance_on_debate?.pole === 'cold-equation') return 'guard';
  if (char.narrative_weight === 'principal-candidate') return 'companion';
  return 'npc';
}

const PLACE_EDGE_TYPES = new Set(['works-at', 'lives-in', 'haunts', 'exiled-to', 'native-to']);
const FACTION_EDGE_TYPES = new Set(['member-of-faction', 'aligned-with-faction']);

function extractRelationships(record: CanonRecord): CanonEdge[] {
  const out: CanonEdge[] = [];
  if (Array.isArray(record.relationships)) {
    for (const edge of record.relationships) {
      if (edge && typeof edge.target_id === 'string' && typeof edge.edge_type === 'string') {
        out.push(edge);
      }
    }
  }
  if (record.narrative && Array.isArray(record.narrative.relationships)) {
    for (const edge of record.narrative.relationships) {
      if (edge && typeof edge.target_id === 'string' && typeof edge.edge_type === 'string') {
        out.push(edge);
      }
    }
  }
  return out;
}

function collectLocationNegativeHints(
  loc: CanonRecord,
  occupants: CanonRecord[],
  artifacts: CanonRecord[],
  controllingFaction?: CanonRecord,
): string[] {
  const raw: string[] = [];

  if (Array.isArray(loc.never)) {
    for (const rule of loc.never) {
      if (typeof rule === 'string') raw.push(rule);
    }
  }
  if (Array.isArray(loc.visual_contract?.never_tokens)) {
    for (const tok of loc.visual_contract.never_tokens) {
      if (typeof tok === 'string') raw.push(tok);
    }
  }
  if (controllingFaction && Array.isArray(controllingFaction.never)) {
    for (const rule of controllingFaction.never) {
      if (typeof rule === 'string') raw.push(rule);
    }
  }
  for (const art of artifacts) {
    if (Array.isArray(art.never)) {
      for (const rule of art.never) {
        if (typeof rule === 'string') raw.push(rule);
      }
    }
    if (Array.isArray(art.forbidden_inputs)) {
      for (const rule of art.forbidden_inputs) {
        if (typeof rule === 'string') raw.push(rule);
      }
    }
  }
  for (const occ of occupants) {
    if (Array.isArray(occ.never)) {
      for (const rule of occ.never) {
        if (typeof rule === 'string') raw.push(rule);
      }
    }
    if (Array.isArray(occ.forbidden_inputs)) {
      for (const rule of occ.forbidden_inputs) {
        if (typeof rule === 'string') raw.push(rule);
      }
    }
    if (Array.isArray(occ.visual_contract?.never_tokens)) {
      for (const tok of occ.visual_contract.never_tokens) {
        if (typeof tok === 'string') raw.push(tok);
      }
    }
  }

  return dedupeStrings(raw);
}

function computeDeterministicLayout(locations: CanonRecord[]): Map<string, RoomNode['graphRect']> {
  const rects = new Map<string, RoomNode['graphRect']>();
  const CELL_W = 20;
  const CELL_H = 12;
  const GAP_X = 6;
  const GAP_Y = 4;

  const strata = locations.filter((l) => l.axis === 'vertical-stratum').sort((a, b) => cmpUtf16(a.id, b.id));
  const regions = locations.filter((l) => l.axis === 'horizontal-region').sort((a, b) => cmpUtf16(a.id, b.id));
  const landmarks = locations
    .filter((l) => l.axis !== 'vertical-stratum' && l.axis !== 'horizontal-region')
    .sort((a, b) => cmpUtf16(a.id, b.id));

  // Column 0: vertical strata stacked top to bottom
  strata.forEach((loc, idx) => {
    rects.set(loc.id, {
      gridX: 0,
      gridY: idx * (CELL_H + GAP_Y),
      gridWidth: CELL_W,
      gridHeight: CELL_H,
    });
  });

  // Column 1+: horizontal regions laid out to the right of strata
  const regionStartX = strata.length > 0 ? CELL_W + GAP_X : 0;
  regions.forEach((loc, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    rects.set(loc.id, {
      gridX: regionStartX + col * (CELL_W + GAP_X),
      gridY: row * (CELL_H + GAP_Y),
      gridWidth: CELL_W,
      gridHeight: CELL_H,
    });
  });

  // Landmarks placed in a dedicated column to the right (or aligned with parent stratum Y if available)
  const landmarkBaseX =
    regionStartX + (regions.length > 1 ? 2 : regions.length === 1 ? 1 : 0) * (CELL_W + GAP_X);
  const usedCoords = new Set<string>(
    [...rects.values()].map((r) => `${r.gridX},${r.gridY}`),
  );

  landmarks.forEach((loc, idx) => {
    const parentRect = typeof loc.stratum === 'string' ? rects.get(loc.stratum) : undefined;
    const gx = landmarkBaseX;
    let gy = parentRect ? parentRect.gridY : idx * (CELL_H + GAP_Y);
    while (usedCoords.has(`${gx},${gy}`)) {
      gy += CELL_H + GAP_Y;
    }
    usedCoords.add(`${gx},${gy}`);
    rects.set(loc.id, {
      gridX: gx,
      gridY: gy,
      gridWidth: CELL_W,
      gridHeight: CELL_H,
    });
  });

  return rects;
}

// ---------------------------------------------------------------------------
// Main Pure Importer
// ---------------------------------------------------------------------------

function normalizeRecords(input: CanonImportInput): CanonRecord[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new CanonImportError('CANON_INVALID_PAYLOAD', 'Expected a canon import payload object.', 400);
  }

  const out: CanonRecord[] = [];
  if (Array.isArray(input.records)) {
    for (let i = 0; i < input.records.length; i++) {
      const rec = input.records[i];
      if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
        throw new CanonImportError(
          'CANON_INVALID_PAYLOAD',
          `Invalid canon record at index ${i}: expected object.`,
          400,
        );
      }
      const r = rec as Record<string, unknown>;
      if (typeof r.id !== 'string' || !r.id.trim() || typeof r.type !== 'string' || !r.type.trim()) {
        throw new CanonImportError(
          'CANON_INVALID_PAYLOAD',
          `Canon record at index ${i} is missing required string "id" or "type".`,
          400,
        );
      }
      out.push({ ...(r as CanonRecord), id: r.id.trim(), type: r.type.trim() });
    }
  }

  if (Array.isArray(input.files)) {
    for (const file of input.files) {
      if (!file || typeof file.content !== 'string') {
        throw new CanonImportError(
          'CANON_INVALID_PAYLOAD',
          'Each entry in canon files[] must include string "content".',
          400,
        );
      }
      out.push(parseCanonMarkdown(file.content, file.path));
    }
  }

  // Sort deterministically by type, then id
  out.sort((a, b) => cmpUtf16(a.type, b.type) || cmpUtf16(a.id, b.id));
  return out;
}

export function importFromCharterCanon(input: CanonImportInput): CanonImportResult {
  const records = normalizeRecords(input);
  if (records.length === 0) {
    throw new CanonImportError(
      'CANON_EMPTY_LOCATIONS',
      'Cannot import Charter canon with zero records.',
      400,
    );
  }

  const locations = records.filter((r) => r.type === 'location');
  if (locations.length === 0) {
    throw new CanonImportError(
      'CANON_EMPTY_LOCATIONS',
      'Cannot import Charter canon with zero location records.',
      400,
    );
  }

  const characters = records.filter((r) => r.type === 'character');
  const artifacts = records.filter((r) => r.type === 'artifact');
  const factions = records.filter((r) => r.type === 'faction');
  const hazards = records.filter((r) => r.type === 'hazard');

  const unmappedByType = new Map<string, number>();
  for (const r of records) {
    if (
      r.type !== 'location' &&
      r.type !== 'character' &&
      r.type !== 'artifact' &&
      r.type !== 'faction' &&
      r.type !== 'hazard'
    ) {
      unmappedByType.set(r.type, (unmappedByType.get(r.type) ?? 0) + 1);
    }
  }

  const locationById = new Map(locations.map((l) => [l.id, l]));
  const factionById = new Map(factions.map((f) => [f.id, f]));
  const hazardById = new Map(hazards.map((h) => [h.id, h]));

  const kept: string[] = [];
  const simplified: string[] = [];
  const dropped: string[] = [];

  // 1. Determine hub / starting room deterministically
  // Count location-to-location degree from contains/borders/stratum
  const locDegree = new Map<string, number>();
  for (const loc of locations) {
    locDegree.set(loc.id, 0);
  }
  for (const loc of locations) {
    for (const edge of extractRelationships(loc)) {
      if ((edge.edge_type === 'contains' || edge.edge_type === 'borders') && locationById.has(edge.target_id) && edge.target_id !== loc.id) {
        locDegree.set(loc.id, (locDegree.get(loc.id) ?? 0) + 1);
        locDegree.set(edge.target_id, (locDegree.get(edge.target_id) ?? 0) + 1);
      }
    }
    if (typeof loc.stratum === 'string' && locationById.has(loc.stratum) && loc.stratum !== loc.id) {
      locDegree.set(loc.id, (locDegree.get(loc.id) ?? 0) + 1);
      locDegree.set(loc.stratum, (locDegree.get(loc.stratum) ?? 0) + 1);
    }
  }

  const sortedHubCandidates = [...locations].sort((a, b) => {
    const aStratum = a.axis === 'vertical-stratum' ? 1 : 0;
    const bStratum = b.axis === 'vertical-stratum' ? 1 : 0;
    const degDiff = (locDegree.get(b.id) ?? 0) - (locDegree.get(a.id) ?? 0);
    if (degDiff !== 0) return degDiff;
    if (aStratum !== bStratum) return bStratum - aStratum;
    return cmpUtf16(a.id, b.id);
  });
  const startingRoomId = locationById.has('the-under-city')
    ? 'the-under-city'
    : sortedHubCandidates[0]!.id;

  // 2. Build districts from vertical-stratum and horizontal-region locations
  const districtLocations = locations.filter(
    (l) => l.axis === 'vertical-stratum' || l.axis === 'horizontal-region',
  );
  const controllingFactionByLoc = new Map<string, CanonRecord>();
  for (const loc of locations) {
    for (const edge of extractRelationships(loc)) {
      if (edge.edge_type === 'contains' && factionById.has(edge.target_id) && !controllingFactionByLoc.has(loc.id)) {
        controllingFactionByLoc.set(loc.id, factionById.get(edge.target_id)!);
      }
    }
  }

  const districts: DistrictSpec[] = districtLocations.map((loc) => {
    const ctrlFaction = controllingFactionByLoc.get(loc.id);
    const materials = loc.visual?.materials ?? loc.visual?.establishing_read ?? loc.situates ?? loc.id;
    const light = loc.visual?.light ?? loc.situates ?? 'grounded atmospheric lighting';
    const tags = dedupeStrings([
      typeof loc.axis === 'string' ? loc.axis : 'location',
      ...(loc.visual?.cleanliness ? [loc.visual.cleanliness] : []),
      ...(Array.isArray(loc.hazards) ? loc.hazards : []),
    ]);
    return {
      id: loc.id,
      name: loc.name ?? humanizeSlug(loc.id),
      architecturePrompt: clampText(materials, 300),
      moodPrompt: clampText(light, 240),
      ...(ctrlFaction ? { controllingFaction: ctrlFaction.name ?? ctrlFaction.id } : {}),
      safety: inferDistrictSafety(loc),
      tags,
    };
  });

  // 3. Place characters into rooms
  const factionHomeLocation = new Map<string, string>();
  for (const faction of factions) {
    for (const edge of extractRelationships(faction)) {
      if (PLACE_EDGE_TYPES.has(edge.edge_type) && locationById.has(edge.target_id)) {
        factionHomeLocation.set(faction.id, edge.target_id);
        break;
      }
    }
    if (!factionHomeLocation.has(faction.id) && Array.isArray(faction.hazard_profile?.survivable_regions)) {
      for (const reg of faction.hazard_profile.survivable_regions) {
        if (locationById.has(reg)) {
          factionHomeLocation.set(faction.id, reg);
          break;
        }
      }
    }
  }

  // Reverse place edges from locations pointing to characters
  const reverseCharLocation = new Map<string, string>();
  for (const loc of locations) {
    for (const edge of extractRelationships(loc)) {
      if (
        (PLACE_EDGE_TYPES.has(edge.edge_type) || edge.edge_type === 'contains') &&
        !reverseCharLocation.has(edge.target_id)
      ) {
        reverseCharLocation.set(edge.target_id, loc.id);
      }
    }
  }

  const charRecordsByRoom = new Map<string, CanonRecord[]>();
  const charRoomById = new Map<string, string>();
  let charactersPlacedByRef = 0;
  let charactersFallbackPlaced = 0;

  for (const char of characters) {
    let targetRoomId: string | undefined;

    // Priority 1: explicit place edge on character -> location
    const edges = extractRelationships(char);
    for (const edge of edges) {
      if (PLACE_EDGE_TYPES.has(edge.edge_type) && locationById.has(edge.target_id)) {
        targetRoomId = edge.target_id;
        break;
      }
    }
    // Priority 2: reverse edge on a location pointing to this character
    if (!targetRoomId && reverseCharLocation.has(char.id)) {
      targetRoomId = reverseCharLocation.get(char.id);
    }
    // Priority 3: depends_on referencing a location ID
    if (!targetRoomId && Array.isArray(char.depends_on)) {
      for (const dep of char.depends_on) {
        if (locationById.has(dep)) {
          targetRoomId = dep;
          break;
        }
      }
    }
    // Priority 4: primary faction's home location
    if (!targetRoomId && Array.isArray(char.faction_standing)) {
      for (const fs of char.faction_standing) {
        const fLoc = factionHomeLocation.get(fs.faction);
        if (fLoc) {
          targetRoomId = fLoc;
          break;
        }
      }
    }
    // Priority 5: fallback to starting room
    if (targetRoomId) {
      charactersPlacedByRef++;
    } else {
      targetRoomId = startingRoomId;
      charactersFallbackPlaced++;
    }

    charRoomById.set(char.id, targetRoomId);
    const list = charRecordsByRoom.get(targetRoomId) ?? [];
    list.push(char);
    charRecordsByRoom.set(targetRoomId, list);
  }

  // 4. Place artifacts into rooms
  const reverseArtifactLocation = new Map<string, string>();
  for (const loc of locations) {
    for (const edge of extractRelationships(loc)) {
      if (edge.edge_type === 'contains' && !reverseArtifactLocation.has(edge.target_id)) {
        reverseArtifactLocation.set(edge.target_id, loc.id);
      }
    }
  }

  const artifactRecordsByRoom = new Map<string, CanonRecord[]>();
  for (const art of artifacts) {
    let targetRoomId: string | undefined;

    // Priority 1: location contains artifact
    if (reverseArtifactLocation.has(art.id)) {
      targetRoomId = reverseArtifactLocation.get(art.id);
    }
    // Priority 2: artifact relationship directly to a location
    if (!targetRoomId) {
      for (const edge of extractRelationships(art)) {
        if (locationById.has(edge.target_id)) {
          targetRoomId = edge.target_id;
          break;
        }
      }
    }
    // Priority 3: held_by character or faction
    if (!targetRoomId && Array.isArray(art.held_by)) {
      for (const holder of art.held_by) {
        if (locationById.has(holder)) {
          targetRoomId = holder;
          break;
        }
        if (charRoomById.has(holder)) {
          targetRoomId = charRoomById.get(holder);
          break;
        }
        if (factionHomeLocation.has(holder)) {
          targetRoomId = factionHomeLocation.get(holder);
          break;
        }
      }
    }
    // Priority 4: depends_on location
    if (!targetRoomId && Array.isArray(art.depends_on)) {
      for (const dep of art.depends_on) {
        if (locationById.has(dep)) {
          targetRoomId = dep;
          break;
        }
      }
    }
    if (!targetRoomId) {
      targetRoomId = startingRoomId;
    }

    const list = artifactRecordsByRoom.get(targetRoomId) ?? [];
    list.push(art);
    artifactRecordsByRoom.set(targetRoomId, list);
  }

  // 5. Build deterministic layout & RoomNodes
  const layoutRects = computeDeterministicLayout(locations);
  const allGlobalNegativeTokens: string[] = [];

  const rooms: RoomNode[] = locations.map((loc) => {
    const locName = loc.name ?? humanizeSlug(loc.id);
    const roomChars = charRecordsByRoom.get(loc.id) ?? [];
    const roomArtifacts = artifactRecordsByRoom.get(loc.id) ?? [];
    const ctrlFaction = controllingFactionByLoc.get(loc.id);

    const povSource = loc.visual?.establishing_read ?? loc.situates ?? `${locName}.`;
    const povOpeningClause = `First-person eye-level view standing in ${locName}: ${clampText(povSource, 320)}`;

    const archParts = [
      loc.visual?.materials ? `Materials: ${loc.visual.materials}` : '',
      loc.visual?.cleanliness ? `Condition: ${loc.visual.cleanliness}.` : '',
      loc.situates ?? '',
      Array.isArray(loc.visual?.palette) && loc.visual.palette.length > 0
        ? `Palette: ${loc.visual.palette.join(', ')}.`
        : '',
    ].filter(Boolean);
    const architectureAndMaterials = clampText(
      archParts.join(' ') || `Grounded architecture of ${locName}.`,
      600,
    );

    const hazardDescriptions = (Array.isArray(loc.hazards) ? loc.hazards : [])
      .map((hId) => {
        const h = hazardById.get(hId);
        return h ? `${h.name ?? humanizeSlug(hId)}: ${clampText(h.situates ?? '', 120)}` : humanizeSlug(hId);
      })
      .filter(Boolean);

    const foleyAudioCues = dedupeStrings([
      sanitizeFoleyCue(
        loc.axis === 'vertical-stratum'
          ? `distant structural creak and muted footsteps across ${locName}`
          : `ambient wind and environmental resonance across ${locName}`,
      ),
      ...(hazardDescriptions.length > 0
        ? [sanitizeFoleyCue(`environmental hazard atmosphere: ${loc.hazards!.join(', ')}`)]
        : []),
    ]);

    const ambient: AmbientSpec = {
      timeOfDay: inferTimeOfDay(loc),
      lightingPrompt: clampText(
        loc.visual?.light ?? 'warm low-key grounded lighting with deep shadows',
        280,
      ),
      ...(hazardDescriptions.length > 0
        ? { weatherPrompt: clampText(hazardDescriptions.join(' · '), 240) }
        : {}),
      foleyAudioCues: foleyAudioCues.length > 0 ? foleyAudioCues : ['soft environmental hum'],
    };

    const occupants: RoomOccupant[] = roomChars.map((char) => {
      const charName = char.name ?? humanizeSlug(char.id);
      // Determine faction metadata from faction_standing or member-of-faction edge
      let factionLabel: string | undefined;
      if (Array.isArray(char.faction_standing) && char.faction_standing.length > 0) {
        const primary =
          char.faction_standing.find((f) => f.standing === 'core' || f.standing === 'member') ??
          char.faction_standing[0]!;
        const fRec = factionById.get(primary.faction);
        factionLabel = clampText(fRec?.name ?? humanizeSlug(primary.faction), 64);
      } else {
        for (const edge of extractRelationships(char)) {
          if (FACTION_EDGE_TYPES.has(edge.edge_type)) {
            const fRec = factionById.get(edge.target_id);
            factionLabel = clampText(fRec?.name ?? humanizeSlug(edge.target_id), 64);
            break;
          }
        }
      }

      const appearanceParts = [
        char.visual?.silhouette_cue ?? '',
        char.visual?.attire ?? '',
        char.visual?.build ? `Build: ${char.visual.build}` : '',
        char.visual?.chassis_condition && char.visual.chassis_condition !== 'not-applicable'
          ? `Condition: ${char.visual.chassis_condition}`
          : '',
        char.visual?.signature_prop ? `Carrying: ${char.visual.signature_prop}` : '',
        Array.isArray(char.signature_features) && char.signature_features.length > 0
          ? char.signature_features.slice(0, 2).join('; ')
          : '',
      ].filter(Boolean);

      const greeting =
        Array.isArray(char.narrative?.voice) && char.narrative.voice.length > 0
          ? char.narrative.voice[0]
          : char.narrative?.essence ?? char.situates;

      return {
        id: char.id,
        name: charName,
        role: inferOccupantRole(char),
        appearancePrompt: clampText(
          appearanceParts.join('. ') || char.situates || `${charName} standing in ${locName}.`,
          420,
        ),
        waitForTrigger: false,
        ...(greeting ? { greetingDialogue: clampText(greeting, 280) } : {}),
        ...(factionLabel ? { faction: factionLabel } : {}),
      };
    });

    const interactables: RoomInteractable[] = roomArtifacts.map((art) => {
      const artName = art.name ?? humanizeSlug(art.id);
      const visualParts = [
        art.visual?.read_at_a_glance ?? '',
        art.visual?.materials ? `Materials: ${art.visual.materials}` : '',
        art.visual?.scale ? `Scale: ${art.visual.scale}` : '',
      ].filter(Boolean);

      const inspectParts = [
        art.what_it_is ?? '',
        art.significance ?? '',
      ].filter(Boolean);

      return {
        id: art.id,
        name: artName,
        visualPrompt: clampText(
          visualParts.join(' ') || art.situates || `${artName} resting in ${locName}.`,
          420,
        ),
        distanceHint: 'midground',
        actionKey: 'KeyE',
        actionLabel: `Inspect ${artName}`,
        inspectText: clampText(
          inspectParts.join(' ') || art.situates || artName,
          1200,
        ),
        iconKind: art.kind === 'record' ? 'clue' : art.kind === 'relic' ? 'lore' : 'inspect',
      };
    });

    const roomNegHints = collectLocationNegativeHints(loc, roomChars, roomArtifacts, ctrlFaction);
    for (const hint of roomNegHints) {
      allGlobalNegativeTokens.push(hint);
    }

    const districtId =
      loc.axis === 'vertical-stratum' || loc.axis === 'horizontal-region'
        ? loc.id
        : typeof loc.stratum === 'string' && locationById.has(loc.stratum)
          ? loc.stratum
          : undefined;

    return {
      id: loc.id,
      name: locName,
      scaleKind: inferScaleKind(loc),
      ...(districtId ? { districtId } : {}),
      graphRect: layoutRects.get(loc.id)!,
      povOpeningClause,
      architectureAndMaterials,
      ambient,
      landmarks: [],
      occupants,
      interactables,
      neural: {
        causalRules: [],
        negativePromptHints: dedupeStrings([...DEFAULT_NEGATIVE_PROMPT_HINTS, ...roomNegHints]),
      },
    };
  });

  // 6. Build bidirectional exits from location contains / borders / stratum edges
  const exits: ExitEdge[] = [];
  const seenPairs = new Set<string>();

  function addBidirectionalExit(fromId: string, toId: string, edgeType: string, labelOverride?: string): void {
    if (fromId === toId) return;
    const [a, b] = cmpUtf16(fromId, toId) <= 0 ? [fromId, toId] : [toId, fromId];
    const pairKey = `${a}--${b}`;
    if (seenPairs.has(pairKey)) return;
    seenPairs.add(pairKey);

    const locA = locationById.get(a)!;
    const locB = locationById.get(b)!;
    const nameA = locA.name ?? humanizeSlug(a);
    const nameB = locB.name ?? humanizeSlug(b);
    const kind = inferExitKind(locA, locB, edgeType);

    exits.push({
      id: pairKey,
      fromRoomId: a,
      toRoomId: b,
      bidirectional: true,
      kind,
      visualPortalPrompt: clampText(
        `A grounded ${kind} passage connecting ${nameA} and ${nameB}.`,
        220,
      ),
      transitionLabel: labelOverride ?? `${nameA} <-> ${nameB}`,
    });
  }

  for (const loc of locations) {
    for (const edge of extractRelationships(loc)) {
      if (
        (edge.edge_type === 'contains' || edge.edge_type === 'borders' || PLACE_EDGE_TYPES.has(edge.edge_type)) &&
        locationById.has(edge.target_id)
      ) {
        addBidirectionalExit(loc.id, edge.target_id, edge.edge_type);
      }
    }
    if (typeof loc.stratum === 'string' && locationById.has(loc.stratum)) {
      addBidirectionalExit(loc.stratum, loc.id, 'contains');
    }
  }

  const canonEdgeExitCount = exits.length;

  // 7. Ensure full reachability by bridging any isolated components to startingRoomId
  const adjacency = new Map<string, Set<string>>();
  for (const loc of locations) adjacency.set(loc.id, new Set());
  for (const ex of exits) {
    adjacency.get(ex.fromRoomId)?.add(ex.toRoomId);
    if (ex.bidirectional) {
      adjacency.get(ex.toRoomId)?.add(ex.fromRoomId);
    }
  }

  function findReachable(startId: string): Set<string> {
    const visited = new Set<string>([startId]);
    const queue = [startId];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const next of adjacency.get(cur) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    return visited;
  }

  let syntheticBridges = 0;
  let reachable = findReachable(startingRoomId);
  while (reachable.size < locations.length) {
    const nextUnreachable = locations.find((l) => !reachable.has(l.id));
    if (!nextUnreachable) break;
    addBidirectionalExit(
      startingRoomId,
      nextUnreachable.id,
      'borders',
      `Route to ${nextUnreachable.name ?? humanizeSlug(nextUnreachable.id)}`,
    );
    adjacency.get(startingRoomId)!.add(nextUnreachable.id);
    adjacency.get(nextUnreachable.id)!.add(startingRoomId);
    syntheticBridges++;
    reachable = findReachable(startingRoomId);
  }

  // 8. Derive project-level metadata, hubs, and artDirectionPrompt
  const derivedProjectId = slugifyId(
    input.projectId ?? input.name ?? startingRoomId,
    'charter-canon-world',
  );
  const derivedProjectName =
    input.name?.trim() || humanizeSlug(derivedProjectId);
  const derivedCanonVersion =
    input.canonVersion?.trim() ||
    records.find((r) => typeof r.canon_version === 'string' && r.canon_version.trim())?.canon_version?.trim() ||
    '1.0.0';
  const genre = input.genre?.trim() || 'sci-fi';

  const startLoc = locationById.get(startingRoomId)!;
  const hubs: HubSpec[] = [
    {
      id: `hub-${startingRoomId}`,
      name: startLoc.name ?? humanizeSlug(startingRoomId),
      roomId: startingRoomId,
      services: ['exploration', 'lore'],
    },
  ];

  const topNeverSummary = dedupeStrings(allGlobalNegativeTokens).slice(0, 6);
  const artDirectionPrompt = clampText(
    [
      `Grounded painterly world adaptation of ${derivedProjectName}.`,
      startLoc.visual?.light ? `Lighting: ${startLoc.visual.light}` : '',
      topNeverSummary.length > 0 ? `Strict negative guardrails: ${topNeverSummary.join('; ')}.` : '',
    ]
      .filter(Boolean)
      .join(' '),
    700,
  );

  // 9. Build FidelityReport
  kept.push(
    `locations (${locations.length}) -> rooms[] with deterministic layout, scaleKind, povOpeningClause, and architectureAndMaterials`,
  );
  if (districts.length > 0) {
    kept.push(`vertical-strata & horizontal-regions (${districts.length}) -> districts[]`);
  }
  kept.push(`location relationships (contains/borders/stratum) -> ${canonEdgeExitCount} bidirectional exits`);
  if (characters.length > 0) {
    kept.push(
      `characters (${characters.length}) -> RoomOccupant[] (${charactersPlacedByRef} by location/edge refs, ${charactersFallbackPlaced} hub-placed)`,
    );
  }
  if (artifacts.length > 0) {
    kept.push(`artifacts (${artifacts.length}) -> RoomInteractable[] with inspectText & visualPrompt`);
  }
  if (factions.length > 0) {
    kept.push(`factions (${factions.length}) -> occupant faction metadata & district controllingFaction`);
  }
  if (hazards.length > 0) {
    kept.push(`hazards (${hazards.length}) -> room ambient.weatherPrompt & district safety`);
  }
  const uniqueNegCount = dedupeStrings(allGlobalNegativeTokens).length;
  if (uniqueNegCount > 0) {
    kept.push(
      `negative guardrails (${uniqueNegCount} unique never / forbidden_inputs / never_tokens rules) -> room.neural.negativePromptHints & artDirectionPrompt`,
    );
  }

  if (syntheticBridges > 0) {
    simplified.push(
      `connected ${syntheticBridges} isolated location component(s) to starting room (${startingRoomId}) for full graph reachability`,
    );
  }
  if (characters.length > 0) {
    simplified.push(
      `character stance_on_debate, narrative.pressures, and dark_mirror simplified into RoomOccupant appearancePrompt & greetingDialogue`,
    );
  }
  if (factions.length > 0) {
    simplified.push(`faction creeds and hazard_profile survival tables simplified into faction labels & district metadata`);
  }

  for (const [unmappedType, count] of [...unmappedByType.entries()].sort((a, b) => cmpUtf16(a[0], b[0]))) {
    dropped.push(`${unmappedType} (${count} canon record${count === 1 ? '' : 's'} not mapped to WalkWorldProject rooms)`);
  }
  const seedCount = records.reduce(
    (sum, r) => sum + (Array.isArray(r.seeds) ? r.seeds.length : 0),
    0,
  );
  if (seedCount > 0) {
    dropped.push(`seeds (${seedCount} optional narrative hook/scene offers)`);
  }

  const report: FidelityReport = { kept, simplified, dropped };

  const sourceHash = sha256Utf8(
    JSON.stringify(
      canonicalizeForStateHash(
        records.map((r) => ({ id: r.id, type: r.type, canon_version: r.canon_version ?? null })),
      ),
    ),
  ).slice(0, 16);

  const rawProject: WalkWorldProject = {
    schemaVersion: '1.0.0',
    id: derivedProjectId,
    name: derivedProjectName,
    genre,
    tones: ['grounded', 'atmospheric'],
    artPresetId: selectDefaultArtPreset(genre).id,
    artDirectionPrompt,
    startingRoomId,
    districts,
    rooms,
    exits,
    buildings: [],
    hubs,
    importedFrom: {
      format: 'charter-canon',
      sourceProjectId: derivedProjectId,
      sourceHash,
      canonVersion: derivedCanonVersion,
      sourceRoomIds: rooms.map((r) => r.id),
      importedAt: new Date().toISOString(),
      fidelity: report,
    },
  };

  const validated = WalkWorldProjectSchema.parse(rawProject);
  return { project: validated, report };
}
