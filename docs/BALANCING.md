# Balancing Goals

This is the design intent for combat balance — what a "correctly balanced" maze
and army should feel like, era to era. It's the spec that
`scripts/sim_random_maze.py` (wrapped by the `balancing` skill,
`.claude/skills/balancing/SKILL.md`) exists to check empirically: every goal
below links to the flag combination that tests it.

## Acceptance criteria (v2)

`scripts/balance_check.py` evaluates these; numbers and reference data live in
`scripts/balance_targets.yaml`. Win rate always means the defender's.

| id | check | target |
|---|---|---|
| K0 | Reference maze (p50, heat 0) against main-branch armies reproduces the main live win rate | ±12 points |
| K1 | Typical maze (p50 x 1.25, typical boosts, heat 0) | 55-70% |
| K1 | Weak maze (p25) / strong maze (p75 x 1.5) | <=50% / >=75% |
| K2 | Weak maze at heat minimum, no boosts | >=65% |
| K3 | Strong maze at heat maximum, max boosts | <=55% |
| K4 | K1 win rate of neighboring eras | <=15 points apart |
| K4 | Era N maze against an era N+1 army | 15-40% |
| K5 | Mean of each tower row / critter column of the counter matrix | 20-90% |
| K6 | Kill gold of one won defense vs. price of one tile (report only) | <=100% |
| K7 | Live dev, eras with >=100 battles (monitoring) | K1 band ±10, median heat -2..+5 |

The acceptance run is `python3 scripts/balance_check.py` (n=40 x 2 seeds);
use `--quick --eras ...` while tuning.

### Reference mazes

Quartiles of path length, tower count, life and upgrade levels of the main live
game (2026-11-01 to 2026-12-21), with the tower mix (type and target mode) of
the main-game maps. The maze band ×1.0 to ×1.5 covers v2, where tiles are 3-6x
cheaper but buildings occupy many of them.

Generated mazes are weaker per tile than real ones, so `calibration` scales them
until K0 matches (1.0-1.3). **K0 is therefore a calibration, not an independent
proof.** The independent evidence is that real main maps replayed in the engine
reproduce the live win rate for bronze (44% vs 44%) and come close for
industrial and later; iron to renaissance they were 14-23 points lower.

Win rates react very steeply to maze size: at industrial, 34 instead of 42 towers
moves the result from about 80% to 20%. Read single cells with that in mind.

### When to recalibrate

After changes to towers, critters, the maze generator or the army generator code:
`balance_check.py --calibrate`, then `--solve` for the army sizes. Once v2 has
enough live battles (`scripts/live_balance_stats.py`), replace the reference
quantiles with v2 data.

## 1. Era progression

- Each era's critters should be a noticeable step up from the previous era's.
- A maze built for era N should struggle against critters from era N+1 —
  this already happens for free: `generate_army()` mixes a small,
  configurable slice of next-era critters into an otherwise same-era random
  army (`game.yaml`'s `ai_generator.<era>.next_era_mean`/`next_era_var`), so
  ordinary `--era X --n 20` runs already exercise this. No dedicated test
  needed for the *natural* version.
- For a harder, explicit version — "how does an era-N maze do against a
  **full** era-(N+1) army" — use `--army-era`:
  ```bash
  scripts/sim_random_maze.py --era bronze --army-era iron --n 15
  ```

## 2. Tower/critter counters

Towers have a `tower_type` (`strong`/`fast`/`slow`/`burn`/`splash`), critters
have a `critter_type` (`tank`/`fast`/`carrier`/`bulk`/`spread`/`boss`/`health`).
The intended matchups — a maze over-invested in one tower type should be
**strong** against its listed critter type and (where known) **weak** against
its counter:

| Tower type | Strong against (intended) | Weak against (counter) |
|---|---|---|
| `fast`   | `fast` critters   | `tank` critters |
| `burn`   | `tank` critters   | *unknown — find via `--matrix`* |
| `slow`   | `boss` critters   | *unknown — find via `--matrix`* |
| `splash` | `carrier`, `bulk` critters | *unknown — find via `--matrix`* |
| `strong` | none (generalist) | none (generalist) |

`strong` towers are the deliberate baseline: no critter type is their
dedicated counter, and they're not the ideal answer to any critter type
either — every other tower type should beat *something* better than `strong`
does, and lose to *something* worse.

**Why `slow` is intended to beat `boss`/`ruler` specifically:** `boss` and
ruler-carrying critters are rare, single, high-value targets — a `slow`
tower can lock onto one and keep it slowed for its whole time in range.
Every *other* tower near that slowed target benefits too: a slowed critter
spends longer inside each tower's range, so they land more hits on it than
they would against a normal critter. `slow`'s own damage output isn't the
point — it's a force multiplier for the towers around it, which matters most
against a single tough target worth focusing everyone's fire on.

This means testing `slow` in isolation (`--tower-type slow`, an all-`slow`
maze) measures the wrong thing: it strips out every damage tower that would
otherwise benefit from the slow effect, leaving only `slow`'s own (low)
direct damage — the counter-matrix numbers for the `slow` row should not be
read the same way as for `fast`/`burn`/`strong`/`splash`. A fair test mixes
`slow` with damage towers and compares that mix's win rate against the same
mix *without* `slow`, not `slow` alone against a single critter type.

Verify a specific pair:
```bash
scripts/sim_random_maze.py --era bronze --tower-type fast --critter-type tank --n 20   # expect LOW defender win%
scripts/sim_random_maze.py --era bronze --tower-type fast --critter-type fast --n 20   # expect HIGH defender win%
```
Find the missing "weak against" column for `burn`/`slow`/`splash`, and check
the whole table at once, with the matrix mode:
```bash
scripts/sim_random_maze.py --matrix --era bronze --n 15
```

## 3. Tech investment ("getecht")

"Teched" means **workshop `item_upgrades`** applied (tower `damage`/`range`/
`reload`/effect stats, or critter `health`/`speed`/`armour` — see root
`CLAUDE.md`'s Upgrade System section), not tech-tree/era unlocks (those are
already covered by goal 1).

- An upgraded army should beat a stock (un-upgraded) maze of the same era.
- An upgraded maze should beat a stock army of the same era.

The reference mazes of `balance_check.py` use the median live tower upgrade
levels. Upgraded *armies* are still not simulated.

**Gap:** the random mode of `scripts/sim_random_maze.py` battles everything at base
stats — the sandbox `Empire` in `scripts/maze_pool.py` never populates
`item_upgrades`, and `scripts/battle_sim.py::make_battle`'s attacker `Army`
has no upgrade-level concept either. This goal **cannot be tested yet**.
Needed before it can be: a way to pass a fixed upgrade level into
`generate_random_maze()`/`generate_random_army()` and confirm how
`battle_service` reads `Empire.item_upgrades` to scale a bare `Structure`'s
stats at battle time (not yet investigated). Flag this to whoever picks up
this gap — it blocks two of the goals in this document.

## 4. Maze length vs. army strength

- Short mazes (near an era's `min_length`) should lose to an era-appropriate
  random army.
- Long mazes (near an era's `max_length`) should beat one.
- Length ranges live in `python_server/config/game.yaml`'s `maze_length`
  section, per era — that's the tuning knob if a whole era is systematically
  too easy or too hard.

```bash
scripts/sim_random_maze.py --era bronze --length 10 --n 15   # near min — expect LOW win%
scripts/sim_random_maze.py --era bronze --length 20 --n 15   # near max — expect HIGH win%
```

## 5. Randomness and variance

- Random armies also draw a small slice of previous/next-era critters (goal
  1), so outcomes should have real spread, not a fixed result — it should be
  possible (if less likely) for a short maze to catch a weak random army and
  win, or a long maze to catch a strong one and lose.
- This is exactly what running `--n 15-20` (not `--n 1`) and reading the
  **win rate**, not a single battle, is for.

## Target win-rate bands

Proposed starting point for reading `--n`-run results (defender win rate) —
adjust once real data pushes back on these:

| Matchup | Target defender win rate |
|---|---|
| Countered (goal 2's "weak against", or maze one era behind) | ~15–40% |
| Balanced / no strong edge either way | ~45–65% |
| Dominant (goal 2's "strong against", or long maze vs. same-era army) | ~75–100% |

A cell that's ~50% when it's supposed to be a hard counter (or the reverse)
is the signal to go tune `game.yaml`/`structures.yaml`/`critters.yaml`.

## Proposed additional goals

Not in the original list — worth deciding whether to adopt:

- **No universally dominant type.** Across a `--matrix` run, no tower type
  should win against *every* critter type of its era, and no critter type
  should beat *every* tower type. If one does, that's an OP flag (mirrors
  `scripts/balance_sim.py`'s existing OP/UP detection, applied to
  auto-generated mazes instead of curated ones).
- **Tech advantage should stay probabilistic, not deterministic.** A
  fully-upgraded maze beating a stock army "dominant"-band (~75-100%) rather
  than always 100% keeps goal 5's variance intact even at the top of the
  upgrade curve — worth stating explicitly once goal 3's gap is closed.
- **A maze that just fell behind an era should be able to catch up.** Goal 1
  says an era-N maze should struggle against era-(N+1) critters; it shouldn't
  say the maze is *permanently* doomed the moment that happens. Given a
  reasonable amount of additional gold/time to react (upgrade or extend), it
  should be able to recover to something like the "balanced" band. Not
  directly testable with this script yet (it builds one maze per trial, not
  a maze that reacts over time) — noted as a direction, not a current check.

## Open gaps

- Upgrade-level simulation (goal 3) — see the callout above.
- The `burn`/`slow`/`splash` "weak against" column (goal 2) is unknown —
  run `--matrix` per era and fill in the table above with what's actually
  found, then decide whether the result matches intent or needs a
  `structures.yaml`/`critters.yaml` tuning pass.
- "Catch-up after falling behind" (proposed goal) has no tooling yet — would
  need a multi-cycle simulation (grow the maze further mid-test), not a
  single-battle one.

## v2 calibration results (2026-12-22)

Baseline: `data/balancing/20261221_185454_check` (32 of 70 checks failed).
Acceptance: `data/balancing/20261222_003848_check` (11 of 70 failed, n=40 x 2 seeds, dt 30 ms).
Counter matrix (K5, n=6 per cell, noisy): `data/balancing/20261221_233706_check`.

Changed: `ai_heat` (min -7, max 18, slot_factor 0.1), `ai_generator` slots for
medieval through future, `maze_length` (v2 band), per-era `calibration` in
`scripts/balance_targets.yaml`.

Passing: K0, K1 (except stone), K2, K3 (except stone) for neolithic through future.

Open items:

- **Stone** is deliberately unchanged. Dev data shows half of all stone battles
  have no towers; stronger armies would hit new players first.
- **K4 next-era army** is 0% for every era. The critter step between eras is inherited
  from main (not caused by v2). Fixing it needs critter stats, which also affect PvP.
- **K4 stone to neolithic** step is 35 points (stone is easy by design).
- **K5 counter matrix:** 17 of 63 cells outside 20-90%, mostly `slow` towers
  (ignored by definition) and noisy single cells. Rerun with a larger `--matrix-n`
  before touching `structures.yaml`/`critters.yaml`.
- **Two simultaneous armies** against a typical iron maze give 0% defender wins.
  Attack frequency was not allowed to change, so this is only reported.
- **K0 is a calibration**, not independent proof (see above). Late eras (modern,
  future) are slightly harder than main live by design of the 55-70% target.

## AI generator and heat (2026-12-23)

`ai_generator.<era>` in `game.yaml` no longer holds min/max ranges. Per era,
four properties of an AI army are drawn from a normal distribution when the
attack is created: `waves`, `slots` (per wave), `previous_era` and `next_era`
(number of waves with critters of that era). Each has `<name>_mean` and
`<name>_var` (variance). The first values reproduce the former uniform
ranges: mean = (min+max)/2, variance = that of a uniform distribution over
min..max. Draws are rounded and never go below 1 wave, 0 era-mix waves and
1 slot. The slot draws of one army are sorted ascending, so waves still grow
towards the end.

The AI heat moves all four means (`ai_heat` in `game.yaml`, see
`ai_heat.modifiers_for_heat`):

- `slot_factor` sets the army size (waves x slots per wave): `1 + slot_factor * heat`.
- `waves_share` is the part of that growth that goes into the wave count
  (as an exponent); the rest goes into the slots per wave. The product of both
  scales is always the size factor, so the share only decides how the growth
  is distributed.
- `next_era_per_heat` / `previous_era_per_heat` move that many waves per heat
  point from the own era to the next era / from the previous era to the own
  era. This is the only part that makes critters stronger instead of more
  numerous, so it is what `slot_factor` has to be calibrated against.


Calibration (n=40 per cell, same mazes, baseline = generator and config of the
commit before this change): averaged over all nine eras, the defender win rate
is 78% (baseline) vs. 77% (new) at heat 0 and 18% vs. 22% at heat 9. With the
first guess of 0.05 waves per heat point the armies at heat 18 were clearly
harder than before, so `slot_factor` went from 0.10 to 0.09 and the era shift
to 0.03.
