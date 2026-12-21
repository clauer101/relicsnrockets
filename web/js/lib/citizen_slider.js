/**
 * Citizen assignment slider — one track split into merchant / scientist /
 * artist by two draggable handles (integer steps out of the citizen total).
 * Shared by the classic status view and the 3D empire panel.
 *
 * Markup (`citizenSliderHtml`) uses the .csl-* classes; each view styles them.
 * `initCitizenSlider` wires dragging (mouse + touch) and reports the new
 * distribution through `onChange` (debounced, after the last movement).
 *
 * The split math is pure (`splitFromHandles`, `moveHandle`) and unit-tested in
 * tests/test_citizen_slider.test.js.
 */

import { escHtml } from './html.js';

export const CITIZEN_ROLES = [
  { key: 'merchant', label: 'Merchant' },
  { key: 'scientist', label: 'Scientist' },
  { key: 'artist', label: 'Artist' },
];
const SEND_DEBOUNCE_MS = 300;

/**
 * Citizen counts for handle positions (left = merchants, right = merchants + scientists).
 * @returns {{merchant:number, scientist:number, artist:number, p1:number, p2:number}} p1/p2 in percent
 */
export function splitFromHandles(steps1, steps2, total) {
  return {
    merchant: steps1,
    scientist: steps2 - steps1,
    artist: total - steps2,
    p1: total ? (steps1 / total) * 100 : 0,
    p2: total ? (steps2 / total) * 100 : 0,
  };
}

/**
 * New handle positions after dragging to `raw` steps. The left handle stays
 * within [0, right]; the right one within [left, total].
 * @param {{steps1:number, steps2:number}} pos
 * @param {boolean} isLeft
 */
export function moveHandle({ steps1, steps2 }, isLeft, raw, total) {
  if (isLeft) return { steps1: Math.max(0, Math.min(steps2, raw)), steps2 };
  return { steps1, steps2: Math.max(steps1, Math.min(total, raw)) };
}

/**
 * @param {{merchant?:number, scientist?:number, artist?:number}|null} citizens
 * @param {{icons?:{merchant:string, scientist:string, artist:string}, hint?:boolean}} [opts]
 *   icons: markup for the labels and handles (default: emoji)
 */
export function citizenSliderHtml(citizens, { icons = { merchant: '🫂', scientist: '🔭', artist: '🎨' } } = {}) {
  if (!citizens) return '<div class="panel-row"><span class="value">—</span></div>';
  const m = citizens.merchant || 0;
  const s = citizens.scientist || 0;
  const a = citizens.artist || 0;
  const total = m + s + a;
  if (total === 0) return '<div class="panel-row"><span class="value csl-none">No citizens yet</span></div>';
  const { p1, p2 } = splitFromHandles(m, m + s, total);
  const hint = total <= 5 ? '<div class="csl-hint">Drag the handles to assign citizens to tasks</div>' : '';
  return `${hint}
    <div class="csl-wrap" data-merchant="${m}" data-scientist="${s}" data-artist="${a}" data-total="${total}">
      <div class="csl-track">
        <div class="csl-seg csl-merchant" style="left:0;width:${p1.toFixed(2)}%"></div>
        <div class="csl-seg csl-scientist" style="left:${p1.toFixed(2)}%;width:${(p2 - p1).toFixed(2)}%"></div>
        <div class="csl-seg csl-artist" style="left:${p2.toFixed(2)}%;width:${(100 - p2).toFixed(2)}%"></div>
        <div class="csl-handle csl-h1" id="csl-h1" style="left:${p1.toFixed(2)}%;background:#ffa726" role="slider"
          aria-label="Merchants / scientists boundary" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${m}" tabindex="0">${icons.scientist}</div>
        <div class="csl-handle csl-h2" id="csl-h2" style="left:${p2.toFixed(2)}%;background:#81c784" role="slider"
          aria-label="Scientists / artists boundary" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${m + s}" tabindex="0">${icons.artist}</div>
      </div>
      <div class="csl-labels">
        ${CITIZEN_ROLES.map(({ key, label }) => `
        <div class="csl-lbl"><span>${icons[key]} ${escHtml(label)}</span><strong data-count="${key}">${{ merchant: m, scientist: s, artist: a }[key]}</strong></div>`).join('')}
      </div>
    </div>`;
}

/**
 * Wire the slider inside `root`.
 * @param {HTMLElement} root  contains the markup of `citizenSliderHtml`
 * @param {{onChange:(dist:{merchant:number, scientist:number, artist:number}) => void,
 *   onInput?:(dist:{merchant:number, scientist:number, artist:number}) => void}} opts
 *   onInput: every movement, at once; onChange: debounced, to be sent
 * @returns {{isDragging:() => boolean}|null} null when there is no slider (no citizens)
 */
export function initCitizenSlider(root, { onChange, onInput }) {
  const wrap = root.querySelector('.csl-wrap');
  const total = wrap ? parseInt(wrap.dataset.total, 10) : 0;
  if (!wrap || total < 1) return null;

  const track = wrap.querySelector('.csl-track');
  const h1 = wrap.querySelector('.csl-h1');
  const h2 = wrap.querySelector('.csl-h2');
  const segM = wrap.querySelector('.csl-merchant');
  const segS = wrap.querySelector('.csl-scientist');
  const segA = wrap.querySelector('.csl-artist');
  const count = (key) => wrap.querySelector(`[data-count="${key}"]`);

  let pos = {
    steps1: parseInt(wrap.dataset.merchant, 10),
    steps2: parseInt(wrap.dataset.merchant, 10) + parseInt(wrap.dataset.scientist, 10),
  };
  let dragging = false;

  const update = () => {
    const d = splitFromHandles(pos.steps1, pos.steps2, total);
    h1.style.left = `${d.p1.toFixed(2)}%`;
    h2.style.left = `${d.p2.toFixed(2)}%`;
    h1.setAttribute('aria-valuenow', String(d.merchant));
    h2.setAttribute('aria-valuenow', String(d.merchant + d.scientist));
    segM.style.width = `${d.p1.toFixed(2)}%`;
    segS.style.left = `${d.p1.toFixed(2)}%`;
    segS.style.width = `${(d.p2 - d.p1).toFixed(2)}%`;
    segA.style.left = `${d.p2.toFixed(2)}%`;
    segA.style.width = `${(100 - d.p2).toFixed(2)}%`;
    count('merchant').textContent = d.merchant;
    count('scientist').textContent = d.scientist;
    count('artist').textContent = d.artist;
    onInput?.({ merchant: d.merchant, scientist: d.scientist, artist: d.artist });
    // Overlapping handles: at the far left (all artists) the right handle must be on
    // top so it can be dragged right; elsewhere the left one (left drag is natural).
    if (pos.steps1 === pos.steps2) {
      h1.style.zIndex = '3';
      h2.style.zIndex = pos.steps2 <= 0 ? '4' : '2';
    } else {
      h1.style.zIndex = '2';
      h2.style.zIndex = '2';
    }
  };

  let timer = null;
  const scheduleChange = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const { merchant, scientist, artist } = splitFromHandles(pos.steps1, pos.steps2, total);
      onChange({ merchant, scientist, artist });
    }, SEND_DEBOUNCE_MS);
  };

  const apply = (isLeft, raw) => {
    pos = moveHandle(pos, isLeft, raw, total);
    update();
    scheduleChange();
  };

  const drag = (isH1, e) => {
    e.preventDefault();
    const rect = track.getBoundingClientRect();
    const startX = e.touches ? e.touches[0].clientX : e.clientX;
    // Both handles at the same spot: decide on the first pixel of movement
    // (left → left handle, right → right handle).
    let isLeft = pos.steps1 === pos.steps2 ? null : isH1;
    dragging = true;

    const onMove = (ev) => {
      const x = ev.touches ? ev.touches[0].clientX : ev.clientX;
      if (isLeft === null) {
        if (x === startX) return;
        isLeft = x < startX;
      }
      const frac = Math.max(0, Math.min(1, (x - rect.left) / rect.width));
      apply(isLeft, Math.round(frac * total));
    };
    const onUp = () => {
      dragging = false;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onUp);
  };

  for (const [handle, isH1] of [[h1, true], [h2, false]]) {
    handle.addEventListener('mousedown', (e) => drag(isH1, e));
    handle.addEventListener('touchstart', (e) => drag(isH1, e), { passive: false });
    // Keyboard: arrows move one citizen
    handle.addEventListener('keydown', (e) => {
      const delta = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
      if (!delta) return;
      e.preventDefault();
      apply(isH1, (isH1 ? pos.steps1 : pos.steps2) + delta);
    });
  }
  update();
  return { isDragging: () => dragging };
}
