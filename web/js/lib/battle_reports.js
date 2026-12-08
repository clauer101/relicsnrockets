import { fmtSentAt } from './format.js';

/**
 * Battle report helpers shared by the messages views.
 *
 * Battle reports are plain-text message bodies written by the server
 * (network/handlers/battle_task.py). The first line is the result, a line
 * starting with ⚔ or 🛡 names the opponent, and a "Attacker(s): AI" line marks
 * an AI attack. Parsing lives here so the 3D messages panel reads the same way
 * the classic Social view does.
 */

/**
 * @param {string} body
 * @returns {{result: string, opponent: string}}
 */
export function parseBattleReportSummary(body) {
  const lines = (body || '').split('\n');
  const result = lines[0] || '';
  const opponentLine = lines.find(
    (l, i) => i > 0 && /^[⚔🛡]/u.test(l.trimStart()) && !l.includes('──'),
  );
  const opponent = opponentLine ? opponentLine.replace(/^[⚔🛡]\s*\w+:\s*/u, '').trim() : '';
  return { result, opponent };
}

/** @param {string} body */
export function isAiBattle(body) {
  return /Attacker\(s\):\s*AI\b/m.test(body || '');
}

/**
 * Outcome class of a report, from its result line.
 * @param {string} result
 * @returns {'spy'|'draw'|'victory'|'defeat'}
 */
export function battleOutcome(result) {
  const isSpy = /^🕵/u.test(result);
  const isDraw = !isSpy && /Draw/i.test(result);
  const won = !isSpy && !isDraw && /Won/i.test(result);
  if (isSpy) return 'spy';
  if (isDraw) return 'draw';
  return won ? 'victory' : 'defeat';
}

/**
 * Split a replay key `YYYYMMDD_HHMMSS_bid` (UTC, persistence/replay.py).
 * @param {string} key
 * @returns {{recordedAt: Date, bid: string}|null}
 */
export function parseReplayKey(key) {
  const m = /^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})_(\d+)$/.exec(key || '');
  if (!m) return null;
  const recordedAt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  return { recordedAt, bid: m[7] };
}

/**
 * Turn "#replay/<key>" references in escaped HTML into links.
 * @param {string} html  already escaped
 * @param {(key: string) => string} hrefFor  link target of a replay key (each view has its own)
 */
export function linkifyReplay(html, hrefFor) {
  return html.replace(/#replay\/([\w]+)/g, (_, key) => {
    const parsed = parseReplayKey(key);
    const label = parsed ? `${fmtSentAt(parsed.recordedAt.toISOString())} #${parsed.bid}` : `#${key}`;
    return `<a href="${hrefFor(key)}" class="msg-replay-link">▶ Replay ${label}</a>`;
  });
}
