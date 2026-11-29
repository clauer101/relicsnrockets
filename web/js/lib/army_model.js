/**
 * Army composer view models — pure functions over the server's military and
 * summary data, shared by the classic army view and the 3D army panel. Each
 * view renders its own markup from these; no DOM here (unit-tested in
 * tests/test_army_model.test.js).
 */

import { ERA_KEYS, eraOf } from './eras.js';

export { eraOf };

export const MAX_ERA_INDEX = ERA_KEYS.length - 1;

/**
 * How many critters spawn in a wave given its slot capacity and the slot cost
 * of the selected critter type.
 */
export function critterCountInWave(waveSlots, critterSlots = 1) {
  if (!critterSlots || critterSlots <= 0) return Math.max(1, waveSlots);
  return Math.max(1, Math.floor(waveSlots / critterSlots));
}

/** The running spy mission, if any (one at a time). */
export function activeSpy(outgoing = []) {
  return outgoing.find((a) => a.is_spy) ?? null;
}

/** The army's own attack and the spy disguised as it. */
export function armyAttacks(outgoing = [], army) {
  return {
    real: outgoing.find((a) => !a.is_spy && a.army_aid === army.aid) ?? null,
    spy: outgoing.find((a) => a.is_spy && a.army_name === army.name) ?? null,
  };
}

/**
 * Status line of an outgoing attack: its phase label and the live countdown
 * (prefix + seconds), or no countdown in battle.
 */
export function attackStatus(atk) {
  if (atk.phase === 'in_siege') {
    return { label: 'In Siege', countdown: { prefix: 'Siege', seconds: atk.siege_remaining_seconds } };
  }
  if (atk.phase === 'in_battle') return { label: 'In Battle', countdown: null };
  return { label: 'Attacking', countdown: { prefix: 'ETA', seconds: atk.eta_seconds } };
}

/**
 * Display data of one wave tile.
 * @param {object} wave       military.armies[].waves[]
 * @param {object} ctx        {available, sprites, rulers, rulerName}
 *   available: military.available_critters, sprites: military.critter_sprites,
 *   rulers: items.rulers (catalog), rulerName: summary.ruler.name
 */
export function waveTile(wave, { available = [], sprites = {}, rulers = {}, rulerName = '' }) {
  const rulerCat = rulers[wave.iid];
  const era = eraOf(wave.max_era ?? 0);
  if (rulerCat) {
    const animation = rulerCat.critter?.animation || '';
    return {
      isRuler: true, critter: null, sprite: { sprite: '', animation }, hasSprite: !!animation,
      count: 1, isBoss: false, rulerName: rulerName || wave.iid, era,
    };
  }
  const critter = available.find((c) => c.iid === wave.iid) ?? null;
  const sprite = sprites[wave.iid] || {};
  const hasSprite = !!(wave.iid && (sprite.sprite || sprite.animation));
  return {
    isRuler: false, critter, sprite, hasSprite,
    count: critterCountInWave(wave.slots || 0, critter?.slots || 1),
    isBoss: !!critter?.is_boss, rulerName: '', era,
  };
}

/**
 * Options of the critter picker for one wave.
 * @param {object} p
 * @param {object[]} p.armies     military.armies
 * @param {object[]} p.available  military.available_critters
 * @param {object|null} p.ruler   summary.ruler
 * @param {object} p.rulers       items.rulers (catalog)
 * @param {number} p.aid
 * @param {number} p.waveIdx
 * @returns {{ruler: object|null, critters: object[]}}
 *   critters newest era first; `muted` ones cannot be picked, `title` says why.
 */
export function pickerOptions({ armies = [], available = [], ruler = null, rulers = {}, aid, waveIdx }) {
  const army = armies.find((a) => a.aid === aid);
  const wave = army?.waves?.[waveIdx] ?? {};
  const maxEra = wave.max_era ?? 0;
  const currentRuler = rulers[wave.iid] ? wave.iid : null;

  let rulerOpt = null;
  if (ruler?.type) {
    const elsewhere = armies.some((a) => (a.waves || []).some((w, wi) =>
      w.iid === ruler.type && !(a.aid === aid && wi === waveIdx)));
    const selected = currentRuler === ruler.type;
    const muted = elsewhere && !selected;
    rulerOpt = {
      type: ruler.type, name: ruler.name, level: ruler.level, selected, muted,
      animation: rulers[ruler.type]?.critter?.animation || '',
      stats: ruler.combat_stats || null,
      title: muted ? 'Ruler already assigned to another wave' : selected ? 'Click to remove ruler from this wave' : '',
    };
  }

  const bossesInArmy = new Set((army?.waves || [])
    .filter((w, wi) => wi !== waveIdx && available.some((c) => c.iid === w.iid && c.is_boss))
    .map((w) => w.iid));
  const critters = [...available].reverse().map((c) => {
    const bossUsed = c.is_boss && bossesInArmy.has(c.iid);
    const eraLocked = (c.era_index ?? 0) > maxEra;
    return {
      critter: c,
      era: eraOf(c.era_index ?? 0),
      stats: c.effective || { health: c.health, speed: c.speed, armour: c.armour },
      selected: c.iid === wave.iid,
      muted: bossUsed || eraLocked,
      title: bossUsed ? 'Boss already used in another wave of this army' : eraLocked ? 'Era not unlocked for this wave' : '',
    };
  });

  return { ruler: rulerOpt, critters, currentRuler, wave, maxEra };
}

/** "3× Goblin, 1× Orc" for a critter's spawn_on_death map, or ''. */
export function spawnOnDeathText(spawn, critterNames = {}) {
  return Object.entries(spawn || {})
    .filter(([, n]) => n > 0)
    .map(([iid, n]) => `${n}× ${critterNames[iid]?.name || iid}`)
    .join(', ');
}
