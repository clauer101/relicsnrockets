#!/usr/bin/env node
/**
 * Bundle gate for the 3D migration (tasks/3D_MAP_MIGRATION.md, section 5.1).
 *
 * After `vite build`, verifies that the classic app (dist/index.html) is not
 * affected by the new 3D app:
 *   1. none of the JS the classic app loads contains three.js
 *   2. the classic app's JS (entry + modulepreloads, gzipped) grows by at most
 *      MAX_GROWTH_BYTES over the recorded baseline
 * and that three.js exists in some chunk (the world app's lazy chunk).
 *
 * Usage:
 *   node scripts/check-bundle.mjs                     # check dist/
 *   node scripts/check-bundle.mjs --update-baseline   # record current size as baseline
 *   node scripts/check-bundle.mjs --dist <dir> ...    # check another build output
 */

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_FILE = join(WEB, 'scripts', 'bundle-baseline.json');
const MAX_GROWTH_BYTES = 5 * 1024;
const THREE_MARKER = 'WebGLRenderer';

const args = process.argv.slice(2);
const distArg = args.indexOf('--dist');
const DIST = distArg >= 0 ? args[distArg + 1] : join(WEB, 'dist');
const UPDATE = args.includes('--update-baseline');

/** JS files an HTML entry loads eagerly: module scripts + modulepreloads. */
function eagerJs(htmlFile) {
  const html = readFileSync(join(DIST, htmlFile), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1]);
  return [...new Set(refs)];
}

const classicJs = eagerJs('index.html');
if (!classicJs.length) {
  console.error('check-bundle: no JS found in dist/index.html');
  process.exit(1);
}

let failed = false;
let classicGzip = 0;
for (const rel of classicJs) {
  const src = readFileSync(join(DIST, rel));
  classicGzip += gzipSync(src).length;
  if (src.includes(THREE_MARKER)) {
    console.error(`check-bundle: classic app loads three.js via ${rel}`);
    failed = true;
  }
}

const threeChunks = readdirSync(join(DIST, 'assets'))
  .filter((f) => f.endsWith('.js') && readFileSync(join(DIST, 'assets', f)).includes(THREE_MARKER));

if (UPDATE) {
  writeFileSync(BASELINE_FILE, `${JSON.stringify({ classicJsGzipBytes: classicGzip }, null, 2)}\n`);
  console.log(`check-bundle: baseline set to ${(classicGzip / 1024).toFixed(1)} KB gz`);
  process.exit(0);
}

if (!threeChunks.length) {
  console.error('check-bundle: no chunk contains three.js — is the world entry built?');
  failed = true;
}

const { classicJsGzipBytes: baseline } = JSON.parse(readFileSync(BASELINE_FILE, 'utf8'));
const growth = classicGzip - baseline;
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
if (growth > MAX_GROWTH_BYTES) {
  console.error(`check-bundle: classic JS grew by ${kb(growth)} (limit ${kb(MAX_GROWTH_BYTES)})`);
  failed = true;
}

console.log(`check-bundle: classic JS ${kb(classicGzip)} gz (baseline ${kb(baseline)}, ${growth >= 0 ? '+' : ''}${kb(growth)}), ` +
  `three.js only in: ${threeChunks.join(', ') || '—'}`);
process.exit(failed ? 1 : 0);
