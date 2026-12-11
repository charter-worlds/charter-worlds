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
        'Walkable 3DGS & neural room studio — local Apache-2.0 room baking (--max-splats & optional pycolmap BA), 256 MiB streaming .ply compaction, HiDPI 26.85 KiB Web Player, and playable Godot 4, Unity 6, UE5, and glTF / Blender 5.3 packs.',
      disable404Route: true,
      logo: {
        src: './src/assets/logo.png',
        alt: 'Charter Worlds',
        href: '/charter-worlds/',
        replacesTitle: false,
      },
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/charter-worlds/charter-worlds' },
      ],
      sidebar: [
        {
          label: 'Handbook',
          items: [
            { label: 'Handbook Overview', slug: 'handbook' },
            { label: 'Getting Started', slug: 'handbook/getting-started' },
            { label: 'Studio & Play Mode Guide', slug: 'handbook/usage' },
            { label: 'Local Apache-2.0 Room Baking', slug: 'handbook/local-baking' },
            { label: 'Multi-Engine Export Guide', slug: 'handbook/engine-exports' },
            { label: 'CLI, Server & Protocol Reference', slug: 'handbook/reference' },
            { label: 'Architecture', slug: 'handbook/architecture' },
            { label: 'Security & Trust Matrix', slug: 'handbook/security' },
          ],
        },
      ],
      customCss: ['./src/styles/starlight-custom.css'],
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
});
