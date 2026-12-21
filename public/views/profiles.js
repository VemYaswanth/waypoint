import { h, icon, button, linkBtn, tag, note, empty, dialog, confirmBox, field, input, area, select, checkbox, values, toast, monthText, dayText, plural } from '../ui.js';
import { store, api, get, post, put, del, refresh, render } from '../app.js';
import { countryName, searchCountries } from '/shared/countries.mjs';
import { monthsOf, duration } from '/shared/scoring.mjs';

const when = (e) => (e.starts_on ? `${monthText(e.starts_on)} to ${monthText(e.ends_on)}, ${duration(monthsOf([e]))}` : 'Dates not set');
const submit = (form, fn) => form.addEventListener('submit', async (e) => { e.preventDefault(); const b = form.querySelector('.btn.primary'); b.disabled = true; try { await fn(values(form)); await refresh(); document.querySelector('dialog[open]')?.close(); toast('Saved'); render(); } catch (x) { toast(x.message, 'bad'); } finally { b.disabled = false; } });

function editRole(e = {}) {
  dialog(e.id ? 'Check this role' : 'Add a role', (close) => {
    const form = h('form', null, e.review_note && note('warn', ...e.review_note.split('\n').map((t) => h('p', null, t))),
      field('Employer', input('employer', e.employer, { required: true })), field('Role', input('role', e.role, { required: true })), field('Type', select('kind', [['work', 'Work'], ['internship', 'Internship']], e.kind || 'work'), 'Internships are shown but not counted as work experience.'),
      h('div', { class: 'pair' }, field('Started', input('starts_on', e.starts_on?.slice(0, 7), { type: 'month', required: true })), field('Ended', input('ends_on', e.ends_on?.slice(0, 7), { type: 'month' }), 'Empty means you still work there.')), field('Location', input('location', e.location)),
      field('Skills you used here', area('skills', (e.skills || []).join(', '), { rows: 3 }), 'Separate with commas. A job’s skill counts only if a selected role lists it.'), field('What you did', area('proof', e.proof, { rows: 8 }), 'Drafts use this text, so keep to what you can back up.'),
      checkbox('confirmed', 'I have checked this. The employer, role, dates and text are accurate.', e.confirmed),
      h('div', { class: 'actions' }, e.id && button('Remove', () => confirmBox('Remove this role?', 'It leaves every profile. Applications you already saved keep their text.', 'Remove role', async () => { await del(`/evidence/${e.id}`); await refresh(); document.querySelectorAll('dialog[open]').forEach((d) => d.close()); render(); }), { kind: 'quiet' }), h('span', { class: 'grow' }), button('Cancel', close), h('button', { class: 'btn primary' }, 'Save role')));
    submit(form, (v) => (e.id ? put(`/evidence/${e.id}`, v) : post('/evidence', v)));
    return form;
  }, { wide: true });
}
function editProfile(p = {}) {
  dialog(p.id ? 'Edit profile' : 'New profile', (close) => {
    const s = store.state, chosen = new Set(p.countries || []), chips = h('div', { class: 'chips' }), add = input('', '', { placeholder: 'Add a country', list: 'all-countries', 'aria-label': 'Add a country' });
    const draw = () => { chips.replaceChildren(...[...chosen].map((c) => h('button', { type: 'button', class: 'chip', 'aria-label': `Remove ${countryName(c)}`, onclick: () => { chosen.delete(c); draw(); } }, countryName(c), icon('x')))); };
    add.addEventListener('change', () => { const c = searchCountries(add.value)[0]; if (add.value.trim() && c) { chosen.add(c.code); add.value = ''; draw(); } }); draw();
    const roles = s.evidence.map((e) => ({ e, el: h('input', { type: 'checkbox', checked: p.evidence?.includes(e.id) }) }));
    const form = h('form', null, field('Name', input('name', p.name, { required: true, placeholder: 'Software engineering' })), field('Target job titles', area('titles', (p.titles || []).join(', '), { rows: 2 }), 'Separate with commas. Searches look for these, and a job title that contains one earns the career path points.'),
      field('Summary', area('summary', p.summary, { rows: 5 }), 'Used at the top of the CV and as the first draft of an application.'), field('Skills to show on the CV', area('skills', (p.skills || []).join(', '), { rows: 3 })),
      h('fieldset', null, h('legend', null, 'Roles in this profile'), roles.length ? roles.map(({ e, el }) => h('label', { class: 'check' }, el, h('span', null, `${e.role}, ${e.employer}`, h('small', null, when(e))))) : h('p', { class: 'hint' }, 'Add roles to your work history first.')),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Countries'), chips, add, h('datalist', { id: 'all-countries' }, searchCountries('').map((c) => h('option', { value: c.name }))), h('p', { class: 'hint' }, 'Leave empty to use this profile everywhere.')),
      h('div', { class: 'actions' }, p.id && button('Remove', () => confirmBox('Remove this profile?', 'Your work history stays. Applications already saved keep their text.', 'Remove profile', async () => { await del(`/profiles/${p.id}`); await refresh(); document.querySelectorAll('dialog[open]').forEach((d) => d.close()); render(); }), { kind: 'quiet' }), h('span', { class: 'grow' }), button('Cancel', close), h('button', { class: 'btn primary' }, 'Save profile')));
    submit(form, (v) => { const b = { name: v.name, titles: v.titles, summary: v.summary, skills: v.skills, countries: [...chosen], evidence: roles.filter((r) => r.el.checked).map((r) => r.e.id) }; return p.id ? put(`/profiles/${p.id}`, b) : post('/profiles', b); });
    return form;
  }, { wide: true });
}
function upload(p) {
  const f = h('input', { type: 'file', accept: 'application/pdf' });
  f.addEventListener('change', async () => { const file = f.files[0]; if (!file) return; if (file.size > 8e6) return toast('Use a PDF under 8 MB.', 'bad'); try { await api('POST', `/profiles/${p.id}/resume?name=${encodeURIComponent(file.name)}`, new Blob([file], { type: 'application/pdf' }), { 'content-type': 'application/pdf' }); await refresh(); toast('Résumé saved'); render(); } catch (e) { toast(e.message, 'bad'); } });
  f.click();
}

export async function profiles() {
  const s = store.state, open = s.evidence.filter((e) => !e.confirmed).length;
  return h('div', { class: 'page' }, h('header', { class: 'head' }, h('div', null, h('h1', null, 'Profiles & CVs'), h('p', null, 'One work history. Each profile picks the roles that suit one kind of job.')), h('div', { class: 'row' }, button('New profile', () => editProfile(), { kind: 'primary', ic: 'plus' }))),
    h('div', { class: 'profiles' }, s.profiles.length ? s.profiles.map((p) => h('section', { class: 'panel' }, h('header', null, h('h2', null, p.name), button('Edit', () => editProfile(p), { kind: 'small', ic: 'edit' })), h('p', { class: 'exp' }, p.experience), h('p', null, p.titles.length ? p.titles.join(' · ') : 'No target titles yet, so searches skip this profile.'), h('p', { class: 'hint' }, p.countries.length ? `For ${p.countries.map(countryName).join(', ')}` : 'For every country'),
      h('div', { class: 'row' }, linkBtn('Preview CV', `/profiles/${p.id}/cv`, { kind: 'small', ic: 'file' }), button(p.resumes.length ? 'Replace PDF' : 'Upload résumé PDF', () => upload(p), { kind: 'small' })), p.resumes[0] && h('p', { class: 'hint' }, h('a', { href: `/api/resumes/${p.resumes[0].id}`, download: p.resumes[0].filename }, p.resumes[0].filename), `, uploaded ${dayText(p.resumes[0].created_at)}`))) : empty('No profiles yet', 'Add your roles below, then create a profile for each kind of job you want.')),
    h('section', { class: 'panel' }, h('header', null, h('h2', null, 'Work history'), button('Add a role', () => editRole(), { kind: 'small', ic: 'plus' })), open ? note('warn', h('p', null, `${plural(open, 'role')} not confirmed yet. Open each one, correct it and tick the box. Until then no application that uses it can be approved.`)) : null,
      s.evidence.length ? h('ul', { class: 'roles' }, s.evidence.map((e) => h('li', null, h('div', null, h('h3', null, `${e.role}, ${e.employer}`), h('p', null, when(e), e.kind === 'internship' && ' ', e.kind === 'internship' && tag('Internship', 'purple')), e.review_note && !e.confirmed && h('p', { class: 'job-warn' }, icon('warn'), h('span', null, e.review_note.split('\n')[0], e.review_note.includes('\n') && ` And ${plural(e.review_note.split('\n').length - 1, 'more point')} to check.`)), h('p', { class: 'hint' }, e.skills.slice(0, 12).join(' · '), e.skills.length > 12 && ` and ${e.skills.length - 12} more`)), h('div', { class: 'row' }, e.confirmed ? tag('Confirmed', 'green') : tag('To check', 'amber'), button(e.confirmed ? 'Edit' : 'Check', () => editRole(e), { kind: 'small' }))))) : empty('No roles yet', 'Add the jobs and internships you have had. Every profile and application draws on this list.', button('Add a role', () => editRole(), { kind: 'primary' }))));
}
export async function cv(id) {
  const s = store.state, p = s.profiles.find((x) => x.id === id);
  if (!p) throw Object.assign(new Error('That profile no longer exists.'), { status: 404 });
  const roles = p.evidence.map((e) => s.evidence.find((x) => x.id === e)).filter(Boolean).sort((a, b) => String(b.starts_on || '').localeCompare(String(a.starts_on || ''))), loose = roles.filter((e) => !e.confirmed).length;
  return h('div', { class: 'page narrow' }, h('div', { class: 'no-print' }, h('a', { class: 'back', href: '/profiles' }, icon('left'), 'Profiles & CVs'), h('header', { class: 'head' }, h('div', null, h('p', null, `${p.name}, version ${p.version}`)), button('Print or save as PDF', () => print(), { kind: 'primary', ic: 'print' })), loose ? note('warn', h('p', null, `${plural(loose, 'role')} on this CV not confirmed yet.`)) : null, !s.owner.name && note('info', h('p', null, 'Add your name under Connections to show it here.'))),
    h('article', { class: 'cv' }, h('h1', null, s.owner.name || p.name), s.owner.email && h('p', null, s.owner.email), p.summary && h('p', null, p.summary), p.skills.length ? [h('h2', null, 'Skills'), h('p', null, p.skills.join(' · '))] : null, h('h2', null, 'Experience'), roles.map((e) => h('section', null, h('h3', null, `${e.role}, ${e.employer}`), h('p', { class: 'cv-when' }, [e.starts_on ? `${monthText(e.starts_on)} to ${monthText(e.ends_on)}` : '', e.kind === 'internship' ? 'Internship' : '', e.location].filter(Boolean).join(' · ')), h('div', { class: 'listing' }, e.proof)))));
}
