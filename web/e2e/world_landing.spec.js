/**
 * Landing page and shell of the app at `/` (signed out): sign-up, forgot-password overlay,
 * reset form, legal link, SEO head, retired URLs and the service-worker kill switch.
 * Runs in Chromium because the landing page renders a 3D backdrop.
 */

import { test, expect, ensureTestUser, worldUrl, webUrl, TEST_USER, SIGNUP_USER } from './fixtures.js';
import { adminToken, deleteAccount, tokenFor, openWithToken } from './world_helpers.js';

test('landing — sign up creates an account and returns to the sign-in form', { tag: '@smoke' }, async ({ page }) => {
  test.skip(!adminToken(), 'admin token required to delete the test account');
  await deleteAccount(SIGNUP_USER);
  await page.goto(worldUrl('#signup'));
  await page.waitForSelector('#signup-user', { timeout: 15000 });
  const pass = 'Smoke_N3w_P@ss!';
  await page.fill('#signup-empire', 'SignupEmpire');
  await page.fill('#signup-user', SIGNUP_USER);
  await page.fill('#signup-pwd', pass);
  await page.fill('#signup-pwd2', pass);
  await page.fill('#signup-pwd2', 'something else');
  await page.click('#signup-btn');
  await expect(page.locator('#signup-error')).toHaveText('Passwords do not match');
  await page.fill('#signup-pwd2', pass);
  const created = page.waitForResponse((r) => r.url().endsWith('/api/auth/signup') && r.request().method() === 'POST');
  await page.click('#signup-btn');
  expect(await (await created).json()).toMatchObject({ success: true });
  await expect(page.locator('#login-user')).toBeVisible({ timeout: 15000 });
});

test('landing — wrong password: the reason is shown and nobody is signed in', async ({ page, request }) => {
  await ensureTestUser(request);
  await page.goto(worldUrl());
  await page.fill('#login-user', TEST_USER);
  await page.fill('#login-pwd', 'not the password');
  await page.click('#login-btn');
  await expect(page.locator('#login-error')).toBeVisible();
  await expect(page.locator('#login-error')).not.toHaveText('');
  expect(await page.evaluate(() => localStorage.getItem('e3_jwt_token'))).toBeNull();
});

// The answers are faked: no reset mail may leave the server
test('landing — forgot and reset password send the entered data and show the outcome', async ({ page }) => {
  const sent = [];
  const answers = { 'reset-password': [{ success: false, error: 'Link expired' }, { success: true }], 'forgot-password': [{ success: true }] };
  await page.route(/\/api\/auth\/(forgot|reset)-password$/, (route) => {
    const name = route.request().url().split('/').pop();
    sent.push([name, route.request().postDataJSON()]);
    return route.fulfill({ json: answers[name].shift() });
  });
  await page.goto(worldUrl());
  await page.locator('#forgot-pwd-link').click();
  await page.fill('#forgot-email', 'someone');
  await page.click('#forgot-confirm');
  await expect(page.locator('#forgot-msg')).toContainText('a reset link has been sent');

  await page.goto('about:blank');
  await page.goto(worldUrl('#reset-password/abc123'));
  await page.fill('#rp-new', 'N3w_P@ss!');
  await page.fill('#rp-new2', 'something else');
  await page.click('#rp-confirm');
  await expect(page.locator('#rp-msg')).toHaveText('New passwords do not match');
  await page.fill('#rp-new2', 'N3w_P@ss!');
  await page.click('#rp-confirm');
  await expect(page.locator('#rp-msg')).toContainText('Link expired');
  await page.click('#rp-confirm');
  await expect(page.locator('#rp-msg')).toContainText('Password reset!');
  await expect(page.locator('#login-user')).toBeVisible({ timeout: 5000 }); // back to the sign-in by itself
  expect(sent).toEqual([
    ['forgot-password', { identifier: 'someone' }],
    ['reset-password', { token: 'abc123', new_password: 'N3w_P@ss!' }], // pragma: allowlist secret
    ['reset-password', { token: 'abc123', new_password: 'N3w_P@ss!' }], // pragma: allowlist secret
  ]);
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
  await page.locator('.lp-footer-link[href="/legal.html"]').click();
  await expect(page).toHaveURL(webUrl('/legal.html'));
  await expect(page.locator('body')).toContainText(/Impressum|Legal/i);
});

test('shell — SEO head is complete and only the production site is indexable', { tag: '@smoke' }, async ({ request }) => {
  const html = await (await request.get(webUrl('/'))).text();
  expect(html).toContain("<title>Relics'n'Rockets");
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

test('shell — a signed-in player never gets the static landing intro, even without app code', { tag: '@smoke' }, async ({ page, request }) => {
  await ensureTestUser(request);
  await page.route(/\.js(\?.*)?$/, (route) => route.abort()); // only the inline scripts of index.html run
  await page.goto(worldUrl());
  await expect(page.locator('#landing-intro h1')).toBeVisible();
  await page.evaluate((tok) => localStorage.setItem('e3_jwt_token', tok), await tokenFor(request));
  await page.reload();
  await expect(page.locator('#boot-status')).toBeAttached();
  await expect(page.locator('#landing-intro')).toHaveCount(0);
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
