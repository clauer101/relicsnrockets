/**
 * Rankings panel · Season tab — the end-of-season results: podium, the awards
 * (top three per category, with the player's own place), the longest artifact hold
 * and who reached each era first. Data: GET /api/season-results; ranking the values
 * against each other is lib/season_results.js.
 */

import { rest } from '../../../rest.js';
import { state } from '../../../state.js';
import { escHtml } from '../../../lib/html.js';
import { fmtRes, fmtSecs } from '../../../lib/format.js';
import { utcMs } from '../../../lib/game_state.js';
import { awardRows, artifactHoldRow, podium, eraFirstRows } from '../../../lib/season_results.js';
import { msgHtml } from './dock_panel.js';

const ORDINAL = { 2: '2nd', 3: '3rd' };

/** @param {HTMLElement} el  @param {{isAlive:()=>boolean}} ctx */
export function mountSeasonTab(el, ctx) {
  let current = true;
  rest.getSeasonResults().then((data) => {
    if (!current || !ctx.isAlive()) return;
    el.innerHTML = resultsHtml(data, state.auth?.uid ?? null);
  }).catch(() => {
    if (current && ctx.isAlive()) el.innerHTML = msgHtml('Season results are not available yet.');
  });
  return () => { current = false; };
}

function resultsHtml(data, myUid) {
  const empires = data?.empires || [];
  if (!empires.length) return '<p class="muted rk-empty">No data available.</p>';
  const number = data.season_number ?? 1;
  const head = data.season_title
    ? `<div class="season-res__label">Season ${number}</div><h3 class="season-res__title">${escHtml(data.season_title)}</h3>`
    : `<h3 class="season-res__title">Season ${number} Results</h3>`;
  const eras = eraFirstRows(data.era_firsts, data.era_order, myUid);
  const hold = artifactHoldRow(data.longest_single_artifact_holds, myUid);
  return `
    <div class="season-res">
      ${head}
      ${podiumHtml(podium(empires, data.season_podium))}
      <h4 class="season-res__h">Honorable Mentions</h4>
      <div class="season-res__awards">
        ${awardRows(empires, myUid).map(awardHtml).join('')}
        ${hold ? holdHtml(hold) : ''}
      </div>
      ${eras.length ? `<h4 class="season-res__h">First in Era</h4>
      <table class="rk-table"><tbody>${eras.map((r) => `<tr class="${r.isMe ? 'rk-row--self' : ''}"><td class="rk-left">${escHtml(r.era)}</td><td>${escHtml(r.empire)}${r.isMe ? ' ★' : ''}</td></tr>`).join('')}</tbody></table>` : ''}
      ${data.next_season_start ? `<p class="muted season-res__next">${nextSeasonText(data.next_season_start)}</p>` : ''}
    </div>`;
}

const joinNames = (names) => names.map(escHtml).join(' &amp; ');

function podiumHtml({ places, lines }) {
  return `
    <ol class="season-res__podium">${places.map((p) => `
      <li class="season-res__place season-res__place--${p.rank}">
        <span class="season-res__medal">${p.medal}</span>
        <span class="season-res__names">${joinNames(p.names)}</span>
        <span class="muted">${fmtRes(p.culture)} culture${p.isTeam ? ' (team)' : ''}</span>
      </li>`).join('')}
    </ol>
    ${lines.map((l) => `<p class="season-res__line">${escHtml(l.label)}: <b>${l.names.map(escHtml).join(', ')}</b> <span class="muted">(${fmtRes(l.value)})</span></p>`).join('')}`;
}

/** The places of one ranking below the winner, and the player's own standing. */
function subHtml(places, text, mineHtml) {
  return `${places.slice(1).map((p, i) => `<span class="season-res__sub">${ORDINAL[i + 2]}: ${text(p)}</span>`).join('')}${mineHtml}`;
}

const mineHtml = ({ place, position }, detail) => {
  if (place === 1) return '';
  if (place) return `<span class="season-res__mine">You: #${place}</span>`;
  return position ? `<span class="season-res__mine">You: #${position}${detail ? ` (${detail})` : ''}</span>` : '';
};

function awardHtml({ award, places, mine }) {
  const winners = places[0]?.items || [];
  const named = (e) => {
    const extra = award.nameExtra?.(e);
    return extra ? `${escHtml(e.name)} (${escHtml(extra)})` : escHtml(e.name);
  };
  const value = (p) => award.fmt(p.value, p.items[0]);
  const top = winners.length ? `${winners.map((e) => `<b>${named(e)}</b>`).join(', ')}: ${value(places[0])}` : '<span class="muted">—</span>';
  const sub = subHtml(places, (p) => `${p.items.map(named).join(', ')} (${value(p)})`,
    mineHtml(mine, mine.empire ? award.fmt(mine.empire[award.key] ?? 0, mine.empire) : ''));
  return `
    <div class="season-res__award">
      <span class="season-res__icon">${award.icon}</span>
      <span class="season-res__what">${escHtml(award.label)}<span class="muted season-res__desc">${escHtml(award.desc)}</span></span>
      <span class="season-res__who">${top}${sub}</span>
    </div>`;
}

function holdHtml({ places, mine }) {
  const row = (r) => `${escHtml(r.empire_name)} held <b>${escHtml(r.artifact_name)}</b>: ${fmtSecs(r.held_secs)}`;
  const sub = subHtml(places, (p) => p.items.map(row).join(', '),
    mineHtml(mine, mine.row ? row(mine.row) : ''));
  return `
    <div class="season-res__award">
      <span class="season-res__icon">📜</span>
      <span class="season-res__what">Longest Single Artifact Hold<span class="muted season-res__desc">The artifact held longest by a single empire without being stolen, across all players.</span></span>
      <span class="season-res__who">${places[0].items.map((r) => `<b>${row(r)}</b>`).join(', ')}${sub}</span>
    </div>`;
}

function nextSeasonText(iso) {
  const opts = { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' };
  return `The next season starts on <b>${escHtml(new Date(utcMs(iso)).toLocaleDateString('en-US', opts))}</b>. See you then!`;
}
