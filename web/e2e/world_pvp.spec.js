/**
 * Attack between two players against the real backend: create an army in the panel, buy
 * a wave, choose its critter, attack by name, watch the battle, read the report, open
 * its replay. Dev only.
 *
 * Two throwaway accounts. Unlocking the army and the march take hours of game time, so
 * the dev server runs faster for some seconds (withSpeedup); the battle runs at normal speed.
 */

import { test, expect, worldUrl } from './fixtures.js';
import {
  adminApi, adminToken, api, complete, createAccount, deleteAccount, expectWorldReady, openWorld, withSpeedup,
} from './world_helpers.js';

const ATTACKER = 'pvp_attacker_e2e';
const DEFENDER = 'pvp_defender_e2e';
const PASS = 'Pvp_E2e_P@ss!';
const ARMY_CHAIN = ['BASE_CAMP', 'FIRE_PLACE', 'HUNTING', 'TERRITORIALITY', 'WARFARE', 'WARRIORS_LODGE'];
const UNLOCK_SPEED = 600;
const MARCH_SPEED = 300; // slower: the siege must not pass, too, before the speed is reset

test.afterAll(async () => {
  await deleteAccount(ATTACKER);
  await deleteAccount(DEFENDER);
});

test('pvp — army, attack, spectate, battle report, replay', async ({ page, request }) => {
  test.skip(!adminToken(), 'admin token required (gold, game speed, account clean-up)');
  test.setTimeout(240000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const attacker = await createAccount(ATTACKER, PASS, 'PvpAttackerE2E');
  const defender = await createAccount(DEFENDER, PASS, 'PvpDefenderE2E');
  await adminApi(request, 'POST', `/api/admin/empire/${attacker.uid}/gold-adjust`, { amount: 50000, reason: 'pvp e2e' });
  // The empire list hides empires that never played and have no culture
  await adminApi(request, 'POST', `/api/admin/empire/${defender.uid}/culture-adjust`, { amount: 10, reason: 'pvp e2e' });
  await withSpeedup(UNLOCK_SPEED, () => complete(request, attacker.token, ARMY_CHAIN, { interval: 500 }));

  // Army with one wave
  await openWorld(page, attacker.token);
  await page.locator('#hud-dock [data-dock="army"]').click();
  const panel = page.locator('[data-overlay="army"]');
  await panel.locator('[data-action="new-army"]').click();
  await page.locator('#new-army-name').fill('Vanguard');
  await page.locator('[data-overlay="new-army"] button[type="submit"]').click();
  const card = panel.locator('.army-card');
  await expect(card.locator('.army-card__name')).toHaveText('Vanguard');
  const waves = card.locator('[data-action="wave"]');
  const before = await waves.count();
  await card.locator('[data-action="add-wave"]').click();
  await expect(waves).toHaveCount(before + 1);
  await waves.last().click();
  const critter = page.locator('[data-overlay="critter-picker"] .picker-tile[data-iid]:not([disabled])').last();
  const iid = await critter.getAttribute('data-iid');
  await critter.click();
  await expect.poll(async () => (await api(request, attacker.token, 'GET', '/api/empire/military')).armies[0].waves.at(-1).iid).toBe(iid);

  // Attack by name; march at high speed
  await panel.locator('#army-target').fill('PvpDefenderE2E');
  const launched = page.waitForResponse((r) => r.url().endsWith('/api/attack'), { timeout: 15000 });
  await card.locator('[data-action="attack"]').click();
  expect(await (await launched).json()).toMatchObject({ success: true });
  await expect(card.locator('.army-status')).toContainText('PvpDefenderE2E');
  const phase = async () => (await api(request, attacker.token, 'GET', '/api/empire/military')).attacks_outgoing?.[0]?.phase;
  await withSpeedup(MARCH_SPEED, () => expect.poll(phase, { timeout: 60000, intervals: [100] }).not.toBe('traveling'));

  // Watch the own attack
  await page.goto('about:blank'); // else only the hash changes and the app reloads itself later
  await page.goto(worldUrl(`#spectate=${defender.uid}`));
  await expectWorldReady(page);
  await expect.poll(() => page.evaluate(() => window.__world.state.tiles.size), { timeout: 30000 }).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__world.editor.locked)).toBe(true);
  // The defender ends the siege, which takes minutes at normal speed
  const { attacks_outgoing: [attack] } = await api(request, attacker.token, 'GET', '/api/empire/military');
  expect(await api(request, defender.token, 'POST', `/api/attack/${attack.attack_id}/skip-siege`, {})).toMatchObject({ success: true });
  await expect.poll(() => page.evaluate(() => window.__world.critters.count), { timeout: 60000 }).toBeGreaterThan(0);

  // Both sides get their report; the attacker opens it in the game
  const reports = async (t) => (await api(request, t, 'GET', '/api/messages')).battle_reports ?? [];
  await expect.poll(async () => (await reports(attacker.token)).length, { timeout: 90000 }).toBe(1);
  const [own] = await reports(attacker.token);
  expect(own.body).toContain('PvpDefenderE2E');
  expect((await reports(defender.token))[0].body).toContain('PvpAttackerE2E');

  const key = own.body.match(/#replay\/(\w+)/)?.[1];
  expect(key, 'the report links to the replay').toBeTruthy();
  await page.goto('about:blank');
  await page.goto(worldUrl(`#replay=${key}`));
  const banner = page.locator('.replay-banner');
  await expect(banner.locator('[data-action="play"]')).toBeEnabled({ timeout: 30000 });
  await expect(banner).toContainText('Map of ');
  expect(errors).toEqual([]);
});
