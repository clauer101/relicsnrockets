/**
 * 3D app shell (world.html) — dev only, served at `/` with APP_SHELL=world.
 *
 * Covers P1 of tasks/3D_MAP_MIGRATION.md: login overlay, HUD bar, 3D canvas,
 * dev debug hook, link to the classic app and logout (Settings panel), plus
 * the HUD v2 ribbon, dock and panel slot.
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

  await page.locator('#hud-bar [data-action="settings"]').click();
  await page.locator('[data-overlay="settings"] [data-action="logout"]').click();
  await expect(page.locator('[data-overlay="login"]')).toBeVisible({ timeout: 15000 });
});

test('world — classic view link opens the classic app', async ({ page, request }) => {
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);

  await page.locator('#hud-bar [data-action="settings"]').click();
  await page.locator('[data-overlay="settings"] .hud-link', { hasText: 'Classic view' }).click();
  await expect(page).toHaveURL(/\/classic/);
  await page.goto(`${page.url().split('#')[0]}#status`);
  await page.waitForSelector('#empires-section', { timeout: 15000 });
});

// ── HUD v2 (Burgfried): ribbon, dock, one panel slot ─────────────────────────

test('world HUD — ribbon shows the summary, tech tree button toggles its panel', async ({ page, request }) => {
  const token = await tokenFor(request);
  await openWithToken(page, token);
  await expectWorldReady(page);
  const summary = await (await request.get(`${API_URL}/api/empire/summary`, {
    headers: { Authorization: `Bearer ${token}` },
  })).json();

  await expect(page.locator('.hud-bar__empire')).toHaveText(summary.name);
  await expect(page.locator('#hud-bar [data-f="crest"]')).not.toHaveText('–');
  for (const stat of ['gold', 'culture', 'life']) {
    await expect(page.locator(`#hud-bar [data-stat="${stat}"] b`)).not.toHaveText('–');
  }

  const btn = page.locator('#hud-bar [data-action="techtree"]');
  await btn.click();
  await expect(page.locator('[data-overlay="techtree"] .era-ladder__step--current')).toHaveCount(1);
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
  await btn.click();
  await expect(page.locator('[data-overlay="techtree"]')).toHaveCount(0);
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
});

test('world HUD — dock opens one panel at a time and toggles it closed', async ({ page, request }) => {
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);

  const dock = (id) => page.locator(`#hud-dock [data-dock="${id}"]`);
  await dock('buildings').click();
  await expect(page.locator('[data-overlay="buildings"]')).toBeVisible();
  await expect(dock('buildings')).toHaveAttribute('aria-pressed', 'true');

  // Items show their splash image as the background of the box
  await expect(page.locator('[data-overlay="buildings"] .queue-item.has-bg').first()).toBeVisible();

  await dock('research').click();
  await expect(page.locator('[data-overlay="research"]')).toBeVisible();
  await expect(page.locator('[data-overlay="buildings"]')).toHaveCount(0);
  await expect(page.locator('.overlay--panel')).toHaveCount(1);
  await expect(dock('buildings')).toHaveAttribute('aria-pressed', 'false');

  await dock('research').click();
  await expect(page.locator('.overlay--panel')).toHaveCount(0);

  // The progress card opens the matching panel
  await page.locator('#hud-left [data-progress="buildings"]').click();
  await expect(page.locator('[data-overlay="buildings"]')).toBeVisible();
  await expect(dock('buildings')).toHaveAttribute('aria-pressed', 'true');
});

test('world HUD — phone: panel sheet sits above the dock', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);

  await page.locator('#hud-dock [data-dock="buildings"]').click();
  const sheet = await page.locator('[data-overlay="buildings"]').boundingBox();
  const dockBox = await page.locator('#hud-dock').boundingBox();
  const bar = await page.locator('#hud-bar').boundingBox();
  expect(sheet.y + sheet.height).toBeLessThanOrEqual(dockBox.y);
  expect(sheet.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  expect(dockBox.x + dockBox.width).toBeLessThanOrEqual(390);
});

test('world HUD — phone: progress card starts collapsed, a tap expands it, the chevron collapses it', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);

  const card = page.locator('#hud-left .hud-progress');
  const row = card.locator('[data-progress="research"]');
  await expect(card).toHaveAttribute('data-collapsed', 'true');
  await expect(row.locator('.hud-progress__icon')).toBeVisible();
  await expect(row.locator('.bar')).toBeVisible();
  await expect(row.locator('[data-f="name"]')).toBeHidden();
  await expect(card.locator('.hud-card__title')).toBeHidden();
  // The item name sits on the bar: the row does not get taller for it
  await expect(row.locator('[data-f="label"]')).toBeVisible();
  await expect(row.locator('[data-f="label"]')).toHaveText(/\S/);
  expect((await row.boundingBox()).height).toBeLessThanOrEqual(24);

  // The first tap only expands: it does not open the research panel
  await row.click();
  await expect(card).toHaveAttribute('data-collapsed', 'false');
  await expect(row.locator('[data-f="name"]')).toBeVisible();
  await expect(page.locator('[data-overlay="research"]')).toHaveCount(0);

  // Expanded, a tap on a row opens its panel
  await row.click();
  await expect(page.locator('[data-overlay="research"]')).toBeVisible();

  await card.locator('.hud-card__toggle').click();
  await expect(card).toHaveAttribute('data-collapsed', 'true');
  await expect(row.locator('[data-f="name"]')).toBeHidden();
});

test('world HUD — phone: attack card only while attacked, next army + count collapsed, one bar per army expanded', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const token = await tokenFor(request);
  await openWithToken(page, token);
  await expectWorldReady(page);
  const me = await (await request.get(`${API_URL}/api/empire/summary`, {
    headers: { Authorization: `Bearer ${token}` },
  })).json();

  // Feed the card summary data without waiting for a real attack: stop the
  // 10 s summary refresh from overwriting it.
  const attack = (id, name, uid, phase, extra) => ({
    attack_id: id, army_name: name, attacker_uid: uid, phase, is_spy: false,
    wave_count: 4, first_wave: { iid: 'SWORDMAN', critter_name: 'Swordman', critter_count: 7 },
    eta_seconds: 0, total_eta_seconds: 0, siege_remaining_seconds: 0, total_siege_seconds: 0, ...extra,
  });
  await page.evaluate(([siege, travel, spy]) => {
    const { battleCtl, status } = window.__world;
    battleCtl.onSummary = () => {};
    status.show({
      phase: 'waiting', attackerLabel: '', defenderName: null, elapsedMs: 0, elapsedAt: performance.now(),
      timeSinceStartS: 0, waveSnapshot: null, canFightNow: false, foreign: false,
    });
    status.setIncoming([spy]);
    window.__incoming = [siege, travel];
  }, [
    attack(1, 'Iron Horde', 0, 'in_siege', { siege_remaining_seconds: 60, total_siege_seconds: 120 }),
    attack(2, 'Far Raiders', me.uid, 'traveling', { eta_seconds: 600, total_eta_seconds: 900 }),
    attack(3, 'Scout', 0, 'traveling', { is_spy: true, eta_seconds: 30, total_eta_seconds: 60 }),
  ]);

  const card = page.locator('#hud-left .battle-status');
  await expect(card).toBeHidden(); // only a spy on the way: not an attack

  await page.evaluate(() => window.__world.status.setIncoming(window.__incoming));
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('data-collapsed', 'true');
  await expect(card.locator('.hud-card__icon')).toBeVisible();
  await expect(card.locator('> .bar--attack')).toBeVisible();
  await expect(card.locator('.hud-card__details')).toBeHidden();
  // Next army (the siege) with its empire in brackets, the total below the bar
  await expect(card.locator('[data-f="bar-name"]')).toHaveText('Iron Horde (AI)');
  await expect(card.locator('[data-f="count"]')).toHaveText('2 incoming armies');
  await expect(card.locator('[data-f="count"]')).toBeVisible();

  await card.click();
  await expect(card).toHaveAttribute('data-collapsed', 'false');
  await expect(card.locator('.battle-status__phase')).toHaveText('Under attack');
  await expect(card.locator('[data-f="count"]')).toBeHidden(); // expanded: the list says it
  await expect(card.locator('[data-action="fight"]')).toBeHidden(); // hidden attribute wins over .btn
  // No battle clock or next-wave line on phones: the army entries carry the info
  await expect(card.locator('[data-row="clock"]')).toBeHidden();
  await expect(card.locator('[data-f="wave"]')).toBeHidden();
  // Only the army in siege has a "Fight now" button, and it sits behind the chevron
  await expect(card.locator('[data-action="fight-army"]')).toHaveCount(1);
  await expect(card.locator('[data-action="fight-army"]')).toBeHidden();
  // One entry with its own bar per army, in classic order: traveling before siege
  const armies = card.locator('.battle-status__army');
  await expect(armies).toHaveCount(2);
  await expect(armies.nth(0)).toContainText('Far Raiders (');
  await expect(armies.nth(0).locator('[data-f="army-time"]')).toHaveText(/^(9m 59s|10m 0s)$/);
  await expect(armies.nth(1)).toContainText('Iron Horde (AI)');
  // Wave count and first wave only behind a chevron
  const waves = (i) => armies.nth(i).locator('.battle-status__army-waves');
  const chevron = (i) => armies.nth(i).locator('[data-action="toggle-army"]');
  await expect(waves(0)).toBeHidden();
  await expect(waves(1)).toBeHidden();
  await expect(chevron(0)).toHaveAttribute('aria-expanded', 'false');
  await chevron(0).click();
  await expect(waves(0)).toHaveText('4 waves · first 7× Swordman');
  await expect(chevron(0)).toHaveAttribute('aria-expanded', 'true');
  await expect(waves(1)).toBeHidden(); // each army opens on its own
  await expect(armies.nth(1).locator('[data-f="army-time"]')).toHaveText(/^(59s|1m 0s)$/);
  await expect(armies.nth(0).locator('[data-action="fight-army"]')).toHaveCount(0);
  // A summary refresh with the same armies must not rebuild the entries (the bars would restart from 0)
  await page.evaluate(() => { document.querySelector('.battle-status__army').dataset.keep = '1'; });
  await page.evaluate(() => {
    // setIncoming (summary refresh) and show() (every battle status message from the server)
    const { status } = window.__world;
    status.setIncoming(window.__incoming);
    status.show({ ...status.s });
    status.show({ ...status.s, phase: 'in_siege' });
  });
  await page.waitForTimeout(300); // let the empire-name reload settle
  await expect(armies.nth(0)).toHaveAttribute('data-keep', '1');
  await expect(waves(0)).toBeVisible(); // stays open across refreshes
  await expect(armies.nth(0).locator('.bar')).toBeVisible();
  await expect(armies.nth(1).locator('.bar')).toBeVisible();
  // 600 of 900 s left: a third of the way; 60 of 120 s: half
  const width = (i) => armies.nth(i).locator('[data-f="army-bar"]').evaluate((el) => parseFloat(el.style.width));
  expect(await width(0)).toBeCloseTo(33.3, 0);
  expect(await width(1)).toBeCloseTo(50, 0);

  await chevron(0).click();
  await expect(waves(0)).toBeHidden();

  // Open the army in siege: now its button shows and ends exactly that siege
  await chevron(1).click();
  await expect(armies.nth(1).locator('[data-action="fight-army"]')).toBeVisible();
  await page.evaluate(() => { window.__world.battleCtl.fightNow = (id) => { window.__fought = id; }; });
  await armies.nth(1).locator('[data-action="fight-army"]').click();
  expect(await page.evaluate(() => window.__fought)).toBe(1);
  // Fight now folds the card up at once
  await expect(card).toHaveAttribute('data-collapsed', 'true');
  await card.click();
  await expect(card).toHaveAttribute('data-collapsed', 'false');
  await card.locator('.hud-card__toggle').click();
  await expect(card).toHaveAttribute('data-collapsed', 'true');

  // Attack over: the card disappears again
  await page.evaluate(() => window.__world.status.setIncoming([]));
  await expect(card).toBeHidden();
});

// ── Army panel (design A · PanelA "army") ─────────────────────────────────

test('world army — locked until the empire unlocks the army composer', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  await page.locator('#hud-dock [data-dock="army"]').click();
  const panel = page.locator('[data-overlay="army"]');
  await expect(panel).toBeVisible();
  // The fresh test empire has no army yet: lock message, no target field
  await expect(panel.locator('.panel-locked')).toBeVisible();
  await expect(panel.locator('.army-target')).toBeHidden();
  expect(errors).toEqual([]);
});

test('world army — cards, wave tiles and the critter picker from server data', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Unlock the composer and serve two armies (the test empire has none)
  await page.route('**/api/empire/summary', async (route) => {
    const resp = await route.fetch();
    const body = await resp.json();
    body.effects = { ...(body.effects || {}), enable_army: 1 };
    body.army_price = 500;
    body.travel_time_seconds = 3600;
    await route.fulfill({ response: resp, json: body });
  });
  const critter = (iid, era, extra = {}) => ({
    iid, name: iid[0] + iid.slice(1).toLowerCase(), era_index: era, slots: 1, health: 10, armour: 0, speed: 1,
    effective: { health: 12, armour: 0, speed: 1 }, upgrade_level: 2, time_between_ms: 500, is_boss: false,
    animation: '', sprite: '', spawn_on_death: {}, ...extra,
  });
  const wave = (id, iid, slots, era) => ({ wave_id: id, iid, slots, max_era: era, next_slot_price: 40, next_era_price: 900 });
  await page.route('**/api/empire/military', (route) => route.fulfill({
    json: {
      armies: [
        { aid: 1, name: 'Vanguard', waves: [wave(1, 'GOBLIN', 5, 0), wave(2, 'OGRE', 9, 2)], next_wave_price: 120,
          steal_multiplier: 1, siege_corruption_enabled: true },
        { aid: 2, name: 'Raiders', waves: [wave(3, 'GOBLIN', 1, 0)], next_wave_price: 80,
          steal_multiplier: 0.5, siege_corruption_enabled: true },
      ],
      available_critters: [critter('GOBLIN', 0), critter('OGRE', 2, { slots: 3 })],
      critter_sprites: {},
      attacks_outgoing: [{ attack_id: 9, army_aid: 2, army_name: 'Raiders', defender_uid: 4242, phase: 'traveling', eta_seconds: 300, is_spy: false }],
      attacks_incoming: [],
    },
  }));

  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  await page.locator('#hud-dock [data-dock="army"]').click();
  const panel = page.locator('[data-overlay="army"]');
  await expect(panel.locator('.army-card')).toHaveCount(2);


  const vanguard = panel.locator('.army-card[data-aid="1"]');
  await expect(vanguard.locator('.army-card__name')).toHaveText('Vanguard');
  await expect(vanguard.locator('[data-action="wave"]')).toHaveCount(2);
  await expect(vanguard.locator('[data-action="wave"]').nth(1).locator('.army-unit__foot')).toContainText('9 slots');
  await expect(vanguard.locator('[data-action="add-wave"]')).toContainText('120');
  await expect(vanguard.locator('[data-action="attack"]')).toBeVisible();
  // Marching army: status instead of the attack button, plus the trash-army note
  const raiders = panel.locator('.army-card[data-aid="2"]');
  await expect(raiders.locator('.army-status')).toContainText('Attacking');
  await expect(raiders.locator('.army-note')).toBeVisible();
  await expect(panel.locator('.army-new')).toContainText('500');

  // Attack without a target explains itself
  await vanguard.locator('[data-action="attack"]').click();
  await expect(vanguard.locator('.overlay-msg')).toHaveText('Enter a target empire');

  // Rename: inline field, Escape cancels without closing the panel
  await vanguard.locator('[data-action="rename"]').click();
  await expect(vanguard.locator('[data-rename-input]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(vanguard.locator('.army-card__name')).toHaveText('Vanguard');
  await expect(panel).toBeVisible();

  // Critter picker of wave 1 (max era I): Ogre (era III) is locked, server-upgraded stats show
  await vanguard.locator('[data-action="wave"]').first().click();
  const picker = page.locator('[data-overlay="critter-picker"]');
  await expect(picker).toBeVisible();
  await expect(picker.locator('.picker-tile[data-iid="GOBLIN"]')).toHaveClass(/is-selected/);
  await expect(picker.locator('.picker-tile[data-iid="GOBLIN"]')).toContainText('12.0');
  await expect(picker.locator('.picker-tile[data-iid="OGRE"]')).toBeDisabled();
  await expect(picker.locator('[data-buy="slot"]')).toContainText('40');
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(panel).toBeVisible();
  expect(errors).toEqual([]);
});

// ── Dock panels share one width; workshop panel ───────────────────────────

test('world HUD — all four dock panels have the same width (2× the slot on desktop)', async ({ page, request }) => {
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  const widths = [];
  for (const id of ['buildings', 'research', 'army', 'workshop']) {
    await page.locator(`#hud-dock [data-dock="${id}"]`).click();
    const panel = page.locator(`[data-overlay="${id}"]`);
    await expect(panel).toHaveClass(/overlay--dock/);
    widths.push(Math.round((await panel.boundingBox()).width));
  }
  expect(new Set(widths).size).toBe(1);
  expect(widths[0]).toBe(680);
});

test('world workshop — tabs, item cards and server-computed upgrade rows', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const stat = (s, label, level, value, next, unit = '') =>
    ({ stat: s, label, unit, level, maxed: false, value, next_value: next });
  await page.route('**/api/empire/workshop', (route) => route.fulfill({
    json: {
      unlocked: true, max_level: 20, gold: 300,
      structures: [
        { iid: 'ICE_TOWER', name: 'Ice Tower', kind: 'structure', era_index: 2, sprite: '', animation: '',
          upgrade_level: 3, price: 360, can_afford: false,
          stats: [stat('damage', 'Damage', 2, 12, 13), stat('effect_value', 'Slow Effect', 1, 0.45, 0.4)] },
        { iid: 'SLING_TOWER', name: 'Sling Tower', kind: 'structure', era_index: 0, sprite: '', animation: '',
          upgrade_level: 0, price: 50, can_afford: true,
          stats: [stat('damage', 'Damage', 0, 2, 2.1), stat('range', 'Range', 0, 2, 2.1, 'hex')] },
      ],
      critters: [
        { iid: 'GOBLIN', name: 'Goblin', kind: 'critter', era_index: 0, sprite: '', animation: '',
          upgrade_level: 0, price: 40, can_afford: true,
          stats: [stat('health', 'Health', 0, 10, 10.5), { ...stat('armour', 'Armour', 0, null, null) }] },
      ],
    },
  }));

  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  await page.locator('#hud-dock [data-dock="workshop"]').click();
  const panel = page.locator('[data-overlay="workshop"]');
  await expect(panel.locator('.ws-card')).toHaveCount(2);
  await expect(panel.locator('[data-tab="structures"]')).toHaveText('Towers (2)');

  // First item is selected: values and next values exactly as the server sent them
  const rows = panel.locator('.ws-stat');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('Slow Effect');
  await expect(rows.nth(1)).toContainText('0.45');
  await expect(rows.nth(1)).toContainText('→ 0.40');
  await expect(rows.first().locator('[data-upgrade]')).toBeDisabled(); // 360 > 300 gold

  await panel.locator('.ws-card[data-iid="SLING_TOWER"]').click();
  await expect(panel.locator('[data-upgrade="range"]')).toBeEnabled();
  await expect(panel.locator('[data-upgrade="range"]')).toContainText('50');

  await panel.locator('[data-tab="critters"]').click();
  await expect(panel.locator('.ws-card')).toHaveCount(1);
  await expect(panel.locator('.ws-stat').nth(1)).toContainText('—'); // no base armour
  expect(errors).toEqual([]);
});
