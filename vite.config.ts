import { defineConfig } from 'vite';

export default defineConfig({
  // Use relative paths, so the built game works in any folder of a website
  // (for example https://name.github.io/fight-friends/).
  base: './',
  build: {
    // Keep character pictures inside the game's one script file, so the
    // single-file build still needs nothing else.
    assetsInlineLimit: 4 * 1024 * 1024,
  },
});
