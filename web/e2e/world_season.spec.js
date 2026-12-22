/**
 * Season end in the 3D app (dev only): the notice strip under the ribbon in its three
 * phases and the Rankings › Season tab. The summary is faked; only what the page does
 * with it matters. Texts: lib/season_notice.js, results: lib/season_results.js.
 */

import { test, expect, ensureTestUser } from './fixtures.js';
import { tokenFor, openWithToken, expectWorldReady, mockSummary } from './world_helpers.js';

test.beforeAll(async ({ request }) => {
  await ensureTestUser(request);
});

const utc = (offsetMs) => new Date(Date.now() + offsetMs).toISOString().replace('Z', '');

const rally = (extra = {}) => ({
  active: true, activated_at: utc(-60_000), seconds_remaining: 5 * 3600 - 600, effects: {},
  triggered_by_uid: 4242, triggered_by_name: 'Wonder Builder', end_criterion_name: 'World Wonder',
  culture_leader_names: ['Top Empire'], ...extra,
});

const RESULTS = {
  season_number: 7,
  season_title: 'Test Season',
  next_season_start: utc(6 * 86400_000),
  era_order: ['stone', 'bronze'],
  era_firsts: [{ era_key: 'stone', empire_name: 'Early Bird', uid: 1 }],
  longest_single_artifact_holds: [{ uid: 2, empire_name: 'Keeper', artifact_name: 'Golden Idol', held_secs: 7200 }],
  season_podium: [
    { members: [{ uid: 2, name: 'Keeper' }, { uid: 3, name: 'Partner' }], pooled_culture: 5000 },
    { members: [{ uid: 1, name: 'Early Bird' }], pooled_culture: 3000 },
  ],
  empires: [
    { uid: 1, name: 'Early Bird', culture: 3000, artifacts: 1, tower_gold: 100 },
    { uid: 2, name: 'Keeper', culture: 3500, artifacts: 4, tower_gold: 50 },
    { uid: 3, name: 'Partner', culture: 1500, artifacts: 2, tower_gold: 10 },
  ],
};

test('season — rally strip names the builder and the leader; the builder opens the army panel', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await mockSummary(page, () => ({ end_rally: rally() }));
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);

  const notice = page.locator('#season-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Wonder Builder has built World Wonder');
  await expect(notice).toContainText('Top Empire is leading, go get them!');
  await expect(notice).toContainText('season ends in 4h');
  // the overview column moves below the strip
  const noticeBottom = (await notice.boundingBox()).y + (await notice.boundingBox()).height;
  expect((await page.locator('#hud-left').boundingBox()).y).toBeGreaterThanOrEqual(noticeBottom);

  await notice.locator('[data-attack-uid="4242"]').click();
  await expect(page.locator('[data-overlay="army"]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('season — a frozen game shows no rally strip', async ({ page, request }) => {
  await mockSummary(page, () => ({ end_rally: rally(), game_frozen: true }));
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  await expect(page.locator('#season-notice')).toBeHidden();
});

test('season — winner strip links to the Season tab with the results', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await mockSummary(page, () => ({ end_rally: rally({ active: false, culture_leader_names: ['Keeper', 'Partner'] }) }));
  await page.route('**/api/season-results', (route) => route.fulfill({ json: RESULTS }));
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);

  const notice = page.locator('#season-notice');
  await expect(notice).toContainText('Keeper & Partner have won the season as a team');
  await notice.locator('[data-open="season"]').click();

  const panel = page.locator('[data-overlay="rankings"]');
  await expect(panel.locator('[data-tab="season"]')).toHaveClass(/is-active/);
  const results = panel.locator('.season-res');
  await expect(results.locator('.season-res__title')).toHaveText('Test Season');
  await expect(results.locator('.season-res__place--1')).toContainText('Keeper & Partner');
  await expect(results.locator('.season-res__place--1')).toContainText('(team)');
  const artifacts = results.locator('.season-res__award', { hasText: 'Most Artifacts Secured' });
  await expect(artifacts).toContainText('Keeper: 4');
  await expect(artifacts).toContainText('2nd: Partner (2)');
  await expect(results.locator('.season-res__award', { hasText: 'Longest Single Artifact Hold' })).toContainText('Golden Idol');
  await expect(results.locator('.rk-table')).toContainText('Stone Age');
  await expect(results).toContainText('The next season starts on');
  expect(errors).toEqual([]);
});

test('season — the Season tab exists only while the season is over', async ({ page, request }) => {
  await mockSummary(page, () => ({ end_rally: rally() }));
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  await page.locator('#hud-bar [data-action="rankings"]').click();
  await expect(page.locator('[data-overlay="rankings"] [data-tab="empires"]')).toBeVisible();
  await expect(page.locator('[data-overlay="rankings"] [data-tab="season"]')).toHaveCount(0);
});

test('season — lead time strip counts down to the next season', async ({ page, request }) => {
  await mockSummary(page, () => ({
    end_rally: { active: false, activated_at: null },
    game_frozen: true,
    season_number: 7,
    next_season_leadtime: utc(-1000),
    next_season_start: utc(2 * 3600_000 + 30_000),
    next_season_title: 'Fresh Start',
  }));
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);

  const notice = page.locator('#season-notice');
  await expect(notice).toContainText("Season 7 has ended — next season 'Fresh Start' starts in 2:00:");
  await expect(notice).not.toContainText('(view results)');
});
