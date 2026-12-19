/**
 * The 3D app must offer newly unlocked buildings without a page reload.
 *
 * A fresh account builds BASE_CAMP while the page is open; FIRE_PLACE requires
 * it and has to appear in the Buildings panel. Dev only.
 */

import { test, expect } from './fixtures.js';
import { API_URL, adminApi, adminToken, api, openWorld } from './world_helpers.js';

const USER = 'buildlist_e2e_user';
const PASS = 'BuildList_E2e_P@ss!';

test.afterAll(async ({ request }) => {
  if (adminToken()) await adminApi(request, 'DELETE', `/api/admin/users/${USER}`).catch(() => {});
});

test('a finished building unlocks its successors in the open panel', async ({ page, request }) => {
  test.skip(!adminToken(), 'admin token required to delete the test account');
  test.setTimeout(150000);
  await adminApi(request, 'DELETE', `/api/admin/users/${USER}`).catch(() => {});
  await request.post(`${API_URL}/api/auth/signup`, { data: { username: USER, password: PASS, empire_name: 'BuildListE2E' } });
  const { token } = await (await request.post(`${API_URL}/api/auth/login`, { data: { username: USER, password: PASS } })).json();
  await openWorld(page, token);

  await page.locator('[data-dock="buildings"]').click();
  const panel = page.locator('[data-overlay="buildings"]');
  await expect(panel.locator('[data-action="start"][data-iid="BASE_CAMP"]')).toBeVisible();

  const spots = await api(request, token, 'GET', '/api/empire/building/spots?iid=BASE_CAMP');
  const [q, r] = spots.anchors[0];
  const built = await api(request, token, 'POST', '/api/empire/build', { iid: 'BASE_CAMP', q, r });
  expect(built.success, JSON.stringify(built)).toBe(true);

  await expect(panel.locator('[data-action="start"][data-iid="FIRE_PLACE"]')).toBeVisible({ timeout: 90000 });
});
