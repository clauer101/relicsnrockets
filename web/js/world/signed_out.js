/**
 * Signed-out start page of the 3D app: `/` shows the same landing page as the
 * classic app (views/login.js, with sign-up, password reset and legal). After
 * sign-in the page reloads and boots the 3D app.
 */

import { rest } from '../rest.js';
import { state } from '../state.js';
import { Router } from '../router.js';
import loginView from '../views/login.js';
import signupView from '../views/signup.js';
import resetPasswordView from '../views/reset_password.js';
import legalView from '../views/legal.js';

/**
 * Replaces the 3D app's page with the landing page. The returned promise never
 * settles: the only way on from here is the reload after sign-in.
 */
export async function showLandingPage() {
  // Links into the app (#replay=…, #spectate=…) are restored after sign-in
  const deepLink = /^#(replay[=/]|spectate=)/.test(window.location.hash) ? window.location.hash : '';
  if (deepLink) history.replaceState(null, '', window.location.pathname + window.location.search);

  // world.css styles the full-screen 3D page and clashes with the classic styles
  // (the self-hosted fonts stay: the landing page uses them too)
  document.querySelectorAll('link[rel="stylesheet"]').forEach((link) => {
    const url = new URL(link.href);
    if (url.origin === window.location.origin && !url.pathname.startsWith('/fonts/')) link.disabled = true;
  });
  await import('../../css/style.css');
  document.querySelector('meta[name="viewport"]')
    ?.setAttribute('content', 'width=device-width, initial-scale=1.0, viewport-fit=cover');
  document.body.innerHTML = '<div id="shell"><div id="main-col"><main id="app"></main></div></div>';

  const router = new Router(document.getElementById('app'), null, state);
  window.addEventListener('hashchange', () => {
    if (window.location.hash !== '#status' || !state.auth.authenticated) return; // set by a successful sign-in
    // The router's listener runs after this one: it would see the emptied hash as
    // "login while signed in", set #status again and so reload over and over.
    router.stop();
    history.replaceState(null, '', window.location.pathname + window.location.search + deepLink);
    window.location.reload();
  });

  rest.logout(); // drop an expired token
  [loginView, signupView, resetPasswordView, legalView].forEach((view) => router.register(view));
  router.start();

  return new Promise(() => {});
}
