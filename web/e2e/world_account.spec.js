/**
 * Account settings against the real backend: change e-mail and password, sign in with
 * the new password. Uses a throwaway account. Renaming is possible between two seasons
 * only, so that part runs on a faked summary and answer. Dev only.
 */

import { test, expect, worldUrl } from './fixtures.js';
import { adminToken, createAccount, deleteAccount, openWorld, expectWorldReady, mockSummary } from './world_helpers.js';

const USER = 'account_e2e_user';
const PASS = 'Account_E2e_P@ss!';
const NEW_PASS = 'Account_N3w_P@ss!';

test.afterAll(async () => {
  await deleteAccount(USER);
});

test('account — change e-mail and password, sign in with the new one, rename between seasons', async ({ page }) => {
  test.skip(!adminToken(), 'admin token required to delete the test account');
  const { token } = await createAccount(USER, PASS, 'AccountE2E');
  await openWorld(page, token);

  const settings = page.locator('[data-overlay="settings"]');
  const msg = settings.locator('.login-form__error');
  const submit = settings.locator('button[type="submit"]');
  await page.locator('#hud-bar [data-action="settings"]').click();

  await settings.locator('[data-go="email"]').click();
  await settings.locator('[name="email"]').fill('account-e2e@example.com');
  await settings.locator('[name="pwd"]').fill('wrong password');
  await submit.click();
  await expect(msg).toBeVisible();
  await expect(msg).not.toHaveText('✓ Saved');
  await settings.locator('[name="pwd"]').fill(PASS);
  await submit.click();
  await expect(msg).toHaveText('✓ Saved');
  await settings.locator('[data-action="back"]').click();

  await settings.locator('[data-go="password"]').click();
  await settings.locator('[name="current"]').fill(PASS);
  await settings.locator('[name="next"]').fill(NEW_PASS);
  await settings.locator('[name="next2"]').fill('something else');
  await submit.click();
  await expect(msg).toHaveText('New passwords do not match');
  await settings.locator('[name="next2"]').fill(NEW_PASS);
  await submit.click();
  await expect(msg).toHaveText('✓ Saved');
  await settings.locator('[data-action="back"]').click();

  // Sign in through the form of a signed-out browser: only the new password works
  const fresh = await page.context().browser().newContext();
  const login = await fresh.newPage();
  await login.goto(worldUrl());
  await login.fill('#login-user', USER);
  await login.fill('#login-pwd', PASS);
  await login.click('#login-btn');
  await expect(login.locator('#login-error')).toBeVisible();
  await login.fill('#login-pwd', NEW_PASS);
  await login.click('#login-btn');
  await expectWorldReady(login);
  await fresh.close();

  // Between the seasons the menu offers the rename; it reloads the page with the new name
  let name = 'AccountE2E';
  await mockSummary(page, () => ({ name, game_frozen: true, next_season_leadtime: '2020-01-01T00:00:00' }));
  await page.route('**/api/empire/rename', async (route) => {
    ({ name } = route.request().postDataJSON());
    await route.fulfill({ json: { success: true } });
  });
  await page.reload();
  await expectWorldReady(page);
  await page.locator('#hud-bar [data-action="settings"]').click();
  await settings.locator('[data-go="rename"]').click();
  await settings.locator('[name="name"]').fill('Renamed E2E');
  await submit.click();
  await expect(page.locator('.hud-bar__empire')).toHaveText('Renamed E2E', { timeout: 15000 });
});
