#!/usr/bin/env node
/**
 * Frame-exact recording of promo shots.
 *
 *   node promo/capture.mjs <shot> [<shot> ...] [--format wide|tall] [--preview] [--fps 60]
 *                          [--from 0] [--to <seconds>] [--out <dir>] [--param key=value ...] [--headed]
 *
 *   --preview   960x540 (540x960 tall), 30 fps, JPEG: fast check of the camera moves
 *   (default)   1920x1080 (1080x1920 tall) at pixel ratio 2 = 3840x2160 PNG frames, 60 fps
 *   --from/--to record only a time range (to check or re-record a detail)
 *   --param     override a shot parameter, e.g. --param radius=5  (numbers are parsed)
 *
 * Frames go to <PROMO_ROOT>/frames/<take>/<format>/<quality>/<shot>/f00001.png (take: PROMO_TAKE, default v2).
 * Requires the promo Vite server (npx vite --config promo/promo.vite.config.js).
 */

import { readFileSync, mkdirSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
import { openBrowser, worldUrl, FRAMES } from './lib/session.mjs';

const args = process.argv.slice(2);
const shots = [];
const opt = { format: 'wide', preview: false, fps: null, from: 0, to: null, out: null, params: {}, headed: false };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--format') opt.format = args[++i];
  else if (a === '--preview') opt.preview = true;
  else if (a === '--fps') opt.fps = Number(args[++i]);
  else if (a === '--from') opt.from = Number(args[++i]);
  else if (a === '--to') opt.to = Number(args[++i]);
  else if (a === '--out') opt.out = args[++i];
  else if (a === '--headed') opt.headed = true;
  else if (a === '--probe') opt.probe = true;
  else if (a === '--param') {
    const [k, v] = args[++i].split('=');
    opt.params[k] = Number.isFinite(Number(v)) && v !== '' ? Number(v) : v;
  } else shots.push(a);
}
if (!shots.length) {
  console.error('usage: capture.mjs <shot> ... [--format wide|tall] [--preview] [--from s] [--to s] [--param k=v]');
  process.exit(1);
}

const tall = opt.format === 'tall';
const W = tall ? 1080 : 1920;
const H = tall ? 1920 : 1080;
const scale = opt.preview ? 0.5 : 2;
const fps = opt.fps ?? (opt.preview ? 30 : 60);
const quality = opt.preview ? 'preview' : 'final';
const virtualTime = readFileSync(new URL('./cinema/virtual_time.js', import.meta.url), 'utf8');

const { browser, context } = await openBrowser({ width: W, height: H, scale, headless: !opt.headed });
await context.addInitScript(virtualTime);

for (const shotId of shots) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
    else if (m.text().startsWith('[promo]')) console.log('  ', m.text());
  });

  // The shot decides which fixture the world opens with (its `fixture` export is read from the module text).
  const src = readFileSync(new URL(`./shots/${shotId}.js`, import.meta.url), 'utf8');
  const fixture = /fixture:\s*'([a-z0-9-]+)'/.exec(src)?.[1] || 'promo-valley';
  const t0 = Date.now();
  await page.goto(worldUrl(fixture));
  await page.waitForFunction(() => window.__world?.ready, null, { timeout: 180000 });
  await page.evaluate(async () => {
    const { startCinema } = await import('/promo/cinema/runtime.js');
    await startCinema();
  });

  const info = await page.evaluate(async ({ shotId: id, format, params }) => window.__cinema.loadShot(id, { format, params }), { shotId, format: opt.format, params: opt.params });
  const shotFps = opt.fps ?? (opt.preview ? 30 : info.fps);
  const total = Math.round(info.duration * shotFps);
  const first = Math.round(opt.from * shotFps);
  const last = opt.to != null ? Math.min(total, Math.round(opt.to * shotFps)) : total;

  // Models and the world settle in real time, then the clock freezes.
  await page.evaluate(async () => { await window.__cinema.dir.settle(); });
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__vt.setManual());

  const dir = opt.out || `${FRAMES}/${opt.format}/${quality}/${shotId}`;
  // clear old frames file by file (the folder itself may be open in another program)
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) if (/^f\d+\.(png|jpg)$/.test(f)) rmSync(`${dir}/${f}`, { force: true });
  const ext = opt.preview ? 'jpg' : 'png';
  console.log(`${shotId} [${opt.format}, ${quality}] ${info.duration}s @ ${shotFps} fps, frames ${first + 1}..${last} → ${dir}`);

  const dtMs = 1000 / shotFps;
  const badFrames = [];
  const t1 = Date.now();
  // Bring the scene to `first` without writing frames (time keeps running, so shots with timelines stay right).
  const warm = Math.max(0, first);
  for (let i = 0; i < last; i++) {
    const t = i / shotFps;
    await page.evaluate(async ({ t: tt, dt, step }) => {
      await window.__vt.advance(dt);
      await window.__cinema.update(tt, dt / 1000);
      await window.__vt.flush(); // models that finished loading replace their placeholders before rendering
      await window.__vt.frame();
      if (step) await window.__vt.presented();
      return window.__cinema.placeholders();
    }, { t, dt: dtMs, step: i >= warm }).then((n) => { if (n) badFrames.push([i + 1, n]); });
    if (i >= warm) {
      const file = `${dir}/f${String(i - warm + 1).padStart(5, '0')}.${ext}`;
      await page.screenshot({ path: file, type: opt.preview ? 'jpeg' : 'png', ...(opt.preview ? { quality: 88 } : {}) });
    }
    if (opt.probe && (i + 1) % Math.round(shotFps) === 0) {
      const b = await page.evaluate(() => { const s = window.__cinema.dir.battle; return s && { t: +s.t.toFixed(1), life: s.life, alive: s.critters.length, pending: s.pending.length, shots: s.shots.length, prog: s.critters.map((c) => +c.progress.toFixed(2)).slice(0, 6) }; });
      console.log('  probe t=' + ((i + 1) / shotFps).toFixed(1), JSON.stringify(b));
    }
    if ((i + 1) % 60 === 0) process.stdout.write(`\r  frame ${i + 1}/${last}  ${(((Date.now() - t1) / (i + 1))).toFixed(0)} ms/frame   `);
  }
  process.stdout.write('\n');
  writeFileSync(`${dir}/shot.json`, JSON.stringify({ shot: shotId, format: opt.format, quality, fps: shotFps, frames: last - warm, from: opt.from, params: opt.params, recorded: new Date().toISOString() }, null, 1));
  if (badFrames.length) console.log(`  WARNING: placeholders on screen in ${badFrames.length} frames, first: frame ${badFrames[0][0]} (${badFrames[0][1]} items) — a model did not load`);
  if (errors.length) console.log('  page errors:', [...new Set(errors)].slice(0, 8));
  if (errors.some((e) => /Shader Error|context lost/i.test(e))) {
    console.log('  FAILED: the graphics card lost shaders, models or light may be missing: record this shot again');
    process.exitCode = 2;
  }
  console.log(`  done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  await page.close();
}
await browser.close();
