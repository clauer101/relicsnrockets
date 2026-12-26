/**
 * Tests for lib/render_image.js — model path to tower / critter picture.
 * Run with: node tests/test_render_image.test.js
 */

import assert from 'node:assert/strict';
import { renderUrl } from '../js/lib/render_image.js';

assert.equal(renderUrl('assets/3d/structures/basic_tower.glb'), '/assets/sprites/renders/towers/basic_tower.webp');
assert.equal(renderUrl('assets/3d/critters/knight.glb'), '/assets/sprites/renders/critters/knight.webp');
assert.equal(renderUrl('assets/3d/critters/unknown.glb'), '');
assert.equal(renderUrl('assets/3d/bases/portal.glb'), '/assets/sprites/renders/bases/portal.webp');
assert.equal(renderUrl('assets/3d/bases/unknown.glb'), '');
assert.equal(renderUrl(undefined), '');
console.log('renderUrl: ok');
