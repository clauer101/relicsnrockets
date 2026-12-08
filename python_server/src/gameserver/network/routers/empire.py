"""Empire router — /api/empire/*, /api/empires, /api/map/*, /api/era-map."""
from __future__ import annotations

import logging
from typing import Any, Optional, TYPE_CHECKING

from fastapi import APIRouter, Depends, Request
from slowapi import Limiter

from gameserver.network.jwt_auth import get_current_uid
from gameserver.engine.global_state import (
    get_season_number, get_season_title,
    get_next_season_start, get_next_season_leadtime, get_next_season_title,
    is_season_reset_triggered,
)
from gameserver.models.hex import HexCoord
from gameserver.models.tile_types import NON_TOWER_TILE_TYPES, tile_kind
from gameserver.network.rest_models import (
    BuildRequest,
    BuyTileRequest,
    CitizenDistribution,
    MapSaveBody,
    MoveBuildingRequest,
    MoveTowerRequest,
    ChooseRulerRequest,
    RulerSkillUpRequest,
    RulerAuraChoiceRequest,
    RenameEmpireRequest,
)
from gameserver.network.rest_api import (
    _stub_message,
    _is_recently_active,
    _ERA_KEYS,
    _ERA_LABELS_EN,
    _critter_groups,
    _structure_groups,
    _knowledge_groups,
    _building_groups,
)
from gameserver.network.routers.diplomacy import _alliance_status, dissolve_alliances_for_inactive
import gameserver.network.rest_api as _rest_api

log = logging.getLogger(__name__)

# Entry threshold for the eternal ranking: an empire needs more than this much
# all-time culture to appear in it at all.
ETERNAL_RANKING_MIN_CULTURE = 1_000_000.0


def _count_protected_artifacts(empire: Any) -> int:
    import datetime as _dt
    retention = empire.get_effect("artifact_retention_time", 0.0)
    if retention <= 0:
        return 0
    now = _dt.datetime.now(_dt.timezone.utc)
    count = 0
    for iid in empire.artifacts:
        acq_str = empire.artifact_acquired_at.get(iid, "")
        if not acq_str:
            continue
        try:
            age = (now - _dt.datetime.fromisoformat(acq_str)).total_seconds()
            if age < retention:
                count += 1
        except Exception:
            pass
    return count

if TYPE_CHECKING:
    from gameserver.main import Services


def _build_end_rally_info_for_era_map(gc: Any, empire_service: Any = None) -> dict[str, Any]:
    from gameserver.engine.global_state import (
        get_end_criterion_activated, is_end_rally_active, end_rally_seconds_remaining,
        get_end_criterion_empire_uid, get_end_criterion_empire_name,
    )
    from gameserver.network.rest_api import _item_names, culture_leader_names
    if gc is None:
        return {"active": False, "effects": {}, "duration": 0.0, "end_criterion": "", "end_criterion_name": ""}
    active = is_end_rally_active(gc)
    activated = get_end_criterion_activated()
    leader_names = culture_leader_names(empire_service)
    return {
        "active": active,
        "effects": dict(gc.end_rally_effects),
        "duration": gc.end_rally_duration,
        "end_criterion": gc.end_criterion,
        "end_criterion_name": _item_names.get(gc.end_criterion, gc.end_criterion),
        "seconds_remaining": round(end_rally_seconds_remaining(gc), 0),
        "activated_at": activated.isoformat() if activated else None,
        "triggered_by_uid": get_end_criterion_empire_uid(),
        "triggered_by_name": get_end_criterion_empire_name(),
        # Pooled: an allied team leads as a unit, so this can name two empires.
        "culture_leader_name": " & ".join(leader_names),
        "culture_leader_names": leader_names,
    }


def make_router(services: "Services", limiter: Limiter) -> APIRouter:
    router = APIRouter()
    assert services.empire_service is not None
    empire_service = services.empire_service  # non-optional for closure narrowing

    @router.get("/api/empire/summary")
    @limiter.limit("300/minute")
    async def get_summary(request: Request, uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        from gameserver.network.handlers import handle_summary_request
        msg = _stub_message()
        resp = await handle_summary_request(msg, uid)
        if resp and services.database:
            resp["unread_messages"] = await services.database.unread_count(uid)
        return resp or {"error": "No data"}

    @router.get("/api/empire/items")
    async def get_items(uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        from gameserver.network.handlers import handle_item_request
        msg = _stub_message()
        resp = await handle_item_request(msg, uid)
        return resp or {"error": "No data"}

    @router.get("/api/empire/effect-sources")
    async def get_effect_sources(uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        from gameserver.network.handlers.auth import handle_effect_sources_request
        return handle_effect_sources_request(uid)

    @router.get("/api/empire/workshop")
    async def get_workshop(uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        from gameserver.network.handlers.economy import handle_workshop_request
        return handle_workshop_request(uid)

    @router.get("/api/empire/military")
    async def get_military(uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        from gameserver.network.handlers import handle_military_request
        msg = _stub_message()
        resp = await handle_military_request(msg, uid)
        return resp or {"error": "No data"}

    @router.get("/api/empires")
    @limiter.limit("120/minute")
    async def list_empires(request: Request, uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        """Return all known empires, ranked by culture descending.

        Mutually-allied empires are grouped into a contiguous block, ranked by
        their pooled culture; within a block members are ordered by their own
        culture descending. Each empire still reports its own culture and gets
        an `alliance_group_id` (shared by all members of its alliance, None if
        unallied) so the frontend can draw a boundary around the group, plus
        `alliance_group_culture` (the group's pooled culture total, None if
        unallied) for display next to the empire's own culture.

        Each empire also reports `ally_ruler_bonus`: that empire's ruler's
        `ally_effects` (rulers.yaml) — i.e. the bonus the viewer currently
        receives from the alliance — plus `ally_ruler_name`, the display name
        of that ruler. Both empty/blank unless mutually allied.
        """
        uid_to_user: dict[int, str] = {}
        uid_to_last_seen: dict[int, str] = {}
        uid_to_stats: dict[int, dict[str, Any]] = {}
        winner_place: dict[int, int] = {}
        past_champions: set[int] = set()
        declared_to: set[int] = set()
        declared_by: set[int] = set()
        mutual_alliances: dict[int, set[int]] = {}
        if services.database is not None:
            declared_to, declared_by = await services.database.get_alliance_declarations_for(uid)
            mutual_alliances = await services.database.get_all_mutual_alliances()
            for row in await services.database.list_users():
                uid_to_user[row["uid"]] = row["username"]
                uid_to_last_seen[row["uid"]] = row.get("last_seen", "")
            for row in await services.database.get_all_empire_stats():
                uid_to_stats[row["uid"]] = row
            all_winners = await services.database.get_season_winners()
            if all_winners:
                latest = max(w["season_number"] for w in all_winners)
                past_champions = set()
                for w in all_winners:
                    if w["season_number"] == latest:
                        winner_place[w["empire_uid"]] = w["place"]
                    elif w["place"] == 1:
                        past_champions.add(w["empire_uid"])
        connected_uids: list[int] = services.server.connected_uids if services.server else []
        _week_s = 7 * 24 * 3600
        _STAT_KEYS = [
            "attacks_won_human", "attacks_lost_human", "attacks_won_ai", "attacks_lost_ai",
            "defense_won_human", "defense_lost_human", "defense_won_ai", "defense_lost_ai",
            "critters_killed", "artifacts_stolen", "culture_won", "culture_stolen",
            "research_won", "research_stolen", "defense_gold_earned",
            "spies_sent", "longest_battle_ms",
        ]
        viewer_empire = empire_service.get(uid)
        viewer_era_idx = 1
        if viewer_empire is not None:
            viewer_era_key = empire_service.get_current_era(viewer_empire)
            viewer_era_idx = (
                empire_service._ERA_ORDER.index(viewer_era_key) + 1
                if viewer_era_key in empire_service._ERA_ORDER else 1
            )

        empires = []
        for empire in empire_service.all_empires.values():
            if empire.uid != uid and empire.uid not in uid_to_user:
                continue
            # Hide inactive accounts with 0 culture (> 1 week without login)
            if empire.uid != uid:
                culture = empire.resources.get("culture", 0.0)
                last_seen = uid_to_last_seen.get(empire.uid, "")
                if culture <= 0 and not _is_recently_active(last_seen, _week_s):
                    if services.database is not None:
                        await dissolve_alliances_for_inactive(services, empire.uid)
                    continue
            era_key = empire_service.get_current_era(empire)
            era_idx = empire_service._ERA_ORDER.index(era_key) + 1 if era_key in empire_service._ERA_ORDER else 1
            bot_prob = (
                services.bot_detector.get_probability(empire.uid)
                if services.bot_detector else 0.5
            )
            is_bot = (
                services.bot_detector.get_is_bot(empire.uid)
                if services.bot_detector else False
            )
            empire.is_bot = is_bot  # sync back so state.yaml stays current
            stats = uid_to_stats.get(empire.uid, {})
            empire_alliance_status = _alliance_status(empire.uid, declared_to, declared_by)
            ally_ruler_bonus: dict[str, float] = {}
            ally_ruler_name = ""
            if empire_alliance_status == "allied":
                ruler_type = empire.ruler.type
                ruler_def = empire_service._rulers.get(ruler_type, {}) if ruler_type else {}
                ally_ruler_bonus = dict(ruler_def.get("ally_effects") or {})
                ally_ruler_name = empire.ruler.name or ruler_def.get("name", "") or ruler_type or ""
            # Mirrors the era-gap check in handle_new_attack: a defender at
            # most one era behind the viewer can still be attacked.
            can_attack = (
                empire.uid != uid
                and empire_alliance_status != "allied"
                and era_idx >= viewer_era_idx - 1
            )
            empires.append({
                "uid": empire.uid,
                "name": empire.name,
                "username": uid_to_user.get(empire.uid, ""),
                "culture": round(empire.resources.get("culture", 0.0), 1),
                "is_self": empire.uid == uid,
                "era": era_idx,
                "can_attack": can_attack,
                "online": empire.uid in connected_uids or _is_recently_active(uid_to_last_seen.get(empire.uid, ""), 60),
                "artifact_count": len(empire.artifacts),
                "artifact_protected_count": _count_protected_artifacts(empire),
                "bot_probability": round(bot_prob, 3),
                "is_bot": is_bot,
                "season_place": winner_place.get(empire.uid),
                "past_champion": empire.uid in past_champions,
                "alliance_status": empire_alliance_status,
                # This empire's ruler's ally_effects — what the viewer receives
                # from the alliance, if allied. Empty dict otherwise.
                "ally_ruler_bonus": ally_ruler_bonus,
                # Display name of that ruler (e.g. "Lucien Duskbane"), empty if unallied.
                "ally_ruler_name": ally_ruler_name,
                **{k: stats.get(k, 0) for k in _STAT_KEYS},
            })

        # Group mutually-allied empires into connected clusters so allies are
        # ranked and listed as a contiguous block (pooled culture for ranking).
        from gameserver.util.alliance_grouping import group_by_pooled_culture

        empire_by_uid = {e["uid"]: e for e in empires}
        culture_by_uid = {u: float(e.get("culture") or 0) for u, e in empire_by_uid.items()}
        groups = group_by_pooled_culture(culture_by_uid, mutual_alliances)

        group_id_of: dict[int, int] = {}
        for gid, group in enumerate(groups):
            for u in group:
                group_id_of[u] = gid

        for e in empires:
            group = groups[group_id_of[e["uid"]]]
            is_allied_group = len(group) > 1
            e["alliance_group_id"] = group_id_of[e["uid"]] if is_allied_group else None
            e["alliance_group_culture"] = (
                round(sum(culture_by_uid[u] for u in group), 1) if is_allied_group else None
            )

        empires = [empire_by_uid[u] for group in groups for u in group]
        return {"empires": empires}

    @router.get("/api/empires/eternal")
    @limiter.limit("60/minute")
    async def eternal_ranking(request: Request, uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        """Return the all-time culture ranking across every season.

        Culture from all finished seasons (read from the archived
        ``results/season<N>/state.yaml`` snapshots) is summed with the culture
        the empire holds in the currently running season. Every uid that ever
        scored culture is ranked, including accounts that no longer exist —
        ``users.uid`` is AUTOINCREMENT, so a uid is never reused and always
        refers to the same player.

        A season counts as soon as its empires are wiped, so the table picks
        up the finished season during the transition rather than only when
        the next one starts. ``current_season`` then names the season the
        ``current_culture`` column is filling up — the one about to start.

        ``seasons_played`` counts only seasons the empire scored culture in.

        Only empires above ``ETERNAL_RANKING_MIN_CULTURE`` are listed, and
        ranks run 1..n over that qualifying set; the threshold is reported as
        ``min_culture`` so clients need not hardcode it.

        Mutually-allied empires are NOT pooled here (unlike ``/api/empires``):
        alliances are a per-season construct and the archives carry none.
        """
        import asyncio
        import functools

        from gameserver.engine.ai_service import AI_UID
        from gameserver.persistence import season_archive

        from gameserver.engine.global_state import is_season_wipe_done

        current_season = get_season_number()
        # The counter only advances when the next season starts, days after
        # the running one ended. Once the empires are wiped the current
        # season is over and its snapshot belongs in the table — before that
        # it must not count, the live empires still hold that culture.
        current_season_ended = is_season_wipe_done()
        # Cold path parses a few hundred KB of YAML per archived season — keep
        # it off the event loop. Warm calls hit the module cache and return
        # immediately.
        seasons = await asyncio.get_running_loop().run_in_executor(
            None,
            functools.partial(
                season_archive.load_finished_seasons,
                current_season,
                current_season_ended=current_season_ended,
            ),
        )

        past_culture: dict[int, float] = {}
        seasons_scored: dict[int, int] = {}
        archive_name: dict[int, str] = {}
        bots: set[int] = set()
        for season in seasons:  # oldest first — later names overwrite earlier ones
            for season_uid, culture in season.culture_by_uid.items():
                past_culture[season_uid] = past_culture.get(season_uid, 0.0) + culture
                if culture > 0:
                    seasons_scored[season_uid] = seasons_scored.get(season_uid, 0) + 1
                name = season.name_by_uid.get(season_uid, "")
                if name:
                    archive_name[season_uid] = name
            bots |= season.bots

        current_culture: dict[int, float] = {}
        live_name: dict[int, str] = {}
        for empire in empire_service.all_empires.values():
            if empire.uid == AI_UID:
                continue
            current_culture[empire.uid] = empire.resources.get("culture", 0.0)
            live_name[empire.uid] = empire.name
            if empire.is_bot:
                bots.add(empire.uid)

        account_name: dict[int, str] = {}
        if services.database is not None:
            for row in await services.database.list_users():
                account_name[row["uid"]] = row.get("empire_name") or row.get("username") or ""

        rows: list[dict[str, Any]] = []
        for ranked_uid in set(past_culture) | set(current_culture):
            past = past_culture.get(ranked_uid, 0.0)
            current = current_culture.get(ranked_uid, 0.0)
            total = past + current
            if total <= ETERNAL_RANKING_MIN_CULTURE:
                continue
            name = (
                live_name.get(ranked_uid)
                or account_name.get(ranked_uid)
                or archive_name.get(ranked_uid)
                or f"Empire {ranked_uid}"
            )
            rows.append({
                "uid": ranked_uid,
                "name": name,
                "total_culture": round(total, 1),
                "current_culture": round(current, 1),
                # Seasons the empire actually scored in. An empire registered
                # but sitting at 0 — every empire right after a season wipe —
                # does not make the running season count.
                "seasons_played": seasons_scored.get(ranked_uid, 0) + (1 if current > 0 else 0),
                "is_self": ranked_uid == uid,
                "is_bot": ranked_uid in bots,
            })

        rows.sort(key=lambda r: r["total_culture"], reverse=True)
        self_rank = None
        for rank, row in enumerate(rows, start=1):
            row["rank"] = rank
            if row["is_self"]:
                self_rank = rank

        # From a player's point of view the "current" column is whatever season
        # they are playing into: while the wipe has already happened, that is
        # the one about to start, not the archived one the counter still names.
        return {
            "current_season": current_season + 1 if current_season_ended else current_season,
            "current_season_title": (
                get_next_season_title() if current_season_ended else get_season_title()
            ),
            "seasons": [{"number": s.season_number, "title": s.season_title} for s in seasons],
            "self_uid": uid,
            "self_rank": self_rank,
            "total": len(rows),
            "min_culture": ETERNAL_RANKING_MIN_CULTURE,
            "ranking": rows,
        }

    @router.post("/api/empire/build")
    @limiter.limit("60/minute")
    async def build_item(request: Request, body: BuildRequest, uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        from gameserver.network.handlers import handle_new_item
        msg = _stub_message(iid=body.iid, q=body.q, r=body.r)
        resp = await handle_new_item(msg, uid)
        return resp or {"success": False, "error": "No response"}

    @router.get("/api/empire/building/spots")
    @limiter.limit("120/minute")
    async def building_spots(request: Request, iid: str, uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        from gameserver.network.handlers import handle_building_spots
        resp = await handle_building_spots(_stub_message(iid=iid), uid)
        return resp or {"success": False, "error": "No response"}

    @router.post("/api/empire/building/move")
    @limiter.limit("60/minute")
    async def move_building(request: Request, body: MoveBuildingRequest, uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        from gameserver.network.handlers import handle_building_move
        resp = await handle_building_move(_stub_message(iid=body.iid, q=body.q, r=body.r), uid)
        return resp or {"success": False, "error": "No response"}

    @router.get("/api/empire/tower/spots")
    @limiter.limit("120/minute")
    async def tower_spots(
        request: Request, q: Optional[int] = None, r: Optional[int] = None, iid: str = "",
        uid: int = Depends(get_current_uid),
    ) -> dict[str, Any]:
        """Spots of a placed tower (q, r) to move it, or of a new tower (iid)."""
        from gameserver.network.handlers import handle_tower_spots
        resp = await handle_tower_spots(_stub_message(q=q, r=r, iid=iid), uid)
        return resp or {"success": False, "error": "No response"}

    @router.post("/api/empire/tower/move")
    @limiter.limit("60/minute")
    async def move_tower(request: Request, body: MoveTowerRequest, uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        from gameserver.network.handlers import handle_tower_move
        msg = _stub_message(from_q=body.from_q, from_r=body.from_r, q=body.q, r=body.r)
        resp = await handle_tower_move(msg, uid)
        return resp or {"success": False, "error": "No response"}

    @router.delete("/api/empire/build")
    @limiter.limit("30/minute")
    async def cancel_build(request: Request, uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        empire = services.empire_service.all_empires.get(uid) if services.empire_service else None
        if empire is None:
            return {"success": False, "error": "Empire not found"}
        if not empire.build_queue:
            return {"success": False, "error": "No active build"}
        empire.build_queue = None
        return {"success": True}

    @router.delete("/api/empire/research")
    @limiter.limit("30/minute")
    async def cancel_research(request: Request, uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        empire = services.empire_service.all_empires.get(uid) if services.empire_service else None
        if empire is None:
            return {"success": False, "error": "Empire not found"}
        if not empire.research_queue:
            return {"success": False, "error": "No active research"}
        empire.research_queue = None
        return {"success": True}

    @router.post("/api/empire/citizen/upgrade")
    async def citizen_upgrade(uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        from gameserver.network.handlers import handle_citizen_upgrade
        msg = _stub_message()
        resp = await handle_citizen_upgrade(msg, uid)
        return resp or {"success": False, "error": "No response"}

    @router.post("/api/empire/rename")
    async def rename_empire(body: RenameEmpireRequest, uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        name = body.name.strip()
        if len(name) < 3:
            return {"success": False, "error": "Name must be at least 3 characters"}
        if len(name) > 40:
            return {"success": False, "error": "Name too long (max 40 characters)"}
        empire = services.empire_service.all_empires.get(uid) if services.empire_service else None
        if empire is None:
            return {"success": False, "error": "Empire not found"}
        empire.name = name
        log.info("Empire renamed: uid=%d new_name=%r", uid, name)
        return {"success": True}

    @router.put("/api/empire/citizen")
    async def change_citizen(body: CitizenDistribution, uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        from gameserver.network.handlers import handle_change_citizen
        msg = _stub_message(citizens=body.model_dump())
        resp = await handle_change_citizen(msg, uid)
        return resp or {"success": False, "error": "No response"}

    @router.get("/api/map")
    async def load_map(uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        from gameserver.network.handlers import handle_map_load_request
        msg = _stub_message()
        resp = await handle_map_load_request(msg, uid)
        return resp or {"tiles": {}}

    @router.put("/api/map")
    async def save_map(body: MapSaveBody, uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        from gameserver.network.handlers import handle_map_save_request
        from gameserver.models.messages import MapSaveRequest
        msg = MapSaveRequest(type="map_save_request", sender=uid, tiles=body.tiles)
        resp = await handle_map_save_request(msg, uid)
        return resp or {"success": False, "error": "No response"}

    @router.post("/api/map/buy-tile")
    async def buy_tile(body: BuyTileRequest, uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        from gameserver.network.handlers import handle_buy_tile_request
        msg = _stub_message(q=body.q, r=body.r)
        resp = await handle_buy_tile_request(msg, uid)
        return resp or {"success": False, "error": "No response"}

    @router.get("/api/era-map")
    async def get_era_map() -> dict[str, Any]:
        """Return era order + per-era item IIDs for all categories (no auth required)."""
        gc = services.empire_service._gc if services.empire_service else None
        su = gc.structure_upgrades if gc else None
        cu = gc.critter_upgrades if gc else None
        return {
            "eras": _ERA_KEYS,
            "labels_en": _ERA_LABELS_EN,
            "critters":   _critter_groups,
            "structures": _structure_groups,
            "knowledge":  _knowledge_groups,
            "buildings":  _building_groups,
            "era_effects": _rest_api._era_effects_data,
            "end_rally": _build_end_rally_info_for_era_map(gc, services.empire_service),
            "structure_upgrade_def": {
                "damage": su.damage, "range": su.range, "reload": su.reload,
                "effect_duration": su.effect_duration, "effect_value": su.effect_value,
            } if su else {},
            "critter_upgrade_def": {
                "health": cu.health, "speed": cu.speed, "armour": cu.armour,
            } if cu else {},
            "item_upgrade_base_costs": gc.item_upgrade_base_costs if gc else [],
            "wave_era_costs": gc.prices.wave_era_costs if gc else [],
            "critter_slot_params": {"u": gc.prices.critter_slot.u, "y": gc.prices.critter_slot.y, "z": gc.prices.critter_slot.z, "v": gc.prices.critter_slot.v} if gc else {},
            "season_number": get_season_number(),
            "season_title": get_season_title(),
            "next_season_start": get_next_season_start(),
            "next_season_leadtime": get_next_season_leadtime(gc.season_leadtime) if gc else "",
            "next_season_title": get_next_season_title(),
            "game_frozen": is_season_reset_triggered(),
        }

    @router.post("/api/empire/ruler/skill-up")
    async def ruler_skill_up(body: RulerSkillUpRequest, uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        skill = body.skill
        empire = empire_service.get(uid)
        if empire is None:
            return {"success": False, "error": "Empire not found"}
        ruler = empire.ruler
        level = empire_service.ruler_level_from_xp(ruler.xp)
        from gameserver.engine.ruler_skills import skill_up_state
        state = skill_up_state(level, {"q": ruler.q, "w": ruler.w, "e": ruler.e, "r": ruler.r}, skill)
        if not state.can:
            return {"success": False, "error": state.error}
        current = getattr(ruler, skill)
        setattr(ruler, skill, current + 1)
        # Pay out one-shot lump sums from the newly reached skill level
        ruler_def = empire_service._rulers.get(ruler.type, {})
        new_level_list: list[dict[str, object]] = ruler_def.get(skill, [])
        if current < len(new_level_list):  # current = old level = index of new level
            lvl_fx = new_level_list[current]
            gold_lump = float(lvl_fx.get("gold_lump_sum_on_skill_up", 0.0))
            culture_lump = float(lvl_fx.get("culture_lump_sum_on_skill_up", 0.0))
            if gold_lump > 0:
                empire.resources["gold"] = empire.resources.get("gold", 0.0) + gold_lump
            if culture_lump > 0:
                empire.resources["culture"] = empire.resources.get("culture", 0.0) + culture_lump
        empire_service.recalculate_effects(empire)
        return {"success": True}

    @router.post("/api/empire/ruler/choose")
    async def choose_ruler(body: ChooseRulerRequest, uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        empire = empire_service.get(uid)
        if empire is None:
            return {"success": False, "error": "Empire not found"}
        if empire.ruler.type:
            return {"success": False, "error": "Ruler already chosen"}
        if empire.get_effect("ruler_unlock", 0) <= 0:
            return {"success": False, "error": "Ruler not yet unlocked — research the required knowledge first"}
        rulers = empire_service._rulers if empire_service else {}
        if body.ruler_iid not in rulers:
            return {"success": False, "error": "Unknown ruler"}
        ruler_def = rulers[body.ruler_iid]
        empire.ruler.type = body.ruler_iid
        empire.ruler.name = ruler_def.get("name", body.ruler_iid)
        return {"success": True}

    @router.get("/api/empire/rulers")
    @limiter.limit("60/minute")
    async def public_rulers(request: Request) -> dict[str, Any]:
        """Ruler catalog — **intentionally unauthenticated**.

        The landing page renders the roster before anyone can log in, so it
        cannot use the authenticated `/api/empire/items`. Same builder as that
        endpoint (`handlers.economy.build_rulers_catalog`), so the public page
        and the in-game codex can never disagree.

        Exposes only static game-config data from `rulers.yaml` — no player or
        empire state. Sits under the already-whitelisted `/api/empire/` nginx
        prefix, so no nginx change is needed.
        """
        from gameserver.network.handlers.economy import build_rulers_catalog
        return {"rulers": build_rulers_catalog(empire_service._rulers if empire_service else {})}

    @router.post("/api/empire/ruler/change")
    async def change_ruler(body: ChooseRulerRequest, uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        """Atomically replace the current ruler with a different one.

        Combines dismiss + choose in one call so the empire is never left
        ruler-less: every rejection path returns *before* the old ruler is
        touched. `choose_ruler` cannot do this itself — it refuses while a
        ruler is set — which is why the old client had to dismiss first and
        could strand a player who then backed out of the picker.

        The frontend shows the ruler catalog first and only calls this on
        confirm (`web/js/views/status.js::showChooseRulerOverlay`), so
        cancelling or closing the picker leaves the existing ruler intact.
        """
        empire = empire_service.get(uid)
        if empire is None:
            return {"success": False, "error": "Empire not found"}
        if empire.ruler.r > 0:
            return {"success": False, "error": "Ruler cannot be changed once the R skill has been upgraded"}
        if empire.get_effect("ruler_unlock", 0) <= 0:
            return {"success": False, "error": "Ruler not yet unlocked — research the required knowledge first"}
        rulers = empire_service._rulers if empire_service else {}
        if body.ruler_iid not in rulers:
            return {"success": False, "error": "Unknown ruler"}
        if body.ruler_iid == empire.ruler.type:
            return {"success": False, "error": "That ruler is already active"}

        # Past this point nothing can fail — only now is the old ruler discarded.
        old_ruler_type = empire.ruler.type
        ruler_def = rulers[body.ruler_iid]
        from gameserver.models.empire import Ruler
        empire.ruler = Ruler(
            type=body.ruler_iid,
            name=ruler_def.get("name", body.ruler_iid),
        )
        if old_ruler_type:
            for army in empire.armies:
                for wave in army.waves:
                    if wave.iid == old_ruler_type:
                        wave.iid = "SLAVE"
        # XP, level and skill points are reset above; drop the old ruler's
        # skill effects from empire.effects to match.
        empire_service.recalculate_effects(empire)
        return {"success": True}

    @router.post("/api/empire/ruler/aura-choice")
    async def ruler_aura_choice(body: RulerAuraChoiceRequest, uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        empire = empire_service.get(uid)
        if empire is None:
            return {"success": False, "error": "Empire not found"}
        ruler_type = empire.ruler.type
        if not ruler_type:
            return {"success": False, "error": "No ruler selected"}
        choice = body.aura_effect
        if choice and choice not in empire_service._gc.ruler_aura_effects:
            return {"success": False, "error": f"Invalid aura effect: {choice}"}
        empire.ruler.aura_choice = choice
        return {"success": True}

    @router.get("/api/map/neighbors")
    async def map_neighbors(
        uid: int = Depends(get_current_uid),
        q0: int | None = None,
        r0: int | None = None,
        q1: int | None = None,
        r1: int | None = None,
        spectating: int = 0,
        defender_uid: int | None = None,
    ) -> dict[str, Any]:
        """Return non-owned tiles within the fog radius of the empire border.

        When viewport bounds ``(q0,r0)-(q1,r1)`` (defender-local axial coords)
        are supplied, only tiles inside that rectangle are returned, so the
        payload stays bounded regardless of territory size or fog radius.
        Owner lookup uses the shared world tile index (O(1) per tile) instead
        of rescanning every empire.
        """
        lookup_uid = defender_uid if spectating and defender_uid is not None else uid
        empire = empire_service.get(lookup_uid)
        if not empire or not empire.hex_map:
            return {"neighbor_tiles": []}

        own_keys: set[str] = set(empire.hex_map.keys())
        own_coords = {HexCoord(*map(int, k.split(","))) for k in own_keys}

        # Border = own tiles that have ≥1 non-own neighbor
        border: set[HexCoord] = set()
        for c in own_coords:
            for nb in c.neighbors():
                if f"{nb.q},{nb.r}" not in own_keys:
                    border.add(c)
                    break

        gc = services.empire_service._gc if services.empire_service else None
        from gameserver.util.effects import MAP_VISION_RADIUS_OFFSET
        if spectating:
            radius = 0
        else:
            base_radius = gc.base_map_vision_radius if gc else 1
            vision_offset = int(empire.effects.get(MAP_VISION_RADIUS_OFFSET, 0))
            radius = base_radius + vision_offset

        # Strict viewport rect (defender-local). Missing → fall back to the
        # territory bounding box padded by the fog radius.
        if q0 is not None and r0 is not None and q1 is not None and r1 is not None:
            lo_q, hi_q = min(q0, q1), max(q0, q1)
            lo_r, hi_r = min(r0, r1), max(r0, r1)
        else:
            qs = [c.q for c in own_coords]
            rs = [c.r for c in own_coords]
            lo_q, hi_q = min(qs) - radius, max(qs) + radius
            lo_r, hi_r = min(rs) - radius, max(rs) + radius

        # BFS is clipped to the viewport padded by `radius`. Any tile within
        # `radius` of the border that lands in the viewport stays reachable
        # via a shortest path inside this region, so cost is O((vp+radius)²)
        # rather than O(radius² · territory).
        blo_q, bhi_q = lo_q - radius, hi_q + radius
        blo_r, bhi_r = lo_r - radius, hi_r + radius

        def _in_bfs(c: HexCoord) -> bool:
            return blo_q <= c.q <= bhi_q and blo_r <= c.r <= bhi_r

        visible: set[HexCoord] = set()
        frontier = {c for c in border if _in_bfs(c)}
        for _ in range(radius):
            next_frontier: set[HexCoord] = set()
            for c in frontier:
                for nb in c.neighbors():
                    if nb in visible or not _in_bfs(nb):
                        continue
                    if f"{nb.q},{nb.r}" in own_keys:
                        continue
                    visible.add(nb)
                    next_frontier.add(nb)
            frontier = next_frontier

        world_owner = empire_service.world_tile_owner()

        # Build a lookup: owner_uid → hex_map for structure rendering
        uid_to_empire = {e.uid: e for e in empire_service.all_empires.values()}

        result = []
        for c in visible:
            if not (lo_q <= c.q <= hi_q and lo_r <= c.r <= hi_r):
                continue
            owner_uid = world_owner.get((c.q, c.r))
            if owner_uid == uid:
                owner_uid = None
            # Include tile type if we can look it up from the owner's hex_map
            iid = None
            tile_type = None
            if owner_uid is not None:
                owner_emp = uid_to_empire.get(owner_uid)
                if owner_emp:
                    tile_val = owner_emp.hex_map.get(f"{c.q},{c.r}")
                    if isinstance(tile_val, dict):
                        tile_type = tile_val.get("type")
                        iid = tile_val.get("iid") or tile_type
                    elif isinstance(tile_val, str):
                        tile_type = tile_val
                        iid = tile_val
            result.append({"q": c.q, "r": c.r, "uid": owner_uid, "iid": iid, "tile_type": tile_type})

        # Compute paths for all visible enemy empires
        from gameserver.engine.hex_pathfinding import find_path_from_spawn_to_castle
        visible_uids = {r["uid"] for r in result if r["uid"] is not None}
        enemy_paths = {}
        for euid in visible_uids:
            owner_emp = uid_to_empire.get(euid)
            if not owner_emp:
                continue
            normalized: dict[str, str] = {}
            for k, v in owner_emp.hex_map.items():
                if isinstance(v, dict):
                    tile_type = v.get("type")
                    normalized[k] = tile_type if isinstance(tile_type, str) else ""
                else:
                    normalized[k] = v
            path = find_path_from_spawn_to_castle(normalized)
            if path:
                enemy_paths[euid] = [{"q": c.q, "r": c.r} for c in path]

        return {"neighbor_tiles": result, "vision_radius": radius, "enemy_paths": enemy_paths}

    @router.get("/api/global-map")
    async def global_map(
        q0: int | None = None,
        r0: int | None = None,
        q1: int | None = None,
        r1: int | None = None,
    ) -> dict[str, Any]:
        """Return empires with their hex_map tiles, offset to world spawn pos.

        When world-space bounds ``(q0,r0)-(q1,r1)`` are supplied only tiles
        inside that rectangle are returned, keeping the payload bounded for
        large worlds; empires with no tile in view are omitted.
        """
        clip = (
            q0 is not None and r0 is not None
            and q1 is not None and r1 is not None
        )
        if clip:
            assert q0 is not None and r0 is not None
            assert q1 is not None and r1 is not None
            lo_q, hi_q = min(q0, q1), max(q0, q1)
            lo_r, hi_r = min(r0, r1), max(r0, r1)

        result = []
        for empire in empire_service.all_empires.values():
            tiles = []
            castle_q, castle_r = 0, 0
            for key, tile_type in empire.hex_map.items():
                try:
                    wq, wr = (int(v) for v in key.split(","))
                except (ValueError, AttributeError):
                    continue
                if tile_kind(tile_type) == "castle":
                    castle_q, castle_r = wq, wr
                if clip and not (lo_q <= wq <= hi_q and lo_r <= wr <= hi_r):
                    continue
                tiles.append({"q": wq, "r": wr, "type": tile_type})
            if tiles:
                result.append({
                    "uid": empire.uid,
                    "name": empire.name,
                    "origin": {"q": castle_q, "r": castle_r},
                    "tiles": tiles,
                })
        return {"empires": result}

    @router.get("/api/season-results")
    async def get_season_results(uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        """Return end-of-season leaderboard stats for all player empires."""
        from gameserver.engine.ai_service import AI_UID
        import math

        upgrades = empire_service._upgrades.items  # iid → ItemDetails

        results: list[dict[str, Any]] = []
        for e in empire_service.all_empires.values():
            if e.uid == AI_UID:
                continue

            # Tower gold: sum gold costs of all structures placed on the hex map
            # hex_map values are plain strings (the IID / tile type)
            tower_gold = 0.0
            for tile_val in e.hex_map.values():
                iid = tile_val.get("type") if isinstance(tile_val, dict) else tile_val
                if iid and iid not in NON_TOWER_TILE_TYPES and iid in upgrades:
                    tower_gold += upgrades[iid].costs.get("gold", 0.0)

            # Army gold: sum critter value × estimated critter count per wave
            army_gold = 0.0
            for army in e.armies:
                for wave in army.waves:
                    item = upgrades.get(wave.iid)
                    if item:
                        slot_cost = item.slots if item.slots > 0 else 1.0
                        count = math.floor(wave.slots / slot_cost)
                        army_gold += item.value * count

            # Workshop: total gold invested (base_cost × Σn² for n=1..N per item)
            costs_list = empire_service._gc.item_upgrade_base_costs if empire_service._gc else []
            from gameserver.models.items import ItemType as _ItemType
            workshop_gold = 0.0
            max_tower_upgrade_sum = 0
            max_tower_upgrade_name = ""
            max_critter_upgrade_sum = 0
            max_critter_upgrade_name = ""
            for iid, stats in e.item_upgrades.items():
                n = sum(stats.values())
                if n <= 0:
                    continue
                era_idx = empire_service._item_era_index.get(iid, 0)
                base_cost = costs_list[era_idx] if era_idx < len(costs_list) else (costs_list[-1] if costs_list else 0.0)
                workshop_gold += base_cost * n * (n + 1) * (2 * n + 1) / 6
                item_def = upgrades.get(iid)
                if item_def is not None:
                    if item_def.item_type == _ItemType.STRUCTURE and n > max_tower_upgrade_sum:
                        max_tower_upgrade_sum = n
                        max_tower_upgrade_name = item_def.name or iid
                    elif item_def.item_type == _ItemType.CRITTER and n > max_critter_upgrade_sum:
                        max_critter_upgrade_sum = n
                        max_critter_upgrade_name = item_def.name or iid


            # Research: total effort and count of completed knowledge items
            completed_knowledge = [iid for iid, v in e.knowledge.items() if v == 0.0 and iid in upgrades]
            research_effort = sum(upgrades[iid].effort for iid in completed_knowledge)
            research_count = len(completed_knowledge)

            # Buildings: total effort and count of completed buildings
            completed_buildings = [iid for iid, v in e.buildings.items() if v == 0.0 and iid in upgrades]
            buildings_effort = sum(upgrades[iid].effort for iid in completed_buildings)
            buildings_count = len(completed_buildings)

            # Tile count: non-void, non-empty tiles (actual owned territory)
            tile_count = sum(
                1 for v in e.hex_map.values()
                if (v.get("type") if isinstance(v, dict) else v) not in ("void", "empty", None, "")
            )

            results.append({
                "uid": e.uid,
                "name": e.name,
                "culture": round(e.resources.get("culture", 0.0), 1),
                "artifacts": len(e.artifacts),
                "tower_gold": round(tower_gold, 1),
                "army_gold": round(army_gold, 1),
                "tile_count": tile_count,
                "workshop_gold": round(workshop_gold),
                "max_tower_upgrade_sum": max_tower_upgrade_sum,
                "max_tower_upgrade_name": max_tower_upgrade_name,
                "max_critter_upgrade_sum": max_critter_upgrade_sum,
                "max_critter_upgrade_name": max_critter_upgrade_name,
                "research_effort": round(research_effort),
                "research_count": research_count,
                "buildings_effort": round(buildings_effort),
                "buildings_count": buildings_count,
            })

        results.sort(
            key=lambda x: x["culture"] if isinstance(x["culture"], (int, float)) else 0.0,
            reverse=True,
        )

        era_firsts: list[dict[str, Any]] = []
        mutual_alliances: dict[int, set[int]] = {}
        # Merge runtime stats and supplemental data into each result.
        if services.database is not None:
            mutual_alliances = await services.database.get_all_mutual_alliances()
            all_stats = await services.database.get_all_empire_stats()
            stats_by_uid = {row["uid"]: row for row in all_stats}
            hold_rows = await services.database.get_longest_artifact_hold_per_uid()
            hold_by_uid = {row["uid"]: row["longest_hold_secs"] for row in hold_rows}
            era_firsts = await services.database.get_era_firsts()
            longest_single_holds = await services.database.get_longest_single_artifact_holds()
            runtime_fields = [
                "critters_killed", "towers_placed", "towers_sold",
                "spies_sent", "artifacts_stolen", "defense_gold_earned",
                "culture_stolen", "research_stolen", "culture_won", "research_won",
                "longest_battle_ms", "first_era_reached", "peak_artifacts_held",
                "attacks_won_human", "attacks_lost_human",
                "attacks_won_ai", "attacks_lost_ai",
                "defense_won_human", "defense_lost_human",
                "defense_won_ai", "defense_lost_ai",
                "critter_upgrade_levels", "tower_upgrade_levels",
                "peak_army_cost",
                "peak_incoming_attacks", "peak_incoming",
            ]
            for r in results:
                row = stats_by_uid.get(r["uid"]) or {}
                for f in runtime_fields:
                    r[f] = row.get(f, 0) or 0
                r["attacks_sent_human"] = (r["attacks_won_human"] or 0) + (r["attacks_lost_human"] or 0)
                r["attacks_received_human"] = (r["defense_won_human"] or 0) + (r["defense_lost_human"] or 0)
                r["longest_artifact_hold_secs"] = round(hold_by_uid.get(r["uid"], 0) or 0)

        longest_single_artifact_holds: list[dict[str, Any]] = []
        for hold_row in longest_single_holds:
            hold_uid = hold_row["uid"]
            hold_iid = hold_row["artifact_iid"]
            holder = empire_service.all_empires.get(hold_uid)
            item_def = upgrades.get(hold_iid)
            longest_single_artifact_holds.append({
                "uid": hold_uid,
                "empire_name": holder.name if holder is not None else f"uid:{hold_uid}",
                "artifact_iid": hold_iid,
                "artifact_name": item_def.name if item_def is not None else hold_iid,
                "held_secs": round(hold_row["held_secs"]),
            })

        # Podium places are pooled by mutual alliance: an allied pair is ranked
        # on their combined culture and occupies a place together, mirroring
        # the live leaderboard grouping in list_empires(). An unallied empire
        # is ranked on its own culture and takes a place alone whenever it
        # outscores a team.
        from gameserver.util.alliance_grouping import group_by_pooled_culture

        culture_by_uid: dict[int, float] = {r["uid"]: r["culture"] for r in results}
        name_by_uid: dict[int, str] = {r["uid"]: r["name"] for r in results}
        podium_groups = group_by_pooled_culture(culture_by_uid, mutual_alliances)
        season_podium = [
            {
                "place": place,
                "pooled_culture": round(sum(culture_by_uid[u] for u in group), 1),
                "members": [
                    {"uid": u, "name": name_by_uid[u], "culture": culture_by_uid[u]}
                    for u in group
                ],
            }
            for place, group in enumerate(podium_groups[:3], start=1)
        ]

        from gameserver.util.eras import ERA_ORDER as _ERA_ORDER_LIST
        return {
            "season_number": get_season_number(),
            "season_title": get_season_title(),
            "next_season_start": get_next_season_start(),
            "empires": results,
            "season_podium": season_podium,
            "era_firsts": era_firsts,
            "era_order": _ERA_ORDER_LIST,
            "longest_single_artifact_holds": longest_single_artifact_holds,
        }

    @router.get("/api/empire/trophies")
    async def get_trophies(uid: int = Depends(get_current_uid)) -> dict[str, Any]:
        """Return all trophies: earned (with timestamp) and unearned (condition info)."""
        if services.trophy_service is None:
            return {"trophies": []}
        empire = empire_service.get(uid)
        # Snapshot check so ruler_level / path_length / era_firsts / meta trophies
        # get evaluated even without a recent battle.
        if empire is not None:
            newly_awarded = await services.trophy_service.check_and_award(uid, empire)
            if newly_awarded:
                empire_service.recalculate_effects(empire)
        earned_rows = await services.trophy_service.get_trophy_rows(uid, empire)
        earned_iids = {r["iid"] for r in earned_rows}
        progress = await services.trophy_service.get_condition_progress_all(uid, empire)

        from gameserver.models.items import ItemType
        all_trophies = [
            item for item in empire_service._upgrades.items.values()
            if item.item_type == ItemType.TROPHY
        ]

        result = []
        for trophy in all_trophies:
            earned_row = next((r for r in earned_rows if r["iid"] == trophy.iid), None)
            current, target = progress.get(trophy.iid, (0.0, 1.0))
            result.append({
                "iid": trophy.iid,
                "name": trophy.name,
                "image": trophy.image,
                "description": trophy.description,
                "effects": trophy.effects,
                "condition": trophy.condition,
                "earned": trophy.iid in earned_iids,
                "earned_at": earned_row["earned_at"] if earned_row else None,
                "season": earned_row["season"] if earned_row else None,
                "progress_current": current,
                "progress_target": target,
            })

        return {"trophies": result}

    return router
