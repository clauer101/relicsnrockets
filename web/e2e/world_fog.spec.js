/**
 * Fog of war & neighbors in the 3D world (P5 of tasks/3D_MAP_MIGRATION.md) — dev only.
 *
 * 1. Harness fixture `fog` (many-tower-types + a recorded neighbors response
 *    with one enemy empire on the east side): vision rings, borders, enemy
 *    towers/path and the enemy-territory overlay — deterministic.
 * 2. Live map of `world_e2e_user`: panning refetches GET /api/map/neighbors
 *    with the new viewport bounds.
 */

import { test, expect, worldUrl, webUrl } from './fixtures.js';
import { prepareE2eUser, openWorld } from './world_helpers.js';

test.describe.configure({ mode: 'serial' });

let token = null;
test.beforeAll(async ({ request }) => {
  test.setTimeout(20 * 60 * 1000);
  ({ token } = await prepareE2eUser(request));
});

test('fog — vision rings, borders, enemy towers and path from the neighbors response', async ({ page, request }) => {
  test.setTimeout(180000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript((tok) => localStorage.setItem('e3_jwt_token', tok), token);
  await page.goto(worldUrl('', { harness: 'fog' }));
  await page.waitForFunction(() => window.__world?.ready, null, { timeout: 30000 });
  await page.waitForFunction(() => window.__world.fog.fetches > 0, null, { timeout: 10000 });

  const fixture = await (await request.get(webUrl('/tools/fixtures/maps/fog.json'))).json();
  const enemyTiles = fixture.neighbors.neighbor_tiles.filter((t) => t.uid != null);
  const enemyBuilt = enemyTiles.filter((t) => !['empty', 'path'].includes(t.tile_type));

  const info = await page.evaluate(() => {
    const w = window.__world;
    return {
      radius: w.state.visionRadius,
      inner: w.state.fog.inner.size,
      ring: w.state.fog.ring.size,
      borders: w.borders.stats(),
      enemyPaths: w.enemyPaths.count,
      enemy: w.enemyStructures.stats(),
    };
  });
  expect(info.radius).toBe(fixture.neighbors.vision_radius);
  expect(info.inner).toBeGreaterThan(0);
  expect(info.ring).toBeGreaterThan(0);
  expect(info.borders.own).toBeGreaterThan(0);
  expect(info.borders.enemy).toBeGreaterThan(0);
  expect(info.enemyPaths).toBeGreaterThan(0);
  expect(info.enemy.structures).toBe(enemyBuilt.length);
  await page.waitForFunction(() => window.__world.enemyStructures.stats().placeholders === 0, null, { timeout: 60000 });

  // Clicking an enemy tile opens the enemy-territory overlay, not the buy dialog
  await page.evaluate(() => window.__world.structures.setAmbientEnabled(false));
  const target = enemyTiles.find((t) => t.tile_type === 'ARROW_TOWER');
  const box = await page.locator('#world-stage canvas').boundingBox();
  const p = await page.evaluate(([q, r]) => window.__world.picker.projectHex(q, r), [target.q, target.r]);
  await page.mouse.click(box.x + p.x, box.y + p.y);
  const overlay = page.locator('[data-overlay="enemy"]');
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText('Empire #9001'); // synthetic uid: not in the empire list
  await expect(overlay).toContainText('Arrow');
  await expect(page.locator('[data-overlay="buy-tile"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('fog — panning refetches the neighbors for the new viewport', async ({ page }) => {
  test.setTimeout(120000);
  const requests = [];
  page.on('request', (r) => { if (r.url().includes('/api/map/neighbors')) requests.push(new URL(r.url())); });
  await openWorld(page, token);
  await expect.poll(() => requests.length).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => window.__world.fog.fetches)).toBeGreaterThan(0);
  const first = requests.at(-1).searchParams;
  expect(first.get('q0')).not.toBeNull();

  // Drag the map to the left: the viewport moves east, q bounds grow.
  const before = requests.length;
  const box = await page.locator('#world-stage canvas').boundingBox();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => requests.length, { timeout: 10000 }).toBeGreaterThan(before);
  const moved = requests.at(-1).searchParams;
  expect(Number(moved.get('q1'))).toBeGreaterThan(Number(first.get('q1')));
});
