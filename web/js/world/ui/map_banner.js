/**
 * Map status banner (F12): persistent warnings such as "no valid path", with an
 * optional Save button for retrying after the player fixed the map.
 */

export class MapBanner {
  /** @param {HTMLElement} root */
  constructor(root) {
    this.el = document.createElement('div');
    this.el.className = 'map-banner';
    this.el.setAttribute('role', 'status');
    this.el.hidden = true;
    this.el.innerHTML = '<span class="map-banner__text"></span><button type="button" class="btn map-banner__save" hidden>💾 Save</button>';
    root.appendChild(this.el);
    this._onSave = null;
    this.el.querySelector('.map-banner__save').addEventListener('click', () => this._onSave?.());
  }

  /**
   * @param {string} text
   * @param {{onSave?:Function, level?:'warn'|'error'}} [opts]  onSave shows the Save button
   */
  show(text, { onSave = null, level = 'warn' } = {}) {
    this.el.querySelector('.map-banner__text').textContent = text;
    this.el.dataset.level = level;
    this._onSave = onSave;
    const btn = this.el.querySelector('.map-banner__save');
    btn.hidden = !onSave;
    btn.disabled = false;
    this.el.hidden = false;
  }

  /** Put the Save button into a busy/disabled state. */
  setSaving(saving) {
    const btn = this.el.querySelector('.map-banner__save');
    btn.disabled = saving;
    btn.textContent = saving ? 'Saving…' : '💾 Save';
  }

  hide() {
    this.el.hidden = true;
    this._onSave = null;
  }

  get visible() {
    return !this.el.hidden;
  }
}
