/**
 * Collapsing of HUD cards. A card starts collapsed (CSS shows just its icons and
 * progress bars); a tap on it expands it, the chevron button in its head
 * collapses it again. Cards that are not `anySize` only collapse on phones; on
 * wider screens the attribute has no visual effect and clicks work as usual.
 */

const PHONE = '(max-width: 640px)';

/** @returns {boolean} */
export function isPhone() {
  return window.matchMedia?.(PHONE).matches ?? false;
}

/**
 * @param {HTMLElement} card  `.hud-card`, optionally with a `.hud-card__toggle` button
 * @param {{anySize?:boolean, startCollapsed?:boolean}} [opts]  anySize: also collapse on wide screens
 *   (the tap-to-expand works there too); startCollapsed: initial state (default: collapsed);
 *   onChange(collapsed): called after every state change, also for the initial state
 * @returns {{collapse:() => void, expand:() => void}}
 */
export function makeCollapsible(card, { anySize = false, startCollapsed = true, onChange = null } = {}) {
  const toggle = card.querySelector(':scope > .hud-card__head > .hud-card__toggle, :scope > .hud-card__toggle');
  let collapsed = startCollapsed;

  const apply = () => {
    card.dataset.collapsed = String(collapsed);
    toggle?.setAttribute('aria-expanded', String(!collapsed));
    toggle?.setAttribute('aria-label', collapsed ? 'Expand' : 'Collapse');
    onChange?.(collapsed);
  };

  // Capture phase: the first tap on a collapsed card only expands it — it must
  // not also trigger the button it happened to hit (e.g. open a panel).
  card.addEventListener('click', (e) => {
    if (!collapsed || !(anySize || isPhone())) return;
    e.stopPropagation();
    e.preventDefault();
    collapsed = false;
    apply();
  }, true);
  toggle?.addEventListener('click', () => {
    collapsed = true;
    apply();
  });
  // An expanded card also collapses on a tap on its head (title or the empty space
  // around it); the toggle button is handled above.
  const head = card.querySelector(':scope > .hud-card__head');
  head?.addEventListener('click', (e) => {
    if (collapsed || toggle?.contains(e.target)) return;
    collapsed = true;
    apply();
  });
  apply();
  return {
    collapse() {
      collapsed = true;
      apply();
    },
    expand() {
      collapsed = false;
      apply();
    },
  };
}
