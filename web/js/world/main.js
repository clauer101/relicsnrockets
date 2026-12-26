/**
 * Entry point of the 3D app (index.html, served at `/`). See tasks/3D_MAP_MIGRATION.md.
 *
 * Boot: REST base URL → auth (stored token, else the landing page) → summary/items →
 * HUD (ribbon, overview, dock, panels) → 3D scene (three.js is loaded only
 * after login) → dev tools.
 */

import { rest } from '../rest.js';
import { state } from '../state.js';
import { eventBus } from '../events.js';
import { OverlayManager } from './ui/overlay_manager.js';
import { HudBar } from './ui/hud_bar.js';
import { Dock } from './ui/dock.js';
import { SeasonNotice } from './ui/season_notice.js';
import { Overview } from './ui/overview.js';
import { registerQueuePanels } from './ui/overlays/queue_panels.js';
import { registerRankingsPanel } from './ui/overlays/rankings_panel.js';
import { registerEmpireDetailsOverlay } from './ui/overlays/empire_details.js';
import { registerMessagesPanel } from './ui/overlays/messages_panel.js';
import { startEmpireBadges } from './ui/empire_badges.js';
import { startViewportDebug } from './ui/viewport_debug.js';
import { startViewportFit } from './ui/viewport_fit.js';
import { startMapSync } from './map_sync.js';
import { startResume } from './resume.js';
import { registerSettingsPanel } from './ui/overlays/settings.js';
import { registerWorkshopPanel } from './ui/overlays/workshop_panel.js';
import { registerArmyPanel } from './ui/overlays/army_panel.js';
import { registerEmpirePanel } from './ui/overlays/empire_panel.js';

// Tells the fallback in index.html that the app code arrived; takes back its prompt if it was late
window.rnrBooted = true;
const bootStatus = document.getElementById('boot-status');
if (bootStatus?.classList.contains('boot-status--reload')) {
  bootStatus.classList.remove('boot-status--reload');
  bootStatus.onclick = null;
  bootStatus.textContent = 'Loading…';
}

startViewportFit(); // before anything renders, so the first layout already fits the visible area

const SUMMARY_REFRESH_MS = 10000; // also how fast a starting attack is noticed

const params = new URLSearchParams(window.location.search);
const restParam = params.get('rest');
rest.init(restParam || window.location.origin);

/** `#spectate=<uid>[&attack=<id>]` → watch another empire's battle. */
function spectateFromHash() {
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const uid = Number(hash.get('spectate'));
  if (!Number.isInteger(uid) || uid <= 0) return null;
  const attackId = Number(hash.get('attack'));
  return { uid, attackId: Number.isInteger(attackId) && attackId > 0 ? attackId : null };
}

/** `#replay=<key>` (or the older `#replay/<key>` of stored battle reports) → play back a recorded battle. */
function replayFromHash() {
  const match = /^#replay[=/]([A-Za-z0-9_-]+)(?:&|$)/.exec(window.location.hash);
  return match ? match[1] : null;
}

/** `percent` moves the bar under the text; without it the bar keeps its state. */
function setBootStatus(text, isError = false, percent = null) {
  if (percent !== null) document.getElementById('boot-progress').value = percent;
  const el = document.getElementById('boot-status');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('boot-status--error', isError);
  el.hidden = !text;
}

/** "Tap to reload" message for a page that cannot go on by itself; empty text hides it. */
function showReloadPrompt(text) {
  setBootStatus(text, true);
  const el = document.getElementById('boot-status');
  if (!el) return;
  el.classList.toggle('boot-status--reload', !!text);
  el.onclick = text ? () => window.location.reload() : null;
}

const LOADING_PILL_DELAY_MS = 400; // models from the browser cache are done before this: no flash
let loadingPillTimer = null;

/** Unobtrusive progress pill with a bar (model downloads); empty text hides it. */
function setLoadingStatus(text, percent = 0) {
  const el = document.getElementById('loading-status');
  if (!text) {
    clearTimeout(loadingPillTimer);
    loadingPillTimer = null;
    el.hidden = true;
    return;
  }
  let bar = el.querySelector('progress');
  if (!bar) {
    bar = Object.assign(document.createElement('progress'), { max: 100 });
    el.append(document.createElement('span'), bar);
  }
  el.firstChild.textContent = text;
  bar.value = percent;
  if (el.hidden && loadingPillTimer === null) {
    loadingPillTimer = setTimeout(() => { el.hidden = false; }, LOADING_PILL_DELAY_MS);
  }
}

async function ensureLoggedIn() {
  // A password-reset link shows its form even when a login is stored (the landing page drops that login)
  const resetLink = /^#reset-password\//.test(window.location.hash);
  if (!resetLink && await rest.tryAutoLogin()) return;
  setBootStatus('');
  const { showLandingPage } = await import('./signed_out.js');
  await showLandingPage(); // stays until sign-in reloads the page
}

/**
 * The item list only holds what the empire can start, so it goes stale whenever
 * something is finished: reload it as soon as a summary reports a new one.
 */
function refreshItemsOnUnlock(summary) {
  const unlockKey = (s) => [s.completed_buildings, s.completed_research, s.artifacts]
    .flatMap((list) => list || []).sort().join();
  let loaded = unlockKey(summary);
  eventBus.on('state:summary', async (fresh) => {
    const key = unlockKey(fresh);
    if (key === loaded) return;
    loaded = key;
    try {
      await rest.getItems();
    } catch (err) {
      loaded = null; // try again with the next summary
      console.warn('[world] item refresh failed:', err.message);
    }
  });
}

async function boot() {
  const overlays = new OverlayManager(document.getElementById('overlay-root'));

  await ensureLoggedIn();
  setBootStatus('Loading empire…', false, 25);
  const summary = state.summary ?? (await rest.getSummary());
  const items = await rest.getItems();
  refreshItemsOnUnlock(summary);

  registerQueuePanels(overlays);
  registerWorkshopPanel(overlays);
  registerRankingsPanel(overlays);
  registerEmpireDetailsOverlay(overlays);
  registerMessagesPanel(overlays);
  rest.getWorkshop().catch(() => {}); // prefetch: the panel opens with its data already in place
  registerArmyPanel(overlays);
  registerEmpirePanel(overlays);
  registerSettingsPanel(overlays, {
    onLogout: () => {
      rest.logout();
      window.location.reload();
    },
    onRenamed: () => window.location.reload(), // the empire name is shown in several HUD places
  });
  const hud = new HudBar(document.getElementById('hud-bar'), overlays);
  startEmpireBadges(summary);
  startViewportDebug();
  hud.update(summary);
  const seasonNotice = new SeasonNotice(overlays);
  seasonNotice.update(summary);
  eventBus.on('state:summary', (fresh) => seasonNotice.update(fresh));
  new Overview(document.getElementById('hud-left'), overlays);
  const dock = new Dock(document.getElementById('hud-dock'), overlays);
  dock.update(summary);

  setBootStatus('Loading 3D engine…', false, 50);
  const { startWorld } = await import('./world_app.js');
  setBootStatus('Loading map…', false, 75);
  // ?harness=<fixture> shows a map fixture instead of the own map — dev only
  const harness = summary.is_dev ? params.get('harness') : null;
  const replay = replayFromHash();
  // Replays and spectating load once per page: a change of #replay= or #spectate= (e.g. the "Observe" link) reloads the app.
  const spectate = replay ? null : spectateFromHash();
  const spectateKey = (s) => (s ? `${s.uid}:${s.attackId}` : '');
  window.addEventListener('hashchange', () => {
    if (replayFromHash() !== replay || spectateKey(spectateFromHash()) !== spectateKey(spectate)) window.location.reload();
  });
  const app = await startWorld({
    summary, items, overlays, harness, replay,
    spectate,
    onLoading: setLoadingStatus,
    onSummary: (s) => { hud.update(s); dock.update(s); },
  });
  if (!harness) app.battleCtl.onSummary(summary);

  const fetchSummary = async () => {
    const fresh = await rest.getSummary();
    hud.update(fresh);
    dock.update(fresh);
    return fresh;
  };
  setInterval(async () => {
    try {
      const fresh = await fetchSummary();
      if (!harness) app.battleCtl.onSummary(fresh);
    } catch (err) {
      console.warn('[world] summary refresh failed:', err.message);
    }
  }, SUMMARY_REFRESH_MS);
  if (!harness && !replay && !spectate) startMapSync({ app, summary });
  startResume({
    app,
    refreshSummary: fetchSummary,
    notice: showReloadPrompt,
    ownMap: !harness && !replay && !spectate,
  });

  if (summary.is_dev) {
    const [{ DebugOverlay }, { CoordLabels }, { createStress }] = await Promise.all([
      import('./dev/debug_overlay.js'),
      import('./dev/coord_labels.js'),
      import('./dev/stress.js'),
    ]);
    new DebugOverlay(app.world, app.input);
    new CoordLabels(app.world, app.state);
    // Test/debug hook for Playwright contract tests — dev only.
    window.__world = {
      ready: true, ...app, overlays, summary: state.summary, stress: createStress(app, items.catalog || {}),
    };
  }
  setBootStatus('');
}

boot().catch((err) => {
  console.error('[world] boot failed:', err);
  setBootStatus(`Failed to start: ${err.message}`, true);
});

// iOS Safari fires its own gesture events for pinch-zoom, which ignore touch-action and the viewport meta.
// Blocking them keeps the page at 1:1 so the HUD stays pinned to the visible area.
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
}

const BOOT_WATCHDOG_MS = 25_000;

// Safety net: if boot is still running after the watchdog, offer a tap-to-reload instead of a stuck "Loading…".
setTimeout(() => {
  const el = document.getElementById('boot-status');
  if (!el || el.hidden) return;
  showReloadPrompt('Loading stalled. Tap to reload.');
}, BOOT_WATCHDOG_MS);
