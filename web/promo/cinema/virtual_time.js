/**
 * Virtual time for frame-exact recordings (injected before any page script).
 *
 * Replaces performance.now, Date.now / new Date(), requestAnimationFrame,
 * setTimeout/setInterval and Math.random (seeded). In real mode the clocks follow
 * wall time, so the app boots and loads models normally. `__vt.setManual()`
 * freezes the clock; from then on time only moves through `__vt.advance(ms)`,
 * and animation frames run only through `__vt.frame()`. CSS animations are
 * paused and stepped along with it.
 *
 * Playwright's own scripts run in an isolated world and keep the real clocks.
 */
(() => {
  if (window.__vt) return;

  const real = {
    now: performance.now.bind(performance),
    dateNow: Date.now.bind(Date),
    raf: window.requestAnimationFrame.bind(window),
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    setInterval: window.setInterval.bind(window),
  };
  const RealDate = Date;
  const dateOrigin = real.dateNow() - real.now();

  let manual = false;
  let vnow = 0;
  let nextId = 1;
  /** @type {Map<number, {due:number, fn:Function, args:any[], interval:number, seq:number}>} */
  const timers = new Map();
  /** @type {Map<number, Function>} */
  let rafs = new Map();

  const now = () => (manual ? vnow : real.now());

  // ── Seeded random (mulberry32): critter walk phases, flame offsets ──
  let seed = 0x5eed1234;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // ── Clocks ──
  performance.now = now;
  const dateNow = () => Math.floor(dateOrigin + now());
  class VirtualDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(dateNow());
      else super(...args);
    }

    static now() {
      return dateNow();
    }
  }
  window.Date = VirtualDate;

  // ── Timers ──
  function addTimer(fn, delay, args, repeat) {
    if (typeof fn !== 'function') return repeat ? real.setInterval(fn, delay) : real.setTimeout(fn, delay);
    const id = nextId++;
    const ms = Math.max(0, Number(delay) || 0);
    timers.set(id, { due: now() + ms, fn, args, interval: repeat ? Math.max(1, ms) : 0, seq: id });
    return id;
  }
  window.setTimeout = (fn, delay, ...args) => addTimer(fn, delay, args, false);
  window.setInterval = (fn, delay, ...args) => addTimer(fn, delay, args, true);
  window.clearTimeout = (id) => { timers.delete(id); };
  window.clearInterval = window.clearTimeout;

  /** The earliest timer due at or before `limit` (ties: creation order). */
  function nextDue(limit) {
    let best = null;
    for (const t of timers.values()) {
      if (t.due <= limit && (!best || t.due < best.due || (t.due === best.due && t.seq < best.seq))) best = t;
    }
    return best;
  }

  function fire(t) {
    for (const [id, x] of timers) {
      if (x === t) {
        if (t.interval) {
          t.due += t.interval;
          t.seq = nextId++;
        } else {
          timers.delete(id);
        }
        break;
      }
    }
    try {
      t.fn(...t.args);
    } catch (err) {
      console.error('[vt] timer error', err);
    }
  }

  function runRafs(ts) {
    const list = rafs;
    rafs = new Map();
    for (const cb of list.values()) {
      try {
        cb(ts);
      } catch (err) {
        console.error('[vt] frame error', err);
      }
    }
  }

  window.requestAnimationFrame = (cb) => {
    const id = nextId++;
    rafs.set(id, cb);
    return id;
  };
  window.cancelAnimationFrame = (id) => { rafs.delete(id); };

  // Real mode: wall-clock pumps drive the virtual timers and frames.
  real.setInterval(() => {
    if (manual) return;
    for (let t = nextDue(real.now()), guard = 0; t && guard < 1000; t = nextDue(real.now()), guard++) fire(t);
  }, 4);
  const realFrame = (ts) => {
    if (!manual) runRafs(ts);
    real.raf(realFrame);
  };
  real.raf(realFrame);

  const flushMicrotasks = async () => {
    for (let i = 0; i < 8; i++) await null;
  };

  /** CSS animations: pause them once, then move them with the virtual clock. */
  function stepAnimations(ms) {
    if (!document.getAnimations) return;
    for (const a of document.getAnimations()) {
      if (!a.__vt) {
        a.__vt = true;
        a.pause();
      }
      a.currentTime = (a.currentTime ?? 0) + ms;
    }
  }

  window.__vt = {
    real,
    now,
    get manual() {
      return manual;
    },
    /** Freeze the clock at the current wall time; time moves only through advance(). */
    setManual() {
      if (manual) return;
      vnow = real.now();
      manual = true;
      stepAnimations(0);
    },
    /** Move the clock by `ms`, firing due timers in order (microtasks flushed after each). */
    async advance(ms) {
      if (!manual) throw new Error('advance() needs manual mode');
      const target = vnow + ms;
      for (let t = nextDue(target), guard = 0; t && guard < 10000; t = nextDue(target), guard++) {
        vnow = Math.max(vnow, t.due);
        fire(t);
        await flushMicrotasks();
      }
      vnow = target;
      stepAnimations(ms);
      await flushMicrotasks();
    },
    /** Let pending promise callbacks run (models that finished loading, async scene changes). */
    flush: flushMicrotasks,
    /** Run one animation frame (three.js renders inside it). */
    async frame() {
      runRafs(vnow);
      await flushMicrotasks();
    },
    /** Resolve after the compositor showed the latest canvas (two real frames). */
    presented() {
      return new Promise((resolve) => real.raf(() => real.raf(resolve)));
    },
  };
})();
