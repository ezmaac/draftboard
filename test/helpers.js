// Test helpers: start a real server on a free port with a throwaway database,
// a tiny fake mail server that records messages, and a cookie-keeping API client.
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
    srv.on('error', reject);
  });
}

/** Minimal SMTP server: accepts everything; `messages` holds each raw message. */
async function startMailSink() {
  const messages = [];
  const server = net.createServer(sock => {
    let buf = '', inData = false;
    const say = l => sock.write(l + '\r\n');
    say('220 test-sink');
    sock.on('data', chunk => {
      buf += chunk.toString('utf8');
      for (;;) {
        if (inData) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          messages.push(buf.slice(0, end)); buf = buf.slice(end + 5); inData = false; say('250 queued');
          continue;
        }
        const nl = buf.indexOf('\r\n'); if (nl < 0) return;
        const line = buf.slice(0, nl).toUpperCase(); buf = buf.slice(nl + 2);
        if (line.startsWith('EHLO') || line.startsWith('HELO')) { say('250-test-sink'); say('250 AUTH PLAIN LOGIN'); }
        else if (line.startsWith('AUTH')) say('235 ok');
        else if (line === 'DATA') { say('354 go'); inData = true; }
        else if (line === 'QUIT') { say('221 bye'); sock.end(); return; }
        else say('250 ok');
      }
    });
    sock.on('error', () => {});
  });
  const port = await new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));
  return { port, messages, close: () => server.close() };
}

/** Fake Resend API: records each POST /emails; set `fail` to { status, message } to simulate an error. */
async function startFakeResend() {
  const http = require('node:http');
  const state = { requests: [], fail: null };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      state.requests.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
      res.setHeader('Content-Type', 'application/json');
      if (state.fail) { res.statusCode = state.fail.status; res.end(JSON.stringify({ message: state.fail.message })); return; }
      res.end(JSON.stringify({ id: `email_${state.requests.length}` }));
    });
  });
  const port = await new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));
  return { url: `http://127.0.0.1:${port}`, state, close: () => server.close() };
}

/** Start the app. Returns { url, stop }. */
async function startServer(env = {}) {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leafs-test-'));
  const child = spawn(process.execPath, ['--no-warnings', 'server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), DB_FILE: path.join(dir, 'test.db'), INVITE_CODE: 'test-code', APP_URL: `http://localhost:${port}`, LOGO_URL: '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', d => (log += d)); child.stderr.on('data', d => (log += d));
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${url}/healthz`)).ok) break; } catch { /* not up yet */ }
    if (child.exitCode !== null) throw new Error(`server exited:\n${log}`);
    await sleep(100);
  }
  return {
    url, log: () => log,
    stop: async () => { child.kill(); await sleep(100); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

/** An API client that keeps its own login cookie (one per partner). */
function client(url) {
  let cookie = '';
  async function call(method, p, body) {
    const res = await fetch(url + p, {
      method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.getSetCookie?.() || [];
    for (const c of set) { const v = c.split(';')[0]; if (v.startsWith('sid=')) cookie = v === 'sid=' ? '' : v; }
    const data = await res.json().catch(() => ({}));
    return { status: res.status, ...data, _data: data };
  }
  return {
    cookie: () => cookie,
    get: p => call('GET', p), post: (p, b) => call('POST', p, b || {}), put: (p, b) => call('PUT', p, b || {}), del: p => call('DELETE', p),
    async signup(username, display_name = username, extra = {}) {
      return call('POST', '/api/register', { username, display_name, password: 'secret123', invite_code: 'test-code', email: `${username}@example.com`, ...extra });
    },
  };
}

/** Read a zip (e.g. .xlsx) into { name: text } using its central directory — for checking exports. */
function readZip(buf) {
  const zlib = require('node:zlib');
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10); let p = buf.readUInt32LE(end + 16);
  const out = {};
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), nameLen = buf.readUInt16LE(p + 28);
    const extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32), offset = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    const dataStart = offset + 30 + buf.readUInt16LE(offset + 26) + buf.readUInt16LE(offset + 28);
    const data = buf.slice(dataStart, dataStart + size);
    out[name] = (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8');
    p += 46 + nameLen + extra + comment;
  }
  return out;
}

module.exports = { startServer, startMailSink, startFakeResend, client, sleep, readZip };
