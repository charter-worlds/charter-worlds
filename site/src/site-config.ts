import type { SiteConfig } from '@mcptoolshop/site-theme';

export const config: SiteConfig = {
  title: 'Charter Worlds',
  description:
    'Walkable neural & 3DGS room studio — normalize any .spz/.ply scan, place walkable 3D doorways & inspectable hotspots with soft-lock auditing, publish a 23.8 KB zero-React standalone Web Player with SVG Town Map & live /demo/, and run open-source world models or @ai-rpg-engine/sidecar.',
  logoBadge: 'CW',
  brandName: 'charter-worlds',
  repoUrl: 'https://github.com/charter-worlds/charter-worlds',
  npmUrl: 'https://www.npmjs.com/package/charter-worlds',
  footerText:
    'MIT Licensed — built by <a href="https://mcp-tool-shop.github.io/" style="color:var(--color-muted);text-decoration:underline">MCP Tool Shop</a>',

  hero: {
    badge: 'v0.5.0 · MIT',
    headline: 'Walkable 3DGS worlds,',
    headlineAccent: 'playable anywhere.',
    description:
      'Import any Polycam, Scaniverse, PostShot, Brush, Nerfstudio, or FlashWorld .spz/.ply scan, level it non-destructively at 60 FPS, wire walkable 3D doorways and inspectable hotspots checked by a fixpoint Town Audit, and publish a 23.8 KB zero-React standalone Web Player with an interactive live /demo/.',
    primaryCta: { href: './demo/', label: 'Try Live Demo →' },
    secondaryCta: { href: 'handbook/', label: 'Read the Handbook' },
    previews: [
      { label: 'Init Demo', code: 'charter-worlds init ./my-world --demo' },
      { label: 'Studio', code: 'npx charter-worlds --data-dir ./my-world' },
      { label: 'Play', code: 'charter-worlds play cloister-chapel-demo --data-dir ./my-world' },
      { label: 'Export itch.io', code: 'charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only' },
      { label: 'Verify', code: 'gh attestation verify charter-worlds-0.5.0.tgz --repo charter-worlds/charter-worlds' },
    ],
  },

  sections: [
    {
      kind: 'features',
      id: 'features',
      title: 'Why Charter Worlds v0.5.0',
      subtitle: 'One cohesive creator-to-player loop: normalize any 3DGS capture, author interactive hotspots & doorways with soft-lock auditing, and publish zero-chrome playable worlds.',
      features: [
        {
          title: 'Universal 3DGS Normalization (SplatTransform + FLAG_ANTIALIASED)',
          desc: 'Non-destructive Y-Up (.SPZ/Scaniverse), Y-Down (.PLY/COLMAP/PostShot/Polycam), and Z-Up (Blender/Nerfstudio) presets, live 60 FPS sliders, Niantic SPZ Mip-Splatting antialiasing, rigid ΔM portal/hotspot locking, and floater-resistant [Auto-Center & Floor].',
        },
        {
          title: '3D Doorway Portals, Hotspots & Fixpoint Town Audit',
          desc: 'Place per-room 3D doorway plaques and inspectable 3D hotspots with lightweight discovery flags (setsFlag/requiresFlag/lockedMessage), guarded by PortalTriggerGuard hysteresis and a joint monotone fixpoint soft-lock auditor in Studio and bundle inspect.',
        },
        {
          title: '23.8 KB Zero-React Standalone Web Player & Live /demo/',
          desc: 'Export any town to GitHub Pages or an itch.io .zip (write-only PKZIP) with XSS-safe Lore Cards, fog-of-war SVG Town Map (M), opt-in FPS Pointer-Lock (L) + reticle [E], 64k/262k/524k Quality presets, #room= deep-links, acoustic room Foley, and 2D anchor fallback.',
        },
        {
          title: 'OpenSSF Grade B (8.2 / 191%), 0 CodeQL Alerts & 18-Audit Chromium CI',
          desc: '18 WCAG 2.1 AA axe audits across Studio, subpath Player, and the live 3-room /demo/ walkthrough (0 CSP/console errors), 7 fast-check fuzz suites, 94.3%/83.7% coverage, reproducible builds, CycloneDX SBOM, and Immutable Releases.',
        },
      ],
    },
    {
      kind: 'code-cards',
      id: 'usage',
      title: 'Author, Play & Publish',
      cards: [
        {
          title: 'Scaffold the 3-Room MIT Demo & Play Locally ($0)',
          code: 'npx charter-worlds init ./my-world --demo\nnpx charter-worlds play cloister-chapel-demo --data-dir ./my-world\nnpx charter-worlds --data-dir ./my-world',
        },
        {
          title: 'Export Static Web Player + itch.io .zip (Commercial-Safe)',
          code: 'charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only --strip-nc\ncharter-worlds bundle inspect ./chapel-threshold.cwbundle.tgz',
        },
      ],
    },
  ],
};
