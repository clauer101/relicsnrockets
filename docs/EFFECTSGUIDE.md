# Effects Guide — Towers, Critters & Empire

Wie neue Effects hinzugefügt werden und wie das bestehende System funktioniert.

---

## Übersicht: Relevante Dateien

| Datei | Rolle |
|---|---|
| `config/structures.yaml` | Shot-Effect-Keys je Tower definieren |
| `config/critters.yaml` | (keine Effects — nur `armour`, `spawn_on_death`) |
| `config/knowledge.yaml` | Empire-Effects via Knowledge-Items |
| `models/items.py` → `ItemDetails` | `effects: dict` aus YAML laden |
| `models/structure.py` → `Structure` | `effects: dict` zur Laufzeit |
| `models/shot.py` → `Shot` | `effects: dict` kopiert vom Structure |
| `models/critter.py` → `Critter` | Status-Felder (`slow_*`, `burn_*`) |
| `engine/battle_service.py` | Shot-Effects & Empire-Modifikatoren anwenden |
| `engine/empire_service.py` | `recalculate_effects()`, Life-Regen |
| `web/js/views/defense.js` | Effects-Anzeige in Tower-Details |

---

## Teil 1: Shot-Effects (Tower → Critter)

Shot-Effects werden beim Schuss auf einen Critter angewendet. Sie stehen in `structures.yaml` und werden zur Laufzeit in `Shot.effects` kopiert.

### Slow / Stun
```yaml
effects: {slow_duration: 2000, slow_ratio: 0.3}
```
- `slow_duration` (ms): Wie lange der Slow dauert.
- `slow_ratio` (0.0–1.0): Geschwindigkeitsmultiplikator. `0` = vollständiger Stun.
- Stackt **nicht** — neue Treffer überschreiben den laufenden Timer.

### Burn / DoT
```yaml
effects: {burn_duration: 3000, burn_dps: 2.0}
```
- `burn_duration` (ms): Wie lange der Burn dauert.
- `burn_dps` (float): Schaden pro Sekunde — ignoriert Armour.
- Stackt **nicht** — neue Treffer überschreiben Timer und dps.
- Tower mit `damage: 0` + Burn: nur DoT-Schaden (kein Direktschaden).

### Splash
```yaml
effects: {splash_radius: 0.6}
```
- `splash_radius` (float, Hex-Einheiten): Trifft alle Critter im Radius um den Primärtreffer.
- Implementiert in `_apply_shot_damage` → alle Critter im Radius erhalten vollen Schaden (inkl. Burn/Slow falls auch gesetzt).
- `_VISUAL_SPLASH = 3` → Projektil-Typ für den Client.

### Armour-Verhalten
- **Direktschaden**: `max(1.0, damage - critter.armour)` — Mindestschaden 1 pro Schuss
- **Burn-DoT**: ignoriert Armour vollständig
- **Slow/Stun**: kein Schaden, Armour irrelevant

### Binäre Effects (0/1-Flags)

| Effect-Key | Beschreibung |
|---|---|
| `spy_workshop` | > 0 → Workshop-Sektion im Spionage-Bericht aktiviert |
| `ruler_unlock` | > 0 → Ruler-Panel im Status-View angezeigt; Ruler kann einer Armee zugewiesen werden |
| `enable_army` | > 0 → Army-Nav-Link und Army-View freigeschaltet |
| `enable_techtree` | > 0 → Tech-Tree-Nav-Link und Tech-Tree-View freigeschaltet |
| `enable_workshop` | > 0 → Workshop-Nav-Link und Workshop-View freigeschaltet |
| `enable_messages` | > 0 → Messages-Nav-Link und Social-View freigeschaltet |

---

## Teil 2: Empire-Effects (Globalmodifikatoren)

Empire-Effects werden durch abgeschlossene Knowledge-Items freigeschaltet und via `recalculate_effects()` auf das Empire-Dict angewendet. Sie sind persistent und gelten für alle Aktionen des Empires.

### Ressourcen & Wirtschaft

| Effect-Key | Typ | Beschreibung |
|---|---|---|
| `gold_offset` | float | Goldertrag pro Sekunde (additiv) |
| `gold_modifier_per_building` | float | Percentage gold bonus per completed building: all sources are summed and multiplied by the number of completed buildings, `gold_modifier += completed_buildings × v` (stacks additively with the other gold modifiers, see `EmpireService.building_gold_modifier`) |
| `gold_interest` | float (0.0–1.0) | Zinssatz **pro Stunde** auf das aktuelle Gold: alle `gold_interest`-Effects werden aufaddiert zum Gesamtzinssatz. `0.01` = +1% mehr Gold-Ertrag pro Stunde. Intern wird pro Sekunden-Tick `aktuelles_gold × zinssatz / 3600` addiert (siehe `EmpireService._generate_resources`) |
| `culture_offset` | float | Kulturertrag pro Sekunde (additiv) |
| `culture_interest` | float (0.0–1.0) | Zinssatz **pro Stunde** auf die aktuelle Kultur: `aktuelle_culture × zinssatz / 3600` pro Sekunde (analog zu `gold_interest`). `0.01` = +1% pro Stunde |
| `life_regen_modifier` | float | Life-Regen pro Sekunde (additiv) |
| `life_modifier` | float (0.0–1.0+) | Multiplikator auf `life_regen_modifier`: `regen = life_regen_modifier × (1 + life_modifier)` |

### Bürger & Bevölkerung

| Effect-Key | Typ | Beschreibung |
|---|---|---|
| `citizen_cost_modifier` | float 0–1 | Bürgerpreis in Kultur reduziert: `preis × (1 − v)` |
| `citizen_effect_modifier` | float ≥0 | Addiert auf `citizen_effect`: `base + v` — erhöht alle Bürger-Boni |
| `free_citizens_offset` | float ≥0 | Senkt die Anzahl der Citizen, auf der der **Citizen-Preis** basiert, um N: der n-te Citizen kostet wie der (n − N)-te, mindestens der erste. N Citizen sind also praktisch geschenkt. Wirkt nur auf den Preis, nicht auf Einkommen oder Forschung |
| `other_citizen_gold_modifier` | float | Artists und Scientists tragen zusätzlich zu Gold bei: `gold_modifier += (artists + scientists) × v` |
| `critter_gold_modifier` | float | Bonus-Gold am Kampfende: Verteidiger erhält zusätzlich `defender_gold_earned × v` Gold (analog zum PvP-Gold-Bonus, siehe `_apply_critter_gold_bonus` in `battle_task.py`) |

### Kosten-Reduktionen

| Effect-Key | Typ | Beschreibung |
|---|---|---|
| `tile_cost_modifier` | float 0–1 | Goldkosten für neue Land-Tiles: `preis × (1 − v)` |
| `building_cost_modifier` | float 0–1 | Goldkosten für Gebäude: `gold_cost × (1 − v)` (nur bei Gebäuden, nicht Knowledge) |
| `wave_cost_modifier` | float 0–1 | Goldkosten für neue Wellen: `preis × (1 − v)` |
| `wave_era_cost_modifier` | float 0–1 | Goldkosten für Wave-Era-Upgrades: `preis × (1 − v)` |

### One-time era entry rewards

Paid once per era when an empire enters that era (see `EmpireService._pay_era_entry_reward`). The amount is the empire's effect value at that moment, including the item that caused the era change. Each era is recorded in `Empire.rewarded_eras`, so the reward is never paid twice, even if the item is later lost and completed again. Gains made after entering an era are not paid retroactively. Jumping several eras at once pays once.

| Effect-Key | Typ | Beschreibung |
|---|---|---|
| `gold_lump_sum_on_era_entry` | float | Einmaliger Gold-Bonus beim Eintritt in eine neue Era |
| `culture_lump_sum_on_era_entry` | float | Einmaliger Kultur-Bonus beim Eintritt in eine neue Era |

### Einmalige Ruler-Skill-Boni (One-Shot)

Diese Keys werden **nicht** in `empire.effects` gespeichert. Sie feuern einmalig beim Erreichen der entsprechenden Ruler-Skill-Stufe.

| Effect-Key | Typ | Beschreibung |
|---|---|---|
| `gold_lump_sum_on_skill_up` | float | Einmaliger Gold-Bonus bei Skill-Up auf diese Stufe |
| `culture_lump_sum_on_skill_up` | float | Einmaliger Kultur-Bonus bei Skill-Up auf diese Stufe |

**Beispiel in `rulers.yaml`:**
```yaml
q:
  - gold_lump_sum_on_skill_up: 500    # Stufe 1
  - gold_lump_sum_on_skill_up: 2000   # Stufe 2
```

### Baugeschwindigkeit & Forschung

| Effect-Key | Typ | Beschreibung |
|---|---|---|
| `build_speed` | float | Baubeschleunigung (additiv auf Fortschritt) |
| `research_speed` | float | Forschungsbeschleunigung (additiv auf Fortschritt) |

### Wellen-Timing

| Effect-Key | Typ | Beschreibung |
|---|---|---|
| `wave_delay_offset` | float (ms) | Verzögerung zwischen Wellen-Spawns (positiv = langsamer) |

### Kampf & Belagerung

| Effect-Key | Typ | Beschreibung |
|---|---|---|
| `restore_life_during_battle_modifier` | float ≥0 | Addiert Life-Regen während aktiver Verteidigung (Battle-Phase): `regen = life_regen_modifier + v` |
| `restore_life_after_win_offset` | float | Stellt nach einer **gewonnenen** Verteidigung Leben wieder her (Gegenstück zu `restore_life_after_loss_offset`). Gilt für jeden Kampfausgang, ist nach oben durch `max_life` begrenzt. Die Basis aus `game.yaml` gilt nur nach einer Niederlage |
| `enemy_siege_time_modifier` | float 0–1 | **Angreifer-Effekt**: reduziert die Belagerungszeit eigener Angriffe: `siege × (1 − v)` |
| `ruler_reached_gold_steal_ratio` | float 0–1 | **Attacker effect**: every time the attacker's ruler critter reaches the enemy base, its owner steals `defender_gold × v` gold. Applies on **any** battle result, win or loss. With several attackers, each arriving ruler steals for its own owner (`battle.ruler_reached_uids`), capped by the defender's gold. Paid out with the rest of the loot at battle end; see `_compute_and_apply_loot` in `battle_task.py` |

**Hinweis zu `enemy_siege_time_modifier`**: Dieser Effect liegt beim **Angreifer** (nicht beim Verteidiger). Der bestehende `siege_time_modifier` liegt beim Verteidiger und reduziert die Zeit, die Angreifer in seiner Basis verbringen.

---

## Building Boost (spatial effect)

| Key | Where | Meaning |
|-----|-------|---------|
| `building_boost_effect` | building `effects` | Boosts neighbor buildings; fraction (`0.2` = +20%), not summed into empire effects |
| `tower_boost_effect` | building `effects` | Boosts neighbor towers; same unit |
| `building_boost_neighbor` | building attribute | Boosted tiles by number: `a1…` (ring 1), `b1…` (ring 2) |

`building_boost_effect` raises every effect of a building, negative ones included, except
`enable_*`, `spy_*`, `ruler_unlock`, `map_vision_radius_offset` and the boosts themselves.
`tower_boost_effect` damage, fire rate, `burn_dps` and slow strength (`1 - slow_ratio`) of towers. Only completed, placed buildings boost;
several boosters add up. Logic: `engine/building_boost.py`.

Numbering starts straight north of the top tile of the leftmost column and runs clockwise.
A successor inherits the list only if it has the same footprint.

![Boost tile numbers per footprint](boost_tiles.png)

Regenerate the chart with `python scripts/boost_tiles_chart.py`.

---

## Teil 3: Critter-Buffs (Angreifer-Empire)

Diese Effects im Angreifer-Empire verstärken alle gespawnten Critter. Angewendet in `_step_armies` und `_make_critter_from_item`.

| Effect-Key | Typ | Beschreibung |
|---|---|---|
| `speed_modifier` | float (0.0–1.0+) | `critter.speed × (1 + speed_modifier)` |
| `health_modifier` | float (0.0–1.0+) | `critter.health × (1 + health_modifier)` |
| `armour_modifier` | float (0.0–1.0+) | `critter.armour × (1 + armour_modifier)` |

**Beispiel**: `health_modifier: 0.5` → Critter haben +50% HP.

---

## Teil 4: Tower-Buffs (Verteidiger-Empire)

Diese Effects im Verteidiger-Empire verstärken alle aktiven Türme. Angewendet live in `_step_towers`.

| Effect-Key | Typ | Beschreibung |
|---|---|---|
| `damage_modifier` | float (0.0–1.0+) | `shot.damage × (1 + damage_modifier)` |
| `range_modifier` | float (0.0–1.0+) | `structure.range × (1 + range_modifier)` — erhöht Angriffsreichweite |
| `reload_modifier` | float (0.0–1.0+) | `reload_decrement = dt_ms × (1 + reload_modifier)` — Tower feuert schneller |

**Beispiel**: `reload_modifier: 0.5` → Tower lädt 50% schneller nach.

---

## Neuen Shot-Effect hinzufügen — Schritt für Schritt

### 1. YAML: Keys im Tower definieren

`config/structures.yaml` — neuen Effect-Key(s) eintragen:

```yaml
MY_TOWER:
  effects: {my_effect_duration: 3000, my_effect_value: 2.5}
```

Keys können beliebig benannt werden — sie werden als `dict[str, float]` durchgereicht.

---

### 2. Critter-Statusfelder anlegen

`models/critter.py` — Felder für den laufenden Zustand des Critters hinzufügen:

```python
@dataclass
class Critter:
    # ... bestehende Felder ...
    my_effect_remaining_ms: float = 0.0
    my_effect_value: float = 0.0
```

---

### 3. Effect beim Treffer anwenden

`engine/battle_service.py` → `_apply_shot_damage(battle, shot)`:

```python
# MY_EFFECT
if "my_effect_duration" in shot.effects or "my_effect_value" in shot.effects:
    critter.my_effect_remaining_ms = float(shot.effects.get("my_effect_duration", 3000.0))
    critter.my_effect_value        = float(shot.effects.get("my_effect_value", 1.0))
```

---

### 4. Effect im Tick-Loop verarbeiten

`engine/battle_service.py` → `_move_critter(battle, critter, dt_ms)`:

```python
# MY_EFFECT tick
if critter.my_effect_remaining_ms > 0:
    tick_ms = min(dt_ms, critter.my_effect_remaining_ms)
    # ... Logik anwenden, z.B. Schaden oder Modifikator ...
    critter.my_effect_remaining_ms = max(0.0, critter.my_effect_remaining_ms - dt_ms)
```

---

### 5. Effect-Zustand an Client senden

`engine/battle_service.py` — im Broadcast-Dict des Critters ergänzen:

```python
"my_effect_remaining_ms": max(0, critter.my_effect_remaining_ms),
```

---

### 6. Visual Shot-Type (optional)

`engine/battle_service.py` → `_shot_visual_type(effects)`:

```python
# Neue Konstante oben:
_VISUAL_MY_EFFECT = 4

# In der Funktion:
if "my_effect_duration" in effects or "my_effect_value" in effects:
    return _VISUAL_MY_EFFECT
```

Der Shot-Type wird an den Client gesendet; `hex_grid.js` kann ihn für Farbe/Sprite des Projektils nutzen.

---

### 7. Effect in Tower-Details anzeigen (optional)

`web/js/views/defense.js` — im Effects-Block der `_showTileDetails`-Funktion.

Die bestehende Anzeige gibt alle Effect-Keys automatisch aus:
```js
Object.entries(s.effects).map(([k, v]) => k + ': ' + v).join(', ')
```
Falls eine schönere Darstellung gewünscht ist, dort eigene Labels eintragen.


### 8. Textbeschreibung für neue effects:

Neue effects bekommen einen Eintrag in `web/js/lib/format.js` → `EFFECT_META`:

```js
my_new_effect: ['🔧', 'My label', (v) => `+${(v * 100).toFixed(0)}%`, 'Description shown in tooltips'],
```

Format: `[icon, label, valueFn, description]`

`i18n.js` re-exportiert nur `formatEffect` als Legacy-Shim — **alle Effect-Beschreibungen gehören in `format.js`**, nicht in `i18n.js`.


### 9. Testing

Für jeden effect muss ein unit test geschrieben werden