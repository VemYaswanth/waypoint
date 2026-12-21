import { h, swap, button, input, select, checkbox, empty, plural, toast } from '../ui.js';
import { store, get, api, href, country, params, go } from '../app.js';
import { countryName } from '/shared/countries.mjs';
import { jobRow, searchDialog, addJobDialog } from './shared.js';

const PAGE = 40;
export async function jobsView(kind) {
  const saved = kind === 'saved', p = params(), run = p.get('search'), hidden = p.get('hidden') === '1', c = country();
  let { jobs } = await get(`/jobs?${new URLSearchParams({ ...(c ? { country: c } : {}), ...(hidden ? { hidden: '1' } : {}) })}`);
  if (saved) jobs = jobs.filter((j) => j.saved);
  if (run) jobs = jobs.filter((j) => j.search_id === run);
  let shown = PAGE;
  const list = h('ul', { class: 'jobs big' }), count = h('p', { class: 'count-line', role: 'status' }), more = h('div', { class: 'more' });
  const f = { q: input('q', '', { type: 'search', placeholder: 'Title, employer or skill', 'aria-label': 'Search jobs' }), fit: select('fit', [['', 'Any fit'], ['strong', 'Strong fit'], ['good', 'Good fit or better'], ['review', 'Needs review']], '', { 'aria-label': 'Fit' }), mode: select('mode', [['', 'Any work mode'], ['remote', 'Remote'], ['hybrid', 'Hybrid'], ['onsite', 'On-site']], '', { 'aria-label': 'Work mode' }),
    sponsor: select('sponsor', [['', 'Any sponsorship'], ['offered', 'Offered'], ['unclear', 'Unclear'], ['unavailable', 'Not available']], '', { 'aria-label': 'Sponsorship' }), sort: select('sort', [['fit', 'Best fit first'], ['new', 'Newest first']], 'fit', { 'aria-label': 'Order' }), open: h('input', { type: 'checkbox', checked: !saved && !hidden && !run }) };
  const draw = () => {
    const q = f.q.value.trim().toLowerCase();
    const l = jobs.filter((j) => (!q || `${j.title} ${j.employer} ${j.location} ${j.skills.join(' ')}`.toLowerCase().includes(q)) && (!f.fit.value || j.fit?.band === f.fit.value || (f.fit.value === 'good' && j.fit?.band === 'strong')) && (!f.mode.value || j.work_mode === f.mode.value) && (!f.sponsor.value || j.sponsorship === f.sponsor.value)
      && (!f.open.checked || (['new', 'needs_approval'].includes(j.stage) && j.opening !== 'closed')));
    const when = (j) => j.posted_on || j.created_at.slice(0, 10);
    l.sort((a, b) => (f.sort.value === 'new' ? 0 : (b.fit?.total ?? -1) - (a.fit?.total ?? -1)) || when(b).localeCompare(when(a)));
    count.textContent = l.length === jobs.length ? plural(l.length, 'job') : `${l.length} of ${plural(jobs.length, 'job')}`;
    swap(list, l.slice(0, shown).map((j) => { const r = jobRow(j, { stage: j.stage !== 'new', onSave: saved ? (on) => { if (!on) { jobs = jobs.filter((x) => x !== j); draw(); toast('Removed from saved jobs', '', ['Undo', async () => { await api('PATCH', `/jobs/${j.id}`, { saved: true }); j.saved = true; jobs.push(j); draw(); }]); } } : null }); return r; }));
    swap(more, l.length > shown && button(`Show ${Math.min(PAGE, l.length - shown)} more`, () => { shown += PAGE; draw(); }));
    if (!l.length) swap(list, h('li', { class: 'wrap' }, jobs.length ? empty('Nothing matches these filters', 'Clear them to see every job on this list.', button('Clear filters', () => go(href(location.pathname, { search: null, hidden: null })))) : saved ? empty('No saved jobs yet', 'Use the bookmark on any job to keep it here.', h('a', { class: 'btn', href: href('/jobs') }, 'Browse jobs')) : hidden ? empty('Nothing hidden', 'Jobs you hide are kept here, so a later search does not bring them back.') : empty(c ? `No jobs in ${countryName(c)} yet` : 'No jobs yet', 'Run a search, or add one from its link.', button('Find new jobs', searchDialog, { kind: 'primary' }), button('Add a job', addJobDialog))));
  };
  for (const el of Object.values(f)) el.addEventListener('input', () => { shown = PAGE; draw(); });
  draw();
  return h('div', { class: 'page' }, h('header', { class: 'head' }, h('div', null, h('h1', null, run ? 'New matches' : saved ? 'Saved jobs' : hidden ? 'Hidden jobs' : 'Find jobs'), h('p', null, run ? 'Added by your last search.' : saved ? 'Jobs you bookmarked, whatever their stage.' : hidden ? 'Set aside by you.' : c ? `Openings in ${countryName(c)}.` : 'Openings in every country, including ones without a tab.')),
    !saved && h('div', { class: 'row' }, button('Add a job', addJobDialog, { ic: 'plus' }), button('Find new jobs', searchDialog, { kind: 'primary', ic: 'search' }))),
  h('div', { class: 'filters', role: 'search' }, f.q, f.fit, f.mode, f.sponsor, f.sort, h('label', { class: 'check' }, f.open, h('span', null, 'Open matches only'))),
  h('div', { class: 'list-head' }, count, h('span', { class: 'row' }, run || hidden ? h('a', { href: href('/jobs', { search: null, hidden: null }) }, 'Show all jobs') : !saved && h('a', { href: href('/jobs', { hidden: '1' }) }, 'Hidden jobs'))), list, more);
}
