/**
 * Ramps up to the own castle and spawnpoint. Both stand level on the highest
 * ground under them (see plinths.js), so on a slope the path ends below their
 * floor: a ramp climbs that step and critters walk on it.
 *
 * Positions along the path are given as `u` in path segments (0 = first hex,
 * path.length - 1 = last hex), the same scale as a critter's path_progress.
 */

import * as THREE from 'three';
import { hexKey, hexToPixel } from '../../lib/hex.js';
import { isCastleTile } from '../rules/map_rules.js';
import { groundHeight, hasRelief, seatHeight } from './ground.js';
import { TILE_TOP, TILE_TOP_RADIUS } from './model_rules.js';

/** Where a segment into a base hex reaches the flat top of that hex (0.5 is the hex border). */
const EDGE = 1 - TILE_TOP_RADIUS / 2;
const HEX_STEP = Math.sqrt(3);
/** A smaller step needs no ramp. */
const MIN_RISE = 0.03;
/** Ramp length in world units: this much per unit of rise, within the limits. */
const RUN_PER_RISE = 1.8;
const MIN_RUN = 0.9;
const MAX_RUN = 2.2;
const HALF_WIDTH = 0.36;
const SAMPLES_PER_SEGMENT = 12;

/** World x/z (as {x, y}) at `u` along the path. */
function pointAt(path, u) {
  const i = Math.max(0, Math.min(path.length - 2, Math.floor(u)));
  const a = hexToPixel(path[i].q, path[i].r, 1);
  const b = hexToPixel(path[i + 1].q, path[i + 1].r, 1);
  const f = u - i;
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

const groundAt = (path, u) => {
  const p = pointAt(path, u);
  return groundHeight(p.x, p.y);
};

/** The end of `path` that lies on a base, or null. */
function baseEnd(path, tiles, isBase) {
  const i = path.findIndex((p) => isBase(tiles.get(hexKey(p.q, p.r)), hexKey(p.q, p.r)));
  if (i <= 0) return null;
  const tile = tiles.get(hexKey(path[i].q, path[i].r));
  // an era base covers several hexes: it stands on the highest ground under any of them
  const cells = tile.type !== 'building' ? [path[i]] : [...tiles]
    .filter(([, t]) => t.type === 'building' && t.iid === tile.iid)
    .map(([key]) => { const [q, r] = key.split(',').map(Number); return { q, r }; });
  const top = seatHeight(cells);
  const edge = i - 1 + EDGE;
  const rise = top - groundAt(path, edge);
  let ramp = null;
  if (rise > MIN_RISE) {
    const run = Math.min(MAX_RUN, Math.max(MIN_RUN, rise * RUN_PER_RISE));
    const start = Math.max(0, edge - run / HEX_STEP);
    ramp = { start, from: groundAt(path, start) };
  }
  const heightAt = (u) => {
    if (u >= edge) return top;
    if (!ramp || u <= ramp.start) return null;
    const climbed = ramp.from + (top - ramp.from) * ((u - ramp.start) / (edge - ramp.start));
    return Math.max(groundAt(path, u), climbed);
  };
  return { path, tile, edge, ramp, heightAt };
}

/**
 * @param {{q:number, r:number}[]} path  spawnpoint first, castle last
 * @param {Map<string, {type:string, iid?:string}>} tiles
 * @param {Set<string>} [gated]  spawnpoints replaced by a city gate: the ground stays as it is there
 * @returns {{heightAt:(u:number) => number, ends:object[]}} heightAt: height a critter walks at;
 *   ends: the path ends on a base, each with its own direction of `path`
 */
export function walkProfile(path, tiles, gated = new Set()) {
  if (!hasRelief() || path.length < 2) {
    return { heightAt: (u) => (path.length < 2 ? 0 : groundAt(path, u)), ends: [] };
  }
  const castle = baseEnd(path, tiles, isCastleTile);
  const spawn = baseEnd([...path].reverse(), tiles, (t, key) => t?.type === 'spawnpoint' && !gated.has(key));
  const last = path.length - 1;
  return {
    heightAt: (u) => castle?.heightAt(u) ?? spawn?.heightAt(last - u) ?? groundAt(path, u),
    ends: [castle, spawn].filter(Boolean),
  };
}

/**
 * Solid ramp of one end of the path, attributes like a plinth (UVs in world units).
 * @param {object} end  from walkProfile().ends, with a ramp
 * @param {number} repeat  world units one texture repeat covers
 */
export function rampGeometry({ path, edge, ramp, heightAt }, repeat) {
  const stop = edge + 0.03; // reach onto the plate
  const count = Math.max(2, Math.ceil((stop - ramp.start) * SAMPLES_PER_SEGMENT));
  const samples = Array.from({ length: count + 1 }, (_, i) => {
    const u = ramp.start + ((stop - ramp.start) * i) / count;
    const p = pointAt(path, u);
    const a = pointAt(path, Math.max(0, u - 0.05));
    const b = pointAt(path, u + 0.05);
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = (-(b.y - a.y) / length) * HALF_WIDTH;
    const nz = ((b.x - a.x) / length) * HALF_WIDTH;
    const top = TILE_TOP + (heightAt(u) ?? ramp.from) + 0.02;
    const sides = [[p.x + nx, p.y + nz], [p.x - nx, p.y - nz]];
    return {
      run: (u * HEX_STEP) / repeat,
      top: sides.map(([x, z]) => [x, top, z]),
      bottom: sides.map(([x, z]) => [x, Math.min(top, TILE_TOP + groundHeight(x, z)) - 0.05, z]),
    };
  });

  const positions = [];
  const uvs = [];
  const flat = ([x, , z]) => [x / repeat, z / repeat];
  const quad = (corners, coords) => {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      positions.push(...corners[i]);
      uvs.push(...coords[i]);
    }
  };
  for (let i = 0; i < count; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    const surface = [a.top[0], b.top[0], b.top[1], a.top[1]];
    quad(surface, surface.map(flat));
    const side = (s, run) => [run, s[1] / repeat];
    quad([a.bottom[0], b.bottom[0], b.top[0], a.top[0]],
      [side(a.bottom[0], a.run), side(b.bottom[0], b.run), side(b.top[0], b.run), side(a.top[0], a.run)]);
    quad([a.bottom[1], a.top[1], b.top[1], b.bottom[1]],
      [side(a.bottom[1], a.run), side(a.top[1], a.run), side(b.top[1], b.run), side(b.bottom[1], b.run)]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}
