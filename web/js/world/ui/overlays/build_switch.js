/**
 * Switch at the top of the build containers: Buildings | Towers. The tile build
 * menu (Towers tab) and the Buildings dock panel share it, so both look the same.
 */

export const BUILD_TABS = [
  { id: 'buildings', label: 'Buildings' },
  { id: 'towers', label: 'Towers' },
];

/** @param {'buildings'|'towers'} active */
export function buildSwitchHtml(active) {
  return `<div class="segmented" role="tablist" aria-label="Build">
    ${BUILD_TABS.map((t) => `<button type="button" role="tab" class="segmented__btn${t.id === active ? ' is-active' : ''}"
      data-build-tab="${t.id}" aria-selected="${t.id === active}">${t.label}</button>`).join('')}
  </div>`;
}

/** Mark the tab `id` as active inside `root`. */
export function setBuildTab(root, id) {
  root.querySelectorAll('[data-build-tab]').forEach((btn) => {
    const on = btn.dataset.buildTab === id;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-selected', String(on));
  });
}

/** Make the switch in `root` work: marks the tab, then calls `onSelect(id)`. */
export function wireBuildSwitch(root, onSelect) {
  root.querySelectorAll('[data-build-tab]').forEach((btn) => btn.addEventListener('click', () => {
    setBuildTab(root, btn.dataset.buildTab);
    onSelect(btn.dataset.buildTab);
  }));
}
