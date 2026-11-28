/**
 * 3D app shell (world.html) — dev only, served at `/` with APP_SHELL=world.
 *
 * Covers P1 of tasks/3D_MAP_MIGRATION.md: login overlay, HUD bar, 3D canvas,
 * dev debug hook, link to the classic app and logout.
 */

import { test, expect, ensureTestUser, TEST_USER, TEST_PASS, TEST_EMPIRE, worldUrl } from './fixtures.js';

const API_URL = process.env.API_URL || 'http://localhost:8180';

test.beforeAll(async ({ request }) => {
  await ensureTestUser(request);
});

// Cached: the auth endpoint is rate-limited to 5 requests/minute.
let _token = null;

async function tokenFor(request) {
  if (_token) return _token;
  const resp = await request.post(`${API_URL}/api/auth/login`, { data: { username: TEST_USER, password: TEST_PASS } });
  const body = await resp.json();
  if (!body.success) throw new Error(`login failed: ${JSON.stringify(body)}`);
  _token = body.token;
  return _token;
}

/** Open the world app with a stored token (set once, so logout can clear it). */
async function openWithToken(page, token) {
  await page.goto(worldUrl());
  await page.evaluate((tok) => localStorage.setItem('e3_jwt_token', tok), token);
  await page.reload();
}

async function expectWorldReady(page) {
  await expect(page.locator('#hud-bar')).toBeVisible({ timeout: 20000 });
  await expect(page.locator('#world-stage canvas')).toBeVisible();
  await page.waitForFunction(() => window.__world?.ready === true, null, { timeout: 20000 });
}

test('world — login overlay signs in and shows the 3D map with HUD', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(worldUrl());

  const overlay = page.locator('[data-overlay="login"]');
  await expect(overlay).toBeVisible({ timeout: 15000 });
  await overlay.locator('input[name="username"]').fill(TEST_USER);
  await overlay.locator('input[name="password"]').fill(TEST_PASS);
  await overlay.locator('button[type="submit"]').click();

  await expect(overlay).toBeHidden({ timeout: 15000 });
  await expectWorldReady(page);
  await expect(page.locator('.hud-bar__empire')).toHaveText(TEST_EMPIRE);
  expect(errors).toEqual([]);
});

test('world — stored token skips the login and logout returns to it', async ({ page, request }) => {
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  await expect(page.locator('[data-overlay="login"]')).toHaveCount(0);

  await page.locator('[data-action="logout"]').click();
  await expect(page.locator('[data-overlay="login"]')).toBeVisible({ timeout: 15000 });
});

test('world — classic view link opens the classic app', async ({ page, request }) => {
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);

  await page.locator('.hud-link', { hasText: 'Classic view' }).click();
  await expect(page).toHaveURL(/\/classic/);
  await page.goto(`${page.url().split('#')[0]}#status`);
  await page.waitForSelector('#empires-section', { timeout: 15000 });
});
