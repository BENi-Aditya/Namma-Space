// Dev server launcher. If test-data/scene.path exists, its first line names a local
// scene served at /__test-scene (see vite.config.ts).
import { existsSync, readFileSync } from 'node:fs';
import './copy-assets.mjs';

if (!process.env.NAMMA_TEST_SCENE && existsSync('test-data/scene.path')) {
  process.env.NAMMA_TEST_SCENE = readFileSync('test-data/scene.path', 'utf8').trim();
}
const { createServer } = await import('vite');
const server = await createServer();
await server.listen();
server.printUrls();
