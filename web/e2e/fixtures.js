/**
 * Shared Playwright fixtures and helpers for the E2E tests.
 *
 * The app determines its REST base URL from ?rest=<url> or window.location.origin.
 * In production, nginx proxies /api → gameserver, so origin works.
 * In direct-to-webserver tests (no nginx), we pass ?rest=API_URL so the SPA
 * hits the gameserver directly.
 *
 * Environment variables:
 *   BASE_URL  — web server URL (default: http://localhost:8100)
 *   API_URL   — gameserver REST URL (default: http://localhost:8180)
 *
 * When BASE_URL and API_URL share the same origin (production via nginx),
 * the ?rest param is omitted. When they differ (local dev), it's appended.
 */
import { test as base, expect } from '@playwright/test';
import { recordApiActions } from './api_coverage.js';

/**
 * Every page reports its state-changing API calls (coverage summary in globalTeardown) and
 * runs on the `low` render profile: its small models need far less memory and time in
 * software WebGL. `test.use({ quality: 'high' })` loads the full models, if the machine has the memory.
 */
export const test = base.extend({
  quality: ['low', { option: true }],
  context: async ({ context, quality }, use) => {
    recordApiActions(context);
    await context.addInitScript((q) => {
      try { localStorage.getItem('e3_quality') ?? localStorage.setItem('e3_quality', q); } catch { /* about:blank */ }
    }, quality);
    await use(context);
  },
});

export const TEST_USER   = 'smoke_test_user';
export const TEST_PASS   = 'Smoke_T3st_P@ss!';
export const TEST_EMPIRE = 'SmokeEmpire';
// Account created by the landing sign-up test; globalTeardown deletes it with TEST_USER.
export const SIGNUP_USER = 'smoke_signup_user';

const BASE_URL = process.env.BASE_URL || 'http://localhost:8100';
const API_URL  = process.env.API_URL  || 'http://localhost:8180';

// Direct-to-webserver setups (no nginx) must tell the SPA where the API lives.
const NEEDS_REST_PARAM = new URL(BASE_URL).origin !== new URL(API_URL).origin;

function restQuery() {
  return NEEDS_REST_PARAM ? `?rest=${API_URL}` : '';
}

/** URL of the app (`/`), with optional extra query params (e.g. {harness}) */
export function worldUrl(hash = '', params = {}) {
  const query = new URLSearchParams(params);
  if (NEEDS_REST_PARAM) query.set('rest', API_URL);
  const qs = query.toString();
  return `${BASE_URL}/${qs ? `?${qs}` : ''}${hash}`;
}

/** Absolute URL of a path on the web server, e.g. webUrl('/tools/fixtures/maps/x.json') */
export function webUrl(path) {
  return `${BASE_URL}${path}`;
}

/**
 * Create the test account via REST if it doesn't exist yet.
 * Safe to call multiple times — already-exists responses are ignored.
 */
export async function ensureTestUser(request) {
  const resp = await request.post(`${API_URL}/api/auth/signup`, {
    data: { username: TEST_USER, password: TEST_PASS, empire_name: TEST_EMPIRE },
  });
  if (!resp.ok()) {
    const body = await resp.json().catch(() => ({}));
    // success=false with "already" in reason = account exists, that's fine
    if (body.success === false && !String(body.reason || '').toLowerCase().includes('taken')) {
      throw new Error(`ensureTestUser failed: ${resp.status()} ${JSON.stringify(body)}`);
    }
  }
}

export { expect };
