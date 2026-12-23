"""Photo booth world exporter.

Builds the medieval town scene (castle on a hill, walled town, towers, fields, trees) as *data* for the web page:

  data/terrain.bin   height grid (float32) + vertex colours (sRGB bytes)
  data/world.json    water plane + a list of model placements (buildings, walls, towers, nature props)

The page loads the real game models from /assets/3d_high and the nature props from assets/nature/, so no meshes
are exported here. Run it with Blender (only its bundled `mathutils` noise is used, no rendering):

    "C:/Program Files/Blender Foundation/Blender 5.2/blender.exe" -b -P web/photobooth/pipeline/export_world.py

Coordinates are Blender-style here (Z up, models look along -Y); the page converts them to three.js (x, y, -z).
"""
import json
import math
import random
import struct
from pathlib import Path

from mathutils import noise, Vector

OUT = Path(__file__).resolve().parent.parent / "data"


# ---------------------------------------------------------------------------------------------------------------------
# small helpers
# ---------------------------------------------------------------------------------------------------------------------
def rad(a):
    return math.radians(a)


def fbm(x, y, octaves=4, freq=1.0, seed=0):
    """Fractal Perlin noise, roughly -1..1."""
    a, f, s = 1.0, freq, 0.0
    for _ in range(octaves):
        s += a * noise.noise(Vector((x * f + seed * 31.7, y * f - seed * 17.3, seed * 5.1)))
        a *= 0.5
        f *= 2.0
    return s / 1.75


def smooth(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def mix(c1, c2, t):
    t = max(0.0, min(1.0, t))
    return tuple(a + (b - a) * t for a, b in zip(c1, c2))


def hexcol(h):
    """'#rrggbb' (sRGB) -> linear RGB tuple."""
    h = h.lstrip("#")
    v = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in v)


def to_srgb_byte(c):
    c = max(0.0, min(1.0, c))
    v = c * 12.92 if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055
    return int(round(v * 255))


def face(dx, dy):
    """Z rotation (deg) so that a model looking along -Y looks along (dx, dy)."""
    return math.degrees(math.atan2(dy, dx)) + 90


def dist_poly(x, y, pts):
    best = 1e9
    for (ax, ay), (bx, by) in zip(pts, pts[1:]):
        vx, vy = bx - ax, by - ay
        t = max(0, min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy)))
        best = min(best, math.hypot(x - (ax + t * vx), y - (ay + t * vy)))
    return best


def smooth_poly(pts, n=8):
    """Catmull-Rom spline through pts, n points per segment."""
    out = []
    P = [pts[0]] + list(pts) + [pts[-1]]
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for k in range(n):
            t = k / n
            out.append(tuple(0.5 * ((2 * p1[j]) + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t * t
                                     + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t ** 3) for j in (0, 1)))
    out.append(pts[-1])
    return out


# ---------------------------------------------------------------------------------------------------------------------
# recorder: collects terrain and placements instead of building a Blender scene
# ---------------------------------------------------------------------------------------------------------------------
class World:
    def __init__(self):
        self.placements = []
        self.height = lambda x, y: 0.0
        self.terrain_meta = None
        self.water_meta = None

    def terrain(self, size, height_fn, color_fn, n):
        """Square grid of n x n cells over +-size/2; writes data/terrain.bin."""
        self.height = height_fn
        step = size / n
        heights, colors = [], bytearray()
        e = 0.6
        for j in range(n + 1):
            y = -size / 2 + j * step
            for i in range(n + 1):
                x = -size / 2 + i * step
                h = height_fn(x, y)
                dx = (height_fn(x + e, y) - height_fn(x - e, y)) / (2 * e)
                dy = (height_fn(x, y + e) - height_fn(x, y - e)) / (2 * e)
                c = color_fn(x, y, h, math.hypot(dx, dy))
                heights.append(h)
                colors += bytes(to_srgb_byte(v) for v in c)
        OUT.mkdir(parents=True, exist_ok=True)
        with open(OUT / "terrain.bin", "wb") as f:
            f.write(struct.pack("<4sIIf", b"RNRT", 1, n, size))      # magic, version, cells per side, world size
            f.write(struct.pack(f"<{len(heights)}f", *heights))
            f.write(bytes(colors))
        self.terrain_meta = {"size": size, "n": n}

    def water(self, z, size, color):
        self.water_meta = {"z": z, "size": size, "color": color}

    def place(self, model, x, y, rot=0.0, scale=1.0, lift=0.0):
        """model = '<folder>/<name>' (buildings, towers, bases, nature). Scale may be one number or an (x, y, z) tuple."""
        sx, sy, sz = (scale, scale, scale) if not isinstance(scale, tuple) else scale
        self.placements.append([model, round(x, 2), round(y, 2), round(rot, 2), round(sx, 4), round(sy, 4), round(sz, 4), round(lift, 2)])

    def scatter(self, models, count, area, seed=0, scale=(0.9, 1.2), avoid=(), min_dist=0.0, ok=None, lane=None):
        """area = (cx, cy, r_in, r_out) ring; avoid = [(x, y, r)]; ok(x, y, h) -> bool; lane = ((x0, y0), (x1, y1), r) kept free."""
        rng = random.Random(seed)
        placed, tries = [], 0
        while len(placed) < count and tries < count * 60:
            tries += 1
            cx, cy, r0, r1 = area
            r = math.sqrt(rng.uniform(r0 * r0, r1 * r1))
            a = rng.uniform(0, math.tau)
            x, y = cx + r * math.cos(a), cy + r * math.sin(a)
            if any(math.hypot(x - ax, y - ay) < ar for ax, ay, ar in avoid):
                continue
            if lane:
                (lx0, ly0), (lx1, ly1), lr = lane
                vx, vy = lx1 - lx0, ly1 - ly0
                t = max(0, min(1, ((x - lx0) * vx + (y - ly0) * vy) / (vx * vx + vy * vy)))
                if math.hypot(x - lx0 - t * vx, y - ly0 - t * vy) < lr:
                    continue
            h = self.height(x, y)
            if ok and not ok(x, y, h):
                continue
            if min_dist and any(math.hypot(x - px, y - py) < min_dist for px, py in placed):
                continue
            placed.append((x, y))
            self.place(rng.choice(models), x, y, rot=rng.uniform(0, 360), scale=rng.uniform(*scale))
        return placed


# ---------------------------------------------------------------------------------------------------------------------
# the scene
# ---------------------------------------------------------------------------------------------------------------------
GRASS = (hexcol("#5f9a2e"), hexcol("#8cb83c"), hexcol("#3f7a2a"))
TREES = [f"nature/CommonTree_{i}" for i in range(1, 6)]
PINES = [f"nature/Pine_{i}" for i in range(1, 6)]
BUSH = ["nature/Bush_Common", "nature/Bush_Common_Flowers"]
FLOWERS = ["nature/Flower_3_Group", "nature/Flower_4_Group", "nature/Clover_1", "nature/Grass_Common_Tall", "nature/Grass_Wispy_Tall"]

GROUP_CENTER_Y = -86.0        # where the default group photo stands; keep this area (and the view corridor to the town) free


def build(W):
    CX, CY, A, Bm = 0, 12, 64, 48            # town wall ellipse
    road = smooth_poly([(-6, -110), (4, -80), (-2, -55), (0, -30), (2, 0), (0, 25), (0, 48)])

    ring = [(CX + 0.86 * A * math.cos(rad(a)), CY + 0.86 * Bm * math.sin(rad(a))) for a in range(0, 361, 6)]
    lanes = [road, ring,
             smooth_poly([(-52, 14), (-26, 10), (0, 14), (26, 10), (52, 14)]),
             smooth_poly([(-28, -22), (-27, -2), (-26, 12), (-28, 30)]),
             smooth_poly([(28, -22), (27, -2), (26, 12), (28, 30)]),
             smooth_poly([(-27, 30), (-14, 36), (0, 40), (14, 36), (27, 30)])]

    def H(x, y):
        r = math.hypot(x, y)
        inside = smooth(1.1, 0.8, math.hypot((x - CX) / A, (y - CY) / Bm))
        base = 2.5 * fbm(x * .015, y * .015, 4, 1, 77) * (1 - inside)
        town = (0.09 * (y + 60) + 1.0) * inside
        castle = 14 * math.exp(-((x / 34) ** 2 + ((y - 62) / 26) ** 2))
        h = base + town + castle
        h += 150 * smooth(330, 560, r) * (0.55 + 0.45 * fbm(x * .006, y * .006, 3, 1, 4))
        lake = math.hypot(x + 170, y + 90)
        h -= 7 * math.exp(-(lake / 70) ** 2)
        river = abs(x - 105 - 30 * math.sin(y * 0.02))
        h -= 4.5 * (1 - smooth(5, 14, river))
        return h

    def col(x, y, h, s):
        g = mix(GRASS[2], GRASS[1], 0.5 + 0.9 * fbm(x * .04, y * .04, 3, 1, 3))
        g = mix(g, hexcol("#c8b27a"), 0.35 * smooth(0.3, 0.8, fbm(x * .02, y * .02, 2, 1, 9)))
        e = math.hypot((x - CX) / A, (y - CY) / Bm)
        g = mix(g, hexcol("#a89674"), 0.55 * smooth(1.05, 0.9, e))
        g = mix(g, hexcol("#d2bd88"), 1 - smooth(2.2, 4.0, dist_poly(x, y, road)))
        if e < 0.97:
            dl = min(dist_poly(x, y, lane) for lane in lanes[1:])
            g = mix(g, hexcol("#cbb68a"), 1 - smooth(1.6, 3.0, dl))
            g = mix(g, hexcol("#b8a47a"), 0.35 * (1 - smooth(1.6, 3.0, dl)) * (0.5 + fbm(x * .5, y * .5, 2, 1, 6)))
        if h < -2.5:
            g = mix(g, hexcol("#d8c58a"), smooth(-2.5, -3.6, h))
        g = mix(g, hexcol("#3f6a2a"), 0.7 * smooth(14, 40, h) * (1 - smooth(70, 100, h)))
        g = mix(g, hexcol("#8a8378"), smooth(70, 110, h + 8 * fbm(x * .05, y * .05)))
        g = mix(g, hexcol("#f3f5f8"), smooth(125, 150, h + 8 * fbm(x * .04, y * .04, 3, 1, 2)))
        return mix(g, hexcol("#7b756a"), smooth(0.7, 1.2, s))

    W.terrain(1300, H, col, n=380)
    W.water(-4.2, 2000, "#6cc0d0")

    # castle on the hill
    W.place("bases/medieval", 0, 62, rot=0, scale=6.4)
    W.place("buildings/castle", -34, 48, rot=20, scale=4.4)
    W.place("buildings/castle", 36, 50, rot=-20, scale=4.4)

    # Town wall: one continuous span from the right gate edge around the town to the left gate edge. The wall model is built
    # for a hex tile, so each segment is stretched a little to close the gaps at the top.
    sc = 3.8
    seg = 1.4 * sc
    N = 1440
    pts = [(CX + A * math.cos(rad(i * 360 / N)), CY + Bm * math.sin(rad(i * 360 / N))) for i in range(N + 1)]
    cum = [0.0]
    for u, v in zip(pts, pts[1:]):
        cum.append(cum[-1] + math.hypot(v[0] - u[0], v[1] - u[1]))
    total = cum[-1]

    def at(s):
        s %= total
        lo, hi = 0, N
        while hi - lo > 1:
            m = (lo + hi) // 2
            if cum[m] <= s:
                lo = m
            else:
                hi = m
        f = (s - cum[lo]) / (cum[hi] - cum[lo])
        x = pts[lo][0] + (pts[hi][0] - pts[lo][0]) * f
        y = pts[lo][1] + (pts[hi][1] - pts[lo][1]) * f
        return (x, y), math.degrees(math.atan2(pts[hi][1] - pts[lo][1], pts[hi][0] - pts[lo][0]))

    def arc_of(x_target):                       # arc length at the southern vertex (gate) for x = x_target
        i = min((i for i in range(N // 2, N + 1) if pts[i][1] < CY), key=lambda i: abs(pts[i][0] - x_target))
        return cum[i]

    s_left, s_right = arc_of(-10.5), arc_of(10.5)   # gate towers (s_left < s_right, the gate is in between)
    s0, s1 = s_right, s_left + total
    L = s1 - s0
    n = max(1, round(L / seg))
    step = L / n
    for j in range(n):
        q, rot = at(s0 + step * (j + 0.5))
        r_ = rad(rot)
        W.place("buildings/city_walls", q[0] - math.sin(r_) * 0.9 * sc, q[1] + math.cos(r_) * 0.9 * sc, rot=rot,
                scale=((step + 0.62 * sc * 0.58 * 1.15) / 1.4, sc, sc))

    def outside(s, d):                          # point d metres outside the wall, so towers never stand in it
        q, rot = at(s)
        nx, ny = (q[0] - CX) / A ** 2, (q[1] - CY) / Bm ** 2
        nl = math.hypot(nx, ny)
        return (q[0] + nx / nl * d, q[1] + ny / nl * d), rot

    kinds = ["crossbow_tower", "arbeleste_tower", "heavy_tower"]
    spots_t = [(s_left - 3, 13), (s_right + 3, 13)] + [(s_right + 22 + (L - 44) * (k + 0.5) / 8, 12) for k in range(8)]
    for i, (s, d) in enumerate(spots_t):
        q, rot = outside(s, d)
        W.place("towers/" + kinds[i % 3], q[0], q[1], rot=rot, scale=3.6)

    # buildings inside the town
    lots = [("cathedral", -34, 30, 3.6), ("church", 30, 28, 3.4), ("manor", -30, 6, 3.4), ("guild", 30, 4, 3.4), ("market_place", 0, 4, 3.4),
            ("monastery", -52, 30, 3.4), ("forge", 28, -20, 3.2), ("bow_maker", -26, -18, 3.2), ("watch_tower", 52, 12, 3.4),
            ("town_guard", -46, -6, 3.2), ("granary", 50, -16, 3.2), ("courthouse", -52, 6, 3.4), ("chapel", 54, 32, 3.4),
            ("church", -58, -18, 3.2), ("manor", 40, -34, 3.2), ("guild", -40, -34, 3.2), ("granary", 14, -40, 3.0), ("bow_maker", -14, -42, 3.0),
            ("courthouse", 14, 30, 3.2), ("chapel", -14, 32, 3.2), ("forge", 62, -6, 3.0), ("watch_tower", -64, 10, 3.2)]
    for name, x, y, s in lots:
        x, y, s = x * 0.78, CY + (y - 4) * 0.78, s * 1.3
        W.place("buildings/" + name, x, y, rot=0.7 * face(-58 - x, -98 - y), scale=s)   # fronts turned towards the default camera

    # fields outside the wall
    for r_ in range(7):
        for j in range(14):
            W.place("nature/crops_wheatStageB" if r_ % 2 else "nature/crops_cornStageC", 70 + j * 3.4, -60 - r_ * 3.6, scale=3.3)

    # vegetation; keeps the group-photo spot and the view corridor towards the town free
    avoid = [(CX, CY, 78), (0, GROUP_CENTER_Y, 38)]
    lane = ((0, GROUP_CENTER_Y - 90), (0, 20), 13)
    above_water = lambda x, y, h: h > -2.5
    W.scatter(TREES + PINES, 150, area=(0, 0, 80, 330), lane=lane, seed=50, scale=(1.4, 2.4), avoid=avoid + [(0, -110, 18)], min_dist=7, ok=above_water)
    W.scatter(BUSH, 60, area=(0, 0, 95, 220), lane=lane, seed=51, scale=(1.5, 2.5), avoid=avoid, min_dist=3, ok=above_water)
    W.scatter(FLOWERS, 160, area=(0, -110, 20, 100), seed=52, scale=(1.4, 2.4), avoid=[(x, y, 5) for x, y in road] + avoid, ok=above_water)
    W.scatter(TREES, 18, area=(0, 12, 8, 70), seed=53, scale=(1.6, 2.2),
              avoid=[(x * 0.78, CY + (y - 4) * 0.78, 14) for _, x, y, _ in lots] + [(0, 0, 14)] + [(x, y, 7) for x, y in road], min_dist=14)


def main():
    W = World()
    build(W)
    world = {"version": 1, "terrain": {**W.terrain_meta, "file": "terrain.bin"}, "water": W.water_meta, "placements": W.placements}
    OUT.mkdir(parents=True, exist_ok=True)
    with open(OUT / "world.json", "w", encoding="utf-8") as f:
        json.dump(world, f, separators=(",", ":"))
    models = sorted({p[0] for p in W.placements})
    print("WORLD_EXPORTED", len(W.placements), "placements,", len(models), "models:", ", ".join(models))


main()
