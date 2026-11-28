/**
 * Login overlay — shown when no valid token is stored.
 *
 * Uses the shared REST auth (`rest.login`), which stores the token under the
 * same key as the classic app, so a login in either app is valid in both.
 * Signup and password reset still live in the classic app.
 */

import { rest } from '../../../rest.js';

/**
 * @param {import('../overlay_manager.js').OverlayManager} overlays
 * @param {{classicUrl:(hash:string) => string}} opts
 */
export function registerLoginOverlay(overlays, { classicUrl }) {
  overlays.register('login', {
    title: 'Sign in',
    placement: 'center',
    dismissible: false,
    mount(body, _params, ctl) {
      body.innerHTML = `
        <form class="login-form" autocomplete="on">
          <label>Username <input name="username" autocomplete="username" required /></label>
          <label>Password <input name="password" type="password" autocomplete="current-password" required /></label>
          <p class="login-form__error" role="alert" hidden></p>
          <button type="submit" class="btn btn--primary">Sign in</button>
        </form>
        <p class="login-form__links">
          No account? <a href="${classicUrl('#signup')}">Sign up</a> ·
          <a href="${classicUrl('#login')}">Forgot password</a>
        </p>`;
      const form = body.querySelector('form');
      const errorEl = body.querySelector('.login-form__error');
      const submit = form.querySelector('button');
      form.username.value = localStorage.getItem('e3_username') || '';
      (form.username.value ? form.password : form.username).focus();

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        submit.disabled = true;
        errorEl.hidden = true;
        try {
          const resp = await rest.login(form.username.value.trim(), form.password.value);
          if (resp.success) {
            ctl.close();
            return;
          }
          errorEl.textContent = resp.reason || 'Login failed';
        } catch (err) {
          errorEl.textContent = err.message || 'Login failed';
        }
        errorEl.hidden = false;
        submit.disabled = false;
      });
    },
  });
}
