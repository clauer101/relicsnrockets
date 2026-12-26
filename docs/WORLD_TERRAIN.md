# World Terrain

> **Status (2026-12-24): active.** Built: generator, designer tool, 3D tile models and the game
> integration (season map, server rules, spawn positions, in-game rendering).
> Not built: AI bots and the maze tools ignore the terrain.

The world map gets lakes, rivers with bridges, forests, fields and multi-hex rocks
instead of one grass tile everywhere.

- Designer: `web/tools/terrain-designer.html` (Dev Tools → Terrain)
- Generator and autotiling: `web/tools/terrain/`; tests: `web/tests/test_terrain_gen.test.js`
- Tile models: `rnr_artwork`, `1_models/scripts/models/terrain/`

## Game Rules

| Terrain | Buy | Build | Critters walk |
|---|---|---|---|
| Grass | yes | yes | yes, when owned |
| Field | yes; buying clears it to grass | after buying | after buying |
| Forest | yes, with a surcharge; buying clears it to grass | after buying | after buying |
| Rock (1–5 hexes) | never | never | never |
| River, lake | never | never | never |
| Bridge (pre-placed) | yes | no towers or buildings | only between its two deck ends |

Surcharges: `terrain.forest_price_factor` and `terrain.field_price_factor` in `game.yaml`.

## World Generation

The world is a hexagon of a chosen radius. Everything outside it is grass, so the map
stays unbounded. Spawn slots are deterministic (`spiral_slot(i) * empire_spawn_spacing`),
so the generator can plan around them. The designer reads `empire_spawn_spacing` from `game.yaml`
(via `GET /api/admin/game-config`) and warns if it cannot, or if an imported file was made with another value.
After changing the spacing, generate and export the terrain again. In order:

1. Reserve a grass disk around every spawn slot (default radius 3; the starter map needs 2).
2. Grow compact lakes within the size limits, one land hex apart.
3. Walk rivers from springs or lake outflows towards a lake or the world edge, stepping back
   out of dead ends. A river never touches itself or another river, so it only goes straight
   or turns by 60° (a 120° bend). Tributaries branch off bends as Y forks.
4. Place bridges on straight river hexes at the chosen spacing.
5. Place rock shapes (`models/footprints.py`), then forest and field clusters by noise.
6. Check that every spawn slot is reachable from the center; if not, remove the cheapest
   obstacle on the way or add a bridge.

The same seed and parameters always give the same world.

## Terrain File

```json
{
  "version": 1,
  "params": { "seed": 3, "radius": 60, "spawnSpacing": 11, "...": "..." },
  "tiles": [
    { "q": -25, "r": 18, "type": "bridge", "variant": "bridge_a", "rot": 1 },
    { "q": 4, "r": 7, "type": "rock", "anchor": [4, 7], "variant": "rock_strip2", "rot": 2 },
    { "q": 5, "r": 7, "type": "rock", "anchor": [4, 7] }
  ]
}
```

- Only non-grass hexes are listed. Coordinates are the absolute world coordinates of `hex_map`.
- `rot` counts 60° steps. A rock carries `variant` and `rot` on its anchor hex only.
- Size for seed 3: about 250 KB at radius 60 (91 spawn slots), 1.6 MB at radius 150 (547 slots).

There is **one** generator (JavaScript). The server runs it with Node
(`web/tools/terrain/cli.mjs`), so the designer shows exactly what a wipe produces.

## Season Map

- `game.yaml` → `terrain` holds the generator parameters, the surcharges
  (`forest_price_factor`, `field_price_factor`) and `map_file`. The designer loads and saves the parameters; the seed
  is not saved. On prod the config is part of the image: change it on dev, commit, deploy.
- The season wipe (and dev's "force new season") generates a map with a random seed, writes it to
  `data/<env>/<map_file>` and keeps a copy as `season_<n>_archive.json` beside it.
- Nothing else writes the map. A restart loads it; a config change does not alter it, including
  spawn spacing and clearing radius, which are read from the map.
- Without a map file the world is grass. If generation fails at a wipe, the error is logged and
  the season plays on grass.

## Spawn Positions

`find_spawn_position` (`network/handlers/auth.py`) walks `spiral_slot(0, 1, 2, …)` from the center
and takes the first position whose clearing contains no tile of any empire.

## Height Profile

`terrain.height` in `game.yaml` (set in the designer) is stored in the season map at the wipe and
stays frozen with it; `GET /api/map/terrain` sends it together with the seed. Maps without it are
flat. The height is display only: the server's rules ignore it.

- `tools/terrain/heightfield.js`: one continuous function of the world position (seeded noise).
  Every "plateau spacing" hexes a tile is completely level; slopes run between these plateaus.
  Water hexes are at height 0 and the land rises from them over the "shore rise" distance.
- `js/world/scene/ground.js`: the game's access to it. Flat things (tiles, walls, paths,
  overlays) are draped in the vertex shader (`drape.js`, triangles split by `refine.js`).
  Upright things (buildings, towers, critters, labels) are only moved up. Never do both.
- `js/world/scene/plinths.js`: buildings and towers stand level on the highest ground under
  their hexes; a hexagonal plinth fills the gap, one per tile and as
  large as the flat tile top. Building models stand on the tile grid and `scene/plates.js` cuts their
  base plates to that size. Its texture follows the era of what stands on
  it (`assets/sprites/plinths/`, see `ASSETS.md`); foreign castles and spawnpoints use the first era.

## Tiles

Water tiles replace `hex_tile`; forest, field and rock are overlays on top of it.

| Group | Models |
|---|---|
| Lake | `lake_<mask>`: the 14 rotation-distinct 6-bit masks, `1` = that edge is open water |
| River | `river_source`, `river_straight`, `river_bend`, `river_fork` |
| River into lake | `mouth_straight`, `mouth_left`, `mouth_right` |
| River next to a harbor | `river_<mask>`: 18 masks, `2` = river edge, `1` = open to the harbor (or to a lake). Placed by the game only, never by the generator |
| Bridge | `bridge_a`, `bridge_b` (mirrored deck directions) |
| Forest | `forest_1` to `forest_3` (more pines with each) |
| Field | `field_1` wheat, `field_2` corn, `field_3` ploughed |
| Rock | `rock_single_a`, `rock_single_b`, `rock_strip2`, `rock_triangle`, `rock_block4`, `rock_triangle5` |

Edge `i` of a model is the side shared with `DIRS[i]` (`web/js/lib/hex.js`). The variant
table exists twice and must stay in step: `web/tools/terrain/autotile.js` and
`terrain/catalog.py` in `rnr_artwork`.

**Seamless water.** Along an open edge the terrain follows a fixed profile that depends
only on the edge type and on which of its corners touch land, so both neighbors build the
same vertices. Open edges reach the full hex radius; land edges keep the gap and bevel of
`hex_tile`. The material `M_Water` takes its texture coordinates from the world position,
so the ripples continue across tiles.

**Harbor.** A building with `waterside: true` (`HARBOR` and its successors) must have a lake or river next to one of its tiles
(`TerrainService.at_water`, reason `water_required`; bridges do not count, a world without terrain has no such rule).
None of its tiles may be a slope tile of a terraced map (`TerrainService.on_slope`, reason `level_ground_required`),
whatever `slopes_buildable` says; harbors that already stand on one stay.
`rules/harbor_rules.js` works out what it is joined to: its own hex is drawn as the lake tile that is open to all of
these neighbors, and each of them as the variant with one more open edge. The season map itself does not change.
The model is put together from modules in `scene/harbor_assembly.js`: a dock on every open edge, a quay on every other
one, a mole on a corner between two waters that are not joined there. A harbor of several tiles is put together tile by
tile: tiles at the water share one basin, the others are a dry yard, and quays reach across the edges between them
(a model may bring its own `part_yard` and `part_link` for these, and a `part_chain` for the front water edge). On a slope (older harbors, `hills` maps) the hex is dug out to water level and
the ground next to it becomes the bank (`setBasins` in `scene/ground.js`). City walls leave the docks open.
`web/tools/harbor-check.html` shows all cases (`?set=lake|river|mixed|strip|world|relief`).

**Build** (in `rnr_artwork`):

```bash
py run_pipeline.py lake_100000 bridge_a --no-upload   # single tiles
py run_pipeline.py tiles --no-upload                  # hex_tile and all terrain tiles
```

Without `--no-upload` the export uploads the files to the web server. The models are not in git.

## Server and Client

- `engine/terrain.py` owns the map; `GET /api/map/terrain` sends it to clients once per session.
- Buying rejects water and rock, charges the surcharge for forest and field and turns a bridge hex into the
  tile type `bridge_<axis>` (deck along `HEX_DIRS[axis]`). A map save cannot claim water, rock,
  forest or bridges. Bridges do not raise the tile price.
- A forest or field is drawn as long as nobody owns the hex.
- Saved maps applied by an admin bypass the terrain rules.

## Height styles

`terrain.height.style` selects how the relief is built; it is frozen with the map.

- `terraces` (`tools/terrain/terraces.js`): sea level and two floors, `amplitude` is the height of
  the second one. Tiles are flat except **slope tiles**, the upper side of every step, which may
  climb both floors at once. `density` (0-2) how often the land rises (above 1: smaller, more numerous hills), `wavelength` the size of the areas, `shore` the hexes from the
  water that stay at sea level (1: only the water, slopes may start at the bank); `spacing` is not used. Spawn clearings are level. Slopes are bare: no forest,
  field or rock on them (`clearSlopes`). To keep slopes
  few, borders are smoothed, small raised areas dropped and narrow steps merged.
  The wipe stores floors and slopes in the season map (`terraces`), together with
  `terrain.slopes_buildable`. With `true` slopes are tiles like any other (buildings stand on a
  plinth). With `false` a bought slope becomes the tile type `slope`, walkable like empty land,
  but nothing can be built on it, and a map save cannot add, remove or change it.
- `hills` (`tools/terrain/heightfield.js`, the style described above): rolling ground with no
  effect on the rules.

To go back, set `style: hills` in `game.yaml`; it applies from the next wipe.
