/**
 * Legal view — Impressum (§ 5 DDG) + Privacy Notice (GDPR/DSGVO).
 */

import { pageTitle } from '../lib/page_title.js';

let container;

function init(el) {
  container = el;
}

function enter() {
  pageTitle.set('Legal');
  container.innerHTML = `
    <div style="max-width:620px;margin:32px auto;padding:0 16px 48px;">

      <h2 style="margin-bottom:24px;">Legal</h2>

      <!-- ── Impressum ── -->
      <h3 style="font-size:1rem;margin-bottom:12px;color:var(--text-dim);text-transform:uppercase;letter-spacing:.05em;font-size:11px;">Impressum (§ 5 DDG)</h3>
      <p style="margin:0 0 6px;">Christoph Lauer</p>
      <p style="margin:0 0 6px;">Oberringstraße 27a<br>85051 Ingolstadt<br>Deutschland</p>
      <p style="margin:0 0 6px;">E-Mail: <a href="mailto:lauer.christoph@gmail.com" style="color:var(--accent);">lauer.christoph@gmail.com</a></p>
      <p style="margin:0 0 24px;font-size:0.88em;color:var(--text-dim);">Verantwortlich für den Inhalt nach § 55 Abs. 2 RStV: Christoph Lauer, Anschrift wie oben.</p>

      <hr style="border:none;border-top:1px solid rgba(255,255,255,0.08);margin:24px 0;">

      <!-- ── Privacy / DSGVO ── -->
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;">
        <h3 style="margin:0;font-size:11px;color:var(--text-dim);text-transform:uppercase;letter-spacing:.05em;">Privacy Notice (GDPR / DSGVO)</h3>
        <div style="display:flex;gap:6px;">
          <button id="legal-lang-en" style="padding:2px 10px;font-size:12px;cursor:pointer;border:1px solid var(--accent,#4fc3f7);background:var(--accent,#4fc3f7);color:#000;border-radius:4px;">EN</button>
          <button id="legal-lang-de" style="padding:2px 10px;font-size:12px;cursor:pointer;border:1px solid var(--accent,#4fc3f7);background:transparent;color:var(--accent,#4fc3f7);border-radius:4px;">DE</button>
        </div>
      </div>

      <div id="legal-en">
        <p>There are no cookies, no tracking and no advertising. The person responsible for processing is named in the Impressum above.</p>

        <h4 style="margin:18px 0 6px;">What we process</h4>
        <ul style="padding-left:20px;line-height:1.8;">
        <li><strong>Account:</strong> username, encrypted password, empire name and e-mail address (optional)</li>
        <li><strong>Game data:</strong> your progress, messages to other players and spy reports</li>
        <li><strong>Logins:</strong> IP address and time of each login</li>
        <li><strong>Bot detection:</strong> browser type, request timing and reaction times</li>
        <li><strong>Server logs:</strong> IP address, time and requested page</li>
        <li><strong>Push notifications</strong> (only if you turn them on): the subscription address issued by your browser</li>
        </ul>

        <h4 style="margin:18px 0 6px;">Purpose and legal basis</h4>
        <p>Account, game data and notifications are needed to provide the game (<strong>Art. 6(1)(b) GDPR</strong>). Login data, bot detection and server logs serve security and fair play, such as finding multiple accounts and bots. This is our legitimate interest (<strong>Art. 6(1)(f) GDPR</strong>), and you may object to it.</p>

        <h4 style="margin:18px 0 6px;">Recipients</h4>
        <p>Password reset e-mails are sent through Resend (USA), which receives your e-mail address for this. This transfer is safeguarded by EU Standard Contractual Clauses. Push notifications are delivered through your browser vendor's push service.</p>

        <h4 style="margin:18px 0 6px;">Storage on your device</h4>
        <p>Your browser's local and session storage keeps your login and display settings, and caches game graphics. This is technically necessary for the game.</p>

        <h4 style="margin:18px 0 6px;">Retention</h4>
        <p>Server log files are deleted after 14 days. All other personal data is kept as long as your account exists and removed when the account is deleted.</p>

        <h4 style="margin:18px 0 6px;">Your rights</h4>
        <p>Under the GDPR you have the right of <strong>access</strong>, <strong>rectification</strong>, <strong>erasure</strong>, <strong>restriction of processing</strong>, <strong>data portability</strong> and <strong>objection</strong>, and you may complain to a data protection supervisory authority. Contact: <a href="mailto:lauer.christoph@gmail.com" style="color:var(--accent);">lauer.christoph@gmail.com</a></p>
      </div>

      <div id="legal-de" style="display:none;">
        <p>Es gibt keine Cookies, kein Tracking und keine Werbung. Verantwortlich für die Verarbeitung ist die im Impressum genannte Person.</p>

        <h4 style="margin:18px 0 6px;">Welche Daten wir verarbeiten</h4>
        <ul style="padding-left:20px;line-height:1.8;">
        <li><strong>Konto:</strong> Benutzername, verschlüsseltes Passwort, Name des Reichs und E-Mail-Adresse (freiwillig)</li>
        <li><strong>Spieldaten:</strong> dein Spielstand, Nachrichten an andere Spieler und Spionageberichte</li>
        <li><strong>Anmeldungen:</strong> IP-Adresse und Zeitpunkt jeder Anmeldung</li>
        <li><strong>Bot-Erkennung:</strong> Browsertyp, zeitliche Abfolge der Anfragen und Reaktionszeiten</li>
        <li><strong>Server-Logs:</strong> IP-Adresse, Zeitpunkt und aufgerufene Seite</li>
        <li><strong>Push-Benachrichtigungen</strong> (nur wenn du sie einschaltest): die von deinem Browser vergebene Abonnement-Adresse</li>
        </ul>

        <h4 style="margin:18px 0 6px;">Zweck und Rechtsgrundlage</h4>
        <p>Konto, Spieldaten und Benachrichtigungen sind nötig, um das Spiel bereitzustellen (<strong>Art. 6 Abs. 1 lit. b DSGVO</strong>). Anmeldedaten, Bot-Erkennung und Server-Logs dienen der Sicherheit und dem fairen Spiel, etwa um Mehrfach-Accounts und Bots zu finden. Das ist unser berechtigtes Interesse (<strong>Art. 6 Abs. 1 lit. f DSGVO</strong>), dem du widersprechen kannst.</p>

        <h4 style="margin:18px 0 6px;">Empfänger</h4>
        <p>E-Mails zum Zurücksetzen des Passworts werden über Resend (USA) verschickt; dafür erhält Resend deine E-Mail-Adresse. Die Übermittlung ist durch EU-Standardvertragsklauseln abgesichert. Push-Benachrichtigungen werden über den Push-Dienst deines Browser-Herstellers zugestellt.</p>

        <h4 style="margin:18px 0 6px;">Speicherung auf deinem Gerät</h4>
        <p>Im lokalen Speicher und Sitzungsspeicher deines Browsers liegen deine Anmeldung und Anzeigeeinstellungen; außerdem werden Spielgrafiken zwischengespeichert. Das ist für das Spiel technisch notwendig.</p>

        <h4 style="margin:18px 0 6px;">Speicherdauer</h4>
        <p>Server-Logdateien werden nach 14 Tagen gelöscht. Alle anderen personenbezogenen Daten werden gespeichert, solange dein Konto besteht, und mit dem Löschen des Kontos entfernt.</p>

        <h4 style="margin:18px 0 6px;">Deine Rechte</h4>
        <p>Du hast nach der DSGVO das Recht auf <strong>Auskunft</strong>, <strong>Berichtigung</strong>, <strong>Löschung</strong>, <strong>Einschränkung der Verarbeitung</strong> <strong>Datenübertragbarkeit</strong> und <strong>Widerspruch</strong> und kannst dich bei einer Datenschutz-Aufsichtsbehörde beschweren. Kontakt: <a href="mailto:lauer.christoph@gmail.com" style="color:var(--accent);">lauer.christoph@gmail.com</a></p>
      </div>

    </div>
  `;

  container.querySelector('#legal-lang-en').addEventListener('click', () => _setLang('en'));
  container.querySelector('#legal-lang-de').addEventListener('click', () => _setLang('de'));
}

function _setLang(lang) {
  container.querySelector('#legal-en').style.display = lang === 'en' ? '' : 'none';
  container.querySelector('#legal-de').style.display = lang === 'de' ? '' : 'none';
  container.querySelector('#legal-lang-en').style.background = lang === 'en' ? 'var(--accent,#4fc3f7)' : 'transparent';
  container.querySelector('#legal-lang-en').style.color = lang === 'en' ? '#000' : 'var(--accent,#4fc3f7)';
  container.querySelector('#legal-lang-de').style.background = lang === 'de' ? 'var(--accent,#4fc3f7)' : 'transparent';
  container.querySelector('#legal-lang-de').style.color = lang === 'de' ? '#000' : 'var(--accent,#4fc3f7)';
}

function leave() {}

export default { id: 'legal', title: 'Legal', init, enter, leave };
