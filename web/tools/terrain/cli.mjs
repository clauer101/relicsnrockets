/**
 * Command line entry of the terrain generator, used by the game server at the
 * season wipe (engine/terrain.py). Reads the parameters as JSON from stdin and
 * writes the terrain file to stdout. With `height.style: terraces` the file also
 * holds the floor and slope hexes.
 */

import { generate, serialize, DEFAULT_PARAMS } from './generator.js';
import { buildTerraces, clearSlopes } from './terraces.js';

let input = '';
for await (const chunk of process.stdin) input += chunk;
const { height, ...params } = JSON.parse(input);
const unknown = Object.keys(params).filter((k) => !(k in DEFAULT_PARAMS));
if (unknown.length) throw new Error(`unknown terrain parameters: ${unknown.join(', ')}`);
const world = generate(params);
const terraces = height?.style === 'terraces' ? buildTerraces(world, height) : null;
if (terraces) world.tiles = clearSlopes(world.tiles, terraces.slopes);
process.stdout.write(JSON.stringify({ ...serialize(world), ...(terraces && { terraces }), unreachable: world.unreachable }));
