import type { SiteConfig } from '@mcptoolshop/site-theme';

export const config: SiteConfig = {
  title: 'Charter Worlds',
  description:
    'Walkable 3DGS & Living Worlds studio — bake Apache-2.0 rooms locally or on Colab, populate scenes with floor-snapped 3D standees, branching RPG dialogues & 5-pass reachability auditing, publish a HiDPI 29.69 KiB standalone Web Player, and export frozen cw_schema_version 1.0 packs for Godot 4, Unity 6, UE5, and glTF / Blender 5.3.',
  logoBadge: 'CW',
  brandName: 'charter-worlds',
  repoUrl: 'https://github.com/charter-worlds/charter-worlds',
  npmUrl: 'https://www.npmjs.com/package/charter-worlds',
  footerText:
    'MIT Licensed — built by <a href="https://mcp-tool-shop.github.io/" style="color:var(--color-muted);text-decoration:underline">MCP Tool Shop</a>',

  hero: {
    badge: 'v0.10.0 · Living Worlds · MIT',
    headline: 'Living 3DGS worlds,',
    headlineAccent: 'baked, populated & shipped anywhere.',
    description:
      'Walk our live dual-360° Apache-2.0 baked demo at 60 FPS in WebGL2, place floor-snapped 3D character standees with branching browser-pure RPG dialogues and 5-pass reachability auditing, publish a HiDPI 29.69 KiB standalone Web Player, or export frozen cw_schema_version: "1.0" packs for Godot 4, Unity 6, UE5, and glTF / Blender 5.3.',
    primaryCta: { href: './demo/', label: 'Try Live Dual-360° Demo →' },
    secondaryCta: { href: 'handbook/', label: 'Read the Handbook' },
    previews: [
      { label: 'Init Demo', code: 'charter-worlds init ./my-world --demo' },
      { label: 'Bake Capped', code: 'charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --max-splats 150000' },
      { label: 'Colab Bake', code: 'charter-worlds bake ./frames --room chapel-nave --colab --colab-gpu T4 --colab-cap 5.0' },
      { label: 'Web Player', code: 'charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only' },
      { label: 'Export glTF', code: 'charter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only' },
      { label: 'Verify', code: 'gh attestation verify charter-worlds-0.10.0.tgz --repo charter-worlds/charter-worlds' },
    ],
  },

  sections: [
    {
      kind: 'features',
      id: 'features',
      title: 'Why Charter Worlds v0.10.0 (Living Worlds)',
      subtitle: 'One cohesive capture-to-RPG-to-engine loop: bake commercial-safe 3DGS rooms, populate them with 3D standees and branching dialogues, walk HiDPI WebGL2 worlds at 60 FPS, and ship frozen schema 1.0 packs anywhere.',
      features: [
        {
          title: '3D Standees, Branching Dialogues & Browser-Pure RPG Runtime',
          desc: 'Place floor-snapped 1/4/8-direction WebP standees (<= 128 KiB straight-RGBA border-dilated) with 0.30 m solid collision, WalkGrid LOS pin dimming, DialogueAuthoringPanel, 5-pass polynomial auditing, and lazy browser-pure @ai-rpg-engine/* + @mcptoolshop/roll (0 B on pure walkthroughs).',
        },
        {
          title: 'Local & Colab Apache-2.0 Baking (`--max-splats` & `pycolmap` BA)',
          desc: 'CLI-only `doctor --bake [--colab]`, `inspect colmap`, and `bake --max-splats <N>` combine facebook/map-anything-apache, optional BSD-3 pycolmap global BA (1.74–2.56 cm ATE), 3-step splat capping, Brush v0.3.0 SH0 compaction, and 2x T4 Colab batch sharding.',
        },
        {
          title: 'Frozen `cw_schema_version: "1.0"` Multi-Engine Packs',
          desc: 'Co-registered SH0 splats + binary room.collision.glb (CW_Occupant_*, CW_Portal_*, CW_Hotspot_*), sprites/*, and optional rpg/content-pack.json paired with zero-plugin triggers for Godot 4, Unity 6, UE5, and Blender 5.3.',
        },
        {
          title: 'HiDPI `29.69 KiB` Web Player, OSPS L1/L2 100% & 3-Browser CI',
          desc: 'ResizeObserver Retina WebGL2 Player (<= 30 KiB core gz9, 28 WCAG 2.1 AA axe audits across Chromium/Firefox/WebKit), 0 CodeQL alerts, 281 tests (92.07% / 81.04% V8), 11 fast-check fuzz suites, and 42-component offline CycloneDX SBOM.',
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
