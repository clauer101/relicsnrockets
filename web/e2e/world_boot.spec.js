/**
 * 3D app boot (index.html): the steps between sign-in and a running app that
 * used to end on a white "Loading…" page on phones.
 */

import { test, expect, worldUrl } from './fixtures.js';

test('world boot — signing in reloads the page exactly once', async ({ page }) => {
  // The answer is faked: only what the page does with a successful sign-in matters
  await page.route('**/api/auth/login', (route) => route.fulfill({ json: { success: true, uid: 1, token: 'fake' } }));
  await page.goto(worldUrl());
  await expect(page.locator('.lp-signin-toggle')).toBeAttached({ timeout: 15000 });
  if (!(await page.locator('#login-user').isVisible())) await page.locator('.lp-signin-toggle').click();
  await page.fill('#login-user', 'someone');
  await page.fill('#login-pwd', 'secret');

  let reloads = 0;
  page.on('request', (request) => { if (request.isNavigationRequest()) reloads += 1; });
  await page.locator('#login-btn').click();
  await page.waitForTimeout(3000);

  expect(reloads).toBe(1);
});

test('world boot — reloads once by itself, then offers a tap, when the app script does not load', { tag: '@smoke' }, async ({ page }) => {
  let loads = 0;
  page.on('request', (request) => { if (request.isNavigationRequest()) loads += 1; });
  await page.route(/\/(assets\/world-[^/]*|js\/world\/main)\.js$/, (route) => route.abort());
  await page.goto(worldUrl());

  await expect(page.locator('#boot-status')).toHaveText('Loading failed. Tap to reload.');
  expect(loads).toBe(2); // the first visit and one automatic reload
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(18, 13, 8)');
});
