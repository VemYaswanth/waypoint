// Finds openings (employer boards, Gemini), re-reads listings and asks Codex to compare. It has no route to Gmail.
import { createDb, readSecret } from './lib/db.mjs';
import { serve, setIntegration, pool } from './lib/queue.mjs';
import { openListing } from './lib/listing.mjs';
import { readBoard, DEFAULT_BOARDS } from './lib/boards.mjs';
import { geminiSearch } from './lib/gemini.mjs';
import { saveJob, event } from './lib/jobs.mjs';
import { readListing } from './lib/extract.mjs';
import { checkComparison } from './lib/drafts.mjs';
import { comparisonInput } from './lib/codex-task.mjs';
import { titleMatch, scoreJob, eligible } from '../shared/scoring.mjs';
import { mentionsCountry, countryFromLocation, countryName } from '../shared/countries.mjs';
import { employerKey, titleKey } from './lib/canonical.mjs';

const norm = (s) => ` ${titleKey(s)} `;

export function createWorker(db, { geminiKey = () => '', geminiModel, codexUrl, codexToken = '', open = openListing, board = readBoard, gemini = geminiSearch, fetchImpl = fetch } = {}) {
  const setting = async (key, fallback) => (await db.one('select value from app.settings where key = $1', [key]))?.value ?? fallback;
  const evidenceOf = (profileId) => db.q(`select e.id, e.employer, e.role, e.kind, e.starts_on, e.ends_on, e.skills, e.proof, e.confirmed from app.profile_evidence p join app.evidence e on e.id = p.evidence_id
    where p.profile_id = $1 and not e.archived order by p.position, e.starts_on desc nulls last`, [profileId]);
  // Counts first, then calls: a crash can waste one unit but never overspend.
  async function spend(name, limit) {
    return db.one(`insert into app.usage_days (day, name, count) values (current_date, $1, 1) on conflict (day, name) do update set count = app.usage_days.count + 1
      where app.usage_days.count < $2 returning count`, [name, limit]);
  }

  async function profilesFor(filters) {
    const all = await db.q('select * from app.profiles where not archived order by created_at');
    const evidence = new Map(await Promise.all(all.map(async (p) => [p.id, await evidenceOf(p.id)])));
    const prefs = new Map((await db.q('select code, preferred_profile from app.countries')).map((c) => [c.code, c.preferred_profile]));
    return {
      evidence,
      pick: (country) => {
        const can = all.filter((p) => eligible(p, country));
        const chosen = filters.profile_id ? all.filter((p) => p.id === filters.profile_id) : can.filter((p) => p.id === prefs.get(country));
        return chosen.length ? chosen : can;
      },
    };
  }

  async function search({ search_id: id }) {
    const s = await db.one(`update app.searches set status = 'running' where id = $1 returning *`, [id]);
    if (!s) return;
    const f = s.filters, result = { countries: {}, notes: [], queries: [], citations: [], suggestions: [] };
    const tally = (c) => (result.countries[c] ||= { added: 0, known: 0, skipped: 0, unverified: 0 });
    try {
      const { pick, evidence } = await profilesFor(f);
      const perCountry = await setting('results_per_country', 10);
      const targets = f.countries.map((country) => {
        const profiles = pick(country);
        return { country, profiles, titles: [...new Set(profiles.flatMap((p) => p.titles))].slice(0, 8) };
      });
      for (const t of targets) { tally(t.country); if (!t.titles.length) result.notes.push(`${countryName(t.country)}: no profile with target titles covers it, so nothing was searched.`); }
      const wants = (read) => (!f.mode || read.work_mode === f.mode) && (!f.sponsorship || read.sponsorship === 'offered');
      const best = (t, listing, read) => Math.max(-1, ...t.profiles.map((p) => scoreJob({ title: listing.title, ...read }, p, evidence.get(p.id)).total ?? -1));
      async function keep(t, found) {
        const r = await saveJob(db, { ...found, country: t.country }, { origin: found.origin, searchId: id });
        const n = tally(t.country);
        if (r.added) { n.added++; if (found.opening !== 'open') n.unverified++; } else n.known++;
      }

      if (f.sources.includes('boards')) {
        const boards = await setting('boards', DEFAULT_BOARDS);
        const lists = await pool(boards, 3, async (b) => ({ b, jobs: await board(b) }));
        lists.forEach((l, i) => l.error && result.notes.push(`${boards[i].slug} (${boards[i].kind}) could not be read: ${l.error.message}.`));
        const every = lists.flatMap((l) => (l.error ? [] : l.jobs));
        result.scanned = every.length;
        for (const t of targets.filter((x) => x.titles.length)) {
          const near = every.filter((j) => titleMatch(j.title, t.titles) && mentionsCountry(j.location, t.country))
            .sort((a, b) => String(b.posted_on || '').localeCompare(String(a.posted_on || ''))).slice(0, 30);
          const opened = await pool(near, 4, async (j) => ({ j, o: j.description ? { opening: 'open', note: 'Listed on the employer’s own board.', listing: j } : await open(j.apply_url) }));
          const ranked = opened.filter((x) => !x.error && x.o.opening !== 'closed' && x.o.listing).map(({ o }) => ({ ...o.listing, opening: o.opening, opening_note: o.note, origin: 'board' }))
            .map((l) => ({ l, read: readListing(l) })).filter(({ read }) => wants(read))
            .map((x) => ({ ...x, score: best(t, x.l, x.read) })).sort((a, b) => b.score - a.score);
          tally(t.country).skipped += Math.max(0, ranked.length - perCountry);
          for (const { l } of ranked.slice(0, perCountry)) await keep(t, l);
        }
      }

      if (f.sources.includes('gemini')) {
        const key = geminiKey();
        if (!key) result.notes.push('Gemini has no key yet, so only employer boards were searched.');
        const limit = await setting('gemini_daily_limit', 20);
        for (const t of key ? targets.filter((x) => x.titles.length) : []) {
          if (!(await spend('gemini', limit))) { result.notes.push(`Today’s limit of ${limit} Gemini searches is used up.`); break; }
          let found;
          try {
            found = await gemini({ country: t.country, titles: t.titles, mode: f.mode, sponsorship: f.sponsorship, limit: perCountry }, { key, model: await setting('gemini_model', geminiModel) });
            await setIntegration(db, 'gemini', 'connected', 'Working');
          } catch (e) {
            const auth = e.kind === 'auth';
            await setIntegration(db, 'gemini', auth ? 'needs_reconnect' : 'error', auth ? 'Google rejected the key.' : e.message.slice(0, 300));
            result.notes.push(`Gemini, ${countryName(t.country)}: ${auth ? 'Google rejected the key' : e.message}.`);
            if (auth || e.kind === 'quota') break;
            continue;
          }
          result.queries.push(...found.queries); result.citations.push(...found.citations.slice(0, 20)); if (found.suggestions) result.suggestions.push(found.suggestions);
          const opened = await pool(found.jobs, 4, async (j) => ({ j, o: await open(j.url) }));
          for (const x of opened) {
            const n = tally(t.country);
            if (x.error || x.o.blocked || x.o.opening === 'closed') { n.skipped++; continue; }
            const { j, o } = x;
            // Gemini's word alone is not enough: the page must be a posting, or must at least name the role and employer.
            const text = norm(`${o.page?.title || ''} ${o.page?.text || ''}`);
            if (!o.listing && o.page && !(text.includes(norm(j.title)) && (!employerKey(j.employer) || text.includes(employerKey(j.employer).split(' ')[0])))) { n.skipped++; continue; }
            const l = o.listing || { title: j.title, employer: j.employer || '', location: j.location || '', description: o.page?.text || '', apply_url: o.url };
            const there = countryFromLocation(l.location);
            const read = readListing({ title: l.title, description: l.description, location: l.location });
            if ((there && there !== t.country) || (o.listing && !wants(read))) { n.skipped++; continue; }
            await keep(t, { ...l, employer: l.employer || j.employer || '', urls: [o.url], opening: o.opening, opening_note: o.note, origin: 'gemini' });
          }
        }
      }
      result.queries = [...new Set(result.queries)].slice(0, 40);
      await db.q('update app.searches set status = $2, result = $3, finished_at = now() where id = $1', [id, result.notes.length ? 'partial' : 'done', JSON.stringify(result)]);
    } catch (e) {
      await db.q(`update app.searches set status = 'failed', error = $2, result = $3, finished_at = now() where id = $1`, [id, e.message.slice(0, 500), JSON.stringify(result)]);
      throw e;
    }
  }

  // Add by link, or check a known opening again.
  async function listing({ url, job_id: jobId }) {
    const o = await open(url);
    if (jobId) {
      const j = await db.one('select * from app.jobs where id = $1', [jobId]);
      if (!j) return;
      if (o.listing) return void (await saveJob(db, { ...o.listing, employer: j.employer || o.listing.employer, title: j.title, urls: [url], opening: o.opening, opening_note: o.note }, { origin: j.origin }));
      await db.q('update app.jobs set opening = $2, opening_note = $3, verified_at = now(), updated_at = now() where id = $1', [jobId, o.opening, o.note]);
      if (o.opening !== j.opening) await event(db, jobId, 'opening', { from: j.opening, to: o.opening, note: o.note });
      return;
    }
    if (o.opening === 'closed') throw new Error(`Not added. ${o.note}`);
    const l = o.listing || (o.page?.title && { title: o.page.title.split(/ [|–—-] /)[0], employer: '', location: '', description: o.page.text });
    if (!l) throw new Error(`Not added. ${o.note} You can add it by pasting the text instead.`);
    const r = await saveJob(db, { ...l, urls: [o.url, url], opening: o.opening, opening_note: o.note }, { origin: 'manual' });
    if (!r.added) await event(db, r.id, 'seen_again', { url: o.url });
  }

  const codex = async (path, body) => {
    const r = await fetchImpl(`${codexUrl}${path}`, { method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(270000), headers: { authorization: `Bearer ${codexToken}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const v = await r.json();
    if (!r.ok) throw Object.assign(new Error(v.error), { status: r.status });
    return v;
  };
  async function codexStatus() {
    try {
      const s = await codex('/status');
      if (s.login) return setIntegration(db, 'codex', 'connecting', 'Waiting for you to enter the code', s.login);
      return setIntegration(db, 'codex', s.signed_in ? 'connected' : 'not_connected', s.signed_in ? 'Signed in' : 'Not signed in', {});
    } catch { return setIntegration(db, 'codex', 'error', 'The Codex service is not answering.', {}); }
  }
  async function compare({ job_id: jobId, profile_id: profileId }) {
    const fail = (message) => db.q(`update app.comparisons set status = 'failed', error = $3, at = now() where job_id = $1 and profile_id = $2`, [jobId, profileId, message]);
    const job = await db.one('select * from app.jobs where id = $1', [jobId]), profile = await db.one('select * from app.profiles where id = $1', [profileId]);
    if (!job || !profile) return;
    const evidence = (await evidenceOf(profileId)).filter((e) => e.confirmed);
    if (!evidence.length) return fail('Confirm at least one role in this profile first.');
    if (!(await spend('codex', await setting('codex_daily_limit', 30)))) return fail('Today’s Codex limit is used up.');
    try {
      const raw = await codex('/compare', comparisonInput({ job, profile, evidence }));
      const result = checkComparison(raw, { job, profile, evidence });
      await db.q(`update app.comparisons set status = 'done', result = $3, profile_version = $4, error = null, at = now() where job_id = $1 and profile_id = $2`, [jobId, profileId, JSON.stringify(result), profile.version]);
      await event(db, jobId, 'compared', { profile: profile.name });
    } catch (e) {
      if (e.status === 401) await setIntegration(db, 'codex', 'needs_reconnect', 'Signed out. Sign in again.', {});
      await fail(e.status ? e.message : 'The Codex service is not answering.');
    }
  }

  return {
    handlers: {
      search, listing, compare, 'codex.status': codexStatus,
      'codex.login': async () => { try { await codex('/login', {}); } catch (e) { return setIntegration(db, 'codex', 'error', e.message.slice(0, 300), {}); } return codexStatus(); },
      'codex.logout': async () => { await codex('/logout', {}); return codexStatus(); },
    },
    codexStatus,
    onStuck: (s) => (s.kind === 'search' ? db.q(`update app.searches set status = 'failed', error = 'The search was interrupted. Run it again.', finished_at = now() where status = 'running'`)
      : s.kind === 'compare' ? db.q(`update app.comparisons set status = 'failed', error = 'The comparison was interrupted. Run it again.' where status = 'queued'`) : null),
    async start() {
      const has = Boolean(geminiKey());
      await setIntegration(db, 'gemini', has ? 'connected' : 'not_connected', has ? 'Key saved. It is tried at the next search.' : 'No key saved');
      await codexStatus();
    },
  };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const env = process.env, db = createDb(env), stop = new AbortController();
  const w = createWorker(db, {
    geminiKey: () => readSecret(env.GEMINI_KEY_FILE || '/run/waypoint/gemini-key'), geminiModel: env.GEMINI_MODEL || 'gemini-3.8-flash',
    codexUrl: env.CODEX_URL || 'http://codex:7000', codexToken: readSecret(env.CODEX_TOKEN_FILE || '/run/waypoint/codex-token'),
  });
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => stop.abort());
  await w.start();
  // While a sign-in code is waiting, look often; otherwise every ten minutes.
  let ticks = 0;
  const timer = setInterval(async () => { const waiting = (await db.one(`select status from app.integrations where name = 'codex'`).catch(() => null))?.status === 'connecting'; if (waiting || ++ticks % 120 === 0) await w.codexStatus().catch(() => {}); }, 5000);
  console.log('worker ready');
  await serve(db, 'worker', w.handlers, { onStuck: w.onStuck, signal: stop.signal });
  clearInterval(timer);
  await db.end();
}
