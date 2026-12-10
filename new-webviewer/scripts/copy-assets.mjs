// The viewer fetches its ZSTD decoder (needed for SPZ v4) at runtime; serve it from public/.
import { copyFileSync, mkdirSync } from 'node:fs';

mkdirSync('public/vendor', { recursive: true });
copyFileSync(
  'node_modules/@playcanvas/supersplat-viewer/dist/zstd-decoder.wasm',
  'public/vendor/zstd-decoder.wasm',
);
copyFileSync('node_modules/@playcanvas/supersplat-viewer/LICENSE', 'public/vendor/LICENSE-supersplat-viewer.txt');
copyFileSync('node_modules/playcanvas/LICENSE', 'public/vendor/LICENSE-playcanvas.txt');
copyFileSync(
  'node_modules/@playcanvas/supersplat-viewer/THIRD_PARTY_NOTICES.md',
  'public/vendor/THIRD_PARTY_NOTICES.md',
);
