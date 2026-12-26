/**
 * Replay in the 3D world (P6 of tasks/3D_MAP_MIGRATION.md) — dev only.
 *
 * Opens `#replay=<key>` for the shortest recorded battle of `world_e2e_user` (records
 * one with a small AI attack when there is none), plays it at 4× and checks map,
 * critters, the end state and the summary overlay.
 */

import { test, expect, worldUrl } from './fixtures.js';
import { adminApi, api, prepareE2eUser } from './world_helpers.js';

let token = null;
let uid = null;

const ownReplays = async (request) =>
  ((await api(request, token, 'GET', '/api/replays')).replays ?? []).filter((r) => r.defender_uid === uid);

/** Fight a small AI attack without a browser, so that there is a replay to open. */
async function recordBattle(request) {
  await adminApi(request, 'POST', '/api/admin/send-ai-attack', {
    defender_uid: uid, army_name: 'Replay E2E', travel_time: 1, waves: [{ critter: 'SLAVE', slots: 5 }],
  });
  const incoming = async () => (await api(request, token, 'GET', '/api/empire/military')).attacks_incoming ?? [];
  let siege;
  await expect.poll(async () => (siege = (await incoming()).find((a) => a.phase === 'in_siege')), { timeout: 30000 }).toBeTruthy();
  await api(request, token, 'POST', `/api/attack/${siege.attack_id}/skip-siege`, {});
  await expect.poll(async () => (await ownReplays(request)).length, { timeout: 180000, intervals: [2000] }).toBeGreaterThan(0);
}

test.beforeAll(async ({ request }) => {
  test.setTimeout(20 * 60 * 1000);
  ({ token, uid } = await prepareE2eUser(request));
  if (!(await ownReplays(request)).length) await recordBattle(request);
});

test('replay — download, map, 4× playback with critters, summary, restart', async ({ page, request }) => {
  test.setTimeout(240000);
  const pick = (await ownReplays(request)).reduce((a, b) => (a.event_count <= b.event_count ? a : b));

  const errors = [];
  const mapLoads = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => { if (/\/api\/map(\?|$)/.test(r.url())) mapLoads.push(r.url()); });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript((tok) => localStorage.setItem('e3_jwt_token', tok), token);
  await page.goto(worldUrl(`#replay=${pick.replay_key}`));
  await page.waitForFunction(() => window.__world?.ready, null, { timeout: 30000 });

  const panel = page.locator('.replay-banner');
  const play = panel.locator('[data-action="play"]');
  await expect(play).toBeEnabled({ timeout: 60000 });
  await expect(panel).toContainText('Ready');
  await expect(panel).toContainText(/Your map|Map of /);
  await expect(panel).toContainText('Recorded view, not the current state of this map.');
  const setup = await page.evaluate(() => ({
    tiles: window.__world.state.tiles.size,
    path: window.__world.state.path.length,
    locked: window.__world.editor.locked,
  }));
  expect(setup.tiles).toBeGreaterThan(0);
  expect(setup.path).toBeGreaterThan(1);
  expect(setup.locked).toBe(true);
  expect(mapLoads, 'the own map is not loaded in a replay').toEqual([]);

  // Sample the busiest moment (critters vanish again at the end)
  await page.evaluate(() => {
    window.__replaySample = { critters: 0 };
    const tick = () => {
      window.__replaySample.critters = Math.max(window.__replaySample.critters, window.__world.critters.count);
      requestAnimationFrame(tick);
    };
    tick();
  });
  await panel.locator('[data-action="speed"]').selectOption('4');
  expect(await page.evaluate(() => window.__world.battle.playbackSpeed)).toBe(4);
  await play.click();
  await expect(play).toHaveText(/Pause/);

  const totalMs = await page.evaluate(() => window.__world.replay.clock.totalMs);
  await expect(panel).toContainText('Replay complete', { timeout: totalMs / 4 + 60000 });
  await expect(play).toHaveText(/Replay/);
  expect(await page.evaluate(() => window.__replaySample.critters)).toBeGreaterThan(0);

  const summary = page.locator('[data-overlay="battle-summary"]');
  await expect(summary).toBeVisible();
  await expect(summary).not.toContainText('Gold Earned');
  expect(await page.locator('.battle-status').isVisible()).toBe(false);

  // Restart from the beginning
  await page.keyboard.press('Escape');
  await play.click();
  await expect(play).toHaveText(/Pause/);
  expect(await page.evaluate(() => window.__world.replay.clock.elapsed(performance.now()))).toBeLessThan(totalMs / 2);
  expect(errors).toEqual([]);
});
