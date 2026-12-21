// Fetches public pages named by listings and search results. Those links are untrusted, so this refuses anything
// that is not plain https on the public internet, including names that resolve to private addresses.
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';

const blocked = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) blocked.addSubnet(a, n, 'ipv4');
export function isPublicAddress(ip) {
  if (net.isIPv4(ip)) return !blocked.check(ip, 'ipv4');
  if (!net.isIPv6(ip)) return false;
  return /^[23][\da-f]{3}:/i.test(ip) && !/^2002:|^2001:0?:|^2001:db8:/i.test(ip); // global unicast, without tunnels that embed IPv4
}
const lookup = (host, opts, cb) => dns.lookup(host, { ...opts, all: true }, (err, list) => {
  if (err) return cb(err);
  const ok = list.filter((a) => isPublicAddress(a.address));
  if (!ok.length || ok.length !== list.length) return cb(Object.assign(new Error('address is not public'), { code: 'EBLOCKED' }));
  return opts.all ? cb(null, ok) : cb(null, ok[0].address, ok[0].family);
});

const once = (url, { timeout, maxBytes, accept }) => new Promise((resolve, reject) => {
  const req = https.request(url, {
    lookup, method: 'GET', timeout, signal: AbortSignal.timeout(timeout),
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; job-listing-check/1.0)', accept, 'accept-language': 'en', 'accept-encoding': 'gzip, br' },
  }, (res) => {
    const chunks = [];
    let size = 0;
    const enc = res.headers['content-encoding'];
    const body = enc === 'gzip' ? res.pipe(zlib.createGunzip()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : res;
    body.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) { req.destroy(); reject(Object.assign(new Error('page is too large'), { code: 'ETOOBIG' })); } else chunks.push(c);
    });
    body.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    body.on('error', reject);
    res.on('error', reject);
  });
  req.on('timeout', () => req.destroy(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })));
  req.on('error', reject);
  req.end();
});

export async function safeFetch(raw, { timeout = 15000, maxBytes = 4_000_000, accept = 'text/html,application/xhtml+xml,application/json;q=0.9' } = {}) {
  let url = new URL(raw);
  for (let hop = 0; hop < 6; hop++) {
    if (url.protocol === 'http:') url = new URL(url.href.replace(/^http:/, 'https:'));
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) throw Object.assign(new Error('link is not a public https page'), { code: 'EBLOCKED' });
    const literal = url.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(literal) && !isPublicAddress(literal)) throw Object.assign(new Error('address is not public'), { code: 'EBLOCKED' });
    const r = await once(url, { timeout, maxBytes, accept });
    if (r.status >= 300 && r.status < 400 && r.headers.location) { url = new URL(r.headers.location, url); continue; }
    return { ...r, url: url.href };
  }
  throw new Error('too many redirects');
}
