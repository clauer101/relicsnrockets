/**
 * Replay playback clock, shared by the classic replay view (views/replay.js)
 * and the 3D world (world/controllers/replay.js).
 *
 * Replay events carry `t` (ms since battle start) and are sorted by it. The
 * clock maps wall time (`now`, e.g. performance.now()) to replay time with
 * play/pause, a speed factor (0.5–4×) and rewind; `due(now)` hands out the
 * events whose time has come, each exactly once.
 */

export class ReplayClock {
  /** @param {{t:number}[]} events  sorted by t */
  constructor(events = []) {
    this.events = events;
    this.index = 0;
    this.speed = 1;
    this.playing = false;
    this._pausedAt = 0;
    this._startedAt = 0;
  }

  /** Replay length in ms (time of the last event). */
  get totalMs() {
    return this.events.length ? this.events[this.events.length - 1].t || 0 : 0;
  }

  /** All events were handed out. */
  get finished() {
    return this.index >= this.events.length;
  }

  /** Replay time in ms at wall time `now`. */
  elapsed(now) {
    return this.playing ? (now - this._startedAt) * this.speed : this._pausedAt;
  }

  play(now) {
    this._startedAt = now - this._pausedAt / this.speed;
    this.playing = true;
  }

  pause(now) {
    this._pausedAt = this.elapsed(now);
    this.playing = false;
  }

  /** Change the speed without a jump in replay time. */
  setSpeed(speed, now) {
    const current = this.elapsed(now);
    this.speed = speed;
    if (this.playing) this._startedAt = now - current / speed;
  }

  /** Back to the start, paused; the setup events (t <= 0) are due again. */
  rewind() {
    this.index = 0;
    this._pausedAt = 0;
    this.playing = false;
  }

  /** Events with `t` up to the replay time at `now`, in order; advances past them. */
  due(now) {
    const limit = this.elapsed(now);
    const out = [];
    while (this.index < this.events.length && this.events[this.index].t <= limit) {
      out.push(this.events[this.index++]);
    }
    return out;
  }
}
