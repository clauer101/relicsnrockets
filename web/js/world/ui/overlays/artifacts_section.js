/**
 * Empire panel · Artifacts section — a card per owned artifact: picture, name,
 * description, effects and a marker while it is protected against theft.
 * Display only: all values come from the summary and the item catalog.
 */

import { state } from '../../../state.js';
import { fmtEffectRow } from '../../../lib/format.js';
import { artifactIconHtml } from '../../../lib/artifact_icon.js';
import { escHtml, escAttr } from '../../../lib/html.js';
import { onStateEvents, LOADING_HTML } from './dock_panel.js';

export function mountArtifactsSection(el) {
  let shown = '';

  const render = () => {
    const summary = state.summary;
    const catalog = state.items?.catalog;
    const html = summary && catalog ? listHtml(summary, catalog) : LOADING_HTML;
    // Summaries arrive often; only touch the DOM on a change so the pictures do not flicker
    if (html === shown) return;
    shown = html;
    el.innerHTML = html;
  };

  render();
  return onStateEvents(['state:summary', 'state:items'], render);
}

function listHtml(summary, catalog) {
  const owned = summary.artifacts || [];
  if (!owned.length) {
    return `<div class="emp-sub"><b>Artifacts</b></div>
      <p class="muted">You do not own any artifacts yet. Once any empire reaches Era III, relic bearers march on players: strike one down to win its artifact, or take one from another empire.</p>`;
  }
  const protectedMap = summary.artifact_protected || {};
  return `
    <div class="emp-sub"><b>Artifacts</b> <span class="muted">${owned.length} owned · their effects apply while you hold them</span></div>
    <div class="artifact-grid">
      ${owned.map((iid) => cardHtml(iid, catalog[iid] || {}, protectedMap[iid])).join('')}
    </div>`;
}

function cardHtml(iid, item, isProtected) {
  const name = item.name || iid;
  const effects = Object.entries(item.effects || {}).map(([k, v]) => fmtEffectRow(k, v)).join('');
  return `
    <article class="artifact-card${isProtected ? ' is-protected' : ''}">
      ${item.image ? `<img class="artifact-card__img" src="/${escAttr(item.image)}" alt="${escAttr(name)}" loading="lazy">` : ''}
      <div class="artifact-card__body">
        <h3 class="artifact-card__name">${escHtml(name)}</h3>
        ${isProtected ? `<div class="artifact-card__protected">${artifactIconHtml({ isProtected: true, size: 14 })} Protected · cannot be stolen yet</div>` : ''}
        ${item.description ? `<p class="artifact-card__desc">${escHtml(item.description)}</p>` : ''}
        ${effects ? `<div class="artifact-card__effects">${effects}</div>` : ''}
      </div>
    </article>`;
}
