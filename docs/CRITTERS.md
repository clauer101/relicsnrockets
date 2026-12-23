# Critter Overview

Reference catalog of all 35 attack units ("critters") defined in
`python_server/config/critters.yaml`, ordered by era. For every critter you get the
configured type, era and in-game description, a short summary of its role in play,
and a description of its sprite (`web/assets/sprites/critters/<name>.webp`).

Stats are a snapshot from 2026-11-24. **`critters.yaml` is the source of truth.**
If values have changed since then, trust the YAML, not this page.

**Stat legend:** Speed = hex fields per second · HP = base health · Armor = flat
damage reduction per hit · Slots = wave capacity consumed.

**Critter types**

| Type | Role |
|---|---|
| `spread` | Cheap filler, fielded in large numbers to spread tower fire |
| `tank` | Slow, high-armor damage sponge, usually multi-slot |
| `fast` | Very high speed, little or no armor; slips past slow towers |
| `health` | High HP pool with low armor; tests raw tower DPS |
| `bulk` | Balanced single-slot line unit fielded in numbers |
| `carrier` | Multi-slot vehicle that releases other critters when destroyed |
| `boss` | Hero unit that fills most of a wave on its own |

**Era order:** Stone → Neolithic → Bronze → Iron → Medieval → Renaissance →
Industrial → Modern → Future

---

## Stone Age

### Slave (`SLAVE`)

- **Type:** spread · **Era:** stone
- **Stats:** Speed 0.2 · HP 2 · Armor 0 · Slots 1
- **Description:** *"Weak and expendable, sent in swarms to overwhelm defenses. Costs almost nothing to field."*

**Role:** The very first attacker a new empire can field. Each one is trivially
easy to kill, so its only purpose is to come in numbers and tie up early towers.
It looks as poor as it plays, a barefoot figure in a loincloth, which shows it is
the cheapest unit in the game.

**Sprite:** A small, chibi-style pixel figure with short dark hair, bare skin and
only a white loincloth. It carries no weapon and has no armor.

### Clubman (`CLUBMAN`)

- **Type:** tank · **Era:** stone
- **Stats:** Speed 0.2 · HP 4 · Armor 1 · Slots 2
- **Description:** *"A basic melee brawler that takes up extra wave capacity. Stronger than a Slave but equally slow."*

**Role:** The Stone Age tank. It has a first point of armor, which teaches players
early that weak, rapid hits lose value against armored targets. It is also the
payload of the Neolithic Cart. Its shaggy hair and wooden club fit its role as a
plain brawler.

**Sprite:** A caveman with long, messy dark hair and a simple tunic made of hide or
woven fiber. He swings a heavy wooden club. The pixel art is larger and more
detailed than the Slave's.

### Scout (`SCOUT`)

- **Type:** fast · **Era:** stone
- **Stats:** Speed 0.6 · HP 1 · Armor 0 · Slots 1
- **Description:** *"Fast and fragile, dashes through defenses before towers can react. Best used in large swarms."*

**Role:** The first fast unit. With 1 HP any hit kills it, but at three times the
speed of a Slave it punishes mazes that are too short or have slow-firing towers.
The sprite shows it as a bareback rider, so it is the only mounted unit of the
Stone Age.

**Sprite:** A bare-chested rider on a chestnut-brown horse with a dark mane and
white socks, drawn at a full gallop. There is no saddle or armor.
*Note: this file is byte-identical to the Light Horseman sprite.*

---

## Neolithic

### Warrior (`WARRIOR`)

- **Type:** tank · **Era:** neolithic
- **Stats:** Speed 0.15 · HP 14 · Armor 2 · Slots 2
- **Description:** *"Reliable all-rounder with basic armor and decent health. A solid first-era attacker."*

**Role:** The Neolithic damage sponge and the slowest unit in the game. It soaks up
tower fire so that faster units behind it get through. Its heavy grey armor makes
its tank role clear at a glance.

**Sprite:** A small figure covered head to toe in bulky, silver-grey plate armor
with horned shoulder pieces and a closed helmet. Even at small size it reads as
"armored".

### Cart (`CART`)

- **Type:** carrier · **Era:** neolithic
- **Stats:** Speed 0.4 · HP 5 · Armor 1.5 · Slots 3 · **Spawns on death:** 5× Clubman
- **Description:** *"A carrier that fills three slots but releases five Clubmen on death. Hard to stop once rolling."*

**Role:** The first carrier. When it is destroyed it releases five Clubmen partway
along the path, so a defender has to kill each wave twice. It teaches players to
keep towers near the end of the maze. The covered wagon makes it obvious that it
is carrying something.

**Sprite:** A wooden two-wheeled wagon with a white canvas cover, pulled by a
single brown horse. The pixel art is simple, with clear views from all four
directions.

---

## Bronze Age

### Bowman (`BOWMAN`)

- **Type:** health · **Era:** bronze
- **Stats:** Speed 0.4 · HP 36 · Armor 0 · Slots 1
- **Description:** *"Fast enough to outpace slow towers, with decent health for its era. A versatile Bronze Age attacker."*

**Role:** A Bronze Age unit with a lot of HP and no armor. Rapid-fire towers do
full damage to it, but it lasts long enough to test whether the defense has
enough total DPS. Its light, colorful clothing matches its lack of armor.

**Sprite:** A small archer with bright red hair, a blue tunic and green trousers,
holding a bow. The palette is cheerful and there is no protective gear.

### Swordman (`SWORDMAN`)

- **Type:** tank · **Era:** bronze
- **Stats:** Speed 0.3 · HP 65 · Armor 7 · Slots 2
- **Description:** *"Well-armored melee fighter with steady movement. A dependable all-purpose attacker."*

**Role:** The Bronze Age tank. Armor 7 is a big jump from the previous eras, and
rapid, low-damage towers from earlier eras do almost nothing to it. Players need
heavy-hitting towers to stop it.

**Sprite:** A dark-haired swordsman in dark grey and green leather and cloth armor,
holding a short blade. The colors are muted and practical.

### Chariot (`CHARIOT`)

- **Type:** fast · **Era:** bronze
- **Stats:** Speed 1.3 · HP 10 · Armor 0 · Slots 1
- **Description:** *"The fastest Bronze Age unit, charging through defenses before they can react. Light armor but hard to intercept."*

**Role:** The Bronze Age fast unit. It is more than twice as fast as a Scout and
gets through gaps before towers can turn to it. Slows and long mazes are the best
counters. The chariot pulled by two horses makes its speed obvious.

**Sprite:** A golden two-wheeled war chariot with a spear-carrying driver, pulled
by two black horses. The highly detailed, almost painterly sprite stands out
against the simpler pixel art of the early eras.

---

## Iron Age

### Pikeneer (`PIKENEER`)

- **Type:** bulk · **Era:** iron
- **Stats:** Speed 0.55 · HP 17 · Armor 1.5 · Slots 1
- **Description:** *"Disciplined spearman who moves quickly in tight formation. Low damage but relentless in numbers."*

**Role:** The cheap Iron Age line soldier. It is weak alone but strong in numbers,
and it is also the payload of the Large Cart. Its simple outfit marks it as a
regular infantryman.

**Sprite:** A grey-haired spearman in an olive and yellow tunic, carrying a long
pike with a pale blade. The figure is small and simple.

### Heavy Horseman (`HORSEMAN_SLOW`)

- **Type:** tank · **Era:** iron
- **Stats:** Speed 0.2 · HP 120 · Armor 9 · Slots 2
- **Description:** *"Heavily armored cavalry that shrugs off most damage. Slow but nearly unstoppable."*

**Role:** The Iron Age tank. It has the highest armor of its era and moves at only
walking pace. Because it is so slow it spends a long time under fire, but only
high-damage towers can get through its armor.

**Sprite:** A grey-haired rider with a red scarf over the lower face, on a dusky
pink-grey horse marked with a red brand. The horse walks slowly with its head
down.

### Light Horseman (`HORSEMAN_FAST`)

- **Type:** fast · **Era:** iron
- **Stats:** Speed 1.4 · HP 24 · Armor 0 · Slots 1
- **Description:** *"Swift cavalry that outpaces most tower fire. Fragile but nearly impossible to intercept."*

**Role:** The fast counterpart to the Heavy Horseman. Iron Age players fielding
both see one rider crawl and the other race past. Without slows it gets through
almost any maze.

**Sprite:** Identical to the Scout: a bare-chested rider on a galloping chestnut
horse with white socks. *A dedicated sprite would separate it visually from its
Stone Age counterpart.*

### Legionary (`LEGIONARY`)

- **Type:** health · **Era:** iron
- **Stats:** Speed 0.3 · HP 61 · Armor 0 · Slots 1
- **Description:** *"Rome's elite infantry with excellent armor and methodical advance. Relentless and hard to stop."*

**Role:** The Iron Age HP sponge. Despite its armored look and the "excellent armor"
in its description, it has armor 0 and relies only on its large health pool.
Fast-firing towers counter it well.

**Sprite:** A classic Roman legionary with a steel helmet with cheek guards, a red
tunic, segmented armor and a large red rectangular shield (scutum) with a yellow
emblem.

### Large Cart (`LARGE_CART`)

- **Type:** carrier · **Era:** iron
- **Stats:** Speed 0.5 · HP 15 · Armor 3 · Slots 4 · **Spawns on death:** 4× Pikeneer
- **Description:** *"A massive carrier that deploys three Pikeneers on destruction. Four slots but delivers a dangerous payload."*

**Role:** The Iron Age carrier. Its own body is fragile, but its Pikeneer payload
can overwhelm towers near the goal. Its larger wagon and team of two horses make
it clearly the upgraded version of the Neolithic Cart.

**Sprite:** A covered wagon with a cream-colored canvas cover and spoked wheels,
pulled by two brown horses. It is more detailed and painterly than the
Neolithic Cart.

### The Swordmaster (`THE_SWORDMASTER`)

- **Type:** boss · **Era:** iron
- **Stats:** Speed 0.4 · HP 306 · Armor 4.5 · Slots 7 · **Boss**
- **Description:** *"An ancient legend who fills an entire wave alone. Enormous health and damage that no single tower can handle."*

**Role:** The first boss. It fills a whole wave on its own and has as much HP as a
dozen regular units. It tests whether a defense can focus damage on one target.
Its calm, lone-swordsman look fits a legendary duelist.

**Sprite:** A silver-haired swordsman in a long black coat with gold trim, a
curved blade with a gold handle on his back. The style is anime-inspired.

---

## Medieval

### Crusader (`CRUSADER`)

- **Type:** spread · **Era:** medieval
- **Stats:** Speed 0.55 · HP 85 · Armor 5 · Slots 1
- **Description:** *"A well-rounded holy warrior with solid armor and decent speed. The backbone of medieval assaults."*

**Role:** The Medieval mass unit. It has solid armor at single-slot cost and fills
waves in large numbers. Its iconic look makes it the face of the era.

**Sprite:** A knight with a flat-topped great helm, a white surcoat with a red cross
and a long sword on his back. It is drawn in a detailed, painterly pixel style.

### Knight (`KNIGHT`)

- **Type:** tank · **Era:** medieval
- **Stats:** Speed 0.4 · HP 240 · Armor 11 · Slots 3
- **Description:** *"Encased in full plate armor, the Knight absorbs enormous punishment. Takes two slots but is extremely hard to bring down."*

**Role:** The Medieval tank. With armor 11 it is close to immune to anything but
heavy towers. It takes three slots (not two, as the description says).

**Sprite:** A small knight in full grey plate armor with a red tabard and a large
red shield bearing a golden lion. The pixel style is chunky and retro.

### Samurai (`SAMURAI`)

- **Type:** fast · **Era:** medieval
- **Stats:** Speed 1.5 · HP 65 · Armor 0 · Slots 1
- **Description:** *"An extremely fast duelist who darts past slow defenses. Less armored than Western knights but far quicker."*

**Role:** The Medieval fast unit and the payload of the Siege Ram. The contrast with
the Western knights is clear in the sprite: no plate armor, just a dark robe and
a drawn blade.

**Sprite:** A grey-haired swordsman in a long black robe, holding a thin katana low
at his side. The style is anime-like and similar to the Swordmaster.

### Siege Ram (`SIEGE_RAM`)

- **Type:** carrier · **Era:** medieval
- **Stats:** Speed 0.6 · HP 63 · Armor 8 · Slots 4 · **Spawns on death:** 3× Samurai
- **Description:** *"A slow carrier that carries Crusaders and deals massive damage. Three slots of nearly unstoppable force."*

**Role:** The Medieval carrier. Heavy armor protects it, and when it is destroyed
it releases three fast Samurai at once, which is especially dangerous near the
goal. *(The description mentions Crusaders and three slots; the config releases
Samurai and uses four slots.)*

**Sprite:** A wooden siege ram on four wheels with a pointed canvas roof and an
iron-capped battering ram hanging inside. It is drawn in brown wood tones.

### Condotteri (`CONDOTTERI`)

- **Type:** health · **Era:** medieval
- **Stats:** Speed 0.55 · HP 110 · Armor 1 · Slots 1
- **Description:** *"A battle-hardened mercenary with above-average health and good speed. Reliable all-rounder of the medieval era."*

**Role:** The Medieval HP unit. It has a large health pool with almost no armor,
which makes it a good target for fast-firing towers. Its flashy outfit fits an
Italian mercenary captain.

**Sprite:** A mercenary in ornate dark-red and bronze armor with a plumed helmet
(red and green feather) and a sword. It is the most colorful unit of its era.

### Handgunner (`HANDGUNNER`)

- **Type:** bulk · **Era:** medieval
- **Stats:** Speed 0.65 · HP 76 · Armor 2 · Slots 1
- **Description:** *"Early gunpowder unit combining strong armor with high speed. Blends firepower with surprising mobility."*

**Role:** The Medieval line soldier and the first unit with gunpowder. It points
ahead to the Renaissance. It is quick for a single-slot unit but has little
armor.

**Sprite:** A soldier with a steel kettle helmet, a green coat over grey armor and
a long early firearm (arquebus). He has a mustache and a serious expression.

---

## Renaissance

### The King (`THE_KING`)

- **Type:** boss · **Era:** renaissance
- **Stats:** Speed 1.0 · HP 1350 · Armor 13 · Slots 10 · **Boss**
- **Description:** *"A legendary ruler who fills an entire wave with impossible health and crushing damage. Bring your best defenses."*

**Role:** The second boss. Unusually for a boss, it is fast (speed 1.0), so it
combines a huge HP pool with high armor and speed. Only strong, focused defenses
can stop it.

**Sprite:** A white-bearded king with a golden crown, in a flowing red and gold
royal robe. It is a small, richly colored chibi figure.

### Ninja (`NINJA`)

- **Type:** fast · **Era:** renaissance
- **Stats:** Speed 1.6 · HP 85 · Armor 0 · Slots 1
- **Description:** *"The fastest Renaissance unit, slipping through gaps before towers can respond. Low armor but nearly impossible to catch."*

**Role:** The Renaissance fast unit. It has no armor but is so fast that slows and
long mazes are required. The all-black outfit matches its role as an infiltrator.

**Sprite:** A ninja masked from head to toe in black and dark grey, with a sword on
his back. Only the eyes are visible.

### Musketeer (`MUSKETEER`)

- **Type:** bulk · **Era:** renaissance
- **Stats:** Speed 0.7 · HP 100 · Armor 3 · Slots 1
- **Description:** *"Well-armored gunner that advances steadily under fire. Good balance of health, speed, and durability."*

**Role:** The Renaissance line soldier and the payload of the Cargo airship. It is a
balanced single-slot unit fielded in numbers.

**Sprite:** A musketeer with a wide brimmed hat and plume, a red tabard with a white
cross and a long musket over the shoulder. The style is clearly inspired by the
classic Three Musketeers.

### Dragoon (`DRAGOONER`)

- **Type:** tank · **Era:** renaissance
- **Stats:** Speed 0.7 · HP 300 · Armor 14 · Slots 3
- **Description:** *"Mounted gunner combining speed with solid armor. A well-rounded attacker that hits hard and moves fast."*

**Role:** The Renaissance tank. Unlike earlier tanks it is not slow: armor 14 at
speed 0.7 means it gets through faster while still shrugging off light fire.

**Sprite:** A rider in dark armor with a red plume, carrying a musket, on a black
horse in dark barding. The painterly style is dark and imposing.

### Cargo (`CARGO`)

- **Type:** carrier · **Era:** renaissance
- **Stats:** Speed 0.9 · HP 69 · Armor 4.5 · Slots 3 · **Spawns on death:** 3× Musketeer
- **Description:** *"A heavy transport that deploys three Musketeers on death. Takes four slots but delivers a fearsome payload."*

**Role:** The Renaissance carrier and the first one that is visibly airborne. It is
fast for a carrier and drops three Musketeers when destroyed. *(It uses three
slots, not four as the description says.)*

**Sprite:** A white, cigar-shaped airship (zeppelin) with a small gondola
underneath. It is drawn cleanly with soft shading. Its industrial look is ahead
of its Renaissance era.

---

## Industrial

### Soldier (`SOLDIER`)

- **Type:** health · **Era:** industrial
- **Stats:** Speed 0.75 · HP 251 · Armor 6 · Slots 1
- **Description:** *"Industrial-era infantry with solid health and armor. The dependable backbone of modern assaults."*

**Role:** The standard infantry of the late eras. It is the payload of both the
Transporter and the Helicopter, so it keeps appearing in the Modern era.

**Sprite:** A young soldier with a camouflage helmet, a green jacket and dark
trousers, holding a rifle. It is a small chibi figure.

### Motorbike (`MOTORBIKE`)

- **Type:** fast · **Era:** industrial
- **Stats:** Speed 1.7 · HP 139 · Armor 0 · Slots 1
- **Description:** *"Blazing fast reconnaissance unit that tears through defenses at top speed. Light armor compensated by sheer velocity."*

**Role:** The Industrial fast unit. A motorized rider takes over from the horse,
which marks the jump to the machine age.

**Sprite:** A rider in brown leather with a helmet on a vintage motorcycle with
saddlebags. The colors are warm sepia, like a dispatch rider from the World
Wars.

### Small Tank (`SMALL_TANK`)

- **Type:** tank · **Era:** industrial
- **Stats:** Speed 0.4 · HP 500 · Armor 16 · Slots 3
- **Description:** *"Compact armored vehicle with exceptional armor that shrugs off light fire. Slow but nearly immune to most damage."*

**Role:** The first true armored vehicle. It is slow and ignores almost all light
fire, so the defense needs high damage per shot.

**Sprite:** A compact tank in green camouflage with a short-barreled turret and a
small blue emblem on the turret. It is drawn from above in a clean comic style.

### Transporter (`TRANSPORTER`)

- **Type:** carrier · **Era:** industrial
- **Stats:** Speed 0.6 · HP 150 · Armor 7 · Slots 10 · **Spawns on death:** 8× Soldier
- **Description:** *"A hulking carrier that deploys eight Soldiers on death. Takes ten slots but delivers a full squad."*

**Role:** The largest carrier. It takes ten slots, about as many as a boss, and
releases a full squad of eight Soldiers. If it is destroyed late in the maze,
those Soldiers can overwhelm the defense.

**Sprite:** An olive-green military truck with a canvas-covered cargo bed and big
off-road tires.

---

## Modern

### Siege Tank (`SIEGE_TANK`)

- **Type:** tank · **Era:** modern
- **Stats:** Speed 0.45 · HP 700 · Armor 20 · Slots 3
- **Description:** *"Massively armored siege vehicle with near-impenetrable defense. Slow but almost impossible to destroy."*

**Role:** The Modern tank with armor 20, enough to ignore all but the heaviest
towers. The long-barreled main battle tank makes clear that this is no longer
the improvised armor of the Industrial era.

**Sprite:** A modern main battle tank in dark grey with an angular turret and a
long main gun. It is detailed and drawn in a realistic style.

### Special Ops (`SPECOPS`)

- **Type:** bulk · **Era:** modern
- **Stats:** Speed 0.8 · HP 390 · Armor 5 · Slots 1
- **Description:** *"Elite special forces with advanced armor and tactical precision. Balanced speed and durability."*

**Role:** The Modern line soldier. It is balanced and comes in numbers, and it is
also the payload of the Future Mech Warrior. All-black tactical gear sets it
apart from the green regular infantry.

**Sprite:** An operator in black tactical gear with a full helmet and visor, with
no visible face. It is a small figure in grey and black.

### Helicopter (`HELI`)

- **Type:** fast · **Era:** modern
- **Stats:** Speed 1.8 · HP 167 · Armor 0 · Slots 2 · **Spawns on death:** 2× Soldier
- **Description:** *"The fastest modern unit, deploying Soldiers on crash. Weak armor but nearly impossible to intercept."*

**Role:** A cross between a fast unit and a carrier. It is very fast and still
releases two Soldiers when it is shot down, so it has to be killed early.

**Sprite:** A helicopter with a black and gold striped body, a blurred rotor and a
large dark shadow on the ground beneath it, which shows that it is flying.

### The General (`THE_GENERAL`)

- **Type:** boss · **Era:** modern
- **Stats:** Speed 0.5 · HP 2570 · Armor 25 · Slots 18 · **Boss**
- **Description:** *"Supreme commander with devastating power and near-impenetrable armor. A wave-filling behemoth of modern warfare."*

**Role:** The last and strongest boss: 18 slots, 2570 HP and armor 25. In play it is
a slow fortress. On screen it is a small, plain uniformed figure, which makes its
toughness all the more surprising.

**Sprite:** An officer in a plain olive-green uniform with a peaked cap. It is a
small chibi figure with no visible weapon or decoration.

---

## Future

### Drone (`DRONE`)

- **Type:** fast · **Era:** future
- **Stats:** Speed 2.0 · HP 199 · Armor 0 · Slots 0.6
- **Description:** *"A fast and agile flying unit with light armor. Difficult to hit but vulnerable to area damage."*

**Role:** The fastest unit in the game, and the only one that uses less than one
slot, so many drones fit into a single wave. Area-damage towers are the intended
counter.

**Sprite:** A quadcopter drone with a dark grey frame, four rotors on X-shaped arms
and blue accent lights. It is drawn from above.

### Mech Warrior (`MECH_WARRIOR`)

- **Type:** tank · **Era:** future
- **Stats:** Speed 0.5 · HP 1100 · Armor 29 · Slots 4 · **Spawns on death:** 2× Special Ops
- **Description:** *"A two-slot combat mech with heavy armor that releases Special Ops on destruction. The pinnacle of future warfare."*

**Role:** The final tank, with the highest armor in the game (29). When destroyed it
releases two Special Ops, so it is tank and carrier in one. *(It uses four slots,
not two as the description says.)*

**Sprite:** A two-legged combat mech in grey urban camouflage with cyan sensor
lights and weapon arms. Its 8-column sprite sheet has more animation frames than
any other critter. The sprite file is `mech_warrior2.webp` (the older, unused
`mech_warrior` sprite was removed).

---

## Mismatches Between Config, Descriptions and Sprites

Found while compiling this page. These are not fixed here.

| Critter | Issue |
|---|---|
| `WARRIOR` | Description says "first-era attacker", but era is `neolithic` (second era) |
| `LEGIONARY` | Description says "excellent armor", config has `armour: 0` |
| `LARGE_CART` | Description says "three Pikeneers", config spawns 4 |
| `KNIGHT` | Description says "two slots", config has 3 |
| `SIEGE_RAM` | Description says "carries Crusaders" and "three slots", config spawns 3× `SAMURAI` and has 4 slots |
| `CARGO` | Description says "four slots", config has 3 |
| `MECH_WARRIOR` | Description says "two-slot", config has 4 |
| `SCOUT` / `HORSEMAN_FAST` | Byte-identical sprite files |
| Unused sprite folders | `light_cavalry/`, `war_carriage/`, `mech_warrior/` are not referenced in `critters.yaml` |
