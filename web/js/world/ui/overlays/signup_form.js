/**
 * Signup form for the 3D app — rendered inside the login overlay body.
 *
 * Same fields, validation messages and REST call as the classic signup view
 * (views/signup.js), so both apps create identical accounts.
 */

import { rest } from '../../../rest.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Returns an error message for invalid input, or null when the input is valid. */
function validate({ empire, username, email, password, password2 }) {
  if (!empire) return 'Empire name is required';
  if (!username) return 'Username is required';
  if (email && !EMAIL_RE.test(email)) return 'Invalid email format';
  if (!password) return 'Password is required';
  if (password.length < 4) return 'Password must be at least 4 characters';
  if (password !== password2) return 'Passwords do not match';
  return null;
}

/**
 * @param {HTMLElement} body
 * @param {{onBack:() => void, onCreated:(username:string) => void}} handlers
 */
export function renderSignUpForm(body, { onBack, onCreated }) {
  body.innerHTML = `
    <form class="login-form" autocomplete="off">
      <label>Empire name <input name="empire" maxlength="30" placeholder="Name your empire" /></label>
      <label>Username <input name="username" maxlength="20" autocomplete="username" placeholder="Choose a username" /></label>
      <label>Email <span class="login-form__optional">(optional)</span>
        <input name="email" type="email" autocomplete="email" placeholder="you@example.com" /></label>
      <p class="login-form__hint">Used for account recovery only. We will never send you any emails.</p>
      <label>Password <input name="password" type="password" autocomplete="new-password" placeholder="Choose a password" /></label>
      <label>Confirm password <input name="password2" type="password" autocomplete="new-password" placeholder="Repeat password" /></label>
      <p class="login-form__error" role="alert" hidden></p>
      <button type="submit" class="btn btn--primary">Create account</button>
    </form>
    <p class="login-form__links">
      <a href="#" data-action="back">← Back to sign in</a>
    </p>
    <p class="login-form__legal">
      By registering, your name and (optional) e-mail address will be processed to
      manage your account (Art.&nbsp;6(1)(b) GDPR).
      <a href="/dsgvo.html" target="_blank" rel="noopener">More info</a>
    </p>`;

  const form = body.querySelector('form');
  const errorEl = body.querySelector('.login-form__error');
  const submit = form.querySelector('button');
  form.empire.focus();

  body.querySelector('[data-action="back"]').addEventListener('click', (e) => {
    e.preventDefault();
    onBack();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fields = {
      empire: form.elements.empire.value.trim(),
      username: form.elements.username.value.trim(),
      email: form.elements.email.value.trim(),
      password: form.elements.password.value,
      password2: form.elements.password2.value,
    };
    const problem = validate(fields);
    errorEl.hidden = true;
    if (problem) {
      errorEl.textContent = problem;
      errorEl.hidden = false;
      return;
    }

    submit.disabled = true;
    try {
      const resp = await rest.signup(fields.username, fields.password, fields.email, fields.empire);
      if (resp.success) {
        onCreated(fields.username);
        return;
      }
      errorEl.textContent = resp.reason || 'Signup failed';
    } catch (err) {
      errorEl.textContent = err.message || 'Signup failed';
    }
    errorEl.hidden = false;
    submit.disabled = false;
  });
}
