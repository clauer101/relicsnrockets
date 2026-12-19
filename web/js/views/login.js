/**
 * Login view — landing page + auth via REST API.
 *
 * Promo media lives in assets/media/landing/ (served from source, not bundled).
 */

import { rest } from '../rest.js';
import { formatEffect } from '../i18n.js';
import { fmtEffectValue } from '../lib/format.js';

/** @type {import('../api.js').ApiClient} */
let api;
/** @type {import('../state.js').StateStore} */
let st;
/** @type {HTMLElement} */
let container;

const MEDIA = '/assets/media/landing';

/** Undoes everything enter() started: observers, listeners, playback. */
let _cleanup = () => {};

// [name, ext, aspectRatio]  ratio = frameW/frameH
const _CRITTERS = [
  ['warrior', 'webp', 2 / 3],
  ['knight', 'webp', 2 / 3],
  ['horseman_fast', 'webp', 1],
  ['legionary', 'webp', 2 / 3],
  ['swordman', 'webp', 2 / 3],
  ['ninja', 'webp', 2 / 3],
  ['musketeer', 'webp', 2 / 3],
  ['the_king', 'webp', 2 / 3],
  ['mech_warrior', 'webp', 1],
  ['specops', 'webp', 2 / 3],
  ['dragooner', 'webp', 1],
  ['samurai', 'webp', 2 / 3],
  ['crusader', 'webp', 2 / 3],
  ['siege_tank', 'webp', 1],
  ['pikeneer', 'webp', 2 / 3],
];

const _STRUCTURES = [
  'arrow_tower',
  'fire_tower',
  'catapults',
  'heavy_tower',
  'cannon_tower',
  'ice_tower',
  'rocket_tower',
  'mg_bunker',
  'tar_tower',
  'sniper_tower',
  'torch_tower',
  'ballista_tower',
];

/**
 * Fill the ruler carousel from the public catalog.
 *
 * Everything shown — names, descriptions, skill names and the effect values per
 * level — comes from `rulers.yaml` via `GET /api/empire/rulers`. The landing
 * page used to carry its own hardcoded copy, which drifted out of sync when the
 * ruler skills were reshuffled and advertised effects the skills no longer had.
 */
async function _loadRulers() {
  const track = container.querySelector('#lp-rulers-track');
  if (!track) return;
  let rulers;
  try {
    const resp = await rest.getPublicRulers();
    rulers = Object.entries(resp?.rulers || {});
  } catch (_) {
    rulers = [];
  }
  // Nothing to show (offline, or config empty): drop the whole section rather
  // than leaving an empty carousel with arrows that do nothing.
  if (!rulers.length) {
    container.querySelector('.lp-rulers-wrap')?.remove();
    container.querySelector('.lp-section-title-rulers')?.remove();
    return;
  }

  const SKILL_KEYS = ['q', 'w', 'e', 'r'];

  /** Describe a skill by what its effects actually do, at max level. */
  function _skillSummary(skill) {
    const levels = Array.isArray(skill?.levels) ? skill.levels : [];
    const top = levels[levels.length - 1] || {};
    return Object.entries(top).map(([k, v]) =>
      `${formatEffect(k, v).replace(/ \(.*\)$/, '')} ${fmtEffectValue(k, v)}`
    ).join(', ');
  }

  track.innerHTML = rulers.map(([, def]) => {
    const skills = SKILL_KEYS.map((sk) => {
      const s = def.skills?.[sk];
      if (!s?.name) return '';
      const summary = _skillSummary(s);
      return `<div class="lp-ruler-skill"><span class="lp-skill-name">${s.name}</span>${summary ? ` — ${summary}` : ''}</div>`;
    }).join('');
    return `
      <div class="lp-ruler-card" style="background-image:url('${def.splash || ''}')">
        <div class="lp-ruler-info">
          <div class="lp-ruler-name">${def.name || ''}</div>
          <div class="lp-ruler-desc">${def.description || ''}</div>
          <div class="lp-ruler-skills">${skills}</div>
        </div>
      </div>`;
  }).join('');
}

function _critterEl([name, ext, ratio]) {
  const h = 72;
  const w = Math.round(h * ratio);
  return `<div class="lp-sprite lp-sprite--critter" title="${name}"
    style="width:${w}px;height:${h}px;background-image:url('/assets/sprites/critters/${name}/${name}.${ext}');"></div>`;
}

function _structureEl(name) {
  return `<div class="lp-sprite lp-sprite--structure" title="${name}"
    style="background-image:url('/assets/sprites/structures/${name}/${name}.webp');"></div>`;
}

const _FEATURES = [
  ['Build', 'Raise your empire', 'Erect markets, academies and barracks. Every structure strengthens your economy and fuels your war machine.', 'still_growing_empire', 'A growing settlement with huts, workshops and towers on a hex map'],
  ['Research', 'An extensive tech tree', 'Unlock 73 technologies across 9 eras — from early craftsmanship to cold fusion and space age engineering.', 'still_techtree', 'The in-game tech tree'],
  ['Defend', 'Plan your defense', 'Design your hex-map fortress. Place towers, traps and walls to stop every wave before it reaches your castle.', 'still_defense_plan', 'A winding path lined with defense towers'],
  ['Conquer', 'March to war', 'Compose armies from dozens of unit types — warriors, cavalry, tanks and beyond. Send them to raid rival empires.', 'still_siege_tank', 'A siege tank advancing past enemy towers'],
];

const _GALLERY = [
  ['still_small_base', 'Every empire begins with a single fire'],
  ['still_city_walls', 'Turn a village into a fortress'],
  ['still_topdown', 'Every turn of the path counts'],
  ['still_battle', 'They are coming'],
];

function _featureEl([kicker, title, text, image, alt]) {
  return `
    <article class="lp-feature lp-reveal">
      <button type="button" class="lp-shot" data-shot="${MEDIA}/${image}.webp" aria-label="Enlarge: ${alt}">
        <img src="${MEDIA}/${image}.webp" alt="${alt}" width="1280" height="720" loading="lazy">
      </button>
      <div class="lp-feature-text">
        <div class="lp-kicker">${kicker}</div>
        <h2 class="lp-h2">${title}</h2>
        <p>${text}</p>
      </div>
    </article>`;
}

function _galleryEl([image, caption]) {
  return `
    <button type="button" class="lp-shot lp-gallery-item lp-reveal" data-shot="${MEDIA}/${image}.webp">
      <img src="${MEDIA}/${image}.webp" alt="${caption}" width="1280" height="720" loading="lazy">
      <span class="lp-shot-caption">${caption}</span>
    </button>`;
}

function init(el, _api, _state) {
  container = el;
  api = _api;
  st = _state;

  const critters = _CRITTERS.map(_critterEl).join('');
  const structures = _STRUCTURES.map(_structureEl).join('');
  // Each marquee strip holds its content twice so the loop is seamless.
  const marquee = (items, modifier) => `
    <div class="lp-marquee ${modifier}">
      <div class="lp-marquee-track">
        <div class="lp-marquee-set">${items}</div>
        <div class="lp-marquee-set" aria-hidden="true">${items}</div>
      </div>
    </div>`;

  container.innerHTML = `
    <!-- ── Top nav (moved above #app while the view is active) ── -->
    <div class="lp-topnav">
      <div class="lp-topnav-inner">
        <a href="#login" class="lp-brand">Relics<span>’n’</span>Rockets</a>
        <button type="button" class="lp-btn lp-btn--ghost lp-signin-toggle" aria-expanded="false">Sign In</button>
        <div class="lp-signin">
          <div class="lp-signin-fields">
            <input type="text" id="login-user" autocomplete="username" placeholder="Username" aria-label="Username" class="lp-field">
            <input type="password" id="login-pwd" autocomplete="current-password" placeholder="Password" aria-label="Password" class="lp-field">
            <button type="button" id="login-btn" class="lp-btn lp-btn--ghost">Sign In</button>
          </div>
          <div class="lp-signin-meta">
            <div id="login-error" class="lp-signin-error" role="alert" hidden></div>
            <a href="#" id="forgot-pwd-link">Forgot password?</a>
          </div>
        </div>
        <a href="#signup" class="lp-btn lp-btn--gold lp-topnav-play">Play Free</a>
      </div>
    </div>

    <div id="forgot-overlay" class="lp-overlay" style="display:none">
      <div class="lp-panel">
        <button type="button" id="forgot-close" class="lp-close" aria-label="Close">✕</button>
        <div class="lp-panel-title">Reset Password</div>
        <p class="lp-panel-text">Enter your username or email address and we'll send a reset link to the email on your account.</p>
        <input type="text" id="forgot-email" class="lp-field" placeholder="Username or email address" autocomplete="username">
        <div id="forgot-msg" class="lp-panel-msg"></div>
        <button type="button" id="forgot-confirm" class="lp-btn lp-btn--gold">Send Reset Link</button>
      </div>
    </div>

    <div class="lp-modal" hidden>
      <button type="button" class="lp-close" aria-label="Close">✕</button>
      <div class="lp-modal-body"></div>
    </div>

    <div class="lp-page">

      <!-- ── Hero ──────────────────────────────── -->
      <header class="lp-hero">
        <video class="lp-hero-video" muted loop playsinline preload="none" aria-hidden="true"></video>
        <div class="lp-hero-content">
          <div class="lp-kicker">Free browser strategy MMO</div>
          <h1 class="lp-title">Relics<span>’n’</span>Rockets</h1>
          <div class="lp-motto">Build · Research · Defend</div>
          <p class="lp-tagline">Rise from the Stone Age to the Future.<br>Join hundreds of players — forge alliances, pick your rivals, and leave your mark on a living world.</p>
          <div class="lp-cta-row">
            <a href="#signup" class="lp-btn lp-btn--gold lp-btn--xl">Play Free</a>
            <button type="button" class="lp-btn lp-btn--ghost lp-btn--xl" data-trailer>▶ Watch Trailer</button>
          </div>
          <p class="lp-early-access">Early Access — expect bugs, occasional outages, and frequent updates. Your feedback shapes the game.</p>
        </div>
        <button type="button" class="lp-scroll-hint" aria-label="Scroll to the trailer"></button>
      </header>

      <!-- ── Trailer ───────────────────────────── -->
      <section class="lp-section lp-trailer lp-reveal">
        <div class="lp-kicker">Official Trailer</div>
        <h2 class="lp-h2">And in the end, prevail</h2>
        <button type="button" class="lp-trailer-frame" data-trailer aria-label="Play trailer">
          <img src="${MEDIA}/trailer-poster.webp" alt="Battle scene from the Relics’n’Rockets trailer" width="1600" height="900" loading="lazy">
          <span class="lp-play"></span>
          <span class="lp-trailer-length">1:30 · with sound</span>
        </button>
      </section>

      <!-- ── Features ──────────────────────────── -->
      <section class="lp-section">${_FEATURES.map(_featureEl).join('')}</section>

      <!-- ── Eras ──────────────────────────────── -->
      <section class="lp-band" style="--lp-band-image:url('${MEDIA}/still_fortress.webp')">
        <div class="lp-band-content lp-reveal">
          <div class="lp-kicker">9 Eras</div>
          <h2 class="lp-h2">Evolve from slings to lasers</h2>
          <p>Your village starts around a campfire. Keep researching and it becomes a fortress of steel and glass.</p>
        </div>
      </section>

      <div class="lp-parade">
        ${marquee(critters, 'lp-marquee--critters')}
        ${marquee(structures, 'lp-marquee--structures')}
      </div>

      <!-- ── Rulers ───────────────────────────── -->
      <section class="lp-section lp-section--wide">
        <h2 class="lp-h2 lp-section-title-rulers">Choose your Ruler</h2>
        <div class="lp-rulers-wrap">
          <button type="button" class="lp-rulers-arrow lp-rulers-arrow--prev" aria-label="Previous ruler">&#8249;</button>
          <!-- Filled by _loadRulers() from GET /api/empire/rulers — never hardcode
               ruler data here, it silently goes stale when rulers.yaml changes. -->
          <div class="lp-rulers" id="lp-rulers-track"></div>
          <button type="button" class="lp-rulers-arrow lp-rulers-arrow--next" aria-label="Next ruler">&#8250;</button>
        </div>
      </section>

      <!-- ── Gallery ───────────────────────────── -->
      <section class="lp-section">
        <h2 class="lp-h2">From the battlefield</h2>
        <div class="lp-gallery">${_GALLERY.map(_galleryEl).join('')}</div>
      </section>

      <!-- ── Epic Buildings ────────────────────── -->
      <section class="lp-section lp-choices lp-reveal">
        <div class="lp-kicker">Defining Choices</div>
        <h2 class="lp-h2">Choose one, lose the other forever</h2>
        <p>Each era confronts you with a decision that cannot be undone between two powerful buildings.</p>
        <p>Will you invest in knowledge or military might? Expand your territory or fill your treasury? Strengthen your defenses or accelerate your advance? Every empire charts a different course.</p>
        <p class="lp-choices-hint">Every choice has consequences. No second chances.</p>
      </section>

      <!-- ── Closing call to action ────────────── -->
      <section class="lp-band lp-band--final" style="--lp-band-image:url('${MEDIA}/still_topdown.webp')">
        <div class="lp-band-content lp-reveal">
          <h2 class="lp-final-title">Prevail… Maybe.</h2>
          <a href="#signup" class="lp-btn lp-btn--gold lp-btn--xl">Create your Empire</a>
        </div>
      </section>

      <footer class="lp-footer">
        <a href="/devlog.html" class="lp-footer-link">Devlog</a>
        <a href="/fairplay.html" class="lp-footer-link">Fair Play</a>
        <a href="/api.html" class="lp-footer-link" title="Public REST API — build your own AI bot">API for AI devs</a>
        <a href="#legal" class="lp-footer-link">Legal</a>
      </footer>
    </div>
  `;

  const track = container.querySelector('#lp-rulers-track');
  const cardWidth = () => {
    const card = track?.querySelector('.lp-ruler-card');
    if (!card) return 220;
    return card.getBoundingClientRect().width + 14; // card + gap
  };
  container.querySelector('.lp-rulers-arrow--prev')?.addEventListener('click', () => {
    track?.scrollBy({ left: -cardWidth(), behavior: 'smooth' });
  });
  container.querySelector('.lp-rulers-arrow--next')?.addEventListener('click', () => {
    track?.scrollBy({ left: cardWidth(), behavior: 'smooth' });
  });
  // Fire-and-forget: the carousel fills in once the catalog arrives. The arrow
  // handlers above read the cards lazily, so they work either way.
  _loadRulers();

  container.querySelector('.lp-scroll-hint').addEventListener('click', () => {
    container.querySelector('.lp-trailer').scrollIntoView({ behavior: 'smooth' });
  });
  container.querySelectorAll('[data-trailer]').forEach((btn) => {
    btn.addEventListener('click', () => _openModal(
      `<video src="${MEDIA}/trailer.mp4" poster="${MEDIA}/trailer-poster.webp" controls autoplay playsinline></video>`
    ));
  });
  container.querySelectorAll('[data-shot]').forEach((btn) => {
    btn.addEventListener('click', () => _openModal(`<img src="${btn.dataset.shot}" alt="">`));
  });
  const modal = container.querySelector('.lp-modal');
  modal.querySelector('.lp-close').addEventListener('click', _closeModal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal || e.target.classList.contains('lp-modal-body')) _closeModal();
  });

  const toggle = container.querySelector('.lp-signin-toggle');
  toggle.addEventListener('click', () => {
    const topnav = toggle.closest('.lp-topnav');
    const open = topnav.classList.toggle('is-open');
    toggle.setAttribute('aria-expanded', String(open));
    if (open) topnav.querySelector('#login-user').focus();
  });

  container.querySelector('#login-btn').addEventListener('click', onLogin);
  container.querySelector('#login-pwd').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') onLogin();
  });

  const forgotOverlay = container.querySelector('#forgot-overlay');
  const forgotEmail = container.querySelector('#forgot-email');
  const forgotMsg = container.querySelector('#forgot-msg');

  function closeForgotOverlay() {
    forgotOverlay.style.display = 'none';
    forgotEmail.value = '';
  }

  container.querySelector('#forgot-pwd-link').addEventListener('click', (e) => {
    e.preventDefault();
    forgotMsg.textContent = '';
    forgotOverlay.style.display = 'flex';
    forgotEmail.focus();
  });

  container.querySelector('#forgot-close').addEventListener('click', closeForgotOverlay);

  forgotOverlay.addEventListener('click', (e) => {
    if (e.target === forgotOverlay) closeForgotOverlay();
  });

  container.querySelector('#forgot-confirm').addEventListener('click', async () => {
    const identifier = forgotEmail.value.trim();
    if (!identifier) {
      forgotMsg.textContent = 'Please enter your username or email address';
      forgotMsg.style.color = 'var(--danger)';
      return;
    }
    const btn = container.querySelector('#forgot-confirm');
    btn.disabled = true;
    try {
      await rest.forgotPassword(identifier);
      forgotMsg.textContent = '✓ If that account has an email on file, a reset link has been sent.';
      forgotMsg.style.color = 'var(--success)';
    } catch (err) {
      forgotMsg.textContent = `✗ ${err.message}`;
      forgotMsg.style.color = 'var(--danger)';
    } finally {
      btn.disabled = false;
    }
  });

  forgotEmail.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') container.querySelector('#forgot-confirm').click();
  });
}

async function onLogin() {
  const user = document.getElementById('login-user').value.trim();
  const pwd = document.getElementById('login-pwd').value;
  const errEl = document.getElementById('login-error');

  if (!user || !pwd) {
    errEl.textContent = 'Username and password required';
    errEl.hidden = false;
    return;
  }

  try {
    const resp = await rest.login(user, pwd);
    if (resp.success) {
      window.location.hash = '#status';
    } else {
      errEl.textContent = resp.reason || 'Login failed';
      errEl.hidden = false;
    }
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  }
}

function _openModal(html) {
  const modal = container.querySelector('.lp-modal');
  modal.querySelector('.lp-modal-body').innerHTML = html;
  modal.hidden = false;
  container.querySelector('.lp-hero-video').pause();
  modal.querySelector('.lp-close').focus();
}

function _closeModal() {
  const modal = container?.querySelector('.lp-modal');
  if (!modal || modal.hidden) return;
  modal.hidden = true;
  modal.querySelector('.lp-modal-body').innerHTML = ''; // stops the trailer
  const hero = container.querySelector('.lp-hero-video');
  if (hero.src) hero.play().catch(() => {});
}

/** Hero loop, reveal-on-scroll and top nav state; returns the matching teardown. */
function _startEffects(app, topnav) {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    || navigator.connection?.saveData === true;
  const small = window.matchMedia('(max-width: 900px)').matches;
  const video = container.querySelector('.lp-hero-video');
  video.poster = `${MEDIA}/hero-poster.webp`;

  const observers = [];
  if (!calm) {
    video.muted = true;
    video.src = `${MEDIA}/${small ? 'hero-720' : 'hero'}.mp4`;
    video.play().catch(() => {}); // autoplay refused: the poster stays

    const visibility = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && container.querySelector('.lp-modal').hidden) video.play().catch(() => {});
      else video.pause();
    });
    visibility.observe(video);

    const reveal = new IntersectionObserver((entries) => {
      entries.filter((e) => e.isIntersecting).forEach((e) => {
        e.target.classList.add('is-in');
        reveal.unobserve(e.target);
      });
    }, { rootMargin: '0px 0px -8% 0px' });
    container.querySelector('.lp-page').classList.add('lp-animated');
    container.querySelectorAll('.lp-reveal').forEach((el) => reveal.observe(el));
    observers.push(visibility, reveal);
  }

  const onScroll = () => topnav.classList.toggle('is-scrolled', app.scrollTop > 40);
  const onKey = (e) => {
    if (e.key === 'Escape') _closeModal();
  };
  app.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('keydown', onKey);
  onScroll();

  return () => {
    observers.forEach((o) => o.disconnect());
    app.removeEventListener('scroll', onScroll);
    document.removeEventListener('keydown', onKey);
    _closeModal();
    video.pause();
  };
}

function enter() {
  const app = document.getElementById('app');
  app?.classList.add('lp-view');
  // Move topnav outside #app so it overlays the scrolling page
  const topnav = container.querySelector('.lp-topnav');
  if (!topnav || !app?.parentNode) return; // already active
  app.parentNode.insertBefore(topnav, app);
  topnav.querySelector('#login-error').hidden = true;
  // Let layout settle, then tell CSS how tall the topnav is (for banner offset)
  requestAnimationFrame(() => {
    document.documentElement.style.setProperty('--lp-topnav-h', topnav.offsetHeight + 'px');
  });
  _cleanup = _startEffects(app, topnav);
}

function leave() {
  _cleanup();
  _cleanup = () => {};
  document.getElementById('app')?.classList.remove('lp-view');
  // Restore topnav back inside the login container
  const topnav = document.querySelector('.lp-topnav');
  if (topnav && container) {
    topnav.classList.remove('is-open', 'is-scrolled');
    container.insertBefore(topnav, container.firstChild);
  }
}

export default {
  id: 'login',
  title: 'Login',
  init,
  enter,
  leave,
};
