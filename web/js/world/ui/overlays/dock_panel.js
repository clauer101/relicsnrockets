/**
 * Shared base of the four dock panels (Buildings, Research, Army, Workshop):
 * one registration with the common width, the API error convention, state
 * subscriptions and the common placeholder / lock / message markup.
 * CSS: `.overlay--dock`, `.panel-locked`, `.overlay-msg` in css/world.css.
 */

import { eventBus } from '../../../events.js';
import { escHtml } from '../../../lib/html.js';
import { icon } from '../icons.js';

/** Overlay class of every dock panel: one width for all four (desktop). */
export const DOCK_PANEL_CLASS = 'overlay--dock';

/**
 * Register a dock panel (shared right-side slot, common width).
 * @param {import('../overlay_manager.js').OverlayManager} overlays
 * @param {string} name  dock id (buildings | research | army | workshop)
 * @param {{title:string, mount:(body:HTMLElement, params:object, ctl:object) => (Function|void)}} def
 */
export function registerDockPanel(overlays, name, { title, mount }) {
  overlays.register(name, { title, className: DOCK_PANEL_CLASS, mount });
}

/**
 * Await a game API request; throws with the server's message when it reports
 * failure (`success: false` or `error`).
 * @template T
 * @param {Promise<T>} req
 * @returns {Promise<T>}
 */
export async function apiCall(req) {
  const resp = await req;
  if (resp?.success === false || resp?.error) throw new Error(resp.error || 'Failed');
  return resp;
}

/**
 * Subscribe `fn` to several state events.
 * @param {string[]} events
 * @param {Function} fn
 * @returns {Function} unsubscribe from all
 */
export function onStateEvents(events, fn) {
  const offs = events.map((ev) => eventBus.on(ev, fn));
  return () => offs.forEach((off) => off());
}

export const LOADING_HTML = '<p class="muted">Loading…</p>';

/** "Unlocks later" notice of a panel whose feature the empire has not unlocked. */
export function lockedHtml(text) {
  return `<p class="muted panel-locked">${icon('lock', { size: 18 })} ${escHtml(text)}</p>`;
}

/** Inline result line under an action; empty text renders nothing. */
export function msgHtml(text, { error = true } = {}) {
  return text ? `<p class="overlay-msg${error ? ' text-danger' : ''}">${escHtml(text)}</p>` : '';
}
