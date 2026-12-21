import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startDb, startWeb, drain } from './helpers.mjs';
import { createWorker } from '../../server/worker.mjs';

let db, web;
before(async () => { db = await startDb(); web = await startWeb(db); }, { timeout: 60000 });
after(async () => { await web?.close(); await db?.stop(); });
const ids = {};

test('nothing is served without the owner', async () => {
  for (const p of ['/api/state', '/api/jobs', '/connections/gmail/start']) assert.ok([401, 303].includes((await web.call('GET', p)).status), p);
  assert.equal((await web.call('POST', '/api/sign-in', { password: 'nope' })).status, 401);
  assert.equal((await web.signIn()).status, 200);
  assert.equal((await web.call('GET', '/api/state')).status, 200);
});
test('requests from other sites and other hosts are refused', async () => {
  assert.equal((await web.call('POST', '/api/tasks', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await web.call('POST', '/api/tasks', {}, { 'content-type': 'text/plain' })).status, 415);
  const http = await import('node:http');
  const code = await new Promise((r) => http.get({ host: '127.0.0.1', port: web.port, path: '/', headers: { host: 'evil.example' } }, (x) => { x.resume(); r(x.statusCode); }));
  assert.equal(code, 421);
  for (const p of ['/../package.json', '/..%2f..%2fetc%2fpasswd.txt', '/shared/..%2fserver%2fweb.mjs', '/shared/../server/web.mjs']) assert.equal((await web.call('GET', p)).status, 404, p);
});
test('each service can reach only its own records', async () => {
  await assert.rejects(db.worker.q('select * from app.messages'), /permission denied/);
  await assert.rejects(db.worker.q('select * from app.approvals'), /permission denied/);
  await assert.rejects(db.worker.q('select * from app.sessions'), /permission denied/);
  await assert.rejects(db.worker.q('select * from delivery.credentials'), /permission denied/);
  await assert.rejects(db.web.q('select * from delivery.credentials'), /permission denied/);
  await assert.rejects(db.delivery.q(`insert into app.approvals (kind, draft_id, version, destination, sha256) values ('email', gen_random_uuid(), 1, 'x', 'x')`), /permission denied/);
  await assert.rejects(db.backup.q('delete from app.jobs'), /permission denied/);
});
test('history, profiles and countries', async () => {
  const role = { employer: 'Cedar Stack', role: 'Software engineer', kind: 'work', starts_on: '2019-01', ends_on: '2025-03', skills: ['Java', 'Spring Boot', 'SQL', 'AWS', 'Docker'], proof: 'Built Java services.' };
  ids.role = (await web.ok('POST', '/evidence', role)).id;
  ids.profile = (await web.ok('POST', '/profiles', { name: 'Software engineering', titles: ['software engineer'], summary: 'I build Java services.', evidence: [ids.role] })).id;
  await web.ok('PUT', '/countries/US', { add: true }); await web.ok('PUT', '/countries/AT', { add: true });
  await web.ok('PUT', '/countries/US', { work_status: 'needs_sponsorship', preferred_profile: ids.profile });
  assert.equal((await web.call('PUT', '/api/countries/QQ', { add: true })).status, 422);
  const s = await web.ok('GET', '/state');
  assert.deepEqual(s.countries.map((c) => c.code), ['US', 'AT']); assert.equal(s.profiles[0].experience, '6 years 3 months of work');
});
test('a known job updates in place and keeps its bookmark', async () => {
  const listing = { title: 'Senior Software Engineer', employer: 'Orbitlane', location: 'San Francisco, CA', description: 'Requirements: Java, Spring Boot, SQL, AWS, Docker. 5+ years of experience. We cannot sponsor visas.', apply_url: 'https://boards.greenhouse.io/orbitlane/jobs/7654321', opening: 'open' };
  const w = createWorker(db.worker, { open: async (url) => ({ opening: 'open', note: 'ok', url, listing }) });
  for (const url of ['https://boards.greenhouse.io/orbitlane/jobs/7654321', 'https://job-boards.greenhouse.io/orbitlane/jobs/7654321?gh_src=abc']) { await web.ok('POST', '/jobs', { url }); await drain(db.worker, 'worker', w.handlers); }
  let { jobs } = await web.ok('GET', '/jobs');
  assert.equal(jobs.length, 1); ids.job = jobs[0].id;
  assert.equal(jobs[0].country, 'US'); assert.equal(jobs[0].fit.total, 100); assert.match(jobs[0].warning, /excludes/);
  await web.ok('PATCH', `/jobs/${ids.job}`, { saved: true, title: 'Senior Software Engineer (Java)' });
  await web.ok('POST', `/jobs/${ids.job}/recheck`); await drain(db.worker, 'worker', w.handlers);
  ({ jobs } = await web.ok('GET', '/jobs?country=US'));
  assert.equal(jobs.length, 1); assert.equal(jobs[0].saved, true); assert.equal(jobs[0].title, 'Senior Software Engineer (Java)');
  assert.equal((await web.ok('GET', '/jobs?country=AT')).jobs.length, 0);
});
test('a board copy merges, a second employer posting stays separate and is flagged', async () => {
  const base = { title: 'Business Analyst', employer: 'Prismwell', location: 'Bengaluru, India', description: 'SQL, Excel' };
  const add = (url) => web.ok('POST', '/jobs', { ...base, url });
  const a = await add('https://careers.prismwell.example/1');
  assert.equal((await add('https://www.linkedin.com/jobs/view/4011111111')).id, a.id);
  const b = await add('https://careers.prismwell.example/2');
  assert.notEqual(b.id, a.id); assert.equal(b.possibleDuplicate, true);
  await web.ok('PATCH', `/jobs/${b.id}`, { saved: true });
  const m = await web.ok('POST', `/jobs/${b.id}/merge`, { with: a.id });
  const j = await web.ok('GET', `/jobs/${m.id}`); assert.equal(j.sources.length, 3); assert.equal(j.job.saved, true);
});
test('two finds at once make one job', async () => {
  const j = { title: 'Racer', employer: 'Fast', location: 'Vienna', description: '', url: 'https://fast.example/1' };
  await Promise.all(Array.from({ length: 5 }, () => web.ok('POST', '/jobs', j)));
  assert.equal((await db.admin.one(`select count(*)::int n from app.jobs where title = 'Racer'`)).n, 1);
});
test('an application needs confirmed facts, answered or accepted blanks, and the reviewed version', async () => {
  const d = await web.ok('POST', `/jobs/${ids.job}/drafts`, { profile_id: ids.profile });
  assert.equal((await web.ok('POST', `/jobs/${ids.job}/drafts`, { profile_id: ids.profile })).id, d.id);
  ids.draft = d.id;
  let v = (await web.ok('GET', `/drafts/${d.id}`)).draft;
  assert.ok(v.current.content.answers.filter((a) => a.legal).every((a) => a.a === ''));
  const approve = (x = {}) => web.call('POST', '/api/approvals', { draft_id: d.id, version: v.current_version, sha256: v.current.sha256, ...x });
  let r = await approve(); assert.equal(r.status, 409); assert.match(r.body.error, /Confirm these roles/);
  const e = (await web.ok('GET', '/state')).evidence[0];
  await web.ok('PUT', `/evidence/${e.id}`, { ...e, confirmed: true });
  r = await approve(); assert.equal(r.status, 409); assert.equal(r.body.blank.length, 3);
  const old = v;
  await web.ok('POST', `/drafts/${d.id}/versions`, { based_on: 1, content: { ...v.current.content, summary: 'Edited.' } });
  r = await web.call('POST', '/api/approvals', { draft_id: d.id, version: 1, sha256: old.current.sha256, accept_blank: true }); assert.equal(r.status, 409);
  assert.equal((await web.call('POST', `/api/drafts/${d.id}/versions`, { based_on: 1, content: v.current.content })).status, 409);
  v = (await web.ok('GET', `/drafts/${d.id}`)).draft;
  const clicks = await Promise.all([approve({ accept_blank: true }), approve({ accept_blank: true }), approve({ accept_blank: true })]);
  assert.deepEqual(clicks.map((c) => c.status).sort(), [200, 409, 409]);
  ids.approval = clicks.find((c) => c.status === 200).body.id;
});
test('editing after approval withdraws it; only a recorded outcome means Applied', async () => {
  let v = (await web.ok('GET', `/drafts/${ids.draft}`)).draft;
  await web.ok('POST', `/drafts/${ids.draft}/versions`, { based_on: v.current_version, content: { ...v.current.content, summary: 'Edited again.' } });
  v = (await web.ok('GET', `/drafts/${ids.draft}`)).draft; assert.equal(v.approvals[0].status, 'invalidated');
  assert.equal((await web.call('POST', `/api/approvals/${ids.approval}/outcome`, { outcome: 'done' })).status, 409);
  const a = await web.ok('POST', '/approvals', { draft_id: ids.draft, version: v.current_version, sha256: v.current.sha256, accept_blank: true });
  assert.equal((await web.ok('GET', `/jobs/${ids.job}`)).job.stage, 'needs_approval');
  await web.ok('POST', `/approvals/${a.id}/outcome`, { outcome: 'unknown' });
  assert.equal((await web.ok('GET', '/dashboard')).unclear.length, 1);
  await web.ok('POST', `/approvals/${a.id}/outcome`, { outcome: 'done', receipt: 'Ref 55' });
  const j = await web.ok('GET', `/jobs/${ids.job}`);
  assert.equal(j.job.stage, 'applied'); assert.equal(j.tasks.length, 1); assert.equal((await web.call('POST', `/api/approvals/${a.id}/outcome`, { outcome: 'done' })).status, 409);
  assert.equal((await web.call('POST', `/api/jobs/${ids.job}/drafts`, { profile_id: ids.profile })).status, 409);
});
test('history cannot be rewritten; closing clears reminders and reopening keeps events', async () => {
  await assert.rejects(db.web.q(`update app.events set detail = '{}' where job_id = $1`, [ids.job]), /cannot be changed/);
  await assert.rejects(db.web.q(`update app.draft_versions set content = '{}'`), /cannot be changed/);
  const before = (await web.ok('GET', `/jobs/${ids.job}`)).events.length;
  await web.ok('PATCH', `/jobs/${ids.job}`, { stage: 'closed' }); await web.ok('PATCH', `/jobs/${ids.job}`, { stage: 'interview' });
  const j = await web.ok('GET', `/jobs/${ids.job}`); assert.equal(j.events.length, before + 2); assert.ok(j.tasks.every((t) => t.done_at));
});
test('search: boards and Gemini, duplicates, closed pages, wrong country, limits', async () => {
  const desc = 'Java, SQL. We offer visa sponsorship.';
  const page = { 'https://a.example/1': { opening: 'open', url: 'https://a.example/1', listing: { title: 'Software Engineer', employer: 'A', location: 'Vienna, Austria', description: desc } }, 'https://a.example/2': { opening: 'closed', url: 'x' },
    'https://a.example/3': { opening: 'open', url: 'https://a.example/3', listing: { title: 'Software Engineer', employer: 'C', location: 'Paris, France', description: desc } }, 'https://a.example/4': { opening: 'unverified', url: 'https://a.example/4', page: { title: 'Other', text: 'nothing here' } }, 'https://a.example/5': { opening: 'unverified', note: '403', url: 'https://a.example/5' } };
  const calls = [];
  const w = createWorker(db.worker, { geminiKey: () => 'k', geminiModel: 'm', open: async (u) => page[u], board: async (b) => { if (b.slug === 'stripe') throw new Error('board not found'); return b.slug === 'gitlab' ? [{ title: 'Software Engineer, Backend', employer: 'GitLab', location: 'Remote, Austria', description: desc, apply_url: 'https://boards.greenhouse.io/gitlab/jobs/1111111', posted_on: '2026-12-01' }, { title: 'Chef', location: 'Austria', description: 'x', apply_url: 'https://x.example/9' }] : []; },
    gemini: async (p) => { calls.push(p); return { jobs: Object.keys(page).map((url, i) => ({ url, title: 'Software Engineer', employer: `E${i}` })), queries: ['q'], citations: [], suggestions: '<b>s</b>' }; } });
  await web.ok('PUT', '/settings', { gemini_daily_limit: 1 });
  const s = await web.ok('POST', '/searches', { country: 'AT', sources: ['boards', 'gemini'] });
  assert.equal((await web.call('POST', '/api/searches', { sources: ['boards'] })).status, 409);
  await drain(db.worker, 'worker', w.handlers);
  const r = await web.ok('GET', `/searches/${s.id}`);
  assert.equal(r.status, 'partial'); assert.deepEqual(r.result.countries.AT, { added: 3, known: 0, skipped: 3, unverified: 1 }); assert.match(r.result.notes[0], /stripe/);
  assert.ok(!JSON.stringify(calls).includes('Cedar'));
  const again = await web.ok('POST', '/searches', { country: 'AT', sources: ['boards', 'gemini'] }); await drain(db.worker, 'worker', w.handlers);
  const r2 = await web.ok('GET', `/searches/${again.id}`); assert.equal(r2.result.countries.AT.added, 0); assert.equal(r2.result.countries.AT.known, 1); assert.equal(calls.length, 1); assert.match(r2.result.notes.join(), /limit of 1/);
});
test('Codex: signed out is reported, unsupported wording is dropped, wording reaches the draft', async () => {
  const job = (await web.ok('POST', '/jobs', { title: 'Software Engineer', employer: 'Zed', location: 'Linz', description: 'Java SQL', url: 'https://z.example/1' })).id;
  assert.equal((await web.call('POST', `/api/jobs/${job}/compare`, { profile_id: ids.profile })).status, 409);
  let answer = { status: 401, body: { error: 'Codex is signed out.' } };
  const seen = [];
  const w = createWorker(db.worker, { codexUrl: 'http://c', fetchImpl: async (u, o) => { seen.push(o.body); return new Response(JSON.stringify(answer.body), { status: answer.status }); } });
  const go = async () => { await db.admin.q(`update app.integrations set status = 'connected' where name = 'codex'`); await web.ok('POST', `/jobs/${job}/compare`, { profile_id: ids.profile }); await drain(db.worker, 'worker', w.handlers); return (await web.ok('GET', `/jobs/${job}`)).comparisons[0]; };
  assert.equal((await go()).status, 'failed'); assert.equal((await db.admin.one(`select status from app.integrations where name = 'codex'`)).status, 'needs_reconnect');
  answer = { status: 200, body: { explanation: 'ok', skills: [], gaps: [], summary: 'I build Java services. I managed 50 people.', facts: [{ evidence_id: ids.role, text: 'I built Java services for years.' }] } };
  const c = await go(); assert.equal(c.result.summary, 'I build Java services.'); assert.equal(c.result.dropped.length, 1);
  assert.ok(!seen.join('').includes('needs_sponsorship')); assert.ok(!seen.join('').includes('Test Owner'));
  const d = await web.ok('POST', `/jobs/${job}/drafts`, { profile_id: ids.profile });
  assert.equal((await web.ok('GET', `/drafts/${d.id}`)).draft.current.content.facts[0].text, 'I built Java services for years.');
  await web.ok('POST', `/drafts/${d.id}/discard`); assert.equal((await web.ok('GET', `/jobs/${job}`)).job.stage, 'new');
});
test('résumé files, password change and lock-out', async () => {
  const r = await web.call('POST', `/api/profiles/${ids.profile}/resume?name=..%2Fcv.pdf`, Buffer.from('%PDF-1.4 x'), { 'content-type': 'application/pdf' });
  assert.equal(r.status, 200); const f = await web.call('GET', `/api/resumes/${r.body.id}`); assert.match(f.body, /^%PDF/); assert.ok(!f.headers.get('content-disposition').includes('/'));
  assert.equal((await web.call('POST', `/api/profiles/${ids.profile}/resume?name=a`, Buffer.from('MZ'), { 'content-type': 'application/pdf' })).status, 415);
  assert.equal((await web.call('PUT', '/api/password', { current: 'x', next: 'long enough password' })).status, 403);
  assert.equal((await web.call('PUT', '/api/password', { current: 'correct horse battery', next: 'another long password' })).status, 200);
  assert.equal((await web.call('GET', '/api/state')).status, 200);
  for (let i = 0; i < 10; i++) await web.call('POST', '/api/sign-in', { password: 'bad' });
  assert.equal((await web.call('POST', '/api/sign-in', { password: 'another long password' })).status, 429);
  await web.ok('POST', '/sign-out'); assert.equal((await web.call('GET', '/api/state')).status, 401);
});
test('imported copies become one job that keeps its furthest stage and stays visible', async () => {
  const { importJobOps } = await import('../../server/import-job-ops.mjs');
  const job = (id, x) => ({ id, source: 'manual', title: 'Platform Engineer', employer: 'Quillmark', location: 'Remote, USA', job_url: `https://job-ops.local/manual/${id}`, job_description: 'Java and SQL. '.repeat(20), status: 'ready', discovered_at: '2026-11-01', ...x });
  const w = { name: 'USA', terms: '[]', resume: null, notes: [], tasks: [], events: [{ application_id: 'c', from_stage: null, to_stage: 'applied', occurred_at: '2026-11-03' }], jobs: [job('a', { status: 'skipped' }), job('b'), job('c', { status: 'applied', applied_at: '2026-11-03' }), job('d', { job_description: 'A different team, with Go and Kafka. '.repeat(10) })] };
  const first = await importJobOps(db.web, [w]); assert.equal(first.failed, 0); assert.equal(first.jobs, 2); assert.equal(first.merged, 2);
  const again = await importJobOps(db.web, [w]); assert.equal(again.already, 4); assert.equal(again.jobs, 0);
  const rows = await db.admin.q(`select stage, dismissed, apply_url, possible_duplicate_of from app.jobs where employer = 'Quillmark' order by stage`);
  assert.deepEqual(rows.map((r) => [r.stage, r.dismissed, r.apply_url]), [['applied', false, ''], ['new', false, '']]); assert.ok(rows[1].possible_duplicate_of);
  assert.equal((await db.admin.q(`select 1 from app.job_sources where url like '%job-ops.local%'`)).length, 0);
});
