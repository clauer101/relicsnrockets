# Asset layout (`web/assets/`)

Status: current. Rules for where image and model files live and how they are made.

## Rules

1. **Images are WebP only.** After adding a PNG/JPG run `cd web && npm run assets:optimize`
   and delete the source. Exceptions: PWA icons (`web/public/`), `sprites/hud/artifact.png`
   (generated), `og.jpg`, and the textures inside `3d_high/textures` / `3d_low/textures`
   (the GLB files name them).
2. **No PNG next to a WebP of the same name.** If both exist, the PNG is deleted.
3. **One place per file.** Never keep a copy of a file in two folders (the PWA icons and the
   brand banner used to be duplicated).
4. `3d_high/`, `3d_low/` are **not in git** (see `.gitignore`); everything else is.

## Tree

```
web/
├── public/                     copied 1:1 to the web root by Vite
│   ├── crest.svg                   logo on the site (landing page, sign-up, reset)
│   ├── favicon.svg, favicon.ico    browser tab icon only (simplified crest)
│   ├── icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png   PWA icons (single copy; /icon-192.png ...)
│   ├── basis/, fonts/, sw.js, sitemap.xml, robots.txt, tower-critter-changes.json
└── assets/
    ├── 3d_high/                models of the High graphics setting + 1024px renders (not in git)
    │   ├── {buildings,bases,critters,towers}/<name>.glb  + <name>.webp   model + its render
    │   ├── citizen/<role>_<era>_<f|m>.webp                                 citizen renders
    │   ├── projectiles/, tiles/, textures/                                 GLBs, textures as named in the GLBs
    ├── 3d_low/                 models of the Low setting (default on phones), same names as 3d_high, GLB only (not in git)
    ├── 3d_meta/models.json     per-model fine tuning (tracked)
    ├── brand/                  banner.webp (README + OG image), banner1.webp, RnR.webp
    ├── media/                  videos and the landing page (media/landing/)
    └── sprites/                2D pictures used by the UI (all tracked)
        ├── renders/{towers,critters,buildings,bases}/<name>.webp   320px thumbnails of the 3D renders  [generated]
        ├── citizens/<role>_<era>_<f|m>.webp                   citizen figures                      [generated]
        ├── critter_icons/<iid>.webp                           critter pictures: army panel, workshop, wave timeline, tools  [generated]
        ├── buildings/<iid>.webp                               splash picture (list background)     config `image:`
        ├── knowledge/<iid>.webp                               research splash picture              config `image:`
        ├── structures/<iid>.webp                              tower picture, fallback of renders   config `sprite:`
        ├── ruler/<name>.webp, <name>_splash.webp              ruler icon, ruler splash                      rulers.yaml `animation:`
        ├── plinths/<era>.webp, <era>_normal.webp           textures of the footings on slopes (`plinths.js`)
        ├── bases/<era>.webp                                   era base pictures                    buildings.yaml `image:`
        ├── trophies/<key>.webp                            struck coins, key in lower case, 320px    [generated] config `image:`
        ├── artifacts/, hud/, images/                       flat files, full path in config
        └── paths/<era>.webp, future_emissive.webp             path textures of the 3D map (`path_layer.js`)
```

Generated means: do not edit, run the script.

| Folder | Made by | Source |
|---|---|---|
| `sprites/renders/*` | `node scripts/gen-render-thumbs.mjs` (also writes `js/lib/render_list.js`) | `3d_high/{towers,critters,buildings,bases}/<name>.webp` |
| `sprites/citizens/*` | `node scripts/gen-citizen-thumbs.mjs` | `3d_high/citizen/*.webp` |
| `sprites/critter_icons/*` | `node scripts/render-critter-icons.mjs` | `3d_high/critters/*.glb` |
| `sprites/hud/artifact.png` | `node scripts/gen-artifact-icons.mjs` | drawn in code |
| `sprites/trophies/*` | `node 5_trophies/render_trophies.mjs ../relicsnrockets/web/assets/sprites/trophies` (in the `rnr_artwork` repo) | drawn in code: `5_trophies/glyphs.mjs`, `trophies.mjs` |

## Plinth textures

`sprites/plinths/` holds one 512px color and normal map per era; `future` has an emissive map
for its light strips instead of a normal map. Sources: [Poly Haven](https://polyhaven.com) (CC0):
stone `red_mud_stones`, neolithic `stacked_stone_wall`, bronze `yellow_stone_wall`,
iron `cobblestone_large_01`, medieval `mossy_stone_wall`, renaissance `white_sandstone_bricks_03`,
industrial `dark_brick_wall`, modern `granite_tile`. `future` is drawn for this game.

## Path textures

`sprites/paths/` holds one square 512px color map per era, seamless along the path; `future` adds
an emissive map for its light strips. Sources: [Poly Haven](https://polyhaven.com) (CC0):
stone `dirt`, neolithic `gravel_road`, bronze `cobblestone_floor_08`, iron `cobblestone_floor_04`,
medieval `cobblestone_floor_001`, renaissance `patterned_paving_02` (brightened),
industrial `brick_pavement_02`, modern `clean_asphalt`. `future` is drawn for this game.

## Sprite files are flat

`sprites/{buildings,knowledge,structures,critters,ruler,bases}/` hold one file per item,
**not** a folder per item (before 2026-12-23 it was `buildings/academy/academy.webp`).
Config fields that name a sprite (`image:` in buildings/knowledge, `animation:` in
critters/rulers) hold the path **without `.webp`**, e.g. `assets/sprites/critters/slave`
-> `slave.webp`, ruler splash `assets/sprites/ruler/maja` -> `maja_splash.webp`.
Only `sprite:` of towers and the `image:` of artifacts/trophies are full file paths.
The sprite manifest `/api/critters` lists one `spritesheet` entry per file (no GIF folders
any more).

## Where a picture comes from at runtime

- Tower, critter, building and era base (`BASE_*`) pictures: `renderUrl(model)` (`js/lib/render_image.js`) finds
  `sprites/renders/<kind>/<name>.webp` by the model file name; without one the code falls
  back to the config picture (`sprite:` for towers, `image:` for buildings).
- Splash pictures of buildings and research: `splashUrl(info)` = `/<image>.webp`.
- Models: configs say `model: assets/3d/<kind>/<name>.glb` (`structures` is `towers` on disk);
  the web server maps `/assets/3d/…` to `3d_high` (setting High) or `3d_low` (setting Low).

## Adding a new building, tower or critter

1. Drop `<name>.glb` and its render `<name>.webp` into `3d_high/<kind>/` (and `<name>.glb`
   into `3d_low/<kind>/`).
2. Run `node scripts/gen-render-thumbs.mjs` and commit the new `sprites/renders/...webp`
   and the changed `js/lib/render_list.js`.
3. Buildings also need the splash picture `sprites/buildings/<iid>.webp` (config `image: assets/sprites/buildings/<iid>`).

## Cleanup of 2026-12-23

- 254 PNGs removed from `3d_high` (a WebP of the same name existed or was created now);
  the 115 building renders were converted to WebP first (`3d_high` 504 MB -> 133 MB).
  The scripts `gen-render-thumbs.mjs` and `gen-citizen-thumbs.mjs` read WebP or PNG.
- Dead pictures removed: sprite sheets `critters/{light_cavalry,mech_warrior,war_carriage}`,
  12 `buildings/*` folders without a config entry (barracks, bombing_area, cannon_manufactory,
  fencing_school, hangar, race_course, recruiting_office, rocket_silo, secret_order, stables,
  sword_maker, vehicle_workshop), `shots/` (explosions are drawn procedurally now),
  `bases/{path,spawnpoint}`, `trophies/trophy.webp`, the `*.png2` / `*.webp2` backup files.
- Duplicates removed: `assets/{icon-192,icon-512,apple-touch-icon}.png` (same files are in
  `web/public/`; `index.html` now points to the root paths), `sprites/banner*.webp`
  (moved to `brand/`; README and `build-api-page.mjs` updated).
- `optimize-assets.mjs` no longer converts `artifact.png`.

## Flattening of the sprite folders (2026-12-23)

- 326 files moved one level up (`git mv`), the empty folders removed. Stray duplicates that
  blocked the move were dropped: the older `buildings/defense_ministry.webp` and the
  mislabeled `buildings/nuclear_power_plant/wmd_site.webp`.
- Code adapted: `splash_image.js`, `sprite_thumbs.js`, `economy.py` (ruler splash),
  `web_server.py` and `web/fastapi_server.py` (`_resolve_sprite`, `/api/critters`),
  `routers/admin.py`, the tools `balance.html`, `balance-matrix.html`, `ai-waves.html` (`balance.html` and
  `ai-waves.html` have since been removed);
  `structures.yaml` `sprite:` paths and `web/public/tower-critter-changes.json`.
- The config `image:` / `animation:` values did not change.

## HUD sprites (2026-12-23)

`sprites/hud/` keeps only what the 3D app loads: `artifact.png` (`artifact_icon.js`),
`flying_coin.webp` and `flying_hearth.webp` (`flying_icons.js`). The ten projectile sprites
(`arrow`, `bolt`, `fireball`, `iceball`, `radio`, `red_laser`, `rocket`, `shot`, `steam`,
`tarball`) were removed: shots are 3D models now (`shots.yaml`). The `shot_sprite:` lines
left `structures.yaml` (`shot_sprite_scale` stays); the balance tool no longer draws the
icon, and `test_shot_loader` finds shooting towers by `shot_speed`.

## Critter pictures (2026-12-23)

The old critter sprite sheets (`sprites/critters/`, moved to `media/v1_media/old_critters/`)
and the ruler sheets are no longer loaded. Critters are shown by `sprites/critter_icons/<iid>.webp`
(`js/lib/critter_icon.js`: army panel, workshop; wave timeline; dev tools), rulers by
`sprites/ruler/<name>.webp` (server field `icon`; `<name>_splash.webp` is the large picture, field `splash`). `sprite_thumbs.js` was removed.

## Known leftovers (not touched)

- `sprites/bases/renaissance.webp` does not exist (`BASE_RENAISSANCE` points to it; was missing before).

- `3d_high/towers/{bunker,rapid_mg_tower,torch_tower}` have models but no config entry.
- `sprites/images/{season1_end_*,techtree}.webp` are not referenced by code or docs.
- `js/lib/critter_sprite.js` has no importer any more.
