// Opens one posting and reports what its own page says: still open or not, title, employer, dates, text.
import { safeFetch } from './safe-fetch.mjs';
import { htmlToText, decode, looksClosed } from './extract.mjs';
import { sourceKey } from './canonical.mjs';

const day = (v) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(+d) && +d > 0 ? d.toISOString().slice(0, 10) : null; };
const nice = (slug) => slug.replace(/[-_.]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const json = async (url, get) => {
  const r = await get(url, { accept: 'application/json' });
  if (r.status === 404 || r.status === 410) return { gone: true };
  if (r.status !== 200) throw new Error(`site answered ${r.status}`);
  return JSON.parse(r.body);
};

export const fromGreenhouse = (j, board) => ({
  title: j.title, employer: j.company_name || nice(board), location: j.location?.name || '', posted_on: day(j.first_published || j.updated_at),
  description: htmlToText(decode(j.content || '')), apply_url: j.absolute_url, key: `greenhouse:${board}:${j.id}`,
});
export const fromLever = (j, board) => ({
  title: j.text, employer: nice(board), location: [j.categories?.location, j.workplaceType && j.workplaceType !== 'unspecified' ? j.workplaceType : ''].filter(Boolean).join(' · '), posted_on: day(j.createdAt),
  description: [j.descriptionPlain || htmlToText(j.description || ''), ...(j.lists || []).map((l) => `${l.text}\n${htmlToText(l.content)}`), j.additionalPlain || ''].join('\n\n').trim(),
  apply_url: j.hostedUrl, key: `lever:${board}:${j.id}`,
  salary: j.salaryRange ? `${j.salaryRange.currency || ''} ${j.salaryRange.min?.toLocaleString('en')} to ${j.salaryRange.max?.toLocaleString('en')}`.trim() : '',
});
export const fromAshby = (j, board) => ({
  title: j.title, employer: nice(board), location: [j.location, j.isRemote ? 'Remote' : ''].filter(Boolean).join(' · '), posted_on: day(j.publishedAt),
  description: j.descriptionPlain || htmlToText(j.descriptionHtml || ''), apply_url: j.jobUrl, key: `ashby:${board}:${j.id}`, salary: j.compensation?.compensationTierSummary || '',
});

// schema.org JobPosting, which most career sites embed for search engines.
export function jobPosting(html) {
  for (const m of html.matchAll(/<script[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try { data = JSON.parse(m[1].trim()); } catch { continue; }
    const all = [data].flat().flatMap((d) => d?.['@graph'] || d);
    const j = all.find((d) => [d?.['@type']].flat().includes('JobPosting'));
    if (!j) continue;
    const place = [j.jobLocation].flat().filter(Boolean).map((l) => {
      const a = l.address || {};
      return typeof a === 'string' ? a : [a.addressLocality, a.addressRegion, a.addressCountry?.name || a.addressCountry].filter(Boolean).join(', ');
    }).filter(Boolean).slice(0, 3).join(' / ');
    const pay = j.baseSalary?.value;
    return {
      title: decode(j.title || ''), employer: decode(typeof j.hiringOrganization === 'string' ? j.hiringOrganization : j.hiringOrganization?.name || ''),
      location: [place, /TELECOMMUTE/i.test(String(j.jobLocationType)) ? 'Remote' : ''].filter(Boolean).join(' · '),
      posted_on: day(j.datePosted), closes_on: day(j.validThrough), description: htmlToText(decode(j.description || '')),
      salary: pay?.minValue ? `${j.baseSalary.currency || ''} ${Number(pay.minValue).toLocaleString('en')}${pay.maxValue ? ` to ${Number(pay.maxValue).toLocaleString('en')}` : ''}${pay.unitText ? ` per ${String(pay.unitText).toLowerCase()}` : ''}`.trim() : '',
    };
  }
  return null;
}

// → { opening: 'open'|'closed'|'unverified', note, url, listing? }
export async function openListing(url, { get = safeFetch, today = new Date().toISOString().slice(0, 10) } = {}) {
  const key = sourceKey(url);
  try {
    const [kind, board, id] = key?.split(':') || [];
    if (kind === 'greenhouse') {
      const j = await json(`https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${id}`, get);
      return j.gone ? closed(url, 'The employer’s board no longer lists it.') : { opening: 'open', note: 'Listed on the employer’s Greenhouse board.', url, listing: fromGreenhouse(j, board) };
    }
    if (kind === 'lever') {
      const j = await json(`https://api${/\.eu\./.test(url) ? '.eu' : ''}.lever.co/v0/postings/${board}/${id}?mode=json`, get);
      return j.gone ? closed(url, 'The employer’s board no longer lists it.') : { opening: 'open', note: 'Listed on the employer’s Lever board.', url, listing: fromLever(j, board) };
    }
    if (kind === 'ashby') {
      const j = await json(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}?includeCompensation=true`, get);
      const hit = !j.gone && j.jobs?.find((x) => x.id === id);
      return hit ? { opening: 'open', note: 'Listed on the employer’s Ashby board.', url, listing: fromAshby(hit, board) } : closed(url, 'The employer’s board no longer lists it.');
    }
    const r = await get(url);
    if (r.status === 404 || r.status === 410) return closed(url, `The page is gone (${r.status}).`);
    if (r.status !== 200) return { opening: 'unverified', note: `The site refused the check (${r.status}). Open the page yourself.`, url: r.url };
    // A search result often lands on a Greenhouse, Lever or Ashby page; use that board's own record.
    if (r.url !== url && sourceKey(r.url) && !key) return openListing(r.url, { get, today });
    const posting = jobPosting(r.body), text = htmlToText(r.body);
    if (posting?.closes_on && posting.closes_on < today) return closed(r.url, `Applications closed on ${posting.closes_on}.`);
    if (looksClosed(text.slice(0, 20000))) return closed(r.url, 'The page says it is closed.');
    if (posting?.description) return { opening: 'open', note: 'The employer’s page is up and carries a current posting.', url: r.url, listing: { ...posting, apply_url: r.url } };
    const title = decode(r.body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim();
    return { opening: 'unverified', note: 'The page loads but does not state whether the job is open.', url: r.url, page: { title, text: text.slice(0, 30000) } };
  } catch (e) {
    const why = e.code === 'EBLOCKED' ? 'The link does not lead to a public https page.' : e.name === 'TimeoutError' || e.code === 'ETIMEDOUT' ? 'The site did not answer in time.' : `The page could not be read (${e.message}).`;
    return { opening: 'unverified', note: why, url, blocked: e.code === 'EBLOCKED' };
  }
}
const closed = (url, note) => ({ opening: 'closed', note, url });
