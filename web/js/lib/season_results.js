/**
 * Season results: podium, award rankings and era firsts as plain data.
 * Pure — the Rankings › Season tab only renders what this returns.
 *
 * The values come from GET /api/season-results; ranking them against each other
 * (ties share a place, top three shown) is presentation, not game logic.
 */

import { fmtRes, fmtSecs } from './format.js';
import { ERA_LABEL_EN } from './eras.js';

/** uid may be a number from the API and a string from the token. */
export const sameUid = (a, b) => a != null && b != null && String(a) === String(b);

/**
 * Rank items by a value, highest first. Equal values share a place; only the
 * first three places are returned.
 * @template T
 * @param {T[]} items
 * @param {(item:T)=>number} valueOf
 * @returns {{sorted:T[], places:{value:number, items:T[]}[]}}
 */
export function rankPlaces(items, valueOf) {
  const sorted = [...items].sort((a, b) => valueOf(b) - valueOf(a));
  const places = [];
  let rest = sorted;
  while (places.length < 3 && rest.length) {
    const value = valueOf(rest[0]);
    const group = rest.filter((item) => valueOf(item) >= value);
    places.push({ value, items: group });
    rest = rest.slice(group.length);
  }
  return { sorted, places };
}

/**
 * Where the player stands in a ranking.
 * @returns {{place:number|null, position:number|null}}  `place`: 1–3 when on the podium of this
 *   ranking, else null; `position`: 1-based index in the full order (null if absent)
 */
export function myStanding({ sorted, places }, isMine) {
  const idx = places.findIndex((p) => p.items.some(isMine));
  const pos = sorted.findIndex(isMine);
  return { place: idx >= 0 ? idx + 1 : null, position: pos >= 0 ? pos + 1 : null };
}

const num = (n) => `${n}`;
const gold = (n) => `${fmtRes(n)} gold`;
const levels = (n) => `${n} levels`;

/**
 * One award per row: `key` is the field of each empire in the response, `fmt(value, empire)` its text,
 * `nameExtra(empire)` an optional suffix after the empire name.
 */
export const AWARDS = [
  { icon: '🏺', label: 'Most Artifacts Secured', desc: 'Artifacts held at season end.', key: 'artifacts', fmt: num },
  { icon: '🏰', label: 'Most Powerful Defense', desc: 'Sum of gold costs of all towers placed on the map.', key: 'tower_gold', fmt: gold },
  { icon: '⚔', label: 'Most Powerful Army', desc: 'Estimated critter combat value: critter worth × critter count per wave.', key: 'army_gold', fmt: gold },
  { icon: '🗺', label: 'Most Territory', desc: 'Number of non-void tiles owned.', key: 'tile_count', fmt: (n) => `${n} tiles` },
  { icon: '⚙', label: 'Most Workshop Investment', desc: 'Total gold spent on all item upgrades across towers and critters.', key: 'workshop_gold', fmt: gold },
  { icon: '⚔', label: 'Most Army Gold Invested', desc: 'Total gold spent on waves, slots, and era upgrades (cumulative cost).', key: 'peak_army_cost', fmt: gold },
  { icon: '🗼', label: 'Most Upgraded Single Tower', desc: 'Highest total upgrade levels on a single tower type.', key: 'max_tower_upgrade_sum', fmt: levels, nameExtra: (e) => e.max_tower_upgrade_name || '' },
  { icon: '🐉', label: 'Most Upgraded Single Critter', desc: 'Highest total upgrade levels on a single critter type.', key: 'max_critter_upgrade_sum', fmt: levels, nameExtra: (e) => e.max_critter_upgrade_name || '' },
  { icon: '🔬', label: 'Most Research Done', desc: 'Total research effort of all completed knowledge items.', key: 'research_effort', fmt: (n, e) => `${fmtRes(n)} effort, ${e.research_count} items` },
  { icon: '🏛', label: 'Most Buildings Done', desc: 'Total build effort of all completed buildings.', key: 'buildings_effort', fmt: (n, e) => `${fmtRes(n)} effort, ${e.buildings_count} items` },
  { icon: '💀', label: 'Most Critters Killed', desc: 'Total critters defeated in defense battles.', key: 'critters_killed', fmt: fmtRes },
  { icon: '🏗', label: 'Most Towers Placed', desc: 'Total towers ever placed on the map, including replacements.', key: 'towers_placed', fmt: num },
  { icon: '💸', label: 'Most Towers Sold', desc: 'Total towers ever sold or removed.', key: 'towers_sold', fmt: num },
  { icon: '🕵', label: 'Most Spies Sent', desc: 'Total spy missions launched against other players.', key: 'spies_sent', fmt: num },
  { icon: '🏺', label: 'Most Artifacts Stolen', desc: 'Total artifacts taken from other players.', key: 'artifacts_stolen', fmt: num },
  { icon: '💰', label: 'Most Gold Earned from Defense', desc: 'Gold collected from critter kills via tower bonus rewards.', key: 'defense_gold_earned', fmt: gold },
  { icon: '🎭', label: 'Most Culture Lost to Attackers', desc: 'Total culture taken away by successful enemy attacks.', key: 'culture_stolen', fmt: fmtRes },
  { icon: '🔬', label: 'Most Research Plundered', desc: 'Total research effort stolen from other players.', key: 'research_stolen', fmt: (n) => `${fmtRes(n)} effort` },
  { icon: '🎭', label: 'Most Culture Won', desc: 'Total culture gained from winning attack battles.', key: 'culture_won', fmt: fmtRes },
  { icon: '⏱', label: 'Longest Battle Survived', desc: 'Duration of the longest defense battle without a breach.', key: 'longest_battle_ms', fmt: (n) => fmtSecs(Math.round(n / 1000)) },
  { icon: '🐉', label: 'Most Upgraded Critter', desc: 'Total workshop upgrade levels across all critter types combined.', key: 'critter_upgrade_levels', fmt: levels },
  { icon: '🗼', label: 'Most Upgraded Tower', desc: 'Total workshop upgrade levels across all tower types combined.', key: 'tower_upgrade_levels', fmt: levels },
  { icon: '⏳', label: 'Longest Artifact Hold', desc: 'Longest time a single artifact was held without being stolen.', key: 'longest_artifact_hold_secs', fmt: fmtSecs },
  { icon: '⚔', label: 'Most Attacks Sent (Human)', desc: 'Total attack missions launched against human players.', key: 'attacks_sent_human', fmt: num },
  { icon: '🛡', label: 'Most Attacks Suffered (Human)', desc: 'Total incoming attacks received from human players.', key: 'attacks_received_human', fmt: num },
  { icon: '🤖', label: 'Most AI Attacks Defeated', desc: 'Total AI wave attacks successfully repelled.', key: 'defense_won_ai', fmt: num },
  { icon: '💀', label: 'Most AI Attacks Lost', desc: 'Total AI wave attacks that breached the castle.', key: 'defense_lost_ai', fmt: num },
  { icon: '🛡', label: 'Most Attackers at Once', desc: 'Peak number of distinct attackers in a single battle.', key: 'peak_incoming_attacks', fmt: num },
  { icon: '⚔', label: 'Most Incoming Armies at Once', desc: 'Peak number of simultaneously active incoming attacks (including queued).', key: 'peak_incoming', fmt: num },
];

/**
 * Every award with its top three places and the player's standing.
 * @returns {{award:object, places:{value:number, items:object[]}[], mine:{place:number|null, position:number|null, empire:object|null}}[]}
 */
export function awardRows(empires, myUid) {
  const isMine = (e) => sameUid(e.uid, myUid);
  const me = empires.find(isMine) || null;
  return AWARDS.map((award) => {
    const ranking = rankPlaces(empires, (e) => e[award.key] ?? 0);
    return { award, places: ranking.places, mine: { ...myStanding(ranking, isMine), empire: me } };
  });
}

/**
 * The single longest artifact hold, ranked like an award.
 * @param {{uid:number, empire_name:string, artifact_name:string, held_secs:number}[]} rows
 */
export function artifactHoldRow(rows, myUid) {
  if (!rows?.length) return null;
  const isMine = (r) => sameUid(r.uid, myUid);
  const ranking = rankPlaces(rows, (r) => r.held_secs ?? 0);
  return { places: ranking.places, mine: { ...myStanding(ranking, isMine), row: ranking.sorted.find(isMine) || null } };
}

/**
 * Podium places 1–3 and the culture lines below them. A place can be a two-empire team
 * (pooled culture) or one empire that outscores the teams; the server pools them.
 * @returns {{places:{rank:number, medal:string, names:string[], culture:number, isTeam:boolean}[],
 *            lines:{label:string, names:string[], value:number}[]}}
 */
export function podium(empires, seasonPodium) {
  const medals = ['🥇', '🥈', '🥉'];
  const places = [];
  (seasonPodium || []).slice(0, 3).forEach((p, i) => {
    if (!p?.members?.length) return;
    places.push({
      rank: i + 1,
      medal: medals[i],
      names: p.members.map((m) => m.name),
      culture: p.pooled_culture,
      isTeam: p.members.length > 1,
    });
  });

  const lines = [];
  const top = (seasonPodium || [])[0];
  const topIsTeam = (top?.members?.length ?? 0) > 1;
  if (top?.members?.length) {
    lines.push({
      label: `🎭 Most Culture Points${topIsTeam ? ' (Team)' : ''}`,
      names: top.members.map((m) => m.name),
      value: top.pooled_culture,
    });
  }
  // The best individual is skipped when place 1 is that same solo empire: both lines would repeat one name and number.
  const best = [...empires].sort((a, b) => b.culture - a.culture);
  const bestValue = best[0]?.culture ?? 0;
  const bestEmpires = best.filter((e) => e.culture >= bestValue);
  const repeats = !topIsTeam && bestEmpires.length === 1 && top?.members?.[0]?.uid === bestEmpires[0].uid;
  if (bestEmpires.length && !repeats) {
    lines.push({ label: '🎖 Best Individual', names: bestEmpires.map((e) => e.name), value: bestValue });
  }
  return { places, lines };
}

/** Who reached each era first, in era order. */
export function eraFirstRows(eraFirsts, eraOrder, myUid) {
  const byEra = Object.fromEntries((eraFirsts || []).map((r) => [r.era_key, r]));
  const eras = eraOrder?.length ? eraOrder : Object.keys(byEra);
  return eras.filter((era) => byEra[era]).map((era) => ({
    era: ERA_LABEL_EN[era] ?? era,
    empire: byEra[era].empire_name,
    isMe: sameUid(byEra[era].uid, myUid),
  }));
}
