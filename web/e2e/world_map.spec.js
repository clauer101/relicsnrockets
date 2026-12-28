/**
 * 3D map contract tests (P2 of tasks/3D_MAP_MIGRATION.md) — dev only.
 *
 * Runs the world app in harness mode with a fixed map fixture
 * (/tools/fixtures/maps/many-tower-types.json) and checks the screen ↔ hex
 * contract that every later overlay relies on: picking round trip, real mouse
 * clicks, drag vs click, visible bounds, and that every tower got its model.
 */

import { test, expect, ensureTestUser, TEST_USER, TEST_PASS, worldUrl, webUrl } from './fixtures.js';

const API_URL = process.env.API_URL || 'http://localhost:8180';
const FIXTURE = 'many-tower-types';

let _token = null;
async function tokenFor(request) {
  if (_token) return _token;
  const resp = await request.post(`${API_URL}/api/auth/login`, { data: { username: TEST_USER, password: TEST_PASS } });
  const body = await resp.json();
  if (!body.success) throw new Error(`login failed: ${JSON.stringify(body)}`);
  _token = body.token;
  return _token;
}

test.beforeAll(async ({ request }) => {
  await ensureTestUser(request);
});

test.describe.configure({ mode: 'serial' });

/** Open the harness, wait until every tower model is loaded, then stop ambient clips. */
async function openHarness(page, request, errors) {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const token = await tokenFor(request);
  await page.addInitScript((tok) => localStorage.setItem('e3_jwt_token', tok), token);
  await page.goto(worldUrl('', { harness: FIXTURE }));
  await page.waitForFunction(() => window.__world?.ready, null, { timeout: 30000 });
  await page.waitForFunction(() => window.__world.structures.stats().placeholders === 0, null, { timeout: 120000 });
  // Software WebGL is slow; static towers keep the render loop idle between interactions.
  await page.evaluate(() => [window.__world.structures, window.__world.buildings].forEach((l) => l.setAmbientEnabled(false)));
}

test('map — fixture tiles, void ring and all tower models are shown', async ({ page, request }) => {
  test.setTimeout(180000);
  const errors = [];
  await openHarness(page, request, errors);
  const fixture = await (await request.get(webUrl(`/tools/fixtures/maps/${FIXTURE}.json`))).json();
  const info = await page.evaluate(() => {
    const w = window.__world;
    const types = [...w.state.tiles.values()].map((t) => t.type);
    return { total: types.length, voids: types.filter((t) => t === 'void').length, path: w.state.path.length, ...w.structures.stats() };
  });
  const real = Object.keys(fixture.tiles).length;
  expect(info.total - info.voids).toBe(real);
  expect(info.voids).toBeGreaterThan(0);
  expect(info.path).toBe(fixture.path.length);
  const nonStructure = Object.values(fixture.tiles).filter((v) => ['empty', 'path'].includes(typeof v === 'string' ? v : v.type)).length;
  expect(info.structures).toBe(real - nonStructure);
  expect(info.placeholders).toBe(0);
  expect(errors).toEqual([]);
});

test('map — picking round trip for every tile at several camera positions', async ({ page, request }) => {
  test.setTimeout(180000);
  const errors = [];
  await openHarness(page, request, errors);
  const result = await page.evaluate(() => {
    const w = window.__world;
    const keys = [...w.state.tiles.keys()];
    const failures = [];
    const check = (label) => {
      for (const key of keys) {
        const [q, r] = key.split(',').map(Number);
        const p = w.picker.projectHex(q, r);
        const hex = w.picker.hexAt(p.x, p.y);
        if (!hex || hex.q !== q || hex.r !== r) failures.push(`${label}: ${key} → ${hex && `${hex.q},${hex.r}`}`);
      }
    };
    check('fit');
    const target = w.world.controls.target.clone();
    w.world.lookAt(target, 6);                          // zoomed in
    check('zoom-in');
    const [q0, r0] = keys[0].split(',').map(Number);
    const p = w.picker.projectHex(q0, r0);
    w.world.lookAt(w.picker.groundAt(p.x, p.y), 30);   // panned to a corner tile, zoomed out
    check('corner');
    return { checked: keys.length * 3, failures };
  });
  expect(result.failures).toEqual([]);
  expect(result.checked).toBeGreaterThan(100);
  expect(errors).toEqual([]);
});

test('map — real mouse clicks hit the projected tile, drags do not click', async ({ page, request }) => {
  test.setTimeout(180000);
  const errors = [];
  await openHarness(page, request, errors);
  const canvas = page.locator('#world-stage canvas');
  const box = await canvas.boundingBox();
  const targets = await page.evaluate(() => {
    const w = window.__world;
    const pick = (type) => [...w.state.tiles].find(([, t]) => t.type === type)?.[0];
    const tower = [...w.state.tiles].find(([, t]) => !['empty', 'void', 'path', 'castle', 'spawnpoint'].includes(t.type))[0];
    // Overlay each tile type opens (harness maps are locked: empty and void tiles open nothing)
    return [[pick('castle'), 'base'], [pick('spawnpoint'), 'base'], [pick('void'), null],
      [pick('empty'), null], [tower, 'tower']].filter(([key]) => key).map(([key, overlay]) => {
      const [q, r] = key.split(',').map(Number);
      return { q, r, overlay, ...w.picker.projectHex(q, r) };
    });
  });
  for (const t of targets) {
    await page.mouse.click(box.x + t.x, box.y + t.y);
    await expect.poll(() => page.evaluate(() => window.__world.clicks.at(-1))).toEqual({ q: t.q, r: t.r });
    if (t.overlay) {
      const body = page.locator(`[data-overlay="${t.overlay}"] .overlay__body`);
      // Only the base panel names its hex; the tower panel is checked by its ring below
      if (t.overlay === 'base') await expect(body).toContainText(`${t.q}, ${t.r}`);
      else await expect(body).toBeVisible();
      // The tile stays highlighted while its overlay is open (P7)
      expect(await page.evaluate(() => window.__world.terrain.selected)).toEqual({ q: t.q, r: t.r });
    }
    if (t.overlay === 'tower') {
      expect(await page.evaluate(() => window.__world.range.current)).toMatchObject({ q: t.q, r: t.r });
    }
  }

  // The tower is still marked: a click on an empty tile only removes the marking
  const empty = targets.find((t) => t.overlay === null);
  await page.mouse.click(box.x + empty.x, box.y + empty.y);
  await expect.poll(() => page.evaluate(() => window.__world.terrain.selected)).toBeNull();
  expect(await page.evaluate(() => window.__world.range.current)).toBeNull();
  await expect(page.locator('[data-overlay="tower"]')).toHaveCount(0);

  // A click beside the map gives up the focus too
  const tower = targets.find((t) => t.overlay === 'tower');
  await page.waitForTimeout(450); // same-tile clicks within 400 ms are de-duplicated
  await page.mouse.click(box.x + tower.x, box.y + tower.y);
  await expect(page.locator('[data-overlay="tower"]')).toBeVisible();
  await page.evaluate(() => window.__world.input.clickAt(-5000, -5000));
  await expect.poll(() => page.evaluate(() => window.__world.terrain.selected)).toBeNull();
  expect(await page.evaluate(() => window.__world.range.current)).toBeNull();

  const clicksBefore = await page.evaluate(() => window.__world.clicks.length);
  const targetBefore = await page.evaluate(() => window.__world.world.controls.target.toArray());
  const c = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x + 120, c.y + 60, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__world.clicks.length)).toBe(clicksBefore);
  expect(await page.evaluate(() => window.__world.world.controls.target.toArray())).not.toEqual(targetBefore);
  expect(errors).toEqual([]);
});

test('map — visible bounds contain every tile that is on screen', async ({ page, request }) => {
  test.setTimeout(180000);
  const errors = [];
  await openHarness(page, request, errors);
  const missing = await page.evaluate(() => {
    const w = window.__world;
    const b = w.picker.visibleHexBounds();
    const { clientWidth: W, clientHeight: H } = w.world.renderer.domElement;
    return [...w.state.tiles.keys()].filter((key) => {
      const [q, r] = key.split(',').map(Number);
      const p = w.picker.projectHex(q, r);
      const onScreen = p.x >= 0 && p.y >= 0 && p.x <= W && p.y <= H;
      return onScreen && !(q >= b.q0 && q <= b.q1 && r >= b.r0 && r <= b.r1);
    });
  });
  expect(missing).toEqual([]);
  expect(errors).toEqual([]);
});
