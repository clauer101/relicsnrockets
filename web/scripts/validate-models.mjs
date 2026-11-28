#!/usr/bin/env node
/**
 * Validate the delivered 3D models against the game config and write
 * web/assets/3d/COVERAGE.md.
 *
 * Checks (warnings only, exit code 0 unless --strict):
 *   - every `model:` path in structures.yaml / critters.yaml exists
 *   - no orphan GLB files in assets/3d/structures and assets/3d/critters
 *   - towers have a `*_turret_rotate` clip, critters have at least one clip
 * Reads GLB JSON headers only — no dependencies, no full parse.
 *
 * Usage: node scripts/validate-models.mjs [--strict]
 */

import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, openSync, readSync, closeSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = join(WEB, '..', 'python_server', 'config');
const MODELS = join(WEB, 'assets', '3d');
const STRICT = process.argv.includes('--strict');

const warnings = [];
const warn = (msg) => warnings.push(msg);

/** Minimal parser for top-level `IID:` blocks and their scalar fields. */
function parseItemYaml(file, fields) {
  const items = [];
  let cur = null;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const head = line.match(/^([A-Z][A-Z0-9_]*):\s*$/);
    if (head) {
      cur = { iid: head[1] };
      items.push(cur);
      continue;
    }
    const field = cur && line.match(/^ {2}([a-z_]+):\s*"?([^"#]*?)"?\s*(#.*)?$/);
    if (field && fields.includes(field[1])) cur[field[1]] = field[2].trim();
  }
  return items;
}

/** Read the JSON chunk of a GLB file. */
function glbJson(path) {
  const fd = openSync(path, 'r');
  try {
    const head = Buffer.alloc(20);
    readSync(fd, head, 0, 20, 0);
    const len = head.readUInt32LE(12);
    const json = Buffer.alloc(len);
    readSync(fd, json, 0, len, 20);
    return JSON.parse(json.toString('utf8'));
  } finally {
    closeSync(fd);
  }
}

function glbStats(path) {
  const j = glbJson(path);
  let tris = 0;
  for (const m of j.meshes || []) {
    for (const p of m.primitives) {
      const acc = j.accessors[p.indices ?? p.attributes.POSITION];
      tris += Math.floor(acc.count / 3);
    }
  }
  return {
    mb: statSync(path).size / 1048576,
    tris,
    materials: (j.materials || []).length,
    textures: (j.images || []).length,
    clips: (j.animations || []).map((a) => a.name),
  };
}

const overrides = JSON.parse(readFileSync(join(MODELS, 'models.json'), 'utf8')).models || {};
const structures = parseItemYaml(join(CONFIG, 'structures.yaml'), ['era', 'model', 'shot_sprite']);
const critters = parseItemYaml(join(CONFIG, 'critters.yaml'), ['era', 'model']);
const rulers = parseItemYaml(join(CONFIG, 'rulers.yaml'), []);
const castleEras = [...readFileSync(join(WEB, 'js', 'views', 'defense', 'era_data.js'), 'utf8')
  .matchAll(/^\s+([a-z]+): '\/assets\/sprites\/bases\/base_/gm)].map((m) => m[1]);
const shotSprites = [...new Set(structures.map((s) => s.shot_sprite).filter(Boolean))]
  .map((p) => p.split('/').pop().replace('.webp', '')).sort();

// The YAML `model` is a logical id; files live in per-quality folders
// (same rule as modelUrl() in js/world/scene/model_rules.js).
const QUALITIES = ['hi', 'lo'];
const variantPath = (model, q) => model.replace(/\/([^/]+)$/, `/${q}/$1`);

function modelRow(item, kind) {
  if (!item.model) return { status: 'placeholder', stats: null };
  const stats = {};
  for (const q of QUALITIES) {
    const file = join(WEB, variantPath(item.model, q));
    if (!existsSync(file)) {
      warn(`${item.iid}: ${q} model file missing (${variantPath(item.model, q)})`);
      return { status: `missing ${q} file`, stats: null };
    }
    stats[q] = glbStats(file);
    if (kind === 'structure' && !stats[q].clips.some((c) => c.endsWith('_turret_rotate'))) {
      warn(`${item.iid}: ${q} tower model has no *_turret_rotate clip`);
    }
    if (kind === 'critter' && stats[q].clips.length === 0) warn(`${item.iid}: ${q} critter model has no clip`);
  }
  if (stats.hi.clips.join() !== stats.lo.clips.join()) warn(`${item.iid}: hi and lo variants have different clips`);
  return { status: 'model', stats };
}

// Orphans: files no config entry points to.
const referenced = new Set([...structures, ...critters].filter((i) => i.model)
  .flatMap((i) => QUALITIES.map((q) => variantPath(i.model, q))));
for (const folder of ['structures', 'critters']) {
  for (const entry of readdirSync(join(MODELS, folder), { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.glb')) warn(`model file outside hi/lo: assets/3d/${folder}/${entry.name}`);
  }
  for (const q of QUALITIES) {
    const dir = join(MODELS, folder, q);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      const rel = `assets/3d/${folder}/${q}/${f}`;
      if (f.endsWith('.glb') && !referenced.has(rel)) warn(`orphan model file: ${rel}`);
    }
  }
}

const fmt = (n, d = 1) => n.toFixed(d);
const check = (model) => (overrides[model]?.approved ? '✅' : '—');

function itemTable(items, kind) {
  const rows = [
    '| IID | Era | Status | Model | MB hi / lo | Tris hi / lo | Mat | Tex hi / lo | Clips | Approved |',
    '|---|---|---|---|---:|---:|---:|---:|---:|:---:|',
  ];
  for (const item of items) {
    const { status, stats } = modelRow(item, kind);
    rows.push(stats
      ? `| ${item.iid} | ${item.era} | ${status} | \`${item.model.split('/').pop()}\` | ${fmt(stats.hi.mb)} / ${fmt(stats.lo.mb)} | ${stats.hi.tris} / ${stats.lo.tris} | ${stats.hi.materials} | ${stats.hi.textures} / ${stats.lo.textures} | ${stats.hi.clips.length} | ${check(item.model)} |`
      : `| ${item.iid} | ${item.era} | **${status}** | — | — | — | — | — | — | — |`);
  }
  return rows.join('\n');
}

const listTable = (title, names) => [
  `| ${title} | Status |`, '|---|---|', ...names.map((n) => `| ${n} | **placeholder** |`),
].join('\n');

const towerTable = itemTable(structures, 'structure');
const critterTable = itemTable(critters, 'critter');
const withModel = [...structures, ...critters].filter((i) => i.model).length;

const md = `# 3D Model Coverage

Generated by \`web/scripts/validate-models.mjs\` (runs in \`npm run build\`). Do not edit by hand.
Each model exists as \`hi\` (desktop) and \`lo\` (mobile) variant in \`<folder>/hi|lo/\`.
Mark a model as visually approved by setting \`"approved": true\` for it in \`models.json\`
after checking it in \`/tools/hexmap-3d.html\`.

**Summary:** ${withModel} of ${structures.length + critters.length} towers/critters have a model.
Castles (${castleEras.length + 1}), spawnpoint, rulers (${rulers.length}) and projectiles
(${shotSprites.length}) use procedural placeholders.

## Towers (${structures.length})

${towerTable}

## Critters (${critters.length})

${critterTable}

## Rulers (${rulers.length})

${listTable('Ruler', rulers.map((r) => r.iid))}

## Castles and spawnpoint

${listTable('Entity', [...castleEras.map((e) => `castle_${e}`), 'castle (fallback)', 'spawnpoint'])}

## Projectiles (${shotSprites.length})

${listTable('Shot sprite', shotSprites)}

## Warnings

${warnings.length ? warnings.map((w) => `- ${w}`).join('\n') : 'None.'}
`;

writeFileSync(join(MODELS, 'COVERAGE.md'), md);
console.log(`models: ${withModel}/${structures.length + critters.length} with model, ${warnings.length} warning(s) → assets/3d/COVERAGE.md`);
for (const w of warnings) console.warn(`  ⚠ ${w}`);
if (STRICT && warnings.length) process.exit(1);
