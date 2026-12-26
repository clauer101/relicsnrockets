/**
 * Playwright globalTeardown — runs once after all tests.
 *
 * Deletes the throwaway accounts from the dev environment (admin token from
 * ADMIN_TOKEN or data/dev/admin_token) and prints which player actions were covered.
 * `world_e2e_user` stays: its unlocked tower is expensive to prepare.
 */

import { API_URL, adminToken } from './world_helpers.js';
import { TEST_USER, SIGNUP_USER } from './fixtures.js';
import { apiCoverageReport } from './api_coverage.js';

export default async function globalTeardown() {
  console.log(apiCoverageReport());

  const token = adminToken();
  if (!token) {
    console.warn('[teardown] no admin token — skipping test user cleanup');
    return;
  }
  const headers = { Authorization: `Bearer ${token}` };
  for (const user of [TEST_USER, SIGNUP_USER]) {
    try {
      const resp = await fetch(`${API_URL}/api/admin/users/${user}`, { method: 'DELETE', headers });
      // A run that never created the account answers ok: false; only an HTTP error is a problem.
      if (!resp.ok) console.warn(`[teardown] Could not delete '${user}': HTTP ${resp.status}`);
    } catch (err) {
      console.warn(`[teardown] Cleanup error: ${err.message}`);
    }
  }
}
