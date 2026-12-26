/**
 * Buildings and Research panels (dock) — the build and research queues in the HUD
 * panel slot: the active item with progress and Pause, then the startable
 * items with costs, duration and effects.
 *
 * Status, progress and cost discount come from lib/queue_progress.js ; costs and effort are server values.
 */

import { state } from '../../../state.js';
import { rest } from '../../../rest.js';
import { escHtml, escAttr } from '../../../lib/html.js';
import { ERA_ROMAN, ERA_YAML_TO_KEY } from '../../../lib/eras.js';
import { fmtRes, fmtSecs, formatEffect } from '../../../lib/format.js';
import { isGameFrozen } from '../../../lib/game_state.js';
import {
  QUEUES, queueProgress, effortPct, goldDiscount, discountedCost,
  completedAndExcluded, queueItemStatus, sortedQueueEntries,
} from '../../../lib/queue_progress.js';
import { splashUrl } from '../../../lib/splash_image.js';
import { renderUrl } from '../../../lib/render_image.js';
import { boostMapSvg, boostKind } from '../../../lib/boost_tiles_svg.js';
import { icon } from '../icons.js';
import { registerDockPanel, apiCall, onStateEvents, LOADING_HTML } from './dock_panel.js';
import { mountTechTree } from './techtree_view.js';
import { placementBridge } from '../../state/placement_bridge.js';
import { towerCardsHtml, bindTowerCards, bindOpenLinks } from './place_menu.js';
import { buildSwitchHtml, wireBuildSwitch } from './build_switch.js';

const PANELS = {
  buildings: {
    title: 'Buildings', action: 'Build', verb: 'Building', empty: 'No buildings available.',
    barClass: 'bar--buildings', cancel: () => rest.cancelBuild(),
  },
  research: {
    title: 'Research', action: 'Research', verb: 'Researching',
    empty: 'No research possible — build a Fire Place first.',
    barClass: 'bar--research', cancel: () => rest.cancelResearch(),
  },
};
/** Splash image of an item as the box background . */
function splash(info) {
  const url = splashUrl(info);
  if (!url) return { cls: '', style: '' };
  return { cls: ' has-bg', style: ` style="--item-bg:url('${escAttr(url)}')"` };
}

const RES_ICON = { gold: 'gold', culture: 'culture', life: 'life' };
const TICK_MS = 1000;

/** @param {import('../overlay_manager.js').OverlayManager} overlays */
export function registerQueuePanels(overlays) {
  registerDockPanel(overlays, 'buildings', { title: PANELS.buildings.title, mount: (body) => mountBuildingsDock(body, overlays) });
  registerDockPanel(overlays, 'research', { title: PANELS.research.title, mount: mountResearchPanel });
}

/** Buildings dock: Buildings | Towers switch on top. */
function mountBuildingsDock(body, overlays) {
  body.innerHTML = `${buildSwitchHtml('buildings')}<div data-build-body></div>`;
  const inner = body.querySelector('[data-build-body]');
  let cleanup = null;
  const show = (id) => {
    cleanup?.();
    cleanup = id === 'towers' ? mountTowerChoice(inner, overlays) : mountQueuePanel(inner, 'buildings', overlays);
  };
  wireBuildSwitch(body, show);
  show('buildings');
  return () => cleanup?.();
}

/** Towers tab: tower cards; a click starts the placement like a building (ghost to drag, or the tapped tile). */
function mountTowerChoice(body, overlays) {
  const render = () => {
    body.innerHTML = `<p class="muted">Pick a tower, then tap an empty tile of your territory.</p>${towerCardsHtml()}`;
    bindTowerCards(body, (iid) => {
      overlays.close('buildings');
      placementBridge.start(iid);
    });
    bindOpenLinks(body, overlays);
  };
  render();
  return onStateEvents(['state:summary', 'state:items'], render);
}

/**
 * Research: the tech tree once the empire has unlocked it; before that the
 * plain list of startable research (the tree is the only way to start more
 * once it is available).
 */
function mountResearchPanel(body) {
  if ((state.summary?.effects?.enable_techtree ?? 0) > 0) {
    body.classList.add('overlay__body--fill');
    return mountTechTree(body);
  }
  return mountQueuePanel(body, 'research');
}

/**
 * @param {'buildings'|'research'} name
 * @param {import('../overlay_manager.js').OverlayManager} overlays  (the Buildings panel closes itself when a placement starts)
 */
function mountQueuePanel(body, name, overlays) {
  const q = QUEUES[name];
  const panel = PANELS[name];
  let showDone = false;
  let active = null; // { remainSecs, multiplier, fullEffort, at }
  let deniedIid = null; // Build clicked without enough resources: its row shows what is missing

  const render = () => {
    const { summary, items } = state;
    if (!summary || !items) {
      body.innerHTML = LOADING_HTML;
      return;
    }
    const itemMap = items[q.categoryKey] || {};
    const activeIid = summary[q.queueKey] || null;
    const { completed, excluded } = completedAndExcluded(summary, items.catalog || {}, q.completedKeys);
    const discount = goldDiscount(summary, q.categoryKey);
    let entries = sortedQueueEntries(itemMap, activeIid)
      .map(([iid, info]) => ({ iid, info, status: queueItemStatus(iid, { completed, excluded, activeIid }) }));
    // The active item has its own box on top: it is not listed a second time
    entries = entries.filter((e) => e.status !== 'in-progress');
    if (!showDone) entries = entries.filter((e) => e.status === 'available');

    const placement = name === 'buildings' ? placementBridge.active : null;
    const act = activeIid ? itemMap[activeIid] : null;
    const prog = act ? queueProgress(summary, act, activeIid, q.storedKey, q.speedFn) : null;
    active = prog ? { ...prog, at: performance.now() } : null;

    body.innerHTML = `
      ${act ? `
      <div class="queue-active${splash(act).cls}" data-active="${escAttr(activeIid)}"${splash(act).style}>
        <div class="queue-active__line"><span><span class="muted">${panel.verb} ·</span> <b>${escHtml(act.name || activeIid)}</b></span><span data-f="pct"></span></div>
        <div class="bar bar--${name}"><span class="bar__fill" data-f="bar"></span></div>
        <div class="queue-active__line"><span class="muted" data-f="time"></span>
          <button type="button" class="btn btn--sm" data-action="pause">Pause</button></div>
      </div>` : `<p class="muted queue-idle">Nothing in progress.</p>`}
      ${name === 'buildings' ? unplacedHtml(summary, items, placement) : ''}
      <label class="check"><input type="checkbox" data-show-done ${showDone ? 'checked' : ''} /> Show completed &amp; excluded</label>
      ${entries.length ? `<ul class="queue-list">${entries.map((e) => itemHtml(e, summary, q, panel, discount, placement)).join('')}</ul>`
        : act ? '' : `<p class="muted">${escHtml(panel.empty)}</p>`}`;
    showShortage();
    tick();

    body.querySelectorAll('[data-action="place"]').forEach((btn) => btn.addEventListener('click', () => {
      placementBridge.start(btn.dataset.iid, { moving: true });
      overlays.close('buildings');
    }));
    body.querySelector('[data-show-done]').addEventListener('change', (ev) => {
      showDone = ev.target.checked;
      render();
    });
    body.querySelector('[data-action="pause"]')?.addEventListener('click', (ev) =>
      run(ev.currentTarget, body.querySelector('.queue-active'), panel.cancel));
    body.querySelectorAll('[data-action="start"]').forEach((btn) => btn.addEventListener('click', () => {
      const row = btn.closest('.queue-item');
      // A building that was never started needs a tile: it is placed on the map first
      if (name === 'buildings' && summary.buildings?.[btn.dataset.iid] == null) {
        deniedIid = btn.dataset.iid;
        if (!showShortage()) startPlacement(btn.dataset.iid, row);
      }
      else run(btn, row, () => rest.buildItem(btn.dataset.iid));
    }));
  };

  /**
   * Write the "not enough …" error into the denied row. Runs on every render, so
   * it survives summary updates and disappears once the resources suffice.
   * @returns {boolean} true if something is missing
   */
  const showShortage = () => {
    const info = state.items?.[q.categoryKey]?.[deniedIid];
    if (!info) return false;
    const res = state.summary.resources || {};
    const missing = missingCosts(info, state.summary, goldDiscount(state.summary, q.categoryKey))
      .map(([r, cost]) => `Not enough ${r} (need ${fmtRes(cost)}, have ${fmtRes(res[r] || 0)}).`);
    const msg = body.querySelector(`.queue-item[data-iid="${CSS.escape(deniedIid)}"] [data-msg]`);
    if (msg) {
      msg.textContent = missing.join(' ');
      msg.classList.toggle('text-danger', missing.length > 0);
    }
    return missing.length > 0;
  };

  const startPlacement = (iid, row) => {
    if (!placementBridge.ready) {
      const msg = row?.querySelector('[data-msg]');
      if (msg) {
        msg.textContent = 'The map is not ready yet.';
        msg.classList.add('text-danger');
      }
      return;
    }
    placementBridge.start(iid);
    overlays.close('buildings'); // the panel would cover part of the map the building is placed on
  };

  const tick = () => {
    const el = body.querySelector('.queue-active');
    if (!el || !active) return;
    const elapsed = isGameFrozen() ? 0 : (performance.now() - active.at) / 1000;
    const remainSecs = Math.max(0, active.remainSecs - elapsed);
    const pct = active.multiplier > 0 ? effortPct(active.fullEffort, remainSecs * active.multiplier) : active.pct;
    el.querySelector('[data-f="pct"]').textContent = `${Math.floor(pct)} %`;
    el.querySelector('[data-f="bar"]').style.width = `${pct.toFixed(1)}%`;
    el.querySelector('[data-f="time"]').textContent = `${fmtSecs(remainSecs)} left`;
  };

  const off = onStateEvents(['state:summary', 'state:items'], render);
  const offPlacement = placementBridge.on(render);
  const timer = setInterval(tick, TICK_MS);
  render();
  return () => {
    off();
    offPlacement();
    clearInterval(timer);
  };
}

/** Run a queue action; on success the refreshed summary re-renders the panel. */
async function run(btn, row, action) {
  const msg = row?.querySelector('[data-msg]');
  btn.disabled = true;
  try {
    await apiCall(action());
    await rest.getSummary();
  } catch (err) {
    btn.disabled = false;
    if (msg) {
      msg.textContent = err.message;
      msg.classList.add('text-danger');
    }
  }
}

/**
 * Buildings that were completed before placement existed and still have no tile.
 * They keep working; placing one is free (and needed before a successor can be built on it).
 */
function unplacedHtml(summary, items, placement) {
  const builtOver = new Set(summary.built_over_buildings || []); // replaced by a successor: never placed again
  const iids = Object.entries(summary.buildings || {})
    .filter(([iid, remaining]) => remaining <= 0 && items.catalog?.[iid]?.placement === 'tile' && !placementBridge.placed.has(iid)
      && !builtOver.has(iid))
    .map(([iid]) => iid);
  if (!iids.length) return '';
  const lock = placement ? ' disabled title="Finish placing the current building first"' : '';
  return `
    <div class="queue-unplaced">
      <p class="muted">Not placed on the map</p>
      <ul class="queue-list">${iids.map((iid) => `
        <li class="queue-item queue-item--completed">
          <div class="queue-item__head">
            <span class="queue-item__name">${escHtml(items.catalog[iid].name || iid)}</span>
            ${placement?.iid === iid
    ? '<span class="status-badge status-badge--placing">PLACING</span>'
    : `<button type="button" class="btn btn--sm" data-action="place" data-iid="${escAttr(iid)}"${lock}>Place</button>`}
          </div>
        </li>`).join('')}</ul>
    </div>`;
}

/** @returns {Array<[string, number]>} the resources (with their cost) the empire has too little of */
function missingCosts(info, summary, discount) {
  const res = summary.resources || {};
  return Object.entries(info.costs || {})
    .map(([r, cost]) => [r, discountedCost(r, cost, discount)])
    .filter(([r, cost]) => (res[r] || 0) < cost);
}

/**
 * Note on a building that can only be placed on top of its predecessor (`builds_on`;
 * one of them is enough). Started buildings have their tile already; walls take none.
 */
function buildsOnHtml(iid, info, summary) {
  if (info.placement !== 'tile' || !info.builds_on?.length || summary.buildings?.[iid] != null) return '';
  const names = info.builds_on.map((pred) => state.items?.catalog?.[pred]?.name || pred).join(' or ');
  return `<div class="queue-item__builds-on">Must be built on top of: <b>${escHtml(names)}</b></div>`;
}

function itemHtml({ iid, info, status }, summary, q, panel, discount, placement) {
  const res = summary.resources || {};
  const prog = queueProgress(summary, info, iid, q.storedKey, q.speedFn);
  const costs = Object.entries(info.costs || {}).map(([r, cost]) => {
    const c = discountedCost(r, cost, discount);
    const short = (res[r] || 0) < c;
    const paid = prog.wasStarted && r === 'gold';
    return `<span class="cost${short ? ' text-danger' : ''}${paid ? ' cost--paid' : ''}" title="${escAttr(r)}">${RES_ICON[r] ? icon(RES_ICON[r], { size: 13 }) : escHtml(r)} ${fmtRes(c)}</span>`;
  }).join('');
  const era = info.era ? ERA_ROMAN[ERA_YAML_TO_KEY[info.era]] || '' : '';
  // Buildings list only their own effects (first source), not those inherited from predecessors
  const effects = Object.entries(info.effect_sources?.[0]?.[1] ?? info.effects ?? {})
    .map(([k, v]) => `<li>${escHtml(formatEffect(k, v, info.boost_tiles))}</li>`)
    .join('');
  const unlocks = (info.unlocks || []).map((u) => u.name || u.iid).join(', ');
  let action = `<span class="status-badge status-badge--${status}">${status}</span>`;
  if (status === 'available' && placement?.iid === iid) {
    action = '<span class="status-badge status-badge--placing">PLACING</span>';
  } else if (status === 'available') {
    // One placement at a time: the other Build buttons wait
    const lock = placement ? ' disabled title="Finish placing the current building first"' : '';
    // Muted, but still clickable: the click says what is missing. Started buildings are paid for.
    const muted = panel === PANELS.buildings && summary.buildings?.[iid] == null && missingCosts(info, summary, discount).length
      ? ' aria-disabled="true"' : '';
    action = `<button type="button" class="btn btn--sm btn--primary" data-action="start" data-iid="${escAttr(iid)}"${lock}${muted}>${panel.action}</button>`;
  }
  // Partly progressed but not active: paused, its progress stays visible
  const paused = status === 'available' && prog.wasStarted
    ? `<div class="queue-item__paused"><div class="queue-item__meta"><span class="muted">⏸ paused</span><span>${Math.floor(prog.pct)} %</span></div><div class="bar ${panel.barClass}"><span class="bar__fill" style="width:${prog.pct.toFixed(1)}%"></span></div></div>`
    : '';
  // Buildings: the picture also sits beside the text (like the tower details of the tech tree), with the boosted tiles left of it
  const media = panel === PANELS.buildings ? mediaHtml(info) : '';
  const bg = splash(info);
  return `
    <li class="queue-item queue-item--${status}${media ? ' queue-item--media' : ''}${bg.cls}" data-iid="${escAttr(iid)}"${bg.style}>
      <div class="queue-item__body">
      <div class="queue-item__head">
        <span class="queue-item__name">${escHtml(info.name || iid)}${era ? ` <span class="era-badge">${era}</span>` : ''}${info.advances_era ? ' <span class="status-badge status-badge--era">New era</span>' : ''}</span>
        ${action}
      </div>
      ${info.description ? `<div class="queue-item__desc muted">${escHtml(info.description)}</div>` : ''}
      <div class="queue-item__meta">${costs}<span class="muted">${fmtSecs(prog.remainSecs)}</span></div>
      ${buildsOnHtml(iid, info, summary)}
      ${paused}
      ${effects ? `<ul class="queue-item__effects muted">${effects}</ul>` : ''}
      ${unlocks ? `<div class="queue-item__unlocks">Unlocks: <b>${escHtml(unlocks)}</b></div>` : ''}
      <p class="overlay-msg" data-msg></p>
      </div>
      ${media}
    </li>`;
}

/** Picture slot of a building: its new picture, until it has one the splash picture; the boosted tiles stand left of it. */
function mediaHtml(info) {
  const url = renderUrl(info.model) || splashUrl(info);
  if (!url) return '';
  const map = boostMapSvg(info.footprint, info.boost_cells, boostKind(info.effects));
  return `<div class="queue-item__media">${map}<div class="queue-item__pic"><img src="${escAttr(url)}" alt="" loading="lazy"></div></div>`;
}
