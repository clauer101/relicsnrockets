/**
 * Camera rail along the critter path: a smooth line for a camera that travels ahead of a critter and looks back at
 * it, beside the lane (so nobody walks through the camera) and clear of towers and buildings.
 * Pure geometry in world units, so tools can search good stretches without a browser.
 */

const SIDES = Array.from({ length: 19 }, (_, i) => (i - 9) / 10); // offsets from the lane, -0.9 .. 0.9
const STEP = 0.2; // path steps between two rail points

/** Distance of p from the line a-b. */
const off = (p, a, b) => {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
  const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(a[0] + dx * k - p[0], a[1] + dz * k - p[1]);
};
const over = (limit, d) => Math.max(0, limit - d) ** 2;

/**
 * @param {number[][]} lane  [x, z] of every path step
 * @param {number[][]} blocks  [x, z] of every tile with a tower or a building
 * @param {{ahead?:number}} [o]  how far the camera is ahead of the critter (path steps)
 * @returns {{at:(u:number)=>number[], target:(u:number)=>number[], room:(u:number)=>number}}
 *   for the critter's path step u: camera [x, z], smoothed point on the lane to look at, and the free space:
 *   the smallest distance of the camera and of its line of sight from the middle of a blocked tile
 */
export function rail(lane, blocks, { ahead = 1.6 } = {}) {
  const last = lane.length - 1;
  const on = (u) => {
    const c = Math.max(0, Math.min(last - 1e-6, u));
    const i = Math.floor(c);
    return [0, 1].map((k) => lane[i][k] + (lane[i + 1][k] - lane[i][k]) * (c - i));
  };
  const soft = (u, r = 1) => {
    const pts = [-1, -0.66, -0.33, 0, 0.33, 0.66, 1].map((d) => on(u + d * r));
    return [0, 1].map((k) => pts.reduce((s, p) => s + p[k], 0) / pts.length);
  };
  const n = Math.floor(last / STEP);
  const spots = Array.from({ length: n + 1 }, (_, i) => {
    const u = i * STEP + ahead;
    const [c, a, b, look] = [soft(u), soft(u - 0.3), soft(u + 0.3), soft(i * STEP, 0.7)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const near = blocks.filter((q) => Math.hypot(q[0] - c[0], q[1] - c[1]) < 5);
    const walked = lane.slice(1).map((p, k) => [lane[k], p]).filter(([p]) => Math.hypot(p[0] - c[0], p[1] - c[1]) < 4);
    return SIDES.map((s) => {
      const cam = [c[0] - ((b[1] - a[1]) / l) * s, c[1] + ((b[0] - a[0]) / l) * s];
      const cost = near.reduce((sum, q) => sum + 60 * over(1.05, Math.hypot(q[0] - cam[0], q[1] - cam[1])) + 25 * over(0.8, off(q, cam, look)), 0)
        + 14 * over(0.62, Math.min(...walked.map(([p, q]) => off(cam, p, q)))) + 4 * over(2.2, Math.hypot(cam[0] - look[0], cam[1] - look[1]));
      return { cam, cost };
    });
  });
  // the cheapest line through all points that does not swerve
  const sum = [spots[0].map((s) => s.cost)];
  const from = [[]];
  for (let i = 1; i <= n; i++) {
    from.push([]);
    sum.push(spots[i].map(({ cost }, s) => {
      let best = Infinity;
      SIDES.forEach((side, p) => {
        const c = sum[i - 1][p] + 12 * (SIDES[s] - side) ** 2;
        if (c < best) { best = c; from[i][s] = p; }
      });
      return best + cost;
    }));
  }
  const line = [];
  for (let i = n, s = sum[n].indexOf(Math.min(...sum[n])); i >= 0; i--) { line[i] = spots[i][s].cam; s = from[i][s]; }
  const smooth = line.map((_, i) => [0, 1].map((k) => {
    const w = line.slice(Math.max(0, i - 2), i + 3);
    return w.reduce((t, p) => t + p[k], 0) / w.length;
  }));
  const at = (u) => {
    const c = Math.max(0, Math.min(n - 1e-6, u / STEP));
    const i = Math.floor(c);
    return [0, 1].map((k) => smooth[i][k] + (smooth[i + 1][k] - smooth[i][k]) * (c - i));
  };
  const target = (u) => soft(u, 0.7);
  const room = (u) => {
    const [cam, look] = [at(u), target(u)];
    return Math.min(...blocks.map((q) => Math.min(Math.hypot(q[0] - cam[0], q[1] - cam[1]) - 0.2, off(q, cam, look))));
  };
  return { at, target, room };
}
