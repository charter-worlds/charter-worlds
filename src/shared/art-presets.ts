// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/art-presets.ts
// Curated "Constraint-Charm" Art Direction Presets tuned for 480p-720p open-weight world models
// (Zing-0.5 @ 832x480, ABot-World-0.5 Iris-5B @ 1280x704, FlashWorld 3DGS) and Genie 4.

export type GrainOverlayKind = 'none' | 'canvas' | 'paper';

export interface ArtStylePreset {
  id: string;
  name: string;
  tagline: string;
  modelNotes?: string;
  artDirectionPrompt: string;
  recommendedGrain: GrainOverlayKind;
  tones: string[];
  bestFor: string;
  badge?: string;
  swatchHex?: readonly [string, string, string];
  contrastMode?: 'light' | 'dark';
}

export const ART_STYLE_PRESETS: readonly ArtStylePreset[] = [
  {
    id: 'storybook-gouache',
    name: 'Storybook Gouache',
    tagline:
      'Matte opaque gouache brushwork with warm golden-hour bounce light and lived-in architectural charm',
    modelNotes:
      'Recommended #1 (Zing-0.5 3/3 pass); matte pigment planes stay stable across 480p-720p world models.',
    artDirectionPrompt:
      'Warm matte gouache illustration with opaque brushwork, sunlit golden-hour bounce light, tactile timber and brick planes, and gentle atmospheric perspective',
    recommendedGrain: 'paper',
    tones: ['lived-in', 'warm', 'inviting'],
    bestFor: 'Harbor towns, inns, sunlit courtyards, markets',
    badge: 'Recommended #1',
    swatchHex: ['#d89b52', '#7d9e6b', '#f2e4c9'],
    contrastMode: 'light',
  },
  {
    id: 'chiaroscuro-oil-impasto',
    name: 'Chiaroscuro Oil Impasto',
    tagline:
      'Bold gallery impasto brushwork and glowing amber pools of light framed by deep velvety shadows',
    modelNotes:
      'Recommended #2 (Zing-0.5 3/3 pass); thick oil brushwork naturally reads 480p softness as canvas texture.',
    artDirectionPrompt:
      'Stylized dark-fantasy oil painting with thick impasto brushwork, rich amber chiaroscuro, bold architectural silhouettes, and deep velvety shadows',
    recommendedGrain: 'canvas',
    tones: ['atmospheric', 'painterly', 'solemn'],
    bestFor: 'Chapels, crypts, taverns, torchlit streets',
    badge: 'Recommended #2',
    swatchHex: ['#1c1614', '#c9802c', '#5e2b1d'],
    contrastMode: 'dark',
  },
  {
    id: 'tinted-ink-woodcut',
    name: 'Tinted Ink & Woodcut',
    tagline:
      'Hand-carved ink contours over muted mineral watercolor washes with crisp architectural silhouettes',
    modelNotes: 'High-contrast linework preserves crisp structure across 4-step causal rollouts.',
    artDirectionPrompt:
      'Hand-inked woodcut engraving tinted with muted ochre and slate watercolor washes, bold architectural contours, cross-hatched stonework, and uncluttered focal silhouettes',
    recommendedGrain: 'paper',
    tones: ['crisp', 'storybook', 'historic'],
    bestFor: 'Town squares, workshops, frontier outposts',
    badge: 'Crisp Linework',
    swatchHex: ['#2c2d30', '#b8945a', '#e6dfd0'],
    contrastMode: 'light',
  },
  {
    id: 'weathered-fresco',
    name: 'Weathered Fresco',
    tagline:
      'Sun-faded mineral plaster with terracotta, verdigris, and dusty shafts of monumental light',
    modelNotes: 'Broad lime-plaster color fields turn temporal smoothness into authentic fresco depth.',
    artDirectionPrompt:
      'Sun-weathered mineral fresco painting on aged lime plaster with terracotta, verdigris, and limestone tones, luminous dust-filled shafts of light, and monumental geometry',
    recommendedGrain: 'canvas',
    tones: ['ancient', 'luminous', 'monumental'],
    bestFor: 'Ruins, sanctuaries, desert plazas, vaulted halls',
    badge: 'Mineral Plaster',
    swatchHex: ['#c46d4e', '#6f9688', '#e8dcc8'],
    contrastMode: 'light',
  },
  {
    id: 'noir-charcoal',
    name: 'Noir Charcoal & Rain',
    tagline: 'High-contrast charcoal wash with rain-slick tungsten reflections and moody detective shadows',
    modelNotes: 'Tuned for wet specular highlights and stark shadow silhouettes in 480p-720p world models.',
    artDirectionPrompt:
      'Atmospheric charcoal and ink-wash noir illustration with rain-slick specular reflections, warm tungsten practical lamps, drifting mist, and stark architectural shadows',
    recommendedGrain: 'paper',
    tones: ['moody', 'noir', 'tense'],
    bestFor: 'Rainy offices, foggy docks, mystery alleys',
    badge: 'High Contrast',
    swatchHex: ['#14161a', '#5b6675', '#e2a84b'],
    contrastMode: 'dark',
  },
  {
    id: 'retro-scifi-gouache',
    name: 'Retro Sci-Fi Matte',
    tagline:
      'Brushed-alloy bulkheads, cool cyan console haze, and warm amber sodium corridors with painted concept-art depth',
    modelNotes:
      'Painterly industrial shading avoids sterile CGI shimmer and stays coherent across 480p-720p world models.',
    artDirectionPrompt:
      'Painterly retro sci-fi concept art with brushed alloy bulkheads, weathered ceramic composite panels, cool cyan atmospheric haze contrasting warm amber corridor lamps, and clean monumental silhouettes',
    recommendedGrain: 'canvas',
    tones: ['industrial', 'atmospheric', 'frontier'],
    bestFor: 'Orbital outposts, docking bays, sci-fi stations, cyber corridors',
    badge: 'Sci-Fi Outpost',
    swatchHex: ['#12202b', '#3fa7b8', '#e09145'],
    contrastMode: 'dark',
  },
] as const;

export const DEFAULT_TOWN_ART_PRESET_ID = 'storybook-gouache';
export const DEFAULT_DARK_ART_PRESET_ID = 'chiaroscuro-oil-impasto';
export const DEFAULT_SCIFI_ART_PRESET_ID = 'retro-scifi-gouache';

export function getArtStylePreset(id: string | undefined): ArtStylePreset | undefined {
  if (!id) return undefined;
  return ART_STYLE_PRESETS.find((p) => p.id === id);
}

/**
 * Selects a curated default art preset from genre and tone cues:
 * - `retro-scifi-gouache` for scifi / sci-fi / space / outpost / orbital / cyber / neon worlds
 * - `noir-charcoal` for noir / detective / mystery / rain worlds
 * - `weathered-fresco` for fresco / desert / sanctuary / ruin worlds
 * - `tinted-ink-woodcut` for woodcut / engraving / print / ink / historic worlds
 * - `chiaroscuro-oil-impasto` for dark-fantasy / gothic / crypt / dungeon / solemn worlds
 * - `storybook-gouache` for frontier towns, harbors, inns, courtyards, and general rooms
 */
export function selectDefaultArtPreset(
  genre?: string,
  tones?: readonly string[],
): ArtStylePreset {
  const text = `${genre ?? ''} ${(tones ?? []).join(' ')}`.toLowerCase();
  let targetId: string;
  if (/\b(sci-?fi|space|outpost|orbital|cyber|cyberpunk|starship|station|neon)\b/.test(text)) {
    targetId = DEFAULT_SCIFI_ART_PRESET_ID;
  } else if (/\b(noir|detective|mystery|rain|rainy|hardboiled)\b/.test(text)) {
    targetId = 'noir-charcoal';
  } else if (/\b(fresco|desert|sanctuary|ruin|ruins|plaster|terracotta|monumental)\b/.test(text)) {
    targetId = 'weathered-fresco';
  } else if (/\b(woodcut|engraving|print|ink|historic|historical|etching)\b/.test(text)) {
    targetId = 'tinted-ink-woodcut';
  } else if (
    /\b(dark|gothic|horror|crypt|chapel|dungeon|grim|bleak|solemn|occult|vampire|undead)\b/.test(
      text,
    )
  ) {
    targetId = DEFAULT_DARK_ART_PRESET_ID;
  } else {
    targetId = DEFAULT_TOWN_ART_PRESET_ID;
  }
  return getArtStylePreset(targetId) ?? ART_STYLE_PRESETS[0]!;
}
