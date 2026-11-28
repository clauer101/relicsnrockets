/**
 * Dev-only render statistics (FPS, draw calls, triangles, GPU resources).
 * Only created when the server summary reports `is_dev`. Toggle with the ` key.
 */

export class DebugOverlay {
  /** @param {{stats:() => object}} scene */
  constructor(scene) {
    this.scene = scene;
    this.el = document.createElement('pre');
    this.el.className = 'debug-overlay';
    document.body.appendChild(this.el);
    this._onKey = (e) => {
      if (e.key === '`') this.el.hidden = !this.el.hidden;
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
      `geo ${s.geometries}  tex ${s.textures}  dpr ${s.pixelRatio}`;
  }

  destroy() {
    clearInterval(this._timer);
    document.removeEventListener('keydown', this._onKey);
    this.el.remove();
  }
}
