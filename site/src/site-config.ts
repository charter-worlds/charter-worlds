import type { SiteConfig } from '@mcptoolshop/site-theme';

export const config: SiteConfig = {
  title: 'Charter Worlds',
  description:
    'Walkable neural room & town authoring studio — open-source world models first (Zing-0.5 / Iris-5B), Genie 4 cloud option, and @ai-rpg-engine/sidecar Play Mode.',
  logoBadge: 'CW',
  brandName: 'charter-worlds',
  repoUrl: 'https://github.com/charter-worlds/charter-worlds',
  npmUrl: 'https://www.npmjs.com/package/charter-worlds',
  footerText:
    'MIT Licensed — built by <a href="https://mcp-tool-shop.github.io/" style="color:var(--color-muted);text-decoration:underline">MCP Tool Shop</a>',

  hero: {
    badge: 'v0.1.0 · MIT',
    headline: 'Walkable neural worlds,',
    headlineAccent: 'authored locally first.',
    description:
      'Design connected rooms, streets, districts, cast members, and <= 44 KB 16:9 visual anchors in a $0 offline studio — then walk them over a unified binary WebSocket stage with Zing-0.5, Iris-5B, or opt-in Genie 4, and play directly through @ai-rpg-engine/sidecar.',
    primaryCta: { href: '#usage', label: 'Quick Start' },
    secondaryCta: { href: 'handbook/', label: 'Read the Handbook' },
    previews: [
      { label: 'Run CLI', code: 'npx charter-worlds --port 4310' },
      { label: 'Worker', code: 'python bench/colab/ws_worker.py --backend zing-0.5' },
      { label: 'Schemas', code: "import { WalkWorldProjectSchema } from 'charter-worlds'" },
    ],
  },

  sections: [
    {
      kind: 'features',
      id: 'features',
      title: 'Why Charter Worlds',
      subtitle: 'Built for deterministic room continuity, $0 offline drafting, and clean RPG runtime integration.',
      features: [
        {
          title: 'Open-Source World Models First',
          desc: 'Stream Apache-2.0 Zing-0.5 (832x480 w/ mid-stream text steering & SM120 FP8 FFN) or Iris-5B (1280x704 low-RAM) over loopback ws://127.0.0.1:8090, or rehearse at $0/s with the built-in Offline Stub.',
        },
        {
          title: '4-Tier Hybrid Visual Anchors',
          desc: 'Resolve room states deterministically from <= 44 KB 16:9 JPEG anchors: variant-directional -> variant-state -> entry-directional -> $0 zero-ghost architectural -> canonical.',
        },
        {
          title: 'Phase 2 @ai-rpg-engine/sidecar Play Mode',
          desc: 'Export canonical sha256: packs, drive byte-exact LSP stdio JSON-RPC turns with 0 dropped intake keys, and translate physical beats into cooldown-gated stage impulses.',
        },
      ],
    },
    {
      kind: 'code-cards',
      id: 'usage',
      title: 'Launch & Author',
      cards: [
        {
          title: 'Start the Studio Server ($0 Offline Default)',
          code: 'npm install -g charter-worlds\ncharter-worlds --port 4310 --data-dir ./my-worlds\n# Open http://127.0.0.1:4310',
        },
        {
          title: 'Attach Open-Source GPU Worker (Optional)',
          code: 'python bench/colab/ws_worker.py --backend zing-0.5 --precision auto\n# Inspect via topbar Worker Probe (GET /api/worker/probe)',
        },
      ],
    },
  ],
};
