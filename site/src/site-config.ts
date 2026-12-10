import type { SiteConfig } from '@mcptoolshop/site-theme';

export const config: SiteConfig = {
  title: 'Charter Worlds',
  description:
    'Walkable 3DGS & neural room studio — bake Apache-2.0 rooms locally in under 60 s, stream-compact 256 MiB .ply scans 14x into .spz v3, extract capture-aware 10 cm collision, publish a 27 kB standalone Web Player, and export playable Godot 4, Unity 6, UE5, and glTF packs.',
  logoBadge: 'CW',
  brandName: 'charter-worlds',
  repoUrl: 'https://github.com/charter-worlds/charter-worlds',
  npmUrl: 'https://www.npmjs.com/package/charter-worlds',
  footerText:
    'MIT Licensed — built by <a href="https://mcp-tool-shop.github.io/" style="color:var(--color-muted);text-decoration:underline">MCP Tool Shop</a>',

  hero: {
    badge: 'v0.7.0 · MIT',
    headline: 'Walkable 3DGS worlds,',
    headlineAccent: 'baked & shipped anywhere.',
    description:
      'Bake commercial-safe Apache-2.0 3DGS rooms locally from video or photos, stream-compact raw .ply scans up to 256 MiB (14x smaller SH0 .spz v3), import COLMAP poses for capture-aware 10 cm collision, publish a 27 kB standalone Web Player with mobile touch, or export playable trigger-wired packs for Godot 4, Unity 6, UE5, and glTF.',
    primaryCta: { href: './demo/', label: 'Try Live Demo →' },
    secondaryCta: { href: 'handbook/local-baking/', label: 'Local Baking Guide' },
    previews: [
      { label: 'Init Demo', code: 'charter-worlds init ./my-world --demo' },
      { label: 'Bake Room', code: 'charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world' },
      { label: 'Pose Gate', code: 'charter-worlds inspect colmap ./scan/sparse/0 --json' },
      { label: 'Export Godot', code: 'charter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only' },
      { label: 'Verify', code: 'gh attestation verify charter-worlds-0.7.0.tgz --repo charter-worlds/charter-worlds' },
    ],
  },

  sections: [
    {
      kind: 'features',
      id: 'features',
      title: 'Why Charter Worlds v0.7.0',
      subtitle: 'One cohesive capture-to-engine loop: bake Apache-2.0 3DGS rooms locally, stream-compact huge .ply scans 14x, extract capture-aware walkable collision, and export playable packs to Web, Godot 4, Unity 6, UE5, and glTF 2.0.',
      features: [
        {
          title: 'Local Apache-2.0 Room Baking & COLMAP Health Gate',
          desc: 'CLI-only `doctor --bake`, `inspect colmap`, and `bake` orchestrating facebook/map-anything-apache + Brush v0.3.0 (--sh-degree 0) in under 60 s with automatic OPPOSITE_VIEW_COLLAPSE gating and 14x streaming .spz v3 compaction.',
        },
        {
          title: '256 MiB Streaming .ply Ingest & Capture-Aware WalkGrid',
          desc: 'Progressive-slab binary-LE .ply ingest strips f_rest_* on the fly into canonical RUB .spz v3; COLMAP pose import derives captureEnvelope frustum-fan bounds, 0.55 m spawn clearance, soft yaw cone lock, and mobile touch play.',
        },
        {
          title: 'Playable Multi-Engine Runtime Glue (Godot 4 · Unity 6 · UE5 · glTF)',
          desc: 'Co-registered SH0 splats + room.collision.glb paired with zero-plugin-dependency runtime triggers: CharterRoomController.gd, Scripts/CharterRoomTriggers.cs, and UE5 PlayerStart + tagged TriggerBox spawner.',
        },
        {
          title: 'OpenSSF Grade B (8.2 / 191%), 0 CodeQL Alerts & 23-Audit Chromium CI',
          desc: '23 WCAG 2.1 AA axe audits across Studio, COLMAP Pose Import, WalkGrid, Atmosphere, Engine Export, subpath Player, and live 3-room /demo/ (0 CSP/console errors), 9 fast-check fuzz suites, 92.6%/81.5% coverage, reproducible builds, and Immutable Releases.',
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
          code: 'npx charter-worlds init ./my-world --demo\ncharter-worlds doctor --bake\ncharter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world',
        },
        {
          title: 'Export Static Web Player or Playable Engine Packs',
          code: 'charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only\ncharter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only\ncharter-worlds export engine ./my-world --target unity --zip ./unity-pack.zip --commercial-only',
        },
      ],
    },
  ],
};
