/**
 * Resume and recovery of the 3D app after it was out of sight.
 *
 * Coming back never reloads the page: the battle socket is reconnected and the
 * data is fetched again, so the camera stays where it was. A reload only happens
 * where the running page cannot recover: a lost WebGL context that does not come
 * back (automatic on touch devices, offered as a tap elsewhere) and an expired
 * session.
 */

import { rest } from '../rest.js';
import { eventBus } from '../events.js';

const STALE_MAP_AFTER_MS = 20_000; // away at least this long → the map is fetched again
const CONTEXT_RESTORE_MS = 5_000; // visible time the browser gets to restore the WebGL context
const AUTO_RELOAD_GAP_MS = 60_000; // no reload loop: at most one automatic reload per gap
const VIEW_KEY = 'rnr_world_view';
const RELOAD_KEY = 'rnr_world_auto_reload';

/** Touch devices (phones and tablets): the ones that suspend and evict background pages. */
const isMobile = () => window.matchMedia('(pointer: coarse)').matches;

/** Reload once if that is safe: offline it would end on the browser's error page. */
function tryAutoReload() {
  if (!navigator.onLine) return false;
  if (Date.now() - Number(sessionStorage.getItem(RELOAD_KEY) || 0) < AUTO_RELOAD_GAP_MS) return false;
  sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  window.location.reload();
  return true;
}

/** Call `fn` whenever the page is hidden or becomes visible again (incl. back/forward cache). */
function onVisibility({ hidden, visible }) {
  let hiddenAt = null;
  const hide = () => {
    if (hiddenAt !== null) return;
    hiddenAt = Date.now();
    hidden?.();
  };
  const show = () => {
    const awayMs = hiddenAt === null ? 0 : Date.now() - hiddenAt;
    hiddenAt = null;
    visible?.(awayMs);
  };
  document.addEventListener('visibilitychange', () => (document.visibilityState === 'hidden' ? hide() : show()));
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', (event) => { if (event.persisted) show(); });
}

/** The camera position of the last visit of this tab (the browser may discard a background tab). */
function restoreSavedView(world) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(VIEW_KEY));
    if (!saved) return;
    const { position, target } = world.saveView(); // vectors to copy the stored numbers into
    world.restoreView({ position: position.fromArray(saved.position), target: target.fromArray(saved.target) });
    world.userInteracted = true; // loading the map must not re-fit the camera
  } catch (err) {
    console.warn('[world] saved view ignored:', err.message);
  }
}

function watchContext(world, notice) {
  const canvas = world.renderer.domElement;
  let lost = world.renderer.getContext().isContextLost(); // may have happened while booting
  let timer = null;
  const arm = () => {
    clearTimeout(timer);
    if (!lost || document.visibilityState === 'hidden') return; // browsers restore it when the page is visible
    timer = setTimeout(() => {
      if (isMobile() && tryAutoReload()) return;
      notice('Graphics stopped. Tap to reload.');
    }, CONTEXT_RESTORE_MS);
  };
  canvas.addEventListener('webglcontextlost', () => { lost = true; arm(); });
  canvas.addEventListener('webglcontextrestored', () => {
    lost = false;
    clearTimeout(timer);
    notice('');
    world.restartLoop();
  });
  document.addEventListener('visibilitychange', arm);
  arm();
}

/**
 * @param {object} d
 * @param {Awaited<ReturnType<typeof import('./world_app.js').startWorld>>} d.app
 * @param {() => Promise<object>} d.refreshSummary  fetches the summary and updates the HUD
 * @param {(text:string) => void} d.notice  "tap to reload" message; empty text hides it
 * @param {boolean} d.ownMap  false for harness, replay and spectating (their map is not reloaded)
 */
export function startResume({ app, refreshSummary, notice, ownMap }) {
  const { world, state, fog, battleCtl, editor, placement } = app;
  let running = false;
  let mapStale = false;

  async function resync() {
    if (running) return;
    running = true;
    let summary = null;
    try {
      summary = await refreshSummary();
    } catch (err) {
      console.warn('[world] resume: summary not loaded:', err.message);
    }
    battleCtl.resume(summary); // reconnects the battle socket, also while the request failed
    try {
      if (summary && mapStale && ownMap && !editor.busy && !placement.active) {
        const map = await rest.loadMap();
        if (!editor.busy && !placement.active) {
          state.setFromServer(map);
          mapStale = false;
          await fog.refresh();
        }
      }
    } catch (err) {
      console.warn('[world] resume: map not loaded:', err.message);
    } finally {
      running = false;
    }
  }

  if (ownMap) restoreSavedView(world);
  onVisibility({
    hidden: () => {
      if (!ownMap || !world.userInteracted) return; // an untouched camera is re-fitted anyway
      const { position, target } = world.saveView();
      sessionStorage.setItem(VIEW_KEY, JSON.stringify({ position: position.toArray(), target: target.toArray() }));
    },
    visible: (awayMs) => {
      if (awayMs >= STALE_MAP_AFTER_MS) mapStale = true;
      resync();
    },
  });
  window.addEventListener('online', resync);
  watchContext(world, notice);
  // Expired token: only a fresh start shows the login again
  eventBus.on('rest:unauthorized', () => window.location.reload());
}
