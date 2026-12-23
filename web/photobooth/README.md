# Photo Booth

Public scene editor at `/photobooth/`: stage a group photo with every critter, towers and buildings in the medieval town
(castle on a hill, town wall, fields), fly the camera with WASD + mouse, move / rotate / scale figures with buttons, the
gizmo or Ctrl + mouse, change the lighting, save the layout as JSON and take PNG screenshots. It runs entirely in the
browser and talks to no API.

Everything for it lives in this folder; the only touch points with the rest of the web app are the Vite input
(`photobooth` in `vite.config.js`), the sitemap entry and the shared model folder `assets/3d_high`.

```
photobooth/
  index.html, photobooth.js, photobooth.css   the page (Vite multi-page input)
  data/
    terrain.bin       height grid + vertex colours of the town terrain (generated)
    world.json        water plane + placements of walls, buildings, towers, trees, flowers, crops (generated)
    models.json       catalog of addable game models (generated)
    layout_group.json default group photo (generated)
  assets/nature/      trees, flowers, crops as small GLBs (generated, CC0 — see LICENSES.md)
  pipeline/           the generators (run by hand, results are committed)
```

## Models

Critters, towers and buildings are the game's own GLBs from `/assets/3d_high/` (not tracked in git; uploaded like for the
game). If a model is missing on a server the page skips it and logs a warning. Trees, flowers and crops are bundled with
the page from `assets/nature/`.

## Develop

```bash
cd web
npm run dev                 # then open http://localhost:5173/photobooth/
npm run build               # builds dist/photobooth/ together with the rest of the app
```

## Regenerating the data (pipeline/)

| Script | Needs | Writes |
|---|---|---|
| `export_world.py` | Blender 4/5 (uses only its `mathutils` noise, no rendering): `blender -b -P web/photobooth/pipeline/export_world.py` | `data/terrain.bin`, `data/world.json` |
| `build_catalog.py` | Python 3 and a local `assets/3d_high` | `data/models.json`, `data/layout_group.json` |
| `pack_nature.py` | Python 3 + Pillow, the Quaternius MegaKit and Kenney Nature Kit | `assets/nature/*.glb` |

`export_world.py` contains the whole town layout (terrain function, wall ellipse, lots, towers, scatter seeds). Coordinates
are Blender-style (Z up, models look along -Y) in the data files; `photobooth.js` converts them to three.js (x, y, -z).
Terrain colours are stored as sRGB bytes; the page converts them to linear.

## Notes

- Saved scenes and the browser autosave (`localStorage` key `rnr_photobooth_v1`) are validated on load: unknown models are
  dropped and numbers are clamped, so a hand-edited file cannot inject anything.
- The `Icosphere` node in the game models is an invisible hit shape; the page removes it.
- Ground height is computed exactly on the terrain triangles (`groundAt`), so figures never need ray casts to stand on it.
