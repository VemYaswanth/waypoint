// Gemini with Google Search grounding. It gets search terms only: titles, country, work mode. Never résumé or mail text.
import { countryName } from '../../shared/countries.mjs';

const MODE = { remote: 'remote', hybrid: 'hybrid', onsite: 'on-site' };
export function searchPrompt({ country, titles, mode, sponsorship, exclude = [], limit = 8 }) {
  return [
    `Use Google Search to find up to ${limit} job openings that are accepting applications now.`,
    `Country: ${countryName(country)}. The job must be based there, or be remote and open to people living there.`,
    `Job titles: ${titles.join('; ')}.`,
    mode ? `Work mode: ${MODE[mode]}.` : '',
    sponsorship ? 'Only include listings whose own text says the employer offers visa sponsorship.' : '',
    'Prefer the employer’s own careers page or its Greenhouse, Lever, Ashby, Workday or SmartRecruiters page over job boards.',
    'Each url must open one single posting, not a search page or a list of jobs. Do not guess or build a url.',
    exclude.length ? `Skip these employers, already on file: ${exclude.slice(0, 40).join('; ')}.` : '',
    'Answer with JSON only, no other text: {"jobs":[{"title":"","employer":"","location":"","url":"","posted_on":"YYYY-MM-DD or null"}]}. Use null for anything the page does not state.',
  ].filter(Boolean).join('\n');
}

export function parseJobs(text) {
  const s = String(text);
  for (let i = s.indexOf('{'); i >= 0; i = s.indexOf('{', i + 1)) {
    for (let j = s.lastIndexOf('}'); j > i; j = s.lastIndexOf('}', j - 1)) {
      try {
        const v = JSON.parse(s.slice(i, j + 1));
        if (Array.isArray(v.jobs)) return v.jobs.filter((x) => x && typeof x.url === 'string' && typeof x.title === 'string').slice(0, 20);
      } catch { /* try a shorter span */ }
    }
    if (i > 2000) break;
  }
  return null;
}

export async function geminiSearch(params, { key, model, base = 'https://generativelanguage.googleapis.com', fetchImpl = fetch, timeout = 90000 }) {
  const r = await fetchImpl(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST', signal: AbortSignal.timeout(timeout), headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: searchPrompt(params) }] }], tools: [{ google_search: {} }] }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    const why = String(body.error?.message || '').replaceAll(key, '[key]').slice(0, 300);
    const kind = r.status === 401 || r.status === 403 || /api key/i.test(why) ? 'auth' : r.status === 429 ? 'quota' : 'error';
    throw Object.assign(new Error(why || `Gemini answered ${r.status}`), { kind });
  }
  const c = body.candidates?.[0], g = c?.groundingMetadata || {};
  const jobs = parseJobs((c?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join(''));
  if (!jobs) throw Object.assign(new Error('Gemini did not return a readable list'), { kind: 'error' });
  return {
    jobs, queries: g.webSearchQueries || [], suggestions: g.searchEntryPoint?.renderedContent || '',
    citations: (g.groundingChunks || []).map((x) => x.web).filter((w) => w?.uri).map((w) => ({ url: w.uri, title: w.title || '' })),
  };
}
