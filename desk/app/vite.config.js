import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// The desk app is a static bundle the Worker serves under /app/ (see ../README.md, The app).
// `--mode proto` builds it with relative paths and sample data, for a card's prototype.
export default defineConfig(({ mode }) => ({
  plugins: [svelte()],
  base: mode === 'proto' ? './' : '/app/',
  build: { outDir: mode === 'proto' ? 'dist-proto' : 'dist', emptyOutDir: true, assetsInlineLimit: 0 },
}));
