/**
 * Tests for the frame limit of js/world/scene/world_scene.js (20 fps while only ambient clips move)
 * Run with: node tests/test_frame_rate.test.js
 */

import { WorldScene } from '../js/world/scene/world_scene.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

/** A WorldScene without WebGL: only what _frame() and addTicker() touch. */
function fakeWorld({ moving = false, hz = 60 } = {}) {
  const world = Object.create(WorldScene.prototype);
  const counts = { frames: 0 };
  Object.assign(world, {
    _tickers: new Set(), _ambientTickers: new Set(), _preRender: new Set(), _pendingDt: 0, _dirty: false,
    _shadowsDirty: false, _frames: 0, _fps: 0, _fpsT0: performance.now(), _cameraDriver: null,
    _clock: { getDelta: () => 1 / hz - 0.0001 }, // a touch early, as real displays are
    controls: { update: () => moving },
    renderer: { render: () => { counts.frames++; }, shadowMap: {} },
    labelRenderer: { render: () => {} },
  });
  /** Run one second of display refreshes. */
  const second = () => { for (let i = 0; i < hz; i++) world._frame(); return counts.frames; };
  return { world, second };
}

for (const hz of [60, 120]) {
  test(`ambient tickers alone render at 20 fps on a ${hz} Hz display, with the full time passed on`, () => {
    const { world, second } = fakeWorld({ hz });
    let time = 0;
    world.addTicker((dt) => { time += dt; }, { ambient: true });
    eq(second(), 20);
    eq(Math.round(time * 100) / 100, 0.99);
  });
}

test('any other ticker or a moving camera keeps the full frame rate', () => {
  const battle = fakeWorld();
  battle.world.addTicker(() => {}, { ambient: true });
  battle.world.addTicker(() => {});
  eq(battle.second(), 60);
  const pan = fakeWorld({ moving: true });
  pan.world.addTicker(() => {}, { ambient: true });
  eq(pan.second(), 60);
});

test('removing a ticker restores the limit; no ticker means no frames', () => {
  const { world, second } = fakeWorld();
  world.addTicker(() => {}, { ambient: true })();
  world.addTicker(() => {})();
  eq(second(), 0);
  eq([world._tickers.size, world._ambientTickers.size], [0, 0]);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
