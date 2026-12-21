import { h, icon, button, tag, empty, plural } from '../ui.js';
import { store, get, href, country, needs } from '../app.js';
import { countryName } from '/shared/countries.mjs';
import { jobRow, searchDialog, countrySettings, countryRow, WORK_STATUS, profileName } from './shared.js';

const greeting = () => { const n = new Date().getHours(); return n < 5 ? 'Good evening' : n < 12 ? 'Good morning' : n < 18 ? 'Good afternoon' : 'Good evening'; };
function route() { // the header drawing: a route with stops, from the Waypoint brand
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 300 120'); s.setAttribute('class', 'route'); s.setAttribute('aria-hidden', 'true');
  const el = (n, a) => { const e = document.createElementNS('http://www.w3.org/2000/svg', n); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); s.append(e); };
  el('path', { d: 'M8 96C46 96 52 52 92 52s44 38 84 38 42-62 92-62', class: 'path' });
  for (const [x, y, c] of [[8, 96, 'a'], [92, 52, 'b'], [176, 90, 'a']]) el('circle', { cx: x, cy: y, r: 6, class: c });
  el('path', { d: 'M268 34c-9-11-13-15-13-21a13 13 0 0 1 26 0c0 6-4 10-13 21z', class: 'pin' }); el('circle', { cx: 268, cy: 13, r: 4.5, class: 'eye' });
  return s;
}

export async function dashboard() {
  const c = country(), d = await get(`/dashboard${c ? `?country=${c}` : ''}`), n = d.counts, s = store.state, row = c && countryRow(c);
  const name = s.owner.name.split(' ')[0];
  const line = n.matches ? (c ? `${plural(n.matches, 'match', 'matches')} in ${countryName(c)}` : `${plural(n.matches, 'match', 'matches')} in ${plural(d.countries_with_matches, 'country', 'countries')}`) : c ? `No open matches in ${countryName(c)} yet` : 'No open matches yet';
  const stat = (count, label, to, tone) => h('a', { class: `stat ${tone}`, href: href(to) }, h('b', null, count), h('span', null, label));
  const unchecked = s.evidence.filter((e) => !e.confirmed).length, todo = needs(d);
  return h('div', { class: 'page' },
    h('section', { class: 'hero' }, h('div', null, h('h1', null, `${greeting()}${name ? `, ${name}` : ''}`), h('p', null, line)), route(), button('Find new jobs', searchDialog, { kind: 'primary', ic: 'search' })),
    unchecked ? h('a', { class: 'banner', href: '/profiles' }, icon('warn'), h('span', null, h('strong', null, `Check ${plural(unchecked, 'role')} in your work history. `), 'Scores already use them, but an application can only be approved with roles you have confirmed.'), icon('right')) : null,
    h('section', { class: 'stats', 'aria-label': 'Counts' }, stat(n.matches, 'Job matches', '/jobs?show=open', 'mint'), stat(n.approvals, 'Pending approval', '/applications?stage=needs_approval', 'lilac'), stat(n.interviews, 'Interviews', '/applications?stage=interview', 'sky'), stat(n.follow_ups, 'Follow-ups', '/applications?stage=due', 'sand')),
    h('div', { class: 'two' },
      h('section', { class: 'panel' }, h('header', null, h('h2', null, 'Top job matches'), h('a', { href: href('/jobs') }, 'All jobs')), d.top.length ? h('ul', { class: 'jobs' }, d.top.map((j) => jobRow(j))) : empty('No matches yet', 'Run a search, or add a job from its link.', button('Find new jobs', searchDialog, { kind: 'primary' }))),
      h('section', { class: 'panel' }, h('header', null, h('h2', null, 'Needs attention')), todo.length ? h('ul', { class: 'needs' }, todo) : empty('You are up to date', 'Follow-ups, new replies and drafts to approve appear here.'))),
    c ? h('section', { class: 'panel' }, h('header', null, h('h2', null, `Your setup for ${countryName(c)}`), button('Country settings', () => countrySettings(c), { kind: 'small', ic: 'gear' })),
      h('dl', { class: 'facts' }, h('div', null, h('dt', null, 'Work authorization'), h('dd', null, WORK_STATUS[row?.work_status || 'unknown'])), h('div', null, h('dt', null, 'Preferred profile'), h('dd', null, row?.preferred_profile ? profileName(row.preferred_profile) : 'Match automatically')), h('div', null, h('dt', null, 'Visa sources'), h('dd', null, h('a', { href: href('/visa') }, 'Open the visa guide')))))
      : d.countries.length ? h('section', { class: 'panel' }, h('header', null, h('h2', null, 'Your countries')), h('div', { class: 'scroll' }, h('table', null, h('thead', null, h('tr', null, ['Country', 'Matches', 'Pending', 'Interviews', 'Follow-ups', 'Sponsorship offered', 'Your status'].map((x, i) => h('th', { class: i && i < 6 ? 'num' : null, scope: 'col' }, x)))),
        h('tbody', null, d.countries.map((x) => h('tr', null, h('th', { scope: 'row' }, h('a', { href: href('/', { country: x.code }) }, countryName(x.code))), [x.matches, x.approvals, x.interviews, x.follow_ups, x.sponsored].map((v) => h('td', { class: 'num' }, v)), h('td', null, tag(WORK_STATUS[x.work_status], x.work_status === 'unknown' ? 'amber' : ''))))))))
        : null);
}
