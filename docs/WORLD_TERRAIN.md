# World Terrain

> **Status (2026-12-23): active.** Built: terrain generator, designer tool, 3D tile models.
> Not built: integration into the game (server rules, persistence, in-game rendering).

The world map gets lakes, rivers with bridges, forests, fields and multi-hex rocks
instead of one grass tile everywhere.

- Designer: `web/tools/terrain-designer.html` (Dev Tools → Terrain)
- Generator and autotiling: `web/tools/terrain/`; tests: `web/tests/test_terrain_gen.test.js`
- Tile models: `rnr_artwork`, `1_models/scripts/models/terrain/`

## Game Rules

| Terrain | Buy | Build | Critters walk |
|---|---|---|---|
| Grass, field | yes | yes | yes, when owned |
| Forest | yes, with a surcharge; buying clears it to grass | after buying | after buying |
| Rock (1–5 hexes) | never | never | never |
| River, lake | never | never | never |
| Bridge (pre-placed) | yes | no towers or buildings | only between its two deck ends |

Fields are a look only. The surcharge for forest belongs in `game.yaml`; its value is not decided.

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

There is **one** generator (JavaScript). The server loads an exported file and never
generates, so there is no second implementation to keep in step.

## Tiles

Water tiles replace `hex_tile`; forest, field and rock are overlays on top of it.

| Group | Models |
|---|---|
| Lake | `lake_<mask>`: the 14 rotation-distinct 6-bit masks, `1` = that edge is open water |
| River | `river_source`, `river_straight`, `river_bend`, `river_fork` |
| River into lake | `mouth_straight`, `mouth_left`, `mouth_right` |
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

**Build** (in `rnr_artwork`):

```bash
py run_pipeline.py lake_100000 bridge_a --no-upload   # single tiles
py run_pipeline.py tiles --no-upload                  # hex_tile and all terrain tiles
```

Without `--no-upload` the export uploads the files to the web server. The models are not in git.

## Integration Plan

1. **Data.** Keep the terrain as its own layer, not in `hex_map`: any unknown type there counts
   as a tower (`models/tile_types.py`). The file is read-only; cleared forest hexes go into
   the state snapshot. Introduce or replace terrain at a season reset only.
2. **Server rules** (`network/handlers/economy.py`): tile purchase, map save and tower move
   reject water and rock; map save can claim several hexes at once and needs the same check.
   Admin map import bypasses these checks today.
3. **Bridges.** A new tile kind in `models/tile_types.py`, `world/state/map_state.js` and the
   walkable set of `engine/hex_pathfinding.py`, including the deck-ends rule. Bridge tiles
   should not raise the tile price.
4. **Spawn.** `network/handlers/auth.py` and `scripts/reassign_spawns.py` check the terrain
   under the starter map. The server rejects a terrain file whose `params.spawnSpacing` differs from
   its `empire_spawn_spacing`.
5. **API.** `/api/map/neighbors` returns the terrain of the visible hexes; the buyable void
   ring leaves out water and rock.
6. **Rendering** (`world/scene/terrain.js`): one `InstancedMesh` per model and material.
   Do not bake a model's node transform into its geometry: exported positions are quantized
   integers and get clamped beyond one unit. Apply it per instance, as
   `web/tools/terrain/preview3d.js` does.
7. **Also:** editor rules (`world/rules/`), AI bots, and `3d_low` variants for phones.

## Open Points

- Forest surcharge, and whether clearing takes time.
- World radius for a season (number of expected players).
- Empires that exist when terrain arrives keep their hexes as grass, or terrain waits for the
  next reset (recommended).
