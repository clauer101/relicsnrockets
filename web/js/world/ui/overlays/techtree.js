/**
 * Tech tree panel (ribbon button): the era ladder — done, current, locked —
 * and the era-advancing research of the current era. The full knowledge tree
 * stays in the classic app.
 */

import { eventBus } from '../../../events.js';
import { state } from '../../../state.js';
import { escHtml, escAttr } from '../../../lib/html.js';
import { ERA_KEYS, ERA_LABEL_EN, ERA_ROMAN } from '../../../lib/eras.js';

/**
 * @param {import('../overlay_manager.js').OverlayManager} overlays
 * @param {{classicUrl:(hash:string) => string}} opts
 */
export function registerTechtreePanel(overlays, { classicUrl }) {
  overlays.register('techtree', {
    title: 'Tech Tree',
    mount(body) {
      const render = () => {
        const current = ERA_KEYS.indexOf(state.summary?.current_era);
        const next = eraAdvancingItems();
        body.innerHTML = `
          <ol class="era-ladder">
            ${ERA_KEYS.map((key, i) => {
              const s = i < current ? 'done' : i === current ? 'current' : 'locked';
              return `<li class="era-ladder__step era-ladder__step--${s}" data-era="${key}">
                <span class="era-ladder__crest">${ERA_ROMAN[key]}</span>
                <span class="era-ladder__name">${escHtml(ERA_LABEL_EN[key])}</span>
                <span class="era-ladder__state">${s}</span>
              </li>`;
            }).join('')}
          </ol>
          ${next.length ? `<p class="era-next"><span class="muted">Next era via</span> ${next.map((n) => `<b>${escHtml(n)}</b>`).join(', ')}</p>` : ''}
          <a class="btn btn--block" href="${escAttr(classicUrl('#techtree'))}">Full tech tree</a>`;
      };
      const offs = [eventBus.on('state:summary', render), eventBus.on('state:items', render)];
      render();
      return () => offs.forEach((off) => off());
    },
  });
}

/** Names of the startable buildings/research that advance the era (server flag `advances_era`). */
function eraAdvancingItems() {
  const done = new Set([...(state.summary?.completed_research || []), ...(state.summary?.completed_buildings || [])]);
  const available = { ...(state.items?.buildings || {}), ...(state.items?.knowledge || {}) };
  return Object.entries(available)
    .filter(([iid, info]) => info.advances_era && !done.has(iid))
    .map(([iid, info]) => info.name || iid);
}
