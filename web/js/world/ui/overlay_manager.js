/**
 * Overlay manager — every feature of the 3D app is an overlay on top of the map.
 *
 * Overlays are registered once and opened by name. Open overlays form a stack;
 * Escape (or the close button) closes the topmost dismissible one. Panels share
 * one slot (right side, a sheet above the dock on phones): opening a panel
 * closes the other one. Tile popups share that slot but float over their tile
 * (no header; `attach` puts them into the scene). CSS in css/world.css.
 *
 * Usage:
 *   overlays.register('tower', {
 *     title: 'Tower',
 *     placement: 'panel',               // 'panel' | 'center' | 'tile'
 *     className: 'overlay--wide',       // optional extra class (size variants)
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
    /** @type {Set<(openPanel:string|null) => void>} */
    this._listeners = new Set();
    this._onKey = (e) => {
      if (e.key === 'Escape') this.closeTop();
    };
    document.addEventListener('keydown', this._onKey);
  }

  /**
   * @param {string} name
   * @param {{title?:string, placement?:'panel'|'center'|'tile', dismissible?:boolean, className?:string,
   *          attach?:(el:HTMLElement, params:object) => Function,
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

  /** Name of the open panel (the shared right-side slot), or null. */
  get openPanel() {
    return this._stack.find((o) => this._defs.get(o.name).placement === 'panel')?.name ?? null;
  }

  /**
   * Called with the open panel's name (or null) whenever an overlay opens or closes.
   * @param {(openPanel:string|null) => void} fn
   * @returns {Function} unsubscribe
   */
  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  /** Open the overlay, or close it when it is already open (dock buttons). */
  toggle(name, params = {}) {
    if (this.isOpen(name)) this.close(name);
    else this.open(name, params);
  }

  /**
   * Open an overlay (re-opening an open one replaces it; a panel replaces the open panel).
   * @returns {Promise<void>} resolves when the overlay is closed
   */
  open(name, params = {}) {
    const def = this._defs.get(name);
    if (!def) throw new Error(`Unknown overlay: ${name}`);
    this.close(name);
    if (def.placement !== 'center') {
      for (const o of this._stack.filter((e) => this._defs.get(e.name).placement !== 'center')) this.close(o.name);
    }

    const el = document.createElement('section');
    el.className = `${def.placement === 'tile' ? '' : 'overlay '}overlay--${def.placement}${def.className ? ` ${def.className}` : ''}`;
    el.dataset.overlay = name;
    const body = `<div class="overlay__body"></div>`;
    el.innerHTML = def.placement === 'tile' ? body : `
      <header class="overlay__head">
        <h2 class="overlay__title">${escHtml(def.title || '')}</h2>
        ${def.dismissible ? '<button class="overlay__close" type="button" aria-label="Close">×</button>' : ''}
      </header>
      ${body}`;
    // `attach` places the element itself (and returns how to take it out again)
    const detach = def.attach ? def.attach(el, params) : (this.root.appendChild(el), null);

    return new Promise((resolve) => {
      const entry = { name, el, detach, cleanup: null, onClose: resolve };
      this._stack.push(entry);
      el.querySelector('.overlay__close')?.addEventListener('click', () => this.close(name));
      const ctl = {
        close: () => this.close(name),
        setTitle: (t) => { el.querySelector('.overlay__title').textContent = t; },
      };
      const cleanup = def.mount(el.querySelector('.overlay__body'), params, ctl);
      entry.cleanup = typeof cleanup === 'function' ? cleanup : null;
      this._emit();
    });
  }

  _emit() {
    const panel = this.openPanel;
    for (const fn of this._listeners) fn(panel);
  }

  /** Close an overlay by name (no-op if it is not open). */
  close(name) {
    const idx = this._stack.findIndex((o) => o.name === name);
    if (idx < 0) return;
    const [entry] = this._stack.splice(idx, 1);
    entry.cleanup?.();
    entry.detach?.();
    entry.el.remove();
    entry.onClose();
    this._emit();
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
