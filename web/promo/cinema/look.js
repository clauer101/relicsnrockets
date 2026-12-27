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
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { hexDisk, hexKey, hexToPixel, parseKey } from '/js/lib/hex.js';
import { valueNoise } from '/tools/terrain/generator.js';
import { refineTriangle, weld } from '/tools/terrain/refine.js';
import { bendable, hasRelief } from '/js/world/scene/ground.js';
import { PathLayer } from '/js/world/scene/path_layer.js';

/**
 * Light moods. Colors are hex numbers, `sun` is the sun direction (from the
 * scene toward the sun), intensities follow the game defaults (sun 2.4, hemi 1.2).
 * `clouds`: how much of the cloud cover shows (0-1), `skyTurn`: rotation of the clouds in degrees.
 */
export const MOODS = {
  // the game's own light, with a sky instead of the flat background
  day: {
    skyTop: 0x5d8fc9, skyHorizon: 0xcfe0ee, ground: 0x2c3a26,
    sun: [12, 22, 8], sunColor: 0xfff1d6, sunIntensity: 2.4,
    hemiSky: 0xdfefff, hemiGround: 0x3a3020, hemiIntensity: 1.2, env: 0.25, exposure: 1.0,
    fog: [40, 150], clouds: 0.95, skyTurn: 0,
  },
  dawn: {
    skyTop: 0x41577f, skyHorizon: 0xf2b787, ground: 0x2a3122,
    sun: [-16, 7, 10], sunColor: 0xffc58f, sunIntensity: 2.6,
    hemiSky: 0xb7c6e6, hemiGround: 0x3a2c20, hemiIntensity: 0.9, env: 0.2, exposure: 1.05,
    fog: [34, 135], clouds: 0.75, skyTurn: 150,
  },
  golden: {
    skyTop: 0x4d6fa6, skyHorizon: 0xf4cf8e, ground: 0x2f3a24,
    sun: [18, 10, -6], sunColor: 0xffd08a, sunIntensity: 2.8,
    hemiSky: 0xe6e3d0, hemiGround: 0x3d3020, hemiIntensity: 1.0, env: 0.25, exposure: 1.05,
    fog: [38, 145], clouds: 0.85, skyTurn: 60,
  },
  dusk: {
    skyTop: 0x1d2340, skyHorizon: 0xb06a5a, ground: 0x1d2219,
    sun: [-18, 5, -10], sunColor: 0xff9a6a, sunIntensity: 1.8,
    hemiSky: 0x8090c0, hemiGround: 0x2a2020, hemiIntensity: 0.7, env: 0.2, exposure: 1.0,
    fog: [30, 125], clouds: 0.8, skyTurn: 200,
  },
  storm: {
    skyTop: 0x2a3038, skyHorizon: 0x7d8790, ground: 0x232a22,
    sun: [10, 24, 14], sunColor: 0xe8eef5, sunIntensity: 2.0,
    hemiSky: 0xb8c4d0, hemiGround: 0x2d2a24, hemiIntensity: 1.0, env: 0.3, exposure: 0.95,
    fog: [28, 120], clouds: 1, skyTurn: 300,
  },
};

/** Sharp band of the depth of field: +- this share of the focus distance. */
const SHARP_BAND = 0.3;

/** Photographed sky the clouds come from (promo.vite.config.js serves it). */
const CLOUDS = '/promo-sky/kloofendal_48d_partly_cloudy_puresky_2k.hdr';
/** Degrees per second. */
const CLOUD_DRIFT = 0.12;

const HUD_CSS = `
body.cinema #hud-bar, body.cinema #hud-left, body.cinema #hud-dock, body.cinema #hud-battle,
body.cinema #loading-status, body.cinema #boot-status, body.cinema #bottom-tint,
body.cinema .ruler-mode-btn, body.cinema .map-banner { display: none !important; }
body.cinema.cinema-no-overlays #overlay-root > * { display: none !important; }
body.cinema.cinema-no-labels .world-labels { display: none !important; }
`;

/** Triangles of the road and the meadow on camera: small enough that the road never dips into a slope. */
const FINE_EDGE = 0.3;
const fineCache = new WeakMap();

/** Copy of a geometry with every triangle split down to FINE_EDGE. */
function refined(geometry) {
  if (fineCache.has(geometry)) return fineCache.get(geometry);
  const names = Object.keys(geometry.attributes).sort((a, b) => (b === 'position') - (a === 'position'));
  const attributes = names.map((n) => geometry.attributes[n]);
  const vertex = (i) => attributes.flatMap((a) => Array.from({ length: a.itemSize }, (_, c) => a.getComponent(i, c)));
  const { index } = geometry;
  const count = index ? index.count : attributes[0].count;
  const triangles = [];
  for (let i = 0; i < count; i += 3) refineTriangle([0, 1, 2].map((k) => vertex(index ? index.getX(i + k) : i + k)), triangles, FINE_EDGE);
  const { vertices, index: merged } = weld(triangles.flat());
  const out = new THREE.BufferGeometry();
  let offset = 0;
  attributes.forEach((a, n) => {
    const data = new Float32Array(vertices.length * a.itemSize);
    vertices.forEach((v, i) => data.set(v.slice(offset, offset + a.itemSize), i * a.itemSize));
    out.setAttribute(names[n], new THREE.BufferAttribute(data, a.itemSize));
    offset += a.itemSize;
  });
  out.setIndex(merged);
  fineCache.set(geometry, out);
  return out;
}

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
    this.app.structures.setAmbientEnabled?.(true);
    const sun = w.sun;
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.02;
    // the game stretches light and ground over the whole map on every change: shots set their own
    w.setMapBounds = () => {};
    w.camera.near = 0.03;
    w.camera.far = 600;
    w.camera.updateProjectionMatrix();
    this.hemi = this.scene.children.find((o) => o.isHemisphereLight);
  }

  /**
   * Sky dome that follows the camera (no fog, drawn first): a gradient in the colors of the mood with the clouds
   * of a photographed sky, recolored to match. The clouds drift slowly with the clock.
   */
  _installSky() {
    const material = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        top: { value: new THREE.Color() },
        horizon: { value: new THREE.Color() },
        sunDir: { value: new THREE.Vector3(0, 1, 0) },
        sunColor: { value: new THREE.Color() },
        cloudMap: { value: null },
        clouds: { value: 0 },
        turn: { value: 0 },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = position;
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww;
        }`,
      fragmentShader: `
        uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; uniform vec3 sunColor;
        uniform sampler2D cloudMap; uniform float clouds; uniform float turn;
        varying vec3 vDir;
        void main() {
          vec3 dir = normalize(vDir);
          float h = max(dir.y, 0.0); // below the horizon: the color the land fades into
          vec3 c = mix(horizon, top, pow(h, 0.55));
          float s = max(dot(dir, normalize(sunDir)), 0.0);
          if (clouds > 0.0) {
            vec2 uv = vec2(fract(atan(dir.z, dir.x) / 6.2831853 + 0.5 + turn), asin(clamp(h, 0.0, 1.0)) / 3.1415927 + 0.5);
            vec3 photo = texture2D(cloudMap, uv).rgb;
            // clouds are gray to white, the sky between them is blue
            float gray = min(photo.r, min(photo.g, photo.b)) / max(max(photo.r, max(photo.g, photo.b)), 1e-3);
            float cover = smoothstep(0.42, 0.86, gray) * smoothstep(0.015, 0.09, h) * clouds;
            float light = clamp(dot(photo, vec3(0.33)) * 0.9, 0.0, 1.0);
            vec3 shade = mix(top, horizon, 0.55) * 0.82;
            vec3 lit = mix(horizon, sunColor, 0.45) * (1.06 + 0.25 * pow(s, 4.0));
            c = mix(c, mix(shade, lit, light), cover);
          }
          c += sunColor * (pow(s, 64.0) * 0.6 + pow(s, 6.0) * 0.18);
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(400, 48, 24), material);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1000;
    this.sky.onBeforeRender = (_r, _s, camera) => {
      this.sky.position.copy(camera.position);
      material.uniforms.turn.value = ((this.current?.skyTurn ?? 0) + performance.now() / 1000 * CLOUD_DRIFT) / 360;
    };
    this.scene.add(this.sky);
    this.scene.background = null;
  }

  /** Load the cloud picture (before the clock freezes); without it the sky stays a plain gradient. */
  async loadSky() {
    const texture = await new RGBELoader().loadAsync(CLOUDS).catch(() => null);
    if (!texture) { console.warn('[promo] no cloud picture, plain sky'); return; }
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.wrapS = THREE.RepeatWrapping;
    this.sky.material.uniforms.cloudMap.value = texture;
    this.mood(this.current);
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
    material.uniforms.front = { value: 1 };
    material.fragmentShader = 'uniform float sharp;\nuniform float front;\n' + material.fragmentShader.replace(factorLine, `
      float factor = ( focus + viewZ );
      factor = sign( factor ) * max( abs( factor ) - focus * sharp, 0.0 );
      if ( factor > 0.0 ) factor *= front;`);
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
    u.clouds.value = u.cloudMap.value ? m.clouds ?? 0 : 0;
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
    // the plane under the tiles goes on to the horizon behind the last hexes
    this.world.ground.material.color.set(m.ground);
    this.world.ground.scale.setScalar(4);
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
   * Depth of field: {focus (world units from the camera), aperture, maxblur, sharp, front}; null switches it off.
   * `front` scales the blur of everything nearer than the focus (0 = the foreground stays sharp).
   * @param {{focus:number, aperture?:number, maxblur?:number, sharp?:number, front?:number}|null} dof
   */
  dof(dof) {
    this.bokeh.enabled = !!dof;
    if (!dof) return;
    const u = this.bokeh.uniforms;
    u.focus.value = dof.focus;
    u.aperture.value = dof.aperture ?? 0.002;
    u.maxblur.value = dof.maxblur ?? 0.008;
    u.sharp.value = dof.sharp ?? SHARP_BAND;
    u.front.value = dof.front ?? 1;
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
   * Draw the whole land around the world center, not only what the empire sees (the game fogs the rest).
   * The game's terrain layer still draws every tile: lakes, rivers, forest, fields, rocks. For the camera
   *  - the meadows vary a little in color, own tiles are tinted less than in the game,
   *  - the rocks far out are stretched into a mountain range (`peaks`, 1 = as in the game).
   * @param {number} [radius]  hexes around (0, 0)
   * @param {{own?:number, peaks?:number}} [opts]  own: strength of the green on own tiles, 0-1
   */
  showLand(radius = 60, { own = 0.12, peaks = 3.1 } = {}) {
    if (!hasRelief()) console.warn('[promo] this map has no terrain');
    const { terrain, state } = this.app;
    const noise = valueNoise(7);
    const colors = new Map();
    const natural = (key) => {
      if (!colors.has(key)) {
        const { q, r } = parseKey(key);
        const p = hexToPixel(q, r, 1);
        const wide = noise(p.x / 9 + 80, p.y / 9 + 80) - 0.5;
        const fine = noise(p.x / 2.5 + 40, p.y / 2.5 + 40) - 0.5;
        colors.set(key, new THREE.Color(0.93 + wide * 0.3 + fine * 0.08, 0.86 + wide * 0.06 + fine * 0.08, 0.72 - wide * 0.1));
      }
      return colors.get(key);
    };
    const mine = new THREE.Color(0.45, 0.95, 0.45);
    const land = hexDisk(0, 0, radius).map((h) => hexKey(h.q, h.r));
    terrain._hexes = () => [...new Set([...land, ...state.tiles.keys()])].map((key) => {
      const tile = state.tiles.get(key);
      const color = natural(key);
      return { key, color: tile && tile.type !== 'void' ? color.clone().lerp(mine, own) : color };
    });
    if (!terrain._promoRebuild) {
      terrain._promoRebuild = terrain.rebuild.bind(terrain);
      terrain.rebuild = () => { terrain._promoRebuild(); this._raisePeaks(); this._refineMeadow(); };
      const { rebuild } = PathLayer.prototype;
      PathLayer.prototype.rebuild = function fine() {
        rebuild.call(this);
        for (const mesh of this._meshes) mesh.geometry = refined(mesh.geometry);
      };
    }
    this.peaks = peaks;
    terrain.rebuild();
  }

  /** The meadow tiles in fine triangles (see FINE_EDGE). */
  _refineMeadow() {
    const { terrain } = this.app;
    const meadow = new Set(terrain._parts.map((p) => bendable(p.geometry, p.local)));
    for (const im of terrain._meshes) if (meadow.has(im.geometry)) im.geometry = refined(im.geometry);
  }

  /** Stretch the rock groups away from the empire: a hill range close by, mountains at the horizon. */
  _raisePeaks() {
    const { terrain } = this.app;
    const rocks = new Set([...terrain._models].filter(([name, parts]) => name.startsWith('rock_') && parts)
      .flatMap(([, parts]) => parts.map((p) => bendable(p.geometry, p.local))));
    const m = new THREE.Matrix4();
    const [pos, turn, size] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
    for (const im of terrain._meshes) {
      if (!rocks.has(im.geometry)) continue;
      for (let i = 0; i < im.count; i++) {
        im.getMatrixAt(i, m);
        m.decompose(pos, turn, size);
        const far = THREE.MathUtils.smoothstep(Math.hypot(pos.x, pos.z), 24, 48);
        const own = Math.abs(Math.sin(pos.x * 12.9898 + pos.z * 78.233) * 43758.5453) % 1;
        size.set(1 + far * 0.3, 1 + far * (this.peaks - 1) * (0.55 + 0.75 * own), 1 + far * 0.3);
        im.setMatrixAt(i, m.compose(pos, turn, size));
      }
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
    }
  }
}
