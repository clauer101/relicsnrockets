"""Central registry of all empire effect keys.

Each entry: (key, icon, label, description)
Keep in sync with EFFECT_META in web/js/lib/format.js.
"""
from __future__ import annotations

EMPIRE_EFFECT_KEYS: list[tuple[str, str, str, str]] = [
    # Resources
    ("gold_offset",                             "💰", "Gold income",                     "Increases gold production by a fixed amount"),
    ("gold_modifier",                           "💰", "Gold bonus",                      "Increases gold production by a multiplier"),
    ("gold_modifier_per_building",              "💰", "Gold per building",               "Increases gold production by a percentage for each completed building"),
    ("gold_interest",                           "💰", "Gold interest",                   "Increases gold income by a percentage of current gold per hour"),
    ("culture_offset",                          "🎭", "Culture income",                  "Increases culture production by a fixed amount"),
    ("culture_modifier",                        "🎭", "Culture bonus",                   "Increases culture production by a multiplier"),
    ("culture_interest",                        "🎭", "Culture interest",                "Increases culture income by a percentage of current culture per hour"),
    ("life_regen_modifier",                     "❤️", "Life regen",                      "Increases life energy regeneration"),
    ("max_life_modifier",                       "❤️", "Max life",                        "Increases maximum life"),
    ("restore_life_after_loss_offset",          "❤️", "Life restore",                    "Restores life after a lost battle"),
    ("restore_life_after_win_offset",           "❤️", "Life restore (victory)",          "Restores life after successfully defending"),
    # Building & Research
    ("build_speed_modifier",                    "🏗",  "Build speed",                    "Accelerates building construction by a multiplier"),
    ("build_speed_offset",                      "🏗",  "Build speed",                    "Accelerates building construction by a fixed amount"),
    ("research_speed_modifier",                 "🔬", "Research speed",                  "Accelerates research by a multiplier"),
    ("research_speed_offset",                   "🔬", "Research speed",                  "Accelerates research by a fixed amount"),
    ("research_effort_modifier",                "🔬", "Research effort",                 "Reduces the required effort of each research"),
    ("scientist_citizen_bonus",                 "🔭", "Scientist bonus",                 "Increases the research speed bonus per scientist citizen"),
    ("gold_lump_sum_after_research",            "💰", "Research reward",                 "Grants a one-time gold bonus each time a research is completed"),
    ("gold_lump_sum_on_era_entry",              "💰", "New era gold reward",             "Grants a one-time gold bonus when your empire enters a new era"),
    ("culture_lump_sum_on_era_entry",           "🎭", "New era culture reward",          "Grants a one-time culture bonus when your empire enters a new era"),
    # Workshop
    ("workshop_cost_modifier",                  "🔧", "Workshop discount",               "Reduces the gold cost of workshop item upgrades"),
    ("building_boost_effect",                   "✨",  "Boosts nearby economy",          "Boosts the effects of neighboring buildings"),
    ("tower_boost_effect",                      "✨",  "Boosts nearby defense",          "Boosts damage, fire rate, burn and slow of neighboring towers"),
    # Travel & Siege
    ("travel_time_modifier",                    "🚀", "Travel speed",                    "Reduces travel time of armies by a percentage"),
    ("travel_offset",                           "🚀", "Travel time",                     "Modifies travel time of armies"),
    ("siege_offset",                            "⚔️", "Siege time",                      "Modifies siege time of armies"),
    ("siege_time_modifier",                     "⚔️", "Siege speed",                     "Accelerates siege by a multiplier"),
    ("enemy_siege_time_modifier",               "⚔️", "Siege corruption",                "Reduces the siege duration of your own attacks"),
    ("max_siege_construction_speed_modifier",   "🏗",  "Max siege disruption",           "Maximum construction speed reduction during siege"),
    ("siege_construction_speed_per_army_modifier","🏗","Siege resilience",               "Reduces the construction speed penalty per besieging army"),
    # Army & Waves
    ("wave_delay_offset",                       "⏳", "Wave delay",                      "Increases delay between incoming waves"),
    ("wave_cost_modifier",                      "⚔️", "Wave discount",                   "Reduces the gold cost of adding new waves to armies"),
    ("wave_era_cost_modifier",                  "⚔️", "Wave era discount",               "Reduces the gold cost of upgrading wave era"),
    ("wave_slot_cost_modifier",                 "⚔️", "Wave slot discount",              "Reduces the gold cost of purchasing additional critter slots"),
    # Battle / Defense
    ("restore_life_during_battle_modifier",     "❤️", "Battle life regen",               "Adds to life regeneration while in battle"),
    # Costs
    ("citizen_cost_modifier",                   "🫂", "Citizen discount",                "Reduces the culture cost of acquiring new citizens"),
    ("tile_cost_modifier",                      "🗺️", "Land discount",                   "Reduces the gold cost of acquiring new land tiles"),
    ("building_cost_modifier",                  "🏗",  "Building discount",              "Reduces the gold cost of constructing buildings"),
    ("tower_sell_refund_modifier",              "💰", "Tower refund",                    "Increases tower sell refund"),
    # Citizens
    ("citizen_effect_modifier",                 "🫂", "Citizen efficiency",              "Adds to the productivity bonus of each citizen"),
    ("free_citizens_offset",                    "🫂", "Free citizens",                   "Lowers the citizen count the citizen price is based on, so citizens are cheaper"),
    ("other_citizen_gold_modifier",             "💰", "Artist/Scientist gold",           "Artists and scientists also contribute to gold income"),
    ("critter_gold_modifier",                   "🐜", "Critter gold bonus",              "Grants bonus gold when critters are defeated, proportional to gold earned this battle"),
    # Misc
    ("increase_start_gold",                     "💰", "Starting gold",                   "Grants extra gold when respawning after season restart"),
    # Artifacts & Spies
    ("artifact_steal_victory_modifier",         "⚜",  "Artifact steal (victory)",       "Increases artifact maximum steal chance on victory"),
    ("artifact_steal_defeat_modifier",          "⚜",  "Artifact steal (defeat)",        "Increases artifact maximum steal chance on defeat"),
    ("ruler_reached_gold_steal_ratio",          "💰", "Gold plunder (ruler)",            "Steals a percentage of the defender's gold every time your ruler reaches the enemy base, regardless of battle result"),
    ("artifact_retention_time",                 "⚜",  "Artifact protection",            "Newly acquired artifacts cannot be stolen for this duration"),
    ("spy_workshop",                            "🕵️", "Workshop intel",                  "Unlocks workshop intelligence in spy reports"),
    ("spy_artifacts",                           "🕵️", "Artifact intel",                  "Unlocks the artifact list in spy reports"),
    ("spy_ruler",                               "🕵️", "Ruler intel",                     "Unlocks ruler information in spy reports"),
    ("spy_queues",                              "🕵️", "Queue intel",                     "Reveals the target's current build and research queue in spy reports"),
    # Unlocks
    ("ruler_unlock",                            "👑", "Ruler",                           "Assign a powerful ruler to your empire"),
    ("enable_army",                             "⚔",  "Army",                           "Unlocks the Army view to compose and send attack waves"),
    ("enable_techtree",                         "⬡",  "Tech Tree",                      "Unlocks the Tech Tree view for advanced research"),
    ("enable_workshop",                         "⚙",  "Workshop",                       "Unlocks the Workshop view for tower and critter upgrades"),
    ("enable_messages",                         "✉",  "Messages",                       "Unlocks the Messages view for battle reports"),
    # One-shot lump sums
    ("gold_lump_sum_on_skill_up",               "💰", "Skill-up gold reward",            "Grants a one-time gold bonus when this skill level is reached"),
    ("culture_lump_sum_on_skill_up",            "🎭", "Skill-up culture reward",         "Grants a one-time culture bonus when this skill level is reached"),
    # Ruler aura effects
    ("increase_armour_modifier",                "🛡", "Aura: Armour boost",              "Boosts armour of nearby friendly critters"),
    ("increase_critter_speed",                  "⚡", "Aura: Speed boost",               "Boosts speed of nearby friendly critters"),
    ("slow_tower_modifier",                     "❄",  "Aura: Tower slow",               "Slows reload speed of nearby enemy towers"),
    ("reduce_tower_damage",                     "💢", "Aura: Tower damage",              "Reduces damage of nearby enemy towers"),
]

# Flat list of keys only — for quick lookup
EMPIRE_EFFECT_KEY_SET: frozenset[str] = frozenset(k for k, *_ in EMPIRE_EFFECT_KEYS)
