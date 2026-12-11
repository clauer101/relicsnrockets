> **Status: active** — migration of the hex battle map to a new 3D app (dev only). P0–P6 done 2026-11-28; P7 code done, budgets need model changes (see P7 notes); HUD v2 (Burgfried) in, all four dock panels native (army + workshop 2026-11-29), empire panel (era / ruler / citizens / trophies) 2026-12-01.

# 3D World Migration Concept

## Context

The current app is tab-based; the hex battle map is a Canvas 2D renderer
(`web/js/lib/hex_grid.js`, 2,308 lines) embedded in `views/defense.js` and `views/replay.js`.

Goal: a **new app whose central main page is a real 3D map** (Three.js + GLB models).

- There are no tabs; every feature becomes an overlay on the 3D map.
- This migration first covers **everything the current hex map does**: map editor,
  live battle, fog of war, replay.
- Other views (buildings, research, army, …) follow later as overlays.
- The old 2D code stays in the repo as a reference.
- The new app runs **on dev only**. Prod keeps the classic app unchanged and is not
  deployed during the migration.

## Decisions

| Topic | Decision |
|---|---|
| Role of 3D | full replacement, no 2D fallback inside the new app; the old code stays as reference |
| Dev URL | `/` on dev = new 3D app, classic app under `/classic`; prod `/` stays classic |
| Towers | optimized models, `hi` only (the `lo` variant and the Low/High switch were removed 2026-12-05); `far` LOD variants exist but switching is disabled |
| Model optimization | no file pipeline for now |
| Missing models | procedural placeholders + coverage report |
| Camera | fixed view direction: pan + zoom only |
| Scope v1 | map editor, live battle (incl. spectating), fog of war/neighbors, replay |

## 1. Inventory of the current map

### 1.1 Consumers

| Consumer | Status | Features |
|---|---|---|
| `views/defense.js` + `defense/placement.js`, `defense/battle_ui.js`, `defense/ws.js`, `defense/era_data.js` | live | editor, own battle, spectating (`_spectateDefenderUid` from `status.js`), fog |
| `views/replay.js` | live | playback with play/pause/restart, 0.5–4× (no seeking) |
| `views/composer.js` | dead code (not registered in `app.js`) | not migrated |
| `globalmap.js`, `army.js`, overlays, `tools/*` | do not use HexGrid | unchanged |

### 1.2 Parity matrix

Every row must be green before its phase is done. *Proof*: U = unit test,
H = harness contract test, E = E2E, M = manual check.

| # | Current behavior (2D) | 3D implementation | Phase | Proof | Status |
|---|---|---|---|---|---|
| F1 | Grid from `GET /api/map`; tiles `{type, select, sid, structure_data}`; void ring around own tiles | `map_state` + instanced hex tiles; void dimmed and clickable | P2 | H, E | done |
| F2 | Ground: grass pattern, hex outlines, own (green) / enemy (red) tint | tile GLB with instance colors, ground plane | P2 | M | done (enemy tint → P5) |
| F3 | Own path (texture `path1.webp`) | ribbon mesh with path texture | P2 | M | done |
| F4 | Castle per era, spawnpoint | procedural placeholders (era color), GLB later | P2 | M | done (placeholders) |
| F5 | Towers via iid sprite | HD GLB per iid, normalized, animated | P2 | H, M | done |
| F6 | Click semantics: pan suppresses click, 400 ms dedupe, tap < 15 px and < 300 ms | shared input controller | P3 | U, E | done |
| F7 | Tile menus: empty → castle/spawn/tower cards with cost; tower → details + range; void → buy tile; neighbor → "Enemy Territory"; castle/spawn → info | overlays (desktop panel, mobile bottom sheet) | P3 | E | done |
| F8 | Mobile: first tap on a tower only shows its range | same rule | P3 | M | done |
| F9 | Range circle `{q, r, radius}` | ring mesh on the ground | P3 | H | done |
| F10 | Target mode first/last/random, single or all (WS `set_structure_select`) | tower overlay | P3 | E | done |
| F11 | Place/sell → `PUT /api/map` with 800 ms debounce; server returns `tiles` + `path` | editor controller | P3 | E | done |
| F12 | Invalid path → banner + save button | overlay banner | P3 | E | done (server "no valid path" variant: manual check) |
| F13 | Buy tile (`POST /api/map/buy-tile`) | void overlay | P3 | E | done |
| F14 | Battle: `battle_setup`/`update`/`summary`/`status`, `structure_update` | battle controller (reuses `ws.js`) | P4 | H, E | done |
| F15 | Critters: interpolation from `speed`/`path_length` (never ahead of the server), size from `scale`, direction from tangent | GLB with walk clip, continuous yaw, same interpolation (shared helper) | P4 | U, H | done |
| F16 | Shots: origin `projectile_y_offset`, target critter center, color by `shot_type` | procedural projectile; tower aims (`turret_rotate` node) and plays its fire clip | P4 | H, M | done (procedural projectiles) |
| F17 | Critter health bars, status emoji 🔥❄✨, ruler aura circle | instanced billboards + ring | P4 | M | done |
| F18 | ✨ above debuffed towers (`debuffed_sids`) | billboard | P4 | M | done |
| F19 | Castle health bar "N / M" | CSS2D element | P4 | M | done |
| F20 | Flying coins/hearts (DOM) at death point / path end | `projectPathProgress()` → DOM | P4 | H, E | done |
| F21 | Battle status (wave info, names, "Fight now" = skip siege), summary | overlays (reuses `battle_summary_html.js`) | P4 | E | done |
| F22 | Spectating another defender: editing locked | `#spectate=<uid>` | P4 | E | done (deep link + lock; full flow manual — see notes) |
| F23 | Fog: BFS vision rings (`visionRadius - 1` clear, one 72 % fog ring), borders green (own) and red (per enemy) | shared helper `fog_geometry.js`, fog material, lines | P5 | U, H, M | done (visual check pending) |
| F24 | Neighbors: `GET /api/map/neighbors` on pan (250 ms debounce), enemy towers (alpha 0.75), enemy paths (clipped) | same, viewport bounds via raycast | P5 | H, E | done |
| F25 | Replay: download with progress, events by `t`, speed scales interpolation | replay banner `#replay=<key>` under the ribbon (old map owner, play/pause, speed, close); opened from the messages panel; buildings of the recorded map without own build progress | P6 | H, E | done |
| F26 | Camera: pan, wheel/pinch zoom to cursor, clamping, auto-fit until first interaction, camera kept after auto-save | `MapControls` without rotation, fixed pitch | P2 | H, M | done |
| F27 | Coordinate labels at high zoom | CSS2D, dev overlay only | P2 | M | done |

Not in 2D, optional in 3D (P7): hover/selection highlight, burn/slow effects.

### 1.3 Data flows

The API stays unchanged except for the additive `model` field (section 3.5).

| Channel | Message / endpoint | Use |
|---|---|---|
| WS C→S | `battle_register` / `battle_unregister`, `set_structure_select` | via `defense/ws.js` |
| WS S→C | `battle_setup` (`tiles`, `path`, `defender_max_life`, `structures[]`) | battle setup |
| WS S→C | `battle_update` (`new_critters` static, `critters` dynamic, `removed_critters`, `shots`, `defender_life`, `debuffed_sids`, `wave_info`) | battle frames |
| WS S→C | `battle_summary`, `battle_status`, `structure_update`, `attack_phase_changed` | status/overlays |
| REST | `GET/PUT /api/map`, `POST /api/map/buy-tile`, `GET /api/map/neighbors` | editor/fog |
| REST | `GET /api/replays/{key}` (events in WS shape), `GET /api/replays` | replay |
| REST | `GET /api/empire/items` (catalog incl. `sprite`, new `model`), `/api/era-map`, `/api/empires`, `/api/empire/summary`, `POST /api/attack/{id}/skip-siege` | data/HUD |
| REST | existing auth calls in `rest.js` | login overlay |

### 1.4 Assets

| Category | Needed | Delivered | Missing |
|---|---|---|---|
| Towers (`structures.yaml`) | 30 | all 30 in `assets/3d/structures/` (HD, 5–13 MB, 9k–115k tris, 11–22 materials, clips `turret_rotate` + fire + ambient) | – |
| Critters (`critters.yaml`) | 35 | 34 in `assets/3d/critters/`, each with an embedded clip | CARGO |
| Hex tile | 1 | `assets/3d/tiles/hex_tile.glb` | – |
| Castles (9 eras + fallback), spawnpoint, 7 rulers, 10 projectiles | 27 | – | all → placeholders |

Current status per model: `web/assets/3d_meta/COVERAGE.md` (generated).

## 2. Model sorting (done in P0)

- `structures/<sprite-folder>.glb` ← the HD variants (`<name>_hd.glb`), 30 towers.
- `critters/<name>.glb`, 34 critters. MECH_WARRIOR uses `mech_warrior.glb` (sprite key
  `mech_warrior2`), DRONE uses `drone.glb`.
- Deleted (60 files): low-poly tower variants, `bunker`/`rapid_mg_tower`/`torch_tower`
  (no config entry), `drone_model`, `mech_centurion`, 20 KayKit files (characters and
  animation rigs; critters embed their clips), `input_blaster`, duplicate `hex_tile`.
- The prototype copies `assets/3d/basic_tower.glb`/`handgunner.glb` were removed; the
  prototype became the model gallery `tools/hexmap-3d.html`.

## 3. Target architecture

### 3.1 App shell and routing

- New Vite entry `web/world.html` → `web/js/world/main.js`, CSS `web/css/world.css`.
  `three@0.170.0` becomes an npm dependency and is bundled into the world chunk only.
- Routing via the webserver env var `APP_SHELL` (`web/fastapi_server.py`):
  - `APP_SHELL=world` (only in `docker-compose.dev.yml`, service `webserver`):
    `/` serves `world.html`, `/classic` serves the classic `index.html` (same
    `site_url` substitution).
  - Default `classic` (prod): `/` as today; `/world.html` and `/classic` return **404**.
    The guard is needed because the static mount would otherwise serve
    `dist/world.html`.
  - nginx needs no change.
- Login: same token (`e3_jwt_token`). A login overlay uses the existing `rest.js` auth;
  signup is rendered in the login overlay (`ui/overlays/signup_form.js`); password reset links to `/classic`.
- HUD bar (v1): empire name, gold, era, battle status, link "Classic view" for features
  not migrated yet.
- Deep links: `#replay=<key>`, `#spectate=<uid>`.
- Overlay manager `world/ui/overlay_manager.js`: `register(name, {mount, unmount})`,
  stack, Escape/back; desktop floating panels, mobile bottom sheet. Designed for the later
  buildings/research/army overlays.

### 3.2 Modules (`web/js/world/`)

```
main.js                 bootstrap: auth, summary/items/era-map, scene + controllers
state/map_state.js      single source for tiles, paths, structures, critters, shots,
                        neighbors, overlays (range), defender life; version counters per layer
scene/world_scene.js    renderer, fixed camera, MapControls (no rotation), resize, loop
scene/terrain.js        tile instancing, tints, void, fog, border lines
scene/path_layer.js     own + enemy paths
scene/model_rules.js    pure normalization + clip roles (done, P0)
scene/model_loader.js   GLB loading, texture cap, aiming, disposal (done, P0)
scene/models.js         model cache, merge by material, instancing, placeholders
scene/structures.js     towers, castle, spawnpoint; aiming + fire clips
scene/critters.js       critter instances, mixers, yaw, death
scene/shots.js          projectiles
scene/hud.js            health bars, status icons, rings, castle bar (CSS2D)
scene/picking.js        raycast onto y = 0.30 → pixelToHex; projectHex/projectPathProgress;
                        getVisibleHexBounds
controllers/input.js    click/tap/dedupe/pan suppression (F6, F8)
controllers/editor.js   F7–F13
controllers/battle.js   F14–F22
controllers/fog.js      F23–F24
controllers/replay.js   F25
ui/overlay_manager.js, ui/overlays/*.js
dev/debug_overlay.js    FPS, draw calls, renderer.info, texture memory (summary.is_dev only)
```

### 3.3 Reuse

- Imported as is: `lib/hex.js`, `rest.js`, `views/defense/ws.js` (minimal decoupling if
  needed), `views/defense/era_data.js`, `lib/battle_summary_html.js`, `lib/format.js`,
  `lib/html.js`, `lib/item_overlay.js`.
- Extracted from `hex_grid.js` and shared (behavior-neutral for the classic app; no
  duplicate algorithms): `lib/critter_motion.js` (render-progress interpolation),
  `lib/fog_geometry.js` (vision rings, border edges per owner, enemy-path clipping).
- Rewritten: UI/controller code (the classic view code is tied to DOM and HexGrid
  internals). Pure rules (one castle, one spawnpoint) go to `world/rules/map_rules.js`.
- Accepted: classic view code stays in parallel as reference until the new app also
  replaces prod.

### 3.4 3D details

- **Coordinates:** `hexToPixel(q, r, 1)` → world `(x, 0.30, y)`; tile radius 1.
- **Camera:** `PerspectiveCamera` (FOV 40°), **fixed 55° pitch and fixed heading**
  (north up); `MapControls` with `enableRotate = false` and `zoomToCursor`; distance
  limits; target clamped to map bounds; `fitToMap()` until first interaction.
  `getVisibleHexBounds()` projects the four screen corners onto the ground plane.
- **Normalization** (`model_rules.js`), models stay unchanged:
  - Towers: widest extent from origin scaled to 0.85 (hex inner radius), bottom on the
    tile surface.
  - Critters: centered in XZ; infantry scaled to height 0.9, vehicles (depth > 1.3 ×
    height) to length 1.6; multiplied by the server `scale` at runtime.
  - Fine tuning per model in `web/assets/3d_meta/models.json`.
- **HD tower rendering:** group meshes by their nearest animated ancestor, merge by
  material within each group; static groups shared via `InstancedMesh` per tower type,
  animated groups cloned per tower. Expected: 130–770 → ~15–60 draw calls per type.
- **Tower animation:** the `*_turret_rotate` target node is turned directly toward the
  target critter (`aimAt`); fire clips (`shoot|throw|recoil|pour|rise|elevate|…`) play
  once per shot from that `source_sid`; ambient clips (`flicker|wave|drift|…`) loop and
  can be disabled per quality setting.
- **Texture memory:** HD towers have 13–26 textures, many 2k. Textures are downscaled at
  runtime before upload (default 1024 px, `capTextureSize`). Files stay untouched.
- **Loading:** only what the current map needs; placeholder until loaded; progress in MB;
  each GLB once per session.
- **Critters:** position from `critter_motion` + path point; smoothed yaw from tangent;
  embedded clip loops, speed scaled by `speed × playbackSpeed`; fade on removal; aura ring
  for rulers.
- **Placeholders:** castle = block keep with era-colored banner; spawnpoint = portal arch;
  ruler = capsule + crown; CARGO = crate cart; projectiles = glowing sphere/arrow by
  `shot_type` (0 yellow, 1 blue, 2 orange, 3 purple).
- **HUD:** instanced billboards for health bars and status icons (emoji atlas), ring
  meshes, CSS2D castle bar.
- **Loop:** continuous during battle, ambient clips or camera damping; on demand
  otherwise. Pixel ratio ≤ 2, one shadow light.
- **Lifecycle:** leaving a replay/spectating disposes geometries, materials, textures and
  mixers; `renderer.info.memory` returns to baseline.

### 3.5 Backend: explicit model mapping (done in P0)

- `model: "assets/3d/<folder>/<name>.glb"` in `structures.yaml` (30) and
  `critters.yaml` (34; CARGO has none).
- `ItemDetails.model`, read by `item_loader.py`.
- `GET /api/empire/items` returns `model` for towers and critters (own sections and
  `catalog`). The client resolves models by iid from the catalog — this also covers
  enemy towers, battle critters and old replays without touching battle payloads.
- Documented in `docs/API.md`; tested by `python_server/tests/test_models_3d.py`.

## 4. Phases

Each phase ends with build, dev deploy and its validation.

| Phase | Content | Acceptance |
|---|---|---|
| **P0 Assets & foundations** ✅ | model sorting; YAML + backend + test + API docs; `models.json`; `validate-models.mjs` + `COVERAGE.md`; model gallery; `model_rules`/`model_loader` | backend checks green; gallery shows all 64 models |
| **P1 App shell** ✅ | `world.html` entry, `APP_SHELL` routing incl. prod guard, `/classic`, login overlay, HUD bar, overlay manager, dev debug overlay; Playwright fixtures for classic on `/classic` | 5.1, 5.11; classic smoke tests green on `/classic` |
| **P2 3D core** ✅ | scene, camera, terrain (own tiles + void), path, picking, projection, model system (merge, instancing), towers, castle/spawn placeholders | F1–F5, F26, F27; harness picking tests |
| **P3 Editor** ✅ | F6–F13 as overlays | E2E editor flow |
| **P4 Live battle** ✅ | F14–F22 incl. tower aiming/fire clips, flying icons, spectating; extract `critter_motion.js` | E2E battle, harness state |
| **P5 Fog & neighbors** ✅ | F23–F24; extract `fog_geometry.js` | unit tests, visual check of borders |
| **P6 Replay** ✅ | F25 | E2E replay |
| **P7 Performance & mobile** (code ✅, budgets ⚠) | budgets (5.10), touch polish, hover/selection highlight, quality levels | budgets met, manual mobile acceptance |

## 5. Validation

Everything runs **against dev only** (`localhost:8100` / `8180`, `dev.relicsnrockets.io`),
never against prod.

### 5.1 Build and static gates

- `npm run lint` (scope extended to `js/world/`, WebGL globals), `npm run build`.
- Bundle gate `web/scripts/check-bundle.mjs`: `three` only in the world chunk, not in the
  classic `main-*.js`; classic `main-*.js` grows by at most 5 KB gz.
- Backend: `ruff`, `run_tests.sh`, `pre-commit`.

### 5.2 Asset validation (`npm run models:validate`, part of `npm run build`)

- Every YAML `model` exists; no orphan files; towers have `*_turret_rotate`, critters at
  least one clip.
- Size/tris/materials/textures/clips report → `web/assets/3d_meta/COVERAGE.md`, incl. all
  placeholders and the "approved" column (from `models.json`).
- Build only warns; `test_models_3d.py` fails on missing files.

### 5.3 Model gallery (`/tools/hexmap-3d.html`)

Every model normalized on a hex with name, iid, file size, clips (with roles), raw size,
derived scale and live render stats. Towers aim at an orbiting target and fire every
2.5 s; critters walk around the center hex next to a direction arrow. Sliders produce the
`models.json` entry (scale, yaw, y offset, hover, aim offset, approved). Every delivered
model is approved here.

### 5.4 Unit tests (`npm run test:unit`)

- `model_rules` (done).
- `critter_motion`, `fog_geometry` — written against the current results **before** the
  extraction, as proof that it is behavior-neutral.
- `map_state` (critter field merge, `removed_critters`/shots reconciliation,
  `structure_update`), camera math (projection ↔ picking round trip).
- `hex.js` ↔ `hex.py` parity via a pytest-generated fixture.

### 5.5 Contract tests (Playwright, harness mode)

`/?harness=<fixture>` (only with `APP_SHELL=world`) loads a map fixture and a recorded
replay. Deterministic camera and clock. Checks via `window.__world` (dev/harness only):
picking round trip for all tiles at several zoom/pan positions; `projectPathProgress`
inside the critter's screen box; `getVisibleHexBounds` contains all visible tiles;
critter/shot/structure counts per replay event; leak test (10× load/leave replay →
`renderer.info.memory` at baseline); placeholder for missing/broken models; no console
errors (Chromium/SwiftShader; headless Firefox WebGL checked).

### 5.6 Visual regression (`toHaveScreenshot`)

Classic defense/replay screenshots before/after the helper extraction must match; 3D
baselines per phase after visual approval.

### 5.7 E2E on dev (`web/e2e/world.spec.js`)

Login overlay → 3D map ready; castle/spawn/tower placement (`PUT /api/map` observed);
target mode (WS); sell; buy tile; battle via `POST /api/admin/send-ai-attack` + skip
siege (critters > 0, shots > 0, flying icons, summary); `#replay=<key>` at 4×; pan →
`GET /api/map/neighbors` with new bounds; `#spectate=<uid>` locks editing. Classic smoke
tests move to `/classic`; e2e skill teardown path fixed (`/api/admin/users/{name}`).

### 5.8 Parity matrix

Section 1.2 is maintained here with proof and status per row.

### 5.9 Manual acceptance (per phase, on dev)

Desktop Firefox/Chrome (pan, wheel zoom to cursor, click vs drag); Android Chrome and iOS
Safari (one-finger pan, pinch, tap menus, first tap on a tower shows only its range,
orientation change); game flow (target mode single/all, invalid path, era change,
`structure_update` mid-battle, spectating, fog borders, replay speeds); classic view
link and login/logout in both directions.

### 5.10 Performance budgets

| Metric | Desktop | Mobile (mid-range) |
|---|---|---|
| FPS in battle, 20 towers, 100 critters | ≥ 60 | ≥ 30 |
| Draw calls | < 1,500 | < 600 (low quality) |
| GPU texture memory (1024 px cap) | < 1 GB | < 400 MB |
| Map build, warm cache | < 2 s | < 4 s |
| First-visit download | measured and reported (HD ≈ 10 MB per tower type); no limit until optimized models arrive | |

### 5.11 Prod protection

Locally (not against prod): webserver with `BUILD_MODE=production` and no `APP_SHELL` →
`/` classic, `/world.html` and `/classic` 404, no `three` chunk or `/assets/3d` request
in the classic app. On dev: `/` new app, `/classic` classic. **No `./deploy.sh prod` or
`both` during the migration.**

## 6. Risks and open points

| Risk | Mitigation |
|---|---|
| **Git:** HD models ≈ 330 MB; `git-lfs` not installed; part of `assets/3d` was already tracked | decide before the first model commit: install Git LFS (recommended) or keep `structures/`/`critters/` out of Git via `.gitignore`; no model commits until then |
| Docker images copy `web/` incl. models (prod builds too) | acceptable while prod is not deployed; define a `.dockerignore` strategy before a prod rollout |
| GPU memory and draw calls of HD towers | runtime texture cap, merge by material, instancing, quality levels; measured in P2/P7 |
| Inconsistent pivots/orientation (towers ±1.2–1.6 wide, carts off-center) | automatic normalization + `models.json` overrides, approved in the gallery |
| Classic links to `/` lead into the new app on dev | checked in P1: classic uses hash routes only; the one exception is the push-notification click in `sw.js` (`openWindow("/")`), which opens the 3D app on dev — acceptable |
| Temporary duplication of view code (classic vs new) | deliberate; algorithms are shared (3.3) |
| Headless Firefox has no WebGL (even with `webgl.force-enabled`) | 3D tests run in the Playwright project `chromium-webgl` (SwiftShader); classic smoke tests stay on Firefox |
| Classic smoke tests `build` and `army` fail on stale selectors (`.item-card`, `#create-army-btn`) — failing before the migration too | fix separately; the classic app itself renders fine under `/classic` |
| Tower triangle load: harness map with 27 towers. Old HD models: 857 draw calls, 1.1 M triangles (incl. shadow pass). Optimized models (2026-11-28): `hi` 855 calls / 670 k triangles / 5.0 s load, `lo` 855 calls / 445 k triangles / 2.7 s | triangles now in budget for desktop; draw calls unchanged (material count) → P7: instancing per tower type, shadow quality levels |
| Pre-existing test failures from in-progress balance edits (ROCKET_TOWER/BOMBARD_TOWER requirements, knowledge-steal bounty) | unrelated to this migration; fix with the balance pass |

## 7. Implementation notes

- **P1 (done):** `web/world.html` + `web/js/world/main.js` (boot), `ui/overlay_manager.js`,
  `ui/overlays/login.js`, `ui/hud_bar.js`, `scene/world_scene.js` (fixed-angle camera,
  on-demand loop, tickers), `dev/debug_overlay.js` (toggle with the backtick key, dev only),
  `css/world.css`. Webserver: `APP_SHELL` routing with 404 guard for `/world.html` and
  `/classic` when not `world`; `docker-compose.dev.yml` sets `APP_SHELL=world`.
  `scripts/check-bundle.mjs` runs in `npm run build` (baseline in
  `scripts/bundle-baseline.json`: classic JS 122.5 KB gz; after P1 +0.8 KB, three.js only in
  the lazy `world_scene` chunk). E2E: `web/e2e/world.spec.js` (project `chromium-webgl`);
  classic smoke tests now target `/classic` (`CLASSIC_PATH` env to override).

- **P2 (done):** `world_app.js` (lazy-loaded after login) wires `state/map_state.js`,
  `scene/terrain.js` (instanced tiles, void ring sunk/dimmed, path tiles tinted, hover
  outline), `scene/path_layer.js` (textured ribbon), `scene/structures.js` (diff-based
  towers/castle/spawnpoint, ambient clips via one ticker, `setAmbientEnabled`),
  `scene/models.js` (model cache; merge by animated group + material — morph-target
  meshes such as flags/fire are kept unmerged), `scene/placeholders.js`,
  `scene/picking.js` (`hexAt`, `projectHex`, `projectPathProgress`, `visibleHexBounds`),
  `controllers/input.js` (classic click semantics), `dev/coord_labels.js` (L key),
  interim `ui/overlays/tile_info.js` (replaced in P3). `WorldScene.setMapBounds` fits the
  camera until the first interaction, clamps panning and moves ground/sun to the map
  (maps use global coordinates). Shared with the classic map: `lib/map_tiles.js`
  (`parseServerTiles`, `voidNeighborKeys`, `serializeTiles`; `hex_grid.js` now uses it).
  Harness: `?harness=<name>` (dev only) loads `web/tools/fixtures/maps/<name>.json`
  (`many-tower-types`, `large`; generated from `GET /api/admin/map-overview`, path via
  `hexAStar`). Contract tests: `web/e2e/world_map.spec.js` (tile/structure counts, picking
  round trip at 3 camera positions, real clicks + drag suppression, visible bounds).

- **P3 (done):** `controllers/editor.js` (tile-click dispatch incl. mobile first-tap
  range preview, place/clear with optimistic gold, target mode single/all, buy tile,
  800 ms auto-save via PUT /api/map, banner + Save on errors; `locked` in harness mode,
  `inBattle` for P4), `rules/map_rules.js` (pure rules), `scene/range_ring.js`,
  `ui/map_banner.js`, overlays `place_menu.js`, `tower_panel.js`, `tile_actions.js`
  (buy tile, castle/spawnpoint). Backend: `engine/structure_stats.py` is now the single
  source for tower upgrade formulas (battle uses it); `GET /api/empire/items` returns
  `structures[iid].effective` and `.sell_refund`, so the 3D client no longer derives
  upgraded stats or refunds (the classic app still does — left as reference).
  `lib/format.js` gained `fmtStat`; `fmtTowerEffects` rounds float noise.
  E2E: `web/e2e/world_editor.spec.js` with the persistent dev account `world_e2e_user`
  (BASIC_TOWER unlocked once via BASE_CAMP → FIRE_PLACE → HUNTING; gold topped up via the
  admin API).

- **P4 (done):** `controllers/battle.js` reuses the classic battle socket
  (`views/defense/ws.js`, now accepts `ctx.rest`) and maps `battle_setup/update/status/
  summary` and `structure_update` onto `state/battle_state.js` and the layers
  `scene/critters.js` (critter GLBs + walk clip, smoothed movement, placeholders for
  rulers/CARGO), `scene/shots.js` (procedural projectiles colored by shot type),
  `scene/battle_hud.js` (health bars, 🔥❄✨ icons, ruler aura rings, debuffed-tower ✨,
  CSS2D castle bar), tower aiming + fire clips in `scene/structures.js`, plus
  `ui/flying_icons.js`, `ui/battle_status.js` (phase, clock, next wave, "Fight now") and
  the summary overlay. Connects when the summary (now refreshed every 10 s) lists an
  active incoming attack. Target-mode changes are pushed over WS during a battle.
  Shared with the classic view (no duplicate algorithms): `lib/critter_motion.js`
  (`mergeCritter`, `advanceRenderProgress`, `shotFromUpdate`), `lib/battle_time.js`
  (clock, next-wave text), `lib/attacks.js` (`pickWatchedAttack`); `hex_grid.js`,
  `defense.js` and `battle_ui.js` use them. E2E: `web/e2e/world_battle.spec.js` (AI
  attack via admin API → Fight now → critters, shots, flying icons, castle bar,
  summary) and a deep-link check for `#spectate`. **Spectating:** the server only lets a
  viewer register for attacks they take part in (the classic "watch" button is for the
  player's own outgoing attacks), so the full spectator flow needs a player-sent attack
  and is a manual check; AI attacks have no player attacker. E2E helpers for the 3D app
  live in `web/e2e/world_helpers.js`.

- **P5 (done):** `lib/fog_geometry.js` holds the fog algorithms for both apps —
  `visionRings` (BFS: `visionRadius - 1` clear rings + one fog ring), `borderEdges`
  (own/enemy outline edges as `{key, corner}`, never against the fog ring),
  `clipPaths` (enemy paths cut to the fog-free hexes), `parseNeighborTiles`,
  `enemyStructures`; `hex_grid.js` now uses it (unit tests in
  `web/tests/test_fog_geometry.test.js`). 3D: `MapState` keeps `neighbors`,
  `enemyPaths`, `visionRadius`, `fog` (event `fog`); `controllers/fog.js` loads
  `GET /api/map/neighbors` 250 ms after the camera settles and when the own hex set
  changes (stale responses dropped; spectating passes `spectating=1&defender_uid`).
  The terrain draws the vision rings and enemy tiles with the classic tints (own green,
  enemy red, fog ring 72 % dark);
  enemy paths reuse `PathLayer` and enemy towers/bases reuse `StructuresLayer`
  (`source`/`events`/`opacity` options, 75 % see-through material copies). Clicking an
  enemy tile opens the "Enemy Territory" overlay (owner name from `/api/empires`).
  Harness fixtures may carry a recorded `neighbors` response
  (`tools/fixtures/maps/fog.json`, synthetic enemy uid 9001). E2E:
  `web/e2e/world_fog.spec.js` (harness: rings, borders, enemy towers/path, overlay;
  live: pan refetches with new bounds).
  Void ring (buyable hexes): normal grass under a light gray veil (instanced flat hex,
  30 % `#e4e7eb`), no longer sunk and darkened (user feedback). The camera fits the own
  map only; pan limits and shadows also cover the vision rings, so neighbor data
  arriving later never moves the camera.
  Battle fix found while testing P5: the world stays open for hours, so
  `controllers/battle.js` now re-picks the watched attack on every summary and on
  `attack_phase_changed` (new optional `ctx.onAttackPhaseChanged` hook in
  `views/defense/ws.js`) and re-registers via `requestResetup()` — before, a far-away
  traveling attack kept the socket and "Fight now" skipped the wrong siege.

- **P6 (done):** `#replay=<key>` plays a recorded battle in the 3D world.
  `controllers/replay.js` downloads it with progress (`lib/replay_fetch.js`), times the
  events with `lib/replay_clock.js` (play/pause/restart, 0.5–4×, no seeking — same as
  classic) and feeds them to the battle controller's new `handleMessage()`; the battle
  controller has a `replay` mode (never connects, no status widget, no own-summary
  refresh, recorded map kept after the end; restart clears the pending end-of-battle
  cleanup). `ui/replay_panel.js` shows opponents, status, time, next wave
  (`replayWaveText`), progress and the controls; the summary overlay hides "Gold Earned"
  (observer, classic behavior). Fog is off in replays (the current neighbors would not
  match the past map). "Close replay" reloads the own map, so no in-page teardown is
  needed (the planned 10× load/leave leak test does not apply). The classic replay view
  now uses the same clock, download (`fetchReplay`) and helpers (`formatBattleClock`,
  `replayWaveText`, new `fmtBytes` in `lib/format.js`). Tests: `web/tests/
  test_replay_clock.test.js`, `fmtBytes` in `test_format.test.js`,
  `web/e2e/world_replay.spec.js` (download, map, 4× with critters, summary, restart);
  the classic replay was checked by hand (load, 4×, pause, end, summary).

- **P7 (code done 2026-11-28; budgets need model changes):**
  - *Instancing:* `scene/model_batches.js` draws every mesh part of a model type as one
    `InstancedMesh` for all placed copies (towers in `structures.js`, rigid critter parts
    in `critters.js`). Copies keep their node hierarchy for clips/aiming with hidden
    meshes; matrices are copied once (static parts) or when marked dirty (animation,
    aiming, moving critters) in a new `WorldScene.addPreRender()` hook. On `lo`, flags and
    fire (morph meshes) are batched in their rest pose, except meshes a fire clip moves.
  - *Load-time merges* (`scene/models.js`): `unifyColorMaterials` (materials that differ
    only in base color → one material + vertex colors; critters 449 → 242 materials),
    `mergeByAnimatedGroup` now for critters too, `mergeSkinnedByMaterial` (skinned parts
    with same skeleton/bind pose/material), `shareSkeletons` per critter clone (one bone
    texture per critter instead of one per body part). `animatedNodes()` in
    `model_loader.js` is shared by the merge and the batching.
  - *Leak fix:* removed critters now dispose their skeletons (bone textures stayed on the
    GPU before — texture count grew with every wave).
  - *Quality profiles* (`world/quality.js` `detectQuality()`): `hi` shadows + ambient
    clips + pixel ratio ≤ 2; `lo` no shadows, no ambient clips (no continuous rendering
    while idle), pixel ratio ≤ 1.5, `lo` models. Critters never cast real shadows;
    `scene/blob_shadows.js` draws a soft disc under every critter in one call.
  - *UI:* the tile whose overlay is open stays highlighted (`terrain.setSelected`, accent
    fill + rim); touch: `pointercancel` resets the tap, no double-tap zoom on controls, no
    long-press menu/text selection on the map.
  - *Tools:* `window.__world.stress(n, iids?)` (dev) feeds N synthetic critters through
    the battle controller; `web/scripts/measure-3d-budgets.mjs [hi|lo] [fixture]` reports
    one full frame per era mix; fixture `all-tower-types.json` (66 towers, all 30 types).
  - *Measured (2026-11-28, full frame incl. shadow pass, SwiftShader — frame times not
    representative):*

    | Scenario | hi calls (budget 1500) | lo calls (budget 600) |
    |---|---|---|
    | 27 towers / 8 types, no critters | 674 (before P7: 1628) | 302 |
    | + 100 critters stone / medieval / modern / worst | 1244 / 1546 / 1225 / 1392 | 872 / 1174 / 853 / 1020 |
    | 66 towers / 30 types, no critters | 1969 | 934 |
    | + 100 critters (stone … worst) | 2520–2841 | 1419–1751 |

    Texture memory: hi ≈ 213 MB (8 types) / 654 MB (30 types), lo ≈ 68 / 152 MB — within
    budget. Load (warm dev server): hi 4.2 s / 9.4 s, lo 2.2 s / 3.3 s; download hi
    22.5 / 56.9 MB, lo 13.3 / 28.7 MB.
  - *Remaining (model side):* draw calls scale with **materials and separate parts per
    model**, not triangles. Towers average 16 materials (≈ 28 calls per tower type after
    merging); critters 5–9 calls each after merging (WARRIOR/KNIGHT-class ≈ 9). The `lo`
    variants have the same part/material count as `hi` (only triangles were reduced). To
    meet the mobile budget: critters 1 material (texture atlas) and 1 skinned mesh each;
    towers ≤ 3 materials (atlas) with the turret as one animated node. Manual mobile
    acceptance (5.9) still open.

- **Optimized models (2026-11-28):** the delivered models were replaced by optimized
  versions in two detail levels: `assets/3d/{structures,critters}/hi/<name>.glb`
  (desktop) and `…/lo/<name>.glb` (mobile). The YAML `model` path stays the logical id;
  `modelUrl(model, quality)` (`scene/model_rules.js`) maps it to the file, and
  `world/quality.js` picks `lo` for coarse pointers or screens ≤ 1100 px (override:
  `?quality=hi|lo`, remembered in localStorage). The old HD models and the unused
  `bunker`/`rapid_mg_tower`/`torch_tower` variants were deleted. Gallery has a hi/lo
  switch; `validate-models.mjs` and `test_models_3d.py` check both variants.

- **HUD v2 "Burgfried" (2026-11-28):** the HUD follows design A of the claude.ai design
  canvas "Pfaffenlautern – HUD-Designvorschläge" (artboards `Main` / `MobileA` /
  `PanelA`). Medieval frame: Cinzel headings, tokens in `css/world.css :root`.
  - *Ribbon* (`ui/hud_bar.js`): era crest, name/era, gold/culture/lives pills, round
    Tech tree + Settings buttons. Classic view and logout moved to the Settings panel.
  - *Overview column* `#hud-left` (`ui/overview.js`): PROGRESS card (active research /
    building; click opens the panel), below it the battle status (alert card) and the
    replay panel.
  - *Own attacks in the army list* (2026-12-03, `ui/battle_status.js` `setAttacks`): the
    phone card lists the empire's own outgoing attacks (summary `attacks_outgoing`, spies
    excluded) with the incoming armies — "Army → Empire", blue bar, no "Fight now". They keep
    the card visible when nobody attacks the empire (neutral instead of alert colors, title
    "Your attacks"). Wider screens still show the plain card for a battle only.
  - *Dock* `#hud-dock` (`ui/dock.js`): Buildings, Research, Army, Workshop.
  - *One panel slot:* `OverlayManager` closes the open panel when another panel opens;
    `onChange()` drives the pressed state of dock and ribbon buttons. Phones (≤ 640 px):
    the slot is a sheet above the dock.
  - *Panels:* `buildings` / `research` (`ui/overlays/queue_panels.js`, logic shared
    with the classic views via `lib/queue_progress.js`), `techtree` (era ladder),
    `settings` (classic view, logout; the hi/lo quality switch was removed 2026-12-05), tower inspector restyled.
  - *Army* (2026-11-29, `ui/overlays/army_panel.js`, PanelA "army", 500 px slot):
    target search with autocomplete, spy card, army cards (rename, attack / status
    with live countdown, wave tiles, add wave, siege corruption toggle, drag reorder),
    "+ New Army", plus center dialogs critter picker (+slot, wave era, ruler),
    new army and army effects. Feature parity with the classic `views/army.js`; shared
    logic in `lib/army_model.js`, `lib/empire_autocomplete.js`, `lib/wave_drag.js`,
    `lib/sprite_thumbs.js`, `lib/army_effects.js`. Upgraded critter stats now come from
    the server (`available_critters[].effective` / `upgrade_level`). Missing: the live
    spy report popup (needs the WebSocket, which the 3D app does not open).
    E2E: `world.spec.js` "world army" (mocked military data).
  - *Workshop* (2026-11-29, reworked 2026-12-01, `ui/overlays/workshop_panel.js`): no tabs —
    two columns (Towers | Critters) with one era separator per row across both
    (`lib/workshop_model.js` `groupByEra`); a tile opens the detail view (stat rows with
    current → next value and the price) with a back arrow to the tile selection. All values from the
    new `GET /api/empire/workshop` (`engine/workshop.py`, same formulas as the battle);
    the classic `views/workshop.js` uses the same endpoint (its client-side
    `_calcPrice` / `_currentValue` are gone). `classic_panels.js` removed.
  - *Empire panel* (2026-12-01, `ui/overlays/empire_panel.js`): opens from the era crest
    or the empire name in the ribbon (both are buttons; `aria-pressed` follows). Tabs
    **Era** (base image, season, era effects from `/api/era-map`, active end rally),
    **Ruler** (`ruler_panel.js`: XP, combat stats, skills with +/lock, aura choice,
    change ruler, ruler codex; dialogs `ruler-picker`, `aura-choice`, `ruler-codex`),
    **Citizens** (assignment slider, grow button) and **Trophies** (`trophies_tab.js`:
    grid + detail view). Feature parity with the classic status / ruler / trophies
    views. Shared with the classic app: `lib/citizen_slider.js`, `lib/ruler_model.js`,
    `format.trophyProgressPct`. The ruler rules moved to the server
    (`engine/ruler_skills.py`; `summary.ruler.skill_up`, `free_points`, `xp_target`,
    `level_progress`, `can_change`); the classic ruler view lost its own copy and the
    dead `renderRulerPanel` / `rulerSkillUpState` were removed from `status.js`.
    E2E: `world.spec.js` "world empire" (mocked summary / items / trophies).
  - *Dock panel size:* every dock panel has the same fixed size (`.overlay--dock`: 680 px wide,
    the full slot between ribbon and dock high; phone: the sheet height), so opening one never
    resizes the container. Workshop rows live in `state.workshop` (prefetched at boot,
    `setWorkshop` emits only on change): the panel draws at once, the open-time refresh redraws
    only when something changed — no loading state, no flicker.
  - *Shared base* of the four dock panels: `ui/overlays/dock_panel.js`
    (`registerDockPanel` → one width `.overlay--dock`, 680 px on desktop; `apiCall`,
    `onStateEvents`, `lockedHtml`, `msgHtml`, `LOADING_HTML`).

## 8. Later (not part of this plan)

- Prod rollout: model coverage for eras 1–3, all validation green, two weeks on dev
  without 3D errors, mobile budgets met, explicit approval.
