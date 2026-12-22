/**
 * Rankings panel (ribbon button) — the leaderboards of the classic app in one
 * dock panel: Empires (known empires by culture, alliance blocks, attack
 * shortcut), Stats (sortable battle statistics), Eternal (all-time culture
 * across every season) and Trophies (the empire's achievements, trophies_tab.js). Ranks, culture and statistics are server values.
 * CSS: "Rankings" in css/world.css.
 */

import { artifactIconHtml } from '../../../lib/artifact_icon.js';
import { rest } from '../../../rest.js';
import { state } from '../../../state.js';
import { escHtml, escAttr } from '../../../lib/html.js';
import { fmtEffort } from '../../../lib/format.js';
import { registerDockPanel, LOADING_HTML, msgHtml } from './dock_panel.js';
import { setArmyTarget } from './army_panel.js';
import { mountTrophiesTab } from './trophies_tab.js';
import { mountSeasonTab } from './season_tab.js';
import { seasonPhase } from '../../../lib/season_notice.js';

const TABS = [
  { id: 'empires', label: 'Empires', mount: mountEmpires },
  { id: 'stats', label: 'Stats', mount: mountStats },
  { id: 'eternal', label: 'Eternal', mount: mountEternal },
  { id: 'trophies', label: 'Trophies', mount: mountTrophiesTab },
];
/** Only between the end of the rally and the wipe: the endpoint serves live per-empire numbers. */
const SEASON_TAB = { id: 'season', label: 'Season', mount: mountSeasonTab };

/** Selected tab and stats sort order — kept across panel opens. */
const ui = { tab: TABS[0].id, sortKey: 'critters_killed', sortDir: 'desc' };

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];

/** @param {import('../overlay_manager.js').OverlayManager} overlays */
export function registerRankingsPanel(overlays) {
  registerDockPanel(overlays, 'rankings', {
    title: 'Rankings',
    mount: (body, params) => mountRankings(body, overlays, params),
  });
}

function mountRankings(body, overlays, params = {}) {
  const tabs = seasonPhase(state.summary) === 'over' ? [...TABS, SEASON_TAB] : TABS;
  if (params.tab) ui.tab = params.tab;
  if (!tabs.some((t) => t.id === ui.tab)) ui.tab = TABS[0].id;
  body.innerHTML = `
    <div class="segmented" role="tablist" aria-label="Rankings">
      ${tabs.map((t) => `<button type="button" role="tab" class="segmented__btn" data-tab="${t.id}">${t.label}</button>`).join('')}
    </div>
    <div class="rk-body" role="tabpanel" data-tab-body></div>`;
  body.classList.add('overlay__body--fill');
  const tabBody = body.querySelector('[data-tab-body]');
  let alive = true;
  let cleanup = null;
  let empires = null; // one /api/empires fetch shared by Empires and Stats

  const loadEmpires = () => (empires ||= rest.getEmpires().then((r) => r.empires || []));
  const ctx = { overlays, loadEmpires, isAlive: () => alive };

  const show = (id) => {
    cleanup?.();
    ui.tab = id;
    body.querySelectorAll('[data-tab]').forEach((b) => {
      const on = b.dataset.tab === id;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
    });
    tabBody.innerHTML = LOADING_HTML;
    cleanup = tabs.find((t) => t.id === id).mount(tabBody, ctx) || null;
  };
  body.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => show(b.dataset.tab)));
  show(ui.tab);
  return () => {
    alive = false;
    cleanup?.();
  };
}

/** Fetch, then render unless the tab or panel was closed meanwhile. */
function load(el, ctx, fetcher, render) {
  let current = true;
  fetcher().then((data) => {
    if (!current || !ctx.isAlive()) return;
    render(data);
  }).catch((err) => {
    if (current && ctx.isAlive()) el.innerHTML = msgHtml(err.message);
  });
  return () => { current = false; };
}

/** Scroll the player's own row to the middle of the list. */
function centerSelf(scrollEl, selector) {
  const self = scrollEl.querySelector(selector);
  if (!self) return;
  requestAnimationFrame(() => {
    scrollEl.scrollTop = Math.max(0, self.offsetTop - scrollEl.clientHeight / 2 + self.clientHeight / 2);
  });
}

// ── Empires ──────────────────────────────────────────────────────────

function medals(e) {
  const place = { 1: '🥇', 2: '🥈', 3: '🥉' }[e.season_place] || '';
  return `${e.is_bot ? ' 🤖' : ''}${place ? ` ${place}` : ''}${e.past_champion ? ' 🎖️' : ''}`;
}

function artifacts(e) {
  const total = e.artifact_count || 0;
  if (!total) return '';
  const safe = e.artifact_protected_count || 0;
  const marks = artifactIconHtml({ isProtected: true, size: 18 }).repeat(safe) + artifactIconHtml({ size: 18 }).repeat(total - safe);
  return `<span class="rk-art" title="${total} artifacts, ${safe} protected">${marks}</span>`;
}

function empireRow(e, i, list, armyEnabled) {
  const gid = e.alliance_group_id;
  const ally = gid == null ? ''
    : ` rk-row--ally${list[i - 1]?.alliance_group_id !== gid ? ' rk-row--ally-top' : ''}${list[i + 1]?.alliance_group_id !== gid ? ' rk-row--ally-bottom' : ''}`;
  const culture = e.resources?.culture ?? e.culture ?? 0;
  const attack = armyEnabled && e.can_attack
    ? `<button type="button" class="rk-act rk-act--attack" data-attack="${escAttr(e.name)}" aria-label="Attack ${escAttr(e.name)}" title="Attack">⚔</button>` : '';
  const detail = e.is_self ? ''
    : `<button type="button" class="rk-act${e.alliance_status === 'pending_received' ? ' rk-act--alert' : ''}" data-empire="${Number(e.uid)}"
        aria-label="${escAttr(e.name)} details" title="${e.alliance_status === 'pending_received' ? 'Alliance request received' : 'Details'}">🏰</button>`;
  return `<li class="rk-row${e.is_self ? ' rk-row--self' : ''}${ally}">
    <span class="rk-rank">${i + 1}</span>
    <span class="rk-dot${e.online ? ' rk-dot--on' : ''}" title="${e.online ? 'Online' : 'Offline'}"></span>
    <div class="rk-main">
      <div class="rk-name">${escHtml(e.name)} <span class="rk-era">${ROMAN[(e.era || 1) - 1] || ''}</span>${e.is_self ? ' ★' : ''}
        ${e.username ? `<span class="muted">(${escHtml(e.username)}${medals(e)})</span>` : ''}</div>
      <div class="rk-sub"><span class="rk-culture">${fmtEffort(culture)} ✦</span>
        ${e.alliance_group_culture != null ? `<span class="rk-pool">(${fmtEffort(e.alliance_group_culture)})</span>` : ''}${artifacts(e)}</div>
    </div>
    ${attack}${detail}
  </li>`;
}

function mountEmpires(el, ctx) {
  return load(el, ctx, ctx.loadEmpires, (list) => {
    if (!list.length) {
      el.innerHTML = '<p class="muted rk-empty">No empires known yet.</p>';
      return;
    }
    const armyEnabled = (state.summary?.effects?.enable_army ?? 0) > 0;
    el.innerHTML = `
      <div class="rk-count muted">${list.length} empires · ranked by culture${list.some((e) => e.alliance_group_id != null) ? ' · allied blocks outlined, pooled culture in brackets' : ''}</div>
      <div class="rk-scroll"><ul class="rk-list">${list.map((e, i) => empireRow(e, i, list, armyEnabled)).join('')}</ul></div>`;
    el.querySelectorAll('[data-attack]').forEach((b) => b.addEventListener('click', () => {
      setArmyTarget(b.dataset.attack);
      ctx.overlays.open('army', { backTo: 'rankings' });
    }));
    el.querySelectorAll('[data-empire]').forEach((b) => b.addEventListener('click', () => {
      ctx.overlays.open('empire-details', { uid: Number(b.dataset.empire) });
    }));
    centerSelf(el.querySelector('.rk-scroll'), '.rk-row--self');
  });
}

// ── Stats ────────────────────────────────────────────────────────────

const fmtInt = (v) => (v ? Number(v).toLocaleString() : '—');
const fmtK = (v) => (v ? fmtEffort(Math.round(Number(v))) : '—');
function fmtMs(v) {
  if (!v) return '—';
  const s = Math.round(v / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${s % 60 ? ` ${s % 60}s` : ''}`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

const STAT_COLS = [
  { key: 'attacks_won_human', label: 'Attacks won', fmt: fmtInt },
  { key: 'attacks_lost_human', label: 'Attacks lost', fmt: fmtInt },
  { key: 'defense_won_human', label: 'Defense won', fmt: fmtInt },
  { key: 'defense_lost_human', label: 'Defense lost', fmt: fmtInt },
  { key: 'defense_won_ai', label: 'Defense won vs AI', fmt: fmtInt },
  { key: 'defense_lost_ai', label: 'Defense lost vs AI', fmt: fmtInt },
  { key: 'critters_killed', label: 'Critters killed', fmt: fmtInt },
  { key: 'artifacts_stolen', label: 'Artifacts stolen', fmt: fmtInt },
  { key: 'culture_won', label: 'Culture won', fmt: fmtK },
  { key: 'culture_stolen', label: 'Culture lost', fmt: fmtK },
  { key: 'research_won', label: 'Research won', fmt: fmtK },
  { key: 'research_stolen', label: 'Research lost', fmt: fmtK },
  { key: 'defense_gold_earned', label: 'Gold earned', fmt: fmtK },
  { key: 'spies_sent', label: 'Spies sent', fmt: fmtInt },
  { key: 'longest_battle_ms', label: 'Longest battle', fmt: fmtMs },
];

function mountStats(el, ctx) {
  return load(el, ctx, ctx.loadEmpires, (list) => {
    if (!list.length) {
      el.innerHTML = '<p class="muted rk-empty">No empires known yet.</p>';
      return;
    }
    const draw = () => {
      // Sorting rebuilds the table; keep the horizontal scroll position across it.
      const scrollX = el.querySelector('.rk-scroll')?.scrollLeft ?? 0;
      const dir = ui.sortDir === 'asc' ? 1 : -1;
      const sorted = [...list].sort((a, b) => {
        const av = a[ui.sortKey] ?? 0;
        const bv = b[ui.sortKey] ?? 0;
        return av < bv ? -dir : av > bv ? dir : 0;
      });
      el.innerHTML = `
        <div class="rk-count muted">${list.length} empires · tap a column to sort</div>
        <div class="rk-scroll"><table class="rk-table rk-table--stats">
          <thead><tr><th class="rk-sticky rk-left">#  Empire</th>${STAT_COLS.map((c) => {
            const on = c.key === ui.sortKey;
            return `<th><button type="button" class="rk-sort${on ? ' is-active' : ''}" data-col="${c.key}" aria-label="Sort by ${escAttr(c.label)}">${escHtml(c.label)}${on ? (ui.sortDir === 'desc' ? ' ▼' : ' ▲') : ''}</button></th>`;
          }).join('')}</tr></thead>
          <tbody>${sorted.map((e, i) => `<tr class="${e.is_self ? 'rk-row--self' : ''}">
            <td class="rk-sticky rk-left"><span class="rk-rank">${i + 1}</span> ${escHtml(e.name)}${e.is_self ? ' ★' : ''}</td>
            ${STAT_COLS.map((c) => { const v = c.fmt(e[c.key]); return `<td class="${c.key === ui.sortKey ? 'is-active' : v === '—' ? 'is-none' : ''}">${v}</td>`; }).join('')}
          </tr>`).join('')}</tbody>
        </table></div>`;
      const scrollEl = el.querySelector('.rk-scroll');
      if (scrollEl) scrollEl.scrollLeft = scrollX;
      el.querySelectorAll('[data-col]').forEach((b) => b.addEventListener('click', () => {
        if (ui.sortKey === b.dataset.col) ui.sortDir = ui.sortDir === 'desc' ? 'asc' : 'desc';
        else { ui.sortKey = b.dataset.col; ui.sortDir = 'desc'; }
        draw();
      }));
    };
    draw();
  });
}

// ── Eternal ──────────────────────────────────────────────────────────

function mountEternal(el, ctx) {
  return load(el, ctx, () => rest.getEternalRanking(), (data) => {
    const ranking = data.ranking || [];
    const bar = data.min_culture ? fmtEffort(data.min_culture) : null;
    if (!ranking.length) {
      el.innerHTML = `<p class="muted rk-empty">${bar ? `No empire has reached ${bar} culture yet.` : 'No ranking yet.'}</p>`;
      return;
    }
    const finished = (data.seasons || []).length;
    const place = data.self_rank
      ? `Your place: <b class="rk-accent">#${data.self_rank}</b> of ${data.total}`
      : `Not ranked yet${bar ? ` — ${bar} culture needed to enter` : ''} (${data.total} ranked)`;
    const medal = (r) => ({ 1: '🥇', 2: '🥈', 3: '🥉' }[r] || '');
    el.innerHTML = `
      <div class="rk-count">${place}
        <div class="muted rk-note">Total = ${finished} finished season${finished === 1 ? '' : 's'} plus the current one · Current = season ${data.current_season}${data.current_season_title ? ` “${escHtml(data.current_season_title)}”` : ''} · Seasons = seasons scored in${bar ? ` · below ${bar} culture not listed` : ''}</div></div>
      <div class="rk-scroll"><table class="rk-table">
        <thead><tr><th class="rk-left"># Empire</th><th class="rk-num">Total (Current)</th><th class="rk-num">Seasons</th></tr></thead>
        <tbody>${ranking.map((r) => `<tr class="${r.is_self ? 'rk-row--self' : ''}">
          <td class="rk-left"><span class="rk-rank">${r.rank}</span> ${medal(r.rank)}${escHtml(r.name)}${r.is_bot ? ' 🤖' : ''}${r.is_self ? ' ★' : ''}</td>
          <td class="rk-num"><span class="rk-accent">${fmtEffort(r.total_culture)}</span><span class="rk-cur">(${fmtEffort(r.current_culture)})</span></td>
          <td class="rk-num muted">${r.seasons_played}</td></tr>`).join('')}</tbody>
      </table></div>`;
    centerSelf(el.querySelector('.rk-scroll'), '.rk-row--self');
  });
}
