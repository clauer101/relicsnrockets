/**
 * Tests for js/lib/season_notice.js — which season banner applies and what it says
 * Run with: node tests/test_season_notice.test.js
 */

import { seasonPhase, seasonNotice, formatRallyTime, formatResetCountdown, formatSeasonStart } from '../js/lib/season_notice.js';
import { utcMs } from '../js/lib/game_state.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}
function has(text, part) {
  if (!text.includes(part)) throw new Error(`Expected "${text}" to contain "${part}"`);
}

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const iso = (ms) => new Date(ms).toISOString().replace('Z', '');
const rally = (extra = {}) => ({
  active: true, activated_at: iso(NOW - 1000), seconds_remaining: 7200, triggered_by_uid: 7, triggered_by_name: 'Builder',
  end_criterion_name: 'World Wonder', culture_leader_names: ['Leader'], ...extra,
});
const summary = (extra = {}) => ({ name: 'Me', season_number: 4, end_rally: rally(), ...extra });

test('utcMs reads a zone-less server time as UTC and keeps explicit zones', () => {
  eq(utcMs('2026-12-22T12:00:00'), NOW);
  eq(utcMs('2026-12-22T12:00:00Z'), NOW);
  eq(utcMs('2026-12-22T13:00:00+01:00'), NOW);
  eq(utcMs(''), 0);
  eq(utcMs(null), 0);
});

test('no rally, no lead time: no notice', () => {
  eq(seasonPhase({ name: 'Me' }, NOW), null);
  eq(seasonPhase(summary({ end_rally: { active: false, activated_at: null } }), NOW), null);
  eq(seasonNotice(null), null);
});

test('an active rally shows the rally banner, unless the game is frozen', () => {
  eq(seasonPhase(summary(), NOW), 'rally');
  eq(seasonPhase(summary({ game_frozen: true }), NOW), null);
});

test('a finished rally shows the winner banner', () => {
  eq(seasonPhase(summary({ end_rally: rally({ active: false }) }), NOW), 'over');
});

test('the lead time wins over everything else, from its start on', () => {
  const lead = iso(NOW + 1000);
  eq(seasonPhase(summary({ next_season_leadtime: lead }), NOW), 'rally');
  eq(seasonPhase(summary({ next_season_leadtime: lead }), NOW + 1000), 'reset');
  eq(seasonPhase(summary({ end_rally: rally({ active: false }), next_season_leadtime: lead }), NOW + 5000), 'reset');
});

test('rally text: builder link, leader and the countdown from the moment the summary arrived', () => {
  const n = seasonNotice(summary(), { now: NOW + 60_000, receivedAt: NOW });
  eq(n.phase, 'rally');
  has(n.html, 'data-attack-uid="7"');
  has(n.html, '>Builder</button> has built World Wonder');
  has(n.html, 'Leader is leading, go get them!');
  has(n.html, 'season ends in 119m'); // 7200 s - 60 s = 7140 s: below two hours it counts minutes
});

test('rally text: own wonder is not a link; leading yourself and teams read differently', () => {
  const own = seasonNotice(summary({ name: 'Builder' }), { now: NOW }).html;
  has(own, '<strong>Builder</strong>');
  if (own.includes('data-attack-uid')) throw new Error('own empire must not be attackable');
  has(seasonNotice(summary({ end_rally: rally({ culture_leader_names: ['Me'] }) }), { now: NOW }).html, 'You are leading, go get them!');
  has(seasonNotice(summary({ end_rally: rally({ culture_leader_names: ['Me', 'Ally'] }) }), { now: NOW }).html, 'your team is leading, go get them!');
  has(seasonNotice(summary({ end_rally: rally({ culture_leader_names: ['A', 'B'] }) }), { now: NOW }).html, 'A &amp; B are leading, go get them!');
  has(seasonNotice(summary({ end_rally: rally({ culture_leader_names: [] }) }), { now: NOW }).html, 'the season is ending!');
});

test('names are escaped', () => {
  const html = seasonNotice(summary({ end_rally: rally({ triggered_by_name: '<b>x</b>', culture_leader_names: ['<i>'] }) }), { now: NOW }).html;
  if (html.includes('<b>x') || html.includes('<i>')) throw new Error(html);
  has(html, '&lt;b&gt;x&lt;/b&gt;');
});

test('winner text: solo, team, and nobody', () => {
  const over = (names) => seasonNotice(summary({ end_rally: rally({ active: false, culture_leader_names: names }) }), { now: NOW }).html;
  has(over(['Solo']), '<strong>Solo</strong> has won the season — Congratulations!');
  has(over(['A', 'B']), '<strong>A &amp; B</strong> have won the season as a team');
  has(over([]), 'The season has ended.');
  has(over(['Solo']), 'data-open="season"');
});

test('reset text: before and after the wipe, with the countdown', () => {
  const start = iso(NOW + 3 * 3600_000 + 5000);
  const soon = seasonNotice(summary({ next_season_leadtime: iso(NOW - 1), next_season_start: start, next_season_title: 'Fire', game_frozen: false }), { now: NOW }).html;
  has(soon, 'New season starting soon — Season 5: Fire starts in 3:00:05');
  const wiped = seasonNotice(summary({ next_season_leadtime: iso(NOW - 1), next_season_start: start, game_frozen: true }), { now: NOW }).html;
  has(wiped, "Season 4 has ended — next season 'Season 5' starts in 3:00:05");
});

test('formatRallyTime picks one unit', () => {
  eq([3 * 86400, 2 * 86400 + 5, 5 * 3600, 2 * 3600, 3599, 300, 299, 40].map(formatRallyTime), ['3d', '2d', '5h', '2h', '59m', '5m', '299s', '40s']);
});

test('formatResetCountdown: days, then H:MM:SS, never negative text', () => {
  eq(formatResetCountdown(90_000), '1d');
  eq(formatResetCountdown(3 * 3600 + 5), '3:00:05');
  eq(formatResetCountdown(0), '0:00:00');
});

test('formatSeasonStart: Berlin time, empty for nothing', () => {
  eq(formatSeasonStart(''), '');
  eq(formatSeasonStart('2026-12-25T13:00:00'), 'Fri, 2:00 PM, CET');
  eq(formatSeasonStart('2026-07-24T12:00:00'), 'Fri, 2:00 PM, CEST');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
