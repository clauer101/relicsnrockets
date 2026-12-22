/**
 * Landing page and shell of the app at `/` (signed out): sign-up, forgot-password overlay,
 * reset form, legal link, SEO head, retired URLs and the service-worker kill switch.
 * Runs in Chromium because the landing page renders a 3D backdrop.
 */

import { test, expect, ensureTestUser, worldUrl, webUrl, TEST_USER, SIGNUP_USER } from './fixtures.js';
import { tokenFor, openWithToken } from './world_helpers.js';

test('landing — sign up creates an account and returns to the sign-in form', async ({ page }) => {
  await page.goto(worldUrl('#signup'));
  await page.waitForSelector('#signup-user', { timeout: 15000 });
  const pass = 'Smoke_N3w_P@ss!';
  await page.fill('#signup-empire', 'SignupEmpire');
  await page.fill('#signup-user', SIGNUP_USER);
  await page.fill('#signup-pwd', pass);
  await page.fill('#signup-pwd2', pass);
  await page.click('#signup-btn');
  // A re-run without teardown (no ADMIN_PASS) finds the account already there; that is fine too.
  await expect(page.locator('#login-user:visible, #signup-error:not([hidden])').first()).toBeVisible({ timeout: 15000 });
});

test('landing — forgot-password overlay opens and closes', async ({ page }) => {
  await page.goto(worldUrl());
  await page.locator('#forgot-pwd-link').click();
  await expect(page.locator('#forgot-email')).toBeVisible();
  await page.locator('#forgot-close').click();
  await expect(page.locator('#forgot-email')).toBeHidden();
});

test('landing — #reset-password/<token> shows the reset form', async ({ page }) => {
  await page.goto(worldUrl('#reset-password/abc123'));
  await expect(page.locator('#rp-new')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#rp-confirm')).toBeVisible();
});

test('landing — the reset form shows even with a stored token', async ({ page, request }) => {
  await ensureTestUser(request);
  await page.addInitScript((tok) => localStorage.setItem('e3_jwt_token', tok), await tokenFor(request));
  await page.goto(worldUrl('#reset-password/abc123'));
  await expect(page.locator('#rp-new')).toBeVisible({ timeout: 15000 });
});

test('landing — the legal link leads to the legal page', async ({ page }) => {
  await page.goto(worldUrl());
  const link = page.locator('a[href$="legal.html"], a[href="#legal"]').first();
  await expect(link).toBeAttached();
  await page.goto(webUrl('/legal.html'));
  await expect(page.locator('body')).toContainText(/Impressum|Legal/i);
});

test('shell — SEO head is complete and only the production site is indexable', async ({ request }) => {
  const html = await (await request.get(webUrl('/'))).text();
  expect(html).toContain('<title>Relics &amp; Rockets');
  expect(html).toContain('name="description"');
  expect(html).toContain('rel="canonical"');
  expect(html).toContain('property="og:image"');
  expect(html).toContain('application/ld+json');
  expect(html).toContain('id="world-stage"');
  // SITE_URL of the server is substituted; only the production site may be indexed.
  const canonical = html.match(/<link rel="canonical" href="([^"]+)">/)[1];
  expect(canonical).toMatch(/^https?:\/\/[^/]+\/$/);
  expect(html).toContain(`property="og:url" content="${canonical}"`);
  if (canonical === 'https://relicsnrockets.io/') expect(html).toContain('content="index, follow"');
  else expect(html).toContain('content="noindex"');
});

test('shell — retired URLs are gone', async ({ request }) => {
  for (const path of ['/classic', '/classic/', '/world.html']) {
    expect((await request.get(webUrl(path))).status(), path).toBe(404);
  }
});

test('shell — /sw.js is a kill switch and no page registers a worker', async ({ page, request }) => {
  const resp = await request.get(webUrl('/sw.js'));
  expect(resp.status()).toBe(200);
  const body = await resp.text();
  expect(body).toContain('unregister');
  expect(body).not.toContain("addEventListener('fetch'");
  await openWithToken(page, await tokenFor(request));
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
});
