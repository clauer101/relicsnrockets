/**
 * Resume of the 3D app (js/world/resume.js): coming back to a hidden page never
 * reloads it, and a reload happens only when the WebGL context stays lost.
 */

import { test, expect, ensureTestUser } from './fixtures.js';
import { tokenFor, openWithToken } from './world_helpers.js';

const LONG_AWAY_MS = 120_000;

test.beforeAll(async ({ request }) => {
  await ensureTestUser(request);
});

async function openWorld(page, request) {
  await openWithToken(page, await tokenFor(request));
  await waitReady(page);
  // A reload would drop this marker
  await page.evaluate(() => { window.__marker = true; });
}

async function waitReady(page) {
  await page.waitForFunction(() => window.__world?.ready === true, null, { timeout: 20000 });
}

const survived = (page) => page.evaluate(() => window.__marker === true);
const cameraTarget = (page) => page.evaluate(() => window.__world.world.controls.target.toArray().map((v) => v.toFixed(3)));

async function setVisibility(page, value) {
  await page.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  }, value);
}

/** Hide the page, let LONG_AWAY_MS pass on its clock, show it again. */
async function leaveAndReturn(page) {
  await setVisibility(page, 'hidden');
  await page.evaluate((ms) => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + ms;
  }, LONG_AWAY_MS);
  await setVisibility(page, 'visible');
}

async function loseContext(page) {
  await page.evaluate(() => {
    window.__lose = window.__world.world.renderer.getContext().getExtension('WEBGL_lose_context');
    window.__lose.loseContext();
  });
}

test.describe('world resume', () => {
  test('coming back fetches the map again without a reload and keeps the camera', async ({ page, request }) => {
    await openWorld(page, request);
    await page.evaluate(() => {
      window.__world.world.userInteracted = true;
      window.__world.world.panBy(1, 0.5);
    });
    const before = await cameraTarget(page);

    const map = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/map');
    await leaveAndReturn(page);
    await map;
    await page.waitForTimeout(500);

    expect(await survived(page)).toBe(true);
    expect(await cameraTarget(page)).toEqual(before);
  });

  test('a battle that ended meanwhile is cleared', async ({ page, request }) => {
    await openWorld(page, request);
    // As if the page was hidden during a battle whose end it never heard of
    await page.evaluate(() => {
      const { battleCtl } = window.__world;
      battleCtl.attackId = 999999;
      battleCtl._setPhase('in_battle');
    });
    await leaveAndReturn(page);

    await expect.poll(() => page.evaluate(() => window.__world.battle.phase)).toBe('waiting');
    expect(await page.evaluate(() => [window.__world.battleCtl.attackId, window.__world.editor.inBattle]))
      .toEqual([null, false]);
    expect(await survived(page)).toBe(true);
  });

  test('a reload brings the camera back to where it was', async ({ page, request }) => {
    await openWorld(page, request);
    await page.evaluate(() => {
      window.__world.world.userInteracted = true; // as after a real pan
      window.__world.world.panBy(1, 0.5);
    });
    const before = await cameraTarget(page);

    await setVisibility(page, 'hidden');
    await page.reload();
    await waitReady(page);

    expect(await cameraTarget(page)).toEqual(before);
  });
});

// The browser drops the WebGL context mostly on phones: this one runs on both.
for (const [device, options] of [['desktop', {}], ['mobile', { hasTouch: true, isMobile: true }]]) {
  test.describe(`world resume — ${device}`, () => {
    test.use(options);

    test('a restored WebGL context renders again without a reload', async ({ page, request }) => {
      await openWorld(page, request);
      await loseContext(page);
      await page.waitForTimeout(500);
      const frame = () => page.evaluate(() => window.__world.world.renderer.info.render.frame);
      await page.evaluate(() => window.__lose.restoreContext());
      await expect.poll(frame).toBeGreaterThan(0);
      await page.waitForTimeout(6000); // past the restore timeout

      expect(await survived(page)).toBe(true);
      await expect(page.locator('#boot-status')).toBeHidden();
    });
  });
}

test.describe('world resume — context stays lost', () => {
  test('desktop offers a tap to reload', async ({ page, request }) => {
    await openWorld(page, request);
    await loseContext(page);

    const prompt = page.locator('#boot-status');
    await expect(prompt).toHaveText(/Tap to reload/, { timeout: 10000 });
    expect(await survived(page)).toBe(true);

    await prompt.click();
    await waitReady(page);
    expect(await survived(page)).toBe(false);
  });

  test.describe('mobile', () => {
    test.use({ hasTouch: true, isMobile: true });

    test('reloads by itself', async ({ page, request }) => {
      await openWorld(page, request);
      const loaded = page.waitForEvent('load', { timeout: 15000 });
      await loseContext(page);
      await loaded;
      await waitReady(page);

      expect(await survived(page)).toBe(false);
    });
  });
});
