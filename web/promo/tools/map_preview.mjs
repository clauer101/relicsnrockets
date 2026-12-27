#!/usr/bin/env node
/**
 * Flat picture of the promo worlds and maps, to judge a maze before it is filmed.
 *
 *   node promo/tools/map_preview.mjs <out dir> [world ...] [--maps]
 *
 * Without --maps it draws the bare world (land, maze curve, outline); with it the finished map fixtures.
 */

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { hexCorners, hexDisk, hexToPixel, parseKey } from '../../js/lib/hex.js';
import { WORLDS, buildWorld } from './worlds.mjs';
import { pathStats } from './maze_layout.mjs';
import { keyOf } from './land.mjs';

const LAND_COLORS = { lake: '#3f86c4', river: '#4f9ad8', bridge: '#a5713a', forest: '#2f6b35', field: '#d9b54a', rock: '#7d7f86' };
const FLOOR = ['#8fbf6a', '#a9c77c', '#c9d29a'];
const hexPoly = (h, size = 1) => { const p = hexToPixel(h.q, h.r, 1); return hexCorners(p.x, p.y, size).map((c) => `${c.x.toFixed(2)},${c.y.toFixed(2)}`).join(' '); };

/** SVG of a world; `tiles`: map fixture tiles to draw on it. */
export function drawWorld({ terrain, path, own, tiles = null, view = 34 }) {
  const type = new Map(terrain.tiles.map((t) => [`${t.q},${t.r}`, t.type]));
  const floor = new Map(terrain.terraces.levels.map(([q, r, f]) => [`${q},${r}`, f]));
  const steep = new Set(terrain.terraces.slopes.map(([q, r]) => `${q},${r}`));
  const out = [];
  for (const h of hexDisk(0, 0, 30)) {
    const k = keyOf(h);
    const t = type.get(k);
    const color = t ? LAND_COLORS[t] : steep.has(k) ? '#a58a5e' : FLOOR[floor.get(k) ?? 0];
    out.push(`<polygon points="${hexPoly(h, 1.01)}" fill="${color}"/>`);
    if (t === 'forest' || t === 'field') out.push(`<polygon points="${hexPoly(h, 0.45)}" fill="#0002"/>`);
  }
  const mine = tiles ? Object.keys(tiles) : [...own];
  for (const k of mine) {
    const v = tiles?.[k];
    const kind = typeof v === 'string' ? v : v?.type;
    const base = String(v?.iid || '').startsWith('BASE_');
    const water = v?.iid && /HARBOR|SHIPYARD|DOCKS|PORT/.test(v.iid) && !/AIR/.test(v.iid);
    let color = '#ffffff30';
    if (tiles) {
      color = kind === 'empty' ? '#ffffff30' : kind === 'spawnpoint' ? '#ffe600' : base ? '#ff2fd0' : water ? '#ff8800' : kind === 'building' ? '#8a4fd0' : '#c23a2a';
    }
    out.push(`<polygon points="${hexPoly(parseKey(k), 0.9)}" fill="${color}" stroke="#0006" stroke-width=".06"/>`);
  }
  const line = path.map((h) => { const p = hexToPixel(h.q, h.r, 1); return `${p.x.toFixed(2)},${p.y.toFixed(2)}`; }).join(' ');
  out.push(`<polyline points="${line}" fill="none" stroke="#fff" stroke-width=".55" stroke-linejoin="round" stroke-linecap="round"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-view} ${-view * 0.8} ${view * 2} ${view * 1.6}" width="1500" height="1200">${out.join('')}</svg>`;
}

const args = process.argv.slice(2);
const dir = args.shift();
const maps = args.includes('--maps');
const names = args.filter((a) => !a.startsWith('--'));
if (dir) {
  mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1500, height: 1200 } });
  const shoot = async (name, svg) => {
    await page.setContent(`<body style="margin:0">${svg}</body>`);
    await page.screenshot({ path: `${dir}/${name}.png` });
  };
  if (maps) {
    const root = new URL('../../tools/fixtures/maps/', import.meta.url);
    for (const name of names) {
      const file = new URL(`${name}.json`, root);
      if (!existsSync(file)) throw new Error(`no map ${name}`);
      const map = JSON.parse(readFileSync(file, 'utf8'));
      const list = map.stages ?? [map];
      for (const [i, s] of list.entries()) {
        await shoot(map.stages ? `${name}_${i}` : name, drawWorld({ terrain: map.terrain, path: s.path.map(([q, r]) => ({ q, r })), tiles: s.tiles, view: 24 }));
      }
    }
  } else {
    for (const name of names.length ? names : Object.keys(WORLDS)) {
      const w = buildWorld(name);
      console.log(name, `${w.own.size} hexes,`, JSON.stringify(pathStats(w.path)));
      await shoot(name, drawWorld(w));
    }
  }
  await browser.close();
}
