/**
 * The Siege of Kronenfels: builds the world once, then draws any moment of the film on request.
 *   window.__siege.draw(seconds)          a moment of the film
 *   window.__siege.still({pos, look, fov, mood})   free camera, for checks
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { TexturePass } from 'three/addons/postprocessing/TexturePass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { initGltfLoader } from '/js/world/scene/gltf_loader.js';
import { Banners } from './banners.js';
import { Crowd } from './crowd.js';
import { buildFortress } from './fortress.js';
import { Fx } from './fx.js';
import { buildBorin, torchArm, waiting } from './riders.js';
import { DURATION, SHOTS, shotAt } from './shots.js';
import { buildSiege } from './siege.js';
import { buildForest, buildLand, buildWater } from './terrain.js';

const params = new URLSearchParams(location.search);
const SS = Number(params.get('ss') || 2); // pixels per CSS pixel
const log = (...a) => console.log('[siege]', ...a);

const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(SS);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.prepend(renderer.domElement);
initGltfLoader(renderer);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.15, 2200);

// ── Sky and light ──────────────────────────────────────────
export const MOODS = {
  golden: { top: 0x46619c, mid: 0xd99a78, horizon: 0xffc47a, sun: [-1, 0.27, 0.35], sunColor: 0xffb877, sunPower: 3.6, hemi: 0x9fb0dc, ground: 0x6a4c38, hemiPower: 1.25, env: 0.5, fog: 0xd9a487, density: 0.0008, exposure: 1.0, stars: 0 },
  copper: { top: 0x2c3a72, mid: 0xb8647a, horizon: 0xff9a55, sun: [-1, 0.2, 0.3], sunColor: 0xff9555, sunPower: 3.2, hemi: 0x98a4e0, ground: 0x5a4640, hemiPower: 1.6, env: 0.5, fog: 0xb0736c, density: 0.0013, exposure: 1.05, stars: 0.15 },
  dusk: { top: 0x141b48, mid: 0x5f4482, horizon: 0xf0804c, sun: [-1, 0.14, 0.2], sunColor: 0xff9060, sunPower: 2.1, hemi: 0x7a8ad8, ground: 0x46405a, hemiPower: 1.9, env: 0.55, fog: 0x5c4c78, density: 0.0014, exposure: 1.12, stars: 0.6 },
  night: { top: 0x0a1030, mid: 0x3a2c62, horizon: 0xb04a48, sun: [-1, 0.14, 0.1], sunColor: 0xc8a0c8, sunPower: 2.2, hemi: 0x7088e0, ground: 0x2a2a44, hemiPower: 2.2, env: 0.7, fog: 0x3a3866, density: 0.0007, exposure: 1.35, stars: 1 },
};
const skyMaterial = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, sunColor: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3() }, stars: { value: 0 }, time: { value: 0 } },
  vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.); gl_Position = p.xyww; }`,
  fragmentShader: `
    varying vec3 vDir; uniform vec3 top, mid, horizon, sunColor, sunDir; uniform float stars, time;
    float h31(vec3 p){ p = fract(p * vec3(.1031,.1030,.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
    float h21(vec2 p){ p = fract(p * vec2(234.34, 435.345)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
    float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
    float fbm(vec2 p){ float s = 0., a = .5; for(int i=0;i<5;i++){ s += a*vn(p); p = p*2.1+3.7; a *= .5; } return s; }
    void main(){
      vec3 d = normalize(vDir); float h = max(d.y, 0.);
      vec3 sd = normalize(sunDir);
      float toSun = max(dot(d, sd), 0.);
      vec3 hz = mix(mix(horizon, mid, .55), horizon, pow(toSun, 1.5));
      vec3 c = mix(hz, mid, smoothstep(0., .22, h)); c = mix(c, top, smoothstep(.1, .62, h));
      vec2 q = d.xz / (h + .16);
      float cl = smoothstep(.5, .78, fbm(q * vec2(.55, 1.5) + vec2(time * .004, 0.))) * smoothstep(.015, .13, h) * smoothstep(.95, .3, h);
      vec3 lit = mix(mid * .75, sunColor * 1.25, .25 + .75 * pow(toSun, 2.));
      c = mix(c, lit, cl * .62);
      c += sunColor * (pow(toSun, 900.) * 5. + pow(toSun, 60.) * .5 + pow(toSun, 7.) * .16);
      vec3 s = floor(d * 260.); float st = step(.9975, h31(s)) * h31(s + 7.);
      c += vec3(.9, .95, 1.) * st * stars * smoothstep(.12, .4, h) * (1. - cl) * 1.3;
      gl_FragColor = vec4(c, 1.);
    }`,
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 32), skyMaterial);
sky.frustumCulled = false;
sky.renderOrder = -100;
scene.add(sky);
const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.06;
const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
scene.add(sun, sun.target, hemi);
const pmrem = new THREE.PMREMGenerator(renderer);
const envs = new Map();
let water;

function setMood(name) {
  const m = MOODS[name];
  const u = skyMaterial.uniforms;
  u.top.value.set(m.top); u.mid.value.set(m.mid); u.horizon.value.set(m.horizon); u.sunColor.value.set(m.sunColor);
  u.sunDir.value.set(...m.sun).normalize(); u.stars.value = m.stars;
  if (!envs.has(name)) {
    const s = new THREE.Scene();
    s.add(new THREE.Mesh(sky.geometry, skyMaterial));
    envs.set(name, pmrem.fromScene(s, 0.02, 0.1, 500).texture);
  }
  scene.environment = envs.get(name);
  scene.environmentIntensity = m.env;
  sun.color.set(m.sunColor); sun.intensity = m.sunPower;
  hemi.color.set(m.hemi); hemi.groundColor.set(m.ground); hemi.intensity = m.hemiPower;
  scene.fog = new THREE.FogExp2(m.fog, m.density);
  renderer.toneMappingExposure = m.exposure;
  water.material.uniforms.sunDirection.value.set(...m.sun).normalize();
  water.material.uniforms.sunColor.value.set(m.sunColor);
  return m;
}

/** Tight shadow map around the part of the world the shot shows. */
function shadowAround(center, radius, mood) {
  const dir = new THREE.Vector3(...mood.sun);
  dir.y = Math.max(dir.y, 0.34); // a little higher than the visible sun: shorter shadows, brighter ground
  sun.target.position.set(...center);
  sun.position.copy(sun.target.position).addScaledVector(dir.normalize(), 260);
  Object.assign(sun.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: 5, far: 560 });
  sun.shadow.camera.updateProjectionMatrix();
}

// ── Picture: scene → depth of field → bloom → tone mapping → grade ──
const W = innerWidth * SS;
const H = innerHeight * SS;
const target = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(W, H, THREE.UnsignedIntType) });
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType }));
composer.setPixelRatio(1);
composer.setSize(W, H);
composer.addPass(new TexturePass(target.texture));
const dof = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, tDepth: { value: target.depthTexture }, near: { value: 0 }, far: { value: 0 }, focus: { value: 20 }, amount: { value: 0 }, aspect: { value: W / H } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: `
    varying vec2 vUv; uniform sampler2D tDiffuse, tDepth; uniform float near, far, focus, amount, aspect;
    float dist(vec2 uv){ float z = texture2D(tDepth, uv).x * 2. - 1.; return 2. * near * far / (far + near - z * (far - near)); }
    float coc(float d){ return clamp((abs(d - focus) - focus * .16) / d, 0., 1.) * amount; }
    void main(){
      float d0 = dist(vUv); float c0 = coc(d0);
      vec3 sum = min(texture2D(tDiffuse, vUv).rgb, vec3(12.)); float w = 1.;
      if (amount > 0.) for (int i = 1; i < 48; i++) {
        float r = sqrt(float(i) / 48.); float a = float(i) * 2.39996;
        vec2 o = vec2(cos(a), sin(a) * aspect) * r * amount;
        float d = dist(vUv + o); float c = coc(d);
        float k = d < d0 ? c : min(c, c0 * 1.2);          // sharp things in front do not bleed
        float m = smoothstep(r * amount - .0008, r * amount + .0008, k);
        sum += min(texture2D(tDiffuse, vUv + o).rgb, vec3(12.)) * m; w += m;
      }
      gl_FragColor = vec4(sum / w, 1.);
    }`,
});
composer.addPass(dof);
const bloom = new UnrealBloomPass(new THREE.Vector2(W / 2, H / 2), 0.42, 0.7, 1.0);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, seed: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: `
    varying vec2 vUv; uniform sampler2D tDiffuse; uniform float seed;
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(.299, .587, .114));
      c = mix(vec3(l), c, 1.02);
      c = mix(c, c * c * (3. - 2. * c), .45);
      c += (1. - l) * vec3(.006, .0, .016);
      vec2 q = vUv - .5; c *= 1. - dot(q, q) * .62;
      c += (fract(sin(dot(gl_FragCoord.xy + seed, vec2(12.9898, 78.233))) * 43758.5453) - .5) * .014;
      gl_FragColor = vec4(c, 1.);
    }`,
});
composer.addPass(grade);

// ── World ──────────────────────────────────────────────────
const world = { scene, camera };
async function build() {
  const t0 = performance.now();
  const step = (name) => log(`${name} ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  scene.add(buildLand());
  water = buildWater();
  scene.add(water);
  step('land');
  world.fx = new Fx(scene);
  const flames = world.fx.fires;
  const fort = await buildFortress(scene, { flames });
  step('fortress');
  Object.assign(world, await buildSiege(scene, { flames, timber: fort.timber }));
  world.banners = new Banners(scene);
  step('siege');
  log(`${await buildForest(scene)} trees`);
  step('forest');
  const crowd = new Crowd(scene);
  world.crowd = crowd;
  const L = 'critters/';
  const walkers = ['knight', 'swordman', 'bowman', 'pikeneer', 'warrior', 'crusader'];
  await Promise.all([
    ...walkers.map((n) => crowd.bake(`${n}.walk`, { from: L + n, poses: 44 })),
    crowd.bake('swordman.hit', { from: `${L}swordman`, clip: ['CombatMelee', 'Melee_1H_Attack_Chop'], poses: 40 }),
    crowd.bake('warrior.hit', { from: `${L}warrior`, clip: ['CombatMelee', 'Melee_1H_Attack_Slice_Diagonal'], poses: 40 }),
    crowd.bake('knight.hit', { from: `${L}knight`, clip: ['CombatMelee', 'Melee_1H_Attack_Chop'], poses: 40 }),
    crowd.bake('swordman.run', { from: `${L}swordman`, clip: ['MovementBasic', 'Running_A'], poses: 36 }),
    crowd.bake('warrior.run', { from: `${L}warrior`, clip: ['MovementBasic', 'Running_B'], poses: 36 }),
    crowd.bake('warrior.cheer', { from: `${L}warrior`, clip: ['Simulation', 'Cheering'], poses: 40 }),
    crowd.bake('swordman.cheer', { from: `${L}swordman`, clip: ['Simulation', 'Cheering'], poses: 40 }),
    crowd.bake('bowman.draw', { from: `${L}bowman`, clip: ['CombatRanged', 'Ranged_Bow_Draw_Up'], poses: 40, once: true }),
    crowd.bake('bowman.loose', { from: `${L}bowman`, clip: ['CombatRanged', 'Ranged_Bow_Release_Up'], poses: 40, once: true }),
    crowd.bake('crusader.idle', { from: `${L}crusader`, clip: ['CombatMelee', 'Melee_Blocking'], poses: 30 }),
    crowd.bake('swordman.fall', { from: `${L}swordman`, clip: ['General', 'Death_A'], poses: 40, once: true }),
    crowd.bake('warrior.fall', { from: `${L}warrior`, clip: ['General', 'Death_A'], poses: 40, once: true }),
    crowd.bake('bowman.fall', { from: `${L}bowman`, clip: ['General', 'Death_A'], poses: 40, once: true }),
    crowd.bake('ram', { from: `${L}siege_ram`, poses: 40 }),
    crowd.bake('scoutRide.wait', { from: `${L}horseman_fast`, poses: 8, tweak: waiting, marks: ['handslotl'] }),
    crowd.bake('knightRide.wait', { from: `${L}horseman_slow`, clip: `${L}horseman_fast`, poses: 8, tweak: waiting, marks: ['handslotl'] }),
    crowd.bake('scoutRide', { from: `${L}horseman_fast`, poses: 48, tweak: torchArm, marks: ['handslotl'] }),
    crowd.bake('knightRide', { from: `${L}horseman_slow`, clip: `${L}horseman_fast`, poses: 48, tweak: torchArm, marks: ['handslotl'] }),
  ]);
  step('crowd');
  world.borin = await buildBorin(scene);
  step('borin');
  await document.fonts.load('900 40px Cinzel').catch(() => {});
}

// ── Drawing ────────────────────────────────────────────────
const title = document.getElementById('title');
const shade = document.getElementById('shade');
let frame = 0;

function render({ pos, look, fov = 40, roll = 0, focus = null, blur = 0 }) {
  camera.position.set(...pos);
  camera.up.set(0, 1, 0);
  camera.lookAt(...look);
  if (roll) camera.rotateZ((roll * Math.PI) / 180);
  camera.fov = fov;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  dof.uniforms.near.value = camera.near;
  dof.uniforms.far.value = camera.far;
  dof.uniforms.focus.value = focus ?? camera.position.distanceTo(new THREE.Vector3(...look));
  dof.uniforms.amount.value = blur;
  dof.enabled = blur > 0;
  grade.uniforms.seed.value = (frame++ % 97) * 1.37;
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  composer.render();
}

function drawShot(shot, t, override = null) {
  const s = SHOTS[shot];
  const mood = setMood(override?.mood || s.mood);
  shadowAround(override?.shadow?.[0] || s.shadow[0], override?.shadow?.[1] || s.shadow[1], mood);
  const time = s.start + t;
  skyMaterial.uniforms.time.value = time;
  water.material.uniforms.time.value = (s.clock ? s.clock(t) : time) * 0.55;
  world.crowd.begin();
  world.fx.begin(s.clock ? s.clock(t) + s.start : time);
  world.borin.root.visible = false;
  s.update(world, t);
  world.banners.update(time);
  world.crowd.end();
  world.fx.end();
  title.style.opacity = s.title ? s.title(t) : 0;
  shade.style.opacity = s.shade ? s.shade(t) : 0;
  render(override?.pos ? { fov: 40, ...override } : s.camera(world, t));
}

await build();
window.__siege = {
  duration: DURATION,
  shots: SHOTS.map((s) => ({ id: s.id, start: s.start, duration: s.duration })),
  draw(time) { const [i, t] = shotAt(time); drawShot(i, t); renderer.getContext().finish(); return { shot: SHOTS[i].id, calls: renderer.info.render.calls }; },
  still(o) { drawShot(o.shot ?? 0, o.t ?? 0, o); renderer.getContext().finish(); },
};
if (params.has('t')) window.__siege.draw(Number(params.get('t')));
window.__probe = { ready: true };
