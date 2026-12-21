import { h, empty, tag, dayText } from '../ui.js';
import { get, href, country, params } from '../app.js';
import { STAGE, fitTag, place } from './shared.js';

export async function applications() {
  const c = country(), stage = params().get('stage') || 'all', today = new Date().toLocaleDateString('sv');
  const all = (await get(`/jobs${c ? `?country=${c}` : ''}`)).jobs.filter((j) => j.stage !== 'new' || j.due_on);
  const due = (j) => j.due_on && j.due_on <= today && j.stage !== 'closed';
  const pick = { all: () => true, due, ...Object.fromEntries(Object.keys(STAGE).map((k) => [k, (j) => j.stage === k])) };
  const tabs = [['all', 'All'], ['needs_approval', STAGE.needs_approval], ['applied', 'Applied'], ['interview', 'Interviews'], ['offer', 'Offers'], ['closed', 'Closed'], ['due', 'Follow-ups due']];
  const rows = all.filter(pick[stage] || pick.all).sort((a, b) => (a.due_on || '9').localeCompare(b.due_on || '9') || b.updated_at.localeCompare(a.updated_at));
  return h('div', { class: 'page' }, h('header', { class: 'head' }, h('div', null, h('h1', null, 'Applications'), h('p', null, 'Everything from the first draft to the final answer.'))),
    h('nav', { class: 'seg', 'aria-label': 'Stage' }, tabs.map(([k, l]) => h('a', { href: href('/applications', { stage: k === 'all' ? null : k }), 'aria-current': k === stage ? 'page' : null }, l, h('b', null, all.filter(pick[k]).length)))),
    rows.length ? h('div', { class: 'scroll panel flush' }, h('table', { class: 'cards' }, h('thead', null, h('tr', null, ['Job', 'Stage', 'Fit', 'Next step', 'Last change'].map((x) => h('th', { scope: 'col' }, x)))), h('tbody', null, rows.map((j) => h('tr', null, h('th', { scope: 'row' }, h('a', { href: href(`/jobs/${j.id}`) }, j.title), h('small', null, [j.employer, place(j)].filter(Boolean).join(' · '))), h('td', { data: { label: 'Stage' } }, tag(STAGE[j.stage], { needs_approval: 'purple', applied: 'green', interview: 'blue', offer: 'green', closed: '' }[j.stage] || '')), h('td', { data: { label: 'Fit' } }, fitTag(j.fit)),
      h('td', { data: { label: 'Next step' } }, j.stage === 'needs_approval' ? 'Review the draft' : j.due_on ? h('span', { class: due(j) ? 'late' : '' }, `Follow up ${dayText(j.due_on)}`) : '–'), h('td', { data: { label: 'Last change' } }, dayText(j.updated_at)))))))
      : empty(stage === 'all' ? 'No applications yet' : 'Nothing here', stage === 'needs_approval' ? 'Open a job and choose Prepare application. The draft waits here until you approve it.' : stage === 'due' ? 'No follow-ups are due.' : 'Jobs move here when you prepare an application or change their stage.', h('a', { class: 'btn', href: href('/jobs') }, 'Browse jobs')));
}
