import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startDb, startWeb, fakeGoogle, drain } from './helpers.mjs';
import { createDelivery } from '../../server/delivery.mjs';

let db, web, g, d, job;
const make = () => createDelivery(db.delivery, { sealKey: Buffer.alloc(32, 3), google: g.options });
const run = () => drain(db.delivery, 'delivery', d.handlers);
const gmail = () => db.admin.one(`select * from app.integrations where name = 'gmail'`);
before(async () => {
  db = await startDb(); g = await fakeGoogle(); web = await startWeb(db); await web.signIn(); d = make();
  job = (await web.ok('POST', '/jobs', { title: 'Java Developer', employer: 'Orbitlane', location: 'Vienna', url: 'https://boards.greenhouse.io/orbitlane/jobs/7654321' })).id;
}, { timeout: 60000 });
after(async () => { await web?.close(); await g?.close(); await db?.stop(); });

const connect = async () => {
  const r = await web.call('GET', '/connections/gmail/start?send=1'), to = new URL(r.headers.get('location'));
  assert.equal(to.host, 'accounts.google.com');
  await web.call('GET', `/connections/gmail/callback?code=abc&state=${to.searchParams.get('state')}`); await run();
  return to;
};
const email = async (body = 'Is sponsorship available?', x = {}) => {
  const { id } = await web.ok('POST', '/emails', { job_id: job, to: 'r@orbitlane.com', template: 'sponsorship', ...x });
  const v = (await web.ok('GET', `/drafts/${id}`)).draft;
  const n = await web.ok('POST', `/drafts/${id}/versions`, { based_on: 1, content: { ...v.current.content, body } });
  return { id, ...n };
};
const approve = (e) => web.call('POST', '/api/approvals', { draft_id: e.id, version: e.version, sha256: e.sha256 });
const statusOf = async (e) => (await web.ok('GET', `/drafts/${e.id}`)).draft.approvals[0];

test('connecting needs a matching state; tokens are stored sealed', async () => {
  await web.call('GET', '/connections/gmail/callback?code=abc&state=forged'); await run();
  assert.equal((await gmail()).status, 'not_connected');
  g.add('m0', 'private', { subject: 'Your bank statement', from: 'bank@example.com' });
  g.add('m1', 't1', { labels: ['INBOX', 'L1'], subject: 'Re job 7654321', text: 'About req 7654321' });
  g.add('m2', 't2', { labels: ['INBOX', 'L1'], subject: 'Your application', from: 'Orbitlane <no-reply@greenhouse.io>' });
  await connect();
  assert.equal((await gmail()).status, 'connected');
  const c = await db.admin.one('select sealed from delivery.credentials'); assert.ok(!c.sealed.includes('rt') || !Buffer.from(c.sealed, 'base64').toString().includes('refresh_token'));
  assert.equal((await db.admin.one(`select payload::text p from app.work_queue where kind = 'mail.connect' order by id desc limit 1`)).p, '{}');
});
test('unrelated mail is never opened; unclear mail waits for the owner', async () => {
  assert.ok(!g.opened.includes('private'));
  const { threads } = await web.ok('GET', '/threads');
  const by = Object.fromEntries(threads.map((t) => [t.id, t]));
  assert.equal(by.t1.link_state, 'linked'); assert.equal(by.t1.job_id, job); assert.equal(by.t2.link_state, 'review'); assert.deepEqual(by.t2.candidates, [job]);
  await web.ok('POST', '/threads/t2/link', { job_id: job });
});
test('new replies arrive once, also without the label when the thread is linked', async () => {
  g.add('m3', 't2', { text: 'Can you talk on Friday?', from: 'Orbitlane <no-reply@greenhouse.io>', replyTo: 'Ann <ann@orbitlane.com>' }); g.add('m4', 'private2', { text: 'secret' });
  await d.sync(); await d.sync();
  const t = await web.ok('GET', '/threads/t2'); assert.equal(t.messages.length, 2); assert.ok(!g.opened.includes('private2'));
});
test('an expired cursor rebuilds the filtered view', async () => {
  g.add('m5', 't3', { labels: ['L1'], subject: 'Hello from nowhere', from: 'x@unknown.example' }); g.oldest = g.history + 1; g.log = [];
  await d.sync(); assert.equal((await gmail()).status, 'connected');
  assert.ok((await web.ok('GET', '/threads')).threads.some((t) => t.id === 't3')); assert.ok(!g.opened.includes('private')); g.oldest = 0;
});
test('an approved email goes out once, exactly as approved', async () => {
  const e = await email(), clicks = await Promise.all([approve(e), approve(e)]);
  assert.deepEqual(clicks.map((c) => c.status).sort(), [200, 409]);
  await Promise.all([d.sendOne(), make().sendOne()]); await d.sendOne();
  assert.equal(g.sent.length, 1); assert.equal(g.sent[0].headers.To, 'r@orbitlane.com'); assert.equal(g.sent[0].text, 'Is sponsorship available?');
  const a = await statusOf(e); assert.equal(a.status, 'done'); assert.ok(a.provider_id); assert.equal((await approve(e)).status, 409);
});
test('a reply stays in its thread', async () => {
  const { id } = await web.ok('POST', '/emails', { thread_id: 't2', template: 'interview' });
  const v = (await web.ok('GET', `/drafts/${id}`)).draft; assert.equal(v.current.content.to, 'ann@orbitlane.com'); assert.equal(v.current.content.subject, 'Re: Your application');
  assert.match((await approve({ id, version: 1, sha256: v.current.sha256 })).body.error, /brackets/);
  const n = await web.ok('POST', `/drafts/${id}/versions`, { based_on: 1, content: { ...v.current.content, body: 'Friday works.' } });
  await approve({ id, ...n }); await d.sendOne();
  assert.equal(g.sent.at(-1).threadId, 't2'); assert.equal(g.sent.at(-1).headers['In-Reply-To'], '<m3@mail>');
});
test('editing after approval stops the send', async () => {
  const e = await email('First'); await approve(e); const n = g.sent.length;
  await web.ok('POST', `/drafts/${e.id}/versions`, { based_on: e.version, content: { to: 'r@orbitlane.com', subject: 'x', body: 'Second' } });
  await d.sendOne(); assert.equal(g.sent.length, n); assert.equal((await statusOf(e)).status, 'invalidated');
});
test('a tampered draft is refused', async () => {
  const e = await email('Real'); await approve(e); const n = g.sent.length;
  await db.admin.q('alter table app.draft_versions disable trigger versions_fixed');
  await db.admin.q(`update app.draft_versions set content = jsonb_set(content, '{body}', '"Fake"') where draft_id = $1 and version = $2`, [e.id, e.version]);
  await db.admin.q('alter table app.draft_versions enable trigger versions_fixed');
  await d.sendOne(); assert.equal(g.sent.length, n); assert.equal((await statusOf(e)).status, 'failed');
});
test('no answer, but it was sent: found in Sent, not sent again', async () => {
  for (const mode of ['hang-sent', 'error-sent']) {
    g.mode = mode; const n = g.sent.length, e = await email(`Unique ${mode}`); await approve(e); await d.sendOne(); g.mode = 'ok'; await d.sendOne();
    assert.equal(g.sent.length, n + 1, mode); const a = await statusOf(e); assert.equal(a.status, 'done'); assert.match(a.note, /Sent folder/);
  }
});
test('no answer and nothing in Sent: held for the owner, never retried', async () => {
  g.mode = 'hang-lost'; const n = g.sent.length, e = await email('Lost one'); await approve(e); await d.sendOne(); g.mode = 'ok'; await d.sendOne();
  assert.equal(g.sent.length, n); assert.equal((await statusOf(e)).status, 'unknown'); assert.equal((await approve(e)).status, 409);
  await web.ok('POST', `/approvals/${(await statusOf(e)).id}/reconcile`); await run(); assert.equal((await statusOf(e)).status, 'unknown');
  await web.ok('POST', `/approvals/${(await statusOf(e)).id}/outcome`, { outcome: 'failed' });
  assert.equal((await approve(e)).status, 200); await d.sendOne(); assert.equal(g.sent.length, n + 1);
});
test('a stop in the middle of sending is treated as unclear', async () => {
  const e = await email('Crash'); await approve(e); await db.admin.q(`update app.approvals set status = 'executing', executing_at = now() where draft_id = $1`, [e.id]);
  const n = g.sent.length; await make().start(); await d.sendOne(); assert.equal(g.sent.length, n); assert.equal((await statusOf(e)).status, 'unknown');
});
test('a refusal is final and an old approval expires', async () => {
  g.mode = 'refuse'; const e = await email('No'); await approve(e); await d.sendOne(); g.mode = 'ok'; assert.equal((await statusOf(e)).status, 'failed');
  const o = await email('Old'); await approve(o); await db.admin.q(`update app.approvals set decided_at = now() - interval '2 days' where draft_id = $1`, [o.id]);
  const n = g.sent.length; await d.sendOne(); assert.equal(g.sent.length, n); assert.equal((await statusOf(o)).status, 'invalidated');
});
test('an expired sign-in pauses Gmail only, keeps drafts and asks to reconnect', async () => {
  const e = await email('Later'); g.refresh = 'expired'; d = make(); await d.sync();
  assert.equal((await gmail()).status, 'needs_reconnect'); assert.equal((await approve(e)).status, 409);
  assert.equal((await web.ok('GET', `/drafts/${e.id}`)).draft.status, 'open'); assert.equal((await web.call('GET', '/api/dashboard')).status, 200);
  g.refresh = 'ok'; await connect(); assert.equal((await gmail()).status, 'connected'); assert.equal((await approve(e)).status, 200);
});
test('read-only permission cannot send, and disconnecting removes the credentials', async () => {
  const all = g.scope; g.scope = 'https://www.googleapis.com/auth/gmail.readonly'; await connect();
  assert.match((await approve(await email('x'))).body.error, /Sending is off/); g.scope = all;
  await web.ok('POST', '/mail/disconnect'); await run();
  assert.ok(g.revoked); assert.equal((await db.admin.q('select * from delivery.credentials')).length, 0); assert.equal((await gmail()).status, 'not_connected');
});
