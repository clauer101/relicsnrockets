/**
 * Tests for the optimistic gold updates of the map editor (place and sell).
 * Run with: node tests/test_editor_gold.test.js
 */

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.sessionStorage ??= globalThis.localStorage;
globalThis.window ??= { location: { origin: '', hostname: '', search: '', hash: '' }, addEventListener() {} };

const { EditorController } = await import('../js/world/controllers/editor.js');
const { state: store } = await import('../js/state.js');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

function setup(type) {
  store.summary = { resources: { gold: 100 } };
  store.items = { structures: { TOWER: { costs: { gold: 50 }, sell_refund: 40 } } };
  const tiles = new Map([['0,0', { type }]]);
  const shown = [];
  const editor = new EditorController({
    state: {
      tiles,
      getTile: (q, r) => tiles.get(`${q},${r}`),
      applyChanges: (changes) => changes.forEach(([k, t]) => tiles.set(k, t)),
    },
    overlays: { close() {} },
    range: { hide() {} },
    banner: {},
    onSummary: (s) => shown.push(s.resources.gold),
  });
  editor._checkAndSave = () => {}; // no auto-save in this test
  return { editor, tiles, shown };
}

test('selling a tower shows the server-computed refund at once', () => {
  const { editor, tiles, shown } = setup('TOWER');
  editor.clear(0, 0);
  eq(tiles.get('0,0').type, 'empty');
  eq(shown, [140]);
});

test('selling the same tile twice refunds once', () => {
  const { editor, shown } = setup('TOWER');
  editor.clear(0, 0);
  editor.clear(0, 0);
  eq(shown, [140]);
});

test('removing a base refunds nothing', () => {
  const { editor, shown } = setup('spawnpoint');
  editor.clear(0, 0);
  eq(shown, []);
  eq(store.summary.resources.gold, 100);
});

test('a locked map neither sells nor refunds', () => {
  const { editor, tiles, shown } = setup('TOWER');
  editor.locked = true;
  editor.clear(0, 0);
  eq(tiles.get('0,0').type, 'TOWER');
  eq(shown, []);
});

test('placing a tower deducts its cost at once', () => {
  const { editor, shown } = setup('empty');
  editor.place(0, 0, 'TOWER');
  eq(shown, [50]);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
