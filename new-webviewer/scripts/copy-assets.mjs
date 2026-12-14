// Before a build: drop the previous bundle and copy the runtime files the viewer fetches.
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';

const app = '../apps/viewer';
rmSync(`${app}/viewer-assets`, { recursive: true, force: true });
mkdirSync(`${app}/vendor`, { recursive: true });
const viewer = 'node_modules/@playcanvas/supersplat-viewer';
copyFileSync(`${viewer}/dist/zstd-decoder.wasm`, `${app}/vendor/zstd-decoder.wasm`);
copyFileSync(`${viewer}/LICENSE`, `${app}/vendor/LICENSE-supersplat-viewer.txt`);
copyFileSync('node_modules/playcanvas/LICENSE', `${app}/vendor/LICENSE-playcanvas.txt`);
copyFileSync(`${viewer}/THIRD_PARTY_NOTICES.md`, `${app}/vendor/THIRD_PARTY_NOTICES.md`);
copyFileSync('node_modules/react/LICENSE', `${app}/vendor/LICENSE-react.txt`);
