// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/css-token-parity.test.ts
// Static CSS custom-property integrity, theme token parity, and color-scheme contract checks.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = process.cwd();
const STUDIO_CSS_PATH = resolve(REPO_ROOT, 'src/client/styles.css');
const PLAYER_CSS_PATH = resolve(REPO_ROOT, 'src/player/player.css');
const SITE_CSS_PATH = resolve(REPO_ROOT, 'site/src/styles/starlight-custom.css');

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Extracts all custom property declarations (`--name:`) from stripped CSS. */
function extractDeclaredTokens(css: string): Set<string> {
  const tokens = new Set<string>();
  const re = /(?:^|[{;\s])(--[a-zA-Z0-9_-]+)\s*:/gm;
  for (const match of css.matchAll(re)) {
    if (match[1]) tokens.add(match[1]);
  }
  return tokens;
}

/**
 * Extracts `var(--name)` usages that do NOT provide a fallback value (`var(--name, fallback)`).
 * Uses balanced-parenthesis scanning so nested `var()` calls are handled accurately.
 */
function extractVarUsagesWithoutFallback(css: string): string[] {
  const missingFallbackTokens = new Set<string>();
  let idx = 0;
  while (idx < css.length) {
    const start = css.indexOf('var(', idx);
    if (start === -1) break;
    let depth = 1;
    let cursor = start + 4;
    let hasTopLevelComma = false;
    while (cursor < css.length && depth > 0) {
      const ch = css[cursor];
      if (ch === '(') {
        depth += 1;
      } else if (ch === ')') {
        depth -= 1;
      } else if (ch === ',' && depth === 1) {
        hasTopLevelComma = true;
      }
      cursor += 1;
    }
    if (depth === 0) {
      const inner = css.slice(start + 4, cursor - 1).trim();
      if (!hasTopLevelComma && /^--[a-zA-Z0-9_-]+$/.test(inner)) {
        missingFallbackTokens.add(inner);
      }
    }
    idx = start + 4;
  }
  return [...missingFallbackTokens].sort();
}

/** Extracts `--sl-color-*` declarations scoped to dark vs light theme selectors in Starlight CSS. */
function extractStarlightThemeColorTokens(css: string): {
  dark: Set<string>;
  light: Set<string>;
} {
  const dark = new Set<string>();
  const light = new Set<string>();
  const blockRe = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of css.matchAll(blockRe)) {
    const selectorList = (match[1] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const body = match[2] ?? '';
    const slColorTokens: string[] = [];
    for (const declMatch of body.matchAll(/(?:^|[;\s])(--sl-color-[a-zA-Z0-9_-]+)\s*:/gm)) {
      if (declMatch[1]) slColorTokens.push(declMatch[1]);
    }
    if (slColorTokens.length === 0) continue;

    const isLight = selectorList.some((s) => /\[data-theme\s*=\s*['"]light['"]\]/.test(s));
    const isDark = selectorList.some(
      (s) => s === ':root' || /\[data-theme\s*=\s*['"]dark['"]\]/.test(s),
    );
    if (isLight) {
      for (const tok of slColorTokens) light.add(tok);
    }
    if (isDark) {
      for (const tok of slColorTokens) dark.add(tok);
    }
  }
  return { dark, light };
}

describe('CSS custom-property token parity & color-scheme contracts', () => {
  it('declares every non-fallback var(--*) referenced in Studio src/client/styles.css', () => {
    const css = stripCssComments(readFileSync(STUDIO_CSS_PATH, 'utf8'));
    const declared = extractDeclaredTokens(css);
    const usages = extractVarUsagesWithoutFallback(css);
    const undefinedTokens = usages.filter((token) => !declared.has(token));

    expect(usages.length).toBeGreaterThan(0);
    expect(undefinedTokens).toEqual([]);
  });

  it('declares every non-fallback var(--*) referenced in Web Player src/player/player.css', () => {
    const css = stripCssComments(readFileSync(PLAYER_CSS_PATH, 'utf8'));
    const declared = extractDeclaredTokens(css);
    const usages = extractVarUsagesWithoutFallback(css);
    const undefinedTokens = usages.filter((token) => !declared.has(token));

    expect(usages.length).toBeGreaterThan(0);
    expect(undefinedTokens).toEqual([]);
  });

  it('maintains 1:1 dark and light --sl-color-* token parity in site/src/styles/starlight-custom.css', () => {
    const css = stripCssComments(readFileSync(SITE_CSS_PATH, 'utf8'));
    const { dark, light } = extractStarlightThemeColorTokens(css);

    expect(dark.size).toBeGreaterThan(0);
    expect(light.size).toBeGreaterThan(0);
    expect([...dark].sort()).toEqual([...light].sort());
  });

  it('declares color-scheme: dark in both Studio styles.css and Web Player player.css', () => {
    const studioCss = stripCssComments(readFileSync(STUDIO_CSS_PATH, 'utf8'));
    const playerCss = stripCssComments(readFileSync(PLAYER_CSS_PATH, 'utf8'));

    expect(studioCss).toMatch(/color-scheme\s*:\s*dark\b/);
    expect(playerCss).toMatch(/color-scheme\s*:\s*dark\b/);
  });
});
