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
        'Walkable neural room & town authoring studio — open-source world models first (Zing-0.5 / Iris-5B), Genie 4 cloud option, and @ai-rpg-engine/sidecar Play Mode.',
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
