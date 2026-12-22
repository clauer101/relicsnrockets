/**
 * Empire panel · Ruler section, plus its dialogs (center overlays):
 *   ruler-picker  choose a ruler (first time) or replace the current one
 *   aura-choice   pick which aura effect the ruler radiates in battle
 *   ruler-codex   read-only comparison of every ruler, per skill level
 *
 * Feature parity with the classic ruler view (views/ruler.js). Skill-up rules,
 * free points, XP progress and the change lock are server values on
 * summary.ruler; the display models live in lib/ruler_model.js.
 */

import { state } from '../../../state.js';
import { rest } from '../../../rest.js';
import { escHtml, escAttr } from '../../../lib/html.js';
import { fmtStat } from '../../../lib/format.js';
import {
  rulerName, xpProgress, skillView, auraView, rulerCard, codexEntry,
} from '../../../lib/ruler_model.js';
import { icon } from '../icons.js';
import { apiCall, onStateEvents, LOADING_HTML, lockedHtml, msgHtml } from './dock_panel.js';

const COMBAT_LABELS = [['health', '❤', 'Health'], ['armour', '🛡', 'Armour'], ['speed', '⚡', 'Speed'], ['damage', '⚔', 'Damage']];

/** @param {import('../overlay_manager.js').OverlayManager} overlays */
export function registerRulerOverlays(overlays) {
  overlays.register('ruler-picker', {
    title: 'Choose your ruler', placement: 'center', className: 'overlay--picker overlay--ruler-carousel',
    mount: (body, params, ctl) => mountPicker(body, params, ctl),
  });
  overlays.register('aura-choice', {
    title: 'Aura effect', placement: 'center',
    mount: (body, _params, ctl) => mountAuraChoice(body, ctl),
  });
  overlays.register('ruler-codex', {
    title: 'Ruler codex', placement: 'center', className: 'overlay--picker',
    mount: (body) => mountCodex(body),
  });
}

/** @param {HTMLElement} el  @param {{overlays: import('../overlay_manager.js').OverlayManager}} ctx */
export function mountRulerSection(el, { overlays }) {
  let msg = '';
  let busy = false;

  const render = () => {
    const { summary, items } = state;
    if (!summary) {
      el.innerHTML = LOADING_HTML;
      return;
    }
    const ruler = summary.ruler;
    const unlocked = (summary.effects?.ruler_unlock ?? 0) > 0;
    if (!ruler?.type) {
      if (!unlocked) {
        // Rulers come with a building (or research): tell the player which one is missing
        const src = ruler?.unlock_source;
        el.innerHTML = src
          ? `<div class="emp-intro">${lockedHtml(`You need the ${src.name} first. ${src.kind === 'building' ? 'Build' : 'Research'} it to unlock rulers.`)}
              <button type="button" class="btn btn--sm" data-action="open-source">${src.kind === 'building' ? 'Open Buildings' : 'Open Research'}</button>
            </div>`
          : lockedHtml('Rulers are not available yet.');
        el.querySelector('[data-action="open-source"]')?.addEventListener('click', () =>
          overlays.open(src.kind === 'building' ? 'buildings' : 'research'));
        return;
      }
      el.innerHTML = `<div class="emp-intro">
            <p>Your empire has unlocked the ruler system.</p>
            <p class="muted">Rulers are powerful heroes that can lead your armies into battle, granting unique combat bonuses scaled with their level.</p>
            <button type="button" class="btn btn--primary" data-action="pick">Select a ruler</button>
          </div>`;
      el.querySelector('[data-action="pick"]')?.addEventListener('click', () => overlays.open('ruler-picker'));
      return;
    }

    const def = items?.rulers?.[ruler.type];
    const xp = xpProgress(ruler);
    const aura = auraView(ruler);
    const skills = ['q', 'w', 'e', 'r'].map((key) => skillView(ruler, def, key));
    el.innerHTML = `
      <div class="ruler-stage"${def?.splash ? ` style="--splash:url('${escAttr(def.splash)}')"` : ''}>
      <div class="ruler-hero">
        <div class="ruler-hero__text">
          <div class="ruler-hero__title"><span class="ruler-hero__name"><b>${escHtml(rulerName(ruler, items?.rulers))}</b>${ruler.free_points > 0 ? '<span class="ruler-hero__levelup">level up</span>' : ''}</span><span class="muted">Lv ${ruler.level}</span></div>
          <div class="bar" role="progressbar" aria-label="Experience" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(xp.pct)}"><span class="bar__fill" style="width:${xp.pct.toFixed(1)}%"></span></div>
          <div class="ruler-hero__xp muted"><span>${xp.xp} XP</span><span>${xp.atMax ? 'max level' : `${xp.target} XP`}</span></div>
          ${ruler.combat_stats ? `<div class="ruler-hero__stats">${COMBAT_LABELS.map(([k, glyph, label]) => `<span title="${label}">${glyph} ${fmtStat(ruler.combat_stats[k], k === 'health' ? 0 : 2)}</span>`).join('')}</div>
          <div class="muted ruler-hero__note">Earn XP by sending this ruler on attacks.</div>` : ''}
        </div>
      </div>
      <div class="ruler-bottom">
      ${aura ? `
      <button type="button" class="ruler-aura${aura.active ? ' is-set' : ''}" data-action="aura">
        <span>✨ Aura${aura.active ? `: ${escHtml(aura.active.label)}` : ''}</span><span class="muted">select ›</span>
      </button>` : ''}
      <ul class="ruler-skills">
        ${skills.map((sk) => `
        <li class="ruler-skill">
          <div class="ruler-skill__text">
            <span class="ruler-skill__name">${escHtml(sk.name)}</span>
            ${sk.lines.map((l) => `<span class="ruler-skill__line">${escHtml(l.label)}: ${l.current == null ? '<span class="muted">not learned</span>' : `<span class="ruler-skill__cur">${l.current}${l.lump ? ' ✓' : ''}</span>`}${l.next != null ? ` <span class="muted">(next: ${l.next})</span>` : ''}</span>`).join('')}
            <span class="ruler-skill__dots" role="img" aria-label="Level ${sk.level} of ${sk.maxLevel}">${Array.from({ length: sk.maxLevel }, (_, i) => `<i class="${i < sk.level ? 'is-on' : ''}"></i>`).join('')}</span>
          </div>
          <div class="ruler-skill__act">
            ${sk.muted && sk.hint ? `<span class="muted">${escHtml(sk.hint)}</span>` : ''}
            ${sk.can || sk.muted ? `<button type="button" class="btn btn--sm${sk.can ? ' btn--primary' : ''}" data-skill="${sk.key}"${sk.can && !busy ? '' : ' disabled'}
                aria-label="${sk.can ? `Spend a skill point on ${escAttr(sk.name)}` : escAttr(sk.hint)}">${sk.can ? '+' : icon('lock', { size: 14 })}</button>` : ''}
          </div>
        </li>`).join('')}
      </ul>
      ${msgHtml(msg)}
      <div class="ruler-foot">
        ${ruler.can_change
          ? '<button type="button" class="btn btn--sm" data-action="change">Change ruler</button>'
          : '<span class="muted">Ruler locked — R skill upgraded</span>'}
        <button type="button" class="btn btn--sm" data-action="codex">${icon('info', { size: 14 })} Compare rulers</button>
      </div>
      </div>
      </div>`;

    el.querySelector('[data-action="aura"]')?.addEventListener('click', () => overlays.open('aura-choice'));
    el.querySelector('[data-action="change"]')?.addEventListener('click', () => overlays.open('ruler-picker', { replace: true }));
    el.querySelector('[data-action="codex"]').addEventListener('click', () => overlays.open('ruler-codex'));
    el.querySelectorAll('[data-skill]').forEach((btn) => btn.addEventListener('click', async () => {
      busy = true;
      msg = '';
      render();
      try {
        await apiCall(rest.rulerSkillUp(btn.dataset.skill));
        await rest.getSummary();
      } catch (err) {
        msg = err.message;
      }
      busy = false;
      render();
    }));
  };

  render();
  return onStateEvents(['state:summary', 'state:items'], () => { if (!busy) render(); });
}

/**
 * Ruler picker: carousel (3 cards on desktop, 1 on mobile; arrows, swipe, keys).
 * The centered card is the selection; nothing changes until "Choose" / "Replace".
 */
function mountPicker(body, { replace = false }, ctl) {
  const catalog = state.items?.rulers || {};
  const cards = Object.entries(catalog).map(([iid, def]) => rulerCard(iid, def));
  // Desktop starts on the 2nd ruler so three are visible right away; mobile on the 1st.
  let idx = window.matchMedia('(min-width: 701px)').matches && cards.length > 1 ? 1 : 0;
  let error = '';
  let busy = false;
  const label = replace ? 'Replace ruler' : 'Choose';
  const n = cards.length;

  const cardHtml = (c) => `
        <div class="ruler-slot"><button type="button" role="option" class="ruler-card" data-iid="${escAttr(c.iid)}">
          ${c.splash ? `<img class="ruler-card__img" src="${escAttr(c.splash)}" alt="" loading="lazy">` : ''}
          <span class="ruler-card__body">
          <span class="ruler-card__name">${escHtml(c.name)}</span>
          ${c.description ? `<span class="muted ruler-card__desc">${escHtml(c.description)}</span>` : ''}
          ${c.skills.map((s) => `<span class="ruler-card__skill"><b>${escHtml(s.name)}</b>${s.description ? ` <span class="muted">${escHtml(s.description)}</span>` : ''}${s.lines.map((l) => `<span class="ruler-card__fx">${escHtml(l.label)}: ${l.value}</span>`).join('')}</span>`).join('')}
          ${c.combat ? `<span class="ruler-card__combat">${COMBAT_LABELS.map(([k, glyph, lbl]) => `<span title="${lbl}">${glyph} ${c.combat[k]}</span>`).join('')}</span>` : ''}
          </span>
        </button></div>`;

  // Built once; navigation only updates classes / a CSS variable (no re-render, no flicker).
  body.innerHTML = `
      ${replace ? `<p class="ruler-warning" role="alert">Replacing your ruler <b>permanently resets XP, level and all skill points</b>, and any army wave using your current ruler is switched back to Slaves. Nothing changes until you press “${label}”.</p>` : ''}
      <div class="ruler-carousel" style="--n:${n};--idx:0">
        <button type="button" class="ruler-carousel__arrow ruler-carousel__arrow--prev" data-nav="-1" aria-label="Previous ruler">&#8249;</button>
        <div class="ruler-carousel__viewport" role="listbox" aria-label="Rulers">
          <div class="ruler-carousel__track">${cards.map(cardHtml).join('')}</div>
        </div>
        <button type="button" class="ruler-carousel__arrow ruler-carousel__arrow--next" data-nav="1" aria-label="Next ruler">&#8250;</button>
      </div>
      <div class="ruler-carousel__dots">${cards.map((_, i) => `<button type="button" class="ruler-carousel__dot" data-dot="${i}" aria-label="Ruler ${i + 1}"></button>`).join('')}</div>
      <div data-slot="msg"></div>
      <div class="ruler-foot">
        <button type="button" class="btn" data-action="cancel">Cancel</button>
        <button type="button" class="btn btn--primary" data-action="confirm">${label}</button>
      </div>`;

  const root = body.querySelector('.ruler-carousel');
  const confirmBtn = body.querySelector('[data-action="confirm"]');
  const prevBtn = body.querySelector('[data-nav="-1"]');
  const nextBtn = body.querySelector('[data-nav="1"]');

  const update = () => {
    root.style.setProperty('--idx', idx);
    body.querySelectorAll('.ruler-card').forEach((b, i) => {
      b.classList.toggle('is-selected', i === idx);
      b.setAttribute('aria-selected', String(i === idx));
    });
    body.querySelectorAll('[data-dot]').forEach((d, i) => d.classList.toggle('is-on', i === idx));
    prevBtn.disabled = idx === 0;
    nextBtn.disabled = idx === n - 1;
    confirmBtn.disabled = busy || !n;
    body.querySelector('[data-slot="msg"]').innerHTML = msgHtml(error);
  };
  const go = (i) => { idx = Math.max(0, Math.min(n - 1, i)); update(); };

  prevBtn.addEventListener('click', () => go(idx - 1));
  nextBtn.addEventListener('click', () => go(idx + 1));
  body.querySelectorAll('[data-dot]').forEach((d) => d.addEventListener('click', () => go(Number(d.dataset.dot))));
  body.querySelectorAll('.ruler-card').forEach((b, i) => b.addEventListener('click', () => go(i)));

  // Swipe
  const vp = body.querySelector('.ruler-carousel__viewport');
  let x0 = null;
  let y0 = 0;
  vp.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  vp.addEventListener('touchend', (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    const dy = e.changedTouches[0].clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) go(idx + (dx < 0 ? 1 : -1));
  }, { passive: true });
  body.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') go(idx - 1);
    else if (e.key === 'ArrowRight') go(idx + 1);
  });

  body.querySelector('[data-action="cancel"]').addEventListener('click', () => ctl.close());
  confirmBtn.addEventListener('click', async () => {
    busy = true;
    error = '';
    update();
    try {
      // The destructive step happens here and nowhere else (single atomic call)
      await apiCall(replace ? rest.changeRuler(cards[idx].iid) : rest.chooseRuler(cards[idx].iid));
      await rest.getSummary();
      ctl.close();
    } catch (err) {
      error = err.message;
      busy = false;
      update();
    }
  });
  ctl.setTitle(replace ? 'Replace your ruler' : 'Choose your ruler');
  update();
}

function mountAuraChoice(body, ctl) {
  let error = '';
  const render = () => {
    const aura = auraView(state.summary?.ruler || {});
    if (!aura) {
      ctl.close();
      return;
    }
    body.innerHTML = `
      <p class="muted">Choose which aura effect your ruler radiates in battle. Only one is active at a time.</p>
      <div class="aura-options">
        ${aura.options.map((o) => `
        <button type="button" class="ruler-aura${o.active ? ' is-set' : ''}" data-aura="${escAttr(o.key)}" aria-pressed="${o.active}">
          <span>${escHtml(o.label)}</span><span>${o.active ? '✓ ' : ''}${o.value}</span>
        </button>`).join('')}
      </div>
      ${msgHtml(error)}`;
    body.querySelectorAll('[data-aura]').forEach((b) => b.addEventListener('click', async () => {
      const active = aura.active?.key === b.dataset.aura;
      body.querySelectorAll('[data-aura]').forEach((x) => { x.disabled = true; });
      try {
        await apiCall(rest.rulerAuraChoice(active ? '' : b.dataset.aura));
        await rest.getSummary();
        ctl.close();
      } catch (err) {
        error = err.message;
        render();
      }
    }));
  };
  render();
}

function mountCodex(body) {
  const entries = Object.entries(state.items?.rulers || {}).map(([iid, def]) => codexEntry(iid, def));
  body.innerHTML = `
    <p class="muted">Every ruler's skills and what each level grants. Viewing only — nothing here changes your empire.</p>
    ${entries.map((e) => `
    <section class="codex-ruler">
      <div class="codex-ruler__head">
        ${e.splash ? `<img src="${escAttr(e.splash)}" alt="" loading="lazy">` : ''}
        <div><b>${escHtml(e.name)}</b>${e.description ? `<div class="muted">${escHtml(e.description)}</div>` : ''}</div>
      </div>
      ${e.skills.map((sk) => `
      <div class="codex-skill">
        <div><span class="era-badge">${sk.key.toUpperCase()}</span> <b>${escHtml(sk.name)}</b></div>
        ${sk.description ? `<div class="muted">${escHtml(sk.description)}</div>` : ''}
        <div class="codex-table-wrap"><table class="codex-table">
          <thead><tr><th scope="col">Effect</th>${Array.from({ length: sk.table.levelCount }, (_, i) => `<th scope="col">Lv ${i + 1}</th>`).join('')}</tr></thead>
          <tbody>${sk.table.rows.map((r) => `<tr><th scope="row">${escHtml(r.label)}</th>${r.cells.map((c) => `<td>${c ?? '–'}</td>`).join('')}</tr>`).join('')}</tbody>
        </table></div>
      </div>`).join('')}
      ${e.combat ? `<div class="codex-combat muted">Battle stats, level 1 → max: ${COMBAT_LABELS.map(([k, glyph]) => `${glyph} ${e.combat[k][0]} → ${e.combat[k][1]}`).join(' · ')}</div>` : ''}
    </section>`).join('')}`;
}
