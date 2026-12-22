/**
 * Messages panel (ribbon button) — the battle reports
 * in the dock. Same data (GET /api/messages battle_reports), same filters
 * (opponent, outcome) and the same 3-day window. Opening the panel marks the
 * reports read. Bodies are server text; parsing lives in lib/battle_reports.js
 * and timestamps in lib/format.js.
 */

import { rest } from '../../../rest.js';
import { escHtml } from '../../../lib/html.js';
import { fmtSentAt } from '../../../lib/format.js';
import {
  parseBattleReportSummary, isAiBattle, battleOutcome, linkifyReplay,
} from '../../../lib/battle_reports.js';
import { registerDockPanel, LOADING_HTML, msgHtml } from './dock_panel.js';

const POLL_MS = 8000;
const WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

/** Filter groups; labels and values follow the report types. */
const FILTERS = {
  opponent: { values: ['both', 'player', 'ai'], labels: ['Any opponent', 'vs. Player', 'vs. AI'] },
  outcome: { values: ['both', 'victory', 'defeat', 'spy'], labels: ['Any outcome', 'Victory', 'Defeat', 'Spy Attacks'] },
};

/** Filter selection and open reports — kept across panel opens. */
const ui = { opponent: 'both', outcome: 'both', open: new Set() };

/** @param {import('../overlay_manager.js').OverlayManager} overlays */
export function registerMessagesPanel(overlays) {
  registerDockPanel(overlays, 'messages', {
    title: 'Messages',
    mount: (body) => mountMessages(body),
  });
}

function mountMessages(body) {
  body.innerHTML = `
    <div class="msg-filters">
      ${Object.entries(FILTERS).map(([group, f]) => `
        <div class="segmented msg-filter" role="group" aria-label="${escHtml(group)}" data-group="${group}">
          ${f.values.map((v, i) => `<button type="button" class="segmented__btn" data-value="${v}">${f.labels[i]}</button>`).join('')}
        </div>`).join('')}
    </div>
    <div class="msg-list" data-list>${LOADING_HTML}</div>`;
  body.classList.add('overlay__body--fill');
  const list = body.querySelector('[data-list]');
  let alive = true;

  const paintFilters = () => {
    body.querySelectorAll('.msg-filter').forEach((grp) => {
      const current = ui[grp.dataset.group];
      grp.querySelectorAll('[data-value]').forEach((b) => b.classList.toggle('is-active', b.dataset.value === current));
    });
    applyFilters(list);
  };
  body.querySelectorAll('.msg-filter [data-value]').forEach((b) => b.addEventListener('click', () => {
    ui[b.closest('.msg-filter').dataset.group] = b.dataset.value;
    paintFilters();
  }));
  paintFilters();

  const refresh = async () => {
    try {
      const data = await rest.getMessages();
      if (!alive) return;
      render(list, data.battle_reports || []);
      paintFilters();
    } catch (err) {
      if (alive) list.innerHTML = msgHtml(err.message);
    }
  };
  refresh();
  const timer = setInterval(refresh, POLL_MS);

  return () => {
    alive = false;
    clearInterval(timer);
  };
}

/** @param {HTMLElement} list  @param {object[]} all */
function render(list, all) {
  // Mark every unread report read, even those outside the display window, so
  // the ribbon badge clears.
  const unread = all.filter((m) => !m.read);
  unread.forEach((m) => {
    rest.markMessageRead(Number(m.id)).catch(() => {});
    m.read = true;
  });
  if (unread.length) window.dispatchEvent(new CustomEvent('messages-read'));

  const cutoff = Date.now() - WINDOW_MS;
  const reports = all.filter((m) => new Date(m.sent_at).getTime() >= cutoff);
  if (reports.length === 0) {
    list.innerHTML = '<p class="muted msg-empty">No battle reports in the last 3 days.</p>';
    return;
  }

  list.innerHTML = `<p class="muted msg-empty" data-no-match hidden>No matching battle reports.</p>`
    + reports.map((m, idx) => reportHtml(m, `msg-detail-${idx}`)).join('');

  list.querySelectorAll('[data-msg-id]').forEach((btn) => {
    const id = btn.dataset.msgId;
    const detail = list.querySelector(`#${btn.dataset.target}`);
    if (ui.open.has(id)) setOpen(btn, detail, true);
    btn.addEventListener('click', () => {
      const nowOpen = detail.hidden;
      setOpen(btn, detail, nowOpen);
      if (nowOpen) ui.open.add(id);
      else ui.open.delete(id);
    });
  });
}

function setOpen(btn, detail, open) {
  detail.hidden = !open;
  btn.querySelector('.msg-chevron').textContent = open ? '▲' : '▼';
}

/** One collapsed report row with its body hidden until opened. */
function reportHtml(m, detailId) {
  const { result, opponent } = parseBattleReportSummary(m.body || '');
  const outcome = battleOutcome(result);
  const ai = isAiBattle(m.body) ? 1 : 0;
  return `
    <div class="msg-report" data-ai="${ai}" data-outcome="${outcome}">
      <button type="button" class="msg-report__head" data-msg-id="${m.id}" data-target="${detailId}">
        <span class="msg-report__title msg-outcome--${outcome}">${escHtml(result)}</span>
        ${opponent ? `<span class="msg-report__vs">vs ${escHtml(opponent)}</span>` : ''}
        <span class="msg-report__time">${escHtml(fmtSentAt(m.sent_at))}</span>
        <span class="msg-chevron" aria-hidden="true">▼</span>
      </button>
      <div id="${detailId}" class="msg-report__body" hidden>
        <pre>${linkifyReplay(escHtml(m.body || ''), (key) => `#replay=${key}`)}</pre>
      </div>
    </div>`;
}

/** Show the reports matching both filters; toggle the empty note. */
function applyFilters(list) {
  let visible = 0;
  list.querySelectorAll('.msg-report').forEach((row) => {
    const ai = row.dataset.ai === '1';
    const opponentOk = ui.opponent === 'both' || (ui.opponent === 'ai' ? ai : !ai);
    const outcomeOk = ui.outcome === 'both' || ui.outcome === row.dataset.outcome;
    const show = opponentOk && outcomeOk;
    row.hidden = !show;
    if (show) visible++;
  });
  const empty = list.querySelector('[data-no-match]');
  if (empty) empty.hidden = visible > 0 || list.querySelectorAll('.msg-report').length === 0;
}
