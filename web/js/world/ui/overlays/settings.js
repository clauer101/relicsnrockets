/**
 * Settings panel (ribbon gear button): community link, graphics quality, empire rename, account
 * (password, email, log out), and the devlog and legal pages.
 */

import { rest } from '../../../rest.js';
import { escAttr } from '../../../lib/html.js';
import { renameAllowed } from '../../../lib/empire_rename.js';
import { QUALITY_NAME, storeQuality } from '../../quality.js';

const DISCORD_URL = 'https://discord.gg/RUebKrsJYn';

const QUALITY_CHOICES = [['high', 'High'], ['low', 'Low']];

/**
 * @param {import('../overlay_manager.js').OverlayManager} overlays
 * @param {{onLogout:Function, onRenamed:Function}} opts
 */
export function registerSettingsPanel(overlays, { onLogout, onRenamed }) {
  overlays.register('settings', {
    title: 'Settings',
    mount(body) {
      showMenu();

      async function showMenu() {
        let summary = null;
        try { summary = await rest.getSummary(); } catch { /* rename stays hidden */ }
        body.innerHTML = `
          <section class="setting-section">
            <h3 class="setting-title">Community</h3>
            <a class="btn btn--block" href="${escAttr(DISCORD_URL)}" target="_blank" rel="noopener">Join our Discord</a>
            <p class="muted setting-hint">link updated ;)</p>
          </section>
          <section class="setting-section">
            <h3 class="setting-title">Graphics</h3>
            <div class="segmented" role="group" aria-label="Graphics quality">
              ${QUALITY_CHOICES.map(([value, label]) => `
              <button type="button" class="segmented__btn${value === QUALITY_NAME ? ' is-active' : ''}"
                data-quality="${value}" aria-pressed="${value === QUALITY_NAME}">${label}</button>`).join('')}
            </div>
            <p class="muted setting-hint">High: detailed models, shadows, animated fire. Changing it reloads the game.</p>
          </section>
          ${renameAllowed(summary) ? `
          <section class="setting-section">
            <h3 class="setting-title">Empire</h3>
            <button type="button" class="btn btn--block" data-go="rename">Rename Empire</button>
          </section>` : ''}
          <section class="setting-section">
            <h3 class="setting-title">Account</h3>
            <button type="button" class="btn btn--block" data-go="password">Change Password</button>
            <button type="button" class="btn btn--block" data-go="email">Change Email</button>
            <button type="button" class="btn btn--block btn--danger" data-action="logout">Log out</button>
          </section>
          <section class="setting-section">
            <h3 class="setting-title">Other</h3>
            <a class="btn btn--block" href="/devlog.html" target="_blank" rel="noopener">📜 Devlog</a>
            <a class="btn btn--block" href="/legal.html" target="_blank" rel="noopener">Legal / Impressum</a>
          </section>`;

        body.querySelector('[data-action="logout"]').addEventListener('click', onLogout);
        body.querySelectorAll('[data-quality]').forEach((btn) => btn.addEventListener('click', () => {
          if (btn.dataset.quality === QUALITY_NAME) return;
          storeQuality(btn.dataset.quality);
          // ?quality= would win over the stored choice: drop it for the reload
          const url = new URL(window.location.href);
          url.searchParams.delete('quality');
          window.location.replace(url);
        }));
        body.querySelector('[data-go="rename"]')?.addEventListener('click', () => showRename());
        body.querySelector('[data-go="password"]').addEventListener('click', () => showPassword());
        body.querySelector('[data-go="email"]').addEventListener('click', () => showEmail());
      }

      /** Renders a single form with a back button; `run` returns the server response. */
      function showForm({ title, fields, submitLabel, run }) {
        body.innerHTML = `
          <button type="button" class="btn btn--block" data-action="back">← Back</button>
          <form class="login-form setting-form" autocomplete="off">
            <h3 class="setting-title">${title}</h3>
            ${fields}
            <p class="login-form__error" role="status" hidden></p>
            <button type="submit" class="btn btn--primary">${submitLabel}</button>
          </form>`;
        body.querySelector('[data-action="back"]').addEventListener('click', showMenu);
        const form = body.querySelector('form');
        const msg = body.querySelector('.login-form__error');
        const submit = form.querySelector('button[type="submit"]');
        const show = (text, ok) => {
          msg.textContent = text;
          msg.style.color = ok ? 'var(--success)' : '';
          msg.hidden = false;
        };
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          submit.disabled = true;
          msg.hidden = true;
          try {
            const resp = await run(form);
            if (resp.success) {
              show('✓ Saved', true);
              return;
            }
            show(resp.error || 'Failed', false);
          } catch (err) {
            show(err.message || 'Failed', false);
          } finally {
            submit.disabled = false;
          }
        });
        form.querySelector('input').focus();
      }

      function showRename() {
        showForm({
          title: 'Rename Empire',
          fields: `<label>New name <input name="name" maxlength="40" required /></label>`,
          submitLabel: 'Rename',
          run: async (form) => {
            const name = form.name.value.trim();
            if (name.length < 3) return { success: false, error: 'Name must be at least 3 characters' };
            const resp = await rest.renameEmpire(name);
            if (resp.success) setTimeout(onRenamed, 1200);
            return resp;
          },
        });
      }

      function showPassword() {
        showForm({
          title: 'Change Password',
          fields: `
            <label>Current password <input name="current" type="password" autocomplete="current-password" required /></label>
            <label>New password <input name="next" type="password" autocomplete="new-password" required /></label>
            <label>Repeat new password <input name="next2" type="password" autocomplete="new-password" required /></label>`,
          submitLabel: 'Change Password',
          run: async (form) => {
            if (form.next.value.length < 4) return { success: false, error: 'New password must be at least 4 characters' };
            if (form.next.value !== form.next2.value) return { success: false, error: 'New passwords do not match' };
            return rest.changePassword(form.current.value, form.next.value);
          },
        });
      }

      function showEmail() {
        showForm({
          title: 'Change Email',
          fields: `
            <label>New email address <input name="email" type="email" autocomplete="email" /></label>
            <label>Current password <input name="pwd" type="password" autocomplete="current-password" required /></label>`,
          submitLabel: 'Change Email',
          run: async (form) => rest.changeEmail(form.pwd.value, form.email.value.trim()),
        });
      }
    },
  });
}
