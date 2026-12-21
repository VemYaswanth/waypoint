// A throwaway Postgres (in memory, loopback only) with the real migrations and the real per-service roles.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createDb } from '../../server/lib/db.mjs';
import { migrate, ROLES } from '../../server/migrate.mjs';
import { createWeb } from '../../server/web.mjs';
import { hashPassword } from '../../server/lib/auth.mjs';

const docker = (...a) => execFileSync('docker', a, { encoding: 'utf8' }).trim();
export async function startDb() {
  const id = docker('run', '-d', '--rm', '--memory', '256m', '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=waypoint', '-p', '127.0.0.1::5432', '--label', 'waypoint.test=1', 'postgres:16-alpine', '-c', 'fsync=off');
  const stop = () => { try { docker('rm', '-f', id); } catch { /* already gone */ } };
  process.on('exit', stop);
  const port = docker('port', id, '5432').split(':').pop();
  const env = { DB_HOST: '127.0.0.1', DB_PORT: port, DB_NAME: 'waypoint', DB_USER: 'postgres', DB_PASSWORD: 'x' };
  let admin;
  for (let i = 0; ; i++) {
    admin = createDb(env);
    try { if (docker('logs', id).includes('init process complete') || i > 3) { await admin.q('select 1'); break; } } catch (e) { if (i > 80) throw e; }
    await admin.end(); await new Promise((r) => setTimeout(r, 250));
  }
  const passwords = Object.fromEntries(ROLES.map((r) => [r, crypto.randomBytes(20).toString('hex')]));
  const dir = new URL('../../db', import.meta.url).pathname;
  await migrate(admin, { dir, passwords }); await migrate(admin, { dir, passwords }); // running it twice changes nothing
  const as = Object.fromEntries(ROLES.map((r) => [r, createDb({ ...env, DB_USER: `waypoint_${r}`, DB_PASSWORD: passwords[r] })]));
  return { admin, ...as, id, async stop() { await Promise.all([admin, ...Object.values(as)].map((d) => d.end())); stop(); } };
}
export async function startWeb(db, extra = {}) {
  const files = fs.mkdtempSync(path.join(os.tmpdir(), 'waypoint-files-'));
  const port = 20000 + Math.floor(Math.random() * 20000), origin = `http://127.0.0.1:${port}`;
  await db.admin.q('insert into app.owner (id, name, password_hash) values (1, $1, $2) on conflict (id) do nothing', ['Test Owner', await hashPassword('correct horse battery')]);
  const server = createWeb(db.web, { PUBLIC_URL: origin, LOCAL_URL: origin, FILES_DIR: files, GOOGLE_CLIENT_ID: 'cid', SECRETS_DIR: '/nonexistent', ...extra });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  let cookie = '';
  const call = async (method, url, body, headers = {}) => {
    const r = await fetch(origin + url, { method, redirect: 'manual', headers: { cookie, origin, 'content-type': 'application/json', ...headers }, body: method === 'GET' ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body || {}) });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const t = await r.text(); let v; try { v = JSON.parse(t); } catch { v = t; }
    return { status: r.status, body: v, headers: r.headers };
  };
  const ok = async (method, url, body) => { const r = await call(method, `/api${url}`, body); if (r.status !== 200) throw new Error(`${method} ${url}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  return { origin, port, call, ok, signIn: () => call('POST', '/api/sign-in', { password: 'correct horse battery' }), dropCookie: () => { cookie = ''; }, close: () => { fs.rmSync(files, { recursive: true, force: true }); return new Promise((r) => { server.closeAllConnections(); server.close(r); }); } };
}

// A pretend Google: accounts, labels, history, messages and sending, with switches for each kind of failure.
export async function fakeGoogle() {
  const g = { messages: new Map(), labels: [{ id: 'L1', name: 'Jobs' }], history: 100, log: [], sent: [], opened: [], mode: 'ok', refresh: 'ok', oldest: 0 };
  g.add = (id, threadId, { from = 'Recruiter <r@orbitlane.com>', to = 'me@example.com', subject = 'Hello', text = 'Hi', labels = ['INBOX'], replyTo = '', mid = `<${id}@mail>` } = {}) => {
    g.history++;
    g.messages.set(id, { id, threadId, labelIds: labels, internalDate: String(Date.now() + g.history), payload: { mimeType: 'text/plain', headers: [['From', from], ['To', to], ['Subject', subject], ['Message-ID', mid], ['Reply-To', replyTo]].map(([name, value]) => ({ name, value })), body: { data: Buffer.from(text).toString('base64url') } } });
    g.log.push({ id: g.history, messagesAdded: [{ message: { id, threadId, labelIds: labels } }] });
  };
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const u = new URL(req.url, 'http://x'), p = u.pathname, send = (c, v) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    if (p === '/token') return g.refresh === 'ok' ? send(200, { access_token: 'at', refresh_token: 'rt', expires_in: 3600, scope: g.scope }) : send(400, { error: 'invalid_grant' });
    if (p === '/revoke') { g.revoked = true; return send(200, {}); }
    if (p === '/profile') return send(200, { emailAddress: 'me@example.com', historyId: String(g.history) });
    if (p === '/labels') return send(200, { labels: g.labels });
    if (p === '/history') { const since = Number(u.searchParams.get('startHistoryId')); return since < g.oldest ? send(404, { error: { message: 'gone' } }) : send(200, { history: g.log.filter((h) => h.id > since), historyId: String(g.history) }); }
    if (p.startsWith('/threads/')) { const id = p.split('/')[2]; g.opened.push(id); const l = [...g.messages.values()].filter((m) => m.threadId === id); return l.length ? send(200, { id, messages: l }) : send(404, { error: {} }); }
    if (p === '/messages/send') {
      const b = JSON.parse(raw), mime = Buffer.from(b.raw, 'base64url').toString(), h = Object.fromEntries(mime.split('\r\n\r\n')[0].split('\r\n').map((l) => l.split(/: (.*)/s)));
      if (g.mode === 'refuse') return send(400, { error: { message: 'Recipient address required' } });
      if (g.mode === 'hang-lost') return req.socket.destroy();
      const id = `s${g.sent.length + 1}`; g.sent.push({ ...b, headers: h, text: Buffer.from(mime.split('\r\n\r\n')[1], 'base64').toString() });
      g.add(id, b.threadId || `t-${id}`, { from: h.From, to: h.To, subject: h.Subject, text: g.sent.at(-1).text, labels: ['SENT'], mid: '<rewritten@google>' });
      return g.mode === 'hang-sent' ? req.socket.destroy() : g.mode === 'error-sent' ? send(503, {}) : send(200, { id, threadId: b.threadId || `t-${id}` });
    }
    if (p === '/messages') { const q = u.searchParams.get('q') || '', l = u.searchParams.get('labelIds'); return send(200, { messages: [...g.messages.values()].filter((m) => (l ? m.labelIds.includes(l) : q.startsWith('in:sent') && m.labelIds.includes('SENT'))).map(({ id, threadId }) => ({ id, threadId })) }); }
    if (p.startsWith('/messages/')) { const m = g.messages.get(p.split('/')[2]); return m ? send(200, m) : send(404, { error: {} }); }
    return send(404, { error: {} });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  g.options = { clientId: 'cid', clientSecret: 'sec', redirectUri: 'x', tokenUrl: `${base}/token`, revokeUrl: `${base}/revoke`, api: base };
  g.scope = 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send';
  g.close = () => { server.closeAllConnections(); return new Promise((r) => server.close(r)); };
  return g;
}
export const drain = async (db, lane, handlers) => {
  for (;;) {
    const t = await db.one(`update app.work_queue set status = 'running' where id = (select id from app.work_queue where lane = $1 and status = 'queued' order by id limit 1) returning *`, [lane]);
    if (!t) return;
    let error = null;
    try { await handlers[t.kind](t.payload, t); } catch (e) { error = e.message; }
    await db.q(`update app.work_queue set status = $2, error = $3, payload = '{}' where id = $1`, [t.id, error ? 'failed' : 'done', error]);
  }
};
