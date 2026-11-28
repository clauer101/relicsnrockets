/**
 * Battle summary overlay (F21) — reuses the classic summary HTML builder.
 */

import { buildBattleSummaryHtml } from '../../../lib/battle_summary_html.js';
import { state as store } from '../../../state.js';

/** @param {import('../overlay_manager.js').OverlayManager} overlays */
export function registerBattleSummaryOverlay(overlays) {
  overlays.register('battle-summary', {
    title: 'Battle',
    placement: 'center',
    // observer: replays show no "Gold Earned" section for the viewer (classic behavior)
    mount(body, { msg, defenderUid, defenderName, observer = false }, ctl) {
      const { titleText, titleColor, bodyHtml } = buildBattleSummaryHtml(msg, store.items?.catalog || {}, {
        myUid: observer ? undefined : store.auth?.uid,
        defenderUid,
        defenderName,
      });
      ctl.setTitle(titleText);
      body.closest('.overlay').querySelector('.overlay__title').style.color = titleColor;
      body.innerHTML = bodyHtml;
    },
  });
}
