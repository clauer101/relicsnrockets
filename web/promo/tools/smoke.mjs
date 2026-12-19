#!/usr/bin/env node
/**
 * Diagnostic: open the 3D world on a fixture and save one screenshot plus the
 * renderer info. Usage: node promo/tools/smoke.mjs [fixture] [out.png]
 */

import { openBrowser, VITE_URL, PROMO_ROOT } from '../lib/session.mjs';

const fixture = process.argv[2] || 'promo-pfaffenlautern';
const out = process.argv[3] || `${PROMO_ROOT}/frames/smoke.png`;

const { browser, context } = await openBrowser({ width: 1280, height: 720 });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

const t0 = Date.now();
await page.goto(`${VITE_URL}/world.html?harness=${fixture}`);
await page.waitForFunction(() => window.__world?.ready, null, { timeout: 120000 });
await page.waitForFunction(() => window.__world.structures.stats().placeholders === 0, null, { timeout: 300000 });
await page.waitForTimeout(3000);
const info = await page.evaluate(() => {
  const w = window.__world;
  const gl = w.world.renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown',
    stats: w.world.stats(),
    structures: w.structures.stats(),
    buildings: w.buildings.iids.length,
    era: w.summary?.current_era,
    isDev: w.summary?.is_dev,
  };
});
await page.screenshot({ path: out });
console.log(`loaded in ${((Date.now() - t0) / 1000).toFixed(1)} s`, JSON.stringify(info, null, 1));
if (errors.length) console.log('errors:', errors.slice(0, 10));
await browser.close();
