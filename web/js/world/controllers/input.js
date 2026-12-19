/**
 * Pointer input on the 3D map → tile clicks and hover.
 *
 * Same click semantics as the classic map (lib/hex_grid.js):
 *   - mouse: a drag beyond 3 px is a pan and suppresses the click
 *   - touch: a tap is < 15 px movement and < 300 ms
 *   - clicks on the same hex within 400 ms are de-duplicated
 * Panning/zooming itself is handled by MapControls in WorldScene.
 */

const MOUSE_DRAG_PX = 3;
const TAP_MOVE_PX = 15;
const TAP_MAX_MS = 300;
const DEDUPE_MS = 400;

export class InputController {
  /**
   * @param {HTMLElement} canvas
   * @param {import('../scene/picking.js').Picker} picker
   * @param {{isTile:(hex:{q:number,r:number}) => boolean,
   *          onTileClick:(hex:{q:number,r:number}) => void,
   *          onTileHover?:(hex:{q:number,r:number}|null) => void,
   *          onObjectClick?:(x:number, y:number) => boolean,
   *          onMiss?:() => void}} handlers
   */
  constructor(canvas, picker, { isTile, onTileClick, onTileHover, onObjectClick, onMiss }) {
    this.canvas = canvas;
    this.picker = picker;
    this.isTile = isTile;
    this.onTileClick = onTileClick;
    this.onTileHover = onTileHover;
    this.onObjectClick = onObjectClick;
    this.onMiss = onMiss;
    this._down = null;
    this._lastClick = { key: null, t: 0 };
    this._hoverKey = null;

    this._onDown = (e) => this._pointerDown(e);
    this._onUp = (e) => this._pointerUp(e);
    this._onMove = (e) => this._pointerMove(e);
    this._onLeave = () => this._setHover(null);
    // The browser took over the gesture (scroll, system gesture): no tap.
    this._onCancel = () => { this._down = null; };
    canvas.addEventListener('pointerdown', this._onDown);
    canvas.addEventListener('pointerup', this._onUp);
    canvas.addEventListener('pointermove', this._onMove);
    canvas.addEventListener('pointerleave', this._onLeave);
    canvas.addEventListener('pointercancel', this._onCancel);
  }

  _local(e) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  /** Map tile under a canvas position, or null. */
  tileAt(x, y) {
    const hex = this.picker.hexAt(x, y);
    return hex && this.isTile(hex) ? hex : null;
  }

  _pointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!e.isPrimary) {
      this._down = null; // second finger → pinch, never a tap
      return;
    }
    this._down = { ...this._local(e), t: performance.now(), type: e.pointerType };
  }

  _pointerUp(e) {
    const down = this._down;
    this._down = null;
    if (!down || !e.isPrimary) return;
    const { x, y } = this._local(e);
    const moved = Math.hypot(x - down.x, y - down.y);
    if (down.type === 'mouse' ? moved > MOUSE_DRAG_PX : moved >= TAP_MOVE_PX || performance.now() - down.t >= TAP_MAX_MS) return;
    this.clickAt(x, y);
  }

  /** Resolve a click at a canvas position (also used by tests). */
  clickAt(x, y) {
    if (this.onObjectClick?.(x, y)) return null; // a drawn object (wall) took the click
    const hex = this.tileAt(x, y);
    if (!hex) {
      this.onMiss?.();
      return null;
    }
    const key = `${hex.q},${hex.r}`;
    const now = performance.now();
    if (key === this._lastClick.key && now - this._lastClick.t < DEDUPE_MS) return null;
    this._lastClick = { key, t: now };
    this.onTileClick(hex);
    return hex;
  }

  _pointerMove(e) {
    if (e.pointerType !== 'mouse' || this._down) return;
    const { x, y } = this._local(e);
    this._setHover(this.tileAt(x, y));
  }

  _setHover(hex) {
    const key = hex ? `${hex.q},${hex.r}` : null;
    if (key === this._hoverKey) return;
    this._hoverKey = key;
    this.canvas.style.cursor = hex ? 'pointer' : '';
    this.onTileHover?.(hex);
  }

  destroy() {
    this.canvas.removeEventListener('pointerdown', this._onDown);
    this.canvas.removeEventListener('pointerup', this._onUp);
    this.canvas.removeEventListener('pointermove', this._onMove);
    this.canvas.removeEventListener('pointerleave', this._onLeave);
    this.canvas.removeEventListener('pointercancel', this._onCancel);
  }
}
