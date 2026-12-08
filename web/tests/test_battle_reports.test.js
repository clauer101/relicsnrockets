/**
 * Tests for js/lib/battle_reports.js — replay key parsing and replay links.
 * Run with: node tests/test_battle_reports.test.js
 */

import { parseReplayKey, linkifyReplay } from '../js/lib/battle_reports.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.log(`✗ ${name}: ${e.message}`); failed++; }
}
function eq(a, b, msg = '') {
  if (a !== b) throw new Error(`${msg} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

test('parseReplayKey reads the UTC recording time and battle id', () => {
  const r = parseReplayKey('20261208_064006_112');
  eq(r.recordedAt.toISOString(), '2026-12-08T06:40:06.000Z');
  eq(r.bid, '112');
});

test('parseReplayKey rejects malformed keys', () => {
  eq(parseReplayKey('garbage'), null);
  eq(parseReplayKey(''), null);
  eq(parseReplayKey(undefined), null);
});

test('linkifyReplay uses the view-specific href', () => {
  const html = linkifyReplay('x #replay/20261208_064006_112 y', (k) => `#replay=${k}`);
  if (!html.includes('href="#replay=20261208_064006_112"')) throw new Error(html);
  if (!html.includes('#112')) throw new Error(html);
});

test('linkifyReplay falls back to the raw key for unknown formats', () => {
  const html = linkifyReplay('#replay/abc', (k) => `#replay=${k}`);
  if (!html.includes('#abc')) throw new Error(html);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
