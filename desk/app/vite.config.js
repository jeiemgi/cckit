import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';

// The desk app. `vite build` writes one script and one stylesheet, static/app.js and static/app.css,
// which the Worker serves to the page at /app (see ../README.md, The app). They are committed, so a
// deploy needs no build step: run `pnpm build` here after changing src/ and commit both files.
// `--mode proto` builds a standalone copy with sample data into dist-proto/, for a card's prototype.
export default defineConfig(({ mode }) => (mode === 'proto'
  ? { plugins: [tailwindcss(), svelte()], base: './', build: { outDir: 'dist-proto', emptyOutDir: true, assetsInlineLimit: 0 } }
  : {
      plugins: [tailwindcss(), svelte()],
      build: {
        outDir: '../static',
        emptyOutDir: false,
        cssCodeSplit: false,
        modulePreload: false,
        rollupOptions: {
          input: 'src/main.js',
          output: { entryFileNames: 'app.js', assetFileNames: 'app.css', inlineDynamicImports: true },
        },
      },
    }));
