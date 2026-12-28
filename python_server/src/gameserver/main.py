"""Game server entry point.

Initializes all components and starts the asyncio event loop:
1. Load configuration (items, maps, AI templates)
2. Initialize persistence layer (database, state restore)
3. Create engine services (upgrade_provider, empire, battle, attack, army, ai, statistics)
4. Create event bus and wire up services
5. Start network server (WebSocket)
6. Start game loop (1s tick)

Usage:
    python -m gameserver.main
    # or via entry point:
    gameserver
"""

from __future__ import annotations

import asyncio
import logging
import logging.handlers
import structlog
import signal
import sys
import os
from dataclasses import dataclass, field
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Optional

from gameserver.engine.ai_service import AIService
from gameserver.engine.relic_service import RelicService
from gameserver.engine.global_state import restore_end_criterion_activated
from gameserver.engine.army_service import ArmyService
from gameserver.engine.attack_service import AttackService
from gameserver.engine.battle_service import BattleService
from gameserver.engine.empire_service import EmpireService
from gameserver.engine.game_loop import GameLoop
from gameserver.engine.statistics import StatisticsService
from gameserver.engine.telemetry import NullTelemetry, TelemetryService
from gameserver.engine.upgrade_provider import UpgradeProvider
from gameserver.engine.trophy_service import TrophyService
from gameserver.loaders.ai_loader import load_ai_waves
from gameserver.loaders.item_loader import load_items
from gameserver.loaders.shot_loader import load_shots
from gameserver.engine.terrain import TerrainService
from gameserver.loaders.map_loader import load_map
from gameserver.models.map import HexMap
from gameserver.engine.bot_detection import BotDetector
from gameserver.network.auth import AuthService
from gameserver.network.router import Router
from gameserver.network.server import Server
from gameserver.persistence.database import Database
from gameserver.persistence.telemetry_store import TelemetryStore
from gameserver.persistence.state_load import load_state
from gameserver.engine.global_state import set_season, set_season_reset_triggered, set_this_season_start_date, set_season_snapshot_done, set_season_wipe_done, set_season_leadtime, set_relic_state
from gameserver.persistence.state_save import save_state
from gameserver.util.events import EventBus, BattleFinished, AttackArrived, ItemCompleted
from gameserver.models.empire import Empire
from gameserver.network.handlers import register_all_handlers
from gameserver.network.handlers._core import _active_battles
from gameserver.loaders.game_config_loader import GameConfig, load_game_config

log = structlog.get_logger(__name__)

# ---------------------------------------------------------------------------
# Default paths — relative to the working directory
# ---------------------------------------------------------------------------
DEFAULT_ITEMS_PATH = "config"
DEFAULT_MAP_PATH = "config/maps/default.yaml"
DEFAULT_DB_PATH = "gameserver.db"
DEFAULT_MESSAGES_PATH = "messages.yaml"
# ---------------------------------------------------------------------------
# Container for all loaded configuration
# ---------------------------------------------------------------------------


@dataclass
class Configuration:
    """Holds all data loaded from config files."""

    items: list[Any] = field(default_factory=list)
    hex_map: Optional[HexMap] = None
    ai_waves: list[Any] = field(default_factory=list)
    game: GameConfig = field(default_factory=GameConfig)
    knowledge_era_groups: dict[str, list[str]] = field(default_factory=dict)
    building_era_groups: dict[str, list[str]] = field(default_factory=dict)
    item_era_index: dict[str, int] = field(default_factory=dict)
    # rulers: iid → {name, type, q/w/e/r: [effects_dict, ...]}
    rulers: dict[str, Any] = field(default_factory=dict)
    # shots: shot key → projectile entry (config/shots.yaml), sent to the 3D client
    shots: dict[str, Any] = field(default_factory=dict)


# ---------------------------------------------------------------------------
# Container for all services (makes passing around easier)
# ---------------------------------------------------------------------------


@dataclass
class Services:
    """Holds references to all engine services."""

    game_config: Optional[GameConfig] = None
    event_bus: Optional[EventBus] = None
    upgrade_provider: Optional[UpgradeProvider] = None
    empire_service: Optional[EmpireService] = None
    battle_service: Optional[BattleService] = None
    attack_service: Optional[AttackService] = None
    army_service: Optional[ArmyService] = None
    ai_service: Optional[AIService] = None
    statistics: Optional[StatisticsService] = None
    game_loop: Optional[GameLoop] = None
    auth_service: Optional[AuthService] = None
    router: Optional[Router] = None
    server: Optional[Server] = None
    database: Optional[Database] = None
    bot_detector: Optional[BotDetector] = None
    trophy_service: Optional[TrophyService] = None
    relic_service: Optional[RelicService] = None
    telemetry: Any = field(default_factory=NullTelemetry)
    terrain: Optional[TerrainService] = None
    # shot key → projectile entry (config/shots.yaml); battle_setup sends it
    shot_catalog: dict[str, Any] = field(default_factory=dict)
    # Set during start_network — present after startup
    _rest_server: Optional[object] = None
    _rest_task: Optional[asyncio.Task[None]] = None
    _cleanup_task: Optional[asyncio.Task[None]] = None
    _backup_task: Optional[asyncio.Task[None]] = None
    _telemetry_task: Optional[asyncio.Task[None]] = None


# ===================================================================
# 1. Load configuration
# ===================================================================


def _load_era_groups_from_yaml(yaml_path: Path) -> dict[str, list[str]]:
    """Build era → [iid] mapping from explicit era: fields in a YAML file."""
    import yaml as _yaml
    result: dict[str, list[str]] = {}
    try:
        data = _yaml.safe_load(yaml_path.read_text(encoding="utf-8")) or {}
    except OSError:
        log.warning("Could not read %s for era groups", yaml_path)
        return result
    for iid, item in data.items():
        if not isinstance(item, dict):
            continue
        era = item.get("era", "")
        if era:
            result.setdefault(era, []).append(iid)
    return result


def _load_rulers(yaml_path: Path) -> "dict[str, Any]":
    """Load rulers.yaml → dict keyed by ruler IID."""
    import yaml as _yaml
    if not yaml_path.exists():
        return {}
    try:
        data = _yaml.safe_load(yaml_path.read_text(encoding="utf-8")) or {}
    except OSError:
        log.warning("Could not read %s for rulers", yaml_path)
        return {}
    result: dict[str, Any] = {}
    for iid, item in data.items():
        if not isinstance(item, dict):
            continue
        def _lvl(val: Any) -> "list[dict[str, float]]":
            if isinstance(val, dict):
                val = val.get("levels", [])
            if isinstance(val, list):
                return [v if isinstance(v, dict) else {} for v in val]
            return []
        def _skill_meta(val: Any) -> "dict[str, str]":
            if isinstance(val, dict):
                return {"name": val.get("name", ""), "description": val.get("description", "")}
            return {"name": "", "description": ""}
        result[iid] = {
            "name": item.get("name", ""),
            "description": item.get("description", ""),
            "type": item.get("type", ""),
            "q": _lvl(item.get("q", [])),
            "w": _lvl(item.get("w", [])),
            "e": _lvl(item.get("e", [])),
            "r": _lvl(item.get("r", [])),
            "q_meta": _skill_meta(item.get("q")),
            "w_meta": _skill_meta(item.get("w")),
            "e_meta": _skill_meta(item.get("e")),
            "r_meta": _skill_meta(item.get("r")),
            "speed_min": float(item.get("speed_min", 0.8)),
            "speed_max": float(item.get("speed_max", 1.2)),
            "health_min": float(item.get("health_min", 20)),
            "health_max": float(item.get("health_max", 2000)),
            "armour_min": float(item.get("armour_min", 0)),
            "armour_max": float(item.get("armour_max", 19)),
            "value_min": float(item.get("value_min", 10)),
            "value_max": float(item.get("value_max", 1000)),
            "damage_min": float(item.get("damage_min") or item.get("base_damage") or 1),
            "damage_max": float(item.get("damage_max") or item.get("base_damage") or 30),
            "animation": item.get("animation", ""),
            "model": item.get("model", ""),
            "scale_min": float(item.get("scale_min", 1.0)),
            "scale_max": float(item.get("scale_max", 2.0)),
            "sprite_y_offset": float(item.get("sprite_y_offset", 0.0)),
            "aura_min": float(item.get("aura_min", 0.0)),
            "aura_max": float(item.get("aura_max", 0.0)),
            "aura_effects": dict(item.get("aura_effects") or {}),
            "ally_effects": dict(item.get("ally_effects") or {}),
        }
    return result


def load_configuration(
    config_dir: str = "config",
    items_path: str = "",
    map_path: str = "",
) -> Configuration:
    """Load items, hex map, and AI waves from YAML files.

    All loaders are synchronous (pure file I/O + parsing).

    Args:
        config_dir: Base configuration directory (default: "config").
        items_path: Path to the items YAML (default: config_dir).
        map_path: Path to the hex-map YAML (default: config_dir/maps/default.yaml).

    Returns:
        Populated :class:`Configuration` containing items, map, and AI data.
    """
    log.info("Loading configuration …")

    # Use provided paths or defaults based on config_dir
    if not items_path:
        items_path = config_dir
    if not map_path:
        map_path = os.path.join(config_dir, "maps/default.yaml")

    items = load_items(items_path)
    log.info("  items:        %d loaded from %s", len(items), items_path)

    hex_map = load_map(map_path)
    path_count = len(hex_map.critter_path) if hex_map.critter_path else 0
    tile_count = len(hex_map.build_tiles)
    log.info("  map:          %d path tiles, %d build tiles from %s", path_count, tile_count, map_path)

    ai_waves_path = os.path.join(config_dir, "ai_waves.yaml")
    ai_waves = load_ai_waves(ai_waves_path)
    log.info("  ai_waves:     %d hardcoded entries from %s", len(ai_waves), ai_waves_path)

    game_cfg = load_game_config(os.path.join(config_dir, "game.yaml"))
    log.info("  game_config:  loaded")

    knowledge_era_groups = _load_era_groups_from_yaml(Path(config_dir) / "knowledge.yaml")
    log.info("  knowledge_era_groups: %d eras", len(knowledge_era_groups))

    building_era_groups = _load_era_groups_from_yaml(Path(config_dir) / "buildings.yaml")
    log.info("  building_era_groups: %d eras", len(building_era_groups))

    from gameserver.util.eras import ERA_ORDER as _ERA_ORDER_LIST
    item_era_index: dict[str, int] = {}
    for _cat_yaml in ("structures.yaml", "critters.yaml"):
        for _era, _iids in _load_era_groups_from_yaml(Path(config_dir) / _cat_yaml).items():
            _idx = _ERA_ORDER_LIST.index(_era) if _era in _ERA_ORDER_LIST else 0
            for _iid in _iids:
                item_era_index[_iid] = _idx
    log.info("  item_era_index: %d items indexed", len(item_era_index))

    rulers = _load_rulers(Path(config_dir) / "rulers.yaml")
    log.info("  rulers:       %d loaded", len(rulers))

    shots = load_shots(Path(config_dir) / "shots.yaml")
    log.info("  shots:        %d loaded", len(shots))

    return Configuration(items=items, hex_map=hex_map,
                         ai_waves=ai_waves, game=game_cfg,
                         knowledge_era_groups=knowledge_era_groups,
                         building_era_groups=building_era_groups,
                         item_era_index=item_era_index,
                         rulers=rulers, shots=shots)


# ===================================================================
# 2. Initialize persistence layer
# ===================================================================


async def init_persistence(db_path: str = DEFAULT_DB_PATH, state_file: str = "state.yaml") -> tuple[Any, ...]:
    """Open the database and try to restore previous game state.

    Args:
        db_path: Path to the SQLite file.
        state_file: Path to the state YAML file (default: state.yaml).

    Returns:
        Tuple of (Database, restored_state_or_None).
    """
    log.info("Initializing persistence …")

    database = Database(db_path)
    await database.connect()
    log.info("  database:     connected (%s)", db_path)

    restored = await load_state(path=state_file)
    if restored is not None:
        log.info("  state:        restored from disk (%d empires, %d attacks)",
                 len(restored.empires), len(restored.attacks))
        restore_end_criterion_activated(
            restored.end_criterion_activated,
            empire_uid=restored.end_criterion_empire_uid,
            empire_name=restored.end_criterion_empire_name,
        )
        set_season(
            restored.season_number,
            restored.season_title,
            restored.next_season_start,
            restored.next_season_title,
        )
        set_this_season_start_date(restored.this_season_start_date)
        set_season_reset_triggered(restored.game_frozen)
        set_season_snapshot_done(restored.season_snapshot_done)
        set_season_wipe_done(restored.season_wipe_done)
        set_relic_state(restored.relics)
        if restored.end_criterion_activated:
            log.info(
                "  end criterion activated at %s by empire '%s'",
                restored.end_criterion_activated.isoformat(),
                restored.end_criterion_empire_name or "?",
            )
    else:
        log.info("  state:        no previous state found — fresh start")

    return database, restored


# ===================================================================
# 3. Create engine services
# ===================================================================


def create_services(config: Configuration, database: Database, state_file: str = "state.yaml") -> Services:
    """Instantiate all engine/network services with proper dependency injection.

    Wiring order matters: services that are injected into others are created first.

    Args:
        config: Loaded configuration (items, map, ai templates).
        database: Connected database instance.

    Returns:
        Populated :class:`Services` container.
    """
    log.info("Creating services …")

    gc = config.game
    event_bus = EventBus()
    upgrade_provider = UpgradeProvider()
    upgrade_provider.load(config.items)
    log.info("  upgrade_provider: %d items registered", len(config.items))

    empire_service = EmpireService(upgrade_provider, event_bus, gc,
                                   knowledge_era_groups=config.knowledge_era_groups,
                                   building_era_groups=config.building_era_groups,
                                   item_era_index=config.item_era_index,
                                   rulers=config.rulers)
    empire_service._database = database
    battle_service = BattleService(items=upgrade_provider.items, gc=gc, rulers=config.rulers)
    attack_service = AttackService(event_bus, gc, empire_service,
                                   knowledge_era_groups=config.knowledge_era_groups)
    empire_service._attack_service = attack_service
    army_service = ArmyService(upgrade_provider, event_bus)
    ai_service = AIService(upgrade_provider,
                           game_config=gc, hardcoded_waves=config.ai_waves)
    statistics = StatisticsService()

    game_loop = GameLoop(event_bus, empire_service, attack_service, statistics, gc, ai_service=ai_service, state_file=state_file)
    game_loop._database = database

    async def _relic_active_uids() -> set[int]:
        from gameserver.network.rest_api import _is_recently_active
        window_s = int(gc.relics.active_window_hours * 3600)
        return {row["uid"] for row in await database.list_users()
                if _is_recently_active(row.get("last_seen", ""), window_s)}

    relic_service = RelicService(upgrade_provider, empire_service, attack_service, ai_service,
                                 gc, _relic_active_uids, database=database)
    game_loop._relics = relic_service

    auth_service = AuthService(database, gc)
    bot_detector = BotDetector(database)
    trophy_service = TrophyService(database, upgrade_provider, empire_service)
    router = Router()
    server = Server(router, port=gc.ws_port, bot_detector=bot_detector)

    # Clean up old replay files
    from gameserver.persistence.replay import cleanup_old_replays
    cleanup_old_replays()

    log.info("  all services created")

    svc = Services(
        game_config=gc,
        event_bus=event_bus,
        upgrade_provider=upgrade_provider,
        empire_service=empire_service,
        battle_service=battle_service,
        attack_service=attack_service,
        army_service=army_service,
        ai_service=ai_service,
        statistics=statistics,
        game_loop=game_loop,
        auth_service=auth_service,
        router=router,
        server=server,
        database=database,
        bot_detector=bot_detector,
        trophy_service=trophy_service,
        relic_service=relic_service,
        shot_catalog=config.shots,
    )

    # The season map lives next to the state file; the config is read live (admin edits)
    svc.terrain = TerrainService(Path(state_file).parent, lambda: svc.game_config)
    svc.terrain.load()
    game_loop._terrain = svc.terrain

    return svc


async def init_telemetry(services: Services, data_dir: Path) -> None:
    """Open telemetry.db and hand the recorder to the services that report to it.

    Call after the empires have been restored. On failure the server runs on
    with the no-op recorder.
    """
    gc = services.game_config
    if gc is None or not gc.telemetry.enabled:
        return
    assert services.empire_service is not None

    async def _online_uids() -> set[int]:
        online = set(services.server.connected_uids) if services.server else set()
        if services.database is not None:
            from gameserver.network.rest_api import _is_recently_active
            for row in await services.database.list_users():
                if _is_recently_active(row.get("last_seen", ""), 60):
                    online.add(row["uid"])
        return online

    async def _active_uids() -> set[int]:
        if services.database is None:
            return set()
        from gameserver.network.rest_api import is_active_player
        return {row["uid"] for row in await services.database.list_users()
                if is_active_player(row.get("last_seen", ""))}

    try:
        telemetry = TelemetryService(
            TelemetryStore(str(data_dir / "telemetry.db")), gc,
            services.empire_service, services.attack_service, online_uids=_online_uids,
            active_uids=_active_uids,
        )
        await telemetry.start()
    except Exception:
        log.exception("Telemetry unavailable — continuing without it")
        return
    services.telemetry = telemetry
    services.empire_service._telemetry = telemetry
    if services.game_loop is not None:
        services.game_loop._telemetry = telemetry
    services._telemetry_task = asyncio.create_task(telemetry.run())


# ===================================================================
# 4. Wire up event handlers
# ===================================================================


def wire_events(services: Services) -> None:
    """Register event handlers to connect services via the EventBus.

    This is where cross-cutting concerns are wired — for example, when
    a battle finishes the empire service gets notified to apply loot.

    Args:
        services: All instantiated services.
    """
    log.info("Wiring event handlers …")
    assert services.event_bus is not None
    assert services.empire_service is not None
    assert services.battle_service is not None
    assert services.statistics is not None
    bus = services.event_bus
    _empire_svc = services.empire_service
    _battle_svc = services.battle_service
    _statistics = services.statistics

    # Battle outcomes → empire
    bus.on(BattleFinished, lambda evt: _empire_svc.on_battle_finished(evt)
           if hasattr(_empire_svc, "on_battle_finished") else None)

    # Attack arrival → battle
    bus.on(AttackArrived, lambda evt: _battle_svc.on_attack_arrived(evt)
           if hasattr(_battle_svc, "on_attack_arrived") else None)

    # Item completed → statistics
    bus.on(ItemCompleted, lambda evt: _statistics.on_item_completed(evt)
           if hasattr(_statistics, "on_item_completed") else None)

    # Item completed → telemetry (looked up per event: it is set up later)
    bus.on(ItemCompleted, lambda evt: services.telemetry.on_item_completed(
        evt.empire_uid, evt.iid))

    # Item completed → AI scripted wave triggers
    if services.ai_service is not None:
        _ai = services.ai_service
        assert services.attack_service is not None
        _atk = services.attack_service
        bus.on(ItemCompleted, lambda evt: _ai.on_item_completed(
            evt.empire_uid, evt.iid, _empire_svc, _atk
        ))

    log.info("  event handlers registered")


# ===================================================================
# 5. Start network server
# ===================================================================


async def start_network(services: Services, state_file: str = "state.yaml") -> None:
    """Start the WebSocket server and REST API so clients can connect.

    Message handlers are registered on the router before the server
    begins accepting connections.  The FastAPI REST app is started on
    a separate port via uvicorn.

    Args:
        services: All instantiated services.
    """
    log.info("Starting network servers …")
    assert services.server is not None
    assert services.game_config is not None

    # Register all message handlers on the router
    register_all_handlers(services)

    # Load persisted bot signals before opening connections
    if services.bot_detector is not None:
        await services.bot_detector.load_all()
        if services.empire_service is not None:
            services.bot_detector.sync_from_empires(services.empire_service.all_empires)

    await services.server.start()
    log.info("  WebSocket server listening on %s:%d", services.server._host, services.server._port)

    # Start REST API (FastAPI + uvicorn)
    from gameserver.network.rest_api import create_app
    import uvicorn

    rest_app = create_app(services)
    rest_port = services.game_config.rest_port
    config = uvicorn.Config(
        rest_app,
        host="0.0.0.0",
        port=rest_port,
        log_level="warning",
        access_log=False,
    )
    rest_server = uvicorn.Server(config)
    # Store reference for shutdown
    services._rest_server = rest_server
    # Start as background task (non-blocking); keep task ref for clean await on shutdown
    services._rest_task = asyncio.create_task(rest_server.serve())
    log.info("  REST API listening on http://0.0.0.0:%d", rest_port)


    async def _backup_loop(_state_file: str = state_file) -> None:
        """Rolling backups: 24 hourly slots (overwritten) + daily state.yaml snapshots (kept forever) and daily gameserver.db copies (last 7 days)."""
        import shutil
        from datetime import datetime, timezone

        data_dir = Path(_state_file).parent
        hourly_dir = data_dir / "states" / "hourly"
        daily_dir  = data_dir / "states" / "daily"
        hourly_dir.mkdir(parents=True, exist_ok=True)
        daily_dir.mkdir(parents=True, exist_ok=True)

        db_path = str(services.database._db_path) if services.database else None

        last_daily_date: str | None = None
        hour_slot: int = 0

        while True:
            await asyncio.sleep(3600)
            if services.empire_service is None:
                continue
            try:
                await save_state(
                    empires=services.empire_service.all_empires,
                    attacks=services.attack_service.get_all_attacks() if services.attack_service else [],
                    battles=list(_active_battles.values()),
                    path=_state_file,
                )
                now = datetime.now(timezone.utc)

                # Hourly rolling backup (slots 00–23)
                slot = f"{hour_slot:02d}"
                shutil.copy2(_state_file, hourly_dir / f"state_{slot}.yaml")
                if db_path and Path(db_path).exists():
                    hourly_db = hourly_dir / f"gameserver_{slot}.db"
                    hourly_db.unlink(missing_ok=True)
                    shutil.copy2(db_path, str(hourly_db))
                log.info("Hourly backup written: slot %s", slot)
                hour_slot = (hour_slot + 1) % 24

                # Daily backup, one per calendar date; the DB copies are pruned after DAILY_DB_KEEP_DAYS
                today = now.strftime("%Y-%m-%d")
                if today != last_daily_date:
                    shutil.copy2(_state_file, daily_dir / f"state_{today}.yaml")
                    if db_path and Path(db_path).exists():
                        shutil.copy2(db_path, str(daily_dir / f"gameserver_{today}.db"))
                    await services.telemetry.vacuum_into(daily_dir / "telemetry_latest.db")
                    prune_daily_db_backups(daily_dir, now.date())
                    log.info("Daily backup written: %s", today)
                    last_daily_date = today

            except Exception:
                # Backup errors must never crash the game server — log and retry next hour
                log.exception("Backup loop error — continuing")

    services._backup_task = asyncio.create_task(_backup_loop())



DAILY_DB_KEEP_DAYS = 7


def prune_daily_db_backups(daily_dir: Path, today: date, keep_days: int = DAILY_DB_KEEP_DAYS) -> list[str]:
    """Delete ``gameserver_YYYY-MM-DD.db`` copies older than ``keep_days`` days.

    The daily ``state_*.yaml`` files stay: they are the source for the telemetry
    backfill. Files whose name carries no date (e.g. ``gameserver_day4.db``) are
    never touched. Returns the names of the deleted files.
    """
    import re

    cutoff = today - timedelta(days=keep_days)
    removed: list[str] = []
    for path in sorted(daily_dir.glob("gameserver_????-??-??.db")):
        match = re.fullmatch(r"gameserver_(\d{4}-\d{2}-\d{2})\.db", path.name)
        if match is None:
            continue
        try:
            stamp = date.fromisoformat(match.group(1))
        except ValueError:
            continue
        if stamp < cutoff:
            path.unlink(missing_ok=True)
            removed.append(path.name)
    if removed:
        log.info("Pruned %d daily DB backups older than %d days", len(removed), keep_days)
    return removed



# ===================================================================
# 6. Start game loop
# ===================================================================


async def start_game_loop(services: Services, state_file: str = "state.yaml") -> None:
    """Start the main 1-second game loop.

    This is the last startup step — it runs until a shutdown signal is
    received.  The loop is launched as an asyncio task so the caller
    can set up signal handlers first.

    Args:
        services: All instantiated services.
    """
    log.info("Starting game loop …")
    assert services.game_loop is not None
    _game_loop = services.game_loop
    loop = asyncio.get_running_loop()

    # Graceful shutdown on SIGINT / SIGTERM
    def _request_shutdown() -> None:
        log.info("Shutdown signal received — stopping …")
        if _active_battles:
            uids = ", ".join(str(uid) for uid in _active_battles)
            log.info("Shutdown with %d active battle(s) — will serialize for resumption (defender UIDs: %s)", len(_active_battles), uids)
        _game_loop.stop()

    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, _request_shutdown)

    log.info("  game loop running (1 s tick)")
    await _game_loop.run()

    # --- Cleanup after loop exits ---
    log.info("Shutting down …")

    # Save partial replays for all active battles so they can be continued after restart
    for battle in _active_battles.values():
        if battle.recorder is not None:
            battle.recorder.save()
            log.info("[shutdown] Partial replay saved for bid=%d key=%s", battle.bid, battle.recorder.replay_key)

    # Persist complete game state to YAML (including mid-battle state for resumption)
    if services.empire_service is not None and services.attack_service is not None:
        try:
            await save_state(
                empires=services.empire_service.all_empires,
                attacks=services.attack_service.get_all_attacks(),
                battles=list(_active_battles.values()),
                path=state_file,
            )
            log.info("Game state saved")
        except Exception:
            # Save failure must not block shutdown — servers still need to stop cleanly
            log.exception("State save failed — continuing shutdown")

    if services.server is not None:
        await services.server.stop()
        log.info("  WebSocket server stopped")

    # Second save: captures any battle completions that ran during server.stop()
    if services.empire_service is not None and services.attack_service is not None:
        try:
            await save_state(
                empires=services.empire_service.all_empires,
                attacks=services.attack_service.get_all_attacks(),
                battles=list(_active_battles.values()),
                path=state_file,
            )
            log.info("Game state saved (post-server-stop)")
        except Exception:
            log.exception("Post-server-stop state save failed")

    rest_server = getattr(services, "_rest_server", None)
    rest_task = getattr(services, "_rest_task", None)
    if rest_server is not None:
        rest_server.should_exit = True
        if rest_task is not None:
            try:
                await asyncio.wait_for(rest_task, timeout=5.0)
            except (asyncio.CancelledError, asyncio.TimeoutError):
                pass
        log.info("  REST API server stopped")
    cleanup_task = getattr(services, "_cleanup_task", None)
    if cleanup_task is not None:
        cleanup_task.cancel()
    if services._telemetry_task is not None:
        services._telemetry_task.cancel()
    await services.telemetry.close()
    if services.database is not None:
        await services.database.close()
        log.info("  database closed")
    log.info("  goodbye")


# ===================================================================
# Entry points
# ===================================================================


async def _start(config_dir: str = "config", state_file: str = "state.yaml", db_file: str = DEFAULT_DB_PATH) -> None:
    """Initialize and run all server components.
    
    Args:
        config_dir: Base configuration directory path.
        state_file: Path to the state YAML file for restoration.
    """
    from gameserver.util.logging import configure_logging
    configure_logging(log_file="/app/logs/gameserver.log", level=logging.INFO)
    logging.getLogger("gameserver.network.handlers").setLevel(logging.INFO)
    logging.getLogger("gameserver.engine.battle_service").setLevel(logging.INFO)
    log.info("=== Game Server starting ===")

    # Point replay storage at the persisted data directory so replays survive redeploys
    import gameserver.persistence.replay as _replay_mod
    _replay_mod.DEFAULT_REPLAY_DIR = str(Path(state_file).parent / "replays")

    # Same for the finished-season snapshots the eternal ranking reads
    import gameserver.persistence.season_archive as _season_archive_mod
    _season_archive_mod.DEFAULT_RESULTS_DIR = str(Path(state_file).parent / "results")

    # 1. Load configuration
    config = load_configuration(config_dir=config_dir)

    # 2. Initialize persistence
    database, saved_state = await init_persistence(db_path=db_file, state_file=state_file)

    # 3. Create services
    services = create_services(config, database, state_file=state_file)

    # Sync season_leadtime into global_state (always, so every save_state call captures it)
    _gc = services.empire_service._gc if services.empire_service else None
    if _gc is not None:
        if saved_state is not None and saved_state.season_leadtime is not None:
            _gc.season_leadtime = saved_state.season_leadtime
            log.info("season_leadtime restored from state: %.0fs", saved_state.season_leadtime)
        set_season_leadtime(_gc.season_leadtime)

    # Migrate messages from old YAML file to DB (one-time, no-op if already done)
    await database.migrate_messages_from_yaml(DEFAULT_MESSAGES_PATH)

    # 4. Wire event handlers
    wire_events(services)

    # 5. Restore empires from saved state, or register a test empire
    assert services.empire_service is not None
    assert services.attack_service is not None
    if saved_state is not None and saved_state.empires:
        for empire in saved_state.empires.values():
            services.empire_service.register(empire)
            empire.ruler.level = services.empire_service.ruler_level_from_xp(empire.ruler.xp)
            if services.trophy_service is not None:
                await services.trophy_service.load_trophies_into_empire(empire.uid, empire)
        # Populate allied_uids from the DB before the first effects recompute
        # so ally ruler bonuses (rulers.yaml ally_effects) apply from boot.
        # With alliances switched off for the season, drop any declarations
        # still on file instead — they survive the empire wipe and would
        # otherwise carry last season's teams into the new one.
        if services.database is not None:
            _gc_alliances = services.game_config
            if _gc_alliances is not None and not _gc_alliances.alliances_enabled:
                removed = await services.database.clear_all_alliance_declarations()
                if removed:
                    log.info("Alliances disabled — cleared %d declaration(s)", removed)
                for empire in saved_state.empires.values():
                    empire.allied_uids = set()
            else:
                mutual_alliances = await services.database.get_all_mutual_alliances()
                for empire in saved_state.empires.values():
                    empire.allied_uids = set(mutual_alliances.get(empire.uid, set()))
        for empire in saved_state.empires.values():
            services.empire_service.recalculate_effects(empire)
        log.info("Restored %d empires from saved state", len(saved_state.empires))
        services.empire_service.sync_aid_counter()
        from gameserver.network.handlers._core import sync_wid_counter
        sync_wid_counter(services.empire_service.all_empires)
        # Seed peak_army_cost for all restored empires
        _svc = services
        async def _seed_peak_army_costs() -> None:
            assert _svc.empire_service is not None and _svc.database is not None
            for _emp in _svc.empire_service.all_empires.values():
                if _emp.uid == 0 or not _emp.armies:
                    continue
                _peak = max(
                    _svc.empire_service.army_cumulative_cost_for(a, _emp)
                    for a in _emp.armies
                )
                await _svc.database.record_empire_stat_max(_emp.uid, "peak_army_cost", _peak)
        import asyncio as _asyncio_main
        _asyncio_main.ensure_future(_seed_peak_army_costs())
        # Restore attacks (also advances the ID counter)
        if saved_state.attacks:
            services.attack_service.restore_attacks(saved_state.attacks)
        # Remove AI armies that have no active attack in the restored state
        if services.ai_service is not None:
            services.ai_service.cleanup_inactive_armies(
                services.empire_service, services.attack_service
            )
    else:
        _add_test_empire(services)

    # Pre-register AI empire so it's visible from the start
    from gameserver.engine.ai_service import AI_UID
    if services.empire_service.get(AI_UID) is None:
        ai_empire = Empire(uid=AI_UID, name="AI")
        services.empire_service.register(ai_empire)
        log.info("AI empire pre-registered (uid=%d)", AI_UID)

    # Telemetry reads the restored empires, so it starts after them
    await init_telemetry(services, Path(state_file).parent)

    # Resume battles that were in-progress at last shutdown
    if saved_state is not None and saved_state.battles:
        _resume_battles(saved_state.battles, services)
        from gameserver.network.handlers._core import sync_bid_counter
        sync_bid_counter(saved_state.battles)

    # 6. Start network
    await start_network(services, state_file=state_file)

    # 7. Start game loop (blocks until shutdown)
    await start_game_loop(services, state_file=state_file)


def _resume_battles(battles: list[Any], services: Services) -> None:
    """Re-register and resume battles that were running at last shutdown."""
    from gameserver.network.handlers.battle_task import _run_battle_task

    if services.empire_service is None or services.battle_service is None:
        return

    items = services.upgrade_provider.items if services.upgrade_provider else {}
    gc = services.empire_service._gc if services.empire_service else None
    rulers = services.empire_service._rulers if services.empire_service else {}
    broadcast_interval_ms = gc.broadcast_interval_ms if gc and hasattr(gc, "broadcast_interval_ms") else 250.0

    for battle in battles:
        if battle.is_finished:
            continue

        # Re-link defender empire
        defender_uid = battle.defender.uid if battle.defender else None
        if defender_uid is None:
            log.warning("[resume_battles] battle %d has no defender_uid — skipping", battle.bid)
            continue
        defender_empire = services.empire_service.get(defender_uid)
        if defender_empire is None:
            log.warning("[resume_battles] defender uid=%d not found for battle %d — skipping", defender_uid, battle.bid)
            continue
        battle.defender = defender_empire

        # Restore replay recorder so the resumed battle continues the same replay file
        if battle.replay_key:
            from gameserver.persistence.replay import ReplayRecorder
            battle.recorder = ReplayRecorder.from_existing(
                replay_key=battle.replay_key,
                bid=battle.bid,
                defender_uid=defender_uid,
                attacker_uid=battle.attacker_uids[0] if battle.attacker_uids else 0,
                attacker_uids=list(battle.attacker_uids),
            )

        _active_battles[defender_uid] = battle

        battle_svc = BattleService(items=items, gc=gc, rulers=rulers)

        async def _send_fn(uid: int, data: dict[str, Any]) -> bool:
            svc = services
            if svc.server:
                return bool(await svc.server.send_to(uid, data))
            return False

        asyncio.ensure_future(_run_battle_task(battle.bid, battle, battle_svc, _send_fn, broadcast_interval_ms))
        log.info("[resume_battles] Resumed battle bid=%d defender=%d attackers=%s elapsed=%.0fms",
                 battle.bid, defender_uid, battle.attacker_uids, battle.elapsed_ms)


def _add_test_empire(services: Services) -> None:
    """Register a test empire so the game loop has something to tick.

    Remove this once real player login is implemented.
    """
    assert services.empire_service is not None
    test_empire = Empire(
        uid=100,
        name="TestImperium",
        resources={"gold": 50.0, "culture": 10.0, "life": 10.0},
        citizens={"merchant": 2, "scientist": 1, "artist": 1},
        buildings={"farm": 30.0, "library": 60.0},  # 30s / 60s build time
        knowledge={"archery": 45.0},  # 45s research
    )
    services.empire_service.register(test_empire)
    log.info("Test empire registered: uid=%d name=%r", test_empire.uid, test_empire.name)


def main() -> None:
    """Entry point for the game server.
    
    Supports command-line arguments:
        --state_file <path>  Use custom state file for restoration (default: state.yaml)
    """
    config_dir = "config"
    state_file = "state.yaml"
    db_file = DEFAULT_DB_PATH

    def _get_arg(flag: str) -> str | None:
        if flag in sys.argv:
            idx = sys.argv.index(flag)
            if idx + 1 < len(sys.argv):
                return sys.argv[idx + 1]
            print(f"Error: {flag} requires an argument", file=sys.stderr)
            sys.exit(1)
        return None

    state_file = _get_arg("--state_file") or state_file
    db_file = _get_arg("--db_file") or db_file

    asyncio.run(_start(config_dir=config_dir, state_file=state_file, db_file=db_file))


if __name__ == "__main__":
    main()
