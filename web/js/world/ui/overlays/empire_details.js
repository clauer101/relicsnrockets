/**
 * Empire details overlay (centered, opened from a 🏰 button in the Rankings panel).
 *
 * Port of the classic Empire Details page (views/empire.js): identity and points,
 * send spy, alliance actions with confirmation, alliance bonus and the last spy
 * report. All values come from the server. The alliance culture cost is shown as
 * a percentage only; the amounts are not derived in the frontend.
 */

import { rest } from '../../../rest.js';
import { state } from '../../../state.js';
import { escHtml } from '../../../lib/html.js';
import { fmtEffort, fmtEffectRow, fmtAllianceStatus, fmtSecs } from '../../../lib/format.js';
import { buildSpyReportBodyHtml } from '../../../lib/spy_report_overlay.js';
import { LOADING_HTML, msgHtml } from './dock_panel.js';

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];

/** @param {import('../overlay_manager.js').OverlayManager} overlays */
export function registerEmpireDetailsOverlay(overlays) {
  overlays.register('empire-details', {
    title: 'Empire',
    placement: 'center',
    mount(body, { uid }, ctl) {
      let alive = true;
      /** Status line under the actions (spy, alliance errors). */
      let status = { text: '', error: false };
      /** Last loaded data: the empire and the known empires (for alliance checks). */
      let current = null;

      const allianceCostPct = () => Math.round((state.summary?.alliance_culture_cost ?? 0) * 100);

      /** Fetch everything the page shows, then render. */
      async function load() {
        body.innerHTML = LOADING_HTML;
        try {
          const { empires = [] } = await rest.getEmpires();
          if (!alive) return;
          const empire = empires.find((e) => e.uid === uid);
          if (!empire) {
            body.innerHTML = msgHtml('Empire not found.');
            return;
          }
          // Spy reports and military data are optional for the page; failures leave their sections empty.
          await Promise.allSettled([
            rest.getSpyReports().then((r) => state.setSpyReports(r.reports || [])),
            rest.getMilitary(),
          ]);
          if (!alive) return;
          ctl.setTitle(empire.name);
          render(empire, empires);
        } catch (err) {
          if (alive) body.innerHTML = msgHtml(err.message || 'Could not load the empire.');
        }
      }

      function render(empire, empires) {
        const armyEnabled = (state.summary?.effects?.enable_army ?? 0) > 0;
        const canSpy = !empire.is_self && armyEnabled;
        const activeSpies = (state.military?.attacks_outgoing || []).filter((a) => a.is_spy);
        const spyBusy = activeSpies.length > 0;
        const travel = state.summary?.travel_time_seconds;
        const spyLabel = spyBusy
          ? `🕵 Dispatched · ETA ${escHtml(fmtSecs(activeSpies[0].eta_seconds))}`
          : `🕵 Send spy${travel ? ` · ✈ ${escHtml(fmtSecs(Math.round(travel / 2)))}` : ''}`;
        const spyBtn = canSpy
          ? `<button type="button" class="btn btn--danger" data-action="spy" ${spyBusy ? 'disabled' : ''}>${spyLabel}</button>`
          : '';

        const diplomacyEnabled = !empire.is_self && state.summary?.alliances_enabled !== false;
        const diplomacyBtn = diplomacyEnabled
          ? `<button type="button" class="btn" data-action="diplomacy">${escHtml(fmtAllianceStatus(empire.alliance_status).label)}</button>`
          : '';

        const pct = allianceCostPct();
        const allianceInfo = !empire.is_self && empire.alliance_status === 'pending_sent' && pct > 0
          ? `<p class="ed-note">Once the alliance forms, ${pct}% of each empire's culture will be transferred to the other.</p>`
          : '';

        const bonus = empire.alliance_status === 'allied' ? (empire.ally_ruler_bonus || {}) : {};
        const bonusRulerName = empire.ally_ruler_name || '';
        const bonusHtml = Object.keys(bonus).length
          ? `<section class="ed-section">
              <h3 class="ed-title">🤝 Alliance bonus from ${escHtml(bonusRulerName ? `${bonusRulerName} (${empire.name})` : `${empire.name}'s ruler`)}</h3>
              ${Object.entries(bonus).map(([k, v]) => `<div class="ed-row">${fmtEffectRow(k, v)}</div>`).join('')}
            </section>`
          : '';

        const report = state.spyReports?.get(empire.uid);
        const reportHtml = `<section class="ed-section">
            <h3 class="ed-title">Last spy report</h3>
            ${report ? buildSpyReportBodyHtml(report) : '<p class="muted">No spy report available yet.</p>'}
          </section>`;

        body.innerHTML = `
          <div class="ed">
            <div class="ed-head">
              <span class="rk-dot${empire.online ? ' rk-dot--on' : ''}" title="${empire.online ? 'Online' : 'Offline'}"></span>
              <div>
                <div class="ed-name${empire.is_self ? ' ed-name--self' : ''}">${escHtml(empire.name)} <span class="ed-era">${ROMAN[(empire.era || 1) - 1] || ''}</span>${empire.is_self ? ' ★' : ''}</div>
                <div class="ed-points">${fmtEffort(empire.resources?.culture ?? empire.culture ?? 0)} ✦ points</div>
              </div>
            </div>
            <div class="ed-actions">${spyBtn}${diplomacyBtn}</div>
            ${allianceInfo}
            <p class="ed-status${status.error ? ' text-danger' : ''}" role="status">${escHtml(status.text)}</p>
            ${bonusHtml}
            ${reportHtml}
          </div>`;
        current = { empire, empires };
      }

      /** Show a confirmation step in place of the page; `actions` are buttons with a run function. */
      function confirm({ title, text, actions }) {
        body.innerHTML = `
          <div class="ed">
            <h3 class="ed-title">${escHtml(title)}</h3>
            <p class="ed-note">${text}</p>
            <div class="ed-actions">
              <button type="button" class="btn" data-action="back">Back</button>
              ${actions.map((a, i) => `<button type="button" class="btn ${a.className || 'btn--primary'}" data-index="${i}">${escHtml(a.label)}</button>`).join('')}
            </div>
          </div>`;
        body.querySelector('[data-action="back"]').addEventListener('click', () => show());
        body.querySelectorAll('[data-index]').forEach((b) => b.addEventListener('click', () => {
          actions[Number(b.dataset.index)].run();
        }));
      }

      /** Run an alliance call, then reload the page with the server state. */
      async function allianceAction(call, fallback) {
        status = { text: '', error: false };
        try {
          const resp = await call();
          if (!resp.success) status = { text: resp.error || fallback, error: true };
        } catch (err) {
          status = { text: err.message || fallback, error: true };
        }
        await load();
      }

      function diplomacy(empire, empires) {
        const pct = allianceCostPct();
        const name = escHtml(empire.name);
        const uid = empire.uid;
        const currentAlly = empires.find((e) => e.alliance_status === 'allied');

        if (empire.alliance_status === 'pending_received' && currentAlly) {
          confirm({
            title: 'Already allied',
            text: `You are already allied with <strong>${escHtml(currentAlly.name)}</strong>. Break that alliance before you accept a new one from ${name}.`,
            actions: [{ label: 'Decline request', className: 'btn--danger', run: () => allianceAction(() => rest.declineAlliance(uid), 'Could not decline request.') }],
          });
          return;
        }
        const toggle = () => allianceAction(() => rest.toggleAlliance(uid), 'Could not update alliance.');
        const kind = empire.alliance_status;
        if (kind === 'allied') {
          confirm({
            title: 'Break alliance?',
            text: `Breaking this alliance costs you ${pct}% of your current culture. That culture is destroyed; it is not sent to ${name}.`,
            actions: [{ label: 'Break alliance', className: 'btn--danger', run: toggle }],
          });
        } else if (kind === 'pending_received') {
          confirm({
            title: 'Form alliance?',
            text: `Accepting costs you ${pct}% of your current culture, and ${name} pays you ${pct}% of theirs in return.`,
            actions: [{ label: 'Form alliance', run: toggle }],
          });
        } else if (kind === 'pending_sent') {
          confirm({
            title: 'Cancel request?',
            text: `This withdraws your pending alliance request to ${name}. No culture is charged.`,
            actions: [{ label: 'Withdraw request', className: 'btn--danger', run: toggle }],
          });
        } else {
          confirm({
            title: 'Request alliance?',
            text: `This sends an alliance request to ${name}. No culture is charged now. Once ${name} accepts, you each pay ${pct}% of your own culture to the other.`,
            actions: [{ label: 'Send request', run: toggle }],
          });
        }
      }

      /** Render the page again from the last loaded data (no refetch). */
      function show() {
        if (current) render(current.empire, current.empires);
      }

      body.addEventListener('click', async (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn || btn.disabled) return;
        if (btn.dataset.action === 'spy') {
          status = { text: 'Dispatching spy…', error: false };
          btn.disabled = true;
          try {
            const resp = await rest.spyAttack(uid);
            status = resp.success ? { text: '', error: false } : { text: resp.error || 'Error', error: true };
          } catch (err) {
            status = { text: err.message || 'Error', error: true };
          }
          await load();
        } else if (btn.dataset.action === 'diplomacy') {
          diplomacy(current.empire, current.empires);
        }
      });

      load();
      return () => {
        alive = false;
      };
    },
  });
}
