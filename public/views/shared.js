import { h, icon, tag, button, dialog, field, input, select, area, checkbox, values, toast, dayText, plural } from '../ui.js';
import { store, api, get, post, put, refresh, render, go, href, country, task } from '../app.js';
import { countryName, countryFromLocation, officialSource, OFFICIAL_CHECKED_ON } from '/shared/countries.mjs';
import { BANDS } from '/shared/scoring.mjs';

// Jobs that take applications by email keep the address where others keep the link.
export const isMail = (u) => /^mailto:/.test(u || '');
export const applyName = (u) => (u || '').replace(/^mailto:/, '');
export const mailIn = (text) => [...String(text || '').matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)].map((m) => m[0].replace(/\.$/, '')).find((a) => !/accommodat|accessib|privacy|no-?reply|legal|support|fraud/i.test(a)) || '';
export const STAGE = { new: 'New', needs_approval: 'Pending approval', applied: 'Applied', interview: 'Interview', offer: 'Offer', closed: 'Closed' };
export const MODE = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site', unknown: 'Work mode not stated' };
export const SPONSOR = { offered: 'Sponsorship offered', unclear: 'Sponsorship unclear', unavailable: 'No sponsorship' };
export const WORK_STATUS = { unknown: 'Unknown', authorized: 'Authorized to work', authorized_limited: 'Authorized for a limited time', needs_sponsorship: 'Needs sponsorship' };
export const profileName = (id) => store.state.profiles.find((p) => p.id === id)?.name || 'Removed profile';
export const countryRow = (code) => store.state.countries.find((c) => c.code === code);

export const fitTag = (fit) => (fit ? h('span', { class: `fit ${fit.band}`, title: fit.missing?.length ? `The listing does not state: ${fit.missing.join(', ')}` : null }, fit.total != null && h('b', null, fit.total), BANDS[fit.band]) : tag('No profile covers this country'));
// A high score from a short listing means less, so the row says what it rests on.
const thin = (j) => { const n = j.skills.length, t = [n && n < 3 ? `only ${plural(n, 'skill')} named` : '', ...(j.fit?.missing || []).map((m) => `${m} not stated`)].filter(Boolean).join(', '); return j.fit?.total >= 80 && t && h('small', null, t[0].toUpperCase() + t.slice(1)); };
export const sponsorTag = (s) => tag(SPONSOR[s], { offered: 'green', unclear: 'amber', unavailable: 'red' }[s]);
export const place = (j) => (!j.location ? (j.country ? countryName(j.country) : 'Location not stated') : j.country && !countryFromLocation(j.location) && !j.location.includes(countryName(j.country)) ? `${j.location}, ${countryName(j.country)}` : j.location);

export function saveButton(j, after) {
  const b = h('button', { type: 'button', class: `icon-btn save${j.saved ? ' on' : ''}`, 'aria-pressed': String(Boolean(j.saved)), 'aria-label': `Save ${j.title}`, title: j.saved ? 'Saved' : 'Save' }, icon('bookmark'));
  b.addEventListener('click', async () => {
    const on = !j.saved;
    try { await api('PATCH', `/jobs/${j.id}`, { saved: on }); j.saved = on; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); b.title = on ? 'Saved' : 'Save'; after?.(on); } catch (e) { toast(e.message, 'bad'); }
  });
  return b;
}
export function jobRow(j, { stage, onSave } = {}) {
  return h('li', { class: 'job' }, h('div', { class: 'job-main' }, h('a', { class: 'job-title', href: href(`/jobs/${j.id}`) }, j.title), h('p', { class: 'job-sub' }, [j.employer || 'Employer not stated', place(j)].join(' · ')),
    h('p', { class: 'job-tags' }, fitTag(j.fit), thin(j), j.sponsorship !== 'unclear' && sponsorTag(j.sponsorship), j.work_mode !== 'unknown' && !new RegExp(j.work_mode === 'onsite' ? 'on-?site' : j.work_mode, 'i').test(j.location) && tag(MODE[j.work_mode]), stage && tag(STAGE[j.stage], 'blue'), j.opening === 'closed' && tag('Opening closed', 'red'), j.possible_duplicate_of && tag('Possible duplicate', 'amber')),
    j.warning && h('p', { class: 'job-warn' }, icon('warn'), j.warning)),
  h('div', { class: 'job-side' }, h('span', { class: 'when' }, j.due_on ? `Follow up ${dayText(j.due_on)}` : j.posted_on ? `Posted ${dayText(j.posted_on)}` : `Found ${dayText(j.created_at)}`), saveButton(j, onSave)));
}

export function official(code) {
  const o = officialSource(code);
  if (!o) return h('p', null, `No official link is on file for ${countryName(code)} yet. Find the government’s immigration site and save the page below.`);
  return h('p', null, h('a', { class: 'ext', href: o.url, target: '_blank', rel: 'noopener noreferrer' }, o.label, icon('out')), ` ${o.publisher}. `, o.direct ? '' : 'This is the general EU portal; look up the national rules from there. ', h('small', null, `Link checked ${dayText(OFFICIAL_CHECKED_ON)}.`));
}

export function countrySettings(code) {
  const c = countryRow(code) || {}, name = countryName(code);
  dialog(`${name} settings`, (close) => {
    const fits = store.state.profiles.filter((p) => !p.countries.length || p.countries.includes(code));
    const form = h('form', { onsubmit: async (e) => { e.preventDefault(); try { await put(`/countries/${code}`, values(form)); await refresh(); close(); toast('Saved'); render(); } catch (x) { toast(x.message, 'bad'); } } },
      field('Preferred profile', select('preferred_profile', [['', 'Match automatically'], ...fits.map((p) => [p.id, p.name])], c.preferred_profile || ''), 'Jobs here open with this profile. Automatic picks the highest score for each job.'),
      field('Your work authorization here', select('work_status', Object.entries(WORK_STATUS), c.work_status || 'unknown'), 'Choose only what you have checked. Waypoint never works this out from your name, location or résumé.'),
      field('Notes', area('work_note', c.work_note, { rows: 3, placeholder: 'Permit type, end date, what is still open' })),
      c.work_status_on && h('p', { class: 'hint' }, `Last set ${dayText(c.work_status_on)}.`),
      h('div', { class: 'actions' }, button('Cancel', close), h('button', { class: 'btn primary' }, 'Save preferences')));
    return form;
  });
}

export function searchDialog() {
  const s = store.state, pinned = s.countries.filter((c) => c.pinned), gem = s.integrations.find((i) => i.name === 'gemini'), used = s.usage.find((u) => u.name === 'gemini')?.count || 0;
  dialog('Find new jobs', (close, body) => {
    if (!s.profiles.some((p) => p.titles.length)) return [h('p', null, 'Add at least one target job title to a profile first. The search looks for those titles.'), h('div', { class: 'actions' }, h('a', { class: 'btn primary', href: '/profiles' }, 'Open profiles'))];
    if (!pinned.length && !country()) return [h('p', null, 'Add a country tab first, with the plus button in the top bar.'), h('div', { class: 'actions' }, button('Close', close))];
    const on = gem.status === 'connected';
    const form = h('form', { onsubmit: async (e) => {
      e.preventDefault(); const v = values(form);
      try { const { id } = await post('/searches', { country: v.country, profile_id: v.profile_id, mode: v.mode, sponsorship: v.sponsorship, sources: [v.boards && 'boards', v.gemini && 'gemini'].filter(Boolean) }); body.replaceChildren(...[progress(id, close)].flat()); } catch (x) { toast(x.message, 'bad'); }
    } },
    field('Country', select('country', [['', `All country tabs (${pinned.length})`], ...[...new Set([country(), ...pinned.map((c) => c.code)].filter(Boolean))].map((c) => [c, countryName(c)])], country() || '')),
    field('Career profile', select('profile_id', [['', 'Match automatically'], ...s.profiles.map((p) => [p.id, p.name])])),
    field('Work mode', select('mode', [['', 'Any'], ['remote', 'Remote'], ['hybrid', 'Hybrid'], ['onsite', 'On-site']])),
    checkbox('sponsorship', 'Only listings that say sponsorship is offered', false),
    h('fieldset', null, h('legend', null, 'Where to look'), checkbox('boards', `Employer job boards (${s.settings.boards.length}, free)`, true), checkbox('gemini', on ? `Google Search through Gemini (${used} of ${s.settings.gemini_daily_limit} used today)` : 'Google Search through Gemini (add a key under Connections)', on, { disabled: !on })),
    h('div', { class: 'actions' }, button('Cancel', close), h('button', { class: 'btn primary' }, 'Start search')));
    return form;
  });
}
function progress(id, close) {
  const box = h('div', { class: 'progress', role: 'status' }, h('div', { class: 'bar' }), h('p', null, 'Reading the boards and opening each posting to check it. You can close this; the search keeps running.'));
  (async () => {
    for (;;) {
      await new Promise((r) => setTimeout(r, 1500));
      if (!box.isConnected) return;
      let s; try { s = await get(`/searches/${id}`); } catch { continue; }
      if (['queued', 'running'].includes(s.status)) continue;
      const rows = Object.entries(s.result.countries || {}), added = rows.reduce((n, [, c]) => n + c.added, 0);
      await refresh();
      box.replaceChildren(h('h3', null, s.status === 'failed' ? 'The search stopped' : added ? `${plural(added, 'new match', 'new matches')}` : 'Nothing new this time'), s.error ? h('p', null, s.error) : '',
        h('ul', { class: 'plain' }, rows.map(([c, n]) => h('li', null, h('strong', null, countryName(c)), ` ${n.added} new, ${n.known} already on file, ${n.skipped} left out${n.unverified ? `, ${n.unverified} not confirmed open` : ''}`))),
        ...(s.result.notes || []).map((t) => h('p', { class: 'hint' }, t)),
        s.suggestions ? h('iframe', { class: 'suggest', src: `/api/searches/${id}/suggestions`, title: 'Google search suggestions', sandbox: 'allow-popups allow-popups-to-escape-sandbox' }) : '',
        h('div', { class: 'actions' }, button('Close', () => { close(); render(); }), added ? button('View new matches', () => { close(); go(href('/jobs', { country: rows.length === 1 ? rows[0][0] : null, search: id })); }, { kind: 'primary' }) : ''));
      return;
    }
  })();
  return box;
}

export function addJobDialog() {
  dialog('Add a job', (close) => {
    const link = input('url', '', { type: 'url', placeholder: 'https://' });
    const byLink = h('form', { onsubmit: async (e) => {
      e.preventDefault(); const b = byLink.querySelector('.primary'); b.disabled = true; b.textContent = 'Reading the page…';
      try { const { task: t } = await post('/jobs', { url: link.value }); await task(t); close(); toast('Added'); render(); } catch (x) { toast(x.message, 'bad'); manual.open = true; manual.querySelector('[name=url]').value = link.value; } finally { b.disabled = false; b.textContent = 'Add from link'; }
    } }, field('Link to the posting', link, 'Waypoint opens the page and reads the title, employer and requirements.'), h('div', { class: 'actions' }, h('button', { class: 'btn primary' }, 'Add from link')));
    const form = h('form', { onsubmit: async (e) => { e.preventDefault(); try { const r = await post('/jobs', values(form)); close(); go(href(`/jobs/${r.id}`)); toast(r.added ? 'Added' : 'This job was already on file'); } catch (x) { toast(x.message, 'bad'); } } },
      field('Job title', input('title', '', { required: true })), field('Employer', input('employer')), field('Location', input('location', '', { placeholder: 'Vienna, Austria' })), field('Link', input('url', '', { type: 'url' })), field('Listing text', area('description', '', { rows: 8 }), 'Paste the whole listing. Skills, experience and sponsorship wording are read from it.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary' }, 'Add job')));
    const manual = h('details', null, h('summary', null, 'Paste the listing instead'), form);
    return [byLink, manual];
  });
}
