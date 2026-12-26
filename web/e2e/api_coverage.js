/**
 * Which player actions did the run trigger through the UI?
 *
 * Every page reports its state-changing API requests (mocked ones included) here;
 * globalTeardown prints how many of the known actions were covered. Requests the
 * tests send themselves (`request` fixture) do not count.
 *
 * ACTIONS lists the state-changing calls of js/rest.js: add a line when a new one is used.
 */

import { appendFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

// Own folder: Playwright empties its outputDir at the start of a run.
const FILE = resolve(process.cwd(), 'playwright-coverage/api-actions.txt');

const ACTIONS = {
  login: ['POST', /^\/api\/auth\/login$/],
  signup: ['POST', /^\/api\/auth\/signup$/],
  forgotPassword: ['POST', /^\/api\/auth\/forgot-password$/],
  resetPassword: ['POST', /^\/api\/auth\/reset-password$/],
  changePassword: ['POST', /^\/api\/auth\/change-password$/],
  changeEmail: ['POST', /^\/api\/auth\/change-email$/],
  renameEmpire: ['POST', /^\/api\/empire\/rename$/],
  buildItem: ['POST', /^\/api\/empire\/build$/],
  cancelBuild: ['DELETE', /^\/api\/empire\/build$/],
  cancelResearch: ['DELETE', /^\/api\/empire\/research$/],
  moveBuilding: ['POST', /^\/api\/empire\/building\/move$/],
  moveTower: ['POST', /^\/api\/empire\/tower\/move$/],
  saveMap: ['PUT', /^\/api\/map$/],
  buyTile: ['POST', /^\/api\/map\/buy-tile$/],
  upgradeCitizen: ['POST', /^\/api\/empire\/citizen\/upgrade$/],
  changeCitizen: ['PUT', /^\/api\/empire\/citizen$/],
  buyItemUpgrade: ['POST', /^\/api\/item\/buy-upgrade$/],
  chooseRuler: ['POST', /^\/api\/empire\/ruler\/choose$/],
  changeRuler: ['POST', /^\/api\/empire\/ruler\/change$/],
  rulerSkillUp: ['POST', /^\/api\/empire\/ruler\/skill-up$/],
  rulerAuraChoice: ['POST', /^\/api\/empire\/ruler\/aura-choice$/],
  createArmy: ['POST', /^\/api\/army$/],
  changeArmy: ['PUT', /^\/api\/army\/\d+$/],
  setArmySiegeCorruption: ['PUT', /^\/api\/army\/\d+\/siege-corruption$/],
  changeWave: ['PUT', /^\/api\/army\/\d+\/wave\/\d+$/],
  reorderWaves: ['PUT', /^\/api\/army\/\d+\/wave-order$/],
  buyWave: ['POST', /^\/api\/army\/buy-wave$/],
  buyCritterSlot: ['POST', /^\/api\/army\/buy-critter-slot$/],
  buyWaveEra: ['POST', /^\/api\/army\/buy-wave-era$/],
  setRulerWave: ['POST', /^\/api\/army\/set-ruler-wave$/],
  attackOpponent: ['POST', /^\/api\/attack$/],
  spyAttack: ['POST', /^\/api\/spy-attack$/],
  skipSiege: ['POST', /^\/api\/attack\/\d+\/skip-siege$/],
  toggleAlliance: ['POST', /^\/api\/diplomacy\/alliance$/],
  declineAlliance: ['POST', /^\/api\/diplomacy\/alliance\/decline$/],
  markMessageRead: ['POST', /^\/api\/messages\/\d+\/read$/],
};

export function resetApiCoverage() {
  rmSync(FILE, { force: true });
}

/** Record the state-changing API requests of a browser context. */
export function recordApiActions(context) {
  mkdirSync(dirname(FILE), { recursive: true });
  context.on('request', (req) => {
    const method = req.method();
    if (method === 'GET' || method === 'OPTIONS') return;
    const { pathname } = new URL(req.url());
    if (pathname.startsWith('/api/')) appendFileSync(FILE, `${method} ${pathname}\n`);
  });
}

/** @returns {string} one-line summary, plus the missing actions */
export function apiCoverageReport() {
  let seen = [];
  try {
    seen = [...new Set(readFileSync(FILE, 'utf8').split('\n'))].filter(Boolean).map((l) => l.split(' '));
  } catch { /* no page sent anything */ }
  const missing = Object.entries(ACTIONS)
    .filter(([, [method, path]]) => !seen.some(([m, p]) => m === method && path.test(p)))
    .map(([name]) => name);
  const total = Object.keys(ACTIONS).length;
  return `[coverage] ${total - missing.length} of ${total} player actions triggered through the UI`
    + (missing.length ? `\n[coverage] missing: ${missing.join(', ')}` : '');
}
