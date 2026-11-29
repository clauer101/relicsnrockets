/**
 * Replay panel (F25): opponents, status, time, next wave, download progress
 * and the playback controls (play/pause/restart, 0.5–4×) — a card in the HUD
 * overview column like the battle status widget, whose styles it shares.
 */

import { escHtml } from '../../lib/html.js';
import { formatBattleClock, replayWaveText } from '../../lib/battle_time.js';
import { fmtBytes } from '../../lib/format.js';

const SPEEDS = [0.5, 1, 2, 4];

export class ReplayPanel {
  /**
   * @param {HTMLElement} root
   * @param {{onToggle:() => void, onSpeed:(speed:number) => void, closeUrl:string}} opts
   */
  constructor(root, { onToggle, onSpeed, closeUrl }) {
    this.el = document.createElement('section');
    this.el.className = 'hud-card battle-status replay-panel';
    this.el.innerHTML = `
      <h2 class="hud-card__title battle-status__phase">Replay</h2>
      <div class="battle-status__row"><span class="muted">Defender</span> <span data-f="defender">–</span></div>
      <div class="battle-status__row"><span class="muted">Attacker</span> <span data-f="attacker">–</span></div>
      <div class="battle-status__row"><span class="muted">Status</span> <span data-f="status">Loading…</span></div>
      <div class="battle-status__row"><span class="muted">Time</span> <span data-f="clock">00:00 / 00:00</span></div>
      <div class="battle-status__wave" data-f="wave"></div>
      <div class="replay-panel__progress" hidden>
        <div class="replay-panel__bar"><div data-f="bar"></div></div>
        <span class="muted" data-f="bytes"></span>
      </div>
      <div class="replay-panel__controls">
        <button type="button" class="btn btn--primary" data-action="play" disabled>▶ Play</button>
        <select data-action="speed" aria-label="Playback speed">
          ${SPEEDS.map((s) => `<option value="${s}"${s === 1 ? ' selected' : ''}>${s}×</option>`).join('')}
        </select>
      </div>
      <a class="btn btn--block" href="${escHtml(closeUrl)}" data-action="close">✕ Close replay</a>`;
    root.appendChild(this.el);
    this._play = this.el.querySelector('[data-action="play"]');
    this._play.addEventListener('click', onToggle);
    this.el.querySelector('[data-action="speed"]').addEventListener('change', (e) => onSpeed(Number(e.target.value) || 1));
  }

  _f(name) {
    return this.el.querySelector(`[data-f="${name}"]`);
  }

  setNames({ defender, attacker }) {
    if (defender) this._f('defender').textContent = defender;
    if (attacker) this._f('attacker').textContent = attacker;
  }

  setStatus(text) {
    this._f('status').textContent = text;
  }

  setTime(elapsedMs, totalMs) {
    this._f('clock').textContent = `${formatBattleClock(elapsedMs)} / ${formatBattleClock(totalMs)}`;
  }

  setWave(waveInfo) {
    this._f('wave').textContent = replayWaveText(waveInfo);
  }

  /** Download progress; `total` 0 = unknown size; null hides the bar. */
  setProgress(received, total) {
    const wrap = this.el.querySelector('.replay-panel__progress');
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
