# engine/ — Schnittstellen

## Rolle
Spiellogik-Services. Jeder Service bekommt Abhängigkeiten per Constructor Injection.
Services sind zustandslos wo möglich — der Zustand lebt in den `models/`.

## Abhängigkeiten

```
engine/
├── game_loop.py        → empire_service, attack_service, statistics, EventBus
├── empire_service.py   → upgrade_provider, EventBus
├── battle_service.py   → upgrade_provider, EventBus
├── attack_service.py   → EventBus
├── army_service.py     → upgrade_provider, EventBus
├── ai_service.py       → upgrade_provider
├── statistics.py       → (keine Service-Abhängigkeiten)
├── upgrade_provider.py → (keine Service-Abhängigkeiten)
├── hex_pathfinding.py  → (nur models/hex)
├── building_placement.py → hex_pathfinding, models/footprints (pure functions: building footprint placement, spots, map-save reconciliation)
├── building_boost.py   → building_placement, util/effects (pure functions: boost area of neighbor tiles, boosted production and tower stats)
├── structure_stats.py  → (pure functions: tower upgrade multipliers, effective stats, sell refund rate)
├── critter_stats.py    → (pure function: critter stats after workshop upgrades)
├── workshop.py         → (pure functions: upgradeable stats per item, workshop rows with values/prices)
└── ruler_skills.py     → (pure functions: ruler skill-up rules — points, level gates, state per skill)
```

## Wird verwendet von

| Konsument | Welche Services |
|-----------|-----------------|
| `main.py` | Alle — instanziiert und verdrahtet |
| `network/router.py` | Ruft Service-Methoden über Message-Handler auf |
| `engine/game_loop.py` | `empire_service.step()`, `attack_service.step()`, `statistics` |

## Service-Schnittstellen

### GameLoop
```python
async run() -> None        # Startet den 1s-Tick-Loop
stop() -> None             # Stoppt den Loop
```

### EmpireService
```python
step(empire, dt) -> None                            # 1s Tick
build_item(empire, iid) -> str | None               # Bau starten
place_structure(empire, iid, q, r) -> str | None     # Turm platzieren
remove_structure(empire, sid) -> str | None           # Turm abreißen
upgrade_citizen(empire) -> str | None                 # +1 Bürger
change_citizens(empire, distribution) -> str | None   # Umverteilen
```
Rückgabe: `None` = Erfolg, `str` = Fehlermeldung.

### building_placement (pure functions on `Empire.hex_map`)
```python
check_placement(hex_map, iid, footprint, q, r, battle_path=None, predecessors=None, site_rule=None) -> str | None  # reason code or None
placement_spots(hex_map, iid, footprint, battle_path=None, predecessors=None, site_rule=None) -> {"anchors", "reasons"}
PlacementChecker.tiles_to_buy(q, r, is_buyable) -> [cell]   # tiles to buy (in order) to make an anchor valid, [] if that does not help
PlacementChecker.purchases(is_buyable) -> {anchor: [cell]}  # every anchor that becomes valid by buying tiles
tower_spots(hex_map, q, r, battle_path=None) -> {"anchors", "reasons"}   # one-tile tower moves (own tile counts as free)
marker_spots(hex_map, q, r, site_rule=None) -> {"anchors", "reasons", "swaps"}   # spawnpoint/castle tile: empty target or swap with a one-tile building/tower, path stays open
marker_reason(hex_map, source, q, r, site_rule=None) -> reason | None
map_without_tower(hex_map, q, r) -> HexMap              # copy with the tower on (q, r) turned into "empty"
placed_predecessors(hex_map, builds_on, buildings) -> set[str]  # completed + placed: must be built over
built_over(buildings, items) -> set[str]  # predecessors replaced by a started successor: finished, but gone from the map for good
place_building(hex_map, iid, cells, anchor, predecessors=()) -> None   # writes tiles; covered predecessors are removed
remove_building(hex_map, iid) -> None                 # tiles back to "empty"
swap_target(hex_map, footprint, source, q, r, battle_path=None, site_rule=None) -> str | None  # iid that changes places, or None
swap_tiles(hex_map, footprint, source, target) -> None                        # exchange two footprints
add_swaps(spots, hex_map, footprint, source, battle_path=None, site_rule=None) -> spots       # swappable anchors become valid
reconcile_building_tiles(old_map, new_tiles) -> str | None  # PUT /api/map must not change building tiles
```
Reason codes: `outside_territory`, `occupied`, `battle_path`, `path_blocked`, `predecessor_required`,
`water_required`, `level_ground_required`. `site_rule(iid, cells) -> reason | None` says why a building may not stand on
these cells (catalog `waterside`: next to a lake or river, no tile on a slope); without it every site is fine. A placed building
occupies every footprint tile (tile type `building`, see `models/tile_types.py`), so it blocks
critters like a tower. The network handlers (`handle_new_item`, `handle_building_move`,
`handle_building_spots`) call these under `EmpireService.mutation_lock(uid)`.

### BattleService
```python
async run_battle(battle) -> None       # Battle als asyncio-Task
tick(battle, dt_ms) -> None            # Deterministischer Tick (für Tests)
loot_defender(battle, defender, attackers) -> None  # Loot bei Niederlage
build_upcoming_waves(armies) -> list[dict]  # armies keyed by attack_id; unstarted waves by eta_ms
# entry (battle_update.wave_infos): attack_id, army_uid, army_name, wave_index, total_waves,
#   iid, critter_name, critter_count, animation (sprite folder), eta_ms
```

`battle_update` carries changes only. `new_critters` has the full entry; `critters` lists just the critters with
a changed field: `health`, `in_aura`, `slow_remaining_ms` / `burn_remaining_ms` (when the effect starts and
ends), and `path_progress` + `speed` together (speed changed, or the position computed from the last pair at
`elapsed_ms` is off by more than 0.05 tiles). Critters leave only through `removed_critters`. `debuffed_sids`,
`focus_targets`, `wave_info(s)` are sent when they change. `BattleState.reset_sent_state()` resends everything.

### AttackService
```python
step(attack, dt) -> None                                    # ETA-Countdown
start_attack(attacker_uid, defender_uid, army_aid) -> Attack | str
```

### ArmyService
```python
create_army(empire, direction, name) -> Army | str
calculate_cost(army) -> float
calculate_slots(wave_index, empire) -> int
```

### AIService
```python
on_item_completed(empire_uid, iid, empire_service, attack_service) -> None
on_battle_result(battle) -> tuple[int, int] | None  # (old, new) heat; AI-only battles
tick_barbarians(dt, empire_service, attack_service) -> None
generate_army(effort_level) -> Army | None
get_difficulty_tier(effort_level) -> str
```

### RelicService
Artifacts outside PvP theft (tuning: `relics` in game.yaml). Active once any empire reaches Era III.
- `tick(dt)` — once a minute: keeps one artifact per `accounts_per_artifact` active players in play, sends carriers for free ones and hunters for held ones (`AIService.send_relic_army`)
- `resolve(battle)` → `[{iid, uid, outcome}]` — called after the PvP theft roll; outcome `secured`/`escaped` (carrier) or `kept`/`lost` (hunter)
- `protection_seconds(empire, gc)` — how long a new artifact cannot be stolen or hunted

### StatisticsService
```python
calc_tai(empire) -> float
check_win_conditions(empire) -> str | None
```

### UpgradeProvider
```python
load(items) -> None
get(iid) -> ItemDetails | None
get_by_type(item_type) -> list[ItemDetails]
check_requirements(iid, completed) -> bool
get_costs(iid) -> dict[str, float]
effect_sources(iid) -> list[(iid, own effects)]  # item first, then all replaced (builds_on, transitive) predecessors
get_effects(iid) -> dict[str, float]  # buildings: own + effects of all replaced (builds_on, transitive) predecessors
unlocked_by(iid, completed) -> list[ItemDetails]   # items whose last missing requirement is iid
available_critters(completed) -> list[ItemDetails]
```

### TelemetryService
Records season facts (samples, events, battles) into `telemetry.db`; never affects gameplay.
`NullTelemetry` has the same hooks for the disabled case. See `docs/TELEMETRY.md`.
- `spend()`, `gain()`, `player_joined()`, `attack_launched()`, `artifact_transfer()`, `on_item_completed()`, `record_battle()`
- `run()` (flush and sample loop), `archive(results_dir, season)`, `close()`, `status()`

## Kommunikation zwischen Services

Services kommunizieren **nicht direkt** miteinander. Zwei Wege:

1. **EventBus** — für asynchrone Benachrichtigungen (z.B. `ItemCompleted`, `BattleFinished`)
2. **GameLoop** — orchestriert die Aufrufreihenfolge explizit

```
Router → Service-Methode → Zustandsänderung auf Model → EventBus.emit()
                                                              │
GameLoop lauscht auf Events → reagiert im nächsten Tick ◄─────┘
```

## Battle-Service Tick-Reihenfolge

**Muss eingehalten werden** (Reihenfolge beeinflusst Spielmechanik):

```
1. _step_shots(battle, dt_ms)     # Flugzeit, Schadens-Anwendung
2. _step_critters(battle, dt_ms)  # Bewegung, Burn-Tick
3. _step_towers(battle, dt_ms)    # Targeting, Feuern
4. _step_armies(battle, dt_ms)    # Wellen-Timer, Critter-Spawn
```

## terrain.py — `TerrainService`

Frozen season terrain (see `docs/WORLD_TERRAIN.md`): `load()`, `new_season_map(season)` (season wipe
only), `type_at(q, r)`, `at_water(cells)`, `on_slope(cells)`, `bridge_tile(q, r)`, `client_data()`, `spawn_spacing`, `spawn_clear`,
`price_factor(terrain_type)`. `replace_terrain_params(yaml_text, section, params)` rewrites
`terrain.generator` or `terrain.height`.
