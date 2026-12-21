import { h, swap, icon, button, linkBtn, external, tag, note, dialog, confirmBox, field, input, area, select, values, toast, dayText, timeText, plural } from '../ui.js';
import { store, get, post, patch, href, go, render, task, country } from '../app.js';
import { countryName, COUNTRIES } from '/shared/countries.mjs';
import { duration, BANDS } from '/shared/scoring.mjs';
import { STAGE, isMail, applyName, mailIn, MODE, SPONSOR, WORK_STATUS, fitTag, sponsorTag, place, saveButton, official, countrySettings, profileName } from './shared.js';

const OPENING = { open: ['Open', 'green'], closed: ['Closed', 'red'], unverified: ['Not confirmed open', 'amber'] };
const roleName = (id) => { const e = store.state.evidence.find((x) => x.id === id); return e ? e.employer : 'removed role'; };

function editJob(j) {
  dialog('Edit job', (close) => {
    const form = h('form', { onsubmit: async (e) => { e.preventDefault(); const v = values(form); try { await patch(`/jobs/${j.id}`, { ...v, required_months: v.years === '' ? null : Math.round(Number(v.years) * 12), years: undefined }); close(); toast('Saved'); render(); } catch (x) { toast(x.message, 'bad'); } } },
      field('Job title', input('title', j.title, { required: true })), field('Employer', input('employer', j.employer)), field('Location', input('location', j.location)), field('Country', select('country', [['', 'Not stated'], ...COUNTRIES.map((c) => [c.code, c.name])], j.country || '')),
      field('Work mode', select('work_mode', Object.entries(MODE), j.work_mode)), field('Key skills', input('skills', j.skills.join(', ')), 'Separate with commas. Five work best; each one counts equally.'), field('Years of experience required', input('years', j.required_months == null ? '' : j.required_months / 12, { type: 'number', min: 0, max: 50, step: 0.5 }), 'Leave empty if the listing does not say.'),
      field('Sponsorship', select('sponsorship', Object.entries(SPONSOR), j.sponsorship)), field('Where to apply', input('apply_url', applyName(j.apply_url), { inputmode: 'url' }), 'A link, or an email address if the listing asks for your résumé by email.'), field('Apply by', input('closes_on', j.closes_on || '', { type: 'date' })), field('Opening', select('opening', Object.entries(OPENING).map(([k, v]) => [k, v[0]]), j.opening)),
      h('p', { class: 'hint' }, 'Fields you change here are kept when the listing is checked again.'), h('div', { class: 'actions' }, button('Cancel', close), h('button', { class: 'btn primary' }, 'Save')));
    return form;
  });
}
export function emailFor(jobId, threadId, stage, to = '') {
  dialog('Draft an email', (close) => {
    const kinds = [['sponsorship', 'Ask about sponsorship'], ['follow_up', 'Follow up on an application'], ['interview', 'Answer an interview invitation'], ['blank', 'Start from an empty message']];
    const form = h('form', { onsubmit: async (e) => { e.preventDefault(); try { const d = await post('/emails', { ...values(form), job_id: jobId, thread_id: threadId }); close(); go(href(`/drafts/${d.id}`)); } catch (x) { toast(x.message, 'bad'); } } },
      field('Purpose', select('template', kinds, stage === 'interview' ? 'interview' : ['applied'].includes(stage) ? 'follow_up' : threadId ? 'blank' : 'sponsorship')), !threadId && field('To', input('to', to, { type: 'email', placeholder: 'recruiter@company.com' }), 'You can add this later.'), h('div', { class: 'actions' }, button('Cancel', close), h('button', { class: 'btn primary' }, 'Write draft')));
    return form;
  });
}
const EVENT = { found: () => 'Added to Waypoint', imported: () => 'Imported from job-ops', earlier_stage: (d) => `Earlier: ${String(d.to).replaceAll('_', ' ')}`, stage: (d) => `Moved to ${STAGE[d.to] || d.to}`, opening: (d) => `Opening is now ${OPENING[d.to]?.[0].toLowerCase()}`, compared: (d) => `Codex compared it with ${d.profile}`, edited: () => 'Details edited', merged: (d) => `Merged with a copy: ${d.title}`, application_approved: (d) => `Application version ${d.version} approved`, application_done: (d) => `Application confirmed${d.receipt ? `: ${d.receipt}` : ''}`, application_unknown: () => 'Not sure the application went through', application_failed: () => 'Application was not submitted', email_approved: (d) => `Email to ${d.to} approved`, email_sent: (d) => `Email sent to ${d.to}`, email_failed: () => 'Email not sent', email_unclear: () => 'Email result unclear', mail_in: (d) => `Message from ${d.from}`, thread_linked: () => 'Conversation linked', seen_again: () => 'Seen again at another link' };

export async function jobPage(id) {
  const d = await get(`/jobs/${id}`), j = d.job, applied = ['applied', 'interview', 'offer'].includes(j.stage), code = j.country;
  const draft = d.drafts.find((x) => x.kind === 'application' && x.status === 'open');
  let pick = draft?.profile_id && d.fits.some((f) => f.profile_id === draft.profile_id) ? draft.profile_id : d.best || d.fits[0]?.profile_id;
  const fit = h('div');
  const recheck = async () => { const t = await post(`/jobs/${id}/recheck`); await task(t.task); toast('Checked'); render(); };

  const drawFit = () => {
    const f = d.fits.find((x) => x.profile_id === pick);
    if (!f) return swap(fit, h('p', null, 'Create a profile to see how this job fits.'), linkBtn('Open profiles', '/profiles'));
    const cmp = d.comparisons.find((x) => x.profile_id === pick), p = f.parts, codex = store.state.integrations.find((i) => i.name === 'codex').status === 'connected';
    const part = (label, x, text) => h('li', null, h('span', null, label), h('span', { class: 'meter', 'aria-hidden': 'true' }, h('i', { class: `w${x ? Math.round((20 * x.points) / x.of) : 0}` })), h('b', null, x ? `${x.points} / ${x.of}` : 'left out'), h('small', null, text));
    const compare = button(cmp?.status === 'done' ? 'Compare again' : 'Compare with Codex', async () => { await post(`/jobs/${id}/compare`, { profile_id: pick }); await poll(); }, { ic: 'compare', kind: 'small' });
    swap(fit, h('div', { class: 'fit-head' }, h('div', { class: `score ${f.band}` }, h('b', null, f.total ?? '–'), h('span', null, BANDS[f.band])), field('Compare with profile', select('profile', d.fits.map((x) => [x.profile_id, `${profileName(x.profile_id)}${x.outside ? ' (not for this country)' : ''}`]), pick, { onchange: (e) => { pick = e.target.value; drawFit(); } }))),
      f.missing.length ? h('p', { class: 'hint' }, `The listing does not state ${f.missing.join(' or ')}, so that part is left out and the rest is scaled to 100.`) : null,
      h('ul', { class: 'parts' }, part('Skills', p.skills, p.skills ? `${p.skills.skills.filter((s) => s.evidence.length).length} of ${p.skills.skills.length} shown in your roles` : ''), part('Career path', p.path, p.path?.matched ? `Title matches “${p.path.matched}”` : 'Title is not one of this profile’s targets'), part('Work', p.work, p.work ? `${duration(p.work.months)} of work for ${duration(p.work.required)} asked${p.work.internship ? `. ${duration(p.work.internship)} of internship not counted` : ''}` : `You have ${duration(f.months)} of work`)),
      p.skills && h('ul', { class: 'skills' }, p.skills.skills.map((s) => h('li', { class: s.evidence.length ? 'yes' : 'no' }, icon(s.evidence.length ? 'check' : 'x'), h('span', null, s.skill), h('small', null, s.evidence.length ? s.evidence.map(roleName).filter((x, i, a) => a.indexOf(x) === i).join(', ') : 'not in the selected roles')))),
      cmp?.status === 'queued' ? h('p', { class: 'working', role: 'status' }, 'Codex is comparing. This can take a minute or two.') : cmp?.status === 'failed' ? note('warn', h('p', null, cmp.error)) : null,
      cmp?.status === 'done' && h('div', { class: 'codex' }, h('h3', null, 'Codex’s reading'), cmp.stale && h('p', { class: 'hint' }, 'You changed this profile afterwards. Compare again for an up-to-date reading.'), h('p', null, cmp.result.explanation), cmp.result.gaps.length ? [h('h4', null, 'Not shown in your roles'), h('ul', null, cmp.result.gaps.map((g) => h('li', null, g)))] : null,
        cmp.result.dropped.length ? h('details', null, h('summary', null, `${plural(cmp.result.dropped.length, 'statement')} removed`), h('ul', null, cmp.result.dropped.map((x) => h('li', null, `${x.text} `, h('small', null, `(${x.why})`))))) : null),
      h('div', { class: 'row' }, codex ? compare : h('p', { class: 'hint' }, 'Sign in to Codex under ', h('a', { href: '/connections' }, 'Connections'), ' for a written comparison.')));
    if (cmp?.status === 'queued') poll();
  };
  let polling = false;
  async function poll() {
    if (polling) return; polling = true;
    for (let i = 0; i < 150; i++) { const n = await get(`/jobs/${id}`); d.comparisons = n.comparisons; const c = n.comparisons.find((x) => x.profile_id === pick); if (i === 0 || c?.status !== 'queued') { polling = c?.status === 'queued'; if (fit.isConnected) { const keep = polling; polling = true; drawFit(); polling = keep; } } if (c?.status !== 'queued' || !fit.isConnected) break; await new Promise((r) => setTimeout(r, 2500)); }
    polling = false;
  }
  drawFit();

  const prepare = () => (draft ? linkBtn('Open the application draft', href(`/drafts/${draft.id}`), { kind: 'primary block', ic: 'edit' }) : applied || j.stage === 'closed' ? null : button('Prepare application', async () => { const r = await post(`/jobs/${id}/drafts`, { profile_id: pick }); go(href(`/drafts/${r.id}`)); }, { kind: 'primary block', ic: 'edit' }));
  const stage = select('stage', Object.entries(STAGE).filter(([k]) => k !== 'needs_approval' || j.stage === k), j.stage, { onchange: async (e) => { try { await patch(`/jobs/${id}`, { stage: e.target.value }); toast('Stage updated'); } catch (x) { toast(x.message, 'bad'); } render(); } });
  const addTask = () => dialog('Add a reminder', (close) => { const t = new Date(Date.now() + 7 * 864e5).toLocaleDateString('sv'); const form = h('form', { onsubmit: async (e) => { e.preventDefault(); try { await post('/tasks', { ...values(form), job_id: id }); close(); render(); } catch (x) { toast(x.message, 'bad'); } } }, field('What', input('title', `Follow up with ${j.employer || 'the employer'}`, { required: true })), field('When', input('due_on', t, { type: 'date', required: true })), h('div', { class: 'actions' }, button('Cancel', close), h('button', { class: 'btn primary' }, 'Add reminder'))); return form; });
  const notes = area('notes', j.notes, { rows: 4, 'aria-label': 'Notes', placeholder: 'Only you see this', onchange: async () => { await patch(`/jobs/${id}`, { notes: notes.value }); toast('Notes saved'); } });
  const [oText, oTone] = OPENING[j.opening];

  return h('div', { class: 'page' }, h('a', { class: 'back', href: href('/jobs') }, icon('left'), 'All jobs'),
    h('header', { class: 'head' }, h('div', null, h('h1', null, j.title), h('p', null, [j.employer || 'Employer not stated', place(j)].join(' · ')), h('p', { class: 'job-tags' }, fitTag(d.fits.find((f) => f.profile_id === d.best)), sponsorTag(j.sponsorship), tag(MODE[j.work_mode]), tag(oText, oTone), j.salary && tag(j.salary))), h('div', { class: 'row' }, saveButton(j), button('Edit', () => editJob(j), { ic: 'edit' }))),
    j.dismissed && note('info', h('p', null, 'You hid this job.'), button('Show it again', async () => { await patch(`/jobs/${id}`, { dismissed: false }); render(); }, { kind: 'small' })),
    d.warning && note('warn', h('p', null, d.warning)),
    d.possible_duplicate && note('info', h('p', null, 'This may be the same opening as ', h('a', { href: href(`/jobs/${d.possible_duplicate.id}`) }, `${d.possible_duplicate.title}, ${d.possible_duplicate.location || d.possible_duplicate.employer}`), '.'), h('div', { class: 'row' }, button('Same job, merge them', async () => { const r = await post(`/jobs/${id}/merge`, { with: d.possible_duplicate.id }); toast('Merged'); go(href(`/jobs/${r.id}`), { replace: true }); }, { kind: 'small' }), button('Two different jobs', async () => { await post(`/jobs/${id}/not-duplicate`); render(); }, { kind: 'small' }))),
    h('div', { class: 'job-cols' }, h('div', { class: 'stack' },
      h('section', { class: 'panel' }, h('h2', null, 'How it fits'), fit),
      h('section', { class: 'panel' }, h('header', null, h('h2', null, 'Sponsorship and work permission'), code && button('Country settings', () => countrySettings(code), { kind: 'small', ic: 'gear' })),
        h('h3', null, 'What the employer said'), j.sponsorship_quote ? h('blockquote', null, j.sponsorship_quote) : h('p', null, 'The listing does not mention sponsorship.'), j.sponsorship === 'unclear' && h('p', { class: 'hint' }, 'Ask the recruiter if you need it.'),
        code && [h('h3', null, `Your status in ${countryName(code)}`), h('p', null, WORK_STATUS[d.country?.work_status || 'unknown'], d.country?.work_note && `. ${d.country.work_note}`), h('h3', null, 'Official source'), official(code)]),
      h('section', { class: 'panel' }, h('header', null, h('h2', null, 'The listing'), h('small', null, j.verified_at ? `Checked ${dayText(j.verified_at)}` : 'Not checked yet')), j.opening_note && h('p', { class: 'hint' }, j.opening_note), j.description ? h('div', { class: 'listing' }, j.description) : h('p', null, 'No listing text is on file. Open the original page, or edit the job to fill in its details.'))),
    h('aside', { class: 'stack' },
      h('section', { class: 'panel' }, prepare(), button('Draft an email', () => emailFor(id, null, j.stage, isMail(j.apply_url) ? applyName(j.apply_url) : mailIn(j.description)), { kind: 'block', ic: 'mail' }), j.apply_url && !isMail(j.apply_url) && linkBtn('Open the original listing', j.apply_url, { kind: 'block', ic: 'out', external: true }), j.apply_url && !isMail(j.apply_url) && button('Check if still open', recheck, { kind: 'block', ic: 'refresh' }), isMail(j.apply_url) && h('p', { class: 'hint' }, `Applications go to ${applyName(j.apply_url)}.`), field('Stage', stage), !j.dismissed && j.stage === 'new' && button('Hide this job', async () => { await patch(`/jobs/${id}`, { dismissed: true }); toast('Hidden', '', ['Undo', async () => { await patch(`/jobs/${id}`, { dismissed: false }); render(); }]); go(href('/jobs')); }, { kind: 'quiet block', ic: 'hide' })),
      h('section', { class: 'panel' }, h('header', null, h('h2', null, 'Reminders'), button('Add', addTask, { kind: 'small', ic: 'plus' })), d.tasks.length ? h('ul', { class: 'tasks' }, d.tasks.map((t) => h('li', { class: t.done_at ? 'done' : '' }, h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: Boolean(t.done_at), onchange: async (e) => { await patch(`/tasks/${t.id}`, { done: e.target.checked }); render(); } }), h('span', null, t.title, h('small', null, `Due ${dayText(t.due_on)}`)))))) : h('p', { class: 'hint' }, 'None. One is added for you after you apply.')),
      d.threads.length || d.drafts.some((x) => x.kind === 'email') ? h('section', { class: 'panel' }, h('h2', null, 'Mail'), h('ul', { class: 'links' }, d.drafts.filter((x) => x.kind === 'email' && x.status === 'open').map((x) => h('li', null, h('a', { href: href(`/drafts/${x.id}`) }, x.subject || 'Untitled'), h('small', null, 'Draft'))), d.threads.map((t) => h('li', null, h('a', { href: href(`/inbox/${t.id}`) }, t.subject || 'No subject'), h('small', null, dayText(t.last_message_at)))))) : null,
      h('section', { class: 'panel' }, h('h2', null, 'Notes'), notes),
      h('section', { class: 'panel' }, h('h2', null, 'Where it was found'), d.sources.length ? h('ul', { class: 'links' }, d.sources.map((s) => h('li', null, external(new URL(s.url).hostname.replace(/^www\./, ''), s.url)))) : h('p', { class: 'hint' }, 'Added by hand, without a link.')),
      h('section', { class: 'panel' }, h('h2', null, 'History'), h('ol', { class: 'history' }, d.events.slice(0, 30).map((e) => h('li', null, h('span', null, (EVENT[e.kind] || (() => e.kind))(e.detail)), h('time', { datetime: e.at }, timeText(e.at)))))))));
}
