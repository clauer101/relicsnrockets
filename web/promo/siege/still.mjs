#!/usr/bin/env node
/**
 * Pictures of the film for checks.
 *   node promo/siege/still.mjs <outdir> <t> [<t> ...] [--size 960x540] [--ss 1] [--free '{"pos":[..],"look":[..],"shot":0,"t":1}' ...]
 */
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const a = process.argv.slice(2);
const out = a.shift();
const free = [];
const times = [];
let size = [960, 540];
let ss = 1;
while (a.length) {
  const x = a.shift();
  if (x === '--size') size = a.shift().split('x').map(Number);
  else if (x === '--ss') ss = Number(a.shift());
  else if (x === '--free') free.push(JSON.parse(a.shift()));
  else times.push(Number(x));
}
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] });
const page = await browser.newPage({ viewport: { width: size[0], height: size[1] } });
page.on('pageerror', (e) => console.log('ERR', e.message));
page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) || m.text().startsWith('[siege]')) console.log(m.type(), m.text().slice(0, 600)); });
await page.goto(`http://localhost:5191/promo/siege/index.html?ss=${ss}`);
await page.waitForFunction(() => window.__probe?.ready, null, { timeout: 170000 });
const shoot = async (name) => { await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); await page.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 90 }); };
for (const t of times) {
  const t0 = Date.now();
  const info = await page.evaluate((x) => window.__siege.draw(x), t);
  await shoot(`t${t.toFixed(2).padStart(5, '0')}`);
  console.log(t, JSON.stringify(info), `${Date.now() - t0} ms`);
}
for (const [i, o] of free.entries()) { await page.evaluate((x) => window.__siege.still(x), o); await shoot(`free${i}`); }
await browser.close();
