/**
 * S00 — free probe camera for placing real shots: static pose from params (not part of the video).
 *   node promo/capture.mjs s00_probe --preview --to 0.1 --param fixture… (fixture is fixed: promo-small; edit below)
 * Params: px py pz (camera), lx ly lz (target), fov; hex=q,r shifts nothing — use dir.hex() values printed by --probe.
 */

export default {
  id: 's00_probe',
  fixture: 'promo-small',
  duration: 1,
  fps: 30,
  params: { px: 0, py: 8, pz: 8, lx: 0, ly: 0, lz: 0, fov: 40, mood: 'day', fixture: '' },
  async setup({ look, dir }) {
    look.extendLand();
    look.mood('day');
    console.log('[promo] tiles=' + dir.app.state.tiles.size + ' stats=' + JSON.stringify(dir.app.structures.stats()) + ' towers=' + dir.towers('BASIC_TOWER').length + ' path=' + dir.state.path.length);
    const THREE = await import('three');
    for (const [k, b] of dir.app.buildings._items) {
      const bb = new THREE.Box3().setFromObject(b.object);
      console.log('[promo] building ' + k + ' pos=' + b.object.position.toArray().map((v) => v.toFixed(1)) + ' scale=' + b.object.scale.x.toFixed(2) + ' size=' + bb.getSize(new THREE.Vector3()).toArray().map((v) => v.toFixed(1)));
    }
    const e = await dir.app.models.get('assets/3d/buildings/fire_place.glb', 'building');
    const eb = new THREE.Box3().setFromObject(e.scene);
    console.log('[promo] entry fire_place transform=' + JSON.stringify(e.transform) + ' override=' + JSON.stringify(e.override) + ' sceneBox=' + eb.getSize(new THREE.Vector3()).toArray().map((v) => v.toFixed(2)) + ' anims=' + e.animations.map((a) => a.name + ':' + a.duration.toFixed(2)));
    console.log('[promo] hex(0,1)=' + JSON.stringify(dir.hex(0, 1)) + ' hex(2,4)=' + JSON.stringify(dir.hex(2, 4)) + ' base=' + JSON.stringify(dir.base()?.center));
  },
  camera(t, { params }) {
    return { pos: [params.px, params.py, params.pz], look: [params.lx, params.ly, params.lz], fov: params.fov };
  },
};
