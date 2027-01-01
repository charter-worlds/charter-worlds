import type { SiteConfig } from '@mcptoolshop/site-theme';

export const config: SiteConfig = {
  title: 'Charter Worlds',
  description:
    'Walkable 3DGS & Living Worlds studio — bake Apache-2.0 rooms locally or on Colab, populate scenes with floor-snapped 3D standees, multi-state props, tactical combat, peaceful parley, 5-slot equipment, NPC memory, quests, 4-tier sandboxed saves & -18 LUFS baked voices, publish a HiDPI 26.39 KiB standalone Web Player, and export frozen cw_schema_version 1.0 packs for Godot 4, Unity 6, UE5, and glTF / Blender 5.3.',
  logoBadge: 'CW',
  brandName: 'charter-worlds',
  handbookUrl: 'handbook/',
  handbookLabel: 'Handbook',
  repoUrl: 'https://github.com/charter-worlds/charter-worlds',
  packageUrl: 'https://www.npmjs.com/package/@charter-worlds/charter-worlds',
  packageLabel: 'npm',
  footerText:
    'MIT Licensed — built by <a href="https://mcp-tool-shop.github.io/" style="color:var(--color-muted);text-decoration:underline">MCP Tool Shop</a>',

  hero: {
    badge: 'v1.2.1 · MIT',
    headline: 'Living 3DGS worlds,',
    headlineAccent: 'baked, populated & shipped anywhere.',
    description:
      'Walk dual-360° photogrammetric rooms at 60 FPS in WebGL2, author standees, props, combat, parley, quests & offline voices, and export a 26.39 KiB Web Player or frozen schema 1.0 packs for Godot 4, Unity 6, UE5, and Blender 5.3.',
    primaryCta: { href: './demo/', label: 'Play Live Living Showcase →' },
    secondaryCta: { href: 'handbook/', label: 'Read the Handbook' },
    previews: [
      { label: 'Living Demo', code: 'npx @charter-worlds/charter-worlds init ./my-world --demo --living' },
      { label: 'Genre Town', code: 'npx @charter-worlds/charter-worlds init ./frontier --genre frontier --town --pretty' },
      { label: 'Web Player', code: 'charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only' },
    ],
  },

  sections: [
    {
      kind: 'features',
      id: 'features',
      title: 'Why Charter Worlds v1.0',
      subtitle:
        'One local-first pipeline from handheld scan to playable 3DGS RPG and multi-engine asset pack.',
      features: [
        {
          title: 'Living RPG Mechanics & Offline Voices',
          desc: 'Author floor-snapped 1/4/8-dir standees, multi-state props, tactical combat with defeat rewind, peaceful parley, 5-slot equipment, NPC memory, quests, and -18 LUFS Kokoro voices—with 0 B RPG payload on pure walkthroughs.',
        },
        {
          title: 'Multi-Genre Scaffolds, Audit & Local / Colab Baking',
          desc: 'Scaffold offline with --demo --living or --genre <gothic|frontier|scifi|noir> --town, run 5-pass reachability + SPDX audits headlessly, and bake Apache-2.0 rooms locally or on Colab via MapAnything + pycolmap + Brush.',
        },
        {
          title: 'Frozen `cw_schema_version: "1.0"` Multi-Engine Packs',
          desc: 'Ship co-registered SH0 splats, binary room.collision.glb with CW_Occupant_* and CW_Hotspot_* extras, sprites, voices, and rpg/content-pack.json with zero-plugin templates for Godot 4, Unity 6, UE5, and Blender 5.3.',
        },
        {
          title: 'HiDPI `26.39 KiB` Web Player & Verified Determinism',
          desc: 'Retina WebGL2 Player (27,026 B core gz9) with lazy Town Map, Gamepad, Help, and portable CW1. saves verified for 4-runtime stateHash parity, 3-browser WCAG 2.1 AA compliance, OSPS L1/L2 100%, and offline CycloneDX SBOM.',
        },
      ],
    },
    {
      kind: 'code-cards',
      id: 'usage',
      title: 'CLI & Exports',
      subtitle:
        'Copy-ready commands for scaffolding, sprite import, SPDX reachability audits, capped local baking, engine packs, and release attestation.',
      cards: [
        {
          title: 'Scaffold, Audit, Import Sprites & Bake Locally ($0)',
          code: 'npx @charter-worlds/charter-worlds init ./my-world --demo --living\ncharter-worlds audit ./my-world --commercial-only --strict\ncharter-worlds import-sprite ./my-world --room chapel-nave --occupant warden --frames-dir ./warden-8dir --license MIT\ncharter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset balanced-10k --max-splats 150000',
        },
        {
          title: 'Export Web Player, Game Engines & Verify Provenance',
          code: 'charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only\ncharter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only\ncharter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only\ngh attestation verify charter-worlds-charter-worlds-1.2.1.tgz --repo charter-worlds/charter-worlds',
        },
      ],
    },
  ],
};
