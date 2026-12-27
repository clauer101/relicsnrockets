/**
 * Browser session for promo recordings: logs the promo account in on the dev
 * server and opens the 3D world from the local promo Vite server in Edge with
 * hardware WebGL.
 */

import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

export const PROMO_ROOT = process.env.PROMO_ROOT || 'D:/RelicsnRockets/promo';
export const VITE_URL = process.env.PROMO_VITE || 'http://localhost:5180';
/** Version of the video: every take keeps its own frames and output files ('' = the first one, December 19). */
export const TAKE = process.env.PROMO_TAKE ?? 'v2';
export const FRAMES = `${PROMO_ROOT}/frames${TAKE ? `/${TAKE}` : ''}`;
/** The 3D world showing a map fixture (web/tools/fixtures/maps/<name>.json). */
export const worldUrl = (fixture) => `${VITE_URL}/?quality=high&harness=${fixture}`;

const PROD = /\/\/(www\.)?relicsnrockets\.io|localhost:(8000|8080)/;

export function credentials() {
  const c = JSON.parse(readFileSync(`${PROMO_ROOT}/.credentials.json`, 'utf8').replace(/^\uFEFF/, ''));
  if (PROD.test(c.api)) throw new Error('promo account must live on the dev server');
  return c;
}

export async function login() {
  const c = credentials();
  const resp = await fetch(`${c.api}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: c.username, password: c.password }),
  });
  const data = await resp.json();
  if (!data.success) throw new Error(`login failed: ${JSON.stringify(data)}`);
  return data.token;
}

/**
 * @param {{width:number, height:number, scale?:number, headless?:boolean}} viewport
 *   scale: device pixel ratio (2 = supersampled frames)
 */
export async function openBrowser({ width, height, scale = 1, headless = true }) {
  const browser = await chromium.launch({
    channel: 'msedge',
    headless,
    args: [
      '--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  });
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale });
  const token = await login();
  await context.addInitScript((t) => localStorage.setItem('e3_jwt_token', t), token);
  return { browser, context };
}
