/**
 * Phone-only collapsing of HUD cards. A card starts collapsed (CSS shows just
 * its icon and progress bar); a tap on it expands it, the chevron button in its
 * head collapses it again. On wider screens the attribute has no visual effect
 * and the clicks inside the card work as usual.
 */

const PHONE = '(max-width: 640px)';

/** @returns {boolean} */
export function isPhone() {
  return window.matchMedia?.(PHONE).matches ?? false;
}

/**
 * @param {HTMLElement} card  `.hud-card`, optionally with a `.hud-card__toggle` button
 * @returns {{collapse:() => void}}
 */
export function makeCollapsible(card) {
  const toggle = card.querySelector('.hud-card__toggle');
  let collapsed = true;

  const apply = () => {
    card.dataset.collapsed = String(collapsed);
    toggle?.setAttribute('aria-expanded', String(!collapsed));
    toggle?.setAttribute('aria-label', collapsed ? 'Expand' : 'Collapse');
  };

  // Capture phase: the first tap on a collapsed card only expands it — it must
  // not also trigger the button it happened to hit (e.g. open a panel).
  card.addEventListener('click', (e) => {
    if (!collapsed || !isPhone()) return;
    e.stopPropagation();
    e.preventDefault();
    collapsed = false;
    apply();
  }, true);
  toggle?.addEventListener('click', () => {
    collapsed = true;
    apply();
  });
  apply();
  return {
    collapse() {
      collapsed = true;
      apply();
    },
  };
}
