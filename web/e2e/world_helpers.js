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
import { expect, worldUrl, TEST_USER, TEST_PASS } from './fixtures.js';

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

const NEIGHBORS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

/**
 * Anchor tile for a building, buying a tile next to the empire when none is free
 * (a fresh empire has only path-blocked tiles). `null` for research, which needs none.
 */
async function anchorFor(request, token, iid) {
  const spotsOf = () => api(request, token, 'GET', `/api/empire/building/spots?iid=${iid}`);
  let spots = await spotsOf();
  if (spots.success === false) return null;
  if (spots.anchors?.length) return spots.anchors[0];

  const owned = Object.keys((await api(request, token, 'GET', '/api/map')).tiles);
  const have = new Set(owned);
  const candidates = owned.flatMap((k) => {
    const [q, r] = k.split(',').map(Number);
    return NEIGHBORS.map(([dq, dr]) => [q + dq, r + dr]);
  }).filter(([q, r]) => !have.has(`${q},${r}`));
  for (const [q, r] of candidates) {
    const bought = await api(request, token, 'POST', '/api/map/buy-tile', { q, r });
    if (bought.success === false) continue;
    spots = await spotsOf();
    if (spots.anchors?.length) return spots.anchors[0];
  }
  throw new Error(`no free tile for ${iid}`);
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
    const [q, r] = (await anchorFor(request, token, iid)) ?? [];
    await api(request, token, 'POST', '/api/empire/build', q === undefined ? { iid } : { iid, q, r });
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

// Cached: the auth endpoint is rate-limited to 5 requests/minute.
let _token = null;

/** JWT of the smoke test account (log in once per run). */
export async function tokenFor(request) {
  if (_token) return _token;
  const resp = await request.post(`${API_URL}/api/auth/login`, { data: { username: TEST_USER, password: TEST_PASS } });
  const body = await resp.json();
  if (!body.success) throw new Error(`login failed: ${JSON.stringify(body)}`);
  _token = body.token;
  return _token;
}

/** Open the world app with a stored token (set once, so logout can clear it). */
export async function openWithToken(page, token) {
  // Seed before any page script runs (a goto + evaluate + reload races the signed-out boot).
  // The flag keeps a later logout from being undone by the next navigation.
  await page.addInitScript((tok) => {
    if (!sessionStorage.getItem('e2e_token_seeded')) {
      sessionStorage.setItem('e2e_token_seeded', '1');
      localStorage.setItem('e3_jwt_token', tok);
    }
  }, token);
  await page.goto(worldUrl());
}

export async function expectWorldReady(page) {
  await expect(page.locator('#hud-bar')).toBeVisible({ timeout: 20000 });
  await expect(page.locator('#world-stage canvas')).toBeVisible();
  await page.waitForFunction(() => window.__world?.ready === true, null, { timeout: 20000 });
}

/** Change the summary the app receives: `patch(body)` returns the fields to override. */
export async function mockSummary(page, patch) {
  await page.route('**/api/empire/summary', async (route) => {
    const resp = await route.fetch();
    const body = await resp.json();
    await route.fulfill({ response: resp, json: { ...body, ...patch(body) } });
  });
}

/** Show the gated dock buttons (army, workshop) whatever the shared test empire has unlocked. */
export async function unlockDock(page) {
  await mockSummary(page, (body) => ({ effects: { ...(body.effects || {}), enable_army: 1, enable_workshop: 1 } }));
}

/**
 * Make sure the map has an empty tile next to the path (the shared test empire may have
 * used all of them): buys tiles around the path until one exists. Returns the fresh map.
 */
export async function ensureEmptyTileByPath(request, token) {
  const isEmpty = (v) => typeOf(v) === 'empty';
  let map = await api(request, token, 'GET', '/api/map');
  if (Object.values(map.tiles).some(isEmpty)) return map;
  const have = new Set(Object.keys(map.tiles));
  for (const [pq, pr] of map.path || []) {
    for (const [dq, dr] of NEIGHBORS) {
      const [q, r] = [pq + dq, pr + dr];
      if (have.has(`${q},${r}`)) continue;
      const bought = await api(request, token, 'POST', '/api/map/buy-tile', { q, r });
      if (bought.success === false) continue;
      map = await api(request, token, 'GET', '/api/map');
      if (Object.values(map.tiles).some(isEmpty)) return map;
    }
  }
  throw new Error('could not get an empty tile next to the path');
}
