/**
 * Drapes materials over the height field: every vertex is lifted by the height
 * at its world position, taken from a texture, and normals tilt with the slope.
 */

import * as THREE from 'three';
import { refineTriangle, weld } from './refine.js';

/** World units per texel; far below the hill size, fine enough for the shores. */
const TEXEL = 0.25;

/**
 * Copy of `source` with `matrix` applied and large triangles split: plain float
 * attributes. Exported positions are quantized integers, which
 * could not hold the transform or new midpoints.
 */
export function refineGeometry(source, matrix) {
  const names = Object.keys(source.attributes).filter((n) => !n.startsWith('skin'));
  names.sort((a, b) => (b === 'position') - (a === 'position'));
  const flat = new THREE.BufferGeometry();
  for (const name of names) {
    const attribute = source.attributes[name];
    const data = new Float32Array(attribute.count * attribute.itemSize);
    for (let i = 0; i < attribute.count; i++) {
      for (let c = 0; c < attribute.itemSize; c++) data[i * attribute.itemSize + c] = attribute.getComponent(i, c);
    }
    flat.setAttribute(name, new THREE.BufferAttribute(data, attribute.itemSize));
  }
  if (matrix) flat.applyMatrix4(matrix);

  const attributes = names.map((n) => flat.attributes[n]);
  const vertex = (i) => attributes.flatMap((a) => Array.from(a.array.subarray(i * a.itemSize, (i + 1) * a.itemSize)));
  const index = source.index;
  const count = index ? index.count : source.attributes.position.count;
  const triangles = [];
  for (let i = 0; i < count; i += 3) {
    refineTriangle([0, 1, 2].map((k) => vertex(index ? index.getX(i + k) : i + k)), triangles);
  }

  const out = new THREE.BufferGeometry();
  const { vertices, index: merged } = weld(triangles.flat());
  let offset = 0;
  names.forEach((name, n) => {
    const size = attributes[n].itemSize;
    const data = new Float32Array(vertices.length * size);
    vertices.forEach((v, i) => data.set(v.slice(offset, offset + size), i * size));
    out.setAttribute(name, new THREE.BufferAttribute(data, size));
    offset += size;
  });
  out.setIndex(merged);
  return out;
}

export class HeightDrape {
  constructor() {
    this.uniforms = { heightMap: { value: null }, heightArea: { value: new THREE.Vector4(0, 0, 1, 1) } };
    this._materials = new WeakMap();
    this._depth = null;
  }

  /** Sample `heightAt` in a square of half-width `extent` around (cx, cz). */
  update(heightAt, cx, cz, extent) {
    // Capped: large areas get coarser texels instead of a huge texture
    const size = Math.min(1024, Math.ceil((2 * extent) / TEXEL));
    const texel = Math.max(TEXEL, (2 * extent) / size);
    const data = new Uint16Array(size * size);
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        const h = heightAt(cx - extent + (i + 0.5) * texel, cz - extent + (j + 0.5) * texel);
        data[j * size + i] = THREE.DataUtils.toHalfFloat(h);
      }
    }
    const texture = new THREE.DataTexture(data, size, size, THREE.RedFormat, THREE.HalfFloatType);
    texture.magFilter = texture.minFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    this.uniforms.heightMap.value?.dispose();
    this.uniforms.heightMap.value = texture;
    this.uniforms.heightArea.value.set(cx - extent, cz - extent, size * texel, size * texel);
  }

  /** A draped copy of `source` (cached). */
  material(source) {
    if (!this._materials.has(source)) {
      const material = source.clone();
      this._patch(material, source);
      this._materials.set(source, material);
    }
    return this._materials.get(source);
  }

  /** Drape `material` itself (for materials that are changed later, e.g. pulsing). */
  patch(material, { shade = false, level = false } = {}) {
    this._patch(material, material, shade, level);
    material.needsUpdate = true;
  }

  /** Shadow pass material, so shadows fall from and onto the draped shapes. */
  get depthMaterial() {
    if (!this._depth) {
      this._depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      this._patch(this._depth);
    }
    return this._depth;
  }

  /** level: shaded like the ground at height 0, but not lifted (water). */
  _patch(material, source, shade = true, level = false) {
    const before = source?.onBeforeCompile;
    const key = source?.customProgramCacheKey?.() ?? '';
    material.onBeforeCompile = (shader, renderer) => {
      before?.call(material, shader, renderer);
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D heightMap;
          uniform vec4 heightArea;
          varying float vLift;
          float terrainHeight(vec2 p) {
            return texture2D(heightMap, (p - heightArea.xy) / heightArea.zw).r;
          }
          vec4 drapeWorld(vec3 local) {
            vec4 p = vec4(local, 1.0);
            #ifdef USE_INSTANCING
              p = instanceMatrix * p;
            #endif
            return modelMatrix * p;
          }`)
        .replace('#include <defaultnormal_vertex>', level ? '#include <defaultnormal_vertex>' : `#include <defaultnormal_vertex>
          {
            vec2 at = drapeWorld(position).xz;
            vec2 e = vec2(${TEXEL.toFixed(2)}, 0.0);
            vec2 slope = vec2(terrainHeight(at + e.xy) - terrainHeight(at - e.xy),
                              terrainHeight(at + e.yx) - terrainHeight(at - e.yx)) / (2.0 * e.x);
            vec3 n = inverseTransformDirection(transformedNormal, viewMatrix);
            n.xz -= slope * n.y;
            transformedNormal = normalize((viewMatrix * vec4(n, 0.0)).xyz);
          }`)
        .replace('#include <project_vertex>', `
          vec4 draped = drapeWorld(transformed);
          vLift = ${level ? '0.0' : 'terrainHeight(draped.xz)'};
          draped.y += vLift;
          vec4 mvPosition = viewMatrix * draped;
          gl_Position = projectionMatrix * mvPosition;`)
        .replace('#include <worldpos_vertex>', `
          #if defined(USE_ENVMAP) || defined(DISTANCE) || defined(USE_SHADOWMAP) || defined(USE_TRANSMISSION) || NUM_SPOT_LIGHT_COORDS > 0
            vec4 worldPosition = draped;
          #endif`);
      // Hill tops a little lighter than the low ground, so the relief reads from above
      if (shade) shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n          varying float vLift;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          diffuseColor.rgb *= 0.85 + 0.3 * clamp(vLift, 0.0, 1.5);`);
    };
    material.customProgramCacheKey = () => `${key}|draped|${shade}|${level}`;
  }
}
