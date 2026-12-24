/** Season relief in the game (js/world/scene/ground.js). Run: node tests/test_ground.test.js */

import assert from 'node:assert/strict';
import * as THREE from 'three';
import { bendable, drape, footing, groundHeight, hasRelief, seatHeight, setGround } from '../js/world/scene/ground.js';

const height = { amplitude: 2, wavelength: 6, spacing: 4, shore: 2 };

// Without a height profile everything stays flat and untouched.
{
  setGround({ tiles: [] });
  assert.equal(hasRelief(), false);
  assert.equal(groundHeight(3, 4), 0);
  const geometry = new THREE.PlaneGeometry(5, 5);
  assert.equal(bendable(geometry), geometry);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  drape(mesh);
  assert.equal(mesh.customDepthMaterial, undefined);
}

setGround({ tiles: [{ q: 0, r: 0, type: 'lake' }], height, seed: 5 });
assert.equal(hasRelief(), true);
assert.equal(groundHeight(0, 0), 0, 'water stays level');
assert.ok([10, 20, 30].some((x) => groundHeight(x, x) > 0.2));

// A building stands on the highest ground under all of its hexes.
{
  const cells = [{ q: 9, r: 3 }, { q: 10, r: 3 }];
  const { top, bottom } = footing(cells);
  assert.ok(top >= bottom && seatHeight(cells) === top);
  assert.ok(top >= Math.max(seatHeight([cells[0]]), seatHeight([cells[1]])) - 1e-9);
}

// The shader patch finds its insertion points in every material type the layers drape.
for (const [type, shader] of [
  [THREE.MeshStandardMaterial, 'standard'], [THREE.MeshBasicMaterial, 'basic'], [THREE.LineBasicMaterial, 'basic'],
]) {
  const material = new type();
  drape(new THREE.Mesh(new THREE.BufferGeometry(), material), { shade: true });
  const code = { vertexShader: THREE.ShaderLib[shader].vertexShader, fragmentShader: THREE.ShaderLib[shader].fragmentShader, uniforms: {} };
  material.onBeforeCompile(code);
  assert.match(code.vertexShader, /draped\.y \+= vLift/, type.name);
  assert.match(code.fragmentShader, /clamp\(vLift/, type.name);
  assert.ok(code.uniforms.heightMap);
}

console.log('ground: ok');
