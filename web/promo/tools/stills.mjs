#!/usr/bin/env node
/**
 * Single pictures of a promo map from free camera positions, to judge maps, light and framing before filming.
 *
 *   node promo/tools/stills.mjs <list.json> <out dir>
 *
 * list.json: [{name, map, stage?, era?, mood?, light?:{overrides of the mood}, pos:[x,y,z], look:[x,y,z], fov?, shadow?:[x,y,z,radius], dof?, glow?}]
 * or, in front of the city gate, {gate:[forward, side, height], aim?:[forward, side, height]} instead of pos and look.
 * Heights are above the ground at that point. Requires the promo Vite server.
 */

import { mkdirSync, readFileSync } from 'node:fs';
import { openBrowser, worldUrl } from '../lib/session.mjs';

const [listFile, out] = process.argv.slice(2);
const list = JSON.parse(readFileSync(listFile, 'utf8'));
mkdirSync(out, { recursive: true });
const { browser, context } = await openBrowser({ width: 1920, height: 1080, scale: 1 });
const byMap = Map.groupBy(list, (s) => s.map);
for (const [map, shots] of byMap) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.text().startsWith('[promo]')) errors.push(m.text()); });
  await page.goto(worldUrl(map));
  await page.waitForFunction(() => window.__world?.ready, null, { timeout: 180000 });
  await page.evaluate(async () => {
    const { startCinema } = await import('/promo/cinema/runtime.js');
    await startCinema();
    window.__cinema.look.showLand();
  });
  for (const s of shots) {
    await page.evaluate(async (o) => {
      const { look, dir, rig } = window.__cinema;
      await dir.stage(o.stage ?? 0);
      if (o.era) { dir.setEra(o.era); }
      look.mood(o.mood ?? 'golden', o.light);
      look.glow(...(o.glow ?? [0.35, 0.85]));
      look.dof(o.dof ?? null);
      const up = ([px, py, pz]) => dir.at(px, pz, py);
      const pose = o.gate
        ? { pos: dir.atGate(...o.gate), look: dir.atGate(...(o.aim ?? [0, 0, 1])), fov: o.fov ?? 40 }
        : { pos: up(o.pos), look: up(o.look), fov: o.fov ?? 40 };
      const [x, , z, r] = o.shadow ?? [pose.look[0], 0, pose.look[2], 26];
      look.shadowAround(dir.at(x, z), r);
      rig.use(() => pose);
      await new Promise((r2) => setTimeout(r2, 300));
      await dir.settle();
      window.__world.world.requestRender();
      await new Promise((r2) => setTimeout(r2, 900));
    }, s);
    await page.screenshot({ path: `${out}/${s.name}.jpg`, type: 'jpeg', quality: 90 });
    console.log(s.name);
  }
  if (errors.length) console.log('  page messages:', [...new Set(errors)].slice(0, 8));
  await page.close();
}
await browser.close();
