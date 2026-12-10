import type { SiteConfig } from '@mcptoolshop/site-theme';

export const config: SiteConfig = {
  title: 'Charter Worlds',
  description:
    'Walkable 3DGS & neural room studio — normalize any .spz/.ply scan, extract 10 cm walkable collision & shader depth fog, publish a 26.0 KB zero-React standalone Web Player, and export 1-click packs for Godot 4, Unity 6, Unreal Engine 5, and glTF.',
  logoBadge: 'CW',
  brandName: 'charter-worlds',
  repoUrl: 'https://github.com/charter-worlds/charter-worlds',
  npmUrl: 'https://www.npmjs.com/package/charter-worlds',
  footerText:
    'MIT Licensed — built by <a href="https://mcp-tool-shop.github.io/" style="color:var(--color-muted);text-decoration:underline">MCP Tool Shop</a>',

  hero: {
    badge: 'v0.6.0 · MIT',
    headline: 'Walkable 3DGS worlds,',
    headlineAccent: 'shipped to every engine.',
    description:
      'Import any Polycam, Scaniverse, PostShot, Brush, Nerfstudio, or FlashWorld .spz/.ply scan, level and grade it at 60 FPS with depth fog & AABB crop, extract ceiling-immune 10 cm walkable collision, publish a 26.0 KB standalone Web Player, or export 1-click packs for Godot 4, Unity 6, UE5, and glTF.',
    primaryCta: { href: './demo/', label: 'Try Live Demo →' },
    secondaryCta: { href: 'handbook/engine-exports/', label: 'Multi-Engine Guide' },
    previews: [
      { label: 'Init Demo', code: 'charter-worlds init ./my-world --demo' },
      { label: 'Play Web', code: 'charter-worlds play cloister-chapel-demo --data-dir ./my-world' },
      { label: 'Export Godot', code: 'charter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only' },
      { label: 'Export glTF', code: 'charter-worlds export engine ./my-world --target gltf --zip ./world-gltf.zip --commercial-only' },
      { label: 'Verify', code: 'gh attestation verify charter-worlds-0.6.0.tgz --repo charter-worlds/charter-worlds' },
    ],
  },

  sections: [
    {
      kind: 'features',
      id: 'features',
      title: 'Why Charter Worlds v0.6.0',
      subtitle: 'One cohesive creator-to-engine loop: normalize any 3DGS capture, extract walkable collision & shader mood, and export cleanly to Web, Godot 4, Unity 6, UE5, and glTF 2.0.',
      features: [
        {
          title: '10 cm Walkable Geometry (WalkGrid + room.collision.glb)',
          desc: 'Ceiling-immune 2.5D heightfield extraction with Studio 2D blocker/bridge overrides, smooth sliding-capsule wall containment and step climbing in the Web Player, and binary glTF 2.0 collision + CW_Spawn/Portal/Hotspot markers.',
        },
        {
          title: '1-Click Multi-Engine Export (Godot 4 · Unity 6 · UE5 · glTF)',
          desc: 'SH0-honest normalization baker emitting canonical .spz v3 (RUB), COLMAP .ply (RDF), and ratified KHR_gaussian_splatting .splat.glb paired with co-registered .collision.glb, world.cw.json, and compile-safe glue scripts.',
        },
        {
          title: 'Shader Depth Fog, Grading, AABB Crop & 26.0 KB Web Player',
          desc: 'Premultiplied-alpha-safe exposure, RGB tint, exponential depth fog, and AABB floater crop alongside XSS-safe Lore Cards, SVG Town Map (M), FPS Pointer-Lock (L), quality presets, acoustic room Foley, and live /demo/.',
        },
        {
          title: 'OpenSSF Grade B (8.2 / 191%), 0 CodeQL Alerts & 21-Audit Chromium CI',
          desc: '21 WCAG 2.1 AA axe audits across Studio, WalkGrid, Atmosphere, Engine Export, subpath Player, and live 3-room /demo/ (0 CSP/console errors), 8 fast-check fuzz suites, 94.4%/83.7% coverage, reproducible builds, and Immutable Releases.',
        },
      ],
    },
    {
      kind: 'code-cards',
      id: 'usage',
      title: 'Author, Walk & Export Anywhere',
      cards: [
        {
          title: 'Scaffold the 3-Room MIT Demo & Play Locally ($0)',
          code: 'npx charter-worlds init ./my-world --demo\nnpx charter-worlds play cloister-chapel-demo --data-dir ./my-world\nnpx charter-worlds --data-dir ./my-world',
        },
        {
          title: 'Export Static Web Player or Co-Registered Engine Packs',
          code: 'charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only\ncharter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only\ncharter-worlds export engine ./my-world --target gltf --zip ./gltf-pack.zip --commercial-only',
        },
      ],
    },
  ],
};
