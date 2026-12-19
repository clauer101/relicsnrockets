/**
 * Keeps the own map current while the page stays open: the same empire can be
 * edited on another device. Every summary carries `map_rev`; when it differs
 * from the one last adopted, the map is fetched again.
 */

import { rest } from '../rest.js';
import { eventBus } from '../events.js';

/**
 * @param {object} d
 * @param {Awaited<ReturnType<typeof import('./world_app.js').startWorld>>} d.app
 * @param {{map_rev?:string}} d.summary  the summary fetched before the map was loaded
 */
export function startMapSync({ app, summary }) {
  const { state, fog, editor, placement, banner } = app;
  let adopted = summary.map_rev;
  let running = false;
  // Local edits win: try again with the next summary
  const editing = () => editor.busy || placement.active;

  eventBus.on('state:summary', async ({ map_rev: rev }) => {
    if (running || rev === adopted || editing()) return;
    running = true;
    try {
      const map = await rest.loadMap();
      if (editing()) return;
      state.setFromServer(map);
      banner.hide(); // it was about the replaced local map
      adopted = rev;
      await fog.refresh();
    } catch (err) {
      console.warn('[world] map sync failed:', err.message);
    } finally {
      running = false;
    }
  });
}
