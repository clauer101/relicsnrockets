/**
 * The running 3D world: scene, map state, layers, input, editor and battle.
 *
 * Loaded lazily by main.js after login (this module pulls in three.js).
 */

import { PlinthLayer } from './scene/plinths.js';
import { setGround } from './scene/ground.js';
import { MoveHint } from './ui/move_hint.js';
import { rest } from '../rest.js';
import { drawnPath, hexKey } from '../lib/hex.js';
import { _ERA_COLORS } from '../lib/era_data.js';
import { WorldScene } from './scene/world_scene.js';
import { TerrainLayer } from './scene/terrain.js';
import { PathLayer } from './scene/path_layer.js';
import { NeighborWalls, WallLayer } from './scene/walls.js';
import { OutlineHighlight } from './scene/outline_highlight.js';
import { FogController } from './controllers/fog.js';
import { clipPaths, enemyStructures } from '../lib/fog_geometry.js';
import { StructuresLayer } from './scene/structures.js';
import { BuildingsLayer } from './scene/buildings.js';
import { placementBridge } from './state/placement_bridge.js';
import { placedBuildings } from './rules/placement_rules.js';
import { isCastleTile } from './rules/map_rules.js';
import { ModelCache } from './scene/models.js';
import { QUALITY } from './quality.js';
import { Picker } from './scene/picking.js';
import { MapState } from './state/map_state.js';
import { InputController } from './controllers/input.js';
import { EditorController } from './controllers/editor.js';
import { PlacementController } from './controllers/placement.js';
import { RangeRing } from './scene/range_ring.js';
import { BoostOverlay } from './scene/boost_overlay.js';
import { MapBanner } from './ui/map_banner.js';
import { registerPlaceOverlay } from './ui/overlays/place_menu.js';
import { registerTowerOverlay } from './ui/overlays/tower_panel.js';
import { registerTileActionOverlays } from './ui/overlays/tile_actions.js';
import { registerBuildingOverlay } from './ui/overlays/building_panel.js';
import { BattleState } from './state/battle_state.js';
import { CrittersLayer } from './scene/critters.js';
import { ShotsLayer } from './scene/shots.js';
import { BattleHud } from './scene/battle_hud.js';
import { FlyingIcons } from './ui/flying_icons.js';
import { BattleStatus } from './ui/battle_status.js';
import { WaveTimeline } from './ui/wave_timeline.js';
import { BattleController } from './controllers/battle.js';
import { RulerCamController } from './controllers/ruler_cam.js';
import { registerBattleSummaryOverlay } from './ui/overlays/battle_summary.js';
import { ReplayController } from './controllers/replay.js';
import { ReplayBanner, feedBannerFromBattleMessage } from './ui/replay_banner.js';
import { fmtBytes } from '../lib/format.js';
import { eventBus } from '../events.js';

/**
 * @param {{summary:object, items:object, overlays:import('./ui/overlay_manager.js').OverlayManager,
 *          onLoading:(text:string, percent?:number) => void, onSummary:(summary:object) => void,
 *          harness?:string|null,
 *          spectate?:{uid:number, attackId:number|null}|null}} ctx
 *   `harness`: name of a map fixture in /tools/fixtures/maps/ shown instead of the
 *   own map (dev contract tests and visual checks only — see main.js).
 *   `spectate`: watch another empire's battle; its map arrives with battle_setup.
 *   `replay`: replay key — play back a recorded battle (map from its battle_setup).
 */
export async function startWorld({
  summary, items, overlays, onLoading, onSummary, harness = null, spectate = null, replay = null,
}) {
  const catalog = items.catalog || {};
  const world = new WorldScene(document.getElementById('world-stage'), QUALITY);
  const state = new MapState();
  const picker = new Picker(world);
  // The model cache counts since the start of the page: the bar only covers what is loading now
  let bytesDone = 0;
  const models = new ModelCache({
    quality: QUALITY.models,
    simpleMaterials: QUALITY.simpleMaterials,
    onProgress: (loaded, total) => {
      if (loaded >= total) {
        bytesDone = total;
        onLoading('');
        return;
      }
      onLoading(
        `Loading models… ${fmtBytes(loaded - bytesDone)} / ${fmtBytes(total - bytesDone)}`,
        (100 * (loaded - bytesDone)) / (total - bytesDone),
      );
    },
  });

  const terrain = new TerrainLayer(world, state, { catalog });
  const path = new PathLayer(world, {
    segments: () => [drawnPath(state.path, state.gated)],
    era: () => structures.era,
    subscribe: (fn) => { state.on('path', fn); state.on('tiles', fn); state.on('gates', fn); },
    // The era base is the path's end point: only other buildings hide the path
    covered: (q, r) => { const tile = state.getTile(q, r); return tile?.type === 'building' && !isCastleTile(tile); },
  });
  const structures = new StructuresLayer(world, state, models, {
    catalog,
    eraColor: _ERA_COLORS[summary.current_era] || _ERA_COLORS.stone,
    era: _ERA_COLORS[summary.current_era] ? summary.current_era : 'stone',
    ambient: QUALITY.ambient,
  });
  const plinths = new PlinthLayer(world, state, {
    catalog, ownEra: () => structures.era, simpleMaterials: QUALITY.simpleMaterials,
  });
  structures.onEraChange = () => {
    plinths.rebuild();
    path.rebuild();
  };
  // The own castle, plinths and path move on with the era; a watched map gets its era from the battle
  if (!replay && !spectate) {
    eventBus.on('state:summary', ({ current_era: era }) => {
      if (_ERA_COLORS[era] && era !== structures.era) structures.setEra(era, _ERA_COLORS[era]);
    });
  }

  // Replays and spectated battles show another empire's map: its buildings are not ours to build or to progress
  const buildings = new BuildingsLayer(world, state, models, { foreign: !!replay || !!spectate, ambient: QUALITY.ambient });
  const walls = new WallLayer(world, state, models);
  const outline = new OutlineHighlight(world, state);
  let outlineToken = null; // the latest wall panel; an older one closing must not hide the outline
  state.on('tiles', () => placementBridge.setPlaced(new Set(placedBuildings(state.tiles).keys())));

  // Fog of war & neighbors (F23–F24): enemy paths and towers
  const enemyPaths = new PathLayer(world, {
    // Clipped first: a gate's entry lies between hexes
    segments: () => clipPaths(state.enemyPaths.values(), state.clearKeys()).map((s) => drawnPath(s, state.gated)),
    subscribe: (fn) => { state.on('fog', fn); state.on('gates', fn); },
    opacity: ENEMY_OPACITY,
  });
  const enemyStructuresLayer = new StructuresLayer(world, state, models, {
    catalog,
    eraColor: ENEMY_BANNER,
    source: () => enemyStructures(state.neighbors).map(({ key, iid }) => [key, iid]),
    events: ['fog', 'gates'],
    opacity: ENEMY_OPACITY,
    ambient: QUALITY.ambient,
  });
  const neighborWalls = new NeighborWalls(world, state, models, { opacity: ENEMY_OPACITY });
  await terrain.init();

  // The camera frames the own map; panning and shadows also cover the vision rings.
  const updateBounds = () => {
    const own = terrain.bounds();
    if (own) world.setMapBounds(terrain.bounds({ withFog: true }), { fit: own });
  };
  state.on('tiles', updateBounds);
  state.on('fog', updateBounds);

  const range = new RangeRing(world);
  const banner = new MapBanner(document.getElementById('overlay-root'));
  const editor = new EditorController({ state, overlays, range, banner, onSummary });
  editor.onTileSelected = (hex) => terrain.setSelected(hex);
  editor.boostArea = new BoostOverlay(world);
  registerTileActionOverlays(overlays, editor, world);
  const placement = new PlacementController({ world, state, models, picker, buildings, structures, walls, banner, editor, onSummary });
  editor.moveHint = new MoveHint(world);
  registerPlaceOverlay(overlays, editor);
  registerBuildingOverlay(overlays, editor);
  registerTowerOverlay(overlays, editor);

  /** Recent tile clicks — read by the contract tests. */
  const clicks = [];
  const input = new InputController(world.renderer.domElement, picker, {
    isTile: (hex) => state.tiles.has(hexKey(hex.q, hex.r)) || !!state.enemyAt(hex.q, hex.r),
    onTileClick: (hex) => {
      clicks.push(hex);
      if (placement.active) placement.onTileClick(hex);
      else editor.onTileClick(hex);
    },
    onTileHover: (hex) => terrain.setHover(hex),
    onMiss: () => {
      overlays.close('buy-tile');
      editor.boostArea.hide();
    },
    onObjectClick: (x, y) => {
      if (placement.active) return false;
      const iid = walls.pickAt(picker, x, y);
      if (iid) {
        // The wall's building panel is open: the empire outline it stands on is highlighted
        const token = (outlineToken = {});
        outline.setVisible(true);
        overlays.open('building', { iid }).then(() => token === outlineToken && outline.setVisible(false));
      }
      return !!iid;
    },
  });

  // Live battle
  const battle = new BattleState();
  const critters = new CrittersLayer(world, state, battle, models, { catalog, rulers: items.rulers || {} });
  const shots = new ShotsLayer(world, battle, critters, structures);
  const hud = new BattleHud(world, battle, state, critters, structures);
  const flying = new FlyingIcons(document.getElementById('world-stage'));
  let battleCtl = null;
  const status = new BattleStatus(document.getElementById('hud-battle'), { onFightNow: (attackId) => battleCtl.fightNow(attackId) });
  const waveTimeline = new WaveTimeline({ section: status.el, column: document.getElementById('hud-left'), overlays });
  registerBattleSummaryOverlay(overlays);
  const rulerCam = new RulerCamController({
    world, battle, critters, root: document.getElementById('overlay-root'), anyRuler: !!replay,
  });
  // Watching another empire's battle: the replay banner without the playback controls, fed by the battle socket
  const liveBanner = spectate
    ? new ReplayBanner(document.getElementById('overlay-root'), { live: true, closeUrl: window.location.pathname + window.location.search })
    : null;
  battleCtl = new BattleController({
    world, mapState: state, battle, critters, shots, hud, rulerCam, structures, editor, overlays, picker, flying, status, banner, waveTimeline,
    onHudSummary: onSummary, spectateUid: spectate?.uid ?? null, attackId: spectate?.attackId ?? null,
    replay: !!replay,
    onBattleMessage: liveBanner && ((msg) => {
      feedBannerFromBattleMessage(liveBanner, msg, undefined);
      if (msg.time_since_start_s != null) liveBanner.setTime(msg.time_since_start_s * 1000, null);
    }),
  });

  const fixture = harness ? await loadFixture(harness) : null;
  const fog = new FogController({
    world, state, picker,
    // Harness fixtures may carry a recorded neighbors response (no fetch). Replays
    // show a past map, so the current neighbors would not match: no fog data.
    load: fixture
      ? async () => fixture.neighbors || null
      : replay
        ? async () => null
        : (bounds) => rest.getMapNeighbors(bounds, !!spectate, spectate?.uid ?? null),
  });
  fog.start();

  // The season terrain is frozen: once per session, before any map is drawn
  // (a harness fixture may bring its own `terrain`, same shape as the response)
  const season = harness ? fixture?.terrain : await rest.getTerrain();
  if (season) {
    setGround(season);
    state.setTerrain(season);
  }
  if (fixture) state.setFromServer(fixture);
  else if (!spectate && !replay) state.setFromServer(await rest.loadMap());

  // Harness maps are fixtures, not the player's map — never save them.
  editor.locked = !!harness || !!spectate || !!replay;
  if (!harness && !replay) battleCtl.start();

  let replayCtl = null;
  if (replay) {
    let ctl = null;
    const panel = new ReplayBanner(document.getElementById('overlay-root'), {
      onToggle: () => ctl.toggle(),
      onSpeed: (speed) => ctl.setSpeed(speed),
      closeUrl: window.location.pathname + window.location.search,
    });
    ctl = new ReplayController({ key: replay, battleCtl, panel, world });
    replayCtl = ctl;
    ctl.load(); // the map appears with the recorded battle_setup
  }

  return {
    world, state, picker, terrain, structures, buildings, walls, outline, placement, models, input, clicks, editor, range, banner,
    enemyPaths, enemyStructures: enemyStructuresLayer, neighborWalls, fog,
    battle, critters, shots, hud, flying, status, battleCtl, rulerCam, replay: replayCtl,
  };
}

/** Enemy towers and paths are drawn see-through. */
const ENEMY_OPACITY = 0.75;
const ENEMY_BANNER = '#b03030';

/** Load a map fixture (same shape as GET /api/map). */
async function loadFixture(name) {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`Invalid harness fixture name: ${name}`);
  const resp = await fetch(`/tools/fixtures/maps/${name}.json`);
  if (!resp.ok) throw new Error(`Harness fixture ${name} not found (${resp.status})`);
  return resp.json();
}
