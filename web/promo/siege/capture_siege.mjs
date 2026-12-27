#!/usr/bin/env node
/**
 * Record the film frame by frame.
 *   node promo/siege/capture_siege.mjs preview|final [--from s] [--to s] [--pages 2]
 * preview: 960x540, 30 fps, JPEG. final: 1920x1080 drawn at twice the size (3840x2160), 60 fps, PNG.
 * Frames: <PROMO_ROOT>/frames/kronenfels/<quality>/f00001.(jpg|png). Needs the siege server (siege.vite.config.js).
 * A frame depends on its time only, so several pages can share the work and any part can be recorded again.
 */
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const PROMO_ROOT = process.env.PROMO_ROOT || 'D:/RelicsnRockets/promo';
const a = process.argv.slice(2);
const quality = a[0] === 'final' ? 'final' : 'preview';
const arg = (n, d) => (a.includes(n) ? Number(a[a.indexOf(n) + 1]) : d);
const Q = { preview: { w: 960, h: 540, ss: 1, fps: 30, ext: 'jpg' }, final: { w: 1920, h: 1080, ss: 2, fps: 60, ext: 'png' } }[quality];
const dir = `${PROMO_ROOT}/frames/kronenfels/${quality}`;
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] });
const problems = new Set();
async function open() {
  const page = await browser.newPage({ viewport: { width: Q.w, height: Q.h } });
  page.on('pageerror', (e) => problems.add(e.message));
  page.on('console', (m) => { if (m.type() === 'error') problems.add(m.text().slice(0, 300)); });
  await page.goto(`http://localhost:5191/promo/siege/index.html?ss=${Q.ss}`);
  await page.waitForFunction(() => window.__probe?.ready, null, { timeout: 170000 });
  return page;
}
const pages = [];
for (let i = 0; i < arg('--pages', 2); i++) pages.push(await open());
const duration = await pages[0].evaluate(() => window.__siege.duration);
const first = Math.round(arg('--from', 0) * Q.fps);
const last = Math.round(Math.min(duration, arg('--to', duration)) * Q.fps);
let next = first;
let done = 0;
const t0 = Date.now();
await Promise.all(pages.map(async (page) => {
  while (next < last) {
    const i = next++;
    await page.evaluate(async (t) => {
      window.__siege.draw(t);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }, i / Q.fps);
    await page.screenshot({ path: `${dir}/f${String(i + 1).padStart(5, '0')}.${Q.ext}`, type: Q.ext === 'png' ? 'png' : 'jpeg', ...(Q.ext === 'jpg' ? { quality: 90 } : {}) });
    if (++done % 150 === 0) console.log(`${done}/${last - first} frames, ${Math.round((Date.now() - t0) / done)} ms each`);
  }
}));
await browser.close();
console.log(`${done} frames in ${Math.round((Date.now() - t0) / 1000)} s -> ${dir}`);
console.log(problems.size ? `page errors: ${[...problems].slice(0, 5).join(' | ')}` : 'no page errors');
