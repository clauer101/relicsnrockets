/**
 * Splits large triangles so a surface can follow the height field. Only the
 * horizontal length of an edge counts (walls stay as they are). An edge is
 * halved by the same rule in every triangle that has it, so no cracks open.
 * Pure module: vertices are flat arrays with x, y, z first.
 */

/** Coarse on purpose: a grass tile gets hardly more triangles, the gap to the true curve stays near 0.06 hex radii. */
export const MAX_EDGE = 1.0;

/**
 * @param {number[][]} triangle  three vertices [x, y, z, ...other attributes]
 * @param {number[][][]} out     receives the triangles
 */
export function refineTriangle(triangle, out, maxEdge = MAX_EDGE) {
  let longest = -1;
  let length = maxEdge;
  for (let i = 0; i < 3; i++) {
    const a = triangle[i];
    const b = triangle[(i + 1) % 3];
    const d = Math.hypot(a[0] - b[0], a[2] - b[2]);
    if (d > length) {
      length = d;
      longest = i;
    }
  }
  if (longest < 0) {
    out.push(triangle);
    return out;
  }
  const a = triangle[longest];
  const b = triangle[(longest + 1) % 3];
  const c = triangle[(longest + 2) % 3];
  const mid = a.map((v, i) => (v + b[i]) / 2);
  refineTriangle([a, mid, c], out, maxEdge);
  refineTriangle([mid, b, c], out, maxEdge);
  return out;
}

/**
 * Merge identical vertices, so the graphics card transforms each only once.
 * @param {number[][]} vertices  three per triangle
 * @returns {{vertices:number[][], index:number[]}}
 */
export function weld(vertices) {
  const seen = new Map();
  const unique = [];
  const index = vertices.map((v) => {
    const id = v.join();
    let i = seen.get(id);
    if (i === undefined) {
      i = unique.push(v) - 1;
      seen.set(id, i);
    }
    return i;
  });
  return { vertices: unique, index };
}
