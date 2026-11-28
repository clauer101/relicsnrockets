/**
 * Flying coin/heart icons (F20): DOM effects at a projected map position —
 * coins where a critter died, hearts where one reached the castle.
 */

const COIN = '/assets/sprites/hud/flying_coin.webp';
const HEART = '/assets/sprites/hud/flying_hearth.webp';

export class FlyingIcons {
  /** @param {HTMLElement} stage  element positioned over the canvas */
  constructor(stage) {
    this.layer = document.createElement('div');
    this.layer.className = 'fly-layer';
    stage.appendChild(this.layer);
  }

  /** @param {{x:number, y:number}} pos  canvas coordinates */
  coin(pos, value) {
    this._spawn(pos, COIN, value != null ? `+${Math.round(value)}` : null);
  }

  heart(pos, damage) {
    this._spawn(pos, HEART, damage != null ? `-${Math.round(damage)}` : null, 'fly--damage');
  }

  _spawn({ x, y }, src, label, extraClass = '') {
    const el = document.createElement('div');
    el.className = `fly ${extraClass}`.trim();
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.innerHTML = `<img src="${src}" alt="" class="fly__icon" />${label ? `<span class="fly__label">${label}</span>` : ''}`;
    el.addEventListener('animationend', () => el.remove());
    this.layer.appendChild(el);
  }

  /** Number of icons currently flying (tests). */
  get count() {
    return this.layer.childElementCount;
  }
}
