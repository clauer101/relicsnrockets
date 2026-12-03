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

test('world HUD — ribbon shows the summary, rankings button toggles its panel', async ({ page, request }) => {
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

  const btn = page.locator('#hud-bar [data-action="rankings"]');
  await btn.click();
  await expect(page.locator('[data-overlay="rankings"] .rk-body')).toHaveCount(1);
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
  await btn.click();
  await expect(page.locator('[data-overlay="rankings"]')).toHaveCount(0);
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

test('world HUD — phone: overview starts as a strip in the top bar, a tap expands the tile, the chevron collapses it', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);

  const card = page.locator('#hud-left .hud-overview');
  const strip = page.locator('#hud-bar .hud-strip');
  await expect(card).toHaveAttribute('data-collapsed', 'true');
  await expect(card).toBeHidden();
  await expect(strip).toBeVisible();
  await expect(strip.locator('[data-chip="research"]')).toBeVisible();
  await expect(strip.locator('[data-chip="buildings"]')).toBeVisible();
  // The strip sits inside the bar: the bar grows by the strip, the tile does not overlap it
  const bar = await page.locator('#hud-bar').boundingBox();
  expect((await strip.boundingBox()).y + 36).toBeLessThanOrEqual(bar.y + bar.height);

  await strip.click();
  await expect(card).toHaveAttribute('data-collapsed', 'false');
  await expect(card).toBeVisible();
  await expect(strip).toBeHidden();
  const row = card.locator('[data-progress="research"]');
  await expect(row.locator('[data-f="name"]')).toBeVisible();
  expect((await card.boundingBox()).y).toBeGreaterThanOrEqual((await page.locator('#hud-bar').boundingBox()).height);

  // A tap on an activity cell opens its panel, and the overview folds up into the strip
  await row.click();
  await expect(page.locator('[data-overlay="research"]')).toBeVisible();
  await expect(card).toHaveAttribute('data-collapsed', 'true');
  await expect(strip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-overlay="research"]')).toHaveCount(0);

  // Expanding the overview again closes an open panel
  await page.locator('.dock__btn:has-text("Research")').click();
  await expect(page.locator('[data-overlay="research"]')).toBeVisible();
  await strip.click();
  await expect(card).toHaveAttribute('data-collapsed', 'false');
  await expect(page.locator('[data-overlay="research"]')).toHaveCount(0);
  await card.locator('> .hud-card__head .hud-card__toggle').click();
  await expect(card).toHaveAttribute('data-collapsed', 'true');
  await expect(strip).toBeVisible();
});

test('world HUD — phone: attack section only while attacked, count + next arrival on the strip, one bar per army expanded', async ({ page, request }) => {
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
    status.setAttacks([spy]);
    window.__incoming = [siege, travel];
  }, [
    attack(1, 'Iron Horde', 0, 'in_siege', { siege_remaining_seconds: 60, total_siege_seconds: 120 }),
    attack(2, 'Far Raiders', me.uid, 'traveling', { eta_seconds: 600, total_eta_seconds: 900 }),
    attack(3, 'Scout', 0, 'traveling', { is_spy: true, eta_seconds: 30, total_eta_seconds: 60 }),
  ]);

  const overview = page.locator('#hud-left .hud-overview');
  const card = page.locator('#hud-left .battle-status');
  await expect(card).toBeHidden(); // only a spy on the way: not an attack

  await page.evaluate(() => window.__world.status.setAttacks(window.__incoming));
  await expect(overview).toHaveAttribute('data-collapsed', 'true');
  await expect(card).toBeHidden(); // collapsed: the strip in the top bar speaks for it
  const strip = page.locator('#hud-bar .hud-strip');
  await expect(strip.locator('[data-f="alert-n"]')).toHaveText('2');
  await expect(strip.locator('[data-f="alert-next"]')).toHaveText(/^next (\d+s|1m 0s)$/); // the siege has 60 s left

  await strip.click();
  await expect(card).toBeVisible();
  await expect(overview).toHaveAttribute('data-collapsed', 'false');
  await expect(card.locator('.battle-status__phase')).toHaveText('Under attack');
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
  await expect(armies.nth(0).locator('[data-f="army-time"]')).toHaveText(/^(9m \d+s|10m 0s)$/);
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
  await expect(armies.nth(1).locator('[data-f="army-time"]')).toHaveText(/^(\d+s|1m 0s)$/);
  await expect(armies.nth(0).locator('[data-action="fight-army"]')).toHaveCount(0);
  // A summary refresh with the same armies must not rebuild the entries (the bars would restart from 0)
  await page.evaluate(() => { document.querySelector('.battle-status__army').dataset.keep = '1'; });
  await page.evaluate(() => {
    // setAttacks (summary refresh) and show() (every battle status message from the server)
    const { status } = window.__world;
    status.setAttacks(window.__incoming);
    status.show({ ...status.s });
    status.show({ ...status.s, phase: 'in_siege' });
  });
  await page.waitForTimeout(300); // let the empire-name reload settle
  await expect(armies.nth(0)).toHaveAttribute('data-keep', '1');
  await expect(waves(0)).toBeVisible(); // stays open across refreshes
  await expect(armies.nth(0).locator('.battle-status__army-bar')).toBeVisible();
  await expect(armies.nth(1).locator('.battle-status__army-bar')).toBeVisible();
  // 600 of 900 s left: a third of the way; 60 of 120 s: half
  const width = (i) => armies.nth(i).locator('[data-f="army-bar"]').evaluate((el) => parseFloat(el.style.width));
  // (the bars advance with the wall clock: allow a slow runner some seconds)
  expect(await width(0)).toBeGreaterThanOrEqual(33);
  expect(await width(0)).toBeLessThan(60);
  expect(await width(1)).toBeGreaterThanOrEqual(50);
  expect(await width(1)).toBeLessThan(100);

  await chevron(0).click();
  await expect(waves(0)).toBeHidden();

  // Open the army in siege: now its button shows and ends exactly that siege
  await chevron(1).click();
  await expect(armies.nth(1).locator('[data-action="fight-army"]')).toBeVisible();
  await page.evaluate(() => { window.__world.battleCtl.fightNow = (id) => { window.__fought = id; }; });
  await armies.nth(1).locator('[data-action="fight-army"]').click();
  expect(await page.evaluate(() => window.__fought)).toBe(1);
  // Fight now folds the card up at once
  await expect(overview).toHaveAttribute('data-collapsed', 'true');
  await strip.click();
  await expect(overview).toHaveAttribute('data-collapsed', 'false');
  await overview.locator('> .hud-card__head .hud-card__toggle').click();
  await expect(overview).toHaveAttribute('data-collapsed', 'true');

  // Attack over: the card disappears again
  await page.evaluate(() => window.__world.status.setAttacks([]));
  await expect(card).toBeHidden();
});

test('world HUD — phone: own attacks are listed with the incoming armies and keep the card visible', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  const attack = (id, name, extra) => ({
    attack_id: id, army_name: name, attacker_uid: 0, defender_uid: 0, phase: 'traveling', is_spy: false,
    wave_count: 3, first_wave: { iid: 'SWORDMAN', critter_name: 'Swordman', critter_count: 5 },
    eta_seconds: 600, total_eta_seconds: 900, siege_remaining_seconds: 0, total_siege_seconds: 0, ...extra,
  });
  await page.evaluate(() => { window.__world.battleCtl.onSummary = () => {}; }); // no refresh over the test data
  const overview = page.locator('#hud-left .hud-overview');
  const card = page.locator('#hud-left .battle-status');
  await expect(card).toBeHidden();

  // Only an own attack: the card shows, neutral instead of alert, the army named with its target
  await page.evaluate((own) => window.__world.status.setAttacks([], [own]), attack(10, 'Vanguard', { defender_uid: 0 }));
  await expect(page.locator('#hud-bar .hud-strip [data-f="own"]')).toBeVisible();
  await page.locator('#hud-bar .hud-strip').click();
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('data-mode', 'outgoing');
  await expect(card.locator('.battle-status__phase')).toHaveText('Your attacks');
  const entries = card.locator('.battle-status__army');
  await expect(entries).toHaveCount(1);
  await expect(entries.first()).toHaveAttribute('data-dir', 'out');
  await expect(entries.first()).toContainText('Vanguard → AI');
  await expect(entries.first().locator('[data-f="army-time"]')).toHaveText(/^(9m \d+s|10m 0s)$/); // counting down from 10 min

  // Incoming army and own attacks together: one list, incoming first; alert mode again
  await page.evaluate(([inc, own, ownSiege]) => window.__world.status.setAttacks([inc], [own, ownSiege]), [
    attack(1, 'Iron Horde', { phase: 'in_siege', siege_remaining_seconds: 60, total_siege_seconds: 120 }),
    attack(10, 'Vanguard', {}),
    attack(11, 'Raiders', { phase: 'in_siege', defender_uid: 0, siege_remaining_seconds: 30, total_siege_seconds: 120 }),
  ]);
  await expect(card).toHaveAttribute('data-mode', 'incoming');
  await expect(entries).toHaveCount(3);
  await expect(entries.nth(0)).toHaveAttribute('data-dir', 'in');
  await expect(entries.nth(1)).toHaveAttribute('data-dir', 'out');
  await expect(entries.nth(2)).toHaveAttribute('data-dir', 'out');
  await expect(card.locator('[data-f="count"]')).toHaveText('1 incoming army · 2 outgoing');
  await expect(card.locator('.battle-status__phase')).toHaveText('Under attack'); // the incoming army names the card
  await expect(card.locator('[data-row="defender"]')).toBeHidden(); // no battle: no empty "Defender" line
  // "Fight now" only ends a siege of our own empire — never one of our own attacks
  await expect(card.locator('[data-action="fight-army"]')).toHaveCount(1);
  await expect(entries.nth(0).locator('[data-action="fight-army"]')).toHaveCount(1);
  await expect(entries.nth(2).locator('[data-action="fight-army"]')).toHaveCount(0);
  // The bar of an own attack is its own color, not the alarm red
  const fill = (i) => entries.nth(i).locator('[data-f="army-bar"]').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await fill(1)).not.toBe(await fill(0));

  // Own attacks over: card gone again (nobody attacks us, no battle)
  await page.evaluate(() => window.__world.status.setAttacks([], []));
  await expect(card).toBeHidden();
});

test('world HUD — desktop: own attacks alone do not show the battle card', async ({ page, request }) => {
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  await page.evaluate(() => {
    window.__world.battleCtl.onSummary = () => {};
    window.__world.status.setAttacks([], [{
      attack_id: 10, army_name: 'Vanguard', attacker_uid: 0, defender_uid: 0, phase: 'traveling', is_spy: false,
      eta_seconds: 600, total_eta_seconds: 900, siege_remaining_seconds: 0, total_siege_seconds: 0,
    }]);
  });
  await expect(page.locator('#hud-left .battle-status')).toBeHidden(); // unchanged: the card is for a battle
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

test('world HUD — all dock panels have the same size (680 px wide, the full slot high)', async ({ page, request }) => {
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  const sizes = [];
  for (const id of ['buildings', 'research', 'army', 'workshop', 'empire']) {
    if (id === 'empire') await page.locator('#hud-bar .hud-bar__crest').click();
    else await page.locator(`#hud-dock [data-dock="${id}"]`).click();
    const panel = page.locator(`[data-overlay="${id}"]`);
    await expect(panel).toHaveClass(/overlay--dock/);
    const box = await panel.boundingBox();
    sizes.push(`${Math.round(box.width)}x${Math.round(box.height)}`);
  }
  expect(new Set(sizes).size).toBe(1);
  expect(sizes[0].startsWith('680x')).toBe(true);
});

test('world workshop — two columns with era separators, detail view with back arrow, upgrade', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const stat = (s, label, level, value, next, unit = '') =>
    ({ stat: s, label, unit, level, maxed: false, value, next_value: next });
  const item = (iid, name, kind, era, level, price, can, stats) => ({
    iid, name, kind, era_index: era, sprite: '', animation: '', upgrade_level: level, price, can_afford: can, stats,
  });
  let slingLevel = 0;
  await page.route('**/api/empire/workshop', (route) => route.fulfill({
    json: {
      unlocked: true, max_level: 20, gold: 300,
      structures: [
        item('ICE_TOWER', 'Ice Tower', 'structure', 2, 3, 360, false,
          [stat('damage', 'Damage', 2, 12, 13), stat('effect_value', 'Slow Effect', 1, 0.45, 0.4)]),
        item('SLING_TOWER', 'Sling Tower', 'structure', 0, slingLevel, 50, true,
          [stat('damage', 'Damage', slingLevel, 2, 2.1), stat('range', 'Range', 0, 2, 2.1, 'hex')]),
      ],
      critters: [
        item('OGRE', 'Ogre', 'critter', 2, 0, 90, true, [stat('health', 'Health', 0, 50, 52.5)]),
        item('GOBLIN', 'Goblin', 'critter', 0, 0, 40, true,
          [stat('health', 'Health', 0, 10, 10.5), stat('armour', 'Armour', 0, null, null)]),
      ],
    },
  }));
  await page.route('**/api/item/buy-upgrade', async (route) => {
    slingLevel += 1;
    await route.fulfill({ json: { success: true, gold: 250, item_upgrades: {} } });
  });

  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  await page.locator('#hud-dock [data-dock="workshop"]').click();
  const panel = page.locator('[data-overlay="workshop"]');

  // Overview: no tabs, two columns, one separator per era (newest first), aligned across columns
  await expect(panel.locator('[role="tab"]')).toHaveCount(0);
  await expect(panel.locator('.ws-colhead')).toHaveText([/Towers\s*2/, /Critters\s*2/]);
  await expect(panel.locator('.ws-era')).toHaveCount(2);
  await expect(panel.locator('.ws-era').first()).toContainText('Bronze Age');
  await expect(panel.locator('.ws-era').nth(1)).toContainText('Stone Age');
  await expect(panel.locator('.ws-card')).toHaveCount(4);
  const ice = await panel.locator('.ws-card[data-iid="ICE_TOWER"]').boundingBox();
  const ogre = await panel.locator('.ws-card[data-iid="OGRE"]').boundingBox();
  expect(Math.abs(ice.y - ogre.y)).toBeLessThan(2); // same era = same row
  expect(ogre.x).toBeGreaterThan(ice.x + ice.width); // critters sit in the right column

  // A tile opens the detail view: values exactly as the server sent them
  await panel.locator('.ws-card[data-iid="ICE_TOWER"]').click();
  await expect(panel.locator('.ws-card')).toHaveCount(0);
  await expect(panel.locator('.ws-detail__name')).toHaveText('Ice Tower');
  const rows = panel.locator('.ws-stat');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('Slow Effect');
  await expect(rows.nth(1)).toContainText('0.45');
  await expect(rows.nth(1)).toContainText('→ 0.40');
  await expect(rows.first().locator('[data-upgrade]')).toBeDisabled(); // 360 > 300 gold

  // The back arrow returns to the tile selection
  await panel.locator('[data-action="back"]').click();
  await expect(panel.locator('.ws-card')).toHaveCount(4);

  // Upgrade a stat from the detail view; the view stays and shows the new level
  await panel.locator('.ws-card[data-iid="SLING_TOWER"]').click();
  await expect(panel.locator('[data-upgrade="range"]')).toBeEnabled();
  await expect(panel.locator('[data-upgrade="range"]')).toContainText('50');
  await panel.locator('[data-upgrade="damage"]').click();
  await expect(panel.locator('.ws-detail')).toContainText('1 upgrade');
  await expect(panel.locator('.ws-detail__name')).toHaveText('Sling Tower');

  await panel.locator('[data-action="back"]').click();
  await expect(panel.locator('.ws-card[data-iid="SLING_TOWER"] .ws-card__lvl')).toHaveText('⬆1');
  await panel.locator('.ws-card[data-iid="GOBLIN"]').click();
  await expect(panel.locator('.ws-stat').nth(1)).toContainText('—'); // no base armour
  expect(errors).toEqual([]);
});

test('world workshop — opens without a loading state or a size change', async ({ page, request }) => {
  const row = (iid, kind, era) => ({
    iid, name: iid, kind, era_index: era, sprite: '', animation: '', upgrade_level: 0, price: 10, can_afford: true,
    stats: [{ stat: 'damage', label: 'Damage', unit: '', level: 0, maxed: false, value: 2, next_value: 2.1 }],
  });
  let requests = 0;
  await page.route('**/api/empire/workshop', async (route) => {
    requests += 1;
    await new Promise((r) => setTimeout(r, 150)); // a slow server must not show up as a flicker
    await route.fulfill({ json: { unlocked: true, max_level: 20, gold: 300,
      structures: [row('A', 'structure', 2), row('B', 'structure', 0)], critters: [row('C', 'critter', 1)] } });
  });
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  await expect.poll(() => requests).toBeGreaterThan(0); // prefetched at boot
  await page.waitForTimeout(400); // … and answered

  // Record every state the panel passes through while it opens
  const trace = await page.evaluate(async () => {
    const seen = [];
    const root = document.getElementById('overlay-root');
    const snap = () => {
      const el = root.querySelector('[data-overlay="workshop"]');
      if (el) seen.push({ h: Math.round(el.getBoundingClientRect().height), loading: /Loading/.test(el.textContent) });
    };
    const mo = new MutationObserver(snap);
    mo.observe(root, { childList: true, subtree: true, characterData: true });
    document.querySelector('#hud-dock [data-dock="workshop"]').click();
    snap();
    await new Promise((r) => setTimeout(r, 600)); // the background refresh answers meanwhile
    mo.disconnect();
    return seen;
  });
  expect(trace.length).toBeGreaterThan(0);
  expect(trace.some((s) => s.loading)).toBe(false);
  expect(new Set(trace.map((s) => s.h)).size).toBe(1);
  await expect(page.locator('[data-overlay="workshop"] .ws-card')).toHaveCount(3);
  expect(requests).toBeGreaterThan(1); // opening still refreshes in the background
});

// ── Empire panel (era · ruler · citizens) ──────────────────────

/** Patch fields of the empire summary (the fresh test empire has no ruler, citizens, rally …). */
async function mockSummary(page, patch) {
  await page.route('**/api/empire/summary', async (route) => {
    const resp = await route.fetch();
    const body = await resp.json();
    await route.fulfill({ response: resp, json: { ...body, ...patch(body) } });
  });
}

test('world HUD — the era crest and the empire name open the empire panel and toggle it closed', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);

  const crest = page.locator('#hud-bar .hud-bar__crest');
  const name = page.locator('#hud-bar .hud-bar__empire');
  const panel = page.locator('[data-overlay="empire"]');
  await crest.click();
  await expect(panel).toBeVisible();
  await expect(panel).toHaveClass(/overlay--dock/);
  await expect(panel.locator('.overlay__title')).toHaveText(TEST_EMPIRE);
  await expect(crest).toHaveAttribute('aria-pressed', 'true');
  await expect(name).toHaveAttribute('aria-pressed', 'true');
  expect(Math.round((await panel.boundingBox()).width)).toBe(680);

  await name.click();
  await expect(panel).toHaveCount(0);
  await name.click();
  await expect(panel).toBeVisible();
  // One panel slot: opening another panel replaces it
  await page.locator('#hud-dock [data-dock="army"]').click();
  await expect(panel).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('world empire — tab order is Citizens, Ruler, Era; without a ruler the Tribal Council is named', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Rulers are locked and none is chosen; the catalog names the unlocking building
  await mockSummary(page, (body) => ({
    effects: { ...(body.effects || {}), ruler_unlock: 0 },
    ruler: { name: '', type: '', xp: 0, level: 1 },
  }));
  await page.route('**/api/empire/items', async (route) => {
    const resp = await route.fetch();
    const body = await resp.json();
    await route.fulfill({
      response: resp,
      json: { ...body, buildings: { ...body.buildings, TRIBAL_COUNCIL: { name: 'Tribal Council', effects: { ruler_unlock: 1 } } } },
    });
  });
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  await page.locator('#hud-bar .hud-bar__crest').click();
  const panel = page.locator('[data-overlay="empire"]');

  await expect(panel.locator('[role="tab"]')).toHaveText(['Citizens', 'Ruler', 'Era']);
  await expect(panel.locator('[role="tab"][aria-selected="true"]')).toHaveText('Citizens'); // first tab is the default

  await panel.locator('[data-tab="ruler"]').click();
  await expect(panel.locator('.panel-locked')).toContainText('Build the Tribal Council first');
  await expect(panel.locator('[data-action="pick"]')).toHaveCount(0);
  // The hint leads to the Buildings panel (one slot: it replaces the empire panel)
  await panel.locator('[data-action="open-source"]').click();
  await expect(page.locator('[data-overlay="buildings"]')).toBeVisible();
  await expect(panel).toHaveCount(0);

  // Reopened, the empire panel remembers the Ruler tab
  await page.locator('#hud-bar .hud-bar__empire').click();
  await expect(page.locator('[data-overlay="empire"] [role="tab"][aria-selected="true"]')).toHaveText('Ruler');
  expect(errors).toEqual([]);
});

test('world empire — era tab shows the effects of the era and an active end rally', async ({ page, request }) => {
  await mockSummary(page, () => ({
    end_rally: { active: true, effects: { gold_modifier: 0.5 }, seconds_remaining: 5400 },
  }));
  await page.route('**/api/era-map', async (route) => {
    const resp = await route.fetch();
    const body = await resp.json();
    await route.fulfill({ response: resp, json: { ...body, season_number: 7, season_title: 'Test Season', era_effects: { ...body.era_effects, stone: { gold_modifier: 0.1 } } } });
  });
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  await page.locator('#hud-bar .hud-bar__crest').click();
  const panel = page.locator('[data-overlay="empire"]');
  await panel.locator('[data-tab="era"]').click();
  await expect(panel.locator('.era-hero__name')).toContainText('Stone Age');
  await expect(panel.locator('.era-hero')).toContainText('Season 7 · Test Season');
  await expect(panel.locator('.emp-effects').first().locator('li')).toHaveCount(1);
  await expect(panel.locator('.era-rally')).toContainText('End Rally active');
  await expect(panel.locator('.era-rally')).toContainText('1h 30m');
});

test('world empire — ruler tab: server skill-up state, spending a point, locked change', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let learned = 0;
  const ruler = () => ({
    name: 'Maja', type: 'MAJA', xp: 2340, level: 5, next_level_xp: 500, level_xp_start: 2000, xp_target: 2500, level_progress: 0.68,
    q: learned, w: 0, e: 0, r: 0, max_level: 18, at_max_level: false, free_points: 5 - learned, can_change: true,
    aura_choice: '', aura_effects: { gold_modifier: 0.1, culture_modifier: 0.2 },
    combat_stats: { health: 280.5, armour: 4.2, speed: 1.05, damage: 18.7 },
    skill_up: {
      q: { can: learned < 5, muted: false, hint: '', max_level: 5 }, w: { can: true, muted: false, hint: '', max_level: 5 },
      e: { can: true, muted: false, hint: '', max_level: 5 }, r: { can: false, muted: true, hint: 'Requires ruler level 6', max_level: 3 },
    },
  });
  await mockSummary(page, (body) => ({ effects: { ...(body.effects || {}), ruler_unlock: 1 }, ruler: ruler() }));
  await page.route('**/api/empire/items', async (route) => {
    const resp = await route.fetch();
    const body = await resp.json();
    await route.fulfill({
      response: resp,
      json: { ...body, rulers: { MAJA: {
        name: 'Maja', splash: '', description: 'A queen.',
        critter: { health_min: 100, health_max: 900, armour_min: 1, armour_max: 5, speed_min: 1, speed_max: 2, damage_min: 3, damage_max: 30 },
        skills: { q: { name: 'Greed', description: 'More gold.', levels: [{ gold_modifier: 0.05 }, { gold_modifier: 0.1 }] },
          r: { name: 'Rush', levels: [{ gold_modifier: 0.2 }] } },
      } } },
    });
  });
  let skillUps = 0;
  await page.route('**/api/empire/ruler/skill-up', async (route) => {
    skillUps += 1;
    learned += 1;
    await route.fulfill({ json: { success: true } });
  });

  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  await page.locator('#hud-bar .hud-bar__empire').click();
  const panel = page.locator('[data-overlay="empire"]');
  await panel.locator('[data-tab="ruler"]').click();
  await expect(panel.locator('.ruler-hero__title')).toContainText('Maja');
  await expect(panel.locator('.ruler-hero__xp')).toContainText('2340 XP');
  await expect(panel.locator('.emp-points')).toHaveText('5 skill points to spend');
  await expect(panel.locator('.ruler-aura')).toContainText('Aura');

  // Server decides: q can be raised, r is locked with its hint
  const skills = panel.locator('.ruler-skill');
  await expect(skills.first().locator('[data-skill="q"]')).toBeEnabled();
  await expect(skills.first()).toContainText('not learned');
  await expect(skills.nth(3).locator('[data-skill="r"]')).toBeDisabled();
  await expect(skills.nth(3)).toContainText('Requires ruler level 6');

  await skills.first().locator('[data-skill="q"]').click();
  await expect(skills.first()).not.toContainText('not learned');
  expect(skillUps).toBe(1);
  await expect(panel.locator('.emp-points')).toHaveText('4 skill points to spend');

  // Change ruler: the picker warns, and Cancel changes nothing
  await panel.locator('[data-action="change"]').click();
  const picker = page.locator('[data-overlay="ruler-picker"]');
  await expect(picker.locator('.ruler-warning')).toContainText('permanently resets');
  await expect(picker.locator('.ruler-card')).toHaveCount(1);
  await picker.locator('[data-action="cancel"]').click();
  await expect(picker).toHaveCount(0);
  await panel.locator('[data-action="codex"]').click();
  await expect(page.locator('[data-overlay="ruler-codex"] .codex-table').first()).toContainText('Lv 2');
  expect(errors).toEqual([]);
});

test('world empire — citizens tab: slider by keyboard sends the distribution, grow button', async ({ page, request }) => {
  await mockSummary(page, (body) => ({
    citizens: { merchant: 2, scientist: 1, artist: 0 }, citizen_price: 100,
    resources: { ...body.resources, culture: 300 },
  }));
  const sent = [];
  await page.route('**/api/empire/citizen', async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ json: { success: true } });
  });
  let grown = 0;
  await page.route('**/api/empire/citizen/upgrade', async (route) => {
    grown += 1;
    await route.fulfill({ json: { success: true } });
  });
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  await page.locator('#hud-bar .hud-bar__crest').click();
  const panel = page.locator('[data-overlay="empire"]');
  await panel.locator('[data-tab="citizens"]').click();

  await expect(panel.locator('[data-count="merchant"]')).toHaveText('2');
  await expect(panel.locator('[data-count="scientist"]')).toHaveText('1');
  const handle = panel.locator('.csl-h1');
  await handle.focus();
  await page.keyboard.press('ArrowRight'); // merchant/scientist boundary 2 → 3
  await expect(panel.locator('[data-count="merchant"]')).toHaveText('3');
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({ merchant: 3, scientist: 0, artist: 0 });

  await expect(panel.locator('.citizen-next')).toContainText('100');
  await panel.locator('[data-action="grow"]').click();
  await expect(panel.locator('.overlay-msg')).toHaveText('✓ Citizen acquired!');
  expect(grown).toBe(1);
});

test('world rankings — trophies tab: grid, detail view and navigation', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/empire/trophies', (route) => route.fulfill({
    json: { trophies: [
      { iid: 'T1', name: 'Defender', description: 'Hold the line.', image: '', earned: true, earned_at: 1700000000,
        effects: { gold_modifier: 0.05 }, condition: { type: 'defense_won', threshold: 3 }, progress_current: 3, progress_target: 3 },
      { iid: 'T2', name: 'Raider', description: 'Win attacks.', image: '', earned: false, effects: {},
        condition: { type: 'attacks_won', threshold: 10 }, progress_current: 4, progress_target: 10 },
    ] },
  }));
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  await page.locator('#hud-bar [data-action="rankings"]').click();
  const panel = page.locator('[data-overlay="rankings"]');
  await panel.locator('[data-tab="trophies"]').click();
  await expect(panel.locator('.trophy-tile')).toHaveCount(2);
  await expect(panel.locator('.emp-sub')).toContainText('1 / 2 earned');
  await expect(panel.locator('.trophy-tile.is-locked')).toHaveCount(1);

  await panel.locator('.trophy-tile').first().click();
  await expect(panel.locator('.trophy-detail__name')).toHaveText('Defender');
  await expect(panel.locator('.trophy-earned')).toContainText('Earned');
  await expect(panel.locator('.trophy-bonus')).toHaveCount(1);
  await panel.locator('[data-action="next"]').click();
  await expect(panel.locator('.trophy-detail__name')).toHaveText('Raider');
  await expect(panel.locator('.trophy-detail .bar')).toHaveAttribute('aria-valuenow', '40'); // 4 / 10
  await page.keyboard.press('ArrowRight'); // wraps around
  await expect(panel.locator('.trophy-detail__name')).toHaveText('Defender');
  await panel.locator('[data-action="back"]').click();
  await expect(panel.locator('.trophy-tile')).toHaveCount(2);
  expect(errors).toEqual([]);
});
