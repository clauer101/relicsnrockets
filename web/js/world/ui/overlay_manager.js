/**
 * Overlay manager — every feature of the 3D app is an overlay on top of the map.
 *
 * Overlays are registered once and opened by name. Open overlays form a stack;
 * Escape (or the close button) closes the topmost dismissible one. On narrow
 * screens panels become bottom sheets (CSS in css/world.css).
 *
 * Usage:
 *   overlays.register('tower', {
 *     title: 'Tower',
 *     placement: 'panel',               // 'panel' | 'center'
 *     mount(body, params, ctl) {        // render into body; return optional cleanup fn
 *       body.textContent = params.iid;
 *       return () => {};
 *     },
 *   });
 *   overlays.open('tower', { iid: 'BASIC_TOWER' });
 */

import { escHtml } from '../../lib/html.js';

export class OverlayManager {
  /** @param {HTMLElement} root */
  constructor(root) {
    this.root = root;
    /** @type {Map<string, object>} */
    this._defs = new Map();
    /** @type {{name:string, el:HTMLElement, cleanup:Function|null, onClose:Function|null}[]} */
    this._stack = [];
    this._onKey = (e) => {
      if (e.key === 'Escape') this.closeTop();
    };
    document.addEventListener('keydown', this._onKey);
  }

  /**
   * @param {string} name
   * @param {{title?:string, placement?:'panel'|'center', dismissible?:boolean,
   *          mount:(body:HTMLElement, params:object, ctl:{close:Function, setTitle:Function}) => (Function|void)}} def
   */
  register(name, def) {
    this._defs.set(name, { placement: 'panel', dismissible: true, ...def });
  }

  /** @returns {boolean} */
  isOpen(name) {
    return this._stack.some((o) => o.name === name);
  }

  /** Name of the topmost overlay, or null. */
  get top() {
    return this._stack.at(-1)?.name ?? null;
  }

  /**
   * Open an overlay (re-opening an open one replaces it).
   * @returns {Promise<void>} resolves when the overlay is closed
   */
  open(name, params = {}) {
    const def = this._defs.get(name);
    if (!def) throw new Error(`Unknown overlay: ${name}`);
    this.close(name);

    const el = document.createElement('section');
    el.className = `overlay overlay--${def.placement}`;
    el.dataset.overlay = name;
    el.innerHTML = `
      <header class="overlay__head">
        <h2 class="overlay__title">${escHtml(def.title || '')}</h2>
        ${def.dismissible ? '<button class="overlay__close" type="button" aria-label="Close">×</button>' : ''}
      </header>
      <div class="overlay__body"></div>`;
    this.root.appendChild(el);

    return new Promise((resolve) => {
      const entry = { name, el, cleanup: null, onClose: resolve };
      this._stack.push(entry);
      el.querySelector('.overlay__close')?.addEventListener('click', () => this.close(name));
      const ctl = {
        close: () => this.close(name),
        setTitle: (t) => { el.querySelector('.overlay__title').textContent = t; },
      };
      const cleanup = def.mount(el.querySelector('.overlay__body'), params, ctl);
      entry.cleanup = typeof cleanup === 'function' ? cleanup : null;
    });
  }

  /** Close an overlay by name (no-op if it is not open). */
  close(name) {
    const idx = this._stack.findIndex((o) => o.name === name);
    if (idx < 0) return;
    const [entry] = this._stack.splice(idx, 1);
    entry.cleanup?.();
    entry.el.remove();
    entry.onClose();
  }

  /** Close the topmost dismissible overlay. */
  closeTop() {
    for (let i = this._stack.length - 1; i >= 0; i--) {
      if (this._defs.get(this._stack[i].name).dismissible) {
        this.close(this._stack[i].name);
        return;
      }
    }
  }

  closeAll() {
    for (const { name } of [...this._stack].reverse()) this.close(name);
  }

  destroy() {
    this.closeAll();
    document.removeEventListener('keydown', this._onKey);
  }
}
