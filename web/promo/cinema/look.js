/**
 * Cinema look: render quality, sky, light moods, land to the horizon,
 * post effects (depth of field, bloom) and the HUD switch.
 *
 * Everything here changes only the running page; the game code stays as it is.
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { hexToPixel, parseKey } from '/js/lib/hex.js';

/**
 * Light moods. Colors are hex numbers, `sun` is the sun direction (from the
 * scene toward the sun), intensities follow the game defaults (sun 2.4, hemi 1.2).
 */
export const MOODS = {
  // the game's own light, with a sky instead of the flat background
  day: {
    skyTop: 0x5d8fc9, skyHorizon: 0xcfe0ee, ground: 0x2c3a26,
    sun: [12, 22, 8], sunColor: 0xfff1d6, sunIntensity: 2.4,
    hemiSky: 0xdfefff, hemiGround: 0x3a3020, hemiIntensity: 1.2, env: 0.25, exposure: 1.0,
    fog: [28, 105],
  },
  dawn: {
    skyTop: 0x41577f, skyHorizon: 0xf2b787, ground: 0x2a3122,
    sun: [-16, 7, 10], sunColor: 0xffc58f, sunIntensity: 2.6,
    hemiSky: 0xb7c6e6, hemiGround: 0x3a2c20, hemiIntensity: 0.9, env: 0.2, exposure: 1.05,
    fog: [24, 95],
  },
  golden: {
    skyTop: 0x4d6fa6, skyHorizon: 0xf4cf8e, ground: 0x2f3a24,
    sun: [18, 10, -6], sunColor: 0xffd08a, sunIntensity: 2.8,
    hemiSky: 0xe6e3d0, hemiGround: 0x3d3020, hemiIntensity: 1.0, env: 0.25, exposure: 1.05,
    fog: [26, 100],
  },
  dusk: {
    skyTop: 0x1d2340, skyHorizon: 0xb06a5a, ground: 0x1d2219,
    sun: [-18, 5, -10], sunColor: 0xff9a6a, sunIntensity: 1.8,
    hemiSky: 0x8090c0, hemiGround: 0x2a2020, hemiIntensity: 0.7, env: 0.2, exposure: 1.0,
    fog: [20, 80],
  },
  storm: {
    skyTop: 0x2a3038, skyHorizon: 0x7d8790, ground: 0x232a22,
    sun: [10, 24, 14], sunColor: 0xe8eef5, sunIntensity: 2.0,
    hemiSky: 0xb8c4d0, hemiGround: 0x2d2a24, hemiIntensity: 1.0, env: 0.3, exposure: 0.95,
    fog: [20, 85],
  },
};

/** Sharp band of the depth of field: +- this share of the focus distance. */
const SHARP_BAND = 0.3;

const HUD_CSS = `
body.cinema #hud-bar, body.cinema #hud-left, body.cinema #hud-dock, body.cinema #hud-battle,
body.cinema #loading-status, body.cinema #boot-status, body.cinema #bottom-tint,
body.cinema .debug-overlay, body.cinema .ruler-mode-btn, body.cinema .map-banner { display: none !important; }
body.cinema.cinema-no-overlays #overlay-root > * { display: none !important; }
body.cinema.cinema-no-labels .world-labels { display: none !important; }
`;

export class Look {
  /** @param {object} app  window.__world */
  constructor(app) {
    this.app = app;
    this.world = app.world;
    this.renderer = this.world.renderer;
    this.scene = this.world.scene;
    this._installQuality();
    this._installSky();
    this._installEnvironment();
    this._installComposer();
    this._installHudCss();
    this.land = null;
    this.mood('day');
  }

  _installQuality() {
    const w = this.world;
    this.renderer.setPixelRatio(window.devicePixelRatio);
    w._resize();
    // flags, fire and smoke at every zoom level; ambient clips on
    w.lodView.effects = { on: 0, off: 0 };
    this.app.structures.setAmbientEnabled?.(true);
    const sun = w.sun;
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.02;
    w.camera.near = 0.03;
    w.camera.far = 600;
    w.camera.updateProjectionMatrix();
    this.hemi = this.scene.children.find((o) => o.isHemisphereLight);
  }

  /** Gradient sky dome that follows the camera (no fog, drawn first). */
  _installSky() {
    const material = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        top: { value: new THREE.Color() },
        horizon: { value: new THREE.Color() },
        ground: { value: new THREE.Color() },
        sunDir: { value: new THREE.Vector3(0, 1, 0) },
        sunColor: { value: new THREE.Color() },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww;
        }`,
      fragmentShader: `
        uniform vec3 top; uniform vec3 horizon; uniform vec3 ground; uniform vec3 sunDir; uniform vec3 sunColor;
        varying vec3 vDir;
        void main() {
          float h = vDir.y;
          vec3 c = h > 0.0 ? mix(horizon, top, pow(clamp(h, 0.0, 1.0), 0.55)) : mix(horizon, ground, clamp(-h * 6.0, 0.0, 1.0));
          float s = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
          c += sunColor * (pow(s, 64.0) * 0.6 + pow(s, 6.0) * 0.18);
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(400, 48, 24), material);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1000;
    this.sky.onBeforeRender = (_r, _s, camera) => this.sky.position.copy(camera.position);
    this.scene.add(this.sky);
    this.scene.background = null;
  }

  _installEnvironment() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
  }

  _installComposer() {
    const r = this.renderer;
    const size = r.getSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x * r.getPixelRatio(), size.y * r.getPixelRatio(), {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    const composer = new EffectComposer(r, target);
    composer.setPixelRatio(r.getPixelRatio());
    composer.setSize(size.x, size.y);
    composer.addPass(new RenderPass(this.scene, this.world.camera));
    this.bokeh = new BokehPass(this.scene, this.world.camera, { focus: 10, aperture: 0.002, maxblur: 0.008 });
    this.bokeh.enabled = false;
    // BokehPass is only sharp in a single plane. Keep a whole band around the focus
    // distance sharp (+-`sharp` as a share of that distance), blur only beyond it.
    const material = this.bokeh.materialBokeh;
    const factorLine = 'float factor = ( focus + viewZ );';
    if (!material.fragmentShader.includes(factorLine)) throw new Error('BokehShader changed: sharp band not applied');
    material.uniforms.sharp = { value: SHARP_BAND };
    material.fragmentShader = 'uniform float sharp;\n' + material.fragmentShader.replace(factorLine, `
      float factor = ( focus + viewZ );
      factor = sign( factor ) * max( abs( factor ) - focus * sharp, 0.0 );`);
    composer.addPass(this.bokeh);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.35, 0.6, 0.88);
    composer.addPass(this.bloom);
    composer.addPass(new OutputPass());
    this.composer = composer;

    // The world renders through the composer; passes inside it call the original render.
    const original = r.render.bind(r);
    let inside = false;
    r.render = (scene, camera) => {
      if (inside || scene !== this.scene) return original(scene, camera);
      inside = true;
      try {
        composer.render();
      } finally {
        inside = false;
      }
    };
  }

  _installHudCss() {
    const style = document.createElement('style');
    style.textContent = HUD_CSS;
    document.head.appendChild(style);
    document.body.classList.add('cinema', 'cinema-no-overlays', 'cinema-no-labels');
  }

  /** Show or hide parts of the interface: {overlays, labels} (the HUD bars stay hidden). */
  ui({ overlays = false, labels = false } = {}) {
    document.body.classList.toggle('cinema-no-overlays', !overlays);
    document.body.classList.toggle('cinema-no-labels', !labels);
  }

  /**
   * Apply a light mood, optionally with overrides ({...MOODS.dusk, sunIntensity: 2}).
   * @param {string|object} nameOrMood
   */
  mood(nameOrMood, overrides = {}) {
    const m = { ...(typeof nameOrMood === 'string' ? MOODS[nameOrMood] : nameOrMood), ...overrides };
    this.current = m;
    const u = this.sky.material.uniforms;
    u.top.value.set(m.skyTop);
    u.horizon.value.set(m.skyHorizon);
    u.ground.value.set(m.ground);
    u.sunColor.value.set(m.sunColor);
    u.sunDir.value.set(...m.sun).normalize();
    const sun = this.world.sun;
    sun.color.set(m.sunColor);
    sun.intensity = m.sunIntensity;
    sun.position.copy(sun.target.position).add(new THREE.Vector3(...m.sun));
    if (this.hemi) {
      this.hemi.color.set(m.hemiSky);
      this.hemi.groundColor.set(m.hemiGround);
      this.hemi.intensity = m.hemiIntensity;
    }
    this.scene.environmentIntensity = m.env;
    this.renderer.toneMappingExposure = m.exposure;
    this.scene.fog = new THREE.Fog(m.skyHorizon, m.fog[0], m.fog[1]);
    this.world.ground.material.color.set(m.ground);
  }

  /** Shadow camera around a point (tighter = sharper shadows for close-ups). */
  shadowAround(center, radius) {
    const sun = this.world.sun;
    const c = new THREE.Vector3(...center);
    sun.target.position.copy(c);
    sun.position.copy(c).add(new THREE.Vector3(...this.current.sun));
    Object.assign(sun.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: 0.5, far: 120 });
    sun.shadow.camera.updateProjectionMatrix();
  }

  /**
   * Depth of field: {focus (world units from the camera), aperture, maxblur, sharp}; null switches it off.
   * @param {{focus:number, aperture?:number, maxblur?:number, sharp?:number}|null} dof
   */
  dof(dof) {
    this.bokeh.enabled = !!dof;
    if (!dof) return;
    const u = this.bokeh.uniforms;
    u.focus.value = dof.focus;
    u.aperture.value = dof.aperture ?? 0.002;
    u.maxblur.value = dof.maxblur ?? 0.008;
    u.sharp.value = dof.sharp ?? SHARP_BAND;
  }

  /**
   * Critter health bars on or off (they draw on top of everything, which suits the battle shots but not close
   * views through gaps). The battle HUD switches the meshes on every update, so its update is wrapped.
   */
  bars(show) {
    const batch = this.app.hud._bars;
    if (!batch._promoWrapped) {
      const update = batch.update.bind(batch);
      batch.update = (...args) => {
        update(...args);
        if (batch._promoShow === false) batch._back.visible = batch._fill.visible = false;
      };
      batch._promoWrapped = true;
    }
    batch._promoShow = show;
    batch._back.visible = show;
    batch._fill.visible = show;
  }

  /**
   * Castle life counter ("7 / 48" with a heart) in the style of the old promo; null removes it.
   * @param {{life:number, max:number}|null} v
   */
  lifeBar(v) {
    let el = document.getElementById('cinema-life');
    if (!v) { el?.remove(); return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'cinema-life';
      el.style.cssText = 'position:fixed;left:50%;top:7%;transform:translateX(-50%);z-index:50;min-width:26vmin;padding:1.1vmin 2.4vmin;'
        + 'background:rgba(20,10,10,.72);border:.25vmin solid rgba(255,255,255,.55);border-radius:1.2vmin;color:#fff;'
        + 'font:700 4.2vmin/1 Cinzel,Georgia,serif;letter-spacing:.2vmin;text-align:center;box-shadow:0 0 3vmin rgba(0,0,0,.6)';
      el.innerHTML = '<div style="height:1.5vmin;background:#4a1414;border-radius:1vmin;overflow:hidden;margin-bottom:1.2vmin"><div id="cinema-life-fill" style="height:100%;background:linear-gradient(#e5483b,#a31d1d)"></div></div><span id="cinema-life-text"></span>';
      document.body.appendChild(el);
    }
    el.querySelector('#cinema-life-fill').style.width = `${Math.max(0, Math.min(1, v.life / v.max)) * 100}%`;
    el.querySelector('#cinema-life-text').textContent = `❤ ${Math.ceil(v.life)} / ${v.max}`;
  }

  /** Bloom strength (0 = off) and threshold (luminance above which things glow). */
  glow(strength, threshold = 0.88, radius = 0.6) {
    this.bloom.enabled = strength > 0;
    this.bloom.strength = strength;
    this.bloom.threshold = threshold;
    this.bloom.radius = radius;
  }

  /**
   * Grass hexes around the map up to `radius` hexes, fading into the fog, so
   * low camera angles see land instead of the edge of the world.
   * @param {number} radius
   * @param {{tint?:number[]}} [opts]  tint: grass color multiplier (r, g, b)
   */
  extendLand(radius = 55, { tint = [0.62, 0.7, 0.5] } = {}) {
    const terrain = this.app.terrain;
    if (this.land) for (const m of this.land) { this.scene.remove(m); m.dispose(); }
    const taken = new Set([...this.app.state.tiles.keys()]);
    let cq = 0;
    let cr = 0;
    for (const key of taken) {
      const { q, r } = parseKey(key);
      cq += q;
      cr += r;
    }
    cq = Math.round(cq / Math.max(1, taken.size));
    cr = Math.round(cr / Math.max(1, taken.size));
    const hexes = [];
    for (let q = -radius; q <= radius; q++) {
      for (let r = Math.max(-radius, -q - radius); r <= Math.min(radius, -q + radius); r++) {
        const key = `${cq + q},${cr + r}`;
        if (!taken.has(key)) hexes.push([cq + q, cr + r]);
      }
    }
    const rand = (i) => ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1;
    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    this.land = terrain._parts.map(({ geometry, material }) => {
      const im = new THREE.InstancedMesh(geometry, material, hexes.length);
      im.receiveShadow = true;
      hexes.forEach(([q, r], i) => {
        const p = hexToPixel(q, r, 1);
        // slight height noise breaks the flat grid in the distance
        matrix.makeTranslation(p.x, -0.06 * rand(i * 7 + 1), p.y);
        im.setMatrixAt(i, matrix);
        // muted, slightly varied grass (the own-tile tint of the game is saturated green)
        const shade = 0.8 + 0.2 * rand(i * 3 + 2);
        im.setColorAt(i, color.setRGB(tint[0] * shade, tint[1] * shade, tint[2] * shade));
      });
      im.computeBoundingSphere();
      this.scene.add(im);
      return im;
    });
  }
}
