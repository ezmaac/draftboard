// Automatic "you're still on the clock" email reminders.
// Per draft: remind_secs (0 = off). A reminder goes out each time the partner on the clock has been
// on it for another remind_secs (paused and time-out time don't count), at most MAX_REMINDERS per pick.

const MAX_REMINDERS = 3;
// Shortest allowed interval: 1 minute (the automated tests lower it with REMINDER_MIN_SECS to run quickly).
const MIN_SECS = Number(process.env.REMINDER_MIN_SECS) || 60;
const MAX_SECS = 7 * 24 * 3600;      // longest: 7 days

/** Clean a requested interval: 0 (off) or between 1 minute and 7 days. */
function cleanRemindSecs(v) {
  const n = Math.round(Number(v) || 0);
  if (n <= 0) return 0;
  return Math.max(MIN_SECS, Math.min(MAX_SECS, n));
}

/** Default when a draft is created: on (12 hours) for email drafts, off for live drafts. */
const defaultRemindSecs = mode => (mode === 'async' ? 12 * 3600 : 0);

/**
 * Should a reminder be sent now?
 * draft: { status, remind_secs, reminders_sent, timeout_ends_at }; elapsedMs: time on the clock so far.
 */
function reminderDue(draft, elapsedMs) {
  if (draft.status !== 'live' || !draft.remind_secs || draft.timeout_ends_at) return false;
  const sent = draft.reminders_sent || 0;
  if (sent >= MAX_REMINDERS) return false;
  return elapsedMs >= (sent + 1) * draft.remind_secs * 1000;
}

module.exports = { MAX_REMINDERS, cleanRemindSecs, defaultRemindSecs, reminderDue };
