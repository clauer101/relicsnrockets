/**
 * S06 — "Research an extensive Tech Tree": the real tech tree panel of the game, scrolled smoothly through the
 * eras; at the end a node lights up as freshly researched. The world drifts slowly behind the panel.
 *
 * The tree shows our promo empire with a mocked research state (server values are overwritten in the page only,
 * nothing is sent): everything up to `doneEra` is researched, the next one is researching.
 */

import { state as store } from '/js/state.js';
import { orbit } from '../cinema/rig.js';

const ERAS = ['stone', 'neolithic', 'bronze', 'iron', 'medieval', 'renaissance', 'industrial', 'modern', 'future'];
const ease = (u) => u * u * (3 - 2 * u);

export default {
  id: 's06_techtree',
  fixture: 'promo-growth',
  duration: 7,
  fps: 60,
  doc: {
    title: 'Tech Tree scrollt durch die Ären',
    chapter: 'Research an extensive Tech Tree',
    camera: 'Echtes Tech-Tree-Panel des Spiels (Waben), sanft von oben nach unten durch alle Ären gescrollt; dahinter driftet die 3D-Welt unscharf.',
    params: {
      doneEra: 'Letzte vollständig erforschte Ära (alles davor ist grün)', scrollFrom: 'Scroll-Start (0–1 der Höhe)', scrollTo: 'Scroll-Ende (0–1 der Höhe)',
      hold: 'Stillstand am Anfang/Ende (s)', mood: 'Lichtstimmung der Welt dahinter',
    },
  },
  params: { doneEra: 'medieval', scrollFrom: 0, scrollTo: 0.78, hold: 0.7, mood: 'dusk' },

  async setup({ look, dir, app, params, tall }) {
    this.tall = tall;
    await dir.stage(7);
    await dir.settle();
    look.extendLand();
    look.mood(params.mood);
    look.glow(0.3, 0.85);
    look.dof({ focus: 8, aperture: 0.006, maxblur: 0.02 });
    // mocked research state (page only)
    const cat = store.items.catalog;
    const know = Object.entries(cat).filter(([, v]) => v.item_type === 'knowledge');
    const eraOf = (v) => ERAS.indexOf(String(v.era || '').toLowerCase());
    const doneIdx = ERAS.indexOf(params.doneEra);
    store.summary.effects = { ...(store.summary.effects || {}), enable_techtree: 1 };
    store.summary.completed_research = know.filter(([, v]) => eraOf(v) <= doneIdx).map(([k]) => k);
    store.summary.completed_buildings = store.summary.completed_buildings || [];
    const next = know.filter(([, v]) => eraOf(v) === doneIdx + 1);
    store.items.knowledge = Object.fromEntries(next.map(([k, v]) => [k, { ...v, effort: v.effort ?? 1000 }]));
    store.summary.research_queue = next[0]?.[0] || null;
    // the panel is the star: centered and large, the world is dimmed behind it
    const style = document.createElement('style');
    style.textContent = `
      body.cinema #overlay-root::before { content: ''; position: fixed; inset: 0; background: radial-gradient(rgba(0,0,0,.2), rgba(0,0,0,.7)); }
      body.cinema .overlay--dock { top: 3% !important; right: auto !important; left: 50% !important; transform: translateX(-50%) !important;
        width: ${this.tall ? '94%' : 'min(1180px, 62%)'} !important; height: 94% !important; max-height: none !important; border-radius: 14px !important; }
    `;
    document.head.appendChild(style);
    look.ui({ overlays: true });
    app.overlays.open('research');
    await new Promise((r) => setTimeout(r, 600));
    this.scrollEl = document.querySelector('.tt-scroll');
    if (!this.scrollEl) throw new Error('tech tree panel did not open');
  },

  update(t, dt, { params }) {
    const el = this.scrollEl;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    const u = Math.max(0, Math.min(1, (t - params.hold) / (this.duration - 2 * params.hold)));
    el.scrollTop = max * (params.scrollFrom + (params.scrollTo - params.scrollFrom) * ease(u));
  },

  camera(t, { dir }) {
    const c = dir.mapCenter();
    return orbit({ center: c, radius: 16, height: 8, from: 10, to: 30, duration: 7, lookHeight: 0, fov: 40 })(t);
  },
};
