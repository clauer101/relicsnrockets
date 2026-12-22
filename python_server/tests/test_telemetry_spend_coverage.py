"""Guard: every place that takes resources from an empire is accounted for."""
from __future__ import annotations

import re
from pathlib import Path

SRC = Path(__file__).parent.parent / "src" / "gameserver"
DEDUCTION = re.compile(r"resources\[[^\]]+\]\s*(-=|=[^=].*\s-\s)")

EXEMPT = "exempt"  # not a purchase: loot transfer or admin simulation
# (file, line) → spend category recorded by telemetry, or EXEMPT
EXPECTED = {
    ("engine/empire_service.py", "empire.resources[res] -= actual_cost"): "building",
    ("engine/empire_service.py", "empire.resources[res] -= cost"): "knowledge",
    ("engine/maze_generator.py",
     'empire.resources["gold"] = empire.resources.get("gold", 0.0) - best.price'): EXEMPT,
    ("network/handlers/battle_task.py",
     'defender.resources["culture"] = max(0.0, culture_pool - payout_total)'): EXEMPT,
    ("network/handlers/battle_task.py",
     'defender.resources["gold"] = max(0.0, gold_pool - gold_total)'): EXEMPT,
    ("network/handlers/economy.py", 'empire.resources["gold"] -= total_gold_cost'): "tower",
    ("network/handlers/economy.py", "empire.resources['gold'] -= tile_price"): "tile",
    ("network/handlers/economy.py", 'empire.resources["gold"] -= price'): "workshop",
    ("network/handlers/military.py", "empire.resources['gold'] -= army_price"): "army",
    ("network/handlers/military.py", "empire.resources['gold'] -= wave_price"): "wave",
    ("network/handlers/military.py", "empire.resources['gold'] -= slot_price"): "critter_slot",
    ("network/handlers/military.py", "empire.resources['gold'] -= era_price"): "wave_era",
    ("network/routers/diplomacy.py",
     'empire.resources["culture"] -= empire_payment'): "alliance",
    ("network/routers/diplomacy.py",
     'partner.resources["culture"] -= partner_payment'): "alliance",
    ("network/routers/diplomacy.py", 'empire.resources["culture"] -= penalty'): "alliance",
}


def test_every_deduction_is_recorded_or_exempt():
    found = {
        (path.relative_to(SRC).as_posix(), line.strip())
        for path in SRC.rglob("*.py")
        for line in path.read_text(encoding="utf-8").splitlines()
        if DEDUCTION.search(line)
    }
    assert found == set(EXPECTED), "record the new deduction with telemetry.spend()"
    for (file, _), category in EXPECTED.items():
        if category != EXEMPT:
            source = (SRC / file).read_text(encoding="utf-8")
            assert re.search(rf'spend\(\s*[\w.]+, "{category}"', source), (file, category)
