/**
 * Empire panel — the common view of everything about the empire itself that
 * the HUD does not show: era (effects, season, end rally), ruler and citizens.
 * Opens from the era crest or the empire name in the ribbon; the tab
 * is remembered between opens (the first time: Citizens).
 *
 * The Citizens and Era tabs live here; Ruler (+ its dialogs) in ruler_panel.js.
 * Trophies moved to the Rankings panel. Display only: effects, prices and rules are
 * server values.
 */

import { state } from '../../../state.js';
import { rest } from '../../../rest.js';
import { escHtml, escAttr } from '../../../lib/html.js';
import { ERA_ROMAN, ERA_LABEL_EN, ERA_SPRITE_KEY } from '../../../lib/eras.js';
import { formatEffect, fmtHoursMins, fmtRes } from '../../../lib/format.js';
import { citizenSliderHtml, initCitizenSlider } from '../../../lib/citizen_slider.js';
import { icon } from '../icons.js';
import { registerDockPanel, apiCall, onStateEvents, LOADING_HTML, msgHtml } from './dock_panel.js';
import { mountRulerTab, registerRulerOverlays } from './ruler_panel.js';
import { empireBadges, badgeDotHtml } from '../empire_badges.js';

/** Tabs that can carry an unread dot (see empire_badges.js). */
const BADGE_TABS = new Set(['citizens', 'ruler']);

const TABS = [
  { id: 'citizens', label: 'Citizens', mount: mountCitizensTab },
  { id: 'ruler', label: 'Ruler', mount: mountRulerTab },
  { id: 'era', label: 'Era', mount: mountEraTab },
];

/** Selected tab — kept across panel opens. */
const ui = { tab: TABS[0].id };

/** @param {import('../overlay_manager.js').OverlayManager} overlays */
export function registerEmpirePanel(overlays) {
  registerDockPanel(overlays, 'empire', {
    title: 'Empire',
    mount: (body, params, ctl) => mountEmpirePanel(body, params, ctl, overlays),
  });
  registerRulerOverlays(overlays);
}

function mountEmpirePanel(body, params, ctl, overlays) {
  if (TABS.some((t) => t.id === params.tab)) ui.tab = params.tab;
  let cleanup = null;

  body.innerHTML = `
    <div class="segmented" role="tablist" aria-label="Empire">
      ${TABS.map((t) => `<button type="button" role="tab" class="segmented__btn" data-tab="${t.id}">${t.label}${BADGE_TABS.has(t.id) ? badgeDotHtml(t.id) : ''}</button>`).join('')}
    </div>
    <div class="emp-body" role="tabpanel" data-tab-body></div>`;
  const tabBody = body.querySelector('[data-tab-body]');

  const show = (id) => {
    cleanup?.();
    ui.tab = id;
    empireBadges.setViewing(id); // visiting a tab marks it read
    body.querySelectorAll('[data-tab]').forEach((b) => {
      const on = b.dataset.tab === id;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
    });
    tabBody.innerHTML = '';
    cleanup = TABS.find((t) => t.id === id).mount(tabBody, { overlays }) || null;
  };
  body.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => show(b.dataset.tab)));
  const off = onStateEvents(['state:summary'], () => ctl.setTitle(state.summary?.name || 'Empire'));
  const paintBadges = (p) => body.querySelectorAll('[data-badge]').forEach((dot) => { dot.hidden = !p[dot.dataset.badge]; });
  const offBadges = empireBadges.onChange(paintBadges);
  ctl.setTitle(state.summary?.name || 'Empire');
  show(ui.tab);
  paintBadges(empireBadges.pending);
  return () => {
    empireBadges.setViewing(null);
    cleanup?.();
    off();
    offBadges();
  };
}

// ── Era ──────────────────────────────────────────────────────────────

/** Era effects are static per season: loaded once per mount. */
function mountEraTab(el) {
  let eraMap = null;
  let alive = true;

  const render = () => {
    const summary = state.summary;
    const era = summary?.current_era;
    if (!summary || !era) {
      el.innerHTML = LOADING_HTML;
      return;
    }
    const effects = Object.entries(eraMap?.era_effects?.[era] || {});
    const rally = summary.end_rally;
    el.innerHTML = `
      <div class="era-hero">
        <img class="era-hero__img" src="/assets/sprites/bases/base_${escAttr(ERA_SPRITE_KEY[era] || 'stone')}.webp" alt="" loading="lazy">
        <div class="era-hero__text">
          ${eraMap ? `<div class="muted">Season ${eraMap.season_number ?? 1}${eraMap.season_title ? ` · ${escHtml(eraMap.season_title)}` : ''}</div>` : ''}
          <div class="era-hero__name"><span class="era-hero__crest">${ERA_ROMAN[era] || ''}</span> ${escHtml(ERA_LABEL_EN[era] || era)}</div>
        </div>
      </div>
      <div class="emp-sub"><b>Era effects</b></div>
      ${eraMap
        ? (effects.length ? `<ul class="emp-effects">${effects.map(([k, v]) => `<li>${escHtml(formatEffect(k, v))}</li>`).join('')}</ul>` : '<p class="muted">This era has no effects.</p>')
        : LOADING_HTML}
      ${rally?.active ? `
      <div class="era-rally">
        <div class="era-rally__title">⚔ End Rally active</div>
        <ul class="emp-effects">${Object.entries(rally.effects || {}).map(([k, v]) => `<li>${escHtml(formatEffect(k, v))}</li>`).join('')}</ul>
        <div class="muted">Ends in ${fmtHoursMins(rally.seconds_remaining || 0)}</div>
      </div>` : ''}`;
  };

  render();
  rest.getEraMap().then((m) => { eraMap = m; }).catch(() => { eraMap = { era_effects: {} }; })
    .finally(() => { if (alive) render(); });
  const off = onStateEvents(['state:summary'], render);
  return () => {
    alive = false;
    off();
  };
}

// ── Citizens ─────────────────────────────────────────────────────────

const ROLE_ICONS = {
  merchant: icon('gold', { size: 14 }),
  scientist: icon('research', { size: 14 }),
  artist: icon('culture', { size: 14 }),
};

function mountCitizensTab(el) {
  let msg = { text: '', error: false };
  let slider = null;

  const render = () => {
    const summary = state.summary;
    if (!summary) {
      el.innerHTML = LOADING_HTML;
      return;
    }
    const price = summary.citizen_price;
    const culture = summary.resources?.culture ?? 0;
    el.innerHTML = `
      <div class="emp-sub"><b>Citizens</b> <span class="muted">Merchants raise gold, scientists research speed, artists culture.</span></div>
      ${citizenSliderHtml(summary.citizens, { icons: ROLE_ICONS })}
      <div class="citizen-next">
        <span>Next citizen</span><span class="${culture >= price ? '' : 'muted'}">${icon('culture', { size: 14 })} ${fmtRes(price)} Culture</span>
      </div>
      ${culture >= price ? '<button type="button" class="btn btn--primary btn--block" data-action="grow">Grow Settlement</button>' : ''}
      ${msgHtml(msg.text, { error: msg.error })}`;

    slider = initCitizenSlider(el, {
      onChange: async (dist) => {
        try {
          await apiCall(rest.changeCitizen(dist));
          msg = { text: '', error: false };
          await rest.getSummary();
        } catch (err) {
          msg = { text: err.message, error: true };
          render();
        }
      },
    });
    el.querySelector('[data-action="grow"]')?.addEventListener('click', async (ev) => {
      ev.currentTarget.disabled = true;
      try {
        await apiCall(rest.upgradeCitizen());
        msg = { text: '✓ Citizen acquired!', error: false };
        await rest.getSummary();
      } catch (err) {
        msg = { text: err.message, error: true };
        render();
      }
    });
  };

  render();
  // Never re-render under a handle that is being dragged
  return onStateEvents(['state:summary'], () => { if (!slider?.isDragging()) render(); });
}
