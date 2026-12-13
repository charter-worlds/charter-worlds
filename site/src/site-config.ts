import type { SiteConfig } from '@mcptoolshop/site-theme';

export const config: SiteConfig = {
  title: 'Charter Worlds',
  description:
    'Walkable 3DGS & Living Worlds studio — bake Apache-2.0 rooms locally or on Colab, populate scenes with floor-snapped 3D standees, multi-state props, inventory, quests, 4-tier sandboxed saves & -18 LUFS baked voices, publish a HiDPI 26.21 KiB standalone Web Player, and export frozen cw_schema_version 1.0 packs for Godot 4, Unity 6, UE5, and glTF / Blender 5.3.',
  logoBadge: 'CW',
  brandName: 'charter-worlds',
  repoUrl: 'https://github.com/charter-worlds/charter-worlds',
  npmUrl: 'https://www.npmjs.com/package/charter-worlds',
  footerText:
    'MIT Licensed — built by <a href="https://mcp-tool-shop.github.io/" style="color:var(--color-muted);text-decoration:underline">MCP Tool Shop</a>',

  hero: {
    badge: 'v0.11.0 · Living Worlds · MIT',
    headline: 'Living 3DGS worlds,',
    headlineAccent: 'baked, populated & shipped anywhere.',
    description:
      'Walk our live dual-360° Apache-2.0 baked demo at 60 FPS in WebGL2, author floor-snapped 3D standees, multi-state props, inventory, quests, 4-tier sandboxed saves, and -18 LUFS baked Kokoro voices with 5-pass reachability auditing, publish a HiDPI 26.21 KiB standalone Web Player, or export frozen cw_schema_version: "1.0" packs for Godot 4, Unity 6, UE5, and glTF / Blender 5.3.',
    primaryCta: { href: './demo/', label: 'Try Live Dual-360° Demo →' },
    secondaryCta: { href: 'handbook/', label: 'Read the Handbook' },
    previews: [
      { label: 'Init Demo', code: 'charter-worlds init ./my-world --demo' },
      { label: 'Bake Capped', code: 'charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --max-splats 150000' },
      { label: 'Bake Voices', code: 'charter-worlds bake-voices ./my-world --voice af_heart --format auto' },
      { label: 'Web Player', code: 'charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only' },
      { label: 'Export glTF', code: 'charter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only' },
      { label: 'Verify', code: 'gh attestation verify charter-worlds-0.11.0.tgz --repo charter-worlds/charter-worlds' },
    ],
  },

  sections: [
    {
      kind: 'features',
      id: 'features',
      title: 'Why Charter Worlds v0.11.0 (Living Worlds)',
      subtitle: 'One cohesive capture-to-RPG-to-engine loop: bake commercial-safe 3DGS rooms, author standees, multi-state props, inventory, quests, 4-tier saves, and -18 LUFS voices, walk HiDPI WebGL2 worlds at 60 FPS, and ship frozen schema 1.0 packs anywhere.',
      features: [
        {
          title: 'Inventory, Quests, Multi-State Props & Baked Voices',
          desc: 'Author consumables, merchant barter swaps, multi-stage quests, 1–8 frame prop-strip standees, and offline -18 LUFS Kokoro voice stems (bake-voices + WebAudio ducking + WCAG captions) backed by lazy @ai-rpg-engine/* + @mcptoolshop/roll (0 B on pure walkthroughs).',
        },
        {
          title: '4-Tier Sandboxed Saves & Local / Colab Apache-2.0 Baking',
          desc: 'IndexedDB -> localStorage -> .cwsave.json -> CW1. clipboard saves (0 storage touches on walkthrough/ephemeral worlds), paired with CLI-only local/Colab Apache-2.0 MapAnything + pycolmap BA + Brush v0.3.0 SH0 baking.',
        },
        {
          title: 'Frozen `cw_schema_version: "1.0"` Multi-Engine Packs',
          desc: 'Co-registered SH0 splats + binary room.collision.glb (CW_Occupant_*, multi-state CW_Hotspot_* propMachine & prop-strip), sprites/*, voices/*, additive questsSummary, and rpg/content-pack.json with zero-plugin triggers for Godot 4, Unity 6, UE5, and Blender 5.3.',
        },
        {
          title: 'HiDPI `26.21 KiB` Web Player, OSPS L1/L2 100% & 3-Browser CI',
          desc: 'ResizeObserver Retina WebGL2 Player (<= 27.5 KiB core gz9, 37 WCAG 2.1 AA axe audits across Chromium/Firefox/WebKit), 0 CodeQL alerts, 320 tests (91.96% / 80.93% V8), 12 fast-check fuzz suites, and 42-component offline CycloneDX SBOM.',
        },
      ],
    },
    {
      kind: 'code-cards',
      id: 'usage',
      title: 'Capture, Bake, Walk & Export Anywhere',
      cards: [
        {
          title: 'Scaffold the 3-Room MIT Demo or Bake Locally ($0)',
          code: 'npx charter-worlds init ./my-world --demo\ncharter-worlds doctor --bake\ncharter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset balanced-10k --max-splats 150000',
        },
        {
          title: 'Export Static Web Player or Playable Engine Packs',
          code: 'charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only\ncharter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only\ncharter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only',
        },
      ],
    },
  ],
};
