/**
 * Small critter pictures (assets/sprites/critter_icons/<iid>.webp, made by
 * scripts/render-critter-icons.mjs) for the army panel and the workshop.
 */

import { escAttr } from './html.js';

/** URL of the icon of a critter iid, '' when there is no iid. */
export function critterIconUrl(iid) {
  return iid ? `/assets/sprites/critter_icons/${String(iid).toLowerCase()}.webp` : '';
}

/** `<img>` markup of a picture; one that fails to load hides itself (see hideBrokenIcons). */
export function iconImgHtml(src) {
  return src ? `<img class="critter-icon" src="${escAttr(src)}" alt="" loading="lazy">` : '';
}

/** Hide the `.critter-icon` images under `root` whose file is missing. */
export function hideBrokenIcons(root) {
  root.querySelectorAll('img.critter-icon').forEach((img) => {
    const hide = () => { img.style.display = 'none'; };
    img.addEventListener('error', hide, { once: true });
    if (img.complete && img.naturalWidth === 0) hide();
  });
}
