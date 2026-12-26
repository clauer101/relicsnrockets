/**
 * 3D map editor (P3 of tasks/3D_MAP_MIGRATION.md) against a real map on dev.
 *
 * Uses the persistent account `world_e2e_user`. Placing towers needs HUNTING;
 * if the account does not have BASIC_TOWER yet, beforeAll researches the chain.
 * Gold is topped up through the admin API (token from ADMIN_TOKEN or
 * data/dev/admin_token). Dev only.
 */

import { test, expect } from './fixtures.js';
import { TOWER, api as apiAs, prepareE2eUser, clearTowers, openWorld as openWorldAs, clickTile, ctrlDrag } from './world_helpers.js';

test.describe.configure({ mode: 'serial' });

let token = null;
const api = (request, method, path, data) => apiAs(request, token, method, path, data);
const openWorld = (page, viewport) => openWorldAs(page, token, viewport ? { viewport } : {});

test.beforeAll(async ({ request }) => {
  test.setTimeout(20 * 60 * 1000);
  ({ token } = await prepareE2eUser(request, { plusTilePrice: true }));
  await clearTowers(request, token);
});

const tileType = (page, key) => page.evaluate((k) => window.__world.state.tiles.get(k)?.type, key);
const firstOfType = (page, type) =>
  page.evaluate((t) => [...window.__world.state.tiles].find(([, v]) => v.type === t)?.[0], type);
const isMapPut = (r) => r.url().includes('/api/map') && r.request().method() === 'PUT';
const serverTile = async (request, key) => {
  const v = (await api(request, 'GET', '/api/map')).tiles[key];
  return typeof v === 'string' ? { type: v } : v;
};

test('editor — buy a void tile, place a tower, change target mode, move and sell it', { tag: '@smoke' }, async ({ page, request }) => {
  test.setTimeout(180000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openWorld(page);

  // Buy a void tile (F13)
  const voidKey = await firstOfType(page, 'void');
  await clickTile(page, voidKey);
  const buy = page.locator('[data-overlay="buy-tile"]');
  await expect(buy).toBeVisible();
  const bought = page.waitForResponse((r) => r.url().includes('/api/map/buy-tile'));
  await buy.locator('[data-action="buy"]').click();
  expect((await (await bought).json()).success).toBe(true);
  await expect.poll(() => tileType(page, voidKey)).toBe('empty');
  await expect(buy).toBeHidden();

  // Place a tower on it (F7, F11): auto-save after 800 ms, server echoes the tile
  await page.waitForTimeout(450); // same-tile clicks within 400 ms are de-duplicated
  await clickTile(page, voidKey);
  const place = page.locator('[data-overlay="place"]');
  await expect(place).toBeVisible();
  const saved = page.waitForResponse(isMapPut);
  await place.locator(`.build-card[data-type="${TOWER}"]`).click();
  await saved;
  await expect.poll(() => serverTile(request, voidKey)).toMatchObject({ type: TOWER });
  await expect.poll(() => page.evaluate(() => window.__world.structures.stats().placeholders), { timeout: 60000 }).toBe(0);

  // Tower panel + range ring (F7, F9) with the server-computed range
  await page.waitForTimeout(450); // click dedupe window
  await clickTile(page, voidKey);
  const panel = page.locator('[data-overlay="tower"]');
  await expect(panel).toBeVisible();
  const range = await page.evaluate(() => window.__world.range.current);
  const items = await api(request, 'GET', '/api/empire/items');
  expect(range.radius).toBeCloseTo(items.structures[TOWER].effective.range, 5);

  // Target mode (F10) is persisted with the map
  const selectSaved = page.waitForResponse(isMapPut);
  await panel.locator('[data-select="last"]').click();
  await selectSaved;
  await expect.poll(() => serverTile(request, voidKey)).toMatchObject({ type: TOWER, select: 'last' });

  // Ctrl+drag moves the tower (free) and it keeps its target mode
  const [q0, r0] = voidKey.split(',');
  const spots = await api(request, 'GET', `/api/empire/tower/spots?q=${q0}&r=${r0}`);
  const towerKey = spots.anchors.map((a) => a.join(',')).find((k) => k !== voidKey);
  expect(towerKey, 'needs a second free tile').toBeTruthy();
  const drop = await ctrlDrag(page, voidKey, towerKey);
  const moved = page.waitForResponse((r) => r.url().endsWith('/api/empire/tower/move'));
  await drop();
  expect((await (await moved).json()).success).toBe(true);
  await expect.poll(() => serverTile(request, towerKey)).toMatchObject({ type: TOWER, select: 'last' });
  expect((await serverTile(request, voidKey)).type).toBe('empty');
  await page.waitForTimeout(450); // click dedupe window
  await clickTile(page, towerKey);
  await expect(panel).toBeVisible();

  // Sell (F7): tile becomes empty, refund label matches the server value
  await expect(panel.locator('[data-action="sell"]')).toContainText(String(Math.round(items.structures[TOWER].sell_refund)));
  const sold = page.waitForResponse(isMapPut);
  await panel.locator('[data-action="sell"]').click();
  await sold;
  await expect.poll(() => serverTile(request, towerKey)).toMatchObject({ type: 'empty' });
  expect(await page.evaluate(() => window.__world.range.current)).toBeNull();
  expect(errors).toEqual([]);
});

test('editor — Ctrl+drag moves the base to another tile', async ({ page, request }) => {
  test.setTimeout(120000);
  await openWorld(page);
  const oldKey = await page.evaluate(() => [...window.__world.state.tiles]
    .find(([, v]) => v.type === 'building' && v.iid?.startsWith('BASE_'))?.[0]);
  expect(oldKey, 'needs a placed base').toBeTruthy();
  const base = (await serverTile(request, oldKey)).iid;
  const empty = await firstOfType(page, 'empty');
  expect(empty, 'needs an empty tile (bought in the previous test)').toBeTruthy();

  await clickTile(page, oldKey);
  await expect(page.locator('.move-hint')).toContainText('drag to move');
  // Closing the details keeps the hint
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-overlay="building"]')).toBeHidden();
  await expect(page.locator('.move-hint')).toBeVisible();
  const drop = await ctrlDrag(page, oldKey, empty);
  expect(await page.evaluate(() => window.__world.placement.iid)).toBe(base);
  const moved = page.waitForResponse((r) => r.url().includes('/api/empire/building/move'));
  await drop();
  expect((await (await moved).json()).success).toBe(true);
  await expect.poll(() => serverTile(request, empty)).toMatchObject({ type: 'building', iid: base });
  expect((await serverTile(request, oldKey)).type).toBe('empty');
});

test('editor — Ctrl+drag moves the spawnpoint', async ({ page, request }) => {
  test.setTimeout(120000);
  await openWorld(page);
  const oldKey = await firstOfType(page, 'spawnpoint');
  const empty = await firstOfType(page, 'empty');
  expect(empty, 'needs an empty tile').toBeTruthy();

  const drop = await ctrlDrag(page, oldKey, empty);
  const moved = page.waitForResponse((r) => r.url().endsWith('/api/empire/tower/move')); // same endpoint as towers
  await drop();
  expect((await (await moved).json()).success).toBe(true);
  await expect.poll(() => serverTile(request, empty)).toMatchObject({ type: 'spawnpoint' });
  expect((await serverTile(request, oldKey)).type).toBe('empty');
});

test('editor — mobile: first tap on a tower shows range and details', async ({ page, request }) => {
  test.setTimeout(120000);
  // Put a tower on the free tile via the API, then inspect it on a narrow screen.
  const map = await api(request, 'GET', '/api/map');
  const key = Object.entries(map.tiles).find(([, v]) => (typeof v === 'string' ? v : v.type) === 'empty')[0];
  await api(request, 'PUT', '/api/map', { tiles: { ...map.tiles, [key]: TOWER } });

  await openWorld(page, { width: 420, height: 820 });
  await clickTile(page, key);
  await expect.poll(() => page.evaluate(() => window.__world.range.current?.radius ?? 0)).toBeGreaterThan(0);
  await expect(page.locator('[data-overlay="tower"]')).toBeVisible();
});
