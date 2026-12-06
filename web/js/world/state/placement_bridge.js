/**
 * Link between the Buildings panel (registered at boot) and the placement
 * controller (created when the 3D world starts).
 *
 * The panel asks `start()` to place a building and reads `active` to lock the
 * other Build buttons; the controller binds the real starter and reports
 * `setActive()`.
 */

export const placementBridge = {
  /** @type {{iid:string, moving:boolean}|null} */
  active: null,
  /** @type {Set<string>} iids of the buildings that stand on the map */
  placed: new Set(),
  _starter: null,
  _listeners: new Set(),

  /** Bind the controller's start function. */
  bind(starter) {
    this._starter = starter;
  },

  /** True once the 3D world can place buildings. */
  get ready() {
    return !!this._starter;
  },

  start(iid, opts = {}) {
    return this._starter?.(iid, opts);
  },

  setActive(active) {
    this.active = active;
    for (const fn of this._listeners) fn(active);
  },

  setPlaced(placed) {
    this.placed = placed;
    for (const fn of this._listeners) fn(this.active);
  },

  /** @returns {Function} unsubscribe */
  on(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  },
};
