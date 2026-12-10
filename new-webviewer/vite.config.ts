import { createReadStream, statSync } from 'node:fs';
import { basename } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * Dev-only: serve ONE local scene file, named by the NAMMA_TEST_SCENE environment
 * variable, at /__test-scene so large PLYs can be tested without copying them into
 * the project. Never part of a production build.
 */
function testScene(): Plugin {
  const path = process.env.NAMMA_TEST_SCENE;
  return {
    name: 'namma-test-scene',
    apply: 'serve',
    configureServer(server) {
      if (!path) return;
      server.middlewares.use('/__test-scene', (_req, res) => {
        try {
          res.setHeader('Content-Type', 'application/octet-stream');
          res.setHeader('Content-Length', statSync(path).size);
          res.setHeader('X-Scene-Name', encodeURIComponent(basename(path)));
          createReadStream(path).pipe(res);
        } catch {
          res.statusCode = 404;
          res.end('Test scene not found');
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), testScene()],
  server: { host: '127.0.0.1', port: 5173 },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  worker: { format: 'es' },
});
