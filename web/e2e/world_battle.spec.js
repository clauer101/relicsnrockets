/**
 * 3D live battle (P4 of tasks/3D_MAP_MIGRATION.md) against dev.
 *
 * Sends an AI attack (admin API) at `world_e2e_user`, skips the siege with the
 * "Fight now" button and checks critters, shots, flying icons, the castle bar
 * and the summary overlay.
 *
 * Spectating (#spectate=<uid>) is only allowed by the server for attacks the
 * viewer takes part in (own outgoing attack). AI attacks have no player
 * attacker, so the full spectator flow is a manual check; here we only verify
 * that the deep link locks editing and does not load the own map. Dev only.
 */

import { test, expect, TEST_USER, TEST_PASS, ensureTestUser } from './fixtures.js';
import { API_URL, TOWER, api, adminApi, prepareE2eUser, clearTowers, ensureEmptyTileByPath, openWorld } from './world_helpers.js';

test.describe.configure({ mode: 'serial' });

/** Sample battle activity in the page every frame (counts survive the battle end). */
async function startSampler(page) {
  await page.evaluate(() => {
    const w = window.__world;
    const s = { critters: 0, shots: 0, flies: 0, castleBar: false };
    window.__battleSample = s;
    new MutationObserver((records) => {
      for (const r of records) s.flies += [...r.addedNodes].filter((n) => n.classList?.contains('fly')).length;
    }).observe(w.flying.layer, { childList: true });
    const tick = () => {
      s.critters = Math.max(s.critters, w.critters.count);
      s.shots = Math.max(s.shots, w.shots.count);
      s.castleBar ||= document.querySelector('.castle-bar')?.style.display === '';
      requestAnimationFrame(tick);
    };
    tick();
  });
}

test('battle — AI attack: fight now, critters, shots, icons, castle bar, summary', async ({ page, request }) => {
  test.setTimeout(10 * 60 * 1000);
  const { token, uid } = await prepareE2eUser(request);

  // Map: castle + spawnpoint + one tower next to the path (all existing tiles stay).
  await clearTowers(request, token);
  const map = await ensureEmptyTileByPath(request, token);
  const typeOf = (v) => (typeof v === 'string' ? v : v.type);
  // The empty tile closest to the path (other specs move the castle around).
  const dist = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[0] + a[1] - b[0] - b[1]));
  const toPath = (key) => Math.min(...(map.path || []).map((p) => dist(key.split(',').map(Number), p)));
  const free = Object.entries(map.tiles).filter(([, v]) => typeOf(v) === 'empty')
    .sort(([a], [b]) => toPath(a) - toPath(b))[0];
  expect(free, 'needs an empty tile for the tower').toBeTruthy();
  expect(toPath(free[0]), 'tower must reach the path (range 1.5)').toBeLessThanOrEqual(1);
  const saved = await api(request, token, 'PUT', '/api/map', { tiles: { ...map.tiles, [free[0]]: TOWER } });
  expect(saved.success).not.toBe(false);

  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openWorld(page, token);
  await startSampler(page);

  await adminApi(request, 'POST', '/api/admin/send-ai-attack', {
    defender_uid: uid, army_name: 'World E2E', travel_time: 3, waves: [{ critter: 'SLAVE', slots: 20 }],
  });

  // The summary refresh (10 s) notices the attack and connects; siege → Fight now.
  // "Fight now" sits in the details of the army entry, behind its chevron.
  const toggle = page.locator('.battle-status [data-action="toggle-army"]').first();
  await expect(toggle).toBeVisible({ timeout: 90000 });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  const fight = page.locator('.battle-status [data-action="fight-army"]');
  await expect(fight).toBeVisible({ timeout: 90000 });
  await fight.click();

  await expect.poll(() => page.evaluate(() => window.__battleSample.critters), { timeout: 120000 }).toBeGreaterThan(0);
  await expect(page.locator('[data-overlay="battle-summary"]')).toBeVisible({ timeout: 240000 });

  const sample = await page.evaluate(() => window.__battleSample);
  expect(sample.shots, 'the tower fired').toBeGreaterThan(0);
  expect(sample.flies, 'coins or hearts flew').toBeGreaterThan(0);
  expect(sample.castleBar, 'castle bar shown during battle').toBe(true);

  // Battle units are cleared shortly after the end; the path stays.
  await expect.poll(() => page.evaluate(() => window.__world.critters.count), { timeout: 10000 }).toBe(0);
  expect(await page.evaluate(() => window.__world.state.path.length)).toBeGreaterThan(1);
  expect(errors).toEqual([]);
});

test('battle — #spectate deep link locks editing and does not load the own map', async ({ page, request }) => {
  test.setTimeout(120000);
  const { uid } = await prepareE2eUser(request);
  await ensureTestUser(request);
  const login = await (await request.post(`${API_URL}/api/auth/login`, { data: { username: TEST_USER, password: TEST_PASS } })).json();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openWorld(page, login.token, { hash: `#spectate=${uid}` });
  expect(await page.evaluate(() => window.__world.editor.locked)).toBe(true);
  expect(await page.evaluate(() => window.__world.battleCtl.spectateUid)).toBe(uid);
  expect(await page.evaluate(() => window.__world.state.tiles.size)).toBe(0); // map only from battle_setup
  expect(errors).toEqual([]);
});
