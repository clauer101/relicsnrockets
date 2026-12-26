// Runtime texture atlas for skinned critter parts.
//
// A skinned mesh cannot be instanced, so every distinct material of a critter costs one draw call per critter.
// Models that ship with several small textures (a color texture per body part plus a palette) are packed here
// into ONE atlas texture, their UVs remapped, so the existing mergeSkinnedByMaterial finds a single material.
// Models that already ship one atlas have a single material and pass through untouched.
import * as THREE from 'three';

/** Border around every cell (edge pixels repeated) so filtering never reads a neighbor's color. */
const PAD = 2;
const UV_EPSILON = 1e-3;

const nextPow2 = (n) => 2 ** Math.ceil(Math.log2(Math.max(1, n)));

/**
 * Shelf-pack rectangles into a power-of-two sheet; every rect gets PAD pixels of border on each side.
 * @param {{w:number,h:number}[]} sizes
 * @returns {{width:number, height:number, rects:{x:number,y:number,w:number,h:number}[]}}
 *   x/y/w/h is the image area of each cell (inside its border)
 */
export function packRects(sizes) {
  const cells = sizes.map(({ w, h }, i) => ({ i, w: w + 2 * PAD, h: h + 2 * PAD }));
  const area = cells.reduce((sum, c) => sum + c.w * c.h, 0);
  const widest = Math.max(...cells.map((c) => c.w));
  const width = nextPow2(Math.max(widest, Math.ceil(Math.sqrt(area))));
  const rects = new Array(sizes.length);
  let x = 0;
  let y = 0;
  let shelf = 0;
  for (const cell of [...cells].sort((a, b) => b.h - a.h)) {
    if (x + cell.w > width) {
      x = 0;
      y += shelf;
      shelf = 0;
    }
    rects[cell.i] = { x: x + PAD, y: y + PAD, w: cell.w - 2 * PAD, h: cell.h - 2 * PAD };
    x += cell.w;
    shelf = Math.max(shelf, cell.h);
  }
  return { width, height: nextPow2(y + shelf), rects };
}

/** What may differ between materials that share one atlas; everything else must be equal. */
function atlasKey(m) {
  return JSON.stringify([
    m.type, m.transparent, m.opacity, m.alphaTest, m.side, m.emissive?.getHex(), m.emissiveIntensity, m.flatShading,
    m.wireframe, m.depthWrite, m.blending, Object.keys(m.defines || {}).join(),
  ]);
}

/** A material this module can fold into an atlas: opaque standard material with a plain color texture. */
function isAtlasable(m) {
  if (Array.isArray(m) || m.type !== 'MeshStandardMaterial' || m.transparent) return false;
  if (!m.map?.image || m.normalMap || m.aoMap || m.emissiveMap || m.alphaMap || m.bumpMap) return false;
  if (m.roughnessMap !== m.metalnessMap) return false;
  if (m.map.isCompressedTexture || m.metalnessMap?.isCompressedTexture) return false; // KTX2: nothing a canvas could draw
  const t = m.map;
  return t.offset.x === 0 && t.offset.y === 0 && t.repeat.x === 1 && t.repeat.y === 1 && t.rotation === 0;
}

function uvInsideUnitSquare(geometry) {
  const uv = geometry.attributes.uv;
  if (!uv) return false;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    if (u < -UV_EPSILON || u > 1 + UV_EPSILON || v < -UV_EPSILON || v > 1 + UV_EPSILON) return false;
  }
  return true;
}

function newCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** Draw a w×h cell at (x, y) and repeat its outermost pixels PAD pixels outward. */
function drawPadded(ctx, source, x, y, w, h) {
  ctx.drawImage(source, x, y, w, h);
  ctx.drawImage(source, 0, 0, w, 1, x, y - PAD, w, PAD);
  ctx.drawImage(source, 0, h - 1, w, 1, x, y + h, w, PAD);
  ctx.drawImage(source, 0, 0, 1, h, x - PAD, y, PAD, h);
  ctx.drawImage(source, w - 1, 0, 1, h, x + w, y, PAD, h);
  ctx.drawImage(source, 0, 0, 1, 1, x - PAD, y - PAD, PAD, PAD);
  ctx.drawImage(source, w - 1, 0, 1, 1, x + w, y - PAD, PAD, PAD);
  ctx.drawImage(source, 0, h - 1, 1, 1, x - PAD, y + h, PAD, PAD);
  ctx.drawImage(source, w - 1, h - 1, 1, 1, x + w, y + h, PAD, PAD);
}

/** The material's color texture as a w×h canvas. */
function colorCell(m, w, h) {
  const cell = newCanvas(w, h);
  cell.getContext('2d').drawImage(m.map.image, 0, 0, w, h);
  return cell;
}

/**
 * The material's metalness/roughness as a w×h canvas (glTF layout: G roughness, B metalness), with the material's
 * scalar factors multiplied in — so the atlas material can use factors of 1 for every member.
 */
function metalRoughCell(m, w, h) {
  const cell = newCanvas(w, h);
  const ctx = cell.getContext('2d', { willReadFrequently: true });
  const source = m.metalnessMap?.image;
  if (source) ctx.drawImage(source, 0, 0, w, h);
  else {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
  }
  const pixels = ctx.getImageData(0, 0, w, h);
  const { data } = pixels;
  for (let i = 0; i < data.length; i += 4) {
    data[i + 1] = Math.round(data[i + 1] * m.roughness);
    data[i + 2] = Math.round(data[i + 2] * m.metalness);
  }
  ctx.putImageData(pixels, 0, 0);
  return cell;
}

/**
 * Pack the textures of a critter's skinned materials into one atlas, so they share one material. Anything this
 * cannot represent exactly (tiling UVs, extra maps, transparency) stays as it is.
 * @param {THREE.Object3D} root
 */
export function atlasSkinnedMaterials(root) {
  const groups = new Map();
  root.traverse((o) => {
    if (!o.isSkinnedMesh || !isAtlasable(o.material) || !uvInsideUnitSquare(o.geometry)) return;
    const key = atlasKey(o.material);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(o);
  });
  for (const meshes of groups.values()) {
    const materials = [...new Set(meshes.map((m) => m.material))];
    if (materials.length > 1) buildAtlas(meshes, materials);
  }
}

function buildAtlas(meshes, materials) {
  const sizes = materials.map((m) => ({ w: m.map.image.width, h: m.map.image.height }));
  const { width, height, rects } = packRects(sizes);
  // Roughness/metalness differ (or come from a map) → bake them into a second atlas with the same layout.
  const bakeMetalRough = materials.some((m) => m.metalnessMap)
    || new Set(materials.map((m) => `${m.roughness}/${m.metalness}`)).size > 1;

  const colorCanvas = newCanvas(width, height);
  const colorCtx = colorCanvas.getContext('2d');
  const metalCanvas = bakeMetalRough ? newCanvas(width, height) : null;
  const metalCtx = metalCanvas?.getContext('2d');
  materials.forEach((m, i) => {
    const { x, y, w, h } = rects[i];
    drawPadded(colorCtx, colorCell(m, w, h), x, y, w, h);
    if (metalCtx) drawPadded(metalCtx, metalRoughCell(m, w, h), x, y, w, h);
  });

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = false;
  map.anisotropy = materials[0].map.anisotropy;
  const shared = materials[0].clone();
  shared.map = map;
  shared.color.set(0xffffff);
  shared.vertexColors = true; // a member may have used vertex colors (palettes); the others get white ones below
  if (metalCanvas) {
    const metalMap = new THREE.CanvasTexture(metalCanvas);
    metalMap.flipY = false;
    shared.metalnessMap = metalMap;
    shared.roughnessMap = metalMap;
    shared.roughness = 1;
    shared.metalness = 1;
  }

  // A geometry can serve several meshes; remap each only once.
  const seen = new Set();
  for (const mesh of meshes) {
    let geometry = mesh.geometry;
    if (seen.has(geometry)) geometry = geometry.clone();
    seen.add(geometry);
    remapUv(geometry, rects[materials.indexOf(mesh.material)], width, height);
    floatVertexColor(geometry, mesh.material);
    mesh.geometry = geometry;
    mesh.material = shared;
  }
}

/** Move a geometry's UVs from the full 0..1 square into a cell of the atlas (always float, whatever they were). */
function remapUv(geometry, rect, width, height) {
  const uv = geometry.attributes.uv;
  const out = new Float32Array(uv.count * 2);
  for (let i = 0; i < uv.count; i++) {
    out[i * 2] = (rect.x + uv.getX(i) * rect.w) / width;
    out[i * 2 + 1] = (rect.y + uv.getY(i) * rect.h) / height;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(out, 2));
}

/** Float RGB vertex colors on every member: the original ones, or white — times the old material color. */
function floatVertexColor(geometry, material) {
  const count = geometry.attributes.position.count;
  const existing = material.vertexColors ? geometry.attributes.color : null;
  const { r, g, b } = material.color;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = r * (existing ? existing.getX(i) : 1);
    colors[i * 3 + 1] = g * (existing ? existing.getY(i) : 1);
    colors[i * 3 + 2] = b * (existing ? existing.getZ(i) : 1);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}
