/**
 * Vite dev server for promo recordings: serves the 3D world, models and
 * fixtures from the local source tree and forwards the API to the dev server.
 * Never point this at prod.
 *
 *   npx vite --config promo/promo.vite.config.js      (from web/)
 */

import { defineConfig } from 'vite';
import { createReadStream, existsSync } from 'fs';
import { resolve } from 'path';

const DEV_SERVER = process.env.PROMO_API || 'http://dev.relicsnrockets.io';
if (/\/\/(www\.)?relicsnrockets\.io/.test(DEV_SERVER)) throw new Error('promo recordings must use the dev server, not prod');

/** Sky pictures (Poly Haven, CC0) live in the artwork repo; without them the sky is a plain gradient. */
const SKIES = process.env.PROMO_SKIES || resolve(__dirname, '../../../rnr_artwork/4_promo/input/hdri');
const skies = {
  name: 'promo-skies',
  configureServer(server) {
    server.middlewares.use('/promo-sky/', (req, res) => {
      const file = resolve(SKIES, (req.url || '').replace(/^\/|[?#].*$/g, '').replace(/[^\w.-]/g, ''));
      if (!existsSync(file) || !file.endsWith('.hdr')) { res.statusCode = 404; res.end(); return; }
      createReadStream(file).pipe(res);
    });
  },
};

export default defineConfig({
  root: resolve(__dirname, '..'),
  plugins: [skies],
  // Pre-bundle everything the cinema modules import, so Vite never re-optimizes (and reloads the page) mid-recording
  optimizeDeps: {
    include: [
      'three',
      'three/addons/controls/MapControls.js',
      'three/addons/renderers/CSS2DRenderer.js',
      'three/addons/utils/BufferGeometryUtils.js',
      'three/addons/postprocessing/EffectComposer.js',
      'three/addons/postprocessing/RenderPass.js',
      'three/addons/postprocessing/BokehPass.js',
      'three/addons/postprocessing/UnrealBloomPass.js',
      'three/addons/postprocessing/OutputPass.js',
      'three/addons/environments/RoomEnvironment.js',
      'three/addons/loaders/RGBELoader.js',
    ],
  },
  server: {
    port: 5180,
    strictPort: true,
    // No page reloads: a git pull or an edit elsewhere must not break a running recording
    hmr: false,
    proxy: {
      '/api': { target: DEV_SERVER, changeOrigin: true },
      '/ws': { target: DEV_SERVER.replace(/^http/, 'ws'), ws: true, changeOrigin: true },
    },
  },
});
