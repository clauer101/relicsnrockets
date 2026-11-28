/**
 * Battle HUD in 3D (F17–F19): critter health bars and status icons (🔥 burn,
 * ❄ slow, ✨ in ruler aura), ruler aura rings, ✨ above debuffed towers, and
 * the castle health bar ("N / M") as a DOM label.
 *
 * Bars and icons are camera-facing sprites. The camera heading is fixed (north
 * up), so "screen right" is world +X, which keeps the bar layout simple.
 */

import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { hexKey, parseKey } from '../../lib/hex.js';
import { hexToWorld } from './terrain.js';
import { TILE_TOP } from './model_rules.js';

const BAR_W = 0.55;
const BAR_H = 0.07;
const ICON = 0.18;
const HEX_UNIT = Math.sqrt(3);

const _textures = new Map();
/** Emoji rendered once into a texture. */
function emojiTexture(emoji) {
  if (!_textures.has(emoji)) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.font = '52px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(emoji, 32, 36);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    _textures.set(emoji, tex);
  }
  return _textures.get(emoji);
}

function barSprite(color) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ color, depthTest: false }));
  s.center.set(0, 0.5);
  s.renderOrder = 10;
  return s;
}

function iconSprite(emoji) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: emojiTexture(emoji), depthTest: false, transparent: true }));
  s.scale.set(ICON, ICON, 1);
  s.renderOrder = 11;
  return s;
}

export class BattleHud {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {import('../state/battle_state.js').BattleState} battle
   * @param {import('../state/map_state.js').MapState} mapState
   * @param {import('./critters.js').CrittersLayer} critters
   * @param {import('./structures.js').StructuresLayer} structures
   */
  constructor(world, battle, mapState, critters, structures) {
    this.world = world;
    this.battle = battle;
    this.mapState = mapState;
    this.critters = critters;
    this.structures = structures;
    /** @type {Map<number, {bg:THREE.Sprite, fg:THREE.Sprite, icons:Object<string, THREE.Sprite>, aura:THREE.Mesh|null}>} */
    this._items = new Map();
    /** @type {Map<number, THREE.Sprite>} sid → ✨ */
    this._debuffs = new Map();
    this._auraMaterial = new THREE.MeshBasicMaterial({ color: 0xffc832, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide });
    this._castleBar = this._createCastleBar();
  }

  update() {
    for (const cid of [...this._items.keys()]) if (!this.battle.critters.has(cid)) this._remove(cid);
    for (const [cid, c] of this.battle.critters) {
      const top = this.critters.topOf(cid);
      if (!top) continue;
      const item = this._items.get(cid) || this._add(cid, c);
      const ratio = c.max_health > 0 ? THREE.MathUtils.clamp(c.health / c.max_health, 0, 1) : 1;
      const left = top.x - BAR_W / 2;
      item.bg.position.set(left, top.y, top.z);
      item.fg.position.set(left, top.y, top.z + 0.001);
      item.fg.scale.set(BAR_W * ratio, BAR_H, 1);
      const active = [
        ['burn', c.burn_remaining_ms > 0],
        ['slow', c.slow_remaining_ms > 0],
        ['aura', c.in_aura && !(c.aura_radius > 0)],
      ].filter(([, on]) => on).map(([k]) => k);
      for (const [k, icon] of Object.entries(item.icons)) icon.visible = active.includes(k);
      active.forEach((k, i) => item.icons[k].position.set(top.x + (i - (active.length - 1) / 2) * ICON, top.y + ICON * 0.9, top.z));
      if (item.aura) {
        const ground = this.critters.centerOf(cid);
        item.aura.position.set(ground.x, TILE_TOP + 0.03, ground.z);
      }
    }
    this._updateDebuffs();
    this._updateCastleBar();
  }

  _add(cid, critter) {
    const item = {
      bg: barSprite(0x5a1414),
      fg: barSprite(0x3fb950),
      icons: { burn: iconSprite('🔥'), slow: iconSprite('❄️'), aura: iconSprite('✨') },
      aura: null,
    };
    item.bg.scale.set(BAR_W, BAR_H, 1);
    this.world.scene.add(item.bg, item.fg, ...Object.values(item.icons));
    if (critter.aura_radius > 0) {
      const r = critter.aura_radius * HEX_UNIT;
      item.aura = new THREE.Mesh(new THREE.RingGeometry(r * 0.96, r, 72).rotateX(-Math.PI / 2), this._auraMaterial);
      this.world.scene.add(item.aura);
    }
    this._items.set(cid, item);
    return item;
  }

  _remove(cid) {
    const item = this._items.get(cid);
    this.world.scene.remove(item.bg, item.fg, ...Object.values(item.icons));
    item.bg.material.dispose();
    item.fg.material.dispose();
    for (const icon of Object.values(item.icons)) icon.material.dispose();
    if (item.aura) {
      this.world.scene.remove(item.aura);
      item.aura.geometry.dispose();
    }
    this._items.delete(cid);
  }

  _updateDebuffs() {
    for (const [sid, sprite] of this._debuffs) {
      if (!this.battle.debuffedSids.has(sid)) {
        this.world.scene.remove(sprite);
        sprite.material.dispose();
        this._debuffs.delete(sid);
      }
    }
    for (const sid of this.battle.debuffedSids) {
      const s = this.battle.structures.get(sid);
      if (!s || this._debuffs.has(sid)) continue;
      const sprite = iconSprite('✨');
      const key = hexKey(s.q, s.r);
      sprite.position.copy(hexToWorld(s.q, s.r, TILE_TOP + this.structures.heightAt(key) + 0.2));
      this.world.scene.add(sprite);
      this._debuffs.set(sid, sprite);
    }
  }

  _createCastleBar() {
    const el = document.createElement('div');
    el.className = 'castle-bar';
    el.innerHTML = '<div class="castle-bar__track"><div class="castle-bar__fill"></div></div><span class="castle-bar__text"></span>';
    const obj = new CSS2DObject(el);
    obj.visible = false;
    this.world.scene.add(obj);
    return obj;
  }

  _updateCastleBar() {
    const { defenderLife: life, defenderMaxLife: max } = this.battle;
    const castleKey = [...this.mapState.tiles].find(([, t]) => t.type === 'castle')?.[0];
    const show = this.battle.phase === 'in_battle' && life != null && max > 0 && !!castleKey;
    this._castleBar.visible = show;
    this._castleBar.element.style.display = show ? '' : 'none';
    if (!show) return;
    const { q, r } = parseKey(castleKey);
    this._castleBar.position.copy(hexToWorld(q, r, TILE_TOP + this.structures.heightAt(castleKey) + 0.45));
    const ratio = THREE.MathUtils.clamp(life / max, 0, 1);
    const fill = this._castleBar.element.querySelector('.castle-bar__fill');
    fill.style.width = `${ratio * 100}%`;
    fill.style.background = `hsl(${ratio * 120}, 70%, 45%)`;
    this._castleBar.element.querySelector('.castle-bar__text').textContent = `${Math.round(life)} / ${Math.round(max)}`;
  }

  clear() {
    for (const cid of [...this._items.keys()]) this._remove(cid);
    for (const sprite of this._debuffs.values()) {
      this.world.scene.remove(sprite);
      sprite.material.dispose();
    }
    this._debuffs.clear();
    this._castleBar.visible = false;
    this._castleBar.element.style.display = 'none';
  }
}
