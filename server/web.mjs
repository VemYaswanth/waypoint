// Serves the portal and its API. Every /api route except sign-in needs the owner's session. This service cannot read
// Gmail credentials and never talks to Google mail, Gemini or Codex: it writes requests down for the other services.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createDb, readSecret } from './lib/db.mjs';
import { createSessions, checkPassword, hashPassword, sha } from './lib/auth.mjs';
import { createOidc } from './lib/oidc.mjs';
import { createApi } from './api.mjs';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json' };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly', SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

export function createWeb(db, env = process.env) {
  const publicUrl = (env.PUBLIC_URL || 'http://127.0.0.1:3190').replace(/\/$/, ''), secure = publicUrl.startsWith('https:');
  const local = env.LOCAL_URL || 'http://127.0.0.1:3190';
  const origins = new Set([publicUrl, local, local.replace('127.0.0.1', 'localhost')]), hosts = new Set([...origins].map((o) => new URL(o).host));
  const root = new URL('..', import.meta.url).pathname, dir = env.SECRETS_DIR || '/run/waypoint';
  // The local address has no https, so it gets a cookie without the Secure flag. The public one always has it.
  const publicSessions = createSessions(db, { secure }), localSessions = createSessions(db, { secure: false });
  const sessionsFor = (req) => (secure && req.headers.host !== new URL(publicUrl).host ? localSessions : publicSessions);
  const subjects = String(env.OIDC_SUBJECTS || '').split(/[\s,]+/).filter(Boolean);
  let oidc = null, oidcSecret = '';
  const getOidc = () => {
    const secret = readSecret(`${dir}/oidc-client-secret`);
    if (!secret || !env.OIDC_ISSUER || !subjects.length) return null;
    if (secret !== oidcSecret) { oidcSecret = secret; oidc = createOidc({ issuer: env.OIDC_ISSUER, clientId: env.OIDC_CLIENT_ID || 'waypoint', clientSecret: secret, redirectUri: `${publicUrl}/auth/callback` }); }
    return oidc;
  };
  const gmailReady = () => Boolean(env.GOOGLE_CLIENT_ID); // the client secret itself is only given to the delivery service
  const api = createApi(db, { filesDir: env.FILES_DIR || '/files', gmailReady });

  const base = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'content-security-policy': CSP, 'x-robots-tag': 'noindex, nofollow', 'cache-control': 'no-store', 'cross-origin-opener-policy': 'same-origin', 'permissions-policy': 'camera=(), microphone=(), geolocation=()', ...(secure ? { 'strict-transport-security': 'max-age=31536000' } : {}) };
  const send = (res, code, body, type, extra = {}) => { res.writeHead(code, { ...base, 'content-type': type, ...extra }); res.end(body); };
  const json = (res, code, v, extra) => send(res, code, JSON.stringify(v), 'application/json', extra);
  const go = (res, to, extra = {}) => { res.writeHead(303, { ...base, location: to, ...extra }); res.end(); };
  const body = async (req, max) => { const parts = []; let n = 0; for await (const c of req) { n += c.length; if (n > max) throw Object.assign(new Error('That is too large.'), { status: 413 }); parts.push(c); } return Buffer.concat(parts); };

  function file(req, res, p) {
    const shared = p.startsWith('/shared/');
    const top = path.join(root, shared ? 'shared' : 'public');
    const full = path.normalize(path.join(top, decodeURIComponent(shared ? p.slice(7) : p)));
    if (!full.startsWith(top + path.sep) || !TYPES[path.extname(full)] || !fs.existsSync(full)) return false;
    const data = fs.readFileSync(full), etag = `"${sha(data).slice(0, 20)}"`;
    const cache = { etag, 'cache-control': p.startsWith('/fonts/') ? 'public, max-age=31536000, immutable' : 'no-cache' };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ...base, ...cache }); res.end(); return true; }
    send(res, 200, req.method === 'HEAD' ? '' : data, TYPES[path.extname(full)], cache);
    return true;
  }

  async function signIn(req, res) {
    const { password } = JSON.parse((await body(req, 4096)).toString() || '{}');
    // Ten wrong tries in fifteen minutes pause sign-in for everyone: there is only one account to guess at.
    const bad = await db.one(`select count(*)::int n from app.sign_in_attempts where not ok and at > now() - interval '15 minutes'`);
    if (bad.n >= 10) return json(res, 429, { error: 'Too many wrong passwords. Wait 15 minutes and try again.' });
    const ok = await checkPassword(password || '', (await db.one('select password_hash from app.owner'))?.password_hash);
    await db.q('insert into app.sign_in_attempts (ok) values ($1)', [ok]);
    await db.q(`delete from app.sign_in_attempts where at < now() - interval '7 days'`);
    if (!ok) return json(res, 401, { error: 'That password is not right.' });
    return json(res, 200, { ok: true }, { 'set-cookie': await sessionsFor(req).open('password') });
  }

  return http.createServer(async (req, res) => {
    try {
      // A name that is not ours means someone else's page is pointing at this address.
      if (!hosts.has(req.headers.host)) return send(res, 421, 'Unknown host', 'text/plain');
      const url = new URL(req.url, `http://${req.headers.host}`), p = url.pathname, m = req.method;
      if (p === '/healthz') { await db.q('select 1'); return json(res, 200, { ok: true }); }
      if (p === '/robots.txt') return send(res, 200, 'User-agent: *\nDisallow: /\n', 'text/plain');
      const write = !['GET', 'HEAD'].includes(m);
      if (write && (!origins.has(req.headers.origin) || new URL(req.headers.origin).host !== req.headers.host)) return json(res, 403, { error: 'This request did not come from Waypoint.' });
      if (write && !/^application\/(json|pdf)\b/.test(req.headers['content-type'] || '')) return json(res, 415, { error: 'Unsupported format.' });

      if (p === '/api/sign-in' && m === 'POST') return await signIn(req, res);
      if (p === '/api/session' && m === 'GET') { const s = await sessionsFor(req).check(req); return json(res, 200, { signed_in: Boolean(s), oidc: Boolean(getOidc()) }); }
      if (p === '/auth/login' && m === 'GET') { const o = getOidc(); return o ? go(res, await o.authorizeUrl('/')) : go(res, '/'); }
      if (p === '/auth/callback' && m === 'GET') {
        const o = getOidc();
        if (!o) return go(res, '/');
        try {
          const { claims } = await o.callback(url.searchParams);
          if (!subjects.includes(claims.sub)) return go(res, '/?sign_in=not_owner');
          return go(res, '/', { 'set-cookie': await publicSessions.open('id') });
        } catch (e) { console.error('sign-in:', e.message); return go(res, '/?sign_in=failed'); }
      }

      const needsOwner = p.startsWith('/api/') || p.startsWith('/connections/gmail/');
      if (needsOwner && !(await sessionsFor(req).check(req))) return p.startsWith('/api/') ? json(res, 401, { error: 'Signed out. Sign in again.' }) : go(res, '/');
      if (p === '/api/sign-out' && m === 'POST') return json(res, 200, { ok: true }, { 'set-cookie': await sessionsFor(req).close(req) });
      if (p === '/api/password' && m === 'PUT') {
        const v = JSON.parse((await body(req, 4096)).toString());
        if (!(await checkPassword(v.current || '', (await db.one('select password_hash from app.owner')).password_hash))) return json(res, 403, { error: 'The current password is not right.' });
        if (String(v.next || '').length < 12) return json(res, 422, { error: 'Use at least 12 characters.' });
        await db.q('update app.owner set password_hash = $1', [await hashPassword(v.next)]);
        await publicSessions.closeAll();
        return json(res, 200, { ok: true }, { 'set-cookie': await sessionsFor(req).open('password') });
      }

      if (p === '/connections/gmail/start' && m === 'GET') {
        if (!gmailReady()) return go(res, '/connections');
        const state = crypto.randomBytes(32).toString('base64url'), scopes = url.searchParams.get('send') === '1' ? `${READ_SCOPE} ${SEND_SCOPE}` : READ_SCOPE;
        await db.q('delete from app.oauth_states where expires_at < now()');
        await db.q(`insert into app.oauth_states (state_hash, scopes, expires_at) values ($1, $2, now() + interval '10 minutes')`, [sha(state), scopes]);
        const to = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        to.search = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: `${publicUrl}/connections/gmail/callback`, response_type: 'code', scope: scopes, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state });
        return go(res, to.href);
      }
      if (p === '/connections/gmail/callback' && m === 'GET') {
        const st = await db.one('delete from app.oauth_states where state_hash = $1 and expires_at > now() returning scopes', [sha(url.searchParams.get('state') || '')]);
        if (!st || !url.searchParams.get('code')) return go(res, '/connections?gmail=cancelled');
        await db.q(`update app.integrations set status = 'connecting', message = 'Finishing the connection' where name = 'gmail'`);
        await db.q(`insert into app.work_queue (lane, kind, payload) values ('delivery', 'mail.connect', $1)`, [JSON.stringify({ code: url.searchParams.get('code') })]);
        return go(res, '/connections?gmail=connecting');
      }

      if (p.startsWith('/api/')) {
        const pdf = /^application\/pdf/.test(req.headers['content-type'] || '');
        const raw = write ? await body(req, pdf ? 8_000_000 : 1_000_000) : null;
        const out = await api(m, p.slice(4), url.searchParams, pdf ? raw : raw?.length ? JSON.parse(raw) : {}, { pdf });
        // Google's own search suggestions, shown as Google supplies them, in a frame that can run nothing.
        if (out?.html !== undefined) return send(res, 200, out.html, 'text/html; charset=utf-8', { 'x-frame-options': 'SAMEORIGIN', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'; sandbox allow-popups allow-popups-to-escape-sandbox" });
        if (out?.file) return send(res, 200, out.file, 'application/pdf', { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(out.filename)}` });
        return json(res, 200, out ?? { ok: true });
      }
      if (write) return json(res, 405, { error: 'Not allowed.' });
      if (p !== '/' && path.extname(p)) return file(req, res, p) || send(res, 404, 'Not found', 'text/plain');
      return file(req, res, '/index.html');
    } catch (e) {
      const known = e.status || (e instanceof SyntaxError ? 400 : e.code === '22P02' ? 404 : null);
      if (!known) console.error(req.method, req.url.split('?')[0], e);
      if (!res.headersSent) json(res, known || 500, { error: e.status ? e.message : known === 404 ? 'Not found.' : known ? 'That request could not be read.' : 'Something went wrong on the server. Nothing was sent.', ...(e.fields || {}) });
      else res.end();
    }
  });
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const db = createDb(), dir = process.env.SECRETS_DIR || '/run/waypoint';
  // First start: the generated owner password becomes the sign-in. Later changes are made in the portal.
  const first = readSecret(`${dir}/owner-password`);
  if (first.length >= 12) await db.q('insert into app.owner (id, password_hash) values (1, $1) on conflict (id) do nothing', [await hashPassword(first)]);
  const server = createWeb(db).listen(Number(process.env.PORT || 3190), () => console.log('waypoint ready'));
  process.on('SIGTERM', () => server.close(() => db.end().then(() => process.exit(0))));
}
