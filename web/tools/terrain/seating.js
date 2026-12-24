/**
 * How a rigid building model is placed on the height field (terrain tool only):
 * tilted with the slope, or level on top of a plinth that fills the gap.
 * Points are [x, z] pairs.
 */

/** Convex hull (monotone chain), counterclockwise in the x/z plane. */
export function convexHull(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) return sorted;
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => {
    const out = [];
    for (const p of list) {
      while (out.length > 1 && turn(out[out.length - 2], out[out.length - 1], p) <= 1e-9) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/** Height and slope of the plane under a footprint of half-width `reach` around (x, z). */
export function tiltSeat(heightAt, x, z, reach) {
  const east = heightAt(x + reach, z);
  const west = heightAt(x - reach, z);
  const south = heightAt(x, z + reach);
  const north = heightAt(x, z - reach);
  return {
    height: (east + west + south + north) / 4,
    slopeX: (east - west) / (2 * reach),
    slopeZ: (south - north) / (2 * reach),
  };
}

/** Highest and lowest ground under a footprint given by its outline in world coordinates. */
export function levelSeat(heightAt, outline) {
  const heights = footprintSamples(outline).map(([x, z]) => heightAt(x, z));
  return { top: Math.max(...heights), bottom: Math.min(...heights) };
}

/** Points covering a footprint: center, outline, and rings between them, at most `gap` apart. */
export function footprintSamples(outline, gap = 0.35) {
  const center = [0, 1].map((k) => outline.reduce((sum, p) => sum + p[k], 0) / outline.length);
  const rim = outline.flatMap((p, i) => {
    const next = outline[(i + 1) % outline.length];
    const parts = Math.max(2, Math.ceil(Math.hypot(next[0] - p[0], next[1] - p[1]) / gap));
    return Array.from({ length: parts }, (_, n) => [0, 1].map((k) => p[k] + ((next[k] - p[k]) * n) / parts));
  });
  const reach = Math.max(...outline.map((p) => Math.hypot(p[0] - center[0], p[1] - center[1])));
  const rings = Math.max(3, Math.ceil(reach / gap));
  return [center, ...Array.from({ length: rings }, (_, n) => (n + 1) / rings)
    .flatMap((f) => rim.map((p) => [0, 1].map((k) => center[k] + (p[k] - center[k]) * f)))];
}

/**
 * Lift of a tilted floor so the ground nowhere pokes through it, and the widest
 * gap left below it. `points` are [x, floorY, z]: world position and the height
 * of the floor there before lifting.
 */
export function restOnGround(heightAt, points) {
  const gaps = points.map(([x, y, z]) => heightAt(x, z) - y);
  const lift = Math.max(...gaps);
  return { lift, depth: lift - Math.min(...gaps) };
}
