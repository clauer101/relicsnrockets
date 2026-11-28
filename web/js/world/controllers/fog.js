/**
 * Fog of war & neighbors (F23–F24): loads the viewport-bounded neighbor tiles
 * (GET /api/map/neighbors) into the map state.
 *
 * Refetches 250 ms after the camera settles (same debounce as the classic map)
 * and whenever the set of own hexes changes (load, bought tile, spectated map).
 * Responses that arrive out of order are dropped.
 */

const DEBOUNCE_MS = 250;

export class FogController {
  /**
   * @param {object} deps
   * @param {import('../scene/world_scene.js').WorldScene} deps.world
   * @param {import('../state/map_state.js').MapState} deps.state
   * @param {import('../scene/picking.js').Picker} deps.picker
   * @param {(bounds:{q0:number,r0:number,q1:number,r1:number}|null) => Promise<object|null>} deps.load
   *   fetches a neighbors response for the visible hex bounds
   */
  constructor({ world, state, picker, load }) {
    this.world = world;
    this.state = state;
    this.picker = picker;
    this._load = load;
    this._timer = null;
    this._seq = 0;
    this._tileKeys = '';
    /** Number of completed fetches (contract tests). */
    this.fetches = 0;
  }

  start() {
    this.world.controls.addEventListener('change', () => this.schedule());
    this.state.on('tiles', () => {
      const keys = [...this.state.tiles.keys()].join(';');
      if (keys === this._tileKeys) return; // tower edits: same hexes, same fog
      this._tileKeys = keys;
      this.schedule();
    });
    this.schedule();
  }

  schedule() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.refresh(), DEBOUNCE_MS);
  }

  async refresh() {
    if (!this.state.tiles.size) return;
    const seq = ++this._seq;
    let data;
    try {
      data = await this._load(this.picker.visibleHexBounds());
    } catch (err) {
      console.warn('[fog] neighbors not loaded:', err.message);
      return;
    }
    if (seq !== this._seq || !data) return;
    this.state.setNeighbors(data);
    this.fetches++;
  }
}
