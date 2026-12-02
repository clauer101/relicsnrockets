/**
 * Ruler detail view — standalone, independent of status.js.
 */

import { rest } from '../rest.js';
import { pageTitle } from '../lib/page_title.js';
import { escHtml } from '../lib/html.js';
import { rulerName, xpProgress, skillView, auraView, codexEntry } from '../lib/ruler_model.js';
import { showChooseRulerOverlay } from './status.js';

/** @type {HTMLElement} */
let container;
/** @type {import('../state.js').StateStore} */
let st;
/** @type {object|null} */
let _lastRuler = null;

// ── Init ─────────────────────────────────────────────────────────────

function init(el, _api, state) {
  container = el;
  st = state;
  container.style.cssText = 'display:flex;flex-direction:column;height:100%;overflow-y:auto;overflow-x:hidden;';
}

async function enter() {
  pageTitle.set('👑 Ruler', {
    id: 'ruler-codex-btn', title: 'Compare all rulers',
    onClick: () => _showRulerCodexOverlay(st?.items?.rulers),
  });
  _renderLoading();
  await _load();
  if (window.innerWidth <= 600) {
    document.getElementById('app')?.style.setProperty('overflow', 'hidden', 'important');
  }
}

function leave() {
  document.getElementById('app')?.style.removeProperty('overflow');
  const bg = document.getElementById('ruler-mobile-bg');
  bg?._cleanup?.();
  bg?.remove();
}

// ── Data ─────────────────────────────────────────────────────────────

async function _load() {
  try {
    const [summary] = await Promise.all([rest.getSummary(), rest.getItems()]);
    _render(summary, st?.items?.rulers);
  } catch (e) {
    container.innerHTML = `<div style="padding:16px"><div class="error-msg">${e.message}</div></div>`;
  }
}

// ── Helpers ───────────────────────────────────────────────────────────

// ── Render ────────────────────────────────────────────────────────────

function _renderLoading() {
  container.innerHTML = `<div style="padding:16px"><div class="panel-row"><span class="value" style="color:#666">Loading…</span></div></div>`;
}


function _panelOverlayHtml(displayName, ruler, xp, skillCards, withBgImg, splash, combatStats, canChange, auraHtml) {
  return `
    <div style="position:relative;overflow:hidden;padding:0;${withBgImg ? 'background:var(--surface);border:1px solid var(--border-color,#333);border-radius:var(--radius,6px);' : ''}" id="ruler-panel-wrap${withBgImg ? '' : '-mobile'}">
      ${withBgImg && splash ? `<img src="${splash}" style="width:100%;display:block;opacity:0.5;object-fit:cover;object-position:top;" alt="">` : ''}

      <!-- XP + progress bar pinned to top -->
      <div style="position:absolute;top:0;left:0;right:0;z-index:2;padding:10px 14px;background:linear-gradient(to bottom,rgba(14,14,22,0.75) 0%,rgba(14,14,22,0) 100%);">
        <div style="display:flex;justify-content:space-between;font-size:0.82em;color:#ccc;padding-bottom:4px">
          <span style="font-weight:700;font-size:1.1em">${escHtml(displayName)} <span style="font-weight:400;color:#aaa;font-size:0.85em">Lv ${ruler.level}</span></span>
          <span style="color:#aaa">${xp.atMax ? 'max level' : `${xp.xp} / ${xp.target} XP`}</span>
        </div>
        <div class="atk-progress-wrap">
          <div class="atk-progress-bar" style="width:${xp.pct.toFixed(1)}%;background:#66bb6a"></div>
        </div>
        ${combatStats ? `<div style="display:flex;gap:10px;margin-top:6px;font-size:0.78em;color:#ccc;flex-wrap:wrap;">
          <span>❤ ${Math.round(combatStats.health)}</span>
          <span>🛡 ${combatStats.armour.toFixed(1)}</span>
          <span>⚡ ${combatStats.speed.toFixed(2)}</span>
          <span>⚔ ${combatStats.damage.toFixed(1)}</span>
        </div>
        <div style="color:#888;font-size:0.72em;margin-top:3px;">Earn XP by sending this ruler on attacks.</div>` : ''}
      </div>

      <!-- Skills + aura pinned to bottom -->
      <div style="position:absolute;bottom:32px;left:0;right:0;z-index:2;padding:6px 0 0;display:flex;flex-direction:column;gap:4px;">
        ${auraHtml}
        ${skillCards}
        <div style="text-align:center;padding:6px 0 2px">
          ${canChange
            ? `<a id="change-ruler-link" href="#" style="font-size:0.78em;color:#888;text-decoration:underline;cursor:pointer">change ruler</a>`
            : `<span style="font-size:0.72em;color:#555">locked — R skill upgraded</span>`}
        </div>
      </div>
    </div>`;
}

function _render(summary, rulersCatalog) {
  const ruler = summary.ruler;
  _lastRuler = ruler;
  const empireEffects = summary.effects || {};
  const rulerUnlocked = (empireEffects?.ruler_unlock ?? 0) > 0;

  if (!rulerUnlocked && (!ruler || !ruler.type)) {
    container.innerHTML = `<div style="padding:16px"><div class="panel-row"><span class="value" style="color:#666">Ruler system not unlocked yet.</span></div></div>`;
    return;
  }

  if (!ruler || !ruler.type) {
    container.innerHTML = `
      <div style="padding:16px;max-width:600px;box-sizing:border-box;">
        <div class="panel">
          <div class="panel-header">👑 Ruler</div>
          <div style="color:#aaa;font-size:0.9em;line-height:1.6;padding:6px 0">
            <p style="margin:0 0 8px">Your empire has unlocked the ruler system.</p>
            <p style="margin:0 0 12px">Rulers are powerful heroes that can lead your armies into battle, granting unique combat bonuses scaled with their level.</p>
            <button id="choose-ruler-btn" style="background:#ffa726;color:#111;border:none;border-radius:4px;padding:6px 18px;font-weight:700;cursor:pointer;font-size:0.95em">Select a ruler</button>
          </div>
        </div>
      </div>`;
    container.querySelector('#choose-ruler-btn')?.addEventListener('click', () => showChooseRulerOverlay(rulersCatalog, _load));
    return;
  }

  const def = rulersCatalog?.[ruler.type];
  const splash = def?.splash || '';
  const xp = xpProgress(ruler);

  const skillCards = ['q', 'w', 'e', 'r'].map((key) => {
    const sk = skillView(ruler, def, key);
    const upBtn = (sk.can || sk.muted)
      ? `<button class="ruler-skill-up-btn" data-skill="${key}" style="padding:1px 8px;font-size:0.78em;border-radius:3px;font-weight:700;border:none;line-height:1.4;${sk.can ? 'cursor:pointer;background:#ffa726;color:#111' : 'cursor:default;background:#444;color:#666'}" ${sk.can ? '' : 'disabled'} title="${escHtml(sk.hint || 'Spend skill point')}">${sk.muted ? '🔒' : '+'}</button>`
      : '';
    const effectLines = sk.lines.map((l) => {
      const cur = l.current == null
        ? '<span style="color:#555">not learned</span>'
        : `<span style="color:#81c784">${l.current}${l.lump ? ' ✓' : ''}</span>`;
      const nxt = l.next != null ? `<span style="color:#555;font-size:0.82em"> (next: ${l.next})</span>` : '';
      return `<div style="font-size:0.82em;color:#ccc;margin-top:2px">${escHtml(l.label)}: ${cur}${nxt}</div>`;
    }).join('');
    const dots = Array.from({ length: sk.maxLevel }, (_, i) =>
      `<span style="display:inline-block;width:9px;height:9px;border-radius:50%;border:1.5px solid #66bb6a;background:${i < sk.level ? '#66bb6a' : 'transparent'}"></span>`
    ).join('');
    return `<div style="padding:2px 14px;background:rgba(0,0,0,0.35);">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
        <div style="min-width:0;">
          <div style="font-weight:600;font-size:0.82em;color:#ddd;line-height:1.2;">${escHtml(sk.name)}</div>
          ${effectLines}
          <div style="display:flex;gap:3px;margin-top:2px;">${dots}</div>
        </div>
        <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
          ${sk.muted && sk.hint ? `<span style="font-size:0.7em;color:#555">${escHtml(sk.hint)}</span>` : ''}
          ${upBtn}
        </div>
      </div>
    </div>`;
  }).join('');

  const aura = auraView(ruler);
  const auraHtml = aura ? `<div style="padding:2px 14px 4px;">
      <button id="select-aura-link" style="
        width:100%;padding:6px 12px;border-radius:4px;border:1px solid ${aura.active ? '#66bb6a' : '#555'};
        background:${aura.active ? 'rgba(102,187,106,0.1)' : 'rgba(255,255,255,0.05)'};
        color:${aura.active ? '#81c784' : '#aaa'};cursor:pointer;text-align:left;
        display:flex;justify-content:space-between;align-items:center;font-size:0.82em;
      ">
        <span>✨ Aura${aura.active ? `: ${escHtml(aura.active.label)}` : ''}</span>
        <span style="font-size:0.8em;color:#666;">select ›</span>
      </button>
    </div>` : '';

  const displayName = rulerName(ruler, rulersCatalog);
  const sharedOverlay = (withBg) => _panelOverlayHtml(displayName, ruler, xp, skillCards, withBg, splash, ruler.combat_stats || null, ruler.can_change, auraHtml);

  container.innerHTML = `
    <!-- Desktop: image inside panel, max 500px -->
    <div id="ruler-desktop-wrap" style="padding:16px;width:100%;box-sizing:border-box;max-width:500px;">
      ${sharedOverlay(true)}
    </div>

    <!-- Mobile: image fixed as page background, panel transparent, full width -->
    <div id="ruler-mobile-wrap" style="display:none;width:100%;position:relative;z-index:1;padding:0;margin:0;overflow:hidden;">
      ${sharedOverlay(false)}
    </div>

    ${splash ? `<div id="ruler-mobile-bg" style="display:none;position:fixed;z-index:0;left:0;right:0;bottom:-1px;pointer-events:none;">
      <img src="${splash}" style="width:100%;height:100%;object-fit:cover;object-position:top;opacity:0.4;" alt="">
    </div>` : ''}

    <style>
      @media (max-width:600px) {
        #ruler-desktop-wrap { display:none !important; }
        #ruler-mobile-wrap  { display:block !important; }
        #ruler-mobile-bg    { display:block !important; }
        #app { padding:0 !important; }
      }
    </style>`;

  // On mobile: position the fixed bg below #page-header, and size the mobile panel to fill available space
  if (splash) {
    const bg = container.querySelector('#ruler-mobile-bg');
    const mobilePanel = container.querySelector('#ruler-panel-wrap-mobile');
    const header = document.getElementById('page-header');
    const update = () => {
      const top = header ? header.getBoundingClientRect().bottom : 0;
      if (bg) bg.style.top = `${top}px`;
      if (mobilePanel) {
        mobilePanel.style.height = `${window.innerHeight - top}px`;
        mobilePanel.style.minHeight = 'unset';
      }
    };
    update();
    window.addEventListener('resize', update);
    if (bg) bg._cleanup = () => window.removeEventListener('resize', update);
  }

  _bindEvents(rulersCatalog);
}

/**
 * Read-only codex of every ruler: each skill with its effects broken down by
 * level. Purely informational — it sends nothing to the server, so it is the
 * safe way to compare rulers without touching your own.
 *
 * Every value is derived from the live `rulers` catalog (game config, served by
 * the items endpoint). Nothing here is hardcoded — adding a ruler, a skill or a
 * level in `rulers.yaml` shows up here with no frontend change.
 */
function _showRulerCodexOverlay(rulersCatalog) {
  document.querySelector('.ruler-codex-overlay')?.remove();
  const rulers = Object.entries(rulersCatalog || {});
  if (!rulers.length) return;

  /** One skill → a table of effect rows × level columns. */
  function _skillTableHtml(table) {
    const head = Array.from({ length: table.levelCount }, (_, i) =>
      `<th style="padding:3px 6px;text-align:right;color:#888;font-weight:600;font-size:0.9em;white-space:nowrap">Lv ${i + 1}</th>`
    ).join('');
    const rows = table.rows.map((row) => {
      const cells = row.cells.map((c) => (c === null
        ? '<td style="padding:3px 6px;text-align:right;color:#555">–</td>'
        : `<td style="padding:3px 6px;text-align:right;color:#a5d6a7;white-space:nowrap">${c}</td>`)).join('');
      return `<tr><td style="padding:3px 8px 3px 0;color:#ccc">${escHtml(row.label)}</td>${cells}</tr>`;
    }).join('');
    return `<div style="overflow-x:auto;margin-top:4px">
      <table style="border-collapse:collapse;font-size:0.8em;width:100%">
        <thead><tr><th style="padding:3px 8px 3px 0;text-align:left;color:#888;font-weight:600;font-size:0.9em">Effect</th>${head}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
  }

  function _rulerSectionHtml(entry) {
    const skills = entry.skills.map((sk) => `<div style="margin-top:12px">
        <div style="display:flex;gap:8px;align-items:baseline;flex-wrap:wrap">
          <span style="font-size:0.7em;color:#666;text-transform:uppercase;letter-spacing:1px;border:1px solid #444;border-radius:3px;padding:1px 5px">${sk.key}</span>
          <span style="color:#ffa726;font-weight:700;font-size:0.9em">${escHtml(sk.name)}</span>
        </div>
        ${sk.description ? `<div style="color:#888;font-size:0.8em;line-height:1.4;margin-top:3px">${escHtml(sk.description)}</div>` : ''}
        ${_skillTableHtml(sk.table)}
      </div>`).join('');

    const c = entry.combat;
    const combat = c ? `<div style="margin-top:12px;padding-top:8px;border-top:1px solid rgba(255,255,255,0.08)">
        <div style="font-size:0.7em;color:#666;text-transform:uppercase;letter-spacing:1px;margin-bottom:4px">Battle stats — level 1 → max</div>
        <div style="display:grid;grid-template-columns:auto auto;gap:2px 14px;font-size:0.8em;width:fit-content">
          <span style="color:#aaa">❤ HP</span><span style="color:#ddd">${c.health[0]} → ${c.health[1]}</span>
          <span style="color:#aaa">🛡 Armour</span><span style="color:#ddd">${c.armour[0]} → ${c.armour[1]}</span>
          <span style="color:#aaa">⚡ Speed</span><span style="color:#ddd">${c.speed[0]} → ${c.speed[1]}</span>
          <span style="color:#aaa">⚔ Damage</span><span style="color:#ddd">${c.damage[0]} → ${c.damage[1]}</span>
        </div>
      </div>` : '';

    return `<div class="panel" style="padding:14px;margin-bottom:12px">
      <div style="display:flex;gap:12px;align-items:flex-start">
        ${entry.splash ? `<img src="${escHtml(entry.splash)}" alt="" style="width:64px;height:64px;object-fit:cover;object-position:top;border-radius:6px;flex:0 0 auto">` : ''}
        <div style="min-width:0">
          <div style="font-weight:700;font-size:1.05em;color:#fff">${escHtml(entry.name)}</div>
          ${entry.description ? `<div style="color:#aaa;font-size:0.82em;line-height:1.45;margin-top:3px">${escHtml(entry.description)}</div>` : ''}
        </div>
      </div>
      ${skills}
      ${combat}
    </div>`;
  }

  const overlay = document.createElement('div');
  overlay.className = 'ruler-codex-overlay prod-overlay';
  overlay.innerHTML = `
    <div class="prod-overlay-box" style="max-width:min(96vw,860px);width:96vw;max-height:90vh;overflow-y:auto">
      <button class="prod-overlay-close" title="Close">✕</button>
      <div style="font-weight:bold;font-size:1.05em;margin-bottom:4px">🔍 Ruler Codex</div>
      <div style="color:#888;font-size:0.82em;margin-bottom:14px">Every ruler's skills and what each level grants. Viewing only — nothing here changes your empire.</div>
      ${rulers.map(([iid, def]) => _rulerSectionHtml(codexEntry(iid, def))).join('')}
    </div>`;
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.classList.contains('prod-overlay-close')) overlay.remove();
  });
  document.body.appendChild(overlay);
}

function _showAuraChoiceOverlay(ruler) {
  document.querySelector('.aura-choice-overlay')?.remove();
  const currentAura = ruler?.aura_choice || '';
  const overlay = document.createElement('div');
  overlay.className = 'aura-choice-overlay tt-overlay visible';

  const rows = (auraView(ruler)?.options ?? []).map((o) => `<button class="aura-choice-opt" data-aura="${o.key}" style="
      width:100%;padding:10px 14px;border-radius:4px;border:1px solid ${o.active ? '#66bb6a' : '#444'};
      background:${o.active ? 'rgba(102,187,106,0.12)' : 'rgba(255,255,255,0.03)'};
      color:${o.active ? '#81c784' : '#ccc'};cursor:pointer;text-align:left;display:flex;
      justify-content:space-between;align-items:center;gap:12px;
    ">
      <span style="font-size:0.9em;font-weight:${o.active ? '700' : '400'}">${escHtml(o.label)}</span>
      <span style="font-size:0.85em;color:${o.active ? '#a5d6a7' : '#888'};flex-shrink:0">${o.active ? '✓ ' : ''}${o.value}</span>
    </button>`).join('');

  overlay.innerHTML = `
    <div class="tt-panel" style="max-width:360px">
      <button class="tt-close">&times;</button>
      <div class="tt-dp-name" style="color:#ffa726">✨ Aura Effect</div>
      <div style="color:#888;font-size:0.85em;margin:8px 0 14px">Choose which aura effect your ruler radiates in battle. Only one is active at a time.</div>
      <div style="display:flex;flex-direction:column;gap:6px;">${rows}</div>
      <div id="aura-choice-error" style="color:#ef9a9a;font-size:0.85em;margin-top:10px;min-height:1em;text-align:center"></div>
    </div>`;

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.classList.contains('tt-close')) overlay.remove();
  });

  overlay.querySelectorAll('.aura-choice-opt').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const key = btn.dataset.aura;
      const isActive = key === currentAura;
      const errEl = overlay.querySelector('#aura-choice-error');
      overlay.querySelectorAll('.aura-choice-opt').forEach((b) => b.disabled = true);
      errEl.textContent = '';
      try {
        const resp = await rest.rulerAuraChoice(isActive ? '' : key);
        if (resp?.success) {
          overlay.remove();
          await _load();
        } else {
          errEl.textContent = resp?.error || 'Could not save choice';
          overlay.querySelectorAll('.aura-choice-opt').forEach((b) => b.disabled = false);
        }
      } catch (e) {
        errEl.textContent = e.message;
        overlay.querySelectorAll('.aura-choice-opt').forEach((b) => b.disabled = false);
      }
    });
  });

  document.body.appendChild(overlay);
}

function _bindEvents(rulersCatalog) {
  container.querySelector('#choose-ruler-btn')?.addEventListener('click', () =>
    showChooseRulerOverlay(rulersCatalog, _load)
  );
  container.querySelectorAll('.ruler-skill-up-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const resp = await rest.rulerSkillUp(btn.dataset.skill);
        if (resp?.success) await _load();
        else btn.disabled = false;
      } catch (_) { btn.disabled = false; }
    });
  });
  container.querySelectorAll('#change-ruler-link').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      // Opens the picker read-only: the current ruler is only replaced once
      // the player confirms a new one inside the overlay (single atomic call).
      // Cancel / ✕ / backdrop therefore leave the existing ruler untouched.
      showChooseRulerOverlay(rulersCatalog, _load, { replace: true });
    });
  });
  container.querySelectorAll('#select-aura-link').forEach((btn) => {
    btn.addEventListener('click', () => _showAuraChoiceOverlay(_lastRuler));
  });
}

export default {
  id: 'ruler',
  title: 'Ruler',
  init,
  enter,
  leave,
};
