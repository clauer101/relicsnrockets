#!/usr/bin/env node
/** Diagnostic: report what the WallLayer shows on a fixture. Usage: node promo/tools/probe_wall.mjs [fixture] */
import { openBrowser, VITE_URL } from '../lib/session.mjs';
const fixture = process.argv[2] || 'promo-small';
const { browser, context } = await openBrowser({ width: 960, height: 540 });
const page = await context.newPage();
await page.goto(`${VITE_URL}/world.html?harness=${fixture}`);
await page.waitForFunction(() => window.__world?.ready, null, { timeout: 120000 });
await page.waitForTimeout(3000);
console.log(JSON.stringify(await page.evaluate(async () => {
  const { state } = await import('/js/state.js');
  const c = state.items?.catalog || {};
  return { shown: window.__world.walls.shown, summaryBuildings: state.summary?.buildings, wallCatalog: ['EARTH_WALL', 'PALISADE'].map((i) => [i, c[i]?.placement, c[i]?.model]) };
}), null, 1));
await browser.close();
