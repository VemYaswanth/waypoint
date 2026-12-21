// Free discovery: public job boards employers host at Greenhouse, Lever and Ashby. No key, no AI, employer pages only.
import { safeFetch } from './safe-fetch.mjs';
import { fromGreenhouse, fromLever, fromAshby } from './listing.mjs';

export const DEFAULT_BOARDS = [
  ...['canonical', 'cloudflare', 'datadog', 'mongodb', 'elastic', 'gitlab', 'affirm', 'stripe', 'grafanalabs'].map((slug) => ({ kind: 'greenhouse', slug })),
];
export const boardUrl = { greenhouse: (s) => `https://boards.greenhouse.io/${s}`, lever: (s) => `https://jobs.lever.co/${s}`, ashby: (s) => `https://jobs.ashbyhq.com/${s}` };

export function parseBoard(input) {
  const s = String(input).trim();
  let m;
  if ((m = s.match(/(?:job-boards(?:\.eu)?|boards(?:\.eu)?)\.greenhouse\.io\/(?:embed\/job_board\?for=)?([\w-]+)/i))) return { kind: 'greenhouse', slug: m[1].toLowerCase() };
  if ((m = s.match(/jobs\.lever\.co\/([\w.-]+)/i))) return { kind: 'lever', slug: m[1].toLowerCase() };
  if ((m = s.match(/jobs\.ashbyhq\.com\/([\w.%-]+)/i))) return { kind: 'ashby', slug: decodeURIComponent(m[1]).toLowerCase() };
  return null;
}

export async function readBoard({ kind, slug }, get = safeFetch) {
  const s = encodeURIComponent(slug);
  const url = { greenhouse: `https://boards-api.greenhouse.io/v1/boards/${s}/jobs?content=true`, lever: `https://api.lever.co/v0/postings/${s}?mode=json`, ashby: `https://api.ashbyhq.com/posting-api/job-board/${s}?includeCompensation=true` }[kind];
  const r = await get(url, { accept: 'application/json', timeout: 30000, maxBytes: 60_000_000 });
  if (r.status !== 200) throw new Error(r.status === 404 ? 'board not found' : `board answered ${r.status}`);
  const data = JSON.parse(r.body);
  return kind === 'greenhouse' ? data.jobs.map((j) => fromGreenhouse(j, slug)) : kind === 'lever' ? data.map((j) => fromLever(j, slug)) : data.jobs.filter((j) => j.isListed !== false).map((j) => fromAshby(j, slug));
}
