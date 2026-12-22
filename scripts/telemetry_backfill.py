#!/usr/bin/env python3
"""telemetry_backfill.py — Daily samples of past seasons from the state backups.

Reads ``<data>/states/daily/state_YYYY-MM-DD.yaml`` and writes
``<data>/telemetry_history.db`` (rebuilt on every run). The live telemetry.db is
not touched. Values derived from config (tower value, rates, era) use today's
config, so they are approximations for old seasons.

Usage:
    python3 scripts/telemetry_backfill.py --data data/prod
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "python_server" / "src"))

import yaml  # noqa: E402

from gameserver.engine.ai_service import AI_UID  # noqa: E402
from gameserver.engine.empire_service import EmpireService  # noqa: E402
from gameserver.engine.telemetry import TelemetryService  # noqa: E402
from gameserver.engine.upgrade_provider import UpgradeProvider  # noqa: E402
from gameserver.main import load_configuration  # noqa: E402
from gameserver.persistence.state_load import load_state  # noqa: E402
from gameserver.persistence.telemetry_store import TelemetryStore  # noqa: E402
from gameserver.util.events import EventBus  # noqa: E402


async def backfill(data_dir: Path, config_dir: Path) -> None:
    config = load_configuration(config_dir=str(config_dir))
    upgrades = UpgradeProvider()
    upgrades.load(config.items)
    target = data_dir / "telemetry_history.db"
    partial = target.with_name(target.name + ".tmp")
    partial.unlink(missing_ok=True)
    store = TelemetryStore(str(partial))
    await store.connect()

    for path in sorted((data_dir / "states" / "daily").glob("state_????-??-??.yaml")):
        header = yaml.load(path.read_text(encoding="utf-8"), Loader=yaml.CSafeLoader) or {}
        global_state = header.get("global") or {}
        if global_state.get("game_frozen") or "season_number" not in global_state:
            continue
        season = int(global_state["season_number"])
        state = await load_state(path=str(path))
        if state is None:
            continue
        empire_service = EmpireService(
            upgrades, EventBus(), config.game,
            knowledge_era_groups=config.knowledge_era_groups,
            building_era_groups=config.building_era_groups,
            item_era_index=config.item_era_index, rulers=config.rulers)
        service = TelemetryService(store, config.game, empire_service)
        ts = datetime.strptime(path.stem[len("state_"):], "%Y-%m-%d").replace(
            tzinfo=timezone.utc).timestamp()
        rows = []
        for empire in state.empires.values():
            if empire.uid in (0, AI_UID):
                continue
            empire_service.register(empire)
            empire_service.recalculate_effects(empire)
            row = service.build_sample(empire)
            row.update(season=season, ts=ts, online=None)
            rows.append(row)
            rows_player = {"season": season, "uid": empire.uid, "name": empire.name,
                           "is_bot": int(empire.is_bot)}
            await store.write([("players", rows_player)])
        for rank, row in enumerate(sorted(rows, key=lambda r: -r["culture"]), start=1):
            row["culture_rank"] = rank
        await store.write([("empire_samples", r) for r in rows])
        print(f"{path.name}: season {season}, {len(rows)} empires")

    await store.vacuum_into(target)
    await store.close()
    for suffix in ("", "-wal", "-shm"):
        partial.with_name(partial.name + suffix).unlink(missing_ok=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--data", type=Path, required=True, help="e.g. data/prod")
    parser.add_argument("--config", type=Path, default=ROOT / "python_server" / "config")
    args = parser.parse_args()
    logging.basicConfig(level=logging.ERROR)
    asyncio.run(backfill(args.data.resolve(), args.config.resolve()))


if __name__ == "__main__":
    main()
