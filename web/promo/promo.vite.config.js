/**
 * Vite dev server for promo recordings: serves the 3D world, models and
 * fixtures from the local source tree and forwards the API to the dev server.
 * Never point this at prod.
 *
 *   npx vite --config promo/promo.vite.config.js      (from web/)
 */

import { defineConfig } from 'vite';
import { resolve } from 'path';

const DEV_SERVER = process.env.PROMO_API || 'http://dev.relicsnrockets.io';
if (/\/\/(www\.)?relicsnrockets\.io/.test(DEV_SERVER)) throw new Error('promo recordings must use the dev server, not prod');

export default defineConfig({
  root: resolve(__dirname, '..'),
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
    ],
  },
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      '/api': { target: DEV_SERVER, changeOrigin: true },
      '/ws': { target: DEV_SERVER.replace(/^http/, 'ws'), ws: true, changeOrigin: true },
    },
  },
});
