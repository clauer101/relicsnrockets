/** UI of the terrain designer (tools/terrain-designer.html). */

import { generate, serialize, deserialize, statistics, DEFAULT_PARAMS } from './generator.js';
import { MapView, COLORS } from './render2d.js';

/** [param, label, min, max, step, format] */
const SLIDERS = {
  World: [
    ['radius', 'World radius', 20, 150, 5],
    ['spawnClear', 'Spawn clearing', 2, 5, 1],
  ],
  Water: [
    ['lakeDensity', 'Lake density', 0, 0.3, 0.01, 'pct'],
    ['lakeMin', 'Lake size min', 1, 20, 1],
    ['lakeMax', 'Lake size max', 3, 80, 1],
    ['riverDensity', 'River count', 0, 2.5, 0.1],
    ['meander', 'River meander', 0, 1, 0.05],
    ['tributaries', 'Tributaries', 0, 1, 0.05],
    ['bridgeSpacing', 'Bridge spacing', 3, 20, 1],
  ],
  Land: [
    ['forestDensity', 'Forest density', 0, 0.5, 0.01, 'pct'],
    ['forestCluster', 'Forest cluster', 1, 12, 0.5],
    ['fieldDensity', 'Field density', 0, 0.5, 0.01, 'pct'],
    ['fieldCluster', 'Field cluster', 1, 12, 0.5],
    ['rockDensity', 'Rock density', 0, 0.2, 0.005, 'pct'],
    ['rockSize', 'Large rocks', 0, 1, 0.05],
  ],
};
const PRESET_KEY = 'terrain_designer_presets';
const $ = (id) => document.getElementById(id);

let params = { ...DEFAULT_PARAMS };
let world = null;
let preview = null;
let mode = '2d';
let focus = { q: 0, r: 0 };
let serverSpacing = null; // empire_spawn_spacing from game.yaml; null = could not be read

/** The spawn spacing is owned by the server config, never by presets or sliders. */
const withServerSpacing = (p) => ({ ...p, spawnSpacing: serverSpacing ?? DEFAULT_PARAMS.spawnSpacing });

async function loadSpawnSpacing() {
  const token = localStorage.getItem('e3_jwt_token') || sessionStorage.getItem('e3_jwt_token') || '';
  try {
    const res = await fetch('/api/admin/game-config', { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const value = Number((await res.json()).empire_spawn_spacing);
    if (!Number.isInteger(value) || value < 1) throw new Error('empire_spawn_spacing is missing');
    serverSpacing = value;
  } catch (error) {
    console.warn('game.yaml could not be read:', error.message);
  }
  showSpacing();
}

/** Shows the spacing the current world was generated with, and whether it matches game.yaml. */
function showSpacing() {
  const used = world?.params.spawnSpacing ?? withServerSpacing(params).spawnSpacing;
  let note = 'from game.yaml';
  if (serverSpacing === null) {
    const source = used === DEFAULT_PARAMS.spawnSpacing ? 'default' : 'file value';
    note = `${source}, game.yaml could not be read`;
  }
  else if (used !== serverSpacing) note = `file value, game.yaml has ${serverSpacing}`;
  $('spacing').textContent = `Spawn spacing: ${used} (${note})`;
  $('spacing').classList.toggle('warn', serverSpacing === null || used !== serverSpacing);
}

const format = (value, kind) => (kind === 'pct' ? `${Math.round(value * 1000) / 10}%` : String(value));
const status = (text) => { $('status').textContent = text; };

const map = new MapView($('map'), {
  onPick: (hex) => {
    focus = hex;
    map.focus = hex;
    show3d();
  },
  onHover: (hex) => {
    const t = world?.tiles.get(`${hex.q},${hex.r}`);
    status(`${hex.q}, ${hex.r}: ${t ? t.variant ?? t.type : 'grass'} — click for 3D`);
  },
});

function buildSliders() {
  const root = $('sliders');
  for (const [group, sliders] of Object.entries(SLIDERS)) {
    if (group !== 'World') root.insertAdjacentHTML('beforeend', `<h3>${group}</h3>`);
    for (const [name, label, min, max, step, kind] of sliders) {
      root.insertAdjacentHTML('beforeend', `<label class="slider">${label}
        <input type="range" id="p_${name}" min="${min}" max="${max}" step="${step}"><output id="o_${name}"></output></label>`);
      $(`p_${name}`).addEventListener('input', (e) => {
        params[name] = Number(e.target.value);
        $(`o_${name}`).textContent = format(params[name], kind);
        schedule();
      });
    }
  }
}

function syncInputs() {
  $('seed').value = params.seed;
  for (const sliders of Object.values(SLIDERS)) {
    for (const [name, , , , , kind] of sliders) {
      $(`p_${name}`).value = params[name];
      $(`o_${name}`).textContent = format(params[name], kind);
    }
  }
}

let pending = 0;
function schedule() {
  clearTimeout(pending);
  pending = setTimeout(regenerate, 120);
}

function setWorld(next) {
  world = next;
  map.setWorld(world);
  renderStats();
  showSpacing();
  if (mode === '3d') preview.show(world, focus);
}

function regenerate() {
  params = withServerSpacing(params);
  setWorld(generate(params));
}

function renderStats() {
  const s = statistics(world);
  const pct = (v) => `${(v * 100).toFixed(1)}%`;
  const rows = Object.entries(s.counts).map(([type, n]) =>
    `<tr><td><span class="swatch" style="background:${COLORS[type]}"></span>${type}</td><td>${n} · ${pct(n / s.total)}</td></tr>`);
  rows.push(
    `<tr><td>Spawn slots</td><td>${world.slots.length}</td></tr>`,
    `<tr><td>Buildable near spawn (avg)</td><td>${pct(s.buildableAvg)}</td></tr>`,
    `<tr><td>Buildable near spawn (worst)</td><td>${pct(s.buildableMin)}</td></tr>`,
    `<tr><td>Connectivity repairs</td><td>${world.repairs}</td></tr>`,
    `<tr class="${world.unreachable ? 'warn' : ''}"><td>Unreachable spawn slots</td><td>${world.unreachable}</td></tr>`,
  );
  $('stats').innerHTML = rows.join('');
}

// ── 3D ─────────────────────────────────────────────────────
function setMode(next) {
  mode = next;
  $('map').classList.toggle('hidden', next !== '2d');
  $('stage').classList.toggle('hidden', next !== '3d');
  $('view2d').classList.toggle('active', next === '2d');
  $('view3d').classList.toggle('active', next === '3d');
  $('spawnsLabel').hidden = next !== '2d';
  $('freeLabel').hidden = next !== '3d';
  status('');
  if (next === '2d') map.draw();
}

async function show3d() {
  setMode('3d');
  try {
    // three.js is only needed for the preview, so the map works without it.
    if (!preview) {
      const { Preview3D } = await import('./preview3d.js');
      preview = new Preview3D($('stage'), { onStatus: status });
    }
    preview.lookAt(focus);
    await preview.show(world, focus);
  } catch (error) {
    status(`3D preview failed: ${error.message}`);
  }
}

// ── Presets and files ──────────────────────────────────────
const presets = () => JSON.parse(localStorage.getItem(PRESET_KEY) || '{}');

function renderPresets() {
  const select = $('presets');
  select.replaceChildren(new Option('Load preset…', ''), ...Object.keys(presets()).sort().map((n) => new Option(n, n)));
}

$('presetSave').addEventListener('click', () => {
  const name = $('presetName').value.trim();
  if (!name) return status('Enter a preset name first.');
  localStorage.setItem(PRESET_KEY, JSON.stringify({ ...presets(), [name]: params }));
  renderPresets();
  $('presets').value = name;
  status(`Preset "${name}" saved in this browser.`);
});
$('presetDelete').addEventListener('click', () => {
  const all = presets();
  delete all[$('presets').value];
  localStorage.setItem(PRESET_KEY, JSON.stringify(all));
  renderPresets();
});
$('presets').addEventListener('change', (e) => {
  const preset = presets()[e.target.value];
  if (!preset) return;
  $('presetName').value = e.target.value;
  params = { ...DEFAULT_PARAMS, ...preset };
  syncInputs();
  regenerate();
});

$('export').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(serialize(world))], { type: 'application/json' }));
  a.download = `terrain_${world.params.seed}_r${world.params.radius}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});
$('import').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const loaded = deserialize(JSON.parse(await file.text()));
    params = { ...loaded.params };
    syncInputs();
    setWorld(loaded);
    map.fit();
  } catch (error) {
    status(`Import failed: ${error.message}`);
  }
});

$('seed').addEventListener('change', (e) => { params.seed = Number(e.target.value) || 0; regenerate(); });
$('reroll').addEventListener('click', () => {
  params.seed = Math.floor(Math.random() * 1e6);
  syncInputs();
  regenerate();
});
$('view2d').addEventListener('click', () => setMode('2d'));
$('view3d').addEventListener('click', show3d);
$('spawns').addEventListener('change', (e) => { map.showSpawns = e.target.checked; map.draw(); });
$('free').addEventListener('change', (e) => preview?.setFreeCamera(e.target.checked));

buildSliders();
syncInputs();
renderPresets();
await loadSpawnSpacing();
regenerate();
map.fit();
