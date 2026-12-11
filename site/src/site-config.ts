import type { SiteConfig } from '@mcptoolshop/site-theme';

export const config: SiteConfig = {
  title: 'Charter Worlds',
  description:
    'Walkable 3DGS & neural room studio — bake Apache-2.0 rooms locally with --max-splats & optional pycolmap global BA, stream-compact 256 MiB .ply scans 14x into .spz v3, publish a HiDPI 26.85 KiB standalone Web Player, and export playable Godot 4, Unity 6, UE5, and glTF / Blender 5.3 packs.',
  logoBadge: 'CW',
  brandName: 'charter-worlds',
  repoUrl: 'https://github.com/charter-worlds/charter-worlds',
  npmUrl: 'https://www.npmjs.com/package/charter-worlds',
  footerText:
    'MIT Licensed — built by <a href="https://mcp-tool-shop.github.io/" style="color:var(--color-muted);text-decoration:underline">MCP Tool Shop</a>',

  hero: {
    badge: 'v0.9.0 · MIT',
    headline: 'Walkable 3DGS worlds,',
    headlineAccent: 'baked & shipped anywhere.',
    description:
      'Walk our live dual-360° Apache-2.0 baked demo at 60 FPS in WebGL2, bake splat-capped rooms locally with MapAnything-Apache + pycolmap BA + Brush v0.3.0, publish a lean 3-dep HiDPI 26.85 KiB standalone Web Player, or export playable trigger-wired packs for Godot 4, Unity 6, UE5, and glTF / Blender 5.3.',
    primaryCta: { href: './demo/', label: 'Try Live Dual-360° Demo →' },
    secondaryCta: { href: 'handbook/local-baking/', label: 'Local Baking Guide' },
    previews: [
      { label: 'Init Demo', code: 'charter-worlds init ./my-world --demo' },
      { label: 'Bake Capped', code: 'charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --max-splats 150000' },
      { label: 'Pose Gate', code: 'charter-worlds inspect colmap ./scan/sparse/0 --json' },
      { label: 'Export glTF', code: 'charter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only' },
      { label: 'Colab Bake', code: 'charter-worlds bake ./frames --room chapel-nave --colab --colab-gpu T4 --colab-cap 5.0' },
      { label: 'Verify', code: 'gh attestation verify charter-worlds-0.9.0.tgz --repo charter-worlds/charter-worlds' },
    ],
  },

  sections: [
    {
      kind: 'features',
      id: 'features',
      title: 'Why Charter Worlds v0.9.0',
      subtitle: 'One cohesive capture-to-engine loop: bake commercial-safe 3DGS rooms locally with strict splat budgets, walk HiDPI WebGL2 worlds at 60 FPS, and ship playable packs to Web, Godot 4, Unity 6, UE5, and Blender 5.3.',
      features: [
        {
          title: 'Local Apache-2.0 Baking (`--max-splats` & `pycolmap` Global BA)',
          desc: 'CLI-only `doctor --bake`, `inspect colmap`, and `bake --max-splats <N>` combine facebook/map-anything-apache, automatic optional BSD-3 pycolmap global bundle adjustment (1.74–2.56 cm 360° ATE), 3-step splat capping, and Brush v0.3.0 SH0 compaction.',
        },
        {
          title: 'HiDPI `26.85 KiB` Web Player & Dual-360° Live Showcase',
          desc: 'ResizeObserver-driven Retina WebGL2 rendering with CSS-px pin alignment, scaled HiDPI EWA clamping, preserveDrawingBuffer: false, 10 cm WalkGrid wall containment, mobile 44x44 touch pad, and live 113k–128k cropped 360° demo rooms at 60 FPS.',
        },
        {
          title: 'Playable Multi-Engine Packs (Godot 4 · Unity 6 · UE5 · Blender 5.3)',
          desc: 'Co-registered SH0 splats + binary room.collision.glb paired with zero-plugin-dependency triggers (CharterRoomController.gd, Scripts/CharterRoomTriggers.cs, UE5 PlayerStart + TriggerBox) and native Blender 5.3.0 .splat.glb import verified.',
        },
        {
          title: 'Lean 3-Dep Runtime, OSPS L1/L2 100% & 3-Browser WebGL2 CI',
          desc: 'Only sharp, ws, and zod at runtime (offline 34-component CycloneDX SBOM, optional @google/genai peer), OpenSSF #17933 Passing 100% / Silver 98%, 0 CodeQL alerts, 221 tests (92.9% / 82.6% zero-jsdom V8), and Chromium + Firefox + WebKit CI.',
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
