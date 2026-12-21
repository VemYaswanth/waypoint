import { h, swap, icon, button, linkBtn, note, tag, confirmBox, dialog, field, input, area, toast, timeText, copy, plural } from '../ui.js';
import { store, get, post, patch, href, go, render, guardLeave, params, task, refresh } from '../app.js';
import { WORK_STATUS, isMail, applyName, mailIn } from './shared.js';
import { countryName } from '/shared/countries.mjs';

const RESULT = { approved: 'Approved', executing: 'Sending now', done: 'Confirmed', unknown: 'Result unclear', failed: 'Not sent', invalidated: 'Withdrawn' };
const ORIGIN = { owner: 'your edit', codex: 'worded by Codex', profile: 'from your profile', template: 'from a template' };

export async function draftPage(id) {
  const d = await get(`/drafts/${id}`), { draft, job, thread } = d, v = draft.current, live = draft.approvals.find((a) => ['approved', 'executing', 'unknown', 'done'].includes(a.status)), last = draft.approvals[0];
  const mail = draft.kind === 'email', reviewing = params().get('review') === '1' && draft.status === 'open' && !live;
  const back = mail && thread ? [href(`/inbox/${thread.id}`), 'Conversation'] : job ? [href(`/jobs/${job.id}`), job.title] : [href('/inbox'), 'Inbox'];
  const title = reviewing ? (mail ? 'Review this email' : 'Review this application') : mail ? 'Email draft' : 'Application draft';
  const head = h('div', null, h('a', { class: 'back', href: back[0] }, icon('left'), back[1]), h('header', { class: 'head' }, h('div', null, h('h1', null, title), h('p', null, mail ? (v.content.to ? `To ${v.content.to}` : 'No recipient yet') : `${job.title}${job.employer ? ` at ${job.employer}` : ''}`)), tag(`Version ${v.version}, ${ORIGIN[v.origin] || v.origin}`)));
  // Saving the place to apply also makes a new version, because an approval covers the text and where it goes.
  let saveNow = async () => { await post(`/drafts/${id}/versions`, { based_on: v.version, content: v.content }); };
  const page = (...kids) => h('div', { class: 'page narrow' }, head, kids);
  const past = draft.approvals.length ? h('section', { class: 'panel' }, h('h2', null, 'Decisions'), h('ul', { class: 'history' }, draft.approvals.map((a) => h('li', null, h('span', null, `${RESULT[a.status]}, version ${a.version}`, a.note && h('small', null, a.note), a.receipt && h('small', null, `Receipt: ${a.receipt}`)), h('time', null, timeText(a.finished_at || a.decided_at)))))) : null;

  if (draft.status !== 'open' || live) return page(state(), read(v.content), past);
  if (reviewing) return page(review(), past);
  return page(last?.status === 'failed' && note('warn', h('p', null, last.note || 'This was not sent.')), last?.status === 'invalidated' && last.version === v.version && last.note && note('info', h('p', null, last.note)), d.warning && note('warn', h('p', null, d.warning)), !mail && !job.apply_url ? whereTo() : null, d.unconfirmed.length ? unconfirmed() : null, editor(), past);

  function whereTo() {
    const at = input('apply_url', mailIn(job.description), { inputmode: 'url', placeholder: 'https:// or an email address' });
    return h('section', { class: 'panel next' }, h('h2', null, 'Where do you apply?'), field('Link or email address', at, mailIn(job.description) ? 'The listing gives this address. Check that it is the right one.' : 'The listing has no link. Find the employer’s form, or the address to send your résumé to.'), button('Save', async () => {
      await patch(`/jobs/${job.id}`, { apply_url: at.value }); await saveNow(true); toast('Saved'); render();
    }, { kind: 'small' }));
  }
  function unconfirmed() { return note('warn', h('p', null, `Confirm ${plural(d.unconfirmed.length, 'role')} before you can approve: ${d.unconfirmed.map((e) => `${e.role}, ${e.employer}`).join('; ')}.`), h('a', { class: 'btn small', href: '/profiles' }, 'Check work history')); }

  function read(c) {
    if (mail) return h('section', { class: 'panel paper' }, h('dl', { class: 'facts' }, h('div', null, h('dt', null, 'From'), h('dd', null, store.state.integrations.find((i) => i.name === 'gmail').detail.address || 'Gmail is not connected')), h('div', null, h('dt', null, 'To'), h('dd', null, c.to || '–')), h('div', null, h('dt', null, 'Subject'), h('dd', null, c.subject || '–'))), h('div', { class: 'listing' }, c.body));
    const role = (f) => `${f.role}, ${f.employer} (${f.dates}${f.kind === 'internship' ? ', internship' : ''})`;
    const all = [c.summary, ...c.facts.map((f) => `${role(f)}\n${f.text}`), ...c.answers.filter((a) => a.a).map((a) => `${a.q}\n${a.a}`)].filter(Boolean).join('\n\n');
    const block = (label, text) => h('div', { class: 'copy-block' }, h('header', null, h('h3', null, label), text && button('Copy', () => copy(text), { kind: 'small quiet', ic: 'copy' })), text ? h('p', { class: 'listing' }, text) : h('p', { class: 'blank' }, 'No answer yet'));
    return h('section', { class: 'panel paper' }, h('dl', { class: 'facts' }, h('div', null, h('dt', null, 'Goes to'), h('dd', null, applyName(v.destination) || 'Not set yet')), h('div', null, h('dt', null, 'Profile'), h('dd', null, c.profile_name)), h('div', null, h('dt', null, 'Résumé'), h('dd', null, c.resume_file ? h('a', { href: `/api/resumes/${c.resume_file.id}`, download: c.resume_file.filename }, c.resume_file.filename) : 'No PDF uploaded for this profile'))),
      h('div', { class: 'row' }, button('Copy everything', () => copy(all), { kind: 'small', ic: 'copy' })), block('Summary', c.summary), c.facts.map((f) => block(role(f), f.text)), c.answers.map((a) => block(a.q, a.a)));
  }

  function review() {
    const blank = mail ? [] : v.content.answers.filter((a) => !a.a), ok = h('input', { type: 'checkbox' }), g = store.state.integrations.find((i) => i.name === 'gmail');
    const approve = button(mail ? 'Approve and send' : 'Approve this version', async () => {
      if (blank.length && !ok.checked) { ok.focus(); throw new Error('Tick the box to confirm you will answer the open questions yourself.'); }
      await post('/approvals', { draft_id: id, version: v.version, sha256: v.sha256, accept_blank: ok.checked });
      go(href(`/drafts/${id}`), { replace: true });
    }, { kind: 'primary', ic: 'check' });
    const cannot = mail && (g.status !== 'connected' || !g.detail.can_send);
    return [d.warning && note('warn', h('p', null, d.warning)), !mail && !job.apply_url ? whereTo() : null, d.unconfirmed.length ? unconfirmed() : null, read(v.content),
      blank.length ? h('div', { class: 'note warn' }, icon('warn'), h('div', null, h('p', null, `${plural(blank.length, 'question')} without an answer. Work permission and other legal questions are never filled in for you.`), h('label', { class: 'check' }, ok, h('span', null, 'I will answer these myself when I apply')))) : null,
      cannot ? note('info', h('p', null, g.status !== 'connected' ? 'Connect Gmail to send this. Your draft is saved.' : 'Sending is off. Turn it on under Connections.'), h('a', { class: 'btn small', href: '/connections' }, 'Open connections')) : null,
      h('div', { class: 'decision' }, h('p', null, mail ? `One email goes to ${v.content.to || 'nobody yet'}, exactly as shown. Editing it later cancels this approval.` : `Nothing is sent by approving. You then ${isMail(v.destination) ? 'email it' : 'enter it on the employer’s site'} yourself and record the result here.`), h('div', { class: 'actions' }, linkBtn('Back to editing', href(`/drafts/${id}`)), cannot || d.unconfirmed.length || (!mail && !job.apply_url) ? null : approve))];
  }

  function state() {
    if (draft.status === 'discarded') return note('info', h('p', null, 'You discarded this draft.'));
    const a = live, settle = (label, outcome, kind, extra) => button(label, async () => { await post(`/approvals/${a.id}/outcome`, { outcome, ...extra?.() }); toast(outcome === 'done' ? (mail ? 'Marked as sent' : 'Recorded as applied') : 'Recorded'); render(); }, { kind });
    if (!a) return null;
    if (a.status === 'done') return note('good', h('p', null, mail ? `Sent to ${a.destination}. ${a.note}` : `You applied. ${a.receipt ? `Receipt: ${a.receipt}` : ''}`));
    if (mail) {
      if (a.status === 'unknown') return note('warn', h('p', null, h('strong', null, 'Gmail did not confirm this email. '), a.note), h('p', null, 'Look in your Sent folder before trying again, so the recruiter does not get it twice.'), h('div', { class: 'row' }, button('Look in Sent again', async () => { const t = await post(`/approvals/${a.id}/reconcile`); await task(t.task); render(); }, { kind: 'small', ic: 'refresh' }), settle('It was sent', 'done', 'small'), settle('It was not sent', 'failed', 'small')));
      setTimeout(() => { if (location.pathname.endsWith(id)) render(); }, 2500);
      return note('info', h('p', { role: 'status' }, a.status === 'approved' ? 'Approved. Sending in a moment.' : 'Sending now.'), a.status === 'approved' && button('Stop', async () => { await post(`/approvals/${a.id}/withdraw`); render(); }, { kind: 'small' }));
    }
    const byMail = isMail(a.destination), receipt = input('receipt', '', { placeholder: 'Confirmation number or message' });
    return h('section', { class: 'panel next' }, h('h2', null, a.status === 'unknown' ? 'Did it go through?' : byMail ? 'Send it from your own mail' : 'Submit it on the employer’s site'),
      a.status === 'unknown' ? h('p', null, 'You were not sure last time. Check your mail or the employer’s site for a confirmation, then record it.') : h('ol', { class: 'steps' }, h('li', null, byMail ? `Write to ${applyName(a.destination)}.` : 'Open the employer’s form.'), h('li', null, `Copy the approved text below into it, attach your résumé${byMail ? '' : ' and answer the legal questions yourself'}.`), h('li', null, 'Come back and record what happened.')),
      h('div', { class: 'row' }, byMail ? [linkBtn('Open in your mail app', `${a.destination}?subject=${encodeURIComponent(`Application: ${job.title}`)}`, { kind: 'primary', ic: 'mail' }), button('Copy address', () => copy(applyName(a.destination)), { ic: 'copy' })] : linkBtn('Open employer form', a.destination, { kind: 'primary', ic: 'out', external: true })), field('Receipt', receipt, byMail ? 'Optional. For example the date you sent it.' : 'Optional. Whatever the site showed you after submitting.'),
      h('div', { class: 'row' }, settle('It went through', 'done', 'primary', () => ({ receipt: receipt.value })), a.status !== 'unknown' && settle('I am not sure', 'unknown', ''), settle('I did not submit it', 'failed', '')),
      a.status === 'approved' && button('Withdraw approval and edit', async () => { await post(`/approvals/${a.id}/withdraw`); render(); }, { kind: 'quiet small' }));
  }

  function editor() {
    const c = v.content;
    const f = mail ? { to: input('to', c.to, { type: 'email' }), subject: input('subject', c.subject), body: area('body', c.body, { rows: 14 }) }
      : { summary: area('summary', c.summary, { rows: 5 }), facts: c.facts.map((x) => area('', x.text, { rows: 4 })), answers: c.answers.map((x) => ({ q: x.q, legal: x.legal, a: area('', x.a, { rows: x.legal ? 2 : 4, placeholder: x.legal ? 'Only you can answer this' : '' }) })) };
    const now = () => (mail ? { to: f.to.value.trim(), subject: f.subject.value, body: f.body.value } : { summary: f.summary.value, facts: facts.map((i) => ({ evidence_id: c.facts[i].evidence_id, text: f.facts[i].value })), answers: f.answers.filter((x) => !x.gone).map((x) => ({ q: x.q, legal: x.legal, a: x.a.value })) });
    let facts = (c.facts || []).map((_, i) => i);
    const start = JSON.stringify(now()), changed = () => JSON.stringify(now()) !== start;
    guardLeave(changed);
    const save = async (force) => { if (!changed() && !force) return; await post(`/drafts/${id}/versions`, { based_on: v.version, content: now() }); guardLeave(null); };
    saveNow = save;
    const answers = h('div', { class: 'stack' }), roles = h('div', { class: 'stack' });
    const drawAnswers = () => swap(answers, f.answers.filter((x) => !x.gone).map((x) => h('div', { class: 'with-remove' }, field(x.q, x.a, x.legal ? (WORK_STATUS[d.country?.work_status] && d.country.work_status !== 'unknown' ? `Your setting for ${countryName(job.country)}: ${WORK_STATUS[d.country.work_status]}.` : 'A legal declaration. Leave it empty to answer it on the employer’s site.') : null), button('Remove', () => { x.gone = true; drawAnswers(); }, { kind: 'small quiet', 'aria-label': `Remove the question ${x.q}` }))));
    const drawRoles = () => swap(roles, facts.map((i) => h('div', { class: 'with-remove' }, field(`${c.facts[i].role}, ${c.facts[i].employer}`, f.facts[i], `${c.facts[i].dates}${c.facts[i].kind === 'internship' ? ', internship' : ''}. Employer, role and dates come from your work history.`), facts.length > 1 && button('Leave out', () => { facts = facts.filter((x) => x !== i); drawRoles(); }, { kind: 'small quiet', 'aria-label': `Leave out ${c.facts[i].role}` }))));
    if (!mail) { drawAnswers(); drawRoles(); }
    const addQ = () => dialog('Add a question', (close) => { const q = input('q', '', { required: true }); return h('form', { onsubmit: (e) => { e.preventDefault(); f.answers.push({ q: q.value, legal: false, a: area('', '') }); drawAnswers(); close(); } }, field('Question on the employer’s form', q), h('div', { class: 'actions' }, h('button', { class: 'btn primary' }, 'Add question'))); });
    return h('div', { class: 'stack' }, mail ? h('section', { class: 'panel' }, field('To', f.to), field('Subject', f.subject, thread ? 'Keep the subject so the reply stays in the same conversation.' : null), field('Message', f.body))
      : [h('section', { class: 'panel' }, h('h2', null, 'Summary'), field('Opening text', f.summary)), h('section', { class: 'panel' }, h('h2', null, 'Experience'), roles), h('section', { class: 'panel' }, h('header', null, h('h2', null, 'Questions'), button('Add a question', addQ, { kind: 'small', ic: 'plus' })), answers)],
    h('div', { class: 'actions sticky' }, button('Discard draft', () => confirmBox('Discard this draft?', 'Its earlier versions stay in the record, but you will not be able to edit or send it.', 'Discard draft', async () => { await post(`/drafts/${id}/discard`); guardLeave(null); await refresh(); go(back[0]); }), { kind: 'quiet' }), h('span', { class: 'grow' }), button('Save draft', async () => { await save(); toast('Draft saved'); render(); }), button(mail ? 'Review email' : 'Review application', async () => { await save(); go(href(`/drafts/${id}`, { review: '1' })); }, { kind: 'primary' })));
  }
}
