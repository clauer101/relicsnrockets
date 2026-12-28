# Season Telemetry

Timestamped facts about every season: how culture, gold, buildings and towers
develop, who reached which era when, who held which relic for how long, and
which battles were the most epic. Admin only; players see nothing of it, and
messages, battle reports, trophies and `empire_stats` are unaffected.

## Storage

`data/{env}/telemetry.db`, a SQLite file of its own (WAL mode).

- Append-only. Every table has a `season` column; nothing is wiped.
- After the wipe, facts belong to `season_number + 1`, because new sign-ups
  arrive before the counter advances.
- `emit()` only appends to an in-memory buffer. It is written every
  `flush_interval_s`, at shutdown and at the season snapshot. A full buffer
  drops the oldest rows and counts them.
- Telemetry errors are logged and never reach the game. When disabled, a
  `NullTelemetry` object takes its place.

| Table | One row per | Main columns |
|---|---|---|
| `players` | player and season | `name`, `is_bot`, `joined_at` |
| `empire_samples` | empire every `sample_interval_s` | `ts`, `culture`, `gold`, rates, `era_idx`, `buildings_done`, `knowledge_done`, `build_busy`, `research_busy`, `towers`, `tower_value`, `tiles`, `path_len`, citizens, `artifacts`, `army_value`, `ai_heat`, `incoming_attacks`, `online`, `culture_rank` |
| `server_samples` | every `sample_interval_s` | `ts`, `active_players` (players seen within the last week, bots included) |
| `events` | thing that happened | `ts`, `kind`, `uid`, `other_uid`, `key`, `amount`, `category`, `data` (JSON) |
| `battles` | finished battle (AI and PvP) | participants (`attackers` JSON), outcome, critter counts, tower and army value, `loot` JSON, score components |
| `battle_units` | tower type and critter type in a finished battle | `side`, `iid`, `era`, `n`, `value`, tower `damage` and `kills`, critter `spawned`, `killed`, `reached`, `life_damage`, plus `is_ai` and `defender_won` |
| `epic_battles` | selected battle per player, written at season end | `uid`, `rank`, `battle_key`, `epic_score` |

The exact columns are in `persistence/telemetry_store.py`.

### Event kinds

| Kind | Meaning |
|---|---|
| `player_joined` | New empire |
| `item_completed` | Building or research finished (`key` = iid) |
| `era_reached` | First time in an era; `data.skipped` lists skipped eras |
| `season_phase` | `rally_started`, `rally_ended`, `wipe`, `season_start` |
| `spend` | Resource deducted; `category` = sink, `data.resource` = gold or culture |
| `gain` | Tower refund |
| `artifact_gained`, `artifact_lost` | Relic changes hands; `category` = cause (`battle`, `era3_grant`, `season_end`, `observed`) |
| `attack_launched`, `spy_launched` | `other_uid` = defender, `amount` = army value |
| `alliance` | Alliance declared, withdrawn, formed or broken |

Spend categories: `building`, `knowledge`, `tower`, `workshop`, `tile`, `army`,
`wave`, `critter_slot`, `wave_era`, `alliance`. Loot moved between players is
not spending; it is stored in `battles.loot`.

`observed` relic events come from the sampler, which compares holdings with what
it already knows and so covers every path without its own hook.

Ruler level-ups have no event of their own. `empire_samples` holds `ruler_level`
and `ruler_xp` every `sample_interval_s`, so a level-up is the first sample with
the higher level (10 minute resolution).

## Epic battles

Every player gets their 3 to 7 most epic battles of the season, counting
battles they defended or attacked in.

Score of a battle, stored with its components:

```
epic_score = weight_size      * size_score
           + weight_coalition * coalition
           + weight_closeness * closeness
           + weight_relics    * relics_stolen
           (* ai_battle_factor if no human attacked)
```

- `size_score` = log2(1 + (army value + tower value) / running median of the
  defender's era), so early and late eras compete fairly.
- `coalition` = human attackers minus one.
- `closeness` (0..1): defender won: `1 - life_end / max_life`, and 0 if nothing
  got through. Attacker won: share of critters the defender still killed.

A player gets K battles, K being the number of their battles at or above the
season-wide `quality_percentile`, clamped to `per_player_min` ..
`per_player_max`. A player with fewer battles gets all of them. A crashed battle
gets no row; its stolen relics are still recorded.

### Replays

Replays are deleted after 7 days, but the selection is only final at season end.
The service therefore hardlinks the replays of each player's current top
`per_player_max + candidate_buffer` battles into `replays/epic/`. Replay loading
falls back to that folder. At season end the selected replays are copied to
`results/season{N}/epic_replays/` and the other links are removed.

## Balance

`battle_units` answers whether single towers or critters carry more than their
share. The battle loop only tallies per-type numbers (`BattleState.tower_damage`,
`tower_kills`, `critter_stats`); the rows are written when the battle ends.

`build_balance()` (dashboard card "Balance", `GET /api/admin/telemetry/balance`,
scope `all`, `player` or `ai`) compares each type with its battle mates:

- Tower damage index = its damage divided by the damage it would have dealt at its
  gold-value share of that battle's total tower damage. The kills index works the
  same way.
- Critter reach index = critters of that type that reached the castle divided by
  the number it would have got at the average reach rate of its battles.

Above 1 means it carries more than its share. Types more than `tolerance` (25 %)
off with at least `min_battles` (20) battles are flagged. The index is relative
within a battle, so it does not depend on how strong the players were, but it
can only rank types against each other: if every tower is too strong, no tower
stands out. Compare absolute rates (damage per gold, reach rate) between seasons
for that. Use the flags to pick candidates, then confirm them offline with the
`balancing` skill before changing any config in a running season.

## Season end

`_take_season_snapshot` calls `telemetry.archive()`: close open relic intervals,
write `epic_battles`, copy replays and create
`results/season{N}/telemetry.db`. The daily backup also keeps one rolling copy,
`states/daily/telemetry_latest.db`.

## Configuration

Block `telemetry:` in `python_server/config/game.yaml`. The weights can be
changed at any time, but stored scores keep the weights of the moment they were
computed. On prod the config is baked into the image, so changes need a deploy.

## Reading the data

- Dashboard: `/tools/telemetry.html`, served by
  `GET /api/admin/telemetry/report?season=N`.
- Report: `python scripts/telemetry_report.py --db data/dev/telemetry.db`
  (`--season`, `--history`, `--out <dir>` for CSV).
- Status: `telemetry` in `/api/admin/status` (buffered and dropped rows, last
  flush).

Both open the database read-only, which is safe while the server runs. Do not
copy the file of a running server; use `VACUUM INTO`.

### Backfill of earlier seasons

`python scripts/telemetry_backfill.py --data data/prod` rebuilds samples in
daily resolution from `states/daily/state_*.yaml` into a separate
`telemetry_history.db`, which report and dashboard read alongside the live
database. History has samples only: no spending, eras, relics, battles or
online flag.

### Query examples

```sql
-- Gold spent per player and category
SELECT uid, category, SUM(amount) FROM events
WHERE season = 7 AND kind = 'spend' AND json_extract(data, '$.resource') = 'gold'
GROUP BY uid, category;

-- Who reached which era first
SELECT key, uid, MIN(ts) FROM events
WHERE season = 7 AND kind = 'era_reached' GROUP BY key;

-- Critters killed per defender
SELECT defender_uid, SUM(critters_killed) FROM battles
WHERE season = 7 GROUP BY defender_uid;
```

## Adding a metric

1. A state value: add the column to `SAMPLE_COLUMNS` and fill it in
   `TelemetryService.build_sample`.
2. Something that happens: call `emit(kind, uid, ...)` from a hook. No schema
   change is needed.
3. A new gold or culture sink: call `spend(...)` there.
   `tests/test_telemetry_spend_coverage.py` fails for an unaccounted deduction.
4. Show it: extend `persistence/telemetry_queries.py`, then the report script
   and `web/tools/telemetry.html`.

Columns added to `SAMPLE_COLUMNS` are added to an existing database on the next
start (`TelemetryStore._add_missing_columns`); older rows hold NULL there.
