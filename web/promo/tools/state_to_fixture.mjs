#!/usr/bin/env node
/**
 * Convert one empire's hex map from a server state.yaml into a world harness
 * fixture (same shape as GET /api/map: {tiles, path}).
 *
 * The state file is large and has no YAML library available here, so this reads
 * only the `hex_map` block of the named empire with a small line parser. The
 * path is found with the same BFS as the server
 * (python_server/src/gameserver/engine/hex_pathfinding.py, same neighbor order).
 *
 * Usage: node web/promo/tools/state_to_fixture.mjs <state.yaml> <empire name> <out.json>
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { hexMapToTiles, findPath } from './map_tools.mjs';

const [statePath, empireName, outPath] = process.argv.slice(2);
if (!statePath || !empireName || !outPath) {
  console.error('usage: state_to_fixture.mjs <state.yaml> <empire name> <out.json>');
  process.exit(1);
}

const lines = readFileSync(statePath, 'utf8').split(/\r?\n/);
const nameAt = lines.findIndex((l) => l === `  name: ${empireName}`);
if (nameAt < 0) throw new Error(`empire "${empireName}" not found`);
const mapAt = lines.findIndex((l, i) => i > nameAt && l === '  hex_map:');
if (mapAt < 0) throw new Error(`no hex_map for "${empireName}"`);

/** @type {{q:number, r:number, type:string|object}[]} */
const entries = [];
let cur = null;
let nested = null;
for (let i = mapAt + 1; i < lines.length; i++) {
  const line = lines[i];
  if (/^ {2}[a-z_]+:/.test(line)) break; // next empire field
  let m;
  if ((m = /^ {2}- q: (-?\d+)$/.exec(line))) {
    cur = { q: Number(m[1]), r: null, type: null };
    entries.push(cur);
    nested = null;
  } else if ((m = /^ {4}r: (-?\d+)$/.exec(line))) {
    cur.r = Number(m[1]);
  } else if ((m = /^ {4}type: (\S+)$/.exec(line))) {
    cur.type = m[1];
  } else if (/^ {4}type:$/.test(line)) {
    nested = {};
    cur.type = nested;
  } else if ((m = /^ {6}([a-z_]+): (.*)$/.exec(line)) && nested) {
    const v = m[2];
    nested[m[1]] = v === 'true' ? true : v === 'false' ? false : /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v.replace(/^'(.*)'$/, '$1');
  } else if (line.trim()) {
    throw new Error(`unexpected line ${i + 1}: ${line}`);
  }
}

const tiles = hexMapToTiles(entries);
const path = findPath(tiles);
if (!path) throw new Error('no path from spawnpoint to castle');

const fixture = {
  _source: `state.yaml empire "${empireName}" (hex_map), path via server BFS spawnpoint→castle`,
  tiles,
  path,
};
writeFileSync(outPath, JSON.stringify(fixture, null, 1) + '\n');
const kinds = {};
for (const t of Object.values(tiles)) {
  const k = typeof t === 'string' ? t : t.type;
  kinds[k] = (kinds[k] || 0) + 1;
}
console.log(`${entries.length} tiles, path ${path.length - 1} steps →`, outPath);
console.log(kinds);
