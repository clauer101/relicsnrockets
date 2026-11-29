/**
 * Settings panel (ribbon gear button): graphics quality, the classic app and
 * logout.
 */

import { escAttr } from '../../../lib/html.js';
import { detectQuality, storeQualityLevel } from '../../quality.js';

const LEVELS = [
  { level: 'lo', label: 'Low' },
  { level: 'hi', label: 'High' },
];

/**
 * @param {import('../overlay_manager.js').OverlayManager} overlays
 * @param {{classicUrl:string, onLogout:Function}} opts
 */
export function registerSettingsPanel(overlays, { classicUrl, onLogout }) {
  overlays.register('settings', {
    title: 'Settings',
    mount(body) {
      const current = detectQuality().level;
      body.innerHTML = `
        <div class="setting">
          <span id="setting-quality">Graphics</span>
          <div class="segmented" role="group" aria-labelledby="setting-quality">
            ${LEVELS.map((l) => `<button type="button" class="segmented__btn${l.level === current ? ' is-active' : ''}" data-quality="${l.level}" aria-pressed="${l.level === current}">${l.label}</button>`).join('')}
          </div>
        </div>
        <p class="muted setting-hint">Changing the graphics reloads the map.</p>
        <a class="btn btn--block hud-link" href="${escAttr(classicUrl)}">Classic view</a>
        <p class="muted setting-hint">Opens the classic 2D app (all features).</p>
        <button type="button" class="btn btn--block btn--danger" data-action="logout">Log out</button>`;
      body.querySelectorAll('[data-quality]').forEach((btn) => btn.addEventListener('click', () => {
        if (btn.dataset.quality === current) return;
        storeQualityLevel(btn.dataset.quality);
        // ?quality= would override the stored level again
        const url = new URL(window.location.href);
        url.searchParams.delete('quality');
        window.location.replace(url);
      }));
      body.querySelector('[data-action="logout"]').addEventListener('click', onLogout);
    },
  });
}
