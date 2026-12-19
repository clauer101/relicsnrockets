#!/usr/bin/env node
/**
 * Collects id, fixture, duration, doc and params of every shot module (without running a shot) into
 * promo/edit/shots.json — the Drehbuch generator (make_drehbuch.mjs) reads it.
 */

import { readdirSync, writeFileSync } from 'node:fs';
import { openBrowser, VITE_URL } from '../lib/session.mjs';

const ids = readdirSync(new URL('../shots/', import.meta.url)).filter((f) => /^s\d\d_.*\.js$/.test(f)).map((f) => f.replace('.js', '')).sort();
const { browser, context } = await openBrowser({ width: 640, height: 360, scale: 1 });
const page = await context.newPage();
await page.goto(`${VITE_URL}/world.html?harness=promo-small`);
await page.waitForFunction(() => window.__world?.ready, null, { timeout: 180000 });
const docs = await page.evaluate(async (list) => {
  const out = {};
  for (const id of list) {
    const m = (await import(/* @vite-ignore */ `/promo/shots/${id}.js`)).default;
    out[id] = { id: m.id, fixture: m.fixture, duration: m.duration, fps: m.fps, doc: m.doc || null, params: m.params || {} };
  }
  return out;
}, ids);
await browser.close();
writeFileSync(new URL('../edit/shots.json', import.meta.url), JSON.stringify(docs, null, 1));
console.log(`${ids.length} shots → promo/edit/shots.json`);
