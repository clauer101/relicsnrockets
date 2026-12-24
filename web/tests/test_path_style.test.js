import { existsSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ERA_KEYS } from '../js/lib/eras.js';
import { pathStyle } from '../js/world/scene/path_layer.js';

test('every era has its own path texture', () => {
  const textures = ERA_KEYS.map((era) => pathStyle(era).texture);
  assert.equal(new Set(textures).size, ERA_KEYS.length);
  for (const era of ERA_KEYS) {
    const { texture, emissive } = pathStyle(era);
    for (const url of [texture, emissive].filter(Boolean)) {
      assert.ok(existsSync(new URL(`..${url}`, import.meta.url)), url);
    }
  }
});

test('an unknown era gets the first path', () => {
  assert.deepEqual(pathStyle(null), pathStyle(ERA_KEYS[0]));
});
