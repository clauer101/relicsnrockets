"""Limits on stacked effects: tower refund, travel time, siege time, discounts."""
from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest

from gameserver.engine.attack_service import AttackService
from gameserver.engine.empire_service import EmpireService
from gameserver.engine.structure_stats import sell_refund_rate
from gameserver.engine.upgrade_provider import UpgradeProvider
from gameserver.loaders.game_config_loader import load_game_config
from gameserver.loaders.item_loader import load_items
from gameserver.models.empire import Empire
from gameserver.util.events import EventBus

CONFIG = Path(__file__).parents[1] / "config" / "game.yaml"


@pytest.fixture
def services():
    gc = load_game_config(CONFIG)
    bus = EventBus()
    empires = EmpireService(UpgradeProvider(), bus, gc)
    attacks = AttackService(bus, gc, empires)
    attacker, defender = Empire(uid=1, name="A"), Empire(uid=2, name="D")
    empires.register(attacker)
    empires.register(defender)
    return gc, empires, attacks, attacker, defender


def test_tower_refund_never_exceeds_build_cost(services):
    gc, _, _, empire, _ = services
    empire.effects["tower_sell_refund_modifier"] = 0.5
    assert sell_refund_rate(gc, empire) == 1.0


def test_travel_time_has_a_minimum(services):
    _, _, attacks, attacker, _ = services
    attacker.effects.update({"travel_offset": -100_000.0, "travel_time_modifier": 0.5})
    assert attacks.travel_seconds(attacker) == 1800


@pytest.mark.parametrize("full, expected", [(9000.0, 3600.0), (120.0, 120.0), (0.0, 1.0)])
def test_siege_reductions_stop_at_the_minimum(services, full, expected):
    """A long siege cannot be cut below the minimum, a short one is not stretched."""
    _, _, attacks, attacker, defender = services
    defender.effects.update({"siege_offset": full, "siege_time_modifier": 0.5})
    attacker.effects["enemy_siege_time_modifier"] = 1.5
    assert attacks._calculate_siege_duration(1, 2) == expected


@pytest.mark.parametrize("effects, expected", [({}, 120.0), ({"siege_time_modifier": 0.5}, 120.0)])
def test_short_siege_is_shown_unstretched(services, effects, expected):
    _, _, attacks, _, defender = services
    defender.effects.update({"siege_offset": 120.0, **effects})
    assert attacks.siege_seconds(defender) == expected


@pytest.mark.parametrize("key, price", [
    ("wave_cost_modifier", "wave_price_for"),
    ("wave_era_cost_modifier", "wave_era_price_for"),
    ("wave_slot_cost_modifier", "critter_slot_price_for"),
])
def test_wave_discounts_are_capped(services, key, price):
    _, empires, _, empire, _ = services
    full = getattr(empires, price)(empire, 3)
    empire.effects[key] = 1.6
    assert full > 0
    assert getattr(empires, price)(empire, 3) == pytest.approx(full * 0.2)


@pytest.mark.parametrize("key, price", [
    ("building_cost_modifier", lambda s, e: s.building_gold_cost(e, SimpleNamespace(costs={"gold": 1000}))),
    ("tile_cost_modifier", lambda s, e: s.tile_price_for(e, 3)),
    ("workshop_cost_modifier", lambda s, e: s._item_upgrade_price(e, "ARROW", "damage")),
])
def test_discounts_are_capped(services, key, price):
    _, empires, _, empire, _ = services
    full = price(empires, empire)
    empire.effects[key] = 1.6
    assert full > 0
    assert price(empires, empire) == pytest.approx(full * 0.2)


def test_game_yaml_sets_the_limits(services):
    gc = services[0]
    assert (gc.min_travel_seconds, gc.min_siege_seconds, gc.max_discount) == (1800, 3600, 0.8)


def test_values_within_the_limits_stay_unchanged(services):
    gc, empires, attacks, empire, defender = services
    full = empires.tile_price_for(empire, 3)
    empire.effects.update({"tile_cost_modifier": 0.5, "tower_sell_refund_modifier": 0.1, "travel_offset": 7200.0})
    assert empires.tile_price_for(empire, 3) == pytest.approx(full * 0.5)
    assert sell_refund_rate(gc, empire) == pytest.approx(0.9)
    assert attacks.travel_seconds(empire) == gc.base_travel_offset + 7200
    defender.effects.update({"siege_offset": 10_000.0, "siege_time_modifier": 0.5})
    assert attacks.siege_seconds(defender) == 5000


def test_siege_reductions_stop_at_the_minimum_during_end_rally(services):
    gc, _, attacks, _, defender = services
    defender.effects["siege_offset"] = 5000.0
    defender.effects["siege_time_modifier"] = gc.end_rally_effects["siege_time_modifier"]
    assert attacks._calculate_siege_duration(1, 2) == 3600


def test_ancient_relique_reduces_siege_disruption():
    items = {item.iid: item for item in load_items(CONFIG.parent)}
    assert items["ANCIENT_RELIQUE"].effects["max_siege_construction_speed_modifier"] < 0
