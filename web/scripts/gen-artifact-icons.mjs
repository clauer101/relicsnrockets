/**
 * Draws the artifact icon, a golden fleur-de-lis, procedurally and writes it as
 * PNG. Only the left half is described; the right half is its mirror image in
 * darker gold, which gives the petals a raised ridge down the middle. The blue
 * glow of a theft-protected artifact is added by CSS.
 *
 * Run from web/: node scripts/gen-artifact-icons.mjs
 */

import { chromium } from '@playwright/test';

const SIZE = 128;
const OUT = 'assets/sprites/hud/artifact.png';

/** Left half in a 24×24 box, mirrored at x = 12. */
const HALF = [
  // upper petal
  'M12 1C9.2 4 8 6.8 8.6 9.4C9.2 11.8 10.6 13 11 15H12Z',
  // curled side petal
  'M11 15C10.8 10.6 8.4 7.4 5.2 7.6C2.4 7.8 .8 10.2 1.5 12.7C2.1 14.8 4.6 15.6 6.1 14.1C4.7 14.2 3.8 13 4.3 11.9C4.9 10.6 6.9 10.6 8 12C8.7 12.900 9.100 14 9.200 15Z',
  // tail below the band
  'M10.9 17C10.4 19 8.8 20.4 6.2 19.9C6.800 22 9.600 22.200 11 20.200L12 18V17Z',
  // lower tip
  'M10.400 17C10.600 19.600 11.200 21.300 12 23V17Z',
  // band
  'M12 14.400H7.600Q6.600 14.400 6.600 15.900T7.600 17.400H12Z',
];

const half = (fill) => HALF.map((d) => `<path d="${d}" fill="url(#${fill})"/>`).join('');
const outline = HALF.map((d) => `<path d="${d}"/>`).join('');
const mirror = 'translate(24 0) scale(-1 1)';

const gradient = (id, stops) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="1" x2="0" y2="23">`
  + stops.map((color, i) => `<stop offset="${i / (stops.length - 1)}" stop-color="${color}"/>`).join('')
  + '</linearGradient>';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24" style="display:block">
  <defs>${gradient('light', ['#fff3b8', '#f4c94e', '#c8912a'])}${gradient('shade', ['#e9bd4c', '#b9831f', '#7d540f'])}</defs>
  <g fill="none" stroke="#2a1b05" stroke-width="1.3" stroke-linejoin="round">${outline}<g transform="${mirror}">${outline}</g></g>
  ${half('light')}<g transform="${mirror}">${half('shade')}</g>
</svg>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE } });
await page.setContent(`<body style="margin:0">${svg}</body>`);
await page.screenshot({ path: OUT, omitBackground: true });
await browser.close();
