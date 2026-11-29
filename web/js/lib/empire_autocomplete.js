/**
 * Empire autocomplete for target inputs — matches name, username or uid of
 * the known empires (rest.getEmpires()). Shared by the classic army composer
 * and the 3D army panel; each brings its own dropdown styling.
 *
 * Markup: the dropdown element is filled with
 *   <div class="empire-ac-item [empire-ac-item--active]"> … </div>
 * and shown/hidden via its `hidden` property.
 */

import { rest } from '../rest.js';
import { hilite } from './html.js';

const MAX_SHOWN = 12;
const DEBOUNCE_MS = 300;

/** @type {object[]} */
let _empires = [];

/** Load (or refresh) the empire list; failures keep the previous list. */
export async function loadEmpires() {
  try {
    _empires = (await rest.getEmpires()).empires || [];
  } catch (err) {
    console.warn('Failed to load empire list:', err);
  }
  return _empires;
}

/** Name of an empire by uid from the loaded list, else "#uid". */
export function empireName(uid) {
  return _empires.find((e) => e.uid === uid)?.name ?? `#${uid}`;
}

/**
 * @param {HTMLInputElement} input
 * @param {HTMLElement} dropdown
 */
export function bindEmpireAutocomplete(input, dropdown) {
  let activeIdx = -1;
  let shown = [];
  let timer = null;
  dropdown.hidden = true;

  const hide = () => { dropdown.hidden = true; };

  const render = (q) => {
    shown = _empires.filter((e) =>
      e.name.toLowerCase().includes(q)
      || (e.username || '').toLowerCase().includes(q)
      || String(e.uid).includes(q)).slice(0, MAX_SHOWN);
    activeIdx = -1;
    if (!shown.length) return hide();
    dropdown.innerHTML = shown.map((e, i) => `
      <div class="empire-ac-item" data-idx="${i}">
        <span class="eac-label">${hilite(e.name, q)} <span class="eac-meta">${e.username ? `(@${hilite(e.username, q)}, ` : '('}uid:${hilite(String(e.uid), q)})${e.is_self ? ' <em>(you)</em>' : ''}</span></span>
      </div>`).join('');
    dropdown.hidden = false;
    dropdown.querySelectorAll('.empire-ac-item').forEach((el) => {
      el.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        select(Number(el.dataset.idx));
      });
    });
  };

  const search = () => {
    const q = input.value.trim().toLowerCase();
    if (q) render(q);
    else hide();
  };

  const select = (idx) => {
    const empire = shown[idx];
    if (!empire) return;
    input.value = empire.name;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    hide();
  };

  const highlight = () => dropdown.querySelectorAll('.empire-ac-item')
    .forEach((el, i) => el.classList.toggle('empire-ac-item--active', i === activeIdx));

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(search, DEBOUNCE_MS);
  });
  input.addEventListener('focus', () => { if (input.value.trim()) search(); });
  input.addEventListener('blur', () => setTimeout(hide, 150));
  input.addEventListener('keydown', (e) => {
    if (dropdown.hidden) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIdx = Math.min(activeIdx + 1, shown.length - 1);
      highlight();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIdx = Math.max(activeIdx - 1, 0);
      highlight();
    } else if (e.key === 'Enter' && activeIdx >= 0) {
      e.preventDefault();
      select(activeIdx);
    } else if (e.key === 'Escape') {
      // Close the list only — not the panel around it
      e.stopPropagation();
      hide();
    }
  });
}
