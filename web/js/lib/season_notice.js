/**
 * Season-end notice: which of the three season banners applies and what it says.
 * Pure — no DOM, no timers. The caller re-renders every second with a fresh `now`.
 *
 *   rally  the end criterion was built; the season ends when the rally runs out
 *   over   the rally ended, the winner stands, the next season is still far
 *   reset  the lead time before the next season has begun (everything is wiped)
 *
 * All values (leaders, times, titles) come from the summary; nothing is derived here
 * except the countdown, which counts down from the moment the summary arrived.
 */

import { escHtml } from './html.js';
import { utcMs } from './game_state.js';

const DAY = 86400;
const HOUR = 3600;

/** Whole-unit remaining time of the rally: "3d", "5h", "12m", "40s". */
export function formatRallyTime(secs) {
  if (secs >= 2 * DAY) return `${Math.floor(secs / DAY)}d`;
  if (secs >= 2 * HOUR) return `${Math.floor(secs / HOUR)}h`;
  if (secs >= 5 * 60) return `${Math.floor(secs / 60)}m`;
  return `${Math.floor(secs)}s`;
}

/** Countdown to the next season: "2d" from one day up, "H:MM:SS" below. */
export function formatResetCountdown(secs) {
  if (secs >= DAY) return `${Math.floor(secs / DAY)}d`;
  const h = Math.floor(secs / HOUR);
  const m = Math.floor((secs % HOUR) / 60);
  const s = Math.floor(secs % 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** "Fri, 2:00 PM, CET" — the season start in Berlin time, or '' when unknown. */
export function formatSeasonStart(iso) {
  if (!iso) return '';
  try {
    const date = new Date(utcMs(iso));
    if (Number.isNaN(date.getTime())) return '';
    const tz = { timeZone: 'Europe/Berlin' };
    const weekday = new Intl.DateTimeFormat('en-US', { ...tz, weekday: 'short' }).format(date);
    const parts = new Intl.DateTimeFormat('en-US', {
      ...tz, hour: 'numeric', minute: '2-digit', hourCycle: 'h12',
    }).formatToParts(date);
    const part = (type) => parts.find((p) => p.type === type)?.value;
    const zone = new Intl.DateTimeFormat('en-GB', { ...tz, timeZoneName: 'short' })
      .formatToParts(date).find((p) => p.type === 'timeZoneName')?.value;
    if (!weekday || !part('hour') || !part('minute') || !part('dayPeriod') || !zone) return '';
    return `${weekday}, ${part('hour')}:${part('minute')} ${part('dayPeriod')}, ${zone}`;
  } catch {
    return '';
  }
}

/**
 * Which banner applies right now.
 * @param {object} summary  /api/empire/summary
 * @param {number} [now]
 * @returns {'rally'|'over'|'reset'|null}
 */
export function seasonPhase(summary, now = Date.now()) {
  if (!summary) return null;
  if (summary.next_season_leadtime && now >= utcMs(summary.next_season_leadtime)) return 'reset';
  const rally = summary.end_rally;
  if (!rally) return null;
  if (rally.active) return summary.game_frozen ? null : 'rally';
  return rally.activated_at ? 'over' : null;
}

function leaderLabel(names, leaders, selfName) {
  if (!names.length) return 'the season is ending!';
  const asTeam = leaders.length > 1;
  if (leaders.includes(selfName)) return asTeam ? 'your team is leading, go get them!' : 'You are leading, go get them!';
  return `${names.join(' &amp; ')} ${asTeam ? 'are' : 'is'} leading, go get them!`;
}

function rallyHtml(summary, remainingSecs) {
  const rally = summary.end_rally;
  const selfName = summary.name || '';
  const builderName = rally.triggered_by_name || '?';
  const criterion = rally.end_criterion_name || rally.end_criterion || 'the wonder';
  const leaders = rally.culture_leader_names || [];
  const builder = rally.triggered_by_uid != null && builderName !== selfName
    ? `<button type="button" class="season-notice__link" data-attack-uid="${escHtml(rally.triggered_by_uid)}" data-attack-name="${escHtml(builderName)}">${escHtml(builderName)}</button>`
    : `<strong>${escHtml(builderName)}</strong>`;
  const label = leaderLabel(leaders.map(escHtml), leaders, selfName);
  return `⚔ ${builder} has built ${escHtml(criterion)} — ${label} (season ends in ${formatRallyTime(remainingSecs)})`;
}

function overHtml(summary) {
  const winners = summary.end_rally.culture_leader_names || [];
  const results = '<button type="button" class="season-notice__link" data-open="season">(view results)</button>';
  if (!winners.length) return `🏆 The season has ended. ${results}`;
  const asTeam = winners.length > 1;
  return `🏆 <strong>${winners.map(escHtml).join(' &amp; ')}</strong> ${asTeam ? 'have' : 'has'} won the season${asTeam ? ' as a team' : ''} — Congratulations! ${results}`;
}

function resetHtml(summary, now) {
  const nextNum = (summary.season_number ?? 0) + 1;
  const nextTitle = summary.next_season_title || '';
  const base = summary.game_frozen
    ? `🌅 Season ${summary.season_number ?? ''} has ended — next season '${nextTitle || `Season ${nextNum}`}'`
    : `🌅 New season starting soon — Season ${nextNum}${nextTitle ? `: ${nextTitle}` : ''}`;
  const secsLeft = Math.max(0, (utcMs(summary.next_season_start) - now) / 1000);
  const label = formatSeasonStart(summary.next_season_start);
  return `${escHtml(base)} starts in ${formatResetCountdown(secsLeft)}${label ? ` (${escHtml(label)})` : ''}`;
}

/**
 * The notice to show, or null.
 * @param {object} summary  /api/empire/summary
 * @param {{now?:number, receivedAt?:number}} [opts]  `receivedAt`: when the summary arrived (ms)
 * @returns {{phase:'rally'|'over'|'reset', html:string}|null}
 */
export function seasonNotice(summary, { now = Date.now(), receivedAt = now } = {}) {
  const phase = seasonPhase(summary, now);
  if (!phase) return null;
  if (phase === 'rally') {
    const left = Math.max(0, (summary.end_rally.seconds_remaining || 0) - (now - receivedAt) / 1000);
    return { phase, html: rallyHtml(summary, left) };
  }
  return { phase, html: phase === 'over' ? overHtml(summary) : resetHtml(summary, now) };
}
