/**
 * Effect breakdowns shared by the classic Status (economy), the classic Defense
 * view and the 3D Empire panel: per effect the contributing items, ruler,
 * artifacts, trophies, alliance, end rally and era, and the resulting total.
 * Values come from the summary and GET /api/empire/effect-sources
 * (handle_effect_sources_request).
 *
 * Every function returns HTML with the classic classes (.panel-row, .label,
 * .value, .prod-overlay-section). Item and ruler names are escaped here.
 */

import { fmtBuffed, fmtHoursMins } from './format.js';
import { escHtml } from './html.js';
import { calcBuildSpeed, calcResearchSpeed } from './speed.js';

const COLOR = {
  artifact: '#FFD700',
  ruler: '#FFD700',
  rally: '#87CEEB',
  era: '#87CEEB',
  trophy: '#cd7f32',
  alliance: '#4fc3f7',
};
const RULE = '<div class="panel-row" style="border-top:1px solid #555;margin:6px 0;padding-top:6px"></div>';
const NONE = '<div style="color:#555;font-size:0.85em;padding:2px 0">No items contribute yet</div>';
/** Contributions below this are not listed (float noise). */
const MIN = 0.0005;

const row = (label, value, color = '') =>
  `<div class="panel-row"><span class="label">${label}</span><span class="value"${color ? ` style="color:${color}"` : ''}>${value}</span></div>`;
const pctFmt = (v) => `+${(v * 100).toFixed(0)}%`;
const orNone = (html) => html || NONE;

/** Display name of an item: building, knowledge or catalog entry, else its iid. */
export function itemName(iid, items) {
  return escHtml(items?.buildings?.[iid]?.name || items?.knowledge?.[iid]?.name || items?.catalog?.[iid]?.name || iid);
}

/** A per-second value shown per hour, with k/M suffixes. */
export function fmtPerHour(perSecond) {
  const h = perSecond * 3600;
  if (Math.abs(h) >= 1e6) return +(h / 1e6).toPrecision(3) + 'M/h';
  if (Math.abs(h) >= 1e3) return +(h / 1e3).toPrecision(3) + 'k/h';
  return +h.toPrecision(3) + '/h';
}

/**
 * Rows of everything that contributes to one effect key, one row per source.
 * @param {object} sources  effect sources (effect key → category → value | {iid: value})
 * @param {string} key
 * @param {(v:number) => string} fmt  label of one contribution
 * @param {{rulerName?:string, items?:object}} [opts]
 * @returns {string} the rows, '' when nothing contributes
 */
export function sourceRows(sources, key, fmt, { rulerName = '', items } = {}) {
  const src = sources?.[key] || {};
  let html = '';
  const each = (bucket, color, prefix) => {
    for (const [iid, v] of Object.entries(bucket || {})) {
      if (v <= MIN) continue;
      const buffed = bucket === src.buildings && src.boosted?.includes(iid);
      html += row(buffed ? fmtBuffed(fmt(v)) : fmt(v), `${prefix}${itemName(iid, items)}`, color);
    }
  };
  each(src.buildings, '', '');
  each(src.knowledge, '', '');
  each(src.artifacts, COLOR.artifact, '⚜ ');
  each(src.trophies, COLOR.trophy, '🏆 ');
  if (src.ruler > MIN && rulerName) html += row(fmt(src.ruler), `👑 ${escHtml(rulerName)}`, COLOR.ruler);
  if (src.alliance > MIN) html += row(fmt(src.alliance), '🤝 Alliance', COLOR.alliance);
  if (src.end_rally > MIN) html += row(fmt(src.end_rally), '⚔ End Rally', COLOR.rally);
  if (src.era > MIN) html += row(fmt(src.era), 'Era', COLOR.era);
  return html;
}

/** Build speed: base, offsets, modifiers, and the siege penalty while under siege. */
export function buildSpeedHtml({ sources, effects, baseBuildSpeed, rulerName, items, siegeArmyCount }) {
  const base = baseBuildSpeed ?? 1.0;
  const offset = effects?.build_speed_offset || 0;
  const modifier = effects?.build_speed_modifier || 0;
  const effective = calcBuildSpeed({ base_build_speed: base, effects });
  const opts = { rulerName, items };

  let html = row(`+${fmtPerHour(base)}`, '(base)');
  html += orNone(sourceRows(sources, 'build_speed_offset', (v) => `+${fmtPerHour(v)}`, opts));
  html += RULE;
  html += sourceRows(sources, 'build_speed_modifier', pctFmt, opts);
  html += RULE;
  const effectiveStr = siegeArmyCount > 0 ? `<s style="color:#555">${fmtPerHour(effective)}</s>` : fmtPerHour(effective);
  html += `<div class="panel-row" style="color:#4fc3f7;font-weight:bold"><span class="label">= ${fmtPerHour(base + offset)} × ${(1 + modifier).toFixed(2)}</span><span class="value">${effectiveStr}</span></div>`;

  return html;
}

/**
 * Siege disruption of the construction speed while enemy armies besiege the empire.
 * '' when no army is in siege.
 */
export function siegeSpeedHtml({ effects, baseBuildSpeed, siegeArmyCount, baseSiegePerArmy, inlineTotal = false }) {
  if (!(siegeArmyCount > 0)) return '';
  const effective = calcBuildSpeed({ base_build_speed: baseBuildSpeed ?? 1.0, effects });
  let html = '';
  const resilience = effects?.siege_construction_speed_per_army_modifier || 0;
  const perArmy = Math.max(0, (baseSiegePerArmy ?? 0.05) - resilience);
  const maxCap = effects?.max_siege_construction_speed_modifier || 0;
  const rawPenalty = siegeArmyCount * perArmy;
  const capped = maxCap > 0 && rawPenalty > maxCap;
  const penalty = capped ? maxCap : rawPenalty;
  const armyLabel = `${siegeArmyCount} arm${siegeArmyCount > 1 ? 'ies' : 'y'}`;
  const resLabel = resilience > 0 ? ` − ${(resilience * 100).toFixed(0)}% resilience` : '';
  html += '<div class="panel-row" style="border-top:1px solid #c62828;margin:6px 0 0;padding-top:6px">'
    + `<span class="label" style="color:#ef5350;font-weight:bold">⚔ Siege (${armyLabel})</span><span class="value" style="color:#ef5350"></span></div>`;
  html += `<div class="panel-row"><span class="label" style="color:#ef9a9a">−${(perArmy * 100).toFixed(0)}%/army</span><span class="value" style="color:#888;font-size:10px">(base${resLabel})</span></div>`;
  if (capped) {
    html += `<div class="panel-row"><span class="label" style="color:#ef9a9a">−${(rawPenalty * 100).toFixed(0)}% raw</span><span class="value" style="color:#888;font-size:10px">${siegeArmyCount} × ${(perArmy * 100).toFixed(0)}%</span></div>`;
    html += `<div class="panel-row"><span class="label" style="color:#ef5350">−${(maxCap * 100).toFixed(0)}% (capped)</span><span class="value" style="color:#888;font-size:10px">max cap</span></div>`;
  } else {
    html += `<div class="panel-row"><span class="label" style="color:#ef5350">−${(penalty * 100).toFixed(0)}%</span><span class="value" style="color:#888;font-size:10px">${siegeArmyCount} × ${(perArmy * 100).toFixed(0)}%</span></div>`;
  }
  if (inlineTotal) {
    // One line: the speed before the disruption, the disruption, and the result right-aligned
    html += `<div class="panel-row" style="border-top:1px solid #c62828;margin:4px 0 0;padding-top:4px"><span class="label" style="color:#ef5350;font-weight:bold">${fmtPerHour(effective)} −${(penalty * 100).toFixed(0)}%</span><span class="value" style="color:#ef5350;font-weight:bold">= ${fmtPerHour(effective * (1 - penalty))}</span></div>`;
  } else {
    html += `<div class="panel-row" style="border-top:1px solid #c62828;margin:4px 0 0;padding-top:4px"><span class="label" style="color:#ef5350;font-weight:bold">= ${fmtPerHour(effective * (1 - penalty))}</span><span class="value" style="color:#ef5350;font-weight:bold">effective</span></div>`;
  }
  return html;
}

/**
 * One box around the construction speed and the siege disruption sections, so it is visible
 * that the disruption acts on the construction speed. Without a siege section the build section stays unboxed.
 * @param {string} buildSectionHtml  the caller's rendered construction speed section
 * @param {string} siegeSectionHtml  the caller's rendered siege disruption section, '' when none
 */
export function constructionGroupHtml(buildSectionHtml, siegeSectionHtml) {
  if (!siegeSectionHtml) return buildSectionHtml;
  return `<div class="prod-overlay-section construction-group">${buildSectionHtml}${siegeSectionHtml}</div>`;
}

/** Research speed: base, offsets, the scientists' bonus and modifiers. */
export function researchSpeedHtml({ sources, effects, citizens, citizenEffect, baseResearchSpeed, rulerName, items }) {
  const base = baseResearchSpeed ?? 1.0;
  const offset = effects?.research_speed_offset || 0;
  const modifier = effects?.research_speed_modifier || 0;
  const scientists = citizens?.scientist || 0;
  const scientistCitizenBonus = 1 + (effects?.scientist_citizen_bonus || 0);
  const scientistBonus = scientists * citizenEffect * scientistCitizenBonus;
  const effective = calcResearchSpeed({ base_research_speed: base, effects, citizens, citizen_effect: citizenEffect });
  const opts = { rulerName, items };

  let html = row(`+${fmtPerHour(base)}`, '(base)');
  html += orNone(sourceRows(sources, 'research_speed_offset', (v) => `+${fmtPerHour(v)}`, opts));
  html += RULE;
  const bonusLabel = scientistCitizenBonus > 1
    ? `(${scientists} 🔭 × ${citizenEffect} × <span style="color:#ffd54f">👑${scientistCitizenBonus.toFixed(1)}</span>)`
    : `(${scientists} 🔭 × ${citizenEffect})`;
  html += `<div class="panel-row"><span class="label">+${(scientistBonus * 100).toFixed(0)}%</span><span class="value">${bonusLabel}</span></div>`;
  html += sourceRows(sources, 'research_speed_modifier', pctFmt, opts);
  html += RULE;
  const multiplier = 1 + modifier + scientistBonus;
  html += `<div class="panel-row" style="color:#ffa726;font-weight:bold"><span class="label">= ${fmtPerHour(base + offset)} × ${multiplier.toFixed(2)}</span><span class="value">${fmtPerHour(effective)}</span></div>`;
  return html;
}

/** Life restored after a defeat (base plus loss offsets) and after a won defense (win offsets). */
export function restoreLifeHtml({ sources, effects, baseRestore, rulerName, items }) {
  const opts = { rulerName, items };
  const lossKey = 'restore_life_after_loss_offset';
  const winKey = 'restore_life_after_win_offset';
  let html = '';
  const lossRows = sourceRows(sources, lossKey, (v) => `+${Math.round(v)}`, opts);
  const lossTotal = Math.round(effects?.[lossKey] || 0);
  if (lossRows || lossTotal > MIN) {
    const base = Math.round(baseRestore ?? 1);
    html += orNone(lossRows) + RULE
      + `<div class="panel-row" style="color:#ef9a9a;font-weight:bold"><span class="label">After defeat: = ${base + lossTotal} (${base} +${lossTotal})</span></div>`;
  }
  const winRows = sourceRows(sources, winKey, (v) => `+${Math.round(v)}`, opts);
  const winTotal = Math.round(effects?.[winKey] || 0);
  if (winRows || winTotal > MIN) {
    html += (html ? RULE : '') + orNone(winRows) + RULE
      + `<div class="panel-row" style="color:#90ee90;font-weight:bold"><span class="label">After victory: = ${winTotal}</span></div>`;
  }
  return html;
}

/**
 * Income of a resource (life has no citizens or modifiers). The backend sends the
 * aggregated effects, so nothing is summed over the buildings here.
 */
export function calcIncome(resourceType, effects, citizens, citizenEffect, baseAmount, currentStock, buildingGoldMod) {
  baseAmount = baseAmount ?? 0;
  if (resourceType === 'life') {
    return baseAmount + (effects?.life_regen_modifier || 0);
  }
  const effCe = citizenEffect || 0; // the backend already includes citizen_effect_modifier
  if (resourceType === 'gold') {
    const offset = baseAmount + (effects?.gold_offset || 0);
    const modifier =
      (citizens?.merchant || 0) * effCe
      + ((citizens?.artist || 0) + (citizens?.scientist || 0)) * (effects?.other_citizen_gold_modifier || 0)
      + (effects?.gold_modifier || 0)
      + (buildingGoldMod || 0); // backend: completed buildings × gold_modifier_per_building
    // gold_interest is a %/hour rate — divide by 3600 to get the per-second contribution.
    const interest = (effects?.gold_interest || 0) * (currentStock || 0) / 3600;
    return offset * (1 + modifier) + interest;
  }
  // culture
  const offset = baseAmount + (effects?.culture_offset || 0);
  const modifier = (citizens?.artist || 0) * effCe + (effects?.culture_modifier || 0);
  // culture_interest is a %/hour rate on the current culture, like gold_interest.
  const interest = (effects?.culture_interest || 0) * (currentStock || 0) / 3600;
  return offset * (1 + modifier) + interest;
}

/**
 * Income breakdown of gold, culture or life: base, sources, citizens, buildings and
 * the interest of gold, with the total per hour.
 * @param {'gold'|'culture'|'life'} resourceType
 */
export function resourceIncomeHtml(resourceType, {
  sources, effects, citizens, citizenEffect, baseAmount, rulerName, items, currentGold, currentStock, buildingGoldMod, buildingCount,
}) {
  let offsetKey, modifierKey, citizenCount;
  if (resourceType === 'gold') {
    offsetKey = 'gold_offset'; modifierKey = 'gold_modifier'; citizenCount = citizens?.merchant || 0;
  } else if (resourceType === 'culture') {
    offsetKey = 'culture_offset'; modifierKey = 'culture_modifier'; citizenCount = citizens?.artist || 0;
  } else {
    offsetKey = 'life_regen_modifier'; modifierKey = null; citizenCount = 0;
  }
  const opts = { rulerName, items };
  const base = baseAmount ?? 0;
  const totalOffset = base + (effects?.[offsetKey] || 0);

  let html = base > 0 ? row(`+${fmtPerHour(base)}`, '(base)') : '';
  html += sourceRows(sources, offsetKey, (v) => `+${fmtPerHour(v)}`, opts);

  if (resourceType === 'life') {
    html += RULE;
    html += `<div class="panel-row" style="color:#90ee90;font-weight:bold"><span class="label">= ${fmtPerHour(totalOffset)}</span></div>`;
    return html;
  }

  html += RULE;
  const effCe = citizenEffect || 0;
  const citizenBonus = citizenCount * effCe;
  const citizenIcon = resourceType === 'gold' ? '🫂' : '🎨';
  html += `<div class="panel-row"><span class="label">+${(citizenBonus * 100).toFixed(0)}%</span><span class="value">(${citizenCount} ${citizenIcon} × ${Number(effCe.toFixed(4))})</span></div>`;
  if ((effects?.citizen_effect_modifier || 0) > 0) {
    html += `<div class="panel-row"><span class="label" style="color:#aaa">+${(effects.citizen_effect_modifier * 100).toFixed(0)}% efficiency</span><span class="value" style="color:#888">citizen bonus</span></div>`;
  }
  const otherMod = effects?.other_citizen_gold_modifier || 0;
  const otherGoldBonus = resourceType === 'gold'
    ? ((citizens?.artist || 0) + (citizens?.scientist || 0)) * otherMod
    : 0;
  if (resourceType === 'gold' && otherMod > 0) {
    const otherCount = (citizens?.artist || 0) + (citizens?.scientist || 0);
    html += `<div class="panel-row"><span class="label">+${(otherCount * otherMod * 100).toFixed(0)}%</span><span class="value">(${otherCount} 🎨/🔬 × ${(otherMod * 100).toFixed(1)}%)</span></div>`;
  }
  const perBuildingMod = effects?.gold_modifier_per_building || 0;
  const buildingGoldBonus = resourceType === 'gold' ? (buildingGoldMod || 0) : 0;
  if (resourceType === 'gold' && perBuildingMod > 0) {
    html += `<div class="panel-row"><span class="label">+${(buildingGoldBonus * 100).toFixed(0)}%</span><span class="value">(${buildingCount || 0} 🏗 × ${(perBuildingMod * 100).toFixed(1)}%)</span></div>`;
  }
  if (modifierKey) html += sourceRows(sources, modifierKey, pctFmt, opts);

  const totalModifier = citizenBonus + otherGoldBonus + buildingGoldBonus + (effects?.[modifierKey] || 0);
  const multiplier = 1 + totalModifier;
  const flowTotal = totalOffset * multiplier;
  const color = resourceType === 'gold' ? '#4fc3f7' : '#ffa726';
  html += RULE;
  html += `<div class="panel-row" style="color:${color};font-weight:bold"><span class="label">= ${fmtPerHour(totalOffset)} × ${multiplier.toFixed(2)}</span><span class="value">${fmtPerHour(flowTotal)}</span></div>`;

  const interestKey = resourceType === 'gold' ? 'gold_interest' : resourceType === 'culture' ? 'culture_interest' : null;
  const interestRate = interestKey ? (effects?.[interestKey] || 0) : 0;
  if (interestRate > 0) {
    const stock = resourceType === 'gold' ? currentGold : currentStock;
    const stockIcon = resourceType === 'gold' ? '💰' : '🎭';
    const interestGain = (interestRate * (stock || 0)) / 3600;
    html += RULE;
    html += '<div style="font-size:0.82em;color:#9999a8;margin-bottom:4px;text-transform:uppercase;letter-spacing:.05em">Interest</div>';
    html += sourceRows(sources, interestKey, pctFmt, opts);
    html += `<div class="panel-row"><span class="label">${(interestRate * 100).toFixed(1)}% of ${Math.round(stock || 0).toLocaleString('de-DE')} ${stockIcon}</span><span class="value">+${fmtPerHour(interestGain)}</span></div>`;
    html += RULE;
    html += `<div class="panel-row" style="color:${color};font-weight:bold"><span class="label">= ${fmtPerHour(flowTotal)} + ${fmtPerHour(interestGain)}</span><span class="value">${fmtPerHour(flowTotal + interestGain)}</span></div>`;
  }
  return html;
}

/**
 * Defense effects: siege delay, siege construction disruption (with its cap), wave
 * delay, restore life after a defeat, battle life regen and the tower sell refund.
 * @param {{sources:object, summary:object, items:object, rulerName?:string, eraStatsHtml?:string}} args
 *   eraStatsHtml: the tower era distribution, which the caller computes from its own map
 */
export function defenseEffectsHtml({ sources, summary, items, rulerName = '', eraStatsHtml = '' }) {
  const effects = summary?.effects || {};
  const opts = { rulerName, items };
  const siegeTotal = effects.siege_offset || 0;
  const waveTotal = effects.wave_delay_offset || 0;
  const restoreTotal = effects.restore_life_after_loss_offset || 0;
  const siegeModifier = effects.siege_time_modifier || 0;
  const basePerArmy = summary?.base_siege_construction_speed_per_army_modifier ?? 0.05;
  const resilience = effects.siege_construction_speed_per_army_modifier || 0;
  const perArmy = Math.max(0, basePerArmy - resilience);
  const maxSiegePenalty = effects.max_siege_construction_speed_modifier || 0;
  const battleRegen = effects.restore_life_during_battle_modifier || 0;
  const refundBase = summary?.tower_sell_refund ?? 0.3;
  const refundModifier = effects.tower_sell_refund_modifier || 0;

  const section = (icon, title, color, totalStr, rowsHtml) =>
    `<div class="prod-overlay-section"><div class="prod-overlay-title"><span style="color:${color}">${icon} ${title}</span></div>${rowsHtml}<div class="panel-row" style="border-top:1px solid #444;margin-top:6px;padding-top:6px"><span class="label" style="color:#ddd;font-weight:bold">Total</span><span class="value" style="color:#fff;font-weight:bold">${totalStr}</span></div></div>`;
  const sectionNoTotal = (icon, title, color, rowsHtml) =>
    `<div class="prod-overlay-section"><div class="prod-overlay-title"><span style="color:${color}">${icon} ${title}</span></div>${rowsHtml}</div>`;

  // Siege delay
  let siegeRows = orNone(sourceRows(sources, 'siege_offset', (v) => `${v > 0 ? '+' : ''}${fmtHoursMins(v)}`, opts));
  siegeRows += RULE;
  siegeRows += orNone(sourceRows(sources, 'siege_time_modifier', (v) => `-${(v * 100).toFixed(0)}%`, opts));
  const siegeFinal = siegeTotal * (1 - siegeModifier);
  siegeRows += RULE;
  siegeRows += siegeModifier > 0
    ? `<div class="panel-row" style="color:#ffa726;font-weight:bold"><span class="label">= ${fmtHoursMins(siegeTotal)} × ${((1 - siegeModifier) * 100).toFixed(0)}%</span><span class="value">${fmtHoursMins(siegeFinal)}</span></div>`
    : `<div class="panel-row" style="color:#ffa726;font-weight:bold"><span class="label">= ${fmtHoursMins(siegeTotal)}</span></div>`;

  // Siege construction disruption: per-army penalty and its cap
  let disruptRows = `<div class="panel-row"><span class="label">+${(basePerArmy * 100).toFixed(0)}% per army</span><span class="value" style="color:#888">Base disruption</span></div>`;
  disruptRows += orNone(sourceRows(sources, 'siege_construction_speed_per_army_modifier', (v) => `−${(v * 100).toFixed(0)}% per army`, opts));
  disruptRows += `<div class="panel-row" style="border-top:1px solid #555;margin:6px 0;padding-top:6px"><span class="label" style="font-weight:bold">= +${(perArmy * 100).toFixed(0)}% per army</span></div>`;
  disruptRows += '<div class="panel-row" style="margin-top:10px;border-top:1px solid #333;padding-top:8px"><span class="label" style="color:#888;font-size:0.85em">Cap (max disruption)</span></div>';
  disruptRows += orNone(sourceRows(sources, 'max_siege_construction_speed_modifier', pctFmt, opts));
  if (maxSiegePenalty > 0) {
    disruptRows += `<div class="panel-row" style="border-top:1px solid #555;margin:4px 0;padding-top:4px"><span class="label" style="font-weight:bold">= +${(maxSiegePenalty * 100).toFixed(0)}% max disruption</span></div>`;
  }

  const waveRows = orNone(sourceRows(sources, 'wave_delay_offset', (v) => `+${(v / 1000).toFixed(1)}s`, opts));
  const restoreRows = orNone(sourceRows(sources, 'restore_life_after_loss_offset', (v) => `+${v.toFixed(1)} ❤`, opts));
  const battleRegenRows = orNone(sourceRows(sources, 'restore_life_during_battle_modifier', pctFmt, opts));
  const refundTotal = refundBase + refundModifier;
  const refundRows = row(`${(refundBase * 100).toFixed(0)}%`, 'Base refund', '')
    + (refundModifier > 0 ? sourceRows(sources, 'tower_sell_refund_modifier', pctFmt, opts) : '');

  return `
    <div style="font-weight:bold;font-size:1.05em;margin-bottom:12px">🛡 Defense Effects</div>
    ${eraStatsHtml}
    ${sectionNoTotal('⏳', 'Siege Delay', '#ffa726', siegeRows)}
    ${sectionNoTotal('🏗', 'Siege Construction Disruption', '#ffa726', disruptRows)}
    ${section('🌊', 'Wave Delay', '#4fc3f7', `+${(waveTotal / 1000).toFixed(1)}s`, waveRows)}
    ${section('❤', 'Restore Life after Defeat', '#e05c5c', `+${restoreTotal.toFixed(1)}`, restoreRows)}
    ${section('❤️', 'Battle Life Regen', '#e05c5c', `+${battleRegen.toFixed(3)}/s extra while defending`, battleRegenRows)}
    ${section('💰', 'Tower Sell Refund', '#81c784', `${Math.round(refundTotal * 100)}%`, refundRows)}`;
}
