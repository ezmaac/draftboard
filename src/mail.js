// Email notifications. Two ways to send, checked in this order:
//
// 1. Resend (recommended on Railway — its Free/Hobby plans block SMTP): an email service used over HTTPS.
//    RESEND_API_KEY  — API key from resend.com (the sending domain, e.g. ticketdraft.ca, must be verified there)
//    MAIL_FROM       — sender on that domain; default "Leafs Ticket Draft <notifications@ticketdraft.ca>"
//    MAIL_REPLY_TO   — where replies go (optional), e.g. TicketTracker.Notification@gmail.com
//
// 2. SMTP (e.g. Gmail, handy when running on your own computer):
//    SMTP_USER + SMTP_PASS (a Gmail *App Password*); host/port default to Gmail. Or a single SMTP_URL.
//
// With neither, emails are printed to the server log instead of being sent.
const RESEND_API_KEY = (process.env.RESEND_API_KEY || '').trim();
const RESEND_API_URL = (process.env.RESEND_API_URL || 'https://api.resend.com').replace(/\/$/, '');  // overridable for tests
const SMTP_URL = process.env.SMTP_URL;
const SMTP_USER = (process.env.SMTP_USER || '').trim();
// Gmail shows app passwords in groups of four ("abcd efgh ijkl mnop"); the spaces aren't part of it.
const SMTP_PASS = (process.env.SMTP_PASS || '').replace(/\s+/g, '');
const SMTP_HOST = process.env.SMTP_HOST || 'smtp.gmail.com';
const SMTP_PORT = Number(process.env.SMTP_PORT) || 465;
// Address used for links in emails. Set APP_URL (e.g. https://ticketdraft.ca). If it's missing, the app uses
// the address logged-in partners reach it at (see learnOrigin); only as a last resort localhost.
const APP_URL_SETTING = (process.env.APP_URL || '').trim().replace(/\/$/, '');
const LOCAL_URL = `http://localhost:${process.env.PORT || 3000}`;
let learnedOrigin = null;
/** Remember the public address partners use (called only for logged-in requests, so it can't be spoofed by outsiders). */
function learnOrigin(origin) {
  if (APP_URL_SETTING || !origin || /^https?:\/\/(localhost|127\.|\[::1\])/i.test(origin)) return;
  learnedOrigin = origin.replace(/\/$/, '');
}
const appUrl = () => APP_URL_SETTING || learnedOrigin || LOCAL_URL;
const appUrlSource = () => (APP_URL_SETTING ? 'setting' : learnedOrigin ? 'learned' : 'default');

const provider = RESEND_API_KEY ? 'resend' : (SMTP_URL || (SMTP_USER && SMTP_PASS)) ? 'smtp' : null;
const FROM = process.env.MAIL_FROM
  || (provider === 'resend' ? 'Leafs Ticket Draft <notifications@ticketdraft.ca>'
    : SMTP_USER ? `Leafs Ticket Draft <${SMTP_USER}>` : 'Leafs Ticket Draft <no-reply@localhost>');
const REPLY_TO = (process.env.MAIL_REPLY_TO || '').trim() || null;

let transport = null;
if (provider === 'smtp') {
  const nodemailer = require('nodemailer');
  transport = SMTP_URL ? nodemailer.createTransport(SMTP_URL)
    : nodemailer.createTransport({ host: SMTP_HOST, port: SMTP_PORT, secure: SMTP_PORT === 465, auth: { user: SMTP_USER, pass: SMTP_PASS } });
}

async function sendViaResend(to, subject, text) {
  const res = await fetch(`${RESEND_API_URL}/emails`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [to], subject, text, ...(REPLY_TO ? { reply_to: REPLY_TO } : {}) }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(`Resend ${res.status}: ${data.message || data.error || res.statusText}`);
  }
}

/** Send an email; never throws. Returns { ok, error? }. */
async function send(to, subject, text, path = '/') {
  if (!to) return { ok: false, error: 'No email address' };
  const body = `${text}\n\n${appUrl()}/#${path}\n\n— Leafs Ticket Draft`;
  if (!provider) { console.log(`[mail:not-configured] to=${to} subject="${subject}"\n${body}\n`); return { ok: false, error: 'Email is not configured on the server' }; }
  try {
    if (provider === 'resend') await sendViaResend(to, subject, body);
    else await transport.sendMail({ from: FROM, to, subject, text: body, ...(REPLY_TO ? { replyTo: REPLY_TO } : {}) });
    return { ok: true };
  } catch (e) { console.error(`[mail:${provider}] failed:`, e.message); return { ok: false, error: e.message }; }
}

const KNOWN = ['RESEND_API_KEY', 'MAIL_FROM', 'MAIL_REPLY_TO', 'SMTP_USER', 'SMTP_PASS', 'SMTP_URL', 'APP_URL'];
/**
 * Which email settings this server can see — names only, never values — to help fix setup problems.
 * `unrecognised` lists look-alike names (e.g. "Resend_Api_Key", or a trailing space) that are ignored.
 */
function detected() {
  const set = Object.fromEntries(KNOWN.map(k => [k, !!String(process.env[k] || '').trim()]));
  const unrecognised = Object.keys(process.env).filter(k => !KNOWN.includes(k) && /resend|smtp|mail_(from|reply)/i.test(k) && !/^(RESEND_API_URL|SMTP_HOST|SMTP_PORT)$/.test(k));
  return { set, unrecognised };
}

/** How mail is sent (no secrets) — shown to commissioners. */
const status = () => ({ enabled: !!provider, provider, from: provider ? FROM : null, reply_to: provider ? REPLY_TO : null, app_url: appUrl(), app_url_source: appUrlSource(), detected: detected() });

module.exports = { send, status, enabled: !!provider, appUrl, learnOrigin };
