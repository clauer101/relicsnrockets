"""Export the battle data the promo choreography needs (towers, projectiles, critters) as JSON.

Usage: python export_catalog.py <repo_root> <out.json>
Reads python_server/config/{structures,shots,critters}.yaml. Needs PyYAML.
"""
import json
import sys
from pathlib import Path

import yaml

root = Path(sys.argv[1])
cfg = root / "python_server" / "config"


def load(name):
    return yaml.safe_load((cfg / name).read_text(encoding="utf-8")) or {}


structures = load("structures.yaml")
shots = load("shots.yaml")
critters = load("critters.yaml")


def shot_type(effects):
    # visual type, as battle_service._shot_visual_type: 0 yellow, 1 blue (slow), 2 orange (burn), 3 purple (splash)
    effects = effects or {}
    if effects.get("burn_duration") or effects.get("burn_dps"):
        return 2
    if effects.get("slow_duration") or effects.get("slow_ratio"):
        return 1
    if effects.get("splash_radius"):
        return 3
    return 0


towers = {}
for iid, s in structures.items():
    if not isinstance(s, dict) or "damage" not in s:
        continue
    towers[iid] = {
        "damage": s.get("damage", 1),
        "range": s.get("range", 1.5),
        "reload_time": s.get("reload_time", 1000),
        "shot_speed": s.get("shot_speed", 3),
        "select": s.get("select", "first"),
        "shot_type": shot_type(s.get("effects")),
        "shot_sprite": s.get("shot_sprite"),
        "shot_sprite_scale": s.get("shot_sprite_scale", 1.0),
        "projectile_y_offset": s.get("projectile_y_offset", 0.0),
        "shot": s.get("shot", ""),
        "shot_scale": s.get("shot_scale", 1.0),
        "shot_arc": s.get("shot_arc"),
        "splash": (s.get("effects") or {}).get("splash_radius", 0),
        "era": s.get("era"),
    }

crit = {}
for iid, c in critters.items():
    if not isinstance(c, dict) or "health" not in c:
        continue
    crit[iid] = {
        "health": c.get("health", 10),
        "speed": c.get("speed", 1.0),
        "scale": c.get("scale", 1.0),
        "armour": c.get("armour", 0),
        "damage": c.get("damage", 1),
        "slots": c.get("slots", 1),
        "value": c.get("value", 10),
        "era": c.get("era"),
        "sprite": c.get("sprite"),
    }

Path(sys.argv[2]).parent.mkdir(parents=True, exist_ok=True)
json.dump({"towers": towers, "shots": shots, "critters": crit}, open(sys.argv[2], "w"), indent=1)
print(f"{len(towers)} towers, {len(shots)} shot kinds, {len(crit)} critters")
