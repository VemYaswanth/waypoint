// The portal's API. Pure request → records: anything that needs another service is written to the work queue.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { bestProfile, scoreJob, sponsorshipWarning, eligible } from '../shared/scoring.mjs';
import { isCountry, countryName, countryFromLocation } from '../shared/countries.mjs';
import { canonicalUrl } from './lib/canonical.mjs';
import { saveJob, addSource, event } from './lib/jobs.mjs';
import { addVersion, applicationContent, cleanApplication, cleanEmail, emailReady, emailTemplate, fingerprint, experienceLine } from './lib/drafts.mjs';
import { enqueue } from './lib/queue.mjs';
import { address } from './lib/gmail.mjs';
import { parseBoard, DEFAULT_BOARDS, boardUrl } from './lib/boards.mjs';

const no = (message, status = 422, fields) => { throw Object.assign(new Error(message), { status, fields }); };
const text = (v, n = 2000) => String(v ?? '').replace(/\0/g, '').trim().slice(0, n);
const list = (v, n = 60) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(/[,\n]/)).map((s) => text(s, 80)).filter(Boolean))].slice(0, n);
const date = (v) => { if (v == null || v === '') return null; const s = String(v).length === 7 ? `${v}-01` : String(v); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) no('Use a real date.'); return s; };
// Where an application goes: the employer's form, or an address when the listing asks for the résumé by email.
const applyTo = (v) => { const t = String(v || '').trim().replace(/^mailto:/i, ''); return /^[^\s@<>?&]+@[^\s@<>?&]+\.[a-z]{2,}$/i.test(t) ? `mailto:${t}` : link(t); };
const link = (v) => { if (!v) return ''; const u = canonicalUrl(v); if (!u) no('Use a full link that starts with https://'); return String(v).trim(); };
const code = (v) => { const c = String(v || '').toUpperCase(); if (!isCountry(c)) no('Pick a country from the list.'); return c; };
const oneOf = (v, all, label) => (all.includes(v) ? v : no(`Pick a valid ${label}.`));
const STAGES = ['new', 'needs_approval', 'applied', 'interview', 'offer', 'closed'];
const SETTINGS = {
  results_per_country: (v) => Math.min(25, Math.max(1, Math.round(Number(v)) || 10)), gemini_daily_limit: (v) => Math.min(500, Math.max(0, Math.round(Number(v)) || 0)), codex_daily_limit: (v) => Math.min(200, Math.max(0, Math.round(Number(v)) || 0)),
  gemini_model: (v) => (/^gemini-[\w.-]{2,60}$/.test(v) ? v : no('That does not look like a Gemini model name.')), gmail_label: (v) => text(v, 100) || 'Jobs', follow_up_days: (v) => Math.min(60, Math.max(0, Math.round(Number(v)) || 0)),
  boards: (v) => (Array.isArray(v) ? v : []).slice(0, 60).map((b) => (['greenhouse', 'lever', 'ashby'].includes(b.kind) && /^[\w.\- %]{1,80}$/.test(b.slug) ? { kind: b.kind, slug: b.slug } : no('One of the boards is not valid.'))),
};
const DEFAULTS = { results_per_country: 10, gemini_daily_limit: 20, codex_daily_limit: 30, gemini_model: 'gemini-3.8-flash', gmail_label: 'Jobs', follow_up_days: 7, boards: DEFAULT_BOARDS };

export function createApi(db, { filesDir, gmailReady = () => false }) {
  const settings = async () => ({ ...DEFAULTS, ...Object.fromEntries((await db.q('select key, value from app.settings')).map((r) => [r.key, r.value])) });
  const owner = async () => (await db.one('select name, email from app.owner')) || { name: '', email: '' };

  async function people(t = db) {
    const [profiles, evidence, links, countries, resumes] = await Promise.all([
      t.q('select * from app.profiles where not archived order by created_at'), t.q('select * from app.evidence where not archived order by starts_on desc nulls last, created_at'),
      t.q('select * from app.profile_evidence order by position'), t.q('select * from app.countries order by position, code'), t.q('select id, profile_id, filename, sha256, bytes, created_at from app.resume_files order by created_at desc')]);
    const byId = new Map(evidence.map((e) => [e.id, e]));
    const evidenceOf = (p) => links.filter((l) => l.profile_id === p.id).map((l) => byId.get(l.evidence_id)).filter(Boolean);
    return { profiles, evidence, countries, resumes, evidenceOf, country: (c) => countries.find((x) => x.code === c) };
  }
  const LIGHT = `id, title, employer, country, location, work_mode, skills, required_months, salary, sponsorship, posted_on, closes_on, opening, verified_at, retrieved_at, stage, saved, dismissed, search_id, possible_duplicate_of, origin, created_at, updated_at`;
  async function scored(where = 'not dismissed', params = []) {
    const p = await people();
    const [jobs, due] = await Promise.all([db.q(`select ${LIGHT} from app.jobs where ${where} order by created_at desc limit 3000`, params), db.q('select job_id, min(due_on) as due_on from app.tasks where done_at is null and job_id is not null group by job_id')]);
    const dueBy = new Map(due.map((d) => [d.job_id, d.due_on]));
    return jobs.map((j) => {
      const { best } = bestProfile(j, p.profiles, p.evidenceOf, p.country(j.country)?.preferred_profile);
      return { ...j, due_on: dueBy.get(j.id) || null, fit: best && { profile_id: best.profile_id, total: best.total, band: best.band, missing: best.missing }, warning: sponsorshipWarning(j, p.country(j.country)) };
    });
  }
  const scope = (q) => { const c = q.get('country'); return c ? code(c) : null; };

  const getJob = async (id, t = db) => (await t.one('select * from app.jobs where id = $1', [id])) || no('That job no longer exists.', 404);
  const getDraft = async (id) => {
    const d = (await db.one('select * from app.drafts where id = $1', [id])) || no('That draft no longer exists.', 404);
    const [versions, approvals] = await Promise.all([db.q('select version, content, destination, sha256, origin, created_at from app.draft_versions where draft_id = $1 order by version desc', [id]), db.q('select * from app.approvals where draft_id = $1 order by decided_at desc', [id])]);
    return { ...d, versions, approvals, current: versions[0] };
  };
  // Changing a draft withdraws an approval that has not been acted on yet.
  async function withdraw(t, draftId) {
    const live = await t.one(`select * from app.approvals where draft_id = $1 and status in ('approved', 'executing', 'unknown', 'done') for update`, [draftId]);
    if (!live) return;
    if (live.status === 'approved') await t.q(`update app.approvals set status = 'invalidated', note = 'The draft was edited afterwards.', finished_at = now() where id = $1`, [live.id]);
    else no(live.status === 'done' ? 'This has already gone out.' : 'This is being sent, or its result is not known yet. Settle that first.', 409);
  }
  const needsConfirming = async (content) => { const ids = (content.facts || []).map((f) => f.evidence_id); return ids.length ? db.q('select id, employer, role from app.evidence where id = any($1) and not confirmed', [ids]) : []; };
  async function setStage(t, job, stage, detail = {}) {
    if (job.stage === stage) return;
    await t.q('update app.jobs set stage = $2, updated_at = now() where id = $1', [job.id, stage]);
    await event(t, job.id, 'stage', { from: job.stage, to: stage, ...detail });
    if (stage === 'closed') await t.q('update app.tasks set done_at = now() where job_id = $1 and done_at is null', [job.id]);
  }
  const addTask = (t, jobId, title, days) => t.q(`insert into app.tasks (job_id, title, due_on) values ($1, $2, current_date + $3::int)`, [jobId, title, days]);

  async function putEvidence(id, b) {
    const v = [text(b.employer, 200) || no('Add the employer.'), text(b.role, 200) || no('Add the role.'), oneOf(b.kind, ['work', 'internship'], 'type'), date(b.starts_on), date(b.ends_on), text(b.location, 200), list(b.skills), text(b.proof, 6000), Boolean(b.confirmed)];
    if (v[3] && v[4] && v[4] < v[3]) no('The end date is before the start date.');
    if (v[8] && !v[3]) no('Add a start date before confirming this role.');
    const cols = 'employer, role, kind, starts_on, ends_on, location, skills, proof, confirmed';
    const row = id ? await db.one(`update app.evidence set (${cols}) = ($2,$3,$4,$5,$6,$7,$8,$9,$10), review_note = case when $10 then '' else review_note end, updated_at = now() where id = $1 returning id`, [id, ...v])
      : await db.one(`insert into app.evidence (${cols}) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, v);
    if (!row) no('That role no longer exists.', 404);
    await db.q('update app.profiles set version = version + 1, updated_at = now() where id in (select profile_id from app.profile_evidence where evidence_id = $1)', [row.id]);
    return row;
  }
  async function putProfile(id, b) {
    const v = [text(b.name, 100) || no('Name the profile.'), list(b.titles, 20), text(b.summary, 4000), list(b.skills), list(b.countries, 250).map(code)];
    return db.tx(async (t) => {
      const row = id ? await t.one(`update app.profiles set name = $2, titles = $3, summary = $4, skills = $5, countries = $6, version = version + 1, updated_at = now() where id = $1 and not archived returning id`, [id, ...v])
        : await t.one('insert into app.profiles (name, titles, summary, skills, countries) values ($1,$2,$3,$4,$5) returning id', v);
      if (!row) no('That profile no longer exists.', 404);
      await t.q('delete from app.profile_evidence where profile_id = $1', [row.id]);
      let i = 0;
      for (const e of list(b.evidence, 60)) await t.q('insert into app.profile_evidence (profile_id, evidence_id, position) values ($1, $2, $3)', [row.id, e, i++]);
      return row;
    });
  }

  const routes = [
    ['GET', '/state', async () => {
      const p = await people(), s = await settings();
      const [integrations, usage, review] = await Promise.all([db.q('select * from app.integrations'), db.q('select name, count from app.usage_days where day = current_date'), db.one(`select count(*)::int n from app.threads where link_state = 'review'`)]);
      return { owner: await owner(), profiles: p.profiles.map((x) => ({ ...x, evidence: p.evidenceOf(x).map((e) => e.id), resumes: p.resumes.filter((r) => r.profile_id === x.id), experience: experienceLine(p.evidenceOf(x)) })), evidence: p.evidence, countries: p.countries, settings: { ...s, boards: s.boards.map((b) => ({ ...b, url: boardUrl[b.kind](b.slug) })) }, integrations, usage, threads_to_review: review.n, gmail_ready: gmailReady() };
    }],
    ['PUT', '/owner', async (_, b) => { await db.q('update app.owner set name = $1, email = $2', [text(b.name, 120), text(b.email, 254)]); }],
    ['PUT', '/settings', async (_, b) => { for (const [k, v] of Object.entries(b)) { if (!SETTINGS[k]) no('Unknown setting.'); await db.q('insert into app.settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value, updated_at = now()', [k, JSON.stringify(SETTINGS[k](v))]); } }],
    ['POST', '/boards', async (_, b) => {
      const board = parseBoard(b.url) || no('Paste a Greenhouse, Lever or Ashby jobs page link.'), s = await settings();
      if (s.boards.some((x) => x.kind === board.kind && x.slug === board.slug)) no('That board is already on your list.', 409);
      await db.q(`insert into app.settings (key, value) values ('boards', $1) on conflict (key) do update set value = excluded.value`, [JSON.stringify([...s.boards, board])]);
      return board;
    }],

    ['GET', '/dashboard', async (_, __, q) => {
      const c = scope(q), all = await scored(), mine = c ? all.filter((j) => j.country === c) : all;
      const p = await people(), today = new Date().toISOString().slice(0, 10);
      const open = (j) => ['new', 'needs_approval'].includes(j.stage) && j.opening !== 'closed';
      const due = (list) => list.filter((j) => j.due_on && j.due_on <= today && j.stage !== 'closed');
      const count = (l) => ({ matches: l.filter(open).length, approvals: l.filter((j) => j.stage === 'needs_approval').length, interviews: l.filter((j) => j.stage === 'interview').length, follow_ups: due(l).length });
      const [tasks, threads, unclear] = await Promise.all([
        db.q(`select t.id, t.title, t.due_on, t.job_id, j.title as job_title, j.employer, j.country from app.tasks t left join app.jobs j on j.id = t.job_id where t.done_at is null and t.due_on <= current_date and ($1::text is null or j.country = $1) order by t.due_on limit 20`, [c]),
        db.q(`select t.id, t.subject, t.counterpart, t.link_state, t.last_message_at, j.country, j.stage, j.employer from app.threads t left join app.jobs j on j.id = t.job_id where t.unread and t.link_state <> 'ignored' and ($1::text is null or j.country = $1) order by t.last_message_at desc limit 10`, [c]),
        db.q(`select a.id, a.kind, a.draft_id, a.note, j.id as job_id, j.title as job_title, j.country from app.approvals a join app.drafts d on d.id = a.draft_id left join app.jobs j on j.id = d.job_id where a.status = 'unknown' and ($1::text is null or j.country = $1)`, [c])]);
      const top = mine.filter(open).sort((a, b) => (b.fit?.total ?? -1) - (a.fit?.total ?? -1) || String(b.posted_on || '').localeCompare(String(a.posted_on || ''))).slice(0, 5);
      return {
        counts: count(mine), top, tasks, threads, unclear, drafts: mine.filter((j) => j.stage === 'needs_approval').slice(0, 5),
        countries: p.countries.filter((x) => x.pinned).map((x) => { const l = all.filter((j) => j.country === x.code); return { code: x.code, ...count(l), work_status: x.work_status, sponsored: l.filter((j) => open(j) && j.sponsorship === 'offered').length }; }),
        countries_with_matches: new Set(mine.filter(open).map((j) => j.country).filter(Boolean)).size,
      };
    }],

    ['GET', '/jobs', async (_, __, q) => {
      const c = scope(q), hidden = q.get('hidden') === '1';
      return { jobs: await scored(`dismissed = $1 and ($2::text is null or country = $2)`, [hidden, c]) };
    }],
    ['POST', '/jobs', async (_, b) => {
      if (b.url && !b.title) {
        const url = link(b.url);
        return { task: await db.one(`insert into app.work_queue (lane, kind, payload) values ('worker', 'listing', $1) returning id`, [JSON.stringify({ url })]).then((r) => r.id) };
      }
      const title = text(b.title, 300) || no('Add the job title.');
      const r = await saveJob(db, { title, employer: text(b.employer, 200), location: text(b.location, 300), country: b.country ? code(b.country) : countryFromLocation(b.location), description: text(b.description, 60000), apply_url: link(b.url), urls: [] }, { origin: 'manual', extra: {} });
      return r;
    }],
    ['GET', '/tasks/queue/:id', async ([id]) => (await db.one('select status, error from app.work_queue where id = $1', [id])) || no('Not found.', 404)],
    ['GET', '/jobs/:id', async ([id]) => {
      const job = await getJob(id), p = await people();
      const [sources, events, drafts, threads, tasks, comparisons, twin] = await Promise.all([
        db.q('select url, label, first_seen, last_seen from app.job_sources where job_id = $1 order by id', [id]), db.q('select kind, detail, at from app.events where job_id = $1 order by at desc, id desc limit 200', [id]),
        db.q(`select d.id, d.kind, d.status, d.current_version, d.updated_at, d.profile_id, v.content->>'to' as "to", v.content->>'subject' as subject, a.status as approval, a.note as approval_note, a.id as approval_id from app.drafts d left join app.draft_versions v on v.draft_id = d.id and v.version = d.current_version
          left join lateral (select * from app.approvals where draft_id = d.id order by decided_at desc limit 1) a on true where d.job_id = $1 and d.status <> 'discarded' order by d.updated_at desc`, [id]),
        db.q('select id, subject, counterpart, last_message_at, unread from app.threads where job_id = $1 order by last_message_at desc', [id]), db.q('select * from app.tasks where job_id = $1 order by done_at nulls first, due_on', [id]),
        db.q('select * from app.comparisons where job_id = $1', [id]), job.possible_duplicate_of ? db.one('select id, title, employer, location from app.jobs where id = $1', [job.possible_duplicate_of]) : null]);
      const pref = p.country(job.country)?.preferred_profile, { best, all } = bestProfile(job, p.profiles, p.evidenceOf, pref);
      const outside = p.profiles.filter((x) => !eligible(x, job.country)).map((x) => ({ profile_id: x.id, outside: true, ...scoreJob(job, x, p.evidenceOf(x)) }));
      return { job, sources, events, drafts, threads, tasks, comparisons: comparisons.map((c) => ({ ...c, stale: c.status === 'done' && p.profiles.find((x) => x.id === c.profile_id)?.version !== c.profile_version })), possible_duplicate: twin, fits: [...all, ...outside], best: best?.profile_id || null, warning: sponsorshipWarning(job, p.country(job.country)), country: p.country(job.country) || null };
    }],
    ['PATCH', '/jobs/:id', async ([id], b) => db.tx(async (t) => {
      const job = (await t.one('select * from app.jobs where id = $1 for update', [id])) || no('That job no longer exists.', 404);
      if (b.stage !== undefined) {
        oneOf(b.stage, STAGES, 'stage');
        if (b.stage === 'needs_approval' && job.stage !== 'needs_approval') no('Save a draft to move this to pending approval.', 409);
        await setStage(t, job, b.stage, { by: 'owner', note: text(b.note, 500) || undefined });
      }
      if (b.saved !== undefined) await t.q('update app.jobs set saved = $2 where id = $1', [id, Boolean(b.saved)]);
      if (b.dismissed !== undefined) await t.q('update app.jobs set dismissed = $2 where id = $1', [id, Boolean(b.dismissed)]);
      const fields = {
        title: () => text(b.title, 300) || no('Add the job title.'), employer: () => text(b.employer, 200), location: () => text(b.location, 300), country: () => (b.country ? code(b.country) : null), skills: () => list(b.skills, 10), salary: () => text(b.salary, 200), apply_url: () => applyTo(b.apply_url), notes: () => text(b.notes, 10000),
        required_months: () => (b.required_months === null || b.required_months === '' ? null : Math.min(600, Math.max(0, Math.round(Number(b.required_months)) || 0))), work_mode: () => oneOf(b.work_mode, ['unknown', 'remote', 'hybrid', 'onsite'], 'work mode'), sponsorship: () => oneOf(b.sponsorship, ['offered', 'unclear', 'unavailable'], 'sponsorship value'),
        closes_on: () => date(b.closes_on), opening: () => oneOf(b.opening, ['open', 'closed', 'unverified'], 'status'),
      };
      const set = Object.keys(fields).filter((k) => b[k] !== undefined);
      if (set.length) {
        await t.q(`update app.jobs set ${set.map((k, i) => `${k} = $${i + 3}`).join(', ')}, owner_edited = (select array(select distinct unnest(owner_edited || $2::text[]))), updated_at = now() where id = $1`, [id, set.filter((k) => !['notes', 'opening'].includes(k)), ...set.map((k) => fields[k]())]);
        if (b.apply_url) await addSource(t, id, b.apply_url);
        if (set.some((k) => k !== 'notes')) await event(t, id, 'edited', { fields: set });
      }
    })],
    ['POST', '/jobs/:id/recheck', async ([id]) => { const j = await getJob(id); if (!/^https?:/.test(j.apply_url)) no('This job has no link to check.'); return { task: await enqueue(db, 'worker', 'listing', { url: j.apply_url, job_id: id }, id) }; }],
    ['POST', '/jobs/:id/compare', async ([id], b) => {
      await getJob(id);
      if ((await db.one(`select status from app.integrations where name = 'codex'`)).status !== 'connected') no('Sign in to Codex on the Connections page first.', 409);
      await db.tx(async (t) => {
        await t.q(`insert into app.comparisons (job_id, profile_id, profile_version, status) select $1, id, version, 'queued' from app.profiles where id = $2 on conflict (job_id, profile_id) do update set status = 'queued', error = null, at = now()`, [id, b.profile_id]);
        await enqueue(t, 'worker', 'compare', { job_id: id, profile_id: b.profile_id }, `${id}:${b.profile_id}`);
      });
    }],
    // Same vacancy on two pages: keep the job that is further along and move the other's links and history to it.
    ['POST', '/jobs/:id/merge', async ([id], b) => db.tx(async (t) => {
      const a = await getJob(id, t), o = await getJob(b.with, t);
      if (a.id === o.id) no('Pick two different jobs.');
      const [keep, drop] = STAGES.indexOf(o.stage) > STAGES.indexOf(a.stage) || (o.stage === a.stage && o.created_at < a.created_at) ? [o, a] : [a, o];
      if (await t.one(`select 1 from app.drafts where job_id = $1 and kind = 'application' and status = 'open'`, [drop.id]) && await t.one(`select 1 from app.drafts where job_id = $1 and kind = 'application' and status = 'open'`, [keep.id])) no('Both have an open application draft. Discard one first.', 409);
      for (const x of ['job_sources', 'events', 'drafts', 'tasks', 'threads']) await t.q(`update app.${x} set job_id = $1 where job_id = $2`, [keep.id, drop.id]);
      await t.q('update app.jobs set saved = saved or $2, possible_duplicate_of = null, updated_at = now() where id = $1', [keep.id, drop.saved]);
      await t.q('delete from app.jobs where id = $1', [drop.id]);
      await event(t, keep.id, 'merged', { title: drop.title, employer: drop.employer, stage: drop.stage });
      return { id: keep.id };
    })],
    ['POST', '/jobs/:id/not-duplicate', async ([id]) => { await db.q('update app.jobs set possible_duplicate_of = null where id = $1', [id]); }],

    ['POST', '/jobs/:id/drafts', async ([id], b) => db.tx(async (t) => {
      const job = await getJob(id, t), p = await people(t);
      const open = await t.one(`select id from app.drafts where job_id = $1 and kind = 'application' and status = 'open'`, [id]);
      if (open) return { id: open.id, existing: true };
      if (['applied', 'interview', 'offer'].includes(job.stage)) no('You have already applied to this job.', 409);
      const profile = p.profiles.find((x) => x.id === b.profile_id) || no('Pick a profile first.');
      const evidence = p.evidenceOf(profile);
      if (!evidence.length) no('This profile has no roles selected. Add some under Profiles & CVs.');
      const cmp = await t.one(`select result from app.comparisons where job_id = $1 and profile_id = $2 and status = 'done' and profile_version = $3`, [id, profile.id, profile.version]);
      const content = applicationContent({ job, profile, evidence, countryLabel: countryName(job.country), ai: cmp?.result, resumeFile: p.resumes.find((r) => r.profile_id === profile.id) });
      const d = await t.one(`insert into app.drafts (kind, job_id, profile_id, profile_version) values ('application', $1, $2, $3) returning id`, [id, profile.id, profile.version]);
      await addVersion(t, d.id, content, job.apply_url, cmp ? 'codex' : 'profile');
      await setStage(t, job, 'needs_approval');
      return d;
    })],
    ['POST', '/emails', async (_, b) => db.tx(async (t) => {
      const thread = b.thread_id ? (await t.one('select * from app.threads where id = $1', [b.thread_id])) || no('That conversation no longer exists.', 404) : null;
      const jobId = b.job_id || thread?.job_id || null, job = jobId ? await getJob(jobId, t) : null;
      if (!job && !thread) no('Start an email from a job or a conversation.');
      const last = thread && await t.one(`select * from app.messages where thread_id = $1 and direction = 'in' order by sent_at desc limit 1`, [thread.id]);
      const applied = job && (await t.one(`select at from app.events where job_id = $1 and kind = 'stage' and detail->>'to' = 'applied' order by at desc limit 1`, [job.id]))?.at;
      const me = await owner();
      const tpl = emailTemplate(b.template, { title: job?.title || thread?.subject || 'Your message', employer: job?.employer, owner: me.name, applied: applied && new Date(applied).toLocaleDateString('en', { day: 'numeric', month: 'long', timeZone: 'UTC' }) });
      const subject = thread ? `Re: ${thread.subject.replace(/^(re:\s*)+/i, '')}` : tpl.subject;
      const content = cleanEmail({ to: b.to || (last ? address(last.reply_to) || address(last.sender) : ''), subject, body: tpl.body });
      const d = await t.one(`insert into app.drafts (kind, job_id, thread_id) values ('email', $1, $2) returning id`, [jobId, thread?.id || null]);
      await addVersion(t, d.id, content, content.to, 'template');
      return d;
    })],
    ['GET', '/drafts/:id', async ([id]) => {
      const d = await getDraft(id), p = await people();
      const job = d.job_id ? await getJob(d.job_id) : null, thread = d.thread_id ? await db.one('select * from app.threads where id = $1', [d.thread_id]) : null;
      return { draft: d, job, thread, country: job ? p.country(job.country) || null : null, unconfirmed: await needsConfirming(d.current.content), warning: job ? sponsorshipWarning(job, p.country(job.country)) : null };
    }],
    ['POST', '/drafts/:id/versions', async ([id], b) => db.tx(async (t) => {
      const d = (await t.one('select * from app.drafts where id = $1 for update', [id])) || no('That draft no longer exists.', 404);
      const cur = await t.one('select * from app.draft_versions where draft_id = $1 and version = $2', [id, d.current_version]);
      if (b.based_on !== d.current_version) no('This draft was changed in another window. Reload to see the latest version.', 409);
      const job = d.job_id ? await getJob(d.job_id, t) : null;
      const content = d.kind === 'email' ? cleanEmail(b.content) : cleanApplication(b.content, cur.content), destination = d.kind === 'email' ? content.to : job.apply_url;
      if (fingerprint(content, destination) === cur.sha256) return { version: cur.version, sha256: cur.sha256, unchanged: true };
      await withdraw(t, id);
      return addVersion(t, id, content, destination, 'owner');
    })],
    ['POST', '/drafts/:id/discard', async ([id]) => db.tx(async (t) => {
      const d = (await t.one('select * from app.drafts where id = $1 for update', [id])) || no('That draft no longer exists.', 404);
      await withdraw(t, id);
      await t.q(`update app.drafts set status = 'discarded', updated_at = now() where id = $1`, [id]);
      const job = d.job_id && d.kind === 'application' ? await getJob(d.job_id, t) : null;
      if (job?.stage === 'needs_approval') await setStage(t, job, 'new');
    })],

    // One decision, tied to one version and one destination by fingerprint.
    ['POST', '/approvals', async (_, b) => {
      const d = await getDraft(b.draft_id), v = d.current;
      if (d.status !== 'open') no('This draft is already finished.', 409);
      if (b.version !== d.current_version || b.sha256 !== v.sha256) no('This is not the version you reviewed. Reload and check it again.', 409);
      if (d.kind === 'email') {
        const wrong = emailReady(v.content); if (wrong) no(wrong);
        const g = await db.one(`select * from app.integrations where name = 'gmail'`);
        if (g.status !== 'connected') no('Connect Gmail first. Your draft is saved.', 409);
        if (!g.detail.can_send) no('Sending is off. Turn it on under Connections. Your draft is saved.', 409);
      } else {
        const job = await getJob(d.job_id);
        if (!job.apply_url) no('Add where you apply first.');
        if (v.destination !== job.apply_url) no('Where you apply changed after this version. Save the draft again to use the new place.', 409);
        if (job.opening === 'closed') no('This opening is closed.', 409);
        const un = await needsConfirming(v.content);
        if (un.length) no(`Confirm these roles in your work history first: ${un.map((e) => `${e.role}, ${e.employer}`).join('; ')}.`, 409);
        const blank = v.content.answers.filter((a) => !a.a);
        if (blank.length && !b.accept_blank) no('Some questions have no answer yet.', 409, { blank: blank.map((a) => a.q) });
      }
      try {
        return await db.tx(async (t) => {
          const now = await t.one('select current_version, status from app.drafts where id = $1 for update', [d.id]);
          if (now.current_version !== b.version || now.status !== 'open') no('This draft changed while you were approving it. Check it again.', 409);
          const a = await t.one('insert into app.approvals (kind, draft_id, version, destination, sha256) values ($1, $2, $3, $4, $5) returning id, status', [d.kind, d.id, v.version, v.destination, v.sha256]);
          if (d.job_id) await event(t, d.job_id, d.kind === 'email' ? 'email_approved' : 'application_approved', { version: v.version, to: v.destination });
          return a;
        });
      } catch (e) {
        if (e.code === '23505') no('You have already approved this.', 409);
        throw e;
      }
    }],
    // Applications go in by hand on the employer's site. Applied is recorded only when the owner says it went through.
    ['POST', '/approvals/:id/outcome', async ([id], b) => db.tx(async (t) => {
      const a = (await t.one('select * from app.approvals where id = $1 for update', [id])) || no('That approval no longer exists.', 404);
      if (!['approved', 'unknown'].includes(a.status)) no('This has already been settled.', 409);
      const outcome = oneOf(b.outcome, ['done', 'unknown', 'failed'], 'result');
      if (a.kind === 'email' && (a.status !== 'unknown' || outcome === 'unknown')) no('Gmail reports the result of an email.', 409);
      const d = await t.one('select * from app.drafts where id = $1', [a.draft_id]);
      await t.q('update app.approvals set status = $2, receipt = $3, note = $4, finished_at = now() where id = $1', [id, outcome, text(b.receipt, 2000), a.kind === 'email' ? 'Settled by you.' : '']);
      if (outcome === 'done') await t.q(`update app.drafts set status = 'done', updated_at = now() where id = $1`, [a.draft_id]);
      if (!d.job_id) return;
      const job = await getJob(d.job_id, t);
      if (a.kind === 'email') return void (await event(t, job.id, outcome === 'done' ? 'email_sent' : 'email_failed', { to: a.destination, note: 'Settled by you.' }));
      await event(t, job.id, `application_${outcome}`, { receipt: text(b.receipt, 2000) });
      if (outcome === 'done') {
        await setStage(t, job, 'applied');
        const days = (await settings()).follow_up_days;
        if (days) await addTask(t, job.id, `Follow up with ${job.employer || 'the employer'}`, days);
      }
    })],
    ['POST', '/approvals/:id/withdraw', async ([id]) => { if (!(await db.run(`update app.approvals set status = 'invalidated', note = 'Withdrawn by you.', finished_at = now() where id = $1 and status = 'approved'`, [id]))) no('It is too late to withdraw this.', 409); }],
    ['POST', '/approvals/:id/reconcile', async ([id]) => ({ task: await enqueue(db, 'delivery', 'mail.reconcile', { approval_id: id }, id) })],

    ['GET', '/threads', async (_, __, q) => ({
      threads: await db.q(`select t.*, j.title as job_title, j.employer, j.country, j.stage, (select excerpt from app.messages m where m.thread_id = t.id order by sent_at desc limit 1) as last from app.threads t left join app.jobs j on j.id = t.job_id
        where t.link_state <> 'ignored' and ($1::text is null or j.country = $1 or (t.link_state = 'review' and exists (select 1 from app.jobs c where c.id = any(t.candidates) and c.country = $1))) order by t.last_message_at desc nulls last limit 500`, [scope(q)]),
      emails: await db.q(`select d.id, d.updated_at, d.thread_id, d.status, v.content->>'to' as "to", v.content->>'subject' as subject, j.title as job_title, j.employer, j.country, a.status as approval from app.drafts d join app.draft_versions v on v.draft_id = d.id and v.version = d.current_version left join app.jobs j on j.id = d.job_id
        left join lateral (select status from app.approvals where draft_id = d.id order by decided_at desc limit 1) a on true where d.kind = 'email' and d.status = 'open' and ($1::text is null or j.country = $1) order by d.updated_at desc`, [scope(q)]),
    })],
    ['GET', '/threads/:id', async ([id]) => {
      const t = (await db.one('select * from app.threads where id = $1', [id])) || no('That conversation no longer exists.', 404);
      await db.q('update app.threads set unread = false where id = $1', [id]);
      const [messages, job, candidates] = await Promise.all([db.q('select * from app.messages where thread_id = $1 order by sent_at', [id]), t.job_id ? getJob(t.job_id) : null, db.q('select id, title, employer, country, stage from app.jobs where id = any($1)', [t.candidates])]);
      return { thread: t, messages, job, candidates: t.candidates.map((c) => candidates.find((x) => x.id === c)).filter(Boolean) };
    }],
    ['POST', '/threads/:id/link', async ([id], b) => db.tx(async (t) => {
      const job = b.job_id ? await getJob(b.job_id, t) : null;
      await t.q(`update app.threads set job_id = $2, link_state = $3, link_reason = $4, candidates = '{}' where id = $1`, [id, job?.id || null, job ? 'linked' : b.ignore ? 'ignored' : 'review', job ? 'You linked this.' : '']);
      if (b.ignore) await t.q(`delete from app.messages where thread_id = $1`, [id]);
      if (job) await event(t, job.id, 'thread_linked', { thread: id });
    })],
    ['POST', '/mail/sync', async () => ({ task: await enqueue(db, 'delivery', 'mail.sync', {}, 'sync') })],
    ['POST', '/mail/disconnect', async () => { await db.q(`update app.approvals set status = 'invalidated', note = 'Gmail was disconnected.', finished_at = now() where kind = 'email' and status = 'approved'`); return { task: await enqueue(db, 'delivery', 'mail.disconnect', {}, 'off') }; }],
    ['POST', '/codex/:do', async ([what]) => ({ task: await enqueue(db, 'worker', `codex.${oneOf(what, ['login', 'logout', 'status'], 'action')}`, {}, what) })],

    ['GET', '/searches', async () => ({ searches: await db.q(`select id, filters, status, error, created_at, finished_at, result - 'suggestions' as result from app.searches order by created_at desc limit 20`) })],
    ['POST', '/searches', async (_, b) => {
      const pinned = (await db.q('select code from app.countries where pinned order by position')).map((r) => r.code);
      const countries = b.country ? [code(b.country)] : pinned;
      if (!countries.length) no('Add a country tab first.');
      const sources = list(b.sources).filter((s) => ['boards', 'gemini'].includes(s));
      if (!sources.length) no('Pick at least one place to search.');
      if (await db.one(`select 1 from app.searches where status in ('queued', 'running')`)) no('A search is already running.', 409);
      const profiles = await db.q('select id, titles from app.profiles where not archived');
      if (b.profile_id && !profiles.some((p) => p.id === b.profile_id)) no('Pick a valid profile.');
      if (!profiles.some((p) => p.titles.length && (!b.profile_id || p.id === b.profile_id))) no('Add target job titles to a profile first.');
      return db.tx(async (t) => {
        const s = await t.one('insert into app.searches (filters) values ($1) returning id', [JSON.stringify({ countries: countries.slice(0, 30), profile_id: b.profile_id || null, mode: b.mode ? oneOf(b.mode, ['remote', 'hybrid', 'onsite'], 'work mode') : null, sponsorship: Boolean(b.sponsorship), sources })]);
        await enqueue(t, 'worker', 'search', { search_id: s.id });
        return s;
      });
    }],
    ['GET', '/searches/:id', async ([id]) => (await db.one(`select id, filters, status, error, created_at, finished_at, result - 'suggestions' as result, jsonb_array_length(coalesce(result->'suggestions', '[]')) as suggestions from app.searches where id = $1`, [id])) || no('Not found.', 404)],
    ['GET', '/searches/:id/suggestions', async ([id]) => ({ html: ((await db.one('select result from app.searches where id = $1', [id]))?.result.suggestions || []).join('\n') })],

    ['PUT', '/countries/:code', async ([c], b) => {
      const k = code(c), pref = b.preferred_profile || null, status = oneOf(b.work_status || 'unknown', ['unknown', 'authorized', 'authorized_limited', 'needs_sponsorship'], 'work status');
      if (b.add) return void (await db.q(`insert into app.countries (code, position) values ($1, (select coalesce(max(position), 0) + 1 from app.countries)) on conflict (code) do update set pinned = true`, [k]));
      await db.q(`insert into app.countries (code, pinned, preferred_profile, work_status, work_note, work_status_on, position) values ($1, true, $2, $3, $4, case when $3 = 'unknown' then null else current_date end, (select coalesce(max(position), 0) + 1 from app.countries))
        on conflict (code) do update set preferred_profile = excluded.preferred_profile, work_status = excluded.work_status, work_note = excluded.work_note, work_status_on = excluded.work_status_on, updated_at = now()`, [k, pref, status, text(b.work_note, 1000)]);
    }],
    ['POST', '/countries/:code/unpin', async ([c]) => { await db.q('update app.countries set pinned = false where code = $1', [code(c)]); }],
    ['GET', '/visa', async () => ({ routes: await db.q('select * from app.visa_routes order by country, name') })],
    ['POST', '/visa', async (_, b) => db.one('insert into app.visa_routes (country, name, url, conditions, source_text, open_questions, reviewed_on) values ($1,$2,$3,$4,$5,$6,$7) returning id', visa(b))],
    ['PUT', '/visa/:id', async ([id], b) => (await db.one('update app.visa_routes set country=$2, name=$3, url=$4, conditions=$5, source_text=$6, open_questions=$7, reviewed_on=$8, updated_at=now() where id=$1 returning id', [id, ...visa(b)])) || no('Not found.', 404)],
    ['DELETE', '/visa/:id', async ([id]) => { await db.q('delete from app.visa_routes where id = $1', [id]); }],

    ['POST', '/evidence', (_, b) => putEvidence(null, b)],
    ['PUT', '/evidence/:id', ([id], b) => putEvidence(id, b)],
    ['DELETE', '/evidence/:id', async ([id]) => { await db.q('update app.evidence set archived = true, updated_at = now() where id = $1', [id]); await db.q('update app.profiles set version = version + 1 where id in (select profile_id from app.profile_evidence where evidence_id = $1)', [id]); }],
    ['POST', '/profiles', (_, b) => putProfile(null, b)],
    ['PUT', '/profiles/:id', ([id], b) => putProfile(id, b)],
    ['DELETE', '/profiles/:id', async ([id]) => { await db.q('update app.profiles set archived = true where id = $1', [id]); await db.q('update app.countries set preferred_profile = null where preferred_profile = $1', [id]); }],
    ['POST', '/profiles/:id/resume', async ([id], b, q, { pdf }) => {
      if (!pdf || b.subarray(0, 5).toString() !== '%PDF-') no('Upload a PDF file.', 415);
      if (!(await db.one('select 1 from app.profiles where id = $1 and not archived', [id]))) no('That profile no longer exists.', 404);
      const row = await db.one('insert into app.resume_files (profile_id, filename, sha256, bytes) values ($1, $2, $3, $4) returning id', [id, (text(q.get('name'), 150).replace(/[/\\]/g, '_') || 'resume.pdf'), crypto.createHash('sha256').update(b).digest('hex'), b.length]);
      await fs.writeFile(path.join(filesDir, `${row.id}.pdf`), b, { mode: 0o600, flag: 'wx' });
      return row;
    }],
    ['GET', '/resumes/:id', async ([id]) => { const r = (await db.one('select * from app.resume_files where id = $1', [id])) || no('Not found.', 404); return { file: await fs.readFile(path.join(filesDir, `${r.id}.pdf`)), filename: r.filename }; }],

    ['POST', '/tasks', async (_, b) => db.one('insert into app.tasks (job_id, title, due_on) values ($1, $2, $3) returning id', [b.job_id || null, text(b.title, 300) || no('Say what to do.'), date(b.due_on) || no('Pick a date.')])],
    ['PATCH', '/tasks/:id', async ([id], b) => {
      if (b.done !== undefined) await db.q('update app.tasks set done_at = $2 where id = $1', [id, b.done ? new Date() : null]);
      if (b.due_on) await db.q('update app.tasks set due_on = $2 where id = $1', [id, date(b.due_on)]);
    }],
  ].map(([m, p, fn]) => [m, new RegExp(`^${p.replace(/:\w+/g, '([^/]+)')}$`), fn]);
  const visa = (b) => [code(b.country), text(b.name, 200) || no('Name the route.'), link(b.url) || no('Add the government page link.'), text(b.conditions, 5000), text(b.source_text, 10000), text(b.open_questions, 5000), date(b.reviewed_on)];

  return async (method, p, query, body, extra) => {
    for (const [m, re, fn] of routes) {
      const hit = m === method && p.match(re);
      if (hit) return fn(hit.slice(1).map(decodeURIComponent), body, query, extra);
    }
    return no('Not found.', 404);
  };
}
