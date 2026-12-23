/**
 * Overlay of a placed building (click on one of its tiles): state, costs, build
 * progress and effects, the era next to the title and Build to continue an unfinished building.
 *
 * Every value is a server value (items.catalog / items.buildings, summary).
 */

import { state as store } from '../../../state.js';
import { rest } from '../../../rest.js';
import { escHtml, escAttr } from '../../../lib/html.js';
import { ERA_ROMAN, ERA_YAML_TO_KEY } from '../../../lib/eras.js';
import { fmtRes, fmtSecs, fmtBuffed, fmtEffectLabel, fmtEffectRow, fmtEffectValue } from '../../../lib/format.js';
import { QUEUES, queueProgress, goldDiscount, discountedCost } from '../../../lib/queue_progress.js';
import { icon } from '../icons.js';
import { apiCall, onStateEvents } from './dock_panel.js';

const RES_ICON = { gold: 'gold', culture: 'culture', life: 'life' };

/** Catalog entry of the building; the item list carries the same fields plus the live ones. */
function infoOf(iid) {
  return { ...store.items?.catalog?.[iid], ...store.items?.buildings?.[iid] };
}

/**
 * Small line under a summed effect: what each building contributes to it — the
 * building itself and the buildings it replaced (server `effect_sources`).
 * Empty when the building alone grants the effect.
 */
function effectSourcesHtml(sources, key) {
  const parts = (sources || []).filter(([, fx]) => key in fx);
  if (parts.length < 2) return '';
  const text = parts.map(([src, fx]) => `${escHtml(nameOf(src))} ${escHtml(fmtEffectValue(key, fx[key]))}`).join(' · ');
  return `<div class="building-effect-sources">${text}</div>`;
}

/** Effect row; a value raised by a neighbor's boost (server `boosts`) is marked. */
function effectRowHtml(key, value, boosted, tiles) {
  if (boosted === undefined) return fmtEffectRow(key, value, tiles);
  return `<span class="tt-dp-label">${escHtml(fmtEffectLabel(key))}:</span>${fmtBuffed(escHtml(fmtEffectValue(key, boosted)))}`;
}

function nameOf(iid) {
  return store.items?.catalog?.[iid]?.name || iid;
}

function progressOf(iid, info) {
  const q = QUEUES.buildings;
  return queueProgress(store.summary, info, iid, q.storedKey, q.speedFn);
}

/** Construction state: done, being built, or paused. */
function constructionOf(iid) {
  const remaining = store.summary?.buildings?.[iid] ?? 0;
  if (remaining <= 0) return { done: true, active: false, label: 'Completed' };
  const active = store.summary?.[QUEUES.buildings.queueKey] === iid;
  return { done: false, active, label: active ? 'Under construction' : 'Paused' };
}

/** Costs with resource icons; the gold of a started building is already paid (struck through). */
function costsHtml(info, wasStarted) {
  const discount = goldDiscount(store.summary, 'buildings');
  const have = store.summary?.resources || {};
  return Object.entries(info.costs || {}).map(([res, cost]) => {
    const c = discountedCost(res, cost, discount);
    const paid = wasStarted && res === 'gold';
    const short = !paid && (have[res] || 0) < c;
    return `<span class="cost${short ? ' text-danger' : ''}${paid ? ' cost--paid' : ''}" title="${escAttr(res)}">${RES_ICON[res] ? icon(RES_ICON[res], { size: 15 }) : escHtml(res)} ${fmtRes(c)}</span>`;
  }).join('');
}

/**
 * @param {import('../overlay_manager.js').OverlayManager} overlays
 * @param {import('../../controllers/editor.js').EditorController} editor
 */
export function registerBuildingOverlay(overlays, editor) {
  overlays.register('building', {
    title: 'Building',
    mount(body, { q, r, iid: given }, ctl) {
      const iid = given ?? editor.state.getTile(q, r)?.iid;
      if (!iid) return undefined;
      ctl.setTitle(nameOf(iid));
      const era = ERA_ROMAN[ERA_YAML_TO_KEY[infoOf(iid).era]];
      if (era) {
        const badge = document.createElement('span');
        badge.className = 'era-badge';
        badge.textContent = era;
        body.closest('.overlay')?.querySelector('.overlay__title')?.append(' ', badge);
      }

      const render = () => {
        const info = infoOf(iid);
        const state = constructionOf(iid);
        const prog = progressOf(iid, info);
        const pct = state.done ? 100 : Math.floor(prog.pct);
        const boost = store.summary?.boosts?.buildings?.[iid];
        let effects = Object.entries(info.effects || {})
          .map(([k, v]) => effectRowHtml(k, v, boost?.effects[k], info.boost_tiles) + effectSourcesHtml(info.effect_sources, k)).join('');
        if (boost) {
          effects += `<span class="tt-dp-label">⬆ Boosted by ${escHtml(boost.sources.map(nameOf).join(', '))}:</span>`
            + fmtBuffed(`+${Math.round(boost.value * 100)}%`);
        }
        const costs = costsHtml(info, prog.wasStarted && !state.done);
        let action = '';
        if (!state.done && !state.active) action = '<button type="button" class="btn btn--primary btn--block" data-action="build">Build</button>';
        else if (!state.done) action = '<button type="button" class="btn btn--block" data-action="pause">Pause</button>';
        body.innerHTML = `
          <div class="building-status">
            <span class="status-badge status-badge--${state.done ? 'done' : 'available'}">${escHtml(state.label)}</span>
            ${costs ? `<span class="building-costs">${costs}</span>` : ''}
          </div>
          ${info.description ? `<p class="muted building-desc">${escHtml(info.description)}</p>` : ''}
          <div class="building-progress">
            <div class="queue-active__line"><span class="muted">Build time</span>
              <span>${state.done ? 'Done' : `${escHtml(fmtSecs(prog.remainSecs))} left · ${pct} %`}</span></div>
            <div class="bar bar--buildings"><span class="bar__fill" style="width:${pct}%"></span></div>
          </div>
          ${effects ? `<div class="building-effects"><div class="building-props">${effects}</div></div>` : ''}
          <p class="overlay-msg" data-msg></p>
          ${action}`;

        body.querySelector('[data-action="build"]')?.addEventListener('click', (ev) => act(ev.currentTarget, () => rest.buildItem(iid)));
        body.querySelector('[data-action="pause"]')?.addEventListener('click', (ev) => act(ev.currentTarget, () => rest.cancelBuild()));
      };

      /** Run a queue action; the refreshed summary re-renders the overlay. */
      const act = async (btn, action) => {
        btn.disabled = true;
        try {
          await apiCall(action());
          await rest.getSummary();
        } catch (err) {
          btn.disabled = false;
          const msg = body.querySelector('[data-msg]');
          msg.textContent = err.message;
          msg.classList.add('text-danger');
        }
      };

      render();
      const off = onStateEvents(['state:summary', 'state:items'], render);
      const timer = setInterval(() => { // the countdown of a building that is being built
        if (constructionOf(iid).active) render();
      }, 1000);
      return () => {
        off();
        clearInterval(timer);
      };
    },
  });
}
