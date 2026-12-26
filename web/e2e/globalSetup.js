/**
 * Playwright globalSetup — runs once before all tests.
 *
 * 1. Refuses any target that is not the DEV environment: tests create accounts and
 *    mutate state, prod is read-only.
 * 2. Refuses to start when the machine is short of memory. Dev and prod share one
 *    host where earlyoom kills processes below 10 % free memory: first the browser
 *    ("Page crashed"), then whatever comes next, other servers included. The run also
 *    stops itself before that point. Limits in MB: E2E_MIN_FREE_MB to start (a run
 *    needs about 700), E2E_ABORT_FREE_MB while running; 0 disables a check.
 * 3. Refuses to start while another run is active on this machine: both would use the
 *    same test accounts and starve each other.
 * 4. Clears the list of API actions the last run collected (see api_coverage.js).
 */

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resetApiCoverage } from './api_coverage.js';

const TARGETS = {
  BASE_URL: process.env.BASE_URL || 'http://localhost:8100',
  API_URL: process.env.API_URL || 'http://localhost:8180',
};
const PROD_PORTS = ['8000', '8080'];
const PROD_HOSTS = ['relicsnrockets.io', 'www.relicsnrockets.io'];
const MIN_FREE_MB = Number(process.env.E2E_MIN_FREE_MB ?? 1200);
const ABORT_FREE_MB = Number(process.env.E2E_ABORT_FREE_MB ?? 500);
const WATCH_MS = 1000;

/** @returns {number|null} available memory in MB; null where /proc does not exist */
function availableMb() {
  try {
    return Math.round(Number(readFileSync('/proc/meminfo', 'utf8').match(/MemAvailable:\s+(\d+)/)[1]) / 1024);
  } catch {
    return null;
  }
}

const LOCK = join(tmpdir(), 'relics-e2e.lock');

/** Take the lock file (it holds our process id); a lock whose process is gone does not count. */
function takeLock() {
  try {
    const pid = Number(readFileSync(LOCK, 'utf8'));
    process.kill(pid, 0); // throws when the process does not exist
    throw new Error(`\n\nAnother Playwright run is active (process ${pid}). Wait for it to finish, then retry.\n`);
  } catch (err) {
    if (!['ENOENT', 'ESRCH'].includes(err.code)) throw err;
  }
  writeFileSync(LOCK, String(process.pid));
}

/** Stop the run (like Ctrl+C) when memory gets short, before earlyoom picks a victim. */
function watchMemory() {
  const timer = setInterval(() => {
    const free = availableMb();
    if (free === null || free >= ABORT_FREE_MB) return;
    clearInterval(timer);
    console.error(`\n[memory] only ${free} MB available (limit ${ABORT_FREE_MB} MB) — stopping the run\n`);
    process.kill(process.pid, 'SIGINT');
  }, WATCH_MS);
  timer.unref();
  return () => clearInterval(timer);
}

/** @returns {Promise<Function>} releases the lock; Playwright calls it after the run */
export default async function globalSetup() {
  for (const [name, value] of Object.entries(TARGETS)) {
    const url = new URL(value);
    if (PROD_PORTS.includes(url.port) || PROD_HOSTS.includes(url.hostname)) {
      throw new Error(
        `\n\nE2E tests must NOT run against prod (${name}=${value}).\n`
        + 'Use the dev environment instead:\n'
        + '  BASE_URL=http://localhost:8100 API_URL=http://localhost:8180 npx playwright test\n',
      );
    }
  }

  const free = availableMb();
  if (free !== null && free < MIN_FREE_MB) {
    throw new Error(
      `\n\nOnly ${free} MB of memory available, the E2E tests need ${MIN_FREE_MB} MB.\n`
      + 'Close unused editor windows and agent sessions (docs/SERVER_MEMORY.md), then retry.\n',
    );
  }

  takeLock();
  resetApiCoverage();
  const stopWatching = watchMemory();
  return () => {
    stopWatching();
    rmSync(LOCK, { force: true });
  };
}
