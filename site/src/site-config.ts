import type { SiteConfig } from '@mcptoolshop/site-theme';

export const config: SiteConfig = {
  title: 'Charter Worlds',
  description:
    'Walkable 3DGS & Living Worlds studio — bake Apache-2.0 rooms locally or on Colab, populate scenes with floor-snapped 3D standees, multi-state props, tactical combat, peaceful parley, 5-slot equipment, NPC memory, quests, 4-tier sandboxed saves & -18 LUFS baked voices, publish a HiDPI 26.39 KiB standalone Web Player, and export frozen cw_schema_version 1.0 packs for Godot 4, Unity 6, UE5, and glTF / Blender 5.3.',
  logoBadge: 'CW',
  brandName: 'charter-worlds',
  repoUrl: 'https://github.com/charter-worlds/charter-worlds',
  npmUrl: 'https://www.npmjs.com/package/charter-worlds',
  footerText:
    'MIT Licensed — built by <a href="https://mcp-tool-shop.github.io/" style="color:var(--color-muted);text-decoration:underline">MCP Tool Shop</a>',

  hero: {
    badge: 'v1.0.0-rc.2 (@next) · v0.12.0 (@latest) · MIT',
    headline: 'Living 3DGS worlds,',
    headlineAccent: 'baked, populated & shipped anywhere.',
    description:
      'Play The Chapel Threshold live dual-360° Living RPG Showcase at 60 FPS in WebGL2, author or CLI-import floor-snapped 3D standees, multi-state props, tactical combat, peaceful parley, 5-slot equipment, NPC memory, quests, 4-tier sandboxed saves, and -18 LUFS baked Kokoro voices with 5-pass reachability auditing, publish a HiDPI 26.39 KiB standalone Web Player, or export frozen cw_schema_version: "1.0" packs for Godot 4, Unity 6, UE5, and glTF / Blender 5.3.',
    primaryCta: { href: './demo/', label: 'Play Live Living Showcase →' },
    secondaryCta: { href: 'handbook/', label: 'Read the Handbook' },
    previews: [
      { label: 'Living Demo', code: 'npx charter-worlds@next init ./my-world --demo --living' },
      { label: 'Genre Town', code: 'npx charter-worlds@next init ./frontier --genre frontier --town --pretty' },
      { label: 'CI Audit', code: 'charter-worlds audit ./my-world --commercial-only --strict' },
      { label: 'Import Sprite', code: 'charter-worlds import-sprite ./my-world --room chapel-nave --occupant warden --frames-dir ./warden-8dir --license MIT' },
      { label: 'Bake Capped', code: 'charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --max-splats 150000' },
      { label: 'Web Player', code: 'charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only' },
      { label: 'Export glTF', code: 'charter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only' },
      { label: 'Verify', code: 'gh attestation verify charter-worlds-1.0.0-rc.2.tgz --repo charter-worlds/charter-worlds' },
    ],
  },

  sections: [
    {
      kind: 'features',
      id: 'features',
      title: 'Why Charter Worlds v1.0 (RC2 Stabilization)',
      subtitle: 'One cohesive capture-to-RPG-to-engine loop: bake commercial-safe 3DGS rooms, author standees, multi-state props, tactical encounters, peaceful parley, 5-slot equipment, NPC memory, quests, 4-tier saves, and -18 LUFS voices, walk HiDPI WebGL2 worlds at 60 FPS, and ship frozen schema 1.0 packs anywhere.',
      features: [
        {
          title: 'Combat, Parley, 5-Slot Equipment & NPC Memory',
          desc: 'Author tactical encounters with defeat rewind, pacify-hostile parley, faction-safe cognition & witness attitudes, 5-slot equipment (effectiveStat() skill bonuses), quests, 1/4/8-dir standees & prop-strips (import-sprite), and -18 LUFS Kokoro voices backed by lazy @ai-rpg-engine/* + @mcptoolshop/roll (0 B on pure walkthroughs).',
        },
        {
          title: 'Multi-Genre Scaffolds, CI Audit & Local / Colab Baking',
          desc: 'Scaffold offline with init --demo --living or init --genre <gothic|frontier|scifi|noir> --town, verify headlessly with charter-worlds audit --commercial-only, and bake single rooms or --batch towns locally or on Colab via Apache-2.0 MapAnything + pycolmap BA + Brush v0.3.0.',
        },
        {
          title: 'Frozen `cw_schema_version: "1.0"` Multi-Engine Packs',
          desc: 'Co-registered SH0 splats + binary room.collision.glb (CW_Occupant_* combat/faction extras, multi-state CW_Hotspot_* propMachine & prop-strip), sprites/*, voices/*, additive equipmentSummary & questsSummary, and rpg/content-pack.json with zero-plugin triggers for Godot 4, Unity 6, UE5, and Blender 5.3.',
        },
        {
          title: 'HiDPI `26.39 KiB` Web Player, OSPS L1/L2 100% & 3-Browser CI',
          desc: 'ResizeObserver Retina WebGL2 Player (27,026 B <= 27,500 B core gz9 with lazy ? Help, Town Map Fast-Travel, Standard Gamepad, and Combat Log; 80 dual-theme WCAG 2.1 AA axe audits across Chromium/Firefox/WebKit + 4-runtime stateHash parity), 0 CodeQL alerts, 429 Vitest + 26 Python tests across 65 suites (91.41% / 80.82% V8), 13 fast-check fuzz suites, and 45-component offline CycloneDX SBOM.',
        },
      ],
    },
    {
      kind: 'code-cards',
      id: 'usage',
      title: 'Capture, Bake, Audit & Export Anywhere',
      cards: [
        {
          title: 'Scaffold Multi-Genre Worlds, Audit & Bake Locally ($0)',
          code: 'npx charter-worlds@next init ./my-world --demo --living\ncharter-worlds audit ./my-world --commercial-only\ncharter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset balanced-10k --max-splats 150000',
        },
        {
          title: 'Export Static Web Player or Playable Engine Packs',
          code: 'charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only\ncharter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only\ncharter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only',
        },
      ],
    },
  ],
};
