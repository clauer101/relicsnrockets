/**
 * Shared helpers for the 3D world E2E tests (dev only).
 *
 * The persistent account `world_e2e_user` is prepared once: BASIC_TOWER is
 * unlocked by researching BASE_CAMP → FIRE_PLACE → HUNTING in real game time
 * (slow on the first run only); gold is topped up via the admin API (token from
 * ADMIN_TOKEN or data/dev/admin_token).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, worldUrl } from './fixtures.js';

export const API_URL = process.env.API_URL || 'http://localhost:8180';
export const E2E_USER = 'world_e2e_user';
export const E2E_PASS = 'World_E2e_P@ss!';
export const TOWER = 'BASIC_TOWER';
const UNLOCK_CHAIN = ['BASE_CAMP', 'FIRE_PLACE', 'HUNTING'];

export function adminToken() {
  if (process.env.ADMIN_TOKEN) return process.env.ADMIN_TOKEN;
  try {
    return readFileSync(resolve(process.cwd(), '../data/dev/admin_token'), 'utf8').trim();
  } catch {
    return null;
  }
}

/** Authenticated JSON call as the given token. */
export async function api(request, token, method, path, data) {
  const resp = await request.fetch(`${API_URL}${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
  return resp.json();
}

/** Admin JSON call (throws if no admin token is available). */
export async function adminApi(request, method, path, data) {
  const token = adminToken();
  if (!token) throw new Error('admin token required (ADMIN_TOKEN or data/dev/admin_token)');
  return api(request, token, method, path, data);
}

/**
 * Log in (signing up if needed), unlock BASIC_TOWER and top up gold.
 * @param {{gold?:number, plusTilePrice?:boolean}} [opts]
 *   plusTilePrice: also cover the current tile price (it grows with every bought tile)
 * @returns {Promise<{token:string, uid:number}>}
 */
export async function prepareE2eUser(request, { gold = 3000, plusTilePrice = false } = {}) {
  await request.post(`${API_URL}/api/auth/signup`, { data: { username: E2E_USER, password: E2E_PASS, empire_name: 'WorldE2E' } });
  const login = await (await request.post(`${API_URL}/api/auth/login`, { data: { username: E2E_USER, password: E2E_PASS } })).json();
  if (!login.success) throw new Error(`login failed: ${JSON.stringify(login)}`);
  const token = login.token;
  const done = (s) => new Set([...(s.completed_buildings || []), ...(s.completed_research || [])]);

  let items = await api(request, token, 'GET', '/api/empire/items');
  for (const iid of UNLOCK_CHAIN) {
    if (items.structures?.[TOWER]) break;
    if (done(await api(request, token, 'GET', '/api/empire/summary')).has(iid)) continue;
    await api(request, token, 'POST', '/api/empire/build', { iid });
    await expect.poll(async () => done(await api(request, token, 'GET', '/api/empire/summary')).has(iid),
      { timeout: 8 * 60 * 1000, intervals: [5000] }).toBe(true);
    items = await api(request, token, 'GET', '/api/empire/items');
  }
  expect(items.structures?.[TOWER], `${TOWER} must be unlocked`).toBeTruthy();

  const summary = await api(request, token, 'GET', '/api/empire/summary');
  const missing = gold + (plusTilePrice ? summary.tile_price ?? 0 : 0) - (summary.resources?.gold ?? 0);
  if (missing > 0 && adminToken()) {
    await adminApi(request, 'POST', `/api/admin/empire/${summary.uid}/gold-adjust`, { amount: missing, reason: 'world e2e' });
  }
  return { token, uid: summary.uid };
}

const typeOf = (v) => (typeof v === 'string' ? v : v.type);

/** Map tiles of the user without towers (keeps bought tiles and bases). */
export async function clearTowers(request, token) {
  const map = await api(request, token, 'GET', '/api/map');
  const tiles = Object.fromEntries(Object.entries(map.tiles).map(([k, v]) => {
    const type = typeOf(v);
    return [k, ['castle', 'spawnpoint', 'empty'].includes(type) ? type : 'empty'];
  }));
  return api(request, token, 'PUT', '/api/map', { tiles });
}

/** Open the 3D app with a token; ambient tower clips off for software WebGL. */
export async function openWorld(page, token, { viewport = { width: 1280, height: 800 }, hash = '' } = {}) {
  await page.setViewportSize(viewport);
  await page.addInitScript((tok) => localStorage.setItem('e3_jwt_token', tok), token);
  await page.goto(worldUrl(hash));
  await page.waitForFunction(() => window.__world?.ready, null, { timeout: 30000 });
  await page.evaluate(() => window.__world.structures.setAmbientEnabled(false));
}

/** Click the center of a tile on the canvas. */
export async function clickTile(page, key) {
  const box = await page.locator('#world-stage canvas').boundingBox();
  const p = await page.evaluate((k) => {
    const [q, r] = k.split(',').map(Number);
    return window.__world.picker.projectHex(q, r);
  }, key);
  await page.mouse.click(box.x + p.x, box.y + p.y);
}

/**
 * Start moving what stands on tile `from` (Ctrl+drag) and drag it over tile `to`.
 * The returned function releases: on a valid spot that moves it at once.
 */
export async function ctrlDrag(page, from, to) {
  const box = await page.locator('#world-stage canvas').boundingBox();
  const screenOf = async (key) => {
    const p = await page.evaluate((k) => { const [q, r] = k.split(',').map(Number); return window.__world.picker.projectHex(q, r); }, key);
    return { x: box.x + p.x, y: box.y + p.y };
  };
  const a = await screenOf(from);
  const b = await screenOf(to);
  await page.keyboard.down('Control');
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await expect.poll(() => page.evaluate(() => window.__world.placement.active)).toBe(true);
  await page.mouse.move(b.x, b.y, { steps: 6 });
  return async () => {
    await page.mouse.up();
    await page.keyboard.up('Control');
  };
}
