// One vacancy, however many links point at it.
const TRACKING = /^(utm_\w+|gh_src|gh_jid_src|src|source|ref|referer|referrer|trk\w*|trackingid|refid|lever-\w+|fbclid|gclid|mc_\w+|lipi|position|pagenum|from|sid|jobboard)$/i;
export const BOARD_HOSTS = /(^|\.)(linkedin|indeed|glassdoor|ziprecruiter|monster|dice|naukri|stepstone|adzuna|hiring\.cafe|simplyhired|jooble|talent|wellfound|builtin)\.[a-z.]+$|(^|\.)hiring\.cafe$/i;

// Names that lead nowhere on the public web, such as the job-ops.local links job-ops makes up for hand-added jobs.
const PRIVATE = /\.(local|localhost|internal|lan|home|arpa|invalid|test)$|^[\d.]+$|^\[/;

export function canonicalUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (!host.includes('.') || PRIVATE.test(host)) return null;
  const li = /(^|\.)linkedin\.com$/.test(host) && (u.pathname.match(/\/jobs\/view\/(?:.*-)?(\d{6,})/)?.[1] || u.searchParams.get('currentJobId'));
  if (li) return `https://linkedin.com/jobs/view/${li}`;
  if (/(^|\.)indeed\.com$/.test(host) && u.searchParams.get('jk')) return `https://indeed.com/viewjob?jk=${u.searchParams.get('jk')}`;
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  const path = u.pathname.replace(/\/{2,}/g, '/').replace(/\/(apply|application)?\/?$/, '');
  const qs = u.searchParams.toString();
  return `https://${host}${path}${qs ? `?${qs}` : ''}`;
}

// The posting's ID at the applicant system that hosts it, when the link carries one.
export function sourceKey(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  const p = u.pathname, h = u.hostname.toLowerCase();
  let m;
  if (/(^|\.)greenhouse\.io$/.test(h) && (m = p.match(/^\/(?:embed\/)?([\w-]+)\/jobs\/(\d+)/))) return `greenhouse:${m[1].toLowerCase()}:${m[2]}`;
  if (/^jobs\.(eu\.)?lever\.co$/.test(h) && (m = p.match(/^\/([\w.-]+)\/([\da-f-]{36})/i))) return `lever:${m[1].toLowerCase()}:${m[2].toLowerCase()}`;
  if (h === 'jobs.ashbyhq.com' && (m = p.match(/^\/([^/]+)\/([\da-f-]{36})/i))) return `ashby:${decodeURIComponent(m[1]).toLowerCase()}:${m[2].toLowerCase()}`;
  const c = canonicalUrl(raw);
  return (m = c?.match(/^https:\/\/linkedin\.com\/jobs\/view\/(\d+)$/)) ? `linkedin:${m[1]}` : (m = c?.match(/^https:\/\/indeed\.com\/viewjob\?jk=(\w+)$/)) ? `indeed:${m[1]}` : null;
}
export const isBoard = (url) => { try { return BOARD_HOSTS.test(new URL(url).hostname.toLowerCase()); } catch { return false; } };
export const employerKey = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\b(inc|llc|ltd|limited|gmbh|ag|se|corp|corporation|company|co|plc|pvt|private|bv|ab|oy|as|sa|sas|srl|technologies|technology|group|holdings?)\b\.?/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const titleKey = (s) => String(s || '').toLowerCase().replace(/\((m|f|w|d|x|all genders|[mfwdx/|\s]+)\)/g, ' ').replace(/\bsr\.?\b/g, 'senior').replace(/[^\p{L}\p{N}+#]+/gu, ' ').trim();
