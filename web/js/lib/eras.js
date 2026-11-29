/**
 * Shared era constants — single source of truth for frontend era data.
 */

export const ERA_ROMAN = {
  stone: 'I',
  neolithic: 'II',
  bronze: 'III',
  iron: 'IV',
  medieval: 'V',
  renaissance: 'VI',
  industrial: 'VII',
  modern: 'VIII',
  future: 'IX',
};

export const ERA_LABEL_EN = {
  stone: 'Stone Age',
  neolithic: 'Neolithic',
  bronze: 'Bronze Age',
  iron: 'Iron Age',
  medieval: 'Medieval',
  renaissance: 'Renaissance',
  industrial: 'Industrial Age',
  modern: 'Modern Age',
  future: 'Future',
};

/** Ordered era keys (lowercase English, matches server ERA_ORDER). */
export const ERA_KEYS = [
  'stone',
  'neolithic',
  'bronze',
  'iron',
  'medieval',
  'renaissance',
  'industrial',
  'modern',
  'future',
];

/** Roman numeral and English label of an era index (0 = stone). */
export function eraOf(index = 0) {
  const key = ERA_KEYS[index] || ERA_KEYS[0];
  return { key, roman: ERA_ROMAN[key] || 'I', label: ERA_LABEL_EN[key] || key };
}

/** Identity map — era keys are already canonical. */
export const ERA_YAML_TO_KEY = {
  stone: 'stone',
  neolithic: 'neolithic',
  bronze: 'bronze',
  iron: 'iron',
  medieval: 'medieval',
  renaissance: 'renaissance',
  industrial: 'industrial',
  modern: 'modern',
  future: 'future',
};

export const ERA_SPRITE_KEY = {
  stone: 'stone',
  neolithic: 'neolithic',
  bronze: 'bronze',
  iron: 'iron',
  medieval: 'medieval',
  renaissance: 'renaissance',
  industrial: 'industrial',
  modern: 'modern',
  future: 'future',
};
