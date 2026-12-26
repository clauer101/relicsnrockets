/**
 * Army panel: every action sends the right request, shows the server's new state and
 * the server's error text. The server is a small stateful mock (a real army needs hours
 * of game time); world_pvp.spec.js plays the same way against the real backend.
 */

import { test, expect, ensureTestUser } from './fixtures.js';
import { tokenFor, openWithToken, expectWorldReady, mockSummary } from './world_helpers.js';

const TARGET = { uid: 4242, name: 'Target Empire', username: 'target', culture: 10 };
const RULER = 'E2E_RULER';

test.beforeAll(async ({ request }) => {
  await ensureTestUser(request);
});

/**
 * Serve an empire with one army and record what the panel sends.
 * @returns {{sent: Array<[string, string, object]>, reject: {text: string|null}}}
 *   sent: [method, path, body]; reject.text: error answer to the next action
 */
async function mockArmyServer(page) {
  const sent = [];
  const reject = { text: null };
  let nextWave = 3;
  const wave = (iid) => ({ wave_id: nextWave++, iid, slots: 5, max_era: 0, next_slot_price: 40, next_era_price: 900 });
  const army = (aid, name, waves) => ({
    aid, name, waves, next_wave_price: 120, steal_multiplier: 1, siege_corruption_enabled: true,
  });
  const armies = [army(1, 'Vanguard', [{ ...wave('GOBLIN'), wave_id: 1 }, { ...wave('SLAVE'), wave_id: 2 }])];
  const outgoing = [];
  const attack = (aid, uid, isSpy) => outgoing.push({
    attack_id: outgoing.length + 1, army_aid: aid, army_name: 'Vanguard', defender_uid: uid,
    phase: 'traveling', eta_seconds: 300, is_spy: isSpy,
  });
  const critter = (iid, era) => ({
    iid, name: iid[0] + iid.slice(1).toLowerCase(), era_index: era, slots: 1, health: 10, armour: 0, speed: 1,
    upgrade_level: 0, time_between_ms: 500, is_boss: false, spawn_on_death: {},
  });

  /** What each request does to the army; the regex groups are the path parameters. */
  const actions = [
    ['POST', /^\/api\/army$/, (_, b) => armies.push(army(armies.length + 1, b.name, []))],
    ['PUT', /^\/api\/army\/(\d+)$/, ([aid], b) => { armies[aid - 1].name = b.name; }],
    ['PUT', /^\/api\/army\/(\d+)\/siege-corruption$/, ([aid], b) => { armies[aid - 1].siege_corruption_enabled = b.enabled; }],
    ['PUT', /^\/api\/army\/(\d+)\/wave\/(\d+)$/, ([aid, i], b) => { armies[aid - 1].waves[i].iid = b.critter_iid; }],
    ['PUT', /^\/api\/army\/(\d+)\/wave-order$/, ([aid], b) => {
      armies[aid - 1].waves = b.wave_ids.map((id) => armies[aid - 1].waves.find((w) => w.wave_id === id));
    }],
    ['POST', /^\/api\/army\/buy-wave$/, (_, b) => armies[b.aid - 1].waves.push(wave('SLAVE'))],
    ['POST', /^\/api\/army\/buy-critter-slot$/, (_, b) => { armies[b.aid - 1].waves[b.wave_number].slots += 1; }],
    ['POST', /^\/api\/army\/buy-wave-era$/, (_, b) => { armies[b.aid - 1].waves[b.wave_number].max_era += 1; }],
    ['POST', /^\/api\/army\/set-ruler-wave$/, (_, b) => { armies[b.aid - 1].waves[b.wave_number].iid = b.ruler_iid || 'SLAVE'; }],
    ['POST', /^\/api\/attack$/, (_, b) => attack(b.army_aid, b.target_uid, false)],
    ['POST', /^\/api\/spy-attack$/, (_, b) => attack(1, b.target_uid, true)],
  ];
  await page.route(/\/api\/(army|attack|spy-attack)(\/|$)/, async (route) => {
    const method = route.request().method();
    if (method === 'OPTIONS') return route.fallback();
    const { pathname } = new URL(route.request().url());
    const body = route.request().postDataJSON();
    sent.push([method, pathname, body]);
    if (reject.text) {
      const error = reject.text;
      reject.text = null;
      return route.fulfill({ json: { success: false, error } });
    }
    const [, path, apply] = actions.find(([m, p]) => m === method && p.test(pathname));
    apply(pathname.match(path).slice(1), body);
    return route.fulfill({ json: { success: true, eta_seconds: 300 } });
  });

  await page.route('**/api/empire/military', (route) => route.fulfill({
    json: {
      armies, available_critters: [critter('SLAVE', 0), critter('GOBLIN', 0), critter('OGRE', 1)],
      critter_sprites: {}, attacks_outgoing: outgoing, attacks_incoming: [],
    },
  }));
  await page.route('**/api/empires', (route) => route.fulfill({ json: { empires: [TARGET] } }));
  await page.route('**/api/empire/items', async (route) => {
    const resp = await route.fetch();
    await route.fulfill({ response: resp, json: { ...(await resp.json()), rulers: { [RULER]: { name: 'Maja', icon: '', skills: {} } } } });
  });
  await mockSummary(page, (body) => ({
    effects: { ...(body.effects || {}), enable_army: 1, enemy_siege_time_modifier: 0.1 },
    resources: { ...body.resources, gold: 1e6 }, army_price: 500, travel_time_seconds: 3600,
    ruler: { type: RULER, name: 'Maja', level: 3, combat_stats: { health: 100, armour: 1, speed: 1 } },
  }));
  return { sent, reject };
}

async function openArmyPanel(page, request) {
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  await page.locator('#hud-dock [data-dock="army"]').click();
  const panel = page.locator('[data-overlay="army"]');
  await expect(panel.locator('.army-card')).toHaveCount(1);
  return panel;
}

test('army — create, rename, buy a wave, reorder waves, siege corruption', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { sent, reject } = await mockArmyServer(page);
  const panel = await openArmyPanel(page, request);
  const card = panel.locator('.army-card[data-aid="1"]');

  // New army: a rejected name shows the server's reason and keeps the dialog open
  await panel.locator('[data-action="new-army"]').click();
  const dialog = page.locator('[data-overlay="new-army"]');
  await dialog.locator('#new-army-name').fill('Raiders');
  reject.text = 'Name already used';
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog.locator('[data-msg]')).toHaveText('Name already used');
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(panel.locator('.army-card')).toHaveCount(2);
  expect(sent.at(-1)).toEqual(['POST', '/api/army', { name: 'Raiders' }]);

  await card.locator('[data-action="rename"]').click();
  await card.locator('[data-rename-input]').fill('Iron Horde');
  await page.keyboard.press('Enter');
  await expect(card.locator('.army-card__name')).toHaveText('Iron Horde');
  expect(sent.at(-1)).toEqual(['PUT', '/api/army/1', { name: 'Iron Horde' }]);

  const waves = card.locator('[data-action="wave"]');
  await card.locator('[data-action="add-wave"]').click();
  await expect(waves).toHaveCount(3);
  expect(sent.at(-1)).toEqual(['POST', '/api/army/buy-wave', { aid: 1 }]);

  // Drag the first wave behind the second (past the middle of its tile)
  const box = await waves.nth(1).boundingBox();
  await waves.nth(0).dragTo(waves.nth(1), { targetPosition: { x: box.width * 0.9, y: box.height / 2 } });
  await expect.poll(() => sent.at(-1)[1]).toBe('/api/army/1/wave-order');
  expect(sent.at(-1)[2].wave_ids.slice(0, 2)).toEqual([2, 1]);
  await expect(waves.first()).toHaveAttribute('data-wave-id', '2');

  // Siege corruption: a rejected change flips the box back
  const siege = card.locator('[data-siege-corruption]');
  await expect(siege).toBeChecked();
  await siege.uncheck();
  await expect.poll(() => sent.at(-1)).toEqual(['PUT', '/api/army/1/siege-corruption', { enabled: false }]);
  await expect(siege).toBeEnabled();
  reject.text = 'Not now';
  await siege.click();
  await expect(card.locator('.overlay-msg')).toHaveText('Not now');
  expect(errors).toEqual([]);
});

test('army — critter picker: critter, slot, wave era, ruler', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { sent, reject } = await mockArmyServer(page);
  const panel = await openArmyPanel(page, request);
  const wave = panel.locator('.army-card[data-aid="1"] [data-action="wave"]').first();
  const picker = page.locator('[data-overlay="critter-picker"]');

  await wave.click();
  reject.text = 'Not enough gold';
  await picker.locator('[data-buy="slot"]').click();
  await expect(picker.locator('.overlay-msg')).toHaveText('Not enough gold');
  await picker.locator('[data-buy="slot"]').click();
  await expect(picker.locator('.picker-buy__val').first()).toHaveText('6');
  expect(sent.at(-1)).toEqual(['POST', '/api/army/buy-critter-slot', { aid: 1, wave_number: 0 }]);

  // The wave era unlocks the critters of that era
  await expect(picker.locator('.picker-tile[data-iid="OGRE"]')).toBeDisabled();
  await picker.locator('[data-buy="era"]').click();
  await expect(picker.locator('.picker-tile[data-iid="OGRE"]')).toBeEnabled();
  expect(sent.at(-1)).toEqual(['POST', '/api/army/buy-wave-era', { aid: 1, wave_number: 0 }]);
  await picker.locator('.picker-tile[data-iid="OGRE"]').click();
  await expect(picker).toHaveCount(0);
  await expect(wave).toHaveAttribute('aria-label', /Ogre/);
  expect(sent.at(-1)).toEqual(['PUT', '/api/army/1/wave/0', { critter_iid: 'OGRE' }]);

  // The ruler takes over the wave; a critter chosen afterwards replaces the ruler first
  await wave.click();
  await picker.locator(`[data-ruler="${RULER}"]`).click();
  await expect(wave).toHaveAttribute('aria-label', /Ruler Maja/);
  expect(sent.at(-1)).toEqual(['POST', '/api/army/set-ruler-wave', { aid: 1, wave_number: 0, ruler_iid: RULER }]);
  await wave.click();
  await picker.locator('.picker-tile[data-iid="GOBLIN"]').click();
  await expect(wave).toHaveAttribute('aria-label', /Goblin/);
  expect(sent.slice(-2).map(([, path, body]) => [path, body.ruler_iid ?? body.critter_iid]))
    .toEqual([['/api/army/set-ruler-wave', ''], ['/api/army/1/wave/0', 'GOBLIN']]);
  expect(errors).toEqual([]);
});

test('army — attack and spy: target by name, rejected attack, status on the way', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { sent, reject } = await mockArmyServer(page);
  const panel = await openArmyPanel(page, request);
  const card = panel.locator('.army-card[data-aid="1"]');

  // The target comes from the autocomplete list
  await panel.locator('#army-target').fill('target');
  await panel.locator('.empire-ac-item').first().click();
  await expect(panel.locator('#army-target')).toHaveValue(TARGET.name);

  reject.text = 'Cannot attack an allied empire';
  await card.locator('[data-action="attack"]').click();
  await expect(card.locator('.overlay-msg')).toHaveText('Cannot attack an allied empire');
  await expect(card.locator('[data-action="attack"]')).toBeEnabled();

  await card.locator('[data-action="attack"]').click();
  await expect(card.locator('.army-status')).toContainText(`Attacking → ${TARGET.name}`);
  expect(sent.at(-1)).toEqual(['POST', '/api/attack', { target_uid: TARGET.uid, army_aid: 1 }]);

  await panel.locator('[data-action="spy"]').click();
  await expect(panel.locator('.army-spy .army-status')).toContainText(`Spy → ${TARGET.name}`);
  expect(sent.at(-1)).toEqual(['POST', '/api/spy-attack', { target_uid: TARGET.uid }]);
  expect(errors).toEqual([]);
});
