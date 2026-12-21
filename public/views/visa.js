import { h, button, external, tag, empty, dialog, confirmBox, field, input, area, select, values, toast, dayText, parseDay, note } from '../ui.js';
import { store, get, post, put, del, render, href, country } from '../app.js';
import { countryName, COUNTRIES, officialSource } from '/shared/countries.mjs';
import { countrySettings, countryRow, WORK_STATUS, official } from './shared.js';

const STALE = 180;
const age = (d) => Math.round((Date.now() - parseDay(d)) / 864e5);
function editRoute(r) {
  dialog(r.id ? 'Edit route' : 'Add a visa route', (close) => {
    const form = h('form', { onsubmit: async (e) => { e.preventDefault(); try { const v = values(form); await (r.id ? put(`/visa/${r.id}`, v) : post('/visa', v)); close(); toast('Saved'); render(); } catch (x) { toast(x.message, 'bad'); } } },
      field('Country', select('country', COUNTRIES.map((c) => [c.code, c.name]), r.country)), field('Route', input('name', r.name, { required: true, placeholder: 'EU Blue Card' })), field('Government page', input('url', r.url, { type: 'url', required: true, placeholder: 'https://' })), field('Conditions that apply to you', area('conditions', r.conditions, { rows: 3 })), field('Text from the page', area('source_text', r.source_text, { rows: 4 }), 'Paste the exact wording, so you can see later what you relied on.'), field('Still to find out', area('open_questions', r.open_questions, { rows: 3 })), field('You read the page on', input('reviewed_on', r.reviewed_on, { type: 'date' })),
      h('div', { class: 'actions' }, button('Cancel', close), h('button', { class: 'btn primary' }, 'Save route')));
    return form;
  }, { wide: true });
}
export async function visa() {
  const { routes } = await get('/visa'), c = country(), codes = c ? [c] : [...new Set([...store.state.countries.filter((x) => x.pinned).map((x) => x.code), ...routes.map((r) => r.country)])];
  return h('div', { class: 'page' }, h('header', { class: 'head' }, h('div', null, h('h1', null, 'Visa guide'), h('p', null, 'Government sources and what you have checked. This is a notebook, not legal advice.'))),
    codes.length ? codes.map((code) => { const row = countryRow(code), mine = routes.filter((r) => r.country === code), unknown = !row || row.work_status === 'unknown'; return h('section', { class: 'panel' }, h('header', null, h('h2', null, countryName(code)), h('div', { class: 'row' }, button('Country settings', () => countrySettings(code), { kind: 'small', ic: 'gear' }), button('Add a route', () => editRoute({ country: code }), { kind: 'small', ic: 'plus' }))),
      h('dl', { class: 'facts' }, h('div', null, h('dt', null, 'Your work authorization'), h('dd', null, WORK_STATUS[row?.work_status || 'unknown'], row?.work_status_on && h('small', null, ` set ${dayText(row.work_status_on)}`))), row?.work_note && h('div', null, h('dt', null, 'Your notes'), h('dd', null, row.work_note))),
      h('h3', null, officialSource(code) ? 'Official source' : 'No official link yet'), official(code),
      unknown || !mine.length ? h('p', { class: 'hint' }, ['Still to do:', unknown && 'confirm your own work status', unknown && !mine.length && 'and', !mine.length && 'save the route you would use'].filter(Boolean).join(' '), '.') : null,
      mine.map((r) => h('article', { class: 'visa-route' }, h('header', null, h('h3', null, r.name), r.reviewed_on ? (age(r.reviewed_on) > STALE ? tag(`Read ${dayText(r.reviewed_on)}, check again`, 'amber') : tag(`Read ${dayText(r.reviewed_on)}`, 'green')) : tag('Not read yet', 'amber')), h('p', null, external('Government page', r.url)), r.conditions && [h('h4', null, 'Conditions'), h('p', { class: 'listing' }, r.conditions)], r.source_text && h('blockquote', { class: 'listing' }, r.source_text), r.open_questions && [h('h4', null, 'Still to find out'), h('p', { class: 'listing' }, r.open_questions)], h('div', { class: 'row' }, button('Edit', () => editRoute(r), { kind: 'small' }), button('Remove', () => confirmBox('Remove this route?', 'Your notes on it are deleted.', 'Remove route', async () => { await del(`/visa/${r.id}`); render(); }), { kind: 'small quiet' }))))); })
      : empty('No countries yet', 'Add a country tab with the plus button to see its official visa page here.'), h('p', { class: 'hint' }, 'A listing that offers sponsorship does not by itself give you the right to work. Confirm your case with the authority or a qualified adviser.'));
}
