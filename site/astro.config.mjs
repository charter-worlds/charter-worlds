// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import tailwindcss from '@tailwindcss/vite';

// https://astro.build/config
export default defineConfig({
  site: 'https://charter-worlds.github.io',
  base: '/charter-worlds',
  integrations: [
    starlight({
      title: 'Charter Worlds',
      description:
        'Local-first 3DGS & Living Worlds studio — bake Apache-2.0 rooms locally or on Colab, author standees, multi-state props, combat, parley, 5-slot equipment, NPC memory, quests, 4-tier saves & -18 LUFS voices, publish a 26.39 KiB Web Player, and export frozen cw_schema_version 1.0 packs for Godot 4, Unity 6, UE5, and glTF / Blender 5.3.',
      favicon: '/favicon.svg',
      disable404Route: true,
      logo: {
        src: './src/assets/lantern.svg',
        alt: 'Charter Worlds',
        href: '/charter-worlds/',
        replacesTitle: false,
      },
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/charter-worlds/charter-worlds' },
      ],
      sidebar: [
        {
          label: 'Start Here',
          items: [
            { label: 'Handbook Overview', slug: 'handbook' },
            { label: 'Getting Started & Guided Tutorial', slug: 'handbook/getting-started' },
          ],
        },
        {
          label: 'Build & Bake Worlds',
          items: [
            { label: 'Local RTX & Colab Baking', slug: 'handbook/local-baking' },
            { label: 'Spatial Studio, Alignment & WalkGrid', slug: 'handbook/usage' },
            { label: 'Standees, Props, Dialogues & Quests', slug: 'handbook/living-worlds' },
            { label: 'Combat, Cognition, Equipment & Memory', slug: 'handbook/combat-and-equipment' },
            { label: 'Offline Voices, Foley & WebAudio', slug: 'handbook/voices-and-audio' },
            { label: 'Standalone Web Player, Saves & Hosting', slug: 'handbook/web-player-and-saves' },
          ],
        },
        {
          label: 'Verify & Ship',
          items: [
            { label: 'Town Auditor & 30-Code Catalog', slug: 'handbook/town-audit' },
            { label: 'Multi-Engine Export Guide', slug: 'handbook/engine-exports' },
          ],
        },
        {
          label: 'Contracts & Internals',
          items: [
            { label: 'Frozen v1.0 Contracts & SemVer', slug: 'handbook/contracts-and-schemas' },
            { label: 'CLI, HTTP/WS Server & TS API', slug: 'handbook/reference' },
            { label: 'System Architecture', slug: 'handbook/architecture' },
            { label: 'Security & Trust Matrix', slug: 'handbook/security' },
          ],
        },
      ],
      customCss: ['./src/styles/starlight-custom.css'],
      components: {
        Search: './src/components/Search.astro',
      },
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
});
