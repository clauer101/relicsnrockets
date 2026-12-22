"""Retention of the daily gameserver.db copies."""

from datetime import date
from pathlib import Path

from gameserver.main import prune_daily_db_backups


def _touch(folder: Path, *names: str) -> None:
    for name in names:
        (folder / name).write_text("x")


def test_prunes_only_old_dated_db_copies(tmp_path: Path) -> None:
    _touch(tmp_path, "gameserver_2026-12-10.db", "gameserver_2026-12-14.db",
           "gameserver_2026-12-15.db", "gameserver_2026-12-22.db",
           "state_2026-12-01.yaml", "gameserver_day4.db", "telemetry_latest.db")
    removed = prune_daily_db_backups(tmp_path, date(2026, 12, 22))
    assert removed == ["gameserver_2026-12-10.db", "gameserver_2026-12-14.db"]
    assert sorted(p.name for p in tmp_path.iterdir()) == [
        "gameserver_2026-12-15.db", "gameserver_2026-12-22.db", "gameserver_day4.db",
        "state_2026-12-01.yaml", "telemetry_latest.db",
    ]


def test_invalid_dates_are_left_alone(tmp_path: Path) -> None:
    _touch(tmp_path, "gameserver_2026-13-45.db")
    assert prune_daily_db_backups(tmp_path, date(2026, 12, 22)) == []
