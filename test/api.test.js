// End-to-end API tests against a real server with a throwaway database and a fake mail server.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, startMailSink, startFakeResend, client, sleep, readZip } = require('./helpers');

let srv, sink, mark, roba, robp;
const SCHEDULE = { source: 'bundled', file: 'TML_2026-2027.csv' };

before(async () => {
  sink = await startMailSink();
  srv = await startServer({
    SMTP_USER: 'TicketTracker.Notification@gmail.com', SMTP_PASS: 'abcd efgh ijkl mnop',
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String(sink.port),
    REMINDER_MIN_SECS: '1', REMINDER_CHECK_MS: '200',
  });
  mark = client(srv.url); roba = client(srv.url); robp = client(srv.url);
});
after(async () => { await srv?.stop(); sink?.close(); });

async function newSeasonDraft(by, users, extra = {}) {
  const prev = await by.post('/api/schedule/preview', SCHEDULE);
  const r = await by.post('/api/drafts', { name: 'Test draft', season: '2027-28', kind: 'season', user_ids: users, games: prev.games, ...extra });
  assert.equal(r.status, 200, r.error);
  return r.id;
}
const state = (c, id) => c.get(`/api/drafts/${id}`);
/** The partner on the clock picks the first open game. */
async function pickNext(id, clients) {
  const s = await state(mark, id);
  const taken = {}; s.picks.forEach(p => (taken[p.game_id] = (taken[p.game_id] || 0) + 1));
  const g = s.games.find(x => (taken[x.id] || 0) < (x.single ? x.seats : 1));
  return clients[s.on_clock.user_id].post(`/api/drafts/${id}/pick`, { game_id: g.id });
}

describe('accounts', () => {
  it('needs the invite code; first account is commissioner', async () => {
    assert.equal((await mark.signup('mark', 'Mark', { invite_code: 'wrong' })).status, 403);
    const a = await mark.signup('mark', 'Mark'); assert.equal(a.user.is_admin, true);
    const b = await roba.signup('roba', 'Rob A'); assert.equal(b.user.is_admin, false);
    await robp.signup('robp', 'Rob P');
  });

  it('blocks repeated wrong passwords for that username without locking out others', async () => {
    const x = client(srv.url); await x.signup('victim');
    const y = client(srv.url);
    for (let i = 0; i < 8; i++) assert.equal((await y.post('/api/login', { username: 'victim', password: 'nope' })).status, 401);
    const blocked = await y.post('/api/login', { username: 'victim', password: 'secret123' });
    assert.equal(blocked.status, 429);
    assert.match(blocked.error, /Too many attempts/);
    // other usernames from the same place still work
    assert.equal((await client(srv.url).post('/api/login', { username: 'mark', password: 'secret123' })).status, 200);
  });

  it('limits password-reset requests', async () => {
    const z = client(srv.url);
    for (let i = 0; i < 5; i++) assert.equal((await z.post('/api/password/forgot', { login: 'nobody' })).status, 200);
    assert.equal((await z.post('/api/password/forgot', { login: 'nobody' })).status, 429);
  });

  it('keeps at least one commissioner; a backup commissioner has full powers', async () => {
    assert.match((await mark.put('/api/users/1', { is_admin: false })).error, /at least one/);
    assert.equal((await mark.put('/api/users/3', { is_admin: true })).status, 200);
    assert.equal((await mark.put('/api/users/1', { is_admin: false })).status, 200);
    assert.match((await robp.put('/api/users/3', { is_admin: false })).error, /at least one/);
    assert.equal((await robp.put('/api/users/1', { is_admin: true })).status, 200);
    assert.equal((await mark.put('/api/users/3', { is_admin: false })).status, 200);
  });

  it('commissioner test email is delivered from the notification address', async () => {
    const before = sink.messages.length;
    const r = await mark.post('/api/mail/test');
    assert.equal(r.ok, true, r.error);
    assert.match(sink.messages[before], /From: Leafs Ticket Draft <TicketTracker\.Notification@gmail\.com>/);
  });
});

describe('season draft', () => {
  let id; const C = () => ({ 1: mark, 2: roba, 3: robp });

  it('splits 42 games 14 each in snake order', async () => {
    id = await newSeasonDraft(mark, [1, 2, 3]);
    const s = await state(mark, id);
    assert.equal(s.draft.total_picks, 42);
    assert.equal(s.draft.timeout_secs, 180);
    await mark.post(`/api/drafts/${id}/start`);
    const order = [];
    for (let i = 0; i < 6; i++) { order.push((await state(mark, id)).on_clock.user_id); assert.equal((await pickNext(id, C())).status, 200); }
    assert.deepEqual(order, [1, 2, 3, 3, 2, 1]);
  });

  it('only the partner on the clock may pick; a taken game cannot be taken again', async () => {
    const s = await state(mark, id);
    const other = s.on_clock.user_id === 2 ? robp : roba;
    assert.equal((await other.post(`/api/drafts/${id}/pick`, { game_id: s.games.at(-1).id })).status, 403);
    const takenId = s.picks[0].game_id;
    assert.equal((await C()[s.on_clock.user_id].post(`/api/drafts/${id}/pick`, { game_id: takenId })).status, 409);
  });

  it('a pick made while paused restarts the clock', async () => {
    await mark.post(`/api/drafts/${id}/pause`);
    assert.ok((await state(mark, id)).draft.paused_at);
    await pickNext(id, C());
    assert.equal((await state(mark, id)).draft.paused_at, null);
  });

  it('time out: blocks picks, only caller or commissioner ends it, clock resumes', async () => {
    const t = await robp.post(`/api/drafts/${id}/timeout`, { action: 'start' });
    assert.equal(t.draft.timeout.by_name, 'Rob P');
    assert.ok(t.draft.paused_at);
    assert.equal((await pickNext(id, C())).status, 409);
    assert.equal((await roba.post(`/api/drafts/${id}/timeout`, { action: 'end' })).status, 403);
    assert.equal((await robp.post(`/api/drafts/${id}/timeout`, { action: 'end' })).draft.timeout, null);
    assert.equal((await state(mark, id)).draft.paused_at, null);
    assert.equal((await pickNext(id, C())).status, 200);
  });

  it('commissioner undo puts the last picker back on the clock', async () => {
    const before = (await state(mark, id)).picks.length;
    const r = await mark.post(`/api/drafts/${id}/undo`);
    assert.equal(r.picks.length, before - 1);
  });

  it('suggestions are private and need preferences', async () => {
    assert.equal((await roba.get(`/api/drafts/${id}/suggestion`)).enabled, false);
    await mark.put('/api/me/prefs', { prefs: { opponents: ['MTL', 'EDM'], days: { 6: 'prefer' } } });
    const sug = await mark.get(`/api/drafts/${id}/suggestion`);
    assert.equal(sug.enabled, true);
    assert.ok(sug.top.length > 0);
    const users = JSON.stringify(await roba.get('/api/users'));
    assert.ok(!users.includes('EDM'), 'preferences must not leak to other partners');
  });

  it('finishes, then trades swap owners and expire competing offers', async () => {
    let s = await state(mark, id);
    while (s.draft.status !== 'complete') { await pickNext(id, C()); s = await state(mark, id); }
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(new Date());
    const up = p => s.games.find(g => g.id === p.game_id).date >= today;
    const m1 = s.picks.find(p => p.owner_id === 1 && up(p)), a1 = s.picks.find(p => p.owner_id === 2 && up(p));
    const t1 = await mark.post('/api/trades', { draft_id: id, to_user: 2, give: [m1.id], get: [a1.id] });
    const t2 = await robp.post('/api/trades', { draft_id: id, to_user: 2, give: [s.picks.find(p => p.owner_id === 3 && up(p)).id], get: [a1.id] });
    assert.equal((await roba.post(`/api/trades/${t1.id}/accept`)).ok, true);
    s = await state(mark, id);
    assert.equal(s.picks.find(p => p.id === m1.id).owner_id, 2);
    assert.equal(s.picks.find(p => p.id === a1.id).owner_id, 1);
    const all = await mark.get('/api/trades');
    assert.equal(all._data.find(t => t.id === t2.id).status, 'expired');
  });
});

describe('playoff drafts', () => {
  it('rounds 1-3 as pairs; the Final by single seat; a round only once per season', async () => {
    const p1 = await mark.post('/api/drafts', { name: 'PO 1-3', season: '2026-27', kind: 'playoff', user_ids: [1, 2, 3],
      rounds: [{ round: 1, home_ice: true }, { round: 2, home_ice: false }, { round: 3, home_ice: true }] });
    const s1 = await state(mark, p1.id);
    assert.equal(s1.games.length, 11);
    assert.equal(s1.draft.total_picks, 11);
    assert.deepEqual(s1.games.filter(g => g.round === 2).map(g => g.game_no), [3, 4, 6]);
    const p2 = await mark.post('/api/drafts', { name: 'Final', season: '2026-27', kind: 'playoff', playoff_order: 'reuse', user_ids: [1, 2, 3], rounds: [{ round: 4, home_ice: true }] });
    const s2 = await state(mark, p2.id);
    assert.equal(s2.draft.total_picks, 8);
    assert.deepEqual(s2.order.map(o => o.user_id), s1.order.map(o => o.user_id));
    assert.match((await mark.post('/api/drafts', { name: 'x', season: '2026-27', kind: 'playoff', user_ids: [1, 2, 3], rounds: [{ round: 1, home_ice: true }] })).error, /already/);
    await mark.post(`/api/drafts/${p2.id}/start`);
    const g = s2.games[0].id;
    await mark.post(`/api/drafts/${p2.id}/pick`, { game_id: g });   // commissioner picks for the first two partners
    await mark.post(`/api/drafts/${p2.id}/pick`, { game_id: g });
    assert.equal((await mark.post(`/api/drafts/${p2.id}/pick`, { game_id: g })).status, 409);   // only two seats
  });
});

describe('automatic reminders', () => {
  it('emails the partner on the clock each interval, at most 3 times per pick, and can be turned off', async () => {
    const id = await newSeasonDraft(mark, [2, 3], { remind_secs: 1 });
    assert.equal((await state(mark, id)).draft.remind_secs, 1);
    const count = () => sink.messages.filter(m => /Subject: .*Reminder/.test(m) || /Reminder:/.test(m)).length;
    const before = count();
    await mark.post(`/api/drafts/${id}/start`);
    await sleep(5000);
    const sent = count() - before;
    assert.equal(sent, 3, `expected 3 reminders, got ${sent}`);
    assert.ok(sink.messages.at(-1).includes('roba@example.com'));
    await mark.put(`/api/drafts/${id}/settings`, { remind_secs: 0 });
    await roba.post(`/api/drafts/${id}/pick`, { game_id: (await state(mark, id)).games[0].id });
    const afterOff = count(); await sleep(1500);
    assert.equal(count(), afterOff, 'no reminders once turned off');
  });

  it('defaults: on (12 hours) for email drafts, off for live drafts', async () => {
    const live = await newSeasonDraft(mark, [1, 2]);
    const email = await newSeasonDraft(mark, [1, 2], { mode: 'async' });
    assert.equal((await state(mark, live)).draft.remind_secs, 0);
    assert.equal((await state(mark, email)).draft.remind_secs, 12 * 3600);
  });
});

describe('history', () => {
  it('imports all bundled seasons; totals match the Ticket Tracker', async () => {
    const r = await mark.post('/api/history/bundled', { seasons: (await mark.get('/api/history/bundled')).seasons.map(s => s.season), aliases: { Q: 1, Abela: 2, Pope: 3 } });
    const ok = r.results.filter(x => x.id);
    assert.equal(ok.length, 23);
    assert.equal(ok.reduce((a, x) => a + x.picks, 0), 974);
    const sum = (await mark.get('/api/history/summary'))._data.filter(x => x.season === '2026-27' && x.kind === 'season' && x.source === 'import');
    const v = Object.fromEntries(sum.map(x => [x.user_id, x.value]));
    assert.deepEqual([v[1], v[2], v[3]], [3732, 3708, 3940]);
  });
});

describe('Excel export', () => {
  const download = async (c, q) => {
    const r = await fetch(`${srv.url}/api/export.xlsx?${q}`, { headers: { Cookie: c.cookie() } });
    return { status: r.status, type: r.headers.get('content-type'), name: r.headers.get('content-disposition'), buf: Buffer.from(await r.arrayBuffer()) };
  };

  it('needs a login', async () => {
    assert.equal((await fetch(`${srv.url}/api/export.xlsx?drafts=all`)).status, 401);
  });

  it('any partner can export all completed drafts: summary, all picks and a sheet per draft', async () => {
    const r = await download(roba, 'drafts=all');
    assert.equal(r.status, 200);
    assert.match(r.type, /spreadsheetml/);
    assert.match(r.name, /Leafs-Ticket-Draft-all-drafts\.xlsx/);
    const files = readZip(r.buf);
    const sheets = [...files['xl/workbook.xml'].matchAll(/<sheet name="([^"]+)"/g)].map(m => m[1]);
    const complete = (await mark.get('/api/drafts'))._data.filter(d => d.status === 'complete');
    assert.equal(sheets[0], 'Summary'); assert.equal(sheets[1], 'All picks');
    assert.equal(sheets.length, 2 + complete.length);
    const allPicks = files['xl/worksheets/sheet2.xml'];
    const totalGames = (await Promise.all(complete.map(d => mark.get(`/api/drafts/${d.id}`)))).reduce((a, s) => a + s.picks.length + s.games.filter(g => !s.picks.some(p => p.game_id === g.id)).length, 0);
    assert.equal((allPicks.match(/<row /g) || []).length, 1 + totalGames);   // header + one row per pick / undrafted game
    assert.match(files['xl/worksheets/sheet1.xml'], />3732</);             // 2026-27 imported value for Q (Mark)
  });

  it('exports just the chosen drafts, optionally without per-draft sheets; unfinished drafts are never included', async () => {
    const drafts = (await mark.get('/api/drafts'))._data;
    const done = drafts.find(d => d.status === 'complete'), live = drafts.find(d => d.status !== 'complete');
    const r = await download(mark, `drafts=${done.id},${live.id}&sheets=0`);
    const sheets = [...readZip(r.buf)['xl/workbook.xml'].matchAll(/<sheet name="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(sheets, ['Summary', 'All picks']);
    assert.equal((await download(mark, `drafts=${live.id}`)).status, 400);
  });
});

describe('links in emails', () => {
  let app, box, boss;
  before(async () => {
    box = await startMailSink();
    app = await startServer({ APP_URL: '', SMTP_USER: 'x@gmail.com', SMTP_PASS: 'y', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(box.port) });
    boss = client(app.url); await boss.signup('boss', 'Boss');
  });
  after(async () => { await app?.stop(); box?.close(); });
  const visit = (headers) => fetch(`${app.url}/api/me`, { headers });

  it('without APP_URL, uses the address logged-in partners visit — never one from a logged-out request', async () => {
    assert.equal((await boss.get('/api/mail/status')).app_url_source, 'default');
    await visit({ 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'evil.example' });          // not logged in: ignored
    assert.match((await boss.get('/api/mail/status')).app_url, /localhost/);
    await visit({ Cookie: boss.cookie(), 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'ticketdraft.ca' });
    const st = await boss.get('/api/mail/status');
    assert.equal(st.app_url, 'https://ticketdraft.ca');
    assert.equal(st.app_url_source, 'learned');
    await boss.post('/api/mail/test');
    assert.match(box.messages.at(-1), /https:\/\/ticketdraft\.ca\/#\//);
  });

  it('APP_URL, when set, always wins', async () => {
    assert.equal((await mark.get('/api/mail/status')).app_url_source, 'setting');
  });
});

describe('email via Resend', () => {
  let rs, app, admin;
  before(async () => {
    rs = await startFakeResend();
    app = await startServer({ RESEND_API_KEY: 're_test_123', RESEND_API_URL: rs.url, MAIL_REPLY_TO: 'TicketTracker.Notification@gmail.com',
      SMTP_USER: 'ignored@gmail.com', SMTP_PASS: 'ignored',   // Resend takes priority over SMTP
      'Resend_Api_Key ': 'typo' });                               // a look-alike name should be flagged
    admin = client(app.url); await admin.signup('boss', 'Boss');
  });
  after(async () => { await app?.stop(); rs?.close(); });

  it('reports Resend as the provider with the ticketdraft.ca sender and Gmail reply-to', async () => {
    const st = await admin.get('/api/mail/status');
    assert.equal(st.provider, 'resend');
    assert.equal(st.from, 'Leafs Ticket Draft <notifications@ticketdraft.ca>');
    assert.equal(st.reply_to, 'TicketTracker.Notification@gmail.com');
  });

  it('lists which email settings it can see (names only, never values)', async () => {
    const st = await admin.get('/api/mail/status');
    assert.equal(st.detected.set.RESEND_API_KEY, true);
    assert.equal(st.detected.set.SMTP_URL, false);
    assert.deepEqual(st.detected.unrecognised, ['Resend_Api_Key ']);
    assert.ok(!JSON.stringify(st).includes('re_test_123'), 'the key itself must never be returned');
  });

  it('sends the test email through the Resend API', async () => {
    const r = await admin.post('/api/mail/test');
    assert.equal(r.ok, true, r.error);
    const req = rs.state.requests.at(-1);
    assert.equal(req.method, 'POST'); assert.equal(req.url, '/emails');
    assert.equal(req.auth, 'Bearer re_test_123');
    assert.deepEqual(req.body.to, ['boss@example.com']);
    assert.equal(req.body.from, 'Leafs Ticket Draft <notifications@ticketdraft.ca>');
    assert.equal(req.body.reply_to, 'TicketTracker.Notification@gmail.com');
    assert.match(req.body.text, /Email notifications are working/);
  });

  it("shows Resend's error message when sending fails", async () => {
    rs.state.fail = { status: 403, message: 'The ticketdraft.ca domain is not verified.' };
    const r = await admin.post('/api/mail/test');
    rs.state.fail = null;
    assert.equal(r.ok, false);
    assert.match(r.error, /Resend 403: The ticketdraft\.ca domain is not verified/);
  });
});
