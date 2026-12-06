/**
 * Status bar of the building placement mode: what is being placed, what the
 * player should do next, and the Cancel button (Esc cancels as well).
 * CSS: `.placement-bar` in css/world.css.
 */

export class PlacementBar {
  /**
   * @param {HTMLElement} root
   * @param {{onCancel:() => void}} handlers
   */
  constructor(root, { onCancel }) {
    this.el = document.createElement('div');
    this.el.className = 'placement-bar';
    this.el.setAttribute('role', 'status');
    this.el.hidden = true;
    this.el.innerHTML = `
      <span class="placement-bar__dot" aria-hidden="true"></span>
      <div class="placement-bar__text">
        <b class="placement-bar__title"></b>
        <span class="placement-bar__status"></span>
      </div>
      <kbd>Esc</kbd>
      <button type="button" class="btn" data-action="cancel">Cancel</button>`;
    root.appendChild(this.el);
    this.el.querySelector('[data-action="cancel"]').addEventListener('click', onCancel);
  }

  /**
   * @param {{title:string, status:string, tone:'invalid'|'valid'}} view
   */
  show({ title, status, tone }) {
    this.el.querySelector('.placement-bar__title').textContent = title;
    this.el.querySelector('.placement-bar__status').textContent = status;
    this.el.dataset.tone = tone;
    this.el.hidden = false;
  }

  hide() {
    this.el.hidden = true;
  }
}
