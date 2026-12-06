/**
 * Settings panel (ribbon gear button): the classic app and logout.
 */

import { escAttr } from '../../../lib/html.js';

/**
 * @param {import('../overlay_manager.js').OverlayManager} overlays
 * @param {{classicUrl:string, onLogout:Function}} opts
 */
export function registerSettingsPanel(overlays, { classicUrl, onLogout }) {
  overlays.register('settings', {
    title: 'Settings',
    mount(body) {
      body.innerHTML = `
        <a class="btn btn--block hud-link" href="${escAttr(classicUrl)}">Classic view</a>
        <p class="muted setting-hint">Opens the classic 2D app (all features).</p>
        <button type="button" class="btn btn--block btn--danger" data-action="logout">Log out</button>`;
      body.querySelector('[data-action="logout"]').addEventListener('click', onLogout);
    },
  });
}
