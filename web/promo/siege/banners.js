/** Waving flags: the crest of the game on red and blue cloth for Kronenfels and the riders, plain ocher for the camp. */

import * as THREE from 'three';
import { T1, T2, T3 } from './fortress.js';
import { groundY } from './terrain.js';
import { DEG, rng } from './util.js';

function cloth(kind) {
  const c = document.createElement('canvas');
  c.width = 384;
  c.height = 256;
  const g = c.getContext('2d');
  const paint = (img) => {
    if (kind === 'crest') {
      g.fillStyle = '#9c1f1f'; g.fillRect(0, 0, 192, 256);
      g.fillStyle = '#1f3f86'; g.fillRect(192, 0, 192, 256);
      g.strokeStyle = '#e8b23c'; g.lineWidth = 14; g.strokeRect(7, 7, 370, 242);
      if (img) g.drawImage(img, 82, 18, 220, 220);
    } else {
      g.fillStyle = '#b07a26'; g.fillRect(0, 0, 384, 256);
      g.fillStyle = '#33241a';
      for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(i * 110 - 30, 256); g.lineTo(i * 110 + 25, 0); g.lineTo(i * 110 + 70, 0); g.lineTo(i * 110 + 15, 256); g.fill(); }
    }
  };
  paint(null);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (kind === 'crest') {
    const img = new Image();
    img.onload = () => { paint(img); t.needsUpdate = true; };
    img.src = '/crest.svg';
  }
  return t;
}

export class Banners {
  constructor(scene) {
    const rand = rng(41);
    this.geometry = new THREE.PlaneGeometry(1, 1, 18, 6);
    this.geometry.translate(0.5, 0, 0);
    this.rest = this.geometry.attributes.position.array.slice();
    this.pole = new THREE.CylinderGeometry(0.09, 0.12, 1, 6);
    this.pole.translate(0, 0.5, 0);
    this.poleMat = new THREE.MeshStandardMaterial({ color: 0x3b2a1e, roughness: 0.9 });
    this.crest = new THREE.MeshStandardMaterial({ map: cloth('crest'), side: THREE.DoubleSide, roughness: 0.85 });
    this.camp = new THREE.MeshStandardMaterial({ map: cloth('camp'), side: THREE.DoubleSide, roughness: 0.9 });
    this.group = new THREE.Group();
    scene.add(this.group);
    for (const [T, r, h, s] of [[T1, T1.R - 5.4, 16, 3.1], [T2, T2.R - 4.6, 12.5, 2.8], [T3, T3.R - 5.6, 8.6, 2.3]]) {
      for (let i = 0; i < 6; i++) { const a = i * 60 * DEG; this.put(this.crest, new THREE.Vector3(Math.cos(a) * r, T.y, Math.sin(a) * r), h, s); }
    }
    for (let i = 0; i < 16; i++) {
      const x = rand.range(-72, 8); // the catapult camera needs the ground east of this
      const z = rand.range(164, 205);
      this.put(this.camp, new THREE.Vector3(x, groundY(x, z), z), rand.range(6, 9), rand.range(2.4, 3.4));
    }
  }

  put(material, p, height, size) {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(this.pole, this.poleMat);
    pole.scale.set(size * 0.3, height, size * 0.3);
    const flag = new THREE.Mesh(this.geometry, material);
    flag.scale.set(size * 1.5, size, size);
    flag.position.y = height - size * 0.55;
    pole.castShadow = flag.castShadow = true;
    g.add(pole, flag);
    g.position.copy(p);
    g.rotation.y = -0.35 + Math.sin(p.x * 3.1 + p.z) * 0.16; // the wind blows from the west
    this.group.add(g);
    return g;
  }

  update(t) {
    const p = this.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = this.rest[i * 3];
      const y = this.rest[i * 3 + 1];
      const wave = Math.sin(x * 7.5 - t * 7 + y * 1.2) * 0.1 * x + Math.sin(x * 13 - t * 11) * 0.03 * x;
      p.setXYZ(i, x * (1 - 0.05 * x), y - 0.1 * x * x + wave * 0.15, wave);
    }
    p.needsUpdate = true;
    this.geometry.computeVertexNormals();
  }
}
