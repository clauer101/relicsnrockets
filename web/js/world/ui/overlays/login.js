/**
 * Login overlay — shown when no valid token is stored.
 *
 * Uses the shared REST auth (`rest.login`), which stores the token under the
 * same key as the classic app, so a login in either app is valid in both.
 * Sign-up and password reset are rendered in place (same overlay body, see
 * signup_form.js and password_forms.js). A reset mail link opens the reset
 * form directly: `#reset-password/<token>`.
 */

import { rest } from '../../../rest.js';
import { renderSignUpForm } from './signup_form.js';
import { renderForgotForm, renderResetForm } from './password_forms.js';

/** Token of a `#reset-password/<token>` link, or ''. */
function resetTokenFromHash() {
  const match = /^#reset-password\/(.+)$/.exec(window.location.hash);
  return match ? match[1] : '';
}

/**
 * @param {import('../overlay_manager.js').OverlayManager} overlays
 */
export function registerLoginOverlay(overlays) {
  overlays.register('login', {
    title: 'Sign in',
    placement: 'center',
    dismissible: false,
    mount(body, _params, ctl) {
      /** @param {{username?:string, notice?:string}} [opts] */
      const showSignIn = ({ username, notice = '' } = {}) => {
        ctl.setTitle('Sign in');
        body.innerHTML = `
          <form class="login-form" autocomplete="on">
            <label>Username <input name="username" autocomplete="username" required /></label>
            <label>Password <input name="password" type="password" autocomplete="current-password" required /></label>
            <p class="login-form__notice" role="status" hidden></p>
            <p class="login-form__error" role="alert" hidden></p>
            <button type="submit" class="btn btn--primary">Sign in</button>
          </form>
          <p class="login-form__links">
            No account? <a href="#" data-action="signup">Sign up</a> ·
            <a href="#" data-action="forgot">Forgot password</a>
          </p>`;
        const form = body.querySelector('form');
        const noticeEl = body.querySelector('.login-form__notice');
        const errorEl = body.querySelector('.login-form__error');
        const submit = form.querySelector('button');
        form.username.value = username || localStorage.getItem('e3_username') || '';
        if (notice) {
          noticeEl.textContent = notice;
          noticeEl.hidden = false;
        }
        (form.username.value ? form.password : form.username).focus();

        body.querySelector('[data-action="signup"]').addEventListener('click', (e) => {
          e.preventDefault();
          showSignUp();
        });
        body.querySelector('[data-action="forgot"]').addEventListener('click', (e) => {
          e.preventDefault();
          showForgot();
        });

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
      };

      const showSignUp = () => {
        ctl.setTitle('Create account');
        renderSignUpForm(body, {
          onBack: () => showSignIn(),
          onCreated: (username) => showSignIn({ username, notice: 'Account created. Sign in to start.' }),
        });
      };

      const showForgot = () => {
        ctl.setTitle('Reset password');
        renderForgotForm(body, { onBack: () => showSignIn() });
      };

      const showReset = (token) => {
        ctl.setTitle('New password');
        renderResetForm(body, token, {
          onBack: () => showSignIn(),
          onDone: () => {
            history.replaceState(null, '', window.location.pathname + window.location.search);
            showSignIn({ notice: 'Password reset. Sign in with your new password.' });
          },
        });
      };

      const token = resetTokenFromHash();
      if (token) showReset(token);
      else showSignIn();
    },
  });
}
