/**
 * Ruler view models — pure functions over the summary's ruler block and the
 * rulers catalog (items endpoint), shared by the classic ruler view and the 3D
 * empire panel. Each view renders its own markup from these; no DOM here
 * (unit-tested in tests/test_ruler_model.test.js).
 *
 * Skill-up rules, free points, XP progress and the change lock are server
 * values on `summary.ruler` (skill_up, free_points, level_progress, can_change);
 * nothing is derived from the ruler level here.
 */

import { formatEffect, fmtEffectValue } from './format.js';

export const SKILL_KEYS = ['q', 'w', 'e', 'r'];
/** One-shot payouts: shown as "✓" once learned (not part of the empire's effects). */
const LUMP_SUM_KEYS = new Set(['gold_lump_sum_on_skill_up', 'culture_lump_sum_on_skill_up']);

/** Effect label without its "(…)" detail suffix. */
function shortLabel(key, value) {
  return formatEffect(key, value).replace(/ \(.*\)$/, '');
}

/**
 * The item that unlocks the ruler system (it carries the `ruler_unlock` effect),
 * looked up in the item catalog so no item name is hardcoded here.
 * @param {{buildings?:object, knowledge?:object}|null} items  state.items
 * @returns {{kind:'building'|'research', name:string}|null}
 */
export function rulerUnlockSource(items) {
  for (const [category, kind] of [['buildings', 'building'], ['knowledge', 'research']]) {
    const hit = Object.entries(items?.[category] || {}).find(([, info]) => (info?.effects?.ruler_unlock ?? 0) > 0);
    if (hit) return { kind, name: hit[1].name || hit[0] };
  }
  return null;
}

/** Display name of the ruler. */
export function rulerName(ruler, catalog) {
  return catalog?.[ruler?.type]?.name || ruler?.name || ruler?.type || '';
}

/** XP bar of the ruler: texts and fill (0–100) from server values. */
export function xpProgress(ruler) {
  return {
    pct: Math.max(0, Math.min(100, (ruler.level_progress ?? 0) * 100)),
    xp: Math.floor(ruler.xp),
    target: Math.ceil(ruler.xp_target),
    atMax: !!ruler.at_max_level,
  };
}

/**
 * One skill of the ruler: learned level, server skill-up state and effect lines.
 * Each line carries the current value (null = not learned yet) and the next
 * level's value, both formatted.
 */
export function skillView(ruler, def, key) {
  const skillDef = def?.skills?.[key];
  const level = ruler[key] || 0;
  const up = ruler.skill_up?.[key] || { can: false, muted: false, hint: '', max_level: key === 'r' ? 3 : 5 };
  const current = level > 0 ? (skillDef?.levels?.[level - 1] || {}) : {};
  const next = skillDef?.levels?.[level] || null;
  const lines = Object.keys(skillDef?.levels?.[0] || {}).map((k) => {
    const cur = level > 0 ? current[k] : undefined;
    const nxt = next?.[k];
    return {
      key: k,
      label: shortLabel(k, cur ?? nxt ?? 0),
      lump: LUMP_SUM_KEYS.has(k),
      current: cur != null ? fmtEffectValue(k, cur) : null,
      next: nxt != null && next ? fmtEffectValue(k, nxt) : null,
    };
  });
  return {
    key, name: skillDef?.name || key.toUpperCase(), description: skillDef?.description || '',
    level, maxLevel: up.max_level, can: !!up.can, muted: !!up.muted, hint: up.hint || '', lines,
  };
}

/** Aura choice of the ruler, or null when there is nothing to choose (fewer than two auras). */
export function auraView(ruler) {
  const effects = ruler.aura_effects || {};
  const keys = Object.keys(effects);
  if (keys.length < 2) return null;
  const options = keys.map((key) => ({
    key, label: shortLabel(key, effects[key]), value: fmtEffectValue(key, effects[key]),
    active: key === ruler.aura_choice,
  }));
  return { options, active: options.find((o) => o.active) ?? null };
}

/** Level-1 effect lines of a skill (picker cards). */
function firstLevelLines(skill) {
  return Object.entries(skill?.levels?.[0] || {}).map(([k, v]) => ({
    label: shortLabel(k, v), value: fmtEffectValue(k, v),
  }));
}

/**
 * Picker card of a ruler: skills with their first level and the level-1 battle stats.
 * @param {object} def  rulers catalog entry
 */
export function rulerCard(iid, def) {
  const c = def.critter;
  return {
    iid, name: def.name || iid, splash: def.splash || '', description: def.description || '',
    skills: SKILL_KEYS.map((key) => def.skills?.[key]).filter((s) => s?.name).map((s) => ({
      name: s.name, description: s.description || '', lines: firstLevelLines(s),
    })),
    combat: c ? { health: c.health_min, armour: c.armour_min, speed: c.speed_min, damage: c.damage_min } : null,
  };
}

/**
 * Effect table of a skill: one row per effect, one cell per level (null = the
 * level does not have that effect). Null when the skill has no levels.
 */
export function skillTable(skill) {
  const levels = Array.isArray(skill?.levels) ? skill.levels : [];
  const keys = [];
  // Union of effect keys across levels, first-seen order: a level may add a key
  levels.forEach((lvl) => Object.keys(lvl || {}).forEach((k) => { if (!keys.includes(k)) keys.push(k); }));
  if (!levels.length || !keys.length) return null;
  return {
    levelCount: levels.length,
    rows: keys.map((k) => ({
      label: shortLabel(k, levels.find((l) => l && l[k] !== undefined)?.[k]),
      cells: levels.map((lvl) => (lvl?.[k] === undefined ? null : fmtEffectValue(k, lvl[k]))),
    })),
  };
}

/**
 * Codex entry of a ruler: every skill with its per-level table, plus the
 * battle stats from level 1 to the maximum.
 */
export function codexEntry(iid, def) {
  const c = def.critter;
  return {
    iid, name: def.name || iid, splash: def.splash || '', description: def.description || '',
    skills: SKILL_KEYS.map((key) => {
      const s = def.skills?.[key];
      const table = s ? skillTable(s) : null;
      return table ? { key, name: s.name || key.toUpperCase(), description: s.description || '', table } : null;
    }).filter(Boolean),
    combat: c ? {
      health: [c.health_min, c.health_max], armour: [c.armour_min, c.armour_max],
      speed: [c.speed_min, c.speed_max], damage: [c.damage_min, c.damage_max],
    } : null,
  };
}
