/**
 * Group picture of the citizens: one small figure per citizen, dressed for the
 * current era. Side by side while they fit; more of them form rows that are
 * deepest in the middle and thin out to the sides (a bell curve).
 *
 * The figures come from scripts/gen-citizen-thumbs.mjs. Layout and role
 * assignment are pure and unit-tested in tests/test_citizen_group.test.js.
 */

const FIG_H = 48;
const FIG_W = FIG_H * (98 / 144); // aspect of the thumbnails
const STEP_X = 25; // figures overlap a little at their arms
const ROW_STEP = 13;
const MAX_ROWS = 5;
const AVG_ROWS = 2.4; // above this the columns move closer instead of growing
const SIGMA = 0.45; // width of the bell, in half group widths
const GOLDEN = 0.6180339887498949;

const frac = (v) => v - Math.floor(v);
/** Fixed pseudo random number in [-1, 1). */
const noise = (a, b) => frac(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453) * 2 - 1;

/**
 * Figures per column, left to right: each next figure goes where the bell curve
 * is least filled (Sainte-Laguë), so there are never holes inside the group.
 */
function bellColumns(n, cols) {
  const mid = (cols - 1) / 2;
  const weight = Array.from({ length: cols }, (_, c) => {
    const x = mid ? (c - mid) / mid : 0;
    return Math.exp(-(x * x) / (2 * SIGMA * SIGMA));
  });
  const height = new Array(cols).fill(0);
  for (let i = 0; i < n; i++) {
    let best = -1;
    let bestScore = 0;
    for (let c = 0; c < cols; c++) {
      if (height[c] >= MAX_ROWS) continue;
      const score = weight[c] / (height[c] + 0.5);
      if (score > bestScore) { best = c; bestScore = score; }
    }
    height[best]++;
  }
  return height;
}

/**
 * @param {number} n  citizens
 * @param {number} width  available pixels
 * @returns {{height:number, figures:{x:number, bottom:number, row:number, w:number, h:number}[]}}
 *   x: left edge; the figures are listed column by column, left to right
 */
export function groupLayout(n, width) {
  if (n < 1) return { height: 0, figures: [] };
  const room = Math.max(0, width - FIG_W);
  const fit = Math.floor(room / STEP_X) + 1;
  const cols = n <= fit ? n : Math.max(fit, Math.ceil(n / AVG_ROWS));
  const columns = n <= fit ? new Array(n).fill(1) : bellColumns(n, cols);
  const step = cols > 1 ? Math.min(STEP_X, room / (cols - 1)) : 0;
  const left = (width - FIG_W - step * (cols - 1)) / 2;

  const figures = [];
  let height = 0;
  columns.forEach((count, c) => {
    for (let row = 0; row < count; row++) {
      const scale = 1 - row * 0.04; // a touch of depth
      const w = FIG_W * scale;
      const h = FIG_H * scale;
      const stagger = row % 2 ? step / 2 : 0; // heads show between the ones in front
      const x = left + step * c + stagger + noise(c, row) * 2 + (FIG_W - w) / 2;
      const bottom = row * ROW_STEP + (noise(row + 7, c) + 1) * 1.5;
      figures.push({ x: Math.max(0, Math.min(width - w, x)), bottom, row, w, h });
      height = Math.max(height, bottom + h);
    }
  });
  return { height: Math.ceil(height), figures };
}

/**
 * Role of each figure. Every figure has a fixed rank from the golden ratio
 * sequence: the lowest ranks are merchants, the highest artists. That mixes the
 * roles evenly, and moving a slider handle by one changes one figure somewhere
 * in the group.
 * @param {{merchant?:number, scientist?:number, artist?:number}} citizens
 * @returns {('merchant'|'scientist'|'artist')[]}
 */
export function assignRoles({ merchant = 0, scientist = 0, artist = 0 }) {
  const n = merchant + scientist + artist;
  const roles = new Array(n);
  Array.from({ length: n }, (_, i) => i)
    .sort((a, b) => frac(a * GOLDEN) - frac(b * GOLDEN))
    .forEach((i, rank) => {
      roles[i] = rank < merchant ? 'merchant' : rank < merchant + scientist ? 'scientist' : 'artist';
    });
  return roles;
}

/** Fixed per figure, about half each. */
const genderOf = (i) => (frac((i + 1) * Math.SQRT2) < 0.5 ? 'f' : 'm');

const figureUrl = (role, era, gender) => `/assets/sprites/citizens/${role}_${era}_${gender}.webp`;

/**
 * The picture as a DOM element that the caller places; it survives re-renders of
 * its surroundings, so the figures never flicker.
 * @returns {{el:HTMLElement, set:(citizens:object, era:string) => void, destroy:() => void}}
 */
export function createCitizenGroup() {
  const el = document.createElement('div');
  el.className = 'citizen-group';
  el.setAttribute('aria-hidden', 'true'); // the counts are in the slider labels

  let citizens = {};
  let era = 'stone';
  let width = 0;
  const preloaded = new Set();

  const preload = () => {
    if (preloaded.has(era)) return;
    preloaded.add(era);
    for (const role of ['merchant', 'scientist', 'artist']) {
      for (const gender of ['f', 'm']) new Image().src = figureUrl(role, era, gender);
    }
  };

  const paint = () => {
    const roles = assignRoles(citizens);
    el.hidden = roles.length === 0;
    if (!width) return; // not laid out yet, the observer calls again
    const { height, figures } = groupLayout(roles.length, width);
    el.style.height = `${height}px`;
    while (el.children.length > figures.length) el.lastChild.remove();
    while (el.children.length < figures.length) el.appendChild(document.createElement('img')).alt = '';
    figures.forEach((f, i) => {
      const img = el.children[i];
      const src = figureUrl(roles[i], era, genderOf(i));
      if (img.getAttribute('src') !== src) img.src = src;
      img.dataset.role = roles[i];
      Object.assign(img.style, {
        left: `${f.x.toFixed(1)}px`,
        bottom: `${f.bottom.toFixed(1)}px`,
        width: `${f.w.toFixed(1)}px`,
        height: `${f.h.toFixed(1)}px`,
        zIndex: String(MAX_ROWS - f.row),
      });
    });
  };

  const observer = new ResizeObserver(([entry]) => {
    const next = Math.floor(entry.contentRect.width);
    if (!next || next === width) return; // 0: detached during a re-render
    width = next;
    paint();
  });
  observer.observe(el);

  return {
    el,
    set(nextCitizens, nextEra) {
      citizens = nextCitizens || {};
      era = nextEra || 'stone';
      preload();
      paint();
    },
    destroy: () => observer.disconnect(),
  };
}
