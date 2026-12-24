/**
 * Battle HUD in 3D (F17–F19): critter health bars and status icons (🔥 burn,
 * ❄ slow, ✨ in ruler aura), ruler aura rings, ✨ above debuffed towers, and
 * the castle health bar ("N / M") as a DOM label.
 *
 * Icons are camera-facing sprites (shown only while a status is active). The bars
 * of all critters are two instanced meshes (background, fill) turned like the
 * camera: 2 draw calls instead of 2 per critter. The camera heading is fixed
 * (north up), so "screen right" is world +X, which keeps the bar layout simple.
 */

import { drape, seatHeight } from './ground.js';
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { hexKey, parseKey } from '../../lib/hex.js';
import { hexToWorld } from './terrain.js';
import { TILE_TOP } from './model_rules.js';
import { isCastleTile } from '../rules/map_rules.js';
import { cellsCenter } from '../rules/placement_rules.js';
import { applyLabelScale } from './label_scale.js';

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

const MIN_BARS = 32;

/** All health bars: left-anchored quads (background, fill) facing the camera, one instanced mesh each. */
class BarBatch {
  /** @param {THREE.Object3D} parent */
  constructor(parent) {
    this.parent = parent;
    this._geometry = new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0); // origin at the left edge, centered vertically
    this._back = this._create(0x5a1414, 10, MIN_BARS);
    this._fill = this._create(0x3fb950, 11, MIN_BARS);
    this._m = new THREE.Matrix4();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
  }

  _create(color, order, capacity) {
    const mesh = new THREE.InstancedMesh(this._geometry, new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, side: THREE.DoubleSide }), capacity);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    this.parent.add(mesh);
    return mesh;
  }

  _grow(capacity) {
    for (const key of ['_back', '_fill']) {
      const old = this[key];
      this.parent.remove(old);
      old.dispose();
      this[key] = this._create(old.material.color.getHex(), old.renderOrder, capacity);
      old.material.dispose();
    }
  }

  /**
   * @param {{x:number, y:number, z:number, ratio:number}[]} bars  left end of each bar and its fill (0..1)
   * @param {THREE.Quaternion} facing  the camera's orientation
   */
  update(bars, facing) {
    if (bars.length > this._back.instanceMatrix.count) this._grow(bars.length * 2);
    bars.forEach(({ x, y, z, ratio }, i) => {
      this._p.set(x, y, z);
      this._back.setMatrixAt(i, this._m.compose(this._p, facing, this._s.set(BAR_W, BAR_H, 1)));
      this._fill.setMatrixAt(i, this._m.compose(this._p, facing, this._s.set(BAR_W * ratio, BAR_H, 1)));
    });
    for (const mesh of [this._back, this._fill]) {
      mesh.count = bars.length;
      mesh.visible = bars.length > 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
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
    /** @type {Map<number, {icons:Object<string, THREE.Sprite>, aura:THREE.Mesh|null}>} */
    this._items = new Map();
    /** @type {Map<number, THREE.Sprite>} sid → ✨ */
    this._debuffs = new Map();
    this._auraMaterial = new THREE.MeshBasicMaterial({ color: 0xffc832, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide });
    this._castleBar = this._createCastleBar();
    this._bars = new BarBatch(world.scene);
    this._barList = [];
  }

  update() {
    for (const cid of [...this._items.keys()]) if (!this.battle.critters.has(cid)) this._remove(cid);
    const bars = this._barList;
    bars.length = 0;
    for (const [cid, c] of this.battle.critters) {
      const top = this.critters.topOf(cid);
      if (!top) continue;
      const item = this._items.get(cid) || this._add(cid, c);
      const ratio = c.max_health > 0 ? THREE.MathUtils.clamp(c.health / c.max_health, 0, 1) : 1;
      bars.push({ x: top.x - BAR_W / 2, y: top.y, z: top.z, ratio });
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
    this._bars.update(bars, this.world.camera.quaternion);
    this._updateDebuffs();
    this._updateCastleBar();
  }

  _add(cid, critter) {
    const item = {
      icons: { burn: iconSprite('🔥'), slow: iconSprite('❄️'), aura: iconSprite('✨') },
      aura: null,
    };
    this.world.scene.add(...Object.values(item.icons));
    if (critter.aura_radius > 0) {
      const r = critter.aura_radius * HEX_UNIT;
      item.aura = new THREE.Mesh(new THREE.RingGeometry(r * 0.96, r, 72).rotateX(-Math.PI / 2), this._auraMaterial);
      this.world.scene.add(item.aura);
      drape(item.aura);
    }
    this._items.set(cid, item);
    return item;
  }

  _remove(cid) {
    const item = this._items.get(cid);
    this.world.scene.remove(...Object.values(item.icons));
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
      sprite.position.copy(hexToWorld(s.q, s.r, TILE_TOP + seatHeight([s]) + this.structures.heightAt(key) + 0.2));
      this.world.scene.add(sprite);
      this._debuffs.set(sid, sprite);
    }
  }

  _createCastleBar() {
    const el = document.createElement('div');
    el.className = 'castle-bar';
    el.innerHTML = '<div class="castle-bar__box"><div class="castle-bar__track"><div class="castle-bar__fill"></div></div><span class="castle-bar__text"></span></div>';
    const obj = new CSS2DObject(el);
    obj.visible = false;
    this.world.scene.add(obj);
    return obj;
  }

  _updateCastleBar() {
    const { defenderLife: life, defenderMaxLife: max } = this.battle;
    // An era base covers several tiles: the bar sits above the middle of all of them
    const castle = [...this.mapState.tiles].filter(([, t]) => isCastleTile(t)).map(([key]) => key);
    const show = this.battle.phase === 'in_battle' && life != null && max > 0 && castle.length > 0;
    this._castleBar.visible = show;
    this._castleBar.element.style.display = show ? '' : 'none';
    if (!show) return;
    applyLabelScale(this._castleBar.element, this.world);
    const center = cellsCenter(castle.map(parseKey));
    this._castleBar.position.set(center.x, TILE_TOP + seatHeight(castle.map(parseKey)) + this.structures.heightAt(castle[0]) + 0.45, center.z);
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
    this._bars.update([], this.world.camera.quaternion);
    this._castleBar.visible = false;
    this._castleBar.element.style.display = 'none';
  }
}
