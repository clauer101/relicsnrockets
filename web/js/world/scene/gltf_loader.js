/**
 * The one shared GLTFLoader for all GLB loading (models, terrain tile).
 *
 * Meshopt (EXT_meshopt_compression, KHR_mesh_quantization) is always enabled.
 * KTX2/Basis textures (KHR_texture_basisu) need a renderer to detect GPU
 * format support: call initGltfLoader(renderer) once the renderer exists and
 * before the first GLB with KTX2 textures loads.
 *
 * The Basis transcoder files are served from /basis/ (copied from
 * three/examples/jsm/libs/basis into web/public/basis, which Vite copies to
 * the build output). Raw tool pages without that folder pass a CDN path.
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

// Same URL → one network request (GLBs and the external texture images).
THREE.Cache.enabled = true;

export const gltfLoader = new GLTFLoader();
gltfLoader.setMeshoptDecoder(MeshoptDecoder);

const TEXTURE_SLOTS = ['map', 'normalMap', 'emissiveMap', 'roughnessMap', 'metalnessMap', 'aoMap'];

/**
 * Shared textures by image URL + sampler/transform state. The GLB pipeline names
 * external images by content hash, so equal URL = equal image. Entries live as
 * long as the page; models never dispose them (see isSharedTexture).
 * @type {Map<string, THREE.Texture>}
 */
const _textures = new Map();
const _shared = new WeakSet();

/** True for textures owned by the shared cache (must not be disposed with a model). */
export function isSharedTexture(tex) {
  return _shared.has(tex);
}

/** Absolute image URL of a loaded glTF texture, or null for embedded images. */
function imageUrl(gltf, tex, glbUrl) {
  const json = gltf.parser.json;
  const assoc = gltf.parser.associations.get(tex);
  const def = assoc?.textures != null ? json.textures[assoc.textures] : null;
  if (!def) return null;
  const source = def.source ?? def.extensions?.KHR_texture_basisu?.source ?? def.extensions?.EXT_texture_webp?.source;
  const uri = json.images?.[source]?.uri;
  if (!uri || uri.startsWith('data:')) return null;
  return new URL(uri, new URL(glbUrl, document.baseURI)).href;
}

/** Everything that must be equal for two textures of one image to be interchangeable. */
function textureKey(url, t) {
  return [
    url, t.colorSpace, t.flipY, t.wrapS, t.wrapT, t.magFilter, t.minFilter, t.anisotropy, t.channel,
    t.repeat.x, t.repeat.y, t.offset.x, t.offset.y, t.rotation, t.center.x, t.center.y,
  ].join('|');
}

/**
 * Point every material texture of a freshly loaded glTF at the shared texture
 * for its image and free the duplicate. Textures without an external image URL
 * stay private to the model.
 */
export function shareTextures(gltf, glbUrl) {
  gltf.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    for (const mat of [obj.material].flat()) {
      for (const slot of TEXTURE_SLOTS) {
        const tex = mat[slot];
        if (!tex || _shared.has(tex)) continue;
        const url = imageUrl(gltf, tex, glbUrl);
        if (!url) continue;
        const key = textureKey(url, tex);
        const known = _textures.get(key);
        if (!known) {
          _textures.set(key, tex);
          _shared.add(tex);
        } else if (known !== tex) {
          mat[slot] = known;
          // Not freed via the image: with THREE.Cache the bitmap may still be in use elsewhere.
          tex.dispose();
        }
      }
    }
  });
}

/**
 * KHR_mesh_quantization leaves positions/normals/UVs as normalized Int16/Int8.
 * BufferAttribute.applyMatrix4 (used when baking/merging geometry) writes the
 * transformed values back clamped to [-1,1] for those, which shreds the mesh, and
 * mergeGeometries needs equal attribute types. So expand them to Float32 on load.
 * Skin indices/weights are left alone.
 */
const QUANTIZED_SKIP = new Set(['skinIndex', 'skinWeight']);

function toFloat(attr) {
  if (attr.array instanceof Float32Array) return attr;
  const out = new Float32Array(attr.count * attr.itemSize);
  for (let i = 0; i < attr.count; i++) {
    for (let c = 0; c < attr.itemSize; c++) out[i * attr.itemSize + c] = attr.getComponent(i, c);
  }
  return new THREE.BufferAttribute(out, attr.itemSize);
}

function dequantize(root) {
  const done = new Set();
  root.traverse((obj) => {
    const g = obj.geometry;
    if (!obj.isMesh || done.has(g)) return;
    done.add(g);
    for (const [name, attr] of Object.entries(g.attributes)) {
      if (!QUANTIZED_SKIP.has(name)) g.setAttribute(name, toFloat(attr));
    }
    for (const [name, list] of Object.entries(g.morphAttributes)) {
      g.morphAttributes[name] = list.map(toFloat);
    }
  });
}

/** Load a GLB with the shared loader, expand quantized geometry and deduplicate its textures. */
export async function loadGltf(url, onProgress) {
  const gltf = await gltfLoader.loadAsync(url, onProgress);
  dequantize(gltf.scene);
  shareTextures(gltf, url);
  return gltf;
}

let _ktx2 = null;

/**
 * Enable KTX2 texture support on the shared loader. Safe to call repeatedly;
 * only the first call has an effect.
 * @param {import('three').WebGLRenderer} renderer
 * @param {{transcoderPath?: string}} [opts]
 */
export function initGltfLoader(renderer, { transcoderPath = '/basis/' } = {}) {
  if (_ktx2) return gltfLoader;
  _ktx2 = new KTX2Loader().setTranscoderPath(transcoderPath).detectSupport(renderer);
  gltfLoader.setKTX2Loader(_ktx2);
  return gltfLoader;
}
