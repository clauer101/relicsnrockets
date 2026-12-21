/**
 * Empire panel — the common view of everything about the empire itself that
 * the HUD does not show. One scrolling page, top to bottom: citizens, owned
 * artifacts, ruler, then "Production details" (Economy, Defense, Army), each
 * collapsed until opened. Opens from the empire name in the ribbon; the artifact
 * icons there open it scrolled to the artifacts.
 *
 * Citizens and the breakdowns live here; Ruler (+ its dialogs) in
 * ruler_panel.js, Artifacts in artifacts_section.js.
 * Trophies moved to the Rankings panel. Display only: effects, prices and rules are
 * server values.
 */

import { state } from '../../../state.js';
import { rest } from '../../../rest.js';
import { fmtRes } from '../../../lib/format.js';
import { citizenSliderHtml, initCitizenSlider } from '../../../lib/citizen_slider.js';
import { createCitizenGroup } from '../../../lib/citizen_group.js';
import { armyEffectsHtml } from '../../../lib/army_effects.js';
import {
  buildSpeedHtml, siegeSpeedHtml, researchSpeedHtml, restoreLifeHtml, resourceIncomeHtml, defenseEffectsHtml, constructionGroupHtml,
} from '../../../lib/effect_breakdown.js';
import { icon } from '../icons.js';
import { registerDockPanel, apiCall, onStateEvents, LOADING_HTML, msgHtml } from './dock_panel.js';
import { mountRulerSection, registerRulerOverlays } from './ruler_panel.js';
import { mountArtifactsSection } from './artifacts_section.js';
import { empireBadges } from '../empire_badges.js';

/** Collapsible effect breakdowns at the bottom of the panel. */
const FX_SECTIONS = [
  { id: 'economy', label: 'Economy' },
  { id: 'defense', label: 'Defense' },
  { id: 'army', label: 'Army' },
];

/** @param {import('../overlay_manager.js').OverlayManager} overlays */
export function registerEmpirePanel(overlays) {
  registerDockPanel(overlays, 'empire', {
    title: 'Empire',
    mount: (body, params, ctl) => mountEmpirePanel(body, params, ctl, overlays),
  });
  registerRulerOverlays(overlays);
}

function mountEmpirePanel(body, params, ctl, overlays) {
  body.innerHTML = `
    <div class="emp-body">
      <section class="emp-section" data-section="citizens"></section>
      <section class="emp-section" data-section="artifacts"></section>
      <section class="emp-section">
        <div class="emp-sub"><b>Ruler</b></div>
        <div data-section="ruler"></div>
      </section>
      <section class="emp-section">
        <div class="emp-sub"><b>Production details</b></div>
        ${FX_SECTIONS.map((f) => `
        <details class="emp-fold" data-fx="${f.id}">
          <summary>${f.label}</summary>
          <div class="emp-fx" data-fx-body></div>
        </details>`).join('')}
      </section>
    </div>`;
  const section = (id) => body.querySelector(`[data-section="${id}"]`);
  const cleanups = [
    mountCitizens(section('citizens')),
    mountArtifactsSection(section('artifacts')),
    mountRulerSection(section('ruler'), { overlays }),
    mountEffects(body),
    onStateEvents(['state:summary'], () => ctl.setTitle(state.summary?.name || 'Empire')),
  ];
  empireBadges.setViewing('citizens'); // the citizens are on top: seeing the panel marks them read
  ctl.setTitle(state.summary?.name || 'Empire');
  if (params.section) section(params.section)?.scrollIntoView({ block: 'start' });
  return () => {
    empireBadges.setViewing(null);
    cleanups.forEach((off) => off?.());
  };
}

// ── Citizens ─────────────────────────────────────────────────────────

const ROLE_ICONS = {
  merchant: icon('gold', { size: 14 }),
  scientist: icon('research', { size: 14 }),
  artist: icon('culture', { size: 14 }),
};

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

/** HTML of one effect breakdown, from the summary and the effect sources. */
async function effectsHtml(id) {
  const summary = state.summary || {};
  const items = state.items;
  if (id === 'army') return armyEffectsHtml({ summary, items });
  let sources = {};
  try { sources = await rest.getEffectSources(); } catch { /* show without sources */ }
  if (id === 'economy') return economyHtml(summary, items, sources);
  return defenseEffectsHtml({ sources, summary, items, rulerName: summary.ruler?.name || '' });
}

/** Fill a breakdown when it is opened, and keep the open ones current. */
function mountEffects(root) {
  const folds = [...root.querySelectorAll('[data-fx]')];
  const load = async (fold) => {
    if (!fold.open) return;
    const target = fold.querySelector('[data-fx-body]');
    if (!target.innerHTML) target.innerHTML = LOADING_HTML;
    const html = await effectsHtml(fold.dataset.fx);
    target.innerHTML = `<div class="emp-fx-body">${html}</div>`;
  };
  folds.forEach((fold) => fold.addEventListener('toggle', () => load(fold)));
  return onStateEvents(['state:summary'], () => folds.forEach(load));
}

function mountCitizens(el) {
  let msg = { text: '', error: false };
  let slider = null;
  const group = createCitizenGroup();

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
      <div class="citizen-row">
        <div data-citizen-group></div>
        ${culture >= price ? '<button type="button" class="citizen-grow" data-action="grow" aria-label="Grow Settlement" title="Grow Settlement"><b aria-hidden="true">+</b>Grow</button>' : ''}
      </div>
      ${citizenSliderHtml(summary.citizens, { icons: ROLE_ICONS })}
      <div class="citizen-next">
        <span>Next citizen</span><span class="${culture >= price ? '' : 'muted'}">${icon('culture', { size: 14 })} ${fmtRes(price)} Culture</span>
      </div>
      ${msgHtml(msg.text, { error: msg.error })}`;

    el.querySelector('[data-citizen-group]').replaceWith(group.el);
    group.set(summary.citizens, summary.current_era);
    slider = initCitizenSlider(el, {
      onInput: (dist) => group.set(dist, summary.current_era),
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
  const off = onStateEvents(['state:summary'], () => { if (!slider?.isDragging()) render(); });
  return () => {
    off();
    group.destroy();
  };
}
