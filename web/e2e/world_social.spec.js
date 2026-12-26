/**
 * Messages (battle reports) and diplomacy. The server answers are faked: reports and
 * alliances need other players; the texts follow network/handlers/battle_task.py.
 */

import { test, expect, ensureTestUser } from './fixtures.js';
import { tokenFor, openWithToken, expectWorldReady, mockSummary } from './world_helpers.js';

test.beforeAll(async ({ request }) => {
  await ensureTestUser(request);
});

test('messages — reports are marked read, open, filter and link to the replay', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const report = (id, body, read = true) => ({ id, body, read, sent_at: new Date(Date.now() - id * 60_000).toISOString() });
  const reports = [
    report(1, '🛡 You Won!\n⚔ Attacker(s): AI\n▶ Replay: #replay/20261224_101112_77', false),
    report(2, '⚔ You Lost!\n🛡 Defender: Rival Empire'),
    report(3, '🕵 Spy report\n🛡 Defender: Rival Empire'),
  ];
  const read = [];
  await page.route('**/api/messages', (route) => route.fulfill({ json: { battle_reports: reports } }));
  await page.route('**/api/messages/*/read', (route) => {
    const id = Number(route.request().url().match(/messages\/(\d+)\/read/)[1]);
    read.push(id);
    reports.find((r) => r.id === id).read = true;
    return route.fulfill({ json: { success: true } });
  });
  await mockSummary(page, (body) => ({ effects: { ...(body.effects || {}), enable_messages: 1 }, unread_messages: 1 }));
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);

  await page.locator('#hud-bar [data-action="messages"]').click();
  const panel = page.locator('[data-overlay="messages"]');
  const rows = panel.locator('.msg-report:visible');
  await expect(rows).toHaveCount(3);
  await expect.poll(() => read).toEqual([1]); // only the unread one

  await rows.first().locator('.msg-report__head').click();
  await expect(rows.first().locator('.msg-replay-link')).toHaveAttribute('href', '#replay=20261224_101112_77');

  await panel.locator('[data-group="opponent"] [data-value="player"]').click();
  await expect(rows).toHaveCount(2);
  await panel.locator('[data-group="outcome"] [data-value="defeat"]').click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Rival Empire');
  await panel.locator('[data-group="outcome"] [data-value="victory"]').click();
  await expect(panel.locator('[data-no-match]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('diplomacy — request, withdraw and decline an alliance; the server error is shown', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const empire = (uid, name, status) => ({ uid, name, username: name.toLowerCase(), era: 1, culture: 100, alliance_status: status });
  const rival = empire(4242, 'Rival', 'none');
  const suitor = empire(4243, 'Suitor', 'pending_received');
  const ally = empire(4244, 'Ally', 'allied');
  await page.route('**/api/empires', (route) => route.fulfill({ json: { empires: [rival, suitor, ally] } }));
  const sent = [];
  let reject = null;
  await page.route(/\/api\/diplomacy\/alliance(\/decline)?$/, async (route) => {
    const { target_uid: uid } = route.request().postDataJSON();
    const declined = route.request().url().endsWith('/decline');
    sent.push([declined ? 'decline' : 'toggle', uid]);
    if (reject) {
      const error = reject;
      reject = null;
      return route.fulfill({ json: { success: false, error } });
    }
    if (declined) suitor.alliance_status = 'none';
    else rival.alliance_status = rival.alliance_status === 'none' ? 'pending_sent' : 'none';
    return route.fulfill({ json: { success: true } });
  });
  await mockSummary(page, () => ({ alliances_enabled: true, alliance_culture_cost: 0.1 }));
  await openWithToken(page, await tokenFor(request));
  await expectWorldReady(page);
  await page.locator('#hud-bar [data-action="rankings"]').click();
  const details = page.locator('[data-overlay="empire-details"]');
  const open = (uid) => page.locator(`[data-overlay="rankings"] [data-empire="${uid}"]`).click();
  const diplomacy = details.locator('[data-action="diplomacy"]');
  const confirm = (label) => details.getByRole('button', { name: label }).click();

  await open(rival.uid);
  await diplomacy.click();
  await expect(details).toContainText('you each pay 10% of your own culture');
  reject = 'Alliance limit reached';
  await confirm('Send request');
  await expect(details.locator('.ed-status')).toHaveText('Alliance limit reached');
  await diplomacy.click();
  await confirm('Send request');
  await expect(details.locator('.ed-note')).toContainText('Once the alliance forms');
  await diplomacy.click();
  await confirm('Withdraw request');
  await expect(details.locator('.ed-note')).toHaveCount(0);
  await details.locator('.overlay__close').click();

  // Already allied: the request of a third empire can only be declined
  await open(suitor.uid);
  await diplomacy.click();
  await expect(details).toContainText('You are already allied with Ally');
  await confirm('Decline request');
  await expect(diplomacy).toBeVisible();
  expect(sent).toEqual([['toggle', 4242], ['toggle', 4242], ['toggle', 4242], ['decline', 4243]]);
  expect(errors).toEqual([]);
});
