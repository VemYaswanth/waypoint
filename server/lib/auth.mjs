// One owner. Signs in with a password, or with vyaswanth.me ID when that is set up. Separate from Google and Codex.
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const OPTS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await scrypt(pw.normalize('NFKC'), salt, 32, OPTS)).toString('base64')}`;
}
export async function checkPassword(pw, stored) {
  const [, salt, want] = String(stored || '').split('$');
  if (!want) return false;
  const got = await scrypt(String(pw).normalize('NFKC'), Buffer.from(salt, 'base64'), 32, OPTS);
  return crypto.timingSafeEqual(got, Buffer.from(want, 'base64'));
}
export const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const DAYS = 14;

export function createSessions(db, { secure }) {
  const name = secure ? '__Host-waypoint' : 'waypoint';
  const cookie = (v, age) => `${name}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
  const read = (req) => String(req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) || '';
  return {
    async open(method) {
      const token = crypto.randomBytes(32).toString('base64url');
      await db.q('delete from app.sessions where expires_at < now()');
      await db.q(`insert into app.sessions (token_hash, method, expires_at) values ($1, $2, now() + interval '${DAYS} days')`, [sha(token), method]);
      return cookie(token, DAYS * 86400);
    },
    async check(req) { const t = read(req); return t ? db.one('select method from app.sessions where token_hash = $1 and expires_at > now()', [sha(t)]) : null; },
    async close(req) { await db.q('delete from app.sessions where token_hash = $1', [sha(read(req))]); return cookie('', 0); },
    closeAll: () => db.q('delete from app.sessions'),
  };
}
