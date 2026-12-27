/**
 * Vite dev server for the "Siege of Kronenfels" video. Stand-alone: no login, no API, no game server.
 * Serves the game's models from web/assets and the CC0 nature models and character moves of rnr_artwork
 * under /nature/ and /moves/.
 *
 *   npx vite --config promo/siege/siege.vite.config.js      (from web/)
 */

import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { defineConfig } from 'vite';

const NATURE = process.env.SIEGE_NATURE || 'D:/RelicsnRockets/rnr_artwork/4_promo/input';
const MOVES = process.env.SIEGE_MOVES || 'D:/RelicsnRockets/rnr_artwork/1_models/input/KayKit_Character_Animations_1.1/Animations/gltf/Rig_Medium';
const TYPES = { '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.png': 'image/png', '.bin': 'application/octet-stream' };

/** Serve a folder outside of web/ under a URL prefix (read only). */
const folder = (prefix, dir) => (server) => server.middlewares.use(prefix, (req, res, next) => {
  const file = normalize(join(dir, decodeURIComponent(req.url.split('?')[0])));
  if (!file.startsWith(normalize(dir)) || !existsSync(file) || !statSync(file).isFile()) return next();
  res.setHeader('Content-Type', TYPES[extname(file)] || 'application/octet-stream');
  return createReadStream(file).pipe(res);
});

const artwork = {
  name: 'siege-artwork',
  configureServer(server) {
    folder('/nature', NATURE)(server);
    folder('/moves', MOVES)(server);
  },
};

export default defineConfig({
  root: resolve(__dirname, '../..'),
  cacheDir: resolve(__dirname, '../../node_modules/.vite-siege'),
  plugins: [artwork],
  optimizeDeps: {
    entries: ['promo/siege/index.html', 'promo/siege/probe.html', 'promo/siege/probe_moves.html'],
    include: [
      'three',
      'three/addons/loaders/GLTFLoader.js',
      'three/addons/loaders/KTX2Loader.js',
      'three/addons/libs/meshopt_decoder.module.js',
      'three/addons/utils/BufferGeometryUtils.js',
      'three/addons/utils/SkeletonUtils.js',
      'three/addons/objects/Water.js',
      'three/addons/postprocessing/EffectComposer.js',
      'three/addons/postprocessing/RenderPass.js',
      'three/addons/postprocessing/BokehPass.js',
      'three/addons/postprocessing/UnrealBloomPass.js',
      'three/addons/postprocessing/OutputPass.js',
      'three/addons/postprocessing/ShaderPass.js',
      'three/addons/postprocessing/TexturePass.js',
      'three/addons/environments/RoomEnvironment.js',
    ],
  },
  // no hot reload: an edit must never reload the page in the middle of a recording. Only this folder is watched, so
  // that a new page gets the edited modules.
  server: { port: 5191, strictPort: true, hmr: false, watch: { ignored: ['**/node_modules/**', '**/assets/**', '**/dist/**', '**/js/**', '**/e2e/**', '**/tests/**'] } },
});
