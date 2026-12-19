"""Tests for the shared AI army generator (gameserver.util.army_generator)."""

from gameserver.util.army_generator import generate_army

ERA_GROUPS = {
    "stone": ["SLAVE", "WOLF", "MAMMOTH"],
    "neolithic": ["WARRIOR"],
}
SLOTS = {"SLAVE": 1, "WOLF": 1, "MAMMOTH": 5, "WARRIOR": 1}
BOSSES = {"MAMMOTH"}
CFG = {"stone": {"min_waves": 6, "max_waves": 8, "min_slots": 10, "max_slots": 20}}


def _boss_critter_count(waves):
    return sum(int(w["slots"] / SLOTS[w["critter"]])
               for w in waves if w["critter"] in BOSSES)


def test_at_most_one_boss_critter_per_army():
    for seed in range(200):
        result = generate_army(
            era_internal="stone", ai_generator_cfg=CFG,
            critter_era_groups=ERA_GROUPS, slot_by_iid=SLOTS,
            seed=seed, boss_iids=BOSSES)
        assert _boss_critter_count(result["waves"]) <= 1, f"seed={seed}"


def test_boss_wave_has_exactly_one_spawn():
    for seed in range(200):
        result = generate_army(
            era_internal="stone", ai_generator_cfg=CFG,
            critter_era_groups=ERA_GROUPS, slot_by_iid=SLOTS,
            seed=seed, boss_iids=BOSSES)
        for w in result["waves"]:
            if w["critter"] in BOSSES:
                assert w["slots"] == SLOTS[w["critter"]]


def test_no_boss_limit_without_boss_iids():
    # Backwards compatible: without boss_iids the generator is unchanged.
    result = generate_army(
        era_internal="stone", ai_generator_cfg=CFG,
        critter_era_groups=ERA_GROUPS, slot_by_iid=SLOTS, seed=7)
    assert result["waves"]


MIXED_CFG = {"stone": {"min_waves": 6, "max_waves": 8, "min_slots": 10, "max_slots": 30,
                       "min_next_era": 2, "max_next_era": 2}}


def _army(seed, **kw):
    return generate_army(
        era_internal="stone", ai_generator_cfg=kw.pop("cfg", MIXED_CFG),
        critter_era_groups=ERA_GROUPS, slot_by_iid=SLOTS,
        seed=seed, boss_iids=BOSSES, **kw)["waves"]


def test_wave_capacity_never_shrinks():
    for seed in range(200):
        slots = [w["slots"] for w in _army(seed) if w["critter"] not in BOSSES]
        assert slots == sorted(slots), f"seed={seed}"
        assert slots[-1] > slots[0], f"seed={seed}"


def test_boss_closes_the_army():
    for seed in range(200):
        critters = [w["critter"] for w in _army(seed)]
        if "MAMMOTH" in critters:
            assert critters[-1] == "MAMMOTH", f"seed={seed}"


def test_later_era_critters_tend_to_come_last():
    positions = []
    for seed in range(200):
        waves = [w for w in _army(seed) if w["critter"] not in BOSSES]
        positions += [i / (len(waves) - 1) for i, w in enumerate(waves) if w["critter"] == "WARRIOR"]
    assert sum(positions) / len(positions) > 0.7


def test_slot_scale_scales_all_but_the_boss():
    for seed in range(50):
        base = _army(seed)
        big = _army(seed, slot_scale=1.8)
        for small_wave, big_wave in zip(base, big):
            assert small_wave["critter"] == big_wave["critter"]
            if small_wave["critter"] in BOSSES:
                assert big_wave["slots"] == small_wave["slots"]
            else:
                assert big_wave["slots"] > small_wave["slots"]
