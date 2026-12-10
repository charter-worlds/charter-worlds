import type { SiteConfig } from '@mcptoolshop/site-theme';

export const config: SiteConfig = {
  title: 'Charter Worlds',
  description:
    'Walkable neural room & town authoring studio — multi-room 60–120 FPS WebGL2 baked 3DGS (.spz / .ply), portable .cwbundle.tgz bundles with SPDX license provenance, open-source world models, and @ai-rpg-engine/sidecar Play Mode.',
  logoBadge: 'CW',
  brandName: 'charter-worlds',
  repoUrl: 'https://github.com/charter-worlds/charter-worlds',
  npmUrl: 'https://www.npmjs.com/package/charter-worlds',
  footerText:
    'MIT Licensed — built by <a href="https://mcp-tool-shop.github.io/" style="color:var(--color-muted);text-decoration:underline">MCP Tool Shop</a>',

  hero: {
    badge: 'v0.3.0 · MIT',
    headline: 'Walkable neural worlds,',
    headlineAccent: 'authored locally first.',
    description:
      'Design connected rooms, streets, districts, cast members, and <= 44 KB 16:9 visual anchors in a $0 WCAG 2.1 AA offline studio — walk multi-room baked 3DGS (.spz / .ply) spaces via Web Worker + LRU cache, package license-verified .cwbundle.tgz towns, stream Zing-0.5, Iris-5B, or opt-in Genie 4, and play through @ai-rpg-engine/sidecar.',
    primaryCta: { href: '#usage', label: 'Quick Start' },
    secondaryCta: { href: 'handbook/', label: 'Read the Handbook' },
    previews: [
      { label: 'Run CLI', code: 'npx charter-worlds --port 4310' },
      { label: 'Bundle', code: 'charter-worlds bundle export chapel-threshold --out chapel.cwbundle.tgz --commercial-only' },
      { label: '3DGS Codec', code: "import { decodeSplatBytes } from 'charter-worlds/splat-codec'" },
      { label: 'Verify', code: 'gh attestation verify charter-worlds-0.3.0.tgz --repo charter-worlds/charter-worlds' },
    ],
  },

  sections: [
    {
      kind: 'features',
      id: 'features',
      title: 'Why Charter Worlds',
      subtitle: 'Built for multi-room 3DGS continuity, portable license-verified town bundles, and verifiable supply-chain trust.',
      features: [
        {
          title: 'Multi-Room 60–120 FPS Baked 3DGS (.spz / .ply)',
          desc: 'Off-main-thread module Web Worker decoding, 3-room / <= 36 MiB CPU LRU cache, 1-neighbor idle prefetch, explicit WebGL2 disposal + context-loss recovery, and directional entryPoses with [Capture Entry Pose].',
        },
        {
          title: 'Portable .cwbundle.tgz & Asset License Provenance',
          desc: 'Zero-dependency deterministic POSIX ustar bundles inspectable with standard tar -tzf, per-file SHA-256 verification, 256 MiB gzip-bomb caps, and --commercial-only / --strip-nc guards for CC-BY-NC-SA-4.0 assets.',
        },
        {
          title: 'Open-Source World Models & Sidecar Play Mode',
          desc: 'Stream Apache-2.0 Zing-0.5 or Iris-5B over loopback ws://127.0.0.1:8090, rehearse offline at $0/s, and run @ai-rpg-engine/sidecar Play Mode with canonical sha256: packs and allowlisted subprocess env.',
        },
        {
          title: 'Audited Security, Fuzzing & Attested Releases',
          desc: 'realpathSync containment, timing-safe CSRF, strict CSP (0 Chromium violations), 0 WCAG 2.1 AA axe violations, fast-check fuzzing, 90/80 coverage, reproducible builds, CycloneDX SBOM, and Sigstore provenance.',
        },
      ],
    },
    {
      kind: 'code-cards',
      id: 'usage',
      title: 'Launch, Bundle & Verify',
      cards: [
        {
          title: 'Start the Studio Server ($0 Offline Default)',
          code: 'npm install -g charter-worlds\ncharter-worlds --port 4310 --data-dir ./my-worlds\n# Open http://127.0.0.1:4310',
        },
        {
          title: 'Export a Commercial-Safe Town Bundle (.cwbundle.tgz)',
          code: 'charter-worlds bundle export chapel-threshold --out chapel.cwbundle.tgz --commercial-only --strip-nc\ntar -tzf chapel.cwbundle.tgz',
        },
      ],
    },
  ],
};
