/**
 * Tech tree (Research panel, "Tech Tree" tab) — honeycomb design "TechTree C".
 *
 * Knowledge items are hexagons in rows that grow downward, grouped in era
 * bands. A lens row picks what the hexagons show (all unlocks, or only
 * buildings / towers / units / bonuses); the detail strip below the tree
 * names the selected item, its unlocks and the Research button. Selecting a
 * node highlights what it unlocks (gold) and what it needs (violet).
 *
 * Status, requirements, effects and effort are server values (items catalog +
 * summary); this module only lays them out. CSS: "Tech tree" in css/world.css.
 */

import { rest } from '../../../rest.js';
import { state } from '../../../state.js';
import { escHtml, escAttr } from '../../../lib/html.js';
import { ERA_ROMAN, ERA_LABEL_EN } from '../../../lib/eras.js';
import { fmtEffectsInline, fmtTowerEffects, fmtSecs, fmtStat, fmtEffort } from '../../../lib/format.js';
import { QUEUES, queueProgress, effortPct, completedAndExcluded } from '../../../lib/queue_progress.js';
import { isGameFrozen } from '../../../lib/game_state.js';
import { layoutTree, techStatus, unlocksOf, UNLOCK_TYPES } from '../../../lib/tech_layout.js';
import { ERA_YAML_TO_KEY } from '../../../lib/eras.js';
import { onStateEvents, apiCall } from './dock_panel.js';
import { renderUrl } from '../../../lib/render_image.js';
import { splashUrl } from '../../../lib/splash_image.js';

const NODE_W = 80;
const NODE_H = 92;
const PITCH_X = 88;
const PITCH_Y = 110;
const BAND_H = 34;
const MIN_WIDTH = 280;

/** Unlock categories: lens label, color (CSS custom property) and icon path. */
const TYPES = {
  x: { label: 'Bonus', color: '#9fc27a', icon: 'M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5 6.7 19.4l1.2-6L3.4 9.3l6-.7z' },
  b: { label: 'Build.', color: '#9fc3e0', icon: 'M4 20V10l8-6 8 6v10M9 20v-5h6v5' },
  w: { label: 'Towers', color: '#e46a5e', icon: 'M6 21h12M7 21V9h10v12M6 9V4h2.5v2h2V4h3v2h2V4H18v5' },
  u: { label: 'Units', color: '#e8b84a', icon: 'M14.5 4H20v5.5L9 20.5 6.5 18l11-11M4 17l3 3' },
};
const LENSES = [
  { id: 'all', label: 'All', color: '#efe4cc', icon: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z' },
  ...['b', 'w', 'u', 'x'].map((id) => ({ id, ...TYPES[id] })),
];

const STATUS = {
  done: { label: 'Researched', outer: '#6f8a52', inner: '#3f5430' },
  research: { label: 'Researching', outer: '#e8b84a', inner: '#c99a2e' },
  avail: { label: 'Available', outer: '#9a7a44', inner: '#1a140d' },
  excluded: { label: 'Excluded', outer: '#3a2c1c', inner: '#120d08' },
  locked: { label: 'Locked', outer: '#3a2c1c', inner: '#120d08' },
};
const SELECTED = '#f3dcae';
const UNLOCKS = '#e8b84a';
const NEEDS = '#a99bd6';

/** Selection and lens survive closing the panel. */
const ui = { sel: null, lens: 'all', unlock: null, detail: false };


const RES_ICON = { gold: '💰', culture: '🎭', life: '❤️' };

/** "💰 100 Gold, 🎭 5 Culture" */
function fmtCosts(costs) {
  return Object.entries(costs || {})
    .filter(([, v]) => v)
    .map(([r, v]) => `${RES_ICON[r] || ''} ${Math.round(v)} ${r.charAt(0).toUpperCase()}${r.slice(1)}`.trim())
    .join(', ');
}

/** Linked badges for catalog items (requirements, exclusions): a click jumps to the item. With `done`, only completed items are solid, the others muted. */
function badgesOf(ids, catalog, done = null) {
  const html = (ids || []).map((i) => {
    const info = catalog[i];
    const color = TYPES[UNLOCK_TYPES[info?.item_type]]?.color || '#e2c48a';
    const name = escHtml(info?.name || i);
    return info
      ? `<button type="button" class="tt-chip tt-chip--link ${done && !done.has(i) ? 'tt-chip--muted' : 'tt-chip--solid'}" data-goto="${escAttr(i)}" style="--c:${color}">${name}</button>`
      : `<span class="tt-chip" style="--c:#8a7a5c">${name}</span>`;
  }).join('');
  return html ? { html } : '';
}

/** Spawn-on-death map → "2× Rat, 1× Cart". */
function fmtSpawns(spawns, catalog) {
  return Object.entries(spawns || {})
    .filter(([, n]) => n > 0)
    .map(([i, n]) => `${n}× ${catalog[i]?.name || i}`)
    .join(', ');
}

/**
 * [label, value] rows with every relevant stat of a catalog entry: research,
 * building, tower or unit. Values are the server's (catalog + summary).
 */
function propRows(iid, catalog, summary) {
  const info = catalog[iid];
  const { completed: done } = completedAndExcluded(summary, catalog, ['completed_research', 'completed_buildings']);
  const era = ERA_LABEL_EN[ERA_YAML_TO_KEY[info.era]] || info.era || '';
  const rows = [['Era', era]];
  const type = info.item_type;
  if (type === 'knowledge' || type === 'building') {
    const q = type === 'knowledge' ? QUEUES.research : QUEUES.buildings;
    const speed = q.speedFn(summary);
    rows.push(['Duration', info.effort != null ? (speed > 0 ? fmtSecs(info.effort / speed) : fmtEffort(info.effort)) : '']);
    rows.push(['Costs', fmtCosts(info.costs)]);
    if (type === 'knowledge' && info.branch && info.branch !== 'main') rows.push(['Branch', `${info.branch_label || 'optional'} branch`]);
    rows.push(['Effects', fmtEffectsInline(info.effects, { labeled: true, tiles: info.boost_tiles })]);
    rows.push(['Requires', badgesOf(info.requirements, catalog, done)]);
    rows.push(['Excludes', badgesOf(info.excludes, catalog)]);
  } else if (type === 'structure') {
    rows.push(['Costs', fmtCosts(info.costs)]);
    rows.push(['Damage', info.damage != null ? `⚔️ ${fmtStat(info.damage)}` : '']);
    rows.push(['Range', info.range != null ? `🎯 ${fmtStat(info.range)} hex` : '']);
    rows.push(['Reload', info.reload_time_ms ? `⏱️ ${(info.reload_time_ms / 1000).toFixed(1)}s` : '']);
    rows.push(['Shot speed', info.shot_speed ? `${fmtStat(info.shot_speed)} hex/s` : '']);
    rows.push(['Shot type', info.shot_type && info.shot_type !== 'normal' ? info.shot_type : '']);
    rows.push(['Targets', info.select || '']);
    rows.push(['Class', info.tower_type || '']);
    rows.push(['Effects', fmtTowerEffects(info.effects)]);
    rows.push(['Requires', badgesOf(info.requirements, catalog, done)]);
  } else if (type === 'critter') {
    rows.push(['Class', [info.critter_type, info.is_boss ? 'boss' : ''].filter(Boolean).join(', ')]);
    rows.push(['Health', info.health != null ? `❤ ${fmtStat(info.health)}` : '']);
    rows.push(['Speed', info.speed != null ? `⚡ ${fmtStat(info.speed)}` : '']);
    rows.push(['Armour', info.armour ? `🛡 ${fmtStat(info.armour)}` : '']);
    rows.push(['Damage', info.damage != null ? `${fmtStat(info.damage)} life` : '']);
    rows.push(['Slots', info.slots != null ? fmtStat(info.slots) : '']);
    rows.push(['Spawn gap', info.time_between_ms ? `${(info.time_between_ms / 1000).toFixed(1)}s` : '']);
    rows.push(['Kill reward', info.value ? `💰 ${fmtStat(info.value)}` : '']);
    rows.push(['Captures', fmtCosts(info.capture)]);
    rows.push(['Bonus', fmtCosts(info.bonus)]);
    rows.push(['Spawns on death', fmtSpawns(info.spawn_on_death, catalog)]);
    rows.push(['Requires', badgesOf(info.requirements, catalog, done)]);
  }
  return rows.filter(([, v]) => v);
}

/** Description paragraph + stat grid of one catalog item. */
function infoHtml(iid, catalog, summary) {
  const info = catalog[iid];
  const rows = propRows(iid, catalog, summary);
  const render = renderUrl(info.model);
  const props = `<dl class="tt-detail__props">${rows.map(([k, v]) => `<dt>${escHtml(k)}</dt><dd${typeof v === 'object' ? ' class="tt-detail__badges"' : ''}>${typeof v === 'object' ? v.html : escHtml(v)}</dd>`).join('')}</dl>`;
  // The picture takes its height from the values beside it, so it never makes the strip longer
  return `${info.description ? `<p class="tt-detail__desc">${escHtml(info.description)}</p>` : ''}
    ${render ? `<div class="tt-detail__info">${props}<div class="tt-detail__render"><img src="${escAttr(render)}" alt=""></div></div>` : props}`;
}

/** Unlock entries of a knowledge item: its bonus, then buildings, towers, units. */
function itemsOf(iid, catalog, unlocks) {
  const bonus = fmtEffectsInline(catalog[iid]?.effects, { tiles: catalog[iid]?.boost_tiles });
  return [...(bonus ? [{ type: 'x', name: bonus }] : []), ...(unlocks[iid] || [])];
}

/** Progress of a research item: its stored remaining effort (started, active or paused). */
function researchProgress(summary, info, iid) {
  const q = QUEUES.research;
  return queueProgress(summary, info, iid, q.storedKey, q.speedFn);
}

/**
 * @param {HTMLElement} el  fills the whole tab body (flex column)
 * @returns {Function} cleanup
 */
export function mountTechTree(el) {
  let selMsg = '';
  let width = 0;
  let live = null; // { remainSecs, multiplier, fullEffort, pct, at } of the research shown in the detail strip

  el.innerHTML = `
    <div class="tt-lens" role="group" aria-label="Show unlocks"></div>
    <div class="tt-scroll"><div class="tt-canvas"></div></div>
    <div class="tt-detail"><div class="tt-detail__backdrop" aria-hidden="true"></div><div class="tt-detail__body"></div></div>`;
  const lensEl = el.querySelector('.tt-lens');
  const scrollEl = el.querySelector('.tt-scroll');
  const canvasEl = el.querySelector('.tt-canvas');
  const detailBox = el.querySelector('.tt-detail'); // holds the background, does not scroll
  const detailEl = el.querySelector('.tt-detail__body');

  // A tap on the selected research hides the details, another tap (on it or any other) brings them back
  const select = (iid) => {
    ui.detail = iid === ui.sel ? !ui.detail : true;
    ui.sel = iid;
    ui.unlock = null;
    selMsg = '';
    render();
  };

  const render = () => {
    const { summary, items } = state;
    if (!summary || !items) return;
    const catalog = items.catalog || {};
    const ctx = completedAndExcluded(summary, catalog, ['completed_research', 'completed_buildings']);
    const perRow = Math.max(1, Math.floor((width - 8) / PITCH_X));
    const eras = layoutTree(catalog, perRow);
    const all = eras.flatMap((e) => e.rows.flat());
    if (!all.length) {
      canvasEl.style.height = '';
      canvasEl.innerHTML = '<p class="muted tt-empty">No research available.</p>';
      return;
    }
    if (!ui.sel || !all.includes(ui.sel)) ui.sel = summary.research_queue || all.find((i) => techStatus(i, summary, items, ctx) === 'avail') || all[0];

    const unlocks = unlocksOf(catalog);
    const status = Object.fromEntries(all.map((i) => [i, techStatus(i, summary, items, ctx)]));
    // One clock for the active research: its tree node and the detail strip tick from the same snapshot
    const rq = summary.research_queue;
    const rqProg = rq && status[rq] === 'research' ? researchProgress(summary, catalog[rq], rq) : null;
    live = rqProg ? { ...rqProg, at: performance.now() } : null;

    // Positions: rows centered, bands above each era
    const pos = {};
    const bands = [];
    let y = 0;
    for (const { era, rows } of eras) {
      const ids = rows.flat();
      bands.push({ era, y, done: ids.filter((i) => status[i] === 'done').length, total: ids.length });
      y += BAND_H;
      for (const row of rows) {
        row.forEach((iid, i) => {
          pos[iid] = { x: Math.round(width / 2 + (i - (row.length - 1) / 2) * PITCH_X), y: y + NODE_H / 2 };
        });
        y += PITCH_Y;
      }
    }
    const height = y + 6;

    const sel = ui.sel;
    const outs = new Set(all.filter((i) => (catalog[i].requirements || []).includes(sel)));
    const ins = new Set((catalog[sel].requirements || []).filter((r) => pos[r]));
    const lens = ui.lens;

    const edges = [];
    for (const b of all) {
      for (const a of catalog[b].requirements || []) {
        if (!pos[a]) continue;
        const hi = a === sel ? 2 : b === sel ? 1 : 0;
        edges.push({ a, b, hi });
      }
    }
    edges.sort((m, n) => m.hi - n.hi);
    const edgeSvg = edges.map(({ a, b, hi }) => {
      const cls = hi === 2 ? 'tt-edge tt-edge--out' : hi === 1 ? 'tt-edge tt-edge--in' : 'tt-edge';
      return `<line class="${cls}" x1="${pos[a].x}" y1="${pos[a].y}" x2="${pos[b].x}" y2="${pos[b].y}"/>`;
    }).join('');

    const bandHtml = bands.map((bd, i) => {
      const h = (i + 1 < bands.length ? bands[i + 1].y : height) - bd.y;
      return `<div class="tt-band${i % 2 ? ' tt-band--alt' : ''}" style="top:${bd.y}px;height:${h}px"></div>
        <div class="tt-band__label" style="top:${bd.y + 6}px">
          <span class="tt-band__crest">${ERA_ROMAN[bd.era] || ''}</span>
          <span class="tt-band__name">${escHtml(ERA_LABEL_EN[bd.era] || bd.era)}</span>
          <span class="tt-band__rule"></span>
          <span class="tt-band__count">${bd.done} / ${bd.total}</span>
        </div>`;
    }).join('');

    const nodeHtml = all.map((iid) => {
      const info = catalog[iid];
      const st = status[iid];
      const list = itemsOf(iid, catalog, unlocks);
      const match = lens === 'all' ? list : list.filter((u) => u.type === lens);
      let outer = STATUS[st].outer;
      let dim = false;
      let glow = '';
      if (iid === sel) { outer = SELECTED; glow = 'tt-node--sel'; }
      else if (outs.has(iid)) { outer = UNLOCKS; glow = 'tt-node--out'; }
      else if (ins.has(iid)) { outer = NEEDS; glow = 'tt-node--in'; }
      else dim = st !== 'research'; // the active research always stays fully visible
      const faded = lens !== 'all' && match.length === 0 && iid !== sel && st !== 'research';

      let body;
      if (lens === 'all') {
        body = list.length
          ? `<span class="tt-node__icons">${list.map((u) => `<span class="tt-pip" style="--c:${TYPES[u.type].color}"><svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="${TYPES[u.type].color}" stroke-width="3" stroke-linejoin="round" aria-hidden="true"><path d="${TYPES[u.type].icon}"/></svg></span>`).join('')}</span>`
          : '<span class="tt-node__empty">–</span>';
      } else if (match.length) {
        const shown = match.slice(0, 2).map((u) => ({ name: u.name, c: TYPES[u.type].color }));
        if (match.length > 2) shown[1] = { name: `+${match.length - 1} more`, c: '#b8a582' };
        body = `<span class="tt-node__names">${shown.map((n) => `<span style="color:${n.c}">${escHtml(n.name)}</span>`).join('')}</span>`;
      } else body = '<span class="tt-node__empty">–</span>';

      // The frame shows progress while researching, and also for a started item that is paused
      const rp = st === 'research' || st === 'avail' ? researchProgress(summary, info, iid) : null;
      const frame = rp !== null && (st === 'research' || rp.wasStarted);
      const prog = Math.round(rp?.pct ?? 0);
      return `<button type="button" class="tt-node tt-node--${st} ${frame ? 'tt-node--frame' : ''} ${glow}" data-iid="${escAttr(iid)}"
        aria-label="${escAttr(`${info.name || iid}, ${STATUS[st].label.toLowerCase()}, ${list.length} unlocks`)}" aria-pressed="${iid === sel}"
        style="--p:${prog}%;left:${pos[iid].x - NODE_W / 2}px;top:${pos[iid].y - NODE_H / 2}px;opacity:${faded ? 0.25 : dim ? 0.5 : 1}">
        <span class="tt-hex"${frame ? '' : ` style="background:${outer}"`}></span>
        <span class="tt-hex tt-hex--in" style="background:${STATUS[st].inner}"></span>
        <span class="tt-node__name">${escHtml(info.name || iid)}</span>
        ${body}
      </button>`;
    }).join('');

    canvasEl.style.height = `${height}px`;
    canvasEl.innerHTML = `${bandHtml}<svg class="tt-edges" width="${width}" height="${height}" aria-hidden="true">${edgeSvg}</svg>${nodeHtml}`;
    canvasEl.querySelectorAll('.tt-node').forEach((n) => n.addEventListener('click', () => select(n.dataset.iid)));

    lensEl.innerHTML = LENSES.map((l) => `<button type="button" class="tt-lens__btn" data-lens="${l.id}" aria-pressed="${l.id === lens}"
      style="--c:${l.color}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="${l.color}" stroke-width="2.4" stroke-linejoin="round" aria-hidden="true"><path d="${l.icon}"/></svg>${l.label}</button>`).join('');
    lensEl.querySelectorAll('[data-lens]').forEach((b) => b.addEventListener('click', () => {
      ui.lens = b.dataset.lens;
      render();
    }));

    renderDetail(catalog, status[sel], unlocks, status[sel] === 'research' ? researchProgress(summary, catalog[sel], sel) : null);
  };

  /**
   * Picture behind the detail strip: the splash picture of research and buildings
   * (as in the building list), else the tower / unit picture, blown up and blurred.
   */
  const setDetailBg = (info) => {
    const splash = splashUrl(info);
    const render = splash ? '' : renderUrl(info.model);
    detailBox.classList.toggle('has-bg', !!splash);
    detailBox.classList.toggle('has-blur', !!render);
    if (splash || render) detailBox.style.setProperty('--item-bg', `url('${splash || render}')`);
  };

  const closeBtn = '<button type="button" class="tt-detail__close" data-close aria-label="Close details">&times;</button>';
  /** Jump to an item: research opens in the tree (scrolled into view), anything else in the detail strip. */
  const goTo = (iid) => {
    const info = state.items?.catalog?.[iid];
    if (!info) return;
    ui.detail = true;
    if (info.item_type === 'knowledge') {
      ui.sel = iid;
      ui.unlock = null;
      selMsg = '';
      render();
      const n = canvasEl.querySelector(`.tt-node[data-iid="${CSS.escape(iid)}"]`);
      if (n) scrollEl.scrollTo({ top: Math.max(0, n.offsetTop - scrollEl.clientHeight / 2 + NODE_H / 2), behavior: 'smooth' });
    } else {
      ui.unlock = iid;
      render();
    }
  };
  const bindClose = () => {
    detailEl.querySelector('[data-close]')?.addEventListener('click', () => {
      ui.detail = false;
      render();
    });
    detailEl.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => goTo(b.dataset.goto)));
  };

  const renderDetail = (catalog, st, unlocks, prog) => {
    detailBox.hidden = !ui.detail;
    if (!ui.detail) {
      detailEl.innerHTML = '';
      return;
    }
    if (ui.unlock && catalog[ui.unlock]) {
      renderUnlockDetail(catalog, ui.unlock);
      return;
    }
    ui.unlock = null;
    const pct = prog ? Math.round(prog.pct) : 0;
    const iid = ui.sel;
    const info = catalog[iid];
    const list = itemsOf(iid, catalog, unlocks);
    setDetailBg(info);
    const assumed = new Set([...completedAndExcluded(state.summary, catalog, ['completed_research', 'completed_buildings']).completed, iid]);
    const action = {
      avail: { label: 'Research', run: () => rest.buildItem(iid) },
      research: { label: 'Pause', run: () => rest.cancelResearch() },
    }[st];
    detailEl.innerHTML = `
      <div class="tt-detail__head">
        <span class="tt-detail__hex" style="background:${STATUS[st].outer}"></span>
        <span class="tt-detail__name">${escHtml(info.name || iid)}</span>
        <span class="tt-detail__state tt-detail__state--${st}">${STATUS[st].label}${prog ? ` · <span data-f="pct">${pct}</span> % · <span data-f="time">${fmtSecs(prog.remainSecs)}</span> left` : ''}</span>
        <span class="tt-detail__gap"></span>
        <button type="button" class="btn btn--sm${action ? ' btn--primary' : ''}" data-act ${action ? '' : 'disabled'}>${action ? action.label : STATUS[st].label}</button>
        ${closeBtn}
      </div>
      ${prog ? `<div class="tt-detail__bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span data-f="bar" style="width:${pct}%"></span></div>` : ''}
      ${infoHtml(iid, catalog, state.summary)}
      <div class="tt-detail__chips">
        ${list.length ? list.map((u) => {
          // Assuming the selected research is done: an item is solid once ALL its requirements are met, else muted
          const ready = !u.iid || (catalog[u.iid]?.requirements || []).every((r) => assumed.has(r));
          return `<${u.iid ? `button type="button" data-unlock="${escAttr(u.iid)}"` : 'span'} class="tt-chip${u.iid ? ' tt-chip--link' : ''} ${ready ? 'tt-chip--solid' : 'tt-chip--muted'}" style="--c:${TYPES[u.type].color}"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="${TYPES[u.type].color}" stroke-width="2.6" stroke-linejoin="round" aria-hidden="true"><path d="${TYPES[u.type].icon}"/></svg>${escHtml(u.name)}</${u.iid ? 'button' : 'span'}>`;
        }).join('') : '<span class="muted">Unlocks no items.</span>'}
      </div>
      <p class="overlay-msg text-danger">${escHtml(selMsg)}</p>`;
    bindClose();
    detailEl.querySelectorAll('[data-unlock]').forEach((chip) => chip.addEventListener('click', () => {
      ui.unlock = chip.dataset.unlock;
      render();
    }));
    const btn = detailEl.querySelector('[data-act]');
    if (action) {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await apiCall(action.run());
          await rest.getSummary();
        } catch (err) {
          selMsg = err.message;
          render();
        }
      });
    }
  };

  /** Detail strip of an unlocked building / tower / unit, with a back arrow to the tech. */
  const renderUnlockDetail = (catalog, iid) => {
    const info = catalog[iid];
    const type = TYPES[UNLOCK_TYPES[info.item_type]] || TYPES.x;
    setDetailBg(info);
    detailEl.innerHTML = `
      <div class="tt-detail__head">
        <button type="button" class="btn btn--sm tt-detail__back" data-back aria-label="Back to ${escAttr(catalog[ui.sel]?.name || ui.sel)}">←</button>
        <span class="tt-detail__name" style="color:${type.color}">${escHtml(info.name || iid)}</span>
        <span class="tt-detail__state">${type.label}</span>
        <span class="tt-detail__gap"></span>
        ${closeBtn}
      </div>
      ${infoHtml(iid, catalog, state.summary)}`;
    bindClose();
    detailEl.querySelector('[data-back]').addEventListener('click', () => {
      ui.unlock = null;
      render();
    });
  };

  // Layout width follows the panel (phone sheet vs. desktop slot)
  const measure = () => {
    const w = Math.max(MIN_WIDTH, scrollEl.clientWidth);
    if (w !== width) {
      width = w;
      canvasEl.style.width = `${w}px`;
      render();
    }
  };
  /** Live countdown of the research shown in the detail strip (same clock as the buildings/research dock). */
  const tickLive = () => {
    if (!live || isGameFrozen()) return;
    const elapsed = (performance.now() - live.at) / 1000;
    const remainSecs = Math.max(0, live.remainSecs - elapsed);
    const pct = live.multiplier > 0 ? effortPct(live.fullEffort, remainSecs * live.multiplier) : live.pct;
    canvasEl.querySelector('.tt-node--research')?.style.setProperty('--p', `${pct.toFixed(1)}%`);
    const field = (f) => detailEl.querySelector(`[data-f="${f}"]`);
    if (field('time')) {
      field('time').textContent = fmtSecs(remainSecs);
      field('pct').textContent = String(Math.floor(pct));
      field('bar').style.width = `${pct.toFixed(1)}%`;
    }
  };
  const timer = setInterval(tickLive, 1000);
  const ro = new ResizeObserver(measure);
  ro.observe(scrollEl);
  const off = onStateEvents(['state:summary', 'state:items'], () => {
    selMsg = '';
    if (width) render();
  });
  measure();
  // Bring the selected node into view on open
  requestAnimationFrame(() => {
    const n = canvasEl.querySelector('.tt-node--sel');
    if (n) scrollEl.scrollTop = Math.max(0, n.offsetTop - scrollEl.clientHeight / 2 + NODE_H / 2);
  });
  return () => {
    ro.disconnect();
    off();
    clearInterval(timer);
  };
}
