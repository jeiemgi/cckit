import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';

// The desk app. `vite build` writes one script and one stylesheet, static/app.js and static/app.css,
// plus the Board's chunk (app-board.js, app-board.css),
// which the Worker serves to the page at /app (see ../README.md, The app). They are committed, so a
// deploy needs no build step: run `pnpm build` here after changing src/ and commit both files.
// `--mode proto` builds a standalone copy with sample data into dist-proto/, for a card's prototype.
export default defineConfig(({ mode }) => (mode === 'proto'
  ? { plugins: [tailwindcss(), svelte()], base: './', build: { outDir: 'dist-proto', emptyOutDir: true, assetsInlineLimit: 0 } }
  : {
      plugins: [tailwindcss(), svelte()],
      // The Worker serves the build under /static/, so a chunk's preloaded stylesheet resolves there
      // (with the default base '/', the Board asked for /app-board.css, got 404 and never opened).
      base: '/static/',
      build: {
        outDir: '../static',
        emptyOutDir: false,
        cssCodeSplit: true,
        modulePreload: false,
        rollupOptions: {
          input: 'src/main.js',
          // The Board (SVAR Kanban) is its own chunk, loaded only when the Board opens.
          output: {
            entryFileNames: 'app.js',
            chunkFileNames: 'app-board.js',
            assetFileNames: (a) => ((a.names?.[0] ?? a.name ?? '').includes('Board') ? 'app-board.css' : 'app.css'),
          },
        },
      },
    }));
