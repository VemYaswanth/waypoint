import { h, icon, button, tag, note, empty, dialog, input, toast, dayText, timeText, confirmBox } from '../ui.js';
import { store, get, post, href, country, task, refresh, render, go } from '../app.js';
import { STAGE, place } from './shared.js';
import { emailFor } from './job.js';

const who = (s) => s.replace(/<.*>/, '').replaceAll('"', '').trim() || s;
export async function inbox() {
  const g = store.state.integrations.find((i) => i.name === 'gmail'), c = country(), { threads, emails } = await get(`/threads${c ? `?country=${c}` : ''}`), review = threads.filter((t) => t.link_state === 'review'), linked = threads.filter((t) => t.link_state === 'linked');
  const row = (t) => h('li', null, h('a', { class: `thread${t.unread ? ' unread' : ''}`, href: href(`/inbox/${t.id}`) }, h('span', { class: 'who' }, who(t.counterpart)), h('span', { class: 'what' }, h('strong', null, t.subject || 'No subject'), h('small', null, (t.last || '').slice(0, 160))), h('span', { class: 'meta' }, t.job_title && tag(t.employer || t.job_title, 'green'), h('time', null, dayText(t.last_message_at)))));
  return h('div', { class: 'page' }, h('header', { class: 'head' }, h('div', null, h('h1', null, 'Inbox'), h('p', null, g.status === 'connected' ? `Hiring mail from ${g.detail.address}. ${g.message}` : 'Hiring conversations from one Gmail account.')), g.status === 'connected' && button('Check for mail', async () => { const t = await post('/mail/sync'); await task(t.task); await refresh(); render(); }, { ic: 'refresh' })),
    g.status === 'needs_reconnect' && note('warn', h('p', null, `${g.message} Your drafts and saved conversations are still here.`), h('a', { class: 'btn small', href: '/connections' }, 'Reconnect Gmail')),
    emails.length ? h('section', { class: 'panel flush' }, h('h2', null, 'Drafts'), h('ul', { class: 'threads' }, emails.map((e) => h('li', null, h('a', { class: 'thread', href: href(`/drafts/${e.id}`) }, h('span', { class: 'who' }, e.to || 'No recipient'), h('span', { class: 'what' }, h('strong', null, e.subject || 'No subject'), h('small', null, e.job_title || '')), h('span', { class: 'meta' }, e.approval === 'unknown' ? tag('Result unclear', 'amber') : tag('Not sent', 'purple'), h('time', null, dayText(e.updated_at)))))))) : null,
    review.length ? h('section', { class: 'panel flush' }, h('h2', null, 'Which job is this about?'), h('ul', { class: 'threads' }, review.map(row))) : null,
    linked.length ? h('section', { class: 'panel flush' }, h('h2', null, 'Conversations'), h('ul', { class: 'threads' }, linked.map(row))) : null,
    !threads.length && !emails.length ? (g.status === 'connected' ? empty('No hiring mail yet', g.detail.label_found === false ? g.message : `Waypoint reads messages with your “${store.state.settings.gmail_label}” label and replies to jobs you have linked. Nothing else is opened.`) : empty('Gmail is not connected', 'Connect it to see recruiter replies next to each job. Until then you can still draft emails from a job.', h('a', { class: 'btn primary', href: '/connections' }, 'Open connections'))) : null);
}

export async function threadPage(id) {
  const d = await get(`/threads/${id}`), t = d.thread;
  const link = async (job) => { await post(`/threads/${id}/link`, { job_id: job }); await refresh(); toast('Linked'); render(); };
  const choose = () => dialog('Pick the job', () => {
    const list = h('ul', { class: 'pick' }), q = input('q', '', { type: 'search', placeholder: 'Title or employer', 'aria-label': 'Search jobs' });
    get('/jobs').then(({ jobs }) => { const draw = () => list.replaceChildren(...jobs.filter((j) => `${j.title} ${j.employer}`.toLowerCase().includes(q.value.toLowerCase())).sort((a, b) => (b.stage !== 'new') - (a.stage !== 'new')).slice(0, 40).map((j) => h('li', null, h('span', null, j.title, h('small', null, [j.employer, STAGE[j.stage]].filter(Boolean).join(' · '))), button('Link', async () => { document.querySelector('dialog[open]')?.close(); await link(j.id); }, { kind: 'small' })))); q.addEventListener('input', draw); draw(); });
    return [q, list];
  });
  return h('div', { class: 'page narrow' }, h('a', { class: 'back', href: href('/inbox') }, icon('left'), 'Inbox'), h('header', { class: 'head' }, h('div', null, h('h1', null, t.subject || 'No subject'), h('p', null, who(t.counterpart))), h('div', { class: 'row' }, button('Draft reply', () => emailFor(t.job_id, id, d.job?.stage), { kind: 'primary', ic: 'edit' }))),
    d.job ? h('section', { class: 'panel linked' }, h('div', null, h('strong', null, h('a', { href: href(`/jobs/${d.job.id}`) }, d.job.title)), h('small', null, [d.job.employer, place(d.job), STAGE[d.job.stage]].filter(Boolean).join(' · ')), t.link_reason && h('small', null, t.link_reason)), button('Change', choose, { kind: 'small' }))
      : h('section', { class: 'panel' }, h('h2', null, 'Which job is this about?'), h('p', null, t.link_reason), h('ul', { class: 'pick' }, d.candidates.map((j) => h('li', null, h('span', null, j.title, h('small', null, [j.employer, STAGE[j.stage]].join(' · '))), button('This one', () => link(j.id), { kind: 'small primary' })))), h('div', { class: 'row' }, button('Pick another job', choose, { kind: 'small' }), button('Not about a job', () => confirmBox('Remove this conversation?', 'Waypoint deletes its copy and stops reading this thread. It stays in Gmail.', 'Remove it', async () => { await post(`/threads/${id}/link`, { ignore: true }); await refresh(); go(href('/inbox')); }), { kind: 'small quiet' }))),
    h('ol', { class: 'messages' }, d.messages.map((m) => h('li', { class: m.direction }, h('header', null, h('strong', null, m.direction === 'out' ? 'You' : who(m.sender)), h('time', null, timeText(m.sent_at))), h('div', { class: 'listing' }, m.excerpt)))),
    d.job && h('p', { class: 'hint' }, 'If this changes where you stand, update the stage on the job. Waypoint does not guess it from mail.'));
}
