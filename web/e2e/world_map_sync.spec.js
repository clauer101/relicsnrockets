// Another device moves the spawnpoint (over the API): the open page must follow without a reload.
import { test, expect } from './fixtures.js';
import { E2E_USER, E2E_PASS, API_URL, openWorld, api } from './world_helpers.js';

const type = (v) => (typeof v === 'string' ? v : v?.type);

test('open desktop page picks up a map change from another device', async ({ page, request }) => {
  await request.post(`${API_URL}/api/auth/signup`, { data: { username: E2E_USER, password: E2E_PASS, empire_name: 'WorldE2E' } });
  const { token } = await (await request.post(`${API_URL}/api/auth/login`, { data: { username: E2E_USER, password: E2E_PASS } })).json();
  await openWorld(page, token);
  await page.waitForFunction(() => window.__world?.ready);
  const { tiles } = await api(request, token, 'GET', '/api/map');
  const from = Object.keys(tiles).find((k) => type(tiles[k]) === 'spawnpoint');
  const to = Object.keys(tiles).find((k) => type(tiles[k]) === 'empty');
  const resp = await api(request, token, 'PUT', '/api/map', { tiles: { ...tiles, [from]: 'empty', [to]: tiles[from] } });
  expect(resp.success, JSON.stringify(resp.error)).not.toBe(false);
  try {
    await expect.poll(() => page.evaluate((k) => window.__world.state.tiles.get(k)?.type, to), { timeout: 25_000 })
      .toBe(type(tiles[from]));
  } finally {
    await api(request, token, 'PUT', '/api/map', { tiles });
  }
});
