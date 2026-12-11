// Unit tests for the pure rules (no server needed).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseScheduleCsv } = require('../src/schedule');
const { findTeam, TEAMS } = require('../src/teams');
const { cleanPrefs, hasPrefs, suggest } = require('../src/suggest');
const { reminderDue, cleanRemindSecs, defaultRemindSecs, MAX_REMINDERS } = require('../src/reminders');
const { Limiter } = require('../src/ratelimit');
const { buildXlsx, colName, safeSheetNames, excelDate } = require('../src/xlsx');
const { readZip } = require('./helpers');

test('bundled 2026-27 schedule parses to 42 home games with prices', () => {
  const csv = fs.readFileSync(path.join(__dirname, '..', 'schedules', 'TML_2026-2027.csv'), 'utf8');
  const { games, errors } = parseScheduleCsv(csv);
  assert.equal(errors.length, 0);
  assert.equal(games.length, 42);
  assert.deepEqual(games[0], { date: '2026-09-29', time: '19:00', opponent: 'MTL', type: 'regular', price: 404, notes: '' });
});

test('schedule CSV: date formats, away games skipped, preseason type', () => {
  const { games } = parseScheduleCsv('Type,Date,Team,Time,Price\nPre-Season,24-Sep-26,Ottawa Senators,7:00 PM,$150\nRegular Season,2026-10-07,@ Boston Bruins,7:00 PM,$200\nRegular Season,10/09/2026,Montréal,7:30 PM,$404');
  assert.equal(games.length, 2);
  assert.equal(games[0].type, 'preseason');
  assert.equal(games[1].opponent, 'MTL');
  assert.equal(games[1].time, '19:30');
});

test('team lookup ignores accents and case; every team has colours', () => {
  assert.equal(findTeam('Montreal Canadiens').abbr, 'MTL');
  assert.equal(findTeam('montréal').abbr, 'MTL');
  assert.equal(findTeam('Golden Knights').abbr, 'VGK');
  for (const t of TEAMS) assert.ok(t.color && t.accent && t.text, t.abbr);
});

test('preferences: empty means off; junk is cleaned', () => {
  assert.equal(!!hasPrefs(cleanPrefs({})), false);
  const p = cleanPrefs({ days: { 6: 'prefer', 9: 'x' }, opponents: ['MTL', 'XXX', 'MTL', 'BOS'], cost: 'low', repeats: 'avoid', min_gap: 99 });
  assert.deepEqual(p.days, { 6: 'prefer' });
  assert.deepEqual(p.opponents, ['MTL', 'BOS']);
  assert.equal(p.cost, 'any');          // "cheaper" no longer exists
  assert.equal(p.repeats, 'avoid');
  assert.equal(p.min_gap, 14);
});

test('suggestion: favourite opponent on a preferred day wins; avoided dates sink', () => {
  const games = [
    { id: 1, date: '2026-10-06', time: '19:00', opponent: 'NSH', type: 'regular', price: 208, seats: 2, single: 0 },  // Tue
    { id: 2, date: '2026-11-07', time: '19:00', opponent: 'MTL', type: 'regular', price: 404, seats: 2, single: 0 },  // Sat
    { id: 3, date: '2026-12-19', time: '19:00', opponent: 'MTL', type: 'regular', price: 304, seats: 2, single: 0 },  // Sat, avoided
  ];
  const prefs = cleanPrefs({ days: { 6: 'prefer' }, opponents: ['MTL'], avoid_dates: [{ from: '2026-12-15', to: '2027-01-05' }] });
  const ranked = suggest(prefs, { games, picks: [] }, 1, 3);
  assert.equal(ranked[0].game_id, 2);
  assert.equal(ranked.at(-1).game_id, 3);
  assert.ok(ranked[0].reasons.some(r => /#1 opponent/.test(r.text)));
});

test('reminders: due on each interval, max 3, never during a time out or when off', () => {
  const d = { status: 'live', remind_secs: 3600, reminders_sent: 0, timeout_ends_at: null };
  assert.equal(reminderDue(d, 59 * 60000), false);
  assert.equal(reminderDue(d, 60 * 60000), true);
  assert.equal(reminderDue({ ...d, reminders_sent: 1 }, 90 * 60000), false);
  assert.equal(reminderDue({ ...d, reminders_sent: 1 }, 120 * 60000), true);
  assert.equal(reminderDue({ ...d, reminders_sent: MAX_REMINDERS }, 999 * 3600000), false);
  assert.equal(reminderDue({ ...d, timeout_ends_at: Date.now() + 1000 }, 999 * 3600000), false);
  assert.equal(reminderDue({ ...d, remind_secs: 0 }, 999 * 3600000), false);
  assert.equal(cleanRemindSecs(0), 0);
  assert.equal(cleanRemindSecs(999 * 24 * 3600), 7 * 24 * 3600);
  assert.equal(defaultRemindSecs('async'), 12 * 3600);
  assert.equal(defaultRemindSecs('live'), 0);
});

test('rate limiter blocks after the limit and resets', () => {
  const lim = new Limiter({ max: 3, windowMs: 60000 });
  const now = 1_000_000;
  for (let i = 0; i < 3; i++) { assert.equal(lim.blockedFor('k', now), 0); lim.hit('k', now); }
  assert.ok(lim.blockedFor('k', now) > 0);
  assert.equal(lim.blockedFor('k', now + 61000), 0);   // window passed
  lim.hit('k', now); lim.hit('k', now); lim.hit('k', now); lim.reset('k');
  assert.equal(lim.blockedFor('k', now), 0);
});

test('xlsx helpers: column letters, safe unique sheet names, Excel dates', () => {
  assert.deepEqual([0, 25, 26, 27, 701].map(colName), ['A', 'Z', 'AA', 'AB', 'ZZ']);
  assert.deepEqual(safeSheetNames(['2026-27 Season', '2026-27 Season', 'a/b:c*?[x]']), ['2026-27 Season', '2026-27 Season (2)', 'a-b-c---x-']);
  assert.ok(safeSheetNames(['x'.repeat(40)])[0].length <= 31);
  assert.equal(excelDate('1900-03-01'), 61);          // Excel's well-known serial for 1900-03-01
  assert.equal(excelDate('2026-11-07'), 46333);
});

test('xlsx: valid zip with the expected parts, cells escaped', () => {
  const buf = buildXlsx([{ name: 'Data', columns: [{ header: 'Name' }, { header: 'Price' }], rows: [['Tom & Jerry <3', { v: 404, s: 'money' }]] }]);
  const files = readZip(buf);
  for (const part of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']) assert.ok(files[part], part);
  assert.match(files['xl/worksheets/sheet1.xml'], /Tom &amp; Jerry &lt;3/);
  assert.match(files['xl/worksheets/sheet1.xml'], /<c r="B2" s="3"><v>404<\/v>/);
  assert.match(files['xl/workbook.xml'], /<sheet name="Data"/);
});
