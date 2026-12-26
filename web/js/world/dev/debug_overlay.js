/**
 * Dev-only render statistics (FPS, draw calls, triangles, GPU resources, zoom).
 * Only created when the server summary reports `is_dev`. Hidden by default, toggle with ` or F9, or (touch) five quick taps on empty ground that cannot be bought.
 */

const TOGGLE_TAPS = 5;
const TAP_GAP_MS = 600;

export class DebugOverlay {
  /**
   * @param {{stats:() => object}} scene
   * @param {{onMiss?:() => void}} input  map input, `onMiss` fires for a tap that hits no tile
   */
  constructor(scene, input) {
    this.scene = scene;
    this.el = document.createElement('pre');
    this.el.className = 'debug-overlay';
    this.el.hidden = true;
    document.body.appendChild(this.el);
    this._onKey = (e) => {
      // ` is a dead key on a German layout (e.key 'Dead'), so F9 and the physical key code work too
      if (e.key === '`' || e.key === 'Dead' || e.code === 'Backquote' || e.key === 'F9') this.el.hidden = !this.el.hidden;
    };
    document.addEventListener('keydown', this._onKey);
    this._input = input;
    this._onMiss = input.onMiss;
    let taps = 0;
    let last = 0;
    input.onMiss = () => {
      this._onMiss?.();
      const now = performance.now();
      taps = now - last < TAP_GAP_MS ? taps + 1 : 1;
      last = now;
      if (taps < TOGGLE_TAPS) return;
      taps = 0;
      this.el.hidden = !this.el.hidden;
      this._update();
    };
    this._timer = setInterval(() => this._update(), 500);
    this._update();
  }

  _update() {
    if (this.el.hidden) return;
    const s = this.scene.stats();
    this.el.textContent =
      `fps ${s.fps ? s.fps.toFixed(0) : 'idle'}  calls ${s.calls}  tris ${s.triangles}\n` +
      `geo ${s.geometries}  tex ${s.textures}  dpr ${s.pixelRatio}  shadows ${s.shadows ? 'on (calls x2)' : 'off'}\n` +
      `zoom ${s.zoom.distance.toFixed(1)} (${s.zoom.min} near .. ${s.zoom.max} far)\n` +
      `drawables: ${Object.entries(s.parts).map(([k, v]) => `${k} ${v}`).join('  ')}`;
  }

  destroy() {
    clearInterval(this._timer);
    document.removeEventListener('keydown', this._onKey);
    this._input.onMiss = this._onMiss;
    this.el.remove();
  }
}
