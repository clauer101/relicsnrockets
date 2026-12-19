/**
 * Quick move on the 3D map: Ctrl+drag with the mouse, long press with touch.
 * A dedicated account moves its starting base and is deleted afterwards. Dev only.
 */

import { test, expect } from './fixtures.js';
import { API_URL, adminApi, adminToken, api as apiAs, openWorld } from './world_helpers.js';

const USER = 'quickmove_e2e_user';
const PASS = 'Quickmove_E2e_P@ss!';
const IID = 'BASE_STONE'; // every new empire starts with it

let token = null;
const api = (request, method, path, data) => apiAs(request, token, method, path, data);
const serverTiles = async (request) => (await api(request, 'GET', '/api/map')).tiles;
const typeOf = (v) => (typeof v === 'string' ? v : v.type);

test.beforeAll(async ({ request }) => {
  test.skip(!adminToken(), 'admin token required to create and delete the test account');
  await adminApi(request, 'DELETE', `/api/admin/users/${USER}`).catch(() => {});
  await request.post(`${API_URL}/api/auth/signup`, { data: { username: USER, password: PASS, empire_name: 'QuickMoveE2E' } });
  const login = await (await request.post(`${API_URL}/api/auth/login`, { data: { username: USER, password: PASS } })).json();
  token = login.token;
});

test.afterAll(async ({ request }) => {
  if (adminToken()) await adminApi(request, 'DELETE', `/api/admin/users/${USER}`).catch(() => {});
});

test('quick move: Ctrl+drag with the mouse, long press with touch', async ({ page, request }) => {
  test.setTimeout(120000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const tiles = await serverTiles(request);
  const find = (type) => Object.keys(tiles).find((k) => typeOf(tiles[k]) === type);
  const home = Object.keys(tiles).find((k) => tiles[k].iid === IID);
  const free = find('empty');
  const blockedKey = find('spawnpoint');
  await openWorld(page, token);

  const placement = (expr) => page.evaluate(`(() => { const p = window.__world.placement; return ${expr}; })()`);
  const buildingAt = async (k) => (await serverTiles(request))[k]?.iid ?? null;
  const screenOf = async (k) => {
    const box = await page.locator('#world-stage canvas').boundingBox();
    const p = await page.evaluate((x) => { const [q, r] = x.split(',').map(Number); return window.__world.picker.projectHex(q, r); }, k);
    return { x: box.x + p.x, y: box.y + p.y };
  };

  // Desktop: Ctrl+drag moves at once, without a button
  let from = await screenOf(home);
  let to = await screenOf(free);
  await page.keyboard.down('Control');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await expect.poll(() => placement('p.iid')).toBe(IID);
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Control');
  await expect.poll(() => placement('p.active')).toBe(false);
  await expect.poll(() => buildingAt(free)).toBe(IID);

  // Touch: long press picks up, an invalid drop keeps it floating, a second drag places it
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y }] : [] });
  const drag = async (a, b) => {
    for (let i = 1; i <= 6; i++) await touch('touchMove', { x: a.x + ((b.x - a.x) * i) / 6, y: a.y + ((b.y - a.y) * i) / 6 });
  };

  from = await screenOf(free);
  const blocked = await screenOf(blockedKey);
  await touch('touchStart', from);
  await expect.poll(() => placement('p.iid')).toBe(IID);
  await drag(from, blocked);
  await touch('touchEnd');
  await expect(page.locator('.placement-pill')).toHaveText('Tile occupied');
  expect(await placement('p.active')).toBe(true);

  to = await screenOf(home);
  await touch('touchStart', blocked);
  await drag(blocked, to);
  await touch('touchEnd');
  await expect.poll(() => placement('p.active')).toBe(false);
  await expect.poll(() => buildingAt(home)).toBe(IID);
  expect(await buildingAt(free)).toBeNull();

  expect(errors).toEqual([]);
});
