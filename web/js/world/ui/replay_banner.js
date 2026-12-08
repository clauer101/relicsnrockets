/**
 * Replay banner — shown under the ribbon while a recorded battle plays back. It
 * says that the map is an old recording and whose map it is, and it holds the
 * playback controls (play/pause/restart, 0.5–4×), the clock, the wave and the
 * download progress. Values come from the replay events and the server (the
 * recorded time from the replay key); nothing is derived here.
 * CSS: ".replay-banner" in css/world.css.
 */

import { escHtml } from '../../lib/html.js';
import { formatBattleClock, replayWaveText } from '../../lib/battle_time.js';
import { fmtBytes, fmtSentAt } from '../../lib/format.js';

const SPEEDS = [0.5, 1, 2, 4];

/**
 * Feeds one battle message into the banner: whose map it is and the wave. Shared
 * by a replay (recorded events) and live spectating (socket messages).
 * @param {ReplayBanner} panel
 * @param {object} evt  battle message
 * @param {number|undefined} myUid  the viewer's uid (marks an own map)
 */
export function feedBannerFromBattleMessage(panel, evt, myUid) {
  if (evt.type === 'battle_setup' || evt.type === 'battle_status') {
    const army = evt.attacker_army_name || evt.attacker_name;
    panel.setNames({
      defender: evt.defender_name,
      attacker: army && evt.attacker_username ? `${army} (${evt.attacker_username})` : army,
      own: evt.defender_uid != null && evt.defender_uid === myUid,
    });
  }
  if (evt.type === 'battle_update' || (evt.type === 'battle_status' && 'wave_info' in evt)) panel.setWave(evt.wave_info);
}

export class ReplayBanner {
  /**
   * @param {HTMLElement} root  overlay root (the banner is positioned below the ribbon)
   * @param {{onToggle?:() => void, onSpeed?:(speed:number) => void, closeUrl:string, live?:boolean}} opts
   *   live: watching another empire's battle as it runs — no playback controls, no recording note
   */
  constructor(root, { onToggle, onSpeed, closeUrl, live = false }) {
    this.live = live;
    this.el = document.createElement('section');
    this.el.className = live ? 'replay-banner replay-banner--live' : 'replay-banner';
    this.el.setAttribute('role', 'status');
    this.el.innerHTML = `
      <div class="replay-banner__head">
        <strong class="replay-banner__title" data-f="title">${live ? 'Live' : 'Replay'}</strong>
        <span class="replay-banner__recorded" data-f="recorded"></span>
        <span class="replay-banner__attacker muted" data-f="attacker"></span>
        <a class="btn btn--danger replay-banner__exit" href="${escHtml(closeUrl)}" data-action="close">Exit</a>
        <button type="button" class="replay-banner__minimize" data-action="minimize" aria-expanded="true" aria-label="Minimize replay banner" title="Minimize">▲</button>
      </div>
      <div class="replay-banner__body">
      <div class="replay-banner__note">Recorded view, not the current state of this map.</div>
      <div class="replay-banner__controls">
        <button type="button" class="btn btn--primary" data-action="play" disabled>▶ Play</button>
        <select data-action="speed" aria-label="Playback speed">
          ${SPEEDS.map((s) => `<option value="${s}"${s === 1 ? ' selected' : ''}>${s}×</option>`).join('')}
        </select>
        <span class="replay-banner__clock" data-f="clock">00:00 / 00:00</span>
        <span class="replay-banner__wave" data-f="wave"></span>
        <span class="replay-banner__status muted" data-f="status">Loading…</span>
        <div class="replay-banner__progress" hidden>
          <div class="replay-banner__bar"><div data-f="bar"></div></div>
          <span class="muted" data-f="bytes"></span>
        </div>
      </div>
      </div>`;
    root.appendChild(this.el);
    this._play = this.el.querySelector('[data-action="play"]');
    if (!live) {
      this._play.addEventListener('click', onToggle);
      this.el.querySelector('[data-action="speed"]').addEventListener('change', (e) => onSpeed(Number(e.target.value) || 1));
    } else {
      this.setStatus('Watching live');
    }
    const minimize = this.el.querySelector('[data-action="minimize"]');
    minimize.addEventListener('click', () => {
      const minimized = this.el.classList.toggle('is-minimized');
      minimize.textContent = minimized ? '▼' : '▲';
      minimize.setAttribute('aria-expanded', String(!minimized));
      minimize.setAttribute('aria-label', minimized ? 'Expand replay banner' : 'Minimize replay banner');
      minimize.title = minimized ? 'Expand' : 'Minimize';
    });
  }

  _f(name) {
    return this.el.querySelector(`[data-f="${name}"]`);
  }

  /**
   * Whose map this is. `own` true: the viewer's own map (an old state of it);
   * false: another empire's map.
   * @param {{defender?: string, attacker?: string, own: boolean}} info
   */
  setNames({ defender, attacker, own }) {
    const kind = this.live ? 'Live' : 'Replay';
    const title = own ? `${kind} · Your map` : `${kind} · Map of ${defender || 'another empire'}`;
    this._f('title').textContent = title;
    if (attacker) this._f('attacker').textContent = attacker;
  }

  /** @param {Date|null} recordedAt  when the battle was recorded (UTC from the replay key) */
  setRecordedAt(recordedAt) {
    this._f('recorded').textContent = recordedAt ? `Recorded ${fmtSentAt(recordedAt.toISOString())}` : '';
  }

  setStatus(text) {
    this._f('status').textContent = text;
  }

  /** @param {number} totalMs  null when the total is unknown (live): only the elapsed time shows */
  setTime(elapsedMs, totalMs) {
    this._f('clock').textContent = totalMs == null
      ? formatBattleClock(elapsedMs)
      : `${formatBattleClock(elapsedMs)} / ${formatBattleClock(totalMs)}`;
  }

  setWave(waveInfo) {
    this._f('wave').textContent = replayWaveText(waveInfo);
  }

  /** Download progress; `total` 0 = unknown size; null hides the bar. */
  setProgress(received, total) {
    const wrap = this.el.querySelector('.replay-banner__progress');
    wrap.hidden = received == null;
    if (received == null) return;
    this._f('bar').style.width = total ? `${Math.min(100, Math.round((received / total) * 100))}%` : '100%';
    this._f('bytes').textContent = total ? `${fmtBytes(received)} / ${fmtBytes(total)}` : fmtBytes(received);
  }

  /** @param {'play'|'pause'|'restart'|null} action  label of the main button; null disables it */
  setButton(action) {
    this._play.disabled = !action;
    this._play.textContent = { play: '▶ Play', pause: '⏸ Pause', restart: '↻ Replay' }[action] || '▶ Play';
  }
}
