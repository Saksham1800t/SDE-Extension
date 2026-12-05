import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.json' with { type: 'json' };

export default defineConfig({
  plugins: [react(), tailwindcss(), crx({ manifest })],
  server: { port: 5173, strictPort: true, hmr: { port: 5173 } },
  build: {
    target: 'es2022',
    // Vite's dynamic-import helper would inject <link rel=modulepreload> into the host page's <head> when the
    // content script loads the axe-core chunk, which breaks "never write to the host DOM" (RULES.md rule 2).
    modulePreload: false,
    rollupOptions: { input: { panel: 'src/devtools/panel/panel.html' } },
  },
});
