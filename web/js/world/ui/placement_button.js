/** The gold button floating over the map: Move, Place here, Buy tile. */

import { escAttr, escHtml } from '../../lib/html.js';

/**
 * @param {string} action  value of `data-action`
 * @param {string} label   plain text
 * @param {{disabled?:boolean}} [opts]
 */
export function placementButtonHtml(action, label, { disabled = false } = {}) {
  return `<button type="button" class="placement-btn" data-action="${escAttr(action)}"${disabled ? ' disabled' : ''}>${escHtml(label)}</button>`;
}
