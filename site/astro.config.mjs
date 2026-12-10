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
        'Walkable 3DGS & neural room studio — 10 cm walkable collision, shader depth fog & grading, 26.0 KB Web Player, and 1-click multi-engine packs for Godot 4, Unity 6, UE5, and glTF.',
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
          items: [{ autogenerate: { directory: 'handbook' } }],
        },
      ],
      customCss: ['./src/styles/starlight-custom.css'],
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
});
