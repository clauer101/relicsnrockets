/**
 * Dev-only stress test for the performance budgets (tasks/3D_MAP_MIGRATION.md
 * §5.10): N synthetic critters walk the current path in a loop. They are fed
 * as battle_update messages through the battle controller, exactly like live
 * or replayed battles.
 *
 * Usage (dev console / Playwright): window.__world.stress(100) — all critter
 * types in turn; stress(100, ['WARRIOR', 'SLAVE']) — only these; stress(0) stops.
 */

const TICK_MS = 250;      // server-like update rate
const SPEED = 1.2;        // hexes per second

/**
 * @param {object} app  result of startWorld()
 * @param {Object<string, object>} catalog  items catalog (critter iids with a model)
 * @returns {(count:number, iids?:string[]) => void}
 */
export function createStress(app, catalog) {
  const allIids = Object.entries(catalog)
    .filter(([, item]) => item.item_type === 'critter' && item.model)
    .map(([iid]) => iid);
  let timer = null;
  let started = 0;
  let run = 0; // fresh critter ids per run, so a new mix never reuses the previous models

  let cids = [];

  return (count, iids = allIids) => {
    clearInterval(timer);
    // battle_update carries changes only: critters leave by removed_critters
    app.battleCtl.handleMessage({ type: 'battle_update', removed_critters: cids.map((cid) => ({ cid })) });
    cids = [];
    timer = null;
    const pathLength = app.state.path.length - 1;
    if (!count || pathLength < 1) {
      return;
    }
    started = performance.now();
    const base = 900000 + (++run % 50) * 1000;
    const critter = (i, now) => ({
      cid: base + i,
      health: 10,
      path_progress: ((now - started) / 1000 * SPEED / pathLength + i / count) % 1,
    });
    cids = Array.from({ length: count }, (_, i) => base + i);
    const now = performance.now();
    app.battleCtl.handleMessage({
      type: 'battle_update',
      elapsed_ms: 0,
      new_critters: Array.from({ length: count }, (_, i) => ({
        ...critter(i, now), iid: iids[i % iids.length], max_health: 10, speed: SPEED, path_length: pathLength,
      })),
    });
    timer = setInterval(() => {
      const t = performance.now();
      app.battleCtl.handleMessage({ type: 'battle_update', elapsed_ms: t - started, critters: Array.from({ length: count }, (_, i) => critter(i, t)) });
    }, TICK_MS);
  };
}
