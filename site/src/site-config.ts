import type { SiteConfig } from '@mcptoolshop/site-theme';

export const config: SiteConfig = {
  title: 'Charter Worlds',
  description:
    'Walkable neural & 3DGS room studio — normalize any .spz/.ply scan with SplatTransform, place walkable 3D doorway portals, publish a 19 KB standalone Web Player for GitHub Pages or itch.io, and run open-source world models or @ai-rpg-engine/sidecar.',
  logoBadge: 'CW',
  brandName: 'charter-worlds',
  repoUrl: 'https://github.com/charter-worlds/charter-worlds',
  npmUrl: 'https://www.npmjs.com/package/charter-worlds',
  footerText:
    'MIT Licensed — built by <a href="https://mcp-tool-shop.github.io/" style="color:var(--color-muted);text-decoration:underline">MCP Tool Shop</a>',

  hero: {
    badge: 'v0.4.0 · MIT',
    headline: 'Walkable 3DGS worlds,',
    headlineAccent: 'playable anywhere.',
    description:
      'Import any Polycam, Scaniverse, PostShot, Brush, Nerfstudio, or FlashWorld .spz/.ply scan, level it non-destructively at 60 FPS, connect rooms with walkable 3D doorway portals, and publish a 19 KB zero-React standalone Web Player for local play, GitHub Pages, or itch.io.',
    primaryCta: { href: './demo/', label: 'Try Live Demo →' },
    secondaryCta: { href: 'handbook/', label: 'Read the Handbook' },
    previews: [
      { label: 'Init Demo', code: 'charter-worlds init ./my-world --demo' },
      { label: 'Studio', code: 'npx charter-worlds --port 4310' },
      { label: 'Play', code: 'charter-worlds play chapel-threshold.cwbundle.tgz' },
      { label: 'Export itch.io', code: 'charter-worlds export player chapel-threshold --out ./dist-player --zip ./chapel-itch.zip' },
      { label: 'Verify', code: 'gh attestation verify charter-worlds-0.4.0.tgz --repo charter-worlds/charter-worlds' },
    ],
  },

  sections: [
    {
      kind: 'features',
      id: 'features',
      title: 'Why Charter Worlds v0.4.0',
      subtitle: 'One cohesive creator-to-player loop: normalize any 3DGS capture, wire spatial doorways, and publish zero-chrome playable worlds.',
      features: [
        {
          title: 'Universal 3DGS Normalization (SplatTransform + FLAG_ANTIALIASED)',
          desc: 'Non-destructive Y-Up (.SPZ/Scaniverse), Y-Down (.PLY/COLMAP/PostShot/Polycam), and Z-Up (Blender/Nerfstudio) presets, live 60 FPS sliders, Niantic SPZ Mip-Splatting antialiasing, rigid ΔM portal locking, and floater-resistant [Auto-Center & Floor].',
        },
        {
          title: 'Walkable 3D Doorway Portals & Spatial Hysteresis',
          desc: 'Place per-room 3D doorway plaques over 60–120 FPS WebGL2 splats with [Place Portal Ahead], anti-ping-pong PortalTriggerGuard walk-through hysteresis, smooth fade transitions, and < 15 ms LRU room swaps.',
        },
        {
          title: '19 KB Zero-React Standalone Web Player (GitHub Pages & itch.io)',
          desc: 'Export any town to a relative-path static folder or 1-click root-index.html itch.io .zip (write-only PKZIP) with an iframe-focusing [Enter] plaque, touch controls, and 2D anchor fallback — or launch locally via charter-worlds play.',
        },
        {
          title: 'OpenSSF Grade B (8.1 / 189%) & Real Subpath Chromium CI',
          desc: '14 WCAG 2.1 AA axe audits across Studio & non-root subpath static Player (0 CSP/console errors), 6 fast-check fuzz suites, 93.5%/82.3% coverage, reproducible builds, CycloneDX SBOM, and Sigstore attestations.',
        },
      ],
    },
    {
      kind: 'code-cards',
      id: 'usage',
      title: 'Author, Play & Publish',
      cards: [
        {
          title: 'Start Studio or Play a Town Locally ($0)',
          code: 'npm install -g charter-worlds\ncharter-worlds --port 4310 --data-dir ./my-worlds\ncharter-worlds play ./chapel-threshold.cwbundle.tgz',
        },
        {
          title: 'Export Static Web Player + itch.io .zip (Commercial-Safe)',
          code: 'charter-worlds export player chapel-threshold --out ./dist-player --zip ./chapel-itch.zip --commercial-only --strip-nc\ncharter-worlds bundle inspect ./chapel-threshold.cwbundle.tgz',
        },
      ],
    },
  ],
};
