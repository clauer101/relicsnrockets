"""Baseline obligations that apply to EVERY strategy, before the strategy planner runs.

1. Defense must never be neglected: a defensive breach triggers an immediate
   defensive action, and a minimum tower count (scaling with the bot's era) is
   maintained regardless of the active strategy.
2. Research and buildings are always pursued when queues are empty.
   Buildings prefer items with economic effects. Research prefers economic items.
3. Citizens are upgraded whenever comfortably affordable.
4. Ruler skill-ups are spent as they become available.
5. Savings goals are respected: queue filling only spends gold above an active
   goal (see bot/savings.py); the goal-owning planner bypasses the cap. An
   empire with zero passive gold income (base_gold <= 0) also bypasses the
   cap for build-queue purchases — without any income a savings goal can
   never be reached, so bootstrapping an economy building takes priority.
"""

from __future__ import annotations

import random
import time

from bot.analyzer import ERA_RANK
from bot.api_client import ApiError
from bot.army_building import pick_ruler

from .base import Action, BotContext, Option, cheapest_affordable
from .defense_frontier import FrontierDefensePlanner

_defense = FrontierDefensePlanner()

FLOOR_BASE_TOWERS = 2
FLOOR_TOWERS_PER_ERA = 2

PRIO_BREACH      = 30
PRIO_TOWER_FLOOR = 20
PRIO_BUILD_QUEUE = 15  # above all defense options (10-12), below tower floor
PRIO_RESEARCH    = 15  # same level as build
PRIO_CITIZEN     = 14
PRIO_RULER_SKILL = 13

RULER_CLAIM_GAIN  = 100.0
GAIN_ECON_ITEM    = 2.0
GAIN_PLAIN_ITEM   = 1.0
GAIN_CITIZEN      = 3.0
GAIN_RULER_SKILL  = 50.0
SKILL_RETRY_S     = 120.0   # per-skill retry after level-requirement failure

ECON_EFFECTS = (
    "gold_modifier", "gold_offset", "culture_modifier", "culture_offset",
    "research_speed_modifier", "research_speed_offset",
    "build_speed_modifier", "citizen_effect_modifier",
)

TERRAIN_TILES = {"void", "empty", "path", "spawnpoint", "castle"}


def _has_econ_effect(item: dict) -> bool:
    effects = item.get("effects") or {}
    return any(k in effects for k in ECON_EFFECTS)


def _missing_tower_knowledge(ctx: BotContext) -> str | None:
    """First unresearched knowledge requirement of an era-appropriate,
    not-yet-unlocked tower.

    A tower's era label (e.g. "iron") only means the empire's overall tech
    progress reached that era, not that every tower of that era is actually
    buildable — each tower also lists its own requirements (knowledge and/or
    buildings). Without this check the bot can research the era-defining
    knowledge and then, by sheer bad luck of the random research pool, never
    pick up the extra techs a tower needs — leaving its maze stuck on
    weaker, older towers indefinitely.

    Only knowledge requirements are handled here (queued via the research
    slot below); missing building requirements are left to the existing
    build-queue logic (block 3) to avoid the two queues fighting over the
    same item. Returns the requirement's iid, or None if every current-era
    tower is unlocked or only building requirements remain.
    """
    structures = ctx.items.get("structures", {})
    knowledge = ctx.items.get("knowledge", {})
    own_rank = ERA_RANK.get(ctx.summary.get("era", "stone"), 0)
    for item in structures.values():
        if ERA_RANK.get(item.get("era", "stone"), 0) != own_rank:
            continue
        if ctx.is_unlocked(item):
            continue
        missing = [r for r in (item.get("requirements") or []) if r not in ctx.completed]
        missing_knowledge = [r for r in missing if r in knowledge]
        if missing_knowledge:
            return missing_knowledge[0]
    return None


def _missing_main_branch_tech(ctx: BotContext) -> str | None:
    """Lowest-era not-yet-started "main" branch knowledge, or None.

    The tech tree has three branch lanes per knowledge.yaml: "main" (the
    required backbone — things like TRIBAL_LEADERSHIP, which gates the ruler
    system) and "left"/"right" (optional side branches). Without this check,
    once an empire has advanced several eras there is almost always some
    still-unresearched *current-era* tech, so the `current_era or candidates`
    fallback in the research pool below never actually falls back — an old,
    unresearched main-branch tech from an earlier era (e.g. TRIBAL_LEADERSHIP
    at neolithic while the empire is already in iron) can then never be
    picked, no matter how many cycles pass. Forcing the oldest missing main
    tech first (regardless of era) guarantees every required tech eventually
    gets researched; left/right techs stay in the normal opportunistic pool
    below and may or may not ever be picked, by design.
    """
    knowledge_catalog = ctx.items.get("knowledge", {})
    candidates = [
        (iid, it) for iid, it in knowledge_catalog.items()
        if iid not in ctx.started and (it.get("branch") or "main") == "main"
        and ctx.is_unlocked(it)
    ]
    if not candidates:
        return None
    iid, _ = min(candidates, key=lambda c: ERA_RANK.get(c[1].get("era", "stone"), 0))
    return iid


def min_towers(ctx: BotContext) -> int:
    era_rank = ERA_RANK.get(ctx.summary.get("era", "stone"), 0)
    return FLOOR_BASE_TOWERS + FLOOR_TOWERS_PER_ERA * era_rank


def placed_towers(ctx: BotContext) -> int:
    tiles = ctx.get_map().get("tiles", {})
    def _type(v):
        return v.get("type", "") if isinstance(v, dict) else str(v)
    return sum(1 for v in tiles.values() if _type(v) not in TERRAIN_TILES)


def _best_defense_option(ctx: BotContext) -> Option | None:
    options = _defense.propose_options(ctx)
    if not options:
        return None
    key = lambda o: (o.tier(), o.priority, o.base_score())  # noqa: E731
    affordable = [o for o in options if ctx.affordable_option(o)]
    return max(affordable or options, key=key)


def baseline_options(ctx: BotContext) -> list[Option]:
    """Emit baseline obligation options."""
    options: list[Option] = []

    # Growth means "invest in neither attack nor defense" — a full defense
    # loss still force-switches the active strategy to "defense" unconditionally
    # (see run_bot.py's defense_lost handling, same as during attack), but the
    # lighter reactive maze upkeep below (partial-breach response, tower floor)
    # is itself a defense investment and must not fire while growth is active.
    is_growth = ctx.strategy.get("type") == "growth"

    # 1a. Breach response
    if not is_growth and ctx.memory.get("pending_breach"):
        base = _best_defense_option(ctx)
        ctx.memory["pending_breach"] = False
        if base:
            options.append(Option(
                category="baseline", mandatory=True, priority=PRIO_BREACH,
                description=f"baseline defense (breach response): {base.description}",
                run=base.run, price=base.price, gain=base.gain,
                saves_for=base.saves_for, goal_meta=base.goal_meta,
                mutates_map=base.mutates_map))
    elif is_growth:
        ctx.memory["pending_breach"] = False

    # 1b. Tower floor
    if not is_growth:
        placed = placed_towers(ctx)
        needed = min_towers(ctx)
        if placed < needed:
            base = _best_defense_option(ctx)
            if base:
                options.append(Option(
                    category="baseline", mandatory=True, priority=PRIO_TOWER_FLOOR,
                    description=f"baseline defense (towers {placed}/{needed}): "
                                f"{base.description}",
                    run=base.run, price=base.price, gain=base.gain,
                    saves_for=base.saves_for, goal_meta=base.goal_meta,
                    mutates_map=base.mutates_map))

    # 1c. Claim ruler (free)
    ruler = ctx.summary.get("ruler") or {}
    if not ruler.get("type"):
        unlocked = float((ctx.summary.get("effects") or {}).get("ruler_unlock", 0) or 0)
        if unlocked > 0:
            iid = pick_ruler(ctx.items.get("rulers", {}))
            if iid:
                options.append(Option(
                    category="baseline", price=0.0, gain=RULER_CLAIM_GAIN,
                    description=f"baseline claim ruler {iid}",
                    run=lambda api, iid=iid: api.choose_ruler(iid)))

    # 2. Research queue — always keep something researching
    if not ctx.summary.get("research_queue"):
        # Resume paused items first (costs already paid, re-queueing is free).
        # Must still be unlocked: a paused item's other requirement can remain
        # unresearched indefinitely (e.g. STEEL needs IRON + ECONOMY; IRON done,
        # ECONOMY never started), in which case resuming it fails every tick
        # forever with no fallback — skip it and let the pool below pick
        # something actually researchable instead. The server's item catalog
        # (ctx.items) already excludes not-yet-unlocked items entirely, so an
        # iid missing from it means unmet requirements — checking membership
        # here (not ctx.is_unlocked on a `{}` fallback, which vacuously passes
        # since an empty requirements set is always a subset) is what actually
        # detects that.
        knowledge_catalog = ctx.items.get("knowledge", {})
        paused = {iid: rem for iid, rem in (ctx.summary.get("knowledge") or {}).items()
                  if rem and rem > 0 and iid in knowledge_catalog}
        if paused:
            resume_iid = min(paused, key=paused.__getitem__)  # most-progressed first
            options.append(Option(
                category="baseline", price=0.0, gain=GAIN_PLAIN_ITEM,
                mandatory=True, priority=PRIO_RESEARCH,
                description=f"baseline research (resume) {resume_iid}",
                run=lambda api, iid=resume_iid: api.build(iid)))
        else:
            # Tower-unlock requirement takes priority over the main-branch
            # backlog and the random pool below: otherwise the bot can research
            # its way into a new era and then, by chance, never pick the
            # specific techs a tower there needs — stuck defending with older,
            # weaker towers indefinitely.
            tower_req = _missing_tower_knowledge(ctx)
            # Research is free for bots — never gate on affordability, the
            # queue must always stay active.
            if tower_req is not None and tower_req not in ctx.started:
                options.append(Option(
                    category="baseline", price=0.0, gain=GAIN_PLAIN_ITEM,
                    mandatory=True, priority=PRIO_RESEARCH,
                    description=f"baseline research (tower unlock) {tower_req}",
                    run=lambda api, iid=tower_req: api.build(iid)))
                candidates = []
            else:
                # Oldest unresearched main-branch tech next: the current-era
                # preference in the random pool below never falls back to older
                # eras while the current era still has unresearched techs left
                # (near-permanent for an advanced empire), so a left-behind
                # main-branch tech from an earlier era (e.g. TRIBAL_LEADERSHIP,
                # which gates the ruler system) would otherwise never get
                # picked. Left/right branch techs are exempt by design — they
                # stay optional and only appear in the pool below.
                main_req = _missing_main_branch_tech(ctx)
                if main_req is not None:
                    options.append(Option(
                        category="baseline", price=0.0, gain=GAIN_PLAIN_ITEM,
                        mandatory=True, priority=PRIO_RESEARCH,
                        description=f"baseline research (main branch) {main_req}",
                        run=lambda api, iid=main_req: api.build(iid)))
                    candidates = []
                else:
                    candidates = [
                        (iid, it) for iid, it in knowledge_catalog.items()
                        if iid not in ctx.started and ctx.is_unlocked(it)
                    ]
            if candidates:
                own_rank = ERA_RANK.get(ctx.summary.get("era", "stone"), 0)
                current_era = [
                    c for c in candidates
                    if ERA_RANK.get(c[1].get("era", "stone"), 0) == own_rank
                ]
                pool = current_era or candidates
                econ = [c for c in pool if _has_econ_effect(c[1])]
                pool = econ or pool
                iid = random.choice(pool)[0]
                options.append(Option(
                    category="baseline", price=0.0,
                    gain=GAIN_ECON_ITEM if econ else GAIN_PLAIN_ITEM,
                    mandatory=True, priority=PRIO_RESEARCH,
                    description=f"baseline research {iid}",
                    run=lambda api, iid=iid: api.build(iid)))

    # 3. Build queue — prefer economic-effect buildings. An empire with no
    # passive gold income (base_gold <= 0) can never out-earn a savings goal
    # it hasn't funded yet (e.g. attack's army goal) — bypass the cap so it
    # can bootstrap an econ building instead of deadlocking on "save for X"
    # forever. Once base_gold > 0 the normal cap applies again.
    if not ctx.summary.get("build_queue"):
        no_income = float(ctx.summary.get("base_gold", 0.0) or 0.0) <= 0.0
        buildings = ctx.items.get("buildings", {})
        econ_iid = cheapest_affordable(buildings, ctx, _has_econ_effect,
                                        respect_savings=not no_income)
        iid = econ_iid or cheapest_affordable(buildings, ctx,
                                               respect_savings=not no_income)
        if iid:
            item = buildings.get(iid, {})
            price = float((item.get("costs") or {}).get("gold", 0.0))
            options.append(Option(
                category="baseline", price=price,
                gain=GAIN_ECON_ITEM if iid == econ_iid else GAIN_PLAIN_ITEM,
                mandatory=True, priority=PRIO_BUILD_QUEUE,
                description=f"baseline build {iid}",
                run=lambda api, iid=iid: api.build_building(iid)))

    # 4. Citizen upgrade (culture-funded, always beneficial)
    citizen_price = float(ctx.summary.get("citizen_price", 0.0) or 0.0)
    if citizen_price > 0 and ctx.culture >= citizen_price * 1.2:
        citizens = dict(ctx.summary.get("citizens", {}))
        total = sum(citizens.values()) + 1
        dist = {"merchant": round(total * 0.4), "scientist": round(total * 0.4)}
        dist["artist"] = max(0, total - dist["merchant"] - dist["scientist"])

        def _run_citizen(api, dist=dist):
            res = api.citizen_upgrade()
            if isinstance(res, dict) and res.get("success") is False:
                return res
            return api.set_citizens(dist)

        options.append(Option(
            category="baseline", price=0.0, gain=GAIN_CITIZEN,
            mandatory=True, priority=PRIO_CITIZEN,
            description=f"buy citizen + rebalance {dist}",
            run=_run_citizen))

    # 5. Ruler skill-up — free, always spend available points
    ruler_data = ctx.summary.get("ruler")
    if ruler_data:
        level = int(ruler_data.get("level", 0))
        spent = sum(int(ruler_data.get(s, 0)) for s in "qwer")
        now = time.time()
        if level > spent:
            # Find the first skill that isn't per-skill blocked due to level requirement
            blocked_skills: dict = ctx.memory.get("ruler_skill_blocked", {}) or {}
            skill = None
            for candidate in ("q", "w", "e", "r"):
                if int(ruler_data.get(candidate, 0) or 0) >= {"q": 5, "w": 5, "e": 5, "r": 3}[candidate]:
                    continue  # already capped
                if now < float(blocked_skills.get(candidate, 0.0)):
                    continue  # temporarily blocked (level requirement)
                skill = candidate
                break
            if skill:
                def _run_skill(api, skill=skill):
                    try:
                        result = api.ruler_skill_up(skill)
                    except ApiError as e:
                        if not 400 <= e.status < 500:
                            raise
                        result = {"success": False, "error": e.body}
                    if isinstance(result, dict) and result.get("success") is False:
                        blocked = ctx.memory.setdefault("ruler_skill_blocked", {})
                        blocked[skill] = time.time() + SKILL_RETRY_S
                    return result

                options.append(Option(
                    category="baseline", price=0.0, gain=GAIN_RULER_SKILL,
                    mandatory=True, priority=PRIO_RULER_SKILL,
                    description=f"ruler skill-up {skill}",
                    run=_run_skill))

    return options


def baseline_action(ctx: BotContext) -> Action | None:
    """Compatibility wrapper: best baseline option as a single Action (or None)."""
    options = baseline_options(ctx)
    if not options:
        return None
    best = max(options, key=lambda o: (o.tier(), o.priority, o.base_score()))
    return best.to_action()
