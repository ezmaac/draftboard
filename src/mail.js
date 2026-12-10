// Email notifications.
// Easiest (Gmail): set SMTP_USER to the Gmail address and SMTP_PASS to a Gmail *App Password*
// (Google Account → Security → 2-Step Verification → App passwords). Host/port default to Gmail.
// Alternatively set SMTP_URL (e.g. smtps://user%40gmail.com:app-password@smtp.gmail.com).
// Without either, emails are printed to the server log instead of being sent.
const SMTP_URL = process.env.SMTP_URL;
const SMTP_USER = (process.env.SMTP_USER || '').trim();
// Gmail shows app passwords in groups of four ("abcd efgh ijkl mnop"); the spaces aren't part of it.
const SMTP_PASS = (process.env.SMTP_PASS || '').replace(/\s+/g, '');
const SMTP_HOST = process.env.SMTP_HOST || 'smtp.gmail.com';
const SMTP_PORT = Number(process.env.SMTP_PORT) || 465;
const FROM = process.env.MAIL_FROM || (SMTP_USER ? `Leafs Ticket Draft <${SMTP_USER}>` : 'Leafs Ticket Draft <no-reply@localhost>');
const APP_URL = (process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');

let transport = null;
if (SMTP_URL) transport = require('nodemailer').createTransport(SMTP_URL);
else if (SMTP_USER && SMTP_PASS) {
  transport = require('nodemailer').createTransport({
    host: SMTP_HOST, port: SMTP_PORT, secure: SMTP_PORT === 465, auth: { user: SMTP_USER, pass: SMTP_PASS },
  });
}

/** Send an email; never throws. Returns { ok, error? }. */
async function send(to, subject, text, path = '/') {
  if (!to) return { ok: false, error: 'No email address' };
  const body = `${text}\n\n${APP_URL}/#${path}\n\n— Leafs Ticket Draft`;
  if (!transport) { console.log(`[mail:not-configured] to=${to} subject="${subject}"\n${body}\n`); return { ok: false, error: 'Email is not configured on the server' }; }
  try { await transport.sendMail({ from: FROM, to, subject, text: body }); return { ok: true }; }
  catch (e) { console.error('[mail] failed:', e.message); return { ok: false, error: e.message }; }
}

/** Where mail is sent from (no secrets) — shown to commissioners. */
const status = () => ({ enabled: !!transport, from: transport ? FROM : null, app_url: APP_URL });

module.exports = { send, status, enabled: !!transport, APP_URL };
