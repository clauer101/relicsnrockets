/**
 * Password reset forms for the 3D app, rendered inside the login overlay body.
 *
 * Port of the classic forgot-password dialog (views/login.js) and the reset
 * page (views/reset_password.js). The reset mail links to `/#reset-password/<token>`,
 * which this app handles through login.js.
 */

import { rest } from '../../../rest.js';

/**
 * Request a reset mail.
 * @param {HTMLElement} body
 * @param {{onBack:() => void}} handlers
 */
export function renderForgotForm(body, { onBack }) {
  body.innerHTML = `
    <form class="login-form" autocomplete="on">
      <p class="login-form__hint">Enter your username or email address and we'll send a reset link to the email on your account.</p>
      <label>Username or email <input name="identifier" autocomplete="username" required /></label>
      <p class="login-form__notice" role="status" hidden></p>
      <p class="login-form__error" role="alert" hidden></p>
      <button type="submit" class="btn btn--primary">Send reset link</button>
    </form>
    <p class="login-form__links">
      <a href="#" data-action="back">← Back to sign in</a>
    </p>`;

  const form = body.querySelector('form');
  const noticeEl = body.querySelector('.login-form__notice');
  const errorEl = body.querySelector('.login-form__error');
  const submit = form.querySelector('button');
  form.identifier.focus();

  body.querySelector('[data-action="back"]').addEventListener('click', (e) => {
    e.preventDefault();
    onBack();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const identifier = form.identifier.value.trim();
    errorEl.hidden = true;
    if (!identifier) {
      errorEl.textContent = 'Please enter your username or email address';
      errorEl.hidden = false;
      return;
    }
    submit.disabled = true;
    try {
      await rest.forgotPassword(identifier);
      noticeEl.textContent = 'If that account has an email on file, a reset link has been sent.';
      noticeEl.hidden = false;
      return;
    } catch (err) {
      errorEl.textContent = err.message || 'Request failed';
      errorEl.hidden = false;
    }
    submit.disabled = false;
  });
}

/**
 * Set a new password from the mail link.
 * @param {HTMLElement} body
 * @param {string} token
 * @param {{onBack:() => void, onDone:() => void}} handlers
 */
export function renderResetForm(body, token, { onBack, onDone }) {
  body.innerHTML = `
    <form class="login-form" autocomplete="off">
      <label>New password <input name="password" type="password" autocomplete="new-password" /></label>
      <label>Repeat new password <input name="password2" type="password" autocomplete="new-password" /></label>
      <p class="login-form__error" role="alert" hidden></p>
      <button type="submit" class="btn btn--primary">Set new password</button>
    </form>
    <p class="login-form__links">
      <a href="#" data-action="back">← Back to sign in</a>
    </p>`;

  const form = body.querySelector('form');
  const errorEl = body.querySelector('.login-form__error');
  const submit = form.querySelector('button');
  form.password.focus();

  body.querySelector('[data-action="back"]').addEventListener('click', (e) => {
    e.preventDefault();
    onBack();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = form.password.value;
    errorEl.hidden = true;
    let problem = null;
    if (password.length < 4) problem = 'New password must be at least 4 characters';
    else if (password !== form.password2.value) problem = 'New passwords do not match';
    if (problem) {
      errorEl.textContent = problem;
      errorEl.hidden = false;
      return;
    }

    submit.disabled = true;
    try {
      const resp = await rest.resetPassword(token, password);
      if (resp.success) {
        onDone();
        return;
      }
      errorEl.textContent = resp.error || resp.reason || 'Reset failed';
    } catch (err) {
      errorEl.textContent = err.message || 'Reset failed';
    }
    errorEl.hidden = false;
    submit.disabled = false;
  });
}
