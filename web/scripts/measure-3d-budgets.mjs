#!/usr/bin/env node
/**
 * Measure the 3D world against its performance budgets
 * (tasks/3D_MAP_MIGRATION.md §5.10) on the dev server — never prod.
 *
 * Opens a harness map (`?harness=<fixture>`) in headless Chromium (software
 * WebGL), waits until every tower model is loaded, then reports one full frame
 * (incl. shadow pass) with towers only and with 100 synthetic critters per
 * era mix (window.__world.stress). Frame times under software WebGL are not
 * representative; draw calls, triangles, textures and download size are.
 *
 * Usage:
 *   node scripts/measure-3d-budgets.mjs [hi|lo] [fixture]
 *   fixture: a file in tools/fixtures/maps (default many-tower-types;
 *            all-tower-types = 66 towers of all 30 types)
 * Env: BASE_URL (default http://dev.relicsnrockets.io, resolved to localhost),
 *      API_URL (default http://localhost:8180).
 * Logs in as the persistent dev e2e account (web/e2e/world_helpers.js).
 */

import { chromium } from 'playwright';
import { E2E_USER, E2E_PASS } from '../e2e/world_helpers.js';

const QUALITY = process.argv[2] === 'lo' ? 'lo' : 'hi';
const FIXTURE = process.argv[3] || 'many-tower-types';
const BASE_URL = process.env.BASE_URL || 'http://dev.relicsnrockets.io';
const API_URL = process.env.API_URL || 'http://localhost:8180';
const MIXES = {
  stone: ['SLAVE', 'CLUBMAN', 'SWORDMAN'],
  medieval: ['KNIGHT', 'BOWMAN', 'PIKENEER'],
  modern: ['SPECOPS', 'SMALL_TANK', 'DRONE'],
  worst: ['WARRIOR', 'SPECOPS', 'SIEGE_RAM'],
};
const BUDGET_CALLS = { hi: 1500, lo: 600 };

const PROD = /localhost:(8000|8080)|\/\/(www\.)?relicsnrockets\.io/;
if (PROD.test(BASE_URL) || PROD.test(API_URL)) throw new Error('Refusing to measure against prod — use the dev server.');

const login = await (await fetch(`${API_URL}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: E2E_USER, password: E2E_PASS }),
})).json();
if (!login.success) throw new Error(`login failed: ${JSON.stringify(login)}`);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--host-resolver-rules=MAP dev.relicsnrockets.io 127.0.0.1'],
});
const page = await browser.newPage({ viewport: QUALITY === 'lo' ? { width: 412, height: 915 } : { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript((t) => localStorage.setItem('e3_jwt_token', t), login.token);

const t0 = Date.now();
await page.goto(`${BASE_URL}/?harness=${FIXTURE}&quality=${QUALITY}`);
await page.waitForFunction(() => window.__world?.ready, null, { timeout: 60000 });
await page.waitForFunction(() => window.__world.structures.stats().placeholders === 0, null, { timeout: 300000 });
const loadS = (Date.now() - t0) / 1000;

/** One full frame (all render passes) with the loop paused. */
const frame = () => page.evaluate(() => {
  const w = window.__world.world;
  const info = w.renderer.info;
  w.renderer.setAnimationLoop(null);
  info.autoReset = false;
  info.reset();
  w.renderer.render(w.scene, w.camera);
  const out = { calls: info.render.calls, tris: info.render.triangles, textures: info.memory.textures };
  info.autoReset = true;
  const seen = new Set();
  let bytes = 0;
  w.scene.traverse((o) => {
    for (const m of o.material ? [].concat(o.material) : []) {
      for (const k in m) {
        const t = m[k];
        if (t?.isTexture && !seen.has(t)) {
          seen.add(t);
          if (t.image?.width) bytes += t.image.width * t.image.height * 4 * 1.33; // RGBA8 + mipmaps
        }
      }
    }
  });
  out.textureMB = Math.round(bytes / 1048576);
  w.renderer.setAnimationLoop(() => w._frame());
  return out;
});

const base = await frame();
const env = await page.evaluate(() => ({
  downloadMB: performance.getEntriesByType('resource').filter((e) => e.name.endsWith('.glb'))
    .reduce((s, e) => s + e.encodedBodySize, 0) / 1048576,
  shadows: window.__world.world.renderer.shadowMap.enabled,
  towers: window.__world.structures.stats(),
}));
const budget = BUDGET_CALLS[QUALITY];
const flag = (calls) => (calls <= budget ? 'ok' : `OVER (${budget})`);
console.log(`${QUALITY} · ${FIXTURE}: ${env.towers.structures} structures, load ${loadS.toFixed(1)} s, `
  + `download ${env.downloadMB.toFixed(1)} MB, shadows ${env.shadows ? 'on' : 'off'}`);
console.log(`  towers only  calls ${base.calls} ${flag(base.calls)} · tris ${base.tris} · textures ${base.textures} · ~${base.textureMB} MB`);

for (const [name, iids] of Object.entries(MIXES)) {
  await page.evaluate((list) => window.__world.stress(100, list), iids);
  await page.waitForFunction(() => window.__world.critters.count === 100
    && [...window.__world.critters._items.values()].every((i) => !i.placeholder), null, { timeout: 300000 });
  const r = await frame();
  console.log(`  +100 ${name.padEnd(8)} calls ${r.calls} ${flag(r.calls)} (critters ${r.calls - base.calls}) · `
    + `tris ${r.tris} · textures ${r.textures}`);
  await page.evaluate(() => window.__world.stress(0));
  await page.waitForFunction(() => window.__world.critters.count === 0, null, { timeout: 60000 });
}
if (errors.length) console.log('page errors:', errors);
await browser.close();
