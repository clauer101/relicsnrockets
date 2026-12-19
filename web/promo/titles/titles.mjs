#!/usr/bin/env node
/**
 * Renders the title cards of the promo video as transparent PNGs (both formats).
 *   node promo/titles/titles.mjs            → D:/RelicsnRockets/promo/titles/<wide|tall>/<id>.png
 * Texts live in TITLES below; edit them and run again, then re-run the assemble step (see DREHBUCH.md).
 */

import { mkdirSync } from 'node:fs';
import { openBrowser, PROMO_ROOT, VITE_URL } from '../lib/session.mjs';

export const TITLES = {
  t_build: { kind: 'chapter', text: 'Build your Empire' },
  t_research: { kind: 'chapter', text: 'Research an extensive Tech Tree' },
  t_defense: { kind: 'chapter', text: 'Plan your Defense' },
  t_eras: { kind: 'chapter', text: 'Evolve through the Eras' },
  t_end: { kind: 'chapter', text: 'And in the End' },
  t_prevail: { kind: 'chapter', text: 'Prevail…' },
  t_maybe: { kind: 'big', text: 'Maybe.' },
  t_endcard: { kind: 'end', text: "Relics'N'Rockets", tag: 'BUILD · RESEARCH · DEFEND', url: 'relicsnrockets.io' },
};

const sizes = { wide: [1920, 1080], tall: [1080, 1920] };
const { browser, context } = await openBrowser({ width: 1920, height: 1080, scale: 1, headless: true });
for (const [fmt, [w, h]] of Object.entries(sizes)) {
  mkdirSync(`${PROMO_ROOT}/titles/${fmt}`, { recursive: true });
  const page = await context.newPage();
  await page.setViewportSize({ width: w, height: h });
  for (const [id, t] of Object.entries(TITLES)) {
    const qs = new URLSearchParams({ ...t, fmt }).toString();
    await page.goto(`${VITE_URL}/promo/titles/titles.html?${qs}`);
    await page.waitForFunction(() => document.body.dataset.ready === '1');
    await page.screenshot({ path: `${PROMO_ROOT}/titles/${fmt}/${id}.png`, omitBackground: true });
  }
  await page.close();
}
await browser.close();
console.log('titles written to', `${PROMO_ROOT}/titles`);
