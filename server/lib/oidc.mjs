// Minimal OpenID Connect client: authorization code + PKCE, ID token checked against the issuer’s keys. No dependencies.
import crypto from 'node:crypto';

const b64u = (buf) => Buffer.from(buf).toString('base64url');

export function createOidc({ issuer, clientId, clientSecret, redirectUri, authMethod = 'client_secret_post', fetchImpl = fetch }) {
  let meta = null, jwks = null, jwksAt = 0;
  const pending = new Map(); // state -> { verifier, nonce, at, next }

  async function discover() {
    if (meta) return meta;
    const r = await fetchImpl(new URL('.well-known/openid-configuration', issuer.endsWith('/') ? issuer : issuer + '/'));
    if (!r.ok) throw new Error(`discovery failed: ${r.status}`);
    meta = await r.json();
    return meta;
  }

  async function keys(force = false) {
    if (jwks && !force && Date.now() - jwksAt < 3600_000) return jwks;
    const r = await fetchImpl((await discover()).jwks_uri);
    jwks = (await r.json()).keys;
    jwksAt = Date.now();
    return jwks;
  }

  async function authorizeUrl(next = '/') {
    const m = await discover();
    const state = b64u(crypto.randomBytes(24)), nonce = b64u(crypto.randomBytes(24)), verifier = b64u(crypto.randomBytes(32));
    for (const [k, v] of pending) if (Date.now() - v.at > 600_000) pending.delete(k);
    pending.set(state, { verifier, nonce, at: Date.now(), next });
    const u = new URL(m.authorization_endpoint);
    u.search = new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope: 'openid email profile',
      state, nonce, code_challenge: b64u(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
    });
    return u.toString();
  }

  async function verifyIdToken(token, nonce) {
    const [h, p, sig] = token.split('.');
    const header = JSON.parse(Buffer.from(h, 'base64url'));
    const claims = JSON.parse(Buffer.from(p, 'base64url'));
    let jwk = (await keys()).find((k) => k.kid === header.kid);
    if (!jwk) jwk = (await keys(true)).find((k) => k.kid === header.kid);
    if (!jwk) throw new Error('unknown signing key');
    const algs = { RS256: ['sha256', {}], ES256: ['sha256', { dsaEncoding: 'ieee-p1363' }], EdDSA: [null, {}] };
    if (!algs[header.alg]) throw new Error(`unsupported alg ${header.alg}`);
    const [hash, opts] = algs[header.alg];
    const ok = crypto.verify(hash, Buffer.from(`${h}.${p}`), { key: crypto.createPublicKey({ key: jwk, format: 'jwk' }), ...opts }, Buffer.from(sig, 'base64url'));
    if (!ok) throw new Error('bad signature');
    const m = await discover();
    if (claims.iss !== m.issuer) throw new Error('wrong issuer');
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(clientId)) throw new Error('wrong audience');
    if (claims.exp * 1000 < Date.now() - 60_000) throw new Error('expired');
    if (claims.nonce !== nonce) throw new Error('nonce mismatch');
    return claims;
  }

  async function callback(params) {
    const p = pending.get(params.get('state') || '');
    if (!p) throw new Error('unknown or expired sign-in, start again');
    pending.delete(params.get('state'));
    if (params.get('error')) throw new Error(params.get('error_description') || params.get('error'));
    const m = await discover();
    const form = { grant_type: 'authorization_code', code: params.get('code') || '', redirect_uri: redirectUri, code_verifier: p.verifier };
    const headers = { 'content-type': 'application/x-www-form-urlencoded' };
    if (authMethod === 'client_secret_post') Object.assign(form, { client_id: clientId, client_secret: clientSecret });
    else headers.authorization = 'Basic ' + Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`).toString('base64');
    const r = await fetchImpl(m.token_endpoint, { method: 'POST', headers, body: new URLSearchParams(form) });
    if (!r.ok) throw new Error(`token exchange failed: ${r.status}`);
    const tok = await r.json();
    const claims = await verifyIdToken(tok.id_token, p.nonce);
    return { claims, next: p.next };
  }

  return { authorizeUrl, callback };
}
