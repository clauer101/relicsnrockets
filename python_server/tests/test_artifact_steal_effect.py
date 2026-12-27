"""Unit tests for artifact_steal_victory / artifact_steal_defeat empire effects."""

from unittest.mock import MagicMock

from gameserver.models.empire import Empire
from gameserver.models.battle import BattleState
from gameserver.network.handlers import _apply_artifact_steal

ATTACKER_UID = 2
DEFENDER_UID = 1


def _make_battle(attacker_uid: int = ATTACKER_UID) -> tuple[BattleState, Empire, Empire]:
    attacker = Empire(uid=attacker_uid, name="Attacker")
    defender = Empire(uid=DEFENDER_UID, name="Defender")
    battle = BattleState(
        bid=1,
        defender=defender,
        attacker_uids=[attacker_uid],
        attacker_gains={attacker_uid: {}},
    )
    return battle, attacker, defender


def _make_svc(attacker: Empire, base_victory: float = 0.5, base_defeat: float = 0.05):
    cfg = MagicMock()
    cfg.base_artifact_steal_victory = base_victory
    cfg.base_artifact_steal_defeat = base_defeat
    cfg.steal_power_thresholds = [200.0]
    cfg.steal_min_multiplier = 0.10

    empire_svc = MagicMock()
    empire_svc.get = MagicMock(return_value=attacker)
    empire_svc.recalculate_effects = MagicMock()
    empire_svc.get_current_era = MagicMock(return_value="stone")

    svc = MagicMock()
    svc.game_config = cfg
    svc.empire_service = empire_svc
    svc.upgrade_provider = MagicMock()
    svc.upgrade_provider.items = {}
    return svc


# ── artifact_steal_victory modifier ──────────────────────────────────────────

class TestArtifactStealVictoryEffect:
    def test_modifier_zero_leaves_base_chance_unchanged(self):
        """get_effect returns 0.0 by default → chance = base * 1.0."""
        battle, attacker, defender = _make_battle()
        defender.artifacts = ["ART"]
        # base=0.0 means no steal — modifier doesn't help
        svc = _make_svc(attacker, base_victory=0.0)

        stolen, *_ = _apply_artifact_steal(battle, svc, attacker_won=True)

        assert stolen == []

    def test_modifier_adds_to_base_chance(self):
        """artifact_steal_victory=0.5 + modifier=0.5 → effective=1.0 → guaranteed steal."""
        battle, attacker, defender = _make_battle()
        defender.artifacts = ["ART"]
        attacker.effects["artifact_steal_victory_modifier"] = 0.5
        # base=0.5 + modifier=0.5 → effective=1.0 → guaranteed steal
        svc = _make_svc(attacker, base_victory=0.5)

        stolen, *_ = _apply_artifact_steal(battle, svc, attacker_won=True)

        assert stolen == [("ART", ATTACKER_UID)]

    def test_modifier_raises_below_threshold_chance_to_guarantee(self):
        """base=0.4 + modifier=0.6 → effective=1.0 → guaranteed steal."""
        battle, attacker, defender = _make_battle()
        defender.artifacts = ["ART"]
        attacker.effects["artifact_steal_victory_modifier"] = 0.6
        svc = _make_svc(attacker, base_victory=0.4)

        stolen, *_ = _apply_artifact_steal(battle, svc, attacker_won=True)

        assert len(stolen) == 1

    def test_modifier_does_not_affect_defeat_chance(self):
        """artifact_steal_victory modifier must not bleed into defeat path."""
        battle, attacker, defender = _make_battle()
        defender.artifacts = ["ART"]
        attacker.effects["artifact_steal_victory_modifier"] = 100.0
        # defeat_chance=0.0 → no steal regardless of victory modifier
        svc = _make_svc(attacker, base_victory=0.5, base_defeat=0.0)

        stolen, *_ = _apply_artifact_steal(battle, svc, attacker_won=False)

        assert stolen == []

    def test_multiple_artifacts_all_stolen_with_guaranteed_chance(self):
        """base=0.5 + modifier=0.5 → effective=1.0 → all artifacts stolen."""
        battle, attacker, defender = _make_battle()
        defender.artifacts = ["A", "B", "C"]
        attacker.effects["artifact_steal_victory_modifier"] = 0.5
        svc = _make_svc(attacker, base_victory=0.5)

        _apply_artifact_steal(battle, svc, attacker_won=True)

        assert len(attacker.artifacts) == 3
        assert len(defender.artifacts) == 0


# ── artifact_steal_defeat modifier ───────────────────────────────────────────

class TestArtifactStealDefeatEffect:
    def test_modifier_zero_leaves_base_chance_unchanged(self):
        battle, attacker, defender = _make_battle()
        defender.artifacts = ["ART"]
        svc = _make_svc(attacker, base_defeat=0.0)

        stolen, *_ = _apply_artifact_steal(battle, svc, attacker_won=False)

        assert stolen == []

    def test_modifier_adds_to_defeat_chance(self):
        """base=0.5 + modifier=0.5 → effective=1.0 → guaranteed steal."""
        battle, attacker, defender = _make_battle()
        defender.artifacts = ["ART"]
        attacker.effects["artifact_steal_defeat_modifier"] = 0.5
        # base=0.5 + modifier=0.5 → effective=1.0 → guaranteed steal
        svc = _make_svc(attacker, base_defeat=0.5)

        stolen, *_ = _apply_artifact_steal(battle, svc, attacker_won=False)

        assert stolen == [("ART", ATTACKER_UID)]

    def test_modifier_does_not_affect_victory_chance(self):
        """artifact_steal_defeat modifier must not bleed into victory path."""
        battle, attacker, defender = _make_battle()
        defender.artifacts = ["ART"]
        attacker.effects["artifact_steal_defeat_modifier"] = 100.0
        svc = _make_svc(attacker, base_victory=0.0, base_defeat=0.5)

        stolen, *_ = _apply_artifact_steal(battle, svc, attacker_won=True)

        assert stolen == []

    def test_multiple_artifacts_all_stolen_on_defeat_with_guaranteed_chance(self):
        battle, attacker, defender = _make_battle()
        defender.artifacts = ["X", "Y"]
        attacker.effects["artifact_steal_defeat_modifier"] = 0.5
        svc = _make_svc(attacker, base_defeat=0.5)

        _apply_artifact_steal(battle, svc, attacker_won=False)

        assert len(attacker.artifacts) == 2
        assert len(defender.artifacts) == 0


# ── Multi-attacker per-empire chance ─────────────────────────────────────────

class TestMultiAttackerEffects:
    def _make_multi_battle(self) -> tuple[BattleState, Empire, Empire, Empire]:
        att1 = Empire(uid=10, name="Att1")
        att2 = Empire(uid=11, name="Att2")
        defender = Empire(uid=1, name="Defender")
        battle = BattleState(
            bid=1,
            defender=defender,
            attacker_uids=[10, 11],
            attacker_gains={10: {}, 11: {}},
        )
        return battle, att1, att2, defender

    def _make_multi_svc(self, empire_store, base_victory=0.5, base_defeat=0.0):
        cfg = MagicMock()
        cfg.base_artifact_steal_victory = base_victory
        cfg.base_artifact_steal_defeat = base_defeat
        cfg.steal_power_thresholds = [200.0]
        cfg.steal_min_multiplier = 0.10

        empire_svc = MagicMock()
        empire_svc.get = MagicMock(side_effect=lambda uid: empire_store.get(uid))
        empire_svc.recalculate_effects = MagicMock()
        empire_svc.get_current_era = MagicMock(return_value="stone")

        svc = MagicMock()
        svc.game_config = cfg
        svc.empire_service = empire_svc
        svc.upgrade_provider = MagicMock()
        svc.upgrade_provider.items = {}
        return svc

    def test_each_attacker_uses_own_modifier(self):
        """att1 has modifier=-0.5 (base=0.5-0.5=0 → miss), att2 has modifier=0.5 → effective=1.0 → guaranteed."""
        battle, att1, att2, defender = self._make_multi_battle()
        defender.artifacts = ["ART"]

        att1.effects["artifact_steal_victory_modifier"] = -0.5   # effective = 0.5 - 0.5 = 0.0
        att2.effects["artifact_steal_victory_modifier"] = 0.5    # effective = 0.5 + 0.5 = 1.0

        svc = self._make_multi_svc({10: att1, 11: att2}, base_victory=0.5)

        stolen, *_ = _apply_artifact_steal(battle, svc, attacker_won=True)

        # att1 misses (effective=0), att2 steals (effective=1.0)
        assert stolen == [("ART", 11)]
        assert "ART" in att2.artifacts
        assert "ART" not in att1.artifacts

    def test_only_one_attacker_gets_the_artifact(self):
        """When both have guaranteed chance, exactly one of them takes the artifact."""
        battle, att1, att2, defender = self._make_multi_battle()
        defender.artifacts = ["ART"]

        svc = self._make_multi_svc({10: att1, 11: att2}, base_victory=1.0)

        stolen, *_ = _apply_artifact_steal(battle, svc, attacker_won=True)

        assert len(stolen) == 1
        assert att1.artifacts + att2.artifacts == ["ART"]
