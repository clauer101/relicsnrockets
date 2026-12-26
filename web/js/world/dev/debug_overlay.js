/**
 * Dev-only render statistics (FPS, draw calls, triangles, GPU resources, zoom).
 * Only created when the server summary reports `is_dev`. Toggle with ` or F9.
 */

export class DebugOverlay {
  /** @param {{stats:() => object}} scene */
  constructor(scene) {
    this.scene = scene;
    this.el = document.createElement('pre');
    this.el.className = 'debug-overlay';
    document.body.appendChild(this.el);
    this._onKey = (e) => {
      // ` is a dead key on a German layout (e.key 'Dead'), so F9 and the physical key code work too
      if (e.key === '`' || e.key === 'Dead' || e.code === 'Backquote' || e.key === 'F9') this.el.hidden = !this.el.hidden;
    };
    document.addEventListener('keydown', this._onKey);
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
    this.el.remove();
  }
}
