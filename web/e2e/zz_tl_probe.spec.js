import { test } from './fixtures.js';
import { worldUrl } from './fixtures.js';
import * as h from './world_helpers.js';

for (const [name, vp] of [['desk', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]]) {
  test(`probe ${name}`, async ({ page, request }) => {
    await page.setViewportSize(vp);
    const u = 'smoke_test_user', p = 'Smoke_T3st_P@ss!';
    await request.post(`${h.API_URL}/api/auth/signup`, { data: { username: u, password: p, empire_name: 'Probe' } });
    const login = await (await request.post(`${h.API_URL}/api/auth/login`, { data: { username: u, password: p } })).json(); if (!login.success) throw new Error(JSON.stringify(login));
    await page.route('**/api/empire/summary*', async (route) => {
      const resp = await route.fetch();
      const json = await resp.json();
      const atk = (id, eta) => ({ attack_id: id, attacker_uid: 0, army_aid: id, army_name: `Horde ${id}`, phase: 'traveling', eta_seconds: eta, total_eta_seconds: eta + 60, is_spy: false, wave_count: 3 });
      json.attacks_incoming = [atk(901, 300), atk(902, 5400)];
      await route.fulfill({ response: resp, json });
    });
    test.setTimeout(90000); await page.goto(worldUrl()); await page.getByLabel('Username').fill(u); await page.getByLabel('Password').fill(p); await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForTimeout(30000);
    await page.waitForTimeout(4000);
    if (name === 'phone') await page.locator('#hud-left').click({ position: { x: 300, y: 20 } }).catch(() => {});
    await page.waitForTimeout(1000);
    console.log(await page.locator('.battle-status').evaluate((e) => JSON.stringify({ hidden: e.hidden, d: { ...e.dataset }, display: getComputedStyle(e).display, html: e.outerHTML.slice(0, 1800) })));
    await page.screenshot({ path: `/tmp/claude-1000/s/127561261076/scratchpad/tl_${name}.png` });
  });
}
