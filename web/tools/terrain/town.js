/**
 * A dense town for the 3D preview: every building and tower model around one
 * hex, to check relief, plinths and performance. Wall pieces are left out.
 */

import { hexDisk, hexDistance } from '../../js/lib/hex.js';

export const TOWN_BUILDINGS = [
  'academy', 'agi', 'airfield', 'aqueduct', 'archives', 'artisans_workshop', 'arts_gallery', 'bank',
  'base_camp', 'boot_camp', 'botanic_gardens', 'bow_maker', 'broadcasting_station', 'bronze_foundry',
  'bulletin_board', 'burial_mound', 'cartographer', 'castle', 'cathedral', 'census_bureau', 'chapel',
  'church', 'colonial_office', 'courthouse', 'cryptographers_guild', 'cyber_command', 'defense_department',
  'defense_ministry', 'derivative_market', 'echelon_defense_facility', 'elite_academy', 'emergency_room',
  'emperors_palace', 'epic_drawings', 'exchange_post', 'executive_carpool', 'factory', 'federal_reserve',
  'field_healer', 'fire_place', 'forge', 'fusion_reactor', 'gene_clinic', 'granary', 'guild', 'gunsmith',
  'harbor', 'heavy_equipment', 'herbalist', 'high_court', 'hospital', 'intelligence_agency', 'kiln',
  'laboratory', 'library', 'lore_collection', 'main_house', 'manor', 'market_place', 'mech_warrior_lab',
  'medics_corps', 'merchant_guild', 'monastery', 'museum', 'nanofabricator', 'national_archive',
  'navigation_system', 'nuclear_power_plant', 'observatory', 'opera_house', 'parade_ground', 'parliament',
  'patent_office', 'physicians_house', 'quantum_computing_center', 'quartermaster', 'rail_roads',
  'research_lab', 'research_vault', 'robo_manufacture', 'sanctuary', 'scribal_school', 'scribe_hut', 'shrine',
  'social_security_system', 'sovereign_guard', 'space_center', 'stock_market', 'stone_circle', 'supply_chain',
  'telegraph_office', 'temple', 'the_kings_lair', 'the_world_wonder', 'theater', 'think_tank', 'tool_shop',
  'town_guard', 'trading_post', 'treadwheel_crane', 'treasure_chamber', 'tribal_council', 'triumphal_arc',
  'university', 'warriors_lodge', 'watch_tower', 'wmd_site', 'work_shop',
];

export const TOWN_TOWERS = [
  'anti_air_tower', 'arbeleste_tower', 'arrow_tower', 'ballista_tower', 'basic_tower', 'boiling_oil',
  'bombard_tower', 'bunker', 'cannon_tower', 'catapults', 'cold_tower', 'crossbow_tower',
  'double_sling_tower', 'fire_tower', 'flame_thrower', 'gatling_tower', 'heavy_tower', 'ice_tower',
  'laser_tower', 'mg_bunker', 'napalm_tower', 'paralyzing_tower', 'radar_tower', 'rapid_mg_tower',
  'rifle_tower', 'rocket_tower', 'shock_tower', 'sling_tower', 'sniper_tower', 'spike_trap', 'steam_cannon',
  'tar_tower', 'torch_tower',
];

/** Every TOWER_EVERY-th hex inside the town gets a tower, the outer ring only towers. */
const TOWER_EVERY = 6;

const SINGLE = [[0, 0]];
/** How far down the queue a building that fits the free tiles is looked for. */
const LOOK_AHEAD = 20;

/**
 * Deterministic layout: the castle in the middle, streets every fifth
 * diagonal (four tiles between them, the widest footprint), buildings filling
 * from the center, towers in between and around.
 * `blocked(q, r)` marks water and rock. `footprints` maps a model to its axial
 * offsets from the anchor (as in the game); unlisted models take one tile.
 * @returns {{q:number, r:number, model:string, cells:{q:number, r:number}[]}[]}
 *   q, r is the anchor, cells all occupied hexes
 */
export function layoutTown(focus, blocked, footprints = new Map(), minRadius = 8) {
  // Water, rock and large footprints take room away: grow until every model has its place
  let town = [];
  for (let radius = minRadius; radius <= minRadius + 12; radius++) {
    town = fill(focus, blocked, footprints, radius);
    if (new Set(town.map((h) => h.model)).size === TOWN_BUILDINGS.length + TOWN_TOWERS.length) break;
  }
  return town;
}

function fill(focus, blocked, footprints, radius) {
  const street = ({ q, r }) => (((q - r - focus.q + focus.r) % 5) + 5) % 5 === 3;
  const hexes = hexDisk(focus.q, focus.r, radius)
    .filter(({ q, r }) => !blocked(q, r))
    .map((h) => ({ ...h, d: hexDistance(h, focus) }))
    .filter((h) => h.d === 0 || h.d === radius || !street(h))
    .sort((a, b) => a.d - b.d || a.q - b.q || a.r - b.r);
  const free = new Set(hexes.map((h) => `${h.q},${h.r}`));
  // A step coprime to the list length spreads neighbors in the alphabet apart and still visits all
  const others = TOWN_BUILDINGS.filter((n) => n !== 'castle');
  let step = 37;
  while (gcd(step, others.length) !== 1) step++;
  const queue = others.map((_, i) => `buildings/${others[(i * step) % others.length]}`);
  const town = [];
  let towers = 0;

  /** Place `model` so that it covers `hex`, if all its tiles are free. */
  const place = (model, hex) => {
    const offsets = footprints.get(model) ?? SINGLE;
    for (const [dq, dr] of offsets) {
      const q = hex.q - dq;
      const r = hex.r - dr;
      const cells = offsets.map(([x, y]) => ({ q: q + x, r: r + y }));
      if (!cells.every((c) => free.has(`${c.q},${c.r}`))) continue;
      for (const c of cells) free.delete(`${c.q},${c.r}`);
      town.push({ q, r, model, cells });
      return true;
    }
    return false;
  };
  const tower = (hex) => place(`towers/${TOWN_TOWERS[towers++ % TOWN_TOWERS.length]}`, hex);

  hexes.forEach((hex, i) => {
    if (!free.has(`${hex.q},${hex.r}`)) return;
    if (hex.d === 0 && place('buildings/castle', hex)) return;
    if (hex.d === radius || i % TOWER_EVERY === 0) {
      tower(hex);
      return;
    }
    for (let k = 0; k < Math.min(LOOK_AHEAD, queue.length); k++) {
      if (!place(queue[k], hex)) continue;
      // To the back of the queue; skipped buildings stay at the front
      queue.push(...queue.splice(k, 1));
      return;
    }
    tower(hex);
  });
  return town;
}

function gcd(a, b) {
  return b ? gcd(b, a % b) : a;
}
