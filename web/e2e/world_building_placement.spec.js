/**
 * Building placement on the 3D map against a real fresh empire on dev.
 *
 * A dedicated account is created for the run and deleted afterwards (admin API,
 * token from ADMIN_TOKEN or data/dev/admin_token). Flow: Build in the Buildings
 * panel spawns the ghost, a tap moves it, a drag snaps it, "Place here" starts
 * the build, the building shows half transparent, and Move relocates it.
 * Dev only.
 */

import { test, expect } from './fixtures.js';
import { API_URL, adminApi, adminToken, api as apiAs, openWorld, clickTile, ctrlDrag } from './world_helpers.js';

test.describe.configure({ mode: 'serial' });

const USER = 'placement_e2e_user';
const PASS = 'Placement_E2e_P@ss!';
const IID = 'BASE_CAMP'; // single tile, the only building a fresh empire can start
const BASE = 'BASE_STONE'; // stands on the map of every new empire

let token = null;
let uid = null;
let home = null; // [q, r] of the start base
const key = (q, r) => `${q},${r}`;
const api = (request, method, path, data) => apiAs(request, token, method, path, data);

test.beforeAll(async ({ request }) => {
  test.skip(!adminToken(), 'admin token required to create and delete the test account');
  await adminApi(request, 'DELETE', `/api/admin/users/${USER}`).catch(() => {});
  await request.post(`${API_URL}/api/auth/signup`, { data: { username: USER, password: PASS, empire_name: 'PlacementE2E' } });
  const login = await (await request.post(`${API_URL}/api/auth/login`, { data: { username: USER, password: PASS } })).json();
  token = login.token;
  const summary = await api(request, 'GET', '/api/empire/summary');
  uid = summary.uid;
  await adminApi(request, 'POST', `/api/admin/empire/${uid}/gold-adjust`, { amount: 500, reason: 'placement e2e' });

  const tiles = (await api(request, 'GET', '/api/map')).tiles;
  home = Object.keys(tiles).find((k) => tiles[k].iid === BASE).split(',').map(Number);
});

test.afterAll(async ({ request }) => {
  if (adminToken()) await adminApi(request, 'DELETE', `/api/admin/users/${USER}`).catch(() => {});
});

const placement = (page, expr) => page.evaluate(`(() => { const p = window.__world.placement; return ${expr}; })()`);
const tile = (page, k) => page.evaluate((x) => window.__world.state.tiles.get(x), k);
const serverTile = async (request, k) => {
  const v = (await api(request, 'GET', '/api/map')).tiles[k];
  return typeof v === 'string' ? { type: v } : v;
};

test('build → ghost → tap, drag, place → translucent building → move', { tag: '@smoke' }, async ({ page, request }) => {
  test.setTimeout(120000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openWorld(page, token);

  // Two of the three free tiles of a new empire
  const free = key(home[0] + 1, home[1]);
  const second = key(home[0] + 1, home[1] + 1);
  const baseKey = key(home[0], home[1]);

  // Build in the panel starts the placement (no request yet)
  await page.locator('[data-dock="buildings"]').click();
  const panel = page.locator('[data-overlay="buildings"]');
  await panel.locator(`[data-action="start"][data-iid="${IID}"]`).click();
  await expect.poll(() => placement(page, 'p.iid')).toBe(IID);
  await expect(page.locator('.placement-bar')).toContainText('PLACING · BASE CAMP');
  await expect(panel).toBeHidden(); // the panel made room for the map
  // The ghost starts on a free spot and only offers it
  await expect(page.locator('.placement-btn')).toHaveText('✓ Place here');
  await expect(page.locator('.placement-bar')).toHaveAttribute('data-tone', 'valid');
  await page.locator('[data-dock="buildings"]').click(); // reopened: this item is marked, the others are locked
  await expect(panel.locator('.status-badge--placing')).toBeVisible();
  await page.locator('[data-dock="buildings"]').click();
  await expect(panel).toBeHidden();
  expect((await api(request, 'GET', '/api/empire/summary')).buildings[IID]).toBeUndefined();

  // The tiles the building may go on (the three free ones) carry a faint green wash
  expect(await placement(page, 'p.overlay._available?.count')).toBe(3);

  // Esc cancels: nothing was charged or queued
  const goldBefore = (await api(request, 'GET', '/api/empire/summary')).resources.gold;
  await page.keyboard.press('Escape');
  await expect.poll(() => placement(page, 'p.active')).toBe(false);
  await expect(page.locator('.placement-bar')).toBeHidden();
  expect((await api(request, 'GET', '/api/empire/summary')).resources.gold).toBe(goldBefore);
  await page.locator('[data-dock="buildings"]').click();
  await panel.locator(`[data-action="start"][data-iid="${IID}"]`).click();
  await expect.poll(() => placement(page, 'p.iid')).toBe(IID);

  // Tap a tile that can be bought: the button buys it and builds, with the server's total cost
  const { purchases } = await api(request, 'GET', `/api/empire/building/spots?iid=${IID}`);
  const buyable = await page.evaluate((keys) => keys.find((k) => window.__world.state.tiles.get(k)?.type === 'void'), Object.keys(purchases));
  expect(buyable, 'needs a tile that can be bought').toBeTruthy();
  await clickTile(page, buyable);
  await expect(page.locator('.placement-btn')).toContainText('Buy tile & build');
  await expect(page.locator('.placement-bar')).toHaveAttribute('data-tone', 'valid');

  // Tap an occupied tile: red, with the reason
  await clickTile(page, baseKey);
  await expect.poll(() => placement(page, 'p.anchor')).toEqual({ q: home[0], r: home[1] });
  await expect(page.locator('.placement-pill')).toHaveText('Tile occupied');
  await expect(page.locator('.placement-bar')).toHaveAttribute('data-tone', 'invalid');

  // Tap the free tile: green with the Place-here button
  await page.waitForTimeout(450); // same-tile clicks within 400 ms are de-duplicated
  await clickTile(page, free);
  await expect(page.locator('.placement-btn')).toBeVisible();
  await expect(page.locator('.placement-bar')).toHaveAttribute('data-tone', 'valid');

  // Drag the ghost onto the other free tile: it snaps to the tile center
  const box = await page.locator('#world-stage canvas').boundingBox();
  const at = (k) => page.evaluate((x) => { const [q, r] = x.split(',').map(Number); return window.__world.picker.projectHex(q, r); }, k);
  const from = await at(free);
  const to = await at(second);
  await page.mouse.move(box.x + from.x, box.y + from.y);
  await page.mouse.down();
  await page.mouse.move(box.x + (from.x + to.x) / 2, box.y + (from.y + to.y) / 2 + 3, { steps: 4 });
  await page.mouse.move(box.x + to.x + 6, box.y + to.y - 4, { steps: 4 }); // off-center: must still snap
  await expect(page.locator('.placement-btn')).toBeHidden(); // no button while dragging
  await page.mouse.up();
  await expect.poll(() => placement(page, 'p.anchor')).toEqual({ q: home[0] + 1, r: home[1] + 1 });
  await expect(page.locator('.placement-btn')).toBeVisible();

  // Place here: the build starts, the tiles become a building
  const built = page.waitForResponse((r) => r.url().endsWith('/api/empire/build') && r.request().method() === 'POST');
  await page.locator('.placement-btn').click();
  const resp = await (await built).json();
  expect(resp.success, JSON.stringify(resp)).toBe(true);
  expect(JSON.parse((await built).request().postData())).toMatchObject({ iid: IID, q: home[0] + 1, r: home[1] + 1 });
  await expect.poll(() => placement(page, 'p.active')).toBe(false);
  await expect(page.locator('.placement-bar')).toBeHidden();
  expect(await placement(page, 'p.overlay._available')).toBeNull();
  expect(await tile(page, second)).toMatchObject({ type: 'building', iid: IID, anchor: true });
  expect(await serverTile(request, second)).toMatchObject({ type: 'building', iid: IID, anchor: true });
  expect((await page.evaluate(() => window.__world.buildings.iids)).sort()).toEqual([IID, BASE]);
  expect(await page.evaluate((i) => window.__world.buildings.isUnderConstruction(i), IID)).toBe(true);
  // The GLB of the building replaces the placeholder (BASE_CAMP has assets/3d_high/buildings/base_camp.glb)
  await expect.poll(() => page.evaluate((i) => !!window.__world.buildings._items.get(i)?.object.userData.model, IID)).toBe(true);

  // Pause in the panel: the building stays under construction while we test
  // (after the first progress: before it, the panel has nothing to show as paused)
  const effort = (await api(request, 'GET', '/api/empire/items')).buildings[IID].effort;
  await expect.poll(async () => (await api(request, 'GET', '/api/empire/summary')).buildings[IID]).toBeLessThan(effort);
  await page.locator('[data-dock="buildings"]').click();
  await panel.locator(`[data-active="${IID}"] [data-action="pause"]`).click();
  await expect(panel.locator('.queue-active')).toHaveCount(0);
  await expect(panel.locator(`.queue-item[data-iid="${IID}"] .queue-item__paused`)).toBeVisible();
  expect((await api(request, 'GET', '/api/empire/summary')).build_queue ?? null).toBeNull();
  await page.locator('[data-dock="buildings"]').click();

  // The map editor cannot touch building tiles
  const tiles = (await api(request, 'GET', '/api/map')).tiles;
  const stripped = Object.fromEntries(Object.entries(tiles).map(([k, v]) => [k, typeof v === 'string' ? v : v.type]));
  stripped[second] = 'empty';
  expect((await api(request, 'PUT', '/api/map', { tiles: stripped })).success).toBe(false);

  // Ctrl+drag moves the building (free)
  await page.waitForTimeout(450);
  let drop = await ctrlDrag(page, second, free);
  expect(await placement(page, 'p.iid')).toBe(IID);
  expect(await page.evaluate(() => window.__world.buildings.iids)).toEqual([BASE]); // original hidden while moving
  const moved = page.waitForResponse((r) => r.url().endsWith('/api/empire/building/move'));
  await drop();
  expect((await (await moved).json()).success).toBe(true);
  await expect.poll(() => placement(page, 'p.active')).toBe(false);
  expect(await serverTile(request, free)).toMatchObject({ type: 'building', iid: IID, anchor: true });
  expect(await serverTile(request, second)).toMatchObject({ type: 'empty' });
  expect((await page.evaluate(() => window.__world.buildings.iids)).sort()).toEqual([IID, BASE]);

  // Moving onto a building of the same footprint swaps the two
  await page.waitForTimeout(450);
  drop = await ctrlDrag(page, free, baseKey);
  const swapped = page.waitForResponse((r) => r.url().endsWith('/api/empire/building/move'));
  await drop();
  expect((await (await swapped).json()).success).toBe(true);
  await expect.poll(() => placement(page, 'p.active')).toBe(false);
  expect(await serverTile(request, baseKey)).toMatchObject({ type: 'building', iid: IID, anchor: true });
  expect(await serverTile(request, free)).toMatchObject({ type: 'building', iid: BASE, anchor: true });
  expect(await tile(page, free)).toMatchObject({ type: 'building', iid: BASE });

  expect(errors).toEqual([]);
});
