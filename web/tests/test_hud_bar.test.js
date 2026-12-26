/**
 * Tests for world/ui/hud_bar.js — the Messages button is gated by enable_messages.
 * Run with: node tests/test_hud_bar.test.js
 */

import { HudBar } from '../js/world/ui/hud_bar.js';

globalThis.window = { addEventListener() {} }; // the bar listens for `messages-read`

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

/** Minimal DOM stand-in: every selector yields one persistent fake element. */
function fakeElement() {
  const children = new Map();
  return {
    hidden: false,
    textContent: '',
    querySelector(selector) {
      if (!children.has(selector)) children.set(selector, fakeElement());
      return children.get(selector);
    },
    querySelectorAll: () => [],
    addEventListener() {},
    setAttribute() {},
    insertAdjacentHTML() {},
  };
}

function setup() {
  const el = fakeElement();
  const hud = new HudBar(el, { toggle() {}, onChange() {} });
  const button = el.querySelector('[data-action="messages"]');
  const badge = button.querySelector('.hud-round__badge');
  return { hud, el, button, badge };
}

test('messages button is hidden before the first summary', () => {
  eq(setup().button.hidden, true);
});

test('messages button stays hidden without the Bulletin Board', () => {
  const { hud, button } = setup();
  hud.update({});
  eq(button.hidden, true);
  hud.update({ effects: { enable_messages: 0 }, unread_messages: 3 });
  eq(button.hidden, true);
});

test('messages button shows once enable_messages is unlocked, and hides again if lost', () => {
  const { hud, button } = setup();
  hud.update({ effects: { enable_messages: 1 } });
  eq(button.hidden, false);
  hud.update({ effects: {} });
  eq(button.hidden, true);
});

test('other ribbon buttons are not gated', () => {
  const { hud, el } = setup();
  hud.update({});
  eq(el.querySelector('[data-action="rankings"]').hidden, false);
  eq(el.querySelector('[data-action="settings"]').hidden, false);
});

test('unread badge shows the count, capped at 9+', () => {
  const { hud, badge } = setup();
  const effects = { enable_messages: 1 };
  hud.update({ effects, unread_messages: 0 });
  eq(badge.hidden, true);
  hud.update({ effects, unread_messages: 3 });
  eq([badge.hidden, badge.textContent], [false, '3']);
  hud.update({ effects, unread_messages: 12 });
  eq(badge.textContent, '9+');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
