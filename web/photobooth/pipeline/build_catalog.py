"""Builds the two small data files of the photo booth that do not need Blender:

  data/models.json        catalog of the game models the user can add (read from web/assets/3d_high)
  data/layout_group.json  default group photo: every critter once, staggered rows, vehicles in realistic proportion

Run from anywhere:  py -3 web/photobooth/pipeline/build_catalog.py
Coordinates are Blender-style (Z up); the page converts them. Positions are (x, y) on the ground, rot in degrees.
"""
import json
import math
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE.parent / "data"
MODELS = HERE.parent.parent / "assets" / "3d_high"

# ---------------------------------------------------------------------------------------------------------------------
# group layout
# ---------------------------------------------------------------------------------------------------------------------
HUMAN_SCALE = 2.0                    # model scale of a humanoid critter in the scene
FLYING = {"heli": 2.0, "drone": 3.0}
# model scale of vehicles relative to the humanoid scale: a human is ~1.8 m, the siege tank ~10 m, the mech about 3x a human
VEHICLE_REL = {"siege_tank": 1.7, "mech_warrior": 1.35, "small_tank": 1.5, "transporter": 1.5, "cargo": 1.6, "siege_ram": 1.6,
               "motorbike": 0.8, "cart": 0.85, "large_cart": 0.85, "chariot": 0.85}
MOUNTED = ["dragooner", "horseman_fast", "horseman_slow"]
# (width, length, height) of each GLB at scale 1, measured in Blender units
DIM = {
    "siege_tank": (3.35, 7.7, 3.14), "mech_warrior": (4.52, 5.45, 6.05), "large_cart": (2.89, 9.66, 3.38), "cart": (2.47, 8.35, 3.36),
    "chariot": (2.88, 6.68, 5.45), "cargo": (2.76, 6.24, 2.78), "small_tank": (2.99, 5.38, 2.77), "transporter": (2.31, 4.99, 2.08),
    "siege_ram": (2.28, 4.8, 1.94), "motorbike": (1.39, 4.31, 3.39), "dragooner": (1.44, 4.68, 3.9), "horseman_fast": (1.63, 4.66, 5.43),
    "horseman_slow": (1.78, 4.68, 4.2)}
HUMANOIDS = ["knight", "slave", "specops", "ninja", "the_general", "handgunner", "samurai", "musketeer", "legionary", "clubman", "bowman",
             "condotteri", "crusader", "pikeneer", "ruler_alric", "ruler_borin", "ruler_lucien", "ruler_magnus", "ruler_maja", "ruler_nandi",
             "ruler_silas", "scout", "soldier", "swordman", "the_king", "the_swordmaster", "warrior"]
LEADERS = ["the_general", "the_king", "ruler_alric", "ruler_maja"]
REST = [n for n in HUMANOIDS if n not in LEADERS]
ROWS = [   # back to front
    ["large_cart", "siege_tank", "mech_warrior"],
    ["small_tank", "cargo", "siege_ram", "chariot"],
    ["transporter", "cart", "motorbike", "dragooner", "horseman_fast", "horseman_slow"],
    ["the_general"] + REST[0:3] + ["the_king"] + REST[3:5],
    REST[5:11] + ["ruler_alric"],
    REST[11:17] + ["ruler_maja"],
    REST[17:23],
]
CENTER_Y = -86.0


def group_layout(yc=CENTER_Y):
    gap = 0.3
    rows = []
    for names in ROWS:
        items, depth = [], 0.0
        for k, n in enumerate(names):
            if n in HUMANOIDS:
                items.append((n, HUMAN_SCALE, 0, "h", 1.9 * HUMAN_SCALE))
                depth = max(depth, 1.5 * HUMAN_SCALE)
            else:
                w_, l_, _ = DIM[n]
                s = HUMAN_SCALE if n in MOUNTED else HUMAN_SCALE * VEHICLE_REL[n]
                yaw = 30 * (1 if k % 2 == 0 else -1)
                a = math.radians(abs(yaw))
                items.append((n, s, yaw, "m" if n in MOUNTED else "v", (w_ * math.cos(a) + l_ * math.sin(a)) * s))
                depth = max(depth, (l_ * math.cos(a) + w_ * math.sin(a)) * s)
        rows.append((items, depth))
    ys = [0.0] * len(rows)                                  # row centres from the front row to the back row
    for r in range(len(rows) - 2, -1, -1):
        spacing = (rows[r][1] + rows[r + 1][1]) / 2 * 0.42 + 0.6
        if r + 1 >= 4:                                      # rows of humanoids in front: enough room for every head
            spacing = max(spacing, 4.6)
        ys[r] = ys[r + 1] + spacing
    mid = (ys[0] + ys[-1]) / 2
    out = []
    for r, (items, _) in enumerate(rows):
        total = sum(i[4] for i in items) + gap * (len(items) - 1)
        x = -total / 2 + (1.3 if r % 2 else 0)
        for k, (n, s, yaw, cls, w) in enumerate(items):
            rot = yaw if cls != "h" else (7 if k % 2 else -7) + ((k * 5 + r * 3) % 7 - 3)
            out.append({"m": f"critters/{n}", "x": round(x + w / 2, 2), "y": round(yc + ys[r] - mid + (1.2 if k % 2 else -1.2), 2),
                        "rot": round(rot, 1), "s": round(s, 3), "lift": 0})
            x += w + gap
    out.append({"m": "critters/heli", "x": -23, "y": round(yc + 8, 2), "rot": -20, "s": FLYING["heli"], "lift": 14})
    out.append({"m": "critters/drone", "x": 25, "y": round(yc + 8, 2), "rot": 25, "s": FLYING["drone"], "lift": 17})
    return out


def main():
    DATA.mkdir(parents=True, exist_ok=True)
    layout = group_layout()
    (DATA / "layout_group.json").write_text(json.dumps(layout, separators=(",", ":")), encoding="utf-8")
    catalog = {k: sorted(p.stem for p in (MODELS / k).glob("*.glb")) for k in ("critters", "towers", "buildings")}
    (DATA / "models.json").write_text(json.dumps(catalog, indent=1), encoding="utf-8")
    placed = {i["m"] for i in layout}
    missing = [m for m in placed if m.split("/")[1] not in catalog["critters"]]
    print("layout:", len(layout), "critters; catalog:", {k: len(v) for k, v in catalog.items()}, "missing:", missing)


if __name__ == "__main__":
    main()
