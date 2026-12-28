"""Tests for engine/relic_service.py — relic carriers, hunters and their outcome."""

import asyncio
import datetime
import time
from pathlib import Path

import pytest

from gameserver.engine import global_state
from gameserver.engine.ai_service import AI_UID, AIService
from gameserver.engine.attack_service import AttackService
from gameserver.engine.battle_service import BattleService
from gameserver.engine.empire_service import EmpireService
from gameserver.engine.relic_service import RelicService, protection_seconds
from gameserver.engine.upgrade_provider import UpgradeProvider
from gameserver.loaders.game_config_loader import load_game_config
from gameserver.loaders.item_loader import load_items
from gameserver.models.battle import BattleState
from gameserver.models.empire import Empire
from gameserver.models.items import ItemType
from gameserver.models.relic import FreeRelic, RelicState
from gameserver.persistence.state_load import load_state
from gameserver.persistence.state_save import save_state
from gameserver.util.army_generator import ERA_ORDER_INTERNAL, parse_boss_iids
from gameserver.util.events import EventBus

CONFIG = Path(__file__).resolve().parent.parent / "config"
NOW = 1_000_000_000.0
LONG_AGO = "2000-01-01T00:00:00+00:00"


@pytest.fixture(autouse=True)
def fresh_relic_state():
    global_state.set_relic_state(RelicState())
    yield
    global_state.set_relic_state(RelicState())


class World:
    def __init__(self, monkeypatch, eras: dict[int, str]):
        self.gc = load_game_config(str(CONFIG / "game.yaml"))
        self.upgrades = UpgradeProvider()
        self.upgrades.load(load_items(CONFIG))
        bus = EventBus()
        self.empires = EmpireService(self.upgrades, bus, self.gc)
        self.attacks = AttackService(bus, self.gc, self.empires)
        self.ai = AIService(self.upgrades, game_config=self.gc)
        self.eras = dict(eras)
        for uid in eras:
            self.empires.register(Empire(uid=uid, name=f"E{uid}"))
        monkeypatch.setattr(self.empires, "get_current_era", lambda e: self.eras.get(e.uid, "stone"))
        self.active = set(eras)

        async def active_uids():
            return self.active

        self.service = RelicService(self.upgrades, self.empires, self.attacks, self.ai,
                                    self.gc, active_uids)
        self.artifacts = [i.iid for i in self.upgrades.get_by_type(ItemType.ARTIFACT)]

    def step(self, now=NOW):
        asyncio.run(self.service.step(now))

    def relic_armies(self):
        """(defender uid, army) of every relic army under way."""
        ai = self.empires.get(AI_UID)
        armies = {a.aid: a for a in ai.armies} if ai else {}
        return [(a.defender_uid, armies[a.army_aid]) for a in self.attacks.get_all_attacks()
                if a.army_aid in armies]

    def battle(self, uid, army, killed: bool | None):
        battle = BattleState(bid=1, defender=self.empires.get(uid), attacker_uids=[AI_UID],
                             armies={1: army})
        if killed is not None:
            battle.relic_results[army.waves[-1].relic_iid] = killed
        return battle


def test_nothing_happens_before_era3(monkeypatch):
    world = World(monkeypatch, {1: "stone", 2: "neolithic"})
    world.step()
    assert not global_state.get_relic_state().active
    assert world.relic_armies() == []


def test_first_era3_player_activates_relics_for_everyone(monkeypatch):
    world = World(monkeypatch, {1: "bronze", 2: "stone"})
    world.active = {2}
    world.step()
    [(uid, army)] = world.relic_armies()
    assert uid == 2
    assert army.name.startswith("Relic Bearer: ")
    assert army.waves[-1].relic_iid


@pytest.mark.parametrize("players,relics", [(1, 1), (6, 1), (7, 2), (13, 3)])
def test_one_relic_per_six_active_players(monkeypatch, players, relics):
    world = World(monkeypatch, {uid: "bronze" for uid in range(1, players + 1)})
    world.step()
    assert len(global_state.get_relic_state().free) == relics
    assert len({uid for uid, _ in world.relic_armies()}) == relics


def test_held_relics_count_towards_the_target(monkeypatch):
    world = World(monkeypatch, {1: "bronze", 2: "stone"})
    holder = world.empires.get(1)
    holder.artifacts.append(world.artifacts[0])
    holder.artifact_acquired_at[world.artifacts[0]] = LONG_AGO
    monkeypatch.setattr("random.random", lambda: 0.99)  # no hunt
    world.step()
    assert global_state.get_relic_state().free == {}


def test_blocked_and_holding_players_are_not_targeted(monkeypatch):
    world = World(monkeypatch, {1: "bronze", 2: "stone"})
    state = global_state.get_relic_state()
    state.active = True
    state.free[world.artifacts[0]] = FreeRelic(blocked_uid=1, blocked_until=NOW + 1)
    world.empires.get(2).artifacts.append(world.artifacts[1])
    world.step()
    assert [a for _, a in world.relic_armies() if a.name.startswith("Relic Bearer")] == []


def test_weaker_players_get_more_weight(monkeypatch):
    world = World(monkeypatch, {1: "bronze", 2: "bronze"})
    seen = {}

    def choices(population, weights):
        seen.update(zip(population, weights))
        return [population[0]]

    powers = {1: 400.0, 2: 100.0}
    monkeypatch.setattr("gameserver.engine.relic_service.compute_power",
                        lambda e, *a, **k: type("P", (), {"total": powers[e.uid]})())
    monkeypatch.setattr("random.choices", choices)
    state = global_state.get_relic_state()
    state.active = True
    state.free[world.artifacts[0]] = FreeRelic()
    monkeypatch.setattr(world.ai, "send_relic_army", lambda *a, **k: None)
    world.step()
    assert seen[2] == pytest.approx(2 * seen[1])


@pytest.mark.parametrize("era", ERA_ORDER_INTERNAL)
def test_carrier_is_next_era_or_own_boss(monkeypatch, era):
    world = World(monkeypatch, {1: era})
    bosses = parse_boss_iids(CONFIG / "critters.yaml")
    idx = ERA_ORDER_INTERNAL.index(era)
    carrier_era = ERA_ORDER_INTERNAL[min(idx + 1, len(ERA_ORDER_INTERNAL) - 1)]
    for _ in range(30):
        world.ai.send_relic_army(1, world.empires, world.attacks, "X", "Relic Bearer: X")
    for _, army in world.relic_armies():
        carrier = world.upgrades.get(army.waves[-1].iid)
        if carrier.iid in bosses:
            assert carrier.era == era
        else:
            assert carrier.era == carrier_era
        assert [w.relic_iid for w in army.waves if w.relic_iid] == ["X"]
        assert not any(w.iid in bosses for w in army.waves[:-1])


def test_carrier_spawns_once_as_a_normal_unit(monkeypatch):
    world = World(monkeypatch, {1: "stone"})
    world.ai.send_relic_army(1, world.empires, world.attacks, "X", "Relic Bearer: X")
    [(uid, army)] = world.relic_armies()
    battle = world.battle(uid, army, None)
    battle.critter_path = [object(), object()]  # only its length matters here
    service = BattleService(world.upgrades.items, world.gc)
    spawned = {}
    for _ in range(3000):
        service._step_armies(battle, 1000.0)
        spawned.update(battle.critters)
    [carrier] = [c for c in spawned.values() if c.relic_iid]
    base = world.upgrades.get(carrier.iid).health
    assert carrier.health == carrier.max_health == base


def test_reaching_and_dying_record_the_result(monkeypatch):
    world = World(monkeypatch, {1: "stone"})
    service = BattleService(world.upgrades.items, world.gc)
    for method, killed in (("_critter_died", True), ("_critter_finished", False)):
        battle = BattleState(bid=1, defender=world.empires.get(1), attacker_uids=[AI_UID])
        critter = service._make_critter_from_item("SLAVE", path=[])
        critter.relic_iid = "X"
        battle.critters[critter.cid] = critter
        getattr(service, method)(battle, critter)
        assert battle.relic_results == {"X": killed}


def _carrier_battle(monkeypatch, killed):
    world = World(monkeypatch, {1: "bronze"})
    world.step()
    [(uid, army)] = world.relic_armies()
    iid = army.waves[-1].relic_iid
    results = world.service.resolve(world.battle(uid, army, killed), now=NOW)
    return world, iid, results


def test_killing_the_carrier_wins_the_relic(monkeypatch):
    world, iid, results = _carrier_battle(monkeypatch, killed=True)
    assert results == [{"iid": iid, "uid": 1, "outcome": "secured"}]
    assert world.empires.get(1).artifacts == [iid]
    assert world.empires.get(1).artifact_acquired_at[iid]
    assert iid not in global_state.get_relic_state().free


@pytest.mark.parametrize("killed", [False, None])
def test_escaped_carrier_waits_and_avoids_the_defender(monkeypatch, killed):
    world, iid, results = _carrier_battle(monkeypatch, killed)
    assert results[0]["outcome"] == "escaped"
    relic = global_state.get_relic_state().free[iid]
    assert relic.blocked_uid == 1
    assert relic.next_spawn_at == NOW + world.gc.relics.retry_delay_hours * 3600
    assert world.empires.get(1).artifacts == []


@pytest.mark.parametrize("killed,outcome", [(True, "kept"), (False, "lost")])
def test_hunter(monkeypatch, killed, outcome):
    world = World(monkeypatch, {1: "bronze"})
    iid = world.artifacts[0]
    holder = world.empires.get(1)
    holder.artifacts.append(iid)
    holder.artifact_acquired_at[iid] = LONG_AGO
    monkeypatch.setattr("random.random", lambda: 0.0)
    world.step()
    [(uid, army)] = world.relic_armies()
    assert army.name.startswith("Relic Hunter: ")

    results = world.service.resolve(world.battle(uid, army, killed), now=NOW)

    assert results[0]["outcome"] == outcome
    assert holder.artifacts == ([iid] if killed else [])
    assert (iid in global_state.get_relic_state().free) is not killed


def test_relic_stolen_meanwhile_is_left_alone(monkeypatch):
    world = World(monkeypatch, {1: "bronze", 2: "bronze"})
    world.ai.send_relic_army(1, world.empires, world.attacks, "X", "Relic Hunter: X")
    [(uid, army)] = world.relic_armies()
    world.empires.get(2).artifacts.append("X")
    assert world.service.resolve(world.battle(uid, army, False)) == []
    assert world.empires.get(2).artifacts == ["X"]


def test_new_relic_is_not_hunted(monkeypatch):
    world = World(monkeypatch, {1: "bronze"})
    iid = world.artifacts[0]
    holder = world.empires.get(1)
    holder.artifacts.append(iid)
    holder.artifact_acquired_at[iid] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    monkeypatch.setattr("random.random", lambda: 0.0)
    world.step(time.time())
    assert world.relic_armies() == []
    assert protection_seconds(holder, world.gc) == world.gc.relics.grace_hours * 3600


def test_state_roundtrip(monkeypatch, tmp_path):
    world = World(monkeypatch, {1: "bronze"})
    world.step()
    path = str(tmp_path / "state.yaml")
    before = global_state.get_relic_state()

    async def roundtrip():
        await save_state(world.empires.all_empires, world.attacks.get_all_attacks(), path=path)
        return await load_state(path)

    restored = asyncio.run(roundtrip())

    assert restored.relics == before
    [ai] = [e for uid, e in restored.empires.items() if uid == AI_UID]
    assert [w.relic_iid for w in ai.armies[0].waves if w.relic_iid] == list(before.free)
