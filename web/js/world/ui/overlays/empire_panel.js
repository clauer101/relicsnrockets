/**
 * Empire panel — the common view of everything about the empire itself that
 * the HUD does not show: ruler and citizens (and their effect breakdowns).
 * Opens from the empire name in the ribbon; the tab is remembered between opens
 * (the first time: Citizens).
 *
 * The Citizens tab lives here; Ruler (+ its dialogs) in ruler_panel.js.
 * Trophies moved to the Rankings panel. Display only: effects, prices and rules are
 * server values.
 */

import { state } from '../../../state.js';
import { rest } from '../../../rest.js';
import { fmtRes } from '../../../lib/format.js';
import { citizenSliderHtml, initCitizenSlider } from '../../../lib/citizen_slider.js';
import { armyEffectsHtml } from '../../../lib/army_effects.js';
import {
  buildSpeedHtml, siegeSpeedHtml, researchSpeedHtml, restoreLifeHtml, resourceIncomeHtml, defenseEffectsHtml, constructionGroupHtml,
} from '../../../lib/effect_breakdown.js';
import { icon } from '../icons.js';
import { registerDockPanel, apiCall, onStateEvents, LOADING_HTML, msgHtml } from './dock_panel.js';
import { mountRulerTab, registerRulerOverlays } from './ruler_panel.js';
import { empireBadges, badgeDotHtml } from '../empire_badges.js';

/** Tabs that can carry an unread dot (see empire_badges.js). */
const BADGE_TABS = new Set(['citizens', 'ruler']);

const TABS = [
  { id: 'citizens', label: 'Citizens', mount: mountCitizensTab },
  { id: 'ruler', label: 'Ruler', mount: mountRulerTab },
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
    // The ruler tab fills the panel down to its bottom edge (its image is the background)
    const fill = id === 'ruler';
    body.classList.toggle('overlay__body--fill', fill);
    tabBody.classList.toggle('emp-body--fill', fill);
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

// ── Citizens ─────────────────────────────────────────────────────────

const ROLE_ICONS = {
  merchant: icon('gold', { size: 14 }),
  scientist: icon('research', { size: 14 }),
  artist: icon('culture', { size: 14 }),
};

/** Effect breakdown reached from the Citizens tab (under the citizen bars). */
const FX_TABS = [
  { id: 'economy', label: 'Economy' },
  { id: 'army', label: 'Army' },
  { id: 'defense', label: 'Defense' },
];
let fxTab = 'economy';

/** What a siege does to construction; same text as the classic Build Speed Disrupted overlay. */
const SIEGE_EXPLAINER_HTML = '<div style="color:#aaa;font-size:0.85em;line-height:1.4;margin-bottom:6px">'
  + 'Your empire is under siege. Besieging armies disrupt construction work and slow your builders. '
  + '<span style="color:#888">Some buildings reduce the siege disruption cap. '
  + 'End the siege phase early with the End Siege button in the Attacks panel.</span></div>';

/** Economy: gold, culture and life income, build and research speed, restore after defeat (classic Status view). */
function economyHtml(summary, items, sources) {
  const effects = summary.effects || {};
  const citizens = summary.citizens || {};
  const citizenEffect = summary.citizen_effect || 0;
  const rulerName = summary.ruler?.name || '';
  const common = { sources, effects, citizens, citizenEffect, rulerName, items };
  const section = (title, html) => `<div class="prod-overlay-section"><div class="prod-overlay-title">${title}</div>${html}</div>`;
  const siegeArmyCount = (summary.attacks_incoming || []).filter((a) => a.phase === 'in_siege').length;
  const restore = restoreLifeHtml({ ...common, baseRestore: summary.base_restore_life ?? 1 });
  const siege = siegeSpeedHtml({
    effects, baseBuildSpeed: summary.base_build_speed, siegeArmyCount,
    baseSiegePerArmy: summary.base_siege_construction_speed_per_army_modifier, inlineTotal: true,
  });
  return [
    section('<span style="color:#FFD700">● Gold Income</span>', resourceIncomeHtml('gold', {
      ...common, baseAmount: summary.base_gold, currentGold: summary.resources?.gold,
      buildingGoldMod: summary.building_gold_modifier, buildingCount: (summary.completed_buildings || []).length,
    })),
    section('<span style="color:#ffa726">● Culture Income</span>', resourceIncomeHtml('culture', { ...common, baseAmount: summary.base_culture, currentStock: summary.resources?.culture })),
    section('<span style="color:#90ee90">● Life Regen</span>', resourceIncomeHtml('life', { ...common, baseAmount: 0 })),
    constructionGroupHtml(
      section('<span style="color:#4fc3f7">● Construction Speed</span>', buildSpeedHtml({
        ...common, baseBuildSpeed: summary.base_build_speed, siegeArmyCount,
      })),
      siege ? section('<span style="color:#ef5350">● Siege Construction Disruption</span>', `${SIEGE_EXPLAINER_HTML}${siege}`) : '',
    ),
    section('<span style="color:#ffa726">● Research Speed</span>', researchSpeedHtml({ ...common, baseResearchSpeed: summary.base_research_speed })),
    restore ? section('<span style="color:#ef9a9a">● Restore Life</span>', restore) : '',
  ].join('');
}

/** HTML of one effect tab, from the summary and the effect sources. */
async function effectsHtml(id) {
  const summary = state.summary || {};
  const items = state.items;
  if (id === 'army') return armyEffectsHtml({ summary, items });
  let sources = {};
  try { sources = await rest.getEffectSources(); } catch { /* show without sources */ }
  if (id === 'economy') return economyHtml(summary, items, sources);
  return defenseEffectsHtml({ sources, summary, items, rulerName: summary.ruler?.name || '' });
}

/**
 * Last breakdown per tab. A summary update re-renders the whole Citizens tab; with the
 * previous HTML in place the body keeps its height, so the scroll position survives.
 */
const fxCache = new Map();

/** Show the effect breakdown of `id`: cached HTML at once, the fresh one replaces it when loaded. */
function showEffects(el, id) {
  fxTab = id;
  const body = el.querySelector('[data-fx-body]');
  if (!body) return;
  el.querySelectorAll('[data-fx-tab]').forEach((b) => {
    const on = b.dataset.fxTab === id;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-selected', String(on));
  });
  body.innerHTML = fxCache.get(id) ?? LOADING_HTML;
  effectsHtml(id).then((html) => {
    const wrapped = `<div class="emp-fx-body">${html}</div>`;
    fxCache.set(id, wrapped);
    // Look the body up again: the tab may have been re-rendered or switched meanwhile
    const current = el.querySelector('[data-fx-body]');
    if (current && fxTab === id) current.innerHTML = wrapped;
  });
}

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
      ${msgHtml(msg.text, { error: msg.error })}
      <div class="segmented" role="tablist" aria-label="Effects">
        ${FX_TABS.map((t) => `<button type="button" role="tab" class="segmented__btn" data-fx-tab="${t.id}">${t.label}</button>`).join('')}
      </div>
      <div class="emp-fx" role="tabpanel" data-fx-body></div>`;
    el.querySelectorAll('[data-fx-tab]').forEach((b) => b.addEventListener('click', () => showEffects(el, b.dataset.fxTab)));
    showEffects(el, fxTab);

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
