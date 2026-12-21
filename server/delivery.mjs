// The only service that can reach Gmail. It syncs hiring mail in, and sends an email only when an approval exists for
// that exact version and recipient. Each approval is claimed once; an unclear result is checked, never resent.
import fs from 'node:fs';
import { createDb, readSecret } from './lib/db.mjs';
import { serve, setIntegration } from './lib/queue.mjs';
import { createGoogle, seal, unseal, readMessage, mime, sameText, address, READ, SEND } from './lib/gmail.mjs';
import { matchThread } from './lib/mail-match.mjs';
import { fingerprint, emailReady } from './lib/drafts.mjs';
import { event } from './lib/jobs.mjs';

export const APPROVAL_HOURS = 24;

export function createDelivery(db, { sealKey, google: options = {}, days = 120 } = {}) {
  const load = async () => { const r = await db.one(`select sealed from delivery.credentials where name = 'gmail'`); return r && JSON.parse(unseal(r.sealed, sealKey)); };
  const store = (v) => db.q(`insert into delivery.credentials (name, sealed) values ('gmail', $1) on conflict (name) do update set sealed = excluded.sealed, updated_at = now()`, [seal(JSON.stringify(v), sealKey)]);
  const google = createGoogle({ ...options, load, store });
  const gmail = () => db.one(`select * from app.integrations where name = 'gmail'`);
  const lost = (e) => setIntegration(db, 'gmail', 'needs_reconnect', e.message);

  async function connect({ code }) {
    try {
      const { scopes } = await google.exchange(code);
      if (!scopes.includes(READ)) throw new Error('Permission to read mail was not given.');
      const me = await google.call('/profile');
      await db.q('update delivery.sync_state set history_id = null, label_id = null where id = 1');
      await setIntegration(db, 'gmail', 'connected', 'Connected', { address: me.emailAddress, can_send: scopes.includes(SEND) });
    } catch (e) { return lost(e); }
    await sync();
  }
  async function disconnect() {
    await google.revoke();
    await db.q('delete from delivery.credentials');
    await db.q('delete from delivery.sync_state');
    await setIntegration(db, 'gmail', 'not_connected', 'Disconnected', {});
  }

  async function saveThread(id, me) {
    const raw = await google.call(`/threads/${id}?format=full`);
    const messages = (raw.messages || []).filter((m) => !(m.labelIds || []).some((l) => l === 'DRAFT' || l === 'TRASH')).map((m) => readMessage(m, me));
    if (!messages.length) return false;
    messages.sort((a, b) => a.sent_at - b.sent_at);
    const known = await db.one('select * from app.threads where id = $1', [id]);
    let match = null;
    if (!known || known.link_state === 'review') {
      const jobs = await db.q(`select j.id, j.title, j.employer, j.stage, coalesce(array_agg(split_part(s.source_key, ':', 3)) filter (where s.source_key is not null), '{}') || coalesce(array_agg(split_part(s.source_key, ':', 2)) filter (where s.source_key like 'linkedin:%' or s.source_key like 'indeed:%'), '{}') as refs
        from app.jobs j left join app.job_sources s on s.job_id = j.id where not j.dismissed group by j.id`);
      match = matchThread(messages, jobs);
    }
    const last = messages.at(-1), other = messages.findLast((m) => m.direction === 'in');
    return db.tx(async (t) => {
      await t.q(`insert into app.threads (id, job_id, link_state, link_reason, candidates, subject, counterpart, last_message_at, unread) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        on conflict (id) do update set subject = excluded.subject, counterpart = excluded.counterpart, last_message_at = excluded.last_message_at`,
      [id, match?.job_id || null, match?.state || 'review', match?.reason || '', match?.candidates || [], messages[0].subject, other?.sender || last.recipient, last.sent_at, true]);
      if (known?.link_state === 'review' && match) await t.q(`update app.threads set job_id = $2, link_state = $3, link_reason = $4, candidates = $5 where id = $1 and link_state = 'review'`, [id, match.job_id, match.state, match.reason, match.candidates]);
      let fresh = 0;
      for (const m of messages) {
        fresh += await t.run(`insert into app.messages (id, thread_id, direction, sender, recipient, subject, excerpt, rfc_message_id, refs, sent_at, reply_to) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict (id) do nothing`,
          [m.id, id, m.direction, m.sender, m.recipient, m.subject, m.excerpt, m.rfc_message_id, m.refs, m.sent_at, m.reply_to]);
      }
      if (fresh) {
        await t.q('update app.threads set unread = $2 where id = $1', [id, last.direction === 'in']);
        const job = (await t.one('select job_id from app.threads where id = $1', [id])).job_id;
        if (job && last.direction === 'in') await event(t, job, 'mail_in', { from: address(last.sender), subject: last.subject });
      }
      return fresh > 0;
    });
  }

  // Only the owner's hiring label and threads already linked to a job are ever opened.
  let syncing = null;
  const sync = () => (syncing ||= syncOnce().finally(() => { syncing = null; }));
  async function syncOnce() {
    const g = await gmail();
    if (g.status !== 'connected') return;
    const me = g.detail.address?.toLowerCase();
    const label = (await db.one(`select value from app.settings where key = 'gmail_label'`))?.value || 'Jobs';
    try {
      let st = await db.one('select * from delivery.sync_state where id = 1') || {};
      const id = (await google.call('/labels')).labels?.find((l) => l.name.toLowerCase() === label.toLowerCase())?.id || null;
      if (id !== st.label_id) st = { ...st, history_id: null };
      const linked = new Set((await db.q(`select id from app.threads where link_state = 'linked'`)).map((r) => r.id));
      const ignored = new Set((await db.q(`select id from app.threads where link_state = 'ignored'`)).map((r) => r.id));
      const threads = new Set();
      let next = null, full = false;
      if (st.history_id) {
        try {
          let page = '';
          do {
            const h = await google.call(`/history?startHistoryId=${st.history_id}&historyTypes=messageAdded&historyTypes=labelAdded&maxResults=500${page ? `&pageToken=${page}` : ''}`);
            for (const r of h.history || []) for (const c of [...(r.messagesAdded || []), ...(r.labelsAdded || [])]) {
              if (linked.has(c.message.threadId) || (id && ((c.message.labelIds || []).includes(id) || (c.labelIds || []).includes(id)))) threads.add(c.message.threadId);
            }
            next = h.historyId || next; page = h.nextPageToken || '';
          } while (page);
        } catch (e) {
          if (e.status !== 404) throw e;
          next = null; // The cursor is too old: rebuild the filtered view below.
        }
      }
      if (!next) {
        full = true;
        threads.clear();
        next = (await google.call('/profile')).historyId; // taken first, so mail arriving during the rebuild is seen next time
        let page = '';
        if (id) do {
          const l = await google.call(`/messages?labelIds=${encodeURIComponent(id)}&q=${encodeURIComponent(`newer_than:${days}d`)}&maxResults=200${page ? `&pageToken=${page}` : ''}`);
          for (const m of l.messages || []) threads.add(m.threadId);
          page = threads.size < 1000 ? l.nextPageToken || '' : '';
        } while (page);
        for (const t of linked) threads.add(t);
      }
      let fresh = 0;
      for (const t of threads) {
        if (ignored.has(t)) continue;
        try { if (await saveThread(t, me)) fresh++; } catch (e) { if (e.status !== 404) throw e; }
      }
      await db.q(`insert into delivery.sync_state (id, history_id, label_id, last_at, last_full_at) values (1, $1, $2, now(), $3)
        on conflict (id) do update set history_id = excluded.history_id, label_id = excluded.label_id, last_at = now(), last_full_at = coalesce(excluded.last_full_at, delivery.sync_state.last_full_at)`, [next, id, full ? new Date() : null]);
      await setIntegration(db, 'gmail', 'connected', id ? (fresh ? `${fresh} ${fresh === 1 ? 'thread' : 'threads'} updated` : 'Up to date') : `Create a Gmail label named “${label}” and put hiring mail in it.`, { ...g.detail, label_found: Boolean(id) });
    } catch (e) {
      if (e.kind === 'auth') return lost(e);
      await db.q(`update app.integrations set message = $1, checked_at = now() where name = 'gmail'`, [`Last check failed: ${e.message}`.slice(0, 300)]);
    }
  }

  const finish = (a, status, { providerId = null, note = '' } = {}) => db.tx(async (t) => {
    await t.q(`update app.approvals set status = $2, provider_id = $3, note = $4, finished_at = now() where id = $1`, [a.id, status, providerId, note]);
    if (status === 'done') await t.q(`update app.drafts set status = 'done', updated_at = now() where id = $1`, [a.draft_id]);
    const d = await t.one('select job_id from app.drafts where id = $1', [a.draft_id]);
    if (d?.job_id) await event(t, d.job_id, { done: 'email_sent', unknown: 'email_unclear', failed: 'email_failed' }[status] || status, { to: a.destination, note });
  });

  async function sendOne() {
    const g = await gmail();
    if (g.status !== 'connected' || !g.detail.can_send) return false;
    await db.q(`update app.approvals set status = 'invalidated', note = 'Not sent within ${APPROVAL_HOURS} hours. Review it again.', finished_at = now() where kind = 'email' and status = 'approved' and decided_at < now() - interval '${APPROVAL_HOURS} hours'`);
    // Claiming is atomic: whatever happens next, this approval can never be picked up a second time.
    const a = await db.one(`update app.approvals set status = 'executing', executing_at = now() where id = (select id from app.approvals where kind = 'email' and status = 'approved' order by decided_at for update skip locked limit 1) and status = 'approved' returning *`);
    if (!a) return false;
    const v = await db.one('select v.*, d.current_version, d.status as draft_status, d.thread_id from app.draft_versions v join app.drafts d on d.id = v.draft_id where v.draft_id = $1 and v.version = $2', [a.draft_id, a.version]);
    const wrong = !v || v.draft_status !== 'open' || v.current_version !== a.version ? 'The draft changed after approval.'
      : fingerprint(v.content, v.destination) !== a.sha256 || v.sha256 !== a.sha256 || v.destination !== a.destination || v.content.to !== a.destination ? 'The draft does not match what was approved.' : emailReady(v.content);
    if (wrong) { await finish(a, 'failed', { note: wrong }); return true; }
    let raw;
    try {
      const last = v.thread_id ? await db.one(`select * from app.messages where thread_id = $1 and rfc_message_id <> '' order by (direction = 'in') desc, sent_at desc limit 1`, [v.thread_id]) : null;
      raw = mime({ from: g.detail.address, to: v.content.to, subject: v.content.subject, body: v.content.body, messageId: `<${a.id}@waypoint.invalid>`, inReplyTo: last?.rfc_message_id, references: last ? `${last.refs} ${last.rfc_message_id}`.replace(/\s+/g, ' ').trim() : undefined });
    } catch (e) { await finish(a, 'failed', { note: e.message }); return true; }
    try {
      const sent = await google.call('/messages/send', { method: 'POST', body: { raw: Buffer.from(raw).toString('base64url'), ...(v.thread_id ? { threadId: v.thread_id } : {}) } });
      await finish(a, 'done', { providerId: sent.id, note: 'Gmail confirmed it was sent.' });
      await afterSend(a, sent, g.detail.address);
    } catch (e) {
      if (e.kind === 'auth') { await finish(a, 'failed', { note: 'Not sent: Gmail is signed out. Reconnect, then approve again.' }); await lost(e); }
      else if (e.kind === 'unclear') { await finish(a, 'unknown', { note: 'Gmail did not confirm. Checking your Sent folder.' }); await reconcile({ approval_id: a.id }).catch(() => {}); }
      else await finish(a, 'failed', { note: `Not sent: ${e.message}`.slice(0, 300) });
    }
    return true;
  }
  async function afterSend(a, sent, me) {
    try {
      await saveThread(sent.threadId, me);
      const d = await db.one('select job_id from app.drafts where id = $1', [a.draft_id]);
      if (d?.job_id) await db.q(`update app.threads set job_id = $2, link_state = 'linked', link_reason = 'You wrote to them from this job.', candidates = '{}' where id = $1 and link_state <> 'linked'`, [sent.threadId, d.job_id]);
    } catch (e) { console.error('delivery: could not file the sent copy:', e.message); } // it was sent; the next sync files it
  }

  // Looks in Sent for the exact message. Finding it settles the matter. Not finding it does not prove it was not sent.
  async function reconcile({ approval_id: id }) {
    const a = await db.one(`select a.*, v.content from app.approvals a join app.draft_versions v on v.draft_id = a.draft_id and v.version = a.version where a.id = $1 and a.kind = 'email' and a.status = 'unknown'`, [id]);
    const g = await gmail();
    if (!a || g.status !== 'connected') return;
    const since = Math.floor(new Date(a.executing_at).getTime() / 1000) - 120;
    const ids = new Set();
    for (const q of [`rfc822msgid:${a.id}@waypoint.invalid`, `in:sent to:${a.destination} after:${since}`]) for (const m of (await google.call(`/messages?q=${encodeURIComponent(q)}&maxResults=20`)).messages || []) ids.add(m.id);
    for (const mid of ids) {
      const raw = await google.call(`/messages/${mid}?format=full`), m = readMessage(raw, g.detail.address.toLowerCase());
      if ((raw.labelIds || []).includes('SENT') && address(m.recipient) === a.destination && sameText(m.subject, a.content.subject) && sameText(m.excerpt.slice(0, 3000), a.content.body.slice(0, 3000))) {
        await finish(a, 'done', { providerId: mid, note: 'Found in your Sent folder.' });
        return afterSend(a, { id: mid, threadId: raw.threadId }, g.detail.address);
      }
    }
    await db.q(`update app.approvals set note = 'Not in your Sent folder as of the last check.' where id = $1 and status = 'unknown'`, [id]);
  }

  return {
    handlers: { 'mail.connect': connect, 'mail.disconnect': disconnect, 'mail.sync': sync, 'mail.reconcile': reconcile },
    sendOne, sync,
    async start() {
      // A send that was under way when the service stopped may or may not have left.
      for (const a of await db.q(`update app.approvals set status = 'unknown', note = 'The service stopped while sending. Check before trying again.' where kind = 'email' and status = 'executing' returning id`)) await reconcile({ approval_id: a.id }).catch(() => {});
    },
  };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const env = process.env, db = createDb(env), stop = new AbortController(), dir = env.SECRETS_DIR || '/run/waypoint';
  const sealKey = Buffer.from(readSecret(`${dir}/mail-key`), 'hex');
  if (sealKey.length !== 32) throw new Error('mail-key is missing');
  // Read when needed, so saving the Google client secret does not need a restart.
  const google = { clientId: env.GOOGLE_CLIENT_ID, clientSecret: () => readSecret(`${dir}/google-client-secret`), redirectUri: `${env.PUBLIC_URL}/connections/gmail/callback` };
  if (!fs.existsSync(`${dir}/google-client-secret`)) console.log('Gmail is not set up yet: no Google client secret');
  const d = createDelivery(db, { sealKey, google });
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => stop.abort());
  await d.start();
  console.log('delivery ready');
  const every = Number(env.MAIL_SYNC_MINUTES || 5) * 60000;
  const syncing = setInterval(() => d.sync().catch((e) => console.error('sync:', e.message)), every);
  const loop = (async () => { while (!stop.signal.aborted) { const did = await d.sendOne().catch((e) => { console.error('send:', e.message); return false; }); if (!did) await new Promise((r) => setTimeout(r, 1500)); } })();
  await serve(db, 'delivery', d.handlers, { signal: stop.signal });
  clearInterval(syncing);
  await loop;
  await db.end();
}
