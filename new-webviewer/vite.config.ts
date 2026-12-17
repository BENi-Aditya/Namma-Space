import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const app = fileURLToPath(new URL('../apps/viewer', import.meta.url));
// `npm run dev` borrows the model library from the running Python server (start-viewer)
const library = process.env.NAMMA_SERVER ?? 'http://127.0.0.1:8080';
const proxy = { target: library, changeOrigin: true };

export default defineConfig({
  plugins: [react()],
  base: './',
  publicDir: false,
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: { '/models.json': proxy, '/models/': proxy, '/boundaries/': proxy, '/pois/': proxy, '/spatial/': proxy, '/buildings/': proxy, '/api/': proxy, '/vendor/': proxy },
  },
  // the built viewer is committed into the static app, so serving it needs only Python
  build: {
    target: 'es2022',
    outDir: app,
    emptyOutDir: false,
    assetsDir: 'viewer-assets',
    chunkSizeWarningLimit: 4000,
    rollupOptions: { input: ['viewer.html', 'super-editor.html'].map((page) => fileURLToPath(new URL(page, import.meta.url))) },
  },
  worker: { format: 'es' },
});
