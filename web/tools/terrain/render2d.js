/** Canvas overview of the whole world. */

import { hexToPixel, pixelToHex, hexCorners, hexDistance } from '../../js/lib/hex.js';
import { ROCK_SHAPES } from './generator.js';
import { statesOf, deckEdges, LAKE, RIVER } from './autotile.js';

export const COLORS = {
  grass: '#4c8a34',
  lake: '#2f76b8',
  river: '#2f76b8',
  bridge: '#a9713c',
  forest: '#23521f',
  field: '#d2ad45',
  rock: '#8b8f96',
};

const CORNERS = hexCorners(0, 0, 1.02);

/** Midpoint of edge i (side shared with DIRS[i]) for a hex of circumradius 1. */
function edgeMid(i) {
  const a = ((30 - 60 * i) * Math.PI) / 180;
  return { x: Math.cos(a) * (Math.sqrt(3) / 2), y: Math.sin(a) * (Math.sqrt(3) / 2) };
}

export class MapView {
  constructor(canvas, { onPick, onHover } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.world = null;
    this.focus = null;
    this.showSpawns = true;
    this.cam = { x: 0, y: 0, scale: 5 }; // world units -> CSS px
    let drag = null;
    canvas.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, y: e.clientY, moved: false };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (drag) {
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        if (drag.moved || Math.hypot(dx, dy) > 4) {
          this.cam.x -= dx / this.cam.scale;
          this.cam.y -= dy / this.cam.scale;
          Object.assign(drag, { x: e.clientX, y: e.clientY, moved: true });
          this.draw();
        }
      } else onHover?.(this.hexAt(e));
    });
    canvas.addEventListener('pointerup', (e) => {
      if (drag && !drag.moved) onPick?.(this.hexAt(e));
      drag = null;
    });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const before = this.pointAt(e);
      this.cam.scale = Math.min(60, Math.max(1.5, this.cam.scale * Math.exp(-e.deltaY * 0.0012)));
      const after = this.pointAt(e);
      this.cam.x += before.x - after.x;
      this.cam.y += before.y - after.y;
      this.draw();
    }, { passive: false });
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  pointAt(e) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: this.cam.x + (e.clientX - rect.left - rect.width / 2) / this.cam.scale,
      y: this.cam.y + (e.clientY - rect.top - rect.height / 2) / this.cam.scale,
    };
  }

  hexAt(e) {
    const p = this.pointAt(e);
    return pixelToHex(p.x, p.y, 1);
  }

  setWorld(world) {
    this.world = world;
    this.draw();
  }

  fit() {
    const rect = this.canvas.getBoundingClientRect();
    if (!this.world || !rect.width) return;
    this.cam = { x: 0, y: 0, scale: Math.min(rect.width, rect.height) / (this.world.params.radius * 3.6) };
    this.draw();
  }

  _path(x, y, corners = CORNERS) {
    const c = this.ctx;
    c.moveTo(x + corners[0].x, y + corners[0].y);
    for (let i = 1; i < corners.length; i++) c.lineTo(x + corners[i].x, y + corners[i].y);
    c.closePath();
  }

  draw() {
    const { canvas, ctx: c, world, cam } = this;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    c.fillStyle = '#10151d';
    c.fillRect(0, 0, canvas.width, canvas.height);
    if (!world) return;
    c.setTransform(dpr * cam.scale, 0, 0, dpr * cam.scale, canvas.width / 2 - cam.x * dpr * cam.scale, canvas.height / 2 - cam.y * dpr * cam.scale);

    const radius = world.params.radius;
    c.fillStyle = COLORS.grass;
    c.beginPath();
    const corner = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]].map(([q, r]) => hexToPixel(q * (radius + 0.45), r * (radius + 0.45), 1));
    this._path(0, 0, corner);
    c.fill();

    const halfW = rect.width / 2 / cam.scale + 2;
    const halfH = rect.height / 2 / cam.scale + 2;
    const visible = [];
    for (const [k, t] of world.tiles) {
      const [q, r] = k.split(',').map(Number);
      const p = hexToPixel(q, r, 1);
      if (Math.abs(p.x - cam.x) < halfW && Math.abs(p.y - cam.y) < halfH) visible.push({ q, r, t, p });
    }

    // Flat fills, one path per color.
    for (const type of ['lake', 'forest', 'field', 'rock']) {
      c.fillStyle = COLORS[type];
      c.beginPath();
      for (const v of visible) if (v.t.type === type) this._path(v.p.x, v.p.y);
      c.fill();
    }

    // River channels and bridge decks.
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.strokeStyle = COLORS.river;
    c.lineWidth = 0.75;
    c.beginPath();
    for (const { t, p } of visible) {
      if (t.type !== 'river' && t.type !== 'bridge') continue;
      statesOf(t.variant, t.rot).forEach((state, i) => {
        if (state !== RIVER && state !== LAKE) return;
        const m = edgeMid(i);
        c.moveTo(p.x, p.y);
        c.lineTo(p.x + m.x, p.y + m.y);
      });
    }
    c.stroke();
    c.strokeStyle = COLORS.bridge;
    c.lineWidth = 0.55;
    c.beginPath();
    for (const { t, p } of visible) {
      if (t.type !== 'bridge') continue;
      const [a, b] = deckEdges(t.variant, t.rot).map(edgeMid);
      c.moveTo(p.x + a.x, p.y + a.y);
      c.lineTo(p.x, p.y);
      c.lineTo(p.x + b.x, p.y + b.y);
    }
    c.stroke();

    if (cam.scale > 6) this._drawDetails(visible);

    if (this.showSpawns) {
      c.strokeStyle = 'rgba(255,255,255,0.7)';
      c.lineWidth = Math.max(0.15, 1.2 / cam.scale);
      c.beginPath();
      for (const s of world.slots) {
        const p = hexToPixel(s.q, s.r, 1);
        this._path(p.x, p.y, hexCorners(0, 0, 1.3));
      }
      c.stroke();
    }
    if (this.focus) {
      const p = hexToPixel(this.focus.q, this.focus.r, 1);
      c.strokeStyle = '#ff4d6d';
      c.lineWidth = Math.max(0.3, 2 / cam.scale);
      c.beginPath();
      c.arc(p.x, p.y, 2, 0, Math.PI * 2);
      c.stroke();
    }
  }

  /** Small symbols, only when zoomed in: tree dots, crop lines, outlines of multi-hex rocks. */
  _drawDetails(visible) {
    const c = this.ctx;
    c.fillStyle = '#3f7a34';
    c.beginPath();
    for (const { t, p } of visible) {
      if (t.type !== 'forest') continue;
      for (const [dx, dy] of [[-0.35, 0.15], [0.3, -0.25], [0.15, 0.4]]) {
        c.moveTo(p.x + dx + 0.24, p.y + dy);
        c.arc(p.x + dx, p.y + dy, 0.24, 0, Math.PI * 2);
      }
    }
    c.fill();
    c.strokeStyle = 'rgba(110,80,20,0.6)';
    c.lineWidth = 0.08;
    c.beginPath();
    for (const { t, p } of visible) {
      if (t.type !== 'field') continue;
      for (const dy of [-0.35, 0, 0.35]) {
        c.moveTo(p.x - 0.55, p.y + dy);
        c.lineTo(p.x + 0.55, p.y + dy);
      }
    }
    c.stroke();
    c.strokeStyle = '#c3c7ce';
    c.lineWidth = 0.14;
    c.beginPath();
    for (const { q, r, t } of visible) {
      if (t.type !== 'rock' || !t.variant || ROCK_SHAPES[t.variant].length < 2) continue;
      for (const { q: a, r: b } of rockCells(this.world, q, r)) {
        const pa = hexToPixel(q, r, 1);
        const pb = hexToPixel(a, b, 1);
        if (hexDistance({ q, r }, { q: a, r: b })) {
          c.moveTo(pa.x, pa.y);
          c.lineTo(pb.x, pb.y);
        }
      }
    }
    c.stroke();
  }
}

/** All hexes of the rock anchored at (q, r). */
function rockCells(world, q, r) {
  const out = [];
  for (let a = q - 3; a <= q + 3; a++) {
    for (let b = r - 3; b <= r + 3; b++) {
      const anchor = world.tiles.get(`${a},${b}`)?.anchor;
      if (anchor && anchor[0] === q && anchor[1] === r) out.push({ q: a, r: b });
    }
  }
  return out;
}
