/**
 * Army effects breakdown (travel time, siege corruption, artifact steal, spy
 * intel) with the contributing items — used by the 3D army panel, in its own dialog. Values come from the summary and
 * GET /api/empire/effect-sources.
 *
 * Markup classes: .prod-overlay-section / .prod-overlay-title / .panel-row
 * (.label, .value) — styled by css/world.css.
 */

import { rest } from '../rest.js';
import { fmtHoursMins } from './format.js';
import { escHtml } from './html.js';
import { sourceRows as sourceRowsOf } from './effect_breakdown.js';

const NONE = '<div class="fx-none">No items contribute yet</div>';
const orNone = (html) => html || NONE;
const pct = (v) => `${(v * 100).toFixed(1)}%`;
const row = (label, value, cls = '') =>
  `<div class="panel-row"><span class="label">${label}</span><span class="value${cls ? ` ${cls}` : ''}">${value}</span></div>`;

function section(icon, title, cls, rows, total) {
  return `<div class="prod-overlay-section">
    <div class="prod-overlay-title"><span class="${cls}">${icon} ${title}</span></div>
    ${rows}
    ${total ? `<div class="panel-row fx-total"><span class="label">Total</span><span class="value">${total}</span></div>` : ''}
  </div>`;
}

/**
 * @param {{summary:object, items:object}} st
 * @returns {Promise<string>} the breakdown's HTML
 */
export async function armyEffectsHtml({ summary = {}, items = {} }) {
  let sources = {};
  try { sources = await rest.getEffectSources(); } catch { /* show without sources */ }
  const effects = summary.effects || {};

  const sourceRows = (key, fmt) => orNone(sourceRowsOf(sources, key, fmt, { rulerName: summary.ruler?.name || '', items }));

  const eraBase = summary.era_travel_base_seconds ?? summary.travel_time_seconds ?? 0;
  const travelOffset = effects.travel_offset || 0;
  const travelTotal = summary.travel_time_seconds ?? (eraBase + travelOffset);
  const baseVictory = summary.base_artifact_steal_victory ?? 0;
  const baseDefeat = summary.base_artifact_steal_defeat ?? 0;
  const stealVictoryMod = effects.artifact_steal_victory_modifier || 0;
  const stealDefeatMod = effects.artifact_steal_defeat_modifier || 0;
  const siegeCorruption = effects.enemy_siege_time_modifier || 0;
  const signedPct = (v) => (v >= 0 ? '+' : '') + pct(v);

  const travelRows = row(fmtHoursMins(eraBase), `Era base (${escHtml(summary.current_era || '?')})`)
    + (travelOffset !== 0 ? sourceRows('travel_offset', (v) => (v < 0 ? '' : '+') + fmtHoursMins(v)) : NONE)
    + (summary.min_travel_seconds && travelTotal <= summary.min_travel_seconds
      ? `<div class="fx-note">Travel time never drops below ${fmtHoursMins(summary.min_travel_seconds)}.</div>`
      : '');
  const stealVictoryRows = row(pct(baseVictory), 'Base chance')
    + (stealVictoryMod !== 0 ? sourceRows('artifact_steal_victory_modifier', signedPct) : NONE);
  const stealDefeatRows = row(pct(baseDefeat), 'Base chance')
    + (stealDefeatMod !== 0 ? sourceRows('artifact_steal_defeat_modifier', signedPct) : NONE);
  const siegeRows = sourceRows('enemy_siege_time_modifier', (v) => `-${(v * 100).toFixed(0)}%`)
    // The per-army checkbox only exists while the effect does — don't advertise it otherwise.
    + (siegeCorruption > 0
      ? '<div class="fx-note">Can be switched off per army — an army with the box unchecked serves the full siege.</div>'
      : '');
  const intel = (label, val) => row(label, val > 0 ? 'Active' : 'No', val > 0 ? 'fx-on' : 'fx-off');
  const spyRows = intel('Workshop intel (upgrades) visible in spy reports', effects.spy_workshop || 0)
    + intel('Artifact intel (artifact list) visible in spy reports', effects.spy_artifacts || 0)
    + intel('Ruler intel (name + level) visible in spy reports', effects.spy_ruler || 0)
    + intel('Queue intel (build + research) visible in spy reports', effects.spy_queues || 0);

  return `
    ${section('🕐', 'Travel Time', 'fx-h-travel', travelRows, fmtHoursMins(travelTotal))}
    ${section('⚔️', 'Siege Corruption', 'fx-h-siege', siegeRows, siegeCorruption > 0 ? `-${(siegeCorruption * 100).toFixed(0)}% enemy siege time` : 'No reduction')}
    ${section('🏆', 'Artifact Steal — Victory', 'fx-h-victory', stealVictoryRows, pct(baseVictory + stealVictoryMod))}
    ${section('💀', 'Artifact Steal — Defeat', 'fx-h-defeat', stealDefeatRows, pct(baseDefeat + stealDefeatMod))}
    ${section('🕵', 'Spy Capabilities', 'fx-h-spy', spyRows, '')}
    <div class="fx-footnote">
      <b>Culture &amp; Research Loot</b><br>
      A random share of the defender's culture is stolen, scaled by how much life they lost. Winning doubles the payout; attacking from a higher era halves it.<br>
      Research loot steals a random portion of progress from one of the defender's unfinished knowledge items — that progress is permanently lost.
    </div>`;
}
