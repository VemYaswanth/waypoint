// Gmail and Google OAuth over plain HTTPS. Only the delivery service imports this.
import crypto from 'node:crypto';
import { htmlToText } from './extract.mjs';

export const READ = 'https://www.googleapis.com/auth/gmail.readonly';
export const SEND = 'https://www.googleapis.com/auth/gmail.send';

export function seal(plain, key) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function unseal(sealed, key) {
  const b = Buffer.from(sealed, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return d.update(b.subarray(28), undefined, 'utf8') + d.final('utf8');
}

// kind: 'auth' the sign-in is no longer valid · 'refused' Google said no and nothing happened · 'unclear' it may have happened
export class MailError extends Error { constructor(message, kind, status) { super(message); this.kind = kind; this.status = status; } }

export function createGoogle({ clientId, clientSecret, redirectUri, tokenUrl = 'https://oauth2.googleapis.com/token', revokeUrl = 'https://oauth2.googleapis.com/revoke', api = 'https://gmail.googleapis.com/gmail/v1/users/me', fetchImpl = fetch, load, store }) {
  let access = null;
  async function token(params) {
    let r, body;
    try {
      r = await fetchImpl(tokenUrl, { method: 'POST', signal: AbortSignal.timeout(20000), headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clientId, client_secret: typeof clientSecret === 'function' ? clientSecret() : clientSecret, ...params }) });
      body = await r.json();
    } catch { throw new MailError('Google’s sign-in service did not answer.', 'refused'); }
    if (!r.ok) throw new MailError(body.error === 'invalid_grant' ? 'The Gmail sign-in has expired or was removed.' : `Google refused the sign-in (${body.error || r.status}).`, ['invalid_grant', 'invalid_client', 'unauthorized_client'].includes(body.error) ? 'auth' : 'refused', r.status);
    return body;
  }
  async function bearer(force = false) {
    if (!force && access && access.until > Date.now() + 60000) return access.value;
    const saved = await load();
    if (!saved?.refresh_token) throw new MailError('Gmail is not connected.', 'auth');
    const t = await token({ grant_type: 'refresh_token', refresh_token: saved.refresh_token });
    access = { value: t.access_token, until: Date.now() + (t.expires_in || 3600) * 1000 };
    return access.value;
  }
  async function call(path, { method = 'GET', body, retry = true } = {}) {
    const auth = await bearer();
    let r;
    try {
      r = await fetchImpl(`${api}${path}`, { method, signal: AbortSignal.timeout(30000), headers: { authorization: `Bearer ${auth}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    } catch { throw new MailError('Gmail did not answer.', method === 'GET' ? 'refused' : 'unclear'); }
    if (r.status === 401 && retry) { await bearer(true); return call(path, { method, body, retry: false }); }
    if (!r.ok) {
      const why = (await r.json().catch(() => ({}))).error?.message || `Gmail answered ${r.status}`;
      throw new MailError(why, r.status === 401 ? 'auth' : r.status >= 500 && method !== 'GET' ? 'unclear' : 'refused', r.status);
    }
    try { return await r.json(); } catch { throw new MailError('Gmail’s answer could not be read.', method === 'GET' ? 'refused' : 'unclear'); }
  }
  return {
    call,
    async exchange(code) {
      const t = await token({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
      const before = await load();
      const refresh = t.refresh_token || before?.refresh_token;
      if (!refresh) throw new MailError('Google did not return a lasting sign-in. Remove Waypoint in your Google account’s connections and connect again.', 'auth');
      await store({ refresh_token: refresh, scopes: String(t.scope || '').split(' ') });
      access = { value: t.access_token, until: Date.now() + (t.expires_in || 3600) * 1000 };
      return { scopes: String(t.scope || '').split(' ') };
    },
    async revoke() {
      const saved = await load();
      access = null;
      if (saved?.refresh_token) await fetchImpl(revokeUrl, { method: 'POST', signal: AbortSignal.timeout(15000), headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: saved.refresh_token }) }).catch(() => {});
    },
  };
}

const header = (m, name) => m.payload?.headers?.find((h) => h.name.toLowerCase() === name)?.value || '';
export const address = (s) => (String(s).match(/<([^<>\s]+@[^<>\s]+)>/)?.[1] || String(s).match(/[^\s<>,;"]+@[^\s<>,;"]+/)?.[0] || '').toLowerCase();
function bodyOf(part, want) {
  if (!part) return '';
  if (part.mimeType === want && part.body?.data && !part.filename) return Buffer.from(part.body.data, 'base64url').toString('utf8');
  for (const p of part.parts || []) { const b = bodyOf(p, want); if (b) return b; }
  return '';
}
export function readMessage(m, me) {
  const plain = bodyOf(m.payload, 'text/plain') || htmlToText(bodyOf(m.payload, 'text/html')) || m.snippet || '';
  // Quoted history is already on file as earlier messages.
  const own = plain.replace(/\r\n?/g, '\n').split(/\n(?:On .{5,200}wrote:|-{2,} ?Original Message|From: .+\nSent: )/)[0].split('\n').filter((l) => !l.startsWith('>')).join('\n').trim();
  const from = header(m, 'from');
  return {
    id: m.id, thread_id: m.threadId, direction: address(from) === me || (m.labelIds || []).includes('SENT') ? 'out' : 'in', sender: from.slice(0, 300), reply_to: header(m, 'reply-to').slice(0, 300), recipient: header(m, 'to').slice(0, 500), subject: header(m, 'subject').slice(0, 500),
    excerpt: (own || plain).replace(/\0/g, '').slice(0, 4000), rfc_message_id: header(m, 'message-id').slice(0, 500), refs: header(m, 'references').slice(0, 4000), sent_at: new Date(Number(m.internalDate) || Date.now()),
  };
}

const word = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : s.match(/.{1,15}/gsu).map((p) => `=?UTF-8?B?${Buffer.from(p).toString('base64')}?=`).join('\r\n '));
export function mime({ from, to, subject, body, messageId, inReplyTo, references }) {
  for (const v of [from, to, subject, messageId, inReplyTo, references]) if (/[\r\n\0]/.test(v || '')) throw new Error('A mail header contains a line break.');
  const head = [`From: ${from}`, `To: ${to}`, `Subject: ${word(subject)}`, `Message-ID: ${messageId}`, inReplyTo && `In-Reply-To: ${inReplyTo}`, references && `References: ${references}`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64'].filter(Boolean);
  return `${head.join('\r\n')}\r\n\r\n${Buffer.from(body.replace(/\n/g, '\r\n')).toString('base64').match(/.{1,76}/g).join('\r\n')}`;
}
export const sameText = (a, b) => { const n = (s) => String(s).replace(/\s+/g, ' ').trim(); return n(a) === n(b); };
